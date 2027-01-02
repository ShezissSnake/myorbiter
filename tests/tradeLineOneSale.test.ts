// A trade's line whose copies don't share a whole price is saved as two records, some copies one
// platinum dearer (linePriced), and is still one sale: Sales' Best sale adds a trade's records of
// one item, rank and refinement up before it compares, its comparison with the daily price counts
// them as one sale, and Copy recent trades says the two records under the one marking. The saved
// log, Sales' totals and the CSV stay as they are. The items, prices and trades are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "../src/lib/core/trades";
import { matchOf } from "../src/lib/core/recentTrades";
import { salesCsv } from "../src/lib/core/exportCsv";
import { indexItems, monthVsMedian, underDaily, type MarketItem, type MyOrder } from "../src/lib/core/market";
import type { Trade } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";

const items: MarketItem[] = [
  { id: "ex", slug: "example_part", gameRef: "/E/Part", name: "Example Part", maxRank: null, subtypes: null, tags: [] },
  { id: "ot", slug: "other_part", gameRef: "/O/Part", name: "Other Part", maxRank: null, subtypes: null, tags: [] },
];
const SESSION = 1_792_500_000;
const KEY = `${SESSION}|100`;
const AT = (SESSION + 100) * 1000;
const LISTING: MyOrder = { id: "L1", itemId: "ex", type: "sell", platinum: 33, quantity: 3, rank: null, subtype: null, visible: true, updatedAt: null };
const GIVEN = { name: "Example Part", rank: null, count: 3 };
const total = (sales: Sale[]) => sales.reduce((n, s) => n + s.quantity * s.platinum, 0);
/** The CSV's platinum_total column, summed. */
const csvTotal = (sales: Sale[]) =>
  salesCsv(sales)
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .reduce((n, line) => n + Number(line.split(",")[5]), 0);

/**
 * 3 Example Part sold in one trade for 100p, after an older sale of 80p logged by hand: the log as
 * the trade's marking saves it. `sold`: what warframe.market answers to the marking.
 */
async function logged(orders: MyOrder[] = [LISTING], sold: T.TradeMarking["sold"] = async (_o, n) => ({ quantity: n })): Promise<Sale[]> {
  const index = indexItems(items);
  const t: Trade = { uptime: 100, at: SESSION + 100, partner: "ExampleBuyer", offered: [{ name: "Example Part", rank: null, count: 3 }], received: [], platinum_offered: 0, platinum_received: 100 };
  let sales: Sale[] = [{ at: AT - 86_400_000, item: "Other Part", rank: null, quantity: 1, platinum: 80 }];
  const io: T.TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x) => T.salesFromTrade(x, orders, index),
    orders: () => orders,
    sold,
    outcome: () => {},
    failed: () => {},
    now: () => AT + 400_000,
  };
  await T.markTrades([t], SESSION, io);
  return sales;
}
const saved = (sales: Sale[]) => sales.map((s) => [s.item, s.quantity, s.platinum]);

test("3 copies sold in one trade for 100p are Best sale, over an older sale of 80p", async () => {
  const sales = await logged();
  // As saved: 2 at 33p with the marking, 1 at 34p, then the older sale.
  assert.deepEqual(sales.map((s) => [s.item, s.quantity, s.platinum, s.lowered?.count ?? null]), [["Example Part", 2, 33, 3], ["Example Part", 1, 34, null], ["Other Part", 1, 80, null]]);
  const before = structuredClone(sales);
  assert.deepEqual(T.bestSale(sales), { at: AT, item: "Example Part", quantity: 3, platinum: 100, each: null });
  // Reading only: the saved log, Sales' totals and the CSV are what they were.
  assert.deepEqual(sales, before);
  assert.equal(total(sales), 180);
  assert.equal(csvTotal(sales), 180);
});

test("Best sale counts one item of a trade once, and everything else as it is saved", () => {
  const sale = (item: string, quantity: number, platinum: number, over: Partial<Sale> = {}): Sale => ({ at: 5, item, rank: null, quantity, platinum, ...over });
  assert.equal(T.bestSale([]), null);
  // One record, or copies at one price: what a copy went for is kept, for the tape's words.
  assert.deepEqual(T.bestSale([sale("Example Part", 2, 40, { trade: "s|1" })]), { at: 5, item: "Example Part", quantity: 2, platinum: 80, each: 40 });
  // A copy logged by hand around the trade keeps a record of its own, with the trade's key: the first record's time is the sale's.
  assert.deepEqual(T.bestSale([sale("Example Part", 1, 40, { trade: "s|1" }), sale("Example Part", 2, 40, { trade: "s|1", at: 4 })]), { at: 5, item: "Example Part", quantity: 3, platinum: 120, each: 40 });
  // Two items of one trade are two sales, as are a maxed and an unranked copy, and another trade's.
  const apart = [sale("Example Part", 1, 50, { trade: "s|1" }), sale("Other Part", 1, 50, { trade: "s|1" }), sale("Example Mod", 1, 50, { trade: "s|2", rank: 5 }), sale("Example Mod", 1, 50, { trade: "s|2", rank: 0 }), sale("Example Part", 1, 50, { trade: "s|3" })];
  assert.deepEqual(T.bestSale(apart), { at: 5, item: "Example Part", quantity: 1, platinum: 50, each: 50 }, "the first of equal ones, as before");
  // So are two refinements of one relic (loggedForTrade); one refinement's two records are one sale.
  const relics = [sale("Axi A1 Relic", 2, 20, { trade: "s|6", subtype: "radiant" }), sale("Axi A1 Relic", 1, 21, { trade: "s|6", subtype: "radiant" }), sale("Axi A1 Relic", 1, 10, { trade: "s|6", subtype: "intact" })];
  assert.deepEqual(T.bestSale(relics), { at: 5, item: "Axi A1 Relic", quantity: 3, platinum: 61, each: null });
  // Sales logged by hand belong to no trade: two alike are two sales.
  assert.deepEqual(T.bestSale([sale("Example Part", 1, 50), sale("Example Part", 1, 50), sale("Other Part", 1, 60)]), { at: 5, item: "Other Part", quantity: 1, platinum: 60, each: 60 });
  // A line with no rank and one logged at rank 0 are the same copy (sameSaleItem).
  assert.deepEqual(T.bestSale([sale("Example Arcane", 1, 30, { trade: "s|4", rank: 0 }), sale("Example Arcane", 1, 31, { trade: "s|4" }), sale("Other Part", 1, 60)]), { at: 5, item: "Example Arcane", quantity: 2, platinum: 61, each: null });
  // The records of one trade need not lie side by side in the log.
  assert.deepEqual(T.bestSale([sale("Example Part", 2, 33, { trade: "s|5" }), sale("Other Part", 1, 80), sale("Example Part", 1, 34, { trade: "s|5" })]), { at: 5, item: "Example Part", quantity: 3, platinum: 100, each: null });
});

test("Sales' tape takes its best sale from bestSale, and names a price each only when the copies share one", () => {
  const page = readFileSync(new URL("../src/lib/tabs/Sales.svelte", import.meta.url), "utf8");
  assert.ok(!/\.quantity \* \w+\.platinum > /.test(page), "no record is compared by itself");
  assert.ok(page.includes('const best = $derived.by(whileShown("sales", () => bestSale(sales)));'), "Best sale is bestSale's");
  assert.ok(page.includes("value: best.platinum,"), "its platinum is the whole sale's");
  assert.ok(page.includes("best.each != null ? `${best.quantity} × ${best.each}p for ` : `${best.quantity} × `"), "a price each only when the copies share one");
});

test("3 copies sold in one trade under 80% of the daily price are one sale under it", async () => {
  const sales = await logged();
  assert.deepEqual(saved(sales).slice(0, 2), [["Example Part", 2, 33], ["Example Part", 1, 34]]);
  const daily = (s: Sale) => (s.item === "Example Part" ? 50 : 80);
  assert.deepEqual(monthVsMedian(sales, daily), { share: 180 / 230, under: 1, without: 0 });
  // With no daily price, the trade is one sale left out.
  assert.deepEqual(monthVsMedian(sales, (s) => (s.item === "Example Part" ? null : 80)), { share: 1, under: 0, without: 1 });
});

test("the comparison with the daily price judges a trade's sale whole, and every other sale by itself", () => {
  const sale = (item: string, quantity: number, platinum: number, over: Partial<Sale> = {}): Sale => ({ at: 5, item, rank: null, quantity, platinum, ...over });
  const counts = (sales: Sale[], daily: (s: Sale) => number | null) => {
    const { under, without } = monthVsMedian(sales, daily);
    return { under, without };
  };
  // 119p for 3 copies at a daily 50p is 79%, though one record alone is at 80%; at a daily 49p it is 81%.
  const near = [sale("Example Part", 1, 39, { trade: "s|1" }), sale("Example Part", 2, 40, { trade: "s|1" })];
  assert.deepEqual(counts(near, () => 50), { under: 1, without: 0 });
  assert.deepEqual(counts(near, () => 49), { under: 0, without: 0 });
  // 799p for 20 copies at a daily 49.9p is just over 80%, though the record of one copy is under it.
  assert.deepEqual(counts([sale("Example Part", 1, 39, { trade: "s|1" }), sale("Example Part", 19, 40, { trade: "s|1" })], () => 49.9), { under: 0, without: 0 });
  // Another item, rank, refinement or trade is a sale of its own, as is each one logged by hand.
  const apart = [
    sale("Example Part", 1, 10, { trade: "s|1" }),
    sale("Other Part", 1, 10, { trade: "s|1" }),
    sale("Example Part", 1, 10, { trade: "s|2" }),
    sale("Example Mod", 1, 10, { trade: "s|3", rank: 5 }),
    sale("Example Mod", 1, 10, { trade: "s|3", rank: 0 }),
    sale("Axi A1 Relic", 1, 10, { trade: "s|4", subtype: "radiant" }),
    sale("Axi A1 Relic", 1, 10, { trade: "s|4", subtype: "intact" }),
    sale("Example Part", 1, 10),
    sale("Example Part", 1, 10),
  ];
  assert.deepEqual(counts(apart, () => 50), { under: 9, without: 0 });
  assert.deepEqual(counts(apart, () => null), { under: 0, without: 9 });
  // A daily price for some of the copies only: the sale is judged on those, and isn't said to be left out.
  const some = [sale("Example Part", 2, 33, { trade: "s|1", median: 50 }), sale("Example Part", 1, 34, { trade: "s|1" })];
  for (const s of [some, [...some].reverse()]) assert.deepEqual(monthVsMedian(s, (x) => x.median ?? null), { share: 66 / 100, under: 1, without: 0 });
});

test("Copy recent trades says both records of one line under its marking", async () => {
  // Marked sold on its listing.
  const sales = await logged();
  assert.equal(matchOf(GIVEN, KEY, sales, []), "logged as 2 × Example Part at 33p and 1 × Example Part at 34p, listing L1 marked sold (3)");
  // The listing the marking tried, with no answer that says it was lowered.
  const unanswered = await logged([LISTING], async () => null);
  assert.deepEqual(saved(unanswered).slice(0, 2), [["Example Part", 2, 33], ["Example Part", 1, 34]]);
  assert.equal(matchOf(GIVEN, KEY, unanswered, []), "logged as 2 × Example Part at 33p and 1 × Example Part at 34p, listing L1 not marked (3)");
  // A line that wasn't listed.
  const unlisted = await logged([]);
  assert.deepEqual(saved(unlisted).slice(0, 2), [["Example Part", 2, 33], ["Example Part", 1, 34]]);
  assert.equal(matchOf(GIVEN, KEY, unlisted, []), "logged as 2 × Example Part at 33p and 1 × Example Part at 34p, no sure listing not marked (3)");
  // Records with no marking at all (an older log's).
  const plain = sales.map((s) => ({ ...s, lowered: undefined })) as Sale[];
  assert.equal(matchOf(GIVEN, KEY, plain, []), "logged as 2 × Example Part at 33p and 1 × Example Part at 34p, no listing marked");
  // Whichever of the two comes first in the log: the dearer copies are said second.
  assert.equal(matchOf(GIVEN, KEY, [sales[1], sales[0], sales[2]], []), "logged as 2 × Example Part at 33p and 1 × Example Part at 34p, listing L1 marked sold (3)");
});

test("Copy recent trades keeps every other record of the trade by itself, and drops none", () => {
  const key = "1791918527|3127.384";
  const rec = (item: string, platinum: number, over: Partial<Sale> = {}): Sale => ({ at: 0, item, rank: null, quantity: 1, platinum, trade: key, ...over });
  const given = (name: string, count = 2) => ({ name, rank: null, count });
  // Two refinements of one relic are two lines.
  const relics = [rec("Axi A1 Relic", 60, { subtype: "radiant", lowered: { listing: "rad-1", count: 1, at: 0 } }), rec("Axi A1 Relic", 61, { subtype: "intact" })];
  assert.equal(matchOf(given("Axi A1 Relic [Radiant]", 1), key, relics, []), "logged as 1 × Axi A1 Relic at 60p, listing rad-1 marked sold (1); logged as 1 × Axi A1 Relic at 61p, no listing marked");
  // Two records with a marking each.
  const both = [rec("Example Part", 40, { lowered: { listing: "a-1", count: 1, at: 0 } }), rec("Example Part", 41, { unmarked: { listing: null, count: 1, at: 0 } })];
  assert.equal(matchOf(given("Example Part"), key, both, []), "logged as 1 × Example Part at 40p, listing a-1 marked sold (1); logged as 1 × Example Part at 41p, no sure listing not marked (1)");
  // A copy logged by hand that the trade took: another time, and a price of its own.
  const hand = [rec("Example Part", 40, { lowered: { listing: "a-1", count: 1, at: 0 } }), rec("Example Part", 41, { at: -60_000 }), rec("Example Part", 45)];
  assert.equal(matchOf(given("Example Part", 3), key, hand, []), "logged as 1 × Example Part at 40p, listing a-1 marked sold (1); logged as 1 × Example Part at 41p, no listing marked; logged as 1 × Example Part at 45p, no listing marked");
  // A mod's maxed copy and its unranked one.
  const ranks = [rec("Example Mod", 40, { rank: 5, lowered: { listing: "m-1", count: 1, at: 0 } }), rec("Example Mod", 41, { rank: 0 })];
  assert.equal(matchOf({ name: "Example Mod", rank: 5, count: 1 }, key, ranks, []), "logged as 1 × Example Mod at 40p, listing m-1 marked sold (1); logged as 1 × Example Mod at 41p, no listing marked");
  // Three prices in a row: the first two are one line, the third is said by itself.
  const three = [rec("Example Part", 33), rec("Example Part", 34), rec("Example Part", 35)];
  assert.equal(matchOf(given("Example Part", 3), key, three, []), "logged as 1 × Example Part at 33p and 1 × Example Part at 34p, no listing marked; logged as 1 × Example Part at 35p, no listing marked");
  // A set's sale taken from its parts in two records (soldMarks.ts › takeAs) reads as one, too.
  const set = [rec("Example Prime Set", 33, { lowered: { listing: "set-1", count: 2, at: 0 } }), rec("Example Prime Set", 34)];
  assert.equal(matchOf(given("Example Prime Chassis Blueprint"), key, set, []), "logged as part of 1 × Example Prime Set at 33p and 1 × Example Prime Set at 34p, listing set-1 marked sold (2)");
});

test("a row of the log is marked under only when its whole sale is, so the log and the band agree", () => {
  const sale = (quantity: number, platinum: number, over: Partial<Sale> = {}): Sale => ({ at: 5, item: "Example Part", rank: null, quantity, platinum, ...over });
  const marked = (sales: Sale[], daily: (s: Sale) => number | null) => sales.map(underDaily(sales, daily));
  // 6 copies for 53p at a daily 11p: 80.3% as a whole, 8p alone 73%.
  const six = [sale(1, 8, { trade: "s|1" }), sale(5, 9, { trade: "s|1" })];
  assert.equal(monthVsMedian(six, () => 11).under, 0);
  assert.deepEqual(marked(six, () => 11), [false, false]);
  // 119p for 3 at a daily 50p is 79%: the 39p copy is under, and the two at 80% aren't.
  const near = [sale(1, 39, { trade: "s|1" }), sale(2, 40, { trade: "s|1" })];
  assert.equal(monthVsMedian(near, () => 50).under, 1);
  assert.deepEqual(marked(near, () => 50), [true, false]);
  // Any other sale by itself: two by hand alike, another trade's, one with no daily price.
  const apart = [sale(1, 8), sale(5, 9), sale(1, 8, { trade: "s|2" }), sale(5, 9, { trade: "s|3" })];
  assert.deepEqual(marked(apart, () => 11), [true, false, true, false]);
  assert.deepEqual(marked(apart, () => null), [false, false, false, false]);
  const page = readFileSync(new URL("../src/lib/tabs/Sales.svelte", import.meta.url), "utf8");
  assert.ok(page.includes("class:under={under(s)}"), "the log's mark is underDaily's");
});
