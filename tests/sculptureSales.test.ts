// Ayatan sculptures sold in a trade, and how many copies a sale marked. The game's log names a
// sculpture without its stars; warframe.market lists an empty one and one with stars in as
// different listings of one item. The trades are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markTrades, salesFromTrade, type TradeMarking } from "../src/lib/core/trades";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { saleNotice, type SoldLine } from "../src/lib/core/saleNotice";
import { soldAfterUnmarked } from "../src/lib/core/soldMarks";
import type { Trade, TradeItem } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";

const NAME = "Ayatan Anasa Sculpture";
const items: MarketItem[] = [
  { id: "ay", slug: "ayatan_anasa_sculpture", gameRef: "/Ayatan/Anasa", name: NAME, maxRank: null, subtypes: null, tags: ["ayatan_sculpture"] },
  { id: "gem", slug: "gem", gameRef: "/Gem", name: "Example Gem", maxRank: null, subtypes: null, tags: ["gem"] },
  { id: "co", slug: "condition_overload", gameRef: "/M/CO", name: "Condition Overload", maxRank: 5, subtypes: null, tags: ["mod"] },
  { id: "fish", slug: "murkray", gameRef: "/Fish/Murkray", name: "Murkray", maxRank: null, subtypes: ["small", "medium", "large"], tags: ["fish"] },
  { id: "relic", slug: "axi_a12_relic", gameRef: "/Relic/AxiA12", name: "Axi A12 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] },
];
const index = indexItems(items);
const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const order = (id: string, itemId: string, platinum: number, quantity = 1, stars: Partial<MyOrder> = {}): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible: true, updatedAt: null, ...stars });
const STARS = { amberStars: 2, cyanStars: 2 };
const filled = (platinum: number, id = "filled") => order(id, "ay", platinum, 1, STARS);
const empty = (platinum: number, id = "empty", quantity = 1) => order(id, "ay", platinum, quantity);
const line = (name: string, count = 1): TradeItem => ({ name, rank: null, count });
const trade = (offered: TradeItem[], platinum: number): Trade => ({ uptime: 100, at: AT, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum });

/** Marks one trade; `sold` takes no more than the listing holds, as the store's does. */
async function mark(t: Trade, orders: MyOrder[], log: Sale[] = []) {
  let sales = log;
  let listed = orders;
  const sent: [string, number][] = [];
  let lines: SoldLine[] | null = null;
  const io: TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x) => salesFromTrade(x, listed, index),
    orders: () => listed,
    sold: async (o, want) => {
      const n = Math.min(want, listed.find((x) => x.id === o.id)!.quantity);
      sent.push([o.id, n]);
      listed = listed.map((x) => (x.id === o.id ? { ...x, quantity: x.quantity - n } : x)).filter((x) => x.quantity > 0);
      return { quantity: n };
    },
    outcome: (_k, l) => (lines = l),
    failed: (_k, e) => assert.fail(String(e)),
    now: () => AT * 1000 + 5000,
  };
  await markTrades([t], SESSION, io);
  return { sales, sent, notice: saleNotice(t, lines).body };
}
/** What a Sold on this listing asks a minute after the trade. */
const asks = (o: MyOrder, sales: Sale[]) => soldAfterUnmarked({ id: o.id, name: items.find((i) => i.id === o.itemId)!.name, rank: o.rank, subtype: o.subtype }, sales, [], AT * 1000 + 60_000);

test("a sculpture's sale never closes a listing with stars, at any price, and the player is told", async () => {
  for (const stars of [STARS, { amberStars: 1, cyanStars: 0 }, { amberStars: null, cyanStars: 2 }])
    for (const paid of [5, 12, 20, 25, 60]) {
      const o = order("filled", "ay", 20, 1, stars);
      const r = await mark(trade([line(NAME)], paid), [o]);
      assert.deepEqual(r.sent, [], `paid ${paid}`);
      assert.deepEqual(r.sales.map((s) => [s.item, s.quantity, s.platinum]), [[NAME, 1, paid]], "still logged");
      assert.match(r.notice, /not marked sold/);
      assert.match(r.notice, /stars/);
      assert.doesNotMatch(r.notice, /wasn't listed|riven/);
      assert.equal(asks(o, r.sales)?.count, 1, "Sold on it asks whether it is this sale");
    }
});

test("an empty one and one with stars both listed: which sold isn't known, so neither closes, in any order and at any price", async () => {
  for (const [e, f] of [[12, 20], [20, 20], [20, 12]])
    for (const paid of [12, 16, 20])
      for (const orders of [[empty(e), filled(f)], [filled(f), empty(e)]]) {
        const r = await mark(trade([line(NAME)], paid), orders);
        assert.deepEqual(r.sent, [], `${e}p empty, ${f}p with stars, paid ${paid}`);
        assert.match(r.notice, /not marked sold/);
        for (const o of orders) assert.equal(asks(o, r.sales)?.count, 1);
      }
});

test("in a mixed trade a listing with stars stays, and the line says so beside its item", async () => {
  // With something not listed, no price is compared.
  const unlisted = await mark(trade([line(NAME), line("Forma")], 20), [filled(60)]);
  assert.deepEqual(unlisted.sent, []);
  assert.match(unlisted.notice, /Ayatan Anasa Sculpture \(not marked sold: not sure which\)/);
  // The other item's own listing still closes.
  const listed = await mark(trade([line(NAME), line("Example Gem")], 32), [filled(20), order("g", "gem", 12)]);
  assert.deepEqual(listed.sent, [["g", 1]]);
  assert.match(listed.notice, /Ayatan Anasa Sculpture \(not marked sold: not sure which\)\nExample Gem \(marked sold\)/);
});

test("in a mixed trade, another item listed for over twice all that was paid stays, as when every item was matched", async () => {
  for (const orders of [[empty(12), order("g", "gem", 60)], [filled(20), order("g", "gem", 60)]]) assert.deepEqual((await mark(trade([line(NAME), line("Example Gem")], 20), orders)).sent, []);
});

test("with only empty ones listed, a sculpture's sale closes that listing", async () => {
  const r = await mark(trade([line(NAME, 2)], 24), [empty(12, "empty", 3)]);
  assert.deepEqual(r.sent, [["empty", 2]]);
  assert.equal(r.notice, "Marked sold on warframe.market and logged.");
  // A buy order for one with stars is no listing of it.
  assert.deepEqual((await mark(trade([line(NAME)], 12), [empty(12), { ...filled(20), type: "buy" }])).sent, [["empty", 1]]);
});

test("a listed sculpture sold for a price that fits no listing is never said not to be listed", async () => {
  for (const orders of [[empty(12)], [empty(12), empty(15, "other")]]) {
    const r = await mark(trade([line(NAME)], 60), orders);
    assert.deepEqual(r.sent, []);
    assert.match(r.notice, /not marked sold/);
  }
  assert.equal((await mark(trade([line(NAME)], 12), [])).notice, "Logged; it wasn't listed on warframe.market.");
});

test("fewer copies marked than sold: the notification says how many", async () => {
  // One item in two listings at one price: the first closes, the rest of the copies stay on offer.
  const two = [order("a", "gem", 10, 1), order("b", "gem", 10, 5)];
  const r = await mark(trade([line("Example Gem", 3)], 30), two);
  assert.deepEqual(r.sent, [["a", 1]]);
  assert.match(r.notice, /^1 of 3 marked sold on warframe\.market: the listing held no more\. All 3 are in your sales log\./);
  assert.equal(asks(two[1], r.sales)?.count, 2, "Sold on the other listing asks about the other two");
  assert.match((await mark(trade([line("Example Gem", 6)], 60), [order("a", "gem", 10, 4)])).notice, /^4 of 6 marked sold/);
  assert.equal((await mark(trade([line("Example Gem", 3)], 30), [order("a", "gem", 10, 3)])).notice, "Marked sold on warframe.market and logged.");
});

test("fewer marked than sold among several items: said beside that item", async () => {
  const r = await mark(trade([line("Example Gem", 3), line(NAME)], 42), [order("a", "gem", 10, 1), empty(12)]);
  assert.equal(r.notice, `3 × Example Gem (1 of 3 marked sold)\n${NAME} (marked sold)`);
});

test("copies logged by hand before the trade aren't counted as missed", async () => {
  const hand: Sale = { at: AT * 1000 - 60_000, item: "Example Gem", rank: null, quantity: 1, platinum: 10 };
  const all = await mark(trade([line("Example Gem", 3)], 30), [order("a", "gem", 10, 2)], [hand]);
  assert.equal(all.notice, "Marked sold on warframe.market and logged.");
  const some = await mark(trade([line("Example Gem", 3)], 30), [order("a", "gem", 10, 1)], [hand]);
  assert.match(some.notice, /^1 of 2 marked sold/);
  assert.match(some.notice, /All 3 are in your sales log, 1 of them from before\./);
});

test("beside a sculpture that can't be told apart, a price far off the listings' leaves every listing alone", async () => {
  const co = (rank: number, platinum: number) => ({ ...order("other", "co", platinum), rank });
  const fish = { ...order("other", "fish", 5), subtype: "small" };
  const relic = { ...order("other", "relic", 5), subtype: "intact" };
  // [the sculpture's listings, the other item's, its name in the log, paid]: the log gives no rank,
  // size or refinement, so the copy sold may be another than the one listed.
  const far: [MyOrder[], MyOrder, string, number][] = [
    [[filled(20)], co(5, 55), "Condition Overload", 35],
    [[filled(20)], co(0, 5), "Condition Overload", 80],
    [[filled(20)], fish, "Murkray", 80],
    [[filled(60)], relic, "Axi A12 Relic", 30],
    [[filled(20)], relic, "Axi A12 Relic", 60],
    // Several listings of it: the dearest counts for a price too low, the cheapest for one too high.
    [[empty(12), filled(60)], relic, "Axi A12 Relic", 30],
    [[filled(60), empty(12)], relic, "Axi A12 Relic", 40],
  ];
  for (const [sculptures, other, name, paid] of far) {
    const r = await mark(trade([line(NAME), line(name)], paid), [...sculptures, other]);
    assert.deepEqual(r.sent, [], `${name}, paid ${paid}`);
    assert.match(r.notice, /Ayatan Anasa Sculpture \(not marked sold: not sure which\)/);
    for (const o of sculptures) assert.equal(asks(o, r.sales)?.count, 1);
  }
  // Every copy sold counts: two at 20p and the relic at 5p ask 45p, and 60p is near it.
  assert.deepEqual((await mark(trade([line(NAME, 2), line("Axi A12 Relic")], 60), [filled(20), relic])).sent, [["other", 1]]);
});

test("an empty one's listing closes only for exactly what it asks, and the player is told when it doesn't", async () => {
  // One with stars that isn't listed may be the one sold.
  for (const [count, paid] of [[1, 11], [1, 13], [1, 20], [2, 12], [2, 23], [2, 25]]) {
    const o = empty(12, "empty", 3);
    const r = await mark(trade([line(NAME, count)], paid), [o]);
    assert.deepEqual(r.sent, [], `${count} for ${paid}`);
    assert.equal(r.sales.reduce((n, s) => n + s.quantity * s.platinum, 0), paid, "still logged");
    assert.match(r.notice, /not marked sold.*stars/);
    assert.equal(asks(o, r.sales)?.count, count, "Sold on it asks whether it is this sale");
  }
  assert.deepEqual((await mark(trade([line(NAME)], 12), [empty(12)])).sent, [["empty", 1]]);
  // Two prices: the one that asks exactly that.
  assert.deepEqual((await mark(trade([line(NAME)], 15), [empty(12), empty(15, "other")])).sent, [["other", 1]]);
});

test("in a mixed trade an empty one's listing closes only when everything is listed and the total is exact", async () => {
  const gem = order("g", "gem", 12);
  const both = trade([line(NAME), line("Example Gem")], 24);
  assert.deepEqual((await mark(both, [empty(12), gem])).sent, [["empty", 1], ["g", 1]]);
  // Another total near it: the other item's listing closes as before, the sculpture's doesn't.
  for (const paid of [20, 23, 25, 40]) {
    const r = await mark({ ...both, platinum_received: paid }, [empty(12), gem]);
    assert.deepEqual(r.sent, [["g", 1]], `paid ${paid}`);
    assert.match(r.notice, /Ayatan Anasa Sculpture \(not marked sold: not sure which\)\nExample Gem \(marked sold\)/);
  }
  // Something not listed in the trade: what the sculpture went for isn't known, whatever was paid.
  for (const paid of [12, 60]) {
    const o = empty(12);
    const r = await mark(trade([line(NAME), line("Forma")], paid), [o]);
    assert.deepEqual(r.sent, [], `with a Forma, paid ${paid}`);
    assert.match(r.notice, /Ayatan Anasa Sculpture \(not marked sold: not sure which\)\nForma \(not listed\)/);
    assert.equal(asks(o, r.sales)?.count, 1);
  }
});
