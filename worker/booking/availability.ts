/**
 * Motor de disponibilidad — PANDITO MEDICAL AI (agente 3: reservas).
 *
 * Reglas:
 * - Todo se calcula en el servidor; nunca se confía en la disponibilidad
 *   que reporta el cliente (al crear la cita se revalida con estas mismas
 *   funciones, ver appointments.ts).
 * - Fechas/horas en DB: ISO UTC. La disponibilidad se define en hora local
 *   del tenant (America/Mexico_City por defecto) y se convierte a UTC sin
 *   librerías, usando Intl.DateTimeFormat para obtener el offset real de
 *   la zona en cada fecha (México ya no usa horario de verano desde 2022,
 *   pero el cálculo por Intl también resuelve fechas históricas con DST).
 * - Una cita ocupa duración + buffers del servicio. La ocupación se
 *   materializa SIEMPRE en celdas atómicas de 5 min de una rejilla
 *   global alineada a epoch UTC (…:00/:05/:10… UTC; en
 *   America/Mexico_City, offset múltiplo de 5, también local), con
 *   UNIQUE(doctor_id, slot_start): esa es la barrera anti-sobreposición
 *   atómica (ver appointments.ts). REVIEW-3 #1 + horario real: el
 *   chequeo dura 40 min y la consulta es lun-vie 16:40-20:40, lo que
 *   NO cabe en una rejilla de 15 (16:40/17:20/18:00/18:40/19:20). Con
 *   celdas de 5 sí: todo inicio/paso múltiplo de 5 cae en la rejilla
 *   común y dos ocupaciones traslapadas siempre comparten al menos una
 *   celda, vengan de la ventana/config/paso que vengan. Por eso el
 *   primer candidato de cada ventana se redondea hacia arriba al
 *   siguiente punto de 5 (open_time 16:42 -> 16:45), el paso de
 *   candidatos se normaliza a múltiplo de 5 y slotStartsFor cubre la
 *   ocupación con las celdas de 5 que toca, aunque inicio/buffers no
 *   sean múltiplos de 5.
 * - Paso de candidatos (getAvailability): el mayor entre
 *   doctors.slot_minutes (40 en el seed real) y duración+buffers del
 *   servicio (40+0 del chequeo), normalizado a múltiplo de 5. Así la
 *   ventana 16:40-20:40 con chequeo de 40 genera exactamente 6
 *   lugares: 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00 (la última
 *   cita termina 20:40).
 * - Clínica inexistente, de otro tenant o desactivada: cero lugares
 *   (EXISTS activo en la consulta de business_hours de
 *   getAvailability), igual que crear cita la rechaza 404; reagendar
 *   también pasa por aquí y deja de ofrecerla.
 * - Bloquean: business_hours (clínica o doctor), blocked_slots
 *   (vacaciones/bloqueos), citas activas (appointment_slots) y, si la
 *   tabla existe, external_busy_slots (espejo opcional de Google
 *   Calendar; su ausencia se tolera).
 * - external_busy_slots bloquea por empalme REAL de intervalos
 *   semiabiertos [starts_at, ends_at) contra la ocupación completa
 *   del candidato, nunca por igualdad de inicio. El calendario real
 *   trae citas de 30 min con 10 min de separación (p. ej. 16:40-17:10,
 *   siguiente 17:20) y algunas de 40, mientras el chequeo de la
 *   plataforma dura 40 (candidatos 16:40/17:20/18:00/18:40/19:20/
 *   20:00): el ocupado 16:40-17:10 bloquea el candidato 16:40-17:20
 *   pero NO el de 17:20; un ocupado parcial 17:00-17:30 bloquea los
 *   candidatos 16:40 y 17:20; y un ocupado que termina justo cuando
 *   empieza un candidato no lo bloquea (tocarse no traslapa). La
 *   consulta a D1 también es por empalme con el día
 *   (starts_at < fin del día AND ends_at > inicio del día), así un
 *   ocupado que empieza antes de la ventana igual se trae y bloquea
 *   si se empalma con algún candidato.
 * - external_busy_slots es fail-closed: solo se tolera que la tabla
 *   aún no exista (disponibilidad demo, con flags honestos); otro
 *   error D1 se propaga y una fila corrupta bloquea el día de esa
 *   doctora en vez de ignorarse.
 * - Frescura Google por doctora (getGoogleBusyFreshness): si la
 *   doctora tiene espejo conectado (o en error con tokens) y el busy
 *   nunca sincronizó, es inválido o tiene >30 min, CERO slots para
 *   ESA doctora (fail-closed: no ofrecer sobre agenda posiblemente
 *   ocupada). Sin conexión o en demo no bloquea: la plataforma sin
 *   espejo sigue ofreciendo su disponibilidad local/demo honesta, y
 *   una doctora conectada stale no frena a las demás del tenant.
 *   Esto cubre /availability, la revalidación al crear/reagendar
 *   (appointments pasa por aquí) y las tools de la secretaria.
 */
import { getGoogleBusyFreshness } from '../integrations/google-calendar';
import type { IntegrationEnv } from '../integrations/types';
import {
  isVacationClosureDate,
  isVacationClosureTenantSlug,
} from './vacation-closure';

export const DEFAULT_TIMEZONE = 'America/Mexico_City';

export interface BookingConfig {
  /** Anticipación mínima para reservar, en minutos. */
  minLeadMinutes: number;
  /** Paso de candidatos por defecto en minutos (múltiplo de 5). La celda atómica es GRID_SLOT_MINUTES. */
  slotMinutes: number;
  /** Horizonte máximo de reserva, en días desde hoy (hora local). */
  horizonDays: number;
}

export const DEFAULT_BOOKING_CONFIG: BookingConfig = {
  minLeadMinutes: 120,
  slotMinutes: 15,
  horizonDays: 60,
};

/**
 * Unidad atómica de appointment_slots: rejilla global de 5 min
 * (REVIEW-3 #1 + horario real 16:40-20:40 / chequeo 40 min).
 * No es configurable: la materialización siempre es en celdas de 5
 * alineadas a epoch, para que el UNIQUE(doctor_id, slot_start)
 * garantice anti-sobreposición incluso si config/paso cambian entre
 * una reserva y otra. El paso de CANDIDATOS sí puede ser mayor
 * (15/20/30/40/60…), siempre múltiplo de 5.
 */
export const GRID_SLOT_MINUTES = 5;

/** Normaliza el JSON de settings.tenant 'booking' (objeto o string). */
export function parseBookingConfig(raw: unknown): BookingConfig {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const obj =
    value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
  const rawSlot = num(obj.slotMinutes, DEFAULT_BOOKING_CONFIG.slotMinutes);
  return {
    // Topes sanos + enteros: un settings capturado con valores
    // extremos/flotantes (horizonDays=36500, minLeadMinutes=1.5) no
    // debe abrir reservas a años ni correr la anticipación en
    // silencio. 30 días de anticipación y 365 de horizonte sobran
    // para un consultorio; slotMinutes ya tenía tope (240).
    minLeadMinutes: Math.min(30 * 24 * 60, Math.floor(num(obj.minLeadMinutes, DEFAULT_BOOKING_CONFIG.minLeadMinutes))),
    // Paso de candidatos por defecto: múltiplo de 5 (rejilla atómica),
    // con tope sano. La celda atómica sigue siendo de 5 aunque el
    // paso sea 40: candidatos y materialización son cosas distintas.
    slotMinutes: Math.min(240, normalizeStepMinutes(rawSlot)),
    horizonDays: Math.min(365, Math.floor(num(obj.horizonDays, DEFAULT_BOOKING_CONFIG.horizonDays))),
  };
}

/* ------------------------------------------------------------------ */
/* Timezone sin librerías (Intl)                                       */
/* ------------------------------------------------------------------ */

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(timeZone, dtf);
  }
  return dtf;
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number;
  second: number;
}

/** Partes de reloj local de `timeZone` para un instante UTC. */
export function utcToZonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = formatter(timeZone).formatToParts(instant);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/**
 * Offset (local - UTC) en ms de `timeZone` en el instante dado.
 * Ej.: America/Mexico_City en 2026 -> -6h -> -21600000.
 */
export function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const p = utcToZonedParts(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // formatToParts no trae milisegundos: truncar el instante a segundos.
  const truncated = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

/**
 * Convierte una fecha/hora de reloj local (`date` YYYY-MM-DD, `time`
 * HH:MM[:SS]) en `timeZone` al instante UTC correcto.
 *
 * Algoritmo: se toma la hora local como si fuera UTC, se resta el offset
 * vigente en esa aproximación y se re-verifica el offset en el resultado
 * (segunda pasada), lo que resuelve transiciones DST históricas.
 */
export function zonedTimeToUtc(
  date: string,
  time: string,
  timeZone: string = DEFAULT_TIMEZONE,
): Date {
  const { year, month, day } = parseDate(date);
  const { hour, minute, second } = parseTime(time);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let utc = asUtc - timeZoneOffsetMs(new Date(asUtc), timeZone);
  const offset2 = timeZoneOffsetMs(new Date(utc), timeZone);
  if (asUtc - offset2 !== utc) utc = asUtc - offset2;
  return new Date(utc);
}

/** Fecha local (YYYY-MM-DD) de un instante UTC en `timeZone`. */
export function localDateOf(instant: Date, timeZone: string): string {
  const p = utcToZonedParts(instant, timeZone);
  return formatDate(p.year, p.month, p.day);
}

/* ------------------------------------------------------------------ */
/* Fechas y horas puras                                                */
/* ------------------------------------------------------------------ */

export function parseDate(date: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Fecha inválida: ${date} (esperado YYYY-MM-DD)`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Fecha inválida: ${date}`);
  }
  return { year, month, day };
}

export function isValidDate(date: string): boolean {
  try {
    parseDate(date);
    return true;
  } catch {
    return false;
  }
}

export function formatDate(year: number, month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Suma días a una fecha YYYY-MM-DD (aritmética de calendario, sin TZ). */
export function addDays(date: string, days: number): string {
  const { year, month, day } = parseDate(date);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return formatDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Día de semana de una fecha de calendario: 0=domingo … 6=sábado. */
export function weekdayOf(date: string): number {
  const { year, month, day } = parseDate(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function parseTime(time: string): {
  hour: number;
  minute: number;
  second: number;
  minutesOfDay: number;
} {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time.trim());
  if (!m) throw new Error(`Hora inválida: ${time} (esperado HH:MM)`);
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = Number(m[3] ?? '0');
  // 24:00 se acepta como fin de día (cierre a medianoche).
  if (hour > 24 || minute > 59 || second > 59 || (hour === 24 && (minute || second))) {
    throw new Error(`Hora inválida: ${time}`);
  }
  return { hour, minute, second, minutesOfDay: hour * 60 + minute };
}

export const MINUTE_MS = 60_000;

/* ------------------------------------------------------------------ */
/* Intervalos y slots (funciones puras, probadas en tests)             */
/* ------------------------------------------------------------------ */

export interface Interval {
  startMs: number;
  endMs: number;
}

/** Traslape de intervalos semiabiertos [start, end). Tocarse no traslapa. */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

export function overlapsAny(interval: Interval, others: Interval[]): boolean {
  return others.some((o) => overlaps(interval, o));
}

/** Minutos que una cita bloquea la agenda: duración + buffer. */
export function occupancyMinutes(durationMinutes: number, bufferMinutes: number): number {
  return durationMinutes + Math.max(0, bufferMinutes);
}

/** Redondea un instante (ms UTC) hacia arriba al siguiente punto de la rejilla de 5. */
export function alignUpToGridMs(ms: number): number {
  const gridMs = GRID_SLOT_MINUTES * MINUTE_MS;
  return Math.ceil(ms / gridMs) * gridMs;
}

/** Redondea un instante (ms UTC) hacia abajo al punto de rejilla anterior. */
export function alignDownToGridMs(ms: number): number {
  const gridMs = GRID_SLOT_MINUTES * MINUTE_MS;
  return Math.floor(ms / gridMs) * gridMs;
}

export function isGridAlignedMs(ms: number): boolean {
  return ms % (GRID_SLOT_MINUTES * MINUTE_MS) === 0;
}

/**
 * Paso entre candidatos normalizado a la rejilla atómica: múltiplo
 * de 5, mínimo 5. doctors.slot_minutes=40 se respeta (chequeo real);
 * 20 también (ya cae en la rejilla de 5); 7 se redondea a 10; sin
 * paso válido cae al paso por defecto de config (15).
 */
export function normalizeStepMinutes(stepMinutes: number | undefined | null): number {
  if (!stepMinutes || !Number.isFinite(stepMinutes) || stepMinutes <= 0) {
    return DEFAULT_BOOKING_CONFIG.slotMinutes;
  }
  return Math.max(
    GRID_SLOT_MINUTES,
    Math.ceil(stepMinutes / GRID_SLOT_MINUTES) * GRID_SLOT_MINUTES,
  );
}

/**
 * Paso de candidatos que usa getAvailability: el mayor entre
 * doctors.slot_minutes y duración+buffers del servicio, normalizado
 * a múltiplo de 5. Con el chequeo real (40 min, sin buffer, doctor
 * slot_minutes=40) el paso es 40 y 16:40-20:40 da exactamente los 6
 * lugares 16:40/17:20/18:00/18:40/19:20/20:00, aunque el doctor quedara
 * con el default de 15 (manda duración+buffers).
 */
export function candidateStepMinutes(
  doctorSlotMinutes: number | undefined | null,
  durationMinutes: number,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
): number {
  // Cada término se sanea por separado: Math.max(0, NaN) es NaN y un
  // solo término corrupto (slot_minutes NaN/Infinity, buffer NaN)
  // envenenaba el máximo y el paso caía al default de 15, rompiendo
  // los 6 lugares del chequeo de 40 (candidatos cada 15). Un término
  // no finito o negativo cuenta como 0 y manda el resto.
  const sane = (v: number | undefined | null) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  const occupancy =
    sane(durationMinutes) + sane(bufferBeforeMinutes) + sane(bufferAfterMinutes);
  return normalizeStepMinutes(Math.max(sane(doctorSlotMinutes), occupancy));
}

/**
 * Inicios de slot (ms UTC) que ocupa una cita que empieza en `startMs`:
 * las celdas atómicas de 5 min de la rejilla global que toca la
 * ocupación [startMs - bufferBefore, startMs + duración +
 * bufferAfter). El parámetro `slotMinutes` se conserva por
 * compatibilidad de firma, pero se IGNORA: la materialización es
 * siempre de 5 min alineada a epoch (REVIEW-3 #1), así dos
 * ocupaciones traslapadas siempre comparten al menos una celda y el
 * UNIQUE las frena en carrera, vengan de la ventana/config/paso que
 * vengan. Ej.: chequeo 16:40-17:20 ocupa 8 celdas (16:40…17:15);
 * inicio 09:12 con duración 30 ocupa desde la celda 09:10.
 */
export function slotStartsFor(
  startMs: number,
  durationMinutes: number,
  bufferMinutes: number,
  slotMinutes: number,
  bufferBeforeMinutes = 0,
): number[] {
  void slotMinutes; // forzado a GRID_SLOT_MINUTES, ver arriba
  // Fail-closed: materializar cero celdas (inicio/duración NaN) o un
  // número absurdo (duración Infinity o de meses) dejaría la cita sin
  // candado anti-sobreposición o colgaría el Worker en el loop. Se
  // lanza antes de insertar nada; los llamadores válidos (reserva ya
  // revalidada por generateSlots, admin con fin > inicio) no caen aquí.
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0 ||
    !Number.isFinite(bufferMinutes) ||
    bufferMinutes < 0 ||
    !Number.isFinite(bufferBeforeMinutes) ||
    bufferBeforeMinutes < 0 ||
    durationMinutes + bufferMinutes + bufferBeforeMinutes > 31 * 24 * 60
  ) {
    throw new Error(
      'slotStartsFor: inicio/duración/buffers inválidos; no se materializan celdas.',
    );
  }
  const gridMs = GRID_SLOT_MINUTES * MINUTE_MS;
  const occupancyStartMs = startMs - Math.max(0, bufferBeforeMinutes) * MINUTE_MS;
  const occupancyEndMs =
    startMs + occupancyMinutes(durationMinutes, bufferMinutes) * MINUTE_MS;
  const first = alignDownToGridMs(occupancyStartMs);
  // Fin semiabierto: una ocupación que termina justo en un punto de
  // rejilla no ocupa la celda siguiente.
  const lastExclusive = Math.max(first + gridMs, alignUpToGridMs(occupancyEndMs));
  const starts: number[] = [];
  for (let t = first; t < lastExclusive; t += gridMs) starts.push(t);
  return starts;
}

export interface BusinessWindow {
  /** HH:MM local */
  startTime: string;
  /** HH:MM local (puede ser 24:00) */
  endTime: string;
}

export interface SlotCandidate {
  startAt: string; // ISO UTC, inicio de la cita
  endAt: string; // ISO UTC, fin de la cita (sin buffer)
  /** Fin de la ocupación (con buffer, redondeado a slots). */
  busyUntil: string;
}

export interface GenerateSlotsInput {
  /** Fecha local YYYY-MM-DD */
  date: string;
  timeZone?: string;
  windows: BusinessWindow[];
  durationMinutes: number;
  /** Buffer posterior (services.buffer_after_minutes). */
  bufferMinutes: number;
  /** Buffer previo (services.buffer_before_minutes). */
  bufferBeforeMinutes?: number;
  /** Paso entre candidatos; por defecto slotMinutes (doctors.slot_minutes). */
  stepMinutes?: number;
  /** Intervalos ocupados/bloqueados en ms UTC (citas, bloqueos, externos). */
  busy?: Interval[];
  config?: Partial<BookingConfig>;
  /** Instante actual (inyectable para pruebas). */
  now?: Date;
}

/**
 * Genera los horarios reservables de un día para un doctor.
 * - Candidatos alineados a la rejilla global de 5 min dentro de cada
 *   ventana de business_hours; si open_time no cae en la rejilla
 *   (16:42), el primer candidato es el siguiente punto (16:45). El
 *   paso (doctor o config) se normaliza a múltiplo de 5: con paso 40
 *   y ventana 16:40-20:40 salen 16:40/17:20/18:00/18:40/19:20/20:00.
 * - La ocupación completa (duración+buffer) debe caber en la ventana.
 * - Se descartan candidatos que traslapan `busy`, que no cumplen la
 *   anticipación mínima o que caen fuera del horizonte de reserva.
 */
export function generateSlots(input: GenerateSlotsInput): SlotCandidate[] {
  // Duración corrupta (0/negativa/NaN en el servicio) no ofrece
  // lugares: fail-closed en vez de candidatos con fin <= inicio que
  // luego tronarían el CHECK ends_at > starts_at al reservar. Igual
  // con buffers corruptos (negativos/NaN): antes el buffer NaN daba
  // cero lugares por accidente aritmético y el negativo se trataba
  // como 0 en silencio; ahora es explícito y consistente con
  // slotStartsFor, que rechaza esos buffers al materializar.
  if (
    !Number.isFinite(input.durationMinutes) ||
    input.durationMinutes <= 0 ||
    !Number.isFinite(input.bufferMinutes) ||
    input.bufferMinutes < 0 ||
    (input.bufferBeforeMinutes !== undefined &&
      (!Number.isFinite(input.bufferBeforeMinutes) || input.bufferBeforeMinutes < 0))
  ) {
    return [];
  }
  // Bloqueo corrupto (intervalo NaN o fin < inicio) tampoco se ignora:
  // overlaps() con NaN siempre da falso y el lugar se abriría sobre el
  // bloqueo. Cero lugares hasta repararlo, igual que las filas
  // corruptas de D1 en getAvailability. Un intervalo vacío
  // (fin == inicio) sí es inocuo: no ocupa nada.
  const busy = input.busy ?? [];
  if (
    busy.some(
      (b) => !Number.isFinite(b.startMs) || !Number.isFinite(b.endMs) || b.endMs < b.startMs,
    )
  ) {
    return [];
  }
  const timeZone = input.timeZone ?? DEFAULT_TIMEZONE;
  // La config se sanea SIEMPRE con parseBookingConfig, no solo cuando
  // viene de settings: un config directo con minLeadMinutes NaN o
  // negativo anulaba la anticipación (startMs < NaN es falso) y un
  // horizonDays NaN anulaba el horizonte (comparación de strings
  // contra "NaN-NaN-NaN"). Con el saneamiento caen a los defaults y
  // rigen los mismos topes (anticipación/horizonte/paso) en toda ruta.
  const config: BookingConfig = parseBookingConfig({
    ...DEFAULT_BOOKING_CONFIG,
    ...input.config,
  });
  const now = input.now ?? new Date();

  // Horizonte: la fecha local no puede pasar de hoy + horizonDays.
  // Timezone corrupta en el tenant o `now` inválido: cero lugares
  // (fail-closed) en vez de tronar con RangeError o, peor, ofrecer
  // horarios calculados en otra zona.
  let todayLocal: string;
  try {
    todayLocal = localDateOf(now, timeZone);
  } catch {
    return [];
  }
  if (input.date < todayLocal || input.date > addDays(todayLocal, config.horizonDays)) {
    return [];
  }

  const earliestStartMs = now.getTime() + config.minLeadMinutes * MINUTE_MS;
  const bufferBeforeMs = Math.max(0, input.bufferBeforeMinutes ?? 0) * MINUTE_MS;
  const occupancyMs =
    occupancyMinutes(input.durationMinutes, input.bufferMinutes) * MINUTE_MS +
    bufferBeforeMs;
  // Paso de candidatos múltiplo de 5 (REVIEW-3 #1): stepMinutes del
  // doctor si viene; si no, config.slotMinutes (default 15).
  const stepMs =
    normalizeStepMinutes(input.stepMinutes || config.slotMinutes) * MINUTE_MS;

  const seen = new Set<number>();
  const slots: SlotCandidate[] = [];

  for (const window of input.windows) {
    let windowStart: Date;
    let windowEnd: Date;
    try {
      windowStart = zonedTimeToUtc(input.date, window.startTime, timeZone);
      // Cierre 24:00 = medianoche del día siguiente.
      windowEnd =
        parseTime(window.endTime).minutesOfDay === 24 * 60
          ? zonedTimeToUtc(addDays(input.date, 1), '00:00', timeZone)
          : zonedTimeToUtc(input.date, window.endTime, timeZone);
    } catch {
      continue; // ventana mal capturada en DB: se ignora, no rompe el día
    }
    if (windowEnd.getTime() <= windowStart.getTime()) continue;

    // Primer candidato: el primer punto de la rejilla en el que la
    // ocupación (con buffer previo) ya cabe tras la apertura. Con
    // open_time 16:42 y sin buffer previo -> 16:45, nunca 16:42.
    for (
      let startMs = alignUpToGridMs(windowStart.getTime() + bufferBeforeMs);
      startMs - bufferBeforeMs + occupancyMs <= windowEnd.getTime();
      startMs += stepMs
    ) {
      if (seen.has(startMs)) continue;
      seen.add(startMs);
      if (startMs < earliestStartMs) continue;
      const occupancy: Interval = {
        startMs: startMs - bufferBeforeMs,
        endMs: startMs - bufferBeforeMs + occupancyMs,
      };
      if (overlapsAny(occupancy, busy)) continue;
      slots.push({
        startAt: new Date(startMs).toISOString(),
        endAt: new Date(startMs + input.durationMinutes * MINUTE_MS).toISOString(),
        busyUntil: new Date(
          // Fin de la última celda de rejilla ocupada.
          alignDownToGridMs(startMs - bufferBeforeMs) +
            slotStartsFor(
              startMs,
              input.durationMinutes,
              input.bufferMinutes,
              GRID_SLOT_MINUTES,
              input.bufferBeforeMinutes ?? 0,
            ).length *
              GRID_SLOT_MINUTES *
              MINUTE_MS,
        ).toISOString(),
      });
    }
  }

  return slots.sort((a, b) => a.startAt.localeCompare(b.startAt));
}

/** ¿`startAtIso` es un inicio reservable según el cálculo del servidor? */
export function isBookableStart(
  startAtIso: string,
  slots: SlotCandidate[],
): boolean {
  const target = new Date(startAtIso).getTime();
  if (Number.isNaN(target)) return false;
  return slots.some((s) => new Date(s.startAt).getTime() === target);
}

/* ------------------------------------------------------------------ */
/* Capa DB (D1) — columnas según migrations/0001_init.sql (agente 2)    */
/* ------------------------------------------------------------------ */

/**
 * - business_hours(clinic_id, doctor_id NULL, day_of_week 0-6, open_time,
 *   close_time, is_active): filas con doctor_id = horario propio del
 *   doctor (sustituye al de la clínica ese día); sin filas propias manda
 *   el horario de clínica (doctor_id IS NULL).
 * - blocked_slots(clinic_id NULL, doctor_id NULL, starts_at, ends_at):
 *   NULL en doctor bloquea a toda la clínica; NULL en clínica, al tenant.
 * - appointment_slots(doctor_id, slot_start, slot_end)
 *   UNIQUE(doctor_id, slot_start): candado atómico anti-sobreposición.
 * - external_busy_slots(doctor_id, starts_at, ends_at): espejo opcional
 *   de Google Calendar; si la tabla no existe se tolera su ausencia.
 */

export interface BusinessHourRow {
  clinic_id: string;
  doctor_id: string | null;
  day_of_week: number;
  open_time: string;
  close_time: string;
}

/** Ventanas aplicables a un doctor en un día de semana. */
export function windowsForDoctor(
  rows: BusinessHourRow[],
  clinicId: string,
  doctorId: string,
  weekday: number,
): BusinessWindow[] {
  const dayRows = rows.filter(
    (r) => r.clinic_id === clinicId && Number(r.day_of_week) === weekday,
  );
  const own = dayRows.filter((r) => r.doctor_id === doctorId);
  const chosen = own.length > 0 ? own : dayRows.filter((r) => r.doctor_id == null);
  return chosen.map((r) => ({ startTime: r.open_time, endTime: r.close_time }));
}

interface IntervalRow {
  starts_at: string;
  ends_at: string;
}

/**
 * Intervalos de bloqueos/externos, fail-closed igual que
 * external_busy_slots: una fila corrupta (fechas no parseables o
 * fin <= inicio) NO se ignora en silencio —eso abriría el lugar
 * sobre un bloqueo real—; bloquea el día completo hasta repararla.
 * Las consultas traen también filas con inicio o fin dentro del
 * día aunque el otro extremo corrupto quede fuera; solo una fila
 * no-ISO ('basura') no se puede atribuir a un día por comparación
 * de strings y queda fuera (límite conocido: los escritores
 * guardan ISO UTC y el UNIQUE de celdas sigue frenando la carrera).
 */
function toIntervalsFailClosed(rows: IntervalRow[], day: Interval): Interval[] {
  return rows.map((r) => {
    const startMs = new Date(r.starts_at).getTime();
    const endMs = new Date(r.ends_at).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      return { ...day };
    }
    return { startMs, endMs };
  });
}

export interface DoctorAvailability {
  doctorId: string;
  clinicId: string;
  slots: SlotCandidate[];
}

export interface AvailabilityQuery {
  tenantId: string;
  clinicId: string;
  /** Si se omite, se calcula para todos los doctores activos de la clínica. */
  doctorId?: string;
  date: string; // YYYY-MM-DD local
  durationMinutes: number;
  bufferMinutes: number; // buffer_after_minutes
  bufferBeforeMinutes?: number;
  config?: Partial<BookingConfig>;
  timeZone?: string;
  now?: Date;
  /** Al reagendar: ignorar los slots de esta cita (los suyos actuales). */
  excludeAppointmentId?: string;
  /**
   * Env para la frescura Google (señales demo: en demo/contradicción
   * el espejo no bloquea). Sin env se evalúa solo contra D1
   * (producción sin espejo conectado no bloquea igual). El DB que
   * manda es siempre el primer argumento.
   */
  env?: IntegrationEnv;
}

/**
 * Disponibilidad real desde D1 para una fecha: business_hours +
 * blocked_slots + appointment_slots + external_busy_slots (si existe).
 */
export async function getAvailability(
  db: D1Database,
  query: AvailabilityQuery,
): Promise<DoctorAvailability[]> {
  const timeZone = query.timeZone ?? DEFAULT_TIMEZONE;
  // Fecha inválida o timezone corrupta del tenant: cero lugares
  // (fail-closed) en vez de tronar la ruta pública con 500 o calcular
  // el día en una zona equivocada. La reserva revalida por aquí, así
  // que tampoco se puede reservar con la zona corrupta.
  if (!isValidDate(query.date)) return [];
  let dayStartUtc: string;
  let dayEndUtc: string;
  try {
    dayStartUtc = zonedTimeToUtc(query.date, '00:00', timeZone).toISOString();
    dayEndUtc = zonedTimeToUtc(addDays(query.date, 1), '00:00', timeZone).toISOString();
  } catch {
    return [];
  }
  const weekday = weekdayOf(query.date);

  const doctors = (
    query.doctorId
      ? await db
          .prepare(
            // Misma compatibilidad clínica que la rama sin doctorId y
            // que requireClinicDoctor al reservar: un doctor de otra
            // clínica no debe ofrecer horarios con el business_hours
            // de esta (la reserva luego rebotaría 422). clinic_id
            // NULL = atiende en cualquier clínica del tenant.
            `SELECT id, slot_minutes FROM doctors
              WHERE tenant_id = ? AND id = ? AND is_active = 1
                AND (clinic_id = ? OR clinic_id IS NULL)`,
          )
          .bind(query.tenantId, query.doctorId, query.clinicId)
          .all<{ id: string; slot_minutes: number }>()
      : await db
          .prepare(
            `SELECT id, slot_minutes FROM doctors
              WHERE tenant_id = ? AND is_active = 1
                AND (clinic_id = ? OR clinic_id IS NULL)
              ORDER BY sort_order, full_name`,
          )
          .bind(query.tenantId, query.clinicId)
          .all<{ id: string; slot_minutes: number }>()
  ).results;

  if (doctors.length === 0) return [];

  // Vacaciones de fin de año de Ginecología Integral Gto
  // (2026-12-24 a 2027-01-03, regreso 2027-01-04): cero lugares
  // aunque faltara la fila de blocked_slots en D1. Solo ese tenant;
  // la consulta del slug solo corre en fechas del cierre.
  if (isVacationClosureDate(query.date)) {
    const tenantRow = await db
      .prepare('SELECT slug FROM tenants WHERE id = ?')
      .bind(query.tenantId)
      .first<{ slug: string | null }>()
      .catch(() => null);
    if (isVacationClosureTenantSlug(tenantRow?.slug)) {
      return doctors.map((doctor) => ({
        doctorId: doctor.id,
        clinicId: query.clinicId,
        slots: [],
      }));
    }
  }

  // Frescura del espejo Google POR DOCTORA: solo bloquea a la doctora
  // conectada (o en error con tokens) cuyo busy está stale/nunca
  // sincronizado/ilegible; sin conexión o en demo no bloquea. Se
  // evalúa con el `now` de la consulta para que pruebas y
  // revalidación juzguen el mismo instante que los slots.
  const freshnessEnv: IntegrationEnv = { ...(query.env ?? {}), DB: db };
  const freshnessNowMs = (query.now ?? new Date()).getTime();
  const googleBlocks = await Promise.all(
    doctors.map(async (doctor) => {
      const freshness = await getGoogleBusyFreshness(
        freshnessEnv,
        query.tenantId,
        doctor.id,
        freshnessNowMs,
      );
      return freshness.blocksAvailability;
    }),
  );

  const [hoursRes, blockedRes, slotsRes] = await Promise.all([
    db
      .prepare(
        // Clínica activa y del tenant, igual que requireClinicDoctor
        // al crear: sin el EXISTS, una clínica desactivada (o
        // inexistente/de otro tenant con filas business_hours
        // contaminadas) ofrecía lugares que la reserva luego
        // rechazaba 404 clinic_not_found. El EXISTS va correlacionado
        // con la propia fila de business_hours (ya filtrada por
        // tenant_id + clinic_id), así que no agrega binds: sin
        // clínica activa no hay ventanas y no sale ningún lugar.
        // Esto también cierra reagendar (assertBookable pasa por
        // getAvailability): mover una cita dentro de una clínica
        // desactivada ya no se ofrece; cancelar sigue permitido.
        `SELECT clinic_id, doctor_id, day_of_week, open_time, close_time
           FROM business_hours
          WHERE tenant_id = ? AND clinic_id = ? AND day_of_week = ? AND is_active = 1
            AND EXISTS (
              SELECT 1 FROM clinics
               WHERE clinics.tenant_id = business_hours.tenant_id
                 AND clinics.id = business_hours.clinic_id
                 AND clinics.is_active = 1
            )`,
      )
      .bind(query.tenantId, query.clinicId, weekday)
      .all<BusinessHourRow>(),
    db
      .prepare(
        // Un bloqueo CON doctor bloquea a esa doctora en cualquier
        // clínica (igual que appointment_slots/external_busy, que
        // no filtran por clínica): si solo se trajera el de esta
        // clínica, su bloqueo capturado en otra sede abriría el
        // lugar aquí. El filtro por doctor va abajo; un bloqueo
        // sin doctor de otra clínica sí queda fuera.
        // Rango por empalme MÁS filas corruptas con inicio o fin
        // dentro del día (fin <= inicio): con solo el empalme, un
        // bloqueo 16:40 -> ayer no se traía y el lugar se abría
        // sobre él; ahora se trae y toIntervalsFailClosed bloquea
        // el día. (Una fila no-ISO tipo 'basura' no se puede
        // atribuir a ningún día por comparación de strings: límite
        // conocido, los escritores guardan ISO UTC.)
        // ?3/?4 reusan fin/inicio del día (parámetros ordenados D1).
        `SELECT doctor_id, starts_at, ends_at FROM blocked_slots
          WHERE tenant_id = ?
            AND (clinic_id = ? OR clinic_id IS NULL OR doctor_id IS NOT NULL)
            AND (
              (starts_at < ? AND ends_at > ?)
              OR (starts_at >= ?4 AND starts_at < ?3)
              OR (ends_at > ?4 AND ends_at <= ?3)
            )`,
      )
      .bind(query.tenantId, query.clinicId, dayEndUtc, dayStartUtc)
      .all<IntervalRow & { doctor_id: string | null }>(),
    db
      .prepare(
        // Igual que blocked_slots: también celdas con slot_start
        // dentro del día aunque slot_end corrupto quede antes
        // (slot_end <= día anterior), para que la celda real bloquee
        // en vez de abrir el lugar sobre una cita existente.
        // ?2/?3 reusan fin/inicio del día; los ? anónimos de
        // excludeAppointmentId siguen como parámetros 4 y 5.
        `SELECT doctor_id, slot_start AS starts_at, slot_end AS ends_at
           FROM appointment_slots
          WHERE tenant_id = ?
            AND (
              (slot_start < ? AND slot_end > ?)
              OR (slot_start >= ?3 AND slot_start < ?2)
            )
            AND (? IS NULL OR appointment_id != ?)`,
      )
      .bind(
        query.tenantId,
        dayEndUtc,
        dayStartUtc,
        query.excludeAppointmentId ?? null,
        query.excludeAppointmentId ?? null,
      )
      .all<IntervalRow & { doctor_id: string }>(),
  ]);

  // Espejo opcional de Google Calendar: SOLO se tolera que la tabla
  // aún no exista (sin migrar => disponibilidad local/demo). Cualquier
  // otro error de D1 se propaga (fail-closed): abrir horarios porque
  // la consulta de ocupados tronó permitiría reservar sobre la agenda
  // real de la doctora.
  let externalRows: (IntervalRow & { doctor_id: string })[] = [];
  try {
    const res = await db
      .prepare(
        // Empalme real con el día + filas corruptas con inicio o
        // fin dentro del día (fin <= inicio), igual que
        // blocked_slots: se traen y el mapeo fail-closed bloquea
        // el día de esa doctora en vez de abrir sobre su agenda.
        // ?2/?3 reusan fin/inicio del día (parámetros ordenados D1).
        `SELECT doctor_id, starts_at, ends_at FROM external_busy_slots
          WHERE tenant_id = ?
            AND (
              (starts_at < ? AND ends_at > ?)
              OR (starts_at >= ?3 AND starts_at < ?2)
              OR (ends_at > ?3 AND ends_at <= ?2)
            )`,
      )
      .bind(query.tenantId, dayEndUtc, dayStartUtc)
      .all<IntervalRow & { doctor_id: string }>();
    externalRows = res.results;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/no such table/i.test(message)) throw error;
    externalRows = [];
  }

  // Al reagendar, el espejo freeBusy incluye el evento espejo de la
  // PROPIA cita: sin restarlo, mover la cita a un horario que se
  // empalma con el actual se bloqueaba a sí misma aunque sus
  // appointment_slots ya se excluyen arriba. Reglas (fail-closed):
  // - Solo si la cita tiene google_event_id (el espejo sí se creó);
  //   sin él, un ocupado externo en su horario es de la doctora
  //   (bloqueo manual) y debe seguir bloqueando.
  // - Se RESTA el intervalo propio de cada ocupado del mismo doctor
  //   en vez de descartar la fila: freeBusy fusiona traslapes, así
  //   que espejo 16:40-17:20 + ocupado real 17:00-17:30 llega como
  //   16:40-17:30; al restar queda 17:20-17:30 y el candidato 17:20
  //   sigue bloqueado. Solo un ocupado ajeno totalmente dentro del
  //   intervalo propio quedaría escondido: freeBusy opaco no permite
  //   distinguirlo del espejo (limitación conocida).
  if (query.excludeAppointmentId && externalRows.length > 0) {
    const own = await db
      .prepare(
        `SELECT doctor_id, starts_at, ends_at, google_event_id FROM appointments
          WHERE tenant_id = ? AND id = ?`,
      )
      .bind(query.tenantId, query.excludeAppointmentId)
      .first<{
        doctor_id: string;
        starts_at: string;
        ends_at: string;
        google_event_id: string | null;
      }>()
      // Si la lectura falla no se resta nada: bloquea de más, nunca de menos.
      .catch(() => null);
    if (own?.google_event_id) {
      const ownStartMs = new Date(own.starts_at).getTime();
      const ownEndMs = new Date(own.ends_at).getTime();
      if (!Number.isNaN(ownStartMs) && !Number.isNaN(ownEndMs) && ownEndMs > ownStartMs) {
        externalRows = externalRows.flatMap((r) => {
          if (r.doctor_id !== own.doctor_id) return [r];
          const startMs = new Date(r.starts_at).getTime();
          const endMs = new Date(r.ends_at).getTime();
          // Corrupta (no parseable o fin <= inicio): se conserva tal
          // cual para que el mapeo fail-closed de abajo bloquee el
          // día. Sin esto, una fila corrupta totalmente dentro del
          // intervalo propio se restaba a cero piezas y desaparecía
          // en silencio al reagendar, abriendo el lugar.
          if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
            return [r];
          }
          const pieces: (IntervalRow & { doctor_id: string })[] = [];
          if (startMs < ownStartMs) {
            pieces.push({
              doctor_id: r.doctor_id,
              starts_at: r.starts_at,
              ends_at: new Date(Math.min(endMs, ownStartMs)).toISOString(),
            });
          }
          if (endMs > ownEndMs) {
            pieces.push({
              doctor_id: r.doctor_id,
              starts_at: new Date(Math.max(startMs, ownEndMs)).toISOString(),
              ends_at: r.ends_at,
            });
          }
          return pieces;
        });
      }
    }
  }

  const dayInterval: Interval = {
    startMs: new Date(dayStartUtc).getTime(),
    endMs: new Date(dayEndUtc).getTime(),
  };
  return doctors.map((doctor, doctorIndex) => {
    const busy: Interval[] = [
      // Bloqueos fail-closed: fila corrupta aplicable a esta
      // doctora (o a toda la clínica) bloquea el día, no se ignora.
      ...toIntervalsFailClosed(
        blockedRes.results.filter(
          (r) => r.doctor_id == null || r.doctor_id === doctor.id,
        ),
        dayInterval,
      ),
      // Celda atómica de 5: el busy de una celda es [slot_start,
      // slot_start+5) sin importar el slot_end guardado (filas viejas
      // u otros escritores pudieron guardar +15; eso bloquearía el
      // siguiente lugar, p. ej. 17:20 tras un chequeo 16:40-17:20).
      // Celda con slot_start corrupto: fail-closed, bloquea el día
      // de esa doctora en vez de abrir el lugar sobre una cita real.
      ...slotsRes.results
        .filter((r) => r.doctor_id === doctor.id)
        .map((r) => {
          const startMs = new Date(r.starts_at).getTime();
          return Number.isNaN(startMs)
            ? { ...dayInterval }
            : { startMs, endMs: startMs + GRID_SLOT_MINUTES * MINUTE_MS };
        }),
      // Ocupados externos (Google): intervalo real tal cual, sin
      // redondear a la rejilla ni reducirlo a su inicio. generateSlots
      // lo cruza por empalme semiabierto contra la ocupación completa
      // del candidato: 16:40-17:10 (30 min + 10 de separación) frena
      // el chequeo 16:40-17:20, pero el de 17:20 queda libre.
      // Fail-closed: una fila externa corrupta (fechas no parseables o
      // fin <= inicio) NO se ignora en silencio —eso abriría el lugar
      // sobre la agenda real—; bloquea el día completo de esa doctora
      // hasta que el sync la repare.
      ...externalRows
        .filter((r) => r.doctor_id === doctor.id)
        .map((r) => {
          const startMs = new Date(r.starts_at).getTime();
          const endMs = new Date(r.ends_at).getTime();
          if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
            return {
              startMs: new Date(dayStartUtc).getTime(),
              endMs: new Date(dayEndUtc).getTime(),
            };
          }
          return { startMs, endMs };
        }),
    ];
    return {
      doctorId: doctor.id,
      clinicId: query.clinicId,
      // Espejo conectado con busy stale: cero slots de esta doctora
      // hasta que el sync refresque (cron/manual); no se ofrece ni
      // se puede reservar sobre una agenda que no se ha podido leer.
      slots: googleBlocks[doctorIndex] ? [] : generateSlots({
        date: query.date,
        timeZone,
        windows: windowsForDoctor(hoursRes.results, query.clinicId, doctor.id, weekday),
        durationMinutes: query.durationMinutes,
        bufferMinutes: query.bufferMinutes,
        bufferBeforeMinutes: query.bufferBeforeMinutes,
        stepMinutes: candidateStepMinutes(
          doctor.slot_minutes,
          query.durationMinutes,
          query.bufferBeforeMinutes ?? 0,
          query.bufferMinutes,
        ),
        busy,
        config: query.config,
        now: query.now,
      }),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Banderas honestas de disponibilidad (auditoría pública)             */
/* ------------------------------------------------------------------ */

export interface AvailabilityHonestyFlags {
  /**
   * true cuando los horarios NO reflejan la agenda real del
   * consultorio porque el espejo de Google Calendar no está
   * conectado: la UI debe decir "disponibilidad de ejemplo (demo)".
   */
  availabilityDemo: boolean;
  /** true solo si el tenant tiene el espejo de Google conectado. */
  googleMirrorConnected: boolean;
}

/** Derivación pura: sin espejo conectado, la disponibilidad es demo. */
export function availabilityHonestyFlags(
  googleMirrorConnected: boolean,
): AvailabilityHonestyFlags {
  return {
    availabilityDemo: !googleMirrorConnected,
    googleMirrorConnected,
  };
}

/**
 * Estado del espejo de Google del tenant, sin filtrar secretos: solo
 * se lee `status` y un booleano de existencia de tokens cifrados
 * (jamás el valor de encrypted_tokens ni config_json).
 *
 * Fuente de verdad: google_calendar_connections (migración 0002) —
 * conectado = alguna fila del tenant con status='connected' Y tokens
 * cifrados presentes (misma regla que mirrorIntegrationStatus en
 * integrations/google-calendar.ts). Si esa tabla aún no existe o el
 * tenant no tiene filas ahí, se cae al espejo de estado en
 * integrations (provider='google_calendar'); cualquier error o
 * ausencia = desconectado (demo), nunca se finge conectado.
 * Tenant-scoped siempre: tenant_id = ? en ambas consultas.
 */
export async function getAvailabilityHonestyFlags(
  db: D1Database,
  tenantId: string,
): Promise<AvailabilityHonestyFlags> {
  try {
    const connections = await db
      .prepare(
        `SELECT status,
                (encrypted_tokens IS NOT NULL AND encrypted_tokens <> '') AS has_tokens
           FROM google_calendar_connections
          WHERE tenant_id = ?`,
      )
      .bind(tenantId)
      .all<{ status: string; has_tokens: number }>();
    if (connections.results.length > 0) {
      return availabilityHonestyFlags(
        connections.results.some(
          (row) => row.status === 'connected' && Number(row.has_tokens) === 1,
        ),
      );
    }
  } catch {
    // Tabla sin migrar: se intenta el espejo en integrations.
  }
  try {
    const integration = await db
      .prepare(
        `SELECT status FROM integrations
          WHERE tenant_id = ? AND provider = 'google_calendar'`,
      )
      .bind(tenantId)
      .first<{ status: string }>();
    return availabilityHonestyFlags(integration?.status === 'connected');
  } catch {
    return availabilityHonestyFlags(false);
  }
}
