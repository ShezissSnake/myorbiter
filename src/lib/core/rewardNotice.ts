// The "Take …" pop-up on the void fissure reward screen (App.svelte): once per screen, for a
// second monitor (and Discord, when the reward notice goes there), with the card to take and why.

import { unpricedNames, type PickCard } from "./pick";

/**
 * Readings closer than this can be one screen. TennoScope reads a screen again only while it is up
 * (the game gives 15 s to choose), on its own clock: not the relic runs' 90 s (core/relicRuns.ts),
 * which allows for the game log's time against TennoScope's, and within which two quick screens of
 * one relic can come.
 */
export const SAME_TELL_MS = 20_000;

/** A screen the pop-up told: when it was read, and its cards (names as scored). */
export interface ToldScreen {
  at: number;
  cards: string[];
  /** The game's log said the reward screen closed since. */
  closed?: boolean;
}

/**
 * The reward screen closed (the game's log): the next reading is a new screen whatever its cards,
 * but the told reading itself stays told. It can still be fresh on the page for a while, and is
 * scored again when prices or the inventory change.
 */
export function closeTold(told: ToldScreen | null): ToldScreen | null {
  return told && { ...told, closed: true };
}

/**
 * How the texts name a screen's cards: "the four cards" only for four ("the three cards", "the two
 * cards", "the card"). A squad of two or three shows two or three cards.
 */
export function theCards(n: number): string {
  return n === 1 ? "the card" : `the ${["no", "one", "two", "three", "four"][n] ?? n} cards`;
}

const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

/** "Rhino Prime Blueprint has no known price", for one card or more. */
const noKnownPrice = (names: string[]) => `${listed(names)} ${names.length > 1 ? "have" : "has"} no known price`;

/** Under the reward screen's cards: the pick, or why there is none, naming the cards with no known price. */
export function pickLine(cards: PickCard[], pick: number | null): string {
  const names = unpricedNames(cards);
  if (pick == null) return names.length ? `no pick: ${noKnownPrice(names)} and could be worth the most` : "nothing here has a price or a score, so no pick";
  const same = "the same pick is marked on its overlay";
  if (!names.length) return same;
  return names.length > 1 ? `${same}, the best whatever ${listed(names)} sell for (their prices aren't known)` : `${same}, the best whatever ${names[0]} sells for (its price isn't known)`;
}

/** Whether every card of `part` is in `whole`, each copy counted (two Formas need two). */
function within(part: string[], whole: string[]): boolean {
  const left = new Map<string, number>();
  for (const n of whole) left.set(n, (left.get(n) ?? 0) + 1);
  return part.every((n) => {
    const k = left.get(n) ?? 0;
    left.set(n, k - 1);
    return k > 0;
  });
}

/**
 * Whether a reading of the cards is the screen the pop-up already told. TennoScope reads a screen
 * again while it stays up (a second look, a failed read then a good one), each reading with its
 * own time: a reading near the told one (SAME_TELL_MS) whose cards are all in the other's, copies
 * counted, in any order (a partial reading inside the fuller one), is that screen. Other cards,
 * or more copies of one (a radshare's next screen from the same table), are the next screen. Once
 * the game's log says the screen closed (closeTold), only the told reading itself is that screen.
 */
export function alreadyTold(told: ToldScreen | null, at: number, cards: string[]): boolean {
  if (!told) return false;
  if (told.closed) return at === told.at;
  if (Math.abs(at - told.at) >= SAME_TELL_MS) return false;
  return within(told.cards, cards) || within(cards, told.cards);
}

/**
 * The pop-up for `best` of the scored cards: its reasons as the card gives them (a Forma's value
 * as what it's worth to you, not as a market price; prices rounded), which cards it was picked
 * from, and any other card there with no known price.
 */
export function rewardNotice(cards: PickCard[], best: number): { title: string; body: string } {
  const c = cards[best];
  const why = c.reasons.join(", ");
  const of = cards.length > 1 ? `(best of ${theCards(cards.length)})` : "(the only card read)";
  const others = unpricedNames(cards).filter((n) => n !== c.name);
  return { title: `Take ${c.name}`, body: `${why ? `${why} ${of}` : of}${others.length ? `. ${noKnownPrice(others)}` : ""}` };
}
