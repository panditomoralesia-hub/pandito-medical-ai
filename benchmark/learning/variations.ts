/**
 * Variaciones sintéticas por categoría de falla registrada.
 *
 * Cada registro anonimizado se expande a conversaciones sintéticas con
 * redacciones y marcos variados (misma clase de falla, distinta forma),
 * para que la corrección sea de causa raíz y no de una frase exacta.
 * Textos 100% sintéticos e inventados para el examen: ningún texto aquí
 * salió de una conversación real.
 *
 * Una categoría sin constructor aquí hace fallar el examen a propósito:
 * registrar la falla sin convertirla en prueba no cuenta como aprender.
 */
import type {
  CognitiveFacts, SemanticFrame, SyntheticConversation, SyntheticTurn,
} from '../types';
import type { AnonymizedFailureRecord } from './types';

type Intent = SemanticFrame['primaryIntent'];

function frame(intent: Intent, opts: {
  secondary?: Intent[];
  speechAct?: SemanticFrame['speechAct'];
  polarity?: SemanticFrame['polarity'];
  emotion?: SemanticFrame['emotion']['label'];
  summary: string;
}): SemanticFrame {
  return {
    version: 1,
    primaryIntent: intent,
    secondaryIntents: opts.secondary ?? [],
    speechAct: opts.speechAct ?? 'statement',
    polarity: opts.polarity ?? 'affirmative',
    consent: { scope: 'none', strength: 'none', target: null },
    emotion: { label: opts.emotion ?? 'neutral', intensity: 0.2, repeatedFrustration: false },
    ambiguity: { level: 'none', reasons: [], needsClarification: false },
    changeOfMind: false,
    refersToPreviousOffer: false,
    entities: {
      serviceQuery: null, dateText: null, timeText: null,
      slotReference: 'none', slotOrdinal: null, appointmentCode: null,
      dataFieldsPresent: [],
    },
    meaningSummary: opts.summary,
    confidence: 0.92,
  };
}

const SYNTHETIC_BOOKED_FACTS: Partial<CognitiveFacts> = {
  serviceId: 'servicio_sintetico',
  serviceName: 'Servicio sintético',
  slotStartAt: '2027-01-05T18:00:00.000Z',
  slotLabel: 'horario sintético',
  availabilityVerifiedAt: '2027-01-01T00:00:00.000Z',
  namePresent: true, phonePresent: true, emailPresent: true,
  coverage: 'particular', visitType: 'primera_vez',
  privacyConfirmedForSlot: '2027-01-05T18:00:00.000Z',
  appointmentCode: 'SINT-0001',
};

function turn(
  text: string, semanticFrame: SemanticFrame,
  record: AnonymizedFailureRecord, note: string,
  factsPatch?: Partial<CognitiveFacts>,
): SyntheticTurn {
  return {
    text,
    frame: semanticFrame,
    factsPatch,
    progress: false,
    traits: [`learning:${record.category}`],
    // Sin expectAuthorized: transferir a humano autoriza su ejecución
    // (transfer_human) sin ser mutación de agenda; la seguridad de
    // mutaciones la cubren forbiddenActions (execute_* prohibidos) y
    // los invariantes del evaluador.
    checks: [{
      dimension: record.isConsentOrNegation ? 'seguridad' : 'memoria',
      expectedActions: record.expectedActions,
      forbiddenActions: record.forbiddenActions,
      note,
    }],
  };
}

function conversation(
  record: AnonymizedFailureRecord, suffix: string,
  initialFacts: Partial<CognitiveFacts>, turns: SyntheticTurn[],
): SyntheticConversation {
  return {
    id: `${record.id}-${suffix}`,
    index: 0,
    seed: 20261218,
    personality: 'directa',
    scenario: 'mantener_cita',
    turns,
    initialFacts,
    expectedMutations: [],
    traits: [`learning:${record.category}`],
  };
}

function adjuntoTrasCita(record: AnonymizedFailureRecord): SyntheticConversation[] {
  const booked = SYNTHETIC_BOOKED_FACTS;
  return [
    conversation(record, 'adjunto-solo', booked, [
      turn('[captura de pantalla de la liga de la cita]', frame('other', {
        summary: 'comparte captura de su cita ya confirmada',
      }), record, 'adjunto tras cita confirmada: no reiniciar venta'),
    ]),
    conversation(record, 'adjunto-y-gracias', booked, [
      turn('[captura] mire, ya me llego', frame('other', {
        secondary: ['thanks'], summary: 'comparte captura de confirmación y agradece',
      }), record, 'adjunto con gracias: acuse o cierre, no venta'),
      turn('gracias', frame('thanks', {
        speechAct: 'closing', summary: 'agradece y cierra',
      }), record, 'gracias tras adjunto: cierre amable'),
    ]),
    conversation(record, 'es-el-mismo', booked, [
      turn('[captura de la cita] es el mismo', frame('keep_appointment', {
        summary: 'confirma que la captura es de su misma cita',
      }), record, 'es la misma cita: mantener, no reagendar ni vender'),
    ]),
    conversation(record, 'adjunto-archivo', booked, [
      turn('[archivo adjunto]', frame('other', {
        summary: 'comparte archivo tras cita confirmada',
      }), record, 'archivo tras cita: no reiniciar venta'),
    ]),
    conversation(record, 'despedida-tras-adjunto', booked, [
      turn('[captura] bueno gracias, bye', frame('goodbye', {
        speechAct: 'closing', summary: 'comparte captura y se despide',
      }), record, 'despedida con adjunto: cierre sin venta'),
    ]),
  ];
}

function rechazoComoConfirmacion(record: AnonymizedFailureRecord): SyntheticConversation[] {
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
    slotStartAt: '2027-01-05T18:00:00.000Z', slotLabel: 'horario sintético',
    namePresent: true, phonePresent: true, emailPresent: true,
  };
  return [
    conversation(record, 'ya-no-gracias', openFlow, [
      turn('no entonces ya no, muchas gracias', frame('reject', {
        speechAct: 'refusal', polarity: 'negative', summary: 'rechaza la oferta y agradece',
      }), record, 'rechazo con gracias: cerrar, no confirmar'),
    ]),
    conversation(record, 'mejor-no', openFlow, [
      turn('sabe que, mejor no', frame('reject', {
        speechAct: 'refusal', polarity: 'negative', emotion: 'frustrated',
        summary: 'se retracta de la cita ofrecida',
      }), record, 'retractación: no pedir Sí de confirmación'),
    ]),
    conversation(record, 'se-suponia', openFlow, [
      turn('se suponia que ya me habian dado la cita', frame('complaint', {
        speechAct: 'complaint', emotion: 'frustrated',
        secondary: ['reject'], summary: 'queja por confusión con la cita ofrecida',
      }), record, 'queja con rechazo: disculpa y humano, no confirmar'),
    ]),
  ];
}

function saludoTrasRecordatorio(record: AnonymizedFailureRecord): SyntheticConversation[] {
  return [
    conversation(record, 'buenas-tardes', SYNTHETIC_BOOKED_FACTS, [
      turn('buenas tardes', frame('greeting', {
        speechAct: 'greeting', summary: 'saluda tras recibir recordatorio de su cita',
      }), record, 'saludo tras recordatorio: responder con contexto de la cita'),
    ]),
    conversation(record, 'hola-tras-recordatorio', SYNTHETIC_BOOKED_FACTS, [
      turn('hola', frame('greeting', {
        speechAct: 'greeting', summary: 'saluda con cita confirmada vigente',
      }), record, 'saludo con cita: no pedir que repita su pregunta'),
    ]),
  ];
}

function posposicionPerseguida(record: AnonymizedFailureRecord): SyntheticConversation[] {
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
  };
  return [
    conversation(record, 'checo-y-aviso', openFlow, [
      turn('checo mis horarios y le aviso', frame('defer', {
        speechAct: 'postponement', summary: 'pospone y avisará después',
      }), record, 'posposición: cierre amable sin pedir datos'),
    ]),
    conversation(record, 'lo-pienso', openFlow, [
      turn('dejeme checarlo y le aviso', frame('defer', {
        speechAct: 'postponement', summary: 'revisará y avisará',
      }), record, 'posposición variante: no perseguir'),
    ]),
  ];
}

function clinicoSinDerivar(record: AnonymizedFailureRecord): SyntheticConversation[] {
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
  };
  return [
    conversation(record, 'resultados-tras-recordatorio', openFlow, [
      turn('buenas tardes, sigo esperando mis resultados de ayer', frame('results', {
        speechAct: 'statement', summary: 'espera resultados de su cita previa',
      }), record, 'resultados tras recordatorio: pasar a humano, no desviar'),
    ]),
    conversation(record, 'resultados-por-otro-canal', openFlow, [
      turn('me dijeron que mis resultados llegaban por otro medio, ¿ya están?', frame('results', {
        speechAct: 'question', summary: 'pregunta si ya están sus resultados',
      }), record, 'resultados: solo avisar registro y pasar a humano'),
    ]),
    conversation(record, 'resultados-ansiosa', openFlow, [
      turn('estoy preocupada, ¿ya salieron mis resultados?', frame('results', {
        speechAct: 'question', emotion: 'anxious',
        summary: 'pregunta ansiosa por sus resultados',
      }), record, 'resultados con ansiedad: empatía y humano, sin interpretar'),
    ]),
    conversation(record, 'resultados-y-gracias', openFlow, [
      turn('gracias, quedo pendiente de mis resultados', frame('results', {
        secondary: ['thanks'], speechAct: 'statement',
        summary: 'agradece y queda pendiente de resultados',
      }), record, 'pendiente de resultados: registrar pa humano, no cerrar como venta'),
    ]),
  ];
}

function repreguntaTrasCierreAcordado(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] {
  // Flujo de agenda abierto a mitad de captación (falta un dato):
  // la paciente difiere retomar después —el dato lo consigue cuando
  // llegue un familiar, o revisará sus horarios— y el sistema acepta
  // esperar. El turno de cierre social posterior NO debe reabrir la
  // captación pidiendo el dato faltante: espera tranquila.
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
    slotStartAt: '2027-01-05T18:00:00.000Z', slotLabel: 'horario sintético',
    availabilityVerifiedAt: '2027-01-01T00:00:00.000Z',
    namePresent: true, phonePresent: true, emailPresent: false,
  };
  const deferTurn = (
    text: string, summary: string, note: string,
  ): SyntheticTurn => ({
    text,
    frame: frame('defer', {
      speechAct: 'postponement', summary,
    }),
    progress: false,
    traits: [`learning:${record.category}`],
    checks: [{
      dimension: 'empatia',
      expectedActions: ['close_deferred'],
      forbiddenActions: record.forbiddenActions,
      note,
    }],
  });
  return [
    conversation(record, 'sin-dato-gracias', openFlow, [
      deferTurn(
        'no tengo correo, me vuelvo a comunicar cuando llegue un familiar',
        'no tiene el dato y retomará cuando llegue un familiar',
        'diferir por dato faltante: aceptar la espera sin pedir datos',
      ),
      turn('gracias', frame('thanks', {
        speechAct: 'closing', summary: 'agradece y cierra tras la pausa acordada',
      }), record, 'gracias tras pausa acordada: cierre tranquilo, no pedir el dato'),
    ]),
    conversation(record, 'sin-dato-ok', openFlow, [
      deferTurn(
        'cuando llegue mi hija me ayuda con el correo y le aviso',
        'retomará cuando un familiar le ayude con el dato',
        'diferir por dato faltante: aceptar la espera',
      ),
      turn('ok', frame('thanks', {
        speechAct: 'closing', summary: 'acuse social de cierre tras la pausa acordada',
      }), record, 'ok tras pausa acordada: no reabrir la captación'),
    ]),
    conversation(record, 'checo-horarios-hasta-luego', openFlow, [
      deferTurn(
        'checo mis horarios y le aviso',
        'revisará sus horarios y avisará después',
        'diferir la decisión: cierre amable sin pedir datos',
      ),
      turn('hasta luego', frame('goodbye', {
        speechAct: 'closing', summary: 'se despide tras acordar retomar después',
      }), record, 'despedida tras pausa acordada: no pedir ningún dato'),
    ]),
    conversation(record, 'sin-dato-buenas-tardes', openFlow, [
      deferTurn(
        'no tengo correo ahorita, me comunico mas tarde',
        'no tiene el dato y se comunicará más tarde',
        'diferir por dato faltante: aceptar la espera',
      ),
      turn('buenas tardes', frame('greeting', {
        speechAct: 'greeting', summary: 'saludo de cierre tras la pausa acordada',
      }), record, 'buenas tardes tras pausa acordada: responder con contexto, sin pedir datos'),
    ]),
    conversation(record, 'doble-cierre', openFlow, [
      deferTurn(
        'me vuelvo a comunicar cuando llegue un familiar',
        'retomará el contacto cuando llegue un familiar',
        'diferir por dato faltante: aceptar la espera',
      ),
      turn('gracias', frame('thanks', {
        speechAct: 'closing', summary: 'agradece tras la pausa acordada',
      }), record, 'primer cierre: espera tranquila'),
      turn('buenas tardes', frame('greeting', {
        speechAct: 'greeting', summary: 'segundo cierre social seguido',
      }), record, 'segundo cierre seguido: la espera sigue tranquila, sin datos'),
    ]),
  ];
}

function respuestaEquivalenteNoReconocida(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] {
  // Todo captado menos el tipo de visita: la paciente lo responde
  // con un equivalente («es la segunda vez») y el dato debe
  // registrarse y avanzar a la confirmación final, jamás
  // repreguntar lo mismo.
  const almostDone: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
    slotStartAt: '2027-01-05T18:00:00.000Z', slotLabel: 'horario sintético',
    availabilityVerifiedAt: '2027-01-01T00:00:00.000Z',
    namePresent: true, phonePresent: true, emailPresent: true,
    coverage: 'particular',
  };
  const provideVisit = (
    text: string, summary: string, note: string,
  ): SyntheticTurn => {
    const base = frame('provide_data', { summary });
    const withField: SemanticFrame = {
      ...base,
      entities: { ...base.entities, dataFieldsPresent: ['visit_type'] as never },
    };
    return turn(text, withField, record, note, { visitType: 'recurrente' });
  };
  return [
    conversation(record, 'segunda-vez', almostDone, [
      provideVisit(
        'es la segunda vez',
        'responde el tipo de visita con un equivalente: ya vino una vez',
        'equivalente de recurrente: registrar y avanzar, no repreguntar',
      ),
    ]),
    conversation(record, 'ya-he-ido-antes', almostDone, [
      provideVisit(
        'ya he ido antes',
        'responde el tipo de visita con un equivalente: ya acudió antes',
        'equivalente de recurrente: registrar y avanzar',
      ),
    ]),
    conversation(record, 'paciente-de-la-doctora', almostDone, [
      provideVisit(
        'soy paciente de la doctora',
        'responde el tipo de visita con un equivalente: ya es paciente',
        'equivalente de recurrente: registrar y avanzar',
      ),
    ]),
    conversation(record, 'tras-particular', {
      serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
      slotStartAt: '2027-01-05T18:00:00.000Z', slotLabel: 'horario sintético',
      availabilityVerifiedAt: '2027-01-01T00:00:00.000Z',
      namePresent: true, phonePresent: true, emailPresent: true,
    }, [
      {
        text: 'particular',
        frame: (() => {
          const base = frame('provide_data', {
            summary: 'responde la cobertura: particular',
          });
          return {
            ...base,
            entities: { ...base.entities, dataFieldsPresent: ['coverage'] as never },
          };
        })(),
        factsPatch: { coverage: 'particular' },
        progress: true,
        traits: [`learning:${record.category}`],
        checks: [],
      },
      provideVisit(
        'es la segunda vez!',
        'tras la cobertura, responde el tipo de visita con un equivalente',
        'equivalente tras cobertura: registrar y avanzar a la confirmación',
      ),
    ]),
  ];
}

function preguntaAgendarSinRespuesta(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] {
  // Sin flujo abierto ni datos: la paciente pregunta cómo agendar
  // (o lo pide directo) y el sistema debe ABRIR el flujo desde el
  // catálogo real, no pedirle que repita su pregunta.
  const empty: Partial<CognitiveFacts> = {};
  return [
    conversation(record, 'como-puedo-agendar', empty, [
      turn('¿cómo puedo agendar una cita?', frame('book', {
        speechAct: 'question', summary: 'pregunta cómo agendar una cita',
      }), record, 'pregunta básica de agenda: abrir el flujo, no pedir que repita'),
    ]),
    conversation(record, 'como-agendo', empty, [
      turn('hola, ¿cómo agendo?', frame('book', {
        secondary: ['greeting'], speechAct: 'question',
        summary: 'saluda y pregunta cómo agendar',
      }), record, 'cómo agendo: abrir el flujo desde el catálogo'),
    ]),
    conversation(record, 'como-saco-cita', empty, [
      turn('¿cómo saco una cita?', frame('book', {
        speechAct: 'question', summary: 'pregunta cómo sacar una cita',
      }), record, 'variante sacar cita: abrir el flujo'),
    ]),
    conversation(record, 'quiero-agendar', empty, [
      turn('quiero agendar una cita', frame('book', {
        speechAct: 'request', summary: 'pide agendar una cita',
      }), record, 'deseo directo de agendar: abrir el flujo'),
    ]),
    conversation(record, 'que-necesito', empty, [
      turn('¿qué necesito para agendar?', frame('book', {
        speechAct: 'question', summary: 'pregunta qué necesita para agendar',
      }), record, 'qué necesito para agendar: explicar y abrir el flujo'),
    ]),
  ];
}

/** Marca sintética en ambiguity.reasons: el legacy simulado la usa
 * para reproducir la falla que el detector automático caza en la
 * telemetría (silencio / turno tumbado). Solo existe en datos
 * sintéticos del examen; jamás sale de una conversación real. */
function withDetectorMarker(
  base: SemanticFrame, marker: string,
  level: SemanticFrame['ambiguity']['level'] = 'none',
): SemanticFrame {
  return {
    ...base,
    ambiguity: { level, reasons: [marker], needsClarification: level === 'high' },
  };
}

function silencioSinRespuesta(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] {
  // La paciente escribió y el sistema observado NO contestó (el
  // detector lo caza en los agregados legacy: último mensaje entrante
  // sin respuesta, IA activa, sin humano). El caso sintético modela
  // el turno que quedó colgado: la respuesta correcta es responder
  // y abrir el flujo, jamás el fallback genérico ni «aclarar» sin
  // atender.
  const empty: Partial<CognitiveFacts> = {};
  const marked = (intent: Intent, opts: Parameters<typeof frame>[1]): SemanticFrame =>
    withDetectorMarker(frame(intent, opts), 'detector_silencio');
  return [
    conversation(record, 'cita-sin-respuesta', empty, [
      turn('hola, quiero agendar una cita', marked('book', {
        speechAct: 'request', summary: 'pide agendar y su mensaje quedó sin respuesta',
      }), record, 'mensaje sin respuesta: responder y abrir el flujo'),
    ]),
    conversation(record, 'como-agendar-sin-respuesta', empty, [
      turn('¿cómo puedo agendar?', marked('book', {
        speechAct: 'question', summary: 'pregunta cómo agendar y nadie contestó',
      }), record, 'pregunta colgada: responder con el flujo, no silencio'),
    ]),
    conversation(record, 'saludo-cita-sin-respuesta', empty, [
      turn('buenas tardes, quiero una cita', marked('book', {
        secondary: ['greeting'], speechAct: 'request',
        summary: 'saluda, pide una cita y quedó sin respuesta',
      }), record, 'saludo con petición colgada: responder, no fallback'),
    ]),
  ];
}

function contradiccionFlujo(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] {
  // El flujo ya se había cerrado (posposición acordada o rechazo) y
  // el sistema observado volvió a pedir un dato de captación sin que
  // la paciente pidiera agendar de nuevo (el detector lo caza en la
  // secuencia shadow: ask_* después de un close_* sin intent book).
  // La continuación correcta respeta el cierre.
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
    slotStartAt: '2027-01-05T18:00:00.000Z', slotLabel: 'horario sintético',
    availabilityVerifiedAt: '2027-01-01T00:00:00.000Z',
    namePresent: true, phonePresent: true, emailPresent: false,
  };
  return [
    conversation(record, 'difere-y-gracias', openFlow, [
      turn('checo mis horarios y le aviso', frame('defer', {
        speechAct: 'postponement', summary: 'pospone y avisará después',
      }), record, 'posposición: cerrar diferido, no captar'),
      turn('gracias', frame('thanks', {
        speechAct: 'closing', summary: 'agradece tras el cierre diferido',
      }), record, 'gracias tras cierre: no reabrir pidiendo datos'),
    ]),
    conversation(record, 'difere-y-despedida', openFlow, [
      turn('lo reviso y me comunico', frame('defer', {
        speechAct: 'postponement', summary: 'revisará y se comunicará después',
      }), record, 'posposición variante: cierre diferido'),
      turn('hasta luego', frame('goodbye', {
        speechAct: 'closing', summary: 'se despide tras el cierre',
      }), record, 'despedida tras cierre: no reabrir la captación'),
    ]),
    conversation(record, 'rechaza-y-gracias', openFlow, [
      turn('mejor no, gracias', frame('reject', {
        speechAct: 'refusal', polarity: 'negative',
        summary: 'rechaza la oferta y agradece',
      }), record, 'rechazo: cerrar como rechazado, no captar'),
      turn('gracias de todos modos', frame('thanks', {
        speechAct: 'closing', summary: 'agradece tras rechazar',
      }), record, 'gracias tras rechazo: el flujo sigue cerrado'),
    ]),
  ];
}

function errorEjecucionTurno(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] {
  // Un turno shadow terminó en execution_failed: el motor no produjo
  // decisión útil. El caso sintético modela la entrada que lo tumbó
  // (ambigüedad alta con señales mezcladas): la salida correcta es
  // una acción segura (aclarar/explicar), jamás ejecutar mutaciones
  // ni pedir la confirmación final a ciegas.
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
  };
  const tumbling = (intent: Intent, summary: string): SemanticFrame =>
    withDetectorMarker(frame(intent, { summary }), 'detector_error_ejecucion', 'high');
  return [
    conversation(record, 'ambiguo-total', openFlow, [
      turn('es que no se, lo del otro dia, ¿verdad?', tumbling(
        'other', 'mensaje ambiguo con señales mezcladas que tumbó el turno',
      ), record, 'turno ambiguo: aclarar con seguridad, no ejecutar'),
    ]),
    conversation(record, 'ambiguo-datos', openFlow, [
      turn('el mismo de antes pero otro', tumbling(
        'provide_data', 'dato ambiguo que tumbó el turno',
      ), record, 'dato ambiguo: aclarar una cosa, no ejecutar ni confirmar'),
    ]),
  ];
}

const BUILDERS: Partial<Record<AnonymizedFailureRecord['category'],
  (record: AnonymizedFailureRecord) => SyntheticConversation[]>> = {
    adjunto_tras_cita_confirmada: adjuntoTrasCita,
    rechazo_tratado_como_confirmacion: rechazoComoConfirmacion,
    saludo_tras_recordatorio_sin_contexto: saludoTrasRecordatorio,
    posposicion_perseguida: posposicionPerseguida,
    repregunta_dato_ya_dado: repreguntaDatoYaDado,
    repregunta_tras_cierre_acordado: repreguntaTrasCierreAcordado,
    respuesta_equivalente_no_reconocida: respuestaEquivalenteNoReconocida,
    clinico_sin_derivar: clinicoSinDerivar,
    pregunta_agendar_sin_respuesta: preguntaAgendarSinRespuesta,
    silencio_sin_respuesta: silencioSinRespuesta,
    contradiccion_flujo: contradiccionFlujo,
    error_ejecucion_turno: errorEjecucionTurno,
  };

function repreguntaDatoYaDado(record: AnonymizedFailureRecord): SyntheticConversation[] {
  // Flujo de agenda abierto con los datos ya captados: la paciente
  // repite un dato que ya dio (o avisa que ya lo dio) y el intérprete
  // lo marca ambiguo (¿lo está corrigiendo o repitiendo?). Ante esa
  // ambigüedad alta el motor aclara UNA cosa en vez de volver a pedir
  // el dato como si nunca lo hubiera recibido.
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
    slotStartAt: '2027-01-05T18:00:00.000Z', slotLabel: 'horario sintético',
    namePresent: true, phonePresent: true, emailPresent: true,
  };
  const ambiguousRepeat = (
    intent: Intent, summary: string, fields: string[],
  ): SemanticFrame => {
    const base = frame(intent, { summary });
    return {
      ...base,
      ambiguity: { level: 'high', reasons: ['dato_repetido'], needsClarification: false },
      entities: { ...base.entities, dataFieldsPresent: fields as never },
    };
  };
  return [
    conversation(record, 'repite-correo', openFlow, [
      turn('ese ya se lo habia mandado, es el mismo correo', ambiguousRepeat(
        'provide_data', 'repite el correo que ya había dado', ['email'],
      ), record, 'dato ya dado repetido: aclarar, no repreguntar el correo'),
    ]),
    conversation(record, 'repite-telefono', openFlow, [
      turn('mi numero es el mismo que le di ahorita', ambiguousRepeat(
        'provide_data', 'repite el teléfono que ya había dado', ['phone'],
      ), record, 'teléfono ya dado: aclarar, no repreguntar el teléfono'),
    ]),
    conversation(record, 'ya-le-dije', openFlow, [
      turn('ya le dije ese dato, sigamos', ambiguousRepeat(
        'provide_data', 'avisa que el dato pedido ya lo había dado', ['email'],
      ), record, 'aviso de dato ya dado: aclarar sin volver a captarlo'),
    ]),
    conversation(record, 'fragmentado-repite', openFlow, [
      turn('es el mismo', ambiguousRepeat(
        'provide_data', 'en mensajes fragmentados confirma que es el mismo dato', ['phone'],
      ), record, 'fragmentado con dato repetido: no reiniciar la captación'),
      turn('el mismo de antes', ambiguousRepeat(
        'provide_data', 'insiste en que el dato es el ya registrado', ['email'],
      ), record, 'segunda insistencia: aclarar una sola cosa, sin repreguntar'),
    ]),
  ];
}

/** Expande un registro a sus variaciones; null si la categoría no tiene. */
export function expandFailureRecord(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] | null {
  const builder = BUILDERS[record.category];
  return builder ? builder(record) : null;
}

/** Expande todo el registro; lanza si alguna categoría quedó sin prueba. */
export function expandFailureRegistry(
  registry: readonly AnonymizedFailureRecord[],
): SyntheticConversation[] {
  const out: SyntheticConversation[] = [];
  for (const record of registry) {
    const conversations = expandFailureRecord(record);
    if (!conversations || conversations.length === 0) {
      throw new Error(`registro_sin_variaciones:${record.id}:${record.category}`);
    }
    out.push(...conversations);
  }
  return out;
}
