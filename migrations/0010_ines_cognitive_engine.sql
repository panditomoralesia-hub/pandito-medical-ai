-- Inés 2.0 Cognitive Engine (worker/cognitive/store.ts): snapshot
-- XState + memoria estructurada por conversación y bitácora de turnos
-- por códigos. Privacidad por diseño: NO hay columnas de texto crudo
-- ni de contacto (sin body/nombre/teléfono/correo/PSID); nombre,
-- teléfono y correo siguen viviendo solo en booking_intakes/pacientes
-- con sus reglas actuales. memory_json guarda hechos estructurados
-- (banderas de presencia, servicio/horario ofrecido, resumen
-- administrativo breve) y snapshot_json el estado de la máquina;
-- ninguno debe llevar texto del paciente ni datos de contacto.
-- Retención: conteo dry-run en worker/integrations/retention.ts
-- (conversaciones 12 meses como Messenger, turnos 12 meses como
-- auditoría/ai_turns), sin purga hasta definir plazo legal; al
-- purgarse la conversación, ambas tablas caen por ON DELETE CASCADE.
-- Respaldo: cognitive_turns entra a la allowlist como ai_turns;
-- cognitive_conversations se excluye (estado derivado, se reconstruye
-- vacío tras restaurar; ver worker/integrations/backup.ts).
CREATE TABLE IF NOT EXISTS cognitive_conversations (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  -- Código de estado XState (shared/cognitive/schema.ts), nunca texto
  -- libre: minúsculas/guion bajo acotados para que un estado nuevo en
  -- código no rompa el guardado antes de actualizar esta migración.
  state TEXT NOT NULL DEFAULT 'idle'
    CHECK (length(state) BETWEEN 1 AND 64
      AND state NOT GLOB '*[^a-z_]*'),
  memory_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(memory_json) AND length(memory_json) <= 65536),
  snapshot_json TEXT
    CHECK (snapshot_json IS NULL
      OR (json_valid(snapshot_json) AND length(snapshot_json) <= 65536)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, conversation_id)
);
-- Retención/conteo por tenant y antigüedad; la PK ya cubre la
-- lectura puntual (tenant_id, conversation_id) de store.load.
CREATE INDEX IF NOT EXISTS idx_cognitive_conversations_tenant_updated
  ON cognitive_conversations(tenant_id, updated_at);

CREATE TABLE IF NOT EXISTS cognitive_turns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  -- Solo códigos (intent/action de shared/cognitive/schema.ts y
  -- outcome shadow/replied/executed/execution_failed del
  -- orquestador), jamás el mensaje: sin espacios ni arrobas, un
  -- texto crudo o un correo no caben en estas columnas.
  intent TEXT NOT NULL
    CHECK (length(intent) BETWEEN 1 AND 64
      AND intent NOT GLOB '*[^a-z_]*'),
  action TEXT NOT NULL
    CHECK (length(action) BETWEEN 1 AND 64
      AND action NOT GLOB '*[^a-z_]*'),
  outcome TEXT NOT NULL
    CHECK (length(outcome) BETWEEN 1 AND 64
      AND outcome NOT GLOB '*[^a-z_]*'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Retención/conteo por tenant y antigüedad (como ai_turns).
CREATE INDEX IF NOT EXISTS idx_cognitive_turns_tenant_created
  ON cognitive_turns(tenant_id, created_at);
-- Historial por conversación y borrado en cascada al purgar la
-- conversación sin barrer toda la tabla.
CREATE INDEX IF NOT EXISTS idx_cognitive_turns_conversation_created
  ON cognitive_turns(conversation_id, created_at);
