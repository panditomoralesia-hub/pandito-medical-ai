/**
 * Versión vigente del aviso de privacidad público (worker/routes/legal.ts).
 * Única fuente: la página legal la muestra y cada consentimiento nuevo la
 * guarda en consents.version, para poder acreditar qué texto aceptó la
 * paciente. Al publicar un aviso nuevo, cambiar SOLO aquí (fecha ISO del
 * día de publicación) y revisar que el texto de legal.ts corresponda.
 * Los consentimientos históricos con version NULL no se rellenan: no se
 * fabrica evidencia retroactiva.
 */
export const PRIVACY_NOTICE_VERSION = '2026-12-17';
