/**
 * Regresión 2026-12-17: durante captura de datos Inés repetía en
 * cada mensaje «Gracias 🙏 Seguimos con el martes 22… 5:20 p.m..»
 * (robótico y doble punto). Ahora: acuse corto variado + solo la
 * siguiente pregunta. El horario solo va al elegirlo/cambiarlo, si
 * la paciente lo pregunta o en el resumen final.
 */
import { describe, expect, it } from 'vitest';
import {
  bookingContinuationFallback,
  naturalSlotChoiceReply,
  validateAssistantReply,
} from '../worker/integrations/deepseek';
import {
  SIMULATOR_CASES,
  decideConversationTurn,
  runSimulator,
  validateConversationReply,
} from '../shared/conversational-engine';

const TODAY = '2026-12-17'; // jueves America/Mexico_City
const SLOT = {
  slotDate: '2026-12-22',
  slotTime: '17:20',
  slotLabel: 'martes 22 de diciembre a las 5:20 p.m.',
};
const history = [
  {
    role: 'assistant' as const,
    content:
      'Perfecto 😊 Le anoto el martes 22 de diciembre a las 5:20 p.m. 👩 ¿Me deja su nombre completo?',
  },
];

describe('captura sin repetir horario (2026-12-17)', () => {
  it('cada dato: acuse corto variado y solo siguiente pregunta', () => {
    const steps: [Record<string, string>, string, string][] = [
      [{ fullName: 'Paciente Sintética Prueba' }, 'Paciente Sintética Prueba', 'teléfono de WhatsApp o móvil'],
      [
        { fullName: 'Paciente Sintética Prueba' },
        '4620000000',
        'correo electrónico',
      ],
      [
        { fullName: 'Paciente Sintética Prueba', phone: '4620000000' },
        'paciente@example.com',
        'RED MEDICA o particular',
      ],
      [
        {
          fullName: 'Paciente Sintética Prueba',
          phone: '4620000000',
          email: 'paciente@example.com',
        },
        'Particular',
        '¿Confirmo su cita del martes 22 de diciembre a las 5:20 p.m. y el aviso de privacidad?',
      ],
    ];
    const acks = new Set<string>();
    for (const [collected, userText, nextQuestion] of steps) {
      const reply = bookingContinuationFallback(
        history,
        userText,
        { ...SLOT, ...collected },
        TODAY,
      );
      expect(reply, userText).toContain(nextQuestion);
      // La visita ya no se pide en ningún paso (decisión 2026-12-19).
      expect(reply, userText).not.toMatch(/recurrente|primera vez/i);
      if (nextQuestion.startsWith('¿Confirmo su cita')) {
        // Confirmación final: el horario sí va, una sola vez, sin la
        // frase robótica ni el doble punto.
        expect(reply, userText).not.toMatch(/Seguimos con el|p\.m\.\./);
        expect(reply?.match(/martes 22/g), userText).toHaveLength(1);
      } else {
        expect(reply, userText).not.toMatch(
          /Seguimos con el|martes 22|5:20|p\.m\.\./,
        );
      }
      acks.add((reply ?? '').split(' ').slice(0, 2).join(' '));
    }
    // No el mismo «Gracias 🙏» robótico en todos los pasos.
    expect(acks.size).toBeGreaterThan(2);
  });

  it('al elegir horario sí se anota una vez, sin p.m..', () => {
    const offer = [
      {
        role: 'assistant' as const,
        content:
          'Tengo disponibilidad el martes 22 de diciembre: 5:20 p.m. y 6:00 p.m. ¿Cuál horario le acomoda?',
      },
    ];
    const reply = naturalSlotChoiceReply(
      offer,
      'Me gustaría el martes 22 de diciembre a las 5:20',
      null,
      TODAY,
    );
    expect(reply).toContain(
      'Le anoto el martes 22 de diciembre a las 5:20 p.m.',
    );
    expect(reply).toContain('nombre completo');
    expect(reply).not.toContain('p.m..');
    expect(reply?.match(/martes 22/g)).toHaveLength(1);
  });

  it('resumen final sí dice el horario una sola vez', () => {
    const reply = bookingContinuationFallback(
      history,
      'Es mi primera vez',
      {
        ...SLOT,
        fullName: 'Paciente Sintética Prueba',
        phone: '4620000000',
        email: 'paciente@example.com',
        coverage: 'particular',
        visitType: 'primera_vez',
      },
      TODAY,
    );
    expect(reply).toContain('¿Confirmo su cita del martes 22 de diciembre');
    expect(reply).not.toContain('p.m..');
    expect(reply?.match(/martes 22/g)).toHaveLength(1);
  });

  it('validador bloquea la frase robótica y el doble punto del modelo', () => {
    const robotic =
      'Gracias 🙏 Seguimos con el martes 22 de diciembre a las 5:20 p.m.. 📱 ¿Me deja su teléfono de WhatsApp o móvil?';
    expect(
      validateAssistantReply(robotic, null, { activeBookingFlow: true }),
    ).toContain('repite_horario_captura');
    expect(validateConversationReply(robotic, { activeFlow: true })).toContain(
      'repite_horario_captura',
    );
  });

  it('simulador: captura sin horario y 100/100', () => {
    for (const id of ['agenda-03', 'agenda-04', 'agenda-05', 'agenda-06']) {
      const simCase = SIMULATOR_CASES.find((c) => c.id === id);
      expect(simCase, id).toBeTruthy();
      const decision = decideConversationTurn(simCase!.input, simCase!.context);
      // La visita ya no se pide en ningún paso (decisión 2026-12-19).
      expect(decision.reply, id).not.toMatch(/recurrente|primera vez/i);
      if (id === 'agenda-06') {
        // agenda-06 ya es la confirmación final tras la cobertura: el
        // horario sí va, una sola vez, sin frase robótica ni doble punto.
        expect(decision.reply, id).toContain('¿Confirmo su cita');
        expect(decision.reply, id).not.toMatch(/Seguimos|p\.m\.\./);
        expect(decision.reply?.match(/lunes/g), id).toHaveLength(1);
      } else {
        expect(decision.reply, id).not.toMatch(/lunes|6:00|Seguimos|p\.m\.\./);
      }
    }
    const results = runSimulator();
    expect(results).toHaveLength(100);
    expect(results.every((r) => r.passed)).toBe(true);
  });
});
