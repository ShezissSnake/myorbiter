// Gear you no longer need and can't trade, and what's kept back and why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { familyOf, notNeeded, nothingToGo, INCARNON } from "../src/lib/core/notNeeded";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const W = "/Lotus/Weapons/";
const item = (uniqueName: string, name: string, productCategory: string, extra: Partial<CatalogItem> = {}): CatalogItem => ({ uniqueName, name, category: "x", productCategory, masterable: true, ...extra });
const CATALOG: CatalogItem[] = [
  item(`${W}DualDecurion`, "Dual Decurion", "SpaceGuns"),
  item(`${W}PrismaDualDecurions`, "Prisma Dual Decurions", "SpaceGuns"),
  item(`${W}Bronco`, "Bronco", "Pistols"),
  item(`${W}BroncoPrime`, "Bronco Prime", "Pistols"),
  item(`${W}Akbronco`, "Akbronco", "Pistols", { components: [{ uniqueName: `${W}Bronco`, name: "Bronco", itemCount: 1 }, { uniqueName: `${W}Bronco`, name: "Bronco", itemCount: 1 }] }),
  item(`${W}Braton`, "Braton", "LongGuns"),
  item(`${W}MK1Braton`, "Mk1-Braton", "LongGuns"),
  item(`${W}BratonPrime`, "Braton Prime", "LongGuns"),
  item(`${W}BratonVandal`, "Braton Vandal", "LongGuns"),
  item(`${W}Skana`, "Skana", "Melee"),
  item(`${W}PrismaSkana`, "Prisma Skana", "Melee"),
  item(`${W}Lato`, "Lato", "Pistols"),
  item(`/Lotus/Powersuits/Saryn`, "Saryn", "Suits"),
  item(`/Lotus/Powersuits/SarynPrime`, "Saryn Prime", "Suits"),
];
const row = (u: string, quantity: number, mastered = true): InventoryRow => {
  const c = CATALOG.find((x) => x.uniqueName === u)!;
  return { item_id: u, name: c.name, category: c.productCategory === "Suits" ? "frame" : "weapon", quantity, mastered, image_name: null, rank: null, max_rank: null };
};
const model = (rows: InventoryRow[]) => buildModel({ observed_at: 1, inventory: rows, catalog: CATALOG, relics: [], prices: null } as Bundle);
const names = (xs: { name: string }[]) => xs.map((x) => x.name);

test("families: the plain one, MK1 below it, every other version above, plurals alike", () => {
  assert.deepEqual(familyOf("Prisma Dual Decurions").key, familyOf("Dual Decurion").key);
  assert.equal(familyOf("Mk1-Braton").rank, 0);
  assert.equal(familyOf("Braton").rank, 1);
  assert.equal(familyOf("Braton Vandal").rank, 2);
  assert.equal(familyOf("Kuva Bramma").base, "Bramma");
  assert.notEqual(familyOf("Dual Skana").key, familyOf("Skana").key, "Dual isn't a version marker");
});

test("a mastered weapon a better version of which you own can go; one not mastered is kept back", () => {
  const m = model([row(`${W}DualDecurion`, 1), row(`${W}PrismaDualDecurions`, 1), row(`${W}Skana`, 1, false), row(`${W}PrismaSkana`, 1)]);
  const r = notNeeded(m, []);
  assert.deepEqual(names(r.go), ["Dual Decurion"]);
  assert.equal(r.go[0].why, "You have Prisma Dual Decurions, another version of it, and this one is mastered. The stats aren't there for both, so check them before selling");
  assert.deepEqual(names(r.kept), ["Skana"]);
  assert.match(r.kept[0].why, /Not mastered yet/);
});

test("versions side by side aren't offered; MK1 goes once the plain one or better is yours", () => {
  const m = model([row(`${W}BratonPrime`, 1), row(`${W}BratonVandal`, 1), row(`${W}MK1Braton`, 1)]);
  assert.deepEqual(names(notNeeded(m, []).go), ["Mk1-Braton"]);
});

test("what a recipe you haven't mastered takes is kept, and extra copies past it can go", () => {
  const m = model([row(`${W}Bronco`, 3), row(`${W}BroncoPrime`, 1)]);
  const r = notNeeded(m, []);
  const b = r.go.find((g) => g.name === "Bronco")!;
  assert.equal(b.copies, 1, "two stay for the Akbronco");
  assert.ok(b.notes.some((n) => /Keep 2 copies for Akbronco/.test(n)));
  const two = notNeeded(model([row(`${W}Bronco`, 2), row(`${W}BroncoPrime`, 1)]), []);
  assert.deepEqual(names(two.go), []);
  assert.match(two.kept[0].why, /Akbronco takes it/);
});

test("an Incarnon installed keeps the weapon when the better one has none; without TennoScope's read it says to check", () => {
  const rows = [row(`${W}Braton`, 1), row(`${W}BratonPrime`, 1)];
  const withIt = notNeeded(model(rows), [{ type: `${W}Braton`, f: INCARNON | 1, p: 2 }, { type: `${W}BratonPrime`, f: 0, p: 0 }]);
  assert.deepEqual(names(withIt.go), []);
  assert.match(withIt.kept[0].why, /Incarnon Genesis is installed/);
  const both = notNeeded(model(rows), [{ type: `${W}Braton`, f: INCARNON, p: 0 }, { type: `${W}BratonPrime`, f: INCARNON, p: 0 }]);
  assert.deepEqual(names(both.go), ["Braton"], "the Prime has one too");
  const unknown = notNeeded(model(rows), null);
  assert.match(unknown.go[0].check ?? "", /can't see installed Incarnons/);
  const formaed = notNeeded(model(rows), [{ type: `${W}Braton`, f: 1, p: 3 }]);
  assert.ok(formaed.go[0].notes.some((n) => /3 Forma and an Orokin Catalyst/.test(n)));
});

test("extra copies of something mastered can go; a frame may go to the Helminth; your Keep holds", () => {
  const m = model([row(`${W}Lato`, 2), row(`/Lotus/Powersuits/Saryn`, 1), row(`/Lotus/Powersuits/SarynPrime`, 1)]);
  const r = notNeeded(m, []);
  const lato = r.go.find((g) => g.name === "Lato")!;
  assert.equal(`${lato.copies}/${lato.of}`, "1/2");
  assert.ok(r.go.find((g) => g.name === "Saryn")!.notes.some((n) => /Helminth/.test(n)));
  const kept = notNeeded(m, [], new Set([`/Lotus/Powersuits/Saryn`]));
  assert.deepEqual(names(kept.go), ["Lato"]);
  assert.ok(kept.kept.some((k) => k.name === "Saryn" && k.yours));
});

test("a spare Kuva copy is held back: fuse it, don't sell it", () => {
  const cat = [...CATALOG, item(`${W}KuvaHek`, "Kuva Hek", "Shotguns")];
  const m = buildModel({ observed_at: 1, inventory: [{ item_id: `${W}KuvaHek`, name: "Kuva Hek", category: "weapon", quantity: 2, mastered: true, image_name: null, rank: null, max_rank: null }], catalog: cat.map((c) => (c.name === "Kuva Hek" ? { ...c, productCategory: "LongGuns" } : c)), relics: [], prices: null } as Bundle);
  const r = notNeeded(m, []);
  assert.deepEqual(r.go, []);
  assert.match(r.kept[0].why, /Valence Fusion/);
});

test("what's in the copies that can go is said: Forma, a catalyst or reactor, and which copy to keep", () => {
  const m = model([row(`${W}Lato`, 3), row(`/Lotus/Powersuits/Saryn`, 2), row(`/Lotus/Powersuits/SarynPrime`, 1)]);
  const gear = [
    { type: `${W}Lato`, f: 1, p: 2 },
    { type: `${W}Lato`, f: 0, p: 1 },
    { type: `${W}Lato`, f: 0, p: 0 },
    { type: `/Lotus/Powersuits/Saryn`, f: 1, p: 0 },
  ];
  const r = notNeeded(m, gear);
  const lato = r.go.find((g) => g.name === "Lato")!;
  assert.deepEqual(lato.notes, ["3 Forma and an Orokin Catalyst in your copies", "Keep the copy with the most in it"]);
  const saryn = r.go.find((g) => g.name === "Saryn")!;
  assert.equal(`${saryn.copies}/${saryn.of}`, "2/2", "Saryn Prime does its job");
  assert.deepEqual(saryn.notes, ["an Orokin Reactor in your copies", "Or feed it to the Helminth, if you haven't subsumed its ability"]);
  assert.match(saryn.why, /^You have Saryn Prime, another version of it/);
});

test("copies past what an unmastered recipe takes can go, with how many to keep and for what", () => {
  const m = model([row(`${W}Bronco`, 3), row(`${W}BroncoPrime`, 1, false)]);
  const r = notNeeded(m, []);
  // Bronco Prime does its job; the Akbronco, not mastered, still takes two.
  const bronco = r.go.find((g) => g.name === "Bronco")!;
  assert.equal(`${bronco.copies}/${bronco.of}`, "1/3");
  assert.ok(bronco.notes.includes("Keep 2 copies for Akbronco"), JSON.stringify(bronco.notes));
});

// ---- never-used copies of gear that is traded built, and versions lower in something

const GRAKATA = `${W}PrismaGrakata`;
const ZYLOK = `${W}Zylok`;
const SHADE = "/Lotus/Types/Sentinels/PrismaShade";
const LASER = "/Lotus/Types/Sentinels/PrismaBurstLaser";
const gun = { totalDamage: 100, criticalChance: 0.2, criticalMultiplier: 2, procChance: 0.1, fireRate: 5, magazineSize: 30, reloadTime: 2, multishot: 1, trigger: "Auto" };
const MORE: CatalogItem[] = [
  item(GRAKATA, "Prisma Grakata", "LongGuns", { tradable: true, ...gun }),
  item(ZYLOK, "Zylok", "Pistols", { tradable: false, ...gun }),
  item(`${W}ZylokPrime`, "Zylok Prime", "Pistols", { ...gun, totalDamage: 120 }),
  item(`${W}Opticor`, "Opticor", "LongGuns", { ...gun, totalDamage: 1000 }),
  item(`${W}OpticorVandal`, "Opticor Vandal", "LongGuns", { tradable: true, ...gun, totalDamage: 400 }),
  item(`${W}OpticorPrime`, "Opticor Prime", "LongGuns", { ...gun, totalDamage: 1100 }),
  item(`/Lotus/Powersuits/Umbra`, "Excalibur Umbra", "Suits"),
  item(SHADE, "Prisma Shade", "Sentinels", { tradable: true }),
  item(LASER, "Prisma Burst Laser", "SentinelWeapons", { tradable: false }),
];
const held = (rows: [string, number, boolean?][], consumed: string[] | null = null) =>
  buildModel(
    { observed_at: 1, inventory: rows.map(([u, quantity, mastered = true]) => { const c = [...CATALOG, ...MORE].find((x) => x.uniqueName === u)!; return { item_id: u, name: c.name, category: c.productCategory === "Suits" ? "frame" : "weapon", quantity, mastered, image_name: null, rank: null, max_rank: null }; }), catalog: [...CATALOG, ...MORE], relics: [], prices: null } as Bundle,
    undefined, null, null, null, null, null, consumed,
  );
const copy = (type: string, extra: object = {}) => ({ type, f: 0, p: 0, s: "LongGuns", ...extra });

test("a never-used Prisma is one to trade, not to sell for credits", () => {
  const r = notNeeded(held([[GRAKATA, 2]]), [copy(GRAKATA, { x: 900000, p: 3, f: 1 }), copy(GRAKATA)]);
  assert.deepEqual(r.go, [], "nothing is left for credits");
  assert.equal(r.trade.length, 1);
  assert.deepEqual([r.trade[0].name, r.trade[0].copies, r.trade[0].of], ["Prisma Grakata", 1, 2]);
  assert.deepEqual(r.trade[0].notes, ["1 never-used copy can be traded for platinum: don't sell it for credits"]);
  // Not mastered: one to level, the never-used one to trade.
  const young = notNeeded(held([[GRAKATA, 2, false]]), [copy(GRAKATA, { x: 900 }), copy(GRAKATA)]);
  assert.deepEqual([young.go.length, young.trade[0].copies], [0, 1]);
  // One of two never-used ones stays.
  assert.equal(notNeeded(held([[GRAKATA, 2]]), [copy(GRAKATA), copy(GRAKATA)]).trade[0].copies, 1);
});

test("used copies of it still go for credits, and only those", () => {
  const used = copy(GRAKATA, { x: 900000 });
  const all = notNeeded(held([[GRAKATA, 3]]), [used, used, used]);
  assert.deepEqual([all.go[0].copies, all.trade.length], [2, 0]);
  const mixed = notNeeded(held([[GRAKATA, 3]]), [used, used, copy(GRAKATA)]);
  assert.deepEqual([mixed.go[0].copies, mixed.trade[0].copies], [1, 1]);
});

const SELL_USED = "Sell only a used copy (with affinity, Forma or an Orokin Catalyst in it): a never-used one can be traded for platinum";
const SELL_SURE = "Sell only a copy you're sure was used (with affinity, Forma or an Orokin Catalyst in it): MyOrbiter can't tell for 1 of them, and a never-used one can be traded for platinum";
test("with copies held apart, the credits row itself says only a used copy may go", () => {
  const used = copy(GRAKATA, { x: 900000 });
  const mastered = notNeeded(held([[GRAKATA, 3]]), [used, used, copy(GRAKATA)]).go[0];
  assert.deepEqual([mastered.copies, mastered.of, mastered.only, mastered.why], [1, 3, SELL_USED, "You have 3, and it's mastered"]);
  const young = notNeeded(held([[GRAKATA, 3, false]]), [used, used, copy(GRAKATA)]).go[0];
  assert.deepEqual([young.copies, young.only, young.why], [1, SELL_USED, "You have 3: keep 1 copy to level it"]);
  // A better version is yours: one used, one not.
  const zylok = notNeeded(held([[ZYLOK, 2], [`${W}ZylokPrime`, 1]]), [copy(ZYLOK, { x: 1 }), copy(ZYLOK)]).go[0];
  assert.deepEqual([zylok.copies, zylok.of, zylok.only], [1, 2, SELL_USED]);
  // One that can't be told: only an Exilus Adapter in, or not read at all.
  for (const gear of [[used, used, used, copy(GRAKATA, { f: 2 })], [used, used, used]]) {
    const r = notNeeded(held([[GRAKATA, 4]]), gear);
    assert.deepEqual([r.go[0].copies, r.go[0].only, r.go[0].why], [2, SELL_SURE, "You have 4, and it's mastered"]);
    assert.deepEqual(r.trade[0].notes, ["MyOrbiter can't tell whether 1 of them was used: a never-used one (no affinity, Forma or Orokin Catalyst) can be traded for platinum, so check it before selling it for credits"]);
  }
});

test("with nothing held apart, the credits row says what it did", () => {
  const used = copy(GRAKATA, { x: 900000 });
  const all = notNeeded(held([[GRAKATA, 3]]), [used, used, used]).go[0];
  assert.deepEqual([all.only, all.why], [null, "You have 3, and it's mastered: one is enough"]);
  const young = notNeeded(held([[GRAKATA, 3, false]]), [used, used, used]).go[0];
  assert.deepEqual([young.only, young.why], [null, "You have 3: keep 1 copy to level it, the rest aren't needed"]);
});

test("a sentinel takes an Orokin Reactor, in every row", () => {
  const used = copy(SHADE, { x: 5, f: 1 });
  const r = notNeeded(held([[SHADE, 4]]), [used, used, used]);
  assert.match(r.go[0].only ?? "", /Orokin Reactor/);
  assert.match(r.go[0].notes[0], /an Orokin Reactor in your copies/);
  assert.match(r.trade[0].notes[0], /Orokin Reactor/);
  assert.doesNotMatch(JSON.stringify(r), /Catalyst/);
});

test("the Prisma Burst Laser may be tradable: held back, and never said to be tradable for sure", () => {
  const used = copy(LASER, { x: 5 });
  const apart = notNeeded(held([[LASER, 2]]), [used, copy(LASER)]);
  assert.deepEqual([apart.go, apart.trade[0].copies], [[], 1]);
  assert.deepEqual(apart.trade[0].notes, ["1 never-used copy may be tradable for platinum: check before selling it for credits"]);
  const mixed = notNeeded(held([[LASER, 4]]), [used, used, copy(LASER)]);
  assert.match(mixed.go[0].only ?? "", /may be tradable for platinum$/);
  for (const r of [apart, mixed, notNeeded(held([[LASER, 2]]), null)]) assert.doesNotMatch(JSON.stringify(r), /can be traded/);
});

test("copies that weren't read aren't put down for credits: a never-used one can be traded", () => {
  const unsure = "MyOrbiter can't tell which copies were used: a never-used one (no affinity, Forma or Orokin Catalyst) can be traded for platinum, so check before selling any for credits";
  for (const gear of [null, [], [{ type: GRAKATA, f: 0, p: 0 }, { type: GRAKATA, f: 1, p: 0 }], [copy(GRAKATA, { x: 5 })]]) {
    const r = notNeeded(held([[GRAKATA, 2]]), gear);
    assert.deepEqual(r.go, [], JSON.stringify(gear));
    assert.deepEqual([r.trade[0].copies, r.trade[0].notes], [0, [unsure]], JSON.stringify(gear));
  }
});

test("a plain weapon that is traded built is held apart too when a better version is yours; Keep holds", () => {
  const m = held([[ZYLOK, 1], [`${W}ZylokPrime`, 1]]);
  const r = notNeeded(m, [copy(ZYLOK)]);
  assert.deepEqual([r.go.length, r.trade[0].name], [0, "Zylok"]);
  assert.deepEqual(names(notNeeded(m, [copy(ZYLOK, { x: 1 })]).go), ["Zylok"]);
  const kept = notNeeded(m, [copy(ZYLOK)], new Set([ZYLOK]));
  assert.deepEqual([kept.trade.length, kept.kept[0].yours], [0, true]);
});

test("a better version lower in something is said to be, with the figures; one that isn't is named instead", () => {
  const r = notNeeded(held([[`${W}Opticor`, 1], [`${W}OpticorVandal`, 1]]), []);
  assert.equal(r.go[0].why, "You have Opticor Vandal, another version of it, and this one is mastered");
  assert.deepEqual(r.go[0].lower, ["Opticor Vandal has lower listed damage (400, not 1,000)"]);
  const both = notNeeded(held([[`${W}Opticor`, 1], [`${W}OpticorVandal`, 1], [`${W}OpticorPrime`, 1]]), []);
  assert.equal(both.go[0].why, "Opticor Prime is as good or better in every stat MyOrbiter compares, and this one is mastered");
  assert.deepEqual(both.go[0].lower, []);
  for (const g of [...r.go, ...both.go]) assert.doesNotMatch(g.why, /everything it does/);
});

test("the Helminth is offered only a plain warframe it hasn't had yet", () => {
  const S = "/Lotus/Powersuits/Saryn";
  const notes = (rows: [string, number][], consumed: string[] | null) => notNeeded(held(rows, consumed), []).go.map((g) => [g.name, g.helminth, g.notes.some((n) => /Helminth/.test(n))]);
  assert.deepEqual(notes([[S, 2]], null), [["Saryn", true, true]], "not known: with the 'if'");
  assert.deepEqual(notes([[S, 2]], []), [["Saryn", true, true]]);
  assert.deepEqual(notes([[S, 2]], [S]), [["Saryn", false, false]], "subsumed already");
  assert.deepEqual(notes([[`${S}Prime`, 2]], []), [["Saryn Prime", false, false]]);
  assert.deepEqual(notes([[`/Lotus/Powersuits/Umbra`, 2]], []), [["Excalibur Umbra", false, false]]);
  assert.ok(notNeeded(held([[S, 2]], []), []).go[0].notes.includes("Or feed it to the Helminth: you haven't subsumed its ability"));
});

test("with no inventory read the list says to sync first, not that everything is needed", () => {
  assert.match(nothingToGo({ words: "x", step: "sync" }, false), /^Sync first/);
  assert.doesNotMatch(nothingToGo({ words: "x", step: "tennoscope" }, false), /Nothing to let go/);
  assert.match(nothingToGo({ words: "x", step: "tennoscope" }, false), /isn't known/);
  assert.match(nothingToGo({ words: "x", step: null }, false), /isn't known/);
  assert.match(nothingToGo(null, false), /^Nothing to let go/);
  assert.equal(nothingToGo(null, true), "Nothing to sell for credits.");
});

test("a better version ahead only with a high bonus element isn't called as good; one ahead at any is", () => {
  const cat = [item(`${W}Karak`, "Karak", "LongGuns", { ...gun, totalDamage: 29 }), item(`${W}KuvaKarak`, "Kuva Karak", "LongGuns", { ...gun, totalDamage: 23 }), item(`${W}Nukor`, "Nukor", "Pistols", { ...gun, totalDamage: 22 }), item(`${W}KuvaNukor`, "Kuva Nukor", "Pistols", { ...gun, totalDamage: 21 })];
  const m = buildModel({ observed_at: 1, inventory: cat.map((c) => ({ item_id: c.uniqueName, name: c.name, category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null })), catalog: cat, relics: [], prices: null } as Bundle);
  const [karak, nukor] = notNeeded(m, []).go;
  assert.equal(karak.why, "You have Kuva Karak, another version of it, and this one is mastered");
  assert.deepEqual(karak.lower, ["Kuva Karak has listed damage that may be lower, depending on its bonus element (23 before the bonus, not 29)"]);
  assert.equal(nukor.why, "Kuva Nukor is as good or better in every stat MyOrbiter compares, and this one is mastered");
  assert.deepEqual(nukor.lower, []);
});

test("the page shows the row's own warning, and no count while nothing is read", () => {
  const list = readFileSync(new URL("../src/lib/ui/NotNeeded.svelte", import.meta.url), "utf8");
  assert.match(list, /\{#if g\.only\}<span class="check small">\{g\.only\}<\/span>\{\/if\}/);
  const page = readFileSync(new URL("../src/lib/tabs/Inventory.svelte", import.meta.url), "utf8");
  assert.match(page, />Gear to sell for credits\{#if !emptyWhy\}\{" · "\}<Count value=\{goCount\} \/>\{\/if\}<\/button>/);
});
