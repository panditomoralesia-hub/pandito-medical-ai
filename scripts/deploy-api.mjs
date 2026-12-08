#!/usr/bin/env node
/**
 * deploy-api.mjs — esqueleto SEGURO de despliegue de PANDITO MEDICAL AI.
 *
 * Qué hace hoy:
 *   - Por defecto (y con --dry-run) SOLO valida el estado local
 *     (build/dist, bundle minificado si existe, wrangler.jsonc,
 *     migraciones) y lista, en orden, los pasos que haría un despliegue
 *     por API según docs/DEPLOY-API.md.
 *   - No hace llamadas de red, no crea recursos de Cloudflare, no sube
 *     el Worker ni assets, no aplica migraciones y no toca secretos.
 *   - No lee ni imprime credenciales: no usa variables de entorno de
 *     tokens, no lee .dev.vars/.env y no contiene ningún secreto. De
 *     los secretos solo maneja NOMBRES (cuál se carga y cuáles deben
 *     estar ausentes en la demo), nunca valores.
 *
 * Qué NO hace todavía (a propósito):
 *   - Ejecutar el despliegue. Pedir --execute sin confirmación explícita
 *     se rechaza; y aun con confirmación, este esqueleto se detiene antes
 *     de cualquier escritura y remite al coordinador, que es quien toca
 *     Cloudflare/GitHub (CONTRACT.md) siguiendo docs/DEPLOY.md (ruta
 *     wrangler) o docs/DEPLOY-API.md (ruta conector/API, con su prueba
 *     temprana de assets/JWT antes de crear recursos y sus condiciones
 *     de parada).
 *
 * Uso:
 *   node scripts/deploy-api.mjs              # dry-run (por defecto)
 *   node scripts/deploy-api.mjs --dry-run    # dry-run explícito
 *   node scripts/deploy-api.mjs --bundle=/tmp/pma-bundle/index.js
 *   node scripts/deploy-api.mjs --help
 *   --execute sin --confirm=DESPLEGAR-DEMO se rechaza (salida 2) y aun
 *   con confirmación este esqueleto no despliega: imprime el plan exacto
 *   (build/tests/smoke frescos, prueba assets/JWT antes de crear
 *   recursos, D1, migraciones+seed, R2 gratis, Worker con assets y
 *   bindings DB/MEDIA/ASSETS, cron cada 15 min, vars demo explícitas,
 *   APP_BASE_URL solo en un segundo PUT tras habilitar y verificar la
 *   URL real, SESSION_SECRET generado sin imprimirlo, verificación
 *   pública/reserva/admin y rollback) y se detiene ante cualquier paso
 *   que implique pago.
 *
 * Salida: 0 si la validación local pasa; 1 si falta build/dist u otro
 * requisito local; 2 si se pide ejecutar sin la confirmación requerida
 * o si se intenta ejecutar con este esqueleto.
 */

import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIRM_PHRASE = "DESPLEGAR-DEMO";
const DEFAULT_BUNDLE = "/tmp/pma-bundle/index.js";
// Límites Static Assets en Free (docs/DEPLOY-API.md §13).
const MAX_ASSET_FILES = 20000;
const MAX_ASSET_BYTES = 25 * 1024 * 1024;
// Bundle medido 2026-12-07: minificado 736,431 B; sin minificar
// 1,236,998 B (base64 ~1.65 MB, cerca del ARG_MAX típico de ~2 MB).
const BUNDLE_UNMINIFIED_HINT_BYTES = 1000000;
const BUNDLE_BASE64_WARN_BYTES = 1400000;
// Secretos por NOMBRE (nunca valores): en la demo solo se carga
// SESSION_SECRET; todos los demás deben estar AUSENTES para que las
// integraciones queden apagadas (cero salidas externas).
const DEMO_SECRET_TO_LOAD = "SESSION_SECRET";
const PROVIDER_SECRETS_MUST_BE_ABSENT = [
  "DEEPSEEK_API_KEY",
  "META_PAGE_ACCESS_TOKEN",
  "META_APP_SECRET",
  "META_VERIFY_TOKEN",
  "RESEND_API_KEY",
  "TURNSTILE_SECRET_KEY",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "TOKEN_ENCRYPTION_KEY",
];
// Config de integración no secreta pero igualmente ausente en la demo
// (misma lista que el smoke fuerza vacía en local): sin remitente de
// Resend, sin site key de Turnstile, sin modelo DeepSeek ni redirect
// de Google no hay media integración encendida. META_PAGE_ID es la
// única excepción deliberada (ID público; sin tokens no envía nada).
const DEMO_INTEGRATION_VARS_MUST_BE_ABSENT = [
  "TURNSTILE_SITE_KEY",
  "RESEND_FROM_EMAIL",
  "DEEPSEEK_MODEL",
  "GOOGLE_REDIRECT_URI",
];
const EXPECTED_MIGRATIONS = ["0001_init.sql", "0002_fixes.sql", "seed-demo.sql"];
// Foto optimizada de la demo: viaja como Static Assets same-origin.
// R2 MEDIA queda para un servido futuro; hoy no sirve la foto.
const REQUIRED_DEMO_PHOTO_ASSETS = [
  "images/dra-blanca-carranza-900x1100.webp",
  "images/dra-blanca-carranza-900x1100.jpg",
  "images/dra-blanca-carranza-720x880.webp",
  "images/dra-blanca-carranza-720x880.jpg",
];

const HELP = `Uso:
  node scripts/deploy-api.mjs [--dry-run] [--bundle=<ruta>]
                                    Valida local y lista pasos (defecto).
  node scripts/deploy-api.mjs --help        Muestra esta ayuda.

--bundle apunta al bundle del Worker generado con
  npx wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle
(por defecto se busca ${DEFAULT_BUNDLE} si existe; solo se lee su tamaño).

Este esqueleto nunca despliega ni crea recursos y no contiene credenciales.
El despliegue real lo hace el coordinador según docs/DEPLOY.md o
docs/DEPLOY-API.md, con autorización de Pandito.`;

function parseArgs(argv) {
  const args = { dryRun: false, execute: false, confirm: null, help: false, bundle: null };
  for (const arg of argv) {
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--execute") args.execute = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg.startsWith("--confirm=")) args.confirm = arg.slice("--confirm=".length);
    else if (arg.startsWith("--bundle=")) {
      args.bundle = arg.slice("--bundle=".length);
      if (!args.bundle) {
        console.error(`--bundle exige una ruta (--bundle=<ruta>).\n\n${HELP}`);
        process.exit(2);
      }
    } else {
      console.error(`Argumento no reconocido (valor no impreso).\n\n${HELP}`);
      process.exit(2);
    }
  }
  return args;
}

/** Quita comentarios // y /* *\/ de un JSONC sin tocar los strings. */
function stripJsoncComments(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inString) {
      out += c;
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

/** Quita comas finales (válidas en JSONC, no en JSON) sin tocar strings. */
function stripTrailingCommas(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] !== "}" && text[j] !== "]") out += c;
    } else {
      out += c;
    }
  }
  return out;
}

function parseJsonc(text) {
  return JSON.parse(stripTrailingCommas(stripJsoncComments(text)));
}

function listFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { recursive: true })) {
    const path = join(dir, entry);
    try {
      if (statSync(path).isFile()) files.push(path);
    } catch {
      // Entrada ilegible o symlink roto: se ignora aquí; si era un asset
      // necesario, el conteo/tamaño de abajo lo delata.
    }
  }
  return files.sort();
}

function newestMtimeMs(paths) {
  let newest = 0;
  for (const p of paths) {
    if (!existsSync(p)) continue;
    const files = statSync(p).isDirectory() ? listFiles(p) : [p];
    for (const f of files) newest = Math.max(newest, statSync(f).mtimeMs);
  }
  return newest;
}

const problems = [];
const warnings = [];
const ok = (msg) => console.log(`  [ok]    ${msg}`);
const warn = (msg) => {
  warnings.push(msg);
  console.log(`  [aviso] ${msg}`);
};
const fail = (msg) => {
  problems.push(msg);
  console.log(`  [falta] ${msg}`);
};

function validateLocal(bundlePath) {
  console.log("Validación local (sin red, sin credenciales):");

  // Node >=22.12 (DEPLOY-API §2): wrangler v4 y el build lo exigen.
  const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
  if (nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 12)) {
    ok(`Node ${process.versions.node} (>=22.12)`);
  } else {
    fail(`Node ${process.versions.node} es anterior a 22.12: build/wrangler pueden fallar (DEPLOY-API §2)`);
  }
  // hash-wasm calcula el hash BLAKE3 del manifest de assets (§6.1);
  // se instala --no-save, sin tocar package.json. Solo aviso: el
  // coordinador puede instalarlo justo antes de generar el manifest.
  if (existsSync(join(ROOT, "node_modules", "hash-wasm"))) {
    ok("hash-wasm presente (hash BLAKE3 del manifest de assets, DEPLOY-API §6.1)");
  } else {
    warn(
      "hash-wasm no instalado: antes del manifest correr " +
        "`npm i --no-save --package-lock=false hash-wasm` (DEPLOY-API §6.1); " +
        "sin él no hay hash exacto de assets",
    );
  }

  // package.json: scripts que CI y el runbook esperan.
  const pkgPath = join(ROOT, "package.json");
  if (!existsSync(pkgPath)) {
    fail("package.json no existe");
  } else {
    let pkg = null;
    try {
      pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      // Un JSON válido pero no-objeto (null, arreglo, string) no debe
      // saltarse la validación de scripts en silencio.
      if (typeof pkg !== "object" || pkg === null || Array.isArray(pkg)) {
        fail("package.json no es un objeto JSON");
        pkg = null;
      }
    } catch {
      fail("package.json no se pudo parsear como JSON");
      pkg = null;
    }
    if (pkg) {
      for (const script of ["build", "test", "typecheck"]) {
        if (pkg.scripts?.[script]) ok(`script npm "${script}" presente`);
        else fail(`script npm "${script}" ausente en package.json`);
      }
    }
  }
  if (existsSync(join(ROOT, "package-lock.json"))) ok("package-lock.json presente (npm ci)");
  else fail("package-lock.json ausente: CI usa npm ci y lo necesita");
  warn(
    "este dry-run NO ejecuta build/typecheck/tests/smoke ni accede a red: " +
      "antes de desplegar deben constar frescos y en verde (rebuild limpio, " +
      "npm run typecheck, npm test completo y la puerta de smoke completa " +
      "`npm run build && npm run smoke` con SMOKE OK: 15/15 y exit 0 sobre " +
      "el árbol congelado; un 12/12 con --base-url no la sustituye y el " +
      "14/14 histórico tampoco verifica el script endurecido)",
  );

  // build/dist: lo que se subiría como Static Assets.
  const distDir = join(ROOT, "dist");
  const distIndex = join(distDir, "index.html");
  if (!existsSync(distIndex)) {
    fail("dist/index.html no existe: corre primero `npm run build` (rebuild limpio, DEPLOY-API §2)");
  } else {
    const files = listFiles(distDir);
    const rel = (f) => relative(distDir, f).split("\\").join("/");
    const totalBytes = files.reduce((sum, f) => sum + statSync(f).size, 0);
    const largest = files.reduce((max, f) => Math.max(max, statSync(f).size), 0);
    ok(`dist/ presente: ${files.length} archivo(s), ${(totalBytes / 1024).toFixed(1)} KiB`);
    for (const f of files) {
      console.log(`          - /${rel(f)} (${statSync(f).size} B)`);
    }
    // Demo fuera de buscadores: el rebuild debe conservar el
    // noindex,nofollow de index.html en dist/index.html (se retira
    // solo en producción validada). Sin esto, no compartir URL alguna.
    const distIndexHtml = readFileSync(distIndex, "utf8");
    if (
      /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex[^"']*nofollow[^"']*["']/i.test(distIndexHtml) ||
      /<meta[^>]+content=["'][^"']*noindex[^"']*nofollow[^"']*["'][^>]+name=["']robots["']/i.test(distIndexHtml)
    ) {
      ok("dist/index.html conserva meta robots noindex,nofollow (demo no indexable)");
    } else {
      fail("dist/index.html sin meta robots noindex,nofollow: la demo quedaría indexable; corregir index.html y rebuild limpio antes de desplegar o compartir cualquier URL");
    }
    // Service worker de la demo: el rebuild debe copiar el actual
    // (VERSION = 'v6', DEPLOY-API §2); un dist/ viejo puede traer una
    // versión anterior y servir una SPA cacheada distinta.
    const distSw = join(distDir, "sw.js");
    if (!existsSync(distSw)) {
      fail("dist/sw.js no existe: rebuild limpio obligatorio (DEPLOY-API §2)");
    } else if (/VERSION\s*=\s*['"]v6['"]/.test(readFileSync(distSw, "utf8"))) {
      ok("dist/sw.js trae VERSION = 'v6'");
    } else {
      fail("dist/sw.js no trae VERSION = 'v6' (valor no impreso): dist/ viejo o service worker distinto; rebuild limpio antes de desplegar (DEPLOY-API §2)");
    }
    // Ningún symlink en dist/: el manifest de assets sigue symlinks al
    // leer contenido, así que uno apuntando fuera del build colaría un
    // archivo ajeno (incluso secreto local) como asset público.
    const symlinks = readdirSync(distDir, { recursive: true }).filter((entry) => {
      try {
        return lstatSync(join(distDir, entry)).isSymbolicLink();
      } catch {
        return false;
      }
    });
    if (symlinks.length > 0) {
      fail(`dist/ contiene ${symlinks.length} symlink(s) (rutas no impresas): rebuild limpio sin symlinks antes de generar el manifest de assets`);
    }
    if (!files.some((f) => rel(f).startsWith("assets/"))) {
      warn("dist/assets/ vacío o ausente: ¿build incompleto?");
    }
    const relFiles = new Set(files.map(rel));
    const missingPhotos = REQUIRED_DEMO_PHOTO_ASSETS.filter((name) => !relFiles.has(name));
    if (missingPhotos.length === 0) {
      ok(
        "foto demo optimizada completa en dist/images/: " +
          "900x1100.webp/.jpg y 720x880.webp/.jpg (assets same-origin; R2 MEDIA aún no sirve foto)",
      );
    } else {
      fail(
        "faltan variantes optimizadas de la foto demo en dist/images/: " +
          `${missingPhotos.join(", ")}; rebuild limpio y verificar las 4 antes de la prueba de assets`,
      );
    }
    for (const name of REQUIRED_DEMO_PHOTO_ASSETS) {
      const photoPath = join(distDir, name);
      if (existsSync(photoPath) && statSync(photoPath).size === 0) {
        fail(`variante de foto demo vacía en dist/: /${name}`);
      }
    }
    if (files.length > MAX_ASSET_FILES) {
      fail(`dist/ trae ${files.length} archivos: supera el límite Free de Static Assets (${MAX_ASSET_FILES})`);
    }
    if (largest > MAX_ASSET_BYTES) {
      fail("un archivo de dist/ supera 25 MiB (límite por archivo de Static Assets)");
    }
    // Tamaño por llamada execute: cada bucket viaja en base64 dentro
    // del argumento CLI (DEPLOY-API §1/§6.3). El archivo mayor manda:
    // si su base64 solo ya se acerca al ARG_MAX, su bucket no cabrá.
    const largestBase64 = Math.ceil(largest / 3) * 4;
    const totalBase64 = Math.ceil(totalBytes / 3) * 4;
    ok(
      `assets en base64: total ~${totalBase64} B en ${files.length} archivo(s); ` +
        `el mayor ~${largestBase64} B (una llamada execute por bucket, DEPLOY-API §6.3)`,
    );
    if (largestBase64 > BUNDLE_BASE64_WARN_BYTES) {
      warn("el asset mayor en base64 se acerca al ARG_MAX típico (~2 MB): su bucket puede no caber en una llamada execute (DEPLOY-API §1/§12)");
    }
    for (const special of ["_headers", "_redirects"]) {
      if (existsSync(join(distDir, special))) {
        warn(`dist/${special} existe: NO va en el manifest; su contenido va en assets.config del PUT (DEPLOY-API §6.1)`);
      }
    }
    // Frescura: si el frontend cambió después del build, dist/ está viejo.
    const srcNewest = newestMtimeMs([join(ROOT, "src"), join(ROOT, "public"), join(ROOT, "index.html")]);
    if (srcNewest > statSync(distIndex).mtimeMs + 1000) {
      fail("src/, public/ o index.html son más nuevos que dist/index.html: dist/ viejo; rebuild limpio obligatorio antes de desplegar (DEPLOY-API §2)");
    } else {
      ok("dist/ no parece más viejo que el frontend (igual: rebuild limpio antes de desplegar)");
    }
  }

  // Bundle del Worker: debe salir de `wrangler deploy --dry-run --minify`.
  // Solo se lee su tamaño (nunca su contenido) para estimar si cabe en
  // una llamada execute embebido en base64 (DEPLOY-API §1/§7).
  if (!existsSync(bundlePath)) {
    warn(
      "bundle del Worker no encontrado en la ruta indicada: generarlo minificado con " +
        "`npx wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle` (sin sesión; DEPLOY-API §2)",
    );
  } else if (!statSync(bundlePath).isFile()) {
    // Un directorio en --bundle no es un bundle: sin esto su tamaño de
    // carpeta pasaría como [ok] y daría falsa confianza.
    fail("la ruta de --bundle existe pero no es un archivo (valor no impreso): apunta al index.js minificado del Worker");
  } else {
    const size = statSync(bundlePath).size;
    const base64Bytes = Math.ceil(size / 3) * 4;
    ok(`bundle del Worker: ${size} B (base64 ~${base64Bytes} B en la llamada execute)`);
    if (size > BUNDLE_UNMINIFIED_HINT_BYTES) {
      warn("el bundle pasa de 1 MB: probablemente NO está minificado (medido: 736,431 B minificado vs 1,236,998 B sin minificar); regenerar con --minify");
    }
    if (base64Bytes > BUNDLE_BASE64_WARN_BYTES) {
      warn("el base64 del bundle se acerca al ARG_MAX típico (~2 MB): riesgo de que la llamada execute no quepa (DEPLOY-API §1/§12 Plan C)");
    }
    // Frescura: un bundle anterior al código del Worker desplegaría
    // lógica vieja sin que la API lo note (mismo criterio que dist/).
    const workerNewest = newestMtimeMs([join(ROOT, "worker"), join(ROOT, "wrangler.jsonc")]);
    if (workerNewest > statSync(bundlePath).mtimeMs + 1000) {
      fail("worker/ o wrangler.jsonc son más nuevos que el bundle: bundle viejo; regenerar con `npx wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle`");
    } else {
      ok("bundle no parece más viejo que worker/ (igual: regenerarlo en la puerta previa)");
    }
  }

  // wrangler.jsonc: bindings esperados (solo lectura; nunca se edita aquí).
  const wranglerPath = join(ROOT, "wrangler.jsonc");
  if (!existsSync(wranglerPath)) {
    fail("wrangler.jsonc no existe");
  } else {
    let config = null;
    try {
      config = parseJsonc(readFileSync(wranglerPath, "utf8"));
      // Un JSONC válido pero no-objeto (null, arreglo, string) no debe
      // saltarse toda la validación de bindings/vars en silencio.
      if (typeof config !== "object" || config === null || Array.isArray(config)) {
        fail("wrangler.jsonc no es un objeto JSONC");
        config = null;
      }
    } catch {
      fail("wrangler.jsonc no se pudo parsear como JSONC");
      config = null;
    }
    if (config) {
      if (config.name === "pandito-medical-ai") ok("Worker: pandito-medical-ai");
      else fail("nombre de Worker en wrangler.jsonc no es pandito-medical-ai (valor no impreso)");
      if (config.main === "worker/index.ts") ok("main: worker/index.ts");
      else fail("main en wrangler.jsonc no es worker/index.ts (valor no impreso)");
      if (
        typeof config.compatibility_date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(config.compatibility_date)
      ) {
        ok(`compatibility_date: ${config.compatibility_date}`);
      } else {
        fail("compatibility_date ausente o sin formato YYYY-MM-DD en wrangler.jsonc (valor no impreso)");
      }
      if (Array.isArray(config.compatibility_flags) && config.compatibility_flags.includes("nodejs_compat")) ok("compatibility_flags incluye nodejs_compat");
      else fail("compatibility_flags no incluye nodejs_compat (el PUT debe replicarlo, DEPLOY-API §7)");
      if (config.workers_dev === true) ok("workers_dev: true (se habilita por API en el paso 6 del plan)");
      else fail("workers_dev no es true en wrangler.jsonc: la demo debe habilitarse solo en workers.dev, sin dominio definitivo (DEPLOY-API §9)");
      if (config.observability?.enabled === true) ok("observability.enabled: true");
      else fail("observability.enabled no es true en wrangler.jsonc (el PUT debe replicarlo para revisar logs sin secretos)");
      // Overrides por entorno (env.production.vars/routes/...): la demo
      // es una sola config fail-closed; un override podría encender
      // producción o un dominio por la ruta wrangler sin que el plan
      // API lo replique. Se rechaza, no se ignora en silencio.
      if (
        config.env !== undefined &&
        !(config.env && typeof config.env === "object" && Object.keys(config.env).length === 0)
      ) {
        fail("wrangler.jsonc trae env.* (overrides por entorno): no autorizado en la demo; una sola config demo fail-closed");
      }
      // Claves top-level fuera de la config demo documentada: solo se
      // nombra la clave (nunca su valor) para que el coordinador la
      // revise; p. ej. account_id fijaría una cuenta sin verificar,
      // tail_consumers/logpush sacarían logs a otro destino.
      const knownTopLevel = new Set([
        "$schema", "name", "main", "compatibility_date", "compatibility_flags",
        "workers_dev", "vars", "assets", "triggers", "d1_databases",
        "r2_buckets", "observability",
        // Ya rechazadas abajo con su propio [falta]; no duplicar aviso.
        "route", "routes", "custom_domains", "env",
        "kv_namespaces", "queues", "services", "durable_objects", "vectorize",
        "hyperdrive", "ai", "browser", "workflows", "analytics_engine_datasets",
        "dispatch_namespaces", "mtls_certificates",
      ]);
      for (const key of Object.keys(config)) {
        if (!knownTopLevel.has(key)) {
          warn(`clave top-level no esperada en wrangler.jsonc: ${key} (solo nombre; verificar que no fije cuenta, dominio, destino de logs ni una integración)`);
        }
      }
      for (const key of ["route", "routes", "custom_domains"]) {
        const value = config[key];
        if (value !== undefined && !(Array.isArray(value) && value.length === 0)) {
          fail(`wrangler.jsonc trae ${key}: no autorizado en la demo (sin dominio definitivo ni rutas de pago)`);
        }
      }
      for (const key of [
        "kv_namespaces",
        "queues",
        "services",
        "durable_objects",
        "vectorize",
        "hyperdrive",
        "ai",
        "browser",
        "workflows",
        "analytics_engine_datasets",
        "dispatch_namespaces",
        "mtls_certificates",
      ]) {
        const value = config[key];
        const nonEmpty =
          (Array.isArray(value) && value.length > 0) ||
          (value && typeof value === "object" && Object.keys(value).length > 0);
        if (nonEmpty) {
          fail(`binding/config extra no esperado en wrangler.jsonc: ${key} (solo DB, MEDIA y ASSETS en la demo)`);
        }
      }

      const d1List = Array.isArray(config.d1_databases) ? config.d1_databases : [];
      const d1 = d1List[0];
      if (d1List.length === 1 && d1?.binding === "DB" && d1?.database_name === "pandito-medical-ai") {
        // Solo se imprime el valor conocido; uno arbitrario no hace eco
        // (podría ser un secreto pegado por error en la config).
        if (d1.migrations_dir === undefined || d1.migrations_dir === "migrations") {
          ok("D1 binding DB -> pandito-medical-ai (migraciones: migrations)");
        } else {
          fail("migrations_dir en wrangler.jsonc no es \"migrations\" (valor no impreso): el plan y el smoke aplican migrations/0001, 0002 y seed-demo.sql");
        }
        if (!d1.database_id || d1.database_id === "REPLACE_AFTER_CREATE") {
          warn("database_id sigue en placeholder honesto REPLACE_AFTER_CREATE: la D1 aún no existe; se reemplaza solo tras crearla y verificar su UUID (no es un secreto)");
        } else if (
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d1.database_id)
        ) {
          ok("database_id con formato UUID en wrangler.jsonc (valor no impreso; verificar contra la D1 real antes de desplegar)");
        } else {
          fail("database_id en wrangler.jsonc no es placeholder ni UUID válido (valor no impreso): no inventar ni reutilizar un ID sin verificar la D1 real");
        }
      } else {
        fail("debe haber exactamente un binding D1 \"DB\" -> pandito-medical-ai en wrangler.jsonc");
      }
      // remote:true haría que wrangler dev/migraciones locales tocaran
      // la D1/R2 remota: la demo local y el smoke son solo locales.
      if (d1?.remote === true) {
        fail("binding D1 con remote:true en wrangler.jsonc: lo local jamás debe tocar la D1 remota");
      }
      if (d1?.preview_database_id !== undefined) {
        warn("binding D1 trae preview_database_id (valor no impreso): verificar que no apunte a una base ajena antes de cualquier uso local");
      }
      const r2List = Array.isArray(config.r2_buckets) ? config.r2_buckets : [];
      const r2 = r2List[0];
      if (r2List.length === 1 && r2?.binding === "MEDIA" && r2?.bucket_name === "pandito-medical-ai-media") {
        ok("R2 binding MEDIA -> pandito-medical-ai-media (privado, capa gratis)");
      } else {
        fail("debe haber exactamente un binding R2 \"MEDIA\" -> pandito-medical-ai-media en wrangler.jsonc");
      }
      if (r2?.remote === true) {
        fail("binding R2 con remote:true en wrangler.jsonc: lo local jamás debe tocar el bucket remoto");
      }
      if (config.assets?.binding === "ASSETS" && config.assets?.directory === "./dist") {
        ok("Assets binding ASSETS -> ./dist");
      } else if (config.assets?.binding === "ASSETS") {
        // El valor arbitrario no se imprime; el [falta] de abajo lo detalla.
        warn("Assets binding ASSETS presente, pero assets.directory no es ./dist (valor no impreso)");
      } else fail("binding de assets \"ASSETS\" ausente en wrangler.jsonc");
      if (config.assets?.directory !== "./dist") {
        fail("assets.directory no es ./dist (valor no impreso): el manifest sale de dist/");
      }
      if (config.assets?.run_worker_first) {
        fail("assets.run_worker_first está activo en wrangler.jsonc: no es la config demo documentada; revisar antes de desplegar");
      }
      if (config.assets?.not_found_handling === "single-page-application") {
        ok("assets.not_found_handling: single-page-application");
      } else {
        fail("assets.not_found_handling no es single-page-application (valor no impreso)");
      }
      console.log("          /api/health exige DB + MEDIA + ASSETS: si falta un binding responde 503");
      const crons = Array.isArray(config.triggers?.crons) ? config.triggers.crons : [];
      if (crons.length === 1 && crons[0] === "*/15 * * * *") ok("cron: */15 * * * *");
      else fail("cron en wrangler.jsonc no es exactamente */15 * * * * (valor no impreso)");

      // Vars demo exactas. Nunca se imprimen valores arbitrarios de la
      // config: solo se confirman los valores demo conocidos y no
      // sensibles; cualquier desviación se reporta sin eco del valor,
      // por si alguien metió un secreto en vars por error.
      const vars =
        config.vars && typeof config.vars === "object" && !Array.isArray(config.vars)
          ? config.vars
          : {};
      if (config.vars !== undefined && vars !== config.vars) {
        fail("vars en wrangler.jsonc no es un objeto (valor no impreso): las vars demo deben declararse como objeto");
      }
      const expectedVars = {
        APP_ENV: "demo",
        DEMO_MODE: "true",
        TIMEZONE: "America/Mexico_City",
      };
      for (const [name, expected] of Object.entries(expectedVars)) {
        if (vars[name] === expected) ok(`var ${name}=${expected}`);
        else fail(`var ${name} no es "${expected}" (valor no impreso): la demo es fail-closed y exige APP_ENV=demo + DEMO_MODE=true`);
      }
      if (vars.META_PAGE_ID === "1121622451045438") {
        ok("var META_PAGE_ID correcta (ID público; sin tokens, Messenger sigue apagado)");
      } else {
        fail("var META_PAGE_ID ausente o distinta a la página demo documentada (valor no impreso)");
      }
      // Secretos por nombre: ninguno debe vivir en vars (plain_text).
      for (const name of [DEMO_SECRET_TO_LOAD, ...PROVIDER_SECRETS_MUST_BE_ABSENT]) {
        if (name in vars) {
          fail(`var ${name} presente en wrangler.jsonc (valor no impreso): los secretos no van en vars; en la demo solo se carga SESSION_SECRET por API y el resto debe estar ausente`);
        }
      }
      for (const name of DEMO_INTEGRATION_VARS_MUST_BE_ABSENT) {
        if (name in vars) {
          fail(`var ${name} presente en wrangler.jsonc (valor no impreso): config de integración que en la demo debe estar ausente (integraciones apagadas; el smoke la fuerza vacía en local)`);
        }
      }
      const knownVars = new Set([...Object.keys(expectedVars), "META_PAGE_ID", "APP_BASE_URL"]);
      for (const name of Object.keys(vars)) {
        if (!knownVars.has(name) && name !== DEMO_SECRET_TO_LOAD && !PROVIDER_SECRETS_MUST_BE_ABSENT.includes(name) && !DEMO_INTEGRATION_VARS_MUST_BE_ABSENT.includes(name)) {
          warn(`var no esperada en wrangler.jsonc: ${name} (solo nombre; verificar que no sea un secreto ni active una integración)`);
        }
      }
      if ("APP_BASE_URL" in vars) {
        // Igualdad exacta sin imprimir el valor: ni credenciales, ni
        // query/hash, ni puerto, ni slash final pegados a la URL
        // esperada (un ?token=... pasaría un chequeo por hostname y
        // terminaría en cada enlace absoluto que genere la demo). La
        // igualdad con la URL real se verifica tras habilitar
        // workers.dev (paso 6 del plan).
        const valid =
          vars.APP_BASE_URL === "https://pandito-medical-ai.pandito-mx.workers.dev";
        if (valid) {
          warn("APP_BASE_URL ya está en wrangler.jsonc (valor no impreso): este dry-run offline NO verifica que la URL exista; solo es válida si workers.dev ya fue habilitado y esa URL real respondió exacta");
        } else {
          fail("APP_BASE_URL en wrangler.jsonc no es https://pandito-medical-ai.pandito-mx.workers.dev sin slash final (valor no impreso)");
        }
      } else {
        ok("APP_BASE_URL aún no fijada (correcto hoy: no hay Worker ni URL real; se fija solo tras habilitar workers.dev y verificar la URL que responde, paso 6)");
      }
    }
  }

  // Migraciones que se aplicarían (orden exacto; seed solo demo).
  const migrationsDir = join(ROOT, "migrations");
  if (!existsSync(migrationsDir)) {
    fail("carpeta migrations/ no existe");
  } else {
    const sql = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    if (JSON.stringify(sql) === JSON.stringify(EXPECTED_MIGRATIONS)) {
      ok(`migraciones en orden: ${sql.join(", ")}`);
    } else {
      fail(
        `migraciones distintas a las esperadas (${EXPECTED_MIGRATIONS.join(", ")}): ` +
          `encontradas ${sql.join(", ") || "ninguna"}; actualizar docs/DEPLOY-API.md y este script antes de desplegar`,
      );
    }
    for (const name of sql) {
      const size = statSync(join(migrationsDir, name)).size;
      if (size === 0) fail(`migración ${name} está vacía`);
      else console.log(`          - ${name} (${size} B, base64 ~${Math.ceil(size / 3) * 4} B en su llamada /query)`);
    }
    if (sql.includes("seed-demo.sql")) {
      warn("seed-demo.sql es SOLO demo (datos y contraseñas ficticias): nunca sobre una base con pacientes reales");
    }
  }

  // Archivos que jamás deben viajar al repo ni a un despliegue.
  for (const name of [".dev.vars", ".env"]) {
    if (existsSync(join(ROOT, name))) {
      warn(`${name} existe localmente: es secreto local, no subir a GitHub ni imprimir su contenido`);
    }
  }
}

function listSteps() {
  console.log(`
Plan exacto del despliegue por API (NO ejecutado; detalle en
docs/DEPLOY-API.md §11, orden: build/tests/smoke frescos -> cuenta ->
prueba assets/JWT -> D1 -> R2 -> assets -> Worker sin APP_BASE_URL ->
cron/subdomain -> verificar URL real -> segundo PUT con APP_BASE_URL ->
SESSION_SECRET -> verificación -> rollback si algo falla):

  Puerta previa (sin esto no se crea nada): rebuild limpio de dist/
     (conservando el noindex,nofollow de la demo en dist/index.html),
     typecheck, suite completa de tests y puerta de smoke completa
     en la misma corrida sobre el árbol congelado
     (npm run build && npm run smoke -> SMOKE OK: 15/15, exit 0;
     12/12 con --base-url y el 14/14 histórico no la sustituyen);
     bundle minificado generado; y las 4 variantes
     optimizadas de la foto presentes en dist/images/
     (900x1100.webp/.jpg y 720x880.webp/.jpg). La foto va como assets
     demo same-origin; R2 MEDIA es futuro y hoy no tiene servido.

  0. Cuenta y URL (solo lectura): verificar que es la cuenta Cloudflare
     de Pandito (debe verse el bucket pandito-mx-product-images de
     PANDITO MX; si no, cuenta equivocada: detenerse) y leer el
     subdominio workers.dev de la cuenta (verificado: pandito-mx).
     Estado esperado hoy: NO existen la D1, el bucket R2 ni el Worker
     de PANDITO MEDICAL AI; si alguno aparece, detenerse y reconciliar
     antes de crear o reutilizar (nunca duplicar). Con el subdominio
     solo se conoce la URL ESPERADA
     (https://pandito-medical-ai.pandito-mx.workers.dev): todavía no
     existe, no se comparte y NO se fija APP_BASE_URL todavía.
     API (solo lectura, una llamada execute): GET /accounts/{id}/workers/subdomain,
     GET /accounts/{id}/d1/database?name=pandito-medical-ai,
     GET /accounts/{id}/r2/buckets, GET /accounts/{id}/workers/scripts.
     Devolver solo: subdomain, nombres/uuid D1, nombres de buckets y si
     existe el Worker. Parar si falta pandito-mx-product-images o si ya
     existe alguno de los tres recursos de la demo.
  1. Prueba de assets ANTES de crear recursos: sesión con un archivo
     diminuto (/__probe.txt) e intento de subida por buckets. La subida
     exige Authorization Bearer con el JWT de sesión y el conector no
     permite fijar headers: si da 401/403, detenerse en esta ruta, no
     insistir ni mandar el JWT en query/body/logs; Plan B/C de
     DEPLOY-API §12 (SPA embebida o login OAuth de wrangler). La prueba
     no crea D1/R2/Worker: a lo sumo deja contenido huérfano de assets
     y una sesión que expira en 1 h.
     API: POST /accounts/{id}/workers/scripts/pandito-medical-ai/assets-upload-session
     body {manifest:{"/__probe.txt":{hash:BLAKE3("b2s="+"txt")[:32],size:2}}}
     y luego POST /accounts/{id}/workers/assets/upload?base64=true
     multipart con una parte nombre=<hash>, contenido "b2s=" (base64 de
     "ok"), tipo text/plain; charset=utf-8. Devolver solo {ok} o el
     status de error: JAMÁS el JWT de sesión/completado. 201/202 = ruta
     viable; 401/403 = Plan B/C, sin reintentar con el JWT en query/body.
  2. D1: crear la base pandito-medical-ai si no existe (capa gratis),
     guardar su database_id en wrangler.jsonc (no es secreto; aún sin
     repo de GitHub: commitear y verificar el commit remoto cuando el
     repo exista, no afirmar subida antes), aplicar en orden
     0001_init.sql, 0002_fixes.sql y seed-demo.sql (solo demo),
     registrando los tres en d1_migrations. Verificar tenant-demo con
     is_demo=1, usuarios demo y servicios > 0. Ojo: 0002 no es
     idempotente; si una llamada falla o el resultado se desconoce,
     verificar d1_migrations/esquema antes de reintentar, nunca a ciegas.
     API: POST /accounts/{id}/d1/database body
     {name:"pandito-medical-ai",primary_location_hint:"wnam"} -> guardar
     result.uuid (verificar re-listando con ?name= que coincide; ese UUID
     real va al binding DB y a wrangler.jsonc, nunca inventado). SQL por
     POST /accounts/{id}/d1/database/{uuid}/query body {sql:"..."}: primero
     CREATE TABLE IF NOT EXISTS d1_migrations, SELECT name FROM
     d1_migrations para saltar lo aplicado, y por archivo una llamada con
     el SQL íntegro + INSERT INTO d1_migrations (name) values ('<archivo>');
     Devolver solo success/changes por sentencia. Verificación §4.4:
     tenant-demo is_demo=1, usuarios demo, servicios>0, 3 filas en
     d1_migrations. Si /query rechaza PRAGMA foreign_keys, quitar solo esa
     línea al enviar y anotarlo.
  3. R2: crear el bucket privado pandito-medical-ai-media si no existe
     (capa gratis, Standard, sin r2.dev ni dominio público). Si
     Cloudflare devuelve 10042 NotEntitled (403): detenerse.
     API: POST /accounts/{id}/r2/buckets body
     {name:"pandito-medical-ai-media",locationHint:"wnam"} (Standard por
     defecto, privado, sin r2.dev). Verificar con GET /accounts/{id}/r2/buckets
     que aparece. 10042/403 = parada total: nada de checkout ni método de
     pago; solo capa gratis y solo si es gratis se crea.
  4. Assets reales: manifest de todo dist/ (rebuild limpio previo,
     incluidas las 4 variantes de foto en /images/) con
     hash BLAKE3(base64+extensión)[:32], sesión creada justo antes de
     subir (JWT de 1 h), subida por buckets y JWT de completado para
     el PUT. Los JWT (sesión y completado) son secretos: nunca
     imprimirlos ni guardarlos en archivos, GitHub, chat o logs; si
     caducan, sesión nueva con el mismo manifest.
     API: POST .../workers/scripts/pandito-medical-ai/assets-upload-session
     body {manifest:{"/ruta":{hash,size},...}} con TODOS los archivos de
     dist/ (hash BLAKE3(base64+extensión)[:32]); si buckets=[] el JWT de
     sesión ya es el de completado. Si hay buckets: POST
     /accounts/{id}/workers/assets/upload?base64=true, una llamada por
     bucket, parte por archivo (nombre=hash, contenido=base64 como texto,
     Content-Type=MIME del archivo); 202 en intermedios, 201 con JWT de
     completado al final. Devolver solo conteos/estados, nunca los JWT.
  5. Worker: PUT multipart con el bundle MINIFICADO
     (wrangler deploy --dry-run --minify) y bindings exactos DB (D1
     pandito-medical-ai), MEDIA (R2 pandito-medical-ai-media) y ASSETS
     (/api/health responde 503 si falta cualquiera), vars demo
     explícitas APP_ENV=demo, DEMO_MODE=true,
     TIMEZONE=America/Mexico_City y META_PAGE_ID de wrangler.jsonc,
     SIN APP_BASE_URL todavía (la URL aún no es real), assets
     not_found_handling
     single-page-application, observability y keep_bindings
     [secret_text, secret_key] para no perder secretos entre deploys.
     API: PUT /accounts/{id}/workers/scripts/pandito-medical-ai multipart
     con parte metadata (application/json) {main_module:"worker.js",
     compatibility_date de wrangler.jsonc, compatibility_flags:
     ["nodejs_compat"], bindings:[{type:"d1",name:"DB",database_id:
     "<UUID real del paso 2>"},{type:"r2_bucket",name:"MEDIA",bucket_name:
     "pandito-medical-ai-media"},{type:"assets",name:"ASSETS"},
     plain_text APP_ENV=demo, DEMO_MODE=true,
     TIMEZONE=America/Mexico_City, META_PAGE_ID de wrangler.jsonc],
     assets:{jwt:"<JWT completado paso 4>",config:{not_found_handling:
     "single-page-application"}}, keep_bindings:["secret_text",
     "secret_key"], observability:{enabled:true}} y parte worker.js
     (application/javascript+module) con el bundle minificado. Sin
     APP_BASE_URL en este PUT. Devolver solo {id,etag}.
  6. Cron y subdomain: PUT de schedules con */15 * * * * (reemplaza los
     del Worker; límite Free de 5 por cuenta: no borrar crons ajenos) y
     habilitar este Worker en workers.dev (previews apagadas), sin crear
     ni cambiar el subdominio de la cuenta. Verificar que la URL real
     responde y anotarla exacta, sin slash final. Solo entonces,
     segundo PUT completo (todos los bindings DB/MEDIA/ASSETS + vars
     demo + keep_bindings + sesión de assets fresca) agregando
     APP_BASE_URL con esa URL real verificada. Antes de ese PUT no se
     anuncia la demo: los enlaces absolutos aún serían relativos.
     API: PUT .../workers/scripts/pandito-medical-ai/schedules body
     [{cron:"*/15 * * * *"}] (verificar con GET del mismo path: solo ese
     cron) y POST .../workers/scripts/pandito-medical-ai/subdomain body
     {enabled:true,previews_enabled:false} (verificar con GET: enabled
     true). GET https://pandito-medical-ai.<subdomain real>.workers.dev/
     debe responder; anotar esa URL exacta sin slash final SOLO si
     responde. Segundo PUT = mismo multipart del paso 5 con sesión de
     assets fresca y un binding plain_text más: APP_BASE_URL=<URL real
     verificada>. Sin respuesta real no hay segundo PUT ni anuncio.
  7. Secretos por nombre: el ÚNICO que se carga es SESSION_SECRET,
     generado dentro de la llamada execute (48 bytes aleatorios) y
     cargado por API sin imprimirlo, devolverlo ni guardarlo en
     archivos (DEPLOY-API §10), después del segundo PUT con
     APP_BASE_URL verificada y antes
     de anunciar la URL. Deben quedar AUSENTES (cero salidas externas):
     ${PROVIDER_SECRETS_MUST_BE_ABSENT.join(", ")};
     y también la config de integración
     ${DEMO_INTEGRATION_VARS_MUST_BE_ABSENT.join(", ")}.
     Sin ellos DeepSeek/Messenger/Resend/Turnstile/Google quedan
     apagados o en adaptador de prueba que registra y no envía; sin
     automatización WhatsApp (solo Messenger; el teléfono público es
     solo contacto tel:/wa.me).
     API: PUT .../workers/scripts/pandito-medical-ai/secrets body
     {name:"SESSION_SECRET",type:"secret_text",text:<48 bytes aleatorios
     generados DENTRO de la llamada execute>}; devolver solo
     {ok:true,secret:"SESSION_SECRET"}, jamás el valor. Verificar con
     GET .../secrets: lista SOLO SESSION_SECRET (nombres/tipos).
  8. Verificación antes de compartir la URL (DEPLOY-API §11/§11.1):
     pública: GET / 200 con etiqueta DEMO y meta robots
     noindex,nofollow, las 4 variantes
     /images/dra-blanca-carranza-{900x1100,720x880}.{webp,jpg} en 200,
     GET /api/health con
     ok=true, env=demo, demo=true y bindings db/media/assets en true,
     GET /api/public/site y /api/public/availability con el tenant
     demo; reserva: POST /api/public/appointments con datos ficticios,
     slot ocupado rechazado, cancelación por enlace de gestión y slot
     liberado; admin: login demo (incl. repetido por el riesgo
     CPU/PBKDF2 en Free), la reserva visible en el panel,
     /api/admin/integrations sin proveedores configurados y
     notification-logs sin envíos reales; además GET de secrets
     listando SOLO SESSION_SECRET (nombres, nunca valores), schedules
     con */15 * * * * y logs sin errores 1102.
  9. Rollback (DEPLOY-API §11.2): si ya había versión anterior, listar
     versiones y desplegar la anterior al 100%, re-verificar
     /api/health; en el primer despliegue no hay versión anterior:
     deshabilitar workers.dev primero y, solo con decisión del
     coordinador, borrar el Worker (se van cron/secrets/bindings; D1
     y R2 no se borran en automático). D1 no se revierte con el
     rollback de código: migraciones/seed se corrigen hacia adelante.

  PARADA OBLIGATORIA si algo implica pago: Workers Paid, suscripción o
  checkout de R2, agregar método de pago, dominio definitivo, subir de
  plan o cualquier cobro. En ese caso detenerse y escalar a Pandito;
  este plan es solo capa gratis y nada de eso está autorizado aquí.`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help && (args.execute || args.confirm !== null)) {
    console.error(
      "Rechazado: --help no se combina con --execute/--confirm. No se ejecutó nada.",
    );
    process.exit(2);
  }
  if (args.help) {
    console.log(HELP);
    return;
  }

  if (args.dryRun && args.execute) {
    console.error(
      "Rechazado: --dry-run y --execute a la vez es contradictorio. " +
        "No se ejecutó nada.",
    );
    process.exit(2);
  }

  if (args.confirm !== null && !args.execute) {
    console.error(
      "Rechazado: --confirm sin --execute no hace nada; quítalo para el " +
        "dry-run. No se ejecutó nada.",
    );
    process.exit(2);
  }

  if (args.execute && args.confirm !== CONFIRM_PHRASE) {
    console.error(
      "Rechazado: --execute exige confirmación explícita " +
        `(--confirm=${CONFIRM_PHRASE}). No se ejecutó nada.\n` +
        "Sin --execute, este script corre en --dry-run por defecto.",
    );
    process.exit(2);
  }

  console.log("PANDITO MEDICAL AI — deploy-api (esqueleto seguro)");
  console.log(
    args.execute
      ? "Modo: --execute con confirmación (ver aviso final: no despliega)."
      : "Modo: --dry-run (por defecto). No se crea ni se despliega nada.\n",
  );

  validateLocal(args.bundle ?? DEFAULT_BUNDLE);
  listSteps();

  // --execute manda sobre el código de salida: intentarlo con este
  // esqueleto siempre es rechazo (2), haya o no problemas de validación
  // (que igual se reportan arriba y aquí); el 1 queda para el dry-run.
  if (args.execute) {
    console.error(
      "\nDetenido a propósito: este esqueleto no ejecuta el despliegue ni con " +
        "confirmación, porque la ruta API necesita al coordinador (cuenta, " +
        "prueba de assets/JWT, secretos sin imprimir) y autorización de " +
        "Pandito. Sigue docs/DEPLOY-API.md o docs/DEPLOY.md paso a paso. " +
        "No se creó ningún recurso." +
        (problems.length > 0
          ? ` Además la validación local trae ${problems.length} problema(s) [falta] por corregir.`
          : ""),
    );
    process.exit(2);
  }

  if (problems.length > 0) {
    console.error(
      `\nValidación local con ${problems.length} problema(s): corrige lo marcado [falta] ` +
        "antes de pensar en desplegar. No se ejecutó ningún despliegue.",
    );
    process.exit(1);
  }

  console.log(
    `\nDry-run local OK${warnings.length ? ` con ${warnings.length} aviso(s)` : ""}: ` +
      "validación local aprobada y pasos listados. Esto NO significa listo " +
      "para desplegar: quedan las puertas/avisos de arriba. Nada fue " +
      "desplegado ni creado.",
  );
}

main();
