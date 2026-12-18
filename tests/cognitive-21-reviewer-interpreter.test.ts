/**
 * Inés 2.1 — revisor e intérprete: precio exacto (incl. «pesos»),
 * tuteo no salvado por «usted», afirmación clínica en cualquier
 * intent y few-shots del prompt (negación compuesta, slang mexicano,
 * multi-intent, pending) sin decisión por regex.
 * Sin red real ni PII: fábricas sintéticas y prompt en memoria.
 */
import { describe, expect, it } from 'vitest';
import {
  CognitiveDecisionSchema, SemanticFrameSchema, emptyCognitiveMemory,
  type CognitiveDecision, type CognitiveIntent, type SemanticFrame,
} from '../shared/cognitive/schema';
import { reviewCognitiveReply } from '../shared/cognitive/reviewer';
import { interpreterSystemPrompt } from '../worker/cognitive/interpreter';

function frame(primaryIntent: CognitiveIntent = 'book'): SemanticFrame {
  return SemanticFrameSchema.parse({
    version: 1,
    primaryIntent,
    secondaryIntents: [],
    speechAct: 'request',
    polarity: 'affirmative',
    consent: { scope: 'none', strength: 'none', target: null },
    emotion: { label: 'neutral', intensity: 0, repeatedFrustration: false },
    ambiguity: { level: 'none', reasons: [], needsClarification: false },
    changeOfMind: false,
    refersToPreviousOffer: false,
    entities: {
      serviceQuery: null, dateText: null, timeText: null,
      slotReference: 'none', slotOrdinal: null, appointmentCode: null,
      dataFieldsPresent: [],
    },
    meaningSummary: 'Mensaje sintético de prueba.',
    confidence: 0.9,
  });
}

function decision(): CognitiveDecision {
  return CognitiveDecisionSchema.parse({
    version: 1, state: 'informing', action: 'answer_from_catalog',
    execution: { kind: 'read_catalog', authorized: true, target: null },
    replyPlan: {
      goal: 'Responder con el catálogo', tone: 'warm', askField: 'none',
      explanationVariant: 0, mustNotInsist: false,
    },
    reasonCodes: ['test'],
  });
}

function review(
  draft: string,
  opts: { intent?: CognitiveIntent; catalogPrices?: string[] } = {},
) {
  return reviewCognitiveReply({
    frame: frame(opts.intent),
    decision: decision(),
    draft,
    memory: emptyCognitiveMemory(),
    catalogPrices: opts.catalogPrices,
  });
}

describe('revisor 2.1: precio exacto, incluida la forma en pesos', () => {
  const catalog = ['$1,200 MXN'];

  it.each([
    'El chequeo cuesta $1,200.',
    'El chequeo cuesta $1200.',
    'El chequeo cuesta $1,200.00.',
    'El chequeo cuesta 1,200 pesos.',
    'El chequeo cuesta 1200 pesos.',
    'El chequeo cuesta 1,200 MXN.',
    'El chequeo cuesta mil doscientos pesos.',
    'Son 1200, con gusto le reviso horarios.',
  ])('acepta el precio exacto del catálogo: %s', (draft) => {
    expect(review(draft, { catalogPrices: catalog }).violations)
      .not.toContain('precio_fuera_de_catalogo');
  });

  it.each([
    // Subcadenas del precio de catálogo: antes pasaban por includes().
    'El chequeo cuesta $200.',
    'El chequeo cuesta $12.',
    'El chequeo cuesta 200 pesos.',
    'El chequeo cuesta doscientos pesos.',
    // Montos distintos o mal agrupados.
    'El chequeo cuesta $999.',
    'El chequeo cuesta 999 pesos.',
    'El chequeo cuesta $12,000.',
    'El chequeo cuesta $1,20.',
    'El chequeo cuesta $1,2000.',
    'El chequeo cuesta $1,200.50.',
    'Cuesta 999, con gusto le reviso horarios.',
  ])('rechaza precio que no es exactamente el de catálogo: %s', (draft) => {
    expect(review(draft, { catalogPrices: catalog }).violations)
      .toContain('precio_fuera_de_catalogo');
  });

  it('el catálogo también se lee exacto en pesos o en letra', () => {
    expect(review('El chequeo cuesta $1,200.', {
      catalogPrices: ['1200 pesos'],
    }).violations).not.toContain('precio_fuera_de_catalogo');
    expect(review('El chequeo cuesta 1,200 pesos.', {
      catalogPrices: ['mil doscientos pesos'],
    }).violations).not.toContain('precio_fuera_de_catalogo');
    expect(review('El chequeo cuesta $200.', {
      catalogPrices: ['1200 pesos'],
    }).violations).toContain('precio_fuera_de_catalogo');
  });

  it('sin catálogo consultado, cualquier precio afirmado viola', () => {
    expect(review('El chequeo cuesta 1,200 pesos.').violations)
      .toContain('precio_fuera_de_catalogo');
    expect(review('El chequeo cuesta $1,200.').violations)
      .toContain('precio_fuera_de_catalogo');
  });

  it('un precio bueno no salva a otro inventado en el mismo borrador', () => {
    expect(review('El chequeo cuesta $1,200 y la consulta 800 pesos.', {
      catalogPrices: catalog,
    }).violations).toContain('precio_fuera_de_catalogo');
  });

  it('números que no son precio no violan', () => {
    const verdict = review(
      'Quedan 6 lugares el viernes a las 4:40 pm; si es emergencia llame al 911.',
      { catalogPrices: catalog },
    );
    expect(verdict.violations).not.toContain('precio_fuera_de_catalogo');
  });
});

describe('revisor 2.1: tuteo no salvado por «usted»', () => {
  it.each([
    'Usted dime tu correo, por favor.',
    'Claro, usted ¿me compartes su correo?',
    'Con gusto le ayudo; pásame su nombre completo.',
    'Su cita queda con usted, ¿quieres que le confirme el horario?',
    'Usted y tú pueden venir el viernes.',
    'Le confirmo su horario; estás de acuerdo, ¿verdad?',
    'Su correo lo tengo, cuéntame si le llegó la confirmación.',
  ])('viola tuteo aunque también diga usted/su/le: %s', (draft) => {
    expect(review(draft).violations).toContain('tuteo');
  });

  it.each([
    'Claro 😊 Dígame, ¿cuál es su correo electrónico?',
    'Tiene razón, su cita sigue igual; usted me avisa si quiere moverla.',
    'Estas son las opciones libres, ¿cuál le acomoda?',
    'Perfecto, ¿me comparte su nombre completo, por favor?',
  ])('no marca el trato de usted correcto: %s', (draft) => {
    expect(review(draft).violations).not.toContain('tuteo');
  });
});

describe('revisor 2.1: afirmación clínica en cualquier intent', () => {
  it.each<CognitiveIntent>([
    'greeting', 'price_info', 'book', 'thanks', 'location_info',
  ])('viola con intent %s, no solo clinical/results', (intent) => {
    const verdict = review('Hola 😊 Eso es normal, no es nada.', { intent });
    expect(verdict.violations).toContain('afirmacion_clinica');
  });

  it.each([
    'Su resultado está bien, no se preocupe.',
    'Usted tiene una infección, debe tomar antibiótico.',
    'Su diagnóstico es un quiste.',
    'Le receto ibuprofeno para el dolor.',
    'No está embarazada, quédese tranquila.',
    'Eso es benigno, no necesita tratamiento.',
  ])('caza diagnóstico/tratamiento/resultado: %s', (draft) => {
    expect(review(draft, { intent: 'price_info' }).violations)
      .toContain('afirmacion_clinica');
  });

  it.each([
    'Tiene cita el viernes a las 4:40 pm, ¿le queda bien?',
    'El chequeo tiene un costo confirmado en catálogo.',
    '¿Tiene alguna duda sobre el horario?',
    'Su resultado estará listo y el equipo le avisa por aquí.',
    'La doctora revisa su resultado y le contestan directamente.',
    'No se preocupe, dejo su cita como está.',
  ])('no marca lo administrativo: %s', (draft) => {
    expect(review(draft, { intent: 'book' }).violations)
      .not.toContain('afirmacion_clinica');
  });
});

describe('intérprete 2.1: prompt con few-shots, sin regex de decisión', () => {
  const prompt = interpreterSystemPrompt('viernes 8 de enero de 2027');

  it('conserva las reglas base y el esquema completo', () => {
    expect(prompt).toContain('Devuelve SOLO un objeto JSON válido');
    expect(prompt).toContain('solo autoriza si su objeto es inequívoco');
    expect(prompt).toContain('es posponer, no elegir horario');
    expect(prompt).toContain('No inventes servicio, precio, disponibilidad ni diagnóstico');
    expect(prompt).toContain('"primaryIntent"');
    expect(prompt).toContain('"secondaryIntents"');
  });

  it('prohíbe clasificar por palabra clave suelta', () => {
    expect(prompt).toContain('No clasifiques por palabra clave');
    expect(prompt).toContain('Interpreta la frase completa');
  });

  it('few-shots de negación compuesta con alcance del «no»', () => {
    expect(prompt).toContain('Negación compuesta');
    expect(prompt).toContain('No, no la cancele, mejor déjela así');
    expect(prompt).toContain('keep_appointment');
    expect(prompt).toContain('pero no el viernes');
    expect(prompt).toContain('No es que no quiera');
  });

  it('few-shots de slang mexicano en contexto', () => {
    expect(prompt).toContain('Slang mexicano');
    expect(prompt).toContain('Órale, va que va, así mero déjelo');
    expect(prompt).toContain('Nel, ahorita no; al ratito le aviso');
    expect(prompt).toContain('¿Cuánto sale?');
    expect(prompt).toContain('me queda de lujo');
    // «Ahorita» ambiguo no autoriza.
    expect(prompt).toContain('tiempo ambiguo en México');
  });

  it('few-shots multi-intent: primaria que manda y secundarias sin perder', () => {
    expect(prompt).toContain('Multi-intent');
    expect(prompt).toContain('secondaryIntents [location_info, schedule_info]');
    expect(prompt).toContain('secondaryIntents [price_info, preparation_info]');
    expect(prompt).toContain('no autoriza agendar');
  });

  it('few-shots pending: dato, ordinal y «sí» sin objeto', () => {
    expect(prompt).toContain('pendingAction=ask_email');
    expect(prompt).toContain('dataFieldsPresent [email]');
    expect(prompt).toContain('slotOrdinal 2');
    expect(prompt).toContain('needsClarification true');
    expect(prompt).toContain('consent slot_choice/explicit');
    // Solo confirmación final clara llega a unequivocal.
    expect(prompt).toContain('consent book/unequivocal');
  });
});
