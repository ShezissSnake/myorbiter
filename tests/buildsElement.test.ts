// Builds: the bonus element of a Kuva, Tenet or Coda weapon (element.ts), worked out from a build's mods.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bonusElement, combineElements, damageName, elementOfMod, otherElementOfMod, takesBonusElement, type Build } from "../src/lib/core/builds";
import type { CatalogItem } from "../src/lib/core/types";

const mod = (path: string, name: string, stats: string[]): CatalogItem => ({ uniqueName: path, name, category: "Mods", type: "Primary Mod", polarity: "naramon", baseDrain: 6, maxRank: 5, maxStats: stats });
const M = {
  hellfire: mod("/m/Hellfire", "Hellfire", ["+90% <DT_FIRE_COLOR>Heat"]),
  infected: mod("/m/InfectedClip", "Infected Clip", ["+90% <DT_POISON_COLOR>Toxin"]),
  cryo: mod("/m/CryoRounds", "Cryo Rounds", ["+90% <DT_FREEZE_COLOR>Cold"]),
  malignant: mod("/m/MalignantForce", "Malignant Force", ["+60% <DT_POISON_COLOR>Toxin", "+60% Status Chance"]),
  storm: mod("/m/Stormbringer", "Stormbringer", ["+90% <DT_ELECTRICITY_COLOR>Electricity"]),
  serration: mod("/m/Serration", "Serration", ["+165% Damage"]),
};
const kuva: CatalogItem = { uniqueName: "/w/KuvaKarak", name: "Kuva Karak", category: "Primary", type: "Rifle", masterable: true, damage: { impact: 10, puncture: 10, slash: 10 } };
const nukor: CatalogItem = { uniqueName: "/w/KuvaNukor", name: "Kuva Nukor", category: "Secondary", type: "Pistol", masterable: true, damage: { radiation: 21 } };
const agendus: CatalogItem = { uniqueName: "/w/TenetAgendus", name: "Tenet Agendus", category: "Melee", type: "Melee", masterable: true, damage: { impact: 120, electricity: 140 } };
const CAT = new Map([...Object.values(M), kuva, nukor, agendus].map((c) => [c.uniqueName, c]));
const b = (kind: Build["kind"], mods: CatalogItem[]): Pick<Build, "kind" | "mods"> => ({ kind, mods: [...mods.map((m) => ({ path: m.uniqueName })), null, null] });

test("a mod's element comes from its max-rank stats", () => {
  assert.equal(elementOfMod(M.hellfire), "heat");
  assert.equal(elementOfMod(M.malignant), "toxin");
  assert.equal(elementOfMod(M.serration), null);
});

test("elements combine in slot order, the first base element still alone taking the next; a repeat adds to what's there", () => {
  assert.deepEqual(combineElements(["toxin", "cold", "heat"]), ["viral", "heat"]);
  assert.deepEqual(combineElements(["toxin", "heat", "cold"]), ["gas", "cold"]);
  assert.deepEqual(combineElements(["toxin", "cold", "toxin"]), ["viral"]);
  assert.deepEqual(combineElements(["heat"], ["radiation"]), ["heat", "radiation"]);
});

test("only Kuva, Tenet and Coda weapons take a bonus element", () => {
  assert.equal(takesBonusElement({ name: "Kuva Karak" }, "primary"), true);
  assert.equal(takesBonusElement({ name: "Tenet Agendus" }, "melee"), true);
  assert.equal(takesBonusElement({ name: "Coda Tysis" }, "secondary"), true);
  assert.equal(takesBonusElement({ name: "Paracesis" }, "melee"), false);
  assert.equal(takesBonusElement({ name: "Karak" }, "primary"), false);
  assert.equal(bonusElement(b("primary", [M.hellfire]), { ...kuva, name: "Karak" }, CAT), null);
});

test("Viral and Heat: the bonus is the Heat that stands on its own, which frees its mod", () => {
  const r = bonusElement(b("primary", [M.serration, M.infected, M.cryo, M.hellfire]), kuva, CAT)!;
  assert.equal(r.element, "heat");
  assert.deepEqual(r.frees, { path: M.hellfire.uniqueName, name: "Hellfire" });
  assert.deepEqual(r.result, ["viral", "heat"]);
  assert.equal(r.why, "The build keeps Heat on its own beside Viral, so the bonus does Hellfire's job and frees its slot.");
});

test("a pair alone: either half can be the bonus; the first in slot order is named", () => {
  const r = bonusElement(b("primary", [M.infected, M.cryo]), kuva, CAT)!;
  assert.equal(r.element, "toxin");
  assert.equal(r.why, "The build still makes Viral with it, so Infected Clip's slot is free for another mod.");
});

test("the weapon's own elements count: Tenet Agendus's Electricity makes Corrosive with a Toxin mod", () => {
  const alone = bonusElement(b("melee", [M.infected]), agendus, CAT)!;
  assert.deepEqual(alone.result, ["corrosive"]);
  assert.equal(alone.element, "toxin", "a Toxin bonus still makes Corrosive with the weapon's Electricity");
});

test("an innate base element and the bonus come last in Heat, Cold, Electricity, Toxin order, whichever is the bonus", () => {
  // Innate Cold, bonus Heat: Heat goes second to last, Cold last, so Electricity + Heat make Radiation and Cold stays.
  const chill: CatalogItem = { uniqueName: "/w/KuvaChill", name: "Kuva Chill", category: "Primary", type: "Rifle", masterable: true, damage: { cold: 50 } };
  const cat = new Map([...CAT, [chill.uniqueName, chill]]);
  const r = bonusElement(b("primary", [M.hellfire, M.storm]), chill, cat)!;
  assert.deepEqual(r.result, ["radiation", "cold"]);
  assert.equal(r.element, "heat");
  assert.equal(r.frees?.name, "Hellfire");
  // Innate Toxin, bonus Cold: Cold goes before the Toxin, so Electricity + Cold make Magnetic and the Toxin stays.
  const sick: CatalogItem = { uniqueName: "/w/KuvaSick", name: "Kuva Sick", category: "Primary", type: "Rifle", masterable: true, damage: { toxin: 50 } };
  const cat2 = new Map([...CAT, [sick.uniqueName, sick]]);
  const q = bonusElement(b("primary", [M.cryo, M.storm]), sick, cat2)!;
  assert.deepEqual(q.result, ["magnetic", "toxin"]);
  assert.equal(q.element, "cold");
  assert.equal(q.frees?.name, "Cryo Rounds");
});

test("an innate combined element stays apart: Kuva Nukor's Radiation", () => {
  const r = bonusElement(b("secondary", [M.cryo]), nukor, CAT)!;
  assert.deepEqual(r.result, ["cold", "radiation"]);
  assert.equal(r.element, "cold");
});

test("no elemental mods: no element, and it says why", () => {
  const r = bonusElement(b("primary", [M.serration]), kuva, CAT)!;
  assert.equal(r.element, null);
  assert.match(r.why, /No elemental mods/);
});

test("two pairs: the last element of the second can come last as the bonus", () => {
  // Heat then Toxin make Gas; Electricity then Cold make Magnetic. Without Stormbringer, Cold waits
  // alone and the Electricity bonus joins it: Magnetic again.
  const r = bonusElement(b("primary", [M.hellfire, M.infected, M.storm, M.cryo]), kuva, CAT)!;
  assert.deepEqual(r.result, ["gas", "magnetic"]);
  assert.equal(r.element, "electricity");
  assert.equal(r.frees?.name, "Stormbringer");
});

test("when no bonus can replace a mod without changing the result, none is named", () => {
  // A weapon with innate Heat, Cold + Toxin mods: Viral and Heat. A Cold bonus would go after the Heat (Heat
  // is earlier in the order), so Toxin would take the Heat instead; a Toxin bonus the same.
  const hot: CatalogItem = { uniqueName: "/w/TenetHot", name: "Tenet Hot", category: "Melee", type: "Melee", masterable: true, damage: { impact: 120, heat: 140 } };
  const cat = new Map([...CAT, [hot.uniqueName, hot]]);
  const r = bonusElement(b("melee", [M.cryo, M.infected]), hot, cat)!;
  assert.deepEqual(r.result, ["viral", "heat"]);
  assert.equal(r.element, null);
  assert.equal(r.why, "No bonus element can stand in for one of this build's elemental mods without changing its Viral and Heat.");
});

test("Tenet Agendus: the weapon's Electricity comes after a Heat or Cold bonus, so those can replace their mod", () => {
  // Heat + Toxin make Gas and the weapon's Electricity stays apart. A Heat bonus goes before the Electricity
  // (Heat is earlier in the order), so it still makes Gas with the Toxin mod and frees Hellfire.
  const r = bonusElement(b("melee", [M.hellfire, M.infected]), agendus, CAT)!;
  assert.deepEqual(r.result, ["gas", "electricity"]);
  assert.equal(r.element, "heat");
  assert.equal(r.frees?.name, "Hellfire");
  assert.equal(bonusElement(b("melee", [M.infected, M.cryo]), agendus, CAT)!.element, "cold");
});

// The game's update with Tau: its mods tag the colour DT_SENTIENT, and the line says "Tau Damage".
const sensate = mod("/m/SensateRounds", "Sensate Rounds", ["+90% <DT_SENTIENT_COLOR>Tau Damage"]);
const CAT2 = new Map([...CAT, [sensate.uniqueName, sensate]]);

test("Tau (Sensate) mods are no base element, and are named: Tau, never combined", () => {
  assert.equal(elementOfMod(sensate), null);
  assert.equal(otherElementOfMod(sensate), "Tau");
  assert.equal(otherElementOfMod(mod("/m/Future", "Future", ["+60% <DT_NEWTHING_COLOR>Newthing"])), "Newthing", "an element the game adds next is named as it writes it");
  assert.equal(otherElementOfMod(M.hellfire), null, "a base element is not an other one");
  assert.equal(otherElementOfMod(M.serration), null);
  assert.equal(otherElementOfMod(mod("/m/Rupture", "Rupture", ["+90% <DT_IMPACT_COLOR>Impact"])), null, "physical damage is not an element");
  assert.equal(otherElementOfMod(mod("/m/Umbral", "Umbral Fiber", ["+11% <DT_SENTIENT_COLOR>Tau Resistance"])), null, "a resistance is not damage");
  assert.equal(otherElementOfMod(undefined), null);
});

test("a Tau mod in a Kuva build is named beside the bonus, and leaves the others as they were", () => {
  const plain = bonusElement(b("primary", [M.infected, M.cryo]), kuva, CAT)!;
  const withTau = bonusElement(b("primary", [M.infected, M.cryo, sensate]), kuva, CAT2)!;
  assert.deepEqual(plain.others, []);
  assert.deepEqual(withTau.others, ["Tau"]);
  assert.equal(withTau.element, plain.element);
  assert.deepEqual(withTau.result, plain.result);
  assert.equal(withTau.why, `${plain.why} The build's Tau is not combined with the others here.`);
  const only = bonusElement(b("primary", [sensate]), kuva, CAT2)!;
  assert.equal(only.element, null);
  assert.match(only.why, /No elemental mods in this build.* The build's Tau is not combined/);
});

test("a weapon's own Tau, Bind, Marrow or Rend damage is named too, and an unknown key is shown by its words", () => {
  const taued: CatalogItem = { ...kuva, damage: { impact: 10, puncture: 10, slash: 10, tau: 12, bind: 3, marrow: 2, rend: 1, someNewType: 4, void: 5, viral: 0 } };
  const r = bonusElement(b("primary", [M.infected]), taued, CAT)!;
  assert.deepEqual(r.others, ["Tau", "Bind", "Marrow", "Rend", "Some New Type"]);
  assert.deepEqual([damageName("tau"), damageName("rend"), damageName("someNewType"), damageName("some_new-type")], ["Tau", "Rend", "Some New Type", "Some New Type"]);
});

test("an element MyOrbiter already knows adds no 'not combined' sentence: Radiation, Magnetic, Viral, Corrosive", () => {
  const known = [
    mod("/m/AcceleratedIsotope", "Accelerated Isotope", ["+60% <DT_RADIATION_COLOR>Radiation"]),
    mod("/m/MagneticMight", "Magnetic Might", ["+60% <DT_MAGNETIC_COLOR>Magnetic"]),
    mod("/m/DamzavVati", "Damzav-Vati", ["+240% <DT_VIRAL_COLOR>Viral"]),
    mod("/m/CausticSpan", "Caustic Span", ["+60% <DT_CORROSIVE_COLOR>Corrosive"]),
  ];
  const cat = new Map([...CAT, ...known.map((m): [string, CatalogItem] => [m.uniqueName, m])]);
  for (const m of known) {
    assert.equal(otherElementOfMod(m), null, m.name);
    const beside = bonusElement(b("primary", [M.hellfire, m]), kuva, cat)!;
    assert.deepEqual(beside.others, [], m.name);
    assert.doesNotMatch(beside.why, /not combined/, m.name);
    assert.doesNotMatch(bonusElement(b("primary", [m]), kuva, cat)!.why, /not combined/, m.name);
  }
});
