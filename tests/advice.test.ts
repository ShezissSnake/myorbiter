import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, expectedBest } from "../src/lib/core/advice";

test("best of one is the plain average", () => {
  const o = [{ chance: 0.5, value: 10 }, { chance: 0.5, value: 0 }];
  assert.equal(expectedBest(o, 1), 5);
});

test("best of four favours the rare reward", () => {
  // Intact: 2% rare worth 100p, the rest worth 1p. Radiant: 10% rare.
  const intact = [{ chance: 0.02, value: 100 }, { chance: 0.98, value: 1 }];
  const radiant = [{ chance: 0.1, value: 100 }, { chance: 0.9, value: 1 }];
  assert.ok(Math.abs(expectedBest(intact, 1) - 2.98) < 1e-9);
  // P(at least one rare in 4) = 1 - 0.9^4 = 0.3439 → 34.39 + 0.6561
  assert.ok(Math.abs(expectedBest(radiant, 4) - (0.3439 * 100 + 0.6561 * 1)) < 1e-9);
  assert.ok(expectedBest(radiant, 4) > expectedBest(radiant, 1));
});

test("chances that don't add up to 100%: the rest is a reward worth nothing, as solo counts it", () => {
  // Requiem Eterna lists 8 rewards at 9.5%: 76%. The other 24% isn't spread over them.
  assert.equal(expectedBest([{ chance: 0.25, value: 8 }, { chance: 0.25, value: 0 }], 1), 2);
  const eterna = Array.from({ length: 8 }, (_, i) => ({ chance: 0.095, value: i }));
  const solo = eterna.reduce((n, o) => n + o.chance * o.value, 0);
  assert.ok(Math.abs(expectedBest(eterna, 1) - solo) < 1e-9);
  // Over 100% (percentages, or rounding): still normalised.
  assert.equal(expectedBest([{ chance: 50, value: 8 }, { chance: 50, value: 0 }], 1), 4);
});

const opts = { platPerDucat: 0.1, minPlat: 5, slowBelow: 1 };

test("ducats win when the plat is less than their worth", () => {
  assert.equal(decide(8, 100, 20, opts).verdict, "ducats"); // 100d ≈ 10p > 8p
  assert.equal(decide(15, 100, 20, opts).verdict, "plat");
});

test("tiny sales aren't worth a trade", () => {
  const d = decide(4, 15, 50, opts);
  assert.equal(d.verdict, "ducats");
  assert.match(d.reason, /not worth a trade/);
});

test("slow sellers lean to ducats when it's close", () => {
  assert.equal(decide(12, 100, 0.3, opts).verdict, "ducats"); // 10p of ducats ≥ 60% of 12p, and slow
  assert.equal(decide(40, 100, 0.3, opts).verdict, "plat");
  assert.equal(decide(40, 100, 0.3, opts).slow, true);
});

test("no price means ducats", () => {
  assert.equal(decide(null, 45, null, opts).verdict, "ducats");
});

test("crack planner finds relics that finish a set", async () => {
  const { buildModel } = await import("../src/lib/core/model");
  const { crackRows } = await import("../src/lib/core/advice");
  const inv = (item_id: string, name: string, category: string, quantity: number) => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null });
  const m = buildModel({
    observed_at: null,
    inventory: [
      inv("/R/Bp", "Rhino Prime Blueprint", "prime_part", 1),
      inv("/R/Chassis", "Rhino Prime Chassis Blueprint", "prime_part", 1),
      inv("/R/Helmet", "Rhino Prime Neuroptics Blueprint", "prime_part", 1),
      inv("/Relic/R1Platinum", "Axi R1 Radiant", "relic", 2),
    ],
    catalog: [{ uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: [
      { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/R/Chassis", name: "Chassis", ducats: 15 },
      { uniqueName: "/R/Helmet", name: "Neuroptics", ducats: 45 }, { uniqueName: "/R/Systems", name: "Systems", ducats: 45 }] }],
    relics: [
      { uniqueName: "/Relic/R1Bronze", name: "Axi R1 Intact", rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 2 }, { name: "Forma Blueprint", rarity: "Common", chance: 98 }] },
      { uniqueName: "/Relic/R1Platinum", name: "Axi R1 Radiant", rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 10 }, { name: "Forma Blueprint", rarity: "Common", chance: 90 }] },
    ],
    prices: { prices: { "Rhino Prime Set": 60 } },
  });
  const { relics, gaps } = crackRows(m, 2);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].relicsOwned, 1);
  assert.equal(relics[0].base, "Axi R1");
  assert.equal(relics[0].refinement, "Radiant"); // the only refinement held
  assert.ok(Math.abs(relics[0].chance - 0.1) < 1e-9);
  // No price for the parts held: what the last part adds to the 60p set isn't known (not the whole 60p).
  assert.equal(relics[0].value, null);
  assert.equal(gaps[0].partValue.get("Rhino Prime Systems Blueprint"), null);
  assert.equal(relics[0].hits[0].last, true);

  // With part prices: the parts you hold already sell for 45p loose, so the last one adds 15p
  // to the 60p set (more than its own 12p), not the whole 60p.
  const priced = buildModel({ observed_at: null, inventory: [
      inv("/R/Bp", "Rhino Prime Blueprint", "prime_part", 1), inv("/R/Chassis", "Rhino Prime Chassis Blueprint", "prime_part", 1),
      inv("/R/Helmet", "Rhino Prime Neuroptics Blueprint", "prime_part", 1), inv("/Relic/R1Platinum", "Axi R1 Radiant", "relic", 2)],
    catalog: [{ uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: [
      { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/R/Chassis", name: "Chassis", ducats: 15 },
      { uniqueName: "/R/Helmet", name: "Neuroptics", ducats: 45 }, { uniqueName: "/R/Systems", name: "Systems", ducats: 45 }] }],
    relics: [{ uniqueName: "/Relic/R1Platinum", name: "Axi R1 Radiant", rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 10 }, { name: "Forma Blueprint", rarity: "Common", chance: 90 }] }],
    prices: { prices: { "Rhino Prime Set": 60, "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Rhino Prime Neuroptics Blueprint": 15, "Rhino Prime Systems Blueprint": 12 } },
  } as never);
  const r2 = crackRows(priced, 2).relics[0];
  assert.ok(Math.abs(r2.value! - 1.5) < 1e-9, `${r2.value}`);

  // 18 intact and 1 radiant: the odds are the average over the copies, not the radiant's.
  const mixed = buildModel({
    observed_at: null,
    inventory: [
      inv("/R/Bp", "Rhino Prime Blueprint", "prime_part", 1), inv("/R/Chassis", "Rhino Prime Chassis Blueprint", "prime_part", 1),
      inv("/R/Helmet", "Rhino Prime Neuroptics Blueprint", "prime_part", 1),
      inv("/Relic/R1Bronze", "Axi R1 Intact", "relic", 18), inv("/Relic/R1Platinum", "Axi R1 Radiant", "relic", 1),
    ],
    catalog: [{ uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: [
      { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/R/Chassis", name: "Chassis", ducats: 15 },
      { uniqueName: "/R/Helmet", name: "Neuroptics", ducats: 45 }, { uniqueName: "/R/Systems", name: "Systems", ducats: 45 }] }],
    relics: [
      { uniqueName: "/Relic/R1Bronze", name: "Axi R1 Intact", rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 2 }, { name: "Forma Blueprint", rarity: "Common", chance: 98 }] },
      { uniqueName: "/Relic/R1Platinum", name: "Axi R1 Radiant", rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 10 }, { name: "Forma Blueprint", rarity: "Common", chance: 90 }] },
    ],
    prices: { prices: { "Rhino Prime Set": 60 } },
  });
  const solo = crackRows(mixed, 2).relics[0];
  assert.equal(solo.refinement, "Intact", "the one held most");
  assert.ok(Math.abs(solo.chance - (18 * 0.02 + 0.1) / 19) < 1e-9, `${solo.chance}`);
  assert.deepEqual(solo.perRefinement.map((x) => [x.refinement, x.copies]), [["Radiant", 1], ["Intact", 18]]);
  // In a radshare a wanted part comes if any of the four gives one.
  const rad = crackRows(mixed, 2, 4).relics[0];
  const four = (c: number) => 1 - (1 - c) ** 4;
  assert.ok(Math.abs(rad.chance - (18 * four(0.02) + four(0.1)) / 19) < 1e-9, `${rad.chance}`);
});

// ---------------------------------------------------------------- regressions

import { buildModel as build } from "../src/lib/core/model";
import { crackRows as crack } from "../src/lib/core/advice";
import { relicRows as relicsOf } from "../src/lib/core/views";
import { holdings } from "../src/lib/core/market";

const row = (item_id: string, name: string, category: string, quantity: number) => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null });
const rhinoCatalog = [{ uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: [
  { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/R/Systems", name: "Systems", ducats: 45 }] }];

test("a reward listed twice in a relic is merged, chances added", () => {
  const m = build({ observed_at: null, catalog: [], prices: null,
    inventory: [row("/Relic/D1Bronze", "Meso D1 Intact", "relic", 1)],
    relics: [{ uniqueName: "/Relic/D1Bronze", name: "Meso D1 Intact", rewards: [
      { name: "2X Forma Blueprint", rarity: "Common", chance: 25.33 }, { name: "2X Forma Blueprint", rarity: "Common", chance: 25.33 }, { name: "X", rarity: "Rare", chance: 2 }] }] });
  const [r] = relicsOf(m);
  assert.equal(r.rewards.length, 2);
  assert.ok(Math.abs(r.rewards[0].chance - 50.66) < 1e-9);
});

test("crack odds add up the wanted rewards (one crack, one reward)", () => {
  const m = build({ observed_at: null, catalog: [{ uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: [
      { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/R/Ch", name: "Chassis", ducats: 15 }, { uniqueName: "/R/Systems", name: "Systems", ducats: 45 }] }],
    prices: { prices: { "Rhino Prime Set": 60 } },
    inventory: [row("/R/Bp", "Rhino Prime Blueprint", "prime_part", 1), row("/Relic/R1Bronze", "Axi R1 Intact", "relic", 1)],
    relics: [{ uniqueName: "/Relic/R1Bronze", name: "Axi R1 Intact", rewards: [
      { name: "Rhino Prime Chassis Blueprint", rarity: "Uncommon", chance: 25 }, { name: "Rhino Prime Systems Blueprint", rarity: "Uncommon", chance: 25 }, { name: "Forma Blueprint", rarity: "Common", chance: 50 }] }] });
  assert.equal(crack(m, 2).relics[0].chance, 0.5);
});

test("relic listings find your copies by refinement", () => {
  const m = build({ observed_at: null, catalog: [], prices: null, relics: [],
    inventory: [row("/P/T1VoidProjectionCalibanPrimeABronze", "Lith C13 Intact", "relic", 3), row("/P/T1VoidProjectionCalibanPrimeAPlatinum", "Lith C13 Radiant", "relic", 1)] });
  const held = holdings(m, { id: "x", slug: "lith_c13_relic", gameRef: "/P/T1VoidProjectionCalibanPrimeA", name: "Lith C13 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic", "lith"] });
  assert.deepEqual(held, [{ rank: null, subtype: "intact", count: 3 }, { rank: null, subtype: "radiant", count: 1 }]);
});

test("the planner's set lists follow its filters: search and vaulted only", async () => {
  const { filterGaps } = await import("../src/lib/core/advice");
  const comps = (u: string) => [{ uniqueName: `${u}/Bp`, name: "Blueprint", ducats: 100 }, { uniqueName: `${u}/Systems`, name: "Systems", ducats: 45 }];
  const m = build({
    observed_at: null,
    inventory: [row("/Rhino/Bp", "Rhino Prime Blueprint", "prime_part", 1), row("/Nova/Bp", "Nova Prime Blueprint", "prime_part", 1), row("/Relic/R1Bronze", "Axi R1 Intact", "relic", 1)],
    catalog: [
      { uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: comps("/Rhino") },
      { uniqueName: "/Nova", name: "Nova Prime", category: "Warframes", components: comps("/Nova") },
    ],
    relics: [
      { uniqueName: "/Relic/R1Bronze", name: "Axi R1 Intact", vaulted: false, rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 2 }] },
      { uniqueName: "/Relic/N1Bronze", name: "Lith N1 Intact", vaulted: true, rewards: [{ name: "Nova Prime Systems Blueprint", rarity: "Rare", chance: 2 }] },
    ],
    prices: null,
  });
  const plan = crack(m, 1);
  const q = (query: string) => (...fields: string[]) => fields.join(" ").toLowerCase().includes(query.toLowerCase());
  assert.deepEqual(filterGaps(m, plan, false, q("")).map((g) => g.set).sort(), ["Nova Prime", "Rhino Prime"]);
  assert.deepEqual(filterGaps(m, plan, false, q("rhino")).map((g) => g.set), ["Rhino Prime"]);
  assert.deepEqual(filterGaps(m, plan, false, q("axi r1")).map((g) => g.set), ["Rhino Prime"], "found by a relic of yours that drops the part");
  assert.deepEqual(filterGaps(m, plan, true, q("")).map((g) => g.set), ["Nova Prime"], "no relic of yours for it, and its part only from vaulted relics");
});

test("ducat buys: most ducats per platinum first, only parts that sell daily", async () => {
  const { buildModel } = await import("../src/lib/core/model");
  const { ducatBuys } = await import("../src/lib/core/advice");
  const m = buildModel({
    observed_at: null,
    inventory: [],
    catalog: [{ uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: [
      { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/R/Chassis", name: "Chassis", ducats: 15 },
      { uniqueName: "/R/Helmet", name: "Neuroptics", ducats: 45 }, { uniqueName: "/R/Systems", name: "Systems", ducats: 45 }] }],
    relics: [],
    prices: { prices: { "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 3, "Rhino Prime Neuroptics Blueprint": 5, "Rhino Prime Systems Blueprint": 4 }, trade_rate: { "Rhino Prime Blueprint": [10, 0, ""], "Rhino Prime Chassis Blueprint": [10, 0, ""], "Rhino Prime Neuroptics Blueprint": [10, 0, ""], "Rhino Prime Systems Blueprint": [0.2, 0, ""] } },
  } as never);
  const b = ducatBuys(m);
  assert.deepEqual(b.map((x) => x.name), ["Rhino Prime Neuroptics Blueprint", "Rhino Prime Blueprint", "Rhino Prime Chassis Blueprint"], "9 a plat, then 5 a plat (more ducats first); Systems sells under once a day");
  assert.equal(b[0].rate, 9);
});

test("worth a trade: judged on one trade of up to six copies against 'Not worth a trade under Np'", async () => {
  const { worthATrade } = await import("../src/lib/core/advice");
  assert.equal(worthATrade(4, 1, 5), false, "one 4p mod isn't worth a trade");
  assert.equal(worthATrade(4, 2, 5), true, "two go in one 8p trade");
  assert.equal(worthATrade(0.5, 20, 5), false, "at most six a trade: 3p");
  assert.equal(worthATrade(1, 6, 5), true);
  assert.equal(worthATrade(null, 3, 5), false);
  assert.equal(worthATrade(5, 0, 5), true, "no count: one copy");
});

// ---------------------------------------------------------------- planner: unknown prices, the refinement held, traces

import { radiantRows as radiantOf, setGaps as gapsOf, spendTraces, unknownWorthText } from "../src/lib/core/advice";

const rhino4 = [{ uniqueName: "/Rhino", name: "Rhino Prime", category: "Warframes", components: [
  { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/R/Chassis", name: "Chassis", ducats: 15 },
  { uniqueName: "/R/Helmet", name: "Neuroptics", ducats: 45 }, { uniqueName: "/R/Systems", name: "Systems", ducats: 45 }] }];
const rhinoHeld = [row("/R/Bp", "Rhino Prime Blueprint", "prime_part", 1), row("/R/Chassis", "Rhino Prime Chassis Blueprint", "prime_part", 1), row("/R/Helmet", "Rhino Prime Neuroptics Blueprint", "prime_part", 1)];
const rhinoRelics = [
  { uniqueName: "/Relic/R1Bronze", name: "Axi R1 Intact", rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 2 }, { name: "Forma Blueprint", rarity: "Common", chance: 98 }] },
  { uniqueName: "/Relic/R1Platinum", name: "Axi R1 Radiant", rewards: [{ name: "Rhino Prime Systems Blueprint", rarity: "Rare", chance: 10 }, { name: "Forma Blueprint", rarity: "Common", chance: 90 }] },
];
const rhinoModel = (prices: Record<string, number>) => build({ observed_at: null, catalog: rhino4, relics: rhinoRelics, prices: { prices },
  inventory: [...rhinoHeld, row("/Relic/R1Bronze", "Axi R1 Intact", "relic", 2)] } as never);

test("Sets / crack: a held part with no price leaves the missing part's share unknown, never the whole set's price", () => {
  // Blueprint 20p and Chassis 10p priced, the Neuroptics held but not priced, the Systems (12p) missing.
  const m = rhinoModel({ "Rhino Prime Set": 60, "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Rhino Prime Systems Blueprint": 12 });
  const [g] = gapsOf(m, 2);
  assert.equal(g.partValue.get("Rhino Prime Systems Blueprint"), null, "not 60p");
  const r = crack(m, 2).relics[0];
  assert.equal(r.value, null);
  assert.deepEqual(r.perRefinement.map((x) => x.value), [null]);
  // Every held part priced and the missing one not: the share is known (60 − 45 = 15p).
  const known = rhinoModel({ "Rhino Prime Set": 60, "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Rhino Prime Neuroptics Blueprint": 15 });
  assert.equal(gapsOf(known, 2)[0].partValue.get("Rhino Prime Systems Blueprint"), 15);
  assert.ok(Math.abs(crack(known, 2).relics[0].value! - 0.02 * 15) < 1e-9);
  // No set price: the missing part's own price stands in (12p), and with none either, unknown, not 0.
  const noSet = rhinoModel({ "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Rhino Prime Neuroptics Blueprint": 15, "Rhino Prime Systems Blueprint": 12 });
  assert.equal(gapsOf(noSet, 2)[0].partValue.get("Rhino Prime Systems Blueprint"), 12);
  assert.ok(Math.abs(crack(noSet, 2).relics[0].value! - 0.02 * 12) < 1e-9);
  assert.equal(crack(noSet, 2).relics[0].atLeast, false);
  const nothing = rhinoModel({ "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Rhino Prime Neuroptics Blueprint": 15 });
  assert.equal(gapsOf(nothing, 2)[0].partValue.get("Rhino Prime Systems Blueprint"), null);
  assert.equal(crack(nothing, 2).relics[0].value, null);
});

test("Sets / crack: a relic with some parts of unknown worth is worth at least the known ones and sorts by them; none known sorts last", () => {
  // Rhino: the Neuroptics held has no price, so what its Systems adds isn't known. Nova: 30p set,
  // the 10p Blueprint held, so its Systems adds 20p. Ash: a 10p set whose held Blueprint sells for
  // 20p, so its Systems (no price) adds a known 0.
  const cat = [...rhino4,
    { uniqueName: "/Nova", name: "Nova Prime", category: "Warframes", components: [{ uniqueName: "/N/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/N/Systems", name: "Systems", ducats: 45 }] },
    { uniqueName: "/Ash", name: "Ash Prime", category: "Warframes", components: [{ uniqueName: "/A/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/A/Systems", name: "Systems", ducats: 45 }] }];
  const relic = (id: string, name: string, rewards: [string, number][]) => ({ uniqueName: id, name, rewards: [...rewards.map(([n, chance]) => ({ name: n, rarity: "Common", chance })), { name: "Forma Blueprint", rarity: "Common", chance: 100 - rewards.reduce((t, [, c]) => t + c, 0) }] });
  const relics = [
    relic("/Relic/L1Bronze", "Lith L1 Intact", [["Nova Prime Systems Blueprint", 2], ["Rhino Prime Systems Blueprint", 25]]),
    relic("/Relic/M1Bronze", "Meso M1 Intact", [["Ash Prime Systems Blueprint", 25]]),
    relic("/Relic/A1Bronze", "Axi A1 Intact", [["Rhino Prime Systems Blueprint", 30]]),
    relic("/Relic/N1Bronze", "Neo N1 Intact", [["Nova Prime Systems Blueprint", 10]]),
  ];
  const m = build({ observed_at: null, catalog: cat, relics,
    prices: { prices: { "Rhino Prime Set": 60, "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Nova Prime Set": 30, "Nova Prime Blueprint": 10, "Ash Prime Set": 10, "Ash Prime Blueprint": 20 } },
    inventory: [...rhinoHeld, row("/N/Bp", "Nova Prime Blueprint", "prime_part", 1), row("/A/Bp", "Ash Prime Blueprint", "prime_part", 1),
      ...relics.map((r) => row(r.uniqueName, r.name, "relic", 1))] } as never);
  const rows = crack(m, 2).relics;
  const close = (a: number | null, b: number) => a != null && Math.abs(a - b) < 1e-9;
  assert.deepEqual(rows.map((r) => r.base), ["Neo N1", "Lith L1", "Meso M1", "Axi A1"], "2p, at least 0.4p, a known 0p, then none known (even at a higher chance)");
  const [neo, lith, meso, axi] = rows;
  assert.ok(close(neo.value, 0.1 * 20) && !neo.atLeast && neo.unknown.length === 0);
  // The valuable Nova part counted, the Rhino one named and not counted as 0 or as 60p.
  assert.ok(close(lith.value, 0.02 * 20), `${lith.value}`);
  assert.equal(lith.atLeast, true);
  assert.deepEqual(lith.unknown, ["Rhino Prime Systems Blueprint"]);
  assert.deepEqual(lith.perRefinement.map((x) => x.unknown), [["Rhino Prime Systems Blueprint"]]);
  assert.ok(close(meso.value, 0) && !meso.atLeast);
  assert.deepEqual([axi.value, axi.atLeast, axi.unknown], [null, false, ["Rhino Prime Systems Blueprint"]]);
  assert.ok(axi.chance > meso.chance, "the unknown one sorts last though its chance is higher");
});

test("Sets / crack: the hover says a held part has no price only when one held has none", () => {
  const textOf = (prices: Record<string, number>) => unknownWorthText(crack(rhinoModel(prices), 2).relics[0]);
  const held = { "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Rhino Prime Neuroptics Blueprint": 15 };
  // Every held part priced, the set and the Systems not (a new Prime, say).
  const own = ". Worth not known, so not counted: Rhino Prime Systems Blueprint (neither the part nor its set has a price)";
  assert.doesNotMatch(textOf(held), /a part held/);
  assert.equal(textOf(held), own);
  // The set priced, the Neuroptics held not: that is why the Systems' share isn't known.
  assert.equal(textOf({ "Rhino Prime Set": 60, "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10 }),
    ". Worth not known, so not counted: Rhino Prime Systems Blueprint (a part held for its set has no price)");
  // Nothing priced at all: the held parts only matter against a set price.
  assert.equal(textOf({}), own);
  // Known: nothing said. With no set price the missing part's own price stands in, whatever is held.
  assert.equal(textOf({ "Rhino Prime Systems Blueprint": 12 }), "");
  assert.equal(textOf({ "Rhino Prime Set": 60, ...held }), "");

  // One relic with a part of each kind: each under its own reason.
  const cat = [...rhino4, { uniqueName: "/Nova", name: "Nova Prime", category: "Warframes", components: [{ uniqueName: "/N/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/N/Systems", name: "Systems", ducats: 45 }] }];
  const relic = { uniqueName: "/Relic/L1Bronze", name: "Lith L1 Intact", rewards: [{ name: "Nova Prime Systems Blueprint", rarity: "Rare", chance: 2 }, { name: "Rhino Prime Systems Blueprint", rarity: "Common", chance: 25 }, { name: "Forma Blueprint", rarity: "Common", chance: 73 }] };
  const m = build({ observed_at: null, catalog: cat, relics: [relic],
    prices: { prices: { "Rhino Prime Set": 60, "Rhino Prime Blueprint": 20, "Rhino Prime Chassis Blueprint": 10, "Nova Prime Blueprint": 10 } },
    inventory: [...rhinoHeld, row("/N/Bp", "Nova Prime Blueprint", "prime_part", 1), row(relic.uniqueName, relic.name, "relic", 1)] } as never);
  const [r] = crack(m, 2).relics;
  assert.deepEqual(r.unknown, ["Nova Prime Systems Blueprint", "Rhino Prime Systems Blueprint"]);
  assert.equal(unknownWorthText(r), ". Worth not known, so not counted: Rhino Prime Systems Blueprint (a part held for its set has no price); Nova Prime Systems Blueprint (neither the part nor its set has a price)");
});

test("Make radiant: a Prime part with no price makes the platinum figures unknown, sorted after the known ones, as Relics shows none", () => {
  const cat = [...rhino4, { uniqueName: "/Nova", name: "Nova Prime", category: "Warframes", components: [{ uniqueName: "/N/Bp", name: "Blueprint", ducats: 100 }, { uniqueName: "/N/Systems", name: "Systems", ducats: 45 }] }];
  const relics = [
    ...rhinoRelics,
    { uniqueName: "/Relic/N1Bronze", name: "Lith N1 Intact", rewards: [{ name: "Nova Prime Systems Blueprint", rarity: "Rare", chance: 2 }, { name: "Forma Blueprint", rarity: "Common", chance: 98 }] },
    { uniqueName: "/Relic/N1Platinum", name: "Lith N1 Radiant", rewards: [{ name: "Nova Prime Systems Blueprint", rarity: "Rare", chance: 10 }, { name: "Forma Blueprint", rarity: "Common", chance: 90 }] },
  ];
  // The Rhino Systems has no price (a new part, say); at 0.1p a ducat its 45 ducats would count as 4.5p.
  const m = build({ observed_at: null, catalog: cat, relics, prices: { prices: { "Nova Prime Systems Blueprint": 3 } },
    inventory: [row("/Relic/R1Bronze", "Axi R1 Intact", "relic", 1), row("/Relic/N1Bronze", "Lith N1 Intact", "relic", 1)] } as never);
  const rows = radiantOf(m, { squad: 1, metric: "plat", platPerDucat: 0.1 });
  assert.deepEqual(rows.map((r) => r.base), ["Lith N1", "Axi R1"]);
  const axi = rows[1];
  assert.deepEqual([axi.intact, axi.radiant, axi.gain, axi.upgrades[0].gain], [null, null, null, null]);
  assert.ok(rows[0].gain != null && rows[0].gain > 0);
  assert.equal(relicsOf(m, { platPerDucat: 0.1 }).find((r) => r.base === "Axi R1")!.evGain, null, "Relics shows none either");
  // Ducats don't need a price: known.
  assert.ok(radiantOf(m, { squad: 1, metric: "ducats" }).every((r) => r.gain != null));
  // Your traces, spent best: only the known gain is spent on.
  const spent = spendTraces(rows, 1000);
  assert.deepEqual([spent.copies, spent.gaining, spent.unknown], [1, 1, 1]);
});

test("Your traces, spent best tells too few traces from nothing that gains", () => {
  const up = (gain: number | null, traces = 100, count = 1) => ({ refinement: "Intact", count, traces, gain });
  const rowOf = (upgrades: ReturnType<typeof up>[]) => ({ upgrades }) as never;
  // Plenty of traces, but nothing gains: not "not enough traces".
  assert.deepEqual(spendTraces([rowOf([up(0), up(0)])], 3000), { total: 0, copies: 0, gaining: 0, unknown: 0 });
  // Something gains but 40 traces refine nothing.
  assert.deepEqual(spendTraces([rowOf([up(5)])], 40), { total: 0, copies: 0, gaining: 1, unknown: 0 });
  // Best gain per trace first: a Flawless copy's 4p for 50 traces before an Intact's 6p for 100.
  const s = spendTraces([rowOf([up(6, 100, 1), up(4, 50, 1)])], 120);
  assert.deepEqual([s.copies, s.total], [1, 4]);
});
