import { describe, expect, it } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  extractFullNameFromText,
} from '../worker/integrations/deepseek';

describe('Inés: nombre tras afirmación amable (caso Galilea 2026-12-16)', () => {
  it('extrae el nombre cuando responde «Claro que sí, …»', () => {
    expect(
      extractFullNameFromText('Claro que sí, Galilea Nazaret Segovia Rivera'),
    ).toBe('Galilea Nazaret Segovia Rivera');
    expect(extractFullNameFromText('Claro, Ana María López García')).toBe(
      'Ana María López García',
    );
    expect(
      extractFullNameFromText('Por supuesto, Ana María López García'),
    ).toBe('Ana María López García');
    expect(extractFullNameFromText('Sí, claro: Ana María López García')).toBe(
      'Ana María López García',
    );
  });

  it('la afirmación sola o con otra intención no se guarda como nombre', () => {
    expect(extractFullNameFromText('Claro que sí')).toBeNull();
    expect(extractFullNameFromText('Claro que sí, quiero agendar')).toBeNull();
    expect(
      extractFullNameFromText('Por supuesto ana.prueba@example.com'),
    ).toBeNull();
    expect(extractFullNameFromText('Claro 😊 473 000 0000')).toBeNull();
  });

  it('tras Particular sigue la confirmación final, sin repetir nombre', () => {
    const history = [
      {
        role: 'assistant' as const,
        content:
          'Lunes 21 de diciembre: 6:40 p.m. y 7:20 p.m. ¿Cuál horario le acomoda?',
      },
      {
        role: 'user' as const,
        content: 'Me interesa el lunes a las 6:40 p.m',
      },
      {
        role: 'assistant' as const,
        content: 'Gracias 🙏 ¿Me deja su nombre completo?',
      },
      {
        role: 'user' as const,
        content: 'Claro que sí, Galilea Nazaret Segovia Rivera',
      },
      {
        role: 'assistant' as const,
        content: 'Gracias, Galilea 😊 ¿Me deja su teléfono de WhatsApp o móvil?',
      },
      { role: 'user' as const, content: 'Claro 😊 473 000 0000' },
      {
        role: 'assistant' as const,
        content:
          'Perfecto, gracias 🌸 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.',
      },
      {
        role: 'user' as const,
        content: 'Por supuesto ana.prueba@example.com',
      },
      {
        role: 'assistant' as const,
        content: 'Gracias 🌞 ¿Es paciente de RED MEDICA o particular?',
      },
    ];
    const userText = 'Eh, no sabría decir, particular, supongo 😕';
    const state = bookingFlowState(history, userText, null, '2026-12-16');
    expect(state.has).toEqual({
      nombre: true,
      telefono: true,
      correo: true,
      cobertura: true,
      visita: false,
    });
    const next = bookingContinuationFallback(history, userText, null, '2026-12-16');
    // Sin pregunta de visita (2026-12-19): sigue la confirmación final.
    expect(next).toContain('¿Confirmo su cita');
    expect(next).toContain('lunes 21 de diciembre a las 6:40 p.m.');
    expect(next).not.toMatch(/recurrente|primera vez/i);
    expect(next).not.toMatch(/nombre completo|teléfono|correo|RED MEDICA/i);
  });
});
