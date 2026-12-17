// CRM — embudo de pacientes derivado (sin inventar estados).
// Etapa por caso (conversación): se deriva de la cita relevante,
// intake durable, lista de espera y actividad. Lo manual (etiquetas,
// seguimiento, etapa forzada) vive en crm_cases (migración 0008).
export const CRM_STAGES = [
  'nuevo', 'interesado', 'agendando', 'agendada',
  'confirmada', 'atendida', 'cancelada', 'no_asistio',
] as const;
export type CrmStage = (typeof CRM_STAGES)[number];

export interface CrmSignals {
  /** Estado de la cita relevante (futura activa o última pasada). */
  appointmentStatus?: string | null;
  /** Hay cita futura activa. */
  hasFutureAppointment?: boolean;
  intakePhase?: string | null;
  intakeHasSlot?: boolean;
  intakeHasData?: boolean;
  waitlistWaiting?: boolean;
  inboundCount?: number;
  hasPatient?: boolean;
  stageOverride?: string | null;
}

export function deriveCrmStage(s: CrmSignals): CrmStage {
  if (s.stageOverride && (CRM_STAGES as readonly string[]).includes(s.stageOverride)) {
    return s.stageOverride as CrmStage;
  }
  const st = s.appointmentStatus ?? null;
  if (s.hasFutureAppointment) {
    if (st === 'confirmed' || st === 'waiting' || st === 'in_consultation') return 'confirmada';
    return 'agendada'; // pending/reserved futuro
  }
  if (st === 'completed') return 'atendida';
  if (st === 'no_show') return 'no_asistio';
  if (st === 'cancelled') return 'cancelada';
  if (s.intakePhase === 'awaiting_confirmation' || s.intakeHasSlot || s.intakeHasData) return 'agendando';
  if (s.waitlistWaiting) return 'interesado';
  if ((s.inboundCount ?? 0) >= 2 || s.hasPatient) return 'interesado';
  return 'nuevo';
}

export interface CrmMetrics {
  total: number;
  byStage: Record<CrmStage, number>;
  /** Casos que llegaron a cita (agendada/confirmada/atendida/no_asistio). */
  booked: number;
  /** booked/total en % con 1 decimal; null sin casos (no inventar). */
  conversionPct: number | null;
  followUpsDue: number;
}

export function crmMetrics(
  cases: { stage: CrmStage; followUpAt?: string | null }[],
  nowIso: string,
): CrmMetrics {
  const byStage = Object.fromEntries(CRM_STAGES.map((s) => [s, 0])) as Record<CrmStage, number>;
  let followUpsDue = 0;
  for (const c of cases) {
    byStage[c.stage] += 1;
    if (c.followUpAt && c.followUpAt <= nowIso) followUpsDue += 1;
  }
  const booked = byStage.agendada + byStage.confirmada + byStage.atendida + byStage.no_asistio;
  return {
    total: cases.length,
    byStage,
    booked,
    conversionPct: cases.length ? Math.round((booked / cases.length) * 1000) / 10 : null,
    followUpsDue,
  };
}

/** Etiquetas manuales: máx 10, 32 chars, sin duplicados (case-insensitive). */
export function cleanTags(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().replace(/\s+/g, ' ').slice(0, 32);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
    if (out.length >= 10) break;
  }
  return out;
}
