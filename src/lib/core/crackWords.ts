// What Orders' row and the listing form say of a relic worth more opened than it sells for
// (core/market.ts › Plan.crack): one text for both, so the two agree.

import type { CrackGuess, GuessedCrack } from "./crackGuess";
import type { RewardGuess } from "./views";

const plat = (v: number) => `${Math.round(v * 10) / 10}p`;

/** Whether a relic is better opened, or only if a guessed reward really sells for what sellers ask. `sells`: what the relic sells for. */
export const crackDepends = (guess: CrackGuess | null | undefined, sells: number | null): guess is CrackGuess => guess != null && (sells == null || sells > guess.worth);

/** The guessed rewards by name: two, and then how many more. */
const which = ({ names }: CrackGuess) => (names.length <= 2 ? names.join(" and ") : `${names[0]}, ${names[1]} and ${names.length - 2} more`);

/** "depends on what Example Prime Barrel really sells for". */
export function dependsWords(guess: CrackGuess): string {
  return `depends on what ${which(guess)} really sell${guess.names.length === 1 ? "s" : ""} for`;
}

/** "about 8p, or 45p at what sellers ask": both values of a crack that rests on a guess. */
export const bothWorths = (guess: CrackGuess, asked: number) => `about ${plat(guess.worth)}, or ${plat(asked)} at what sellers ask`;

/**
 * "Worth about 150p opened in a radshare, sells for about 20p". `squad`: how many share the crack
 * (1 solo). Followed by crackAdvice, so a value resting on a guess ends with what the advice goes by, after when it doesn't hold.
 * While what the relic sells for isn't known, nothing says which is better: only both values are given.
 */
export function crackFigures(c: GuessedCrack, squad: number): string {
  const sells = c.sells == null ? "what it sells for isn't known" : `${c.asked ? "sellers ask" : "sells for"} about ${plat(c.sells)}`;
  const figures = `Worth about ${plat(c.guess?.worth ?? c.worth)} opened${squad > 1 ? " in a radshare" : ""}, ${sells}`;
  if (!crackDepends(c.guess, c.sells)) return figures;
  const opened = `it's worth about ${plat(c.worth)} opened`;
  if (c.sells == null) return `${figures}. With ${which(c.guess)} at what sellers ask, ${opened}`;
  return `${figures}. Which is better ${dependsWords(c.guess)}. If for little, the relic is better listed than opened. If at what sellers ask, ${opened}`;
}

/**
 * The listing form, of a price under a floor that only a guessed reward price would set
 * (crackGuess.ts › GuessedPlan.guessFloor): the floor is named as resting on a guess, and no raise
 * to it is promised. `reprice`: what reprices the listing ("Apply automatically", "Reprice on Orders").
 * `to`: the price a raise takes it to, at or over that floor, as the sellers alone ask for it
 * (GuessedPlan.sureFloor): said as following the market, not the floor.
 */
export function guessFloorWords(guess: CrackGuess, floor: number, price: number, reprice: string, to: number | null = null): string {
  const under = `Under ${floor}p, the floor Orders would keep it at if ${which(guess)} sold for what sellers ask, which is a guess: it goes up at ${price}p, and ${reprice}`;
  if (to == null) return `${under} doesn't raise it to ${floor}p on a guess`;
  return `${under} raises it toward ${to}p when it next reprices, not now, following the market: on a guess it raises nothing to ${floor}p`;
}

/** What to do about it: `listed` for a listing already up, which can come down. */
export const crackAdvice = (listed: boolean) => (listed ? "open it, or take it down" : "better opened than listed");

/** "one reward's price is a guess": that a crack value counts rewards at their ducats, as nobody is known to have paid their price. */
export const guessShort = (g: readonly unknown[]) => (g.length === 1 ? "one reward's price is a guess" : `${g.length} rewards' prices are guesses`);

/** The same in full, for a line of its own or a tooltip: which rewards, what sellers ask, and what each counts at instead. */
export function leansWords(g: readonly RewardGuess[]): string {
  const head = guessShort(g).replace(/^o/, "O");
  if (g.length > 1) return `${head}, as none or too few sold that day: each counts at its ducats at your rate, if it has any, not at what sellers ask (${g.map((r) => `${r.name} ${plat(r.price)}`).join(", ")})`;
  const [r] = g;
  return `${head}: sellers ask ${plat(r.price)} for ${r.name}, but none or too few sold that day, so it counts ${r.counts ? `at its ducats, ${plat(r.counts)} at your rate` : "for nothing"}`;
}
