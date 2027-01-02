// A riven sold in a trade in game, and the player's auction for it on warframe.market. The game's
// log names a riven in a trade by its weapon's name and its own, with its rank
// (`Braton Crita-hexacan (RIVEN RANK 0)`, `TradeItem.riven`); an auction keeps warframe.market's
// name for the weapon, the riven's name and its rank. With "Mark sales sold from the game" on,
// the auction is closed by MyOrbiter itself only when it is sure which one it is (`rivenVerdict`);
// in every other case where an open auction fits the riven given away, nothing is written and the
// player is told, with one click to close.
import { attributeSlug, goesBy, nameBefore45, type MyAuction, type RivenMeta } from "./rivens";
import type { Trade, TradeItem } from "./types";
import { isSale, TELL_WINDOW } from "./saleNotice";

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Whether one of the player's auctions fits a riven the log named ("Braton Crita-hexacan"): open,
 * and the logged name is exactly warframe.market's name for the auction's weapon, a space and the
 * riven's name (case and spacing aside). Nothing is guessed about where the weapon's name ends: a
 * weapon warframe.market names otherwise than the game does fits no auction. One up under the name
 * the riven had before Update 45 fits too (`underOldName`).
 */
export function auctionFits(meta: RivenMeta, a: MyAuction, logged: string): boolean {
  if (a.closed || !a.name) return false;
  const want = norm(logged);
  return meta.weapons.some((w) => w.slug === a.weapon && norm(`${w.name} ${a.name}`) === want) || underOldName(meta, a, logged);
}

/**
 * Whether an auction is up under the name the logged riven had before Update 45, when four spliced
 * melee stats shared one pair of syllables: that name, and as buffs the very stats it changed for,
 * so that one of the others isn't taken for it.
 */
function underOldName(meta: RivenMeta, a: MyAuction, logged: string): boolean {
  const want = norm(logged);
  return meta.weapons.some((w) => {
    const weapon = `${norm(w.name)} `;
    if (w.slug !== a.weapon || !want.startsWith(weapon)) return false;
    const was = nameBefore45(want.slice(weapon.length));
    return !!was && norm(a.name) === was.name && was.tags.every((t) => a.attributes.some((x) => x.positive && x.url_name === attributeSlug(meta, t)));
  });
}

/** A riven of the last inventory read, as far as it tells one from another: warframe.market's weapon and the riven's name (null when it couldn't be worked out). */
export interface HeldRiven {
  weapon: string | null;
  name: string | null;
}

/**
 * The last inventory read's rivens, and a time no earlier than that very read (unix ms: when
 * MyOrbiter first had that read), so a time before the trade means the read was before it; null
 * when not known, and then nothing is closed.
 */
export interface HeldRivens {
  rivens: HeldRiven[];
  at: number | null;
}

/**
 * Whether a riven given in a trade is recent enough to be closed by MyOrbiter itself (case 8): made
 * while MyOrbiter ran signed in, and in the last half hour. `seen`: when this run first saw the trade,
 * and whether that was on its session's first read; `sessionRead`: when this run first read the
 * trade's session (unix ms).
 * - A trade already in the log at that first read was made while MyOrbiter was shut: only told.
 * - A trade with a log time from before that first read, too: the game writes its log in bursts,
 *   so it can turn up a little after.
 * - One made while MyOrbiter wasn't signed in to warframe.market, or that may have been
 *   (`signedOut`: madeSignedOut in core/trades.ts), too: the player may have changed the auction since.
 * - With a log time, under half an hour old; without one, first seen under half an hour ago.
 */
export function rivenRecent(t: Trade, now: number, seen: { at: number; firstRead: boolean; signedOut: boolean }, sessionRead: number): boolean {
  if (seen.firstRead || seen.signedOut) return false;
  if (t.at) return t.at * 1000 >= sessionRead && now - t.at * 1000 < TELL_WINDOW;
  return now - seen.at < TELL_WINDOW;
}

/**
 * How many rivens of the read may be the auction's riven: of its weapon and name (its name now, or
 * the one it had before Update 45, which an auction put up then keeps), or of a weapon or name the
 * read couldn't make out.
 */
export function heldLike(held: HeldRiven[], a: Pick<MyAuction, "weapon" | "name">): number {
  return held.filter((h) => (h.weapon == null || h.weapon === a.weapon) && (h.name == null || goesBy(norm(a.name), norm(h.name)))).length;
}

/** Everything the decision reads, as it is at the moment of deciding. */
export interface RivenSaleFacts {
  trade: Trade;
  /** The riven given, one of `trade.offered`. */
  item: TradeItem;
  /** "Mark sales sold from the game". */
  autoTrades: boolean;
  /** Signed in to warframe.market: without it the player's auctions aren't known. */
  linked: boolean;
  /** The trade is recent enough to close by itself: inside the half hour and made while MyOrbiter ran signed in (`rivenRecent`). */
  recent: boolean;
  /** The player's auctions, from a read made for this decision. */
  auctions: MyAuction[];
  meta: RivenMeta;
  /** The last inventory read; null when there is none. */
  held: HeldRivens | null;
  /** When this run first saw the trade, or now when that is earlier (unix ms): a trade with a later time was timed by the computer's clock before it was set back. */
  seen: number;
  /** The last inventory read is the one this run already had when it first saw the trade. Any other came after the trade, whatever the clock made of its time. */
  sameRead: boolean;
}

export type RivenVerdict =
  /** Close this auction: every condition holds. */
  | { do: "close"; auction: MyAuction }
  /** Write nothing; tell the player, naming the open auctions that fit and why it wasn't closed. */
  | { do: "tell"; auctions: MyAuction[]; why: string }
  /** No open auction fits (or the auctions aren't known): nothing to write or tell. */
  | { do: "nothing" };

/**
 * What to do about one riven given in a trade. It closes only when all of these hold: the switch is
 * on and the player is signed in; the trade went through and is inside the window; the riven is on
 * the side the player gave and the other side is platinum only (a sale, `isSale`), and it is the
 * trade's only riven; exactly one open auction fits it (`auctionFits`); its rank in the log is the
 * auction's (one that came without its rank is never closed); and the last inventory read holds at
 * most one riven that may be the auction's, and that one only if the read is from before the trade
 * (a read after it that still holds one is a riven the player kept): the read MyOrbiter already had
 * when it first saw the trade (`sameRead`), with a time before the trade's; a read whose time isn't
 * known closes nothing. A trade timed by the clock before it was set back (`seen`) can't be compared
 * with the read, so a riven still held is then a doubt too. And the auction goes by the name the log
 * gives, not only by the one from before Update 45 (`underOldName`: asked last, so that a doubt
 * about which riven was sold is what the player reads). Any doubt is a tell. A riven received is
 * never looked at.
 *
 * The inventory never closes anything on its own: it can only turn a close into a tell, so a read
 * that is partial, old or empty takes nothing down.
 */
export function rivenVerdict(f: RivenSaleFacts): RivenVerdict {
  if (!f.linked || !f.item.riven || !f.trade.offered.includes(f.item)) return { do: "nothing" };
  const fits = f.auctions.filter((a) => auctionFits(f.meta, a, f.item.name));
  if (!fits.length) return { do: "nothing" };
  const tell = (why: string): RivenVerdict => ({ do: "tell", auctions: fits, why });
  if (!f.autoTrades) return tell("Mark sales sold from the game is off");
  if (!isSale(f.trade)) return tell("the trade wasn't a sale for platinum alone");
  if (!f.recent) return tell("the trade is older than half an hour, or was made while MyOrbiter was closed, or may be from before it last signed in to warframe.market");
  const given = f.trade.offered.filter((x) => x.riven).reduce((n, x) => n + x.count, 0);
  if (given > 1) return tell("the trade held more than one riven");
  if (fits.length > 1) return tell("more than one of your auctions fits it");
  const a = fits[0];
  // An auction that came without its rank is never taken for one at rank 0: it may be a ranked riven's.
  if (a.rank == null) return tell("warframe.market gave the auction without its rank, so it may be for another riven of that name");
  if (f.item.rank == null || f.item.rank !== a.rank) return tell(`its rank in the game (${f.item.rank ?? "not logged"}) isn't the auction's (${a.rank})`);
  if (!f.held) return tell("your inventory hasn't been read, so another riven of that name can't be ruled out");
  // The held rivens go only with the time of the read that gave them: without it, nothing is closed.
  if (f.held.at == null) return tell("when your inventory was last read isn't known, so another riven of that name can't be ruled out");
  const like = heldLike(f.held.rivens, a);
  if (like > 1) return tell("your inventory holds more than one riven that may be it");
  if (like === 1) {
    if (f.trade.at != null && f.trade.at * 1000 > f.seen) return tell("whether your inventory was last read before or after this trade isn't known, so another riven of that name can't be ruled out");
    const before = f.sameRead && f.trade.at != null && f.held.at < f.trade.at * 1000;
    if (!before) return tell("your inventory still holds a riven that may be it");
  }
  if (underOldName(f.meta, a, f.item.name)) return tell("it is up under the name the riven had before Update 45");
  return { do: "close", auction: a };
}

/**
 * Reads of the player's auctions made for one trade's rivens, at most: the first, then two more a
 * minute apart while the read fails, counted in one run of the app. After that the trade goes by the
 * auctions already known and isn't closed.
 */
export const RIVEN_READS = 3;

/**
 * A verdict made by the auctions already known, after the reads for its trade ran out (`fresh`
 * false): a close turns into a telling, since a close only goes by a read made for it just now.
 */
export function unreadVerdict(v: RivenVerdict, fresh: boolean): RivenVerdict {
  return v.do === "close" && !fresh ? { do: "tell", auctions: [v.auction], why: "your auctions couldn't be read just now, so it wasn't closed" } : v;
}

/**
 * Whether a verdict is kept as the riven's decision. Nothing to do (no open auction fits) is kept
 * only from a read of the auctions made after the trade (`readAt`, `tradeAt` in unix ms; `readAt`
 * null when no read is known): an older list can lack an auction put up since, so the riven stays
 * due and is decided at a later read. A telling or a close is kept from any read (on an older list
 * a close has already become a telling, `unreadVerdict`).
 */
export function verdictKept(v: RivenVerdict, readAt: number | null, tradeAt: number): boolean {
  return v.do !== "nothing" || (readAt != null && readAt >= tradeAt);
}

/**
 * The trades with a riven given that isn't decided yet, by its trade's key (`key`: tradeKey with
 * the log's own session start, the same on every read of the same log). A log read again, or read
 * anew after a restart, brings the same keys, so a trade decided once is never due again.
 */
export function rivenTradesDue(list: RivenSold[], trades: Trade[], key: (t: Trade) => string): Trade[] {
  return trades.filter((t) => t.offered.some((x) => x.riven && !rivenDecided(list, key(t), x)));
}

/** What became of a riven given in a trade, kept in the settings so a trade is decided once. */
export type RivenSoldState =
  /** The close was sent; until it answers. Found at load: the close may or may not have gone, so it is told. */
  | "closing"
  /** Closed by MyOrbiter (or found closed). */
  | "closed"
  /** Told, waiting for the player: one click to close. */
  | "told"
  /** A close that failed: told, one click to try again. */
  | "failed"
  /** Put away by the player: the auction stays up. */
  | "kept"
  /** No open auction fitted it. */
  | "none";

export interface RivenSold {
  /** The trade's key (tradeKey) and the riven as the log named it. */
  trade: string;
  riven: string;
  rank: number | null;
  /** The trade's time (unix ms). */
  at: number;
  partner: string;
  /** How many rivens of that name the trade gave, when more than one: this entry stands for them all. */
  given?: number;
  /** The open auctions that fitted it when the trade was decided: one to close by a click, or several (told only). */
  auctions: string[];
  state: RivenSoldState;
  /** Why it wasn't closed, or why the close failed. */
  why?: string;
}

/** Riven sales kept: the newest, and every one of the game session still running. */
export const RIVEN_SOLD_MAX = 100;

/** Whether this riven of this trade has been decided already (kept across restarts). */
export const rivenDecided = (list: RivenSold[], trade: string, riven: TradeItem) => list.some((r) => r.trade === trade && r.riven === riven.name);

/** RivenSold's `given` for a riven given in a trade: the rivens of its name there, left out for one. */
export function givenAlike(trade: Pick<Trade, "offered">, riven: Pick<TradeItem, "name">): { given?: number } {
  const given = trade.offered.filter((x) => x.riven && x.name === riven.name).reduce((n, x) => n + x.count, 0);
  return given > 1 ? { given } : {};
}

/** The list with `r` first, the oldest going past RIVEN_SOLD_MAX except those of `session` (the game session's key prefix). */
export function keepRivenSold(list: RivenSold[], r: RivenSold, session: string | null): RivenSold[] {
  const all = [r, ...list.filter((x) => !(x.trade === r.trade && x.riven === r.riven))];
  if (all.length <= RIVEN_SOLD_MAX) return all;
  const live = session == null ? null : `${session}|`;
  return all.filter((x, i) => i < RIVEN_SOLD_MAX || (live != null && x.trade.startsWith(live)));
}

/** The list with one entry's state (and reason) changed. */
export function setRivenSold(list: RivenSold[], r: Pick<RivenSold, "trade" | "riven">, state: RivenSoldState, why?: string): RivenSold[] {
  return list.map((x) => (x.trade === r.trade && x.riven === r.riven ? { ...x, state, ...(why ? { why } : { why: undefined }) } : x));
}

/**
 * The riven sales to show the player now: told or failed (a close found unfinished at load is
 * loaded as failed, rivenSoldOf), whose auction is still open in `open` (the last read of the player's auctions). Once the auction
 * is closed, wherever that was done, or the player has put it away, it isn't shown again.
 * `gone`: how many of the auctions that fitted it aren't open any more, once as many are gone as
 * rivens of that name were sold (soldAlike), and 0 until then: an auction still up is for one of
 * them. With several, those gone are taken for the rivens sold: which riven each was for isn't
 * known, so the ones still up may be for rivens the player kept, and none of them is offered for
 * closing.
 */
export function rivenSoldShown(list: RivenSold[], open: MyAuction[]): { sold: RivenSold; auctions: MyAuction[]; gone: number }[] {
  const out: { sold: RivenSold; auctions: MyAuction[]; gone: number }[] = [];
  for (const sold of list) {
    if (sold.state !== "told" && sold.state !== "failed") continue;
    const auctions = open.filter((a) => !a.closed && sold.auctions.includes(a.id));
    const gone = sold.auctions.length - auctions.length;
    if (auctions.length) out.push({ sold, auctions, gone: gone < soldAlike(list, sold) ? 0 : gone });
  }
  return out;
}

/**
 * How many rivens sold the auctions that fit `sold` were up for: those its trade gave, and those of
 * every other sale of that name whose auctions are all among these. One the player put away
 * ("Keep it up") says its auction stays, so it doesn't count.
 */
const soldAlike = (list: RivenSold[], sold: RivenSold): number =>
  list
    .filter((r) => r === sold || (r.riven === sold.riven && r.state !== "kept" && r.auctions.length > 0 && r.auctions.every((a) => sold.auctions.includes(a))))
    .reduce((n, r) => n + (r.given ?? 1), 0);

/**
 * Whether a fresh read still has the auction to close as it was decided: open, the same id, and
 * still fitting the riven (`auctionFits`) at the logged rank; an auction without its rank is at
 * none. `rank` null (the player's own click) leaves the rank aside. A close is sent only then.
 */
export function stillToClose(meta: RivenMeta, auctions: MyAuction[], id: string, riven: string, rank: number | null): MyAuction | null {
  const a = auctions.find((x) => x.id === id);
  return a && !a.closed && auctionFits(meta, a, riven) && (rank == null || a.rank === rank) ? a : null;
}

/**
 * Whether an auction that fits a riven sold by its name may be another riven's: it has no rank, or
 * another one than the riven sold (`sold`; null when the log gave none). The one-click close leaves
 * the rank aside, so the player is then told to check first.
 */
export const rankInDoubt = (a: Pick<MyAuction, "rank">, sold: number | null): boolean => a.rank == null || a.rank !== sold;

/** The notice's words on a riven sold whose auction, or auctions, MyOrbiter left up: `why`, then what to do. `rank`: the riven sold's. */
export function rivenLeftUp(partner: string, why: string, auctions: MyAuction[], rank: number | null): string {
  const [which, next] =
    auctions.length > 1 ? ["an auction for it", "Close the right one on Orders."]
    : rankInDoubt(auctions[0], rank) ? ["an auction of that name", "Check on Orders which riven the auction is for before closing it."]
    : ["its auction", "Close it in one click on Orders or Rivens."];
  return `You gave it to ${partner}. MyOrbiter didn't close ${which}: ${why}. ${next}`;
}

/** Why `stillToClose` turned down `a`, the auction as the read just before closing gave it: only its rank missing, or changed. */
export function changedWhy(meta: RivenMeta, a: MyAuction | undefined, riven: string): string {
  return a && a.rank == null && auctionFits(meta, a, riven) ? "warframe.market gave it without its rank just before closing" : "the auction changed before it could be closed";
}

/** Settings' list as saved: entries of the right shape only; a close found unfinished is told (it may or may not have gone). */
export function rivenSoldOf(raw: unknown): RivenSold[] {
  if (!Array.isArray(raw)) return [];
  const states: RivenSoldState[] = ["closing", "closed", "told", "failed", "kept", "none"];
  const out: RivenSold[] = [];
  for (const x of raw as Partial<RivenSold>[]) {
    if (!x || typeof x !== "object" || typeof x.trade !== "string" || typeof x.riven !== "string" || typeof x.at !== "number" || !Number.isFinite(x.at)) continue;
    if (!states.includes(x.state as RivenSoldState) || !Array.isArray(x.auctions)) continue;
    const auctions = x.auctions.filter((a): a is string => typeof a === "string").slice(0, 10);
    const rank = typeof x.rank === "number" && Number.isFinite(x.rank) ? x.rank : null;
    const closing = x.state === "closing";
    const why = closing ? "MyOrbiter was closed while it was closing the auction" : typeof x.why === "string" ? x.why.slice(0, 300) : undefined;
    const given = Number.isInteger(x.given) && x.given! > 1 ? { given: x.given } : {};
    out.push({ trade: x.trade, riven: x.riven, rank, at: x.at, partner: typeof x.partner === "string" ? x.partner : "", ...given, auctions, state: closing ? "failed" : (x.state as RivenSoldState), ...(why ? { why } : {}) });
    if (out.length >= RIVEN_SOLD_MAX * 3) break;
  }
  return out;
}
