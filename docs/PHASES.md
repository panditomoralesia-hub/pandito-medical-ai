# Fases — estado honesto

Actualizado: 2026-12-15 (producción privada con candado).

Leyenda: **Hecho** = código presente y operando en producción privada con
candado solo para Pandito, sin pacientes · **Adaptador** = código presente
pero sin poder operar en ese despliegue (`configured:false`, fail-closed)
· **Falta** = no construido todavía.

**Semántica de estado (sincronizada con `CONTRACT.md`):** en el panel,
**`configured` = puede operar de verdad** con la regla fail-closed de
los motores, no «hay una variable/cuenta»: credencial de puros espacios
o con espacios internos no configura nada, la clave sola de Resend no
configura nada y Google exige sus 4 piezas. Como esa ruta nunca llama a
la API de nadie, el techo es **`configured_not_verified`**, jamás
«conectado» ni envío/conexión/saldo/dominio probados en vivo por el panel.

**Resumen honesto:** producción privada con candado en
https://app.recepcionmedica.com (`APP_ENV=production`, `DEMO_MODE=false`,
`noindex,nofollow`); Messenger solo atiende a Pandito por
`MESSENGER_TEST_PSID` y **ninguna paciente real entra** hasta cerrar
`docs/CHECKLIST-PRODUCCION.md` y que Pandito autorice quitar el candado.
Secretaria **Inés Carranza, secretaria personal de la Dra. Blanca
Carranza** (nombre completo, teléfono WhatsApp/móvil, correo obligatorio, RED MEDICA o particular y recurrente o primera vez antes de
confirmar), Messenger vía **puente Zapier** solo para Ginecologia Integral
Gto (app de Meta en revisión), **Resend activo** (dominio
`citas.recepcionmedica.com` verificado, remitente
`avisos@citas.recepcionmedica.com`) y **Google Calendar conectado**
(bloquean «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL»; OAuth en
Prueba, refresh puede expirar ~2026-12-22). Cron: `*/5` en
`wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar. API: **75 rutas
método+ruta**. La **automatización es solo Messenger + Resend** (nada de
WhatsApp Cloud API). Sin cumplimiento normativo declarado ni cobros
reales; Workers Paid no autorizado.

## Fase 1 — MVP en producción privada con candado (sin pacientes)

| Pieza | Estado | Nota |
| --- | --- | --- |
| Sitio público por slug + reserva en línea | Hecho (candado) | Disponibilidad en servidor, anti-sobreposición atómica con celdas de 5 min `UNIQUE` (candidatos del chequeo cada 40 min), cruzada con bloqueos de Google conectado. `noindex,nofollow` mientras no se abra a pacientes |
| Cancelar/reagendar con enlace personal, lista de espera | Hecho (candado) | Token por cita. El manage público lee el snapshot de `settings.automations` del tenant de la cita, filtra con `notificationJobFilter` antes del batch y despacha de inmediato tras cancelar/reagendar (salvo reagendado no-op); ver Fase 2 |
| Panel: dashboard, agenda/calendario, citas, pacientes, servicios, horarios, bloqueos, editor de sitio, sistema | Hecho (candado) | Roles base y aislamiento por tenant |
| Foto de la doctora + editor/settings | Hecho (candado) | **4 variantes** optimizadas sin EXIF en `public/images/`: `dra-blanca-carranza-900x1100.webp` (~49 KB, principal), `dra-blanca-carranza-720x880.webp` (~35 KB, móvil), `dra-blanca-carranza-900x1100.jpg` (~111 KB, respaldo) y `dra-blanca-carranza-720x880.jpg` (~76 KB, respaldo móvil). La pública las sirve same-origin con `<picture>` (WebP 720/900 + JPG 720/900) cuando la foto configurada es la principal; si falta o falla, cae a iniciales. El editor de sitio edita `settings.site.doctorPhotoUrl` (ruta `/images/…` o URL `https://…`; vacío explícito = sin foto/iniciales) y **no sube archivos**: solo guarda la referencia. Precedencia: `settings.site.doctorPhotoUrl` válido > `doctors.photo_url` > fallback demo solo sin settings/API en el tenant demo; el seed enlaza la principal en ambos campos solo si están vacíos/ausentes, sin pisar una foto puesta por el admin, y trae **tombstone corregido: re-sembrar (re-seed) no resucita** una foto quitada explícitamente (quitar explícito = iniciales). En D1/seed solo va la URL/ruta, nunca binario ni base64, y la foto original/flyer no vive en el árbol. Cobertura en `tests/qa-photo.test.ts`, sin afirmar corrida final. **Consentimiento de uso/publicación por registrar** antes de abrir a pacientes; se ve en la app con `noindex,nofollow`. **R2 es futuro**: el binding `MEDIA` está declarado, pero hoy no hay subida ni servido de objetos ni foto en R2; migrar será implementar eso y apuntar `doctorPhotoUrl` a la URL `https://` servida, sin asumir bucket público |
| Pagos/finanzas internos (centavos enteros) | Hecho (demo) | Registro manual; **sin pasarela, sin cobros reales, sin exportación (export) y sin filtros en servidor** |
| Cron de recordatorios | Hecho (candado) | Solo red de seguridad (`*/5` en `wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar): procesa jobs vencidos que queden `pending`; admin, reserva pública, manage público e Inés leen `settings.automations`, filtran pre-batch y despachan de inmediato tras crear (también tras cancelar/reagendar) por Messenger/Resend activos en la prueba controlada |
| PWA (manifest + service worker v6) | Hecho (candado) | **Service worker v6**; iconos en `public/icons/`; sin push. Verificar versión servida tras cada deploy |
| Seed demo | Hecho | Idempotente (`INSERT OR IGNORE` + upserts guardados), **tombstone de foto corregido (re-seed no resucita la foto quitada)**, FK limpias; datos del primer consultorio reales en tenant demo etiquetado (`is_demo`), resto ficticio etiquetado; usuarios demo a cambiar/eliminar antes de cualquier uso real |
| Correo Resend (confirmación/recordatorios) | **Activo (candado)** | **Cuenta Resend abierta a nombre de Pandito**, dominio `citas.recepcionmedica.com` verificado, clave como secreto y remitente `avisos@citas.recepcionmedica.com`; confirmación/cancelación probadas, recordatorios 24 h/2 h. `reply_to` no se usa y el correo de contacto solo va en cuerpo/contacto, nunca remitente ni `reply_to`; ver Fase 2 |
| Mark-read / validaciones de settings | Hecho (candado) | Sí existe `POST /api/admin/conversations/:id/mark-read`, **idempotente y tenant-scoped**; la UI **no** lo llama y limpia el no leído por `GET /api/admin/conversations/:id/messages` (**excepción documentada**). API: set exacto de **75 rutas método+ruta** en `CONTRACT.md` y `tests/qa-api-contract.test.ts`, incluidos `GET /api/health` y `GET /api/ready` |
| Turnstile en reserva pública | Llaves cargadas (candado) | `configured` exige **ambas** llaves tras recortar, techo `configured_not_verified`, también en demo: es la **única excepción al freno demo**. Hoy ambas están cargadas; falta evidencia de reserva completa superada con Turnstile. Fuera de demo sin ambas llaves, la escritura pública es 503 fail-closed |
| MFA (TOTP) | **No expuesto** | Existe la librería TOTP y las columnas `mfa_secret`/`mfa_enabled`, pero **no hay endpoints de enrolamiento/verificación ni paso MFA en el login** (fail-closed: `mfa_enabled=1` recibe 403 `mfa_not_available`); no prometer MFA hasta completar ese flujo (ver `docs/SECURITY-PRIVACY.md`) |

### Evidencia de pruebas

Cualquier conteo caduca si el árbol cambia: la evidencia vigente es la
corrida sobre el árbol congelado (`npm test`, `npm run build`,
`npm run smoke`) con su salida. Cifras históricas de la demo del
2026-12-07 no prueban el árbol actual.

## Fase 2 — Messenger + Inés (DeepSeek) + Resend + Google espejo: operando con candado

Messenger opera vía **puente Zapier** solo para Ginecologia Integral Gto y
tras el candado `MESSENGER_TEST_PSID`; la app de Meta sigue en revisión y
el webhook directo es legado. La secretaria es **Inés Carranza,
secretaria personal de la Dra. Blanca Carranza**: nombre completo, teléfono WhatsApp/móvil, correo obligatorio, RED MEDICA o particular y recurrente o primera vez antes de confirmar, y requisitos del estudio al confirmar. **Resend activo** y
**Google Calendar conectado** (bloquean «Dra.Blanca Carranza» y
«GINECOLOGIA INTEGRAL»). **Freno demo:** en demo explícita o contradicción
hay **cero salidas externas de Messenger, Resend, DeepSeek y Google**
aunque existieran credenciales (`test_logged`, nunca `sent`/`synced`
fingidos), con **Turnstile como única excepción**. El panel solo llega a
`configured_not_verified`, nunca «conectado» por credenciales.

| Pieza | Estado | Nota |
| --- | --- | --- |
| Messenger (puente Zapier + webhook directo legado) | Operando con candado | Puente verificado en privado solo para Ginecologia Integral Gto; dedupe por `message_id`, cola en D1, respuesta por Catch Hook. App de Meta en revisión; ventana de 24 h sin tags |
| Secretaria Inés Carranza (DeepSeek) + KB + ajustes | Operando con candado | Cuenta a nombre de Pandito, con saldo y clave como secreto; modelo `deepseek-flash` (retirados se normalizan). Sin datos sensibles a DeepSeek, no diagnostica |
| Correo Resend (confirmación/recordatorios) | **Activo (candado)** | **Cuenta Resend abierta a nombre de Pandito**, dominio `citas.recepcionmedica.com` verificado, remitente `avisos@citas.recepcionmedica.com`; correo de contacto `ginecologiaintegralgto@gmail.com` solo en cuerpo/contacto, nunca remitente ni `reply_to`; `reply_to` no se usa |
| Google Calendar espejo opcional | **Conectado (candado)** | Bloquean «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL», espejo a «Dra.Blanca Carranza» (Principal), selección multi-calendario validada en servidor; **D1/plataforma = fuente de verdad**. OAuth en Prueba: refresh puede expirar ~2026-12-22 |
| Turnstile en reserva pública | Llaves cargadas | Ambas llaves para `configured_not_verified`, única excepción al freno demo; falta evidencia de reserva completa superada |
| Automatizaciones y plantillas | Hecho (candado) | **Admin, reserva pública, manage público e Inés leen `settings.automations`, filtran pre-batch y despachan de inmediato**; cron de red (`*/5` en el repo; `*/15` en vivo hasta desplegar). Ojo: el seed del repo aún describe parte del correo como no configurado; re-sembrar sin revisar puede revertir settings vivos |
| WhatsApp (automatización) | **Fuera de alcance** | Orden expresa de Pandito (2026-12-07): **sin WhatsApp Cloud API**, cliente, rutas ni canal de automatización; la **automatización es solo Messenger + Resend** (Resend activo). Excepción de contacto visible: teléfono autorizado `956 509 1964` con enlaces `wa.me`/`tel:` (contacto manual, no automatización) |

## Fase 3 — SaaS: solo cimientos, sin cobros ni apertura a pacientes

| Pieza | Estado | Nota |
| --- | --- | --- |
| Multitenant (esquema + aislamiento por tenant) | Hecho (candado) | Alta de consultorios hoy es manual/seed |
| Tabla de suscripciones | Cimiento | Solo fila demo `trial` en $0; sin lógica de cobro |
| Registro autoservicio de consultorios | Falta | Onboarding, verificación, dominios por tenant |
| Suscripciones y cobro a consultorios | Falta | **Sin pasarela y sin cobros reales**; no activar cobros sin autorización expresa |
| Roles/permisos finos y auditoría avanzada | Parcial | Roles base sí; permisos granulares no |
| Reportes avanzados / exportación contable | Falta | Solo resumen financiero básico; **finanzas sin exportación (export) y sin filtros en servidor** |
| App móvil nativa | Falta | PWA cubre el arranque |
| Expedientes clínicos | Fuera de alcance | No se construye sin revisión legal/clínica |

## Primer consultorio: Ginecología Integral Gto

Datos reales aportados por Pandito desde el 2026-12-07, operando en
producción privada con candado solo para Pandito, sin pacientes. Ojo: el
seed del repo aún trae filas demo etiquetadas y notas viejas de
correo/automatizaciones; re-sembrar sin revisar puede revertir settings
vivos.

- **Dra. Blanca Carranza Sánchez**, Ginecología y Obstetricia. Cédula
  confirmada: Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413.
- **Servicio estrella — Chequeo ginecológico completo: $1,200 MXN.** Precio
  **permanente, sin fecha de término**: no presentarlo como oferta por
  tiempo limitado. Editable en el panel admin (Servicios); si se edita
  ahí, actualizar sitio, KB, FAQ y respuestas de Messenger. Es lo primero
  que debe ofrecer Inés Carranza. Incluye consulta, Papanicolaou,
  ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas,
  detección de cáncer cérvico uterino y detección de cáncer ovárico.
- **Foto real (recibida 2026-12-07):** 4 variantes optimizadas sin EXIF en
  `public/images/`, servidas same-origin en la app con
  `noindex,nofollow`, editables en el editor de sitio (vacío = iniciales;
  el editor no sube archivos). **Consentimiento de uso/publicación por
  registrar** antes de abrir a pacientes. R2 es futuro para la foto.
- **Dirección:** Plaza de la Paz número 20, consultorio 14, segundo
  piso, Col. Centro, Guanajuato, Gto.
- **Horario:** lunes a viernes, primera cita **16:40**, última **20:00**;
  chequeo de **40 minutos** = **6 lugares al día** (16:40, 17:20, 18:00,
  18:40, 19:20, 20:00; la última termina 20:40).
- **Facebook:** página Ginecología Integral Gto, page_id `1121622451045438` (no confundir con la otra página "Ginecologia Integral" `@[username de otra página, descartado]`).
  Messenger opera vía puente Zapier solo para esta página y tras el
  candado; la app de Meta sigue en revisión. Teléfono `956 509 1964`
  autorizado como contacto visible (`wa.me`/`tel:`).
- **Correo de contacto confirmado:** `ginecologiaintegralgto@gmail.com`.
  Puede compartirse como contacto y solo puede ir en el
  **cuerpo/contacto** de un correo: **nunca como remitente ni como
  `reply_to`** (`reply_to` no se usa); el remitente activo es
  `avisos@citas.recepcionmedica.com` en el dominio verificado de Resend.
- **Teléfono de contacto visible autorizado (2026-12-07): `956 509 1964`**, para mostrarse como contacto con enlaces `wa.me`/`tel:`. Es contacto manual visible; **la automatización es solo Messenger + Resend** (Resend activo), sin WhatsApp Cloud API ni integración de WhatsApp.
- **Google Calendar conectado:** espejo opcional, plataforma fuente de
  verdad. Bloquean **Dra.Blanca Carranza** y **GINECOLOGIA INTEGRAL**
  (lun–vie 16:40–20:40; citas de **30 min + 10 de separación** y algunas
  de 40 min; empalme bloquea el candidato completo) y el espejo de
  escritura va a «Dra.Blanca Carranza» (Principal). OAuth en Prueba: refresh puede
  expirar ~2026-12-22; verificar última sincronización antes de prometer
  lugares.

Estado de adaptadores: puente Zapier, Inés Carranza, **Resend activo**,
**Google Calendar conectado** y Turnstile con ambas llaves operan en la
prueba controlada; el panel calcula `configured` como «puede operar de
verdad» con techo `configured_not_verified`. Finanzas sin exportación ni
filtros en servidor ni cobros reales.

**Pendientes antes de abrir a pacientes:** cerrar
`docs/CHECKLIST-PRODUCCION.md` con evidencia (consentimiento de foto,
formas de pago/preparación/resultados por confirmar, aprobación de Meta o
continuidad de Zapier, OAuth de Google fuera de Prueba, evidencia
Turnstile, revisión legal/privacidad, MFA no expuesto) y autorización
expresa de Pandito para quitar el candado. Cron: `*/5` en
`wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar.

## Bloqueantes antes de abrir a pacientes reales

**No abrir a pacientes todavía.** Hoy hay producción privada con candado
solo para Pandito; falta cerrar `docs/CHECKLIST-PRODUCCION.md` con
evidencia y que Pandito autorice quitar `MESSENGER_TEST_PSID`. Bloqueantes
conocidos: consentimiento de foto por registrar, formas de
pago/preparación/resultados por confirmar, aprobación de Meta o
continuidad del puente Zapier, OAuth de Google fuera de Prueba (refresh
puede expirar ~2026-12-22), evidencia de reserva completa con Turnstile,
revisión legal/privacidad (sin cumplimiento normativo declarado),
Workers Paid no autorizado, MFA no expuesto y seed del repo con notas
viejas de correo que puede revertir settings si se re-siembra sin revisar.
Sin cobros reales. **No se promete cumplimiento normativo ni producción
con pacientes reales** hasta completar esa revisión.
