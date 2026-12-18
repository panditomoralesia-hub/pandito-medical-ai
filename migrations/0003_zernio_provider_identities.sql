-- PANDITO MEDICAL AI — 0003_zernio_provider_identities.sql
-- Mapeo de identidad de transporte Messenger por proveedor (Zernio
-- piloto 2026-12-16). La conversación/paciente siguen siendo las de
-- siempre (tenant + PSID + mid de Meta); esta tabla solo guarda los
-- IDs que el proveedor exige para responder (Zernio: accountId +
-- conversationId). Sin texto, sin nombres, sin secretos.
-- Compatible hacia atrás: la versión anterior del Worker ignora la
-- tabla; rollback de código no requiere revertir esta migración.
-- Idempotente (CREATE IF NOT EXISTS) para poder verificarla en local.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS provider_identities (
  id                       TEXT PRIMARY KEY,
  tenant_id                TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider                 TEXT NOT NULL
                           CHECK (provider IN ('meta','zapier','zernio')),
  page_id                  TEXT NOT NULL,
  psid                     TEXT NOT NULL,
  external_account_id      TEXT NOT NULL,
  external_conversation_id TEXT NOT NULL,
  external_profile_id      TEXT,
  conversation_id          TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  created_at               TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at               TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tenant_id, provider, page_id, psid),
  UNIQUE (provider, external_account_id, external_conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_provider_identities_tenant
  ON provider_identities(tenant_id, provider, psid);
