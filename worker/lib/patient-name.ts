/**
 * Validación única de identidad de paciente.
 *
 * Una frase conversacional («Alguna recomendación?») jamás es nombre,
 * aunque llegue por Messenger, formulario público, panel, intake
 * durable o una ficha vieja. Todos esos caminos deben pasar por aquí:
 * si no valida, el nombre queda pendiente y se vuelve a pedir; nunca
 * se inventa ni se reutiliza la frase como identidad.
 */

export const PATIENT_NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y']);
// OJO: los meses NO van en PATIENT_NAME_BANNED a propósito. «Abril»/«Mayo»
// son nombre de pila válido dado al agendar («Abril López García»,
// «me llamo Abril …»); las fechas reales («16 de abril», «abril 16»,
// «en abril») ya quedan fuera por dígitos/estructura, no por la
// palabra mes. La regresión vive en tests/nombre-mes-ines.test.ts.
export const PATIENT_NAME_BANNED = new Set([
  'hola', 'buenas', 'buenos', 'dias', 'tardes', 'noches', 'gracias',
  'quiero', 'quisiera', 'agendar', 'agenda', 'cita', 'chequeo',
  'completo', 'completa', 'correo', 'telefono', 'celular', 'whatsapp',
  'messenger', 'paquete', 'promocion', 'doctora', 'doctor', 'ginecologia',
  'integral', 'confirmo', 'confirmar', 'cancelar', 'reagendar', 'precio',
  'cuesta', 'horario', 'disponible', 'informacion', 'ayuda', 'favor',
  'llamo', 'soy', 'reserva', 'reservar',
  'primera', 'vez', 'recurrente', 'particular', 'red', 'medica',
  'mi', 'su', 'es', 'el', 'la', 'los', 'las', 'un', 'una',
  'correcto', 'correcta', 'equivoque', 'mejor', 'este', 'esta',
  'no', 'se', 'nose', 'desconocido', 'desconocida', 'anonimo', 'anonima',
  'prueba', 'test', 'fulana', 'fulano', 'mengana', 'mengano',
  'tal', 'xxx', 'sin', 'tel', 'cel', 'movil', 'numero',
  // Frases administrativas / typos de Messenger: nunca son nombre
  // («kiero sita», «kuanto kuesta», «onde estan», «muchas grasias»,
  // «mañana en la tarde», «tengo seguro», «estoy reglando»,
  // «buen dia», «info porfa»).
  'kiero', 'sita', 'kuanto', 'kuesta', 'onde', 'estan', 'grasias',
  'muchas', 'manana', 'tarde', 'tengo', 'seguro', 'estoy', 'reglando',
  'buen', 'dia', 'info', 'porfa', 'donde', 'cuanto', 'cuando', 'cual',
  'cuales', 'quieres', 'puedo', 'puede', 'tienen', 'atienden',
  'ubicacion', 'direccion', 'horarios', 'servicios', 'consulta',
  'sola', 'solo', 'gobierno', 'pago', 'cuenta', 'gusta', 'gustaria',
  'necesito', 'busco', 'saber', 'quisiera', 'podria', 'manana',
  'hoy', 'ayer', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes',
  'sabado', 'domingo', 'semana', 'mes', 'requisitos', 'resultados',
  'estudio', 'biopsia', 'vph', 'nic', 'persona', 'humano', 'robot',
  'queja', 'gracias', 'hasta', 'luego', 'adios', 'eso', 'todo',
  // Preguntas/frases comunes y contexto publicación: nunca nombre
  // («Alguna recomendación», «¿alguna promoción?», flyer/anuncio).
  'alguna', 'algun', 'alguno', 'recomendacion', 'recomienda',
  'recomiendas', 'promocion', 'publicacion', 'flyer', 'anuncio',
  'foto', 'imagen', 'archivo', 'antes', 'despues', 'para', 'porque',
  'pero', 'como', 'cuando', 'donde', 'cual', 'quien', 'puedes',
  'podrias', 'quiero', 'necesito', 'tienen', 'hay', 'viene', 'voy',
  'ir', 'hacer', 'hacen', 'sirve', 'incluye', 'ofrecen', 'dan',
  'anonimizado', 'anonimizada',
]);

const PATIENT_NAME_INVALID_PHRASES = new Set([
  // Afirmaciones que preceden al nombre real en Messenger.
  'claro', 'claro que si', 'por supuesto', 'supuesto', 'vale',
  'perfecto', 'entendido', 'ok', 'okay',
  // Placeholders internos/demo, nunca identidad.
  'nombre pendiente', 'paciente anonimizado', 'paciente anonimizada',
  'paciente ejemplo', 'paciente prueba', 'paciente nueva',
  'paciente nuevo',
]);

export function validatePatientFullName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const words = raw
    .replace(/[.,;:!?¡¿()[\]{}"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length < 2 || words.length > 10) return null;
  const normalized = words.map((w) =>
    w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
  );
  // Las partículas internas (de la/de los/de las/del) son parte del
  // nombre, no basura: solo se rechazan si no queda nombre real.
  if (
    normalized.some((w) => PATIENT_NAME_BANNED.has(w) && !PATIENT_NAME_PARTICLES.has(w))
  ) {
    return null;
  }
  if (
    words.some(
      (w, i) =>
        !/^[\p{L}][\p{L}'-]*$/u.test(w) ||
        (w.length < 2 && !PATIENT_NAME_PARTICLES.has(normalized[i])),
    )
  ) {
    return null;
  }
  const meaningful = normalized.filter((w) => !PATIENT_NAME_PARTICLES.has(w));
  if (meaningful.length < 2) return null;
  // La secretaria/doctora nombradas en el chat no son la paciente.
  const joined = meaningful.join(' ');
  if (PATIENT_NAME_INVALID_PHRASES.has(joined)) return null;
  if (joined === 'ines carranza' || joined.startsWith('blanca carranza')) {
    return null;
  }
  const allLower = words.every((w) => w === w.toLowerCase());
  const allUpper = words.every((w) => w === w.toUpperCase());
  if (!allLower && !allUpper) return words.join(' ');
  return words
    .map((w, i) =>
      PATIENT_NAME_PARTICLES.has(normalized[i]) && i > 0
        ? normalized[i]
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
    )
    .join(' ');
}
/** Nombre seguro para mostrar; una ficha legada inválida queda pendiente. */
export function patientNameForDisplay(raw: unknown): string {
  return validatePatientFullName(raw) ?? 'Nombre pendiente';
}

/**
 * Argumento del modelo: puede traer solo nombre de pila porque el
 * nombre completo real se resuelve en servidor desde el chat/ficha.
 * Aun así, una frase conversacional nunca es plausible.
 */
export function isPlausiblePatientNameArg(raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.length > 120) return false;
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 10) return false;
  if (words.length >= 2) return validatePatientFullName(raw) !== null;
  const normalized = words[0]
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return (
    /^[\p{L}][\p{L}'-]*$/u.test(words[0]) &&
    !PATIENT_NAME_BANNED.has(normalized) &&
    !PATIENT_NAME_INVALID_PHRASES.has(normalized)
  );
}

/**
 * Nombre de perfil de Messenger (sender.name / participantName de
 * Zernio) SOLO para mostrar en la bandeja del panel cuando aún no hay
 * ficha de paciente: puede ser un solo nombre o apodo, así que NO pasa
 * validatePatientFullName ni sirve como identidad para agendar. Se
 * limpia de controles/espacios y se acota; sin letras no es nombre.
 */
export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();
  if (!cleaned || !/\p{L}/u.test(cleaned)) return null;
  return cleaned;
}
