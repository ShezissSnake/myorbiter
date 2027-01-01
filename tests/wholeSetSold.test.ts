// A Prisma Shade Set sold in game is logged once. The set hands over the Prisma Shade and its Prisma
// Burst Laser, and nobody has seen yet which of the two the game's log names: every case here runs
// with either alone and with both. The trades and listings are made up; nothing reaches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "../src/lib/core/trades";
import * as N from "../src/lib/core/saleNotice";
import * as S from "../src/lib/core/soldMarks";
import { importClosed } from "../src/lib/core/closedOrders";
import { matchOf } from "../src/lib/core/recentTrades";
import { handLoggedSale } from "../src/lib/core/upkeep";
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
      for (const after of [MIN, 60 * MIN, 3 * DAY]) assert.equal((asks(up("set"), r.sales, after)?.unmarked as { count: number; as?: string } | undefined)?.as, `1 ${names[0]}`, `asked ${after / MIN} minutes later, by the name logged`);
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

test("two Shades traded, one of them the set's: one is logged as the set, and the other still waits", () => {
  const sale: Sale = { at: AT, item: SHADE_N, rank: null, quantity: 2, platinum: 40, trade: KEY, unmarked: { listing: null, count: 2, at: AT } };
  const sales = S.markedForTrade([sale], ref(up("set")), 1, AT + MIN);
  assert.deepEqual(sales.map((s) => [s.item, s.quantity, s.platinum, s.lowered?.count, s.unmarked?.count]), [[SET_N, 1, 40, 1, undefined], [SHADE_N, 1, 40, undefined, 1]]);
});

/** "That sale" on `o`, `after` the trade, for `n` copies. */
async function yes(o: MyOrder, log: Sale[], n: number, after: number) {
  let sales = log;
  const closed: number[] = [];
  await S.markTradeSale(ref(o), n, { working: "", done: "" }, { sales: () => sales, setSales: (s) => (sales = s), out: new Set(), now: () => AT + after, close: async (k) => (closed.push(k), { quantity: k }) });
  return { sales, closed };
}

test("Yes, that sale answered three days after the trade: the closed order's import adds no second sale", async () => {
  const o = up("set");
  const { sales } = await yes(o, (await mark(trade([SHADE_N]), [o])).sales, 1, 3 * DAY);
  const order = (id: string, at: number) => ({ id, kind: "sell", slug: "set", name: SET_N, rank: null, quantity: 1, platinum: 45, closedAt: new Date(at).toISOString() });
  const r = importClosed(sales, [order("c1", AT + 3 * DAY)], T.setPartsOf(model));
  assert.deepEqual([r.added, r.sales.length, r.sales[0].wfm], [0, 1, "c1"]);
  // Another order of the set, a day before and a day after that answer: a sale of its own.
  for (const at of [2 * DAY, 4 * DAY]) assert.equal(importClosed(sales, [order("c2", AT + at)], T.setPartsOf(model)).added, 1);
});

test("two sets sold for 91p, the log naming one part: that sale names both the set's, at the same platinum in all", async () => {
  for (const name of [SHADE_N, LASER_N]) {
    const o = up("set", 45, 2);
    const r = await mark(trade([name], 91, 2), [o]);
    assert.equal((asks(o, r.sales, MIN)?.unmarked as { count: number }).count, 2);
    const two = await yes(o, r.sales, 2, MIN);
    assert.deepEqual([two.closed, two.sales.map((s) => [s.item, s.quantity, s.platinum]).sort()], [[2], [[SET_N, 1, 45], [SET_N, 1, 46]]]);
    assert.ok(two.sales.every((s) => !s.unmarked), "nothing waits");
    // One of the two: the other still waits, by the name logged.
    const one = await yes(o, r.sales, 1, MIN);
    assert.deepEqual([one.closed, total(one.sales), one.sales.map((s) => [s.item, s.quantity]).sort()], [[1], 91, [[name, 1], [SET_N, 1]].sort()]);
    assert.equal(one.sales.find((s) => s.item === name)!.unmarked?.count, 1);
    // The trade handled again adds nothing.
    for (const log of [one.sales, two.sales]) assert.equal(total((await mark(trade([name], 91, 2), [], log)).sales), 91);
  }
});

test("a sale logged as both parts, one by one, is one set: said by name, and one copy lowered", async () => {
  const part = (item: string, platinum: number): Sale => ({ at: AT, item, rank: null, quantity: 1, platinum, trade: KEY, unmarked: { listing: null, count: 1, at: AT } });
  const log = [part(SHADE_N, 30), part(LASER_N, 15)];
  const o = up("set", 45, 2);
  const u = asks(o, log, MIN)!.unmarked!;
  assert.deepEqual([u.count, u.as], [1, "1 Prisma Shade and 1 Prisma Burst Laser"]);
  const r = await yes(o, log, 2, MIN);
  assert.deepEqual([r.closed, r.sales.map((s) => [s.item, s.quantity, s.platinum, s.unmarked])], [[1], [[SET_N, 1, 45, undefined]]]);
  // Not waiting any more, the question names both too, and two trades are said as two.
  const done = log.map(({ unmarked: _, ...s }) => s);
  assert.deepEqual([asks(o, done, MIN)!.marked!.count, asks(o, done, MIN)!.marked!.as], [1, "1 Prisma Shade and 1 Prisma Burst Laser"]);
  const twice = asks(o, [done[0], { ...done[1], trade: "other" }], MIN)!.marked!;
  assert.deepEqual([twice.count, twice.trades, twice.as], [2, 2, "1 Prisma Shade and 1 Prisma Burst Laser"]);
});

test("both parts marked Sold by hand, the set still listed: the notification doesn't say Sold on it logs the sale again, as it asks", async () => {
  const r = await mark(trade([SHADE_N, LASER_N]), [up("set")], [hand(SHADE_N, { platinum: 30 }), hand(LASER_N, { platinum: 15 })]);
  assert.match(r.notice, /Still listed: Prisma Shade Set\./);
  assert.doesNotMatch(r.notice, /a second time/);
  assert.ok(asks(up("set"), r.sales, 60 * MIN)?.marked);
});

test("the Shade marked Sold by hand, then a trade of the set and another Shade: one set, one Shade, and the set's listing closes", async () => {
  const t = trade([SHADE_N, LASER_N], 75);
  t.offered[0].count = 2;
  for (const orders of [[up("set")], [up("set"), up("laser", 15)]]) {
    const r = await mark(t, orders, [hand(SHADE_N, { platinum: 30 })]);
    assert.deepEqual(r.sales.map((s) => [s.item, s.quantity]).sort(), [[SHADE_N, 1], [SET_N, 1]].sort());
    assert.deepEqual(r.sent, ["o-set"]);
  }
});

test("a hand sale of the very item goes before a nearer one of its set", () => {
  const sales = [hand(SHADE_N, { at: AT - 5 * MIN }), hand(SET_N, { at: AT })];
  assert.equal(handLoggedSale(sales, { name: SHADE_N, rank: null, subtype: null, count: 1 }, AT)?.index, 0);
  assert.equal(handLoggedSale(sales, { name: SET_N, rank: null, subtype: null, count: 1 }, AT)?.index, 1);
});

test("the words on a set's question fit a trade older than ten minutes", () => {
  assert.match(S.tradeSaleAsk(ref(up("set")), 45, [], [], AT).words, /the time to ask is over/);
  assert.doesNotMatch(S.tradeSaleAsk(ref(up("set")), 45, [], [], AT).words + S.tradeSaleLine(0, 1), /ten minutes/);
});

test("the diagnostics find a part's sale logged as the set", () => {
  const sale = hand(SET_N, { trade: KEY });
  for (const name of [SHADE_N, LASER_N]) assert.match(matchOf({ name, rank: null, count: 1 }, KEY, [sale], []), /part of 1 × Prisma Shade Set at 45p/);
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

test("Try again on a Sold that failed asks about a trade's sale, read since the click, that waits for the listing, not marked", () => {
  const waits = (o: MyOrder, sale: Sale, had: string[] = [], after = MIN) => S.soldWaited(ref(o), [sale], new Set(had), AT + after);
  const waiting = { listing: null, count: 1, at: AT };
  const part = hand(SHADE_N, { platinum: 40, trade: KEY, unmarked: waiting });
  // The set listed, the Shade not: the set's own sale, or that of a Shade that wasn't listed. A first click's question says so.
  assert.equal(waits(up("set"), part), true);
  assert.deepEqual([asks(up("set"), [part], MIN)?.unmarked?.as, asks(up("set"), [part], MIN)?.marked], ["1 Prisma Shade", null]);
  // The same for the Shade's listing, the sale logged as the set.
  assert.equal(waits(up("shade"), hand(SET_N, { trade: KEY, unmarked: waiting })), true);
  // A trade the log had at the click: the click asked about it.
  assert.equal(waits(up("set"), part, [KEY]), false);
  // Marked on the Shade's own listing, or tried there: nothing waits for the set (soldElsewhere asks).
  assert.equal(waits(up("set"), hand(SHADE_N, { trade: KEY, lowered: { listing: "o-shade", count: 1, at: AT } })), false);
  assert.equal(waits(up("set"), hand(SHADE_N, { trade: KEY, unmarked: { ...waiting, listing: "o-shade" } })), false);
  // Logged by hand, no trade's.
  assert.equal(waits(up("set"), hand(SHADE_N)), false);
  // Long ago: no question any more, on a first click either.
  assert.equal(waits(up("set"), part, [], 8 * DAY), false);
  // Any other item: its Sold is logged as it is, joined to no trade's sale.
  assert.equal(waits(up("gem"), hand("Example Gem", { trade: KEY, unmarked: waiting })), false);
});

test('Try again asks too when "that sale" for the trade\'s sale went to another listing with no clear answer yet: the Sold going through would count that sale as its own', () => {
  const part = hand(SHADE_N, { platinum: 40, trade: KEY, unmarked: { listing: null, count: 1, at: AT } });
  const set = ref(up("set"));
  const sold: Sale = { at: AT + 2 * MIN, item: SET_N, rank: null, quantity: 1, platinum: 45 };
  // "That sale" pressed on a second listing of the set, or on one of the Prisma Shade: the mark names it.
  for (const other of [{ ...set, id: "o-set-2" }, ref(up("shade"))]) {
    const sent = S.sendingFor([part], other, [KEY], 1, AT + MIN);
    assert.equal(sent[0].unmarked?.unclear?.listing, other.id);
    // Neither of the other two checks sees it: it went to no listing of its own, and the mark is not on this one.
    assert.deepEqual([S.soldElsewhere(set, sent, new Set()), S.soldUnclear(set, sent, new Set())], [false, false]);
    // Sent without a question, the set's own sale would not be logged.
    assert.deepEqual(S.withSold(sent, set, sold, { had: new Set(), sentAt: AT + 2 * MIN, now: AT + 2 * MIN }), sent);
    assert.equal(S.soldWaited(set, sent, new Set(), AT + 2 * MIN), true);
    // The question a first click asks: nothing is sent from here for that sale, and "another" is a new Sold.
    assert.deepEqual(asks(up("set"), sent, 2 * MIN)?.unmarked?.elsewhere, [other.id]);
    // A trade the log had at the click is no reason to ask.
    assert.equal(S.soldWaited(set, sent, new Set([KEY]), AT + 2 * MIN), false);
  }
});

test("a sale of the set typed on Sales just after its trade is pointed out", () => {
  assert.equal(S.tradeSaleNear([hand(SHADE_N, { trade: KEY })], [], { name: SET_N, rank: null }, AT)?.count, 1);
});
