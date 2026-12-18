/**
 * Adaptador al motor real: decideFromFrame de shared/cognitive/machine
 * (sin editarlo). Import dinámico para que el núcleo del benchmark corra
 * con cero dependencias; este adaptador requiere las dependencias del
 * proyecto instaladas (xstate/zod vía shared/cognitive), como en vitest/CI.
 *
 * Nota de velocidad: se usa la función pura decideFromFrame, no
 * transitionCognitive, porque crear un actor XState por turno es
 * innecesario para 1.25M de turnos y la decisión es la misma función que
 * la máquina envuelve.
 */
import type { DecisionEngine } from './types';

export async function loadSharedCognitiveEngine(): Promise<DecisionEngine> {
  const machine = await import('../shared/cognitive/machine');
  return machine.decideFromFrame;
}
