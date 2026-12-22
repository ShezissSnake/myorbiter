// What cracking a relic of yours is worth in a fissure: which refinement of it you hold, and its value.

import { expectedBest } from "./advice";
import { REFINEMENTS } from "./model";
import type { RelicRow } from "./views";

/**
 * The refinement of a relic you hold that is worth most to crack, and that value (platinum per
 * crack, solo or the best of `squad` rewards, to one decimal). A relic held only as Exceptional or
 * Flawless is valued as that, not as an Intact one you don't hold. `v` is null when none of the
 * refinements you hold has a worked-out value; `refinement` is then the first one held.
 */
export function crackValue(r: Pick<RelicRow, "owned" | "byRefinement">, squad: number): { v: number | null; refinement: string } {
  let best: { v: number; refinement: string } | null = null;
  let first: string | null = null;
  for (const f of REFINEMENTS) {
    if ((r.owned[f] ?? 0) <= 0) continue;
    first ??= f;
    const x = r.byRefinement[f];
    if (!x) continue;
    const v = squad === 1 ? x.ev : x.out.length ? expectedBest(x.out, squad) : null;
    if (v != null && (!best || v > best.v)) best = { v, refinement: f };
  }
  if (best) return { v: Math.round(best.v * 10) / 10, refinement: best.refinement };
  return { v: null, refinement: first ?? "Intact" };
}
