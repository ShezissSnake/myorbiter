// A repricing pass when something else happens at the same time (marketStore.svelte.ts › reprice):
// a second pass, a listing edited, hidden or repriced meanwhile, Apply automatically turned off, a
// price not shown or gone lower since the check, refusals in a row, and the Floor set on Orders.
// Every market call is replaced; nothing reaches the network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { h, mkt, order, seller, settings, noPrices } from "./support/pass";
import { market } from "../src/lib/backend";
import type { Model } from "../src/lib/core/model";

const priced = { ...noPrices, price: () => 100, priceDate: "2026-11-08" } as unknown as Model;
beforeEach(() => {
  mkt.editing.clear();
  mkt.books = {};
});
/** One listing at 40p, approved at 40p, under sellers at 35p: a pass on the timer would send 35p. */
const oneListing = () => {
  h.mine = [order(40, "a")];
  h.book = [seller(35), seller(35), seller(35)];
  return settings({ "it||": 40 });
};
/** `during` runs while the pass reads the order book, between its plan and its send. */
const meanwhile = (during: () => void) => {
  market.book = (async () => {
    during();
    return structuredClone(h.book);
  }) as never;
};

test("the pass these tests start from sends its change", async () => {
  await mkt.reprice(noPrices, oneListing(), true, true);
  assert.deepEqual(h.sent, [["a", 35]]);
});

for (const timed of [false, true])
  test(`Orders' Floor at 60%: a 100p item is never repriced under 60p (${timed ? "on the timer" : "by hand"})`, async () => {
    h.mine = [order(80)];
    h.book = [seller(50), seller(50), seller(51)];
    const s = settings({ "it||": 60 }, { minShare: 0.6 });
    if (!timed) await mkt.reprice(priced, s, false);
    await mkt.reprice(priced, s, true, timed);
    assert.deepEqual(h.sent, [["a", 60]]);
  });

test("a second pass started while one runs does nothing", async () => {
  h.mine = [order(80)];
  h.book = [seller(50), seller(50), seller(51)];
  const s = settings({ "it||": 80 });
  const [a, b] = await Promise.all([mkt.reprice(noPrices, s, true, true), mkt.reprice(noPrices, s, true, true)]);
  assert.ok(a);
  assert.equal(b, null);
  assert.equal(h.sent.length, 1);
});

test("a listing being edited is left alone", async () => {
  const s = oneListing();
  meanwhile(() => mkt.editing.add("a"));
  await mkt.reprice(noPrices, s, true, true);
  assert.deepEqual(h.sent, []);
});

test("with another change under way, the pass sends nothing", async () => {
  const s = oneListing();
  meanwhile(() => (mkt.op = "Listing"));
  await mkt.reprice(noPrices, s, true, true);
  assert.deepEqual(h.sent, []);
});

test("a listing hidden while the pass runs is not sent", async () => {
  const s = oneListing();
  meanwhile(() => (mkt.orders = mkt.orders.map((o) => ({ ...o, visible: false }))));
  await mkt.reprice(noPrices, s, true, true);
  assert.deepEqual(h.sent, []);
});

test("a listing repriced while the pass runs is not sent", async () => {
  const s = oneListing();
  meanwhile(() => (mkt.orders = mkt.orders.map((o) => ({ ...o, platinum: 45 }))));
  await mkt.reprice(noPrices, s, true, true);
  assert.deepEqual(h.sent, []);
});

test("Apply automatically turned off during a pass: nothing more is sent", async () => {
  const s = oneListing();
  meanwhile(() => (s.auto = false));
  await mkt.reprice(noPrices, s, true, true);
  assert.deepEqual(h.sent, []);
});

test("Reprice sends no price that no check showed", async () => {
  await mkt.reprice(noPrices, oneListing(), true);
  assert.deepEqual(h.sent, []);
});

test("Reprice sends nothing for a price that went lower since the check", async () => {
  const s = oneListing();
  h.book = [seller(30), seller(30), seller(30)];
  await mkt.reprice(noPrices, s, false);
  // The check's read, gone old enough for Reprice to read the book again.
  mkt.books = { it: { at: h.now - 3 * 60_000, orders: structuredClone(h.book) } };
  h.book = [seller(22), seller(22), seller(22)];
  await mkt.reprice(noPrices, s, true);
  assert.deepEqual(h.sent, []);
});

test("a pass stops after three refused changes", async () => {
  const ids = ["a", "b", "c", "d", "e"];
  market.items = async () => ids.map((i) => ({ ...h.it, id: `i${i}`, slug: `i${i}`, name: `It ${i}` }));
  const s = settings({});
  h.mine = ids.map((i) => order(40, i, { itemId: `i${i}` }));
  h.book = [seller(35), seller(35), seller(35)];
  let tried = 0;
  market.update = (async () => {
    tried++;
    throw new Error("500 server error");
  }) as never;
  await mkt.reprice(noPrices, s, true, true);
  assert.equal(tried, 3);
});
