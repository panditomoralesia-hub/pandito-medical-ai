/**
 * Respaldo lógico cifrado de D1 hacia un bucket R2 privado y dedicado.
 *
 * ESTADO: este módulo NO está cableado a rutas ni al cron. Importarlo no
 * lee D1, no escribe R2 y no programa nada. Para activarlo, el coordinador
 * debe agregar explícitamente el binding dedicado `BACKUPS` (nunca reutilizar
 * `MEDIA`, que puede servir archivos), las variables de abajo y un caller
 * autorizado (preferentemente Worker dedicado sin rutas públicas y cron
 * aprobado; si va en el Worker principal, superadmin + same-origin +
 * auditoría). Sin esa configuración completa, exportar/verificar es no-op
 * fail-closed y ni siquiera consulta D1/R2.
 *
 * Configuración explícita requerida para exportar:
 * - `BACKUP_ENABLED='true'` (string exacto salvo trim/mayúsculas).
 * - `BACKUP_PRIVATE_BUCKET_CONFIRMED='true'`: acuse operativo de que el
 *   bucket de `BACKUPS` es privado, sin acceso público ni dominio público,
 *   con lifecycle/lock definidos fuera de este módulo. El binding por sí
 *   solo no permite comprobar la privacidad real del bucket.
 * - Binding `BACKUPS` (R2) y binding `DB` (D1) utilizables.
 * - `BACKUP_RECIPIENT_PUBLIC_KEY`: clave pública RSA-OAEP de 3072+ bits en
 *   SPKI/base64url, generada fuera de Cloudflare. Es configuración no
 *   sensible: el entorno que exporta puede cifrar, pero NO descifrar.
 * - `BACKUP_KEY_ID`: identificador opaco de ese par de claves para rotación.
 * - La clave privada correspondiente (`BACKUP_PRIVATE_KEY`, PKCS8/base64url)
 *   vive fuera de Cloudflare (gestor de contraseñas + copia offline) y está
 *   PROHIBIDA en el entorno de exportación: si aparece, exportar se bloquea.
 * - Entorno coherente: demo explícito, o APP_ENV='production'|'staging'
 *   con DEMO_MODE='false'. Señales contradictorias bloquean siempre.
 * - En demo, además `BACKUP_ALLOW_DEMO_EXPORT='true'`; sin ese segundo
 *   opt-in no se lee D1 ni se escribe R2. El objeto demo va bajo `demo/`.
 * Opcional: `BACKUP_PREFIX` (slug estricto; default
 * `pandito-medical-ai/backups`).
 *
 * Verificar en R2 exige además `BACKUP_RESTORE_VERIFY_ENABLED='true'`, la
 * clave privada solo en un job/herramienta controlada de restauración
 * (`BACKUP_PRIVATE_KEY` + `BACKUP_KEY_ID`, o el par anterior
 * `BACKUP_PREVIOUS_PRIVATE_KEY` + `BACKUP_PREVIOUS_KEY_ID` tras rotar) y, en
 * demo, `BACKUP_ALLOW_DEMO_RESTORE_VERIFY='true'`. Restaurar un respaldo de
 * otro entorno está bloqueado salvo opción explícita del caller Y
 * `BACKUP_ALLOW_CROSS_ENVIRONMENT_RESTORE='true'`; aun así, demo/staging
 * hacia producción queda bloqueado en el plan. Este módulo no implementa la
 * importación destructiva: descifra/valida y produce un plan de restauración.
 *
 * Formato v1: JSON con cabecera mínima (sin tenant, pacientes ni conteos),
 * payload D1 canónico comprimido con gzip si reduce tamaño y cifrado con
 * una DEK aleatoria AES-256-GCM (IV de 12 bytes; cabecera como AAD). La DEK
 * va envuelta con RSA-OAEP-SHA256 hacia la clave pública receptora y la
 * cabecera base va como label OAEP. Dentro del cifrado van filas, conteos,
 * checksums SHA-256 por tabla, huella de esquema y migraciones. La clave R2
 * solo lleva prefijo/entorno/fecha/UUID.
 *
 * Alcance y minimización:
 * - Allowlist cerrada de tablas/columnas en orden FK de restauración. Una
 *   tabla o columna nueva hace fallar la exportación hasta actualizar la
 *   allowlist: nunca se omite ni se exporta en silencio.
 * - Se excluyen sesiones, rate_limits, webhook_events, external_busy_slots,
 *   notification_jobs y notification_logs (efímeros, derivados o con riesgo
 *   de replay/reenvío), y cognitive_conversations (estado derivado de
 *   Inés 2.0: tras restaurar arranca vacío, sin horarios ofrecidos
 *   caducos; cognitive_turns sí entra, como ai_turns, solo códigos).
 *   No incluye objetos MEDIA ni secretos del Worker.
 * - Credenciales redactadas antes de cifrar: password_hash/MFA de usuarios
 *   (usuarios inactivos, reset obligatorio), manage_token_hash de citas,
 *   encrypted_config de integraciones y encrypted_tokens de Google
 *   (integraciones desconectadas). IA/automatizaciones quedan apagadas y
 *   las conversaciones con IA pausada hasta revisión humana.
 * - Límite v1 de un solo objeto (filas/plaintext/objeto): si se supera, no
 *   se sube un respaldo parcial. Escalar exige formato chunked/multipart v2.
 *
 * Consistencia: se usa sesión D1 `first-primary` si está disponible y batch
 * de lecturas; aun así es una exportación lógica, no PITR. Debe correrse en
 * ventana de bajo tráfico/mantenimiento o complementarse con Time Travel de
 * D1. La validación de referencias FK detecta snapshots inconsistentes y
 * aborta antes de subir. Reintentos seguros: el caller programado debe usar
 * un backupId determinista por ventana; `onlyIf` impide sobrescribir.
 *
 * Restauración diseñada (manual/controlada, nunca automática):
 * 1) Crear D1 aislada vacía, aplicar migraciones y comparar huella/migraciones.
 * 2) Verificar objeto/clave/checksums; descifrar solo en herramienta o job
 *    controlado, sin imprimir filas ni guardar plaintext en disco compartido.
 * 3) Importar en el orden declarado, en lotes, con FK activas; roles del
 *    seed de migración se ignoran/upsertean y el resto debe estar vacío.
 * 4) foreign_key_check + conteos/checksums + smoke tests antes de cutover.
 * 5) Reset de contraseñas/MFA, reconectar integraciones, revisar IA y
 *    automatizaciones, replanear recordatorios, resincronizar Google busy,
 *    verificar MEDIA por separado y conservar origen/respaldo hasta aceptar.
 * Retención/lifecycle, Object Lock, frecuencia y drills periódicos se
 * configuran fuera del módulo tras aprobación de costo; aquí no se borra nada.
 *
 * Logs: solo estado/código/bytes/conteos agregados/duración. Nunca claves,
 * object keys, backupId, tenant, filas, correos, teléfonos, PSID ni mensajes
 * de error crudos.
 */
import {
  hasContradictoryDemoSignals,
  isDemo,
  type IntegrationEnv,
} from './types';

export const BACKUP_FORMAT = 'pandito-medical-backup' as const;
export const BACKUP_FORMAT_VERSION = 1 as const;
export const BACKUP_ALGORITHM = 'RSA-OAEP-SHA256+AES-256-GCM' as const;
export const DEFAULT_BACKUP_PREFIX = 'pandito-medical-ai/backups';
export const MAX_BACKUP_ROWS = 100_000;
export const MAX_BACKUP_PLAINTEXT_BYTES = 16 * 1024 * 1024;
export const MAX_BACKUP_OBJECT_BYTES = 24 * 1024 * 1024;
export const RESTORE_PASSWORD_SENTINEL =
  '!backup-restore-password-reset-required!';

export type BackupEnvironment = 'demo' | 'staging' | 'production';
export type BackupPurpose = 'export' | 'verify';
export type BackupReason =
  | 'manual'
  | 'scheduled'
  | 'pre_migration'
  | 'restore_drill';

export interface BackupEnv {
  DB?: D1Database;
  /** Bucket R2 privado y dedicado; deliberadamente NO es MEDIA. */
  BACKUPS?: R2Bucket;
  APP_ENV?: unknown;
  DEMO_MODE?: unknown;
  BACKUP_ENABLED?: unknown;
  BACKUP_RESTORE_VERIFY_ENABLED?: unknown;
  BACKUP_PRIVATE_BUCKET_CONFIRMED?: unknown;
  BACKUP_ALLOW_DEMO_EXPORT?: unknown;
  BACKUP_ALLOW_DEMO_RESTORE_VERIFY?: unknown;
  BACKUP_ALLOW_CROSS_ENVIRONMENT_RESTORE?: unknown;
  /** SPKI/base64url RSA-OAEP 3072+; no sensible, solo para cifrar. */
  BACKUP_RECIPIENT_PUBLIC_KEY?: unknown;
  BACKUP_KEY_ID?: unknown;
  /** PKCS8/base64url; solo job controlado de restauración, nunca export. */
  BACKUP_PRIVATE_KEY?: unknown;
  BACKUP_PREVIOUS_PRIVATE_KEY?: unknown;
  BACKUP_PREVIOUS_KEY_ID?: unknown;
  BACKUP_PREFIX?: unknown;
  // Solo para rechazar reutilización de secretos de otros dominios.
  SESSION_SECRET?: unknown;
  TOKEN_ENCRYPTION_KEY?: unknown;
  DEEPSEEK_API_KEY?: unknown;
  META_APP_SECRET?: unknown;
  RESEND_API_KEY?: unknown;
}

export interface BackupTableSpec {
  name: string;
  columns: readonly string[];
  orderBy: readonly string[];
  optional?: boolean;
}

/** Orden FK de exportación/restauración. Columnas exactas 0001-0010. */
export const BACKUP_TABLE_SPECS: readonly BackupTableSpec[] = [
  { name: 'tenants', columns: ['id', 'slug', 'name', 'status', 'timezone', 'locale', 'currency', 'is_demo', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'roles', columns: ['id', 'name', 'description', 'permissions_json', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'users', columns: ['id', 'tenant_id', 'email', 'password_hash', 'full_name', 'role', 'is_active', 'mfa_secret', 'mfa_enabled', 'last_login_at', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'subscriptions', columns: ['id', 'tenant_id', 'plan', 'status', 'price_cents', 'currency', 'billing_cycle', 'current_period_start', 'current_period_end', 'cancel_at_period_end', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'clinics', columns: ['id', 'tenant_id', 'name', 'slug', 'address', 'city', 'state', 'postal_code', 'phone', 'email', 'timezone', 'is_active', 'sort_order', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'doctors', columns: ['id', 'tenant_id', 'clinic_id', 'user_id', 'full_name', 'specialty', 'professional_license', 'bio', 'photo_url', 'email', 'phone', 'color', 'slot_minutes', 'google_calendar_id', 'is_active', 'sort_order', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'services', columns: ['id', 'tenant_id', 'clinic_id', 'doctor_id', 'name', 'slug', 'category', 'description', 'price_cents', 'currency', 'duration_minutes', 'buffer_before_minutes', 'buffer_after_minutes', 'color', 'is_active', 'sort_order', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'business_hours', columns: ['id', 'tenant_id', 'clinic_id', 'doctor_id', 'day_of_week', 'open_time', 'close_time', 'is_active', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'blocked_slots', columns: ['id', 'tenant_id', 'clinic_id', 'doctor_id', 'starts_at', 'ends_at', 'reason', 'created_by', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'patients', columns: ['id', 'tenant_id', 'full_name', 'phone', 'email', 'date_of_birth', 'preferred_channel', 'messenger_psid', 'notes', 'is_active', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'appointments', columns: ['id', 'tenant_id', 'clinic_id', 'doctor_id', 'service_id', 'patient_id', 'code', 'starts_at', 'ends_at', 'status', 'notify_channel', 'consent_given', 'consent_at', 'manage_token_hash', 'source', 'price_cents', 'currency', 'notes', 'internal_notes', 'google_event_id', 'confirmed_at', 'cancelled_at', 'cancellation_reason', 'completed_at', 'created_by', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'appointment_slots', columns: ['id', 'tenant_id', 'appointment_id', 'doctor_id', 'clinic_id', 'slot_start', 'slot_end', 'created_at'], orderBy: ['id'] },
  { name: 'appointment_status_history', columns: ['id', 'tenant_id', 'appointment_id', 'from_status', 'to_status', 'changed_by', 'reason', 'created_at'], orderBy: ['id'] },
  { name: 'waitlist', columns: ['id', 'tenant_id', 'clinic_id', 'service_id', 'doctor_id', 'patient_id', 'appointment_id', 'full_name', 'phone', 'email', 'preferred_date', 'preferred_time', 'notify_channel', 'consent_given', 'consent_at', 'status', 'notes', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'conversations', columns: ['id', 'tenant_id', 'patient_id', 'channel', 'external_id', 'status', 'ai_enabled', 'ai_paused', 'assigned_user_id', 'unread_count', 'last_message_at', 'created_at', 'updated_at', 'display_name'], orderBy: ['id'] },
  { name: 'messages', columns: ['id', 'tenant_id', 'conversation_id', 'channel', 'direction', 'sender_type', 'sender_user_id', 'external_message_id', 'body', 'metadata_json', 'status', 'created_at'], orderBy: ['id'] },
  { name: 'integrations', columns: ['id', 'tenant_id', 'provider', 'status', 'config_json', 'encrypted_config', 'last_tested_at', 'last_error', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'notification_templates', columns: ['id', 'tenant_id', 'key', 'channel', 'name', 'subject', 'body', 'variables_json', 'locale', 'is_active', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'consents', columns: ['id', 'tenant_id', 'patient_id', 'appointment_id', 'type', 'granted', 'version', 'ip_hash', 'user_agent', 'granted_at', 'revoked_at', 'created_at'], orderBy: ['id'] },
  { name: 'knowledge_base', columns: ['id', 'tenant_id', 'category', 'title', 'question', 'answer', 'content', 'tags_json', 'is_active', 'sort_order', 'created_at', 'updated_at'], orderBy: ['id'] },
  { name: 'payments', columns: ['id', 'tenant_id', 'appointment_id', 'patient_id', 'amount_cents', 'currency', 'method', 'status', 'provider', 'provider_payment_id', 'idempotency_key', 'paid_at', 'notes', 'created_by', 'created_at', 'updated_at', 'direction', 'category', 'concept'], orderBy: ['id'] },
  { name: 'settings', columns: ['tenant_id', 'key', 'value', 'is_public', 'created_at', 'updated_at'], orderBy: ['tenant_id', 'key'] },
  { name: 'audit_logs', columns: ['id', 'tenant_id', 'user_id', 'action', 'entity_type', 'entity_id', 'metadata_json', 'ip_hash', 'created_at'], orderBy: ['id'] },
  { name: 'provider_identities', columns: ['id', 'tenant_id', 'provider', 'page_id', 'psid', 'external_account_id', 'external_conversation_id', 'external_profile_id', 'conversation_id', 'created_at', 'updated_at'], orderBy: ['id'], optional: true },
  { name: 'lab_results', columns: ['id', 'tenant_id', 'patient_id', 'title', 'original_filename', 'content_type', 'size_bytes', 'sha256', 'r2_key', 'status', 'match_status', 'candidate_ids_json', 'uploaded_by_user_id', 'approved_by_user_id', 'approved_at', 'access_token_hash', 'access_code_hash', 'token_expires_at', 'notified_at', 'reminder_sent_at', 'viewed_at', 'download_count', 'failed_code_attempts', 'locked_until', 'created_at', 'updated_at'], orderBy: ['id'], optional: true },
  { name: 'booking_intakes', columns: ['tenant_id', 'conversation_id', 'state_json', 'phase', 'pending_question', 'slot_date', 'slot_time', 'created_at', 'updated_at'], orderBy: ['tenant_id', 'conversation_id'], optional: true },
  { name: 'crm_cases', columns: ['tenant_id', 'conversation_id', 'stage_override', 'tags_json', 'assigned_user_id', 'follow_up_at', 'notes', 'created_at', 'updated_at'], orderBy: ['tenant_id', 'conversation_id'], optional: true },
  { name: 'ai_turns', columns: ['id','tenant_id','turn_key_hash','local_date','channel','transport','started_at','finished_at','route','assistant_status','outcome','fallback_reason','error_code','model_calls','tool_calls','total_ms','model_ms_total','send_status'], orderBy: ['id'], optional: true },
  { name: 'ai_model_calls', columns: ['id','tenant_id','turn_id','round','started_at','duration_ms','model_requested','model_reported','reasoning_effort','http_status','finish_reason','outcome','error_code','prompt_tokens','cache_hit_tokens','cache_miss_tokens','completion_tokens','reasoning_tokens','total_tokens','usage_status','cost_microusd','pricing_version','cost_status'], orderBy: ['id'], optional: true },
  { name: 'cognitive_turns', columns: ['id', 'tenant_id', 'conversation_id', 'intent', 'action', 'outcome', 'created_at'], orderBy: ['id'], optional: true },
  { name: 'google_calendar_connections', columns: ['id', 'tenant_id', 'doctor_id', 'calendar_id', 'encrypted_tokens', 'scopes', 'status', 'last_sync_at', 'created_at', 'updated_at'], orderBy: ['id'], optional: true },
] as const;

export const BACKUP_EXCLUDED_TABLES = [
  { name: 'sessions', reason: 'sesiones efímeras; nunca restaurar' },
  { name: 'rate_limits', reason: 'estado efímero de rate limiting' },
  { name: 'webhook_events', reason: 'payloads externos y riesgo de replay' },
  { name: 'external_busy_slots', reason: 'derivado de Google; resincronizar' },
  { name: 'notification_jobs', reason: 'evitar reenvíos tras restaurar; replanear' },
  { name: 'user_invitations', reason: 'tokens de invitación; reemitir tras restaurar' },
  { name: 'lab_result_access_logs', reason: 'auditoría de acceso; minimización' },
  { name: 'notification_logs', reason: 'minimización; destinatarios no esenciales' },
  { name: 'ops_incidents', reason: 'incidentes operativos efímeros' },
  { name: 'cognitive_conversations', reason: 'estado cognitivo derivado; arranca vacío tras restaurar' },
] as const;

export type BackupScalar =
  | string
  | number
  | null
  | { __pmBackupType: 'blob'; base64: string };
export type BackupRow = Record<string, BackupScalar>;

export interface BackupSchemaColumn {
  name: string;
  type: string;
  notNull: 0 | 1;
  primaryKey: number;
}
export interface BackupSchemaTable {
  name: string;
  present: boolean;
  columns: BackupSchemaColumn[];
}
export interface BackupTablePayload {
  name: string;
  present: boolean;
  columns: string[];
  rowCount: number;
  sha256: string;
  rows: BackupRow[];
}
export interface BackupTransformSummary {
  table: string;
  columns: string[];
  action: string;
  count: number;
}
export interface BackupPayload {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_FORMAT_VERSION;
  backupId: string;
  createdAt: string;
  exportStartedAt: string;
  exportFinishedAt: string;
  environment: BackupEnvironment;
  reason: BackupReason;
  source: {
    kind: 'd1-logical-export';
    schemaFingerprint: string;
    migrations: string[];
    d1SessionBookmark: string | null;
    schema: BackupSchemaTable[];
  };
  scope: {
    includedTables: string[];
    excludedTables: { name: string; reason: string }[];
    mediaIncluded: false;
    credentialsIncluded: false;
  };
  transforms: BackupTransformSummary[];
  tables: BackupTablePayload[];
  totals: { tables: number; rows: number };
  payloadSha256: string;
}

export interface BackupEnvelope {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_FORMAT_VERSION;
  algorithm: typeof BACKUP_ALGORITHM;
  backupId: string;
  createdAt: string;
  environment: BackupEnvironment;
  keyId: string;
  recipientPublicKeySha256: string;
  compression: 'gzip' | 'none';
  plaintextBytes: number;
  wrappedKey: string;
  iv: string;
  ciphertext: string;
  ciphertextSha256: string;
}

export interface BackupEnvelopeInspection {
  backupId: string;
  createdAt: string;
  environment: BackupEnvironment;
  keyId: string;
  recipientPublicKeySha256: string;
  compression: 'gzip' | 'none';
  plaintextBytes: number;
  ciphertextBytes: number;
  ciphertextSha256: string;
}

export interface BackupConfigurationStatus {
  purpose: BackupPurpose;
  enabled: boolean;
  environment: BackupEnvironment | null;
  reasons: string[];
}

export interface BackupExportOptions {
  backupId?: string;
  now?: Date;
  reason?: BackupReason;
}
export interface BackupExportResult {
  status:
    | 'stored'
    | 'already_exists'
    | 'disabled'
    | 'not_configured'
    | 'blocked_demo'
    | 'blocked_contradictory_demo_signals'
    | 'failed';
  code: string;
  detail: string;
  backupId?: string;
  objectKey?: string;
  objectBytes?: number;
  tableCount?: number;
  rowCount?: number;
}

export interface RestorePlanTable {
  order: number;
  name: string;
  present: boolean;
  rowCount: number;
  sha256: string;
}
export interface RestorePlan {
  backupId: string;
  createdAt: string;
  sourceEnvironment: BackupEnvironment;
  targetEnvironment: BackupEnvironment;
  schemaFingerprint: string;
  migrations: string[];
  tables: RestorePlanTable[];
  totals: { tables: number; rows: number };
  blockers: string[];
  warnings: string[];
  requiredActions: string[];
  steps: string[];
}

export interface BackupVerifyOptions {
  allowCrossEnvironment?: boolean;
}
export interface BackupVerifyResult {
  status:
    | 'verified'
    | 'verified_restore_blocked'
    | 'disabled'
    | 'not_configured'
    | 'blocked_demo'
    | 'blocked_contradictory_demo_signals'
    | 'blocked_cross_environment'
    | 'failed';
  code: string;
  detail: string;
  backupId?: string;
  objectKey?: string;
  objectBytes?: number;
  tableCount?: number;
  rowCount?: number;
  plan?: RestorePlan;
}

export class BackupError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'BackupError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Utilidades seguras / canónicas                                      */
/* ------------------------------------------------------------------ */

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const SAFE_ERROR_NAMES = new Set([
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError',
  'DOMException', 'AbortError', 'TimeoutError', 'NetworkError',
  'OperationError', 'DataError', 'EncodingError', 'ConstraintError',
  'InvalidAccessError', 'InvalidCharacterError', 'InvalidStateError',
  'NotFoundError', 'NotSupportedError', 'QuotaExceededError',
  'SecurityError', 'BackupError',
]);

function safeErrorName(err: unknown): string {
  try {
    const name = err instanceof Error ? err.name : '';
    return SAFE_ERROR_NAMES.has(name) ? name : 'error_desconocido';
  } catch {
    return 'error_desconocido';
  }
}

function logBackup(
  action: 'export' | 'verify',
  status: string,
  code: string,
  startedMs: number,
  bytes = 0,
  tables = 0,
  rows = 0,
): void {
  try {
    console.log(
      `[backup] accion=${action} estado=${status} codigo=${code} ` +
        `bytes=${Math.max(0, Math.floor(bytes) || 0)} ` +
        `tablas=${Math.max(0, Math.floor(tables) || 0)} ` +
        `filas=${Math.max(0, Math.floor(rows) || 0)} ` +
        `duracion_ms=${Math.max(0, Date.now() - startedMs)}`,
    );
  } catch {
    // El log nunca debe tumbar ni alterar el resultado.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === expected[index]);
}

function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new BackupError('invalid_number');
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  throw new BackupError('unsupported_value');
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest('SHA-256', data as BufferSource),
  );
}
function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return bytesToHex(
    await sha256Bytes(typeof data === 'string' ? encoder.encode(data) : data),
  );
}
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(value: unknown): Uint8Array | null {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length % 4 === 1 ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  ) return null;
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') +
      '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytesToBase64Url(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Clave DER (SPKI pública o PKCS8 privada) en base64/base64url sin PEM.
 * La validación criptográfica real (RSA-OAEP, módulo >=3072) ocurre al
 * importar con WebCrypto antes de leer D1 o descifrar.
 */
function parseDerKey(
  value: unknown,
  minBytes: number,
  maxBytes: number,
): Uint8Array | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed) || !/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) {
    return null;
  }
  const normalized = trimmed
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  const bytes = base64UrlToBytes(normalized);
  if (
    !bytes ||
    bytes.byteLength < minBytes ||
    bytes.byteLength > maxBytes ||
    bytes[0] !== 0x30 // SEQUENCE DER
  ) return null;
  return bytes;
}
const parseRecipientPublicKey = (value: unknown): Uint8Array | null =>
  parseDerKey(value, 256, 1024);
const parsePrivateKey = (value: unknown): Uint8Array | null =>
  parseDerKey(value, 512, 4096);

function validKeyId(value: unknown): value is string {
  return typeof value === 'string' && KEY_ID_RE.test(value.trim()) &&
    value.trim() === value;
}

function flagIsTrue(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}
function flagIsFalse(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'false';
}
function normalizedSignal(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}
function presentConfigValue(value: unknown): boolean {
  return value !== undefined && value !== null &&
    !(typeof value === 'string' && value.trim() === '');
}

async function readStreamCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BackupError('backup_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function gzipBytes(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
  const stream = source.pipeThrough(
    new CompressionStream('gzip') as unknown as TransformStream<
      Uint8Array,
      Uint8Array
    >,
  );
  return readStreamCapped(stream, MAX_BACKUP_OBJECT_BYTES);
}

async function gunzipBytes(
  data: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new BackupError('decompression_unavailable');
  }
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
  const stream = source.pipeThrough(
    new DecompressionStream('gzip') as unknown as TransformStream<
      Uint8Array,
      Uint8Array
    >,
  );
  return readStreamCapped(stream, maxBytes);
}

/* ------------------------------------------------------------------ */
/* Configuración fail-closed                                           */
/* ------------------------------------------------------------------ */

interface ResolvedBackupConfig {
  environment: BackupEnvironment;
  prefix: string;
  db: D1Database | null;
  bucket: R2Bucket;
  currentKeyId: string | null;
  recipientPublicKey: Uint8Array | null;
  privateKeyring: Map<string, Uint8Array>;
  allowCrossEnvironment: boolean;
}
interface ConfigResolution {
  config: ResolvedBackupConfig | null;
  environment: BackupEnvironment | null;
  reasons: string[];
}

const ENV_KEYS = [
  'DB', 'BACKUPS', 'APP_ENV', 'DEMO_MODE', 'BACKUP_ENABLED',
  'BACKUP_RESTORE_VERIFY_ENABLED', 'BACKUP_PRIVATE_BUCKET_CONFIRMED',
  'BACKUP_ALLOW_DEMO_EXPORT', 'BACKUP_ALLOW_DEMO_RESTORE_VERIFY',
  'BACKUP_ALLOW_CROSS_ENVIRONMENT_RESTORE', 'BACKUP_RECIPIENT_PUBLIC_KEY',
  'BACKUP_KEY_ID', 'BACKUP_PRIVATE_KEY', 'BACKUP_PREVIOUS_PRIVATE_KEY',
  'BACKUP_PREVIOUS_KEY_ID', 'BACKUP_PREFIX', 'SESSION_SECRET',
  'TOKEN_ENCRYPTION_KEY', 'DEEPSEEK_API_KEY', 'META_APP_SECRET',
  'RESEND_API_KEY',
] as const;

function snapshotEnv(env: BackupEnv | null | undefined): {
  values: Record<string, unknown>;
  readFailed: boolean;
} {
  const values: Record<string, unknown> = {};
  if (!env || (typeof env !== 'object' && typeof env !== 'function')) {
    return { values, readFailed: false };
  }
  let readFailed = false;
  for (const key of ENV_KEYS) {
    try {
      values[key] = (env as Record<string, unknown>)[key];
    } catch {
      readFailed = true;
      values[key] = undefined;
    }
  }
  return { values, readFailed };
}

function bindingHasMethods(value: unknown, methods: readonly string[]): boolean {
  if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
    return false;
  }
  try {
    const record = value as Record<string, unknown>;
    return methods.every((method) => typeof record[method] === 'function');
  } catch {
    return false;
  }
}

function validPrefix(value: unknown): string | null {
  if (!presentConfigValue(value)) return DEFAULT_BACKUP_PREFIX;
  if (typeof value !== 'string') return null;
  const prefix = value.trim();
  if (
    prefix !== value ||
    prefix.length === 0 ||
    prefix.length > 128 ||
    prefix.startsWith('/') ||
    prefix.endsWith('/') ||
    prefix.includes('//') ||
    prefix.includes('\\')
  ) return null;
  const segments = prefix.split('/');
  if (segments.length > 6) return null;
  if (!segments.every((s) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s))) return null;
  if (segments.some((s) => s === 'public' || s === 'media')) return null;
  return prefix;
}

function resolveConfig(
  env: BackupEnv | null | undefined,
  purpose: BackupPurpose,
): ConfigResolution {
  const { values, readFailed } = snapshotEnv(env);
  const reasons: string[] = [];
  if (readFailed) reasons.push('config_read_failed');

  const demoEnv = {
    APP_ENV: values.APP_ENV,
    DEMO_MODE: values.DEMO_MODE,
  } as IntegrationEnv;
  let environment: BackupEnvironment | null = null;
  try {
    if (hasContradictoryDemoSignals(demoEnv)) {
      reasons.push('contradictory_demo_signals');
    } else if (isDemo(demoEnv)) {
      environment = 'demo';
    } else {
      const appEnv = normalizedSignal(values.APP_ENV);
      if (
        (appEnv === 'production' || appEnv === 'staging') &&
        flagIsFalse(values.DEMO_MODE)
      ) {
        environment = appEnv;
      } else {
        reasons.push('ambiguous_environment');
      }
    }
  } catch {
    reasons.push('config_read_failed');
  }

  if (purpose === 'export' && !flagIsTrue(values.BACKUP_ENABLED)) {
    reasons.push('backup_disabled');
  }
  if (
    purpose === 'verify' &&
    !flagIsTrue(values.BACKUP_RESTORE_VERIFY_ENABLED)
  ) {
    reasons.push('restore_verify_disabled');
  }
  if (!flagIsTrue(values.BACKUP_PRIVATE_BUCKET_CONFIRMED)) {
    reasons.push('private_bucket_not_confirmed');
  }
  if (environment === 'demo' && purpose === 'export' &&
      !flagIsTrue(values.BACKUP_ALLOW_DEMO_EXPORT)) {
    reasons.push('demo_export_not_allowed');
  }
  if (environment === 'demo' && purpose === 'verify' &&
      !flagIsTrue(values.BACKUP_ALLOW_DEMO_RESTORE_VERIFY)) {
    reasons.push('demo_restore_verify_not_allowed');
  }

  const db = values.DB as D1Database | undefined;
  const bucket = values.BACKUPS as R2Bucket | undefined;
  if (purpose === 'export' && !bindingHasMethods(db, ['prepare'])) {
    reasons.push('missing_db_binding');
  }
  if (
    !bindingHasMethods(
      bucket,
      purpose === 'export' ? ['put', 'head'] : ['head', 'get'],
    )
  ) {
    reasons.push('missing_backups_binding');
  }

  const prefix = validPrefix(values.BACKUP_PREFIX);
  if (!prefix) reasons.push('invalid_prefix');

  const privateKeyring = new Map<string, Uint8Array>();
  let currentKeyId: string | null = null;
  let recipientPublicKey: Uint8Array | null = null;
  const hasPublicKey = presentConfigValue(values.BACKUP_RECIPIENT_PUBLIC_KEY);
  const hasCurrentKeyId = presentConfigValue(values.BACKUP_KEY_ID);
  const hasPrivateKey = presentConfigValue(values.BACKUP_PRIVATE_KEY);
  const hasPreviousPrivateKey =
    presentConfigValue(values.BACKUP_PREVIOUS_PRIVATE_KEY);
  const hasPreviousKeyId = presentConfigValue(values.BACKUP_PREVIOUS_KEY_ID);

  if (purpose === 'export') {
    // Separación de custodia: quien exporta solo cifra. Si la privada está
    // presente en este entorno, la configuración es insegura y no se opera.
    if (hasPrivateKey || hasPreviousPrivateKey) {
      reasons.push('private_key_present_in_export_env');
    }
    if (!hasPublicKey) reasons.push('missing_recipient_public_key');
    if (!hasCurrentKeyId) reasons.push('missing_key_id');
    if (hasPublicKey && hasCurrentKeyId) {
      if (!validKeyId(values.BACKUP_KEY_ID)) {
        reasons.push('invalid_key_id');
      } else {
        recipientPublicKey =
          parseRecipientPublicKey(values.BACKUP_RECIPIENT_PUBLIC_KEY);
        if (!recipientPublicKey) {
          reasons.push('invalid_recipient_public_key');
        } else {
          currentKeyId = values.BACKUP_KEY_ID as string;
        }
      }
    }
  } else {
    // Verificar/descifrar: privada solo en job controlado. La pública no
    // hace falta aquí; el par actual usa BACKUP_KEY_ID y el anterior su id.
    if (hasPrivateKey || hasCurrentKeyId) {
      if (!hasPrivateKey || !hasCurrentKeyId ||
          !validKeyId(values.BACKUP_KEY_ID)) {
        reasons.push('invalid_current_private_key_pair');
      } else {
        const privateKey = parsePrivateKey(values.BACKUP_PRIVATE_KEY);
        if (!privateKey) {
          reasons.push('invalid_private_key');
        } else {
          currentKeyId = values.BACKUP_KEY_ID as string;
          privateKeyring.set(currentKeyId, privateKey);
        }
      }
    }
    if (hasPreviousPrivateKey || hasPreviousKeyId) {
      if (!hasPreviousPrivateKey || !hasPreviousKeyId ||
          !validKeyId(values.BACKUP_PREVIOUS_KEY_ID)) {
        reasons.push('invalid_previous_private_key_pair');
      } else {
        const previousKey =
          parsePrivateKey(values.BACKUP_PREVIOUS_PRIVATE_KEY);
        const previousKeyId = values.BACKUP_PREVIOUS_KEY_ID as string;
        if (!previousKey) {
          reasons.push('invalid_previous_private_key');
        } else if (privateKeyring.has(previousKeyId)) {
          reasons.push('duplicate_key_id');
        } else if (
          [...privateKeyring.values()].some((key) =>
            timingSafeEqual(key, previousKey))
        ) {
          reasons.push('duplicate_backup_key');
        } else {
          privateKeyring.set(previousKeyId, previousKey);
        }
      }
    }
    if (privateKeyring.size === 0) reasons.push('missing_private_key');
  }

  const otherSecrets = [
    values.SESSION_SECRET,
    values.TOKEN_ENCRYPTION_KEY,
    values.DEEPSEEK_API_KEY,
    values.META_APP_SECRET,
    values.RESEND_API_KEY,
  ].filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim());
  const privateKeyStrings = [
    values.BACKUP_PRIVATE_KEY,
    values.BACKUP_PREVIOUS_PRIVATE_KEY,
  ].filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim());
  if (privateKeyStrings.some((key) => otherSecrets.includes(key))) {
    reasons.push('key_reuse_forbidden');
  }

  const uniqueReasons = [...new Set(reasons)];
  if (uniqueReasons.length > 0 || !environment || !prefix || !bucket) {
    return { config: null, environment, reasons: uniqueReasons };
  }
  return {
    environment,
    reasons: [],
    config: {
      environment,
      prefix,
      db: purpose === 'export' ? (db as D1Database) : null,
      bucket,
      currentKeyId,
      recipientPublicKey,
      privateKeyring,
      allowCrossEnvironment:
        flagIsTrue(values.BACKUP_ALLOW_CROSS_ENVIRONMENT_RESTORE),
    },
  };
}

export function getBackupConfigurationStatus(
  env: BackupEnv | null | undefined,
  purpose: BackupPurpose = 'export',
): BackupConfigurationStatus {
  const resolved = resolveConfig(env, purpose);
  return {
    purpose,
    enabled: resolved.config !== null,
    environment: resolved.environment,
    reasons: resolved.reasons,
  };
}

function configFailureDetail(code: string): string {
  switch (code) {
    case 'backup_disabled':
      return 'Respaldo desactivado: falta BACKUP_ENABLED=true explícito; no se leyó D1 ni se escribió R2.';
    case 'restore_verify_disabled':
      return 'Verificación de respaldo desactivada: falta BACKUP_RESTORE_VERIFY_ENABLED=true explícito; no se leyó R2.';
    case 'contradictory_demo_signals':
      return 'Señales demo contradictorias: respaldo bloqueado hasta corregir APP_ENV/DEMO_MODE; cero lecturas/escrituras.';
    case 'demo_export_not_allowed':
      return 'Modo demo: exportación bloqueada sin BACKUP_ALLOW_DEMO_EXPORT=true; no se leyó D1 ni se escribió R2.';
    case 'demo_restore_verify_not_allowed':
      return 'Modo demo: verificación bloqueada sin BACKUP_ALLOW_DEMO_RESTORE_VERIFY=true; no se leyó R2.';
    case 'private_bucket_not_confirmed':
      return 'Respaldo no configurado: falta confirmar explícitamente que BACKUPS es un bucket R2 privado y dedicado.';
    case 'missing_backups_binding':
      return 'Respaldo no configurado: falta el binding R2 dedicado BACKUPS (no se usa MEDIA).';
    case 'missing_db_binding':
      return 'Respaldo no configurado: falta el binding D1 DB utilizable.';
    case 'missing_recipient_public_key':
      return 'Respaldo no configurado: falta BACKUP_RECIPIENT_PUBLIC_KEY RSA-OAEP 3072+ en SPKI/base64url.';
    case 'private_key_present_in_export_env':
      return 'Exportación bloqueada: la clave privada de respaldo no debe existir en el entorno que exporta; retirarla y rotarla si estuvo expuesta.';
    case 'missing_private_key':
      return 'Verificación no configurada: falta la clave privada de respaldo en el job controlado de restauración.';
    default:
      return 'Respaldo no configurado de forma explícita y válida; no se leyó D1 ni se accedió a R2.';
  }
}

function statusForConfigFailure(
  reasons: string[],
): 'disabled' | 'not_configured' | 'blocked_demo' |
  'blocked_contradictory_demo_signals' {
  if (reasons.includes('contradictory_demo_signals')) {
    return 'blocked_contradictory_demo_signals';
  }
  if (
    reasons.includes('backup_disabled') ||
    reasons.includes('restore_verify_disabled')
  ) return 'disabled';
  if (
    reasons.includes('demo_export_not_allowed') ||
    reasons.includes('demo_restore_verify_not_allowed')
  ) return 'blocked_demo';
  return 'not_configured';
}

/* ------------------------------------------------------------------ */
/* Lectura D1, transformaciones y validación de payload                */
/* ------------------------------------------------------------------ */

type D1Reader = Pick<D1Database, 'prepare' | 'batch'>;

async function queryAll(
  reader: D1Reader,
  sql: string,
  binds: unknown[] = [],
): Promise<Record<string, unknown>[]> {
  let stmt = reader.prepare(sql);
  if (binds.length > 0) stmt = stmt.bind(...binds);
  const result = await stmt.all<Record<string, unknown>>();
  if (!result || !Array.isArray(result.results)) {
    throw new BackupError('invalid_db_result');
  }
  return result.results;
}

async function queryBatch(
  reader: D1Reader,
  queries: { sql: string; binds?: unknown[] }[],
): Promise<Record<string, unknown>[][]> {
  if (typeof reader.batch !== 'function') {
    const out: Record<string, unknown>[][] = [];
    for (const query of queries) {
      out.push(await queryAll(reader, query.sql, query.binds ?? []));
    }
    return out;
  }
  const statements = queries.map((query) => {
    let stmt = reader.prepare(query.sql);
    if (query.binds && query.binds.length > 0) stmt = stmt.bind(...query.binds);
    return stmt;
  });
  const results = await reader.batch<Record<string, unknown>>(statements);
  if (!Array.isArray(results) || results.length !== queries.length) {
    throw new BackupError('invalid_db_result');
  }
  return results.map((result) => {
    if (!result || !Array.isArray(result.results)) {
      throw new BackupError('invalid_db_result');
    }
    return result.results;
  });
}

function quoteIdent(identifier: string): string {
  // Solo se llama con identificadores de la allowlist estática.
  return `"${identifier.replace(/"/g, '""')}"`;
}

function normalizeDbValue(value: unknown): BackupScalar {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Object.is(value, -0) ? 0 : value;
  }
  if (value instanceof ArrayBuffer) {
    return {
      __pmBackupType: 'blob',
      base64: bytesToBase64Url(new Uint8Array(value)),
    };
  }
  if (value instanceof Uint8Array) {
    return { __pmBackupType: 'blob', base64: bytesToBase64Url(value) };
  }
  throw new BackupError('unsupported_db_value');
}

function parseJsonObject(value: BackupScalar): Record<string, unknown> {
  if (typeof value !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function transformRows(
  table: string,
  rows: BackupRow[],
): BackupTransformSummary[] {
  const summaries: BackupTransformSummary[] = [];
  const add = (columns: string[], action: string, count: number) => {
    if (count > 0) summaries.push({ table, columns, action, count });
  };
  if (table === 'users') {
    for (const row of rows) {
      row.password_hash = RESTORE_PASSWORD_SENTINEL;
      row.mfa_secret = null;
      row.mfa_enabled = 0;
      row.is_active = 0;
      row.last_login_at = null;
    }
    add(
      ['password_hash', 'mfa_secret', 'mfa_enabled', 'is_active', 'last_login_at'],
      'credenciales_redactadas_usuario_inactivo',
      rows.length,
    );
  } else if (table === 'appointments') {
    for (const row of rows) row.manage_token_hash = null;
    add(['manage_token_hash'], 'enlace_gestion_invalidado', rows.length);
  } else if (table === 'conversations') {
    for (const row of rows) {
      row.ai_enabled = 0;
      row.ai_paused = 1;
    }
    add(['ai_enabled', 'ai_paused'], 'ia_pausada_tras_restaurar', rows.length);
  } else if (table === 'integrations') {
    for (const row of rows) {
      row.status = 'disconnected';
      row.config_json = '{}';
      row.encrypted_config = null;
      row.last_tested_at = null;
      row.last_error = null;
    }
    add(
      ['status', 'config_json', 'encrypted_config', 'last_tested_at', 'last_error'],
      'integracion_desconectada_sin_credenciales',
      rows.length,
    );
  } else if (table === 'google_calendar_connections') {
    for (const row of rows) {
      row.calendar_id = null;
      row.encrypted_tokens = null;
      row.scopes = null;
      row.status = 'disconnected';
      row.last_sync_at = null;
    }
    add(
      ['calendar_id', 'encrypted_tokens', 'scopes', 'status', 'last_sync_at'],
      'google_desconectado_sin_tokens',
      rows.length,
    );
  } else if (table === 'lab_results') {
    for (const row of rows) { row.access_token_hash = null; row.access_code_hash = null; }
    add(['access_token_hash','access_code_hash'], 'acceso_resultados_invalidado', rows.length);
  } else if (table === 'settings') {
    let count = 0;
    for (const row of rows) {
      if (row.key === 'automations') {
        const value = parseJsonObject(row.value);
        value.mode = 'restauracion_pausada';
        value.confirmation = { enabled: false, channels: [] };
        value.reminder24h = { enabled: false, channels: [] };
        value.reminder2h = { enabled: false, channels: [] };
        value.email = isRecord(value.email)
          ? { ...value.email, enabled: false }
          : { enabled: false };
        row.value = canonicalJson(value);
        count++;
      } else if (row.key === 'ai-settings') {
        const value = parseJsonObject(row.value);
        value.enabled = false;
        value.mode = 'restauracion_pausada';
        row.value = canonicalJson(value);
        count++;
      }
    }
    add(['value'], 'automatizaciones_e_ia_apagadas', count);
  }
  return summaries;
}

interface ReferenceSpec {
  table: string;
  column: string;
  targetTable: string;
  targetColumn: string;
}
const REFERENCES: readonly ReferenceSpec[] = [
  { table: 'users', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'users', column: 'role', targetTable: 'roles', targetColumn: 'name' },
  { table: 'subscriptions', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'clinics', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'doctors', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'doctors', column: 'clinic_id', targetTable: 'clinics', targetColumn: 'id' },
  { table: 'doctors', column: 'user_id', targetTable: 'users', targetColumn: 'id' },
  { table: 'services', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'services', column: 'clinic_id', targetTable: 'clinics', targetColumn: 'id' },
  { table: 'services', column: 'doctor_id', targetTable: 'doctors', targetColumn: 'id' },
  { table: 'business_hours', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'business_hours', column: 'clinic_id', targetTable: 'clinics', targetColumn: 'id' },
  { table: 'business_hours', column: 'doctor_id', targetTable: 'doctors', targetColumn: 'id' },
  { table: 'blocked_slots', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'blocked_slots', column: 'clinic_id', targetTable: 'clinics', targetColumn: 'id' },
  { table: 'blocked_slots', column: 'doctor_id', targetTable: 'doctors', targetColumn: 'id' },
  { table: 'blocked_slots', column: 'created_by', targetTable: 'users', targetColumn: 'id' },
  { table: 'patients', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'appointments', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'appointments', column: 'clinic_id', targetTable: 'clinics', targetColumn: 'id' },
  { table: 'appointments', column: 'doctor_id', targetTable: 'doctors', targetColumn: 'id' },
  { table: 'appointments', column: 'service_id', targetTable: 'services', targetColumn: 'id' },
  { table: 'appointments', column: 'patient_id', targetTable: 'patients', targetColumn: 'id' },
  { table: 'appointments', column: 'created_by', targetTable: 'users', targetColumn: 'id' },
  { table: 'appointment_slots', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'appointment_slots', column: 'appointment_id', targetTable: 'appointments', targetColumn: 'id' },
  { table: 'appointment_slots', column: 'doctor_id', targetTable: 'doctors', targetColumn: 'id' },
  { table: 'appointment_slots', column: 'clinic_id', targetTable: 'clinics', targetColumn: 'id' },
  { table: 'appointment_status_history', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'appointment_status_history', column: 'appointment_id', targetTable: 'appointments', targetColumn: 'id' },
  { table: 'appointment_status_history', column: 'changed_by', targetTable: 'users', targetColumn: 'id' },
  { table: 'waitlist', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'waitlist', column: 'clinic_id', targetTable: 'clinics', targetColumn: 'id' },
  { table: 'waitlist', column: 'service_id', targetTable: 'services', targetColumn: 'id' },
  { table: 'waitlist', column: 'doctor_id', targetTable: 'doctors', targetColumn: 'id' },
  { table: 'waitlist', column: 'patient_id', targetTable: 'patients', targetColumn: 'id' },
  { table: 'waitlist', column: 'appointment_id', targetTable: 'appointments', targetColumn: 'id' },
  { table: 'conversations', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'conversations', column: 'patient_id', targetTable: 'patients', targetColumn: 'id' },
  { table: 'conversations', column: 'assigned_user_id', targetTable: 'users', targetColumn: 'id' },
  { table: 'messages', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'messages', column: 'conversation_id', targetTable: 'conversations', targetColumn: 'id' },
  { table: 'messages', column: 'sender_user_id', targetTable: 'users', targetColumn: 'id' },
  { table: 'integrations', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'notification_templates', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'consents', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'consents', column: 'patient_id', targetTable: 'patients', targetColumn: 'id' },
  { table: 'consents', column: 'appointment_id', targetTable: 'appointments', targetColumn: 'id' },
  { table: 'knowledge_base', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'payments', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'payments', column: 'appointment_id', targetTable: 'appointments', targetColumn: 'id' },
  { table: 'payments', column: 'patient_id', targetTable: 'patients', targetColumn: 'id' },
  { table: 'payments', column: 'created_by', targetTable: 'users', targetColumn: 'id' },
  { table: 'settings', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'audit_logs', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'audit_logs', column: 'user_id', targetTable: 'users', targetColumn: 'id' },
  { table: 'google_calendar_connections', column: 'tenant_id', targetTable: 'tenants', targetColumn: 'id' },
  { table: 'google_calendar_connections', column: 'doctor_id', targetTable: 'doctors', targetColumn: 'id' },
];

function scalarKey(value: BackupScalar): string {
  return canonicalJson(value);
}

function validateReferences(tables: BackupTablePayload[]): void {
  const byName = new Map(tables.map((table) => [table.name, table]));
  const targetSets = new Map<string, Set<string>>();
  const targetSet = (tableName: string, column: string): Set<string> => {
    const cacheKey = `${tableName}.${column}`;
    let set = targetSets.get(cacheKey);
    if (!set) {
      set = new Set(
        (byName.get(tableName)?.rows ?? [])
          .map((row) => row[column])
          .filter((value) => value !== null && value !== undefined)
          .map((value) => scalarKey(value)),
      );
      targetSets.set(cacheKey, set);
    }
    return set;
  };
  let broken = 0;
  for (const ref of REFERENCES) {
    const table = byName.get(ref.table);
    if (!table?.present) continue;
    const targets = targetSet(ref.targetTable, ref.targetColumn);
    for (const row of table.rows) {
      const value = row[ref.column];
      if (value !== null && value !== undefined &&
          !targets.has(scalarKey(value))) broken++;
    }
  }
  if (broken > 0) throw new BackupError('inconsistent_snapshot');
}

async function buildPayload(
  config: ResolvedBackupConfig,
  backupId: string,
  createdAt: Date,
  reason: BackupReason,
): Promise<BackupPayload> {
  if (!config.db) throw new BackupError('missing_db_binding');
  const exportStartedAt = new Date();
  let reader: D1Reader = config.db;
  let session: D1DatabaseSession | null = null;
  if (typeof config.db.withSession === 'function') {
    session = config.db.withSession('first-primary');
    if (!bindingHasMethods(session, ['prepare'])) {
      throw new BackupError('invalid_db_session');
    }
    reader = session;
  }

  const tableRows = await queryAll(
    reader,
    `SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name ASC`,
  );
  const presentTables = new Set<string>();
  for (const row of tableRows) {
    if (typeof row.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(row.name)) {
      throw new BackupError('invalid_schema');
    }
    presentTables.add(row.name);
  }
  const knownTables = new Set<string>([
    ...BACKUP_TABLE_SPECS.map((spec) => spec.name),
    ...BACKUP_EXCLUDED_TABLES.map((table) => table.name),
    'd1_migrations',
  ]);
  if ([...presentTables].some((name) => !knownTables.has(name))) {
    // Tabla nueva no clasificada: abortar antes de omitirla en silencio.
    throw new BackupError('unknown_tables');
  }
  for (const spec of BACKUP_TABLE_SPECS) {
    if (!spec.optional && !presentTables.has(spec.name)) {
      throw new BackupError('missing_required_table');
    }
  }

  const presentSpecs = BACKUP_TABLE_SPECS.filter((spec) =>
    presentTables.has(spec.name),
  );
  const pragmaResults = await queryBatch(
    reader,
    presentSpecs.map((spec) => ({
      sql: `PRAGMA table_info(${quoteIdent(spec.name)})`,
    })),
  );
  const schemaByName = new Map<string, BackupSchemaTable>();
  presentSpecs.forEach((spec, index) => {
    const columns = pragmaResults[index].map((row) => {
      if (
        typeof row.name !== 'string' ||
        typeof row.type !== 'string' ||
        (row.notnull !== 0 && row.notnull !== 1) ||
        typeof row.pk !== 'number' ||
        !Number.isInteger(row.pk) || row.pk < 0
      ) throw new BackupError('invalid_schema');
      return {
        name: row.name,
        type: row.type.toUpperCase(),
        notNull: row.notnull as 0 | 1,
        primaryKey: row.pk,
      };
    });
    if (
      columns.length !== spec.columns.length ||
      columns.some((column, i) => column.name !== spec.columns[i])
    ) {
      // Columna nueva/renombrada: puede ser secreta; no exportar a ciegas.
      throw new BackupError('schema_mismatch');
    }
    schemaByName.set(spec.name, { name: spec.name, present: true, columns });
  });
  const schema = BACKUP_TABLE_SPECS.map((spec) =>
    schemaByName.get(spec.name) ?? {
      name: spec.name,
      present: false,
      columns: spec.columns.map((name) => ({
        name,
        type: '',
        notNull: 0 as const,
        primaryKey: 0,
      })),
    },
  );

  let migrations: string[] = [];
  if (presentTables.has('d1_migrations')) {
    const rows = await queryAll(
      reader,
      'SELECT name FROM d1_migrations ORDER BY id ASC LIMIT 1000',
    );
    migrations = rows.map((row) => {
      if (
        typeof row.name !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(row.name)
      ) throw new BackupError('invalid_migration_name');
      return row.name;
    });
  }

  const dataResults = await queryBatch(
    reader,
    presentSpecs.map((spec) => ({
      sql:
        `SELECT ${spec.columns.map(quoteIdent).join(', ')} ` +
        `FROM ${quoteIdent(spec.name)} ` +
        `ORDER BY ${spec.orderBy.map(quoteIdent).join(', ')} LIMIT ?`,
      binds: [MAX_BACKUP_ROWS + 1],
    })),
  );
  const rowsByName = new Map<string, BackupRow[]>();
  let totalRows = 0;
  presentSpecs.forEach((spec, index) => {
    const rawRows = dataResults[index];
    if (rawRows.length > MAX_BACKUP_ROWS) {
      throw new BackupError('backup_too_large');
    }
    totalRows += rawRows.length;
    if (totalRows > MAX_BACKUP_ROWS) throw new BackupError('backup_too_large');
    const rows = rawRows.map((raw) => {
      if (!isRecord(raw) || !exactKeys(raw, spec.columns)) {
        throw new BackupError('invalid_db_row');
      }
      const row: BackupRow = {};
      for (const column of spec.columns) row[column] = normalizeDbValue(raw[column]);
      return row;
    });
    rowsByName.set(spec.name, rows);
  });

  const transforms: BackupTransformSummary[] = [];
  for (const spec of BACKUP_TABLE_SPECS) {
    const rows = rowsByName.get(spec.name) ?? [];
    transforms.push(...transformRows(spec.name, rows));
  }

  const tables: BackupTablePayload[] = [];
  for (const spec of BACKUP_TABLE_SPECS) {
    const rows = rowsByName.get(spec.name) ?? [];
    const present = presentTables.has(spec.name);
    tables.push({
      name: spec.name,
      present,
      columns: [...spec.columns],
      rowCount: rows.length,
      sha256: await sha256Hex(canonicalJson({
        name: spec.name,
        present,
        columns: spec.columns,
        rows,
      })),
      rows,
    });
  }
  validateReferences(tables);

  let bookmark: string | null = null;
  try {
    const value = session?.getBookmark();
    if (
      typeof value === 'string' && value.length > 0 && value.length <= 512 &&
      !/[\u0000-\u0020\u007f]/.test(value)
    ) bookmark = value;
  } catch {
    bookmark = null;
  }

  const payloadWithoutHash: Omit<BackupPayload, 'payloadSha256'> = {
    format: BACKUP_FORMAT,
    version: BACKUP_FORMAT_VERSION,
    backupId,
    createdAt: createdAt.toISOString(),
    exportStartedAt: exportStartedAt.toISOString(),
    exportFinishedAt: new Date().toISOString(),
    environment: config.environment,
    reason,
    source: {
      kind: 'd1-logical-export',
      schemaFingerprint: await sha256Hex(canonicalJson(schema)),
      migrations,
      d1SessionBookmark: bookmark,
      schema,
    },
    scope: {
      includedTables: BACKUP_TABLE_SPECS.map((spec) => spec.name),
      excludedTables: BACKUP_EXCLUDED_TABLES.map((table) => ({ ...table })),
      mediaIncluded: false,
      credentialsIncluded: false,
    },
    transforms,
    tables,
    totals: { tables: tables.length, rows: totalRows },
  };
  const payload: BackupPayload = {
    ...payloadWithoutHash,
    payloadSha256: await sha256Hex(canonicalJson(payloadWithoutHash)),
  };
  await validateBackupPayload(payload);
  return payload;
}

function isBackupScalar(value: unknown): value is BackupScalar {
  if (value === null || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  return isRecord(value) &&
    exactKeys(value, ['__pmBackupType', 'base64']) &&
    value.__pmBackupType === 'blob' &&
    typeof value.base64 === 'string' &&
    (value.base64 === '' || base64UrlToBytes(value.base64) !== null);
}

function validIsoDate(value: unknown): value is string {
  return typeof value === 'string' &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

/** Valida estructura, allowlist, redacciones, checksums y referencias. */
export async function validateBackupPayload(
  payload: unknown,
): Promise<BackupPayload> {
  if (!isRecord(payload)) throw new BackupError('invalid_payload');
  if (!exactKeys(payload, [
    'format', 'version', 'backupId', 'createdAt', 'exportStartedAt',
    'exportFinishedAt', 'environment', 'reason', 'source', 'scope',
    'transforms', 'tables', 'totals', 'payloadSha256',
  ])) throw new BackupError('invalid_payload');
  if (
    payload.format !== BACKUP_FORMAT ||
    payload.version !== BACKUP_FORMAT_VERSION ||
    typeof payload.backupId !== 'string' || !UUID_RE.test(payload.backupId) ||
    !validIsoDate(payload.createdAt) ||
    !validIsoDate(payload.exportStartedAt) ||
    !validIsoDate(payload.exportFinishedAt) ||
    Date.parse(payload.exportFinishedAt) < Date.parse(payload.exportStartedAt) ||
    !['demo', 'staging', 'production'].includes(payload.environment as string) ||
    !['manual', 'scheduled', 'pre_migration', 'restore_drill']
      .includes(payload.reason as string) ||
    typeof payload.payloadSha256 !== 'string' ||
    !SHA256_RE.test(payload.payloadSha256)
  ) throw new BackupError('invalid_payload');

  const source = payload.source;
  if (!isRecord(source) || !exactKeys(source, [
    'kind', 'schemaFingerprint', 'migrations', 'd1SessionBookmark', 'schema',
  ])) throw new BackupError('invalid_payload_source');
  if (
    source.kind !== 'd1-logical-export' ||
    typeof source.schemaFingerprint !== 'string' ||
    !SHA256_RE.test(source.schemaFingerprint) ||
    !Array.isArray(source.migrations) ||
    source.migrations.length > 1000 ||
    !source.migrations.every((name) =>
      typeof name === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name)) ||
    !(source.d1SessionBookmark === null ||
      (typeof source.d1SessionBookmark === 'string' &&
        source.d1SessionBookmark.length <= 512 &&
        !/[\u0000-\u0020\u007f]/.test(source.d1SessionBookmark))) ||
    !Array.isArray(source.schema) ||
    source.schema.length !== BACKUP_TABLE_SPECS.length
  ) throw new BackupError('invalid_payload_source');

  const scope = payload.scope;
  if (!isRecord(scope) || !exactKeys(scope, [
    'includedTables', 'excludedTables', 'mediaIncluded', 'credentialsIncluded',
  ])) throw new BackupError('invalid_payload_scope');
  if (
    canonicalJson(scope.includedTables) !==
      canonicalJson(BACKUP_TABLE_SPECS.map((spec) => spec.name)) ||
    canonicalJson(scope.excludedTables) !==
      canonicalJson(BACKUP_EXCLUDED_TABLES.map((table) => ({ ...table }))) ||
    scope.mediaIncluded !== false ||
    scope.credentialsIncluded !== false
  ) throw new BackupError('invalid_payload_scope');

  if (!Array.isArray(payload.transforms) || payload.transforms.length > 32 ||
      !payload.transforms.every((item) =>
        isRecord(item) &&
        exactKeys(item, ['table', 'columns', 'action', 'count']) &&
        typeof item.table === 'string' &&
        Array.isArray(item.columns) &&
        item.columns.every((column) => typeof column === 'string') &&
        typeof item.action === 'string' &&
        typeof item.count === 'number' &&
        Number.isInteger(item.count) && item.count >= 0)) {
    throw new BackupError('invalid_payload_transforms');
  }

  if (!Array.isArray(payload.tables) ||
      payload.tables.length !== BACKUP_TABLE_SPECS.length) {
    throw new BackupError('invalid_payload_tables');
  }
  const tables = payload.tables as unknown[];
  let totalRows = 0;
  for (let i = 0; i < BACKUP_TABLE_SPECS.length; i++) {
    const spec = BACKUP_TABLE_SPECS[i];
    const table = tables[i];
    const schemaTable = (source.schema as unknown[])[i];
    if (!isRecord(table) || !exactKeys(table, [
      'name', 'present', 'columns', 'rowCount', 'sha256', 'rows',
    ])) throw new BackupError('invalid_payload_table');
    if (!isRecord(schemaTable) || !exactKeys(schemaTable, [
      'name', 'present', 'columns',
    ])) throw new BackupError('invalid_payload_schema');
    if (
      table.name !== spec.name ||
      schemaTable.name !== spec.name ||
      typeof table.present !== 'boolean' ||
      schemaTable.present !== table.present ||
      (!spec.optional && table.present !== true) ||
      canonicalJson(table.columns) !== canonicalJson(spec.columns) ||
      !Array.isArray(schemaTable.columns) ||
      schemaTable.columns.length !== spec.columns.length ||
      typeof table.rowCount !== 'number' ||
      !Number.isInteger(table.rowCount) || table.rowCount < 0 ||
      typeof table.sha256 !== 'string' || !SHA256_RE.test(table.sha256) ||
      !Array.isArray(table.rows) ||
      table.rows.length !== table.rowCount ||
      (!table.present && table.rows.length !== 0)
    ) throw new BackupError('invalid_payload_table');

    const schemaColumns = schemaTable.columns as unknown[];
    for (let c = 0; c < spec.columns.length; c++) {
      const column = schemaColumns[c];
      if (!isRecord(column) || !exactKeys(column, [
        'name', 'type', 'notNull', 'primaryKey',
      ]) || column.name !== spec.columns[c] ||
          typeof column.type !== 'string' || column.type.length > 64 ||
          (column.notNull !== 0 && column.notNull !== 1) ||
          typeof column.primaryKey !== 'number' ||
          !Number.isInteger(column.primaryKey) || column.primaryKey < 0) {
        throw new BackupError('invalid_payload_schema');
      }
    }

    const seenPrimaryKeys = new Set<string>();
    for (const row of table.rows as unknown[]) {
      if (!isRecord(row) || !exactKeys(row, spec.columns) ||
          !spec.columns.every((column) => isBackupScalar(row[column]))) {
        throw new BackupError('invalid_payload_row');
      }
      const pk = canonicalJson(spec.orderBy.map((column) => row[column]));
      if (seenPrimaryKeys.has(pk)) throw new BackupError('duplicate_primary_key');
      seenPrimaryKeys.add(pk);
    }
    totalRows += table.rowCount;
    if (totalRows > MAX_BACKUP_ROWS) throw new BackupError('backup_too_large');
    const expectedHash = await sha256Hex(canonicalJson({
      name: spec.name,
      present: table.present,
      columns: spec.columns,
      rows: table.rows,
    }));
    if (expectedHash !== table.sha256) {
      throw new BackupError('table_checksum_mismatch');
    }
  }

  const totals = payload.totals;
  if (!isRecord(totals) || !exactKeys(totals, ['tables', 'rows']) ||
      totals.tables !== BACKUP_TABLE_SPECS.length ||
      totals.rows !== totalRows) {
    throw new BackupError('invalid_payload_totals');
  }
  const schemaFingerprint = await sha256Hex(canonicalJson(source.schema));
  if (schemaFingerprint !== source.schemaFingerprint) {
    throw new BackupError('schema_fingerprint_mismatch');
  }

  const typed = payload as unknown as BackupPayload;
  validateRedactions(typed.tables);
  validateReferences(typed.tables);
  const { payloadSha256, ...withoutHash } = typed;
  if (await sha256Hex(canonicalJson(withoutHash)) !== payloadSha256) {
    throw new BackupError('payload_checksum_mismatch');
  }
  return typed;
}

function validateRedactions(tables: BackupTablePayload[]): void {
  const byName = new Map(tables.map((table) => [table.name, table]));
  const rows = (name: string) => byName.get(name)?.rows ?? [];
  for (const row of rows('users')) {
    if (row.password_hash !== RESTORE_PASSWORD_SENTINEL ||
        row.mfa_secret !== null || row.mfa_enabled !== 0 ||
        row.is_active !== 0 || row.last_login_at !== null) {
      throw new BackupError('credential_redaction_missing');
    }
  }
  for (const row of rows('appointments')) {
    if (row.manage_token_hash !== null) {
      throw new BackupError('credential_redaction_missing');
    }
  }
  for (const row of rows('conversations')) {
    if (row.ai_enabled !== 0 || row.ai_paused !== 1) {
      throw new BackupError('restore_safety_transform_missing');
    }
  }
  for (const row of rows('integrations')) {
    if (row.status !== 'disconnected' || row.config_json !== '{}' ||
        row.encrypted_config !== null) {
      throw new BackupError('credential_redaction_missing');
    }
  }
  for (const row of rows('google_calendar_connections')) {
    if (row.status !== 'disconnected' || row.encrypted_tokens !== null ||
        row.calendar_id !== null || row.scopes !== null) {
      throw new BackupError('credential_redaction_missing');
    }
  }
  for (const row of rows('lab_results')) {
    if (row.access_token_hash !== null || row.access_code_hash !== null) throw new BackupError('credential_redaction_missing');
  }
  for (const row of rows('settings')) {
    if (row.key === 'automations' || row.key === 'ai-settings') {
      const value = parseJsonObject(row.value);
      if (row.key === 'ai-settings' && value.enabled !== false) {
        throw new BackupError('restore_safety_transform_missing');
      }
      if (row.key === 'automations') {
        for (const key of ['confirmation', 'reminder24h', 'reminder2h']) {
          const rule = value[key];
          if (!isRecord(rule) || rule.enabled !== false ||
              !Array.isArray(rule.channels) || rule.channels.length !== 0) {
            throw new BackupError('restore_safety_transform_missing');
          }
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Envelope cifrado                                                    */
/* ------------------------------------------------------------------ */

type EnvelopeHeader = Omit<
  BackupEnvelope,
  'ciphertext' | 'ciphertextSha256'
>;
type EnvelopeHeaderBase = Omit<EnvelopeHeader, 'wrappedKey'>;

function envelopeAad(header: EnvelopeHeader | EnvelopeHeaderBase): Uint8Array {
  return encoder.encode(canonicalJson(header));
}

async function importAesKey(keyBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    keyBytes.slice().buffer as ArrayBuffer,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function rsaModulusLength(key: CryptoKey): number {
  const algorithm = key.algorithm as CryptoKeyRsaKeyAlgorithm;
  return typeof algorithm.modulusLength === 'number'
    ? algorithm.modulusLength
    : 0;
}

async function importRecipientPublicKey(
  spkiBytes: Uint8Array,
): Promise<{ key: CryptoKey; fingerprint: string }> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'spki',
      spkiBytes.slice().buffer as ArrayBuffer,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      true,
      ['encrypt'],
    );
  } catch {
    throw new BackupError('invalid_recipient_public_key');
  }
  const exponent = new Uint8Array(
    (key.algorithm as CryptoKeyRsaKeyAlgorithm).publicExponent as ArrayBuffer,
  );
  if (
    key.type !== 'public' ||
    rsaModulusLength(key) < 3072 ||
    bytesToBase64Url(exponent) !== bytesToBase64Url(new Uint8Array([1, 0, 1]))
  ) throw new BackupError('invalid_recipient_public_key');
  // SPKI canónico: la huella identifica exactamente la clave configurada.
  const exported = new Uint8Array(
    await crypto.subtle.exportKey('spki', key) as ArrayBuffer,
  );
  if (!timingSafeEqual(exported, spkiBytes)) {
    throw new BackupError('invalid_recipient_public_key');
  }
  return { key, fingerprint: await sha256Hex(spkiBytes) };
}

async function importBackupPrivateKey(
  pkcs8Bytes: Uint8Array,
): Promise<CryptoKey> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'pkcs8',
      pkcs8Bytes.slice().buffer as ArrayBuffer,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['decrypt'],
    );
  } catch {
    throw new BackupError('invalid_private_key');
  }
  if (key.type !== 'private' || rsaModulusLength(key) < 3072) {
    throw new BackupError('invalid_private_key');
  }
  return key;
}

async function encryptPayload(
  payload: BackupPayload,
  keyId: string,
  recipientPublicKeyBytes: Uint8Array,
): Promise<{ envelope: BackupEnvelope; bytes: Uint8Array; sha256: Uint8Array }> {
  const recipient = await importRecipientPublicKey(recipientPublicKeyBytes);
  const plaintext = encoder.encode(canonicalJson(payload));
  if (plaintext.byteLength > MAX_BACKUP_PLAINTEXT_BYTES) {
    throw new BackupError('backup_too_large');
  }
  const gzipped = await gzipBytes(plaintext).catch((err) => {
    if (err instanceof BackupError) throw err;
    return null;
  });
  const compression = gzipped && gzipped.byteLength < plaintext.byteLength
    ? 'gzip'
    : 'none';
  const compressed = compression === 'gzip' && gzipped ? gzipped : plaintext;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const headerBase: EnvelopeHeaderBase = {
    format: BACKUP_FORMAT,
    version: BACKUP_FORMAT_VERSION,
    algorithm: BACKUP_ALGORITHM,
    backupId: payload.backupId,
    createdAt: payload.createdAt,
    environment: payload.environment,
    keyId,
    recipientPublicKeySha256: recipient.fingerprint,
    compression,
    plaintextBytes: plaintext.byteLength,
    iv: bytesToBase64Url(iv),
  };
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const wrappedKey = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'RSA-OAEP', label: envelopeAad(headerBase) as BufferSource },
    recipient.key,
    dek as BufferSource,
  ));
  const header: EnvelopeHeader = {
    ...headerBase,
    wrappedKey: bytesToBase64Url(wrappedKey),
  };
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: envelopeAad(header) as BufferSource },
    await importAesKey(dek),
    compressed as BufferSource,
  ));
  dek.fill(0);
  const sha256 = await sha256Bytes(ciphertext);
  const envelope: BackupEnvelope = {
    ...header,
    ciphertext: bytesToBase64Url(ciphertext),
    ciphertextSha256: bytesToHex(sha256),
  };
  const bytes = encoder.encode(JSON.stringify(envelope));
  if (bytes.byteLength > MAX_BACKUP_OBJECT_BYTES) {
    throw new BackupError('backup_too_large');
  }
  // El hash devuelto es del objeto completo para el checksum R2; el hash
  // interno del envelope es solo del ciphertext.
  return { envelope, bytes, sha256: await sha256Bytes(bytes) };
}

function parseEnvelope(input: string | Uint8Array | ArrayBuffer): BackupEnvelope {
  const bytes = typeof input === 'string'
    ? encoder.encode(input)
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : input;
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BACKUP_OBJECT_BYTES) {
    throw new BackupError('invalid_backup_object');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch {
    throw new BackupError('invalid_backup_object');
  }
  if (!isRecord(parsed) || !exactKeys(parsed, [
    'format', 'version', 'algorithm', 'backupId', 'createdAt', 'environment',
    'keyId', 'recipientPublicKeySha256', 'compression', 'plaintextBytes',
    'wrappedKey', 'iv', 'ciphertext',
    'ciphertextSha256',
  ])) throw new BackupError('invalid_backup_envelope');
  if (
    parsed.format !== BACKUP_FORMAT ||
    parsed.version !== BACKUP_FORMAT_VERSION ||
    parsed.algorithm !== BACKUP_ALGORITHM ||
    typeof parsed.backupId !== 'string' || !UUID_RE.test(parsed.backupId) ||
    !validIsoDate(parsed.createdAt) ||
    !['demo', 'staging', 'production'].includes(parsed.environment as string) ||
    !validKeyId(parsed.keyId) ||
    typeof parsed.recipientPublicKeySha256 !== 'string' ||
    !SHA256_RE.test(parsed.recipientPublicKeySha256) ||
    !['gzip', 'none'].includes(parsed.compression as string) ||
    typeof parsed.plaintextBytes !== 'number' ||
    !Number.isInteger(parsed.plaintextBytes) ||
    parsed.plaintextBytes <= 0 ||
    parsed.plaintextBytes > MAX_BACKUP_PLAINTEXT_BYTES ||
    typeof parsed.wrappedKey !== 'string' ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.ciphertext !== 'string' ||
    typeof parsed.ciphertextSha256 !== 'string' ||
    !SHA256_RE.test(parsed.ciphertextSha256)
  ) throw new BackupError('invalid_backup_envelope');
  return parsed as unknown as BackupEnvelope;
}

/**
 * Inspección de integridad sin descifrar ni necesitar la clave privada:
 * valida envelope, tamaños y SHA-256 del ciphertext. No devuelve conteos,
 * filas ni ningún dato del payload.
 */
export async function inspectEncryptedBackupEnvelope(
  input: string | Uint8Array | ArrayBuffer,
): Promise<BackupEnvelopeInspection> {
  const envelope = parseEnvelope(input);
  const iv = base64UrlToBytes(envelope.iv);
  const wrappedKey = base64UrlToBytes(envelope.wrappedKey);
  const ciphertext = base64UrlToBytes(envelope.ciphertext);
  if (!iv || iv.byteLength !== 12 || !wrappedKey ||
      ![384, 512].includes(wrappedKey.byteLength) || !ciphertext ||
      ciphertext.byteLength < 17 ||
      ciphertext.byteLength > MAX_BACKUP_OBJECT_BYTES) {
    throw new BackupError('invalid_backup_envelope');
  }
  const actualHash = await sha256Bytes(ciphertext);
  const expectedHash = new Uint8Array(
    envelope.ciphertextSha256.match(/.{2}/g)?.map((hex) => parseInt(hex, 16)) ?? [],
  );
  if (!timingSafeEqual(actualHash, expectedHash)) {
    throw new BackupError('ciphertext_checksum_mismatch');
  }
  return {
    backupId: envelope.backupId,
    createdAt: envelope.createdAt,
    environment: envelope.environment,
    keyId: envelope.keyId,
    recipientPublicKeySha256: envelope.recipientPublicKeySha256,
    compression: envelope.compression,
    plaintextBytes: envelope.plaintextBytes,
    ciphertextBytes: ciphertext.byteLength,
    ciphertextSha256: envelope.ciphertextSha256,
  };
}

/**
 * Descifra para una restauración controlada. `keyring` mapea keyId a clave
 * privada RSA-OAEP PKCS8/base64url; debe vivir solo en ese entorno. El caller
 * es responsable de la autorización y de no loguear/guardar el payload
 * (contiene PII cifrada en reposo, pero plaintext en memoria). No escribe
 * DB ni R2.
 */
export async function decryptBackupEnvelopeForRestore(
  input: string | Uint8Array | ArrayBuffer,
  keyring: Readonly<Record<string, string>>,
): Promise<BackupPayload> {
  const envelope = parseEnvelope(input);
  let keyValue: unknown;
  try {
    keyValue = keyring?.[envelope.keyId];
  } catch {
    keyValue = undefined;
  }
  const privateKeyBytes = parsePrivateKey(keyValue);
  if (!privateKeyBytes) throw new BackupError('backup_key_unavailable');
  const iv = base64UrlToBytes(envelope.iv);
  const wrappedKey = base64UrlToBytes(envelope.wrappedKey);
  const ciphertext = base64UrlToBytes(envelope.ciphertext);
  if (!iv || iv.byteLength !== 12 || !wrappedKey ||
      ![384, 512].includes(wrappedKey.byteLength) || !ciphertext ||
      ciphertext.byteLength < 17 ||
      ciphertext.byteLength > MAX_BACKUP_OBJECT_BYTES) {
    throw new BackupError('invalid_backup_envelope');
  }
  const actualHash = await sha256Bytes(ciphertext);
  const expectedHash = new Uint8Array(
    envelope.ciphertextSha256.match(/.{2}/g)?.map((hex) => parseInt(hex, 16)) ?? [],
  );
  if (!timingSafeEqual(actualHash, expectedHash)) {
    throw new BackupError('ciphertext_checksum_mismatch');
  }
  const { ciphertext: _ciphertext, ciphertextSha256: _hash, ...header } = envelope;
  const { wrappedKey: _wrappedKey, ...headerBase } = header;
  let compressed: Uint8Array;
  try {
    const privateKey = await importBackupPrivateKey(privateKeyBytes);
    const dek = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'RSA-OAEP', label: envelopeAad(headerBase) as BufferSource },
      privateKey,
      wrappedKey as BufferSource,
    ));
    if (dek.byteLength !== 32) throw new BackupError('backup_decryption_failed');
    compressed = new Uint8Array(await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: envelopeAad(header) as BufferSource,
      },
      await importAesKey(dek),
      ciphertext as BufferSource,
    ));
    dek.fill(0);
  } catch (err) {
    if (err instanceof BackupError && err.code === 'invalid_private_key') throw err;
    throw new BackupError('backup_decryption_failed');
  }
  const plaintext = envelope.compression === 'gzip'
    ? await gunzipBytes(compressed, MAX_BACKUP_PLAINTEXT_BYTES)
    : compressed;
  if (plaintext.byteLength !== envelope.plaintextBytes) {
    throw new BackupError('plaintext_size_mismatch');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new BackupError('invalid_backup_payload');
  }
  const payload = await validateBackupPayload(parsed);
  if (
    payload.backupId !== envelope.backupId ||
    payload.createdAt !== envelope.createdAt ||
    payload.environment !== envelope.environment
  ) throw new BackupError('backup_header_mismatch');
  return payload;
}

/* ------------------------------------------------------------------ */
/* Plan de restauración (sin escritura)                                */
/* ------------------------------------------------------------------ */

export async function createRestorePlan(
  payloadInput: unknown,
  options: {
    targetEnvironment: BackupEnvironment;
    allowCrossEnvironment?: boolean;
  },
): Promise<RestorePlan> {
  const payload = await validateBackupPayload(payloadInput);
  const target = options?.targetEnvironment;
  if (!['demo', 'staging', 'production'].includes(target)) {
    throw new BackupError('invalid_target_environment');
  }
  const blockers: string[] = [];
  const warnings: string[] = [
    'media_not_included',
    'credentials_not_included',
    'notification_jobs_not_included',
    'external_busy_slots_not_included',
  ];
  if (payload.environment !== target) {
    warnings.push('cross_environment_restore');
    if (!options.allowCrossEnvironment) {
      blockers.push('cross_environment_not_allowed');
    }
    if (target === 'production' && payload.environment !== 'production') {
      blockers.push('non_production_backup_to_production');
    }
    if (payload.environment === 'production' && target !== 'production') {
      warnings.push('production_pii_in_non_production_target');
    }
  }
  if (payload.tables.some((table) => !table.present)) {
    warnings.push('optional_table_absent');
  }
  return {
    backupId: payload.backupId,
    createdAt: payload.createdAt,
    sourceEnvironment: payload.environment,
    targetEnvironment: target,
    schemaFingerprint: payload.source.schemaFingerprint,
    migrations: [...payload.source.migrations],
    tables: payload.tables.map((table, index) => ({
      order: index + 1,
      name: table.name,
      present: table.present,
      rowCount: table.rowCount,
      sha256: table.sha256,
    })),
    totals: { ...payload.totals },
    blockers,
    warnings,
    requiredActions: [
      'restore_into_isolated_empty_d1',
      'apply_migrations_before_import',
      'verify_schema_fingerprint_and_migrations',
      'pause_writes_and_preserve_forensic_copy_if_compromised',
      'import_in_declared_order_with_foreign_keys_on',
      'run_integrity_and_foreign_key_checks',
      'verify_counts_and_checksums',
      'reapply_post_backup_deletions_and_tombstones',
      'verify_tenant_isolation',
      'reset_user_passwords_and_mfa_before_activation',
      'reconnect_integrations_with_new_secrets',
      'review_automations_and_ai_before_enabling',
      'replan_future_notification_jobs',
      'resync_external_busy_slots',
      'verify_media_bucket_separately',
      'smoke_test_before_cutover',
      'keep_source_and_backup_until_acceptance',
    ],
    steps: [
      'Crear una D1 aislada y vacía; no restaurar sobre la base en uso.',
      'Aplicar migraciones y comparar huella de esquema y migraciones del respaldo.',
      'Descifrar solo en un job/herramienta controlada; no imprimir ni guardar plaintext compartido.',
      'Importar tablas en el orden declarado, en lotes y con foreign keys activas; roles sembrados por migración se ignoran o upsertean.',
      'Ejecutar integrity_check y foreign_key_check, verificar conteos/checksums, reaplicar borrados posteriores al respaldo y probar aislamiento por tenant.',
      'Mantener usuarios inactivos hasta reset de contraseña/MFA; reconectar integraciones con secretos nuevos.',
      'Revisar automatizaciones e IA antes de habilitarlas; replanear recordatorios futuros y resincronizar ocupación Google.',
      'Verificar MEDIA por separado, hacer smoke tests y solo entonces planear cutover conservando origen y respaldo hasta aceptación.',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* R2: exportar / verificar                                            */
/* ------------------------------------------------------------------ */

function backupObjectKey(
  prefix: string,
  environment: BackupEnvironment,
  createdAt: Date,
  backupId: string,
): string {
  const yyyy = createdAt.getUTCFullYear().toString().padStart(4, '0');
  const mm = (createdAt.getUTCMonth() + 1).toString().padStart(2, '0');
  const dd = createdAt.getUTCDate().toString().padStart(2, '0');
  return `${prefix}/${environment}/${yyyy}/${mm}/${dd}/${backupId}.pmbackup.json`;
}

interface ParsedObjectKey {
  environment: BackupEnvironment;
  backupId: string;
  datePath: string;
}
function parseBackupObjectKey(
  prefix: string,
  objectKey: unknown,
): ParsedObjectKey | null {
  if (typeof objectKey !== 'string' || objectKey.length > 512) return null;
  const parts = objectKey.split('/');
  const prefixParts = prefix.split('/');
  if (parts.length !== prefixParts.length + 5) return null;
  if (!prefixParts.every((part, index) => parts[index] === part)) return null;
  const [environment, yyyy, mm, dd, filename] =
    parts.slice(prefixParts.length);
  if (!['demo', 'staging', 'production'].includes(environment)) return null;
  if (!/^\d{4}$/.test(yyyy) || !/^(0[1-9]|1[0-2])$/.test(mm) ||
      !/^(0[1-9]|[12]\d|3[01])$/.test(dd)) return null;
  const date = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== `${yyyy}-${mm}-${dd}`) return null;
  const match = filename.match(/^([0-9a-f-]{36})\.pmbackup\.json$/i);
  if (!match || !UUID_RE.test(match[1])) return null;
  return {
    environment: environment as BackupEnvironment,
    backupId: match[1],
    datePath: `${yyyy}-${mm}-${dd}`,
  };
}

function metadataMatches(
  object: R2Object,
  expected: Record<string, string>,
): boolean {
  const metadata = object.customMetadata;
  if (!metadata) return false;
  return Object.entries(expected).every(([key, value]) => metadata[key] === value);
}

export async function exportEncryptedBackupToR2(
  env: BackupEnv,
  options: BackupExportOptions = {},
): Promise<BackupExportResult> {
  const startedMs = Date.now();
  const finish = (result: BackupExportResult): BackupExportResult => {
    logBackup(
      'export',
      result.status,
      result.code,
      startedMs,
      result.objectBytes ?? 0,
      result.tableCount ?? 0,
      result.rowCount ?? 0,
    );
    return result;
  };

  const resolved = resolveConfig(env, 'export');
  if (!resolved.config) {
    const code = resolved.reasons[0] ?? 'not_configured';
    return finish({
      status: statusForConfigFailure(resolved.reasons),
      code,
      detail: configFailureDetail(code),
    });
  }
  const config = resolved.config;
  const backupId = options?.backupId ?? crypto.randomUUID();
  const createdAt = options?.now ?? new Date();
  const reason = options?.reason ?? 'manual';
  if (
    !UUID_RE.test(backupId) ||
    !(createdAt instanceof Date) ||
    Number.isNaN(createdAt.getTime()) ||
    createdAt.getUTCFullYear() < 2020 ||
    createdAt.getUTCFullYear() > 2100 ||
    !['manual', 'scheduled', 'pre_migration', 'restore_drill'].includes(reason)
  ) {
    return finish({
      status: 'failed',
      code: 'invalid_export_options',
      detail: 'Opciones de respaldo inválidas; no se leyó D1 ni se escribió R2.',
    });
  }
  if (!config.recipientPublicKey || !config.currentKeyId) {
    return finish({
      status: 'not_configured',
      code: 'missing_recipient_public_key',
      detail: configFailureDetail('missing_recipient_public_key'),
    });
  }

  const objectKey = backupObjectKey(
    config.prefix,
    config.environment,
    createdAt,
    backupId,
  );
  let objectBytes: number | undefined;
  let tableCount: number | undefined;
  let rowCount: number | undefined;
  let putAttempted = false;
  try {
    // Validar criptográficamente la pública antes de tocar D1/R2.
    const recipient = await importRecipientPublicKey(config.recipientPublicKey);
    const existing = await config.bucket.head(objectKey);
    if (existing) {
      const matches = existing.size <= MAX_BACKUP_OBJECT_BYTES &&
        metadataMatches(existing, {
          format: BACKUP_FORMAT,
          version: String(BACKUP_FORMAT_VERSION),
          environment: config.environment,
          'key-id': config.currentKeyId,
          'recipient-public-key-sha256': recipient.fingerprint,
          'backup-id': backupId,
        });
      return finish({
        status: matches ? 'already_exists' : 'failed',
        code: matches ? 'already_exists' : 'object_key_collision',
        detail: matches
          ? 'Ya existe un objeto de respaldo con ese ID; no se sobrescribió ni se leyó D1. Verificarlo por separado antes de confiar en él.'
          : 'Ya existe un objeto distinto con esa clave; no se sobrescribió. Usar otro backupId e investigar la colisión.',
        backupId,
        objectKey,
        objectBytes: existing.size,
      });
    }

    const payload = await buildPayload(config, backupId, createdAt, reason);
    tableCount = payload.totals.tables;
    rowCount = payload.totals.rows;
    const encrypted = await encryptPayload(
      payload,
      config.currentKeyId,
      config.recipientPublicKey,
    );
    objectBytes = encrypted.bytes.byteLength;
    const customMetadata = {
      format: BACKUP_FORMAT,
      version: String(BACKUP_FORMAT_VERSION),
      environment: config.environment,
      'key-id': config.currentKeyId,
      'recipient-public-key-sha256':
        encrypted.envelope.recipientPublicKeySha256,
      'backup-id': backupId,
      'created-at': payload.createdAt,
      'ciphertext-sha256': encrypted.envelope.ciphertextSha256,
    };
    putAttempted = true;
    const stored = await config.bucket.put(objectKey, encrypted.bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: {
        contentType: 'application/octet-stream',
        cacheControl: 'no-store',
        contentDisposition: 'attachment',
      },
      customMetadata,
      sha256: encrypted.sha256,
    });
    if (!stored) {
      return finish({
        status: 'already_exists',
        code: 'already_exists',
        detail: 'Otro proceso creó el objeto con ese ID; no se sobrescribió. Verificar el objeto existente por separado.',
        backupId,
        objectKey,
        objectBytes,
        tableCount,
        rowCount,
      });
    }
    const verifiedHead = await config.bucket.head(objectKey);
    if (
      !verifiedHead ||
      verifiedHead.size !== objectBytes ||
      !metadataMatches(verifiedHead, customMetadata)
    ) {
      throw new BackupError('stored_unverified');
    }
    return finish({
      status: 'stored',
      code: 'stored',
      detail: 'Respaldo cifrado guardado en el bucket privado dedicado y verificado por tamaño/metadatos. No incluye MEDIA ni credenciales.',
      backupId,
      objectKey,
      objectBytes,
      tableCount,
      rowCount,
    });
  } catch (err) {
    const code = err instanceof BackupError ? err.code : 'export_failed';
    const detail = code === 'stored_unverified'
      ? 'El objeto pudo haberse guardado, pero no se verificó por HEAD/metadatos; no reintentar con otro ID sin revisar esa clave.'
      : putAttempted
        ? 'La escritura R2 falló o quedó ambigua; revisar la clave antes de reintentar con el mismo backupId. No se reporta respaldo válido.'
        : 'La exportación falló antes de subir un respaldo válido; no se subió un objeto parcial.';
    try {
      console.error('[backup] export error:', safeErrorName(err), code);
    } catch {
      // Sin log posible; el resultado genérico ya va en camino.
    }
    return finish({
      status: 'failed',
      code,
      detail,
      backupId,
      objectKey,
      objectBytes,
      tableCount,
      rowCount,
    });
  }
}

export async function verifyEncryptedBackupInR2(
  env: BackupEnv,
  objectKey: string,
  options: BackupVerifyOptions = {},
): Promise<BackupVerifyResult> {
  const startedMs = Date.now();
  const finish = (result: BackupVerifyResult): BackupVerifyResult => {
    logBackup(
      'verify',
      result.status,
      result.code,
      startedMs,
      result.objectBytes ?? 0,
      result.tableCount ?? 0,
      result.rowCount ?? 0,
    );
    return result;
  };

  const resolved = resolveConfig(env, 'verify');
  if (!resolved.config) {
    const code = resolved.reasons[0] ?? 'not_configured';
    return finish({
      status: statusForConfigFailure(resolved.reasons),
      code,
      detail: configFailureDetail(code),
    });
  }
  const config = resolved.config;
  const parsedKey = parseBackupObjectKey(config.prefix, objectKey);
  if (!parsedKey) {
    return finish({
      status: 'failed',
      code: 'invalid_object_key',
      detail: 'Clave de objeto fuera del prefijo/formato de respaldos; no se leyó R2.',
    });
  }
  const crossEnvironment = parsedKey.environment !== config.environment;
  const allowCross = options?.allowCrossEnvironment === true &&
    config.allowCrossEnvironment;
  if (crossEnvironment && !allowCross) {
    return finish({
      status: 'blocked_cross_environment',
      code: 'cross_environment_not_allowed',
      detail: 'Respaldo de otro entorno bloqueado sin doble opt-in explícito; no se leyó R2.',
      backupId: parsedKey.backupId,
      objectKey,
    });
  }

  try {
    const head = await config.bucket.head(objectKey);
    if (!head) throw new BackupError('backup_not_found');
    if (head.size <= 0 || head.size > MAX_BACKUP_OBJECT_BYTES) {
      throw new BackupError('invalid_backup_object');
    }
    const metadata = head.customMetadata ?? {};
    if (
      metadata.format !== BACKUP_FORMAT ||
      metadata.version !== String(BACKUP_FORMAT_VERSION) ||
      metadata.environment !== parsedKey.environment ||
      metadata['backup-id'] !== parsedKey.backupId ||
      !validKeyId(metadata['key-id']) ||
      !config.privateKeyring.has(metadata['key-id']) ||
      typeof metadata['recipient-public-key-sha256'] !== 'string' ||
      !SHA256_RE.test(metadata['recipient-public-key-sha256']) ||
      !validIsoDate(metadata['created-at']) ||
      (metadata['created-at'] as string).slice(0, 10) !== parsedKey.datePath ||
      typeof metadata['ciphertext-sha256'] !== 'string' ||
      !SHA256_RE.test(metadata['ciphertext-sha256'])
    ) throw new BackupError('backup_metadata_mismatch');

    const object = await config.bucket.get(objectKey);
    if (!object) throw new BackupError('backup_not_found');
    if (object.size !== head.size) throw new BackupError('backup_size_mismatch');
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.byteLength !== head.size) {
      throw new BackupError('backup_size_mismatch');
    }
    const envelope = parseEnvelope(bytes);
    if (
      envelope.backupId !== parsedKey.backupId ||
      envelope.environment !== parsedKey.environment ||
      envelope.createdAt.slice(0, 10) !== parsedKey.datePath ||
      envelope.keyId !== metadata['key-id'] ||
      envelope.recipientPublicKeySha256 !==
        metadata['recipient-public-key-sha256'] ||
      envelope.createdAt !== metadata['created-at'] ||
      envelope.ciphertextSha256 !== metadata['ciphertext-sha256']
    ) throw new BackupError('backup_metadata_mismatch');

    const keyring: Record<string, string> = {};
    for (const [keyId, keyBytes] of config.privateKeyring) {
      keyring[keyId] = bytesToBase64Url(keyBytes);
    }
    const payload = await decryptBackupEnvelopeForRestore(bytes, keyring);
    const plan = await createRestorePlan(payload, {
      targetEnvironment: config.environment,
      allowCrossEnvironment: allowCross,
    });
    const blocked = plan.blockers.length > 0;
    return finish({
      status: blocked ? 'verified_restore_blocked' : 'verified',
      code: blocked ? plan.blockers[0] : 'verified',
      detail: blocked
        ? 'Respaldo íntegro y descifrable, pero el plan de restauración está bloqueado para este entorno.'
        : 'Respaldo íntegro, descifrable y con plan de restauración válido. No se escribió D1 ni R2.',
      backupId: payload.backupId,
      objectKey,
      objectBytes: bytes.byteLength,
      tableCount: payload.totals.tables,
      rowCount: payload.totals.rows,
      plan,
    });
  } catch (err) {
    const code = err instanceof BackupError ? err.code : 'verify_failed';
    try {
      console.error('[backup] verify error:', safeErrorName(err), code);
    } catch {
      // Sin log posible; el resultado genérico ya va en camino.
    }
    return finish({
      status: 'failed',
      code,
      detail: 'No se pudo verificar el respaldo; no restaurar desde este objeto hasta investigar la causa.',
      backupId: parsedKey.backupId,
      objectKey,
    });
  }
}
