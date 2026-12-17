/**
 * Provisionador de tenants P0 — PANDITO MEDICAL AI.
 *
 * Crea un consultorio nuevo COMPLETO y en un solo batch atómico de D1:
 * tenant + clínica principal + doctor (real si se nombra, placeholder
 * inactivo si no) + servicio plantilla INACTIVO sin precio + horarios
 * plantilla INACTIVOS + settings genéricos (site/faq/privacy públicos;
 * booking/automations/ai-settings/provisioning privados) + auditoría.
 * Si cualquier INSERT falla, el batch entero se revierte: nunca queda
 * un tenant a medias.
 *
 * Fail-closed por diseño (nada se hereda del primer consultorio):
 * - tenant status 'trial', is_demo=0; servicio is_active=0 con
 *   price_cents=0 (no se inventa precio) y horarios is_active=0: la
 *   página pública puede existir, pero no ofrece citas hasta que
 *   administración configure y active servicio/horarios reales.
 * - ai-settings nace enabled=false, canBook/canReschedule=false, SIN
 *   mainOffer y SIN assistantName, con rules genéricas propias. Las
 *   rules no vacías son la barrera contra el respaldo etapa 1 de
 *   worker/integrations/deepseek.ts (usesDefaultOffer: sin mainOffer
 *   NI rules heredaría oferta/identidad del primer consultorio); con
 *   rules propias ese respaldo nunca entra, y el PUT de ai-settings
 *   las preserva si el panel no manda otras.
 * - automations nace todo apagado y sin canales: ningún aviso sale
 *   hasta que administración lo encienda explícitamente.
 * - site/faq/privacy solo llevan los datos que el superadmin mandó;
 *   contacto/foto/messenger vacíos explícitos (tombstone: no resucita
 *   contacto ni foto de otro tenant por fallback del front).
 *
 * Idempotencia/conflicto: el slug es la clave natural (UNIQUE en
 * tenants). Con idempotencyKey, repetir la MISMA petición (misma
 * clave + mismo payload normalizado) devuelve el tenant ya creado con
 * created=false; mismo slug con otra clave u otro payload, o sin
 * clave, es 409 tenant_slug_conflict y no toca lo existente. La clave
 * no se guarda en claro: settings.provisioning (privado) guarda solo
 * SHA-256 de la clave y del payload canónico, en el mismo batch.
 * Una carrera de dos altas con el mismo slug la resuelve el UNIQUE:
 * la perdedora relee y responde replay o 409 según corresponda.
 *
 * No crea usuarios ni suscripción: el acceso del consultorio se da
 * después (invitación) y el cobro SaaS es manual; aquí no se inventan
 * precios de suscripción ni credenciales.
 */
import { id as newId, nowIso, sha256hex } from './lib/db';
import { RESERVED_SUBDOMAINS } from './lib/tenant-host';

export interface ProvisionTenantInput {
  slug: string;
  name: string;
  timezone: string;
  city: string | null;
  state: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  doctorName: string | null;
  specialty: string | null;
}

export interface ProvisionedTenantSummary {
  tenant: { id: string; slug: string; name: string; status: string; timezone: string; isDemo: boolean };
  clinic: { id: string; slug: string; name: string } | null;
  doctor: { id: string; fullName: string; isActive: boolean; placeholder: boolean } | null;
  service: { id: string; slug: string; name: string; isActive: boolean; priceCents: number } | null;
}

export type ProvisionTenantResult =
  | { ok: true; created: boolean; summary: ProvisionedTenantSummary }
  | { ok: false; status: 400 | 409; code: string; error: string };

const DEFAULT_TIMEZONE = 'America/Mexico_City';
/** Además de RESERVED_SUBDOMAINS (tenant-host): identidad del primer
 *  consultorio y palabras de plataforma. 'ginecologia' en especial:
 *  el front lo reconoce como tenant de la Dra. Blanca (isBlancaTenant)
 *  y un consultorio nuevo con ese slug heredaría su foto/contacto. */
const EXTRA_RESERVED_SLUGS = new Set([
  'ginecologia',
  'ginecologia-integral',
  'recepcionmedica',
  'pandito',
  'superadmin',
  'login',
  'registro',
  'signup',
  'auth',
  'cuenta',
  'privacidad',
  'terminos',
]);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

const ALLOWED_FIELDS = new Set([
  'slug', 'name', 'clinicName', 'clinic_name', 'timezone',
  'city', 'state', 'address', 'phone', 'email',
  'doctorName', 'doctor_name', 'specialty',
  'idempotencyKey', 'idempotency_key',
]);

type Row = Record<string, unknown>;

function fail(status: 400 | 409, code: string, error: string): ProvisionTenantResult {
  return { ok: false, status, code, error };
}

/** Slug normalizado (trim + minúsculas) o null si no es etiqueta válida. */
export function normalizeTenantSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const slug = raw.trim().toLowerCase();
  if (slug.length < 3 || slug.length > 63) return null;
  if (!SLUG_RE.test(slug)) return null;
  if (slug.includes('--') || slug.startsWith('xn--')) return null;
  if (/^\d+$/.test(slug)) return null; // puramente numérico: forma de IP
  if (RESERVED_SUBDOMAINS.has(slug) || EXTRA_RESERVED_SLUGS.has(slug)) return null;
  return slug;
}

function optionalText(
  value: unknown,
  max: number,
): { value: string | null } | { error: true } {
  if (value === undefined || value === null) return { value: null };
  if (typeof value !== 'string') return { error: true };
  const text = value.trim();
  if (!text) return { value: null };
  if (text.length > max || CONTROL_RE.test(text)) return { error: true };
  return { value: text };
}

function aliased(
  raw: Row,
  keys: string[],
): { value: unknown } | { conflict: true } {
  const present = keys.filter((k) => raw[k] !== undefined);
  if (!present.length) return { value: undefined };
  const first = raw[present[0] as string];
  if (present.some((k) => raw[k] !== first)) return { conflict: true };
  return { value: first };
}

export function validateProvisionInput(
  raw: unknown,
  idempotencyKeyHeader?: string | null,
):
  | { input: ProvisionTenantInput; idempotencyKey: string | null }
  | { error: ProvisionTenantResult } {
  const bad = (code: string, error: string) => ({ error: fail(400, code, error) });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return bad('invalid_tenant', 'La petición debe ser un objeto JSON.');
  }
  const body = raw as Row;
  // Whitelist estricta: un campo no reconocido (status, isDemo,
  // enabled, price…) no se ignora en silencio ni se honra; el alta
  // siempre nace trial/fail-closed.
  for (const key of Object.keys(body)) {
    if (!ALLOWED_FIELDS.has(key)) {
      return bad('unknown_field', `Campo no reconocido en el alta: «${key.slice(0, 40)}».`);
    }
  }

  const slug = normalizeTenantSlug(body.slug);
  if (!slug) {
    return bad(
      'invalid_slug',
      'El slug debe tener 3–63 caracteres (letras minúsculas, números y guiones simples, sin guion al inicio/fin) y no ser una palabra reservada.',
    );
  }

  const nameRaw = aliased(body, ['name', 'clinicName', 'clinic_name']);
  if ('conflict' in nameRaw) return bad('invalid_tenant', 'El nombre viene con valores distintos en name/clinicName.');
  const name = optionalText(nameRaw.value, 120);
  if ('error' in name || !name.value || name.value.length < 2) {
    return bad('invalid_tenant_name', 'El consultorio necesita un nombre de 2–120 caracteres.');
  }

  const timezoneRaw = optionalText(body.timezone, 64);
  if ('error' in timezoneRaw) return bad('invalid_timezone', 'La zona horaria no es válida.');
  const timezone = timezoneRaw.value ?? DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    return bad('invalid_timezone', 'La zona horaria no es válida (ej. America/Mexico_City).');
  }

  const fields: Record<string, { value: string | null } | { error: true }> = {
    city: optionalText(body.city, 80),
    state: optionalText(body.state, 80),
    address: optionalText(body.address, 300),
    phone: optionalText(body.phone, 20),
    email: optionalText(body.email, 160),
    specialty: optionalText(body.specialty, 80),
  };
  const doctorRaw = aliased(body, ['doctorName', 'doctor_name']);
  if ('conflict' in doctorRaw) return bad('invalid_tenant', 'El nombre del doctor viene con valores distintos en doctorName/doctor_name.');
  fields.doctorName = optionalText(doctorRaw.value, 120);
  for (const [key, parsed] of Object.entries(fields)) {
    if ('error' in parsed) return bad('invalid_tenant', `El campo «${key}» no es válido.`);
  }
  const text = (key: string) => (fields[key] as { value: string | null }).value;
  const email = text('email');
  if (email && !EMAIL_RE.test(email)) return bad('invalid_email', 'El correo no es válido.');
  const phone = text('phone');
  if (phone && (!/^[+()\-.\s\d]+$/.test(phone) || phone.replace(/\D/g, '').length < 7
    || phone.replace(/\D/g, '').length > 15)) {
    return bad('invalid_phone', 'El teléfono no es válido.');
  }
  const doctorName = text('doctorName');
  if (doctorName && doctorName.length < 2) {
    return bad('invalid_tenant', 'El nombre del doctor necesita al menos 2 caracteres.');
  }

  const keyRaw = aliased(body, ['idempotencyKey', 'idempotency_key']);
  if ('conflict' in keyRaw) return bad('invalid_idempotency_key', 'La clave de idempotencia viene con valores distintos.');
  const bodyKey = keyRaw.value === undefined || keyRaw.value === null ? null : keyRaw.value;
  const headerKey = idempotencyKeyHeader?.trim() ? idempotencyKeyHeader.trim() : null;
  if (bodyKey !== null && headerKey !== null && bodyKey !== headerKey) {
    return bad('invalid_idempotency_key', 'La clave de idempotencia del cuerpo y del encabezado no coinciden.');
  }
  const idempotencyKey = (bodyKey ?? headerKey) as string | null;
  if (idempotencyKey !== null
    && (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(idempotencyKey))) {
    return bad('invalid_idempotency_key', 'La clave de idempotencia debe tener 8–128 caracteres (letras, números, . _ : -).');
  }

  return {
    input: {
      slug,
      name: name.value,
      timezone,
      city: text('city'),
      state: text('state'),
      address: text('address'),
      phone,
      email,
      doctorName,
      specialty: text('specialty'),
    },
    idempotencyKey,
  };
}

/** Settings genéricos del alta. Sin identidad, precios ni contacto de
 *  ningún otro consultorio: solo lo que el superadmin mandó. */
export function genericTenantSettings(input: ProvisionTenantInput): {
  key: string;
  isPublic: 0 | 1;
  value: unknown;
}[] {
  const pending = [
    'servicio y precio reales',
    'horarios reales',
    'datos del doctor o doctora',
    ...(input.phone ? [] : ['teléfono de contacto']),
    ...(input.email ? [] : ['correo de contacto']),
    ...(input.address ? [] : ['dirección']),
    'formas de pago',
  ];
  const aiRules = [
    `Eres la asistente administrativa de ${input.name}.`,
    'Solo información administrativa confirmada de ESTE consultorio (servicios, precios, horarios y cómo agendar) tomada de su configuración.',
    'Nunca uses nombre, identidad, precios, servicios, dirección, teléfono ni horarios de ningún otro consultorio.',
    'Si un dato no está confirmado en la configuración, di que está por confirmar y escala a una persona; nunca lo inventes.',
    'Sin diagnósticos ni consejos médicos: escala a humano ante cualquier duda clínica. Emergencia: indica llamar al 911.',
    'Trato de usted, corto y amable. No insistas en agendar.',
  ].join(' ');
  return [
    {
      key: 'site',
      isPublic: 1,
      value: {
        name: input.name,
        clinicName: input.name,
        tagline: '',
        description: `${input.name}: consultorio en configuración.`,
        heroTitle: input.name,
        heroSubtitle: 'Estamos configurando nuestra agenda en línea. Muy pronto podrás reservar tu cita aquí.',
        heroCta: '',
        about: '',
        doctorName: input.doctorName ?? '',
        doctorTitle: input.specialty ?? '',
        doctorBio: '',
        doctorPhotoUrl: '',
        specialties: input.specialty ? [input.specialty] : [],
        education: [],
        quote: '',
        phone: input.phone ?? '',
        whatsapp: '',
        messengerUrl: '',
        mapUrl: '',
        email: input.email ?? '',
        address: input.address ?? '',
        city: input.city ?? '',
        hoursConfirmed: false,
        hoursNote: 'Horarios por confirmar.',
        pendingConfirmation: pending,
        disclaimer: 'La información de este consultorio está en configuración; los datos por confirmar se publicarán aquí en cuanto estén listos.',
      },
    },
    {
      key: 'faq',
      isPublic: 1,
      value: [
        {
          question: '¿Cómo agendo una cita?',
          answer: 'La agenda en línea de este consultorio está en configuración. En cuanto esté lista, podrás elegir servicio, día y horario en esta página.',
        },
        {
          question: '¿Qué hago si es una emergencia?',
          answer: 'Llama al 911 o acude de inmediato al servicio de urgencias más cercano.',
        },
      ],
    },
    {
      key: 'privacy',
      isPublic: 1,
      value: {
        title: 'Aviso de privacidad',
        version: '1',
        body: `Tus datos de contacto y de cita se usan solo para gestionar tu cita y enviarte avisos por el canal que elijas. No es expediente clínico: no envíes diagnósticos ni estudios por formularios o mensajes. Derechos ARCO: ${input.email ?? 'directamente con el consultorio'}.`,
        text: `Tus datos de contacto y de cita se usan solo para gestionar tu cita y enviarte avisos por el canal que elijas. No es expediente clínico: no envíes diagnósticos ni estudios por formularios o mensajes. Derechos ARCO: ${input.email ?? 'directamente con el consultorio'}.`,
      },
    },
    {
      key: 'booking',
      isPublic: 0,
      value: { minLeadMinutes: 120, slotMinutes: 30, horizonDays: 60 },
    },
    {
      key: 'automations',
      isPublic: 0,
      value: {
        confirmation: { enabled: false, channels: [] },
        reminder_24h: { enabled: false, channels: [] },
        reminder_2h: { enabled: false, channels: [] },
        waitlist_notify: { enabled: false, channels: [] },
        no_show_followup: { enabled: false, channels: [] },
      },
    },
    {
      key: 'ai-settings',
      isPublic: 0,
      value: {
        // Fail-closed: apagada hasta que administración la encienda con
        // su oferta/reglas reales. Sin mainOffer ni assistantName.
        enabled: false,
        provider: 'deepseek',
        model: 'deepseek-flash',
        tone: 'cálido y profesional, trato de usted',
        greeting: `Hola, gracias por escribir a ${input.name}. ¿En qué le puedo ayudar?`,
        fallbackMessage: 'Con gusto le ayudo. Para temas médicos específicos, el consultorio le atiende en consulta.',
        canBook: false,
        canReschedule: false,
        escalateOnMedical: true,
        rules: aiRules,
      },
    },
  ];
}

async function loadSummary(db: D1Database, tenantId: string): Promise<ProvisionedTenantSummary | null> {
  const tenant = await db
    .prepare('SELECT id, slug, name, status, timezone, is_demo FROM tenants WHERE id = ?')
    .bind(tenantId)
    .first<Row>();
  if (!tenant) return null;
  const clinic = await db
    .prepare('SELECT id, slug, name FROM clinics WHERE tenant_id = ? ORDER BY sort_order, created_at LIMIT 1')
    .bind(tenantId)
    .first<Row>();
  const doctor = await db
    .prepare('SELECT id, full_name, is_active FROM doctors WHERE tenant_id = ? ORDER BY sort_order, created_at LIMIT 1')
    .bind(tenantId)
    .first<Row>();
  const service = await db
    .prepare('SELECT id, slug, name, is_active, price_cents FROM services WHERE tenant_id = ? ORDER BY sort_order, created_at LIMIT 1')
    .bind(tenantId)
    .first<Row>();
  return {
    tenant: {
      id: String(tenant.id),
      slug: String(tenant.slug),
      name: String(tenant.name),
      status: String(tenant.status),
      timezone: String(tenant.timezone),
      isDemo: tenant.is_demo === 1 || tenant.is_demo === true,
    },
    clinic: clinic
      ? { id: String(clinic.id), slug: String(clinic.slug), name: String(clinic.name) }
      : null,
    doctor: doctor
      ? {
          id: String(doctor.id),
          fullName: String(doctor.full_name),
          isActive: doctor.is_active === 1 || doctor.is_active === true,
          placeholder: !(doctor.is_active === 1 || doctor.is_active === true),
        }
      : null,
    service: service
      ? {
          id: String(service.id),
          slug: String(service.slug),
          name: String(service.name),
          isActive: service.is_active === 1 || service.is_active === true,
          priceCents: Number(service.price_cents ?? 0),
        }
      : null,
  };
}

/** Si el slug ya existe: replay solo con misma clave + mismo payload. */
async function existingSlugResult(
  db: D1Database,
  slug: string,
  idempotencyKeyHash: string | null,
  payloadHash: string,
): Promise<ProvisionTenantResult | null> {
  const tenant = await db
    .prepare('SELECT id FROM tenants WHERE slug = ?')
    .bind(slug)
    .first<{ id: string }>();
  if (!tenant) return null;
  if (idempotencyKeyHash) {
    const row = await db
      .prepare("SELECT value FROM settings WHERE tenant_id = ? AND key = 'provisioning'")
      .bind(tenant.id)
      .first<{ value: string }>();
    try {
      const saved = row ? (JSON.parse(row.value) as Row) : null;
      if (saved
        && saved.idempotencyKeyHash === idempotencyKeyHash
        && saved.payloadHash === payloadHash) {
        const summary = await loadSummary(db, tenant.id);
        if (summary) return { ok: true, created: false, summary };
      }
    } catch {
      /* provisioning ilegible: conflicto, nunca replay a ciegas */
    }
  }
  return fail(
    409,
    'tenant_slug_conflict',
    `Ya existe un consultorio con el slug «${slug}». No se modificó nada.`,
  );
}

export async function provisionTenant(
  db: D1Database,
  rawInput: unknown,
  actor: { userId: string },
  idempotencyKeyHeader?: string | null,
): Promise<ProvisionTenantResult> {
  const validated = validateProvisionInput(rawInput, idempotencyKeyHeader);
  if ('error' in validated) return validated.error;
  const { input, idempotencyKey } = validated;

  // Payload canónico: el input ya normalizado, orden fijo de claves.
  const payloadHash = await sha256hex(JSON.stringify(input));
  const idempotencyKeyHash = idempotencyKey ? await sha256hex(idempotencyKey) : null;

  const existing = await existingSlugResult(db, input.slug, idempotencyKeyHash, payloadHash);
  if (existing) return existing;

  const now = nowIso();
  const tenantId = newId();
  const clinicId = newId();
  const doctorId = newId();
  const serviceId = newId();
  const doctorPlaceholder = !input.doctorName;

  const stmts: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO tenants (id, slug, name, status, timezone, locale, currency, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, 'trial', ?, 'es-MX', 'MXN', 0, ?, ?)`,
    ).bind(tenantId, input.slug, input.name, input.timezone, now, now),
    db.prepare(
      `INSERT INTO clinics (id, tenant_id, name, slug, address, city, state, phone, email, timezone, is_active, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, 'principal', ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
    ).bind(
      clinicId, tenantId, input.name, input.address, input.city, input.state,
      input.phone, input.email, input.timezone, now, now,
    ),
    db.prepare(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 30, ?, 0, ?, ?)`,
    ).bind(
      doctorId, tenantId, clinicId,
      input.doctorName ?? 'Por configurar',
      input.specialty,
      doctorPlaceholder ? 0 : 1,
      now, now,
    ),
    db.prepare(
      `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, category, description,
                             price_cents, currency, duration_minutes, buffer_before_minutes,
                             buffer_after_minutes, is_active, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Consulta general', 'consulta-general', NULL,
               'Servicio por configurar: administración debe poner nombre, precio y duración reales antes de activarlo.',
               0, 'MXN', 30, 0, 0, 0, 0, ?, ?)`,
    ).bind(serviceId, tenantId, clinicId, doctorId, now, now),
  ];

  // Horarios plantilla lun–vie 09:00–17:00 INACTIVOS: visibles para
  // editar, pero la disponibilidad los ignora hasta activarlos.
  for (let day = 1; day <= 5; day++) {
    stmts.push(db.prepare(
      `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id, day_of_week, open_time, close_time, is_active, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, '09:00', '17:00', 0, ?, ?)`,
    ).bind(newId(), tenantId, clinicId, day, now, now));
  }

  for (const setting of genericTenantSettings(input)) {
    stmts.push(db.prepare(
      `INSERT INTO settings (tenant_id, key, value, is_public, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(tenantId, setting.key, JSON.stringify(setting.value), setting.isPublic, now, now));
  }
  stmts.push(db.prepare(
    `INSERT INTO settings (tenant_id, key, value, is_public, created_at, updated_at)
     VALUES (?, 'provisioning', ?, 0, ?, ?)`,
  ).bind(
    tenantId,
    JSON.stringify({
      version: 1,
      idempotencyKeyHash,
      payloadHash,
      provisionedBy: actor.userId,
      provisionedAt: now,
    }),
    now, now,
  ));

  // Auditoría en el mismo batch (precedente admin-setup): metadata
  // fija sin PII — slug y banderas, nunca nombre/teléfono/correo.
  stmts.push(db.prepare(
    `INSERT INTO audit_logs (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json, created_at)
     VALUES (?, ?, ?, 'tenant.provision', 'tenant', ?, ?, ?)`,
  ).bind(
    newId(), tenantId, actor.userId, tenantId,
    JSON.stringify({ slug: input.slug, actor_role: 'superadmin', via_superadmin: true, doctor_placeholder: doctorPlaceholder }),
    now,
  ));

  try {
    await db.batch(stmts);
  } catch (err) {
    // Carrera: otro alta ganó el slug entre la lectura y el batch.
    // El batch perdedor se revirtió entero; se responde replay/409
    // contra lo que sí quedó, nunca un 500 ni un duplicado.
    const message = err instanceof Error ? err.message : '';
    if (/unique|constraint/i.test(message)) {
      const raced = await existingSlugResult(db, input.slug, idempotencyKeyHash, payloadHash);
      if (raced) return raced;
    }
    throw err;
  }

  const summary = await loadSummary(db, tenantId);
  if (!summary) throw new Error('tenant provisionado sin resumen legible');
  return { ok: true, created: true, summary };
}
