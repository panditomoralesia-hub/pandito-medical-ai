# REVIEW-FINANCE — Estado real de finanzas contra código

> **Corrección de cierre finanzas (2026-12-07, verificada contra el código
> de hoy; manda sobre todo lo demás de este documento):** el cuerpo de
> abajo quedó atrás en estos puntos, ya corregidos en código y **no**
> pendientes: (1) **validación estricta de `POST /payments` cerrada** —
> centavos enteros sin redondeo ni conversión de texto, método/estado/
> dirección inválidos = 400 (ya no se coaccionan a `cash`/`paid`/
> `income`), `paidAt` validado y normalizado a ISO UTC, `category`
> ≤120 y `notes` ≤2000, cita de otra paciente = 422; recepción con
> valores válidos sigue forzada a ingreso pagado de hoy, con valores
> inválidos recibe 400. (2) **Idempotencia en `POST /payments` ya
> existe** en API (header `Idempotency-Key` o body, clave con prefijo
> de tenant, replay 200 sin duplicar, misma clave con datos distintos
> = 409, fail-closed si falta la columna); la UI de finanzas aún no
> manda clave, así que un doble envío desde la vista todavía puede
> duplicar el asiento. Es idempotencia del **registro manual**: sigue
> **sin pasarela ni cobros reales**. (3) La lista devuelve
> **`truncated`** (LIMIT 301, recorte a 300; exactamente 300 no es
> truncado) y la UI lo usa; ya no hay falso positivo al llegar al tope.
> (4) `GET /payments` ya no traga errores con `.catch(() => [])`; el
> hueco de error disfrazado sigue solo en `scalar()` (→ $0) y
> `byMethod` (→ []). (5) `qa-finance` corrido por este frente hoy:
> **34/34 en verde**; las cifras 25/32 del cuerpo son históricas y la
> suite completa se recuenta en el árbol congelado. **Huecos vigentes
> reales:** `pendingCents` mezcla dirección y sin ventana de fecha (con
> doble conteo posible en la tarjeta «Por cobrar»), sin
> PATCH/DELETE/reembolso de pagos, sin export ni filtros en servidor,
> summary solo del mes en curso, finanzas no usa `tenants.timezone`, y
> errores D1 en `scalar()`/`byMethod` aún se disfrazan de $0/vacío.
> Sin repo, sin despliegue y sin URL; finanzas demo sin cobros reales.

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

- **Alcance:** revisión de cierre de finanzas de PANDITO MEDICAL AI contra el
  código actual. Este documento sustituye la versión anterior, que era un
  diseño de export/filtros y ya quedó desactualizada en dos puntos: el corte
  mensual local **ya se corrigió** y los pagos del detalle de paciente **ya
  son solo admin**. El export de finanzas y los filtros en servidor **siguen
  sin existir**.
- **Revisado:** `worker/routes/admin.ts` (dashboard, pacientes, finanzas),
  `worker/auth/middleware.ts`, `src/admin/views/Finance.tsx`,
  `src/admin/views/Patients.tsx`, `src/admin/AdminApp.tsx`, `src/lib/api.ts`,
  `migrations/0001_init.sql`, `migrations/0002_fixes.sql`, `wrangler.jsonc`,
  `tests/qa-finance.test.ts`, `tests/qa-tenant.test.ts`,
  `tests/qa-admin-notifications.test.ts`.
- **Fecha:** 2026-12-07. Solo se actualizó este documento; no se tocó código.
- **Nota de cierre (2026-12-07):** el teléfono de contacto visible
  `956 509 1964` **no afecta finanzas**; **no hay cobros reales** en el
  sistema y **Resend sigue en modo prueba** (cuenta abierta, sin
  `RESEND_API_KEY` cargada ni dominio verificado). Detalle en §7.
- **Verificación:** `qa-finance` (25) + `qa-tenant` (32) en verde, y los 2
  tests dirigidos de corte de mes y pagos por rol en
  `qa-admin-notifications` también en verde.

### Sincronización de cierre (2026-12-07)

- **Finanzas:** dinero en **centavos enteros** y **sin cobros reales**:
  no hay pasarela, checkout ni webhook de pago; `card`/`mercado_pago`
  son solo etiquetas de registro manual (§7).
- **DeepSeek:** cuenta con saldo, pero **sin clave cargada y apagado**
  (`ai-settings.enabled = false`); no está conectado en runtime.
- **Resend:** **sin clave ni dominio verificado** (sin remitente válido),
  en `test_logged`; `reply_to` está **retirado/no usado** hasta
  autorización explícita de Pandito (**no es un pendiente pasarlo**) y el
  correo de contacto nunca es remitente ni `reply_to`. No envía correos
  reales ni comprobantes.
- **Mensajería:** **solo Messenger** automatizado; WhatsApp/teléfono
  `956 509 1964` solo contacto manual, no automatización (§7).
- **Google Calendar:** espejo sobre calendario **`primary` no conectado**;
  freeBusy es **fail-closed** (ante error no toca los bloqueos previos).
  La ocupación real aún no bloquea nada.
- **Huecos reales vigentes (no inventar cierre):** ver la corrección de
  cierre finanzas al inicio de este documento (validación estricta de
  `payments` e idempotencia ya cerradas en código; vigentes:
  `pendingCents`, export y filtros en servidor, PATCH/DELETE/reembolso
  de pagos y errores D1 en `scalar()`/`byMethod` disfrazados de
  $0/vacío).
- **Cierre general:** **smoke 15/15 pendiente** (puerta de 15 pasos no
  ejecutada/aprobada) y **sin repo, sin deploy y sin URL** verificados;
  nada de esto debe afirmarse como entregado en vivo.

---

## 0. Resumen honesto

| Pieza | Estado real hoy |
|---|---|
| Corte mensual | **Corregido:** mes local semiabierto `[1.º 00:00 local, 1.º del mes siguiente 00:00 local)` convertido a UTC, en dashboard, summary y serie de 6 meses |
| Ingresos / egresos / neto del mes | **Existen** en servidor, sobre toda la tabla del tenant (no sobre los 300 cargados): solo `paid`, signo por `direction` |
| Métodos | **Existen** para ingresos del mes (`byMethod` en servidor); no hay desglose de egresos por método |
| Lista de movimientos | Últimos **300** por fecha efectiva descendente, sin paginación ni metadatos de truncamiento en la API; la UI sí avisa al llegar al tope |
| Filtros | Solo en cliente, sobre esos 300 ya cargados. La API no acepta filtros de fecha/tipo/método/estado/búsqueda |
| Export de finanzas | **No existe** (ni endpoint ni botón). El único CSV es el de pacientes, que no sustituye un libro de movimientos |
| Pagos por rol | Admin ve y registra todo; recepción solo registra ingreso pagado y no ve finanzas; doctora no ve ni registra pagos |
| Cobros reales | **No hay pasarela.** `card` y `mercado_pago` son etiquetas de registro manual; nada cobra en línea |
| Teléfono de contacto | `956 509 1964` visible con `wa.me`/`tel:` como contacto manual; **no** crea pagos ni altera totales, métodos, roles o export |
| Resend | **Modo prueba:** cuenta abierta, sin `RESEND_API_KEY` cargada ni dominio verificado; no envía correos reales ni genera movimientos de finanzas |

---

## 1. Corte mensual `America/Mexico_City`

- El servidor calcula el rango con `monthRangeUtc(tz)` en
  `worker/routes/admin.ts`: toma la fecha local con `Intl` en la zona `tz`,
  convierte el día 1 local y el día 1 del mes siguiente a instantes UTC
  (con segunda pasada de offset por DST) y filtra semiabierto
  `>= inicio AND < fin`. Ya no existe el bug anterior de
  `slice(0, 8) + '01T00:00:00.000Z'`, que metía la tarde del último día del
  mes anterior y no tenía cota superior.
- Ejemplo en `America/Mexico_City` (UTC−6 todo el año): diciembre 2026 es
  `[2026-12-01T06:00:00.000Z, 2027-01-01T06:00:00.000Z)`. Un pago a las
  `2026-12-01T05:59:59Z` (30 nov 23:59 local) queda en noviembre; a las
  `06:00:00Z` ya es diciembre. Hay test de servidor que verifica estos
  binds exactos y tests de cliente de la misma frontera
  (`localMonthKey`, `currentMonthRangeKeys`).
- La **fecha del movimiento** es `COALESCE(paid_at, created_at)` en todas
  las sumas y en el orden de la lista. En cliente, `paymentWhen` +
  `localDateKey` usan la misma idea en hora local, nunca el mes UTC.
- La serie `byMonth` ya no agrupa por `substr(...,1,7)` UTC ni avanza en
  pasos de 30.44 días: son los últimos 6 meses locales reales
  (`monthRangeUtc(tz, -5..0)`), cada uno con su rango UTC. Limitación: solo
  trae **ingresos** (`totalCents`); no hay egresos, neto ni por cobrar por
  mes, y el mes en curso (parcial) no viene marcado como parcial.
- **Hueco de zona horaria:** finanzas usa `c.env.TIMEZONE ||
  'America/Mexico_City'` (`wrangler.jsonc` fija `America/Mexico_City`) y el
  cliente usa `TZ = 'America/Mexico_City'` fijo en `src/lib/api.ts`. **No**
  se usa `tenants.timezone`, aunque la columna existe y la agenda sí la usa.
  Hoy coinciden, pero si `TIMEZONE` cambiara, servidor y cliente se
  desincronizan; y para un SaaS multiconsultorio, un tenant en otra zona
  cortaría el mes en la zona del entorno, no en la suya. Un `TIMEZONE`
  inválido además haría lanzar a `Intl` y tumbaría summary/dashboard (500).
- La respuesta de `GET /finance/summary` no incluye mes, rango ni zona
  horaria: la UI asume «mes en curso en CDMX» sin poder verificarlo. El
  dashboard sí devuelve `date` y `timezone`.

## 2. Ingresos, egresos y neto

Todo el dinero son **centavos enteros**; `amount_cents >= 0` en DB y el
signo lo da `direction` (`income`/`expense`, migración 0002). El POST exige
`0 < amountCents <= 10,000,000` ($100,000 MXN) y redondea con `Math.round`.

`GET /api/admin/finance/summary` (solo admin) calcula en SQL sobre **todo**
el tenant, sin el límite de 300 de la lista:

- `collectedThisMonthCents`: ingresos `paid` del mes local.
- `expensesThisMonthCents`: egresos `paid` del mes local (0 si la columna
  `direction` no existiera, es decir, sin migración 0002 no hay egresos y
  todo suma como ingreso).
- `netThisMonthCents = collected − expenses`. Un neto negativo se muestra
  negativo en la UI (`formatCents`), no disfrazado de $0.
- `paymentsThisMonth` y `averageTicketCents`: conteo y ticket promedio solo
  de ingresos `paid` del mes.
- `collectedTotalCents`: ingresos `paid` históricos, sin cota de fecha.
- `expectedThisMonthCents`: **no es caja**, es agenda: suma
  `COALESCE(cita.price_cents, servicio.price_cents, 0)` de citas del mes en
  `confirmed`/`waiting`/`in_consultation`/`completed`.
  `outstandingThisMonthCents = max(0, expected − collected)`.
- Solo `paid` suma a ingresos/egresos/neto. `pending`, `refunded`,
  `cancelled` y `failed` no suman ni restan en el summary.

La UI muestra 4 tarjetas (ingresos, egresos, neto, por cobrar) más la
gráfica de ingresos de 6 meses y el desglose por método. Los totales
**filtrados** de la tabla se calculan en cliente con `summarizePayments`
(misma semántica: solo `paid` suma; pendiente de ingreso aparte) pero solo
sobre los movimientos cargados (§4).

### Inconsistencias y huecos de esta semántica

- **`pendingCents` del servidor sigue mezclando:** suma todo
  `status='pending'` sin filtrar `direction` y sin cota de fecha (histórico
  completo). Un egreso pendiente cuenta como «por cobrar» y un pendiente de
  hace meses infla la tarjeta actual. El cliente, en cambio, solo cuenta
  ingreso pendiente dentro de lo cargado/filtrado: servidor y cliente no
  coinciden.
- **La tarjeta «Por cobrar / pendiente» puede contar doble:** la UI suma
  `outstandingThisMonthCents + pendingCents`. Si un cobro pendiente
  corresponde a una cita contada en `expected`, ese monto ya está dentro de
  `outstanding` (porque aún no está en `collected`) y se vuelve a sumar vía
  `pendingCents`.
- **`paid_at` del admin no se valida:** se guarda el string tal cual y se
  compara lexicográficamente contra instantes UTC ISO. Una fecha sola
  (`2026-12-01`), un offset distinto de `Z` o una fecha inválida pueden
  caer en otro mes en servidor que en cliente (que sí parsea con `Date`), o
  no caer en ningún rango. Un `paid_at` futuro **dentro** del mes en curso
  ya suma hoy, porque el rango cubre el mes completo.
- **No hay forma de corregir un movimiento:** no existen PATCH ni DELETE de
  pagos. Un error de captura solo se «arregla» creando otra fila, y crear
  una fila `refunded` **no** revierte el ingreso `paid` original (no resta
  en ningún total), así que usarla como reembolso deja el neto inflado. El
  modelo de reembolso (¿estado terminal del cobro o egreso
  `category='reembolso'`?) sigue sin decidir ni implementar.
- **Moneda:** el POST siempre escribe `MXN`, pero las sumas no filtran ni
  agrupan por `currency`; una fila vieja en otra moneda se mezclaría en los
  totales MXN sin aviso.
- **`concept` es columna muerta:** existe desde 0002, pero el POST no la
  escribe y el GET no la devuelve. La UI usa `category` como «concepto».
  `category` y `notes` no tienen tope de longitud en servidor (solo el tope
  general de cuerpo de 256 KB).
- **Paciente y cita pueden no corresponder:** el POST valida que
  `appointmentId` y `patientId` existan en el tenant, pero no que la cita
  sea de esa paciente; la lista puede mostrar paciente A con servicio/código
  de la cita de B.
- **Validación estricta `payments`/`settings` en corrección (hueco
  vigente):** `POST /payments` aún coacciona en silencio método/estado/
  dirección inválidos o por rol, redondea el monto, guarda `paid_at` del
  admin sin validar, no topa `category`/`notes` y no exige que la cita
  sea de la paciente (detalle arriba y §3/§5); `PUT /settings/:key` solo
  permite `site`/`faq`/`privacy` con validaciones puntuales de `site`,
  sin esquema estricto completo para todo el JSON. Hasta que esa
  corrección se verifique en código y tests, no afirmar validación
  estricta cerrada.
- **Sin idempotencia:** el POST no escribe `idempotency_key` (aunque la
  columna y su índice único existen); un reintento de red o doble envío
  crea dos movimientos y duplica el ingreso. La auditoría `payment.create`
  existe, pero `audit()` traga sus errores: el alta puede quedar sin rastro
  sin que nadie se entere.

## 3. Métodos de pago

- Allowlist cerrada en DB y en POST: `cash`, `transfer`, `card`,
  `mercado_pago`, `other` (Efectivo, Transferencia, Tarjeta, Mercado Pago,
  Otro). Un método fuera de la lista **no** da error: se convierte en
  silencio a `cash`.
- `byMethod` del summary agrupa los **ingresos `paid` del mes** por método
  con total y conteo; la UI lo ordena de mayor a menor y muestra porcentaje
  de participación. No hay desglose equivalente de egresos por método (solo
  se pueden aislar con el filtro de cliente, sobre lo cargado).
- El helper `byMethodTotals` de cliente está probado pero la vista usa el
  `byMethod` del servidor; no deben divergir si algún día se usa en pantalla.

## 4. Límite de registros (honesto)

- `GET /api/admin/payments` devuelve **máximo 300** movimientos del tenant,
  ordenados por `COALESCE(paid_at, created_at) DESC` (sin desempate por
  `id`, así que empates de fecha pueden ordenarse distinto entre cargas).
  No acepta `limit`, cursor ni filtros, y la respuesta
  `{payments, items}` **no** trae total, `hasMore` ni marca de truncamiento:
  la API sola no permite saber si faltan movimientos.
- La UI lo compensa con honestidad parcial: dice «Filtros sobre los últimos
  N movimientos cargados (la API devuelve hasta 300…)», etiqueta los
  totales como «de los N visibles, de M cargados (máximo 300)» y, si
  llegaron 300, avisa en ámbar que puede haber anteriores no incluidos y que
  los totales filtrados **no** son un reporte completo. El aviso también
  salta si el tenant tiene exactamente 300 en total (falso positivo
  aceptable: dice «puede haber»).
- Lo que **no** está limitado a 300: las tarjetas del mes, `byMethod`,
  `byMonth` y los ingresos del dashboard, porque son agregados SQL sobre
  toda la tabla. La confusión posible es mezclar la tarjeta del mes
  (completa) con el neto filtrado (solo cargados) creyendo que reconcilian.
- El detalle de paciente trae máximo **50** pagos (orden por `created_at`,
  no por fecha efectiva; sin `direction`/`category`) y la UI no avisa del
  tope: con más de 50, la ficha se ve completa sin serlo.
- **Errores disfrazados de cero/vacío (sigue abierto):** `scalar()` traga el
  error de D1 y devuelve 0; `GET /payments` y `byMethod` hacen
  `.catch(() => [])`. Una falla de base de datos se presenta como «$0 / sin
  movimientos», indistinguible de un mes realmente en cero. En finanzas eso
  es el hueco de honestidad más importante que queda.

## 5. Pagos por rol

Todo `/api/admin` exige sesión (`requireAuth`) y `tenantScope`: un usuario
normal jamás cambia de tenant (`?tenantId=` ajeno = 403); `superadmin` pasa
cualquier `requireRole` y opera el tenant de `?tenantId=` o el suyo, y sin
tenant efectivo los handlers responden 400 `tenant_required`.

| Rol | Ver finanzas (lista, summary, vista) | Registrar pago | Qué puede registrar |
|---|---|---|---|
| `superadmin` | ✅ (tenant por `?tenantId=` en API) | ✅ | Todo, como admin |
| `clinic_admin` | ✅ solo su tenant | ✅ | Ingreso/egreso; estados `paid`/`pending`/`refunded`/`cancelled`/`failed` por API (la vista solo ofrece pagado/pendiente); `paid_at` libre sin validar |
| `receptionist` | ❌ 403 y sin vista | ✅ desde la ficha de paciente | Solo ingreso `paid` con fecha de hoy: `direction`, `status` y `paid_at` que mande se **ignoran en silencio** y se fuerzan a ingreso pagado de ahora. Sí elige monto (hasta $100,000), método, categoría y paciente/cita del tenant |
| `doctor` | ❌ 403 y sin vista | ❌ 403 | Nada |
| Sin sesión | 401 | 401 | — |

- La vista Finanzas solo se monta para `clinic_admin`/`superadmin`
  (`AdminApp`), los ingresos del dashboard solo se incluyen si `isAdmin(c)`,
  y el detalle de paciente solo consulta/devuelve `payments[]` para admin
  (para recepción/doctora ni se consulta la tabla; hay test). El hueco T3 de
  la revisión anterior quedó cerrado.
- **Hueco superadmin en UI:** `adminApi.payments()`, `financeSummary()` y
  `createPayment()` no reenvían el `?tenantId=` de la página (el export de
  pacientes sí lo hace). Un superadmin sin tenant propio que abra el panel
  con `?tenantId=` verá Finanzas fallar con 400, y uno con tenant propio
  operaría su tenant aunque la URL pida otro, sin aviso.
- No existe rol «contador» de solo lectura; compartir cifras con un contador
  hoy es captura de pantalla o nada, porque no hay export (§6).

## 6. Export y filtros: huecos

### Export

- **No hay export de finanzas**: ni `GET /finance/export.csv`, ni reporte
  mensual descargable, ni botón en la vista. La UI no inventa uno.
- El único CSV es `GET /api/admin/patients/export.csv` (admin, `LIMIT 5000`
  **silencioso**, BOM + CRLF + comillas + prefijo `'` anti-fórmula solo si
  el primer carácter crudo es `= + - @ \t \r`, auditoría `patients.export`
  que traga errores). No sirve como libro: no trae movimientos, montos ni
  métodos. Si se reutiliza su patrón para finanzas hay que corregir antes:
  truncamiento mudo, variantes de fórmula con espacios/BOM delante o `|`, y
  auditoría no fail-closed. Un libro incompleto que parece completo es peor
  que un error 413 pidiendo acotar fechas.
- Diseño ya acordado en la versión anterior de este documento y aún válido
  cuando se implemente: endpoint admin de detalle CSV con los mismos filtros
  que la lista, rango local convertido a UTC semiabierto, centavos enteros
  con monto con signo (solo `paid` suma al neto), conteo previo con tope y
  error explícito en vez de truncar, rate limit, auditoría previa
  fail-closed y sin teléfono/correo/`provider_payment_id`/`idempotency_key`
  en el archivo.

### Filtros

- La API no acepta filtros: `GET /payments` y `GET /finance/summary`
  **ignoran en silencio** cualquier parámetro que no sea `tenantId`
  (`?from=…&to=…&month=…` no da error ni filtra; el summary siempre es el mes
  en curso y no se puede consultar un mes pasado).
- Los filtros de la vista operan en cliente sobre los 300 cargados:
  desde/hasta por **fecha local** inclusive (con atajos Hoy/Este mes), tipo
  (ingreso/egreso), método, estado y búsqueda de texto en categoría,
  paciente, servicio, código de cita y notas. La búsqueda es
  insensible a mayúsculas pero **no a acentos** («ginecologico» no encuentra
  «ginecológico»). No hay filtro por categoría exacta, paciente/cita,
  rango de monto, moneda ni quién registró.
- Consecuencia: un mes viejo o un periodo con más de 300 movimientos
  posteriores no se puede reportar completo desde la vista, aunque los datos
  estén en D1. El cierre mensual de un mes pasado hoy no tiene ruta: ni
  summary con `month`, ni lista filtrada en servidor, ni export.

## 7. Sin cobros reales; teléfono y Resend no afectan finanzas

- No hay pasarela, checkout, webhook de pago ni llamada a proveedor en el
  flujo de pagos: `provider` y `provider_payment_id` existen en el esquema
  pero el POST nunca los escribe. `card` y `mercado_pago` solo etiquetan
  cómo se cobró fuera del sistema (terminal, transferencia, link externo).
- La reserva pública lo dice tal cual: «Sin pago en línea / Sin pago
  anticipado». Registrar un movimiento en Finanzas o en la ficha de la
  paciente es contabilidad manual posterior al cobro real, no un cobro.
- Por tanto, ningún total de este módulo prueba que el dinero entró a una
  cuenta: prueba que alguien con rol admin/recepción lo registró. Antes de
  cobrar en línea haría falta integración real con webhooks e idempotencia
  (hoy ausente, §2) y reconciliación contra el proveedor.
- **Teléfono de contacto (`956 509 1964`):** es contacto público visible y
  manual (`wa.me`/`tel:`), autorizado el 2026-12-07. No es un método de
  pago, no es automatización ni integración de WhatsApp y no entra al
  registro de pagos: publicarlo o cambiarlo no crea movimientos ni altera
  ingresos, egresos, neto, `byMethod`, `byMonth`, roles ni el (inexistente)
  export de finanzas. Si una paciente contacta por ese número y paga fuera
  del sistema, el cobro sigue siendo externo y solo aparece en finanzas si
  admin/recepción lo registra a mano, con la misma salvedad de arriba.
- **Resend en modo prueba:** la cuenta ya está abierta a nombre de Pandito,
  pero no hay `RESEND_API_KEY` cargada ni dominio verificado (falta también
  `RESEND_FROM_EMAIL` válido), así que el adaptador no envía correos
  reales: confirmaciones/recordatorios quedan en cola/log y **no** son
  comprobantes de pago. Resend tampoco crea ingresos ni egresos en este
  módulo; un costo futuro del servicio solo se reflejaría si alguien lo
  registra como egreso manual. Antes de cualquier correo real hacen falta
  clave por el flujo seguro (nunca por chat ni en el repo), dominio
  verificado (SPF/DKIM/DMARC) y una prueba controlada; hasta entonces no
  debe afirmarse que Resend está conectado ni que se envió un recibo.

## 8. Cobertura de tests y pendientes

Cubierto: helpers de cliente (formato, parseo a centavos, neto, filtros por
fecha local, método, frontera de mes/año en `America/Mexico_City`), roles de
rutas sensibles y coerción recepción (estático), pagos del detalle solo
admin, y binds del corte mensual de servidor.

Sin cubrir: aritmética del summary en servidor (ingresos/egresos/neto,
`pendingCents`, `byMethod`, `expected/outstanding`), comportamiento del POST
por rol en ejecución (coerciones silenciosas, monto, tenant de
paciente/cita), límite de 300 y su aviso, y cualquier export (no existe).

Pendientes en orden sugerido:

1. Validación estricta de `payments`/`settings` (en corrección; coerciones
   silenciosas y `paid_at` sin validar, §2) y errores de D1 visibles
   (500), no $0/vacío disfrazados (§4).
2. `pendingCents` solo ingreso y con la misma ventana que se muestra;
   quitar el doble conteo de la tarjeta «Por cobrar» (§2).
3. Validar/normalizar `paid_at` a ISO UTC en el POST y decidir el modelo de
   reembolso/corrección (PATCH auditado o egreso de reversa) (§2).
4. Filtros en servidor + paginación con metadatos de truncamiento, y
   summary por `month`/rango para cerrar meses pasados (§6).
5. Export CSV de finanzas con los guardas de §6; de paso, el mismo escaper
   anti-fórmula y tope honesto en el export de pacientes.
6. Zona horaria del tenant en finanzas y reenvío de `?tenantId=` en la vista
   para superadmin (§1, §5).
7. Idempotencia en el alta de pagos antes de cualquier cobro real (§2, §7).
