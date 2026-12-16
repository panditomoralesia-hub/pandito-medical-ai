import { describe, expect, it } from 'vitest';
import { isConsecutiveDuplicateReply } from '../worker/routes/webhooks';
import { extractFullNameFromText } from '../worker/integrations/deepseek';

const now = new Date('2026-12-16T04:47:02.000Z');
const justBefore = '2026-12-16T04:46:55.000Z';

describe('dedupe respuestas consecutivas Inés', () => {
  it('no repite RED MEDICA/particular con otra redacción', () => {
    expect(isConsecutiveDuplicateReply(
      'Perfecto 🙏 Para registrarla bien: ¿su cita sería por RED MEDICA o particular?',
      '🏥 ¿Es paciente de RED MEDICA o particular?',
      justBefore,
      now,
      'gracias',
    )).toBe(true);
  });

  it('no repite texto idéntico normalizado', () => {
    expect(isConsecutiveDuplicateReply(
      '¿Es recurrente o primera vez?',
      '¿Es recurrente o primera vez? 🔁',
      justBefore,
      now,
    )).toBe(true);
  });

  it('permite avanzar a recurrente/primera vez tras Particular', () => {
    expect(isConsecutiveDuplicateReply(
      '🏥 ¿Es paciente de RED MEDICA o particular?',
      '🔁 ¿Es paciente recurrente o es su primera vez?',
      justBefore,
      now,
      'Particular',
    )).toBe(false);
  });

  it('permite confirmación jueves 17 20:00 + privacidad tras Primera vez', () => {
    expect(isConsecutiveDuplicateReply(
      '🔁 ¿Es paciente recurrente o es su primera vez?',
      'Perfecto 🙏 ¿Confirma el jueves 17 a las 8:00 p.m. y acepta el aviso de privacidad?',
      justBefore,
      now,
      'Primera vez',
    )).toBe(false);
  });

  it('permite repetir si la paciente no entendió', () => {
    expect(isConsecutiveDuplicateReply(
      '🏥 ¿Es paciente de RED MEDICA o particular?',
      '🏥 ¿Es paciente de RED MEDICA o particular?',
      justBefore,
      now,
      'no entendí, ¿qué es eso?',
    )).toBe(false);
  });

  it('confirmación jueves 17 20:00 + privacidad una sola vez', () => {
    expect(isConsecutiveDuplicateReply(
      '¿Confirma el jueves 17 a las 8:00 p.m. y acepta el aviso de privacidad?',
      'Solo falta confirmar: ¿está de acuerdo con el aviso de privacidad para agendar el jueves 17 a las 8:00 p.m.?',
      justBefore,
      now,
      'sí',
    )).toBe(true);
  });

  it('captura 2026-12-16 12:27 a. m.: tras «Confirmo gracias» no repite «¿Me confirma que le agende en ese horario?»', () => {
    expect(isConsecutiveDuplicateReply(
      '…a las 8:00 p. m. ¿Me confirma que le agende en ese horario?',
      'Disculpe 🙏 Ya tengo todos sus datos para el jueves 17 de diciembre a las 8:00 p. m. ¿Me confirma que le agende en ese horario?',
      justBefore,
      now,
      'Confirmo gracias',
    )).toBe(true);
  });

  it('«Alguna recomendación» nunca es nombre', () => {
    expect(extractFullNameFromText('Alguna recomendación')).toBeNull();
    expect(extractFullNameFromText('¿Alguna recomendación?')).toBeNull();
    expect(extractFullNameFromText('alguna promocion')).toBeNull();
    expect(extractFullNameFromText('María López García')).toBe('María López García');
  });

  it('ubicación a mitad de flujo + continuar teléfono no es duplicado', () => {
    expect(isConsecutiveDuplicateReply(
      'Gracias 😊 ¿Me deja su teléfono de WhatsApp o móvil?',
      '📍 Estamos en Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.\nGracias 🙏 Seguimos con el lunes 21 de diciembre a las 6:00 p.m. ¿Me deja su teléfono de WhatsApp o móvil?',
      justBefore,
      now,
      'Por donde queda la ubicación?',
    )).toBe(false);
  });

  it('no bloquea fuera de la ventana de 10 minutos', () => {
    expect(isConsecutiveDuplicateReply(
      '🏥 ¿Es paciente de RED MEDICA o particular?',
      '🏥 ¿Es paciente de RED MEDICA o particular?',
      '2026-12-16T04:30:00.000Z',
      now,
    )).toBe(false);
  });
});
