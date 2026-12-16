/**
 * Oleada P0 Inés (2026-12-15): nombre falso/typos, RED MEDICA
 * semántica, visita, cancelar/reagendar, resultados/clínico,
 * adjunto, humano/queja/pago, datos todo junto, requisitos,
 * info/gracias y consulta sola $1,000 vs paquete $1,200.
 * Todo sintético, cero PII real, cero red (fetch stub).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  classifyResultsRequest,
  executeTool,
  extractCoverageFromText,
  extractEmailFromText,
  extractFullNameFromText,
  extractPhoneFromText,
  extractVisitTypeFromText,
  isCancelConfirmation,
  isCancelNegation,
  isExplicitHumanRequest,
  isRedMedicaDefinitionQuestion,
  isRescheduleNegation,
  isStudyPreparationQuestion,
  runAssistant,
  transferToHumanAllowed,
  validateAssistantReply,
  wantsCancelIntent,
} from '../worker/integrations/deepseek';
import { detectAssistantGuardrail } from '../worker/integrations/guardrails';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

const settings = {
  enabled: true,
  assistantName: 'Inés Carranza',
  mainOffer: {
    name: 'Chequeo ginecológico completo',
    priceCents: 120000,
    priceLabel: '$1,200 MXN',
    pricePermanent: true,
    doctor: 'Dra. Blanca Carranza',
    includes: [
      'consulta', 'Papanicolaou', 'ultrasonido pélvico',
      'ultrasonido endovaginal', 'revisión de mamas',
      'detección de cáncer cérvico uterino',
      'detección de cáncer ovárico',
    ],
    address:
      'Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.',
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
      lastAppointmentEnds: '20:40',
    },
    durationMinutes: 40,
  },
} as never;

interface Call { sql: string; binds: unknown[] }
function fakeEnv(opts: { failUpdate?: boolean } = {}) {
  const calls: Call[] = [];
  const makeStmt = (sql: string) => {
    const stmt = {
      binds: [] as unknown[],
      bind(...args: unknown[]) { stmt.binds = args; return stmt; },
      first: async () => (/rate_limits/i.test(sql) ? { count: 1, window_start: new Date().toISOString() } : null),
      all: async () => {
        calls.push({ sql, binds: stmt.binds });
        return { results: [], success: true, meta: { changes: 0 } };
      },
      run: async () => {
        calls.push({ sql, binds: stmt.binds });
        if (opts.failUpdate && /UPDATE conversations/i.test(sql)) {
          throw new Error('d1 caido sintetico');
        }
        return { success: true, meta: { changes: 1 } };
      },
    };
    return stmt;
  };
  const env = {
    DB: { prepare: makeStmt, batch: async () => [] },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    [['DEEPSEEK', 'API', 'KEY'].join('_')]: 'clave-sintetica',
  } as unknown as IntegrationEnv;
  return { env, calls };
}
const ctx = {
  tenantId: 'tenant-demo',
  tenantSlug: 'demo',
  conversationId: 'conv-p0',
  psid: '1234567890123456',
  aiSettings: settings,
};

describe('1 nombre falso y typos', () => {
  it.each([
    'kiero sita', 'kuanto kuesta', 'onde estan', 'muchas grasias',
    'mañana en la tarde', 'tengo seguro', 'estoy reglando',
    'donde estan', 'buen dia', 'info porfa', 'quiero cita',
    'cuánto cuesta', 'buenas tardes', 'gracias por la info',
  ])('nunca nombre: %s', (text) => {
    expect(extractFullNameFromText(text)).toBeNull();
  });
  it('síntoma leve + kiero sita no se bloquea como clínico', () => {
    expect(detectAssistantGuardrail('tengo comezón leve, kiero sita')).toBeNull();
    expect(detectAssistantGuardrail('me duele poquito, kuanto kuesta la sita')).toBeNull();
  });
  it('nombre real sigue pasando', () => {
    expect(extractFullNameFromText('María López García')).toBe('María López García');
  });
});

describe('2 RED MEDICA semántica', () => {
  it.each([
    ['vengo de una institución del gobierno', 'RED MEDICA'],
    ['me manda el gobierno', 'RED MEDICA'],
    ['tengo seguro', 'RED MEDICA'],
    ['compré un seguro', 'RED MEDICA'],
    ['pago por mi cuenta', 'Particular'],
    ['yo pago mi cita', 'Particular'],
    ['pago yo', 'Particular'],
    ['no sé', null],
    ['no sé si soy RED MEDICA o particular', null],
    ['¿cuál es la diferencia entre RED MEDICA y particular?', null],
    ['¿qué diferencia hay entre RED MEDICA y particular?', null],
    ['no soy RED MEDICA soy particular', 'Particular'],
    ['no es particular es RED MEDICA', 'RED MEDICA'],
    ['¿tienen convenio?', null],
    ['tengo convenio', null],
  ] as const)('cobertura %s -> %s', (text, expected) => {
    expect(extractCoverageFromText(text)).toBe(expected);
  });
  it('no sé tras preguntar cobertura explica definición y repregunta', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv();
    const result = await runAssistant(env, ctx, 'no sé', [
      { role: 'assistant', content: '🏥 ¿Es paciente de RED MEDICA o particular?' },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('institución de gobierno o por un seguro');
    expect(result.reply).toContain('Particular es si paga por su cuenta');
    expect(result.reply).toContain('RED MEDICA o particular');
  });
  it('convenio sin término no inventa', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv();
    expect(isRedMedicaDefinitionQuestion('¿tienen convenio?')).toBe(true);
    const result = await runAssistant(env, ctx, '¿tienen convenio?');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/no tengo confirmado/i);
    expect(result.reply).not.toMatch(/sí (tenemos|aceptamos) convenio/i);
  });
});

describe('3 visita', () => {
  it.each([
    ['no sé si recurrente o primera vez', null],
    ['no sé si soy recurrente', null],
    ['no estoy segura si es mi primera vez', null],
    ['primera vez aquí', 'Primera vez'],
    ['es mi primera vez con ella', 'Primera vez'],
    ['con ella es la primera vez', 'Primera vez'],
    ['nunca he venido aquí', 'Primera vez'],
    ['soy recurrente con otra doctora', null],
    ['recurrente con otra doctora', null],
    ['¿soy recurrente?', null],
    ['¿es primera vez?', null],
    ['¿recurrente?', null],
  ] as const)('visita %s -> %s', (text, expected) => {
    expect(extractVisitTypeFromText(text)).toBe(expected);
  });
});

describe('4 cancelar / reagendar', () => {
  it.each([
    'ok no gracias', 'cancele no', 'no la quiero cancelar',
    'sí pero no la canceles', 'ok, no gracias',
  ])('negación cancelar: %s', (text) => {
    expect(isCancelNegation(text)).toBe(true);
    expect(isCancelConfirmation(text)).toBe(false);
    expect(wantsCancelIntent(text)).toBe(false);
  });
  it('sí pero mejor viernes no confirma cancelación', () => {
    expect(isCancelConfirmation('sí pero mejor el viernes')).toBe(false);
    expect(isCancelConfirmation('sí, pero mejor reagendar')).toBe(false);
  });
  it('ya no podré ir sí es intención de cancelar', () => {
    expect(wantsCancelIntent('ya no podré ir a mi cita')).toBe(true);
    expect(isCancelNegation('ya no podré ir')).toBe(false);
  });
  it('sí pero no la muevas es negación de reagendar', () => {
    expect(isRescheduleNegation('sí pero no la muevas')).toBe(true);
    expect(isRescheduleNegation('no la muevas de horario')).toBe(true);
    expect(isRescheduleNegation('sí, muévela al viernes')).toBe(false);
  });
  it('en contexto cancelar, sí pero mejor viernes reconfirma sin cancelar', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(env, ctx, 'sí pero mejor el viernes', [
      { role: 'assistant', content: '¿Cancelo su cita del lunes a las 7:20 p.m.?' },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/no cancelo|reagendar/i);
    expect(calls.some((c) => /UPDATE appointments SET status = 'cancelled'/i.test(c.sql))).toBe(false);
  });
});

describe('5 resultados / clínico duro', () => {
  it.each([
    'me salió NIC 1', 'tengo VPH', 'mi biopsia', 'salí con VPH',
    '¿qué significa mi biopsia?',
  ])('NIC/VPH/biopsia sin decir resultados va a cola: %s', (text) => {
    expect(classifyResultsRequest(text)).not.toBeNull();
  });
  it('pregunta de servicio VPH no se secuestra', () => {
    expect(classifyResultsRequest('¿hacen prueba de VPH?')).toBeNull();
  });
  it('resultados Papanicolaou: humano, equipo avisa, sin 911 ni vender cita', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(
      env,
      ctx,
      'Hola buen día hablo para ver si ya tienen los resultados de mi Papanicolaou el 17 de noviembre fui a chequeo con la doctora',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).toBe(true);
    expect(result.transferredToHuman).not.toBe(true);
    expect(result.reply).toMatch(/registrado para revisión del equipo/i);
    expect(result.reply).toMatch(/equipo revisa si ya están y le avisamos/i);
    expect(result.reply).not.toMatch(/911|diagnóstic|tratamiento|dosis|agendar|valoración|chequeo/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql) && !/ai_paused\s*=\s*1/.test(c.sql))).toBe(true);
  });
  it.each([
    '¿puedo tomar ibuprofeno?', '¿qué dosis de ibuprofeno tomo?',
  ])('clínico duro acuse+cola pending sin pausar: %s', async (text) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(env, ctx, text);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).toBe(true);
    expect(result.transferredToHuman).not.toBe(true);
    expect(result.reply).toMatch(/registrado|revisión/i);
    expect(result.reply).not.toMatch(/chequeo ginecológico completo cuesta/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql) && !/ai_paused\s*=\s*1/.test(c.sql))).toBe(true);
  });
  it.each([
    'Su biopsia es normal.',
    'Usted tiene VPH.',
    'Le entregamos sus resultados por correo.',
    'Le enviamos los resultados por WhatsApp.',
    'Queda en cola para revisión.',
    'Queda registrado para revisión del equipo.',
  ])('validador bloquea: %s', (reply) => {
    expect(validateAssistantReply(reply, settings, { requireUsted: true }).length).toBeGreaterThan(0);
  });
});

describe('6 adjunto + texto agendar', () => {
  it('flyer/publicación no es archivo clínico: acuse neutro sin cola', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(
      env, { ...ctx, hasAttachment: true }, 'quiero agendar una cita',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).not.toBe(true);
    expect(result.transferredToHuman).not.toBe(true);
    expect(result.reply).toMatch(/recibí su mensaje/i);
    expect(result.reply).not.toMatch(/archivo|interpretarlo|revisión del equipo/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql))).toBe(false);
  });
});

describe('7 humano / queja / pago determinista', () => {
  it.each([
    'quiero hablar con alguien', 'páseme con la doctora',
    'no quiero hablar con un robot', 'quiero una persona real',
    'quiero quejarme', 'tengo una queja', 'mi pago no se reflejó',
    'ya pagué y no aparece mi pago', 'me cobraron doble',
  ])('explícito: %s', (text) => {
    expect(isExplicitHumanRequest(text)).toBe(true);
    expect(transferToHumanAllowed(text)).toBe(true);
  });
  it.each([
    'no quiero hablar con una persona', 'no tengo ninguna queja',
    'no quiero quejarme', 'quiero agendar con la doctora',
    '¿cuánto pago?', '¿qué formas de pago tienen?',
  ])('negación/no deriva: %s', (text) => {
    expect(isExplicitHumanRequest(text)).toBe(false);
    expect(transferToHumanAllowed(text)).toBe(false);
  });
  it('pending+pausa+acuse usted sin DeepSeek', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(env, ctx, 'quiero quejarme, páseme con alguien');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.transferredToHuman).toBe(true);
    expect(result.reply).toMatch(/le paso|persona del equipo/i);
    expect(result.reply).not.toMatch(/\b(tú|quieres|puedes)\b/i);
    expect(calls.some((c) => /ai_paused\s*=\s*1/.test(c.sql) && /status\s*=\s*'pending'/.test(c.sql))).toBe(true);
  });
  it('transfer_to_human honesto si D1 falla', async () => {
    const { env } = fakeEnv({ failUpdate: true });
    const result = (await executeTool(env, ctx, 'transfer_to_human', {})) as {
      transferred?: boolean;
    };
    expect(result.transferred).toBe(false);
    const result2 = await runAssistant(env, ctx, 'quiero hablar con una persona');
    expect(result2.transferredToHuman).not.toBe(true);
    expect(result2.reply).toMatch(/no pude/i);
  });
});

describe('8 datos todo junto / tercero pospuesto', () => {
  const todoJunto = [
    'María López García', '4771234567', 'maria.sintetica@example.com',
    'RED MEDICA', 'Primera vez',
  ].join('\n');
  it('nombre sí con RED/primera en líneas', () => {
    expect(extractFullNameFromText(todoJunto)).toBe('María López García');
    expect(extractCoverageFromText(todoJunto)).toBe('RED MEDICA');
    expect(extractVisitTypeFromText(todoJunto)).toBe('Primera vez');
  });
  it.each([
    'María López García 4771234567, es de mi hermana',
    '4771234567 es de mi hermana',
    'maria.sintetica@example.com es de mi hermana',
    'maria.sintetica@example.com, ese correo es de mi mamá',
  ])('tercero pospuesto no guarda: %s', (text) => {
    expect(extractFullNameFromText(text)).toBeNull();
    expect(extractPhoneFromText(text)).toBeNull();
    expect(extractEmailFromText(text)).toBeNull();
  });
});

describe('9 requisitos', () => {
  it.each([
    'sangro después de relaciones, ¿puedo ir a mi cita?',
    'me duele el vientre, ¿puedo ir a mi cita?',
    'tengo dolor en el vientre antes de mi cita',
  ])('síntoma no es preparación: %s', (text) => {
    expect(isStudyPreparationQuestion(text)).toBe(false);
  });
  it.each([
    '¿cuáles son los requisitos?', '¿me lavo antes de la cita?',
    '¿puedo ir reglando?',
  ])('sí requisitos: %s', (text) => {
    expect(isStudyPreparationQuestion(text)).toBe(true);
  });
  it('continuación sin slot conserva la pregunta del dato', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv();
    const history = [
      { role: 'user' as const, content: 'quiero agendar' },
      { role: 'assistant' as const, content: '📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.' },
    ];
    const result = await runAssistant(env, ctx, '¿puedo ir reglando?', history);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('No venir menstruando');
    expect(result.reply).toMatch(/correo/i);
    expect(result.reply).not.toMatch(/horarios reales/i);
    expect(bookingContinuationFallback(history, '¿puedo ir reglando?')).toMatch(/correo/i);
  });
});

describe('10 info / gracias', () => {
  it.each(['muchas gracias', 'gracias, eso es todo', 'hasta luego, gracias'])(
    'gracias/despedida no insiste ni pide dato: %s', async (text) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const { env } = fakeEnv();
      const result = await runAssistant(env, ctx, text);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.reply).not.toMatch(/agendar|nombre completo|correo|teléfono/i);
    },
  );
  it('multi-pregunta precio+ubicación+reglando no pierde todo', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv();
    const result = await runAssistant(
      env, ctx,
      '¿cuánto cuesta, dónde están y puedo ir reglando?',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('$1,200');
    expect(result.reply).toContain('Plaza de la Paz');
    expect(result.reply).toContain('No venir menstruando');
  });
});

describe('11 consulta sola $1,000 vs paquete $1,200', () => {
  it('precio consulta sola determinista sin inventar incluye', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv();
    const result = await runAssistant(env, ctx, '¿cuánto cuesta la consulta sola?');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('$1,000');
    expect(result.reply).not.toMatch(/incluye (consulta, )?Papanicolaou/i);
  });
  it('qué incluye consulta sola: no atribuye inclusiones del paquete', async () => {
    const { env } = fakeEnv();
    const result = await runAssistant(env, ctx, '¿qué incluye la consulta sola?');
    expect(result.reply).toContain('$1,000');
    expect(result.reply).toMatch(/no tengo confirmado|por confirmar/i);
    expect(result.reply).not.toMatch(/consulta sola incluye[^.]*Papanicolaou/i);
  });
  it('agendar consulta sola escala sin agendar chequeo en silencio', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(env, ctx, 'quiero agendar la consulta sola');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('$1,000');
    expect(result.reply).toMatch(/por confirmar|consultorio/i);
    expect(result.needsHumanQueue).toBe(true);
    expect(calls.some((c) => /INSERT INTO appointments/i.test(c.sql))).toBe(false);
  });
  it.each([
    'La consulta sola cuesta $1,200 MXN.',
    'El paquete promoción cuesta $1,000 MXN.',
    'El chequeo ginecológico completo cuesta $1,000 MXN.',
    'La consulta sola incluye Papanicolaou y ultrasonido pélvico.',
  ])('validador bloquea precio cruzado/inclusión: %s', (reply) => {
    expect(validateAssistantReply(reply, settings, { requireUsted: true }).length).toBeGreaterThan(0);
  });
  it.each([
    'El paquete promoción / chequeo ginecológico completo cuesta $1,200 MXN.',
    'La consulta sola cuesta $1,000 MXN.',
    'Primero el paquete de $1,200 MXN; la consulta sola es de $1,000 MXN.',
  ])('validador permite distinguido: %s', (reply) => {
    expect(validateAssistantReply(reply, settings, { requireUsted: true })).toEqual([]);
  });
});

describe('extra: no-op reagendar, correo motor, collectedNote', () => {
  it('reagendar al mismo horario es no-op sin batch ni jobs', async () => {
    const startAt = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
    const calls: Call[] = [];
    let batches = 0;
    const makeStmt = (sql: string) => {
      const stmt = {
        binds: [] as unknown[],
        bind(...args: unknown[]) { stmt.binds = args; return stmt; },
        first: async () => ({
          id: 'appt-1', tenant_id: 'tenant-demo', code: 'PM-TEST1',
          service_id: 'service-1', clinic_id: 'clinic-1', doctor_id: 'doctor-1',
          starts_at: startAt, ends_at: startAt, status: 'reserved',
          messenger_psid: ctx.psid, patient_name: 'Paciente Sintética',
          patient_email: 'sintetica@example.com',
        }),
        all: async () => ({ results: [], success: true, meta: { changes: 0 } }),
        run: async () => {
          calls.push({ sql, binds: stmt.binds });
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    };
    const env = {
      DB: {
        prepare: makeStmt,
        batch: async () => { batches += 1; return []; },
      },
      APP_ENV: 'production', DEMO_MODE: 'false',
      TIMEZONE: 'America/Mexico_City',
      APP_BASE_URL: 'https://app.recepcionmedica.com',
    } as unknown as IntegrationEnv;
    const result = (await executeTool(env, ctx, 'reschedule_appointment', {
      appointmentCode: 'PM-TEST1', newStartAt: startAt,
    })) as { rescheduled?: boolean; unchanged?: boolean };
    expect(result).toMatchObject({ rescheduled: false, unchanged: true });
    expect(batches).toBe(0);
    expect(calls.some((c) => /notification_jobs|appointment_slots/i.test(c.sql))).toBe(false);
  });

  it('motor: correo obligatorio también con canal Messenger', async () => {
    const { createAppointment } = await import('../worker/booking/appointments');
    const db = { prepare: () => { throw new Error('no debe llegar a DB'); } };
    await expect(
      createAppointment(db as never, {
        tenantSlug: 'demo', serviceId: 's', clinicId: 'c', doctorId: 'd',
        startAt: '2099-01-04T22:40:00.000Z',
        patient: { fullName: 'Paciente Sintética', phone: '4771234567' },
        notifyChannel: 'messenger', consent: true,
      }),
    ).rejects.toMatchObject({ code: 'email_required' });
  });

  it('collectedNote solo en flujo activo', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: { body?: string }) => {
      bodies.push(String(init?.body ?? ''));
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { role: 'assistant', content: 'Claro 😊 ¿En qué le ayudo?' } }],
        }),
      };
    }));
    const { env } = fakeEnv();
    await runAssistant(env, ctx, 'hola, ¿qué servicios tienen?');
    expect(bodies.join('\n')).not.toContain('DATOS YA RECOLECTADOS');
    expect(bodies.join('\n')).toContain('SIN FLUJO ACTIVO');
  });
});
