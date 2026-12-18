/**
 * Intérprete semántico DeepSeek de Inés 2.0.
 * Solo interpreta: devuelve SemanticFrame validado por Zod o null.
 * Nunca ejecuta, nunca promete disponibilidad/precio, nunca diagnostica.
 */
import {
  parseSemanticFrame, type CognitiveMemory, type SemanticFrame,
} from '../../shared/cognitive/schema';
import type { IntegrationEnv } from '../integrations/types';

export interface InterpreterInput {
  text: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  memory: CognitiveMemory;
  todayLabel: string;
}

export type SemanticInterpreter = (
  input: InterpreterInput,
) => Promise<SemanticFrame | null>;

/** Minimización: contacto/folios largos no viajan al intérprete. */
export function sanitizeForInterpreter(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[correo]')
    .replace(/(?:\+?52[\s-]?)?(?:\d[\s-]?){10}\b/g, '[telefono]')
    .slice(0, 2000);
}

export function interpreterSystemPrompt(todayLabel: string): string {
  return [
    'Eres el intérprete semántico de una secretaria de consultorio en México.',
    `Hoy es ${todayLabel}. Interpreta significado, contexto, intención, negación, emoción, ambigüedad y cambio de opinión.`,
    'Devuelve SOLO un objeto JSON válido con el esquema indicado. Sin markdown.',
    'Reglas: un "sí" solo autoriza si su objeto es inequívoco en contexto; "sí, pero no", "ya no", "mejor no" y frustración son rechazo, no autorización.',
    '"Checo y le aviso", "déjeme pensarlo" es posponer, no elegir horario. Confusión pide explicar distinto.',
    'No inventes servicio, precio, disponibilidad ni diagnóstico. No extraigas nombre/teléfono/correo: solo marca qué campos vienen presentes.',
    'meaningSummary: resumen administrativo breve sin datos de contacto ni síntomas detallados.',
    'Esquema: {"version":1,"primaryIntent":"greeting|small_talk|service_info|price_info|location_info|schedule_info|preparation_info|privacy_info|book|provide_data|choose_slot|confirm|reject|defer|cancel|reschedule|keep_appointment|results|clinical|emergency|human_request|complaint|arrival|thanks|goodbye|confusion|other","secondaryIntents":[],"speechAct":"question|request|statement|acceptance|refusal|postponement|correction|complaint|greeting|closing","polarity":"affirmative|negative|mixed|unclear","consent":{"scope":"none|book|cancel|reschedule|privacy|slot_choice","strength":"none|weak|explicit|unequivocal","target":null},"emotion":{"label":"neutral|warm|confused|frustrated|angry|anxious|sad|urgent|relieved","intensity":0,"repeatedFrustration":false},"ambiguity":{"level":"none|low|high","reasons":[],"needsClarification":false},"changeOfMind":false,"refersToPreviousOffer":false,"entities":{"serviceQuery":null,"dateText":null,"timeText":null,"slotReference":"none","slotOrdinal":null,"appointmentCode":null,"dataFieldsPresent":[]},"meaningSummary":"...","confidence":0}',
  ].join('\n');
}

function memoryContext(memory: CognitiveMemory): string {
  const f = memory.facts;
  return JSON.stringify({
    state: memory.state,
    pendingAction: memory.pendingAction,
    lastIntent: memory.lastIntent,
    lastMeaningSummary: memory.lastMeaningSummary,
    frustrationCount: memory.frustrationCount,
    confusionCount: memory.confusionCount,
    factsPresent: {
      service: f.serviceName ?? null,
      slot: f.slotLabel ?? null,
      name: f.namePresent, phone: f.phonePresent, email: f.emailPresent,
      coverage: f.coverage ?? null, visitType: f.visitType ?? null,
    },
    offeredSlots: memory.offeredSlots.map((s) => s.label),
  });
}

export function createDeepSeekInterpreter(
  env: IntegrationEnv,
  opts: {
    fetchFn?: typeof fetch;
    reserveCall?: () => Promise<boolean>;
    onModelCall?: (info: { ok: boolean; status?: number; ms: number }) => void;
  } = {},
): SemanticInterpreter {
  const fetchFn = opts.fetchFn ?? fetch;
  return async (input) => {
    const key = (env.DEEPSEEK_API_KEY || '').trim();
    if (!key) return null;
    if (opts.reserveCall && !(await opts.reserveCall())) return null;
    const model = (env.DEEPSEEK_MODEL || '').trim() || 'deepseek-flash';
    const started = Date.now();
    try {
      const res = await fetchFn('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: interpreterSystemPrompt(input.todayLabel) },
            { role: 'system', content: `Memoria estructurada: ${memoryContext(input.memory)}` },
            ...input.history.slice(-12).map((h) => ({
              role: h.role, content: sanitizeForInterpreter(h.content),
            })),
            { role: 'user', content: sanitizeForInterpreter(input.text) },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.1,
          max_tokens: 700,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      opts.onModelCall?.({ ok: res.ok, status: res.status, ms: Date.now() - started });
      if (!res.ok) return null;
      const data = await res.json() as {
        choices?: { message?: { content?: string } }[];
      };
      const content = data.choices?.[0]?.message?.content ?? '';
      return parseSemanticFrame(JSON.parse(content));
    } catch {
      opts.onModelCall?.({ ok: false, ms: Date.now() - started });
      return null;
    }
  };
}
