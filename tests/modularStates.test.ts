// A modular part is not the weapon, companion or board made from it: in the Foundry it is claimed,
// then assembled; in hand it is assembled; the build is gilded where that is what gives the mastery;
// only then is there anything to level. Every page takes that from modularNext (modular.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./wikiFiles";
import { buildModel } from "../src/lib/core/model";
import { collectionItem } from "../src/lib/core/collection";
import { foundryBuilds, itemReadyTimes, levelStage, rankingUp } from "../src/lib/core/foundry";
import { partOfBlueprint } from "../src/lib/core/modular";
import { defaultPick, planModular } from "../src/lib/core/modularPlan";
import { platMastery } from "../src/lib/core/platMastery";
import { recipeItems } from "../src/lib/core/recipes";
import { inventoryRows, masteryRows } from "../src/lib/core/views";
import { wishItem } from "../src/lib/core/wishlist";
import { notNeeded, type GearCopy } from "../src/lib/core/notNeeded";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** One of each family: its part, that part's blueprint, whether the catalog lists that blueprint, and what is built from it. */
const FAMILIES = [
  { id: "zaw", part: "Strike", unique: "/Lotus/Weapons/Ostron/Melee/ModularMelee01/Tip/TipOne", bp: "/Lotus/Weapons/Ostron/Melee/ModularMelee01/Tip/TipOneBlueprint", listed: true, category: "Melee", type: "Zaw Component", row: "weapon", built: "/Lotus/Weapons/Ostron/Melee/LotusModularMelee", at: "Hok" },
  { id: "kitgun", part: "Chamber", unique: "/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart", bp: "/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPartBlueprint", listed: true, category: "Misc", type: "Kitgun Component", row: "weapon", built: "/Lotus/Weapons/SolarisUnited/Secondary/LotusModularSecondary", at: "Rude Zuud or Father" },
  { id: "infested kitgun", part: "Chamber", unique: "/Lotus/Weapons/Infested/Pistols/InfKitGun/Barrels/InfBarrelEgg/InfModularBarrelEggPart", bp: "/Lotus/Weapons/Infested/Pistols/InfKitGun/Barrels/InfBarrelEgg/InfModularBarrelEggBlueprint", listed: false, category: "Misc", type: "Kitgun Component", row: "weapon", built: "/Lotus/Weapons/SolarisUnited/Secondary/LotusModularSecondary", at: "Father or Rude Zuud" },
  { id: "amp", part: "Prism", unique: "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartA", bp: "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartABlueprint", listed: false, category: "Misc", type: "Amp", row: "weapon", built: "/Lotus/Weapons/Sentients/OperatorAmplifiers/OperatorAmpWeapon", at: "Onkko or Little Duck" },
  { id: "moa", part: "Model", unique: "/Lotus/Types/Friendly/Pets/MoaPets/MoaPetParts/MoaPetHeadPara", bp: "/Lotus/Types/Recipes/MoaPetParts/MoaPetHeadParaBlueprint", listed: true, category: "Pets", type: "Pets", row: "companion", built: "/Lotus/Types/Friendly/Pets/MoaPets/MoaPetPowerSuit", at: "Legs" },
  { id: "hound", part: "Model", unique: "/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetParts/ZanukaPetPartHeadB", bp: "/Lotus/Types/Recipes/ZanukaPetParts/ZanukaPetPartHeadBBlueprint", listed: true, category: "Pets", type: "Pets", row: "companion", built: "/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetAPowerSuit", at: "Legs" },
  { id: "kdrive", part: "Board", unique: "/Lotus/Types/Vehicles/Hoverboard/HoverboardParts/PartComponents/HoverboardSolarisA/HoverboardSolarisADeck", bp: "/Lotus/Types/Vehicles/Hoverboard/HoverboardParts/PartComponents/HoverboardSolarisA/HoverboardSolarisADeckBlueprint", listed: true, category: "Misc", type: "K-Drive Component", row: "weapon", built: "/Lotus/Types/Vehicles/Hoverboard/HoverboardSuit", at: "Roky" },
] as const;
type Fam = (typeof FAMILIES)[number];
const VIZIER = "/Lotus/Types/Friendly/Pets/CreaturePets/VizierPredatorKubrowPetPowerSuit";
const CATALOG = [
  ...FAMILIES.map((f) => ({ uniqueName: f.unique, name: `Test ${f.id}`, category: f.category, type: f.type, masterable: true, ...(f.listed ? { components: [{ uniqueName: f.bp, name: "Blueprint", itemCount: 1 }] } : {}) })),
  { uniqueName: VIZIER, name: "Vizier Predasite", category: "Pets", type: "Pets", masterable: true },
] as CatalogItem[];
const inv = (item_id: string, name: string, category: string, extra: Partial<InventoryRow> = {}): InventoryRow => ({ item_id, name, category, quantity: 1, mastered: false, image_name: null, rank: null, max_rank: null, ...extra });
const model = (o: { held?: InventoryRow[]; foundry?: Record<string, number>; gear?: GearCopy[] | null; catalog?: CatalogItem[] } = {}) =>
  buildModel({ observed_at: 1, inventory: o.held ?? [], catalog: o.catalog ?? CATALOG, relics: [], prices: { prices: {}, max_rank_prices: {} } } as unknown as Bundle, undefined, o.foundry ?? null, null, null, null, o.gear ?? null);
const loose = (f: Fam, extra: Partial<InventoryRow> = {}) => inv(f.unique, `Test ${f.id}`, f.row, extra);
const copy = (f: Fam, flags = 0): GearCopy => ({ type: f.built, f: flags, p: 0, s: "X", m: [f.unique] });
const mastery = (m: ReturnType<typeof model>, u: string) => masteryRows(m).find((r) => r.unique === u);
const held = (m: ReturnType<typeof model>, u: string) => inventoryRows(m).find((r) => r.unique === u)!;
const foundry = (m: ReturnType<typeof model>, u: string) => collectionItem(m, m.catalogByUnique.get(u)!);
const NOW = 1_800_000_000_000;

for (const f of FAMILIES) {
  test(`${f.id}: a loose part is assembled, not levelled, on Inventory as on Foundry and Mastery`, () => {
    const m = model({ held: [loose(f)] });
    const r = held(m, f.unique);
    assert.equal(r.step?.step, "assemble");
    assert.equal(r.step?.tag, `${f.part} in hand · assemble`);
    assert.deepEqual([foundry(m, f.unique).stepTag, mastery(m, f.unique)!.stepTag], [r.step!.tag, r.step!.tag]);
    assert.deepEqual(rankingUp(m, masteryRows(m)), []);
  });

  test(`${f.id}: a part in the Foundry is claimed, then assembled, building or ready`, () => {
    const m = model({ foundry: { [f.bp]: 1 } });
    const r = mastery(m, f.unique)!;
    assert.deepEqual([r.status, r.step, r.stepTag, r.acq.method, r.acq.difficulty], ["claim", "claim", "Claim, then assemble", "assemble", 1]);
    assert.match(r.acq.how, /^In your Foundry: claim it once it's built, then assemble it at /);
    assert.ok(r.stepBrief!.startsWith(`Claim it from the Foundry once it's built, then assemble it at ${f.at}, then rank it to 30`), r.stepBrief!);
    const c = foundry(m, f.unique);
    assert.deepEqual([c.step, c.stepTag, c.building, c.owned, c.buildable], ["claim", r.stepTag, true, false, false]);
    const w = wishItem(m, f.unique)!;
    assert.deepEqual([w.missing, w.c.step], [[], "claim"]);
    assert.deepEqual(rankingUp(m, masteryRows(m)), [], "nothing to rank up");
    // The Foundry's clock is known for it, and it isn't mastery waiting to be claimed.
    for (const [at, stage] of [[NOW - 1, "claim"], [NOW + 1, "building"]] as const) assert.equal(levelStage(m, f.unique, itemReadyTimes(m, [[f.bp, at]]), NOW).stage, stage);
    assert.equal(foundryBuilds(m, [[f.bp, NOW - 1]], NOW)[0].points, null);
  });

  test(`${f.id}: a build comes before a part in hand or in the Foundry; gilded where that gives the mastery`, () => {
    const all = { held: [loose(f)], foundry: { [f.bp]: 1 } };
    const built = model({ ...all, gear: [copy(f)] });
    assert.equal(held(built, f.unique).step?.step, f.id === "kdrive" ? "level" : "gild");
    assert.equal(mastery(built, f.unique)!.step, held(built, f.unique).step!.step);
    const gilded = model({ ...all, gear: [copy(f, 8)] });
    assert.equal(held(gilded, f.unique).step?.step, "level");
    assert.deepEqual(rankingUp(gilded, masteryRows(gilded)).map((r) => r.unique), [f.unique]);
    // A part in hand while another is in the Foundry: the one in hand is the next step.
    assert.equal(mastery(model(all), f.unique)!.step, "assemble");
    // Mastered: no step at all.
    const done = held(model({ ...all, held: [loose(f, { mastered: true })] }), f.unique);
    assert.deepEqual([done.mastered, done.step], [true, undefined]);
  });
}

test("a revived Predasite is held whole: Inventory says gild it, then level it", () => {
  const row = [inv(VIZIER, "Vizier Predasite", "companion")];
  const of = (gear: GearCopy[] | null) => held(model({ held: row, gear }), VIZIER).step;
  assert.equal(of([{ type: VIZIER, f: 0, p: 0, s: "KubrowPets" }])?.step, "gild");
  assert.equal(of([{ type: VIZIER, f: 8, p: 0, s: "KubrowPets" }])?.tag, "Gilded · level it");
  assert.equal(of(null)?.tag, "Owned · gild, then level", "gilding not read");
});

test("a part the catalog doesn't list yet: a strike is assembled, a grip gives no mastery", () => {
  const strike = "/Lotus/Weapons/Ostron/Melee/ModularMelee03/Tip/TipTwelve";
  const others = ["/Lotus/Weapons/Ostron/Melee/ModularMelee03/Handle/HandleTwelve", "/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet2/Handles/NewHandle", "/Lotus/Weapons/Infested/Pistols/InfKitGun/Clips/InfClipNew/NewClip", "/Lotus/Weapons/Corpus/OperatorAmplifiers/Set2/Grip/NewGrip", "/Lotus/Types/Friendly/Pets/MoaPets/MoaPetParts/MoaPetLegNew", "/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetParts/ZanukaPetPartTailD", "/Lotus/Types/Vehicles/Hoverboard/HoverboardParts/PartComponents/New/NewFront"];
  const m = model({ held: [inv(strike, "Tip Twelve", "weapon"), ...others.map((u, i) => inv(u, `Part ${i}`, "weapon"))] });
  assert.equal(held(m, strike).step?.step, "assemble");
  const r = mastery(m, strike)!;
  assert.deepEqual([r.status, r.step, r.estimated], ["assemble", "assemble", true]);
  for (const u of others) assert.deepEqual([held(m, u).levels, mastery(m, u)], [false, undefined], u);
});

test("every part the part tables name goes by its blueprint's path, or the catalog lists the blueprint", () => {
  const real = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
  const empty = { ...real, inventory: [] };
  const none = buildModel(empty);
  let checked = 0;
  for (const i of recipeItems()) {
    const pick = defaultPick(i.family, i.unique);
    const bp = pick && planModular(none, pick)?.parts.find((p) => p.identifying)?.blueprint;
    if (!bp) continue;
    const have = buildModel(empty, undefined, { [bp]: 1 }).modular(i.unique);
    assert.equal(have?.building, 1, `${i.name}: ${bp} (by path: ${partOfBlueprint(bp)})`);
    checked++;
  }
  assert.ok(checked >= 30, `${checked} parts checked`);
});

test("Buy with plat offers nothing for a part in the Foundry, in hand or built", () => {
  const f = FAMILIES[5];
  const priced = (o: Parameters<typeof model>[0]) => {
    const m = model(o);
    return platMastery({ ...m, price: (n: string) => (n === "Test hound" ? 20 : null) }, masteryRows(m)).map((r) => r.row.unique);
  };
  assert.deepEqual(priced({}), [f.unique], "nothing held: a price is an offer");
  for (const o of [{ foundry: { [f.bp]: 1 } }, { held: [loose(f)] }, { gear: [copy(f)] }]) assert.deepEqual(priced(o), []);
});

test("Not needed leaves modular parts out: two boards or models in hand aren't one to level and one to let go", () => {
  // The catalog files zaw strikes, MOA and hound models and K-Drive boards under a pistol's slot.
  const catalog = CATALOG.map((c) => ({ ...c, productCategory: "Pistols" })) as CatalogItem[];
  for (const mastered of [false, true]) {
    const { go, kept } = notNeeded(model({ catalog, held: FAMILIES.map((f) => loose(f, { quantity: 2, mastered })) }), null);
    assert.deepEqual([go, kept], [[], []]);
  }
});

test("ordinary gear keeps its words: no step on Inventory, building still counts as a row to level", () => {
  const braton = { uniqueName: "/Lotus/Weapons/Tenno/Rifle/Braton", name: "Braton", category: "Primary", type: "Rifle", masterable: true, components: [{ uniqueName: "/Lotus/Types/Recipes/Weapons/BratonBlueprint", name: "Blueprint", itemCount: 1 }] } as CatalogItem;
  const r = held(model({ catalog: [braton], held: [inv(braton.uniqueName, "Braton", "weapon")] }), braton.uniqueName);
  assert.deepEqual([r.levels, r.step], [true, undefined]);
  const b = model({ catalog: [braton], foundry: { "/Lotus/Types/Recipes/Weapons/BratonBlueprint": 1 } });
  assert.equal(mastery(b, braton.uniqueName)!.status, "level");
  assert.ok(foundryBuilds(b, [["/Lotus/Types/Recipes/Weapons/BratonBlueprint", NOW - 1]], NOW)[0].points);
});

test("the pages draw the step: Inventory's tag, and Home leaves a part in the Foundry out of every part in hand", () => {
  const page = src("src/lib/tabs/Inventory.svelte");
  assert.equal(page.match(/>level it</g)?.length, 1, "one place says it, after the step");
  assert.match(page, /\{:else if r\.step\}<span class="tag[^>]*title=\{r\.step\.how\}>\{r\.step\.tag\}/);
  assert.match(src("src/lib/tabs/Wishlist.svelte"), /x\.c\.step !== "level"[^\n]*Nothing left to collect/, "a loose strike isn't 'built or mastered'");
  assert.match(src("src/lib/tabs/Home.svelte"), /r\.status === "build" \|\| r\.status === "assemble"\)/);
});
