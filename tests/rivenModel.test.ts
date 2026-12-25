// The riven price model: the app's featurize and walk of the trees give train.py's numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { byDeal, cheap60, dealOf, estimate, estimateListed, estimateRiven, featurize, walk, type ListedRiven, type ModelInput, type RivenModel } from "../src/lib/core/rivenModel";
import { auctionItemFor, displayValue, statValue, type Riven, type RivenAuction, type RivenMeta, type RivenStatDef } from "../src/lib/core/rivens";

const model = JSON.parse(readFileSync(new URL("../src/lib/data/riven-model.json", import.meta.url), "utf8")) as RivenModel & { checks: { input: ModelInput; x: number[]; mid: number }[] };

test("featurize and the trees agree with train.py on its own sample listings", () => {
  assert.ok(model.checks.length >= 3);
  for (const c of model.checks) {
    const x = featurize(model, c.input);
    assert.equal(x.length, c.x.length);
    x.forEach((v, i) => assert.ok(Math.abs(v - c.x[i]) < 1e-6, `${model.features[i]}: ${v} vs ${c.x[i]}`));
    // Leaf values are kept to six places: 250 trees of rounding stay well under 0.1%.
    assert.ok(Math.abs(walk(model.mid, x) - c.mid) < 1e-3, `${walk(model.mid, x)} vs ${c.mid}`);
  }
});

test("an estimate: a middle guess inside its range, and what each stat does to it", () => {
  const base: ModelInput = { rivenType: "rifle", attributes: [{ url_name: "critical_chance", value: 180, positive: true }, { url_name: "multishot", value: 110, positive: true }, { url_name: "zoom", value: -40, positive: false }], rerolls: 5, mr: 12, rank: 8, polarity: "madurai", weeklyMedian: 400, weeklyPop: 20, cheap60: 60 };
  const e = estimate(model, base);
  assert.ok(e.lo <= e.mid && e.mid <= e.hi);
  assert.equal(e.factors.length, 3);
  // A worse weapon market (cheaper listings, lower trades) guesses lower.
  assert.ok(estimate(model, { ...base, cheap60: 10, weeklyMedian: 40 }).mid < e.mid);
});

test("the cheapest 60's middle price", () => {
  assert.equal(cheap60([10, 20, null, 30, 40, 50]), 30);
  assert.equal(cheap60([10, 20, 30]), null, "too few to say");
  assert.equal(cheap60([...Array(100).keys()].map((i) => i + 1)), 30.5, "only the 60 cheapest count");
});

test("a listing against its estimate, and a listed riven estimated like your own", () => {
  const e = { mid: 400, lo: 250, hi: 700, factors: [] };
  assert.deepEqual(dealOf(200, e, 8), { ratio: 0.5, atMax: true, under: true });
  assert.deepEqual(dealOf(300, e, 8), { ratio: 0.75, atMax: true, under: false });
  assert.equal(dealOf(null, e, 8), null);
  assert.equal(dealOf(300, null, 8), null);
  const meta = { weapons: [{ slug: "vinquibus_(melee)", gameRef: "x", name: "Vinquibus (Melee)", group: "melee", rivenType: "melee" }], attributes: [] };
  const any = Array.from({ length: 20 }, (_, i) => ({ price: 20 + i })) as never;
  const listed = { weapon: "vinquibus_(melee)", attributes: [{ url_name: "critical_chance", value: 150, positive: true }], rerolls: 3, mr: 12, rank: 8, polarity: "madurai" };
  assert.equal(estimateListed(model, meta as never, null, listed, any), null, "no estimate before last week's trades are read");
  const withTrade = estimateListed(model, meta as never, [{ kind: "Melee", weapon: "Vinquibus", rerolled: true, median: 300, avg: 320, min: 50, max: 900, pop: 30 }], listed, any)!;
  const without = estimateListed(model, meta as never, [], listed, any)!;
  assert.ok(withTrade && without);
  assert.notDeepEqual([withTrade.lo, withTrade.mid, withTrade.hi], [without.lo, without.mid, without.hi], "the weekly trades for Vinquibus (Melee) are found under DE's name");
});

// ---------------------------------------------------------------- one roll, one figure, at any rank

const RIFLE: RivenStatDef[] = [
  { tag: "WeaponCritChanceMod", value: 0.016666001 },
  { tag: "WeaponFireIterationsMod", value: 0.0099999998 },
  { tag: "WeaponFactionDamageGrineer", value: 0.0049999999 },
  { tag: "WeaponAmmoEfficiency", value: -0.0049999999 },
  { tag: "WeaponZoomFovMod", value: 0.0066660002 },
];
const rifleMeta: RivenMeta = {
  weapons: [{ slug: "braton", gameRef: "/Lotus/Weapons/Tenno/Rifle/Braton", name: "Braton", group: "primary", rivenType: "rifle" }],
  attributes: [
    { slug: "critical_chance", gameRef: "WeaponCritChanceMod", name: "Critical Chance", unit: "percent" },
    { slug: "multishot", gameRef: "WeaponFireIterationsMod", name: "Multishot", unit: "percent" },
    { slug: "damage_vs_grineer", gameRef: "WeaponFactionDamageGrineer", name: "Damage to Grineer", unit: "multiply" },
    { slug: "ammo_efficiency", gameRef: "WeaponAmmoEfficiency", name: "Ammo Efficiency", unit: "percent" },
    { slug: "zoom", gameRef: "WeaponZoomFovMod", name: "Zoom", unit: "percent" },
  ],
};
type Roll = [tag: string, roll: number, buff: boolean];
const ROLLS: Record<string, Roll[]> = {
  "crit, multishot, faction, a curse": [["WeaponCritChanceMod", 0.9, true], ["WeaponFireIterationsMod", 0.8, true], ["WeaponFactionDamageGrineer", 0.7, true], ["WeaponZoomFovMod", 0.4, false]],
  "a stat shown the other way round": [["WeaponCritChanceMod", 0.35, true], ["WeaponAmmoEfficiency", 0.6, true]],
};
/** A Braton riven with these rolls at a rank, its values as the game makes them at that rank. */
function braton(rolls: Roll[], rank: number): Riven {
  const nb = rolls.filter((x) => x[2]).length;
  const stats = rolls.map(([tag, roll, buff]) => {
    const value = statValue(RIFLE.find((d) => d.tag === tag)!, roll, buff, nb, rolls.length - nb, rank);
    return { tag, label: tag, display: displayValue(tag, value), value, buff, quality: buff ? roll : 1 - roll, grade: "B", spliced: false };
  });
  return { id: "r", type: "LotusRifleRandomModRare", kind: "Rifle", weapon: "Braton", weaponUnique: "/Lotus/Weapons/Tenno/Rifle/Braton", image: null, name: "Test-name", rank, rerolls: 4, mastery: 12, polarity: "madurai", stats, quality: 0.5, grade: "B", spliced: false, companion: false };
}
const anyListed = Array.from({ length: 30 }, (_, i) => ({ price: 40 + i })) as unknown as RivenAuction[];
const weekly = [{ kind: "Rifle", weapon: "Braton", rerolled: true, median: 200, avg: 220, min: 20, max: 900, pop: 30 }];
const own = (r: Riven) => estimateRiven(model, rifleMeta, weekly, r, anyListed)!;
const asListed = (r: Riven): ListedRiven => {
  const made = auctionItemFor(rifleMeta, r);
  assert.ok("item" in made);
  return { weapon: "braton", attributes: made.item.attributes, rerolls: r.rerolls, mr: r.mastery, rank: r.rank, polarity: "madurai" };
};
const listing = (r: ListedRiven) => estimateListed(model, rifleMeta, weekly, r, anyListed)!;

test("one roll gives one estimate at every rank: the figure, its range and what each stat does", () => {
  for (const [what, rolls] of Object.entries(ROLLS)) {
    const max = own(braton(rolls, 8));
    for (let rank = 0; rank < 8; rank++) assert.deepEqual(own(braton(rolls, rank)), max, `${what}, rank ${rank}`);
  }
});

test("a riven at rank 8 is estimated from its own numbers, as before", () => {
  const r = braton(ROLLS["crit, multishot, faction, a curse"], 8);
  const l = asListed(r);
  assert.deepEqual(own(r), estimate(model, { rivenType: "rifle", attributes: l.attributes, rerolls: 4, mr: 12, rank: 8, polarity: "madurai", weeklyMedian: 200, weeklyPop: 30, cheap60: cheap60(anyListed.map((a) => a.price))! }));
});

test("the estimate leaves the riven alone: its stats and rank, shown and sent in an auction, stay its own", () => {
  const r = braton(ROLLS["crit, multishot, faction, a curse"], 0);
  const before = structuredClone(r);
  own(r);
  assert.deepEqual(r, before);
  const made = auctionItemFor(rifleMeta, r);
  assert.ok("item" in made);
  assert.equal(made.item.mod_rank, 0);
  // Three buffs and a curse at rank 0: 1.6666% x 18 x 1.25 x 0.5 x (0.9 + 0.2 x 0.9) = 20.2%.
  assert.deepEqual(made.item.attributes.map((a) => a.value), [20.2, 11.9, 1.06, -5.9]);
});

test("a listing's numbers are read at max rank too, as near as its rounded numbers allow", () => {
  const rolls = ROLLS["a stat shown the other way round"];
  const max = listing(asListed(braton(rolls, 8)));
  for (let rank = 0; rank < 8; rank++) {
    const e = listing(asListed(braton(rolls, rank)));
    assert.ok(Math.abs(e.mid / max.mid - 1) < 0.1, `rank ${rank}: ${e.mid} against ${max.mid}`);
  }
  // A multiplier grows from x1, not from 0: x1.06 at rank 0 is x1.54 at rank 8.
  const faction = (rank: number, value: number): ListedRiven => ({ weapon: "braton", attributes: [{ url_name: "damage_vs_grineer", value, positive: true }], rerolls: 4, mr: 12, rank, polarity: "madurai" });
  assert.deepEqual(listing(faction(0, 1.06)), listing(faction(8, 1.54)));
});

test("a listing marked unranked whose seller typed max-rank numbers isn't priced as a roll no riven has", () => {
  const max = asListed(braton(ROLLS["crit, multishot, faction, a curse"], 8));
  for (const rank of [0, 1, 2, 3, 4, 5]) assert.deepEqual(listing({ ...max, rank }), listing(max), `marked rank ${rank}`);
});

test("a listing with a rank that isn't one is read as typed, and never as nothing", () => {
  const max = asListed(braton(ROLLS["crit, multishot, faction, a curse"], 8));
  for (const rank of [9, 80, -1, NaN]) assert.deepEqual(listing({ ...max, rank }), listing(max), `rank ${rank}`);
});

test("a listing below max rank, or without its rank, is never marked under, however low its price", () => {
  const e = { mid: 400, lo: 250, hi: 700, factors: [] };
  for (const rank of [0, 3, 7, null]) assert.deepEqual(dealOf(20, e, rank), { ratio: 0.05, atMax: false, under: false });
  assert.equal(dealOf(249, e, 8)!.under, true);
  assert.equal(dealOf(250, e, 8)!.under, false);
});

test("Best deal: listings at max rank first, then the ones below it, then those with no estimate", () => {
  const e = { mid: 400, lo: 250, hi: 700, factors: [] };
  const deals = new Map([
    ["unranked, 20p", dealOf(20, e, 0)],
    ["no estimate, first", null],
    ["max, 600p", dealOf(600, e, 8)],
    ["no rank, 10p", dealOf(10, e, null)],
    ["max, 200p", dealOf(200, e, 8)],
    ["no estimate, second", null],
  ]);
  const names = [...deals.keys()];
  assert.deepEqual(byDeal(names, (n) => deals.get(n)), ["max, 200p", "max, 600p", "no rank, 10p", "unranked, 20p", "no estimate, first", "no estimate, second"]);
  assert.equal(names[0], "unranked, 20p", "the list given is left as it was");
});

test("the model itself puts a riven below max rank under the same one at max rank: why neither is called a bargain", () => {
  const input: ModelInput = { rivenType: "rifle", attributes: [{ url_name: "critical_chance", value: 150, positive: true }, { url_name: "multishot", value: 100, positive: true }], rerolls: 0, mr: 12, rank: 8, polarity: "madurai", weeklyMedian: 60, weeklyPop: 20, cheap60: 40 };
  assert.ok(estimate(model, { ...input, rank: 0 }).mid < estimate(model, input).mid);
});

test("a listing without its rank is estimated as before", () => {
  const l = asListed(braton(ROLLS["crit, multishot, faction, a curse"], 0));
  assert.deepEqual(listing({ ...l, rank: null }), listing({ ...l, rank: 0 }));
});
