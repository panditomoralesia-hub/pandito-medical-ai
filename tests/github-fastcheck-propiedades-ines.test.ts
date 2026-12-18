import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { normalizePhone } from '../worker/booking/appointments';
import { validatePatientEmail } from '../worker/integrations/deepseek';
import { validatePatientFullName } from '../worker/lib/patient-name';

/**
 * fast-check (github.com/dubzzz/fast-check, MIT) ya es devDependency.
 * Estas propiedades prueban reglas que deben cumplirse SIEMPRE para
 * cualquier combinación, no solo ejemplos sueltos: el teléfono se
 * normaliza igual venga como venga, un correo aceptado nunca es un
 * typo inalcanzable y una frase conversacional nunca es un nombre.
 * Solo pruebas: no toca producción ni datos de pacientes.
 */
const OPTS = { seed: 20261217, numRuns: 200 } as const;

describe('GitHub fast-check: propiedades de datos de paciente', () => {
  it('teléfono MX: formato libre y lada 52 normalizan al mismo 10 dígitos, idempotente', () => {
    const tenDigits = fc
      .array(fc.integer({ min: 0, max: 9 }), { minLength: 10, maxLength: 10 })
      .map((d) => d.join(''));
    fc.assert(
      fc.property(tenDigits, fc.constantFrom('', '+52 ', '52', '+52 1 '), (digits, prefix) => {
        // +52 1 + 10 dígitos = 13: formato legado WhatsApp, no se recorta aquí.
        if (prefix.includes('1')) return;
        const spaced = `${digits.slice(0, 3)} ${digits.slice(3, 6)}-${digits.slice(6)}`;
        expect(normalizePhone(`${prefix}${spaced}`)).toBe(digits);
        expect(normalizePhone(normalizePhone(`${prefix}${spaced}`))).toBe(digits);
      }),
      OPTS,
    );
  });

  it('correo aceptado: minúsculas, sin espacios, idempotente y nunca typo conocido', () => {
    const local = fc
      .stringMatching(/^[a-z][a-z0-9._-]{0,20}$/)
      .filter((s) => !s.endsWith('.') && !s.includes('..'));
    const goodDomain = fc.constantFrom('gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com.mx');
    fc.assert(
      fc.property(local, goodDomain, fc.boolean(), (user, domain, upper) => {
        const raw = upper ? `${user}@${domain}`.toUpperCase() : ` ${user}@${domain} `;
        const email = validatePatientEmail(raw);
        expect(email).toBe(`${user}@${domain}`);
        expect(validatePatientEmail(email)).toBe(email);
      }),
      OPTS,
    );
    const typoDomain = fc.constantFrom(
      'gmial.com', 'gamil.com', 'hotmial.com', 'gmail.col', 'gmail.con', 'gmail.cmo',
    );
    fc.assert(
      fc.property(local, typoDomain, (user, domain) => {
        expect(validatePatientEmail(`${user}@${domain}`)).toBeNull();
      }),
      OPTS,
    );
  });

  it('nombre: frases conversacionales nunca validan; nombre real sí, idempotente', () => {
    const phrase = fc.constantFrom(
      'alguna recomendacion', 'quiero agendar cita', 'cuanto cuesta',
      'hola buenas tardes', 'gracias por la informacion', 'nombre pendiente',
    );
    fc.assert(
      fc.property(phrase, (p) => {
        expect(validatePatientFullName(p)).toBeNull();
      }),
      OPTS,
    );
    const first = fc.constantFrom('Ana', 'María', 'Guadalupe', 'Fernanda', 'Abril');
    const last = fc.constantFrom('López', 'García', 'Carranza', 'Hernández', 'Segovia');
    fc.assert(
      fc.property(first, last, last, (a, b, c) => {
        const name = validatePatientFullName(`${a} ${b} ${c}`);
        expect(name).not.toBeNull();
        expect(validatePatientFullName(name)).toBe(name);
      }),
      OPTS,
    );
  });
});
