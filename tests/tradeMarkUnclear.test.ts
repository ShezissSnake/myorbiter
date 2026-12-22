// A trade's marking that ends with no clear answer (a timeout, a server error) may have gone
// through on warframe.market: it is recorded as unclear, never as plainly still listed, and "Yes,
// that sale" reads the listing again before it sends anything. A marking still on its way when
// MyOrbiter stops is the same at the next start. Each of these only ever sends fewer closes than
// before. Nothing reaches warframe.market: `sold`, `read` and `close` are stand-ins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markTrades, type TradeMarking, type TradeSale } from "../src/lib/core/trades";
import { markTradeSale, pendingAtStart, soldQuestion, unclearWent } from "../src/lib/core/soldMarks";
import { salesOf } from "../src/lib/core/saleLog";
import { saleNotice } from "../src/lib/core/saleNotice";
import type { MyOrder } from "../src/lib/core/market";
import type { Trade } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";
import type { SoldLine } from "../src/lib/core/saleNotice";

const SESSION = 1_792_500_000;
const T = (SESSION + 600) * 1000;
const listing = (quantity = 3): MyOrder => ({ id: "la", itemId: "a", type: "sell", platinum: 20, quantity, rank: null, subtype: null, visible: true, updatedAt: null });
const trade: Trade = { uptime: 100, at: SESSION + 100, partner: "ExampleBuyer", offered: [{ name: "Example Alpha", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: 20 };
const L = { id: "la", name: "Example Alpha", rank: null, subtype: null };

/** One trade marked against listing ×3, with `sold` answering as given. */
async function mark(answer: (failed: (why: string) => void) => Promise<{ quantity: number } | null>) {
  let sales: Sale[] = [];
  let orders = [listing()];
  const lines = new Map<string, SoldLine[] | null>();
  const io: TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (t): TradeSale[] => t.offered.map((x) => ({ name: x.name, rank: null, count: 1, subtype: null, platinumEach: 20, order: orders[0] })),
    orders: () => orders,
    sold: (_o, _n, failed) => answer((why) => failed?.(why)),
    outcome: (k, l) => void lines.set(k, l),
    failed: () => {},
    now: () => T,
  };
  await markTrades([trade], SESSION, io);
  return { sales: () => sales, setSales: (s: Sale[]) => (sales = s), orders: () => orders, setOrders: (o: MyOrder[]) => (orders = o), lines };
}

test("a trade's marking that timed out is unclear, not 'still listed'; one refused stays 'still listed'", async () => {
  const timedOut = await mark(async (failed) => (failed("warframe.market is unreachable: operation timed out"), null));
  const s = timedOut.sales()[0];
  assert.equal(s.unmarked?.listing, "la");
  assert.deepEqual(s.unmarked?.unclear, { from: 3, at: T }, "the listing's copies as the close went");
  assert.equal(s.unmarked?.pending, undefined, "answered: no longer pending");
  assert.deepEqual([...timedOut.lines.values()][0]?.map((x) => x.outcome), ["unclear"]);
  assert.match(saleNotice(trade, [...timedOut.lines.values()][0]).body, /may or may not be marked sold/);
  const server = await mark(async (failed) => (failed("warframe.market rejected the request: 502 Bad Gateway"), null));
  assert.ok(server.sales()[0].unmarked?.unclear, "a server error is unclear too");
  const refused = await mark(async (failed) => (failed("warframe.market rejected the request: 403 Forbidden"), null));
  assert.equal(refused.sales()[0].unmarked?.unclear, undefined);
  assert.deepEqual([...refused.lines.values()][0]?.map((x) => x.outcome), ["still listed"]);
  const thrown = await mark(async () => {
    throw new Error("something odd");
  });
  assert.ok(thrown.sales()[0].unmarked?.unclear, "a throw says nothing: unclear");
});

test("'Yes, that sale' after an unclear marking that went through reads the listing and sends nothing", async () => {
  const m = await mark(async (failed) => (failed("warframe.market is unreachable: operation timed out"), null));
  // warframe.market did close the copy: the next read shows ×2.
  m.setOrders([listing(2)]);
  const q = soldQuestion(L, m.sales(), [], T + 60_000);
  assert.equal(q?.unmarked?.unclear, true, "the question says it may have gone through");
  const steps: string[] = [];
  const words = { working: "", done: "" };
  await markTradeSale(L, 1, words, {
    sales: m.sales,
    setSales: m.setSales,
    out: new Set(),
    now: () => T + 60_000,
    read: async () => void steps.push("read"),
    orders: m.orders,
    close: async () => (steps.push("close"), null),
  });
  assert.deepEqual(steps, ["read"], "read first, and no close: the copy went already");
  const s = m.sales()[0];
  assert.equal(s.unmarked, undefined);
  assert.deepEqual(s.lowered, { listing: "la", count: 1, at: T + 60_000 });
  assert.match(words.done, /shows 1 gone already/);
});

test("'Yes, that sale' after an unclear marking that didn't go through reads, then sends it once", async () => {
  const m = await mark(async (failed) => (failed("warframe.market is unreachable: operation timed out"), null));
  // Still ×3 on the read: it didn't go through.
  const steps: string[] = [];
  await markTradeSale(L, 1, { working: "", done: "" }, {
    sales: m.sales,
    setSales: m.setSales,
    out: new Set(),
    now: () => T + 60_000,
    read: async () => void steps.push("read"),
    orders: m.orders,
    close: async (n) => (steps.push(`close ${n}`), { quantity: n }),
  });
  assert.deepEqual(steps, ["read", "close 1"]);
  assert.equal(m.sales()[0].lowered?.count, 1);
  // Without a read to wait for, nothing is sent at all.
  const again = await mark(async (failed) => (failed("warframe.market is unreachable: operation timed out"), null));
  let closes = 0;
  await assert.rejects(markTradeSale(L, 1, { working: "", done: "" }, { sales: again.sales, setSales: again.setSales, out: new Set(), now: () => T, close: async (n) => (closes++, { quantity: n }) }));
  assert.equal(closes, 0);
});

test("the read's fall: copies other trades marked since are theirs; a record with no measure sends nothing", () => {
  const unclear = (trade: string, from: number, at: number): Sale => ({ at, item: "Example Alpha", rank: null, quantity: 1, platinum: 20, trade, unmarked: { listing: "la", count: 1, at, unclear: { from, at } } });
  const marked: Sale = { at: T + 10, item: "Example Alpha", rank: null, quantity: 1, platinum: 20, trade: "x|2", lowered: { listing: "la", count: 1, at: T + 10 } };
  // 5 when the unclear close went, another trade marked 1 since, 4 now: the unclear one didn't go.
  assert.equal(unclearWent(L, [unclear("x|1", 5, T), marked], [{ id: "la", quantity: 4 }], T + 60_000), 0);
  assert.equal(unclearWent(L, [unclear("x|1", 5, T), marked], [{ id: "la", quantity: 3 }], T + 60_000), 1);
  assert.equal(unclearWent(L, [unclear("x|1", 0, T)], [{ id: "la", quantity: 3 }], T + 60_000), null);
});

test("a marking cut by a quit: pending in the saved sales, told and unclear at the next start", async () => {
  let saved: Sale[] = [];
  let answer: () => void = () => {};
  const io: TradeMarking = {
    sales: () => saved,
    setSales: (s) => (saved = s),
    seen: () => {},
    salesOf: (t): TradeSale[] => t.offered.map((x) => ({ name: x.name, rank: null, count: 1, subtype: null, platinumEach: 20, order: listing() })),
    orders: () => [listing()],
    sold: () => new Promise((r) => (answer = () => r({ quantity: 1 }))),
    outcome: () => {},
    failed: () => {},
    now: () => T,
  };
  const run = markTrades([trade], SESSION, io);
  // The settings as a quit saves them now, before warframe.market answers.
  const onDisk = salesOf(JSON.parse(JSON.stringify(saved)));
  assert.equal(onDisk[0].unmarked?.pending, true);
  // While it is out in this run, a Sold click asks nothing (no "that sale" to close it twice).
  assert.equal(soldQuestion(L, saved, [], T + 1000), null);
  answer();
  await run;
  assert.equal(saved[0].unmarked, undefined, "answered and marked: nothing waits");
  assert.equal(saved[0].lowered?.count, 1);
  // The next start, from what was on disk: told, unclear, its ten minutes from now.
  const later = T + 3_600_000;
  const p = pendingAtStart(onDisk, later)!;
  assert.equal(p.told.length, 1);
  assert.equal(p.sales[0].unmarked?.pending, undefined);
  assert.deepEqual(p.sales[0].unmarked?.unclear, { from: 3, at: T });
  assert.equal(soldQuestion(L, p.sales, [], later + 1000)?.unmarked?.unclear, true, "Sold asks, and 'that sale' reads first");
  assert.equal(pendingAtStart(p.sales, later), null, "told once");
});
