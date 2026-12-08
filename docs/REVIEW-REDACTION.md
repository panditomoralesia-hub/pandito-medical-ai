# REVIEW-REDACTION — Verificación de datos descartados de otra página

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

Cierre actualizado: **2026-12-07 ~16:59 CST** (`America/Mexico_City`,
re-auditoría de este frente; las cifras de abajo son esa foto, no la
cifra final del manifiesto).
Verificaciones anteriores: 2026-12-07 14:58, 15:26 y ~15:55 CST.
Alcance de esta re-auditoría: solo se editó `docs/REVIEW-REDACTION.md`;
el resto fue lectura/grep fuera de
`node_modules/` y `dist/`. No se subió nada a GitHub y no se desplegó:
**sin repo, sin despliegue y sin URL viva**. Los valores descartados no
se reproducen en este documento, ni completos ni por fragmentos.

## Veredicto de cierre

| Chequeo | Resultado |
|---|---|
| Datos de la página descartada en superficies funcionales (`src/`, `worker/`, `migrations/`, `public/`, `index.html`, `wrangler.jsonc`; 71 archivos: 63 de texto + 8 binarios) | **Cero funcional.** Ni username, ni correo descartado, ni otro page_id, ni enlaces `m.me/…` a otra página. |
| Único page_id | **Sí.** Los 12 contextos funcionales `page_id` / `facebookPageId` / `META_PAGE_ID` / `PAGE_ID` / `m.me/<id>` traen solo el correcto y público: `1121622451045438` (Ginecología Integral Gto). Ningún otro page_id. |
| Username descartado | **Cero literal en todo el árbol** (134 archivos de texto en la foto de las ~16:59; a recontar en el árbol congelado). Solo vive fragmentado con `+` como denylist en tests (`tests/qa-cierre-integracion.test.ts:537`, `tests/qa-contact.test.ts:694`, `tests/qa-schema.test.ts:112`), para que un escaneo de texto no lo confunda con contenido vigente. |
| Correo descartado | **Cero en superficies funcionales.** Su parte local solo aparece como denylist en tests: 4 menciones en `tests/qa-public.test.ts`, `tests/qa-contact.test.ts` y `tests/qa-cierre-integracion.test.ts`. No se usa para contactar ni enrutar nada. |
| Correo funcional | El único Gmail en superficies funcionales es el confirmado del consultorio (36 menciones). El resto son dominios demo/ejemplo (`demo.panditomedical.ai`, `ejemplo.com`, `ejemplo.mx`, `correo.com`, `dominio.tld`, `resend.dev`). |
| Teléfonos funcionales | El teléfono autorizado del consultorio es el dominante (64 menciones en formato 3-3-4); los otros 7 son demo/placeholder de pacientes ficticios del seed y el placeholder del formulario, no el teléfono descartado. |
| Marcadores redactados | Solo marcadores sin valor (ver abajo); **ninguno contiene dígitos ni `@`**: no llevan el dato. |
| Secretos | **Cero reales.** Sin archivos `.env`/`.dev.vars`/`.pem`/`.key`/credenciales (solo `.dev.vars.example` con todos los valores vacíos); cero patrones de clave privada, tokens Meta `EAA…`/GitHub/AWS/Google/Slack ni JWT. Los patrones tipo clave que sí aparecen (`sk-…` ×6, `re_…` ×9, `Bearer …` ×2) son solo fixtures falsos en `tests/`, cero en superficies funcionales; el resto son el hash señuelo de password y listas de nombres de variables. |

Es decir: **cero datos descartados funcionales** y, desde este cierre,
también cero literal del username en todo el árbol; las únicas huellas
textuales del correo descartado son guardas de test (denylist). Ya no
queda pendiente de redacción en docs ni en código.

## Método

- Barrido recursivo de **142 archivos** en la foto de las ~16:59 (todo el árbol salvo
  `node_modules/` y `dist/`; no es la cifra final del manifiesto): **134 de texto UTF-8 + 8 binarios**
  (4 PNG de iconos PWA + 4 variantes optimizadas de la foto; decisión
  de binarios para GitHub pendiente, ver `docs/REVIEW-HYGIENE.md` §2).
  Superficies funcionales: 71 archivos (63 de texto + 8 binarios).
- Los valores descartados se buscaron por tipo (username, parte local
  del correo, teléfono y page_id de la otra página, con variantes de
  separadores) contando coincidencias por archivo, **sin imprimir los
  valores** en salidas ni en este documento.
- Inventario independiente de identificadores funcionales: todos los
  contextos de page_id/`m.me/…`, correos por dominio y teléfonos tipo
  MX en superficies funcionales, clasificados como correcto/demo/otro
  sin imprimir valores ajenos.
- Escaneo de secretos por formato conocido y por asignaciones literales
  a nombres `*API_KEY*` / `*SECRET*` / `*TOKEN*`, reportando solo
  archivo y clase, nunca el valor.

## Dónde quedan solo marcadores de redacción

- `[username de otra página, descartado]`, sin valor, en `README.md:363`
  y `docs/PHASES.md:214` (advertencias de «no confundir»), y citado como
  marcador en `docs/REVIEW-FINAL-CHECKS.md:247`.
- Marcadores `<teléfono-descartado>`, `<correo-descartado>`,
  `<username-descartado>` y `<page_id-descartado>` solo como plantilla
  de comando en `docs/REVIEW-8.md:208`.
- `CONTRACT.md` no trae huella de la otra página: su única mención de
  «descartada» (`CONTRACT.md:1141`) es la foto quitada explícitamente
  por el admin (tombstone), no la página descartada.

El page_id y los datos del consultorio correcto (Ginecología Integral
Gto) siguen presentes a propósito en código, seed y docs; no son parte
de lo descartado y no se tocaron. Son dato de negocio: el repo debe ser
privado y su permanencia en él es decisión previa al primer push
(`docs/REVIEW-HYGIENE.md`, veredicto).

## Estado de cierre relacionado (verificado en esta auditoría)

- **Foto original/flyer fuera:** ningún archivo con «flyer» en el nombre
  ni la foto original en el árbol; solo las 4 variantes optimizadas sin
  marcadores EXIF/GPS en `public/images/`.
- **DeepSeek/Resend:** cuentas abiertas a nombre de Pandito, **sin
  claves cargadas** en el árbol (`DEEPSEEK_API_KEY`/`RESEND_API_KEY`
  solo como nombres de variable y fixtures de test); Resend además sin
  dominio verificado. Adaptadores en modo prueba.
- **Demo `noindex`:** `index.html:14` trae `noindex,nofollow` verificado
  en código (a retirar solo en producción validada) y
  `public/offline.html:8` trae `noindex`.
- **Logs/auditoría sin PII:** `console.*` del Worker solo con mensajes
  estáticos, conteos agregados y nombres de error saneados; `audit()`
  sanea acción/ids/metadata (denylist de claves sensibles) y guarda la
  IP solo hasheada. Detalle en `docs/REVIEW-HYGIENE.md` §7.
- **Sin repo/deploy/URL:** no hay `.git` local, `database_id` sigue en
  placeholder en `wrangler.jsonc`, ningún Worker publicado y ninguna
  URL viva que compartir.

## Nota de concurrencia

Otros agentes seguían editando el árbol durante el día (123 archivos a
las 14:58, 130 a las 15:26, 135 = 127 + 8 a las ~15:55, **142 = 134 + 8**
en esta re-auditoría). Este resultado es la foto de las ~16:59 CST y
ninguna de esas cifras es la final del manifiesto. Antes del primer commit/push,
el coordinador debe repetir el barrido sobre el árbol congelado y
confirmar de nuevo: cero datos descartados funcionales, único page_id
`1121622451045438`, marcadores sin valor, sin secretos, foto
original/flyer fuera y la decisión de los 8 binarios tomada con
Pandito, sin omitirlos en silencio.
