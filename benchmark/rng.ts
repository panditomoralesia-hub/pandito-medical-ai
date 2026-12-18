/**
 * PRNG determinista (mulberry32) + sub-semilla por conversación.
 *
 * Cada conversación deriva su semilla de (seed, index), así el flujo es
 * streaming y reanudable: generar desde `offset` produce exactamente las
 * mismas conversaciones que el tramo correspondiente de la corrida completa,
 * sin guardar nada en memoria.
 */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mezcla entera estable (splitmix32) para derivar sub-semillas. */
export function mixSeed(seed: number, index: number): number {
  let z = (seed >>> 0) + Math.imul(index + 1, 0x9e3779b9);
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return (z ^ (z >>> 15)) >>> 0;
}

/** Acepta semilla numérica o texto (hash FNV-1a) y devuelve uint32. */
export function normalizeSeed(seed: number | string): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  const text = String(seed);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export const pick = <T,>(rng: Rng, arr: readonly T[]): T =>
  arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];

export const intBetween = (rng: Rng, min: number, max: number): number =>
  min + Math.floor(rng() * (max - min + 1));

export const chance = (rng: Rng, p: number): boolean => rng() < p;

/** Hash incremental FNV-1a para la huella determinista del resumen. */
export class FnvHash {
  private hash = 0x811c9dc5;
  add(text: string): void {
    for (let i = 0; i < text.length; i++) {
      this.hash ^= text.charCodeAt(i);
      this.hash = Math.imul(this.hash, 0x01000193);
    }
  }
  digest(): string {
    return (this.hash >>> 0).toString(16).padStart(8, '0');
  }
}
