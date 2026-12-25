// A Sold on Orders and a change of platform (Settings → Platform): it goes out on the platform its
// listing was read on as it was clicked, is measured and recorded there, and is never lost, whether
// the switch comes before the click, in its Undo wait, or after a failure (Try again, "That sale").
// The part of Orders.svelte that sends a Sold (its wait, its send, its record, "That sale") is taken
// from the page's own source and mounted in a small component; the store and the row's work are the
// real ones. The stand-in warframe.market keeps each platform's listings apart, and refuses a Sold
// of a listing the platform named doesn't have. Nothing reaches the network.
// The same part, while an update downloads: a Sold that fails then is kept for the next start until
// its row moves on from it.
import "./support/dom";
import { flush } from "./support/runes";
import { registerHooks } from "node:module";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeUpdating, leaving, market, defaultMarketSettings, stayed, type MarketSettings, type Platform, type Sale } from "../src/lib/backend";
import type { MyOrder } from "../src/lib/core/market";
import { soldToTell } from "../src/lib/core/soldOut";
import type { RowWork } from "../src/lib/rowWork.svelte";
import type { SoldWaits } from "../src/lib/soldWait.svelte";
import { clientComponentHooks } from "./support/client-component-hooks";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;

const page = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
const from = page.indexOf("  const soldWaits: SoldWaits = ");
const end = page.indexOf("  /**\n   * Rows gone from your listings");
assert.ok(from > 0 && end > from, "Orders.svelte has the part that sends a Sold");
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href;
const HARNESS = new URL("./ordersSold.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { whenStaying, windowGoing, type Sale, type MarketSettings } from "${src("backend")}";
  import type { MyOrder } from "${src("core/market")}";
  import { mkt } from "${src("marketStore.svelte")}";
  import { copiesLeftToSend, markTradeSale, readAnswers, soldAfterUnmarked, soldChecked, soldQuestion, tradesMarked, type SoldListing } from "${src("core/soldMarks")}";
  import { soldAnswered, soldFailure, soldMarked, soldSettled, soldStayed, soldTraded, soldWaitOver, withSoldOut, withSoldWaiting } from "${src("core/soldOut")}";
  import { SoldWaits, sendRecorded } from "${src("soldWait.svelte")}";
  import { RowWork, soldOnRow, type RowWords } from "${src("rowWork.svelte")}";
  import { errorText } from "${src("core/errorText")}";
  let { given }: { given: any } = $props();
  // Never up on its own: a test ends the wait itself (waitUp), as the timer does.
  const SOLD_WAIT = 600_000;
  const settings = given.settings;
  const plans = new Map<string, any>();
  const keptPlans = new Map<string, any>();
  let selling = $state<{ id: string; n: number } | null>(null);
  const focusIt = (_: unknown) => {};
  const rowWork: RowWork = new RowWork(() => mkt.error ?? "", undefined, (id): boolean => !!soldWaits.pending[id]);
  const rowBusy = rowWork.jobs;
  const rowAct = (id: string, words: RowWords, f: () => Promise<boolean | null | void>) => rowWork.act(id, words, f);
${page.slice(from, end)}
  Object.assign(given, { recordSale, sendTradeSale, soldWaits, rowWork });
</script>
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));
const { mkt } = await import("../src/lib/marketStore.svelte");
const { default: OrdersSold, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
// @ts-expect-error: Svelte's client internals have no type declarations
const internal = (await import("svelte/internal/client")) as { proxy: <T>(v: T) => T };
const { document } = await import("./support/dom");

const real = { ...market };
const listing = (id: string, itemId: string, platinum: number, quantity = 1): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible: true, updatedAt: null });
const REFUSED = "warframe.market rejected the request: 409 Conflict";
const SERVER_ERROR = "warframe.market rejected the request: 502 Bad Gateway";
const site = {
  on: "pc" as Platform,
  listings: {} as Partial<Record<Platform, MyOrder[]>>,
  sent: [] as string[],
  /** The words the next Solds fail with, in turn; "" takes one. A server error marks it all the same. */
  fail: [] as string[],
  /** Waited for before a read of the listings answers. */
  read: null as Promise<void> | null,
};
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function eventually(ok: () => boolean, what: string, ms = 15_000) {
  const stop = Date.now() + ms;
  for (;;) {
    flush();
    if (ok()) return;
    if (Date.now() > stop) assert.fail(`still not so after ${ms} ms: ${what} (sent: ${site.sent.join(", ") || "nothing"})`);
    await later(5);
  }
}
const held = () => {
  let go = () => {};
  const p = new Promise<void>((r) => (go = r));
  return { p, go };
};

interface Page {
  settings: MarketSettings;
  recordSale(o: MyOrder, n: number, sure?: boolean): void;
  sendTradeSale(o: MyOrder, count: number): void;
  soldWaits: SoldWaits;
  rowWork: RowWork;
}
let orders: Page;
let shown: object | null = null;
const state = (id: string) => orders.rowWork.jobs.get(id).state;
const to = (p: Platform) => mkt.usePlatform(p, orders.settings);
const ids = () => mkt.orders.map((o) => o.id).join();
/** Ends the Undo wait now, as its timer does. */
const waitUp = () => orders.soldWaits.commit("p1");
/** Switches, and waits until the new platform's listings are in. */
async function toAndRead(p: Platform, want: string) {
  await to(p);
  await eventually(() => mkt.ordersAt != null && ids() === want, `${p}'s listings read`);
}

beforeEach(async () => {
  Object.assign(market, real);
  Object.assign(site, { on: "pc", sent: [], fail: [], read: null, listings: { pc: [listing("p1", "a", 14, 2)], xbox: [listing("x1", "a", 40)] } });
  market.setPlatform = (async (p: Platform) => void (site.on = p)) as never;
  market.feed = (async () => ({ running: false, connected: false, received: 0, error: null })) as never;
  market.myOrders = async () => {
    const on = site.on;
    const now = (site.listings[on] ?? []).map((o) => ({ ...o }));
    await site.read;
    return now;
  };
  market.close = (async (id: string, n: number, named?: Platform) => {
    // The platform the page names; with none, the one in use as it reaches the desktop side.
    const on = named ?? site.on;
    site.sent.push(`${on} close ${id} ${n}`);
    const why = site.fail.shift() ?? "";
    const its = site.listings[on] ?? [];
    if (!its.some((o) => o.id === id)) throw new Error("warframe.market rejected the request: 404 Not Found");
    if (!why || why === SERVER_ERROR) site.listings[on] = its.map((o) => (o.id === id ? { ...o, quantity: o.quantity - n } : o)).filter((o) => o.quantity > 0);
    if (why) throw new Error(why);
  }) as never;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  mkt.items = [{ id: "a", slug: "slug_a", gameRef: "/Example/a", name: "Example Item", maxRank: null, subtypes: null, tags: [] }];
  mkt.orders = [];
  mkt.buys = [];
  mkt.ordersAt = null;
  mkt.rules = null;
  mkt.error = null;
  mkt.log = [];
  const given = { settings: internal.proxy(defaultMarketSettings()) } as Page;
  orders = given;
  await to("pc");
  await mkt.refresh();
  assert.equal(ids(), "p1");
  shown = mount(OrdersSold, { target: document.body.appendChild(document.createElement("div")), props: { given } });
  flush();
});
afterEach(() => {
  stayed();
  if (shown) unmount(shown);
  shown = null;
  Object.assign(market, real);
});

test("a switch during the Undo wait, the new platform's listings read before it ends: the Sold still goes, on the platform it was clicked on", async () => {
  orders.recordSale(mkt.orders[0], 1);
  await toAndRead("xbox", "x1");
  assert.ok(orders.soldWaits.pending.p1, "it still waits");
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(site.sent, ["pc close p1 1"]);
  assert.deepEqual(orders.settings.sales.map((s) => [s.quantity, s.platinum]), [[1, 14]], "the sale is logged at the listing's price");
  assert.equal(ids(), "x1", "nothing changes among the new platform's listings");
  assert.deepEqual([orders.settings.soldOut, orders.settings.soldWaiting], [[], []], "nothing left to tell at the next start");
  assert.ok(mkt.log.some((l) => /^Sold 1 × Example Item for 14p on PC: 1 left listed$/.test(l.text)), "the log names the platform");
});

test("a switch during the Undo wait, Undo pressed after it: nothing is sent", async () => {
  orders.recordSale(mkt.orders[0], 1);
  await toAndRead("xbox", "x1");
  orders.soldWaits.undo("p1");
  waitUp();
  await later(50);
  assert.deepEqual(site.sent, []);
  assert.deepEqual(orders.settings.sales, []);
});

test("a switch before the click, the new platform's listings not read yet: the Sold goes on the platform the listing was read on", async () => {
  const read = held();
  site.read = read.p;
  await to("xbox");
  assert.equal(ids(), "p1", "the old listings are still shown");
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(site.sent, ["pc close p1 1"]);
  assert.equal(orders.settings.sales.length, 1);
  read.go();
  await eventually(() => ids() === "x1", "xbox's listings read, not dropped for the PC sale");
});

test("two switches before a read: the listings shown are still the first platform's", async () => {
  site.listings.ps4 = [listing("s1", "a", 20)];
  const read = held();
  site.read = read.p;
  await to("xbox");
  await to("ps4");
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(site.sent, ["pc close p1 1"]);
  read.go();
  await eventually(() => ids() === "s1", "ps4's listings read");
});

test("an unclear Sold is settled only by a read of its own platform, never by the new one's", async () => {
  site.fail = [SERVER_ERROR];
  const read = held();
  site.read = read.p;
  await to("xbox");
  orders.recordSale(mkt.orders[0], 2);
  waitUp();
  await eventually(() => state("p1") === "failed", "the Sold failed");
  read.go();
  site.read = null;
  await eventually(() => ids() === "x1", "xbox's listings read");
  await mkt.refresh();
  flush();
  await later(20);
  assert.equal(orders.rowWork.doubt.p1?.stage, "checking", "xbox's listings lack it, and say nothing of it");
  await toAndRead("pc", "");
  await eventually(() => orders.rowWork.doubt.p1?.stage === "gone", "PC's listings show it gone");
  assert.equal(orders.rowWork.doubt.p1.count, 2);
  assert.deepEqual(site.sent, ["pc close p1 2"]);
});

test("Try again after a switch goes to the platform the Sold was clicked on", async () => {
  site.fail = [REFUSED];
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "the Sold refused");
  await toAndRead("xbox", "x1");
  orders.rowWork.retryOf.p1();
  await eventually(() => state("p1") === "done", "Try again through");
  assert.deepEqual(site.sent, ["pc close p1 1", "pc close p1 1"]);
  assert.equal(orders.settings.sales.length, 1);
  assert.equal(ids(), "x1");
});

test("a refusal that comes after the new platform's listings are in: Try again still sends every copy clicked", async () => {
  const out = held();
  const close = market.close;
  market.close = (async (id: string, n: number, on: Platform) => {
    await out.p;
    return close(id, n, on);
  }) as never;
  site.fail = [REFUSED];
  orders.recordSale(mkt.orders[0], 2);
  waitUp();
  await eventually(() => state("p1") === "working", "the Sold on its way");
  await later(20);
  await toAndRead("xbox", "x1");
  out.go();
  await eventually(() => state("p1") === "failed", "the Sold refused");
  orders.rowWork.retryOf.p1();
  await eventually(() => state("p1") === "done", "Try again through");
  assert.equal(site.sent.at(-1), "pc close p1 2");
  assert.equal(ids(), "x1");
});

/** A trade of a minute ago that sold a copy of p1 its marking couldn't mark. */
const unmarked = (): Sale => ({ at: Date.now() - 60_000, item: "Example Item", rank: null, quantity: 1, platinum: 14, trade: "t1", unmarked: { listing: "p1", count: 1, at: Date.now() - 60_000 } });

test('"That sale" right after a switch goes to the platform the listing was read on, with no second sale', async () => {
  orders.settings.sales = [unmarked()];
  const read = held();
  site.read = read.p;
  await to("xbox");
  orders.sendTradeSale(mkt.orders[0], 1);
  await eventually(() => state("p1") !== "working" && site.sent.length > 0, "that sale answered");
  assert.equal(state("p1"), "done");
  assert.deepEqual(site.sent, ["pc close p1 1"]);
  assert.deepEqual(orders.settings.sales.map((s) => [s.lowered?.listing, s.unmarked]), [["p1", undefined]]);
  read.go();
});

test("a trade's marking (the store's sold, as the game's trades call it) names the platform the listing was read on", async () => {
  const read = held();
  site.read = read.p;
  await to("xbox");
  const sale = await mkt.sold(mkt.orders[0], 1, { quiet: true });
  assert.equal(sale?.quantity, 1);
  assert.deepEqual(site.sent, ["pc close p1 1"]);
  read.go();
});

test("signed out during the Undo wait: nothing is sent for the account that left", async () => {
  market.signOut = (async () => {}) as never;
  market.account = (async () => ({ linked: false, backing: "keyring", profile: null, error: null })) as never;
  orders.recordSale(mkt.orders[0], 1);
  await toAndRead("xbox", "x1");
  await mkt.signOut();
  waitUp();
  await later(50);
  assert.deepEqual(site.sent, []);
});

test("with no switch, a Sold goes, lowers its listing and is logged as before", async () => {
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(site.sent, ["pc close p1 1"]);
  assert.deepEqual(mkt.orders.map((o) => [o.id, o.quantity]), [["p1", 1]]);
  assert.ok(mkt.log.some((l) => l.text === "Sold 1 × Example Item for 14p: 1 left listed"));
});

test("a refined relic's Sold is logged with its refinement, and so is one logged after an unclear end", async () => {
  mkt.items = [{ id: "a", slug: "slug_a", gameRef: "/Example/a", name: "Axi A1 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] }];
  const listed = async (subtype: string | null) => {
    site.listings.pc = [{ ...listing("p1", "a", 20, 3), subtype }];
    await mkt.refresh();
  };
  await listed("radiant");
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(orders.settings.sales.map((s) => [s.item, s.subtype]), [["Axi A1 Relic", "radiant"]]);

  await listed("flawless");
  await eventually(() => !orders.rowWork.busy("p1"), "the row free");
  site.fail = [SERVER_ERROR];
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "the Sold unclear");
  await mkt.refresh();
  await eventually(() => orders.rowWork.doubt.p1?.stage === "gone", "its copy shown gone");
  orders.rowWork.doubt.p1.log();
  await eventually(() => orders.settings.sales.length === 2, "the sale logged");
  assert.deepEqual(orders.settings.sales.map((s) => s.subtype), ["flawless", "radiant"]);

  // A listing without a refinement is the intact one.
  await listed(null);
  assert.equal((await mkt.sold(mkt.orders[0], 1))?.subtype, "intact");
});

test("a sculpture's Sold is logged with whether it had stars in", async () => {
  mkt.items = [{ id: "a", slug: "slug_a", gameRef: "/Example/a", name: "Ayatan Example Sculpture", maxRank: null, subtypes: null, tags: ["ayatan_sculpture"] }];
  const sold = async (stars: Partial<MyOrder>) => {
    site.listings.pc = [{ ...listing("p1", "a", 25, 3), ...stars }];
    await mkt.refresh();
    return (await mkt.sold(mkt.orders[0], 1))?.stars;
  };
  assert.equal(await sold({ amberStars: 2, cyanStars: 2 }), true);
  assert.equal(await sold({ amberStars: 0, cyanStars: 1 }), true);
  assert.equal(await sold({ amberStars: 0, cyanStars: 0 }), false);
  assert.equal(await sold({}), false, "a listing without a count of stars is an empty one's");
  // Nothing else has them.
  mkt.items = [{ ...mkt.items[0], name: "Example Item", tags: [] }];
  assert.equal(await sold({}), undefined);
});

/** What the next start would tell, by its answer and copies. */
const kept = () => (orders.settings.soldOut ?? []).map((r) => [r.answer, r.quantity]);
/** Update and restart clicked, its first step over: the update downloads (updates.svelte.ts › install). */
async function downloading() {
  await beforeUpdating();
  assert.equal(leaving(), false, "the window stays open during the download");
}
/** `sure`: past the question a trade's marking a moment ago asks. */
async function failed(why: string, n: number, sure = false) {
  const before = site.sent.length;
  site.fail = [why];
  orders.recordSale(mkt.orders[0], n, sure);
  assert.ok(orders.soldWaits.pending.p1, "it waits for its Undo");
  waitUp();
  await eventually(() => site.sent.length > before && state("p1") === "failed", "the Sold failed");
}

test("a Sold that fails while an update downloads is kept until the update stops, and so is its Try again, told once", async () => {
  await downloading();
  await failed(REFUSED, 2);
  assert.deepEqual(kept(), [["refused", 2]]);
  // Try again, which fails too: one sale, told once, as it last ended.
  site.fail = [REFUSED];
  orders.rowWork.retryOf.p1();
  await eventually(() => site.sent.length === 2 && state("p1") === "failed", "Try again failed");
  assert.deepEqual(kept(), [["refused", 2]]);
  assert.equal(soldToTell(orders.settings.soldOut ?? [], orders.settings.soldWaiting ?? []).length, 1);
  // The update stops: the row shows it.
  stayed();
  assert.deepEqual(kept(), []);
});

test("a Try again sent just before an update, failing while it downloads, is kept for the next start", async () => {
  await failed(REFUSED, 1);
  assert.deepEqual(kept(), [], "the window stays: on its row alone");
  const out = held();
  const close = market.close;
  market.close = (async (id: string, n: number, on: Platform) => {
    await out.p;
    return close(id, n, on);
  }) as never;
  site.fail = [REFUSED];
  orders.rowWork.retryOf.p1();
  await downloading();
  out.go();
  await eventually(() => state("p1") === "failed" && site.sent.length === 2, "Try again failed");
  assert.deepEqual(kept(), [["refused", 1]]);
});

test("a Sold unclear while an update downloads: kept as a maybe, and not told once the player logs it or dismisses it on its row", async () => {
  await downloading();
  for (const act of ["log", "dismiss"] as const) {
    site.listings.pc = [listing("p1", "a", 14, 2)];
    await mkt.refresh();
    await eventually(() => !orders.rowWork.busy("p1"), "the row free");
    orders.settings.sales = [];
    await failed(SERVER_ERROR, 1);
    assert.deepEqual(kept(), [["unclear", 1]]);
    await mkt.refresh();
    await eventually(() => orders.rowWork.doubt.p1?.stage === "gone", "its copy shown gone");
    assert.deepEqual(kept(), [["unclear", 1]], "still told if the update restarts now");
    if (act === "log") orders.rowWork.doubt.p1.log();
    else orders.rowWork.dismiss("p1");
    await eventually(() => kept().length === 0, `${act}: settled on its row`);
    assert.equal(orders.settings.sales.length, act === "log" ? 1 : 0);
  }
});

test('"That sale" failing twice while an update downloads is kept once, and let go once it is marked', async () => {
  orders.settings.sales = [unmarked()];
  await downloading();
  site.fail = [REFUSED, REFUSED];
  orders.sendTradeSale(mkt.orders[0], 1);
  await eventually(() => state("p1") === "failed", "that sale refused");
  orders.rowWork.retryOf.p1();
  await eventually(() => site.sent.length === 2 && state("p1") === "failed", "refused again");
  assert.deepEqual(kept(), [["refused", 1]]);
  orders.rowWork.retryOf.p1();
  await eventually(() => state("p1") === "done", "marked");
  assert.deepEqual(kept(), []);
});

/** What the next start would say, in full. */
const told = () => soldToTell(orders.settings.soldOut ?? [], orders.settings.soldWaiting ?? []).map((w) => w.body);
async function listed(n: number) {
  site.listings.pc = [listing("p1", "a", 14, n)];
  await mkt.refresh();
}
async function sells(n: number) {
  const before = site.sent.length;
  await eventually(() => !orders.rowWork.busy("p1"), "the row free");
  orders.recordSale(mkt.orders[0], n, true);
  waitUp();
  await eventually(() => site.sent.length > before && state("p1") === "done", `Sold ${n} through`);
}
/** A trade in the game sells `n` of p1, as markTrades logs it: pending first, then what its marking did. */
async function trades(n: number, marks: boolean) {
  const at = Date.now();
  const sale: Sale = { at, item: "Example Item", rank: null, quantity: n, platinum: 14, trade: `t${at}` };
  orders.settings.sales = [{ ...sale, unmarked: { listing: "p1", count: n, at, pending: true } }, ...orders.settings.sales];
  flush();
  if (!marks) site.fail = [REFUSED];
  const sold = await mkt.sold(mkt.orders[0], n, { quiet: true });
  assert.equal(!!sold, marks);
  const now = Date.now();
  orders.settings.sales = [{ ...sale, ...(marks ? { lowered: { listing: "p1", count: n, at: now } } : { unmarked: { listing: "p1", count: n, at: now } }) }, ...orders.settings.sales.slice(1)];
  flush();
}

test("a Sold of 2 refused while an update downloads, then sold one by one: after the first it says 1 was sold since, after the second nothing is told", async () => {
  await listed(4);
  await downloading();
  await failed(REFUSED, 2);
  assert.match(told()[0], /No sale was logged\. .*if it sold, mark it sold on Orders/);
  await sells(1);
  assert.equal(told().length, 1);
  assert.match(told()[0], /refused to mark 2 sold .*No sale was logged for it, but 1 copy of this listing was sold and logged after it\. .*look at the listing on Orders and at Sales before marking more sold/);
  assert.doesNotMatch(told()[0], /if it sold, mark it sold/);
  await sells(1);
  assert.deepEqual(told(), []);
  assert.equal(orders.settings.sales.length, 2);
});

test("a new Sold of as many copies as one refused before, refused too while an update downloads: told once, and once while it is on its way or waits", async () => {
  await listed(4);
  await downloading();
  await failed(REFUSED, 2);
  await eventually(() => !orders.rowWork.busy("p1"), "the row free");
  const out = held();
  const close = market.close;
  market.close = (async (id: string, n: number, on: Platform) => {
    await out.p;
    return close(id, n, on);
  }) as never;
  site.fail = [REFUSED];
  orders.recordSale(mkt.orders[0], 2);
  assert.equal(told().length, 1, "waiting out its Undo");
  waitUp();
  await eventually(() => state("p1") === "working" && !orders.settings.soldWaiting?.length, "on its way");
  assert.equal(told().length, 1, "not answered yet");
  out.go();
  await eventually(() => state("p1") === "failed" && site.sent.length === 2, "refused again");
  assert.deepEqual(kept(), [["refused", 2]]);
  assert.equal(told().length, 1);
  // One of them sold, then the other refused: the one still owed, told once.
  await sells(1);
  await failed(REFUSED, 1);
  assert.deepEqual(kept(), [["refused", 1]]);
});

test("an Undo on that new Sold leaves the first failure to be told, and a new one of another count is told beside it", async () => {
  await listed(4);
  await downloading();
  await failed(REFUSED, 2);
  await eventually(() => !orders.rowWork.busy("p1"), "the row free");
  orders.recordSale(mkt.orders[0], 2);
  orders.soldWaits.undo("p1");
  assert.deepEqual(kept(), [["refused", 2]]);
  assert.equal(told().length, 1);
  await failed(REFUSED, 1);
  assert.deepEqual(kept(), [["refused", 1], ["refused", 2]]);
});

test("a Sold refused while an update downloads, then a trade in the game marks and logs those copies: nothing is told; with fewer, it says so", async () => {
  await listed(4);
  await downloading();
  await failed(REFUSED, 2);
  await trades(1, true);
  assert.equal(told().length, 1);
  assert.match(told()[0], /but 1 copy of this listing was sold and logged after it/);
  await trades(1, true);
  assert.deepEqual(told(), []);
  // One on Orders and one from a trade cover it as well.
  await listed(4);
  await failed(REFUSED, 2, true);
  await sells(1);
  await trades(1, true);
  assert.deepEqual(told(), []);
});

test("a trade that logs those copies but can't mark them: the failure is still told, saying they were logged", async () => {
  await listed(4);
  await downloading();
  await failed(REFUSED, 1);
  await trades(1, false);
  assert.equal(told().length, 1);
  assert.match(told()[0], /but 1 copy of this listing was sold and logged after it/);
  assert.doesNotMatch(told()[0], /if it sold, mark it sold/);
  // "That sale" marks them: counted once, and nothing left to tell.
  orders.sendTradeSale(mkt.orders[0], 1);
  await eventually(() => kept().length === 0, "that sale marked");
});

test('"That sale" counts once against a failure of 2 copies', async () => {
  await listed(4);
  orders.settings.sales = [unmarked()];
  await downloading();
  await failed(REFUSED, 2, true);
  orders.sendTradeSale(mkt.orders[0], 1);
  await eventually(() => state("p1") === "done", "that sale marked");
  assert.match(told()[0], /but 1 copy of this listing was sold and logged after it/);
});

test('"Log n sold" counts toward an earlier failure of the same listing', async () => {
  await listed(4);
  await downloading();
  await failed(REFUSED, 2);
  await sells(1);
  site.fail = [SERVER_ERROR];
  await eventually(() => !orders.rowWork.busy("p1"), "the row free");
  // 1 of 2 is owed, so this one of 1 is that sale again; one of 3 before it stays its own.
  orders.settings.soldOut = [...(orders.settings.soldOut ?? []), { ...orders.settings.soldOut![0], key: "p1|0", quantity: 3 }];
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "unclear");
  assert.deepEqual(kept(), [["unclear", 1], ["refused", 3]]);
  await mkt.refresh();
  await eventually(() => orders.rowWork.doubt.p1?.stage === "gone", "its copy shown gone");
  orders.rowWork.doubt.p1.log();
  await eventually(() => orders.settings.sales.length === 2, "logged");
  assert.deepEqual(kept(), [["refused", 3]]);
  assert.match(told()[0], /but 2 copies of this listing were sold and logged after it/);
});
