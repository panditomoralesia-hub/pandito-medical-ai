# REVIEW-HYGIENE — qué se subiría a GitHub y qué hay que redactar antes

**Sincronización de cierre 2026-12-07 (actualización final de este frente):** manda
sobre cualquier foto o cifra anterior de este documento. Los hallazgos
históricos de abajo no se reescriben; toda cifra vieja (manifiesto, suite,
smoke u otra) queda como **histórica, no vigente**.

- **Automations 4 vías:** las 4 vías de aviso respetan `automations`
  **pre-batch** (antes de encolar el lote) y con **despacho inmediato** de
  lo vencido, sin depender solo del cron.
- **Guardrails de emergencia en el webhook:** la emergencia se atiende en
  el webhook antes de la IA (sin diagnósticos; derivar a urgencias/911).
- **Messenger con redacción:** minimización/redacción de datos sensibles
  en el flujo de Messenger antes de salir a la IA; automatización solo por
  Messenger.
- **Manage cerrado:** el frente `/manage` quedó cerrado en código (token
  solo como hash, sin PII ni token en logs); cerrado en código no es URL
  pública.
- **SW v6:** service worker en versión **v6** en código, pendiente de la
  puerta final sobre el árbol congelado.
- **Manifiesto sin cifra vigente:** ninguna cifra previa del manifiesto es
  la final; a recontar sobre el árbol congelado antes de cualquier push,
  resolviendo los **8 binarios** sin omitirlos en silencio.
- **Smoke:** **14/14 histórico**; **15/15 puerta pendiente** sobre el
  árbol congelado (el histórico no la sustituye).
- **Sin repo, sin despliegue y sin URL** verificados.
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

Auditoría de cierre, 2026-12-07 ~15:55 CST (`America/Mexico_City`).
Alcance de este agente de cierre: solo se editaron
`docs/GITHUB-CLOUDFLARE.md`, `docs/REVIEW-HYGIENE.md` y
`docs/REVIEW-FINAL-CHECKS.md`; el resto fue solo lectura/grep fuera de
`node_modules/` y `dist/`. **Sin repo, sin despliegue y sin URL viva**:
no hay `.git` local, no se creó ni se subió nada a GitHub y no se
desplegó nada. Este documento no reproduce datos descartados de otra
página ni contraseñas demo: los señala por tipo/archivo, para no crear
otra copia que viaje en el historial.

## Veredicto de cierre

**Higiene limpia, con dos decisiones previas al primer push** (no son
fugas, son puerta de publicación):

1. **Binarios (8): decisión de Pandito pendiente.** Son 4 PNG de
   iconos + 4 de la foto optimizada; ninguno entra en el snapshot
   UTF-8 del conector; hay que decidir si se omiten/regeneran o se
   suben por otra vía, **nunca omitirlos en silencio** (ver §2). La
   foto original y el flyer **nunca van a GitHub**.
2. **Datos de negocio en repo privado:** nombre de la doctora, dirección,
   correo del consultorio y la foto optimizada están embebidos en
   código/docs/activos como contenido del producto; falta confirmar que
   pueden vivir en el repo **privado** o redactarlos/servirlos fuera
   antes del primer push. El repo debe ser privado siempre.

Lo demás quedó verificado en este cierre: datos de la otra página en
cero funcional, cero secretos reales, foto original y flyer fuera del
árbol (nunca a GitHub), **DeepSeek con saldo pero sin clave cargada**,
**Resend sin clave y sin dominio verificado**, automatización
**solo por Messenger**, **smoke 15/15 pendiente** (el 14/14 es
histórico), **sin repo, sin despliegue y sin URL**, demo `noindex`
en código y logs/auditoría sin PII (§3–§7). Manifiesto histórico no final
(árbol en movimiento):
**138 (conteo histórico no final) = 130 (histórico no final) UTF-8 + 8 binarios, a recontar sobre el árbol congelado
antes de push** (§1); nunca afirmar vigente si la carpeta cambió.

## 1. Manifiesto: conteo histórico no final (referencia): 138 (conteo histórico no final) = 130 (histórico no final) UTF-8 + 8 binarios

Conteo local fuera de `node_modules/` y `dist/`, cifra de referencia
con el árbol en movimiento, **a recontar sobre el árbol congelado
antes de push** (nunca afirmar vigente ni reutilizar esta cifra si la
carpeta cambió): **138 (conteo histórico no final) archivos = 130 (histórico no final) de texto UTF-8 + 8 binarios**
(~3.86 MiB en total: ~3.52 MiB UTF-8 + ~0.34 MiB binarios). Desglose:
`docs/` 32, `worker/` 27, `src/` 23, `tests/` 24, `public/` 15,
raíz 11, `migrations/` 3, `scripts/` 2 y `.github/` 1.

| Carpeta | Archivos | Bytes aprox. en el conteo histórico no final* |
|---|---:|---:|
| `docs/` | 32 | ~925 KiB |
| `tests/` | 24 | ~896 KiB |
| `worker/` | 27 | ~740 KiB |
| `src/` | 23 | ~547 KiB |
| `public/` (7 texto + 8 binarios) | 15 | ~385 KiB |
| raíz (README, CONTRACT, package.json/lock, tsconfig, vite, wrangler, index.html, .gitignore) | 11 | ~231 KiB |
| `migrations/` (0001, 0002, seed-demo) | 3 | ~151 KiB |
| `scripts/` | 2 | ~73 KiB |
| `.github/` (`.github/workflows/ci.yml`) | 1 | ~2 KiB |

\* Los bytes se mueven al editar estos mismos docs: son aproximados
del conteo histórico no final y se re-verifican sobre el árbol congelado antes de
push, junto con el conteo 138 (conteo histórico no final) = 130 + 8.

## 2. Los 8 binarios: decisión de Pandito pendiente, nunca omitir en silencio

| Binario | Bytes |
|---|---:|
| `public/icons/apple-touch-icon.png` (180×180) | 5 714 |
| `public/icons/icon-192.png` | 12 195 |
| `public/icons/icon-512.png` | 41 549 |
| `public/icons/icon-maskable-512.png` | 25 075 |
| `public/images/dra-blanca-carranza-720x880.webp` | 35 490 |
| `public/images/dra-blanca-carranza-720x880.jpg` | 76 206 |
| `public/images/dra-blanca-carranza-900x1100.webp` | 49 120 |
| `public/images/dra-blanca-carranza-900x1100.jpg` | 111 228 |

Son los 4 PNG de iconos PWA y las 4 variantes optimizadas de la foto
(2 WebP + 2 JPG, 720×880 y 900×1100). **Decisión de Pandito
pendiente**: omitirlos, regenerarlos o subirlos por otra vía exige su
acuerdo explícito, nunca omitirlos en silencio. Si la foto se omite del repo, la
pública cae a iniciales hasta servirla por otra ruta (p. ej. R2 futuro,
hoy sin servido de objetos). Los SVG de icono/favicon son texto y van
en los 130 (histórico no final) UTF-8 (conteo a recontar sobre el árbol congelado antes de push).

**Foto original y flyer fuera:** no hay ningún archivo con «flyer» en el
nombre ni la foto original en el árbol; solo menciones de texto a la
palabra «flyer» en código/docs/seed. Las 4 variantes optimizadas no
traen marcadores EXIF/GPS (verificado sobre los bytes en este cierre).
El `.gitignore` ya bloquea `*[Ff][Ll][Yy][Ee][Rr]*`, `*original*.jpg/
jpeg/png/webp` y `*.heic`; la foto original y el flyer **nunca van
a GitHub** ni al despliegue.

## 3. Qué NO se subiría (verificado)

| Excluido | Estado | Cómo queda fuera |
|---|---|---|
| `node_modules/`, `dist/` | Existen en disco (build/dependencias) | `node_modules/`, `dist/` en `.gitignore` |
| `.wrangler/`, `.mf/`, `.cloudflare/` | `.wrangler/` existe como estado local (no es despliegue); `.mf/`/`.cloudflare/` no están hoy | Patrones en `.gitignore` |
| `*.tsbuildinfo` | Artefactos de compilación TS | `*.tsbuildinfo` |
| Flyer / foto original / HEIC | **No están en el árbol** | Patrones §2 |
| `.env*`, `.dev.vars*`, llaves | **Sin archivos reales hoy**: solo existe la plantilla `.dev.vars.example` (cero patrones de secreto real en escaneo por patrones, sin imprimir valores); cero `.pem/.key/.p12/.pfx`, cero `credentials*.json`/`service-account*.json` | Patrones en `.gitignore`; plantillas `*.example`/`*.sample` sí pueden versionarse |
| Exportaciones/respaldos D1, CSV/Excel de pacientes | Ninguno hoy | `*.sqlite*`, `*.db*`, `*dump*.sql`, `backups/`, `exports/`, `*.csv`, `*.xlsx` (nuevo), etc.; `migrations/*.sql` **no** queda bloqueado |
| Logs, cobertura, editor/SO | — | `*.log`, `coverage/`, `playwright-report/`, `.DS_Store`, `.idea/`, `.vscode/*` (salvo `extensions.json`) |

Ningún `.gitignore` protege contra `git add -f` ni contra un secreto
pegado dentro de código/docs: por eso el escaneo de §4 y la lectura de
`git status --short` antes del primer commit siguen siendo obligatorios.

## 4. Secretos: cero reales; DeepSeek con saldo sin clave, Resend sin clave/dominio

Escaneo por patrones sobre los archivos de texto del manifiesto (130 UTF-8 en el conteo histórico no final, a recontar sobre el árbol congelado antes de push; sin imprimir
valores): **cero** llaves privadas PEM, cero `sk-…`, cero tokens Meta
tipo `EAA…`, GitHub, AWS, Slack ni Google API, cero JWT y cero
`Bearer …` literal. Los únicos literales con nombre de secreto son
fixtures falsos de prueba en `tests/` (incl. 2 `re_…` secuenciales en
`tests/qa-resend.test.ts`) y listas de nombres de variables;
`tests/qa-secrets.test.ts` vigila esto en CI.

`wrangler.jsonc` no declara secretos en `vars`: solo `APP_ENV=demo`,
`DEMO_MODE=true`, `TIMEZONE`, el `META_PAGE_ID` correcto
`1121622451045438` (identificador de página, no credencial) y
`database_id` todavía en placeholder `REPLACE_AFTER_CREATE` — coherente
con que no hay D1 remota creada ni despliegue.

**DeepSeek con saldo, sin clave; Resend sin clave y sin dominio.**
Ambas cuentas ya se abrieron a nombre de Pandito (dueño del SaaS):
DeepSeek ya tiene saldo, pero **sin `DEEPSEEK_API_KEY` cargada** en
el Worker/repo, así que la integración no está activa; Resend sigue
**sin `RESEND_API_KEY` cargada y sin dominio verificado**:
adaptadores en modo prueba, IA apagada y cero envíos de correo. Las
claves se cargan solo por el flujo seguro de secretos, nunca por
chat ni en el repo.

## 5. Datos de la otra página: cero funcional (ya redactados)

La redacción que la revisión de las 14:56 pedía **ya está hecha**; el
detalle y el método están en `docs/REVIEW-REDACTION.md`. Resumen del
cierre: en superficies funcionales (`src/`, `worker/`, `migrations/`,
`public/`, `index.html`, `wrangler.jsonc`; 70 archivos, 62 de texto +
8 binarios) hay **cero** datos de la página descartada —ni username, ni
correo, ni otro page_id, ni enlaces a otra página— y el único page_id
es el correcto. El username descartado no aparece literal en ningún
archivo del árbol (solo fragmentado como denylist en tests) y la parte
local del correo descartado solo aparece como denylist en 3 archivos
de `tests/`, nunca en superficies vivas. En docs quedan solo marcadores
sin valor tipo `[username de otra página, descartado]`.

Distinto es el dato del consultorio correcto (nombre, doctora,
dirección, servicio/precio, page_id correcto, correo y teléfono
autorizados): es dato de negocio aportado por Pandito y está repartido
por README, seed, `src/` y docs a propósito. No es secreto, pero es la
razón de que el repo sea privado y de la decisión 2 del veredicto.

## 6. Demo `noindex`, sin repo/deploy/URL

- `index.html:14` trae `<meta name="robots" content="noindex,nofollow" />`
  verificado en código, con comentario de retirarlo solo en producción
  validada; `public/offline.html:8` trae `noindex`. No hay cabecera
  `X-Robots-Tag` en el Worker: el `noindex` de la demo es el del index,
  y tras un despliegue habría que verificarlo también en la respuesta
  pública antes de compartir cualquier enlace.
- **Sin repo:** no hay `.git` local ni repo de GitHub creado/subido, ni
  commit remoto que verificar. **Sin despliegue:** ningún Worker
  publicado; `database_id` sigue en placeholder. **Sin URL viva:** la
  URL futura esperada que mencionan los docs de despliegue hoy no
  existe y no debe compartirse como enlace funcionando.
- **Smoke 15/15 pendiente:** el 14/14 es histórico; falta
  `SMOKE OK: 15/15 pasos ok` sobre el árbol congelado antes de
  crear/subir el repo o desplegar.
- **Solo Messenger:** la automatización de mensajería es solo
  Messenger (más correo Resend cuando se active, hoy sin clave ni
  dominio); sin automatización por WhatsApp.

## 7. Logs y auditoría sin PII en el cierre

- `console.*` en `worker/` (50 llamadas): mensajes estáticos de
  adaptadores de prueba («NO enviado», «NO se llamó a la API»), conteos
  agregados del cron (`worker/integrations/cron.ts:75`, solo el resumen
  numérico) y errores solo por nombre/clase saneada
  (`safeErrorName`/`errorName`), nunca el error completo, cuerpo,
  correo, teléfono, nombre de paciente ni token. Las únicas líneas
  `console.*` que contienen palabras como «token» nombran la variable
  que falta, sin valor.
- Auditoría: `audit()` en `worker/lib/db.ts` sanea antes de persistir —
  acción/entidad/ids validados por patrón (un correo/teléfono como
  «id» no se guarda), metadata con denylist recursiva de claves
  sensibles (password/secret/token/email/phone/nombre/dirección/
  cuerpo, con única excepción `email_hash`) e IP solo hasheada
  (`ip_hash`). La auditoría de citas (`auditStatement` en
  `worker/booking/appointments.ts`) guarda solo código de cita, fechas
  e ids internos, sin datos de la paciente.

## 8. Credenciales demo: aceptables solo como demo privada

Hay tres cuentas demo con contraseña documentada en texto plano (no se
repiten aquí): admin de clínica y superadmin en `README.md:141-142`,
`docs/DATABASE.md:459-461` y `migrations/seed-demo.sql:43-45`, y una
tercera cuenta doctor en la seed y `docs/DATABASE.md` (el README no la
lista, inconsistencia menor a unificar). En la seed las contraseñas van
hasheadas PBKDF2 (nunca en claro en la DB) y los correos son de dominio
demo ficticio. También aparecen en tests, `scripts/smoke-local.mjs` y
como ayuda de acceso en la pantalla de login
(`src/admin/AdminApp.tsx:402-404`, solo en modo demo).

Condiciones para que esto sea seguro:

- Repo **privado** y despliegue solo en modo demo con datos ficticios.
  Si el repo se hiciera público o la demo sembrada quedara accesible en
  internet, cualquiera podría entrar como admin/superadmin demo.
- Antes de cargar el tenant real o datos reales: no correr
  `seed-demo.sql` en producción, o desactivar/borrar los tres usuarios
  demo y rotar cualquier contraseña que se haya usado; quitar la ayuda
  de login demo fuera de `DEMO_MODE`.
- Nunca reutilizar esas contraseñas en cuentas reales (correo, Meta,
  Cloudflare, etc.).

## 9. Checklist del coordinador antes del primer commit/push

1. Decidir con Pandito los **8 binarios** (§2) y los datos de negocio en
   repo privado (veredicto, decisión 2); no omitir binarios en silencio.
2. **Recontar el manifiesto sobre el árbol congelado antes de push**
   (conteo histórico no final al cierre, árbol en movimiento, **138 (conteo histórico no final) = 130 (histórico no final) UTF-8 + 8 binarios**: `tests/` 24, `docs/` 32,
   `worker/` 27, `src/` 23, `public/` 15, raíz 11, `migrations/` 3,
   `scripts/` 2, `.github/` 1) y
   repetir el barrido de `docs/REVIEW-REDACTION.md`: cero datos
   descartados funcionales, único page_id `1121622451045438`, sin
   secretos, foto original/flyer fuera.
3. Crear el repo en GitHub como **privado** y sin README/.gitignore de
   plantilla; copiar la URL del remoto de GitHub, no adivinarla.
4. `git init -b main`, luego `git status --short` y leer la lista
   completa: no deben aparecer `node_modules/`, `dist/`, `.wrangler/`,
   `*.tsbuildinfo`, flyer, foto original, `.env`/`.dev.vars` ni
   dumps/CSV. Verificar con `git check-ignore dist .wrangler .dev.vars`.
5. Agregar archivos revisados (evitar `git add .` a ciegas la primera
   vez), `git diff --cached --stat` y búsqueda de patrones sensibles en
   lo agregado sin imprimir valores reales.
6. Push y verificar el commit remoto; confirmar en GitHub que el repo
   quedó privado y que no se subió ningún archivo excluido. Hasta
   entonces: **sin repo, sin despliegue y sin URL** que afirmar.
