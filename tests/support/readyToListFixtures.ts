// Made-up lines for Home's Ready to list (core/readyToList.ts): read by its own test and by the
// check that the page's figures came out the same before and after they moved into core.
import type { ListedCopies } from "../../src/lib/core/readyToList";
import type { SellTarget } from "../../src/lib/core/bulk";
import type { Model } from "../../src/lib/core/model";
import type { WorthItem } from "../../src/lib/core/worthSelling";

/** Prices and paces by name; nothing else of the model is read without warframe.market's item list. */
const PRICE: Record<string, number> = { "Example Prime Set": 60 };
const PACE: Record<string, number> = { "Example Prime Set": 0.02 };
export const fixtureModel = {
  price: (n: string) => PRICE[n] ?? null,
  priceMax: () => null,
  tradesPerDay: (n: string) => PACE[n] ?? null,
} as unknown as Model;

const worthItem = (kind: WorthItem["kind"], name: string, rank: number | null, copies: number, each: number): WorthItem => ({ kind, name, rank, copies, counted: copies, each, plat: each * copies });
/** Worth selling's lines: a prime part, two mods, an arcane maxed (rank 5) and unranked (rank 0), a maxed one never listed. */
export const fixtureWorth: WorthItem[] = [
  worthItem("part", "Example Prime Barrel", null, 3, 15),
  worthItem("mod", "Cheap Mod", 0, 2, 20),
  worthItem("mod", "Dear Mod", 0, 1, 40),
  worthItem("arcane", "Arcane Example", 5, 2, 50),
  worthItem("arcane", "Arcane Example", 0, 4, 12),
  worthItem("arcane", "Arcane Spare", 5, 1, 70),
];
const target = (kind: SellTarget["kind"], name: string, quantity: number, x: Partial<SellTarget> = {}): SellTarget => ({ kind, name, unique: null, rank: null, quantity, why: "spare", ...x });
/**
 * Sell spares' targets: the copies of Worth selling's lines (unranked arcanes only with Every spare
 * copy, as below), a set priced from the model (a month sells one copy), a relic with its own price,
 * a held imprint, one not worth a trade, one with no price.
 */
export const fixtureTargets: SellTarget[] = [
  target("part", "Example Prime Barrel", 3),
  target("mod", "Cheap Mod", 2, { rank: 0 }),
  target("mod", "Dear Mod", 1, { rank: 0 }),
  target("arcane", "Arcane Example", 2, { rank: 5 }),
  target("set", "Example Prime Set", 2),
  target("other", "Lith A1 Relic", 3, { each: 4, cat: "relics" }),
  target("arcane", "Arcane Spare", 1, { rank: 5 }),
  target("imprint", "Held Imprint", 1, { each: 50, hold: { why: "kept", takeDown: false } }),
  target("other", "Tiny Thing", 2, { each: 1 }),
  target("other", "No Price", 5),
];
/** The unranked copies Every spare copy adds. */
export const fixtureUnranked = target("arcane", "Arcane Example", 4, { rank: 0 });
/** Listings: the dear mod (shown), one of the two sets (hidden), one maxed arcane (shown). */
export const fixtureOrders = [
  { name: "Dear Mod", rank: 0, quantity: 1, visible: true },
  { name: "Example Prime Set", rank: null, quantity: 1, visible: false },
  { name: "Arcane Example", rank: 5, quantity: 1, visible: true },
];
export const fixtureListings: ListedCopies[] = fixtureOrders.map(({ name, rank, quantity }) => ({ name, rank, quantity }));
/** The global minimum 10p; mods have their own, 30p (relics keep the usual 3p). */
export const fixtureMinimums = { minPrice: 10, minByCategory: { relics: 3, mods: 30 } };
