// Words for the Arcanes page that depend on the numbers behind them, kept apart so they can be tested.
import type { SpareArcane } from "./vosfor";

/** How the sale price of a spare arcane adds up, for its tooltip: maxed copies, then the loose ones and where their price comes from. */
export function sellWhy(x: SpareArcane): string {
  const { price, priceMax, needed } = x.row;
  const maxed = x.maxed ? `${x.maxed} maxed at ${priceMax ?? "?"}p` : "";
  let loose = "";
  if (x.unranked) {
    const each = x.each == null ? "?" : Math.round(x.each * 10) / 10;
    // A loose copy is worth its share of a maxed one or its own price, whichever is less: say only
    // the one(s) there is a figure for.
    const from = price != null && priceMax != null ? ` (the lower of its own ${price}p and 1/${needed} of a maxed one)` : price != null ? ` (its own ${price}p: no maxed price to take a share of)` : priceMax != null ? ` (1/${needed} of a maxed one)` : "";
    loose = `${x.unranked} loose at ${each}p each${from}`;
  }
  return [maxed, loose].filter(Boolean).join(" + ");
}

/** The Collection cell: "maxed" of a copy that is maxed, "ready to fuse" with the copies for one but none fused yet, else the copies out of what a maxed one takes. */
export function collectionLabel(r: { complete: boolean; copies: number; needed: number; maxedCopies: number }): string {
  if (!r.complete || r.copies > r.needed) return `${r.copies}/${r.needed}`;
  return r.maxedCopies > 0 ? "maxed" : "ready to fuse";
}
