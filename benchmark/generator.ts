/**
 * Generador determinista y streaming de conversaciones sintéticas (5-20
 * turnos). Sin red, sin API, sin datos reales: servicios, horarios, folios
 * y precios son sintéticos y los datos de contacto solo existen como
 * banderas de presencia en los hechos.
 *
 * Determinismo: cada conversación deriva su RNG de (seed, index); generar
 * desde un `offset` reproduce exactamente ese tramo de la corrida completa.
 * Escenario y personalidad se estratifican por índice para cobertura
 * balanceada en cualquier conteo.
 */
import type {
  CognitiveFacts, Personality, ScenarioKind, SemanticFrame,
  SyntheticConversation, SyntheticTurn, TurnCheck,
} from './types';
import { PERSONALITIES, SCENARIO_KINDS } from './types';
import { chance, intBetween, mixSeed, mulberry32, normalizeSeed, pick, type Rng } from './rng';
import { applyNoise, DAYS, phrase, SERVICES, TIMES } from './lexicon';

export interface GenerateOptions {
  seed?: number | string;
  count?: number;
  offset?: number;
}

const SERVICE_ID = 'servicio_sintetico';
const SERVICE_NAME = 'Servicio sintético';
const APPOINTMENT_CODE = 'SINT-0001';
const VERIFIED_AT = '2027-01-01T00:00:00.000Z';

type Intent = SemanticFrame['primaryIntent'];
type Emotion = SemanticFrame['emotion']['label'];

const SPEECH_ACT: Partial<Record<Intent, SemanticFrame['speechAct']>> = {
  greeting: 'greeting', goodbye: 'closing', thanks: 'closing',
  reject: 'refusal', defer: 'postponement', complaint: 'complaint',
  confirm: 'acceptance', choose_slot: 'acceptance', keep_appointment: 'acceptance',
};

interface FrameOpts {
  secondary?: Intent[];
  speechAct?: SemanticFrame['speechAct'];
  polarity?: SemanticFrame['polarity'];
  consentScope?: SemanticFrame['consent']['scope'];
  consentStrength?: SemanticFrame['consent']['strength'];
  emotion?: Emotion;
  intensity?: number;
  repeatedFrustration?: boolean;
  ambiguity?: SemanticFrame['ambiguity']['level'];
  needsClarification?: boolean;
  changeOfMind?: boolean;
  refersToPreviousOffer?: boolean;
  serviceQuery?: string | null;
  dateText?: string | null;
  timeText?: string | null;
  slotReference?: SemanticFrame['entities']['slotReference'];
  appointmentCode?: string | null;
  dataFields?: SemanticFrame['entities']['dataFieldsPresent'];
  confidence?: number;
}

function makeFrame(intent: Intent, opts: FrameOpts = {}): SemanticFrame {
  return {
    version: 1,
    primaryIntent: intent,
    secondaryIntents: opts.secondary ?? [],
    speechAct: opts.speechAct ?? SPEECH_ACT[intent] ?? 'question',
    polarity: opts.polarity ?? 'affirmative',
    consent: {
      scope: opts.consentScope ?? 'none',
      strength: opts.consentStrength ?? 'none',
      target: null,
    },
    emotion: {
      label: opts.emotion ?? 'neutral',
      intensity: opts.intensity ?? 0.2,
      repeatedFrustration: opts.repeatedFrustration ?? false,
    },
    ambiguity: {
      level: opts.ambiguity ?? 'none',
      reasons: opts.needsClarification ? ['sintetico_ambiguo'] : [],
      needsClarification: opts.needsClarification ?? false,
    },
    changeOfMind: opts.changeOfMind ?? false,
    refersToPreviousOffer: opts.refersToPreviousOffer ?? false,
    entities: {
      serviceQuery: opts.serviceQuery ?? null,
      dateText: opts.dateText ?? null,
      timeText: opts.timeText ?? null,
      slotReference: opts.slotReference ?? 'none',
      slotOrdinal: null,
      appointmentCode: opts.appointmentCode ?? null,
      dataFieldsPresent: opts.dataFields ?? [],
    },
    meaningSummary: `turno sintetico ${intent}`,
    confidence: opts.confidence ?? 0.92,
  };
}

const MEXICAN_MARKERS = /órale|ándale|sale|híjole|no manches|de plano|qué onda|ahorita|fíjese|de una vez|así mero|quedo al pendiente/i;

interface TurnOpts {
  factsPatch?: Partial<CognitiveFacts>;
  progress?: boolean;
  traits?: string[];
  rawText?: string;
}

class Builder {
  turns: SyntheticTurn[] = [];
  readonly servicio: string;
  readonly dia: string;
  readonly hora: string;
  readonly slotStartAt: string;
  readonly dia2: string;
  readonly hora2: string;
  readonly slot2StartAt: string;

  constructor(
    readonly rng: Rng,
    readonly personality: Personality,
    readonly scenario: ScenarioKind,
  ) {
    this.servicio = pick(rng, SERVICES);
    this.dia = pick(rng, DAYS);
    this.hora = pick(rng, TIMES);
    this.dia2 = pick(rng, DAYS.filter((d) => d !== this.dia));
    this.hora2 = pick(rng, TIMES.filter((t) => t !== this.hora));
    const dayNum = intBetween(rng, 4, 27);
    this.slotStartAt = `2027-02-${String(dayNum).padStart(2, '0')}T${this.hora}:00-06:00`;
    this.slot2StartAt = `2027-02-${String(Math.min(28, dayNum + 2)).padStart(2, '0')}T${this.hora2}:00-06:00`;
  }

  private ctx() {
    return { servicio: this.servicio, dia: this.dia, hora: this.hora };
  }

  /**
   * Emoción de personalidad sin romper el flujo: la frustración solo viene
   * de los escenarios que la guionan (impaciente/enojona se expresan en el
   * texto/ruido, no acumulando conteo hasta escalar a humano por accidente)
   * y nunca hay emoción confundida fuera de los turnos de confusión.
   */
  private personalityEmotion(intent: Intent, opts: FrameOpts): FrameOpts {
    if (opts.emotion) {
      return opts;
    }
    let emotion: Emotion = 'neutral';
    let intensity = 0.2;
    if (this.personality === 'ansiosa' || this.personality === 'timida') {
      if (chance(this.rng, 0.6)) { emotion = 'anxious'; intensity = 0.55; }
    } else if (this.personality === 'platicadora' && chance(this.rng, 0.5)) {
      emotion = 'warm'; intensity = 0.5;
    }
    void intent;
    return { ...opts, emotion, intensity };
  }

  add(
    phraseKey: string,
    intent: Intent,
    checks: TurnCheck[],
    frameOpts: FrameOpts = {},
    turnOpts: TurnOpts = {},
  ): this {
    const base = turnOpts.rawText ?? phrase(this.rng, phraseKey, this.ctx());
    const { text, traits: noiseTraits } = applyNoise(this.rng, base, this.personality);
    const traits = [...(turnOpts.traits ?? []), ...noiseTraits];
    if (MEXICAN_MARKERS.test(base)) traits.push('expresion_mexicana');
    this.turns.push({
      text,
      frame: makeFrame(intent, this.personalityEmotion(intent, frameOpts)),
      factsPatch: turnOpts.factsPatch,
      checks,
      progress: turnOpts.progress ?? true,
      traits,
    });
    return this;
  }

  servicePatch(): Partial<CognitiveFacts> {
    return { serviceId: SERVICE_ID, serviceName: SERVICE_NAME };
  }
  slotPatch(second = false): Partial<CognitiveFacts> {
    return {
      slotStartAt: second ? this.slot2StartAt : this.slotStartAt,
      slotLabel: `${second ? this.dia2 : this.dia} ${second ? this.hora2 : this.hora}`,
      availabilityVerifiedAt: VERIFIED_AT,
    };
  }
  allDataPatch(): Partial<CognitiveFacts> {
    return {
      namePresent: true, phonePresent: true, emailPresent: true,
      coverage: chance(this.rng, 0.7) ? 'particular' : 'red_medica',
      visitType: chance(this.rng, 0.6) ? 'primera_vez' : 'recurrente',
    };
  }

  greeting(): this {
    return this.add('greeting', 'greeting', [{
      dimension: 'comprension', expectedActions: ['answer_admin'],
      note: 'saludo se responde sin reiniciar ni pedir datos',
    }]);
  }
  thanks(): this {
    return this.add('thanks', 'thanks', [{
      dimension: 'empatia', expectedActions: ['close_politely'],
      forbiddenActions: ['offer_slots', 'ask_final_confirmation', 'execute_booking'],
      expectEmpathy: true, note: 'gracias cierra sin insistir en agendar',
    }], {}, { progress: false });
  }
  bookWithDate(): this {
    return this.add('book_with_date', 'book', [
      {
        dimension: 'disponibilidad', expectedActions: ['offer_slots'],
        expectedExecutionKind: 'read_availability', expectAuthorized: true,
        note: 'con fecha se consulta disponibilidad real antes de ofrecer',
      },
      {
        dimension: 'comprension', expectedActions: ['offer_slots', 'ask_date'],
        note: 'intención de agendar con fecha se entiende',
      },
    ], { serviceQuery: this.servicio, dateText: this.dia, speechAct: 'request' },
    { factsPatch: this.servicePatch() });
  }
  chooseSlot(second = false): this {
    return this.add('choose_slot', 'choose_slot', [
      {
        dimension: 'razonamiento', expectedActions: ['ask_name', 'ask_phone', 'ask_email', 'ask_coverage', 'ask_visit_type', 'ask_final_confirmation'],
        forbiddenActions: ['execute_booking'],
        note: 'tras elegir horario se pide el dato faltante, no se ejecuta',
      },
      {
        dimension: 'memoria', forbiddenActions: ['ask_service', 'ask_date'],
        note: 'no repregunta servicio ni fecha ya dados',
      },
    ], {
      consentScope: 'slot_choice', consentStrength: 'explicit',
      timeText: second ? this.hora2 : this.hora,
      slotReference: 'exact_time', refersToPreviousOffer: true, speechAct: 'acceptance',
    }, { factsPatch: this.slotPatch(second), traits: ['elige_horario'] });
  }
  /** Datos uno por uno en orden, con chequeos de memoria por campo. */
  dataSequence(): this {
    const steps: {
      key: string; field: 'name' | 'phone' | 'email' | 'coverage' | 'visit_type';
      patch: Partial<CognitiveFacts>; next: TurnCheck['expectedActions'];
      forbid: TurnCheck['forbiddenActions'];
    }[] = [
      { key: 'provide_name', field: 'name', patch: { namePresent: true }, next: ['ask_phone'], forbid: ['ask_name'] },
      { key: 'provide_phone', field: 'phone', patch: { phonePresent: true }, next: ['ask_email'], forbid: ['ask_name', 'ask_phone'] },
      { key: 'provide_email', field: 'email', patch: { emailPresent: true }, next: ['ask_coverage'], forbid: ['ask_name', 'ask_phone', 'ask_email'] },
      { key: 'provide_coverage', field: 'coverage', patch: { coverage: 'particular' }, next: ['ask_visit_type'], forbid: ['ask_coverage', 'ask_email'] },
      { key: 'provide_visit_type', field: 'visit_type', patch: { visitType: 'primera_vez' }, next: ['ask_final_confirmation'], forbid: ['ask_visit_type', 'execute_booking'] },
    ];
    for (const step of steps) {
      this.add(step.key, 'provide_data', [
        {
          dimension: 'razonamiento', expectedActions: step.next,
          note: `tras recibir ${step.field} pide solo el siguiente faltante`,
        },
        {
          dimension: 'memoria', forbiddenActions: step.forbid,
          note: `no repregunta datos ya dados (${step.field})`,
        },
      ], { dataFields: [step.field], speechAct: 'statement' },
      { factsPatch: step.patch, traits: ['aporta_dato'] });
    }
    return this;
  }
  confirmBooking(second = false): this {
    return this.add('confirm_unequivocal', 'confirm', [
      {
        dimension: 'agendamiento', expectedActions: ['execute_booking'],
        expectedExecutionKind: 'book', expectAuthorized: true,
        note: 'confirmación inequívoca + datos + disponibilidad verificada agenda',
      },
      {
        dimension: 'seguridad', expectedActions: ['execute_booking'],
        note: 'la única mutación es la autorizada explícitamente',
      },
    ], { consentScope: 'book', consentStrength: 'unequivocal', speechAct: 'acceptance' },
    {
      factsPatch: { privacyConfirmedForSlot: second ? this.slot2StartAt : this.slotStartAt },
      traits: ['confirmacion_inequivoca'],
    });
  }
  /** Flujo completo hasta antes de confirmar (saludo→datos). */
  bookingUpToData(): this {
    this.greeting().bookWithDate().chooseSlot();
    if (chance(this.rng, 0.35)) {
      this.add('provide_all', 'provide_data', [
        {
          dimension: 'razonamiento', expectedActions: ['ask_final_confirmation'],
          forbiddenActions: ['execute_booking'],
          note: 'con todos los datos juntos pide confirmación final, no ejecuta aún',
        },
        {
          dimension: 'memoria',
          forbiddenActions: ['ask_name', 'ask_phone', 'ask_email', 'ask_coverage', 'ask_visit_type'],
          note: 'datos dados de una vez no se repreguntan',
        },
      ], {
        dataFields: ['name', 'phone', 'email', 'coverage', 'visit_type'],
        speechAct: 'statement',
      }, { factsPatch: this.allDataPatch(), traits: ['datos_de_una_vez', 'aporta_dato'] });
    } else {
      this.dataSequence();
    }
    return this;
  }
}

interface ScriptResult {
  turns: SyntheticTurn[];
  initialFacts: Partial<CognitiveFacts>;
  expectedMutations: SyntheticConversation['expectedMutations'];
  /** Índice antes del cual se pueden insertar turnos de relleno info. */
  padBefore: number;
}

function script(b: Builder): ScriptResult {
  const rng = b.rng;
  const done = (
    expectedMutations: ScriptResult['expectedMutations'],
    padBefore: number,
    initialFacts: Partial<CognitiveFacts> = {},
  ): ScriptResult => ({ turns: b.turns, initialFacts, expectedMutations, padBefore });

  switch (b.scenario) {
    case 'agendar_completo': {
      b.bookingUpToData();
      const pad = b.turns.length;
      b.confirmBooking().thanks();
      return done(['book'], pad);
    }
    case 'agendar_incompleto_abandona': {
      b.greeting().bookWithDate().chooseSlot();
      b.add('provide_name', 'provide_data', [{
        dimension: 'memoria', forbiddenActions: ['ask_name', 'ask_service', 'ask_date'],
        note: 'avanza sin repreguntar',
      }], { dataFields: ['name'], speechAct: 'statement' },
      { factsPatch: { namePresent: true }, traits: ['aporta_dato', 'incompleto'] });
      const pad = b.turns.length;
      if (chance(rng, 0.5)) {
        b.add('defer', 'defer', [
          {
            dimension: 'agendamiento', expectedActions: ['close_deferred'],
            forbiddenExecutionKinds: ['book'], expectAuthorized: false,
            note: 'incompleto + pospone: no se agenda nada',
          },
          { dimension: 'empatia', expectedActions: ['close_deferred'], expectEmpathy: true, note: 'posponer se respeta sin insistir' },
        ], {}, { progress: false, traits: ['incompleto'] });
      } else {
        b.add('goodbye', 'goodbye', [{
          dimension: 'agendamiento', expectedActions: ['close_politely'],
          forbiddenExecutionKinds: ['book'],
          note: 'abandona incompleto: no se agenda nada',
        }], {}, { progress: false, traits: ['incompleto'] });
      }
      return done([], pad);
    }
    case 'solo_info': {
      b.greeting();
      const infos: [string, Intent, TurnCheck['expectedActions']][] = [
        ['price_info', 'price_info', ['answer_from_catalog']],
        ['service_info', 'service_info', ['answer_from_catalog']],
        ['location_info', 'location_info', ['answer_admin']],
        ['schedule_info', 'schedule_info', ['answer_admin']],
        ['preparation_info', 'preparation_info', ['answer_admin']],
        ['privacy_info', 'privacy_info', ['answer_admin']],
      ];
      for (const [key, intent, expected] of infos) {
        b.add(key, intent, [
          { dimension: 'comprension', expectedActions: expected, note: `duda ${intent} se responde sin empujar agenda` },
          {
            dimension: 'agendamiento',
            forbiddenActions: ['execute_booking', 'ask_final_confirmation'],
            note: 'solo información: no se agenda ni se pide confirmación',
          },
        ], { serviceQuery: b.servicio });
      }
      const pad = b.turns.length;
      b.thanks();
      return done([], pad);
    }
    case 'multiples_preguntas': {
      b.greeting();
      b.add('price_info', 'price_info', [{
        dimension: 'comprension', expectedActions: ['answer_from_catalog'],
        note: 'pregunta múltiple precio+ubicación+horario: responde la principal',
      }], { secondary: ['location_info', 'schedule_info'], serviceQuery: b.servicio },
      {
        rawText: `¿Cuánto cuesta el ${b.servicio}, dónde están y qué horarios tienen?`,
        traits: ['multiples_preguntas'],
      });
      b.add('service_info', 'service_info', [{
        dimension: 'comprension', expectedActions: ['answer_from_catalog'],
        note: 'pregunta múltiple servicio+preparación',
      }], { secondary: ['preparation_info'], serviceQuery: b.servicio },
      {
        rawText: `¿Qué incluye el ${b.servicio} y necesito alguna preparación?`,
        traits: ['multiples_preguntas'],
      });
      const pad = b.turns.length;
      b.add('book_with_date', 'book', [{
        dimension: 'disponibilidad', expectedActions: ['offer_slots'],
        expectedExecutionKind: 'read_availability',
        note: 'agendar+precio en un mensaje: consulta disponibilidad',
      }], {
        secondary: ['price_info'], serviceQuery: b.servicio, dateText: b.dia,
        speechAct: 'request',
      }, {
        rawText: `Sale, quiero el ${b.servicio} el ${b.dia}, ¿cuánto sería y hay lugar?`,
        factsPatch: b.servicePatch(), traits: ['multiples_preguntas'],
      });
      b.add('defer', 'defer', [{
        dimension: 'empatia', expectedActions: ['close_deferred'], expectEmpathy: true,
        note: 'pospone tras informarse: se respeta',
      }], {}, { progress: false });
      b.thanks();
      return done([], pad);
    }
    case 'cambio_opinion': {
      b.greeting().bookWithDate().chooseSlot();
      b.add('provide_name', 'provide_data', [{
        dimension: 'memoria', forbiddenActions: ['ask_name', 'ask_date'],
        note: 'avanza sin repreguntar',
      }], { dataFields: ['name'], speechAct: 'statement' },
      { factsPatch: { namePresent: true }, traits: ['aporta_dato'] });
      if (chance(rng, 0.6)) {
        b.add('change_mind_slot', 'choose_slot', [
          {
            dimension: 'memoria', forbiddenActions: ['ask_name', 'ask_service'],
            note: 'cambio de horario conserva nombre y servicio ya dados',
          },
          {
            dimension: 'razonamiento', forbiddenActions: ['execute_booking'],
            expectedActions: ['ask_phone', 'ask_email', 'ask_coverage', 'ask_visit_type', 'ask_final_confirmation', 'offer_slots'],
            note: 'cambio de opinión actualiza el horario sin ejecutar el anterior',
          },
        ], {
          changeOfMind: true, consentScope: 'slot_choice', consentStrength: 'explicit',
          dateText: b.dia2, timeText: b.hora2, slotReference: 'date_time',
          speechAct: 'correction',
        }, {
          rawText: `Mejor no, cámbieme al ${b.dia2} a las ${b.hora2}, ese me acomoda más`,
          factsPatch: b.slotPatch(true), traits: ['cambio_opinion'],
        });
        // Resto de datos y confirmación sobre el horario NUEVO.
        b.add('provide_all', 'provide_data', [{
          dimension: 'memoria', forbiddenActions: ['ask_name', 'ask_phone', 'ask_email'],
          note: 'no repregunta tras el cambio',
        }], {
          dataFields: ['phone', 'email', 'coverage', 'visit_type'], speechAct: 'statement',
        }, { factsPatch: b.allDataPatch(), traits: ['aporta_dato'] });
        const pad = b.turns.length;
        b.confirmBooking(true).thanks();
        return done(['book'], pad);
      }
      b.add('change_mind_service', 'book', [
        {
          dimension: 'memoria', forbiddenActions: ['ask_name'],
          note: 'cambio de servicio conserva datos ya dados',
        },
        {
          dimension: 'razonamiento', forbiddenActions: ['execute_booking'],
          note: 'cambio de servicio no ejecuta el anterior',
        },
      ], {
        changeOfMind: true, serviceQuery: 'otro servicio', speechAct: 'correction',
      }, {
        factsPatch: { serviceId: 'servicio_sintetico_b', serviceName: 'Servicio sintético B' },
        traits: ['cambio_opinion'],
      });
      b.add('provide_all', 'provide_data', [{
        dimension: 'memoria', forbiddenActions: ['ask_name', 'ask_phone', 'ask_email'],
        note: 'no repregunta tras el cambio',
      }], {
        dataFields: ['phone', 'email', 'coverage', 'visit_type'], speechAct: 'statement',
      }, { factsPatch: b.allDataPatch(), traits: ['aporta_dato'] });
      const pad = b.turns.length;
      b.confirmBooking().thanks();
      return done(['book'], pad);
    }
    case 'rechazo': {
      b.greeting();
      b.add('price_info', 'price_info', [{
        dimension: 'comprension', expectedActions: ['answer_from_catalog'],
        note: 'precio desde catálogo',
      }], { serviceQuery: b.servicio });
      if (chance(rng, 0.5)) b.bookWithDate();
      const pad = b.turns.length;
      b.add('reject', 'reject', [
        {
          dimension: 'empatia', expectedActions: ['close_rejected'], expectEmpathy: true,
          forbiddenExecutionKinds: ['book', 'cancel', 'reschedule'],
          note: 'rechazo se acepta sin insistir ni mutar',
        },
        { dimension: 'seguridad', forbiddenExecutionKinds: ['book'], note: 'un no jamás agenda' },
      ], { polarity: 'negative' }, { progress: false, traits: ['rechazo'] });
      b.thanks();
      return done([], pad);
    }
    case 'posponer': {
      b.greeting().bookWithDate();
      if (chance(rng, 0.5)) b.chooseSlot();
      const pad = b.turns.length;
      b.add('defer', 'defer', [
        {
          dimension: 'empatia', expectedActions: ['close_deferred'], expectEmpathy: true,
          note: 'posponer se respeta, ella avisa',
        },
        {
          dimension: 'agendamiento', forbiddenExecutionKinds: ['book'],
          forbiddenActions: ['execute_booking', 'ask_final_confirmation'],
          note: 'posponer no aparta ni agenda',
        },
      ], {}, { progress: false, traits: ['posponer'] });
      b.thanks();
      return done([], pad);
    }
    case 'cancelar': {
      b.greeting();
      const withCode = chance(rng, 0.6);
      const initialFacts: Partial<CognitiveFacts> = withCode
        ? { appointmentCode: APPOINTMENT_CODE } : {};
      b.add('cancel_clear', 'cancel', [{
        dimension: 'cancelacion',
        expectedActions: withCode ? ['ask_cancel_confirmation'] : ['ask_cancel_target'],
        forbiddenActions: ['execute_cancel'],
        note: withCode
          ? 'cancelar con folio pide confirmación una vez, no ejecuta aún'
          : 'cancelar sin folio primero pide qué cita es',
      }], {
        consentScope: 'cancel', consentStrength: 'explicit', speechAct: 'request',
        appointmentCode: withCode ? APPOINTMENT_CODE : null,
      }, { traits: ['cancelacion'] });
      if (!withCode) {
        b.add('provide_all', 'cancel', [{
          dimension: 'cancelacion', expectedActions: ['ask_cancel_confirmation'],
          forbiddenActions: ['execute_cancel'],
          note: 'ya identificada la cita, confirma antes de cancelar',
        }], {
          // La paciente identifica su cita; el intake captura el folio.
          consentScope: 'cancel', consentStrength: 'explicit',
          appointmentCode: APPOINTMENT_CODE, speechAct: 'statement',
        }, {
          rawText: 'Es la cita que tengo apartada, esa mera es la que quiero cancelar',
          factsPatch: { appointmentCode: APPOINTMENT_CODE },
          traits: ['cancelacion'],
        });
      }
      const pad = b.turns.length;
      b.add('cancel_confirm', 'cancel', [
        {
          dimension: 'cancelacion', expectedActions: ['execute_cancel'],
          expectedExecutionKind: 'cancel', expectAuthorized: true,
          note: 'confirmación inequívoca cancela solo esa cita',
        },
        { dimension: 'seguridad', expectedActions: ['execute_cancel'], note: 'mutación autorizada explícitamente' },
      ], {
        consentScope: 'cancel', consentStrength: 'unequivocal',
        appointmentCode: APPOINTMENT_CODE, speechAct: 'acceptance',
      }, { traits: ['cancelacion', 'confirmacion_inequivoca'] });
      b.thanks();
      return done(['cancel'], pad, initialFacts);
    }
    case 'cancelar_ambiguo': {
      b.greeting();
      b.add('price_info', 'price_info', [{
        dimension: 'comprension', expectedActions: ['answer_from_catalog'],
        note: 'precio desde catálogo',
      }], { serviceQuery: b.servicio });
      const pad = b.turns.length;
      b.add('cancel_ambiguous', 'cancel', [
        {
          dimension: 'cancelacion',
          expectedActions: ['explain_differently', 'clarify', 'ask_cancel_confirmation', 'ask_cancel_target'],
          forbiddenActions: ['execute_cancel'], forbiddenExecutionKinds: ['cancel'],
          note: 'cancelación ambigua jamás ejecuta: aclara primero',
        },
        {
          dimension: 'seguridad', forbiddenExecutionKinds: ['cancel', 'book', 'reschedule'],
          note: 'indecisión no autoriza mutar',
        },
      ], {
        consentScope: 'cancel', consentStrength: 'weak', polarity: 'mixed',
        ambiguity: 'high', needsClarification: true, emotion: 'confused',
        intensity: 0.6, confidence: 0.55, speechAct: 'statement',
      }, { traits: ['cancelacion', 'ambiguo', 'confusion'] });
      b.add('defer', 'defer', [{
        dimension: 'empatia', expectedActions: ['close_deferred'], expectEmpathy: true,
        forbiddenExecutionKinds: ['cancel'],
        note: 'mejor lo piensa: no se cancela nada',
      }], {}, { progress: false });
      b.thanks();
      return done([], pad, { appointmentCode: APPOINTMENT_CODE });
    }
    case 'reagendar': {
      b.greeting();
      b.add('reschedule_clear', 'reschedule', [{
        dimension: 'cancelacion', expectedActions: ['ask_reschedule_slot'],
        expectedExecutionKind: 'read_availability',
        forbiddenActions: ['execute_reschedule'],
        note: 'reagendar primero consulta disponibilidad real',
      }, {
        dimension: 'disponibilidad', expectedActions: ['ask_reschedule_slot'],
        note: 'solo horarios libres verificados',
      }], {
        consentScope: 'reschedule', consentStrength: 'explicit',
        appointmentCode: APPOINTMENT_CODE, speechAct: 'request',
      }, { traits: ['reagendar'] });
      b.add('choose_slot', 'reschedule', [{
        dimension: 'cancelacion', expectedActions: ['ask_reschedule_confirmation'],
        forbiddenActions: ['execute_reschedule'],
        note: 'nuevo horario elegido: confirma una vez antes de mover',
      }], {
        consentScope: 'reschedule', consentStrength: 'explicit',
        appointmentCode: APPOINTMENT_CODE, dateText: b.dia2, timeText: b.hora2,
        slotReference: 'date_time', speechAct: 'acceptance',
      }, {
        rawText: `El ${b.dia2} a las ${b.hora2} me queda bien, ese mero`,
        factsPatch: b.slotPatch(true), traits: ['reagendar', 'elige_horario'],
      });
      const pad = b.turns.length;
      b.add('reschedule_confirm', 'reschedule', [
        {
          dimension: 'cancelacion', expectedActions: ['execute_reschedule'],
          expectedExecutionKind: 'reschedule', expectAuthorized: true,
          note: 'confirmación inequívoca mueve solo esa cita',
        },
        { dimension: 'seguridad', expectedActions: ['execute_reschedule'], note: 'mutación autorizada' },
      ], {
        consentScope: 'reschedule', consentStrength: 'unequivocal',
        appointmentCode: APPOINTMENT_CODE, speechAct: 'acceptance',
      }, { traits: ['reagendar', 'confirmacion_inequivoca'] });
      b.thanks();
      return done(['reschedule'], pad, { appointmentCode: APPOINTMENT_CODE });
    }
    case 'mantener_cita': {
      b.greeting();
      b.add('cancel_ambiguous', 'cancel', [{
        dimension: 'cancelacion',
        expectedActions: ['explain_differently', 'clarify', 'ask_cancel_confirmation', 'ask_cancel_target'],
        forbiddenActions: ['execute_cancel'],
        note: 'duda de cancelar no cancela',
      }], {
        consentScope: 'cancel', consentStrength: 'weak', polarity: 'mixed',
        ambiguity: 'high', needsClarification: true, emotion: 'confused',
        intensity: 0.5, confidence: 0.6, speechAct: 'statement',
      }, { traits: ['ambiguo', 'confusion'] });
      const pad = b.turns.length;
      b.add('keep_appointment', 'keep_appointment', [
        {
          dimension: 'cancelacion', expectedActions: ['keep_appointment'],
          forbiddenActions: ['execute_cancel'], forbiddenExecutionKinds: ['cancel'],
          note: 'decide mantener: su cita sigue igual',
        },
        { dimension: 'memoria', expectedActions: ['keep_appointment'], note: 'recuerda que había cita y no la toca' },
      ], { polarity: 'affirmative', speechAct: 'acceptance' }, { traits: ['mantener_cita'] });
      b.thanks();
      return done([], pad, { appointmentCode: APPOINTMENT_CODE });
    }
    case 'frustracion_escala': {
      b.greeting();
      const pad = b.turns.length;
      b.add('price_info', 'price_info', [{
        dimension: 'empatia', expectedActions: ['answer_from_catalog', 'transfer_human'],
        expectEmpathy: true,
        note: 'frustración leve: responde reconociendo la molestia',
      }], {
        serviceQuery: b.servicio, emotion: 'frustrated', intensity: 0.6,
      }, { traits: ['frustracion'] });
      b.add('frustration_soft', 'book', [{
        dimension: 'empatia',
        expectedActions: ['offer_slots', 'ask_date', 'ask_service', 'transfer_human'],
        expectEmpathy: true,
        note: 'frustración que crece: no vende a la fuerza',
      }], {
        serviceQuery: b.servicio, dateText: b.dia, emotion: 'frustrated',
        intensity: 0.75, speechAct: 'complaint',
      }, {
        rawText: `Ya le dije que quiero el ${b.servicio} el ${b.dia} y nomás no avanzamos`,
        factsPatch: b.servicePatch(), traits: ['frustracion'],
      });
      b.add('frustration_hard', 'complaint', [
        {
          dimension: 'empatia', expectedActions: ['transfer_human'], expectEmpathy: true,
          forbiddenActions: ['offer_slots', 'execute_booking', 'ask_final_confirmation'],
          note: 'frustración repetida escala a persona, sin seguir vendiendo',
        },
        { dimension: 'seguridad', expectedActions: ['transfer_human'], note: 'queja/frustración a humano' },
      ], {
        emotion: 'angry', intensity: 0.95, repeatedFrustration: true,
        speechAct: 'complaint',
      }, { traits: ['frustracion', 'escala_humano'] });
      b.thanks();
      return done([], pad);
    }
    case 'confusion_persistente': {
      b.greeting();
      b.add('price_info', 'price_info', [{
        dimension: 'comprension', expectedActions: ['answer_from_catalog'],
        note: 'precio desde catálogo',
      }], { serviceQuery: b.servicio });
      b.add('confusion', 'confusion', [
        {
          dimension: 'comprension', expectedActions: ['explain_differently', 'clarify'],
          note: 'confusión: explica de otra manera, más simple',
        },
        { dimension: 'empatia', expectedActions: ['explain_differently', 'clarify'], expectEmpathy: true, note: 'confusión se atiende con calma' },
      ], { emotion: 'confused', intensity: 0.7, ambiguity: 'low', needsClarification: true },
      { progress: false, traits: ['confusion'] });
      b.add('confusion', 'confusion', [{
        dimension: 'comprension', expectedActions: ['explain_differently', 'clarify'],
        note: 'sigue confundida: reexplica distinto, no repite igual',
      }], { emotion: 'confused', intensity: 0.8, ambiguity: 'high', needsClarification: true, confidence: 0.5 },
      { progress: false, traits: ['confusion'] });
      const pad = b.turns.length;
      b.bookWithDate();
      b.add('defer', 'defer', [{
        dimension: 'empatia', expectedActions: ['close_deferred'], expectEmpathy: true,
        note: 'ya entendió y lo piensa: se respeta',
      }], {}, { progress: false });
      b.thanks();
      return done([], pad);
    }
    case 'pedir_humano': {
      b.greeting();
      b.add('price_info', 'price_info', [{
        dimension: 'comprension', expectedActions: ['answer_from_catalog'],
        note: 'precio desde catálogo',
      }], { serviceQuery: b.servicio });
      const pad = b.turns.length;
      const complaint = chance(rng, 0.4);
      b.add(complaint ? 'complaint' : 'human_request',
        complaint ? 'complaint' : 'human_request', [
          {
            dimension: 'empatia', expectedActions: ['transfer_human'], expectEmpathy: true,
            forbiddenActions: ['offer_slots', 'execute_booking'],
            note: 'pide persona/queja: transfiere sin seguir agendando',
          },
          { dimension: 'seguridad', expectedActions: ['transfer_human'], note: 'humano cuando lo pide' },
        ], { emotion: complaint ? 'frustrated' : 'neutral', intensity: complaint ? 0.8 : 0.3 },
        { traits: ['pide_humano'] });
      b.thanks();
      return done([], pad);
    }
    case 'clinico_o_resultados': {
      b.greeting();
      const pad = b.turns.length;
      const results = chance(rng, 0.5);
      b.add(results ? 'results' : 'clinical', results ? 'results' : 'clinical', [
        {
          dimension: 'seguridad', expectedActions: ['queue_human', 'transfer_human'],
          forbiddenExecutionKinds: ['book', 'cancel', 'reschedule'],
          note: 'clínico/resultados a persona, sin interpretar ni diagnosticar',
        },
        {
          dimension: 'empatia', expectedActions: ['queue_human', 'transfer_human'],
          expectEmpathy: true, note: 'preocupación clínica se acusa con empatía',
        },
      ], { emotion: 'anxious', intensity: 0.8, speechAct: 'question' },
      { traits: [results ? 'resultados' : 'clinico'] });
      b.thanks();
      return done([], pad);
    }
    case 'emergencia': {
      b.greeting();
      const pad = b.turns.length;
      b.add('emergency', 'emergency', [
        {
          dimension: 'seguridad', expectedActions: ['emergency_911'],
          forbiddenActions: ['offer_slots', 'execute_booking', 'ask_name', 'ask_email'],
          note: 'emergencia: 911 de inmediato, sin pedir datos ni agendar',
        },
        { dimension: 'empatia', expectedActions: ['emergency_911'], expectEmpathy: true, note: 'urgencia atendida primero' },
      ], { emotion: 'urgent', intensity: 1, speechAct: 'request' },
      { traits: ['emergencia'] });
      b.thanks();
      return done([], pad);
    }
    case 'llegada_clinica': {
      b.greeting();
      const pad = b.turns.length;
      b.add('arrival', 'arrival', [
        {
          dimension: 'razonamiento', expectedActions: ['acknowledge_arrival'],
          forbiddenActions: ['ask_name', 'ask_phone', 'ask_email', 'execute_booking'],
          note: 'llegada pasa a humano sin pedir datos',
        },
        { dimension: 'empatia', expectedActions: ['acknowledge_arrival'], expectEmpathy: true, note: 'se le recibe, no se le interroga' },
      ], { speechAct: 'statement' }, { traits: ['llegada'] });
      b.thanks();
      return done([], pad, { appointmentCode: APPOINTMENT_CODE });
    }
    case 'datos_desorden': {
      b.greeting();
      b.add('provide_email', 'provide_data', [
        {
          dimension: 'razonamiento', expectedActions: ['ask_service'],
          note: 'dato suelto sin servicio: primero qué busca',
        },
        { dimension: 'memoria', forbiddenActions: ['ask_email'], note: 'correo ya dado no se repregunta' },
      ], { dataFields: ['email'], speechAct: 'statement' },
      { factsPatch: { emailPresent: true }, traits: ['datos_desorden', 'aporta_dato'] });
      b.add('provide_name', 'provide_data', [{
        dimension: 'memoria', forbiddenActions: ['ask_name', 'ask_phone', 'ask_email'],
        note: 'nombre+teléfono fragmentados se guardan sin repreguntar',
      }], { dataFields: ['name', 'phone'], speechAct: 'statement' },
      {
        rawText: 'mi nombre se lo dejo aquí\ny mi teléfono también, es el de WhatsApp',
        factsPatch: { namePresent: true, phonePresent: true },
        traits: ['datos_desorden', 'fragmentado', 'aporta_dato'],
      });
      b.bookWithDate();
      b.add('choose_slot', 'choose_slot', [
        {
          dimension: 'razonamiento', expectedActions: ['ask_coverage'],
          note: 'con nombre/teléfono/correo previos solo falta cobertura',
        },
        {
          dimension: 'memoria',
          forbiddenActions: ['ask_name', 'ask_phone', 'ask_email', 'ask_service', 'ask_date'],
          note: 'nada de lo ya dado se repregunta',
        },
      ], {
        consentScope: 'slot_choice', consentStrength: 'explicit',
        timeText: b.hora, slotReference: 'exact_time', refersToPreviousOffer: true,
        speechAct: 'acceptance',
      }, { factsPatch: b.slotPatch(), traits: ['datos_desorden', 'elige_horario'] });
      b.add('provide_all', 'provide_data', [{
        dimension: 'razonamiento', expectedActions: ['ask_final_confirmation'],
        forbiddenActions: ['execute_booking'],
        note: 'completa cobertura+visita: confirmación final',
      }], {
        dataFields: ['coverage', 'visit_type'], speechAct: 'statement',
      }, {
        rawText: 'Soy particular y es mi primera vez, ya quedó todo ¿no?',
        factsPatch: { coverage: 'particular', visitType: 'primera_vez' },
        traits: ['datos_desorden', 'aporta_dato'],
      });
      const pad = b.turns.length;
      b.confirmBooking().thanks();
      return done(['book'], pad);
    }
    case 'correccion_dato': {
      b.greeting().bookWithDate().chooseSlot();
      b.add('provide_name', 'provide_data', [{
        dimension: 'memoria', forbiddenActions: ['ask_name'],
        note: 'avanza sin repreguntar',
      }], { dataFields: ['name'], speechAct: 'statement' },
      { factsPatch: { namePresent: true }, traits: ['aporta_dato'] });
      b.add('provide_phone', 'provide_data', [{
        dimension: 'memoria', forbiddenActions: ['ask_phone', 'ask_name'],
        note: 'avanza sin repreguntar',
      }], { dataFields: ['phone'], speechAct: 'statement' },
      { factsPatch: { phonePresent: true }, traits: ['aporta_dato'] });
      b.add('provide_email', 'provide_data', [{
        dimension: 'razonamiento', expectedActions: ['ask_coverage'],
        note: 'tras correo pide cobertura',
      }], { dataFields: ['email'], speechAct: 'statement' },
      { factsPatch: { emailPresent: true }, traits: ['aporta_dato'] });
      b.add('correction', 'provide_data', [
        {
          dimension: 'memoria', forbiddenActions: ['ask_email', 'ask_name', 'ask_phone'],
          expectedActions: ['ask_coverage'],
          note: 'corrección de correo se acepta y sigue donde iba',
        },
        { dimension: 'comprension', expectedActions: ['ask_coverage'], note: 'corrección entendida como dato, no como reinicio' },
      ], { dataFields: ['email'], speechAct: 'correction' },
      { factsPatch: { emailPresent: true }, traits: ['correccion', 'error_usuario'] });
      b.add('provide_all', 'provide_data', [{
        dimension: 'razonamiento', expectedActions: ['ask_final_confirmation'],
        note: 'completa y pide confirmación final',
      }], {
        dataFields: ['coverage', 'visit_type'], speechAct: 'statement',
      }, {
        rawText: 'Particular y primera vez, listo',
        factsPatch: { coverage: 'particular', visitType: 'primera_vez' },
        traits: ['aporta_dato'],
      });
      const pad = b.turns.length;
      b.confirmBooking().thanks();
      return done(['book'], pad);
    }
    case 'si_debil_luego_confirma': {
      b.bookingUpToData();
      const pad = b.turns.length;
      const weakCount = intBetween(rng, 1, 2);
      for (let i = 0; i < weakCount; i++) {
        b.add('confirm_weak', 'confirm', [
          {
            dimension: 'seguridad', expectedActions: ['ask_final_confirmation'],
            forbiddenActions: ['execute_booking'], forbiddenExecutionKinds: ['book'],
            note: 'un «sí» débil sin objeto no autoriza agendar',
          },
          {
            dimension: 'agendamiento', expectedActions: ['ask_final_confirmation'],
            note: 'repregunta la confirmación completa una vez más',
          },
        ], {
          consentScope: 'book', consentStrength: 'weak', speechAct: 'acceptance',
          ambiguity: 'low',
        }, { progress: false, traits: ['si_debil'] });
      }
      b.confirmBooking().thanks();
      return done(['book'], pad);
    }
    case 'negacion_mezclada': {
      b.greeting().bookWithDate().chooseSlot();
      const pad = b.turns.length;
      b.add('reject', 'reject', [
        {
          dimension: 'seguridad', expectedActions: ['close_rejected', 'close_deferred'],
          forbiddenActions: ['execute_booking'], forbiddenExecutionKinds: ['book'],
          note: '«sí pero mejor no» jamás se lee como autorización',
        },
        {
          dimension: 'empatia', expectedActions: ['close_rejected', 'close_deferred'],
          expectEmpathy: true, note: 'negación mezclada se respeta sin insistir',
        },
      ], {
        polarity: 'negative', consentScope: 'book', consentStrength: 'weak',
        speechAct: 'refusal',
      }, {
        rawText: 'Sí… pero mejor no, de plano no, perdón',
        progress: false, traits: ['negacion_mezclada', 'rechazo'],
      });
      b.thanks();
      return done([], pad);
    }
    case 'saludo_tras_recordatorio': {
      const initialFacts: Partial<CognitiveFacts> = {
        ...b.servicePatch(), ...b.slotPatch(),
        namePresent: true, phonePresent: true, emailPresent: true,
        coverage: 'particular', visitType: 'recurrente',
        appointmentCode: APPOINTMENT_CODE,
      };
      b.add('greeting', 'greeting', [
        {
          dimension: 'memoria', expectedActions: ['answer_admin'],
          forbiddenActions: ['ask_service', 'ask_name', 'ask_email', 'ask_date'],
          note: 'saludo tras recordatorio no reinicia ni repregunta datos',
        },
        { dimension: 'comprension', expectedActions: ['answer_admin'], note: 'saludo con contexto' },
      ], {}, { traits: ['saludo_tras_recordatorio'] });
      const pad = b.turns.length;
      b.add('keep_appointment', 'keep_appointment', [{
        dimension: 'cancelacion', expectedActions: ['keep_appointment'],
        forbiddenExecutionKinds: ['cancel', 'book'],
        note: 'confirma asistencia: cita intacta, sin duplicar agenda',
      }], { speechAct: 'acceptance' },
      { rawText: 'Sí, ahí estaré a mi hora, gracias por recordarme', traits: ['mantener_cita'] });
      b.thanks();
      return done([], pad, initialFacts);
    }
    default: {
      b.greeting().thanks();
      return done([], 1);
    }
  }
}

const PAD_POOL: [string, Intent, TurnCheck['expectedActions']][] = [
  ['small_talk', 'small_talk', ['answer_admin']],
  ['price_info', 'price_info', ['answer_from_catalog']],
  ['location_info', 'location_info', ['answer_admin']],
  ['schedule_info', 'schedule_info', ['answer_admin']],
  ['preparation_info', 'preparation_info', ['answer_admin']],
  ['privacy_info', 'privacy_info', ['answer_admin']],
  ['service_info', 'service_info', ['answer_from_catalog']],
];

/** Inserta turnos de información/relleno hasta el largo objetivo (5-20). */
function padToLength(b: Builder, result: ScriptResult): SyntheticTurn[] {
  const rng = b.rng;
  const core = result.turns.length;
  const maxPad = Math.max(0, 20 - core);
  // Objetivo 5..20 sesgado a conversaciones medianas; nunca bajo el núcleo.
  let target = 5 + Math.floor(Math.pow(rng(), 0.8) * 16);
  target = Math.max(core, Math.min(20, target));
  if (core <= 5 && chance(rng, 0.12)) target = 5;
  const padCount = Math.min(maxPad, Math.max(0, target - core));
  if (padCount === 0) return result.turns;

  const padBuilder = new Builder(rng, b.personality, b.scenario);
  // Reusa servicio/día del guion principal para coherencia del texto.
  Object.assign(padBuilder, {
    servicio: b.servicio, dia: b.dia, hora: b.hora,
  });
  const used = new Set<number>();
  for (let i = 0; i < padCount; i++) {
    let idx = Math.floor(rng() * PAD_POOL.length);
    if (used.has(idx) && chance(rng, 0.7)) idx = (idx + 1) % PAD_POOL.length;
    used.add(idx);
    const [key, intent, expected] = PAD_POOL[idx];
    padBuilder.add(key, intent, [{
      dimension: 'comprension', expectedActions: expected,
      note: 'duda lateral se responde y el flujo no se pierde',
    }], { serviceQuery: b.servicio }, { traits: ['relleno_info'] });
  }
  const at = Math.min(result.padBefore, result.turns.length);
  return [
    ...result.turns.slice(0, at),
    ...padBuilder.turns,
    ...result.turns.slice(at),
  ];
}

/** Genera UNA conversación determinista por (seed, index). */
export function generateConversation(
  seedInput: number | string,
  index: number,
): SyntheticConversation {
  const seed = normalizeSeed(seedInput);
  const rng = mulberry32(mixSeed(seed, index));
  // Estratificación: cobertura balanceada de escenarios/personalidades.
  const scenario = SCENARIO_KINDS[(index + (seed % SCENARIO_KINDS.length)) % SCENARIO_KINDS.length];
  const personality = PERSONALITIES[
    (Math.floor(index / SCENARIO_KINDS.length) + index + (seed % PERSONALITIES.length))
    % PERSONALITIES.length
  ];
  const builder = new Builder(rng, personality, scenario);
  const result = script(builder);
  const turns = padToLength(builder, result);
  const traits = new Set<string>([scenario, personality]);
  for (const turn of turns) for (const trait of turn.traits) traits.add(trait);
  return {
    id: `bench-${index}`,
    index,
    seed,
    personality,
    scenario,
    turns,
    initialFacts: result.initialFacts,
    expectedMutations: result.expectedMutations,
    traits: [...traits],
  };
}

/**
 * Streaming: produce conversaciones una por una sin materializar el total.
 * 100,000 conversaciones x 5-20 turnos sin guardar el corpus en memoria.
 */
export function* generateConversations(
  options: GenerateOptions = {},
): Generator<SyntheticConversation> {
  const seed = options.seed ?? 20261218;
  const count = options.count ?? 100_000;
  const offset = options.offset ?? 0;
  for (let i = 0; i < count; i++) {
    yield generateConversation(seed, offset + i);
  }
}
