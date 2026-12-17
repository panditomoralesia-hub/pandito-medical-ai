/**
 * Pausa humana breve antes de enviar la respuesta de Inés (pedido de
 * Pandito 2026-12-16: que se sienta que tarda en escribir, no robot
 * instantáneo).
 *
 * Transporte real hoy: Zapier «Send Message From Page», que NO tiene
 * acción typing_on configurada; mandar un payload extra al mismo Catch
 * Hook dispararía otro Send Message (vacío/duplicado), así que por
 * Zapier solo va la pausa natural + campos typing en el payload por si
 * el Zap gana esa acción después. En Meta directo sí se manda
 * sender_action typing_on (ver messenger.ts).
 *
 * La pausa descuenta lo que ya tardó el procesamiento (DeepSeek):
 * respuesta determinista instantánea espera más; si la IA ya tardó
 * segundos, solo queda un respiro corto. Emergencia/guardrail urgente
 * no espera (urgent=true -> 0).
 */
export function humanTypingPauseMs(input: {
  text: string;
  /** Ms desde el mensaje entrante hasta tener la respuesta lista. */
  elapsedMs?: number;
  /** Semilla estable (eventKey) para variar sin Math.random. */
  seed?: string;
  urgent?: boolean;
}): number {
  if (input.urgent) return 0;
  const len = typeof input.text === 'string' ? input.text.trim().length : 0;
  if (!len) return 0;
  // Objetivo total "leyendo + escribiendo": corto ~1.6s, largo ~4.5s.
  const target = Math.min(4500, Math.max(1600, 1400 + len * 6));
  // Variación determinista ±15% según semilla: no todas tardan igual.
  let hash = 0;
  const seed = input.seed ?? '';
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const jitter = seed ? 0.85 + (hash % 31) / 100 : 1; // 0.85–1.15
  const elapsed =
    typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs)
      ? Math.max(0, input.elapsedMs)
      : 0;
  const pause = Math.round(target * jitter) - elapsed;
  // Ya tardó mucho pensando: respiro mínimo de 350ms, nunca negativo
  // ni una espera larga extra que se sienta trabada.
  return Math.min(4500, Math.max(350, pause));
}

export function sleepMs(ms: number): Promise<void> {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve();
  // En tests no se duerme de verdad (el cálculo se prueba unitario);
  // en el Worker VITEST no existe y la pausa corre completa.
  const proc = (globalThis as { process?: { env?: Record<string, string> } })
    .process;
  if (proc?.env?.VITEST) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}
