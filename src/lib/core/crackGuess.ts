// A relic listing whose crack value counts a reward at what sellers ask, nobody being known to have
// paid it (views.ts › rewardGuesses). Selling goes by that value, so the guess can keep a relic, or
// its price from going lower; it never lifts a price.

import { plan, type CrackBeats, type FloorRule, type Plan } from "./market";

export interface CrackGuess {
  /** What a crack is worth with those rewards at their ducats: the value every page shows. */
  worth: number;
  /** Those rewards, the dearest ask first. */
  names: string[];
}

/** Plan.crack, with the guess its `worth` counts: whether the relic is better opened may depend on it (crackWords.ts › crackDepends). */
export type GuessedCrack = CrackBeats & { guess?: CrackGuess };

export interface GuessedPlan extends Plan {
  crack?: GuessedCrack;
  /** Only the guess would lift the price: it stays as it is. */
  heldByGuess?: true;
  /** The floor the guess alone would set, over the price: nothing raises the price to it. `floor` is the one that holds without the guess. */
  guessFloor?: number;
}

/** `plan`, for a rule whose `crack` rests on `guess` (null when it doesn't): a raise goes only as far as it would without it, and the floor it stops short of is named (`guessFloor`). */
export function planOnGuess(order: Parameters<typeof plan>[0], book: Parameters<typeof plan>[1], me: Parameters<typeof plan>[2], rule: FloorRule, guess: CrackGuess | null): GuessedPlan {
  const p = plan(order, book, me, rule);
  if (!guess) return p;
  if (p.crack) return { ...p, crack: { ...p.crack, guess } };
  if (!p.change || p.target <= order.platinum) return p;
  const sure = plan(order, book, me, { ...rule, crack: guess.worth });
  if (sure.target >= p.target) return p;
  // The floor the raise was for, when the guess set it: the listing form names it, and promises no raise to it.
  const named = p.floor > sure.floor ? { guessFloor: p.floor } : {};
  return sure.target > order.platinum ? { ...sure, ...named } : { ...sure, target: order.platinum, change: false, reason: "already", heldByGuess: true, ...named };
}
