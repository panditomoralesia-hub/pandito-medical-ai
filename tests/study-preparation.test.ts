/**
 * Requisitos/preparación del estudio (caso sintético 2026-12-15):
 * «quisiera agendar una cita pero no sé cómo tengo k ir si reglando
 * o sin reglar» debe contestar que debe venir sin menstruar, listar
 * los 4 requisitos en usted y seguir agendando con horarios reales,
 * sin DeepSeek, sin diagnóstico y sin reiniciar el flujo.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  isStudyPreparationQuestion,
  runAssistant,
  STUDY_REQUIREMENTS_REPLY,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

type Row = Record<string, unknown>;
const norm = (v: unknown): string | number | null =>
  v === undefined || v === null
    ? null
    : typeof v === 'boolean'
      ? v
        ? 1
        : 0
      : typeof v === 'number' || typeof v === 'string'
        ? v
        : String(v);

class Stmt {
  binds: (string | number | null)[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string,
  ) {}
  bind(...args: unknown[]) {
    this.binds = args.map(norm);
    return this;
  }
  execSync(): number {
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql)) {
      this.db.prepare(this.sql).all(...this.binds);
      return 0;
    }
    return Number(this.db.prepare(this.sql).run(...this.binds).changes);
  }
  private rows(): Row[] {
    const stmt = this.db.prepare(this.sql);
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
      return (stmt.all(...this.binds) as Row[]).map((r) => ({ ...r }));
    }
    stmt.run(...this.binds);
    return [];
  }
  async first<T>() {
    return (this.rows()[0] as T) ?? null;
  }
  async all<T>() {
    return { results: this.rows() as T[], success: true, meta: { changes: 0 } };
  }
  async run() {
    return { success: true, meta: { changes: this.execSync(), last_row_id: 0 } };
  }
}

class RealD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of ['0001_init.sql', '0002_fixes.sql', 'seed-demo.sql']) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
  }
  prepare(sql: string) {
    return new Stmt(this.raw, sql);
  }
  async batch(stmts: Stmt[]) {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => ({
        success: true,
        meta: { changes: s.execSync(), last_row_id: 0 },
      }));
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
}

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

function makeEnv(db: RealD1): IntegrationEnv {
  return {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    DEEPSEEK_API_KEY: 'test-key-no-real',
  } as IntegrationEnv;
}

const ctx = {
  tenantId: 'tenant-demo',
  tenantSlug: 'demo',
  conversationId: 'conv-prep',
  psid: '1234567890123456',
  aiSettings: settings,
};

describe('intent determinista requisitos/preparación', () => {
  it.each([
    'buenas tardes disculpa quisiera agendar una cita pero no sé cómo tengo k ir si reglando o sin reglar',
    '¿Puedo ir reglando?',
    '¿Tengo que ir sin regla?',
    'Estoy en mi periodo, ¿puedo agendar mi chequeo?',
    '¿Puedo asistir menstruando al papanicolaou?',
    '¿Puedo ir si tengo sangrado?',
    '¿Me puedo hacer lavado vaginal antes de la cita?',
    '¿Puedo tener relaciones antes de mi chequeo?',
    'Me puse crema vaginal, ¿puedo ir mañana a mi cita?',
    '¿Puedo usar óvulos antes del estudio?',
    '¿Cómo me preparo para el chequeo?',
    '¿Cuáles son los requisitos para la cita?',
    '¿Qué necesito antes de mi cita?',
  ])('preparación: %s', (text) => {
    expect(isStudyPreparationQuestion(text)).toBe(true);
  });

  it.each([
    'Tengo sangrado abundante',
    'Tengo sangrado entre periodos',
    'No me ha bajado la regla',
    'Tengo retraso de mi periodo',
    'Me duele al tener relaciones',
    '¿Qué crema uso para la comezón?',
    '¿Puedo usar óvulos para la infección?',
    'Quiero cancelar mi cita porque estoy reglando',
    '¿Qué significan mis resultados?',
    '¿Cuánto cuesta el chequeo?',
  ])('no preparación: %s', (text) => {
    expect(isStudyPreparationQuestion(text)).toBe(false);
  });

  it('screenshot sintético: requisitos + horarios reales, cero DeepSeek', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      makeEnv(new RealD1()),
      ctx,
      'buenas tardes disculpa quisiera agendar una cita pero no sé cómo tengo k ir si reglando o sin reglar',
      [{ role: 'assistant', content: '¡Hola! ¿Cómo podemos ayudarle?' }],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.status).toBe('ok');
    expect(result.reply).toContain(STUDY_REQUIREMENTS_REPLY);
    expect(result.reply).toContain('Debe venir sin menstruar');
    expect(result.reply).toContain('🚫🩸 No venir menstruando');
    expect(result.reply).toContain('🚫🧴 No lavado vaginal');
    expect(result.reply).toContain('🚫💑 No relaciones sexuales 48 horas antes');
    expect(result.reply).toContain('🚫💊 No crema ni óvulos vaginales');
    expect(result.reply).toMatch(/horarios reales|Qué día le acomoda/);
    expect(result.reply).toMatch(/¿Cuál le acomoda\?|Qué día le acomoda/);
    expect(result.reply).not.toMatch(/registro previo|diagnóstico|infección|tratamiento/i);
    expect(result.reply).not.toMatch(/\b(tú|tu|te|quieres|puedes)\b/i);
  });

  it('flujo activo con horario: contesta requisitos y sigue el dato faltante', async () => {
    // Reloj fijo: miércoles 16 dic 2026 (CST); el 17 es jueves.
    // (Antes el fixture decía «jueves 18», que en 2026 es viernes:
    // el slotLabel ahora recalcula el día y no copia el error.)
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T18:00:00Z'));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      makeEnv(new RealD1()),
      ctx,
      '¿Puedo ir reglando?',
      [
        {
          role: 'assistant',
          content:
            'Tengo disponible el jueves 17 de diciembre a las 7:20 p.m. ¿Me deja su nombre completo?',
        },
      ],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('Debe venir sin menstruar');
    // Requisitos + siguiente dato, sin repetir el horario en captura.
    expect(result.reply).not.toContain('jueves 17 de diciembre');
    expect(result.reply).toContain('nombre completo');
    expect(result.reply).not.toMatch(/Hola|precio permanente|911|registro previo/i);
  });

  it('solo requisitos sin pedir cita: no insiste con horarios', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      makeEnv(new RealD1()),
      ctx,
      '¿Cómo me preparo para el chequeo?',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain(STUDY_REQUIREMENTS_REPLY);
    expect(result.reply).toContain('¿Quiere que le ayude a agendar su chequeo?');
    expect(result.reply).not.toContain('horarios reales');
  });
});
