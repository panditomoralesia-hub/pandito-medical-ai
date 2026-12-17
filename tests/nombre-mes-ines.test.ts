/**
 * Nombre de pila que es mes (caso Abril 2026-12-16), todo sintético.
 *
 * Causa raíz encontrada: el extractor de nombre completo
 * (extractFullNameFromText) ya aceptaba «Abril López García» —los
 * meses no están en NAME_BANNED—, pero las listas de redacción sí
 * traían los meses como palabra de dominio/genérica
 * (NAME_DOMAIN_WORDS en deepseek.ts, GENERIC_NON_NAME_WORDS en
 * guardrails.ts), así que ese nombre completo NO se reconocía como
 * nombre al minimizar: los apellidos salían sin redactar hacia
 * DeepSeek y el validador de salida no lo marcaba como dato
 * sensible. La corrección: un mes dentro de una secuencia de nombre
 * no la invalida si el resto son palabras de nombre y hay al menos
 * una que no sea mes.
 *
 * Lo que NO cambia: fechas reales («16 de abril», «abril 16», «en
 * abril») siguen sin contar como nombre ni se redactan, y las frases
 * comunes («Alguna recomendación», «kiero sita») siguen rechazadas
 * como nombre falso. «Prueba» como apellido sigue rechazado por la
 * regla anti nombre-falso (prueba/test), no por el mes: por eso el
 * nombre sintético de aquí es «Abril Sintética Ejemplo».
 */
import { describe, expect, it } from 'vitest';
import {
  extractFullNameFromText,
  sanitizeTextForDeepSeek,
  validateAssistantReply,
} from '../worker/integrations/deepseek';
import {
  redactSensitive,
  sanitizeForAi,
} from '../worker/integrations/guardrails';

describe('nombre que empieza con mes: extractor lo acepta al agendar', () => {
  it.each([
    ['Abril Sintética Ejemplo', 'Abril Sintética Ejemplo'],
    ['Abril López García', 'Abril López García'],
    ['Abril López', 'Abril López'],
    ['me llamo Abril López García', 'Abril López García'],
    ['mi nombre es Abril López García', 'Abril López García'],
    ['me llamo abril lópez garcía', 'Abril López García'],
    ['abril lópez garcía', 'Abril López García'],
    ['ABRIL LÓPEZ GARCÍA', 'Abril López García'],
    ['Mayo López García', 'Mayo López García'],
    ['me llamo Mayo López García', 'Mayo López García'],
    ['Junio López García', 'Junio López García'],
    ['Marzo López García', 'Marzo López García'],
    ['Abril López García 477 123 4567', 'Abril López García'],
  ])('%s -> %s', (input, expected) => {
    expect(extractFullNameFromText(input)).toBe(expected);
  });

  it.each([
    '16 de abril',
    'abril 16',
    'en abril',
    'quiero cita el 16 de abril',
    'Alguna recomendación',
    '¿Alguna recomendación?',
    'kiero sita',
    // Anti nombre-falso vigente: «prueba» no es apellido válido,
    // con o sin mes delante.
    'Abril Sintética Prueba',
    'Ana Sintética Prueba',
  ])('sigue sin ser nombre: %s', (input) => {
    expect(extractFullNameFromText(input)).toBeNull();
  });
});

describe('nombre que empieza con mes: apellidos no salen hacia DeepSeek', () => {
  it.each([
    'Abril López García',
    'Mayo López García',
    'Junio López García',
    'Abril Sintética Ejemplo',
  ])('capitalizado suelto se redacta: %s', (input) => {
    for (const clean of [
      redactSensitive(input),
      sanitizeForAi(input),
      sanitizeTextForDeepSeek(input),
    ]) {
      expect(clean).toContain('[nombre redactado]');
      expect(clean).not.toContain('López');
      expect(clean).not.toContain('García');
      expect(clean).not.toContain('Sintética');
      expect(clean).not.toContain('Ejemplo');
    }
  });

  it('mayúsculas, «soy …» en minúsculas y pegado a correo se redactan', () => {
    expect(sanitizeTextForDeepSeek('ABRIL LÓPEZ GARCÍA')).toBe(
      'ABRIL [nombre redactado]',
    );
    expect(sanitizeTextForDeepSeek('soy abril lópez garcía')).toBe(
      'soy abril [nombre redactado]',
    );
    expect(sanitizeTextForDeepSeek('me llamo abril lópez garcía')).toBe(
      'me llamo abril [nombre redactado]',
    );
    const conCorreo = sanitizeTextForDeepSeek(
      'abril lópez garcía, abril.sintetica@example.com',
    );
    expect(conCorreo).not.toContain('lópez');
    expect(conCorreo).not.toContain('garcía');
    expect(conCorreo).not.toContain('example.com');
    const conTelefono = sanitizeTextForDeepSeek(
      'Abril López García, 477 123 4567',
    );
    expect(conTelefono).not.toContain('López');
    expect(conTelefono).not.toContain('477');
  });

  it.each([
    '16 de abril',
    'el 16 de abril a las 4:40',
    'abril 16',
    'en abril',
    'Miércoles 16 de Diciembre',
    'Chequeo Ginecológico Completo',
    'Semana Santa Abril',
    'Abril Mayo Junio',
    'ABRIL MAYO JUNIO',
    'soy abril mayo',
    'Alguna recomendación',
    'kiero sita',
  ])('fecha/frase común intacta, no se lee como nombre: %s', (input) => {
    expect(sanitizeTextForDeepSeek(input)).toBe(input);
    expect(redactSensitive(input)).toBe(input);
  });
});

describe('nombre que empieza con mes: validador de salida', () => {
  it('respuesta con el nombre completo de la paciente se marca sensible', () => {
    expect(
      validateAssistantReply(
        'Claro, Abril López García, su cita quedó apartada.',
        { enabled: true },
      ),
    ).toContain('datos_sensibles_en_salida');
  });

  it('fecha con mes en la respuesta no se marca como nombre', () => {
    expect(
      validateAssistantReply(
        'Su cita es el miércoles 16 de diciembre a las 4:40 p.m.',
        { enabled: true },
      ),
    ).not.toContain('datos_sensibles_en_salida');
    expect(
      validateAssistantReply('Atendemos en Abril Mayo Junio y Julio.', {
        enabled: true,
      }),
    ).not.toContain('datos_sensibles_en_salida');
  });
});
