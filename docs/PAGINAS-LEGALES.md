# Páginas legales públicas — plan de publicación en recepcionmedica.com

Estado: **preparadas en código, sin publicar producción y sin apuntar DNS.**
Son borrador serio pendiente de revisión legal; no afirman cumplimiento
normativo y no inventan RFC, domicilio ni cédula.

## Rutas listas (worker/routes/legal.ts)

HTML estático servido por el Worker, sin JS ni datos de tenant, legible
para Meta sin cuenta. Accesibles en marca, demo, panel y subdominio de
consultorio; cerradas en `citas.` (solo correo).

| Página | Ruta | URL final prevista |
| --- | --- | --- |
| Aviso de privacidad | `/privacidad` | `https://recepcionmedica.com/privacidad` |
| Términos del servicio | `/terminos` | `https://recepcionmedica.com/terminos` |
| Eliminación de datos | `/eliminar-datos` | `https://recepcionmedica.com/eliminar-datos` |

Contenido: responsable Oscar Morales / Recepcion Medica (proveedor de
tecnología para consultorios), encargados Cloudflare, Meta, Resend,
DeepSeek y Google, derechos ARCO, alcance honesto (sin expediente clínico,
sin urgencias, 911). Mientras sean borrador llevan aviso visible y
`noindex`.

## Antes de publicarlas como definitivas

1. Revisión legal profesional y aprobación del texto final.
2. Completar los `[PENDIENTE]`: domicilio de notificaciones, RFC si se va a
   publicar, plazos de conservación, plazos ARCO, pagos/planes, ley y
   jurisdicción.
3. Activar el correo de privacidad/ARCO (p. ej. buzón en el dominio) y
   ponerlo en las tres páginas; hoy está marcado pendiente a propósito.
4. Retirar el aviso de borrador y el `noindex` solo con el texto aprobado.

## Servirlas en recepcionmedica.com vía Cloudflare (sin ejecutar aún)

El dominio ya está en la cuenta Cloudflare de Pandito con zona activa.
Cuando Pandito autorice apuntar DNS y exista el Worker de producción:

1. En el Worker de producción, agregar Custom Domains (o rutas) para:
   - `recepcionmedica.com` y `www.recepcionmedica.com` → marca + legales.
   - `app.recepcionmedica.com` → panel.
   - `ginecologia.recepcionmedica.com` → consultorio.
   - `citas.recepcionmedica.com` **sin** ruta web: solo correo (Resend).
2. Equivalente en `wrangler.jsonc` del entorno de producción (no aplicar
   en la demo):

   ```jsonc
   "routes": [
     { "pattern": "recepcionmedica.com", "custom_domain": true },
     { "pattern": "www.recepcionmedica.com", "custom_domain": true },
     { "pattern": "app.recepcionmedica.com", "custom_domain": true },
     { "pattern": "ginecologia.recepcionmedica.com", "custom_domain": true }
   ]
   ```

3. Cloudflare crea los registros DNS y el certificado HTTPS de forma
   automática con Custom Domains; no tocar los registros de Resend
   (SPF/DKIM/DMARC de `citas.`).
4. Verificar en vivo: las tres URLs legales responden 200 con el texto
   aprobado, `/api/health` en marca/panel/consultorio, y que
   `citas.recepcionmedica.com` no sirve web.
5. Pegar en Meta (app Recepcion Medica, proveedor de tecnología):
   - URL de política de privacidad: `https://recepcionmedica.com/privacidad`
   - URL de términos: `https://recepcionmedica.com/terminos`
   - URL de eliminación de datos: `https://recepcionmedica.com/eliminar-datos`

Nada de esto se ejecutó en esta tanda: ni DNS, ni despliegue, ni gasto.
