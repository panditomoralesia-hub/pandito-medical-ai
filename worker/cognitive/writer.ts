/**
 * Redacción separada de interpretación/decisión/ejecución.
 * Plantillas naturales con variantes; solo usa hechos ya verificados
 * (catálogo, disponibilidad, resultado de ejecución) que le pasa el
 * orquestador. Nunca inventa precio, horario ni confirmación.
 *
 * Cada acción tiene varias redacciones y la máquina avanza
 * explanationVariant cuando se repregunta la acción pendiente (p. ej.
 * tras un «sí» débil): repreguntar es legítimo, duplicar el texto no.
 */
import type {
  CognitiveDecision, CognitiveFacts, SemanticFrame,
} from '../../shared/cognitive/schema';

export interface CatalogService {
  id: string;
  name: string;
  description?: string | null;
  priceLabel: string;
  durationMinutes?: number;
}

export interface ExecutionOutcome {
  kind: string;
  ok: boolean;
  catalog?: CatalogService[];
  slots?: { startAt: string; label: string }[];
  appointmentCode?: string;
  detail?: string;
}

export interface WriterInput {
  frame: SemanticFrame;
  decision: CognitiveDecision;
  facts: CognitiveFacts;
  outcome?: ExecutionOutcome;
  clinicName?: string;
  adminAnswer?: string;
}

const pick = <T,>(variants: T[], seed: number): T =>
  variants[Math.abs(seed) % variants.length];

export function writeCognitiveReply(input: WriterInput): string {
  const { decision, facts, outcome } = input;
  const v = decision.replyPlan.explanationVariant;
  switch (decision.action) {
    case 'emergency_911':
      return 'Por favor llame ahora al 911 🚨 Si puede, pida a alguien cercano que la acompañe.';
    case 'queue_human':
      return pick([
        'Gracias por avisarme 🙏 Lo paso con el equipo para que lo revisen y le contesten por aquí. No quiero darle una respuesta que no sea segura.',
        'Le agradezco el mensaje 🙏 Ya lo dejo con el equipo para que le respondan directamente por este medio.',
        'Entendido 🙏 Una persona del equipo lo revisa y le continúa por aquí; prefiero no adelantarle una respuesta insegura.',
      ], v);
    case 'transfer_human':
      return pick([
        'Disculpe la confusión 🙏 La paso con una persona del equipo para que le ayude directamente.',
        'Tiene razón en pedir ayuda directa 🙏 Aviso al equipo para que continúe con usted por aquí.',
        'Perdón por la vuelta 🙏 Ya le paso su caso a una persona para que le atienda sin intermediarios.',
      ], v);
    case 'acknowledge_arrival':
      return pick([
        'Gracias por avisar 😊 Ya le aviso al equipo que llegó; por favor espere un momento en recepción.',
        'Perfecto, gracias por avisar 😊 El equipo ya sabe que está en recepción; en un momento le atienden.',
        'Muy bien 😊 Aviso en recepción de su llegada para que le reciban.',
      ], v);
    case 'close_rejected':
      return pick([
        'Entendido, disculpe la confusión 🙏 No le aparto nada. Si más adelante quiere revisar opciones, aquí estoy.',
        'Claro, no se preocupe 🙏 Dejo todo como está y no sigo con la cita.',
        'De acuerdo 🙏 No queda nada registrado de mi parte; gracias por avisarme.',
      ], v);
    case 'close_deferred':
      return pick([
        'Claro, con gusto 😊 Cuando revise me avisa y le confirmo el horario que le acomode.',
        'Perfecto 😊 Tómese su tiempo; cuando me diga, revisamos horarios sin compromiso.',
        'Muy bien 😊 Lo dejamos en pausa y usted me avisa cuando quiera retomarlo.',
      ], v);
    case 'close_politely': {
      // Ya está con una persona: cerrar sin re-transferir ni repetir
      // que «la paso» con el equipo.
      if (decision.reasonCodes.includes('thanks_after_human_no_retransfer')) {
        return pick([
          'Con gusto 🙏 Ya quedó con el equipo; le continúan por aquí.',
          'Gracias a usted 🙏 La persona del equipo le sigue atendiendo por este medio.',
          'Claro 🙏 No hace falta repetirlo; el equipo ya lo tiene y le contesta por aquí.',
        ], v);
      }
      return pick([
        'Con gusto 😊 Que tenga un buen día.',
        'Gracias a usted 😊 Aquí estoy cuando necesite algo.',
        'Claro 😊 Cuídese mucho y gracias por escribir.',
      ], v);
    }
    case 'keep_appointment':
      return pick([
        'Perfecto 😊 Su cita sigue igual, no cancelo nada.',
        'Muy bien 😊 Dejo su cita tal como está, sin cambios.',
        'Entendido 😊 No muevo ni cancelo su cita; queda como estaba.',
      ], v);
    case 'clarify':
      return pick([
        'Para no asumir algo distinto 😊 ¿Quiere información, agendar, o cambiar una cita que ya tiene?',
        'Mejor le pregunto antes de asumir 🙏 ¿Busca datos de un servicio o mover una cita existente?',
        'Para ayudarle bien 😊 ¿Lo suyo es una cita nueva o una que ya tiene registrada?',
      ], v);
    case 'explain_differently':
      return pick([
        'Se lo explico más simple 😊 Primero elegimos día y hora libres; después le pido sus datos uno por uno y al final usted confirma. ¿Qué día le acomoda?',
        'Va de nuevo, sin enredo 😊 No queda ninguna cita hasta que usted confirme al final. Primero dígame qué día busca y reviso horarios reales.',
        'Ejemplo rápido 😊 Usted me dice “viernes en la tarde”, yo reviso qué horas están libres y usted elige. ¿Qué día le queda bien?',
        'En corto 😊 Yo le muestro horarios libres, usted escoge uno y solo se registra si usted dice que sí al final. ¿Qué día prefiere?',
      ], v);
    case 'answer_from_catalog': {
      const services = outcome?.catalog ?? [];
      if (!services.length) {
        return pick([
          'Ahorita no tengo servicios activos confirmados en el sistema 🙏 La paso con el equipo para no darle un dato incorrecto.',
          'En este momento el sistema no me confirma servicios activos 🙏 Mejor lo revisa el equipo para no darle un dato incorrecto.',
          'No me aparecen servicios activos confirmados ahorita 🙏 Le paso con el equipo para que le den el dato correcto.',
        ], v);
      }
      const lines = services.slice(0, 4).map((s) =>
        `• ${s.name}: ${s.priceLabel}${s.durationMinutes ? ` · ${s.durationMinutes} min` : ''}`);
      const intro = pick([
        'Claro 😊 Estos son los servicios activos:',
        'Con gusto 😊 Esto es lo que hay activo en el catálogo:',
        'Sí 😊 Los servicios disponibles ahorita son:',
      ], v);
      const closing = pick([
        '¿Cuál le interesa?',
        '¿Cuál de estos busca?',
        '¿Le reviso horarios de alguno?',
      ], v + 1);
      return `${intro}\n${lines.join('\n')}\n${closing}`;
    }
    case 'ask_service': {
      const services = outcome?.catalog ?? [];
      if (services.length === 1) {
        return pick([
          `Claro 😊 El servicio activo es ${services[0].name} (${services[0].priceLabel}). ¿Quiere que revise horarios?`,
          `Con gusto 😊 Ahorita el servicio disponible es ${services[0].name} (${services[0].priceLabel}). ¿Le muestro los horarios libres?`,
          `Sí 😊 Solo hay activo ${services[0].name} (${services[0].priceLabel}). ¿Revisamos qué día le queda?`,
        ], v);
      }
      if (services.length > 1) {
        const names = services.map((s) => s.name).join(' y ');
        return pick([
          `Claro 😊 Tenemos ${names}. ¿Cuál busca?`,
          `Con gusto 😊 En el catálogo están ${names}. ¿Cuál de esos necesita?`,
          `Sí 😊 Las opciones activas son ${names}. ¿Por cuál empezamos?`,
        ], v);
      }
      return pick([
        'Claro 😊 ¿Qué servicio busca? Reviso el catálogo activo para no ofrecerle algo que no esté disponible.',
        'Con gusto 😊 Dígame qué servicio necesita y lo confirmo en el catálogo activo.',
        'Claro 😊 ¿Cuál servicio le interesa? Lo verifico en el catálogo para no ofrecerle algo inactivo.',
      ], v);
    }
    case 'ask_date':
      return pick([
        'Claro 😊 ¿Qué día le acomoda? Reviso la disponibilidad real de ese día.',
        'Con gusto 😊 Dígame el día que busca y le muestro solo horarios libres.',
        'Perfecto 😊 ¿Para qué día lo revisamos? Le muestro únicamente lugares disponibles.',
      ], v);
    case 'offer_slots':
    case 'ask_reschedule_slot': {
      const slots = outcome?.slots ?? [];
      if (!slots.length) {
        return pick([
          'Ese día ya no tiene horarios libres 🙏 ¿Quiere que revise otro día?',
          'Para ese día ya no quedan lugares 🙏 ¿Le busco en otra fecha?',
          'Esa fecha ya se llenó 🙏 ¿Qué otro día le queda bien?',
        ], v);
      }
      const intro = pick([
        'Estos horarios sí están libres 😊',
        'Mire, estos lugares siguen disponibles 😊',
        'Para ese día quedan estas opciones reales 😊',
        'Le muestro solo horarios con lugar 😊',
      ], v);
      const closing = pick([
        '¿Cuál le acomoda?',
        '¿Cuál de estos prefiere?',
        '¿Qué horario le queda mejor?',
        '¿Con cuál se queda?',
      ], v + 1);
      return `${intro}\n${slots.slice(0, 6).map((s) => `• ${s.label}`).join('\n')}\n${closing}`;
    }
    case 'ask_name':
      return pick([
        facts.slotLabel
          ? `Perfecto, anoto su elección del ${facts.slotLabel} 😊 ¿Me comparte su nombre completo, por favor?`
          : 'Perfecto 😊 ¿Me comparte su nombre completo, por favor?',
        facts.slotLabel
          ? `Queda elegido el ${facts.slotLabel} 😊 ¿Cuál es su nombre completo?`
          : 'Gracias 😊 ¿Cuál es su nombre completo?',
        'Muy bien 🙏 Para registrarla bien, ¿me dice su nombre completo?',
      ], v);
    case 'ask_phone':
      return pick([
        'Gracias 🙏 ¿Cuál es su número de WhatsApp o celular?',
        'Perfecto 😊 ¿A qué celular o WhatsApp le podemos escribir?',
        'Muy bien 🙏 ¿Me comparte su número de celular, por favor?',
      ], v);
    case 'ask_email':
      return pick([
        'Listo 😊 ¿Cuál es su correo electrónico propio y válido? Lo necesitamos para enviarle la confirmación.',
        'Gracias 🙏 ¿Qué correo usa usted? Ahí le llega la confirmación de su cita.',
        'Perfecto 😊 ¿Me pasa su correo electrónico válido para enviarle los datos de la cita?',
      ], v);
    case 'ask_coverage':
      return pick([
        'Muy bien 😊 ¿Viene por RED MEDICA (gobierno o seguro) o como particular?',
        'Gracias 🙏 ¿Su cita va por RED MEDICA o la paga como particular?',
        'Perfecto 😊 ¿Tiene cobertura RED MEDICA (gobierno o seguro) o viene por su cuenta como particular?',
      ], v);
    case 'ask_visit_type':
      return pick([
        'Perfecto 🙏 ¿Es paciente recurrente o es su primera vez?',
        'Gracias 😊 ¿Ya ha venido antes o sería su primera visita?',
        'Muy bien 🙏 ¿Viene por primera vez o ya es paciente del consultorio?',
      ], v);
    case 'ask_final_confirmation': {
      const service = facts.serviceName ?? 'su servicio';
      const slot = facts.slotLabel ?? 'horario elegido';
      return pick([
        `Perfecto 😊 ¿Confirmo su cita de ${service} el ${slot} y el aviso de privacidad? Responda Sí para registrarla.`,
        `Gracias 🙏 Antes de registrarla, ¿me confirma que es ${service} el ${slot} y que acepta el aviso de privacidad?`,
        `Para dejarla guardada sin error 😊 ¿Su cita queda como ${service} el ${slot}, con el aviso de privacidad aceptado?`,
        `Casi listo 🙏 ¿Me da su sí para registrar ${service} el ${slot} y el aviso de privacidad?`,
      ], v);
    }
    case 'ask_cancel_target':
      return pick([
        'Claro 😊 ¿Me pasa la fecha y hora o el folio de la cita que quiere cancelar?',
        'Con gusto 🙏 ¿Cuál cita cancelamos? Me ayuda con su fecha y hora o el folio.',
        'Claro 😊 Para ubicarla bien, ¿me dice el folio o el día y hora de esa cita?',
      ], v);
    case 'ask_cancel_confirmation': {
      const target = facts.appointmentCode
        ? `con folio ${facts.appointmentCode}` : 'que me indicó';
      return pick([
        `Para no cancelar otra cita 🙏 ¿Confirmo la cancelación de la cita ${target}?`,
        `Antes de cancelarla 🙏 ¿Me confirma que es la cita ${target} la que quiere dar de baja?`,
        `Solo para estar segura 😊 ¿Doy de baja la cita ${target} y ninguna otra?`,
        `¿Me da su sí para cancelar únicamente la cita ${target}? 🙏`,
      ], v);
    }
    case 'ask_reschedule_target':
      return pick([
        'Claro 😊 ¿Me pasa la fecha y hora o el folio de la cita que quiere mover?',
        'Con gusto 🙏 ¿Cuál cita movemos? Me ayuda con su fecha y hora o el folio.',
        'Claro 😊 Para ubicarla bien, ¿me dice el folio o el día y hora de la cita a reagendar?',
      ], v);
    case 'ask_reschedule_confirmation': {
      const slot = facts.slotLabel ?? 'nuevo horario elegido';
      return pick([
        `Perfecto 😊 ¿Confirmo mover su cita al ${slot}?`,
        `Gracias 🙏 Antes de moverla, ¿me confirma que su nuevo horario es el ${slot}?`,
        `Para dejarla reagendada sin error 😊 ¿Su cita queda el ${slot}?`,
        `Casi listo 🙏 ¿Me da su sí para pasar su cita al ${slot}?`,
      ], v);
    }
    case 'execute_booking':
      return outcome?.ok
        ? pick([
          `Listo 😊 Su cita quedó registrada.\n📅 ${facts.slotLabel ?? ''}${outcome.appointmentCode ? `\n🎟️ Folio: ${outcome.appointmentCode}` : ''}`,
          `Ya quedó su cita 😊\n📅 ${facts.slotLabel ?? ''}${outcome.appointmentCode ? `\n🎟️ Folio: ${outcome.appointmentCode}` : ''}`,
          `Registrada 😊 Le esperamos el ${facts.slotLabel ?? 'día elegido'}.${outcome.appointmentCode ? `\n🎟️ Folio: ${outcome.appointmentCode}` : ''}`,
        ], v)
        : pick([
          'No pude registrarla ahorita 🙏 No le confirmo algo que no quedó guardado; la paso con el equipo para revisarla.',
          'Ahorita no se guardó su cita 🙏 No quiero confirmarle algo incierto; el equipo lo revisa con usted.',
          'Hubo un problema al registrarla 🙏 La paso con el equipo para que la dejen bien guardada.',
        ], v);
    case 'execute_cancel':
      return outcome?.ok
        ? pick([
          'Listo 😊 Su cita quedó cancelada.',
          'Ya quedó cancelada su cita 😊',
          'Cancelación registrada 😊 Esa cita ya no está activa.',
        ], v)
        : pick([
          'No pude cancelarla ahorita 🙏 La paso con el equipo para revisarla sin equivocarnos.',
          'Ahorita no se aplicó la cancelación 🙏 El equipo lo revisa para no cancelar otra cita.',
          'Hubo un problema al cancelarla 🙏 La paso con el equipo y le confirman por aquí.',
        ], v);
    case 'execute_reschedule':
      return outcome?.ok
        ? pick([
          `Listo 😊 Su cita quedó reagendada para el ${facts.slotLabel ?? 'nuevo horario'}.`,
          `Ya quedó movida su cita 😊 Nuevo horario: ${facts.slotLabel ?? 'el elegido'}.`,
          `Reagendada 😊 Le esperamos el ${facts.slotLabel ?? 'nuevo horario'}.`,
        ], v)
        : pick([
          'No pude moverla ahorita 🙏 Su cita sigue como estaba y la paso con el equipo para revisarla.',
          'Ahorita no se aplicó el cambio 🙏 Su horario original sigue vigente y el equipo lo revisa.',
          'Hubo un problema al reagendarla 🙏 No se movió nada; la paso con el equipo para revisarla.',
        ], v);
    case 'answer_admin':
      if (input.adminAnswer) return input.adminAnswer;
      return input.frame.primaryIntent === 'greeting'
        || input.frame.primaryIntent === 'small_talk'
        ? pick([
          'Muy bien, gracias 😊 Aquí al pendiente del consultorio. ¿Le ayudo con información o con su cita?',
          'Hola, con gusto le atiendo 😊 ¿Busca información o quiere revisar una cita?',
          'Buenas 😊 Aquí estoy para ayudarle. ¿Qué necesita revisar?',
        ], v)
        : pick([
          'Claro 😊 ¿Quiere información de servicios, horarios o ubicación?',
          'Con gusto 😊 ¿Le ayudo con servicios, precios u horarios?',
          'Claro 😊 Dígame si busca ubicación, horarios o información de servicios.',
        ], v);
    default:
      return pick([
        'Claro 😊 ¿Me ayuda diciéndome si busca información o agendar una cita?',
        'Con gusto 😊 ¿Lo suyo es información o una cita nueva?',
        'Claro 😊 ¿Quiere datos de un servicio o revisar horarios?',
      ], v);
  }
}

/**
 * Reparación tras revisor: cada intento avanza la variante, así la
 * reparación difiere del borrador rechazado (el orquestador lo verifica
 * y re-revisa con el historial real, nunca con historial vacío).
 */
export function repairCognitiveReply(input: WriterInput, attempt = 1): string {
  const variant = (
    input.decision.replyPlan.explanationVariant + Math.max(1, attempt)
  ) % 10;
  if (input.decision.replyPlan.mustNotInsist) {
    return pick([
      'Entendido 🙏 Lo dejo así y no sigo insistiendo.',
      'Claro 🙏 No le muevo nada; queda como está.',
      'Perfecto, gracias por decirme 🙏 No sigo con eso.',
      'De acuerdo 🙏 Lo dejo en pausa y no le insisto.',
    ], variant);
  }
  if (input.decision.action === 'explain_differently'
    || input.decision.action === 'clarify') {
    return pick([
      'Se lo digo en corto 😊 Nada queda agendado hasta que usted confirme al final. ¿Qué parte quiere que le aclare?',
      'En palabras simples 🙏 Primero vemos horarios libres y usted decide; nada se registra sin su sí. ¿Qué parte le explico de nuevo?',
      'Va resumido 😊 Usted elige día y hora de los lugares libres y al final confirma. ¿Dónde se atoró?',
      'Sin enredo 🙏 Yo reviso lugares reales, usted escoge y solo entonces se guarda. ¿Qué no quedó claro?',
    ], variant);
  }
  if (input.decision.action === 'answer_admin' && input.adminAnswer) {
    const prefix = pick([
      'Claro 😊 ', 'Sí, con gusto 🙏 ', 'Con gusto 😊 ', 'Claro que sí 🙏 ',
    ], variant);
    return `${prefix}${input.adminAnswer}`;
  }
  return writeCognitiveReply({
    ...input,
    decision: {
      ...input.decision,
      replyPlan: {
        ...input.decision.replyPlan,
        explanationVariant: variant,
      },
    },
  });
}
