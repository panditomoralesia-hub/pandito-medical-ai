// QA pública — casos estáticos sobre src/public (sin render ni red) +
// contrato funcional de worker/routes/public.ts con DB falsa.
// Datos confirmados (2026-12-07): chequeo ginecológico completo $1,200 MXN
// precio PERMANENTE, 40 min, lunes a viernes 16:40–20:40 = 6 lugares/día
// (primera cita 4:40 p.m., última 8:00 p.m.). Automatización solo
// Messenger + correo; WhatsApp SOLO como contacto visible autorizado
// (956 509 1964, tel:+19565091964, wa.me/19565091964) si settings lo
// trae, sin canal de automatización. Sin vigencia/escasez ni inventos.
// Única excepción, en dos superficies con la misma redacción honesta de
// demo: el aviso de BookingFlow y la FAQ de respaldo de data.ts (espejo
// Google sin conectar: la disponibilidad/horarios de ejemplo no reflejan
// el calendario real y quedan sujetos a confirmación).
// GET /site y GET /manage exponen availabilityDemo/googleMirrorConnected
// tenant-scoped (hero sabe antes de reservar) sin filtrar tokens, y
// phone/phoneUrl/whatsappUrl solo si settings.site público lo declara.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

// Despacho inmediato y espejo Google mockeados: la ruta pública los
// importa dinámicamente (cron tras crear, google-calendar desde
// booking); aquí se verifica el cableado sin red ni envíos reales.
const cronMock = vi.hoisted(() => ({
  processDueNotificationJobs: vi.fn(async () => ({ processed: 0 })),
}));
vi.mock('../worker/integrations/cron', () => ({
  processDueNotificationJobs: cronMock.processDueNotificationJobs,
}));
vi.mock('../worker/integrations/google-calendar', () => ({
  syncAppointment: vi.fn(async () => ({ status: 'not_configured' })),
  syncBusySlots: vi.fn(async () => ({ status: 'not_configured' })),
  getGoogleBusyFreshness: vi.fn(async () => ({
    applicable: false, fresh: false, blocksAvailability: false,
    busySyncedAt: null, ageMs: null, maxAgeMs: 1_800_000,
    connectionError: false, reason: 'not_connected',
  })),
}));

import { publicRouter, automationAllowsPublicNotification } from '../worker/routes/public';
import {
  isBlancaTenant, normalizeSite, DEMO_DOCTOR_PHOTO, FALLBACK_SITE,
  CONFIRMED_PHONE, CONFIRMED_EMAIL, CONFIRMED_MESSENGER_URL,
} from '../src/public/data';
import { resolvePublicTenantSlug } from '../src/lib/api';

const ROOT = process.cwd();
const PUBLIC_DIR = join(ROOT, 'src', 'public');

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (['.ts', '.tsx'].includes(extname(name))) out.push(p);
  }
  return out;
}

const files = walk(PUBLIC_DIR).map((p) => ({
  rel: relative(ROOT, p),
  text: readFileSync(p, 'utf8'),
}));
const byName = (name: string): string => {
  const f = files.find((x) => x.rel.endsWith(name));
  expect(f, `Falta src/public/${name}`).toBeDefined();
  return f!.text;
};
const publicApp = byName('PublicApp.tsx');
const bookingFlow = byName('BookingFlow.tsx');
const manageView = byName('ManageView.tsx');
const data = byName('data.ts');

interface Hit { where: string; label: string; line: string }
const NEGATION = /\b(sin|no|nunca|jam[aá]s|prohibid\w*)\b/i;
// Sanitizadores que interceptan/borran copy viejo de vigencia (data.ts):
// no son copy para la paciente, existen para que nunca se muestre.
const isSanitizer = (line: string) =>
  /\.replace\(.*vigencia/i.test(line) || /\/vigencia\/i\.test\(/.test(line)
  // stripScarcity (data.ts): filtro que QUITA frases de vigencia/escasez
  // del copy que venga de settings; las frases viven en el regex del
  // filtro y su comentario, nunca se muestran a la paciente.
  || /!\/[^/]*\/i\.test\(sentence\)/.test(line)
  || /if \(\/sin \(vigencia\|escasez\)/.test(line)
  || /^\/\*\* Quita frases de vigencia\/escasez/.test(line.trim());

function scan(patterns: Array<{ label: string; re: RegExp; hard?: boolean }>): Hit[] {
  const hits: Hit[] = [];
  for (const f of files) {
    f.text.split('\n').forEach((line, i) => {
      if (isSanitizer(line)) return;
      for (const { label, re, hard } of patterns) {
        if (!re.test(line)) continue;
        // Frases negadas ("sin fecha de término", "sin vigencia") no afirman
        // vigencia; las de urgencia dura no se salvan con negación.
        if (!hard && NEGATION.test(line)) continue;
        hits.push({ where: `${f.rel}:${i + 1}`, label, line: line.trim().slice(0, 160) });
      }
    });
  }
  return hits;
}
const fmt = (hits: Hit[]) => hits.map((h) => `${h.where} [${h.label}] ${h.line}`).join('\n');

describe('QA pública: hero chequeo $1,200 precio permanente', () => {
  it('hero (#inicio) muestra el servicio estrella con precio derivado y "precio permanente"', () => {
    const hero = publicApp.slice(
      publicApp.indexOf('<section id="inicio"'),
      publicApp.indexOf('<section id="doctora"'),
    );
    expect(hero.length, 'No se encontró la sección hero #inicio').toBeGreaterThan(0);
    expect(hero).toContain('Servicio estrella');
    // Título = nombre del servicio estrella (chequeo), no un título genérico.
    expect(hero).toMatch(/star \? star\.name : site\.heroTitle/);
    // Precio formateado desde priceCents del servicio + leyenda permanente.
    expect(publicApp).toMatch(/const starPrice = star && star\.showPrice \? fmtMoney\(star\.priceCents\)/);
    expect(hero).toContain('{starPrice}');
    expect(hero).toMatch(/MXN · precio permanente/);
    // Incluye del chequeo y CTA que agenda ese servicio.
    expect(hero).toMatch(/includes\.map\(/);
    expect(hero).toMatch(/openBooking\(star\?\.id\)/);
  });

  it('fallback sin API: chequeo completo $1,200 (120000 centavos), 40 min, 7 inclusiones', () => {
    expect(data).toContain("heroTitle: 'Chequeo ginecológico completo por $1,200'");
    expect(data).toMatch(/featuredService: \{[\s\S]*?name: 'Chequeo ginecológico completo', priceCents: 120000/);
    expect(data).toMatch(/durationMinutes: 40, priceCents: 120000/);
    for (const inc of [
      'consulta', 'Papanicolaou', 'ultrasonido pélvico', 'ultrasonido endovaginal',
      'revisión de mamas', 'detección de cáncer cérvico uterino', 'detección de cáncer ovárico',
    ]) {
      expect(data, `Inclusión del chequeo ausente en fallback: ${inc}`).toContain(inc);
    }
  });

  it('todo monto/precio literal en src/public es $1,200 / 120000 y se dice precio permanente', () => {
    for (const f of files) {
      // Un '$1'/'$2'… que es SOLO el argumento de reemplazo de un
      // .replace(regex, '$1') es una backreference, no un precio: se
      // excluye únicamente en esa posición exacta (comilla que abre tras
      // la coma del replace y comilla + ')' que cierra). Un '$1' en prosa
      // visible ('Cuesta $1', '$1 MXN') o en cualquier otro string sigue
      // contando como monto distinto y hace fallar el caso.
      const montos = [...f.text.matchAll(/\$[\d,]+(?:\.\d{2})?/g)]
        .filter((m) => {
          if (m[0] === '$1,200') return false;
          // $1,000 solo como consulta sola distinguida (Pandito 2026-12-15).
          if (m[0] === '$1,000') {
            const ls = f.text.lastIndexOf('\n', m.index ?? 0) + 1;
            const le = f.text.indexOf('\n', m.index ?? 0);
            if (/consulta sola/i.test(f.text.slice(ls, le === -1 ? undefined : le))) return false;
          }
          const idx = m.index ?? 0;
          const lineStart = f.text.lastIndexOf('\n', idx) + 1;
          const lineEnd = f.text.indexOf('\n', idx);
          const before = f.text.slice(lineStart, idx);
          const after = f.text.slice(idx + m[0].length, lineEnd === -1 ? undefined : lineEnd);
          const quote = before.match(/\.replace\(.*,\s*(['"`])$/)?.[1];
          const isBackreference = /^\$\d+$/.test(m[0]) && quote !== undefined
            && after.startsWith(`${quote})`);
          return !isBackreference;
        })
        .map((m) => m[0]);
      expect(montos, `${f.rel}: montos distintos de $1,200: ${montos.join(', ')}`).toEqual([]);
      for (const m of f.text.matchAll(/priceCents:\s*([\d_]+)/g)) {
        expect(m[1].replace(/_/g, ''), `${f.rel}: priceCents literal debe ser 120000`).toBe('120000');
      }
    }
    expect(publicApp).toMatch(/precio permanente/);
    expect(bookingFlow).toMatch(/MXN · precio permanente/);
    expect(data).toMatch(/\$1,200 MXN[^\n]*permanente|permanente[^\n]*\$1,200/i);
  });
});

describe('QA pública: ?reservar=1 cableado', () => {
  it('parsea ?reservar=1 (y variantes) con serviceId/servicio opcional', () => {
    expect(publicApp).toMatch(/new URLSearchParams\(location\.search\)/);
    expect(publicApp).toMatch(/q\.get\('reservar'\)/);
    expect(publicApp).toMatch(/\['1', 'true', 'si', 'sí', 'yes'\]\.includes\(r\)/);
    expect(publicApp).toMatch(/q\.get\('serviceId'\) \?\? q\.get\('servicio'\)/);
  });

  it('el deep link abre la reserva una sola vez, validando el servicio', () => {
    expect(publicApp).toMatch(/deepLinkOpened = useRef\(false\)/);
    expect(publicApp).toMatch(/if \(!site \|\| !deepLink \|\| deepLinkOpened\.current\) return;/);
    // serviceId válido o, en su defecto, el estrella / primero.
    expect(publicApp).toMatch(/site\.services\.some\(sv => sv\.id === deepLink\.serviceId\)/);
    expect(publicApp).toMatch(/site\.featured\?\.id \|\| site\.services\[0\]\?\.id/);
    expect(publicApp).toMatch(/setBooking\(\{ open: true, serviceId: valid, direct: true \}\)/);
  });

  it('trato de usted en toda la pública: ningún texto visible en tú (decisión Pandito 2026-12-19)', () => {
    // La página de reserva y la de gestión hablan como Inés: de usted.
    // Se revisan las frases en tú que existían; la primera persona de la
    // paciente («mi cita», «Anotarme») y los comentarios internos no cuentan.
    const enTu = [
      'Tus datos', 'Antes de tu cita', 'tu cita', 'tus datos', 'tu servicio',
      'Escribe tu nombre', 'Escribe un correo', 'Escribe un teléfono',
      'Elige cómo es tu atención', 'Agenda tu cita', 'Agenda tu chequeo',
      '¿Qué servicio necesitas?', 'Elige fecha y hora', 'Elige tu horario',
      'Deja tus datos', 'Recibe tu código', 'Qué incluye tu chequeo',
      'Resolvemos tus dudas', 'Puedes explorar', 'Puedes iniciar',
      'Puedes llamar', 'Puedes pedir', 'Si escribes por Messenger',
      'Si necesitas', '¿Necesitas cambiar', 'Elige tu nuevo horario',
      'Tu cita fue cancelada', 'Tu cita quedó', 'No haberte hecho lavado',
      'déjanos tus datos', 'Déjanos tus datos', 'contáctanos', 'Contáctanos',
      'gestionar tu cita', 'registrar tu cita', 'día de tu cita',
      'primero escribiste', 'primero escribes', 'te llegan', 'te pide',
      'Elige un servicio', 'Elige consultorio', 'Elige un horario',
      'Elige la fecha', 'Elige la hora', 'Prueba con otra fecha',
      'Vuelve pronto', 'no lo compartas', 'Cargando tu cita',
    ];
    for (const [nombre, fuente] of [['BookingFlow.tsx', bookingFlow], ['ManageView.tsx', manageView], ['PublicApp.tsx', publicApp]] as const) {
      for (const frase of enTu) {
        expect(fuente.includes(frase), `${nombre} volvió a tú: «${frase}»`).toBe(false);
      }
    }
    expect(bookingFlow).toContain('Sus datos');
    expect(bookingFlow).toContain('Antes de su cita, recuerde');
    expect(manageView).toContain('Su cita');
  });

  it('entra directo a fecha y hora (paso 2) y al cerrar limpia la query', () => {
    expect(publicApp).toMatch(/initialStep=\{booking\.direct && booking\.serviceId \? 2 : 0\}/);
    expect(bookingFlow).toMatch(/const STEPS = \['Servicio', 'Consultorio', 'Fecha y hora', 'Sus datos', 'Confirmar'\]/);
    expect(bookingFlow).toMatch(
      /useState\(validInitial && site\.clinics\.length && site\.doctors\.length \? initialStep : 0\)/,
    );
    // Cerrar borra ?reservar/serviceId para que recargar no reabra el modal.
    expect(publicApp).toMatch(/q\.delete\('reservar'\); q\.delete\('serviceId'\); q\.delete\('servicio'\);/);
    expect(publicApp).toMatch(/history\.replaceState\(/);
  });

  it('ManageView enlaza a /?reservar=1 para agendar (error, cancelada, pasada)', () => {
    // Directo o vía bookingHref (que además conserva el tenant de la cita).
    const direct = manageView.match(/location\.href = '\/\?reservar=1'/g) ?? [];
    const viaHref = /const bookingHref = `\/\?reservar=1/.test(manageView)
      ? manageView.match(/location\.href = bookingHref/g) ?? []
      : [];
    expect(direct.length + viaHref.length,
      'ManageView debe ofrecer agendar vía /?reservar=1').toBeGreaterThanOrEqual(3);
  });
});

describe('QA pública: sin vigencia / escasez / datos descartados; WhatsApp solo contacto visible', () => {
  it('sin afirmaciones de vigencia, escasez ni cuenta regresiva en src/public', () => {
    const hits = scan([
      { label: 'vigencia', re: /\bvigencia\b/i },
      { label: 'escasez', re: /\bescasez\b/i },
      { label: 'cuenta regresiva', re: /cuenta regresiva|countdown/i },
      { label: 'tiempo limitado', re: /tiempo limitado|oferta limitada|promoci[óo]n limitada/i },
      { label: 'últimos lugares', re: /[úu]ltimos?\s+(lugares|cupos)/i },
      { label: 'lugares limitados', re: /(cupos|lugares)\s+limitados/i },
      { label: 'fecha de término', re: /fecha de t[ée]rmino/i },
      { label: 'descuento', re: /\bdescuentos?\b/i },
      { label: 'solo hoy', re: /solo hoy|solamente hoy/i, hard: true },
      { label: 'hasta agotar', re: /hasta agotar/i, hard: true },
      { label: 'quedan pocos', re: /quedan pocos|no te quedes sin/i, hard: true },
      { label: 'vigencia con fecha', re: /vigencia\s+(hasta|del|de la promoci[óo]n)|v[áa]lid[oa]\s+hasta/i, hard: true },
    ]);
    expect(
      hits,
      `Precio permanente: sin vigencia/escasez (solo negaciones y sanitizadores):\n${fmt(hits)}`,
    ).toEqual([]);
  });

  it('WhatsApp solo contacto visible autorizado; automatización solo Messenger + correo', () => {
    // Nada de API/canal/automatización WhatsApp en la pública.
    const hits = scan([
      { label: 'api whatsapp', re: /api\.whatsapp|WHATSAPP_/i, hard: true },
      { label: 'canal whatsapp', re: /notifyChannel[^\n]*whatsapp|channel:\s*['"]whatsapp['"]/i, hard: true },
    ]);
    expect(hits, `WhatsApp es solo enlace visible, sin automatización:\n${fmt(hits)}`).toEqual([]);
    // Todo wa.me / tel: literal es el número autorizado de la Dra. Blanca;
    // el resto debe venir dinámico de settings (site.whatsappUrl/phoneUrl).
    for (const f of files) {
      for (const m of f.text.matchAll(/wa\.me\/(\d+)/g)) {
        expect(m[1], `${f.rel}: wa.me literal debe ser el autorizado`).toBe('19565091964');
      }
      for (const m of f.text.matchAll(/tel:\+?(\d{7,})/g)) {
        expect(m[1], `${f.rel}: tel: literal debe ser el autorizado`).toBe('19565091964');
      }
    }
    // El canal de mensajes cableado sigue siendo Messenger, a la página
    // correcta Ginecologia Integral Gto (1121622451045438).
    expect(data).toContain("CONFIRMED_MESSENGER_URL = 'https://m.me/1121622451045438'");
    expect(data).toContain("messengerUrl: 'https://m.me/1121622451045438'");
    expect(publicApp).toMatch(/Preguntar por Messenger/);
    // Y en el API, notifyChannel jamás acepta 'whatsapp'.
    const publicRoute = readFileSync(join(ROOT, 'worker', 'routes', 'public.ts'), 'utf8');
    expect(publicRoute).toMatch(
      /notifyChannelSchema = z\.enum\(\['email', 'messenger', 'both'\]/,
    );
  });

  it('sin datos descartados: nada provisional, 60 min, fin de semana ni placeholders viejos', () => {
    const hits = scan([
      { label: 'kb-vigencia', re: /kb-vigencia/i, hard: true },
      { label: 'vigencia por confirmar', re: /vigencia[^\n]*por confirmar|por confirmar[^\n]*vigencia/i, hard: true },
      { label: 'duración provisional', re: /durationMinutesProvisional|duraci[óo]n[^\n]*provisional|provisional[^\n]*duraci[óo]n/i, hard: true },
      { label: 'chequeo 60 min', re: /chequeo[^\n]*\b60\s*min|\b60\s*min[^\n]*chequeo/i, hard: true },
      // "horario provisional" sigue prohibido; "horarios/disponibilidad de
      // ejemplo" solo se permite en el aviso honesto de demo verificado
      // abajo (BookingFlow + FAQ de respaldo, una línea cada uno).
      { label: 'horario provisional', re: /horarios?[^\n]*provisional|las horas mostradas son de ejemplo/i, hard: true },
      { label: 'consulta fin de semana', re: /de lunes a s[áa]bado|lunes a domingo|consulta[^\n]*\b(s[áa]bado|domingo)\b/i, hard: true },
      { label: 'placeholder doctora', re: /nombre de la doctora|lorem ipsum/i, hard: true },
      { label: 'confirmado en falso', re: /(hoursConfirmed|durationConfirmed):\s*false/, hard: true },
    ]);
    expect(
      hits,
      `Datos descartados el 2026-12-07 no deben reaparecer en src/public:\n${fmt(hits)}`,
    ).toEqual([]);
    // Excepción acotada y obligatoria, en exactamente dos superficies:
    // mientras el espejo de Google Calendar no esté conectado, BookingFlow
    // y la FAQ de respaldo (data.ts, «¿Cómo agendo mi cita?») deben avisar
    // con honestidad que la disponibilidad mostrada es de ejemplo/demo y
    // que el horario queda sujeto a confirmación. Son las ÚNICAS menciones
    // de "horarios/disponibilidad de ejemplo" permitidas en src/public, una
    // por archivo y con la redacción exacta de abajo; cualquier otra
    // reaparición (o borrar/suavizar un aviso) hace fallar este caso.
    const ejemplo = scan([
      { label: 'horarios de ejemplo', re: /horarios?[^\n]*de ejemplo/i, hard: true },
    ]);
    expect(
      ejemplo.map((h) => h.where.replace(/:\d+$/, '')).sort(),
      `Solo el aviso demo de BookingFlow y la FAQ de data.ts pueden decir "de ejemplo":\n${fmt(ejemplo)}`,
    ).toEqual(['src/public/BookingFlow.tsx', 'src/public/data.ts']);
    expect(bookingFlow).toContain('Plataforma en demostración.');
    expect(bookingFlow).toContain(
      'Estos horarios son de ejemplo: todavía no reflejan las citas ya agendadas en el calendario del consultorio.',
    );
    expect(bookingFlow).toContain(
      'La disponibilidad real se confirmará al conectar ese calendario; mientras tanto, el horario que elija quedará sujeto a confirmación.',
    );
    // FAQ: la misma honestidad, no una disponibilidad real disfrazada:
    // demo + ejemplo hasta conectar el espejo + sujeto a confirmación.
    expect(data).toContain(
      'En esta demo la disponibilidad es de ejemplo hasta conectar el espejo de Google Calendar, así que el horario queda sujeto a confirmación del consultorio.',
    );
  });

  it('contacto público solo desde settings.site: no resucita tel/correo demo de clinics', () => {
    // Contacto desde settings.site por campo (tombstone incluido), no
    // clinics; el comportamiento se verifica en el describe de tombstone.
    expect(data).toMatch(/candidateFrom\(siteRecord, \['phone'\]\)/);
    expect(data).toMatch(/candidateFrom\(siteRecord, \['email'\]\)/);
    expect(data).toMatch(/phone: contactPhone,/);
    expect(data).toMatch(/email: contactEmail,/);
    expect(data).not.toMatch(/phone:\s*str\([^)]*c0|email:\s*str\([^)]*c0|address:\s*str\([^)]*c0/);
    // El fallback no inventa teléfono: si lo trae, es el autorizado
    // 956 509 1964 (WhatsApp Dra. Blanca, 2026-12-07) y ya no puede
    // decir "teléfono por confirmar". Correo: solo el confirmado.
    const fallback = data.slice(data.indexOf('export const FALLBACK_SITE'), data.indexOf('export const DAY_NAMES'));
    const fallbackPhone = fallback.match(/\bphone:\s*'([^']*)'/);
    if (fallbackPhone && fallbackPhone[1]) {
      expect(fallbackPhone[1].replace(/\D/g, '')).toMatch(/^(52)?9565091964$/);
    }
    if (fallbackPhone?.[1] || fallback.includes('CONFIRMED_PHONE')) {
      expect(fallback).not.toMatch(/tel[ée]fono[^'\n.]*por confirmar/i);
    }
    const confirmed = data.match(/CONFIRMED_PHONE = '([^']+)'/);
    if (confirmed) expect(confirmed[1]).toBe('956 509 1964');
    expect(fallback).toMatch(/por confirmar/); // cédula/pago siguen pendientes
    for (const f of files) {
      expect(f.text, `${f.rel}: correo descartado no debe aparecer`).not.toMatch(/FOTOGRAFOOSCARMORALES/i);
      for (const m of f.text.matchAll(/email:\s*'([^']+)'/g)) {
        expect(m[1], `${f.rel}: correo público debe ser el confirmado`).toBe('ginecologiaintegralgto@gmail.com');
      }
      for (const m of f.text.matchAll(/\b(?:phone|whatsapp):\s*'([+\d][\d\s().-]*)'/g)) {
        expect(
          m[1].replace(/\D/g, ''),
          `${f.rel}: teléfono literal debe ser el autorizado`,
        ).toMatch(/^(52)?9565091964$/);
      }
    }
  });
});

describe('QA pública: horarios, 6 lugares derivados o texto', () => {
  it('fallback lun–vie 16:40–20:40 a 40 min deriva exactamente 6 inicios', () => {
    const m = data.match(
      /businessHours: \[1, 2, 3, 4, 5\]\.map\(dayOfWeek => \(\{ dayOfWeek, openTime: '(\d{2}:\d{2})', closeTime: '(\d{2}:\d{2})' \}\)\)/,
    );
    expect(m, 'businessHours fallback debe ser días 1–5 con openTime/closeTime').not.toBeNull();
    expect([m![1], m![2]]).toEqual(['16:40', '20:40']);
    expect(data).toMatch(/hoursConfirmed: true/);
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const starts: string[] = [];
    for (let t = mins(m![1]); t + 40 <= mins(m![2]); t += 40) {
      starts.push(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
    }
    expect(starts).toEqual(['16:40', '17:20', '18:00', '18:40', '19:20', '20:00']);
    expect(starts).toHaveLength(6);
    expect(starts[0]).toBe('16:40');
    expect(starts[starts.length - 1], 'última cita 20:00').toBe('20:00');
  });

  it('PublicApp deriva daySlots del horario real y renderiza daySlots.length lugares', () => {
    expect(publicApp).toMatch(/site\.hours\.find\(h => h\.day === 1 && h\.ranges\.length\)/);
    expect(publicApp).toMatch(
      /for \(let t = toMin\(weekday\.ranges\[0\]\.open\); t \+ star\.duration <= toMin\(weekday\.ranges\[0\]\.close\); t \+= star\.duration\)/,
    );
    expect(publicApp).toMatch(/daySlots\.push\(fmtHour\(/);
    expect(publicApp).toMatch(
      /`Lunes a viernes · primera cita \$\{daySlots\[0\]\} · última \$\{daySlots\[daySlots\.length - 1\]\}`/,
    );
    const renders = publicApp.match(/\{daySlots\.length\} lugares al día/g) ?? [];
    expect(renders.length, 'Hero/tarjeta/horarios muestran los lugares derivados').toBeGreaterThanOrEqual(2);
    // Sin "6 lugares" hardcodeado en el JSX (el comentario explicativo no cuenta).
    const sinComentarios = publicApp.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(sinComentarios).not.toMatch(/\b6 lugares\b/);
  });

  it('texto FAQ/disclaimer coincide: lun–vie, 6 lugares, 40 min, 4:40 p.m.–8:00 p.m.', () => {
    expect(data).toMatch(
      /Lunes a viernes, con 6 lugares al día de 40 minutos: primera cita 4:40 p\.m\. y última 8:00 p\.m\./,
    );
    expect(data).toMatch(
      /Consulta lunes a viernes, primera cita 4:40 p\.m\. y última 8:00 p\.m\.; chequeo de 40 minutos/,
    );
  });
});

describe('QA pública: botones y enlaces vivos', () => {
  it('sin href="#"/href=""/javascript:void ni onClick vacío; anclas NAV con destino real', () => {
    const hits = scan([
      { label: 'href muerto', re: /href\s*=\s*(?:\{\s*)?["'`](#|)["'`]/, hard: true },
      { label: 'href {#}', re: /href\s*=\s*\{\s*["'`]#["'`]\s*\}/, hard: true },
      { label: 'javascript:void', re: /javascript:void/i, hard: true },
      { label: 'onClick vacío', re: /onClick\s*=\s*\{\s*\(\s*\)\s*=>\s*\{\s*\}\s*\}/, hard: true },
    ]);
    expect(hits, `Botones/enlaces muertos en src/public:\n${fmt(hits)}`).toEqual([]);
    // Cada ancla del menú apunta a una sección que existe en la página.
    const nav = [...publicApp.matchAll(/\['#([a-z]+)',/g)].map((m) => m[1]);
    expect(nav).toEqual(['inicio', 'doctora', 'especialidades', 'servicios', 'ubicacion', 'faq', 'contacto']);
    for (const id of nav) {
      expect(publicApp, `Falta la sección destino #${id}`).toContain(`id="${id}"`);
    }
    const anclas = [...publicApp.matchAll(/href="#([a-z]+)"/g)].map((m) => m[1]);
    for (const id of anclas) {
      // Destino real en la página: sección del menú o el skip-link de
      // accesibilidad (#contenido -> <main id="contenido">).
      expect(
        nav.includes(id) || publicApp.includes(`id="${id}"`),
        `href="#${id}" sin destino real en la página`,
      ).toBe(true);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Contrato API: GET /site y GET /manage (flags + contacto + Turnstile) */
/* ------------------------------------------------------------------ */

interface CapturedQuery { sql: string; binds: unknown[] }

class FakeStatement {
  binds: unknown[] = [];
  constructor(private db: FakeDb, private sql: string) {}
  bind(...binds: unknown[]): this { this.binds = binds; return this; }
  async first<T>(): Promise<T | null> {
    this.db.queries.push({ sql: this.sql, binds: this.binds });
    return (this.db.firstHandler?.(this.sql, this.binds) ?? null) as T | null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    this.db.queries.push({ sql: this.sql, binds: this.binds });
    return { results: (this.db.allHandler?.(this.sql, this.binds) ?? []) as T[] };
  }
  async run(): Promise<{ meta: { changes: number } }> { return { meta: { changes: 1 } }; }
}

class FakeDb {
  queries: CapturedQuery[] = [];
  batches: CapturedQuery[][] = [];
  firstHandler: ((sql: string, binds: unknown[]) => unknown) | null = null;
  allHandler: ((sql: string, binds: unknown[]) => unknown[]) | null = null;
  prepare(sql: string): FakeStatement { return new FakeStatement(this, sql); }
  async batch(statements: FakeStatement[]): Promise<unknown[]> {
    this.batches.push(
      statements.map((s) => ({
        sql: (s as unknown as { sql: string }).sql,
        binds: s.binds,
      })),
    );
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
  asD1(): D1Database { return this as unknown as D1Database; }
}

const TENANT = {
  id: 'tenant-1', slug: 'demo', name: 'Ginecología Integral Gto',
  status: 'active', timezone: 'America/Mexico_City', is_demo: 1,
};

// Despliegue de estos casos: demo explícito (tenant demo del seed).
// Turnstile fail-closed: en demo sin llaves no se exige token; fuera
// de demo es obligatorio y sin ambas llaves la escritura es 503. Los
// casos de producción pisan APP_ENV/DEMO_MODE vía vars, explícito.
const DEMO_ENV = { APP_ENV: 'demo', DEMO_MODE: 'true' };

async function apiGet(
  db: FakeDb, path: string, vars: Record<string, string> = {},
): Promise<{ status: number; body: Record<string, any>; text: string }> {
  const env = { DB: db.asD1(), ...DEMO_ENV, ...vars } as never;
  const res = await publicRouter.request(`http://ejemplo.test${path}`, {}, env);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), text };
}

function wireSite(
  db: FakeDb,
  opts: {
    siteSettings: Record<string, unknown> | null;
    connections?: { status: string; has_tokens: number }[];
    integrationStatus?: string | null;
    clinics?: Record<string, unknown>[];
    tenantMissing?: boolean;
    tenant?: typeof TENANT;
  },
): void {
  db.firstHandler = (sql) => {
    if (sql.includes('FROM tenants')) return opts.tenantMissing ? null : (opts.tenant ?? TENANT);
    if (sql.includes('FROM integrations')) {
      return opts.integrationStatus ? { status: opts.integrationStatus } : null;
    }
    return null;
  };
  db.allHandler = (sql) => {
    if (sql.includes('FROM google_calendar_connections')) return opts.connections ?? [];
    if (sql.includes('FROM settings')) {
      return opts.siteSettings
        ? [{ key: 'site', value: JSON.stringify(opts.siteSettings) }]
        : [];
    }
    if (sql.includes('FROM clinics')) return opts.clinics ?? [];
    return [];
  };
}

function wireManage(
  db: FakeDb,
  opts: {
    siteSettings: Record<string, unknown>;
    connections?: { status: string; has_tokens: number }[];
    clinicPhone?: string | null;
    tenantSlug?: string;
    tenantIsDemo?: number;
  },
): void {
  db.firstHandler = (sql) => {
    // GET /manage/:token lleva rate limit D1 de lectura (ops): deja pasar.
    if (sql.includes('rate_limits')) {
      return { count: 1, window_start: new Date().toISOString() };
    }
    if (sql.includes('manage_token_hash')) {
      return {
        id: 'appt-1', tenant_id: 'tenant-1', clinic_id: 'clinic-1',
        doctor_id: 'doctor-1', service_id: 'service-1', patient_id: 'patient-1',
        code: 'PM-ABC123', starts_at: '2099-01-04T23:20:00.000Z',
        ends_at: '2099-01-05T00:00:00.000Z', status: 'reserved',
        notify_channel: 'messenger', google_event_id: null,
        price_cents: 120000, currency: 'MXN',
        created_at: '2099-01-01T00:00:00.000Z', updated_at: '2099-01-01T00:00:00.000Z',
        manage_token_hash: 'HASH-SECRETO-NO-SALE', notes: 'NOTA-NO-SALE',
      };
    }
    if (sql.includes('FROM services')) {
      return { id: 'service-1', name: 'Chequeo', duration_minutes: 40, price_cents: 120000, currency: 'MXN' };
    }
    if (sql.includes('FROM clinics')) {
      return { id: 'clinic-1', name: 'Consultorio', address: 'Calle 1', phone: opts.clinicPhone ?? null };
    }
    if (sql.includes('FROM doctors')) {
      return { id: 'doctor-1', full_name: 'Dra. Ejemplo', specialty: 'Ginecología' };
    }
    if (sql.includes('FROM patients')) return { full_name: 'Ana López' };
    if (sql.includes('FROM tenants')) {
      return {
        id: 'tenant-1', slug: opts.tenantSlug ?? 'demo', name: TENANT.name,
        timezone: TENANT.timezone, is_demo: opts.tenantIsDemo ?? 1,
      };
    }
    if (sql.includes('FROM settings')) {
      return { value: JSON.stringify(opts.siteSettings) };
    }
    if (sql.includes('FROM integrations')) return null;
    return null;
  };
  db.allHandler = (sql) => {
    if (sql.includes('FROM google_calendar_connections')) return opts.connections ?? [];
    if (sql.includes('FROM business_hours')) {
      return [{ id: 'bh-1', clinic_id: 'clinic-1', doctor_id: null, day_of_week: 1, open_time: '16:40', close_time: '20:40' }];
    }
    return [];
  };
}

/** Queries de Google/settings: tenant-scoped y sin valores de tokens. */
function expectTenantScopedNoTokens(db: FakeDb, tenantId = 'tenant-1'): void {
  const scoped = db.queries.filter(
    (q) => q.sql.includes('google_calendar_connections')
      || q.sql.includes('FROM integrations')
      || q.sql.includes('FROM settings'),
  );
  expect(scoped.length).toBeGreaterThan(0);
  for (const q of scoped) {
    expect(q.sql).toContain('tenant_id = ?');
    expect(q.binds).toEqual([tenantId]);
    expect(q.sql).not.toContain('config_json');
    expect(q.sql).not.toMatch(/SELECT[^;]*encrypted_tokens\s*(,|FROM)/);
  }
}

describe('contrato API pública: GET /site flags, contacto y Turnstile', () => {
  it('desconectado: hero sabe demo antes de reservar; contacto autorizado visible; Turnstile sin secret', async () => {
    const db = new FakeDb();
    wireSite(db, {
      connections: [],
      integrationStatus: 'disconnected',
      siteSettings: {
        clinicName: 'Ginecología Integral Gto',
        phone: '956 509 1964',
        whatsappUrl: 'https://wa.me/19565091964',
        email: 'ginecologiaintegralgto@gmail.com',
      },
    });
    const { status, body, text } = await apiGet(db, '/site?tenant=demo', {
      TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo',
      TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE',
    });
    expect(status).toBe(200);
    expect(body.availabilityDemo).toBe(true);
    expect(body.googleMirrorConnected).toBe(false);
    expect(body.phone).toBe('956 509 1964');
    expect(body.phoneUrl).toBe('tel:+19565091964');
    expect(body.whatsappUrl).toBe('https://wa.me/19565091964');
    expect(body.whatsapp).toBe('956 509 1964');
    expect(body.settings.site.phone).toBe('956 509 1964');
    expect(body.settings.site.phoneUrl).toBe('tel:+19565091964');
    expect(body.settings.site.whatsappUrl).toBe('https://wa.me/19565091964');
    expect(body.settings.site.whatsapp).toBe('956 509 1964');
    expect(body.turnstileSiteKey).toBe('site-key-publica-ejemplo');
    expect(body.turnstileRequired).toBe(true);
    expect(text).not.toContain('SECRET-NO-SALE');
    expectTenantScopedNoTokens(db);
  });

  it('conectado: demo false/mirror true; sin contacto en settings no se inventa; en demo sin llaves Turnstile no se exige', async () => {
    const db = new FakeDb();
    wireSite(db, {
      connections: [{ status: 'connected', has_tokens: 1 }],
      siteSettings: { clinicName: 'Ginecología Integral Gto', phone: '', email: 'ginecologiaintegralgto@gmail.com' },
    });
    const { status, body } = await apiGet(db, '/site?tenant=demo');
    expect(status).toBe(200);
    expect(body.availabilityDemo).toBe(false);
    expect(body.googleMirrorConnected).toBe(true);
    for (const k of ['phone', 'phoneUrl', 'whatsapp', 'whatsappUrl']) {
      expect(k in body, `sin settings no debe venir ${k}`).toBe(false);
      expect(k in body.settings.site, `settings.site sin ${k} inventado`).toBe(false);
    }
    expect(body.turnstileRequired).toBe(false);
    expect('turnstileSiteKey' in body).toBe(false);
    expectTenantScopedNoTokens(db);
  });

  it('phone a secas NO implica WhatsApp; whatsappUrl/phone inválidos se descartan', async () => {
    const db = new FakeDb();
    wireSite(db, {
      connections: [{ status: 'connected', has_tokens: 0 }], // sin tokens: no finge conectado
      siteSettings: { phone: '956 509 1964' },
    });
    const solo = await apiGet(db, '/site?tenant=demo');
    expect(solo.body.availabilityDemo).toBe(true);
    expect(solo.body.googleMirrorConnected).toBe(false);
    expect(solo.body.phoneUrl).toBe('tel:+19565091964');
    expect('whatsappUrl' in solo.body).toBe(false);
    expect('whatsapp' in solo.body).toBe(false);

    const db2 = new FakeDb();
    wireSite(db2, {
      siteSettings: {
        phone: 'TELEFONO-NO-SALE',
        whatsappUrl: 'https://ejemplo.test/19565091964',
      },
    });
    const invalido = await apiGet(db2, '/site?tenant=demo');
    for (const k of ['phone', 'phoneUrl', 'whatsapp', 'whatsappUrl']) {
      expect(k in invalido.body).toBe(false);
      expect(k in invalido.body.settings.site).toBe(false);
    }
    expect(invalido.text).not.toContain('TELEFONO-NO-SALE');
  });
});

describe('contrato API pública: GET /manage flags y contacto seguros', () => {
  it('conectado + contacto en settings: flags y phone/whatsapp en raíz y site, sin hash/notas', async () => {
    const db = new FakeDb();
    wireManage(db, {
      connections: [{ status: 'connected', has_tokens: 1 }],
      siteSettings: {
        address: 'Plaza de la Paz número 20', city: 'Guanajuato, Gto.',
        email: 'ginecologiaintegralgto@gmail.com',
        phone: '956 509 1964', whatsappUrl: 'https://wa.me/19565091964',
        internalNote: 'NOTA-SITE-NO-SALE',
      },
    });
    const { status, body, text } = await apiGet(db, `/manage/${'t'.repeat(32)}`);
    expect(status).toBe(200);
    expect(body.availabilityDemo).toBe(false);
    expect(body.googleMirrorConnected).toBe(true);
    expect(body.phone).toBe('956 509 1964');
    expect(body.phoneUrl).toBe('tel:+19565091964');
    expect(body.whatsappUrl).toBe('https://wa.me/19565091964');
    expect(body.whatsapp).toBe('956 509 1964');
    expect(body.site).toEqual({
      address: 'Plaza de la Paz número 20', city: 'Guanajuato, Gto.',
      email: 'ginecologiaintegralgto@gmail.com',
      phone: '956 509 1964', phoneUrl: 'tel:+19565091964',
      whatsapp: '956 509 1964', whatsappUrl: 'https://wa.me/19565091964',
    });
    expect(text).not.toContain('HASH-SECRETO-NO-SALE');
    expect(text).not.toContain('NOTA-NO-SALE');
    expect(text).not.toContain('NOTA-SITE-NO-SALE');
    expect(text).not.toContain('manage_token_hash');
    expectTenantScopedNoTokens(db);
  });

  it('desconectado y sin contacto válido: demo true y site solo address/city/email', async () => {
    const db = new FakeDb();
    wireManage(db, {
      connections: [],
      siteSettings: {
        address: 'Plaza Ejemplo 20', city: 'Ciudad Ejemplo',
        email: 'contacto@ejemplo.test', phone: 'TELEFONO-NO-SALE-EN-SITE',
      },
    });
    const { status, body, text } = await apiGet(db, `/manage/${'t'.repeat(32)}`);
    expect(status).toBe(200);
    expect(body.availabilityDemo).toBe(true);
    expect(body.googleMirrorConnected).toBe(false);
    for (const k of ['phone', 'phoneUrl', 'whatsapp', 'whatsappUrl']) {
      expect(k in body).toBe(false);
    }
    expect(body.site).toEqual({
      address: 'Plaza Ejemplo 20', city: 'Ciudad Ejemplo', email: 'contacto@ejemplo.test',
    });
    expect(text).not.toContain('TELEFONO-NO-SALE-EN-SITE');
    expectTenantScopedNoTokens(db);
  });
});

/* ------------------------------------------------------------------ */
/* Cierre: contacto de clínica validado, tenant isolation total en     */
/* /site, errores honestos en español y Turnstile en escrituras        */
/* ------------------------------------------------------------------ */

async function apiPost(
  db: FakeDb,
  path: string,
  body: unknown,
  vars: Record<string, string> = {},
  headers: Record<string, string> = {},
  executionCtx?: { waitUntil: (p: Promise<unknown>) => void },
): Promise<{ status: number; body: Record<string, any>; text: string; headers: Headers }> {
  const env = { DB: db.asD1(), ...DEMO_ENV, ...vars } as never;
  const res = await publicRouter.request(
    `http://ejemplo.test${path}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    env,
    executionCtx as never,
  );
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), text, headers: res.headers };
}

/** DB falsa para escrituras: rate limit deja pasar (count=1) o bloquea. */
function wireWrites(db: FakeDb, rateCount = 1): void {
  db.firstHandler = (sql) =>
    sql.includes('rate_limits')
      ? { count: rateCount, window_start: new Date().toISOString() }
      : null;
}

describe('cierre API pública: clínica validada, aislamiento y errores', () => {
  it('/site: clinics[].phone/email validados o null, nunca crudos; toda query tenant-scoped', async () => {
    const db = new FakeDb();
    wireSite(db, {
      connections: [],
      siteSettings: { phone: '956 509 1964', whatsapp: '956 509 1964', email: 'NO-ES-CORREO' },
      clinics: [
        {
          id: 'clinic-1', name: 'Ginecología Integral Gto', slug: 'centro',
          address: 'Plaza de la Paz número 20', city: 'Guanajuato', state: 'Gto.',
          postal_code: null, phone: '956 509 1964',
          email: 'ginecologiaintegralgto@gmail.com', timezone: 'America/Mexico_City',
        },
        {
          id: 'clinic-2', name: 'Otra', slug: 'otra', address: null, city: null,
          state: null, postal_code: null, phone: 'TELEFONO-CLINICA-NO-SALE',
          email: 'correo-invalido', timezone: 'America/Mexico_City',
        },
      ],
    });
    const { status, body, text } = await apiGet(db, '/site?tenant=demo');
    expect(status).toBe(200);
    expect(body.clinics[0].phone).toBe('956 509 1964');
    expect(body.clinics[0].email).toBe('ginecologiaintegralgto@gmail.com');
    expect(body.clinics[1].phone).toBeNull();
    expect(body.clinics[1].email).toBeNull();
    expect(text).not.toContain('TELEFONO-CLINICA-NO-SALE');
    // settings.site.email sin forma de correo no se publica como contacto.
    expect('email' in body.settings.site).toBe(false);
    expect(text).not.toContain('NO-ES-CORREO');
    // Tenant isolation total: fuera del lookup del tenant, TODA query
    // de /site lleva tenant_id = ? con el id del tenant resuelto.
    const scoped = db.queries.filter((q) => !q.sql.includes('FROM tenants'));
    expect(scoped.length).toBeGreaterThanOrEqual(6);
    for (const q of scoped) {
      expect(q.sql, `query sin tenant_id: ${q.sql.slice(0, 80)}`).toContain('tenant_id = ?');
      expect(q.binds).toContain('tenant-1');
    }
  });

  it('/manage: clinic.phone validado o null; site.email inválido sale null', async () => {
    const db = new FakeDb();
    wireManage(db, {
      clinicPhone: 'TELEFONO-CLINICA-NO-SALE',
      siteSettings: { address: 'Plaza Ejemplo 20', city: 'Ciudad Ejemplo', email: 'no-es-correo' },
    });
    const { status, body, text } = await apiGet(db, `/manage/${'t'.repeat(32)}`);
    expect(status).toBe(200);
    expect(body.clinic.phone).toBeNull();
    expect(body.site.email).toBeNull();
    expect(text).not.toContain('TELEFONO-CLINICA-NO-SALE');
    expect(text).not.toContain('no-es-correo');

    const db2 = new FakeDb();
    wireManage(db2, {
      clinicPhone: '956 509 1964',
      siteSettings: { email: 'ginecologiaintegralgto@gmail.com' },
    });
    const ok = await apiGet(db2, `/manage/${'t'.repeat(32)}`);
    expect(ok.body.clinic.phone).toBe('956 509 1964');
    expect(ok.body.site.email).toBe('ginecologiaintegralgto@gmail.com');
  });

  it('/site sin tenant => 400 y tenant inexistente => 404, errores {error,code} en español', async () => {
    const db = new FakeDb();
    wireSite(db, { siteSettings: null });
    const sinTenant = await apiGet(db, '/site');
    expect(sinTenant.status).toBe(400);
    expect(sinTenant.body.code).toBe('validation_error');
    expect(sinTenant.body.error).toMatch(/consultorio|tenant/i);

    const db2 = new FakeDb();
    wireSite(db2, { siteSettings: null, tenantMissing: true });
    const noExiste = await apiGet(db2, '/site?tenant=no-existe');
    expect(noExiste.status).toBe(404);
    expect(noExiste.body).toEqual({ error: 'Consultorio no encontrado.', code: 'tenant_not_found' });
  });

  it("POST /appointments con notifyChannel 'whatsapp' => 400 en español, sin canal WhatsApp", async () => {
    const db = new FakeDb();
    wireWrites(db);
    const { status, body } = await apiPost(db, '/appointments', {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'whatsapp', consent: true,
    });
    expect(status).toBe(400);
    expect(body.code).toBe('validation_error');
    expect(body.error).toBe('Canal de aviso inválido: elige correo o Messenger.');
  });

  it('POST con JSON inválido => 400 en español (no el mensaje crudo de zod)', async () => {
    const db = new FakeDb();
    wireWrites(db);
    const { status, body } = await apiPost(db, '/appointments', 'esto-no-es-json');
    expect(status).toBe(400);
    expect(body.code).toBe('validation_error');
    expect(body.error).toBe('Datos inválidos: envía la reserva en formato JSON.');
  });

  it('Turnstile en producción con ambas llaves: sin token => 403 turnstile_required en reserva y waitlist', async () => {
    const vars = {
      APP_ENV: 'production', DEMO_MODE: 'false',
      TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo',
      TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE',
    };
    const db = new FakeDb();
    wireWrites(db);
    const reserva = await apiPost(db, '/appointments', {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'messenger', consent: true,
    }, vars);
    expect(reserva.status).toBe(403);
    expect(reserva.body.code).toBe('turnstile_required');
    expect(reserva.text).not.toContain('SECRET-NO-SALE');

    const db2 = new FakeDb();
    wireWrites(db2);
    const espera = await apiPost(db2, '/waitlist', {
      tenantSlug: 'demo',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'email', consent: true,
    }, vars);
    expect(espera.status).toBe(403);
    expect(espera.body.code).toBe('turnstile_required');
    expect(espera.text).not.toContain('SECRET-NO-SALE');
  });

  it('Turnstile en producción con ambas llaves y token rechazado por Cloudflare => 403 turnstile_failed, secret no sale', async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({
      json: async () => ({ success: false }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const db = new FakeDb();
      wireWrites(db);
      const { status, body, text } = await apiPost(db, '/appointments', {
        tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
        doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
        patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
        notifyChannel: 'messenger', consent: true, turnstileToken: 'token-ejemplo',
      }, {
        APP_ENV: 'production', DEMO_MODE: 'false',
        TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo',
        TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE',
      });
      expect(status).toBe(403);
      expect(body.code).toBe('turnstile_failed');
      expect(text).not.toContain('SECRET-NO-SALE');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reserva pública: correo obligatorio siempre, también canal Messenger', async () => {
    for (const patient of [
      { fullName: 'Ana López', phone: '4620000000' },
      { fullName: 'Ana López', phone: '4620000000', email: '' },
      { fullName: 'Ana López', phone: '4620000000', email: 'no-es-correo' },
    ]) {
      const db = new FakeDb();
      wireWrites(db);
      const { status, body } = await apiPost(db, '/appointments', {
        tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
        doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
        patient, notifyChannel: 'messenger', consent: true,
      });
      expect(status, JSON.stringify(patient)).toBe(400);
      expect(body.code).toBe('validation_error');
      expect(body.error).toBe(
        'Escribe un correo válido: es obligatorio para registrar tu cita, aunque elijas avisos por Messenger.',
      );
      expect(db.batches).toEqual([]);
    }
    // La UI lo dice igual de claro (etiqueta *, nota y validación).
    expect(bookingFlow).toContain('Es obligatorio para registrar su cita, aunque prefiera avisos por Messenger.');
    expect(bookingFlow).toContain("const emailRequired = !waitlistMode || channel !== 'messenger';");
    expect(bookingFlow).toContain("waitlistMode && channel === 'messenger' ? ' (opcional)' : ' *'");
  });

  it('Turnstile: hostname/action de siteverify deben ser los de esta petición', async () => {
    const vars = {
      APP_ENV: 'production', DEMO_MODE: 'false',
      TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo',
      TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE',
    };
    const reserva = {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'messenger', consent: true, turnstileToken: 'token-ejemplo',
    };
    // success=true pero token de otro hostname o de otra acción: 403.
    for (const siteverify of [
      { success: true, hostname: 'otro-sitio.example', action: 'booking' },
      { success: true, hostname: 'ejemplo.test', action: 'waitlist' },
      { success: true, hostname: 42, action: 'booking' },
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => siteverify })));
      try {
        const db = new FakeDb();
        wireWrites(db);
        const { status, body, text } = await apiPost(db, '/appointments', reserva, vars);
        expect(status, JSON.stringify(siteverify)).toBe(403);
        expect(body.code).toBe('turnstile_failed');
        expect(text).not.toContain('SECRET-NO-SALE');
        expect(db.batches).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
      }
    }
    // Hostname/action correctos (o ausentes): pasa la verificación y el
    // flujo sigue (aquí rebota en tenant inexistente de la DB falsa).
    for (const siteverify of [
      { success: true, hostname: 'ejemplo.test', action: 'booking' },
      { success: true, hostname: 'EJEMPLO.TEST', action: 'booking' },
      { success: true },
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => siteverify })));
      try {
        const db = new FakeDb();
        wireWrites(db);
        const { status, body } = await apiPost(db, '/appointments', reserva, vars);
        expect(status, JSON.stringify(siteverify)).toBe(404);
        expect(body.code).toBe('tenant_not_found');
      } finally {
        vi.unstubAllGlobals();
      }
    }
    // Waitlist espera action 'waitlist': un token de reserva no sirve.
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({ success: true, hostname: 'ejemplo.test', action: 'booking' }),
    })));
    try {
      const db = new FakeDb();
      wireWrites(db);
      const { status, body } = await apiPost(db, '/waitlist', {
        tenantSlug: 'demo',
        patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
        notifyChannel: 'email', consent: true, turnstileToken: 'token-ejemplo',
      }, vars);
      expect(status).toBe(403);
      expect(body.code).toBe('turnstile_failed');
    } finally {
      vi.unstubAllGlobals();
    }
    // El widget acuña el token con la acción de cada flujo.
    expect(bookingFlow).toContain("action={waitlistMode ? 'waitlist' : 'booking'}");
    expect(byName('Turnstile.tsx')).toContain('action,');
  });

  it('Turnstile fail-closed fuera de demo: sin llaves => 503 not_configured y una sola llave => 503 misconfigured, sin reservar', async () => {
    const reserva = {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'messenger', consent: true,
    };
    const espera = {
      tenantSlug: 'demo',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'email', consent: true,
    };
    // Producción sin ninguna llave: 503 en ambas escrituras públicas.
    for (const [path, payload] of [
      ['/appointments', reserva], ['/waitlist', espera],
    ] as const) {
      const db = new FakeDb();
      wireWrites(db);
      const res = await apiPost(db, path, payload, {
        APP_ENV: 'production', DEMO_MODE: 'false',
      });
      expect(res.status, path).toBe(503);
      expect(res.body.code, path).toBe('turnstile_not_configured');
      // Frena antes de resolver tenant/crear: solo pasó el rate limit.
      expect(db.queries.every((q) => q.sql.includes('rate_limits')), path).toBe(true);
      expect(db.batches, path).toEqual([]);
    }
    // Una sola llave (o señales contradictorias) también es 503:
    // sin site key el front no obtiene token y sin secret no se
    // puede verificar; jamás se pasa sin verificación.
    const unaLlave: Record<string, string>[] = [
      { APP_ENV: 'staging', DEMO_MODE: 'false', TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE' },
      { APP_ENV: 'production', DEMO_MODE: 'true', TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo' },
    ];
    for (const vars of unaLlave) {
      const db = new FakeDb();
      wireWrites(db);
      const res = await apiPost(db, '/appointments', reserva, vars);
      expect(res.status, JSON.stringify(vars)).toBe(503);
      expect(res.body.code, JSON.stringify(vars)).toBe('turnstile_misconfigured');
      expect(res.text).not.toContain('SECRET-NO-SALE');
      expect(db.queries.every((q) => q.sql.includes('rate_limits'))).toBe(true);
      expect(db.batches).toEqual([]);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Re-auditoría: availability/waitlist tenant-scoped, idempotencia por */
/* header, rate limit en escrituras y zod anidado en español           */
/* ------------------------------------------------------------------ */

describe('re-auditoría API pública: availability, waitlist, idempotencia, rate limit', () => {
  it('/site de otro tenant sin contacto: no se filtra el contacto demo', async () => {
    const db = new FakeDb();
    wireSite(db, {
      tenant: {
        id: 'tenant-2', slug: 'otra-clinica', name: 'Otra Clínica',
        status: 'active', timezone: 'America/Mexico_City', is_demo: 0,
      },
      connections: [{ status: 'connected', has_tokens: 1 }],
      siteSettings: { clinicName: 'Otra Clínica' },
    });
    const { status, body, text } = await apiGet(db, '/site?tenant=otra-clinica');
    expect(status).toBe(200);
    expect(body.tenant.slug).toBe('otra-clinica');
    expect(body.availabilityDemo).toBe(false);
    expect(body.googleMirrorConnected).toBe(true);
    for (const k of ['phone', 'phoneUrl', 'whatsapp', 'whatsappUrl']) {
      expect(k in body, `otro tenant sin settings no debe traer ${k}`).toBe(false);
    }
    expect(text).not.toContain('956 509 1964');
    expect(text).not.toContain('wa.me');
    expect(text).not.toContain('ginecologiaintegralgto@gmail.com');
    expectTenantScopedNoTokens(db, 'tenant-2');
    for (const q of db.queries.filter((x) => !x.sql.includes('FROM tenants'))) {
      expect(q.sql).toContain('tenant_id = ?');
      expect(q.binds).toContain('tenant-2');
      expect(q.binds).not.toContain('tenant-1');
    }
  });

  it('/availability tenant-scoped con flags honestos; servicio ajeno => 404 en español', async () => {
    const fecha = new Date(Date.now() + 14 * 86_400_000);
    const date = fecha.toISOString().slice(0, 10);
    const wire = (db: FakeDb) => {
      db.firstHandler = (sql, binds) => {
        if (sql.includes('FROM tenants')) return TENANT;
        if (sql.includes('FROM services')) {
          return binds[0] === 'tenant-1' && binds[1] === 'service-1'
            ? {
                id: 'service-1', clinic_id: 'clinic-1', doctor_id: 'doctor-1',
                duration_minutes: 40, buffer_before_minutes: 0, buffer_after_minutes: 0,
              }
            : null;
        }
        return null; // settings booking + integrations: sin config/conexión
      };
      db.allHandler = (sql) => {
        if (sql.includes('FROM google_calendar_connections')) return [];
        if (sql.includes('FROM doctors')) return [{ id: 'doctor-1', slot_minutes: 40 }];
        if (sql.includes('FROM business_hours')) {
          return [{
            clinic_id: 'clinic-1', doctor_id: null, day_of_week: fecha.getUTCDay(),
            open_time: '16:40', close_time: '20:40',
          }];
        }
        return []; // blocked_slots / appointment_slots / external_busy_slots
      };
    };
    const db = new FakeDb();
    wire(db);
    const ok = await apiGet(
      db,
      `/availability?tenant=demo&serviceId=service-1&clinicId=clinic-1&doctorId=doctor-1&date=${date}`,
    );
    expect(ok.status).toBe(200);
    expect(ok.body.availabilityDemo).toBe(true);
    expect(ok.body.googleMirrorConnected).toBe(false);
    expect(ok.body.slots.length).toBeGreaterThan(0);
    expect(ok.body.slots[0]).toMatchObject({ doctorId: 'doctor-1', clinicId: 'clinic-1' });
    // Toda query tras resolver el tenant va tenant-scoped con su id.
    for (const q of db.queries.filter((x) => !x.sql.includes('FROM tenants'))) {
      expect(q.sql, `query sin tenant_id: ${q.sql.slice(0, 80)}`).toContain('tenant_id = ?');
      expect(q.binds).toContain('tenant-1');
    }

    const db2 = new FakeDb();
    wire(db2);
    const ajeno = await apiGet(
      db2,
      `/availability?tenant=demo&serviceId=service-ajeno&clinicId=clinic-1&date=${date}`,
    );
    expect(ajeno.status).toBe(404);
    expect(ajeno.body).toEqual({ error: 'Servicio no encontrado.', code: 'service_not_found' });
    const serviceQuery = db2.queries.find((q) => q.sql.includes('FROM services'));
    expect(serviceQuery?.binds).toEqual(['tenant-1', 'service-ajeno']);
  });

  it("POST /waitlist: canal 'whatsapp' rechazado y servicio ajeno no se anota", async () => {
    const db = new FakeDb();
    wireWrites(db);
    const canal = await apiPost(db, '/waitlist', {
      tenantSlug: 'demo',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'whatsapp', consent: true,
    });
    expect(canal.status).toBe(400);
    expect(canal.body.error).toBe('Canal de aviso inválido: elige correo o Messenger.');

    const db2 = new FakeDb();
    db2.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) return { count: 1, window_start: new Date().toISOString() };
      if (sql.includes('FROM tenants')) return TENANT;
      return null; // requireService tenant-scoped no encuentra el ajeno
    };
    const ajeno = await apiPost(db2, '/waitlist', {
      tenantSlug: 'demo', serviceId: 'service-ajeno',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'email', consent: true,
    });
    expect(ajeno.status).toBe(404);
    expect(ajeno.body.code).toBe('service_not_found');
    const serviceQuery = db2.queries.find((q) => q.sql.includes('FROM services'));
    expect(serviceQuery?.sql).toContain('tenant_id = ?');
    expect(serviceQuery?.binds).toEqual(['tenant-1', 'service-ajeno']);
  });

  it('patient no-objeto => 400 en español en reserva y waitlist (sin "Invalid input")', async () => {
    for (const [path, extra] of [
      ['/appointments', {
        serviceId: 'service-1', clinicId: 'clinic-1', doctorId: 'doctor-1',
        startAt: '2099-01-04T22:40:00.000Z', notifyChannel: 'messenger',
      }],
      ['/waitlist', { notifyChannel: 'email' }],
    ] as const) {
      for (const patient of ['texto', null, ['x']]) {
        const db = new FakeDb();
        wireWrites(db);
        const { status, body, text } = await apiPost(db, path, {
          tenantSlug: 'demo', patient, consent: true, ...extra,
        });
        expect(status, `${path} patient=${JSON.stringify(patient)}`).toBe(400);
        expect(body.code).toBe('validation_error');
        expect(body.error).toBe('Escribe tus datos de paciente.');
        expect(text).not.toContain('Invalid input');
      }
    }
  });

  it('rate limit: las 4 escrituras públicas responden 429 en español con Retry-After', async () => {
    const token = 't'.repeat(32);
    const casos: Array<[string, unknown]> = [
      ['/appointments', {
        tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
        doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
        patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
        notifyChannel: 'messenger', consent: true,
      }],
      ['/waitlist', {
        tenantSlug: 'demo',
        patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
        notifyChannel: 'email', consent: true,
      }],
      [`/manage/${token}/cancel`, {}],
      [`/manage/${token}/reschedule`, { startAt: '2099-01-05T22:40:00.000Z' }],
    ];
    for (const [path, payload] of casos) {
      const db = new FakeDb();
      wireWrites(db, 31); // cubeta de 30/hora ya rebasada
      const { status, body, headers } = await apiPost(db, path, payload);
      expect(status, path).toBe(429);
      expect(body.code).toBe('rate_limited');
      expect(body.error).toMatch(/Demasiados intentos/);
      expect(Number(headers.get('retry-after'))).toBeGreaterThan(0);
    }
  });

  it('Idempotency-Key por header llega al motor: replay 200 sin manageUrl ni clave en claro', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) return { count: 1, window_start: new Date().toISOString() };
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM appointments')) {
        return {
          id: 'appt-replay', clinic_id: 'clinic-1', doctor_id: 'doctor-1',
          service_id: 'service-1', patient_id: 'patient-1', code: 'PM-ABC123',
          starts_at: '2099-01-04T22:40:00.000Z', ends_at: '2099-01-04T23:20:00.000Z',
          status: 'reserved', notify_channel: 'messenger', service_name: 'Chequeo',
        };
      }
      if (sql.includes('FROM patients')) {
        return { full_name: 'Ana López', phone: null, email: 'paciente@ejemplo.test' };
      }
      return null;
    };
    const key = 'clave-ejemplo-1234567890';
    const { status, body, text } = await apiPost(db, '/appointments', {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'messenger', consent: true,
    }, {}, { 'Idempotency-Key': key });
    expect(status).toBe(200);
    expect(body.idempotentReplay).toBe(true);
    expect(body.appointment.code).toBe('PM-ABC123');
    expect(body.manageToken).toBe('');
    expect('manageUrl' in body).toBe(false);
    expect(text).not.toContain(key);
    // Sin pasar la clave al motor no habría replay: la búsqueda va por
    // id derivado + tenant, y la clave en claro no viaja en ningún bind.
    const replayQuery = db.queries.find((q) => q.sql.includes('FROM appointments'));
    expect(replayQuery?.sql).toContain('a.tenant_id = ?');
    expect(replayQuery?.binds[1]).toBe('tenant-1');
    for (const q of db.queries) expect(q.binds).not.toContain(key);
  });

  it('Idempotency-Key header vs body distintos => 400; clave débil => 400 del motor', async () => {
    const payload = {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'messenger', consent: true,
    };
    const db = new FakeDb();
    wireWrites(db);
    const distinto = await apiPost(
      db, '/appointments',
      { ...payload, idempotencyKey: 'clave-body-1234567890' },
      {}, { 'Idempotency-Key': 'clave-header-1234567890' },
    );
    expect(distinto.status).toBe(400);
    expect(distinto.body).toEqual({
      error: 'Clave de idempotencia inconsistente.', code: 'invalid_idempotency_key',
    });
    expect(db.queries.some((q) => q.sql.includes('FROM appointments'))).toBe(false);

    const db2 = new FakeDb();
    db2.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) return { count: 1, window_start: new Date().toISOString() };
      if (sql.includes('FROM tenants')) return TENANT;
      return null;
    };
    const debil = await apiPost(
      db2, '/appointments', payload, {}, { 'Idempotency-Key': 'corta' },
    );
    expect(debil.status).toBe(400);
    expect(debil.body.code).toBe('invalid_idempotency_key');
    expect(debil.body.error).toMatch(/Clave de idempotencia no válida/);
  });
});

describe('QA pública: foto tombstone (quitada no resucita)', () => {
  const rawCon = (site: Record<string, unknown>, tenantSlug = 'demo', doctorPhoto = '/images/otra-doctora.webp') => ({
    tenant: { id: 'tenant-1', slug: tenantSlug, name: 'Ginecología Integral Gto' },
    settings: { site },
    doctors: [{ id: 'doctor-1', fullName: 'Dra. Blanca Carranza', photoUrl: doctorPhoto }],
    services: [], clinics: [], businessHours: [],
  }) as never;

  it("doctorPhotoUrl ''/null explícito manda: sin foto aunque doctors[] traiga una", () => {
    expect(normalizeSite(rawCon({ doctorPhotoUrl: '' })).doctorPhotoUrl).toBe('');
    expect(normalizeSite(rawCon({ doctorPhotoUrl: null })).doctorPhotoUrl).toBe('');
    // Un doctor_photo_url viejo no resucita la foto quitada en camelCase.
    expect(normalizeSite(rawCon({
      doctorPhotoUrl: '', doctor_photo_url: DEMO_DOCTOR_PHOTO.webp,
    })).doctorPhotoUrl).toBe('');
  });

  it('clave ausente usa doctors[]; sin settings en demo, el activo confirmado', () => {
    expect(normalizeSite(rawCon({ clinicName: 'Ginecología Integral Gto' })).doctorPhotoUrl)
      .toBe('/images/otra-doctora.webp');
    const sinSettings = {
      tenant: { id: 'tenant-demo', slug: 'demo', name: 'Ginecología Integral Gto' },
      settings: { site: null }, doctors: [], services: [], clinics: [], businessHours: [],
    } as never;
    expect(normalizeSite(sinSettings).doctorPhotoUrl).toBe(DEMO_DOCTOR_PHOTO.webp);
  });

  it('la foto demo de la Dra. Blanca nunca sale en otro tenant', () => {
    expect(normalizeSite(rawCon(
      { doctorPhotoUrl: DEMO_DOCTOR_PHOTO.webp }, 'otra-clinica',
    )).doctorPhotoUrl).toBe('');
    expect(normalizeSite(rawCon(
      { clinicName: 'Otra' }, 'otra-clinica', DEMO_DOCTOR_PHOTO.jpg,
    )).doctorPhotoUrl).toBe('');
  });
});

describe('QA pública: contacto tombstone (quitado no resucita)', () => {
  const payload = (
    site: unknown,
    opts: { tenantSlug?: string; root?: Record<string, unknown> } = {},
  ) => ({
    tenant: { id: 'tenant-1', slug: opts.tenantSlug ?? 'demo', name: 'Ginecología Integral Gto' },
    settings: { site },
    services: [], clinics: [], doctors: [], businessHours: [],
    ...(opts.root ?? {}),
  }) as never;
  const contactOf = (site: unknown, opts?: { tenantSlug?: string; root?: Record<string, unknown> }) => {
    const n = normalizeSite(payload(site, opts));
    return [n.phone, n.whatsapp, n.email, n.messengerUrl];
  };
  const VALID = {
    phone: '555 123 4567', whatsapp: '555 765 4321',
    email: 'contacto@ejemplo.test', messengerUrl: 'https://example.test/messenger',
  };
  const CONFIRMED = [CONFIRMED_PHONE, CONFIRMED_PHONE, CONFIRMED_EMAIL, CONFIRMED_MESSENGER_URL];
  const EMPTY = ['', '', '', ''];

  it("tombstone explícito ''/null/espacios por campo: vacío, sin confirmado", () => {
    for (const tombstone of ['', null, '   ']) {
      expect(contactOf({
        phone: tombstone, whatsapp: tombstone, email: tombstone, messengerUrl: tombstone,
      }), `tombstone ${JSON.stringify(tombstone)}`).toEqual(EMPTY);
      // Por campo: quitar uno no apaga los demás declarados.
      expect(contactOf({ ...VALID, phone: tombstone }))
        .toEqual(['', VALID.whatsapp, VALID.email, VALID.messengerUrl]);
      expect(contactOf({ ...VALID, whatsapp: tombstone }))
        .toEqual([VALID.phone, '', VALID.email, VALID.messengerUrl]);
      expect(contactOf({ ...VALID, email: tombstone }))
        .toEqual([VALID.phone, VALID.whatsapp, '', VALID.messengerUrl]);
      expect(contactOf({ ...VALID, messengerUrl: tombstone }))
        .toEqual([VALID.phone, VALID.whatsapp, VALID.email, '']);
    }
    // La UI ya traduce vacío a «Teléfono por confirmar» y oculta enlaces.
    expect(publicApp).toContain('Teléfono por confirmar');
    expect(publicApp).toMatch(/\{site\.whatsapp &&/);
    expect(publicApp).toMatch(/\{site\.email &&/);
    expect(publicApp).toMatch(/\{site\.messengerUrl/);
  });

  it('settings presente vacío/inválido o sin claves de contacto: sin fallback confirmado', () => {
    expect(contactOf({})).toEqual(EMPTY);
    expect(contactOf({ clinicName: 'Ginecología Integral Gto' })).toEqual(EMPTY);
    for (const invalido of ['', '   ', 'no-es-json', 123, [], false]) {
      expect(contactOf(invalido), `settings inválido ${JSON.stringify(invalido)}`).toEqual(EMPTY);
    }
    expect(contactOf({
      phone: '123', whatsapp: 'abc5551234567',
      email: 'no-es-correo', messengerUrl: 'javascript:alert(1)',
    })).toEqual(EMPTY);
    expect(contactOf({ ...VALID, email: 'a@b', messengerUrl: 'http://example.test/messenger' }))
      .toEqual([VALID.phone, VALID.whatsapp, '', '']);
  });

  it('fallback confirmado solo con settings ausente/API caída en demo; nunca otro tenant', () => {
    expect(contactOf(null)).toEqual(CONFIRMED);
    expect(contactOf(undefined)).toEqual(CONFIRMED);
    const sinSettings = {
      tenant: { id: 'tenant-demo', slug: 'demo', name: 'Ginecología Integral Gto' },
      services: [], clinics: [], doctors: [], businessHours: [],
    } as never;
    const n = normalizeSite(sinSettings);
    expect([n.phone, n.whatsapp, n.email, n.messengerUrl]).toEqual(CONFIRMED);
    const apiCaida = normalizeSite(null);
    expect([apiCaida.phone, apiCaida.whatsapp, apiCaida.email, apiCaida.messengerUrl])
      .toEqual(CONFIRMED);
    const fallback = normalizeSite(FALLBACK_SITE);
    expect([fallback.phone, fallback.whatsapp, fallback.email, fallback.messengerUrl])
      .toEqual(CONFIRMED);
    for (const site of [null, undefined, {}, { phone: '', email: '', messengerUrl: '' }]) {
      expect(contactOf(site, { tenantSlug: 'otra-clinica' }),
        `otro tenant settings=${JSON.stringify(site)}`).toEqual(EMPTY);
    }
    // Otro tenant con contacto propio válido muestra el suyo, no el demo.
    expect(contactOf(VALID, { tenantSlug: 'otra-clinica' }))
      .toEqual([VALID.phone, VALID.whatsapp, VALID.email, VALID.messengerUrl]);
  });

  it('sin cruce teléfono<->WhatsApp; raíz solo respalda clave ausente en settings', () => {
    expect(contactOf({ phone: VALID.phone })).toEqual([VALID.phone, '', '', '']);
    expect(contactOf({ whatsapp: VALID.whatsapp })).toEqual(['', VALID.whatsapp, '', '']);
    expect(contactOf(
      { clinicName: 'Ginecología Integral Gto' },
      { root: { phone: VALID.phone, whatsapp: VALID.whatsapp } },
    )).toEqual([VALID.phone, VALID.whatsapp, '', '']);
    // Settings ausente pero raíz ya declara teléfono: no se mezcla el
    // WhatsApp confirmado demo con un número ajeno declarado por la API.
    expect(contactOf(null, { root: { phone: VALID.phone } }))
      .toEqual([VALID.phone, '', CONFIRMED_EMAIL, CONFIRMED_MESSENGER_URL]);
  });

  it('tombstone manda sobre raíz, alias legacy y el otro canal', () => {
    expect(contactOf(
      {
        phone: '', whatsapp: VALID.whatsapp, whatsappPhone: VALID.phone,
        email: '', messengerUrl: '', messenger_url: VALID.messengerUrl,
      },
      { root: { phone: VALID.phone, whatsapp: VALID.phone } },
    )).toEqual(['', VALID.whatsapp, '', '']);
    expect(contactOf(
      { phone: VALID.phone, whatsapp: '   ', whatsappPhone: VALID.whatsapp },
      { root: { whatsapp: VALID.whatsapp } },
    )).toEqual([VALID.phone, '', '', '']);
    expect(contactOf(
      { phone: VALID.phone, whatsappPhone: null },
      { root: { whatsapp: VALID.whatsapp } },
    )).toEqual([VALID.phone, '', '', '']);
    // Alias legacy solo si la clave principal está ausente.
    expect(contactOf({ messenger_url: VALID.messengerUrl }))
      .toEqual(['', '', '', VALID.messengerUrl]);
  });

  it('FAQ de respaldo sigue al contacto normalizado sin resucitar el confirmado', () => {
    const quitado = normalizeSite(payload({
      phone: '', whatsapp: null, email: '   ', messengerUrl: '',
    }));
    const faqQuitado = quitado.faq.map((f) => `${f.question} ${f.answer}`).join('\n');
    expect(faqQuitado).not.toContain(CONFIRMED_PHONE);
    expect(faqQuitado).not.toContain(CONFIRMED_EMAIL);
    expect(faqQuitado).not.toContain(CONFIRMED_MESSENGER_URL);
    expect(faqQuitado).toContain('Teléfono y WhatsApp por confirmar');
    // Chequeo permanente y 6 lugares se conservan en la FAQ de respaldo.
    expect(faqQuitado).toContain('$1,200');
    expect(faqQuitado).toContain('6 lugares al día');

    const propio = normalizeSite(payload(VALID));
    const faqPropio = propio.faq.map((f) => f.answer).join('\n');
    expect(faqPropio).toContain(VALID.phone);
    expect(faqPropio).toContain(VALID.whatsapp);
    expect(faqPropio).not.toContain(CONFIRMED_PHONE);

    const soloTelefono = normalizeSite(payload({ phone: VALID.phone }));
    const faqSolo = soloTelefono.faq.map((f) => f.answer).join('\n');
    expect(faqSolo).toContain(`Teléfono: ${VALID.phone}. WhatsApp por confirmar.`);
    expect(faqSolo).not.toContain(CONFIRMED_PHONE);
  });

  it('disclaimer con teléfono por confirmar se respeta si el contacto fue quitado', () => {
    const n = normalizeSite(payload({
      phone: '', whatsapp: '',
      disclaimer: 'Teléfono y WhatsApp por confirmar. Chequeo de 40 minutos.',
    }));
    expect(n.disclaimer).toContain('Teléfono y WhatsApp por confirmar');
  });
});

describe('automations pública: canal desconocido = ningún canal (fail-closed)', () => {
  const allows = (saved: unknown, kind = 'confirmation') => [
    automationAllowsPublicNotification(saved, kind, 'email'),
    automationAllowsPublicNotification(saved, kind, 'messenger'),
  ];
  const rule = (entry: unknown) => ({ confirmation: entry });

  it("channel desconocido ('sms', whatsapp, vacío, otro tipo): ningún canal, como admin", () => {
    for (const channel of ['sms', 'whatsapp', '', '   ', 'push', 123, true, {}, []]) {
      expect(allows(rule({ enabled: true, channel })),
        `channel=${JSON.stringify(channel)}`).toEqual([false, false]);
    }
  });

  it('channels con desconocidos: ningún canal aunque traiga email/messenger', () => {
    for (const channels of [
      ['sms'], ['whatsapp'], ['email', 'sms'], ['messenger', 'whatsapp'],
      ['email', 'messenger', 'sms'], ['both'], [''], [null], [123],
      'sms', 'email', 123, true,
    ]) {
      expect(allows(rule({ enabled: true, channels })),
        `channels=${JSON.stringify(channels)}`).toEqual([false, false]);
    }
    expect(allows(rule({ enabled: true, channels: [] }))).toEqual([false, false]);
    // Un channel desconocido conviviendo con channels válido también cierra.
    expect(allows(rule({ enabled: true, channels: ['email'], channel: 'sms' })))
      .toEqual([false, false]);
    expect(allows(rule({ enabled: true, channels: ['email', 'sms'], channel: 'both' })))
      .toEqual([false, false]);
  });

  it('canales conocidos y defaults se conservan', () => {
    expect(allows(rule({ enabled: true, channel: 'email' }))).toEqual([true, false]);
    expect(allows(rule({ enabled: true, channel: ' messenger ' }))).toEqual([false, true]);
    expect(allows(rule({ enabled: true, channel: 'both' }))).toEqual([true, true]);
    expect(allows(rule({ enabled: true, channels: ['email'] }))).toEqual([true, false]);
    expect(allows(rule({ enabled: true, channels: [' messenger ', 'email'] })))
      .toEqual([true, true]);
    // channels manda sobre un channel conocido si conviven.
    expect(allows(rule({ enabled: true, channels: ['messenger'], channel: 'both' })))
      .toEqual([false, true]);
    // Sin setting/clave/campo de canal (o en null): encendido sin restricción.
    expect(allows(null)).toEqual([true, true]);
    expect(allows({})).toEqual([true, true]);
    expect(allows(rule(null))).toEqual([true, true]);
    expect(allows(rule(true))).toEqual([true, true]);
    expect(allows(rule({ enabled: true }))).toEqual([true, true]);
    expect(allows(rule({ enabled: true, channel: null, channels: null })))
      .toEqual([true, true]);
    // Apagado explícito sigue apagando; un job fuera de email/messenger no pasa.
    expect(allows(rule(false))).toEqual([false, false]);
    expect(allows(rule({ enabled: false, channel: 'both' }))).toEqual([false, false]);
    expect(automationAllowsPublicNotification(null, 'confirmation', 'whatsapp')).toBe(false);
    expect(automationAllowsPublicNotification(null, 'confirmation', 'sms')).toBe(false);
    // Cancelación/reagendado transaccionales: sin interruptor en la regla.
    expect(allows({ cancelled: { enabled: false, channel: 'sms' } }, 'cancelled'))
      .toEqual([true, true]);
    expect(allows({ rescheduled: { enabled: false, channels: ['sms'] } }, 'rescheduled'))
      .toEqual([true, true]);
  });
});

/* ------------------------------------------------------------------ */
/* Automations + despacho inmediato en la creación pública             */
/* ------------------------------------------------------------------ */

describe('reserva pública: settings.automations y despacho inmediato', () => {
  beforeEach(() => {
    cronMock.processDueNotificationJobs.mockClear();
    cronMock.processDueNotificationJobs.mockResolvedValue({ processed: 0 });
  });

  /** Próximo día lun–vie a ≥10 días, 16:40 CDMX = 22:40 UTC. */
  function futureStart(): { startAt: string; weekday: number } {
    for (let add = 10; add < 20; add++) {
      const date = new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      if (weekday >= 1 && weekday <= 5) {
        return { startAt: `${date}T22:40:00.000Z`, weekday };
      }
    }
    throw new Error('sin día hábil futuro');
  }

  /** DB falsa de creación fresca: chequeo 40 min, ventana 16:40–20:40. */
  function wireCreate(
    db: FakeDb,
    automations: Record<string, unknown> | null,
    weekday: number,
  ): void {
    db.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) {
        return { count: 1, window_start: new Date().toISOString() };
      }
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM settings')) {
        if (sql.includes("'automations'")) {
          return automations ? { value: JSON.stringify(automations) } : null;
        }
        return {
          value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 40, horizonDays: 60 }),
        };
      }
      if (sql.includes('FROM services')) {
        return {
          id: 'service-1', tenant_id: 'tenant-1', clinic_id: 'clinic-1',
          doctor_id: 'doctor-1', name: 'Chequeo ginecológico completo',
          price_cents: 120000, currency: 'MXN', duration_minutes: 40,
          buffer_before_minutes: 0, buffer_after_minutes: 0, is_active: 1,
        };
      }
      if (sql.includes('FROM clinics')) return { id: 'clinic-1' };
      if (sql.includes('FROM doctors')) return { id: 'doctor-1', clinic_id: 'clinic-1' };
      return null; // paciente nueva, sin replay idempotente
    };
    db.allHandler = (sql) => {
      if (sql.includes('FROM doctors')) return [{ id: 'doctor-1', slot_minutes: 40 }];
      if (sql.includes('FROM business_hours')) {
        return [{
          clinic_id: 'clinic-1', doctor_id: null, day_of_week: weekday,
          open_time: '16:40', close_time: '20:40',
        }];
      }
      return []; // bloqueos / slots ocupados / espejo Google
    };
  }

  function captureCtx(): {
    waited: Promise<unknown>[];
    ctx: { waitUntil: (p: Promise<unknown>) => void };
  } {
    const waited: Promise<unknown>[] = [];
    return {
      waited,
      ctx: { waitUntil: (p) => { waited.push(Promise.resolve(p)); } },
    };
  }

  async function crearCita(
    automations: Record<string, unknown> | null,
    notifyChannel: 'email' | 'messenger' | 'both',
  ): Promise<{
    db: FakeDb;
    status: number;
    body: Record<string, any>;
    waited: Promise<unknown>[];
  }> {
    const { startAt, weekday } = futureStart();
    const db = new FakeDb();
    wireCreate(db, automations, weekday);
    const { waited, ctx } = captureCtx();
    const { status, body } = await apiPost(db, '/appointments', {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt,
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel, consent: true,
    }, {}, {}, ctx);
    return { db, status, body, waited };
  }

  /** Jobs que nacieron en el batch atómico de la cita: [kind, canal]. */
  function jobsDelBatch(db: FakeDb): Array<[string, string]> {
    return db.batches
      .flat()
      .filter((q) => q.sql.includes('INSERT INTO notification_jobs'))
      .map((q) => {
        const payload = JSON.parse(String(q.binds[7])) as { kind: string };
        expect(q.binds[9], 'el job permitido nace pending').toBe('pending');
        return [payload.kind, String(q.binds[5])] as [string, string];
      });
  }

  it('apagadas/fuera de canal no nacen como jobs; despacho inmediato acotado a la cita', async () => {
    const { db, status, body, waited } = await crearCita({
      confirmation: { enabled: false },
      reminder24h: { enabled: true, channels: ['messenger'] },
      reminder2h: { enabled: false, channels: [] },
    }, 'both');
    expect(status).toBe(201);
    expect(body.manageToken).toBeTruthy();
    // Solo el recordatorio 24 h por Messenger: confirmación apagada,
    // 24 h por correo fuera de canal y 2 h apagado ni nacen pending.
    expect(jobsDelBatch(db)).toEqual([['reminder_24h', 'messenger']]);
    // El manage token nunca va en el payload de los jobs.
    for (const q of db.batches.flat()) {
      expect(JSON.stringify(q.binds)).not.toContain(body.manageToken);
    }
    // Automations se lee tenant-scoped, del tenant resuelto del slug.
    const autoQuery = db.queries.find((q) => q.sql.includes("'automations'"));
    expect(autoQuery?.sql).toContain('tenant_id = ?');
    expect(autoQuery?.binds).toEqual(['tenant-1']);
    // Despacho inmediato vía waitUntil, acotado a esta cita.
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledWith(
      expect.anything(),
      { appointmentId: body.appointment.id },
    );
  });

  it("regla con channel:'whatsapp' o channels:['whatsapp'] = ningún canal (fail-closed)", async () => {
    const { db, status } = await crearCita({
      confirmation: { enabled: true, channel: 'whatsapp' },
      reminder_24h: { enabled: true, channels: ['whatsapp'] },
      reminder2h: { enabled: true, channel: 'both' },
    }, 'both');
    expect(status).toBe(201);
    // WhatsApp jamás es canal de automatización: solo sobrevive el
    // recordatorio 2 h en correo+Messenger.
    expect(jobsDelBatch(db)).toEqual([
      ['reminder_2h', 'email'],
      ['reminder_2h', 'messenger'],
    ]);
  });

  it("canal desconocido (channel:'sms', channels con desconocidos) = ningún canal al crear", async () => {
    const { db, status } = await crearCita({
      confirmation: { enabled: true, channel: 'sms' },
      reminder24h: { enabled: true, channels: ['email', 'sms'] },
      reminder2h: { enabled: true, channels: ['messenger', 'whatsapp'] },
    }, 'both');
    expect(status).toBe(201);
    // Ningún aviso nace pending: lo desconocido no cae a correo/Messenger
    // ni a la intersección parcial con el canal conocido de la regla.
    expect(jobsDelBatch(db)).toEqual([]);
  });

  it('seed demo: confirmación/24 h solo Messenger y 2 h apagado; canal correo no deja jobs', async () => {
    const { db, status } = await crearCita({
      demo: true,
      email: { enabled: false },
      whatsapp: { enabled: false },
      confirmation: { enabled: true, channels: ['messenger'] },
      reminder24h: { enabled: true, channels: ['messenger'] },
      reminder2h: { enabled: false, channels: [] },
    }, 'email');
    expect(status).toBe(201);
    expect(jobsDelBatch(db)).toEqual([]);
  });

  it('sin setting automations rige el default: todo encendido en ambos canales', async () => {
    const { db, status } = await crearCita(null, 'both');
    expect(status).toBe(201);
    expect(jobsDelBatch(db)).toEqual([
      ['confirmation', 'email'],
      ['confirmation', 'messenger'],
      ['reminder_24h', 'email'],
      ['reminder_24h', 'messenger'],
      ['reminder_2h', 'email'],
      ['reminder_2h', 'messenger'],
    ]);
  });

  it('replay idempotente no re-despacha ni duplica jobs', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) {
        return { count: 1, window_start: new Date().toISOString() };
      }
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM appointments')) {
        return {
          id: 'appt-replay', clinic_id: 'clinic-1', doctor_id: 'doctor-1',
          service_id: 'service-1', patient_id: 'patient-1', code: 'PM-ABC123',
          starts_at: '2099-01-04T22:40:00.000Z', ends_at: '2099-01-04T23:20:00.000Z',
          status: 'reserved', notify_channel: 'messenger', service_name: 'Chequeo',
        };
      }
      if (sql.includes('FROM patients')) {
        return { full_name: 'Ana López', phone: null, email: 'paciente@ejemplo.test' };
      }
      return null; // settings automations: sin fila
    };
    const { waited, ctx } = captureCtx();
    const { status, body } = await apiPost(db, '/appointments', {
      tenantSlug: 'demo', serviceId: 'service-1', clinicId: 'clinic-1',
      doctorId: 'doctor-1', startAt: '2099-01-04T22:40:00.000Z',
      patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
      notifyChannel: 'messenger', consent: true,
    }, {}, { 'Idempotency-Key': 'clave-ejemplo-1234567890' }, ctx);
    expect(status).toBe(200);
    expect(body.idempotentReplay).toBe(true);
    expect(db.batches).toEqual([]);
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).not.toHaveBeenCalled();
  });

  it('un fallo del despacho inmediato no rompe la reserva 201 ni loguea PII', async () => {
    cronMock.processDueNotificationJobs.mockRejectedValueOnce(
      new Error('fallo con paciente@ejemplo.test'),
    );
    const errores: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errores.push(args.map(String).join(' '));
    });
    try {
      const { status, body, waited } = await crearCita(null, 'email');
      expect(status).toBe(201);
      expect(body.appointment.id).toBeTruthy();
      expect(body.manageUrl).toContain('/manage/');
      // El waitUntil resuelve (el fallo se traga y el cron reintenta).
      await Promise.all(waited);
      expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
      const logs = errores.join('\n');
      expect(logs).not.toContain('paciente@ejemplo.test');
      expect(logs).not.toContain(body.manageToken);
    } finally {
      spy.mockRestore();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Manage público: automations + despacho inmediato al cancelar /     */
/* reagendar (mismo patrón que la creación; transaccionales sin       */
/* interruptor, recordatorios filtrados, token solo hasheado)         */
/* ------------------------------------------------------------------ */

describe('manage público: settings.automations y despacho inmediato', () => {
  beforeEach(() => {
    cronMock.processDueNotificationJobs.mockClear();
    cronMock.processDueNotificationJobs.mockResolvedValue({ processed: 0 });
  });

  const TOKEN = 'token-manage-ejemplo-1234567890abcdef';

  /** Próximo día lun–vie a ≥10 días, 16:40 CDMX = 22:40 UTC. */
  function futureManageStart(): { startAt: string; weekday: number } {
    for (let add = 10; add < 20; add++) {
      const date = new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      if (weekday >= 1 && weekday <= 5) {
        return { startAt: `${date}T22:40:00.000Z`, weekday };
      }
    }
    throw new Error('sin día hábil futuro');
  }

  /** DB falsa de mutación manage: cita reservada, canal both, chequeo 40 min. */
  function wireManageMutation(
    db: FakeDb,
    opts: {
      automations: Record<string, unknown> | null;
      automationsError?: boolean;
      appointmentFound?: boolean;
      startAt: string;
      weekday: number;
    },
  ): void {
    const endsAt = new Date(new Date(opts.startAt).getTime() + 40 * 60_000).toISOString();
    db.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) {
        return { count: 1, window_start: new Date().toISOString() };
      }
      if (sql.includes('manage_token_hash')) {
        if (opts.appointmentFound === false) return null;
        return {
          id: 'appt-1', tenant_id: 'tenant-1', clinic_id: 'clinic-1',
          doctor_id: 'doctor-1', service_id: 'service-1', patient_id: 'patient-1',
          code: 'PM-ABC123', starts_at: opts.startAt, ends_at: endsAt,
          status: 'reserved', notify_channel: 'both', google_event_id: null,
          price_cents: 120000, currency: 'MXN',
          created_at: '2099-01-01T00:00:00.000Z',
          updated_at: '2099-01-01T00:00:00.000Z',
        };
      }
      if (sql.includes('FROM settings')) {
        if (sql.includes("'automations'")) {
          if (opts.automationsError) throw new Error('D1 no disponible');
          return opts.automations ? { value: JSON.stringify(opts.automations) } : null;
        }
        return {
          value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 40, horizonDays: 60 }),
        };
      }
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM services')) {
        return {
          id: 'service-1', tenant_id: 'tenant-1', clinic_id: 'clinic-1',
          doctor_id: 'doctor-1', name: 'Chequeo ginecológico completo',
          price_cents: 120000, currency: 'MXN', duration_minutes: 40,
          buffer_before_minutes: 0, buffer_after_minutes: 0, is_active: 1,
        };
      }
      if (sql.includes('FROM patients')) {
        return {
          id: 'patient-1', full_name: 'Ana López',
          phone: '5551234567', email: 'paciente@ejemplo.test',
          messenger_psid: 'psid-ejemplo',
        };
      }
      return null;
    };
    db.allHandler = (sql) => {
      if (sql.includes('FROM doctors')) return [{ id: 'doctor-1', slot_minutes: 40 }];
      if (sql.includes('FROM business_hours')) {
        return [{
          clinic_id: 'clinic-1', doctor_id: null, day_of_week: opts.weekday,
          open_time: '16:40', close_time: '20:40',
        }];
      }
      return []; // bloqueos / slots ocupados / espejo Google
    };
  }

  function captureCtx(): {
    waited: Promise<unknown>[];
    ctx: { waitUntil: (p: Promise<unknown>) => void };
  } {
    const waited: Promise<unknown>[] = [];
    return {
      waited,
      ctx: { waitUntil: (p) => { waited.push(Promise.resolve(p)); } },
    };
  }

  /** Jobs que nacieron en el batch de la mutación: [kind, canal]. */
  function jobsDelBatch(db: FakeDb): Array<[string, string]> {
    return db.batches
      .flat()
      .filter((q) => q.sql.includes('INSERT INTO notification_jobs'))
      .map((q) => {
        const payload = JSON.parse(String(q.binds[7])) as { kind: string };
        expect(q.binds[9], 'el job permitido nace pending').toBe('pending');
        return [payload.kind, String(q.binds[5])] as [string, string];
      });
  }

  /** El token en claro no viaja en ningún bind (solo su hash) ni en jobs. */
  function expectSinToken(db: FakeDb, text: string): void {
    expect(text).not.toContain(TOKEN);
    for (const q of db.queries) {
      expect(JSON.stringify(q.binds)).not.toContain(TOKEN);
    }
    for (const q of db.batches.flat()) {
      expect(JSON.stringify(q.binds)).not.toContain(TOKEN);
    }
    const hashQueries = db.queries.filter((q) => q.sql.includes('manage_token_hash'));
    expect(hashQueries.length).toBeGreaterThan(0);
    for (const q of hashQueries) {
      expect(String(q.binds[0])).toMatch(/^[0-9a-f]{64}$/);
    }
  }

  async function reagendar(
    automations: Record<string, unknown> | null,
    opts: { automationsError?: boolean; mismoHorario?: boolean } = {},
  ): Promise<{
    db: FakeDb; status: number; body: Record<string, any>; text: string;
    waited: Promise<unknown>[]; startAt: string; newStartAt: string;
  }> {
    const { startAt, weekday } = futureManageStart();
    // +7 días: mismo día hábil y ambos recordatorios aún futuros.
    const newStartAt = opts.mismoHorario
      ? startAt
      : new Date(new Date(startAt).getTime() + 7 * 86_400_000).toISOString();
    const db = new FakeDb();
    wireManageMutation(db, {
      automations, automationsError: opts.automationsError, startAt, weekday,
    });
    const { waited, ctx } = captureCtx();
    const { status, body, text } = await apiPost(
      db, `/manage/${TOKEN}/reschedule`, { startAt: newStartAt }, {}, {}, ctx,
    );
    return { db, status, body, text, waited, startAt, newStartAt };
  }

  async function cancelar(
    automations: Record<string, unknown> | null,
    opts: { appointmentFound?: boolean } = {},
  ): Promise<{
    db: FakeDb; status: number; body: Record<string, any>; text: string;
    waited: Promise<unknown>[];
  }> {
    const { startAt, weekday } = futureManageStart();
    const db = new FakeDb();
    wireManageMutation(db, {
      automations, appointmentFound: opts.appointmentFound, startAt, weekday,
    });
    const { waited, ctx } = captureCtx();
    const { status, body, text } = await apiPost(
      db, `/manage/${TOKEN}/cancel`, {}, {}, {}, ctx,
    );
    return { db, status, body, text, waited };
  }

  it('reagendar con recordatorios apagado y solo-WhatsApp: no nacen enviables; el transaccional sí despacha', async () => {
    const { db, status, body, text, waited, newStartAt } = await reagendar({
      reminder24h: { enabled: false },
      reminder2h: { enabled: true, channels: ['whatsapp'] },
      rescheduled: { enabled: false, channel: 'whatsapp' },
    });
    expect(status).toBe(200);
    // Contrato de respuesta intacto.
    expect(body.appointment).toMatchObject({
      id: 'appt-1', code: 'PM-ABC123', startAt: newStartAt, status: 'reserved',
    });
    // Solo el aviso transaccional de reagendado, en ambos canales:
    // 24 h apagado y 2 h solo-WhatsApp (ningún canal) ni nacen pending.
    expect(jobsDelBatch(db)).toEqual([
      ['rescheduled', 'email'],
      ['rescheduled', 'messenger'],
    ]);
    // Automations se lee tenant-scoped, del tenant DE LA CITA.
    const autoQuery = db.queries.find((q) => q.sql.includes("'automations'"));
    expect(autoQuery?.sql).toContain('tenant_id = ?');
    expect(autoQuery?.binds).toEqual(['tenant-1']);
    expectSinToken(db, text);
    // Despacho inmediato vía waitUntil, acotado a esta cita.
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledWith(
      expect.anything(),
      { appointmentId: 'appt-1' },
    );
  });

  it('reagendar con recordatorios fuera de canal: solo nacen en el canal permitido', async () => {
    const { db, status, waited } = await reagendar({
      reminder24h: { enabled: true, channels: ['messenger'] },
      reminder_2h: { enabled: true, channel: 'email' },
    });
    expect(status).toBe(200);
    expect(jobsDelBatch(db)).toEqual([
      ['rescheduled', 'email'],
      ['rescheduled', 'messenger'],
      ['reminder_24h', 'messenger'],
      ['reminder_2h', 'email'],
    ]);
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledWith(
      expect.anything(),
      { appointmentId: 'appt-1' },
    );
  });

  it('reagendar con recordatorios de canal desconocido: no nacen; el transaccional sí', async () => {
    const { db, status, waited } = await reagendar({
      reminder24h: { enabled: true, channel: 'sms' },
      reminder2h: { enabled: true, channels: ['email', 'sms'] },
    });
    expect(status).toBe(200);
    expect(jobsDelBatch(db)).toEqual([
      ['rescheduled', 'email'],
      ['rescheduled', 'messenger'],
    ]);
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledWith(
      expect.anything(),
      { appointmentId: 'appt-1' },
    );
  });

  it('cancelación transaccional despacha de inmediato aunque todo automations esté apagado', async () => {
    const { db, status, body, text, waited } = await cancelar({
      confirmation: { enabled: false },
      reminder24h: { enabled: false },
      reminder2h: { enabled: false, channels: [] },
      cancelled: { enabled: false, channel: 'whatsapp' },
    });
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, code: 'PM-ABC123' });
    // Sin interruptor: el aviso de cancelación nace en ambos canales.
    expect(jobsDelBatch(db)).toEqual([
      ['cancelled', 'email'],
      ['cancelled', 'messenger'],
    ]);
    expectSinToken(db, text);
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledWith(
      expect.anything(),
      { appointmentId: 'appt-1' },
    );
  });

  it('si la lectura de automations falla rige el default (todo encendido) y se despacha', async () => {
    const { db, status, waited } = await reagendar(null, { automationsError: true });
    expect(status).toBe(200);
    expect(jobsDelBatch(db)).toEqual([
      ['rescheduled', 'email'],
      ['rescheduled', 'messenger'],
      ['reminder_24h', 'email'],
      ['reminder_24h', 'messenger'],
      ['reminder_2h', 'email'],
      ['reminder_2h', 'messenger'],
    ]);
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
  });

  it('reagendar al mismo horario es no-op: sin jobs nuevos ni re-despacho', async () => {
    const { db, status, body, waited, startAt } = await reagendar(null, {
      mismoHorario: true,
    });
    expect(status).toBe(200);
    expect(body.appointment.startAt).toBe(startAt);
    expect(db.batches).toEqual([]);
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).not.toHaveBeenCalled();
  });

  it('token inválido: 404 canónico de booking, sin jobs ni despacho', async () => {
    const { db, status, body, waited } = await cancelar(null, {
      appointmentFound: false,
    });
    expect(status).toBe(404);
    expect(body.code).toBe('manage_not_found');
    expect(db.batches).toEqual([]);
    await Promise.all(waited);
    expect(cronMock.processDueNotificationJobs).not.toHaveBeenCalled();
  });

  it('un fallo del despacho inmediato no rompe la cancelación ni loguea token/PII', async () => {
    cronMock.processDueNotificationJobs.mockRejectedValueOnce(
      new Error(`fallo con ${TOKEN} y paciente@ejemplo.test`),
    );
    const errores: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errores.push(args.map(String).join(' '));
    });
    try {
      const { db, status, body, text, waited } = await cancelar(null);
      expect(status).toBe(200);
      expect(body).toEqual({ ok: true, code: 'PM-ABC123' });
      expect(jobsDelBatch(db)).toEqual([
        ['cancelled', 'email'],
        ['cancelled', 'messenger'],
      ]);
      expectSinToken(db, text);
      // El waitUntil resuelve (el fallo se traga y el cron reintenta).
      await Promise.all(waited);
      expect(cronMock.processDueNotificationJobs).toHaveBeenCalledTimes(1);
      const logs = errores.join('\n');
      expect(logs).not.toContain(TOKEN);
      expect(logs).not.toContain('paciente@ejemplo.test');
    } finally {
      spy.mockRestore();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Textos honestos: sin mapa falso, sin pago anticipado, sin URLs     */
/* crudas visibles; tokens dorado/beige del diseño                    */
/* ------------------------------------------------------------------ */

describe('QA pública: textos honestos (mapa, pago, URLs) y tokens dorado/beige', () => {
  const ubicacion = publicApp.slice(
    publicApp.indexOf('<section id="ubicacion"'),
    publicApp.indexOf('<section id="faq"'),
  );

  it('sin mapa falso: ilustración decorativa aria-hidden, sin embed ni coordenadas inventadas', () => {
    expect(ubicacion.length, 'No se encontró la sección #ubicacion').toBeGreaterThan(0);
    const hits = scan([
      { label: 'iframe de mapa', re: /<iframe|maps\/embed|output=embed|staticmap|maps\.googleapis/i, hard: true },
      { label: 'mapa afirmado', re: /ver (el )?mapa|mapa interactivo|ubicaci[óo]n exacta en el mapa/i, hard: true },
      { label: 'coordenadas inventadas', re: /\b(lat|lng|latitude|longitude)\s*:/i, hard: true },
      { label: 'prueba social inventada', re: /testimonios?|rese[ñn]as?|opiniones de (pacientes|clientes)|calificaci[óo]n de \d|★/i, hard: true },
    ]);
    expect(
      hits,
      `La pública no embebe un mapa ni inventa coordenadas/prueba social:\n${fmt(hits)}`,
    ).toEqual([]);
    // El dibujo de calles/pin es decoración: aria-hidden, sin enlace ni
    // botón dentro, y no se presenta como mapa real a la paciente.
    const decorativo = ubicacion.slice(0, ubicacion.indexOf('<div className="p-7">'));
    expect(decorativo).toMatch(/<div aria-hidden className="relative h-44/);
    expect(decorativo).toContain('<svg');
    expect(decorativo).not.toMatch(/<a[\s>]|<button|onClick|href=/);
    // Sin dirección no se finge ubicación: se dice «por confirmar».
    expect(ubicacion).toContain("'Dirección por confirmar'");
  });

  it('«Cómo llegar» solo con dirección real y destino validado o búsqueda por esa dirección', () => {
    // El botón nace solo si hay dirección; sin ella no hay destino que abrir.
    expect(ubicacion).toMatch(/\{site\.address && <Button[^>]*onClick=\{\(\) => \{/);
    expect(ubicacion).toMatch(
      /const url = site\.mapUrl \|\| clinic\?\.mapUrl \|\| `https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=\$\{encodeURIComponent\(site\.address\)\}`;/,
    );
    expect(ubicacion).toMatch(/window\.open\(url, '_blank', 'noopener,noreferrer'\);/);
    expect(ubicacion).toContain('Cómo llegar');
    // mapUrl de settings/clínica pasa por safeHttpsUrl: lo inválido o el
    // tombstone camelCase no resucita el alias legacy ni abre un destino crudo.
    const conMapa = (site: Record<string, unknown>, clinicMapUrl?: string) => normalizeSite({
      tenant: { id: 'tenant-1', slug: 'demo', name: 'Ginecología Integral Gto' },
      settings: { site },
      services: [], doctors: [], businessHours: [],
      clinics: [{ id: 'clinic-1', name: 'Consultorio', mapUrl: clinicMapUrl }],
    } as never);
    const valido = 'https://example.test/mapa?query=plaza';
    expect(conMapa({ mapUrl: valido }).mapUrl).toBe(valido);
    expect(conMapa({ map_url: valido }).mapUrl).toBe(valido);
    expect(conMapa({ mapUrl: '', map_url: valido }).mapUrl).toBe('');
    for (const invalido of [
      'http://example.test/mapa', 'javascript:alert(1)', 'data:text/html,x',
      '//example.test/mapa', 'https://usuario:clave@example.test/mapa',
      'https://example.test/con espacio',
    ]) {
      expect(conMapa({ mapUrl: invalido }).mapUrl, `mapUrl inválido: ${invalido}`).toBe('');
      expect(conMapa({}, invalido).clinics[0].mapUrl, `clinic.mapUrl inválido: ${invalido}`).toBe('');
    }
    expect(conMapa({}, valido).clinics[0].mapUrl).toBe(valido);
  });

  it('sin pago anticipado ni en línea: toda mención de pago es negación o «por confirmar»', () => {
    // Copy honesto presente donde la paciente decide/reserva/confirma:
    // al menos una negación explícita de pago anticipado/en línea en el
    // flujo, y las formas de pago/anticipo declarados por confirmar.
    const todoPublico = files.map((f) => f.text).join('\n');
    expect(todoPublico).toMatch(/sin pago anticipado|sin pago en línea|no paga en línea/i);
    expect(bookingFlow).toMatch(/Aquí no paga en línea\.|Sin pago en línea\./);
    expect(data).toMatch(/formas de pago[^'\n]*por confirmar/i);
    expect(data).toMatch(/anticipo están por confirmar|sin pago anticipado/i);
    // Invariante: ninguna línea de src/public habla de pagar/apartar si no
    // es para negarlo («sin pago…») o declarar las formas por confirmar.
    const afirmativas: string[] = [];
    for (const f of files) {
      f.text.split('\n').forEach((line, i) => {
        if (!/\b(pag\w+|anticipo\w*|apart\w+)\b/i.test(line)) return;
        if (/sin pago|no paga en línea|formas de pago[^'\n]*por confirmar|anticipo están por confirmar/i.test(line)) return;
        afirmativas.push(`${f.rel}:${i + 1} ${line.trim().slice(0, 160)}`);
      });
    }
    expect(
      afirmativas,
      `Pago solo negado o por confirmar, nunca pedido para reservar:\n${afirmativas.join('\n')}`,
    ).toEqual([]);
    // Ni métodos/pasarelas inventados: las formas de pago están por confirmar.
    const hits = scan([
      { label: 'método de pago afirmado', re: /\b(efectivo|transferencia|spei|oxxo)\b|tarjeta de (cr[ée]dito|d[ée]bito)|datos de (tu )?tarjeta|\bcvv\b/i, hard: true },
      { label: 'pasarela de pago', re: /checkout|stripe|paypal|conekta|mercado ?pago|clip\.mx/i, hard: true },
      { label: 'pago para reservar', re: /pag\w+[^.\n]*(para|antes de)[^.\n]*(reservar|agendar|confirmar|apartar)/i, hard: true },
    ]);
    expect(hits, `Sin cobro ni método de pago inventado en la pública:\n${fmt(hits)}`).toEqual([]);
  });

  it('sin URLs crudas visibles: enlaces con etiqueta humana; única excepción, el enlace seguro copiable', () => {
    const hits = scan([
      { label: 'URL como texto JSX', re: />\s*(?:https?:\/\/|www\.)/i, hard: true },
      {
        label: 'URL variable como texto',
        re: />\s*\{\s*(?:site\.(?:messengerUrl|mapUrl)|clinic\?\.mapUrl|whatsappHref\([^)]*\)|phoneHref\([^)]*\))\s*\}/,
        hard: true,
      },
    ]);
    expect(hits, `Ninguna URL cruda se imprime como copy:\n${fmt(hits)}`).toEqual([]);
    // Las etiquetas que ve la paciente son humanas (número/correo de
    // contacto sí se muestran: son el dato, no una URL).
    expect(publicApp).toContain('Preguntar por Messenger');
    expect(publicApp).toMatch(/Messenger<\/a>/);
    expect(publicApp).toContain('WhatsApp {site.whatsapp}');
    expect(bookingFlow).toContain('Escribir a la página');
    // Una URL que venga en FAQ/disclaimer/privacidad no se imprime cruda:
    // RichText la vuelve enlace con etiqueta hostname (o «Abrir enlace»).
    expect(publicApp).toMatch(/function RichText\(\{ text \}/);
    expect(publicApp).toMatch(/label = new URL\(href\)\.hostname\.replace\(\/\^www\\\.\/, ''\)/);
    expect(publicApp).toMatch(/>\{label\}<\/a>/);
    expect(publicApp).toMatch(/<RichText text=\{f\.answer\} \/>/);
    expect(publicApp).toMatch(/<RichText text=\{site\.disclaimer\} \/>/);
    // Todo target=_blank lleva rel=noreferrer (el «Cómo llegar» usa
    // window.open con noopener,noreferrer, verificado arriba).
    for (const f of files) {
      for (const line of f.text.split('\n')) {
        if (line.includes('target="_blank"')) {
          expect(line, `${f.rel}: target=_blank sin rel=noreferrer`).toContain('rel="noreferrer"');
        }
      }
    }
    // Inventario cerrado de URLs literales en código (sin comentarios):
    // Messenger confirmado, plantilla wa.me, búsqueda de mapas por la
    // dirección y el script de Turnstile. Nada de http:// ni hosts nuevos
    // sin revisar este caso.
    const permitidas = [
      /^https:\/\/m\.me\/1121622451045438$/,
      /^https:\/\/wa\.me\/\$\{[^}]+\}$/,
      /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=\$\{encodeURIComponent\(site\.address\)\}$/,
      /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit$/,
      // RichText: href construido para un www. que venga en FAQ/disclaimer;
      // la etiqueta visible es el hostname, nunca la URL (ver abajo).
      /^https:\/\/\$\{part\}$/,
    ];
    for (const f of files) {
      const sinComentarios = f.text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      for (const m of sinComentarios.matchAll(/https?:\/\/[^\s'"`<>]+/g)) {
        expect(
          permitidas.some((re) => re.test(m[0])),
          `${f.rel}: URL literal no permitida en la pública: ${m[0]}`,
        ).toBe(true);
      }
    }
    // Excepción deliberada y acotada: tras reservar, el enlace seguro SÍ se
    // muestra crudo para guardarlo/copiarlo, etiquetado, una sola vez y
    // reconstruido solo same-origin /manage/… (nunca el manageUrl ajeno).
    expect(bookingFlow).toContain('Enlace seguro para gestionar su cita');
    expect(bookingFlow.match(/break-all[^>]*>\{manage\}<\/p>/g) ?? []).toHaveLength(1);
    expect(bookingFlow).toMatch(/if \(u\.origin === location\.origin && u\.pathname\.startsWith\('\/manage\/'\)\) manage = u\.href;/);
    expect(bookingFlow).toMatch(/manage = `\$\{location\.origin\}\/manage\/\$\{encodeURIComponent\(result\.manageToken\)\}`/);
    expect(bookingFlow).toContain('Copiar enlace');
  });

  it('tokens dorado/beige: definidos una vez, usados en la pública y con contraste AA donde llevan texto', () => {
    const css = readFileSync(join(ROOT, 'src', 'index.css'), 'utf8');
    const ui = readFileSync(join(ROOT, 'src', 'components', 'ui.tsx'), 'utf8');
    const token = (nombre: string): string => {
      const encontrados = [...css.matchAll(new RegExp(`--color-${nombre}:(#[0-9a-f]{6})`, 'g'))];
      expect(encontrados, `--color-${nombre} debe definirse una sola vez en @theme`).toHaveLength(1);
      return encontrados[0][1];
    };
    const gold = token('gold-soft');
    const beige = token('beige');
    const ink = token('ink');
    expect(gold).toBe('#c9a86a');
    expect(beige).toBe('#f5efe6');
    // La línea dorada del hero usa el mismo hex del token, no un dorado
    // distinto suelto; y los tokens se usan de verdad en la pública.
    expect(publicApp).toContain(`.site-gold-line{background:linear-gradient(90deg,transparent,${gold},transparent)}`);
    expect((publicApp.match(/gold-soft/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect((publicApp.match(/tone="gold"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(publicApp).toContain('variant="gold"');
    expect(publicApp).toContain('bg-beige/50'); // footer
    // Dorado/beige son fondo/decoración, nunca color de texto en la pública
    // (gold-soft sobre blanco da ~2.3:1, insuficiente para texto).
    const hits = scan([
      { label: 'dorado/beige como texto', re: /\btext-(gold-soft|beige)\b/, hard: true },
    ]);
    expect(hits, `gold-soft/beige no van como color de texto:\n${fmt(hits)}`).toEqual([]);
    // Donde el dorado/beige sí lleva texto (ui.tsx), el par es AA ≥4.5:1.
    const luminancia = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contraste = (a: string, b: string): number => {
      const [hi, lo] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const mezcla = (fg: string, bg: string, alfa: number): string =>
      `#${[1, 3, 5].map((i) => Math.round(
        parseInt(fg.slice(i, i + 2), 16) * alfa
        + parseInt(bg.slice(i, i + 2), 16) * (1 - alfa),
      ).toString(16).padStart(2, '0')).join('')}`;
    const badgeGold = ui.match(/gold: 'bg-\[(#[0-9a-f]{6})\] text-\[(#[0-9a-f]{6})\]/);
    expect(badgeGold, 'Badge gold de ui.tsx con fondo/texto hex').not.toBeNull();
    expect(contraste(badgeGold![2], badgeGold![1])).toBeGreaterThanOrEqual(4.5);
    const botonGold = ui.match(/gold: 'bg-gold-soft text-\[(#[0-9a-f]{6})\]/);
    expect(botonGold, 'Button gold de ui.tsx sobre el token gold-soft').not.toBeNull();
    expect(contraste(botonGold![1], gold)).toBeGreaterThanOrEqual(4.5);
    expect(ui).toContain("beige: 'bg-beige text-ink/70");
    expect(contraste(mezcla(ink, beige, 0.7), beige)).toBeGreaterThanOrEqual(4.5);
    // Y el token dorado a secas no alcanza ni 3:1 sobre blanco: por eso la
    // regla de arriba (decoración/fondo con texto oscuro, nunca texto).
    expect(contraste(gold, '#ffffff')).toBeLessThan(3);
  });
});

describe('QA pública: banner DEMO condicionado a tenant.isDemo (is_demo)', () => {
  const base = {
    settings: { site: null, faq: null, privacy: null },
    services: [], clinics: [], doctors: [], businessHours: [],
  } as never;
  it('isDemo false/0 explícito es lo único que lo retira; ausente = demo visible', () => {
    const mk = (tenant: Record<string, unknown>) =>
      normalizeSite({ ...(base as object), tenant } as never).isDemo;
    expect(mk({ id: 't', slug: 'demo', isDemo: true })).toBe(true);
    expect(mk({ id: 't', slug: 'ginecologia', isDemo: false })).toBe(false);
    expect(mk({ id: 't', slug: 'ginecologia', is_demo: 0 })).toBe(false);
    expect(mk({ id: 't', slug: 'ginecologia', is_demo: 1 })).toBe(true);
    // Sin el dato (o basura) no se inventa tenant real desde el slug.
    expect(mk({ id: 't', slug: 'ginecologia' })).toBeUndefined();
    expect(mk({ id: 't', slug: 'ginecologia', isDemo: 'false' })).toBeUndefined();
    expect(normalizeSite(FALLBACK_SITE).isDemo).toBe(true);
  });

  it('PublicApp/ManageView solo ocultan el banner con isDemo=false y enlazan legales', () => {
    expect(publicApp).toContain('const showDemo = site.isDemo === true');
    expect(publicApp).toContain('{showDemo && <DemoBanner');
    expect(publicApp).toContain('href="/privacidad"');
    expect(publicApp).toContain('href="/eliminar-datos"');
    expect(publicApp).toContain('asistente automatizada');
    expect(manageView).toContain('showDemoBanner');
    expect(manageView).toContain('href="/privacidad"');
    expect(bookingFlow).toContain('href="/privacidad"');
  });

  it('privacidad fallback: encargados, Inés, retención y ARCO, sin URLs crudas', () => {
    const site = normalizeSite(FALLBACK_SITE);
    for (const encargado of ['Cloudflare', 'Meta', 'Zernio', 'Resend', 'DeepSeek', 'Google']) {
      expect(site.privacyBody).toContain(encargado);
    }
    expect(site.privacyBody).toContain('«Inés»');
    expect(site.privacyBody).toContain('24 meses');
    expect(site.privacyBody).toContain('ginecologiaintegralgto@gmail.com');
    expect(site.privacyBody).not.toMatch(/https?:\/\//);
  });
});

describe('QA tenant real slug-agnóstico (previo a conversión, candado intacto)', () => {
  const payloadConFoto = (tenant: Record<string, unknown>) => ({
    tenant,
    settings: { site: { doctorPhotoUrl: DEMO_DOCTOR_PHOTO.webp } },
    doctors: [{ id: 'doctor-demo', fullName: 'Dra. Blanca Carranza', photoUrl: DEMO_DOCTOR_PHOTO.jpg }],
    services: [], clinics: [], businessHours: [],
  }) as never;

  it('foto de la Dra. no se borra con slug ginecologia/isDemo=false ni por identidad', () => {
    const real = normalizeSite(payloadConFoto(
      { id: 'tenant-demo', slug: 'ginecologia', name: 'Ginecología Integral Gto', isDemo: false },
    ));
    expect(real.doctorPhotoUrl).toBe(DEMO_DOCTOR_PHOTO.webp);
    expect(real.doctors[0]?.photoUrl).toBe(DEMO_DOCTOR_PHOTO.jpg);
    expect(real.isDemo).toBe(false);
    // Identidad interna manda aunque el slug cambie otra vez.
    expect(normalizeSite(payloadConFoto(
      { id: 'tenant-demo', slug: 'otro-slug', isDemo: false },
    )).doctorPhotoUrl).toBe(DEMO_DOCTOR_PHOTO.webp);
    // Otro tenant: sigue siendo foto ajena.
    expect(normalizeSite(payloadConFoto(
      { id: 'tenant-otra', slug: 'otra-clinica', isDemo: false },
    )).doctorPhotoUrl).toBe('');
    expect(isBlancaTenant({ id: 'x', slug: 'ginecologia' })).toBe(true);
    expect(isBlancaTenant({ id: 'x', slug: 'otra-clinica' })).toBe(false);
  });

  it('front deriva el slug del hostname; workers.dev conserva default demo', () => {
    expect(resolvePublicTenantSlug('ginecologia.recepcionmedica.com', '?tenant=demo'))
      .toBe('ginecologia');
    expect(resolvePublicTenantSlug('otra.recepcionmedica.com', '')).toBe('otra');
    expect(resolvePublicTenantSlug('ginecologia.localhost', '')).toBe('ginecologia');
    expect(resolvePublicTenantSlug('app.recepcionmedica.com', '?tenant=ginecologia'))
      .toBe('ginecologia');
    expect(resolvePublicTenantSlug('pandito-medical-ai.pandito-mx.workers.dev', ''))
      .toBe('demo');
    expect(resolvePublicTenantSlug('localhost', '?tenant=ginecologia'))
      .toBe('ginecologia');
    expect(publicApp).toContain('resolvePublicTenantSlug(location.hostname, location.search)');
  });

  it('banner DEMO no se muestra en carga sin conocer isDemo', () => {
    const loading = publicApp.slice(
      publicApp.indexOf('Carga sin banner DEMO'),
      publicApp.indexOf('const doctor = site.doctors[0]'),
    );
    expect(loading).not.toContain('<DemoBanner');
    // Enlace inválido/error sin datos en producción NO muestra demo:
    // solo isDemo=true explícito (P0 Pandito 2026-12-15).
    expect(manageView).toContain('const showDemoBanner = tenantIsDemo === true || tenantIsDemo === 1;');
    expect(manageView).not.toContain(': !!error;');
  });

  it('workers.dev sin slug demo cae al único tenant activo (slug real)', async () => {
    const db = new FakeDb();
    wireSite(db, {
      tenantMissing: true,
      siteSettings: { clinicName: 'Ginecología Integral Gto' },
    });
    const origAll = db.allHandler!;
    db.allHandler = (sql, binds) => (sql.includes('FROM tenants')
      ? [{
          id: 'tenant-demo', slug: 'ginecologia', name: 'Ginecología Integral Gto',
          status: 'active', timezone: 'America/Mexico_City', is_demo: 0,
        }]
      : origAll(sql, binds));
    const env = { DB: db.asD1(), ...DEMO_ENV } as never;
    const res = await publicRouter.request(
      'https://pandito-medical-ai.pandito-mx.workers.dev/site?tenant=demo', {}, env,
    );
    const body = await res.json() as Record<string, any>;
    expect(res.status).toBe(200);
    expect(body.tenant.slug).toBe('ginecologia');
    expect(body.tenant.isDemo).toBe(false);
  });

  it('workers.dev con varios tenants no adivina: 404 si demo no existe', async () => {
    const db = new FakeDb();
    wireSite(db, { tenantMissing: true, siteSettings: { clinicName: 'X' } });
    const origAll = db.allHandler!;
    db.allHandler = (sql, binds) => (sql.includes('FROM tenants')
      ? [
          { id: 't1', slug: 'ginecologia', name: 'A', status: 'active', timezone: 'America/Mexico_City', is_demo: 0 },
          { id: 't2', slug: 'otra', name: 'B', status: 'active', timezone: 'America/Mexico_City', is_demo: 0 },
        ]
      : origAll(sql, binds));
    const env = { DB: db.asD1(), ...DEMO_ENV } as never;
    const res = await publicRouter.request(
      'https://pandito-medical-ai.pandito-mx.workers.dev/site?tenant=demo', {}, env,
    );
    expect(res.status).toBe(404);
  });

  it('payload manage incluye tenant.isDemo (real false, demo true)', async () => {
    const dbReal = new FakeDb();
    wireManage(dbReal, {
      siteSettings: { address: 'Plaza Ejemplo 20' },
      tenantSlug: 'ginecologia', tenantIsDemo: 0,
    });
    const real = await apiGet(dbReal, `/manage/${'t'.repeat(32)}`);
    expect(real.status).toBe(200);
    expect(real.body.tenant).toMatchObject({ slug: 'ginecologia', isDemo: false });

    const dbDemo = new FakeDb();
    wireManage(dbDemo, { siteSettings: { address: 'Plaza Ejemplo 20' } });
    const demo = await apiGet(dbDemo, `/manage/${'t'.repeat(32)}`);
    expect(demo.body.tenant).toMatchObject({ slug: 'demo', isDemo: true });
  });
});
