/**
 * Dedupe/reconciliación Pabbly sombra — helpers puros, SIN cablear.
 *
 * Estado: módulo aislado listo para integrar en el endpoint
 * POST /api/webhooks/pabbly/messenger (worker/routes/webhooks.ts).
 * Nada lo importa todavía: no cambia el comportamiento en vivo, no
 * responde pacientes y Zapier sigue siendo el transporte real.
 *
 * Corrige los huecos de la auditoría 2026-12-15 sobre la v1 en línea:
 *  1. message_id placeholder o constante (p. ej. el mapeo deja el
 *     literal de la plantilla, o cae al `id` genérico) deduplicaba
 *     TODOS los mensajes como uno solo.
 *  2. Sin mid ni timestamp, el segundo «Hola» de la misma persona
 *     colisionaba para siempre (seed con timestamp vacío).
 *  3. Adjuntos sin texto colisionaban: el seed solo llevaba los tipos
 *     únicos (['image']), sin conteo ni identidad del adjunto.
 *  4. fields_present solo miraba alias snake_case: un payload
 *     camelCase válido se reportaba como si faltaran campos.
 *  5. Faltaba un hash del message_id comparable 1:1 contra Zapier
 *     para reconciliar sombra vs transporte real.
 *
 * El secreto global del puente NO se toca aquí: para sombra alcanza
 * (solo metadatos, página exacta, rate limit), pero NO debe
 * reutilizarse tal cual en transporte real — ahí toca secreto por
 * tenant o firma HMAC del cuerpo con ventana anti-replay y amarre
 * secreto→tenant (ver docs/CONECTAR-PABBLY-MESSENGER.md).
 */

const encoder = new TextEncoder();

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Hash de reconciliación del message_id: SHA-256 hex del mid exacto
 * (con trim). El lado Zapier guarda el mid crudo como
 * webhook_events.external_event_id, así que el trabajo de
 * reconciliación calcula este mismo hash sobre esas filas y hace el
 * join 1:1 contra metadata.message_id_sha256 de la sombra, sin
 * guardar el mid crudo en la sombra. El mid de Meta es de alta
 * entropía; este hash sin sal es seguro y es el punto de join.
 */
export async function pabblyMessageIdHash(messageId: string): Promise<string> {
  return sha256Hex(messageId.trim());
}

/**
 * Hash con clave (HMAC-SHA256) para metadatos de baja entropía
 * (sender_id, texto corto como «Hola»): un SHA-256 pelón de un PSID
 * numérico o de un saludo se revierte por diccionario. Usar el
 * secreto del puente como clave; la reconciliación fuzzy contra
 * Zapier (que sí guarda psid/texto en su payload) calcula el mismo
 * HMAC con el mismo secreto, sin exponer el valor en claro.
 */
export async function pabblyKeyedHash(
  secret: string,
  value: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/* ------------------------------------------------------------------ */
/* Clasificación del message_id                                        */
/* ------------------------------------------------------------------ */

export type PabblyMessageIdRejection =
  | 'empty'
  | 'placeholder'
  | 'too_short'
  | 'equals_page'
  | 'equals_sender'
  | 'malformed';

export interface PabblyMessageIdVerdict {
  /** Mid utilizable para dedupe fuerte; undefined si se rechazó. */
  usable?: string;
  rejected?: PabblyMessageIdRejection;
}

const PLACEHOLDER_LITERALS = new Set([
  'null', 'undefined', 'none', 'n/a', 'na', 'message_id', 'messageid',
  'mid', 'id', 'test', 'example', 'placeholder', 'sample', 'dummy',
  'true', 'false', '0', '-1',
]);

/**
 * Un mid solo manda en el dedupe si parece un mid real. OJO: el
 * `id` pelón del payload NO debe llegar aquí como candidato — en
 * Pabbly puede ser el id de ejecución/página/objeto y salir constante
 * entre mensajes; candidatos válidos: message_id/messageId/mid y
 * message.mid/message.id anidados.
 *
 * Un mid constante pero con forma plausible (mapeo pegado a un
 * mensaje viejo) no se detecta en una sola petición: eso lo caza
 * pabblyMidReuseSuspect comparando filas sombra entre sí.
 */
export function classifyPabblyMessageId(
  raw: unknown,
  ids: { pageId?: string; psid?: string },
): PabblyMessageIdVerdict {
  const value =
    typeof raw === 'string'
      ? raw.trim()
      : typeof raw === 'number' && Number.isSafeInteger(raw)
        ? String(raw)
        : '';
  if (!value) return { rejected: 'empty' };
  if (ids.pageId && value === ids.pageId) return { rejected: 'equals_page' };
  if (ids.psid && value === ids.psid) return { rejected: 'equals_sender' };
  if (
    PLACEHOLDER_LITERALS.has(value.toLowerCase()) ||
    value.includes('{{') ||
    value.includes('}}') ||
    value.includes('${') ||
    value.includes('<%') ||
    /^<[^>]*>$/.test(value) ||
    /^x+$/i.test(value) ||
    /^(.)\1{3,}$/.test(value)
  ) {
    return { rejected: 'placeholder' };
  }
  if (/\s/.test(value)) return { rejected: 'malformed' };
  // Los mid reales de Meta son largos (m_…); algo de <8 caracteres es
  // casi seguro un literal de plantilla o un contador, no un mid.
  if (value.length < 8) return { rejected: 'too_short' };
  return { usable: value };
}

/**
 * Sospecha de mid constante/reutilizado entre dos filas sombra: mismo
 * hash de mid pero distinto remitente o distinto texto. Un reintento
 * legítimo repite remitente y texto; si cambian, el mapeo de Pabbly
 * está pegando un id fijo y el dedupe fuerte está comiéndose
 * mensajes reales — alertar y no migrar hasta remapear.
 */
export function pabblyMidReuseSuspect(
  a: { messageIdSha256?: string; senderHash?: string; textHash?: string },
  b: { messageIdSha256?: string; senderHash?: string; textHash?: string },
): boolean {
  if (!a.messageIdSha256 || a.messageIdSha256 !== b.messageIdSha256) {
    return false;
  }
  return a.senderHash !== b.senderHash || a.textHash !== b.textHash;
}

/* ------------------------------------------------------------------ */
/* Huella de adjuntos                                                  */
/* ------------------------------------------------------------------ */

const ATTACHMENT_TYPES = new Set([
  'image', 'video', 'audio', 'file', 'sticker', 'location', 'template',
  'fallback', 'share', 'unknown',
]);

function attachmentIdentifier(att: unknown): string {
  if (typeof att === 'string') return stripUrlQuery(att.trim());
  if (!att || typeof att !== 'object' || Array.isArray(att)) return '';
  const obj = att as Record<string, unknown>;
  const payload =
    obj.payload && typeof obj.payload === 'object' && !Array.isArray(obj.payload)
      ? (obj.payload as Record<string, unknown>)
      : undefined;
  const candidates = [
    obj.payload_id, obj.payloadId, payload?.id, obj.id,
    obj.url, payload?.url,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return stripUrlQuery(c.trim());
    if (typeof c === 'number' && Number.isSafeInteger(c)) return String(c);
  }
  return '';
}

/** La URL firmada cambia entre entregas; el query no identifica. */
function stripUrlQuery(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value.split(/[?#]/)[0] ?? value;
  }
}

/**
 * Huella de adjuntos para el seed y los metadatos: conteo + tipo e
 * identidad hasheada de cada adjunto (payload_id/id o URL sin query;
 * jamás la URL en claro). Dos fotos distintas ya no colisionan aunque
 * no traigan texto; si Pabbly no expone identidad alguna, la huella
 * distingue al menos conteo+tipos y la calidad del dedupe lo delata.
 */
export async function pabblyAttachmentFingerprint(
  attachments: readonly unknown[],
): Promise<string | undefined> {
  if (attachments.length === 0) return undefined;
  const parts: string[] = [];
  for (const att of attachments.slice(0, 20)) {
    const rawType =
      att && typeof att === 'object' && !Array.isArray(att)
        ? (att as Record<string, unknown>).type
        : undefined;
    const type =
      typeof rawType === 'string' && ATTACHMENT_TYPES.has(rawType.toLowerCase())
        ? rawType.toLowerCase()
        : 'unknown';
    const identifier = attachmentIdentifier(att);
    parts.push(`${type}:${identifier ? await sha256Hex(identifier) : ''}`);
  }
  parts.sort();
  return sha256Hex(JSON.stringify([attachments.length, ...parts]));
}

/* ------------------------------------------------------------------ */
/* Clave de dedupe por niveles                                         */
/* ------------------------------------------------------------------ */

export type PabblyDedupeQuality = 'strong_mid' | 'medium_ts' | 'weak_bucket';

/**
 * Sin mid ni timestamp no hay forma de distinguir un reintento de un
 * segundo «Hola»: se agrupa por minuto de recepción. Reintentos de
 * Pabbly dentro del mismo minuto deduplican; un «Hola» minutos
 * después ya cuenta como mensaje nuevo. La calidad 'weak_bucket'
 * queda en metadatos para excluir/ponderar esas filas al reconciliar.
 */
export const PABBLY_WEAK_BUCKET_MS = 60_000;

export interface PabblyDedupeInput {
  tenantId: string;
  pageId: string;
  psid: string;
  /** Candidato a mid (sin el `id` pelón); se clasifica aquí dentro. */
  messageId?: unknown;
  text?: string;
  timestampMs?: number;
  attachments?: readonly unknown[];
  /** Hora de recepción del Worker; obligatoria para el nivel débil. */
  receivedAtMs: number;
}

export interface PabblyDedupeResult {
  /** Clave externa sombra: `pabbly-shadow:<sha256>`, nunca el mid crudo. */
  externalEventId: string;
  quality: PabblyDedupeQuality;
  /** Para metadata: join 1:1 contra Zapier (ver pabblyMessageIdHash). */
  messageIdSha256?: string;
  /** Para metadata: por qué se descartó el mid candidato, si aplica. */
  messageIdRejected?: PabblyMessageIdRejection;
  /** Para metadata: huella de adjuntos, si hubo adjuntos. */
  attachmentFingerprint?: string;
}

export async function pabblyDedupeKey(
  input: PabblyDedupeInput,
): Promise<PabblyDedupeResult> {
  const verdict = classifyPabblyMessageId(input.messageId, {
    pageId: input.pageId,
    psid: input.psid,
  });
  const attachmentFingerprint = await pabblyAttachmentFingerprint(
    input.attachments ?? [],
  );

  if (verdict.usable) {
    // Seed idéntico al de la v1 en línea: integrar esto no rompe la
    // continuidad de dedupe de filas sombra ya registradas.
    const seed = JSON.stringify([
      'mid',
      input.tenantId,
      input.pageId,
      verdict.usable.slice(0, 256),
    ]);
    return {
      externalEventId: `pabbly-shadow:${await sha256Hex(seed)}`,
      quality: 'strong_mid',
      messageIdSha256: await pabblyMessageIdHash(verdict.usable),
      ...(attachmentFingerprint ? { attachmentFingerprint } : {}),
    };
  }

  const base = {
    quality: (input.timestampMs !== undefined
      ? 'medium_ts'
      : 'weak_bucket') as PabblyDedupeQuality,
    ...(verdict.rejected && verdict.rejected !== 'empty'
      ? { messageIdRejected: verdict.rejected }
      : {}),
    ...(attachmentFingerprint ? { attachmentFingerprint } : {}),
  };
  const seed =
    input.timestampMs !== undefined
      ? JSON.stringify([
          'hash-v2',
          input.tenantId,
          input.pageId,
          input.psid,
          input.timestampMs,
          input.text ?? '',
          attachmentFingerprint ?? '',
        ])
      : JSON.stringify([
          'hash-v2-weak',
          input.tenantId,
          input.pageId,
          input.psid,
          Math.floor(input.receivedAtMs / PABBLY_WEAK_BUCKET_MS) *
            PABBLY_WEAK_BUCKET_MS,
          input.text ?? '',
          attachmentFingerprint ?? '',
        ]);
  return {
    externalEventId: `pabbly-shadow:${await sha256Hex(seed)}`,
    ...base,
  };
}

/* ------------------------------------------------------------------ */
/* fields_present honesto (alias snake/camel/anidados)                 */
/* ------------------------------------------------------------------ */

type Payload = Record<string, unknown>;

function asObject(value: unknown): Payload | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Payload)
    : undefined;
}

function isPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true; // false/0 cuentan: is_echo=false es información real.
}

const FIELD_ALIASES: ReadonlyArray<{
  canonical: string;
  aliases: readonly string[];
  nested?: ReadonlyArray<{ parent: string; key: string }>;
}> = [
  {
    canonical: 'page_id',
    aliases: ['page_id', 'pageId', 'recipient_id', 'recipientId', 'page'],
    nested: [{ parent: 'recipient', key: 'id' }],
  },
  {
    canonical: 'sender_id',
    aliases: ['sender_id', 'senderId', 'psid', 'sender_psid', 'senderPsid', 'from_id'],
    nested: [{ parent: 'sender', key: 'id' }],
  },
  {
    // El `id` pelón NO cuenta como message_id (puede ser constante);
    // sí aparece en aliases_present para delatar ese mapeo.
    canonical: 'message_id',
    aliases: ['message_id', 'messageId', 'mid'],
    nested: [
      { parent: 'message', key: 'mid' },
      { parent: 'message', key: 'id' },
    ],
  },
  {
    canonical: 'text',
    aliases: ['text', 'message_text', 'messageText'],
    nested: [
      { parent: 'message', key: 'text' },
      { parent: 'message', key: 'body' },
    ],
  },
  {
    canonical: 'timestamp',
    aliases: ['timestamp', 'time', 'created_at', 'createdAt'],
  },
  {
    canonical: 'attachments',
    aliases: ['attachments', 'attachment'],
    nested: [{ parent: 'message', key: 'attachments' }],
  },
  {
    canonical: 'is_echo',
    aliases: ['is_echo', 'isEcho', 'from_page', 'fromPage', 'is_page_message'],
    nested: [{ parent: 'message', key: 'is_echo' }],
  },
];

/**
 * fields_present en nombres canónicos + aliases_present con el alias
 * exacto que trajo Pabbly (allowlist, sin claves arbitrarias). Así la
 * sombra valida el mapeo real en vez de mentir con camelCase.
 * Desenvuelve data/body solo si el anidado trae algún campo conocido
 * (un data vacío no debe tapar el payload de arriba).
 */
export function pabblyFieldsPresent(payload: Payload): {
  fields_present: string[];
  aliases_present: string[];
} {
  let root = payload;
  for (const wrapper of ['data', 'body']) {
    const nested = asObject(payload[wrapper]);
    if (
      nested &&
      FIELD_ALIASES.some(
        (f) =>
          f.aliases.some((a) => isPresent(nested[a])) ||
          (typeof nested.message === 'string' && isPresent(nested.message)),
      )
    ) {
      root = nested;
      break;
    }
  }

  const fields_present: string[] = [];
  const aliases_present: string[] = [];
  for (const field of FIELD_ALIASES) {
    let found = false;
    for (const alias of field.aliases) {
      if (isPresent(root[alias])) {
        found = true;
        aliases_present.push(alias);
      }
    }
    if (field.canonical === 'text' && typeof root.message === 'string' && isPresent(root.message)) {
      found = true;
      aliases_present.push('message');
    }
    for (const { parent, key } of field.nested ?? []) {
      const parentObj = asObject(root[parent]);
      if (parentObj && isPresent(parentObj[key])) {
        found = true;
        aliases_present.push(`${parent}.${key}`);
      }
    }
    if (found) fields_present.push(field.canonical);
  }
  if (isPresent(root.id)) aliases_present.push('id');
  return { fields_present, aliases_present };
}
