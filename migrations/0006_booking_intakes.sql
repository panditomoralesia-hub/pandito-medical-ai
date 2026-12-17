-- Intake durable de agendado por conversación (raíz 2026-12-17):
-- nombre/teléfono/correo/cobertura/visita/horario/privacidad ya no se
-- reconstruyen escaneando historial cada turno. Un dato guardado no
-- se pierde ni se vuelve a pedir; solo corrección explícita lo cambia.
CREATE TABLE IF NOT EXISTS booking_intakes (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  state_json TEXT NOT NULL DEFAULT '{}',
  phase TEXT NOT NULL DEFAULT 'collecting'
    CHECK (phase IN ('collecting','awaiting_confirmation','booked','cancelled')),
  pending_question TEXT,
  slot_date TEXT,
  slot_time TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_booking_intakes_tenant_phase
  ON booking_intakes(tenant_id, phase, updated_at DESC);
