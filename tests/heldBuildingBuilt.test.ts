// A part or an item is a blueprint in hand, in the Foundry (building, or built and waiting to be
// claimed) or built, and every page says which. The part blueprints are the game's own paths, as its
// published recipes pair them (tests/fixtures/partBlueprints.json: what is built, then its blueprint).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./wikiFiles";
import { buildModel } from "../src/lib/core/model";
import { collectionItem, partWords } from "../src/lib/core/collection";
import { buildPlan, readyTag, type RecipeData } from "../src/lib/core/buildPlan";
import { foundryBuilds, foundryTag } from "../src/lib/core/foundry";
import { familyOf, partOfBlueprint } from "../src/lib/core/modular";
import { masteryRows, partRows, setRows } from "../src/lib/core/views";
import { wishItem } from "../src/lib/core/wishlist";
import { missing } from "../src/lib/core/builds/missing";
import type { SavedBuild } from "../src/lib/core/builds/uses";
import { sellTargets } from "../src/lib/core/bulk";
import { spareRows } from "../src/lib/core/spares";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const T = "/Lotus/Types/";
const PARTS = Object.fromEntries(
  Object.entries(JSON.parse(read("tests/fixtures/partBlueprints.json")) as Record<string, Record<string, string>>).map(([name, r]) => [name, Object.entries(r).map(([part, bp]) => [T + part, T + bp] as const)]),
);
const demo = JSON.parse(read("demo/dev-bundle.json")) as Bundle;
const recipes = JSON.parse(read("demo/dev-recipe-data.json")) as RecipeData;
const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const inv = (item_id: string, name: string, category: string, quantity = 1, extra: Partial<InventoryRow> = {}): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra });
/** The demo's catalog with an inventory of the test's own. `ready`: when each build in the Foundry is done; `saved`: the player's saved builds. */
const model = (o: { held?: InventoryRow[]; foundry?: Record<string, number>; ready?: [string, number][]; recipes?: RecipeData | null; bundle?: Partial<Bundle>; saved?: SavedBuild[] } = {}) =>
  buildModel({ ...demo, ...o.bundle, observed_at: 1, inventory: o.held ?? [] }, undefined, o.foundry ?? null, null, null, o.recipes === undefined ? recipes : o.recipes, null, null, null, o.saved ?? [], o.ready ?? null);
const byName = new Map<string, CatalogItem>([...buildModel({ ...demo, inventory: [] }).catalogByUnique.values()].map((i) => [i.name, i]));
const item = (name: string) => byName.get(name)!;
const card = (m: ReturnType<typeof model>, name: string) => collectionItem(m, m.catalogByUnique.get(item(name).uniqueName)!);
const row = (m: ReturnType<typeof model>, name: string) => masteryRows(m).find((r) => r.unique === item(name).uniqueName)!;
const main = (name: string) => item(name).components!.find((c) => c.name === "Blueprint")!.uniqueName;
const need = (name: string, part: string) => item(name).components!.find((c) => c.uniqueName === part)?.itemCount ?? 1;
/** Everything a build takes that isn't a part, plenty of it, and its own blueprint. */
const rest = (name: string) => [
  inv(main(name), `${name} Blueprint`, "blueprint"),
  ...[...new Set([...item(name).components!.map((c) => c.uniqueName), ...Object.values(recipes.recipes).flatMap((r) => r.i.map(([p]) => p))])].filter((u) => /\/Items\/|\/Gameplay\/(?!.*\/Mechs\/)|\/Fish\//.test(u)).map((u) => inv(u, u.split("/").pop()!, "resource", 1_000_000)),
];
const WEAPONS = Object.keys(PARTS).filter((n) => !["Gauss", "Atlas", "Mesa"].includes(n));

test("a held part blueprint isn't missing, for each item whose parts have blueprints of their own", () => {
  assert.equal(WEAPONS.length, 36, "the report's 32, and the Necramechs and their arch-guns");
  for (const n of [...WEAPONS, "Gauss", "Atlas", "Mesa"]) {
    const m = model({ held: [inv(main(n), `${n} Blueprint`, "blueprint"), ...PARTS[n].map(([part, bp]) => inv(bp, "A part blueprint", "blueprint", need(n, part)))] });
    const short = card(m, n).parts.filter((p) => !p.resource && p.have < p.required).map((p) => p.label);
    assert.deepEqual(short, [], `${n}: Foundry`);
    assert.equal(row(m, n).status, "build", `${n}: Mastery`);
    assert.doesNotMatch(row(m, n).acq.how, /still to get/, `${n}: Mastery's words`);
    assert.deepEqual(wishItem(m, item(n).uniqueName)!.missing, [], `${n}: Wishlist`);
    assert.deepEqual(buildPlan(m, item(n), recipes).parts.filter((p) => p.state !== "blueprint").map((p) => p.label), ["Blueprint"], `${n}: the item's details`);
  }
});

test("a part held as a blueprint still takes its own resources and credits; a built one doesn't", () => {
  const [[part, bp]] = PARTS.Keratinos;
  const r = recipes.recipes[part];
  const as = (path: string) => buildPlan(model({ held: [inv(path, "Part", "blueprint", need("Keratinos", part))] }), item("Keratinos"), recipes);
  assert.equal(need("Keratinos", part), 2);
  assert.equal(as(bp).credits - as(part).credits, 2 * r.c, "both of the two still to build");
  const total = (p: ReturnType<typeof buildPlan>) => p.resources.reduce((n, x) => n + x.need, 0);
  assert.equal(total(as(bp)) - total(as(part)), 2 * r.i.reduce((n, [, c]) => n + c, 0));
});

for (const n of ["Gauss", "Trumna", "Ambassador", "Arbucep", "Voidrig", "Aksondol"]) {
  test(`${n}: no 'Can build now' while a part is in the Foundry, on any page`, () => {
    const [[part, bp], ...others] = PARTS[n];
    const count = need(n, part);
    const held = [...rest(n), ...others.map(([p]) => inv(p, "Part", "resource", need(n, p)))];
    const label = card(model(), n).parts.find((p) => !p.resource && p.label !== "Blueprint" && item(n).components!.find((c) => c.name === p.label)?.uniqueName === part)!.label;
    for (const recipesRead of [recipes, null]) {
      const at = (ready: number | null) => model({ held, foundry: { [bp]: count }, ready: ready == null ? [] : Array.from({ length: count }, () => [bp, ready] as [string, number]), recipes: recipesRead });
      const m = at(NOW + 2 * HOUR);
      const c = card(m, n);
      const t = readyTag(c, "card", undefined, NOW);
      assert.deepEqual([t.tier, t.label], ["wait", `${label} still building`]);
      assert.match(t.title, new RegExp(`the ${label} is still in your Foundry: claim it there first`));
      const r = row(m, n);
      assert.equal(r.status, "build");
      assert.notEqual(r.buildTier, "now");
      assert.match(r.acq.how, new RegExp(`the ${label} is still in your Foundry`));
      assert.deepEqual(readyTag({ tier: r.buildTier === "parts" ? null : r.buildTier, short: r.buildNames, waiting: r.waiting }, "card", r.buildShort, NOW).label, t.label);
      // Done: it says so, and still can't be built from before it is claimed.
      assert.deepEqual([readyTag(card(at(NOW - 1), n), "card", undefined, NOW).tier, readyTag(card(at(NOW - 1), n), "card", undefined, NOW).label], ["wait", `Claim the ${label}`]);
      // When it's done wasn't read: neither is claimed to be so.
      assert.equal(readyTag(card(at(null), n), "card", undefined, NOW).label, `${label} in the Foundry`);
    }
    const all = model({ held: [...held, inv(part, "Part", "resource", count)] });
    assert.equal(readyTag(card(all, n)).label, "Can build now", "claimed: now it can");
  });
}

test("a relic prime, whose parts are counted by name: held as blueprints it can be built, with one in the Foundry it waits", () => {
  const parts = item("Rhino Prime").components!.filter((c) => c.ducats != null && c.name !== "Blueprint");
  const bp = (c: { uniqueName: string }) => c.uniqueName.replace(/Component$/, "Blueprint");
  const hold = (cs: typeof parts) => [...rest("Rhino Prime"), ...cs.map((c) => inv(bp(c), `Rhino Prime ${c.name} Blueprint`, "prime_part"))];
  const orokin = rest("Rhino Prime");
  assert.ok(parts.length === 3 && orokin.length > 1);
  assert.equal(card(model({ held: hold(parts) }), "Rhino Prime").waiting.length, 0);
  assert.equal(row(model({ held: hold(parts) }), "Rhino Prime").status, "build");
  const [one, ...others] = parts;
  const m = model({ held: hold(others), foundry: { [bp(one)]: 1 }, ready: [[bp(one), NOW + HOUR]] });
  assert.equal(readyTag(card(m, "Rhino Prime"), "card", undefined, NOW).label, `${one.name} still building`);
  assert.deepEqual([row(m, "Rhino Prime").status, row(m, "Rhino Prime").waiting!.map((w) => w.label)], ["build", [one.name]]);
  assert.match(row(m, "Rhino Prime").acq.how, /still in your Foundry: claim it there first/);
  // Claimed: the built part is no blueprint, and nothing waits.
  const claimed = model({ held: [...hold(others), inv(one.uniqueName, `Rhino Prime ${one.name}`, "prime_part")] });
  assert.deepEqual([card(claimed, "Rhino Prime").waiting, card(claimed, "Rhino Prime").parts.find((p) => p.label === one.name)!.built], [[], 1]);
});

test("a build that waits never says it can be built, even with the parts unnamed", () => {
  const t = readyTag({ tier: "wait", short: [] });
  assert.deepEqual([t.tier, t.label], ["wait", "Parts in the Foundry"]);
  assert.match(t.sentence, /still in your Foundry: claim it there first/);
});

test("one of two in the Foundry isn't enough, and one held and one building is", () => {
  const [[part, bp], ...others] = PARTS.Aksondol;
  assert.equal(need("Aksondol", part), 2);
  const held = [...rest("Aksondol"), ...others.map(([p]) => inv(p, "Part", "resource", need("Aksondol", p)))];
  const one = model({ held, foundry: { [bp]: 1 } });
  assert.deepEqual([card(one, "Aksondol").buildable, row(one, "Aksondol").status], [false, "parts"]);
  assert.equal(buildPlan(one, item("Aksondol"), recipes).tier, "parts");
  const both = model({ held: [...held, inv(part, "Part", "resource", 1)], foundry: { [bp]: 1 } });
  assert.deepEqual([card(both, "Aksondol").buildable, row(both, "Aksondol").status], [true, "build"]);
});

test("a weapon it is built from counts once claimed: Akbronco waits for a Bronco in the Foundry", () => {
  const bronco = item("Bronco").uniqueName;
  const held = [...rest("Akbronco"), inv(bronco, "Bronco", "weapon", 1)];
  const m = model({ held, foundry: { [main("Bronco")]: 1 }, ready: [[main("Bronco"), NOW + HOUR]] });
  assert.equal(readyTag(card(m, "Akbronco"), "card", undefined, NOW).label, "Bronco still building");
  assert.match(row(m, "Akbronco").acq.how, /the Bronco is still in your Foundry/);
  assert.equal(readyTag(card(model({ held: [...held, inv(bronco, "Bronco", "weapon", 1)] }), "Akbronco")).label, "Can build now");
});

test("builds show the item's real name, and its mastery points when it gives them", () => {
  for (const i of byName.values()) {
    const bp = i.masterable && i.components?.find((c) => c.name === "Blueprint")?.uniqueName;
    if (!bp || i.uniqueName !== demo.catalog.find((c) => c.components?.some((x) => x.uniqueName === bp))?.uniqueName) continue;
    const [b] = foundryBuilds(model(), [[bp, NOW]], NOW);
    assert.equal(b.name, i.name, bp);
    assert.equal(b.points == null, !!familyOf(i.uniqueName), i.name);
  }
  const of = (bp: string) => foundryBuilds(model(), [[bp, NOW]], NOW)[0];
  assert.deepEqual([of(main("Ignis")).name, of(main("Ignis")).points, of(main("Opticor")).points, of(main("Mios")).points], ["Ignis", 3000, 3000, 3000]);
  assert.deepEqual([of(main("Balla")).name, of(main("Balla")).points], ["Balla", null], "a strike gives nothing until it is a zaw");
  assert.equal(of("/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartABlueprint").name, "Raplak Prism");
  assert.equal(of("/Lotus/Weapons/Infested/Pistols/InfKitGun/Barrels/InfBarrelEgg/InfModularBarrelEggBlueprint").name, "Sporelacer");
});

test("a part being built has the name of the item it goes into", () => {
  for (const [n, parts] of Object.entries(PARTS)) for (const [part, bp] of parts) {
    const owners = [...byName.values()].filter((i) => i.components?.some((c) => c.uniqueName === part)).map((i) => {
      const c = i.components!.find((x) => x.uniqueName === part)!.name;
      return c.startsWith(`${i.name} `) ? c : `${i.name} ${c}`;
    });
    const [b] = foundryBuilds(model(), [[bp, NOW]], NOW);
    assert.ok(owners.includes(b.name), `${n}: ${bp} is ${b.name}, not one of ${owners.join(", ")}`);
    assert.equal(b.points, null);
  }
  assert.equal(foundryBuilds(model(), [[PARTS.Atlas[0][1], NOW]], NOW)[0].name.split(" ")[0], "Atlas");
});

test("a caught Predasite or Vulpaphyla has its next step on Foundry and Wishlist, as on Mastery", () => {
  for (const n of ["Vizier Predasite", "Sly Vulpaphyla"]) {
    const held = [inv(`${T}Items/Deimos/WoundedInfestedExampleRare`, n, "resource")];
    const m = model({ held });
    const c = card(m, n);
    assert.deepEqual([c.step, c.stepTag, c.owned, c.buildable], ["revive", "Captured · revive it", false, false], n);
    assert.equal(c.stepHow, row(m, n).acq.how);
    assert.match(c.stepHow!, /^You've captured one: revive it with Son/);
    assert.equal(wishItem(m, item(n).uniqueName)!.c.step, "revive");
    // Revived: gilding it is next, whatever else is caught.
    assert.notEqual(card(model({ held: [...held, inv(item(n).uniqueName, n, "companion")] }), n).step, "revive");
    assert.equal(card(model({ held: [...held, inv(item(n).uniqueName, n, "companion", 0, { mastered: true })] }), n).step, null);
  }
});

test("a MOA's or hound's blueprint gives the part's own path", () => {
  const heads = [...byName.values()].filter((i) => /MoaPetHead|ZanukaPetPartHead/.test(i.uniqueName));
  assert.equal(heads.length, 7);
  for (const h of heads) assert.equal(partOfBlueprint(h.components!.find((c) => c.name === "Blueprint")!.uniqueName), h.uniqueName);
});

test("Builds never says 'You have it.' of something in the Foundry", () => {
  const line = (m: ReturnType<typeof model>, n: string) => missing({ id: "x", item: item(n).uniqueName, kind: "primary", name: "x", mods: [], arcanes: [], shards: [], tier: "low", source: "own", at: 0 } as never, m).lines[0];
  const PRISM = "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartABlueprint";
  for (const [n, bp] of [["Braton", main("Braton")], ["Raplak Prism", PRISM]]) {
    const l = line(model({ foundry: { [bp]: 1 } }), n);
    assert.equal(l.have, "short", n);
    assert.match(l.text, /^In your Foundry/, n);
  }
  assert.equal(line(model({ held: [inv(item("Braton").uniqueName, "Braton", "weapon")], foundry: { [main("Braton")]: 1 } }), "Braton").text, "You have it.");
  const loose = line(model({ held: [inv(item("Raplak Prism").uniqueName, "Raplak Prism", "weapon")] }), "Raplak Prism");
  assert.deepEqual([loose.have, /^You hold the prism/.test(loose.text)], ["short", true], "a prism isn't an amp yet");
});

test("a build in the Foundry changes the words on what is spare, never what is spare", () => {
  const RHINO = item("Rhino Prime").uniqueName;
  const prices = demo.prices;
  const set = item("Rhino Prime").components!.filter((c) => c.ducats != null).map((c) => inv(c.uniqueName.replace(/Component$/, "Blueprint"), c.name === "Blueprint" ? "Rhino Prime Blueprint" : `Rhino Prime ${c.name} Blueprint`, "prime_part", 2));
  const inFoundry = model({ held: set, foundry: { [main("Rhino Prime")]: 1 }, bundle: { prices } });
  const built = model({ held: [...set, inv(RHINO, "Rhino Prime", "frame")], bundle: { prices } });
  const advice = { platPerDucat: 0, minPlat: 0 } as never;
  const plan = (m: ReturnType<typeof model>, sellAs: "sets" | "parts") => sellTargets(m, { ...defaultSparesRules(), prime: { ...defaultSparesRules().prime, on: true, sellAs, onlyRelicsHeld: false } } as never, advice);
  for (const as of ["sets", "parts"] as const) {
    const [a, b] = [plan(inFoundry, as), plan(built, as)];
    assert.ok(a.length, `${as}: something is planned`);
    const bare = (xs: typeof a) => xs.map(({ why, hold, ...x }) => ({ ...x, hold: hold?.takeDown }));
    assert.deepEqual(bare(a), bare(b));
    for (const x of a) assert.doesNotMatch(x.why, /\bbuilt\b/i, x.why);
    assert.ok(a.some((x) => /in your Foundry/i.test(x.why)), JSON.stringify(a.map((x) => x.why)));
  }
  assert.deepEqual(setRows(inFoundry).map((s) => [s.completeSets, s.sellable]), setRows(built).map((s) => [s.completeSets, s.sellable]));
  assert.deepEqual(partRows(inFoundry).map((p) => [p.name, p.keep, p.spare]), partRows(built).map((p) => [p.name, p.keep, p.spare]));
  const why = (m: ReturnType<typeof model>) => spareRows(m).filter((r) => r.name.startsWith("Rhino Prime")).map((r) => r.why).join("\n");
  assert.match(why(built), /Rhino Prime is built/);
  assert.match(why(inFoundry), /Rhino Prime is in your Foundry/);
  assert.doesNotMatch(why(inFoundry), /is built/);
});

test("an item in the Foundry says so in the same words on every page: building, to claim, or no time read", () => {
  const bp = main("Braton");
  const at = (ready: [string, number][]) => model({ foundry: { [bp]: 1 }, ready });
  const u = item("Braton").uniqueName;
  const tag = (ready: [string, number][]) => foundryTag(at(ready), { unique: u }, NOW)!;
  assert.deepEqual([tag([[bp, NOW - 1]]).label, tag([[bp, NOW - 1]]).stage], ["Built · claim it", "claim"]);
  assert.match(tag([[bp, NOW + 2 * HOUR]]).label, /^Building · ready in /);
  assert.equal(tag([]).label, "In your Foundry");
  assert.match(row(at([]), "Braton").acq.how, /^In your Foundry: claim it once it's built/);
  assert.equal(foundryTag(model({ held: [inv(u, "Braton", "weapon")], foundry: { [bp]: 1 } }), { unique: u }, NOW), null, "one in hand as well");
  // A modular part: building until it's done, then its own step.
  const PRISM = "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartABlueprint";
  const prism = (t: number) => { const m = model({ foundry: { [PRISM]: 1 }, ready: [[PRISM, t]] }); return foundryTag(m, card(m, "Raplak Prism"), NOW)!.label; };
  assert.equal(prism(NOW - 1), "Claim, then assemble");
  assert.match(prism(NOW + HOUR), /^Building · ready in /);
});

test("every page takes an item's Foundry state from foundryTag, and no list calls a finished build only Ready", () => {
  for (const f of ["tabs/Foundry", "tabs/Mastery", "tabs/Wishlist", "tabs/Builds", "HoverCard", "ItemDetails"]) {
    const s = read(`src/lib/${f}.svelte`);
    assert.match(s, /foundryTag\(model, /, f);
    assert.doesNotMatch(s, />Building</, f);
  }
  for (const f of ["tabs/Foundry", "tabs/Home", "ui/SideWatch"]) {
    assert.match(read(`src/lib/${f}.svelte`), /b\.ready \? "Claim it" :/, f);
    assert.doesNotMatch(read(`src/lib/${f}.svelte`), /b\.ready \? "Ready"/, f);
  }
  assert.match(read("src/App.svelte"), /buildModel\([^\n]*settings\.game\.foundryReady, gearOld\)/, "the model has the finish times");
  assert.match(read("src/lib/tabs/Foundry.svelte"), /toGild < ownedOnly \? ", level the rest" : ""/, "no rest to level, none named");
});

test("a saved build for an item in the Foundry keeps its mod, and the item still says when it's done", () => {
  const RHINO = item("Rhino Prime").uniqueName;
  const MOD = item("Vitality").uniqueName;
  const mods = [10, 7, 0].map((rank) => inv(rank ? `${MOD}#${rank}` : MOD, "Vitality", "mod", 1, { rank, max_rank: 10 }));
  const parts = item("Rhino Prime").components!.filter((c) => c.ducats != null).map((c) => inv(c.uniqueName.replace(/Component$/, "Blueprint"), c.name === "Blueprint" ? "Rhino Prime Blueprint" : `Rhino Prime ${c.name} Blueprint`, "prime_part", 2));
  const saved: SavedBuild[] = [{ item: RHINO, kind: "warframe", mods: [{ path: MOD, rank: 7 }] }];
  const building = (o: { saved?: SavedBuild[] }) => model({ held: [...mods, ...parts], foundry: { [main("Rhino Prime")]: 1 }, ready: [[main("Rhino Prime"), NOW + 2 * HOUR]], ...o });
  const m = building({ saved });
  const spare = (x: ReturnType<typeof model>) => spareRows(x).filter((r) => r.name !== "Rhino Prime").map((r) => [r.name, r.rank, r.spare]);
  const seven = (x: ReturnType<typeof model>) => spareRows(x).find((r) => r.name === "Vitality" && r.rank === 7)!;
  // The build keeps the copy it uses, and only that changes.
  assert.equal(seven(building({})).spare, 1, "without the build, it's spare");
  assert.equal(seven(m).spare, 0);
  assert.match(seven(m).why, /your saved build for Rhino Prime/);
  const others = (x: ReturnType<typeof model>) => spareRows(x).filter((r) => r.name !== "Vitality").map((r) => [r.name, r.spare, r.why]);
  assert.deepEqual(others(m), others(building({})));
  // The item's finish time is read from its own place, and the words on its parts are the Foundry's.
  assert.deepEqual(m.finishTimes(main("Rhino Prime")), [NOW + 2 * HOUR]);
  assert.match(foundryTag(m, { unique: RHINO }, NOW)!.label, /ready in 2 h/);
  assert.match(spareRows(m).find((r) => r.name === "Rhino Prime Chassis Blueprint")!.why, /Rhino Prime is in your Foundry/);
  // Claimed, the same copies are spare: neither side changes what the other keeps.
  const built = model({ held: [...mods, ...parts, inv(RHINO, "Rhino Prime", "frame")], saved });
  assert.deepEqual(spare(m), spare(built));
});

test("while an item is in the Foundry, its details say what is left in hand, and 'used' only where nothing is", () => {
  const RHINO = "Rhino Prime";
  const parts = item(RHINO).components!.filter((c) => c.ducats != null);
  const cell = item(RHINO).components!.find((c) => c.name === "Orokin Cell")!.uniqueName;
  const words = (held: InventoryRow[]) => {
    const m = model({ held, foundry: { [main(RHINO)]: 1 }, ready: [[main(RHINO), NOW + HOUR]] });
    return Object.fromEntries(card(m, RHINO).parts.map((p) => [p.label, partWords(card(m, RHINO), p, NOW)]));
  };
  const spare = words([...parts.map((c) => inv(c.uniqueName.replace(/Component$/, "Blueprint"), c.name === "Blueprint" ? `${RHINO} Blueprint` : `${RHINO} ${c.name} Blueprint`, "prime_part", 2)), inv(cell, "Orokin Cell", "resource", 1_000_000)]);
  for (const c of parts) assert.equal(spare[c.name], "2 in hand", c.name);
  assert.equal(spare["Orokin Cell"], "1,000,000 in hand");
  const none = words([]);
  for (const c of parts) assert.equal(none[c.name], "In the build", c.name);
  assert.equal(none["Orokin Cell"], "Used");
  assert.match(read("src/lib/ItemDetails.svelte"), /\{partWords\(c, p\)\}/);
});

test("a caught Predasite says its next step on Builds too", () => {
  assert.match(read("src/lib/tabs/Builds.svelte"), /const caught = item && reviveNext\(model, item\);\n\s*if \(caught\) return \{ label: caught\.tag/);
});
