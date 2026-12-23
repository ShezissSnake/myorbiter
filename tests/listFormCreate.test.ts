// The listing form's send (marketStore.svelte.ts › submitDraft) when warframe.market gives no answer
// to a create: a listing that was made is found by a read that a sale marked meanwhile can't cut
// short, one not made is said to have failed, and with no read to tell the form says it may have
// been listed. And copies added to a listing never take it past the 9,999 one listing holds.
// Every market call is replaced; nothing reaches the network.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { market, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import type { MarketItem, MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import type { Draft } from "../src/lib/marketStore.svelte";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");

const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const real = { ...market };
const MODS = ["Alpha", "Bravo"] as const;
const items: MarketItem[] = MODS.map((n) => ({ id: n.toLowerCase(), slug: `example_${n.toLowerCase()}`, gameRef: `/Example/Mods/${n}`, name: `Example ${n}`, maxRank: 5, subtypes: null, tags: ["mod"] }));

function model(held: Record<(typeof MODS)[number], number>): Model {
  const row = (item_id: string, name: string, category: string, quantity: number, mastered = false) => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [...MODS.map((n) => row(`/Example/Mods/${n}`, `Example ${n}`, "mod", held[n])), row("/Example/Weapon", "Example Rifle", "weapon", 1, true)],
    catalog: [...MODS.map((n) => ({ uniqueName: `/Example/Mods/${n}`, name: `Example ${n}`, category: "Mods", maxRank: 5 })), { uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true }],
    relics: [],
    prices: { prices: Object.fromEntries(MODS.map((n) => [`Example ${n}`, 20])), trade_rate: Object.fromEntries(MODS.map((n) => [`Example ${n}`, [5, 0, ""]])) },
  } as never);
}
const listed = (id: string, itemId: string, quantity: number, platinum: number): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: 0, subtype: null, visible: true, updatedAt: null });
const draft = (itemId: "alpha" | "bravo", quantity: number, held = 4): Draft => ({ itemId, name: `Example ${itemId === "alpha" ? "Alpha" : "Bravo"}`, slug: `example_${itemId}`, platinum: 20, quantity, rank: 0, subtype: null, maxRank: 5, subtypes: null, available: quantity, priced: true, inGame: 3, ladder: [20], addToExisting: true, held: [{ rank: 0, subtype: null, count: held }], asked: { rank: 0, subtype: null, available: quantity } });

/** The stand-in warframe.market: the player's listings, every write, and hooks for a create and a read. */
function standIn(listings: MyOrder[]) {
  const state = {
    listings: listings.map((o) => ({ ...o })),
    writes: [] as string[],
    /** The create: true makes the listing, then no answer comes; false makes nothing, and no answer. */
    makes: true,
    /** Called as each read of the listings lands; throw to fail it. */
    onRead: null as ((n: number) => void) | null,
    reads: 0,
  };
  market.items = async () => items;
  market.myOrders = async () => {
    const got = state.listings.map((o) => ({ ...o }));
    const n = state.reads++;
    state.onRead?.(n);
    return got;
  };
  market.create = (async (c: { itemId: string; platinum: number; quantity: number; rank: number | null }) => {
    state.writes.push(`create ${c.itemId} ${c.quantity}x${c.platinum}`);
    if (state.makes) state.listings.push(listed(`made${state.writes.length}`, c.itemId, c.quantity, c.platinum));
    throw new Error("warframe.market didn't answer in time");
  }) as never;
  market.update = (async (id: string, c: { quantity?: number; platinum?: number }) => {
    state.writes.push(`update ${id} ${c.quantity}x${c.platinum}`);
  }) as never;
  market.close = (async (id: string, n: number) => {
    state.listings = state.listings.flatMap((o) => (o.id !== id ? [o] : o.quantity > n ? [{ ...o, quantity: o.quantity - n }] : []));
  }) as never;
  return state;
}

let s: MarketSettings;
beforeEach(async () => {
  Object.assign(market, real);
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.items = [];
  mkt.orders = [];
  mkt.ordersAt = null;
  mkt.log = [];
  mkt.op = null;
  mkt.error = null;
  mkt.draft = null;
  mkt.draftError = null;
  mkt.draftDone = null;
  s = { ...defaultMarketSettings(), minPrice: 1, minShare: 0 };
  mkt.rules = s;
  mkt.model = model({ Alpha: 4, Bravo: 4 });
});

/** The stand-in in place, the item list in and the listings read once. */
async function ready(listings: MyOrder[]) {
  const st = standIn(listings);
  await mkt.ensureItems();
  await mkt.refresh(s);
  return st;
}

test("a create with no answer that was made: found by a read that a sale marked meanwhile can't cut short", async () => {
  const st = await ready([listed("a", "alpha", 2, 40)]);
  // The first read after the create lands after a trade on the Alpha listing is marked sold: dropped.
  st.onRead = (n) => {
    if (n === 1) void mkt.sold(mkt.orders.find((o) => o.id === "a")!, 1);
  };
  mkt.draft = draft("bravo", 1);
  await mkt.submitDraft();
  assert.deepEqual(st.writes, ["create bravo 1x20"]);
  assert.ok(mkt.log.some((l) => /^Listed 1× Example Bravo/.test(l.text)), "told as listed");
  assert.equal(mkt.draft, null, "the form closed: no second List to press");
  assert.ok(mkt.orders.some((o) => o.itemId === "bravo"), "the new listing is on Orders");
  assert.ok(mkt.log.some((l) => /^Sold 1 × Example Alpha/.test(l.text)), "the sale was marked while the first read was on its way");
});

test("a create with no answer that wasn't made: said to have failed, the form stays", async () => {
  const st = await ready([listed("a", "alpha", 2, 40)]);
  st.makes = false;
  mkt.draft = draft("bravo", 1);
  await mkt.submitDraft();
  assert.equal(mkt.draftError, "warframe.market didn't answer in time");
  assert.ok(mkt.draft, "the form stays open, to send again");
});

test("a create warframe.market refused: said as it is, with no read to look for it", async () => {
  const st = await ready([listed("a", "alpha", 2, 40)]);
  st.makes = false;
  market.create = (async () => {
    st.writes.push("create");
    throw new Error("warframe.market rejected the request: 400 Bad Request");
  }) as never;
  const reads = st.reads;
  mkt.draft = draft("bravo", 1);
  await mkt.submitDraft();
  assert.equal(mkt.draftError, "warframe.market rejected the request: 400 Bad Request");
  assert.equal(st.reads, reads, "nothing read to look for it");
});

test("a create with no answer and no read to tell: the form says it may have been listed", async () => {
  const st = await ready([listed("a", "alpha", 2, 40)]);
  st.onRead = () => {
    throw new Error("warframe.market didn't answer");
  };
  mkt.draft = draft("bravo", 1);
  await mkt.submitDraft();
  assert.equal(mkt.draftError, "warframe.market didn't answer in time. It may have been listed: check Orders before listing it again");
});

test("a create with no answer whose reads are dropped every time (sales being marked): may have been listed, never \"failed\"", async () => {
  const st = await ready([listed("a", "alpha", 4, 40)]);
  st.onRead = (n) => {
    const a = mkt.orders.find((o) => o.id === "a");
    if (n >= 1 && a) void mkt.sold(a, 1);
  };
  mkt.draft = draft("bravo", 1);
  await mkt.submitDraft();
  assert.match(mkt.draftError ?? "", /It may have been listed: check Orders before listing it again$/);
});

test("copies added to a listing never take it over 9,999: the form says how many still fit, and nothing is sent", async () => {
  const st = await ready([listed("b", "bravo", 9_500, 20)]);
  mkt.model = model({ Alpha: 4, Bravo: 10_200 });
  mkt.draft = draft("bravo", 600, 10_200);
  await mkt.submitDraft();
  assert.deepEqual(st.writes, [], "nothing sent");
  assert.equal(mkt.draftError, "Not listed: Your listing has 9,500: adding 600 would make 10,100, over the 9,999 copies one listing can hold. Add at most 499.");
});

test("the form's under-the-floor line promises no raise now: the floor isn't only the player's, and the next reprice raises the price toward it", () => {
  const src = readFileSync(new URL("../src/lib/ui/ListDialog.svelte", import.meta.url), "utf8");
  const line = src.split("\n").find((l) => l.includes("{:else if underFloor && market}"))!;
  assert.ok(line, "the line is there");
  assert.doesNotMatch(line, /raises it to at least|by itself|Under your \{floor\}p floor/);
  assert.match(line, /a share of the market value/, "names where the floor can come from");
  assert.match(line, /raises it toward \{floor\}p when it next reprices, not now/);
});
