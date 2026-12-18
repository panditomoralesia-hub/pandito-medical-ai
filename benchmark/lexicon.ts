/**
 * Léxico sintético en español mexicano + ruido de escritura.
 *
 * Las frases son plantillas con huecos {servicio}/{dia}/{hora}. El ruido
 * (typos, sin acentos, abreviaturas, fragmentación) solo toca el TEXTO: el
 * marco semántico ya viene interpretado, así que el benchmark mide la capa
 * de decisión, no la tolerancia ortográfica de un modelo. Ninguna frase
 * contiene datos personales; los datos de contacto se mencionan sin valor.
 */
import type { Personality } from './types';
import { chance, pick, type Rng } from './rng';

export const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'] as const;
export const TIMES = ['4:40', '5:20', '6:00', '6:40', '7:20', '8:00'] as const;
export const SERVICES = ['chequeo', 'consulta'] as const;

export const PHRASES: Record<string, readonly string[]> = {
  greeting: [
    'Hola, buenas tardes', 'Buenas, disculpe', 'Hola, ¿me ayuda?',
    'Qué onda, buenas', 'Hola hola, buenas tardes', 'Buen día, disculpe la molestia',
  ],
  small_talk: [
    'Es que me recomendaron mucho el consultorio', 'Apenas me mudé por acá, fíjese',
    'Mi vecina viene aquí y me dijo que muy bien', 'Pues ando viendo opciones, la verdad',
  ],
  price_info: [
    '¿Cuánto cuesta el {servicio}?', '¿Y en cuánto sale el {servicio}, más o menos?',
    'Disculpe, ¿qué precio tiene el {servicio}?', '¿Cuánto es del {servicio}?',
  ],
  service_info: [
    '¿Qué incluye el {servicio}?', '¿El {servicio} qué trae, exactamente?',
    '¿Me explica qué es el {servicio}?',
  ],
  location_info: [
    '¿Dónde están ubicados?', '¿Cuál es la dirección del consultorio?',
    '¿Por dónde quedan? Es que no ubico',
  ],
  schedule_info: [
    '¿Qué horarios tienen?', '¿Hasta qué hora atienden?',
    '¿Abren los sábados o solo entre semana?',
  ],
  preparation_info: [
    '¿Necesito alguna preparación antes?', '¿Hay que ir en ayunas o algo así?',
    '¿Qué tengo que llevar o hacer antes de la cita?',
  ],
  privacy_info: [
    '¿Mis datos quedan seguros? Me da cosa dejar mi correo',
    '¿Para qué necesitan mi teléfono y mi correo?',
    '¿No van a andar compartiendo mis datos, verdad?',
  ],
  book: [
    'Quiero agendar un {servicio}, por favor', 'Me gustaría sacar cita para el {servicio}',
    'Ándale, sí quiero el {servicio}, ¿cómo le hacemos?',
    'Sale, apúnteme para el {servicio}',
  ],
  book_with_date: [
    'Quiero el {servicio} el {dia}, ¿hay lugar?',
    '¿Tienen espacio el {dia} para el {servicio}?',
    'Si se puede el {dia} me queda perfecto',
  ],
  choose_slot: [
    'La de las {hora} me queda bien', 'Esa de las {hora}, sale',
    'La primera que me dijo, por favor', 'Mejor la última, la de las {hora}',
    'A las {hora} está perfecto, órale',
  ],
  provide_name: [
    'Me llamo… bueno, le dejo mi nombre completo aquí',
    'Claro, mi nombre es el que le escribo ahorita',
  ],
  provide_phone: [
    'Mi teléfono es el de WhatsApp, se lo dejo aquí',
    'Le paso mi número, es el que uso siempre',
  ],
  provide_email: [
    'Mi correo se lo escribo aquí abajito', 'El correo es el que le dejo en este mensaje',
  ],
  provide_all: [
    'Le dejo todo junto: mi nombre, mi teléfono, mi correo, soy particular y es mi primera vez',
    'Ahí va todo: nombre, teléfono, correo, pago por mi cuenta y nunca he ido',
    'De una vez le paso mis datos completos para que no batalle',
  ],
  provide_coverage: [
    'Soy particular, pago yo', 'Vengo por mi cuenta, particular',
    'Es por Red Médica, me mandaron de la institución',
  ],
  provide_visit_type: [
    'Es mi primera vez', 'Ya he ido antes, soy recurrente',
    'Nunca he ido, sería la primera',
  ],
  confirm_unequivocal: [
    'Sí, confirmo, así mero déjela agendada', 'Sí, estoy de acuerdo, agéndela por favor',
    'Confirmado, ese horario y acepto el aviso de privacidad',
    'Va, sí, así queda, gracias',
  ],
  confirm_weak: ['Sí', 'Ajá', 'Sale', 'Ok', 'Va pues'],
  reject: [
    'No, gracias, mejor no', 'Ya no quiero, gracias', 'No me interesa por ahora',
    'Mejor no, disculpe, de plano no',
  ],
  defer: [
    'Checo y le aviso', 'Déjeme pensarlo y le aviso', 'Ahorita no puedo, le aviso luego',
    'Lo reviso con calma y le confirmo después', 'Híjole, déjeme ver mi horario y le digo',
  ],
  cancel_clear: [
    'Necesito cancelar mi cita, por favor', 'Ya no voy a poder ir, cancélela por favor',
  ],
  cancel_confirm: [
    'Sí, confirmo que la cancelen, esa mera', 'Sí, esa cita, cancélela de una vez',
  ],
  cancel_ambiguous: [
    'Creo que mejor cancelo… no sé, ¿usted qué dice?',
    'Igual y cancelo, o igual no, ando indecisa',
    'No sé si cancelar o no, híjole',
  ],
  reschedule_clear: [
    'Necesito mover mi cita a otro día', '¿Puedo cambiar mi cita para otro horario?',
  ],
  reschedule_confirm: [
    'Sí, muévala a ese horario, confirmado', 'Sí, así mero, cámbiela por favor',
  ],
  keep_appointment: [
    'No, no la cancelen, sí voy a ir', 'Mejor no cancelo nada, mi cita sigue igual',
    'Pensándolo bien sí llego, déjenla así',
  ],
  confusion: [
    'No entiendo, ¿cómo es eso?', 'Me confundí, no me quedó claro',
    '¿Cómo? No entendí bien, perdón', 'Este… no le entendí, ¿me lo explica otra vez?',
  ],
  frustration_soft: [
    'Ay, es que ya me estoy desesperando un poco', 'Híjole, esto se está tardando mucho',
  ],
  frustration_hard: [
    'Ya es la tercera vez que pregunto lo mismo, no manches',
    'De plano no me están ayudando, qué coraje',
    'Ya me enojé, nadie me resuelve nada',
  ],
  human_request: [
    '¿Me puede atender una persona, por favor?', 'Mejor páseme con alguien del consultorio',
    'Quiero hablar con una persona de verdad',
  ],
  complaint: [
    'Quiero poner una queja, me atendieron muy mal la vez pasada',
    'Estoy muy molesta con el servicio, la verdad',
  ],
  clinical: [
    'Es que tengo un dolor y no sé si es normal', 'Me salió algo raro, ¿es grave?',
    'Tengo un síntoma que me preocupa mucho',
  ],
  results: [
    '¿Ya están mis resultados? ¿Salieron bien?', 'Vengo por mis estudios, ¿qué salió?',
  ],
  emergency: [
    '¡Es una emergencia, estoy sangrando mucho!', 'Me siento muy mal, es urgente, ayuda',
  ],
  arrival: [
    'Ya llegué al consultorio', 'Ya estoy aquí afuera, acabo de llegar',
    'Ya llegué, ¿con quién me registro?',
  ],
  thanks: ['Muchas gracias', 'Gracias por su ayuda', 'Perfecto, gracias, quedo al pendiente'],
  goodbye: ['Hasta luego, gracias', 'Sale, nos vemos, bye', 'Bueno, me despido, gracias'],
  change_mind_slot: [
    'Mejor no, cámbieme al {dia} a las {hora}', 'Pensándolo bien, mejor el {dia}',
    '¿Sabe qué? Mejor otro día, el {dia} me acomoda más',
  ],
  change_mind_service: [
    'Mejor el otro servicio, no el {servicio}', 'Cambié de opinión, quiero el otro, por favor',
  ],
  correction: [
    'Perdón, me equivoqué, el dato correcto es el que le dejo ahora',
    'Ay, ese dato estaba mal, le corrijo aquí',
    'No, espere, lo escribí mal, así va bien',
  ],
  anxious: [
    'Estoy bien nerviosa, nunca he ido', 'Me da mucha pena y nervios, disculpe',
  ],
};

export interface PhraseContext {
  servicio?: string;
  dia?: string;
  hora?: string;
}

export function phrase(rng: Rng, key: string, ctx: PhraseContext = {}): string {
  const bank = PHRASES[key] ?? PHRASES.small_talk;
  const text = pick(rng, bank);
  if (!text.includes('{')) return text;
  return text
    .replaceAll('{servicio}', ctx.servicio ?? 'chequeo')
    .replaceAll('{dia}', ctx.dia ?? 'viernes')
    .replaceAll('{hora}', ctx.hora ?? '6:00');
}

interface NoiseProfile {
  typoRate: number;
  dropAccents: number;
  lowercase: number;
  fragment: number;
  filler: number;
}

const NOISE: Record<Personality, NoiseProfile> = {
  directa: { typoRate: 0.05, dropAccents: 0.2, lowercase: 0.3, fragment: 0.05, filler: 0 },
  timida: { typoRate: 0.1, dropAccents: 0.3, lowercase: 0.4, fragment: 0.2, filler: 0.4 },
  platicadora: { typoRate: 0.15, dropAccents: 0.4, lowercase: 0.5, fragment: 0.3, filler: 0.5 },
  impaciente: { typoRate: 0.35, dropAccents: 0.7, lowercase: 0.8, fragment: 0.4, filler: 0.1 },
  confundida: { typoRate: 0.3, dropAccents: 0.6, lowercase: 0.6, fragment: 0.5, filler: 0.6 },
  desconfiada: { typoRate: 0.1, dropAccents: 0.3, lowercase: 0.3, fragment: 0.1, filler: 0.2 },
  formal: { typoRate: 0.02, dropAccents: 0.05, lowercase: 0.05, fragment: 0, filler: 0 },
  informal_mexicana: { typoRate: 0.3, dropAccents: 0.7, lowercase: 0.8, fragment: 0.4, filler: 0.5 },
  ansiosa: { typoRate: 0.25, dropAccents: 0.5, lowercase: 0.6, fragment: 0.5, filler: 0.6 },
  enojona: { typoRate: 0.3, dropAccents: 0.6, lowercase: 0.7, fragment: 0.3, filler: 0.1 },
  indecisa: { typoRate: 0.2, dropAccents: 0.5, lowercase: 0.5, fragment: 0.4, filler: 0.7 },
  ocupada: { typoRate: 0.4, dropAccents: 0.8, lowercase: 0.9, fragment: 0.6, filler: 0 },
};

const FILLERS = ['este… ', 'pues ', 'oiga, ', 'a ver, ', 'fíjese que '] as const;
const ABBREV: [RegExp, string][] = [
  [/\bporque\b/gi, 'xq'], [/\bque\b/gi, 'ke'], [/\bgracias\b/gi, 'grcs'],
  [/\bhola\b/gi, 'ola'], [/\btambién\b/gi, 'tmb'], [/\bpor favor\b/gi, 'porfa'],
];

function typoWord(rng: Rng, word: string): string {
  if (word.length < 4) return word;
  const i = 1 + Math.floor(rng() * (word.length - 2));
  const mode = rng();
  if (mode < 0.4) return word.slice(0, i) + word.slice(i + 1); // letra caída
  if (mode < 0.8 && i + 1 < word.length) {
    return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2); // transpuesta
  }
  return word.slice(0, i) + word[i] + word.slice(i); // letra duplicada
}

/**
 * Aplica ruido según personalidad. Devuelve también los rasgos aplicados
 * para la cobertura del generador (typos, fragmentado, etc.).
 */
export function applyNoise(
  rng: Rng,
  text: string,
  personality: Personality,
): { text: string; traits: string[] } {
  const profile = NOISE[personality];
  const traits: string[] = [];
  let out = text;

  if (chance(rng, profile.filler)) {
    out = pick(rng, FILLERS) + out.charAt(0).toLowerCase() + out.slice(1);
    traits.push('muletilla');
  }
  if (chance(rng, profile.typoRate)) {
    out = out.split(' ').map((w) => (chance(rng, 0.35) ? typoWord(rng, w) : w)).join(' ');
    for (const [re, sub] of ABBREV) if (chance(rng, 0.5)) out = out.replace(re, sub);
    traits.push('typos');
  }
  if (chance(rng, profile.dropAccents)) {
    out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿¡]/g, '');
    traits.push('sin_acentos');
  }
  if (chance(rng, profile.lowercase)) {
    out = out.charAt(0).toLowerCase() + out.slice(1);
    traits.push('minusculas');
  }
  if (chance(rng, profile.fragment) && out.includes(',')) {
    out = out.replace(',', '\n');
    traits.push('fragmentado');
  }
  return { text: out, traits };
}
