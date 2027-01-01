// A failed Sold on Orders (rowWork.svelte.ts › soldOnRow, core/soldMarks.ts): Try again, and the
// first send after the Undo wait, count the copies the trades from the game marked since the click
// from the trades' own sales, so copies added to the listing from outside the row don't hide a
// trade's marking; a fall nobody explains still counts, erring low. A send that ended unclearly (it
// may have gone through) says so, holds its row and its Try again until a read of the listings
// newer than the failure is in, then sends what is still owed, or offers to log the sale that most
// likely went through, sending nothing. The store drops a read that left before a failed Sold put
// its copies back (marketStore › sold), so that read is never taken for the newer one.
import { settle } from "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as marks from "../src/lib/core/soldMarks";
import { soldFailure } from "../src/lib/core/soldOut";
import { market } from "../src/lib/backend";
import type { Sale } from "../src/lib/backend";
import type { MyOrder } from "../src/lib/core/market";

const { RowWork, soldOnRow } = await import("../src/lib/rowWork.svelte");
const { SoldWaits } = await import("../src/lib/soldWait.svelte");
const { mkt } = await import("../src/lib/marketStore.svelte");

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits until `ok()` holds, looking every few ms: a slow machine makes it take longer, never fail. */
async function eventually(ok: () => boolean, what: string, ms = 15_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`still not so after ${ms} ms: ${what}`);
    await later(5);
  }
}

/** warframe.market's words for a refusal (a 4xx), and for a server error (a 5xx), which may come after the change was made. */
const REFUSED = "warframe.market rejected the request: 409 Conflict";
const SERVER_ERROR = "warframe.market rejected the request: 502 Bad Gateway";
const COULDNT = "Couldn't mark sold";
const MAYBE = "Sold may or may not have gone through";

/** A trade from the game marking `count` copies of listing `id` sold: the listing lowered, and its sale saying so. */
function tradeMarks(listings: { id: string; quantity: number }[], sales: Sale[], id: string, count: number) {
  const l = listings.find((x) => x.id === id)!;
  l.quantity -= count;
  if (l.quantity < 1) listings.splice(listings.indexOf(l), 1);
  sales.unshift({ at: Date.now(), item: "Example Prime Set", rank: null, quantity: count, platinum: 45, trade: `trade-${sales.length}`, lowered: { listing: id, count, at: Date.now() } });
}

/**
 * Orders' Sold, as its row sends it (Orders.svelte › recordSale, commitSale, sendSale): SoldWaits,
 * the click's time, soldOnRow with its check. `answer` stands in for warframe.market: true when it
 * took the Sold, or the failure's words. `readIn()` stands in for the routine read of the listings
 * coming in (Orders' nextRead).
 */
function soldRow(rows: InstanceType<typeof RowWork>, listings: { id: string; quantity: number }[], sales: Sale[], answer: (n: number) => Promise<true | string>, ms = 20) {
  const sent: number[] = [];
  const logged: number[] = [];
  const nothings: string[] = [];
  const readers: (() => void)[] = [];
  const clicks = new Map<string, number>();
  const waits = new SoldWaits(
    (id, n, from) => {
      const click = { n, at: from ?? 0, since: clicks.get(id) ?? Date.now() };
      const left = () => marks.copiesLeftToSend(listings, id, n, click.at, marks.tradesMarked?.(sales, id, click.since) ?? 0);
      const first = left();
      if (first < 1) return;
      let last: { count: number; quantity: number; at: number } | null = null;
      const check = {
        unclear: (why: string) => soldFailure(why) === "unclear",
        read: () => new Promise<void>((r) => readers.push(r)),
        verdict: () => marks.soldChecked({ orders: listings, sales, id, n: click.n, quantityAtClick: click.at, clickAt: click.since, sent: last!.count, quantityAtSend: last!.quantity, sentAt: last!.at }),
        log: (k: number) => void logged.push(k),
      };
      return soldOnRow(rows, id, first, left, true, async (count, recount) => {
        const m = recount ? recount() : count;
        if (m < 1) return null;
        const l = listings.find((x) => x.id === id);
        last = { count: Math.min(m, l?.quantity ?? m), quantity: l?.quantity ?? 0, at: Date.now() };
        sent.push(m);
        const a = await answer(m);
        if (a !== true) throw new Error(a);
      }, () => void nothings.push(id), check);
    },
    ms,
    undefined,
    (id) => (rows.busy(id) ? rows.whenFree(id) : null),
  );
  const hold = (id: string, n: number, quantity: number) => {
    clicks.set(id, Date.now());
    waits.hold(id, n, quantity);
  };
  const readIn = () => {
    for (const r of readers.splice(0)) r();
  };
  return { hold, sent, logged, nothings, readIn };
}
/** Answers with each of `words` in turn (true: taken), then takes every Sold. */
const answers = (...words: (true | string)[]) => async () => words.shift() ?? true;

// ---- case 1: a raise from outside the row doesn't hide a trade's marking

test("Try again after a refused Sold of 2 on 2: raised to 5 from outside the row, then a trade marks 1 (4 left): it sends 1", async () => {
  const rows = new RowWork(() => "Example refusal");
  const listings = [{ id: "a", quantity: 2 }];
  const sales: Sale[] = [];
  const s = soldRow(rows, listings, sales, answers(REFUSED));
  s.hold("a", 2, 2);
  await eventually(() => rows.jobs.get("a").state === "failed", "the first send refused");
  assert.deepEqual(s.sent, [2]);
  listings[0].quantity = 5;
  tradeMarks(listings, sales, "a", 1);
  rows.retryOf.a();
  await eventually(() => rows.jobs.get("a").state === "done", "Try again through");
  assert.deepEqual(s.sent, [2, 1], "one copy of the click was marked by the trade: one is sent");
  assert.equal(rows.jobs.get("a").note, "Sold 1");
});

test("the first send after the wait counts the same way: raised to 5 and a trade marking 1 inside the wait, it sends 1", async () => {
  const rows = new RowWork(() => "Example refusal");
  const listings = [{ id: "a", quantity: 2 }];
  const sales: Sale[] = [];
  const s = soldRow(rows, listings, sales, answers(true), 60);
  s.hold("a", 2, 2);
  listings[0].quantity = 5;
  tradeMarks(listings, sales, "a", 1);
  await eventually(() => rows.jobs.get("a").state === "done", "the Sold through");
  assert.deepEqual(s.sent, [1]);
});

test("the count: the more of the trades' markings since the click and the listing's fall, never more than listed", () => {
  assert.equal(marks.copiesToSend(2, 2, 4, 1), 1, "a raise hides the fall, not the trade's marking");
  assert.equal(marks.copiesToSend(2, 3, 2, 1), 1, "a trade's marking and the fall it made count once");
  assert.equal(marks.copiesToSend(2, 3, 2, 0), 1, "a fall nobody explains still counts");
  assert.equal(marks.copiesToSend(2, 2, 7, 2), 0, "every copy clicked marked by trades: nothing");
  assert.equal(marks.copiesToSend(3, 3, 1, 0), 1, "never more than listed");
  assert.equal(marks.copiesToSend(2, 2, 2), 2, "nothing marked: the click's count");
  const sales: Sale[] = [
    { at: 1, item: "X", rank: null, quantity: 1, platinum: 1, trade: "t1", lowered: { listing: "a", count: 1, at: 1000 } },
    { at: 1, item: "X", rank: null, quantity: 2, platinum: 1, trade: "t2", lowered: { listing: "a", count: 2, at: 3000 } },
    { at: 1, item: "X", rank: null, quantity: 4, platinum: 1, trade: "t3", lowered: { listing: "b", count: 4, at: 3000 } },
    { at: 1, item: "X", rank: null, quantity: 1, platinum: 1 },
  ];
  assert.equal(marks.tradesMarked(sales, "a", 2000), 2, "only this listing's markings since the click");
  assert.equal(marks.tradesMarked(sales, "a", 0), 3);
  assert.equal(marks.copiesLeftToSend([{ id: "a", quantity: 5 }], "a", 2, 2, 1), 1);
  assert.equal(marks.copiesLeftToSend([], "a", 2, 2, 0), 0, "a listing gone: nothing");
});

// ---- case 2: as on main

test("Try again after a refused Sold of 2 on 3, a trade marking 1 since: it sends 1, as before", async () => {
  const rows = new RowWork(() => "Example refusal");
  const listings = [{ id: "a", quantity: 3 }];
  const sales: Sale[] = [];
  const s = soldRow(rows, listings, sales, answers(REFUSED));
  s.hold("a", 2, 3);
  await eventually(() => rows.jobs.get("a").state === "failed", "the first send refused");
  tradeMarks(listings, sales, "a", 1);
  rows.retryOf.a();
  await eventually(() => rows.jobs.get("a").state === "done", "Try again through");
  assert.deepEqual(s.sent, [2, 1]);
});

test("Try again after a refused Sold of 2 on 3, the quantity saved lower to 2 from outside with no trade: it still sends fewer, 1", async () => {
  const rows = new RowWork(() => "Example refusal");
  const listings = [{ id: "a", quantity: 3 }];
  const s = soldRow(rows, listings, [], answers(REFUSED));
  s.hold("a", 2, 3);
  await eventually(() => rows.jobs.get("a").state === "failed", "the first send refused");
  listings[0].quantity = 2;
  rows.retryOf.a();
  await eventually(() => rows.jobs.get("a").state === "done", "Try again through");
  assert.deepEqual(s.sent, [2, 1]);
});

// ---- case 3: an unclear end waits for the read, then sends what is owed or offers to log

test("an unclear end holds the row and its Try again past the failure's time until the next read; the copies gone, it offers to log the sale and sends nothing", async () => {
  // A failure fades from a row after failMs: here 30 ms, so the test can outlast it.
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 3 }];
  const s = soldRow(rows, listings, [], answers(SERVER_ERROR));
  s.hold("a", 2, 3);
  await eventually(() => rows.jobs.get("a").state === "failed", "the first send failed");
  assert.equal(rows.doubt?.a?.stage, "checking", "the row says it is checking");
  assert.equal(rows.words.a.fail, MAYBE, "it may have gone through, never \"couldn't\"");
  await later(120);
  assert.equal(rows.doubt?.a?.stage, "checking", "still on the row after the failure's own time, however long the read takes");
  assert.equal(rows.free("a"), false, "the row is held: Try again and the row's other actions wait");
  assert.equal(rows.anyChecking(), true, "Remove all my listings waits too: copies it took off would read as this Sold gone");
  rows.retryOf.a();
  let saves = 0;
  assert.equal(await rows.act("a", { working: "Saving…", done: "Saved", fail: "Couldn't save" }, async () => void saves++), false);
  await settle();
  assert.deepEqual(s.sent, [2], "Try again sent nothing meanwhile");
  assert.equal(saves, 0, "and a Save didn't run");
  // warframe.market had made it: the read shows the two copies gone, and no trade explains it.
  listings[0].quantity = 1;
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "gone", "the read in");
  assert.equal(rows.doubt.a.count, 2);
  assert.match(marks.soldDoubtWords("gone", 2), /shows the 2 gone, and no trade from the game marked them: the Sold most likely went through\. No sale was logged/);
  assert.match(marks.soldDoubtWords("gone", 2), /Copies taken off the listing another way since the Sold \(Remove all my listings, Sell spares, the website\) look the same\./, "a fall from outside the row reads the same: the words say so");
  assert.equal(rows.anyChecking(), false, "the read in, Remove all my listings is offered again");
  assert.deepEqual(s.sent, [2], "nothing sent");
  assert.deepEqual(s.logged, [], "nothing logged by itself");
  rows.doubt.a.log();
  await eventually(() => rows.jobs.get("a").state === "done", "logged");
  assert.deepEqual(s.logged, [2], "Log 2 sold logs the 2 sent, once");
  assert.equal(rows.jobs.get("a").note, "Logged 2 sold");
  assert.equal(rows.doubt.a, undefined);
  assert.deepEqual(s.sent, [2], "and sends nothing");
});

test("an unclear end on a Sold of all the copies: the listing gone in the read, the row still offers to log them", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 2 }];
  const s = soldRow(rows, listings, [], answers(SERVER_ERROR));
  s.hold("a", 2, 2);
  await eventually(() => rows.doubt?.a?.stage === "checking", "checking");
  listings.splice(0, 1);
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "gone", "the read in");
  assert.equal(rows.doubt.a.count, 2);
  assert.deepEqual(s.sent, [2]);
});

test("an unclear end whose copies the read still lists: Try again then sends them, counted as any Try again", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 3 }];
  const s = soldRow(rows, listings, [], answers(SERVER_ERROR));
  s.hold("a", 2, 3);
  await eventually(() => rows.doubt?.a?.stage === "checking", "checking");
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "listed", "the read in");
  assert.equal(rows.doubt.a.count, 2);
  assert.match(marks.soldDoubtWords("listed", 2), /still lists the copies, so it most likely didn't go through\. Try again sends 2, but may ask first when a trade since then could be this sale\.$/);
  assert.equal(rows.free("a"), true, "Try again can be pressed");
  rows.retryOf.a();
  await eventually(() => rows.jobs.get("a").state === "done", "Try again through");
  assert.deepEqual(s.sent, [2, 2]);
  assert.equal(rows.doubt.a, undefined);
});

test("an unclear end on 2 of 2, then raised to 5 from outside and a trade marking 1 (4 listed): the read shows them listed, and Try again sends 1", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 2 }];
  const sales: Sale[] = [];
  const s = soldRow(rows, listings, sales, answers(SERVER_ERROR));
  s.hold("a", 2, 2);
  await eventually(() => rows.doubt?.a?.stage === "checking", "checking");
  listings[0].quantity = 5;
  tradeMarks(listings, sales, "a", 1);
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "listed", "the read in");
  assert.equal(rows.doubt.a.count, 1);
  rows.retryOf.a();
  await eventually(() => rows.jobs.get("a").state === "done", "Try again through");
  assert.deepEqual(s.sent, [2, 1]);
});

test("an unclear end whose copies trades from the game then marked: nothing to send or log, and the row goes back", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 2 }];
  const sales: Sale[] = [];
  const s = soldRow(rows, listings, sales, answers(SERVER_ERROR));
  s.hold("a", 2, 2);
  await eventually(() => rows.doubt?.a?.stage === "checking", "checking");
  tradeMarks(listings, sales, "a", 2);
  s.readIn();
  await eventually(() => rows.doubt?.a === undefined, "the read in");
  assert.deepEqual(s.sent, [2]);
  assert.deepEqual(s.logged, []);
  assert.deepEqual(s.nothings, ["a"], "the row lets go of its marks");
  assert.equal(rows.jobs.get("a").state, "idle");
});

test("a fall smaller than the Sold isn't the Sold (a close takes all its copies or none): it counts as sold elsewhere, and a second unclear end is judged from its own send", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 3 }];
  const s = soldRow(rows, listings, [], answers(SERVER_ERROR, SERVER_ERROR));
  s.hold("a", 2, 3);
  await eventually(() => rows.doubt?.a?.stage === "checking", "checking");
  // One copy taken off on the website meanwhile: 2 listed.
  listings[0].quantity = 2;
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "listed", "the read in");
  assert.equal(rows.doubt.a.count, 1, "the fall nobody explains counts, erring low");
  rows.retryOf.a();
  await eventually(() => rows.doubt?.a?.stage === "checking", "Try again ended unclearly too");
  assert.deepEqual(s.sent, [2, 1]);
  // That one didn't go either: the listing still holds 2. Not taken for the Sold: the earlier fall was before this send.
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "listed", "the read in");
  assert.equal(rows.doubt.a.count, 1);
});

test("the verdict after the read (soldChecked)", () => {
  const base = { sales: [] as Sale[], id: "a", n: 2, quantityAtClick: 3, clickAt: 0, sent: 2, quantityAtSend: 3, sentAt: 0 };
  assert.deepEqual(marks.soldChecked({ ...base, orders: [{ id: "a", quantity: 1 }] }), { kind: "gone", log: 2 });
  assert.deepEqual(marks.soldChecked({ ...base, orders: [] }), { kind: "gone", log: 2 }, "the listing closed");
  assert.deepEqual(marks.soldChecked({ ...base, orders: [{ id: "a", quantity: 3 }] }), { kind: "listed", send: 2 });
  assert.deepEqual(marks.soldChecked({ ...base, orders: [{ id: "a", quantity: 2 }] }), { kind: "listed", send: 1 }, "a fall of 1 isn't a close of 2");
  const traded: Sale[] = [{ at: 5, item: "X", rank: null, quantity: 1, platinum: 1, trade: "t", lowered: { listing: "a", count: 1, at: 5 } }];
  assert.deepEqual(marks.soldChecked({ ...base, sales: traded, orders: [{ id: "a", quantity: 2 }] }), { kind: "listed", send: 1 }, "a trade explains the fall");
  assert.deepEqual(marks.soldChecked({ ...base, sales: traded, orders: [] }), { kind: "gone", log: 2 }, "the Sold and a trade: closed");
  const both: Sale[] = [{ at: 5, item: "X", rank: null, quantity: 3, platinum: 1, trade: "t", lowered: { listing: "a", count: 3, at: 5 } }];
  assert.deepEqual(marks.soldChecked({ ...base, sales: both, orders: [] }), { kind: "none" }, "trades marked them all");
});

test("only a read of the same account and platform answers the wait: another account's listings, without the listing, never read as its copies gone", () => {
  const w = { seen: 100, whose: "me@pc" };
  assert.equal(marks.readAnswers(w, 200, "me@pc"), true, "a newer read of the same account");
  assert.equal(marks.readAnswers(w, 100, "me@pc"), false, "the read the wait began with");
  assert.equal(marks.readAnswers(w, null, null), false, "signed out");
  assert.equal(marks.readAnswers(w, 200, "other@pc"), false, "another account");
  assert.equal(marks.readAnswers(w, 200, "me@ps4"), false, "another platform");
  assert.equal(marks.readAnswers(w, 300, "me@pc"), true, "back on the first account, its next read");
  // A wait begun after a sign-out (no read on screen, no account): Orders waits on the account the
  // Sold went out on, so the first read once signed in again to it answers. These two pin the rule
  // only: which account Orders hands the wait (the send's) is not under test here.
  assert.equal(marks.readAnswers({ seen: null, whose: "me@pc" }, 200, "me@pc"), true, "signed in again to the Sold's account");
  assert.equal(marks.readAnswers({ seen: null, whose: null }, 200, "me@pc"), false, "a wait with no account is never answered: why Orders takes the send's");
  // Through the verdict: the listing absent from another account's read would have read as gone.
  const base = { sales: [] as Sale[], id: "a", n: 2, quantityAtClick: 3, clickAt: 0, sent: 2, quantityAtSend: 3, sentAt: 0 };
  assert.deepEqual(marks.soldChecked({ ...base, orders: [] }), { kind: "gone", log: 2 }, "why that read must not answer");
});

// ---- case 4: the row's words say what is known

test("the row's words: a refusal says \"Couldn't mark sold\" and holds nothing; an unclear end says it may have gone through", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 3 }, { id: "b", quantity: 3 }];
  const s = soldRow(rows, listings, [], async () => REFUSED);
  s.hold("a", 1, 3);
  await eventually(() => rows.jobs.get("a").state === "failed", "refused");
  assert.equal(rows.words.a.fail, COULDNT);
  assert.equal(rows.doubt?.a, undefined, "a refusal is known: no check");
  assert.equal(rows.free("a"), true, "Try again at once");
  const rows2 = new RowWork(() => "Example refusal", 30);
  const s2 = soldRow(rows2, listings, [], async () => "warframe.market is unreachable: connection reset");
  s2.hold("b", 1, 3);
  await eventually(() => rows2.jobs.get("b").state === "failed", "cut off");
  assert.equal(rows2.words.b.fail, MAYBE);
  assert.doesNotMatch(rows2.words.b.fail, /couldn't/i);
  assert.equal(marks.SOLD_MAYBE, MAYBE);
  assert.equal(marks.SOLD_COULDNT, COULDNT);
});

// ---- case 5: a Sold that may have gone through, left alone

test("Dismiss once the read is in: nothing sent, nothing logged, the row goes back; while checking there is nothing to dismiss", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 3 }];
  const s = soldRow(rows, listings, [], answers(SERVER_ERROR));
  s.hold("a", 2, 3);
  await eventually(() => rows.doubt?.a?.stage === "checking", "checking");
  rows.dismiss("a");
  assert.equal(rows.doubt.a.stage, "checking", "the check stays until the read");
  listings[0].quantity = 1;
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "gone", "the read in");
  rows.dismiss("a");
  assert.equal(rows.doubt.a, undefined);
  assert.deepEqual(s.nothings, ["a"]);
  assert.deepEqual(s.sent, [2]);
  assert.deepEqual(s.logged, []);
});

test("another action on the row once the read is in takes the doubt's place, and a read for it later changes nothing", async () => {
  const rows = new RowWork(() => "Example refusal", 30);
  const listings = [{ id: "a", quantity: 3 }];
  const s = soldRow(rows, listings, [], answers(SERVER_ERROR));
  s.hold("a", 2, 3);
  await eventually(() => rows.doubt?.a?.stage === "checking", "checking");
  s.readIn();
  await eventually(() => rows.doubt?.a?.stage === "listed", "the read in");
  assert.equal(await rows.act("a", { working: "Saving…", done: "Saved", fail: "Couldn't save" }, async () => {}), true);
  assert.equal(rows.doubt.a, undefined, "the row speaks of the Save now");
});

// ---- the store: a read that left before the failure isn't the newer read

const order = (id: string, quantity: number): MyOrder => ({ id, itemId: "it", type: "sell", platinum: 45, quantity, rank: null, subtype: null, visible: true, updatedAt: null });
const me = { id: "me", ingameName: "Me", platform: "pc", crossplay: true } as never;
const real = { ...market };
beforeEach(() => {
  Object.assign(market, real);
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.orders = [];
  mkt.ordersAt = null;
  mkt.log = [];
  mkt.op = null;
});

test("a read that left while an unclear Sold was out, landing after the failure, is dropped: Try again still waits, and the Sold is never sent twice", async () => {
  mkt.orders = [order("a", 3)];
  let closes = 0;
  let closeFails!: (e: Error) => void;
  market.close = () => (closes++, new Promise<void>((_, no) => (closeFails = no)));
  let readAnswers!: (o: MyOrder[]) => void;
  market.myOrders = () => new Promise((r) => (readAnswers = r));
  const rows = new RowWork(() => "Example refusal", 30);
  const sales: Sale[] = [];
  let last: { count: number; quantity: number; at: number } | null = null;
  // Orders' nextRead: the next read kept, by mkt.ordersAt moving on.
  const read = () => {
    const seen = mkt.ordersAt;
    return eventually(() => mkt.ordersAt != null && mkt.ordersAt !== seen, "a newer read", 60_000);
  };
  const left = () => marks.copiesLeftToSend(mkt.orders, "a", 2, 3, marks.tradesMarked?.(sales, "a", 0) ?? 0);
  const check = {
    unclear: (why: string) => soldFailure(why) === "unclear",
    read,
    verdict: () => marks.soldChecked({ orders: mkt.orders, sales, id: "a", n: 2, quantityAtClick: 3, clickAt: 0, sent: last!.count, quantityAtSend: last!.quantity, sentAt: last!.at }),
    log: () => {},
  };
  const selling = soldOnRow(rows, "a", 2, left, false, async (count) => {
    const l = mkt.orders.find((x) => x.id === "a")!;
    last = { count, quantity: l.quantity, at: Date.now() };
    let why = "";
    const sale = await mkt.sold(l, count, { quiet: true, failed: (r) => (why = r) });
    if (!sale) throw new Error(why);
  }, () => {}, check);
  // The routine read leaves while the close is out: warframe.market hasn't handled the close yet.
  const reading = mkt.refresh();
  closeFails(new Error(SERVER_ERROR));
  assert.equal(await selling, false);
  assert.equal(rows.doubt?.a?.stage, "checking");
  // That read lands after the failure, with the listing as it was before the close.
  readAnswers([order("a", 3)]);
  await reading;
  await later(60);
  assert.equal(rows.doubt?.a?.stage, "checking", "a read that left before the failure isn't the one waited for");
  rows.retryOf.a();
  await settle();
  assert.equal(closes, 1, "Try again sent nothing");
  // The next routine read: warframe.market did mark the two.
  market.myOrders = async () => [order("a", 1)];
  await mkt.refresh();
  await eventually(() => rows.doubt?.a?.stage === "gone", "the newer read in");
  assert.equal(rows.doubt.a.count, 2);
  assert.equal(closes, 1, "never sent twice");
});
