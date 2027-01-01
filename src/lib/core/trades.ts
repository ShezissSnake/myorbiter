// Trades read from EE.log, turned into sales: you gave items and got only platinum back. Each item
// is matched to your warframe.market listing for it, so MyOrbiter can mark that listing sold.
import { findItem, hasStars, listedVariant, type MarketIndex, type MarketItem, type MyOrder, type TradeReading } from "./market";
import { MAX_INVENTORY_AGE_MS } from "./listGuard";
import { baseId, eraOfName, gearSetParts, type Model } from "./model";
import { imprintSale, type ImprintNaming, type ImprintRaw } from "./imprints";
import type { RivenRaw } from "./rivens";
import type { RecipeData } from "./buildPlan";
import type { Trade, TradeItem } from "./types";
import type { Sale, TradeLogEntry } from "../backend";
import { RETRY_PAST } from "./repRetry";
import { recentTrade, type SaleOutcome, type SoldLine } from "./saleNotice";
import { handLoggedSale, SAME_SALE_MS } from "./upkeep";
import { guessedSale, isPetImprint, mayBeNamed, oneSaleKey, saleName, sameSaleItem, type TradedLine } from "./sameSale";
import { isRivenKind, isVeiledRiven, tradedName } from "./tradedName";
import { tradeLineSale } from "./soldMarks";
import { soldFailure } from "./soldOut";
import { ofWholeSet, setAndPart, WHOLE_SET_PARTS } from "./usedCopy";

/** What makes a trade unique: the game session's start and the trade's time in it. */
export const tradeKey = (sessionStart: number | null | undefined, t: Trade) => `${sessionStart ?? "?"}|${t.uptime}`;

export interface TradeSale {
  /** The name as the game logged it. */
  name: string;
  rank: number | null;
  count: number;
  /** A relic's refinement, when the trade names it ("[Radiant]"); null otherwise (the log names no other variant). */
  subtype: string | null;
  /** The refinement a relic's sale is logged with: the one the trade names, else that of the listing it sold from; absent when neither tells. */
  variant?: string;
  /** Platinum for each copy, from what you received, in whole platinum (rounded down; see `extra`). */
  platinumEach: number;
  /**
   * How many of the copies went for one platinum more than `platinumEach`, so the line's copies add
   * up to its share of what was received, and the trade's lines to all of it (shareOut). None: all
   * at `platinumEach`.
   */
  extra?: number;
  /** Your listing it sold from, if you had one. */
  order: MyOrder | null;
  /** A riven (the game's `RIVEN RANK` tag): never a listing's; its auction is decided apart (core/rivenSold.ts). */
  riven?: boolean;
  /**
   * A riven named by its kind alone, with a veiled one of that kind listed, that isn't surely the
   * copy listed. No listing is closed, and the player is told. "ranked": the log gives it a rank,
   * which no veiled one's listing has, so Sold on the listing wouldn't take it for this sale.
   * "sculpture": an Ayatan sculpture you list, with no listing that is surely the one sold: the log
   * doesn't say whether stars were in it.
   */
  unsure?: "variant" | "ranked" | "sculpture";
  /**
   * You list it, but no listing was closed, and why, for the notification. "price": the trade paid
   * far from what the listings ask. "which": none was surely the copy sold. "other copy": every
   * listing of it is of another rank or refinement than the log gives. With "unasked", Sold on
   * the listing wouldn't ask whether it is this sale (soldAfterUnmarked) and would log it again.
   * "set": it may be part of a set listed whose parts aren't known (unknownSets); Sold on the set
   * wouldn't ask. "beside": something else in the trade kept every listing up (salesFromTrade).
   * "in set": not listed by itself, but in a set of gear traded whole, which the log may name by this
   * part alone (setAndPart); Sold on the set asks whether it is this sale.
   * Absent, with no order and no `unsure`: it wasn't listed.
   */
  held?: "price" | "price unasked" | "which" | "which unasked" | "other copy" | "set" | "in set" | "beside" | "beside unasked";
  /** Every listing in the trade was left up because of a set in it: the names of those this line may have sold from. */
  up?: string[];
  /**
   * The sets you list, still up, that this part may have sold as with the others: one they would have
   * made, had sales of its parts by hand not told otherwise (foldSets), or one whose parts the
   * inventory read doesn't tell (unknownSets), unless the recipes tell the trade doesn't hold it whole.
   */
  sets?: string[];
  /** It may be part of a set logged by hand just before, whose parts aren't known (unknownSets): logged beside it, so maybe twice. */
  twice?: true;
}

/** How the names of a set's parts begin: "Nekros Prime ", and "Kavasa Prime " for "Kavasa Prime Kubrow Collar Set" ("Kavasa Prime Buckle"). */
const setStem = (name: string) => / Prime\b/.exec(name) ? name.replace(/( Prime)\b.*$/, "$1 ") : name.replace(/ Set$/, " ");

/**
 * The market's sets this trade may hold a part of, going by the names, whose parts MyOrbiter
 * doesn't know: no inventory read yet, or an item list without the set or its parts (a new
 * update's). foldSets can't tell such a set from its parts.
 */
function unknownSets(offered: TradeItem[], m: Model | null, index: MarketIndex): MarketItem[] {
  const near = [...index.byId.values()].filter((it) => it.tags?.includes("set") && offered.some((x) => x.rank == null && x.name.startsWith(setStem(it.name))));
  if (!near.length || !m) return near;
  const { setParts } = tradeReading(m, index);
  return near.filter((it) => !setParts(it.name)?.length);
}

/**
 * A set's parts by the names a trade shows, and how many of each it takes, with no inventory read:
 * what the Foundry recipe of the item it builds takes, by warframe.market's list. The recipe names a
 * warframe's part by its built path and the list by its blueprint's, and leaves the item's own
 * blueprint out, which comes from the list (none there: not traded, as a Necramech's, but every
 * prime set has one). Null when either lacks the set, or when they don't agree on its parts.
 */
export function recipeSetParts(set: MarketItem, recipes: RecipeData | null, index: MarketIndex): { name: string; required: number }[] | null {
  const recipe = set.gameRef ? recipes?.recipes[set.gameRef] : undefined;
  if (!recipe) return null;
  const stem = setStem(set.name);
  const parts = new Map<string, number>();
  const own = index.byName.get(set.name.replace(/ Set$/, " Blueprint").toLowerCase());
  if (own) parts.set(own.name, 1);
  else if (set.tags?.includes("prime")) return null;
  for (const [path, n] of recipe.i) {
    const it = index.byGameRef.get(path) ?? index.byGameRef.get(path.replace(/Component$/, "Blueprint"));
    // A resource, or another whole weapon (Akvasto Prime takes two Vasto Prime): not in the set.
    if (!it && !path.includes("/Recipes/")) continue;
    if (it?.tags?.includes("set") || (it && it === own)) continue;
    if (!it?.name.startsWith(stem)) return null;
    parts.set(it.name, (parts.get(it.name) ?? 0) + n);
  }
  for (const it of index.byId.values()) if (it.name.startsWith(stem) && !it.tags?.includes("set") && !parts.has(it.name)) return null;
  return parts.size ? [...parts].map(([name, required]) => ({ name, required })) : null;
}

/** The market's imprints and the inventory's imprint rows, for `imprintSaleName`. */
export function imprintNaming(index: MarketIndex, rows: ImprintRaw[] | null): ImprintNaming {
  const imprints = [...index.byId.values()].filter((it) => it.tags?.includes("imprint"));
  const byBreed = new Map(imprints.filter((it) => it.gameRef).map((it) => [it.gameRef!, it.name]));
  return { rows, itemFor: (breed) => byBreed.get(breed) ?? null, names: imprints.map((it) => it.name) };
}

/**
 * The sales in a trade, or null when it wasn't one (you paid platinum, swapped items, or got
 * nothing). Platinum is shared out by your listing prices when every item was listed, else evenly.
 * `m` and `rivens` (the unveiled ones): the last inventory read, which a veiled riven's listing is
 * closed by (surelyUnrevealed); without it none is. `soldByHand`: how many copies of that name sold
 * in the log may be this trade's (soldByHandCopies). `recipes`: the Foundry recipes, which tell the
 * parts of a set sold by hand when the inventory read doesn't (recipeSetParts). They only keep that
 * sale from being logged twice: no listing is closed on their word.
 */
export function salesFromTrade(t: Trade, orders: MyOrder[], index: MarketIndex, m: Model | null = null, imprints: ImprintRaw[] | null = null, rivens: RivenRaw[] | null = null, soldByHand: (name: string) => number = () => 0, recipes: RecipeData | null = null): TradeSale[] | null {
  if (t.platinum_received <= 0 || t.received.length > 0 || !t.offered.length || t.platinum_offered > 0) return null;
  const listed = (name: string) => {
    const it = findItem(index, name, null);
    return !!it && orders.some((o) => o.itemId === it.id && o.type === "sell");
  };
  const plain = foldSets(t.offered, m, listed, index);
  const unknown = unknownSets(t.offered, m, index);
  const byRecipe = new Map(unknown.flatMap((it) => {
    const parts = recipeSetParts(it, recipes, index);
    return parts ? [[it.name, parts] as const] : [];
  }));
  const handSets = unknown.filter((it) => soldByHand(it.name) > 0);
  const folded = foldSets(t.offered, m, listed, index, soldByHand, handSets.flatMap((it) => (byRecipe.has(it.name) ? [{ name: it.name, parts: byRecipe.get(it.name)! }] : [])));
  // One rule for the whole trade: when anything in it may be part of a set whose parts aren't known,
  // sold by hand just before or listed, no listing is closed, whatever else was traded; every item
  // is logged and the player told which listings are still up. The same when only a sale by hand
  // makes its parts a set, or keeps them from being one (foldSets). Any other trade is read as if no set had been sold by hand,
  // so a sale by hand or an unknown set never closes a listing that would have stayed up without it.
  const listedSets = unknown.filter((it) => listed(it.name));
  const setsOf = (x: { name: string; rank: number | null }, sets: MarketItem[]) => (x.rank == null ? sets.filter((set) => x.name !== set.name && x.name.startsWith(setStem(set.name))) : []);
  // Not of a set sold by hand whose parts the recipes tell: the trade was read by them.
  const told = (it: MarketItem) => handSets.includes(it) && byRecipe.has(it.name);
  const partOf = (x: { name: string; rank: number | null }): "hand" | "listed" | null => (setsOf(x, handSets.filter((it) => !told(it))).length ? "hand" : setsOf(x, listedSets.filter((it) => !told(it))).length ? "listed" : null);
  const foldedByHand = folded.some((x) => !plain.some((y) => y.name === x.name && y.count === x.count));
  // The listed sets the trade would hold (more of) without the sales of their parts by hand.
  const splitSets = m
    ? plain.filter((x) => !t.offered.some((o) => o.name === x.name) && listed(x.name) && x.count > (folded.find((y) => y.name === x.name)?.count ?? 0)).map((x) => ({ name: x.name, parts: tradeReading(m, index).setParts(x.name) ?? [] }))
    : [];
  const leaveAll = foldedByHand || folded.some(partOf) || handSets.length > 0;
  const holds = (parts: { name: string; required: number }[]) => parts.every((p) => t.offered.reduce((n, x) => n + (x.rank == null && x.name === p.name ? x.count : 0), 0) >= p.required);
  const sales: TradeSale[] = folded.map((x) => {
    const split = splitRefinement(x.name);
    // An imprint is logged by its pet's name ("Imprint of Biscuit"): by its breed, it's a market item.
    // Its listing is closed only when the inventory said the breed, not a breed read from the name.
    const imprint = isPetImprint(split.name) ? imprintSale(split.name, imprintNaming(index, imprints)) : null;
    const name = imprint?.item ?? split.name;
    const { subtype } = split;
    // A riven is no market item: never matched to a listing, whatever its name.
    const it = x.riven ? null : findItem(index, tradedName(name, x.rank), null);
    // What one copy went for is known only when the trade was this item alone: it picks between
    // several listings of it at different prices (listingFor).
    const paidEach = folded.length === 1 ? t.platinum_received / x.count : null;
    // Every copy of that kind in the trade counts, on whichever line.
    const sure = !it || !isVeiledRiven(it.name) || surelyUnrevealed(it.name, folded.reduce((n, y) => n + (!y.riven && tradedName(y.name, y.rank) === tradedName(x.name, x.rank) ? y.count : 0), 0), t.at, m, rivens);
    const ofSet = partOf(x);
    const sets = [
      ...setsOf(x, listedSets).filter((set) => !byRecipe.has(set.name) || holds(byRecipe.get(set.name)!)).map((set) => set.name),
      ...(x.rank == null ? splitSets.filter((set) => set.parts.some((p) => p.name === x.name)).slice(0, 1).map((set) => set.name) : []),
    ];
    const order = it && sure && (!imprint || imprint.by === "inventory") ? listingFor(it, x.rank, subtype, orders, paidEach) : null;
    // The log can write "RANK 0" on a veiled riven; warframe.market gives it no ranks: logged with none.
    const rank = it && isVeiledRiven(it.name) ? null : x.rank;
    return { name: it?.name ?? x.name, rank, count: x.count, subtype, platinumEach: 0, order, ...(x.riven ? { riven: true } : {}), ...(sets.length ? { sets } : {}), ...(ofSet === "hand" ? { twice: true as const } : ofSet ? { held: "set" as const } : {}) };
  });
  const weights = sales.every((s) => s.order) ? sales.map((s) => s.order!.platinum * s.count) : sales.map((s) => s.count);
  shareOut(t.platinum_received, weights).forEach((share, i) => {
    const s = sales[i];
    s.platinumEach = Math.floor(share / s.count);
    const extra = share - s.platinumEach * s.count;
    if (extra > 0) s.extra = extra;
  });
  // After the platinum was shared out by what they ask.
  if (leaveAll) for (const s of sales) s.order = null;
  // What your listings of an Ayatan sculpture ask; empty for anything else.
  const sculptureAsks = (s: TradeSale) => {
    const it = s.riven ? null : findItem(index, s.name, null);
    return it?.tags?.includes("ayatan_sculpture") ? orders.filter((o) => o.itemId === it.id && o.type === "sell").map((o) => o.platinum) : [];
  };
  // Paid far from the listings' prices (under half, over double): likely another copy than the
  // one listed (an unranked mod for your maxed listing), so the listings are left alone. Only
  // when every item was listed: otherwise the platinum was shared out evenly, not by price. A
  // listed sculpture that can't be told apart counts at its dearest listing for a price too low,
  // and at its cheapest for one too high.
  const asks = sales.map((s) => (s.order ? [s.order.platinum] : sculptureAsks(s)));
  const paid = t.platinum_received;
  let priceHeld = false;
  if (asks.every((a) => a.length)) {
    const asked = (pick: (...n: number[]) => number) => sales.reduce((n, s, i) => n + pick(...asks[i]) * s.count, 0);
    if (paid * 2 < asked(Math.max) || paid > asked(Math.min) * 2) {
      priceHeld = true;
      for (const s of sales) s.order = null;
    }
  }
  // An empty sculpture's listing closes only when everything in the trade was matched to a listing
  // and exactly what they ask was paid: at any other price it may have been one with stars that
  // isn't listed. (One sold for exactly the empty one's price can't be told from it.)
  const exact = sales.every((s) => s.order) && paid === sales.reduce((n, s) => n + s.order!.platinum * s.count, 0);
  if (!exact) for (const s of sales) if (sculptureAsks(s).length) s.order = null;
  // Once the listings are settled: a relic's refinement as the trade or its listing tells it.
  for (const s of sales) {
    const it = s.subtype || !s.order ? null : findItem(index, s.name, null);
    const variant = s.subtype ?? (it?.tags?.includes("relic") ? listedVariant(it, s.order!) : undefined);
    if (variant) s.variant = variant;
  }
  for (const s of sales) {
    if (leaveAll && !s.riven) {
      const parts = m && s.name.endsWith(" Set") ? (tradeReading(m, index).setParts(s.name) ?? []).map((p) => p.name) : [];
      const up = [...[tradedName(s.name, s.rank), ...parts].filter(listed), ...setsOf(s, listedSets).map((set) => set.name), ...(s.sets ?? [])];
      if (up.length) s.up = up;
    }
    if (s.riven || s.order || s.held) continue;
    if (isVeiledRiven(s.name)) {
      if (listed(s.name)) s.unsure = "variant";
    } else if (sculptureAsks(s).length) {
      s.unsure = "sculpture";
    } else if (isRivenKind(s.name) && s.rank && listed(tradedName(s.name))) s.unsure = "ranked";
    if (s.unsure) continue;
    const held = heldBack(s, orders, index, m, unknown, leaveAll ? "beside" : priceHeld ? "price" : "which") ?? (s.sets ? "which unasked" : null) ?? (orders.some((o) => o.type === "sell" && setAndPart(s.name, index.byId.get(o.itemId)?.name ?? "") && index.byId.get(o.itemId)?.tags?.includes("set")) ? "in set" : null);
    if (held) s.held = held;
  }
  return sales;
}

/** Why a sale with no listing to close has one up all the same (TradeSale's `held`); null: it wasn't listed. */
function heldBack(s: TradeSale, orders: MyOrder[], index: MarketIndex, m: Model | null, unknown: MarketItem[], why: "price" | "which" | "beside"): NonNullable<TradeSale["held"]> | null {
  const up = orders.filter((o) => o.type === "sell");
  const itemOf = (o: MyOrder) => index.byId.get(o.itemId) ?? null;
  const mine = up.filter((o) => saleName(itemOf(o)?.name ?? "") === saleName(s.name));
  if (!mine.length) {
    // An imprint whose breed nothing tells, with imprints listed; or a part of a set listed
    // whose parts aren't known (unknownSets).
    const imprint = isPetImprint(s.name) && up.some((o) => itemOf(o)?.tags?.includes("imprint"));
    const part = up.some((o) => unknown.some((set) => set.id === o.itemId && s.name.startsWith(setStem(set.name))));
    // A set told by another one sold by hand (foldSets), with parts of it listed: the parts traded
    // may have been those.
    const parts = m && / Set$/.test(s.name) ? (tradeReading(m, index).setParts(s.name) ?? []) : [];
    const loose = up.some((o) => parts.some((p) => p.name === itemOf(o)?.name));
    return imprint || part || loose ? "which unasked" : null;
  }
  const variantOf = (o: MyOrder) => o.subtype ?? (itemOf(o)?.tags?.includes("relic") ? "intact" : null);
  const fits = mine.filter((o) => !s.subtype || variantOf(o) === s.subtype);
  // Sold on a listing asks for a sale of its rank (none logged is rank 0) and refinement.
  const soldAsks = (o: MyOrder) => sameSaleItem({ item: s.name, rank: s.rank }, { name: itemOf(o)!.name, rank: o.rank });
  // A rank the log doesn't give may be any listing's, except an arcane's (no pips is rank 0).
  const ranked = s.rank != null || fits.every((o) => itemOf(o)!.tags?.includes("arcane_enhancement"));
  // The listings it may have been: said to ask only when Sold does on every one of them.
  const could = ranked ? fits.filter(soldAsks) : fits;
  const asks = could.length > 0 && could.every(soldAsks);
  if (why !== "price" && !could.length) return "other copy";
  return asks ? why : `${why} unasked`;
}

/**
 * Whether `count` copies of a veiled riven traded at `at` (unix seconds) were surely unrevealed ones.
 * The log doesn't say, but the last inventory read can: read before the trade, it holds that many
 * unrevealed ones of the kind and no revealed one. Unrevealed ones are held under
 * `/Randomized/Raw…`; revealed and unveiled ones share the kind's other `/Randomized/` path, so the
 * copies there beyond the unveiled ones (`rivens`) are revealed. A read from after the trade no
 * longer holds the copy sold, so it can't tell, and one more than three hours older than the trade
 * proves nothing (MAX_INVENTORY_AGE_MS). One revealed or got between the read and the trade isn't
 * seen.
 */
export function surelyUnrevealed(marketName: string, count: number, at: number | null, m: Model | null, rivens: RivenRaw[] | null): boolean {
  if (!m?.observedAt || !at || +m.observedAt >= at * 1000 || at * 1000 - +m.observedAt > MAX_INVENTORY_AGE_MS) return false;
  const rows = (m.inventoryByName.get(marketName.replace(/ \(Veiled\)$/i, "")) ?? []).filter((r) => r.item_id.includes("/Randomized/"));
  const isRaw = (r: { item_id: string }) => r.item_id.includes("/Randomized/Raw");
  const copies = (list: typeof rows) => list.reduce((n, r) => n + r.quantity, 0);
  if (copies(rows.filter(isRaw)) < count) return false;
  const rest = rows.filter((r) => !isRaw(r));
  if (!copies(rest)) return true;
  const paths = new Set(rest.map((r) => baseId(r.item_id)));
  return !!rivens && copies(rest) <= rivens.filter((r) => paths.has(r.type)).length;
}

/**
 * `total` whole platinum shared out by `weights`, in whole platinum that add up to it exactly: each
 * share rounded down, and the platinum left over given one at a time to the largest remainders
 * (the first of equal ones). All weights 0: shared evenly.
 */
export function shareOut(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const w = weights.some((x) => x > 0) ? weights : weights.map(() => 1);
  const sum = w.reduce((a, b) => a + b, 0);
  const exact = w.map((x) => (total * x) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

/**
 * A line's logged copies as sales: `sale`'s copies at its price, `extra` of them (at most) at one
 * platinum more (TradeSale's `extra`), so they add up to the line's share. One sale when they all
 * go at one price, else two: the first keeps what the marking records (`lowered`, `unmarked`).
 */
export function linePriced(sale: Sale, extra = 0): Sale[] {
  const hi = Math.max(0, Math.min(extra, sale.quantity));
  if (!hi) return [sale];
  if (hi === sale.quantity) return [{ ...sale, platinum: sale.platinum + 1 }];
  const more: Sale = { at: sale.at, item: sale.item, rank: sale.rank, quantity: hi, platinum: sale.platinum + 1, ...(sale.subtype ? { subtype: sale.subtype } : {}), ...(sale.trade ? { trade: sale.trade } : {}) };
  return [{ ...sale, quantity: sale.quantity - hi }, more];
}

/** One sale as Sales' Best sale names it: `platinum` for all its copies; `each` for one, null when they didn't all go for the same. */
export interface WholeSale {
  at: number;
  item: string;
  quantity: number;
  platinum: number;
  each: number | null;
}

/**
 * The sale that brought the most platinum (the first of equal ones, in the log's order), or null
 * with nothing logged. One trade's records of the same item, rank and refinement are one sale, added
 * up first: a line is saved in two when its copies don't share a whole price (linePriced), as is a
 * set's sale taken from its parts (soldMarks.ts › takeAs), and copies logged by hand around the
 * trade keep a record of their own (placeTradeLine). No rank and rank 0 are the same copy there
 * (sameSaleItem); two refinements are two sales (loggedForTrade). A sale no trade logged is one by
 * itself. Reading only: the log stays as it is saved.
 */
export function bestSale(sales: readonly Sale[]): WholeSale | null {
  const whole: WholeSale[] = [];
  const byLine = new Map<string, WholeSale>();
  for (const s of sales) {
    const key = oneSaleKey(s);
    const had = key == null ? undefined : byLine.get(key);
    if (had) {
      had.quantity += s.quantity;
      had.platinum += s.quantity * s.platinum;
      if (had.each !== s.platinum) had.each = null;
      continue;
    }
    const one: WholeSale = { at: s.at, item: s.item, quantity: s.quantity, platinum: s.quantity * s.platinum, each: s.platinum };
    whole.push(one);
    if (key != null) byLine.set(key, one);
  }
  return whole.reduce<WholeSale | null>((b, x) => (!b || x.platinum > b.platinum ? x : b), null);
}

const REFINEMENT = /\s*[[(]?\b(Intact|Exceptional|Flawless|Radiant)\b[\])]?/i;

/** A relic's refinement, when the trade names it ("Axi A1 Relic [Radiant]"), and the name without it. */
export function splitRefinement(name: string): { name: string; subtype: string | null } {
  const hit = REFINEMENT.exec(name);
  if (!hit) return { name, subtype: null };
  const rest = name.replace(REFINEMENT, "").trim();
  // Only a relic's: "Radiant Zodian" is a gem, not a radiant Zodian.
  if (!/\bRelic\b/i.test(rest) && !eraOfName(rest)) return { name, subtype: null };
  return { name: rest, subtype: hit[1].toLowerCase() };
}

/**
 * Your listing a traded item sold from. Only a sure match: closing the wrong listing (a maxed
 * arcane for an unranked one, a radiant relic for an intact one) costs more than missing one.
 *
 * Several listings of the same item, rank and variant (warframe.market allows three at different
 * prices): the one whose price is exactly what a copy went for (`paidEach`, known only when the
 * trade was this item alone). Paid a price none of them asks, or not known: none, and the
 * listings stay as they are. Several at one price are the same offer: the first is closed.
 *
 * An Ayatan sculpture with stars in is listed under the empty one's item, and the log doesn't say
 * which was traded: with a listing with stars, none is closed, whatever was paid. With only empty
 * ones listed, salesFromTrade also asks for the exact price.
 */
export function listingFor(it: MarketItem, rank: number | null, subtype: string | null, orders: MyOrder[], paidEach: number | null = null): MyOrder | null {
  let mine = orders.filter((o) => o.itemId === it.id && o.type === "sell");
  if (mine.some(hasStars)) return null;
  if (it.maxRank != null) {
    // The log shows an arcane's rank as pips: an unranked one has none, so no rank means rank 0.
    const r = rank ?? (it.tags?.includes("arcane_enhancement") ? 0 : null);
    // Another ranked item with no rank logged: only when there's one listing it could be.
    mine = r == null ? (mine.length === 1 ? mine : []) : mine.filter((o) => (o.rank ?? 0) === r);
  }
  if (it.tags?.includes("relic")) {
    const of = (o: MyOrder) => o.subtype ?? "intact";
    // Refinement not logged (`Axi A12 Relic`): only when you list just one refinement of it, and
    // that one intact; a refined listing may not be the copy traded, so it is left alone.
    mine = subtype ? mine.filter((o) => of(o) === subtype) : new Set(mine.map(of)).size === 1 && mine.every((o) => of(o) === "intact") ? mine : [];
  } else if (it.subtypes?.length) {
    // Other variants (regular or atragraph, a fish's size): the log doesn't say which was traded,
    // so only the first variant, the one a plain name stands for.
    const def = it.subtypes[0];
    const first = mine.filter((o) => (o.subtype ?? def) === def);
    // A veiled riven's (its challenge unrevealed or revealed) are both sold: with a listing of the
    // second one too, none is closed (surelyUnrevealed has the inventory's word on what was sold).
    mine = isVeiledRiven(it.name) && first.length < mine.length ? [] : first;
  }
  if (new Set(mine.map((o) => o.platinum)).size > 1) mine = paidEach == null ? [] : mine.filter((o) => o.platinum === paidEach);
  return mine[0] ?? null;
}

/** Whether a trade was made, or may have been, before MyOrbiter last signed in to warframe.market (or it isn't signed in). */
export const madeSignedOut = (t: Trade, session: number | null, out: SignedOut) => out.had.has(tradeKey(session, t)) || (!!t.at && out.at != null && !(session != null && out.setBack?.has(session)) && t.at * 1000 < out.at);

/** What of the reads not signed in decides a trade (SignedOutReads). */
type SignedOut = Pick<SignedOutReads, "at" | "had"> & Partial<Pick<SignedOutReads, "setBack">>;

/** This run's first read of a game session's log, with trades in it or not: when (unix ms; null when not known), and the keys of the trades it had. */
export interface FirstRead {
  at: number | null;
  had: ReadonlySet<string>;
}

/** How long after a sign-in a trade with no time may still be one from before it: the game's log usually comes within half a minute. */
export const LATE_LOG_MS = 60_000;

/**
 * The trades this run read while it wasn't signed in to warframe.market (signed out, or its answer
 * not there yet), and when that last was. The player may have marked such a trade's listing sold on
 * the website meanwhile, so it is left (tradesToMark's `before`). A trade with no time counts too
 * when it is first read within LATE_LOG_MS of the sign-in: the game writes its log in bursts, so it
 * may have been made before.
 */
export class SignedOutReads {
  /** The last read not signed in, or the first one signed in again: a trade from before it is left (unix ms). */
  at: number | null = null;
  readonly had = new Set<string>();
  /**
   * Sessions begun once the computer's clock was set back past `at`, signed in since: first read
   * while signed in, at a time before `at`, and not starting in the future (as one the old clock
   * began would). Their trades' times are the new clock's, so none is from before the sign-in for
   * being earlier than `at`. This run's first read of the session (tradesToMark's `first`) still
   * leaves what was in the log by then.
   */
  readonly setBack = new Set<number>();
  /** Every session read so far. */
  private sessions = new Set<number>();
  private out = true;
  /** Trades with no time already read since the sign-in: when a trade was first read is what counts. */
  private since = new Set<string>();
  /** At every read and every change of the sign-in: `trades`, those in the log then. */
  read(linked: boolean, trades: Trade[], session: number | null, now: number) {
    const late = linked && !this.out;
    if (!late) {
      this.out = !linked;
      this.at = now;
      this.since.clear();
      this.setBack.clear();
    }
    if (session != null && !this.sessions.has(session)) {
      this.sessions.add(session);
      if (late && now < this.at! && session * 1000 <= now) this.setBack.add(session);
    }
    for (const t of trades) {
      const key = tradeKey(session, t);
      if (!late) this.had.add(key);
      else if (!t.at && !this.since.has(key)) {
        this.since.add(key);
        if (now - this.at! < LATE_LOG_MS) this.had.add(key);
      }
    }
  }
}

/**
 * Which trades of a read of the game log to act on (mark sold, log the sale): `fresh`, the keys of
 * the ones not seen before, to remember whether or not they're acted on; `recent`, those of them
 * from the last half hour (recentTrade) made since this run first read the log; `before`, those
 * of the last half hour made before that (`first`), to log without marking; `untimed`, those with
 * no time to log without marking (see below). A trade already seen (the same game session and time,
 * read again after a restart) is never acted on twice.
 *
 * `before` is the rule a riven's auction has (rivenRecent): the player may have marked the listing
 * sold on the website, or put it up again, while MyOrbiter was closed, so closing it could take a
 * second copy off. A trade with a time from before the first read is one too: the game writes its
 * log in bursts, so it can turn up a little after. So is one made or read while MyOrbiter wasn't
 * signed in (`signedOut`), with a time or without.
 */
export function tradesToMark(trades: Trade[], session: number | null, seen: Iterable<string>, now: number, firstRead: boolean, readEmpty = false, first: FirstRead = { at: 0, had: new Set() }, signedOut: SignedOut = { at: null, had: new Set() }): { fresh: string[]; recent: Trade[]; before: Trade[]; untimed: Trade[] } {
  const had = new Set(seen);
  const fresh = trades.filter((t) => !had.has(tradeKey(session, t)));
  const whileOut = (t: Trade) => madeSignedOut(t, session, signedOut);
  const wasBefore = (t: Trade) => whileOut(t) || (!!t.at && (first.at == null || t.at * 1000 < first.at || first.had.has(tradeKey(session, t))));
  const inTime = fresh.filter((t) => recentTrade(t, now, firstRead));
  const recent = inTime.filter((t) => !wasBefore(t));
  const before = inTime.filter(wasBefore);
  // `readEmpty`: this run read the session's log before with no trade in it, so a trade with no
  // time on this first read with trades was made since, while MyOrbiter ran. Its sale is logged
  // (markTrades' `leave`), but nothing is marked sold by itself: the first read may still be late.
  // One read while not signed in that wasn't there at this run's first read was made since too.
  const since = (t: Trade) => readEmpty || (whileOut(t) && !first.had.has(tradeKey(session, t)));
  const untimed = firstRead ? fresh.filter((t) => !t.at && since(t)) : [];
  return { fresh: fresh.map((t) => tradeKey(session, t)), recent, before, untimed };
}

/**
 * The sales this trade logged before (by the trade's identity, not its partner or time), to take
 * from as the trade's lines are handled again: a trade handled twice is logged once. Read once,
 * before any line is logged, so two lines of one trade (two refinements of a relic, a mod at two
 * ranks) are two sales; two trades of the same item with the same partner are two keys.
 */
export const loggedForTrade = (sales: Sale[], key: string): Sale[] => sales.filter((s) => s.trade === key);

/**
 * Takes this line's copies from `logged` (loggedForTrade): how many of them this trade logged
 * before. The trade's logged copies of one item and rank are one count, shared by its lines of
 * that item and rank whichever line logged them (a line may be split between hand-logged sales
 * and the rest, placeTradeLine; an older record may hold a hand-logged sale claimed whole, more
 * copies than its line): each line takes up to its own count from what is left, so when the
 * copies the trade logged cover all its lines, nothing is left to log or mark for any, in
 * whatever order they come. A set of gear traded whole and a part of it count for each other once
 * nothing of the line's own name is left (setAndPart): a sale of the one may have been taken for the
 * other's trade. The refinement isn't asked: a line of another one than a sale it
 * logged would be marked a second time. Only the copies are taken: `logged` holds copies of the sales, never
 * the saved ones changed.
 */
export function takeLogged(logged: Sale[], line: { name: string; rank: number | null; count: number }): number {
  let copies = 0;
  for (const is of [(s: Sale) => sameSaleItem(s, line), (s: Sale) => setAndPart(s.item, line.name)])
    for (let i = 0; i < logged.length && copies < line.count; ) {
      const s = logged[i];
      if (!is(s)) {
        i++;
        continue;
      }
      const n = Math.min(s.quantity, line.count - copies);
      copies += n;
      if (n === s.quantity) logged.splice(i, 1);
      else logged[i++] = { ...s, quantity: s.quantity - n };
    }
  return copies;
}

/**
 * One line of a sale trade, put in the sales log before its listing is marked sold. Copies this
 * trade logged before (it's handled again) and copies you logged by hand around then
 * (handLoggedSale: the same item and rank, and no other refinement) are not logged again; each hand-logged sale it
 * counts is claimed with the trade's key, as many as the line's copies take. A hand-logged sale
 * of more copies than are left is split: those copies take the key, the rest stay a sale of
 * their own. Returns the log as it now is
 * and `left`, the copies still to log and mark sold; `guess`: a hand-logged sale it took may be
 * another one (guessedSale).
 */
export function placeTradeLine(sales: Sale[], logged: Sale[], line: TradedLine & { count: number }, at: number, key: string): { sales: Sale[]; left: number; guess: boolean } {
  let left = Math.max(0, line.count - takeLogged(logged, line));
  let out = sales;
  let guess = false;
  // Every hand-logged sale it takes, nearest first, until the line's copies are counted: two
  // Sold clicks of one each and a trade of 2 are one sale.
  for (let hand = left ? handLoggedSale(out, { ...line, count: left }, at) : null; hand; hand = left ? handLoggedSale(out, { ...line, count: left }, at) : null) {
    const h = out[hand.index];
    if (guessedSale(h, line)) guess = true;
    out = [...out];
    if (h.quantity > left) {
      // The closed order's id stays with the claimed part, so an import doesn't add it again.
      const rest: Sale = { ...h, quantity: h.quantity - left };
      delete rest.wfm;
      out.splice(hand.index, 1, { ...h, quantity: left, trade: key }, rest);
    } else out[hand.index] = { ...h, trade: key };
    left -= hand.copies;
  }
  return { sales: out, left, guess };
}

/**
 * How many copies of `name` (a set, or a part of one) sold in the log may be this trade's: logged by
 * the trade itself (it's handled again), or by hand around then and no trade's yet (as
 * handLoggedSale takes them, but under this very name: foldSets asks for the set and its parts apart).
 */
export const soldByHandCopies = (sales: Sale[], name: string, at: number, key: string): number =>
  sales.reduce((n, s) => n + ((s.trade == null ? mayBeNamed(s, { name, rank: null }) && Math.abs(s.at - at) < SAME_SALE_MS : s.trade === key && sameSaleItem(s, { name, rank: null })) ? s.quantity : 0), 0);

/**
 * A listing's copies as its marking goes, for an unclear end to be measured by; 0, no measure, when it
 * is gone or a press's lower number for it isn't settled (MyOrder.lowering): the copies that press
 * takes off would read as the trade's.
 */
const measured = (orders: MyOrder[], id: string): number => {
  const o = orders.find((x) => x.id === id);
  return !o || o.lowering ? 0 : o.quantity;
};

/** The listing a trade's line is to lower, if it is still listed (one an earlier line or a Sold click closed is not). */
export const stillListed = (order: MyOrder | null, orders: MyOrder[]): MyOrder | null => (order && orders.some((o) => o.id === order.id) ? order : null);

/** What marking sales from the game's trades needs from the page (App.svelte's trade effect). */
export interface TradeMarking {
  /** The sales log as it is now, and the one to keep. */
  sales(): Sale[];
  setSales(sales: Sale[]): void;
  /** Records a trade's key as handled (tradesSeen). */
  seen(key: string): void;
  /** The trade's sales, matched against the player's listings as they are now (salesFromTrade, which takes `soldByHand`). */
  salesOf(t: Trade, soldByHand: (name: string) => number): TradeSale[] | null;
  /** The player's listings as they are now. */
  orders(): MyOrder[];
  /**
   * Marks `n` copies of the listing sold on warframe.market (the store's `sold`): null when it
   * couldn't, with the reason given to `failed`. A null with no reason, or a throw, is taken as
   * not known (it may have gone through), as soldFailure takes words it doesn't know.
   */
  sold(order: MyOrder, n: number, failed?: (why: string) => void): Promise<{ quantity: number } | null>;
  /** What became of a trade, for its notification; null: it wasn't a sale, or the marking went wrong. */
  outcome(key: string, lines: SoldLine[] | null): void;
  /** Something threw while a trade was handled: said in the log; the rest of the batch goes on. */
  failed(key: string, e: unknown): void;
  now(): number;
}

/**
 * The keys of a read's fresh trades (tradesToMark) to record as handled at once: those not acted on
 * (marking off, or not recent), so that turning the marking on later doesn't act on old trades.
 * The keys of `acting`, the trades markTrades is given, are left to it: it records each in the
 * same step as that trade's sales go into the log.
 */
export function seenAtOnce(fresh: string[], acting: Trade[], session: number | null): string[] {
  const later = new Set(acting.map((t) => tradeKey(session, t)));
  return fresh.filter((k) => !later.has(k));
}

/** What the notification says of a line with no listing to mark. */
const unmarkedOutcome = (s: TradeSale): SaleOutcome => (s.riven ? "riven" : s.unsure === "ranked" ? "unsure ranked" : s.unsure === "sculpture" ? "unsure sculpture" : s.unsure ? "unsure" : (s.held ?? "not listed"));

/** Whether a listing this line may have sold from is up. */
const mayBeUp = (s: TradeSale) => !!s.order || !!s.unsure || (!!s.held && s.held !== "other copy");

/**
 * Logs each trade's sales and marks their listings sold, one trade after another. Returns how
 * many lines it logged (as many as it tried to mark).
 *
 * A trade's sales go into the log, and its key into `seen`, in one step with no wait between
 * them: settings saved at any moment (a quit while warframe.market is answering) hold both or
 * neither, so a sale is never lost to a key recorded before it. A line with a listing to mark is
 * logged first with that marking pending (`unmarked.pending`: a Sold click meanwhile asks what it
 * asked before, nothing; a quit before the answer leaves it for the next start to tell, as
 * unclear), and is given what its marking did once warframe.market answers: `lowered`; a plain
 * `unmarked` when warframe.market refused or it wasn't sent; an unclear one when no answer says
 * whether it went through. A trade not yet reached has neither, and nothing of it was sent.
 * Whatever throws for one trade is said (`failed`) and the batch goes on.
 */
export async function markTrades(trades: Trade[], session: number | null, io: TradeMarking, leave: ReadonlySet<string> = new Set()): Promise<number> {
  let done = 0;
  for (const t of trades) {
    const key = tradeKey(session, t);
    try {
      let lines: SoldLine[] | null = null;
      const toMark: { line: number; s: TradeSale; left: number; at: number; logged: Sale }[] = [];
      try {
        const at = t.at ? t.at * 1000 : io.now();
        const sales = io.salesOf(t, (name) => soldByHandCopies(io.sales(), name, at, key));
        if (sales) {
          // What this trade logged before, if it's handled again: read before any line is logged.
          const logged = loggedForTrade(io.sales(), key);
          const told: SoldLine[] = [];
          lines = told;
          // Lines that name their refinement take the sales logged by hand first: one that names
          // none could take another line's. So do, of a set of gear traded whole and its parts, those
          // whose very item was logged by hand: the set could take its part's.
          const byName = (s: TradeSale) => ofWholeSet(s.name) && io.sales().some((x) => x.trade == null && Math.abs(x.at - at) < SAME_SALE_MS && mayBeNamed(x, s));
          const first = sales.map((s) => 2 * Number(!!s.subtype) + Number(byName(s)));
          const named = (i: number) => first[i];
          for (const i of sales.map((_, i) => i).sort((a, b) => named(b) - named(a) || a - b)) {
            const s = sales[i];
            const placed = placeTradeLine(io.sales(), logged, s, at, key);
            if (placed.sales !== io.sales()) io.setSales(placed.sales);
            if (!placed.left) {
              told[i] = { name: s.name, rank: s.rank, count: s.count, outcome: !placed.guess ? "hand" : mayBeUp(s) ? "hand guess listed" : "hand guess", ...(s.sets ? { up: s.sets } : {}) };
              continue;
            }
            // A line with a listing to mark is logged with that marking pending: a Sold click
            // meanwhile asks nothing (unmarkedFor leaves it out), and settings saved before the
            // answer (a quit) hold it, told at the next start as unclear (pendingAtStart).
            const from = s.order ? measured(io.orders(), s.order.id) : 0;
            const sale = tradeLineSale({ at, name: s.name, rank: s.rank, subtype: s.subtype, variant: s.variant, left: placed.left, platinumEach: s.platinumEach, key, order: s.order, marked: 0, now: io.now(), ...(s.order && !leave.has(key) ? { pending: true, unclear: { from, at: io.now() } } : {}) });
            // Whole platinum each, adding up to the line's share (linePriced): the first carries the marking.
            const priced = linePriced(sale, s.extra);
            io.setSales([...priced, ...io.sales()].slice(0, 2000));
            told[i] = { name: s.name, rank: s.rank, count: s.count, outcome: unmarkedOutcome(s), ...(s.twice ? { twice: true as const } : {}), ...(s.up ? { up: s.up } : {}) };
            if (s.order) toMark.push({ line: i, s, left: placed.left, at, logged: priced[0] });
            else done++;
          }
        }
      } finally {
        // In the same step as its sales: never before them.
        io.seen(key);
      }
      // A trade to log only (tradesToMark's `untimed` and `before`): its listings are left as they are, and a
      // Sold on one in the next ten minutes asks whether it is this sale.
      if (leave.has(key)) {
        for (const m of toMark) {
          const sale = tradeLineSale({ at: m.at, name: m.s.name, rank: m.s.rank, subtype: m.s.subtype, left: m.left, platinumEach: m.s.platinumEach, key, order: m.s.order, marked: 0, now: io.now() });
          io.setSales(withMarking(io.sales(), m.logged, sale));
          lines![m.line] = { name: m.s.name, rank: m.s.rank, count: m.s.count, outcome: `${t.at ? "left before" : "left"}${(m.s.order!.rank ?? 0) === (m.s.rank ?? 0) ? "" : " unasked"}` as const };
          done++;
        }
        toMark.length = 0;
      }
      for (const m of toMark) {
        const { s, left, at } = m;
        // Matched against the listings as they were when the trade was read: one an earlier sale
        // in this trade (or a Sold click) closed meanwhile isn't listed any more.
        const order = stillListed(s.order, io.orders());
        let marked: { quantity: number } | null = null;
        // Why it wasn't marked, as the store said it; none, or a throw: not known.
        let why: string | null = null;
        let threw = false;
        const from = order ? measured(io.orders(), order.id) : 0;
        const sentAt = io.now();
        try {
          marked = order ? await io.sold(order, left, (r) => (why = r)) : null;
        } catch (e) {
          threw = true;
          io.failed(key, e);
        }
        // Not marked, and no answer that says it wasn't (a timeout, a server error, words not
        // known): it may have gone through, so it is unclear, as Orders' Sold takes it
        // (soldFailure). "That sale" then reads the listing before sending anything.
        const unclear = !!order && !marked && (threw || why == null || soldFailure(why) === "unclear");
        // Which listing this lowered, and the copies it couldn't mark: a Sold click soon after asks first.
        const sale = tradeLineSale({ at, name: s.name, rank: s.rank, subtype: s.subtype, left, platinumEach: s.platinumEach, key, order, marked: marked?.quantity ?? 0, now: io.now(), ...(unclear ? { unclear: { from, at: sentAt } } : {}) });
        io.setSales(withMarking(io.sales(), m.logged, sale));
        lines![m.line] = { name: s.name, rank: s.rank, count: s.count, outcome: order ? (marked ? "marked" : unclear ? "unclear" : "still listed") : "gone", ...(marked && marked.quantity < left ? { short: { marked: marked.quantity, of: left } } : {}) };
        done++;
      }
      io.outcome(key, lines);
    } catch (e) {
      io.failed(key, e);
      io.outcome(key, null);
    }
  }
  return done;
}

/**
 * The log with what a trade line's marking did (`lowered`, `unmarked`) given to the sale it logged
 * before the marking: that very record, else the one like it (the same trade, item, time, copies
 * and price, with no marking yet; its rank may have been filled in since). One taken out
 * meanwhile (deleted, or past the 2,000 kept) is not put back.
 */
export function withMarking(sales: Sale[], logged: Sale, marking: Sale): Sale[] {
  let i = sales.indexOf(logged);
  if (i < 0)
    i = sales.findIndex((x) => x.trade === logged.trade && x.item === logged.item && x.at === logged.at && x.quantity === logged.quantity && x.platinum === logged.platinum && !x.lowered && (!x.unmarked || !!x.unmarked.pending) && (logged.rank == null || x.rank === logged.rank));
  if (i < 0) return sales;
  const next: Sale = { ...sales[i] };
  if (marking.lowered) next.lowered = marking.lowered;
  // The pending marking written before the send is replaced by what it did.
  if (marking.unmarked) next.unmarked = marking.unmarked;
  else delete next.unmarked;
  const out = [...sales];
  out[i] = next;
  return out;
}

/**
 * Every part of a prime set handed over in one trade is a set sale ("Styanax Prime Set"), when you
 * list the set or none of its parts on their own: the game lists the parts one by one. One too when
 * a sale of the set logged by hand may be this trade's (`soldByHand`): Sold closed its listing.
 *
 * Parts sold by hand on their own are left as parts, for those sales to count (placeTradeLine): only
 * as many sets are made as the parts beyond them fill, and at least those sold by hand as sets.
 *
 * `byRecipe`: sets sold by hand whose parts only the Foundry recipes tell (recipeSetParts).
 *
 * A set of gear traded whole (WHOLE_SET_PARTS: the Prisma Shade's) needs no inventory read. With only
 * some of its parts sold by hand it is still one set, for that sale to count: its other part isn't a
 * second sale.
 */
export function foldSets(offered: TradeItem[], m: Model | null, listed: (name: string) => boolean, index: MarketIndex | null = null, soldByHand: (name: string) => number = () => 0, byRecipe: { name: string; parts: { name: string; required: number }[] }[] = []): TradeItem[] {
  const whole = WHOLE_SET_PARTS.filter((s) => offered.some((x) => x.rank == null && s.parts.some((p) => p.name === x.name)));
  if (!m && !byRecipe.length && !whole.length) return offered;
  const left = new Map<string, number>();
  for (const x of offered) if (x.rank == null) left.set(x.name, (left.get(x.name) ?? 0) + x.count);
  const sets: TradeItem[] = [];
  // Every set a part here could finish: its name and its parts, by the names the trade shows.
  const candidates: { name: string; parts: { name: string; required: number }[] }[] = [...byRecipe, ...whole];
  const parents = new Set(offered.flatMap((x) => (x.rank == null ? (m?.partByName.get(x.name) ?? []).map((p) => p.parentUnique) : [])));
  for (const parent of parents) {
    const parts = m?.partsByParent.get(parent);
    if (parts?.length) candidates.push({ name: `${parts[0].parentName} Set`, parts: parts.map((p) => ({ name: p.fullName, required: p.required })) });
  }
  // Sets that aren't prime (Mandonel, Lato Vandal…): the trade names their parts as
  // warframe.market does, so each recipe part is found by its path there.
  if (m && index) for (const g of gearSetsOf(m, index)) if (g.parts.some((p) => left.has(p.name))) candidates.push(g);
  for (const c of candidates) {
    const filled = (but: (part: string) => number) => Math.min(...c.parts.map((p) => Math.floor(Math.max(0, (left.get(p.name) ?? 0) - but(p.name)) / p.required)));
    const all = filled(() => 0);
    if (all < 1) continue;
    const asSet = soldByHand(c.name);
    if (!listed(c.name) && c.parts.some((p) => listed(p.name)) && !asSet) continue;
    const inPart = whole.includes(c) && !c.parts.every((p) => soldByHand(p.name) > 0);
    const n = Math.max(Math.min(all, asSet), inPart ? all : filled(soldByHand));
    if (n < 1) continue;
    for (const p of c.parts) left.set(p.name, (left.get(p.name) ?? 0) - n * p.required);
    sets.push({ name: c.name, rank: null, count: n });
  }
  if (!sets.length) return offered;
  const rest: TradeItem[] = [];
  for (const x of offered) {
    if (x.rank != null) {
      rest.push(x);
      continue;
    }
    const n = left.get(x.name) ?? 0;
    if (n > 0) rest.push({ ...x, count: Math.min(n, x.count) });
    left.set(x.name, n - Math.min(n, x.count));
  }
  return [...sets, ...rest];
}

/** warframe.market's sets that aren't prime, with their parts by its names (cached per model and item list). */
const gearCache = new WeakMap<Model, WeakMap<MarketIndex, { name: string; parts: { name: string; required: number }[] }[]>>();
function gearSetsOf(m: Model, index: MarketIndex) {
  let byIndex = gearCache.get(m);
  if (!byIndex) gearCache.set(m, (byIndex = new WeakMap()));
  const hit = byIndex.get(index);
  if (hit) return hit;
  const out: { name: string; parts: { name: string; required: number }[] }[] = [];
  for (const it of index.byId.values()) {
    if (!it.gameRef || !it.tags?.includes("set") || it.tags.includes("prime")) continue;
    const parts = gearSetParts(m, it.gameRef);
    if (!parts) continue;
    const named = parts.map((p) => ({ name: findItem(index, p.name, p.unique)?.name ?? p.name, required: p.required }));
    out.push({ name: it.name, parts: named });
  }
  byIndex.set(index, out);
  return out;
}

/**
 * Sales logged before MyOrbiter knew a trade could be a whole set: every part of a set, sold in one
 * trade and logged as one sale each, becomes one "X Prime Set" sale at the platinum they made
 * together, under the trade's key. Null when there's nothing to fold.
 *
 * Only part sales without a trade's key: a trade logs its parts one by one only when they were
 * listed one by one (foldSets), so those sold as parts and closed part listings on
 * warframe.market. The closed orders' ids the parts had (an import made first) go with the set
 * sale (`wfmParts`), so importing again doesn't add the parts back.
 */
export function foldSetSales(sales: Sale[], trades: TradeLogEntry[], m: Model): Sale[] | null {
  let out: Sale[] | null = null;
  for (const t of trades) {
    if (t.platIn <= 0 || t.received.length || !t.offered.length) continue;
    const sets = foldSets(t.offered, m, () => false).filter((x) => / Set$/.test(x.name) && !t.offered.some((o) => o.name === x.name));
    for (const set of sets) {
      const parent = m.primeParents.find((p) => `${p.name} Set` === set.name);
      const parts = parent ? (m.partsByParent.get(parent.uniqueName) ?? []) : [];
      if (!parts.length) continue;
      const list: Sale[] = out ?? sales;
      // This trade's part sales, at its time, logged before sales carried their trade's key.
      const near = (x: Sale) => x.rank == null && Math.abs(x.at - t.at) < 60_000 && x.trade == null;
      const mine = parts.map((p) => list.find((x) => near(x) && x.item === p.fullName && x.quantity === p.required * set.count));
      const setSale = (x: Sale) => x.item === set.name && (x.trade === t.key || (x.trade == null && Math.abs(x.at - t.at) < 60_000));
      if (mine.some((x) => !x) || list.some(setSale)) continue;
      const platinum = Math.round(mine.reduce((n, x) => n + x!.platinum * x!.quantity, 0) / set.count);
      const ids = mine.flatMap((x) => [...(x!.wfm ? [x!.wfm] : []), ...(x!.wfmParts ?? [])]);
      const folded: Sale = { at: t.at, item: set.name, rank: null, quantity: set.count, platinum, trade: t.key, ...(ids.length ? { wfmParts: ids } : {}) };
      const drop = new Set(mine);
      const at = list.indexOf(mine[0]!);
      out = list.filter((x) => !drop.has(x));
      out.splice(Math.min(at, out.length), 0, folded);
    }
  }
  return out;
}

/** The parts of a prime set ("Nekros Prime Set") or of a set of gear traded whole ("Prisma Shade Set") by name, and how many of each it takes, or null: for importClosed. */
export function setPartsOf(m: Model): (set: string) => { name: string; required: number }[] | null {
  return (set) => {
    const parent = m.primeParents.find((p) => `${p.name} Set` === set);
    const parts = parent ? m.partsByParent.get(parent.uniqueName) : null;
    return parts?.length ? parts.map((p) => ({ name: p.fullName, required: p.required })) : (WHOLE_SET_PARTS.find((s) => s.name === set)?.parts ?? null);
  };
}

/** What the trade history's names stand for, as the marking reads them: for Stats' revenue (salesCoveredByTrades). */
export function tradeReading(m: Model, index: MarketIndex): TradeReading {
  const prime = setPartsOf(m);
  return { split: splitRefinement, setParts: (name) => prime(name) ?? gearSetsOf(m, index).find((g) => g.name === name)?.parts ?? null };
}

/** How far back automatic +rep reaches: the game log only holds this game session's trades anyway. */
export const AUTO_REP_WINDOW = 24 * 60 * 60_000;

/**
 * The trades whose partner should get +rep automatically, oldest first, one per partner: trades
 * of the last day not yet given or skipped, with a partner not already given +rep for an earlier
 * trade (warframe.market takes one review per player).
 */
export function repCandidates(trades: TradeLogEntry[], rep: Record<string, "given" | "skipped">, now: number): TradeLogEntry[] {
  const given = new Set(trades.filter((t) => rep[t.key] === "given").map((t) => t.partner.toLowerCase()));
  const out: TradeLogEntry[] = [];
  const picked = new Set<string>();
  for (const t of [...trades].sort((a, b) => a.at - b.at)) {
    const who = t.partner.toLowerCase();
    if (rep[t.key] || given.has(who) || picked.has(who) || now - t.at > AUTO_REP_WINDOW) continue;
    picked.add(who);
    out.push(t);
  }
  return out;
}

/**
 * A name warframe.market can have a profile under, by the rule the app's back end checks before it
 * asks (market.rs › user_slug): up to 40 ASCII letters, digits, "_", "-" and ".", starting with a
 * letter or digit. Any other name is refused before a request, every time.
 */
export function marketNameOk(name: string): boolean {
  const n = name.trim();
  return n.length > 0 && n.length <= 40 && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(n);
}

/** What one run of automatic +rep needs from the app (App.svelte gives it the store and the settings). */
export interface AutoRepRun {
  /** Still on and signed in: checked before each trade. */
  on: () => boolean;
  /** When +rep for this trade last failed, if it did: one inside the retry wait is left for later. */
  failedAt: (key: string) => number | undefined;
  /** The partner's profile on warframe.market; null when they have none. */
  lookup: (name: string) => Promise<unknown>;
  give: (name: string) => Promise<"given" | "already" | "reported">;
  mark: (key: string, how: "given" | "skipped") => void;
  /** A lookup or a give failed: kept, told once per trade, tried again later. `first`: not failed before. */
  failed: (t: TradeLogEntry, why: string, first: boolean) => void;
  /**
   * A trade whose retry was due when warframe.market asked to wait, or within HOLD_WITHIN of it: its
   * retry time starts again at `from`, untried and untold, so that no run tries it moments later.
   */
  hold: (key: string, from: number) => void;
  /** warframe.market asked to wait: the rest of the run waits for a later run too. */
  waitAsked: (why: string) => boolean;
  errorText: (e: unknown) => string;
  /** The room warframe.market asks for between requests. */
  pause: () => Promise<void>;
  now: () => number;
  retryAfter: number;
}

/**
 * How soon after warframe.market asked to wait a trade's retry is held with those already due:
 * trades that failed in one run come due seconds apart, by the time each one's requests took.
 */
const HOLD_WITHIN = 60_000;

/**
 * One run of automatic +rep over `list` (repCandidates). A partner warframe.market has no profile
 * for, or whose name no profile can have, is skipped for good; a lookup or a give that fails is the same failure either way: told once
 * per trade, tried again after `retryAfter`, the run paced the same, and stopped when warframe.market
 * asked to wait.
 */
export async function autoRepRun(list: TradeLogEntry[], r: AutoRepRun): Promise<void> {
  for (const t of list) {
    const failedAt = r.failedAt(t.key);
    if (failedAt != null && r.now() - failedAt < r.retryAfter) continue;
    // Turned off, or signed out, part way through: stop there.
    if (!r.on()) break;
    // A name no warframe.market profile can have: nothing to rate, as for one with no profile
    // (looking it up would fail the same way on every run).
    if (!marketNameOk(t.partner)) {
      r.mark(t.key, "skipped");
      continue;
    }
    let why: string | null = null;
    try {
      const u = await r.lookup(t.partner);
      if (u === null) {
        r.mark(t.key, "skipped"); // not on warframe.market: nothing to rate
        continue;
      }
      const got = await r.give(t.partner);
      r.mark(t.key, got === "reported" ? "skipped" : "given");
    } catch (e) {
      why = r.errorText(e);
      r.failed(t, why, failedAt == null);
    }
    // warframe.market asked to wait (a 429, which comes as "asked us to wait until …"): the rest wait
    // for a later run too, rather than be refused in turn. Any other failure goes on to the next trade.
    if (why != null && r.waitAsked(why)) {
      // Those due by now, or within HOLD_WITHIN, would have the next run start for them at once or
      // moments later: they wait a retry time more, from when that run would have come (not from now,
      // which would try them sooner than a run refused then). One due later keeps the time it has.
      const now = r.now();
      for (const x of list) {
        const at = r.failedAt(x.key);
        if (x.key === t.key || at == null) continue;
        const due = Math.max(now, at + r.retryAfter);
        if (due - now <= HOLD_WITHIN) r.hold(x.key, due + RETRY_PAST);
      }
      break;
    }
    // warframe.market asks for some room between requests.
    await r.pause();
  }
}
