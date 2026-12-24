// The median a sale is compared with is for the refinement and the rank that were sold, or there is
// none. Made-up prices and trades.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { indexItems, monthVsMedian, noMedianWhy, saleMarket, saleMedian, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { linePriced, markTrades, salesFromTrade, type TradeMarking } from "../src/lib/core/trades";
import { salesCsv } from "../src/lib/core/exportCsv";
import { salesOf } from "../src/lib/core/saleLog";
import { ranksFilled } from "../src/lib/core/rankRepair";
import type { Bundle, Trade, TradeItem } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";

const item = (id: string, name: string, maxRank: number | null, subtypes: string[] | null, tags: string[]): MarketItem => ({ id, slug: id, gameRef: `/M/${id}`, name, maxRank, subtypes, tags }) as MarketItem;
const REFINEMENTS = ["intact", "exceptional", "flawless", "radiant"];
const index = indexItems([
  item("axi", "Axi A1 Relic", null, REFINEMENTS, ["relic"]),
  item("co", "Condition Overload", 5, null, ["mod"]),
  item("ae", "Arcane Energize", 5, null, ["arcane_enhancement"]),
  item("lone", "Lone Mod", 5, null, ["mod"]),
  item("ser", "Serration", 10, ["regular", "atragraph"], ["mod"]),
  item("part", "Example Prime Barrel", null, null, ["prime"]),
]);
const none = indexItems([]);
const mod = (name: string, maxRank: number) => ({ uniqueName: `/C/${name}`, name, maxRank, tradable: true });
const m = buildModel({
  observed_at: null,
  inventory: [],
  catalog: [mod("Condition Overload", 5), mod("Arcane Energize", 5), mod("Lone Mod", 5)],
  relics: [],
  prices: {
    prices: { "Axi A1 Relic": 5, "Axi A1 Relic (Radiant)": 20, "Condition Overload": 9, "Arcane Energize": 14, "Lone Mod": 4, Serration: 3, "Example Prime Barrel": 11 },
    max_rank_prices: { "Condition Overload": 60, "Arcane Energize": 300 },
  },
} as unknown as Bundle);

const NOW = Date.UTC(2026, 9, 20);
const sale = (name: string, rank: number | null, platinum: number, more: Partial<Sale> = {}): Sale => ({ at: NOW, item: name, rank, quantity: 1, platinum, ...more });

test("a relic's median is its refinement's, and none when that has no price or wasn't logged", () => {
  const relic = (subtype?: string) => saleMedian(m, index, sale("Axi A1 Relic", null, 20, subtype ? { subtype } : {}));
  assert.equal(relic("radiant"), 20);
  assert.equal(relic("intact"), 5);
  assert.equal(relic("flawless"), null);
  assert.equal(relic("exceptional"), null);
  assert.equal(relic(), null, "refinement not known: never the intact price");
  // The same before warframe.market's item list is in.
  assert.equal(saleMedian(m, none, sale("Axi A1 Relic", null, 20, { subtype: "radiant" })), 20);
  assert.equal(saleMedian(m, none, sale("Axi A1 Relic", null, 20)), null);
});

test("the maxed price at the maximum rank only; in between there is none", () => {
  for (const idx of [index, none]) {
    const of = (name: string, rank: number | null) => saleMedian(m, idx, sale(name, rank, 12));
    assert.equal(of("Condition Overload", 0), 9);
    assert.equal(of("Condition Overload", 3), null);
    assert.equal(of("Condition Overload", 4), null);
    assert.equal(of("Condition Overload", 5), 60);
    assert.equal(of("Arcane Energize", null), 14, "an arcane with no pips is unranked");
    assert.equal(of("Arcane Energize", 3), null);
    assert.equal(of("Arcane Energize", 5), 300);
    assert.equal(of("Lone Mod", 5), null, "maxed with no maxed price: never the unranked one");
    assert.equal(of("Nothing Known", 5), null, "a maximum rank nobody gave: not known to be maxed");
    assert.equal(of("Example Prime Barrel", null), 11);
  }
});

test("another variant than the one the daily price is for has none", () => {
  assert.equal(saleMedian(m, index, sale("Serration", 0, 3, { subtype: "regular" })), 3);
  assert.equal(saleMedian(m, index, sale("Serration", 0, 90, { subtype: "atragraph" })), null);
  assert.equal(saleMedian(m, none, sale("Serration", 0, 90, { subtype: "atragraph" })), null, "which variant is the first isn't known yet");
});

test("older sales: a kept median that was the intact relic's or the maxed copy's isn't shown", () => {
  assert.equal(saleMarket(m, index, sale("Axi A1 Relic", null, 20, { median: 5 })), null);
  assert.equal(saleMarket(m, index, sale("Condition Overload", 3, 12, { median: 60 })), null);
  assert.equal(saleMarket(m, index, sale("Arcane Energize", 3, 120, { median: 300 })), null);
  assert.equal(saleMarket(m, index, sale("Lone Mod", 5, 30, { median: 4 })), null, "may be the unranked price");
  // Kept while the sale had no rank, or while there was no maxed price: nearer the unranked price than
  // the maxed one, so today's maxed price stands in for it.
  assert.equal(saleMarket(m, index, sale("Condition Overload", 5, 58, { median: 9 })), 60);
  assert.equal(saleMarket(m, index, sale("Arcane Energize", 5, 290, { median: 20 })), 300);
  // The right ones stay as they were kept, not today's.
  assert.equal(saleMarket(m, index, sale("Condition Overload", 5, 70, { median: 75 })), 75);
  assert.equal(saleMarket(m, index, sale("Condition Overload", 0, 9, { median: 7 })), 7);
  assert.equal(saleMarket(m, index, sale("Example Prime Barrel", null, 9, { median: 8 })), 8);
  assert.equal(saleMarket(m, index, sale("Axi A1 Relic", null, 20, { median: 18, subtype: "radiant" })), 18);
  // None kept: today's.
  assert.equal(saleMarket(m, index, sale("Example Prime Barrel", null, 9)), 11);
});

test("the 30-day figure leaves out sales with no median, and counts them", () => {
  const sales = [
    sale("Axi A1 Relic", null, 20, { subtype: "radiant" }),
    sale("Axi A1 Relic", null, 10, { subtype: "flawless" }),
    sale("Condition Overload", 3, 12, { median: 60 }),
    sale("Arcane Energize", 5, 150, { quantity: 2 }),
  ];
  const r = monthVsMedian(sales, (s) => saleMarket(m, index, s));
  assert.deepEqual(r, { share: 320 / 620, under: 1, without: 2 });
  assert.deepEqual(monthVsMedian(sales.slice(1, 3), (s) => saleMarket(m, index, s)), { share: null, under: 0, without: 2 });
});

test("why a sale has no median is said truly", () => {
  assert.match(noMedianWhy(m, index, sale("Axi A1 Relic", null, 20)), /refinement wasn't logged/);
  assert.match(noMedianWhy(m, index, sale("Axi A1 Relic", null, 20, { subtype: "flawless" })), /No daily median for a flawless one/);
  assert.match(noMedianWhy(m, index, sale("Condition Overload", 3, 12)), /Rank 3 of 5.*unranked and maxed/);
  assert.match(noMedianWhy(m, index, sale("Nothing Known", null, 12)), /No daily median known/);
});

const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const listing = (id: string, itemId: string, platinum: number, quantity: number, subtype: string | null): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype, visible: true, updatedAt: null });
async function log(offered: TradeItem[], platinum: number, orders: MyOrder[]) {
  let sales: Sale[] = [];
  let listed = orders;
  const t: Trade = { uptime: 100, at: AT, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum };
  const io: TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x) => salesFromTrade(x, listed, index, m),
    orders: () => listed,
    sold: async (o, n) => {
      listed = listed.map((x) => (x.id === o.id ? { ...x, quantity: x.quantity - n } : x)).filter((x) => x.quantity > 0);
      return { quantity: n };
    },
    outcome: () => {},
    failed: (_k, e) => assert.fail(String(e)),
    now: () => AT * 1000 + 5000,
  };
  await markTrades([t], SESSION, io);
  return sales;
}
const relicLine = (name: string, count = 1): TradeItem => ({ name, rank: null, count });

test("a relic sold in a trade is logged with its refinement, listed or not, every copy", async () => {
  for (const r of ["Radiant", "Flawless", "Exceptional"]) {
    const kept = r.toLowerCase();
    const [marked] = await log([relicLine(`Axi A1 Relic [${r.toUpperCase()}]`)], 20, [listing("o", "axi", 20, 1, kept)]);
    assert.deepEqual([marked.item, marked.subtype, marked.unmarked], ["Axi A1 Relic", kept, undefined]);
    const [unlisted] = await log([relicLine(`Axi A1 Relic [${r}]`)], 20, []);
    assert.equal(unlisted.subtype, kept);
  }
  // 10p for three copies: two sales, at 3p and at 4p, both radiant.
  const split = await log([relicLine("Axi A1 Relic [Radiant]", 3)], 10, [listing("o", "axi", 3, 3, "radiant")]);
  assert.deepEqual(split.map((s) => [s.quantity, s.platinum, s.subtype]), [[2, 3, "radiant"], [1, 4, "radiant"]]);
  assert.equal(linePriced(sale("Axi A1 Relic", null, 3, { quantity: 2, subtype: "flawless" }), 1)[1].subtype, "flawless");
});

test("a refinement the log doesn't name is the matched listing's, else not known", async () => {
  const [matched] = await log([relicLine("Axi A1 Relic")], 5, [listing("o", "axi", 5, 1, null)]);
  assert.equal(matched.subtype, "intact", "a listing without one is intact");
  const [unmatched] = await log([relicLine("Axi A1 Relic")], 5, []);
  assert.equal("subtype" in unmatched, false);
  // Paid far from the listing's price: not that listing's copy, so not known either.
  const [far] = await log([relicLine("Axi A1 Relic")], 50, [listing("o", "axi", 5, 1, "intact")]);
  assert.equal("subtype" in far, false);
  const [mod0] = await log([{ name: "Condition Overload", rank: 0, count: 1 }], 9, []);
  assert.equal("subtype" in mod0, false, "nothing else gets one");
});

test("the saved log keeps the refinement and drops a damaged one; a filled-in rank drops the unranked median", () => {
  const whole = sale("Axi A1 Relic", null, 20, { subtype: "radiant" });
  assert.deepEqual(salesOf([whole]), [whole]);
  for (const bad of [5, null, {}, ""]) assert.equal("subtype" in salesOf([{ ...whole, subtype: bad }])[0], false);
  const [s] = ranksFilled([sale("Arcane Energize", null, 300, { trade: "k", median: 14 })], "k", [{ name: "Arcane Energize", rank: 5 }], () => undefined);
  assert.equal(s.rank, 5);
  assert.equal("median" in s, false);
});

test("the export has the refinement, and leaves out a median that wasn't for what was sold", () => {
  const sales = [sale("Axi A1 Relic", null, 20, { median: 5 }), sale("Axi A1 Relic", null, 20, { at: NOW + 1000, median: 18, subtype: "radiant" })];
  const rows = salesCsv(sales, (s) => (s.median != null && saleMarket(m, index, s) === s.median ? s.median : null)).trim().split("\n");
  assert.match(rows[0], /,median_then,source,variant$/);
  assert.match(rows[1], /,20,20,,by hand,$/);
  assert.match(rows[2], /,20,20,18,by hand,radiant$/);
});

test("Sales and the median kept with a new sale use that one rule", () => {
  const app = readFileSync("src/App.svelte", "utf8");
  const page = readFileSync("src/lib/tabs/Sales.svelte", "utf8");
  assert.match(app, /saleMedian\(m, index, s\)/);
  assert.match(page, /saleMarket\(model, mkt\.index, \{ \.\.\.s, item: itemOf\(s\) \}\)/);
  assert.match(page, /monthVsMedian\(month, market\)/);
  assert.doesNotMatch(page, /any rank above 0|Every sale near/);
});
