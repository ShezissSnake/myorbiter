// Arcane Dissolution: sell a spare arcane, or dissolve it for Vosfor and Loid's packs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { arcaneRows } from "../src/lib/core/views";
import "./wikiFiles";
import { packValues, spareArcanes, vosforHeld, vosforWorth, vosforYield } from "../src/lib/core/vosfor";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const arcane = (u: string, name: string) => ({ uniqueName: u, name, category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true });
const bundle = (inventory: InventoryRow[], prices: Record<string, number>, max: Record<string, number>): Bundle => ({
  observed_at: 1_700_000_000,
  inventory,
  catalog: [arcane("/A/Energize", "Arcane Energize"), arcane("/A/Grace", "Arcane Grace"), arcane("/A/Drive", "Magus Drive"), arcane("/A/Anomaly", "Magus Anomaly")],
  relics: [],
  prices: { prices, max_rank_prices: max, trade_rate: { "Arcane Energize": [50, 0, ""], "Arcane Grace": [50, 0, ""] } },
});

test("the yield list is per unranked copy, and the two Exodia arcanes can't be dissolved", () => {
  assert.equal(vosforYield("Arcane Energize"), 98);
  assert.equal(vosforYield("Exodia Contagion"), null);
});

test("a cheap spare maxed copy goes to Loid, a valuable one is sold", () => {
  const m = buildModel(bundle(
    [inv("/A/Energize", "Arcane Energize", "arcane", 2, { rank: 5 }), inv("/A/Grace", "Arcane Grace", "arcane", 2, { rank: 5 })],
    // Magus Drive and Anomaly are Solaris commons (15% a slot between seven): dear enough here
    // that a pack's worth beats a 20p maxed Grace.
    { "Arcane Energize": 8, "Arcane Grace": 3, "Magus Drive": 40, "Magus Anomaly": 40 },
    { "Arcane Energize": 160, "Arcane Grace": 20, "Magus Drive": 900, "Magus Anomaly": 900 },
  ));
  const rows = arcaneRows(m);
  const packs = packValues(m, rows);
  const solaris = packs.find((p) => p.name.startsWith("Solaris"))!;
  assert.ok(solaris.needCopies > 0 && solaris.wanted.some((w) => w.name === "Magus Drive"), "Magus arcanes you haven't finished are what a Solaris pack is worth to you");
  const { perVosfor, best } = vosforWorth(packs, "need");
  assert.ok(best && perVosfor > 0);
  const spares = new Map(spareArcanes(m, rows, perVosfor, { lens: "need", minPrice: 5 }).map((s) => [s.row.name, s]));
  const grace = spares.get("Arcane Grace")!;
  assert.equal(grace.maxed, 1);
  assert.equal(grace.vosfor, 98 * 21, "a maxed copy dissolves as the 21 copies it's made of");
  assert.equal(grace.verdict, "dissolve", "20p for a maxed Grace is less than its Vosfor buys");
  const energize = spares.get("Arcane Energize")!;
  assert.equal(energize.sellPlat, 160);
  assert.equal(energize.verdict, "sell");
});

test("Vosfor you hold is read from the inventory", () => {
  const m = buildModel(bundle([inv("/Lotus/Types/Items/MiscItems/DistillPoints", "Vosfor", "resource", 1020)], {}, {}));
  assert.equal(vosforHeld(m), 1020);
});

test("an arcane trading under 5 a day is dissolved unless it sells within the week for far more, and is worth nothing in a pack at market prices", async () => {
  const { SELLS_DAILY } = await import("../src/lib/core/vosfor");
  assert.equal(SELLS_DAILY, 5);
  const b = bundle(
    [inv("/A/Energize", "Arcane Energize", "arcane", 2, { rank: 5 }), inv("/A/Grace", "Arcane Grace", "arcane", 2, { rank: 5 })],
    { "Arcane Energize": 8, "Arcane Grace": 30, "Magus Drive": 9, "Magus Anomaly": 9 },
    { "Arcane Energize": 160, "Arcane Grace": 600, "Magus Drive": 150, "Magus Anomaly": 150 },
  );
  // Grace sells for 600p maxed, but only 3 a day: the spare one still sells this week, for far more.
  (b.prices as unknown as { trade_rate: Record<string, unknown> }).trade_rate = { "Arcane Energize": [50, 0, ""], "Arcane Grace": [3, 0, ""] };
  const m = buildModel(b);
  const rows = arcaneRows(m);
  const spares = new Map(spareArcanes(m, rows, 0.01, { lens: "market", minPrice: 5 }).map((s) => [s.row.name, s]));
  assert.equal(spares.get("Arcane Grace")!.verdict, "sell");
  assert.match(spares.get("Arcane Grace")!.why, /Sells slowly/);
  assert.equal(spares.get("Arcane Energize")!.verdict, "sell");
  // Once in ten days: it may not sell this week, so Vosfor is the sure thing.
  (b.prices as unknown as { trade_rate: Record<string, unknown> }).trade_rate = { "Arcane Energize": [50, 0, ""], "Arcane Grace": [0.1, 0, ""] };
  const slow = buildModel(b);
  const grace = spareArcanes(slow, arcaneRows(slow), 0.01, { lens: "market", minPrice: 5 }).find((s) => s.row.name === "Arcane Grace")!;
  assert.equal(grace.verdict, "dissolve");
  assert.match(grace.why, /under 5 times a day/);
  (b.prices as unknown as { trade_rate: Record<string, unknown> }).trade_rate = { "Arcane Energize": [50, 0, ""], "Arcane Grace": [3, 0, ""] };
  // In a pack at market prices, Grace (Eidolon) adds nothing; Energize still does.
  const eidolon = packValues(m, rows).find((p) => p.name.startsWith("Eidolon"))!;
  (b.prices as unknown as { trade_rate: Record<string, unknown> }).trade_rate = { "Arcane Energize": [50, 0, ""], "Arcane Grace": [50, 0, ""] };
  const eidolonFast = packValues(buildModel(b), arcaneRows(buildModel(b))).find((p) => p.name.startsWith("Eidolon"))!;
  assert.ok(eidolon.plat < eidolonFast.plat, "Grace counts once it sells 5 a day or more");
});

test("whole extra maxed arcanes count unfused copies too: 43 copies of a 21-copy arcane make one extra to sell", () => {
  const b = bundle([inv("/A/Energize", "Arcane Energize", "arcane", 1, { rank: 5 }), inv("/A/Energize", "Arcane Energize", "arcane", 22)], { "Arcane Energize": 8 }, { "Arcane Energize": 160 });
  const m = buildModel(b);
  const [a] = arcaneRows(m).filter((r) => r.name === "Arcane Energize");
  assert.deepEqual([a.copies, a.needed, a.extraMaxed, a.extraSets, a.toFuse], [43, 21, 0, 1, 1]);
  const [s] = spareArcanes(m, [a], 0.001, { lens: "market", minPrice: 5 });
  assert.deepEqual([s.maxed, s.unranked, s.sellPlat], [1, 1, 167.6], "one maxed (to fuse) at 160p and the copy left at its share of one, 160/21p");
});

test("loose copies count as their share of a maxed arcane, not the unranked median: 26 Molt Vigor at 2p aren't 52p", () => {
  // A maxed one sells for 21p, so a copy is worth 1p as part of one; the 2p unranked median comes
  // from a few copies at a time, and 21 of them don't fetch 42p.
  const b = bundle([inv("/A/Energize", "Arcane Energize", "arcane", 1, { rank: 5 }), inv("/A/Energize", "Arcane Energize", "arcane", 26)], { "Arcane Energize": 2 }, { "Arcane Energize": 21 });
  const m = buildModel(b);
  const [a] = arcaneRows(m).filter((r) => r.name === "Arcane Energize");
  const [s] = spareArcanes(m, [a], 45 / (98 * 26), { lens: "market", minPrice: 5 });
  assert.deepEqual([s.maxed, s.unranked, s.each], [1, 5, 1]);
  assert.equal(s.sellPlat, 26, "one maxed at 21p and five copies at 1p");
  assert.equal(s.verdict, "dissolve", "their Vosfor (~45p) beats 26p");
});

// Advice for spare copies when dissolving is worth nothing, or isn't possible at all.
const rate = (b: Bundle, r: Record<string, number>) => {
  (b.prices as unknown as { trade_rate: Record<string, unknown> }).trade_rate = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, [v, 0, ""]]));
};

test("a slow seller whose Vosfor is worth nothing to the player stays Sell: never Dissolve for about 0p", async () => {
  const { arcaneSpares, arcanesWorthSelling } = await import("../src/lib/core/worthSelling");
  const { defaultAdvice } = await import("../src/lib/backend");
  // Only Arcane Grace is in this catalog, and it's maxed: every arcane a pack holds is collected,
  // so under "Arcanes I'm collecting" (the default) a pack, and so Vosfor, is worth nothing.
  const b: Bundle = {
    observed_at: 1_700_000_000,
    inventory: [inv("/A/Grace", "Arcane Grace", "arcane", 3, { rank: 5 })],
    catalog: [arcane("/A/Grace", "Arcane Grace")],
    relics: [],
    prices: { prices: { "Arcane Grace": 30 }, max_rank_prices: { "Arcane Grace": 150 }, trade_rate: {} },
  };
  rate(b, { "Arcane Grace": 0.2 }); // once in five days: two copies may not both go this week
  const m = buildModel(b);
  const advice = defaultAdvice();
  assert.equal(advice.vosforLens, "need");
  const worth = vosforWorth(packValues(m, arcaneRows(m)), "need");
  assert.deepEqual([worth.perVosfor, worth.best], [0, null], "nothing left to collect: Vosfor is worth 0p");
  const [grace] = arcaneSpares(m, advice);
  assert.deepEqual([grace.maxed, grace.sellPlat, grace.dissolvePlat], [2, 300, 0]);
  assert.equal(grace.verdict, "sell", "300p that sells within about ten days beats Vosfor worth 0p");
  assert.match(grace.why, /Sells slowly/);
  assert.deepEqual(arcanesWorthSelling([grace]).map((x) => [x.name, x.copies]), [["Arcane Grace", 2]]);
  // Unchanged: once its Vosfor is worth something, a copy that may not sell this week is dissolved.
  const [paid] = spareArcanes(m, arcaneRows(m), 0.01, { lens: "need", minPrice: 5 });
  assert.equal(paid.verdict, "dissolve");
  assert.match(paid.why, /under 5 times a day/);
});

test("an arcane that can't be dissolved goes through the same sell checks: never Sell under a trade's worth, untradable or unpriced", async () => {
  const { arcanesWorthSelling } = await import("../src/lib/core/worthSelling");
  const exodia = (u: string, name: string, tradable: boolean) => ({ ...arcane(u, name), type: "Zaw Arcane", tradable });
  const b: Bundle = {
    observed_at: 1_700_000_000,
    inventory: [
      // One maxed (kept) and two loose copies at 1p each: 2p, under the 5p a trade is worth.
      inv("/E/Contagion", "Exodia Contagion", "arcane", 1, { rank: 5 }),
      inv("/E/Contagion", "Exodia Contagion", "arcane", 2),
      // Can't be traded: two spare maxed copies.
      inv("/E/Epidemic", "Exodia Epidemic", "arcane", 3, { rank: 5 }),
      // Arcanes the yield list doesn't have (a new one, say). Tradable, but no price at all:
      inv("/X/Unpriced", "Example Unpriced Arcane", "arcane", 2, { rank: 5 }),
      // Tradable, dear and quick: still sold.
      inv("/X/Dear", "Example Dear Arcane", "arcane", 2, { rank: 5 }),
    ],
    catalog: [
      exodia("/E/Contagion", "Exodia Contagion", true),
      exodia("/E/Epidemic", "Exodia Epidemic", false),
      exodia("/X/Unpriced", "Example Unpriced Arcane", true),
      exodia("/X/Dear", "Example Dear Arcane", true),
    ],
    relics: [],
    prices: { prices: { "Exodia Contagion": 1, "Exodia Epidemic": 1 }, max_rank_prices: { "Exodia Epidemic": 40, "Example Dear Arcane": 60 }, trade_rate: {} },
  };
  rate(b, { "Exodia Contagion": 50, "Exodia Epidemic": 50, "Example Unpriced Arcane": 50, "Example Dear Arcane": 50 });
  const m = buildModel(b);
  for (const n of ["Exodia Contagion", "Exodia Epidemic", "Example Unpriced Arcane", "Example Dear Arcane"]) assert.equal(vosforYield(n), null, `${n} has no yield`);
  const spares = spareArcanes(m, arcaneRows(m), 0.01, { lens: "need", minPrice: 5 });
  // What Arcanes counts as "N arcanes marked Sell", and Worth selling.
  const marked = spares.filter((x) => x.verdict === "sell").map((x) => x.row.name);
  assert.deepEqual(marked, ["Example Dear Arcane"]);
  assert.ok(!spares.some((x) => x.verdict === "dissolve" && x.vosfor == null), "never told to dissolve what can't be dissolved");
  assert.deepEqual(arcanesWorthSelling(spares).map((x) => [x.name, x.copies]), [["Example Dear Arcane", 1]]);
  assert.equal(spares.find((x) => x.row.name === "Example Dear Arcane")!.why, "Can't be dissolved");
});

test("an arcane that can't be dissolved and sells slowly is still Sell: there's no Vosfor worth more than 0p to take instead", () => {
  const b: Bundle = {
    observed_at: 1_700_000_000,
    inventory: [inv("/E/Contagion", "Exodia Contagion", "arcane", 3, { rank: 5 })],
    catalog: [{ ...arcane("/E/Contagion", "Exodia Contagion"), type: "Zaw Arcane" }],
    relics: [],
    prices: { prices: {}, max_rank_prices: { "Exodia Contagion": 60 }, trade_rate: {} },
  };
  rate(b, { "Exodia Contagion": 0.2 });
  const m = buildModel(b);
  const [s] = spareArcanes(m, arcaneRows(m), 0.01, { lens: "need", minPrice: 5 });
  assert.equal(s.verdict, "sell");
  assert.equal(s.why, "Can't be dissolved");
});

// Vosfor the Arcanes tab shows as "≈ 0p" (Math.round under 0.5p) counts as nothing, like 0p itself.
const graceBundle = (perDay: number | null): Bundle => {
  const b: Bundle = {
    observed_at: 1_700_000_000,
    inventory: [inv("/A/Grace", "Arcane Grace", "arcane", 3, { rank: 5 })],
    catalog: [arcane("/A/Grace", "Arcane Grace")],
    relics: [],
    prices: { prices: { "Arcane Grace": 30 }, max_rank_prices: { "Arcane Grace": 150 }, trade_rate: {} },
  };
  if (perDay != null) rate(b, { "Arcane Grace": perDay });
  return b;
};

test("a slow seller whose Vosfor shows as ≈ 0p stays Sell: two maxed Grace, 4116 Vosfor at 0.0001p each against 300p", () => {
  const m = buildModel(graceBundle(0.2)); // once in five days: two copies may not both go this week
  const [s] = spareArcanes(m, arcaneRows(m), 0.0001, { lens: "need", minPrice: 5 });
  assert.deepEqual([s.maxed, s.vosfor, s.sellPlat], [2, 4116, 300]);
  assert.ok(s.dissolvePlat! > 0.4 && s.dissolvePlat! < 0.42, "worth 0.41p");
  assert.equal(Math.round(s.dissolvePlat!), 0, "the cell reads ≈ 0p");
  assert.equal(s.verdict, "sell");
  assert.match(s.why, /Sells slowly/);
});

test("the line is what the cell shows: 0.49p of Vosfor is nothing (Sell), 0.5p and 0.51p show ≈ 1p and keep the old rule (Dissolve)", () => {
  const m = buildModel(graceBundle(0.2));
  const rows = arcaneRows(m);
  for (const [plat, verdict, shown] of [[0.49, "sell", 0], [0.5, "dissolve", 1], [0.51, "dissolve", 1]] as const) {
    const [s] = spareArcanes(m, rows, plat / 4116, { lens: "need", minPrice: 5 });
    assert.equal(s.dissolvePlat, plat);
    assert.equal(Math.round(s.dissolvePlat!), shown, `${plat}p shows as ≈ ${shown}p`);
    assert.equal(s.verdict, verdict, `${plat}p of Vosfor against 300p`);
  }
});

test("a trade rate that isn't known and Vosfor worth 0p: Sell, and the reason doesn't claim it sells slowly", () => {
  // No trade_rate entry at all: tradesPerDay is null, which the rules read as 0 a day.
  const m = buildModel(graceBundle(null));
  const [a] = arcaneRows(m);
  assert.equal(a.tradesPerDay, null);
  for (const perVosfor of [0, 0.0001]) {
    const [s] = spareArcanes(m, [a], perVosfor, { lens: "need", minPrice: 5 });
    assert.equal(s.verdict, "sell", `Vosfor worth ${perVosfor}p a unit never beats a sale`);
    assert.equal(s.why, "Sells for more than its Vosfor is worth");
  }
  // Unchanged: with Vosfor worth something, an unknown rate still goes to Vosfor.
  const [paid] = spareArcanes(m, [a], 0.01, { lens: "need", minPrice: 5 });
  assert.equal(paid.verdict, "dissolve");
});

test("a trade rate that isn't known and Vosfor worth 0.5p or more: still Dissolve, and the reason says the rate isn't known, not that it trades under 5 a day", () => {
  const m = buildModel(graceBundle(null));
  const [a] = arcaneRows(m);
  assert.equal(a.tradesPerDay, null);
  for (const perVosfor of [0.01, 0.5 / 4116]) {
    const [s] = spareArcanes(m, [a], perVosfor, { lens: "need", minPrice: 5 });
    assert.ok(s.dissolvePlat! >= 0.5, "Vosfor that shows as something");
    assert.equal(s.verdict, "dissolve", "no more Sell, no more Dissolve than before: the Vosfor is the certain thing");
    assert.equal(s.why, "Its trade rate isn't known: Vosfor is the sure thing");
  }
  // A known slow rate keeps its own words, and so does a known rate of none a day.
  for (const perDay of [0.2, 0]) {
    const k = buildModel(graceBundle(perDay));
    const [s] = spareArcanes(k, arcaneRows(k), 0.01, { lens: "need", minPrice: 5 });
    assert.equal(s.verdict, "dissolve");
    assert.equal(s.why, "Trades under 5 times a day: Vosfor is the sure thing");
  }
  // A fast seller is not touched.
  const fast = buildModel(graceBundle(50));
  assert.equal(spareArcanes(fast, arcaneRows(fast), 0.01, { lens: "need", minPrice: 5 })[0].verdict, "sell");
});
