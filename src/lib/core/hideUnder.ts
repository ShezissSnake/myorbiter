// Hide under a price, on Orders: one press hides every sell listing buyers can see whose price is
// under a figure the player chose, and one press shows those again. It keeps the player's few
// trades of the day for the listings worth them; nothing here acts by itself.
//
// MyOrbiter remembers which listings the press hid (saved in the settings, so across a restart),
// and shows again only those: a listing hidden for another reason (by hand, by the last-copy
// rule) is never among them. A listing the player has shown, changed (price or copies, a sale
// marked included), sold out or removed since leaves the memory and is left as it is. Showing
// one again goes through the same check as Show all hidden (marketStore.svelte.ts › setShown).

import { MAX_PLAT, wholeIn } from "./amounts";
import type { MyOrder } from "./market";
import { NO_LONGER_LISTED } from "./soldOut";

/** A listing the press hid: which account and platform it is of, as it was when hidden, and the figure it was under. */
export interface HiddenUnder {
  id: string;
  /** core/approved.ts › whoseRead: the account signed in and the platform. */
  whose: string;
  platinum: number;
  quantity: number;
  /** The figure it was hidden under (whole platinum). */
  under: number;
  /** When (Unix ms). */
  at: number;
}

/** The saved setting (`settings.market.hideUnder`): the figure last typed (none: null), and the listings the press hid. */
export interface HideUnderSettings {
  price: number | null;
  hidden: HiddenUnder[];
}

export const defaultHideUnder = (): HideUnderSettings => ({ price: null, hidden: [] });

/** A figure as it is kept: whole platinum from 1 to MAX_PLAT; anything else is none. */
export function hidePriceOf(v: unknown): number | null {
  return wholeIn(v, 1, MAX_PLAT) ? v : null;
}

/**
 * A figure as it loads from the saved settings: whole platinum from 1 up, a figure over MAX_PLAT
 * (saved while the cap was 999,999) brought down to it; anything else is none.
 */
export function hidePriceSaved(v: unknown): number | null {
  return wholeIn(v, 1, Number.MAX_SAFE_INTEGER) ? Math.min(v, MAX_PLAT) : null;
}

/** The figure typed into the box: empty, not whole, or out of range is none. */
export function hidePriceTyped(text: string): number | null {
  const t = text.trim();
  return t === "" || !/^\d+$/.test(t) ? null : hidePriceOf(Number(t));
}

const isEntry = (h: unknown): h is HiddenUnder => {
  const e = h as HiddenUnder | null;
  return !!e && typeof e === "object" && typeof e.id === "string" && e.id !== "" && typeof e.whose === "string" && e.whose !== "" && wholeIn(e.platinum, 0, MAX_PLAT) && wholeIn(e.quantity, 1, Number.MAX_SAFE_INTEGER) && hidePriceSaved(e.under) != null && typeof e.at === "number" && Number.isFinite(e.at);
};

/** The saved setting as it loads: a file from before has none (no figure, nothing remembered); a malformed entry is dropped. */
export function hideUnderOf(v: unknown): HideUnderSettings {
  const o = v as { price?: unknown; hidden?: unknown } | null;
  if (!o || typeof o !== "object") return defaultHideUnder();
  const seen = new Set<string>();
  const hidden = Array.isArray(o.hidden)
    ? o.hidden.filter(isEntry).filter((h) => !seen.has(h.id) && !!seen.add(h.id)).map((h) => ({ id: h.id, whose: h.whose, platinum: h.platinum, quantity: h.quantity, under: hidePriceSaved(h.under)!, at: h.at }))
    : [];
  return { price: hidePriceSaved(o.price), hidden };
}

/**
 * What one press would hide: sell listings buyers can see whose price each is under `price`. A
 * listing at the figure or over it, a hidden one and every buy order are left as they are. None
 * without a figure.
 */
export function underPrice(orders: readonly MyOrder[], price: number | null): MyOrder[] {
  if (price == null || hidePriceOf(price) == null) return [];
  return orders.filter((o) => o.type === "sell" && o.visible && o.platinum < price);
}

/** The memory after the press hid `o` (an entry already there for it is replaced). */
export function hidUnder(hidden: readonly HiddenUnder[], o: MyOrder, whose: string, under: number, now: number): HiddenUnder[] {
  return [...hidden.filter((h) => h.id !== o.id), { id: o.id, whose, platinum: o.platinum, quantity: o.quantity, under, at: now }];
}

/** The memory without `ids` (shown, or changed, by any way MyOrbiter knows of). */
export function forgetUnder(hidden: readonly HiddenUnder[], ids: readonly string[]): HiddenUnder[] {
  const gone = new Set(ids);
  return hidden.some((h) => gone.has(h.id)) ? hidden.filter((h) => !gone.has(h.id)) : (hidden as HiddenUnder[]);
}

/** Whether a listing is still as the press left it: a sell listing, hidden, at the same price and copies. */
const unchanged = (h: HiddenUnder, o: MyOrder | undefined): o is MyOrder => !!o && o.type === "sell" && !o.visible && o.platinum === h.platinum && o.quantity === h.quantity;

/**
 * The memory against a read of `whose` listings: `keep` is the memory with this account's
 * listings that are shown, changed, sold out or removed taken out (another account's or
 * platform's entries are kept untouched: this read says nothing of them); `back` the listings a
 * press would show again, in the memory's order.
 */
export function hiddenUnderNow(hidden: readonly HiddenUnder[], orders: readonly MyOrder[], whose: string): { keep: HiddenUnder[]; back: MyOrder[] } {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const keep: HiddenUnder[] = [];
  const back: MyOrder[] = [];
  for (const h of hidden) {
    if (h.whose !== whose) {
      keep.push(h);
      continue;
    }
    const o = byId.get(h.id);
    if (!unchanged(h, o)) continue;
    keep.push(h);
    back.push(o);
  }
  return { keep, back };
}

/** A listing that left the memory because it is no longer as the press hid it, and why; its name while the listing is still there. */
export interface LeftUnder {
  id: string;
  name: string | null;
  why: string;
}

/** Why an entry of this account leaves the memory, from the listings as they are now (see hiddenUnderNow). */
export function whyLeft(h: HiddenUnder, orders: readonly MyOrder[]): string {
  const o = orders.find((x) => x.id === h.id);
  if (!o) return "sold out or removed";
  if (o.visible) return "shown since";
  return "price or copies changed since";
}

/** The words for listings that left the memory: each named with why, those gone counted ("2 listings sold out or removed"). */
export function leftWords(left: readonly LeftUnder[]): string {
  const named = left.filter((l) => l.name != null).map((l) => `${l.name} (${l.why})`);
  const counts = new Map<string, number>();
  for (const l of left) if (l.name == null) counts.set(l.why, (counts.get(l.why) ?? 0) + 1);
  const counted = [...counts].map(([why, n]) => `${n} listing${n === 1 ? "" : "s"} ${why}`);
  return [...named, ...counted].join("; ");
}

/**
 * What a press that shows hidden listings did: those shown, which of them with fewer copies
 * (`from`: before; `elsewhere`: not by this press, but sold or changed on the website), those still
 * hidden, with why (`failed`: something went wrong, not a rule or a wait), those sold out or removed by their turn
 * (`gone`; Hide under a price tells them with the others that left its memory), and those not known
 * to be shown or hidden, as neither warframe.market's answer nor a read since tells (`unsure`).
 */
export interface ShownAgain {
  shown: MyOrder[];
  lowered: { o: MyOrder; from: number; elsewhere?: boolean }[];
  stayed: { o: MyOrder; why: string; failed?: boolean }[];
  gone?: MyOrder[];
  unsure?: { o: MyOrder; why: string }[];
}

/** A line under a button that shows or hides listings; `bad`: something went wrong, so it is drawn as a failure. */
export interface ToldLine {
  text: string;
  bad?: boolean;
}

/** The lines for it: one for each listing shown with fewer copies, still hidden, not known or gone. */
export function shownLines(r: ShownAgain, name: (o: MyOrder) => string): ToldLine[] {
  const n = r.shown.length;
  const fewer = r.lowered.filter((l) => !l.elsewhere).length;
  const why = !fewer ? "." : `, ${n === 1 ? "" : `${fewer} `}with fewer copies: no more can go now.`;
  return [
    { text: `${n} listing${n === 1 ? "" : "s"} shown again${why}` },
    ...r.lowered.map(({ o, from }) => ({ text: `${name(o)}: shown with ${o.quantity} ${o.quantity === 1 ? "copy" : "copies"}, it was ${from}.` })),
    ...r.stayed.map(({ o, why, failed }) => ({ text: `${name(o)} stays hidden: ${why}.`, bad: !!failed })),
    ...(r.unsure ?? []).map(({ o, why }) => ({ text: `${name(o)} may or may not be shown now: ${why}.`, bad: true })),
    ...(r.gone ?? []).map((o) => ({ text: `${name(o)}: ${NO_LONGER_LISTED}.` })),
  ];
}

/**
 * The button's word for it: how many were shown, and how many stay hidden by a rule or a wait.
 * `bad`, in place of it, when something went wrong: one failed, or it isn't known whether it went.
 */
export function shownWord(r: ShownAgain): { word: string; bad: boolean } {
  const failed = r.stayed.filter((s) => s.failed).length;
  const unsure = r.unsure?.length ?? 0;
  if (failed) return { word: `${failed} not shown`, bad: true };
  if (unsure) return { word: `${unsure} not known`, bad: true };
  const kept = r.stayed.length ? `${r.stayed.length} kept hidden` : "";
  const shown = r.shown.length ? `${r.shown.length} shown` : "";
  return { word: [shown, kept].filter(Boolean).join(", ") || "None to show", bad: false };
}

/** The hide button's words: how many it would hide, under what; none to hide or no figure, it says so. */
export function hideLabel(n: number, price: number | null): string {
  if (price == null) return "Hide listings under a price";
  if (!n) return `None shown under ${price}p`;
  return `Hide ${n} listing${n === 1 ? "" : "s"} under ${price}p`;
}

/** The show-again button's words: the figure when every one was hidden under the same one. */
export function showBackLabel(back: readonly HiddenUnder[]): string {
  const n = back.length;
  const unders = new Set(back.map((h) => h.under));
  const under = unders.size === 1 ? `${[...unders][0]}p` : "a price";
  return `Show the ${n === 1 ? "1 listing" : `${n} listings`} hidden under ${under}`;
}
