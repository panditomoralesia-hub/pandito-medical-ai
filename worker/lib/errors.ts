/**
 * Errores API con el formato del contrato: { error: string, code?: string }.
 * Mensajes en español MX, sin filtrar detalles internos.
 */
import type { Context } from 'hono';
import { safeErrorName } from './db';

/** Código de error del contrato: slug snake_case corto, nunca datos. */
const SAFE_API_ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Mensaje curado para el cliente: texto corto de una línea, sin forma
 * de email. Un caller que interpolará datos de la petición (email,
 * token, texto clínico) en el mensaje no debe ecoarlos en la respuesta
 * ni por jsonError ni por el onError del entry, que lee err.message
 * directo: el saneamiento va en el constructor, única puerta común.
 */
function safeApiErrorMessage(message: unknown): string {
  if (
    typeof message !== 'string' ||
    message.trim().length === 0 ||
    message.length > 500 ||
    /[\u0000-\u001f\u007f]/.test(message) ||
    /[^\s@]+@[^\s@]+/.test(message)
  ) {
    return 'Error interno del servidor';
  }
  return message;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(safeApiErrorMessage(message));
    this.name = 'ApiError';
    this.status = status;
    this.code =
      typeof code === 'string' && SAFE_API_ERROR_CODE.test(code) ? code : 'internal_error';
  }
}

export const badRequest = (message = 'Datos inválidos', code = 'bad_request') =>
  new ApiError(400, message, code);

export const unauthorized = (message = 'No autenticado', code = 'unauthorized') =>
  new ApiError(401, message, code);

/** Genérico a propósito: no revela si el email existe o la contraseña falló. */
export const invalidCredentials = () =>
  new ApiError(401, 'Credenciales inválidas', 'invalid_credentials');

export const forbidden = (message = 'No tienes permiso para esta acción', code = 'forbidden') =>
  new ApiError(403, message, code);

export const notFound = (message = 'No encontrado', code = 'not_found') =>
  new ApiError(404, message, code);

export const tooManyRequests = (
  message = 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
  code = 'rate_limited',
) => new ApiError(429, message, code);

/** Responde un ApiError (u otro error) en el formato del contrato. */
export function jsonError(c: Context, err: unknown): Response {
  if (err instanceof ApiError) {
    // Status acotado a error HTTP real: un ApiError artesanal con
    // status 200/999 no debe salir como éxito ni romper la respuesta;
    // cae al 500 genérico sin ecoar su mensaje.
    if (!Number.isInteger(err.status) || err.status < 400 || err.status > 599) {
      console.error('ApiError con status inválido:', safeErrorName(err));
      return c.json({ error: 'Error interno del servidor', code: 'internal_error' }, 500);
    }
    // Hono tipa el status como literal; ApiError.status es number acotado.
    return c.json({ error: err.message, code: err.code }, err.status as 400);
  }
  // Solo la clase del error: el mensaje puede ecoar datos sensibles.
  console.error('Error no controlado:', safeErrorName(err));
  return c.json({ error: 'Error interno del servidor', code: 'internal_error' }, 500);
}
