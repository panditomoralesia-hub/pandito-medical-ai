#!/usr/bin/env node
/**
 * Smoke post-deploy de la landing de marca Recepcion Medica.
 *
 * Solo lectura (GET), sin credenciales ni PII: verifica en vivo que
 * raíz y www sirven la landing de marca (no la SPA demo ni el
 * consultorio), que las páginas legales titulan Recepcion Medica sin
 * «Demo», que logo/favicon/manifest son de la marca (no del
 * consultorio demo) y que el CSS móvil trae header con wrap,
 * objetivos táctiles >=44px y tabla legal con scroll horizontal.
 *
 * Uso (tras desplegar):
 *   node scripts/smoke-brand.mjs
 *   node scripts/smoke-brand.mjs --base https://recepcionmedica.com \
 *     --www-base https://www.recepcionmedica.com
 *   node scripts/smoke-brand.mjs --base http://www.localhost:8787 \
 *     --www-base http://www.localhost:8787   # wrangler dev local
 *   node scripts/smoke-brand.mjs self-test  # sintético, sin red
 *
 * Env: BRAND_SMOKE_BASE, BRAND_SMOKE_WWW_BASE, BRAND_SMOKE_TIMEOUT_MS.
 * Salida: un paso por línea (✓/✗) + resumen. Exit 0 si todo pasa,
 * 1 si falla un paso, 2 si el uso es inválido. No imprime cuerpos de
 * página: solo títulos/H1 públicos de marca y códigos de estado.
 *
 * Nota: las comprobaciones de CSS móvil son marcadores estáticos
 * (wrap/táctiles/tabla); no sustituyen la revisión visual a 360px.
 */
import { fileURLToPath } from 'node:url';

export const EXPECTED = {
  brandTitle: 'Recepcion Medica · Secretaria IA para consultorios',
  brandH1: 'La secretaria con inteligencia artificial para tu consultorio',
  legal: [
    ['/privacidad', 'Aviso de privacidad'],
    ['/terminos', 'Términos del servicio'],
    ['/eliminar-datos', 'Eliminar mis datos'],
  ],
  manifestName: 'Recepcion Medica',
};

const DEFAULT_BASE = 'https://recepcionmedica.com';
const DEFAULT_WWW_BASE = 'https://www.recepcionmedica.com';

/* ---------------- utilidades HTML/CSS (puras) ---------------- */

export function stripTags(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? stripTags(m[1]) : null;
}

export function extractH1s(html) {
  return [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) =>
    stripTags(m[1]),
  );
}

/** href del primer <link rel="...token...">, o null. */
export function linkHref(html, relToken) {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = tag.match(/\brel\s*=\s*"([^"]*)"/i)?.[1] ?? '';
    if (rel.toLowerCase().split(/\s+/).includes(relToken)) {
      return tag.match(/\bhref\s*=\s*"([^"]*)"/i)?.[1] ?? null;
    }
  }
  return null;
}

/** HTML interior del ancla .logo (marca en header/nav), o null. */
export function logoAnchor(html) {
  const m = html.match(
    /<a\b[^>]*\bclass\s*=\s*"[^"]*\blogo\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i,
  );
  return m ? m[1] : null;
}

function styleText(html) {
  return [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1])
    .join('\n');
}

/** Reglas CSS cuyo selector contiene `needle`: cuerpos concatenados. */
function rulesFor(css, needle) {
  const bodies = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].includes(needle)) bodies.push(m[2]);
  }
  return bodies.join(';');
}

function pxValue(raw) {
  const m = String(raw).trim().match(/^([\d.]+)(px|rem|em)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'px' ? n : n * 16;
}

/** ¿La regla da un objetivo táctil >=44px de alto? */
export function touchOk(ruleBody) {
  const minH = ruleBody.match(/min-height\s*:\s*([^;]+)/i)?.[1];
  if (minH && (pxValue(minH) ?? 0) >= 44) return true;
  const pad = ruleBody.match(/(?:^|;)\s*padding\s*:\s*([^;]+)/i)?.[1];
  if (pad) {
    const parts = pad.trim().split(/\s+/);
    const vertical = pxValue(parts[0]) ?? 0;
    // padding vertical >=12px + línea de texto ~20px ≈ 44px.
    if (vertical >= 12) return true;
  }
  const padBlock = ruleBody.match(/padding-block\s*:\s*([^;]+)/i)?.[1];
  if (padBlock && (pxValue(padBlock.trim().split(/\s+/)[0]) ?? 0) >= 12) {
    return true;
  }
  return false;
}

/**
 * Comprobaciones estáticas de una página de marca/legal.
 * Devuelve lista de fallos (vacía = pasa). `kind`: 'brand' | 'legal'.
 */
export function checkPageHtml(html, { kind, title, h1 }) {
  const fails = [];
  const css = styleText(html);

  if (extractTitle(html) !== title) {
    fails.push(`título != «${title}» (visto: «${extractTitle(html) ?? '∅'}»)`);
  }
  const h1s = extractH1s(html);
  if (h1s.length !== 1 || h1s[0] !== h1) {
    fails.push(`H1 único exacto != «${h1}» (vistos: ${h1s.length})`);
  }
  if (/\bdemo\b/i.test(html)) fails.push('contiene la palabra «demo»');
  if (!/<meta[^>]+name="viewport"[^>]+width=device-width/i.test(html)) {
    fails.push('sin meta viewport width=device-width');
  }

  // Logo de marca: ancla .logo con texto y marca gráfica (img o svg).
  const logo = logoAnchor(html);
  if (!logo) {
    fails.push('sin ancla .logo');
  } else {
    if (!stripTags(logo).includes('Recepcion')) {
      fails.push('.logo sin texto Recepcion Medica');
    }
    const img = logo.match(/<img\b[^>]*>/i)?.[0];
    if (!img && !/<svg\b/i.test(logo)) {
      fails.push('.logo sin marca gráfica (<img> o <svg> inline)');
    }
    if (img && !/alt\s*=\s*"[^"]*Recepcion Medica/i.test(img)) {
      fails.push('img del logo sin alt «Recepcion Medica»');
    }
  }

  // Favicon + manifest + apple-touch enlazados desde la página.
  if (!linkHref(html, 'icon')) fails.push('sin <link rel="icon"> (favicon)');
  if (!linkHref(html, 'manifest')) fails.push('sin <link rel="manifest">');
  if (!linkHref(html, 'apple-touch-icon')) {
    fails.push('sin <link rel="apple-touch-icon">');
  }

  // Móvil: header/nav con wrap y enlaces táctiles >=44px.
  const headerRule = rulesFor(css, 'header');
  const navRule = rulesFor(css, 'nav');
  if (!/flex-wrap\s*:\s*wrap/i.test(headerRule + navRule)) {
    fails.push('header/nav sin flex-wrap:wrap (móvil puede desbordar)');
  }
  if (!touchOk(rulesFor(css, 'nav a'))) {
    fails.push('nav a sin objetivo táctil >=44px (min-height/padding)');
  }
  if (kind === 'brand' && !touchOk(rulesFor(css, 'footer a'))) {
    fails.push('footer a sin objetivo táctil >=44px');
  }

  // Tabla legal: scroll horizontal propio + corte de palabras largas
  // (scopes de Google, correos) para no desbordar a 360px.
  if (kind === 'legal' && /<table\b/i.test(html)) {
    if (!/overflow-x\s*:\s*(auto|scroll)/i.test(css)) {
      fails.push('tabla legal sin overflow-x:auto (scroll propio)');
    }
    if (!/(overflow-wrap|word-break)\s*:/i.test(css)) {
      fails.push('tabla legal sin overflow-wrap/word-break');
    }
  }
  return fails;
}

/** Manifest de marca: identidad Recepcion Medica, cero demo/consultorio. */
export function checkManifest(raw) {
  const fails = [];
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch {
    return ['manifest no es JSON válido'];
  }
  if (manifest.name !== EXPECTED.manifestName) {
    fails.push(`manifest.name != «${EXPECTED.manifestName}»`);
  }
  if (!String(manifest.short_name ?? '').includes('Recepcion')) {
    fails.push('manifest.short_name sin «Recepcion»');
  }
  if (/\bdemo\b/i.test(raw)) fails.push('manifest contiene «demo»');
  if (/ginecolog|blanca carranza/i.test(raw)) {
    fails.push('manifest con identidad del consultorio, no de la marca');
  }
  if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
    fails.push('manifest sin icons');
  }
  return fails;
}

/** Favicon SVG de marca: se nombra Recepcion Medica, no el proyecto. */
export function checkFaviconSvg(svg) {
  const fails = [];
  if (!/<svg\b/i.test(svg)) fails.push('favicon no es SVG');
  if (!/recepcion medica/i.test(svg)) {
    fails.push('favicon SVG sin «Recepcion Medica» en title/aria-label');
  }
  if (/pandito|ginecolog|\bdemo\b/i.test(svg)) {
    fails.push('favicon SVG con identidad ajena (PANDITO/consultorio/demo)');
  }
  return fails;
}

/* ---------------- red (solo GET) ---------------- */

async function get(url, timeoutMs) {
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'text/html,application/json,image/*,*/*' },
  });
  return { res, body: await res.text() };
}

export async function runSmoke({ base, wwwBase, timeoutMs, log = console.log }) {
  let passed = 0;
  let total = 0;
  const step = (name, fails) => {
    total += 1;
    if (fails.length === 0) {
      passed += 1;
      log(`✓ ${name}`);
    } else {
      log(`✗ ${name}: ${fails.join(' · ')}`);
    }
  };
  const page = async (name, url, opts) => {
    try {
      const { res, body } = await get(url, timeoutMs);
      const fails = [];
      if (res.status !== 200) fails.push(`HTTP ${res.status}`);
      if (!(res.headers.get('content-type') ?? '').includes('text/html')) {
        fails.push(`content-type ${res.headers.get('content-type') ?? '∅'}`);
      }
      const csp = res.headers.get('content-security-policy') ?? '';
      if (!csp.includes("frame-ancestors 'none'")) {
        fails.push('CSP sin frame-ancestors none');
      }
      // Si el logo es <img> propio, la CSP no puede seguir en img-src none.
      const logo = logoAnchor(body) ?? '';
      if (/<img\b/i.test(logo) && /img-src\s+'none'/i.test(csp)) {
        fails.push("logo <img> bloqueado por CSP img-src 'none'");
      }
      fails.push(...checkPageHtml(body, opts));
      step(name, fails);
      return body;
    } catch (err) {
      step(name, [`sin respuesta (${err?.name ?? 'error'})`]);
      return '';
    }
  };

  const brandOpts = { kind: 'brand', title: EXPECTED.brandTitle, h1: EXPECTED.brandH1 };
  const rootHtml = await page('raíz / landing de marca', `${base}/`, brandOpts);
  await page('raíz /index.html landing de marca', `${base}/index.html`, brandOpts);
  await page('www / landing de marca', `${wwwBase}/`, brandOpts);
  for (const [path, name] of EXPECTED.legal) {
    await page(`legal ${path}`, `${base}${path}`, {
      kind: 'legal',
      title: `${name} · Recepcion Medica`,
      h1: name,
    });
  }
  await page('www legal /privacidad', `${wwwBase}/privacidad`, {
    kind: 'legal',
    title: 'Aviso de privacidad · Recepcion Medica',
    h1: 'Aviso de privacidad',
  });

  // Manifest en host de marca (raíz y www): identidad de marca.
  for (const [label, origin] of [['raíz', base], ['www', wwwBase]]) {
    try {
      const { res, body } = await get(`${origin}/manifest.webmanifest`, timeoutMs);
      const fails = res.status === 200 ? checkManifest(body) : [`HTTP ${res.status}`];
      if (res.status === 200 && fails.length === 0) {
        const icons = JSON.parse(body).icons ?? [];
        for (const icon of icons.slice(0, 4)) {
          const iconUrl = new URL(icon.src, `${origin}/`).toString();
          const { res: iconRes } = await get(iconUrl, timeoutMs);
          if (iconRes.status !== 200) fails.push(`icono ${icon.src} HTTP ${iconRes.status}`);
          if (!(iconRes.headers.get('content-type') ?? '').startsWith('image/')) {
            fails.push(`icono ${icon.src} no es imagen`);
          }
        }
      }
      step(`${label} /manifest.webmanifest de marca + iconos`, fails);
    } catch (err) {
      step(`${label} /manifest.webmanifest de marca + iconos`, [
        `sin respuesta (${err?.name ?? 'error'})`,
      ]);
    }
  }

  // Favicon enlazado desde la landing y /favicon.svg directo.
  const iconHref = linkHref(rootHtml, 'icon') ?? '/favicon.svg';
  for (const [label, url] of [
    ['favicon enlazado en landing', new URL(iconHref, `${base}/`).toString()],
    ['raíz /favicon.svg', `${base}/favicon.svg`],
    ['www /favicon.svg', `${wwwBase}/favicon.svg`],
  ]) {
    try {
      const { res, body } = await get(url, timeoutMs);
      const fails = [];
      if (res.status !== 200) fails.push(`HTTP ${res.status}`);
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.startsWith('image/')) fails.push(`content-type ${ct || '∅'} no es imagen`);
      if (ct.includes('svg') || url.endsWith('.svg')) fails.push(...checkFaviconSvg(body));
      step(label, fails);
    } catch (err) {
      step(label, [`sin respuesta (${err?.name ?? 'error'})`]);
    }
  }

  log(`SMOKE BRAND: ${passed}/${total}`);
  return passed === total ? 0 : 1;
}

/* ---------------- self-test sintético (sin red) ---------------- */

const GOOD_BRAND = `<!doctype html><html lang="es-MX"><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${EXPECTED.brandTitle}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<style>header{display:flex;flex-wrap:wrap}nav{display:flex;flex-wrap:wrap}
nav a{min-height:44px;display:inline-flex;align-items:center}
footer a{padding:.75rem .25rem;display:inline-block}</style></head><body>
<header><a class="logo" href="/"><img src="/icons/icon.svg" alt="Recepcion Medica">Recepcion Medica</a>
<nav><a href="/privacidad">Privacidad</a></nav></header>
<main><h1>${EXPECTED.brandH1}</h1></main>
<footer><a href="/terminos">Términos</a></footer></body></html>`;

const GOOD_LEGAL = `<!doctype html><html lang="es-MX"><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aviso de privacidad · Recepcion Medica</title>
<link rel="icon" href="/favicon.svg"><link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<style>nav{display:flex;flex-wrap:wrap}nav a{min-height:44px}
.tabla{overflow-x:auto}td{overflow-wrap:anywhere}</style></head><body>
<main><nav><a class="logo" href="/"><svg aria-label="Recepcion Medica"></svg>Recepcion Medica</a>
<a href="/">Inicio</a></nav><h1>Aviso de privacidad</h1>
<div class="tabla"><table><tr><td>Google</td></tr></table></div></main></body></html>`;

export function selfTest(log = console.log) {
  const cases = [
    ['landing buena pasa', checkPageHtml(GOOD_BRAND, {
      kind: 'brand', title: EXPECTED.brandTitle, h1: EXPECTED.brandH1,
    }).length === 0],
    ['legal buena pasa', checkPageHtml(GOOD_LEGAL, {
      kind: 'legal',
      title: 'Aviso de privacidad · Recepcion Medica',
      h1: 'Aviso de privacidad',
    }).length === 0],
    ['título demo se caza', checkPageHtml(
      GOOD_BRAND.replace(EXPECTED.brandTitle, 'Ginecología Integral Gto — Demo'),
      { kind: 'brand', title: EXPECTED.brandTitle, h1: EXPECTED.brandH1 },
    ).length >= 2],
    ['sin favicon/manifest/logo gráfico se caza', checkPageHtml(
      GOOD_BRAND
        .replace(/<link rel="(icon|manifest|apple-touch-icon)"[^>]*>/g, '')
        .replace(/<img[^>]*>/, ''),
      { kind: 'brand', title: EXPECTED.brandTitle, h1: EXPECTED.brandH1 },
    ).length >= 4],
    ['móvil sin wrap/táctiles se caza', checkPageHtml(
      GOOD_BRAND.replace(/flex-wrap:wrap/g, '').replace('min-height:44px', ''),
      { kind: 'brand', title: EXPECTED.brandTitle, h1: EXPECTED.brandH1 },
    ).length >= 2],
    ['tabla legal sin scroll se caza', checkPageHtml(
      GOOD_LEGAL.replace('overflow-x:auto', '').replace('overflow-wrap:anywhere', ''),
      {
        kind: 'legal',
        title: 'Aviso de privacidad · Recepcion Medica',
        h1: 'Aviso de privacidad',
      },
    ).length >= 2],
    ['manifest demo de consultorio se caza', checkManifest(JSON.stringify({
      name: 'Ginecología Integral Gto (demo)',
      short_name: 'Gineco Gto demo',
      description: 'Demo de agenda',
      icons: [{ src: '/icons/icon.svg' }],
    })).length >= 3],
    ['manifest de marca pasa', checkManifest(JSON.stringify({
      name: 'Recepcion Medica',
      short_name: 'Recepcion',
      description: 'Secretaria IA para consultorios',
      icons: [{ src: '/icons/icon-192.png' }],
    })).length === 0],
    ['favicon PANDITO se caza', checkFaviconSvg(
      '<svg aria-label="PANDITO MEDICAL AI"><title>PANDITO MEDICAL AI</title></svg>',
    ).length >= 2],
    ['favicon de marca pasa', checkFaviconSvg(
      '<svg aria-label="Recepcion Medica"><title>Recepcion Medica</title></svg>',
    ).length === 0],
  ];
  let passed = 0;
  for (const [name, ok] of cases) {
    if (ok) passed += 1;
    log(`${ok ? '✓' : '✗'} self-test: ${name}`);
  }
  log(`SELF-TEST ${passed === cases.length ? 'OK' : 'FALLO'}: ${passed}/${cases.length}`);
  return passed === cases.length ? 0 : 1;
}

/* ---------------- CLI ---------------- */

function parseArgs(argv) {
  const opts = {
    base: process.env.BRAND_SMOKE_BASE ?? DEFAULT_BASE,
    wwwBase: process.env.BRAND_SMOKE_WWW_BASE ?? DEFAULT_WWW_BASE,
    timeoutMs: Number(process.env.BRAND_SMOKE_TIMEOUT_MS ?? 10_000),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') opts.base = argv[++i];
    else if (arg === '--www-base') opts.wwwBase = argv[++i];
    else if (arg === '--timeout-ms') opts.timeoutMs = Number(argv[++i]);
    else return null;
  }
  for (const key of ['base', 'wwwBase']) {
    try {
      const url = new URL(opts[key]);
      if (!['https:', 'http:'].includes(url.protocol)) return null;
      opts[key] = url.origin;
    } catch {
      return null;
    }
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs < 1_000) return null;
  return opts;
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv[0] === 'self-test') {
    process.exitCode = selfTest();
  } else {
    const opts = parseArgs(argv);
    if (!opts) {
      console.error(
        'Uso: node scripts/smoke-brand.mjs [--base URL] [--www-base URL] ' +
          '[--timeout-ms N] | self-test',
      );
      process.exitCode = 2;
    } else {
      process.exitCode = await runSmoke(opts);
    }
  }
}
