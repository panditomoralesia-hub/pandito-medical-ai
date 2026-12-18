/**
 * Contratos de Inés 2.0 Cognitive Engine.
 *
 * Frontera dura: DeepSeek interpreta significado y devuelve este marco;
 * nunca decide disponibilidad, precio, consentimiento válido ni ejecuta.
 * XState decide, servicios de dominio ejecutan, redacción separada y un
 * revisor contextual valida antes de enviar.
 */
import { z } from 'zod';

export const CognitiveIntentSchema = z.enum([
  'greeting', 'small_talk', 'service_info', 'price_info', 'location_info',
  'schedule_info', 'preparation_info', 'privacy_info', 'book', 'provide_data',
  'choose_slot', 'confirm', 'reject', 'defer', 'cancel', 'reschedule',
  'keep_appointment', 'results', 'clinical', 'emergency', 'human_request',
  'complaint', 'arrival', 'thanks', 'goodbye', 'confusion', 'other',
]);
export type CognitiveIntent = z.infer<typeof CognitiveIntentSchema>;

export const ConsentScopeSchema = z.enum([
  'none', 'book', 'cancel', 'reschedule', 'privacy', 'slot_choice',
]);
export type ConsentScope = z.infer<typeof ConsentScopeSchema>;

export const SemanticFrameSchema = z.object({
  version: z.literal(1),
  primaryIntent: CognitiveIntentSchema,
  secondaryIntents: z.array(CognitiveIntentSchema).max(4).default([]),
  speechAct: z.enum([
    'question', 'request', 'statement', 'acceptance', 'refusal',
    'postponement', 'correction', 'complaint', 'greeting', 'closing',
  ]),
  polarity: z.enum(['affirmative', 'negative', 'mixed', 'unclear']),
  /** Qué autoriza de verdad este turno; "sí" sin objeto no autoriza mutar. */
  consent: z.object({
    scope: ConsentScopeSchema,
    strength: z.enum(['none', 'weak', 'explicit', 'unequivocal']),
    target: z.string().max(160).nullable().default(null),
  }),
  emotion: z.object({
    label: z.enum([
      'neutral', 'warm', 'confused', 'frustrated', 'angry', 'anxious',
      'sad', 'urgent', 'relieved',
    ]),
    intensity: z.number().min(0).max(1),
    repeatedFrustration: z.boolean().default(false),
  }),
  ambiguity: z.object({
    level: z.enum(['none', 'low', 'high']),
    reasons: z.array(z.string().max(120)).max(5).default([]),
    needsClarification: z.boolean(),
  }),
  changeOfMind: z.boolean().default(false),
  refersToPreviousOffer: z.boolean().default(false),
  entities: z.object({
    serviceQuery: z.string().max(160).nullable().default(null),
    dateText: z.string().max(80).nullable().default(null),
    timeText: z.string().max(40).nullable().default(null),
    /** Referencia semántica: first/last/exact_time/date_time/unknown. */
    slotReference: z.enum([
      'none', 'first', 'last', 'ordinal', 'exact_time', 'date_time', 'unknown',
    ]).default('none'),
    slotOrdinal: z.number().int().min(1).max(24).nullable().default(null),
    appointmentCode: z.string().max(32).nullable().default(null),
    dataFieldsPresent: z.array(z.enum([
      'name', 'phone', 'email', 'coverage', 'visit_type',
    ])).max(5).default([]),
  }),
  /** Resumen administrativo breve, sin diagnóstico ni datos de contacto. */
  meaningSummary: z.string().min(1).max(320),
  confidence: z.number().min(0).max(1),
}).strict();
export type SemanticFrame = z.infer<typeof SemanticFrameSchema>;

export const CognitiveActionSchema = z.enum([
  'answer_from_catalog', 'answer_admin', 'ask_service', 'ask_date',
  'offer_slots', 'ask_name', 'ask_phone', 'ask_email', 'ask_coverage',
  'ask_visit_type', 'ask_final_confirmation', 'execute_booking',
  'ask_cancel_target', 'ask_cancel_confirmation', 'execute_cancel',
  'ask_reschedule_target', 'ask_reschedule_slot',
  'ask_reschedule_confirmation', 'execute_reschedule',
  'close_deferred', 'close_rejected', 'clarify', 'explain_differently',
  'queue_human', 'transfer_human', 'emergency_911', 'keep_appointment',
  'acknowledge_arrival', 'close_politely', 'fallback_legacy',
]);
export type CognitiveAction = z.infer<typeof CognitiveActionSchema>;

export const CognitiveStateSchema = z.enum([
  'idle', 'informing', 'collecting', 'choosing_slot',
  'awaiting_confirmation', 'ready_to_execute', 'deferred', 'rejected',
  'confused', 'human_queue', 'closed', 'blocked',
]);
export type CognitiveStateName = z.infer<typeof CognitiveStateSchema>;

export const ExecutionKindSchema = z.enum([
  'none', 'read_catalog', 'read_availability', 'book', 'cancel',
  'reschedule', 'queue_human', 'transfer_human',
]);
export type ExecutionKind = z.infer<typeof ExecutionKindSchema>;

export const CognitiveDecisionSchema = z.object({
  version: z.literal(1),
  state: CognitiveStateSchema,
  action: CognitiveActionSchema,
  execution: z.object({
    kind: ExecutionKindSchema,
    /** Solo true con consentimiento inequívoco + hechos verificados. */
    authorized: z.boolean(),
    target: z.string().max(200).nullable().default(null),
  }),
  replyPlan: z.object({
    goal: z.string().min(1).max(240),
    tone: z.enum(['warm', 'brief', 'apologetic', 'reassuring', 'firm_safe']),
    askField: z.enum([
      'none', 'service', 'date', 'slot', 'name', 'phone', 'email',
      'coverage', 'visit_type', 'confirmation', 'cancel_target',
      'reschedule_target', 'clarification',
    ]),
    explanationVariant: z.number().int().min(0).max(9),
    mustNotInsist: z.boolean(),
  }),
  reasonCodes: z.array(z.string().max(100)).max(12),
}).strict();
export type CognitiveDecision = z.infer<typeof CognitiveDecisionSchema>;

export interface CognitiveFacts {
  serviceId?: string;
  serviceName?: string;
  slotStartAt?: string;
  slotLabel?: string;
  availabilityVerifiedAt?: string;
  namePresent: boolean;
  phonePresent: boolean;
  emailPresent: boolean;
  coverage?: 'red_medica' | 'particular';
  visitType?: 'primera_vez' | 'recurrente';
  privacyConfirmedForSlot?: string;
  appointmentCode?: string;
}

export interface OfferedSlotRef {
  startAt: string;
  label: string;
  serviceId: string;
  clinicId?: string;
  doctorId?: string;
}

export interface SemanticReplyFingerprint {
  action: CognitiveAction;
  goalKey: string;
  askField: CognitiveDecision['replyPlan']['askField'];
  targetKey: string;
  topicKey: string;
  salientTokens: string[];
  at: string;
}

export interface CognitiveMemory {
  version: 1;
  state: CognitiveStateName;
  facts: CognitiveFacts;
  offeredSlots: OfferedSlotRef[];
  pendingAction: CognitiveAction | null;
  frustrationCount: number;
  confusionCount: number;
  explanationVariant: number;
  lastIntent: CognitiveIntent | null;
  lastMeaningSummary: string | null;
  recentReplies: SemanticReplyFingerprint[];
  updatedAt: string | null;
}

export function emptyCognitiveMemory(): CognitiveMemory {
  return {
    version: 1,
    state: 'idle',
    facts: { namePresent: false, phonePresent: false, emailPresent: false },
    offeredSlots: [],
    pendingAction: null,
    frustrationCount: 0,
    confusionCount: 0,
    explanationVariant: 0,
    lastIntent: null,
    lastMeaningSummary: null,
    recentReplies: [],
    updatedAt: null,
  };
}

export function parseSemanticFrame(value: unknown): SemanticFrame | null {
  const parsed = SemanticFrameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseCognitiveDecision(value: unknown): CognitiveDecision | null {
  const parsed = CognitiveDecisionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
