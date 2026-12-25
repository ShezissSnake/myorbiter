// What a build still needs, as its card says it (buildNeeds.ts): the same count as Your builds, one
// total that is the rows' prices added up, and each row's words once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";
import { missing, PATHS, tierOf, type Build, type MissingLine } from "../src/lib/core/builds";
import { buildCount, buildStatus, capacityWords, cheapestSeller, extrasWords, heldWord } from "../src/lib/core/buildsPage";
import { describe } from "../src/lib/core/describe";
import type { BookOrder } from "../src/lib/core/market";
import { buildNeeds, buyable, costTip, lineName, needOf, needText, sellerRank } from "../src/lib/core/buildNeeds";
import { CATALOG, P, build } from "./support/buildsCatalog";

const row = (item_id: string, name: string, category: string, quantity: number, rank: number | null = null): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank, max_rank: null });
const SURE = "/Lotus/Upgrades/Mods/Warframe/Expert/AvatarKnockdownResistanceModExpert";
const sure: CatalogItem = { uniqueName: SURE, name: "Primed Sure Footed", category: "Mods", type: "Warframe Mod", polarity: "naramon", baseDrain: 4, maxRank: 10, rarity: "Legendary", tradable: false };
const PRICES = { "Split Chamber": 12.4, "Vital Sense": 7.4, "Primary Merciless": 3, "Primed Sure Footed": 99 };

function report(b: Build, inventory: InventoryRow[], prices: Record<string, number> = PRICES, max_rank_prices: Record<string, number> = {}, more: CatalogItem[] = []) {
  const bundle = { observed_at: null, inventory, catalog: [...CATALOG, sure, ...more], relics: [], prices: { prices, max_rank_prices } } as unknown as Bundle;
  return missing(b, buildModel(bundle, undefined, null, null, null, null, null));
}
const BRATON = [row(P.braton, "Braton", "weapon", 1), row(`${P.serration}#5`, "Serration", "mod", 1, 5)];

test("the card counts as Your builds does: lines it couldn't check are a group of their own", () => {
  const r = report(build(P.braton, [P.serration, P.splitChamber, P.vitalSense, P.pointStrike, P.hellfire, P.infectedClip, P.stormbringer, P.vigilante], { arcanes: [{ path: P.merciless }] }), BRATON);
  const n = buildNeeds(r);
  const c = buildCount(r);
  assert.ok(n.unchecked.length > 0 && n.get.length > 0);
  assert.equal(n.get.length, c.todo);
  assert.equal(n.unchecked.length, c.unchecked);
  assert.equal(n.have.length, c.have);
  assert.equal(buildStatus(c), `${c.get} to get, ${c.rank} to rank up, ${n.unchecked.length} couldn't be checked`);
  assert.ok(n.unchecked.every((l) => l.have === "unknown" && !buyable(l)));
  // The card says that count, and "You have everything" only when nothing is left unchecked.
  const card = readFileSync(new URL("../src/lib/ui/builds/BuildCard.svelte", import.meta.url), "utf8");
  assert.match(card, /buildStatus\(buildCount\(report\)\)/);
  assert.match(card, /\{#if readyBuild\(report\)\}/);
  assert.doesNotMatch(card, /to get<\/span>/);
});

test("the total is the rows' prices added up: mods once, an arcane by the copies still to go", () => {
  const r = report(build(P.braton, [P.serration, P.splitChamber, P.vitalSense], { arcanes: [{ path: P.merciless }] }), [...BRATON, row(P.merciless, "Primary Merciless", "arcane", 10)]);
  const n = buildNeeds(r);
  const of = (name: string) => r.lines.find((l) => l.name === name)!;
  // Rounded as each row shows it: 12 + 7, not 19.8 rounded to 20.
  assert.deepEqual([of("Split Chamber").cost, of("Vital Sense").cost, of("Primary Merciless").cost], [12, 7, 33]);
  assert.equal(n.total, "2 mods and 1 arcane, about 52 platinum");
  assert.equal(n.total.match(/\d+(?= platinum)/)![0], String(n.get.reduce((s, l) => s + (l.cost ?? 0), 0)));
  // Serration is held: ranking it costs Endo, never platinum.
  assert.equal(of("Serration").cost ?? null, null);
  assert.equal(buyable(of("Serration")), false);
  assert.equal(needText(of("Serration")), "Held at rank 5, wanted at 10");
  assert.match(needText(of("Primary Merciless")), /^11 of 21 copies to go\. /);
  assert.equal(costTip(of("Primary Merciless")), "11 copies, unranked. The daily price on warframe.market: what it sold for, or what sellers ask when few sold");
});

test("an arcane is priced as on Arcanes: one at max rank when that costs less, and only for a build that wants max rank", () => {
  const at = (rank?: number) => report(build(P.braton, [], { arcanes: [{ path: P.merciless, ...(rank == null ? {} : { rank }) }] }), BRATON, PRICES, { "Primary Merciless": 50 }).lines.find((l) => l.kind === "arcane")!;
  assert.equal(at().cost, 50);
  assert.match(costTip(at()), /^One at max rank/);
  assert.equal(at(3).cost, 30);
  assert.equal(at(3).costMaxed ?? false, false);
});

test("an arcane priced as one at max rank says so in its row, and Find seller asks for that rank", () => {
  const at = (max: Record<string, number>, held: InventoryRow[] = []) => report(build(P.braton, [], { arcanes: [{ path: P.merciless }] }), [...BRATON, ...held], PRICES, max).lines.find((l) => l.kind === "arcane")!;
  const maxed = at({ "Primary Merciless": 50 });
  assert.match(needText(maxed), /^21 of 21 copies to go; the price is for one at max rank\. /);
  const loose = at({ "Primary Merciless": 90 });
  assert.match(needText(loose), /^21 of 21 copies to go\. /);
  // 11 copies to go come to 33 loose, under the maxed one's 50: the loose price, so an unranked seller.
  assert.equal(at({ "Primary Merciless": 50 }, [row(P.merciless, "Primary Merciless", "arcane", 10)]).costMaxed ?? false, false);

  // The rank asked for is the market item's own; a thing without ranks has none.
  assert.equal(sellerRank(5, maxed.costMaxed), 5);
  assert.equal(sellerRank(5, loose.costMaxed), 0);
  assert.equal(sellerRank(3, true), 3);
  assert.equal(sellerRank(null, true), null);
  assert.equal(sellerRank(undefined, false), null);
  const sell = (name: string, platinum: number, rank: number): BookOrder => ({ id: name, type: "sell", platinum, quantity: 1, rank, subtype: null, visible: true, user: { id: name, ingameName: name, status: "ingame", platform: null, crossplay: null } });
  const book = [sell("Loose", 3, 0), sell("Partly", 20, 3), sell("Maxed", 52, 5)];
  const s = cheapestSeller(book, "Primary Merciless", sellerRank(5, maxed.costMaxed), null)!;
  assert.deepEqual([s.name, s.platinum, s.sellers], ["Maxed", 52, 1]);
  assert.match(s.whisper!, /"Primary Merciless \(rank 5\)" for 52 platinum/);
  assert.equal(cheapestSeller(book, "Primary Merciless", sellerRank(5, loose.costMaxed), null)!.name, "Loose");

  const src = (f: string) => readFileSync(new URL(`../src/lib/ui/builds/${f}`, import.meta.url), "utf8");
  assert.match(src("BuildCard.svelte"), /<SellerWhisper [^>]*maxed=\{!!l\.costMaxed\}/);
  assert.match(src("SellerWhisper.svelte"), /cheapestSeller\(book, it\.name, sellerRank\(it\.maxRank, maxed\)/);
});

test("mods players can't trade: Umbral, Sacrificial and Flawed ones have no price and no seller to find", () => {
  // Per the wiki's Trading, Flawed Mods, Sacrificial Steel and Sacrificial Pressure pages.
  const extra = (uniqueName: string, name: string, x: Partial<CatalogItem> = {}): CatalogItem => ({ uniqueName, name, category: "Mods", type: "Melee Mod", polarity: "madurai", baseDrain: 4, maxRank: 5, rarity: "Rare", tradable: true, ...x });
  const EX = "/Lotus/Upgrades/Mods/Example/";
  const more = [
    extra(`${EX}SteelMod`, "Sacrificial Steel"),
    extra(`${EX}PressureMod`, "Sacrificial Pressure"),
    // Names and paths that only look like those families, and one the catalog wrongly marks: all have a market price.
    extra("/Lotus/Types/Sentinels/SentinelPrecepts/RevivePlayer", "Sacrifice"),
    extra("/Lotus/Powersuits/Excalibur/ExcaliburUmbraPassiveAugmentCard", "Warrior's Rest"),
    extra("/Lotus/Upgrades/Mods/Pistol/Expert/WeaponCritChanceModBeginnerExpert", "Primed Pistol Gambit"),
    extra("/Lotus/Upgrades/Mods/Immortal/ImmortalThreeMod", "Jahu", { tradable: false }),
  ];
  // One line each: a build holds at most eight mods, and the price file has a price for every name.
  const line = (path: string) => {
    const name = [...CATALOG, ...more].find((c) => c.uniqueName === path)!.name;
    const r = report(build(P.braton, [path, P.vitalSense]), BRATON, { [name]: 25, "Vital Sense": 7 }, {}, more);
    return { l: r.lines.find((x) => x.path === path)!, n: buildNeeds(r) };
  };
  for (const path of [P.umbralVitality, P.umbralFiber, P.umbralIntensify, `${EX}SteelMod`, `${EX}PressureMod`, P.serrationFlawed]) {
    const { l, n } = line(path);
    assert.deepEqual([l.have, l.price, l.cost, l.untradable, buyable(l)], ["missing", null, null, true, false], path);
    assert.equal(costTip(l), "Players can't trade it");
    assert.doesNotMatch(l.how ?? "", /platinum/);
    assert.equal(n.total, "2 mods, about 7 platinum");
    assert.equal(n.left, `Not in the total: ${lineName(l)} (not tradable).`);
  }
  // A Flawed mod has the full one's name in the catalog: it is told apart, as Serration itself can be traded.
  assert.equal(lineName(line(P.serrationFlawed).l), "Flawed Serration");
  for (const path of [P.serration, ...more.slice(2).map((c) => c.uniqueName)]) {
    const r = report(build(P.braton, [path]), [], { [[...CATALOG, ...more].find((c) => c.uniqueName === path)!.name]: 25 }, {}, more);
    const l = r.lines.find((x) => x.path === path)!;
    assert.deepEqual([l.cost, l.untradable, buyable(l), lineName(l)], [25, false, true, l.name], path);
  }
});

test("a mod without a price is said as not in the total, and so is what isn't a mod", () => {
  const r = report(build(P.rhino, [P.vitality, SURE, P.splitChamber], { shards: [{ colour: "crimson", tauforged: false }] }), []);
  const n = buildNeeds(r);
  assert.equal(n.total, "3 mods, about 12 platinum");
  assert.match(n.left, /^Not in the total: /);
  for (const x of [/Rhino Prime(,|\.)/, /Vitality \(no price known\)/, /Primed Sure Footed \(not tradable\)/, /Crimson Archon Shard/]) assert.match(n.left, x);
  assert.doesNotMatch(n.left, /Split Chamber/);
  // A Daily Tribute mod can't be traded: no price, whatever the price file holds, and no seller to find.
  const s = r.lines.find((l) => l.path === SURE)!;
  assert.deepEqual([s.price, s.cost, s.untradable, buyable(s)], [null, null, true, false]);
});

test("no figure is made up: no price at all, nothing to buy, nothing missing", () => {
  const b = build(P.braton, [P.splitChamber]);
  assert.equal(buildNeeds(report(b, BRATON, {})).total, "1 mod, no price known");
  assert.equal(buildNeeds(report(b, BRATON, {})).left, "", "no figure, so nothing is left out of one");
  assert.equal(buildNeeds(report(build(P.rhino, [SURE]), [row(P.rhino, "Rhino Prime", "warframe", 1)])).total, "1 mod, not tradable");
  assert.equal(buildNeeds(report(build(P.braton, [P.serration]), BRATON)).total, "", "a mod to rank is nothing to buy");
  const free = buildNeeds(report(build(P.braton, []), BRATON));
  assert.deepEqual([free.get.length, free.total, free.left], [0, "", ""]);
});

test("a missing mod's row: where it is got, without the price its own column shows", () => {
  const r = report(build(P.rhino, [P.primedContinuity]), [row(P.rhino, "Rhino Prime", "warframe", 1)], { "Primed Continuity": 80 });
  const text = (path: string) => needText(r.lines.find((l) => l.path === path)!);
  assert.equal(text(P.primedContinuity), "Primed, from Baro Ki'Teer");
  assert.equal(needText({ kind: "mod", name: "Example Mod", have: "missing", text: "Not held.", where: null }), "No source known to MyOrbiter");
});

test("Endo and credits, each against what is held", () => {
  assert.equal(heldWord({ need: 184_140, held: 182_400, short: 1_740 }), "1,740 short");
  assert.equal(heldWord({ need: 620, held: 182_400, short: 0 }), "182,400 held");
  assert.equal(heldWord({ need: 620, held: null, short: null }), "held not known");
});

test("what a line still takes: to get, to build or claim, or only to rank up", () => {
  const l = (x: Partial<MissingLine>): MissingLine => ({ kind: "mod", name: "x", have: "short", text: "", ...x });
  const table: [string, Partial<MissingLine>, ReturnType<typeof needOf>][] = [
    ["a mod not held", { have: "missing" }, "get"],
    ["a mod under the rank wanted", {}, "rank"],
    ["a mod held only above the rank wanted takes another copy", { another: true }, "get"],
    ["an arcane short of copies", { kind: "arcane", held: 3, need: 21 }, "get"],
    ["a shard too few", { kind: "shard", held: 1, need: 2 }, "get"],
    ["the item in the Foundry, or its loose part", { kind: "item" }, "build"],
    ["a part in the Foundry", { kind: "part" }, "build"],
    ["a Catalyst building, or its blueprint", { kind: "catalyst" }, "build"],
    ["a Forma short, blueprints for all of it", { kind: "forma", need: 3, held: 1, blueprints: 2, building: 0 }, "build"],
    ["a Forma short, blueprints for some of it", { kind: "forma", need: 3, held: 1, blueprints: 1, building: 0 }, "get"],
    ["the Forma on the copy count", { kind: "forma", need: 3, held: 0, blueprints: 1, building: 0, onCopy: 2 }, "build"],
    ["an Umbra Forma missing", { kind: "umbraForma", have: "missing", need: 1 }, "get"],
    ["in hand", { have: "ok" }, null],
    ["not checked", { kind: "helminth", have: "unknown" }, null],
  ];
  for (const [what, x, want] of table) assert.equal(needOf(l(x)), want, what);
});

test("the count: every line left is in one of the three, and the rows come in the same order", () => {
  const r = report(build(P.rhino, [P.vitality, P.splitChamber], { arcanes: [{ path: P.merciless }] }), [row(`${P.vitality}#3`, "Vitality", "mod", 1, 3)]);
  const c = buildCount(r);
  assert.equal(c.get + c.build + c.rank, c.todo);
  assert.deepEqual([c.get, c.build, c.rank], [3, 0, 1]);
  const kinds = buildNeeds(r).get.map((l) => needOf(l));
  assert.deepEqual(kinds, ["get", "get", "get", "rank"], "Vitality, to rank, comes after what is to get");
  assert.match(buildStatus(c), /^3 to get, 1 to rank up/);
  assert.equal(buildStatus({ of: 9, todo: 1, get: 0, build: 0, rank: 1, unchecked: 0 }), "1 to rank up");
  assert.equal(buildStatus({ of: 9, todo: 2, get: 1, build: 1, rank: 0, unchecked: 0 }), "1 to get, 1 to build or claim");
});

test("the folds say what they hold", () => {
  assert.equal(capacityWords({ drain: 59, capacity: 60, forma: 6, umbraForma: 0 }), "Capacity 59/60, 6 Forma, and why");
  assert.equal(capacityWords({ drain: 40, capacity: 74, forma: 2, umbraForma: 1 }), "Capacity 40/74, 2 Forma (1 Umbra), and why");
  assert.equal(capacityWords({ drain: 20, capacity: 30, forma: 0, umbraForma: 0 }), "Capacity 20/30, no Forma, and why");
  assert.equal(extrasWords({ riven: true, withIt: true, upgrades: true }), "Ideal riven, what goes with it, better mods to get");
  assert.equal(extrasWords({ riven: false, withIt: false, upgrades: true }), "Better mods to get");
  assert.equal(extrasWords({ riven: false, withIt: false, upgrades: false }), "");
});

test("a Flawed mod's hover card has its own name and copies, and no price", () => {
  const held = [row(`${P.serration}#5`, "Serration", "mod", 3, 5)];
  const at = (inventory: InventoryRow[]) => buildModel({ observed_at: null, inventory, catalog: CATALOG, relics: [], prices: { prices: { Serration: 25 }, max_rank_prices: { Serration: 60 } } } as unknown as Bundle, undefined, null, null, null, null, null);
  const flawed = describe(at(held), "Serration", P.serrationFlawed);
  assert.ok(flawed?.kind === "mod");
  assert.deepEqual([flawed.name, flawed.price, flawed.priceMax, flawed.untradable, flawed.row], ["Flawed Serration", null, null, true, null], "the full mod's three copies aren't its own");
  const full = describe(at(held), "Serration", P.serration);
  assert.ok(full?.kind === "mod");
  assert.deepEqual([full.name, full.price, full.priceMax, full.untradable], ["Serration", 25, 60, undefined]);
  // By name alone (a listing, a relic's reward) it is the full mod's name and price, as before.
  const byName = describe(at([row(`${P.serrationFlawed}#0`, "Serration", "mod", 1, 0)]), "Serration");
  assert.ok(byName?.kind === "mod");
  assert.deepEqual([byName.name, byName.price], ["Serration", 25]);
});

test("what is on its way is to build or claim: the item in the Foundry, a Catalyst's blueprint, Forma blueprints for all of it", () => {
  const b = build(P.braton, [P.serration]);
  const item = CATALOG.find((c) => c.uniqueName === P.braton)!;
  const count = (inventory: InventoryRow[], foundry: Record<string, number> = {}) => {
    const m = buildModel({ observed_at: null, inventory, catalog: CATALOG, relics: [], prices: { prices: PRICES, max_rank_prices: {} } } as unknown as Bundle, undefined, foundry, null, null, null, []);
    // The build takes a Catalyst and two Forma, whatever its mods drain.
    const r = missing(b, m, { tier: { ...tierOf(b, item, m.catalogByUnique), catalyst: true, forma: 2, umbraForma: 0, exilusAdapter: false, arcaneAdapter: false } });
    const c = buildCount(r);
    assert.equal(c.get + c.build + c.rank, c.todo);
    return Object.fromEntries(r.lines.map((l) => [l.kind, needOf(l)]));
  };
  const bp = (path: string, n: number) => row(path, "Blueprint", "resource", n);
  assert.deepEqual(count([]), { item: "get", mod: "get", catalyst: "get", forma: "get" });
  assert.deepEqual(count([row(`${P.serration}#5`, "Serration", "mod", 1, 5), bp(PATHS.catalystBlueprint, 1), bp(PATHS.formaBlueprint, 2)]), { item: "get", mod: "rank", catalyst: "build", forma: "build" });
  assert.equal(count([bp(PATHS.formaBlueprint, 1)]).forma, "get", "one blueprint of the two");
  assert.equal(count([], { [PATHS.catalystBlueprint]: 1 }).catalyst, "build", "one building");
});
