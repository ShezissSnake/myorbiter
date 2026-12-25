// The list of seen trades in a damaged settings file (edited by hand, or written badly): the load
// keeps its text entries and drops the rest, as it does for the list of trades told. A key that
// isn't text would otherwise reach keepSeen, which reads every entry past the 300th as text, and
// stop every read of the game's trades. The trade effect is played here as App.svelte runs it
// (as in tests/saleKeptWithKey.test.ts), from the settings as loaded. Nothing reaches
// warframe.market: the store's `sold` is a stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSettings, type Sale } from "../src/lib/backend";
import { markTrades, seenAtOnce, tradeKey, tradesToMark, type TradeMarking, type TradeSale } from "../src/lib/core/trades";
import { keepSeen } from "../src/lib/core/upkeep";
import type { MyOrder } from "../src/lib/core/market";
import type { Trade } from "../src/lib/core/types";

const SESSION = 1_792_500_000;
const now = () => (SESSION + 7200) * 1000;

async function loadRaw(raw: unknown) {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => JSON.stringify(raw), setItem: () => {} };
  return loadSettings();
}

/** `n` keys of an earlier game session, with `odd` put in at each of `at`. */
function damaged(n: number, odd: unknown[], at: number[]): unknown[] {
  const keys: unknown[] = Array.from({ length: n }, (_, i) => `1792400000|${i}`);
  at.forEach((p, i) => keys.splice(p, 0, odd[i % odd.length]));
  return keys;
}

test("a list of seen trades loads with its text entries only, in their order; one that isn't a list loads as empty", async () => {
  const s = await loadRaw({ market: { tradesSeen: ["a|1", 5, null, "a|2", { k: "a|3" }, ["a|4"], true, "a|5"] } });
  assert.deepEqual(s.market.tradesSeen, ["a|1", "a|2", "a|5"]);
  for (const v of [7, "a|1", { 0: "a|1" }, null, true]) assert.deepEqual((await loadRaw({ market: { tradesSeen: v } })).market.tradesSeen, [], JSON.stringify(v));
  // A well-formed list comes back as it was saved, the list of trades told beside it too.
  const keys = damaged(320, [], []);
  const good = await loadRaw({ market: { tradesSeen: keys, tradesTold: keys } });
  assert.deepEqual(good.market.tradesSeen, keys);
  assert.deepEqual(good.market.tradesTold, keys);
});

const listing: MyOrder = { id: "la", itemId: "a", type: "sell", platinum: 20, quantity: 3, rank: null, subtype: null, visible: true, updatedAt: null };
const trade = (uptime: number, ago: number): Trade => ({ uptime, at: now() / 1000 - ago, partner: "ExampleBuyer", offered: [{ name: "Example Alpha", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: 20 });

/** The trade effect over settings as loaded, marking on: one read of the game log, then markTrades. */
async function readLog(market: { tradesSeen: string[]; sales: Sale[] }, trades: Trade[]) {
  const sold: string[] = [];
  const failed: string[] = [];
  const io: TradeMarking = {
    sales: () => market.sales,
    setSales: (s) => (market.sales = s),
    seen: (key) => void (market.tradesSeen = keepSeen([key], market.tradesSeen, 300, String(SESSION))),
    salesOf: (t): TradeSale[] => t.offered.map((x) => ({ name: x.name, rank: null, count: x.count, subtype: null, platinumEach: t.platinum_received, order: listing })),
    orders: () => [listing],
    sold: async (o, n) => (sold.push(o.id), { quantity: n }),
    outcome: () => {},
    failed: (key, e) => void failed.push(`${key}: ${e instanceof Error ? e.message : String(e)}`),
    now,
  };
  const { fresh, recent } = tradesToMark(trades, SESSION, market.tradesSeen, now(), false);
  const atOnce = seenAtOnce(fresh, recent, SESSION);
  if (atOnce.length) market.tradesSeen = keepSeen(atOnce, market.tradesSeen, 300, String(SESSION));
  if (recent.length) await markTrades(recent, SESSION, io);
  return { sold, failed };
}

test("with 300 and more seen trades and entries that aren't text far in, a read of the game's trades goes through", async () => {
  // Past the 300th, and one near the end: each is read as text when the list is trimmed.
  const raw = damaged(330, [5, null, { key: "x" }, ["1792400000|1"]], [300, 310, 320, 333]);
  const s = await loadRaw({ market: { tradesSeen: raw, autoTrades: true } });
  // A trade from two hours ago (recorded at once, not acted on) and one a minute old (marked sold).
  const old = trade(100, 7200);
  const fresh = trade(200, 60);
  const market = { tradesSeen: s.market.tradesSeen, sales: s.market.sales };
  const { sold, failed } = await readLog(market, [old, fresh]);
  assert.deepEqual(failed, []);
  assert.deepEqual(sold, ["la"], "the recent sale's listing is marked sold");
  assert.equal(market.sales.length, 1);
  assert.equal(market.sales[0].lowered?.listing, "la");
  for (const t of [old, fresh]) assert.ok(market.tradesSeen.includes(tradeKey(SESSION, t)), `trade ${t.uptime} recorded as seen`);
  assert.ok(market.tradesSeen.every((k) => typeof k === "string"));
  // Read again: nothing is handled twice.
  assert.deepEqual(await readLog(market, [old, fresh]), { sold: [], failed: [] });
  assert.equal(market.sales.length, 1);
});

test("a sale alone in a read, with a damaged list of seen trades, is marked and recorded", async () => {
  // Only the trade being marked: its key is recorded by markTrades, in the step its sale is logged.
  const s = await loadRaw({ market: { tradesSeen: damaged(305, [7], [302]), autoTrades: true } });
  const market = { tradesSeen: s.market.tradesSeen, sales: s.market.sales };
  const t = trade(300, 30);
  const { sold, failed } = await readLog(market, [t]);
  assert.deepEqual(failed, []);
  assert.deepEqual(sold, ["la"]);
  assert.ok(market.tradesSeen.includes(tradeKey(SESSION, t)));
});
