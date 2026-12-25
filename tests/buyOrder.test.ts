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
/** The item list as warframe.market gives it: the relic, an item with no variants, and a mod with ranks. */
const ITEMS = [
  { id: "relic", slug: "lith_a1_relic", gameRef: "/Example/Relic", name: "Lith A1 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] },
  { id: "part", slug: "example_part", gameRef: "/Example/Part", name: "Example Part", maxRank: null, subtypes: null, tags: [] },
  { id: "mod", slug: "example_mod", gameRef: "/Example/Mod", name: "Example Mod", maxRank: 10, subtypes: null, tags: ["mod"] },
] as never;
/**
 * The form opened as the app opens it (`startBuy`: a page's Buy order button, or the form's rank or
 * variant select), then priced at 5p as the player types it. The order book and history read empty.
 */
const openVia = async (name = "Lith A1 Relic", subtype: string | null = "radiant", rank?: number) => {
  await mkt.startBuy(name, { subtype, rank });
  mkt.buyDraft = { ...mkt.buyDraft!, platinum: 5 };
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
  mkt.buyNews = [];
  mkt.items = ITEMS;
  market.book = (async () => []) as never;
  market.history = (async () => []) as never;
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

test("a patron's account has no 100-order limit: the room is never used up and the form isn't held", async () => {
  const was = mkt.account;
  try {
    mkt.account = { linked: true, backing: "keyring", profile: { ...(me as object), subscription: true } as never, error: null };
    onSite = () => [...sells(140), ...buys(3)];
    await mkt.refresh();
    assert.equal(mkt.room, Infinity);
    openForm();
    assert.equal(mkt.buyBlock, null);
    // The same account read as an ordinary one: held at 100.
    mkt.account = { linked: true, backing: "keyring", profile: { ...(me as object), subscription: false } as never, error: null };
    assert.equal(mkt.room, 0);
    assert.match(mkt.buyBlock ?? "", /100 orders/);
  } finally {
    mkt.account = was;
  }
});

test("after a start, nothing is posted before the orders were read once", async () => {
  mkt.ordersAt = null;
  market.create = (async () => {
    creates++;
    return posted();
  }) as never;
  openForm();
  assert.match(mkt.buyBlock ?? "", /Reading your orders on warframe\.market first/);
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 0, "nothing sent");
  assert.equal(reads, 0, "and no read sent for it");
  // The routine read: now it may.
  await mkt.refresh();
  assert.equal(mkt.buyBlock, null);
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 1);
});

test("the words for a full account count both kinds", () => {
  assert.equal(LISTING_LIMIT, 100);
  assert.match(noRoomWords(99, 1), /^warframe\.market allows 100 orders, sell listings and buy orders together, and you have 99 sell listings and 1 buy order$/);
  assert.match(noRoomWords(100, 0), /100 sell listings and no buy orders/);
  assert.match(noRoomWords(1, 99), /1 sell listing and 99 buy orders/);
  assert.match(noRoomWords(99, 0, 1), /99 sell listings and no buy orders, and a buy order whose post got no answer yet$/);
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

test("a post with no answer sends no read: it is not known, nothing is sent, and the routine read finds it", async () => {
  onSite = () => [order("old", "buy", "relic", { subtype: "intact" })];
  await mkt.refresh();
  reads = 0;
  market.create = (async () => {
    creates++;
    onSite = () => [order("old", "buy", "relic", { subtype: "intact" }), posted()];
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(creates, 1);
  assert.equal(reads, 0, "no read the timer wouldn't send");
  assert.equal(mkt.buyPending?.state, "unknown");
  assert.match(mkt.buyBlock ?? "", /No answer from warframe\.market/);
  assert.match(mkt.buyBlock ?? "", /Lith A1 Relic/);
  assert.equal(mkt.error, null, "never told as not posted");
  assert.ok(!mkt.log.some((l) => /not posted/i.test(l.text)), "never told as not posted");
  // Pressed again, and another form opened meanwhile: nothing is sent, and still no read.
  assert.equal(await mkt.placeBuy(true), "not known");
  const form = mkt.buyDraft!;
  mkt.buyDraft = { ...form, itemId: "other", name: "Example Part", subtype: null, subtypes: null };
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 1, "nothing sent while it isn't known");
  assert.equal(reads, 0);
  mkt.buyDraft = form;
  // The timer's read settles it: there it is.
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "posted");
  assert.equal(mkt.buyBlock, null);
  assert.ok(mkt.log.some((l) => /Lith A1 Relic/.test(l.text) && /found on your orders/i.test(l.text)));
  assert.equal(await mkt.placeBuy(true), "posted", "the form that sent it doesn't send it again");
  assert.equal(creates, 1, "never posted twice");
  assert.equal(reads, 1, "only the routine read");
});

test("a post with no answer that didn't go up is told as not posted by the routine read, and may be sent again", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(creates, 1);
  assert.equal(reads, 0, "no read the timer wouldn't send");
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "not posted");
  assert.equal(mkt.buyBlock, null, "known: the form may send it again");
  assert.ok(mkt.log.some((l) => /Lith A1 Relic/.test(l.text) && /not posted/i.test(l.text)));
  market.create = (async () => {
    creates++;
    return posted();
  }) as never;
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 2);
  assert.equal(mkt.buyPending, null);
});

test("a routine read that fails leaves a post not known: nothing is sent until a read settles it", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  market.myOrders = async () => {
    reads++;
    throw new Error(NO_ANSWER);
  };
  await mkt.refresh().catch(() => {});
  assert.equal(mkt.buyPending?.state, "unknown");
  assert.ok(mkt.buyBlock);
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(creates, 1, "nothing sent while it isn't known");
  // Reload on Orders, or the timer's next read: there it is.
  market.myOrders = async () => {
    reads++;
    return [posted()];
  };
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "posted");
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 1, "never posted twice");
  assert.equal(reads, 2, "only the two routine reads");
});

test("a read that started before the post can't settle it as not posted", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  // A read on its way from before the press, answered after the post.
  let answer!: (o: MyOrder[]) => void;
  market.myOrders = () => new Promise((r) => (answer = r));
  const early = mkt.refresh();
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

test("found means the same item, rank and variant: another refinement of the relic isn't the post", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  // A new buy order of the same relic and price at another refinement (made on the website meanwhile).
  onSite = () => [order("web", "buy", "relic", { platinum: 5, subtype: "intact" })];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "not posted");
});

test("found: an order that names no variant counts, erring toward posted", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  onSite = () => [order("new", "buy", "relic", { platinum: 5 })];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "posted");
});

test("found means the price posted too: a new order of the relic at another price isn't the post", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  // Made on the website meanwhile: same relic and refinement, 7p, not the 5p posted.
  onSite = () => [order("web", "buy", "relic", { platinum: 7, subtype: "radiant" })];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "not posted");
});

test("a form opened again after a post with no answer is never unblocked without a word: it says what the read found", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(mkt.buySettledHere, null);
  // Closed, and a new form opened on the same relic and refinement: held while it isn't known.
  mkt.closeBuy();
  await openVia();
  assert.ok(mkt.buyBlock);
  assert.equal(mkt.buySettledElsewhere, null, "nothing found yet");
  onSite = () => [posted()];
  await mkt.refresh();
  assert.equal(mkt.buyPending, null, "the post is found, and no longer held");
  assert.equal(mkt.buySettledHere, null, "this form didn't send it: never Posted, never closed");
  assert.equal(mkt.buyBlock, null);
  // Unblocked with a word: the order the read found, with its price and copies.
  assert.deepEqual(mkt.buySettledElsewhere, { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 });
  assert.equal(creates, 1);
  // Only after that can the player post again here, as a new order of their own.
  market.create = (async () => {
    creates++;
    return posted("second");
  }) as never;
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 2);
  assert.equal(mkt.buySettledElsewhere, null, "pressing Post was the answer to it: it's gone");
});

test("a post settled while no form is open is said on the next form opened on the item, whatever its variant", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  await openVia();
  assert.equal(await mkt.placeBuy(true), "not known");
  // Closed; the routine read finds it with no form open: only the log says so then.
  mkt.closeBuy();
  onSite = () => [posted()];
  await mkt.refresh();
  assert.ok(mkt.log.some((l) => /found on your orders/i.test(l.text)));
  // A form on another item: not its news, and it stays for the relic.
  await openVia("Example Part", null);
  assert.equal(mkt.buySettledElsewhere, null);
  mkt.closeBuy();
  // Opened on the relic's intact refinement: it says what the read found before Post can send.
  await openVia("Lith A1 Relic", "intact");
  assert.equal(mkt.buyBlock, null);
  assert.deepEqual(mkt.buySettledElsewhere, { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 });
  assert.equal(creates, 1);
  // Said once: closed and opened again, the form starts without it.
  mkt.closeBuy();
  await openVia();
  assert.equal(mkt.buySettledElsewhere, null);
});

test("a post found not to have gone up while no form is open is said on the next form on the item", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  await openVia();
  assert.equal(await mkt.placeBuy(true), "not known");
  mkt.closeBuy();
  await mkt.refresh();
  await openVia();
  assert.equal(mkt.buySettledElsewhere?.state, "not posted");
  assert.equal(mkt.buySettledHere, null);
});

test("a form whose rank or variant changed after a post with no answer says what the read found too", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  await openVia();
  assert.equal(await mkt.placeBuy(true), "not known");
  // The variant select opens the form again (startBuy): a new form on the intact refinement.
  await openVia("Lith A1 Relic", "intact");
  assert.equal(mkt.buyDraft?.subtype, "intact");
  onSite = () => [posted()];
  await mkt.refresh();
  assert.equal(mkt.buySettledHere, null);
  assert.equal(mkt.buySettledElsewhere?.state, "posted", "the radiant one went up: said on the intact form");
  assert.equal(mkt.buySettledElsewhere?.label, "Lith A1 Relic (radiant)");
});

test("a read that doesn't find it says so on a form opened again", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  await openVia();
  assert.equal(await mkt.placeBuy(true), "not known");
  mkt.closeBuy();
  await openVia();
  await mkt.refresh();
  assert.equal(mkt.buySettledElsewhere?.state, "not posted");
  assert.equal(mkt.buySettledHere, null);
});

/** A post held on its way: `answer` lets it be taken, `fail` gives it warframe.market's error. */
function heldPost() {
  const held: { answer: (o: MyOrder) => void; fail: (why: string) => void } = { answer: () => {}, fail: () => {} };
  market.create = (() =>
    new Promise((r, j) => {
      creates++;
      held.answer = r;
      held.fail = (why) => j(new Error(why));
    })) as never;
  return held;
}

test("a post taken after its form was closed: the next form isn't told Posted, nor closed", async () => {
  const held = heldPost();
  openForm();
  const press = mkt.placeBuy();
  // Closed, and a second form opened on the item (through startBuy) while the post is out.
  mkt.closeBuy();
  await openVia();
  const next = mkt.buyDraft;
  onSite = () => [posted()];
  held.answer(posted());
  assert.equal(await press, "closed", "not this form's post");
  assert.equal(mkt.buyDraft, next, "the form open now stays open");
  assert.equal(mkt.buySettledHere, null, "never Posted on a form that sent nothing");
  assert.ok(mkt.log.some((l) => /Buy order posted/.test(l.text)), "the log says it went up");
  assert.ok(mkt.buys.some((o) => o.id === "new"), "and it's counted");
  assert.equal(creates, 1);
  // The form open on the item says the first one went up before it can post another.
  assert.deepEqual(mkt.buySettledElsewhere, { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 });
});

test("rank or variant changed while the post is on its way: answered, the form says it went up before posting again", async () => {
  const held = heldPost();
  await openVia();
  const press = mkt.placeBuy(true);
  // The variant select, while the post is out: the form opens again on intact.
  await openVia("Lith A1 Relic", "intact");
  onSite = () => [posted()];
  held.answer(posted());
  assert.equal(await press, "closed", "the intact form didn't send it");
  assert.equal(mkt.buySettledHere, null);
  assert.deepEqual(mkt.buySettledElsewhere, { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 }, "said on the form open now");
  // Changed back to radiant: still on the item, so it still says it; a press now is the player's
  // answer to it, a second order of their own.
  await openVia();
  assert.deepEqual(mkt.buySettledElsewhere, { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 }, "still said on radiant");
  market.create = (async () => {
    creates++;
    return posted("second");
  }) as never;
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 2);
  assert.equal(mkt.buySettledElsewhere, null, "pressing Post was the answer to it");
});

test("a post answered after its form closed, with no form open: the item's next form says it went up", async () => {
  const held = heldPost();
  await openVia();
  const press = mkt.placeBuy(true);
  mkt.closeBuy();
  held.answer(posted());
  assert.equal(await press, "closed");
  // A form on another item first: nothing said there, and nothing dropped.
  await openVia("Example Part", null);
  assert.equal(mkt.buySettledElsewhere, null);
  mkt.closeBuy();
  await openVia("Lith A1 Relic", "intact");
  assert.deepEqual(mkt.buySettledElsewhere, { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 });
  assert.equal(creates, 1);
});

test("a post refused after its form was closed: the next form isn't told Not posted, nor its reason", async () => {
  const held = heldPost();
  openForm();
  const press = mkt.placeBuy(true);
  mkt.closeBuy();
  await openVia();
  held.fail("warframe.market rejected the request: 400 Bad Request");
  assert.equal(await press, "closed");
  assert.equal(mkt.error, null, "nothing on the form open now");
  assert.ok(mkt.log.some((l) => /Lith A1 Relic/.test(l.text) && /not posted/.test(l.text) && /400/.test(l.text)), "the log says why");
});

test("a form opened on the same item while a post is on its way isn't taken for the one that sent it", async () => {
  const held = heldPost();
  openForm();
  const press = mkt.placeBuy(true);
  // Closed, and opened again on the same relic and refinement before the post times out.
  mkt.closeBuy();
  await openVia();
  held.fail(NO_ANSWER);
  assert.equal(await press, "closed");
  assert.equal(mkt.buyPending?.state, "unknown");
  assert.notEqual(mkt.buyPending?.turn, mkt.buyFormTurn, "the sender is the closed form");
  assert.ok(mkt.buyBlock, "the open form is held");
  onSite = () => [posted()];
  await mkt.refresh();
  assert.equal(mkt.buySettledHere, null, "never Posted on a form that sent nothing");
  assert.equal(mkt.buySettledElsewhere?.state, "posted", "it says what was found instead");
  assert.equal(creates, 1);
});

test("the form that sent it is told when the routine read settles it", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  onSite = () => [posted()];
  await mkt.refresh();
  assert.equal(mkt.buySettledHere, "posted");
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
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(reads, 0, "no read the timer wouldn't send");
  assert.equal(mkt.buyHeld, 1, "it takes a place under the 100 on its platform");
  // Another platform's orders, without it: they say nothing of it.
  mkt.platform = "xbox";
  market.myOrders = async () => [];
  await mkt.refresh();
  assert.equal(mkt.buyPending?.state, "unknown");
  assert.equal(mkt.buyHeld, 0, "not under that platform's 100");
  assert.match(mkt.buyBlock ?? "", /posted on another platform/, "but that platform's forms are held too");
  assert.equal(await mkt.placeBuy(true), "not known");
  mkt.buyDraft = { ...mkt.buyDraft!, itemId: "other", name: "Example Part", subtype: null, subtypes: null };
  assert.equal(await mkt.placeBuy(true), "not posted");
  assert.equal(creates, 1, "nothing sent from the other platform's forms");
  openForm();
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
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(reads, 0, "no read the timer wouldn't send");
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

test("another account's post with no answer doesn't hold this account's forms", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.ok(mkt.buyBlock);
  // Signed in to another account over this one: its orders are read, and they say nothing of the post.
  const other = { id: "other", ingameName: "ExampleTrader", platform: "pc", crossplay: true };
  let profile: unknown = other;
  market.signIn = (async () => {}) as never;
  market.account = (async () => ({ linked: true, backing: "keyring", profile, error: null })) as never;
  await mkt.signIn("player@example.invalid", "example");
  assert.equal(mkt.me?.id, "other");
  assert.equal(mkt.buyPending?.state, "unknown", "another account's read doesn't settle it");
  assert.equal(mkt.buyHoldsHere, false);
  assert.equal(mkt.buyHeld, 0);
  assert.equal(mkt.buyBlock, null, "not held by a post it can't read");
  // Signed in back to the account it was posted from, its read failing: held again, still not known.
  profile = me;
  market.myOrders = async () => {
    reads++;
    throw new Error(NO_ANSWER);
  };
  await mkt.signIn("player@example.invalid", "example");
  assert.equal(mkt.me?.id, "me");
  assert.equal(mkt.buyPending?.state, "unknown");
  assert.ok(mkt.buyBlock, "held again on its own account");
  // Its next read settles it.
  market.myOrders = async () => {
    reads++;
    return [posted()];
  };
  await mkt.refresh();
  assert.equal(mkt.buySettledHere, "posted", "the form that sent it, still open, says so");
  assert.equal(creates, 1);
});

test("a post not known while the account isn't known now says that, not another platform", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  // The account read back without its id: whose orders are here isn't known.
  mkt.account = { linked: true, backing: "keyring", profile: { ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  assert.equal(mkt.whose, null);
  assert.match(mkt.buyBlock ?? "", /account isn't known now/);
  assert.doesNotMatch(mkt.buyBlock ?? "", /another platform/);
});

test("signing out forgets a post that isn't known", async () => {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  openForm();
  assert.equal(await mkt.placeBuy(true), "not known");
  assert.equal(reads, 0, "no read the timer wouldn't send");
  market.signOut = async () => {};
  market.account = async () => ({ linked: false, backing: "keyring", profile: null, error: null });
  await mkt.signOut();
  assert.equal(mkt.buyPending, null);
});

/** A post with no answer from a form on `name`, closed, then found by the routine read with no form open. */
async function settledWhileClosed(name: string, subtype: string | null, rank: number | undefined, found: MyOrder) {
  market.create = (async () => {
    creates++;
    throw new Error(NO_ANSWER);
  }) as never;
  await openVia(name, subtype, rank);
  assert.equal(await mkt.placeBuy(true), "not known");
  mkt.closeBuy();
  onSite = () => [found];
  await mkt.refresh();
  assert.equal(mkt.buyPending, null);
}
/** The next post goes up: a second order of the player's own. */
const secondPost = (found: MyOrder) => {
  market.create = (async () => {
    creates++;
    return { ...found, id: "second" };
  }) as never;
};

test("a relic: the word stays while the form moves to the refinement posted, and goes with Post", async () => {
  await settledWhileClosed("Lith A1 Relic", "radiant", undefined, posted());
  // The next form opens on the first refinement, as a page's Buy order button opens it.
  await mkt.startBuy("Lith A1 Relic");
  assert.equal(mkt.buyDraft?.subtype, "intact");
  const said = { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 };
  assert.deepEqual(mkt.buySettledElsewhere, said);
  // The variant select, on to the refinement posted: still said, before Post can send.
  await openVia("Lith A1 Relic", "flawless");
  assert.deepEqual(mkt.buySettledElsewhere, said, "a variant changed doesn't use it up");
  await openVia("Lith A1 Relic", "radiant");
  assert.deepEqual(mkt.buySettledElsewhere, said, "nor a second change");
  assert.equal(creates, 1);
  secondPost(posted());
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(creates, 2);
  assert.equal(mkt.buySettledElsewhere, null, "Post was the answer to it");
});

test("a relic: the word goes when the form moves to another item, not before", async () => {
  await settledWhileClosed("Lith A1 Relic", "radiant", undefined, posted());
  await mkt.startBuy("Lith A1 Relic");
  assert.equal(mkt.buySettledElsewhere?.state, "posted");
  // The open form taken to another item (another page's Buy order button): it said it, so it goes.
  await openVia("Example Part", null);
  assert.equal(mkt.buySettledElsewhere, null);
  mkt.closeBuy();
  await openVia();
  assert.equal(mkt.buySettledElsewhere, null);
});

test("a ranked mod: the word stays while the form moves to the rank posted", async () => {
  const mod = order("new", "buy", "mod", { platinum: 5, rank: 5 });
  await settledWhileClosed("Example Mod", null, 5, mod);
  // The next form opens on rank 0.
  await mkt.startBuy("Example Mod");
  assert.equal(mkt.buyDraft?.rank, 0);
  const said = { state: "posted", label: "Example Mod R5", platinum: 5, quantity: 1 };
  assert.deepEqual(mkt.buySettledElsewhere, said);
  // The rank select, on to the rank posted: still said there.
  await openVia("Example Mod", null, 5);
  assert.equal(mkt.buyDraft?.rank, 5);
  assert.deepEqual(mkt.buySettledElsewhere, said, "a rank changed doesn't use it up");
  assert.equal(creates, 1);
  secondPost(mod);
  assert.equal(await mkt.placeBuy(true), "posted");
  assert.equal(mkt.buySettledElsewhere, null);
  // Closed and opened again: said once.
  mkt.closeBuy();
  await openVia("Example Mod", null, 5);
  assert.equal(mkt.buySettledElsewhere, null);
});

test("signing out keeps the word: signed in again on the same account, the item's next form says it", async () => {
  await settledWhileClosed("Lith A1 Relic", "radiant", undefined, posted());
  let profile: unknown = null;
  market.signOut = async () => {};
  market.signIn = (async () => {}) as never;
  market.account = (async () => ({ linked: profile != null, backing: "keyring", profile, error: null })) as never;
  await mkt.signOut();
  assert.equal(mkt.linked, false);
  // Another account signed in: not its post, so not said there.
  profile = { id: "other", ingameName: "ExampleTrader", platform: "pc", crossplay: true };
  await mkt.signIn("player@example.invalid", "example");
  assert.equal(mkt.me?.id, "other");
  await openVia();
  assert.equal(mkt.buySettledElsewhere, null, "never said on another account");
  mkt.closeBuy();
  await mkt.signOut();
  // The account it was posted from, signed in again: said before Post can send.
  profile = me;
  await mkt.signIn("player@example.invalid", "example");
  assert.equal(mkt.me?.id, "me");
  await openVia("Lith A1 Relic", "intact");
  assert.deepEqual(mkt.buySettledElsewhere, { state: "posted", label: "Lith A1 Relic (radiant)", platinum: 5, quantity: 1 });
  assert.equal(creates, 1);
});

test("a word kept while no account was known is never said on an account", async () => {
  // The account read back without its id: whose orders these are isn't known.
  mkt.account = { linked: true, backing: "keyring", profile: { ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  assert.equal(mkt.whose, null);
  const held = heldPost();
  await openVia();
  const press = mkt.placeBuy(true);
  mkt.closeBuy();
  held.answer(posted());
  assert.equal(await press, "closed");
  assert.equal(mkt.buyNews.length, 1);
  assert.equal(mkt.buyNews[0].whose, null, "kept with no account");
  // The account known now: not said on it, whichever it is.
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  await openVia();
  assert.equal(mkt.buySettledElsewhere, null, "not said on this account");
  mkt.closeBuy();
  mkt.account = { linked: true, backing: "keyring", profile: { id: "other", ingameName: "ExampleTrader", platform: "pc", crossplay: true }, error: null } as never;
  await openVia();
  assert.equal(mkt.buySettledElsewhere, null, "nor on another");
  assert.equal(mkt.buyNews.length, 1, "and a form on an account doesn't use it up");
});
