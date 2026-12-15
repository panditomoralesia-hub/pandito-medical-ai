# Setup del primer admin real (superadmin)

Ruta única para crear la cuenta de dueño de la plataforma antes de salir
de demo. Sin esto, al apagar la demo las cuentas demo quedan bloqueadas
y nadie podría entrar al panel.

## Qué crea

Exactamente una cuenta fija:

- Correo: `panditomoralesia@gmail.com`
- Nombre: Oscar Javier Morales Carranza
- Rol: `superadmin`, sin tenant propio (`tenant_id NULL`)
- Activa, MFA apagado (el flujo TOTP aún no existe)
- Contraseña: la que Pandito escriba en el formulario (12–256
  caracteres, confirmada), guardada solo como hash PBKDF2 existente

No crea sesión: después se entra por el login normal en `/admin`.

## Cuándo está activa y cuándo inerte

La ruta `GET/POST /api/auth/setup-admin` solo responde si se cumplen
**ambas** condiciones:

1. Existe el secreto `ADMIN_SETUP_TOKEN` utilizable (32+ caracteres
   aleatorios, sin espacios) como Worker Secret.
2. No existe ningún usuario real no-demo en D1. Las cuentas demo del
   seed (`@demo.panditomedical.ai`) no bloquean; cualquier otra sí.

En cualquier otro caso responde **404 genérico**, igual que una ruta
inexistente. En cuanto el superadmin se crea, queda inerte para
siempre aunque el secreto siga cargado: un segundo POST no cambia la
contraseña ni crea otra cuenta.

## Cómo usarlo (orden seguro)

1. Generar un token aleatorio largo (48+ caracteres) fuera del chat y
   cargarlo como Worker Secret `ADMIN_SETUP_TOKEN` en Cloudflare
   (dashboard o `wrangler secret put ADMIN_SETUP_TOKEN`). Nunca pegarlo
   en código, GitHub, URL ni chat.
2. Desplegar el Worker con esta ruta (con Pandito mirando las tarjetas
   de aprobación, como siempre).
3. Abrir en el navegador de Pandito:
   `https://app.recepcionmedica.com/api/auth/setup-admin`
4. Pegar el token en el campo **Código de instalación** y elegir la
   contraseña nueva dos veces. Enviar una sola vez.
5. Verificar el mensaje de éxito y entrar en
   `https://app.recepcionmedica.com/admin` con
   `panditomoralesia@gmail.com` y la contraseña elegida, todavía en
   demo, seleccionando el tenant de Ginecología.
6. **Borrar el secreto `ADMIN_SETUP_TOKEN`** en Cloudflare en cuanto el
   login funcione. La ruta ya quedó inerte, pero el secreto no debe
   seguir existiendo.
7. Solo después de ese login verificado se hace el cambio a producción
   (`APP_ENV=production`, `DEMO_MODE=false`) dentro del paquete de
   salida de demo autorizado.

Alternativa por API: `POST /api/auth/setup-admin` con header
`X-Admin-Setup-Token` y JSON
`{"password": "...", "passwordConfirmation": "..."}`. Es la única
excepción exacta al same-origin de `/api/auth/*`: la página lleva
`Referrer-Policy: no-referrer` y Chrome manda `Origin: null` en el
formulario; el token secreto hace de credencial anti-CSRF.
El token también puede ir como campo POST `setupToken`/`setup_token`.
**Nunca en la URL**: un token en query se rechaza sin procesar.

## Seguridad

- Rate limit: 5 intentos por IP cada 15 minutos.
- Comparación del token en tiempo constante sobre SHA-256.
- INSERT condicional atómico con auditoría en el mismo batch: dos POST
  en paralelo dejan un solo superadmin, con su fila
  `auth.admin_setup_completed` en `audit_logs` (sin contraseña, token ni
  correo en la metadata; IP hasheada).
- Intentos con token o contraseña inválidos se auditan como
  `auth.admin_setup_failed` con solo el motivo.
- Página sin JS, `no-store`, CSP cerrada, `noindex`, sin referrer.
- La contraseña no puede ser el token ni el correo.

## Si algo falla

- **404**: falta el secreto, es menor de 32 caracteres/tiene espacios, o
  ya existe un usuario real. Revisar el nombre exacto del secreto en
  Cloudflare antes de reintentar.
- **401**: token incorrecto. No reintentar a ciegas: el rate limit corta
  a los 5 intentos por IP.
- **400**: contraseña corta, confirmación distinta o token en la URL.
- **503**: D1 no respondió; no se creó nada y reintentar es seguro.
- Si el superadmin ya se creó pero la contraseña se perdió, esta ruta
  **no** sirve para recuperarla: queda inerte a propósito. Habrá que
  hacer un reset administrado en D1 con autorización de Pandito.
