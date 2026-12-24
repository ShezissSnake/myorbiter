// Home's Ready to list: the spares not listed yet. Copies already on warframe.market, shown or
// hidden, are taken out here. The listings' total on the same page counts the shown ones only.
// `readyToList` works out every figure the card shows; the page only draws them.

import { worthATrade, type DucatOptions } from "./advice";
import { BULK_KINDS, catOfItem, catOfTarget, KIND_LABEL, minimumForItem, resolve, type BulkKind, type SellTarget } from "./bulk";
import type { MarketIndex } from "./market";
import type { Model } from "./model";
import { sellableCopies, UNKNOWN_TRADES_PER_DAY } from "./spares";
import { minimumFor, type MinByCategory, type SpareCategory, type SparesRules } from "./sparesRules";
import type { WorthItem, WorthKind } from "./worthSelling";

/** One line of Ready to list: copies of an item and their platinum (no more than a month sells). */
export interface ReadyRow {
  name: string;
  /** Arcanes: maxed and unranked copies are separate lines; null where the rank doesn't matter. */
  rank?: number | null;
  quantity: number;
  /** Platinum each, when known. */
  each: number | null;
  plat: number;
}

/** A listing of yours: its item's name, its rank, how many it offers. */
export interface ListedCopies {
  name: string | undefined;
  rank: number | null;
  quantity: number;
}

const sameRank = (a: number | null | undefined, b: number | null) => a == null || b == null || a === b;

/**
 * `rows` less the copies `listed` already offers, each listing's copies taken once, from the first
 * line of its item and rank. A line's platinum keeps its share: no more than what was there, and
 * no more than its price each for the copies left. Lines with nothing left go.
 */
export function notListedYet<T extends ReadyRow>(rows: readonly T[], listed: readonly ListedCopies[]): T[] {
  const left = listed.map((l) => ({ ...l }));
  const out: T[] = [];
  for (const r of rows) {
    let quantity = r.quantity;
    for (const l of left) {
      if (!quantity) break;
      if (l.name !== r.name || !l.quantity || !sameRank(r.rank, l.rank)) continue;
      const take = Math.min(quantity, l.quantity);
      quantity -= take;
      l.quantity -= take;
    }
    if (quantity <= 0) continue;
    // `plat` is the price each for no more copies than a month sells: the copies left count up to that.
    const plat = r.each != null ? Math.min(r.plat, r.each * quantity) : (r.plat * quantity) / r.quantity;
    out.push(quantity === r.quantity ? r : { ...r, quantity, plat });
  }
  return out;
}

/**
 * The Sell spares rules Home asks `sellTargets` for: sets, imprints and everything else, not what's
 * held back for ducats or never sold. Prime parts, mods and arcanes come from Worth selling
 * instead, so their rows are off here, and prime sets are counted whole unless Sell spares sells
 * prime parts loose only.
 */
export function homeSellRules(spares: SparesRules): SparesRules {
  return { ...spares, prime: { ...spares.prime, on: spares.prime.on && spares.prime.sellAs !== "parts", sellAs: "sets" as const }, mods: { ...spares.mods, on: false }, arcanes: { ...spares.arcanes, on: false } };
}

/** Whether Sell spares lists Worth selling's kind: loose prime parts, mods, arcanes. */
export const listsWorthKind = (spares: SparesRules, k: WorthKind) => (k === "part" ? spares.prime.on && spares.prime.sellAs !== "sets" : k === "mod" ? spares.mods.on : spares.arcanes.on);

/** Worth selling's kinds by their row on Sell spares, whose minimums they're held to. */
const WORTH_CAT: Record<WorthKind, SpareCategory> = { part: "prime", mod: "mods", arcane: "arcanes" };

/** One line the card counts: what it is, how many to list, each, and the platinum no more than a month of sales comes to. */
export interface ReadyLine extends ReadyRow {
  kind: BulkKind;
  /** The minimum price each it's held to; `own`: its category has a minimum of its own. */
  min: number;
  own: boolean;
}

/** What Ready to list works from. */
export interface ReadyToListInput {
  model: Model;
  /** `worthSelling` for the collection: prime parts, mods and arcanes. */
  worth: readonly WorthItem[];
  /** `sellTargets` under `homeSellRules`: sets, imprints and everything else (held ones, and ones nothing new goes up of, are left out here). */
  targets: readonly SellTarget[];
  spares: SparesRules;
  /** The minimum prices (Sell spares): the global one and those by category. */
  minimums: { minPrice: number; minByCategory?: MinByCategory | null };
  advice: Pick<DucatOptions, "minPlat">;
  /** warframe.market's item list, once read: a target's category and minimum go by its item. */
  index: MarketIndex | null;
  /** The player's sell listings, shown or hidden. */
  listings: readonly ListedCopies[];
}

/** What the card draws. */
export interface ReadyToList {
  /** Every line worth a trade, over or under its minimum. */
  candidates: ReadyLine[];
  /** At least the minimum price each, as Sell spares lists them. */
  worthy: ReadyLine[];
  /** What the minimum leaves out, so the lines add up to the selling pages' Worth selling. */
  under: ReadyLine[];
  /** Its platinum, rounded. */
  underMin: number;
  /** "Mods 9,476p · Prime parts 893p": what the minimum leaves out of each kind. */
  underSplit: string;
  /** `worthy` less the copies already on a listing. */
  ready: ReadyLine[];
  /** Copies and platinum not listed yet, by kind; kinds with none are left out. */
  byKind: { kind: BulkKind; count: number; plat: number }[];
  /** Items (by name) worth listing that have no listing at all. */
  unlisted: number;
}

/**
 * Home's Ready to list. Prime parts, mods and arcanes: Worth selling's lines in the kinds Sell
 * spares lists (arcanes: extra maxed copies, and unranked ones only with Every spare copy). Sets and
 * the rest: what Sell spares would list, worth a trade at its price, no more than a month of sales
 * counted. Each line is held to its category's minimum, and copies on listings are taken out.
 */
export function readyToList({ model, worth, targets, spares, minimums, advice, index, listings }: ReadyToListInput): ReadyToList {
  const valueOf = (kind: BulkKind, name: string) => (kind === "arcane" ? (model.priceMax(name) ?? model.price(name)) : model.price(name));
  /** Trades a day, for the month's cap: relics, whose sales warframe.market never reports, about one. */
  const paceOf = (name: string) => (/ Relic$/.test(name) ? UNKNOWN_TRADES_PER_DAY : model.tradesPerDay(name));
  /** A target's minimum, by its item's own category as the plan judges it (its row's, before the market's list is read). */
  const minOfTarget = (t: SellTarget): { min: number; own: boolean } => {
    const it = index ? resolve(index, t) : null;
    const cat = it ? catOfItem(model, it) : catOfTarget(t);
    return { min: it ? minimumForItem(minimums, model, it) : minimumFor(minimums, cat), own: !!cat && minimums.minByCategory?.[cat] != null };
  };
  // Worth a trade: "Not worth a trade under Np" (Prime parts), judged on one trade of up to six copies.
  const candidates: ReadyLine[] = [
    ...worth
      .filter((x) => listsWorthKind(spares, x.kind) && !(x.kind === "arcane" && x.rank === 0 && spares.arcanes.which !== "any"))
      .map((x) => ({ kind: x.kind as BulkKind, min: minimumFor(minimums, WORTH_CAT[x.kind]), own: minimums.minByCategory?.[WORTH_CAT[x.kind]] != null, name: x.name, quantity: x.copies, each: x.each as number | null, plat: x.plat })),
    ...targets
      .filter((t) => !t.hold && !t.noNew)
      .map((t) => ({ ...t, each: t.each !== undefined ? t.each : valueOf(t.kind, t.name) }))
      .filter((t) => t.each != null && worthATrade(t.each, t.quantity, advice.minPlat))
      .map((t) => ({ kind: t.kind, ...minOfTarget(t), name: t.name, quantity: t.quantity, each: t.each, plat: (t.each ?? 0) * sellableCopies(t.quantity, paceOf(t.name)) })),
  ];
  const worthy = candidates.filter((t) => t.each != null && t.each >= t.min);
  const under = candidates.filter((t) => t.each != null && t.each < t.min);
  const underMin = Math.round(under.reduce((n, t) => n + t.plat, 0));
  const underSplit = BULK_KINDS.map((k) => [k, Math.round(under.filter((t) => t.kind === k).reduce((n, t) => n + t.plat, 0))] as const).filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${KIND_LABEL[k]}s ${v.toLocaleString("en")}p`).join(" · ");
  const ready = notListedYet(worthy, listings);
  const byKind = BULK_KINDS
    .map((k) => {
      const xs = ready.filter((t) => t.kind === k);
      return { kind: k, count: xs.reduce((n, t) => n + t.quantity, 0), plat: Math.round(xs.reduce((n, t) => n + t.plat, 0)) };
    })
    .filter((k) => k.count > 0);
  const listedNames = new Set(listings.map((l) => l.name));
  const unlisted = new Set(worthy.filter((t) => !listedNames.has(t.name)).map((t) => t.name)).size;
  return { candidates, worthy, under, underMin, underSplit, ready, byKind, unlisted };
}
