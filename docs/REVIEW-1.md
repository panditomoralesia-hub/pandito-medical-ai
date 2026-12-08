# REVIEW-1 — Revisión arquitectura/integración (agente 1, reemplazo)

> **Sincronización de cierre (2026-12-07, manda sobre fotos históricas de
> abajo):** sin repo, sin despliegue y sin URL. DeepSeek con saldo, sin
> clave cargada, IA apagada por defecto (`enabled=false`), modelo default
> `deepseek-flash`. Resend sin clave ni dominio verificado; `reply_to` no
> usado. Automatización solo por Messenger; WhatsApp **956 509 1964** solo
> contacto humano. Google Calendar `primary` no conectado. Chequeo
> **$1,200 MXN permanente**, 40 min, lun–vie 16:40–20:40 (último inicio
> 20:00). Foto sin publicar (sin despliegue), con tombstone al quitarla;
> demo con `noindex`. Smoke **15/15 pendiente** sobre el árbol congelado
> (14/14 histórico). Manifiesto a recontar en el árbol congelado: ninguna
> cifra previa (135/137/138 u otra) es la final.

**Sincronización de cierre 2026-12-07 (actualización final de este frente):** manda
sobre cualquier foto o cifra anterior de este documento. Los hallazgos
históricos de abajo no se reescriben; toda cifra vieja (manifiesto, suite,
smoke u otra) queda como **histórica, no vigente**. Los puntos de
comportamiento siguientes describen el código actual; su verificación en
la puerta final (smoke 15/15) sigue **pendiente**, así que no son hechos
verificados en despliegue (no hay repo, despliegue ni URL).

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

## Estado de cierre sincronizado (2026-12-07)

Cierre documental: se leyó el código/árbol actual; **no** se corrió suite,
build ni smoke en este cierre y no se desplegó nada. El texto original de
abajo es la foto histórica de las 14:37 CST; donde contradiga esta sección,
manda esta sección.

**Estado común:** DeepSeek con saldo en la cuenta, pero **sin
`DEEPSEEK_API_KEY` cargada** (en prueba/apagado, no conectado). Resend con
cuenta abierta, pero **sin `RESEND_API_KEY` ni dominio verificado** (sin
`RESEND_FROM_EMAIL` válido; en prueba, sin envío real prometido) y
**`reply_to` retirado y no usado**: el correo de contacto no es remitente ni
`reply_to`. Automatización **solo por Messenger**; teléfono/WhatsApp solo
contacto humano visible, sin WhatsApp Cloud API ni avisos por WhatsApp.
Google: la plataforma/D1 es la fuente primaria de verdad y el espejo es
opcional y **no está conectado**; v1 usa solo el calendario **`primary`** de
la cuenta que consienta, sin selector (si la agenda real vive en un
calendario secundario, ese ocupado no bloqueará: verificar antes de
confiar). Foto de la doctora: 4 variantes optimizadas como assets
**locales** de la demo, **sin publicar** (sin despliegue), con
**tombstone** (quitar explícito `''`/`null` = iniciales y el
re-seed no la resucita) y demo con **`noindex,nofollow`** en `index.html`
y en `offline.html`; no afirma foto publicada. Puerta **smoke
15/15 pendiente** sobre el árbol congelado (el 14/14 histórico no la
sustituye). Manifiesto local para GitHub: **137 archivos [histórico, no vigente] = 129 UTF-8 + 8
binarios, a recontar/regenerar sobre el árbol congelado antes de cualquier
push** (no reutilizar el 137 si la carpeta cambió). Hoy **sin repo, sin
deploy y sin URL** verificados.

| # | Estado al cierre | Evidencia / hueco |
|---|---|---|
| 1 Módulos faltantes | ✅ Cerrado en código | Ya existen `worker/routes/public.ts`, `worker/routes/webhooks.ts`, `worker/integrations/cron.ts` y `src/admin/AdminApp.tsx`. La verificación final (suite/typecheck/build/smoke 15/15 sobre árbol congelado) sigue pendiente; no se afirma build verde de este cierre. |
| 2 R2 `MEDIA` sin uso | ⏳ Pendiente | `wrangler.jsonc` sigue declarando `r2_buckets`/`MEDIA` y `Env.MEDIA` sigue requerido; hoy no sirve objetos (la foto está preparada como Static Assets locales, sin publicar por no haber despliegue). Bucket/suscripción R2 no verificados y `database_id` sigue `REPLACE_AFTER_CREATE`: antes de desplegar, quitar el binding o verificar/crear recursos con autorización de Pandito (nada de método de pago sin su OK). |
| 3 PBKDF2 100k vs Free 10 ms | ⏳ Pendiente (parcial) | Siguen 100 000 iteraciones; `needsRehash` ya está cableado al login. Sin deploy no hay medición en Free ni decisión Paid vs compromiso demo; OWASP 600k no está aplicado. |
| 4 Deriva `^` vs lockfile | 🟡 Parcial | `engines` ya está en `package.json`. Siguen rangos `^` (sin pin exacto) y no hay `.nvmrc`; `npm ci` sigue siendo la recomendación, no un hecho verificado aquí. |
| 5 `Env` incompleto | ✅ Cerrado | `worker/lib/types.ts` ya declara Google/`TOKEN_ENCRYPTION_KEY`/`APP_BASE_URL`/`RESEND_FROM_EMAIL`/`META_PAGE_ID`/`DEEPSEEK_MODEL` como opcionales. |
| 6 `/api/admin/meta` + helper CSV | 🟡 Parcial | Helper `patientsExportCsvUrl` ya existe en `src/lib/api.ts`. `GET /api/admin/meta` sigue en código y en uso, pero no aparece documentado en `CONTRACT.md`: documentarlo o quitarlo sigue pendiente. |

Checklist original (§5): módulos y `Env` cerrados; rehash cableado; quedan
R2/D1 antes de deploy, prueba de login en Free/Paid, pin exacto/`.nvmrc` y
documentar `/api/admin/meta`.

Fecha: 2026-12-07 14:37 CST. Alcance: solo lectura + este archivo.
**Foto en curso**: hay agentes trabajando en paralelo (aparecieron archivos durante la
revisión, p. ej. `worker/booking/appointments.ts`, `worker/integrations/google-calendar.ts`,
`docs/DATABASE.md`). Lo marcado "falta" es al momento de la foto; re-verificar al integrar.
No se editó código de otros agentes ni se desplegó nada.

## Resumen ejecutivo

| # | Hallazgo | Severidad |
|---|---|---|
| 1 | Faltan 4 módulos que `worker/index.ts`/`src/App.tsx` importan: build roto hoy | 🔴 P0 (en curso) |
| 2 | Binding R2 `MEDIA` sin uso en código puede bloquear el deploy demo gratis (R2 exige suscripción con método de pago) | 🔴 P0 antes de deploy |
| 3 | PBKDF2 100k iter ≈ 46 ms CPU local vs límite 10 ms Workers Free: login en riesgo de error 1102 | 🟠 P1 |
| 4 | Deriva rango `^` vs lockfile en Vite/Tailwind/FullCalendar/Wrangler/types; lockfile == instalado (bien) | 🟡 P2 |
| 5 | `Env` (lib/types) no declara secretos Google/Resend-from/etc. que sí declara `IntegrationEnv` | 🟡 P2 |
| 6 | Ruta extra `GET /api/admin/meta` no está en CONTRACT; `api.ts` sin helper de `export.csv` | ⚪ menor |

---

## 1. Versiones: package.json vs lockfile vs instalado

Verificado con script (lockfile v3, raíz del lock == package.json, instalado == lock en
**todos** los paquetes directos). La tabla de `docs/RESEARCH.md` §1 es **correcta**.
La deriva es rango declarado → versión resuelta, no lock vs node_modules:

| Paquete | Rango `^` | Lock = instalado | Riesgo |
|---|---|---|---|
| vite | ^8.0.3 | **8.4.1** | salto menor grande; Node ^20.19 o ≥22.12 |
| @vitejs/plugin-react | ^5.0.0 | **5.2.0** | peer vite ^8 ✔ |
| tailwindcss + @tailwindcss/vite | ^4.2.2 | **4.3.5** (ambos iguales ✔) | deben moverse juntos |
| @fullcalendar/* (×6) | ^6.1.15 | **6.1.22** (todos iguales ✔) | peer interno `~6.1.22`: mezclar rompe |
| wrangler | ^4.171.0 | 4.171.1 | Node ≥22.12 |
| @cloudflare/workers-types | ^5.20261203.1 | 5.20261205.1 | deriva por fecha, normal |
| @types/react | ^19.3.0 | 19.3.3 | menor |
| react/react-dom 19.3.1, hono 4.13.23, zod 4.6.7, lucide-react 1.88.0, typescript 5.9.3, vitest 5.1.2 | — | = rango base | sin deriva |

**Pin recomendado (coordinador, único que toca package.json):**
1. Fijar **exacto sin `^`** al menos: `@fullcalendar/*` = 6.1.22 (los seis),
   `tailwindcss`/`@tailwindcss/vite` = 4.3.5, `vite` = 8.4.1, `@vitejs/plugin-react` = 5.2.0,
   `wrangler` = 4.171.1, `@cloudflare/workers-types` = 5.20261205.1.
   Ideal: pin exacto de **todas** las dependencias directas a la versión del lock;
   subir versiones = commit deliberado, no sorpresa de `npm install`.
2. Commitear `package-lock.json` y usar `npm ci` en CI/deploy (nunca `npm install` pelón).
3. Declarar Node: no hay `engines` ni `.nvmrc`. Intersección real de engines:
   vite ^20.19||≥22.12, wrangler ≥22.12, **vitest ^22.12 || ^24 || ≥26 (Node 23 queda fuera)**.
   Recomendado: `"engines": {"node": "^22.12.0 || ^24.0.0"}` + `.nvmrc` con `24`.
   (Esta VM: Node v24.22.1 / npm 10.9.4 ✔.)
4. `zod` y `@fullcalendar/*` están instalados pero **aún sin imports** en src/worker
   (validación hecha a mano en `worker/lib/validate.ts`; admin UI pendiente).
   No es error si el agente 6 usa FullCalendar; si no lo usa, quitar deps en vez de cargarlas.

## 2. Consistencia CONTRACT ↔ docs ↔ código

### 2.1 Imports que el coordinador ya espera (foto 14:37 CST)

| Esperado por | Import | Estado |
|---|---|---|
| `worker/index.ts` | `publicRouter` de `./routes/public` | ❌ **falta archivo** (agente 3) |
| `worker/index.ts` | `authRouter` de `./routes/auth` | ✔ `export const authRouter` |
| `worker/index.ts` | `adminRouter` de `./routes/admin` | ✔ `export const adminRouter` |
| `worker/index.ts` | `webhooksRouter` de `./routes/webhooks` | ❌ **falta archivo** (agente 7) |
| `worker/index.ts` | `processNotificationJobs(env)` de `./integrations/cron` | ❌ **falta archivo** (agente 7) |
| `worker/index.ts` | `Env` de `./lib/types` | ✔ existe (ver §2.3) |
| `src/App.tsx` | `PublicApp` default de `./public/PublicApp` | ✔ default export |
| `src/App.tsx` | `AdminApp` default de `./admin/AdminApp` | ❌ **falta** (`src/admin/` solo tiene `views/` vacío; agente 6) |

→ Hoy `npm run build`/`typecheck` **no pueden pasar**; es estado en curso, no defecto de
diseño. Nombres/exports acordados son claros y los entregados los cumplen. Al cerrar cada
agente, el coordinador debe correr typecheck+tests antes de declarar integración.
Los tests QA (`tests/qa-api-contract.test.ts`) ya exigen exactamente estos 4 routers y
rutas: buen guardián, mantenerlo.

### 2.2 Rutas entregadas vs CONTRACT

- **Auth** ✔ completo: `POST /login`, `POST /logout`, `GET /me`, cookie HttpOnly,
  error genérico, hash señuelo, rate limit 10/15 min IP+email, auditoría.
- **Admin** ✔ completo contra contrato: dashboard, appointments (GET/POST/PATCH/cancel),
  patients (+`export.csv` **antes** de `/:id`, correcto), services CRUD, business-hours,
  blocked-slots, payments, finance/summary, settings/:key GET+PUT, conversations
  (+messages, pause-ai, resume-ai, reply), integrations (+test), automations, templates,
  notification-logs, ai-settings, knowledge-base CRUD. Todo tras `requireAuth`.
  - ⚪ Extra no contratado: `GET /api/admin/meta` — documentarlo en CONTRACT o quitarlo;
    una ruta no documentada tiende a divergir.
- **Pública (cliente)** ✔ `src/lib/api.ts` refleja el contrato 1:1 (site, availability,
  appointments, manage/cancel/reschedule, waitlist; `notifyChannel: email|messenger|both`,
  sin WhatsApp ✔). ⚪ Falta helper para `GET /api/admin/patients/export.csv` (la UI admin
  puede enlazar directo; si lo hace con `<a href>`, la cookie viaja ✔).
- **Sin WhatsApp** ✔ verificado por grep: solo menciones en comentarios de exclusión y tests.
- **Seed/hash** ✔ formato `pbkdf2$100000$saltB64$hashB64` coincide entre CONTRACT,
  `worker/auth/password.ts`, `migrations/seed-demo.sql` (3 usuarios demo) y `docs/DATABASE.md`.
- **Docs** ARCHITECTURE/RESEARCH consistentes con CONTRACT (Messenger+Resend, Google espejo,
  slots 15 min, centavos, demo etiquetada). ARCHITECTURE ya advierte PBKDF2 vs 10 ms y
  deriva de versiones; RESEARCH ya advierte lo de R2. Esta revisión confirma los tres con
  fuentes/medición abajo.

### 2.3 Deriva de tipos Env (P2)

`worker/lib/types.ts` (`Env`, del coordinador según contrato) **no** declara:
`GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`, `APP_BASE_URL`,
`RESEND_FROM_EMAIL`, `META_PAGE_ID`, `DEEPSEEK_MODEL` — que sí declara
`IntegrationEnv` en `worker/integrations/types.ts`. Como son opcionales y el tipado es
estructural, compila; pero el coordinador no tiene la lista completa para
`wrangler secret put` ni para documentar en INTEGRATIONS-SETUP. Acción: agregarlos como
opcionales a `Env` (una sola fuente de verdad) y que `IntegrationEnv` derive de ahí.
Ojo: `TURNSTILE_SITE_KEY` está en `Env` pero no en `wrangler.jsonc` vars (opcional, ok;
documentar que sin ella no hay widget).

## 3. Riesgo R2: puede bloquear el deploy demo gratis 🔴

Verificado en docs oficiales de Cloudflare (consulta 2026-12-07):

1. **R2 exige suscripción**: "You need a Cloudflare account with an R2 subscription…
   Complete the checkout flow to add an R2 subscription"
   (https://developers.cloudflare.com/r2/get-started/).
2. **Checkout exige método de pago**: "A primary payment method is required to purchase
   Cloudflare products and services"
   (https://developers.CloudFlare.com/fundamentals/subscriptions-and-billing/create-billing-profile/).
   Incluso la activación nueva por CLI/MCP (changelog 2025-11-25 en adelante) requiere
   "existing billing profile with a payment method on file"
   (https://developers.cloudflare.com/changelog/post/2026-11-25-activate-pay-as-you-go-cli-mcp/).
   La capa gratis (10 GB-mes, 1M Class A, 10M Class B) **no** evita el checkout.
3. Sin suscripción, crear bucket devuelve **10042 NotEntitled (403)** — "Ensure your account
   has an R2 subscription" (https://developers.cloudflare.com/r2/api/error-codes/).
4. **Auto-provisioning de Wrangler no salva**: solo crea recursos cuando el binding va
   **sin** ID/nombre de bucket (https://developers.cloudflare.com/changelog/2025-10-24-automatic-resource-provisioning/);
   nuestro `wrangler.jsonc` trae `"bucket_name": "pandito-medical-ai-media"`, así que el
   deploy intentará bindear un bucket que debe existir — y crearlo a mano choca con (3)
   si la cuenta no tiene R2 activo. (Si la cuenta de Pandito ya tiene R2 activo por
   PANDITO MX, esto no bloquea; **verificar, no asumir**, y no activar nada sin su OK:
   activar = método de pago de por medio.)
5. Agravante: **`MEDIA` no se usa en ningún código** (grep: solo `worker/lib/types.ts` y
   `wrangler.jsonc`). Es riesgo de deploy a cambio de cero función en la demo.
6. Mismo patrón con D1: `"database_id": "REPLACE_AFTER_CREATE"` bloquea el deploy hasta
   crear la base y pegar el ID (o quitar el ID para auto-provisioning). D1 sí es gratis
   sin método de pago; solo falta el paso operativo.

**Recomendación concreta (coordinador):**
- Para el deploy demo gratis: **quitar el bloque `r2_buckets` de `wrangler.jsonc`** y
  declarar `MEDIA?: R2Bucket` opcional en `Env` (o quitarlo hasta usarlo). Imágenes del
  sitio demo: assets estáticos en `public/` (gratis, ya existe `ASSETS`).
- Re-agregar binding solo cuando (a) exista una función real de subida de imágenes y
  (b) Pandito autorice activar R2 en la cuenta (checkout con método de pago, aunque el
  uso quede en capa gratis). Documentar el paso en INTEGRATIONS-SETUP/README
  (README ya dice "requiere D1/R2 creados": actualizar a "R2 opcional, no requerido en demo").
- Antes del primer deploy: `wrangler r2 bucket list` / revisar suscripción en dashboard
  para saber si la cuenta ya tiene R2; si ya lo tiene y el bucket se crea, el binding
  puede quedarse — pero seguiría sin uso: preferir quitarlo igual (superficie mínima).

## 4. PBKDF2 100k vs CPU 10 ms Workers Free 🟠

Hechos:
- Workers Free: **10 ms CPU por request y por Cron**; espera de I/O (D1/fetch) no cuenta;
  hay "flexibilidad" para excedentes **infrecuentes**, luego **Error 1102**
  (https://developers.cloudflare.com/workers/about/limits). Paid: 30 s default (máx 5 min).
- Medición local en esta VM (OpenSSL, orientativa, no es el edge):
  10k iter ≈ 4 ms · 50k ≈ 27 ms · **100k ≈ 46 ms** · 600k ≈ 254 ms.
  Es decir, **una sola verificación 100k ya es ~4-5× el presupuesto Free completo**,
  antes de contar Hono, rate limit, D1 y sesión. En el edge puede variar, pero no
  plausiblemente bajar a <10 ms.
- El login verifica **siempre** (hash real o señuelo `DUMMY_PASSWORD_HASH`, bien hecho
  contra enumeración) → cada intento, bueno o malo, quema ese CPU. El rate limit
  (10/15 min por IP+email, chequeado **antes** de verificar ✔) acota el abuso por
  identidad, pero rotar emails/IPs convierte el login en palanca de CPU/1102.
- 100k ya está **por debajo** de la recomendación OWASP vigente para PBKDF2-HMAC-SHA256
  (**600,000** iteraciones). Subir a OWASP en Free es inviable (6× peor).
- `needsRehash()` existe en password.ts pero **nadie lo llama** (auth.ts no lo importa):
  hoy no hay ruta de migración de iteraciones al login.

Riesgo honesto: en Free, el login demo puede funcionar "a veces" gracias a la
flexibilidad por excedente infrecuente y empezar a devolver 1102 con uso repetido
(justo en la demo frente a un cliente). No es un riesgo teórico de papel: es el camino
crítico de entrada al admin.

**Mitigación recomendada, en orden:**
1. **Producción/clientes reales: Workers Paid ($5 USD/mes)** — resuelve CPU de login y
   de Cron de una vez; ahí subir PBKDF2 a 600k y cablear rehash-al-login
   (`needsRehash` + `hashPassword` + UPDATE) para migrar hashes sin resetear claves.
   Presupuestarlo como costo fijo del SaaS, no como sorpresa.
2. **Demo en Free (esta entrega)**: mantener 100k (no debilitar en silencio), pero
   **probar el login desplegado en Free con intentos repetidos** (p. ej. 20 logins
   seguidos) y revisar métricas `exceededCpu`/1102 antes de enseñar la demo.
   Si truena, decidir explícitamente entre Paid o la opción 3 — no descubrirlo en vivo.
3. **Solo si se exige Free confiable**: bajar iteraciones de la demo (el formato guarda
   `iter`, la migración es fácil) documentándolo como compromiso demo con contraseñas
   públicas de seed, y/o agregar *pepper* HMAC-SHA256 con secreto de Worker tras el
   PBKDF2 (costo CPU despreciable, sube resistencia offline si se filtra D1 sin el
   secreto; a cambio, rotación del pepper = invalidar hashes: diseñar con versión).
   Bajar a ~10k deja el hash débil para cualquier uso real: prohibido fuera de demo.
4. No mover el hash al cliente ni "pre-hashear" en navegador: no sustituye el KDF en
   servidor y crea pass-the-hash.
5. Mismo presupuesto aplica al **Cron */15** (`processNotificationJobs`, aún sin
   entregar): lotes pequeños por corrida en Free, como ya dice ARCHITECTURE §6.

## 5. Acciones concretas para el coordinador (checklist)

**P0 — antes de declarar integración/deploy demo**
- [ ] Cerrar módulos faltantes con exports exactos: `worker/routes/public.ts`
      (`publicRouter`), `worker/routes/webhooks.ts` (`webhooksRouter`),
      `worker/integrations/cron.ts` (`processNotificationJobs`), `src/admin/AdminApp.tsx`
      (default). Correr `npm run typecheck` + `npm test` + `npm run build`.
- [ ] Quitar `r2_buckets`/`MEDIA` de `wrangler.jsonc` (y `MEDIA?` opcional en `Env`)
      **o** verificar que la cuenta ya tiene R2 activo + crear bucket; no activar
      suscripción/método de pago sin autorización de Pandito.
- [ ] Crear D1 y reemplazar `REPLACE_AFTER_CREATE` (o quitar `database_id` para
      auto-provisioning) antes del primer `wrangler deploy`.

**P1 — antes de enseñar la demo / cualquier cliente**
- [ ] Prueba de login repetido en el deploy Free real; revisar 1102/`exceededCpu`.
      Decidir Paid vs compromiso documentado (ver §4). No bajar iteraciones en silencio.
- [ ] Cablear rehash-al-login (`needsRehash`) para poder subir iteraciones después.

**P2 — higiene**
- [ ] Pin exacto de dependencias directas (mínimo FullCalendar/Tailwind/Vite/Wrangler),
      `npm ci`, `engines` + `.nvmrc` (Node 22.12+/24; evitar 23 por vitest).
- [ ] Completar `Env` con secretos Google/Resend/Meta/DeepSeek-model o derivar
      `IntegrationEnv` de `Env`; documentar lista completa de `wrangler secret put`.
- [ ] Documentar o quitar `GET /api/admin/meta`; helper `export.csv` en `api.ts` si la
      UI admin lo necesita.
- [ ] Actualizar README/INTEGRATIONS-SETUP: R2 opcional en demo, no requisito.

## Fuentes oficiales consultadas
- R2 get started / suscripción: https://developers.cloudflare.com/r2/get-started/
- Método de pago primario: https://developers.CloudFlare.com/fundamentals/subscriptions-and-billing/create-billing-profile/
- Activación CLI/MCP requiere billing profile: https://developers.cloudflare.com/changelog/post/2026-11-25-activate-pay-as-you-go-cli-mcp/
- Error 10042 NotEntitled: https://developers.cloudflare.com/r2/api/error-codes/
- Auto-provisioning Wrangler: https://developers.cloudflare.com/changelog/2025-10-24-automatic-resource-provisioning/
- Límites CPU Workers / 1102: https://developers.cloudflare.com/workers/about/limits
- OWASP PBKDF2-HMAC-SHA256 600k: vía cheat sheet de Password Storage (resumen en RESEARCH/§4)
