// Home's Ready to list: the spares not listed yet. Copies already on warframe.market, shown or
// hidden, are taken out here. The listings' total on the same page counts the shown ones only.
// What the player's choices on Sell spares keep back is not ready to list.
// `readyToList` works out every figure the card shows; the page only draws them.

import { worthATrade, type DucatOptions } from "./advice";
import { BULK_KINDS, catOfItem, catOfTarget, cheapByMedian, KIND_LABEL, minimumForItem, resolve, type BulkKind, type SellTarget } from "./bulk";
import { referencePrice, type MarketIndex } from "./market";
import type { Model } from "./model";
import { sellableCopies, UNKNOWN_TRADES_PER_DAY } from "./spares";
import { minimumFor, type MinByCategory, type SpareCategory, type SparesRules } from "./sparesRules";
import { modRankPrice, modRows, modSpares } from "./views";
import type { WorthItem, WorthKind } from "./worthSelling";

/** One line of Ready to list: copies of an item and their platinum (no more than a month sells). */
export interface ReadyRow {
  name: string;
  /** Arcanes: maxed and unranked copies are separate lines; null where a listing at any rank comes off it. */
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

/** Whether Sell spares lists Worth selling's kind: loose prime parts, mods, arcanes. */
export const listsWorthKind = (spares: SparesRules, k: WorthKind) => (k === "part" ? spares.prime.on && spares.prime.sellAs !== "sets" : k === "mod" ? spares.mods.on : spares.arcanes.on);

/** Worth selling's kinds by their row on Sell spares, whose minimums they're held to. */
const WORTH_CAT: Record<WorthKind, SpareCategory> = { part: "prime", mod: "mods", arcane: "arcanes" };

/**
 * Worth selling's lines, each cut down to the copies Sell spares would list of it under the player's
 * own choices (`targets`): none of what is never sold or a rule keeps, and no more than what is left
 * beyond a number to keep. Never more than the line had, in copies or platinum, whatever Sell spares
 * would list beyond it. Mods left at other ranks than the line's are priced at those ranks. A line
 * with too few copies left to be worth a trade goes. The minimum price comes after (`readyToList`).
 */
function asSellSparesLists(worth: readonly WorthItem[], targets: readonly SellTarget[], model: Model, minPlat: number): WorthItem[] {
  // Prime parts and mods are one line whatever the rank; maxed and unranked arcanes are two.
  const key = (kind: BulkKind, name: string, rank: number | null) => `${kind}|${name}|${kind === "arcane" ? (rank ?? "") : ""}`;
  const listed = new Map<string, SellTarget[]>();
  for (const t of targets) {
    const k = key(t.kind, t.name, t.rank);
    const at = listed.get(k);
    if (at) at.push(t);
    else listed.set(k, [t]);
  }
  const used = new Map<string, number>();
  const out: WorthItem[] = [];
  for (const x of worth) {
    const k = key(x.kind, x.name, x.rank);
    const ts = listed.get(k) ?? [];
    const all = ts.reduce((n, t) => n + t.quantity, 0);
    const copies = Math.min(x.copies, all - (used.get(k) ?? 0));
    if (copies <= 0) continue;
    used.set(k, (used.get(k) ?? 0) + copies);
    if (copies === x.copies) {
      out.push(x);
      continue;
    }
    let each = x.each;
    if (x.kind === "mod") {
      const row = modRows(model).find((r) => r.unique === ts[0].unique);
      const prices = ts.map((t) => (row ? modRankPrice(row, t.rank ?? 0) : null));
      if (prices.every((p) => p != null)) each = Math.min(each, ts.reduce((n, t, i) => n + prices[i]! * t.quantity, 0) / all);
    }
    if (!worthATrade(each, copies, minPlat)) continue;
    const counted = Math.min(x.counted, copies);
    out.push({ ...x, copies, counted, each, plat: each * counted });
  }
  return out;
}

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
  /** `sellTargets` under the player's own choices, every kind (held ones, and ones nothing new goes up of, are left out here). */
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
  /** What the minimum leaves out. */
  under: ReadyLine[];
  /** Its platinum, rounded. */
  underMin: number;
  /** "Mods 9,476p · Prime parts 893p": what the minimum leaves out of each kind. */
  underSplit: string;
  /**
   * The platinum of Worth selling, in the kinds ticked, that Sell spares wouldn't list as it is set:
   * never sold, within a number to keep, a sort of mod or arcane left out, a prime part close to its
   * ducats, maxed arcanes still to fuse.
   * With it, and what the minimum leaves out, the lines add up to the selling pages' Worth selling.
   */
  kept: number;
  /** The same by kind, as `underSplit`. */
  keptSplit: string;
  /**
   * Whether Sell spares may still list copies of something in `kept`, counted another way than Worth
   * selling does: an arcane's unranked copies where that counts a maxed one to fuse, or too few copies
   * to be worth a trade. "Kept back" isn't the word for those.
   */
  keptListed: boolean;
  /**
   * Whether Sell spares, by its own targets, has copies that no listing offers and that its plan
   * doesn't rule out by the daily price alone (known, and under half the minimum), counted on the card
   * or not. Only without any may the card say that nothing is left to list.
   */
  more: boolean;
  /** `worthy` less the copies already on a listing. */
  ready: ReadyLine[];
  /** Copies and platinum not listed yet, by kind; kinds with none are left out. */
  byKind: { kind: BulkKind; count: number; plat: number }[];
  /** Items (by name) worth listing that have no listing at all. */
  unlisted: number;
}

/**
 * Home's Ready to list: what Sell spares would list under the player's own choices. Prime parts, mods
 * and arcanes: Worth selling's lines in the kinds ticked there, less what those choices keep back
 * (`asSellSparesLists`). Sets and the rest: its targets, worth a trade at their price, no more than a
 * month of sales counted. Each line is held to its category's minimum, a mod's copies rank by rank
 * (`byRank`), and copies on listings are taken out.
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
  // The targets hold what is never sold by warframe.market's item list, which is empty until it is
  // read (or can't be): by the names saved with the never-sell list too, then.
  const never = new Set(spares.neverSell.map((x) => x.name));
  const going = targets.filter((t) => !t.hold && !t.noNew && !never.has(t.name));
  const ticked = worth.filter((x) => listsWorthKind(spares, x.kind));
  const own = asSellSparesLists(ticked, going, model, advice.minPlat);
  const mods = new Map((going.some((t) => t.kind === "mod" && t.unique) ? modRows(model) : []).map((m) => [m.unique, m]));
  /** By name, the mod copies `byRank` has counted as reaching the minimum. */
  const reached = new Map<string, number>();
  /**
   * A mod's line, held to the minimum rank by rank, as Sell spares holds each copy to it at its own
   * rank's daily price. The copies at a rank priced under the minimum become a line of their own, at
   * that price, which the minimum leaves out. The rest are priced at their ranks, for no more copies
   * than a month sells and never more platinum than the whole line had; what is left of the line's
   * platinum goes with the copies left out, so the lines still add up to Worth selling. Only a line
   * whose average reaches the minimum is split: one under it stays whole and is left out, so the
   * card never counts what the average left out. A mod held under two game paths with one name has a
   * line for each: each counts its own path's copies, or the other's where Sell spares lists only
   * those, and together no more than it lists of the name at the ranks that reach the minimum. A line
   * stays whole where a rank has no price.
   */
  const byRank = (x: WorthItem, line: ReadyLine): ReadyLine[] => {
    const row = x.kind === "mod" && x.unique ? mods.get(x.unique) : undefined;
    if (!row || x.each < line.min) return [line];
    const ts = going.filter((t) => t.kind === "mod" && t.name === x.name);
    const listed = ts.map((t) => ({ price: modRankPrice(mods.get(t.unique ?? "") ?? row, t.rank ?? 0), count: t.quantity }));
    const spare = ts.some((t) => t.unique === row.unique) ? modSpares(row).map((r) => ({ price: modRankPrice(row, r.rank), count: r.count })) : listed;
    const prices = [...spare, ...listed].map((r) => r.price);
    if (!prices.every((p) => p != null)) return [line];
    const reach = (rs: typeof spare) => rs.reduce((n, r) => n + (r.price! >= line.min ? r.count : 0), 0);
    const quantity = Math.min(x.copies, reach(spare), Math.max(0, reach(listed) - (reached.get(x.name) ?? 0)));
    reached.set(x.name, (reached.get(x.name) ?? 0) + quantity);
    if (quantity === x.copies) return [line];
    // A name has two prices at most, maxed and not: here one reaches the minimum and the other doesn't.
    const under = { ...line, quantity: x.copies - quantity, each: Math.min(...prices) };
    if (!quantity) return [{ ...under, plat: x.plat }];
    // Never more in all than the whole line's copies came to, where the line was priced under its ranks.
    const each = Math.min(Math.max(...prices) * quantity, x.each * x.copies) / quantity;
    const plat = Math.min(x.plat, each * Math.min(x.counted, quantity));
    return [{ ...line, quantity, each, plat }, { ...under, plat: x.plat - plat }];
  };
  // An arcane's maxed line carries its rank, so a listing of other copies never comes off it. It comes
  // before the unranked line, which takes what is left at any rank: maxed copies listed beyond the
  // spare ones too, as the copies kept are then listed.
  // Worth a trade: "Not worth a trade under Np" (Prime parts), judged on one trade of up to six copies.
  const candidates: ReadyLine[] = [
    ...own
      .flatMap((x) => byRank(x, { kind: x.kind as BulkKind, min: minimumFor(minimums, WORTH_CAT[x.kind]), own: minimums.minByCategory?.[WORTH_CAT[x.kind]] != null, name: x.name, rank: x.kind === "arcane" && x.rank ? x.rank : null, quantity: x.copies, each: x.each as number | null, plat: x.plat })),
    ...going
      .filter((t) => !(t.kind in WORTH_CAT))
      .map((t) => ({ ...t, each: t.each !== undefined ? t.each : valueOf(t.kind, t.name) }))
      .filter((t) => t.each != null && worthATrade(t.each, t.quantity, advice.minPlat))
      .map((t) => ({ kind: t.kind, ...minOfTarget(t), name: t.name, quantity: t.quantity, each: t.each, plat: (t.each ?? 0) * sellableCopies(t.quantity, paceOf(t.name)) })),
  ];
  const worthy = candidates.filter((t) => t.each != null && t.each >= t.min);
  const under = candidates.filter((t) => t.each != null && t.each < t.min);
  const underMin = Math.round(under.reduce((n, t) => n + t.plat, 0));
  /** "Mods 9,476p · Prime parts 893p", dearest first. */
  const split = (of: (k: BulkKind) => number) => BULK_KINDS.map((k) => [k, Math.round(of(k))] as const).filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${KIND_LABEL[k]}s ${v.toLocaleString("en")}p`).join(" · ");
  const platOf = (xs: readonly { kind: BulkKind; plat: number }[], kind: BulkKind) => xs.reduce((n, t) => n + (t.kind === kind ? t.plat : 0), 0);
  const underSplit = split((k) => platOf(under, k));
  const keptSplit = split((k) => platOf(ticked, k) - platOf(own, k));
  const kept = Math.round(ticked.reduce((n, x) => n + x.plat, 0) - own.reduce((n, x) => n + x.plat, 0));
  // What Sell spares may still list: its targets, less those its plan rules out by the daily price
  // alone, known and under half the minimum (`cheapByMedian`). Any other goes by what sellers in game
  // ask, which can reach a minimum the daily price is under. A mod ranked part way has no daily price.
  const ruledOut = (t: SellTarget): boolean => {
    const { min } = minOfTarget(t);
    const it = index ? resolve(index, t) : null;
    if (it) return cheapByMedian(model, it, it.maxRank != null ? (t.rank ?? 0) : null, min, t.subtype ?? it.subtypes?.[0] ?? null) != null;
    // Before the market's list is read: the target's own price, or the daily one at its rank.
    const maxRank = (t.kind === "mod" && t.unique ? mods.get(t.unique)?.maxRank : null) ?? t.rank;
    const each = t.each !== undefined ? t.each : referencePrice(model, { name: t.name, maxRank, subtypes: null, tags: [] }, t.rank);
    return each != null && each < min / 2;
  };
  const mayList = going.filter((t) => !ruledOut(t));
  // A listing of a ranked item with no rank given is of an unranked copy, as the plan reads it.
  const ranked = new Set(going.filter((t) => t.rank != null).map((t) => t.name));
  const offered = listings.map((l) => (l.rank == null && l.name != null && ranked.has(l.name) ? { ...l, rank: 0 } : l));
  const more = notListedYet(mayList.map((t) => ({ name: t.name, rank: t.rank, quantity: t.quantity, each: null, plat: 0 })), offered).length > 0;
  const copiesOf = (xs: readonly { kind: BulkKind; name: string; quantity: number }[]) => {
    const n = new Map<string, number>();
    for (const x of xs) n.set(`${x.kind}|${x.name}`, (n.get(`${x.kind}|${x.name}`) ?? 0) + x.quantity);
    return n;
  };
  const [lists, counts] = [copiesOf(mayList), copiesOf(own.map((x) => ({ kind: x.kind, name: x.name, quantity: x.copies })))];
  const whole = new Set(own);
  const keptListed = ticked.some((x) => !whole.has(x) && (lists.get(`${x.kind}|${x.name}`) ?? 0) > (counts.get(`${x.kind}|${x.name}`) ?? 0));
  const ready = notListedYet(worthy, offered);
  const byKind = BULK_KINDS
    .map((k) => {
      const xs = ready.filter((t) => t.kind === k);
      return { kind: k, count: xs.reduce((n, t) => n + t.quantity, 0), plat: Math.round(xs.reduce((n, t) => n + t.plat, 0)) };
    })
    .filter((k) => k.count > 0);
  const listedNames = new Set(listings.map((l) => l.name));
  const unlisted = new Set(worthy.filter((t) => !listedNames.has(t.name)).map((t) => t.name)).size;
  return { candidates, worthy, under, underMin, underSplit, kept, keptSplit, keptListed, more, ready, byKind, unlisted };
}
