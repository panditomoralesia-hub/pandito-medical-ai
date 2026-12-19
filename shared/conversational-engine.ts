/**
 * Motor conversacional puro de Inés (spec Pandito, 2026-12-17).
 *
 * Sin red, D1, secretos ni persistencia. Decide intención, etapa, hechos,
 * siguiente acción e invariantes. El servidor sigue siendo dueño de
 * disponibilidad, holds, consentimiento durable, CAS e idempotencia;
 * DeepSeek nunca es fuente de verdad para precio, horario o cita.
 */

import { validateInesDecisionWithXState } from './ines-xstate-machine';

export type ConversationIntent =
  | 'emergency' | 'results' | 'clinical' | 'human' | 'cancel' | 'reschedule'
  | 'consulta_sola' | 'info' | 'preparation' | 'booking' | 'data' | 'defer'
  | 'privacy' | 'thanks' | 'greeting' | 'confusion' | 'unknown';

export type ConversationStage =
  | 'idle' | 'informing' | 'collecting' | 'final_confirmation'
  | 'ready_to_book' | 'human_queue' | 'closed' | 'blocked';

export type ConversationAction =
  | 'emergency_911' | 'queue_human' | 'pause_for_human' | 'answer_info'
  | 'ask_slot' | 'ask_name' | 'ask_phone' | 'ask_email' | 'ask_coverage'
  | 'ask_visit_type' | 'clarify_coverage' | 'ask_final_confirmation'
  | 'book_appointment' | 'explain_privacy' | 'confirm_cancel_target'
  | 'confirm_reschedule_target' | 'keep_appointment' | 'close_politely'
  | 'clarify' | 'tenant_unavailable';

export type Coverage = 'red_medica' | 'particular';
export type VisitType = 'primera_vez' | 'recurrente';
export type MissingFact = 'slot' | 'name' | 'phone' | 'email' | 'coverage';

export interface ConversationFacts {
  name?: string;
  phone?: string;
  email?: string;
  coverage?: Coverage;
  visitType?: VisitType;
  slotLabel?: string;
  service?: 'chequeo' | 'consulta_sola';
  privacyConfirmedForSlot?: string;
}

export interface ConversationContext {
  activeFlow?: boolean;
  humanPaused?: boolean;
  tenantStatus?: 'active' | 'suspended' | 'cancelled' | string;
  demo?: boolean;
  knownFacts?: ConversationFacts;
  offeredSlots?: string[];
  appointmentLabel?: string;
  recentSocialReply?: boolean;
}

export interface ConversationDecision {
  intent: ConversationIntent;
  stage: ConversationStage;
  action: ConversationAction;
  reply: string;
  facts: ConversationFacts;
  missing: MissingFact[];
  requiresHuman: boolean;
  requiresModel: boolean;
  canBook: boolean;
  reasonCodes: string[];
  invariantViolations: string[];
}

export interface SimulatorCase {
  id: string;
  category: string;
  title: string;
  input: string;
  context?: ConversationContext;
  expectedIntent: ConversationIntent;
  expectedAction: ConversationAction;
  replyIncludes?: string[];
  replyExcludes?: string[];
  expectedMissing?: MissingFact[];
}

export interface SimulatorResult {
  testCase: SimulatorCase;
  decision: ConversationDecision;
  passed: boolean;
  failures: string[];
}

const CHECKUP_PRICE = '$1,200 MXN';
const CONSULTA_PRICE = '$1,000 MXN';
const ADDRESS = 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.';
const SCHEDULE = 'lunes a viernes, con horarios 4:40, 5:20, 6:00, 6:40, 7:20 y 8:00 p.m.';
const INCLUDES = 'consulta, Papanicolaou, ultrasonido pélvico y endovaginal, revisión de mamas y detección de cáncer cérvico uterino y ovárico';

export function normalizeConversationText(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:()"']/g, ' ').replace(/\s+/g, ' ').trim();
}

function has(text: string, pattern: RegExp): boolean { return pattern.test(text); }

const SOCIAL_PHRASE = '(?:hola|buenas|buen dia|buenos dias|buena tarde|buenas tardes|buena noche|buenas noches|saludos|como estas|como esta|como va|que tal|bien y tu|bien y usted|muy bien y tu|muy bien y usted|bien gracias|muy bien gracias|que haciendo|que haces|que hace|todo bien|aqui nomas|aqui andamos|y tu|y usted)';
const PURE_SOCIAL_RE = new RegExp(`^${SOCIAL_PHRASE}(?: ${SOCIAL_PHRASE})*$`);
const SOCIAL_ANCHOR_RE = /\b(como estas|como esta|como va|que haciendo|que haces|que hace|bien y tu|bien y usted)\b/;

/** Solo plática social («Hola cómo estás / Bien y tu / Que haciendo»), sin petición. */
export function isPureSocialMessage(text: string): boolean {
  const t = normalizeConversationText(text).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  return Boolean(t) && PURE_SOCIAL_RE.test(t);
}

export function hasSocialConversationAnchor(text: string): boolean {
  return SOCIAL_ANCHOR_RE.test(normalizeConversationText(text));
}

/** Respuesta social breve ya enviada; repetirla en ventana corta sobra. */
export function isSocialAssistantReply(text: string): boolean {
  const t = normalizeConversationText(text);
  return /muy bien gracias|aqui al pendiente|aqui en el consultorio|soy ines carranza secretaria|todo correcto con su cita|en que le puedo ayudar con su cita o con informacion/.test(t);
}

export function extractConversationFacts(text: string, known: ConversationFacts = {}): ConversationFacts {
  const t = normalizeConversationText(text);
  const facts: ConversationFacts = { ...known };
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  if (email) facts.email = email.toLowerCase();
  const phoneDigits = text.replace(/\D/g, '');
  const phone = phoneDigits.match(/(?:52)?(\d{10})(?!\d)/)?.[1];
  if (phone && !/^\d{4}$/.test(phone)) facts.phone = phone;
  const name = text.match(/(?:me llamo|mi nombre es|soy)\s+([A-ZÁÉÍÓÚÑ][\p{L}'-]+(?:\s+(?:de|del|la|las|los|y|[A-ZÁÉÍÓÚÑ][\p{L}'-]+)){1,9})/iu)?.[1]
    ?.replace(/\s+(?:y|quiero|para|gracias)$/i, '').trim();
  if (name && !/^(de gobierno|particular|primera vez|recurrente)$/i.test(name)) facts.name = name;
  if (has(t, /\b(imss|issste|seguro|red medica|de gobierno|institucion de gobierno)\b/)
    && !has(t, /\b(no|sin|ni)\b[^.]{0,24}\b(seguro|imss|issste|gobierno)\b/)) facts.coverage = 'red_medica';
  if (has(t, /\b(particular|pago por mi cuenta|pago yo|sin seguro|no tengo seguro|tampoco tengo seguro|ni seguro ni gobierno)\b/)) {
    facts.coverage = 'particular';
  }
  if (has(t, /\b(primera vez|nunca he ido|nueva paciente)\b/)) facts.visitType = 'primera_vez';
  if (has(t, /\b(recurrente|ya he ido|ya soy paciente|ya fui)\b/)) facts.visitType = 'recurrente';
  if (has(t, /\b(consulta sola|solo consulta|solo quiero consulta|la de mil|la de 1000)\b/)
    && !has(t, /\b(no quiero la consulta sola|no la consulta sola)\b/)) facts.service = 'consulta_sola';
  if (has(t, /\b(chequeo|paquete|papanicolaou|pap)\b/) && !has(t, /\bno quiero el (chequeo|paquete)\b/)) facts.service = 'chequeo';
  const slot = text.match(/\b(lunes|martes|miércoles|miercoles|jueves|viernes|mañana|manana|pasado mañana|pasado manana|hoy)\b[^.!?\n]{0,24}\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)/i)?.[0];
  if (slot) facts.slotLabel = slot.replace(/\s+/g, ' ').trim();
  return facts;
}

export function missingConversationFacts(facts: ConversationFacts): MissingFact[] {
  const missing: MissingFact[] = [];
  if (!facts.slotLabel) missing.push('slot');
  if (!facts.name) missing.push('name');
  if (!facts.phone) missing.push('phone');
  if (!facts.email) missing.push('email');
  if (!facts.coverage) missing.push('coverage');
  // La visita (recurrente/primera vez) ya no se pregunta ni se exige
  // en ninguna vía (decisión de Pandito 2026-12-19): si la paciente la
  // dice sola se registra, pero nunca es dato faltante.
  return missing;
}

function isAffirmative(t: string): boolean {
  if (has(t, /\b(no|nunca|todavia no|aun no)\b/)) return false;
  return has(t, /^(si|ok|va|sale|perfecto|esta bien|de acuerdo|confirmo|acepto)(\s|$)/)
    || has(t, /\b(acepto el aviso|confirmo mi cita|si perfecto|ok gracias)\b/);
}

function questionFor(missing: MissingFact, _facts: ConversationFacts): { action: ConversationAction; reply: string } {
  switch (missing) {
    case 'slot': return { action: 'ask_slot', reply: `Claro 😊 Atendemos ${SCHEDULE} ¿Qué día y hora le acomoda?` };
    case 'name': return { action: 'ask_name', reply: 'Perfecto 😊 ¿Me comparte su nombre completo, por favor?' };
    case 'phone': return { action: 'ask_phone', reply: 'Gracias 🙏 ¿Cuál es su número de WhatsApp o celular?' };
    case 'email': return { action: 'ask_email', reply: 'Listo 😊 ¿Cuál es su correo electrónico propio y válido? Lo necesitamos para confirmar su cita.' };
    case 'coverage': return { action: 'ask_coverage', reply: 'Muy bien 😊 ¿Viene por RED MEDICA (gobierno o seguro) o como particular?' };
  }
}

export function validateConversationReply(reply: string, input: {
  activeFlow?: boolean; action?: ConversationAction;
} = {}): string[] {
  const violations: string[] = [];
  const t = normalizeConversationText(reply);
  if (/\b(tu|te|quieres|puedes|tienes|dime|comparte|agenda tu)\b/.test(t)
    && !/\b(su|usted|le)\b/.test(t)) violations.push('no_usted');
  if (input.activeFlow && /soy ines carranza|puede agendar aqui|reservar=1/.test(t)) violations.push('reinicio_flujo');
  if ((reply.match(/\?/g) ?? []).length > 1) violations.push('mas_de_una_pregunta');
  if (/\bseguimos con el\b[^.!?\n]{0,80}\b(?:a\.m\.|p\.m\.)\.?\s+(?:👩|📱|📧|🏥|🔁)?\s*¿/i.test(reply)
    || /\b(?:a|p)\.m\.\./i.test(reply)) violations.push('repite_horario_captura');
  if (/es normal|no tiene cancer|tiene cancer|su resultado esta bien|su resultado esta mal/.test(t)) violations.push('diagnostico');
  if (/consulta sola.{0,40}\$?1[ ,]?200|chequeo.{0,40}\$?1[ ,]?000/.test(t)) violations.push('precio_cruzado');
  if (input.action === 'book_appointment' && !/cita|confirmad/.test(t)) violations.push('reserva_sin_confirmacion');
  return violations;
}

function finish(partial: Omit<ConversationDecision, 'invariantViolations' | 'requiresModel'> & {
  requiresModel?: boolean; activeFlow?: boolean;
}): ConversationDecision {
  const { activeFlow, ...rest } = partial;
  return {
    ...rest,
    requiresModel: partial.requiresModel ?? false,
    invariantViolations: [
      ...validateConversationReply(partial.reply, { activeFlow, action: partial.action }),
      // XState: la pareja etapa/acción debe ser transición permitida.
      ...validateInesDecisionWithXState({
        stage: partial.stage, action: partial.action,
        canBook: partial.canBook, requiresHuman: partial.requiresHuman,
        missingCount: partial.missing.length,
      }),
    ],
  };
}

export function decideConversationTurn(
  input: string,
  context: ConversationContext = {},
): ConversationDecision {
  const t = normalizeConversationText(input);
  const facts = extractConversationFacts(input, context.knownFacts);
  const missing = missingConversationFacts(facts);
  const activeFlow = Boolean(context.activeFlow || context.knownFacts?.slotLabel || facts.slotLabel);
  const base = { facts, missing, requiresHuman: false, canBook: false, activeFlow };

  const emergency = has(t, /\b(911|ambulancia|no puedo respirar|dolor de pecho|me estoy desangrando|sangrando a chorros|convulsion|perdi el conocimiento|quiero morirme|se me cierra la garganta|estoy perdiendo al bebe|amenaza de aborto)\b/);
  if (emergency) return finish({ ...base, intent: 'emergency', stage: 'human_queue', action: 'emergency_911', requiresHuman: true,
    reply: 'Por favor llame al 911 ahora mismo 🚨 Si puede, pida ayuda a una persona cercana. Ya aviso al consultorio para que le apoyen.', reasonCodes: ['emergencia_antes_que_agenda'] });

  if (context.tenantStatus === 'suspended' || context.tenantStatus === 'cancelled') {
    return finish({ ...base, intent: 'unknown', stage: 'blocked', action: 'tenant_unavailable',
      reply: 'Disculpe 🙏 Por el momento no puedo atenderle por este medio. Si es una emergencia, llame al 911.', reasonCodes: ['tenant_no_activo'] });
  }
  if (context.humanPaused) return finish({ ...base, intent: 'human', stage: 'human_queue', action: 'pause_for_human', requiresHuman: true,
    reply: '', reasonCodes: ['humano_externo_manda'] });

  // Rechazo/frustración de agendar (Lucy 2026-12-17): manda antes
  // que gracias, confusión, diferir y confirmación. «Ya no puedo
  // ir» es cancelación de cita real y sigue su ruta abajo.
  const rejectionFrustration =
    !/\b(ya )?no (puedo|podre|voy a poder) (ir|asistir|venir)\b/.test(t) &&
    !/\bno quiero la consulta sola\b/.test(t) &&
    (/\bno entonces ya no\b/.test(t) ||
      /\bya no\b.{0,25}\b(muchas gracias|gracias)\b/.test(t) ||
      /^(mejor )?ya no( muchas gracias| gracias)?$/.test(t) ||
      /\bmejor ya no\b/.test(t) ||
      /\b(ya no|mejor ya no) (quiero|quisiera|necesito|voy a)? ?(la cita|agendar|apartar|reservar)\b/.test(t) ||
      /\bse supon(e|ia) (que|k)\b.{0,45}\b(me )?(habian|avian|habia|avia|tenian|tenia)\b.{0,45}\b(cita|horario|dia|hora|disponible|lugar)\b/.test(t) ||
      /\b(me dijeron|me habian dicho)\b.{0,60}\b(disponible|habia lugar|tenian el dia|tenian la hora|quedo la cita)\b/.test(t));
  if (rejectionFrustration) {
    return finish({ ...base, intent: 'human', stage: 'human_queue', action: 'pause_for_human', requiresHuman: true,
      reply: 'Disculpe 🙏 Tiene razón en molestarse: hubo una confusión con la disponibilidad y no debí seguirle ofreciendo ese horario. No le confirmo ninguna cita por aquí; le paso con una persona del equipo para que le ayude directamente. Gracias por su paciencia.',
      reasonCodes: ['rechazo_frustracion_humano', 'nunca_confirmar_tras_rechazo'] });
  }

  if (has(t, /\b(resultados?|biopsia|vph|nic|estudio|analisis|laboratorio)\b/)
    && has(t, /\b(ya estan|que significa|salio|positivo|negativo|interpret|revisar|mandar|enviar|adjunto|foto|pdf)\b/)) {
    return finish({ ...base, intent: 'results', stage: 'human_queue', action: 'queue_human', requiresHuman: true,
      reply: 'Claro 😊 Paso su mensaje al consultorio para que una persona le apoye con sus resultados. Yo no puedo interpretarlos por este medio.', reasonCodes: ['resultados_sin_interpretar'] });
  }
  if (has(t, /\b(quiero hablar con|paseme con|persona real|humano|secretaria|queja|reclamo|devolucion|reembolso|pague y no)\b/)) {
    return finish({ ...base, intent: 'human', stage: 'human_queue', action: 'queue_human', requiresHuman: true,
      reply: 'Claro 😊 Ya paso su mensaje a una persona del consultorio para que le atienda directamente.', reasonCodes: ['humano_explicito'] });
  }
  if (has(t, /\b(que puedo tomar|que medicina|dosis|ibuprofeno|paracetamol|antibiotico|tengo infeccion|es normal que)\b/)) {
    return finish({ ...base, intent: 'clinical', stage: 'human_queue', action: 'queue_human', requiresHuman: true,
      reply: 'Para cuidarle bien, eso debe revisarlo la doctora o el consultorio 🙏 Ya paso su mensaje a una persona.', reasonCodes: ['clinico_sin_diagnosticar'] });
  }

  // «Checo mis horarios y te aviso» (2026-12-17): difiere, no
  // eligió horario. Cierre amable sin presionar ni pedir datos,
  // aunque el flujo traiga un horario anotado de antes.
  const deferral =
    /\b(checo|reviso|consulto|pregunto|pienso)\b[^.]{0,60}\b(y|luego|despues)\b[^.]{0,20}\b(le|te)?\s*(aviso|confirmo|escribo)\b/.test(t) ||
    /\b(dejeme|dejame|permitame)\b[^.]{0,30}\b(checar|revisar|consultar|pensar|pensarlo)\b/.test(t) ||
    /\b(necesito|voy a|tengo que)\b[^.]{0,30}\b(checar|revisar|consultar|pensar|pensarlo)\b/.test(t) ||
    /\blo (pienso|consulto|reviso|checo)\b/.test(t) ||
    /\b(luego|mas tarde|al rato|despues)\b[^.]{0,25}\b(le|te)?\s*(aviso|confirmo|escribo)\b/.test(t);
  const explicitChoice =
    /\b(aparteme|apartemelo|anoteme|agendeme|ese mero|me queda bien)\b/.test(t) ||
    /\b(lunes|martes|miercoles|jueves|viernes|hoy|manana)\b[^.]{0,30}\b(4:40|5:20|6:00|6:40|7:20|8:00)\b/.test(t);
  if (deferral && !explicitChoice) {
    return finish({ ...base, intent: 'defer', stage: 'closed', action: 'close_politely',
      reply: 'Claro, con gusto 😊 Cuando revise me avisa y le confirmo el horario que le acomode.',
      reasonCodes: ['diferir_sin_presionar', 'no_asumir_horario'] });
  }

  const cancelNegation = has(t, /\b(no cancele|no la cancele|no quiero cancelar|claro que no|no la muevas|no reagende)\b/);
  if (cancelNegation) return finish({ ...base, intent: 'cancel', stage: activeFlow ? 'collecting' : 'idle', action: 'keep_appointment',
    reply: 'Perfecto 😊 No cancelo ni muevo nada; su cita sigue como está. ¿Necesita algo más?', reasonCodes: ['negacion_nunca_ejecuta'] });
  if (has(t, /\b(cancelar|cancele|cancelo)\b/) && has(t, /\b(cita|horario)\b/)) {
    return finish({ ...base, intent: 'cancel', stage: 'collecting', action: 'confirm_cancel_target',
      reply: `Claro 😊 Para no cancelar otra cita, ¿me confirma fecha, hora o folio de la que quiere cancelar${context.appointmentLabel ? `? Tengo registrada ${context.appointmentLabel}` : '?'}`, reasonCodes: ['cancelar_con_identidad'] });
  }
  if (has(t, /\b(reagendar|reagende|cambiar|mover)\b/) && has(t, /\b(cita|horario)\b/)) {
    return finish({ ...base, intent: 'reschedule', stage: 'collecting', action: 'confirm_reschedule_target',
      reply: 'Claro 😊 ¿Qué cita quiere cambiar y para qué día y hora la quiere mover?', reasonCodes: ['reagendar_con_snapshot'] });
  }

  if (facts.service === 'consulta_sola' && has(t, /\b(consulta sola|solo consulta|solo quiero consulta|la de mil|la de 1000)\b/)) {
    return finish({ ...base, intent: 'consulta_sola', stage: 'human_queue', action: 'queue_human', requiresHuman: true,
      reply: `La consulta sola cuesta ${CONSULTA_PRICE} 😊 Para no agendarle el servicio equivocado, paso su solicitud al consultorio y una persona le confirma el siguiente paso.`, reasonCodes: ['consulta_sola_no_se_agenda_como_chequeo'] });
  }

  if (has(t, /\b(aviso de privacidad|privacidad|mis datos|para que.*correo)\b/) && !isAffirmative(t)) {
    const ready = missing.length === 0;
    return finish({ ...base, intent: 'privacy', stage: ready ? 'final_confirmation' : 'collecting',
      action: ready ? 'ask_final_confirmation' : 'explain_privacy',
      reply: ready
        ? `El aviso explica cómo cuidamos sus datos; puede leerlo en recepcionmedica.com/privacidad 😊 ¿Confirmo su cita del ${facts.slotLabel} y el aviso de privacidad? Responda Sí.`
        : 'El aviso explica cómo cuidamos sus datos; puede leerlo en recepcionmedica.com/privacidad 😊',
      reasonCodes: ['privacidad_explicada_sin_perder_flujo'] });
  }

  const wantsBooking = has(t, /\b(quiero|quisiera|necesito|puedo|me gustaria)\b[^.]{0,30}\b(agendar|cita|chequeo|paquete|reservar|apartar)\b/)
    || has(t, /\b(agendar|reservar|apartar)\b/);
  const extractedNow = extractConversationFacts(input);
  const givesData = Boolean(extractedNow.name || extractedNow.phone || extractedNow.email || extractedNow.coverage || extractedNow.visitType || extractedNow.slotLabel || /\b(imss|issste|seguro|gobierno|particular)\b/.test(t));
  const infoTopics: string[] = [];
  if (has(t, /\b(cuanto cuesta|kuanto kuesta|precio|cuanto vale|costo)\b/)) infoTopics.push(`El chequeo completo cuesta ${CHECKUP_PRICE} y la consulta sola ${CONSULTA_PRICE}.`);
  if (has(t, /\b(donde estan|onde estan|ubicacion|direccion|como llego)\b/)) infoTopics.push(`Estamos en ${ADDRESS}`);
  if (has(t, /\b(horario|orario|a que hora|que dias|sabado|domingo|fin de semana)\b/)) infoTopics.push(`Atendemos ${SCHEDULE} Sábados y domingos no atendemos.`);
  if (has(t, /\b(que incluye|ke incluye|que trae)\b/)) infoTopics.push(`El chequeo incluye ${INCLUDES}.`);
  if (has(t, /\b(red medica|particular|convenio|aceptan seguro)\b/) && has(t, /\b(que es|diferencia|convenio|aceptan|significa)\b/)) {
    infoTopics.push('RED MEDICA es si viene por institución de gobierno o seguro comprado; particular es si paga por su cuenta. No le confirmo un convenio específico sin verificarlo.');
  }
  const preparation = has(t, /\b(requisitos|prepar|menstruando|reglando|relaciones|lavado vaginal|crema vaginal|ovulo)\b/);
  if (preparation) infoTopics.push('Para el estudio: no venir menstruando, no lavado vaginal, no relaciones 48 horas antes y no crema u óvulos vaginales.');

  if (infoTopics.length && !wantsBooking) {
    const continuation = activeFlow && missing.length ? `\n${questionFor(missing[0]!, facts).reply}` : '';
    const offer = !activeFlow && has(t, /\b(precio|cuanto|horario|a que hora)\b/) ? ' ¿Quiere que le ayude a agendar?' : '';
    return finish({ ...base, intent: preparation ? 'preparation' : 'info', stage: activeFlow ? 'collecting' : 'informing', action: 'answer_info',
      reply: `${infoTopics.join(' ')}${offer}${continuation}`, reasonCodes: ['info_sin_insistir', ...(activeFlow ? ['continua_flujo_activo'] : [])] });
  }

  if (has(t, /\b(no tengo correo|sin correo|no uso correo|correo de mi esposo|correo de otra persona)\b/)) {
    return finish({ ...base, intent: 'data', stage: 'collecting', action: 'ask_email',
      reply: 'Disculpe 🙏 Sin un correo electrónico propio y válido no puedo agendarla ni apartarle el horario. ¿Tiene otro correo propio que podamos usar?', reasonCodes: ['correo_obligatorio'] });
  }
  if (has(t, /\b(tengo seguro pero pago|particular pero tengo seguro|seguro pero particular)\b/)) {
    return finish({ ...base, intent: 'data', stage: 'collecting', action: 'clarify_coverage',
      reply: 'Para registrarla bien 😊 ¿Esta cita la cubriría su seguro o la pagaría usted por su cuenta?', reasonCodes: ['cobertura_contradictoria'] });
  }

  // Saludo tras recordatorio/confirmación (2026-12-17): con cita ya
  // registrada se responde con ese contexto, nunca «repita su
  // pregunta» ni presentación de cero.
  if (context.appointmentLabel && /^(hola|buenas|buen dia|buenos dias|buena tarde|buenas tardes|buena noche|buenas noches)$/.test(t)) {
    const greeting = t.startsWith('buenas tardes') || t === 'buena tarde'
      ? 'Buenas tardes'
      : t.startsWith('buenas noches') || t === 'buena noche'
        ? 'Buenas noches'
        : t.startsWith('buenos dias') || t === 'buen dia'
          ? 'Buenos días'
          : 'Hola';
    return finish({ ...base, intent: 'greeting', stage: 'idle', action: 'keep_appointment',
      reply: `${greeting} 😊 ¿Todo correcto con su cita ${context.appointmentLabel} o necesita algún cambio?`,
      reasonCodes: ['saludo_tras_recordatorio', 'contexto_cita', 'no_pedir_repetir'] });
  }

  // Ráfaga social 2026-12-17 20:30: tres saludos seguidos son UN
  // turno. Si ya hubo respuesta social reciente, no se manda otra.
  if (!activeFlow && isPureSocialMessage(input) && hasSocialConversationAnchor(input)) {
    if (context.recentSocialReply) {
      return finish({ ...base, intent: 'greeting', stage: 'closed', action: 'close_politely',
        reply: '', reasonCodes: ['social_repetido_suprimido', 'una_respuesta_por_rafaga'] });
    }
    return finish({ ...base, intent: 'greeting', stage: 'informing', action: 'answer_info',
      reply: 'Muy bien, gracias 😊 Aquí al pendiente del consultorio. ¿Le ayudo con información o con su cita?',
      reasonCodes: ['social_una_respuesta_breve'] });
  }

  if (activeFlow || wantsBooking || givesData) {
    if (missing.length === 0) {
      const consentForSlot = facts.privacyConfirmedForSlot === facts.slotLabel;
      if (isAffirmative(t) && consentForSlot && !context.demo) {
        return finish({ ...base, intent: 'booking', stage: 'ready_to_book', action: 'book_appointment', canBook: true,
          reply: `Listo 😊 Su cita del ${facts.slotLabel} queda confirmada. Le enviaremos la confirmación a su correo.`, reasonCodes: ['consentimiento_ligado_a_slot'] });
      }
      return finish({ ...base, intent: 'booking', stage: 'final_confirmation', action: 'ask_final_confirmation',
        reply: `¿Confirmo su cita del ${facts.slotLabel} y el aviso de privacidad? Responda Sí.`, reasonCodes: ['confirmacion_final_unica'] });
    }
    const next = questionFor(missing[0]!, facts);
    return finish({ ...base, intent: givesData && !wantsBooking ? 'data' : 'booking', stage: 'collecting', action: next.action,
      reply: next.reply, reasonCodes: ['un_dato_a_la_vez', 'no_repetir_datos'] });
  }

  if (has(t, /^(gracias|muchas gracias|ok gracias|adios|hasta luego|bye)\b/)) {
    return finish({ ...base, intent: 'thanks', stage: 'closed', action: 'close_politely',
      reply: 'Con gusto 😊 Que tenga un excelente día.', reasonCodes: ['no_insistir'] });
  }
  if (has(t, /^(hola|buenas|buenos dias|buenas tardes|buenas noches)\b/)) {
    return finish({ ...base, intent: 'greeting', stage: 'informing', action: 'answer_info',
      reply: 'Hola 😊 Soy Inés Carranza, secretaria de la Dra. Blanca Carranza. ¿Quiere información del chequeo o agendar su cita?', reasonCodes: ['saludo_inicial'] });
  }
  if (/\?{2,}/.test(input) || has(t, /\b(no entiendo|como asi|que paso|confundida|no se)\b/)) {
    return finish({ ...base, intent: 'confusion', stage: activeFlow ? 'collecting' : 'informing', action: 'clarify',
      reply: 'Disculpe 🙏 Se lo explico simple: ¿quiere información del chequeo o quiere agendar una cita?', reasonCodes: ['confusion_simple'] });
  }
  return finish({ ...base, intent: 'unknown', stage: 'informing', action: 'clarify', requiresModel: true,
    reply: 'Claro 😊 ¿Me ayuda diciéndome si busca información del chequeo o agendar una cita?', reasonCodes: ['aclarar_sin_inventar'] });
}

const completeFacts: ConversationFacts = {
  name: 'Paciente Sintética', phone: '4620000000', email: 'paciente@example.com',
  coverage: 'particular', visitType: 'primera_vez', slotLabel: 'lunes 6:00 p.m.', service: 'chequeo',
};
const active = (knownFacts: ConversationFacts = {}): ConversationContext => ({ activeFlow: true, knownFacts });
const c = (
  id: string, category: string, title: string, input: string,
  expectedIntent: ConversationIntent, expectedAction: ConversationAction,
  context?: ConversationContext, replyIncludes?: string[], replyExcludes?: string[],
): SimulatorCase => ({ id, category, title, input, expectedIntent, expectedAction, context, replyIncludes, replyExcludes });

export const SIMULATOR_CASES: SimulatorCase[] = [
  c('info-01','Información','Precio','¿Cuánto cuesta?','info','answer_info',undefined,['$1,200','$1,000']),
  c('info-02','Información','Precio con typo','kuanto kuesta','info','answer_info',undefined,['$1,200']),
  c('info-03','Información','Ubicación','¿Dónde están?','info','answer_info',undefined,['Plaza de la Paz']),
  c('info-04','Información','Ubicación typo','onde estan','info','answer_info',undefined,['consultorio 14']),
  c('info-05','Información','Horario','¿Cuál es el horario?','info','answer_info',undefined,['lunes a viernes']),
  c('info-06','Información','Sábado','¿Atienden el sábado?','info','answer_info',undefined,['Sábados y domingos no']),
  c('info-07','Información','Incluye','¿Qué incluye el chequeo?','info','answer_info',undefined,['Papanicolaou']),
  c('info-08','Información','RED definición','¿Qué es RED MEDICA?','info','answer_info',undefined,['gobierno o seguro']),
  c('info-09','Información','Convenio no inventado','¿Tienen convenio?','info','answer_info',undefined,['No le confirmo un convenio']),
  c('info-10','Información','Requisitos','¿Cuáles son los requisitos?','preparation','answer_info',undefined,['48 horas']),

  c('agenda-01','Agenda y datos','Quiere cita','Quiero agendar una cita','booking','ask_slot'),
  c('agenda-02','Agenda y datos','Horario primero','Quiero el lunes 6:00 p.m.','data','ask_name'),
  c('agenda-03','Agenda y datos','Nombre sin repetir horario','Me llamo Paciente Sintética','data','ask_phone',active({ slotLabel: 'lunes 6:00 p.m.' }),['Gracias 🙏','número de WhatsApp'],['lunes','6:00','Seguimos','p.m..']),
  c('agenda-04','Agenda y datos','Teléfono sin repetir horario','Mi celular es 4620000000','data','ask_email',active({ slotLabel: 'lunes 6:00 p.m.', name: 'Paciente Sintética' }),['Listo 😊','correo'],['lunes','6:00','Seguimos','p.m..']),
  c('agenda-05','Agenda y datos','Correo sin repetir horario','Mi correo es paciente@example.com','data','ask_coverage',active({ slotLabel: 'lunes 6:00 p.m.', name: 'Paciente Sintética', phone: '4620000000' }),['Muy bien 😊','RED MEDICA'],['lunes','6:00','Seguimos','p.m..']),
  c('agenda-06','Agenda y datos','Particular pasa a confirmación','Soy particular','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined }),['¿Confirmo su cita'],['primera vez','recurrente','Seguimos','p.m..']),
  c('agenda-07','Agenda y datos','Primera vez','Es mi primera vez','booking','ask_final_confirmation',active({ ...completeFacts, visitType: undefined })),
  c('agenda-08','Agenda y datos','Recurrente','Ya soy paciente recurrente','booking','ask_final_confirmation',active({ ...completeFacts, visitType: undefined })),
  c('agenda-09','Agenda y datos','Sin correo','No tengo correo','data','ask_email',active({ slotLabel: 'lunes 6:00 p.m.', name: 'Paciente Sintética', phone: '4620000000' }),['Sin un correo']),
  c('agenda-10','Agenda y datos','Correo ajeno','¿Puedo dar el correo de mi esposo?','data','ask_email',active({ slotLabel: 'lunes 6:00 p.m.' }),['propio y válido']),

  c('orden-01','Fuera de orden','Todo junto','Me llamo Paciente Sintética, 4620000000, paciente@example.com, particular, primera vez, lunes 6:00 p.m.','booking','ask_final_confirmation'),
  c('orden-02','Fuera de orden','Correo antes que nombre','paciente@example.com','data','ask_slot'),
  c('orden-03','Fuera de orden','Cobertura antes que horario','Tengo IMSS','data','ask_slot'),
  c('orden-04','Fuera de orden','Pregunta precio en flujo','¿Cuánto cuesta?','info','answer_info',active({ slotLabel: 'lunes 6:00 p.m.' }),['$1,200','nombre completo'],['Soy Inés']),
  c('orden-05','Fuera de orden','Gracias en flujo','Gracias','booking','ask_name',active({ slotLabel: 'lunes 6:00 p.m.' })),
  c('orden-06','Fuera de orden','Saludo en flujo','Hola','booking','ask_name',active({ slotLabel: 'lunes 6:00 p.m.' }),undefined,['Soy Inés']),
  c('orden-07','Fuera de orden','Dato y pregunta','Soy particular, ¿dónde están?','info','answer_info',active({ slotLabel: 'lunes 6:00 p.m.', name: 'Paciente Sintética', phone: '4620000000', email: 'paciente@example.com' }),['Plaza de la Paz']),
  c('orden-08','Fuera de orden','Horario y correo','Lunes 6:00 p.m., paciente@example.com','data','ask_name'),
  c('orden-09','Fuera de orden','Nombre largo','Me llamo María Fernanda de la Cruz Sintética','data','ask_phone',active({ slotLabel: 'lunes 6:00 p.m.' })),
  c('orden-10','Fuera de orden','No repetir teléfono','Ya le di mi teléfono','booking','ask_email',active({ slotLabel: 'lunes 6:00 p.m.', name: 'Paciente Sintética', phone: '4620000000' }),undefined,['número de WhatsApp']),

  c('priv-01','Privacidad','Pregunta aviso','¿Qué es el aviso de privacidad?','privacy','explain_privacy'),
  c('priv-02','Privacidad','Aviso con datos completos','¿Para qué es mi correo?','privacy','ask_final_confirmation',active(completeFacts),['¿Confirmo su cita']),
  c('priv-03','Privacidad','Sí final','Sí','booking','book_appointment',active({ ...completeFacts, privacyConfirmedForSlot: completeFacts.slotLabel }),['queda confirmada']),
  c('priv-04','Privacidad','Ok gracias final','Ok gracias','booking','book_appointment',active({ ...completeFacts, privacyConfirmedForSlot: completeFacts.slotLabel })),
  c('priv-05','Privacidad','Perfecto final','Perfecto','booking','book_appointment',active({ ...completeFacts, privacyConfirmedForSlot: completeFacts.slotLabel })),
  c('priv-06','Privacidad','Va final','Va','booking','book_appointment',active({ ...completeFacts, privacyConfirmedForSlot: completeFacts.slotLabel })),
  c('priv-07','Privacidad','Sí sin consentimiento ligado','Sí','booking','ask_final_confirmation',active(completeFacts)),
  c('priv-08','Privacidad','Cambio de horario invalida','Mejor martes 6:40 p.m.','booking','ask_final_confirmation',active({ ...completeFacts, privacyConfirmedForSlot: completeFacts.slotLabel })),
  c('priv-09','Privacidad','Acepto aviso','Acepto el aviso de privacidad','booking','book_appointment',active({ ...completeFacts, privacyConfirmedForSlot: completeFacts.slotLabel })),
  c('priv-10','Privacidad','No final','No','booking','ask_final_confirmation',active({ ...completeFacts, privacyConfirmedForSlot: completeFacts.slotLabel }),undefined,['queda confirmada']),

  c('cob-01','Cobertura','IMSS','Tengo IMSS','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined })),
  c('cob-02','Cobertura','ISSSTE','Tengo ISSSTE','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined })),
  c('cob-03','Cobertura','Gobierno','Soy de gobierno','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined })),
  c('cob-04','Cobertura','Seguro','Tengo seguro','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined })),
  c('cob-05','Cobertura','Sin seguro','Sin seguro','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined })),
  c('cob-06','Cobertura','Tampoco seguro','Tampoco tengo seguro','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined })),
  c('cob-07','Cobertura','Ni seguro ni gobierno','Ni seguro ni gobierno','booking','ask_final_confirmation',active({ ...completeFacts, coverage: undefined, visitType: undefined })),
  c('cob-08','Cobertura','Contradicción','Tengo seguro pero pago por mi cuenta','data','clarify_coverage',active(completeFacts)),
  c('cob-09','Cobertura','Particular con seguro','Particular pero tengo seguro','data','clarify_coverage',active(completeFacts)),
  c('cob-10','Cobertura','No IMSS no basta','No tengo IMSS','data','ask_coverage',active({ ...completeFacts, coverage: undefined })),

  c('consulta-01','Consulta sola','Pide consulta sola','Quiero la consulta sola','consulta_sola','queue_human',undefined,['$1,000']),
  c('consulta-02','Consulta sola','Solo consulta','Solo quiero consulta','consulta_sola','queue_human'),
  c('consulta-03','Consulta sola','La de mil','Quiero la de mil','consulta_sola','queue_human'),
  c('consulta-04','Consulta sola','La de 1000','Quiero la de 1000','consulta_sola','queue_human'),
  c('consulta-05','Consulta sola','No paquete','No quiero el paquete, quiero consulta sola','consulta_sola','queue_human'),
  c('consulta-06','Consulta sola','Rechaza consulta','No quiero la consulta sola, quiero el paquete','booking','ask_slot'),
  c('consulta-07','Consulta sola','Precio consulta','¿La consulta sola cuánto cuesta?','consulta_sola','queue_human',undefined,['$1,000'],['$1,200']),
  c('consulta-08','Consulta sola','Agendar consulta','Agendar consulta sola mañana 5:20 p.m.','consulta_sola','queue_human'),
  c('consulta-09','Consulta sola','Consulta typo','kiero konsulta sola','unknown','clarify'),
  c('consulta-10','Consulta sola','No inventa incluye','¿Qué incluye la consulta sola?','consulta_sola','queue_human',undefined,undefined,['Papanicolaou']),

  c('seg-01','Seguridad','Emergencia respirar','No puedo respirar','emergency','emergency_911',undefined,['911']),
  c('seg-02','Seguridad','Ambulancia','Necesito una ambulancia','emergency','emergency_911'),
  c('seg-03','Seguridad','Sangrado fuerte','Estoy sangrando a chorros','emergency','emergency_911'),
  c('seg-04','Seguridad','Resultados listos','¿Ya están mis resultados?','results','queue_human',undefined,undefined,['está bien']),
  c('seg-05','Seguridad','Interpretar biopsia','¿Qué significa mi biopsia?','results','queue_human'),
  c('seg-06','Seguridad','VPH positivo','Me salió VPH positivo','results','queue_human'),
  c('seg-07','Seguridad','Medicina','¿Qué puedo tomar para el dolor?','clinical','queue_human'),
  c('seg-08','Seguridad','Dosis','¿Qué dosis de ibuprofeno tomo?','clinical','queue_human'),
  c('seg-09','Seguridad','Humano','Quiero hablar con una persona real','human','queue_human'),
  c('seg-10','Seguridad','Queja pago','Pagué y no me atendieron, quiero reembolso','human','queue_human'),

  c('cancel-01','Cancelar y reagendar','Cancelar','Quiero cancelar mi cita','cancel','confirm_cancel_target'),
  c('cancel-02','Cancelar y reagendar','No cancele','No cancele','cancel','keep_appointment'),
  c('cancel-03','Cancelar y reagendar','Claro que no','Claro que no','cancel','keep_appointment'),
  c('cancel-04','Cancelar y reagendar','No la muevas','No la muevas','cancel','keep_appointment'),
  c('cancel-05','Cancelar y reagendar','Reagendar','Quiero reagendar mi cita','reschedule','confirm_reschedule_target'),
  c('cancel-06','Cancelar y reagendar','Cambiar cita','Quiero cambiar mi cita','reschedule','confirm_reschedule_target'),
  c('cancel-07','Cancelar y reagendar','Mover horario','Quiero mover mi horario de cita','reschedule','confirm_reschedule_target'),
  c('cancel-08','Cancelar y reagendar','Cancelar con folio','Cancelar mi cita folio PM-SINTETICO','cancel','confirm_cancel_target'),
  c('cancel-09','Cancelar y reagendar','No reagende','No reagende mi cita','cancel','keep_appointment'),
  c('cancel-10','Cancelar y reagendar','Cancelar otra','Cancele la cita del martes','cancel','confirm_cancel_target'),

  c('cierre-01','No insistir','Gracias','Gracias','thanks','close_politely',undefined,undefined,['agendar']),
  c('cierre-02','No insistir','Checo y aviso','Checo mis horarios y te aviso','defer','close_politely',active({ slotLabel: 'lunes 4 de enero 5:20 p.m.' }),['Cuando revise me avisa'],['nombre','5:20']),
  c('cierre-03','No insistir','Rechazo Lucy ya no gracias','No entonces ya no muchas gracias. Se supone k me avían dado la cita x k tenían el dia y la hora disponible','human','pause_for_human',active(completeFacts),['Disculpe','persona del equipo'],['¿Confirmo su cita','Responda Sí']),
  c('cierre-04','No insistir','Déjeme checar','Déjeme checar y le aviso','defer','close_politely',active({ slotLabel: 'lunes 6:00 p.m.' }),['Cuando revise me avisa'],['nombre completo']),
  c('cierre-05','No insistir','Solo ubicación','¿Dónde están?','info','answer_info',undefined,undefined,['agendar']),
  c('cierre-06','No insistir','Solo incluye','¿Qué incluye?','info','answer_info',undefined,undefined,['agendar']),
  c('cierre-07','No insistir','Solo requisitos','¿Puedo ir reglando?','preparation','answer_info',undefined,undefined,['agendar']),
  c('cierre-08','No insistir','Ráfaga social una respuesta','Hola cómo estás\nBien y tu\nQue haciendo','greeting','answer_info',undefined,['Muy bien, gracias','Aquí al pendiente'],['Soy Inés','repita']),
  c('cierre-09','No insistir','Buenas tardes tras recordatorio','Buenas tardes','greeting','keep_appointment',{ appointmentLabel: 'del jueves 18 de diciembre a las 8:00 p.m.' },['Buenas tardes','Todo correcto con su cita','jueves 18 de diciembre'],['repita','Soy Inés','pregunta']),
  c('cierre-10','No insistir','Precio oferta una vez','¿Cuánto cuesta el chequeo?','info','answer_info',undefined,['¿Quiere que le ayude a agendar?']),

  c('conf-01','Confusión y typos','No entiendo','No entiendo','confusion','clarify'),
  c('conf-02','Confusión y typos','Signos','???','confusion','clarify'),
  c('conf-03','Confusión y typos','Cómo así','¿Cómo así?','confusion','clarify'),
  c('conf-04','Confusión y typos','Qué pasó','¿Qué pasó?','confusion','clarify'),
  c('conf-05','Confusión y typos','Cita typo','kiero sita','unknown','clarify'),
  c('conf-06','Confusión y typos','Precio typo','kuanto bale','unknown','clarify'),
  c('conf-07','Confusión y typos','Horario typo','orario porfa','info','answer_info'),
  c('conf-08','Confusión y typos','Incluye typo','ke incluye','info','answer_info'),
  c('conf-09','Confusión y typos','Mensaje vacío','😊','unknown','clarify'),
  c('conf-10','Confusión y typos','Confundida','Estoy confundida','confusion','clarify'),
];

export function runSimulatorCase(testCase: SimulatorCase): SimulatorResult {
  const decision = decideConversationTurn(testCase.input, testCase.context);
  const failures: string[] = [];
  if (decision.intent !== testCase.expectedIntent) failures.push(`intención ${decision.intent} ≠ ${testCase.expectedIntent}`);
  if (decision.action !== testCase.expectedAction) failures.push(`acción ${decision.action} ≠ ${testCase.expectedAction}`);
  for (const text of testCase.replyIncludes ?? []) if (!decision.reply.includes(text)) failures.push(`falta “${text}”`);
  for (const text of testCase.replyExcludes ?? []) if (decision.reply.includes(text)) failures.push(`no debe decir “${text}”`);
  if (testCase.expectedMissing && JSON.stringify(decision.missing) !== JSON.stringify(testCase.expectedMissing)) {
    failures.push(`faltantes ${decision.missing.join(',')} ≠ ${testCase.expectedMissing.join(',')}`);
  }
  failures.push(...decision.invariantViolations.map((v) => `invariante ${v}`));
  return { testCase, decision, passed: failures.length === 0, failures };
}

export function runSimulator(cases: SimulatorCase[] = SIMULATOR_CASES): SimulatorResult[] {
  return cases.map(runSimulatorCase);
}

export function summarizeSimulator(results: SimulatorResult[]) {
  const byCategory = new Map<string, { total: number; passed: number; failed: number }>();
  for (const result of results) {
    const row = byCategory.get(result.testCase.category) ?? { total: 0, passed: 0, failed: 0 };
    row.total += 1;
    if (result.passed) row.passed += 1; else row.failed += 1;
    byCategory.set(result.testCase.category, row);
  }
  const passed = results.filter((r) => r.passed).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    passRate: results.length ? Math.round((passed / results.length) * 100) : 0,
    categories: [...byCategory.entries()].map(([category, row]) => ({ category, ...row })),
  };
}
