// Builds: mod capacity (capacityOf) and the progression tier a build needs (tierOf), rule by rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bonusIn,
  drainIn,
  matches,
  rankWith,
  slotLayout,
  capacityOf,
  tierOf,
} from "../src/lib/core/builds";
import { CAT, item, P, build } from "./support/buildsCatalog";

// ---------------------------------------------------------------- capacity rules

test("drain: half on its polarity, 25% more on another (both rounded up), as listed on none", () => {
  assert.equal(drainIn(9, "madurai", "madurai"), 5);
  assert.equal(drainIn(14, "madurai", "madurai"), 7);
  assert.equal(drainIn(9, "madurai", "naramon"), 12);
  assert.equal(drainIn(12, "madurai", "vazarin"), 15);
  assert.equal(drainIn(9, "madurai", null), 9);
  assert.equal(drainIn(9, null, "madurai"), 9);
});

test("aura and stance: twice on their polarity, 20% less on another (rounded down), as listed on none", () => {
  assert.equal(bonusIn(9, "madurai", "madurai"), 18);
  assert.equal(bonusIn(7, "naramon", "madurai"), 5);
  assert.equal(bonusIn(7, "naramon", null), 7);
});

test("Omni matches every polarity but Umbra; Umbra slots match only Umbra mods", () => {
  assert.equal(matches("madurai", "universal"), true);
  assert.equal(matches("umbra", "universal"), false);
  assert.equal(matches("umbra", "umbra"), true);
  assert.equal(matches("madurai", "umbra"), false);
  assert.equal(drainIn(16, "umbra", "universal"), 20);
});

test("rank: 30; Kuva, Tenet, Coda and Paracesis two more a Forma to 40; Necramechs 30 and two more a Forma", () => {
  assert.equal(rankWith(item(P.braton), "primary", 5), 30);
  assert.equal(rankWith(item(P.bramma), "primary", 0), 30);
  assert.equal(rankWith(item(P.bramma), "primary", 3), 36);
  assert.equal(rankWith(item(P.bramma), "primary", 9), 40);
  assert.equal(rankWith({ name: "Paracesis" }, "melee", 5), 40);
  assert.equal(rankWith({ name: "Tenet Arca Plasmor" }, "primary", 1), 32);
  assert.equal(rankWith(item(P.voidrig), "necramech", 0), 30);
  assert.equal(rankWith(item(P.voidrig), "necramech", 3), 36);
  assert.equal(rankWith(item(P.voidrig), "necramech", 5), 40);
  assert.equal(rankWith(item(P.voidrig), "necramech", 9), 40);
  assert.equal(slotLayout("necramech").mods, 12);
  assert.equal(slotLayout("warframe").aura, true);
  assert.equal(slotLayout("melee").stance, true);
});

// ---------------------------------------------------------------- capacity (capacityOf: what capacity alone needs)

test("capacity low: fits in 30 without a Catalyst", () => {
  const t = capacityOf(build(P.braton, [{ path: P.serration, rank: 3 }, P.pointStrike]), item(P.braton), CAT);
  assert.equal(t.tier, "low");
  assert.equal(t.drain, 16);
  assert.equal(t.capacity, 30);
  assert.equal(t.catalyst, false);
  assert.match(t.reasons[0], /^Fits in 30: drain 16 of 30/);
});

test("capacity medium: needs the Catalyst, no Forma", () => {
  const t = capacityOf(build(P.braton, [P.serration, P.splitChamber, P.vitalSense, P.pointStrike]), item(P.braton), CAT);
  assert.equal(t.tier, "medium");
  assert.equal(t.drain, 42);
  assert.equal(t.capacity, 60);
  assert.equal(t.forma, 0);
  assert.match(t.reasons[0], /Needs an Orokin Catalyst/);
});

test("capacity high: the fewest Forma, greedily where they free the most, named by polarity and slot", () => {
  const t = capacityOf(build(P.braton, [P.serration, P.splitChamber, P.vitalSense, P.pointStrike, P.hellfire, P.infectedClip, P.stormbringer, P.vigilante]), item(P.braton), CAT);
  // 14 + 10 + 9 + 9 + 11 + 11 + 11 + 9 = 84 against 60: Serration frees 7, the 11s and Split Chamber 5 each.
  assert.equal(t.tier, "high");
  assert.equal(t.fits, true);
  assert.equal(t.forma, 5);
  assert.equal(t.drain, 57);
  assert.deepEqual(t.formaPlan.map((f) => [f.slot, f.polarity]), [[1, "madurai"], [5, "naramon"], [6, "naramon"], [7, "naramon"], [2, "madurai"]]);
  assert.equal(t.reasons[0], "Needs an Orokin Catalyst and 5 Forma.");
  assert.equal(t.reasons[1], "Forma: Madurai (V) for Serration (slot 1), Split Chamber (slot 2); Naramon (—) for Hellfire (slot 5), Infected Clip (slot 6), Stormbringer (slot 7).");
  assert.ok(t.slots.find((s) => s.slot === 1 && s.drain === 7 && s.polarity === "madurai"));
});

test("innate polarities are used first: matching mods go on them", () => {
  // Hek: one Madurai slot. Hell's Chamber (11) on it drains 6.
  const t = capacityOf(build(P.hek, [P.hellsChamber, P.pointBlank]), item(P.hek), CAT);
  assert.equal(t.drain, 6 + 9);
  // A mismatched mod goes in a blank slot before a polarized one.
  const v = capacityOf(build(P.rhino, [P.primedContinuity]), item(P.rhino), CAT);
  assert.equal(v.slots[0].polarity, null);
  assert.equal(v.drain, 14);
});

test("the aura adds capacity, twice on its polarity, and the reason says so", () => {
  // Rhino Prime: V aura slot; Vitality on a D slot (6), Streamline on the — slot (5), Primed Continuity (14) and Intensify (9) blank.
  const mods = [P.vitality, P.streamline, P.primedContinuity, P.intensify];
  const t = capacityOf(build(P.rhino, mods, { aura: { path: P.steelCharge } }), item(P.rhino), CAT);
  assert.equal(t.tier, "low");
  assert.equal(t.drain, 34);
  assert.equal(t.capacity, 48);
  assert.equal(t.reasons[0], "Fits in 30 with the Steel Charge aura on its Madurai slot: drain 34 of 48.");
  assert.deepEqual(t.slots[0], { slot: "aura", path: P.steelCharge, name: "Steel Charge", polarity: "madurai", drain: -18 });
  // Corrosive Projection (7) on the V slot gives 5; a Forma on the aura slot is worth 9.
  const cp = capacityOf(build(P.rhino, [...mods, P.umbralVitality, P.umbralFiber], { aura: { path: P.corrosiveProjection } }), item(P.rhino), CAT);
  assert.equal(cp.tier, "high");
  assert.equal(cp.formaPlan[0].slot, "aura");
  assert.equal(cp.formaPlan[0].polarity, "naramon");
});

test("aura on another polarity: a fifth less, and the build still counts it", () => {
  // Corrosive Projection (2 + 5 = 7) on Rhino Prime's Madurai aura slot gives 5, not 7 and not 14.
  const t = capacityOf(build(P.rhino, [P.vitality], { aura: { path: P.corrosiveProjection } }), item(P.rhino), CAT);
  assert.equal(t.capacity, 35);
  assert.deepEqual(t.slots.find((s) => s.slot === "aura"), { slot: "aura", path: P.corrosiveProjection, name: "Corrosive Projection", polarity: "madurai", drain: -5 });
  assert.equal(t.reasons[0], "Fits in 30 with the Corrosive Projection aura: drain 6 of 35.");
});

test("the stance adds capacity on the weapon's own stance polarity: twice when it matches, a fifth less when not, as listed on none", () => {
  // Crimson Dervish (Madurai, 2 + 3 = 5). Nikana Prime's stance slot is Madurai.
  const nikana = item(P.nikana);
  const matched = capacityOf(build(P.nikana, [P.pressurePoint], { stance: { path: P.crimsonDervish } }), nikana, CAT);
  assert.equal(matched.capacity, 40);
  assert.deepEqual(matched.slots.find((s) => s.slot === "stance"), { slot: "stance", path: P.crimsonDervish, name: "Crimson Dervish", polarity: "madurai", drain: -10 });
  assert.equal(matched.reasons[0], "Fits in 30 with the Crimson Dervish stance on its Madurai slot: drain 5 of 40.");
  assert.ok(!matched.reasons.some((r) => r.includes("isn't in MyOrbiter's data")));
  const other = capacityOf(build(P.nikana, [P.pressurePoint], { stance: { path: P.crimsonDervish } }), { ...nikana, stancePolarity: "vazarin" }, CAT);
  assert.equal(other.capacity, 34);
  const none = capacityOf(build(P.nikana, [P.pressurePoint], { stance: { path: P.crimsonDervish } }), { ...nikana, stancePolarity: undefined }, CAT);
  assert.equal(none.capacity, 35);
  assert.ok(none.reasons.includes("The stance slot's own polarity isn't in MyOrbiter's data: counted as none."));
});

test("a build that fits only because of its aura or stance is not over capacity", () => {
  // Rhino Prime without a Reactor: 34 + 7 = 41 of drain, over 30 but under 30 + 18 with Steel Charge on its Madurai slot.
  const rhino = capacityOf(build(P.rhino, [P.vitality, P.streamline, P.primedContinuity, P.intensify, P.continuity], { aura: { path: P.steelCharge } }), item(P.rhino), CAT);
  assert.equal(rhino.drain, 34 + 7);
  assert.equal(rhino.tier, "low", "fits in 30 + 18 without a Reactor");
  assert.equal(rhino.fits, true);
  // Nikana Prime (a Madurai and a Vazarin slot): eight Pressure Points drain 34, over 30 but under 30 + 10.
  const melee = capacityOf(build(P.nikana, [P.pressurePoint, { path: P.pressurePoint, rank: 0 }, { path: P.pressurePoint, rank: 0 }, { path: P.pressurePoint, rank: 0 }, { path: P.pressurePoint, rank: 0 }, { path: P.pressurePoint, rank: 0 }, { path: P.pressurePoint, rank: 0 }, { path: P.pressurePoint, rank: 0 }], { stance: { path: P.crimsonDervish } }), item(P.nikana), CAT);
  assert.equal(melee.drain, 5 + 6 * 4 + 5, "the max-rank one on the Madurai slot 5, six rank-0 ones on blank slots 4 each, the last on the Vazarin slot 5");
  assert.equal(melee.tier, "low");
  assert.equal(melee.capacity, 40);
});

test("Umbral mods take Umbra Forma on warframes, counted apart", () => {
  const t = capacityOf(build(P.rhino, [P.umbralVitality, P.umbralFiber, P.umbralIntensify, P.primedContinuity]), item(P.rhino), CAT);
  // 16 × 3 + 14 = 62 against 60: one Umbra Forma frees 8.
  assert.equal(t.forma, 1);
  assert.equal(t.umbraForma, 1);
  assert.equal(t.formaPlan[0].polarity, "umbra");
  assert.ok(t.reasons.includes("One of them is an Umbra Forma."));
});

test("an exilus mod needs an adapter, which makes it high even when it fits in 30", () => {
  const t = capacityOf(build(P.braton, [P.serration], { exilus: { path: P.vigilante } }), item(P.braton), CAT);
  assert.equal(t.tier, "high");
  assert.equal(t.exilusAdapter, true);
  assert.equal(t.catalyst, false);
  assert.equal(t.drain, 14 + 5, "Vigilante on the Braton's Naramon exilus slot drains 5");
  assert.equal(t.reasons[0], "Needs an Exilus Adapter.");
});

test("an arcane on a primary needs an Arcane Adapter; on a warframe it doesn't", () => {
  const t = capacityOf(build(P.braton, [P.serration], { arcanes: [{ path: P.merciless }] }), item(P.braton), CAT);
  assert.equal(t.arcaneAdapter, true);
  assert.equal(t.tier, "high");
  assert.match(t.reasons[0], /Arcane Adapter \(Primary\)/);
  const f = capacityOf(build(P.rhino, [P.vitality], { arcanes: [{ path: P.energize }] }), item(P.rhino), CAT);
  assert.equal(f.arcaneAdapter, false);
  assert.equal(f.tier, "low");
});

test("Kuva weapons: Forma also add capacity, two ranks each, to five", () => {
  // Kuva Bramma: one Madurai slot. Eight 14-drain Madurai mods: 14 × 7 + 7 = 105.
  const mods = Array.from({ length: 8 }, (_, i) => ({ path: i % 2 ? P.serration : P.splitChamber, rank: i % 2 ? 10 : 5 }));
  const t = capacityOf(build(P.bramma, mods), item(P.bramma), CAT);
  assert.equal(t.tier, "high");
  assert.ok(t.rank > 30, `rank counted ${t.rank}`);
  assert.ok(t.fits);
  assert.ok(t.reasons.some((r) => /Rank 40 needs five Forma/.test(r)));
});

test("Necramechs count all twelve slots, from rank 30 and two more a Forma", () => {
  const mods = Array.from({ length: 12 }, () => P.necramechVitality);
  const t = capacityOf(build(P.voidrig, mods), item(P.voidrig), CAT);
  // 14 each: one on the Vazarin slot (7), eleven blank (154): 161 > 80. Forma raise the rank.
  assert.ok(t.rank >= 30 && t.rank <= 40, `rank counted ${t.rank}`);
  assert.ok(t.reasons.some((r) => /Rank 40 needs five Forma/.test(r)));
  assert.equal(t.slots.length, 12);
  assert.equal(t.tier, "high");
  const few = capacityOf(build(P.voidrig, [P.necramechVitality, P.necramechVitality]), item(P.voidrig), CAT);
  assert.equal(few.tier, "low");
  assert.equal(few.rank, 30, "a Necramech without Forma is rank 30");
});

test("a build that can't fit says by how much; unknown mods are left out and said", () => {
  const big = Array.from({ length: 8 }, () => P.umbralVitality);
  const t = capacityOf(build(P.braton, [...big.slice(0, 7), "/Lotus/Upgrades/Mods/Nope"]), item(P.braton), CAT);
  assert.equal(t.unknown.length, 1);
  assert.ok(t.reasons.some((r) => /1 mod MyOrbiter doesn't know/.test(r)));
  // Umbral mods on a rifle: no Umbra Forma, so nothing frees enough.
  assert.equal(t.fits, false);
  assert.match(t.reasons[0], /^Doesn't fit even with an Orokin Catalyst: drain \d+ of 60, \d+ over\.$/);
});
