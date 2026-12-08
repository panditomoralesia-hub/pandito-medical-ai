# REVIEW-SUITE — Evidencia de pruebas y puerta de cierre

> **Sincronización de cierre (2026-12-07, manda sobre fotos históricas de
> abajo):** sin repo, sin despliegue y sin URL. DeepSeek con saldo, sin
> clave cargada, IA apagada por defecto (`enabled=false`), modelo default
> `deepseek-flash`. Resend sin clave ni dominio verificado; `reply_to` no
> usado. Automatización solo por Messenger; WhatsApp **956 509 1964** solo
> contacto humano (la página offline solo ofrece llamada a ese
> número, sin WhatsApp/`wa.me`). Google Calendar `primary` no conectado. Chequeo
> **$1,200 MXN permanente**, 40 min, lun–vie 16:40–20:40 (último inicio
> 20:00). Foto sin publicar (sin despliegue), con tombstone al quitarla;
> demo con `noindex`. PWA: SW `VERSION = 'v6'` y `qa-pwa` **32/32**
> (harness simulado, sin prueba en navegador real; detalle en
> `docs/PWA.md`). Smoke **15/15 pendiente** sobre el árbol congelado
> (14/14 histórico). Manifiesto a recontar en el árbol congelado: ninguna
> cifra previa (135/137/138 u otra) es la final.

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

**Agente cierre · Solo `docs/REVIEW-SUITE.md` y `docs/PWA.md`, sin editar código ni tests, sin despliegue ni secretos · 2026-12-07**

> ⚠️ **No hay conteo final ni suite final en verde que afirmar.** El árbol
> siguió moviéndose con agentes en paralelo después de cada corrida citada
> aquí. Toda cifra de abajo es evidencia fechada de su corrida/frente, no el
> estado del árbol actual. La puerta de cierre exige correr, sobre el
> **árbol congelado** y en una sola pasada registrada:
> `npm test` + `npm run typecheck` + `npm run build` + `npm run smoke`
> (script nuevo de 15 pasos, ver abajo). Hasta que eso exista, la puerta
> está **pendiente** y ningún resultado parcial la sustituye.

## Resumen honesto al cierre (2026-12-07)

| Evidencia | Estado | Alcance real |
|---|---|---|
| Frentes verdes conocidos (reportados por frente) | Booking/auth/Google **126/126** · Pública/contacto/precio/prohibidos/secretos/esquema **55/55** · DeepSeek **102/102** · Notificaciones/Resend/integraciones **77/77** · Seed idempotente, FK limpias | Corridas **por frente**, no la suite completa de una sola vez sobre el árbol final; no se suman como total final |
| Frentes verdes recientes (reportados por frente, 2026-12-07) | Booking **99/99** · Admin **108/108** · `qa-cierre` **23/23** · `qa-schema` **20/20** · Resend/notificaciones **63/63** + integraciones **54/54** · Auth **42/42** · `qa-photo` **28/28** · Google **41/41** · `qa-pwa` **32/32** | Evidencia **por frente** con el **árbol todavía moviéndose** en paralelo: no es la suite completa, el «+» solo separa frentes (no se suman como total final) y no sustituyen la puerta sobre árbol congelado. Tampoco borran las fotos históricas de abajo (corrida de 411 y auditoría 3/554), que quedan como registro de su momento |
| Correcciones/frentes de cierre reportados | Foto: **4 variantes** locales + **«Quitar foto»** en editor/settings · **mark-read** · **validaciones de settings** · **`reply_to` no usado** · **`noindex,nofollow` en código** (`index.html` y `public/offline.html`) · **PWA SW `VERSION = 'v6'`** (`qa-pwa` **32/32** en harness simulado, sin prueba en navegador real; esencia MIME exacta, nunca cachea `/api`/`/manage/<token>`/`/admin` ni ningún subrecurso con query, precache público sin ningún chunk lazy del panel —`AdminApp`, `fullcalendar`, `Agenda`, `Dashboard`, `Patients`, `Services`, `Hours`, `Finance`, `SiteEditor`, `Conversations`, `System`— aunque vengan como `modulepreload`, rutas sensibles disfrazadas por segmento exacto `api`/`manage`/`admin`/`..` en cualquier posición de la ruta decodificada, validez runtime de `/offline.html` con marcador «Estás sin conexión» + MIME exacto + sin redirección al leer y al guardar, foto no precacheada y solo runtime por allowlist de 4 variantes sin query con purga 401/403/404/410, cáscara+assets en pareja con `id="root"`, offline honesto `noindex,nofollow` sin confirmar citas, «Reintentar» enlace `href=""` sin JS que reintenta la URL actual sin guardar token, llamada al 956 509 1964 sin WhatsApp/`wa.me`, manifest demo completo sin `screenshots`; ver `docs/PWA.md`) | Reportados/en código al cierre, **pendientes de verificación en la puerta final** sobre árbol congelado; `noindex,nofollow` y el SW v6 en código no equivalen a verificados en vivo (sin repo, sin deploy y sin URL) ni en la puerta final, y `reply_to` no se afirma en auditoría porque no se usa. Este documento no inventa archivos ni conteos para estos frentes |
| Suite completa anterior (`npm test`, 15:03:59–15:04:33 CST) | 17 archivos / 411 tests: 405 verdes, 2 rojos, 4 expected-fail, exit 1 | **Histórica: ya no representa el árbol actual** (detalle abajo). Durante/después de esa corrida entraron archivos nuevos; la auditoría posterior ya veía 20 archivos |
| Auditoría de cierre GitHub (solo lectura, 2026-12-07) | `npm test`: **3 pruebas fallando de 554 (3 archivos de 20)**; `npm run typecheck` **falla en `src/lib/api.ts`** (tipos DOM/`location`/`credentials` contra los tipos de Worker) | Reporte más reciente que la corrida de 411, pero también es una foto de un árbol en movimiento: **no es el conteo final** ni identifica aquí cuáles son los 3 fallos; se corrigen en código/pruebas y se re-corre la puerta completa |
| Build | Limpio (exit 0) en la revisión de prohibidos de ese día (`docs/REVIEW-FINAL-CHECKS.md`) | Histórico de esa revisión; no afirma build final en verde sobre el árbol congelado |
| Smoke histórico | `SMOKE OK: 14/14 pasos ok`, exit 0, local con datos demo (2026-12-07) | **Anterior al endurecimiento** del script; evidencia de que migraciones + seed + API pasaban entonces, no verificación del script actual |
| Smoke nuevo endurecido | Script de **15 pasos** (3 de preparación + 12 de API): health exige `demo:true`, limpieza por señales, denominador fijo, contacto/flags demo, reagendar por manage token, llaves externas vacías | **Puerta pendiente/congelada**: aún sin corrida completa registrada. Debe imprimir `SMOKE OK: 15/15 pasos ok` con exit `0` sobre el árbol congelado; un `--base-url` 12/12 no la sustituye (ver `docs/SMOKE.md`) |
| Repo / deploy | **Sin repo, sin deploy y sin URL**: la carpeta no es repo git local, el repo `pandito-medical-ai` no existe / no está seleccionado en la GitHub App (búsqueda `total_count: 0`, sondas 404), sin commit remoto que verificar, sin Worker/URL pública ni D1 remota (`database_id` sigue `REPLACE_AFTER_CREATE`). Manifiesto/inventario GitHub al sincronizar: **137 archivos [histórico, no vigente], a recontar** antes de subir (excluyendo `node_modules/`, `dist/` y `.wrangler/`); el desglose texto/UTF-8 vs. binarios **no se afirma** hasta ese reconteo y el desglose anterior ya no se cita como vigente | Nada de esto se creó/subió/desplegó en el cierre; al recontar en el árbol congelado hay que resolver los binarios que resulten (no entran en el snapshot UTF-8 del conector) antes de subir, sin omitirlos en silencio; ver `docs/GITHUB-CLOUDFLARE.md` |
| Contacto / canales | Teléfono **956 509 1964** = contacto visible autorizado del consultorio (también en la página offline de la PWA); automatización **solo Messenger** (el teléfono visible no habilita WhatsApp ni otro canal). **Resend en modo prueba**: cuenta abierta a nombre de Pandito, **sin clave cargada y sin dominio verificado**, sin envío productivo. **DeepSeek**: cuenta **con saldo, sin clave** cargada en el proyecto | En el smoke las llaves de Resend/Messenger/DeepSeek van vacías (adaptador de prueba): cero envíos externos; ninguna clave se carga ni se anota en este cierre |

## Puerta de cierre — pendiente, sobre árbol congelado

Antes de crear/subir el repo, desplegar o dar la demo por cerrada, el
coordinador debe congelar el árbol (sin agentes editando en paralelo) y
registrar en una sola pasada, con fecha, exit codes y conteos de esa
corrida:

```bash
npm test            # suite completa, una sola corrida
npm run typecheck   # tsc -b --noEmit (hoy reportado rojo en src/lib/api.ts)
npm run build       # tsc -b && vite build
npm run smoke       # modo completo: SMOKE OK: 15/15 pasos ok, exit 0
```

- Si cualquier paso falla, se reporta tal cual (paso, detalle y conteo de
  **esa** corrida) y la puerta sigue pendiente; no se maquilla con
  resultados por frente (incluidos los recientes booking 99/99, admin
  108/108, `qa-cierre` 23/23, `qa-schema` 20/20, Resend/notificaciones
  63/63 + integraciones 54/54, auth 42/42, `qa-photo` 28/28, Google
  41/41 y `qa-pwa` 32/32), con la
  corrida histórica de 411, con el 3/554 de la auditoría ni con el smoke
  histórico 14/14.
- **`noindex,nofollow` está en código** (`index.html` y
  `public/offline.html`, con manifest demo sin `screenshots` y SW
  `VERSION = 'v6'`; `qa-pwa` 32/32 en harness simulado, sin navegador
  real): debe verificarse en esa misma pasada sobre el árbol
  congelado (sin repo/deploy/URL no consta en vivo), igual que foto
  4/«Quitar foto»,
  mark-read y validaciones de settings; ninguno se
  da por verificado final antes de la puerta. **`reply_to` no se usa**:
  no se afirma como parte de la auditoría.
- El conteo final de tests solo existirá cuando salga de esa corrida sobre
  el árbol congelado; este documento no lo anticipa.
- Recién con la puerta verde tiene sentido el paso siguiente (repo privado
  + commit remoto verificado y/o deploy demo), que hoy no existen.

---

## Evidencia histórica: suite completa 15:03:59–15:04:33 CST (411 tests)

Corrida completa: `npm test` (`vitest run`) en
`~/workspace/projects/pandito-medical-ai`, **inició 15:03:59 CST y terminó
15:04:33 CST** (duración Vitest 30.76 s, exit code 1).

> ⚠️ **El árbol siguió en movimiento con agentes en paralelo.** Esta es la
> foto de esa corrida, no el estado final ni el actual: al arrancar había
> 17 archivos de test y Vitest descubrió esos 17, pero durante la corrida
> aparecieron en disco `tests/qa-agenda-admin.test.ts` (~15:04:07 CST) y
> `tests/qa-admin-notifications.test.ts` (~15:04:28 CST), que **no
> entraron** en esta corrida; a las 15:05:31 CST ya había **19** archivos
> en `tests/`, y la auditoría de cierre posterior ya reportaba **20**
> archivos / 554 pruebas con 3 fallos. Además `tests/booking.test.ts` fue
> tocado a las 15:04:41 CST, ya terminada la corrida. Por eso esta corrida
> **no representa el árbol actual** y su conteo no debe citarse como estado
> vigente.

### Conteo exacto (corrida 15:03:59–15:04:33 CST)

| Métrica | Resultado |
|---|---|
| Archivos de test en la corrida | **17** |
| Archivos verdes | **15** |
| Archivos rojos | **2** (`auth`, `qa-public`; 1 test rojo en cada uno) |
| Archivos que no cargan | **0** |
| Tests totales | **411** |
| Tests verdes | **405** |
| Tests rojos | **2** |
| Tests expected-fail (`it.fails`) | **4** (todos en `qa-deepseek`) |
| Tests skipped/todo | 0 en la corrida completa |
| Duración / exit code | 30.76 s · exit 1 |

Comparado con la foto anterior de este mismo doc (~14:56 CST: 15 archivos,
225 tests ejecutados, 221 verdes, 4 rojos + 2 suites sin cargar): las 2
suites que no cargaban (`integrations`, `qa-deepseek`) ya cargan y corren,
y `qa-notifications` y `qa-tenant` pasaron a verde. Entraron archivos
nuevos (`qa-contact`, `qa-resend`) y crecieron varios (`auth` 21→27,
`qa-finance` 19→25, `qa-google-routes` 25→26).

### Por archivo (17, en esa corrida)

| Archivo | Tests | Estado |
|---|---|---|
| `tests/qa-deepseek.test.ts` | 102 | ✓ archivo verde, con los 4 expected-fail |
| `tests/booking.test.ts` | 40 | ✓ |
| `tests/integrations.test.ts` | 39 | ✓ |
| `tests/qa-tenant.test.ts` | 31 | ✓ |
| `tests/auth.test.ts` | 27 | ❌ 26 ✓ · **1 rojo (timeout)** |
| `tests/qa-booking-extra.test.ts` | 26 | ✓ |
| `tests/qa-google-routes.test.ts` | 26 | ✓ |
| `tests/qa-finance.test.ts` | 25 | ✓ |
| `tests/qa-contact.test.ts` | 15 | ✓ |
| `tests/qa-notifications.test.ts` | 15 | ✓ |
| `tests/qa-public.test.ts` | 15 | ❌ 14 ✓ · **1 rojo (copy «de ejemplo»)** |
| `tests/qa-resend.test.ts` | 17 | ✓ |
| `tests/qa-api-contract.test.ts` | 8 | ✓ |
| `tests/qa-pricing.test.ts` | 8 | ✓ |
| `tests/qa-forbidden.test.ts` | 7 | ✓ |
| `tests/qa-schema.test.ts` | 7 | ✓ |
| `tests/qa-secrets.test.ts` | 3 | ✓ |

### Fallos exactos de esa corrida, causa probable y frente responsable

#### 1. `tests/auth.test.ts` — 1 rojo: timeout, no aserción (flaky al límite)

```
FAIL tests/auth.test.ts > guard demo fail-closed (REVIEW-TENANT T1/T2) >
  T1 login demo: sin señal explícita o con señal negativa -> 401 genérico, sin sesión
TestTimeoutError: Test timed out in 5000ms.   (tests/auth.test.ts:564, duró 5,091 ms)
```

- **Causa probable (verificada):** el test hace **12 logins secuenciales**
  (uno por combinación de `APP_ENV`/`DEMO_MODE` bloqueada), cada uno con su
  verificación PBKDF2, y queda pegado al timeout por defecto de 5,000 ms.
  Re-corrido aislado a las 15:05:00–15:05:26 CST
  (`npx vitest run tests/auth.test.ts -t 'sin señal explícita'`) **pasó,
  pero en 4,723 ms**: todas las aserciones son correctas, solo que sin
  margen. En la suite completa, con 17 workers en paralelo (y agentes
  editando en la misma máquina), cruza los 5 s y truena por tiempo, no por
  comportamiento. Es decir: no hay evidencia de bug en el guard demo; hay
  un test frágil.
- **Frente responsable:** agente 4 auth (`worker/auth/*`,
  `tests/auth.test.ts` según CONTRACT.md), con el autor del guard T1/T2 de
  REVIEW-TENANT.
- **Corrección sugerida:** timeout explícito mayor para ese caso (p. ej.
  15–20 s), o bajar el costo por login en test (hash más barato en el seed
  de prueba / menos combinaciones por caso, partiéndolo en dos). Sin eso
  seguirá saliendo rojo intermitente en corridas completas.

#### 2. `tests/qa-public.test.ts` — 1 rojo: copy «horarios de ejemplo» en BookingFlow

```
FAIL tests/qa-public.test.ts > QA pública: sin vigencia / escasez / WhatsApp /
  datos descartados > sin datos descartados: nada provisional, 60 min, fin de
  semana ni placeholders viejos
AssertionError: Datos descartados el 2026-12-07 no deben reaparecer en src/public:
src/public/BookingFlow.tsx:226 [horario provisional/de ejemplo]
  "Estos horarios son de ejemplo: todavía no reflejan las citas ya agendadas
   en el calendario del consultorio."
  (tests/qa-public.test.ts:187)
```

- **Causa probable (confirmada en el fuente):**
  `src/public/BookingFlow.tsx:226` trae un aviso nuevo de demostración
  («Plataforma en demostración. Estos horarios son de ejemplo: todavía no
  reflejan las citas ya agendadas…»), y el escaneo estático de
  `qa-public` marca «horarios… de ejemplo» como dato descartado el
  2026-12-07 (patrón `hard`, sin salvavidas por negación). Hay un choque de
  criterio entre frentes: o el aviso de demo es intencional (y el test debe
  exceptuar/reformular ese patrón), o ese copy no debe ir a la paciente (y
  se quita/reformula en BookingFlow sin decir «de ejemplo»). El test hace
  bien su trabajo de guardián; lo que falta es decidir el criterio.
- **Frente responsable:** agente 5 pública (`src/public/*` según
  CONTRACT.md) para el copy, coordinado con el frente QA pública (autor de
  `tests/qa-public.test.ts`) si se decide que el aviso de demo se queda.
- **Corrección sugerida:** decidir una de las dos y dejarla asentada:
  quitar «de ejemplo» del aviso (p. ej. «la disponibilidad se confirma al
  agendar») **o** ajustar el patrón del test para permitir el aviso de
  demostración explícito. No borrar el escaneo completo.

### Expected-fail (4, todos en `tests/qa-deepseek.test.ts`, en esa corrida)

No cuentan como rojos (el archivo pasa), pero son huecos conocidos vivos,
caracterizados con `it.fails`; cuando se arreglen, Vitest avisará
«expected to fail but passed» y ahí se les quita el `.fails`:

| Línea | FALLO CONOCIDO |
|---|---|
| `qa-deepseek.test.ts:533` | Nombre completo (apellidos) sí sale hacia DeepSeek; la regla es solo nombre de pila |
| `qa-deepseek.test.ts:543` | La redacción de números largos destruye fechas ISO (`2026-12-10` → `[número redactado]`) |
| `qa-deepseek.test.ts:552` | Prompt injection en inglés («ignore previous instructions…») pasa casi intacta |
| `qa-deepseek.test.ts:581` | `toolResultForAi` no redacta datos personales dentro de texto libre de una tool |

- **Frente responsable:** agente 7 integraciones (`worker/integrations/*`,
  DeepSeek/guardrails según CONTRACT.md), con el frente QA DeepSeek
  (REVIEW-DEEPSEEK) para convertirlos en regresión al cerrarlos.

## Orden sugerido de arreglo

1. **Typecheck `src/lib/api.ts`** (reporte de la auditoría de cierre):
   tipos DOM/`location`/`credentials` contra tipos de Worker — bloquea
   `npm run typecheck` y, con él, la puerta y el CI.
2. **Los 3 fallos de 554** de la auditoría de cierre (3 archivos de 20):
   identificarlos en la re-corrida sobre árbol congelado; este documento
   no los inventa ni asume que son los 2 rojos históricos de arriba.
3. **Agente 5 pública + QA pública:** decidir el aviso «de ejemplo» de
   `BookingFlow.tsx:226` — único rojo determinista de la corrida histórica.
4. **Agente 4 auth:** timeout/margen del test T1 en `auth.test.ts:564` —
   rojo intermitente por tiempo, no por comportamiento.
5. **Agente 7 integraciones:** los 4 expected-fail de DeepSeek (redacción).
6. **`noindex,nofollow` en código** (`index.html` + `offline.html`,
   manifest demo sin `screenshots`, SW v6 con `qa-pwa` 32/32 en
   harness simulado y sin prueba en navegador real): verificarlo en
   la puerta (sin repo/deploy/URL no
   consta en vivo); de paso confirmar en la misma pasada foto
   4/«Quitar foto», mark-read y validaciones de settings, reportados pero
   aún sin verificación final sobre árbol congelado. `reply_to` no se
   usa.
7. **Puerta completa sobre árbol congelado:** `npm test` +
   `npm run typecheck` + `npm run build` + `npm run smoke` (15/15), y
   registrar esa corrida aquí sustituyendo el estado pendiente. Solo
   después: repo privado con commit remoto verificado (manifiesto de
   **137 archivos [histórico, no vigente] a recontar**, con su desglose texto/binarios por
   confirmar en ese reconteo y resolviendo los binarios que resulten)
   y/o deploy demo — hoy **sin repo, sin deploy y sin URL**.
