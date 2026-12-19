/**
 * Dos fallas reales del 2026-12-19, misma familia (repreguntar lo
 * que no se debe):
 *
 * 1) Pausa acordada ignorada: la paciente dijo que NO tenía correo
 *    y que se volvería a comunicar cuando llegara un familiar; Inés
 *    aceptó esperar («Quedo atenta…») y cuando la paciente cerró
 *    con «Gracias», Inés volvió a pedirle el correo obligatorio
 *    como si nada. Tras un cierre/despedida con acuerdo de retomar,
 *    un mensaje social de cierre NO reinicia la captación: la
 *    conversación queda en espera tranquila. El correo sigue
 *    siendo obligatorio pa agendar; lo corregido es pedirlo tras
 *    la despedida, no la regla.
 *
 * 2) Equivalente no reconocido: la paciente dio su correo,
 *    contestó «Particular» y luego «Es la segunda vez!» a la
 *    pregunta de recurrente/primera vez; el extractor no registró
 *    el dato e Inés repreguntó literal «¿Es paciente recurrente o
 *    es su primera vez?». Las respuestas equivalentes («es la
 *    segunda vez», «ya he ido antes», «soy paciente de la
 *    doctora») registran Recurrente y el flujo avanza.
 *
 * Todo sintético: ningún dato de las pacientes reales.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGREED_PAUSE_CLOSE_REPLY,
  BOOKING_DEFERRAL_REPLY,
  bookingContinuationFallback,
  contextualFallbackMessage,
  extractVisitTypeFromText,
  hasAgreedPauseBeforeClose,
  isResumeLaterSignal,
  isWaitingAcceptanceReply,
  runAssistant,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => {
  vi.unstubAllGlobals();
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
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
      lastAppointmentEnds: '20:40',
    },
  },
} as never;

function makeEnv() {
  const prepare = (sql: string) => {
    const stmt = {
      bind: () => stmt,
      first: async () => {
        if (/FROM tenants/.test(sql)) {
          return {
            id: 'tenant-demo', slug: 'demo', name: 'Demo',
            status: 'active', timezone: 'America/Mexico_City', is_demo: 0,
          };
        }
        return null;
      },
      all: async () => ({ results: [], success: true, meta: { changes: 0 } }),
      run: async () => ({ success: true, meta: { changes: 1 } }),
    };
    return stmt;
  };
  return {
    DB: {
      prepare,
      batch: async (stmts: unknown[]) =>
        stmts.map(() => ({ success: true, meta: { changes: 1 } })),
    },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
  } as unknown as IntegrationEnv;
}

async function reply(
  text: string,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
) {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const result = await runAssistant(
    makeEnv(),
    {
      tenantId: 'tenant-demo',
      tenantSlug: 'demo',
      conversationId: 'conv-pausa-equivalentes',
      psid: '1234567890123456',
      aiSettings: settings,
    },
    text,
    history,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  return result;
}

type Turn = { role: 'user' | 'assistant'; content: string };

/** Captación a medias: nombre y teléfono dados, correo pedido. */
const COLLECTING: Turn[] = [
  { role: 'user', content: 'Quiero agendar el chequeo' },
  { role: 'assistant', content: 'Con gusto 😊 ¿Me deja su nombre completo?' },
  { role: 'user', content: 'Mariana Torres' },
  { role: 'assistant', content: 'Gracias 🙏 ¿Me deja su teléfono de WhatsApp o móvil?' },
  { role: 'user', content: '4621234567' },
  {
    role: 'assistant',
    content:
      'Listo 😊 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.',
  },
];

/** La paciente difiere el correo e Inés acepta esperar. */
const PAUSE_HISTORY: Turn[] = [
  ...COLLECTING,
  {
    role: 'user',
    content: 'No tengo correo, me vuelvo a comunicar cuando llegue un familiar',
  },
  {
    role: 'assistant',
    content: 'Claro 😊 Quedo atenta, cuando pueda me lo comparte.',
  },
];

/** Captación completa menos el tipo de visita. */
const VISIT_HISTORY: Turn[] = [
  ...COLLECTING,
  { role: 'user', content: 'mariana@ejemplo.com' },
  {
    role: 'assistant',
    content: 'Perfecto 😊 ¿Es paciente de RED MEDICA o particular?',
  },
  { role: 'user', content: 'Particular' },
  {
    role: 'assistant',
    content: 'Muy bien 😊 ¿Es paciente recurrente o es su primera vez?',
  },
];

describe('pausa acordada: señales deterministas', () => {
  it('reconoce el compromiso de retomar después', () => {
    for (const text of [
      'No tengo correo, me vuelvo a comunicar cuando llegue un familiar',
      'Cuando llegue mi hija me ayuda con el correo y le aviso',
      'Cuando tenga el correo le escribo',
      'Cuando llegue un familiar le pido el correo',
      'Al rato me comunico',
      'Checo mis horarios y te aviso',
    ]) {
      expect(isResumeLaterSignal(text), text).toBe(true);
    }
  });

  it('no confunde retomar después con llegada ni con un cierre', () => {
    for (const text of ['Ya llegué al consultorio', 'Gracias', 'Buenas tardes']) {
      expect(isResumeLaterSignal(text), text).toBe(false);
    }
  });

  it('reconoce la aceptación de espera de Inés', () => {
    expect(
      isWaitingAcceptanceReply('Claro 😊 Quedo atenta, cuando pueda me lo comparte.'),
    ).toBe(true);
    expect(isWaitingAcceptanceReply(BOOKING_DEFERRAL_REPLY)).toBe(true);
    expect(
      isWaitingAcceptanceReply(
        'Listo 😊 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.',
      ),
    ).toBe(false);
    expect(
      isWaitingAcceptanceReply('Perfecto 😊 ¿Es paciente de RED MEDICA o particular?'),
    ).toBe(false);
  });

  it('detecta la pausa acordada vigente y sus límites', () => {
    expect(hasAgreedPauseBeforeClose(PAUSE_HISTORY)).toBe(true);
    // Sin aceptación de espera no hay pausa: es el flujo normal.
    expect(hasAgreedPauseBeforeClose(COLLECTING)).toBe(false);
    // Si tras la pausa la paciente ya retomó y dio un dato, la
    // pausa quedó consumida: un «gracias» posterior es del flujo.
    const resumed: Turn[] = [
      ...PAUSE_HISTORY,
      { role: 'user', content: 'mariana@ejemplo.com' },
      {
        role: 'assistant',
        content: 'Perfecto 😊 ¿Es paciente de RED MEDICA o particular?',
      },
    ];
    expect(hasAgreedPauseBeforeClose(resumed)).toBe(false);
    // Doble cierre: «gracias» y luego otro cierre social siguen
    // dentro de la misma espera tranquila.
    const doubleClose: Turn[] = [
      ...PAUSE_HISTORY,
      { role: 'user', content: 'gracias' },
      { role: 'assistant', content: AGREED_PAUSE_CLOSE_REPLY },
    ];
    expect(hasAgreedPauseBeforeClose(doubleClose)).toBe(true);
  });

  it('la continuación no pide datos tras la pausa, y sí sin pausa (caso Ana)', () => {
    expect(bookingContinuationFallback(PAUSE_HISTORY, 'Gracias')).toBeNull();
    const ana = bookingContinuationFallback(COLLECTING, 'Gracias');
    expect(ana).toContain('¿Me deja su correo electrónico?');
  });
});

describe('pausa acordada: Inés no repregunta tras el cierre', () => {
  it.each(['Gracias', 'Buenas tardes', 'ok'])(
    'sin DeepSeek, «%s» conserva la pausa acordada',
    async (text) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const response = await contextualFallbackMessage(
        makeEnv(),
        {
          tenantId: 'tenant-demo',
          tenantSlug: 'demo',
          conversationId: 'conv-pausa-equivalentes',
          psid: '1234567890123456',
          aiSettings: settings,
        },
        'https://app.recepcionmedica.com/?reservar=1',
        settings,
        text,
        PAUSE_HISTORY,
      );
      expect(response).toBe(AGREED_PAUSE_CLOSE_REPLY);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('Messenger: respeta «le vuelvo a escribir» después de aceptar esperar', async () => {
    const history = [
      { role: 'user', content: '¿Cómo puedo agendar una cita?' },
      { role: 'assistant', content: 'Con gusto 😊 Le agendo su chequeo ginecológico completo, por $1,200 MXN. ¿Qué día le acomoda? Atendemos de lunes a viernes.' },
      { role: 'user', content: 'Ahorita no puedo continuar. Cuando tenga mi correo le vuelvo a escribir para agendar.' },
      { role: 'assistant', content: 'Claro que sí 😊 Con gusto la espero. Cuando tenga su correo me escribe y le agendo con mucho gusto.' },
    ] as const;
    const pause = await reply(history[2].content, history.slice(0, 2));
    expect(pause.reply).toContain('Quedo atenta');
    expect(hasAgreedPauseBeforeClose([...history])).toBe(true);
    expect((await reply('Gracias', [...history])).reply).toBe(AGREED_PAUSE_CLOSE_REPLY);
    expect(isWaitingAcceptanceReply('La espero en el consultorio a las 5.')).toBe(false);
  });

  it('«Gracias» tras acordar retomar: cierre tranquilo, sin correo', async () => {
    const result = await reply('Gracias', PAUSE_HISTORY);
    expect(result.reply).toBe(AGREED_PAUSE_CLOSE_REPLY);
    expect(result.reply).not.toContain('correo');
  });

  it('«hasta luego» tras acordar retomar: cierre tranquilo', async () => {
    const result = await reply('Hasta luego', PAUSE_HISTORY);
    expect(result.reply).toBe(AGREED_PAUSE_CLOSE_REPLY);
  });

  it('«buenas tardes» tras acordar retomar: cierre tranquilo', async () => {
    const result = await reply('Buenas tardes', PAUSE_HISTORY);
    expect(result.reply).toBe(AGREED_PAUSE_CLOSE_REPLY);
    expect(result.reply).not.toContain('correo');
  });

  it('«ok» tras acordar retomar: acuse corto, sin continuación de datos', async () => {
    const result = await reply('ok', PAUSE_HISTORY);
    expect(result.reply).toBe('Perfecto 😊');
    expect(result.reply).not.toContain('correo');
  });

  it('sin pausa acordada, «Gracias» a mitad de flujo SÍ sigue con el dato (caso Ana)', async () => {
    const result = await reply('Gracias', COLLECTING);
    expect(result.reply).toContain('¿Me deja su correo electrónico?');
  });

  it('si la paciente retoma y da el correo, el flujo avanza a cobertura', async () => {
    const result = await reply('mariana@ejemplo.com', PAUSE_HISTORY);
    expect(result.reply).toContain('RED MEDICA o particular');
    expect(result.reply).not.toBe(AGREED_PAUSE_CLOSE_REPLY);
  });
});

describe('equivalentes de tipo de visita: se registran, no se repreguntan', () => {
  it('extractVisitTypeFromText reconoce los equivalentes de recurrente', () => {
    for (const text of [
      'Es la segunda vez!',
      'segunda vez',
      'Ya he ido antes',
      'Soy paciente de la doctora',
      'Soy su paciente',
      'Recurrente',
    ]) {
      expect(extractVisitTypeFromText(text), text).toBe('Recurrente');
    }
  });

  it('extractVisitTypeFromText conserva los controles existentes', () => {
    expect(extractVisitTypeFromText('Es mi primera vez')).toBe('Primera vez');
    expect(
      extractVisitTypeFromText('No es la segunda vez, es la primera vez'),
    ).toBe('Primera vez');
    expect(
      extractVisitTypeFromText('No sé si soy recurrente o primera vez'),
    ).toBeNull();
  });

  it('«Es la segunda vez!» tras «Particular»: avanza, jamás repregunta lo mismo', async () => {
    const result = await reply('Es la segunda vez!', VISIT_HISTORY);
    expect(result.reply).not.toContain('recurrente o es su primera vez');
    expect(result.reply).toContain('Ya tengo sus datos');
  });
});
