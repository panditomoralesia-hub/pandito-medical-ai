/**
 * Token de gestión de cita (/manage/<token>) — derivación compartida.
 *
 * Bug 2026-12-15 (enlace «no válido» en ginecologia.recepcionmedica.com):
 * al reservar, el comprobante web / la respuesta de Messenger entregaban
 * un token aleatorio cuyo hash quedaba en appointments.manage_token_hash;
 * después, el correo de confirmación derivaba OTRO token determinista y
 * al enviarse ROTABA el hash, matando el enlace ya entregado por
 * Messenger/comprobante. La paciente abría ese primer enlace y recibía
 * «Enlace de cita no válido».
 *
 * Arreglo: un solo token por cita. Si hay secreto fuerte del servidor,
 * el token se deriva determinista (HMAC) de tenant/cita/paciente AL
 * CREAR la cita —la misma derivación que ya usaba el correo, byte a
 * byte, para que los enlaces de correo ya enviados sigan válidos— y el
 * correo posterior lleva exactamente el mismo enlace: activar su hash
 * tras el envío es un no-op, nunca una rotación. Sin secreto fuerte se
 * conserva el token aleatorio de siempre (demo/pruebas) y el correo no
 * deriva enlace (prepareEmailManageLink exige el mismo secreto).
 *
 * El token en claro nunca se persiste: en DB solo vive su SHA-256 hex.
 */

export interface ManageTokenSecretEnv {
  SESSION_SECRET?: string;
  TOKEN_ENCRYPTION_KEY?: string;
}

/**
 * Secreto fuerte del servidor (>=32 sin contar espacios), SESSION_SECRET
 * preferido y TOKEN_ENCRYPTION_KEY de respaldo. Sin ninguno no se deriva
 * token: un secreto corto/ausente no debe degradar el enlace a adivinable.
 * Mismo criterio que el state OAuth de Google.
 */
export function strongManageSecret(
  env: ManageTokenSecretEnv | null | undefined,
): string {
  const pick = (value: unknown): string => {
    const secret = typeof value === 'string' ? value.trim() : '';
    return secret.replace(/\s/g, '').length >= 32 ? secret : '';
  };
  return pick(env?.SESSION_SECRET) || pick(env?.TOKEN_ENCRYPTION_KEY);
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Token determinista de la cita: HMAC-SHA256 con clave derivada del
 * secreto fuerte y dominio propio, atado a tenant/cita/paciente.
 * Cambiar de paciente cambia el token; reintentos y correos posteriores
 * llevan el mismo enlace. La cadena de dominio es la histórica del
 * enlace por correo: no cambiarla o los enlaces ya enviados mueren.
 */
export async function deriveManageToken(
  secret: string,
  tenantId: string,
  appointmentId: string,
  patientId: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`pandito-manage-email-key:v1\0${secret}`),
  );
  const key = await crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const tokenBytes = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(
        `pandito-manage-email-token:v1\0${tenantId}\0${appointmentId}\0${patientId}`,
      ),
    ),
  );
  return base64Url(tokenBytes);
}

/** SHA-256 hex del token: lo único que se guarda en DB. */
export async function hashManageToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
