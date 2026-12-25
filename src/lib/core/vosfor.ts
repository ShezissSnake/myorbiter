// Arcane Dissolution: Loid turns arcanes into Vosfor, and sells packs of three random arcanes from
// a collection for 200 Vosfor. For each spare arcane: sell it, or dissolve it for packs?
// The yields and pack contents come from the wiki: public/data/wiki/vosfor.json, under the wiki's
// licence (CC BY-NC-SA 3.0), shipped beside the app and read at start (wikiData.ts), never compiled
// in. Until it's read there's nothing to dissolve into: no yields, no packs.
import { wikiData, wikiGeneration } from "./wikiData";
import type { Model } from "./model";
import { copiesForRank, type ArcaneRow } from "./views";
import { arcaneShort, keptUntilRank } from "./tradeRules";

interface Pool {
  rarity: string;
  chance: number;
  arcanes: string[];
}
interface Pack {
  name: string;
  vosfor: number;
  credits: number;
  arcanesPerPack: number;
  pools: Pool[];
}
type VosforData = { yield: Record<string, number>; packs: Pack[] };
const NONE: VosforData = { yield: {}, packs: [] };
const vosforData = (): VosforData => (wikiData()?.vosfor as VosforData | undefined) ?? NONE;

/**
 * An arcane that trades fewer times a day than this doesn't count as sellable when weighing
 * selling against dissolving: not as a sale (it's dissolved), and not toward what a pack is worth
 * at market prices (you couldn't sell what it gives you).
 */
export const SELLS_DAILY = 5;

let collectionsMemo: { gen: number; list: { name: string; arcanes: Set<string> }[] } | null = null;
/** Loid's collections ("Eidolon", "Duviri"…), each with the arcanes its packs can hold. */
export function collections(): { name: string; arcanes: Set<string> }[] {
  if (collectionsMemo?.gen !== wikiGeneration())
    collectionsMemo = {
      gen: wikiGeneration(),
      list: vosforData().packs.map((p) => ({
        name: p.name.replace(/ Arcane Collection$/, ""),
        arcanes: new Set(p.pools.flatMap((pool) => pool.arcanes)),
      })),
    };
  return collectionsMemo.list;
}

/** Vosfor for dissolving one unranked copy, or null if it can't be dissolved. */
export const vosforYield = (name: string): number | null => vosforData().yield[name] ?? null;

export const VOSFOR_UNIQUE = "/Lotus/Types/Items/MiscItems/DistillPoints";
export const vosforHeld = (m: Model) => (m.inventoryByBase.get(VOSFOR_UNIQUE) ?? []).reduce((n, r) => n + r.quantity, 0);

/**
 * What Vosfor is worth, two ways:
 * - market: the average platinum of a pack's three arcanes at unranked prices, if you sold them
 *   (arcanes trading under SELLS_DAILY a day count for nothing: they wouldn't sell).
 * - need: only the arcanes you're still collecting count, at what buying those copies would cost.
 */
export type VosforLens = "market" | "need";

export interface PackValue {
  name: string;
  vosfor: number;
  credits: number;
  /** Expected platinum per pack, all three arcanes at unranked prices. */
  plat: number;
  /** Expected copies per pack of arcanes you haven't finished. */
  needCopies: number;
  /** Expected platinum per pack of those copies (what you'd otherwise pay for them). */
  needPlat: number;
  /** Each arcane you still need from it, with the chance per pack of getting at least one. */
  wanted: { name: string; chance: number }[];
}

/**
 * What one unranked copy is worth: its share of a maxed one (a maxed arcane is 21 copies), or its
 * own price when that's lower. Unranked copies sell a few at a time for a platinum or two, a
 * median that overstates them: 21 of them usually fetch more than a maxed one does.
 */
export function copyValue(m: Model, name: string, r: ArcaneRow | undefined): number {
  const each = r?.price ?? m.price(name);
  const maxed = r?.priceMax ?? m.priceMax(name);
  const share = maxed != null ? maxed / (r?.needed ?? 21) : null;
  if (each == null) return share ?? 0;
  return share == null ? each : Math.min(each, share);
}

export function packValues(m: Model, rows: ArcaneRow[]): PackValue[] {
  const byName = new Map(rows.map((r) => [r.name, r]));
  return vosforData().packs.map((p) => {
    let plat = 0;
    let needCopies = 0;
    let needPlat = 0;
    const wanted: PackValue["wanted"] = [];
    for (const pool of p.pools) {
      const each = pool.chance / pool.arcanes.length; // per slot
      for (const a of pool.arcanes) {
        const r = byName.get(a);
        const price = copyValue(m, a, r);
        if ((r?.tradesPerDay ?? m.tradesPerDay(a) ?? 0) >= SELLS_DAILY) plat += p.arcanesPerPack * each * price;
        if (r && !r.complete) {
          needCopies += p.arcanesPerPack * each;
          needPlat += p.arcanesPerPack * each * price;
          wanted.push({ name: a, chance: 1 - (1 - each) ** p.arcanesPerPack });
        }
      }
    }
    wanted.sort((a, b) => b.chance - a.chance);
    return { name: p.name, vosfor: p.vosfor, credits: p.credits, plat, needCopies, needPlat, wanted };
  });
}

/** Platinum per Vosfor through the best pack for the lens, and that pack. */
export function vosforWorth(packs: PackValue[], lens: VosforLens): { perVosfor: number; best: PackValue | null } {
  let best: PackValue | null = null;
  let perVosfor = 0;
  for (const p of packs) {
    const v = (lens === "market" ? p.plat : p.needPlat) / p.vosfor;
    if (v > perVosfor) {
      perVosfor = v;
      best = p;
    }
  }
  return { perVosfor, best };
}

export interface SpareArcane {
  row: ArcaneRow;
  /** Maxed copies beyond the one you keep. */
  maxed: number;
  /** Loose unranked copies beyond what your kept copy needs. */
  unranked: number;
  /**
   * Selling them all, priced as maxed arcanes: maxed copies at the max-rank price, loose ones at
   * their share of it (copyValue).
   */
  sellPlat: number | null;
  /** What one loose copy counts for (copyValue). */
  each: number | null;
  /** Dissolving them all. */
  vosfor: number | null;
  /** That Vosfor in platinum, through the best pack for the lens. */
  dissolvePlat: number | null;
  verdict: "sell" | "dissolve";
  why: string;
  /** Better sold, but not yet: the player's Mastery Rank can't trade it (tradeRules.ts), and why. Kept until then. */
  held?: string;
}

export interface SpareOptions {
  lens: VosforLens;
  /** Below this a sale isn't worth a trade. */
  minPrice: number;
  /** The player's Mastery Rank, when known: what it can't trade yet is `held`, not to sell. */
  masteryRank?: number | null;
}

/** Vosfor worth less than this in platinum shows as "≈ 0p" (Arcanes rounds to whole platinum), and counts as nothing. */
const SHOWN_AS_NOTHING = 0.5;

/** These trades (one per maxed copy, one for the loose copies) would go within a week at this rate. */
const sellsSoon = (perDay: number | null | undefined, trades: number) => trades <= (perDay ?? 0) * 7;

/**
 * Every arcane you hold more of than you need, with the better of selling and dissolving; not the
 * ones that can be neither (no yield, and no sale worth a trade).
 */
export function spareArcanes(m: Model, rows: ArcaneRow[], perVosfor: number, opts: SpareOptions): SpareArcane[] {
  const out: SpareArcane[] = [];
  for (const r of rows) {
    // Whole maxed arcanes beyond the one you keep, fused or still to fuse, then what's left loose.
    const maxed = r.extraSets;
    const unranked = r.complete ? Math.max(0, Math.min(r.unranked, r.spare) - r.toFuse * r.needed) : 0;
    if (maxed <= 0 && unranked <= 0) continue;
    const y = vosforYield(r.name);
    const copies = maxed * copiesForRank(r.maxRank) + unranked;
    const vosfor = y == null ? null : y * copies;
    const dissolvePlat = vosfor == null ? null : vosfor * perVosfor;
    const sellMaxed = maxed ? (r.priceMax == null ? null : maxed * r.priceMax) : 0;
    const each = r.price == null && r.priceMax == null ? null : copyValue(m, r.name, r);
    const sellLoose = unranked ? (each == null ? null : unranked * each) : 0;
    const sellPlat = !r.tradable || sellMaxed == null || sellLoose == null ? null : Math.round((sellMaxed + sellLoose) * 10) / 10;
    // Each sale is one trade: a maxed copy, or the loose copies together.
    const eachTrade = sellPlat == null ? null : maxed ? (r.priceMax ?? 0) : sellPlat;

    let verdict: SpareArcane["verdict"] = "sell";
    let why = "";
    // An arcane with no yield can't be dissolved, but still has to be worth a trade to be marked
    // Sell. If it can't be sold either (no price, can't be traded, under a trade's worth), there's
    // nothing to advise: it's left out.
    if (sellPlat == null) {
      if (vosfor == null) continue;
      verdict = "dissolve";
      why = r.tradable ? "No market price" : "Can't be traded";
    } else if (eachTrade != null && eachTrade < opts.minPrice) {
      if (vosfor == null) continue;
      verdict = "dissolve";
      why = `Priced under ${opts.minPrice}p a trade`;
    } else if (dissolvePlat != null && dissolvePlat >= SHOWN_AS_NOTHING && (r.tradesPerDay ?? 0) < SELLS_DAILY && !(sellsSoon(r.tradesPerDay, maxed + (unranked ? 1 : 0)) && sellPlat >= 2 * dissolvePlat)) {
      // A slow seller goes for Vosfor, unless it would still sell within the week for at least
      // twice what its Vosfor is worth (two maxed Virtuos Trojans: 120p against 17p). Only for
      // Vosfor that shows as something: when there's none to get, the packs hold nothing the player
      // still collects, or it shows as "≈ 0p", a slow sale still beats it.
      verdict = "dissolve";
      // No trade count at all is not "trades under 5 a day": the rule reads it as none, but the
      // reason says only what is known.
      why = r.tradesPerDay == null ? "Its trade rate isn't known: Vosfor is the sure thing" : `Trades under ${SELLS_DAILY} times a day: Vosfor is the sure thing`;
    } else if (dissolvePlat != null && dissolvePlat > sellPlat) {
      verdict = "dissolve";
      why = opts.lens === "need" ? "Worth more as packs toward arcanes you're collecting" : "Worth more as Vosfor packs";
    } else if (vosfor == null) why = "Can't be dissolved";
    else why = r.tradesPerDay != null && r.tradesPerDay < SELLS_DAILY ? "Sells slowly, but for well over what its Vosfor is worth" : "Sells for more than its Vosfor is worth";
    const short = verdict === "sell" ? arcaneShort(r.rarity, opts.masteryRank) : null;
    out.push({ row: r, maxed, unranked, sellPlat, each, vosfor, dissolvePlat, verdict, why, ...(short ? { held: keptUntilRank(short) } : {}) });
  }
  return out;
}
