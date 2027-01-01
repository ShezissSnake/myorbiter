// Last copies hidden on a whisper come back on their own account and platform (core/lastCopy.ts,
// lastCopyHiding.ts): another account's or platform's listings, read before the wait ends, say
// nothing of them. The store's own sign-out, sign-in and platform switch run against a stand-in
// site that keeps each account's listings on each platform; nothing reaches the network.
import "./support/runes";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { market, defaultMarketSettings, loadSettings, type MarketSettings, type Platform } from "../src/lib/backend";
import type { MyOrder } from "../src/lib/core/market";
import type { Model } from "../src/lib/core/model";
import { dueToShow, hideNow, hidesOf } from "../src/lib/core/lastCopy";
import { LastCopyHiding } from "../src/lib/lastCopyHiding";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");

const T0 = 1_800_000_000_000;
const MIN = 60_000;
let clock = T0;
const realNow = Date.now;
Date.now = () => clock;
const real = { ...market };

const items = [{ id: "it", slug: "serration", gameRef: "/M/Serration", name: "Serration", maxRank: 10, subtypes: null, tags: ["mod"] }];
/** An inventory read at `at` holding five unranked Serration, three of them spare. */
function readAt(at: number): Model {
  return buildModel({
    observed_at: Math.floor(at / 1000),
    inventory: [
      { item_id: "/M/Serration", name: "Serration", category: "mod", quantity: 5, mastered: false, image_name: null, rank: null, max_rank: null },
      { item_id: "/W/Braton", name: "Braton", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
    ],
    catalog: [
      { uniqueName: "/M/Serration", name: "Serration", category: "Mods", maxRank: 10 },
      { uniqueName: "/W/Braton", name: "Braton", category: "Primary", masterable: true },
    ],
    relics: [],
    prices: { prices: { Serration: 12 }, trade_rate: { Serration: [5, 0, ""] } },
  } as never);
}
const listing = (id: string, extra: Partial<MyOrder> = {}): MyOrder => ({ id, itemId: "it", type: "sell", platinum: 20, quantity: 1, rank: 0, subtype: null, visible: true, updatedAt: null, ...extra });
const accountOf = (id: string) => ({ linked: true, backing: "keyring", profile: { id, ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null }) as never;
const signedOut = { linked: false, backing: "keyring", profile: null, error: null } as never;

/** The stand-in site: who is signed in, the platform asked for, and each one's listings ("account|platform"). */
let site: { account: string | null; platform: Platform; listings: Record<string, MyOrder[]> };
/** Each change of a listing sent: the platform, the listing, shown or hidden. */
let sent: string[];
let refuse: (id: string) => boolean;
/** Runs while a change is on its way, before the site answers. */
let meanwhile: (() => Promise<unknown>) | null;
let s: MarketSettings;
let rule: LastCopyHiding;
const flush = () => new Promise((r) => setTimeout(r, 0));
const ids = () => s.lastCopy.hidden.map((h) => h.id);
const switchTo = async (p: Platform) => {
  s.platform = p;
  await mkt.usePlatform(p, s);
  await flush();
};
const signInAs = async (id: string) => {
  site.account = id;
  await mkt.signIn("player@example.com", "made-up");
  assert.equal(mkt.whose, `${id}|pc`);
};

beforeEach(async () => {
  clock = T0;
  site = { account: "a", platform: "pc", listings: {} };
  sent = [];
  refuse = () => false;
  meanwhile = null;
  market.myOrders = (async () => site.listings[`${site.account}|${site.platform}`] ?? []) as never;
  market.update = (async (id: string, c: { visible?: boolean }, on: Platform) => {
    const whose = `${site.account}|${on}`;
    const during = meanwhile;
    meanwhile = null;
    await during?.();
    if (refuse(id)) throw new Error("refused");
    sent.push(`${on} ${id} ${c.visible ? "shown" : "hidden"}`);
    site.listings[whose] = site.listings[whose].map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
  market.setPlatform = (async (p: Platform) => void (site.platform = p)) as never;
  market.signIn = (async () => undefined) as never;
  market.signOut = (async () => void (site.account = null)) as never;
  market.account = (async () => (site.account ? accountOf(site.account) : signedOut)) as never;
  s = { ...defaultMarketSettings(), lastCopy: { optIn: true, minutes: 10, hidden: [] } };
  mkt.account = accountOf("a");
  mkt.items = items as never;
  mkt.rules = s;
  mkt.model = readAt(T0 - MIN);
  mkt.log = [];
  mkt.orders = [];
  await mkt.usePlatform("pc", s);
  await flush();
  rule = new LastCopyHiding(mkt, () => s.lastCopy);
});
after(() => {
  Object.assign(market, real);
  Date.now = realNow;
  mkt.account = null;
  mkt.rules = null;
  mkt.model = null;
  mkt.orders = [];
});

/** The wait over, and an inventory read since. */
const waitOver = () => {
  clock = T0 + 11 * MIN;
  mkt.model = readAt(T0 + 5 * MIN);
};

test("hidden on PC, then Xbox's listings are read before the wait ends: back on PC they're shown again", async () => {
  site.listings = { "a|pc": [listing("pc1"), listing("pc2", { quantity: 2 })], "a|xbox": [listing("x1", { visible: false })] };
  await mkt.refresh();
  await rule.hide(["Buyer"]);
  assert.deepEqual(sent, ["pc pc1 hidden"]);
  await switchTo("xbox");
  assert.deepEqual(mkt.orders.map((o) => o.id), ["x1"]);
  clock = T0 + 2 * MIN;
  await rule.showDue();
  assert.deepEqual(ids(), ["pc1"], "Xbox's listings say nothing of it: still remembered");
  waitOver();
  await rule.showDue();
  assert.deepEqual(ids(), ["pc1"], "nor once the wait is over");
  assert.deepEqual(sent, ["pc pc1 hidden"], "nothing of Xbox's is shown for it");
  assert.deepEqual(mkt.log.filter((l) => l.text.startsWith("Still hidden")), []);
  await switchTo("pc");
  await rule.showDue();
  assert.deepEqual(sent, ["pc pc1 hidden", "pc pc1 shown"]);
  assert.deepEqual(ids(), []);
});

test("hidden on one account, then another's listings are read before the wait ends: signed in again, they're shown again", async () => {
  site.listings = { "a|pc": [listing("a1")], "b|pc": [listing("b1", { visible: false })] };
  await mkt.refresh();
  await rule.hide(["Buyer"]);
  await mkt.signOut();
  await signInAs("b");
  waitOver();
  await rule.showDue();
  assert.deepEqual(ids(), ["a1"]);
  assert.deepEqual(sent, ["pc a1 hidden"], "nothing of the other account's is shown for it");
  await mkt.signOut();
  await signInAs("a");
  await rule.showDue();
  assert.deepEqual(sent, ["pc a1 hidden", "pc a1 shown"]);
  assert.deepEqual(ids(), []);
});

test("a whisper on each platform: each one's last copy comes back on its own", async () => {
  site.listings = { "a|pc": [listing("pc1")], "a|xbox": [listing("x1")] };
  await mkt.refresh();
  await rule.hide(["Buyer"]);
  await switchTo("xbox");
  await rule.hide(["Other"]);
  assert.deepEqual(s.lastCopy.hidden, [{ id: "pc1", at: T0, whose: "a|pc" }, { id: "x1", at: T0, whose: "a|xbox" }]);
  waitOver();
  await rule.showDue();
  assert.deepEqual(ids(), ["pc1"]);
  await switchTo("pc");
  await rule.showDue();
  assert.deepEqual(ids(), []);
  assert.deepEqual(sent, ["pc pc1 hidden", "xbox x1 hidden", "xbox x1 shown", "pc pc1 shown"]);
});

test("one that sold meanwhile, or was shown by the player, still leaves the list on its own platform's read", async () => {
  site.listings = { "a|pc": [listing("sold"), listing("byHand"), listing("left")], "a|xbox": [listing("x1", { quantity: 2 })] };
  await mkt.refresh();
  await rule.hide(["Buyer"]);
  await switchTo("xbox");
  await rule.showDue();
  assert.deepEqual(ids(), ["sold", "byHand", "left"]);
  site.listings["a|pc"] = [listing("byHand"), listing("left", { visible: false })];
  sent = [];
  await switchTo("pc");
  clock = T0 + 2 * MIN;
  await rule.showDue();
  assert.deepEqual(ids(), ["left"]);
  assert.deepEqual(sent, []);
});

test("the platform changes while one is being hidden: it is remembered as the platform's it was hidden on", async () => {
  site.listings = { "a|pc": [listing("pc1")], "a|xbox": [listing("x1", { quantity: 2 })] };
  await mkt.refresh();
  meanwhile = () => switchTo("xbox");
  await rule.hide(["Buyer"]);
  await flush();
  assert.deepEqual(s.lastCopy.hidden, [{ id: "pc1", at: T0, whose: "a|pc" }]);
  waitOver();
  await rule.showDue();
  await switchTo("pc");
  await rule.showDue();
  assert.deepEqual(sent, ["pc pc1 hidden", "pc pc1 shown"]);
});

test("one that couldn't be shown again keeps its platform for the next try", async () => {
  site.listings = { "a|pc": [listing("pc1")], "a|xbox": [listing("x1", { quantity: 2 })] };
  await mkt.refresh();
  await rule.hide(["Buyer"]);
  waitOver();
  refuse = () => true;
  await rule.showDue();
  refuse = () => false;
  assert.deepEqual(s.lastCopy.hidden, [{ id: "pc1", at: clock, whose: "a|pc" }], "its wait starts again");
  await switchTo("xbox");
  await rule.showDue();
  await switchTo("pc");
  clock += 11 * MIN;
  mkt.model = readAt(clock - MIN);
  await rule.showDue();
  assert.deepEqual(sent, ["pc pc1 hidden", "pc pc1 shown"]);
  assert.deepEqual(ids(), []);
});

test("one saved by an older build, with no account or platform, is handled by the listings held, as before", () => {
  const old = [{ id: "here", at: 0 }, { id: "gone", at: 0 }];
  const { show, keep } = dueToShow(old, [listing("here", { visible: false })], 11 * MIN, 10, 5 * MIN, "a|pc");
  assert.deepEqual(show.map((o) => o.id), ["here"]);
  assert.deepEqual(keep, []);
  assert.deepEqual(hidesOf([...old, { id: "x", at: 0, whose: "a|xbox" }], "a|pc"), old, "and counts as one of them");
});

test("Orders counts only the last copies of the account and platform signed in", () => {
  const orders = readFileSync("src/lib/tabs/Orders.svelte", "utf8");
  assert.match(orders, /const whisperHid = \$derived\(hidesOf\(settings\.lastCopy\.hidden, mkt\.whose\)\.length\)/);
  assert.match(orders, /\{#if whisperHid\}/);
  assert.doesNotMatch(orders, /lastCopy\.hidden\.length/);
});

test("with the account not known, one that has an account is kept, never shown or dropped", () => {
  const hidden = hideNow([], [listing("a1")], 0, "a|pc");
  const r = dueToShow(hidden, [listing("a1", { visible: false })], 11 * MIN, 10, 5 * MIN, null);
  assert.deepEqual([r.show, r.keep, r.waiting], [[], hidden, []]);
  assert.deepEqual(hideNow([], [listing("a1")], 0, null), [{ id: "a1", at: 0 }], "hidden while it isn't known: none is saved");
});

test("the account and platform are saved with each, and a damaged one loads as none", async () => {
  const saved = [{ id: "a", at: 1, whose: "a|pc" }, { id: "b", at: 2 }, { id: "c", at: 3, whose: 7 }, { id: "d", at: 4, whose: "" }, { id: "e" }, null];
  const text = JSON.stringify({ market: { lastCopy: { optIn: true, minutes: 10, hidden: saved } } });
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => text, setItem: () => {} };
  assert.deepEqual((await loadSettings()).market.lastCopy.hidden, [{ id: "a", at: 1, whose: "a|pc" }, { id: "b", at: 2 }, { id: "c", at: 3 }, { id: "d", at: 4 }]);
});
