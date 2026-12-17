// QA Agente 8 — servicios prohibidos y botones muertos.
// Prohibidos en esta entrega: WhatsApp como automatización (Cloud API,
// webhook, canal de notificaciones, variables WHATSAPP_*), Calendly,
// ManyChat, GoHighLevel, Make/n8n como motor. Zapier: SOLO puente
// Messenger autorizado por Pandito el 2026-12-14 (ver
// docs/CONECTAR-ZAPIER-MESSENGER.md); el motor sigue siendo propio.
// EXCEPCIÓN autorizada
// por Pandito (2026-12-07): teléfono/WhatsApp 956 509 1964 SOLO como
// contacto visible humano (tel:/https://wa.me/19565091964; en
// SiteEditor ese contacto es editable y whatsappUrl se sincroniza del
// teléfono editado, vacío = ''); la automatización sigue solo por
// Messenger + correo Resend. Google Calendar: SOLO espejo opcional
// (decisión Pandito 2026-12-07),
// desactivado sin credenciales; nunca motor de reservas ni fuente de verdad.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { automationAllowsNotification, extractFullNameFromText } from '../worker/integrations/deepseek';

const ROOT = process.cwd();
function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.html'].includes(extname(name))) out.push(p);
  }
  return out;
}
const codeFiles = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'worker'))];
const rel = (f: string) => relative(ROOT, f);
// Una mención en comentario puro no es uso funcional. Ojo: una palabra de
// exclusión ("sin", "nunca") en una línea de CÓDIGO no exime nada: un
// `fetch('https://calendly.com/...') // sin usar` seguiría siendo funcional
// y la exención anterior por línea lo dejaba pasar (falso negativo).
const isCommentLine = (line: string) => /^\s*(\/\/|\/\*|\*|<!--)/.test(line);

function functionalHits(re: RegExp, only?: (f: string) => boolean, files: string[] = codeFiles): string[] {
  const hits: string[] = [];
  for (const f of files) {
    if (only && !only(f)) continue;
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (re.test(line) && !isCommentLine(line)) hits.push(`${rel(f)}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  return hits;
}

describe('QA servicios prohibidos', () => {
  it('hay código que revisar (src/ y worker/ no vacíos más allá de la base)', () => {
    expect(codeFiles.length, 'Aún no hay código de agentes en src/ y worker/').toBeGreaterThan(2);
  });

  it('WhatsApp solo contacto visible (default wa.me/19565091964; editable en SiteEditor), sin literal no autorizado', () => {
    // Contacto visible sí existe: fallback confirmado + enlace wa.me en el
    // front público. Si desaparece, el contacto autorizado se perdió.
    const dataTs = readFileSync(join(ROOT, 'src/public/data.ts'), 'utf8');
    const publicApp = readFileSync(join(ROOT, 'src/public/PublicApp.tsx'), 'utf8');
    expect(dataTs).toContain("export const CONFIRMED_PHONE = '956 509 1964';");
    // Confirmado McAllen EE.UU.: +1 (19565091964), nunca +52; el resto
    // de 10 dígitos sigue MX (+52) vía intlDigitsOf.
    expect(dataTs).toContain("export const CONFIRMED_PHONE_INTL = '19565091964';");
    expect(dataTs).toMatch(/return `https:\/\/wa\.me\/\$\{intlDigitsOf\(digitsOf\(display\)\)\}`;/);
    expect(dataTs).toMatch(/if \(isConfirmedPhoneDigits\(digits\)\) return CONFIRMED_PHONE_INTL;/);
    expect(publicApp).toMatch(/whatsappHref\(site\.whatsapp\)/);
    // SiteEditor sincroniza el contacto VISIBLE editable al guardar:
    // whatsappUrl sale de phoneIntl, y phoneIntl SOLO puede derivarse de
    // phoneIntlDigits(phoneTrim) con phoneTrim = teléfono editado
    // (site.phone). Se aserta la cadena completa y única para que la
    // exención de abajo no sea por nombre de variable: si phoneIntl
    // pasara a venir de otro dato (paciente, plantilla, automatización)
    // o phoneIntlDigits dejara de devolver solo dígitos del contacto
    // (confirmado McAllen -> 19565091964; otro 10 dígitos -> 52+...,
    // 12 empezando en 52, resto null), esto falla.
    // Vacío/inválido => phoneIntl null => whatsappUrl '' (sin contacto).
    const siteEditor = readFileSync(join(ROOT, 'src/admin/views/SiteEditor.tsx'), 'utf8');
    expect(siteEditor.match(/const phoneTrim = String\(site\.phone \?\? ''\)\.trim\(\);/g)).toHaveLength(1);
    expect(siteEditor.match(/const phoneIntl = phoneIntlDigits\(phoneTrim\);/g)).toHaveLength(1);
    expect(siteEditor).toMatch(/const phoneIntlDigits = \(phone: unknown\): string \| null => \{\n {2}const digits = String\(phone \?\? ''\)\.replace\(\/\\D\/g, ''\);\n {2}if \(digits === '9565091964' \|\| digits === '19565091964'\) return '19565091964';\n {2}if \(digits\.length === 10\) return `52\$\{digits\}`;\n {2}if \(digits\.length === 12 && digits\.startsWith\('52'\)\) return digits;\n {2}return null;\n\};/);
    expect(siteEditor.match(/whatsappUrl: phoneIntl \? `https:\/\/wa\.me\/\$\{phoneIntl\}` : '',/g)).toHaveLength(1);
    expect(siteEditor).toContain('phone: phoneTrim,');
    expect(siteEditor).toContain('whatsapp: phoneTrim,');
    const hits: string[] = [];
    // Archivos que pueden construir/validar el enlace de contacto wa.me
    // (plantilla con número ya validado de settings o del fallback).
    const waTemplateFiles = new Set([
      'src/public/data.ts', 'worker/routes/public.ts', 'worker/routes/admin.ts',
    ]);
    for (const f of codeFiles) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        // Todo wa.me con número literal (también en comentarios) debe ser
        // el autorizado; otro número = contacto no autorizado/inventado.
        for (const m of line.matchAll(/wa\.me\/(\d{7,})/g)) {
          if (m[1] !== '19565091964') hits.push(`${rel(f)}:${i + 1}: wa.me/${m[1]} no autorizado`);
        }
        // Plantillas wa.me/${...} solo en la normalización de contacto o
        // en las dos construcciones EXACTAS de contacto visible de
        // SiteEditor: la vista previa href con
        // phoneIntlDigits(site.phone) y, al guardar, whatsappUrl con el
        // phoneIntl ya derivado y asertado arriba (vacío = ''). No es
        // exención por archivo ni por nombre de variable: otra línea en
        // SiteEditor (p. ej. wa.me con ?text= de plantilla) o la misma
        // línea en otro archivo sigue fallando, igual que cualquier
        // automatización/API/plantilla de WhatsApp (test siguiente).
        const siteEditorContactLine =
          rel(f) === 'src/admin/views/SiteEditor.tsx'
          && (line.trim() === "whatsappUrl: phoneIntl ? `https://wa.me/${phoneIntl}` : '',"
            || line.trim() === '<a className="a-accent font-semibold underline" href={`https://wa.me/${phoneIntlDigits(site.phone)}`} target="_blank" rel="noreferrer">WhatsApp (wa.me)</a>');
        if (/wa\.me\/\$\{/.test(line) && !waTemplateFiles.has(rel(f))
          && !siteEditorContactLine) {
          hits.push(`${rel(f)}:${i + 1}: plantilla wa.me fuera de contacto: ${line.trim().slice(0, 120)}`);
        }
        // api.whatsapp.com solo como hostname de un enlace de contacto que
        // se normaliza a wa.me (validación), nunca como endpoint de envío.
        if (/api\.whatsapp/i.test(line) && !/hostname === 'api\.whatsapp\.com'/.test(line)
          && !/^\s*(\/\/|\/\*|\*)/.test(line)) {
          hits.push(`${rel(f)}:${i + 1}: api.whatsapp fuera de validación de contacto: ${line.trim().slice(0, 120)}`);
        }
      });
    }
    expect(hits, `WhatsApp de contacto solo wa.me/19565091964:\n${hits.join('\n')}`).toEqual([]);
  });

  it('sin WhatsApp Cloud API, webhook, canal ni variables WHATSAPP_*', () => {
    const hits: string[] = [];
    const banned: Array<[RegExp, string]> = [
      [/\bWHATSAPP_[A-Z_]+/, 'variable de entorno WhatsApp'],
      [/graph\.facebook\.com[^\n]*whatsapp|whatsapp[^\n]*graph\.facebook\.com/i, 'WhatsApp Cloud API (Graph)'],
      [/sendWhatsApp|whatsappCloud|cloudApiWhatsapp/i, 'cliente de envío WhatsApp'],
      [/\/webhooks?\/whatsapp|routes?[^\n]*whatsapp|whatsapp[^\n]*webhook/i, 'webhook/ruta WhatsApp'],
      // 'whatsapp' como valor de canal de notificación/preferencia.
      [/(?:notifyChannel|notify_channel|preferredChannel|preferred_channel|channel)\s*[:=]\s*['"]whatsapp['"]/i, "canal 'whatsapp'"],
      // 'whatsapp' en el tipo unión de canales ('email'|'messenger'|'whatsapp').
      [/['"](?:email|messenger|both)['"]\s*\|\s*['"]whatsapp['"]|['"]whatsapp['"]\s*\|\s*['"](?:email|messenger|both)['"]/i, "canal 'whatsapp' en tipo unión"],
      [/enqueueNotification\([^)]*whatsapp/i, 'notificación por WhatsApp'],
      [/fetch\s*\([^)]*whatsapp/i, 'fetch a WhatsApp'],
      // 'whatsapp' como elemento de un arreglo/enum de canales
      // (['email', 'whatsapp'], z.enum([...])): canal funcional aunque no
      // haya asignación channel= ni tipo unión en la misma línea.
      [/\[\s*['"](?:email|messenger|both)['"][^\]]*['"]whatsapp['"]|\[\s*['"]whatsapp['"][^\]]*['"](?:email|messenger|both)['"]|z\.enum\(\[[^\]]*['"]whatsapp['"]/i, "canal 'whatsapp' en arreglo/enum de canales"],
    ];
    // Menciones legítimas dentro de adaptadores: contacto humano visible
    // compartido en el prompt/fallback y el DETECTOR que rechaza promesas
    // de automatización por WhatsApp. No es una exención por archivo: los
    // patrones prohibidos de arriba se aplican igual a estas líneas, y
    // cualquier otra mención en integraciones sigue fallando.
    const legitimateIntegrationMention = (line: string, file: string): boolean =>
      /teléfono\/WhatsApp solo para atención humana/.test(line)
      || /SOLO contacto para atención humana; la automatización es solo por Messenger/.test(line)
      || /const whatsappAutomation\s*=/.test(line)
      || /whatsapp\[\^/.test(line) // cuerpo regex del detector whatsappAutomation
      || /whatsappAutomation\.source/.test(line)
      || /reasons\.add\('whatsapp_automatizacion'\)/.test(line)
      // Mensaje de RECHAZO en notifications.ts: una fila con canal
      // desconocido/WhatsApp se cancela sin enviar (channel !== email &&
      // !== messenger). Nombrar WhatsApp para negarlo no es canal; los
      // patrones prohibidos de arriba se siguen aplicando a la línea.
      || /WhatsApp no es canal de automatización/.test(line)
      // Fail-closed en deepseek.ts: un setting guardado con
      // channel:'whatsapp' se traduce a conjunto de canales VACÍO (ningún
      // aviso sale, ni por email/messenger), nunca a un canal WhatsApp.
      // Solo esa línea exacta en ese archivo; su semántica se exige abajo
      // ejecutando automationAllowsNotification, y los patrones
      // prohibidos de arriba se siguen aplicando a la línea.
      || (file === 'worker/integrations/deepseek.ts'
        && line.trim() === "} else if (e.channel === 'whatsapp') channels = new Set();")
      // Detector envio_no_confirmado en deepseek.ts: nombra WhatsApp solo
      // para RECHAZAR que el modelo afirme «te mandé por WhatsApp»; no es
      // canal ni envío. Solo ese fragmento exacto del regex en ese archivo.
      || (file === 'worker/integrations/deepseek.ts'
        && line.includes('(correo|mensaje|confirmacion|recordatorio|whatsapp)'))
      // NAME_BANNED en deepseek.ts: 'whatsapp' como palabra PROHIBIDA al
      // extraer el nombre de la paciente (que «quiero agendar por
      // whatsapp» no se lea como nombre), no como canal. Solo esa línea
      // exacta del Set en ese archivo; su semántica se exige abajo
      // ejecutando extractFullNameFromText, y los patrones prohibidos de
      // arriba se siguen aplicando a la línea.
      || (file === 'worker/integrations/deepseek.ts'
        && line.trim() === "'completo', 'completa', 'correo', 'telefono', 'celular', 'whatsapp',")
      // NAME_DOMAIN_WORDS en deepseek.ts: misma idea (palabra de dominio
      // prohibida como nombre en guardrails), solo esa línea exacta.
      || (file === 'worker/integrations/deepseek.ts'
        && line.trim() === "'telefono', 'correo', 'celular', 'whatsapp', 'messenger', 'nombre',")
      // Dato de contacto de la paciente («teléfono de WhatsApp o
      // móvil», decisión de Pandito 2026-12-15): se pide el número,
      // no se atiende ni se avisa por WhatsApp. Solo esa frase exacta
      // en deepseek.ts; patrones prohibidos siguen aplicando.
      || (file === 'worker/integrations/deepseek.ts'
        && line.toLowerCase().includes('teléfono de whatsapp o móvil'))
      // Etiqueta del dato de contacto ya recolectado (validador anti-
      // repregunta y limpieza de nombre pegado a contacto, 2026-12-15):
      // «whatsapp» nombra el campo teléfono, no un canal de envío.
      || (file === 'worker/integrations/deepseek.ts'
        && line.trim() === "[facts.collectedHas.telefono, /\\b(telefono|whatsapp|celular)\\b/],")
      || (file === 'worker/integrations/deepseek.ts'
        && line.includes("(nombre completo|nombre|telefono|teléfono|tel|celular|cel|whatsapp|movil|móvil|numero|número|correo|email)"))
      // Detector de entrega de resultados en deepseek.ts: nombra
      // WhatsApp solo para reconocer la petición y mandarla a cola
      // humana sin enviar nada por ese canal.
      || (file === 'worker/integrations/deepseek.ts'
        && line.includes("(por correo|por email|por whatsapp|a mi correo|entrega|recoger|listos?)"))
      // Detector de última pregunta (oleada P0 2026-12-15): reconoce que
      // Inés pidió «teléfono/WhatsApp/celular» para no repreguntarlo; el
      // dato de contacto no es canal de automatización.
      || (file === 'worker/integrations/deepseek.ts'
        && line.includes('/telefono|whatsapp|celular/.test(lastAskedText)'))
      // Validador anti-entrega de resultados: nombra WhatsApp solo para
      // BLOQUEAR que el modelo prometa entregar resultados por ahí.
      || (file === 'worker/integrations/deepseek.ts'
        && line.includes('(por correo|por whatsapp|por email|a su correo|a tu correo)'))
      // Lista de espera Jacqueline 2026-12-17: detector de preferencia
      // y aclaración negativa exacta. Reconoce que pidió aviso por
      // WhatsApp solo para decir que el aviso sale por Messenger; no
      // crea canal, envío ni automatización por WhatsApp.
      || (file === 'worker/integrations/deepseek.ts'
        && line.includes('/\\b(whats\\s*app|whatsapp|whats)\\b/.test(normalizedUser)'))
      || (file === 'worker/integrations/deepseek.ts'
        && line.includes('El aviso automático sale por aquí, en Messenger, no por WhatsApp.'));
    for (const f of codeFiles) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        // Comentarios de exclusión no son uso funcional: p. ej.
        // notifications.ts explica que un caller podría pasar 'whatsapp'
        // y se rechaza; deepseek.ts lo marca fuera de alcance. El número
        // literal en comentarios ya se validó en el test anterior.
        if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
        for (const [re, label] of banned) {
          if (re.test(line)) hits.push(`${rel(f)}:${i + 1}: ${label}: ${line.trim().slice(0, 120)}`);
        }
        // En adaptadores, WhatsApp solo puede aparecer como contacto
        // humano visible o como detector anti-automatización (arriba);
        // cualquier otra mención no-comentario se trata como canal.
        if (/worker[\\/]integrations[\\/]/.test(rel(f)) && /whatsapp/i.test(line)
          && !legitimateIntegrationMention(line, rel(f))) {
          hits.push(`${rel(f)}:${i + 1}: WhatsApp en adaptador de automatización: ${line.trim().slice(0, 120)}`);
        }
      });
    }
    expect(hits, `WhatsApp prohibido como automatización/canal (solo contacto visible; automatización Messenger + Resend):\n${hits.join('\n')}`).toEqual([]);
    // La mención permitida en deepseek.ts es fail-closed de verdad, no un
    // canal: channel:'whatsapp' guardado apaga TODOS los canales y un job
    // con canal whatsapp tampoco pasa jamás (ni con setting permisivo).
    const waChannel = { confirmation: { enabled: true, channel: 'whatsapp' } };
    expect(automationAllowsNotification(waChannel, 'confirmation', 'email')).toBe(false);
    expect(automationAllowsNotification(waChannel, 'confirmation', 'messenger')).toBe(false);
    expect(automationAllowsNotification(waChannel, 'confirmation', 'whatsapp')).toBe(false);
    const waList = { confirmation: { enabled: true, channels: ['whatsapp'] } };
    expect(automationAllowsNotification(waList, 'confirmation', 'email')).toBe(false);
    expect(automationAllowsNotification(waList, 'confirmation', 'messenger')).toBe(false);
    expect(automationAllowsNotification(null, 'confirmation', 'whatsapp')).toBe(false);
    expect(
      automationAllowsNotification(
        { confirmation: { enabled: true, channel: 'both' } },
        'confirmation',
        'whatsapp',
      ),
    ).toBe(false);
    // NAME_BANNED es rechazo de verdad: 'whatsapp' jamás pasa como nombre
    // de paciente, y un nombre real sigue extrayéndose (la exención de
    // arriba no apagó el extractor).
    expect(extractFullNameFromText('me llamo Whatsapp Perez')).toBeNull();
    expect(extractFullNameFromText('me llamo Ana Perez')).toBe('Ana Perez');
  });

  it('sin Calendly / ManyChat / GoHighLevel / Make / n8n funcionales (Zapier solo puente Messenger)', () => {
    // Make se busca por dominio/producto (make.com, hook.*.make.com,
    // Integromat): la palabra suelta "make" es inglés común y daría
    // falsos positivos. Superficies: código + dependencias + scripts +
    // HTML de entrada + config, porque un SDK/embed prohibido puede
    // entrar por package.json, un script o un <script> sin tocar src/.
    const surfaces = [
      ...codeFiles,
      ...walk(join(ROOT, 'scripts')),
      ...['package.json', 'index.html', 'wrangler.jsonc', 'public/sw.js']
        .map((p) => join(ROOT, p)).filter((p) => existsSync(p)),
    ];
    const hits = functionalHits(
      /calendly|many[\s-]?chat|go[\s-]?high[\s-]?level|\bn8n\b|make\.com|integromat/i,
      undefined,
      surfaces,
    );
    expect(hits, `Servicios prohibidos (motor propio):\n${hits.join('\n')}`).toEqual([]);
  });

  it('Google Calendar solo como espejo opcional, sin llamar su API desde reservas', () => {
    // Permitido: adaptador en integraciones y leer bloqueos espejo ya
    // sincronizados (external_busy_slots) en disponibilidad — diseño aprobado:
    // los eventos de Google bloquean horarios, la plataforma manda.
    // Prohibido: llamar la API de Google desde booking/pública/front público.
    const hits = functionalHits(/googleapis\.com|calendar\.google\.com|accounts\.google\.com/i, (f) =>
      /worker[\\/]booking|worker[\\/]routes[\\/]public\.ts|src[\\/]public/.test(f),
    );
    expect(hits, `La API de Google solo se llama desde el adaptador de integraciones:\n${hits.join('\n')}`).toEqual([]);
  });

  it('si hay adaptador Google, está desactivado sin credenciales', () => {
    const googleFiles = codeFiles.filter((f) => /google/i.test(rel(f)));
    for (const f of googleFiles) {
      const src = readFileSync(f, 'utf8');
      expect(
        /GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET/.test(src),
        `${rel(f)}: el espejo Google debe depender de GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET (sin credenciales = desactivado, no bloquea MVP)`,
      ).toBe(true);
    }
  });
});

describe('QA botones muertos', () => {
  it('sin href="#" / href="" / javascript:void en src/', () => {
    const hits = functionalHits(/href\s*=\s*(?:\{\s*)?["'`](#|)["'`]|javascript:void/i, (f) => f.includes(`${join('src')}`) || rel(f).startsWith('src'));
    expect(hits, `Enlaces muertos (todo botón funciona o no existe):\n${hits.join('\n')}`).toEqual([]);
  });

  it('sin onClick vacío en src/', () => {
    const hits = functionalHits(/onClick\s*=\s*\{\s*\(\s*\)\s*=>\s*\{\s*\}\s*\}/, (f) => rel(f).startsWith('src'));
    expect(hits, `onClick vacíos:\n${hits.join('\n')}`).toEqual([]);
  });

  it('mark-read tiene consumidor UI: abrir el hilo limpia el badge (POST o GET messages)', () => {
    // La ruta POST .../mark-read no debe ser un callejón sin salida: el
    // gesto de usuario "abrir conversación" tiene que limpiar unread en
    // servidor y reflejarlo en la UI. Hoy la UI no llama el POST: llama
    // GET .../messages al abrir (loadThread), el backend limpia el
    // unread observado en ese GET y la UI parchea la conversación con la
    // respuesta. Si cualquiera de esas piezas desaparece, el badge queda
    // muerto y este test falla; el POST queda como alias explícito.
    const admin = readFileSync(join(ROOT, 'worker/routes/admin.ts'), 'utf8');
    const conversations = readFileSync(join(ROOT, 'src/admin/views/Conversations.tsx'), 'utf8');
    const api = readFileSync(join(ROOT, 'src/lib/api.ts'), 'utf8');
    expect(admin).toMatch(/adminRouter\.post\('\/conversations\/:id\/mark-read'/);
    const uiCallsPost = /mark-read/.test(conversations) || /mark-read/.test(api);
    if (!uiCallsPost) {
      expect(api, 'la UI debe poder leer el hilo (conversationMessages)').toMatch(
        /conversationMessages:.*\/api\/admin\/conversations\/\$\{encodeURIComponent\(id\)\}\/messages/,
      );
      expect(conversations, 'abrir el hilo carga mensajes').toMatch(/adminApi\.conversationMessages</);
      expect(conversations, 'la UI parchea el badge con la conversación fresca').toMatch(
        /if \(r\.conversation\) \{[\s\S]*?patchConversation\(id, \{[\s\S]*?\.\.\.rest/,
      );
      const getThread = admin.slice(
        admin.indexOf("adminRouter.get('/conversations/:id/messages'"),
        admin.indexOf("adminRouter.post('/conversations/:id/mark-read'"),
      );
      expect(getThread, 'GET messages limpia el unread observado').toMatch(
        /markConversationRead\(db, tenant, id, conv\.unread_count\)/,
      );
    }
  });
});
