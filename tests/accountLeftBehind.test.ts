// What goes after a platform switch or a sign-out (marketStore.svelte.ts), what Remove all and the
// buy form do, the last-copy memory before the listings are read, and whose asks count.
// Every market call is replaced; nothing reaches the network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { h, mkt, order, seller } from "./support/pass";
import { market } from "../src/lib/backend";
import { competitor } from "../src/lib/core/market";
import { LastCopyHiding } from "../src/lib/lastCopyHiding";

const { rivens } = await import("../src/lib/rivenStore.svelte");

beforeEach(() => {
  market.setPlatform = (async () => {}) as never;
  market.signOut = (async () => {}) as never;
  market.account = (async () => ({ linked: false, profile: null, backing: "file", error: null })) as never;
});

// ------------------------------------------------------------------ platform switch

/** Switches to Xbox with everything the old platform's reads left filled in, then back to PC. */
const afterSwitch = async (fill: () => void, check: () => void) => {
  const s = { lastCheck: 1 as number | null };
  await mkt.usePlatform("pc", s);
  fill();
  await mkt.usePlatform("xbox", s);
  check();
  await mkt.usePlatform("pc", s);
};

test("after a platform switch no order book read for the old one is left", () =>
  afterSwitch(
    () => (mkt.books = { x: { at: h.now, orders: [] } }),
    () => assert.deepEqual(mkt.books, {}),
  ));

test("after a platform switch the price history is read again", async () => {
  let reads = 0;
  market.history = (async () => {
    reads++;
    return [];
  }) as never;
  await mkt.usePlatform("pc");
  await mkt.history("it");
  await mkt.usePlatform("xbox");
  await mkt.history("it");
  await mkt.usePlatform("pc");
  assert.equal(reads, 2);
});

test("after a platform switch no cheap buy found on the old one is left", () =>
  afterSwitch(
    () => (mkt.deals = [{} as never]),
    () => assert.deepEqual(mkt.deals, []),
  ));

test("after a platform switch no riven search of the old one is left", () =>
  afterSwitch(
    () => (rivens.results = { x: { at: h.now, auctions: [] } } as never),
    () => assert.deepEqual(rivens.results, {}),
  ));

test("after a platform switch the check saved by an earlier run counts for nothing", () =>
  afterSwitch(
    () => {},
    () => assert.equal(mkt.lastCheckOf({ lastCheck: h.now, every: 24 * 60 }), null),
  ));

// ------------------------------------------------------------------ sign-out

test("signing out empties the buy orders", async () => {
  mkt.buys = [{ ...order(10, "b"), type: "buy" }];
  await mkt.signOut();
  assert.deepEqual(mkt.buys, []);
});

test("signing out forgets the online status", async () => {
  mkt.status = "online" as never;
  await mkt.signOut();
  assert.equal(mkt.status, null);
});

test("signing out forgets the riven auctions before the account is read again", async () => {
  // A read of the auctions that landed while the sign-out was on its way.
  market.signOut = (async () => {
    rivens.mine = [{ id: "r" } as never];
  }) as never;
  let atRead = -1;
  market.account = (async () => {
    atRead = rivens.mine.length;
    return { linked: false, profile: null, backing: "file", error: null };
  }) as never;
  await mkt.signOut();
  assert.equal(atRead, 0);
});

// ------------------------------------------------------------------ Remove all, the buy form

test("Remove all pressed twice at once removes each listing once", async () => {
  const gone: string[] = [];
  market.remove = (async (id: string) => {
    gone.push(id);
  }) as never;
  h.mine = [order(10, "a")];
  mkt.orders = h.mine.slice();
  await Promise.all([mkt.removeAll(), mkt.removeAll()]);
  assert.deepEqual(gone, ["a"]);
});

test("Remove all reads the listings first: it takes down the ones warframe.market has now", async () => {
  const gone: string[] = [];
  market.remove = (async (id: string) => {
    gone.push(id);
  }) as never;
  h.mine = [order(10, "a"), order(10, "b")];
  mkt.orders = [];
  await mkt.removeAll();
  assert.deepEqual(gone, ["a", "b"]);
});

test("Remove all stops after three refusals", async () => {
  const tried: string[] = [];
  market.remove = (async (id: string) => {
    tried.push(id);
    throw new Error("500 server error");
  }) as never;
  h.mine = ["a", "b", "c", "d", "e"].map((i) => order(10, i));
  assert.equal((await mkt.removeAll())?.done, 0);
  assert.deepEqual(tried, ["a", "b", "c"]);
});

test("the buy form never proposes to pay the cheapest seller's price or more", async () => {
  mkt.items = [h.it];
  mkt.books = {};
  h.book = [{ ...seller(20), id: "b1", type: "buy" } as never, seller(20)];
  market.history = (async () => null) as never;
  await mkt.startBuy("It");
  assert.equal(mkt.buyDraft?.platinum, 19);
  mkt.closeBuy();
});

// ------------------------------------------------------------------ last copy, asks

test("the last-copy memory is kept while the listings haven't been read", async () => {
  mkt.orders = [];
  const lc = { optIn: true, minutes: 10, hidden: [{ id: "a", at: 1 }] };
  await new LastCopyHiding(mkt as never, () => lc as never).showDue();
  assert.equal(lc.hidden.length, 1);
});

test("sellers the player can't trade with don't count in what sellers ask", () => {
  const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true };
  const s = (id: string, platinum: number, platform: string) => ({ id, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, user: { id: `u${id}`, ingameName: id, status: "ingame", platform, crossplay: true } });
  const mine = [s("a", 20, "pc"), s("b", 21, "pc")];
  const c = (book: unknown[]) => competitor(order(20) as never, book as never, me as never, null);
  assert.deepEqual(c([...mine, s("x", 1, "switch"), s("y", 1, "switch")]), c(mine));
});
