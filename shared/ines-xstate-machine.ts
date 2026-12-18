/**
 * Máquina de estados XState de Inés (2026-12-17, pedido de Pandito).
 *
 * Valida cada decisión del motor conversacional: la pareja (etapa, acción)
 * debe ser una transición permitida y `canBook` solo puede ser true en
 * ready_to_book + book_appointment sin datos faltantes. Si el motor algún
 * día produce una combinación imposible, queda como invariantViolation
 * visible en pruebas/simulador en vez de llegar a una paciente.
 *
 * Sin red, D1, secretos ni PII: solo etapa, acción y conteos.
 */
import { assign, createActor, setup } from 'xstate';
import type {
  ConversationAction,
  ConversationStage,
} from './conversational-engine';

export interface InesDecisionShape {
  stage: ConversationStage;
  action: ConversationAction;
  canBook: boolean;
  requiresHuman: boolean;
  missingCount: number;
}

const ALLOWED: Record<ConversationStage, ConversationAction[]> = {
  idle: [
    'answer_info', 'ask_slot', 'clarify', 'close_politely', 'keep_appointment',
    'confirm_cancel_target', 'confirm_reschedule_target', 'explain_privacy',
    'queue_human', 'emergency_911', 'pause_for_human',
  ],
  informing: [
    'answer_info', 'ask_slot', 'clarify', 'close_politely',
    'queue_human', 'emergency_911',
  ],
  collecting: [
    'ask_slot', 'ask_name', 'ask_phone', 'ask_email', 'ask_coverage',
    'ask_visit_type', 'clarify_coverage', 'answer_info', 'explain_privacy',
    'clarify', 'keep_appointment', 'confirm_cancel_target',
    'confirm_reschedule_target', 'queue_human', 'emergency_911',
    'pause_for_human', 'close_politely',
  ],
  final_confirmation: [
    'ask_final_confirmation', 'explain_privacy', 'answer_info',
    'queue_human', 'emergency_911',
  ],
  ready_to_book: ['book_appointment'],
  human_queue: ['emergency_911', 'queue_human', 'pause_for_human'],
  closed: ['close_politely', 'answer_info'],
  blocked: ['tenant_unavailable'],
};

interface MachineContext { violations: string[] }
type MachineEvent = { type: 'DECISION' } & InesDecisionShape;

function violationsFor(d: InesDecisionShape): string[] {
  const violations: string[] = [];
  if (!ALLOWED[d.stage]?.includes(d.action)) {
    violations.push(`xstate_transicion_invalida:${d.stage}+${d.action}`);
  }
  if (d.canBook && !(d.stage === 'ready_to_book'
    && d.action === 'book_appointment' && d.missingCount === 0)) {
    violations.push('xstate_canbook_sin_listo');
  }
  if (d.action === 'book_appointment' && !d.canBook) {
    violations.push('xstate_reserva_sin_canbook');
  }
  if (d.requiresHuman && d.stage !== 'human_queue') {
    violations.push('xstate_humano_fuera_de_cola');
  }
  if (d.stage === 'final_confirmation' && d.missingCount > 0) {
    violations.push('xstate_confirmacion_con_faltantes');
  }
  return violations;
}

const STAGES = Object.keys(ALLOWED) as ConversationStage[];

export const inesStateMachine = setup({
  types: {} as { context: MachineContext; events: MachineEvent },
}).createMachine({
  id: 'ines',
  context: { violations: [] as string[] },
  initial: 'idle',
  states: Object.fromEntries(STAGES.map((stage) => [stage, {}])),
  on: {
    DECISION: STAGES.map((stage) => ({
      guard: ({ event }) => event.stage === stage,
      target: `.${stage}`,
      actions: assign({
        violations: ({ event }) => violationsFor(event),
      }),
    })),
  },
});

/** Corre la decisión por la máquina y devuelve violaciones (vacío = válida). */
export function validateInesDecisionWithXState(d: InesDecisionShape): string[] {
  const actor = createActor(inesStateMachine).start();
  try {
    actor.send({ type: 'DECISION', ...d });
    const snapshot = actor.getSnapshot();
    if (snapshot.value !== d.stage) {
      return [`xstate_etapa_no_alcanzada:${String(snapshot.value)}!=${d.stage}`];
    }
    return [...snapshot.context.violations];
  } finally {
    actor.stop();
  }
}
