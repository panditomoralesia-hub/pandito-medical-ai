# GITHUB + CLOUDFLARE — PANDITO MEDICAL AI (preparación)

Cómo se guarda este proyecto en GitHub y cómo se relaciona con Cloudflare.
Este documento **no crea el repo, no despliega y no crea recursos**: es la
guía para que el coordinador lo haga cuando toque (según `CONTRACT.md`,
solo el coordinador toca GitHub y Cloudflare).

Reglas de fondo (de Pandito, vigentes para sus proyectos): todo el código,
migraciones, configuración no sensible, pruebas y documentación van a
GitHub verificando el commit remoto; **nunca** secretos, credenciales,
exportaciones de base de datos, datos personales ni respaldos operativos.
Sin activar servicios de pago, dominio definitivo ni cobros reales sin su
autorización.

> **Estado honesto (2026-12-07, verificado en solo lectura con el
> conector GitHub de Muse):** la cuenta conectada es la esperada,
> **`panditomoralesia-hub`** (cuenta por defecto, sin `needs_reauth`;
> `get_me` confirma el login), y el repo **`pandito-medical-ai` NO
> existe / no es accesible**: `search_repositories` con
> `user:panditomoralesia-hub pandito-medical-ai` devolvió
> `total_count: 0` (la búsqueda sí ve los otros repos de la cuenta,
> incluido el privado `pandito-mx`), y las sondas directas
> `get_file_contents` y `list_commits` sobre
> `panditomoralesia-hub/pandito-medical-ai` devolvieron **404 Not
> Found**. Matiz: un 404 también ocurriría si el repo existiera pero no
> estuviera seleccionado en la instalación de la GitHub App de Muse;
> con la búsqueda en 0, la lectura correcta es "no existe o no está
> seleccionado", y en ambos casos el paso siguiente es el mismo (§1).
> La carpeta **tampoco es un repo git local** (`git status` → *not a
> git repository*, sin remoto), `gh` está instalado pero **sin sesión**
> (`gh auth status` → *not logged into any GitHub hosts*) y **no** se
> debe abrir una sesión nueva con `gh auth login`, PATs ni tokens en
> chat: la ruta autorizada es el conector (§1). En esta verificación
> **no se creó el repo ni se subió nada**.
> Tampoco consta nada desplegado en Cloudflare según el último estado
> registrado (a re-verificar en solo lectura antes de crear recursos;
> esta auditoría de cierre no lo verificó en vivo): sin D1 remota (en
> `wrangler.jsonc` el `database_id` sigue en el placeholder
> `REPLACE_AFTER_CREATE`), sin bucket R2 `pandito-medical-ai-media` y sin
> Worker demo (no hay URL pública). El **smoke 14/14** local
> (`npm run smoke`, exit 0, 2026-12-07; el seed ya trae la corrección
> `instr(…)` del antiguo fallo `LIKE or GLOB pattern too complex` en
> `knowledge_base` — ver `docs/SMOKE.md`) es **histórico**, no una
> puerta vigente aprobada: la puerta vigente es la de **15 pasos**
> (`SMOKE OK: 15/15 pasos ok`) y queda **pendiente** de re-ejecutarse
> y pasar sobre el árbol final antes de crear/subir el repo o
> desplegar.
> Todo lo demás en este
> documento son pasos pendientes del coordinador, **sin gasto**: repo
> privado gratis, D1/Workers/cron en capa gratis, R2 dentro de su capa
> gratis ya activa en la cuenta, subdominio `workers.dev`. Nada de
> servicios de pago, dominio definitivo ni cobros sin autorización de
> Pandito.
>
> Demo con datos ficticios etiquetados, sin pacientes reales, sin
> expedientes ni diagnósticos. Mensajería = solo Messenger + correo
> Resend (sin WhatsApp). Detalle de despliegue: `docs/DEPLOY.md` (ruta
> wrangler) y `docs/DEPLOY-API.md` (ruta API/conector sin wrangler
> autenticado).
>
> **Cierre (2026-12-07):** el teléfono del consultorio
> **956 509 1964** es contacto visible autorizado por Pandito para
> publicarse en la página/plataforma; eso **no** habilita automatización
> por WhatsApp ni por teléfono: la automatización de mensajería sigue
> siendo **solo Messenger** (más correo Resend cuando se active). El
> resultado **smoke 14/14 citado arriba es histórico** (corrida local del
> 2026-12-07), no una puerta vigente aprobada: la puerta vigente es la
> de **15 pasos** (`SMOKE OK: 15/15 pasos ok`, ver `docs/SMOKE.md`) y
> queda **pendiente** de re-ejecutarse y pasar sobre el árbol final
> antes de crear/subir el repo o desplegar. **DeepSeek: cuenta
> abierta con saldo, sin clave cargada** por flujo seguro todavía,
> así que la integración no está activa. **Resend sigue sin clave y
> sin dominio verificado** (cuenta abierta a nombre de Pandito;
> ninguna clave cargada por flujo seguro ni dominio verificado
> todavía), así que el correo no está activo. La **foto de la doctora
> sigue sin publicar, con consentimiento de uso/publicación por
> registrar**. En código, admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale). Service worker actual:
> `VERSION = 'v6'` (`public/sw.js`); el rebuild de `dist/` debe traer
> ese `dist/sw.js`. Cierre **sin repo, sin despliegue y sin URL pública**:
> no se creó repositorio en GitHub ni Worker/URL en Cloudflare en este
> cierre.


> **Auditoría de cierre (2026-12-07, solo lectura):** re-verificada la
> cuenta por defecto `panditomoralesia-hub` (`get_me` confirma el
> login, sin `needs_reauth`) y `search_repositories` sigue en
> `total_count: 0` para `pandito-medical-ai`: el repo **no existe o no
> está seleccionado** en la GitHub App; no se creó ni se subió nada y
> no hay commit que verificar. Manifiesto **sin cifra vigente**: los
> conteos intermedios ya quedaron viejos (árbol en movimiento) y no se
> reutiliza ninguno; lo único estable es que hay **8 binarios** (4 PNG
> de iconos en `public/icons/` + 4 de la foto optimizada de la doctora
> en `public/images/`), que no entran en el snapshot UTF-8. La
> **decisión de Pandito sigue pendiente** (§1.1), nunca omitirlos en
> silencio; la foto original y el flyer nunca van a GitHub. El
> manifiesto se **re-cuenta/regenera sobre el árbol congelado antes de
> push** (§2). Que **DeepSeek tenga cuenta abierta con saldo sin clave
> cargada** y **Resend siga sin clave y sin dominio verificado no
> cambia nada de GitHub**: ninguna clave va al repo y el
> manifiesto/decisión de binarios quedan igual. La
> puerta local de CI **no se afirma verde ni con cifra vigente**: una
> auditoría previa registró fallos de typecheck/test; eso es histórico,
> no el estado vigente (los conteos intermedios ya quedaron viejos y
> ninguno se reutiliza), y se re-corre typecheck+test+build+smoke 15/15
> sobre el árbol congelado antes de crear/subir el repo (smoke
> 15/15 pendiente). CI en sí está
> bien formado (§4): Node 24, `npm ci`, typecheck, test, build, sin
> secretos ni despliegue.

## 1. Repositorio GitHub

- **Nombre:** `pandito-medical-ai`
- **Visibilidad:** **privado**, siempre. Es una plataforma médica en
  construcción: ni el código, ni los docs internos, ni las credenciales
  demo del seed deben quedar públicos.
- **Rama principal:** `main`.
- Hoy la carpeta del proyecto aún no es un repo git local y el repo de
  GitHub **no existe / no es accesible** (verificado arriba). Crearlo y
  subir el primer snapshot es trabajo del coordinador, **solo con el
  visto bueno de Pandito** y resolviendo antes los dos bloqueos de
  §1.1. La ruta es el **conector GitHub de Muse**
  (`/opt/hatch/bin/github`, MCP oficial), no `gh`: `gh` no tiene sesión
  en esta máquina y la guía del conector prohíbe abrir otra vía de
  autenticación (`gh auth login`, device flow, PATs, tokens en chat o
  credenciales en comandos git).

### 1.1 Bloqueos a resolver ANTES de crear/subir

1. **Binarios (8 archivos: 4 PNG de iconos + 4 de foto optimizada).**
   El snapshot del conector solo acepta archivos UTF-8 (máx. 2,000
   archivos / 16 MiB): no lleva binarios, historial local, tags, modos
   ni symlinks. El manifiesto **no tiene cifra vigente** (conteos
   intermedios ya viejos; **a recontar sobre el árbol congelado antes
   de push** según `.gitignore`), pero los **8 binarios** no son subibles por el
   snapshot UTF-8:
   - 4 PNG de `public/icons/` (`icon-192.png`, `icon-512.png`,
     `icon-maskable-512.png`, `apple-touch-icon.png`); los SVG de
     iconos sí son texto y sí entran.
   - 4 de la **foto optimizada de la doctora** en `public/images/`
     (`dra-blanca-carranza-900x1100.webp`,
     `dra-blanca-carranza-720x880.webp`,
     `dra-blanca-carranza-900x1100.jpg` y
     `dra-blanca-carranza-720x880.jpg`): versiones ligeras webp/jpg
     referenciadas desde `src/public/data.ts` (sin cifra de tamaño
     vigente: medir sobre el árbol congelado). Son los únicos
     candidatos a versionarse, y
     solo en el repo **privado** (bloqueo 2), y sigue **sin publicar
     con consentimiento por registrar**: subirla al repo privado no la
     publica ni sustituye ese registro. La **foto original
     pesada nunca va a GitHub**: vive fuera del repo, igual que el
     flyer (§3); en la carpeta solo están las versiones optimizadas.
   **Decisión de Pandito pendiente** (omitir archivos pedidos exige su
   acuerdo explícito, nunca en silencio):
   a) **Omitir los 8 binarios** del primer snapshot, solo si Pandito
      lo decide explícitamente (nunca en silencio): subir solo los
      archivos UTF-8 del manifiesto recontado sobre el árbol congelado
      (verificando que cabe en los límites del snapshot). El
      repo queda temporalmente sin iconos PNG de PWA y sin la foto de
      la doctora (las rutas `/images/…` darían 404 hasta completar).
   b) **Vía alterna para los binarios**: snapshot UTF-8 igual que en
      (a) y subir los 8 binarios después por la web de GitHub con la
      sesión de Pandito (los PNG además podrían regenerarse desde los
      SVG en CI/build; la foto no, no tiene fuente SVG), o no usar
      snapshot y que Pandito suba el proyecto completo por una vía con
      su propia sesión. Muse no abre esa sesión por él ni pide
      credenciales. En cualquier vía, la foto original pesada queda
      fuera de GitHub siempre.
2. **Datos reales del negocio dentro del código/docs.** El escaneo de
   patrones (2026-12-07, sin imprimir valores; histórico, a re-escanear
   sobre el árbol congelado antes del primer push) **no encontró valores de
   secretos** (sin `sk-…`, tokens de GitHub, claves AWS, `Bearer …` ni
   bloques de clave privada; los `password/secret = "…"` marcados son
   fixtures de pruebas y credenciales demo del seed, y el único
   patrón tipo clave de Resend es la `FAKE_KEY` de
   `tests/qa-resend.test.ts`). Pero el nombre de
   la doctora, la dirección del consultorio y el correo de la clínica
   están embebidos como contenido del producto en `src/`, `index.html`,
   `migrations/seed-demo.sql`, `README.md`, `CONTRACT.md` y varios
   `docs/` (p. ej. `KB-FAQ.md`), y `wrangler.jsonc` trae el
   `META_PAGE_ID` (identificador público de la Página, no un secreto).
   No son datos de pacientes, pero la regla "sin datos personales"
   exige que el coordinador/Pandito confirmen que esos identificadores
   del negocio pueden vivir en el repo **privado**, o se redactan antes
   del primer push. Esa es la condición: los datos del negocio (nombre
   de la doctora, dirección, correo, `META_PAGE_ID` y también la foto
   optimizada de `public/images/`) solo pueden estar en GitHub si el
   repo es **privado** y se verifica esa visibilidad antes del primer
   push (§6); si el repo no naciera privado, se para y se redacta, no
   se sube. Nada de esto habilita un repo público. Excepción ya confirmada: el teléfono
   **956 509 1964** es contacto visible autorizado por Pandito (puede
   publicarse); la automatización sigue siendo solo Messenger, sin
   WhatsApp. El flyer **no** está en la carpeta (verificado: sin
   archivos `*flyer*`, `.dev.vars` ni `.env*` fuera de `node_modules/`).

### 1.2 Procedimiento exacto (coordinador, tras el visto bueno)

```bash
# 0) Re-verificar cuenta y ausencia del repo (solo lectura):
/opt/hatch/bin/github status
/opt/hatch/bin/github accounts        # display_name = panditomoralesia-hub, default
/opt/hatch/bin/github call-read-tool --name get_me --arguments-json '{}'
/opt/hatch/bin/github call-read-tool --name search_repositories \
  --arguments-json '{"query":"user:panditomoralesia-hub pandito-medical-ai"}'
#    total_count debe seguir en 0; si aparece, NO crear otro: revisar ese repo.
```

1. **Crear el repo privado vacío** (escritura: pide aprobación fresca;
   `private` por defecto ya es `true`, se manda explícito;
   `autoInit: false` para que nazca vacío y el snapshot sea el primer
   commit; sin `organization` = cuenta personal `panditomoralesia-hub`):

   ```bash
   /opt/hatch/bin/github call-tool --name create_repository \
     --arguments-json '{"name":"pandito-medical-ai","private":true,"autoInit":false,"description":"PANDITO MEDICAL AI — plataforma de consultorios (demo, Cloudflare Workers + D1 + R2)."}'
   ```

2. **Confirmar acceso y vacío real.** Un repo nuevo puede no estar
   seleccionado en la instalación de la GitHub App de Muse: si
   `search_repositories`/`get_file_contents`/`list_commits` siguen en
   404 tras crearlo, es selección de la App, no que no exista. En ese
   caso: `/opt/hatch/bin/github install-url` (sin `--state`, nunca
   construir la URL a mano) y presentar el enlace "Select repositories"
   para que Pandito seleccione `pandito-medical-ai`; al volver,
   re-verificar con una herramienta de lectura. Solo con un resultado
   explícito de repo vacío (sin commits ni refs) se sigue; un error
   genérico **no** prueba vacío. Avisar antes de la aprobación del
   push que el proveedor podría inicializar con un `README.md` y un
   commit inicial aparte antes del snapshot (un `README.md` no
   seleccionado podría quedar; el nuestro, seleccionado, lo reemplaza).

3. **Preparar el manifiesto fuera de la carpeta** (NUL-delimitado,
   máx. 1 MiB), excluyendo registros de sincronización a cualquier
   profundidad. Con git local inicializado (recomendado, también sirve
   para el flujo normal):

   ```bash
   cd ~/workspace/projects/pandito-medical-ai
   git init -b main
   git status --short    # leer completo y recontar sobre el árbol congelado antes de push: sin cifra vigente, solo estables los 8 binarios (ver §2/§3)
   git -C ~/workspace/projects/pandito-medical-ai ls-files \
     --cached --others --exclude-standard -z -- . \
     ':(glob,exclude)**/*.muse-github-snapshot-sync.json' \
     ':(glob,exclude)**/*.muse-github-snapshot-sync.json.tmp-*' \
     > /tmp/pandito-medical-ai-paths.bin
   # Quitar los 8 binarios del manifiesto del snapshot UTF-8 (4 PNG de
   # iconos + 4 webp/jpg de public/images/; si no, la validación
   # rechaza TODO el snapshot). Omitirlos del repo exige la decisión
   # de Pandito de §1.1: omisión aceptada o vía alterna para subirlos.
   tr '\0' '\n' < /tmp/pandito-medical-ai-paths.bin \
     | grep -vE '\.(png|jpg|jpeg|webp)$' \
     | tr '\n' '\0' > /tmp/pandito-medical-ai-paths-utf8.bin
   ```

   Sin git local, el manifiesto se escribe a mano con las rutas
   relativas seleccionadas tras inspeccionar los archivos, con las
   mismas exclusiones. Revisar además que ningún archivo seleccionado
   traiga un valor de secreto pegado (el `.gitignore` no protege de
   eso): nombres de bindings (`SESSION_SECRET`) sí, valores jamás.

4. **Push del snapshot** (re-checar justo antes que el repo sigue
   vacío; si aparecieron commits/refs, parar y reconciliar). Para
   archivos locales siempre `push-files`, nunca armar el JSON a mano:

   ```bash
   /opt/hatch/bin/github push-files \
     --owner panditomoralesia-hub --repo pandito-medical-ai \
     --branch main \
     --message "PANDITO MEDICAL AI: base demo (Worker + D1 + R2 + SPA)" \
     --source-dir ~/workspace/projects/pandito-medical-ai \
     --paths-file /tmp/pandito-medical-ai-paths-utf8.bin
   ```

   La CLI valida todo antes de escribir (rutas, UTF-8, límites); si
   algo falla, no se sube nada: explicar qué archivo se rechazó y por
   qué antes de reintentar, y omitirlo solo con acuerdo de Pandito.

5. **Registrar la sincronización** solo tras éxito confirmado con SHA
   completo del proveedor (no de una consulta posterior): agregar la
   entrada al registro durable **junto a** la carpeta, nunca dentro:
   `~/workspace/projects/pandito-medical-ai.muse-github-snapshot-sync.json`
   (arreglo ordenado de
   `{owner, repo, branch, source_dir, commit_sha, paths[]}`, escrito a
   un `.tmp-<único>` y reemplazado atómicamente). Ese registro se
   excluye siempre del snapshot: puede revelar rutas locales, SHAs y
   destinos. Si el push quedó incierto, no avanzar el registro:
   inspeccionar el estado remoto antes de reintentar (la inicialización
   pudo crear README/default branch aunque el snapshot fallara).

6. **Verificar el commit remoto** (§6) y reportar el SHA corto
   verificado, no solo "ya lo subí".

Ojo: en ese primer commit `wrangler.jsonc` va con el placeholder
`REPLACE_AFTER_CREATE` en `database_id` (verificado 2026-12-07; todavía
no hay D1) y sin `APP_BASE_URL`; cuando el coordinador cree la D1
(`DEPLOY.md` §3–§4), el `database_id` real se commitea en un commit
siguiente — no es secreto. Y `APP_BASE_URL` se agrega a `vars` recién
cuando exista la URL del primer deploy (`DEPLOY.md` §7), en la forma
obligatoria: `APP_BASE_URL` exacta `https://<host verificado>`: sin credenciales, sin puerto, sin query, sin hash y sin slash final, fijada solo tras verificar que esa URL real responde (nunca sobre la URL futura esperada).

## 2. Qué SÍ subir

Todo lo necesario para reconstruir el proyecto desde cero, aplicando
el `.gitignore` actual. **Sin cifra vigente de manifiesto**: los
conteos intermedios ya quedaron viejos (árbol en movimiento) y ninguno
se reutiliza. Lo único estable: **8 binarios** no subibles por el
snapshot UTF-8 —los 4 PNG de iconos y los 4 webp/jpg de la foto
optimizada de la doctora en `public/images/`— (bloqueo §1.1, decisión
de Pandito pendiente, nunca omitirlos en silencio; foto original y
flyer nunca a GitHub). El manifiesto se **re-cuenta y re-genera sobre
el árbol congelado al momento del push**; nunca afirmar una cifra
intermedia como vigente.

| Subir | Por qué |
|---|---|
| `src/`, `worker/` | Código de la SPA y del Worker (API, reservas, integraciones). |
| `migrations/*.sql` | Esquema D1 versionado (`0001_init.sql`, `0002_fixes.sql`) y `seed-demo.sql` (solo datos ficticios demo). |
| `tests/` | Pruebas que corre CI. |
| `docs/`, `README.md`, `CONTRACT.md` | Arquitectura, despliegue, seguridad y contrato de API. |
| `public/`, `index.html` | Assets fuente de la PWA/SPA (manifest, service worker). |
| `package.json`, `package-lock.json` | Dependencias exactas; CI instala con `npm ci`. |
| `tsconfig*.json`, `vite.config.ts` | Configuración de build/typecheck. |
| `wrangler.jsonc` | Config no sensible de Cloudflare: nombre del Worker, bindings `DB`/`MEDIA`/`ASSETS`, cron `*/15 * * * *`, vars demo. El `database_id` de D1, cuando exista, **no es un secreto** y se commitea (ver `DEPLOY.md` §4). |
| `.github/workflows/ci.yml` | CI sin secretos ni despliegue (§4). |
| `scripts/deploy-api.mjs`, `scripts/smoke-local.mjs` | Esqueleto seguro de despliegue en dry-run (§5) y smoke local; no contienen credenciales. |
| `public/icons/*.svg` (+ los 4 `*.png` solo por la decisión/vía alterna del bloqueo §1.1) | Iconos PWA fuente; los SVG entran en el snapshot, los PNG binarios no. |
| `public/images/dra-blanca-carranza-*.webp` / `*.jpg` (4 binarios ligeros, solo por la decisión/vía alterna del bloqueo §1.1 y solo en repo privado) | Foto optimizada de la doctora para la página pública, **hoy sin publicar y con consentimiento por registrar**; no entra en el snapshot UTF-8. La foto original pesada nunca va a GitHub (§3). |
| `.gitignore` | La red de seguridad de §3; debe viajar con el repo. |

## 3. Qué NO subir (nunca)

| No subir | Motivo |
|---|---|
| **Secretos y credenciales**: `.dev.vars`, `.env*`, tokens de Cloudflare/Meta/DeepSeek/Resend/Google, claves Turnstile, `SESSION_SECRET`, JWTs de subida de assets | Un secreto en git queda en el historial aunque se borre después; habría que rotarlo. Los secretos viven solo en Cloudflare (`wrangler secret put` / API) o en el gestor de secretos, nunca en archivos del repo ni en el chat. |
| **`dist/`** | Build generado: se reconstruye con `npm run build` en local y en CI. Subirlo ensucia diffs y puede colar artefactos viejos. |
| **`.wrangler/`** | Estado local de wrangler (cachés, D1 local, logs). Es de cada máquina, no del proyecto. |
| **`node_modules/`** | Se reinstala con `npm ci` desde el lockfile. |
| **`*.tsbuildinfo`, `*.log`** | Artefactos locales de TypeScript y registros. |
| **El flyer de la promoción** (chequeo ginecológico de Ginecología Integral), **la foto original pesada de la doctora** ni material de la clínica sin optimizar | Es material de la tía de Pandito que vive fuera del repo (en sus archivos); no es código ni asset de la plataforma. La foto original pesada **nunca va a GitHub**: lo único versionable (repo privado, vía alterna de §1.1) son las versiones ligeras optimizadas webp/jpg ya generadas en `public/images/`. Si algún día la plataforma sirve una imagen promocional, será un archivo nuevo, aprobado y subido a R2 por el Worker, no el flyer original en git. |
| **Exportaciones y respaldos de D1** (`wrangler d1 export`, dumps `.sql` de datos) | Pueden contener datos de pacientes cuando exista producción. Respaldos fuera de GitHub, siempre. |
| **Datos reales**: pacientes, citas reales, teléfonos/correos de personas, capturas con datos, CSV exportados | La demo solo usa datos ficticios etiquetados. Nada real entra al repo ni a las pruebas. |
| Scripts generadores con contenido embebido o secretos (p. ej. el que arme llamadas de `cloudflare execute` con SQL/bundle en base64, ver `DEPLOY-API.md` §1) | Son herramienta temporal del coordinador; con secretos dentro serían una fuga. |

El `.gitignore` actual ya cubre todo lo anterior y se verificó por
simulación (`git check-ignore` en un repo temporal con el mismo
`.gitignore`, 2026-12-07): quedan **ignorados** `dist/` y `node_modules/` (sin cifra vigente:
conteos/tamaños intermedios ya viejos, a recontar sobre el árbol
congelado),
`.wrangler/` (hoy solo `tmp/` vacío), `.dev.vars`, `.env`, `.env.local`,
`flyer.png`/`docs/flyer-clinica.jpg` (patrón `*[Ff][Ll][Yy][Ee][Rr]*`),
`exports/pacientes.csv`, `backup.sql`, `*.tsbuildinfo` y el registro
`*.muse-github-snapshot-sync.json` con su temporal `.tmp-*`; quedan
**incluidos** `migrations/*.sql` (incluido `seed-demo.sql`, con
negación explícita `!migrations/*.sql` para que ningún patrón de
dump/backup lo bloquee), `public/icons/icon-192.png` y los 4 binarios
ligeros de `public/images/` (webp/jpg de la foto optimizada; incluidos
por `.gitignore`, pero fuera del snapshot UTF-8 por binarios, §1.1),
`.dev.vars.example` (plantilla sin valores), `src/`, `docs/` y
`wrangler.jsonc`. También cubre claves (`*.pem`, `*.key`, `id_rsa*`…),
`credentials*.json`, dumps/exportaciones de D1 y CSV de pacientes.
Aun así, antes de cada commit se revisa la lista a mano (el
`.gitignore` no protege contra un `git add -f`, contra forzar un
archivo en el manifiesto del snapshot, ni contra un secreto pegado
dentro de un archivo de código).

Chequeo rápido antes de subir (con git local inicializado, §1.2 paso 3):

```bash
git status --short                 # todo lo que entraría: leerlo completo
git check-ignore dist/index.html .wrangler/x .dev.vars .env flyer.png
#   ^ deben salir todos como ignorados
tr '\0' '\n' < /tmp/pandito-medical-ai-paths-utf8.bin | wc -l   # conteo del manifiesto
# Búsqueda de patrones sensibles en lo seleccionado (conteos, sin valores):
grep -rIlE 'sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY' \
  src worker migrations tests docs public scripts index.html wrangler.jsonc || true
#   ^ debe salir vacío; nombres tipo SESSION_SECRET en código/docs son normales
```

Si el grep marca algo, revisar línea por línea: nombres de secretos en
docs/código (p. ej. `SESSION_SECRET` como nombre de binding) son normales;
**valores** reales, jamás. Si un valor real llegó a un commit, no basta
borrarlo: hay que rotar ese secreto y avisar al coordinador.

## 4. CI (GitHub Actions)

`.github/workflows/ci.yml` corre en cada `push` y `pull_request`:

1. `npm ci` (lockfile exacto, Node 24),
2. `npm run typecheck` (`tsc -b --noEmit`, puerta explícita),
3. `npm test`,
4. `npm run build` (`tsc -b && vite build`).

Sin secretos y **sin despliegue automático**: el workflow no tiene
`secrets.*`, no conoce Cloudflare y sus permisos son solo lectura
(`contents: read`). Un CI verde significa "el código pasa pruebas y
compila", no "está desplegado". Si algún día se quiere desplegar desde
CI, eso exige autorización expresa de Pandito, secretos de CI dedicados
(token de Cloudflare con permisos mínimos) y un workflow aparte; hoy no
existe ni debe improvisarse.

## 5. Cloudflare: recursos y despliegue (manual)

Recursos de la demo — **ninguno consta creado todavía** según el último
estado registrado (a re-verificar en solo lectura antes de crear nada;
no verificado en vivo en esta auditoría de cierre): en Cloudflare solo
constaban las D1 `pandito-mx` y `pandito-mx-test`, el bucket
`pandito-mx-product-images`, el Worker `pandito-mx` y el subdominio
`workers.dev` `pandito-mx`; **no** constaba D1, bucket R2 ni Worker de
medical-ai, `wrangler.jsonc` sigue con `database_id`
`REPLACE_AFTER_CREATE` y sin `APP_BASE_URL`, y wrangler CLI **no constaba
autenticado** en este entorno. Se crean al desplegar, solo en capa
gratis y con autorización expresa de Pandito, no desde CI ni desde
este documento; si cualquier creación pide checkout/método de pago o
devuelve error de entitlement (p. ej. 10042), **detenerse**. Ruta
prevista: API por el conector Cloudflare con checklist llamada por
llamada (`docs/DEPLOY-API.md` §14: prueba de assets/JWT antes de crear
recursos → D1 → SQL/migraciones+seed → R2 `pandito-medical-ai-media`
solo si no implica costo → assets-upload-session → PUT Worker
multipart minificado con bindings `DB`/`MEDIA`/`ASSETS` → cron
`*/15` → subdomain → verificar URL real → segundo PUT con
`APP_BASE_URL` → `SESSION_SECRET` sin exponerlo). Riesgo principal:
la subida de assets exige JWT y el conector no permite fijar headers;
Plan B SPA embebida, Plan C login OAuth de Pandito (`docs/DEPLOY.md`).

| Recurso | Nombre / binding | Notas |
|---|---|---|
| Worker | `pandito-medical-ai` | Sirve API + SPA (Static Assets desde `dist/`). |
| D1 | `pandito-medical-ai`, binding `DB` | Base principal; migraciones en `migrations/`. |
| R2 | `pandito-medical-ai-media`, binding `MEDIA` | Bucket **privado**, sin acceso público. |
| Assets | binding `ASSETS` | Contenido de `dist/`; fallback SPA. |
| Cron | `*/15 * * * *` | Procesa `notification_jobs` (recordatorios). |
| Vars | `APP_ENV=demo`, `DEMO_MODE=true`, `META_PAGE_ID=1121622451045438`, `TIMEZONE=America/Mexico_City` (ya en `wrangler.jsonc`, sin claves de integración); `APP_BASE_URL` ausente, se agrega solo tras verificar la URL real, exacta `https://<host verificado>` sin credenciales/puerto/query/hash/slash final | No sensibles; viven en `wrangler.jsonc` y se commitean. Demo solo con señal explícita: `APP_ENV=production` o `DEMO_MODE=false` bloquean el login demo. |
| Secretos | `SESSION_SECRET` (demo, se crea tras el primer deploy por tubería, **nunca impreso** ni en chat/repo/logs); integraciones después. DeepSeek: **cuenta abierta con saldo, sin clave cargada** al cierre 2026-12-07 (integración no activa). Resend: **sin clave y sin dominio verificado** (correo no activo); eso no cambia el manifiesto ni la decisión de GitHub | Solo en Cloudflare, nunca en git, CI ni chat. Las claves se cargan por flujo seguro, nunca por chat. |

- **Ruta prevista hoy: API/conector** (wrangler no autenticado):
  `docs/DEPLOY-API.md`, con su prueba temprana de subida de assets
  (JWT) antes de crear recursos y Plan B SPA embebida.
- **Plan C: ruta wrangler** solo tras login OAuth de Pandito:
  `docs/DEPLOY.md`.
- **Google / disponibilidad:** la plataforma es la fuente de verdad (*primary*); el espejo de Google Calendar está **desconectado** (en v1, cuando se conecte, solo usaría el calendario `primary` de la cuenta conectada), así que la disponibilidad de la demo es **ejemplo, no real**.
- **Automations / cero salidas / SW:** admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale). El rebuild previo a cualquier deploy verifica `dist/sw.js` con `VERSION = 'v6'`.
- **Esqueleto local seguro:** `node scripts/deploy-api.mjs` corre en
  `--dry-run` por defecto: valida `dist/`, `wrangler.jsonc` y migraciones
  y lista los pasos previstos (prueba de assets/JWT antes de crear
  recursos → D1 → SQL → R2 → assets → Worker → cron/subdomain → URL
  real → `APP_BASE_URL` → `SESSION_SECRET`) sin
  ejecutar nada ni leer credenciales. Pedir `--execute` sin confirmación
  explícita se rechaza, y aun con confirmación el esqueleto se detiene:
  el despliegue real lo hace el coordinador siguiendo los runbooks.

Condiciones de parada que siguen vigentes en cualquier ruta: cuenta
Cloudflare equivocada (no se ve `pandito-mx-product-images`), R2 devuelve
**10042 NotEntitled** (nada de checkout ni método de pago sin autorización
de Pandito), o vars fuera de modo demo antes del checklist de producción
(`DEPLOY.md` §11).

## 6. Verificación del commit remoto

"Subido a GitHub" solo cuenta cuando el commit remoto se verificó con
herramientas de lectura, no cuando el push "pareció" salir bien. (No
hay `git ls-remote` ni `gh` utilizables: sin remoto configurado y sin
sesión de `gh`; la verificación es por el conector.)

```bash
# 1) El repo existe, es privado y su rama por defecto es main:
/opt/hatch/bin/github call-read-tool --name search_repositories \
  --arguments-json '{"query":"user:panditomoralesia-hub pandito-medical-ai"}'
#    -> total_count 1, private: true, default_branch: "main"
# 2) La cabeza de main es el SHA que confirmó el push:
/opt/hatch/bin/github call-read-tool --name list_commits \
  --arguments-json '{"owner":"panditomoralesia-hub","repo":"pandito-medical-ai","sha":"main","perPage":1,"fields":["sha","html_url"]}'
# 3) Contenido spot-check (raíz y un archivo clave):
/opt/hatch/bin/github call-read-tool --name get_file_contents \
  --arguments-json '{"owner":"panditomoralesia-hub","repo":"pandito-medical-ai","path":"/"}'
/opt/hatch/bin/github call-read-tool --name get_file_contents \
  --arguments-json '{"owner":"panditomoralesia-hub","repo":"pandito-medical-ai","path":".gitignore"}'
```

- El SHA de `list_commits` debe ser **idéntico** al SHA confirmado por
  `push-files` y al guardado en el registro de sincronización (§1.2
  paso 5). Si difiere, hay otro escritor o un commit de inicialización
  (README) encima: revisar antes de seguir, nunca forzar ni re-subir a
  ciegas. Si el snapshot omitió los 8 binarios (§1.1: 4 PNG de iconos
  + 4 webp/jpg de la foto optimizada), verificar también que la raíz
  remota no los trae y dejar constancia de la omisión acordada por
  Pandito o de la vía alterna usada para subirlos; y confirmar que el
  repo quedó **privado** antes de dar por bueno que los datos del
  negocio viven en él (§1.1 bloqueo 2).
- CI: el conector no expone una herramienta de lectura de Actions en
  su lista revisada, así que la corrida de CI de ese commit se confirma
  en la pestaña Actions de GitHub (Pandito/coordinador en la web) o se
  reporta como "CI sin verificar", no se inventa el verde.
- Al reportar el trabajo, citar el SHA corto verificado, la visibilidad
  privada y el estado de CI, no solo "ya lo subí".

## 7. Flujo normal de cambios

1. Cambiar código/docs en local; `npm test` y `npm run build` en verde.
   La puerta de smoke (`npm run smoke`) está **pendiente**: el 14/14 del
   2026-12-07 es **histórico** y la puerta vigente es la de **15 pasos**
   (`SMOKE OK: 15/15 pasos ok`, exit 0), que debe correrse sobre el
   árbol final antes del primer push/despliegue; sin esa corrida fresca
   no se da por aprobada.
2. Revisar `git status` con el chequeo de §3, **recontar el manifiesto
   sobre el árbol congelado antes de push** (sin cifra vigente; solo
   estables los 8 binarios) y regenerarlo (§1.2 paso 3, sin registros de
   sincronización).
3. Antes de subir a un repo **con commits**: verificar que la rama
   existe y su cabeza sigue siendo el SHA registrado, y comparar cada
   ruta seleccionada contra su base de sincronización (registro junto a
   la carpeta) con `get_file_contents`; divergencia o base desconocida
   = parar y reconciliar u obtener intención explícita de sobrescribir.
   El snapshot no borra archivos remotos: un archivo eliminado en local
   queda en GitHub hasta que se borre por otra vía acordada.
4. `push-files` a `main` con mensaje claro (qué y por qué), registrar
   el SHA confirmado en el registro de sincronización y verificar
   commit remoto y CI (§6).
5. Despliegue a Cloudflare solo si el cambio lo requiere y con
   autorización: runbook de `DEPLOY.md` §10 (migraciones compatibles
   primero, deploy después, `/api/health` al final). CI verde ≠ desplegado.
