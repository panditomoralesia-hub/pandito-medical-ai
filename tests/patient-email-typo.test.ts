import { describe, expect, it } from 'vitest';
import { extractEmailFromText, validatePatientEmail } from '../worker/integrations/deepseek';

describe('correo de paciente con error de dedo', () => {
  it('rechaza terminaciones mal escritas para que Inés pida corregirlo', () => {
    expect(validatePatientEmail('ana@gmail.col')).toBeNull();
    expect(validatePatientEmail('ana@hotmail.con')).toBeNull();
    expect(validatePatientEmail('ana@gmial.com')).toBeNull();
    expect(validatePatientEmail('ana@hotmial.com')).toBeNull();
    expect(extractEmailFromText('mi correo es ana@gmail.col')).toBeNull();
  });

  it('acepta correos reales, incluido .co y .mx', () => {
    expect(validatePatientEmail('ana@gmail.com')).toBe('ana@gmail.com');
    expect(validatePatientEmail('ana@empresa.co')).toBe('ana@empresa.co');
    expect(validatePatientEmail('ana@empresa.com.mx')).toBe('ana@empresa.com.mx');
    expect(extractEmailFromText('mi correo es ana@gmail.com')).toBe('ana@gmail.com');
  });
});
