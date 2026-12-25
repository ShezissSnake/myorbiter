// How old the world state shown is, and what it couldn't give: what the fissure boards, Watching
// and Home say instead of an empty list, and whether it's current enough to announce from.
import { fissureCounts } from "./board";
import { checkedWhen } from "./timers";
import type { Fissure, Live } from "./types";

/** The last world-state read: when it landed (null: none yet), whether the latest read failed, whether one landed since start. */
export interface WorldRead {
  at: number | null;
  error: string | null;
  read: boolean;
  /** The last read had no fissure list (Live.fissuresUnread): the one shown, if any, is older. */
  fissuresUnread?: boolean;
}

/**
 * The world state is read every 5 minutes: one older than two of those wasn't refreshed when it
 * should have been (the computer slept, or the reads failed), and what it holds may have ended
 * since without the next of it known.
 */
export const LIVE_CURRENT_MS = 10 * 60_000;

/**
 * The world state shown is current enough to announce from: read since start, the latest read
 * didn't fail, and it isn't older than LIVE_CURRENT_MS. Until a fresh read lands, what the 30 s
 * prune takes out of an old one isn't a change in the game.
 */
export function liveCurrent(read: WorldRead, now: number): boolean {
  return read.read && !read.error && read.at != null && now - read.at <= LIVE_CURRENT_MS;
}

/**
 * The fissure list is out of date rather than empty: no fissure in it is open, and either it held
 * some that have all closed, or it isn't current (liveCurrent). What a board says instead of "none open".
 */
export function fissuresOutOfDate(fissures: Fissure[] | null, read: WorldRead, now: number): boolean {
  if (fissures == null) return false;
  const c = fissureCounts(fissures, now);
  if (c.normal + c.steel + c.storm > 0) return false;
  return fissures.length > 0 || !fissuresCurrent(read, now);
}

/**
 * The fissure list shown is current enough to announce from (liveCurrent), and the last read had
 * one: a read without it (Live.fissuresUnread) leaves the list from before, which isn't news.
 */
export function fissuresCurrent(read: WorldRead, now: number): boolean {
  return liveCurrent(read, now) && !read.fissuresUnread;
}

/**
 * A note over a fissure list with some still open that is kept from an earlier read (not
 * fissuresCurrent: the last read had none, failed, or is old): those shown may have closed, and
 * others opened, since. Null when the list is current, absent, or out of date altogether
 * (fissuresOutOfDate, which says so in place of the list).
 */
export function keptFissuresNote(fissures: Fissure[] | null, read: WorldRead, now: number): string | null {
  if (fissures == null || fissuresCurrent(read, now) || fissuresOutOfDate(fissures, read, now)) return null;
  const why = read.fissuresUnread
    ? "the last read had no fissures (none from api.warframestat.us, nor from the game's own list)"
    : read.error
      ? "the worldstate can't be read right now"
      : "waiting for the next read of the worldstate";
  return `Out of date: these are from an earlier read, as ${why}. Some may have closed, and others opened, since.`;
}

/**
 * Home's note over fissures read from the game's own worldstate (Live.fromGame): what was missing.
 * api.warframestat.us gave the rest of the read (`apiAnswered`): only its fissures were missing.
 * Otherwise it isn't answering, and what is read only from it is missing or from an earlier read.
 */
export function fromGameNote(live: Pick<Live, "apiAnswered">): string {
  if (live.apiAnswered) return "Fissures read from the game's own worldstate: api.warframestat.us gave none just now.";
  return "Read from the game's own worldstate: api.warframestat.us isn't answering. What couldn't be read is said where it would be.";
}

/** What Watching says with no fissure list at all: the read failed, it had none, or the first is on its way. */
export function noFissureListNote(read: WorldRead): string {
  if (read.error) return "The worldstate can't be read right now.";
  if (read.fissuresUnread) return "The fissures couldn't be read just now.";
  return "Reading the worldstate…";
}

/**
 * What a page that lists the fissures by era says when it has none to show: "open" (some are),
 * "unknown" (the list was never read), "old" (it's out of date: see fissuresOutOfDate) or "none".
 */
export function fissureState(fissures: Fissure[] | null, read: WorldRead, now: number): "open" | "unknown" | "old" | "none" {
  if (fissures == null) return "unknown";
  const c = fissureCounts(fissures, now);
  if (c.normal + c.steel + c.storm > 0) return "open";
  return fissuresOutOfDate(fissures, read, now) ? "old" : "none";
}

/** The parts of the world state Home would show that couldn't be read, by where they'd be: names, capitalised. */
export interface Unread {
  /** Needs you (and Watching's Alerts): "Alerts", "Invasions". */
  needs: string[];
  /** Worth doing today: "The Circuit", "Darvo's deal", "Teshin's offer", "Nightwave", "The Archimedeas", "The 1999 Calendar", "The Descendia". */
  today: string[];
  events: string[];
  /** The clocks not read from the game's own file: "The Zariman's clock", "Duviri's mood". */
  clocks: string[];
}

/**
 * What the world state shown lacks: the parts read only from api.warframestat.us while it isn't
 * answering, and any the game's own file didn't have either. Each would vanish from Home without a word. Nothing while the first
 * read is on its way.
 */
export function unreadParts(live: Live, read: WorldRead): Unread {
  if (read.at == null && !read.error) return { needs: [], today: [], events: [], clocks: [] };
  const has = (k: string) => (live.cycles ?? []).some((c) => c.key === k);
  return {
    needs: [live.alerts == null && "Alerts", live.invasions == null && "Invasions"].filter((x): x is string => !!x),
    today: [live.duviriCycle == null && "The Circuit", live.darvo == null && "Darvo's deal", live.steelPath == null && "Teshin's offer", live.nightwave == null && "Nightwave", live.archimedeas == null && "The Archimedeas", live.calendar == null && "The 1999 Calendar", live.descendia == null && "The Descendia"].filter((x): x is string => !!x),
    events: live.events == null ? ["Events"] : [],
    clocks: [!has("zariman") && "The Zariman's clock", !has("duviri") && "Duviri's mood"].filter((x): x is string => !!x),
  };
}

/**
 * "Nightwave and Darvo's deal aren't in the worldstate right now.": for the parts of Worth doing
 * today, which also go when they end (the prune takes Darvo's deal out at its expiry, until the
 * next read brings the new one), so "couldn't be read" would not always be true.
 */
export function notInWorld(names: string[]): string {
  return couldntRead(names).replace(/ couldn't be read just now\.$/, names.length > 1 ? " aren't in the worldstate right now." : " isn't in the worldstate right now.");
}

/** "Alerts and invasions couldn't be read just now." */
export function couldntRead(names: string[]): string {
  // After the first, the common nouns start small ("Alerts and invasions"); Nightwave and Darvo keep theirs.
  const xs = names.map((x, i) => (i === 0 ? x : /^(Alerts|Invasions|Events)$/.test(x) ? x.toLowerCase() : x.replace(/^The /, "the ")));
  const list = xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
  return `${list} couldn't be read just now.`;
}

/**
 * Home's Needs you with no card and every alert and invasion read: it says "right now" only of a
 * read made since the app started that hasn't been followed by a failed one.
 */
export function quietNeedsNote(read: WorldRead, now: number): string {
  if (read.error) return read.at == null ? "Nothing new needs you right now." : `Nothing new needed you at the last read (${checkedWhen(read.at, now)}).`;
  return read.at == null || !read.read ? "Looking for what you need…" : "Nothing new needs you right now.";
}

/**
 * The Alerts card in Watching: what it says beside (or instead of) its list. `nothing`: it lists
 * nothing. Alerts or invasions that couldn't be read are said as that, never as nothing needing you.
 */
export function watchingAlertsNote(live: Live, read: WorldRead, nothing: boolean): string | null {
  if (read.at == null && !read.error && (live.alerts == null || live.invasions == null)) return nothing ? "Reading the worldstate…" : null;
  const unread = unreadParts(live, read).needs;
  if (unread.length) return couldntRead(unread);
  return nothing ? "Nothing that needs you right now." : null;
}
