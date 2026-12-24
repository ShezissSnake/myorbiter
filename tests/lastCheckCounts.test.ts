// The counts the last check before listing keeps by (core/listGuard.ts, core/bulk.ts): copies kept
// for a maxed arcane, parts needed twice, the player's own "keep N" numbers, copies already listed,
// and what Sell spares offers of unranked arcanes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { guardListing } from "../src/lib/core/listGuard";
import { indexItems, type MarketItem } from "../src/lib/core/market";
import { defaultSellChoices } from "../src/lib/core/spares";
import { defaultAdvice } from "../src/lib/backend";
import { defaultSparesRules, type SparesRules } from "../src/lib/core/sparesRules";
import { arcaneUnrankedSpare } from "../src/lib/core/bulk";

const NOW = Date.UTC(2026, 10, 4, 8);
const row = (item_id: string, name: string, category: string, quantity: number, x: object = {}) => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...x });
const ARC = "/Lotus/Upgrades/CosmeticEnhancers/Offensive/ExampleArcane", GUN = "/Lotus/Weapons/Example/GunPrime", BAR = "/Lotus/Types/Recipes/Weapons/WeaponParts/GunPrimeBarrel", BP = "/Lotus/Types/Recipes/Weapons/GunPrimeBlueprint", PET = "/Lotus/Types/Game/KubrowPet/HunterKubrowPetPowerSuit", OLD = "/Lotus/Weapons/Example/Old";
const catalog = [
  { uniqueName: ARC, name: "Arcane Example", category: "Arcanes", maxRank: 5, tradable: true, rarity: "Rare" },
  { uniqueName: OLD, name: "Old Gun", category: "Primary", masterable: true },
  { uniqueName: PET, name: "Sunika Kubrow", category: "Pets", masterable: true },
  { uniqueName: GUN, name: "Gun Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: BP, name: "Blueprint", ducats: 15, itemCount: 1 }, { uniqueName: BAR, name: "Barrel", ducats: 15, itemCount: 2 }] },
];
const items: MarketItem[] = [
  { id: "arc", slug: "arcane_example", gameRef: ARC, name: "Arcane Example", maxRank: 5, subtypes: null, tags: ["arcane_enhancement", "rare"] },
  { id: "bar", slug: "bar", gameRef: BAR, name: "Gun Prime Barrel", maxRank: null, subtypes: null, tags: ["weapon", "prime", "component"] },
  { id: "bp", slug: "bp", gameRef: BP, name: "Gun Prime Blueprint", maxRank: null, subtypes: null, tags: ["weapon", "prime", "blueprint"] },
  { id: "set", slug: "set", gameRef: GUN, name: "Gun Prime Set", maxRank: null, subtypes: null, tags: ["weapon", "prime", "set"] },
  { id: "imp", slug: "imp", gameRef: PET, name: "Sunika Kubrow Imprint", maxRank: null, subtypes: null, tags: ["kubrow", "pet", "imprint"] },
  { id: "odd", slug: "odd", gameRef: "/Example/Odd", name: "Odd Thing", maxRank: null, subtypes: null, tags: ["odd"] },
];
const index = indexItems(items);
const model = (inv: object[], imprints: object[] | null = null) => buildModel({ observed_at: NOW / 1000 - 600, inventory: [...inv, row(OLD, "Old Gun", "weapon", 1, { mastered: true })], catalog, relics: [], prices: { prices: { "Arcane Example": 20, "Gun Prime Barrel": 30, "Gun Prime Blueprint": 30, "Gun Prime Set": 100 }, trade_rate: {} } } as never, undefined, null, null, imprints as never);
const rules = (f: (r: SparesRules) => void = () => {}) => {
  const r = defaultSparesRules();
  f(r);
  return r;
};
/** The last check, for a listing the player asks for by hand. */
const go = (m: ReturnType<typeof model>, id: string, quantity: number, x: object = {}, r = rules()) =>
  guardListing({ model: m, index, sell: { ...defaultSellChoices(), saveForSets: false }, advice: { ...defaultAdvice(), platPerDucat: 0 }, rules: r, now: NOW }, { item: items.find((i) => i.id === id)!, rank: id === "arc" ? 0 : null, subtype: null, quantity, platinum: 50, manual: true, ...x });

test("arcane: of 25 unranked copies the 21 for a maxed one stay, and 4 can go", () => {
  const m = model([row(ARC, "Arcane Example", "arcane", 25)]);
  assert.equal(go(m, "arc", 4).ok, true);
  assert.equal(go(m, "arc", 5).ok, false);
});

test("arcane: copies listed at rank 0 and rank 1 already come off what else can go", () => {
  const m = model([row(ARC, "Arcane Example", "arcane", 31), row(`${ARC}#1`, "Arcane Example", "arcane", 1, { rank: 1, max_rank: 5 })]);
  // 34 copies, 21 kept: 13 spare. 3 at rank 0 are up and one at rank 1 (3 copies): 7 more.
  const listed = [{ itemId: "arc", rank: 0, subtype: null, quantity: 3 }, { itemId: "arc", rank: 1, subtype: null, quantity: 1 }];
  assert.equal(go(m, "arc", 7, { listed }).ok, true);
  assert.equal(go(m, "arc", 8, { listed }).ok, false);
});

test("a part needed twice: both barrels are kept while the gun isn't built", () => {
  const m = model([row(BAR, "Gun Prime Barrel", "prime_part", 3), row(BP, "Gun Prime Blueprint", "prime_part", 1)]);
  assert.equal(go(m, "bar", 1).ok, true);
  assert.equal(go(m, "bar", 2).ok, false);
});

test("a part needed twice: one listed set holds two barrels", () => {
  const m = model([row(BAR, "Gun Prime Barrel", "prime_part", 5), row(BP, "Gun Prime Blueprint", "prime_part", 2), row(GUN, "Gun Prime", "weapon", 1, { mastered: true })]);
  const listed = [{ itemId: "set", rank: null, subtype: null, quantity: 1 }];
  assert.equal(go(m, "bar", 3, { listed }).ok, true);
  assert.equal(go(m, "bar", 4, { listed }).ok, false);
});

test("Sell spares' keep number for Prime parts holds at the last check", () => {
  const m = model([row(BAR, "Gun Prime Barrel", "prime_part", 3), row(GUN, "Gun Prime", "weapon", 1, { mastered: true })]);
  const keepTwo = rules((r) => (r.prime.keep = 2));
  assert.equal(go(m, "bar", 1, {}, keepTwo).ok, true);
  assert.equal(go(m, "bar", 2, {}, keepTwo).ok, false);
});

test("Sell spares' keep number for imprints holds at the last check", () => {
  const m = model([], [1, 2].map(() => ({ DominantTraits: { Personality: PET } })));
  const keepOne = rules((r) => (r.imprints.keep = 1));
  assert.equal(go(m, "imp", 1, {}, keepOne).ok, true);
  assert.equal(go(m, "imp", 2, {}, keepOne).ok, false);
});

test("an item no keep rule counts, by hand: copies already listed count against what is held", () => {
  const m = model([row("/Example/Odd", "Odd Thing", "misc", 3)]);
  assert.equal(go(m, "odd", 1, { listedElsewhere: 2 }).ok, true);
  assert.equal(go(m, "odd", 2, { listedElsewhere: 2 }).ok, false);
});

test("Sell spares offers 4 of 25 unranked arcanes when none is maxed yet", () => {
  assert.equal(arcaneUnrankedSpare({ unranked: 25, copies: 25, maxedCopies: 0, needed: 21 } as never, 1), 4);
});
