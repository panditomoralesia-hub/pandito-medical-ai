/**
 * Caso 2026-12-17: la paciente dio nombre/teléfono/correo y contestó
 * «IMSS» a RED MEDICA/particular. Una persona intervino desde la
 * página: el 7:20 p.m. del 18 ya no estaba disponible y ofreció el
 * 8:00 p.m.; la paciente aceptó («Si está bien») e Inés volvió al
 * 7:20 y repitió RED MEDICA/particular. IMSS = RED MEDICA, la oferta
 * humana aceptada manda sobre el horario anterior y sigue la
 * confirmación final sin repetir ningún dato ya dado. La visita
 * (recurrente/primera vez) ya no se pregunta desde 2026-12-19.
 */
import { describe, expect, it } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  extractCoverageFromText,
  humanAlternativeOfferReply,
  parseHumanAlternativeOffer,
} from '../worker/integrations/deepseek';

const HUMAN_OFFER =
  'Buenos días, habla la señora Inés Carranza. Mire, disculpe, la cita de las 7:20 P.M. ya no está disponible para el día 18 de diciembre. ¿Le puedo ofrecer la cita de las 8:00 P.M.?';

const history = [
  {
    role: 'assistant' as const,
    content:
      'Perfecto 😊 Le anoto el viernes 18 de diciembre a las 7:20 p.m. 👩 ¿Me deja su nombre completo?',
  },
  { role: 'user' as const, content: 'Ana López García' },
  {
    role: 'assistant' as const,
    content: 'Perfecto, gracias 🙏 📱 ¿Me deja su teléfono de WhatsApp o móvil?',
  },
  { role: 'user' as const, content: '4730000000' },
  {
    role: 'assistant' as const,
    content:
      'Gracias 🙏 📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.',
  },
  { role: 'user' as const, content: 'ana.prueba@example.com' },
  {
    role: 'assistant' as const,
    content: 'Gracias 🙏 🏥 ¿Es paciente de RED MEDICA o particular?',
  },
  { role: 'user' as const, content: 'IMSS' },
  { role: 'assistant' as const, content: HUMAN_OFFER },
];

describe('intervención humana + IMSS', () => {
  it.each(['IMSS', 'imss', 'Del IMSS', 'Por el IMSS', 'ISSSTE', 'tengo IMSS'])(
    'IMSS/ISSSTE a secas = RED MEDICA: %s',
    (text) => {
      expect(extractCoverageFromText(text)).toBe('RED MEDICA');
    },
  );

  it('negado o en pregunta no registra RED MEDICA', () => {
    expect(extractCoverageFromText('No tengo IMSS')).toBeNull();
    expect(extractCoverageFromText('¿Aceptan IMSS?')).toBeNull();
    expect(extractCoverageFromText('particular, no IMSS')).toBe('Particular');
  });

  it('parsea la oferta humana: 18 dic 8:00 p.m., no el 7:20 no disponible', () => {
    expect(parseHumanAlternativeOffer(HUMAN_OFFER, '2026-12-17')).toMatchObject({
      date: '2026-12-18',
      time: '20:00',
    });
  });

  it('sin aceptación todavía no cambia el horario anotado', () => {
    const state = bookingFlowState(history, '', null, '2026-12-17');
    expect(state.slotTime).toBe('19:20');
  });

  it('aceptada la oferta manda 8:00 y sigue la confirmación final sin repetir datos', () => {
    const state = bookingFlowState(history, 'Si está bien', null, '2026-12-17');
    expect(state.active).toBe(true);
    expect(state.slotDate).toBe('2026-12-18');
    expect(state.slotTime).toBe('20:00');
    expect(state.has).toEqual({
      nombre: true,
      telefono: true,
      correo: true,
      cobertura: true,
      visita: false,
    });
    const next = bookingContinuationFallback(
      history,
      'Si está bien',
      null,
      '2026-12-17',
    );
    // Sin pregunta de visita (2026-12-19): con horario y datos
    // completos, la continuación es la confirmación final, que sí
    // nombra el horario aceptado (8:00 p.m.).
    expect(next).toContain('¿Confirmo su cita');
    expect(next).toContain('8:00 p.m.');
    expect(next).not.toContain('Seguimos con el');
    expect(next).not.toMatch(/recurrente|primera vez/i);
    expect(next).not.toMatch(
      /7:20|nombre completo|teléfono|correo electrónico|RED MEDICA o particular/i,
    );
  });

  it('respuesta determinista reconoce el cambio humano', () => {
    const reply = humanAlternativeOfferReply(
      history,
      'Si está bien',
      null,
      '2026-12-17',
    );
    expect(reply).toContain('8:00 p.m.');
    expect(reply).toContain('¿Confirmo su cita');
    expect(reply).not.toMatch(/recurrente|primera vez/i);
    expect(reply).not.toMatch(/RED MEDICA o particular/i);
  });

  it('un «sí» sin oferta humana previa no inventa horario', () => {
    expect(
      humanAlternativeOfferReply(history.slice(0, -1), 'Si está bien', null, '2026-12-17'),
    ).toBeNull();
  });
});
