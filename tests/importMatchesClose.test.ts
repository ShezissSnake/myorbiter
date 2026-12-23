import { test } from "node:test";
import assert from "node:assert/strict";
import { importClosed, type ClosedOrder } from "../src/lib/core/closedOrders";
import { linePriced } from "../src/lib/core/trades";
import { tradeLineSale } from "../src/lib/core/soldMarks";
import type { Sale } from "../src/lib/backend";

// Import matches each closed order to the unstamped records it covers: a whole trade line logged
// as two records (linePriced) whose copies add up to the order first, then single records.

const H = 3_600_000;
const AT = Date.UTC(2026, 11, 1, 12);
const KEY = "1796126400|100";
const close = (id: string, name: string, quantity: number, platinum: number, t: number): ClosedOrder => ({ id, kind: "sell", slug: name.toLowerCase().replace(/ /g, "_"), name, rank: null, quantity, platinum, closedAt: new Date(t).toISOString() });

/** A trade line as markTrades logs it: `left` copies at `each`, `extra` of them a platinum more, `marked` closed by the trade. */
const line = (name: string, subtype: string | null, left: number, each: number, extra: number, marked: number, listing: string): Sale[] =>
  linePriced(tradeLineSale({ at: AT, name, rank: null, subtype, left, platinumEach: each, key: KEY, order: { id: listing }, marked, now: AT + 2_000 }), extra);

test("(a) a line of 3 for 10p (2 × 3p and 1 × 4p) takes the trade's close of 3, and a website sale of 1 is added", () => {
  const logged = line("Forma Blueprint", null, 3, 3, 1, 3, "l1");
  assert.deepEqual(logged.map((s) => [s.quantity, s.platinum]), [[2, 3], [1, 4]], "the line is logged as two records");
  const trade = close("c-trade", "Forma Blueprint", 3, 3, AT + 5_000);
  const site = close("c-site", "Forma Blueprint", 1, 9, AT + H);
  for (const closed of [[trade, site], [site, trade]]) {
    const r = importClosed(logged, closed);
    assert.equal(r.matched, 1, "the trade's close matches its two records together");
    assert.equal(r.added, 1, "the website sale of 1 is added, not taken by the 1-copy record");
    assert.deepEqual(r.sales.filter((s) => s.trade === KEY).map((s) => s.wfm), ["c-trade", "c-trade"]);
    assert.equal(r.fresh.length, 1);
    assert.deepEqual(r.fresh[0], { at: AT + H, item: "Forma Blueprint", rank: null, quantity: 1, platinum: 9, wfm: "c-site" });
    const again = importClosed(r.sales, closed);
    assert.deepEqual([again.added, again.matched], [0, 0], "importing again changes nothing");
  }
});

test("(b) two refinements of one relic in one trade: each close takes its own record, and the second adds no sale", () => {
  const logged = [...line("Axi A1 Relic", "intact", 1, 5, 0, 1, "l-intact"), ...line("Axi A1 Relic", "radiant", 1, 5, 0, 1, "l-radiant")];
  assert.deepEqual(logged.map((s) => [s.item, s.rank, s.at, s.trade]), [["Axi A1 Relic", null, AT, KEY], ["Axi A1 Relic", null, AT, KEY]], "one trade's two lines share item, rank and time");
  const closed = [close("c1", "Axi A1 Relic", 1, 5, AT + 4_000), close("c2", "Axi A1 Relic", 1, 5, AT + 5_000)];
  const r = importClosed(logged, closed);
  assert.deepEqual([r.added, r.matched], [0, 2]);
  assert.deepEqual(r.sales.map((s) => s.wfm).sort(), ["c1", "c2"], "each record carries its own close");
  const again = importClosed(r.sales, closed);
  assert.deepEqual([again.added, again.matched], [0, 0]);
});

test("(c) a line of 3 for 10p closed as 2 then 1: each close takes the record of its copies, in one import or two", () => {
  // The marking closed 2 (the listing held 2); the last copy went later, by "that sale" or Try again.
  const logged = line("Forma Blueprint", null, 3, 3, 1, 2, "l1");
  assert.deepEqual(logged.map((s) => [s.quantity, s.platinum]), [[2, 3], [1, 4]]);
  const two = close("c-2", "Forma Blueprint", 2, 3, AT + 5_000);
  const one = close("c-1", "Forma Blueprint", 1, 4, AT + 20 * 60_000);
  const want = (sales: Sale[]) => assert.deepEqual(sales.map((s) => [s.quantity, s.wfm]), [[2, "c-2"], [1, "c-1"]]);

  const r = importClosed(logged, [one, two]);
  assert.deepEqual([r.added, r.matched], [0, 2], "one import of both closes adds nothing");
  want(r.sales);
  assert.deepEqual([importClosed(r.sales, [one, two]).added, importClosed(r.sales, [one, two]).matched], [0, 0]);

  // Two imports: the close of 2 first (the profile listed only it), then both.
  const first = importClosed(logged, [two]);
  assert.deepEqual([first.added, first.matched], [0, 1]);
  const second = importClosed(first.sales, [one, two]);
  assert.deepEqual([second.added, second.matched], [0, 1], "the later close of 1 takes the 1-copy record");
  want(second.sales);
  const third = importClosed(second.sales, [one, two]);
  assert.deepEqual([third.added, third.matched], [0, 0]);
});
