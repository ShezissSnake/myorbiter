// Mastery's Adversary view (core/adversary.ts): every Kuva, Tenet and Coda weapon, held and
// mastered told apart, what is left, and the mods that finish an adversary with the warning's rule:
// missing one kind is no warning while a usable Oull is held, missing none is no warning even
// without Oull, anything worse warns and names what is missing. Without an inventory read nothing
// is claimed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";
import type { GearCopy } from "../src/lib/core/notNeeded";
import { ADVERSARY, adversaryGroups, adversaryKind, adversaryWeapons, bonusElement, isLeft, modCheck, modWarning, needsWarning } from "../src/lib/core/adversary";
import research from "../src/lib/data/acquisition.json";

const weapon = (uniqueName: string, name: string, category = "Primary"): CatalogItem => ({ uniqueName, name, category, masterable: true }) as CatalogItem;
const mod = (n: string, name: string, kind = "Immortal"): CatalogItem => ({ uniqueName: `/Lotus/Upgrades/Mods/Immortal/${kind}${n}Mod`, name, category: "Mods", type: "Parazon Mod" }) as CatalogItem;
const REQUIEM = [["One", "Lohk"], ["Two", "Xata"], ["Three", "Jahu"], ["Four", "Vome"], ["Five", "Ris"], ["Six", "Fass"], ["Seven", "Netra"], ["Eight", "Khra"]] as const;
const OULL = mod("Wildcard", "Oull");
const catalog: CatalogItem[] = [
  weapon("/W/KuvaHek", "Kuva Hek"),
  weapon("/W/KuvaNukor", "Kuva Nukor", "Secondary"),
  weapon("/W/TenetCycron", "Tenet Cycron", "Secondary"),
  weapon("/W/CodaHema", "Coda Hema"),
  weapon("/W/DualCodaTorxica", "Dual Coda Torxica", "Secondary"),
  // Not adversary weapons: a resource named Kuva, and Paracesis (40 ranks, but no adversary's).
  { uniqueName: "/Res/Kuva", name: "Kuva", category: "Resources" } as CatalogItem,
  weapon("/W/Paracesis", "Paracesis", "Melee"),
  ...REQUIEM.map(([n, name]) => mod(n, name)),
  OULL,
  mod("Eight", "Computer Cop", "Antivirus"),
];
const inv = (item_id: string, name: string, category: string, quantity: number, mastered = false): InventoryRow => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
const requiemRows = (skip: string[] = [], oull = 0) => [
  ...REQUIEM.filter(([, name]) => !skip.includes(name)).map(([n, name]) => inv(`/Lotus/Upgrades/Mods/Immortal/Immortal${n}Mod`, name, "mod", 1)),
  ...(oull ? [inv(OULL.uniqueName, "Oull", "mod", oull)] : []),
];
const model = (inventory: InventoryRow[], gear: GearCopy[] | null = null, observed = 1) => buildModel({ observed_at: observed, inventory, catalog, relics: [], prices: { prices: {} } } as unknown as Bundle, undefined, null, null, null, null, gear);

const account = [
  inv("/W/KuvaHek", "Kuva Hek", "weapon", 1, true), // held and mastered
  inv("/W/KuvaNukor", "Kuva Nukor", "weapon", 0, true), // mastered, since sold
  inv("/W/TenetCycron", "Tenet Cycron", "weapon", 1, false), // held, still to rank
];

test("the adversary weapons are the catalog's Kuva, Tenet and Coda weapons, nothing else", () => {
  const ws = adversaryWeapons(model(account));
  assert.deepEqual(ws.map((w) => w.name), ["Kuva Hek", "Kuva Nukor", "Tenet Cycron", "Coda Hema", "Dual Coda Torxica"]);
  assert.equal(adversaryKind("Dual Coda Torxica"), "coda");
  assert.equal(adversaryKind("Paracesis"), null);
});

test("held and mastered are told apart, and each group counts both of how many", () => {
  const ws = adversaryWeapons(model(account));
  const by = (n: string) => ws.find((w) => w.name === n)!;
  assert.deepEqual([by("Kuva Hek").held, by("Kuva Hek").mastered], [true, true]);
  assert.deepEqual([by("Kuva Nukor").held, by("Kuva Nukor").mastered], [false, true]);
  assert.deepEqual([by("Tenet Cycron").held, by("Tenet Cycron").mastered], [true, false]);
  assert.deepEqual([by("Coda Hema").held, by("Coda Hema").mastered], [false, false]);
  const groups = adversaryGroups(ws).map((g) => [g.kind, g.held, g.mastered, g.total]);
  assert.deepEqual(groups, [["kuva", 1, 2, 2], ["tenet", 1, 0, 1], ["coda", 0, 0, 2]]);
});

test("what is left is what isn't mastered, a held one included; mastered ones stay in the view", () => {
  const ws = adversaryWeapons(model(account));
  assert.deepEqual(ws.filter(isLeft).map((w) => w.name), ["Tenet Cycron", "Coda Hema", "Dual Coda Torxica"]);
  assert.equal(ws.length, 5);
});

test("a held weapon still says how it is got, not only to level it", () => {
  const hek = adversaryWeapons(model(account)).find((w) => w.name === "Kuva Hek")!;
  assert.doesNotMatch(hek.acq.how, /You have it/);
});

test("the maintainer's first example: missing Vome but holding Oull is no warning", () => {
  const c = modCheck(model(requiemRows(["Vome"], 1)), "requiem");
  assert.deepEqual(c.missing, ["Vome"]);
  assert.equal(c.warn, false);
  assert.equal(modWarning(c), null);
});

test("the maintainer's second example: every Requiem mod but no Oull is no warning", () => {
  const c = modCheck(model(requiemRows()), "requiem");
  assert.deepEqual(c.missing, []);
  assert.equal(c.standIn?.have, 0);
  assert.equal(c.warn, false);
});

test("the maintainer's third case: missing Vome with no Oull warns and names Vome", () => {
  const c = modCheck(model(requiemRows(["Vome"])), "requiem");
  assert.equal(c.warn, true);
  assert.match(modWarning(c)!, /Vome/);
  assert.match(modWarning(c)!, /no Oull/);
});

test("two kinds missing warn even with Oull, which stands in for one only", () => {
  const c = modCheck(model(requiemRows(["Vome", "Khra"], 2)), "requiem");
  assert.equal(c.warn, true);
  assert.match(modWarning(c)!, /Khra and Vome/);
});

test("the rule on its own", () => {
  assert.equal(needsWarning(0, false), false);
  assert.equal(needsWarning(1, true), false);
  assert.equal(needsWarning(1, false), true);
  assert.equal(needsWarning(2, true), true);
});

test("Oull is not one of the kinds, and a Coda's mods are the Antivirus ones, with no stand-in", () => {
  const r = modCheck(model(requiemRows()), "requiem");
  assert.equal(r.kinds.length, 8);
  assert.ok(!r.kinds.some((k) => k.name === "Oull"));
  const a = modCheck(model([inv("/Lotus/Upgrades/Mods/Immortal/AntivirusEightMod", "Computer Cop", "mod", 3)]), "antivirus");
  assert.deepEqual(a.kinds.map((k) => [k.name, k.have]), [["Computer Cop", 3]]);
  assert.equal(a.standIn, null);
  assert.equal(a.warn, false);
});

test("without an inventory read nothing is held, nothing is missing and nothing warns", () => {
  const m = model([], null, 0);
  for (const family of ["requiem", "antivirus"] as const) {
    const c = modCheck(m, family);
    assert.equal(c.known, false);
    assert.deepEqual(c.missing, []);
    assert.equal(c.warn, false);
  }
  assert.ok(adversaryWeapons(m).every((w) => !w.held));
});

test("a held copy's bonus element comes from the inventory read's tag; an unknown tag names none", () => {
  const gear = [{ type: "/W/KuvaHek", f: 0, p: 0, bonus: [["InnateHeatDamage", 536870911]] }] as unknown as GearCopy[];
  const hek = adversaryWeapons(model(account, gear)).find((w) => w.name === "Kuva Hek")!;
  assert.deepEqual(hek.bonuses.map((b) => b.element), ["Heat"]);
  assert.equal(bonusElement("InnateSomethingDamage"), null);
  assert.equal(bonusElement("WeaponFireRateMod"), null);
});

test("where to start says only what the researched notes say", () => {
  const texts = Object.values(research as Record<string, { how: string }>).map((r) => r.how).join("\n");
  for (const fact of ["The War Within", "MR5", "Railjack", "Larvlings", "Granum Void on a Corpus Ship", "Ergo Glast", "Eleanor (The Hex, Höllvania Central Mall)", "Live Heartcell", "every 4 days", "MR 17"]) assert.ok(texts.includes(fact), fact);
  assert.match(ADVERSARY.kuva.start, /The War Within, MR 5 and Railjack/);
  assert.equal(ADVERSARY.coda.popular, null);
});
