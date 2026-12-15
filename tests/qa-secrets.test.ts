// QA Agente 8 — escaneo de secretos prohibidos en el repo.
// No incluye valores reales: solo patrones. Excluye node_modules/dist/.git,
// package-lock y los propios tests qa-* (contienen los patrones como regex).
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const ROOT = join(process.cwd());
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.wrangler', 'coverage']);
const SKIP_FILES = new Set(['package-lock.json']);
// .mjs/.cjs (scripts/), .svg y plantillas .example/.sample también se
// escanean: antes un token pegado en scripts/*.mjs o en una plantilla
// pasaba inadvertido (hueco). Los almacenes locales de secretos
// (.dev.vars/.env* reales, gitignored) NO se escanean: ahí es donde el
// secreto debe vivir en local y marcarlo sería falso positivo; lo que
// sí se exige es que .gitignore los proteja (test de abajo).
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.jsonc', '.md', '.sql', '.html', '.css', '.yml', '.yaml', '.toml', '.txt', '.webmanifest', '.svg', '.example', '.sample', '']);
const LOCAL_SECRET_FILES = /^\.dev\.vars($|\.(?!example$|sample$))|^\.env($|\.(?!example$|sample$))/;

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || LOCAL_SECRET_FILES.test(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (!SKIP_FILES.has(name) && TEXT_EXT.has(extname(name))) out.push(p);
  }
  return out;
}

const files = walk(ROOT).filter((f) => !/tests[\\/]qa-[^\\/]*\.test\.ts$/.test(f));

// Patrones de credenciales reales. Las contraseñas demo documentadas
// (DemoAdmin2026! / DemoSuper2026!) NO son secretos y no deben marcarse.
// Fixtures de test con valor explícitamente falso (p. ej.
// 'token-pagina-falso-de-prueba' en tests/integrations.test.ts) tampoco:
// la exención es solo para la asignación literal marcada como falsa y
// NUNCA para los formatos reales de abajo (sk-/re_/EAA/...), que se
// escanean en todo el repo incluidos los fixtures.
const PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'API key estilo OpenAI/DeepSeek (sk-...)', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: 'API key Resend (re_...)', re: /\bre_[A-Za-z0-9_-]{20,}\b/ },
  { name: 'Token Meta/Facebook (EAA...)', re: /\bEAA[A-Za-z0-9_-]{30,}\b/ },
  { name: 'Token GitHub', re: /\b(?:ghp|gho|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { name: 'Access key AWS', re: /\bAKIA[A-Z0-9]{16}\b/ },
  { name: 'Token Slack', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'Llave privada PEM', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'JWT largo embebido', re: /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: 'Bearer token embebido', re: /Bearer\s+[A-Za-z0-9._-]{30,}/ },
  { name: 'Client secret Google OAuth (GOCSPX-...)', re: /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/ },
  { name: 'Secret key Stripe (sk_live_/rk_live_)', re: /\b[rs]k_live_[A-Za-z0-9]{16,}\b/ },
  { name: 'Secret Turnstile (0x4AAAA...)', re: /\b0x4AAAA[A-Za-z0-9_-]{20,}\b/ },
];

// Asignación de secreto con valor literal. Se revisa valor por valor: un
// fixture claramente falso (fake/falso/falsa/demo/test/prueba/example/
// placeholder...) no es una credencial; cualquier otro literal >= 8
// caracteres sigue prohibido, y si el valor tuviera formato real
// (sk-/re_/EAA/gh[p]_/AKIA/xox/JWT/Bearer) lo cazan los PATTERNS de
// arriba aunque diga "fake".
const ASSIGNED_SECRET_RE =
  /\b(DEEPSEEK_API_KEY|META_PAGE_ACCESS_TOKEN|META_APP_SECRET|META_VERIFY_TOKEN|RESEND_API_KEY|TURNSTILE_SECRET_KEY|SESSION_SECRET|GOOGLE_CLIENT_SECRET|TOKEN_ENCRYPTION_KEY|WHATSAPP_ACCESS_TOKEN|WHATSAPP_APP_SECRET|WHATSAPP_VERIFY_TOKEN|WHATSAPP_TOKEN|API_KEY|ACCESS_TOKEN|CLIENT_SECRET|APP_SECRET|AUTH_TOKEN)\s*[:=]\s*['"`]([^'"`]{8,})['"`]/g;
// Estilo env sin comillas (plantillas .example, docs, workflows):
// RESEND_API_KEY=<valor>. Solo al inicio de línea para no cazar prosa.
const ENV_SECRET_RE =
  /^[ \t]*(DEEPSEEK_API_KEY|META_PAGE_ACCESS_TOKEN|META_APP_SECRET|META_VERIFY_TOKEN|RESEND_API_KEY|TURNSTILE_SECRET_KEY|SESSION_SECRET|GOOGLE_CLIENT_SECRET|TOKEN_ENCRYPTION_KEY|WHATSAPP_ACCESS_TOKEN|WHATSAPP_APP_SECRET|WHATSAPP_VERIFY_TOKEN|WHATSAPP_TOKEN)[ \t]*=[ \t]*([^\s#'"]{8,})/gm;
const FAKE_FIXTURE_RE = /fake|falso|falsa|demo|test|prueba|example|ejemplo|placeholder|changeme|dummy|sample/i;
// Único literal con FORMATO real exento, y solo en su archivo: el fixture
// de Resend de messenger-email-booking se declara falso en el propio valor
// ('..._de_prueba_no_real') pero calza el patrón re_ de arriba. La exención
// es por literal exacto + archivo exacto, no por subcadena ni por carpeta:
// cualquier otro re_/sk-/EAA/... en ese mismo archivo (o ese literal en
// otro archivo) sigue fallando. Si el fixture cambia de valor, actualizar
// aquí a propósito o el test vuelve a fallar (fail-closed).
const FAKE_LITERAL_EXEMPTIONS: Array<{ file: string; literal: string }> = [
  { file: 'tests/messenger-email-booking.test.ts', literal: 're_clave_de_prueba_no_real' },
];
// Un fixture falso es corto y se declara falso; un valor largo que solo
// contiene "test" como subcadena no se exime. Interpolación ${...} no es
// un literal. Los formatos reales de arriba se cazan igual, sin exención.
const isFakeFixture = (value: string): boolean =>
  value.includes('${') || (value.length <= 48 && FAKE_FIXTURE_RE.test(value));

describe('QA secretos', () => {
  it('ningún archivo del repo contiene credenciales reales', () => {
    const hits: string[] = [];
    for (const f of files) {
      let text = readFileSync(f, 'utf8');
      for (const ex of FAKE_LITERAL_EXEMPTIONS) {
        if (relative(ROOT, f) === ex.file) text = text.split(ex.literal).join('');
      }
      for (const { name, re } of PATTERNS) {
        if (re.test(text)) hits.push(`${relative(ROOT, f)} → ${name}`);
      }
      for (const m of text.matchAll(ASSIGNED_SECRET_RE)) {
        if (!isFakeFixture(m[2])) {
          hits.push(`${relative(ROOT, f)} → Secreto asignado con valor literal (${m[1]})`);
        }
      }
      for (const m of text.matchAll(ENV_SECRET_RE)) {
        if (!isFakeFixture(m[2]) && !/^\$\{\{/.test(m[2])) {
          hits.push(`${relative(ROOT, f)} → Secreto estilo env con valor literal (${m[1]})`);
        }
      }
    }
    expect(hits, `Secretos sospechosos (mover a wrangler secret / .dev.vars):\n${hits.join('\n')}`).toEqual([]);
  });

  it('.gitignore protege .dev.vars y .env*', () => {
    const gi = readFileSync(join(ROOT, '.gitignore'), 'utf8');
    expect(gi).toMatch(/\.dev\.vars/);
    expect(gi).toMatch(/\.env/);
  });

  it('wrangler.jsonc no declara secretos en vars', () => {
    const w = readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8');
    for (const s of ['DEEPSEEK_API_KEY', 'META_PAGE_ACCESS_TOKEN', 'META_APP_SECRET', 'META_VERIFY_TOKEN', 'RESEND_API_KEY', 'TURNSTILE_SECRET_KEY', 'SESSION_SECRET', 'GOOGLE_CLIENT_SECRET', 'TOKEN_ENCRYPTION_KEY', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_TOKEN']) {
      expect(w.includes(s), `${s} no debe estar en wrangler.jsonc; va con "wrangler secret put"`).toBe(false);
    }
  });
});
