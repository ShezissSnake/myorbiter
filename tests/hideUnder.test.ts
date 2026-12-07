// Orders' Hide under a price (core/hideUnder.ts, marketStore.svelte.ts › hideUnderPrice and
// showHiddenUnder): what one press hides, what the memory keeps and drops, what the press that
// shows them again shows and holds back, and how the figure loads. Everything goes through the
// stand-in market; nothing reaches warframe.market.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultMarketSettings, defaultSettings, loadSettings, type MarketSettings } from "../src/lib/backend";
import type { MyOrder } from "../src/lib/core/market";
import type { Model } from "../src/lib/core/model";
import { hideLabel, hidePriceTyped, hideUnderOf, hiddenUnderNow, showBackLabel, underPrice, type HiddenUnder } from "../src/lib/core/hideUnder";
import { dueToShow } from "../src/lib/core/lastCopy";

const { mkt } = await import("../src/lib/marketStore.svelte");

const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};

const order = (id: string, platinum: number, extra: Partial<MyOrder> = {}): MyOrder => ({ id, itemId: "it", type: "sell", platinum, quantity: 1, rank: 0, subtype: null, visible: true, updatedAt: null, ...extra });
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const WHOSE = "me|pc";
const real = { ...market };
const items = [{ id: "it", slug: "serration", gameRef: "/M/Serration", name: "Serration", maxRank: 10, subtypes: null, tags: ["mod"] }];

/** A recent read holding five unranked Serration, three of them spare, and a mastered weapon (so the read has mastery in it). */
async function spareModel(): Promise<Model> {
  const { buildModel } = await import("../src/lib/core/model");
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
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

/** The stand-in market: each change is recorded and kept in the listings, as warframe.market would. */
function liveMarket(fail: (id: string) => boolean = () => false) {
  const sent: [string, unknown][] = [];
  market.update = (async (id: string, c: { visible?: boolean; platinum?: number; quantity?: number }) => {
    sent.push([id, c]);
    if (fail(id)) throw new Error("503 Service Unavailable");
    mkt.orders = mkt.orders.map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
  market.myOrders = async () => mkt.orders;
  return sent;
}

let s: MarketSettings;
beforeEach(async () => {
  Object.assign(market, real);
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.items = items as never;
  mkt.model = await spareModel();
  s = { ...defaultMarketSettings(), approved: {}, minPrice: 1, minByCategory: {} };
  mkt.rules = s;
  mkt.orders = [];
  mkt.log = [];
  mkt.op = null;
  mkt.pass = null;
  stored.clear();
});

test("one press would hide only the shown sell listings under the figure, and the button says how many", () => {
  const orders = [order("under", 14), order("at", 15), order("over", 40), order("hidden", 5, { visible: false }), order("buy", 3, { type: "buy" })];
  assert.deepEqual(underPrice(orders, 15).map((o) => o.id), ["under"]);
  assert.deepEqual(underPrice(orders, null), [], "no figure, nothing");
  assert.equal(hideLabel(14, 15), "Hide 14 listings under 15p");
  assert.equal(hideLabel(1, 15), "Hide 1 listing under 15p");
  assert.equal(hideLabel(0, 15), "None shown under 15p");
  assert.equal(hideLabel(0, null), "Hide listings under a price");
  assert.equal(showBackLabel([{ id: "a", whose: WHOSE, platinum: 5, quantity: 1, under: 15, at: 0 }, { id: "b", whose: WHOSE, platinum: 9, quantity: 1, under: 15, at: 0 }]), "Show the 2 listings hidden under 15p");
  assert.equal(showBackLabel([{ id: "a", whose: WHOSE, platinum: 5, quantity: 1, under: 10, at: 0 }, { id: "b", whose: WHOSE, platinum: 9, quantity: 1, under: 15, at: 0 }]), "Show the 2 listings hidden under a price");
});

test("the figure is whole platinum; anything else is no figure", () => {
  assert.equal(hidePriceTyped("15"), 15);
  assert.equal(hidePriceTyped(" 7 "), 7);
  for (const t of ["", "0", "-3", "2.5", "1e3", "abc", "1000000"]) assert.equal(hidePriceTyped(t), null, t);
});

test("a press hides the listings under the figure one after another, says how far it got, and remembers each", async () => {
  mkt.orders = [order("a", 5), order("b", 15), order("c", 40), order("d", 5, { visible: false }), order("e", 9, { quantity: 3 })];
  const sent = liveMarket();
  const steps: string[] = [];
  const r = await mkt.hideUnderPrice(15, (d, t) => steps.push(`${d}/${t}`));
  assert.deepEqual(r?.hidden.map((o) => o.id), ["a", "e"]);
  assert.deepEqual(r?.failed, []);
  assert.deepEqual(sent, [["a", { visible: false }], ["e", { visible: false }]], "only a change of the shown state, of those two");
  assert.deepEqual(steps, ["0/2", "1/2", "2/2"]);
  assert.deepEqual(mkt.orders.filter((o) => !o.visible).map((o) => o.id).sort(), ["a", "d", "e"]);
  assert.deepEqual(s.hideUnder.hidden.map((h) => [h.id, h.whose, h.platinum, h.quantity, h.under]), [["a", WHOSE, 5, 1, 15], ["e", WHOSE, 9, 3, 15]]);
  assert.equal(mkt.op, null);
  assert.match(mkt.log.find((l) => l.tone === "info")?.text ?? "", /^Hid 2 listings under 15p: Serration, Serration/);
});

test("the press waits for each answer before the next request, and a second press meanwhile does nothing", async () => {
  mkt.orders = [order("a", 5), order("b", 6)];
  let open = 0;
  let most = 0;
  const waiting: (() => void)[] = [];
  const sent: string[] = [];
  market.update = (async (id: string, c: { visible?: boolean }) => {
    sent.push(id);
    open++;
    most = Math.max(most, open);
    await new Promise<void>((r) => waiting.push(r));
    open--;
    mkt.orders = mkt.orders.map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
  market.myOrders = async () => mkt.orders;
  const first = mkt.hideUnderPrice(10);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await mkt.hideUnderPrice(10), null, "a second press while one runs");
  assert.equal(await mkt.showHiddenUnder(), null, "nor the press that shows them again");
  assert.deepEqual(sent, ["a"]);
  while (sent.length < 2 || waiting.length) {
    waiting.shift()?.();
    await new Promise((r) => setTimeout(r, 0));
  }
  await first;
  assert.equal(most, 1, "never two requests at once");
  assert.deepEqual(sent, ["a", "b"]);
});

test("a listing that fails to hide is named with why, the rest go on, and it isn't remembered", async () => {
  mkt.orders = [order("a", 5), order("b", 6), order("c", 7)];
  const sent = liveMarket((id) => id === "b");
  const r = await mkt.hideUnderPrice(10);
  assert.deepEqual(sent.map(([id]) => id), ["a", "b", "c"]);
  assert.deepEqual(r?.hidden.map((o) => o.id), ["a", "c"]);
  assert.deepEqual(r?.failed.map((f) => [f.o.id, f.why]), [["b", "warframe.market didn't take it (503 Service Unavailable)"]]);
  assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["a", "c"]);
  assert.match(mkt.log.find((l) => l.tone === "warn" && l.text.startsWith("Couldn't hide"))?.text ?? "", /Serration \(warframe\.market didn't take it/);
});

test("showing them again shows only the ones the press hid that are still hidden and unchanged", async () => {
  const at = Date.now();
  const entry = (id: string, platinum: number, quantity = 1, whose = WHOSE): HiddenUnder => ({ id, whose, platinum, quantity, under: 15, at });
  s.hideUnder.hidden = [entry("a", 5), entry("repriced", 6), entry("sold1", 7, 2), entry("shown", 8), entry("gone", 9), entry("other", 4, 1, "someone|pc")];
  // The others are of another item, so the copies they list don't count against "a"'s.
  const other = { itemId: "other" };
  mkt.orders = [
    order("a", 5, { visible: false }),
    order("repriced", 12, { ...other, visible: false }),
    order("sold1", 7, { ...other, visible: false, quantity: 1 }),
    order("shown", 8, other),
    order("byhand", 3, { ...other, visible: false }),
  ];
  const sent = liveMarket();
  const r = await mkt.showHiddenUnder();
  assert.deepEqual(r?.stayed.map((f) => f.why), []);
  assert.deepEqual(r?.shown.map((o) => o.id), ["a"]);
  assert.deepEqual(sent, [["a", { visible: true }]], "the one hidden by hand, and the changed, shown and gone ones, are left as they are");
  assert.ok(!mkt.orders.find((o) => o.id === "byhand")!.visible);
  // Shown, changed, sold or gone: out of the memory. Another account's entry: kept, untouched.
  assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["other"]);
});

test("one the check holds back stays hidden, is named with why, and stays in the memory", async () => {
  s.minByCategory = { mods: 5 };
  s.hideUnder.hidden = [{ id: "cheap", whose: WHOSE, platinum: 2, quantity: 1, under: 15, at: Date.now() }, { id: "fine", whose: WHOSE, platinum: 8, quantity: 1, under: 15, at: Date.now() }];
  mkt.orders = [order("cheap", 2, { visible: false }), order("fine", 8, { visible: false })];
  const sent = liveMarket();
  const r = await mkt.showHiddenUnder();
  assert.deepEqual(r?.stayed.map((f) => [f.o.id, f.why]).filter(([id]) => id !== "cheap"), []);
  assert.deepEqual(sent, [["fine", { visible: true }]], "no {visible: true} for the one held back");
  assert.deepEqual(r?.stayed.map((f) => f.o.id), ["cheap"]);
  assert.match(r?.stayed[0].why ?? "", /2p is under your 5p minimum/);
  assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["cheap"]);
  assert.match(mkt.log.find((l) => l.text.startsWith("Still hidden"))?.text ?? "", /Serration \(Didn't list Serration R0: 2p is under your 5p minimum/);
});

test("one warframe.market refuses to show is named with why, the rest go on, and it stays remembered", async () => {
  const at = Date.now();
  s.hideUnder.hidden = [{ id: "a", whose: WHOSE, platinum: 5, quantity: 1, under: 15, at }, { id: "b", whose: WHOSE, platinum: 6, quantity: 1, under: 15, at }];
  mkt.orders = [order("a", 5, { visible: false }), order("b", 6, { visible: false })];
  const sent = liveMarket((id) => id === "a");
  const steps: string[] = [];
  const r = await mkt.showHiddenUnder((d, t) => steps.push(`${d}/${t}`));
  assert.deepEqual(sent.map(([id]) => id), ["a", "b"]);
  assert.deepEqual(steps, ["0/2", "1/2", "2/2"]);
  assert.deepEqual(r?.shown.map((o) => o.id), ["b"]);
  assert.deepEqual(r?.stayed.map((f) => [f.o.id, f.why]), [["a", "warframe.market didn't take it (503 Service Unavailable)"]]);
  assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["a"]);
  assert.equal(mkt.op, null);
});

test("a listing shown by hand and hidden again by hand isn't the press's any more", async () => {
  s.hideUnder.hidden = [{ id: "a", whose: WHOSE, platinum: 5, quantity: 1, under: 15, at: Date.now() }];
  mkt.orders = [order("a", 5, { visible: false })];
  liveMarket();
  assert.ok(await mkt.update(mkt.orders[0], { visible: true }));
  assert.ok(await mkt.update(mkt.orders[0], { visible: false }));
  assert.deepEqual(s.hideUnder.hidden, []);
  const sent = liveMarket();
  assert.deepEqual((await mkt.showHiddenUnder())?.shown, []);
  assert.deepEqual(sent, []);
});

test("a read of this account's listings drops the shown, changed and gone ones; a read with the account unknown drops nothing", async () => {
  const at = Date.now();
  const mine = (id: string, platinum: number): HiddenUnder => ({ id, whose: WHOSE, platinum, quantity: 1, under: 15, at });
  s.hideUnder.hidden = [mine("kept", 5), mine("shown", 6), mine("repriced", 7), mine("gone", 8), { ...mine("theirs", 9), whose: "someone|pc" }];
  const read = [order("kept", 5, { visible: false }), order("shown", 6), order("repriced", 10, { visible: false })];
  mkt.account = { linked: true, backing: "keyring", profile: null, error: null };
  market.myOrders = async () => read;
  await mkt.refresh();
  assert.equal(s.hideUnder.hidden.length, 5, "whose listings these are isn't known: nothing settled");
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  await mkt.refresh();
  assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["kept", "theirs"]);
  assert.deepEqual(hiddenUnderNow(s.hideUnder.hidden, read, WHOSE).back.map((o) => o.id), ["kept"]);
});

test("a listing the press hid is off the last-copy rule's list, so the end of a whisper's wait doesn't show it", async () => {
  // Still on the rule's list though shown again on the website: the rule drops it only on its own timer.
  s.lastCopy = { optIn: true, minutes: 10, hidden: [{ id: "x", at: 0 }] };
  mkt.orders = [order("x", 5)];
  liveMarket();
  await mkt.hideUnderPrice(15);
  assert.deepEqual(s.lastCopy.hidden, []);
  assert.deepEqual(dueToShow(s.lastCopy.hidden, mkt.orders, 60 * 60_000, 10, Date.now()).show, []);
  assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["x"]);
});

test("a saved file from before loads with no figure and nothing remembered; a bad figure or entry is dropped", async () => {
  const before = { ...defaultSettings(), market: { ...defaultMarketSettings() } } as Record<string, unknown> & { market: Record<string, unknown> };
  delete before.market.hideUnder;
  stored.set("orbiter-settings", JSON.stringify(before));
  assert.deepEqual((await loadSettings()).market.hideUnder, { price: null, hidden: [] });
  const ok = { id: "a", whose: WHOSE, platinum: 5, quantity: 1, under: 15, at: 1 };
  for (const price of [2.5, "15", 0, -1, null]) assert.equal(hideUnderOf({ price, hidden: [] }).price, null, String(price));
  assert.deepEqual(hideUnderOf({ price: 15, hidden: [ok, { ...ok, id: "" }, { ...ok, id: "b", whose: 3 }, { ...ok, id: "c", under: 0 }, "x", ok] }), { price: 15, hidden: [ok] });
});
