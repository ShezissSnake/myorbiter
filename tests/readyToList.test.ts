// Home's Ready to list, worked out by readyToList (core/readyToList.ts) on made-up lines: the
// minimums (an own one for a category), arcanes by rank and Every spare copy, the kinds Sell spares
// doesn't list, copies already on listings, and what the minimum leaves out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { homeSellRules, listsWorthKind, readyToList, type ReadyToListInput } from "../src/lib/core/readyToList";
import { defaultSparesRules, type SparesRules } from "../src/lib/core/sparesRules";
import { fixtureListings, fixtureMinimums, fixtureModel, fixtureTargets, fixtureWorth } from "./support/readyToListFixtures";

const input = (f: (r: SparesRules) => void = () => {}, x: Partial<ReadyToListInput> = {}): ReadyToListInput => {
  const spares = defaultSparesRules();
  f(spares);
  return { model: fixtureModel, worth: fixtureWorth, targets: fixtureTargets, spares, minimums: fixtureMinimums, advice: { minPlat: 5 }, index: null, listings: fixtureListings, ...x };
};
const lines = (xs: { name: string; quantity: number; plat: number }[]) => xs.map((t) => [t.name, t.quantity, t.plat]);

test("Ready to list: each line at its category's minimum, copies on listings taken out", () => {
  const out = readyToList(input());
  // Unranked arcanes are left out without Every spare copy; the held imprint, the one not worth a
  // trade and the one with no price never count. The set counts what a month sells (one copy).
  assert.deepEqual(lines(out.candidates), [
    ["Example Prime Barrel", 3, 45],
    ["Cheap Mod", 2, 40],
    ["Dear Mod", 1, 40],
    ["Arcane Example", 2, 100],
    ["Example Prime Set", 2, 60],
    ["Lith A1 Relic", 3, 12],
    ["Arcane Spare", 1, 70],
  ]);
  // The mods' own 30p minimum: the 20p mod is under it, the 40p one over.
  assert.deepEqual(out.candidates.map((t) => [t.name, t.min, t.own]), [
    ["Example Prime Barrel", 10, false],
    ["Cheap Mod", 30, true],
    ["Dear Mod", 30, true],
    ["Arcane Example", 10, false],
    ["Example Prime Set", 10, false],
    ["Lith A1 Relic", 3, true],
    ["Arcane Spare", 10, false],
  ]);
  assert.deepEqual(out.under.map((t) => t.name), ["Cheap Mod"]);
  assert.equal(out.underMin, 40);
  assert.equal(out.underSplit, "Mods 40p");
  // Listed already: the dear mod (shown), one set (hidden) and one maxed arcane.
  assert.deepEqual(lines(out.ready), [
    ["Example Prime Barrel", 3, 45],
    ["Arcane Example", 1, 50],
    ["Example Prime Set", 1, 60],
    ["Lith A1 Relic", 3, 12],
    ["Arcane Spare", 1, 70],
  ]);
  assert.deepEqual(out.byKind, [
    { kind: "set", count: 1, plat: 60 },
    { kind: "arcane", count: 2, plat: 120 },
    { kind: "part", count: 3, plat: 45 },
    { kind: "other", count: 3, plat: 12 },
  ]);
  // No listing at all: the barrel, the relic, the spare arcane.
  assert.equal(out.unlisted, 3);
});

test("Ready to list: unranked arcanes only with Every spare copy", () => {
  const out = readyToList(input((r) => (r.arcanes.which = "any")));
  assert.deepEqual(lines(out.worthy.filter((t) => t.name === "Arcane Example")), [
    ["Arcane Example", 2, 100],
    ["Arcane Example", 4, 48],
  ]);
  assert.deepEqual(out.byKind.find((k) => k.kind === "arcane"), { kind: "arcane", count: 6, plat: 168 });
  // Maxed copies only: the rank 0 line is gone, the rank 5 one stays.
  const maxed = readyToList(input((r) => (r.arcanes.which = "maxed")));
  assert.deepEqual(maxed.worthy.filter((t) => t.name === "Arcane Example").map((t) => t.quantity), [2]);
});

test("Ready to list: a kind Sell spares doesn't list counts nowhere, not even under the minimum", () => {
  const out = readyToList(input((r) => {
    r.mods.on = false;
    r.prime.sellAs = "sets";
  }));
  assert.ok(!out.candidates.some((t) => t.kind === "mod" || t.kind === "part"));
  assert.deepEqual(out.under, []);
  assert.equal(out.underMin, 0);
  assert.equal(out.underSplit, "");
  assert.equal(listsWorthKind(defaultSparesRules(), "part"), true);
  const r = defaultSparesRules();
  r.arcanes.on = false;
  assert.equal(listsWorthKind(r, "arcane"), false);
  assert.equal(readyToList(input((x) => (x.arcanes.on = false))).candidates.some((t) => t.kind === "arcane" && t.name === "Arcane Example"), false);
});

test("Ready to list: copies on listings, shown or hidden, are left out; nothing listed leaves the lines whole", () => {
  const none = readyToList(input(undefined, { listings: [] }));
  assert.deepEqual(none.ready, none.worthy);
  assert.equal(none.unlisted, new Set(none.worthy.map((t) => t.name)).size);
  // Every copy of the set listed (one shown, one hidden): its line goes.
  const both = readyToList(input(undefined, { listings: [{ name: "Example Prime Set", rank: null, quantity: 1 }, { name: "Example Prime Set", rank: null, quantity: 1 }] }));
  assert.ok(!both.ready.some((t) => t.name === "Example Prime Set"));
  assert.ok(!both.byKind.some((k) => k.kind === "set"));
});

test("Ready to list: a line under the global minimum, without one of its own", () => {
  const out = readyToList(input(undefined, { minimums: { minPrice: 55, minByCategory: { relics: 3 } } }));
  assert.deepEqual(out.under.map((t) => [t.name, t.own]), [
    ["Example Prime Barrel", false],
    ["Cheap Mod", false],
    ["Dear Mod", false],
    ["Arcane Example", false],
  ]);
  assert.equal(out.underMin, 225);
  assert.equal(out.underSplit, "Arcanes 100p · Mods 80p · Prime parts 45p");
});

test("Home's Sell spares rules: sets and the rest only, prime sets whole unless parts are sold loose only", () => {
  const r = defaultSparesRules();
  const home = homeSellRules(r);
  assert.equal(home.mods.on, false);
  assert.equal(home.arcanes.on, false);
  assert.deepEqual({ on: home.prime.on, sellAs: home.prime.sellAs }, { on: true, sellAs: "sets" });
  assert.deepEqual(home.gear, r.gear);
  r.prime.sellAs = "parts";
  assert.equal(homeSellRules(r).prime.on, false);
  // The rules handed in are not changed.
  assert.equal(r.mods.on, true);
});
