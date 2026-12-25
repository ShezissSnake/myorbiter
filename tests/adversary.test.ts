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
import { readFileSync } from "node:fs";
import { ADVERSARY, BONUS_RANGE, FAMILY_KINDS, PROGENITOR, PROGENITOR_SOURCE, adversaryGroups, adversaryKind, adversaryWeapons, bonusElement, coveredLine, heldWords, isLeft, modCheck, modWarning, needsWarning, progenitorElement, shortfallLine, usableCopies } from "../src/lib/core/adversary";
import type { OverframeFile } from "../src/lib/core/builds/overframeList";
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

test("the warning's first example: missing Vome but holding Oull is no warning", () => {
  const c = modCheck(model(requiemRows(["Vome"], 1)), "requiem");
  assert.deepEqual(c.missing, ["Vome"]);
  assert.equal(c.warn, false);
  assert.equal(modWarning(c), null);
});

test("the warning's second example: every Requiem mod but no Oull is no warning", () => {
  const c = modCheck(model(requiemRows()), "requiem");
  assert.deepEqual(c.missing, []);
  assert.equal(c.standIn?.have, 0);
  assert.equal(c.warn, false);
});

test("the warning's third case: missing Vome with no Oull warns and names Vome", () => {
  const c = modCheck(model(requiemRows(["Vome"])), "requiem");
  assert.equal(c.warn, true);
  assert.match(modWarning(c)!, /Vome/);
  assert.match(modWarning(c)!, /no Oull/);
});

test("a used-up Requiem copy is no usable copy: with only that left, the kind is missing", () => {
  const rows = requiemRows(["Vome"], 1);
  // Vome held once, every charge spent (rank 3 of 3), and once partly used (rank 1): one usable.
  const spent = (rank: number) => ({ ...inv("/Lotus/Upgrades/Mods/Immortal/ImmortalFourMod", "Vome", "mod", 1), rank, max_rank: 3 });
  assert.equal(usableCopies(model([...rows, spent(3)]), "/Lotus/Upgrades/Mods/Immortal/ImmortalFourMod"), 0);
  const c = modCheck(model([...rows, spent(3)]), "requiem");
  assert.deepEqual(c.missing, ["Vome"]);
  assert.equal(c.warn, false, "one missing, Oull held");
  assert.equal(usableCopies(model([...rows, spent(3), spent(1)]), "/Lotus/Upgrades/Mods/Immortal/ImmortalFourMod"), 1);
  // A used-up Oull stands in for nothing.
  const oullSpent = { ...inv(OULL.uniqueName, "Oull", "mod", 1), rank: 3, max_rank: 3 };
  assert.equal(modCheck(model([...requiemRows(["Vome"]), oullSpent]), "requiem").warn, true);
});

test("a spent copy is still held: the words say there is no usable one, not none", () => {
  const VOME = "/Lotus/Upgrades/Mods/Immortal/ImmortalFourMod";
  const spentVome = { ...inv(VOME, "Vome", "mod", 1), rank: 3, max_rank: 3 };
  const spentOull = { ...inv(OULL.uniqueName, "Oull", "mod", 1), rank: 3, max_rank: 3 };
  // The player's only Oull is spent, and Vome is held only spent.
  const c = modCheck(model([...requiemRows(["Vome"]), spentVome, spentOull]), "requiem");
  assert.deepEqual(c.missing, ["Vome"]);
  assert.equal(c.warn, true);
  assert.equal(modWarning(c), "Missing the Requiem mod: Vome (every copy spent), and no usable Oull to stand in for it (every copy spent).");
  assert.equal(heldWords(c.standIn!), "no usable copy (1 held, every charge spent)");
  assert.equal(heldWords(c.kinds.find((k) => k.name === "Vome")!), "no usable copy (1 held, every charge spent)");
  assert.equal(coveredLine(c), null);
  // Two missing with only a spent Oull.
  const two = modCheck(model([...requiemRows(["Vome", "Khra"]), spentOull]), "requiem");
  assert.equal(modWarning(two), "Missing 2 Requiem mods: Khra and Vome, and no usable Oull (every copy spent).");
  // Nothing held at all still says none held; a usable copy beside a spent one says both.
  assert.equal(heldWords(two.kinds.find((k) => k.name === "Khra")!), "none held");
  const both = modCheck(model([...requiemRows(["Vome"]), spentVome, { ...inv(VOME, "Vome", "mod", 2), rank: 1, max_rank: 3 }]), "requiem");
  assert.equal(heldWords(both.kinds.find((k) => k.name === "Vome")!), "2 usable, 1 with every charge spent");
  // One missing and a usable Oull: covered, in words true for a spent-only kind too.
  assert.equal(coveredLine(modCheck(model([...requiemRows(["Vome"], 1), spentVome]), "requiem")), "No usable Vome: Oull stands in for it.");
});

test("the catalog's shortfall is said with the catalog's own count, and so is every one held", () => {
  // The catalog lists one Antivirus mod; the inventory holds it and one the catalog lacks.
  const a = modCheck(model([inv("/Lotus/Upgrades/Mods/Immortal/AntivirusEightMod", "Computer Cop", "mod", 1), inv("/Lotus/Upgrades/Mods/Immortal/AntivirusOneMod", "Ice Cream", "mod", 1)]), "antivirus");
  assert.equal(a.kinds.length, 2);
  assert.equal(a.listed, 1);
  assert.equal(shortfallLine(a), "The item catalog lists 1 of the game's 8.");
  assert.equal(coveredLine(a), "You hold every one the item catalog lists.");
  // The Requiem mods: the game's number isn't set, so no shortfall, and every one is every one.
  const r = modCheck(model(requiemRows()), "requiem");
  assert.equal(shortfallLine(r), null);
  assert.equal(coveredLine(r), "You hold every one.");
  // Without a read, nothing is said held.
  assert.equal(coveredLine(modCheck(model([], null, 0), "antivirus")), null);
});

test("two kinds missing warn even with Oull, which stands in for one only", () => {
  const c = modCheck(model(requiemRows(["Vome", "Khra"], 2)), "requiem");
  assert.equal(c.warn, true);
  assert.match(modWarning(c)!, /Khra and Vome/);
  assert.match(modWarning(c)!, /Oull stands in for one only/);
  // Without an Oull held, the words don't speak of what it would do.
  const none = modWarning(modCheck(model(requiemRows(["Vome", "Khra"])), "requiem"))!;
  assert.match(none, /Khra and Vome, and no Oull\.$/);
  assert.doesNotMatch(none, /stands in/);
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
  // The game has eight; a catalog listing fewer is told apart by the view.
  assert.equal(FAMILY_KINDS.antivirus, 8);
  assert.match(ADVERSARY.coda.modsRule, /no sequence: one of the eight Antivirus mods is the right one, up to three are fitted at once, and no mod stands for another/);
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
  assert.equal(bonusElement("WeaponFireRateMod"), null);
  assert.equal(bonusElement("InnateDamage"), null);
});

test("the game's newer elements are named, and a tag whose word is no damage type names none", () => {
  for (const [tag, element] of [["InnateTauDamage", "Tau"], ["InnateBindDamage", "Bind"], ["InnateMarrowDamage", "Marrow"], ["InnateRendDamage", "Rend"], ["InnateViralDamage", "Viral"], ["InnateVoidDamage", "Void"]]) {
    assert.equal(bonusElement(tag), element, tag);
    const gear = [{ type: "/W/KuvaHek", f: 0, p: 0, bonus: [[tag, 536870911]] }] as unknown as GearCopy[];
    assert.deepEqual(adversaryWeapons(model(account, gear)).find((w) => w.name === "Kuva Hek")!.bonuses.map((x) => x.element), [element], tag);
  }
  // A word that is no damage type names nothing: not "Faction", not an inherited property.
  for (const tag of ["InnateFactionDamage", "InnateSomethingDamage", "InnateconstructorDamage", "InnatetoStringDamage"]) assert.equal(bonusElement(tag), null, tag);
});

test("the Overframe link is the weapon's own page, from the list's helper; none when it gives none", () => {
  const b = (id: number, itemId: number | undefined) => ({ id, path: `/build/${id}/kuva-hek/b/`, title: "B", item: "Kuva Hek", uniqueName: "/W/KuvaHek", itemId, author: "a", score: 50, formas: 1, created: "2026-01-01", updated: "2026-10-01", patch: "", category: "primary-weapons" as const });
  const file = { collected: "2026-11-03T00:00:00Z", source: "", permission: "", builds: [b(1, 7001), b(2, 7001)] } as unknown as OverframeFile;
  const ws = adversaryWeapons(model(account), file);
  assert.equal(ws.find((w) => w.name === "Kuva Hek")!.overframe, "https://overframe.gg/items/arsenal/7001/kuva-hek/");
  assert.equal(ws.find((w) => w.name === "Coda Hema")!.overframe, null);
  assert.ok(adversaryWeapons(model(account)).every((w) => w.overframe === null), "no list, no link");
});

test("the progenitor table: the wiki's rows, a Prime or Umbra as its base frame, every frame the catalog knows", () => {
  assert.deepEqual(PROGENITOR.map((r) => r.element), ["Impact", "Heat", "Cold", "Electricity", "Toxin", "Magnetic", "Radiation"]);
  assert.equal(PROGENITOR.reduce((n, r) => n + r.frames.length, 0), 67);
  assert.equal(new Set(PROGENITOR.flatMap((r) => r.frames)).size, 67, "no frame twice");
  assert.equal(progenitorElement("Ember"), "Heat");
  assert.equal(progenitorElement("Ember Prime"), "Heat");
  assert.equal(progenitorElement("Excalibur Umbra"), "Electricity");
  assert.equal(progenitorElement("Sirius & Orion"), "Impact");
  assert.equal(progenitorElement("Bonewidow"), null);
  assert.deepEqual(PROGENITOR_SOURCE, { page: "Adversary System/Progenitor", site: "wiki.warframe.com", edited: "2 April 2026", read: "2026-12-22" });
  assert.equal(BONUS_RANGE, "between 25 % and 60 % of the weapon's base damage");
  // Every frame in the table that the item catalog (the demo's, from @wfcd/items) doesn't know, by
  // name: such a row stays and is shown by name. Today only Brysko (Update 45), which the demo
  // catalog predates.
  const bundle = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as { catalog: CatalogItem[] };
  const frames = new Set(bundle.catalog.filter((i) => i.category === "Warframes").map((i) => i.name));
  assert.deepEqual(PROGENITOR.flatMap((r) => r.frames).filter((f) => !frames.has(f)), ["Brysko"]);
});

test("where to start says only what the researched notes and the wiki's progenitor page say", () => {
  const texts = Object.values(research as Record<string, { how: string }>).map((r) => r.how).join("\n");
  for (const fact of ["The War Within", "MR5", "Railjack", "Larvlings", "Granum Void on a Corpus Ship", "Ergo Glast", "Eleanor (The Hex, Höllvania Central Mall)", "Live Heartcell", "every 4 days", "MR 17"]) assert.ok(texts.includes(fact), fact);
  assert.match(ADVERSARY.kuva.start, /The War Within, MR 5 and Railjack/);
  // The wiki's words (PROGENITOR_SOURCE), as the view says them.
  assert.match(ADVERSARY.kuva.start, /a regular Grineer mission of level 20 or more \(not in Sorties, Void Fissures, Invasions, quests or Dark Sectors\)/);
  assert.match(ADVERSARY.tenet.start, /appears after the Granum Void in a Corpus Ship mission of level 10 or more/);
  assert.match(ADVERSARY.coda.start, /don't say what makes a Technocyte Coda appear/);
  assert.equal(ADVERSARY.coda.popular, null);
});

test("Brysko has a progenitor element and a frame-roles line that says it is a guess from his abilities", async () => {
  const { frameInfo } = await import("../src/lib/core/builds/suggest");
  assert.equal(progenitorElement("Brysko"), "Electricity");
  const info = frameInfo("Brysko");
  assert.ok(info, "a line for Brysko");
  assert.equal(info.guess, true);
  assert.deepEqual(info.roles, ["strength", "range"]);
});
