// The Modular planner (modularPlan.ts): a picked combination's numbers from recipes.ts, each part's
// state and where it's got, the resources the parts still to build take less what's held, what of
// the family is built already, and what an unread inventory or gear read can't tell.
import { test } from "node:test";
import assert from "node:assert/strict";
import "./wikiFiles";
import { buildModel } from "../src/lib/core/model";
import { kitgunStats, recipesFor } from "../src/lib/core/recipes";
import { choicesFor, defaultPick, familyHoldings, pickForItem, planModular, unknowns, type ModularPick } from "../src/lib/core/modularPlan";
import type { RecipeData } from "../src/lib/core/buildPlan";
import type { GearCopy } from "../src/lib/core/notNeeded";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const SET = "/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1";
const CATCHMOON = `${SET}/Barrel/SUModularSecondaryBarrelAPart`;
const GIBBER = `${SET}/Handle/SUModularSecondaryHandleDPart`;
const KILLSTREAM = `${SET}/Clip/SUModularCritIIReloadIClipPart`;
const M = "/Lotus/Types/Items/MiscItems/";
const ORE = "/Lotus/Types/Items/Gems/Solaris/SolarisCommonOreAAlloyItem";
const PARA = "/Lotus/Types/Friendly/Pets/MoaPets/MoaPetParts/MoaPetHeadPara";

const row = (item_id: string, name: string, quantity: number, category = "resource"): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null });
const bundle = (inventory: InventoryRow[], observed = 1_700_000_000): Bundle => ({ observed_at: observed, inventory, catalog: [], relics: [], prices: { prices: {}, max_rank_prices: {} } }) as unknown as Bundle;

// The chamber and the loader share Alloy Plate; each lists its own blueprint, as the demo's table does.
const recipes: RecipeData = {
  checkedAt: 0,
  recipes: {
    [CATCHMOON]: { c: 5000, i: [[`${M}AlloyPlate`, 1700], [`${CATCHMOON}Blueprint`, 1], [ORE, 20]] },
    [KILLSTREAM]: { c: 2500, i: [[`${M}AlloyPlate`, 300], [`${KILLSTREAM}Blueprint`, 1]] },
  },
  names: {
    [`${M}AlloyPlate`]: { n: "Alloy Plate", img: "", r: "COMMON", k: "chart" },
    [ORE]: { n: "Tear Azurite", img: "", r: "COMMON", k: "world" },
  },
};

const PICK: ModularPick = { family: "kitgun", slot: "secondary", parts: { chamber: "Catchmoon", grip: "Gibber", loader: "Killstream" } };

test("a picked kitgun shows the numbers recipes.ts works out for it, and the rest of its family's choices", () => {
  const m = buildModel(bundle([]), undefined, null, null, null, recipes, []);
  const p = planModular(m, PICK)!;
  assert.equal(p.name, "Catchmoon · Gibber · Killstream");
  const k = kitgunStats("secondary", "Catchmoon", "Gibber", "Killstream")!;
  assert.equal(p.stats!.find((s) => s.id === "sustainedDps")!.value, k.sustainedDps);
  assert.equal(p.stats!.find((s) => s.id === "critChance")!.value, k.critChance);
  // The same numbers as the Recipes card in Builds.
  const same = recipesFor("Catchmoon", null, null, { slot: "secondary" })!.combos.find((c) => c.key === "secondary:Catchmoon/Gibber/Killstream")!;
  assert.deepEqual(p.stats, same.stats);
  assert.deepEqual(choicesFor("kitgun").map((c) => c.role), ["chamber", "grip", "loader"]);
  assert.ok(choicesFor("kitgun", "primary").find((c) => c.role === "grip")!.names.length > 0);
  // A default pick is a real combination, the first in MyOrbiter's ranking.
  const d = defaultPick("zaw")!;
  assert.ok(planModular(m, d)!.stats!.length > 0);
  assert.equal(pickForItem(PARA)!.parts.model, "Para");
});

test("K-Drives and a pick the tables don't have give no numbers, never made-up ones", () => {
  const m = buildModel(bundle([]), undefined, null, null, null, recipes, []);
  assert.deepEqual(choicesFor("kdrive"), []);
  assert.equal(defaultPick("kdrive"), null);
  assert.equal(planModular(m, { family: "kdrive", parts: {} }), null);
  assert.equal(planModular(m, { ...PICK, parts: { ...PICK.parts, loader: "Nothing" } }), null);
});

test("each part says built, being built, a blueprint in hand or still to get, and where it's got", () => {
  const m = buildModel(
    bundle([row(GIBBER, "Gibber", 1), row(`${KILLSTREAM}Blueprint`, "Killstream Blueprint", 1, "blueprint")]),
    undefined,
    { [`${CATCHMOON}Blueprint`]: 1 },
    null, null, recipes, [],
  );
  const p = planModular(m, PICK)!;
  assert.deepEqual(p.parts.map((x) => [x.name, x.state]), [["Catchmoon", "building"], ["Gibber", "built"], ["Killstream", "blueprint"]]);
  assert.match(p.parts[0].where, /Rude Zuud/);
  // Only the loader is left to build: its resources, not its own blueprint, and not the chamber's.
  assert.deepEqual(p.resources.map((r) => [r.name, r.need]), [["Alloy Plate", 300]]);
  assert.equal(p.credits, 2500);
});

test("the missing parts' resources add up across parts, less what's held, and a part without a recipe says so", () => {
  const m = buildModel(bundle([row(`${M}AlloyPlate`, "Alloy Plate", 1500)]), undefined, null, null, null, recipes, []);
  const p = planModular(m, PICK)!;
  assert.deepEqual(p.resources.map((r) => [r.name, r.need, r.have, r.for]), [["Alloy Plate", 2000, 1500, ["Catchmoon", "Killstream"]], ["Tear Azurite", 20, 0, ["Catchmoon"]]]);
  assert.deepEqual(p.short.map((r) => r.name), ["Alloy Plate", "Tear Azurite"]);
  assert.equal(p.credits, 7500);
  assert.ok(!p.resources.some((r) => /Blueprint/.test(r.path)), "a part's own blueprint isn't a resource");
  // Gibber's recipe isn't in the data: named, nothing guessed for it.
  assert.deepEqual(p.noRecipe, ["Gibber"]);
  assert.equal(p.parts.find((x) => x.name === "Gibber")!.recipe, "absent");
  // Before the recipes are read the same part is "unread", not "absent".
  const early = planModular(buildModel(bundle([row(`${M}AlloyPlate`, "Alloy Plate", 1)]), undefined, null, null, null, null, []), PICK)!;
  assert.equal(early.parts.find((x) => x.name === "Gibber")!.recipe, "unread");
  assert.deepEqual(early.resources, []);
});

test("what's built of the family is shown: copies from the gear read, loose parts, mastered ones", () => {
  const gear: GearCopy[] = [
    { type: CATCHMOON, f: 8, p: 0, s: "Pistols", m: [CATCHMOON, GIBBER, KILLSTREAM] },
    { type: PARA, f: 0, p: 0, s: "MoaPets", m: [PARA] },
  ];
  const m = buildModel(bundle([row(CATCHMOON, "Catchmoon", 1)]), undefined, null, null, null, recipes, gear);
  const h = familyHoldings(m, "kitgun");
  assert.deepEqual(h.copies, [{ name: "Catchmoon · Gibber · Killstream", slot: "Secondary", gilded: true }]);
  assert.deepEqual(h.loose, [{ name: "Catchmoon", count: 1 }]);
  assert.equal(h.gearKnown, true);
  assert.equal(planModular(m, PICK)!.built, true, "this exact combination is built already");
  assert.equal(planModular(m, { ...PICK, slot: "primary", parts: { ...PICK.parts, grip: choicesFor("kitgun", "primary")[1].names[0], loader: "Killstream" } })?.built ?? false, false);
  assert.deepEqual(familyHoldings(m, "moa").copies.map((c) => c.name), ["Para"]);
});

test("without an inventory read the page says what it can't know, and every part is 'not known'", () => {
  const m = buildModel(bundle([], 0), undefined, null, null, null, null, null);
  const p = planModular(m, PICK)!;
  assert.ok(p.parts.every((x) => x.state === "unknown"));
  const said = unknowns(m, "kitgun");
  assert.equal(said.length, 3);
  assert.match(said[0], /No inventory read yet/);
  assert.match(said[1], /kitguns you've built aren't known/);
  assert.match(said[2], /recipes aren't read yet/);
  const h = familyHoldings(m, "kitgun");
  assert.deepEqual([h.inventoryRead, h.gearKnown, h.loose], [false, false, []]);
  // With a read, a gear read and the recipes: nothing left unknown.
  assert.deepEqual(unknowns(buildModel(bundle([row(GIBBER, "Gibber", 1)]), undefined, null, null, null, recipes, []), "kitgun"), []);
});
