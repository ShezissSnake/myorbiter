// A session whose log has no clock line gives its trades no time. The first read with trades was
// acting on nothing then (it can be hours late), so the first sale made while MyOrbiter ran was not
// logged at all. When this run read that session's log empty before, such a trade was made since:
// its sale is logged, and its listing is left as it is (nothing is marked sold by itself).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { markTrades, tradeKey, tradesToMark, type TradeMarking, type TradeSale } from "../src/lib/core/trades";
import { soldQuestion } from "../src/lib/core/soldMarks";
import type { MyOrder } from "../src/lib/core/market";
import type { Trade } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";
import type { SoldLine } from "../src/lib/core/saleNotice";

const NOW = 1_792_500_000_000;
const untimed: Trade = { uptime: 400, at: null as unknown as number, partner: "ExampleBuyer", offered: [{ name: "Example Alpha", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: 20 };
const listing: MyOrder = { id: "la", itemId: "a", type: "sell", platinum: 20, quantity: 2, rank: null, subtype: null, visible: true, updatedAt: null };

test("tradesToMark: an untimed trade on the first read is left out, unless the session was read empty before", () => {
  const first = tradesToMark([untimed], null, [], NOW, true);
  assert.deepEqual([first.recent, first.untimed], [[], []], "as before: nothing acted on");
  const after = tradesToMark([untimed], null, [], NOW, true, true);
  assert.deepEqual(after.recent, [], "not marked as a recent trade");
  assert.deepEqual(after.untimed, [untimed], "logged without marking");
  const later = tradesToMark([untimed], null, [], NOW, false, true);
  assert.deepEqual([later.recent, later.untimed], [[untimed], []], "a later read: as before");
  const timed = { ...untimed, at: NOW / 1000 - 60 };
  assert.deepEqual(tradesToMark([timed], null, [], NOW, true, true).untimed, [], "a trade with a time goes by its time");
});

test("markTrades with `leave`: the sale is logged, nothing is sent, and Sold asks whether it is this sale", async () => {
  let sales: Sale[] = [];
  let sent = 0;
  let line: SoldLine[] | null = null;
  const io: TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (t): TradeSale[] => t.offered.map((x) => ({ name: x.name, rank: null, count: 1, subtype: null, platinumEach: 20, order: listing })),
    orders: () => [listing],
    sold: async (_o, n) => (sent++, { quantity: n }),
    outcome: (_k, l) => (line = l),
    failed: () => {},
    now: () => NOW,
  };
  const key = tradeKey(null, untimed);
  const done = await markTrades([untimed], null, io, new Set([key]));
  assert.equal(done, 1);
  assert.equal(sent, 0, "nothing marked sold");
  assert.equal(sales.length, 1);
  assert.deepEqual(sales[0].unmarked, { listing: "la", count: 1, at: NOW });
  assert.equal(sales[0].lowered, undefined);
  assert.deepEqual(line!.map((x) => x.outcome), ["left"]);
  const q = soldQuestion({ id: "la", name: "Example Alpha", rank: null, subtype: null }, sales, [], NOW + 60_000);
  assert.equal(q?.unmarked?.count, 1, "Sold on the listing asks first");
});

test("App.svelte records an empty read for both the marking and the notification", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /if \(mission && !trades\.length\) untrack\(\(\) => tradeSessionsEmpty\.add\(session \?\? "\?"\)\);/);
  assert.match(app, /if \(mission && !trades\.length\) untrack\(\(\) => toldSessionsRead\.add\(session \?\? "\?"\)\);/);
  assert.match(app, /const acting = settings\.market\.autoTrades \? \[\.\.\.recent, \.\.\.untimed\] : \[\];/);
});
