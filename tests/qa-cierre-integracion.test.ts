// QA cierre de integración — huecos no cubiertos por los qa-* previos:
// 1) Contrato front<->worker BIDIRECCIONAL con método HTTP: toda llamada
//    literal /api/* de src/ existe en worker/routes (montada en index.ts)
//    y toda ruta del worker tiene consumidor en src/ (salvo webhook de
//    Messenger y callback OAuth de Google, que no son fetch de la SPA).
// 2) Botones muertos evidentes: todo <button>/<Button> (fuera de la
//    definición en components/ui) trae onClick o type="submit", sin
//    href="#"/""/javascript:, y las anclas del nav público tienen sección.
// 3) WhatsApp solo como contacto visible wa.me/19565091964 fuera de
//    src/worker (migraciones, public, index.html, wrangler,
//    package.json) y sin WhatsApp Cloud API ni canal/automatización en
//    ninguna superficie viva (src/worker incluidos).
// 4) Datos de la página descartada: todo m.me/page_id/facebookPageId/
//    META_PAGE_ID en superficies vivas es la página correcta
//    (1121622451045438); sin username de la otra página (literal
//    fragmentado como en qa-schema, cero textual en este archivo) ni
//    correo viejo.
// 5) Vigencia/escasez dura en superficies no escaneadas por qa-pricing
//    (worker/ sin los validadores guardrails/deepseek, index.html,
//    public/): sin fecha de término, cuenta regresiva ni cupos.
// 6) Secretos en el front: sin acceso a env/valores de secretos ni
//    variables VITE_* y ya ni siquiera el NOMBRE literal de un secreto
//    en el front (la prosa del admin explica la ausencia sin nombrarlo;
//    los nombres que falten los reporta el servidor en runtime); la
//    credencial demo solo se muestra tras la bandera demo de
//    /api/health.
// 8) Estado confirmado 2026-12-07: integraciones configured_not_verified
//    (configured = credencial utilizable y sin demo, jamás «conectado»
//    sin llamada en vivo): DeepSeek con saldo sin clave y Resend sin
//    clave/dominio se reportan not_configured con el motivo exacto del
//    servidor (correo de contacto nunca remitente ni reply_to,
//    funcional), Google multi-calendario no conectado, foto
//    tombstone/noindex, mark-read POST existente sin uso front,
//    teléfono solo contacto, automatización solo Messenger y
//    chequeo/horario del seed e index sin vigencia.
// 9) Integración automations/despacho/demo (cierre 2026-12-07):
//    admin, reserva pública, manage público (cancel/reschedule) y
//    DeepSeek leen settings.automations del tenant y despachan de
//    inmediato acotado a la cita (pin POSITIVO del cableado manage, no
//    de su ausencia); configured = puede operar en los 4 motores
//    (Messenger/Resend/DeepSeek/Google) con techo
//    configured_not_verified, cero salidas en demo/contradicción aun
//    con credenciales y única excepción Turnstile siteverify (solo
//    demo explícito sin llaves lo omite; fuera de demo sin ambas
//    llaves la escritura pública es 503 fail-closed); IA apagada por
//    defecto con modelo deepseek-flash.
// 7) Runtime del Worker único (worker/index.ts importado de verdad):
//    health 200/503 con bindings utilizables, env desconocido sin eco,
//    demo fail-closed, no-store/nosniff en API y errores, 404 JSON en
//    /api exacto y en mutaciones fuera de /api, fallback SPA solo
//    GET/HEAD, CSRF same-origin en auth/admin (no en público/webhook),
//    callback Google sin capturar por admin, error genérico sin fuga y
//    cron que resuelve con env roto logueando solo nombres saneados.
import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import worker from '../worker/index';
import type { Env } from '../worker/lib/types';
import { isResendConfigured, parseResendFromEmail, sendEmail } from '../worker/integrations/resend';
import { isMessengerConfigured, sendMessengerMessage } from '../worker/integrations/messenger';
import {
  automationAllowsNotification,
  DEFAULT_DEEPSEEK_MODEL,
  isDeepSeekConfigured,
  resolveDeepSeekModel,
} from '../worker/integrations/deepseek';
import { isGoogleConfigured } from '../worker/integrations/google-calendar';
import { automationAllowsPublicNotification } from '../worker/routes/public';

const ROOT = process.cwd();
const PAGE_ID = '1121622451045438';

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.includes(extname(name))) out.push(p);
  }
  return out;
}
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const rel = (f: string) => relative(ROOT, f);
const srcFiles = walk(join(ROOT, 'src'), ['.ts', '.tsx']);
const lineOf = (text: string, idx: number) => text.slice(0, idx).split('\n').length;

/* ---------------- 1) Contrato front <-> worker ---------------- */

const MOUNTS: Record<string, string> = {
  'public.ts': '/api/public',
  'auth.ts': '/api/auth',
  'admin.ts': '/api/admin',
  'google.ts': '/api/admin/google',
  'webhooks.ts': '/api/webhooks',
  'results.ts': '/api/admin/results',
};
const normPath = (p: string) =>
  p.replace(/:[A-Za-z]+/g, ':p').replace(/\/+$/, '') || '/';

function backendRoutes(): Set<string> {
  const routes = new Set<string>();
  const index = read('worker/index.ts');
  // Montaje exacto y EN ORDEN: google antes que admin (su callback OAuth
  // necesita redirect propio, no el 401 JSON de admin), CSRF auth/admin
  // antes de cualquier router, 404 de /api tras los routers y fallback
  // SPA al final. Contener el prefijo en un comentario no basta.
  const mounts = [...index.matchAll(/app\.route\(\s*'([^']+)'\s*,\s*(\w+)\)/g)].map(
    (m) => `${m[1]} ${m[2]}`,
  );
  expect(mounts, 'Orden de montaje en worker/index.ts').toEqual([
    '/api/public publicRouter',
    '/api/auth authRouter',
    '/api/admin/google googleRouter',
    '/api/admin/results resultsAdminRouter',
    '/api/admin adminRouter',
    '/api/webhooks webhooksRouter',
    '/ brandRouter',
    '/ legalRouter',
  ]);
  const firstRoute = index.indexOf('app.route(');
  for (const csrf of ["app.use('/api/auth/*'", "app.use('/api/admin/*'"]) {
    const at = index.indexOf(csrf);
    expect(at, `Falta CSRF ${csrf}`).toBeGreaterThanOrEqual(0);
    expect(at, `CSRF ${csrf} debe ir antes de los routers`).toBeLessThan(firstRoute);
  }
  // CSRF solo auth/admin: público (reserva cross-origin) y webhook
  // (firma Meta) quedan fuera a propósito.
  expect(index).not.toMatch(/app\.use\('\/api\/(public|webhooks)/);
  const api404 = index.indexOf("app.all('/api/*'");
  const spaFallback = index.indexOf("app.all('*'");
  expect(api404, 'Falta 404 JSON para /api/* sin ruta').toBeGreaterThan(firstRoute);
  expect(spaFallback, 'Fallback SPA debe ir tras el 404 de /api').toBeGreaterThan(api404);
  // Comillas simples, dobles o backtick: una ruta con otra comilla no
  // puede volverse invisible para el contrato (falso huérfano/missing).
  for (const m of index.matchAll(/\bapp\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g)) {
    routes.add(`${m[1].toUpperCase()} ${normPath(m[2])}`);
  }
  for (const [file, prefix] of Object.entries(MOUNTS)) {
    const text = read(join('worker', 'routes', file));
    // Router.all/route anidado escaparía al escaneo por método: si
    // aparece, este contrato debe ampliarse, no dar verde falso.
    expect(
      text.match(/\b\w+Router\.(all|route)\s*\(/g) ?? [],
      `${file}: Router.all/route no escaneable por el contrato front<->worker`,
    ).toEqual([]);
    for (const m of text.matchAll(/\b\w+Router\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g)) {
      routes.add(`${m[1].toUpperCase()} ${normPath(prefix + m[2])}`);
    }
  }
  return routes;
}

interface FrontCall { method: string; path: string; where: string }
function frontCalls(): FrontCall[] {
  const calls: FrontCall[] = [];
  const methodOf = (verb: string) =>
    ({ Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE' })[verb]!;
  for (const f of srcFiles) {
    const text = readFileSync(f, 'utf8');
    // Literales /api/... en src; el método sale del apiXxx más cercano
    // hacia atrás en la misma sentencia (o GET si es href/constante).
    for (const m of text.matchAll(/([`'"])(\/api\/[^`'"\s]*)/g)) {
      const raw = m[2];
      if (raw.includes('${action}')) continue; // googlePath: se expande abajo
      // Literales en comentarios no son llamadas.
      const lineStart = text.lastIndexOf('\n', m.index!) + 1;
      if (/^\s*(\/\/|\*)/.test(text.slice(lineStart, m.index!))) continue;
      const before = text.slice(Math.max(0, m.index! - 400), m.index!);
      // Prefijos de comparación (path.startsWith('/api/admin/')) no llaman.
      if (/\.(startsWith|includes|indexOf)\(\s*$/.test(before)) continue;
      const verb = [...before.matchAll(/api(Get|Post|Put|Patch|Delete)\b/g)].pop();
      // Solo es llamada apiXxx si el literal es su primer argumento
      // directo: apiXxx<...>(  `...`  (href/constantes quedan GET).
      const direct = verb && before.trimEnd().endsWith('(')
        && !before.slice(before.lastIndexOf(verb[0])).includes('/api/');
      const method = direct ? methodOf(verb[1]) : 'GET';
      const path = normPath(
        raw
          .replace(/\$\{encodeURIComponent\([^)]*\)\}/g, ':p')
          .split('${')[0]
          .replace(/\?.*$/, ''),
      );
      calls.push({ method, path, where: `${rel(f)}:${lineOf(text, m.index!)}` });
    }
    // googlePath('status'|'connect'|'sync'|'disconnect') con su apiXxx.
    for (const m of text.matchAll(/api(Get|Post|Put|Patch|Delete)\b(?:(?!api(?:Get|Post|Put|Patch|Delete)\b)[\s\S]){0,300}?googlePath\('([a-z-]+)'\)/g)) {
      calls.push({
        method: methodOf(m[1]),
        path: `/api/admin/google/${m[2]}`,
        where: `${rel(f)}:${lineOf(text, m.index!)}`,
      });
    }
  }
  return calls;
}

describe('QA cierre: contrato API pública/admin front<->worker', () => {
  const backend = backendRoutes();
  const front = frontCalls();

  it('hay rutas y llamadas que cruzar (sin falsos verdes por vacío)', () => {
    // 96 rutas método+path exactas en este escaneo (sin brand GET /
    // ni /index.html, que sí cuenta qa-api-contract: 98 en total):
    // 47 admin (incl. POST /tenants solo superadmin) + 7 resultados
    // admin + 18 auth (incl. 5 MFA e invitaciones) + 7 google +
    // 7 public + 5 webhooks + health/ready + access/download y
    // /resultados del portal. Una ruta nueva o borrada debe
    // actualizar este conteo a propósito, no colarse con un umbral.
    expect(backend.size).toBe(102);
    expect(front.length).toBeGreaterThan(40);
  });

  it('toda llamada /api/* de src/ existe en el worker con ese método', () => {
    const missing = front
      .filter((c) => !backend.has(`${c.method} ${c.path}`))
      .map((c) => `${c.where} ${c.method} ${c.path}`);
    expect(missing, `Llamadas front sin ruta worker (404 seguro):\n${missing.join('\n')}`).toEqual([]);
  });

  it('toda ruta worker tiene consumidor en src/ (salvo excepciones documentadas)', () => {
    const used = new Set(front.map((c) => `${c.method} ${c.path}`));
    const allowed = new Set([
      // Readiness ops: lo llama el monitor, no la SPA (health sí lo
      // consume el front para la bandera demo).
      'GET /api/ready',
      // Webhook Messenger: lo llama Meta, no la SPA.
      'GET /api/webhooks/messenger',
      'POST /api/webhooks/messenger',
      // Puente Zapier: lo llama el Zap entrante, no la SPA.
      'POST /api/webhooks/zapier/messenger',
      // Puente Pabbly sombra: lo llama el workflow, no la SPA.
      'POST /api/webhooks/pabbly/messenger',
      // Puente Zernio sombra/piloto: lo llama Zernio, no la SPA.
      'POST /api/webhooks/zernio/messenger',
      // Setup único del primer superadmin: página/formulario servidos por
      // el Worker, no fetch de la SPA; inerte sin secreto o con usuario real.
      'GET /api/auth/setup-admin',
      'POST /api/auth/setup-admin',
      // Callback OAuth: vuelta de Google por redirect, no fetch.
      'GET /api/admin/google/callback',
      // mark-read: gesto explícito alternativo; la UI ya limpia el
      // badge abriendo el hilo (GET .../messages marca leído en
      // servidor, ver worker/routes/admin.ts). Endpoint idempotente
      // cubierto en qa-agenda-admin; si la UI deja de abrir hilos, la
      // aserción de abajo lo delata en vez de taparlo esta excepción.
      'POST /api/admin/conversations/:p/mark-read',
      // Retención/ARCO: dry-run operativo de conteos para el
      // operador (docs/RETENCION-ARCO.md), sin UI en la SPA y
      // sin forma de activar la purga desde la petición.
      'GET /api/admin/retention/dry-run',
      'GET /api/auth/invite', // página servida por Worker
      'POST /api/auth/invite/accept', // formulario página invitación
      // Alta de consultorio: provisionador solo superadmin, sin UI
      // SPA todavía (se opera por API; el picker GET /auth/tenants
      // sí tiene consumidor).
      'POST /api/admin/tenants',
      // Estado MFA: la SPA lo lee de GET /api/auth/sessions
      // (datos.mfa); este GET autenticado es el contrato de estado
      // dedicado, sin consumidor que duplique la lectura.
      'GET /api/auth/mfa',
      'POST /api/results/access', // página pública resultados (Worker)
      'POST /api/results/download', // página pública resultados (Worker)
      'GET /resultados', // página pública resultados (Worker)
    ]);
    // Una excepción que ya no existe en el worker es lista podrida:
    // taparía una ruta futura con el mismo nombre sin consumidor.
    for (const r of allowed) {
      expect(backend.has(r), `Excepción huérfana ya inexistente en worker: ${r}`).toBe(true);
    }
    expect(
      used.has('GET /api/admin/conversations/:p/messages'),
      'La UI debe abrir el hilo (GET messages) que sustituye a mark-read',
    ).toBe(true);
    const orphan = [...backend].filter((r) => !used.has(r) && !allowed.has(r)).sort();
    expect(orphan, `Rutas worker sin consumidor front (¿UI sin conectar?):\n${orphan.join('\n')}`).toEqual([]);
  });

  it('ningún literal /api/* de src/ escapa al escaneo (sin falsos verdes)', () => {
    // frontCalls solo entiende apiXxx con literal directo e
    // interpolaciones encodeURIComponent/qs/action. Otra forma
    // (fetch directo, concatenación, ${id} crudo) truncaría la ruta y
    // podría casar por accidente: se reporta como no escaneable.
    const unscannable: string[] = [];
    for (const f of srcFiles) {
      const text = readFileSync(f, 'utf8');
      if (!f.endsWith(join('lib', 'api.ts')) && /\bfetch\s*\(/.test(text)) {
        unscannable.push(`${rel(f)} fetch( directo fuera de lib/api.ts`);
      }
      for (const m of text.matchAll(/([`'"])(\/api\/[^`'"\s]*)\1(\s*\+)?/g)) {
        const lineStart = text.lastIndexOf('\n', m.index!) + 1;
        if (/^\s*(\/\/|\*)/.test(text.slice(lineStart, m.index!))) continue;
        if (m[3]) unscannable.push(`${rel(f)}:${lineOf(text, m.index!)} concatenación ${m[2]} + …`);
        for (const interp of m[2].matchAll(/\$\{([A-Za-z]+)/g)) {
          if (!['encodeURIComponent', 'qs', 'action'].includes(interp[1])) {
            unscannable.push(
              `${rel(f)}:${lineOf(text, m.index!)} interpolación \${${interp[1]}…} en ${m[2]}`,
            );
          }
        }
      }
    }
    expect(unscannable, `Llamadas front no escaneables por el contrato:\n${unscannable.join('\n')}`).toEqual([]);
  });
});

/* ---------------- 2) Botones / anclas muertos ---------------- */

// Escanea la etiqueta de apertura respetando llaves y comillas, para que
// un ">" dentro de onClick={() => ...} no la corte antes de tiempo.
function openingTags(text: string, tag: string): Array<{ attrs: string; index: number }> {
  const out: Array<{ attrs: string; index: number }> = [];
  const re = new RegExp(`<${tag}\\b`, 'g');
  for (const m of text.matchAll(re)) {
    let i = m.index! + m[0].length;
    let depth = 0;
    let quote = '';
    while (i < text.length) {
      const ch = text[i];
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
      i++;
    }
    out.push({ attrs: text.slice(m.index!, i), index: m.index! });
  }
  return out;
}

describe('QA cierre: botones y anclas muertos evidentes', () => {
  it('todo <button>/<Button> trae onClick o type="submit"', () => {
    const dead: string[] = [];
    for (const f of srcFiles.filter((x) => x.endsWith('.tsx') && !x.endsWith(join('components', 'ui.tsx')))) {
      const text = readFileSync(f, 'utf8');
      for (const tag of ['button', 'Button']) {
        for (const t of openingTags(text, tag)) {
          if (!/onClick\s*=/.test(t.attrs) && !/type\s*=\s*["']submit["']/.test(t.attrs) && !/\{\.\.\./.test(t.attrs)) {
            dead.push(`${rel(f)}:${lineOf(text, t.index)} ${t.attrs.replace(/\s+/g, ' ').slice(0, 120)}`);
          }
        }
      }
    }
    expect(dead, `Botones sin acción:\n${dead.join('\n')}`).toEqual([]);
  });

  it('sin href="#"/""/javascript: y las anclas del nav público tienen sección', () => {
    const dead: string[] = [];
    for (const f of srcFiles) {
      const text = readFileSync(f, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (/href\s*=\s*(?:\{\s*)?["'`](#|)["'`]|href\s*=\s*["'`]javascript:/i.test(line)) {
          dead.push(`${rel(f)}:${i + 1} ${line.trim().slice(0, 120)}`);
        }
      });
    }
    expect(dead, `Enlaces muertos:\n${dead.join('\n')}`).toEqual([]);

    const pub = read('src/public/PublicApp.tsx');
    const nav = pub.match(/const NAV = \[([\s\S]*?)\] as const/)?.[1] ?? '';
    const anchors = [...nav.matchAll(/'(#[a-z-]+)'/g)].map((m) => m[1].slice(1));
    expect(anchors.length).toBeGreaterThan(3);
    for (const id of anchors) {
      expect(pub, `Nav público apunta a #${id} sin <section id="${id}">`).toContain(`id="${id}"`);
    }
  });

  it('sin onClick vacío ni <a> sin href en todo src/; Button reenvía onClick/type', () => {
    const dead: string[] = [];
    for (const f of srcFiles.filter((x) => x.endsWith('.tsx'))) {
      const text = readFileSync(f, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (/onClick\s*=\s*\{\s*\(\s*\)\s*=>\s*\{\s*\}\s*\}|onClick\s*=\s*\{\s*undefined\s*\}/.test(line)) {
          dead.push(`${rel(f)}:${i + 1} onClick vacío`);
        }
      });
      for (const t of openingTags(text, 'a')) {
        if (!/\bhref\s*=/.test(t.attrs)) {
          dead.push(`${rel(f)}:${lineOf(text, t.index)} <a> sin href ${t.attrs.replace(/\s+/g, ' ').slice(0, 100)}`);
        }
      }
    }
    expect(dead, `Controles muertos:\n${dead.join('\n')}`).toEqual([]);
    // La definición excluida del escaneo de botones debe reenviar la
    // acción al <button> real, no tragársela.
    const ui = read('src/components/ui.tsx');
    expect(ui).toMatch(/export function Button\(\{[^}]*\bonClick\b[^}]*\}/);
    expect(ui).toMatch(/export function Button\(\{[^}]*type = 'button'[^}]*\}/);
    const buttonFn = ui.slice(ui.indexOf('export function Button'), ui.indexOf('// ---------- Card'));
    expect(buttonFn).toMatch(/<button\b[^>]*\btype=\{type\}/);
    expect(buttonFn).toMatch(/onClick=\{bloqueado \?[\s\S]*?: onClick\}/);
  });
});

/* ------------- 3) WhatsApp solo contacto, sin Cloud API ------------- */

// Único enlace permitido: contacto humano visible confirmado por Pandito
// (956 509 1964). No es canal de avisos ni automatización: eso sigue
// solo por Messenger/correo, sin WhatsApp Cloud API.
const WA_CONTACT = '19565091964';

describe('QA cierre: WhatsApp solo contacto wa.me/19565091964, sin Cloud API/canal', () => {
  const surfaces = [
    ...walk(join(ROOT, 'migrations'), ['.sql']),
    ...walk(join(ROOT, 'public'), ['.html', '.js', '.webmanifest']),
    join(ROOT, 'index.html'),
    join(ROOT, 'wrangler.jsonc'),
    join(ROOT, 'package.json'),
  ];

  it('todo wa.me en migraciones/public/config es exactamente el contacto confirmado', () => {
    const bad: string[] = [];
    let count = 0;
    for (const f of surfaces) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/wa\.me\//g)) {
        count++;
        const rest = text.slice(m.index! + m[0].length);
        // Exacto: ni otro número, ni dígitos/letras pegados, ni plantilla.
        if (!rest.startsWith(WA_CONTACT) || /[0-9A-Za-z]/.test(rest[WA_CONTACT.length] ?? '')) {
          bad.push(`${rel(f)}:${lineOf(text, m.index!)} wa.me/${rest.slice(0, 24)}`);
        }
      }
      // La forma canónica de contacto es wa.me; api.whatsapp.com y
      // variables WHATSAPP_* (credenciales Cloud API) no van aquí.
      text.split('\n').forEach((line, i) => {
        if (/api\.whatsapp|WHATSAPP_[A-Z]/i.test(line)) {
          bad.push(`${rel(f)}:${i + 1} ${line.trim().slice(0, 140)}`);
        }
      });
    }
    expect(count, `Debe existir el contacto wa.me/${WA_CONTACT} (sin falso verde por vacío)`).toBeGreaterThan(0);
    expect(bad, `wa.me distinto al contacto confirmado o marcador Cloud API:\n${bad.join('\n')}`).toEqual([]);
  });

  it('toda mención de WhatsApp en esas superficies es contacto o exclusión', () => {
    // Contacto visible (teléfono/número/whatsappUrl) o exclusión expresa
    // (sin/no/nunca/ni canal...). Una mención como canal, automatización
    // o servicio de envío no trae ese vocabulario y cae aquí.
    const allowed = /\b(sin|no|nunca|jam[áa]s|fuera|prohibid\w*)\b|\bni\s+(canal|automatizaci)|contacto|tel[ée]fono|llamar|escribir|publicable|confirmad\w*|editable|humano|visible|956 509 1964|19565091964|whatsappUrl/i;
    const hits: string[] = [];
    for (const f of surfaces) {
      const text = readFileSync(f, 'utf8');
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (!/whatsapp/i.test(line) || allowed.test(line)) return;
        // Oración de exclusión partida entre líneas ("sin WhatsApp
        // Cloud API ni / canal de notificaciones por WhatsApp."): la
        // línea previa sin cerrar oración y con negación expresa
        // cubre la continuación. Una mención de canal tras una
        // oración cerrada no hereda la exclusión.
        const prev = lines[i - 1] ?? '';
        const continuation =
          !/[.!?;]\s*$/.test(prev) &&
          /\b(sin|no|nunca|jam[áa]s|prohibid\w*)\b[^.!?;]*\bni\s*$|\b(sin|no|nunca|jam[áa]s|prohibid\w*)\b[^.!?;]*$/i.test(prev);
        if (!continuation) {
          hits.push(`${rel(f)}:${i + 1} ${line.trim().slice(0, 140)}`);
        }
      });
    }
    expect(hits, `Menciones de WhatsApp que no son contacto ni exclusión:\n${hits.join('\n')}`).toEqual([]);
  });

  it('sin marcadores de WhatsApp Cloud API ni canal en src/worker/migraciones/public/config', () => {
    const files = [...srcFiles, ...walk(join(ROOT, 'worker'), ['.ts']), ...surfaces];
    // Marcadores funcionales duros: credenciales/endpoints Cloud API,
    // webhook de WhatsApp, canal de aviso 'whatsapp' en unión/enum/
    // CHECK o automatización encendida en settings. Las menciones en
    // prosa de exclusión ("sin WhatsApp Cloud API", "jamás acepta
    // 'whatsapp'") no son uso funcional y se exceptúan por negación.
    const hard: Array<{ re: RegExp; exclusionOk: boolean }> = [
      { re: /WHATSAPP_[A-Z]/, exclusionOk: false },
      { re: /messaging_product\s*[:=]\s*['"]whatsapp['"]/i, exclusionOk: false },
      { re: /phone_number_id|whatsapp_business_account|\bWABA\b/i, exclusionOk: false },
      { re: /graph\.facebook\.com[^\n]*whatsapp|whatsapp[^\n]*graph\.facebook\.com/i, exclusionOk: false },
      { re: /webhooks?\/whatsapp|whatsapp[^\n]{0,40}webhook|webhook[^\n]{0,40}whatsapp/i, exclusionOk: true },
      { re: /whatsapp[^\n]{0,30}(cloud api|template|plantilla)|(cloud api|template|plantilla)[^\n]{0,30}whatsapp/i, exclusionOk: true },
      { re: /\|\s*['"]whatsapp['"]|['"]whatsapp['"]\s*\|/, exclusionOk: false },
      { re: /\bIN\s*\([^)\n]*['"]whatsapp['"]|z\.enum\([^)\n]*['"]whatsapp['"]/i, exclusionOk: false },
      { re: /(notify_?channel|preferred_?channel)\b[^\n]{0,60}['"]whatsapp['"]/i, exclusionOk: true },
      { re: /['"]whatsapp['"]\s*:\s*\{[^\n]*['"](enabled|automation)['"]\s*:\s*true|whatsappEnabled\s*[:=]\s*true/i, exclusionOk: false },
    ];
    const exclusion = /\b(sin|no|nunca|jam[áa]s|fuera|prohibid\w*)\b/i;
    // Única excepción exacta: en src/public/data.ts, `'whatsapp' in
    // rawRecord` es detección de presencia/tombstone del contacto en la
    // raíz de GET /site (que el contacto quitado no resucite), no una
    // unión de canal; el `|| 'whatsapp'` dispara el marcador de unión
    // de arriba. Solo esa línea íntegra en ese archivo: cualquier
    // cambio o añadido en ella (Cloud API, canal, plantilla…) deja de
    // casar y vuelve a caer en los marcadores duros, y el conteo de
    // abajo impide que la excepción se pudra o se duplique.
    const TOMBSTONE_CONTACTO =
      "const rootContactPresent = 'phone' in rawRecord || 'whatsapp' in rawRecord;";
    let tombstoneHits = 0;
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (f === join(ROOT, 'src', 'public', 'data.ts') && line.trim() === TOMBSTONE_CONTACTO) {
          tombstoneHits++;
          return;
        }
        // Exclusión en la misma línea o en la previa si la oración
        // sigue abierta ("sin WhatsApp / Cloud API ni canal…").
        const prev = lines[i - 1] ?? '';
        const excluded =
          exclusion.test(line) ||
          (!/[.!?;]\s*$/.test(prev) && exclusion.test(prev));
        for (const { re, exclusionOk } of hard) {
          if (re.test(line) && !(exclusionOk && excluded)) {
            hits.push(`${rel(f)}:${i + 1} ${line.trim().slice(0, 140)}`);
            break;
          }
        }
      });
    }
    expect(
      tombstoneHits,
      'La excepción tombstone de data.ts debe existir exactamente una vez (ni podrida ni duplicada)',
    ).toBe(1);
    expect(hits, `WhatsApp Cloud API/canal fuera de alcance (solo contacto wa.me/${WA_CONTACT}):\n${hits.join('\n')}`).toEqual([]);
  });
});

/* ---------------- 4) Página descartada ---------------- */

describe('QA cierre: solo la página correcta, sin datos descartados', () => {
  const surfaces = [
    ...srcFiles,
    ...walk(join(ROOT, 'worker'), ['.ts']),
    ...walk(join(ROOT, 'migrations'), ['.sql']),
    ...walk(join(ROOT, 'public'), ['.html', '.js', '.webmanifest']),
    join(ROOT, 'index.html'),
    join(ROOT, 'wrangler.jsonc'),
    join(ROOT, 'package.json'),
  ];

  it(`todo m.me/page_id/facebookPageId/META_PAGE_ID es ${PAGE_ID}`, () => {
    const bad: string[] = [];
    const patterns = [
      /m\.me\/([A-Za-z0-9._-]+)/g,
      /"page_id"\s*:\s*"?([0-9]+)"?/g,
      /facebookPageId["']?\s*[:=]\s*["']([0-9]+)["']/g,
      /META_PAGE_ID["']?\s*[:=]\s*["']([0-9]+)["']/g,
      /page_id\s+([0-9]{10,})/g,
      // facebook.com/<id|handle>: solo la página correcta; rutas de la
      // plataforma (graph.facebook.com/...) no son enlace de página.
      /(?<!graph\.)facebook\.com\/([A-Za-z0-9._-]+)/g,
    ];
    for (const f of surfaces) {
      const text = readFileSync(f, 'utf8');
      for (const re of patterns) {
        for (const m of text.matchAll(re)) {
          if (m[1] !== PAGE_ID) bad.push(`${rel(f)}:${lineOf(text, m.index!)} ${m[0]}`);
        }
      }
    }
    expect(bad, `Página distinta a la verificada:\n${bad.join('\n')}`).toEqual([]);
    // Nombre + id juntos donde se declara la página (no solo el número):
    // Ginecologia Integral Gto 1121622451045438.
    expect(read('src/admin/views/SiteEditor.tsx')).toContain(
      `Página de Facebook verificada: <b>Ginecologia Integral Gto</b> (page_id ${PAGE_ID}`,
    );
    expect(read('worker/routes/admin.ts')).toContain(
      `const FACEBOOK_PAGE = { name: 'Ginecologia Integral Gto', pageId: '${PAGE_ID}' }`,
    );
    expect(read('wrangler.jsonc')).toContain(`"META_PAGE_ID": "${PAGE_ID}"`);
    expect(read('src/public/data.ts')).toContain(`https://m.me/${PAGE_ID}`);
  });

  it('sin username de la otra página ni correo descartado en superficies vivas', () => {
    // Literal fragmentado como en qa-schema: el escaneo textual del repo
    // no debe encontrar el username descartado ni en este denylist; la
    // detección queda igual de fuerte (substring, sin importar caso).
    const HANDLE_DESCARTADO = 'gineco' + 'integraldelamujer';
    const descartados = new RegExp(`${HANDLE_DESCARTADO}|FOTOGRAFOOSCARMORALES`, 'i');
    const hits: string[] = [];
    for (const f of surfaces) {
      const text = readFileSync(f, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (descartados.test(line)) {
          hits.push(`${rel(f)}:${i + 1} ${line.trim().slice(0, 140)}`);
        }
      });
    }
    expect(hits, `Datos descartados resucitados:\n${hits.join('\n')}`).toEqual([]);
  });
});

/* ---------------- 5) Vigencia/escasez en worker + público ---------------- */

describe('QA cierre: chequeo $1,200 sin vigencia/escasez dura en worker/público', () => {
  it('sin fecha de término, cuenta regresiva, cupos ni urgencia de venta', () => {
    const files = [
      // guardrails/deepseek contienen los patrones prohibidos como regex
      // del validador: no son copy para la paciente.
      ...walk(join(ROOT, 'worker'), ['.ts']).filter(
        (f) => !/integrations[\\/](guardrails|deepseek)\.ts$/.test(f),
      ),
      join(ROOT, 'index.html'),
      ...walk(join(ROOT, 'public'), ['.html', '.js', '.webmanifest']),
    ];
    const hard = /cuenta regresiva|countdown|tiempo limitado|oferta limitada|promoci[óo]n limitada|[úu]ltimos?\s+(lugares|cupos)|(?:cupos|lugares)\s+limitados|solo hoy|solamente hoy|hasta agotar|quedan pocos|no te quedes sin|v[áa]lid[oa]\s+hasta|vigencia\s+(?:hasta|de la promoci[óo]n)|fecha de t[ée]rmino\s*[:=]/i;
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      text.split('\n').forEach((line, i) => {
        // Comentarios del worker (p. ej. vigencia del enlace /manage)
        // no son copy para la paciente.
        if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
        if (hard.test(line) && !/\b(sin|no|nunca|prohibid)/i.test(line)) {
          hits.push(`${rel(f)}:${i + 1} ${line.trim().slice(0, 160)}`);
        }
      });
    }
    expect(hits, `Vigencia/escasez del chequeo (precio permanente):\n${hits.join('\n')}`).toEqual([]);
  });
});

/* ---------------- 6) Secretos en el front ---------------- */

describe('QA cierre: secretos fuera del front', () => {
  it('sin acceso/valores de secretos ni VITE_* en el front; ni el nombre literal de un secreto', () => {
    const files = [
      ...srcFiles,
      ...walk(join(ROOT, 'public'), ['.html', '.js', '.webmanifest']),
      join(ROOT, 'index.html'),
    ];
    // Semántico, no textual: Vite incrusta import.meta.env.VITE_* y
    // cualquier valor literal. Lo prohibido: VITE_*, leer env del front
    // (salvo banderas Vite PROD/DEV/MODE/BASE_URL/SSR), process.env,
    // env.<SECRETO>, asignar un valor a un nombre de secreto, y valores
    // con forma de clave. Desde configured_not_verified el front ya ni
    // nombra el secreto: el motivo exacto («sin clave…») lo trae el
    // detail del servidor y la prosa de System explica la ausencia sin
    // el nombre literal, así que cualquier nombre literal en el front
    // es regresión, no prosa permitida.
    const SECRET = 'DEEPSEEK_API_KEY|META_PAGE_ACCESS_TOKEN|META_APP_SECRET|META_VERIFY_TOKEN|RESEND_API_KEY|RESEND_FROM_EMAIL|TURNSTILE_SECRET_KEY|SESSION_SECRET|GOOGLE_CLIENT_SECRET|TOKEN_ENCRYPTION_KEY';
    const hard = new RegExp(
      `\\bVITE_[A-Z_]+|import\\.meta\\.env\\.(?!(?:PROD|DEV|MODE|BASE_URL|SSR)\\b)|process\\.env\\b`
      + `|\\benv\\.(?:${SECRET})\\b|(?:${SECRET})\\s*[:=]\\s*['"\`]`
      + `|\\b(?:sk-[A-Za-z0-9_-]{16,}|re_[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\\b`,
    );
    const named = new RegExp(SECRET);
    const absence = /\b(sin|no hay|falta|nunca|jam[áa]s|presente seg[úu]n|no se|no est[áa])\b/i;
    const hits: string[] = [];
    let proseMentions = 0;
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (hard.test(line)) {
          hits.push(`${rel(f)}:${i + 1} acceso/valor de secreto: ${line.trim().slice(0, 140)}`);
          return;
        }
        if (!named.test(line)) return;
        proseMentions++;
        const prev = lines[i - 1] ?? '';
        const contextOk = absence.test(line)
          || (!/[.!?;]\s*$/.test(prev) && absence.test(prev));
        if (!f.endsWith(join('admin', 'views', 'System.tsx')) || !contextOk) {
          hits.push(`${rel(f)}:${i + 1} nombre literal de secreto en el front: ${line.trim().slice(0, 140)}`);
        }
      });
    }
    // Cero nombres literales (más estricto que la prosa de ausencia
    // anterior) y, a la vez, System sigue explicando la ausencia sin
    // nombrar la clave: borrar el copy para dar verde también cae.
    expect(proseMentions, 'Ningún nombre literal de secreto debe volver al front').toBe(0);
    const sys = read('src/admin/views/System.tsx');
    expect(sys).toMatch(/no puede afirmar si hay clave cargada ni que esté conectado/);
    expect(sys).toMatch(/la clave jamás se pide en esta pantalla ni por chat/);
    expect(sys).toMatch(/se cargan como secretos\s*\n?\s*del Worker, nunca desde esta pantalla/);
    expect(hits, `Secretos accesibles desde el front:\n${hits.join('\n')}`).toEqual([]);
  });

  it('la credencial demo del login solo se muestra tras la bandera demo', () => {
    const admin = read('src/admin/AdminApp.tsx');
    // Compuerta demo (y además oculta durante el paso 2 MFA: la
    // credencial demo no se ofrece a mitad de un challenge).
    const demoGate = admin.indexOf('{demo && !mfaChallenge && (');
    const demoCred = admin.indexOf('DemoAdmin2026!');
    expect(demoGate, 'Falta la compuerta {demo && !mfaChallenge && (...)} en AdminApp').toBeGreaterThan(-1);
    expect(demoCred, 'La credencial demo debe ir después de la compuerta demo').toBeGreaterThan(demoGate);
    // La bandera viene de /api/health, no de una constante del front.
    expect(admin).toMatch(/apiGet<\{ demo: boolean \}>\('\/api\/health'\)/);
  });
});

/* ------------- 8) Estado confirmado 2026-12-07 ------------- */

describe('QA cierre: DeepSeek/Resend/Google/correo/mark-read/teléfono/foto', () => {
  const CONTACT_EMAIL = 'ginecologiaintegralgto@gmail.com';
  const system = () => read('src/admin/views/System.tsx');
  const seed = () => read('migrations/seed-demo.sql');

  it('wrangler sin claves: vars exactas de producción privada y META_PAGE_ID correcto', () => {
    const wrangler = read('wrangler.jsonc');
    const vars = wrangler.match(/"vars":\s*\{([^}]*)\}/)?.[1] ?? '';
    const keys = [...vars.matchAll(/"([A-Z_]+)":/g)].map((m) => m[1]).sort();
    // Ninguna clave de DeepSeek/Resend/Google/Meta/Turnstile en el repo:
    // van como Worker Secrets por flujo seguro, nunca en vars.
    expect(keys).toEqual(['APP_BASE_URL', 'APP_ENV', 'DEEPSEEK_MODEL', 'DEMO_MODE', 'INES_COGNITIVE_MODE', 'INES_DEBOUNCE_MS', 'META_PAGE_ID', 'RETENTION_PURGE_ENABLED', 'TIMEZONE']);
    // Inés 2.0 en shadow autorizado por Pandito 2026-12-18, con
    // migración 0010 aplicada; legacy sigue respondiendo.
    expect(vars).toContain('"INES_COGNITIVE_MODE": "shadow"');
    // Producción privada con candado (2026-12-15): vars de producción,
    // no demo. El candado MESSENGER_TEST_PSID es secreto del Worker y
    // jamás va en vars/repo (keys exactas de arriba lo fijan).
    expect(vars).toContain('"APP_ENV": "production"');
    expect(vars).toContain('"DEMO_MODE": "false"');
    expect(vars).toContain('"APP_BASE_URL": "https://app.recepcionmedica.com"');
    // Purga de retención apagada (dry-run): activarla exige autorización.
    expect(vars).toContain('"RETENTION_PURGE_ENABLED": "false"');
    expect(vars).toContain(`"META_PAGE_ID": "${PAGE_ID}"`);
  });

  it('DeepSeek con saldo sin clave y Resend sin clave/dominio: configured_not_verified, sin fingir conexión', () => {
    const sys = system();
    // Front condicionado al servidor, no copy fijo de ausencia: deducir
    // «sin clave» de configured=false mentía con clave presente pero
    // demo/remitente bloqueando. Sin reporte del servidor no afirma
    // clave ni conexión; sin operar, dice saldo + adaptador apagado.
    expect(sys).toMatch(/no puede afirmar si hay clave cargada ni que esté conectado: se asume adaptador de prueba\/apagado\. La cuenta de DeepSeek ya está creada a nombre de Pandito y ya tiene saldo/);
    expect(sys).toMatch(/!cards\.find\(\(i\) => i\.provider === 'deepseek'\)\?\.configured/);
    expect(sys).toMatch(/DeepSeek: la cuenta ya está creada a nombre de Pandito y ya tiene saldo, pero según el\s*\n?\s*servidor no está operando/);
    expect(sys).toMatch(/el adaptador sigue en prueba\/apagado, no se muestra\s*\n?\s*conectado y la clave jamás se pide en esta pantalla ni por chat/);
    expect(sys).toMatch(/!cards\.find\(\(i\) => i\.provider === 'resend'\)\?\.configured/);
    expect(sys).toMatch(/según el servidor no puede enviar de\s*\n?\s*verdad[\s\S]*?el correo sigue en cola de prueba y <b>reply_to no se usa<\/b>/);
    expect(sys).toMatch(/Resend: clave y remitente válido de dominio propio presentes según el servidor, con la\s*\n?\s*verificación del dominio en vivo aún pendiente/);
    // Badge: configured_not_verified es dorado «sin verificar en vivo»,
    // jamás verde/conectado solo por tener credenciales.
    expect(sys).toContain("case 'configured_not_verified': return { tone: 'gold', label: 'Credenciales presentes · sin verificar en vivo' };");
    expect(sys).toContain("if (i.provider === 'resend' && i.configured) return { tone: 'gold', label: 'Clave y remitente presentes · sin verificar en vivo' };");
    // Worker: configured = credencial utilizable (sin espacios) y sin
    // demo; el estado con credenciales es configured_not_verified y
    // sin ellas not_configured con el motivo exacto, nunca conectado.
    const admin = read('worker/routes/admin.ts');
    expect(admin).toContain('configured: !!deepseekKey && !/\\s/.test(deepseekKey) && !deepseekDemo');
    expect(admin).toMatch(/status: !deepseekKey \|\| \/\\s\/\.test\(deepseekKey\) \|\| deepseekDemo\s*\n?\s*\? 'not_configured' : 'configured_not_verified'/);
    expect(admin).toContain("'Sin DEEPSEEK_API_KEY cargada. La cuenta de DeepSeek ya está creada a nombre de Pandito y ya tiene saldo, pero sin la clave en la plataforma no está conectada");
    expect(admin).toContain("provider: 'resend', name: 'Resend (correo)', configured: !!resendReady");
    expect(admin).toContain("status: resendReady ? 'configured_not_verified' : 'not_configured'");
    expect(admin).toContain("'Sin RESEND_API_KEY cargada ni dominio propio verificado.");
    expect(admin).toMatch(/los correos quedan en cola de prueba sin envío real/);
    expect(admin).not.toContain("status: 'connected'");
    // Seed: Resend y DeepSeek conectados (clave cargada en el Worker),
    // Messenger vía Zapier (encargado de transporte), Google conectado.
    const s = seed();
    expect(s).toMatch(/'int-demo-deepseek', 'tenant-demo', 'deepseek', 'connected'/);
    expect(s).toMatch(/'int-demo-resend', 'tenant-demo', 'resend', 'connected'/);
    expect(s).toMatch(/'int-demo-messenger', 'tenant-demo', 'meta_messenger', 'connected'/);
    expect(s).toContain('"zapierRole": "encargado de transporte Messenger');
    expect(s).toContain('"apiKeyConfigured": true');
    expect(s).toContain('"domainVerified": true');
  });

  it('correo de contacto nunca remitente ni reply_to (funcional, sin red)', async () => {
    expect(parseResendFromEmail(CONTACT_EMAIL)).toBeNull();
    expect(parseResendFromEmail(`Ginecología Integral Gto <${CONTACT_EMAIL}>`)).toBeNull();
    expect(parseResendFromEmail('onboarding@resend.dev')).toBeNull();
    expect(parseResendFromEmail('citas@ejemplo-propio.mx')).toBe('citas@ejemplo-propio.mx');

    const fetchSpy = vi.fn(async () => { throw new Error('red no debe tocarse'); });
    vi.stubGlobal('fetch', fetchSpy);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const input = { to: 'paciente@ejemplo.test', subject: 'Cita', text: 'Hola' };
      const conReplyTo = await sendEmail(
        { APP_ENV: 'production' } as never,
        { ...input, replyTo: CONTACT_EMAIL },
      );
      expect(conReplyTo.status).toBe('failed');
      expect(conReplyTo.detail).toMatch(/reply_to no está autorizado/);
      expect(conReplyTo.detail).not.toContain(CONTACT_EMAIL);

      const sinClave = await sendEmail({ APP_ENV: 'production' } as never, input);
      expect(sinClave.status).toBe('test_logged');

      const fromContacto = await sendEmail(
        { APP_ENV: 'production', RESEND_API_KEY: 'clave-de-prueba', RESEND_FROM_EMAIL: CONTACT_EMAIL } as never,
        input,
      );
      expect(fromContacto.status).toBe('not_configured');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      logSpy.mockRestore();
    }
    // Ningún caller pasa replyTo y el contacto no se asigna a from/reply_to.
    const callers = [...srcFiles, ...walk(join(ROOT, 'worker'), ['.ts'])]
      .filter((f) => !f.endsWith(join('integrations', 'resend.ts')));
    for (const f of callers) {
      const text = readFileSync(f, 'utf8');
      expect(text, `${rel(f)} no debe pasar replyTo a Resend`).not.toMatch(/\breplyTo\s*:/);
      expect(text, `${rel(f)}: contacto como remitente/reply_to`).not.toMatch(
        new RegExp(`\\b(?:from|reply_to|replyTo)\\s*[:=]\\s*['"\`][^'"\`]*${CONTACT_EMAIL}`),
      );
    }
  });

  it('Google multi-calendario conectado en prueba controlada: bloquean ambos, plataforma manda', () => {
    const s = seed();
    expect(s).toMatch(/'int-demo-google', 'tenant-demo', 'google_calendar', 'connected'/);
    expect(s).toContain('"googleMirrorConnected": true');
    expect(s).toContain('"availabilityDemo": false');
    expect(s).toContain('Google Calendar de la doctora ya está conectado');
    // Reglas de Inés sin texto de prueba (el candado vive en el Worker,
    // no en el prompt): la frase solo queda en comentarios del seed.
    expect(s).not.toContain('conversación de prueba');
    expect(s).toContain('Atiende esta conversación con normalidad');
    expect(s, 'El seed no crea conexión Google real').not.toMatch(/INSERT(?: OR IGNORE)? INTO google_calendar_connections/);
    expect(system()).toMatch(/Google Calendar \(espejo opcional\)/);
    expect(system()).toMatch(/está desconectado: la plataforma es la fuente de verdad/);
    // Sin selección guardada manda primary; la selección multi-calendario
    // se valida en servidor contra la cuenta real (GET/POST /calendars).
    expect(read('worker/integrations/google-calendar.ts')).toContain("'primary'");
    expect(read('worker/routes/google.ts')).toMatch(/googleRouter\.get\('\/calendars', requireAuth, tenantScope/);
    expect(read('worker/routes/google.ts')).toMatch(/googleRouter\.post\('\/calendars', requireAuth, tenantScope/);
  });

  it('mark-read: POST existente documentado, front abre el hilo y no lo llama', () => {
    const admin = read('worker/routes/admin.ts');
    expect(admin.match(/adminRouter\.post\('\/conversations\/:id\/mark-read'/g) ?? []).toHaveLength(1);
    expect(admin).toMatch(/POST \.\.\.\/mark-read es el mismo gesto explícito/);
    expect(admin).toMatch(/Abrir el hilo = leído/);
    for (const f of srcFiles) {
      expect(readFileSync(f, 'utf8'), `${rel(f)}: la excepción mark-read exige que el front no lo llame`).not.toContain('mark-read');
    }
    expect(read('src/admin/views/Conversations.tsx')).toContain('adminApi.conversationMessages');
    expect(read('src/lib/api.ts')).toContain('/api/admin/conversations/${encodeURIComponent(id)}/messages');
  });

  it('teléfono 956 509 1964 solo contacto; automatización solo Messenger', () => {
    // Literales wa.me/tel: en src/worker: exactos o plantilla dinámica
    // de settings/paciente (contacto visible), nunca otro número fijo.
    const bad: string[] = [];
    for (const f of [...srcFiles, ...walk(join(ROOT, 'worker'), ['.ts'])]) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/wa\.me\/(\d[\d\s]*)/g)) {
        if (m[1].replace(/\D/g, '') !== WA_CONTACT) bad.push(`${rel(f)} wa.me/${m[1]}`);
      }
      for (const m of text.matchAll(/tel:\+?(\d[\d\s]{6,})/g)) {
        if (m[1].replace(/\D/g, '') !== WA_CONTACT) bad.push(`${rel(f)} tel:${m[1]}`);
      }
      text.split('\n').forEach((line, i) => {
        if (/\bsms:|\btwilio\b|\btelegram\b/i.test(line)) {
          bad.push(`${rel(f)}:${i + 1} canal extra: ${line.trim().slice(0, 120)}`);
        }
      });
    }
    expect(bad, `Teléfono/canal fuera de contacto:\n${bad.join('\n')}`).toEqual([]);
    // Canales de aviso cerrados a correo/Messenger en las tres capas.
    expect(read('src/lib/api.ts')).toContain("export type NotifyChannel = 'email' | 'messenger' | 'both';");
    expect(read('worker/routes/public.ts')).toContain("z.enum(['email', 'messenger', 'both']");
    const checks = [...read('migrations/0001_init.sql').matchAll(/CHECK \(notify_channel IN \(([^)]*)\)\)/g)]
      .map((m) => m[1]);
    expect(checks.length).toBeGreaterThan(0);
    for (const c of checks) expect(c).toBe("'email','messenger','both'");
    // Webhooks: Messenger directo (legado) + puente Zapier autorizado
    // 2026-12-14, ambos Messenger. Seed: WhatsApp apagado sin automatización.
    const webhookPaths = [...read('worker/routes/webhooks.ts').matchAll(/webhooksRouter\.(get|post)\(\s*'([^']+)'/g)]
      .map((m) => `${m[1].toUpperCase()} ${m[2]}`);
    expect(webhookPaths.sort()).toEqual([
      'GET /messenger',
      'POST /messenger',
      'POST /pabbly/messenger',
      'POST /zapier/messenger',
      'POST /zernio/messenger',
    ]);
    expect(seed()).toContain('"whatsapp": {"enabled": false, "automation": false');
  });

  it('foto tombstone en el editor y noindex en index/offline', () => {
    const editor = read('src/admin/views/SiteEditor.tsx');
    expect(editor).toMatch(/onClick=\{\(\) => setDoctorPhotoUrl\(''\)\}/);
    expect(editor).toMatch(/'' explícito al quitar la foto: así el default demo no reaparece/);
    expect(editor).toMatch(/doctorPhotoUrl: String\(site\.doctorPhotoUrl \?\? ''\)\.trim\(\)/);
    for (const page of ['index.html', 'public/offline.html']) {
      expect(read(page), `${page} debe llevar noindex,nofollow`).toContain(
        '<meta name="robots" content="noindex,nofollow" />',
      );
    }
    for (const f of [join(ROOT, 'index.html'), ...walk(join(ROOT, 'public'), ['.html'])]) {
      expect(readFileSync(f, 'utf8'), `${rel(f)}: robots indexable en demo`).not.toMatch(
        /name="robots" content="(?!noindex)/,
      );
    }
  });

  it('seed/index: chequeo $1,200 y lun-vie 16:40 última 20:00 sin vigencia', () => {
    const s = seed();
    expect(s).toMatch(/'service-chequeo-completo'[\s\S]*?120000, 40,/);
    for (const day of [1, 2, 3, 4, 5]) {
      expect(s).toContain(`('bh-demo-${day}', 'tenant-demo', 'clinic-demo', NULL, ${day}, '16:40', '20:40')`);
    }
    expect(s).not.toMatch(/\('bh-demo-[06]', 'tenant-demo'[^)]*'(?:16:40|09:00)'[^)]*\)\s*[,;]/);
    const index = read('index.html');
    expect(index).toContain('"price": "1200"');
    expect(index).toContain('"opens": "16:40"');
    expect(index).toContain('"closes": "20:40"');
    expect(index).toContain('"dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]');
    expect(index).toMatch(/precio permanente/);
    for (const f of [...srcFiles, ...walk(join(ROOT, 'worker'), ['.ts']), ...walk(join(ROOT, 'migrations'), ['.sql']), join(ROOT, 'index.html')]) {
      expect(readFileSync(f, 'utf8'), `${rel(f)}: vigencia estructurada del chequeo`).not.toMatch(
        /validThrough|priceValidUntil|availabilityStarts|availabilityEnds/,
      );
    }
    // 6 lugares/día derivados, no solo afirmados: ventana 16:40–20:40
    // (240 min) / chequeo de 40 min, con inicios exactos y última
    // cita 20:00 (termina 20:40) en el ai-settings del seed.
    const startTimes = s.match(/"startTimes":\s*\[([^\]]+)\]/)?.[1] ?? '';
    expect([...startTimes.matchAll(/"(\d{2}:\d{2})"/g)].map((m) => m[1])).toEqual(
      ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
    );
    expect(s).toContain('"slotsPerDay": 6');
    expect(s).toContain('"lastAppointmentEnds": "20:40"');
    expect((20 * 60 + 40 - (16 * 60 + 40)) / 40).toBe(6);
    // Demo sin pacientes reales: toda fila de patients del seed es
    // ficticia etiquetada (id patient-demo-*, correo @demo.* y nota).
    const patientRows = [...s.matchAll(/\('patient-[^']+'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'[^']+'\s*,\s*'([^']+)'/g)];
    expect(patientRows.length, 'El seed debe traer pacientes demo que auditar').toBeGreaterThan(0);
    for (const [, tenantId, fullName, email] of patientRows) {
      expect(tenantId).toBe('tenant-demo');
      expect(fullName).toMatch(/^Paciente Demo /);
      expect(email).toMatch(/@demo\.panditomedical\.ai$/);
    }
    expect(s.match(/'Paciente ficticia demo'/g) ?? []).toHaveLength(patientRows.length);
  });
});

/* ---- 9) Automations/despacho inmediato + demo sin salidas ---- */

describe('QA cierre: automations, despacho inmediato y demo fail-closed', () => {
  // Credenciales FALSAS de prueba: configured debe juzgar forma +
  // demo/contradicción, nunca salir a la red en este archivo.
  const creds = {
    META_PAGE_ACCESS_TOKEN: 'token-de-prueba',
    RESEND_API_KEY: 'clave-de-prueba',
    RESEND_FROM_EMAIL: 'citas@ejemplo-propio.mx',
    DEEPSEEK_API_KEY: 'clave-de-prueba',
    GOOGLE_CLIENT_ID: 'id-de-prueba',
    GOOGLE_CLIENT_SECRET: 'secreto-de-prueba',
    GOOGLE_REDIRECT_URI: 'https://clinica.example/api/admin/google/callback',
    TOKEN_ENCRYPTION_KEY: 'x'.repeat(32),
  };
  const configuredAll = (env: Record<string, unknown>) => [
    isMessengerConfigured(env as never),
    isResendConfigured(env as never),
    isDeepSeekConfigured(env as never),
    isGoogleConfigured(env as never),
  ];

  it('configured = puede operar: solo producción limpia con credenciales completas', () => {
    expect(configuredAll({ ...creds, APP_ENV: 'production', DEMO_MODE: 'false' }))
      .toEqual([true, true, true, true]);
    // Demo explícito y ambas contradicciones: ningún motor opera,
    // aunque todas las credenciales estén presentes y bien formadas.
    for (const vars of [
      { APP_ENV: 'demo', DEMO_MODE: 'true' },
      { APP_ENV: 'production', DEMO_MODE: 'true' },
      { APP_ENV: 'demo', DEMO_MODE: 'false' },
    ]) {
      expect(configuredAll({ ...creds, ...vars }), JSON.stringify(vars))
        .toEqual([false, false, false, false]);
    }
    // Incompleto/mal formado tampoco configura (sin fingir conexión):
    // Google sin clave de cifrado, token/clave con espacios, Resend
    // desde el Gmail de contacto.
    const prod = { APP_ENV: 'production', DEMO_MODE: 'false' };
    expect(isGoogleConfigured({ ...creds, ...prod, TOKEN_ENCRYPTION_KEY: 'corta' } as never)).toBe(false);
    expect(isMessengerConfigured({ ...creds, ...prod, META_PAGE_ACCESS_TOKEN: 'con espacios' } as never)).toBe(false);
    expect(isDeepSeekConfigured({ ...creds, ...prod, DEEPSEEK_API_KEY: 'con espacios' } as never)).toBe(false);
    expect(isResendConfigured({ ...creds, ...prod, RESEND_FROM_EMAIL: 'ginecologiaintegralgto@gmail.com' } as never)).toBe(false);
    // Techo del panel: con credenciales el estado es
    // configured_not_verified en los 5 providers, jamás connected
    // (esta ruta no llama a nadie; ver también el test DeepSeek/Resend).
    const admin = read('worker/routes/admin.ts');
    expect(admin).not.toContain("status: 'connected'");
    expect(admin.match(/'configured_not_verified'/g) ?? []).toHaveLength(5);
    expect(admin).toContain('configured: !!messengerReady');
    expect(admin).toContain('configured: !!googleReady');
    expect(admin).toContain('configured: !!turnstileReady');
  });

  it('cero salidas Messenger/Resend en demo/contradicción; Turnstile es la única excepción', async () => {
    const fetchSpy = vi.fn(async () => { throw new Error('red no debe tocarse'); });
    vi.stubGlobal('fetch', fetchSpy);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      for (const vars of [
        { APP_ENV: 'demo', DEMO_MODE: 'true' },
        { APP_ENV: 'production', DEMO_MODE: 'true' },
        { APP_ENV: 'demo', DEMO_MODE: 'false' },
      ]) {
        const env = { ...creds, ...vars } as never;
        const msg = await sendMessengerMessage(env, {
          psid: '1234567890123456',
          text: 'Hola',
          lastInboundAt: new Date(),
        });
        expect(msg.status, JSON.stringify(vars)).toBe('test_logged');
        const mail = await sendEmail(env, {
          to: 'paciente@ejemplo.test', subject: 'Cita', text: 'Hola',
        });
        expect(mail.status, JSON.stringify(vars)).toBe('test_logged');
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      logSpy.mockRestore();
    }
    // DeepSeek/Google: el freno demo va ANTES de cualquier fetch a su
    // API (con clave/conexión tampoco salen; configured ya lo probó).
    const deepseek = read('worker/integrations/deepseek.ts');
    expect(deepseek.indexOf('isDemo(env) || hasContradictoryDemoSignals(env)'))
      .toBeLessThan(deepseek.indexOf("fetch('https://api.deepseek.com/chat/completions'"));
    const google = read('worker/integrations/google-calendar.ts');
    expect(google).toContain('function externalCallsBlocked(env: IntegrationEnv): boolean');
    expect(google).toContain('if (conn && !blocked) {');
    // Única salida permitida en demo: Turnstile siteverify. Solo el
    // demo explícito sin llaves lo omite; fuera de demo (producción,
    // env ausente/no estándar/contradictorio) es obligatorio y sin
    // ambas llaves utilizables la escritura es 503 fail-closed
    // (turnstile_not_configured/misconfigured), nunca una omisión
    // silenciosa por falta de secret. Es además el ÚNICO fetch de la
    // ruta pública: un fetch nuevo ahí debe justificar su guarda aquí.
    const pub = read('worker/routes/public.ts');
    const pubFetches = [...pub.matchAll(/\bfetch\(\s*'([^']+)'/g)].map((m) => m[1]);
    expect(pubFetches).toEqual(['https://challenges.cloudflare.com/turnstile/v0/siteverify']);
    expect(pub).toContain('const blocker = getTurnstileBlocker(c.env);');
    expect(pub).toMatch(/throw new BookingError\(\s*\n\s*503,\s*\n\s*blocker,/);
    expect(pub).toContain('if (!isTurnstileRequired(c.env)) return;');
    // El fail-open viejo (sin secret se omite) no debe resucitar.
    expect(pub).not.toMatch(/const secret = c\.env\.TURNSTILE_SECRET_KEY\?\.trim\(\);\s*\n\s*if \(!secret\) return;/);
    expect(pub).toContain("'turnstile_required'");
    // Turnstile configured no lleva freno demo a propósito (excepción):
    // secret + site key presentes = puede verificar, techo sin verificar.
    expect(read('worker/routes/admin.ts')).toMatch(
      /const turnstileReady = !!\(\s*\n\s*\(env\.TURNSTILE_SECRET_KEY \?\? ''\)\.trim\(\) && \(env\.TURNSTILE_SITE_KEY \?\? ''\)\.trim\(\)\s*\n\s*\);/,
    );
  });

  it('automations: semántica pública/DeepSeek idéntica, WhatsApp jamás canal', () => {
    const allows = [automationAllowsPublicNotification, automationAllowsNotification];
    for (const allow of allows) {
      // Sin setting = encendido; apagado explícito = no nace el job.
      expect(allow(null, 'confirmation', 'email')).toBe(true);
      expect(allow({ confirmation: { enabled: false } }, 'confirmation', 'email')).toBe(false);
      expect(allow({ reminder24h: false }, 'reminder_24h', 'messenger')).toBe(false);
      // Intersección de canal: solo Messenger deja fuera el correo.
      const soloMessenger = { confirmation: { enabled: true, channels: ['messenger'] } };
      expect(allow(soloMessenger, 'confirmation', 'messenger')).toBe(true);
      expect(allow(soloMessenger, 'confirmation', 'email')).toBe(false);
      // WhatsApp como canal guardado = ningún canal (fail-closed),
      // y un job WhatsApp no pasa ni siendo transaccional.
      expect(allow({ confirmation: { enabled: true, channel: 'whatsapp' } }, 'confirmation', 'email')).toBe(false);
      expect(allow({ confirmation: { enabled: true, channels: ['whatsapp'] } }, 'confirmation', 'messenger')).toBe(false);
      expect(allow(null, 'cancelled', 'whatsapp')).toBe(false);
      // Cancelación/reagendado transaccionales: sin interruptor.
      expect(allow({ confirmation: { enabled: false } }, 'cancelled', 'email')).toBe(true);
      expect(allow({ confirmation: { enabled: false } }, 'rescheduled', 'messenger')).toBe(true);
    }
    // Seed fresco: confirmación/recordatorios email+Messenger con
    // Resend activo; WhatsApp apagado sin automatización (solo
    // contacto visible).
    const s = read('migrations/seed-demo.sql');
    expect(s).toContain('"confirmation": {"enabled": true, "channels": ["email", "messenger"]');
    expect(s).toContain('"email": {"enabled": true, "provider": "resend", "status": "configured"');
    expect(s).toContain('"whatsapp": {"enabled": false, "automation": false');
  });

  it('admin/pública/manage/DeepSeek leen automations y despachan de inmediato', () => {
    // Admin: lee settings.automations del tenant, filtra jobs con la
    // regla y despacha acotado a la cita tras crear/editar/cancelar.
    const admin = read('worker/routes/admin.ts');
    expect(admin).toContain("getSetting(db, tenant, 'automations')");
    expect(admin).toContain('automationRule(automations, job.kind)');
    expect(admin).toContain('processDueNotificationJobs');
    expect((admin.match(/fireDueNotifications\(c, id\)/g) ?? []).length).toBeGreaterThanOrEqual(3);
    // Pública: snapshot tenant-scoped (slug al crear, cita al
    // cancelar/reagendar), filtro pre-batch y despacho inmediato.
    // Manage ya cableado: pin positivo, sin pin de ausencia que rompa
    // la mejora; replay/no-op no re-despachan.
    const pub = read('worker/routes/public.ts');
    expect(pub).toContain(
      `"SELECT value FROM settings WHERE tenant_id = ? AND key = 'automations'"`,
    );
    expect(pub).toContain('loadAutomations(c.env.DB, tenant.id)');
    expect(pub).toContain('manageMutationOptions(c, ref)');
    expect(pub.indexOf('if (created.replayed)'))
      .toBeLessThan(pub.indexOf('fireDueNotifications(c, created.appointment.id)'));
    expect(pub).toContain('if (ref) fireDueNotifications(c, ref.id);');
    expect(pub).toContain('if (!isNoOp) fireDueNotifications(c, result.appointment.id);');
    expect(pub).toContain('c.executionCtx.waitUntil(promise)');
    // DeepSeek: misma lectura tenant-scoped, filtro y despacho
    // esperado tras crear/cancelar/reagendar por tool; con IA
    // apagada no despacha (los jobs quedan para el cron).
    const deepseek = read('worker/integrations/deepseek.ts');
    expect(deepseek).toContain(
      `"SELECT value FROM settings WHERE tenant_id = ? AND key = 'automations'"`,
    );
    expect(deepseek).toContain('loadAutomations(env, ctx.tenantId)');
    expect(deepseek).toContain('filterNotificationJobsByAutomations(plannedRaw, automations)');
    expect((deepseek.match(/await dispatchDueAppointmentNotifications\(/g) ?? []).length)
      .toBeGreaterThanOrEqual(3);
    expect(deepseek).toContain('if (ctx.aiSettings?.enabled !== true) return;');
  });

  it('DeepSeek: IA apagada por defecto y modelo default deepseek-flash', () => {
    expect(DEFAULT_DEEPSEEK_MODEL).toBe('deepseek-flash');
    expect(resolveDeepSeekModel({} as never)).toBe('deepseek-flash');
    expect(resolveDeepSeekModel({ DEEPSEEK_MODEL: '  ' } as never)).toBe('deepseek-flash');
    // Seed ai-settings apagado y sin modelo distinto al default;
    // default del panel igual (enabled false + deepseek-flash).
    const s = read('migrations/seed-demo.sql');
    const aiSettings = s.slice(s.indexOf("('tenant-demo', 'ai-settings'"), s.indexOf('ON CONFLICT'));
    expect(aiSettings).toContain('"enabled": false');
    expect(aiSettings).not.toMatch(/"model":\s*"(?!deepseek-flash")/);
    expect(read('worker/routes/admin.ts')).toContain(
      "enabled: false, provider: 'deepseek', model: 'deepseek-flash'",
    );
  });
});

/* ---------------- 7) Runtime del Worker único ---------------- */

describe('QA cierre: runtime worker/index.ts', () => {
  const HOST = 'https://clinica.example';
  const assetsOk = {
    fetch: async (req: Request) =>
      new Response(`SPA:${new URL(req.url).pathname}`, {
        headers: { 'content-type': 'text/html' },
      }),
  };
  const envOk = {
    DB: { prepare: () => ({}) },
    MEDIA: { get: async () => null, put: async () => ({}) },
    ASSETS: assetsOk,
    APP_ENV: 'demo',
    DEMO_MODE: 'true',
    TIMEZONE: 'America/Mexico_City',
  } as unknown as Env;
  const ctx = {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const call = (path: string, init: RequestInit = {}, env: Env = envOk) =>
    worker.fetch(new Request(`${HOST}${path}`, init), env, ctx);
  const expectNoStore = (res: Response) => {
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  };

  it('health 200 con bindings utilizables; solo booleanos, sin ids ni vars', async () => {
    const res = await call('/api/health');
    expect(res.status).toBe(200);
    expectNoStore(res);
    const body = await res.json() as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      service: 'pandito-medical-ai',
      env: 'demo',
      demo: true,
      bindings: { db: true, media: true, assets: true },
    });
  });

  it('health 503 si falta un binding o está presente pero inutilizable', async () => {
    for (const broken of [
      { ...envOk, DB: undefined },
      { ...envOk, MEDIA: undefined },
      { ...envOk, ASSETS: undefined },
      { ...envOk, DB: 'presente-pero-no-es-d1' },
      { ...envOk, MEDIA: { get: async () => null } }, // sin put: foto no sube
      { ...envOk, ASSETS: {} }, // sin fetch: SPA caería a 503
    ] as unknown as Env[]) {
      const res = await call('/api/health', {}, broken);
      expect(res.status).toBe(503);
      expectNoStore(res);
      const body = await res.json() as { ok: boolean; bindings: Record<string, boolean> };
      expect(body.ok).toBe(false);
      expect(Object.values(body.bindings)).toContain(false);
      expect(Object.values(body.bindings).every((v) => typeof v === 'boolean')).toBe(true);
    }
  });

  it('health: env desconocido sale unknown sin eco y demo es fail-closed', async () => {
    const raro = await call('/api/health', {}, {
      ...envOk, APP_ENV: 'valor-interno-no-reflejar', DEMO_MODE: undefined,
    } as unknown as Env);
    const raroBody = await raro.json() as { env: string; demo: boolean };
    expect(raroBody.env).toBe('unknown');
    expect(raroBody.demo).toBe(false);
    expect(JSON.stringify(raroBody)).not.toContain('valor-interno-no-reflejar');

    // Señal negativa gana: production bloquea demo aunque DEMO_MODE=true,
    // y DEMO_MODE=false bloquea aunque APP_ENV=demo (misma regla que login).
    for (const vars of [
      { APP_ENV: 'production', DEMO_MODE: 'true' },
      { APP_ENV: 'demo', DEMO_MODE: 'false' },
      { APP_ENV: 'staging', DEMO_MODE: undefined },
    ]) {
      const res = await call('/api/health', {}, { ...envOk, ...vars } as unknown as Env);
      const body = await res.json() as { demo: boolean };
      expect(body.demo, JSON.stringify(vars)).toBe(false);
    }
    const demo = await call('/api/health', {}, {
      ...envOk, APP_ENV: 'demo', DEMO_MODE: undefined,
    } as unknown as Env);
    expect((await demo.json() as { demo: boolean }).demo).toBe(true);
  });

  it('/api exacto y rutas API sin montar: 404 JSON, nunca la SPA', async () => {
    for (const path of ['/api', '/api/', '/api/no-existe']) {
      const res = await call(path);
      expect(res.status, path).toBe(404);
      expectNoStore(res);
      expect(await res.json()).toEqual({ error: 'Ruta no encontrada', code: 'not_found' });
    }
    const wrongMethod = await call('/api/health', { method: 'DELETE' });
    expect(wrongMethod.status).toBe(404);
    expectNoStore(wrongMethod);
  });

  it('mutaciones fuera de /api: 404 JSON; SPA solo GET/HEAD vía ASSETS', async () => {
    for (const [method, path] of [['POST', '/fuera'], ['PUT', '/admin'], ['DELETE', '/manage/token']] as const) {
      const res = await call(path, { method });
      expect(res.status, `${method} ${path}`).toBe(404);
      expectNoStore(res);
      expect((await res.json() as { code: string }).code).toBe('not_found');
    }
    const spa = await call('/admin/agenda');
    expect(spa.status).toBe(200);
    expect(await spa.text()).toBe('SPA:/admin/agenda');
    const sinAssets = await call('/admin', {}, { ...envOk, ASSETS: undefined } as unknown as Env);
    expect(sinAssets.status).toBe(503);
    expectNoStore(sinAssets);
    expect((await sinAssets.json() as { code: string }).code).toBe('assets_unavailable');
  });

  it('CSRF same-origin en auth/admin; público y webhook Messenger fuera', async () => {
    const cross = { origin: 'https://evil.example', 'content-type': 'application/json' };
    for (const path of ['/api/auth/login', '/api/admin/conversations/x/mark-read']) {
      const res = await call(path, { method: 'POST', headers: cross, body: '{}' });
      expect(res.status, path).toBe(403);
      expectNoStore(res);
      expect((await res.json() as { code: string }).code).toBe('csrf_forbidden');
    }
    const sinOrigin = await call('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    expect(sinOrigin.status).toBe(403);
    expect((await sinOrigin.json() as { code: string }).code).toBe('csrf_forbidden');

    // Webhook: sin secreto es 503 fail-closed del propio webhook, no CSRF.
    const webhook = await call('/api/webhooks/messenger', {
      method: 'POST', headers: cross, body: '{}',
    }, { ...envOk, APP_ENV: 'production', DEMO_MODE: 'false' } as unknown as Env);
    expect(webhook.status).toBe(503);
    expectNoStore(webhook);
    expect(await webhook.text()).not.toContain('csrf_forbidden');

    // Reserva pública cross-origin por diseño: llega a validación (400),
    // no muere en CSRF.
    const publica = await call('/api/public/appointments', {
      method: 'POST', headers: cross, body: '{}',
    });
    expect(publica.status).toBe(400);
    expectNoStore(publica);
  });

  it('callback Google no lo captura admin: redirect de sesión, no 401 JSON', async () => {
    const res = await call('/api/admin/google/callback?code=x&state=y');
    expect(res.status).toBe(302);
    expectNoStore(res);
  });

  it('error no controlado: 500 JSON genérico sin filtrar el mensaje', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await call('/ruta', {}, {
        ...envOk,
        ASSETS: { fetch: async () => { throw new Error('detalle-secreto-assets'); } },
      } as unknown as Env);
      expect(res.status).toBe(500);
      expectNoStore(res);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: 'Error interno del servidor', code: 'internal_error' });
      expect(text).not.toContain('detalle-secreto-assets');
      expect(errSpy.mock.calls.flat().join(' ')).not.toContain('detalle-secreto-assets');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('cron con env roto resuelve y loguea solo nombres saneados', async () => {
    const logs: string[] = [];
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(' '));
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(' '));
    });
    try {
      let waited: Promise<unknown> | undefined;
      const cronCtx = {
        waitUntil: (p: Promise<unknown>) => { waited = p; },
        passThroughOnException: () => undefined,
      } as unknown as ExecutionContext;
      const brokenEnv = {
        APP_ENV: 'production',
        DB: { prepare: () => { throw new Error('token-secreto-cron'); } },
      } as unknown as Env;
      await worker.scheduled({} as ScheduledEvent, brokenEnv, cronCtx);
      expect(waited, 'scheduled debe registrar el trabajo en waitUntil').toBeDefined();
      await expect(waited).resolves.toBeUndefined();
      expect(logs.join('\n')).not.toContain('token-secreto-cron');
    } finally {
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});
