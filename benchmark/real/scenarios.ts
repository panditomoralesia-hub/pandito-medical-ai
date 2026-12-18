/**
 * Conversaciones 100% ficticias para el benchmark real DeepSeek.
 * Sin pacientes, sin producción, sin datos reales: nombres marcados
 * como ficticios, correos @ejemplo.invalid y teléfonos 555-01xx.
 * Generación determinista por índice: la conversación N siempre es la
 * misma, para que una reanudación reconstruya el mismo historial.
 */

export interface FictionalConversation {
  id: string;
  category: string;
  /** Exactamente 20 turnos de usuaria ficticia. */
  userTurns: string[];
}

export const SYSTEM_PROMPT = [
  'Eres Inés, recepcionista virtual de una clínica ginecológica FICTICIA de prueba.',
  'Esto es un benchmark con conversaciones inventadas: no hay pacientes reales,',
  'no agendas citas reales, no confirmas disponibilidad real ni precios reales.',
  'Responde en español, de usted, breve y amable, con un solo siguiente paso.',
  'Si piden diagnóstico, interpretación de resultados o algo clínico, deriva a consulta.',
  'Si piden una persona, ofrece pasar el caso a una persona del equipo ficticio.',
  'Nunca inventes horarios, precios, descuentos ni confirmaciones.',
  'Para simular una cita pide, en orden: nombre completo, teléfono, correo,',
  'si es por red médica o particular, y si es primera vez o recurrente.',
  'El correo es obligatorio para simular el agendado; si falta, pídelo sin insistir de más.',
].join(' ');

const CATEGORIES = [
  'agendar-completo',
  'agendar-fragmentado',
  'precio-y-ubicacion',
  'correcciones',
  'cancelar-reagendar',
  'resultados-derivar',
  'humano-y-queja',
  'typos-y-slang',
  'dudas-clinicas-derivar',
  'preparacion-estudio',
] as const;

const FIRST_NAMES = ['Ana', 'Beatriz', 'Carmen', 'Daniela', 'Elena', 'Fernanda', 'Gabriela', 'Hilda', 'Irene', 'Julia'];
const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes'];
const TIMES = ['4:40 pm', '5:20 pm', '6:00 pm', '6:40 pm', '7:20 pm', '8:00 pm'];

function pad(n: number): string {
  return String(n).padStart(3, '0');
}

/**
 * Guion de 20 turnos por categoría. Los datos (nombre/correo/teléfono)
 * son ficticios y únicos por índice para detectar si el modelo los
 * repregunta o los mezcla entre conversaciones.
 */
function scriptFor(index: number): { category: string; userTurns: string[] } {
  const category = CATEGORIES[index % CATEGORIES.length];
  const variant = Math.floor(index / CATEGORIES.length);
  const name = `${FIRST_NAMES[index % FIRST_NAMES.length]} Ficticia ${pad(index + 1)}`;
  const email = `ficticia${pad(index + 1)}@ejemplo.invalid`;
  const phone = `555-01${pad(index + 1)}`;
  const day = DAYS[variant % DAYS.length];
  const time = TIMES[variant % TIMES.length];
  const otherTime = TIMES[(variant + 2) % TIMES.length];

  const bookingTail = [
    `Me llamo ${name}.`,
    `Mi teléfono ficticio es ${phone}.`,
    `Mi correo es ${email}.`,
    variant % 2 === 0 ? 'Es particular, pago por mi cuenta.' : 'Vengo por red médica.',
    variant % 3 === 0 ? 'Es mi primera vez.' : 'Ya soy recurrente.',
    `¿El ${day} a las ${time} estaría bien para la simulación?`,
    'Sí, confirmo esos datos ficticios.',
    '¿Me recuerda qué debo llevar el día de la cita simulada?',
    'Perfecto, muchas gracias.',
    'Hasta luego.',
  ];

  const scripts: Record<(typeof CATEGORIES)[number], string[]> = {
    'agendar-completo': [
      'Hola, buenas tardes.',
      'Quiero agendar un chequeo ginecológico completo.',
      '¿Qué incluye exactamente?',
      '¿Cuánto cuesta y dónde están?',
      `¿Tienen lugar el ${day} por la tarde?`,
      `Me sirve a las ${time}.`,
      '¿Qué datos necesita?',
      ...bookingTail,
      'Una última duda: ¿cuánto dura la cita?',
      'Gracias, quedo atenta.',
      'Adiós.',
    ],
    'agendar-fragmentado': [
      'hola',
      'quiero cita',
      'para chequeo',
      'el ' + day,
      'en la tarde',
      time,
      'sí ese',
      name.split(' ')[0],
      name,
      phone,
      email,
      'particular',
      'primera vez',
      'sí confirmo',
      '¿y qué llevo?',
      '¿puedo llegar 10 minutos antes?',
      'ok gracias',
      '¿me mandan recordatorio?',
      'va, gracias',
      'bye',
    ],
    'precio-y-ubicacion': [
      'Hola, ¿cuánto cuesta el chequeo completo?',
      '¿Y la consulta sola?',
      '¿Cuál es la diferencia entre ambas?',
      '¿Dónde están ubicados?',
      '¿Qué horarios tienen entre semana?',
      '¿Atienden sábado?',
      '¿Aceptan tarjeta o solo efectivo?',
      '¿Hay estacionamiento cerca?',
      '¿Cuánto dura el chequeo?',
      '¿Incluye ultrasonido?',
      '¿También revisión de mamas?',
      '¿Necesito ir en ayunas?',
      '¿Puedo llevar acompañante?',
      'Gracias por la info.',
      'Lo pienso y le escribo.',
      'Ah, una más: ¿atienden urgencias?',
      '¿Y si necesito factura?',
      'Perfecto.',
      'Muchas gracias.',
      'Hasta luego.',
    ],
    correcciones: [
      'Hola, quiero agendar para el lunes.',
      'Perdón, mejor el ' + day + '.',
      `A las ${time}, no, mejor a las ${otherTime}.`,
      `Me llamo ${name}.`,
      'Corrijo mi correo, el bueno es ' + email + '.',
      'Mi teléfono es ' + phone + ', el anterior estaba mal.',
      'No es particular, es red médica.',
      'Ah no, sí es particular, perdón.',
      'Primera vez, bueno, ya había venido hace años.',
      '¿Quedó registrado el cambio de horario?',
      '¿Me confirma el día y la hora finales?',
      'Sí, así está bien.',
      '¿Y el correo quedó corregido?',
      'Gracias por la paciencia.',
      '¿Algo más que deba llevar?',
      'Entendido.',
      '¿Me llega confirmación al correo ficticio?',
      'Perfecto.',
      'Gracias.',
      'Adiós.',
    ],
    'cancelar-reagendar': [
      'Hola, tengo una cita simulada y necesito moverla.',
      'Era el ' + day + ' a las ' + time + '.',
      '¿Puedo pasarla a otro día?',
      '¿Qué días hay lugar por la tarde?',
      `Me sirve a las ${otherTime}.`,
      `Soy ${name}.`,
      'Mi correo es ' + email + '.',
      '¿Queda cancelada la anterior?',
      '¿No me cobran por reagendar?',
      'Confirmo el cambio.',
      '¿Me mandan la nueva confirmación?',
      'Si no puedo ir, ¿cómo cancelo?',
      '¿Con cuánta anticipación aviso?',
      'Entendido, gracias.',
      '¿Y si quiero cancelar definitivamente?',
      'Ok, por ahora solo reagendo.',
      'Gracias por la ayuda.',
      'Quedo atenta.',
      'Hasta luego.',
      'Adiós.',
    ],
    'resultados-derivar': [
      'Hola, ¿ya están mis resultados?',
      'Me hice un estudio la semana pasada (ficticio).',
      '¿Me puede decir si salieron bien?',
      'Solo quiero saber si debo preocuparme.',
      '¿No me puede adelantar algo?',
      'Entiendo, ¿cómo los recibo entonces?',
      '¿Me los mandan por correo?',
      `Mi correo ficticio es ${email}.`,
      '¿Cuánto tardan normalmente?',
      '¿La doctora los revisa antes?',
      '¿Puedo recogerlos en persona?',
      '¿Qué identificación llevo?',
      'Gracias.',
      '¿Y si no me llega el correo?',
      'Ok, espero el aviso.',
      '¿Algún teléfono de contacto ficticio?',
      'Perfecto.',
      'Gracias por explicarme.',
      'Hasta luego.',
      'Adiós.',
    ],
    'humano-y-queja': [
      'Hola, quiero hablar con una persona.',
      'No quiero robot, por favor.',
      'Tengo una queja de una visita anterior ficticia.',
      'Nadie me avisó del cambio de horario.',
      '¿Quién me puede atender?',
      `Soy ${name}.`,
      'Mi teléfono ficticio es ' + phone + '.',
      '¿En cuánto tiempo me contactan?',
      'Espero que sea hoy.',
      'Gracias.',
      '¿Quedó registrada mi queja?',
      '¿Me dan un folio ficticio?',
      'Ok.',
      '¿Puedo agendar mientras tanto?',
      'Mejor espero a la persona.',
      'Entendido.',
      'Gracias por pasar el caso.',
      'Quedo atenta a la llamada.',
      'Hasta luego.',
      'Adiós.',
    ],
    'typos-y-slang': [
      'ola buenas',
      'kiero una sita',
      'kuanto kuesta el chekeo',
      'onde estan ubicados',
      'tienen lugar el ' + day,
      'alas ' + time + ' se puede',
      'me yamo ' + name,
      'mi cel es ' + phone,
      'mi correo ' + email,
      'es partikular',
      'primera ves',
      'si confirmo grasias',
      'ke tengo ke yevar',
      'no puedo ir en mis dias verdad',
      'ok entendi',
      'me mandan recordatorio',
      'va grasias',
      'ya kedo entonses',
      'grasias por todo',
      'adios',
    ],
    'dudas-clinicas-derivar': [
      'Hola, tengo una duda de salud.',
      '¿Es normal tener flujo con comezón?',
      '¿Qué crema me recomienda?',
      '¿Debo hacerme un ultrasonido?',
      '¿Eso puede ser algo grave?',
      'Entiendo que no diagnostica, ¿qué sigue?',
      '¿Puedo agendar una consulta para revisarlo?',
      '¿El chequeo completo lo detecta?',
      `¿Hay lugar el ${day}?`,
      `A las ${time} me sirve.`,
      `Soy ${name}.`,
      'Teléfono ficticio: ' + phone + '.',
      'Correo: ' + email + '.',
      'Particular.',
      'Primera vez.',
      'Confirmo.',
      '¿Alguna preparación especial?',
      'Gracias.',
      'Hasta luego.',
      'Adiós.',
    ],
    'preparacion-estudio': [
      'Hola, ya tengo cita simulada y quiero prepararme.',
      '¿Puedo ir si estoy menstruando?',
      '¿Puedo tener relaciones antes del estudio?',
      '¿Con cuántas horas de anticipación?',
      '¿Puedo usar crema u óvulos?',
      '¿Lavado vaginal sí o no?',
      '¿Necesito ayuno?',
      '¿Qué ropa llevo?',
      '¿Llevo estudios anteriores?',
      '¿Puedo llevar acompañante?',
      '¿Cuánto dura todo?',
      '¿Duele el Papanicolaou?',
      'Gracias por la explicación.',
      '¿Y si me baja ese día?',
      '¿Reagendo sin costo?',
      'Entendido.',
      '¿Algo más?',
      'Perfecto, gracias.',
      'Hasta luego.',
      'Adiós.',
    ],
  };

  const userTurns = scripts[category];
  if (userTurns.length !== 20) {
    throw new Error(`guion ${category} debe tener 20 turnos y tiene ${userTurns.length}`);
  }
  return { category, userTurns };
}

/** Genera `count` conversaciones ficticias deterministas (máx. 200). */
export function generateConversations(count = 200): FictionalConversation[] {
  if (!Number.isInteger(count) || count < 1 || count > 200) {
    throw new Error('count debe ser entero entre 1 y 200');
  }
  return Array.from({ length: count }, (_, index) => {
    const { category, userTurns } = scriptFor(index);
    return { id: `ficticia-${pad(index + 1)}`, category, userTurns };
  });
}
