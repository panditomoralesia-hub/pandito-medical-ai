/**
 * Puente Pabbly <-> Messenger en MODO SOMBRA (autorizado por Pandito el
 * 2026-12-15). Solo valida el secreto del endpoint entrante; no envía
 * nada, no corre IA y no sustituye a Zapier, que sigue atendiendo.
 * El secreto vive únicamente en el Worker Secret PABBLY_BRIDGE_SECRET.
 */
import type { IntegrationEnv } from './types';

function usableSecret(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Secreto válido: largo y sin espacios; si no, fail-closed (''). */
export function pabblyBridgeSecret(
  env: IntegrationEnv | null | undefined,
): string {
  const secret = usableSecret(env?.PABBLY_BRIDGE_SECRET);
  return secret.length >= 32 && !/\s/.test(secret) ? secret : '';
}
