// warframe.market listings: matching items, and the repricing rule.
//
// The rule: a sell order follows the cheapest visible sell order from a player who is in game
// right now, for the same rank and subtype, on a platform that can trade with you, not counting
// your own. It never drops below a floor: the one you set for that order, or a share of the
// item's daily market price, whichever is higher. Repricing your listings (`drift` in the rule)
// follows a target that ignores bait instead, and moves only when the price has drifted
// (core/drift.ts).

import type { Model } from "./model";
import { baseId, gearSetParts, heldCount } from "./model";
import { readDoubt } from "./readKinds";
import type { Sale, TradeLogEntry } from "../backend";
import { DRIFT, baitProof, drifted } from "./drift";
import { copiesInCommon, mayBeSale, oneSaleKey, sameVariant, type TradedLine } from "./sameSale";
import { isVeiledRiven, tradedName } from "./tradedName";
import { dailyPricesTooOld } from "./timers";
import { usedOf, wholeSetsFree } from "./usedCopy";

export interface MarketItem {
  id: string;
  slug: string;
  gameRef: string | null;
  name: string;
  maxRank: number | null;
  subtypes: string[] | null;
  tags: string[] | null;
  /** warframe.market's thumbnail, as MyOrbiter's image cache names it ("wfm." and its file name). */
  thumb?: string | null;
}

export interface MyOrder {
  id: string;
  itemId: string;
  type: string;
  platinum: number;
  quantity: number;
  rank: number | null;
  subtype: string | null;
  visible: boolean;
  updatedAt: string | null;
  /** An Ayatan sculpture's stars put in (absent on anything else). */
  amberStars?: number | null;
  cyanStars?: number | null;
  /** A press's lower number for it is on its way to warframe.market, or got no clear answer and no read came since: `quantity` may not be what it has (marketStore › setShown). */
  lowering?: true;
}

export interface BookUser {
  id: string;
  ingameName: string | null;
  status: string | null; // ingame | online | offline
  platform: string | null;
  crossplay: boolean | null;
}

export interface BookOrder {
  id: string;
  type: string;
  platinum: number;
  quantity: number;
  rank: number | null;
  subtype: string | null;
  visible: boolean;
  amberStars?: number | null;
  cyanStars?: number | null;
  /** The least a seller of a bulk item trades at once (warframe.market's whisper names it). */
  perTrade?: number | null;
  user: BookUser;
}

export interface Me {
  id: string;
  ingameName?: string | null;
  platform?: string | null;
  crossplay?: boolean | null;
  status?: string | null;
  /** A patron's account (the signed-in profile only): no 100-order or 50-contract limit. */
  subscription?: boolean | null;
}

export interface Competitor {
  /** The price to match: the cheapest in game, unless it's one seller far under everyone else (see `lowest`). */
  price: number | null;
  /** In-game sellers at any price, for the same listing. */
  sellers: number;
  cheapest: { name: string | null; platinum: number } | null;
  /**
   * The cheapest in game, odd or not: a deal to buy. When it's under a third of the next one (and
   * 5p or more under it) and the next two agree (within half again), one forgotten or mistyped
   * listing, `price` and `cheapest` skip it, so your listings don't follow it down.
   */
  lowest: ({ name: string | null; platinum: number } & Pick<BookOrder, "perTrade" | "cyanStars" | "amberStars">) | null;
  /** The next few in-game prices, cheapest first, to show what the order is matching. */
  ladder: number[];
  /**
   * What sellers on the site ask, in game or not: the middle ask (with only one or two, the
   * dearer), so a few odd listings at either end don't set it. Buyers see the offline ones too,
   * and most relic sellers are offline (dozens ask 2–3p while the few in game ask 30p). Null when
   * nobody but you sells it.
   */
  askLevel: number | null;
}

const sameRank = (a: number | null | undefined, b: number | null | undefined) => (a ?? null) === (b ?? null);
type Stars = { amberStars?: number | null; cyanStars?: number | null };
/** Ayatan sculptures: a full one and an empty one are different listings. */
const sameStars = (a: Stars, b: Stars) => (a.amberStars ?? 0) === (b.amberStars ?? 0) && (a.cyanStars ?? 0) === (b.cyanStars ?? 0);
export const hasStars = (o: Stars) => (o.amberStars ?? 0) + (o.cyanStars ?? 0) > 0;

/**
 * Can this seller trade with me? Same platform, or both have cross-play on. Not platinum between
 * Switch and the other platforms: the game doesn't allow it, and a sale is items for platinum.
 */
export function canTrade(me: Me, user: BookUser): boolean {
  if (!me.platform || !user.platform) return true;
  if (user.platform === me.platform) return true;
  if (user.platform === "switch" || me.platform === "switch") return false;
  return user.crossplay === true && me.crossplay === true;
}

/**
 * The two ends of an order book for someone after the item: the highest buy order and the cheapest
 * sell order, among shown orders of players `me` can trade with who aren't offline, of one rank and
 * variant (null: any; an order without a rank counts as unranked, one without a variant as
 * `defaultSubtype`, the item's first). A sculpture's filled and empty copies count alike. Null for
 * an end nobody stands at. What the buy order form prices from, and what Browse market shows on an
 * item while no daily prices are loaded.
 */
export function bookEnds(book: BookOrder[], me: Me, want: { rank: number | null; subtype: string | null }, defaultSubtype: string | null = null): { topBuy: number | null; cheapestSell: number | null } {
  const same = (o: BookOrder) => o.visible && (want.rank == null || (o.rank ?? 0) === want.rank) && (want.subtype == null || (o.subtype ?? defaultSubtype) === want.subtype) && o.user.id !== me.id && canTrade(me, o.user) && o.user.status !== "offline";
  const buys = book.filter((o) => o.type === "buy" && same(o)).map((o) => o.platinum);
  const sells = book.filter((o) => o.type === "sell" && same(o)).map((o) => o.platinum);
  return { topBuy: buys.length ? Math.max(...buys) : null, cheapestSell: sells.length ? Math.min(...sells) : null };
}

/** `defaultSubtype`: on items with variants (Serration: regular/atragraph, relics: intact…radiant)
 * an order without a subtype counts as the first variant. `baitProofTarget`: the price to follow
 * is the second-lowest among sellers online or in game, one order each (core/drift.ts), never the
 * single lowest; with fewer than two of them there is none. */
export function competitor(order: Pick<MyOrder, "rank" | "subtype"> & Stars, book: BookOrder[], me: Me, defaultSubtype: string | null = null, baitProofTarget = false): Competitor {
  const mine = order.subtype ?? defaultSubtype;
  if (baitProofTarget) return baitProofCompetitor(order, book, me, defaultSubtype);
  const rivals = book
    .filter(
      (o) =>
        o.type === "sell" &&
        o.visible &&
        o.user.status === "ingame" &&
        o.user.id !== me.id &&
        sameRank(o.rank, order.rank) &&
        sameStars(o, order) &&
        (o.subtype ?? defaultSubtype) === mine &&
        canTrade(me, o.user),
    )
    .sort((a, b) => a.platinum - b.platinum);
  // One seller far under the next two, who agree: a forgotten or mistyped listing, not the market.
  const odd = rivals.length >= 3 && rivals[0].platinum * 3 < rivals[1].platinum && rivals[1].platinum - rivals[0].platinum >= 5 && rivals[2].platinum <= rivals[1].platinum * 1.5;
  const best = rivals[odd ? 1 : 0];
  const asks = book
    .filter((o) => o.type === "sell" && o.visible && o.user.id !== me.id && sameRank(o.rank, order.rank) && sameStars(o, order) && (o.subtype ?? defaultSubtype) === mine && canTrade(me, o.user))
    .map((o) => o.platinum)
    .sort((a, b) => a - b);
  return {
    price: best?.platinum ?? null,
    sellers: rivals.length,
    cheapest: best ? { name: best.user.ingameName, platinum: best.platinum } : null,
    lowest: rivals[0] ? { name: rivals[0].user.ingameName, platinum: rivals[0].platinum, perTrade: rivals[0].perTrade, cyanStars: rivals[0].cyanStars, amberStars: rivals[0].amberStars } : null,
    ladder: rivals.slice(odd ? 1 : 0, (odd ? 1 : 0) + 5).map((o) => o.platinum),
    askLevel: asks.length ? asks[asks.length < 3 ? asks.length - 1 : asks.length >> 1] : null,
  };
}

/** Sellers online or in game count for the bait-proof target. */
const reachable = (status: string | null) => status === "ingame" || status === "online";

function baitProofCompetitor(order: Pick<MyOrder, "rank" | "subtype"> & Stars, book: BookOrder[], me: Me, defaultSubtype: string | null): Competitor {
  const mine = order.subtype ?? defaultSubtype;
  const same = book.filter((o) => o.type === "sell" && o.visible && o.user.id !== me.id && sameRank(o.rank, order.rank) && sameStars(o, order) && (o.subtype ?? defaultSubtype) === mine && canTrade(me, o.user));
  // One order per seller (their cheapest): a seller can't make the target by listing twice.
  const each = new Map<string, BookOrder>();
  for (const o of same) {
    if (!reachable(o.user.status)) continue;
    const had = each.get(o.user.id);
    if (!had || o.platinum < had.platinum) each.set(o.user.id, o);
  }
  const rivals = [...each.values()].sort((a, b) => a.platinum - b.platinum);
  const price = baitProof(rivals.map((o) => o.platinum));
  const best = price == null ? null : rivals[1];
  const asks = same.map((o) => o.platinum).sort((a, b) => a - b);
  return {
    price,
    sellers: rivals.length,
    cheapest: best ? { name: best.user.ingameName, platinum: best.platinum } : null,
    lowest: rivals[0] ? { name: rivals[0].user.ingameName, platinum: rivals[0].platinum, perTrade: rivals[0].perTrade, cyanStars: rivals[0].cyanStars, amberStars: rivals[0].amberStars } : null,
    ladder: rivals.slice(1, 6).map((o) => o.platinum),
    askLevel: asks.length ? asks[asks.length < 3 ? asks.length - 1 : asks.length >> 1] : null,
  };
}

/**
 * What something is realistically worth now: what it sold for lately, but no more than what
 * sellers on the site ask (a few big sales can lift the recent price far above where the
 * market is: Axi Y2 sold at 100p twice while dozens ask 2p). Null when neither is known.
 */
export function marketValue(reference: number | null | undefined, comp: Pick<Competitor, "askLevel">): number | null {
  if (reference == null) return comp.askLevel;
  if (comp.askLevel == null) return reference;
  return Math.min(reference, comp.askLevel);
}

export interface Plan {
  target: number;
  change: boolean;
  /**
   * "median": everyone in game asks far more than it sells for, so it's priced at what it sells for.
   * "steady": repricing (`drift`) found a target too close to the price to be worth a change.
   * "crack": a relic worth more opened than it sells for (`crack`): its price stays as it is.
   * "no-sellers": no market price to follow, so the price stays; with `crack`, nothing at all is
   * known of what the relic sells for (`crack.sells` null).
   * "few-sellers": repricing (`drift`) would lower it with no daily price to go by (`reference`; a
   * revealed veiled riven's is only shown, farTooLow.ts) and fewer than three sellers online or in
   * game (DRIFT.sellersForMarket): too few to set it, so it stays.
   */
  reason: "match" | "floor" | "no-sellers" | "already" | "median" | "steady" | "crack" | "few-sellers";
  competitor: Competitor;
  floor: number;
  /** The part of `floor` that doesn't follow the market: yours (ducats included), the minimum, and a relic's crack value while it sells for more. */
  hard: number;
  /** A relic that sells for no more than it is worth opened, or whose price isn't known: its price follows neither. Absent otherwise. */
  crack?: CrackBeats;
  /** What it's realistically worth, as the floor and the far-above check went by. */
  value: number | null;
  /**
   * The reference is TennoScope's daily price and too old (FloorRule.referenceOld): the far-above
   * check didn't go by it, but by what stood in for it (askedValue, a relic's) or by nothing, when
   * the price follows the sellers. Absent otherwise.
   */
  referenceOld?: true;
  /**
   * With referenceOld, what the far-above check went by instead: a relic's ask level (what
   * sellers on the site ask now, Competitor.askLevel). Absent when nothing stood in for it.
   */
  askedValue?: number;
}

/** A relic whose crack value (`worth`) is no less than what it sells for. */
export interface CrackBeats {
  /** What one crack of it is worth. */
  worth: number;
  /** What it sells for now, in whole platinum: the market price, or less when it sold for less lately. Null when neither is known. */
  sells: number | null;
  /** `sells` is only what sellers ask: what it sold for lately isn't known, or is too old to go by. */
  asked: boolean;
}

export interface FloorRule {
  /** Your own minimum for this listing, if any. */
  floor: number | null;
  /**
   * What one crack of a relic is worth. While the relic sells for more, its price never goes to
   * that or under (aboveCrack). When it doesn't, nobody pays the crack value: it is no floor, and
   * the listing keeps its price but for a raise to the floor and minimum here (Plan.crack).
   */
  crack?: number | null;
  /** Never below this share of the item's daily market price (0–1). */
  minShare: number;
  /** The daily market price TennoScope downloaded, if known. */
  reference: number | null;
  /**
   * With no `reference`: a price the item is worth no less than (priceAtLeast). The share floor
   * goes by it, and nothing else does: it never sets a price.
   */
  atLeast?: number | null;
  /**
   * The reference is TennoScope's daily price and more than DAILY_PRICE_MAX_DAYS old
   * (dailyReferenceOld): it no longer sets the price when every seller asks more than twice it,
   * and the listing matches the sellers as if none were over-asked. The floors still go by it.
   */
  referenceOld?: boolean;
  /** The item's first variant, for orders that don't name one. */
  defaultSubtype?: string | null;
  /** Your minimum for anything you sell (Orders): never repriced below it. */
  min?: number;
  /**
   * Hold the reference to what sellers on the site ask (relics: a few lucky sales say little
   * about what one sells for now).
   */
  capByAsks?: boolean;
  /**
   * Repricing a listing (core/drift.ts): the target ignores bait (the second-lowest seller online
   * or in game; a raise goes no higher than the cheapest), and a change smaller than the dead
   * band isn't one. Off for new listings, which start at the cheapest in game.
   */
  drift?: boolean;
}

/** The lowest whole price that beats a crack worth `crack`. */
export const aboveCrack = (crack: number) => Math.floor(crack) + 1;

/** The floor a share of what something is worth makes: none (0) when that isn't known. */
export const shareFloor = (worth: number | null, share: number) => (worth != null ? Math.ceil(worth * share) : 0);

export function plan(order: MyOrder, book: BookOrder[], me: Me, rule: FloorRule): Plan {
  const comp = competitor(order, book, me, rule.defaultSubtype ?? null, !!rule.drift);
  // A market value that isn't a number (NaN, infinite) is no value: with it, no floor below would hold.
  const known = (v: number | null | undefined) => (v != null && Number.isFinite(v) ? v : null);
  const value = known(rule.capByAsks ? marketValue(known(rule.reference), comp) : rule.reference);
  const overRef = known(overAskedReference(value, comp, !!rule.referenceOld, !!rule.capByAsks));
  const marked = (p: Plan): Plan => (rule.referenceOld ? { ...p, referenceOld: true, ...(overRef != null ? { askedValue: overRef } : {}) } : p);
  // "Everyone asks too much" goes by the cheapest seller who can trade now, never the bait-proof
  // target: a cheap seller under twice what it sells for means it isn't over-asked.
  // An old daily price never sets the price this way (referenceOld): a relic goes by what sellers
  // on the site ask now, anything else matches the sellers (overAskedReference).
  const overAsks = comp.price == null ? null : overAsked(rule.drift ? (comp.lowest?.platinum ?? comp.price) : comp.price, overRef);
  // The hard floors (yours, which includes a prime's ducats, the minimum, and a relic's crack value
  // while it sells for more) stay put; the share of the market value moves with the asks, pass to pass.
  const yours = Math.max(1, rule.floor ?? 0, rule.min ?? 0);
  const worth = known(rule.crack);
  if (worth != null) {
    const prices = [overAsks ?? comp.price, overRef].filter((x): x is number => x != null);
    const sells = prices.length ? Math.max(1, Math.floor(Math.min(...prices))) : null;
    if (sells == null || sells <= worth) {
      const lift = order.platinum < yours;
      return marked({
        target: lift ? yours : order.platinum, change: lift, reason: lift ? "floor" : sells == null ? "no-sellers" : "crack", competitor: comp, floor: yours, hard: yours, value,
        crack: { worth, sells, asked: !!rule.referenceOld || known(rule.reference) == null },
      });
    }
  }
  const hard = Math.max(yours, worth != null ? aboveCrack(worth) : 0);
  const floor = Math.max(hard, shareFloor(value, rule.minShare), shareFloor(known(rule.atLeast), rule.minShare));
  // Nobody in game: the price stays, unless it's under the floor (you raised it since).
  if (comp.price == null) {
    if (order.platinum < floor) return marked({ target: floor, change: true, reason: "floor", competitor: comp, floor, hard, value });
    return marked({ target: order.platinum, change: false, reason: "no-sellers", competitor: comp, floor, hard, value });
  }
  let target = comp.price;
  if (!rule.drift && comp.lowest && comp.lowest.platinum !== comp.price && order.platinum > 0 && target > order.platinum) {
    // Skipping an odd cheap seller is there to keep you from following it down, never to raise you.
    target = order.platinum;
  }
  let reason: Plan["reason"] = "match";
  if (overAsks != null) {
    target = overAsks;
    reason = "median";
  }
  if (rule.drift && comp.lowest && order.platinum > 0 && target > order.platinum && comp.lowest.platinum < target) {
    // Ignoring the lowest seller keeps you from following bait down, never lifts you over them:
    // a raise goes no higher than the cheapest seller (and not at all while they're under you).
    target = Math.max(order.platinum, comp.lowest.platinum);
  }
  if (target < floor) {
    target = floor;
    reason = "floor";
  }
  if (target === order.platinum) reason = reason === "floor" ? "floor" : "already";
  // Checked after the floors: a listing on its floor never moves; one under a hard floor is raised
  // to it whatever the gap (it's never left broken to save a change); anything else moves only
  // past the dead band (a share floor that follows the asks would otherwise lift it 1p at a time).
  if (rule.drift && target !== order.platinum && order.platinum >= hard && !drifted(order.platinum, target)) {
    return marked({ target: order.platinum, change: false, reason: "steady", competitor: comp, floor, hard, value });
  }
  // With no daily price to check them by, one or two sellers are no market: repricing never lowers
  // a price to theirs, nor to a floor or an ask level on the way there. A raise still goes.
  if (rule.drift && target < order.platinum && !((known(rule.reference) ?? 0) > 0) && comp.sellers < DRIFT.sellersForMarket) {
    return marked({ target: order.platinum, change: false, reason: "few-sellers", competitor: comp, floor, hard, value });
  }
  return marked({ target, change: target !== order.platinum, reason, competitor: comp, floor, hard, value });
}

/**
 * Whether a relic is worth no less opened than it sells for, as repricing, Orders' row and the
 * listing form judge a listing of it: plan's own `crack`, by the sellers online or in game (`drift`)
 * and what sellers on the site ask (`capByAsks`), in whole platinum. For what would list a relic
 * that has no listing to plan yet (Sell spares, core/bulk.ts), so that nothing goes up which the
 * next check calls better opened. Undefined while it sells for more, and with no crack value.
 */
export function betterOpened(listing: Pick<MyOrder, "rank" | "subtype">, book: BookOrder[], me: Me, rule: Pick<FloorRule, "crack" | "reference" | "referenceOld" | "defaultSubtype">): CrackBeats | undefined {
  const probe: MyOrder = { id: "", itemId: "", type: "sell", platinum: 0, quantity: 1, rank: listing.rank, subtype: listing.subtype, visible: true, updatedAt: null };
  return plan(probe, book, me, { ...rule, floor: null, minShare: 0, capByAsks: true, drift: true }).crack;
}

/**
 * When everyone in game asks more than twice what something has sold for lately (a thin market:
 * a few sellers at 30p for a relic that goes for 4p), matching them means it never sells. Then
 * the price is what it sells for, rounded; null when matching the cheapest is fine.
 */
export const OVER_ASKED = 2;
/**
 * What the far-above check goes by: the market value; with the daily price too old
 * (dailyReferenceOld), only fresher data: a relic's ask level (what sellers on the site ask now,
 * as marketValue holds a relic to it), and nothing for anything else.
 */
export function overAskedReference(value: number | null, comp: Pick<Competitor, "askLevel">, referenceOld: boolean, capByAsks: boolean): number | null {
  if (!referenceOld) return value;
  return capByAsks ? comp.askLevel : null;
}
export function overAsked(cheapest: number, reference: number | null | undefined): number | null {
  return reference != null && reference > 0 && cheapest > reference * OVER_ASKED ? Math.max(1, Math.round(reference)) : null;
}

type Keyed = Pick<MyOrder, "itemId" | "rank" | "subtype"> & Stars;

/**
 * Stable key for per-listing settings (floor, paused, approved price, recent changes): item, rank
 * and subtype, and an Ayatan sculpture's stars when it has any ("ay|||2|2"). A filled sculpture is
 * a listing of its own; every other key, an empty sculpture's included, reads as it always has.
 */
export const listingKey = (o: Keyed) => `${o.itemId}|${o.rank ?? ""}|${o.subtype ?? ""}${hasStars(o) ? `|${o.amberStars ?? 0}|${o.cyanStars ?? 0}` : ""}`;

/** The same listing with its stars left out: the key a filled sculpture's settings were saved under before it had its own. */
const starless = <T extends Keyed>(o: T): T => (hasStars(o) ? { ...o, amberStars: null, cyanStars: null } : o);

/** The key Orders' Floor field saves a listing's floor under: its own, with its variant named (an unnamed one is the item's first). */
const typedKey = (o: Keyed, defaultSubtype: string | null) => listingKey({ ...o, subtype: o.subtype ?? defaultSubtype });

/**
 * The keys a listing's own floor may be saved under, the first that has one counting: its own key
 * with its variant named (warframe.market can leave an intact relic's unnamed: that is the item's
 * first); its key as the site gave it; the same with no variant at all (a floor saved for a
 * listing that named none, or by Sell spares, which every variant of the item falls back on); and
 * for a filled sculpture, the same keys without its stars (saved before a filled one was a
 * listing of its own).
 */
function floorKeys(o: Keyed, defaultSubtype: string | null): string[] {
  const keys = (x: Keyed) => [typedKey(x, defaultSubtype), listingKey(x), listingKey({ ...x, subtype: null })];
  return [...new Set([...keys(o), ...(hasStars(o) ? keys(starless(o)) : [])])];
}

/**
 * A floor typed here for a listing the site gives with no variant (an intact relic's, left
 * unnamed) is also written under the key with no variant, where older builds read that listing's
 * floor, when the one there is lower or missing. These two keys say so: `#raised` is the floor it
 * was raised to, `#before` the one it had (none when missing). Older builds keep them and read
 * neither.
 */
const raisedKey = (k: string) => `${k}#raised`;
const beforeKey = (k: string) => `${k}#before`;
/** The floor saved under `k`, as this build counts it: one raised for older builds counts as what it was before. */
function floorAt(floors: Readonly<Record<string, number>>, k: string): number | undefined {
  const raised = floors[raisedKey(k)];
  return raised != null && floors[k] === raised ? floors[beforeKey(k)] : floors[k];
}

/** The listing's own floor (Orders' Floor column), wherever it was saved; null when it has none. */
export function ownFloor(floors: Readonly<Record<string, number>>, o: Keyed, defaultSubtype: string | null): number | null {
  for (const k of floorKeys(o, defaultSubtype)) {
    const f = floorAt(floors, k);
    if (f != null) return f;
  }
  return null;
}

/**
 * The floor typed for this very listing, as Orders' Floor field shows it: one it only falls back on
 * (the empty sculpture's for a filled one, a relic's saved with no refinement, which the item's
 * other refinements fall back on too) isn't, since clearing the field doesn't take that one away;
 * the plan still counts it (ownFloor).
 */
export function typedFloor(floors: Readonly<Record<string, number>>, o: Keyed, defaultSubtype: string | null): number | null {
  return floors[typedKey(o, defaultSubtype)] ?? null;
}

/**
 * What Orders' Floor field makes of `typed`: a floor (whole platinum, a fraction rounded up, so it
 * is never under what was typed), null to clear it (the box emptied: the automatic floor), "over"
 * when it is above `max`, which the field refuses rather than save a floor the next start would
 * not keep, or "keep" for what is no floor: 0 or less, or what the browser couldn't read as a
 * number (`badInput`: it then gives an empty value, which isn't an emptied box).
 */
export function floorTyped(typed: string, max: number, badInput = false): number | null | "over" | "keep" {
  if (badInput) return "keep";
  if (!typed.trim()) return null;
  const x = Number(typed);
  if (!Number.isFinite(x) || x <= 0) return "keep";
  const n = Math.ceil(x);
  return n > max ? "over" : n;
}

/**
 * The floors with this listing's own floor set to `floor` (null clears it), under its own key with
 * its variant named. Every other floor stays: the one saved with no variant, which the item's other
 * variants fall back on (a relic's other refinements), and the empty sculpture's a filled one fell
 * back on. The one typed counts first for this listing (ownFloor).
 */
export function withOwnFloor(floors: Readonly<Record<string, number>>, o: Keyed, defaultSubtype: string | null, floor: number | null): Record<string, number> {
  const out = { ...floors };
  const key = typedKey(o, defaultSubtype);
  delete out[key];
  const bare = listingKey({ ...o, subtype: null });
  if (defaultSubtype != null && bare !== key && (o.subtype ?? defaultSubtype) === defaultSubtype) {
    // The item's first variant: a raise of the floor with no variant made for it before goes back
    // to what that floor was (unless it was changed since, by an older build).
    const raised = out[raisedKey(bare)];
    if (raised != null) {
      if (out[bare] === raised) {
        const before = out[beforeKey(bare)];
        if (before != null) out[bare] = before;
        else delete out[bare];
      }
      delete out[raisedKey(bare)];
      delete out[beforeKey(bare)];
    }
    // Typed on a row the site gives with no variant: older builds read its floor with no variant,
    // so that one is raised to it when lower or missing (this build still counts what it was).
    const had = out[bare];
    if (floor != null && o.subtype == null && (had == null || had < floor)) {
      if (had != null) out[beforeKey(bare)] = had;
      out[bare] = floor;
      out[raisedKey(bare)] = floor;
    }
  }
  if (floor != null) out[key] = floor;
  return out;
}

/** Whether the player set this listing to be left alone; a filled sculpture also by a pause saved before it had its own key. */
export function isPaused(paused: Readonly<Record<string, boolean>>, o: Keyed): boolean {
  const own = paused[listingKey(o)];
  return own ?? (hasStars(o) ? paused[listingKey(starless(o))] === true : false);
}

// ---------------------------------------------------------------- matching to your collection

export interface MarketIndex {
  byId: Map<string, MarketItem>;
  byGameRef: Map<string, MarketItem>;
  byName: Map<string, MarketItem>;
}

export function indexItems(items: MarketItem[]): MarketIndex {
  const byId = new Map<string, MarketItem>();
  const byGameRef = new Map<string, MarketItem>();
  const byName = new Map<string, MarketItem>();
  for (const it of items) {
    byId.set(it.id, it);
    if (it.gameRef) byGameRef.set(it.gameRef, it);
    if (it.name) byName.set(it.name.toLowerCase(), it);
  }
  return { byId, byGameRef, byName };
}

/**
 * The market listing for something in your collection: by game path first, then by name. Two that
 * share a path (the Prisma Shade and its set) are told apart by the name.
 */
export function findItem(idx: MarketIndex, name: string, unique?: string | null): MarketItem | null {
  const named = idx.byName.get(name.toLowerCase()) ?? null;
  if (unique) {
    const hit = idx.byGameRef.get(baseId(unique));
    if (hit) return named?.gameRef === hit.gameRef ? named : hit;
  }
  return named;
}

/**
 * The listing's reference is TennoScope's daily price and too old to set a price on its own
 * (timers.ts › dailyPricesTooOld): FloorRule.referenceOld, and a cheap buy's usual price (deals.ts).
 * A relic goes by the day its own price is of (Model.relicPriceDate): a price carried from an
 * earlier file is as old as that file, and one from MyOrbiter's own read of what it sold for is
 * never counted old here. `subtype` is the relic's refinement, as referencePrice reads it.
 */
export function dailyReferenceOld(m: Pick<Model, "priceDate"> & Partial<Pick<Model, "relicPriceDate">>, item: Pick<MarketItem, "tags" | "name">, now = Date.now(), subtype: string | null = null): boolean {
  if (!item.tags?.includes("relic")) return dailyPricesTooOld(m.priceDate, now);
  const base = item.name.replace(/ Relic$/, "");
  const day = m.relicPriceDate?.(base, subtype ? subtype.charAt(0).toUpperCase() + subtype.slice(1) : undefined) ?? null;
  return dailyPricesTooOld(day, now);
}

/** Whether this is the built one of a part sold both built and as a blueprint; no variant named is the item's first. */
const builtBesideBlueprint = (item: Pick<MarketItem, "subtypes">, subtype: string | null) => (subtype ?? item.subtypes?.[0]) === "crafted" && !!item.subtypes?.includes("blueprint");

/**
 * What a built part listed first, before its blueprint, is worth at least: the item's one daily
 * price, which is the cheaper one's. Its share floor went by that figure when it was read as the
 * built one's price, and still does (FloorRule.atLeast), so no price goes lower for not knowing
 * the built one's. Null for anything else: its daily price is its own (referencePrice), or it had none.
 */
export function priceAtLeast(m: Pick<Model, "price">, item: Pick<MarketItem, "name" | "subtypes">, subtype: string | null = null): number | null {
  return item.subtypes?.[0] === "crafted" && builtBesideBlueprint(item, subtype) ? m.price(item.name) : null;
}

/** TennoScope's daily price for a listing, by rank when the item has ranks, by refinement for relics. */
export function referencePrice(m: Pick<Model, "price" | "priceMax" | "relicPrice">, item: Pick<MarketItem, "name" | "maxRank" | "subtypes" | "tags">, rank: number | null, subtype: string | null = null): number | null {
  if (item.tags?.includes("relic")) {
    const base = item.name.replace(/ Relic$/, "");
    // By refinement: "radiant" → "Radiant"; none named is intact.
    return subtype ? m.relicPrice(base, subtype.charAt(0).toUpperCase() + subtype.slice(1)) : m.relicPrice(base);
  }
  // The daily prices are for an item's first variant: a regular Serration, not an atragraph one,
  // a small fish, a blueprint. Another variant has none.
  const def = item.subtypes?.[0] ?? null;
  if (subtype && def && subtype !== def) return null;
  // A part sold both built and as a blueprint has one figure, the cheaper one's: never the built one's price.
  if (builtBesideBlueprint(item, subtype)) return null;
  // Ranked items: the daily prices are for unranked and maxed copies only. A copy in between (a
  // rank-9 Cutting Edge) has no reference, and a maxed one without a maxed price none either:
  // the unranked price would drag the listing down to a few platinum.
  if (item.maxRank != null && (rank ?? 0) > 0) return rank! >= item.maxRank ? m.priceMax(item.name) : null;
  return m.price(item.name);
}

/**
 * Items warframe.market sells both as the blueprint and built (Ambassador and Ghoulsaw parts, Cinta
 * blueprints): the game holds the two under paths that differ by a trailing "Blueprint". The
 * market's path is either one.
 */
export function craftVariants(item: MarketItem): { crafted: string; blueprint: string } | null {
  if (!item.gameRef || item.tags?.includes("set") || !item.subtypes?.includes("blueprint") || !item.subtypes.includes("crafted")) return null;
  const crafted = item.gameRef.replace(/Blueprint$/, "");
  return { crafted, blueprint: `${crafted}Blueprint` };
}

/** The market item a held blueprint or built part sells as, and which of its two variants it is. */
export function craftVariantOf(idx: MarketIndex, unique: string): { item: MarketItem; subtype: "blueprint" | "crafted" } | null {
  const u = baseId(unique);
  const crafted = u.replace(/Blueprint$/, "");
  const item = idx.byGameRef.get(crafted) ?? idx.byGameRef.get(`${crafted}Blueprint`);
  if (!item || !craftVariants(item)) return null;
  return { item, subtype: u === crafted ? "crafted" : "blueprint" };
}

const REFINEMENT_SUBTYPE: Record<string, string> = { Bronze: "intact", Silver: "exceptional", Gold: "flawless", Platinum: "radiant" };

/**
 * How many of what a listing sells you hold: same rank (for ranked items) and same variant, and of
 * a weapon traded whole (a Prisma) only the copies that may be never used (usedCopy.ts).
 * Null when MyOrbiter can't tell (an item TennoScope doesn't track, a set whose parts it doesn't
 * know, a kind the last read looks to have missed): callers leave such a listing alone rather
 * than treat it as "you hold none".
 */
export function heldFor(m: Model, item: MarketItem, o: { rank: number | null; subtype: string | null } & Stars): number | null {
  return readDoubt(m, item) ? null : countHeld(m, item, o);
}

/**
 * The same as the last read has it, a read that looks incomplete too (readKinds.ts): for the last
 * check before a listing (listGuard.ts), which must never let more go for not knowing.
 */
export function countHeld(m: Model, item: MarketItem, o: { rank: number | null; subtype: string | null } & Stars): number | null {
  const def = item.subtypes?.[0] ?? null;
  // Your inventory tells relic refinements apart, not other variants (an atragraph Serration, a
  // large fish, a crafted item): for any but the first, what you hold is unknown, not none.
  if (!item.tags?.includes("relic") && !craftVariants(item) && (o.subtype ?? def) !== def) return null;
  // Nor which of your sculptures have stars in.
  if (hasStars(o)) return null;
  const held = holdings(m, item);
  if (!held) {
    // A set of gear traded whole (Prisma Shade's): no more than the copies of each part that may be never used make.
    const whole = wholeSetsFree(m, item);
    if (whole) return whole.free;
    const set = item.tags?.includes("set") ? usedOf(m, item) : null;
    return set ? set.held - set.used : null;
  }
  const count = held
    .filter((h) => (item.maxRank == null || (h.rank ?? 0) === (o.rank ?? 0)) && (h.subtype ?? def) === (o.subtype ?? def))
    .reduce((n, h) => n + h.count, 0);
  // A weapon traded whole is traded only while never used: a copy surely used can't be handed over.
  return Math.max(0, count - (usedOf(m, item)?.used ?? 0));
}

/**
 * Listings for more than you can deliver now (as of the last inventory read): sold or used in game. Split
 * as every page counts them: `shown`, which a buyer can find and be let down by (Home, the sidebar's
 * badge, Orders' figure), and `hidden`, which nobody can buy but still ask "Sold?" on Orders. A
 * listing whose holding can't be told (`held` gives null) is neither, nor is a buy order.
 */
export function overListed<T extends { visible: boolean; quantity: number; type?: string }>(orders: readonly T[], held: (o: T) => number | null): { shown: T[]; hidden: T[] } {
  const shown: T[] = [];
  const hidden: T[] = [];
  for (const o of orders) {
    if (o.type === "buy") continue;
    const n = held(o);
    if (n == null || n >= o.quantity) continue;
    (o.visible ? shown : hidden).push(o);
  }
  return { shown, hidden };
}

type Holding = { rank: number | null; subtype: string | null; count: number };

/** What you hold of a market item, by rank and variant; [] when you hold none; null when unknown. */
export function holdings(m: Model, item: MarketItem): Holding[] | null {
  // No inventory read at all (a console player, a Mac, TennoScope not set up yet): what you hold
  // is unknown, not none, so no listing is flagged or taken down for it.
  if (!m.observedAt && m.inventoryByBase.size === 0) return null;
  // Relics: the market lists one item per relic with refinements as subtypes; your inventory
  // has one entry per refinement (…Bronze … …Platinum).
  if (item.gameRef && item.tags?.includes("relic")) {
    const out: Holding[] = [];
    for (const [suffix, subtype] of Object.entries(REFINEMENT_SUBTYPE)) {
      let count = (m.inventoryByBase.get(item.gameRef + suffix) ?? []).reduce((n, r) => n + r.quantity, 0);
      // A relic with no refinements (Requiem Eterna, …T5VoidProjectionImmortalOmniA) is held under
      // its bare path: intact.
      if (suffix === "Bronze") count += (m.inventoryByBase.get(item.gameRef) ?? []).reduce((n, r) => n + r.quantity, 0);
      if (count > 0) out.push({ rank: null, subtype, count });
    }
    return out;
  }
  // Imprints share the companion's path, but what you sell is the imprint, not your pet: count the
  // imprints TennoScope passed, and say unknown before it has passed any.
  if (item.tags?.includes("imprint")) {
    if (!m.imprints || !item.gameRef) return null;
    const count = m.imprints.get(item.gameRef) ?? 0;
    return count ? [{ rank: null, subtype: null, count }] : [];
  }
  // Sets share the built item's path; what you can sell is complete sets of parts, not the item.
  // A set whose parts MyOrbiter doesn't know (newest Prime Access, cosmetics) can't be counted.
  if (item.tags?.includes("set")) {
    const parts = item.gameRef ? m.partsByParent.get(item.gameRef) : undefined;
    // Sets that aren't prime (Mandonel, Lato Vandal…): their blueprint and parts, from the recipe.
    const gear = !parts?.length && item.gameRef ? gearSetParts(m, item.gameRef) : null;
    if (!parts?.length && !gear) return null;
    const sets = parts?.length
      ? Math.min(...parts.map((p) => Math.floor((m.ownedPartQty.get(p.fullName) ?? 0) / p.required)))
      : Math.min(...gear!.map((p) => Math.floor(heldCount(m, p.unique) / p.required)));
    return sets > 0 ? [{ rank: null, subtype: null, count: sets }] : [];
  }
  // Sold as the blueprint or built: each counted under its own path.
  const variants = craftVariants(item);
  if (variants) {
    const out: Holding[] = [];
    for (const subtype of ["blueprint", "crafted"] as const) {
      const count = heldCount(m, variants[subtype]);
      if (count > 0) out.push({ rank: null, subtype, count });
    }
    return out;
  }
  // Veiled rivens: warframe.market files them under the unveiled riven's path, but what you hold
  // veiled is the game's …/Randomized/Raw… item of the same name.
  if (/ \(Veiled\)$/.test(item.name)) {
    const count = (m.inventoryByName.get(item.name.replace(/ \(Veiled\)$/, "")) ?? []).filter((r) => /\/Randomized\/Raw/.test(r.item_id)).reduce((n, r) => n + r.quantity, 0);
    return count ? [{ rank: null, subtype: null, count }] : [];
  }
  // By path, else by name (some mods' paths differ: …SPMod in the game, …SPSubMod on the market).
  let rows = item.gameRef ? (m.inventoryByBase.get(item.gameRef) ?? []) : [];
  if (!rows.length && !m.partByName.has(item.name)) rows = m.inventoryByName.get(item.name) ?? [];
  if (rows.length) {
    const byRank = new Map<number | null, number>();
    for (const r of rows) {
      const rank = item.maxRank != null ? (r.rank ?? 0) : null;
      byRank.set(rank, (byRank.get(rank) ?? 0) + r.quantity);
    }
    // Arcanes: every whole maxed one your copies make counts as held at max rank, fused or not
    // (you fuse them in game before the trade). 43 copies of a 21-copy arcane hold two.
    if (item.maxRank && item.tags?.includes("arcane_enhancement")) {
      const copies = (rank: number) => ((rank + 1) * (rank + 2)) / 2;
      const total = rows.reduce((n, r) => n + r.quantity * copies(r.rank ?? 0), 0);
      const sets = Math.floor(total / copies(item.maxRank));
      if (sets > (byRank.get(item.maxRank) ?? 0)) byRank.set(item.maxRank, sets);
    }
    return [...byRank.entries()].filter(([, c]) => c > 0).map(([rank, count]) => ({ rank, subtype: null, count }));
  }
  // Prime parts are matched by name (their inventory path can differ from the market's).
  if (m.partByName.has(item.name)) {
    const parts = m.ownedPartQty.get(item.name) ?? 0;
    return parts ? [{ rank: null, subtype: null, count: parts }] : [];
  }
  // Something the catalog knows and you don't hold: none. Anything else: MyOrbiter can't tell.
  if ((item.gameRef && m.catalogByUnique.has(item.gameRef)) || m.catalogNames.has(item.name)) return [];
  return null;
}

// ------------------------------------------------------------ the sales log

/** What of the model a sale's median needs. */
type SalePrices = Pick<Model, "price" | "priceMax" | "relicPrice" | "catalogByUnique">;
/** What of a sale says which copy was sold. */
type SoldCopy = Pick<Sale, "item" | "rank" | "subtype" | "stars" | "median" | "medianRank" | "medianSubtype">;

/**
 * The variant a listing's sale is logged with: the listing's own (a relic's refinement, a mod's or a
 * fish's variant); a relic listed without one is intact. Undefined for a listing without variants.
 */
export const listedVariant = (item: Pick<MarketItem, "tags"> | null | undefined, order: Pick<MyOrder, "subtype">): string | undefined => order.subtype ?? (item?.tags?.includes("relic") ? "intact" : undefined);

/** An Ayatan sculpture, by its tag, or by its name before warframe.market's list is in. */
export const isSculpture = (it: Pick<MarketItem, "name" | "tags">) => !!it.tags?.includes("ayatan_sculpture") || /^Ayatan .+ Sculpture$/.test(it.name);

/**
 * Whether a sale's item comes in variants (regular or atragraph, the blueprint or built, a fish's
 * size) and which one sold wasn't logged: the daily price is the first one's only. A veiled riven's
 * two aren't meant: both go by the one price (soldVariant). A relic's
 * refinements are asked for on their own, so that they are before the item list is in too.
 */
const variantUnknown = (it: Pick<MarketItem, "name" | "subtypes">, s: Pick<Sale, "subtype">) => !s.subtype && (it.subtypes?.length ?? 0) > 1 && !isVeiledRiven(it.name);

/**
 * The variant a daily price is shown by, beside a sale (Sales) and beside a listing (Orders,
 * farTooLow.ts › usualPrice). A veiled riven's (its challenge unrevealed or revealed) never counts:
 * the price file has one figure for the two, the cheaper one's. Repricing and the floors don't read
 * it: they go by referencePrice with the listing's own variant.
 */
export const pricedVariant = (it: Pick<MarketItem, "name">, subtype: string | null): string | null => (isVeiledRiven(it.name) ? null : subtype);

/**
 * The variant a sale's daily price is looked up by (pricedVariant), null when none was logged: a
 * trade in the game log doesn't say which it was.
 */
const soldVariant = (it: Pick<MarketItem, "name">, s: Pick<Sale, "subtype">): string | null => pricedVariant(it, s.subtype ?? null);

/** Each name's maximum rank in the catalog (several entries of one name: the highest, the one that trades). */
const catalogRanks = new WeakMap<Model["catalogByUnique"], Map<string, number>>();
function maxRankOf(m: SalePrices, name: string): number | null {
  let ranks = catalogRanks.get(m.catalogByUnique);
  if (!ranks) {
    ranks = new Map();
    for (const c of m.catalogByUnique.values()) if ((c.maxRank ?? 0) > (ranks.get(c.name) ?? 0)) ranks.set(c.name, c.maxRank!);
    catalogRanks.set(m.catalogByUnique, ranks);
  }
  return ranks.get(name) ?? null;
}

/** The market item a sale is of; before warframe.market's list is in, what its name and the catalog tell of it. */
function soldItem(m: SalePrices, idx: MarketIndex, s: SoldCopy): Pick<MarketItem, "name" | "maxRank" | "subtypes" | "tags"> {
  const name = tradedName(s.item, s.rank);
  return findItem(idx, name) ?? { name, maxRank: maxRankOf(m, name), subtypes: null, tags: / Relic$/.test(name) ? ["relic"] : [] };
}

/**
 * The daily price a sale is compared with: that of the refinement and the rank sold, as the
 * listings are priced (referencePrice). Null when there is none: a relic whose refinement wasn't
 * logged or has no price, a copy between unranked and maxed, a maxed one with no maxed price, a
 * rank with no maximum known, another variant than the one the daily prices are for or one that
 * wasn't logged, a sculpture not known to be empty.
 */
export function saleMedian(m: SalePrices, idx: MarketIndex, s: SoldCopy): number | null {
  const it = soldItem(m, idx, s);
  const relic = !!it.tags?.includes("relic");
  if (relic && !s.subtype) return null;
  if (isSculpture(it) && s.stars !== false) return null;
  if (variantUnknown(it, s)) return null;
  if ((s.rank ?? 0) > 0 && it.maxRank == null) return null;
  // A variant named, and not known which one the daily prices are for.
  const variant = soldVariant(it, s);
  if (!relic && variant && !it.subtypes?.length) return null;
  return referencePrice(m, it, s.rank, variant);
}

/** `s` with today's median kept on it, and the rank and the refinement or variant that is for when it was sold with one; `s` itself when it has none. */
export function keepMedian(m: SalePrices, idx: MarketIndex, s: Sale): Sale {
  const v = saleMedian(m, idx, s);
  if (v == null) return s;
  return { ...s, median: Math.round(v * 10) / 10, ...((s.rank ?? 0) > 0 ? { medianRank: s.rank! } : {}), ...(s.subtype ? { medianSubtype: s.subtype } : {}) };
}

/**
 * Whether the median kept with a sale may be another refinement's or variant's than the one sold.
 * Versions that didn't keep which it is for filled in the intact relic's price or the first
 * variant's, so one with nothing beside it counts for those two only.
 */
function otherVariantsMedian(it: Pick<MarketItem, "name" | "tags" | "subtypes">, s: SoldCopy): boolean {
  const sold = soldVariant(it, s);
  if (!sold) return false;
  return sold !== (s.medianSubtype ?? (it.tags?.includes("relic") ? "intact" : it.subtypes?.[0]));
}

/**
 * Whether the median kept with a sale may be another copy's: older versions kept the intact price
 * for any relic, the first variant's for any other item sold in them, the empty one's for a
 * sculpture with stars in, the maxed price for any rank, and the unranked one for a maxed copy with
 * no maxed price. A ranked copy's counts only with the rank it is for kept beside it, a refined
 * relic's or another variant's only with that one beside it (otherVariantsMedian).
 */
const doubtfulMedian = (it: Pick<MarketItem, "name" | "tags" | "subtypes">, s: SoldCopy) => ((s.rank ?? 0) > 0 && s.medianRank !== s.rank) || (!!it.tags?.includes("relic") && !s.subtype) || (isSculpture(it) && s.stars !== false) || variantUnknown(it, s) || otherVariantsMedian(it, s);

/**
 * The median Sales shows beside a sale: the one kept when it sold, today's (saleMedian) when none
 * was, and none when the one kept may be another copy's (doubtfulMedian).
 */
export function saleMarket(m: SalePrices, idx: MarketIndex, s: SoldCopy): number | null {
  if (s.median == null) return saleMedian(m, idx, s);
  return doubtfulMedian(soldItem(m, idx, s), s) ? null : s.median;
}

/**
 * Why a sale has no median beside it (saleMarket gave none). A sale logged from a trade in the
 * game's log, or matched to one (`trade`), has no variant from it, also when the trade closed a
 * listing that names one: the log doesn't say which was traded, and the listing's isn't taken for
 * it, while Sold on that listing logs the listing's (marketStore › saleOf).
 */
export function noMedianWhy(m: SalePrices, idx: MarketIndex, s: SoldCopy & Pick<Sale, "trade">): string {
  const it = soldItem(m, idx, s);
  if (it.tags?.includes("relic") && !s.subtype) return "Its refinement wasn't logged, so there's no price to compare with.";
  if (variantUnknown(it, s)) return `It comes in variants (${it.subtypes!.join(", ")}), and ${s.trade != null ? "the game's log doesn't say which one was traded" : "which one sold wasn't logged"}, so there's no price to compare with.`;
  if ((s.rank ?? 0) > 0 && it.maxRank != null && s.rank! < it.maxRank) return `Rank ${s.rank} of ${it.maxRank}: only unranked and maxed copies have a daily price.`;
  if (isSculpture(it) && s.stars) return "The daily price is for an empty one, and this one had stars in.";
  if (isSculpture(it) && s.stars == null) return "The daily price is for an empty one, and whether this one had stars in it wasn't logged.";
  if ((s.rank ?? 0) > 0 && s.median != null && s.medianRank !== s.rank) return "The daily price an older version kept with it may be the unranked one's, so it isn't shown.";
  if (s.median != null && otherVariantsMedian(it, s)) return `The daily price an older version kept with it may be another ${it.tags?.includes("relic") ? "refinement" : "variant"}'s, so it isn't shown.`;
  const variant = soldVariant(it, s);
  if (variant) return `No daily price for ${/^[aeiou]/i.test(variant) ? "an" : "a"} ${variant} one.`;
  return "No daily price known for it.";
}

/** A sale for less than this share of its median is marked "under". */
export const UNDER_MEDIAN = 0.8;

/**
 * What each sale in `sales` made and its median's worth (`medianOf`), by the copies that have one.
 * One trade's records of the same item, rank and refinement are one sale (oneSaleKey).
 */
function wholeSales(sales: readonly Sale[], medianOf: (s: Sale) => number | null): Map<string | Sale, { got: number; ref: number }> {
  const whole = new Map<string | Sale, { got: number; ref: number }>();
  for (const s of sales) {
    const key = oneSaleKey(s) ?? s;
    const one = whole.get(key) ?? { got: 0, ref: 0 };
    whole.set(key, one);
    const median = medianOf(s);
    if (!median) continue;
    one.got += s.platinum * s.quantity;
    one.ref += median * s.quantity;
  }
  return whole;
}

/**
 * Which records of `sales` the log marks under: for under UNDER_MEDIAN of their median, their whole
 * sale too (wholeSales), so no row is marked where monthVsMedian counts no sale.
 */
export function underDaily(sales: readonly Sale[], medianOf: (s: Sale) => number | null): (s: Sale) => boolean {
  const whole = wholeSales(sales, medianOf);
  return (s) => {
    const median = medianOf(s);
    if (!median || s.platinum / median >= UNDER_MEDIAN) return false;
    const key = oneSaleKey(s);
    const one = key == null ? null : whole.get(key);
    return !one || one.got / one.ref < UNDER_MEDIAN;
  };
}

/**
 * What `sales` made as a share of their medians (`medianOf`; null when none has one), how many went
 * for under UNDER_MEDIAN of theirs, and how many have no median and are left out of both. A sale
 * is judged whole (wholeSales), by its copies that have a median.
 */
export function monthVsMedian(sales: readonly Sale[], medianOf: (s: Sale) => number | null): { share: number | null; under: number; without: number } {
  const each = [...wholeSales(sales, medianOf).values()];
  const got = each.reduce((n, x) => n + x.got, 0);
  const ref = each.reduce((n, x) => n + x.ref, 0);
  return { share: ref ? got / ref : null, under: each.filter((x) => x.ref && x.got / x.ref < UNDER_MEDIAN).length, without: each.filter((x) => !x.ref).length };
}

/** The item name you typed, spelled the way MyOrbiter knows it (any case), or null when it doesn't know it. */
export function knownName(names: readonly string[], typed: string): string | null {
  const t = typed.trim().toLowerCase();
  return t ? (names.find((n) => n.toLowerCase() === t) ?? null) : null;
}

/** What the names in the trade history stand for (core/trades.ts › tradeReading). */
export interface TradeReading {
  /** A line's name without its refinement ("Axi A1 Relic [Radiant]"), and the refinement. */
  split: (name: string) => { name: string; subtype: string | null };
  /** A set's parts as the game's trades name them, and how many of each it takes; null for anything else. */
  setParts: (name: string) => { name: string; required: number }[] | null;
}

/** How far apart a sale logged by hand and an unclaimed sale trade of the same item can be and still be one sale. */
export const HAND_SALE_MS = 24 * 3_600_000;

/**
 * The sales whose platinum a sale trade from the game log counts already, so revenue doesn't
 * count them twice, with how many of each sale's copies it counts. A sale a trade logged (or
 * matched) names it in `trade`: all of it. One logged by hand pairs with the lines of sale
 * trades, within a day, of the same item at the same rank (mayBeSale, as the trade marking
 * asks it) in trades no sale names, nearest first, for as many copies as both still have
 * (copiesInCommon). A set's sale takes its parts from one trade's lines, as the game lists them.
 * Each line's copies and each sale's copies are counted once, as parts or as a set; the
 * hand-logged sale's copies no line takes are sales of their own. `read`: what the lines' names
 * stand for (core/trades.ts › tradeReading); without it, names are taken as logged.
 */
export function salesCoveredByTrades(sales: readonly Sale[], saleTrades: readonly TradeLogEntry[], read: TradeReading | null = null): Map<Sale, number> {
  const out = new Map<Sale, number>();
  const keys = new Set(saleTrades.map((t) => t.key));
  const used = new Set<string>();
  for (const s of sales) {
    if (s.trade == null) continue;
    used.add(s.trade);
    if (keys.has(s.trade)) out.set(s, s.quantity);
  }
  // Every trade no sale names, its lines with the copies they have left to cover.
  const open = saleTrades
    .filter((t) => !used.has(t.key))
    .map((t) => ({ t, lines: t.offered.map((x) => ({ ...(read?.split(x.name) ?? { name: x.name, subtype: null }), rank: x.rank, left: x.count })) }));
  // A sale and what of one trade it may be: the copies of it still there, and how to take some.
  const pairs: { s: Sale; gap: number; sure: number; left: () => number; take: (n: number) => void }[] = [];
  for (const s of sales) {
    if (s.trade != null) continue;
    const parts = s.rank ? null : (read?.setParts(s.item) ?? null);
    for (const { t, lines } of open) {
      const gap = Math.abs(t.at - s.at);
      if (gap >= HAND_SALE_MS) continue;
      // Pushed after the whole set below: a set takes all its parts first, one part alone only when the trade names no more.
      const byLine = () => {
        for (const line of lines) if (mayBeSale(s, line satisfies TradedLine)) pairs.push({ s, gap, sure: Number(sameVariant(s, line)), left: () => line.left, take: (n) => (line.left -= n) });
      };
      if (!parts?.length) {
        byLine();
        continue;
      }
      const of = (part: string) => lines.filter((x) => x.rank == null && x.name === part);
      const sets = () => Math.min(...parts.map((p) => Math.floor(of(p.name).reduce((n, x) => n + x.left, 0) / p.required)));
      const takeSets = (n: number) => {
        for (const p of parts) {
          let need = n * p.required;
          for (const x of of(p.name)) {
            const k = Math.min(need, x.left);
            x.left -= k;
            need -= k;
          }
        }
      };
      if (sets() > 0) pairs.push({ s, gap, sure: 0, left: sets, take: takeSets });
      byLine();
    }
  }
  // Nearest first (of one trade's lines, the one that names the sale's refinement first), each pair
  // takes the copies both still have: a hand-logged sale of 2 can be one copy of each of two
  // trades, as the trade marking splits it (placeTradeLine).
  for (const p of pairs.sort((a, b) => a.gap - b.gap || b.sure - a.sure)) {
    const had = out.get(p.s) ?? 0;
    const n = copiesInCommon({ quantity: p.s.quantity - had }, { count: p.left() });
    if (!n) continue;
    out.set(p.s, had + n);
    p.take(n);
  }
  return out;
}

/**
 * Your listings as trade chat lines: "WTS [Arcane Reaper] R0 30p [Serration] 9p", dearest first,
 * each line within the chat's length, for posting in game alongside warframe.market.
 */
export function wtsLines(listings: { name: string; rank: number | null; platinum: number }[], max = 180): string[] {
  const items = [...listings].sort((a, b) => b.platinum - a.platinum).map((l) => `[${l.name}]${l.rank != null ? ` R${l.rank}` : ""} ${l.platinum}p`);
  const lines: string[] = [];
  let line = "WTS";
  for (const it of items) {
    if (line.length + 1 + it.length > max && line !== "WTS") {
      lines.push(line);
      line = "WTS";
    }
    line += ` ${it}`;
  }
  if (line !== "WTS") lines.push(line);
  return lines;
}
