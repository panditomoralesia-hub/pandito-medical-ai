/**
 * Tipos compartidos del Worker (agente 4: auth/seguridad).
 * Contrato: CONTRACT.md — bindings DB/MEDIA/ASSETS, vars y secrets opcionales.
 * Los secrets NUNCA van en código: se configuran con `wrangler secret put`
 * (o .dev.vars local, fuera de Git). Todos son opcionales para que la demo
 * arranque sin integraciones; cada integración verifica el suyo.
 */

export type Role = 'superadmin' | 'clinic_admin' | 'doctor' | 'receptionist';

export const ROLES: readonly Role[] = [
  'superadmin',
  'clinic_admin',
  'doctor',
  'receptionist',
] as const;

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Usuario autenticado que viaja en el contexto de Hono (c.get('user')). */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  /** Tenant del usuario. null solo para superadmin (sin tenant propio). */
  tenantId: string | null;
}

export interface Env {
  // Bindings
  DB: D1Database;
  MEDIA: R2Bucket;
  /**
   * Bucket R2 privado y dedicado a respaldos cifrados (backup.ts).
   * Opcional y aún NO declarado en wrangler.jsonc: sin binding el
   * respaldo es inerte. Nunca reutilizar MEDIA para respaldos.
   */
  BACKUPS?: R2Bucket;
  ASSETS: Fetcher;
  // Vars (wrangler.jsonc)
  APP_ENV: string;
  DEMO_MODE: string;
  TIMEZONE: string;
  /** Site key pública de Turnstile (var, no secret). */
  TURNSTILE_SITE_KEY?: string;
  // Secrets opcionales
  SESSION_SECRET?: string;
  /** Solo para el setup único del primer superadmin; borrar tras usarlo. */
  ADMIN_SETUP_TOKEN?: string;
  DEEPSEEK_API_KEY?: string;
  META_PAGE_ACCESS_TOKEN?: string;
  META_APP_SECRET?: string;
  META_VERIFY_TOKEN?: string;
  RESEND_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  /** Kill-switch de enrolamiento MFA: solo 'false' exacto lo apaga. MFA nunca es obligatorio para cuentas actuales. */
  MFA_ENROLLMENT_ENABLED?: string;
  META_PAGE_ID?: string;
  ZAPIER_BRIDGE_SECRET?: string;
  ZAPIER_OUTBOUND_WEBHOOK_URL?: string;
  PABBLY_BRIDGE_SECRET?: string;
  ZERNIO_API_KEY?: string;
  ZERNIO_WEBHOOK_SECRET?: string;
  MESSENGER_TEST_PSID?: string;
  RESEND_FROM_EMAIL?: string;
  APP_BASE_URL?: string;
  DEEPSEEK_MODEL?: string;
  /** Tope diario de llamadas DeepSeek por tenant (default 500). */
  DEEPSEEK_DAILY_CALL_CAP?: string;
  /**
   * Motor cognitivo Inés 2.0 (worker/cognitive/production.ts):
   * espejo de IntegrationEnv en worker/integrations/types.ts.
   * unknown a propósito, igual que APP_ENV/DEMO_MODE ahí: en runtime
   * una var puede llegar booleana/numérica y solo los strings exactos
   * 'shadow'/'on' (trim, sin importar mayúsculas) lo activan.
   * Ausente o cualquier otro valor = off (legacy tal cual); en
   * wrangler.jsonc va 'off' hasta autorizar shadow/on.
   */
  INES_COGNITIVE_MODE?: unknown;
  /**
   * Retención/ARCO (worker/integrations/retention.ts): 'false' =
   * dry-run diario de conteos (valor en wrangler.jsonc), 'true' =
   * purga real en ventana del cron. Ausente/otro valor = inerte.
   * No poner 'true' sin autorización expresa y revisión legal.
   */
  RETENTION_PURGE_ENABLED?: string;
  // Respaldo cifrado (worker/integrations/backup.ts + hook en cron.ts).
  // Todo opcional y desactivado por defecto: sin BACKUPS ni estos
  // flags en 'true' exacto no se lee D1 ni se escribe R2. Las claves
  // privadas solo viven en un job controlado de restauración, jamás
  // en el Worker que exporta ni en el repo.
  BACKUP_ENABLED?: string;
  BACKUP_CRON_ENABLED?: string;
  BACKUP_RESTORE_VERIFY_ENABLED?: string;
  BACKUP_PRIVATE_BUCKET_CONFIRMED?: string;
  BACKUP_ALLOW_DEMO_EXPORT?: string;
  BACKUP_ALLOW_DEMO_RESTORE_VERIFY?: string;
  BACKUP_ALLOW_CROSS_ENVIRONMENT_RESTORE?: string;
  /** SPKI/base64url RSA-OAEP 3072+; no sensible, solo para cifrar. */
  BACKUP_RECIPIENT_PUBLIC_KEY?: string;
  BACKUP_KEY_ID?: string;
  /** PKCS8/base64url; secreto, solo verificación/restauración. */
  BACKUP_PRIVATE_KEY?: string;
  BACKUP_PREVIOUS_PRIVATE_KEY?: string;
  BACKUP_PREVIOUS_KEY_ID?: string;
  BACKUP_PREFIX?: string;
}

/**
 * Variables de contexto Hono.
 * - user: lo pone requireAuth (worker/auth/middleware.ts).
 * - tenantId: tenant efectivo lo pone tenantScope; para no-superadmin es
 *   siempre el tenant del usuario, para superadmin el de ?tenantId= (o null).
 */
export interface Variables {
  user: AuthUser;
  tenantId: string | null;
}

/** Genérico para `new Hono<AppEnv>()` en routers que requieren auth. */
export interface AppEnv {
  Bindings: Env;
  Variables: Variables;
}
