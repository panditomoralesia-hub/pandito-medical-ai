/**
 * Fechas y días de semana deterministas (extraído de deepseek.ts,
 * refactor mecánico 2026-12-19, sin cambio de comportamiento).
 *
 * Regla: el servidor calcula SIEMPRE el día de semana desde la fecha
 * local del tenant; el modelo nunca lo infiere.
 */
import { weekdayOf } from '../booking/availability';
import { normalizeAssistantGuardrailText } from './guardrails';

const normalizeForGuardrail = normalizeAssistantGuardrailText;

/* Fecha/día de semana deterministas (nunca los calcula el modelo)     */
/* ------------------------------------------------------------------ */

/**
 * Incidente 2026-12-16: Inés dijo «martes 16» siendo miércoles. La
 * causa: el prompt solo daba la fecha ISO y el modelo infería el día
 * de semana (y se equivocaba). Regla desde aquí: el servidor calcula
 * SIEMPRE el día de semana desde la fecha local del tenant
 * (America/Mexico_City en producción) y se lo entrega ya resuelto al
 * modelo; además el validador bloquea cualquier respuesta que afirme
 * una combinación día+fecha que no coincida con el calendario.
 */
export const WEEKDAY_NAMES_ES = [
  'domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado',
] as const;
export const MONTH_NAMES_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;
export const WEEKDAY_INDEX_ES: Record<string, number> = {
  domingo: 0, lunes: 1, martes: 2, miercoles: 3,
  jueves: 4, viernes: 5, sabado: 6,
};

/** ¿La fecha YYYY-MM-DD existe en el calendario? */
export function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Día de semana en español de una fecha local YYYY-MM-DD, calculado
 * por aritmética de calendario (la fecha ya viene resuelta en la zona
 * del tenant vía localDateOf; aquí no se reinterpreta ninguna zona).
 * Devuelve null si la fecha no existe.
 */
export function weekdayNameEsForDate(dateIso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!isRealCalendarDate(year, month, day)) return null;
  return WEEKDAY_NAMES_ES[weekdayOf(dateIso.trim())];
}

/** «miércoles 16 de diciembre» (con año opcional) desde YYYY-MM-DD. */
export function dateLabelEs(dateIso: string, withYear = false): string {
  const weekday = weekdayNameEsForDate(dateIso);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!weekday || !m) return dateIso;
  const [, year, month, day] = m;
  return `${weekday} ${Number(day)} de ${MONTH_NAMES_ES[Number(month) - 1]}${withYear ? ` de ${year}` : ''}`;
}

/**
 * Resuelve «16 de diciembre» sin año a la fecha real más cercana a
 * hoy (año anterior/actual/siguiente): cubre el borde dic→ene sin
 * que el modelo adivine el año ni el día de semana.
 */
export function resolveDayMonthNearToday(
  day: number,
  month: number,
  todayLocal: string,
): string | null {
  const todayMs = Date.parse(`${todayLocal}T00:00:00Z`);
  const todayYear = Number(todayLocal.slice(0, 4));
  if (Number.isNaN(todayMs) || !todayYear) return null;
  let best: string | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const year of [todayYear - 1, todayYear, todayYear + 1]) {
    if (!isRealCalendarDate(year, month, day)) continue;
    const candidate = isoDate(year, month, day);
    const diff = Math.abs(Date.parse(`${candidate}T00:00:00Z`) - todayMs);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

export function addDaysToIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * ¿La respuesta afirma un día de semana que no coincide con la fecha
 * que lo acompaña? Cubre «martes 16 de diciembre (de 2026)»,
 * «martes 16» (mes en curso), «martes 16/12(/2026)»,
 * «martes 2026-12-16», «2026-12-16 (martes)», «hoy es martes» y
 * «mañana es miércoles», todo contra `todayLocal` (fecha local del
 * tenant, America/Mexico_City). Sin fecha acompañante no juzga:
 * «el martes» a secas puede ser cualquier martes.
 */
export function replyHasWrongWeekdayDate(
  reply: string,
  todayLocal: string,
): boolean {
  if (!weekdayNameEsForDate(todayLocal)) return false;
  const text = normalizeForGuardrail(reply);
  const weekdayAlt = 'domingo|lunes|martes|miercoles|jueves|viernes|sabado';
  const monthAlt = MONTH_NAMES_ES.join('|');
  const mismatch = (weekdayWord: string, dateIso: string | null): boolean =>
    Boolean(
      dateIso &&
        WEEKDAY_INDEX_ES[weekdayWord] !== weekdayOf(dateIso),
    );

  // «martes 16 de diciembre» / «martes, 16 de diciembre de 2026».
  for (const m of text.matchAll(
    new RegExp(
      String.raw`\b(${weekdayAlt})\b[,\s]+(\d{1,2})\s+de\s+(${monthAlt})\b(?:\s+de\s+(\d{4}))?`,
      'g',
    ),
  )) {
    const day = Number(m[2]);
    const month = MONTH_NAMES_ES.indexOf(m[3] as (typeof MONTH_NAMES_ES)[number]) + 1;
    const dateIso = m[4]
      ? isRealCalendarDate(Number(m[4]), month, day)
        ? isoDate(Number(m[4]), month, day)
        : null
      : resolveDayMonthNearToday(day, month, todayLocal);
    if (mismatch(m[1], dateIso)) return true;
  }
  // «martes 2026-12-16» y «2026-12-16 (martes)».
  for (const m of text.matchAll(
    new RegExp(String.raw`\b(${weekdayAlt})\b[,\s(]+(\d{4}-\d{2}-\d{2})\b`, 'g'),
  )) {
    if (mismatch(m[1], weekdayNameEsForDate(m[2]) ? m[2] : null)) return true;
  }
  for (const m of text.matchAll(
    new RegExp(String.raw`\b(\d{4}-\d{2}-\d{2})\b[,\s(]+(${weekdayAlt})\b`, 'g'),
  )) {
    if (mismatch(m[2], weekdayNameEsForDate(m[1]) ? m[1] : null)) return true;
  }
  // «martes 16/12» / «martes 16/12/2026» / «martes 16-12-2026».
  for (const m of text.matchAll(
    new RegExp(
      String.raw`\b(${weekdayAlt})\b[,\s]+(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b`,
      'g',
    ),
  )) {
    const day = Number(m[2]);
    const month = Number(m[3]);
    const dateIso = m[4]
      ? isRealCalendarDate(Number(m[4]), month, day)
        ? isoDate(Number(m[4]), month, day)
        : null
      : resolveDayMonthNearToday(day, month, todayLocal);
    if (mismatch(m[1], dateIso)) return true;
  }
  // «hoy es martes» / «hoy, martes» / «mañana es miércoles».
  for (const m of text.matchAll(
    new RegExp(String.raw`\b(hoy|manana)\b[^.!?\n]{0,12}?\b(${weekdayAlt})\b`, 'g'),
  )) {
    const dateIso = m[1] === 'hoy' ? todayLocal : addDaysToIso(todayLocal, 1);
    if (mismatch(m[2], dateIso)) return true;
  }
  // «martes 16» sin mes: se juzga contra el mes en curso solo si ese
  // día cae cerca de hoy (±31 días), que es el uso real en agenda;
  // lejos de hoy podría ser otro mes y no se bloquea a ciegas.
  for (const m of text.matchAll(
    new RegExp(
      String.raw`\b(${weekdayAlt})\b[,\s]+(\d{1,2})\b(?!\s*(?:de\s+(?:${monthAlt})\b|[/-]\d|:))`,
      'g',
    ),
  )) {
    const [todayYear, todayMonth] = todayLocal.split('-').map(Number);
    const day = Number(m[2]);
    if (!isRealCalendarDate(todayYear, todayMonth, day)) continue;
    const candidate = isoDate(todayYear, todayMonth, day);
    const diffDays =
      Math.abs(Date.parse(`${candidate}T00:00:00Z`) - Date.parse(`${todayLocal}T00:00:00Z`)) /
      86_400_000;
    if (diffDays <= 31 && mismatch(m[1], candidate)) return true;
  }
  return false;
}


