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
  import { othersLogged, soldAnswered, soldFailure, soldSettled, soldStayed, soldWaitOver, withOthers, withSoldOut, withSoldWaiting } from "${src("core/soldOut")}";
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

async function setUp() {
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
}
function tearDown() {
  stayed();
  if (shown) unmount(shown);
  shown = null;
  Object.assign(market, real);
}
beforeEach(setUp);
afterEach(tearDown);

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

/** What the next start would say, in full. */
const told = () => {
  flush();
  return soldToTell(orders.settings.soldOut ?? [], orders.settings.soldWaiting ?? [], orders.settings.sales).map((w) => w.body);
};
/** What the next start would tell, by its answer and copies. */
const kept = () => (orders.settings.soldOut ?? []).map((r) => [r.answer, r.quantity]);
/** Update and restart clicked, its first step over: the update downloads (updates.svelte.ts › install). */
async function downloading() {
  await beforeUpdating();
  assert.equal(leaving(), false, "the window stays open during the download");
}
async function failed(why: string, n: number) {
  site.fail = [why];
  orders.recordSale(mkt.orders[0], n);
  assert.ok(orders.soldWaits.pending.p1, "it waits for its Undo");
  waitUp();
  await eventually(() => state("p1") === "failed", "the Sold failed");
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
  assert.equal(told().length, 1);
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

// ---- Orders of Solds, refusals, unclear ends and trades while an update downloads. What must be
// told is worked out here from the requests made and the rules by which a failure is let go: a
// later Sold (or "That sale") of at least as many copies marked, or its own Try again or
// "Log n sold". Everything else that failed is told, in the listing's one notice.

interface Failed {
  n: number;
  /** "That sale". */
  trade: boolean;
  unclear: boolean;
  /** A sale logged since its click, or a trade's marking unanswered then. */
  others: boolean;
}
class Story {
  kept: Failed[] = [];
  /** Copies trades logged that "that sale" would mark. */
  waiting = 0;
  /** The failure the row still offers Try again for. */
  last: Failed | null = null;
  others = () => this.kept.forEach((f) => (f.others = true));
  /** `n` copies marked by a Sold or "That sale": lets go of the failures of as many or fewer. */
  marked(n: number) {
    this.kept = this.kept.filter((f) => f.n > n);
    this.others();
  }
}
const copiesSent = () => Number(site.sent.at(-1)!.split(" ").at(-1));
/** The row free, another moment on: a sale before a click is never of the same millisecond. */
async function ready() {
  await eventually(() => !orders.rowWork.busy("p1"), "the row free");
  await later(2);
}
/** Clicks Sold and ends its wait; resolves once it is answered. */
async function clicked(n: number, why: string) {
  await ready();
  const before = site.sent.length;
  site.fail = why ? [why] : [];
  orders.recordSale(mkt.orders[0], n, true);
  waitUp();
  await eventually(() => site.sent.length > before && state("p1") === (why ? "failed" : "done"), `Sold ${n} answered`);
}
let tradeNo = 0;
/** A trade logs a copy of p1, its marking on its way (markTrades); the answer is given to what it returns. */
function tradeLogged() {
  const at = Date.now();
  const sale: Sale = { at, item: "Example Item", rank: null, quantity: 1, platinum: 14, trade: `t${++tradeNo}` };
  orders.settings.sales = [{ ...sale, unmarked: { listing: "p1", count: 1, at, pending: true } }, ...orders.settings.sales];
  flush();
  return (marks: boolean) => {
    const now = Date.now();
    orders.settings.sales = orders.settings.sales.map((s) => (s.trade === sale.trade ? { ...sale, ...(marks ? { lowered: { listing: "p1", count: 1, at: now } } : { unmarked: { listing: "p1", count: 1, at: now } }) } : s));
    flush();
  };
}
async function trade(s: Story, marks: boolean) {
  await ready();
  const answer = tradeLogged();
  site.fail = marks ? [] : [REFUSED];
  assert.equal(!!(await mkt.sold(mkt.orders[0], 1, { quiet: true })), marks);
  answer(marks);
  if (!marks) s.waiting++;
  s.others();
}
/** A Sold of 2 clicked while a trade's marking of 1 copy is on its way, answered `when`; the Sold is refused. */
async function during(s: Story, when: "wait" | "out" | "after") {
  await ready();
  const close = market.close;
  const [tradeOut, soldOut] = [held(), held()];
  const holds = [tradeOut.p, soldOut.p];
  market.close = (async (id: string, n: number, on: Platform) => {
    await holds.shift();
    return close(id, n, on);
  }) as never;
  const before = site.sent.length;
  site.fail = [];
  const answer = tradeLogged();
  const marking = mkt.sold(mkt.orders[0], 1, { quiet: true });
  await later(2);
  const answered = async () => {
    tradeOut.go();
    assert.ok(await marking);
    answer(true);
  };
  orders.recordSale(mkt.orders[0], 2, true);
  if (when === "wait") await answered();
  waitUp();
  await eventually(() => holds.length === 0, "the Sold on its way");
  if (when === "out") await answered();
  site.fail = [REFUSED];
  soldOut.go();
  await eventually(() => state("p1") === "failed", "the Sold refused");
  const n = copiesSent();
  site.fail = [];
  if (when === "after") await answered();
  assert.equal(site.sent.length, before + 2);
  market.close = close;
  s.others();
  s.kept.push((s.last = { n, trade: false, unclear: false, others: true }));
}
async function refused(s: Story, n: number) {
  await clicked(n, REFUSED);
  s.kept.push((s.last = { n: copiesSent(), trade: false, unclear: false, others: false }));
}
async function sold(s: Story, n: number) {
  await clicked(n, "");
  s.last = null;
  s.marked(copiesSent());
}
/** Marked by warframe.market, but its answer was a 502; the next read of the listings shows the copies gone. */
async function badGateway(s: Story, n: number) {
  await clicked(n, SERVER_ERROR);
  await mkt.refresh();
  await eventually(() => orders.rowWork.doubt.p1?.stage === "gone", "its copies shown gone");
  s.kept.push({ n: copiesSent(), trade: false, unclear: true, others: false });
  s.last = null;
}
async function thatSale(s: Story, why: string) {
  await ready();
  const n = s.waiting;
  const before = site.sent.length;
  site.fail = why ? [why] : [];
  orders.sendTradeSale(mkt.orders[0], n);
  await eventually(() => site.sent.length > before && state("p1") === (why ? "failed" : "done"), "that sale answered");
  s.last = null;
  if (why) s.kept.push({ n, trade: true, unclear: false, others: false });
  else {
    s.waiting = 0;
    s.marked(n);
  }
}
async function tryAgain(s: Story, why: string) {
  await ready();
  const own = s.last!;
  const before = site.sent.length;
  site.fail = why ? [why] : [];
  orders.rowWork.retryOf.p1();
  await eventually(() => !orders.rowWork.busy("p1"), "Try again over");
  s.kept = s.kept.filter((f) => f !== own);
  s.last = null;
  // Trades took every copy since: nothing to send.
  if (site.sent.length === before) return;
  if (why) s.kept.push((s.last = { ...own, n: copiesSent() }));
  else s.marked(copiesSent());
}
type Step = [name: string, run: (s: Story) => Promise<void>, can?: (s: Story) => boolean];
const REFUSED_2: Step = ["Sold 2 refused", (s) => refused(s, 2)];
const LOST_2: Step = ["Sold 2 gets a 502", (s) => badGateway(s, 2)];
const TRADE_IN_WAIT: Step = ["Sold 2 refused, a trade's marking answered in its wait", (s) => during(s, "wait")];
const TRADE_OUT: Step = ["Sold 2 refused, a trade's marking answered while it is out", (s) => during(s, "out")];
const TRADE_AFTER: Step = ["Sold 2 refused, a trade's marking answered after it", (s) => during(s, "after")];
const THAT_REFUSED: Step = ["that sale refused", (s) => thatSale(s, REFUSED), (s) => s.waiting > 0];
const NOT_MARKED: Step = ["a trade logged, not marked", (s) => trade(s, false)];
const STEPS: Step[] = [
  REFUSED_2,
  LOST_2,
  TRADE_OUT,
  THAT_REFUSED,
  NOT_MARKED,
  ["Sold 1 refused", (s) => refused(s, 1)],
  ["Sold 1", (s) => sold(s, 1)],
  ["Sold 2", (s) => sold(s, 2)],
  ["Sold 1 gets a 502, logged", async (s) => {
    await badGateway(s, 1);
    orders.rowWork.doubt.p1.log();
    await eventually(() => !orders.rowWork.doubt.p1 && !orders.rowWork.busy("p1"), "logged");
    s.kept.pop();
    s.others();
  }],
  ["a trade marked", (s) => trade(s, true)],
  ["that sale", (s) => thatSale(s, ""), (s) => s.waiting > 0],
  ["Try again", (s) => tryAgain(s, ""), (s) => !!s.last],
  ["Try again refused", (s) => tryAgain(s, REFUSED), (s) => !!s.last],
];

/** What the notice may and may not say, by what is so. */
function rightlyTold(s: Story, order: string) {
  const all = told();
  const what = `${order}: ${all.join(" | ") || "nothing told"}`;
  assert.equal(all.length, s.kept.length ? 1 : 0, `one notice for the listing, none when nothing is left to tell. ${what}`);
  if (!all.length) return;
  const [said] = all;
  const times = (re: RegExp) => [...said.matchAll(re)].length;
  // Each failed Sold by its copies, oldest first.
  assert.deepEqual([...said.matchAll(/(\d+) sold on warframe\.market/g)].map((m) => Number(m[1])), s.kept.map((f) => f.n), what);
  assert.equal(times(/warframe\.market refused to mark/g), s.kept.filter((f) => !f.unclear).length, what);
  assert.equal(times(/It may or may not have gone through/g), s.kept.filter((f) => f.unclear).length, what);
  assert.equal(times(/The trade from the game logged its sale already/g), s.kept.filter((f) => f.trade).length, what);
  assert.doesNotMatch(said, /after it|\d cop(y|ies)/, what);
  if (s.kept.some((f) => f.others)) {
    assert.doesNotMatch(said, /No sale was logged|if it sold|mark it sold|marking it sold again/, what);
    assert.match(said, /Other sales of this item (have|may have) been logged around the same time, and (this one|any of these) may be among them\. .*look at Sales and at the listing on Orders before marking more sold\.$/, what);
  } else {
    assert.doesNotMatch(said, /Other sales/, what);
    assert.equal(times(/No sale was logged/g), s.kept.filter((f) => !f.trade).length, what);
    if (s.kept.length > 1) assert.doesNotMatch(said, /if it sold, mark it sold/, what);
  }
}

for (const first of [REFUSED_2, LOST_2, TRADE_IN_WAIT, TRADE_OUT, TRADE_AFTER, THAT_REFUSED])
  test(`every order of three from "${first[0]}" while an update downloads: every failure not let go is told, and nothing false`, async () => {
    let ran = 0;
    for (const second of STEPS)
      for (const third of STEPS) {
        tearDown();
        await setUp();
        site.listings.pc = [listing("p1", "a", 14, 30)];
        await mkt.refresh();
        await downloading();
        const s = new Story();
        const order = first === THAT_REFUSED ? [NOT_MARKED, first, second, third] : [first, second, third];
        const names: string[] = [];
        for (const [name, run, can] of order) {
          if (can && !can(s)) break;
          names.push(name);
          await run(s);
          rightlyTold(s, names.join(", then "));
        }
        if (names.length === order.length) ran++;
      }
    // Not all 169: some steps need one before them (Try again, "that sale").
    assert.ok(ran >= 80, `${ran} orders ran to their end`);
  });

test("a refused Sold, then a sale no listing is known for (logged by hand, a trade's with no sure match) or one deleted since: said too; another item's or an earlier one isn't", async () => {
  const at = () => Date.now();
  const cases: [string, () => void, boolean][] = [
    ["by hand", () => (orders.settings.sales = [{ at: at(), item: "Example Item", rank: null, quantity: 2, platinum: 14 }]), true],
    ["no sure match", () => (orders.settings.sales = [{ at: at(), item: "Example Item", rank: null, quantity: 2, platinum: 14, trade: "t", unmarked: { listing: null, count: 2, at: at() } }]), true],
    ["deleted since", () => {
      orders.settings.sales = [{ at: at(), item: "Example Item", rank: null, quantity: 1, platinum: 14 }];
      flush();
      orders.settings.sales = [];
    }, true],
    ["another item's", () => (orders.settings.sales = [{ at: at(), item: "Example Other", rank: null, quantity: 2, platinum: 14 }]), false],
    ["an earlier one", () => (orders.settings.sales = [{ at: at() - 60_000, item: "Example Item", rank: null, quantity: 2, platinum: 14 }]), false],
  ];
  await downloading();
  for (const [what, happens, others] of cases) {
    orders.settings.soldOut = [];
    orders.settings.sales = [];
    await clicked(1, REFUSED);
    happens();
    assert.equal(told().length, 1, what);
    assert.equal(/Other sales of this item have been logged/.test(told()[0]), others, what);
    assert.equal(/No sale was logged\. .*if it sold, mark it sold on Orders/.test(told()[0]), !others, what);
  }
});
