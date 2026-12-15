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
  META_PAGE_ID?: string;
  ZAPIER_BRIDGE_SECRET?: string;
  ZAPIER_OUTBOUND_WEBHOOK_URL?: string;
  MESSENGER_TEST_PSID?: string;
  RESEND_FROM_EMAIL?: string;
  APP_BASE_URL?: string;
  DEEPSEEK_MODEL?: string;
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
