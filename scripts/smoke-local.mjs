#!/usr/bin/env node
/**
 * Smoke local reproducible — PANDITO MEDICAL AI.
 *
 * Modo normal (recomendado): crea un estado D1 temporal y aislado en
 * os.tmpdir(), aplica migraciones + seed demo, levanta `wrangler dev`
 * en 127.0.0.1 con puerto libre (o --port), corre las comprobaciones
 * (health demo, site con chequeo $1,200 MXN/40 min, horario lun-vie,
 * contacto visible 956 509 1964 (tel:/wa.me, solo contacto humano),
 * foto real de la doctora servida como asset, index demo con
 * noindex,nofollow y flags de disponibilidad demo sin espejo de
 * Google, 6 lugares
 * lun-vie, reserva, doble reserva 409, manage ver/reagendar/cancelar,
 * login sin/con Origin, dashboard, logout), cancela la cita de prueba,
 * apaga el servidor y borra el estado. TODOS los secretos/identificadores
 * de integración (Resend, Messenger/Meta, DeepSeek, Google Calendar,
 * Turnstile, sesión/cifrado) se fuerzan vacíos con --var y se quitan del
 * entorno de los hijos wrangler: adaptador de prueba, cero envíos externos
 * aunque exista un .dev.vars o variables reales en el shell.
 * No toca la D1 local de desarrollo (.wrangler/state), ni remota, ni
 * producción: solo acepta URLs localhost.
 *
 * Uso:
 *   node scripts/smoke-local.mjs
 *   node scripts/smoke-local.mjs --port 8791
 *   node scripts/smoke-local.mjs --persist-dir /tmp/mi-estado --keep
 *   node scripts/smoke-local.mjs --base-url http://127.0.0.1:8787
 *     (contra un servidor local ya levantado y sembrado; no lo apaga)
 *
 * Env: SMOKE_PORT, SMOKE_BASE_URL, SMOKE_PERSIST_DIR, SMOKE_KEEP_STATE=1,
 *      SMOKE_ADMIN_EMAIL, SMOKE_ADMIN_PASSWORD (default: cuenta demo del seed).
 * Salida: un paso por línea (✓/✗) + resumen. Exit 0 si todo pasa, 1 si
 * falla un paso, 2 si el uso es inseguro/inválido.
 * Nunca imprime PII, contraseñas, cookies ni el manage token: los
 * detalles ok no ecoan correo/teléfono y todo error pasa por
 * redactSecrets antes de salir.
 */
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', '.bin', 'wrangler');
const DB_NAME = 'pandito-medical-ai';
const TZ = 'America/Mexico_City';
const EXPECTED_LOCAL_STARTS = ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'];
const EXPECTED_DOCTOR_PHOTO = '/images/dra-blanca-carranza-900x1100.webp';
// Todo secreto/identificador de integración se fuerza vacío en el
// wrangler dev del smoke (gana sobre .dev.vars y sobre wrangler.jsonc):
// sin Resend/Messenger/DeepSeek/Google/Turnstile reales, sin espejo de
// Google, sin sesión/cifrado reales y sin URL pública real. Si el Worker
// gana una integración nueva, su secreto se agrega aquí a propósito.
const EMPTY_INTEGRATION_VARS = [
  'TURNSTILE_SECRET_KEY', 'TURNSTILE_SITE_KEY',
  'RESEND_API_KEY', 'RESEND_FROM_EMAIL',
  'META_PAGE_ACCESS_TOKEN', 'META_APP_SECRET', 'META_VERIFY_TOKEN', 'META_PAGE_ID',
  'DEEPSEEK_API_KEY', 'DEEPSEEK_MODEL',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI',
  'TOKEN_ENCRYPTION_KEY', 'SESSION_SECRET', 'APP_BASE_URL',
  // Candado de producción privada y puente Zapier: en el smoke local
  // también van vacíos (jamás el PSID real ni webhooks reales en local).
  'MESSENGER_TEST_PSID', 'ZAPIER_BRIDGE_SECRET', 'ZAPIER_OUTBOUND_WEBHOOK_URL',
];
const RUN_ID = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

/* ------------------------------------------------------------------ */
/* Args / seguridad                                                    */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const opts = {
    port: Number(process.env.SMOKE_PORT || 0),
    baseUrl: process.env.SMOKE_BASE_URL || '',
    persistDir: process.env.SMOKE_PERSIST_DIR || '',
    keep: process.env.SMOKE_KEEP_STATE === '1',
    adminEmail: process.env.SMOKE_ADMIN_EMAIL || 'admin@demo.panditomedical.ai',
    adminPassword: process.env.SMOKE_ADMIN_PASSWORD || 'DemoAdmin2026!',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Falta el valor de ${a}`);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--port') opts.port = Number(next());
    else if (a === '--base-url') opts.baseUrl = next();
    else if (a === '--persist-dir') opts.persistDir = next();
    else if (a === '--keep') opts.keep = true;
    // Sin eco del valor recibido: un argumento pegado por error podría
    // traer un token/credencial (p. ej. --token=...) y no debe imprimirse.
    else throw new Error('Argumento no reconocido (valor no impreso; usa --help)');
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`Puerto inválido: ${opts.port}`);
  }
  if (opts.baseUrl) {
    let url;
    // Sin eco del valor recibido: una URL pegada por error podría traer
    // credenciales y la salida del smoke no debe imprimirlas.
    try { url = new URL(opts.baseUrl); } catch { throw new Error('--base-url inválida (valor no impreso).'); }
    const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
    if (url.protocol !== 'http:' || !localHosts.has(url.hostname)) {
      // El smoke crea y cancela citas y entra como admin demo: jamás remoto.
      throw new Error('--base-url debe ser http://127.0.0.1:<puerto> (valor no impreso). Este smoke es solo local.');
    }
    if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
      throw new Error('--base-url debe ser solo el origen http://127.0.0.1:<puerto>, sin credenciales/ruta/query (valor no impreso).');
    }
    opts.baseUrl = url.origin;
    // Combinaciones que se ignorarían en silencio = falsa confianza:
    // con --base-url no hay estado propio que sembrar/conservar ni puerto
    // que elegir, así que se rechazan (incluidas las SMOKE_* del entorno).
    if (opts.port || opts.persistDir || opts.keep) {
      throw new Error('--base-url no se combina con --port/--persist-dir/--keep (ni SMOKE_PORT/SMOKE_PERSIST_DIR/SMOKE_KEEP_STATE): el servidor ajeno no se siembra ni se apaga.');
    }
  }
  // Solo cuentas demo del seed: jamás credenciales reales, ni por entorno.
  if (!/^[^\s@]+@demo\.panditomedical\.ai$/i.test(opts.adminEmail)) {
    throw new Error('SMOKE_ADMIN_EMAIL debe ser una cuenta @demo.panditomedical.ai del seed (valor no impreso). Este smoke no usa datos ni credenciales reales.');
  }
  return opts;
}

const HELP = `Smoke local PANDITO MEDICAL AI
  node scripts/smoke-local.mjs [--port N] [--persist-dir DIR] [--keep]
  node scripts/smoke-local.mjs --base-url http://127.0.0.1:8787
Sin --base-url: D1 temporal aislada + migraciones + seed + wrangler dev
en puerto libre; al final cancela su cita, apaga y borra el estado
(salvo --keep / --persist-dir, que se conserva). Ver docs/SMOKE.md.`;

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const results = [];
let currentStep = '';
// Valores exactos que jamás salen, aunque un cuerpo de respuesta o un
// log los ecoe en texto plano sin clave que los delate (contraseña
// demo usada, manage token, cookie de sesión). Se registran al
// conocerlos; redactSecrets los sustituye antes que ningún patrón.
const exactSecretsToRedact = new Set();
function registerSecretToRedact(value) {
  if (typeof value !== 'string' || value.length < 4) return;
  exactSecretsToRedact.add(value);
  // Formas en que el mismo valor puede ecoar en logs/cuerpos: URL-encoded
  // (manage token en una ruta, cookie) y escapado JSON (contraseña en un
  // cuerpo ecoado). Sin esto la redacción exacta solo caza el texto plano.
  try { exactSecretsToRedact.add(encodeURIComponent(value)); } catch { /* valor plano ya registrado */ }
  exactSecretsToRedact.add(JSON.stringify(value).slice(1, -1));
}
/** Solo los valores exactos registrados (sin patrones): para detalles ok. */
function redactExactSecrets(text) {
  let out = String(text);
  for (const secret of exactSecretsToRedact) out = out.split(secret).join('<redactado>');
  return out;
}
/**
 * Última red para la salida: los errores pueden traer cola de logs de
 * wrangler o cuerpo de respuesta; jamás se imprime un manage token,
 * cookie, Bearer ni contraseña/hash aunque aparezcan ahí.
 */
function redactSecrets(text) {
  return redactExactSecrets(text)
    .replace(/\/manage\/[^\s"'/?#]+/g, '/manage/<token>')
    // Hasta fin de línea: una Cookie trae varios pares nombre=valor
    // separados por ';' y redactar solo el primero dejaría el resto.
    .replace(/(authorization|cookie|set-cookie|x-api-key)\s*[:=]\s*[^\n]+/gi, '$1=<redactado>')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer <redactado>')
    // Claves JSON que CONTIENEN la palabra sensible (access_token,
    // client_secret, sessionToken...) o PII (fullName, patient, phone,
    // email, address...), no solo la clave exacta: un cuerpo de error
    // ecoado no filtra ni el valor secreto ni datos de la paciente,
    // aunque el teléfono venga con paréntesis u otro formato que los
    // patrones de abajo no reconocen.
    .replace(/("[^"]*(?:password|passwd|secret|token|session|api[_-]?key|credential|authorization|cookie|full[_-]?name|patient|phone|email|whatsapp|address|direccion|birth|curp)[^"]*"\s*:\s*")[^"]*"/gi, '$1<redactado>"')
    // Asignaciones estilo entorno/log (SESSION_SECRET=..., token: ...,
    // también con el valor entrecomillado): el nombre se conserva para
    // diagnosticar, el valor jamás sale.
    // SESSION cubre también la cookie pelona en un log (pm_session=...,
    // sessionId=...) sin la etiqueta Cookie:; API[_-]?KEY/PRIVATE[_-]?KEY
    // cubren el camelCase (apiKey=..., privateKey=...).
    .replace(/\b([A-Za-z0-9_]*(?:SECRET|TOKEN|SESSION|API[_-]?KEY|PASSWORD|PASSWD|PRIVATE[_-]?KEY|CREDENTIAL)[A-Za-z0-9_]*)\s*[:=]\s*"?[^\s"',}]+/gi, '$1=<redactado>')
    // PII en cuerpos de respuesta/logs ecoados en un error: correos y
    // teléfonos (10 dígitos, con o sin +52/espacios) no salen; los
    // datos demo/públicos de los pasos ok no pasan por aquí.
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email redactado>')
    .replace(/\+?52[\s-]?\d{3}[\s-]?\d{3}[\s-]?\d{4}\b/g, '<teléfono redactado>')
    .replace(/\b\d{3}[\s-]\d{3}[\s-]\d{4}\b/g, '<teléfono redactado>')
    .replace(/\b\d{10}\b/g, '<teléfono redactado>')
    .replace(/\b(?:pbkdf2|scrypt|bcrypt|argon2)[$:][^\s"',}]+/gi, '<hash redactado>');
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}
async function step(name, fn) {
  currentStep = name;
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}${detail ? ` — ${redactExactSecrets(detail)}` : ''} (${Date.now() - t0} ms)`);
    return detail;
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name} — ${redactSecrets(err.message)} (${Date.now() - t0} ms)`);
    throw err;
  }
}

async function freePort(exclude = new Set()) {
  // El socket de sondeo se cierra antes de que wrangler tome el puerto,
  // así que dos sondeos seguidos pueden devolver el MISMO puerto (el del
  // servidor y el del inspector chocarían): se excluyen los ya elegidos.
  for (let attempt = 0; attempt < 20; attempt++) {
    const port = await new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const { port: p } = srv.address();
        srv.close(() => resolve(p));
      });
    });
    if (!exclude.has(port)) return port;
  }
  throw new Error('No se encontró un puerto libre distinto para el inspector.');
}

/**
 * Env para wrangler: sin proxy (todo es local), sin telemetría y SIN
 * secretos reales del shell: ningún hijo (migraciones/seed/dev) recibe
 * tokens de Cloudflare ni llaves de integración, así un --local jamás
 * puede volverse remoto ni enviar nada fuera por una variable heredada.
 */
function childEnv() {
  const env = { ...process.env };
  // Prefijos completos de proveedor, no solo los nombres hoy conocidos:
  // una variable futura tipo GOOGLE_<algo> o WHATSAPP_<algo> tampoco se
  // hereda (la automatización es solo Messenger + Resend, y en el smoke
  // ni eso: todo adaptador de prueba). APP_ENV/DEMO_MODE/TIMEZONE se
  // fuerzan con --var en el dev; del shell no entra ninguna señal que
  // contradiga la demo.
  const stripPrefixes = [
    'CLOUDFLARE_', 'CF_', 'WRANGLER_', 'SMOKE_',
    'META_', 'GOOGLE_', 'RESEND_', 'DEEPSEEK_', 'TURNSTILE_', 'WHATSAPP_',
    'ZAPIER_', 'MESSENGER_',
  ];
  for (const k of Object.keys(env)) {
    // Sin distinción de mayúsculas: un `meta_...`/`google_...` en
    // minúsculas tampoco se hereda, aunque el binding sea en mayúsculas.
    const upper = k.toUpperCase();
    if (/proxy/i.test(k)
      || stripPrefixes.some((p) => upper.startsWith(p))
      || /(SECRET|TOKEN|API_KEY|PASSWORD|PRIVATE|CREDENTIAL)/i.test(k)
      || EMPTY_INTEGRATION_VARS.includes(upper)
      || ['APP_ENV', 'DEMO_MODE', 'TIMEZONE'].includes(upper)) delete env[k];
  }
  env.CI = 'true';
  env.WRANGLER_SEND_METRICS = 'false';
  return env;
}

/** Mata el grupo de procesos del hijo (wrangler + workerd), no solo el líder. */
function killGroup(child, signal) {
  try { process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch { /* ya salió */ } }
}

// Hijos cortos (migraciones/seed): la limpieza por señal también los mata
// antes de borrar el estado temporal, para que no sigan escribiendo en él.
const activeChildren = new Set();

function run(cmd, args, { timeoutMs = 180_000 } = {}) {
  return new Promise((resolve, reject) => {
    // detached: grupo propio, para poder matar también a los nietos
    // (workerd) en timeout/limpieza y no dejar procesos escribiendo el
    // estado temporal que se va a borrar.
    const child = spawn(cmd, args, { cwd: ROOT, env: childEnv(), detached: true });
    activeChildren.add(child);
    let out = '';
    let settled = false;
    const settle = (fn, value) => { if (!settled) { settled = true; fn(value); } };
    const timer = setTimeout(() => {
      killGroup(child, 'SIGKILL');
      settle(reject, new Error(`timeout (${timeoutMs / 1000}s): ${path.basename(cmd)} ${args.join(' ')}`));
    }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.once('error', (err) => { clearTimeout(timer); activeChildren.delete(child); settle(reject, err); });
    child.once('close', (code) => {
      clearTimeout(timer);
      activeChildren.delete(child);
      if (code === 0) settle(resolve, out);
      else settle(reject, new Error(`${path.basename(cmd)} ${args[0]} ${args[1] ?? ''} salió con código ${code}:\n${out.trim().split('\n').slice(-25).join('\n')}`));
    });
  });
}

async function http(base, method, urlPath, { body, headers = {}, timeoutMs = 30_000 } = {}) {
  let res;
  try {
    res = await fetch(`${base}${urlPath}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
  } catch (err) {
    // Fallo claro: qué petición, contra qué base y por qué (sin token:
    // el manage token va en la ruta, así que se redacta).
    const safePath = urlPath.replace(/\/manage\/[^/]+/, '/manage/<token>');
    throw new Error(`${method} ${safePath} sin respuesta de ${base}: ${err.cause?.message || err.message}`);
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* respuesta no JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

function localDatePlus(days) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const d = new Date(`${parts}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function localTime(iso) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(iso));
}

/* ------------------------------------------------------------------ */
/* Flujo principal                                                     */
/* ------------------------------------------------------------------ */

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`✗ ${redactSecrets(err.message)}`);
    process.exit(2);
  }
  if (opts.help) { console.log(HELP); return; }
  registerSecretToRedact(opts.adminPassword);

  let server = null;
  let serverLog = '';
  let stateDir = '';
  let ownStateDir = false;
  let base = opts.baseUrl;
  let manageToken = '';
  let cancelled = false;
  let interruptedSignal = '';
  let interruptedExitCode = 0;
  let cleanupFailed = false;
  // Total esperado fijo: 12 pasos de API; el modo normal suma 3 de
  // preparación (migraciones + seed + wrangler dev). El resumen usa este
  // denominador aunque falle un paso temprano, no los pasos intentados.
  const expectedTotal = opts.baseUrl ? 12 : 15;

  const waitClose = (child, ms) => (child.exitCode !== null || child.signalCode
    ? Promise.resolve()
    : Promise.race([
      new Promise((r) => child.once('close', r)),
      new Promise((r) => setTimeout(r, ms)),
    ]));

  const stopServer = async () => {
    const srv = server;
    server = null;
    if (!srv || srv.exitCode !== null || srv.signalCode) return;
    killGroup(srv, 'SIGTERM');
    await waitClose(srv, 5_000);
    if (srv.exitCode === null && !srv.signalCode) {
      killGroup(srv, 'SIGKILL');
      await waitClose(srv, 2_000);
    }
    if (srv.exitCode === null && !srv.signalCode) {
      cleanupFailed = true;
      console.log('  ⚠ limpieza: wrangler dev no salió ni con SIGKILL');
    }
  };

  const stopActiveChildren = async () => {
    const children = [...activeChildren].filter((c) => c.exitCode === null && !c.signalCode);
    for (const child of children) killGroup(child, 'SIGTERM');
    await Promise.all(children.map((c) => waitClose(c, 5_000)));
    for (const child of children) {
      if (child.exitCode === null && !child.signalCode) killGroup(child, 'SIGKILL');
    }
    await Promise.all(children.map((c) => waitClose(c, 2_000)));
    if (children.some((c) => c.exitCode === null && !c.signalCode)) {
      cleanupFailed = true;
      console.log('  ⚠ limpieza: un hijo de migraciones/seed no salió ni con SIGKILL');
    }
  };

  // Limpieza completa e idempotente, compartida por el finally y por
  // SIGINT/SIGTERM: cancelar la cita de prueba, matar wrangler (dev y
  // cualquier hijo de migraciones/seed) y borrar el estado temporal.
  // Nunca apaga un servidor ajeno (--base-url: server es null) ni borra
  // un --persist-dir / estado con --keep.
  let cleanupPromise = null;
  const cleanup = () => {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      if (manageToken && !cancelled && base) {
        try {
          const r = await http(base, 'POST', `/api/public/manage/${encodeURIComponent(manageToken)}/cancel`, { timeoutMs: 10_000 });
          if (r.status === 200 && r.json?.ok === true) {
            cancelled = true;
            console.log('  ↩ limpieza: cita de prueba cancelada');
          } else {
            cleanupFailed = true;
            console.log(`  ⚠ limpieza: cancelar la cita devolvió ${r.status}`);
          }
        } catch (err) {
          cleanupFailed = true;
          console.log(`  ⚠ limpieza: no se pudo cancelar la cita (${redactSecrets(err.message)})`);
        }
      }
      await stopActiveChildren();
      await stopServer();
      if (stateDir && ownStateDir && !opts.keep) {
        try {
          await rm(stateDir, { recursive: true, force: true });
          if (existsSync(stateDir)) throw new Error('el directorio sigue existiendo tras rm');
        } catch (err) {
          cleanupFailed = true;
          console.log(`  ⚠ limpieza: no se pudo borrar ${stateDir} (${redactSecrets(err.message)})`);
        }
      } else if (stateDir) {
        console.log(`  Estado conservado en: ${stateDir}`);
      }
    })();
    return cleanupPromise;
  };

  // Resumen una sola vez, lo imprima el final normal o el handler de
  // señal (que sale sin esperar a que el paso en curso se desenrede).
  let summaryPrinted = false;
  const printSummary = () => {
    if (summaryPrinted) return;
    summaryPrinted = true;
    const passed = results.filter((r) => r.ok).length;
    if (interruptedSignal) {
      console.log(`SMOKE INTERRUMPIDO (${interruptedSignal}): ${passed}/${expectedTotal} pasos ok`);
    } else {
      console.log(process.exitCode
        ? `SMOKE FALLÓ: ${passed}/${expectedTotal} pasos ok`
        : `SMOKE OK: ${passed}/${expectedTotal} pasos ok`);
    }
  };

  const onSignal = (signal, exitCode) => {
    if (interruptedSignal) return; // la primera señal manda; limpieza en curso
    interruptedSignal = signal;
    interruptedExitCode = exitCode;
    console.log(`\n  ⚠ ${signal}: limpiando (cancelar cita, matar wrangler, borrar temporal)…`);
    cleanup()
      .catch(() => { /* cleanup ya registra sus fallos */ })
      .finally(() => { printSummary(); process.exit(exitCode); });
  };
  process.on('SIGINT', () => onSignal('SIGINT', 130));
  process.on('SIGTERM', () => onSignal('SIGTERM', 143));

  console.log(`Smoke local PANDITO MEDICAL AI (run ${RUN_ID})`);
  try {
    if (!base) {
      assert(existsSync(WRANGLER), 'No está node_modules/.bin/wrangler: corre `npm ci` primero (este script no instala nada).');
      assert(existsSync(path.join(ROOT, 'dist', 'index.html')),
        'Falta dist/ (assets del Worker): corre `npm run build` primero.');

      // stateDir solo se asigna tras validar: si --persist-dir se
      // rechaza, la limpieza no debe anunciar un estado «conservado»
      // que jamás se usó.
      let candidateDir = opts.persistDir
        ? path.resolve(opts.persistDir)
        : await mkdtemp(path.join(os.tmpdir(), 'pandito-medical-smoke-'));
      ownStateDir = !opts.persistDir;
      if (opts.persistDir) {
        // Jamás sembrar sobre el estado de desarrollo ni dentro del repo
        // (ahí vive .wrangler/state con datos de dev): el estado del
        // smoke va fuera del proyecto, idealmente en un temporal. Se
        // resuelve componente a componente siguiendo symlinks aunque el
        // destino aún no exista (symlink roto/anidado tipo
        // /tmp/enlace-al-repo/no-existe/sub, que existsSync/realpathSync
        // no resuelven y dejaban pasar), reanexando el resto inexistente.
        const resolveWithSymlinks = (input) => {
          let pending = path.resolve(input).split(path.sep).filter(Boolean);
          let current = path.parse(input).root;
          for (let hops = 0; hops < 200 && pending.length; hops++) {
            const [head, ...rest] = pending;
            const next = path.join(current, head);
            let st;
            try { st = lstatSync(next); } catch {
              // No existe: el resto cuelga de lo ya resuelto.
              return path.join(current, ...pending);
            }
            if (st.isSymbolicLink()) {
              const target = path.resolve(path.dirname(next), readlinkSync(next));
              pending = [...target.split(path.sep).filter(Boolean), ...rest];
              current = path.parse(target).root;
            } else {
              current = next;
              pending = rest;
            }
          }
          return path.join(current, ...pending);
        };
        const realState = resolveWithSymlinks(candidateDir);
        const realRoot = (() => { try { return realpathSync(ROOT); } catch { return ROOT; } })();
        // Fuera = el relativo sube de verdad ('..' o '../...'): un
        // subdirectorio del repo llamado '..algo' da rel='..algo' y NO
        // está fuera, aunque empiece con dos puntos.
        const rel = path.relative(realRoot, realState);
        const outside = rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
        // Y tampoco un ancestro del repo (home, workspace, raíz): el
        // estado no debe envolver al proyecto.
        const relRootFromState = path.relative(realState, realRoot);
        const containsRoot = relRootFromState === ''
          || !(relRootFromState === '..' || relRootFromState.startsWith(`..${path.sep}`) || path.isAbsolute(relRootFromState));
        // Uso inseguro = exit 2 (como el resto de rechazos de uso).
        const usageAssert = (cond, message) => {
          if (!cond) throw Object.assign(new Error(message), { usage: true });
        };
        usageAssert(outside && !containsRoot,
          '--persist-dir debe estar fuera del proyecto (también tras resolver symlinks); no se siembra sobre .wrangler/state ni datos de desarrollo.');
        usageAssert(realState !== resolveWithSymlinks(os.homedir()) && realState !== path.parse(realState).root,
          '--persist-dir demasiado amplio (home o raíz).');
        usageAssert(!existsSync(realState) || statSync(realState).isDirectory(),
          '--persist-dir existe y no es un directorio.');
        candidateDir = realState;
      }
      stateDir = candidateDir;
      const port = opts.port || (await freePort());
      const inspectorPort = await freePort(new Set([port]));
      base = `http://127.0.0.1:${port}`;
      console.log(`  Estado D1 aislado: ${stateDir}`);
      console.log(`  Servidor: ${base} (inspector ${inspectorPort})`);

      await step('D1 local: migraciones', async () => {
        await run(WRANGLER, ['d1', 'migrations', 'apply', DB_NAME, '--local', '--persist-to', stateDir]);
        return 'aplicadas en el estado aislado';
      });
      await step('D1 local: seed demo (idempotente)', async () => {
        await run(WRANGLER, ['d1', 'execute', DB_NAME, '--local', '--persist-to', stateDir,
          '--file=migrations/seed-demo.sql']);
        return 'tenant demo + chequeo $1,200 + admin demo';
      });
      await step('wrangler dev local levanta', async () => {
        const srv = spawn(WRANGLER, [
          'dev', '--local', '--ip', '127.0.0.1', '--port', String(port),
          '--inspector-port', String(inspectorPort),
          '--persist-to', stateDir,
          '--show-interactive-dev-session=false',
          // Demo explícita: login demo permitido y sin Turnstile en el smoke.
          // TODOS los secretos de integración vacíos a propósito (ver
          // EMPTY_INTEGRATION_VARS): Resend/Messenger/DeepSeek/Google
          // quedan en adaptador de prueba (test_logged/desactivado) aunque
          // exista un .dev.vars con credenciales; el smoke jamás envía
          // nada fuera ni toca la agenda real.
          '--var', 'APP_ENV:demo', '--var', 'DEMO_MODE:true',
          '--var', `TIMEZONE:${TZ}`,
          ...EMPTY_INTEGRATION_VARS.flatMap((k) => ['--var', `${k}:`]),
        ], { cwd: ROOT, env: childEnv(), detached: true });
        server = srv;
        srv.stdout.on('data', (d) => { serverLog = (serverLog + d).slice(-8000); });
        srv.stderr.on('data', (d) => { serverLog = (serverLog + d).slice(-8000); });
        const deadline = Date.now() + 90_000;
        while (Date.now() < deadline) {
          if (srv.exitCode !== null || srv.signalCode) {
            throw new Error(`wrangler dev salió (código ${srv.exitCode ?? srv.signalCode}):\n${serverLog.trim().split('\n').slice(-25).join('\n')}`);
          }
          try {
            const r = await http(base, 'GET', '/api/health', { timeoutMs: 5_000 });
            if (r.status === 200 && r.json?.ok && r.json.demo === true && r.json.env === 'demo') {
              // Si el puerto ya lo ocupaba otro servidor, nuestro wrangler
              // muere al enlazar: dar un respiro y exigir que siga vivo,
              // para no dar por bueno el health de un servidor ajeno.
              await new Promise((res) => setTimeout(res, 300));
              if (srv.exitCode !== null || srv.signalCode) {
                throw new Error(`wrangler dev salió (código ${srv.exitCode ?? srv.signalCode}) aunque ${base} respondió health demo: ¿puerto ocupado por otro servidor?\n${serverLog.trim().split('\n').slice(-25).join('\n')}`);
              }
              return `escuchando en ${base} (demo)`;
            }
          } catch (err) {
            if (srv.exitCode !== null || srv.signalCode) throw err;
            /* aún no levanta */
          }
          await new Promise((r) => setTimeout(r, 500));
        }
        throw new Error(`wrangler dev no respondió /api/health en 90s:\n${serverLog.trim().split('\n').slice(-25).join('\n')}`);
      });
    } else {
      console.log(`  Contra servidor local ya levantado: ${base} (no se apaga ni se siembra)`);
    }

    /* --- API pública ------------------------------------------------ */
    await step('GET /api/health', async () => {
      const r = await http(base, 'GET', '/api/health');
      assert(r.status === 200 && r.json?.ok === true, `esperado 200 {ok:true}, recibido ${r.status} ${r.text.slice(0, 200)}`);
      assert(r.json.service === 'pandito-medical-ai', `service inesperado: ${r.json.service}`);
      // Antes de reservar nada: solo contra un servidor demo. Si no es
      // demo (p. ej. --base-url a un servidor con datos reales), se
      // detiene aquí sin crear citas ni entrar como admin.
      assert(r.json.demo === true,
        `esperado demo:true, recibido demo=${JSON.stringify(r.json.demo)} env=${JSON.stringify(r.json.env)}; este smoke solo corre contra demo, sin datos reales`);
      return `env=${r.json.env} demo=${r.json.demo}`;
    });

    let site = null;
    await step('GET /api/public/site?tenant=demo', async () => {
      const r = await http(base, 'GET', '/api/public/site?tenant=demo');
      site = r.json;
      assert(r.status === 200, `esperado 200, recibido ${r.status} ${r.text.slice(0, 200)}`);
      const svc = r.json.services?.find((s) => s.id === 'service-chequeo-completo');
      assert(svc, 'no viene el servicio service-chequeo-completo');
      assert(svc.priceCents === 120000 && svc.durationMinutes === 40 && svc.currency === 'MXN',
        `chequeo inesperado: ${svc.priceCents} centavos ${svc.currency} / ${svc.durationMinutes} min`);
      const featured = r.json.settings?.site?.featuredService;
      assert(featured?.id === 'service-chequeo-completo' && featured.priceCents === 120000
        && featured.priceLabel === '$1,200 MXN',
        `featuredService inesperado: id=${featured?.id} priceCents=${featured?.priceCents} priceLabel=${featured?.priceLabel}`);
      assert(r.json.tenant?.name === 'Ginecología Integral Gto',
        `tenant inesperado: ${r.json.tenant?.name}`);
      assert(r.json.tenant?.timezone === TZ,
        `timezone inesperada: ${r.json.tenant?.timezone}`);
      const clinic = r.json.clinics?.find((c) => c.id === 'clinic-demo');
      assert(clinic, 'no viene clinic-demo');
      const doctor = r.json.doctors?.find((d) => d.id === 'doctor-demo');
      assert(doctor, 'no viene doctor-demo');
      // Foto real de la doctora: enlazada en doctors[] y en settings.site,
      // y el asset same-origin realmente se sirve (no solo la ruta).
      assert(doctor.fullName === 'Dra. Blanca Carranza Sánchez', `doctora inesperada: ${doctor.fullName}`);
      assert(doctor.photoUrl === EXPECTED_DOCTOR_PHOTO,
        `doctor.photoUrl inesperada: ${doctor.photoUrl}`);
      assert(r.json.settings?.site?.doctorPhotoUrl === EXPECTED_DOCTOR_PHOTO,
        `settings.site.doctorPhotoUrl inesperada: ${r.json.settings?.site?.doctorPhotoUrl}`);
      let photoRes;
      try {
        photoRes = await fetch(`${base}${EXPECTED_DOCTOR_PHOTO}`, { signal: AbortSignal.timeout(15_000) });
      } catch (err) {
        throw new Error(`foto ${EXPECTED_DOCTOR_PHOTO} sin respuesta de ${base}: ${err.cause?.message || err.message}`);
      }
      const photoBytes = (await photoRes.arrayBuffer()).byteLength;
      assert(photoRes.status === 200 && (photoRes.headers.get('content-type') || '').includes('image/webp') && photoBytes > 0,
        `foto no servida: ${photoRes.status} ${photoRes.headers.get('content-type')} ${photoBytes} bytes`);
      // Contacto humano visible confirmado (solo contacto; la
      // automatización es Messenger, sin WhatsApp Cloud API).
      assert(r.json.phone === '956 509 1964' && r.json.phoneUrl === 'tel:+19565091964',
        `contacto visible inesperado: phone=${r.json.phone} phoneUrl=${r.json.phoneUrl}`);
      assert(clinic.phone === '956 509 1964', `clinic.phone inesperado: ${clinic.phone}`);
      // wa.me es solo el enlace de contacto humano autorizado: se
      // verifica el enlace publicado, sin automatización WhatsApp.
      assert(r.json.whatsapp === '956 509 1964' && r.json.whatsappUrl === 'https://wa.me/19565091964',
        `contacto wa.me inesperado: whatsapp=${r.json.whatsapp} whatsappUrl=${r.json.whatsappUrl}`);
      // Demo fuera de buscadores: el index servido (mismo paso, sin
      // sumar pasos al denominador) debe traer noindex,nofollow; se
      // retira solo en producción validada, nunca en la demo.
      const index = await http(base, 'GET', '/');
      assert(index.status === 200 && (index.headers.get('content-type') || '').includes('text/html'),
        `GET / inesperado: ${index.status} ${index.headers.get('content-type')}`);
      assert(/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex[^"']*nofollow[^"']*["']/i.test(index.text)
        || /<meta[^>]+content=["'][^"']*noindex[^"']*nofollow[^"']*["'][^>]+name=["']robots["']/i.test(index.text),
        'GET / sin meta robots noindex,nofollow: la demo no debe indexarse');
      // Honestidad: el seed vigente ya declara el espejo de Google
      // conectado en producción privada (availabilityDemo=false); en el
      // smoke local no hay credenciales Google (forzadas vacías), así
      // que solo se verifican los flags que declara la DB sembrada.
      assert(r.json.availabilityDemo === false && r.json.googleMirrorConnected === true,
        `flags de disponibilidad inesperados: availabilityDemo=${r.json.availabilityDemo} googleMirrorConnected=${r.json.googleMirrorConnected}`);
      const hours = (r.json.businessHours ?? []).filter((h) => h.dayOfWeek >= 1 && h.dayOfWeek <= 5);
      assert(hours.length === 5 && hours.every((h) => h.openTime === '16:40' && h.closeTime === '20:40'),
        `horario lun-vie inesperado: ${JSON.stringify(r.json.businessHours)}`);
      // Sin eco del teléfono/correo en la salida: se verifica el valor
      // exacto arriba, pero el detalle ok solo dice que pasó.
      return `${r.json.tenant?.name}; chequeo $1,200 MXN/40min; lun-vie 16:40-20:40; contacto tel/wa.me verificado; foto doctora servida (${photoBytes} bytes webp); index noindex,nofollow; flags espejo Google conectado (seed vigente)`;
    });

    const service = site.services.find((s) => s.id === 'service-chequeo-completo');
    const clinicId = service.clinicId || 'clinic-demo';
    const doctorId = service.doctorId || 'doctor-demo';

    // Primer día hábil (desde +2 días, por la anticipación mínima) con
    // los 6 lugares libres: salta bloqueos/citas demo sin depender de
    // una fecha fija, así el smoke no caduca ni choca al repetirse.
    let chosen = null;
    await step('GET availability: día con exactamente 6 lugares', async () => {
      const tried = [];
      const today = localDatePlus(0);
      for (let offset = 2; offset <= 30 && !chosen; offset++) {
        const date = addDays(today, offset);
        const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
        if (dow === 0 || dow === 6) continue;
        const q = new URLSearchParams({ tenant: 'demo', serviceId: service.id, clinicId, doctorId, date });
        const r = await http(base, 'GET', `/api/public/availability?${q}`);
        assert(r.status === 200, `availability ${date}: ${r.status} ${r.text.slice(0, 200)}`);
        // Cada respuesta de disponibilidad declara que es demo/ejemplo
        // mientras el espejo de Google no esté conectado.
        assert(r.json.availabilityDemo === false && r.json.googleMirrorConnected === true,
          `availability ${date} sin flags del seed vigente: availabilityDemo=${r.json.availabilityDemo} googleMirrorConnected=${r.json.googleMirrorConnected}`);
        assert(r.json.timezone === TZ, `availability timezone inesperada: ${r.json.timezone}`);
        assert(Array.isArray(r.json.slots), `availability ${date} sin slots[]: ${r.text.slice(0, 200)}`);
        tried.push(`${date}:${r.json.slots.length}`);
        if (r.json.slots.length === 6) chosen = { date, slots: r.json.slots };
      }
      assert(chosen, `ningún día hábil en +2..+30 tuvo 6 lugares (${tried.join(' ')})`);
      const starts = chosen.slots.map((s) => localTime(s.startAt));
      assert(JSON.stringify(starts) === JSON.stringify(EXPECTED_LOCAL_STARTS),
        `inicios locales inesperados: ${starts.join(', ')}`);
      for (const s of chosen.slots) {
        assert((new Date(s.endAt) - new Date(s.startAt)) / 60000 === 40,
          `slot no dura 40 min: ${s.startAt} -> ${s.endAt}`);
      }
      return `${chosen.date} ${starts.join(' ')} (${TZ})`;
    });

    const slot = chosen.slots[0];
    const digits = String(Date.now()).slice(-7);
    const bookingBody = (suffix, phoneTail) => ({
      tenantSlug: 'demo',
      serviceId: service.id,
      clinicId,
      doctorId,
      startAt: slot.startAt,
      patient: {
        fullName: 'Paciente Smoke Local',
        email: `smoke-${RUN_ID}-${suffix}@example.test`,
        phone: `473${phoneTail}`,
      },
      notifyChannel: 'email',
      consent: true,
    });

    let appointment = null;
    await step('POST /api/public/appointments (reserva)', async () => {
      const r = await http(base, 'POST', '/api/public/appointments', { body: bookingBody('a', digits) });
      assert(r.status === 201, `esperado 201, recibido ${r.status} ${r.text.slice(0, 300)}`);
      appointment = r.json.appointment;
      manageToken = r.json.manageToken || '';
      registerSecretToRedact(manageToken);
      assert(appointment?.id && appointment?.code, 'respuesta sin appointment.id/code');
      assert(manageToken.length >= 16, 'respuesta sin manageToken');
      assert(appointment.status === 'reserved', `status inesperado: ${appointment.status}`);
      return `folio ${appointment.code}, ${localTime(appointment.startAt)} local, status reserved`;
    });

    await step('Doble reserva mismo lugar -> 409 slot_taken', async () => {
      const other = bookingBody('b', String((Number(digits) + 1) % 10_000_000).padStart(7, '0'));
      const r = await http(base, 'POST', '/api/public/appointments', { body: other });
      assert(r.status === 409, `esperado 409, recibido ${r.status} ${r.text.slice(0, 300)}`);
      assert(r.json?.code === 'slot_taken', `code inesperado: ${r.json?.code}`);
      return 'segunda reserva rechazada, sin sobreventa';
    });

    await step('GET /api/public/manage/:token', async () => {
      const r = await http(base, 'GET', `/api/public/manage/${encodeURIComponent(manageToken)}`);
      assert(r.status === 200, `esperado 200, recibido ${r.status} ${r.text.slice(0, 200)}`);
      assert(r.json.appointment?.id === appointment.id, 'manage devuelve otra cita');
      assert(r.json.appointment.status === 'reserved', `status inesperado: ${r.json.appointment.status}`);
      assert(r.json.availabilityDemo === false && r.json.googleMirrorConnected === true,
        `manage sin flags del seed vigente: availabilityDemo=${r.json.availabilityDemo} googleMirrorConnected=${r.json.googleMirrorConnected}`);
      assert(r.json.phone === '956 509 1964',
        `manage sin contacto visible 956 509 1964: phone=${r.json.phone}`);
      assert(r.json.whatsappUrl === 'https://wa.me/19565091964',
        `manage sin contacto wa.me autorizado: whatsappUrl=${r.json.whatsappUrl}`);
      return `folio ${r.json.appointment.code} visible con su enlace, contacto y aviso demo`;
    });

    await step('POST manage reschedule al siguiente lugar', async () => {
      const target = chosen.slots[1];
      const r = await http(base, 'POST', `/api/public/manage/${encodeURIComponent(manageToken)}/reschedule`,
        { body: { startAt: target.startAt } });
      assert(r.status === 200, `esperado 200, recibido ${r.status} ${r.text.slice(0, 200)}`);
      assert(r.json.appointment?.id === appointment.id, 'reschedule devuelve otra cita');
      assert(Date.parse(r.json.appointment.startAt) === Date.parse(target.startAt),
        `reschedule no movió la cita: ${r.json.appointment.startAt} != ${target.startAt}`);
      assert(r.json.appointment.status === 'reserved', `status inesperado: ${r.json.appointment.status}`);
      // El lugar viejo se libera y el nuevo queda ocupado: siguen 5
      // libres, con 16:40 de vuelta y sin 17:20.
      const q = new URLSearchParams({ tenant: 'demo', serviceId: service.id, clinicId, doctorId, date: chosen.date });
      const avail = await http(base, 'GET', `/api/public/availability?${q}`);
      const starts = (avail.json?.slots ?? []).map((s) => localTime(s.startAt));
      assert(starts.length === 5 && starts.includes(EXPECTED_LOCAL_STARTS[0]) && !starts.includes(EXPECTED_LOCAL_STARTS[1]),
        `tras reagendar availability=${starts.join(' ')}, esperado 5 con ${EXPECTED_LOCAL_STARTS[0]} y sin ${EXPECTED_LOCAL_STARTS[1]}`);
      return `cita movida a ${localTime(target.startAt)} local; ${EXPECTED_LOCAL_STARTS[0]} libre de nuevo`;
    });

    await step('POST manage cancel + lugar liberado', async () => {
      const r = await http(base, 'POST', `/api/public/manage/${encodeURIComponent(manageToken)}/cancel`);
      assert(r.status === 200 && r.json?.ok === true, `esperado 200 {ok:true}, recibido ${r.status} ${r.text.slice(0, 200)}`);
      cancelled = true;
      const after = await http(base, 'GET', `/api/public/manage/${encodeURIComponent(manageToken)}`);
      assert(after.json?.appointment?.status === 'cancelled',
        `tras cancelar status=${after.json?.appointment?.status}`);
      const q = new URLSearchParams({ tenant: 'demo', serviceId: service.id, clinicId, doctorId, date: chosen.date });
      const avail = await http(base, 'GET', `/api/public/availability?${q}`);
      assert(avail.json?.slots?.length === 6,
        `tras cancelar availability=${avail.json?.slots?.length}, esperado 6`);
      return 'cita cancelled y el día vuelve a 6 lugares (idempotente)';
    });

    /* --- Auth + admin ----------------------------------------------- */
    await step('POST /api/auth/login sin Origin -> 403 csrf_forbidden', async () => {
      const r = await http(base, 'POST', '/api/auth/login', {
        body: { email: opts.adminEmail, password: opts.adminPassword },
      });
      assert(r.status === 403 && r.json?.code === 'csrf_forbidden',
        `esperado 403 csrf_forbidden, recibido ${r.status} ${r.text.slice(0, 200)}`);
      return 'CSRF exige Origin del mismo host';
    });

    let cookie = '';
    await step('POST /api/auth/login admin demo con Origin', async () => {
      const r = await http(base, 'POST', '/api/auth/login', {
        body: { email: opts.adminEmail, password: opts.adminPassword },
        headers: { origin: base },
      });
      assert(r.status === 200, `esperado 200, recibido ${r.status} ${r.text.slice(0, 200)}`);
      assert(r.json.user?.email === opts.adminEmail, `usuario inesperado: ${r.json.user?.email}`);
      assert(['clinic_admin', 'superadmin'].includes(r.json.user?.role),
        `rol inesperado: ${r.json.user?.role}`);
      const setCookie = r.headers.getSetCookie?.() ?? [r.headers.get('set-cookie')].filter(Boolean);
      cookie = (setCookie[0] || '').split(';')[0];
      registerSecretToRedact(cookie);
      registerSecretToRedact(cookie.split('=').slice(1).join('='));
      assert(cookie.includes('='), 'login sin cookie de sesión');
      assert(/httponly/i.test(setCookie.join(';')), 'cookie de sesión sin HttpOnly');
      return `admin demo (${r.json.user.role}), cookie HttpOnly`;
    });

    await step('GET /api/admin/dashboard con cookie', async () => {
      const r = await http(base, 'GET', '/api/admin/dashboard', {
        headers: { cookie, origin: base },
      });
      assert(r.status === 200, `esperado 200, recibido ${r.status} ${r.text.slice(0, 300)}`);
      const m = r.json.metrics ?? {};
      for (const k of ['appointmentsToday', 'upcoming7Days', 'totalPatients', 'activeServices']) {
        assert(typeof m[k] === 'number', `metrics.${k} no es número: ${m[k]}`);
      }
      assert(m.activeServices >= 1, `activeServices=${m.activeServices}`);
      assert(r.json.tenant?.slug === 'demo', `tenant inesperado: slug=${r.json.tenant?.slug}`);
      return `tenant demo, servicios activos=${m.activeServices}, pacientes=${m.totalPatients}, próximas 7d=${m.upcoming7Days}`;
    });

    await step('POST /api/auth/logout (limpieza de sesión)', async () => {
      const r = await http(base, 'POST', '/api/auth/logout', { headers: { cookie, origin: base } });
      assert(r.status === 200 && r.json?.ok === true, `esperado 200 {ok:true}, recibido ${r.status}`);
      // La sesión quedó revocada en servidor, no solo la cookie borrada:
      const after = await http(base, 'GET', '/api/admin/dashboard', { headers: { cookie, origin: base } });
      assert(after.status === 401, `tras logout dashboard esperado 401, recibido ${after.status}`);
      return 'sesión cerrada y revocada (dashboard 401 con la misma cookie)';
    });
  } catch (err) {
    if (interruptedSignal) {
      // La señal ya se anunció y su handler sale con 130/143 tras la
      // limpieza; no disfrazarlo de fallo de paso ni pisar ese código.
      process.exitCode = interruptedExitCode;
    } else {
      if (!results.some((r) => !r.ok)) console.log(`  ✗ ${currentStep || 'preparación'} — ${redactSecrets(err.message)}`);
      process.exitCode = err.usage ? 2 : 1;
    }
  } finally {
    await cleanup();
    if (cleanupFailed && !process.exitCode) process.exitCode = 1;
  }

  if (interruptedSignal) process.exitCode = interruptedExitCode;
  // Invariante de denominador: sin interrupción, una corrida ok ejecuta
  // exactamente los pasos esperados (15 completo / 12 --base-url). Si el
  // script gana o pierde un paso sin actualizar el total, esto falla en
  // vez de imprimir un 15/15 (o 16/15) engañoso.
  if (!interruptedSignal && !process.exitCode && results.length !== expectedTotal) {
    console.log(`  ✗ denominador: se ejecutaron ${results.length} pasos, esperados ${expectedTotal}`);
    process.exitCode = 1;
  }
  printSummary();
}

await main();
