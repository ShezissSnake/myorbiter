// A change of platform (Settings → Platform) while something is under way (marketStore.svelte.ts ›
// platformTurn): a repricing pass, a Sell spares plan or a run of listing changes stops there, an
// order book read on the old platform is never kept as the new one's, and a listing's approval
// stays with the platform it was sent on. The stand-in warframe.market below keeps each platform's
// listings and books apart, and notes the platform each change went out on. Nothing reaches the network.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultAdvice, defaultMarketSettings, type MarketSettings, type Platform } from "../src/lib/backend";
import type { MarketItem, MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import type { ApprovedFor } from "../src/lib/core/approved";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");

const real = { ...market };
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const bare: Model = buildModel({ observed_at: Math.floor(Date.now() / 1000) - 60, inventory: [], catalog: [], relics: [], prices: null } as never);
const item = (id: string): MarketItem => ({ id, slug: `slug_${id}`, gameRef: `/Example/${id}`, name: `Example Item ${id}`, maxRank: null, subtypes: null, tags: [] });
const listing = (id: string, itemId: string, platinum: number, extra: Partial<MyOrder> = {}): MyOrder => ({ id, itemId, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null, ...extra });
const sellers = (prices: number[]) =>
  prices.map((platinum, i) => ({ id: `b${i}`, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } }));

/** The stand-in: what each platform holds, and every change with the platform it went out on. */
const site = {
  on: "pc" as Platform,
  listings: {} as Partial<Record<Platform, MyOrder[]>>,
  /** The price every book shows, by platform. */
  asks: { pc: 10, xbox: 30 } as Partial<Record<Platform, number>>,
  sent: [] as string[],
  /** Called as a request leaves; what it returns is waited for before the answer. */
  hold: null as ((what: string) => Promise<void> | void) | null,
};
const held = () => {
  let go = () => {};
  const p = new Promise<void>((r) => (go = r));
  return { p, go };
};
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};
const settings = (extra: Partial<MarketSettings> = {}): MarketSettings => ({ ...defaultMarketSettings(), auto: true, minShare: 0, minPrice: 1, ...extra });
const to = (p: Platform, s: MarketSettings) => mkt.usePlatform(p, s);
const owned = (s: MarketSettings) => ((s as unknown as { approvedFor?: ApprovedFor }).approvedFor ?? {}) as ApprovedFor;

beforeEach(async () => {
  Object.assign(market, real);
  site.hold = null;
  market.setPlatform = (async (p: Platform) => void (site.on = p)) as never;
  market.feed = (async () => ({ running: false, connected: false, received: 0, error: null })) as never;
  market.items = async () => ["a", "b", "c"].map(item);
  market.myOrders = async () => {
    const on = site.on;
    await site.hold?.("orders");
    return (site.listings[on] ?? []).map((o) => ({ ...o }));
  };
  market.book = (async (slug: string) => {
    const on = site.on;
    await site.hold?.(`book ${slug}`);
    const p = site.asks[on]!;
    return sellers([p, p, p + 1]);
  }) as never;
  // Each change goes out on the platform the page names with it, whatever is in use by then.
  market.update = (async (id: string, c: object, on: Platform) => {
    site.sent.push(`${on} ${id} ${JSON.stringify(c)}`);
    await site.hold?.(`update ${id}`);
    site.listings[on] = (site.listings[on] ?? []).map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
  market.remove = (async (id: string, on: Platform) => {
    site.sent.push(`${on} remove ${id}`);
    await site.hold?.(`remove ${id}`);
    site.listings[on] = (site.listings[on] ?? []).filter((o) => o.id !== id);
  }) as never;
  market.close = (async (id: string, _n: number, on: Platform) => {
    site.sent.push(`${on} close ${id}`);
    await site.hold?.(`close ${id}`);
  }) as never;
  market.create = (async (o: { itemId: string; platinum: number; quantity: number; rank: number | null }, on: Platform) => {
    site.sent.push(`${on} create ${o.itemId} ${o.platinum}`);
    const up = listing(`new-${on}-${o.itemId}`, o.itemId, o.platinum, { quantity: o.quantity, rank: o.rank ?? null });
    site.listings[on] = [...(site.listings[on] ?? []), up];
    await site.hold?.("create");
    return up;
  }) as never;
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.items = ["a", "b", "c"].map(item);
  mkt.orders = [];
  mkt.buys = [];
  mkt.otherOrders = 0;
  mkt.ordersAt = null;
  mkt.rules = null;
  mkt.model = null;
  mkt.advice = null;
  mkt.closeDraft();
  // The saved settings' platform, taken in once: from here on a change is a switch.
  await to("pc", settings());
  await settle();
  site.listings = {};
  site.sent = [];
  mkt.madeHere.clear();
  mkt.books = {};
  mkt.log = [];
  mkt.lastPass = null;
  mkt.passFailures = 0;
  mkt.error = null;
  mkt.bulk = null;
});

const two = () => {
  site.listings.pc = [listing("p1", "a", 14), listing("p2", "b", 14)];
  site.listings.xbox = [listing("x1", "a", 40)];
};

// ------------------------------------------------------------------ a pass

for (const how of ["on the timer", "by hand"] as const) {
  const timed = how === "on the timer";
  test(`a pass ${how} stops when the platform changes: nothing is sent for the listings read before it`, async () => {
    two();
    const s = settings({ approved: { "a||": 14, "b||": 14 } });
    if (!timed) {
      await mkt.reprice(bare, s, false);
      mkt.books = Object.fromEntries(Object.entries(mkt.books).map(([k, v]) => [k, { ...v, at: v.at - 3 * 60_000 }]));
    }
    // The second listing's book is out when the player switches.
    const book = held();
    site.hold = (w) => (w === "book slug_b" && site.on === "pc" ? book.p : undefined);
    const pass = mkt.reprice(bare, s, true, timed);
    await settle();
    assert.deepEqual(site.sent, ['pc p1 {"platinum":10}'], "the first went, on the platform it is on");
    await to("xbox", s);
    book.go();
    const r = await pass;
    await settle();
    assert.deepEqual(site.sent, ['pc p1 {"platinum":10}'], "nothing after the switch");
    assert.match(r!.error ?? "", /^The platform changed, so this pass stopped after 1 price/);
    assert.ok(mkt.log.some((l) => l.text === r!.error), "and the log says so");
    assert.equal(mkt.lastPass, null, "no check of the new platform: it's due at once");
    assert.equal(mkt.passFailures, 0);
    assert.equal(mkt.pass, null);
  });
}

test("a pass whose price is out as the platform changes: approved for the platform it was sent on, and no other is sent", async () => {
  two();
  const s = settings();
  await mkt.reprice(bare, s, false);
  const out = held();
  site.hold = (w) => (w === "update p1" ? out.p : undefined);
  const pass = mkt.reprice(bare, s, true);
  await settle();
  await to("xbox", s);
  out.go();
  await pass;
  await settle();
  assert.deepEqual(site.sent, ['pc p1 {"platinum":10}']);
  assert.deepEqual(owned(s).p1, { key: "a||", platinum: 10, by: "me|pc" });
});

test("a pass with no switch sends and dates itself as before", async () => {
  two();
  const s = settings({ approved: { "a||": 14, "b||": 14 } });
  const r = await mkt.reprice(bare, s, true, true);
  assert.deepEqual(site.sent, ['pc p1 {"platinum":10}', 'pc p2 {"platinum":10}']);
  assert.deepEqual([r!.changed, r!.error], [2, null]);
  assert.ok(mkt.lastPass);
});

// ------------------------------------------------------------------ an order book in flight

test("a book read on the old platform that answers after the switch is not kept: the new platform's is", async () => {
  const book = held();
  let first = true;
  site.hold = (w) => (w === "book slug_a" && first ? ((first = false), book.p) : undefined);
  const asked = mkt.book("slug_a");
  await settle();
  await to("xbox", settings());
  book.go();
  assert.equal((await asked)[0].platinum, 30, "the caller gets the new platform's");
  assert.equal(mkt.books.slug_a.orders[0].platinum, 30);
});

test("a book that answers while the switch is under way is not kept either", async () => {
  const moving = held();
  market.setPlatform = (async (p: Platform) => {
    await moving.p;
    site.on = p;
  }) as never;
  const change = to("xbox", settings());
  await settle();
  const asked = mkt.book("slug_a");
  await settle();
  moving.go();
  await change;
  assert.equal((await asked)[0].platinum, 30);
  assert.equal(mkt.books.slug_a.orders[0].platinum, 30);
});

test("the listing form's proposed price is worked out again from the new platform's book; a typed one stays", async () => {
  mkt.rules = settings();
  await mkt.startListing(bare, "Example Item a");
  assert.equal(mkt.draft!.platinum, 10);
  await to("xbox", settings());
  await settle();
  assert.deepEqual([mkt.draft!.platinum, mkt.draft!.market, mkt.draft!.priced], [30, 30, true]);
  mkt.draft!.platinum = 55;
  await to("pc", settings());
  await settle();
  assert.deepEqual([mkt.draft!.platinum, mkt.draft!.market], [55, 10]);
});

test("the buy form closes with a reason: its price came from the old platform's sellers", async () => {
  await mkt.startBuy("Example Item a");
  assert.ok(mkt.buyDraft);
  await to("xbox", settings());
  assert.equal(mkt.buyDraft, null);
  assert.match(mkt.buyError ?? "", /platform changed/);
  mkt.closeBuy();
});

test("a price history read across a switch gives no relic prices", async () => {
  mkt.items = [{ ...item("r"), name: "Example Relic", subtypes: ["intact"] }];
  const read = held();
  market.history = (async () => (await read.p, [])) as never;
  const relics = mkt.readRelicPrices(["Example"], {});
  await settle();
  await to("xbox", settings());
  read.go();
  assert.equal(await relics, null);
});

// ------------------------------------------------------------------ a listing create

const lists = (id: string) => mkt.orders.map((o) => o.id).includes(id);
/** The form open on item a at `platinum`, sent; the listing isn't in the item list, so no spare count is asked. */
async function form(s: MarketSettings, platinum: number) {
  mkt.rules = s;
  mkt.items = [item("a"), item("b"), item("c")];
  await mkt.refresh();
  await mkt.startListing(bare, "Example Item a");
  mkt.draft!.platinum = platinum;
  // What this test asks about is after the last check: the item is out of the list by then.
  mkt.items = [];
  return mkt.submitDraft();
}

test("a create with no answer, the platform changed meanwhile: it may have been listed there, and isn't looked for here", async () => {
  // The same item is up on the new platform: it must not be taken for the new listing.
  site.listings.xbox = [listing("x1", "a", 40)];
  const s = settings();
  const out = held();
  site.hold = async (w) => {
    if (w !== "create") return;
    await out.p;
    throw new Error("warframe.market is unreachable: timed out");
  };
  const sent = form(s, 25);
  await settle();
  await to("xbox", s);
  await settle();
  out.go();
  await sent;
  await settle();
  assert.deepEqual(site.sent, ["pc create a 25"], "sent once");
  assert.match(mkt.draftError ?? "", /It may have been listed on PC, and the platform changed since: check Orders there/);
  assert.ok(!mkt.log.some((l) => l.text.startsWith("Listed ")), "never said to be listed");
  assert.deepEqual([s.approved, owned(s).x1?.platinum], [{}, undefined], "and nothing approved for it");
});

for (const when of ["while the create is out", "after the create, before the read that finds it"] as const) {
  test(`the platform changed ${when}: the approval stays with the listing it was for`, async () => {
    site.listings.xbox = [listing("x1", "a", 40)];
    const s = settings();
    const create = held();
    const orders = held();
    let made = false;
    site.hold = (w) => {
      if (w === "create") return ((made = true), when === "while the create is out" ? create.p : undefined);
      if (w === "orders" && made && site.on === "pc") return orders.p;
    };
    const sent = form(s, 25);
    await settle();
    await to("xbox", s);
    create.go();
    orders.go();
    await sent;
    mkt.items = ["a", "b", "c"].map(item);
    site.hold = null;
    await mkt.refresh();
    assert.ok(lists("x1") && !lists("new-pc-a"));
    assert.deepEqual(owned(s)["new-pc-a"], { key: "a||", platinum: 25, by: "me|pc" }, "the listing made on PC");
    assert.deepEqual(owned(s).x1, { key: "a||", platinum: 40, by: "me|xbox" }, "the Xbox one starts from its own price");
    // Back on PC, the listing made there still has it.
    await to("pc", s);
    await settle();
    await mkt.refresh();
    assert.equal(mkt.approvedPrice(mkt.orders.find((o) => o.id === "new-pc-a")!, s), 25);
  });
}

// ------------------------------------------------------------------ the other places that wait, then write

test("a typed price whose answer comes after the switch is approved for the platform it was sent on", async () => {
  two();
  const s = settings();
  mkt.rules = s;
  await mkt.refresh();
  const out = held();
  site.hold = (w) => (w === "update p1" ? out.p : undefined);
  const done = mkt.update(mkt.orders[0], { platinum: 20 });
  await settle();
  await to("xbox", s);
  out.go();
  await done;
  await settle();
  assert.equal(owned(s).p1.by, "me|pc");
  assert.deepEqual(owned(s).x1, { key: "a||", platinum: 40, by: "me|xbox" });
});

test("nothing is sent for the old platform's listings until the new one's are read, and they still count", async () => {
  two();
  const s = settings();
  mkt.rules = s;
  await mkt.refresh();
  const [p1] = mkt.orders;
  const read = held();
  site.hold = (w) => (w === "orders" ? read.p : undefined);
  await to("xbox", s);
  assert.equal(mkt.orders.length, 2, "still counted");
  assert.equal(mkt.ordersAt, null, "and known to be out of date");
  assert.equal(await mkt.update(p1, { platinum: 20 }), false);
  assert.equal(mkt.error, "Nothing sent: the platform is Xbox now, and this listing is on PC");
  assert.equal(await mkt.remove(p1), false);
  assert.deepEqual(await mkt.setShown([p1], false), []);
  assert.deepEqual(site.sent, []);
  read.go();
  await settle();
  assert.deepEqual(mkt.orders.map((o) => o.id), ["x1"], "read at once, not at the timer's next turn");
  assert.equal(await mkt.update(mkt.orders[0], { platinum: 41 }), true);
  assert.deepEqual(site.sent, ['xbox x1 {"platinum":41}']);
});

test("a read of the listings the platform changed under is read again, never kept as the new platform's", async () => {
  two();
  const read = held();
  let first = true;
  site.hold = (w) => (w === "orders" && first ? ((first = false), read.p) : undefined);
  const asked = mkt.refresh(settings());
  await settle();
  await to("xbox", settings());
  read.go();
  assert.equal(await asked, true);
  assert.deepEqual(mkt.orders.map((o) => o.id), ["x1"]);
});

for (const [what, run] of [
  ["Remove all my listings", () => mkt.removeAll()],
  ["hiding several listings", () => mkt.setShown([...mkt.orders], false)],
  ["Hide under a price", () => mkt.hideUnderPrice(100)],
] as const) {
  test(`${what} stops where the platform changed`, async () => {
    two();
    const s = settings();
    mkt.rules = s;
    await mkt.refresh();
    const out = held();
    site.hold = (w) => (/^(update|remove) p1/.test(w) ? out.p : undefined);
    const done = run();
    await settle();
    assert.equal(site.sent.length, 1);
    await to("xbox", s);
    await settle();
    out.go();
    await done;
    await settle();
    assert.equal(site.sent.length, 1, "the second is never sent");
    assert.ok(mkt.log.some((l) => /platform changed/.test(l.text)), "and it's said");
  });
}

test("Hide under a price's memory for the new platform outlives a press made before its listings are read", async () => {
  two();
  site.listings.xbox = [listing("x1", "a", 40, { visible: false })];
  const s = settings();
  s.hideUnder.hidden = [{ id: "x1", whose: "me|xbox", platinum: 40, quantity: 1, under: 50, at: 1 }];
  mkt.rules = s;
  await mkt.refresh();
  const read = held();
  site.hold = (w) => (w === "orders" ? read.p : undefined);
  await to("xbox", s);
  const press = mkt.showHiddenUnder();
  await settle();
  read.go();
  await press;
  await settle();
  assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["x1"], "PC's listings say nothing of it");
  assert.deepEqual(site.sent, []);
});

test("a typed price that got no answer is decided by its own platform's next read, not the new one's", async () => {
  two();
  const s = settings();
  mkt.rules = s;
  await mkt.refresh();
  site.hold = (w) => {
    if (w !== "update p1") return;
    site.listings.pc = [listing("p1", "a", 20)];
    throw new Error("warframe.market is unreachable: timed out");
  };
  await mkt.update(mkt.orders[0], { platinum: 20 });
  await to("xbox", s);
  await settle();
  assert.notEqual(owned(s).p1?.platinum, 20);
  await to("pc", s);
  await settle();
  assert.equal(owned(s).p1.platinum, 20, "found up: approved, as if answered");
});

test("a Sold refused after the switch doesn't put the listing among the new platform's", async () => {
  two();
  mkt.rules = settings();
  await mkt.refresh();
  const out = held();
  site.hold = async (w) => {
    if (!w.startsWith("close")) return;
    await out.p;
    throw new Error("warframe.market rejected the request: 400 no");
  };
  const sold = mkt.sold(mkt.orders[0], 1);
  await settle();
  await to("xbox", settings());
  await settle();
  out.go();
  assert.equal(await sold, null);
  assert.deepEqual(mkt.orders.map((o) => o.id), ["x1"]);
});

test("every change to a listing or a buy order names the platform it is asked on", async () => {
  two();
  const s = settings();
  mkt.rules = s;
  await to("xbox", s);
  await mkt.refresh();
  const x1 = () => mkt.orders.find((o) => o.id === "x1")!;
  assert.equal(await mkt.update(x1(), { platinum: 41 }), true);
  await mkt.setShown([x1()], false);
  mkt.buyDraft = { itemId: "b", name: "Example Item b", rank: null, subtype: null, subtypes: null, platinum: 5, quantity: 1 } as never;
  await mkt.placeBuy();
  await mkt.sold(x1(), 1);
  site.listings.xbox = [listing("x2", "a", 40), listing("x3", "b", 40)];
  await mkt.refresh();
  assert.equal(await mkt.remove(mkt.orders[0]), true);
  await mkt.removeAll();
  assert.deepEqual(site.sent, ['xbox x1 {"platinum":41}', 'xbox x1 {"visible":false}', "xbox create b 5", "xbox close x1", "xbox remove x2", "xbox remove x3"]);
});

// ------------------------------------------------------------------ Try again on a row

// Orders keeps the row of a failed change, with Try again, after its listing left the table.
const { RowWork } = await import("../src/lib/rowWork.svelte");
const rowOf = () => {
  const rows = new RowWork(() => mkt.error ?? "");
  const act = (id: string, f: () => Promise<boolean>) => rows.act(id, { working: "…", done: "Done", fail: "Failed" }, f);
  return { rows, act };
};
for (const [what, change] of [
  ["Remove", (o: MyOrder) => mkt.remove(o)],
  ["Save", (o: MyOrder) => mkt.update(o, { platinum: 20 })],
  ["Shown", (o: MyOrder) => mkt.update(o, { visible: false })],
] as const) {
  test(`${what} pressed before the new platform's listings are read, then Try again once they are: nothing is sent or approved`, async () => {
    two();
    const s = settings();
    mkt.rules = s;
    await mkt.refresh();
    const [p1] = mkt.orders;
    const read = held();
    site.hold = (w) => (w === "orders" ? read.p : undefined);
    await to("xbox", s);
    const { rows, act } = rowOf();
    assert.equal(await act("p1", () => change(p1)), false);
    assert.equal(rows.jobs.get("p1").error, "Nothing sent: the platform is Xbox now, and this listing is on PC");
    read.go();
    await settle();
    assert.deepEqual(mkt.orders.map((o) => o.id), ["x1"]);
    const before = JSON.stringify([s.approved, owned(s)]);
    rows.retryOf.p1();
    await settle();
    assert.deepEqual(site.sent, []);
    assert.equal(rows.jobs.get("p1").error, "Nothing sent: this listing isn't among yours on Xbox now");
    assert.equal(JSON.stringify([s.approved, owned(s)]), before);
    // Back on its own platform, Try again is good again.
    await to("pc", s);
    await settle();
    rows.retryOf.p1();
    await settle();
    assert.equal(site.sent.length, 1);
    assert.match(site.sent[0], /^pc /);
  });

  test(`${what} refused by warframe.market just before a switch, then Try again: nothing more is sent`, async () => {
    two();
    const s = settings();
    mkt.rules = s;
    await mkt.refresh();
    const [p1] = mkt.orders;
    site.hold = (w) => {
      if (/^(update|remove)/.test(w)) throw new Error("warframe.market rejected the request: 409 Conflict");
    };
    const { rows, act } = rowOf();
    assert.equal(await act("p1", () => change(p1)), false);
    assert.equal(site.sent.length, 1);
    site.hold = null;
    await to("xbox", s);
    await settle();
    rows.retryOf.p1();
    await settle();
    assert.equal(site.sent.length, 1);
    assert.match(site.sent[0], /^pc /);
  });
}

test("a buy order's Take down goes only while the order is among the ones held", async () => {
  const buy = { ...listing("b1", "a", 5), type: "buy" as const };
  site.listings.pc = [buy];
  const s = settings();
  await mkt.refresh();
  await to("xbox", s);
  await settle();
  assert.equal(await mkt.remove(buy), false);
  assert.equal(mkt.error, "Nothing sent: this buy order isn't among yours on Xbox now");
  await to("pc", s);
  await settle();
  assert.equal(await mkt.remove(buy), true);
  assert.deepEqual(site.sent, ["pc remove b1"]);
});

test("a listing gone from the ones held is neither shown nor hidden", async () => {
  two();
  await mkt.refresh();
  const missed: string[] = [];
  assert.deepEqual(await mkt.setShown([listing("gone", "a", 14)], false, true, undefined, (o, why) => missed.push(`${o.id}: ${why}`)), []);
  assert.deepEqual(site.sent, []);
  assert.deepEqual(missed, ["gone: it's no longer listed (already sold or removed)"]);
});

test("Remove all pressed on the old platform's listings takes none of the new one's down", async () => {
  two();
  const s = settings();
  await mkt.refresh();
  const read = held();
  site.hold = (w) => (w === "orders" ? read.p : undefined);
  await to("xbox", s);
  const all = mkt.removeAll();
  await settle();
  read.go();
  assert.deepEqual(await all, { done: 0, failed: 0 });
  await settle();
  assert.deepEqual(site.sent, []);
  assert.match(mkt.errorOf("Removing every listing") ?? "", /^Nothing sent: the platform changed/);
});

// ------------------------------------------------------------------ nothing listed on the old platform

/** The listing form for item a, filled in and sent, on whatever platform is in use. */
async function listOne() {
  await mkt.startListing(bare, "Example Item a");
  mkt.draft!.platinum = 14;
  mkt.items = [];
  await mkt.submitDraft();
  mkt.items = ["a", "b", "c"].map(item);
}
for (const [how, start] of [
  ["read, with nothing on it", async () => void (await mkt.refresh())],
  ["not read yet", async () => {}],
] as const) {
  test(`from a platform ${how}, nothing is listed until the new one's listings are read`, async () => {
    site.listings = { pc: [listing("p1", "a", 14)], xbox: [] };
    const s = settings();
    mkt.rules = s;
    await to("xbox", s);
    await settle();
    // As at a start: nothing read, nothing held.
    await mkt.refresh();
    if (how === "not read yet") mkt.ordersAt = null;
    await start();
    const read = held();
    site.hold = (w) => (w === "orders" ? read.p : undefined);
    await to("pc", s);
    const pressed = listOne();
    await settle();
    assert.deepEqual(site.sent, []);
    assert.match(mkt.draftError ?? "", /^Nothing sent: the platform changed/);
    read.go();
    await pressed;
    await settle();
    assert.deepEqual(mkt.orders.map((o) => o.id), ["p1"], "read at once");
  });
}

test("a failed read of the new platform's listings, and a second switch, keep the wait", async () => {
  site.listings = { pc: [listing("p1", "a", 14)], xbox: [], ps4: [listing("s1", "b", 14)] };
  const s = settings();
  mkt.rules = s;
  await to("xbox", s);
  await mkt.refresh();
  await settle();
  site.hold = (w) => {
    if (w === "orders") throw new Error("warframe.market is unreachable: timed out");
  };
  await to("pc", s);
  await settle();
  await listOne();
  await to("ps4", s);
  await settle();
  await listOne();
  assert.deepEqual(site.sent, []);
  site.hold = null;
  await mkt.refresh();
  mkt.closeDraft();
  await listOne();
  assert.deepEqual(site.sent, ["ps4 create a 14"], "read: the form lists again");
});

test("the last listing's Sold still out at a switch, then refused: the listing it puts back takes no price", async () => {
  site.listings = { pc: [listing("p1", "a", 14)], xbox: [listing("x1", "a", 40)] };
  const s = settings();
  mkt.rules = s;
  await mkt.refresh();
  const out = held();
  const read = held();
  site.hold = async (w) => {
    if (w === "orders") return read.p;
    if (!w.startsWith("close")) return;
    await out.p;
    throw new Error("warframe.market rejected the request: 409 Conflict");
  };
  const sold = mkt.sold(mkt.orders[0], 1);
  await settle();
  await to("xbox", s);
  out.go();
  await sold;
  assert.deepEqual(mkt.orders.map((o) => o.id), ["p1"]);
  const typed = mkt.update(mkt.orders[0], { platinum: 20 });
  await settle();
  assert.deepEqual(site.sent, ["pc close p1"]);
  read.go();
  assert.equal(await typed, false);
  await settle();
});

// ------------------------------------------------------------------ Sell spares

const row = (item_id: string, name: string) => ({ item_id, name, category: "mod", quantity: 4, mastered: false, image_name: null, rank: null, max_rank: null });
const spares = buildModel({
  observed_at: Math.floor(Date.now() / 1000) - 60,
  // (A mastered weapon: a read with no mastery in it counts as a partial one.)
  inventory: [row("/M/One", "Example Mod One"), row("/M/Two", "Example Mod Two"), { ...row("/W/Example", "Example Rifle"), category: "weapon", quantity: 1, mastered: true }],
  catalog: ["One", "Two"].map((n) => ({ uniqueName: `/M/${n}`, name: `Example Mod ${n}`, category: "Mods", maxRank: 10 }) as object).concat({ uniqueName: "/W/Example", name: "Example Rifle", category: "Primary", masterable: true }),
  relics: [],
  prices: { prices: { "Example Mod One": 70, "Example Mod Two": 70 }, trade_rate: { "Example Mod One": [5, 0, ""], "Example Mod Two": [5, 0, ""] } },
} as never);
const mods: MarketItem[] = ["One", "Two"].map((n) => ({ id: n, slug: n.toLowerCase(), gameRef: `/M/${n}`, name: `Example Mod ${n}`, maxRank: 10, subtypes: null, tags: ["mod"] }));
const plan = async () => {
  const s = settings();
  s.spares = { ...s.spares, mods: { ...s.spares.mods, dailyOnly: false } } as never;
  mkt.rules = s;
  mkt.advice = defaultAdvice();
  mkt.model = spares;
  mkt.items = mods;
  site.asks.pc = 60;
  assert.equal(await mkt.planBulk(spares, s, defaultAdvice()), true);
  return s;
};

test("a Sell spares plan ends with the platform it was priced on, and one being priced isn't made", async () => {
  try {
    const s = await plan();
    assert.equal(mkt.bulk!.actions.filter((a) => a.type === "create").length, 2, mkt.error ?? "");
    await to("xbox", s);
    assert.equal(mkt.bulk, null);
    await to("pc", s);
    const book = held();
    site.hold = (w) => (w === "book two" ? book.p : undefined);
    const planning = plan();
    await settle();
    await to("xbox", s);
    book.go();
    await planning;
    assert.equal(mkt.bulk, null);
    assert.match(mkt.error ?? "", /^Nothing planned: the platform changed/);
  } finally {
    site.asks.pc = 10;
  }
});

test("applying a Sell spares plan stops where the platform changed; what went up is approved where it was made", async () => {
  try {
    const s = await plan();
    const out = held();
    site.hold = (w) => (w === "create" ? out.p : undefined);
    const applying = mkt.applyBulk(spares, s, defaultAdvice());
    await settle();
    assert.equal(site.sent.length, 1);
    await to("xbox", s);
    out.go();
    const r = await applying;
    assert.equal(site.sent.length, 1, "the second line is never sent");
    assert.deepEqual([r!.outcome, r!.sent], ["stopped", 1]);
    assert.equal(mkt.bulk, null, "no plan with the old prices is left");
    const made = Object.values(owned(s));
    assert.deepEqual(made.map((e) => e.by), ["me|pc"]);
  } finally {
    site.asks.pc = 10;
  }
});
