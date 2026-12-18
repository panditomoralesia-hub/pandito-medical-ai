// QA consistencia de precio — chequeo ginecológico completo.
// Datos confirmados por Pandito (2026-12-07): $1,200 MXN = 120000 centavos,
// precio PERMANENTE (sin vigencia, sin escasez, sin cuenta regresiva),
// duración 40 min, consulta lunes a viernes 16:40–20:40 (primera cita
// 16:40, última 20:00, 6 lugares/día). Editable en admin: si el admin
// cambia el precio, seed/src/KB-FAQ deben actualizarse juntos; esta prueba
// estática fija el valor confirmado para que ningún archivo se desvíe solo.
// Alcance: migrations/seed-demo.sql, src/** y docs/KB-FAQ.md.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const ROOT = process.cwd();
const SEED_PATH = join(ROOT, 'migrations', 'seed-demo.sql');
const KB_PATH = join(ROOT, 'docs', 'KB-FAQ.md');

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (['.ts', '.tsx'].includes(extname(name))) out.push(p);
  }
  return out;
}

const seed = readFileSync(SEED_PATH, 'utf8');
const kb = readFileSync(KB_PATH, 'utf8');
const srcFiles = walk(join(ROOT, 'src'));
const files: Array<{ path: string; rel: string; text: string }> = [
  { path: SEED_PATH, rel: 'migrations/seed-demo.sql', text: seed },
  { path: KB_PATH, rel: 'docs/KB-FAQ.md', text: kb },
  ...srcFiles.map((p) => ({ path: p, rel: relative(ROOT, p), text: readFileSync(p, 'utf8') })),
];

// Líneas que NO son copy para la paciente y por eso no cuentan como
// afirmación de vigencia/escasez ni como dato descartado vigente:
// - guardas de limpieza del seed (LIKE '%...%' / DELETE de filas viejas):
//   existen justamente para borrar datos descartados de DBs ya sembradas;
// - sanitizadores en src que interceptan/borran copy viejo de vigencia;
// - metadatos de etiquetas de la KB (no se leen a la paciente).
const isCleanupLine = (line: string) =>
  /LIKE\s+'%[^']*%'/i.test(line) ||
  /WHERE id = 'kb-vigencia'/.test(line) ||
  /\.replace\(\/[^/]*(vigencia|escasez)/i.test(line) ||
  /\/vigencia\/i\.test\(/.test(line) ||
  // Sanitizador stripScarcity (data.ts): su comentario y sus regex de
  // DETECCIÓN que filtran frases de vigencia/escasez no son copy para la
  // paciente; son justamente la defensa. Solo líneas de detector
  // (regex .test / RegExp armado), nunca una frase suelta entre comillas.
  /Quita frases de vigencia\/escasez/.test(line) ||
  /new RegExp\(\[[^\]]*(últimos lugares|ultimos lugares|tiempo limitado)/i.test(line) ||
  /!\/[^/]*(vigencia|escasez|cuenta regresiva|tiempo limitado|solo hoy|últimos lugares)[^/]*\/i\.test\(/i.test(line) ||
  /\/sin \(vigencia\|escasez\)[^/]*\/i\.test\(/.test(line) ||
  /^\s*-\s*\*\*Etiquetas:\*\*/.test(line);

// Negación específica y cercana al término, no cualquier "no/sin" en la
// línea: "No te pierdas, vigencia hasta el viernes" o "sin filas, solo
// hoy" no deben eximirse por traer una negación ajena (falso negativo
// anterior). La negación puede venir envuelta en la línea anterior (KB).
const SCARCITY_TERMS =
  'vigencia|vigente|escasez|cuenta regresiva|tiempo limitado|oferta limitada|promoci[óo]n limitada|[úu]ltimos?\\s+(lugares|cupos)|(?:cupos|lugares)\\s+limitados|fecha de t[ée]rmino|descuentos?';
const isNegatedContext = (prev: string, line: string): boolean =>
  new RegExp(
    `\\b(sin|nunca|jam[aá]s|prohibid\\w*|ni)\\b[^.!?]{0,80}\\b(?:${SCARCITY_TERMS})\\b`
    + `|\\bno\\s+(afirmar|afirmes|presentarlo|presentar|prometer|prometas|digas|decir|ofrecer|ofrezcas|metas|meter|presionar|tiene|hay)\\b[^.!?]{0,80}\\b(?:${SCARCITY_TERMS})\\b`,
    'i',
  ).test(`${prev} ${line}`);

interface Hit { where: string; label: string; line: string }
function scan(
  patterns: Array<{ label: string; re: RegExp; hard?: boolean }>,
  opts: { skipCommentsFor?: RegExp } = {},
): Hit[] {
  const hits: Hit[] = [];
  for (const f of files) {
    const lines = f.text.split('\n');
    lines.forEach((line, i) => {
      if (isCleanupLine(line)) return;
      const prev = lines[i - 1] ?? '';
      for (const { label, re, hard } of patterns) {
        if (!re.test(line)) continue;
        if (opts.skipCommentsFor?.test(label) && /^\s*(--|\/\/|\/\*|\*)/.test(line)) continue;
        if (!hard) {
          // Excepción pedida: frases que dicen "sin vigencia" (y equivalentes
          // negados: "nunca afirmes vigencia, escasez, cuenta regresiva…",
          // "no presentarlo como oferta por tiempo limitado…"). La negación
          // puede venir en la línea anterior si el texto está envuelto (KB).
          if (isNegatedContext(prev, line)) continue;
          // "vigente" ajeno al precio (versión/caché del service worker)
          // no es vigencia comercial: solo cuenta con contexto de
          // promoción/precio/chequeo o con fecha ("vigente hasta").
          if (label === 'vigente' && /enlace vigente/i.test(line)) continue;
          if (label === 'vigente' && !/promoci|precio|oferta|chequeo|\$|vigente\s+hasta/i.test(line)) continue;
          // Describir la limpieza de un dato viejo no es afirmarlo
          // ("quitar el sábado de ejemplo viejo").
          if (/\b(quitar|eliminar|borrar|remover)\b/i.test(line)) continue;
          // "vigente" permanente no es vigencia con fecha de término.
          if (label === 'vigente' && /siempre vigente|vigente sin fecha|vigente[^\n]*permanente|permanente[^\n]*vigente/i.test(line)) continue;
          // Pregunta de la FAQ ("¿tiene fecha de término?") no afirma nada;
          // la respuesta que sigue dice que no.
          if (label === 'fecha de término' && /¿[^?]*\?/.test(line)) continue;
        }
        hits.push({ where: `${f.rel}:${i + 1}`, label, line: line.trim().slice(0, 160) });
      }
    });
  }
  return hits;
}
const fmt = (hits: Hit[]) => hits.map((h) => `${h.where} [${h.label}] ${h.line}`).join('\n');

// Inclusiones exactas del flyer (Pandito 2026-12-07): ni una más, ni una menos.
const INCLUDES = [
  'consulta', 'Papanicolaou', 'ultrasonido pélvico', 'ultrasonido endovaginal',
  'revisión de mamas', 'detección de cáncer cérvico uterino', 'detección de cáncer ovárico',
];
const INCLUDES_TEXT =
  'consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico';
const srcText = (rel: string) => files.find((f) => f.rel === rel)?.text ?? '';
/** Strings entre comillas simples o dobles de un bloque de arreglo literal. */
const quotedStrings = (block: string | undefined) =>
  [...(block ?? '').matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2]);

describe('QA precio: chequeo $1,200 / 40 min en seed', () => {
  it('servicio estrella en seed: 120000 centavos, 40 min, sin buffer, activo, primero', () => {
    const row = seed.match(/'service-chequeo-completo'[\s\S]*?\n\s*120000,\s*40,\s*0,\s*0,\s*'#[0-9a-f]+',\s*1,\s*0\)/i);
    expect(
      row,
      'Seed: la fila service-chequeo-completo debe ser price_cents=120000, duration_minutes=40, buffers 0/0, is_active=1, sort_order=0',
    ).not.toBeNull();
  });

  it('seed site/ai-settings coinciden: priceCents 120000, $1,200 MXN, 40 min, permanente', () => {
    expect(seed.match(/"priceCents":\s*120000/g)?.length ?? 0, 'featuredService y mainOffer con priceCents 120000').toBeGreaterThanOrEqual(2);
    expect(seed).toContain('"priceLabel": "$1,200 MXN"');
    expect(seed).toContain('"pricePermanent": true');
    expect(seed).toContain('"durationMinutes": 40');
    expect(seed).toContain('"durationConfirmed": true');
    expect(seed).toContain('"hoursConfirmed": true');
    // Ningún priceCents distinto para el chequeo en el seed.
    const otros = [...seed.matchAll(/"priceCents":\s*(\d+)/g)].map((m) => m[1]).filter((v) => v !== '120000');
    expect(otros, `priceCents en seed distintos de 120000: ${otros.join(', ')}`).toEqual([]);
  });

  it('src/KB-FAQ coinciden: todo priceCents literal es 120000 y el precio citado es $1,200', () => {
    for (const f of files.filter((x) => x.rel.startsWith('src'))) {
      for (const m of f.text.matchAll(/priceCents:\s*([\d_]+)/g)) {
        expect(m[1].replace(/_/g, ''), `${f.rel}: priceCents literal debe ser 120000`).toBe('120000');
      }
      for (const m of f.text.matchAll(/CHEQUEO_CENTS\s*=\s*([\d_]+)/g)) {
        expect(m[1].replace(/_/g, ''), `${f.rel}: CHEQUEO_CENTS debe ser 120000`).toBe('120000');
      }
    }
    // Precios distinguidos (Pandito 2026-12-15): paquete/chequeo $1,200
    // y consulta sola $1,000; ningún otro monto en la KB.
    const montosKb = [...kb.matchAll(/\$[\d,]+(?:\.\d{2})?/g)].map((m) => m[0])
      .filter((v) => v !== '$1,200' && v !== '$1,000');
    expect(kb).toMatch(/consulta sola[^\n]*\$1,000/i);
    expect(montosKb, `Montos en docs/KB-FAQ.md distintos de $1,200: ${montosKb.join(', ')}`).toEqual([]);
    expect(kb).toMatch(/\$1,200 MXN[^\n]*permanente|permanente[^\n]*\$1,200/i);
    expect(kb).toMatch(/40 minutos/);
  });

  it('inclusiones exactas (7) en seed: servicio, featuredService, mainOffer, FAQ y KB', () => {
    // Descripción pública del servicio y respuestas que listan inclusiones.
    expect(seed).toContain(`Incluye: ${INCLUDES_TEXT}.`);
    expect(seed).toContain(`Incluye ${INCLUDES_TEXT}.`);
    expect(seed).toContain(`inclusiones exactas (${INCLUDES_TEXT})`);
    // Arreglos estructurados: featuredService (site) y mainOffer (ai-settings).
    const featured = seed.match(/"featuredService": \{[\s\S]*?"includes": \[([^\]]*)\]/);
    expect(quotedStrings(featured?.[1]), 'seed featuredService.includes exactas').toEqual(INCLUDES);
    const mainOffer = seed.match(/"mainOffer": \{[\s\S]*?"includes": \[([\s\S]*?)\]/);
    expect(quotedStrings(mainOffer?.[1]), 'seed mainOffer.includes exactas').toEqual(INCLUDES);
  });

  it('inclusiones exactas (7) en src: fallback público, editor y respuesta rápida', () => {
    const data = srcText('src/public/data.ts');
    const fallbackIncludes = data.match(/includes: \[([^\]]*)\]/);
    expect(quotedStrings(fallbackIncludes?.[1]), 'data.ts FALLBACK featuredService.includes exactas').toEqual(INCLUDES);
    expect(data).toContain(`Incluye: ${INCLUDES_TEXT}.`);
    expect(data).toContain(`incluye: ${INCLUDES_TEXT}, con la Dra. Blanca Carranza`);
    const editor = srcText('src/admin/views/SiteEditor.tsx');
    const editorIncludes = editor.match(/INCLUDES_DEFAULT = \[([\s\S]*?)\];/);
    expect(quotedStrings(editorIncludes?.[1]), 'SiteEditor INCLUDES_DEFAULT exactas').toEqual(INCLUDES);
    expect(editor).toContain(`Incluye ${INCLUDES_TEXT}.`);
    expect(srcText('src/admin/views/Conversations.tsx')).toContain('buildQuickReplies'); // inclusiones derivadas de /meta, ya no fijas
  });

  it('primer servicio y único activo en seed; KB del chequeo también primero', () => {
    const block = seed.match(/INSERT OR IGNORE INTO services[\s\S]*?;\n/);
    expect(block, 'Falta el INSERT de services en seed-demo.sql').not.toBeNull();
    const rows = [...block![0].matchAll(
      /\('([^']+)', 'tenant-demo'[\s\S]*?,\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*'#[0-9a-f]+',\s*(\d),\s*(\d)\)/g,
    )].map((m) => ({
      id: m[1], priceCents: Number(m[2]), duration: Number(m[3]),
      isActive: Number(m[6]), sortOrder: Number(m[7]),
    }));
    expect(rows.length, `Filas de services parseadas: ${JSON.stringify(rows)}`).toBeGreaterThanOrEqual(5);
    expect(rows[0], 'El chequeo debe ser la primera fila de services').toMatchObject({
      id: 'service-chequeo-completo', priceCents: 120000, duration: 40, isActive: 1, sortOrder: 0,
    });
    expect(rows.filter((r) => r.isActive === 1).map((r) => r.id), 'Único servicio activo: el chequeo')
      .toEqual(['service-chequeo-completo']);
    expect(Math.min(...rows.map((r) => r.sortOrder))).toBe(0);
    expect(rows.filter((r) => r.sortOrder === 0).map((r) => r.id), 'sort_order 0 único: el chequeo')
      .toEqual(['service-chequeo-completo']);
    // La primera entrada de la KB sembrada es el chequeo (sort_order 0).
    const kbFirst = seed.match(/INSERT INTO knowledge_base[\s\S]*?VALUES\s*\('([^']+)'/);
    expect(kbFirst?.[1], 'Primera fila de knowledge_base: kb-chequeo-completo').toBe('kb-chequeo-completo');
    expect(seed).toMatch(/'kb-chequeo-completo'[\s\S]*?,\s*1,\s*0\)/);
  });

  it('primer servicio en src: fallback, destacado por defecto y estrella primero', () => {
    const data = srcText('src/public/data.ts');
    // Sin API, el único servicio del fallback es el chequeo, 40 min / 120000.
    expect(data).toMatch(/services: \[\{\s*\n\s*id: 'service-chequeo-completo'/);
    expect(data).toContain('durationMinutes: 40, priceCents: 120000, active: 1');
    // El destacado se resuelve por id de featuredService y, si no, por "chequeo".
    expect(data).toMatch(/services\.find\(sv => sv\.id === str\(featRaw\?\.id\)\)\s*\n\s*\?\? services\.find\(sv => \/chequeo\/i\.test\(sv\.name\)\)/);
    // Reserva y página pública preseleccionan el destacado y lo listan primero.
    expect(srcText('src/public/BookingFlow.tsx')).toContain('validInitial ?? site.featured?.id ?? site.services[0]?.id');
    const pub = srcText('src/public/PublicApp.tsx');
    expect(pub).toContain('site.featured?.id || site.services[0]?.id');
    expect(pub).toMatch(/\[\.\.\.site\.services\]\.sort\(\(a, b\) => \(b\.id === star\?\.id \? 1 : 0\) - \(a\.id === star\?\.id \? 1 : 0\)\)/);
  });

  it('todo monto citado junto a chequeo/promoción es $1,200 y permanente visible en src', () => {
    const malos: string[] = [];
    // También worker/: el prompt/fallback de DeepSeek cita el precio y un
    // monto distinto ahí llegaría a la paciente por Messenger aunque
    // seed/src/KB coincidan (hueco anterior: scan solo seed/src/KB).
    const workerFiles = walk(join(ROOT, 'worker')).map((p) => ({
      path: p, rel: relative(ROOT, p), text: readFileSync(p, 'utf8'),
    }));
    for (const f of [...files.filter((x) => x.rel === 'migrations/seed-demo.sql' || x.rel.startsWith('src')), ...workerFiles]) {
      f.text.split('\n').forEach((line, i) => {
        if (!/chequeo|promoci/i.test(line)) return;
        for (const m of line.matchAll(/\$\d(?:[\d,]*\d)?(?:\.\d{2})?/g)) {
          // '$0' es solo el fallback de formato en la vista previa del editor.
          // Un monto tras "máximo/tope" es el límite de validación del
          // admin ($1,000,000), no el precio citado del chequeo.
          const before = line.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0);
          if (/m[áa]ximo|tope/i.test(before)) continue;
          // $1,000 solo como consulta sola distinguida en la misma línea.
          if (m[0] === '$1,000' && /consulta sola/i.test(line)) continue;
          // $2,500 en brand.ts es la suscripción de Recepcion Medica
          // (secretaria virtual por consultorio), no el chequeo; la
          // línea SEO minificada también menciona «chequeo».
          if (m[0] === '$2,500' && f.rel === 'worker/routes/brand.ts') continue;
          if (m[0] !== '$1,200' && m[0] !== '$0') malos.push(`${f.rel}:${i + 1} ${m[0]} ${line.trim().slice(0, 120)}`);
        }
        for (const m of line.matchAll(/amountPesos:\s*'(\d+)'/g)) {
          if (m[1] !== '1200') malos.push(`${f.rel}:${i + 1} amountPesos=${m[1]}`);
        }
      });
    }
    expect(malos, `Montos del chequeo distintos de $1,200:\n${malos.join('\n')}`).toEqual([]);
    // Permanente dicho al público y nunca apagado en datos estructurados.
    expect(srcText('src/public/PublicApp.tsx')).toContain('MXN · precio permanente');
    expect(srcText('src/public/BookingFlow.tsx')).toContain('MXN · precio permanente');
    expect(srcText('src/public/data.ts')).toContain('Precio permanente: $1,200 MXN');
    for (const f of files.filter((x) => x.rel === 'migrations/seed-demo.sql' || x.rel.startsWith('src'))) {
      expect(f.text, `${f.rel}: pricePermanent nunca en false`).not.toMatch(/pricePermanent["']?\s*:\s*false/);
      for (const m of f.text.matchAll(/durationMinutes:\s*(\d+)/g)) {
        expect(m[1], `${f.rel}: durationMinutes literal debe ser 40`).toBe('40');
      }
    }
  });
});

describe('QA precio: business_hours lun–vie 16:40–20:40', () => {
  it('seed inserta exactamente lun–vie (1–5) 16:40–20:40, sin sábado ni domingo', () => {
    const block = seed.match(/INSERT OR IGNORE INTO business_hours[\s\S]*?;/);
    expect(block, 'Falta el INSERT de business_hours en seed-demo.sql').not.toBeNull();
    const rows = [...block![0].matchAll(/\(\s*'[^']+',\s*'[^']+',\s*'[^']+',\s*NULL,\s*(\d),\s*'(\d{2}:\d{2})',\s*'(\d{2}:\d{2})'\)/g)]
      .map((m) => ({ day: Number(m[1]), open: m[2], close: m[3] }));
    expect(
      rows,
      `business_hours debe ser días 1–5, 16:40–20:40; encontrado: ${JSON.stringify(rows)}`,
    ).toEqual([1, 2, 3, 4, 5].map((day) => ({ day, open: '16:40', close: '20:40' })));
    // 16:40–20:40 a 40 min = 6 lugares; último inicio 20:00.
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    expect((mins('20:40') - mins('16:40')) / 40).toBe(6);
    expect(mins('20:40') - 40).toBe(mins('20:00'));
  });

  it('inicios confirmados 16:40/17:20/18:00/18:40/19:20/20:00 en seed y KB-FAQ', () => {
    for (const t of ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00']) {
      expect(seed, `Seed ai-settings schedule debe incluir inicio ${t}`).toContain(`"${t}"`);
    }
    expect(kb).toMatch(/4:40 p\. m\., 5:20 p\. m\.,\s*\n?\s*6:00 p\. m\., 6:40 p\. m\., 7:20 p\. m\. y 8:00 p\. m\./);
    expect(kb).toMatch(/lunes a viernes/i);
  });
});

describe('QA precio: sin vigencia / escasez / cuenta regresiva', () => {
  it('ninguna afirmación de vigencia, escasez o cuenta regresiva en seed/src/KB-FAQ', () => {
    const hits = scan([
      { label: 'vigencia', re: /\bvigencia\b/i },
      { label: 'vigente', re: /\bvigente\b/i },
      { label: 'escasez', re: /\bescasez\b/i },
      { label: 'cuenta regresiva', re: /cuenta regresiva|countdown/i },
      { label: 'tiempo limitado', re: /tiempo limitado|oferta limitada|promoci[óo]n limitada/i },
      { label: 'últimos lugares', re: /[úu]ltimos?\s+(lugares|cupos)/i },
      { label: 'cupos limitados', re: /(cupos|lugares)\s+limitados/i },
      { label: 'fecha de término', re: /fecha de t[ée]rmino/i },
      { label: 'descuento', re: /\bdescuentos?\b/i },
      // Urgencia dura: no se salva con una negación en la misma frase
      // ("no te quedes sin tu lugar" sigue siendo escasez).
      { label: 'solo hoy', re: /solo hoy|solamente hoy/i, hard: true },
      { label: 'solo esta semana/mes', re: /solo (esta semana|este mes)|solamente (esta semana|este mes)/i, hard: true },
      { label: 'hasta agotar', re: /hasta agotar/i, hard: true },
      { label: 'quedan pocos', re: /quedan pocos|no te quedes sin/i, hard: true },
      { label: 'quedan N lugares', re: /quedan\s+\d+\s+(lugares|cupos)/i, hard: true },
      { label: 'cupo/lugar limitado', re: /(cupo|lugar)\s+limitado|[úu]ltimo\s+cupo/i, hard: true },
      { label: 'promoción vence', re: /(promoci[óo]n|precio|oferta)\s+vence|fecha l[íi]mite de la promoci[óo]n/i, hard: true },
      { label: 'vigencia con fecha', re: /vigencia\s+(hasta|del|de la promoci[óo]n)|v[áa]lid[oa]\s+hasta/i, hard: true },
    ]);
    expect(
      hits,
      `Precio permanente sin vigencia/escasez/cuenta regresiva; solo se permiten frases negadas ("sin vigencia", "nunca afirmes…"):\n${fmt(hits)}`,
    ).toEqual([]);
  });
});

describe('QA precio: sin datos descartados', () => {
  it('sin vigencia/horario/duración provisionales ni placeholders viejos', () => {
    const hits = scan(
      [
        // Distancia corta y sin cruzar oración: la línea larga de rules del
        // seed menciona vigencia (negada) y, oraciones después, datos por
        // confirmar legítimos (cédula, teléfono…).
        { label: 'vigencia por confirmar', re: /vigencia[^.\n]{0,60}por confirmar/i, hard: true },
        { label: 'horas por confirmar', re: /horas exactas est[áa]n por confirmar|horarios? por confirmar con el consultorio/i, hard: true },
        { label: 'duración provisional', re: /durationMinutesProvisional|duraci[óo]n[^\n]*provisional|\d+\s*min[^\n]*provisional/i, hard: true },
        { label: 'chequeo 60 min', re: /chequeo[^\n]*\b60\s*min/i, hard: true },
        { label: 'horas de ejemplo', re: /las horas mostradas son de ejemplo/i, hard: true },
        // Placeholder viejo como VALOR de doctorName; la etiqueta admin
        // "Nombre de la doctora" en SiteEditor es legítima.
        { label: 'placeholder doctora', re: /doctorName["']?\s*[:=]\s*["']nombre de la doctora["']/i, hard: true },
        { label: 'confirmado en falso', re: /"(hoursConfirmed|durationConfirmed)":\s*false|(hoursConfirmed|durationConfirmed):\s*false/, hard: true },
      ],
      // El comentario del seed que enumera placeholders viejos no es dato vivo;
      // el resto de patrones sí cuentan también en comentarios (describen el seed).
      { skipCommentsFor: /placeholder doctora/ },
    );
    expect(
      hits,
      `Datos descartados el 2026-12-07 (precio permanente, 40 min, lun–vie 16:40–20:40 confirmados):\n${fmt(hits)}`,
    ).toEqual([]);
  });

  it('sin filas descartadas insertadas: kb-vigencia ni sábado de ejemplo', () => {
    expect(seed, "No insertar la entrada kb-vigencia (solo puede aparecer en el DELETE de limpieza)").not.toMatch(/\(\s*'kb-vigencia'\s*,/);
    expect(seed, 'No insertar business_hours de sábado/domingo (bh-demo-6-am solo en el DELETE de limpieza)').not.toMatch(/\(\s*'bh-demo-[06][^']*'\s*,[^)]*,\s*[06]\s*,/);
    const hits = scan([{ label: 'consulta fin de semana', re: /de lunes a s[áa]bado|lunes a domingo|consulta[^\n]*\b(s[áa]bado|domingo)\b/i }]);
    expect(hits, `Consulta solo lunes a viernes:\n${fmt(hits)}`).toEqual([]);
  });
});
