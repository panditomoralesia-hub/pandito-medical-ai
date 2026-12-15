/**
 * Guarda de agenda para crear/reagendar desde el panel admin.
 *
 * La ruta pública y la secretaria ya son fail-closed: getAvailability
 * no ofrece lugares fuera de business_hours ni con el busy de Google
 * stale (>30 min). El panel admin, en cambio, solo revisaba bloqueos
 * locales y traslapes: podía agendar un domingo a las 03:00 o sobre un
 * ocupado de Google que el sync aún no traía. Esta guarda aplica las
 * mismas dos reglas al panel, sin imponerle la anticipación mínima ni
 * el horizonte de la reserva pública (el consultorio sí puede agendar
 * para dentro de 10 minutos):
 *
 * - Frescura Google (getGoogleBusyFreshness): si la doctora tiene
 *   espejo conectado (o en error con tokens) y el busy nunca
 *   sincronizó, es inválido o tiene >30 min, se rechaza 409
 *   `google_busy_stale`. Sin conexión o en demo no bloquea, igual que
 *   en disponibilidad. NO hay override: con la agenda externa sin leer
 *   no se sabe si el lugar está libre; primero se sincroniza.
 * - business_hours: el intervalo completo [inicio, fin) debe caber en
 *   una ventana activa del día local (tenant timezone), con la misma
 *   semántica de windowsForDoctor (filas propias de la doctora
 *   sustituyen a las de la clínica ese día). Fuera de horario = 422
 *   `outside_business_hours`, salvo override explícito
 *   `allowOutsideBusinessHours` de un clinic_admin/superadmin (cita
 *   extraordinaria consciente; la ruta audita su uso). El override
 *   nunca salta frescura, bloqueos ni traslapes.
 * - Sin filas business_hours activas para clínica/doctora (tenant sin
 *   horarios configurados) no se inventa un horario: la regla de
 *   horas no aplica, igual que sin espejo Google no aplica frescura.
 *   Con filas en otros días pero ninguna el día candidato (domingo),
 *   sí rechaza: ese día está cerrado.
 * - Timezone corrupta o intervalo inválido: fail-closed 409
 *   `schedule_unverifiable` (no se agenda a ciegas en otra zona).
 *
 * No aplica a registros históricos (walk-in completed pasado) ni a
 * cancelar/cerrar: eso lo decide la ruta, que solo llama aquí cuando
 * la cita queda activa en un horario nuevo o movido.
 */
import { getGoogleBusyFreshness } from '../integrations/google-calendar';
import type { IntegrationEnv } from '../integrations/types';
import {
  DEFAULT_TIMEZONE,
  localDateOf,
  weekdayOf,
  windowsForDoctor,
  zonedTimeToUtc,
  type BusinessHourRow,
} from './availability';

export interface AdminScheduleGuardInput {
  tenantId: string;
  clinicId: string | null;
  doctorId: string;
  startMs: number;
  endMs: number;
  /** Override consciente de fuera de horario (solo roles admin). */
  allowOutsideBusinessHours?: boolean;
  nowMs?: number;
}

export interface AdminScheduleGuardError {
  status: 409 | 422;
  error: string;
  code: 'google_busy_stale' | 'outside_business_hours' | 'schedule_unverifiable';
}

/**
 * Devuelve el error a responder, o null si el horario puede agendarse.
 * Errores de lectura D1 (salvo tabla business_hours sin migrar) se
 * propagan: la ruta responde 500 saneado sin crear/mover la cita,
 * nunca abre el horario porque la lectura falló.
 */
export async function checkAdminSchedule(
  env: IntegrationEnv,
  input: AdminScheduleGuardInput,
): Promise<AdminScheduleGuardError | null> {
  const { tenantId, clinicId, doctorId, startMs, endMs } = input;
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return {
      status: 409,
      error: 'No se pudo verificar ese horario. Recarga la agenda e inténtalo de nuevo.',
      code: 'schedule_unverifiable',
    };
  }

  // 1) Frescura del espejo Google de ESTA doctora (fail-closed >30 min).
  const freshness = await getGoogleBusyFreshness(
    env,
    tenantId,
    doctorId,
    input.nowMs ?? Date.now(),
  );
  if (freshness.blocksAvailability) {
    return {
      status: 409,
      error:
        'La agenda de Google de la doctora no se ha sincronizado en los últimos 30 minutos. ' +
        'Sincronízala antes de agendar para no empalmar con una cita que aún no se ve aquí.',
      code: 'google_busy_stale',
    };
  }

  // 2) Horario de atención. Sin clínica no hay business_hours que
  //    consultar (filas por clínica); la frescura de arriba ya aplicó.
  if (!clinicId || input.allowOutsideBusinessHours) return null;

  const tenantRow = await env.DB.prepare(
    'SELECT timezone FROM tenants WHERE id = ?',
  )
    .bind(tenantId)
    .first<{ timezone: string | null }>()
    .catch(() => null);
  const timeZone =
    (typeof tenantRow?.timezone === 'string' && tenantRow.timezone.trim()) ||
    env.TIMEZONE ||
    DEFAULT_TIMEZONE;

  let date: string;
  try {
    date = localDateOf(new Date(startMs), timeZone);
  } catch {
    return {
      status: 409,
      error: 'No se pudo verificar el horario del consultorio. Revisa la zona horaria configurada.',
      code: 'schedule_unverifiable',
    };
  }
  const weekday = weekdayOf(date);

  let rows: BusinessHourRow[];
  try {
    const res = await env.DB.prepare(
      `SELECT clinic_id, doctor_id, day_of_week, open_time, close_time
         FROM business_hours
        WHERE tenant_id = ? AND clinic_id = ? AND is_active = 1
          AND (doctor_id IS NULL OR doctor_id = ?)`,
    )
      .bind(tenantId, clinicId, doctorId)
      .all<BusinessHourRow>();
    rows = res.results ?? [];
  } catch (err) {
    // Tabla sin migrar = tenant sin horarios configurados (no aplica);
    // cualquier otro error propaga (fail-closed en la ruta).
    if (err instanceof Error && /no such table/i.test(err.message)) return null;
    throw err;
  }
  // Sin horarios configurados no se inventa una ventana.
  if (rows.length === 0) return null;

  const windows = windowsForDoctor(rows, clinicId, doctorId, weekday);
  const fits = windows.some((window) => {
    try {
      const openMs = zonedTimeToUtc(date, window.startTime, timeZone).getTime();
      const closeMs = zonedTimeToUtc(date, window.endTime, timeZone).getTime();
      return (
        Number.isFinite(openMs) &&
        Number.isFinite(closeMs) &&
        closeMs > openMs &&
        startMs >= openMs &&
        endMs <= closeMs
      );
    } catch {
      // Ventana corrupta (hora ilegible): no habilita el lugar.
      return false;
    }
  });
  if (fits) return null;
  return {
    status: 422,
    error:
      'Ese horario está fuera del horario de atención configurado. ' +
      'Elige un lugar dentro de horario o confirma la cita extraordinaria fuera de horario.',
    code: 'outside_business_hours',
  };
}
