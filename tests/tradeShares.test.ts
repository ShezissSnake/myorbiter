// A trade's sales add up to the platinum received: each copy is logged at whole platinum, the
// platinum left over by rounding going to some copies as one more each. Sales' totals and its CSV
// (both sum quantity × platinum) then agree with Stats, which counts the trade's own platIn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linePriced, markTrades, salesFromTrade, shareOut, type TradeMarking } from "../src/lib/core/trades";
import { salesCsv } from "../src/lib/core/exportCsv";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import type { Trade } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";

const items: MarketItem[] = [
  { id: "fb", slug: "forma_blueprint", gameRef: "/F/Forma", name: "Forma Blueprint", maxRank: null, subtypes: null, tags: [] },
  { id: "gp", slug: "gauss_prime_neuroptics_blueprint", gameRef: "/G/Neuro", name: "Gauss Prime Neuroptics Blueprint", maxRank: null, subtypes: null, tags: ["prime"] },
  { id: "ex", slug: "example_part", gameRef: "/E/Part", name: "Example Part", maxRank: null, subtypes: null, tags: [] },
];
const order = (id: string, itemId: string, platinum: number, quantity = 5): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible: true, updatedAt: null });
const trade = (offered: Trade["offered"], platinum: number, uptime = 100): Trade => ({ uptime, at: 1_792_500_000 + uptime, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum });
const total = (sales: Sale[]) => sales.reduce((n, s) => n + s.quantity * s.platinum, 0);
/** The CSV's platinum_total column, summed. */
const csvTotal = (sales: Sale[]) =>
  salesCsv(sales)
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .reduce((n, line) => n + Number(line.split(",")[5]), 0);

test("shareOut: whole platinum that adds up to the total, the remainder to the largest remainders", () => {
  assert.deepEqual(shareOut(10, [1, 1, 1]), [4, 3, 3]);
  assert.deepEqual(shareOut(5, [1, 1]), [3, 2]);
  assert.deepEqual(shareOut(25, [10, 20]), [8, 17]);
  assert.deepEqual(shareOut(7, [0, 0]), [4, 3], "no weights: evenly");
  for (const [t, w] of [[100, [3]], [99, [7, 11, 13]], [1, [1, 1, 1]]] as [number, number[]][]) assert.equal(shareOut(t, w).reduce((a, b) => a + b, 0), t);
});

test("3 copies for 10p are logged as 10p (3p, 3p and 4p), not 9p", () => {
  const [s] = salesFromTrade(trade([{ name: "Forma Blueprint", rank: null, count: 3 }], 10), [], indexItems(items))!;
  assert.equal(s.platinumEach, 3);
  assert.equal(s.extra, 1);
  const sale: Sale = { at: 1, item: s.name, rank: null, quantity: 3, platinum: s.platinumEach, trade: "x|1" };
  const priced = linePriced(sale, s.extra);
  assert.deepEqual(priced.map((x) => [x.quantity, x.platinum]), [[2, 3], [1, 4]]);
  assert.equal(total(priced), 10);
  assert.deepEqual(linePriced({ ...sale, quantity: 1 }, 1).map((x) => [x.quantity, x.platinum]), [[1, 4]], "every copy at one more: one sale");
  assert.deepEqual(linePriced(sale, 0), [sale]);
});

test("a trade's logged sales, Sales' total, the CSV and Stats' platIn agree", async () => {
  const orders = [order("g", "gp", 45), order("e", "ex", 20)];
  const index = indexItems(items);
  const trades = [
    trade([{ name: "Forma Blueprint", rank: null, count: 3 }], 10, 100),
    trade([{ name: "Forma Blueprint", rank: null, count: 1 }, { name: "Example Part", rank: null, count: 1 }], 5, 200),
    trade([{ name: "Gauss Prime Neuroptics Blueprint", rank: null, count: 2 }, { name: "Example Part", rank: null, count: 1 }], 101, 300),
  ];
  let sales: Sale[] = [];
  const io: TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (t) => salesFromTrade(t, orders, index),
    orders: () => orders,
    sold: async (_o, n) => ({ quantity: n }),
    outcome: () => {},
    failed: () => {},
    now: () => 1_792_500_400_000,
  };
  await markTrades(trades, 1_792_500_000, io);
  for (const t of trades) {
    const mine = sales.filter((s) => s.trade?.endsWith(`|${t.uptime}`));
    assert.equal(total(mine), t.platinum_received, `trade ${t.uptime}: Stats' platIn`);
  }
  const received = trades.reduce((n, t) => n + t.platinum_received, 0);
  assert.equal(total(sales), received, "Sales' totals");
  assert.equal(csvTotal(sales), received, "the CSV");
  assert.ok(sales.every((s) => Number.isInteger(s.platinum)), "whole platinum each");
  // The listings marked: Example Part in the second trade, 2 Gauss and Example Part in the third,
  // each once, whatever the split into sales.
  assert.equal(sales.reduce((n, s) => n + (s.lowered?.count ?? 0), 0), 4);
  // Handled again (its key lost): nothing more is logged.
  const before = sales.length;
  await markTrades(trades, 1_792_500_000, io);
  assert.equal(sales.length, before);
});

test("Import: a trade's line logged as two sales takes its one closed order, and a website sale of 1 is still added", async () => {
  const { importClosed } = await import("../src/lib/core/closedOrders");
  const at = Date.UTC(2026, 11, 1, 12);
  const key = "1792500000|100";
  // 3 copies for 10p: 2 × 3p and 1 × 4p, from one close of 3 copies.
  const logged: Sale[] = [
    { at, item: "Forma Blueprint", rank: null, quantity: 2, platinum: 3, trade: key, lowered: { listing: "l1", count: 3, at } },
    { at, item: "Forma Blueprint", rank: null, quantity: 1, platinum: 4, trade: key },
  ];
  const close = (id: string, quantity: number, platinum: number, t: number) => ({ id, kind: "sell", slug: "forma_blueprint", name: "Forma Blueprint", rank: null, quantity, platinum, closedAt: new Date(t).toISOString() });
  // The trade's own close (3 copies), and a sale of 1 marked sold on the website an hour later.
  const r = importClosed(logged, [close("c-trade", 3, 3, at + 5_000), close("c-site", 1, 9, at + 3_600_000)]);
  assert.equal(r.matched, 1, "the trade's close matches the two sales together");
  assert.equal(r.added, 1, "the website's sale of 1 is added, not taken by the 1-copy sale");
  assert.deepEqual(r.sales.filter((s) => s.trade === key).map((s) => s.wfm), ["c-trade", "c-trade"]);
  assert.equal(r.fresh[0].wfm, "c-site");
  // Imported again: nothing more.
  const again = importClosed(r.sales, [close("c-trade", 3, 3, at + 5_000), close("c-site", 1, 9, at + 3_600_000)]);
  assert.deepEqual([again.added, again.matched], [0, 0]);
});
