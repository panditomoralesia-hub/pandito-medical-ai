/**
 * Vacaciones de fin de año Ginecología Integral Gto (confirmado por
 * Pandito 2026-12-16): trabaja hasta mié 23 dic 2026, cierra
 * 24 dic 2026–3 ene 2027, regresa lun 4 ene 2027. Inés avisa el
 * cierre y nunca ofrece esos días; la agenda devuelve cero lugares.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAvailability } from '../worker/booking/availability';
import {
  VACATION_CLOSURE_NOTICE,
  isVacationClosureDate,
  rangeCrossesVacationClosure,
} from '../worker/booking/vacation-closure';
import {
  isVacationClosureQuestion,
  runAssistant,
  systemPrompt,
  vacationClosureRequestedDate,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

const TODAY = '2026-12-16';

describe('vacaciones: fechas del cierre', () => {
  it('23 dic abierto, 24 dic–3 ene cerrado, 4 ene regreso', () => {
    expect(isVacationClosureDate('2026-12-23')).toBe(false);
    for (const date of [
      '2026-12-24', '2026-12-25', '2026-12-28', '2026-12-31',
      '2027-01-01', '2027-01-02', '2027-01-03',
    ]) {
      expect(isVacationClosureDate(date), date).toBe(true);
    }
    expect(isVacationClosureDate('2027-01-04')).toBe(false);
    expect(VACATION_CLOSURE_NOTICE).toContain('24 de diciembre al 3 de enero');
    expect(VACATION_CLOSURE_NOTICE).toContain('miércoles 23 de diciembre');
    expect(VACATION_CLOSURE_NOTICE).toContain('lunes 4 de enero de 2027');
  });

  it('detecta cuando una oferta cruza el cierre', () => {
    expect(rangeCrossesVacationClosure('2026-12-23', '2027-01-04')).toBe(true);
    expect(rangeCrossesVacationClosure('2026-12-21', '2026-12-21')).toBe(false);
    expect(rangeCrossesVacationClosure('2027-01-04', '2027-01-04')).toBe(false);
  });
});

describe('vacaciones: Inés reconoce el cierre sin secuestrar otros temas', () => {
  it.each([
    '¿Tienen vacaciones en diciembre?',
    '¿Cuándo regresan de vacaciones?',
    'Quiero cita el 28 de diciembre',
    '¿Hay lugar el 2 de enero?',
    'Me gustaría el lunes 28 de diciembre a las 6:00',
    '¿Atienden en navidad?',
    'Quiero agendar para año nuevo',
    '¿El sábado 26 tienen disponible?',
    'Quiero cita el 28',
    '¿Puedo el 24/12?',
  ])('%s', (text) => {
    expect(isVacationClosureQuestion(text, TODAY)).toBe(true);
  });

  it.each([
    'Quiero cita el lunes 21 de diciembre',
    '¿Hay lugar el 4 de enero?',
    'Feliz navidad 🎄',
    'Quiero cancelar mi cita del 28 de diciembre',
    '¿Ya están mis resultados del 28 de diciembre?',
    'Gracias 😊',
  ])('no secuestra: %s', (text) => {
    expect(isVacationClosureQuestion(text, TODAY)).toBe(false);
  });

  it('resuelve la fecha pedida en servidor', () => {
    expect(vacationClosureRequestedDate('cita el 28 de diciembre', TODAY))
      .toBe('2026-12-28');
    expect(vacationClosureRequestedDate('el 2 de enero', TODAY))
      .toBe('2027-01-02');
    expect(vacationClosureRequestedDate('el sábado 26', TODAY))
      .toBe('2026-12-26');
    expect(vacationClosureRequestedDate('en navidad', TODAY))
      .toBe('2026-12-25');
  });

  it('en vacaciones, pedir cita en general avisa el cierre', () => {
    expect(isVacationClosureQuestion('Quiero una cita', '2026-12-28')).toBe(true);
    expect(isVacationClosureQuestion('Gracias', '2026-12-28')).toBe(false);
  });
});

const settings = {
  enabled: true,
  assistantName: 'Inés Carranza',
  mainOffer: {
    name: 'Chequeo ginecológico completo',
    priceCents: 120000,
    priceLabel: '$1,200 MXN',
    pricePermanent: true,
    doctor: 'Dra. Blanca Carranza',
    includes: ['consulta', 'Papanicolaou'],
    address: 'Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.',
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
      lastAppointmentEnds: '20:40',
    },
    durationMinutes: 40,
  },
} as never;

function fakeEnv() {
  const makeStmt = (sql: string) => {
    const stmt = {
      binds: [] as unknown[],
      bind(...args: unknown[]) { stmt.binds = args; return stmt; },
      first: async () => (/rate_limits/i.test(sql)
        ? { count: 1, window_start: new Date().toISOString() }
        : null),
      all: async () => ({ results: [], success: true, meta: { changes: 0 } }),
      run: async () => ({ success: true, meta: { changes: 1 } }),
    };
    return stmt;
  };
  return {
    DB: { prepare: makeStmt, batch: async () => [] },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    [['DEEPSEEK', 'API', 'KEY'].join('_')]: 'clave-sintetica',
  } as unknown as IntegrationEnv;
}

const ctx = {
  tenantId: 'tenant-demo',
  tenantSlug: 'ginecologia',
  conversationId: 'conv-vacaciones',
  psid: '1234567890123456',
  aiSettings: settings,
};

describe('vacaciones: respuesta determinista de Inés', () => {
  it('solo preguntar por vacaciones: avisa sin ofrecer horarios', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const r = await runAssistant(
      fakeEnv(), ctx, '¿Tienen vacaciones en diciembre?', [],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.reply).toContain(VACATION_CLOSURE_NOTICE);
    expect(r.reply).not.toMatch(/horarios reales|¿Cuál le acomoda/);
  });

  it('pedir un día cerrado: avisa y no ofrece ese día', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const r = await runAssistant(
      fakeEnv(), ctx, 'Quiero cita el 28 de diciembre', [],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.reply).toContain(VACATION_CLOSURE_NOTICE);
    expect(r.reply).not.toMatch(/28 de diciembre tengo|28 de diciembre.*4:40/);
  });

  it('el prompt lleva la regla de vacaciones para este consultorio', () => {
    const prompt = systemPrompt(ctx, fakeEnv(), settings);
    expect(prompt).toContain('VACACIONES DE FIN DE AÑO');
    expect(prompt).toContain('lunes 4 de enero de 2027');
  });
});

describe('vacaciones: agenda bloqueada en disponibilidad', () => {
  it('cero lugares del 24 dic al 3 ene para ginecologia', async () => {
    const queries: string[] = [];
    const db = {
      prepare: (sql: string) => {
        queries.push(sql);
        const stmt = {
          bind: () => stmt,
          first: async () => (/FROM tenants/i.test(sql)
            ? { slug: 'ginecologia' }
            : null),
          all: async () => ({
            results: /FROM doctors/i.test(sql)
              ? [{ id: 'doctor-1', slot_minutes: 40 }]
              : [],
          }),
          run: async () => ({ success: true, meta: { changes: 1 } }),
        };
        return stmt;
      },
    };
    for (const date of ['2026-12-24', '2026-12-28', '2027-01-03']) {
      const availability = await getAvailability(db as never, {
        tenantId: 'tenant-demo',
        clinicId: 'clinic-1',
        doctorId: 'doctor-1',
        date,
        durationMinutes: 40,
        bufferMinutes: 0,
        timeZone: 'America/Mexico_City',
        now: new Date('2026-12-16T18:00:00.000Z'),
      });
      expect(availability).toEqual([
        { doctorId: 'doctor-1', clinicId: 'clinic-1', slots: [] },
      ]);
    }
    // Ni siquiera consulta horarios de negocio en días cerrados.
    expect(queries.some((sql) => /FROM business_hours/i.test(sql))).toBe(false);
  });
});
