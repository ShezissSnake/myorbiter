// warframe.market's public riven lists (weapon and stat names, `rivens.meta`) for a riven given in a
// trade (core/rivenSold.ts). Telling which of the player's auctions fits that riven goes by
// warframe.market's weapon names, so a riven trade that is due while the lists are missing asks for
// them itself (`rivens.loadMetaForTrades`: through the call the pages' read makes, signed out, the
// copy kept a day; a page's read that is out is shared), instead of waiting for a page to read them. A few tries at most, spaced; after that it waits for
// a page or a riven cycle, as before. Nothing here decides a riven: that stays rivenSold.ts's.
import type { RivenMeta } from "./rivens";
import type { Trade } from "./types";
import { fresh } from "./fresh";
import { rivenTradesDue, type RivenSold } from "./rivenSold";
import { backoff } from "./upkeep";

/**
 * Tries at the lists for one trade, at most: the first, then two more while they fail, counted in
 * one run of the app (the same bound as the reads of the player's auctions, RIVEN_READS). One try
 * serves every trade due at that moment, and counts for each of them.
 */
export const RIVEN_LISTS_TRIES = 3;
/**
 * After a try that failed, how long until the next (ms), counted from when it failed. A try is one
 * read of the lists: answered from the copy kept while it is under a day old, otherwise two
 * requests (weapons, then stats) through warframe.market's queue in market.rs, whose own waits and
 * time limits set how long it takes. A minute apart is the pages' first wait after a failed read
 * (RivenListsWait); the pages' longer waits after more failures don't hold a trade's tries, which
 * RIVEN_LISTS_TRIES bounds instead.
 */
export const RIVEN_LISTS_GAP_MS = 60_000;

/** After a failed read of the lists, how long the pages' next read waits at least (ms). */
export const RIVEN_LISTS_WAIT_MS = 60_000;
/** The longest that wait grows to while the failures go on (ms). */
export const RIVEN_LISTS_WAIT_MAX_MS = 10 * 60_000;

/**
 * The wait after a failed read of the lists, for every page's ask (Orders, Rivens, Builds, a riven
 * cycle; rivens.loadMeta): none is sent before it is over. A minute after the first failure, doubled
 * after each one in a row up to RIVEN_LISTS_WAIT_MAX_MS, counted from when the read failed; a read
 * that worked (whatever lists it brought) ends it. A riven trade's read counts here too, but is not
 * held by it: the trade keeps its own tries (RivenListsTries).
 */
export class RivenListsWait {
  private failures = 0;
  /** When the last read failed, and how long the next waits from then (ms; 0: no wait). */
  private failedAt = 0;
  private wait = 0;
  /** Why the last failed read failed; null after one that worked. */
  reason: string | null = null;

  /** A read failed at `now`, for `why`: the next waits a minute, or longer after more in a row. */
  failed(why: string, now: number) {
    this.failures++;
    this.failedAt = now;
    this.wait = backoff(RIVEN_LISTS_WAIT_MS, this.failures - 1, RIVEN_LISTS_WAIT_MAX_MS);
    this.reason = why;
  }

  /** A read worked: no wait. */
  worked() {
    this.failures = 0;
    this.wait = 0;
    this.reason = null;
  }

  /** Whether a read asked for at `now` must wait. */
  holds(now: number): boolean {
    return fresh(this.failedAt, this.wait, now);
  }
}

/**
 * Lists a riven can be told by: loaded, with at least one weapon. An empty weapon list would fit no
 * auction and read as "no auction fits", so it counts as missing.
 */
export function rivenListsUsable(meta: RivenMeta | null): meta is RivenMeta {
  return meta != null && meta.weapons.length > 0;
}

export type RivenTradeStep =
  /** No riven trade due: signed out, no trade, none with a riven, or every riven decided or being decided. */
  | { do: "nothing" }
  /** Rivens due and the lists missing: ask for them first (RivenListsTries says whether a try may go now). */
  | { do: "lists"; due: Trade[] }
  /** Rivens due and the lists there: decide them (core/rivenSold.ts). */
  | { do: "decide"; due: Trade[]; meta: RivenMeta };

/**
 * What the trade's effect in App.svelte does now about rivens given in trades. Nothing while signed
 * out (the auctions aren't known), nor with no riven due (`rivenTradesDue`: a riven not decided yet;
 * `busy`: trades being decided now, by their key); with some due, the lists first when they are
 * missing, then the decision. The switch "Mark sales sold from the game" isn't asked: a riven is
 * looked at whatever it says, since the telling needs the same lists and auctions.
 */
export function rivenTradeStep(f: { trades: Trade[]; linked: boolean; sold: RivenSold[]; key: (t: Trade) => string; busy: (key: string) => boolean; meta: RivenMeta | null }): RivenTradeStep {
  if (!f.trades.length || !f.linked) return { do: "nothing" };
  const due = rivenTradesDue(f.sold, f.trades, f.key).filter((t) => !f.busy(f.key(t)));
  if (!due.length) return { do: "nothing" };
  if (!rivenListsUsable(f.meta)) return { do: "lists", due };
  return { do: "decide", due, meta: f.meta };
}

/**
 * The tries at the lists made for riven trades in this run: at most RIVEN_LISTS_TRIES per trade, one
 * at a time, and RIVEN_LISTS_GAP_MS after one failed before the next.
 */
export class RivenListsTries {
  private tries = new Map<string, number>();
  private out = false;
  /** When the last try failed; null after one that worked, or before any. */
  private failedAt: number | null = null;

  /**
   * Whether a try may go now for trades `keys`: the try's number (the most any of them has had,
   * this one included), counted for each one with tries left; null while a try is out, before the
   * gap after a failed one is over, or when none of them has tries left.
   */
  take(keys: string[], now: number): number | null {
    if (this.out || (this.failedAt != null && fresh(this.failedAt, RIVEN_LISTS_GAP_MS, now))) return null;
    const left = keys.filter((k) => (this.tries.get(k) ?? 0) < RIVEN_LISTS_TRIES);
    if (!left.length) return null;
    let n = 0;
    for (const k of left) {
      const next = (this.tries.get(k) ?? 0) + 1;
      this.tries.set(k, next);
      n = Math.max(n, next);
    }
    this.out = true;
    return n;
  }

  /** The try has ended (`ok`: usable lists came back) at `now`; after a failure, the next waits the gap. */
  done(ok: boolean, now: number) {
    this.out = false;
    this.failedAt = ok ? null : now;
  }

  /** Whether any of trades `keys` has a try left. */
  left(keys: string[]): boolean {
    return keys.some((k) => (this.tries.get(k) ?? 0) < RIVEN_LISTS_TRIES);
  }
}
