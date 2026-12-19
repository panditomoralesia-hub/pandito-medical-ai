import { describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  classifyResultsRequest,
  extractCoverageFromText,
  extractEmailFromText,
  extractFullNameFromText,
  extractPhoneFromText,
  extractVisitTypeFromText,
  isCancelConfirmation,
  isCancelNegation,
  runAssistant,
  validateAssistantReply,
  validatePatientEmail,
  wantsCancelIntent,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

const settings = {
  enabled: true,
  assistantName: 'Inés Carranza',
  mainOffer: {
    name: 'Chequeo ginecológico completo',
    priceCents: 120000,
    priceLabel: '$1,200 MXN',
    pricePermanent: true,
    doctor: 'Dra. Blanca Carranza',
    address: 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.',
    includes: ['consulta', 'Papanicolaou'],
    durationMinutes: 40,
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
      lastAppointmentEnds: '20:40',
    },
  },
} as never;

function fakeEnv(patient: Record<string, unknown> | null = null) {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { binds = args; return stmt; },
        async first() {
          calls.push({ sql, binds });
          if (sql.includes('FROM patients')) return patient;
          if (sql.includes('FROM settings')) return { value: JSON.stringify({ enabled: true }) };
          return null;
        },
        async all() { calls.push({ sql, binds }); return { results: [] }; },
        async run() { calls.push({ sql, binds }); return { success: true, meta: { changes: 1 } }; },
      };
      return stmt;
    },
  };
  return {
    env: {
      DB: db,
      APP_ENV: 'production',
      DEMO_MODE: 'false',
      TIMEZONE: 'America/Mexico_City',
      APP_BASE_URL: 'https://app.recepcionmedica.com',
    } as unknown as IntegrationEnv,
    calls,
  };
}

describe('auditoría 20: cancelación nunca con negación', () => {
  it.each([
    'claro que no',
    'ok no',
    'confirmo que no',
    'confirmado que no',
    'no cancele',
    'no, no cancele',
    'sí, pero no cancele',
    'claro, no la cancele',
    'ok, mejor no',
  ])('%s no confirma ni pide cancelar', (text) => {
    const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    expect(isCancelNegation(normalized)).toBe(true);
    expect(isCancelConfirmation(normalized)).toBe(false);
    expect(wantsCancelIntent(normalized)).toBe(false);
  });

  it.each(['sí, cancele', 'claro, cancele', 'ok, cancela', 'confirmo, cancele'])(
    '%s sí confirma',
    (text) => {
      const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      expect(isCancelConfirmation(normalized)).toBe(true);
    },
  );
});

describe('auditoría 20: validador clínico usted + tú y promesa humana', () => {
  const blocked = (reply: string, reason: string) =>
    expect(validateAssistantReply(reply, settings, { requireUsted: true })).toContain(reason);

  it.each([
    'Usted tiene una infección.',
    'Le receto ibuprofeno.',
    'Tome 2 pastillas al día.',
    'Tome ibuprofeno para el dolor.',
    'Debe tomar antibiótico.',
    'Puede tomar paracetamol.',
    'Su diagnóstico es endometriosis.',
    'Sus resultados están normales.',
    'Su estudio salió negativo, no se preocupe.',
    'Su sangrado es por una infección.',
    'No se preocupe, es normal tener flujo.',
    'Puede esperar unos días con el sangrado.',
    'Espere a que se le pase.',
    'Tome mucha agua y guarde reposo.',
    'Le recomiendo hacerse un ultrasonido.',
    'Necesita una colposcopia.',
    'Aplíquese óvulos por siete días.',
    'Use crema vaginal.',
    'Suspenda el medicamento.',
    'Hágase una prueba de embarazo.',
    'Tienes una infección.',
    'Toma ibuprofeno.',
    'Tus resultados están normales.',
  ])('bloquea clínico: %s', (reply) => blocked(reply, 'clinico_en_salida'));

  it.each([
    'No tome medicamentos sin indicación de la doctora.',
    'Su resultado debe revisarlo la doctora en consulta.',
    'Con gusto le ayudo a agendar una valoración.',
  ])('permite derivación segura: %s', (reply) => {
    expect(validateAssistantReply(reply, settings, { requireUsted: true }))
      .not.toContain('clinico_en_salida');
  });

  it.each([
    'Le paso con una persona del equipo.',
    'Le transfiero con la doctora.',
    'Una persona le escribirá en breve.',
    'El equipo le contactará hoy.',
    'La doctora le llamará mañana.',
    'En breve le escriben.',
    'Le llamamos en un momento.',
    'Queda en cola para revisión del equipo.',
    'El equipo revisará su estudio.',
    'Te paso con una persona.',
  ])('bloquea promesa humana sin tool: %s', (reply) =>
    blocked(reply, 'transferencia_sin_tool'));
});

describe('auditoría 20: resultados deterministas sin DeepSeek', () => {
  it.each([
    ['¿Qué significan mis resultados?', 'interpretation'],
    ['Mis resultados salieron alterados, ¿es grave?', 'interpretation'],
    ['¿Me interpreta mi estudio?', 'interpretation'],
    ['¿Cuándo entregan mis resultados?', 'delivery_status'],
    ['¿Ya están mis resultados?', 'delivery_status'],
    ['Hola buen día hablo para ver si ya tienen los resultados de mi Papanicolaou el 17 de noviembre fui a chequeo con la doctora', 'delivery_status'],
    ['¿Cómo recojo mis resultados?', 'delivery_status'],
    ['¿Me pueden enviar mis resultados por correo?', 'delivery_status'],
    ['Quiero agendar cita para revisar mis resultados', null],
    ['¿Cuánto cuesta el chequeo?', null],
  ] as const)('%s -> %s', (text, expected) => {
    expect(classifyResultsRequest(text)).toBe(expected);
  });

  it.each([
    '¿Qué significan mis resultados?',
    '¿Cuándo entregan mis resultados?',
  ])('acuse + pending sin pausar y cero fetch: %s', async (text) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(
      { ...env, DEEPSEEK_API_KEY: 'test-key' } as IntegrationEnv,
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo', conversationId: 'conv-1',
        psid: '1234567890', aiSettings: settings,
      },
      text,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).toBe(true);
    expect(result.transferredToHuman).not.toBe(true);
    expect(result.reply).toMatch(/registrado|revisión/i);
    expect(result.reply).not.toMatch(/normal|negativo|positivo|diagnóstico es/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql) && !/ai_paused\s*=\s*1/.test(c.sql))).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe('auditoría 20: cobertura y visita con negación/pregunta/tercero', () => {
  it.each([
    ['particular', 'Particular'],
    ['soy de RED MEDICA', 'RED MEDICA'],
    ['no soy de RED MEDICA, soy particular', 'Particular'],
    ['no es particular, es RED MEDICA', 'RED MEDICA'],
    ['RED MEDICA no, particular', 'Particular'],
    ['particular no, RED MEDICA', 'RED MEDICA'],
    ['¿particular o RED MEDICA?', null],
    ['¿qué es RED MEDICA o particular?', null],
    ['en particular quiero saber el precio', null],
    ['mi hermana es particular', null],
    ['me atendía con otra doctora', null],
    ['me atendía con otra doctora, voy particular', 'Particular'],
  ] as const)('cobertura %s -> %s', (text, expected) => {
    expect(extractCoverageFromText(text)).toBe(expected);
  });

  it.each([
    ['primera vez', 'Primera vez'],
    ['primera ves', 'Primera vez'],
    ['recurrente', 'Recurrente'],
    ['no soy recurrente', 'Primera vez'],
    ['no es mi primera vez', 'Recurrente'],
    ['no recurrente, primera vez', 'Primera vez'],
    ['primera vez no, recurrente', 'Recurrente'],
    ['¿primera vez o recurrente?', null],
    ['¿soy recurrente o primera vez?', null],
    ['mi hija es primera vez', null],
    ['ya fui con otra doctora, primera vez con la Dra. Blanca', 'Primera vez'],
    ['ya soy paciente de la Dra. Blanca', 'Recurrente'],
  ] as const)('visita %s -> %s', (text, expected) => {
    expect(extractVisitTypeFromText(text)).toBe(expected);
  });
});

describe('auditoría 20: nombre + teléfono formatos y terceros', () => {
  it.each([
    ['María de la Luz Hernández Tel: 477-123-4567', 'María de la Luz Hernández', '4771234567'],
    ['Juan de los Santos Pérez 📱 477 123 4567', 'Juan de los Santos Pérez', '4771234567'],
    ['Ana de las Casas Ruiz cel. 477-123-4567', 'Ana de las Casas Ruiz', '4771234567'],
    ['Nombre: Lucía del Carmen Vega\nCelular: +52 477-123-4567', 'Lucía del Carmen Vega', '4771234567'],
    ['477-123-4567 María de la Luz Hernández', 'María de la Luz Hernández', '4771234567'],
    ['👩 Rosa María de la Torre 📞4771234567', 'Rosa María de la Torre', '4771234567'],
  ] as const)('%s', (text, name, phone) => {
    expect(extractFullNameFromText(text)).toBe(name);
    expect(extractPhoneFromText(text)).toBe(phone);
  });

  it.each([
    'mi hija María López García 4771234567',
    'la cita es para mi hermana Ana López 4771234567',
    'Nombre: no sé Tel: 4771234567',
    'Nombre: paciente prueba Tel: 4771234567',
    'Nombre: Fulana de Tal Tel: 4771234567',
  ])('no guarda basura/tercero como nombre: %s', (text) => {
    expect(extractFullNameFromText(text)).toBeNull();
  });

  it.each([
    'tel de mi hermana 4771234567',
    'celular de mi esposo: 4771234567',
    'este teléfono es de mi mamá 4771234567',
  ])('no guarda teléfono de tercero: %s', (text) => {
    expect(extractPhoneFromText(text)).toBeNull();
  });
});

describe('auditoría 20: correo obligatorio, ficha y tercero', () => {
  it.each([
    'correo de mi hermana ana@example.com',
    'ese correo es de mi esposo ana@example.com',
    'para mi hija ana@example.com',
    'mi mamá usa este correo ana@example.com',
    'escríbanle a ginecologiaintegralgto@gmail.com',
    'avisos@citas.recepcionmedica.com',
  ])('no acepta correo ajeno/consultorio: %s', (text) => {
    expect(extractEmailFromText(text)).toBeNull();
  });

  it('valida correo de ficha sin aceptar consultorio/remitente/basura', () => {
    expect(validatePatientEmail(' Paciente@Example.com ')).toBe('paciente@example.com');
    expect(validatePatientEmail('ginecologiaintegralgto@gmail.com')).toBeNull();
    expect(validatePatientEmail('avisos@citas.recepcionmedica.com')).toBeNull();
    expect(validatePatientEmail('no-es-correo')).toBeNull();
    expect(validatePatientEmail(null)).toBeNull();
  });

  it('correo válido en ficha cuenta en flujo y no se expone ni se vuelve a pedir', async () => {
    const { env } = fakeEnv({
      id: 'patient-1',
      full_name: 'Paciente Sintética Uno',
      phone: '4771234567',
      email: 'ficha.sintetica@example.com',
    });
    const result = await runAssistant(
      env,
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo', conversationId: 'conv-1',
        psid: '1234567890', aiSettings: settings,
      },
      'particular',
      [
        { role: 'assistant', content: '🏥 ¿Es paciente de RED MEDICA o particular?' },
      ],
    );
    // Sin pregunta de visita (2026-12-19): sigue el horario, dato faltante real.
    expect(result.reply).toMatch(/día y horario/i);
    expect(result.reply).not.toMatch(/recurrente|primera vez/i);
    expect(result.reply).not.toMatch(/correo/i);
    expect(result.reply).not.toContain('ficha.sintetica@example.com');
  });

  it('adjunto de estudio: acuse + pending sin pausar y cero fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(
      { ...env, DEEPSEEK_API_KEY: 'test-key' } as IntegrationEnv,
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo', conversationId: 'conv-1',
        psid: '1234567890', aiSettings: settings, hasAttachment: true,
      },
      'Le mando mi estudio',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).toBe(true);
    expect(result.transferredToHuman).not.toBe(true);
    expect(result.reply).toMatch(/archivo|registrado|revisión/i);
    expect(result.reply).toMatch(/equipo lo revisa y le avisamos/i);
    expect(result.reply).not.toMatch(/911|agendar|chequeo/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql) && !/ai_paused\s*=\s*1/.test(c.sql))).toBe(true);
    vi.unstubAllGlobals();
  });

  it('negación en contexto de cancelación no cancela ni llama DeepSeek', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv();
    const result = await runAssistant(
      { ...env, DEEPSEEK_API_KEY: 'test-key' } as IntegrationEnv,
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo', conversationId: 'conv-1',
        psid: '1234567890', aiSettings: settings,
      },
      'claro que no',
      [{ role: 'assistant', content: '¿Cancelo su cita del lunes a las 7:20 p.m.?' }],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/No cancelo nada/i);
    vi.unstubAllGlobals();
  });

  it('correo del consultorio en ficha no cumple el obligatorio', async () => {
    const { env } = fakeEnv({
      id: 'patient-1',
      full_name: 'Paciente Sintética Uno',
      phone: '4771234567',
      email: 'ginecologiaintegralgto@gmail.com',
    });
    const result = await runAssistant(
      env,
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo', conversationId: 'conv-1',
        psid: '1234567890', aiSettings: settings,
      },
      'particular',
      [
        { role: 'assistant', content: '🏥 ¿Es paciente de RED MEDICA o particular?' },
      ],
    );
    expect(result.reply).toMatch(/correo/i);
    expect(result.reply).not.toContain('ginecologiaintegralgto@gmail.com');
  });

  it('continuación con correo de ficha en collected no pide correo', () => {
    const reply = bookingContinuationFallback(
      [{ role: 'assistant', content: '🏥 ¿Es paciente de RED MEDICA o particular?' }],
      'particular',
      {
        fullName: 'Paciente Sintética Uno',
        phone: '4771234567',
        email: 'ficha.sintetica@example.com',
      },
    );
    expect(reply).toMatch(/día y horario/i);
    expect(reply).not.toMatch(/recurrente|primera vez/i);
    expect(reply).not.toContain('ficha.sintetica@example.com');
  });
});
