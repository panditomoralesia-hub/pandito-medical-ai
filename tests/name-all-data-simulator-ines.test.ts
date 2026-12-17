import { describe, expect, it } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  extractCoverageFromText,
  extractEmailFromText,
  extractFullNameFromText,
  extractPhoneFromText,
  extractVisitTypeFromText,
} from '../worker/integrations/deepseek';

const NAME = 'Galilea Nazaret Segovia Rivera';

describe('simulador todos los datos: nombre nunca repetido', () => {
  it.each([
    NAME,
    `Claro que sí, ${NAME}`,
    `Claro que sí ${NAME}`,
    `Por supuesto que sí, ${NAME}`,
    `Sí claro ${NAME}`,
    `Sí, claro: ${NAME}`,
    `Claro, ${NAME}`,
    `Con gusto, ${NAME}`,
    `Gracias, ${NAME}`,
    `Va, ${NAME}`,
    `Ok, ${NAME}`,
    `Perfecto, ${NAME}`,
    `😊 ${NAME}`,
    `${NAME} 🙏`,
    `Soy ${NAME}`,
    `Me llamo ${NAME}`,
    `Mi nombre es ${NAME}`,
    `Mi nombre completo es ${NAME}`,
    `Nombre completo: ${NAME}`,
    `Nombre: ${NAME}`,
    `El mío es ${NAME}`,
    `${NAME}, ese es mi nombre`,
    `Va, muchas gracias\n¿El mío otra vez? 😅\n${NAME}`,
    `Claro que sí, ${NAME}, ¿le mando foto de mi identificación?`,
    `¿Se podría el lunes 21 a las 7:00?\nClaro, ${NAME}`,
    `Claro, entonces el lunes a las 7:20 pm…aún no queda la cita, correcto?\n${NAME}`,
    `${NAME}\n473 000 0000`,
    `473 000 0000\n${NAME}`,
    `${NAME}, 473 000 0000, ana.prueba@example.com, particular, primera vez`,
    `ana.prueba@example.com, primera vez, particular, 473 000 0000, ${NAME}`,
    `Nombre: ${NAME}\nTeléfono: 473 000 0000\nCorreo: ana.prueba@example.com\nParticular\nPrimera vez`,
                              ])('reconoce nombre exacto en: %s', (text) => {
    expect(extractFullNameFromText(text)).toBe(NAME);
  });

  it.each([
    'Segovia Rivera, Galilea Nazaret',
    'ana maría lópez garcía',
    'ANA MARÍA LÓPEZ GARCÍA',
    'Ana María de la López García',
    'Abril López García',
    'Mayo López García',
    'Junio López García',
  ])('reconoce otro nombre válido en: %s', (text) => {
    expect(extractFullNameFromText(text)).not.toBeNull();
  });

  it.each([
    'Claro que sí',
    'Claro que sí, quiero agendar',
    'Por supuesto ana.prueba@example.com',
    'Claro 😊 473 000 0000',
    'Alguna recomendación',
    '¿Alguna recomendación?',
    'quiero agendar una cita',
    'muchas gracias',
    'mi hija Ana María López García',
    'me atendía con la Dra. Ejemplo Sintética',
    'Nombre: no sé',
  ])('no inventa nombre en: %s', (text) => {
    expect(extractFullNameFromText(text)).toBeNull();
  });

  it('datos en cualquier orden quedan recolectados y sigue confirmación', () => {
    const variants = [
      [`Claro que sí, ${NAME}`, '473 000 0000', 'ana.prueba@example.com', 'particular', 'primera vez'],
      ['primera vez', 'particular', 'ana.prueba@example.com', '473 000 0000', NAME],
      [`${NAME}, 473 000 0000, ana.prueba@example.com, particular, primera vez`],
      ['ana.prueba@example.com', NAME, 'primera vez', '473 000 0000', 'particular'],
    ];
    for (const answers of variants) {
      const history: { role: 'user' | 'assistant'; content: string }[] = [
        { role: 'assistant', content: 'Lunes 21 de diciembre: 6:40 p.m. ¿Cuál horario le acomoda?' },
        { role: 'user', content: 'Me interesa el lunes a las 6:40 p.m' },
        { role: 'assistant', content: 'Gracias 🙏 ¿Me deja su nombre completo?' },
      ];
      for (const answer of answers.slice(0, -1)) {
        history.push({ role: 'user', content: answer });
        history.push({ role: 'assistant', content: 'Gracias 😊 ¿Me deja el siguiente dato?' });
      }
      const last = answers[answers.length - 1];
      const state = bookingFlowState(history, last, null, '2026-12-16');
      expect(state.has).toEqual({
        nombre: true, telefono: true, correo: true, cobertura: true, visita: true,
      });
      const next = bookingContinuationFallback(history, last, null, '2026-12-16');
      expect(next).toContain('Confirmo su cita');
      expect(next).not.toMatch(/nombre completo|teléfono|correo electrónico|RED MEDICA o particular|recurrente o es su primera vez/i);
    }
  });

  it('nombre en minúsculas de dos palabras tras pedirlo no se repite', () => {
    const history = [
      { role: 'assistant' as const, content: 'Lunes 21 de diciembre: 6:40 p.m. ¿Cuál horario le acomoda?' },
      { role: 'user' as const, content: 'Me interesa el lunes a las 6:40 p.m' },
      { role: 'assistant' as const, content: 'Gracias 🙏 ¿Me deja su nombre completo?' },
    ];
    const state = bookingFlowState(history, 'ana lopez', null, '2026-12-16');
    expect(state.has.nombre).toBe(true);
    const next = bookingContinuationFallback(history, 'ana lopez', null, '2026-12-16');
    expect(next).toContain('teléfono');
    expect(next).not.toMatch(/nombre completo/i);
  });

  it('extractores de teléfono/correo/cobertura/visita en frases naturales', () => {
    expect(extractPhoneFromText('Claro 😊 473 000 0000')).toBe('4730000000');
    expect(extractEmailFromText('Por supuesto ana.prueba@example.com')).toBe('ana.prueba@example.com');
    expect(extractCoverageFromText('Eh, no sabría decir, particular, supongo')).toBe('Particular');
    expect(extractVisitTypeFromText('Oki, es mi primera vez con la doctora')).toBe('Primera vez');
  });
});
