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
    // Sin atajos por palabra suelta: el significado manda, no la forma.
    'No clasifiques por palabra clave ni coincidencia literal: una misma palabra («sí», «va», «no», «ahorita») cambia de significado según pendingAction, offeredSlots, el historial y a qué objeto se refiere. Interpreta la frase completa.',
    'Negación compuesta: ubica el alcance de cada «no». Negar un horario, un dato o cancelar NO es negar todo: «sí quiero, pero no el viernes» acepta agendar y rechaza ese día (polarity mixed, sin consentimiento de reserva). «No la cancele, mejor déjela así» es keep_appointment (corrección a favor de conservar, consent none), no cancel ni reject. «No es que no quiera, nomás hoy no puedo» es posponer, no rechazo. Si el cierre duda o niega («sí, pero no», «mejor no»), esa negación final anula cualquier autorización previa del mismo mensaje.',
    'Slang mexicano, siempre en contexto: «órale», «va», «sale», «ándale», «va que va», «me late», «me queda de lujo», «así mero» suenan a aceptación solo si el objeto pendiente es único y claro; sin objeto claro son ambiguos y jamás consentimiento unequivocal. «Nel», «ahorita no» niegan o posponen según lo que siga. «Ahorita» y «al ratito» son tiempo ambiguo en México (ya o más tarde): si no se resuelve por contexto, ambiguity alta y sin autorizar. «¿Cuánto sale?» pregunta precio; «nomás pregunto» niega agendar aunque mencione día u horario. «No manches, está carísimo» es queja/frustración, no autorización ni elección.',
    'Multi-intent: primaryIntent es la intención principal que debe atenderse primero (la acción que manda: cancelar/mover/conservar, humano, clínica o agendar si lo pide expreso); las demás van en secondaryIntents en orden, máximo 4, sin repetir la primaria ni perder ninguna. Preguntar precio, lugar, horario o preparación no autoriza agendar, aunque la frase mencione un día. Si solo pide información, la primaria es de información aunque suene a interés.',
    'Pending: interpreta respuestas cortas contra pendingAction, offeredSlots y lastMeaningSummary de la memoria. Si pendingAction pide un dato (ask_name/ask_phone/ask_email/ask_coverage/ask_visit_type) y el mensaje trae ese dato, es provide_data con dataFieldsPresent, sin copiar el valor. Si hay offeredSlots y dice «la segunda» o «esa de las 5:20», es choose_slot con slotReference/slotOrdinal y consent slot_choice explicit, todavía no reserva unequivocal. Solo con pendingAction de confirmación final y aceptación clara del objeto exacto el consentimiento es unequivocal; con titubeo, condición o «ahorita le digo», no lo es. Un «sí» sin objeto único es ambiguity alta con needsClarification.',
    'Ejemplos (solo campos salientes; tu salida siempre lleva el esquema completo):',
    '1) pendingAction=ask_cancel_confirmation, «No, no la cancele, mejor déjela así» → primaryIntent keep_appointment, speechAct correction, polarity affirmative, consent none/none.',
    '2) pendingAction=offer_slots, «Sí quiero agendar, pero no el viernes, ¿qué otro día hay?» → primaryIntent book, secondaryIntents [schedule_info], polarity mixed, consent none/none, changeOfMind true, refersToPreviousOffer true.',
    '3) pendingAction=ask_final_confirmation, «Sí, pero no, mejor no» → primaryIntent reject, speechAct refusal, polarity negative, consent none/none.',
    '4) pendingAction=ask_final_confirmation, «Órale, va que va, así mero déjelo» → primaryIntent confirm, speechAct acceptance, polarity affirmative, consent book/unequivocal.',
    '5) pendingAction=offer_slots, «Nel, ahorita no; al ratito le aviso» → primaryIntent defer, speechAct postponement, polarity mixed, consent none/none.',
    '6) sin pending, «Qué onda, ¿cuánto sale el chequeo? Nomás pregunto, no me agende» → primaryIntent price_info, speechAct question, polarity mixed, consent none/none.',
    '7) sin pending, «¿Cuánto cuesta, dónde están y a qué hora abren?» → primaryIntent price_info, secondaryIntents [location_info, schedule_info], speechAct question, consent none/none.',
    '8) sin pending, «Quiero el viernes en la tarde, ¿cuánto cuesta y qué llevo?» → primaryIntent book, secondaryIntents [price_info, preparation_info], polarity affirmative, consent book/weak, entities dateText «viernes», timeText «tarde».',
    '9) pendingAction=ask_email, «sale, es [correo]» → primaryIntent provide_data, speechAct statement, consent none/none, entities dataFieldsPresent [email].',
    '10) offeredSlots=[viernes 4:40 pm, viernes 5:20 pm], «La segunda, esa me queda de lujo» → primaryIntent choose_slot, speechAct acceptance, polarity affirmative, consent slot_choice/explicit, entities slotReference ordinal, slotOrdinal 2.',
    '11) pendingAction=offer_slots sin horario nombrado, «sí» → primaryIntent confirm, polarity unclear, consent slot_choice/weak, ambiguity high con needsClarification true.',
    '12) sin pending, «No quiero cancelar, nomás moverla al lunes, ¿se puede?» → primaryIntent reschedule, speechAct request, polarity mixed, consent reschedule/weak, entities dateText «lunes».',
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
