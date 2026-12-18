# Portal privado de resultados

Estado al 2026-12-17: **en construcción**. Código y tests en el repo
(`worker/routes/results.ts`, `migrations/0005_lab_results.sql`,
vista admin «Resultados», `tests/results-portal.test.ts`); **no** dar por
hecho que la migración está aplicada en producción ni que el flujo está
verificado en vivo con una paciente real. Antes de abrirlo, seguir la
lista de verificación del final.

Regla de fondo (acordada con Pandito): laboratorio/consultorio sube el
resultado, se empareja con la paciente, **la doctora aprueba con un
botón** y solo entonces se avisa con liga segura + código. **Inés solo
avisa que está listo; nunca interpreta el resultado ni dice si está bien
o mal.** La explicación es de la doctora o de una persona del consultorio.

## Flujo

```text
Panel (doctora/admin) sube PDF/JPG/PNG
  -> match por nombre de archivo o nombre indicado
       exacto único  -> pending_approval
       ambiguo/nulo  -> pending_match (NUNCA se auto-asigna)
  -> confirmación manual de paciente si hizo falta (match manual)
  -> la DOCTORA ve la vista previa autenticada y aprueba (admin no
     puede abrir el archivo ni aprobar)
  -> aviso: si correo y Messenger (ventana 24 h) están utilizables,
     liga por correo y código por Messenger, SEPARADOS; con un solo
     canal utilizable van juntos en ese canal
  -> paciente abre /resultados#token=... y escribe el código
  -> descarga el archivo desde R2 privado vía Worker (máx. 5 por liga
     y 3 por ventana de 15 min)
  -> si no entra en 3 días: 1 recordatorio (sin liga ni código nuevos)
```

Estados (`lab_results.status`): `pending_match`, `pending_approval`,
`approved`, `revoked`. Emparejamiento (`match_status`): `exact`,
`ambiguous`, `unmatched`, `manual`.

## Endpoints

Admin (sesión + CSRF same-origin, tenant de la sesión; recepción no entra):

| Ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/admin/results` | doctor, clinic_admin | Los 100 más recientes del tenant + `truncated`/`limit` (LIMIT 101: `truncated` solo si hay más de 100; la búsqueda/filtro del panel solo revisa lo cargado). Sin hashes, sin clave R2, correos de candidatas enmascarados; candidatas también con `patientId` ya asignado mientras está pendiente, para corregir antes de aprobar |
| `POST /api/admin/results` | doctor, clinic_admin | Subida multipart `file`, `title?`, `patientName?`, `patientId?` |
| `POST /api/admin/results/:id/match` | doctor, clinic_admin | `{patientId}` confirma paciente (mismo tenant) |
| `GET /api/admin/results/:id/file` | **solo doctor** | Vista previa antes de aprobar (solo `pending_match`/`pending_approval`); nombre genérico, no-store, auditada |
| `POST /api/admin/results/:id/approve` | **solo doctor** | Aprueba, emite token+código y avisa |
| `POST /api/admin/results/:id/resend` | doctor, clinic_admin | Reemite token+código (la liga anterior muere) y reavisa |
| `POST /api/admin/results/:id/revoke` | doctor, clinic_admin | Revoca: borra hashes **y el objeto de R2**; ya no se puede reenviar, hay que subirlo de nuevo |

Público (sin sesión; manda token + código):

| Ruta | Qué hace |
|---|---|
| `GET /resultados` | Página mínima; lee el token del **fragmento** (`#token=`) y lo borra de la barra con `history.replaceState` |
| `POST /api/results/access` | `{token, code}` verifica y devuelve solo metadatos (título, tipo, vencimiento) |
| `POST /api/results/download` | `{token, code}` verifica y sirve el archivo de R2 |

No hay descarga por GET ni token/código en query string: el fragmento no
viaja al servidor ni queda en logs, y el código va en el cuerpo POST.

## Seguridad

- **Archivo**: solo PDF/JPG/PNG validados por *magic bytes* (el tipo
  declarado debe coincidir), máx. 15 MB. Vive en el bucket R2 privado
  `MEDIA` con clave `results/<tenant_id>/<id>.<ext>`; nunca hay URL
  pública ni firmada: solo lo sirve el Worker tras verificar acceso.
  El nombre de descarga es genérico (`resultado.pdf`), sin nombre de la
  paciente.
- **Token**: 32 bytes aleatorios en el fragmento de la liga. En D1 solo
  se guarda `access_token_hash` (SHA-256, único). Vence a los **30 días**
  de emitirse; reenviar rota token y código; revocar borra los hashes.
- **Código**: 6 dígitos. Si la paciente tiene correo y Messenger
  dentro de la ventana de 24 h, la liga va por correo y el código por
  Messenger, en mensajes separados; si un canal falla, el otro rescata
  el acceso (se pierde la separación, no el acceso) y queda en
  auditoría (`channel_split`/`delivery_fallback`). Con un solo canal
  utilizable (sin correo, sin Messenger o fuera de ventana) liga y
  código van juntos en ese canal: separarlos dejaría a la paciente sin
  poder entrar. En D1 solo `access_code_hash` = SHA-256 de
  `result_id:código:access_token_hash`.
- **Descargas**: máximo **5 por liga emitida** (reclamo atómico en el
  `UPDATE`, descargas concurrentes no se pasan) y **3 en ventana de
  15 min** por resultado (log de accesos, `Retry-After`). Reenviar
  emite liga/código nuevos y reinicia el contador; al llegar al
  límite la paciente debe pedir reenvío al consultorio.
- **Metadatos**: JPG se guarda sin segmentos EXIF/XMP/COM y PNG sin
  chunks de texto/EXIF/tiempo (estructura irreconocible = 415, no se
  guarda crudo); tamaño y huella SHA-256 son de la versión limpia. El
  **PDF va tal cual**: su metadata interna (autor/XMP) no se quita en
  este P0 porque reescribirlo sin librería puede corromperlo. En R2
  solo ids internos como custom metadata, nombre genérico y
  `private, no-store`; la lista admin expone huella corta, si el
  archivo ya se borró y descargas restantes, nunca clave R2 ni hashes
  de acceso.
- **Intentos**: código malo suma intento; al **quinto** se bloquea el
  acceso 15 minutos (aunque luego acierte) y queda en
  `lab_result_access_logs` (`failed_code`/`locked`/`download`, IP solo
  como hash). Además hay rate limit por IP en los endpoints públicos.
  Liga vencida/revocada/inexistente responde igual (410), sin distinguir.
- **Aprobación humana**: sin aprobación de la doctora no hay token, ni
  código, ni aviso. Un resultado ambiguo o sin paciente no se puede
  aprobar (409) hasta confirmarlo a mano.
- **`notified` manda**: aprobar/reenviar responde `notified` y el panel
  lo refleja en el toast (si el aviso no salió, aviso ámbar con el
  siguiente paso, nunca «reenviado» a secas). Al emitir liga nueva se
  limpia `notified_at`: solo vuelve si ese aviso sale, así la tarjeta
  no dice «avisado» con la fecha de una liga anterior ya invalidada.
- **Match conservador**: nombre normalizado (sin acentos, sin palabras
  como «resultado/papanicolaou», sin extensión ni dígitos). Exacto y
  único = `exact`; duplicado o parcial fuerte (≥2 tokens y ≥66% del
  nombre) = `ambiguous` con candidatas y **sin asignación**; el resto
  `unmatched`. La confirmación manual valida paciente activa del mismo
  tenant.
- **Aislamiento multi-tenant**: toda consulta admin filtra por el tenant
  de la sesión (lista, match, aprobar, revocar, candidatas); paciente de
  otro consultorio responde 404. El acceso público se resuelve por el
  hash único del token y hereda el tenant de la fila.
- **Cabeceras**: `no-store`, `noindex`, `nosniff`, `no-referrer`,
  `X-Frame-Options: DENY` y CSP estricta con nonce en la página pública.
- **Auditoría**: subida, match, aprobación, reenvío y revocación quedan
  en `audit_logs` sin contenido clínico ni token/código.
- **Inés**: el aviso y el recordatorio son texto fijo
  (`resultNoticeText` / recordatorio en `processResultReminders`): dicen
  que está listo, la vigencia y que la doctora puede explicarlo en
  consulta. Nada de valores, diagnóstico ni «todo bien/mal». Las
  preguntas de resultados por Messenger siguen derivando a humano
  (guardrails existentes); el portal no cambia eso.

## Recordatorio

El cron (`processResultReminders`) manda **un solo** recordatorio cuando
el resultado lleva ≥3 días notificado, sin verse (`viewed_at` se marca al
descargar) y con la liga vigente. El recordatorio **no** incluye liga ni
código nuevos: remite al aviso anterior y ofrece reenvío del consultorio.
Detalle a conocer: `reminder_sent_at` se marca aunque el envío falle o la
paciente no tenga canal, así que un fallo de correo/Messenger ese día
consume el único recordatorio; el reenvío manual desde el panel sigue
disponible.

## Host de la liga

La liga se arma con `APP_BASE_URL` (hoy `https://app.recepcionmedica.com`)
y ese host es el que sirve página y API: el gate por hostname deja pasar
`/resultados` y `/api/results/*` en el host de panel (`app.`) y en la
demo, pero **no** en el dominio de marca ni en el subdominio del
consultorio. No cambiar `APP_BASE_URL` a marca/tenant sin ajustar el
gate, o las ligas nacerían en 404.

## Pendientes / límites conocidos

- Revocar y vencer **borran el objeto de R2** (la fila queda como
  registro con marcador `deleted:<clave>`; vencido se distingue de
  revocado a mano porque conserva `token_expires_at` pasado). El cron
  de 5 min (`cleanupExpiredLabResults`) barre vencidos y reintenta
  borrados fallidos. Consecuencia: vencida/revocada, ya no hay
  reenvío posible; hay que subir el archivo de nuevo. Los pendientes
  de aprobación/emparejamiento **no** se borran solos: su retención
  (ARCO) queda por definir con la política general.
- `POST /api/results/access` verifica sin marcar visto; «visto» =
  descarga. La página pública usa directo `download`.
- Sin canal (sin correo ni Messenger) la aprobación queda `notified:
  false`: hay que entregar liga+código por otra vía segura o corregir los
  datos de la paciente y reenviar. La liga/código no se muestran en el
  panel a propósito.
- Messenger solo avisa dentro de la ventana de 24 h (regla existente del
  transporte); fuera de ventana el aviso útil es el correo.

## Checklist antes de abrirlo a pacientes

1. Aplicar `migrations/0005_lab_results.sql` en la D1 de producción y
   verificar tablas/índices.
2. Confirmar `SESSION_SECRET` cargado como secreto del Worker.
3. Confirmar que el bucket `MEDIA` es privado (sin acceso público ni
   dominio público) y que `APP_BASE_URL` apunta al host `app.`.
4. Cuenta de la doctora con rol `doctor` activa (solo ella aprueba);
   recepción no debe ver la vista.
5. Prueba completa con paciente sintética: subida ambigua → match
   manual → aprobación → correo → código malo ×5 (bloqueo) → reenvío →
   descarga → revocación. Recién entonces, primer resultado real.
6. `npx vitest run tests/results-portal.test.ts
   tests/results-hardening-p0.test.ts` en verde (portal + hardening:
   vista previa doctora, separación de canales con fallback, límite
   de descargas/ventana corta, borrado R2 al revocar/vencer y
   metadatos de imagen).
