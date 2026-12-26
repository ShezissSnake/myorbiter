// What Orders' row and the listing form say of a relic worth more opened than it sells for
// (core/market.ts › Plan.crack): one text for both, so the two agree.

import type { CrackBeats } from "./market";
import type { RewardGuess } from "./views";

const plat = (v: number) => `${Math.round(v * 10) / 10}p`;

/** "Worth about 150p opened in a radshare, sells for about 20p". `squad`: how many share the crack (1 solo). */
export function crackFigures(c: CrackBeats, squad: number): string {
  const sells = c.sells == null ? "what it sells for isn't known" : `${c.asked ? "sellers ask" : "sells for"} about ${plat(c.sells)}`;
  return `Worth about ${plat(c.worth)} opened${squad > 1 ? " in a radshare" : ""}, ${sells}`;
}

/** What to do about it: `listed` for a listing already up, which can come down. */
export const crackAdvice = (listed: boolean) => (listed ? "open it, or take it down" : "better opened than listed");

/** "one reward's price is a guess": that a crack value counts rewards at their ducats, as nobody is known to have paid their price. */
export const guessShort = (g: readonly RewardGuess[]) => (g.length === 1 ? "one reward's price is a guess" : `${g.length} rewards' prices are guesses`);

/** The same in full, for a line of its own or a tooltip: which rewards, what sellers ask, and what each counts at instead. */
export function leansWords(g: readonly RewardGuess[]): string {
  const head = guessShort(g).replace(/^o/, "O");
  if (g.length > 1) return `${head}, as none or too few sold that day: each counts at its ducats at your rate, if it has any, not at what sellers ask (${g.map((r) => `${r.name} ${plat(r.price)}`).join(", ")})`;
  const [r] = g;
  return `${head}: sellers ask ${plat(r.price)} for ${r.name}, but none or too few sold that day, so it counts ${r.counts ? `at its ducats, ${plat(r.counts)} at your rate` : "for nothing"}`;
}
