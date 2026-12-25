// An item's last 90 days on warframe.market, a day at a time: what it sold for and how many, and
// whether this week is dearer or cheaper than the month before.

/** One day, as src-tauri/src/market.rs `PricePoint` reads it. */
export interface PricePoint {
  at: string;
  median: number;
  volume: number;
  min: number;
  max: number;
  rank: number | null;
  subtype: string | null;
}

export interface Day {
  at: number;
  median: number;
  volume: number;
}

/**
 * The days for one rank and variant, oldest first. `rank` null: an unranked item (or any rank).
 * `subtype` null: the item's default variant (relics: intact).
 */
export function daysFor(points: PricePoint[], rank: number | null, subtype: string | null): Day[] {
  const subs = new Set(points.map((p) => p.subtype).filter(Boolean));
  const want = subtype ?? (subs.has("intact") ? "intact" : null);
  return points
    .filter((p) => (rank == null || p.rank == null || p.rank === rank) && (want == null || p.subtype == null || p.subtype === want))
    .map((p) => ({ at: Date.parse(p.at), median: p.median, volume: p.volume }))
    .filter((d) => Number.isFinite(d.at))
    .sort((a, b) => a.at - b.at);
}

/**
 * What a price chart draws: one kind of the item, never several under one line (a fish's sizes, a
 * part sold built and as a blueprint, a relic's refinements each sell at their own price), and which
 * one, for its title. `subtype` null: a relic's intact one, else `first`, the item's first kind, as
 * Orders takes it; with that unknown too, the first kind the history names. `kind` is null when the
 * history names no kinds.
 */
export function chartOf(points: PricePoint[], rank: number | null, subtype: string | null, first: string | null): { days: Day[]; kind: string | null } {
  const named = points.map((p) => p.subtype).filter((s) => s != null);
  if (!named.length) return { days: daysFor(points, rank, null), kind: null };
  const kind = subtype ?? (named.includes("intact") ? "intact" : (first ?? named[0]));
  return { days: daysFor(points.filter((p) => p.subtype === kind), rank, kind), kind };
}

export interface Trend {
  /** What a sale went for over the last 7 days (weighted by how many sold each day). */
  week: number | null;
  /** The 30 days before that. */
  month: number | null;
  /** week / month - 1. */
  change: number | null;
  /** Sales a day over the last 30 days. */
  perDay: number;
}

const DAY = 86_400_000;
function weighted(days: Day[]): number | null {
  const n = days.reduce((s, d) => s + d.volume, 0);
  return n ? days.reduce((s, d) => s + d.median * d.volume, 0) / n : null;
}

/** Counted back from `now`, today: a thing that last sold weeks ago has no week, and no sales a day lately. */
export function trend(days: Day[], now = Date.now()): Trend {
  const week = weighted(days.filter((d) => d.at > now - 7 * DAY));
  const month = weighted(days.filter((d) => d.at <= now - 7 * DAY && d.at > now - 37 * DAY));
  const last30 = days.filter((d) => d.at > now - 30 * DAY);
  return { week, month, change: week != null && month ? week / month - 1 : null, perDay: last30.reduce((s, d) => s + d.volume, 0) / 30 };
}

/**
 * What one sold for lately: the median of each day's sales over the last `days` days before `now`
 * (today, not the last day it sold), weighted by how many sold that day. Null when fewer than
 * `minSold` sold in that time: one sale is a guess, and nothing sold lately is no price.
 */
export function recentPrice(points: PricePoint[], rank: number | null, subtype: string | null, days = 30, minSold = 1, now = Date.now()): number | null {
  const d = daysFor(points, rank, subtype).filter((x) => x.at > now - days * DAY);
  if (d.reduce((n, x) => n + x.volume, 0) < minSold) return null;
  const w = weightedMedian(d);
  return w == null ? null : Math.round(w * 10) / 10;
}

/**
 * The middle sale, counting each day's median once per sale. Not the average: one 288p sale
 * among nine at 2–2.5p would make it 31p.
 */
function weightedMedian(days: Day[]): number | null {
  const sorted = days.filter((d) => d.volume > 0).sort((a, b) => a.median - b.median);
  const n = sorted.reduce((s, d) => s + d.volume, 0);
  let seen = 0;
  for (let i = 0; i < sorted.length; i++) {
    seen += sorted[i].volume;
    if (seen * 2 > n) return sorted[i].median;
    // Exactly half below: between this day and the next.
    if (seen * 2 === n) return (sorted[i].median + sorted[i + 1].median) / 2;
  }
  return null;
}

/** "Up 12% this week", "Steady", or null when there's too little to say. */
export function trendWords(t: Trend): string | null {
  if (t.change == null) return null;
  const pct = Math.round(t.change * 100);
  return Math.abs(pct) < 5 ? "Steady this week" : `${pct > 0 ? "Up" : "Down"} ${Math.abs(pct)}% this week`;
}

/**
 * The price chart's title, by the rank its line is drawn for: a ranked item's history is drawn for
 * one rank (unranked when none is asked for: PriceHistory). `kind`: the one it is drawn for
 * (chartOf), named after it.
 */
export function historyTitle(drawnRank: number | null, kind: string | null = null): string {
  const of = kind ? ` (${kind})` : "";
  if (drawnRank === 0) return `Unranked copies sold for, last 90 days${of}`;
  if (drawnRank != null) return `Rank ${drawnRank} sold for, last 90 days${of}`;
  return `Sold for, last 90 days${of}`;
}

/**
 * What the chart's place says when it has no sales to draw. `known`: the page already shows a price
 * or how often it sells (TennoScope's daily figures), so it isn't "nobody sold one". `kind`: the
 * one the chart is for (chartOf), when others of the item did sell.
 */
export function noHistoryLine(known: boolean, drawnRank: number | null, kind: string | null = null): string {
  if (kind) return `No price history for this kind (${kind}) in the last 90 days.`;
  if (!known) return "Nobody has sold one on warframe.market in 90 days.";
  if (drawnRank === 0) return "No price history for unranked copies in the last 90 days.";
  if (drawnRank != null) return "No price history for this rank.";
  return "No price history from warframe.market for the last 90 days.";
}
