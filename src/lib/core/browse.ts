// Everything warframe.market trades, priced: for browsing the market by category, price and how
// often things sell, owned or not. Prices are TennoScope's daily prices (dailyPrice.ts); the live
// order book (cheapest seller, best buyer) is a click away, in the buy order form, and on an opened
// item itself while no daily prices are loaded on a PC.
import { holdings, type MarketItem } from "./market";
import type { Model } from "./model";

export type MarketCategory =
  | "scene"
  | "relic"
  | "set"
  | "prime"
  | "arcane"
  | "mod"
  | "gear"
  | "fish"
  | "gem"
  | "ayatan"
  | "cosmetic"
  | "other";

/** In the order the category menu lists them, each with its label. */
export const CATEGORIES: { v: MarketCategory; label: string }[] = [
  { v: "prime", label: "Prime parts" },
  { v: "set", label: "Sets" },
  { v: "relic", label: "Relics" },
  { v: "mod", label: "Mods" },
  { v: "arcane", label: "Arcanes" },
  { v: "gear", label: "Weapons and parts" },
  { v: "scene", label: "Captura scenes" },
  { v: "ayatan", label: "Ayatan sculptures" },
  { v: "fish", label: "Fish" },
  { v: "gem", label: "Gems" },
  { v: "cosmetic", label: "Cosmetics" },
  { v: "other", label: "Everything else" },
];

/** Which category an item goes under, by warframe.market's tags; the first that fits. */
export function categoryOf(tags: string[] | null): MarketCategory {
  const t = new Set(tags ?? []);
  if (t.has("scene")) return "scene";
  if (t.has("relic")) return "relic";
  if (t.has("set")) return "set";
  if (t.has("prime") && (t.has("component") || t.has("blueprint"))) return "prime";
  if (t.has("arcane_enhancement")) return "arcane";
  if (t.has("mod")) return "mod";
  if (t.has("fish")) return "fish";
  if (t.has("gem")) return "gem";
  if (t.has("ayatan_sculpture")) return "ayatan";
  if (t.has("skin") || t.has("emote") || t.has("imprint")) return "cosmetic";
  if (t.has("weapon") || t.has("component") || t.has("blueprint") || t.has("warframe")) return "gear";
  return "other";
}

export interface MarketRow {
  name: string;
  slug: string;
  gameRef: string | null;
  category: MarketCategory;
  /** The daily price (dailyPrice.ts); a relic's is intact, a mod's or arcane's unranked. */
  price: number | null;
  /** The same for a maxed mod or arcane. */
  priceMax: number | null;
  maxRank: number | null;
  tradesPerDay: number | null;
  /** Sells often enough to be shown under Sold weekly (sellsWeekly). */
  weekly: boolean;
  ducats: number | null;
  /** How many you hold (sets: complete sets; relics: every refinement); null when unknown. */
  have: number | null;
  /** warframe.market's thumbnail, for items MyOrbiter has no art for. */
  thumb: string | null;
}

/** Arcane copies you hold, at any rank (a rank-5 one counts once). */
const arcaneCopies = (m: Model, unique: string) => (m.inventoryByBase.get(unique) ?? []).reduce((n, r) => n + r.quantity, 0);

/** Every item on warframe.market with its price, trade rate, ducats and how many you hold. */
export function marketRows(m: Model, items: MarketItem[]): MarketRow[] {
  return items.map((it) => {
    const held = holdings(m, it);
    const relic = categoryOf(it.tags) === "relic" ? it.name.replace(/ Relic$/, "") : null;
    return {
      name: it.name,
      slug: it.slug,
      gameRef: it.gameRef,
      category: categoryOf(it.tags),
      // Relics: what they sold for lately on warframe.market, else the daily price (intact).
      price: relic ? m.relicPrice(relic) : m.price(it.name),
      priceMax: it.maxRank ? m.priceMax(it.name) : null,
      maxRank: it.maxRank,
      tradesPerDay: m.tradesPerDay(it.name),
      weekly: sellsWeekly(m, it.name),
      ducats: m.partByName.get(it.name)?.[0]?.ducats ?? null,
      // Arcanes: holdings also counts the maxed ones your copies would make, so use the copies.
      have: held == null ? null : categoryOf(it.tags) === "arcane" ? (it.gameRef ? arcaneCopies(m, it.gameRef) : 0) : held.reduce((n, h) => n + h.count, 0),
      thumb: it.thumb ?? null,
    };
  });
}

/** Sales a day that make a price believable: about one a week. */
export const WEEKLY = 1 / 7;
/** With fewer days of prices than this (Model.priceDaysAtMost), how often a thing sells is still being gathered. */
export const WEEK_DAYS = 7;
/** Too few days of prices to tell what sells once a week: how many there are, else null. */
export const gathering = (m: Pick<Model, "priceDays" | "priceDaysAtMost">): number | null => (m.priceDays && (m.priceDaysAtMost ?? 0) < WEEK_DAYS ? m.priceDays : null);
/**
 * Whether an item sells at least once a week, over every day of prices read. While those are too few
 * to tell, whatever sold in them does; without trade counts nothing is held back.
 */
export function sellsWeekly(m: Pick<Model, "priceDays" | "priceDaysAtMost" | "salesPace">, name: string): boolean {
  if (m.priceDays === 0) return true;
  const pace = m.salesPace(name) ?? 0;
  // The averages are running ones: once in seven files can come out a hair under a seventh.
  return gathering(m) != null ? pace > 0 : pace >= WEEKLY - 1e-9;
}

/**
 * How often a row sells, for the cards and the tooltips: sold/day as everywhere, by the week when
 * it's under one a day. TennoScope counts a relic's sales only on days with three or more of it
 * (`from_dump_json` in its collection_prices.rs), so a low count or none doesn't say it sold rarely.
 */
export function paceWords(m: Pick<Model, "priceDays" | "priceDaysAtMost">, r: Pick<MarketRow, "category" | "tradesPerDay">): string {
  const t = r.tradesPerDay;
  if (t == null && m.priceDays === 0) return "Sales not known";
  if (r.category === "relic" && (t ?? 0) < WEEKLY) return "Too few sales counted to tell";
  if (t == null) return gathering(m) != null ? "None sold so far" : "No recent sales";
  return t >= 1 ? `${Math.round(t * 10) / 10} sold/day` : t >= WEEKLY ? `~${Math.round(t * 7)} sold/week` : "Sold rarely";
}

/** What Sold weekly hides, in sentences: relics apart, as few or no counted sales don't show they didn't sell. */
export function hiddenWords(m: Pick<Model, "priceDays" | "priceDaysAtMost">, hidden: Pick<MarketRow, "category">[]): string[] {
  const relics = hidden.filter((r) => r.category === "relic").length;
  const rest = hidden.length - relics;
  const days = gathering(m);
  const out: string[] = [];
  if (rest) out.push(`${rest.toLocaleString("en")} more ${days != null ? `didn't sell in the ${days === 1 ? "day" : `${days} days`} of prices read so far` : `${rest === 1 ? "sells" : "sell"} less than once a week`}: ${rest === 1 ? "its price" : "their prices"} may not be real.`);
  if (relics) out.push(`${relics.toLocaleString("en")} ${relics === 1 ? "relic" : "relics"} had too few sales counted to tell how often ${relics === 1 ? "it sells" : "they sell"}: under three of one in a day aren't counted.`);
  return out;
}

export interface MarketFilter {
  category: MarketCategory | "all";
  /**
   * At least / at most this many platinum. A mod or arcane counts at its maxed price for "at least"
   * and its unranked one for "at most": either way, there's a copy at that price.
   */
  min: number | null;
  max: number | null;
  /** Sells at least this many times a day. */
  minTrades: number | null;
  /** Only what you hold. */
  owned: boolean;
  /**
   * Only what sells at least once a week (sellsWeekly): a price with next to no sales behind it can
   * be a joke (Xiphos Set at 80,000p).
   */
  weekly?: boolean;
}

/** The price a row is filtered by: the higher of its unranked and maxed prices. */
export const topPrice = (r: MarketRow) => (r.priceMax != null && (r.price == null || r.priceMax > r.price) ? r.priceMax : r.price);

export function filterRows(rows: MarketRow[], f: MarketFilter): MarketRow[] {
  return rows.filter((r) => {
    if (f.category !== "all" && r.category !== f.category) return false;
    const top = topPrice(r);
    const low = r.price ?? r.priceMax;
    if (f.min != null && (top == null || top < f.min)) return false;
    if (f.max != null && (low == null || low > f.max)) return false;
    if (f.minTrades != null && (r.tradesPerDay ?? 0) < f.minTrades) return false;
    if (f.owned && !r.have) return false;
    if (f.weekly && !r.weekly) return false;
    return true;
  });
}

/**
 * The category menu's counts: what each category would show under the rest of the filters (the
 * category itself left out), and "all" for every category together.
 */
export function categoryCounts(rows: MarketRow[], f: MarketFilter): Map<MarketCategory | "all", number> {
  const shown = filterRows(rows, { ...f, category: "all" });
  const out = new Map<MarketCategory | "all", number>([["all", shown.length]]);
  for (const r of shown) out.set(r.category, (out.get(r.category) ?? 0) + 1);
  return out;
}
