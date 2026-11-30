import type { ChildContract } from '../contracts/visitor';

// Hydration can union demands reached through distinct structural routes. A
// fallback-only path cannot choose between incompatible identity projections.
const ambiguous = new WeakSet<ChildContract>();
export function markAmbiguousChildProjection(contract: ChildContract): void {
  ambiguous.add(contract);
}
export function hasAmbiguousChildProjection(contract: ChildContract): boolean {
  return ambiguous.has(contract);
}
