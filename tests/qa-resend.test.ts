/**
 * QA Resend honesto (REVIEW-NOTIFICATIONS N-04): sin RESEND_API_KEY o sin
 * RESEND_FROM_EMAIL válido de dominio propio verificado, NUNCA se envía
 * (test_logged / not_configured) y nunca se cae a onboarding@resend.dev
 * ni al correo de contacto del consultorio como remitente. En demo
 * explícito (DEMO_MODE='true' o APP_ENV='demo', misma política que
 * Messenger) tampoco envía aunque haya key+from válidos: test_logged
 * e isResendConfigured false. Sin demo y con ambos, cliente real de
 * la API oficial con Idempotency-Key. Fetch mockeado,
 * sin red y sin datos reales: dominios y clave son ficticios de prueba.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isResendConfigured,
  parseResendFromEmail,
  sendEmail,
} from '../worker/integrations/resend';
import type { IntegrationEnv } from '../worker/integrations/types';

const FAKE_KEY = 'clave-de-prueba-resend';
// Dominio ficticio de prueba (formato de dominio propio verificable).
const VALID_FROM = 'Ginecología Integral <citas@clinica-pmf.mx>';
// Correo de CONTACTO confirmado: solo contacto, nunca remitente ni
// reply_to hoy (sin autorización explícita de reply_to).
const CONTACT_EMAIL = 'ginecologiaintegralgto@gmail.com';

const env = (extra: Partial<IntegrationEnv> = {}): IntegrationEnv => ({
  DB: {} as D1Database,
  APP_ENV: 'production',
  ...extra,
});
const configured = (extra: Partial<IntegrationEnv> = {}): IntegrationEnv =>
  env({ RESEND_API_KEY: FAKE_KEY, RESEND_FROM_EMAIL: VALID_FROM, ...extra });

const input = {
  to: 'paciente@correo.mx',
  subject: 'Tu cita',
  text: 'Hola, tu cita quedó confirmada.',
};

function mockFetch(impl: (...args: unknown[]) => Promise<unknown>) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const okResponse = (body: unknown = { id: 'msg_prueba_1' }) => async () => ({
  ok: true,
  status: 200,
  json: async () => body,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('QA Resend: fail-closed sin key o sin remitente válido', () => {
  it('sin key y sin remitente: test_logged, nunca sent, sin llamar a la red', async () => {
    const fetchMock = mockFetch(okResponse());
    const result = await sendEmail(env(), input);
    expect(result.status).toBe('test_logged');
    expect(result.detail).toContain('NO enviado');
    expect(isResendConfigured(env())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sin key pero con remitente válido: sigue test_logged (la key sola no basta, ni al revés)', async () => {
    const fetchMock = mockFetch(okResponse());
    const e = env({ RESEND_FROM_EMAIL: VALID_FROM });
    expect(isResendConfigured(e)).toBe(false);
    expect((await sendEmail(e, input)).status).toBe('test_logged');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('key de solo espacios cuenta como sin key', async () => {
    const fetchMock = mockFetch(okResponse());
    const e = env({ RESEND_API_KEY: '   ', RESEND_FROM_EMAIL: VALID_FROM });
    expect(isResendConfigured(e)).toBe(false);
    expect((await sendEmail(e, input)).status).toBe('test_logged');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('con key pero sin RESEND_FROM_EMAIL: not_configured, nunca onboarding@resend.dev', async () => {
    const fetchMock = mockFetch(okResponse());
    const e = env({ RESEND_API_KEY: FAKE_KEY });
    expect(isResendConfigured(e)).toBe(false);
    const result = await sendEmail(e, input);
    expect(result.status).toBe('not_configured');
    expect(result.detail).toContain('NO enviado');
    expect(result.detail).toContain('RESEND_FROM_EMAIL');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('remitente de prueba onboarding@resend.dev (o subdominio) no configura ni envía', async () => {
    const fetchMock = mockFetch(okResponse());
    for (const from of [
      'onboarding@resend.dev',
      'PANDITO <avisos@mail.resend.dev>',
      'onboarding@resend.com',
      'PANDITO <avisos@mail.resend.com>',
    ]) {
      const e = env({ RESEND_API_KEY: FAKE_KEY, RESEND_FROM_EMAIL: from });
      expect(isResendConfigured(e)).toBe(false);
      expect((await sendEmail(e, input)).status).toBe('not_configured');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('el correo de contacto (buzón público) no es remitente válido ni por defecto ni explícito', async () => {
    const fetchMock = mockFetch(okResponse());
    for (const from of [CONTACT_EMAIL, `Ginecología Integral <${CONTACT_EMAIL}>`, 'citas@hotmail.com']) {
      const e = env({ RESEND_API_KEY: FAKE_KEY, RESEND_FROM_EMAIL: from });
      expect(isResendConfigured(e)).toBe(false);
      const result = await sendEmail(e, input);
      expect(result.status).toBe('not_configured');
      // El detalle no ecoa el remitente rechazado a logs/DB.
      expect(result.detail).not.toContain(CONTACT_EMAIL);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs del adaptador sin PII: ni destinatario, ni asunto, ni clave', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    mockFetch(okResponse());
    await sendEmail(env(), input);
    await sendEmail(env({ RESEND_API_KEY: FAKE_KEY }), input);
    const logged = log.mock.calls.flat().join(' ');
    expect(logged).not.toContain(input.to);
    expect(logged).not.toContain(input.subject);
    expect(logged).not.toContain(FAKE_KEY);
  });
});

describe('QA Resend: demo explícito nunca envía (misma política que Messenger)', () => {
  it('DEMO_MODE=true con key+from válidos: test_logged, no configurado, sin red', async () => {
    const fetchMock = mockFetch(okResponse());
    const e = configured({ DEMO_MODE: 'true', APP_ENV: 'demo' });
    expect(isResendConfigured(e)).toBe(false);
    const result = await sendEmail(e, input);
    expect(result.status).toBe('test_logged');
    expect(result.detail).toContain('demo');
    expect(result.detail).toContain('NO enviado');
    expect(result.providerMessageId).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('APP_ENV=demo con key+from válidos: test_logged, no configurado, sin red', async () => {
    const fetchMock = mockFetch(okResponse());
    const e = configured({ APP_ENV: 'demo' });
    expect(isResendConfigured(e)).toBe(false);
    const result = await sendEmail(e, input);
    expect(result.status).toBe('test_logged');
    expect(result.detail).toContain('NO enviado');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('demo manda sobre el fail-closed: sin key o con key sin from sigue test_logged (no not_configured)', async () => {
    const fetchMock = mockFetch(okResponse());
    for (const e of [
      env({ DEMO_MODE: 'true', APP_ENV: 'demo' }),
      env({ APP_ENV: 'demo', RESEND_API_KEY: FAKE_KEY }),
      env({ DEMO_MODE: 'true', APP_ENV: 'demo', RESEND_API_KEY: FAKE_KEY, RESEND_FROM_EMAIL: CONTACT_EMAIL }),
    ]) {
      expect(isResendConfigured(e)).toBe(false);
      expect((await sendEmail(e, input)).status).toBe('test_logged');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('log de demo sin PII: ni destinatario, ni asunto, ni clave', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    mockFetch(okResponse());
    await sendEmail(configured({ DEMO_MODE: 'true', APP_ENV: 'demo' }), input);
    const logged = log.mock.calls.flat().join(' ');
    expect(logged).toContain('demo explícito');
    expect(logged).not.toContain(input.to);
    expect(logged).not.toContain(input.subject);
    expect(logged).not.toContain(FAKE_KEY);
  });

  it('validación de entrada sigue primero en demo: destinatario inválido es failed, sin red', async () => {
    const fetchMock = mockFetch(okResponse());
    const result = await sendEmail(configured({ DEMO_MODE: 'true', APP_ENV: 'demo' }), {
      ...input,
      to: 'no-es-correo',
    });
    expect(result.status).toBe('failed');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('señales contradictorias (DEMO_MODE=true+production o APP_ENV=demo+DEMO_MODE=false): cero salidas', async () => {
    const fetchMock = mockFetch(okResponse());
    for (const e of [
      configured({ DEMO_MODE: 'true' }), // APP_ENV=production por defecto
      configured({ APP_ENV: 'demo', DEMO_MODE: 'false' }),
    ]) {
      expect(isResendConfigured(e)).toBe(false);
      const result = await sendEmail(e, input);
      expect(result.status).toBe('test_logged');
      expect(result.detail).toContain('contradictorias');
      expect(result.detail).toContain('NO enviado');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sin demo (DEMO_MODE=false, APP_ENV=production) con key+from: configurado y sí envía', async () => {
    const fetchMock = mockFetch(okResponse());
    const e = configured({ DEMO_MODE: 'false' });
    expect(isResendConfigured(e)).toBe(true);
    expect((await sendEmail(e, input)).status).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('QA Resend: validación de formato del remitente', () => {
  it('acepta correo solo, "Nombre <correo>" y subdominio de dominio propio', () => {
    expect(parseResendFromEmail('citas@clinica-pmf.mx')).toBe('citas@clinica-pmf.mx');
    expect(parseResendFromEmail(VALID_FROM)).toBe('citas@clinica-pmf.mx');
    expect(parseResendFromEmail('Avisos <avisos@mail.clinica-pmf.mx>')).toBe(
      'avisos@mail.clinica-pmf.mx',
    );
    expect(isResendConfigured(configured())).toBe(true);
  });

  it('rechaza formatos inválidos o ambiguos', () => {
    const invalid = [
      '',
      '   ',
      'no-es-correo',
      'Nombre <sin-arroba>',
      '<citas@clinica-pmf.mx>',
      'otro@correo.mx <citas@clinica-pmf.mx>',
      'citas@clinica-pmf',
      'citas@.mx',
      'citas@clinica-pmf..mx',
      '.citas@clinica-pmf.mx',
      'citas..x@clinica-pmf.mx',
      'citas@clinica-pmf.m',
      'citas @clinica-pmf.mx',
      'Nombre <citas@clinica-pmf.mx> extra',
      'citas@clinica-pmf.mx, otra@clinica-pmf.mx',
    ];
    for (const from of invalid) {
      expect(parseResendFromEmail(from), from).toBeNull();
      expect(
        isResendConfigured(env({ RESEND_API_KEY: FAKE_KEY, RESEND_FROM_EMAIL: from })),
        from,
      ).toBe(false);
    }
    expect(parseResendFromEmail(undefined)).toBeNull();
    expect(parseResendFromEmail(null)).toBeNull();
  });

  it('rechaza inyección de encabezados (CR/LF) en el remitente', async () => {
    const fetchMock = mockFetch(okResponse());
    const from = 'Nombre\r\nBcc: otra@correo.mx <citas@clinica-pmf.mx>';
    expect(parseResendFromEmail(from)).toBeNull();
    const e = env({ RESEND_API_KEY: FAKE_KEY, RESEND_FROM_EMAIL: from });
    expect((await sendEmail(e, input)).status).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('QA Resend: cliente real con key + remitente válido', () => {
  it('POST a la API oficial con Authorization, Idempotency-Key y cuerpo exacto', async () => {
    const fetchMock = mockFetch(okResponse({ id: 'msg_prueba_42' }));
    const result = await sendEmail(configured(), {
      ...input,
      html: '<p>Hola</p>',
      idempotencyKey: 'job-123:confirmation',
    });
    expect(result.status).toBe('sent');
    expect(result.providerMessageId).toBe('msg_prueba_42');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(headers['Idempotency-Key']).toBe('job-123:confirmation');
    // Sin reply_to en el cuerpo: retirado hasta autorización explícita.
    expect(JSON.parse(init.body as string)).toEqual({
      from: VALID_FROM,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      html: '<p>Hola</p>',
    });
  });

  it('reply_to retirado por completo: contacto, buzón público y dominio propio se rechazan sin red', async () => {
    const fetchMock = mockFetch(okResponse());
    for (const replyTo of [
      CONTACT_EMAIL,
      'citas@hotmail.com',
      'onboarding@resend.dev',
      'respuestas@clinica-pmf.mx',
      'no-es-correo',
    ]) {
      const result = await sendEmail(configured(), { ...input, replyTo });
      expect(result.status).toBe('failed');
      expect(result.detail).toContain('retirado');
      expect(result.detail).not.toContain(replyTo);
    }
    // Un caller JS/casteado con replyTo no-string tampoco truena ni envía.
    for (const replyTo of [123, ['respuestas@clinica-pmf.mx'], { email: 'x@clinica-pmf.mx' }]) {
      const result = await sendEmail(configured(), {
        ...input,
        replyTo: replyTo as never,
      });
      expect(result.status).toBe('failed');
      expect(result.detail).toContain('retirado');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sin idempotencyKey no manda el header; clave con espacios se recorta', async () => {
    const fetchMock = mockFetch(okResponse());
    const e = configured({ RESEND_API_KEY: `  ${FAKE_KEY}  ` });
    expect((await sendEmail(e, input)).status).toBe('sent');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(headers).not.toHaveProperty('Idempotency-Key');
  });

  it('solo HTML: omite text vacío en vez de mandar cuerpo en blanco', async () => {
    const fetchMock = mockFetch(okResponse());
    const result = await sendEmail(configured(), {
      to: input.to,
      subject: input.subject,
      text: '',
      html: '<p>Hola</p>',
    });
    expect(result.status).toBe('sent');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).not.toHaveProperty('text');
    expect(body.html).toBe('<p>Hola</p>');
  });
});

describe('QA Resend: errores honestos sin filtrar secretos', () => {
  it('error de API (403 dominio no verificado): failed con status, sin la clave aunque la ecoe', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 403,
      json: async () => ({
        name: 'validation_error',
        message: `Domain not verified for key ${FAKE_KEY} re_1234567890abcdef to ${input.to} subject ${input.subject}`,
      }),
    }));
    const result = await sendEmail(configured(), input);
    expect(result.status).toBe('failed');
    expect(result.detail).toContain('403');
    expect(result.detail).not.toContain(FAKE_KEY);
    expect(result.detail).not.toContain('re_1234567890abcdef');
    expect(result.detail).not.toContain(input.to);
    expect(result.detail).not.toContain(input.subject);
  });

  it('error de red: failed sin filtrar la clave del mensaje', async () => {
    mockFetch(async () => {
      throw new Error(`fetch failed Bearer ${FAKE_KEY}`);
    });
    const result = await sendEmail(configured(), input);
    expect(result.status).toBe('failed');
    expect(result.detail).not.toContain(FAKE_KEY);
  });

  it('respuesta de error no-JSON: failed sin tronar', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json');
      },
    }));
    const result = await sendEmail(configured(), input);
    expect(result.status).toBe('failed');
    expect(result.detail).toContain('500');
  });

  it('destinatario/reply-to inválidos o asunto/cuerpo vacío: failed sin red', async () => {
    const fetchMock = mockFetch(okResponse());
    const cases = [
      { ...input, to: 'no-es-correo' },
      { ...input, replyTo: 'no-es-correo' },
      { ...input, subject: '  ' },
      { ...input, text: '  ' },
    ];
    for (const c of cases) {
      expect((await sendEmail(configured(), c)).status).toBe('failed');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('QA Resend: idempotencia y redacción reforzadas', () => {
  it('clave larga: hash de la clave completa, el sufijo fallback no colisiona', async () => {
    const fetchMock = mockFetch(okResponse());
    const base = 'k'.repeat(300);
    await sendEmail(configured(), { ...input, idempotencyKey: base });
    await sendEmail(configured(), { ...input, idempotencyKey: `${base}:fallback-email` });
    await sendEmail(configured(), { ...input, idempotencyKey: base });
    const keys = fetchMock.mock.calls.map(
      (c) => ((c[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(keys[0]).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(keys[1]).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]); // estable entre reintentos
  });

  it('clave con controles/unicode no rompe el header: se hashea', async () => {
    const fetchMock = mockFetch(okResponse());
    const result = await sendEmail(configured(), {
      ...input,
      idempotencyKey: 'job\r\nX-Inyectado: 1 ñ',
    });
    expect(result.status).toBe('sent');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const key = (init.headers as Record<string, string>)['Idempotency-Key'];
    expect(key).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('error que ecoa otro correo, asunto en otro caso y token /manage/: todo redactado', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 422,
      json: async () => ({
        message:
          'Invalid to PACIENTE@CORREO.MX cc otra@correo.mx subject TU CITA link https://clinica.example/manage/SECRETO123 alt manage%2FSECRETO456 cb ?access_token=SECRETO789 manage_token=SECRETO000 suelto manage/SECRETO111',
      }),
    }));
    const result = await sendEmail(configured(), input);
    expect(result.status).toBe('failed');
    expect(result.detail).not.toContain('PACIENTE@CORREO.MX');
    expect(result.detail).not.toContain('otra@correo.mx');
    expect(result.detail).not.toContain('TU CITA');
    expect(result.detail).not.toContain('SECRETO123');
    expect(result.detail).not.toContain('SECRETO456');
    expect(result.detail).not.toContain('SECRETO789');
    expect(result.detail).not.toContain('SECRETO000');
    expect(result.detail).not.toContain('SECRETO111');
  });

  it('display name con coma/comillas no configura remitente (encabezado ambiguo)', () => {
    expect(parseResendFromEmail('Consultorio, S.A. <citas@clinica-pmf.mx>')).toBeNull();
    expect(parseResendFromEmail('"Consultorio" <citas@clinica-pmf.mx>')).toBeNull();
    expect(parseResendFromEmail('Ginecología Integral <citas@clinica-pmf.mx>')).toBe(
      'citas@clinica-pmf.mx',
    );
  });
});

describe('QA Resend: cierre — 200 sin id, CR/LF, buzones por país, teléfono redactado', () => {
  it('200 sin id válido (ausente, vacío, numérico o con controles) NO es sent', async () => {
    for (const body of [{}, { id: '' }, { id: 123 }, { id: 'msg\r\nX: 1' }]) {
      mockFetch(okResponse(body));
      const result = await sendEmail(configured(), input);
      expect(result.status).toBe('failed');
      expect(result.providerMessageId).toBeUndefined();
      vi.unstubAllGlobals();
    }
  });

  it('destinatario con CR/LF, display name o múltiples, y asunto con CR/LF: failed sin red', async () => {
    const fetchMock = mockFetch(okResponse());
    const cases = [
      { ...input, to: 'paciente@correo.mx\r\nBcc: otra@correo.mx' },
      { ...input, to: 'Ana <paciente@correo.mx>' },
      { ...input, to: 'paciente@correo.mx, otra@correo.mx' },
      { ...input, subject: 'Tu cita\r\nBcc: otra@correo.mx' },
    ];
    for (const c of cases) {
      expect((await sendEmail(configured(), c)).status).toBe('failed');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('buzón público variante por país no es remitente; subdominio propio sí', async () => {
    const fetchMock = mockFetch(okResponse());
    for (const from of [
      'citas@hotmail.es',
      'citas@outlook.es',
      'citas@yahoo.co.uk',
      'citas@protonmail.ch',
      'citas@mail.hotmail.com.mx',
    ]) {
      expect(parseResendFromEmail(from), from).toBeNull();
      const e = env({ RESEND_API_KEY: FAKE_KEY, RESEND_FROM_EMAIL: from });
      expect(isResendConfigured(e)).toBe(false);
      expect((await sendEmail(e, input)).status).toBe('not_configured');
    }
    expect(parseResendFromEmail('citas@mail.clinica-pmf.mx')).toBe(
      'citas@mail.clinica-pmf.mx',
    );
    expect(parseResendFromEmail(`${'a'.repeat(64)}@clinica-pmf.mx`)).not.toBeNull();
    expect(
      parseResendFromEmail(`citas@${'a'.repeat(64)}.mx`),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('error que ecoa un teléfono (contacto o paciente) sale redactado', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 422,
      json: async () => ({
        message: 'Invalid recipient phone 956 509 1964 / +52 477 123 4567',
      }),
    }));
    const result = await sendEmail(configured(), input);
    expect(result.status).toBe('failed');
    expect(result.detail).toContain('422');
    expect(result.detail).not.toContain('956');
    expect(result.detail).not.toContain('477 123');
  });
});
