// Baro Ki'Teer's stock and Varzia's Prime Resurgence, read against your collection: what in them
// you still need for mastery, what's new to you, and what you already have. And what Home and Prime
// parts say of the two, so that neither says more than was read.
import { masteryPoints } from "./acquire";
import { normaliseStoreUnique, type Model } from "./model";
import type { Baro } from "./types";
import type { MasteryRow } from "./views";

export interface StockItem {
  name: string;
  unique: string;
  image: string | null;
  ducats: number | null;
  credits: number | null;
  /** "mastery": something you haven't mastered; "new": a mod or arcane you don't have; "unlisted": a mod, arcane, weapon or warframe the catalog doesn't list yet (and the read has neither held nor mastered); "have": you have it, or it's in your Foundry; "mastered": mastered, and none held now (sold, say); null: anything else you don't hold (a cosmetic, mostly). */
  mark: "mastery" | "new" | "unlisted" | "have" | "mastered" | null;
  points: number | null;
  owned: number;
}

/** A mod's or arcane's path: what a stock item with no catalog entry is told from a cosmetic by. */
const MOD_OR_ARCANE = /^\/Lotus\/Upgrades\/(Mods|CosmeticEnhancers)\//;
/** A weapon's or warframe's path: with no catalog entry, something too new for the catalog, not a cosmetic. */
const WEAPON_OR_WARFRAME = /^\/Lotus\/(Weapons|Powersuits)\//;

/** Store names come through as "Evil Baro Armour A": the catalog name where there is one. */
export function baroStock(m: Model): StockItem[] {
  const inv = m.live.baro?.inventory ?? [];
  const out: StockItem[] = [];
  for (const x of inv) {
    const unique = normaliseStoreUnique(x.uniqueName);
    const c = m.catalogByUnique.get(unique);
    const name = c?.name ?? x.item;
    // Held plus any being built (m.owned counts both, so the inventory isn't added twice).
    const owned = m.owned(unique);
    let mark: StockItem["mark"] = null;
    if (c?.masterable) mark = owned > 0 ? "have" : m.isMastered(unique) ? "mastered" : "mastery";
    else if (c && /Mods|Arcanes/.test(c.category)) mark = owned > 0 ? "have" : "new";
    else if (!c && owned <= 0 && MOD_OR_ARCANE.test(unique)) mark = "unlisted";
    // The read knows what is mastered by path, with or without a catalog entry.
    else if (!c && owned <= 0 && WEAPON_OR_WARFRAME.test(unique)) mark = m.isMastered(unique) ? "mastered" : "unlisted";
    else if (owned > 0) mark = "have";
    out.push({
      name,
      unique,
      image: m.imageOf(name),
      ducats: x.ducats,
      credits: x.credits,
      mark,
      points: c?.masterable && mark === "mastery" ? masteryPoints(c) : null,
      owned,
    });
  }
  const order = { mastery: 0, new: 1, unlisted: 1, null: 2, mastered: 3, have: 3 } as const;
  return out.sort((a, b) => order[`${a.mark}`] - order[`${b.mark}`] || (b.ducats ?? 0) - (a.ducats ?? 0));
}

/**
 * What Baro has beyond the items shown for being new to the player, counted by what is known of
 * each: held, mastered with none held, or neither (a cosmetic, mostly, which may be owned unseen).
 * Null when there's nothing more.
 */
export function baroRest(stock: StockItem[]): string | null {
  const count = (mark: StockItem["mark"]) => stock.filter((s) => s.mark === mark).length;
  const [have, mastered, other] = [count("have"), count("mastered"), count(null)];
  const n = have + mastered + other;
  if (!n) return null;
  const parts = [have && `${have} already yours`, mastered && `${mastered} you've mastered`, other && `${other} other${other === 1 ? "" : "s"} (cosmetics and the like)`].filter(Boolean);
  return `${n === stock.length ? "In his stock" : `+${n} more`}: ${parts.join(", ")}.`;
}

/** Where Baro is in his visit at `now`, for a line that counts down; null with no visit known, or one that has ended. */
export function baroVisit(b: Baro | null | undefined, now: number): { here: boolean; left: string } | null {
  if (!b || now >= Date.parse(b.expiry)) return null;
  const here = now >= Date.parse(b.activation);
  return { here, left: until(here ? b.expiry : b.activation, now) };
}

/** What a ducat turned out to be worth on Baro's last visit: his stock that sells, at market prices. */
export interface BaroRate {
  /** Platinum per ducat, two decimals. */
  rate: number;
  /** The item that gives it, what it sells for, what he asks. */
  item: string;
  price: number;
  ducats: number;
  /** When that visit began (ms). */
  visit: number;
}

/**
 * What a ducat is worth in platinum, by what Baro has for sale right now: the best price per ducat
 * among his items that sell at least once a day on warframe.market (you'd buy them to sell). Null
 * while he's away, or when nothing he has sells often enough to count.
 */
export function baroRate(m: Model, stock: StockItem[] = baroStock(m)): BaroRate | null {
  const visit = m.live.baro?.activation ? Date.parse(m.live.baro.activation) : NaN;
  if (!Number.isFinite(visit)) return null;
  let best: BaroRate | null = null;
  for (const s of stock) {
    const price = m.price(s.name);
    if (!s.ducats || price == null || (m.tradesPerDay(s.name) ?? 0) < 1) continue;
    const rate = Math.round((price / s.ducats) * 100) / 100;
    if (!best || rate > best.rate) best = { rate, item: s.name, price, ducats: s.ducats, visit };
  }
  return best;
}

/** One of Baro's items as a ducats-to-platinum flip: buy it from him, sell it on warframe.market. */
export interface BaroFlip {
  name: string;
  unique: string;
  ducats: number;
  credits: number | null;
  /** What it sells for (warframe.market's daily price). */
  price: number;
  /** Platinum per ducat, two decimals. */
  perDucat: number;
  /** Trades a day on warframe.market, when known: how quickly it would sell. */
  tradesPerDay: number | null;
}

/**
 * Baro's stock that trades on warframe.market, best platinum per ducat first: what to turn your
 * ducats into to sell. Items that sell under once a week (or have no price) are left out.
 */
export function baroFlips(m: Model, stock: StockItem[] = baroStock(m), max = 5): BaroFlip[] {
  const out: BaroFlip[] = [];
  for (const s of stock) {
    const price = m.price(s.name);
    if (!s.ducats || price == null || price <= 0) continue;
    const tradesPerDay = m.tradesPerDay(s.name);
    if (tradesPerDay != null && tradesPerDay < 1 / 7) continue;
    out.push({ name: s.name, unique: s.unique, ducats: s.ducats, credits: s.credits, price, perDucat: Math.round((price / s.ducats) * 100) / 100, tradesPerDay });
  }
  return out.sort((a, b) => b.perDucat - a.perDucat || (b.tradesPerDay ?? 0) - (a.tradesPerDay ?? 0)).slice(0, max);
}

/** "100,000" → "100k", "1,250,000" → "1.25M": a credit cost, short. */
export function shortCredits(n: number): string {
  if (n >= 1_000_000) return `${Math.round(n / 10_000) / 100}M`;
  if (n >= 1_000) return `${Math.round(n / 100) / 10}k`;
  return String(n);
}

/**
 * What Varzia sells whatever the rotation, which her stock in the world state doesn't list: the
 * wiki's Varzia (Evergreen Prime Items) and Prime Legends pages, as of December 2026.
 */
export const VARZIA_ALWAYS = "She always sells Lex, Braton, Burston and Fang Prime, and the Prime Legends packs, for Regal Aya.";

/** A relic's path in her stock. Not told by its price: she sells skins and sigils for Aya too. */
const RELIC_PATH = /\/Types\/Game\/Projections\//;

/** What of warframe.market's item list names a thing in her stock: a set, by the game's path for it. */
type MarketName = { gameRef: string | null; name: string; tags: string[] | null };
const setNames = (items: readonly MarketName[]) => new Map(items.filter((i) => i.gameRef && i.tags?.includes("set")).map((i) => [i.gameRef!, i.name.replace(/ Set$/, "")]));
/** The stock's own name for a thing, without the pack prefix the game's file gives. */
const stockName = (item: unknown) => String(item ?? "").replace(/^M ?P ?V /, "");

/**
 * Varzia's rotation as it is, for a console (no collection to hold it against): what she sells for
 * Regal Aya, dearest first, and how many relics. The game's own file names things by their paths
 * ("Trapper Prime", "T1 Void Projection…"), so relics are told by path, and a prime takes its name
 * from the catalog or from warframe.market's item list (`items`: its set) where either has it.
 */
export function varziaStock(m: Model, items: readonly MarketName[]): { whole: { unique: string; name: string; regalAya: number }[]; relics: number } {
  const stock = m.live.resurgence ?? [];
  const sets = setNames(items);
  const whole: { unique: string; name: string; regalAya: number }[] = [];
  let relics = 0;
  for (const v of stock) {
    const unique = normaliseStoreUnique(v.uniqueName);
    if (RELIC_PATH.test(unique)) relics++;
    else if (v.ducats != null) whole.push({ unique: v.uniqueName, name: m.catalogByUnique.get(unique)?.name ?? sets.get(unique) ?? stockName(v.item), regalAya: v.ducats });
  }
  return { whole: whole.sort((a, b) => b.regalAya - a.regalAya), relics };
}

/** A weapon or warframe in Varzia's stock that the catalog doesn't list yet. */
export interface VarziaUnlisted {
  unique: string;
  name: string;
  /** Regal Aya, when her stock gives a price for it. */
  regalAya: number | null;
}

/**
 * Varzia's weapons and warframes the catalog doesn't list yet (a prime too new for it), which no
 * mastery row stands for, so `varziaNeeds` can't have them: whether the player needs one isn't
 * known. Named by warframe.market's item list (`items`: its set) where it has it, else as her stock
 * names it. One the read has held or mastered is left out, as it would be with a catalog entry.
 */
export function varziaUnlisted(m: Model, items: readonly MarketName[]): VarziaUnlisted[] {
  const sets = setNames(items);
  const out = new Map<string, VarziaUnlisted>();
  for (const v of m.live.resurgence ?? []) {
    const unique = normaliseStoreUnique(v.uniqueName);
    if (!WEAPON_OR_WARFRAME.test(unique) || m.catalogByUnique.has(unique) || m.owned(unique) > 0 || m.isMastered(unique)) continue;
    out.set(unique, { unique, name: sets.get(unique) ?? stockName(v.item), regalAya: v.ducats ?? null });
  }
  return [...out.values()];
}

export interface VarziaNeed {
  name: string;
  image: string | null;
  points: number;
  /** Regal Aya, when Varzia sells the whole thing. */
  regalAya: number | null;
  /** Her relics that drop a part you're missing. */
  relics: string[];
  /** Parts you're missing that only drop from her relics right now. */
  onlyHere: number;
  missing: number;
}

/** Primes you haven't mastered that Varzia can get you: whole, or the relics for missing parts. */
export function varziaNeeds(m: Model, rows: MasteryRow[]): VarziaNeed[] {
  const stock = new Map((m.live.resurgence ?? []).map((v) => [normaliseStoreUnique(v.uniqueName), v]));
  const out: VarziaNeed[] = [];
  for (const r of rows) {
    if (!r.isPrime || r.status === "level" || r.status === "build" || !r.partsTotal) continue;
    const whole = stock.get(r.unique);
    const relics = new Set<string>();
    let onlyHere = 0;
    for (const p of r.missingParts) {
      const here = p.sources.filter((s) => s.resurgence);
      for (const s of here) relics.add(s.base);
      if (here.length && p.availability === "resurgence") onlyHere++;
    }
    if (!whole && !relics.size) continue;
    out.push({ name: r.name, image: m.imageOf(r.name), points: r.points, regalAya: whole?.ducats ?? null, relics: [...relics], onlyHere, missing: r.missingParts.length });
  }
  return out.sort((a, b) => b.onlyHere - a.onlyHere || a.missing - b.missing || b.points - a.points);
}

/** "3 d 4 h", "5 h 10 min", "12 min". */
export function until(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const ms = Date.parse(iso) - now;
  // An expiry that isn't a time (a damaged worldstate): no countdown rather than "under a minute".
  if (!Number.isFinite(ms)) return "—";
  if (ms <= 0) return "now";
  const min = Math.floor(ms / 60_000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${min % 60} min`;
  return min ? `${min} min` : "under a minute";
}
