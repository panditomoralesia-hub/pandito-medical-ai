/**
 * Cliente Resend (https://api.resend.com/emails).
 * Fail-closed (REVIEW-NOTIFICATIONS N-04): sin RESEND_API_KEY, o con key
 * pero sin RESEND_FROM_EMAIL válido de un dominio propio verificado, el
 * adaptador registra y NO envía. Nunca se cae al remitente de prueba
 * onboarding@resend.dev: es de Resend, no del consultorio, su entrega a
 * pacientes es restringida/no confiable y las respuestas irían a un
 * buzón ajeno. Declarar "configurado" con solo la key era mentir.
 *
 * Tampoco es remitente válido un buzón público (Gmail, Hotmail, etc.):
 * ese dominio no es propio y no se puede verificar en Resend. El correo
 * de contacto del consultorio (p. ej. el Gmail de Ginecología Integral)
 * es solo contacto: hoy NO es remitente ni reply_to. reply_to está
 * RETIRADO por completo hasta autorización explícita de Pandito: un
 * caller que pase replyTo presente con cualquier valor (incluso vacío,
 * nulo o su alias snake_case del API, de buzón público o de dominio
 * propio) se rechaza fail-closed sin red, y el cuerpo a Resend nunca
 * lleva reply_to. Aquí no hay ningún remitente hardcodeado: el único
 * `from` posible es el que venga en RESEND_FROM_EMAIL, leído una sola
 * vez en un snapshot (un getter que cambia de valor entre la puerta
 * parseResendFromEmail y el armado del cuerpo no puede colar otro
 * remitente; un getter que truena también es fail-closed).
 *
 * Demo explícito (DEMO_MODE='true' o APP_ENV='demo', ver isDemo; misma
 * política que Messenger): tampoco envía de verdad aunque existan key
 * y remitente válidos; test_logged honesto, sin fingir un envío.
 */
import {
  hasContradictoryDemoSignals,
  isDemo,
  type IntegrationEnv,
  type SendResult,
} from './types';

const LOCAL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/**
 * Dominios de buzón público: imposibles de verificar como dominio
 * propio en Resend, así que un remitente ahí nunca es "configurado"
 * (Resend lo rechazaría y prometer envío sería falso).
 */
const PUBLIC_MAILBOX_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.com.mx',
  'yahoo.es',
  'hotmail.com',
  'hotmail.com.mx',
  'outlook.com',
  'outlook.com.mx',
  'live.com',
  'live.com.mx',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'gmx.net',
  'yandex.com',
  'yandex.ru',
  'mail.com',
  'zoho.com',
  'tutanota.com',
  'tuta.io',
  'fastmail.com',
  'hey.com',
  // Buzones públicos/ISP comunes en México y el mundo: tampoco son
  // dominio propio verificable aunque no sean Gmail/Hotmail.
  'prodigy.net.mx',
  'terra.com.mx',
  'mail.ru',
  'qq.com',
  '163.com',
  '126.com',
  'naver.com',
  'daum.net',
  'web.de',
  'free.fr',
  'orange.fr',
  'libero.it',
  'uol.com.br',
  'bol.com.br',
  'sina.com',
  'sohu.com',
  'foxmail.com',
  'aliyun.com',
  't-online.de',
  'virgilio.it',
  'tuta.com',
  'pm.me',
  'terra.com.br',
  'ig.com.br',
  'hanmail.net',
  'laposte.net',
  'sfr.fr',
  'bk.ru',
  'inbox.ru',
  'list.ru',
  'freenet.de',
  'tin.it',
]);

/** Formato de correo estricto pero sin pretender validar entregabilidad. */
function isValidEmailAddress(email: string): boolean {
  if (!email || email.length > 254 || CONTROL_RE.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domainRaw] = parts;
  if (
    !local ||
    local.length > 64 ||
    !LOCAL_RE.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..')
  ) {
    return false;
  }
  const domain = domainRaw.toLowerCase();
  if (domain.length > 253) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  // Etiqueta DNS máx. 63: una más larga no es dominio verificable y
  // Resend la rechazaría en cada reintento.
  if (!labels.every((label) => label.length <= 63 && LABEL_RE.test(label))) {
    return false;
  }
  // TLD alfabético de al menos 2 letras (descarta "dominio.1", "dominio.x").
  return /^[a-z]{2,}$/.test(labels[labels.length - 1]);
}

/**
 * Correo dentro de RESEND_FROM_EMAIL ("Nombre <correo@dominio>" o correo
 * solo), o null si no es un remitente aceptable: formato inválido,
 * inyección de encabezados (CR/LF u otros controles), remitente de
 * prueba de Resend o buzón público no verificable.
 */
export function parseResendFromEmail(raw: string | null | undefined): string | null {
  // Un caller JS/env mal tipado (número, objeto) es "sin remitente
  // válido", no un TypeError que tumbe al procesador de avisos.
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || value.length > 320 || CONTROL_RE.test(value)) return null;

  let email = value;
  if (value.includes('<') || value.includes('>')) {
    const match = value.match(/^([^<>]+)<([^<>]+)>$/);
    if (!match) return null;
    const displayName = match[1].trim();
    // Nombre visible obligatorio y sin "@": evita remitentes ambiguos
    // tipo "otro@correo <real@dominio>" que engañan a la paciente.
    if (
      !displayName ||
      displayName.length > 100 ||
      /[@,;"\\()\[\]:]/.test(displayName)
    ) {
      // Coma/punto y coma/comillas/paréntesis/corchetes/dos puntos sin
      // entrecomillar son especiales RFC 5322 que rompen el encabezado
      // From: fail-closed en vez de que Resend lo rechace en cada
      // reintento o lo interprete como otro remitente.
      return null;
    }
    email = match[2].trim();
  } else if (/\s/.test(value)) {
    return null;
  }

  if (!isValidEmailAddress(email)) return null;
  if (isPublicOrResendDomain(email)) return null;
  return email.toLowerCase();
}

/**
 * Dominio de buzón público o de Resend: jamás remitente del consultorio
 * ni reply_to. El correo de contacto (Gmail) queda fuera de ambos roles
 * hasta autorización/configuración explícita con dominio propio.
 */
function isPublicOrResendDomain(email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  // Remitente de prueba de Resend (y subdominios): no apto para pacientes.
  // resend.com tampoco es dominio propio verificable (onboarding@ u otro
  // buzón ahí jamás es remitente del consultorio).
  if (
    domain === 'resend.dev' ||
    domain.endsWith('.resend.dev') ||
    domain === 'resend.com' ||
    domain.endsWith('.resend.com')
  ) {
    return true;
  }
  for (const publicDomain of PUBLIC_MAILBOX_DOMAINS) {
    if (domain === publicDomain || domain.endsWith(`.${publicDomain}`)) {
      return true;
    }
  }
  // Variantes por país del mismo proveedor (hotmail.es, outlook.es,
  // yahoo.co.uk, protonmail.ch…): el nombre del proveedor como etiqueta
  // registrable tampoco es dominio propio verificable. Un subdominio
  // propio tipo hotmail.clinica.mx no cae aquí (registrable: clinica).
  return /(^|\.)(gmail|googlemail|hotmail|outlook|live|msn|yahoo|icloud|protonmail|proton|aol|gmx|yandex|zoho|tutanota|fastmail|hey|sina|sohu|foxmail|aliyun)\.[a-z]{2,3}(\.[a-z]{2})?$/.test(
    domain,
  );
}

/**
 * ¿Configurado PARA ENVÍO REAL? En demo explícito es false aunque haya
 * key y remitente válidos: quien consulte esto (panel/UI) no debe
 * prometer un envío que sendEmail va a registrar solo como prueba.
 */
/**
 * Snapshot único de las señales/configuración que este adaptador lee:
 * cada campo se lee UNA vez y todo lo demás (demo, contradicción, key,
 * remitente validado y remitente enviado) juzga ese mismo valor. Sin
 * esto, un env con getter que cambia entre lecturas pasaba la puerta
 * con un dominio propio y el cuerpo salía con otro remitente (p. ej.
 * el Gmail de contacto), o demo se leía distinto en cada chequeo.
 * Env nulo o getter que truena = null = fail-closed (sin poder
 * confirmar que NO es demo ni qué remitente iría, no sale nada).
 */
type ResendEnvSnapshot = Pick<
  IntegrationEnv,
  'APP_ENV' | 'DEMO_MODE' | 'RESEND_API_KEY' | 'RESEND_FROM_EMAIL'
>;

function snapshotEnv(env: IntegrationEnv): ResendEnvSnapshot | null {
  if (env == null) return null;
  try {
    return {
      APP_ENV: env.APP_ENV,
      DEMO_MODE: env.DEMO_MODE,
      RESEND_API_KEY: env.RESEND_API_KEY,
      RESEND_FROM_EMAIL: env.RESEND_FROM_EMAIL,
    };
  } catch {
    return null;
  }
}

/** Key utilizable: espacios internos = mal copiada, no configura nada. */
function resendApiKey(env: IntegrationEnv): string {
  const raw = env?.RESEND_API_KEY;
  const key = typeof raw === 'string' ? raw.trim() : '';
  return key && !/\s/.test(key) ? key : '';
}

export function isResendConfigured(env: IntegrationEnv): boolean {
  const snapshot = snapshotEnv(env);
  if (!snapshot) return false;
  // isDemo/hasContradictoryDemoSignals solo leen APP_ENV/DEMO_MODE del
  // snapshot; el cast no inventa bindings que este módulo no usa.
  const snapEnv = snapshot as IntegrationEnv;
  return (
    !isDemo(snapEnv) &&
    !hasContradictoryDemoSignals(snapEnv) &&
    Boolean(resendApiKey(snapEnv)) &&
    parseResendFromEmail(snapshot.RESEND_FROM_EMAIL) !== null
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Quita secretos/PII de cualquier texto que acabe en detail/logs/DB. */
function redactSecrets(
  text: string,
  apiKey: string,
  recipient = '',
  subject = '',
): string {
  let out = text;
  if (apiKey) out = out.split(apiKey).join('[redactado]');
  // El error de Resend puede ecoar destinatario/asunto (PII de la
  // cita), con otra capitalización o cualquier otro correo (from,
  // reply-to): se redacta el asunto sin importar caso y todo correo.
  if (recipient) {
    out = out.replace(new RegExp(escapeRegExp(recipient), 'gi'), '[redactado]');
  }
  if (subject) {
    out = out.replace(new RegExp(escapeRegExp(subject), 'gi'), '[redactado]');
  }
  out = out
    .replace(/[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+/g, '[redactado]')
    .replace(/(\/manage\/)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(/(%2fmanage%2f)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(/(manage%2f)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(/(manage\/)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(
      /(\bmanage(?:[_-]|%5f)?token\b["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi,
      '$1[redactado]',
    )
    .replace(/(^|[\s?&])([A-Za-z0-9_-]*token=)[^&\s]+/gi, '$1$2[redactado]')
    .replace(/\bre_[A-Za-z0-9_-]{8,}\b/g, '[redactado]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redactado]')
    // Asignaciones secreto=valor ecoadas por el proveedor (otra clave
    // distinta a la de Resend, p. ej. pegada en el asunto/plantilla).
    .replace(
      /(\b(?:api[_-]?key|secret|password|passwd|authorization)\b["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi,
      '$1[redactado]',
    )
    // Teléfono/PSID ecoado en el error (p. ej. el 956… de contacto o el
    // de la paciente): secuencia larga de dígitos con separadores.
    .replace(/\+?\d[\d\s().-]{5,}\d/g, '[redactado]');
  return out.length > 300 ? `${out.slice(0, 300)}…` : out;
}

/**
 * Clave de idempotencia segura para el header: tal cual si es corta y
 * de charset seguro; si trae controles/unicode o pasa de 256, hash
 * SHA-256 de la clave COMPLETA. Truncar a 256 colisionaba claves
 * distintas con el mismo prefijo (p. ej. el fallback `:fallback-email`
 * quedaba fuera y Resend suprimía un correo distinto como duplicado).
 */
async function safeIdempotencyKey(raw: string | undefined): Promise<string | undefined> {
  const key = typeof raw === 'string' ? raw.trim() : undefined;
  if (!key) return undefined;
  if (/^[A-Za-z0-9._~:\-]{1,256}$/.test(key)) return key;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key),
  );
  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256:${hex}`;
}

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /**
   * RETIRADO hasta autorización explícita: si viene presente con
   * cualquier valor distinto de undefined (incluso vacío o nulo de un
   * caller JS, o su alias snake_case del API), el envío se rechaza
   * fail-closed. El correo de contacto nunca es reply_to.
   */
  replyTo?: string;
  /** Clave de idempotencia de Resend (evita duplicados en reintentos). */
  idempotencyKey?: string;
}

export async function sendEmail(
  env: IntegrationEnv,
  input: SendEmailInput,
): Promise<SendResult> {
  // Snapshot único de env: demo/contradicción/key/remitente se juzgan
  // sobre los mismos valores leídos una vez (ver snapshotEnv). Env
  // nulo o con getter que truena = fail-closed sin red ni eco.
  const envSnapshot = snapshotEnv(env);
  if (!envSnapshot) {
    return {
      status: 'failed',
      provider: 'resend',
      detail: 'Configuración de correo no legible; no se envió nada.',
    };
  }
  env = envSnapshot as IntegrationEnv;
  // Snapshot único de input, igual: un getter que cambia/truena o un
  // input nulo/no-objeto de un caller JS se rechaza fail-closed,
  // nunca un TypeError que tumbe el lote ni un valor distinto al
  // validado. El alias snake_case del API también cuenta como
  // reply_to presente aunque el tipo no lo declare.
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      status: 'failed',
      provider: 'resend',
      detail: 'Datos de correo inválidos; no se envió nada.',
    };
  }
  let replyToAliasPresent = false;
  try {
    replyToAliasPresent =
      (input as unknown as Record<string, unknown>)['reply_to'] !== undefined;
    input = {
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
      replyTo: input.replyTo,
      idempotencyKey: input.idempotencyKey,
    };
  } catch {
    return {
      status: 'failed',
      provider: 'resend',
      detail: 'Datos de correo inválidos; no se envió nada.',
    };
  }
  const apiKey = resendApiKey(env);
  // Caller JS/casteado con no-strings (como ya se cubre replyTo): se
  // rechaza fail-closed, nunca un TypeError que tumbe el lote.
  const to = typeof input.to === 'string' ? input.to.trim() : '';
  const subject = typeof input.subject === 'string' ? input.subject : '';
  const text = typeof input.text === 'string' ? input.text : '';
  const html = typeof input.html === 'string' ? input.html : '';
  if (!isValidEmailAddress(to)) {
    return {
      status: 'failed',
      provider: 'resend',
      detail: 'Correo destinatario inválido; no se envió nada.',
    };
  }
  if (input.replyTo !== undefined || replyToAliasPresent) {
    // reply_to retirado hasta autorización explícita de Pandito: ni el
    // correo de contacto (buzón público) ni uno de dominio propio van
    // como reply_to hoy. Fail-closed sin red y sin ecoar el valor.
    return {
      status: 'failed',
      provider: 'resend',
      detail:
        'reply_to no está autorizado hoy (retirado hasta autorización explícita; el correo de contacto no se usa como reply-to); no se envió nada.',
    };
  }
  if (subject && CONTROL_RE.test(subject)) {
    return {
      status: 'failed',
      provider: 'resend',
      detail: 'Asunto con caracteres de control; no se envió nada.',
    };
  }
  if (!subject.trim() || !(text.trim() || html.trim())) {
    return {
      status: 'failed',
      provider: 'resend',
      detail: 'Asunto o cuerpo vacío; no se envió nada.',
    };
  }
  // Tope de cordura: una plantilla corrupta/enorme no debe salir a la
  // red ni quemar reintentos contra el límite del proveedor. Un aviso
  // de cita legítimo está órdenes de magnitud por debajo.
  if (subject.length > 998 || text.length > 200_000 || html.length > 200_000) {
    return {
      status: 'failed',
      provider: 'resend',
      detail: 'Asunto o cuerpo demasiado largo; no se envió nada.',
    };
  }
  if (isDemo(env) || hasContradictoryDemoSignals(env)) {
    // Demo explícito manda sobre key/from: nunca envío real, ni con
    // ambos válidos (misma política que Messenger). Contradicción
    // demo/producción también es fail-closed. Sin PII en logs.
    console.log(
      isDemo(env)
        ? '[resend:test-adapter] NO enviado (modo demo explícito).'
        : '[resend:test-adapter] NO enviado (señales demo contradictorias).',
    );
    return {
      status: 'test_logged',
      provider: 'resend',
      detail: isDemo(env)
        ? 'Modo demo explícito: correo registrado como prueba, NO enviado (en demo nunca se envía de verdad, aunque existan RESEND_API_KEY y RESEND_FROM_EMAIL válidos).'
        : 'Señales demo contradictorias (DEMO_MODE/APP_ENV): correo registrado como prueba, NO enviado hasta corregir la configuración.',
    };
  }
  if (!apiKey) {
    // Sin PII en Workers Logs: ni destinatario ni asunto ni secretos.
    console.log('[resend:test-adapter] NO enviado (falta RESEND_API_KEY).');
    return {
      status: 'test_logged',
      provider: 'resend',
      detail:
        'Adaptador de prueba: correo registrado en log, NO enviado (falta RESEND_API_KEY).',
    };
  }
  if (!parseResendFromEmail(env.RESEND_FROM_EMAIL)) {
    console.log(
      '[resend:not-configured] NO enviado (falta RESEND_FROM_EMAIL válido con dominio verificado).',
    );
    return {
      status: 'not_configured',
      provider: 'resend',
      detail:
        'Resend no configurado: correo NO enviado (falta RESEND_FROM_EMAIL válido con dominio propio verificado; nunca se envía desde el remitente de prueba onboarding@resend.dev ni desde un buzón público de contacto).',
    };
  }
  const from =
    typeof env.RESEND_FROM_EMAIL === 'string'
      ? env.RESEND_FROM_EMAIL.trim()
      : '';
  const idempotencyKey = await safeIdempotencyKey(input.idempotencyKey);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        ...(text.trim() ? { text } : {}),
        // HTML de solo espacios no es cuerpo: no se manda parte en blanco.
        ...(html.trim() ? { html } : {}),
        // Sin reply_to: retirado hasta autorización explícita (arriba).
      }),
      signal: AbortSignal.timeout(15_000),
    });
    // El mensaje libre del proveedor ni se lee (ver abajo): solo id
    // validado y nombre de error seguro pueden salir de aquí.
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
    };
    if (!res.ok) {
      // No se ecoa el mensaje libre del proveedor a detail/logs/DB:
      // puede citar el cuerpo (nombre de la paciente, su cita, la
      // clave de idempotencia) y redactSecrets no puede enumerar
      // toda la PII posible. Solo viaja el status y, si es un
      // identificador snake_case seguro, el nombre de error del API
      // (validation_error, rate_limit_exceeded…), sin texto libre.
      const providerErrorName =
        typeof data.name === 'string' &&
        /^[a-z][a-z0-9_]{0,63}$/.test(data.name)
          ? data.name
          : '';
      return {
        status: 'failed',
        provider: 'resend',
        detail: providerErrorName
          ? `Resend respondió ${res.status} (${providerErrorName}); correo NO enviado.`
          : `Resend respondió ${res.status}; correo NO enviado.`,
      };
    }
    if (
      typeof data.id !== 'string' ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(data.id)
    ) {
      // 200 sin id (o con id malformado/con controles) no confirma
      // envío: no se marca 'sent' (como Messenger) ni se persiste un
      // id con PII/controles en logs/DB.
      return {
        status: 'failed',
        provider: 'resend',
        detail:
          'Resend respondió OK sin id válido; envío no confirmado, no se marca como enviado.',
      };
    }
    return {
      status: 'sent',
      provider: 'resend',
      detail: 'Correo enviado por Resend.',
      providerMessageId: data.id,
    };
  } catch (err) {
    return {
      status: 'failed',
      provider: 'resend',
      detail: redactSecrets(
        `Error de red al llamar Resend: ${err instanceof Error ? err.message : 'desconocido'}`,
        apiKey,
        to,
        subject,
      ),
    };
  }
}
