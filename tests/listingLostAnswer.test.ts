// Changes to a listing whose answer from warframe.market was lost, and the ones that cross another
// (marketStore.svelte.ts): copies added from the listing form are never added twice, and keep the
// listing's own price unless the player types another; a price typed counts as approved once a
// read shows it up; an automatic price never lands over a typed one, nor under a Sold waiting out
// its Undo; and a Sell spares plan that couldn't be sent stays as old as it was.
// Every market call is replaced; nothing reaches the network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { h, mkt, order, seller, settings, timedPass, logText } from "./support/pass";
import { market, type MarketSettings } from "../src/lib/backend";
import type { Model } from "../src/lib/core/model";
import type { MyOrder } from "../src/lib/core/market";

const { SoldWaits } = await import("../src/lib/soldWait.svelte");

const TIMEOUT = "warframe.market didn't answer in time";
/** No inventory read (overlay only, a console): nothing can be counted, what's typed goes. */
const unread = { observedAt: null, inventoryByBase: new Map(), partByName: new Map(), price: () => null, priceMax: () => null, relicPrice: () => null } as unknown as Model;
type Change = { quantity?: number; platinum?: number };

/** What the player's changes come to: each as sent, whether it goes up, and whether an answer comes. */
const site = {
  sent: [] as [string, Change][],
  goesUp: true,
  answers: true,
  /** Called as each read of the listings starts; throw to fail it. */
  onRead: null as (() => void) | null,
};
let s: MarketSettings;
beforeEach(() => {
  Object.assign(site, { sent: [], goesUp: true, answers: true, onRead: null });
  mkt.editing.clear();
  mkt.draftError = null;
  mkt.draftDone = null;
  mkt.bulk = null;
  mkt.books = {};
  mkt.model = unread;
  s = settings({});
  mkt.rules = s;
  const read = market.myOrders;
  market.myOrders = async () => {
    site.onRead?.();
    return read();
  };
  market.update = (async (id: string, c: Change) => {
    site.sent.push([id, c]);
    if (site.goesUp) h.mine = h.mine.map((o) => (o.id === id ? { ...o, ...c } : o));
    if (!site.answers) throw new Error(TIMEOUT);
  }) as never;
  market.close = (async (id: string, n: number) => {
    h.mine = h.mine.flatMap((o) => (o.id !== id ? [o] : o.quantity > n ? [{ ...o, quantity: o.quantity - n }] : []));
  }) as never;
});

let ids = 0;
/** A listing of its own id in each test: the store is one for the file. */
const listing = (platinum: number, quantity: number): MyOrder => order(platinum, `lost${++ids}`, { quantity });
/** The listing form open on the item, over the listings as warframe.market has them. */
async function open(listings: MyOrder[], adding: number, platinum?: number) {
  h.mine = listings;
  mkt.items = [h.it];
  await mkt.refresh(s);
  await mkt.startListing(unread, "It", { quantity: adding });
  assert.ok(mkt.draft, mkt.draftError ?? "the form is open");
  mkt.draft.quantity = adding;
  if (platinum != null) mkt.draft.platinum = platinum;
}
const upNow = (id: string) => h.mine.find((o) => o.id === id)!;

// ------------------------------------------------------------------ copies added, the answer lost

test("2 added to a listing of 3, the answer lost and no read to tell: pressed again after a read shows 5, nothing more is sent", async () => {
  const l = listing(40, 3);
  await open([l], 2, 40);
  site.answers = false;
  // The read just before goes through; none after the change does.
  site.onRead = () => {
    if (site.sent.length) throw new Error("warframe.market didn't answer");
  };
  await mkt.submitDraft();
  assert.equal(site.sent.length, 1);
  assert.equal(upNow(l.id).quantity, 5, "it went through");
  const said = mkt.draftError ?? "";
  // The routine read, then Add pressed again.
  site.onRead = null;
  site.answers = true;
  await mkt.refresh(s);
  await mkt.submitDraft();
  assert.equal(upNow(l.id).quantity, 5, "never 7");
  assert.equal(site.sent.length, 1, "sent once");
  assert.match(said, /may have gone through: check the listing on Orders/);
  assert.equal(mkt.draft, null, "the form closed");
  assert.match(mkt.draftDone ?? "", /^Added 2× It to your listing: now 5 at 40p/);
});

test("2 added, the answer lost: found by the read after it, told as added, sent once", async () => {
  const l = listing(40, 3);
  await open([l], 2, 40);
  site.answers = false;
  await mkt.submitDraft();
  assert.equal(site.sent.length, 1);
  assert.equal(mkt.draft, null);
  assert.match(mkt.draftDone ?? "", /^Added 2× It to your listing: now 5 at 40p/);
});

test("2 added, no answer, and the listing is as it was: said as failed; again, it goes to 5; landing late meanwhile, nothing is sent", async () => {
  for (const late of [false, true]) {
    const l = listing(40, 3);
    site.sent = [];
    await open([l], 2, 40);
    Object.assign(site, { answers: false, goesUp: false });
    await mkt.submitDraft();
    assert.equal(mkt.draftError, TIMEOUT);
    assert.ok(mkt.draft, "the form stays");
    Object.assign(site, { answers: true, goesUp: true });
    if (late) h.mine = h.mine.map((o) => ({ ...o, quantity: 5 }));
    await mkt.submitDraft();
    assert.equal(upNow(l.id).quantity, 5);
    assert.equal(site.sent.length, late ? 1 : 2);
  }
});

test("1 added, no answer, and one sold meanwhile: the count proves nothing, so it says so and sends nothing by itself", async () => {
  const l = listing(40, 3);
  await open([l], 1, 40);
  site.answers = false;
  site.onRead = () => {
    if (site.sent.length) throw new Error("warframe.market didn't answer");
  };
  await mkt.submitDraft();
  site.onRead = null;
  site.answers = true;
  await mkt.refresh(s);
  await mkt.sold(mkt.orders[0], 1);
  await mkt.refresh(s);
  assert.equal(upNow(l.id).quantity, 3, "4, less the one sold");
  await mkt.submitDraft();
  assert.equal(site.sent.length, 1, "not sent again on that press");
  assert.match(mkt.draftError ?? "", /^Nothing sent: the last change got no answer, and the listing has changed since \(3 at 40p now\)/);
});

test("the count added to is the one read just before sending, not the last one held; a read that fails sends nothing", async () => {
  const l = listing(40, 3);
  await open([l], 2, 40);
  // Two sold on the website since the last read.
  h.mine = [{ ...l, quantity: 1 }];
  site.onRead = () => {
    throw new Error("warframe.market didn't answer");
  };
  await mkt.submitDraft();
  assert.deepEqual(site.sent, [], "no read, nothing sent");
  assert.match(mkt.draftError ?? "", /^Nothing sent: your listings couldn't be read first \(warframe\.market didn't answer\)/);
  site.onRead = null;
  await mkt.submitDraft();
  assert.equal(upNow(l.id).quantity, 3, "1 and 2, not 3 and 2");
});

test("the form closed while the listings are read: nothing is sent", async () => {
  await open([listing(40, 3)], 2, 40);
  site.onRead = () => mkt.closeDraft();
  await mkt.submitDraft();
  assert.deepEqual(site.sent, []);
  assert.equal(mkt.draftDone, null);
});

// ------------------------------------------------------------------ the listing's own price

test("copies added keep the listing's own price, whatever the market says, and approve nothing", async () => {
  h.book = [seller(55), seller(55), seller(55)];
  const l = listing(40, 3);
  s = settings({ "it||": 60 }, { approvedFor: { [l.id]: { key: "it||", platinum: 60 } } });
  mkt.rules = s;
  await open([l], 1);
  assert.equal(mkt.draft!.platinum, 40, "the form starts at the listing's price");
  await mkt.submitDraft();
  assert.equal(upNow(l.id).platinum, 40);
  assert.deepEqual(site.sent, [[l.id, { quantity: 4 }]], "no price sent");
  assert.equal(s.approved["it||"], 60, "the approved price stays");
});

test("the listing's price changed since the form opened: the copies added take it, not the one shown before", async () => {
  const l = listing(40, 3);
  await open([l], 1, 40);
  h.mine = [{ ...l, platinum: 35 }];
  await mkt.submitDraft();
  assert.deepEqual({ q: upNow(l.id).quantity, p: upNow(l.id).platinum }, { q: 4, p: 35 });
});

test("a price typed in the form sets every copy, and is approved", async () => {
  const l = listing(40, 3);
  await open([l], 1);
  mkt.draft!.platinum = 55;
  await mkt.submitDraft();
  assert.deepEqual(site.sent, [[l.id, { platinum: 55, quantity: 4 }]]);
  assert.equal(s.approved["it||"], 55);
  assert.equal(s.changes?.["it||"]?.length, 1, "and counted for the cooldown");
});

// ------------------------------------------------------------------ a typed price, the answer lost

test("a price typed on Orders whose answer was lost: approved once a read shows it, and the next pass leaves it an hour", async () => {
  const l = listing(30, 1);
  h.mine = [l];
  h.book = [seller(26), seller(26), seller(26)];
  mkt.items = [h.it];
  s = settings({ "it||": 30 }, { approvedFor: { [l.id]: { key: "it||", platinum: 30 } } });
  mkt.rules = s;
  await mkt.refresh(s);
  site.answers = false;
  assert.equal(await mkt.update(mkt.orders[0], { platinum: 50 }), false);
  assert.equal(s.approved["it||"], 30, "not before a read shows it");
  site.answers = true;
  await timedPass(s);
  assert.equal(upNow(l.id).platinum, 50, logText());
  assert.equal(s.approved["it||"], 50);
  h.now += 2 * 3600e3;
  await timedPass(s);
  assert.equal(upNow(l.id).platinum, 35, "70% of the 50p typed, not of 30p");
});

test("a typed price that never went up isn't approved", async () => {
  const l = listing(30, 1);
  h.mine = [l];
  mkt.items = [h.it];
  s = settings({ "it||": 30 });
  mkt.rules = s;
  await mkt.refresh(s);
  Object.assign(site, { answers: false, goesUp: false });
  await mkt.update(mkt.orders[0], { platinum: 50 });
  await mkt.refresh(s);
  assert.equal(s.approved["it||"], 30);
  assert.equal(s.changes?.["it||"], undefined);
});

/** A listing at 40p, approved at 40p, whose price is typed 20p with no answer. */
async function lostTwenty(up: boolean) {
  const l = listing(40, 1);
  h.mine = [l];
  mkt.items = [h.it];
  s = settings({ "it||": 40 }, { approvedFor: { [l.id]: { key: "it||", platinum: 40 } } });
  mkt.rules = s;
  await mkt.refresh(s);
  Object.assign(site, { answers: false, goesUp: up });
  assert.equal(await mkt.update(mkt.orders[0], { platinum: 20 }), false);
  Object.assign(site, { answers: true, goesUp: true, sent: [] });
  return l;
}

test("a typed 20p that a read shows never went up, then 20p set on the website: the approved price stays 40p", async () => {
  const l = await lostTwenty(false);
  await mkt.refresh(s);
  h.mine = [{ ...l, platinum: 20 }];
  await mkt.refresh(s);
  assert.equal(s.approved["it||"], 40);
  h.book = [seller(10), seller(10), seller(10)];
  h.now += 2 * 3600e3;
  await timedPass(s);
  assert.deepEqual(site.sent, [], "already under 70% of 40p: the timer goes no lower");
});

test("a typed 20p, lower than the approved 40p, that did go up: approved, and the timer stops at 70% of it", async () => {
  const l = await lostTwenty(true);
  await mkt.refresh(s);
  assert.equal(s.approved["it||"], 20);
  assert.equal(s.changes?.["it||"]?.length, 1);
  h.book = [seller(12), seller(12), seller(12)];
  h.now += 2 * 3600e3;
  await timedPass(s);
  assert.equal(upNow(l.id).platinum, 14);
});

test("a price typed in the form that its own read shows never went up isn't kept for a later one", async () => {
  const l = listing(40, 3);
  s = settings({ "it||": 40 }, { approvedFor: { [l.id]: { key: "it||", platinum: 40 } } });
  mkt.rules = s;
  await open([l], 1, 20);
  Object.assign(site, { answers: false, goesUp: false });
  await mkt.submitDraft();
  assert.equal(mkt.draftError, TIMEOUT);
  h.mine = [{ ...l, platinum: 20 }];
  await mkt.refresh(s);
  assert.equal(s.approved["it||"], 40);
});

// ------------------------------------------------------------------ the pass and the player

test("an automatic price already waiting to go lands before the one typed, never after", async () => {
  const l = listing(40, 1);
  h.mine = [l];
  h.book = [seller(35), seller(35), seller(35)];
  mkt.items = [h.it];
  s = settings({ "it||": 40 });
  mkt.rules = s;
  // The pass's change waits (warframe.market asked for a moment); it goes second if it can.
  let go = () => {};
  const waits = new Promise<void>((r) => (go = r));
  const plain = market.update;
  market.update = (async (id: string, c: Change) => {
    if (c.platinum === 35) await waits;
    return plain(id, c, "pc");
  }) as never;
  mkt.books = {};
  const pass = mkt.reprice(unread, s, true, true);
  await new Promise((r) => setTimeout(r, 20));
  const saving = mkt.update(mkt.orders[0], { platinum: 50 });
  await new Promise((r) => setTimeout(r, 20));
  go();
  assert.equal(await saving, true);
  await pass;
  assert.deepEqual(site.sent.map(([, c]) => c.platinum), [35, 50]);
  assert.equal(upNow(l.id).platinum, 50, "the typed price stays");
});

test("a listing with a Sold waiting out its Undo, or on its way, is left alone by the pass; undone, it isn't", async () => {
  const l = listing(40, 2);
  h.mine = [l];
  h.book = [seller(35), seller(35), seller(35)];
  mkt.items = [h.it];
  s = settings({ "it||": 40 });
  let answered = () => {};
  const waits = new SoldWaits(() => new Promise<void>((r) => (answered = r)), 60_000, undefined, undefined, mkt.selling);
  waits.hold(l.id, 1, 2);
  await timedPass(s);
  assert.deepEqual(site.sent, [], "waiting out its Undo");
  waits.commit(l.id);
  await timedPass(s);
  assert.deepEqual(site.sent, [], "on its way");
  answered();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(mkt.selling.has(l.id), false, "let go once answered");
  waits.hold(l.id, 1, 2);
  waits.undo(l.id);
  await timedPass(s);
  assert.deepEqual(site.sent, [[l.id, { platinum: 35 }]], "undone: the pass takes it up again");
});

test("Orders tells the store which listings have a Sold waiting", () => {
  const src = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
  assert.match(src, /new SoldWaits\([\s\S]*?rowWork\.whenFree\(id\) : null\), mkt\.selling\);/);
});

// ------------------------------------------------------------------ a plan that couldn't be sent

test("a Sell spares plan whose Apply ended in an error keeps its own age", async () => {
  const at = h.now - 9 * 60_000;
  mkt.items = [h.it];
  mkt.bulk = { actions: [{ type: "create", item: h.it, rank: null, subtype: null, quantity: 1, platinum: 20, kind: "mod", why: "", priceWhy: "" }], at, books: {}, skipped: new Set() } as never;
  h.readFails = true;
  const r = await mkt.applyBulk(unread, s, {} as never);
  assert.equal(r?.outcome, "stopped");
  assert.equal((mkt.bulk as unknown as { at: number }).at, at, "9 minutes old, not new");
});
