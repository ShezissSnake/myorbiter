import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lacking, readCatalogFile } from "./support/catalogFiles";
import {
  bonusIn,
  canSuggest,
  drainIn,
  focusOf,
  frameInfo,
  MAX_FORMA,
  allowedAt,
  meleeClassOf,
  modIndex,
  ownedFrom,
  suggest,
  suggestionNames,
  variantsFor,
  TIERS,
  toBuild,
  type ModIndex,
  type Owned,
  type Polarity,
  type Suggestion,
} from "../src/lib/core/builds/suggest";
import { combineElements, elementOfMod, ELEMENT_LABEL, type BaseElement, type CombinedElement } from "../src/lib/core/builds/element";
import { suggestAll, suggestVariants } from "./support/builds";
import type { CatalogItem, InventoryRow } from "../src/lib/core/types";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/builds-catalog.json", import.meta.url), "utf8")) as { catalog: CatalogItem[] };
const catalog = fixture.catalog;
const index = modIndex(catalog);
const item = (name: string) => {
  const x = catalog.find((c) => c.name === name && c.category !== "Mods");
  assert.ok(x, `${name} in the fixture`);
  return x;
};
const mod = (name: string) => {
  const m = index.byName.get(name);
  assert.ok(m, `${name} in the catalog`);
  return m;
};
/** Owns every mod and arcane in the catalog, at max rank. */
const all: Owned = new Map([...index.byName.values()].map((m) => [m.uniqueName, m.maxRank ?? 0]));
const only = (...names: string[]): Owned => new Map(names.map((n) => [mod(n).uniqueName, mod(n).maxRank ?? 0]));
const without = (...names: string[]): Owned => {
  const o = new Map(all);
  for (const n of names) o.delete(mod(n).uniqueName);
  return o;
};
const modNames = (s: Suggestion) => s.names.mods.filter((n): n is string => !!n);

/**
 * Capacity used and the capacity, recomputed from the build alone, as its card counts them: the
 * mods' drain, and the rank-based capacity plus what a counted aura or stance adds.
 */
function usedOf(s: Suggestion, idx: ModIndex): { used: number; bonus: number } {
  let used = 0;
  s.mods.forEach((m, i) => {
    if (!m) return;
    const c = idx.byPath.get(m.path)!;
    used += drainIn(c, m.rank ?? c.maxRank ?? 0, s.polarities?.mods?.[i] ?? null);
  });
  const fixed = (m: { path: string; rank?: number | null } | null | undefined, pol: Polarity | null | undefined) => {
    if (!m) return 0;
    const c = idx.byPath.get(m.path)!;
    return bonusIn(c, m.rank ?? c.maxRank ?? 0, pol ?? null);
  };
  // An aura or stance shown but not owned adds nothing until it is owned.
  let bonus = 0;
  if (!s.uncounted.includes("aura")) bonus += fixed(s.aura, s.polarities?.aura);
  if (!s.uncounted.includes("stance")) bonus += fixed(s.stance, s.polarities?.stance);
  if (s.exilus) {
    const c = idx.byPath.get(s.exilus.path)!;
    used += drainIn(c, s.exilus.rank ?? c.maxRank ?? 0, s.polarities?.exilus ?? null);
  }
  return { used, bonus };
}

function checkWhole(s: Suggestion, owned: Owned, idx: ModIndex) {
  assert.equal(s.source, "orbiter");
  assert.ok(s.note.startsWith("MyOrbiter's suggestion"), "the note says whose it is");
  const { used, bonus } = usedOf(s, idx);
  assert.equal(used, s.capacity.used, `${s.item} ${s.tier}: capacity adds up`);
  // The capacity is the rank's (30 or 40, two more a Forma for Kuva, Tenet and Coda, doubled from Intermediate) plus the aura or stance.
  const base = s.capacity.max - bonus;
  assert.ok(base >= 30 && base <= 80 && base % 2 === 0, `${s.item} ${s.tier}: capacity ${s.capacity.max} is a rank's ${base} plus ${bonus}`);
  assert.ok(s.capacity.used <= s.capacity.max, `${s.item} ${s.tier}: ${s.capacity.used} fits in ${s.capacity.max}`);
  // The aura or stance a suggestion shows though it isn't owned: marked, and never owned.
  const shown = (["aura", "stance"] as const).filter((k) => s.uncounted.includes(k)).map((k) => s[k]!.path);
  for (const p of shown) assert.ok(!owned.has(p), `${idx.byPath.get(p)?.name} is shown as not owned`);
  const paths = [...s.mods.filter((m) => m).map((m) => m!.path), s.aura?.path, s.exilus?.path, s.stance?.path, ...s.arcanes.map((a) => a.path)].filter((p): p is string => !!p);
  for (const p of paths) assert.ok(owned.has(p) || shown.includes(p), `${idx.byPath.get(p)?.name} is owned`);
  assert.equal(new Set(paths).size, paths.length, "no mod twice");
  s.mods.forEach((m, i) => assert.equal(!!m, !!s.reasons.mods[i], "a reason for every filled slot"));
  if (s.tier === "low") assert.equal(s.forma, 0, "no Forma for a new player");
  if (s.tier !== "high") assert.equal(s.umbraForma, 0, "Umbra Forma is Veteran");
  for (const p of paths) assert.ok(allowedAt(idx.byPath.get(p)!, s.tier), `${idx.byPath.get(p)?.name} is within ${s.tier}`);
  assert.ok(s.formaSlots <= MAX_FORMA);
}

// ---------------------------------------------------------------- capacity rules

test("drain: base + rank; a matching slot halves it rounded up, a mismatched one adds a quarter rounded up", () => {
  const serration = mod("Serration"); // madurai, 4 + 10
  assert.equal(drainIn(serration, 10, null), 14);
  assert.equal(drainIn(serration, 10, "madurai"), 7);
  assert.equal(drainIn(serration, 10, "vazarin"), 18);
  assert.equal(drainIn(serration, 10, "universal"), 7, "Omni matches");
  assert.equal(drainIn(mod("Umbral Intensify"), 10, "universal"), 20, "but not Umbra");
  assert.equal(drainIn(mod("Umbral Intensify"), 10, "umbra"), 8);
});

test("aura and stance: base + rank added, doubled when matched, a fifth less when not", () => {
  const cp = mod("Corrosive Projection"); // naramon, -2 at rank 5
  assert.equal(bonusIn(cp, 5, null), 7);
  assert.equal(bonusIn(cp, 5, "naramon"), 14);
  assert.equal(bonusIn(cp, 5, "madurai"), 5);
});

test("capacity at each tier: 30, 60 with a catalyst, 60 with Forma; Kuva weapons gain two ranks a Forma, only the Forma they need", () => {
  const soma = suggestAll(item("Soma Prime"), all, index);
  assert.deepEqual(TIERS.map((t) => soma[t].capacity.max), [30, 60, 60]);
  assert.deepEqual(TIERS.map((t) => soma[t].catalyst), [false, true, true]);
  const hek = suggestAll(item("Kuva Hek"), all, index);
  assert.equal(hek.low.capacity.max, 30);
  // Each Forma adds two ranks (doubled by the Catalyst), up to rank 40 at five: none taken that the mods don't need.
  for (const t of ["medium", "high"] as const) assert.equal(hek[t].capacity.max, 2 * (30 + 2 * Math.min(5, hek[t].forma!)), `${t}: ${hek[t].forma} Forma`);
  assert.ok(hek.medium.forma! < 5, `Intermediate takes ${hek.medium.forma} Forma, not five it doesn't need`);
  const mech = suggestAll(item("Voidrig"), all, index);
  // A Necramech starts at rank 30 and gains two ranks a Forma, as Kuva weapons do.
  assert.equal(mech.low.capacity.max, 30);
  for (const t of ["medium", "high"] as const) assert.equal(mech[t].capacity.max, 2 * (30 + 2 * Math.min(5, mech[t].forma!)), `${t}: ${mech[t].forma} Forma`);
  for (const s of [...Object.values(soma), ...Object.values(hek), ...Object.values(mech)]) checkWhole(s, all, index);
});

test("capacity fitting: no Forma or exilus for a new player; Intermediate gets both, but no weapon arcane; the least valuable mods give way first", () => {
  const soma = suggestAll(item("Soma Prime"), all, index);
  assert.equal(soma.low.forma, 0);
  assert.equal(soma.low.exilus, undefined);
  assert.equal(soma.medium.names.exilus, "Rifle Ammo Mutation", "the plain one: Primed mods are Veteran");
  assert.deepEqual(soma.medium.arcanes, [], "weapon arcanes need an Arcane Adapter: Veteran only");
  assert.equal(soma.high.adapters?.arcane, true);
  assert.equal(soma.high.adapters?.exilus, true);
  // At 30 the core stays at full rank and what's lowered or left out is further down the list.
  const low = modNames(soma.low);
  assert.ok(low.includes("Serration") && low.includes("Split Chamber"), low.join(", "));
  const serration = soma.low.mods.find((m) => m?.path === mod("Serration").uniqueName);
  assert.equal(serration?.rank, undefined, "Serration at max rank");
  assert.ok(modNames(soma.medium).length > low.length, "more fits with a catalyst");
  assert.ok(modNames(soma.medium).length === 8 && modNames(soma.high).length === 8, "and all eight with Forma");
  assert.ok(soma.high.formaSlots > 0);
});

test("de-ranked mods say so in their reason", () => {
  const s = suggest(item("Soma Prime"), "low", all, index);
  s.mods.forEach((m, i) => {
    if (m?.rank != null) assert.match(s.reasons.mods[i]!, /Rank \d+ of \d+, to fit 30 capacity/);
  });
});

// ---------------------------------------------------------------- weapons

test("a crit rifle (Soma Prime): the crit core, Viral then Heat in slot order", () => {
  const soma = item("Soma Prime");
  assert.equal(focusOf(soma, "rifle"), "crit");
  const s = suggest(soma, "high", all, index);
  assert.equal(s.focus, "crit");
  const names = modNames(s);
  for (const n of ["Serration", "Split Chamber", "Vital Sense", "Point Strike"]) assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  assert.ok(!names.includes("Galvanized Aptitude"), "no status mod on a crit rifle");
  const at = (n: string) => s.names.mods.indexOf(n);
  const heat = s.names.mods.findIndex((n) => n === "Hellfire" || n === "Thermite Rounds");
  const toxin = s.names.mods.findIndex((n) => n === "Infected Clip" || n === "Malignant Force");
  const cold = s.names.mods.findIndex((n) => n === "Primed Cryo Rounds" || n === "Cryo Rounds" || n === "Rime Rounds");
  assert.ok(toxin >= 0 && cold >= 0 && heat >= 0, "Viral and Heat");
  assert.ok(heat > toxin && heat > cold, "Heat after the Toxin and Cold, so they combine into Viral");
  assert.ok(at("Serration") >= 0);
  checkWhole(s, all, index);
});

test("a status shotgun (Exergis): 60/60 elementals and status, no crit mods", () => {
  const ex = item("Exergis");
  assert.equal(focusOf(ex, "shotgun"), "status");
  const s = suggest(ex, "high", all, index);
  const names = modNames(s);
  for (const n of ["Primed Point Blank", "Hell's Chamber", "Toxic Barrage", "Frigid Blast", "Galvanized Savvy"]) assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  for (const n of ["Primed Ravage", "Blunderbuss", "Critical Deceleration"]) assert.ok(!names.includes(n), `no ${n}`);
  assert.equal(s.names.exilus, "Primed Shotgun Ammo Mutation");
  checkWhole(s, all, index);
});

test("a hybrid shotgun (Kuva Hek) runs crit and the 60/60s, with Galvanized Hell", () => {
  const s = suggest(item("Kuva Hek"), "high", all, index);
  assert.equal(s.focus, "hybrid");
  const names = modNames(s);
  for (const n of ["Primed Point Blank", "Primed Ravage", "Toxic Barrage", "Frigid Blast", "Galvanized Hell"]) assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
});

test("a melee (Gram Prime): Condition Overload, Blood Rush and Weeping Wounds by its stats, a Heavy Blade stance, Primed Reach", () => {
  const gram = item("Gram Prime");
  assert.equal(meleeClassOf(gram), "Heavy Blade");
  const s = suggest(gram, "high", all, index);
  assert.equal(s.focus, "hybrid");
  const names = modNames(s);
  for (const n of ["Condition Overload", "Blood Rush", "Weeping Wounds", "Primed Reach"]) assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  assert.ok(s.stance, "a stance");
  assert.equal(index.byPath.get(s.stance!.path)?.compatName, "Heavy Blade");
  assert.equal(s.names.arcanes[0], "Melee Duplicate");
  // Without a stance owned, one is shown in its slot, marked as not owned and not counted, and not also as an upgrade.
  const noStanceOwned = new Map([...all].filter(([p]) => index.byPath.get(p)?.type !== "Stance Mod"));
  const noStance = suggest(gram, "medium", noStanceOwned, index);
  assert.equal(index.byPath.get(noStance.stance!.path)?.compatName, "Heavy Blade");
  assert.deepEqual(noStance.uncounted, ["stance"]);
  assert.match(noStance.reasons.stance ?? "", /isn't in your inventory yet, so the capacity it adds isn't counted: \d+ more once you have it\.$/);
  assert.ok(!noStance.upgrades.some((u) => index.byPath.get(u.path)?.type === "Stance Mod"), "not also an upgrade");
  checkWhole(noStance, noStanceOwned, index);
  checkWhole(s, all, index);
});

test("a melee whose class MyOrbiter can't tell gets no stance, and the note says so", () => {
  const odd = { ...item("Gram Prime"), name: "Mystery Blade", uniqueName: "/Lotus/Weapons/Tenno/Melee/Swords/Mystery/Mystery" };
  assert.equal(meleeClassOf(odd), null);
  const s = suggest(odd, "medium", all, index);
  assert.equal(s.stance, undefined);
  assert.match(s.note, /can't tell this weapon's class/);
});

test("Primed versions when owned, the plain ones otherwise, with the Primed one as an upgrade (Veteran)", () => {
  const withPrimed = suggest(item("Kuva Hek"), "high", all, index);
  assert.ok(modNames(withPrimed).includes("Primed Point Blank"));
  const plain = suggest(item("Kuva Hek"), "high", without("Primed Point Blank"), index);
  assert.ok(modNames(plain).includes("Point Blank"));
  assert.deepEqual(plain.upgrades.find((u) => u.name === "Primed Point Blank")?.replaces, "Point Blank");
  // Below Veteran, Primed mods are neither used nor offered.
  const mid = suggest(item("Kuva Hek"), "medium", all, index);
  assert.ok(modNames(mid).includes("Point Blank") && !modNames(mid).includes("Primed Point Blank"));
  assert.ok(!mid.upgrades.some((u) => u.name.startsWith("Primed ")), mid.upgrades.map((u) => u.name).join(", "));
});

test("only owned mods go in the main build; the rest are listed as upgrades", () => {
  const owned = only("Serration", "Split Chamber", "Hellfire");
  for (const tier of TIERS) {
    const s = suggest(item("Soma Prime"), tier, owned, index);
    assert.deepEqual(modNames(s).sort(), ["Hellfire", "Serration", "Split Chamber"]);
    const up = s.upgrades.map((u) => u.name);
    for (const n of ["Vital Sense", "Point Strike"]) assert.ok(up.includes(n), `${n} as an upgrade: ${up.join(", ")}`);
    checkWhole(s, owned, index);
  }
  const none = suggest(item("Soma Prime"), "high", new Map(), index);
  assert.equal(modNames(none).length, 0);
  assert.equal(none.arcanes.length, 0);
  assert.ok(none.upgrades.length >= 8);
  assert.match(none.note, /you don't hold a mod MyOrbiter would put there/);
});

test("ownedFrom reads TennoScope's rows: path or path#rank, the highest rank kept, mods and arcanes only", () => {
  const row = (item_id: string, category: string, rank: number | null, quantity = 1): InventoryRow => ({ item_id, name: "", category, quantity, mastered: false, image_name: null, rank, max_rank: null });
  const o = ownedFrom([
    row("/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod", "mod", null, 15),
    row("/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod#10", "mod", 10),
    row("/Lotus/Upgrades/CosmeticEnhancers/Offensive/Foo#3", "arcane", 3),
    row("/Lotus/Powersuits/Saryn/Saryn", "frame", null),
    row("/Lotus/Upgrades/Mods/Rifle/Gone", "mod", null, 0),
  ]);
  assert.equal(o.get("/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod"), 10);
  assert.equal(o.get("/Lotus/Upgrades/CosmeticEnhancers/Offensive/Foo"), 3);
  assert.equal(o.size, 2);
});

test("the canonical copy of a repeated name: not the starter copy, and the right Pressure Point and Adaptation", () => {
  assert.equal(mod("Serration").maxRank, 10);
  assert.equal(mod("Serration").uniqueName, "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod");
  assert.equal(mod("Pressure Point").uniqueName, "/Lotus/Upgrades/Mods/Melee/WeaponMeleeDamageMod");
  assert.equal(mod("Adaptation").uniqueName, "/Lotus/Upgrades/Mods/Warframe/AvatarResistanceOnDamageMod");
  assert.equal(mod("Primed Point Blank").maxRank, 10, "Primed mods live under /Expert/ under their own names");
});

// ---------------------------------------------------------------- warframes

test("a caster frame (Saryn Prime): strength and range, energy mods because she spams, Energy Siphon", () => {
  const saryn = item("Saryn Prime");
  assert.deepEqual(frameInfo(saryn.name)?.roles, ["strength", "range"]);
  const s = suggest(saryn, "high", all, index);
  const names = modNames(s);
  for (const n of ["Umbral Intensify", "Transient Fortitude", "Stretch", "Primed Flow", "Streamline", "Primed Continuity"]) assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  assert.ok(!names.includes("Overextended"), "Overextended would cut her strength");
  assert.equal(s.names.aura, "Energy Siphon");
  assert.equal(s.umbraForma, 1, "an Umbra Forma for Umbral Intensify");
  assert.deepEqual(s.names.arcanes, ["Molt Augmented", "Arcane Energize"]);
  // Below the high tier the plain Intensify, not the Umbral or Archon one.
  const mid = modNames(suggest(saryn, "medium", all, index));
  assert.ok(mid.includes("Intensify") && mid.includes("Flow") && !mid.includes("Primed Flow"), mid.join(", "));
  checkWhole(s, all, index);
});

test("a tank frame (Rhino Prime): health, armour, Adaptation and Rolling Guard; Corrosive Projection; Ironclad Charge", () => {
  const s = suggest(item("Rhino Prime"), "high", all, index);
  const names = modNames(s);
  for (const n of ["Umbral Vitality", "Umbral Fiber", "Adaptation", "Rolling Guard", "Umbral Intensify"]) assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  assert.equal(s.names.aura, "Corrosive Projection");
  assert.equal(s.names.exilus, "Power Drift", "Iron Skin covers knockdowns");
  const ironclad = suggest(item("Rhino Prime"), "medium", all, index);
  assert.ok(modNames(ironclad).includes("Ironclad Charge"), "the iconic augment");
  checkWhole(s, all, index);
});

test("knockdowns: Primed Sure Footed in the exilus at the high tier for frames that fight up close", () => {
  const ex = item("Excalibur");
  assert.equal(frameInfo(ex.name)?.knockdown, true);
  assert.equal(suggest(ex, "high", all, index).names.exilus, "Primed Sure Footed");
  assert.equal(suggest(ex, "medium", all, index).names.exilus, "Sure Footed", "Intermediate: an adapter, but no Primed mods");
  assert.equal(suggest(ex, "low", all, index).exilus, undefined, "no exilus for a new player");
  const fallback = suggest(ex, "high", without("Primed Sure Footed"), index);
  assert.equal(fallback.names.exilus, "Sure Footed");
  assert.equal(fallback.upgrades.find((u) => u.name === "Primed Sure Footed")?.replaces, "Sure Footed");
});

test("frame arcanes from Intermediate (the easy ones), none for a new player", () => {
  assert.equal(suggest(item("Saryn Prime"), "low", all, index).arcanes.length, 0);
  assert.deepEqual(suggest(item("Saryn Prime"), "medium", all, index).names.arcanes, ["Molt Augmented"], "Arcane Energize is an Eidolon arcane: Veteran");
  assert.equal(suggest(item("Saryn Prime"), "high", all, index).arcanes.length, 2);
});

// ---------------------------------------------------------------- variants and tags

test("variants: Saryn's Star Chart and Steel Path nuke, tagged; the nuke takes survival up front", () => {
  const saryn = item("Saryn Prime");
  const vs = variantsFor(saryn);
  assert.deepEqual(vs.map((v) => [v.id, v.label]), [["starChart", "Star Chart"], ["steelPath", "Steel Path nuke"]]);
  assert.deepEqual(vs[0].tags, ["Caster", "Star Chart", "Nuke"]);
  assert.deepEqual(vs[1].tags, ["Caster", "Steel Path", "Nuke", "Health tank"]);
  const [chart, sp] = suggestVariants(saryn, "medium", all, index);
  assert.deepEqual(sp.tags, vs[1].tags);
  assert.equal(sp.variant.id, "steelPath");
  assert.ok(modNames(sp).includes("Vitality"), modNames(sp).join(", "));
  assert.ok(!modNames(chart).includes("Vitality"), modNames(chart).join(", "));
  assert.equal(chart.id, `orbiter-medium-${saryn.uniqueName}`, "the default keeps its id");
  assert.equal(sp.id, `orbiter-medium-steelPath-${saryn.uniqueName}`);
  assert.match(sp.note, /This is the Steel Path nuke variant/);
  for (const s of [chart, sp]) checkWhole(s, all, index);
});

test("variants: Rhino's Tank / Steel Path and Caster / Star Chart choose different mods", () => {
  const rhino = item("Rhino Prime");
  assert.deepEqual(variantsFor(rhino).map((v) => [v.label, v.tags]), [["Tank / Steel Path", ["Tank", "Steel Path", "Health tank"]], ["Caster / Star Chart", ["Caster", "Star Chart"]]]);
  const [tank, caster] = suggestVariants(rhino, "medium", all, index);
  assert.ok(modNames(tank).includes("Steel Fiber") && modNames(tank).includes("Vitality"), modNames(tank).join(", "));
  assert.ok(modNames(caster).includes("Streamline") && !modNames(tank).includes("Streamline"), `${modNames(caster).join(", ")} / ${modNames(tank).join(", ")}`);
  assert.equal(suggest(rhino, "medium", all, index, 0, null, null, "caster").variant.label, "Caster / Star Chart");
  assert.equal(suggest(rhino, "medium", all, index, 0, null, null, "nope").variant.id, "tank", "an unknown variant falls back to the default");
});

test("variants: Hildryn is a shield tank, Mag gates with Catalyzing Shields and Brief Respite", () => {
  const hil = variantsFor(item("Hildryn"));
  assert.deepEqual(hil.map((v) => v.label), ["Tank / Steel Path", "Caster / Star Chart"]);
  assert.deepEqual(hil[0].tags, ["Tank", "Steel Path", "Shield gating"]);
  const tank = suggest(item("Hildryn"), "medium", all, index);
  assert.ok(modNames(tank).includes("Redirection"), modNames(tank).join(", "));
  assert.ok(!modNames(tank).includes("Catalyzing Shields") && tank.names.aura !== "Brief Respite", "her shields are her energy: no gating mods");
  const mag = variantsFor(item("Mag"));
  assert.equal(mag[1].survival, "shieldGate");
  assert.ok(mag[1].tags.includes("Shield gating"));
  const gate = suggest(item("Mag"), "medium", all, index, 0, null, null, mag[1].id);
  assert.ok(modNames(gate).includes("Catalyzing Shields"), modNames(gate).join(", "));
  assert.equal(gate.names.aura, "Brief Respite");
  // A new player has neither (both Intermediate): the build goes without.
  const low = suggest(item("Mag"), "low", all, index, 0, null, null, mag[1].id);
  assert.ok(!modNames(low).includes("Catalyzing Shields") && low.names.aura !== "Brief Respite");
  checkWhole(gate, all, index);
});

test("weapons: one build, tagged by what it's built around; toBuild keeps the tags", () => {
  assert.deepEqual(suggest(item("Soma Prime"), "high", all, index).tags, ["All-round", "Crit"]);
  assert.deepEqual(suggest(item("Exergis"), "high", all, index).tags, ["All-round", "Status"]);
  assert.equal(variantsFor(item("Soma Prime")).length, 1);
  assert.deepEqual(toBuild(suggest(item("Saryn Prime"), "high", all, index, 0, null, null, "steelPath"), 1).tags, ["Caster", "Steel Path", "Nuke", "Health tank"]);
});

test("every tier keeps to its availability, for every variant of the fixture's frames", () => {
  for (const f of catalog.filter((c) => c.category === "Warframes" && c.type === "Warframe")) {
    for (const tier of TIERS) for (const s of suggestVariants(f, tier, all, index)) checkWhole(s, all, index);
  }
});

// ---------------------------------------------------------------- the rest

test("a Necramech: twelve slots, survival first, Ironbride mods on Bonewidow", () => {
  const v = suggest(item("Voidrig"), "medium", all, index);
  assert.equal(v.mods.length, 12);
  const names = modNames(v);
  for (const n of ["Necramech Vitality", "Necramech Steel Fiber", "Necramech Rage", "Necramech Intensify", "Necramech Flow"]) assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  assert.ok(modNames(suggest(item("Bonewidow"), "high", all, index)).includes("Necramech Pressure Point"));
  checkWhole(v, all, index);
});

test("companions and archwings: ten and eight slots, loot and survival", () => {
  const carrier = suggest(item("Carrier Prime"), "high", all, index);
  assert.equal(carrier.mods.length, 10);
  assert.ok(modNames(carrier).includes("Vacuum") && modNames(carrier).includes("Primed Regen"));
  const smeeta = suggest(item("Smeeta Kavat"), "medium", all, index);
  assert.ok(modNames(smeeta).includes("Fetch") && !modNames(smeeta).includes("Vacuum"), "beasts fetch");
  const odo = suggest(item("Odonata Prime"), "medium", all, index);
  assert.equal(odo.mods.length, 8);
  assert.ok(modNames(odo).includes("Hyperion Thrusters"));
  for (const s of [carrier, smeeta, odo]) checkWhole(s, all, index);
  for (const tier of TIERS) checkWhole(suggest(item("Smeeta Kavat"), tier, all, index), all, index);
});

test("arch-guns, pistols and companion weapons take their own families", () => {
  const g = suggest(item("Kuva Grattler"), "high", all, index);
  assert.ok(modNames(g).includes("Primed Rubedo-Lined Barrel"));
  assert.equal(g.arcanes.length, 0);
  const lex = suggest(item("Lex Prime"), "high", all, index);
  assert.ok(modNames(lex).includes("Hornet Strike"));
  const sweeper = item("Sweeper Prime");
  assert.ok(canSuggest(sweeper));
  assert.ok(modNames(suggest(sweeper, "high", all, index)).includes("Primed Point Blank"), "Sweeper takes shotgun mods");
  for (const s of [g, lex]) checkWhole(s, all, index);
});

test("Forma stays within MAX_FORMA even when everything is owned", () => {
  for (const n of ["Carrier Prime", "Smeeta Kavat", "Rhino Prime", "Soma Prime"]) assert.ok(suggest(item(n), "high", all, index).formaSlots <= MAX_FORMA, n);
});

test("toBuild: the saved Build shape, source orbiter, no MyOrbiter-only fields", () => {
  const s = suggest(item("Saryn Prime"), "high", all, index);
  const b = toBuild(s, 123);
  assert.equal(b.source, "orbiter");
  assert.equal(b.kind, "warframe");
  assert.equal(b.importedAt, 123);
  assert.equal(b.mods.length, 8);
  assert.deepEqual(b.shards, []);
  assert.ok(!("reasons" in b) && !("upgrades" in b));
  assert.equal(b.aura?.path, s.aura?.path);
});

test("canSuggest: gear yes, resources and amps no", () => {
  assert.ok(canSuggest(item("Soma Prime")));
  assert.ok(!canSuggest(mod("Serration")));
  assert.ok(!canSuggest({ uniqueName: "/x", name: "Sirocco", category: "Primary", type: "Pistol", productCategory: "OperatorAmps" } as CatalogItem));
});

test("every name the engine can pick is in the fixture catalog", () => {
  const missing = suggestionNames().filter((n) => !index.byName.has(n));
  assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------- against the catalog and inventory: the player's own (public/dev-bundle.json) when it is there, else the demo's

const bundleRead = readCatalogFile<{ catalog: CatalogItem[]; inventory: InventoryRow[] }>("dev-bundle.json");
const bundle = bundleRead.data;
const from = `${bundleRead.source}dev-bundle.json`;

test(`catalog (${from}): every name the engine can pick exists, as a full copy`, () => {
  const idx = modIndex(bundle.catalog);
  assert.deepEqual(lacking(bundleRead.source, suggestionNames(), idx.byName, fixture.catalog), []);
  for (const n of suggestionNames()) assert.ok(!/\/(Beginner|Intermediate)\//.test(idx.byName.get(n)?.uniqueName ?? ""), `${n} is not a starter copy`);
});

test(`catalog (${from}): the curated table covers every warframe`, () => {
  const frames = bundle.catalog.filter((x) => x.category === "Warframes" && x.type === "Warframe" && x.name !== "Helminth");
  assert.deepEqual(frames.filter((f) => !frameInfo(f.name)).map((f) => f.name), []);
});

test(`inventory (${from}): every suggestable item at every tier fits, from owned mods only`, () => {
  const idx = modIndex(bundle.catalog);
  const owned = ownedFrom(bundle.inventory);
  let n = 0;
  for (const x of bundle.catalog) {
    if (x.category === "Mods" || x.category === "Arcanes" || !canSuggest(x)) continue;
    for (const tier of TIERS) checkWhole(suggest(x, tier, owned, idx), owned, idx);
    n++;
  }
  assert.ok(n > 500, `${n} items`);
});

// ---------------------------------------------------------------- the elements a weapon's mods make

const demoIndex = modIndex(bundle.catalog);
const demoAll: Owned = new Map([...demoIndex.byName.values()].map((m) => [m.uniqueName, m.maxRank ?? 0]));
const WEAPON_KINDS = ["primary", "secondary", "melee", "companionWeapon", "archgun", "archmelee"];

/** What a suggestion's mods make, read from the mods' own stats in slot order, then the weapon's own elements. */
function elementsOf(x: CatalogItem, s: Suggestion) {
  const slots = s.mods.map((m) => (m ? elementOfMod(demoIndex.byPath.get(m.path)) : null));
  const own = (es: string[]) => es.filter((e) => (x.damage?.[e] ?? 0) > 0);
  const base = [...slots.filter((e): e is BaseElement => !!e), ...(own(["heat", "cold", "electricity", "toxin"]) as BaseElement[])];
  const fromBase = combineElements(base);
  const made = combineElements(base, own(["blast", "corrosive", "gas", "magnetic", "radiation", "viral"]) as CombinedElement[]);
  // The element each base one ends up in: itself, or the pair it is half of.
  const endsAs = (e: BaseElement) => (fromBase.includes(e) ? e : fromBase.find((r) => base.some((o) => o !== e && combineElements([e, o])[0] === r))!);
  return { slots, made, endsAs };
}

for (const [whose, owned] of [["every mod owned", demoAll], ["the inventory's mods", ownedFrom(bundle.inventory)]] as [string, Owned][]) {
  test(`catalog (${from}), ${whose}: each suggested weapon build's words name the elements its mods make in their slots`, () => {
    const wrong: string[] = [];
    let builds = 0;
    for (const x of bundle.catalog) {
      if (x.category === "Mods" || x.category === "Arcanes" || !canSuggest(x)) continue;
      for (const tier of TIERS) {
        const s = suggest(x, tier, owned, demoIndex);
        if (!WEAPON_KINDS.includes(s.kind)) continue;
        builds++;
        const { slots, made, endsAs } = elementsOf(x, s);
        slots.forEach((e, i) => {
          if (!e) return;
          const into = endsAs(e);
          const why = s.reasons.mods[i]!;
          if (!(into === e ? why.startsWith(`${ELEMENT_LABEL[e]} on its own`) : why.includes(`makes ${ELEMENT_LABEL[into]}`))) wrong.push(`${x.name} ${tier}, ${s.names.mods[i]} (${into}): ${why}`);
        });
        const said = made.map((e) => ELEMENT_LABEL[e]);
        const words = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0];
        if (!s.note.includes(words ? `Its elements, in slot order: ${words}.` : "No elemental mods in it yet.")) wrong.push(`${x.name} ${tier}, the note, for ${words}`);
      }
    }
    assert.ok(builds > 500, `${builds} builds`);
    assert.equal(wrong.length, 0, `${wrong.length} wrong in ${builds} builds, such as ${wrong.slice(0, 5).join(" | ")}`);
  });
}

test(`catalog (${from}): a build with a Toxin and a Cold mod makes Viral, whatever other elements it has`, () => {
  const apart: string[] = [];
  for (const x of bundle.catalog) {
    if (x.category === "Mods" || x.category === "Arcanes" || !canSuggest(x)) continue;
    for (const tier of TIERS) {
      const s = suggest(x, tier, demoAll, demoIndex);
      const { slots, made } = elementsOf(x, s);
      if (slots.includes("toxin") && slots.includes("cold") && !made.includes("viral")) apart.push(`${x.name} ${tier}: ${made.join(", ")}`);
    }
  }
  assert.deepEqual(apart, []);
});

test("a pair whose other mod isn't held isn't named: Toxin and Heat without a Cold mod make Gas", () => {
  const x = bundle.catalog.find((c) => c.name === "Soma Prime" && c.category !== "Mods")!;
  const owned = new Map([...demoAll].filter(([p]) => elementOfMod(demoIndex.byPath.get(p)) !== "cold"));
  const s = suggest(x, "high", owned, demoIndex);
  const { slots, made } = elementsOf(x, s);
  assert.deepEqual(made, ["gas"]);
  slots.forEach((e, i) => {
    if (e) assert.doesNotMatch(s.reasons.mods[i]!, /Viral/);
  });
  assert.match(s.note, /Its elements, in slot order: Gas\./);
});

test("the weapon's own element counts, after the mods'", () => {
  const x = { ...bundle.catalog.find((c) => c.name === "Soma Prime" && c.category !== "Mods")!, damage: { slash: 10, cold: 5 } };
  const owned = new Map([...demoAll].filter(([p]) => !["cold", "heat", "electricity"].includes(elementOfMod(demoIndex.byPath.get(p)) ?? "")));
  const s = suggest(x, "high", owned, demoIndex);
  const { slots, made } = elementsOf(x, s);
  assert.deepEqual(made, ["viral"]);
  assert.match(s.reasons.mods[slots.indexOf("toxin")]!, /^Toxin: with the weapon's own Cold it makes Viral/);
});

// ---------------------------------------------------------------- the aura, stance and exilus slots

test("any aura held fills the aura slot when the frame's own picks aren't held, with the capacity it adds", () => {
  const rhino = item("Rhino Prime");
  // Mecha Empowered is in none of the aura lists: still an aura, still capacity.
  const s = suggest(rhino, "medium", without("Corrosive Projection", "Growing Power", "Energy Siphon", "Steel Charge", "Brief Respite", "Dreamer's Bond"), index);
  assert.equal(s.names.aura, "Mecha Empowered");
  assert.match(s.reasons.aura ?? "", /^Mecha Empowered: an aura you hold, for the capacity it adds \(\d+ in this slot\); Corrosive Projection would suit the frame better\.$/);
  assert.ok(s.upgrades.some((u) => u.name === "Corrosive Projection" && u.replaces === "Mecha Empowered"));
  assert.deepEqual(s.uncounted, []);
  // Dreamer's Bond held counts like any aura: here it adds the most in Rhino's Madurai slot (14, as it matches every polarity).
  const db = suggest(rhino, "medium", without("Corrosive Projection", "Growing Power", "Energy Siphon", "Steel Charge", "Brief Respite"), index);
  assert.equal(db.names.aura, "Dreamer's Bond");
  assert.deepEqual(db.uncounted, []);
  // None held: the frame's aura is shown in its slot, marked as not owned and not counted, and not also an upgrade.
  const noAura = without(...index.auras.map((a) => a.name));
  const none = suggest(rhino, "medium", noAura, index);
  assert.equal(none.names.aura, "Corrosive Projection");
  assert.deepEqual(none.uncounted, ["aura"]);
  assert.ok(!none.upgrades.some((u) => u.name === "Corrosive Projection"));
  checkWhole(none, noAura, index);
});

test("a stance on the weapon's own stance polarity comes first: it adds twice the capacity", () => {
  // Gram Prime's Heavy Blade stances: Cleaving Whirlwind and Tempo Royale are Vazarin, the other two Madurai.
  const gram = { ...item("Gram Prime"), stancePolarity: "vazarin" };
  const s = suggest(gram, "medium", all, index);
  assert.equal(index.byPath.get(s.stance!.path)?.polarity, "vazarin");
  assert.match(s.reasons.stance ?? "", /It matches the stance slot's Vazarin polarity, so it adds twice the capacity\.$/);
  assert.equal(s.polarities?.stance, "vazarin", "no Forma needed on the stance slot");
  const madurai = suggest({ ...gram, stancePolarity: "madurai" }, "medium", all, index);
  assert.equal(index.byPath.get(madurai.stance!.path)?.polarity, "madurai");
});

test("melee classes from the weapon's folder or name: the ones the old list missed", () => {
  const melee = (name: string, path: string) => ({ ...item("Gram Prime"), name, uniqueName: path });
  assert.equal(meleeClassOf(melee("Ohma", "/Lotus/Weapons/Corpus/Melee/CrpTonfa/CrpTonfa")), "Tonfas");
  assert.equal(meleeClassOf(melee("Pathocyst", "/Lotus/Weapons/Infested/Melee/InfBoomerang/InfBoomerangWeapon")), "Glaives");
  assert.equal(meleeClassOf(melee("War Prime", "/Lotus/Weapons/Tenno/Melee/Swords/PrimeWar/PrimeWarWeapon")), "Heavy Blade");
  assert.equal(meleeClassOf(melee("Dual Keres Prime", "/Lotus/Weapons/Tenno/Melee/Swords/PrimeDualKeres/PrimeDualKeresWeapon")), "Dual Swords");
  assert.equal(meleeClassOf(melee("Coda Mire", "/Lotus/Weapons/Infested/InfestedLich/Melee/CodaMire")), "Swords");
});

test("exilus: a mod the build wants that fits the exilus slot goes there, freeing a mod slot (when the catalog says what fits)", () => {
  // The catalog's isUtility, as myorbiter-data now keeps it: Sure Footed and the Drift mods fit the exilus slot.
  const utility = new Set(["Primed Sure Footed", "Sure Footed", "Power Drift", "Cunning Drift", "Coaction Drift"]);
  const idx = modIndex(catalog.map((c) => (c.category === "Mods" && utility.has(c.name) ? { ...c, isUtility: true } : c)));
  assert.equal(idx.utilityKnown, true);
  const ex = item("Excalibur");
  const s = suggest(ex, "high", all, idx);
  assert.equal(s.names.exilus, "Primed Sure Footed");
  assert.ok(!modNames(s).includes("Primed Sure Footed"), "not in a mod slot as well");
  // Without the frame's own picks held, another utility mod held fills it.
  const other = suggest(item("Saryn Prime"), "medium", without("Cunning Drift", "Power Drift", "Coaction Drift", "Primed Sure Footed"), idx);
  assert.equal(other.names.exilus, "Sure Footed");
  assert.equal(other.reasons.exilus, "Sure Footed: a utility mod you hold, for the exilus slot.");
  // A mod the catalog doesn't mark as fitting never goes there.
  const strict = modIndex(catalog.map((c) => (c.category === "Mods" && c.name === "Sure Footed" ? { ...c, isUtility: true } : c)));
  assert.equal(suggest(item("Rhino Prime"), "high", all, strict).names.exilus, "Sure Footed");
});
