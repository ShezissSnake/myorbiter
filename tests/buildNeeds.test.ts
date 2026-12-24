// What a build still needs, as its card says it (buildNeeds.ts): the same count as Your builds, one
// total that is the rows' prices added up, and each row's words once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";
import { missing, type Build } from "../src/lib/core/builds";
import { buildCount, buildStatus, heldWord } from "../src/lib/core/buildsPage";
import { buildNeeds, buyable, costTip, needText } from "../src/lib/core/buildNeeds";
import { CATALOG, P, build } from "./support/buildsCatalog";

const row = (item_id: string, name: string, category: string, quantity: number, rank: number | null = null): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank, max_rank: null });
const SURE = "/Lotus/Upgrades/Mods/Warframe/Expert/AvatarKnockdownResistanceModExpert";
const sure: CatalogItem = { uniqueName: SURE, name: "Primed Sure Footed", category: "Mods", type: "Warframe Mod", polarity: "naramon", baseDrain: 4, maxRank: 10, rarity: "Legendary", tradable: false };
const PRICES = { "Split Chamber": 12.4, "Vital Sense": 7.4, "Primary Merciless": 3, "Primed Sure Footed": 99 };

function report(b: Build, inventory: InventoryRow[], prices: Record<string, number> = PRICES, max_rank_prices: Record<string, number> = {}) {
  const bundle = { observed_at: null, inventory, catalog: [...CATALOG, sure], relics: [], prices: { prices, max_rank_prices } } as unknown as Bundle;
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
  assert.equal(buildStatus(c), `${n.get.length} missing, ${n.unchecked.length} couldn't be checked`);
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
  assert.equal(n.total, "2 mods and 1 arcane to get, about 52 platinum");
  assert.equal(n.total.match(/\d+(?= platinum)/)![0], String(n.get.reduce((s, l) => s + (l.cost ?? 0), 0)));
  // Serration is held: ranking it costs Endo, never platinum.
  assert.equal(of("Serration").cost ?? null, null);
  assert.equal(buyable(of("Serration")), false);
  assert.equal(needText(of("Serration")), "Held at rank 5, wanted at 10");
  assert.match(needText(of("Primary Merciless")), /^11 of 21 copies to go\. /);
  assert.equal(costTip(of("Primary Merciless")), "11 copies at the daily median on warframe.market, unranked");
});

test("an arcane is priced as on Arcanes: one at max rank when that costs less, and only for a build that wants max rank", () => {
  const at = (rank?: number) => report(build(P.braton, [], { arcanes: [{ path: P.merciless, ...(rank == null ? {} : { rank }) }] }), BRATON, PRICES, { "Primary Merciless": 50 }).lines.find((l) => l.kind === "arcane")!;
  assert.equal(at().cost, 50);
  assert.match(costTip(at()), /^One at max rank/);
  assert.equal(at(3).cost, 30);
  assert.equal(at(3).costMaxed ?? false, false);
});

test("a mod without a price is said as not in the total, and so is what isn't a mod", () => {
  const r = report(build(P.rhino, [P.vitality, SURE, P.splitChamber], { shards: [{ colour: "crimson", tauforged: false }] }), []);
  const n = buildNeeds(r);
  assert.equal(n.total, "3 mods to get, about 12 platinum");
  assert.match(n.left, /^Not in the total: /);
  for (const x of [/Rhino Prime(,|\.)/, /Vitality \(no price known\)/, /Primed Sure Footed \(not tradable\)/, /Crimson Archon Shard/]) assert.match(n.left, x);
  assert.doesNotMatch(n.left, /Split Chamber/);
  // A Daily Tribute mod can't be traded: no price, whatever the price file holds, and no seller to find.
  const s = r.lines.find((l) => l.path === SURE)!;
  assert.deepEqual([s.price, s.cost, s.untradable, buyable(s)], [null, null, true, false]);
});

test("no figure is made up: no price at all, nothing to buy, nothing missing", () => {
  const b = build(P.braton, [P.splitChamber]);
  assert.equal(buildNeeds(report(b, BRATON, {})).total, "1 mod to get, no price known");
  assert.equal(buildNeeds(report(b, BRATON, {})).left, "", "no figure, so nothing is left out of one");
  assert.equal(buildNeeds(report(build(P.rhino, [SURE]), [row(P.rhino, "Rhino Prime", "warframe", 1)])).total, "1 mod to get, not tradable");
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
