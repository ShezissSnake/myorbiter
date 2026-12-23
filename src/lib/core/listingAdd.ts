// Copies added to a listing already up (the listing form, marketStore › addToListing): what the
// form says it will send, and, after a change warframe.market gave no answer to, whether a read of
// the listing shows it went through. Copies are sent as the listing's new count, worked out from a
// read made just before: a count worked out again from a listing that has the copies already would
// add them twice, so nothing is sent again before this says they aren't in it.
import { shown } from "./amounts";

/** What a change to a listing sends: only what changes. */
export interface ListingChange {
  quantity?: number;
  platinum?: number;
}
/** A listing as a read had it. */
export interface ListingSeen {
  quantity: number;
  platinum: number;
  updatedAt: string | null;
}

/**
 * Whether a change with no answer went through, by the listing as it was read `before` it and as it
 * is read `now`: "went" when everything it sent is there; "not" when the listing is as it was
 * before; "unclear" otherwise. A sale marked on it meanwhile (`sold`), or warframe.market's own
 * date of its last change moved on, leaves a count that proves nothing: 3 and 1 added, one of
 * them sold, reads as 3 again.
 */
export function changeWent(before: ListingSeen, sent: ListingChange, now: ListingSeen | null | undefined, sold: boolean): "went" | "not" | "unclear" {
  if (!now || sold) return "unclear";
  if ((sent.quantity == null || now.quantity === sent.quantity) && (sent.platinum == null || now.platinum === sent.platinum)) return "went";
  const touched = before.updatedAt != null && now.updatedAt != null && before.updatedAt !== now.updatedAt;
  return !touched && now.quantity === before.quantity && now.platinum === before.platinum ? "not" : "unclear";
}

/** The form set to add `adding` copies at `platinum` to a listing: `listed` copies at `own`. */
export interface Adding {
  adding: number | null | undefined;
  platinum: number | null | undefined;
  listed: number;
  own: number;
}
/** The price in the form isn't the listing's own: sending it changes every copy already listed. */
export const changesAll = (a: Adding) => typeof a.platinum === "number" && Number.isFinite(a.platinum) && a.platinum !== a.own;
const total = (a: Adding) => shown(typeof a.adding === "number" ? a.listed + a.adding : null);

/** The button: "Add 1 at 40p" at the listing's own price, "Add 1, all 4 at 55p" when it changes every copy's. */
export function addLabel(a: Adding): string {
  if (a.adding === 0) return a.platinum && changesAll(a) ? (a.listed > 1 ? `Set all ${a.listed} to ${a.platinum}p` : `Set price to ${a.platinum}p`) : "Set the price";
  const add = `Add ${shown(a.adding)}`;
  if (!a.platinum) return add;
  return changesAll(a) ? `${add}, all ${total(a)} at ${a.platinum}p` : `${add} at ${a.platinum}p`;
}

/** The line above the button, after "Add to your listing (3 at 40p) instead of making a second one". */
export function addNote(a: Adding): string {
  if (!changesAll(a)) return "";
  return a.adding === 0 ? `: sets ${a.listed > 1 ? `all ${a.listed} copies` : "it"} to ${a.platinum}p` : `: sets all ${total(a)} copies to ${a.platinum}p`;
}
