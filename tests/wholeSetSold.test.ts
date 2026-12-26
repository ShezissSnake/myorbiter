// A Prisma Shade Set sold in game is logged once. The set hands over the Prisma Shade and its Prisma
// Burst Laser, and nobody has seen yet which of the two the game's log names: every case here runs
// with either alone and with both. The trades and listings are made up; nothing reaches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "../src/lib/core/trades";
import * as N from "../src/lib/core/saleNotice";
import * as S from "../src/lib/core/soldMarks";
import { importClosed } from "../src/lib/core/closedOrders";
import { indexItems, salesCoveredByTrades, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import type { Trade, TradeItem } from "../src/lib/core/types";
import type { Bundle } from "../src/lib/core/types";
import type { Sale, TradeLogEntry } from "../src/lib/backend";

const SHADE = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
const LASER = "/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol";
const [SHADE_N, LASER_N, SET_N] = ["Prisma Shade", "Prisma Burst Laser", "Prisma Shade Set"];
const it = (id: string, name: string, gameRef: string, tags: string[]): MarketItem => ({ id, slug: id, gameRef, name, maxRank: null, subtypes: null, tags });
const items = [it("shade", SHADE_N, SHADE, ["sentinel"]), it("laser", LASER_N, LASER, ["weapon"]), it("set", SET_N, SHADE, ["sentinel", "set"]), it("gem", "Example Gem", "/Gem", ["gem"])];
const index = indexItems(items);
const model = buildModel({ observed_at: 1, inventory: [{ item_id: SHADE, name: SHADE_N, category: "weapon", quantity: 1 }, { item_id: LASER, name: LASER_N, category: "weapon", quantity: 1 }], catalog: [], relics: [], prices: null } as unknown as Bundle);

const SESSION = 1_792_500_000;
const AT = (SESSION + 100) * 1000;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const up = (id: string, platinum = 45, quantity = 1): MyOrder => ({ id: `o-${id}`, itemId: id, type: "sell", platinum, quantity, rank: null, subtype: null, visible: true, updatedAt: null });
const line = (name: string, count = 1): TradeItem => ({ name, rank: null, count });
const trade = (names: string[], platinum = 45, count = 1): Trade => ({ uptime: 100, at: AT / 1000, partner: "ExampleBuyer", offered: names.map((n) => line(n, count)), received: [], platinum_offered: 0, platinum_received: platinum });
const hand = (item: string, more: Partial<Sale> = {}): Sale => ({ at: AT - MIN, item, rank: null, quantity: 1, platinum: 45, ...more });
const KEY = T.tradeKey(SESSION, trade([]));

async function mark(t: Trade, orders: MyOrder[], log: Sale[] = [], m: Model | null = model, leave = false) {
  let sales = log;
  let listed = orders;
  const sent: string[] = [];
  let lines: N.SoldLine[] | null = null;
  await T.markTrades([t], SESSION, {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x, byHand) => T.salesFromTrade(x, listed, index, m, null, null, byHand),
    orders: () => listed,
    sold: async (x, want) => {
      const n = Math.min(want, listed.find((y) => y.id === x.id)!.quantity);
      sent.push(x.id);
      listed = listed.map((y) => (y.id === x.id ? { ...y, quantity: y.quantity - n } : y)).filter((y) => y.quantity > 0);
      return { quantity: n };
    },
    outcome: (_k, l) => (lines = l),
    failed: (_k, e) => assert.fail(String(e)),
    now: () => AT + 5000,
  }, new Set(leave ? [KEY] : []));
  return { sales, sent, listed, notice: N.saleNotice(t, lines).body, to: N.saleNoticePage(lines) };
}
const total = (sales: Sale[]) => sales.reduce((n, s) => n + s.platinum * s.quantity, 0);
const ref = (o: MyOrder): S.SoldListing => ({ id: o.id, name: index.byId.get(o.itemId)!.name, rank: null, subtype: null });
/** What a Sold (or the row's Yes) on this listing asks, `after` the trade. */
const asks = (o: MyOrder, sales: Sale[], after: number) => S.soldQuestion(ref(o), sales, [], AT + after);
const entry = (names: string[]): TradeLogEntry => ({ key: KEY, at: AT, partner: "ExampleBuyer", offered: names.map((n) => line(n)), received: [], platOut: 0, platIn: 45 });

const NAMED = [["the Shade alone", [SHADE_N]], ["the Burst Laser alone", [LASER_N]], ["both", [SHADE_N, LASER_N]], ["both, the other way round", [LASER_N, SHADE_N]]] as const;
const MODELS = [["inventory read", model], ["no inventory read", null]] as const;

for (const [what, names] of NAMED)
  for (const [read, m] of MODELS) {
    const both = names.length === 2;

    test(`the set sold in game is in the log once, whatever asks after it: the log names ${what} (${read})`, async () => {
      const r = await mark(trade([...names]), [up("set")], [], m);
      assert.equal(total(r.sales), 45);
      assert.equal(r.sales.length, 1, "one sale");
      assert.doesNotMatch(r.notice, /listed on warframe\.market\.$/, "it is listed, so the notification doesn't say it wasn't");
      if (both) {
        // Both in one trade: the set, and its listing closes as any set's does.
        assert.deepEqual([r.sales[0].item, r.sent], [SET_N, ["o-set"]]);
        return;
      }
      // One of them: it may have been sold by itself, so nothing is closed, and Sold asks.
      assert.deepEqual([r.sales[0].item, r.sent], [names[0], []]);
      assert.match(r.notice, /you list the set/);
      assert.equal(r.to, "market");
      for (const after of [MIN, 60 * MIN, 3 * DAY]) assert.equal((asks(up("set"), r.sales, after)?.unmarked as { count: number; as?: string } | undefined)?.as, names[0], `asked ${after / MIN} minutes later, by the name logged`);
    });

    test(`the set marked Sold by hand, then its trade read: once: the log names ${what} (${read})`, async () => {
      for (const others of [[], [up("shade", 30)]]) {
        const r = await mark(trade([...names]), others, [hand(SET_N)], m);
        assert.deepEqual([total(r.sales), r.sales.map((s) => [s.item, s.trade]), r.sent], [45, [[SET_N, KEY]], []]);
        // A listing of the Shade still up: its row asks, it doesn't log the Shade too.
        assert.ok(asks(up("shade", 30), r.sales, 60 * MIN)?.marked);
        // Handled again: nothing more.
        assert.deepEqual((await mark(trade([...names]), others, r.sales, m)).sales, r.sales);
      }
    });

    test(`the Shade and the set both listed: one sale, and the listing left asks first: the log names ${what} (${read})`, async () => {
      const r = await mark(trade([...names]), [up("shade"), up("set")], [], m);
      assert.deepEqual([total(r.sales), r.sales.length], [45, 1]);
      assert.ok(r.sent.length <= 1);
      for (const o of r.listed) if (!(names.length === 1 && names[0] === LASER_N && o.itemId === "shade")) assert.ok(asks(o, r.sales, 60 * MIN), `${o.id} asks`);
    });

    test(`logged without marking (made before this start), it still asks: the log names ${what} (${read})`, async () => {
      const r = await mark(trade([...names]), [up("set")], [], m, true);
      assert.deepEqual([total(r.sales), r.sent], [45, []]);
      assert.ok(asks(up("set"), r.sales, MIN));
    });
  }

for (const [what, names] of NAMED)
  test(`Stats counts a set logged by hand and its trade once: the log names ${what}`, () => {
    const covered = salesCoveredByTrades([hand(SET_N, { at: AT + 60 * MIN })], [entry([...names])], T.tradeReading(model, index));
    assert.equal([...covered.values()].reduce((a, b) => a + b, 0), 1);
  });

test("Stats: the set's trade takes both parts, so a Burst Laser sold by hand the same day is another sale", () => {
  const laser = hand(LASER_N, { platinum: 10, at: AT + 90 * MIN });
  const covered = salesCoveredByTrades([hand(SET_N), laser], [entry([SHADE_N, LASER_N])], T.tradeReading(model, index));
  assert.equal(covered.get(laser), undefined);
});

test("Yes, that sale: the set's listing is lowered, nothing is logged, and the sale takes the set's name", async () => {
  const o = up("set");
  const r = await mark(trade([SHADE_N]), [o]);
  let sales = r.sales;
  const closed: number[] = [];
  const now = AT + 60 * MIN;
  await S.markTradeSale(ref(o), 1, { working: "", done: "" }, { sales: () => sales, setSales: (s) => (sales = s), out: new Set(), now: () => now, close: async (n) => (closed.push(n), { quantity: n }) });
  assert.deepEqual(closed, [1]);
  assert.deepEqual(sales.map((s) => [s.item, s.quantity, s.platinum, s.unmarked]), [[SET_N, 1, 45, undefined]]);
  // The closed order's import finds it, and the trade handled again does too.
  const wfm = { id: "c1", kind: "sell", slug: "set", name: SET_N, rank: null, quantity: 1, platinum: 45, closedAt: new Date(now).toISOString() };
  assert.equal(importClosed(sales, [wfm], T.setPartsOf(model)).added, 0);
  assert.equal(total((await mark(trade([SHADE_N]), [], sales)).sales), 45);
});

test("two Shades traded, one of them the set's: that sale keeps its name, and the other is still counted", () => {
  const sale: Sale = { at: AT, item: SHADE_N, rank: null, quantity: 2, platinum: 40, trade: KEY, unmarked: { listing: null, count: 2, at: AT } };
  const [s] = S.markedForTrade([sale], ref(up("set")), 1, AT + MIN);
  assert.deepEqual([s.item, s.quantity, s.unmarked?.count], [SHADE_N, 2, 1]);
});

test("the Shade marked Sold by hand, then a trade of both with the set listed: nothing more is logged, and the set asks", async () => {
  const r = await mark(trade([SHADE_N, LASER_N]), [up("set")], [hand(SHADE_N)]);
  assert.deepEqual([total(r.sales), r.sales.length, r.sent], [45, 1, []]);
  assert.ok(asks(up("set"), r.sales, 60 * MIN)?.marked);
  // Each marked Sold on its own: both sales stay, as with a Prime set's parts.
  const two = await mark(trade([SHADE_N, LASER_N]), [up("set")], [hand(SHADE_N, { platinum: 30 }), hand(LASER_N, { platinum: 15 })]);
  assert.deepEqual([total(two.sales), two.sales.every((s) => s.trade === KEY)], [45, true]);
});

test("what isn't the set's stays as it was", async () => {
  // Nothing of it listed but the Shade: the Shade's listing closes.
  const own = await mark(trade([SHADE_N], 30), [up("shade", 30)]);
  assert.deepEqual([own.sales.map((s) => s.item), own.sent], [[SHADE_N], ["o-shade"]]);
  // Each listed by itself, and no set: two sales.
  const two = await mark(trade([SHADE_N, LASER_N], 45), [up("shade", 30), up("laser", 15)]);
  assert.deepEqual([two.sales.map((s) => s.item).sort(), total(two.sales)], [[LASER_N, SHADE_N], 45]);
  // Not listed at all: said so.
  assert.match((await mark(trade([SHADE_N]), [])).notice, /it wasn't listed on warframe\.market/);
  // Another item, and the two parts of each other: no question.
  assert.equal(asks(up("gem"), [hand(SET_N, { trade: KEY })], MIN), null);
  assert.equal(asks(up("laser"), [hand(SHADE_N, { trade: KEY })], MIN), null);
  // Logged by hand, no trade's: the click goes ahead, as for any item.
  assert.equal(asks(up("set"), [hand(SHADE_N)], MIN), null);
  // Long ago: another sale.
  assert.equal(asks(up("set"), [hand(SHADE_N, { trade: KEY, unmarked: { listing: null, count: 1, at: AT } })], 8 * DAY), null);
});

test("a sale of the set typed on Sales just after its trade is pointed out", () => {
  assert.equal(S.tradeSaleNear([hand(SHADE_N, { trade: KEY })], [], { name: SET_N, rank: null }, AT)?.count, 1);
});
