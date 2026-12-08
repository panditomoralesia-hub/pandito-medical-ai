-- ============================================================================
-- PANDITO MEDICAL AI — 0002_fixes.sql
-- Correcciones de la revisión 2 (docs/REVIEW-2.md, hallazgos 2 y 3):
--   1) payments: tipo ingreso/egreso (direction) + category/concept.
--   2) google_calendar_connections: conexión OAuth por tenant+doctora
--      para el espejo opcional de Google Calendar (multidoctora).
--      (La clave settings 'booking' NO es tabla: va en seed-demo.sql.)
--
-- IDEMPOTENCIA / CÓMO CORRE:
--   * Esta migración corre UNA sola vez, vía el sistema de migraciones
--     de D1 (wrangler d1 migrations apply), que registra las aplicadas
--     en d1_migrations y no la vuelve a ejecutar.
--   * SQLite/D1 no soporta ALTER TABLE ... ADD COLUMN IF NOT EXISTS,
--     así que los ALTER de payments NO son idempotentes por sí solos:
--     re-ejecutar este archivo a mano sobre una DB ya migrada fallará
--     con "duplicate column name". Eso es esperado; no re-correrlo.
--   * Lo que sí es idempotente aquí: CREATE TABLE/INDEX IF NOT EXISTS.
--   * En una DB nueva el orden es 0001_init.sql -> 0002_fixes.sql ->
--     seed-demo.sql (el seed sí es idempotente y puede repetirse).
--   * En una D1 ya sembrada, el INSERT OR IGNORE del seed NO actualiza
--     filas existentes: el parche de tenant/clinic/settings.site/
--     integrations messenger exige UPDATE explícito o base nueva.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- 1) payments: ingreso / egreso
-- amount_cents sigue >= 0 (0001); el signo lo da direction.
-- Los pagos ya sembrados quedan 'income' por el DEFAULT.
-- category/concept: clasificación libre, pensada sobre todo para egresos
-- sin cita (renta, insumos, nómina...); NULL si no se clasifica.
-- ----------------------------------------------------------------------------
ALTER TABLE payments ADD COLUMN direction TEXT NOT NULL DEFAULT 'income'
  CHECK (direction IN ('income', 'expense'));
ALTER TABLE payments ADD COLUMN category TEXT;
ALTER TABLE payments ADD COLUMN concept TEXT;

CREATE INDEX IF NOT EXISTS idx_payments_tenant_direction_paid
  ON payments(tenant_id, direction, paid_at);

-- ----------------------------------------------------------------------------
-- 2) google_calendar_connections: espejo Google Calendar por doctora
-- La plataforma/D1 es la fuente de verdad; Google es espejo opcional:
-- external_busy_slots bloquea disponibilidad y las citas se copian con
-- appointments.google_event_id. Una fila por (tenant, doctora): cada
-- doctora conecta su propio calendario con su propio OAuth.
-- encrypted_tokens: tokens OAuth CIFRADOS en la app (AES-GCM con
-- TOKEN_ENCRYPTION_KEY, formato v1.<ivB64>.<cipherB64>); jamás en claro,
-- jamás en seed. NULL = sin conectar / desconectada (al desconectar se
-- borran los tokens). scopes: scopes concedidos (texto/JSON, mínimos:
-- calendar.events + calendar.freebusy). status alineado con
-- integrations.status. last_sync_at: último sync exitoso (ISO UTC).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS google_calendar_connections (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  doctor_id        TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  calendar_id      TEXT,
  encrypted_tokens TEXT,
  scopes           TEXT,
  status           TEXT NOT NULL DEFAULT 'not_configured'
                   CHECK (status IN ('not_configured','disconnected','configured',
                                     'connected','error','disabled')),
  last_sync_at     TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tenant_id, doctor_id)
);
CREATE INDEX IF NOT EXISTS idx_google_calendar_connections_tenant
  ON google_calendar_connections(tenant_id, status);
