// The gear list comes with TennoScope's report, the inventory from its folder. One copy MyOrbiter
// can't read leaves the others up to date, and a list from before the inventory shown proves no
// weapon never used. Neither lets more go than the list did before.
import "./support/runes";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defaultGame, type GameState } from "../src/lib/backend";
import { missing, onYourCopy } from "../src/lib/core/builds/missing";
import { notKnownOn } from "../src/lib/core/buildsPage";
import type { Build } from "../src/lib/core/builds/types";
import { cantTellLine, guardListing, raiseLine, spareNow } from "../src/lib/core/listGuard";
import { indexItems, overListed, stillHeld, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, EXTRA_MASTERABLE, gearIsOld, noItemData } from "../src/lib/core/model";
import { familyHoldings, unknowns } from "../src/lib/core/modularPlan";
import { notNeeded, type GearCopy } from "../src/lib/core/notNeeded";
import { askReportIn, reportOf, takeAccountFacts } from "../src/lib/core/tsReport";
import type { Bundle, CatalogItem } from "../src/lib/core/types";
import { neverUsed, usedOf } from "../src/lib/core/usedCopy";

const { nextStep } = await import("../src/lib/nextStep.svelte");

const GORGON = "/Lotus/Weapons/PrismaGorgon";
const PLAIN = "/Lotus/Weapons/Gorgon";
const BRATON = "/Lotus/Weapons/Braton";
const BRATON_PRIME = "/Lotus/Weapons/BratonPrime";
const CHAMBER = "/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart";
const KITGUN = "/Lotus/Weapons/SolarisUnited/Secondary/LotusModularSecondary";
const cat = (uniqueName: string, name: string, extra: Partial<CatalogItem> = {}): CatalogItem => ({ uniqueName, name, category: "Primary", productCategory: "LongGuns", masterable: true, ...extra });
const CATALOG = [cat(GORGON, "Prisma Gorgon", { tradable: true }), cat(PLAIN, "Gorgon"), cat(BRATON, "Braton"), cat(BRATON_PRIME, "Braton Prime")];
const ITEM = { id: "g", slug: "prisma_gorgon", gameRef: GORGON, name: "Prisma Gorgon", maxRank: null, subtypes: null, tags: ["weapon", "primary"] } as unknown as MarketItem;

const T1 = 1_763_197_200;
const T2 = T1 + 3600;
const HEALTH = Object.fromEntries(["game_reader", "log_monitor"].map((k) => [k, { state: "ready", message: "Ready", last_success: null }]));
const report = (gear: unknown, at: number | null) => reportOf({ at: T2 * 1000, game_running: true, setup: { access_mode: "full" }, health: HEALTH, last_error: null, gear, ...(at == null ? {} : { snapshot: { observed_at: at, game_build: "x", source: "warframe-memory" } }) })!;
const copy = (extra: object = {}, type = GORGON) => ({ type, f: 0, p: 0, s: "LongGuns", ...extra });
/** The saved game after these reports, one after the other. */
const saved = (...reports: [gear: unknown, at: number | null][]): GameState => {
  const g = defaultGame();
  for (const r of reports) takeAccountFacts(g, report(...r));
  return g;
};
/** The collection as the app builds it: the inventory read at `at`, holding `held` of each path. */
const modelOf = (g: Pick<GameState, "gear" | "gearAt">, at: number, held: Record<string, number> = { [GORGON]: 1 }) =>
  buildModel(
    { observed_at: at, inventory: Object.entries(held).map(([item_id, quantity]) => ({ item_id, name: CATALOG.find((c) => c.uniqueName === item_id)?.name ?? item_id, category: "weapon", quantity, mastered: true, image_name: null, rank: null, max_rank: null })), catalog: CATALOG, relics: [], prices: null } as unknown as Bundle,
    undefined, null, null, null, null, g.gear, null, null, [], null, gearIsOld(g.gear, g.gearAt, at),
  );
const ctx = (m: ReturnType<typeof modelOf>) => ({ model: m, index: indexItems([ITEM]), fullMode: true, now: T2 * 1000 });
const now = (m: ReturnType<typeof modelOf>) => spareNow(ctx(m), ITEM, null, null, [])!;
const says = (m: ReturnType<typeof modelOf>) => cantTellLine(ctx(m), ITEM, 1, now(m));
const goes = (m: ReturnType<typeof modelOf>, quantity = 1) => guardListing(ctx(m), { item: ITEM, rank: null, subtype: null, quantity, platinum: 45, manual: true }).ok;
const CANT_TELL = /^MyOrbiter can't tell whether it was used/;

/** Copies of the weapon with a part in a shape MyOrbiter doesn't know. */
const ODD: object[] = [
  { type: GORGON, p: 0, s: "LongGuns" },
  copy({ f: "1" }),
  copy({ p: null }),
  copy({ s: 5 }),
  copy({ x: "lots" }),
  copy({ m: "abc" }),
  copy({ m: [5] }),
  copy({ m: null }),
  copy({ pol: [[0]] }),
  copy({ pol: ["AP_ATTACK"] }),
  copy({ shards: [[0, 5, "/x"]] }),
  copy({ ab: [[0, "/x"]] }),
];

test("one copy MyOrbiter can't read doesn't keep the others as they were: a weapon ranked since is used", () => {
  for (const odd of ODD) {
    const label = JSON.stringify(odd);
    // The weapon never used at the first read, ranked at the second, beside another one's odd copy.
    const g = saved([[copy()], T1], [[copy({ x: 9000 }), { ...odd, type: BRATON }], T2]);
    assert.equal(g.gearAt, T2, label);
    const m = modelOf(g, T2);
    assert.equal(m.gearOld, false);
    assert.equal(goes(m), false, label);
    assert.match(now(m).kept ?? "", /^the one you hold was used/);
  }
});

test("the copy that couldn't be read is neither used nor never used, and stays in the list", () => {
  for (const odd of ODD) {
    const label = JSON.stringify(odd);
    const g = saved([[odd], T1]);
    assert.equal(g.gear?.length, 1, label);
    assert.equal(neverUsed(g.gear![0]), null, label);
    const m = modelOf(g, T1);
    assert.match(says(m) ?? "", CANT_TELL, label);
    assert.deepEqual(notNeeded(m, m.gear).go, []);
    // Told again the same, it is saved as it was.
    const before = JSON.stringify(g);
    takeAccountFacts(g, report([odd], T1));
    assert.equal(JSON.stringify(g), before, label);
  }
  // What it does show still counts.
  assert.equal(neverUsed(saved([[copy({ x: 9, s: 5 })], T1]).gear![0]), false);
});

test("a copy last saved as used isn't taken for less when it can't be read", () => {
  const g = saved([[copy({ x: 9 })], T1], [[copy({ x: "lots" })], T2]);
  assert.equal(goes(modelOf(g, T2)), false, "refused, as with the list from before");
  takeAccountFacts(g, report([copy({ x: "lots" })], T2));
  assert.equal(goes(modelOf(g, T2)), false, "nor at the next report");
  // The used one is read, so the odd one is another: that one can't be told.
  const two = modelOf(saved([[copy({ x: 9 })], T1], [[copy({ x: 9 }), copy({ x: "lots" })], T2]), T2, { [GORGON]: 2 });
  const u = usedOf(two, ITEM)!;
  assert.deepEqual([u.used, u.untold], [1, 1]);
  // An Incarnon seen installed is still there.
  assert.equal(saved([[copy({ f: 512 })], T1], [[copy({ f: "x" })], T2]).gear![0].f, 512);
});

test("used and an Incarnon are remembered apart: a readable copy with one doesn't stand for a copy with the other", () => {
  // A used one with an Incarnon that can't be read now, beside one ranked since.
  const a = { f: 512, x: 9000 };
  const g = saved([[copy(a, BRATON), copy({}, BRATON), copy({}, BRATON_PRIME)], T1], [[copy({ ...a, f: "x" }, BRATON), copy({ x: 9000 }, BRATON), copy({}, BRATON_PRIME)], T2]);
  assert.deepEqual(g.gear!.map((c) => c.f), [512, 0, 0]);
  const m = modelOf(g, T2, { [BRATON]: 2, [BRATON_PRIME]: 1 });
  const n = notNeeded(m, m.gear);
  assert.deepEqual(n.go, []);
  assert.match(n.kept[0].why, /^Its Incarnon Genesis is installed/);

  // One with an Incarnon and no affinity still reads; the used one doesn't.
  const two = saved([[copy({ f: 512 }), copy({ x: 9000 })], T1], [[copy({ f: 512 }), copy({ x: "lots" })], T2]);
  assert.deepEqual(two.gear!.map((c) => [c.f, c.x ?? 0]), [[512, 0], [0, 9000]]);
  const m2 = modelOf(two, T2, { [GORGON]: 2 });
  assert.deepEqual([usedOf(m2, ITEM)!.used, usedOf(m2, ITEM)!.untold], [1, 1]);
  assert.equal(goes(m2, 2), false);
});

test("copies that can't be read: never fewer used or with an Incarnon than were, nor more made up, whatever the order", () => {
  const kinds = [{}, { x: 9 }, { f: 512 }, { f: 513, x: 7, p: 2 }];
  const inc = (c: GearCopy) => (c.f & 512) !== 0;
  const n = (gear: GearCopy[], is: (c: GearCopy) => boolean) => gear.filter(is).length;
  const use = (c: GearCopy) => neverUsed(c) === false;
  // Two copies as last read; each then the same, ranked, not readable, or not readable but for its affinity; in either order.
  const next = [(c: GearCopy) => c, (c: GearCopy) => ({ ...c, x: 9999 }), () => copy({ f: "x" }), () => copy({ f: "x", x: 5 })];
  for (const k1 of kinds) for (const k2 of kinds) for (const n1 of next) for (const n2 of next) for (const flip of [false, true]) {
    const was = [copy(k1), copy(k2)] as GearCopy[];
    const now = [n1(was[0]), n2(was[1])];
    if (flip) now.reverse();
    const label = JSON.stringify([was, now]);
    const g = saved([was, T1], [now, T2]);
    assert.ok(n(g.gear!, use) >= n(was, use), label);
    assert.ok(n(g.gear!, inc) >= n(was, inc), label);
    const shown = report(now, T2).gear!;
    assert.equal(n(g.gear!, use), Math.max(n(was, use), n(shown, use)), label);
    assert.equal(n(g.gear!, inc), Math.max(n(was, inc), n(shown, inc)), label);
    // The same report again changes nothing: the settings aren't saved every 15 s.
    const before = JSON.stringify(g.gear);
    for (let i = 0; i < 3; i++) takeAccountFacts(g, report(now, T2));
    assert.equal(JSON.stringify(g.gear), before, label);
  }
});

test("a list from before the inventory shown proves nothing never used; one of the same read does", () => {
  // The gear not readable at all at the second read: the list from the first stays.
  for (const second of [5, {}, [null], [{ type: 5, f: 0, p: 0 }]]) {
    const g = saved([[copy()], T1], [second, T2]);
    assert.deepEqual([g.gear, g.gearAt], [[copy()], T1]);
    assert.equal(says(modelOf(g, T1)), null, "its own inventory: never used");
    const m = modelOf(g, T2);
    assert.equal(m.gearOld, true);
    assert.match(says(m) ?? "", CANT_TELL);
    assert.equal(raiseLine(ctx(m), ITEM, 1, now(m)), says(m), "Orders asks with the same words");
    assert.equal(guardListing(ctx(m), { item: ITEM, rank: null, subtype: null, quantity: 1, platinum: 45 }).ok, false, "never by itself");
  }
  // Not read this run (null): the same, by the times alone.
  assert.equal(modelOf(saved([[copy()], T1], [null, T2]), T2).gearOld, true);
  assert.equal(modelOf(saved([[copy()], T1], [null, T1]), T1).gearOld, false);
  // The list came before the inventory did.
  assert.equal(modelOf(saved([[copy()], T2]), T1).gearOld, false);
  // A list saved without its time (an earlier MyOrbiter's), or passed without one.
  assert.equal(modelOf(saved([[copy()], null]), T1).gearOld, true);
  assert.equal(gearIsOld(null, null, T1), false, "no list: not read, as before");
  assert.equal(gearIsOld([], null, null), false, "no inventory");
});

test("an old list never lets more go than it did: a copy it says was used still was", () => {
  const lists: GearCopy[][] = [[copy({ x: 9 })], [copy({ p: 1 })], [copy()], [copy({ f: 2 })], [copy({ x: 9 }), copy()], [copy({ x: 9 }), copy({ x: 9 })], []];
  for (const gear of lists)
    for (const held of [1, 2, 3]) {
      const fresh = modelOf({ gear, gearAt: T2 }, T2, { [GORGON]: held });
      const old = modelOf({ gear, gearAt: T1 }, T2, { [GORGON]: held });
      for (let n = 1; n <= held; n++) if (!goes(fresh, n)) assert.equal(goes(old, n), false, `${JSON.stringify(gear)}, ${n} of ${held}`);
      const credits = (m: typeof old) => notNeeded(m, gear).go.reduce((s, x) => s + x.copies, 0);
      assert.ok(credits(old) <= credits(fresh), "nor more for credits");
    }
});

test("Sell for credits: with an old list no copy of gear traded whole is put down as used, nor an Incarnon as absent", () => {
  const two = { [GORGON]: 2 };
  const gear = [copy({ x: 9 }), copy({ x: 9 })];
  assert.equal(notNeeded(modelOf({ gear, gearAt: T2 }, T2, two), gear).go[0].copies, 1);
  const old = notNeeded(modelOf({ gear, gearAt: T1 }, T2, two), gear);
  assert.deepEqual(old.go, []);
  assert.match(old.trade[0].notes[0], /can't tell which copies were used/);
  const both = { [BRATON]: 1, [BRATON_PRIME]: 1 };
  const plain = [copy({}, BRATON), copy({}, BRATON_PRIME)];
  assert.equal(notNeeded(modelOf({ gear: plain, gearAt: T2 }, T2, both), plain).go[0].check, null);
  const line = "MyOrbiter can't tell whether its Incarnon is installed: if you put its Incarnon Genesis in, keep it";
  assert.equal(notNeeded(modelOf({ gear: plain, gearAt: T1 }, T2, both), plain).go[0].check, line);
  const g = saved([[copy({ f: "x" }, BRATON), copy({}, BRATON_PRIME)], T2]);
  assert.equal(notNeeded(modelOf(g, T2, both), g.gear).go[0].check, line);
});

test("a build's Catalyst and Forma: what the copy has stays, what an old list doesn't show isn't known", () => {
  const build = { id: "b", item: BRATON, kind: "rifle", title: "x", mods: [], arcanes: [], shards: [], parts: [] } as unknown as Build;
  const tier = { tier: "high", catalyst: true, exilusAdapter: true, arcaneAdapter: false, forma: 2, umbraForma: 0 } as never;
  const on = (gear: GearCopy[], gearAt: number) => missing(build, modelOf({ gear, gearAt }, T2, { [BRATON]: 1 }), { tier }).lines.filter((l) => ["catalyst", "exilus", "forma"].includes(l.kind)).map((l) => l.onCopy);
  assert.deepEqual(on([copy({ f: 1, p: 1 }, BRATON)], T2), [true, false, 1]);
  assert.deepEqual(on([copy({ f: 1, p: 1 }, BRATON)], T1), [true, null, 1]);
  assert.deepEqual(on([copy({}, BRATON)], T2), [false, false, 0]);
  assert.deepEqual(on([copy({}, BRATON)], T1), [null, null, null]);
  assert.deepEqual(on([{ ...copy({}, BRATON), odd: true }], T2), [null, null, null]);
});

test("the item's top line in Builds says of your copy what the build's lines say", () => {
  const top = (extra: object, gearAt: number) => {
    const on = onYourCopy(modelOf({ gear: [copy(extra, BRATON)], gearAt }, T2, { [BRATON]: 1 }), BRATON);
    return [on.catalyst, on.forma, on.exilus, notKnownOn(on, "Catalyst", true)];
  };
  assert.deepEqual(top({}, T2), [false, 0, false, null]);
  assert.deepEqual(top({}, T1), [null, null, null, "Catalyst, Forma and Exilus not known"]);
  assert.deepEqual(top({ odd: true }, T2), [null, null, null, "Catalyst, Forma and Exilus not known"]);
  assert.deepEqual(top({ f: 1, p: 3 }, T1), [true, 3, null, "Exilus not known"]);
  assert.deepEqual(top({ f: 1, p: 3 }, T2), [true, 3, false, null]);
  assert.equal(notKnownOn({ catalyst: null, exilus: null, forma: null }, "Reactor", false), "Reactor and Forma not known");
  const page = readFileSync(new URL("../src/lib/tabs/Builds.svelte", import.meta.url), "utf8");
  assert.doesNotMatch(page, /copy\.(f|p)\b/, "the page reads the copy through the same rule");
});

test("an inventory that lands with an old gear list asks for the report once, when the newer one is there", () => {
  const g = { gear: [copy()] as GearCopy[], gearAt: T1 };
  assert.equal(askReportIn(g, T1, T1 * 1000), null, "the list goes with it");
  assert.equal(askReportIn(g, null, T2 * 1000), null, "no inventory");
  assert.equal(askReportIn({ gear: null, gearAt: null }, T2, T2 * 1000), null, "no list to be old");
  assert.equal(askReportIn(g, T2, T2 * 1000 + 1000), 3000, "read a second ago: the report is written every 3 s");
  assert.equal(askReportIn(g, T2, T2 * 1000 + 20_000), 0);
  assert.equal(askReportIn(g, T2, T2 * 1000 - 60_000), 4000, "a clock behind waits no longer");
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  const land = app.slice(app.indexOf("if (!sameRead(bundle"), app.indexOf("noInventory = empty;"));
  assert.match(land, /askReportIn\(settings\.game, read\.observed_at, Date\.now\(\)\)/);
  assert.equal(app.match(/askReportIn\(/g)?.length, 1, "only where a new read lands");
  const poll = app.slice(app.indexOf("tsPoll = setInterval("), app.indexOf("defaultDir = await defaultDataDir()"));
  assert.match(poll, /now - lastTsCheck < 15_000 && now < askReportAt\) return;/);
  assert.match(poll, /if \(now >= askReportAt\) askReportAt = Infinity;/, "once, then every 15 s again");
});

test("a kitgun whose parts can't be read: which are built isn't known, never none", () => {
  const whole = saved([[{ type: KITGUN, f: 0, p: 0, s: "Pistols", m: [CHAMBER] }], T1]);
  assert.equal(modelOf(whole, T1).modular(CHAMBER)?.known, true);
  const m = modelOf(saved([[{ type: KITGUN, f: 0, p: 0, s: "Pistols", m: [CHAMBER, 5] }], T1]), T1);
  assert.equal(m.modular(CHAMBER)?.known, false);
  assert.deepEqual([familyHoldings(m, "kitgun").gearKnown, familyHoldings(m, "kitgun").oddBuild], [false, true]);
  assert.match(unknowns(m, "kitgun").join(" "), /aren't all known: the parts of one of your builds couldn't be read\./);
  // Another weapon's odd copy says nothing of the kitguns.
  assert.equal(modelOf(saved([[copy({ x: "lots" })], T1]), T1).buildsKnown, true);
});

test("Orders before the first read: a raise asks what the form asks, in the same words", () => {
  const m = buildModel({ observed_at: null, inventory: [], catalog: CATALOG, relics: [], prices: null } as unknown as Bundle);
  const line = raiseLine(ctx(m), ITEM, 2, null);
  assert.match(line ?? "", /^MyOrbiter can't tell whether yours was used: only a never-used copy/);
  assert.equal(line, cantTellLine(ctx(m), ITEM, 2, null));
});

test("a possible sale is one of a copy that is gone: used copies still held count as there", () => {
  const order = (quantity: number) => ({ id: "o", itemId: "g", rank: null, subtype: null, quantity, platinum: 45, visible: true, type: "sell" }) as unknown as MyOrder;
  const maybe = (gear: GearCopy[], held: number, listed: number) => {
    const m = modelOf({ gear, gearAt: T1 }, T1, held ? { [GORGON]: held } : { [PLAIN]: 1 });
    return overListed([order(listed)], (o) => stillHeld(m, ITEM, o)).shown.length;
  };
  assert.equal(maybe([copy({ x: 9 })], 1, 1), 0, "used, not sold");
  assert.equal(maybe([copy({ x: 9 })], 1, 2), 1, "one of the two is gone");
  assert.equal(maybe([copy({ x: 9 }), copy()], 2, 2), 0);
  assert.equal(maybe([], 0, 1), 1, "none held");
  assert.equal(maybe([copy()], 1, 1), 0);
  const page = readFileSync(new URL("../src/lib/tabs/Sales.svelte", import.meta.url), "utf8");
  assert.match(page, /overListed\(mkt\.orders, \(o\) => \{ const it = mkt\.item\(o\.itemId\); return it \? stillHeld\(model, it, o\) : null; \}\)/);
});

test("no item data is told, though MyOrbiter adds a few items to every catalog", () => {
  const bare = (catalog: CatalogItem[]) => buildModel({ observed_at: null, inventory: [], catalog, relics: [], prices: null } as unknown as Bundle);
  assert.equal(bare([]).catalogByUnique.size, EXTRA_MASTERABLE.length);
  assert.equal(noItemData(bare([])), true);
  assert.equal(noItemData(bare(CATALOG)), false);
  assert.equal(nextStep.state(bare([])).noItems, true);
  nextStep.fullMode = true;
  assert.match(nextStep.why("mods", bare([]))?.words ?? "", /TennoScope hasn't written its data yet/);
});
