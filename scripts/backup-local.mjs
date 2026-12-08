#!/usr/bin/env node
/**
 * Respaldo local cifrado — PANDITO MEDICAL AI.
 *
 * Alcance deliberadamente estrecho: este script NO corre Wrangler, NO
 * abre red, NO lee .dev.vars/secretos y NO toca D1 local ni remota.
 * Solo cifra/descifra un archivo dump SQL que el operador ya exportó,
 * para que un respaldo nunca quede en claro ni dentro del repo.
 *
 * Formato v1 (JSON, extensión .pmbak):
 *   - AES-256-GCM con clave derivada por scrypt (N=32768, r=8, p=1,
 *     salt aleatorio de 16 bytes, IV aleatorio de 12 bytes).
 *   - SHA-256 y tamaño del SQL en claro dentro de la cabecera, y la
 *     cabecera completa va como AAD de GCM: alterar metadatos,
 *     ciphertext o tag hace fallar el descifrado.
 *   - Sin nombre de archivo original ni contenido en los metadatos.
 *   - Límite v1: 128 MiB de SQL (todo se procesa en memoria). Un dump
 *     mayor exige un formato v2 en streaming, no subir el límite a ciegas.
 *
 * Passphrase: SOLO por la variable de entorno
 * PANDITO_BACKUP_PASSPHRASE (mínimo 16 caracteres), jamás como
 * argumento (quedaría en historial/ps). Ejemplo sin teclearla en claro:
 *   read -rsp 'Passphrase de respaldo: ' PANDITO_BACKUP_PASSPHRASE; echo
 *   export PANDITO_BACKUP_PASSPHRASE
 *   node scripts/backup-local.mjs export --input /tmp/dump.sql --output /tmp/respaldo.pmbak
 *   node scripts/backup-local.mjs verify --input /tmp/respaldo.pmbak
 *   unset PANDITO_BACKUP_PASSPHRASE
 * Guárdala en un gestor de contraseñas, separada del .pmbak: sin ella el
 * respaldo es irrecuperable y este script no tiene puerta trasera.
 *
 * Cómo obtener el dump (paso manual, fuera de este script; solo local):
 *   npx wrangler d1 export pandito-medical-ai --local --output /tmp/dump.sql
 * Nunca uses --remote ni producción desde este flujo sin una
 * autorización y un plan de restauración separados. Tras cifrar y
 * verificar, borra el SQL en claro y guarda el .pmbak fuera del repo
 * (nunca en GitHub/chat): contiene hashes y datos del consultorio.
 *
 * Restauración segura:
 *   node scripts/backup-local.mjs restore --input /tmp/respaldo.pmbak --output /tmp/restaurado.sql
 * Descifra a un archivo NUEVO fuera del repo (no sobrescribe nada).
 * Pruébalo primero contra una D1 local vacía y aislada, p. ej.:
 *   npx wrangler d1 execute pandito-medical-ai --local \
 *     --persist-to /tmp/pma-restore-check --file=/tmp/restaurado.sql
 * y borra el SQL en claro al terminar. Restaurar sobre producción
 * queda fuera del alcance de este script.
 *
 * Comandos:
 *   export    --input <dump.sql>    --output <respaldo.pmbak>
 *   verify    --input <respaldo.pmbak>   (descifra solo en memoria)
 *   restore   --input <respaldo.pmbak>   --output <nuevo.sql>
 *   self-test (datos sintéticos en un temporal; se borra al final)
 *
 * Salida: metadatos no sensibles (tamaño, SHA-256, fecha). Nunca imprime
 * passphrase, contenido SQL ni filas. Exit 0 ok, 1 fallo operativo,
 * 2 uso inseguro/inválido.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { linkSync, lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORMAT = 'pandito-medical-ai-backup';
const VERSION = 1;
const CIPHER = 'aes-256-gcm';
const PASSPHRASE_ENV = 'PANDITO_BACKUP_PASSPHRASE';
const MAX_PLAINTEXT_BYTES = 128 * 1024 * 1024;
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 32 };
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

class UsageError extends Error {}

/* ------------------------------------------------------------------ */
/* Argumentos                                                          */
/* ------------------------------------------------------------------ */

const HELP = `Respaldo local cifrado PANDITO MEDICAL AI (sin red, sin Wrangler, sin D1)
  node scripts/backup-local.mjs export  --input /tmp/dump.sql       --output /tmp/respaldo.pmbak
  node scripts/backup-local.mjs verify  --input /tmp/respaldo.pmbak
  node scripts/backup-local.mjs restore --input /tmp/respaldo.pmbak  --output /tmp/restaurado.sql
  node scripts/backup-local.mjs self-test

Passphrase solo por entorno (nunca como argumento):
  read -rsp 'Passphrase de respaldo: ' ${PASSPHRASE_ENV}; echo
  export ${PASSPHRASE_ENV}
  ... export / verify / restore ...
  unset ${PASSPHRASE_ENV}

Dump local previo (manual, fuera de este script):
  npx wrangler d1 export pandito-medical-ai --local --output /tmp/dump.sql
Tras export+verify: borra el SQL en claro y guarda el .pmbak fuera del
repo, con la passphrase en un gestor separada del archivo.
Restore descifra a un .sql nuevo fuera del repo; pruébalo primero en una
D1 local vacía (--local --persist-to /tmp/...) y borra el claro al final.
Producción/--remote: fuera de alcance, exige autorización y plan aparte.`;

function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { help: true };
  const [command, ...rest] = argv;
  if (!['export', 'verify', 'restore', 'self-test'].includes(command)) {
    throw new UsageError('Comando no reconocido (valor no impreso; usa --help).');
  }
  const opts = { command, input: '', output: '' };
  const allowed = command === 'self-test' ? [] : command === 'verify' ? ['--input'] : ['--input', '--output'];
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    // Sin eco del valor recibido: un argumento pegado por error podría
    // traer una passphrase/token y no debe imprimirse jamás.
    if (!allowed.includes(flag)) {
      throw new UsageError('Argumento no reconocido o no permitido para este comando (valor no impreso; usa --help). La passphrase va solo por entorno.');
    }
    const key = flag === '--input' ? 'input' : 'output';
    if (opts[key]) throw new UsageError(`Argumento repetido: ${flag}`);
    if (i + 1 >= rest.length || rest[i + 1].startsWith('--')) throw new UsageError(`Falta el valor de ${flag}`);
    opts[key] = rest[++i];
  }
  if (allowed.includes('--input') && !opts.input) throw new UsageError('Falta --input (usa --help).');
  if (allowed.includes('--output') && !opts.output) throw new UsageError('Falta --output (usa --help).');
  return opts;
}

function passphraseFromEnv() {
  const value = process.env[PASSPHRASE_ENV] || '';
  if (value.length < 16) {
    throw new UsageError(`${PASSPHRASE_ENV} ausente o demasiado corta (mínimo 16 caracteres; valor no impreso). Cárgala con read -s, nunca como argumento.`);
  }
  if (value.length > 1024) throw new UsageError(`${PASSPHRASE_ENV} demasiado larga (valor no impreso).`);
  return value;
}

/* ------------------------------------------------------------------ */
/* Rutas seguras                                                       */
/* ------------------------------------------------------------------ */

function isInsideRoot(candidate) {
  const rel = path.relative(ROOT, candidate);
  return rel === '' || !(rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel));
}

function assertExtension(file, ext, label) {
  if (!file.toLowerCase().endsWith(ext)) {
    throw new UsageError(`${label} debe terminar en ${ext} (valor no impreso).`);
  }
}

/** Entrada: archivo regular existente, sin symlink y fuera del repo. */
async function resolveInput(file, ext, label) {
  assertExtension(file, ext, label);
  const resolved = path.resolve(file);
  let st;
  try {
    st = lstatSync(resolved);
  } catch {
    throw new Error(`${label} no existe o no se puede leer: ${resolved}`);
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new UsageError(`${label} debe ser un archivo regular, no un symlink ni un directorio: ${resolved}`);
  }
  const real = realpathSync(resolved);
  if (isInsideRoot(real)) {
    throw new UsageError(`${label} está dentro del repo y se rechaza: los respaldos/dumps nunca viven en el proyecto ni van a GitHub. Muévelo fuera (p. ej. /tmp) y reintenta.`);
  }
  return { file: real, size: st.size };
}

/**
 * Salida: archivo nuevo fuera del repo. Se resuelve el directorio padre
 * con realpath para que un symlink hacia el repo tampoco cuele la
 * escritura dentro; el archivo final aún no debe existir.
 */
function resolveOutput(file, ext, label) {
  assertExtension(file, ext, label);
  const resolved = path.resolve(file);
  const parent = path.dirname(resolved);
  let realParent;
  try {
    realParent = realpathSync(parent);
  } catch {
    throw new Error(`El directorio de ${label} no existe: ${parent} (créalo fuera del repo, p. ej. en /tmp).`);
  }
  const candidate = path.join(realParent, path.basename(resolved));
  if (isInsideRoot(candidate)) {
    throw new UsageError(`${label} caería dentro del repo y se rechaza: los respaldos/dumps nunca viven en el proyecto ni van a GitHub. Elige una ruta fuera (p. ej. /tmp).`);
  }
  try {
    lstatSync(candidate);
    throw new UsageError(`${label} ya existe y no se sobrescribe: ${candidate}. Elige un nombre nuevo.`);
  } catch (err) {
    if (err instanceof UsageError) throw err;
    if (err.code !== 'ENOENT') throw err;
  }
  return candidate;
}

/**
 * Escritura sin sobrescribir y atómica en el mismo directorio: temporal
 * 0600 + link() (falla si el destino apareció entretanto) + limpieza.
 */
async function writeNewFile0600(candidate, data) {
  const dir = path.dirname(candidate);
  const tmp = path.join(dir, `.${path.basename(candidate)}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`);
  let handle = null;
  try {
    handle = await open(tmp, 'wx', 0o600);
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = null;
    try {
      linkSync(tmp, candidate);
    } catch (err) {
      if (err.code === 'EEXIST') throw new UsageError(`La salida ya existe y no se sobrescribe: ${candidate}. Elige un nombre nuevo.`);
      throw err;
    }
  } finally {
    if (handle) await handle.close().catch(() => {});
    try { unlinkSync(tmp); } catch { /* ya enlazado/limpiado */ }
  }
  const st = await stat(candidate);
  return st.size;
}

/* ------------------------------------------------------------------ */
/* Cifrado v1                                                          */
/* ------------------------------------------------------------------ */

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function deriveKey(passphrase, salt, params) {
  return scryptSync(passphrase, salt, params.keylen, {
    N: params.N, r: params.r, p: params.p, maxmem: SCRYPT_MAXMEM,
  });
}

/** Cabecera en orden fijo: su JSON es el AAD que autentica GCM. */
function headerOf({ createdAt, saltB64, ivB64, plaintextBytes, plaintextSha256, kdf }) {
  return {
    format: FORMAT,
    version: VERSION,
    createdAt,
    cipher: CIPHER,
    kdf: { name: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p, keylen: kdf.keylen, salt: saltB64 },
    iv: ivB64,
    plaintextBytes,
    plaintextSha256,
  };
}

function encryptBackup(plaintext, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = headerOf({
    createdAt: new Date().toISOString(),
    saltB64: salt.toString('base64'),
    ivB64: iv.toString('base64'),
    plaintextBytes: plaintext.length,
    plaintextSha256: sha256Hex(plaintext),
    kdf: SCRYPT,
  });
  const key = deriveKey(passphrase, salt, SCRYPT);
  try {
    const cipher = createCipheriv(CIPHER, key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify(header), 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return {
      envelope: {
        ...header,
        authTag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      },
      header,
    };
  } finally {
    key.fill(0);
  }
}

function decodeBase64Strict(value, label, expectedBytes = null) {
  if (typeof value !== 'string' || value.length === 0
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new Error(`Respaldo inválido: ${label} no es base64 válido.`);
  }
  const buf = Buffer.from(value, 'base64');
  if (buf.toString('base64') !== value) throw new Error(`Respaldo inválido: ${label} no es base64 canónico.`);
  if (expectedBytes !== null && buf.length !== expectedBytes) {
    throw new Error(`Respaldo inválido: ${label} debe medir ${expectedBytes} bytes.`);
  }
  return buf;
}

function parseEnvelope(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Respaldo inválido: no es JSON del formato .pmbak v1.');
  }
  const allowed = ['format', 'version', 'createdAt', 'cipher', 'kdf', 'iv', 'plaintextBytes', 'plaintextSha256', 'authTag', 'ciphertext'];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || Object.keys(raw).some((k) => !allowed.includes(k))
    || allowed.some((k) => !(k in raw))) {
    throw new Error('Respaldo inválido: campos del sobre inesperados o ausentes.');
  }
  if (raw.format !== FORMAT || raw.version !== VERSION || raw.cipher !== CIPHER) {
    throw new Error('Respaldo inválido: formato/versión/cifrado no soportado.');
  }
  if (typeof raw.createdAt !== 'string' || Number.isNaN(Date.parse(raw.createdAt))) {
    throw new Error('Respaldo inválido: createdAt ilegible.');
  }
  const kdf = raw.kdf;
  // Parámetros acotados antes de derivar: un .pmbak manipulado no puede
  // convertir verify/restore en un DoS de CPU/memoria vía scrypt.
  if (!kdf || typeof kdf !== 'object' || kdf.name !== 'scrypt'
    || !Number.isInteger(kdf.N) || kdf.N < 16384 || kdf.N > 131072 || (kdf.N & (kdf.N - 1)) !== 0
    || kdf.r !== 8 || kdf.p !== 1 || kdf.keylen !== 32) {
    throw new Error('Respaldo inválido: parámetros scrypt fuera de rango.');
  }
  if (!Number.isInteger(raw.plaintextBytes) || raw.plaintextBytes < 1 || raw.plaintextBytes > MAX_PLAINTEXT_BYTES) {
    throw new Error('Respaldo inválido: tamaño en claro fuera de rango.');
  }
  if (typeof raw.plaintextSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.plaintextSha256)) {
    throw new Error('Respaldo inválido: SHA-256 en claro ilegible.');
  }
  const salt = decodeBase64Strict(kdf.salt, 'salt');
  if (salt.length < 16 || salt.length > 32) throw new Error('Respaldo inválido: salt fuera de rango.');
  const iv = decodeBase64Strict(raw.iv, 'iv', 12);
  const authTag = decodeBase64Strict(raw.authTag, 'authTag', 16);
  const ciphertext = decodeBase64Strict(raw.ciphertext, 'ciphertext');
  if (ciphertext.length !== raw.plaintextBytes) {
    throw new Error('Respaldo inválido: ciphertext y tamaño declarado no coinciden.');
  }
  const header = headerOf({
    createdAt: raw.createdAt,
    saltB64: kdf.salt,
    ivB64: raw.iv,
    plaintextBytes: raw.plaintextBytes,
    plaintextSha256: raw.plaintextSha256,
    kdf,
  });
  return { header, salt, iv, authTag, ciphertext };
}

function decryptBackup(envelopeText, passphrase) {
  const { header, salt, iv, authTag, ciphertext } = parseEnvelope(envelopeText);
  const key = deriveKey(passphrase, salt, header.kdf);
  let plaintext;
  try {
    const decipher = createDecipheriv(CIPHER, key, iv);
    decipher.setAAD(Buffer.from(JSON.stringify(header), 'utf8'));
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    // Genérico a propósito: no distinguir passphrase errónea de archivo
    // alterado, y nunca ecoar contenido ni la passphrase.
    throw new Error('No se pudo descifrar: passphrase incorrecta o respaldo alterado/corrupto. No se escribió nada.');
  } finally {
    key.fill(0);
  }
  const digest = Buffer.from(sha256Hex(plaintext), 'hex');
  const expected = Buffer.from(header.plaintextSha256, 'hex');
  if (plaintext.length !== header.plaintextBytes || !timingSafeEqual(digest, expected)) {
    plaintext.fill(0);
    throw new Error('Checksum SHA-256 no coincide tras descifrar: respaldo corrupto. No se escribió nada.');
  }
  return { plaintext, header };
}

/* ------------------------------------------------------------------ */
/* Comandos                                                            */
/* ------------------------------------------------------------------ */

async function exportBackup(inputFile, outputFile, passphrase) {
  const input = await resolveInput(inputFile, '.sql', '--input');
  const output = resolveOutput(outputFile, '.pmbak', '--output');
  if (input.size < 1 || input.size > MAX_PLAINTEXT_BYTES) {
    throw new UsageError(`--input mide ${input.size} bytes; el formato v1 acepta 1..${MAX_PLAINTEXT_BYTES}. Un dump mayor exige formato v2 en streaming.`);
  }
  const plaintext = await readFile(input.file);
  try {
    if (plaintext.length !== input.size) throw new Error('--input cambió de tamaño mientras se leía; reintenta con el dump quieto.');
    const { envelope, header } = encryptBackup(plaintext, passphrase);
    const bytes = await writeNewFile0600(output, `${JSON.stringify(envelope, null, 2)}\n`);
    return { output, bytes, header };
  } finally {
    plaintext.fill(0);
  }
}

async function readEnvelope(inputFile) {
  const input = await resolveInput(inputFile, '.pmbak', '--input');
  // Sobre JSON con ciphertext base64: ~4/3 del claro + cabecera.
  const maxEnvelope = Math.ceil(MAX_PLAINTEXT_BYTES * 1.4) + 64 * 1024;
  if (input.size < 1 || input.size > maxEnvelope) {
    throw new UsageError(`--input mide ${input.size} bytes; fuera del rango del formato v1.`);
  }
  return readFile(input.file, 'utf8');
}

async function verifyBackup(inputFile, passphrase) {
  const { plaintext, header } = decryptBackup(await readEnvelope(inputFile), passphrase);
  plaintext.fill(0); // verify nunca escribe el claro a disco
  return header;
}

async function restoreBackup(inputFile, outputFile, passphrase) {
  // Validar destino ANTES de descifrar: un restore rechazado no debe
  // dejar el claro ni siquiera calculado sin necesidad.
  const output = resolveOutput(outputFile, '.sql', '--output');
  const { plaintext, header } = decryptBackup(await readEnvelope(inputFile), passphrase);
  try {
    const bytes = await writeNewFile0600(output, plaintext);
    return { output, bytes, header };
  } finally {
    plaintext.fill(0);
  }
}

function printMeta(prefix, header) {
  console.log(`${prefix}: ${header.plaintextBytes} bytes SQL, sha256=${header.plaintextSha256}, creado=${header.createdAt}`);
}

async function selfTest() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pandito-medical-backup-selftest-'));
  // Passphrase efímera interna: el self-test jamás usa la real del entorno.
  const passphrase = randomBytes(24).toString('base64url');
  const steps = [];
  const ok = (name) => { steps.push(name); console.log(`  ✓ ${name}`); };
  try {
    const sqlPath = path.join(dir, 'sintetico.sql');
    const bakPath = path.join(dir, 'sintetico.pmbak');
    const restoredPath = path.join(dir, 'restaurado.sql');
    const synthetic = Buffer.from([
      '-- Datos SINTÉTICOS de self-test; sin pacientes ni secretos reales.',
      "CREATE TABLE demo_backup (id TEXT PRIMARY KEY, nota TEXT NOT NULL);",
      "INSERT INTO demo_backup VALUES ('demo-1', 'ejemplo ficticio');",
      "INSERT INTO demo_backup VALUES ('demo-2', 'otro ejemplo ficticio');",
      '',
    ].join('\n'), 'utf8');
    await writeFile(sqlPath, synthetic, { mode: 0o600 });

    const exported = await exportBackup(sqlPath, bakPath, passphrase);
    if (exported.header.plaintextSha256 !== sha256Hex(synthetic)) throw new Error('SHA-256 de exportación no coincide.');
    const bakStat = await stat(bakPath);
    if ((bakStat.mode & 0o777) !== 0o600) throw new Error(`Permisos del .pmbak inesperados: ${(bakStat.mode & 0o777).toString(8)}`);
    const bakText = await readFile(bakPath, 'utf8');
    if (bakText.includes('ejemplo ficticio') || bakText.includes(passphrase)) {
      throw new Error('El .pmbak filtra contenido en claro o la passphrase.');
    }
    ok('export sintético cifrado (AES-256-GCM+scrypt, 0600, sin claro)');

    const verified = await verifyBackup(bakPath, passphrase);
    if (verified.plaintextSha256 !== exported.header.plaintextSha256) throw new Error('Verify no coincide con export.');
    ok('verify en memoria (GCM + SHA-256)');

    await restoreBackup(bakPath, restoredPath, passphrase);
    const restored = await readFile(restoredPath);
    if (!restored.equals(synthetic)) throw new Error('El SQL restaurado no es idéntico al sintético original.');
    if (((await stat(restoredPath)).mode & 0o777) !== 0o600) throw new Error('Permisos del restaurado inesperados.');
    ok('restore idéntico byte a byte (0600)');

    let wrongRejected = false;
    try { await verifyBackup(bakPath, `${passphrase}-incorrecta`); } catch { wrongRejected = true; }
    if (!wrongRejected) throw new Error('Una passphrase incorrecta NO fue rechazada.');
    ok('passphrase incorrecta rechazada');

    const envelope = JSON.parse(bakText);
    envelope.ciphertext = (envelope.ciphertext[0] === 'A' ? 'B' : 'A') + envelope.ciphertext.slice(1);
    const tamperedPath = path.join(dir, 'alterado.pmbak');
    await writeFile(tamperedPath, `${JSON.stringify(envelope, null, 2)}\n`, { mode: 0o600 });
    let tamperRejected = false;
    try { await verifyBackup(tamperedPath, passphrase); } catch { tamperRejected = true; }
    if (!tamperRejected) throw new Error('Un ciphertext alterado NO fue rechazado.');
    ok('ciphertext alterado rechazado (GCM/checksum)');

    let overwriteRejected = false;
    try { await exportBackup(sqlPath, bakPath, passphrase); } catch { overwriteRejected = true; }
    if (!overwriteRejected) throw new Error('Sobrescribir un respaldo existente NO fue rechazado.');
    ok('sin sobrescritura de salidas existentes');

    let insideRejected = false;
    try { await exportBackup(sqlPath, path.join(ROOT, 'scripts', 'no-debe-crearse.pmbak'), passphrase); } catch { insideRejected = true; }
    if (!insideRejected) throw new Error('Escribir dentro del repo NO fue rechazado.');
    ok('salida dentro del repo rechazada');

    console.log(`SELF-TEST OK: ${steps.length}/${steps.length} pasos (sintético en temporal, borrado al salir)`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exitCode = 2;
    return;
  }
  if (opts.help) { console.log(HELP); return; }
  try {
    if (opts.command === 'self-test') {
      console.log('Self-test respaldo local (sintético, sin red/D1/secretos reales)');
      await selfTest();
      return;
    }
    const passphrase = passphraseFromEnv();
    if (opts.command === 'export') {
      const { output, bytes, header } = await exportBackup(opts.input, opts.output, passphrase);
      printMeta('Export cifrado', header);
      console.log(`  Archivo: ${output} (${bytes} bytes, 0600)`);
      console.log('  Siguiente: corre verify, borra el SQL en claro y guarda la passphrase separada del .pmbak (nunca en GitHub/chat).');
    } else if (opts.command === 'verify') {
      printMeta('Verify OK (descifrado solo en memoria, nada escrito)', await verifyBackup(opts.input, passphrase));
    } else if (opts.command === 'restore') {
      const { output, bytes, header } = await restoreBackup(opts.input, opts.output, passphrase);
      printMeta('Restore OK', header);
      console.log(`  Archivo en claro: ${output} (${bytes} bytes, 0600) — sensible: úsalo solo contra una D1 local vacía de prueba y bórralo al terminar.`);
    }
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exitCode = err instanceof UsageError ? 2 : 1;
  }
}

await main();
