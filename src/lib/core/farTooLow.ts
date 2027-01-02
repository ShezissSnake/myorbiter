// Orders: what an item usually goes for, beside its market price, and whether your price is so far
// under it that the listing would lose platinum. Shown only: nothing here sets or changes a price
// (core/market.ts › plan does, by its own rules).

import { AUTO_FLOOR_SHARE } from "./approved";
import { dailyPriceTitle } from "./dailyPrice";
import { dailyReferenceOld, hasStars, overAsked, pricedVariant, priceAtLeast, referencePrice, type MarketItem, type MyOrder, type Plan } from "./market";
import type { Model } from "./model";

/** The rule's numbers: well under is less than this share of a price… */
export const FAR_TOO_LOW_SHARE = AUTO_FLOOR_SHARE;
/** …and at least this many platinum under it, so 2p beside 3p is not a loss worth a warning. */
export const FAR_TOO_LOW_PLAT = 5;

const known = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && v > 0;
const wellUnder = (price: number, other: number) => price < other * FAR_TOO_LOW_SHARE && other - price >= FAR_TOO_LOW_PLAT;

/**
 * Whether a listing at `price` is far too low: well under what the item usually goes for and well
 * under the cheapest other seller online or in game. One of the two alone is no sign of a mistake
 * (the market moved since the daily price, or one seller asks a lot), so with either not known the
 * answer is no.
 */
export function farTooLow(price: number, usual: number | null | undefined, cheapest: number | null | undefined): boolean {
  return known(price) && known(usual) && known(cheapest) && wellUnder(price, usual) && wellUnder(price, cheapest);
}

/**
 * What an item usually goes for, and what that figure is. "daily": the daily price (dailyPrice.ts);
 * "sold": what a relic sold for lately; "asks": what sellers on the site ask for a relic, when that
 * is less than it sold for (core/market.ts › marketValue); "least": the one daily price of a part
 * sold both built and as a blueprint, which the built one goes for at least (priceAtLeast). `price`
 * null: not known, since there is none ("none") or the one there is is too old to go by ("old").
 * `shownOnly`: a daily price that repricing doesn't read for this listing (a revealed veiled
 * riven's: its floor rule has no reference). No floor and no price goes by it, only the row's words
 * and, unless it is old, the far-too-low mark. Kept on an old one too: floors do go by any other
 * item's old daily price, a "least" one's included.
 */
export type Usual = { price: number; from: "daily" | "sold" | "asks" | "least"; shownOnly?: true } | { price: null; from: "none" } | { price: null; from: "old"; shownOnly?: true };

/**
 * The listing's usual price: the figure repricing holds it to (marketStore › floorRule; of a "least"
 * one, only the share floor and the halving check on the timer), but not known where only sellers'
 * asks stand in for one, since those say nothing of what it goes for.
 * A veiled riven's is its one daily price whichever variant is listed, as Sales shows it beside a
 * sale (market.ts › pricedVariant); the floor rule still has none for a revealed one (`shownOnly`).
 * `askLevel`: what sellers on the site ask, from the last check (Competitor.askLevel); null before one.
 */
export function usualPrice(m: Model, it: MarketItem, o: Pick<MyOrder, "rank" | "subtype" | "amberStars" | "cyanStars">, askLevel: number | null, now = Date.now()): Usual {
  const subtype = o.subtype ?? it.subtypes?.[0] ?? null;
  // The daily price is for an empty sculpture: one with stars in has none.
  const own = hasStars(o) ? null : referencePrice(m, it, o.rank, pricedVariant(it, subtype));
  const least = known(own) ? null : priceAtLeast(m, it, subtype);
  const price = own ?? least;
  if (!known(price)) return { price: null, from: "none" };
  // What the floor rule reads for this listing (its own variant, or what a built part is worth at
  // least): where that is none, the price is only shown.
  const mark: { shownOnly?: true } = known(referencePrice(m, it, o.rank, subtype)) || known(least) ? {} : { shownOnly: true };
  if (dailyReferenceOld(m, it, now, subtype)) return { price: null, from: "old", ...mark };
  if (known(least)) return { price, from: "least" };
  if (!it.tags?.includes("relic")) return { price, from: "daily", ...mark };
  return known(askLevel) && askLevel < price ? { price: askLevel, from: "asks" } : { price, from: "sold" };
}

/** Whether `price` is under half the item's daily price: the listing form's warning. A built part goes by the one it is worth at least (priceAtLeast). */
export function underHalfDaily(m: Model, it: MarketItem, rank: number | null, subtype: string | null, price: number): boolean {
  const daily = referencePrice(m, it, rank, subtype) ?? priceAtLeast(m, it, subtype);
  return daily != null && price < daily * 0.5;
}

type Figures = Pick<Plan, "competitor" | "value" | "referenceOld" | "askedValue">;

/**
 * The figure a listing follows when every seller online or in game asks more than twice that (the
 * sellers aren't matched then): judged by the cheapest of them, as plan() judges it. Never from a
 * daily price too old to set the price (Plan.referenceOld): then only from what stood in for it
 * (a relic's ask level, Plan.askedValue), else the listing follows the sellers.
 */
function overAskedFigure(p: Figures): number | null {
  // Fewer than two sellers online: no market price, and the listing's price stays as it is (plan's "no-sellers").
  if (p.competitor.price == null) return null;
  const cheapest = p.competitor.lowest?.platinum ?? p.competitor.price;
  const ref = p.referenceOld ? (p.askedValue ?? null) : p.value;
  return cheapest != null && ref != null && overAsked(cheapest, ref) != null ? Math.round(ref * 10) / 10 : null;
}

/** That figure, when it is what the item goes for: its usual price `u` is known. */
export function goesFor(p: Figures, u: Usual | null | undefined): number | null {
  return u?.price != null ? overAskedFigure(p) : null;
}

/**
 * That figure, when the usual price `u` isn't known: a relic with no sold price, or one too old,
 * follows what sellers on the site ask. That says nothing of what it goes for. Null when repricing
 * doesn't follow them either, with too few sellers (plan's "few-sellers").
 */
export function followedAsks(p: Figures & Partial<Pick<Plan, "reason">>, u: Usual | null | undefined): number | null {
  return u?.price != null || p.reason === "few-sellers" ? null : overAskedFigure(p);
}

const plat = (v: number) => `${Math.round(v * 10) / 10}p`;

/** The usual price in the row, in a few words, and what it is on hover. */
export function usualWords(u: Usual, m: Model, it: Pick<MarketItem, "name" | "tags">): { word: string; title: string } {
  const relic = !!it.tags?.includes("relic");
  const unmarked = "so a price of yours that is far too low isn't marked";
  // In the row's own words too: Orders' Floor line holds listings to a share of the daily price.
  const noFloor = ", no floor from it";
  const shownOnly = "A veiled riven has one daily price, whether its challenge is revealed or not. This listing is of a revealed one: Reprice and the floor that is a share of the daily price don't go by it";
  switch (u.from) {
    case "daily": {
      const title = dailyPriceTitle(m, it.name);
      return u.shownOnly ? { word: `daily price ${plat(u.price)}${noFloor}`, title: `${title}. ${shownOnly}, only the mark on a price far too low does` } : { word: `daily price ${plat(u.price)}`, title };
    }
    case "sold":
      return { word: `sold for ${plat(u.price)}`, title: "What it sold for lately on warframe.market" };
    case "asks":
      return { word: `sellers ask ${plat(u.price)}`, title: "What sellers on warframe.market ask for it, in game or not: less than it sold for lately" };
    case "least":
      return { word: `at least ${plat(u.price)}`, title: "There is one daily price for it built and as a blueprint, the cheaper of the two: built, it goes for no less" };
    case "old": {
      const title = `The last price MyOrbiter has is more than two days old, ${unmarked}`;
      const word = relic ? "sold price out of date" : "daily price out of date";
      return u.shownOnly ? { word: `${word}${noFloor}`, title: `${title}. ${shownOnly}` } : { word, title };
    }
    case "none":
      return { word: relic ? "no sold price" : "no daily price", title: `No ${relic ? "sold" : "daily"} price for it${relic ? "" : " at this rank or of this kind"}, ${unmarked}` };
  }
}

/** Why a listing is marked too low: both prices it is far under, each by its name. */
export function tooLowTitle(price: number, u: Usual, cheapest: number): string {
  if (u.price == null) return "";
  const usual = u.from === "daily" ? `its daily price is ${plat(u.price)}` : u.from === "sold" ? `it sold for ${plat(u.price)} lately` : u.from === "least" ? `it goes for at least ${plat(u.price)} (built or as a blueprint)` : `sellers on the site ask ${plat(u.price)}`;
  return `Far too low: you ask ${price}p, while ${usual} and the cheapest other seller online or in game asks ${cheapest}p, at the last check. Raise it, unless you mean it. This is only a mark: it changes no price`;
}
