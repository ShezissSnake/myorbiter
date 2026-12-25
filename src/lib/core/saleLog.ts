// The sale and trade logs as a settings file holds them, read back whole: an entry that isn't one
// (a damaged or hand-edited file) is left out, so Sales, Stats and their exports never meet half a
// sale. A good entry comes back as it was saved.
import type { Sale, TradeLogEntry } from "../backend";

/**
 * Said with Delete on Sales: a sale leaves the log only. What Sold changed on warframe.market (the
 * listing closed, or its quantity lowered, and the sale on the player's profile) stays there.
 */
export const SALE_DELETE_KEEPS = "warframe.market keeps what Sold changed there: the listing stays closed or lowered, and the sale stays on your profile";

const fine = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const rankOf = (r: unknown) => (r == null ? null : Number.isInteger(r) && (r as number) >= 0 ? (r as number) : undefined);

/** Logged sales: a time, an item, a whole quantity of at least 1 and a price. */
export function salesOf(raw: unknown): Sale[] {
  if (!Array.isArray(raw)) return [];
  const out: Sale[] = [];
  for (const x of raw) {
    if (!obj(x) || !fine(x.at) || typeof x.item !== "string" || !x.item || !Number.isInteger(x.quantity) || (x.quantity as number) < 1 || !fine(x.platinum) || x.platinum < 0) continue;
    const rank = rankOf(x.rank);
    if (rank === undefined) continue;
    const s: Sale = { ...(x as unknown as Sale), rank };
    if (s.median !== undefined && !fine(s.median)) delete s.median;
    if (s.medianRank !== undefined && !(Number.isInteger(s.medianRank) && s.medianRank >= 0)) delete s.medianRank;
    // Without its median it would speak for one an older version fills in later.
    if (s.medianSubtype !== undefined && (s.median === undefined || typeof s.medianSubtype !== "string" || !s.medianSubtype)) delete s.medianSubtype;
    if (s.stars !== undefined && typeof s.stars !== "boolean") delete s.stars;
    if (s.subtype !== undefined && (typeof s.subtype !== "string" || !s.subtype)) delete s.subtype;
    if (s.trade !== undefined && typeof s.trade !== "string") delete s.trade;
    if (s.wfm !== undefined && typeof s.wfm !== "string") delete s.wfm;
    // Fields newer records carry; an older record has neither and loads as it was.
    if (s.wfmParts !== undefined) {
      const ids = Array.isArray(s.wfmParts) ? s.wfmParts.filter((id): id is string => typeof id === "string") : [];
      if (ids.length) s.wfmParts = ids;
      else delete s.wfmParts;
    }
    const l = s.lowered as unknown;
    if (l !== undefined && !(obj(l) && typeof l.listing === "string" && Number.isInteger(l.count) && (l.count as number) >= 1 && fine(l.at))) delete s.lowered;
    const u = s.unmarked as unknown;
    if (u !== undefined && !(obj(u) && (u.listing === null || typeof u.listing === "string") && (u.subtype === undefined || typeof u.subtype === "string") && Number.isInteger(u.count) && (u.count as number) >= 1 && fine(u.at))) delete s.unmarked;
    else if (obj(u)) {
      // A marking that may have gone through: kept only whole, with the listing it was sent to. A
      // damaged one reads as unclear with nothing to measure by (`from` 0: "that sale" finds no
      // fall and sends nothing it can't account for, unclearWent), never as plainly not marked.
      const c = u.unclear;
      // The listing "that sale" was sent to, for a sale that knows none itself (sendingFor).
      const on = obj(c) && typeof c.listing === "string" && c.listing ? c.listing : null;
      const bad = c !== undefined && !(obj(c) && Number.isInteger(c.from) && (c.from as number) >= 0 && fine(c.at) && (c.listing === undefined || on));
      const next = { ...(u as NonNullable<Sale["unmarked"]>) };
      if (bad) next.unclear = { from: 0, at: next.at, ...(on ? { listing: on } : {}) };
      // With no listing named at all, it may be any: none is sent to (markTradeSale).
      if (next.unclear && typeof next.listing !== "string" && !on) next.unclear = { ...next.unclear, listing: "" };
      if (u.pending !== undefined && u.pending !== true) delete next.pending;
      if (next.pending && typeof next.listing !== "string") delete next.pending;
      s.unmarked = next;
    }
    out.push(s);
  }
  return out;
}

const tradeItems = (xs: unknown) =>
  Array.isArray(xs) && xs.every((i) => obj(i) && typeof i.name === "string" && Number.isInteger(i.count) && (i.count as number) >= 1 && rankOf(i.rank) !== undefined) ? (xs as TradeLogEntry["offered"]) : null;

/** Logged trades: a key, a time, a partner, the items each way and the platinum each way. */
export function tradesOf(raw: unknown): TradeLogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: TradeLogEntry[] = [];
  for (const x of raw) {
    if (!obj(x) || typeof x.key !== "string" || !fine(x.at) || typeof x.partner !== "string" || !fine(x.platIn) || !fine(x.platOut)) continue;
    const offered = tradeItems(x.offered);
    const received = tradeItems(x.received);
    if (!offered || !received) continue;
    out.push({ ...(x as unknown as TradeLogEntry), offered, received });
  }
  return out;
}
