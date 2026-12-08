-- ============================================================================
-- PANDITO MEDICAL AI — 0001_init.sql
-- Esquema inicial D1 (SQLite). Plataforma propia de administración de
-- consultorios (inicialmente ginecología), SaaS multiconsultorio / multi-tenant.
--
-- CONVENCIONES (ver CONTRACT.md y docs/DATABASE.md):
--   * IDs: TEXT (uuid en producción, slug en demo).
--   * tenant_id TEXT en todo lo tenant-scoped; FK a tenants(id).
--   * Dinero: centavos enteros (price_cents, amount_cents). Nunca float.
--   * Fechas/horas: TEXT ISO-8601 UTC (ej. 2027-01-04T15:00:00.000Z).
--     La timezone del tenant (America/Mexico_City) se aplica al calcular
--     disponibilidad; en DB siempre UTC.
--   * business_hours usa hora local del tenant 'HH:MM' + day_of_week
--     (0=domingo ... 6=sábado, convención JS Date.getDay()).
--   * Booleanos: INTEGER 0/1 con CHECK.
--   * JSON: TEXT con sufijo _json (settings.value es JSON text).
--   * Celdas atómicas de cita: 5 minutos en appointment_slots
--     (GRID_SLOT_MINUTES del motor; duración + buffers en celdas de 5).
--     UNIQUE(doctor_id, slot_start) = anti-sobreposición ATÓMICA:
--     dos reservas simultáneas para el mismo doctor/hora -> una gana,
--     la otra viola el UNIQUE y su transacción/batch se revierte.
--     No confundir con el paso de candidatos (cada cuánto se ofrecen
--     inicios): lo manda doctors.slot_minutes cuando existe (seed: 40);
--     settings.booking.slotMinutes (seed/default: 15) es solo el paso
--     por defecto. Ninguno de los dos es el tamaño de la celda atómica.
--   * Mensajería: SOLO Facebook Messenger + correo (Resend).
--     SIN WhatsApp (orden de Pandito): ningún CHECK lo acepta.
--   * Google Calendar: espejo OPCIONAL. La plataforma es la fuente de
--     verdad; external_busy_slots guarda ocupados leídos de Google y
--     appointments.google_event_id enlaza la copia. Tokens de Google
--     NUNCA en claro y SOLO en google_calendar_connections.
--     encrypted_tokens (0002, cifrado AES-GCM en app); nunca en
--     integrations.config_json ni integrations.encrypted_config.
--   * Sin expedientes clínicos ni diagnósticos en este esquema:
--     solo administración (citas, pacientes-contacto, pagos, mensajes).
--   * Secretos NUNCA en DB en claro: password_hash (PBKDF2),
--     manage_token_hash / token_hash (hash), mfa_secret (cifrado en app
--     si se activa), integrations.encrypted_config (cifrado en app).
--     integrations.config_json es SOLO config no sensible.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- Tenants y suscripción SaaS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenants (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active'
              CHECK (status IN ('trial','active','suspended','cancelled')),
  timezone    TEXT NOT NULL DEFAULT 'America/Mexico_City',
  locale      TEXT NOT NULL DEFAULT 'es-MX',
  currency    TEXT NOT NULL DEFAULT 'MXN',
  is_demo     INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan                  TEXT NOT NULL DEFAULT 'basic',
  status                TEXT NOT NULL DEFAULT 'trial'
                        CHECK (status IN ('trial','active','past_due','cancelled','expired')),
  price_cents           INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  currency              TEXT NOT NULL DEFAULT 'MXN',
  billing_cycle         TEXT NOT NULL DEFAULT 'monthly'
                        CHECK (billing_cycle IN ('monthly','yearly')),
  current_period_start  TEXT,
  current_period_end    TEXT,
  cancel_at_period_end  INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (current_period_end IS NULL OR current_period_start IS NULL
         OR current_period_end > current_period_start)
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant ON subscriptions(tenant_id, status);

-- ----------------------------------------------------------------------------
-- Roles y usuarios
-- roles.name es la clave que guarda users.role (superadmin|clinic_admin|
-- doctor|receptionist). La migración siembra los 4 roles del contrato.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL UNIQUE
                   CHECK (name IN ('superadmin','clinic_admin','doctor','receptionist')),
  description      TEXT,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT OR IGNORE INTO roles (id, name, description, permissions_json) VALUES
  ('role-superadmin',    'superadmin',    'Administra la plataforma y todos los tenants', '["*"]'),
  ('role-clinic-admin',  'clinic_admin',  'Administra su consultorio (tenant)',           '["tenant:*"]'),
  ('role-doctor',        'doctor',        'Médico/a: ve y gestiona sus citas',            '["appointments:own","patients:read"]'),
  ('role-receptionist',  'receptionist',  'Recepción: citas, pacientes y pagos',          '["appointments:*","patients:*","payments:*"]');

CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  -- NULL solo para superadmin (plataforma, sin tenant propio).
  tenant_id      TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  email          TEXT NOT NULL UNIQUE,
  -- Formato: pbkdf2$<iter>$<saltB64>$<hashB64> (PBKDF2-HMAC-SHA256).
  password_hash  TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  role           TEXT NOT NULL REFERENCES roles(name),
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  -- Secreto TOTP cifrado en app si MFA se activa; NULL = sin MFA.
  mfa_secret     TEXT,
  mfa_enabled    INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0,1)),
  last_login_at  TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  -- Coherencia rol/tenant: superadmin sin tenant; los demás con tenant.
  CHECK ((role = 'superadmin' AND tenant_id IS NULL)
      OR (role <> 'superadmin' AND tenant_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id, role);

-- Sesiones: se guarda el HASH del token de cookie, nunca el token en claro.
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id    TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT,
  last_seen_at TEXT,
  ip_hash      TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, expires_at);

-- ----------------------------------------------------------------------------
-- Clínicas, doctores, servicios
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinics (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL,
  address     TEXT,
  city        TEXT,
  state       TEXT,
  postal_code TEXT,
  phone       TEXT,
  email       TEXT,
  timezone    TEXT NOT NULL DEFAULT 'America/Mexico_City',
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_clinics_tenant ON clinics(tenant_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS doctors (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  clinic_id           TEXT REFERENCES clinics(id) ON DELETE SET NULL,
  user_id             TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  full_name           TEXT NOT NULL,
  specialty           TEXT,
  -- Cédula profesional (dato público de la ficha; opcional).
  professional_license TEXT,
  bio                 TEXT,
  photo_url           TEXT,
  email               TEXT,
  phone               TEXT,
  color               TEXT,
  -- Paso de candidatos de inicio por doctor (seed: 40), NO el tamaño de
  -- la celda atómica de appointment_slots, que es siempre de 5 min.
  slot_minutes        INTEGER NOT NULL DEFAULT 15 CHECK (slot_minutes IN (5,10,15,20,30,40,60)),
  -- Espejo Google Calendar (opcional): calendario destino/lectura del doctor.
  google_calendar_id  TEXT,
  is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  sort_order          INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_doctors_tenant ON doctors(tenant_id, is_active, sort_order);
CREATE INDEX IF NOT EXISTS idx_doctors_clinic ON doctors(clinic_id);

CREATE TABLE IF NOT EXISTS services (
  id                   TEXT PRIMARY KEY,
  tenant_id            TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- NULL = disponible en todas las clínicas / con cualquier doctor del tenant.
  clinic_id            TEXT REFERENCES clinics(id) ON DELETE SET NULL,
  doctor_id            TEXT REFERENCES doctors(id) ON DELETE SET NULL,
  name                 TEXT NOT NULL,
  slug                 TEXT NOT NULL,
  category             TEXT,
  description          TEXT,
  price_cents          INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  currency             TEXT NOT NULL DEFAULT 'MXN',
  duration_minutes     INTEGER NOT NULL DEFAULT 30
                       CHECK (duration_minutes > 0 AND duration_minutes % 5 = 0),
  buffer_before_minutes INTEGER NOT NULL DEFAULT 0
                       CHECK (buffer_before_minutes >= 0 AND buffer_before_minutes % 5 = 0),
  buffer_after_minutes INTEGER NOT NULL DEFAULT 0
                       CHECK (buffer_after_minutes >= 0 AND buffer_after_minutes % 5 = 0),
  color                TEXT,
  is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  sort_order           INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_services_tenant ON services(tenant_id, is_active, sort_order);

-- ----------------------------------------------------------------------------
-- Horarios y bloqueos
-- business_hours: una fila por bloque (ej. lun 09:00-14:00 y lun 16:00-19:00;
-- el descanso es el hueco entre bloques). doctor_id NULL = horario de la
-- clínica; con doctor_id = horario propio que sustituye/complementa según
-- la lógica de disponibilidad (agente 3).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS business_hours (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  clinic_id   TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  doctor_id   TEXT REFERENCES doctors(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0=domingo
  open_time   TEXT NOT NULL CHECK (open_time  GLOB '[0-2][0-9]:[0-5][0-9]'),
  close_time  TEXT NOT NULL CHECK (close_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (close_time > open_time)
);
-- UNIQUE con COALESCE porque doctor_id puede ser NULL (NULLs no colisionan).
CREATE UNIQUE INDEX IF NOT EXISTS uq_business_hours_block
  ON business_hours(tenant_id, clinic_id, COALESCE(doctor_id,''), day_of_week, open_time);
CREATE INDEX IF NOT EXISTS idx_business_hours_lookup
  ON business_hours(tenant_id, clinic_id, doctor_id, day_of_week);

CREATE TABLE IF NOT EXISTS blocked_slots (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  clinic_id   TEXT REFERENCES clinics(id) ON DELETE CASCADE,
  doctor_id   TEXT REFERENCES doctors(id) ON DELETE CASCADE,
  starts_at   TEXT NOT NULL,  -- ISO UTC
  ends_at     TEXT NOT NULL,  -- ISO UTC
  reason      TEXT,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_blocked_slots_lookup
  ON blocked_slots(tenant_id, doctor_id, starts_at, ends_at);

-- Ocupados leídos de fuentes externas (Google Calendar espejo).
-- La plataforma es la fuente de verdad: estas filas solo BLOQUEAN
-- disponibilidad; nunca crean citas. Se refrescan por sync (borrar +
-- reinsertar por doctor/source, o upsert por UNIQUE doctor+external_id).
CREATE TABLE IF NOT EXISTS external_busy_slots (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  doctor_id   TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  starts_at   TEXT NOT NULL,  -- ISO UTC
  ends_at     TEXT NOT NULL,  -- ISO UTC
  source      TEXT NOT NULL DEFAULT 'google_calendar'
              CHECK (source IN ('google_calendar')),
  external_id TEXT NOT NULL,  -- id del evento en Google
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (ends_at > starts_at),
  UNIQUE (doctor_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_external_busy_lookup
  ON external_busy_slots(tenant_id, doctor_id, starts_at, ends_at);

-- ----------------------------------------------------------------------------
-- Pacientes (solo datos de contacto/administración; SIN expediente clínico)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patients (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  full_name         TEXT NOT NULL,
  phone             TEXT,
  email             TEXT,
  date_of_birth     TEXT,  -- YYYY-MM-DD, opcional
  -- Canal preferido de aviso: correo y/o Messenger. Sin WhatsApp.
  preferred_channel TEXT NOT NULL DEFAULT 'email'
                    CHECK (preferred_channel IN ('email','messenger','both')),
  messenger_psid    TEXT,  -- PSID de Messenger si el paciente escribió por ahí
  notes             TEXT,  -- notas ADMINISTRATIVAS (no clínicas)
  is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_patients_tenant ON patients(tenant_id, is_active, full_name);
-- Un correo por tenant (cuando existe); el teléfono puede compartirse (familia).
CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_tenant_email
  ON patients(tenant_id, email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_tenant_psid
  ON patients(tenant_id, messenger_psid) WHERE messenger_psid IS NOT NULL;

-- ----------------------------------------------------------------------------
-- Citas
-- Estados (contrato): pending|reserved|confirmed|waiting|in_consultation|
-- completed|cancelled|no_show.
-- code: folio público único (ej. PM-XXXXXX). manage_token_hash: hash del
-- token del enlace público /manage/:token (el token en claro solo va en
-- la respuesta 201 / correo; en DB solo su hash).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS appointments (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  clinic_id         TEXT NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  doctor_id         TEXT NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
  service_id        TEXT NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  patient_id        TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  code              TEXT NOT NULL UNIQUE,
  starts_at         TEXT NOT NULL,  -- ISO UTC (API: startAt)
  ends_at           TEXT NOT NULL,  -- ISO UTC (API: endAt)
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','reserved','confirmed','waiting',
                                      'in_consultation','completed','cancelled','no_show')),
  notify_channel    TEXT NOT NULL DEFAULT 'email'
                    CHECK (notify_channel IN ('email','messenger','both')),
  consent_given     INTEGER NOT NULL DEFAULT 0 CHECK (consent_given IN (0,1)),
  consent_at        TEXT,
  manage_token_hash TEXT UNIQUE,
  source            TEXT NOT NULL DEFAULT 'web'
                    CHECK (source IN ('web','messenger','admin','phone','walk_in','demo')),
  -- Snapshot del precio al reservar (el servicio puede cambiar después).
  price_cents       INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  currency          TEXT NOT NULL DEFAULT 'MXN',
  notes             TEXT,  -- nota del paciente / administrativa (no clínica)
  internal_notes    TEXT,
  -- Espejo Google Calendar (opcional): id del evento copiado a Google.
  google_event_id   TEXT,
  confirmed_at      TEXT,
  cancelled_at      TEXT,
  cancellation_reason TEXT,
  completed_at      TEXT,
  created_by        TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (ends_at > starts_at),
  CHECK (consent_given = 0 OR consent_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_appointments_tenant_start
  ON appointments(tenant_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_doctor_start
  ON appointments(doctor_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_patient
  ON appointments(patient_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_status
  ON appointments(tenant_id, status, starts_at);

-- Celdas atómicas de 5 min que ocupa cada cita (duración + buffers;
-- ej. 40 min sin buffer = 8 celdas). El paso de candidatos ofrecidos es
-- otra cosa: doctors.slot_minutes cuando existe (seed: 40), con
-- settings.booking.slotMinutes (seed/default: 15) como paso por defecto;
-- ninguno define el tamaño de estas celdas.
-- UNIQUE(doctor_id, slot_start) = candado atómico anti-sobreposición.
-- Al cancelar/reagendar, la app DEBE borrar las celdas viejas en el mismo
-- batch que actualiza la cita, para liberar el horario.
CREATE TABLE IF NOT EXISTS appointment_slots (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  doctor_id      TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  clinic_id      TEXT REFERENCES clinics(id) ON DELETE CASCADE,
  slot_start     TEXT NOT NULL,  -- ISO UTC, inicio de celda atómica de 5 min
  slot_end       TEXT NOT NULL,  -- ISO UTC, slot_start + 5 min
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (slot_end > slot_start),
  UNIQUE (doctor_id, slot_start)
);
CREATE INDEX IF NOT EXISTS idx_appointment_slots_appointment
  ON appointment_slots(appointment_id);
CREATE INDEX IF NOT EXISTS idx_appointment_slots_tenant
  ON appointment_slots(tenant_id, slot_start);

CREATE TABLE IF NOT EXISTS appointment_status_history (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  from_status    TEXT CHECK (from_status IS NULL OR from_status IN
                   ('pending','reserved','confirmed','waiting',
                    'in_consultation','completed','cancelled','no_show')),
  to_status      TEXT NOT NULL CHECK (to_status IN
                   ('pending','reserved','confirmed','waiting',
                    'in_consultation','completed','cancelled','no_show')),
  changed_by     TEXT REFERENCES users(id) ON DELETE SET NULL, -- NULL = paciente/sistema
  reason         TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_status_history_appointment
  ON appointment_status_history(appointment_id, created_at);

-- Lista de espera (POST /api/public/waitlist).
CREATE TABLE IF NOT EXISTS waitlist (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  clinic_id       TEXT REFERENCES clinics(id) ON DELETE SET NULL,
  service_id      TEXT REFERENCES services(id) ON DELETE SET NULL,
  doctor_id       TEXT REFERENCES doctors(id) ON DELETE SET NULL,
  patient_id      TEXT REFERENCES patients(id) ON DELETE SET NULL,
  appointment_id  TEXT REFERENCES appointments(id) ON DELETE SET NULL,
  full_name       TEXT NOT NULL,
  phone           TEXT,
  email           TEXT,
  preferred_date  TEXT,  -- YYYY-MM-DD (hora local del tenant)
  preferred_time  TEXT,  -- texto libre u 'HH:MM' preferido
  notify_channel  TEXT NOT NULL DEFAULT 'email'
                  CHECK (notify_channel IN ('email','messenger','both')),
  consent_given   INTEGER NOT NULL DEFAULT 0 CHECK (consent_given IN (0,1)),
  consent_at      TEXT,
  status          TEXT NOT NULL DEFAULT 'waiting'
                  CHECK (status IN ('waiting','contacted','booked','cancelled','expired')),
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_waitlist_tenant
  ON waitlist(tenant_id, status, preferred_date);

-- ----------------------------------------------------------------------------
-- Conversaciones y mensajes (Messenger + correo; SIN WhatsApp)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  patient_id      TEXT REFERENCES patients(id) ON DELETE SET NULL,
  channel         TEXT NOT NULL DEFAULT 'messenger'
                  CHECK (channel IN ('messenger','email')),
  external_id     TEXT,  -- PSID de Messenger / hilo de correo
  status          TEXT NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','pending','closed')),
  ai_enabled      INTEGER NOT NULL DEFAULT 1 CHECK (ai_enabled IN (0,1)),
  ai_paused       INTEGER NOT NULL DEFAULT 0 CHECK (ai_paused IN (0,1)),
  assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  unread_count    INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  last_message_at TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_external
  ON conversations(tenant_id, channel, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_conversations_tenant
  ON conversations(tenant_id, status, last_message_at);

CREATE TABLE IF NOT EXISTS messages (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id     TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  channel             TEXT NOT NULL DEFAULT 'messenger'
                      CHECK (channel IN ('messenger','email')),
  direction           TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  sender_type         TEXT NOT NULL DEFAULT 'patient'
                      CHECK (sender_type IN ('patient','ai','human','system')),
  sender_user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  external_message_id TEXT,
  body                TEXT NOT NULL DEFAULT '',
  metadata_json       TEXT NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'received'
                      CHECK (status IN ('received','sent','delivered','read','failed')),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_external
  ON messages(channel, external_message_id) WHERE external_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_conversation
  ON messages(conversation_id, created_at);

-- ----------------------------------------------------------------------------
-- Integraciones (estado/config no sensible; secretos en Worker Secrets
-- o cifrados en encrypted_config, NUNCA en claro)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS integrations (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider         TEXT NOT NULL
                   CHECK (provider IN ('meta_messenger','deepseek','resend',
                                       'turnstile','google_calendar')),
  status           TEXT NOT NULL DEFAULT 'not_configured'
                   CHECK (status IN ('not_configured','disconnected','configured',
                                     'connected','error','disabled')),
  -- SOLO config no sensible (ej. page_id, from_email, calendar_id).
  config_json      TEXT NOT NULL DEFAULT '{}',
  -- Config sensible CIFRADA en la app (v1.<ivB64>.<cipherB64>); jamás
  -- claro. NO es donde van los tokens OAuth de Google: esos van solo
  -- en google_calendar_connections.encrypted_tokens (0002, AES-GCM).
  encrypted_config TEXT,
  last_tested_at   TEXT,
  last_error       TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tenant_id, provider)
);

-- ----------------------------------------------------------------------------
-- Notificaciones: plantillas, jobs (cron */15) y logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notification_templates (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key            TEXT NOT NULL,  -- ej. appointment_confirmation, appointment_reminder
  channel        TEXT NOT NULL DEFAULT 'email'
                 CHECK (channel IN ('email','messenger')),
  name           TEXT NOT NULL,
  subject        TEXT,           -- solo correo
  body           TEXT NOT NULL,  -- con variables {{patient_name}} etc.
  variables_json TEXT NOT NULL DEFAULT '[]',
  locale         TEXT NOT NULL DEFAULT 'es-MX',
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tenant_id, key, channel)
);

CREATE TABLE IF NOT EXISTS notification_jobs (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id   TEXT REFERENCES appointments(id) ON DELETE CASCADE,
  patient_id       TEXT REFERENCES patients(id) ON DELETE SET NULL,
  template_key     TEXT,
  channel          TEXT NOT NULL CHECK (channel IN ('email','messenger')),
  recipient        TEXT NOT NULL,  -- correo o PSID según canal
  payload_json     TEXT NOT NULL DEFAULT '{}',
  scheduled_at     TEXT NOT NULL,  -- ISO UTC; el cron procesa vencidos
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','processing','sent','failed','cancelled')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts     INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
  last_error       TEXT,
  idempotency_key  TEXT UNIQUE,
  locked_at        TEXT,
  sent_at          TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notification_jobs_due
  ON notification_jobs(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_notification_jobs_tenant
  ON notification_jobs(tenant_id, status, scheduled_at);

CREATE TABLE IF NOT EXISTS notification_logs (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id              TEXT REFERENCES notification_jobs(id) ON DELETE SET NULL,
  appointment_id      TEXT REFERENCES appointments(id) ON DELETE SET NULL,
  template_key        TEXT,
  channel             TEXT NOT NULL CHECK (channel IN ('email','messenger')),
  recipient           TEXT,
  provider            TEXT,  -- resend | meta_messenger | demo
  provider_message_id TEXT,
  status              TEXT NOT NULL DEFAULT 'sent'
                      CHECK (status IN ('sent','failed','skipped','demo')),
  error               TEXT,
  sent_at             TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notification_logs_tenant
  ON notification_logs(tenant_id, created_at);

-- ----------------------------------------------------------------------------
-- Consentimientos, base de conocimiento (FAQ para IA), pagos
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consents (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  patient_id     TEXT REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id TEXT REFERENCES appointments(id) ON DELETE SET NULL,
  type           TEXT NOT NULL
                 CHECK (type IN ('privacy','terms','notifications','marketing')),
  granted        INTEGER NOT NULL DEFAULT 1 CHECK (granted IN (0,1)),
  version        TEXT,  -- versión del aviso de privacidad aceptada
  ip_hash        TEXT,  -- hash, nunca IP en claro
  user_agent     TEXT,
  granted_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_consents_patient ON consents(patient_id, type);

CREATE TABLE IF NOT EXISTS knowledge_base (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category    TEXT,
  title       TEXT NOT NULL,
  question    TEXT,
  answer      TEXT NOT NULL,
  content     TEXT,  -- texto largo opcional para contexto de la IA
  tags_json   TEXT NOT NULL DEFAULT '[]',
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_knowledge_base_tenant
  ON knowledge_base(tenant_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS payments (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id      TEXT REFERENCES appointments(id) ON DELETE SET NULL,
  patient_id          TEXT REFERENCES patients(id) ON DELETE SET NULL,
  amount_cents        INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency            TEXT NOT NULL DEFAULT 'MXN',
  method              TEXT NOT NULL DEFAULT 'cash'
                      CHECK (method IN ('cash','transfer','card','mercado_pago','other')),
  status              TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','paid','failed','refunded','cancelled')),
  provider            TEXT,
  provider_payment_id TEXT,
  idempotency_key     TEXT,
  paid_at             TEXT,
  notes               TEXT,
  created_by          TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_idempotency
  ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_tenant
  ON payments(tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_appointment ON payments(appointment_id);

-- ----------------------------------------------------------------------------
-- Settings (clave-valor JSON por tenant), auditoría, webhooks, rate limits
-- Claves públicas del contrato: site, faq, privacy (is_public=1).
-- Otras: automations, ai-settings, etc. (is_public=0).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL DEFAULT '{}',  -- JSON text
  is_public  INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, key)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT REFERENCES tenants(id) ON DELETE SET NULL, -- NULL = plataforma
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  action       TEXT NOT NULL,       -- ej. appointment.create, settings.update
  entity_type  TEXT,
  entity_id    TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_hash      TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant
  ON audit_logs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
  ON audit_logs(entity_type, entity_id);

-- Idempotencia de webhooks: UNIQUE(provider, external_event_id) hace que
-- un reintento de Meta/Google se detecte y no se procese dos veces.
CREATE TABLE IF NOT EXISTS webhook_events (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT REFERENCES tenants(id) ON DELETE SET NULL,
  provider          TEXT NOT NULL
                    CHECK (provider IN ('meta_messenger','google_calendar')),
  external_event_id TEXT NOT NULL,
  event_type        TEXT,
  payload_json      TEXT NOT NULL DEFAULT '{}',
  status            TEXT NOT NULL DEFAULT 'received'
                    CHECK (status IN ('received','processed','failed','ignored')),
  error             TEXT,
  processed_at      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (provider, external_event_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_status
  ON webhook_events(status, created_at);

-- Rate limiting por ventana fija (agente 4): bucket_key ej.
-- 'login:<ip_hash>' o 'public-booking:<tenant>:<ip_hash>'.
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key   TEXT PRIMARY KEY,
  count        INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  window_start TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_expires ON rate_limits(expires_at);
