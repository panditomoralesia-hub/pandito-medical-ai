#!/usr/bin/env node
/**
 * deploy-api.mjs — esqueleto SEGURO de despliegue de PANDITO MEDICAL AI
 * en PRODUCCIÓN PRIVADA (2026-12-15): el Worker, la D1, el R2 y el
 * dominio app.recepcionmedica.com ya existen; Messenger sigue con el
 * candado MESSENGER_TEST_PSID (solo Pandito) y NO se quita aquí.
 *
 * Qué hace hoy:
 *   - Por defecto (y con --dry-run) SOLO valida el estado local
 *     (build/dist, bundle minificado si existe, wrangler.jsonc,
 *     migraciones) y lista, en orden, los pasos de un despliegue
 *     seguro sobre la producción privada existente.
 *   - No hace llamadas de red, no crea recursos de Cloudflare, no sube
 *     el Worker ni assets, no aplica migraciones/seed y no toca
 *     secretos ni vars del Worker. De los secretos solo maneja
 *     NOMBRES (cuáles deben seguir presentes, candado incluido),
 *     nunca valores.
 *
 * Qué NO hace todavía (a propósito):
 *   - Ejecutar el despliegue. Pedir --execute sin confirmación explícita
 *     se rechaza; y aun con confirmación, este esqueleto se detiene antes
 *     de cualquier escritura y remite al coordinador, que es quien toca
 *     Cloudflare/GitHub con autorización de Pandito.
 *   - Quitar el candado MESSENGER_TEST_PSID, abrir a pacientes, aplicar
 *     seed-demo.sql sobre producción o borrar vars plain_text que ya
 *     viven en el Worker (site key de Turnstile, remitente de correo):
 *     wrangler.jsonc lleva keep_vars=true justo para conservarlas.
 *
 * Uso:
 *   node scripts/deploy-api.mjs              # dry-run (por defecto)
 *   node scripts/deploy-api.mjs --dry-run    # dry-run explícito
 *   node scripts/deploy-api.mjs --bundle=/tmp/pma-bundle/index.js
 *   node scripts/deploy-api.mjs --help
 *   --execute sin --confirm=DESPLEGAR-PRODUCCION-PRIVADA se rechaza
 *   (salida 2) y aun con confirmación este esqueleto no despliega:
 *   imprime el plan exacto y se detiene ante cualquier paso que
 *   implique pago, quitar el candado o abrir al público.
 *
 * Salida: 0 si la validación local pasa; 1 si falta build/dist u otro
 * requisito local; 2 si se pide ejecutar sin la confirmación requerida
 * o si se intenta ejecutar con este esqueleto.
 */

import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIRM_PHRASE = "DESPLEGAR-PRODUCCION-PRIVADA";
const DEFAULT_BUNDLE = "/tmp/pma-bundle/index.js";
// Límites Static Assets en Free (docs/DEPLOY-API.md §13).
const MAX_ASSET_FILES = 20000;
const MAX_ASSET_BYTES = 25 * 1024 * 1024;
// Bundle medido 2026-12-07: minificado 736,431 B; sin minificar
// 1,236,998 B (base64 ~1.65 MB, cerca del ARG_MAX típico de ~2 MB).
const BUNDLE_UNMINIFIED_HINT_BYTES = 1000000;
const BUNDLE_BASE64_WARN_BYTES = 1400000;
// Secretos por NOMBRE (nunca valores): en producción privada deben
// seguir PRESENTES en el Worker tras cualquier deploy (keep_bindings /
// keep_vars); este script jamás los crea, rota ni borra. El candado
// MESSENGER_TEST_PSID va primero a propósito: si falta, se detiene todo
// (sin él, Messenger se abriría a pacientes).
const REQUIRED_SECRETS_PRESENT = [
  "MESSENGER_TEST_PSID",
  "SESSION_SECRET",
  "DEEPSEEK_API_KEY",
  "META_PAGE_ACCESS_TOKEN",
  "META_APP_SECRET",
  "META_VERIFY_TOKEN",
  "RESEND_API_KEY",
  "TURNSTILE_SECRET_KEY",
  "ZAPIER_BRIDGE_SECRET",
  "ZAPIER_OUTBOUND_WEBHOOK_URL",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI",
  "TOKEN_ENCRYPTION_KEY",
];
// Vars plain_text que ya viven en el Worker y cuyo valor NO está en el
// repo (la site key pública de Turnstile no se inventa ni se copia de
// memoria; el remitente de correo tampoco va en wrangler.jsonc): se
// conservan con keep_vars=true y se verifican por NOMBRE en el Worker
// antes/después del deploy, nunca se fijan desde este repo.
const PLAIN_VARS_PRESERVED_NOT_IN_REPO = [
  "TURNSTILE_SITE_KEY",
  "RESEND_FROM_EMAIL",
];
// Config que tampoco debe aparecer en wrangler.jsonc: el modelo
// DeepSeek vigente y el redirect de Google viven en el Worker (el
// redirect como secreto); fijarlos aquí sin verificarlos en vivo
// podría pisar los valores reales.
const VARS_MUST_NOT_BE_IN_WRANGLER = [
  ...PLAIN_VARS_PRESERVED_NOT_IN_REPO,
  "DEEPSEEK_MODEL",
  "GOOGLE_REDIRECT_URI",
];
const EXPECTED_MIGRATIONS = ["0001_init.sql", "0002_fixes.sql", "seed-demo.sql"];
// Foto optimizada de la doctora: viaja como Static Assets same-origin.
const REQUIRED_DOCTOR_PHOTO_ASSETS = [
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
    // Producción PRIVADA fuera de buscadores: el rebuild debe conservar
    // el noindex,nofollow de index.html en dist/index.html (se retira
    // solo al abrir al público, con autorización). Sin esto, no desplegar.
    const distIndexHtml = readFileSync(distIndex, "utf8");
    if (
      /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex[^"']*nofollow[^"']*["']/i.test(distIndexHtml) ||
      /<meta[^>]+content=["'][^"']*noindex[^"']*nofollow[^"']*["'][^>]+name=["']robots["']/i.test(distIndexHtml)
    ) {
      ok("dist/index.html conserva meta robots noindex,nofollow (producción privada no indexable)");
    } else {
      fail("dist/index.html sin meta robots noindex,nofollow: la producción privada quedaría indexable; corregir index.html y rebuild limpio antes de desplegar");
    }
    // Service worker: el rebuild debe copiar el actual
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
    const missingPhotos = REQUIRED_DOCTOR_PHOTO_ASSETS.filter((name) => !relFiles.has(name));
    if (missingPhotos.length === 0) {
      ok(
        "foto de la doctora optimizada completa en dist/images/: " +
          "900x1100.webp/.jpg y 720x880.webp/.jpg (assets same-origin)",
      );
    } else {
      fail(
        "faltan variantes optimizadas de la foto de la doctora en dist/images/: " +
          `${missingPhotos.join(", ")}; rebuild limpio y verificar las 4 antes de la prueba de assets`,
      );
    }
    for (const name of REQUIRED_DOCTOR_PHOTO_ASSETS) {
      const photoPath = join(distDir, name);
      if (existsSync(photoPath) && statSync(photoPath).size === 0) {
        fail(`variante de foto de la doctora vacía en dist/: /${name}`);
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
      if (config.workers_dev === true) ok("workers_dev: true (subdominio workers.dev sigue habilitado; el dominio app.recepcionmedica.com se gestiona en Cloudflare)");
      else fail("workers_dev no es true en wrangler.jsonc: no cambiarlo sin verificar en vivo qué URL dejaría de responder");
      if (config.observability?.enabled === true) ok("observability.enabled: true");
      else fail("observability.enabled no es true en wrangler.jsonc (el PUT debe replicarlo para revisar logs sin secretos)");
      // Overrides por entorno (env.*.vars/routes/...): una sola config
      // de producción privada fail-closed; un override podría cambiar
      // vars o dominios por la ruta wrangler sin que el plan lo
      // replique. Se rechaza, no se ignora en silencio.
      if (
        config.env !== undefined &&
        !(config.env && typeof config.env === "object" && Object.keys(config.env).length === 0)
      ) {
        fail("wrangler.jsonc trae env.* (overrides por entorno): no autorizado; una sola config de producción privada fail-closed");
      }
      // Claves top-level fuera de la config documentada: solo se
      // nombra la clave (nunca su valor) para que el coordinador la
      // revise; p. ej. account_id fijaría una cuenta sin verificar,
      // tail_consumers/logpush sacarían logs a otro destino.
      const knownTopLevel = new Set([
        "$schema", "name", "main", "compatibility_date", "compatibility_flags",
        "workers_dev", "keep_vars", "vars", "assets", "triggers", "d1_databases",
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
          fail(`wrangler.jsonc trae ${key}: el dominio app.recepcionmedica.com se gestiona en Cloudflare; declararlo aquí sin verificarlo en vivo podría pisarlo`);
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
          fail(`binding/config extra no esperado en wrangler.jsonc: ${key} (solo DB, MEDIA y ASSETS en producción privada)`);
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
          fail("migrations_dir en wrangler.jsonc no es \"migrations\" (valor no impreso)");
        }
        if (!d1.database_id || d1.database_id === "REPLACE_AFTER_CREATE") {
          fail("database_id en placeholder: la D1 de producción ya existe; debe ir su UUID real verificado, nunca un placeholder");
        } else if (
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d1.database_id)
        ) {
          ok("database_id con formato UUID en wrangler.jsonc (valor no impreso; verificar contra la D1 real de producción antes de desplegar)");
        } else {
          fail("database_id en wrangler.jsonc no es placeholder ni UUID válido (valor no impreso): no inventar ni reutilizar un ID sin verificar la D1 real");
        }
      } else {
        fail("debe haber exactamente un binding D1 \"DB\" -> pandito-medical-ai en wrangler.jsonc");
      }
      // remote:true haría que wrangler dev/migraciones locales tocaran
      // la D1/R2 remota de producción: lo local y el smoke son solo locales.
      if (d1?.remote === true) {
        fail("binding D1 con remote:true en wrangler.jsonc: lo local jamás debe tocar la D1 remota");
      }
      if (d1?.preview_database_id !== undefined) {
        warn("binding D1 trae preview_database_id (valor no impreso): verificar que no apunte a una base ajena antes de cualquier uso local");
      }
      const r2List = Array.isArray(config.r2_buckets) ? config.r2_buckets : [];
      const r2 = r2List[0];
      if (r2List.length === 1 && r2?.binding === "MEDIA" && r2?.bucket_name === "pandito-medical-ai-media") {
        ok("R2 binding MEDIA -> pandito-medical-ai-media (privado)");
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
      // run_worker_first exacto: la API y la cáscara (/, index,
      // manifest, offline, /manage/*, /admin*) siempre pasan por el
      // Worker; sin esto un asset taparía una ruta /api/* y la
      // cáscara dinámica DEMO/noindex por tenant nunca correría.
      const expectedRunWorkerFirst = ["/api/*", "/", "/index.html", "/manifest.webmanifest", "/offline.html", "/offline", "/manage", "/manage/*", "/admin", "/admin/*", "/privacidad", "/privacidad/*", "/terminos", "/terminos/*", "/eliminar-datos", "/eliminar-datos/*"];
      if (
        Array.isArray(config.assets?.run_worker_first) &&
        config.assets.run_worker_first.length === expectedRunWorkerFirst.length &&
        config.assets.run_worker_first.every((v, i) => v === expectedRunWorkerFirst[i])
      ) {
        ok("assets.run_worker_first: API + cáscara por el Worker");
      } else {
        fail("assets.run_worker_first no es la lista esperada (API + cáscara) en wrangler.jsonc (valor no impreso)");
      }
      // keep_vars: sin él, un deploy desde este archivo borraría las
      // vars plain_text que ya viven en el Worker y no están en el repo
      // (site key de Turnstile, remitente de correo).
      if (config.keep_vars === true) {
        ok("keep_vars: true (se conservan las vars plain_text del Worker que no viven en el repo)");
      } else {
        fail("keep_vars no es true en wrangler.jsonc: un deploy borraría vars plain_text existentes del Worker (Turnstile/correo)");
      }
      if (config.assets?.not_found_handling === "single-page-application") {
        ok("assets.not_found_handling: single-page-application");
      } else {
        fail("assets.not_found_handling no es single-page-application (valor no impreso)");
      }
      console.log("          /api/health exige DB + MEDIA + ASSETS: si falta un binding responde 503");
      const crons = Array.isArray(config.triggers?.crons) ? config.triggers.crons : [];
      // Producción hoy: */15. El código ya asume red cada 5 min, así que
      // */5 es el valor nuevo autorizado para el próximo deploy; ningún
      // otro cron (ni dos) pasa.
      if (crons.length === 1 && (crons[0] === "*/15 * * * *" || crons[0] === "*/5 * * * *")) {
        ok(`cron: ${crons[0]}${crons[0] === "*/5 * * * *" ? " (nuevo; en vivo sigue */15 hasta desplegar)" : ""}`);
      } else {
        fail("cron en wrangler.jsonc no es exactamente */15 * * * * (actual) ni */5 * * * * (nuevo) (valor no impreso)");
      }

      // Vars de producción privada exactas. Nunca se imprimen valores
      // arbitrarios de la config: solo se confirman los valores
      // conocidos y no sensibles; cualquier desviación se reporta sin
      // eco del valor, por si alguien metió un secreto en vars.
      const vars =
        config.vars && typeof config.vars === "object" && !Array.isArray(config.vars)
          ? config.vars
          : {};
      if (config.vars !== undefined && vars !== config.vars) {
        fail("vars en wrangler.jsonc no es un objeto (valor no impreso): las vars deben declararse como objeto");
      }
      const expectedVars = {
        APP_ENV: "production",
        DEMO_MODE: "false",
        TIMEZONE: "America/Mexico_City",
      };
      for (const [name, expected] of Object.entries(expectedVars)) {
        if (vars[name] === expected) ok(`var ${name}=${expected}`);
        else fail(`var ${name} no es "${expected}" (valor no impreso): producción privada exige APP_ENV=production + DEMO_MODE=false, sin señales contradictorias`);
      }
      if (vars.META_PAGE_ID === "1121622451045438") {
        ok("var META_PAGE_ID correcta (ID público de Ginecologia Integral Gto)");
      } else {
        fail("var META_PAGE_ID ausente o distinta a la página documentada (valor no impreso)");
      }
      // Secretos por nombre: ninguno debe vivir en vars (plain_text),
      // candado MESSENGER_TEST_PSID incluido: vive solo en el Worker.
      for (const name of REQUIRED_SECRETS_PRESENT) {
        if (name in vars) {
          fail(`var ${name} presente en wrangler.jsonc (valor no impreso): los secretos no van en vars ni en el repo; viven solo en el Worker por flujo seguro`);
        }
      }
      for (const name of VARS_MUST_NOT_BE_IN_WRANGLER) {
        if (name in vars) {
          fail(`var ${name} presente en wrangler.jsonc (valor no impreso): su valor vigente vive en el Worker y no se fija desde el repo sin verificarlo en vivo; keep_vars la conserva`);
        }
      }
      const knownVars = new Set([...Object.keys(expectedVars), "META_PAGE_ID", "APP_BASE_URL"]);
      for (const name of Object.keys(vars)) {
        if (!knownVars.has(name) && !REQUIRED_SECRETS_PRESENT.includes(name) && !VARS_MUST_NOT_BE_IN_WRANGLER.includes(name)) {
          warn(`var no esperada en wrangler.jsonc: ${name} (solo nombre; verificar que no sea un secreto ni active una integración)`);
        }
      }
      // APP_BASE_URL exacta de producción privada, sin slash final:
      // igualdad exacta sin imprimir el valor (ni credenciales, ni
      // query/hash, ni puerto pegados a la URL esperada).
      if (vars.APP_BASE_URL === "https://app.recepcionmedica.com") {
        ok("var APP_BASE_URL=https://app.recepcionmedica.com (sin slash final)");
      } else {
        fail("APP_BASE_URL en wrangler.jsonc no es https://app.recepcionmedica.com sin slash final (valor no impreso)");
      }
    }
  }

  // Migraciones del repo (orden exacto). En producción privada el
  // seed NO se reaplica: solo migraciones nuevas pendientes, con
  // respaldo previo y autorización.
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
      warn("seed-demo.sql NO se reaplica en producción privada (trae datos demo y parches de estado ya aplicados); solo migraciones nuevas pendientes con respaldo previo");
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
Plan exacto de despliegue sobre PRODUCCIÓN PRIVADA existente (NO
ejecutado; el Worker/D1/R2/dominio ya existen y Messenger sigue con el
candado MESSENGER_TEST_PSID, que NO se quita en este plan):

  Puerta previa (sin esto no se despliega nada): rebuild limpio de
     dist/ (conservando el noindex,nofollow de producción privada en
     dist/index.html), typecheck, suite completa de tests y puerta de
     smoke completa en la misma corrida sobre el árbol congelado
     (npm run build && npm run smoke -> SMOKE OK: 15/15, exit 0;
     12/12 con --base-url no la sustituye); bundle minificado generado
     (wrangler deploy --dry-run --minify); y las 4 variantes
     optimizadas de la foto presentes en dist/images/
     (900x1100.webp/.jpg y 720x880.webp/.jpg).

  0. Estado vivo (solo lectura, antes de escribir): verificar que es
     la cuenta Cloudflare de Pandito y que existen el Worker
     pandito-medical-ai, la D1 pandito-medical-ai (UUID de
     wrangler.jsonc), el bucket pandito-medical-ai-media, el cron
     vigente (*/15 hoy; */5 al desplegar el nuevo) y el dominio
     app.recepcionmedica.com. Leer settings
     y confirmar por NOMBRE (nunca valores): secretos presentes
     ${REQUIRED_SECRETS_PRESENT.join(", ")};
     vars plain_text APP_ENV=production, DEMO_MODE=false,
     APP_BASE_URL=https://app.recepcionmedica.com, TIMEZONE y
     META_PAGE_ID de wrangler.jsonc, más las preservadas
     ${PLAIN_VARS_PRESERVED_NOT_IN_REPO.join(" y ")}
     (su valor no vive en el repo: no inventarlo ni copiarlo de
     memoria). PARADA si falta MESSENGER_TEST_PSID (candado), si
     APP_ENV/DEMO_MODE no son production/false, si falta alguna var
     preservada o si algo no coincide: reconciliar antes de desplegar,
     nunca «arreglarlo» quitando el candado ni abriendo a pacientes.

  1. Respaldo previo: export/respaldo de la D1 de producción y foto
     de settings/bindings (nombres y vars plain, jamás valores de
     secretos) para poder revertir. Sin respaldo verificado no hay
     despliegue ni migración.

  2. Migraciones: SOLO las nuevas pendientes de aplicar, en orden y
     registradas en d1_migrations, verificando antes qué ya está
     aplicado (0002 no es idempotente). seed-demo.sql NO se reaplica
     en producción privada. Si una llamada falla o el resultado se
     desconoce, verificar d1_migrations/esquema antes de reintentar,
     nunca a ciegas. Sin migraciones nuevas, este paso se salta.

  3. Worker + assets: desplegar el bundle minificado con bindings
     exactos DB (D1 de producción), MEDIA (R2 privado) y ASSETS,
     vars plain de wrangler.jsonc (APP_ENV=production,
     DEMO_MODE=false, TIMEZONE=America/Mexico_City, META_PAGE_ID,
     APP_BASE_URL=https://app.recepcionmedica.com), assets
     not_found_handling single-page-application, run_worker_first
     ["/api/*"], observability y keep_vars/keep_bindings para NO
     perder secretos ni las vars plain preservadas
     (${PLAIN_VARS_PRESERVED_NOT_IN_REPO.join(", ")}).
     El dominio app.recepcionmedica.com y el cron se verifican,
     no se recrean ni se pisan desde el repo.

  4. Verificación tras el deploy (antes de darlo por bueno):
     GET https://app.recepcionmedica.com/api/health con ok=true,
     env=production, demo=false y bindings db/media/assets en true;
     GET / 200 con noindex,nofollow; las 4 variantes de la foto en
     200; settings re-leídos: candado MESSENGER_TEST_PSID sigue
     presente por nombre, secretos requeridos completos y vars plain
     preservadas intactas; cron sigue activo; logs sin errores
     ni PII/secretos. Prueba de Messenger SOLO con la persona del
     candado (Pandito): nadie más debe recibir respuesta automática.

  5. Rollback: listar versiones y desplegar la anterior al 100%,
     re-verificar /api/health y el candado por nombre. La D1 no se
     revierte con el rollback de código: migraciones se corrigen
     hacia adelante o se restaura el respaldo del paso 1 con
     autorización expresa. Nunca se «revierte» quitando el candado,
     volviendo a demo ni borrando vars/secretos.

  PARADA OBLIGATORIA si algo implica pago (Workers Paid, checkout,
  método de pago, dominio nuevo), quitar MESSENGER_TEST_PSID, abrir
  a pacientes/público, retirar el noindex o aplicar el seed: eso
  exige autorización expresa y separada de Pandito; este plan es
  solo producción privada con candado.`);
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

  console.log("PANDITO MEDICAL AI — deploy-api (esqueleto seguro, producción privada con candado)");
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
