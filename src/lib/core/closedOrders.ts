// Sales from warframe.market's side: every order you closed there (marked sold on the site, by
// Auto-match, or by MyOrbiter after a trade) is in your profile's statistics. Importing them fills
// in sales from before MyOrbiter logged them, and ones you marked sold on the website.
import type { Sale } from "../backend";
import { saleName } from "./sameSale";

/** One closed order, as src-tauri/src/market.rs `ClosedOrder` reads it. */
export interface ClosedOrder {
  id: string;
  kind: string;
  slug: string;
  name: string;
  rank: number | null;
  quantity: number;
  platinum: number;
  closedAt: string;
}

/** A sale logged within this long of a closed order of the same item is that order. */
const SAME_SALE_MS = 6 * 3_600_000;

/**
 * Your closed sell orders that the sale log doesn't have yet. A sale already logged for the same
 * item (and rank) within six hours is the same sale (one of the same quantity first, then the
 * nearest): it gets the order's id, so it's never imported twice, and keeps the platinum you
 * actually got.
 *
 * A part's closed order that no sale of that part takes (orders of a sale's own quantity are
 * placed first) is matched to a set sale, the nearest first, when: the order has no rank (a
 * prime part's never has one); the set sale is within six hours, has the part (`setParts`)
 * and room for the order's copies of it; and the set sale has no closed order of its own (a set
 * sold from its set listing closed no part listing). Such a set sale is mostly one the fold
 * made of part sales (foldSetSales: ones logged without a trade's key, by an older version or
 * by hand), whose part listings closed on warframe.market. Its id goes in the set sale's
 * `wfmParts`. Returns the new log (newest first) and how many were added and matched.
 */
export function importClosed(sales: Sale[], closed: ClosedOrder[], setParts: (set: string) => { name: string; required: number }[] | null = () => null): { sales: Sale[]; added: number; matched: number; fresh: Sale[] } {
  const out = sales.map((s) => ({ ...s, ...(s.wfmParts ? { wfmParts: [...s.wfmParts] } : {}) }));
  const known = new Set(out.flatMap((s) => [...(s.wfm ? [s.wfm] : []), ...(s.wfmParts ?? [])]));
  // Copies of each part a set sale can still take, by sale and part name (saleName).
  const byId = new Map(closed.map((c) => [c.id, c]));
  const room = new Map<Sale, Map<string, number>>();
  const roomOf = (s: Sale) => {
    let r = room.get(s);
    if (!r) {
      r = new Map();
      for (const p of setParts(s.item) ?? []) r.set(saleName(p.name), (r.get(saleName(p.name)) ?? 0) + p.required * s.quantity);
      // Parts matched by an earlier import: each takes its own part's room, by the closed order's
      // name (the profile lists every closed order each time). One no longer listed takes room
      // from any part, so it can't make room for an order to be matched twice.
      let taken = 0;
      for (const id of s.wfmParts ?? []) {
        const c = byId.get(id);
        const k = c ? saleName(c.name) : null;
        if (k != null && r.has(k)) r.set(k, Math.max(0, r.get(k)! - Math.max(1, c!.quantity)));
        else taken++;
      }
      for (const [k, n] of r) {
        const t = Math.min(n, taken);
        r.set(k, n - t);
        taken -= t;
      }
      room.set(s, r);
    }
    return r;
  };
  const fresh: { c: ClosedOrder; at: number }[] = [];
  for (const c of closed) {
    if (c.kind !== "sell" || known.has(c.id)) continue;
    const at = Date.parse(c.closedAt);
    if (!Number.isFinite(at) || !c.name) continue;
    known.add(c.id);
    fresh.push({ c, at });
  }
  let added = 0;
  let matched = 0;
  const addedSales: Sale[] = [];
  // Two passes: orders that match a logged sale of the same quantity take theirs first, so a sale
  // of 1 logged after a trade isn't taken by 2 marked sold on the website the same day. Then the
  // rest, by the nearest logged sale left.
  const left: { c: ClosedOrder; at: number }[] = [];
  // One trade's line logged as two sales a platinum apart (core/trades.ts › linePriced: the same
  // trade, item, rank and time) is one sale here, of their copies together, as its one closed order.
  const groups = new Map<string, Sale[]>();
  const candidates: Sale[][] = [];
  for (const s of out) {
    const k = s.trade != null ? `${s.trade}|${s.item}|${s.rank ?? ""}|${s.at}` : null;
    const g = k != null ? groups.get(k) : undefined;
    if (g) g.push(s);
    else {
      const one = [s];
      if (k != null) groups.set(k, one);
      candidates.push(one);
    }
  }
  const copies = (g: Sale[]) => g.reduce((n, s) => n + s.quantity, 0);
  for (const exact of [true, false]) {
    for (const f of exact ? fresh : left) {
      const { c, at } = f;
      const group = candidates
        .filter((g) => g.every((s) => !s.wfm) && g[0].item.toLowerCase() === c.name.toLowerCase() && (c.rank == null || g[0].rank == null || g[0].rank === c.rank) && Math.abs(g[0].at - at) < SAME_SALE_MS && (!exact || copies(g) === Math.max(1, c.quantity)))
        .sort((a, b) => Math.abs(a[0].at - at) - Math.abs(b[0].at - at))[0];
      const same = group?.[0];
      const name = saleName(c.name);
      const set = same || exact || c.rank != null ? null : out
        .filter((s) => !s.wfm && / set$/i.test(s.item) && Math.abs(s.at - at) < SAME_SALE_MS && (roomOf(s).get(name) ?? 0) >= Math.max(1, c.quantity))
        .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
      if (group) {
        for (const s of group) s.wfm = c.id;
        matched++;
      } else if (exact) left.push(f);
      else if (set) {
        roomOf(set).set(name, roomOf(set).get(name)! - Math.max(1, c.quantity));
        set.wfmParts = [...(set.wfmParts ?? []), c.id];
        matched++;
      } else {
        const sale: Sale = { at, item: c.name, rank: c.rank, quantity: Math.max(1, c.quantity), platinum: Math.round(c.platinum), wfm: c.id };
        out.push(sale);
        addedSales.push(sale);
        added++;
      }
    }
  }
  out.sort((a, b) => b.at - a.at);
  return { sales: out, added, matched, fresh: addedSales };
}

/** The sale log keeps this many sales, the newest. */
export const MAX_SALES = 2000;

/**
 * An import of closed orders into the sale log, cut to the newest `MAX_SALES`, with the words
 * that say what it did. A log the import fills past the cap loses its oldest sales, logged or
 * just found: the words count the found ones that were kept, and say the log is full. `sales` is
 * null when nothing was added or matched (the log isn't written).
 */
export function importedLog(sales: Sale[], closed: ClosedOrder[], setParts?: (set: string) => { name: string; required: number }[] | null, max = MAX_SALES): { sales: Sale[] | null; words: string } {
  const r = importClosed(sales, closed, setParts);
  const kept = r.sales.slice(0, max);
  const cut = r.sales.length - kept.length;
  const sells = closed.filter((c) => c.kind === "sell").length;
  const s = (n: number) => (n === 1 ? "" : "s");
  const other = `the other ${sells - r.added} ${sells - r.added === 1 ? "was" : "were"} already logged.`;
  const cap = `it keeps your newest ${max.toLocaleString("en-US")} sales`;
  let words: string;
  if (!sells) words = "warframe.market has no closed sales on your profile.";
  else if (!r.added) words = `All ${sells} closed sale${sells === 1 ? " on warframe.market was" : "s on warframe.market were"} already logged.`;
  else if (cut) {
    const left = new Set(kept);
    const stayed = r.fresh.filter((x) => left.has(x)).length;
    words = `Found ${r.added} new sale${s(r.added)} on warframe.market and kept ${stayed || "none"}; ${other}`;
  } else words = `Added ${r.added} sale${s(r.added)} from warframe.market; ${other}`;
  if (cut) words += ` The sale log is full: ${cap}, so the ${cut === 1 ? "oldest was" : `${cut} oldest were`} dropped.`;
  else if (r.added && kept.length >= max) words += ` The sale log is now full: ${cap}.`;
  return { sales: r.added || r.matched ? kept : null, words };
}
