// Posting a buy order from the form (marketStore.svelte.ts › placeBuy), with a fake backend: never
// past warframe.market's 100 orders (sell listings and buy orders together), never twice, and
// never "not posted" about an order that went up. market.* are stand-ins; nothing reaches the
// network.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market } from "../src/lib/backend";
import type { MyOrder } from "../src/lib/core/market";
import { LISTING_LIMIT, noRoomWords } from "../src/lib/core/bulk";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");

const real = { ...market };
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const order = (id: string, type: "sell" | "buy", itemId = `item-${id}`, extra: Partial<MyOrder> = {}): MyOrder => ({ id, itemId, type, platinum: 10, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null, ...extra });
const sells = (n: number) => Array.from({ length: n }, (_, i) => order(`s${i}`, "sell"));
const buys = (n: number) => Array.from({ length: n }, (_, i) => order(`b${i}`, "buy"));
/** The form, open on a relic's radiant refinement. */
const openForm = () => {
  mkt.buyDraft = { itemId: "relic", name: "Lith A1 Relic", slug: "lith_a1_relic", rank: null, maxRank: null, subtype: "radiant", subtypes: ["intact", "exceptional", "flawless", "radiant"], quantity: 1, platinum: 5, topBuy: null, cheapestSell: null, median: null, loading: false };
};
const posted = (id = "new") => order(id, "buy", "relic", { platinum: 5, subtype: "radiant" });
const NO_ANSWER = "warframe.market is unreachable: error sending request (operation timed out)";

/** Counts what is sent: every create, and every read of the orders. */
let creates = 0;
let reads = 0;
/** What the next read of the orders answers (a function, so a test can change it between reads). */
let onSite: () => MyOrder[] = () => [];

beforeEach(async () => {
  Object.assign(market, real);
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.platform = "pc";
  mkt.closeBuy();
  mkt.buyPending = null;
  mkt.error = null;
  mkt.log = [];
  creates = 0;
  reads = 0;
  onSite = () => [];
  market.myOrders = async () => {
    reads++;
    return onSite();
  };
  // A first read, as the 30 s timer has made by the time the form opens.
  await mkt.refresh();
  reads = 0;
});

test("with no room under the 100, counting buy orders, nothing is sent and the form says so first", async () => {
  onSite = () => [...sells(97), ...buys(3)];
  await mkt.refresh();
  assert.equal(mkt.room, 0, "97 listings and 3 buy orders fill the 100");
  market.create = (async () => {
    creates++;
    return posted();
  }) as never;
  openForm();
  const block = mkt.buyBlock;
  assert.ok(block, "the form has its reason before the click");
  assert.match(block!, /100 orders/);
  assert.match(block!, /97 sell listings and 3 buy orders/, "both kinds counted in the words");
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 0, "nothing sent");
  assert.equal(mkt.error, block, "the same words after a press");
  // One slot free: the form may send.
  onSite = () => [...sells(97), ...buys(2)];
  await mkt.refresh();
  assert.equal(mkt.buyBlock, null);
});

test("the words for a full account count both kinds", () => {
  assert.equal(LISTING_LIMIT, 100);
  assert.match(noRoomWords(99, 1), /^warframe\.market allows 100 orders, sell listings and buy orders together, and you have 99 sell listings and 1 buy order$/);
  assert.match(noRoomWords(100, 0), /100 sell listings and no buy orders/);
  assert.match(noRoomWords(1, 99), /1 sell listing and 99 buy orders/);
});

test("a buy order that went up is told as posted when the read after it fails, and is counted", async () => {
  onSite = () => [...sells(10), ...buys(1)];
  await mkt.refresh();
  reads = 0;
  const room = mkt.room;
  market.create = (async () => {
    creates++;
    return posted();
  }) as never;
  market.myOrders = async () => {
    reads++;
    throw new Error(NO_ANSWER);
  };
  openForm();
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 1);
  assert.equal(reads, 1, "one read after it, as before");
  assert.equal(mkt.error, null, "the failed read isn't the post's failure");
  assert.ok(mkt.buys.some((o) => o.id === "new"), "on the buy orders without the read");
  assert.equal(mkt.room, room - 1, "and counted in the room");
  assert.ok(mkt.log.some((l) => /Buy order posted/.test(l.text)));
  // Pressed again on the same form: nothing is sent.
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 1, "never posted twice");
});

test("a good post with a good read: posted once, the form closes unless kept", async () => {
  market.create = (async () => {
    creates++;
    onSite = () => [posted()];
    return posted();
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(), "posted");
  assert.equal(mkt.buyDraft, null);
  assert.equal(creates, 1);
  assert.equal(reads, 1);
  assert.deepEqual(mkt.buys.map((o) => o.id), ["new"]);
});

test("a post with no answer that went up is found in the orders, and isn't sent again", async () => {
  onSite = () => [order("old", "buy", "relic", { subtype: "intact" })];
  await mkt.refresh();
  reads = 0;
  market.create = (async () => {
    creates++;
    onSite = () => [order("old", "buy", "relic", { subtype: "intact" }), posted()];
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "posted", "found on the orders: posted");
  assert.equal(creates, 1);
  assert.equal(reads, 1, "one read to look");
  assert.equal(mkt.error, null);
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 1, "never posted twice");
});

test("a post with no answer that didn't go up is told as not posted, and may be sent again", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 1);
  assert.equal(reads, 1, "looked for once");
  assert.equal(mkt.buyPending, null);
  assert.equal(mkt.buyBlock, null, "known: the form may send it again");
  assert.match(mkt.error ?? "", /unreachable/);
});

test("a post with no answer whose look fails is not known: nothing is sent until a read settles it", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  market.myOrders = async () => {
    reads++;
    throw new Error(NO_ANSWER);
  };
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(creates, 1);
  assert.equal(mkt.buyPending?.state, "unknown");
  assert.match(mkt.buyBlock ?? "", /No answer from warframe\.market/);
  assert.match(mkt.buyBlock ?? "", /Lith A1 Relic/);
  assert.ok(!mkt.log.some((l) => /not posted/i.test(l.text)), "never told as not posted");
  // Pressed again, and another form opened meanwhile: nothing is sent.
  assert.equal(await mkt.placeBuy(true), "not known");
  mkt.buyDraft = { ...mkt.buyDraft!, itemId: "other", name: "Example Part", subtype: null, subtypes: null };
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 1, "nothing sent while it isn't known");
  // The next read that is kept settles it: there it is.
  openForm();
  market.myOrders = async () => {
    reads++;
    return [posted()];
  };
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "posted");
  assert.equal(mkt.buyBlock, null);
  assert.ok(mkt.log.some((l) => /Lith A1 Relic/.test(l.text) && /found on your orders/i.test(l.text)));
  assert.equal(await mkt.placeBuy(true), "posted", "the form that sent it doesn't send it again");
  assert.equal(creates, 1, "never posted twice");
});

test("a read that started before the post can't settle it as not posted", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  // A read on its way from before the press, answered after the look failed.
  let answer!: (o: MyOrder[]) => void;
  market.myOrders = () => new Promise((r) => (answer = r));
  const early = mkt.refresh();
  market.myOrders = async () => {
    throw new Error(NO_ANSWER);
  };
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  answer([]);
  await early;
  assert.equal(mkt.buyPending?.state, "unknown", "still not known");
  assert.ok(mkt.buyBlock);
  // A read that went after it, and shows nothing new: not posted, and the form may send again.
  market.myOrders = async () => [];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "not posted");
  assert.equal(mkt.buyBlock, null);
});

test("a refusal by warframe.market is told as not posted, with no read, and isn't looked for", async () => {
  market.create = (async () => {
    creates++;
    throw new Error("warframe.market rejected the request: 400 Bad Request: {\"error\":\"app.order.limit\"}");
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 1);
  assert.equal(reads, 0, "a clear refusal sends no read");
  assert.equal(mkt.buyPending, null);
  assert.match(mkt.error ?? "", /rejected the request: 400/);
  assert.equal(mkt.buyBlock, null, "a refusal may be tried again by hand");
});

test("only a read of the account and platform it was posted from settles a post that isn't known", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  market.myOrders = async () => {
    throw new Error(NO_ANSWER);
  };
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  // Another platform's orders, without it: they say nothing of it.
  mkt.platform = "xbox";
  market.myOrders = async () => [];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "unknown");
  assert.ok(mkt.buyBlock);
  assert.equal(await mkt.placeBuy(true), "not known");
  // Back on the platform it went to, a read settles it.
  mkt.platform = "pc";
  market.myOrders = async () => [posted()];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "posted");
  assert.equal(creates, 1, "never posted twice");
});

test("after a post settled as not posted, a new press says only what it did", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  market.myOrders = async () => {
    throw new Error(NO_ANSWER);
  };
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  market.myOrders = async () => [];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "not posted");
  // Sent again, refused this time: the refusal is what the form says.
  market.create = (async () => {
    creates++;
    throw new Error("warframe.market rejected the request: 400 Bad Request");
  }) as never;
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 2);
  assert.equal(mkt.buyPending, null, "the earlier post's line is gone");
  assert.match(mkt.error ?? "", /rejected the request: 400/);
});

test("signing out forgets a post that isn't known", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  market.myOrders = async () => {
    throw new Error(NO_ANSWER);
  };
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  market.signOut = async () => {};
  market.account = async () => ({ linked: false, backing: "keyring", profile: null, error: null });
  await mkt.signOut();
  assert.equal(mkt.buyPending, null);
});
