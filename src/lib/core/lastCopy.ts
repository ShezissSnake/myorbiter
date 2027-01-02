// While a buyer is writing to you, your last copy of something shouldn't draw a second buyer.
//
// The game log says a private chat opened, and with whom, but not who wrote first or what about, so
// on any new one every listing down to its last copy is hidden from warframe.market. Each comes back after a while
// unless it sold in the meantime (the sale closes the listing) or the player showed or hid it by
// hand since (the player's last word wins: it leaves the list). A copy can also sell in game without
// warframe.market hearing of it (Mark sales sold off), so a listing comes back only once an
// inventory read taken after it was hidden still holds the copy; until then it waits.
//
// Each is remembered with the account and platform it was hidden on: another's listings, read after
// a sign-in or a change of platform, say nothing of it, and it waits for its own.

import type { MyOrder } from "./market";

/** A listing MyOrbiter hid on a whisper, and when (unix ms). */
export interface HiddenForWhisper {
  id: string;
  at: number;
  /** The time of an inventory read made by the clock before it was set back (clockSetBack): it may be from before the hiding, so it never counts as taken after. */
  oldRead?: number;
  /** core/approved.ts › whoseRead: the account and platform it was hidden on. Missing on one an older build saved: taken for the listings held. */
  whose?: string;
}

/** The hidden list as it loads: an entry without an id and a time is dropped, a damaged `whose` or `oldRead` is none. */
export function hiddenForWhisperOf(v: unknown): HiddenForWhisper[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((h: unknown): h is HiddenForWhisper => !!h && typeof (h as HiddenForWhisper).id === "string" && typeof (h as HiddenForWhisper).at === "number")
    .map((h) => ({ id: h.id, at: h.at, ...(typeof h.oldRead === "number" ? { oldRead: h.oldRead } : {}), ...(typeof h.whose === "string" && h.whose ? { whose: h.whose } : {}) }));
}

/** Whether `whose` listings are the ones that tell of `h` (one with no account saved: any are). */
const isOf = (h: HiddenForWhisper, whose: string | null) => h.whose == null || h.whose === whose;

/** The ones of `hidden` that are `whose` listings. */
export function hidesOf(hidden: readonly HiddenForWhisper[], whose: string | null): HiddenForWhisper[] {
  return hidden.filter((h) => isOf(h, whose));
}

export const DEFAULT_HIDE_MINUTES = 10;
/** The longest time that can be set for "Hidden for", in minutes: the field's `max`, and the most a saved time loads as. (A listing can stay hidden longer, until an inventory read holds the copy again.) */
export const MAX_HIDE_MINUTES = 120;

/**
 * A saved "hidden for" time as it loads: a number of 1 or more, rounded to a whole number and cut
 * to MAX_HIDE_MINUTES. Anything else (text, 0, a fraction under 1, nothing) is the default.
 */
export function hideMinutesOf(v: unknown): number {
  return typeof v === "number" && v >= 1 ? Math.min(Math.round(v), MAX_HIDE_MINUTES) : DEFAULT_HIDE_MINUTES;
}

/** Sell listings still shown with one copy left: the ones a second buyer would find already gone. */
export function lastCopies(orders: MyOrder[]): MyOrder[] {
  return orders.filter((o) => o.type === "sell" && o.visible && o.quantity === 1);
}

/**
 * The hidden list after hiding `orders`, `whose` listings, now. One already on the list keeps its time: whispers
 * come one after another while you trade, and restarting the wait on each kept listings hidden
 * for hours.
 */
export function hideNow(hidden: HiddenForWhisper[], orders: MyOrder[], now: number, whose: string | null = null): HiddenForWhisper[] {
  const ids = new Set(hidden.map((h) => h.id));
  return [...hidden, ...orders.filter((o) => !ids.has(o.id)).map((o) => ({ id: o.id, at: now, ...(whose ? { whose } : {}) }))];
}

/**
 * The hidden list with the computer's clock set back since (the same list when it wasn't). A hide
 * time in the future becomes now, so the wait starts again rather than lasting until the clock
 * catches up. An inventory read with a time in the future was made before the change, and whether
 * before or after the hiding isn't known: each listing notes it (`oldRead`), to wait for another.
 */
export function clockSetBack(hidden: HiddenForWhisper[], now: number, readAt: number | null): HiddenForWhisper[] {
  const old = readAt != null && readAt > now ? readAt : null;
  if (!hidden.some((h) => h.at > now || (old != null && h.oldRead !== old))) return hidden;
  return hidden.map((h) => ({ ...h, at: Math.min(h.at, now), ...(old != null ? { oldRead: old } : {}) }));
}

/**
 * What to do with the listings MyOrbiter hid: the ones whose wait is over and are still listed and
 * hidden, to show again; and the list to keep. A listing that's gone (sold, or taken down) or that
 * was shown since is dropped from the list, and never touched. `readAt` is when the newest
 * inventory read was taken (unix ms; null: none): a listing is shown again only against a read
 * taken after it was hidden, and never against its `oldRead`. One whose wait is over without such a read stays on the list with its
 * time, and is in `waiting` too. `whose`: the account and platform `orders` are of (null: not
 * known); one hidden on another stays on the list untouched.
 */
export function dueToShow(
  hidden: HiddenForWhisper[],
  orders: MyOrder[],
  now: number,
  minutes: number,
  readAt: number | null,
  whose: string | null = null,
): { show: MyOrder[]; keep: HiddenForWhisper[]; waiting: HiddenForWhisper[] } {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const show: MyOrder[] = [];
  const keep: HiddenForWhisper[] = [];
  const waiting: HiddenForWhisper[] = [];
  for (const h of hidden) {
    if (!isOf(h, whose)) {
      keep.push(h);
      continue;
    }
    const o = byId.get(h.id);
    if (!o || o.visible) continue;
    if (now - h.at < minutes * 60_000) keep.push(h);
    else if (readAt != null && readAt > h.at && readAt !== h.oldRead) show.push(o);
    else {
      keep.push(h);
      waiting.push(h);
    }
  }
  return { show, keep, waiting };
}

/** The list without `ids`: the player showed or hid them by hand, and that word wins. */
export function forget(hidden: HiddenForWhisper[], ids: string[]): HiddenForWhisper[] {
  const gone = new Set(ids);
  return hidden.some((h) => gone.has(h.id)) ? hidden.filter((h) => !gone.has(h.id)) : hidden;
}
