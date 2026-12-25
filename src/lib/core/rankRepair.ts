// Sales logged from a trade before MyOrbiter could read an arcane's rank (shown as pips in the
// trade window) get the rank once the game log has it, so they are compared with the right price.
import type { Sale } from "../backend";

/** A trade line as the game log gives it now. */
export interface RankedLine {
  name: string;
  rank: number | null;
}

/**
 * `sales` with the rank filled in on every sale of trade `key` that has none, from the trade's
 * line of the same item (`nameOf` gives the market's name for a line's name). A line whose item
 * the same trade also has unranked (an unranked arcane next to a ranked one) is left alone: the
 * sale with no rank may be the unranked copy's, which keeps it. The same array when nothing changes.
 */
export function ranksFilled(sales: Sale[], key: string, offered: readonly RankedLine[], nameOf: (name: string) => string | undefined): Sale[] {
  let next = sales;
  const unranked = new Set(offered.filter((x) => x.rank == null).map((x) => x.name));
  const ranks = new Map<string, number | null>();
  for (const x of offered) {
    if (x.rank == null || unranked.has(x.name)) continue;
    // Two ranks of one item in the trade: which sale is which isn't known either.
    ranks.set(x.name, ranks.has(x.name) && ranks.get(x.name) !== x.rank ? null : x.rank);
  }
  for (const [name, rank] of ranks) {
    if (rank == null) continue;
    const market = nameOf(name);
    for (let i = 0; i < next.length; i++) {
      const s = next[i];
      if (s.trade !== key || s.rank != null || (s.item !== name && s.item !== market)) continue;
      if (next === sales) next = [...sales];
      next[i] = { ...s, rank };
      // Kept while the sale had no rank: the unranked price.
      delete next[i].median;
    }
  }
  return next;
}

/**
 * Whether a trade's line at `i` may take the rank the log now gives it: not when the same trade
 * has the same item unranked, as then the line logged with no rank may be that one.
 */
export function rankRepairable(offered: readonly RankedLine[], i: number): boolean {
  const x = offered[i];
  return !!x && x.rank != null && !offered.some((y, j) => j !== i && y.name === x.name && y.rank == null);
}
