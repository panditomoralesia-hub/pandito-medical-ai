# Smoke local — PANDITO MEDICAL AI

Prueba e2e corta y reproducible contra `wrangler dev` **local**, con D1
local migrada + seed demo. No toca producción, ni la D1 remota, ni el
estado de desarrollo de nadie más.

## Correrlo

Requisitos: `npm ci` hecho y `dist/` construido (`npm run build`), porque
el Worker sirve los assets desde `dist/`. El script no instala nada.

```bash
npm run smoke
```

Eso hace, en orden:

1. Crea un estado D1 **temporal y aislado** en `os.tmpdir()`
   (`pandito-medical-smoke-*`), distinto de `.wrangler/state`.
2. Aplica migraciones: `wrangler d1 migrations apply pandito-medical-ai --local --persist-to <tmp>`.
3. Siembra: `wrangler d1 execute pandito-medical-ai --local --persist-to <tmp> --file=migrations/seed-demo.sql`.
4. Levanta `wrangler dev --local` en `127.0.0.1` con un **puerto libre**
   (y puerto de inspector libre **y distinto** del del servidor, para no
   chocar con otro `wrangler dev` ni consigo mismo), con `APP_ENV=demo`,
   `DEMO_MODE=true`, `TIMEZONE=America/Mexico_City` y **todos** los
   secretos/identificadores de integración forzados vacíos con `--var`
   (ganan sobre `.dev.vars` y `wrangler.jsonc`): `TURNSTILE_SECRET_KEY`,
   `TURNSTILE_SITE_KEY`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`,
   `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`, `META_VERIFY_TOKEN`,
   `META_PAGE_ID`, `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
   `TOKEN_ENCRYPTION_KEY`, `SESSION_SECRET` y `APP_BASE_URL`. Resend,
   Messenger, DeepSeek y el espejo de Google quedan en adaptador de
   prueba/desactivado aunque exista un `.dev.vars` con credenciales; el
   smoke jamás envía nada fuera ni toca la agenda real. Además los hijos
   `wrangler` no heredan secretos del shell: se quita por **prefijo
   completo de proveedor** (`CLOUDFLARE_`, `CF_`, `WRANGLER_`, `SMOKE_`,
   `META_`, `GOOGLE_`, `RESEND_`, `DEEPSEEK_`, `TURNSTILE_`,
   `WHATSAPP_`), no solo los nombres hoy conocidos —una variable futura
   tipo `GOOGLE_<algo>` o `WHATSAPP_<algo>` tampoco se hereda—, más todo
   `*SECRET*`/`*TOKEN*`/`*API_KEY*`/`*PASSWORD*`/`*PRIVATE*`/
   `*CREDENTIAL*`/proxy, los nombres forzados vacíos de arriba y las
   **señales demo del shell** (`APP_ENV`/`DEMO_MODE`/`TIMEZONE`, que se
   fuerzan con `--var`): ninguna señal heredada contradice la demo y un
   `--local` no puede volverse remoto por una variable heredada.
   El arranque solo se da por bueno si `/api/health` responde
   `demo:true`/`env:'demo'` **y** el `wrangler dev` propio sigue vivo
   (si el puerto lo ocupaba otro servidor, el propio muere al enlazar y
   el paso falla en vez de validar el health ajeno).
5. Corre las comprobaciones de abajo, imprime un paso por línea
   (`✓`/`✗` + detalle + ms) y un resumen final.
6. Cancela su cita de prueba, cierra la sesión admin, apaga el servidor
   y borra el estado temporal. La misma limpieza corre si llega
   `SIGINT`/`SIGTERM` (ver «Seguridad e idempotencia»).

Exit code: `0` todo ok, `1` falló un paso o la limpieza, `2` uso
inseguro/inválido, `130` interrupción por `SIGINT`, `143` por
`SIGTERM`. Nunca imprime contraseñas, cookies ni el manage token: los
**valores exactos** conocidos (contraseña demo usada, manage token y
cookie de sesión con su valor) se registran al conocerlos y se
sustituyen antes que ningún patrón, aunque un cuerpo de respuesta o una
cola de logs los ecoe en texto plano sin clave que los delate.

El resumen usa un **denominador fijo**: `15` en modo completo (3 pasos
de preparación + 12 comprobaciones de API) y `12` con `--base-url`
(solo API). No es «pasos intentados»: si algo falla temprano o la
corrida se interrumpe, el resumen sigue siendo `x/15` (o `x/12`), p.
ej. `SMOKE FALLÓ: 2/15 pasos ok` o
`SMOKE INTERRUMPIDO (SIGINT): 5/15 pasos ok`. Solo `15/15` (o `12/12`
con `--base-url`) con exit `0` es `SMOKE OK`. Hay además una invariante:
sin interrupción, una corrida sin fallos debe haber ejecutado
exactamente el denominador; si el script gana o pierde un paso sin
actualizar el total, sale con `1` en vez de imprimir un `15/15`
engañoso. Los fallos de red se reportan con método, ruta (manage token
redactado) y causa, no como un `fetch failed` pelón.

## Puerta de re-corrida completa (15 pasos) — pendiente, puerta congelada

El seed ya trae aplicado el arreglo `instr(...)` (ver «Si falla»): las
guardas de texto de `migrations/seed-demo.sql` ya no usan `LIKE '%...%'`,
que era la causa del fallo histórico del modo completo. Después de la
corrida histórica 14/14 (ver «Resultado histórico verificado» abajo) el
script se endureció —health exige `demo:true`, limpieza por señales y
por grupo de procesos, denominador fijo con invariante, contacto
visible, foto real de la doctora enlazada y servida, flags de
disponibilidad demo en site/availability/manage, contacto `wa.me`
autorizado e index demo `noindex,nofollow` servido (dentro del paso
site, sin cambiar el denominador), reagendar por manage
token, logout con sesión revocada (dashboard `401`), puertos
servidor/inspector distintos, guardas anti-datos-reales (cuenta admin
solo `@demo.panditomedical.ai`, `--persist-dir` fuera del proyecto
—incluido el symlink anidado que apunta de vuelta al repo—,
`--base-url` sin combinaciones que se ignoren, rechazos de uso
inseguro con exit `2` sin eco del valor recibido), redacción de los
valores exactos de contraseña/manage token/cookie y **todos** los
secretos de integración vacíos (Resend/Messenger/DeepSeek/Google/
Turnstile/sesión en modo prueba, sin heredar del shell ni por prefijos
de proveedor ni señales demo)— y ese endurecimiento
**aún no tiene corrida
completa registrada**: la puerta queda **pendiente/congelada** hasta
re-correr el modo completo desde cero, sin atajos, sobre el árbol
congelado. La auditoría de cierre de `scripts/*` y esta documentación
(2026-12-07) tampoco corrió el smoke completo —el árbol seguía en
edición por otros agentes; solo sintaxis, `--help`/dry-run de
deploy-api, rechazos de uso inseguro y grep de secretos/PII—, así que
no cierra la puerta. La re-auditoría del mismo día confirmó:
`node --check` ok en ambos scripts, 15 pasos contados en el código
(3 de preparación + 12 de API, denominador `15`/`12`), `--help` con
exit `0` y rechazos de uso inseguro con exit `2` sin eco del valor
recibido (se corrigió el argumento desconocido del smoke, que sí hacía
eco, y se amplió la redacción a asignaciones `*SECRET*`/`*TOKEN*`/
`*API_KEY*`/`*PASSWORD*` y a `manageToken` en JSON; deploy-api ya no
imprime valores arbitrarios de `compatibility_date`,
`assets.directory` ni `migrations_dir`), meta robots
`noindex,nofollow` presente en `index.html` y en `dist/index.html`,
contacto `wa.me` autorizado declarado en el seed y normalizado en
site/manage, y la lista de secretos forzados vacíos cubriendo todo el
env de integración del Worker. El dry-run de deploy-api salió con
exit `1` por un solo `[falta]`: `dist/` viejo frente a `src/` (el
rebuild limpio ya va en el comando de la puerta), más los avisos de
bundle aún no generado y `database_id` en placeholder honesto; sin
red ni recursos creados. Nada de esto sustituye la corrida completa.
Tampoco la sustituye el estado actual del árbol en otros frentes: las
rutas admin/pública/manage y DeepSeek leen `settings.automations`,
filtran los jobs **antes del batch** y despachan de inmediato tras el
commit (en demo, cero salidas: ver «Contexto que el smoke toca» abajo),
y el service worker va en **v6** (`public/sw.js`, `VERSION = 'v6'`).
Sin repo ni despliegue verificados: este smoke es local y no acredita
GitHub ni Cloudflare, y la puerta 15/15 tampoco lo haría.

**Estado honesto (2026-12-07):** Resend sin clave ni dominio verificado;
DeepSeek con saldo pero sin clave cargada; foto sin publicar, con el
consentimiento por registrar. El smoke 15/15 sigue pendiente, sin
afirmar repo, despliegue ni URL.

Comando exacto de la puerta final (sobre el árbol congelado, con build
fresco para que `dist/` sea el del código que se está cerrando):

```bash
cd ~/workspace/projects/pandito-medical-ai && npm run build && npm run smoke
```

- Debe imprimir `SMOKE OK: 15/15 pasos ok` y salir con código `0`:
  los 3 pasos de preparación (migraciones, seed demo, `wrangler dev`
  levanta) más las 12 comprobaciones de API de la tabla siguiente.
- Una corrida con `--base-url` contra un servidor ya sembrado solo cubre
  las 12 comprobaciones de API (resumen `x/12`): no sustituye esta
  puerta, porque no prueba que migraciones + seed apliquen limpios en
  un estado nuevo. Un `12/12` con `--base-url` no cierra la puerta de 15.
- Si cualquier paso falla o la corrida se interrumpe por señal, la
  puerta no está pasada en esa corrida: se reporta el paso, el detalle
  y el resumen `x/15` tal como los imprime el script, sin dar el smoke
  por verificado.
- **Estado al 2026-12-07: puerta pendiente/congelada para el script
  endurecido.** La corrida completa histórica de ese día terminó con
  exit `0` y `SMOKE OK: 14/14 pasos ok`, pero fue anterior al
  endurecimiento (health `demo:true`, limpieza por señales/grupo,
  denominador fijo, contacto tel/`wa.me`/foto WebP/flags demo, index
  `noindex,nofollow`, reagendar, logout revocado, todos los secretos de
  integración vacíos sin herencia por prefijos de proveedor ni señales
  demo del shell, `--persist-dir` con symlink anidado rechazado,
  rechazos exit `2` sin eco y redacción de valores exactos de
  contraseña/token/cookie), así
  que es evidencia histórica, no verificación del script actual
  (detalle en «Resultado histórico verificado» abajo).
  Para cerrar la puerta: el comando exacto de arriba
  (`npm run build && npm run smoke`) en modo completo sobre el árbol
  congelado, exigiendo `SMOKE OK: 15/15 pasos ok` con exit `0`, y
  registrar esa corrida aquí sustituyendo este estado.

## Qué comprueba

| Paso | Esperado |
|---|---|
| D1 local: migraciones | Aplicadas en el estado temporal aislado |
| D1 local: seed demo (idempotente) | Tenant demo + chequeo $1,200 + admin demo, sin error |
| `wrangler dev` local levanta | Responde `/api/health` con `demo:true`/`env:'demo'` en `127.0.0.1` con puerto libre (inspector en otro puerto libre) y el proceso propio sigue vivo |
| `GET /api/health` | `200 {ok:true, service:'pandito-medical-ai', demo:true}` (`env:'demo'` en modo completo); `demo:true` es obligatorio (ver abajo) |
| `GET /api/public/site?tenant=demo` | Ginecología Integral Gto (`America/Mexico_City`); chequeo ginecológico completo `120000` centavos `MXN` / `40` min (también `featuredService` `$1,200 MXN`), horario lun–vie `16:40–20:40`, contacto humano visible `956 509 1964` (`tel:+529565091964`, también en `clinic.phone`, y `whatsapp`/`whatsappUrl` `https://wa.me/529565091964` solo como enlace de contacto, sin automatización WhatsApp), foto real de la Dra. Blanca Carranza enlazada en `doctors[].photoUrl` y `settings.site.doctorPhotoUrl` (`/images/dra-blanca-carranza-900x1100.webp`) **y servida** como asset `200 image/webp` no vacío, `GET /` `200 text/html` con meta robots `noindex,nofollow` (demo fuera de buscadores, dentro de este mismo paso: el denominador no cambia) y flags honestos `availabilityDemo:true` / `googleMirrorConnected:false` |
| `GET /api/public/availability` | Primer día hábil (desde +2 días, por la anticipación mínima de 120 min) con **exactamente 6 lugares**: `16:40 17:20 18:00 18:40 19:20 20:00` hora `America/Mexico_City`, cada uno de 40 min; cada respuesta declara `availabilityDemo:true` / `googleMirrorConnected:false` (ejemplo demo hasta conectar el espejo de Google) |
| `POST /api/public/appointments` | `201`, status `reserved`, folio y `manageToken` |
| Doble reserva del mismo lugar | `409` con `code:'slot_taken'` (sin sobreventa) |
| `GET /api/public/manage/:token` | La misma cita, `reserved`, con flags demo honestos y contacto visible `956 509 1964` (`whatsappUrl` `https://wa.me/529565091964`, solo contacto humano) |
| `POST /api/public/manage/:token/reschedule` | `200`, misma cita movida al siguiente lugar (`17:20`), `reserved`; el lugar viejo (`16:40`) vuelve a estar libre y quedan 5 lugares |
| `POST /api/public/manage/:token/cancel` | `200 {ok:true}`, status `cancelled` y el día vuelve a 6 lugares |
| `POST /api/auth/login` **sin** `Origin` | `403` con `code:'csrf_forbidden'` |
| `POST /api/auth/login` admin demo **con** `Origin` | `200`, rol `clinic_admin`, cookie de sesión `HttpOnly` |
| `GET /api/admin/dashboard` con cookie | `200`, métricas numéricas, tenant `demo`, servicios activos ≥ 1 |
| `POST /api/auth/logout` | `200 {ok:true}` y la sesión queda revocada: `GET /api/admin/dashboard` con la misma cookie responde `401` |

`GET /api/health` es la primera comprobación de API y actúa como
**puerta demo**: además de `200 {ok:true}` y
`service:'pandito-medical-ai'`, exige `demo:true` exacto. Si el servidor
no es demo (p. ej. `--base-url` apuntando a un servidor local con datos
reales, `demo:false` o ausente), el paso falla ahí mismo, reportando el
`demo`/`env` recibidos, y el smoke se detiene **antes** de consultar
disponibilidad, crear la cita de prueba o intentar el login admin. En
modo completo el propio script fuerza `APP_ENV=demo`/`DEMO_MODE=true`
al levantar `wrangler dev`; la exigencia protege sobre todo el modo
`--base-url`. No hay bandera para saltársela.

La fecha no es fija: busca el primer día hábil con los 6 lugares libres
(salta bloqueos y citas demo sembradas), así el smoke no caduca ni choca
con datos del seed. La paciente de prueba es ficticia y única por corrida
(`smoke-<run>@example.test`, teléfono derivado de la corrida).

### Contexto que el smoke toca (y lo que no verifica)

- **Automations + despacho inmediato, con cero salidas en demo.** Las
  rutas admin, pública y manage, y también DeepSeek, leen
  `settings.automations` del tenant, filtran los jobs de aviso **antes
  del batch** (el aviso apagado ni nace `pending`) y despachan de
  inmediato los vencidos tras el commit; el cron queda como red. En
  demo explícito —o con señales demo contradictorias— el procesador y
  los adaptadores (Resend, Messenger, DeepSeek, Google) registran
  `test_logged`: **cero salidas externas**. El smoke ejercita las rutas
  pública/manage/admin en demo con los secretos de integración vacíos,
  así que cualquier despacho de su cita de prueba queda en adaptador de
  prueba; no ejercita DeepSeek ni Messenger (sin claves) y no prueba
  envíos reales.
- **Service worker v6, fuera del smoke.** `public/sw.js` va en
  `VERSION = 'v6'` (no intercepta `/api/*` ni cachea `/manage/<token>`
  ni `/admin*`). El smoke solo verifica `GET /` con
  `noindex,nofollow` y la foto WebP servida; no registra el SW ni
  verifica su caché, actualización ni modo offline.
- **Sin repo ni despliegue verificados.** Nada de este documento —ni un
  futuro `15/15`— acredita repositorio en GitHub, despliegue en
  Cloudflare, D1/R2 remotos ni dominio: el smoke corre 100 % local
  contra datos demo.

## Seguridad e idempotencia

- **Solo localhost.** `--base-url` rechaza cualquier host que no sea
  `127.0.0.1`/`localhost`/`[::1]` por `http` (exit `2`), y también
  credenciales/ruta/query en la URL y combinaciones con
  `--port`/`--persist-dir`/`--keep` (incluidas las `SMOKE_*`
  equivalentes), que se ignorarían en silencio: el smoke crea y
  cancela citas y entra como admin demo, así que jamás debe apuntar a un
  servidor remoto o de producción ni fingir un estado propio que no usa.
- **`--persist-dir` fuera del proyecto.** Sembrar dentro del repo
  (donde vive `.wrangler/state` con datos de desarrollo) se rechaza
  antes de tocar nada (exit `2`), también si la ruta llega por un
  symlink que apunte de vuelta al repo —incluido el **symlink
  anidado** con subrutas aún inexistentes
  (`/tmp/enlace-al-repo/no-existe/sub`): se resuelven los symlinks del
  ancestro existente **más profundo** y se le reanexa el resto, en vez
  de resolver solo el padre— y también si es home o raíz (demasiado
  amplio); el estado del smoke va en un temporal fuera del árbol. La
  cuenta admin también está acotada: `SMOKE_ADMIN_EMAIL` solo acepta
  cuentas `@demo.panditomedical.ai` del seed, jamás credenciales
  reales por entorno. Los rechazos de uso inseguro salen con exit `2`
  **sin eco** del valor recibido (`--base-url`/correo/argumento
  desconocido: «valor no impreso», por si traían credenciales o datos
  reales), y la salida redacta primero los **valores exactos**
  registrados (contraseña demo usada, manage token, cookie de sesión y
  su valor) y además por patrón manage token en ruta, cookie/
  `Authorization`/`Bearer`, contraseña/hash, claves JSON sensibles y
  asignaciones `*SECRET*`/`*TOKEN*`/`*API_KEY*`/`*PASSWORD*` aunque
  aparezcan en una cola de logs o en un cuerpo de respuesta.
- **Solo demo, comprobado por health.** Localhost no basta: la primera
  comprobación de API exige `demo:true` en `GET /api/health` y aborta
  antes de reservar o entrar como admin si el servidor no es demo. Así
  un `--base-url` a un servidor local con datos reales no recibe citas
  de prueba ni intentos de login demo.
- **Aislado por defecto:** estado D1 temporal propio y puertos libres;
  se puede correr en paralelo con otro `wrangler dev` sin pisarlo.
- **Idempotente:** el seed es `INSERT OR IGNORE`/upsert guardado, la cita
  de prueba se cancela al final (también si un paso posterior falla) y el
  lugar queda libre; repetir el smoke da el mismo resultado.
- **Limpieza también por señales.** `SIGINT` (Ctrl-C) y `SIGTERM` no
  dejan procesos ni estado huérfanos: la primera señal manda (las
  siguientes se ignoran mientras limpia) y dispara la misma limpieza
  idempotente del final normal, en este orden: cancela la cita de
  prueba si existe y aún no está cancelada (timeout 10 s); mata el
  **grupo de procesos** completo de cualquier hijo activo de
  migraciones/seed y de `wrangler dev` (líder + workerd, `SIGTERM`,
  espera 5 s y escala a `SIGKILL` si no salió; si ni así sale, avisa
  `⚠ limpieza`); y borra el estado D1 temporal **solo si lo creó el
  propio script**, verificando que el directorio ya no exista. Nunca apaga
  un servidor ajeno de `--base-url` (aunque sí cancela su cita de
  prueba) ni borra un `--persist-dir` o un estado con `--keep`: en esos
  casos imprime dónde quedó conservado. Al terminar imprime el resumen
  una sola vez como `SMOKE INTERRUMPIDO (SIGINT|SIGTERM): x/15 pasos ok`
  (o `x/12` con `--base-url`, denominador fijo) y sale con `130`
  (`SIGINT`) o `143` (`SIGTERM`), sin disfrazar la interrupción de
  fallo de paso. Si la limpieza misma falla (no pudo cancelar la cita,
  matar `wrangler dev` o borrar el temporal), lo avisa con
  `⚠ limpieza: …` y una corrida por lo demás ok sale con `1` en vez de
  `0`; con señal se conserva el `130`/`143`.
- Sin datos reales, sin secretos: usa la cuenta demo documentada del seed
  (`admin@demo.panditomedical.ai`), que el propio login bloquea si
  `APP_ENV=production` o `DEMO_MODE=false`.
- **Cero envíos externos.** En modo completo el script fuerza vacíos
  **todos** los secretos/identificadores de integración (lista en el
  paso 4 de «Correrlo»: Resend, Meta/Messenger, DeepSeek, Google
  Calendar, Turnstile, `SESSION_SECRET`/`TOKEN_ENCRYPTION_KEY`,
  `APP_BASE_URL`) y no pasa secretos del shell a los hijos `wrangler`
  —ni por prefijos completos de proveedor (`META_`, `GOOGLE_`,
  `RESEND_`, `DEEPSEEK_`, `TURNSTILE_`, `WHATSAPP_`, `CLOUDFLARE_`…)
  ni señales demo (`APP_ENV`/`DEMO_MODE`/`TIMEZONE`) que contradigan el
  `--var` forzado— y el demo explícito manda Resend/Messenger/DeepSeek/
  Google a `test_logged`: aunque admin/pública/manage filtren
  `automations` pre-batch y despachen de inmediato, en demo hay **cero
  salidas**, así que la reserva de prueba no manda correo real, mensaje
  de Messenger ni toca Google Calendar. El teléfono `956 509 1964` solo se verifica
  como contacto humano visible (`tel:`/`wa.me` publicados); la automatización sigue siendo
  Messenger, sin WhatsApp Cloud API ni canal de avisos por WhatsApp.
  La demo además se verifica no indexable: `GET /` debe traer meta
  robots `noindex,nofollow` (retirar solo en producción validada).
  Con `--base-url` esto depende de tu servidor: debe ser demo, y en
  demo explícito los adaptadores tampoco envían de verdad.

## Opciones

```bash
node scripts/smoke-local.mjs --port 8791          # puerto fijo
node scripts/smoke-local.mjs --persist-dir /tmp/mi-estado --keep
                                                  # reusa/conserva el estado D1
node scripts/smoke-local.mjs --base-url http://127.0.0.1:8787
                                                  # contra un dev ya levantado
                                                  # y sembrado (no lo apaga)
node scripts/smoke-local.mjs --help
```

Variables de entorno equivalentes: `SMOKE_PORT`, `SMOKE_BASE_URL`,
`SMOKE_PERSIST_DIR` (fuera del proyecto), `SMOKE_KEEP_STATE=1`, y
`SMOKE_ADMIN_EMAIL` / `SMOKE_ADMIN_PASSWORD` si la cuenta demo cambió en
tu estado local (el correo debe seguir siendo `@demo.panditomedical.ai`;
con `--base-url` no se combinan `SMOKE_PORT`/`SMOKE_PERSIST_DIR`/
`SMOKE_KEEP_STATE`).

Con `--base-url`, el servidor destino debe estar sembrado y en modo demo:
su `GET /api/health` debe devolver `demo:true` o el smoke aborta en ese
paso sin reservar ni entrar como admin (`APP_ENV` distinto de
`production`, `DEMO_MODE` distinto de `false`, sin
`TURNSTILE_SECRET_KEY` o la reserva pedirá token de Turnstile). Su
resumen es sobre denominador fijo `12`: `SMOKE OK: 12/12 pasos ok` es lo
máximo que puede afirmar, y no cierra la puerta completa de 15.

## Equivalente manual

```bash
npm run build
STATE=$(mktemp -d)
./node_modules/.bin/wrangler d1 migrations apply pandito-medical-ai --local --persist-to "$STATE"
./node_modules/.bin/wrangler d1 execute pandito-medical-ai --local --persist-to "$STATE" --file=migrations/seed-demo.sql
./node_modules/.bin/wrangler dev --local --ip 127.0.0.1 --port 8791 --inspector-port 8792 \
  --persist-to "$STATE" --var APP_ENV:demo --var DEMO_MODE:true \
  --var TIMEZONE:America/Mexico_City \
  --var TURNSTILE_SECRET_KEY: --var TURNSTILE_SITE_KEY: \
  --var RESEND_API_KEY: --var RESEND_FROM_EMAIL: \
  --var META_PAGE_ACCESS_TOKEN: --var META_APP_SECRET: \
  --var META_VERIFY_TOKEN: --var META_PAGE_ID: \
  --var DEEPSEEK_API_KEY: --var DEEPSEEK_MODEL: \
  --var GOOGLE_CLIENT_ID: --var GOOGLE_CLIENT_SECRET: \
  --var GOOGLE_REDIRECT_URI: --var TOKEN_ENCRYPTION_KEY: \
  --var SESSION_SECRET: --var APP_BASE_URL:
# en otra terminal:
node scripts/smoke-local.mjs --base-url http://127.0.0.1:8791
```

Ojo: `npm run db:migrate:local` / `npm run db:seed:local` usan el estado
por defecto (`.wrangler/state`); el smoke usa `--persist-to` temporal a
propósito para no pisar ese estado. El equivalente manual tampoco
replica la limpieza de entorno de los hijos (prefijos de proveedor y
señales demo del shell), los rechazos exit `2` sin eco, la guarda de
symlink anidado de `--persist-dir` ni la redacción de valores exactos:
para la puerta manda el script, no este atajo.

## Resultado histórico verificado (2026-12-07, anterior al endurecimiento)

Corrida completa verificada el 2026-12-07 con `npm run smoke`, con el
script **anterior** al endurecimiento de health demo / limpieza por
señales / denominador fijo / contacto y flags demo / reagendar (ese
script tenía 14 pasos; el actual tiene 15): **exit `0`,
`SMOKE OK: 14/14 pasos ok`**. Sin datos reales y sin despliegue: todo
corrió en local contra datos demo/ficticios. Es el antecedente de que
migraciones + seed + API pasaban; **no** verifica el script endurecido
actual, cuya corrida completa sigue pendiente (puerta congelada).

- Preparación ✓: D1 local **temporal y aislada**, migraciones aplicadas
  y seed demo idempotente sin error; `wrangler dev` local levantó y
  respondió en `127.0.0.1` con puerto libre.
- `GET /api/health` ✓: `env=demo`, `demo=true`.
- `GET /api/public/site?tenant=demo` ✓: Ginecología Integral Gto,
  chequeo ginecológico completo de `120000` centavos / `40` min,
  horario lun–vie `16:40–20:40`.
- `GET /api/public/availability` ✓: el 2026-12-09, exactamente **6
  lugares** — `16:40`, `17:20`, `18:00`, `18:40`, `19:20` y `20:00`
  hora `America/Mexico_City`.
- Reserva ✓: `POST /api/public/appointments` creó la cita de prueba en
  status `reserved`; la doble reserva del mismo lugar dio `409` con
  `code:'slot_taken'` (sin sobreventa).
- Manage ✓: la cita se consultó por su token y al cancelarla el día
  volvió a tener los 6 lugares libres.
- Auth ✓: login **sin** `Origin` → `403` con `code:'csrf_forbidden'`;
  login admin demo **con** `Origin` → rol `clinic_admin` y cookie de
  sesión `HttpOnly`; `GET /api/admin/dashboard` con la cookie respondió
  ok y `POST /api/auth/logout` cerró la sesión.

Con esto la puerta quedó **cumplida para aquella versión del script**
(antes estaba pendiente tras el arreglo `instr(...)` del seed, que
resolvió el fallo histórico `LIKE or GLOB pattern too complex`; ver
«Si falla»). El endurecimiento posterior reabrió la puerta: hoy está
**pendiente/congelada** y solo se cierra con una nueva corrida completa
sobre el árbol congelado —`npm run build && npm run smoke`, esperando
`SMOKE OK: 15/15 pasos ok` con exit `0`— registrada en esta sección. Ni
esta corrida histórica ni un `--base-url` `12/12` sustituyen esa
re-corrida.

## Si falla

- **`Falta dist/`** → corre `npm run build`.
- **`No está node_modules/.bin/wrangler`** → corre `npm ci`.
- **El seed falla con `LIKE or GLOB pattern too complex`** → regresión del
  seed en D1/workerd (SQLite de sistema sí lo acepta), no del smoke. Ese
  fue el bug histórico: el `INSERT INTO knowledge_base ... ON CONFLICT
  (id) DO UPDATE ... WHERE ... LIKE '%...%'` de
  `migrations/seed-demo.sql` (la cadena de `OR` con `LIKE` sobre
  `answer`/`title`). **Ya está corregido**: las guardas de texto del seed
  usan `instr(x, 'texto') > 0` (y `instr(...) = 0` donde antes era
  `NOT LIKE`), equivalente para patrones literales y sin disparar el
  límite de complejidad de `LIKE` en D1. Si el error reaparece, es que
  alguien reintrodujo un `LIKE '%...%'` en una guarda del seed: se
  cambia por `instr(...)` y se re-corre la puerta completa de 15 pasos.
  El smoke lo reporta como paso fallido y sale con `1`; no se enmascara
  reescribiendo el seed al vuelo.
- **Exit `2` sin eco del valor** → uso inseguro/inválido rechazado antes
  de tocar nada: `--base-url` no local o combinada con
  `--port`/`--persist-dir`/`--keep`, cuenta admin fuera de
  `@demo.panditomedical.ai`, argumento desconocido o `--persist-dir`
  dentro del proyecto —también vía symlink anidado que resuelve de
  vuelta al repo— o demasiado amplio (home/raíz). El valor recibido no
  se imprime a propósito; corrige el argumento y re-corre.
- **`GET /api/health` falla por `demo` distinto de `true`** → el servidor
  destino no es demo (típico con `--base-url` a un servidor local con
  datos reales). Es la puerta demo haciendo su trabajo: el smoke abortó
  antes de reservar o entrar como admin. Apunta a un servidor demo
  sembrado o corre el modo completo; no hay forma de saltársela.
- **`SMOKE INTERRUMPIDO (SIGINT|SIGTERM): x/15`** → alguien interrumpió la
  corrida (Ctrl-C o `SIGTERM`); la limpieza por señales corrió igual
  (cita de prueba si existía, procesos `wrangler`, temporal propio). No
  es un pase ni un fallo
  de paso: exit `130`/`143` y la puerta sigue pendiente hasta una
  corrida completa sin interrupción.
- **`⚠ limpieza: …`** → la limpieza no pudo cancelar la cita, matar
  `wrangler dev` o borrar el estado temporal; la corrida sale con `1`
  aunque los pasos hayan pasado (con señal, `130`/`143`). Revisa el
  aviso: puede quedar una cita de prueba sin cancelar en el servidor de
  `--base-url`, un proceso `wrangler` vivo o el directorio temporal sin
  borrar. Un `--persist-dir`/`--keep` conservado no es este aviso: el
  script imprime «Estado conservado en: …» a propósito.
- **`GET /` sin `noindex,nofollow` o site/manage sin `wa.me`** → el
  build servido perdió el meta robots de la demo (revisar
  `index.html` y rebuild limpio; no compartir URL indexable de la
  demo) o el seed/settings dejó de declarar el contacto autorizado
  `956 509 1964` (`whatsapp`/`whatsappUrl`); no se «arregla» quitando
  la aserción ni inventando otro número.
- **Login `401`** → el estado no está sembrado o no está en modo demo.
- **Reserva `403 turnstile_required`** → hay `TURNSTILE_SECRET_KEY` en el
  entorno (`.dev.vars`); el modo normal del smoke lo fuerza vacío, pero
  con `--base-url` depende de tu servidor.
- **Availability sin día de 6 lugares** → horario/servicio del seed
  cambiados, o bloqueos/citas ocupando todos los días hábiles de +2 a +30.
