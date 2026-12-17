-- CRM: embudo de pacientes (2026-12-17). La etapa se DERIVA de
-- conversación + intake + citas + lista de espera (worker/crm.ts);
-- esta tabla solo guarda lo manual: etiquetas, responsable,
-- seguimiento, notas administrativas y etapa forzada opcional.
-- Sin datos clínicos.
CREATE TABLE IF NOT EXISTS crm_cases (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  stage_override TEXT CHECK (stage_override IS NULL OR stage_override IN
    ('nuevo','interesado','agendando','agendada','confirmada','atendida','cancelada','no_asistio')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  follow_up_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_crm_cases_tenant_followup
  ON crm_cases(tenant_id, follow_up_at);
