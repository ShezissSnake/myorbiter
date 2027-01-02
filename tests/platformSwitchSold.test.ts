// A Sold on Orders and a change of platform (Settings → Platform): it goes out on the platform its
// listing was read on as it was clicked, is measured and recorded there, and is never lost, whether
// the switch comes before the click, in its Undo wait, or after a failure (Try again, "That sale").
// The part of Orders.svelte that sends a Sold (its wait, its send, its record, "That sale") is taken
// from the page's own source and mounted in a small component; the store and the row's work are the
// real ones. The stand-in warframe.market keeps each platform's listings apart, and refuses a Sold
// of a listing the platform named doesn't have. Nothing reaches the network.
// The same part, while an update downloads: a Sold that fails then is kept for the next start until
// its row moves on from it.
// The same part, with a press that shows hidden listings taking copies off the listing (the store's
// own showHidden and showHiddenUnder): those copies are never counted as sold, nor as a trade's.
import "./support/dom";
import { flush } from "./support/runes";
import { registerHooks } from "node:module";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeLeaving, beforeUpdating, leaving, market, defaultAdvice, defaultMarketSettings, stayed, type MarketSettings, type Platform, type Sale } from "../src/lib/backend";
import type { MyOrder } from "../src/lib/core/market";
import { buildModel } from "../src/lib/core/model";
import { shownLines, type ShownAgain } from "../src/lib/core/hideUnder";
import { soldDoubtWords } from "../src/lib/core/soldMarks";
import { soldOutOf, soldToTell } from "../src/lib/core/soldOut";
import { markTrades, salesFromTrade } from "../src/lib/core/trades";
import type { RowWork } from "../src/lib/rowWork.svelte";
import type { SoldWaits } from "../src/lib/soldWait.svelte";
import { clientComponentHooks } from "./support/client-component-hooks";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;

const page = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
const from = page.indexOf("  /** `asked`: its wait is over");
const end = page.indexOf("  /**\n   * Rows gone from your listings");
assert.ok(from > 0 && end > from, "Orders.svelte has the part that sends a Sold");
// What the page takes from soldMarks.ts, so the part mounted has it too.
const marksUsed = page.match(/import (\{[^}]*\}) from "\.\.\/core\/soldMarks";/)?.[1];
assert.ok(marksUsed, "Orders.svelte imports from soldMarks.ts");
// The questions about a trade's sale, as the row draws them.
const asked = page.indexOf("                {#if ask.unmarked}");
const askedEnd = page.indexOf("{/if}", page.indexOf("                {:else if ask.marked}", asked));
assert.ok(asked > 0 && askedEnd > asked, "Orders.svelte has the questions about a trade's sale");
// Under which row, and which question, as the page has it.
const askedIf = page.match(/\{#if (askSold[^}]*)\}\n\s*\{@const ask = ([^}]*)\}/);
assert.ok(askedIf, "Orders.svelte draws the question under its listing's row");
// The page's keys, wherever the focus is: Esc.
const windowKeys = page.match(/<svelte:window [^\n]*?(onkeydown=\{[^\n]*\}) \/>/)?.[1];
assert.ok(windowKeys, "Orders.svelte listens for Esc on the window");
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
  import ${marksUsed} from "${src("core/soldMarks")}";
  import { soldAnswered, soldFailure, soldSettled, soldStayed, soldWaitOver, withSoldOut, withSoldWaiting } from "${src("core/soldOut")}";
  import { SoldWaits, sendRecorded } from "${src("soldWait.svelte")}";
  import { RowWork, soldOnRow, type RowWords } from "${src("rowWork.svelte")}";
  import { errorText } from "${src("core/errorText")}";
  import { shownPage } from "${src("pane.svelte")}";
  let { given }: { given: any } = $props();
  // Never up on its own: a test ends the wait itself (waitUp), as the timer does.
  const SOLD_WAIT = 600_000;
  const settings = given.settings;
  const plans = new Map<string, any>();
  const keptPlans = new Map<string, any>();
  let selling = $state<{ id: string; n: number } | null>(null);
  // As a browser does: a control that is off can't take the focus.
  const focusIt = (node: any) => {
    if (!node.disabled) given.focused = node.textContent.trim();
  };
  const rowWork: RowWork = new RowWork(() => mkt.error ?? "", undefined, (id): boolean => !!soldWaits.pending[id]);
  const rowBusy = rowWork.jobs;
  const rowAct = (id: string, words: RowWords, f: () => Promise<boolean | null | void>) => rowWork.act(id, words, f);
  const onEsc = (undo: () => void) => () => undo();
  const rowFree = (id: string) => !mkt.op && rowWork.free(id);
  const soldOff = (id: string) => rowBusy.busy(id) || rowWork.checking(id);
${page.slice(from, end)}
  Object.assign(given, { recordSale, sendTradeSale, soldWaits, rowWork });
</script>
<svelte:window ${windowKeys} />
{#each mkt.orders as o (o.id)}{#if ${askedIf[1]}}{@const ask = ${askedIf[2]}}<div data-ask={o.id}>
${page.slice(asked, askedEnd)}{/if}
</div>{/if}{/each}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));
const { mkt } = await import("../src/lib/marketStore.svelte");
const { default: OrdersSold, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
// @ts-expect-error: Svelte's client internals have no type declarations
const internal = (await import("svelte/internal/client")) as { proxy: <T>(v: T) => T };
const { document } = await import("./support/dom");
const { setShownPage } = await import("../src/lib/pane.svelte");
/** The page on screen: the others stay mounted, hidden. */
let onScreen = "market";
setShownPage(() => onScreen);
const windowListeners = new Set<(e: unknown) => void>();
Object.assign(globalThis, {
  addEventListener: (type: string, f: (e: unknown) => void) => void (type === "keydown" && windowListeners.add(f)),
  removeEventListener: (_: string, f: (e: unknown) => void) => void windowListeners.delete(f),
});
// The one look-up the page makes: an open dialog.
Object.assign(document, {
  querySelector: (what: string) => {
    assert.equal(what, '[aria-modal="true"]');
    return document.body.findAll((e) => e.getAttribute("aria-modal") === "true")[0] ?? null;
  },
});
/** Esc pressed with the focus on nothing that takes it, before any dialog has handled it. */
function esc() {
  assert.equal(windowListeners.size, 1, "the page listens on the window");
  for (const f of windowListeners) f.call(globalThis, { type: "keydown", key: "Escape", defaultPrevented: false, target: globalThis, currentTarget: globalThis, composedPath: () => [globalThis], stopPropagation() {}, preventDefault() {} });
  flush();
}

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
  /** The button the focus was last put on. */
  focused?: string;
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
  onScreen = "market";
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
  // No wait is left running: its timer would hold the test run.
  for (const id of Object.keys(orders.soldWaits.pending)) orders.soldWaits.undo(id);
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

test('"That sale" is recorded as maybe sent while it is out; refused, the trade\'s sale is as it was; through in part, the rest waits', async () => {
  const sold = { ...unmarked(), quantity: 3, unmarked: { listing: null, count: 3, at: Date.now() - 60_000 } };
  const kept = () => JSON.parse(JSON.stringify(orders.settings.sales)) as Sale[];
  const out = held();
  const close = market.close;
  market.close = (async (id: string, n: number, on: Platform) => {
    await out.p;
    return close(id, n, on);
  }) as never;
  orders.settings.sales = [sold];
  site.fail = [REFUSED];
  orders.sendTradeSale(mkt.orders[0], 2);
  // As a quit now would save it: with the listing's copies before the send.
  const mark = kept()[0].unmarked?.unclear;
  assert.deepEqual([mark?.from, mark?.listing], [2, "p1"]);
  out.go();
  await eventually(() => state("p1") === "failed", "that sale refused");
  assert.deepEqual(kept(), [sold]);
  orders.rowWork.retryOf.p1();
  await eventually(() => site.sent.length === 2 && kept()[0].lowered != null, "Try again through");
  assert.deepEqual([kept()[0].lowered?.count, kept()[0].unmarked], [2, { ...sold.unmarked, count: 1 }]);
});

test("the open question about a trade's sale follows the sale: Yes is off, and says why, whenever it would send nothing", async () => {
  site.listings.pc = [listing("p1", "a", 14, 2), listing("p2", "a", 16, 5)];
  await mkt.refresh();
  flush();
  const byId = (id: string) => mkt.orders.find((o) => o.id === id)!;
  const text = () => {
    flush();
    const row = document.body.findAll((e) => e.hasAttribute("data-ask"))[0];
    const yes = row.findAll((e) => e.tagName.toLowerCase() === "button" && /^Yes/.test(e.textContent.trim()))[0];
    return { words: row.textContent.replace(/\s+/g, " "), yes: yes.textContent.trim(), off: yes.hasAttribute("disabled") || (yes as unknown as { disabled?: boolean }).disabled === true, title: yes.getAttribute("title")! };
  };
  const out = held();
  const close = market.close;
  market.close = (async (id: string, n: number, on: Platform) => {
    await out.p;
    return close(id, n, on);
  }) as never;
  orders.settings.sales = [{ ...unmarked(), unmarked: { listing: null, count: 1, at: Date.now() - 60_000 } }];
  orders.recordSale(byId("p2"), 1);
  let q = text();
  assert.deepEqual([q.yes, q.off], ["Yes, that sale: mark 1", false]);
  assert.match(q.words, /not marked sold\. · This sale\? Yes lowers this listing \(16p\)\./);
  // "That sale" goes from p1, and the question on p2 is opened while it is out.
  site.fail = [SERVER_ERROR];
  orders.sendTradeSale(byId("p1"), 1);
  orders.recordSale(byId("p2"), 1);
  q = text();
  assert.deepEqual([q.yes, q.off], ["Yes, that sale", true]);
  assert.match(q.words, /marking it sold right now/);
  // It ends with no clear answer: the same question now says where it can be settled.
  out.go();
  await eventually(() => state("p1") === "failed", "that sale unclear");
  q = text();
  assert.deepEqual([q.yes, q.off], ["Yes, that sale", true]);
  assert.match(q.words, /nothing is sent from here\. Sold on that listing \(\d at 14p\) can settle it/);
  assert.doesNotMatch(q.words, /not marked sold|Yes lowers/);
  assert.match(q.title, /^Off: It may be marked sold already/);
  orders.sendTradeSale(byId("p2"), 1);
  await later(20);
  assert.deepEqual(site.sent, ["pc close p1 1"], "nothing sent from p2");
  // Settled on p1 (its Try again reads the listing: gone already): nothing waits on p2.
  orders.rowWork.retryOf.p1();
  await later(5);
  await mkt.refresh();
  await eventually(() => state("p1") === "done", "settled on p1");
  q = text();
  assert.deepEqual([q.yes, q.off], ["Yes, that sale", true]);
  assert.match(q.words, /don't wait for this listing any more/);
  assert.deepEqual(site.sent, ["pc close p1 1"]);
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
  return soldToTell(orders.settings.soldOut ?? [], orders.settings.soldWaiting ?? []).map((w) => w.body);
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
}
class Story {
  kept: Failed[] = [];
  /** Copies trades logged that "that sale" would mark. */
  waiting = 0;
  /** The failure the row still offers Try again for. */
  last: Failed | null = null;
  /** `n` copies marked by a Sold or "That sale": lets go of the failures of as many or fewer. */
  marked(n: number) {
    this.kept = this.kept.filter((f) => f.n > n);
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
  s.kept.push((s.last = { n, trade: false, unclear: false }));
}
async function refused(s: Story, n: number) {
  await clicked(n, REFUSED);
  s.kept.push((s.last = { n: copiesSent(), trade: false, unclear: false }));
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
  s.kept.push({ n: copiesSent(), trade: false, unclear: true });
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
  if (why) s.kept.push({ n, trade: true, unclear: false });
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
  }],
  ["a trade marked", (s) => trade(s, true)],
  ["that sale", (s) => thatSale(s, ""), (s) => s.waiting > 0],
  ["Try again", (s) => tryAgain(s, ""), (s) => !!s.last],
  ["Try again refused", (s) => tryAgain(s, REFUSED), (s) => !!s.last],
];

/** Every failure kept is told, once, in words no other sale changes. */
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
  assert.equal(times(/This Sold logged no sale itself\./g), s.kept.filter((f) => !f.trade).length, what);
  assert.equal(times(/This Sold logged no sale itself: the trade from the game logged it already\./g), s.kept.filter((f) => f.trade).length, what);
  assert.equal(times(/These may be one sale clicked again\./g), s.kept.length > 1 ? 1 : 0, what);
  assert.doesNotMatch(said, /No sale was logged|if it sold|other sale|after it|\d cop(y|ies)/i, what);
  // The advice first, then each Sold in brief: the pop-up and the bell's list show four lines only.
  const brief = s.kept.map((f) => `Sold of ${f.n}: ${f.unclear ? "may or may not have gone through" : "refused"}.`).join(" ");
  assert.ok(said.startsWith(`Look at Sales and at the listing before you mark it again. ${brief} `), what);
  assert.match(said, /MyOrbiter won't send it again by itself\.$/, what);
}

for (const first of [REFUSED_2, LOST_2, TRADE_IN_WAIT, TRADE_OUT, TRADE_AFTER, THAT_REFUSED])
  test(`every order of three from "${first[0]}" while an update downloads: every failure not let go is told, once, in the same words`, async () => {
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

test("a refused Sold is told in the same words whatever is logged or deleted on Sales since", async () => {
  await downloading();
  await clicked(1, REFUSED);
  const before = told();
  assert.equal(before.length, 1);
  const sale: Sale = { at: Date.now(), item: "Example Item", rank: null, quantity: 1, platinum: 14 };
  for (const sales of [[sale], [{ ...sale, at: sale.at - 60_000 }], [{ ...sale, trade: "t", unmarked: { listing: null, count: 1, at: sale.at } }], [{ ...sale, item: "Example Other" }], []]) {
    orders.settings.sales = sales;
    assert.deepEqual(told(), before);
  }
});

// --- a set of gear traded whole: its trade read while a Sold on its listing waits, or is on its way ---

const [SHADE, LASER, SET] = ["Prisma Shade", "Prisma Burst Laser", "Prisma Shade Set"];
const [SHADE_REF, LASER_REF] = ["/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit", "/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol"];
/** The set listed as p1 (`quantity` copies at 45p) and, `shade`, the Prisma Shade by itself as p2. */
async function listSet(quantity = 1, shade = false) {
  const it = (id: string, name: string, gameRef: string, tags: string[]) => ({ id, slug: `slug_${id}`, gameRef, name, maxRank: null, subtypes: null, tags });
  mkt.items = [it("shade", SHADE, SHADE_REF, ["sentinel"]), it("laser", LASER, LASER_REF, ["weapon"]), it("set", SET, SHADE_REF, ["sentinel", "set"])];
  site.listings.pc = [listing("p1", "set", 45, quantity), ...(shade ? [listing("p2", "shade", 45)] : [])];
  await mkt.refresh();
  flush();
}
/** A trade made now that names these, read and marked as the game's trades are (App.svelte's trade effect). */
const readTrade = (names: string[], platinum = 45) =>
  markTrades([{ uptime: 100, at: Date.now() / 1000, partner: "ExampleBuyer", offered: names.map((name) => ({ name, rank: null, count: 1 })), received: [], platinum_offered: 0, platinum_received: platinum }], 1, {
    sales: () => orders.settings.sales,
    setSales: (sales) => (orders.settings.sales = sales),
    seen: () => {},
    salesOf: (t, byHand) => salesFromTrade(t, mkt.orders, mkt.index, null, null, null, byHand),
    orders: () => mkt.orders,
    sold: (o, n, failed) => mkt.sold(o, n, { quiet: true, failed }),
    outcome: () => {},
    failed: (_key, e) => assert.fail(String(e)),
    now: () => Date.now(),
  });
const logged = () => orders.settings.sales.map((s) => [s.item, s.quantity, s.platinum]);
const question = () => {
  flush();
  return document.body.findAll((e) => e.hasAttribute("data-ask")).map((e) => e.textContent.replace(/\s+/g, " ").trim()).join();
};
const NAMED = [["the Shade alone", [SHADE]], ["the Burst Laser alone", [LASER]], ["both", [SHADE, LASER]]] as const;

for (const [what, names] of NAMED) {
  test(`the set's trade is read in the Undo wait of a Sold on it: one sale, one copy off: the log names ${what}`, async () => {
    await listSet(2);
    orders.recordSale(mkt.orders[0], 1);
    await readTrade([...names]);
    waitUp();
    await eventually(() => site.sent.length === 1 && state("p1") !== "working", "one Sold sent");
    await later(20);
    assert.deepEqual(site.sent, ["pc close p1 1"]);
    assert.deepEqual(logged(), [[SET, 1, 45]]);
    assert.equal(orders.settings.sales[0].unmarked, undefined, "nothing waits any more");
    assert.deepEqual(mkt.orders.map((o) => [o.id, o.quantity]), [["p1", 1]]);
  });

  test(`the set's trade is read while its Sold is on its way: one sale: the log names ${what}`, async () => {
    await listSet();
    const out = held();
    const close = market.close;
    market.close = (async (id: string, n: number, on: Platform) => {
      await out.p;
      return close(id, n, on);
    }) as never;
    orders.recordSale(mkt.orders[0], 1);
    waitUp();
    await eventually(() => state("p1") === "working", "the Sold on its way");
    await later(20);
    const read = readTrade([...names]);
    await later(20);
    out.go();
    await read;
    await eventually(() => state("p1") !== "working" && !mkt.orders.length, "the Sold through");
    await later(20);
    assert.deepEqual(logged(), [[SET, 1, 45]]);
  });
}

test("two sets clicked sold and a trade of one read in the wait: two sales, one of them the trade's", async () => {
  await listSet(2);
  orders.recordSale(mkt.orders[0], 2);
  await readTrade([SHADE], 40);
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(site.sent, ["pc close p1 2"]);
  assert.deepEqual(logged().sort(), [[SET, 1, 40], [SET, 1, 45]]);
});

test("a trade the log had before the click is another sale: No, another logs its own", async () => {
  await listSet(2);
  await readTrade([SHADE], 40);
  orders.recordSale(mkt.orders[0], 1);
  assert.match(question(), /logged 1 Prisma Shade, not marked sold/);
  orders.recordSale(mkt.orders[0], 1, true);
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(logged(), [[SET, 1, 45], [SHADE, 1, 40]]);
});

test("the trade read in the wait closed the Prisma Shade's own listing: the set's row asks, and nothing is sent for it", async () => {
  await listSet(1, true);
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  await readTrade([SHADE]);
  waitUp();
  await later(50);
  assert.deepEqual(site.sent, ["pc close p2 1"], "the trade's own marking only");
  assert.deepEqual(logged(), [[SHADE, 1, 45]]);
  assert.match(question(), /Your sales log has 1 Prisma Shade from your trade.*Is this another sale\?/);
  assert.equal(orders.soldWaits.pending.p1, undefined, "its wait is over");
  assert.equal(told().length, 1, "unanswered, it is told at the next start");
  answer(/^No, that was the same sale$/);
  assert.equal(question(), "");
  assert.deepEqual(told(), [], "answered, nothing is left to tell");
});

for (const lowered of [true, false])
  for (const listed of [1, 2])
    test(`the trade's own marking gets a 502 in the Undo wait of a Sold on the set (${listed} listed), which ${lowered ? "lowered the listing" : "changed nothing"}: Sold asks, and Yes ends with one sale and one copy off`, async () => {
      await listSet(listed);
      const close = market.close;
      if (!lowered)
        market.close = (async (id: string, n: number, on: Platform) => {
          site.sent.push(`${on} close ${id} ${n}`);
          throw new Error(SERVER_ERROR);
        }) as never;
      else site.fail = [SERVER_ERROR];
      orders.recordSale(mkt.orders[0], 1);
      await readTrade([SHADE, LASER]);
      market.close = close;
      waitUp();
      await later(50);
      assert.deepEqual(site.sent, ["pc close p1 1"], "the trade's own marking only");
      assert.deepEqual(logged(), [[SET, 1, 45]]);
      assert.match(question(), /Your trade logged 1, not marked sold.*gave no clear answer.*Yes, that sale: mark 1/);
      assert.equal(told().length, 1, "unanswered, it is told at the next start");
      // Yes reads the listing first, and sends only what it still shows.
      orders.sendTradeSale(mkt.orders[0], 1);
      await later(5);
      await mkt.refresh();
      await eventually(() => state("p1") !== "working" && !orders.settings.sales[0].unmarked, "that sale settled");
      assert.equal(site.sent.length, lowered ? 1 : 2);
      assert.deepEqual(told(), [], "answered, nothing is left to tell");
      assert.deepEqual(logged(), [[SET, 1, 45]]);
      assert.equal((site.listings.pc ?? []).reduce((k, o) => k + o.quantity, 0), listed - 1, "one copy off the listing");
    });

test("any item asks the same after a 502 on its trade's marking in the wait", async () => {
  site.fail = [SERVER_ERROR];
  orders.recordSale(mkt.orders[0], 1);
  await readTrade(["Example Item"], 14);
  waitUp();
  await later(50);
  assert.deepEqual([site.sent, logged()], [["pc close p1 1"], [["Example Item", 1, 14]]]);
  assert.match(question(), /gave no clear answer.*Yes, that sale: mark 1/);
});

test("after a 502 on the trade's marking, No, another: mark 1 sends the Sold and logs it, and doesn't ask again", async () => {
  await listSet(2);
  site.fail = [SERVER_ERROR];
  orders.recordSale(mkt.orders[0], 1);
  await readTrade([SHADE, LASER], 40);
  waitUp();
  await later(50);
  await mkt.refresh();
  orders.recordSale(mkt.orders[0], 1, true);
  waitUp();
  await eventually(() => state("p1") === "done" || !mkt.orders.length, "the Sold through");
  await later(20);
  assert.deepEqual(site.sent, ["pc close p1 1", "pc close p1 1"]);
  assert.deepEqual(logged().sort(), [[SET, 1, 40], [SET, 1, 45]]);
});

test("a Sold on the set that ended unclear, its trade read since: logging what went adds no second sale", async () => {
  await listSet();
  site.fail = [SERVER_ERROR];
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "the Sold unclear");
  await readTrade([SHADE]);
  await mkt.refresh();
  await eventually(() => orders.rowWork.doubt.p1?.stage === "gone", "its copy shown gone");
  orders.rowWork.doubt.p1.log();
  flush();
  assert.deepEqual(logged(), [[SET, 1, 45]]);
});

/**
 * The set listed and, `shade`, the Prisma Shade by itself too; a Sold on the set that didn't go
 * through (`why`); then, `traded`, a trade that names a lone Prisma Shade, for 40p. With the Shade
 * listed, the trade closes that listing and the set stays: another sale. With the set alone, the
 * trade's sale waits, not marked: the set's own, or that of a Prisma Shade that wasn't listed.
 */
async function failedThenShadeSold(why: string, traded = true, shade = true) {
  await listSet(1, shade);
  const close = market.close;
  // Not made, whatever the words: a server error here changes nothing on the listing.
  market.close = (async (id: string, n: number, on: Platform) => {
    site.sent.push(`${on} close ${id} ${n}`);
    throw new Error(why);
  }) as never;
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "the set's Sold failed");
  market.close = close;
  assert.deepEqual([site.sent.splice(0), logged()], [["pc close p1 1"], []], "nothing logged for the Sold that failed");
  if (traded) {
    await readTrade([SHADE], 40);
    assert.deepEqual([site.sent.splice(0), logged()], [shade ? ["pc close p2 1"] : [], [[SHADE, 1, 40]]], "the trade logged its sale, and closed the Shade's listing when there is one");
  }
  if (why === SERVER_ERROR) {
    await mkt.refresh();
    await eventually(() => orders.rowWork.doubt.p1?.stage === "listed", "the set read as still listed");
  }
  assert.ok(mkt.orders.some((o) => o.id === "p1" && o.quantity === 1), "the set is still listed");
}
const ANOTHER = /Your sales log has 1 Prisma Shade from your trade.*Is this another sale\?/;
/** What a first click asks while the trade's sale waits for the set, not marked. */
const THAT = /^Your trade logged 1 Prisma Shade, not marked sold\. · This sale\? Yes lowers this listing \(45p\)\. Yes, that sale: mark 1 No, another: mark 1$/;
/** The set's row asks what a first click asks (`words`), with nothing sent or logged for it, and is free for the answer. */
async function rowAsked(words = ANOTHER) {
  await eventually(() => state("p1") === "done" || (!!question() && state("p1") !== "working"), "the set's row asks, or its Sold is through");
  await later(20);
  assert.deepEqual([site.sent, logged()], [[], [[SHADE, 1, 40]]], "nothing sent or logged before the answer");
  assert.match(question(), words);
  assert.equal(orders.rowWork.doubt.p1, undefined, "the row no longer speaks of the Sold that failed");
  assert.deepEqual(JSON.parse(JSON.stringify([orders.settings.soldOut, orders.settings.soldWaiting])), [[], []], "nothing left to tell at the next start");
}
/** The set's Sold through: marked sold once. */
async function through() {
  await eventually(() => state("p1") === "done", "the Sold through");
  await later(20);
  assert.deepEqual(site.sent, ["pc close p1 1"], "the set marked sold, once");
}
/** The answer "Yes: mark 1 more sold": a new click, which waits out its Undo and is sent. */
async function another() {
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1, true);
  waitUp();
  await through();
}
/** Presses the answer named `words` under the set's row, as the player does. */
function answer(words: RegExp) {
  flush();
  const row = document.body.findAll((e) => e.getAttribute("data-ask") === "p1")[0];
  const [button] = row.findAll((e) => e.tagName.toLowerCase() === "button" && words.test(e.textContent.trim()));
  assert.ok(button, `the question has the answer ${words}`);
  assert.ok(!button.hasAttribute("disabled") && (button as unknown as { disabled?: boolean }).disabled !== true, "the answer is on");
  button.click();
  flush();
}

for (const [what, why] of [["was refused", REFUSED], ["ended unclear, the set read as still listed", SERVER_ERROR]] as const) {
  test(`a Sold on the set that ${what}, then a lone Prisma Shade traded: Try again asks as a first click does, and another sale is logged beside the Shade's`, async () => {
    await failedThenShadeSold(why);
    orders.rowWork.retryOf.p1();
    await rowAsked();
    await another();
    assert.deepEqual(logged().sort(), [[SET, 1, 45], [SHADE, 1, 40]], "two sales, 85p in all");
  });

  test(`a Sold on the set that ${what}, then a lone Prisma Shade traded: Try again asks, and left unanswered sends and logs nothing`, async () => {
    await failedThenShadeSold(why);
    orders.rowWork.retryOf.p1();
    await rowAsked();
    await later(50);
    assert.deepEqual([site.sent, logged(), state("p1")], [[], [[SHADE, 1, 40]], "idle"]);
    assert.ok(mkt.orders.some((o) => o.id === "p1" && o.quantity === 1), "the set is still listed");
  });

  test(`a Sold on the set that ${what}, no trade since: Try again logs the set's sale once, and asks nothing`, async () => {
    await failedThenShadeSold(why, false);
    orders.rowWork.retryOf.p1();
    await through();
    assert.equal(question(), "");
    assert.deepEqual(logged(), [[SET, 1, 45]]);
  });

  // The set listed alone: the trade's sale waits, not marked, and nothing tells the set's own sale
  // from that of a Prisma Shade that wasn't listed. Try again asks what a first click asks.
  test(`a Sold on the set that ${what}, the set listed alone, then a lone Prisma Shade traded: Try again asks as a first click does, and "that sale" leaves the trade's sale as the only one`, async () => {
    await failedThenShadeSold(why, true, false);
    orders.rowWork.retryOf.p1();
    await rowAsked(THAT);
    answer(/^Yes, that sale: mark 1$/);
    await through();
    assert.deepEqual(logged(), [[SET, 1, 40]], "the trade's sale, as the set it was: 40p in all");
    assert.equal(orders.settings.sales[0].unmarked, undefined, "nothing waits any more");
    assert.ok(!mkt.orders.some((o) => o.id === "p1"), "the set is no longer listed");
  });

  test(`a Sold on the set that ${what}, the set listed alone, then a lone Prisma Shade traded: Try again asks, and "another" logs the set's sale beside the Shade's`, async () => {
    await failedThenShadeSold(why, true, false);
    orders.rowWork.retryOf.p1();
    await rowAsked(THAT);
    answer(/^No, another: mark 1$/);
    assert.deepEqual([site.sent, logged()], [[], [[SHADE, 1, 40]]], "a new Sold, which waits out its Undo");
    waitUp();
    await through();
    assert.deepEqual(logged().sort(), [[SET, 1, 45], [SHADE, 1, 40]], "two sales, 85p in all");
  });

  test(`a Sold on the set that ${what}, the set listed alone, then a lone Prisma Shade traded: Try again asks, and left unanswered sends and logs nothing`, async () => {
    await failedThenShadeSold(why, true, false);
    orders.rowWork.retryOf.p1();
    await rowAsked(THAT);
    await later(50);
    assert.deepEqual([site.sent, logged(), state("p1")], [[], [[SHADE, 1, 40]], "idle"]);
    assert.ok(mkt.orders.some((o) => o.id === "p1" && o.quantity === 1), "the set is still listed");
  });
}

test("the set listed alone, a Sold on it refused, then a lone Prisma Shade traded: a new Sold click asks what Try again asks", async () => {
  await failedThenShadeSold(REFUSED, true, false);
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  await rowAsked(THAT);
});

test("two sets clicked sold and refused, the set listed alone, then a lone Prisma Shade traded: Try again asks, \"that sale\" marks one, and a Sold on the other logs it beside the trade's", async () => {
  await listSet(2);
  site.fail = [REFUSED];
  orders.recordSale(mkt.orders[0], 2);
  waitUp();
  await eventually(() => state("p1") === "failed", "the Sold of two refused");
  assert.deepEqual([site.sent.splice(0), logged()], [["pc close p1 2"], []]);
  await readTrade([SHADE], 40);
  orders.rowWork.retryOf.p1();
  await eventually(() => state("p1") === "done" || (!!question() && state("p1") !== "working"), "the set's row asks, or its Sold is through");
  await later(20);
  assert.deepEqual([site.sent, logged()], [[], [[SHADE, 1, 40]]], "nothing sent or logged before the answer");
  assert.match(question(), /not marked sold\. · This sale\?.*Yes, that sale: mark 1 No, another: mark 2$/);
  answer(/^Yes, that sale: mark 1$/);
  await through();
  assert.deepEqual([logged(), mkt.orders.map((o) => [o.id, o.quantity])], [[[SET, 1, 40]], [["p1", 1]]], "one sale, and one set still listed");
  // The other set: a Sold on it asks whether one more sold since, and Yes logs it.
  site.sent.splice(0);
  orders.recordSale(mkt.orders[0], 1);
  assert.match(question(), /MyOrbiter already marked 1 sold from your trade.*Sold 1 more since\?/);
  answer(/^Yes: mark 1 more sold$/);
  waitUp();
  await eventually(() => !mkt.orders.length && state("p1") !== "working", "the second Sold through");
  await later(20);
  assert.deepEqual([site.sent, logged().sort()], [["pc close p1 1"], [[SET, 1, 40], [SET, 1, 45]]], "two sales, 85p in all, each marked sold once");
});

test("the set's trade read while its Sold was on its way, and the Sold refused: Try again asks, and \"that sale\" ends with one sale and the set marked sold once more", async () => {
  await listSet();
  const out = held();
  const close = market.close;
  market.close = (async (id: string, n: number, on: Platform) => {
    site.sent.push(`${on} close ${id} ${n}`);
    await out.p;
    throw new Error(REFUSED);
  }) as never;
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "working" && site.sent.length === 1, "the Sold on its way");
  await later(20);
  await readTrade([SHADE], 40);
  out.go();
  await eventually(() => state("p1") === "failed", "the set's Sold failed");
  market.close = close;
  assert.deepEqual([site.sent.splice(0), logged()], [["pc close p1 1"], [[SHADE, 1, 40]]], "the trade's sale waits, not marked");
  orders.rowWork.retryOf.p1();
  await rowAsked(THAT);
  answer(/^Yes, that sale: mark 1$/);
  await through();
  assert.deepEqual(logged(), [[SET, 1, 40]], "one sale, the trade's");
});

/**
 * The set listed alone as p1, a Sold on it refused, then a lone Prisma Shade traded for 40p: its sale
 * waits, not marked, and knows no listing. Then "that sale" is pressed on another listing, p3:
 * `other` "set", a second listing of the set (50p, there from the start); "shade", a listing of the
 * Prisma Shade added after the trade. `close`: warframe.market's answer to that press.
 */
async function refusedThenThatSaleOnP3(other: "set" | "shade", close: typeof market.close) {
  await listSet();
  if (other === "set") {
    site.listings.pc!.push(listing("p3", "set", 50));
    await mkt.refresh();
  }
  site.fail = [REFUSED];
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "the set's Sold refused");
  await readTrade([SHADE], 40);
  if (other === "shade") {
    site.listings.pc!.push(listing("p3", "shade", 45));
    await mkt.refresh();
  }
  flush();
  assert.deepEqual([site.sent.splice(0), logged(), orders.settings.sales[0].unmarked?.listing], [["pc close p1 1"], [[SHADE, 1, 40]], null], "the trade's sale waits, not marked, for no listing it knows");
  const before = market.close;
  market.close = close;
  orders.sendTradeSale(mkt.orders.find((o) => o.id === "p3")!, 1);
  await eventually(() => orders.settings.sales[0].unmarked?.unclear?.listing === "p3", '"that sale" sent for p3');
  return () => void (market.close = before);
}
/** Try again on the set's row p1 asked instead of sending: `sent` is all that went, and only the trade's sale is logged. A first click asks the same. */
async function p1Asked(words: RegExp, sent: string[]) {
  orders.rowWork.retryOf.p1();
  await eventually(() => state("p1") === "done" || (!!question() && state("p1") !== "working"), "the set's row asks, or its Sold is through");
  await later(20);
  assert.deepEqual([site.sent, logged()], [sent, [[SHADE, 1, 40]]], "nothing sent for the set, and nothing logged for it");
  const asked = question();
  assert.match(asked, words);
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  assert.equal(question(), asked, "a first click asks the same");
  assert.deepEqual(site.sent, sent);
}

for (const other of ["set", "shade"] as const) {
  const p3 = other === "set" ? "a second listing of the set" : "a listing of the Prisma Shade added since";
  // "That sale" pressed on p3 left a mark on the trade's sale that names p3. A Sold on p1 going
  // through would count that sale as its own and log nothing (withSold), so Try again asks first.
  test(`a Sold on the set refused, a lone Prisma Shade traded, "that sale" pressed on ${p3} with no clear answer: Try again on the set asks, and "another" logs its sale`, async () => {
    const back = await refusedThenThatSaleOnP3(other, (async (id: string, n: number, on: Platform) => {
      // Not made: this server error changes nothing on the listing.
      site.sent.push(`${on} close ${id} ${n}`);
      throw new Error(SERVER_ERROR);
    }) as never);
    await eventually(() => state("p3") === "failed", '"that sale" ended unclear');
    back();
    assert.deepEqual(site.sent.splice(0), ["pc close p3 1"]);
    await p1Asked(/^Your trade logged 1 Prisma Shade\. · It may be marked sold already on another of your listings of this item, so nothing is sent from here\. .* Yes, that sale No, another: mark 1$/, []);
    answer(/^No, another: mark 1$/);
    waitUp();
    await through();
    assert.deepEqual(logged().sort(), [[SET, 1, 45], [SHADE, 1, 40]], "two sales, 85p in all");
  });

  test(`a Sold on the set refused, a lone Prisma Shade traded, "that sale" pressed on ${p3} and still on its way: Try again on the set asks, and both sales end in the log`, async () => {
    const out = held();
    const close = market.close;
    const back = await refusedThenThatSaleOnP3(other, (async (id: string, n: number, on: Platform) => {
      if (id === "p3") await out.p;
      return close(id, n, on);
    }) as never);
    await p1Asked(/^Your trade logged 1 Prisma Shade\. · If it's this sale, MyOrbiter is marking it sold right now\. Yes, that sale No, another: mark 1$/, []);
    out.go();
    await eventually(() => !mkt.orders.some((o) => o.id === "p3") && state("p3") !== "working", '"that sale" through on p3');
    back();
    assert.deepEqual([site.sent.splice(0), logged()], [["pc close p3 1"], [[other === "set" ? SET : SHADE, 1, 40]]], "the trade's sale, marked on p3");
    answer(/^No, another: mark 1$/);
    waitUp();
    await through();
    assert.deepEqual(logged().sort(), other === "set" ? [[SET, 1, 40], [SET, 1, 45]] : [[SET, 1, 45], [SHADE, 1, 40]], "two listings closed, two sales, 85p in all");
  });
}

test("any item: a Sold refused, then a trade whose marking of that listing gets no clear answer: Try again asks as the end of the Undo wait does, and Yes ends with one sale and one copy off", async () => {
  site.fail = [REFUSED];
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "the Sold refused");
  const close = market.close;
  // Not made: this server error changes nothing on the listing.
  market.close = (async (id: string, n: number, on: Platform) => {
    site.sent.push(`${on} close ${id} ${n}`);
    throw new Error(SERVER_ERROR);
  }) as never;
  await readTrade(["Example Item"], 14);
  market.close = close;
  assert.deepEqual([site.sent.splice(0), logged(), mkt.orders.map((o) => [o.id, o.quantity])], [["pc close p1 1", "pc close p1 1"], [["Example Item", 1, 14]], [["p1", 2]]], "the Sold refused, then the trade's marking with no clear answer: both copies still listed");
  orders.rowWork.retryOf.p1();
  await eventually(() => state("p1") === "done" || (!!question() && state("p1") !== "working"), "the row asks, or its Sold is through");
  await later(20);
  assert.deepEqual([site.sent, logged()], [[], [["Example Item", 1, 14]]], "nothing sent or logged before the answer");
  assert.match(question(), /^Your trade logged 1, not marked sold\. · This sale\? warframe\.market gave no clear answer to MyOrbiter's marking: Yes reads this listing again first, and sends only what it still shows\. Yes, that sale: mark 1 No, another: mark 1$/);
  // Yes reads the listing first: it still shows both copies, so the trade's copy is marked now.
  answer(/^Yes, that sale: mark 1$/);
  await later(5);
  await mkt.refresh();
  await eventually(() => state("p1") === "done" && !orders.settings.sales[0].unmarked, "that sale settled");
  assert.deepEqual([site.sent, logged(), mkt.orders.map((o) => [o.id, o.quantity])], [["pc close p1 1"], [["Example Item", 1, 14]], [["p1", 1]]], "one sale, one copy off");
});

test("the row of a Sold that ended unclear and is read as still listed says Try again may ask first, and so do the button's words", async () => {
  await failedThenShadeSold(SERVER_ERROR, true, false);
  const d = orders.rowWork.doubt.p1;
  assert.equal(soldDoubtWords(d.stage, d.count), "warframe.market still lists the copies, so it most likely didn't go through. Try again sends 1, but may ask first when a trade since then could be this sale.");
  // The button's own words, on that row and on a refused one, as the page has them.
  assert.ok(page.includes("`Send the Sold again: ${d.count}; it may ask first when a trade since then could be this sale`"), "the tooltip of Try again on a Sold read as still listed");
  assert.ok(page.includes('title="Try the same change again"') && !page.includes("Send the same change again"), "the tooltip of Try again on a failed row promises no send");
  orders.rowWork.retryOf.p1();
  await rowAsked(THAT);
});

test("a Sold on the set that was refused, then a lone Prisma Shade traded: a new Sold click asks, and another sale is logged beside the Shade's", async () => {
  await failedThenShadeSold(REFUSED);
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  await rowAsked();
  await another();
  assert.deepEqual(logged().sort(), [[SET, 1, 45], [SHADE, 1, 40]]);
});

test("no trade read: the set's Sold is logged as it was sent", async () => {
  await listSet();
  orders.recordSale(mkt.orders[0], 1);
  waitUp();
  await eventually(() => !mkt.orders.length && orders.settings.sales.length === 1, "the Sold through");
  assert.deepEqual(logged(), [[SET, 1, 45]]);
});

// ---- copies a press that shows hidden listings takes off (marketStore.svelte.ts › setShown)

const ARC = "/Example/Arcane";
/** Listing p1: 40 unranked Example Arcanes at 5p, hidden under 50p, with 29 that can go. `change`: waited for before warframe.market answers the press. */
function tooMany(change: () => Promise<void> = async () => {}) {
  const arcane: MyOrder = { ...listing("p1", "arc", 5, 40), rank: 0, visible: false };
  site.listings.pc = [arcane];
  mkt.orders = [{ ...arcane }];
  mkt.items = [{ id: "arc", slug: "example_arcane", gameRef: ARC, name: "Example Arcane", maxRank: 5, subtypes: null, tags: ["arcane_enhancement", "rare"] }];
  const inv = (item_id: string, category: string, quantity: number, rank: number | null = null) => ({ item_id, name: "Example Arcane", category, quantity, mastered: category === "weapon", image_name: null, rank, max_rank: rank });
  mkt.model = buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [inv(ARC, "arcane", 29), inv(`${ARC}#5`, "arcane", 1, 5), inv("/Example/Rifle", "weapon", 1)],
    catalog: [
      { uniqueName: ARC, name: "Example Arcane", category: "Arcanes", maxRank: 5, tradable: true, rarity: "Rare" },
      { uniqueName: "/Example/Rifle", name: "Example Rifle", category: "Primary", masterable: true },
    ],
    relics: [],
    prices: { prices: { "Example Arcane": 5 }, max_rank_prices: { "Example Arcane": 200 }, trade_rate: {} },
  } as never);
  mkt.advice = defaultAdvice();
  orders.settings.minPrice = 1;
  orders.settings.minByCategory = {};
  mkt.rules = orders.settings;
  orders.settings.hideUnder.hidden = [{ id: "p1", whose: mkt.whose!, platinum: 5, quantity: 40, under: 50, at: Date.now() }];
  market.update = (async (id: string, c: Partial<MyOrder>) => {
    await change();
    site.sent.push(`show ${id} ${c.quantity}`);
    site.listings.pc = site.listings.pc!.map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
}
const upNow = () => site.listings.pc!.map((o) => [o.visible, o.quantity]);
/** warframe.market's words for a change whose answer never came: it may have gone through. */
const NO_ANSWER = "warframe.market couldn't be reached: operation timed out";
/** What a press that shows hidden listings says under its button. */
const said = (r: unknown) => shownLines(r as ShownAgain, () => "Example Arcane R0").map((l) => l.text).join("\n");
/** A close that changes nothing on the listing, whatever the words. */
const notTaken = (why: string) =>
  (async (id: string, n: number) => {
    site.sent.push(`pc close ${id} ${n}`);
    throw new Error(why);
  }) as never;
/** A trade of `n` arcanes read now, its marking sent at once, as the game's trades are (App.svelte's trade effect). */
const arcanesTraded = (n: number) =>
  markTrades([{ uptime: 100, at: Date.now() / 1000, partner: "ExampleBuyer", offered: [{ name: "Example Arcane", rank: 0, count: n }], received: [], platinum_offered: 0, platinum_received: 5 * n }], 1, {
    sales: () => orders.settings.sales,
    setSales: (sales) => (orders.settings.sales = sales),
    seen: () => {},
    salesOf: () => [{ name: "Example Arcane", rank: 0, subtype: null, count: n, platinumEach: 5, order: mkt.orders[0] }],
    orders: () => mkt.orders,
    sold: (o, k, failed) => mkt.sold(o, k, { quiet: true, failed }),
    outcome: () => {},
    failed: (_key, e) => assert.fail(String(e)),
    now: () => Date.now(),
  });
const sales = () => orders.settings.sales.map((s) => [s.quantity, s.lowered?.count, s.unmarked?.count]);
/** "Yes, that sale" for `n` copies, with the routine read it may wait for. */
async function thatSaleOf(n: number) {
  orders.sendTradeSale(mkt.orders[0], n);
  await later(10);
  await mkt.refresh();
  await eventually(() => state("p1") !== "working", "that sale answered");
}

for (const [name, press] of [
  ["Show the listings hidden under a price", () => mkt.showHiddenUnder()],
  ["Make hidden listings visible", async () => {
    const r: ShownAgain = { shown: [], lowered: [], stayed: [] };
    await mkt.showHidden(mkt.orders.filter((o) => !o.visible), undefined, false, r);
    return r;
  }],
] as [string, () => Promise<unknown>][]) {
  test(`${name}, pressed in a Sold's Undo wait: the listing isn't lowered under it, and the Sold goes and is logged`, async () => {
    tooMany();
    orders.recordSale(mkt.orders[0], 3);
    await press();
    assert.deepEqual(site.sent, []);
    waitUp();
    await eventually(() => state("p1") === "done", "the Sold through");
    assert.deepEqual(site.sent, ["pc close p1 3"]);
    assert.deepEqual(orders.settings.sales.map((s) => s.quantity), [3]);
  });

  for (const lost of [false, true]) test(`${name}: a Sold isn't taken while its lower number is on its way${lost ? ", nor lost when the answer is" : ""}; clicked after it, it goes and is logged`, async () => {
    const answer = held();
    const asked = held();
    tooMany();
    const up = market.update;
    market.update = (async (...a: Parameters<typeof up>) => {
      await up(...a);
      asked.go();
      await answer.p;
      if (lost) throw new Error(NO_ANSWER);
    }) as never;
    const pressed = press();
    await asked.p;
    // A read that lands meanwhile changes nothing of that.
    await mkt.refresh();
    assert.equal(mkt.lowering("p1"), true, "its Sold buttons are off");
    orders.recordSale(mkt.orders[0], 3);
    assert.equal(orders.soldWaits.pending.p1, undefined);
    answer.go();
    await pressed;
    assert.deepEqual([upNow(), mkt.lowering("p1")], [[[true, 29]], false]);
    orders.recordSale(mkt.orders[0], 3);
    waitUp();
    await eventually(() => state("p1") === "done", "the Sold through");
    assert.deepEqual(site.sent, ["show p1 29", "pc close p1 3"]);
    assert.deepEqual(orders.settings.sales.map((s) => s.quantity), [3]);
    assert.deepEqual(upNow(), [[true, 26]]);
  });

  test(`${name}, its answer lost and the listings unread since: a Sold waits for a read, and a trade's marking isn't measured by the count held`, async () => {
    tooMany();
    const [up, read] = [market.update, market.myOrders];
    market.update = (async (...a: Parameters<typeof up>) => {
      await up(...a);
      market.myOrders = async () => assert.fail("503 Service Unavailable");
      throw new Error(NO_ANSWER);
    }) as never;
    const r = await press();
    assert.match(said(r), /^0 listings shown again\.\nExample Arcane R0 may or may not be shown now: warframe\.market gave no clear answer \(.*operation timed out\), and your listings couldn't be read since\.$/);
    assert.equal(mkt.lowering("p1"), true);
    orders.recordSale(mkt.orders[0], 3);
    assert.equal(orders.soldWaits.pending.p1, undefined);
    const close = market.close;
    market.close = notTaken(SERVER_ERROR);
    await arcanesTraded(3);
    market.close = close;
    market.myOrders = read;
    await mkt.refresh();
    assert.deepEqual([mkt.lowering("p1"), mkt.orders[0].quantity], [false, 29]);
    // The 11 copies the press took off aren't taken for the trade's: it can't be told, and nothing is sent.
    await thatSaleOf(3);
    assert.deepEqual([sales(), site.sent], [[[3, undefined, 3]], ["show p1 29", "pc close p1 3"]]);
    orders.recordSale(mkt.orders[0], 3);
    assert.match(question(), /MyOrbiter can't tell from this listing, so nothing is sent\. Check its count/);
  });

  test(`${name}: what it says when its answer is lost is what the read after it shows`, async () => {
    tooMany();
    const up = market.update;
    market.update = (async (...a: Parameters<typeof up>) => {
      await up(...a);
      throw new Error(NO_ANSWER);
    }) as never;
    assert.equal(said(await press()), "1 listing shown again, with fewer copies: no more can go now.\nExample Arcane R0: shown with 29 copies, it was 40.");
    assert.deepEqual(orders.settings.hideUnder.hidden, []);
    const next = await mkt.showHiddenUnder();
    assert.deepEqual(next?.left, [], "not told again as shown by something else");

    tooMany();
    market.update = (async () => {
      throw new Error(NO_ANSWER);
    }) as never;
    assert.equal(said(await press()), `0 listings shown again.\nExample Arcane R0 stays hidden: warframe.market didn't take it (${NO_ANSWER}).`);
    assert.deepEqual(orders.settings.hideUnder.hidden.map((h: { id: string }) => h.id), ["p1"]);
  });

  test(`${name}, pressed while a Try again is on its way: the listing isn't lowered under it`, async () => {
    tooMany();
    site.fail = [REFUSED];
    orders.recordSale(mkt.orders[0], 3);
    waitUp();
    await eventually(() => state("p1") === "failed", "the Sold refused");
    const answer = held();
    market.close = (async (id: string, n: number) => {
      site.sent.push(`pc close ${id} ${n}`);
      await answer.p;
      throw new Error(REFUSED);
    }) as never;
    orders.rowWork.retryOf.p1();
    await eventually(() => site.sent.length === 2, "Try again sent");
    await press();
    const sent = [...site.sent];
    answer.go();
    await eventually(() => state("p1") === "failed", "Try again refused");
    assert.deepEqual(sent, ["pc close p1 3", "pc close p1 3"]);
    assert.deepEqual(upNow(), [[false, 40]]);
  });

  // 35 sold of 40, and 29 can go: a listing lowered to 29 would cut the Sold short.
  for (const why of [REFUSED, SERVER_ERROR]) test(`${name}, pressed after a Sold ${why === REFUSED ? "was refused" : "ended unclear and didn't go through"}: not lowered while Try again is there, which sends every copy clicked`, async () => {
    tooMany();
    const close = market.close;
    market.close = notTaken(why);
    orders.recordSale(mkt.orders[0], 35);
    waitUp();
    await eventually(() => state("p1") === "failed", "the Sold failed");
    market.close = close;
    const r = await press();
    assert.match(said(r), /Only 29 can go .*It can be shown with those once the Sold on its row is settled: answer it or try it again there, or change the listing's number yourself\.$/);
    assert.deepEqual(upNow(), [[false, 40]]);
    await mkt.refresh();
    flush();
    if (why === SERVER_ERROR) {
      await eventually(() => orders.rowWork.doubt.p1?.stage === "listed", "read as still listed");
      await press();
    }
    orders.rowWork.retryOf.p1();
    await eventually(() => state("p1") === "done", "Try again through");
    assert.deepEqual(site.sent, ["pc close p1 35", "pc close p1 35"]);
    assert.deepEqual(orders.settings.sales.map((s) => s.quantity), [35]);
    assert.deepEqual(upNow(), [[false, 5]]);
  });

  test(`${name}, pressed after a failed Sold was dismissed: the listing is shown with the copies that can go`, async () => {
    tooMany();
    const close = market.close;
    market.close = notTaken(SERVER_ERROR);
    orders.recordSale(mkt.orders[0], 3);
    waitUp();
    await eventually(() => state("p1") === "failed", "the Sold failed");
    market.close = close;
    await mkt.refresh();
    await eventually(() => orders.rowWork.doubt.p1?.stage === "listed", "read as still listed");
    orders.rowWork.dismiss("p1");
    orders.rowWork.jobs.get("p1").reset();
    await press();
    assert.deepEqual(upNow(), [[true, 29]]);
  });

  test(`${name}, a trade's marking with no clear answer that didn't go through: not lowered under it, and "that sale" marks the copies`, async () => {
    tooMany();
    const close = market.close;
    market.close = notTaken(SERVER_ERROR);
    await arcanesTraded(3);
    market.close = close;
    const r = await press();
    assert.match(said(r), /Only 29 can go .*It can be shown with those once a trade's sale that may still be marked on it is settled: Sold on its row asks about it\.$/);
    await thatSaleOf(3);
    assert.deepEqual([site.sent, sales(), upNow()], [["pc close p1 3", "pc close p1 3"], [[3, 3, undefined]], [[false, 37]]]);
    // (Its copies changed, so Hide under a price no longer holds it.)
    await mkt.showHidden(mkt.orders);
    assert.deepEqual(upNow(), [[true, 29]]);
  });

  // The 11 copies the trade took are why only 29 can go: lowered for them, the listing would lose them twice.
  for (const which of ["the listing it tried", "no listing"]) test(`${name}, a trade's sale of fewer copies than can go waits, knowing ${which}: not lowered under it, and after "that sale" all 29 are listed`, async () => {
    tooMany();
    site.fail = [REFUSED];
    await arcanesTraded(11);
    if (which === "no listing") orders.settings.sales[0].unmarked!.listing = null;
    assert.match(said(await press()), /Only 29 can go .*a trade's sale that may still be marked on it is settled: Sold on its row asks about it\.$/);
    assert.deepEqual(upNow(), [[false, 40]]);
    await thatSaleOf(11);
    assert.deepEqual([site.sent, sales(), upNow()], [["pc close p1 11", "pc close p1 11"], [[11, 11, undefined]], [[false, 29]]]);
    await mkt.showHidden(mkt.orders);
    assert.deepEqual(upNow(), [[true, 29]]);
  });

  test(`${name}, a trade's marking with no measure of the listing: not lowered, and the line sends to its count, not to Sold`, async () => {
    tooMany();
    orders.settings.sales = [{ at: Date.now(), item: "Example Arcane", rank: 0, quantity: 3, platinum: 5, trade: "t1", unmarked: { listing: "p1", count: 3, at: Date.now(), unclear: { from: 0, at: Date.now() } } }];
    const r = said(await press());
    assert.match(r, /Only 29 can go .*It isn't lowered: a trade's sale may be marked sold already, and MyOrbiter can't tell from this listing\. Check its count on warframe\.market, then change its number on its row\.$/);
    assert.doesNotMatch(r, /asks about it/);
    assert.deepEqual([site.sent, upNow()], [[], [[false, 40]]]);
  });

  test(`${name}, pressed once a refused Sold's row has let go of Try again: still not lowered, and the next Sold leaves all 29 listed`, async () => {
    tooMany();
    site.fail = [REFUSED];
    orders.recordSale(mkt.orders[0], 11);
    waitUp();
    await eventually(() => state("p1") === "failed", "the Sold refused");
    // As its timer does.
    orders.rowWork.jobs.get("p1").reset();
    assert.match(said(await press()), /Only 29 can go .*once the Sold on its row is settled: /);
    assert.deepEqual(upNow(), [[false, 40]]);
    orders.recordSale(mkt.orders[0], 11);
    waitUp();
    await eventually(() => state("p1") === "done", "the Sold through");
    await mkt.showHidden(mkt.orders);
    assert.deepEqual([upNow(), orders.settings.sales.map((s) => s.quantity)], [[[true, 29]], [11]]);
  });

  test(`${name}, pressed while a Sold's question is open on the row: not lowered under it`, async () => {
    tooMany();
    orders.settings.sales = [{ at: Date.now(), item: "Example Arcane", rank: 0, quantity: 1, platinum: 5, trade: "t1", lowered: { listing: "p1", count: 1, at: Date.now() } }];
    orders.recordSale(mkt.orders[0], 11);
    assert.match(question(), /already marked/);
    await press();
    assert.deepEqual([site.sent, upNow()], [[], [[false, 40]]]);
    orders.recordSale(mkt.orders[0], 11, true);
    waitUp();
    await eventually(() => state("p1") === "done", "the Sold through");
    await mkt.showHidden(mkt.orders);
    assert.deepEqual(upNow(), [[true, 29]]);
  });

  test(`${name}, a trade's sale of more copies than can go refused: not lowered under it, and "that sale" marks them all`, async () => {
    tooMany();
    site.fail = [REFUSED];
    await arcanesTraded(35);
    await press();
    assert.deepEqual(upNow(), [[false, 40]]);
    await thatSaleOf(35);
    assert.deepEqual([site.sent, sales(), upNow()], [["pc close p1 35", "pc close p1 35"], [[35, 35, undefined]], [[false, 5]]]);
  });

  test(`${name}, a trade's marking sent while the press's change is on its way, with no clear answer: the copies taken off aren't taken for the trade's`, async () => {
    const answer = held();
    const asked = held();
    tooMany(() => (asked.go(), answer.p));
    const close = market.close;
    market.close = notTaken(SERVER_ERROR);
    const pressed = press();
    await asked.p;
    const marked = arcanesTraded(3);
    await later(10);
    assert.deepEqual(site.sent, [], "the marking waits for the press's answer");
    answer.go();
    await Promise.all([pressed, marked]);
    market.close = close;
    await mkt.refresh();
    assert.deepEqual(upNow(), [[true, 29]]);
    await thatSaleOf(3);
    assert.deepEqual([site.sent, sales()], [["show p1 29", "pc close p1 3"], [[3, undefined, 3]]], "nothing recorded as marked");
  });
}

test("the row's Sold buttons and its trade question are off while a press's lower number is on its way", () => {
  assert.match(page, /const soldOff = \(id: string\) => .*mkt\.lowering\(id\);/);
  assert.match(page, /disabled=\{!rowFree\(o\.id\) \|\| mkt\.lowering\(o\.id\) \|\| !yes\.sends\}/);
});

// --- a Sold whose wait is over and that asks about a trade's sale instead of going: never lost unseen ---

/** A Sold on the set p1 in its wait, and the Prisma Shade's own listing p2 closed by a trade read meanwhile. */
async function shadeSoldInTheWait(more: MyOrder[] = []) {
  await listSet(1, true);
  site.listings.pc!.push(...more);
  await mkt.refresh();
  flush();
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  await readTrade([SHADE]);
  assert.deepEqual(site.sent.splice(0), ["pc close p2 1"], "the trade's own marking");
}
const asks = () => document.body.findAll((e) => e.hasAttribute("data-ask")).map((e) => e.getAttribute("data-ask"));

test("MyOrbiter quits inside the wait of a Sold that then asks: nothing is sent, and the next start says so", async () => {
  await shadeSoldInTheWait();
  await beforeLeaving(50, async () => {});
  assert.deepEqual(site.sent, []);
  const [body, ...more] = told();
  assert.deepEqual(more, []);
  assert.match(body, /^Look at Sales and at the listing before you mark it again\. Sold of 1: may not have been sent\. The Sold of 1 on warframe\.market \(45p each\), clicked at .*, wasn't sent when MyOrbiter last saved it: a trade read after the click may be that same sale, and the question about it had no answer yet\. If saving your settings failed after that, it may have been sent\. This Sold logged no sale itself\. MyOrbiter won't send it again by itself\.$/);
  // As the settings file has it after the restart.
  assert.deepEqual(soldToTell([], soldOutOf(JSON.parse(JSON.stringify(orders.settings.soldWaiting)))).map((w) => w.body), [body]);
});

test("a switch of platform inside the wait of a Sold that asks: nothing is sent, it is told if MyOrbiter closes, and the question is there once the platform is back", async () => {
  await shadeSoldInTheWait();
  await toAndRead("xbox", "x1");
  waitUp();
  await later(50);
  assert.deepEqual([site.sent, asks()], [[], []], "no row to ask under, and nothing sent unasked");
  assert.match(told().join(), /clicked at .*, wasn't sent when MyOrbiter last saved it: a trade read after the click may be that same sale/);
  await mkt.refresh();
  assert.equal(told().length, 1, "a read of the other platform's listings says nothing of it");
  await toAndRead("pc", "p1");
  assert.match(question(), ANOTHER);
  // Another sale: sent, and in the log beside the trade's.
  answer(/^Yes: mark 1 more sold$/);
  waitUp();
  await eventually(() => state("p1") === "done", "the Sold through");
  assert.deepEqual(site.sent, ["pc close p1 1"]);
  assert.deepEqual(logged().sort(), [[SHADE, 1, 45], [SET, 1, 45]].sort());
  assert.deepEqual(told(), []);
});

test("a Sold clicked on another row leaves the question of a finished wait open, and each listing has its own", async () => {
  await shadeSoldInTheWait([listing("p3", "set", 50), listing("p4", "laser", 20)]);
  orders.recordSale(mkt.orders.find((o) => o.id === "p3")!, 1, true);
  waitUp();
  flush();
  assert.deepEqual(asks(), ["p1"]);
  orders.recordSale(mkt.orders.find((o) => o.id === "p4")!, 1);
  flush();
  assert.deepEqual(asks(), ["p1"], "a click on another row");
  // A second trade in p3's wait, so that its Sold asks too.
  orders.settings.sales = [{ at: Date.now(), item: SHADE, rank: null, quantity: 1, platinum: 45, trade: "1|200", lowered: { listing: "gone", count: 1, at: Date.now() } }, ...orders.settings.sales];
  orders.soldWaits.commit("p3");
  flush();
  assert.deepEqual(asks(), ["p1", "p3"], "a second wait that ends in a question");
  assert.equal(told().length, 3, "both, and the Sold still waiting");
  orders.soldWaits.undo("p4");
  answer(/^No, that was the same sale$/);
  assert.deepEqual([asks(), told().length], [["p3"], 1], "the answer on one leaves the other");
  assert.deepEqual(site.sent, []);
});

test("Esc with the focus elsewhere closes the question opened last, whichever row it is under", async () => {
  site.listings.pc = [listing("p1", "a", 14, 2), listing("p3", "a", 20, 2)];
  await mkt.refresh();
  flush();
  orders.settings.sales = [{ ...unmarked(), unmarked: { listing: null, count: 1, at: Date.now() - 60_000 } }];
  const ask = (id: string) => {
    orders.recordSale(mkt.orders.find((o) => o.id === id)!, 1);
    flush();
  };
  ask("p3");
  ask("p1");
  assert.deepEqual(asks(), ["p1", "p3"]);
  esc();
  assert.deepEqual(asks(), ["p3"], "p1's was the last");
  ask("p1");
  ask("p3");
  esc();
  assert.deepEqual(asks(), ["p1"], "p3's, asked again, was the last");
  esc();
  assert.deepEqual(asks(), []);
});

/** A Sold on p1 whose question is there when its wait ends, as the trade's marking got a 502: one that Esc closes. */
async function askedAfter502() {
  await listSet(2);
  site.fail = [SERVER_ERROR];
  orders.recordSale(mkt.orders[0], 1);
  await readTrade([SET]);
  site.sent.splice(0);
  waitUp();
  flush();
  assert.deepEqual([asks(), told().length], [["p1"], 1]);
}

test("Esc on another page, or for a dialog, leaves a finished wait's question and its record; on Orders it puts both away", async () => {
  await askedAfter502();
  onScreen = "home";
  esc();
  assert.deepEqual([asks(), told().length], [["p1"], 1], "another page is on screen");
  onScreen = "market";
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("aria-modal", "true");
  esc();
  assert.deepEqual([asks(), told().length], [["p1"], 1], "a dialog is open");
  dialog.remove();
  esc();
  assert.deepEqual([asks(), told(), site.sent], [[], [], []]);
});

test("Esc with the focus elsewhere, \"Sold again?\" opened last on another row: an older question and its record stay", async () => {
  await askedAfter502();
  // A trade lowered the Prisma Burst Laser's listing a minute ago.
  site.listings.pc!.push(listing("p3", "laser", 20, 2));
  await mkt.refresh();
  flush();
  orders.settings.sales = [{ at: Date.now() - 60_000, item: LASER, rank: null, quantity: 1, platinum: 20, trade: "t3", lowered: { listing: "p3", count: 1, at: Date.now() - 60_000 } }, ...orders.settings.sales];
  orders.recordSale(mkt.orders.find((o) => o.id === "p3")!, 1);
  assert.match(question(), /Sold 1 more since\?/);
  esc();
  assert.deepEqual([asks(), told().length, site.sent], [["p1", "p3"], 1, []], "the last one is answered by its buttons only");
  // That one answered, p1's is the last one again.
  const last = document.body.findAll((e) => e.getAttribute("data-ask") === "p3")[0];
  last.findAll((e) => e.textContent.trim() === "No, that was the same sale")[0].click();
  flush();
  assert.deepEqual([asks(), told().length], [["p1"], 1]);
  esc();
  assert.deepEqual([asks(), told(), site.sent], [[], [], []]);
});

test("Sold pressed again on a row with a finished wait's question: asked again, it is still told until the answer", async () => {
  await shadeSoldInTheWait();
  waitUp();
  flush();
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  assert.deepEqual([asks(), told().length], [["p1"], 1], "MyOrbiter closed now would tell it");
  answer(/^No, that was the same sale$/);
  assert.deepEqual([asks(), told(), site.sent], [[], [], []]);
});

test("Try again that asks over a finished wait's question: told until the answer, and not after it", async () => {
  await listSet(1, true);
  site.fail = [REFUSED];
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  waitUp();
  await eventually(() => state("p1") === "failed", "the first Sold refused");
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  await readTrade([SHADE]);
  waitUp();
  await later(20);
  site.sent.splice(0);
  assert.deepEqual([asks(), told().length], [["p1"], 1]);
  orders.rowWork.retryOf.p1();
  await eventually(() => state("p1") !== "failed" && orders.rowWork.free("p1"), "the row free again");
  await later(50);
  assert.match(question(), ANOTHER);
  assert.equal(told().length, 1, "MyOrbiter closed now would tell it");
  answer(/^No, that was the same sale$/);
  assert.deepEqual([asks(), told(), site.sent], [[], [], []]);
});

test("the question of a finished wait goes with its listing: once a read has it gone, nothing is left to tell", async () => {
  await shadeSoldInTheWait();
  waitUp();
  await mkt.refresh();
  flush();
  assert.deepEqual([asks(), told().length], [["p1"], 1], "still listed: still asked");
  site.listings.pc = [];
  await later(2);
  await mkt.refresh();
  flush();
  assert.deepEqual([asks(), told()], [[], []]);
});

test("Try again that asks about a trade's sale puts the focus on the answer, as a first click does", async () => {
  await failedThenShadeSold(REFUSED, true, false);
  orders.recordSale(mkt.orders.find((o) => o.id === "p1")!, 1);
  flush();
  assert.equal(orders.focused, "Yes, that sale: mark 1", "a first click");
  await p1Closed();
  await later(1);
  orders.rowWork.retryOf.p1();
  await rowAsked(THAT);
  assert.equal(orders.focused, "Yes, that sale: mark 1", "Try again");
});
/** The question under p1 closed with Esc on its first answer, and the focus noted gone. */
async function p1Closed() {
  const row = document.body.findAll((e) => e.getAttribute("data-ask") === "p1")[0];
  const [button] = row.findAll((e) => e.tagName.toLowerCase() === "button");
  button.dispatchEvent({ type: "keydown", key: "Escape", stopPropagation() {} } as never);
  flush();
  assert.equal(question(), "");
  orders.focused = undefined;
}
