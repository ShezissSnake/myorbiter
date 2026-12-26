// What Orders' row and the listing form say of a relic worth more opened than it sells for
// (core/market.ts › Plan.crack): one text for both, so the two agree.

import type { CrackBeats } from "./market";

const plat = (v: number) => `${Math.round(v * 10) / 10}p`;

/** "Worth about 150p opened in a radshare, sells for about 20p". `squad`: how many share the crack (1 solo). */
export function crackFigures(c: CrackBeats, squad: number): string {
  const sells = c.sells == null ? "what it sells for isn't known" : `${c.asked ? "sellers ask" : "sells for"} about ${plat(c.sells)}`;
  return `Worth about ${plat(c.worth)} opened${squad > 1 ? " in a radshare" : ""}, ${sells}`;
}

/** What to do about it: `listed` for a listing already up, which can come down. */
export const crackAdvice = (listed: boolean) => (listed ? "open it, or take it down" : "better opened than listed");

/** A crack value that is no less than the relic's price only through a reward nobody is known to have paid for (spares.ts › crackLeansOn). */
export const leansWords = (r: { name: string; price: number }) => `That counts ${r.name} at ${plat(r.price)}, which is only what sellers ask: none or too few sold that day`;
