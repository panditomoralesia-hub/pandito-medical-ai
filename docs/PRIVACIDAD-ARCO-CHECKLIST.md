# Privacidad operativa / ARCO — checklist de integración

Auditoría 2026-12-15 (agente 6/12). Estado real verificado en código,
sin desplegar y sin PII. Complementa `docs/RETENCION-ARCO.md` (purga)
y `worker/routes/legal.ts` (textos públicos). No inventa RFC ni
domicilio: siguen pendientes de Pandito/revisión legal y **no** se
rellenan con datos supuestos.

## Ya corregido en esta tanda (listo para integrar)

- [x] **Pabbly descrito como sombra, no como puente completo.**
  `legal.ts` (§2, tabla de encargados, términos §4, eliminar-datos):
  Pabbly solo recibe copia entrante en modo sombra si se activa, no
  atiende ni envía respuestas, la plataforma guarda solo metadatos con
  huellas (sin texto ni PSID en claro, ver `webhooks.ts`
  `/pabbly/messenger`), y Zapier sigue siendo la vía vigente. Si Pabbly
  pasa a transporte completo, el aviso debe actualizarse **antes**.
- [x] **Consentimientos con versión del aviso.**
  Nueva única fuente `worker/lib/legal-version.ts`
  (`PRIVACY_NOTICE_VERSION='2026-12-15'`); `legal.ts` deriva de ahí la
  fecha visible y los inserts de `consents` en
  `worker/booking/appointments.ts` (privacy+notifications, cubre
  pública/Messenger/lista de espera) y `worker/routes/admin.ts`
  (notifications, solo si la columna existe) guardan `version`.
  La columna ya existía en `migrations/0001_init.sql`; no hay migración
  nueva. Históricos con `version NULL` **no** se rellenan (no fabricar
  evidencia retroactiva); al atender un ARCO, tratarlos como
  «versión no acreditada».
- [x] Procesadores en el aviso coinciden con lo conectado:
  Cloudflare (D1/R2/Turnstile), Meta, Zapier (transporte actual),
  Pabbly (sombra), DeepSeek (texto redactado), Google Calendar
  (espejo + scopes), Resend. Ningún otro encargado debe activarse sin
  agregarlo antes a la tabla.

## Bloqueos conocidos — NO activar sin cerrar esto

### 1. Purga de retención apagada (correcto, no encender aún)
- `RETENTION_PURGE_ENABLED="false"` en `wrangler.jsonc`: dry-run de
  conteos sin PII + `GET /api/admin/retention/dry-run`. Los plazos
  publicados en `legal.ts` §7 (24/12/6 meses, enlace 7 días) hoy son
  **promesa sin ejecución automática**: mientras la purga siga
  apagada, el vencimiento se atiende manual (ver ARCO abajo) y no debe
  afirmarse borrado automático.
- Para encenderla: revisión legal de plazos/excepciones, varios días
  de conteos dry-run revisados, respaldo + drill de restauración
  (`docs/BACKUPS.md`), cerrar §2 y §3 de este checklist, y autorización
  expresa de Pandito. Procedimiento en `docs/RETENCION-ARCO.md`.

### 2. Espejo Google huérfano al anonimizar
- `retention.ts` anonimiza la cita y pone `google_event_id=NULL`
  **sin borrar el evento espejo en Google** (con nombre/correo/
  teléfono). Al perder el id local ya no hay forma de borrarlo desde
  la plataforma. Lo mismo aplica a una cancelación ARCO manual que
  anonimice sin pasar por la sincronización Google.
- Corrección requerida antes de purga real o de anonimizar en ARCO:
  (a) no anonimizar citas con `google_event_id` no nulo hasta
  confirmar el borrado del espejo (reusar la ruta de borrado de
  `google-calendar.ts`), o (b) cola/tombstone de borrado espejo con
  reintentos y el id guardado hasta confirmar. Si la conexión Google
  está revocada/desconectada, registrar la excepción y decirlo en la
  respuesta ARCO (no prometer borrado en Google).
- El texto público ya condiciona el borrado del espejo a «cuando la
  conexión sigue activa»; mantener esa honestidad.

### 3. Sin legal hold ni tombstones de borrado
- No existe tabla/marca de legal hold: hoy una reclamación abierta se
  protege solo por guardas indirectas (cita futura, pago reciente) y
  criterio manual. Antes de purga real: marca por paciente/cita
  (motivo, quién, desde cuándo, revisión) que `retention.ts` respete
  en todas las categorías, y que el flujo ARCO consulte antes de
  borrar.
- No existen tombstones de supresión: `backup.ts` ya exige
  «reapply_post_backup_deletions_and_tombstones» al restaurar, pero
  no hay registro durable de qué se borró (paciente/cita/conversación)
  para reaplicarlo; restaurar un respaldo resucitaría datos borrados
  por ARCO/retención. Antes de purga real: registro mínimo sin PII
  (tenant, tipo, id/hash del sujeto, fecha, motivo ARCO/retención)
  consultado en restauración y en reingesta (p. ej. webhook repetido
  de Zapier/Meta no debe recrear conversación suprimida).
- Consentimientos y evidencia ARCO no se purgan hoy (correcto hasta
  fijar plazo legal); el aviso promete 24 meses para solicitudes
  ARCO: al fijar el mecanismo, aplicar ese plazo o corregir el texto.

### 4. ARCO manual, sin endpoint (aceptable si se opera así)
No hay endpoint de acceso/cancelación por paciente, a propósito.
Operación mínima obligatoria mientras siga manual:
1. Canal publicado: correo de plataforma y del consultorio en
   `/privacidad` y `/eliminar-datos`. Revisar ambos buzones a diario;
   registrar cada solicitud fuera del repo (folio interno, fecha,
   tenant, derecho, estado) sin pegar PII en GitHub/docs.
2. Acuse ≤2 días hábiles y fondo ≤10 días hábiles como meta interna
   (no sustituye el plazo legal que fije la revisión profesional);
   verificar identidad con el mínimo dato, sin pedir documentos de
   salud ni contraseñas, y sin revelar datos de la cita a terceros.
3. Buscar solo en ese tenant: paciente, citas, lista de espera,
   conversación/PSID, notificaciones, enlace de gestión,
   consentimientos y evento espejo Google. El dry-run de retención
   **no** sustituye esta búsqueda.
4. Antes de borrar/anonimizar: revisar legal hold (§3), cita futura,
   pago abierto/reciente y espejo Google (§2). Borrar primero el
   espejo y propagar a encargados en lo que cada uno permita:
   Meta (herramientas de la página/cuenta), Zapier (historial de
   tareas), Pabbly (historial del flujo sombra, si estuvo activo),
   Resend (supresión/logs), DeepSeek (sin canal de borrado por
   paciente conocido: se mitiga con redacción previa; decirlo así),
   Cloudflare (es la base viva: borrado en D1/R2; respaldos rotan).
5. Responder qué se borró, qué se pidió borrar a terceros, qué quedó
   bloqueado y por qué (obligación legal/fiscal/seguridad), sin
   prometer borrado absoluto en sistemas ajenos. Guardar constancia
   mínima sin PII de más.
6. Rectificación/oposición/revocación: aplicar en la ficha y en
   `consents.revoked_at` cuando aplique; la revocación de avisos debe
   frenar jobs futuros (verificar contra `notifications.ts`).

## Textos públicos / verificación de marca Google
- Google rechazó la marca por privacidad insuficiente (además de
  landing/nombre): el aviso actual ya trae responsable, encargados
  con datos exactos, scopes de Google, uso de datos de Google,
  retención por categoría y ARCO. Antes de reintentar: que landing,
  nombre de la app OAuth y `/privacidad` digan lo mismo (Recepcion
  Medica / Oscar Morales), y que ninguna página prometa lo que §1–§3
  aún no ejecutan (purga automática, borrado espejo incondicional).
- `docs/PAGINAS-LEGALES.md` quedó **desactualizado** frente a
  `legal.ts` (habla de borrador con `noindex`, correo ARCO pendiente
  y encargados sin Zapier/Pabbly, y de no publicar DNS). Actualizarlo
  o marcarlo histórico para que nadie lo use como estado real.
- Pendientes que solo Pandito/revisión legal pueden cerrar (no
  inventar): domicilio de notificaciones, RFC si se publica, plazos
  ARCO/retención definitivos, papel responsable/encargado por
  contrato con cada consultorio, y correo ARCO en dominio propio si
  se quiere dejar el Gmail actual.

## Verificación sugerida al integrar
- `tests/qa-legal.test.ts` (encargados incl. Pabbly sombra, ARCO,
  sin RFC/domicilio inventados) y `tests/qa-retention.test.ts`
  (dry-run, purga apagada) en verde; agregar aserción de que el texto
  Pabbly contiene «modo sombra» y no promete envío de respuestas, y
  de que un consentimiento nuevo guarda `version=PRIVACY_NOTICE_VERSION`.
- No desplegar solo por esta tanda: va con la siguiente oleada
  autorizada; al desplegar, verificar en vivo `/privacidad`,
  `/terminos`, `/eliminar-datos` y que una reserva de prueba deja
  `consents.version` poblada.
