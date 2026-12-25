// The numbers the listing and buy forms send to warframe.market: whole platinum and whole copies.
// A number box takes 2.5, -5 or nothing at all; none of those is a price or a quantity.

/**
 * The most platinum a listing, buy order or alert can ask: warframe.market's order API takes 1 to
 * 900,000 (its developer docs, Orders), and the app's back end refuses more before sending (market.rs).
 */
export const MAX_PLAT = 900_000;
/** The most copies one listing or buy order can be for. */
export const MAX_QTY = 9_999;

/** A whole number from `min` to `max`; empty, a fraction, a negative or NaN isn't. */
export function wholeIn(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

/** A form's number for a button label: "…" while the box is empty. */
export function shown(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) ? String(v) : "…";
}

/** What's wrong with a quantity or price typed in, for the line under the fields; null when fine or empty. */
export function amountProblem(quantity: unknown, platinum: unknown, minQuantity = 1): string | null {
  const typed = (v: unknown) => typeof v === "number" && !Number.isNaN(v);
  if (typed(quantity) && !wholeIn(quantity, minQuantity, MAX_QTY)) return `The quantity is a whole number from ${minQuantity} to ${MAX_QTY.toLocaleString("en")}.`;
  if (typed(platinum) && !wholeIn(platinum, 1, MAX_PLAT)) return `The price is a whole number of platinum from 1 to ${MAX_PLAT.toLocaleString("en")}.`;
  return null;
}

/**
 * Copies added to a listing that would take it over MAX_QTY, in words: what it holds, what would be
 * added and the most that can still go on it. Null when the total fits.
 */
export function overQtyCap(listed: number, adding: number): string | null {
  if (!(listed + adding > MAX_QTY)) return null;
  const room = Math.max(0, MAX_QTY - listed);
  const n = (v: number) => v.toLocaleString("en");
  return `Your listing has ${n(listed)}: adding ${n(adding)} would make ${n(listed + adding)}, over the ${n(MAX_QTY)} copies one listing can hold. ${room ? `Add at most ${n(room)}.` : "Add none, or list these on their own later."}`;
}

/** What a row on Orders holds typed: each box's text, and the listing's quantity when its quantity was typed. */
export interface RowEdit {
  quantity?: string;
  platinum?: string;
  /** The listing's quantity when the quantity box was typed in. */
  quantityOf?: number;
}

/**
 * The quantity typed in a row, while it still answers the listing as it is: one typed before the
 * listing's quantity changed under it (a sale marked, a read) is dropped, so a Save never puts back
 * copies that went meanwhile.
 */
export function typedQuantity(e: RowEdit | undefined, current: number): string | undefined {
  return e?.quantity != null && e.quantityOf === current ? e.quantity : undefined;
}

/** A row's change to send: only the numbers typed that differ from the listing, a stale quantity left out. */
export function rowChange(e: RowEdit | undefined, o: { quantity: number; platinum: number }): { quantity?: number; platinum?: number } | null {
  if (!e) return null;
  const whole = (v: string | undefined, max: number) => {
    const n = v == null || v.trim() === "" ? NaN : Number(v);
    return wholeIn(n, 1, max) ? n : null;
  };
  const out: { quantity?: number; platinum?: number } = {};
  const q = whole(typedQuantity(e, o.quantity), MAX_QTY);
  const pr = whole(e.platinum, MAX_PLAT);
  if (q != null && q !== o.quantity) out.quantity = q;
  if (pr != null && pr !== o.platinum) out.platinum = pr;
  return Object.keys(out).length ? out : null;
}
