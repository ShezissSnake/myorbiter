// Orders' Will set when Reprice would leave a price as it is: why, in a word and a tooltip. One
// text per reason `plan` (core/market.ts) can return; "already" splits in two, since a raise that
// stops at the cheapest seller (`plan`'s cap) ends there too.

import { crackDepends, dependsWords } from "./crackWords";
import { BAND_WORDS, DRIFT } from "./drift";
import type { GuessedPlan } from "./crackGuess";
import type { Plan } from "./market";

export interface Unchanged {
  word: string;
  title: string;
  /** The market price it goes by is known: only then is the price shown as fine (green). */
  known: boolean;
}

/**
 * Why Reprice leaves `price` as it is under `p` (a plan with no change). `p.target` is the price
 * itself then; the competitor still says where the market is. `asks`: what sellers on the site ask,
 * when the price goes by that alone (farTooLow.ts › followedAsks): what it goes for isn't known.
 */
export function unchangedWhy(p: Pick<GuessedPlan, "reason" | "competitor" | "floor" | "crack" | "heldByGuess">, price: number, asks: number | null = null): Unchanged {
  if (p.heldByGuess) return { word: "depends on a guess", title: `Only a reward's guessed price would lift it: what sellers ask for one that none or too few bought that day. Reprice leaves it at ${price}p`, known: false };
  const market = p.competitor.price;
  const lowest = p.competitor.lowest?.platinum ?? null;
  const why: Record<Plan["reason"], () => Omit<Unchanged, "known">> = {
    // A raise goes no higher than the cheapest seller online or in game: under the market price,
    // with that seller at or under this price, it stays.
    already: () =>
      asks != null
        ? { word: "follows asks", title: `${asksWhy(p, asks)}. Your ${price}p is already at that, which is only what is asked, not a price it sold at` }
        : market != null && market > price && lowest != null && lowest <= price
        ? { word: "held at cheapest", title: `The market price is ${market}p, but a raise goes no higher than the cheapest seller online or in game (${lowest}p), so Reprice leaves it at ${price}p` }
        : { word: "matched", title: `Already at the market price (${market ?? price}p)` },
    steady: () => ({ word: `within ${DRIFT.bandPlat}p/${Math.round(DRIFT.bandShare * 100)}%`, title: `Where Reprice would set it is within ${BAND_WORDS} of ${price}p: too small a change to send` }),
    // The row's line under it gives both figures (core/crackWords.ts).
    crack: () => crackDepends(p.crack?.guess, p.crack?.sells ?? null) ? { word: "depends on a guess", title: `Whether it is better opened ${dependsWords(p.crack!.guess!)}: Reprice leaves it at ${price}p` } : ({ word: "better opened", title: `A relic worth no less opened than it sells for: Reprice neither raises it to what a crack is worth, which nobody pays, nor lowers it from ${price}p` }),
    floor: () => ({ word: "on its floor", title: `At its floor (${p.floor}p): Reprice never sets it lower` }),
    "no-sellers": () => ({ word: "no market price", title: "Fewer than two sellers online or in game: no market price to follow, so the price stays" }),
    "few-sellers": () => ({ word: "too few sellers", title: `No daily price for it (for a relic, no sold price), and fewer than three sellers online or in game: too few to go by, so Reprice doesn't lower it from ${price}p. To lower it, type a price` }),
    // A change of these is never "no change" (`plan` turns a target equal to the price into
    // "already"); said all the same, so every reason has its words.
    match: () => ({ word: "matched", title: `Already at the market price (${market ?? price}p)` }),
    median: () => ({ word: "matched", title: `Already at its usual price (${price}p)` }),
  };
  return { ...why[p.reason](), known: p.reason !== "no-sellers" && p.reason !== "few-sellers" && p.reason !== "crack" && asks == null };
}

/** Why a price goes by what sellers on the site ask (`asks`), and not by those who can trade now. */
export function asksWhy(p: Pick<Plan, "competitor">, asks: number): string {
  return `No up-to-date sold price, so Reprice goes by what sellers on the site ask (~${asks}p, in game or not): those online or in game ask more than twice that (${p.competitor.lowest?.platinum ?? p.competitor.price}p and up)`;
}
