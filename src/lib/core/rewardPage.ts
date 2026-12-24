// Current fissure while there are no cards to show: which state the page is in, what it says over
// the list of possible rewards, and finding a card's name in it.

import { inFissure, lastEventAt, MISSION_STALE_MS } from "./mission";
import type { Fissure, MissionState } from "./types";

/**
 * cards: TennoScope's reading of the screen is there. unread: the reward screen is open without it.
 * running: relics loaded, the screen still to come. last: the round is over. none: no fissure yet.
 */
export type FissureStage = "cards" | "unread" | "running" | "last" | "none";

/**
 * The page's state. The log says when a reward screen opens and closes, not when the player leaves
 * or the game quits: an open screen the log has been silent about for long is over too (while the
 * log's clock is unknown, the last thing it said stands). "last" is the round's end, not the
 * mission's: in an endless fissure the next round's relics can still load.
 */
export function fissureStage(ms: MissionState | null | undefined, hasCards: boolean, now = Date.now(), fissures: Fissure[] | null = null): FissureStage {
  if (hasCards) return "cards";
  if (!ms) return "none";
  const at = lastEventAt(ms);
  if (ms.reward_screen_open && (at == null || now - at < MISSION_STALE_MS)) return "unread";
  if (inFissure(ms, now, fissures)) return "running";
  return ms.relics.length || ms.last_relics.length ? "last" : "none";
}

/** The reward screen is open in the game, its cards read or not: TennoScope's reading alone can outlive the screen. */
export const screenUp = (ms: MissionState | null | undefined, stage: FissureStage): boolean => stage === "unread" || (stage === "cards" && !!ms?.reward_screen_open);

/** The line under the page's title, short (`brief`) and whole (`blurb`). `relics`: how many are shown, this round's or the last's. */
export function headLines(x: { mission: string | null | undefined; live: boolean; stage: FissureStage; screenUp: boolean; relics: number }): { brief: string; blurb: string } {
  // An open screen counts by itself: a round the log named no relics for isn't live.
  if (x.mission && (x.live || x.screenUp)) return { brief: x.mission, blurb: x.mission };
  if (x.stage === "last") return {
    brief: "The round is over. Here is what's open next.",
    blurb: "The round is over: the fissures open now come first, then what the last relics could drop. The next relics to load, a new round's or a new fissure's, take their place.",
  };
  if (x.live || x.screenUp || x.relics) return { brief: "The squad's relics and rewards.", blurb: "The squad's relics and rewards." };
  return {
    brief: "Not in a fissure right now.",
    blurb: "Not in a fissure. The squad's relics and rewards show here once a void fissure loads; other missions have nothing to pick.",
  };
}

/** Why the open reward screen's cards aren't here, as far as MyOrbiter can tell. */
export function notReadWhy(x: { relics: number; tennoscopeRunning: boolean; trouble: string | null; fullscreen: boolean }): string {
  const why = !x.tennoscopeRunning ? "TennoScope isn't running, so nothing reads the cards."
    : x.trouble ? x.trouble
    : x.fullscreen ? "Warframe is in exclusive fullscreen: set Display Mode to Borderless for the overlay."
    : "TennoScope hasn't read this screen (it started mid-mission, or couldn't read the cards).";
  // The log names a relic once however many of the squad brought it, so one relic isn't always a solo run.
  return x.relics === 1 ? `The log names one relic. On your own that's one card, with nothing to choose; a squad that all brought the same relic still has its cards to compare. ${why}` : why;
}

/**
 * What the list of possible rewards can't include, or null when it is whole. `unknown`: relics that
 * aren't in the relic data. `lastRound`: the log named no relics for this round, and the ones
 * shown are the round before's.
 */
export function poolGaps(x: { listed: number; relics: number; unknown: number; lastRound: boolean }): string | null {
  if (!x.listed) return `${x.relics ? "The squad's relics aren't in TennoScope's relic data" : "The game's log named no relics for this round"}, so the possible rewards can't be listed.`;
  const out: string[] = [];
  if (x.lastRound) out.push("The game's log named no relics for this round: these are from the round before, and may not be what's on your screen.");
  if (x.unknown) out.push(`${x.unknown} of the squad's ${x.relics} relics ${x.unknown === 1 ? "isn't" : "aren't"} in TennoScope's relic data: ${x.unknown === 1 ? "its" : "their"} rewards are missing here.`);
  return out.join(" ") || null;
}

const plain = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The rows whose name has every word typed, in any order; each keeps its place in the whole list. */
export function findRewards<T extends { name: string }>(rows: readonly T[], query: string): { row: T; place: number }[] {
  const words = plain(query).split(" ").filter(Boolean);
  return rows.map((row, i) => ({ row, place: i + 1 })).filter(({ row }) => {
    const name = plain(row.name);
    return words.every((w) => name.includes(w));
  });
}

/** What the last round gave, when the log names it: your own relic's reward, which may not be the card taken. */
export const afterLine = (got: string | null): string | null => (got ? `Your relic gave ${got}. The log doesn't say which card was taken.` : null);
