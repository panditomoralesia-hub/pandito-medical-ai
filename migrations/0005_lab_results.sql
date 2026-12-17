-- Portal privado de resultados. Archivo en R2 privado (MEDIA), nunca público.
-- Token/código solo como hash; aprobación humana obligatoria antes de avisar.
CREATE TABLE IF NOT EXISTS lab_results (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  patient_id TEXT REFERENCES patients(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'Resultado',
  original_filename TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('application/pdf','image/jpeg','image/png')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256 TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending_match'
    CHECK (status IN ('pending_match','pending_approval','approved','revoked')),
  match_status TEXT NOT NULL DEFAULT 'unmatched'
    CHECK (match_status IN ('exact','ambiguous','unmatched','manual')),
  candidate_ids_json TEXT NOT NULL DEFAULT '[]',
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  access_token_hash TEXT UNIQUE,
  access_code_hash TEXT,
  token_expires_at TEXT,
  notified_at TEXT,
  reminder_sent_at TEXT,
  viewed_at TEXT,
  download_count INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  failed_code_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_code_attempts >= 0),
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_lab_results_tenant_status
  ON lab_results(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_results_patient
  ON lab_results(tenant_id, patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_results_reminder
  ON lab_results(status, notified_at, viewed_at, reminder_sent_at);

CREATE TABLE IF NOT EXISTS lab_result_access_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  result_id TEXT NOT NULL REFERENCES lab_results(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('view','download','failed_code','locked')),
  ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_lab_result_access_result
  ON lab_result_access_logs(result_id, created_at DESC);
