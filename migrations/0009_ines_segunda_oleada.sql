-- Segunda oleada Inés: observabilidad sin PII, incidentes operativos,
-- motivo de pausa/atención. Sin texto de pacientes ni PSID en claro.
CREATE TABLE IF NOT EXISTS ai_turns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  turn_key_hash TEXT NOT NULL,
  local_date TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'messenger',
  transport TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  route TEXT,
  assistant_status TEXT,
  outcome TEXT,
  fallback_reason TEXT,
  error_code TEXT,
  model_calls INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  total_ms INTEGER,
  model_ms_total INTEGER,
  send_status TEXT,
  UNIQUE (tenant_id, turn_key_hash)
);
CREATE INDEX IF NOT EXISTS idx_ai_turns_tenant_started ON ai_turns(tenant_id, started_at);
CREATE TABLE IF NOT EXISTS ai_model_calls (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  turn_id TEXT REFERENCES ai_turns(id) ON DELETE CASCADE,
  round INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  duration_ms INTEGER,
  model_requested TEXT,
  model_reported TEXT,
  reasoning_effort TEXT,
  http_status INTEGER,
  finish_reason TEXT,
  outcome TEXT,
  error_code TEXT,
  prompt_tokens INTEGER,
  cache_hit_tokens INTEGER,
  cache_miss_tokens INTEGER,
  completion_tokens INTEGER,
  reasoning_tokens INTEGER,
  total_tokens INTEGER,
  usage_status TEXT,
  cost_microusd INTEGER,
  pricing_version TEXT,
  cost_status TEXT
);
CREATE INDEX IF NOT EXISTS idx_ai_calls_tenant_started ON ai_model_calls(tenant_id, started_at);
CREATE TABLE IF NOT EXISTS ops_incidents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT,
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  resolved_at TEXT,
  UNIQUE (tenant_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_ops_incidents_open ON ops_incidents(tenant_id, status, first_seen_at);
ALTER TABLE conversations ADD COLUMN pause_reason TEXT;
ALTER TABLE conversations ADD COLUMN paused_at TEXT;
ALTER TABLE conversations ADD COLUMN resume_after TEXT;
ALTER TABLE conversations ADD COLUMN attention_reason TEXT;
ALTER TABLE conversations ADD COLUMN attention_since TEXT;
