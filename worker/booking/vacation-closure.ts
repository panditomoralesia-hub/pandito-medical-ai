/**
 * Vacaciones de fin de año de Ginecología Integral Gto.
 *
 * Confirmado por Pandito el 2026-12-16: se trabaja hasta el
 * miércoles 23 de diciembre de 2026, el consultorio cierra del
 * jueves 24 de diciembre de 2026 al domingo 3 de enero de 2027 y
 * regresa el lunes 4 de enero de 2027.
 *
 * El cierre se aplica en tres capas para que ninguna ruta ofrezca
 * esos días:
 * 1. Fila en blocked_slots (D1, tenant ginecologia): bloquea
 *    disponibilidad pública, secretaria y panel admin.
 * 2. getAvailability devuelve cero lugares en esas fechas para el
 *    tenant ginecologia aunque la fila de D1 faltara.
 * 3. Inés avisa las vacaciones de forma determinista y nunca ofrece
 *    horarios del 24 de diciembre al 3 de enero.
 *
 * Es un cierre de ESTE consultorio, no de la plataforma: otros
 * tenants no se ven afectados.
 */

export const VACATION_CLOSURE_TENANT_SLUG = 'ginecologia';
/** Último día de trabajo antes de vacaciones (local). */
export const VACATION_LAST_WORKING_DATE = '2026-12-23';
/** Primer día cerrado (local, inclusive). */
export const VACATION_CLOSURE_START_DATE = '2026-12-24';
/** Último día cerrado (local, inclusive). */
export const VACATION_CLOSURE_END_DATE = '2027-01-03';
/** Día de regreso (local): lunes 4 de enero de 2027. */
export const VACATION_RETURN_DATE = '2027-01-04';

/** Aviso exacto que da Inés (usted, breve, sin ofrecer el cierre). */
export const VACATION_CLOSURE_NOTICE =
  '🌴 Estaremos de vacaciones del 24 de diciembre al 3 de enero. ' +
  'Trabajamos hasta el miércoles 23 de diciembre y regresamos el lunes 4 de enero de 2027.';

/** Mensaje del campo `closure` de GET /api/public/availability. */
export const VACATION_CLOSURE_AVAILABILITY_MESSAGE =
  'Cerrado por vacaciones. Regresamos el lunes 4 de enero de 2027.';

/**
 * Campo `closure` de la respuesta pública de disponibilidad: presente
 * (objeto) solo cuando el tenant es el del cierre y la fecha pedida
 * cae en vacaciones; en cualquier otro caso es null.
 */
export interface VacationClosureInfo {
  reason: 'vacation';
  returnDate: string; // YYYY-MM-DD local (VACATION_RETURN_DATE)
  message: string;
}

/** Closure para (tenant, fecha) o null si no aplica el cierre. */
export function vacationClosureFor(
  slug: string | null | undefined,
  dateIso: string,
): VacationClosureInfo | null {
  if (!isVacationClosureTenantSlug(slug) || !isVacationClosureDate(dateIso)) {
    return null;
  }
  return {
    reason: 'vacation',
    returnDate: VACATION_RETURN_DATE,
    message: VACATION_CLOSURE_AVAILABILITY_MESSAGE,
  };
}

/** ¿La fecha local YYYY-MM-DD cae en el cierre de vacaciones? */
export function isVacationClosureDate(dateIso: string): boolean {
  const date = dateIso.trim();
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date >= VACATION_CLOSURE_START_DATE &&
    date <= VACATION_CLOSURE_END_DATE
  );
}

/** ¿Este tenant es el consultorio que cierra por vacaciones? */
export function isVacationClosureTenantSlug(
  slug: string | null | undefined,
): boolean {
  return slug === VACATION_CLOSURE_TENANT_SLUG;
}

/**
 * ¿El rango [fromDate, toDate] local cruza el cierre? Sirve para
 * avisar cuando la siguiente disponibilidad real salta de antes del
 * 23 de diciembre al 4 de enero o después.
 */
export function rangeCrossesVacationClosure(
  fromDate: string,
  toDate: string,
): boolean {
  return (
    fromDate <= VACATION_CLOSURE_END_DATE &&
    toDate >= VACATION_CLOSURE_START_DATE
  );
}
