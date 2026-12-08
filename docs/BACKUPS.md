# Respaldos y restauración — PANDITO MEDICAL AI (plan, sin implementar)

> **Estado: plan barato propuesto, nada de esto está implementado ni
> autorizado todavía.** Este documento no crea bucket, Worker, cron,
> token ni claves, no exporta datos y no gasta dinero. Hoy no se afirma
> que exista ningún respaldo automático ni restauración probada; sigue
> siendo un pendiente bloqueante antes de datos reales de pacientes
> (ver `docs/SECURITY-PRIVACY.md`, pendientes #8).
>
> Alcance actual del proyecto: D1 `pandito-medical-ai` (binding `DB`,
> 30 tablas), R2 `pandito-medical-ai-media` (binding `MEDIA`, privado) y
> cron `*/15 * * * *` de notificaciones. La demo no lleva pacientes
> reales; el plan está pensado para cuando los lleve.

## Idea en una línea

Dos capas que se complementan, ambas dentro de Cloudflare y con costo
esperado **$0/mes** en la capa gratuita:

1. **D1 Time Travel** (ya viene activo con D1, sin trabajo): volver la
   base a cualquier minuto de los últimos **7 días en Workers Free**
   (30 en Workers Paid). Sirve para errores recientes: migración mala,
   borrado accidental, escritura corrupta detectada pronto.
2. **Exportación diaria cifrada a un bucket R2 privado separado**:
   copia propia, portable y con retención larga (meses), para cuando
   el error se descubre después de la ventana de Time Travel o se
   pierde la base/cuenta.

No hace falta Workers Paid al inicio: 7 días de Time Travel + copia
diaria propia cubren el arranque. Pagar solo se reconsidera si se
quiere la ventana de 30 días sin depender de la exportación.

## Objetivos (a confirmar por Pandito)

| Métrica | Time Travel | Exportación diaria |
|---|---|---|
| Pérdida máxima de datos (RPO) | ~minutos, dentro de 7 días | Hasta 24 h |
| Tiempo de recuperación (RTO) | Minutos–1 h, manual | 1–4 h, manual y ensayado |
| Retención | 7 días (Free) | Ver retención abajo |
| Costo esperado | Incluido en D1 | $0 dentro de capa gratuita R2 |

## Capa 1 — Time Travel (uso correcto)

- Antes de cada migración o cambio riesgoso en producción, registrar el
  **bookmark** actual con `wrangler d1 time-travel info
  pandito-medical-ai` junto al despliegue (fecha, commit, responsable).
  El bookmark no es un secreto, pero se trata como dato operativo
  interno: no va a GitHub ni a chats públicos.
- Restaurar (`wrangler d1 time-travel restore ... --bookmark=...` o
  `--timestamp=...`) **sobrescribe la base en el sitio y cancela las
  consultas en curso**. Nunca se restaura producción sin autorización
  expresa de Pandito y sin detener antes las escrituras (modo
  mantenimiento / reservas pausadas).
- El comando de restauración imprime el bookmark anterior
  (`previous_bookmark`): guardarlo siempre, es la forma de deshacer la
  propia restauración.
- Time Travel **no** respalda objetos de R2, secretos del Worker,
  código, DNS ni datos de proveedores (Meta, Resend, DeepSeek, Google).
  Eso se cubre en «Qué más hay que poder reconstruir».
- Verificar límites vigentes (ventana por plan, máximo de
  restauraciones) en la documentación oficial de Cloudflare antes de
  la primera restauración real; las cifras de arriba son las conocidas
  al 2026-12-07.

## Capa 2 — Exportación diaria cifrada a R2 privado

### Dónde vive

- Bucket **nuevo y separado**: `pandito-medical-ai-backups`, privado,
  sin dominio público, sin `r2.dev`, sin CORS. **Nunca** en el bucket
  `MEDIA`: ese puede llegar a servir imágenes; el de respaldos jamás
  sirve nada a nadie.
- Clase de almacenamiento **Standard** (la única con capa gratuita:
  10 GB-mes, 1 M operaciones clase A y 10 M clase B al mes por cuenta,
  salida gratis). Infrequent Access no conviene aquí: no tiene capa
  gratuita, cobra recuperación y exige mínimo de 30 días.
- La capa gratuita es **de la cuenta completa** y se comparte con otros
  proyectos de la misma cuenta (p. ej. PANDITO MX): revisar el consumo
  total, no solo el de este bucket, y poner alerta al llegar a ~70 %
  de la capa gratuita.

### Cómo se genera (cuando se autorice implementar)

- Un **Worker dedicado de respaldos**, sin rutas públicas
  (`workers_dev` apagado, sin dominio), con un solo cron diario:
  **09:17 UTC = 03:17 hora de México** (fuera del horario del
  consultorio 16:40–20:40). Separado del Worker principal para que un
  compromiso de la app no arrastre el respaldo, y viceversa.
- El Worker llama a la API oficial de exportación de D1
  (`POST /accounts/{account_id}/d1/database/{database_id}/export`,
  modo polling), descarga el SQL resultante y lo sube cifrado a R2.
  Ojo: **mientras la exportación corre, la base bloquea otras
  peticiones**; por eso va de madrugada y se mide cuánto tarda.
- Credencial: token de API de Cloudflare con el **permiso mínimo** que
  permita exportar esa D1, guardado como secreto del Worker de
  respaldos, rotado cada ~90 días. Nunca en el repo, nunca en chat.
  Si el permiso no se puede acotar a una sola base, eso se documenta
  como riesgo aceptado antes de crear el token.
- Idempotencia: la clave del objeto es determinista por fecha; si el
  respaldo del día ya existe y su manifiesto verifica, el job no
  duplica. Reintentos con espera, máximo acotado, y fallo ruidoso
  (ver alertas).

### Cifrado (la parte que no se negocia)

- El SQL exportado contiene todo: pacientes, citas, hashes de
  contraseñas y tokens cifrados de integraciones. **Jamás sube en
  claro a R2**, aunque el bucket sea privado.
- Cifrado **asimétrico**: el Worker solo conoce la **clave pública**
  (configuración no sensible) y por tanto puede cifrar pero **no
  descifrar**. La **clave privada vive fuera de Cloudflare**, en el
  gestor de contraseñas de Pandito, con una segunda copia sellada
  offline. Si alguien compromete la cuenta de Cloudflare, se lleva
  solo texto cifrado.
- Formato versionado y probado (p. ej. `age`, o híbrido
  X25519 + HKDF-SHA256 + AES-256-GCM por bloques con vectores de
  prueba). Nada de criptografía casera sin revisión: la implementación
  se prueba con datos ficticios antes de tocar datos reales.
- Compresión (gzip) antes de cifrar, para que el tamaño sea mínimo.
- Cada respaldo lleva un **manifiesto** `.json` junto al objeto
  cifrado, sin datos personales: fecha/hora UTC, base, bookmark de
  Time Travel al momento de exportar (`at_bookmark`), versión de
  migraciones aplicada, tamaño, SHA-256 del texto cifrado, id de la
  clave pública usada y conteos agregados por tabla (solo números).
  El manifiesto es lo que permite verificar integridad sin descifrar.

### Nombres de objetos (sin datos personales)

```text
d1/daily/2026/12/pandito-medical-ai-2026-12-08T0917Z.sql.gz.age
d1/daily/2026/12/pandito-medical-ai-2026-12-08T0917Z.manifest.json
d1/weekly/...   (copia del domingo)
d1/monthly/...  (copia del día 1)
```

Nunca nombres de pacientes, consultorios ni correos en las claves.

### Retención (esquema abuelo-padre-hijo, barato)

| Copia | Se guarda | Expira (regla de ciclo de vida R2) |
|---|---|---|
| Diaria | Últimos 30 días | 35 días |
| Semanal (domingo) | 12 semanas | 98 días |
| Mensual (día 1) | 12 meses | 400 días |

- El mismo objeto cifrado se copia a `weekly/` o `monthly/` cuando
  toca (copia dentro de R2, sin descifrar). Las reglas de ciclo de
  vida por prefijo borran solas; también abortar subidas multiparte
  incompletas a los 7 días.
- **Costo estimado:** con un volcado cifrado de 5 MB, el total guardado
  es ~54 copias × 5 MB ≈ 270 MB. Incluso con 100 MB por volcado serían
  ~5.4 GB, aún dentro de los 10 GB-mes gratuitos si el resto de la
  cuenta no los consume. Operaciones: unos cientos al mes, muy por
  debajo del millón gratuito. Salida de datos: gratis en R2.
- **Borrado y derechos ARCO:** un dato borrado de la base viva sigue en
  los respaldos hasta que estos expiran (máximo 400 días). Eso debe
  decirlo el aviso de privacidad revisado, y al restaurar hay que
  **re-aplicar los borrados posteriores** al respaldo (lista de
  tombstones) antes de reabrir. La retención de 12 meses es una
  decisión legal/operativa de Pandito, no solo técnica.

### Alertas de fallo (sin respaldo silencioso)

- Un respaldo que no corre es peor que no tener plan: da falsa
  confianza. El job registra resultado estructurado (solo conteos y
  estado, sin datos personales) y un chequeo diario verifica que el
  manifiesto más reciente tenga **menos de 36 h**; si no, alerta.
- El canal de alerta (correo, Telegram u otro) y el destinatario los
  define Pandito; **ningún envío se activa sin su autorización**, en
  línea con las reglas del proyecto.

## Restauración mensual ensayada (obligatoria)

Un respaldo no probado no es un respaldo. Una vez al mes, en horario
sin operación:

1. Tomar la copia mensual (o la semanal más reciente) y **descifrarla
   en un entorno controlado** con la clave privada. El SQL en claro
   nunca va a GitHub, correo ni chat, y se borra de forma segura al
   terminar.
2. Restaurarla en una **D1 temporal desechable**
   (`pandito-medical-ai-restore-test`), **nunca sobre producción**:
   crear base, importar el SQL (`wrangler d1 execute ... --remote
   --file=...` sobre la temporal) y verificar.
3. Verificaciones mínimas: `PRAGMA integrity_check` y
   `foreign_key_check` limpios; 30 tablas; conteos por tabla iguales
   al manifiesto; migraciones registradas coherentes; unicidad de
   `appointment_slots` intacta; una consulta de aislamiento por tenant
   sin fugas; tiempo total medido (RTO real).
4. Borrar la D1 temporal y el SQL en claro. Registrar evidencia sin
   datos personales: fecha, id del respaldo, hash, resultado,
   duración y responsable.
5. Cada trimestre, además, ensayar Time Travel sobre una base
   desechable con datos ficticios (escribir, bookmark, mutar,
   restaurar, verificar, borrar), porque Time Travel restaura en el
   sitio y no se puede clonar una base a un momento pasado: no se
   ensaya sobre producción.

Si un ensayo falla, se trata como incidente: se corrige el proceso
antes del siguiente respaldo, no se espera al mes siguiente.

## Restauración real (incidente)

1. Decidir capa: error de menos de 7 días → Time Travel al minuto
   previo; error viejo, base perdida o cuenta comprometida →
   exportación cifrada más reciente sana.
2. Pausar escrituras (reservas y panel en mantenimiento) y avisar a
   Pandito. Si hay sospecha de compromiso, **antes de restaurar**
   preservar una copia forense cifrada del estado dañado.
3. Restaurar y guardar el `previous_bookmark` (Time Travel) o el id
   del respaldo usado (exportación).
4. **Endurecer lo resucitado:** una base vieja revive sesiones,
   trabajos de notificación pendientes y citas canceladas después.
   Antes de reabrir: revocar/borrar sesiones, pausar automaciones y
   revisar `notification_jobs` pendientes para no duplicar avisos,
   re-aplicar borrados ARCO posteriores, y si hubo compromiso, rotar
   secretos (`SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY` con su costo
   conocido: las conexiones de Google habría que reconectarlas) y
   credenciales de integraciones.
5. Re-sincronizar el espejo de Google Calendar (freeBusy) y verificar
   disponibilidad contra la agenda real antes de ofrecer horarios.
6. Verificar conteos contra el manifiesto, smoke de lectura, y solo
   entonces reabrir. Registrar qué pasó y cuánto se perdió (RPO real).

## Qué más hay que poder reconstruir (no lo cubre D1)

- **Código y migraciones:** repo privado de GitHub. Los respaldos y
  exportaciones de D1 **nunca** van a GitHub (regla del proyecto).
- **Objetos R2 `MEDIA`:** hoy la foto vive como activo de build; cuando
  haya subidas reales, manifiesto mensual de objetos + copia al bucket
  de respaldos bajo `media/`, con la misma retención mensual.
- **Secretos:** inventario de nombres (sin valores) y procedimiento de
  rotación; los valores viven solo en Cloudflare y en el gestor de
  Pandito. La clave privada de respaldos es el secreto más crítico:
  sin ella, las copias cifradas son irrecuperables.
- **Dominio/DNS y cuentas** (Cloudflare, GitHub, Meta, Resend,
  DeepSeek, Google): acceso con 2FA y mínimo privilegio; perder la
  cuenta de Cloudflare es el escenario que la copia cifrada portable
  sí cubre, siempre que la clave privada esté fuera.

## Qué falta autorizar (decisiones de Pandito)

Nada de esto se hace sin su visto bueno explícito, paso por paso:

1. **Crear el bucket** `pandito-medical-ai-backups` privado y sus
   reglas de ciclo de vida (retención 30 días / 12 semanas / 12 meses
   propuesta arriba, o la que él ajuste).
2. **Suscripción de R2 / método de pago:** verificar si la cuenta ya la
   tiene activa; si crear el bucket pide checkout o método de pago,
   detenerse y pedir autorización (costo esperado $0, pero la capa
   gratuita se comparte con el resto de la cuenta).
3. **Worker dedicado de respaldos + cron diario 03:17** (hora de
   México) y su despliegue; aceptar el bloqueo breve de la base
   durante la exportación nocturna.
4. **Token de API de Cloudflare** de permiso mínimo para exportar la
   D1, cargado como secreto por flujo seguro, con rotación ~90 días.
5. **Par de claves de cifrado:** generar, guardar la privada fuera de
   Cloudflare (custodio y segunda copia offline definidos por él) y
   poner la pública en configuración.
6. **Canal y destinatario de alertas** de fallo de respaldo.
7. **Ensayo mensual:** quién lo corre, dónde se descifra, y autorización
   para crear/borrar la D1 temporal de restauración cada mes.
8. **Antes de pacientes reales:** revisión legal del aviso de
   privacidad incluyendo respaldos, encargados y plazo de expiración
   de copias; revisión de seguridad de la implementación de cifrado; y
   **un ensayo de restauración exitoso registrado**. Sin eso, no se
   afirma respaldo operativo.

## Referencias

- Exportación/importación de D1 y API de exportación: documentación
  oficial de Cloudflare
  (`https://developers.cloudflare.com/d1/best-practices/import-export-data/`
  y `https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/`).
- Time Travel, precios de D1/R2 y capa gratuita: verificar cifras
  vigentes en la documentación oficial de Cloudflare antes de
  implementar; este plan usa las conocidas al 2026-12-07 (Time Travel
  7 días Free / 30 Paid; R2 Standard 10 GB-mes, 1 M clase A y 10 M
  clase B gratuitos por cuenta, salida gratis).
