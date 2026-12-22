// The "Take …" pop-up on the void fissure reward screen (App.svelte): once per screen, for a
// second monitor (and Discord, when the reward notice goes there), with the card to take and why.

import type { PickCard } from "./pick";
import { SAME_SCREEN_MS } from "./relicRuns";

/** A screen the pop-up told: when it was read, and its cards (names as scored). */
export interface ToldScreen {
  at: number;
  cards: string[];
}

/**
 * How the texts name a screen's cards: "the four cards" only for four ("the three cards", "the two
 * cards", "the card"). A squad of two or three shows two or three cards.
 */
export function theCards(n: number): string {
  return n === 1 ? "the card" : `the ${["no", "one", "two", "three", "four"][n] ?? n} cards`;
}

/**
 * Whether a reading of the cards is the screen the pop-up already told. TennoScope reads a screen
 * again while it stays up (a second look, a failed read then a good one), each reading with its
 * own time: a reading near the told one (SAME_SCREEN_MS) with the same cards as a set (one
 * reading's cards all in the other's, in any order) is that screen, the rule relic runs keep a
 * screen by (core/relicRuns.ts). Other cards close in time are the next screen (a quick fissure).
 */
export function alreadyTold(told: ToldScreen | null, at: number, cards: string[]): boolean {
  if (!told || Math.abs(at - told.at) >= SAME_SCREEN_MS) return false;
  const a = new Set(told.cards);
  const b = new Set(cards);
  return [...a].every((n) => b.has(n)) || [...b].every((n) => a.has(n));
}

/**
 * The pop-up for `best` of the scored cards: its reasons as the card gives them (a Forma's value
 * as what it's worth to you, not as a market price; prices rounded), and which cards it was picked from.
 */
export function rewardNotice(cards: PickCard[], best: number): { title: string; body: string } {
  const c = cards[best];
  const why = c.reasons.join(", ");
  const of = cards.length > 1 ? `(best of ${theCards(cards.length)})` : "(the only card read)";
  return { title: `Take ${c.name}`, body: why ? `${why} ${of}` : of };
}
