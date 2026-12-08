# DEPLOY-API — PANDITO MEDICAL AI sin wrangler autenticado (vía conector Cloudflare)

Ruta alterna a `docs/DEPLOY.md` para cuando **wrangler CLI no tiene sesión**
(verificado por el coordinador el 2026-12-07) pero sí existe el conector
`/opt/hatch/bin/cloudflare` conectado a la cuenta (la misma donde viven la D1
`pandito-mx` y el bucket R2 `pandito-mx-product-images`).

Este documento **no despliega nada**: es el paso a paso exacto para que el
coordinador lo ejecute con `cloudflare execute`. Endpoints y payloads salen
del OpenAPI de Cloudflare (`cloudflare search`, 2026-12-07), de la
documentación oficial y del código fuente del wrangler local
(`node_modules/wrangler`, v4) para replicar su comportamiento (hash de
assets, tabla `d1_migrations`, `keep_bindings`).

> Reglas que siguen vigentes: demo con datos ficticios, sin pacientes
> reales, **sin automatización WhatsApp** (la automatización de mensajería
> es **solo Messenger**; el teléfono público autorizado **956 509 1964**
> puede publicarse únicamente como contacto directo `tel:`/`wa.me`, sin
> webhook, Cloud API ni respuestas automáticas por WhatsApp), **sin gasto**
> (solo capa gratis: nada de Workers Paid, dominio definitivo, método de
> pago ni checkout sin autorización expresa de Pandito; tampoco se
> crean D1, R2 ni Worker por iniciativa propia aunque entren en la capa
> gratis: crearlos exige esa misma autorización expresa, y este
> documento no la sustituye) y **sin secretos**
> en repo, chat, logs ni argumentos (los JWT de assets y `SESSION_SECRET`
> son secretos: ver §6.4 y §10). **Resend está sin clave y sin dominio
> verificado** y **`reply_to` no usado** (el correo de contacto no es
> remitente ni `reply_to`): no cargar `RESEND_API_KEY` ni enviar correo
> real en este despliegue. **DeepSeek: cuenta abierta a nombre de
> Pandito y con saldo, pero sin clave cargada** (`DEEPSEEK_API_KEY`
> ausente): IA apagada, el saldo no activa nada. La demo ya trae
> **`noindex,nofollow` verificado en código** (`index.html`); solo se
> confirma que el rebuild lo conserve en `dist/index.html`. **Aún no hay URL viva, repo de GitHub ni despliegue** de este proyecto
> (cuenta `panditomoralesia-hub`, búsqueda `pandito-medical-ai` = 0; un 404
> también saldría si existiera sin seleccionarse en la GitHub App; carpeta
> local sin repo git; en el inventario solo-lectura citado no existen recursos medical-ai y se vieron `pandito-mx`,
> `pandito-mx-test`, el bucket `pandito-mx-product-images`, el Worker
> `pandito-mx` y el subdominio `workers.dev` `pandito-mx`):
> no compartir enlace alguno como si existiera, y `wrangler.jsonc`
> sigue con `"database_id": "REPLACE_AFTER_CREATE"` (placeholder hasta
> crear la D1 autorizada y verificar su UUID real; nunca inventarlo).
> La plataforma es la fuente de verdad (*primary*) y Google Calendar es
> espejo opcional **no conectado** (en v1, cuando se conecte, solo
> usaría el calendario `primary` de la cuenta conectada): la
> disponibilidad de la demo es ejemplo, no real. Manifiesto local para
> GitHub **sin cifra vigente** (conteos intermedios ya viejos; estables
> solo los **8 binarios**: 4 PNG de iconos + 4 variantes optimizadas de la
> foto), **a recontar/regenerar sobre el árbol congelado antes de push**; la
> **decisión de Pandito sobre los 8 binarios sigue pendiente** y nunca
> se omiten en silencio (foto original y flyer nunca a GitHub). Si R2 devuelve
> **10042 NotEntitled (403)**, detenerse (ver `DEPLOY.md` §0).
> Orden canónico: **build/tests/smoke frescos y rebuild de `dist/` →
> prueba de assets (antes de crear recursos) → D1 → R2 → assets reales →
> Worker sin `APP_BASE_URL` → cron/subdomain → verificar la URL real →
> segundo PUT completo con `APP_BASE_URL` → `SESSION_SECRET` →
> verificación** (§11), con la demo **fail-closed** como puerta de salida
> (§11.1). Conocer el subdominio de la cuenta solo da la URL esperada:
> `APP_BASE_URL` no se fija hasta que workers.dev esté habilitado y esa
> URL real responda.

---

## Puerta previa — evidencia registrada (2026-12-07)

Evidencia disponible al cierre de esta revisión. **No afirma despliegue**:
ningún recurso de PANDITO MEDICAL AI se da por creado, publicado ni
verificado en vivo con base en esta sección, y tampoco se afirma una
**suite completa final** en verde.

| Control | Evidencia | Alcance / límite |
|---|---|---|
| Smoke local | **14/14 histórico** (2026-12-07, exit `0`, script anterior al endurecimiento: 3 de preparación + 11 comprobaciones de API). **Puerta vigente: 15 pasos** (3 de preparación + 12 de API), **pendiente/congelada**: falta la corrida completa sobre el árbol congelado con `SMOKE OK: 15/15 pasos ok` y exit `0` registrada en `docs/SMOKE.md` | El 14/14 **no** es la puerta superada ni verifica el script actual; sin el 15/15 registrado sobre el árbol congelado no se crea ningún recurso ni se siembra la D1 remota. Un `--base-url` (`12/12`, solo API) tampoco sustituye la puerta. Tampoco sustituye la verificación funcional posterior a un despliegue (§11). |
| Build | **Limpio histórico** | Build local sin errores registrados; no implica bundle desplegado ni URL viva. La **puerta final build + smoke 15/15 sobre el árbol congelado sigue pendiente** (§2, §11): se re-corre en la pasada final, sin reutilizar esta evidencia como cierre, y sin desplegar un `dist/` viejo. |
| Tests por frentes | **Frentes probados en verde** | No equivale a declarar la suite completa final: antes de desplegar debe registrarse su resultado completo o la decisión explícita del coordinador de avanzar sin esa afirmación. |
| Inventario Cloudflare | **Solo lectura**; subdominio de cuenta verificado: `pandito-mx`; **no existen** la D1 `pandito-medical-ai`, el bucket R2 `pandito-medical-ai-media` ni el Worker `pandito-medical-ai` | La consulta no creó ni modificó recursos. Ese es el estado esperado al iniciar el primer despliegue: si en el paso 3 (§3) alguno de los tres **sí** aparece, detenerse y reconciliar quién lo creó antes de crear o reutilizar nada (nunca duplicar). |
| URL / repo | **Sin URL viva, sin repo de GitHub y sin despliegue aún**; `database_id` sigue en placeholder `REPLACE_AFTER_CREATE`. Manifiesto **sin cifra vigente** (solo estables los 8 binarios: 4 PNG de iconos + 4 foto optimizada), a recontar sobre el árbol congelado antes de push, con la **decisión de binarios pendiente** | `https://pandito-medical-ai.pandito-mx.workers.dev` es **solo la URL futura esperada**: existirá únicamente si el Worker se despliega y se habilita en workers.dev (§7, §9); hasta entonces no compartirla como enlace vivo. Tampoco afirmar commit remoto: el repo aún no existe. `APP_BASE_URL` se fija solo tras habilitar workers.dev y verificar que la URL real responde, sin slash final (§7, §9, §11); antes de eso se omite. |
| Teléfono público | **956 509 1964** autorizado por Pandito (2026-12-07) | Solo como contacto directo en la página (`tel:` y enlace `wa.me`). No habilita WhatsApp Cloud API, webhook ni automatización por WhatsApp: la automatización de mensajería sigue siendo **solo Messenger**. |
| Resend | Cuenta abierta por Pandito; **sin clave cargada y sin dominio verificado**; **`reply_to` no usado** | No cargar `RESEND_API_KEY` por chat ni en este despliegue; el correo queda apagado/en adaptador de prueba (registra, no envía) hasta verificar dominio y cargar la clave por flujo seguro, con autorización. El correo de contacto `ginecologiaintegralgto@gmail.com` es solo contacto manual: no es remitente ni `reply_to` (las notificaciones no pasan `replyTo`; un `reply_to` de buzón público se rechaza fail-closed). |
| DeepSeek | **Cuenta abierta a nombre de Pandito y con saldo**, pero **sin clave cargada** (`DEEPSEEK_API_KEY` ausente) | IA apagada / adaptador de prueba, cero salidas: el saldo no activa nada. Clave solo después, por flujo seguro y con autorización; en este despliegue no se carga ningún secreto de proveedor (§10). |
| Google Calendar | Plataforma/D1 = fuente de verdad (*primary*); espejo de Google **no conectado** (sin `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, §10) | En v1, cuando se conecte, solo usaría el calendario `primary` de la cuenta conectada. Hasta conectar y verificar el espejo, la disponibilidad de la demo es **ejemplo, no real**: nunca ofrecerla como lugar libre o apartable. |
| Demo `noindex,nofollow` | **Verificado en código**: `index.html` trae `<meta name="robots" content="noindex,nofollow" />` (`public/offline.html`: `noindex`) | No es pendiente de código: en la puerta solo se confirma que el rebuild limpio lo conserva en `dist/index.html` (§2, §11) y, tras desplegar, en la respuesta pública. Retirar solo en producción validada. |
| `dist/` / SW v6 | **Rebuild obligatorio antes de desplegar** (§2); service worker actual `VERSION = 'v6'` en `public/sw.js` | No reutilizar un `dist/` viejo: recompilar desde el código actual, verificar que `dist/sw.js` trae `VERSION = 'v6'` y generar manifest/bundle de ese build. Si cambia cualquier archivo del frontend (p. ej. el teléfono de contacto), repetir el rebuild. |
| Foto de la doctora | **4 activos optimizados** en `public/images/`: `dra-blanca-carranza-900x1100.webp`, `dra-blanca-carranza-900x1100.jpg`, `dra-blanca-carranza-720x880.webp` y `dra-blanca-carranza-720x880.jpg`, sin EXIF | Van como **assets de la demo** en el manifest (§2, §6.1): Vite los copia a `dist/images/` y se sirven same-origin bajo `/images/…`. La puerta de despliegue debe verificar **las 4** en `dist/images/` antes de la prueba de assets. El **original pesado no va a GitHub** ni al despliegue: solo estas copias ligeras. R2 `MEDIA` es futuro y hoy no sirve la foto. Editable en el editor admin / `settings.site.doctorPhotoUrl` (§11); si la foto falta o falla al cargar, la pública cae a iniciales. **Tombstone:** quitar explícito (`doctorPhotoUrl` en `''`/`null`, o la clave heredada `doctor_photo_url`) = iniciales, sin caer a `doctors.photo_url` ni al activo demo, y **re-correr el seed no la resucita** (el parche solo completa la clave ausente). No afirma foto publicada: aún no hay despliegue ni URL viva. **Sin publicar y con consentimiento de uso/publicación por registrar**: sin despliegue la foto no está publicada; antes de compartir una URL que la muestre hay que registrar ese consentimiento o quitarla explícito (iniciales). |
| Assets / JWT | **Pendiente, no ejecutada**; riesgo principal vigente (§0, §6.3–§6.4) | La subida de contenido exige Bearer JWT de sesión y el conector no permite fijar headers. Hacer primero la prueba diminuta; ante 401/403, no inventar rodeos con el JWT y pasar al **Plan B** (API sin Static Assets) o **Plan C** (login OAuth de wrangler) de §12. |
| Gasto / R2 | **Sin gasto** y sin crear recursos por iniciativa propia | D1, R2 y Worker solo en capa gratis y **solo con autorización expresa de Pandito**. Si R2 devuelve **10042 NotEntitled (403)**, detenerse: nada de Workers Paid, dominio definitivo, checkout ni método de pago sin autorización expresa de Pandito (§5). |
| Demo / automations | **Cero salidas de mensajería/correo/IA/Google** | Sin secretos de proveedor cargados, DeepSeek/Messenger/Resend/Google quedan apagados o en adaptador de prueba que registra y no envía (§10, §11.1). En código, admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale). Verificarlo antes de compartir cualquier URL futura. |

Si cualquiera de estos controles deja de cumplirse —puerta smoke de
15 pasos sin su `SMOKE OK: 15/15` con exit `0` sobre el árbol congelado
(el 14/14 histórico o un `--base-url` `12/12` no la cierran) o build en
rojo, frentes con fallos, `noindex,nofollow` ausente del
`dist/index.html` del rebuild, subdominio distinto al verificado,
10042, manifiesto sin recontar sobre el árbol congelado (sin cifra
vigente) o decisión de binarios pendiente,
falta de autorización expresa para crear D1/R2/Worker aunque sean
gratis, o alguna integración con capacidad de enviar— la puerta previa
se cierra y no se despliega (ni se crea ningún recurso) hasta
corregirlo y registrar la nueva evidencia.

---

## 0. Veredicto de viabilidad (leer primero)

| Pieza | ¿Documentado por API con el conector? (no ejecutado para medical-ai) | Endpoint |
|---|---|---|
| Crear D1 + SQL/migraciones | Documentado, no probado | `POST /accounts/{id}/d1/database`, `.../d1/database/{uuid}/query` |
| Crear bucket R2 | Documentado, no probado | `POST /accounts/{id}/r2/buckets` |
| Sesión de subida de assets | Documentado, no probado | `POST .../workers/scripts/{name}/assets-upload-session` |
| Subir contenido de assets | ⚠️ **Riesgo principal** | `POST /accounts/{id}/workers/assets/upload?base64=true` |
| Subir Worker (multipart + bindings) | Documentado, no probado | `PUT .../workers/scripts/{name}` |
| Cron triggers | Documentado, no probado | `PUT .../workers/scripts/{name}/schedules` |
| workers.dev subdomain | Documentado, no probado | `POST .../workers/scripts/{name}/subdomain` |
| Secrets | Documentado, no probado | `PUT .../workers/scripts/{name}/secrets` |

**El riesgo:** la subida de contenido de assets exige
`Authorization: Bearer <JWT de la sesión de subida>` (JWT válido 1 hora),
**no** el token de la cuenta. El `cloudflare.request()` del conector solo
acepta `{method, path, query, body, contentType}` — **no permite fijar
headers**, así que no hay forma documentada de mandar ese JWT. Es posible
que la API acepte también la credencial del conector, pero el OpenAPI de ese
endpoint ni siquiera declara permisos de token (`x-api-token-group` ausente),
señal de que solo acepta el JWT.

Por eso el paso 6 incluye una **prueba barata y temprana** (un archivo
diminuto) antes de construir todo lo demás. Si falla con 401/403, no
insistir ni buscar rodeos con el JWT: ir al **Plan B** (seguir por API sin
Static Assets: SPA embebida o híbrido) o al **Plan C** (pedir a Pandito el
login OAuth de wrangler y usar `DEPLOY.md`), según §12.

Todo lo demás (D1, R2, Worker sin assets, cron, subdomain, secrets) está
documentado por API, pero **no probado para medical-ai**: cada paso se
dará por viable solo con su respuesta real y su verificación, aunque
los assets fallen.

---

## 1. Mecánica de `cloudflare execute` (limitaciones que mandan en el diseño)

```bash
/opt/hatch/bin/cloudflare execute --arguments-json '{"code":"async () => { ... }"}'
```

- Dentro del código JS hay dos globales: `cloudflare.request({method, path,
  query, body, contentType})` y `accountId` (la cuenta de la sesión). La
  respuesta es el envelope `{success, errors, messages, result}`; un fallo
  HTTP **lanza** excepción con método, ruta, status y errores de Cloudflare.
- **No hay filesystem ni headers personalizados.** Todo contenido de archivo
  (bundle del Worker, assets, SQL) viaja **embebido en el propio código JS**
  que se pasa como argumento, en base64 (+33% de tamaño).
- El JSON de argumentos viaja como argumento de línea de comandos: hay un
  límite práctico del sistema operativo (ARG_MAX, típicamente ~2 MB en
  Linux) y un límite desconocido del propio conector. **Diseñar llamadas
  pequeñas**: un bucket de assets por llamada, SQL por archivo, bundle en su
  propia llamada. Si una llamada falla por tamaño, partir más (ver §6/§12).
- Para no pelear con el quoting del shell, generar cada llamada desde un
  script local (Node/Python) que lea los archivos, construya el código JS y
  invoque el CLI con `subprocess`/equivalente pasando el JSON como un solo
  argumento. Ese script generador es herramienta del coordinador; **no**
  subirlo a GitHub con contenidos embebidos ni con secretos.
- Regla del conector: confirmar cuenta/recurso/efecto antes de cada
  escritura, revisar `isError`/warnings, y **no repetir una escritura cuyo
  resultado se desconoce** (primero listar/verificar el estado real).

Generador local sin pelear con el shell (Node, argv como array; el JSON
nunca pasa por interpolación de shell y el contenido embebido no se
imprime ni se guarda):

```js
import { execFileSync } from "node:child_process";
const code = `async () => { /* ... llamada de esta guía ... */ }`;
const out = execFileSync("/opt/hatch/bin/cloudflare",
  ["execute", "--arguments-json", JSON.stringify({ code })],
  { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
console.log(out); // solo estados/conteos: nunca JWT ni secretos (§6.4/§10)
```

Helper JS reutilizable dentro de `execute` (decodificar base64 a bytes):

```js
const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
```

`FormData` y `Blob` están disponibles (el ejemplo oficial del conector los
usa para subir un Worker multipart).

---

## 2. Build local (sin autenticación)

```bash
cd ~/workspace/projects/pandito-medical-ai
node --version            # >=22.12 (ideal 24)
npm ci
npm run typecheck && npm test
rm -rf dist               # rebuild limpio: nunca reutilizar un dist/ viejo
npm run build             # tsc -b && vite build -> dist/ (SPA), build fresco
node scripts/smoke-local.mjs  # puerta de salida: migraciones+seed+checks en local
# Bundle del Worker MINIFICADO sin subir nada (dry-run no requiere sesión;
# sin --minify el base64 se acerca al ARG_MAX, ver §7):
npx wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle
ls -la /tmp/pma-bundle    # index.js = bundle ES module listo para la API
du -sb dist /tmp/pma-bundle/index.js
node scripts/deploy-api.mjs   # dry-run local: valida dist/bundle/bindings/
                              # migraciones y lista pasos, sin red
```

Notas:

- **Rebuild de `dist/` obligatorio en cada despliegue** y tras cualquier
  cambio del frontend (incluido publicar el teléfono de contacto
  956 509 1964 como `tel:`/`wa.me`): borrar el `dist/` anterior, correr
  `npm run build` y generar manifest (§6.1) y bundle solo de ese build
  fresco. Verificar que `dist/sw.js` trae `VERSION = 'v6'` (igual que
  `public/sw.js`), que `dist/index.html` y los assets con hash son de
  esta corrida antes de la prueba de assets (§6.3); un `dist/` heredado
  puede desplegar una SPA vieja sin que la API lo note.
- **Foto de la doctora en el build (puerta obligatoria):** verificar que
  el rebuild copió los **4 activos optimizados** de `public/images/` a
  `dist/images/`: `dra-blanca-carranza-900x1100.webp`,
  `dra-blanca-carranza-900x1100.jpg`, `dra-blanca-carranza-720x880.webp`
  y `dra-blanca-carranza-720x880.jpg` (ligeros, sin EXIF), y que entran
  al manifest de §6.1 como assets de la demo. Son los únicos archivos de
  la foto que viajan: el **original pesado no se sube a GitHub** ni se
  embebe en llamadas `execute`, y no se sube a R2 en este despliegue
  (`MEDIA` aún no tiene servido). Si falta cualquiera de las 4 en
  `dist/images/`, detenerse y corregir el build antes de la prueba de
  assets, no después. `node scripts/deploy-api.mjs` (dry-run) marca
  `[falta]` si alguna variante no está en `dist/images/`.
- El bundle de `--dry-run` ya trae Hono/zod/etc. empaquetados: es el único
  módulo que se sube (`main_module: "worker.js"`). No subir source maps
  (`.js.map`) en esta ruta: pesan y no hacen falta para la demo.
- Si el dry-run se queja del placeholder `database_id: "REPLACE_AFTER_CREATE"`
  o de que falta `dist/`, resolver en ese orden: primero `npm run build`;
  el placeholder se reemplaza tras crear la D1 (paso 4). El dry-run es solo
  para obtener el bundle; el deploy real es el PUT del paso 7.
- Anotar tamaños: definen si las llamadas de `execute` caben (§1) y si el
  Plan B embebido es viable (§12).
- **Smoke: 14/14 histórico, puerta de 15/15 pendiente.** La corrida del
  2026-12-07 (`SMOKE OK: 14/14`, exit `0`) fue con el script anterior al
  endurecimiento; la puerta vigente es el script de 15 pasos (3 de
  preparación + 12 de API) sobre el **árbol congelado**, aún pendiente
  de registrar en `docs/SMOKE.md`. Sin ese `SMOKE OK: 15/15 pasos ok`
  con exit `0` no se crea ningún recurso ni se siembra la D1 remota, y
  un `--base-url` (`12/12`) no lo sustituye. Si el smoke completo
  falla (en particular migraciones + seed), **no** sembrar un seed
  parcial en la D1 remota a sabiendas: corregir en local primero
  (misma puerta que `DEPLOY.md`).
- Confirmar en el rebuild que `dist/index.html` conserva el
  `noindex,nofollow` ya verificado en el `index.html` de código.

---

## 3. Verificar cuenta y estado previo (solo lectura)

```js
async () => {
  const [sub, d1, r2, scripts] = await Promise.all([
    cloudflare.request({ method: "GET", path: `/accounts/${accountId}/workers/subdomain` }),
    cloudflare.request({ method: "GET", path: `/accounts/${accountId}/d1/database`,
                         query: { name: "pandito-medical-ai" } }),
    cloudflare.request({ method: "GET", path: `/accounts/${accountId}/r2/buckets` }),
    cloudflare.request({ method: "GET", path: `/accounts/${accountId}/workers/scripts` }),
  ]);
  return {
    subdomain: sub.result?.subdomain,                 // p.ej. "pandito-mx"
    d1Existente: d1.result?.map((d) => ({ name: d.name, uuid: d.uuid })),
    buckets: r2.result?.buckets?.map((b) => b.name),  // debe verse pandito-mx-product-images
    workerExiste: scripts.result?.some((s) => s.id === "pandito-medical-ai"),
  };
}
```

- Si `pandito-mx-product-images` **no** aparece: cuenta equivocada.
  Detenerse; desplegar en otra cuenta sería un error silencioso.
- `subdomain` es el subdominio de la cuenta: la URL final será
  `https://pandito-medical-ai.<subdomain>.workers.dev`. No adivinarlo.
- **Estado esperado en el primer despliegue: no existe ninguno de los
  tres** (D1, bucket R2 ni Worker `pandito-medical-ai`; ver puerta
  previa). Si alguno aparece, **detenerse y reconciliar** (¿quién lo
  creó, con qué datos?) antes de reutilizarlo: reutilizar a ciegas una
  D1 con datos desconocidos o un Worker ajeno es peor que parar. Solo
  tras esa reconciliación se ajustan los pasos siguientes a "ya existe"
  (nunca duplicar).

---

## 4. D1: crear, migrar y sembrar

### 4.1 Crear (solo si el paso 3 dice que no existe)

`POST /accounts/{account_id}/d1/database` — permiso: *D1 Write*.
Body: `{name}` obligatorio; opcionales `primary_location_hint`
(`wnam|enam|weur|eeur|apac|oc`), `jurisdiction`, `read_replication.mode`.
Para México, `wnam` (o omitirlo: Cloudflare elige cerca del creador).

```js
async () => {
  const r = await cloudflare.request({
    method: "POST",
    path: `/accounts/${accountId}/d1/database`,
    body: { name: "pandito-medical-ai", primary_location_hint: "wnam" },
  });
  return { name: r.result.name, uuid: r.result.uuid };
}
```

Verificar de inmediato re-listando (solo lectura):
`GET /accounts/{id}/d1/database?name=pandito-medical-ai` debe devolver
exactamente una base con ese nombre y el mismo `uuid` recién creado; si
devuelve otra cosa (o más de una), detenerse y reconciliar antes de
migrar. Guardar el `uuid`: va en el binding del paso 7 **y** en `wrangler.jsonc`
(reemplazar `REPLACE_AFTER_CREATE`; no es secreto). **Aún no hay repo de
GitHub**: anotarlo en el archivo local y, cuando el repo exista, commitear
y verificar el commit remoto como manda `DEPLOY.md` §4; hasta entonces no
afirmar subida alguna.

### 4.2 Ejecutar SQL

`POST /accounts/{account_id}/d1/database/{database_id}/query` — permisos:
*D1 Read/Write*. Body, una de dos formas:

```jsonc
{ "sql": "SELECT ...; INSERT ...;", "params": ["solo", "strings"] }
{ "batch": [ { "sql": "...", "params": [...] }, { "sql": "..." } ] }
```

- `sql` admite **varias sentencias separadas por `;`**, ejecutadas como
  batch (así lo declara el OpenAPI). `params` solo acepta strings.
- Respuesta: `result` es un array, un elemento por sentencia:
  `{results: [...], success: true, meta: {changes, rows_read, ...}}`.
- Alternativa para archivos enormes: `POST .../d1/database/{uuid}/import`
  (flujo init → subida firmada → ingest → poll, el que usa
  `wrangler d1 execute --file`). No afirmar que haga falta o no sin medir: medir la migración mayor
  (`0001_init.sql`) sobre el árbol congelado, sin reutilizar tamaños
  intermedios, y usar `/query` solo si la llamada completa cabe con
  margen; si no, usar `/import` o partir de forma segura antes de sembrar.

### 4.3 Migraciones replicando a wrangler (importante para el futuro)

Para que un futuro `wrangler d1 migrations apply` no re-ejecute nada, hay
que replicar exactamente lo que hace wrangler (verificado en su código):

1. Crear la tabla de control:
   ```sql
   CREATE TABLE IF NOT EXISTS "d1_migrations"(
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT UNIQUE,
     applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
   );
   ```
2. Por cada archivo, en orden, mandar **en una sola llamada `/query`** el
   contenido del archivo + el registro:
   ```sql
   <contenido íntegro de 0001_init.sql>
   INSERT INTO "d1_migrations" (name) values ('0001_init.sql');
   ```
3. Antes de aplicar, consultar lo ya aplicado y saltar lo registrado:
   `SELECT name FROM "d1_migrations" ORDER BY id;`
   (si la tabla no existe aún, el paso 1 la crea).

⚠️ **Decisión sobre `seed-demo.sql`:** está dentro de `migrations/`, y
wrangler trata **todo** `*.sql` de esa carpeta como migración (los
numerados primero, `seed-demo.sql` al final) registrándolo en
`d1_migrations`. `DEPLOY.md` §6 lo describe como seed aparte. Para que la
base quede consistente con ambos futuros (API o wrangler), aplicar por API
en este orden, registrando los tres: `0001_init.sql` → `0002_fixes.sql` →
`seed-demo.sql`. El seed es idempotente (`INSERT OR IGNORE`), así que si
algún día se re-corre no rompe; y registrado en `d1_migrations`, wrangler
no lo repetirá. Documentar la decisión en el commit cuando exista el
repo (aún no hay repo de GitHub).

Ejemplo de llamada por archivo (el SQL viaja embebido; generarlo con el
script local del §1, no pegarlo a mano):

```js
async () => {
  const sql = new TextDecoder().decode(b64ToBytes("<BASE64_DEL_ARCHIVO_SQL>"))
    + `\nINSERT INTO "d1_migrations" (name) values ('0001_init.sql');`;
  const r = await cloudflare.request({
    method: "POST",
    path: `/accounts/${accountId}/d1/database/<UUID>/query`,
    body: { sql },
  });
  return r.result.map((s) => ({ success: s.success, changes: s.meta?.changes }));
}
```

Riesgos de este paso:

- Los tres archivos traen `PRAGMA foreign_keys = ON;`. Si `/query` lo
  rechaza (D1 restringe algunos PRAGMA), quitar **solo esa línea** al
  enviar (las FK de D1 están activas por defecto) y anotarlo; no editar los
  archivos del repo por esto sin decisión del coordinador.
- `0002_fixes.sql` **no es idempotente** (ALTER TABLE ADD COLUMN): si la
  llamada falla a la mitad o el resultado se desconoce, **no reintentar a
  ciegas**: verificar primero `d1_migrations` y el esquema real
  (`PRAGMA table_info(payments);`) y decidir.
- Sin `BEGIN/COMMIT` en los archivos (verificado): el batch de `/query` es
  la unidad atómica disponible.

### 4.4 Verificación

```sql
SELECT id, slug, name, is_demo FROM tenants;
SELECT email, role FROM users ORDER BY email;
SELECT COUNT(*) AS services FROM services WHERE tenant_id='tenant-demo';
SELECT name, applied_at FROM "d1_migrations" ORDER BY id;
```

Esperado (igual que `DEPLOY.md` §6): tenant `tenant-demo`/`demo` con
`is_demo=1`, los tres usuarios demo y servicios > 0.

---

## 5. R2: crear el bucket

`POST /accounts/{account_id}/r2/buckets` — permiso: *Workers R2 Storage
Write*. Body: `{name}` obligatorio (3–64 chars, minúsculas/guiones);
opcionales `locationHint` (`wnam` para México), `storageClass`
(`Standard` por defecto). Jurisdicción por header `cf-r2-jurisdiction`
(no se puede mandar con el conector; no hace falta: default).

```js
async () => {
  const r = await cloudflare.request({
    method: "POST",
    path: `/accounts/${accountId}/r2/buckets`,
    body: { name: "pandito-medical-ai-media", locationHint: "wnam" },
  });
  return r.result; // { name, location, storage_class, ... }
}
```

- Solo crear si el paso 3 no lo listó. Verificar después con
  `GET /accounts/{id}/r2/buckets` (o `GET .../r2/buckets/{bucket_name}`).
- Si devuelve **10042 NotEntitled**: detenerse, no activar suscripción ni
  método de pago sin autorización de Pandito. (Que exista el bucket de PANDITO MX no garantiza entitlement para
  crear otro: si aparece 10042, manda la parada.)
- El bucket queda **privado**: no habilitar `r2.dev` ni dominio público.
  El binding `MEDIA` hoy no tiene uso funcional de objetos, pero
  `/api/health` lo exige (503 si falta `DB`, `MEDIA` o `ASSETS`), así
  que el bucket y su binding no son opcionales para la demo.
- **Foto de la doctora y R2 (futuro, no este despliegue):** en la demo la
  foto vive como asset same-origin (`public/images/` → `dist/images/`,
  §2/§6.1), no en R2. Si más adelante se implementa servido de objetos
  desde el binding `MEDIA`, subir a `pandito-medical-ai-media` una
  **copia optimizada sin EXIF** (las 4 variantes ligeras 900×1100
  webp/jpg y 720×880 webp/jpg, o su equivalente regenerado), **nunca el
  original pesado**, y apuntar `settings.site.doctorPhotoUrl` a la URL
  https resultante desde el editor, sin revertir un quitar explícito:
  el tombstone (`doctorPhotoUrl` en `''`/`null`) = iniciales y ni esa
  migración ni re-correr el seed resucitan la foto. Hasta que ese
  servido exista, no subir la foto a R2 "por si acaso" ni afirmar una
  URL de R2: el bucket privado sin ruta de servido no muestra nada.

---

## 6. Static Assets: sesión, buckets y el JWT

Flujo oficial en 3 fases: registrar manifest → subir contenido por buckets
→ adjuntar con el JWT de completado en el PUT del Worker (§7).

### 6.1 Manifest y hash (exacto como wrangler)

Manifest: mapa `ruta → {hash, size}`, rutas con `/` inicial relativas a
`dist/` (`/index.html`, `/assets/index-<hash>.js`, `/sw.js`,
`/manifest.webmanifest`, …). Incluir **todos** los archivos de `dist/`
(también los sin cambios en redeploys: Cloudflare reusa los ya subidos).
Excepción: si existieran `dist/_headers` o `dist/_redirects`, **no** van en
el manifest: su contenido va en `assets.config._headers/_redirects` del
paso 7 (así lo hace wrangler). Hoy `public/` no los trae. Sí van, como
assets de la demo, las **4 variantes optimizadas** de la foto de la
doctora (`/images/dra-blanca-carranza-900x1100.webp`,
`/images/dra-blanca-carranza-900x1100.jpg`,
`/images/dra-blanca-carranza-720x880.webp` y
`/images/dra-blanca-carranza-720x880.jpg`): son las variantes ligeras,
sin afirmar que su base64 quepa en una llamada: medir sobre el árbol congelado, sin cifra intermedia, y respetar los buckets de §6.3; MIME de
parte `image/webp` / `image/jpeg` según extensión. Puerta previa a
crear la sesión: verificar que **las 4 rutas existen y no están vacías
en `dist/images/`** (el dry-run de `scripts/deploy-api.mjs` lo marca
`[falta]` si no); una variante ausente del manifest es un 404 en la
pública y la foto cae a iniciales en ese tamaño/formato.

El hash de wrangler **no** es sha256 del contenido. Es (código fuente
`asset-hash.ts`):

```
hash = BLAKE3( base64(contenido) + extensión_sin_punto ).hex.slice(0, 32)
```

p.ej. para `/index.html`: BLAKE3(base64 del archivo + `"html"`), primeros
32 caracteres hex. Calcularlo localmente con la misma librería que usa
wrangler (`hash-wasm`), sin tocar `package.json`:

```bash
npm i --no-save --package-lock=false hash-wasm
```

```js
// script local del coordinador (Node), genera manifest.json
import { createBLAKE3 } from "hash-wasm";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname, relative } from "node:path";

const hasher = await createBLAKE3();
const manifest = {};
for (const f of readdirSync("dist", { recursive: true })) {
  const p = join("dist", f);
  if (!statSync(p).isFile()) continue;
  const b64 = readFileSync(p).toString("base64");
  const ext = extname(p).slice(1);
  manifest["/" + relative("dist", p).split("\\").join("/")] = {
    hash: hasher.init().update(b64).update(ext).digest("hex").slice(0, 32),
    size: statSync(p).size,
  };
}
console.log(JSON.stringify(manifest, null, 2));
```

Alternativa documentada por Cloudflare (Workers for Platforms): sha256 del
contenido truncado a 32 hex, usado consistentemente. Funciona como
identificador, pero **no** coincide con el de wrangler: un futuro deploy
con wrangler re-subiría todo (inofensivo) y, si el servidor valida el hash
contra el contenido con su algoritmo, podría rechazar la subida. Preferir
BLAKE3 exacto; sha256 solo si `hash-wasm` no se puede instalar.

### 6.2 Crear la sesión de subida

`POST /accounts/{account_id}/workers/scripts/{script_name}/assets-upload-session`
— permisos: *Workers Scripts Write* / *Workers Admin*. El script **no**
necesita existir todavía.

```js
async () => {
  const r = await cloudflare.request({
    method: "POST",
    path: `/accounts/${accountId}/workers/scripts/pandito-medical-ai/assets-upload-session`,
    body: { manifest: {
      "/index.html":        { hash: "<32hex>", size: 1234 },
      "/assets/index-a1b2.js": { hash: "<32hex>", size: 456789 },
      // ... todos los archivos de dist/
    }},
  });
  return r.result; // { jwt: "<JWT sesión, 1 h>", buckets: [["<hash>", ...], [...]] }
}
```

- `buckets`: grupos de hashes que faltan por subir, agrupados como
  Cloudflare quiere recibirlos (una petición por bucket). Los archivos ya
  almacenados no aparecen.
- Si `buckets` viene **vacío**, el `jwt` de la sesión **es** el JWT de
  completado: saltar al paso 7.
- El JWT caduca en **1 hora**: crear la sesión justo antes de subir, no
  guardar JWTs en archivos ni en GitHub (son credenciales temporales).

### 6.3 Subir el contenido de cada bucket — ⚠️ prueba de viabilidad primero

`POST /accounts/{account_id}/workers/assets/upload?base64=true`
(multipart/form-data). Por cada bucket: una parte por archivo, **nombre de
la parte = hash**, contenido = **base64 del archivo como texto**,
Content-Type de la parte = MIME del archivo (`text/html; charset=utf-8`,
`text/javascript; charset=utf-8`, `text/css; charset=utf-8`,
`application/json`, `image/png`, …; desconocido →
`application/octet-stream`). Wrangler añade `; charset=utf-8` a los
`text/*`.

Respuesta: `202` con `result: {}` en buckets intermedios; el bucket que
completa la subida responde `201` con `result: { jwt: "<JWT completado>" }`.
Ese JWT final es el que va en `metadata.assets.jwt` del paso 7.

**El problema (§0):** esta llamada exige
`Authorization: Bearer <JWT de sesión>` y el conector no deja fijar
headers. Prueba barata **pendiente, aún no ejecutada**, antes de
comprometer el resto y antes de crear D1, R2 o Worker:

1. Crear sesión con un manifest de **un archivo diminuto** de prueba
   (`/__probe.txt`, contenido `ok`, 2 bytes). Su hash exacto con la
   fórmula de §6.1 es `BLAKE3("b2s=" + "txt").hex.slice(0, 32)`
   (`"b2s="` es el base64 de `"ok"` y `"txt"` la extensión sin punto) y
   `size: 2`; manifest:
   `{"/__probe.txt": {"hash": "<ese hash>", "size": 2}}`. Devolver de la
   llamada solo `{ok: true, buckets: <n>}`: jamás el JWT (§6.4).
2. Intentar subir su bucket con el conector tal cual:

```js
async () => {
  const form = new FormData();
  form.append("<HASH_PROBE>",
    new Blob(["b2s="], { type: "text/plain; charset=utf-8" }), "<HASH_PROBE>");
  const r = await cloudflare.request({
    method: "POST",
    path: `/accounts/${accountId}/workers/assets/upload`,
    query: { base64: true },
    body: form, // sin contentType: fetch pone el boundary multipart
  });
  return r; // si llega aquí con success, la ruta assets ES viable
}
```

3. Si responde éxito (201/202): seguir con el manifest real, un bucket por
   llamada `execute`, embebiendo el base64 de cada archivo del bucket.
   Ojo al tamaño por llamada (§1): si un bucket trae el JS grande de la
   SPA (~cientos de KB → base64 ~+33%), puede acercarse al límite de
   argumentos; en ese caso partir el bucket en varias llamadas **no** es
   lo que pide la API (cada bucket es una petición). No asumir que el
   servidor acepte subconjuntos ni que devuelva 202 hasta completar:
   eso no está verificado. Si un bucket no cabe en una llamada,
   detenerse y decidir Plan B/C o una ruta documentada antes de
   partirlo; solo seguir si una respuesta real 201 entrega el JWT de
   completado. Ante un resultado desconocido, verificar el estado y
   crear sesión nueva sin reutilizar JWT, sin dar por subido nada.
4. Si responde **401/403**: la ruta assets por conector está bloqueada.
   No reintentar variantes con el JWT en query/body (no está documentado y
   filtraría una credencial en logs). Pasar al Plan B/C (§12). Todo lo
   demás de este documento sigue aplicando.

### 6.4 Riesgos del JWT de assets (tratarlo como secreto)

Hay **dos** JWT distintos y no son intercambiables: el de **sesión**
(autoriza subir buckets, §6.2) y el de **completado** (se adjunta en
`metadata.assets.jwt` del PUT, §7; si `buckets` viene vacío, el de sesión
ya es el de completado). Ambos caducan en **1 hora**.

- **Nunca** escribirlos en archivos, GitHub, chat, reportes ni logs, y
  nunca mandarlos en query string ni en el body: solo van donde la API los
  pide (header Bearer en la subida —que el conector no puede fijar, §0— y
  `metadata.assets.jwt` en el PUT). Al devolver resultados de `execute`,
  regresar solo estados/conteos (`{ok, buckets: n}`), jamás el JWT: el
  retorno puede quedar en historial/logs del coordinador.
- Si la subida se parte en varias llamadas `execute`, el JWT transita por
  la memoria del coordinador entre llamadas: mantenerlo solo ahí, el
  menor tiempo posible, y crear la sesión justo antes de subir (no al
  inicio del despliegue).
- **Caducidad a mitad de camino:** si expira entre buckets o antes del
  PUT, no reutilizarlo ni "renovarlo" a mano: crear una sesión nueva con
  el mismo manifest. Lo ya subido no se vuelve a pedir (`buckets` solo
  trae lo que falta; si no falta nada, la sesión nueva entrega directo un
  JWT de completado fresco para reintentar el PUT).
- La prueba `/__probe.txt` de §6.3 está diseñada para no desplegar nada
  **ni crear recursos con nombre** (ni D1, ni R2, ni Worker), pero eso
  **no está verificado hasta ejecutarla**: sin PUT no debe adjuntarse a
  ningún Worker. Tras la prueba, repetir la verificación solo-lectura
  de §3 y, si apareciera algún recurso medical-ai, detenerse y
  reconciliar antes de seguir. La sesión expira en 1 h según la
  documentación citada. Por eso va **antes** de
  crear cualquier recurso (§11 paso 3): si da 401/403 se cambia al
  Plan B/C tras repetir §3 y confirmar que no apareció recurso alguno;
  si apareciera, reconciliar antes de seguir. No incluir el probe en
  el manifest real.
- Un JWT de sesión es de **esta cuenta y este script**: no reutilizarlo
  para otro Worker ni entre despliegues; cada deploy crea su sesión.

---

## 7. Subir el Worker (PUT multipart con bindings)

`PUT /accounts/{account_id}/workers/scripts/{script_name}` — permisos:
*Workers Scripts Write* / *Workers Admin*. Multipart con dos partes:
`metadata` (JSON) y el módulo (`application/javascript+module`). Este PUT
crea la versión **y la despliega** al 100%.

Metadata exacta para este proyecto (equivalente a `wrangler.jsonc`):

```jsonc
{
  "main_module": "worker.js",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "bindings": [
    { "type": "d1",         "name": "DB",     "database_id": "<UUID_D1>" },
    { "type": "r2_bucket",  "name": "MEDIA",  "bucket_name": "pandito-medical-ai-media" },
    { "type": "assets",     "name": "ASSETS" },
    { "type": "plain_text", "name": "APP_ENV",   "text": "demo" },
    { "type": "plain_text", "name": "DEMO_MODE", "text": "true" },
    { "type": "plain_text", "name": "TIMEZONE",  "text": "America/Mexico_City" },
    { "type": "plain_text", "name": "META_PAGE_ID", "text": "1121622451045438" }
    // Sin APP_BASE_URL en el primer PUT: la URL aún no es real (ver abajo).
  ],
  "assets": {
    "jwt": "<JWT_DE_COMPLETADO_DEL_PASO_6>",
    "config": { "not_found_handling": "single-page-application" }
  },
  "keep_bindings": ["secret_text", "secret_key"],
  "observability": { "enabled": true }
}
```

Notas de equivalencia con wrangler:

- **`APP_BASE_URL` NO entra en el primer PUT.** Conocer el subdominio de
  la cuenta (paso 3, verificado: `pandito-mx`) solo da la URL **esperada**
  `https://pandito-medical-ai.pandito-mx.workers.dev`; hasta que el
  Worker exista, workers.dev esté habilitado (§9) y esa URL **responda**,
  no es una URL real y no se fija como `APP_BASE_URL` ni se comparte.
  Orden correcto: primer PUT sin `APP_BASE_URL` → cron (§8) → habilitar
  workers.dev y verificar la URL real exacta, sin slash final (§9) →
  **segundo PUT completo** (todos los bindings `DB`/`MEDIA`/`ASSETS` +
  vars demo + `keep_bindings` + sesión de assets fresca, §6.4) agregando
  `APP_BASE_URL` como `plain_text` con esa URL verificada (forma obligatoria: `APP_BASE_URL` exacta `https://<host verificado>`: sin credenciales, sin puerto, sin query, sin hash y sin slash final, fijada solo tras verificar que esa URL real responde (nunca sobre la URL futura esperada)) → recién
  entonces `SESSION_SECRET` (§10); anunciar/compartir solo después de
  la verificación funcional y la puerta fail-closed (§11 paso 10/§11.1)
  y del consentimiento de foto si se muestra. No es secreto (se commitea
  también en `wrangler.jsonc` cuando el coordinador lo agregue, ya con la
  URL real). Sin ella, los enlaces de agenda/gestión de
  Messenger/correo quedan relativos y no sirven fuera del sitio
  (`worker/integrations/types.ts`): por eso la demo no se anuncia entre
  el primer PUT y el segundo.
- **Segundo PUT, diff exacto contra el primero:** mismo multipart
  (bundle minificado regenerado si cambió `worker/`, sesión de assets
  fresca de §6 con su JWT de completado, `keep_bindings`,
  `observability`, `assets.config`) y un único binding `plain_text`
  adicional al final de `bindings`:
  `{ "type": "plain_text", "name": "APP_BASE_URL", "text": "https://<host real verificado>" }` (sin credenciales, puerto, query, hash ni slash final).
  Nada más cambia: mismos `DB` (UUID real), `MEDIA`, `ASSETS` y vars
  demo. Si el segundo PUT falla, la demo sigue sin anunciarse y se
  reintenta con sesión de assets nueva (el JWT anterior puede haber
  caducado, §6.4), no reutilizando el del primer PUT.
- **Los tres bindings `DB`/`MEDIA`/`ASSETS` son obligatorios juntos:**
  `/api/health` responde **503** si falta cualquiera
  (`bindings: {db, media, assets}` en el JSON dice cuál). Un health 503
  tras el PUT casi siempre es un binding omitido en el metadata, no un
  fallo de la D1/R2: corregir con PUT completo, no crear recursos nuevos.
- `META_PAGE_ID` replica la var de `wrangler.jsonc` (ID público de la
  página, no secreto). Solo, sin `META_PAGE_ACCESS_TOKEN`/`META_APP_SECRET`,
  Messenger sigue apagado/fail-closed (§10, §11.1): incluirlo no activa
  nada ni autoriza cargar tokens.
- **Bindings reemplazan, no fusionan.** Todo binding no listado desaparece,
  salvo los tipos en `keep_bindings`. Wrangler manda
  `keep_bindings: ["secret_text","secret_key"]` por defecto (conserva los
  secrets entre deploys) y solo añade `plain_text/json` si se usa
  `--keep-vars`. Replicar eso: vars siempre explícitas en `bindings`,
  secrets conservados vía `keep_bindings` (o re-cargados en el paso 10).
- `assets.config.not_found_handling: "single-page-application"` replica el
  `wrangler.jsonc`. No se pone `run_worker_first`: igual que en la config,
  un asset que coincide se sirve directo y el resto cae al Worker, cuyo
  `app.all('*', c => c.env.ASSETS.fetch(...))` resuelve el fallback SPA.
  `/api/*` no coincide con ningún asset, así que llega al Worker.
- Sin assets (Plan B embebido): quitar el binding `ASSETS` y el bloque
  `assets`, y el código debe servir la SPA él mismo (§12).
- `observability.enabled: true` replica la config. (Wrangler además sube
  source maps por defecto con observability; por API se omiten a propósito.)

Llamada (bundle embebido en base64; generarla con el script local):

```js
async () => {
  const code = b64ToBytes("<BASE64_DE_/tmp/pma-bundle/index.js>");
  const metadata = { /* el JSON de arriba */ };
  const form = new FormData();
  form.append("metadata",
    new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("worker.js",
    new Blob([code], { type: "application/javascript+module" }), "worker.js");
  const r = await cloudflare.request({
    method: "PUT",
    path: `/accounts/${accountId}/workers/scripts/pandito-medical-ai`,
    body: form,
  });
  return { id: r.result?.id, etag: r.result?.etag };
}
```

Tamaños: **sin cifra vigente** (los medidos en corridas intermedias ya
quedaron viejos; medir bundle y base64 sobre el árbol congelado en la
pasada final). Sin minificar, el base64 se acerca peligrosamente al
ARG_MAX típico una vez sumados metadata y envoltura JS. **Usar `--minify`
por defecto en esta ruta**
(`npx wrangler deploy --dry-run --minify --outdir ...`). Si aun así
no cabe, Plan C (login wrangler, §12).

---

## 8. Cron trigger

`PUT /accounts/{account_id}/workers/scripts/{script_name}/schedules` —
body: array de `{cron}`. **Reemplaza** todos los schedules del Worker.
Verificar con el GET del mismo path. (El PUT del paso 7 no toca schedules;
hay que hacerlo aparte, una vez; en redeploys persiste.)

```js
async () => {
  const r = await cloudflare.request({
    method: "PUT",
    path: `/accounts/${accountId}/workers/scripts/pandito-medical-ai/schedules`,
    body: [{ cron: "*/15 * * * *" }],
  });
  return r.result; // { schedules: [{ cron, created_on, modified_on }] }
}
```

Límite Free: 5 cron triggers por cuenta (PANDITO MX puede estar usando
algunos; si la API rechaza por límite, reportarlo, no borrar crons ajenos).

---

## 9. workers.dev subdomain

Dos cosas distintas:

1. **Subdominio de la cuenta** (ya existe si PANDITO MX corre en
   `*.workers.dev`): `GET /accounts/{id}/workers/subdomain` →
   `result.subdomain` (paso 3). Solo si no existiera:
   `PUT /accounts/{id}/workers/subdomain` con `{subdomain: "<nombre>"}` —
   es de la cuenta entera, **no crearlo/cambiarlo sin autorización**.
2. **Habilitar este Worker en workers.dev**:
   `POST /accounts/{id}/workers/scripts/{name}/subdomain` con
   `{enabled: true, previews_enabled: false}` (equivalente a
   `workers_dev: true`; previews apagadas para la demo). Verificar con GET
   al mismo path (`result: {enabled, previews_enabled}`).

```js
async () => cloudflare.request({
  method: "POST",
  path: `/accounts/${accountId}/workers/scripts/pandito-medical-ai/subdomain`,
  body: { enabled: true, previews_enabled: false },
});
```

URL final: `https://pandito-medical-ai.<subdomain>.workers.dev`. Recién
con el subdomain habilitado y la URL respondiendo esa URL es **real**
(antes es solo la esperada): anotarla exacta y solo entonces fijarla como `APP_BASE_URL` en el
segundo PUT completo (§7), en la forma obligatoria: `APP_BASE_URL` exacta `https://<host verificado>`: sin credenciales, sin puerto, sin query, sin hash y sin slash final, fijada solo tras verificar que esa URL real responde (nunca sobre la URL futura esperada).
No compartir la URL como viva antes de ese PUT, de `SESSION_SECRET`
(§10) y de la puerta fail-closed (§11.1).

---

## 10. Secrets por API (por nombre: qué se carga y qué no)

El script ya debe existir (paso 7): `SESSION_SECRET` **no puede** cargarse
antes del primer PUT del Worker. Va después del segundo PUT completo con
`APP_BASE_URL` ya verificada (§7–§9) y **antes** de compartir la URL o probar login con
terceros; entre el PUT y este paso la demo no se anuncia. Endpoints:

- **Uno:** `PUT /accounts/{id}/workers/scripts/{name}/secrets`
  body `{name, type: "secret_text", text: "<valor>"}`.
- **Varios / borrar:** `PATCH /accounts/{id}/workers/scripts/{name}/secrets-bulk`
  body `{secrets: {NOMBRE: {name, type: "secret_text", text}, VIEJO: null}}`
  (`null` borra; omitido = intacto).
- **Listar (solo nombres/tipos, nunca valores):**
  `GET /accounts/{id}/workers/scripts/{name}/secrets`.
- **Borrar uno:** `DELETE .../secrets/{secret_name}`.

Para la demo solo hace falta `SESSION_SECRET`. El resto de integraciones
quedan desactivadas sin credenciales (ver `docs/INTEGRATIONS-SETUP.md`),
así que la regla es por **nombre** —de valores no se habla ni se
imprimen—:

| Nombre | En este despliegue |
|---|---|
| `SESSION_SECRET` | **Cargar** (único; generado dentro de `execute`, abajo) |
| `DEEPSEEK_API_KEY` | Ausente (cuenta DeepSeek abierta y con saldo, pero sin clave cargada: IA apagada; el saldo no activa nada) |
| `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`, `META_VERIFY_TOKEN` | Ausentes (Messenger apagado; `META_PAGE_ID` es var pública y no activa nada) |
| `RESEND_API_KEY` | Ausente (sin clave y sin dominio verificado; correo en adaptador de prueba, cero envíos; `reply_to` no usado: el correo de contacto no es remitente ni `reply_to`) |
| `TURNSTILE_SECRET_KEY` | Ausente (sin captcha; la reserva pública no lo exige y no hay `siteverify`. Si algún día se configura, ese `POST` a Turnstile sería la única salida externa posible aun en demo/contradicción; no envía mensajes) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Ausentes (Google Calendar **no conectado**; la plataforma es *primary*/fuente de verdad y en v1 el espejo solo usaría el calendario `primary` de la cuenta conectada) |
| `TOKEN_ENCRYPTION_KEY` | Ausente (sin tokens que cifrar) |

Cada uno se cargará después, con su autorización y por flujo seguro,
nunca por chat. Tampoco existe secreto de WhatsApp que cargar: la
automatización es solo Messenger; el 956 509 1964 es solo contacto
público `tel:`/`wa.me`. Verificación: `GET .../secrets` debe listar
**solo** `SESSION_SECRET` (nombres/tipos, nunca valores); si aparece
cualquier otro nombre, la demo ya no es "cero salidas de mensajería/correo/IA/Google": detenerse,
borrarlo (`DELETE .../secrets/{nombre}`) o escalar antes de compartir
la URL.

Truco seguro para `SESSION_SECRET`: generarlo **dentro** del `execute` y no
devolverlo nunca — nadie necesita conocerlo (solo firma sesiones), así no
viaja por argumentos de CLI ni queda en logs/historial:

```js
async () => {
  const bytes = crypto.getRandomValues(new Uint8Array(48));
  const text = btoa(String.fromCharCode(...bytes));
  await cloudflare.request({
    method: "PUT",
    path: `/accounts/${accountId}/workers/scripts/pandito-medical-ai/secrets`,
    body: { name: "SESSION_SECRET", type: "secret_text", text },
  });
  return { ok: true, secret: "SESSION_SECRET" }; // jamás devolver el valor
}
```

- Rotar `SESSION_SECRET` invalida las sesiones activas (esperado).
- Secrets de proveedor (valores que da Pandito): viajan en el argumento del
  CLI; hacerlo en una sola llamada, no imprimirlos, no guardarlos en
  archivos del repo ni en el chat. Si eso no convence, cargarlos después
  con `wrangler secret put` cuando haya sesión.
- Recordatorio: cada redeploy por PUT debe llevar
  `keep_bindings: ["secret_text","secret_key"]` o los secrets se pierden
  (§7).

---

## 11. Orden completo y verificación

Orden canónico **build/tests/smoke frescos + rebuild de `dist/` → prueba
de assets (antes de crear recursos) → D1 → R2 → assets reales → Worker
sin `APP_BASE_URL` → cron/subdomain → verificar URL real → segundo PUT
con `APP_BASE_URL` → `SESSION_SECRET`** (cada paso verifica antes de escribir; no repetir
escrituras de resultado desconocido; ninguna etapa activa gasto ni carga
secretos de proveedor):

1. **Puerta local fresca:** rebuild limpio de `dist/` (§2: borrar el
   anterior y `npm run build`), `npm run typecheck`, suite completa de
   tests y **smoke completo de 15 pasos en verde en la misma corrida
   sobre el árbol congelado** (`SMOKE OK: 15/15 pasos ok`, exit `0`,
   registrado en `docs/SMOKE.md`; el 14/14 histórico y un `--base-url`
   `12/12` no cierran esta puerta, que al 2026-12-07 sigue pendiente),
   bundle minificado generado, tamaños anotados, **`noindex,nofollow`
   presente en `dist/index.html`** (ya verificado en código) y **las 4
   variantes de foto verificadas en `dist/images/`** (900×1100 webp/jpg
   y 720×880 webp/jpg). Sin esta puerta no se crea ningún recurso.
2. Verificación de cuenta/estado (§3, solo lectura): cuenta correcta
   (`pandito-mx-product-images` visible) y subdominio exacto anotado.
   Eso solo define la URL esperada; `APP_BASE_URL` todavía no se fija.
3. **Prueba de assets** (§6.3, archivo diminuto) **antes de crear
   cualquier recurso** (ni D1, ni R2, ni Worker) → decide ruta assets vs
   Plan B/C (§12). Si da 401/403, repetir la verificación solo-lectura
   de §3 para confirmar que no apareció ningún recurso medical-ai y
   recién entonces cambiar de plan; si apareciera alguno, reconciliar
   antes de seguir.
4. **D1**: crear si falta (§4.1), `database_id` a `wrangler.jsonc`
   (sin repo de GitHub aún: commit y verificación remota cuando exista),
   migraciones + seed demo registrados (§4.3), verificación (§4.4).
   Sin seed si la puerta smoke de 15/15 sobre el árbol congelado no
   pasó (§2); el 14/14 histórico no basta.
5. **R2**: crear si falta (§5), privado. Si devuelve 10042: detenerse,
   sin checkout ni método de pago.
6. Assets reales: manifest → sesión → buckets → JWT de completado (§6),
   con la sesión creada justo antes de subir (JWT de 1 h, §6.4).
7. **Worker**: PUT con bindings completos (§7) y vars demo explícitas
   (`APP_ENV=demo`, `DEMO_MODE=true`), **sin `APP_BASE_URL`** todavía.
8. Cron (§8) y habilitación workers.dev (§9). No borrar crons ajenos si
   se toca el límite Free. Verificar que la URL real responde y
   anotarla exacta sin slash final; solo entonces **segundo PUT
   completo** (bindings + vars + `keep_bindings` + sesión de assets
   fresca) agregando `APP_BASE_URL` con esa URL real (§7/§9).
9. **`SESSION_SECRET`** (§10): generado dentro de `execute`, nunca
   devuelto ni impreso. Aún no anunciar/compartir: falta la verificación
   del paso 10/§11.1 (y el consentimiento de foto si se muestra).
10. Verificación funcional (autocontenida; equivale a `DEPLOY.md` §8),
    **más** la puerta fail-closed de §11.1. Sin wrangler no hay
    `wrangler tail`: usar observability/logs en el dashboard de
    Cloudflare para buscar errores 1102.
    - **Pública:** `GET /` → 200 con etiqueta DEMO visible (y el
      teléfono 956 509 1964 solo como `tel:`/`wa.me` si ya se publicó);
      `GET /api/health` → 200 con el JSON exacto de §11.1 (503 =
      binding `DB`/`MEDIA`/`ASSETS` faltante, §7);
      `GET /api/public/site` y `GET /api/public/availability` responden
      con el tenant demo y horarios/servicios del seed.
    - **Foto de la doctora:** la pública muestra la foto real (hero,
      `<picture>` webp 720/900 con fallback jpg 720/900) servida
      same-origin desde los assets de la demo; `GET` de **las 4
      variantes** `/images/dra-blanca-carranza-900x1100.webp`,
      `…-900x1100.jpg`, `…-720x880.webp` y `…-720x880.jpg` → 200 con
      `image/webp`/`image/jpeg`. Verificar también el **fallback**: con
      una ruta configurada que falle al cargar, la pública muestra las
      iniciales de la doctora sin romperse ni dejar imagen rota. Y el
      **tombstone**: quitar explícito en el editor
      (`settings.site.doctorPhotoUrl` en `''`/`null`, o la clave
      heredada `doctor_photo_url`) muestra **iniciales** sin caer a
      `doctors[].photoUrl` ni al activo demo, y **re-correr el seed no
      resucita la foto** (el parche solo completa la clave ausente; con
      el tombstone presente tampoco rellena `doctors.photo_url`). La
      ruta es **editable** en el editor admin /
      `settings.site.doctorPhotoUrl` (ruta `/images/…` same-origin o
      URL https; precedencia: foto válida en settings >
      `doctors[].photoUrl` solo si la clave está ausente > activo demo
      solo en tenant demo sin clave): cambiarla ahí no sube
      archivos, así que la nueva ruta/URL debe existir de verdad (asset
      del build hoy; copia optimizada en R2 `MEDIA` solo cuando exista
      servido, §5). **Sin publicar y con consentimiento de uso/publicación por registrar**: sin despliegue la foto no está publicada; antes de compartir una URL que la muestre hay que registrar ese consentimiento o quitarla explícito (iniciales): no compartir la URL con la foto visible hasta cerrar eso. Restaurar la ruta demo tras la prueba del fallback.
    - **Reserva:** `POST /api/public/appointments` con datos ficticios
      crea la cita; repetir el mismo slot se rechaza (anti-sobreposición);
      cancelar por el enlace de gestión (`/api/public/manage/:token/cancel`)
      libera el slot. Nada de datos reales en la prueba.
    - **Admin:** login con la cuenta demo (incl. repetido, por el riesgo
      CPU/PBKDF2 en Free → error 1102), la reserva de prueba visible en
      el panel, `GET /api/admin/integrations` sin proveedores
      configurados y `notification-logs` sin envíos reales (solo
      registros del adaptador de prueba: cero salidas de mensajería/correo/IA/Google; `siteverify` solo si hubiera secret de Turnstile, que no se carga).
      Además: abrir un hilo limpia el badge de no leídos y
      `POST /api/admin/conversations/:id/mark-read` es idempotente y
      tenant-scoped sin reabrir una cerrada; y `PUT
      /api/admin/settings/site` valida en servidor
      `doctorPhotoUrl`/`messengerUrl`/`mapUrl` (+ alias snake_case)
      con `400` ante valores inválidos sin persistirlos (vacío de foto
      = tombstone válido).
    - **Plataforma:** `GET .../schedules` = solo `*/15 * * * *`;
      `GET .../secrets` lista solo `SESSION_SECRET` (§10); tras la
      primera corrida del cron (≤15 min), logs sin errores.

### 11.1 Demo fail-closed (puerta de salida, no opcional)

La demo solo es demo con señal explícita, y esta ruta no debe debilitarla
(`worker/auth/demo-guard.ts`, `worker/integrations/types.ts`):

- Vars desplegadas **exactamente** `APP_ENV=demo` y `DEMO_MODE=true`
  (ambas, en el PUT del paso 7). Si faltan, están vacías o traen valores
  no estándar, las cuentas demo (`@demo.panditomedical.ai`, contraseñas
  conocidas del seed) quedan bloqueadas y sus sesiones revocadas: eso es
  fail-closed a propósito, no un bug a "arreglar" aflojando el guard.
- Una señal negativa gana ante contradicción: `APP_ENV=production` o
  `DEMO_MODE=false` bloquean la demo aunque la otra var diga demo. Nunca
  desplegar esta base/seed con esas vars ni reutilizar el seed demo sobre
  una base con pacientes reales.
- Sin secretos de integración, DeepSeek/Messenger/Resend/Google
  quedan apagados o en adaptador de prueba (registran, no envían) y el
  webhook sin `META_APP_SECRET` se rechaza salvo demo explícita sin
  tokens. No cargar ningún secreto de proveedor en este despliegue: cada
  uno va después, con su autorización (`docs/INTEGRATIONS-SETUP.md`).
  Resend en concreto sigue **sin clave y sin dominio verificado** y
  con **`reply_to` no usado** (el correo de contacto no es remitente
  ni `reply_to`): cero correo real. En código, admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale). DeepSeek tiene cuenta abierta
  **con saldo** pero **sin clave cargada**: IA apagada. El teléfono 956 509 1964, si aparece en la SPA, es solo
  enlace de contacto `tel:`/`wa.me`; no debe existir automatización
  WhatsApp detrás (la automatización es solo Messenger).
- Verificar antes de compartir la URL: `/api/health` devuelve 200 con
  `{"ok":true,"service":"pandito-medical-ai","env":"demo","demo":true,"bindings":{"db":true,"media":true,"assets":true}}`
  (503 o un binding en `false` = binding faltante, §7; `demo:false` =
  vars demo mal puestas, no aflojar el guard), la página muestra la
  etiqueta DEMO, el tenant sembrado es `tenant-demo` con `is_demo=1`
  (§4.4) y `GET .../secrets` lista solo `SESSION_SECRET` (nombres,
  nunca valores, §10). Si algo no coincide: detenerse y corregir
  bindings/vars con un PUT completo (§7), no seguir con la verificación
  funcional.

### 11.2 Rollback por API

Antes del primer PUT, anotar el estado previo (en el primer despliegue:
sin versiones, sin secrets, sin schedules, subdomain deshabilitado;
§3). El rollback depende de si había algo antes:

- **Con versión anterior (redeploy):** `GET .../workers/scripts/{name}/versions`
  para listar versiones y `POST .../workers/scripts/{name}/deployments`
  con la versión anterior al 100%
  (`{strategy: "percentage", versions: [{version_id, percentage: 100}]}`,
  verificar el schema exacto con `cloudflare search` antes de usarlo).
  Re-verificar `/api/health` y la puerta §11.1 después. Ojo: el rollback
  de versión no restaura secrets borrados ni schedules cambiados; si el
  deploy malo tocó eso, reponerlos aparte (§8/§10, `SESSION_SECRET`
  nuevo invalida sesiones, esperado).
- **Primer despliegue (no hay versión anterior):** si la verificación
  (§11 paso 10/§11.1) falla y no se corrige con un PUT completo,
  **deshabilitar workers.dev primero**
  (`POST .../workers/scripts/{name}/subdomain` con `{enabled: false}`:
  la URL deja de responder y nadie entra a una demo rota) y reportar.
  Borrar el Worker (`DELETE .../workers/scripts/{name}`) solo con
  decisión explícita del coordinador: se van con él cron, secrets y
  bindings, pero **no** la D1 ni el bucket R2.
- **D1 y R2 no se revierten ni se borran en automático:** las
  migraciones/seed se corrigen hacia adelante (una migración nueva, no
  re-correr `0002_fixes.sql`, §4.3) y borrar la base o el bucket es
  irreversible: exige decisión explícita aparte, nunca como parte del
  rollback de código. (Ver también `DEPLOY.md` §9.)

---

## 12. Plan B/C si los assets no suben por el conector

Si la prueba de §6.3 da 401/403, la subida de assets por conector está
bloqueada por el header Bearer JWT (§0, §6.4): no hay rodeo documentado y
no se debe inventar uno (JWT en query/body, token de cuenta en otro
campo, etc.). Quedan dos planes, en este orden de preferencia según el
caso:

- **Plan B — seguir por API sin Static Assets** (B1 embebida si el tamaño
  cabe en una llamada `execute` y el coordinador acepta el cambio de
  código; B2 híbrido si no).
- **Plan C — login OAuth de wrangler** y ruta `DEPLOY.md`: la más limpia,
  si Pandito puede hacer el login. Si puede, preferirla sobre B1.

En ambos planes se mantiene el orden de §11 (rebuild de `dist/` → prueba
de assets antes de crear recursos → D1 → R2 → Worker sin
`APP_BASE_URL` → cron/subdomain → URL real verificada → segundo PUT con
`APP_BASE_URL` → `SESSION_SECRET`), la demo fail-closed (§11.1) y las
reglas de sin gasto/sin secretos: ningún plan autoriza Workers Paid,
dominio, método de pago ni cargar secretos de proveedor.

### B1. SPA embebida en el Worker (sin Static Assets)

Servir `dist/` desde el propio bundle: generar un módulo con el mapa
`ruta → {contentType, base64}` (o strings para texto) y un handler que
responda el asset o `index.html` como fallback SPA, manteniendo `/api/*`
en Hono. Cambios necesarios (decisión del coordinador, es cambio de
código): quitar el binding `ASSETS` del metadata y el
`c.env.ASSETS.fetch(...)` de `worker/index.ts` por el handler embebido
(detrás de una bandera o como fallback si `env.ASSETS` no existe, para no
romper la ruta wrangler).

Viabilidad: según la documentación citada al final, el límite de tamaño
del Worker sería **64 MiB sin comprimir** en ambos planes (Cloudflare
habría quitado el límite gzip 3/10 MB el 2026-09-04), así que cabría
solo si el bundle+SPA medidos sobre el árbol congelado quedan por
debajo de ese límite documentado y del límite práctico de la llamada
`execute`; no asumir un tamaño de SPA sin medirlo.
Costos: cada request de asset consume invocación/CPU del Worker (en Free:
100k req/día, 10 ms CPU — servir strings/base64 es barato, pero ya no es
"gratis" como Static Assets), sin caché de assets gestionada (poner
`Cache-Control: public, max-age=31536000, immutable` en `/assets/*` con
hash y `no-cache` en `index.html`), y el PUT del paso 7 crece con la SPA
embebida en base64 dentro del argumento de `execute` (§1: puede ser el
verdadero límite; minificar y, si hace falta, partir el mapa en varios
módulos del multipart — el PUT acepta varios archivos módulo además del
`main_module`).

En B1 el primer PUT lleva igual las vars demo y **no** `APP_BASE_URL`
(§7, sin binding `ASSETS` ni bloque `assets`); tras habilitar
workers.dev y verificar la URL real, el segundo PUT completo agrega
`APP_BASE_URL` y `SESSION_SECRET` va después (§10): lo único que cambia
es cómo se sirve la SPA.

### B2. Híbrido por API (si B1 no convence o no cabe)

Crear por API lo documentado y verificado paso a paso (D1 +
migraciones + seed, R2) y dejar
**solo** el deploy del Worker+assets para el Plan C. Anotar el
`database_id` en `wrangler.jsonc` (aún sin repo de GitHub: commitear con
verificación remota cuando exista), para que ese deploy futuro sea un
solo comando sin pasos previos. No
crear un Worker a medias sin assets solo para "apartar" el nombre: sin
SPA ni `SESSION_SECRET` no hay demo que compartir.

### C. Pedir a Pandito el login de wrangler (ruta limpia)

`npx wrangler login` (OAuth en su navegador, 1 minuto) y después
`DEPLOY.md` tal cual: `wrangler d1 create` (o reutilizar la D1 de B2),
`migrations apply --remote`, `r2 bucket create`, `wrangler deploy`,
`secret put`. Es la ruta con menos superficie de error y la que el
proyecto ya tiene documentada; la ruta API de este documento es el puente
mientras no hay sesión. Ojo al cambiar de ruta a mitad: si D1/R2 ya se
crearon por API, no duplicarlos con wrangler (reutilizar `database_id` y
bucket existentes) y registrar en `d1_migrations` lo ya aplicado (§4.3)
para que wrangler no lo repita.

---

## 13. Riesgos y límites (resumen)

| Riesgo / límite | Detalle |
|---|---|
| Auth de subida de assets | Exige Bearer JWT de sesión; el conector no fija headers. Probar temprano (§6.3); si 401/403 → Plan B/C (§12). |
| Tamaño de llamada `execute` | Contenido embebido en base64 como argumento CLI (~2 MB ARG_MAX típico, límite del conector desconocido). Llamadas pequeñas; minificar bundle. |
| JWT de assets | Sesión ≠ completado; ambos caducan en 1 h. Secretos: nunca en archivos/GitHub/chat/logs/query/body ni en retornos de `execute`; si caduca, sesión nueva con el mismo manifest (§6.4). |
| Hash de assets | BLAKE3(base64+ext)[:32], no sha256. Con otro hash: posible rechazo o re-subida futura (§6.1). |
| Worker size | 64 MiB sin comprimir según la documentación citada (ambos planes, desde 2026-09-04). Medir el bundle real sobre el árbol congelado; no afirmar margen sin esa medición. |
| Static Assets | 20,000 archivos/versión en Free (100,000 Paid), 25 MiB por archivo. La SPA usa decenas de archivos. |
| Bindings en PUT | Reemplazan todo lo no listado; sin `keep_bindings` se pierden los secrets (§7). |
| Schedules en PUT | Reemplaza todos los crons del Worker; límite 5/cuenta en Free (§8). |
| D1 `/query` | Multi-sentencia OK; `params` solo strings; PRAGMA puede ser rechazado; `0002` no idempotente — no reintentar a ciegas (§4.3). |
| R2 NotEntitled (10042) | Detenerse; nada de checkout/método de pago sin autorización de Pandito (§5). |
| Cuenta equivocada | Verificar `pandito-mx-product-images` antes de crear nada (§3). |
| CPU Free / PBKDF2 | Riesgo ya documentado en `DEPLOY.md` §0/§8.4 (Error 1102 en login); la ruta API no lo cambia. |
| Secrets en argumentos | Valores de proveedor viajan en el CLI; `SESSION_SECRET` se genera dentro de `execute` (§10). En este despliegue no se carga ningún secreto de proveedor. |
| Orden / `APP_BASE_URL` | Prueba assets/JWT → D1 → R2 → Worker **sin** `APP_BASE_URL` → cron/subdomain → verificar URL real → segundo PUT completo con `APP_BASE_URL` exacta `https://<host verificado>`: sin credenciales, sin puerto, sin query, sin hash y sin slash final, fijada solo tras verificar que esa URL real responde (nunca sobre la URL futura esperada) → `SESSION_SECRET` (nunca impreso). El subdominio verificado (§3) solo da la URL esperada. Sin `APP_BASE_URL`, enlaces relativos inservibles fuera del sitio: no anunciar entre PUTs (§7, §11). |
| Foto de la doctora | **Sin publicar, consentimiento por registrar** (no compartir URL que la muestre hasta registrarlo o quitarla a iniciales). Solo las **4 variantes optimizadas sin EXIF** (900×1100 webp/jpg y 720×880 webp/jpg) como assets demo en `public/images/`→`dist/images/`; la puerta verifica las 4 en `dist/images/` antes de la prueba de assets. Original pesado fuera de GitHub y del despliegue. A R2 `pandito-medical-ai-media` solo copia optimizada y solo si se implementa servido vía `MEDIA` (§5); hoy R2 no sirve la foto. Editable en editor/`settings.site.doctorPhotoUrl`; fallback a iniciales si falta o falla, y tombstone (quitar explícito `''`/`null`) = iniciales sin caer a `doctors.photo_url` y sin que re-correr el seed la resucite (§11). |
| Smoke / `noindex` | Smoke **14/14 histórico**; puerta vigente de **15/15 pendiente** sobre el árbol congelado (sin ese registro no se crea ningún recurso). Demo con **`noindex,nofollow` verificado en código** (`index.html`): solo se confirma que el rebuild lo conserve en `dist/index.html` y en la respuesta pública. |
| Demo fail-closed / automations | Solo `APP_ENV=demo` + `DEMO_MODE=true` habilitan cuentas demo; ausencia o señal negativa (`production`/`false`) las bloquea. admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale). Puerta de salida §11.1 antes de compartir la URL. |
| Gasto | Solo capa gratis, y D1/R2/Worker se crean **solo con autorización expresa de Pandito** aunque sean gratis. Nada de Workers Paid, dominio definitivo, checkout ni método de pago sin esa autorización, en ningún plan (§12). |
| Manifiesto GitHub | **Sin cifra vigente** (solo estables los 8 binarios: 4 PNG de iconos + 4 foto optimizada), **a recontar/regenerar sobre el árbol congelado antes de push**; decisión de Pandito sobre los binarios **pendiente**, nunca omitirlos en silencio. Sin repo ni commit remoto que afirmar. |
| Google Calendar | Plataforma *primary*/fuente de verdad; espejo **no conectado** (en v1 solo calendario `primary` de la cuenta conectada). Disponibilidad demo = ejemplo, no real. |
| Teléfono / WhatsApp | 956 509 1964 público autorizado solo como contacto `tel:`/`wa.me`. Sin WhatsApp Cloud API, webhook ni automatización WhatsApp; la automatización de mensajería es solo Messenger. |
| Resend / DeepSeek | Resend sin clave cargada y sin dominio verificado, `reply_to` no usado: correo en adaptador de prueba, cero envíos reales hasta verificar dominio y cargar la clave por flujo seguro con autorización (§10, §11.1). DeepSeek con cuenta y saldo pero sin clave cargada: IA apagada. |
| `dist/` viejo | Rebuild limpio obligatorio (§2) antes de manifest/assets; si el frontend cambia, repetir. Un `dist/` heredado despliega SPA vieja en silencio. |
| URL / repo | Sin URL viva y sin repo de GitHub aún: la URL workers.dev es solo la esperada y no se afirma commit remoto hasta que el repo exista. |
| Rollback primer despliegue | Sin versión anterior no hay rollback de código: deshabilitar workers.dev primero; borrar Worker solo con decisión explícita; D1/R2 nunca se borran en automático (§11.2). |
| Sin `wrangler tail` | Logs vía dashboard/observability hasta que haya sesión wrangler. |


## 14. Checklist ejecutable llamada por llamada (resumen operativo)

Una fila por llamada `execute` (salvo las marcadas locales/HTTP). El
detalle y las condiciones de parada mandan en las secciones citadas; si
esta tabla y una sección divergen, manda la sección. `{id}` es el
`accountId` del conector; ningún UUID ni URL se inventa: salen de la
respuesta real de su fila. Devolver de cada llamada **solo** lo de la
columna «Devolver»: nunca JWT de assets ni valores de secretos.

| # | Llamada | Body / payload exacto | Devolver solo | Verificar antes de seguir | Parar si |
|---|---|---|---|---|---|
| L0 | Local: rebuild + puerta (§2/§11.1) | `rm -rf dist && npm run build`, typecheck, tests, smoke 15/15, `npx wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle`, `node scripts/deploy-api.mjs` | salidas de las puertas | `noindex,nofollow` en `dist/index.html`, `dist/sw.js` con `VERSION = 'v6'`, 4 fotos en `dist/images/`, bundle minificado fresco medido sobre el árbol congelado (sin cifra intermedia) | smoke ≠ `SMOKE OK: 15/15` exit 0 sobre árbol congelado, o dry-run con `[falta]` |
| 0 | `GET …/workers/subdomain` + `GET …/d1/database?name=pandito-medical-ai` + `GET …/r2/buckets` + `GET …/workers/scripts` (§3) | — (solo lectura) | subdomain, nombres/uuid D1, buckets, existe Worker | se ve `pandito-mx-product-images`; NO existen D1/R2/Worker de la demo | cuenta equivocada, o alguno de los tres ya existe (reconciliar) |
| 1a | `POST …/workers/scripts/pandito-medical-ai/assets-upload-session` (§6.3) | `{manifest:{"/__probe.txt":{hash:BLAKE3("b2s="+"txt")[:32],size:2}}}` | `{ok,buckets:n}` | sesión creada (JWT queda solo en memoria) | error ≠ éxito: no crear recursos |
| 1b | `POST …/workers/assets/upload?base64=true` (§6.3) | multipart, 1 parte: nombre=`<hash probe>`, contenido `b2s=`, tipo `text/plain; charset=utf-8` | `{ok}` o status | 201/202 = ruta assets viable | 401/403 → Plan B/C (§12), sin mandar el JWT en query/body |
| 2a | `POST …/d1/database` (§4.1) | `{name:"pandito-medical-ai",primary_location_hint:"wnam"}` | `{name,uuid}` | re-listar `?name=` devuelve 1 base con ese uuid; uuid a `wrangler.jsonc` | ya existía o uuid no coincide |
| 2b | `POST …/d1/database/{uuid}/query` ×N (§4.3) | `{sql}`: crear `d1_migrations`, `SELECT name…`, y por archivo SQL íntegro + `INSERT INTO "d1_migrations" (name) values ('<archivo>');` en orden 0001→0002→seed | `success/changes` por sentencia | §4.4: tenant-demo `is_demo=1`, usuarios demo, servicios>0, 3 filas en `d1_migrations` | fallo a mitad (sobre todo 0002): verificar esquema/`d1_migrations`, nunca reintentar a ciegas |
| 3 | `POST …/r2/buckets` (§5) | `{name:"pandito-medical-ai-media",locationHint:"wnam"}` | `{name,location,storage_class}` | `GET …/r2/buckets` lo lista; privado, sin r2.dev | **10042 NotEntitled (403)**: parada total, nada de pago |
| 4a | `POST …/assets-upload-session` (§6.2) | `{manifest:{"/ruta":{hash,size},…}}` todo `dist/`, hash BLAKE3(base64+ext)[:32] | `{buckets:n}` | sesión justo antes de subir (JWT 1 h) | manifest sin alguna de las 4 fotos |
| 4b | `POST …/workers/assets/upload?base64=true` por bucket (§6.3) | multipart: parte por archivo, nombre=hash, contenido=base64 texto, Content-Type=MIME | `{ok}` por bucket | 202 intermedios y 201 final con JWT de completado (solo en memoria) | JWT caducado → sesión nueva mismo manifest (§6.4) |
| 5 | `PUT …/workers/scripts/pandito-medical-ai` (§7) | multipart `metadata`+`worker.js` minificado; bindings `DB`(uuid real)/`MEDIA`/`ASSETS` + vars demo, **sin** `APP_BASE_URL`, `keep_bindings`, observability | `{id,etag}` | Worker creado; aún NO anunciar | binding omitido (health daría 503) |
| 6a | `PUT …/workers/scripts/pandito-medical-ai/schedules` (§8) | `[{cron:"*/15 * * * *"}]` | schedules | `GET` mismo path = solo ese cron | límite Free 5/cuenta: reportar, no borrar crons ajenos |
| 6b | `POST …/workers/scripts/pandito-medical-ai/subdomain` (§9) | `{enabled:true,previews_enabled:false}` | `{enabled,previews_enabled}` | `GET` mismo path: `enabled:true` | subdominio de cuenta distinto al verificado |
| 6c | HTTP `GET https://pandito-medical-ai.<subdomain real>.workers.dev/` y `/api/health` | — | status + JSON health | URL real responde; health 200 `demo:true`, bindings true (§11.1) | no responde → no hay `APP_BASE_URL` ni anuncio |
| 6d | Segundo `PUT …/workers/scripts/pandito-medical-ai` (§7) | igual que fila 5 + sesión assets fresca + `plain_text APP_BASE_URL=https://<host real verificado>` (sin credenciales/puerto/query/hash/slash final) | `{id,etag}` | health sigue 200 tras el PUT | fallo → sesión nueva y reintentar; no reutilizar JWT viejo |
| 7 | `PUT …/workers/scripts/pandito-medical-ai/secrets` (§10) | `{name:"SESSION_SECRET",type:"secret_text",text:<48 B aleatorios generados dentro de execute>}` | `{ok:true,secret:"SESSION_SECRET"}` | `GET …/secrets` lista SOLO `SESSION_SECRET` | aparece otro secreto → borrar/escalar antes de compartir |
| 8 | Verificación funcional HTTP (§11 paso 10 + §11.1) | pública, 4 fotos, health, site/availability, reserva ficticia + cancelación, login demo repetido, integrations sin proveedores, logs sin 1102 | resultados de cada check | todo verde = recién compartir la URL | cualquier rojo → corregir con PUT completo o rollback §11.2 |

---

*Referencias: OpenAPI de Cloudflare vía `cloudflare search` (2026-12-07);
docs oficiales — Workers Static Assets "Direct Uploads", Workers for
Platforms "Static assets", Workers "Limits" (64 MiB, 20k archivos, 25 MiB);
código de wrangler v4 local (`asset-hash.ts`, helpers de assets y de
migraciones D1, metadata multipart con `keep_bindings`); `docs/DEPLOY.md`,
`docs/INTEGRATIONS-SETUP.md`, `wrangler.jsonc`.*
