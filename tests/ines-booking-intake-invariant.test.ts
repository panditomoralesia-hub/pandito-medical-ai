/**
 * Raíz 2026-12-17: intake durable + dedupe nunca silencio.
 * Invariantes: dato poblado nunca se pierde ni se re-pregunta; toda
 * permutación/chunking llega al mismo estado; dedupe sustituye por
 * acuse visible, jamás suprime la respuesta tras una entrante nueva.
 */
import { describe, expect, it } from 'vitest';
import {
  applyBookingIntakeEvent,
  emptyBookingIntake,
  expireStaleBookingIntake,
  loadBookingIntake,
  nextMissingIntakeField,
  saveBookingIntake,
  type BookingIntakeEvent,
  type BookingIntakeState,
} from '../worker/integrations/booking-intake';
import {
  bookingFlowState,
  extractCoverageFromAnswer,
  extractCoverageFromText,
  extractFullNameFromText,
  extractVisitTypeFromText,
} from '../worker/integrations/deepseek';
import {
  dedupeReplacementReply,
  isConsecutiveDuplicateReply,
} from '../worker/routes/webhooks';
import type { IntegrationEnv } from '../worker/integrations/types';

const SLOT = {
  slotDate: '2026-12-23',
  slotTime: '16:40',
  slotLabel: 'miércoles 23 de diciembre a las 4:40 p.m.',
};
const FIELD_EVENTS: BookingIntakeEvent[] = [
  { fullName: 'Ana Rosa Ramos Maldonado' },
  { phone: '4730000000' },
  { email: 'ana.prueba@example.com' },
  { coverage: 'Particular' },
  { visitType: 'Primera vez' },
];

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(
      (rest) => [item, ...rest],
    ),
  );
}

function applyAll(events: BookingIntakeEvent[]): BookingIntakeState {
  return events.reduce(
    (state, event) => applyBookingIntakeEvent(state, event),
    emptyBookingIntake(),
  );
}

describe('intake durable: reducer monotónico exhaustivo', () => {
  it('120 permutaciones de datos llegan al mismo estado completo', () => {
    const perms = permutations(FIELD_EVENTS);
    expect(perms).toHaveLength(120);
    for (const perm of perms) {
      const state = applyAll([{ ...SLOT }, ...perm]);
      expect(state.fullName).toBe('Ana Rosa Ramos Maldonado');
      expect(state.phone).toBe('4730000000');
      expect(state.email).toBe('ana.prueba@example.com');
      expect(state.coverage).toBe('Particular');
      expect(state.visitType).toBe('Primera vez');
      expect(nextMissingIntakeField(state)).toBe('confirmation');
      expect(state.phase).toBe('awaiting_confirmation');
    }
  });

  it('chunkings 1-5 mensajes y todo junto: mismo estado final', () => {
    const all = Object.assign({}, ...FIELD_EVENTS, SLOT);
    const oneShot = applyAll([all]);
    for (let chunk = 1; chunk <= 5; chunk += 1) {
      const events: BookingIntakeEvent[] = [{ ...SLOT }];
      for (let i = 0; i < FIELD_EVENTS.length; i += chunk) {
        events.push(Object.assign({}, ...FIELD_EVENTS.slice(i, i + chunk)));
      }
      const state = applyAll(events);
      expect(state.fullName).toBe(oneShot.fullName);
      expect(state.email).toBe(oneShot.email);
      expect(state.coverage).toBe(oneShot.coverage);
      expect(nextMissingIntakeField(state)).toBe('confirmation');
    }
  });

  it('32 subconjuntos: siguiente faltante es el primero en orden fijo (la visita ya no es obligatoria, 2026-12-19)', () => {
    const order = ['fullName', 'phone', 'email', 'coverage'];
    for (let mask = 0; mask < 32; mask += 1) {
      const events = FIELD_EVENTS.filter((_, i) => mask & (1 << i));
      const state = applyAll([{ ...SLOT }, ...events]);
      const missing = order.find((_, i) => !(mask & (1 << i)));
      expect(nextMissingIntakeField(state)).toBe(missing ?? 'confirmation');
    }
  });

  it('dato poblado no se pierde con gracias/interrupción/evento vacío', () => {
    let state = applyAll([{ ...SLOT }, ...FIELD_EVENTS]);
    for (const noise of [{}, { pendingQuestion: 'confirmation' as const }, {}]) {
      state = applyBookingIntakeEvent(state, noise);
      expect(state.fullName).toBe('Ana Rosa Ramos Maldonado');
      expect(state.phone).toBe('4730000000');
      expect(state.email).toBe('ana.prueba@example.com');
    }
  });

  it('valor distinto sin corrección no pisa; corrección explícita sí', () => {
    let state = applyAll([{ email: 'ana.prueba@example.com' }]);
    state = applyBookingIntakeEvent(state, { email: 'otra@example.com' });
    expect(state.email).toBe('ana.prueba@example.com');
    state = applyBookingIntakeEvent(state, {
      email: 'otra@example.com',
      corrections: { email: true },
    });
    expect(state.email).toBe('otra@example.com');
  });

  it('cambiar horario invalida privacidad anterior; reservar limpia slot', () => {
    let state = applyAll([
      { ...SLOT },
      ...FIELD_EVENTS,
      { privacyConfirmed: true },
    ]);
    expect(state.privacyConfirmedAt).toBeTruthy();
    state = applyBookingIntakeEvent(state, {
      slotDate: '2026-12-23',
      slotTime: '17:20',
      slotLabel: 'miércoles 23 de diciembre a las 5:20 p.m.',
    });
    expect(state.privacyConfirmedAt).toBeNull();
    expect(state.fullName).toBe('Ana Rosa Ramos Maldonado');
    state = applyBookingIntakeEvent(state, { phase: 'booked' });
    expect(state.slotDate).toBeNull();
    expect(state.pendingQuestion).toBeNull();
    expect(state.email).toBe('ana.prueba@example.com');
  });

  it('intake viejo expira horario/privacidad, conserva contacto', () => {
    const state = applyAll([
      { ...SLOT },
      ...FIELD_EVENTS,
      { privacyConfirmed: true, now: new Date('2026-12-01T00:00:00Z') },
    ]);
    const expired = expireStaleBookingIntake(
      { ...state, updatedAt: '2026-12-01T00:00:00.000Z' },
      new Date('2026-12-17T00:00:00Z'),
    );
    expect(expired.slotDate).toBeNull();
    expect(expired.privacyConfirmedAt).toBeNull();
    expect(expired.fullName).toBe('Ana Rosa Ramos Maldonado');
  });
});

describe('intake durable: persistencia D1 (falsa)', () => {
  function fakeEnv() {
    const rows = new Map<string, string>();
    const env = {
      DB: {
        prepare(sql: string) {
          return {
            bind(...args: unknown[]) {
              return {
                async first() {
                  const key = `${args[0]}|${args[1]}`;
                  return rows.has(key)
                    ? { state_json: rows.get(key) }
                    : null;
                },
                async run() {
                  if (sql.includes('INSERT INTO booking_intakes')) {
                    rows.set(`${args[0]}|${args[1]}`, String(args[2]));
                  }
                  return { success: true };
                },
              };
            },
            async run() {
              return { success: true };
            },
          };
        },
      },
    } as unknown as IntegrationEnv;
    return { env, rows };
  }

  it('guardar y cargar conserva datos entre turnos', async () => {
    const { env } = fakeEnv();
    const state = applyAll([{ ...SLOT }, ...FIELD_EVENTS]);
    await saveBookingIntake(env, 'tenant-1', 'conv-1', state);
    const loaded = await loadBookingIntake(env, 'tenant-1', 'conv-1');
    expect(loaded.fullName).toBe('Ana Rosa Ramos Maldonado');
    expect(loaded.slotDate).toBe('2026-12-23');
    expect(nextMissingIntakeField(loaded)).toBe('confirmation');
    const other = await loadBookingIntake(env, 'tenant-1', 'conv-2');
    expect(other.fullName).toBeNull();
  });
});

describe('dedupe nunca silencio', () => {
  const now = new Date('2026-12-17T16:00:00.000Z');
  const before = '2026-12-17T15:59:00.000Z';
  const questions = [
    '👩 ¿Me deja su nombre completo?',
    '📱 ¿Me deja su teléfono de WhatsApp o móvil?',
    '📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.',
    '🏥 ¿Es paciente de RED MEDICA o particular?',
    '🔁 ¿Es paciente recurrente o es su primera vez?',
  ];
  it('toda pregunta repetida se sustituye por acuse visible distinto', () => {
    for (const q of questions) {
      expect(isConsecutiveDuplicateReply(q, q, before, now, 'gracias')).toBe(
        true,
      );
      const replacement = dedupeReplacementReply(q);
      expect(replacement).toContain('no necesita repetir ningún dato');
      expect(replacement).not.toBe(q);
      expect(replacement.length).toBeGreaterThan(20);
    }
  });
});

describe('extractores acompañados (simulación desordenada)', () => {
  const ASK = '🏥 ¿Es paciente de RED MEDICA o particular?';
  it('cobertura acompañada se registra', () => {
    expect(extractCoverageFromText('IMSS gracias')).toBe('RED MEDICA');
    expect(extractCoverageFromText('IMSS, recurrente')).toBe('RED MEDICA');
    expect(extractCoverageFromAnswer('No tengo IMSS', ASK)).toBe('Particular');
    expect(extractCoverageFromAnswer('No tengo ISSSTE', ASK)).toBe('Particular');
    expect(extractCoverageFromAnswer('No, primera vez', ASK)).toBe(
      'Particular',
    );
    expect(extractCoverageFromAnswer('No gracias, es mi primera vez', ASK)).toBe(
      'Particular',
    );
    expect(extractCoverageFromAnswer('seguro', ASK)).toBe('RED MEDICA');
    expect(extractCoverageFromAnswer('gobierno', ASK)).toBe('RED MEDICA');
    expect(extractCoverageFromAnswer('gracias, no', ASK)).toBe('Particular');
  });
  it('visita recurrente en variantes naturales', () => {
    expect(extractVisitTypeFromText('Ya e ido con ella')).toBe('Recurrente');
    expect(extractVisitTypeFromText('Ya vine con ella')).toBe('Recurrente');
    expect(extractVisitTypeFromText('Soy paciente de ella')).toBe('Recurrente');
  });
  it('nombre tras pregunta o junto a requisitos no se pierde', () => {
    expect(
      extractFullNameFromText(
        '¿Cuánto cuesta? ana.prueba@example.com, 4730000000, Ana María López García, particular, primera vez',
      ),
    ).toBe('Ana María López García');
    expect(
      extractFullNameFromText(
        'ana.prueba@example.com, 4730000000, Ana María López García, ¿puedo ir reglando?',
      ),
    ).toBe('Ana María López García');
  });
  it('flujo usa slot durable aunque historial no traiga elección', () => {
    const flow = bookingFlowState(
      [
        {
          role: 'assistant',
          content: '🔁 ¿Es paciente recurrente o es su primera vez?',
        },
      ],
      'gracias',
      {
        fullName: 'Ana Rosa Ramos Maldonado',
        phone: '4730000000',
        email: 'ana.prueba@example.com',
        coverage: 'Particular',
        slotDate: '2026-12-23',
        slotTime: '16:40',
        slotLabel: 'miércoles 23 de diciembre a las 4:40 p.m.',
      },
      '2026-12-17',
    );
    expect(flow.active).toBe(true);
    expect(flow.slotDate).toBe('2026-12-23');
    expect(flow.has.nombre).toBe(true);
    expect(flow.has.visita).toBe(false);
  });
});
