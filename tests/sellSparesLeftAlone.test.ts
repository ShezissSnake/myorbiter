// What Sell spares sends (marketStore.svelte.ts › planBulk, applyBulk) when the listings, the
// inventory read or the player's own lists say to leave things alone: listings set aside, never-sell
// ones, a second press of Apply, an old read, and the Mastery Rank limit.
// Every market call is replaced; nothing reaches the network.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultMarketSettings, defaultAdvice, type MarketSettings } from "../src/lib/backend";
import type { MarketItem, MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";

const { mkt } = await import("../src/lib/marketStore.svelte");

const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const real = { ...market };
const MODS = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"] as const;
const items: MarketItem[] = MODS.map((n) => ({ id: n.toLowerCase(), slug: `example_${n.toLowerCase()}`, gameRef: `/Example/Mods/${n}`, name: `Example ${n}`, maxRank: 5, subtypes: null, tags: ["mod"] }));

/** An inventory read a minute ago: `held` copies of each mod (unranked), and a mastered weapon. */
function model(held: Partial<Record<(typeof MODS)[number], number>>): Model {
  const row = (item_id: string, name: string, category: string, quantity: number, mastered = false) => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [...MODS.filter((n) => held[n]).map((n) => row(`/Example/Mods/${n}`, `Example ${n}`, "mod", held[n]!)), row("/Example/Weapon", "Example Rifle", "weapon", 1, true)],
    catalog: [...MODS.map((n) => ({ uniqueName: `/Example/Mods/${n}`, name: `Example ${n}`, category: "Mods", maxRank: 5 })), { uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true }],
    relics: [],
    prices: { prices: Object.fromEntries(MODS.map((n) => [`Example ${n}`, 20])), trade_rate: Object.fromEntries(MODS.map((n) => [`Example ${n}`, [5, 0, ""]])) },
  } as never);
}

const sellers = (platinum: number) => [0, 1, 2].map((i) => ({ id: `b${i}`, type: "sell", platinum, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } }));

/** The stand-in warframe.market: your listings as it holds them (each change applied), and every write, in order. */
function standIn(books: Record<string, number>, listings: MyOrder[] = []) {
  const state = {
    listings: listings.map((o) => ({ ...o })),
    writes: [] as string[],
    reads: 0,
    /** The quantity each update sent, in order: null for one that sent none (a price-only change). */
    sentQuantity: [] as (number | null)[],
    /** Called before each write; throw to refuse it. */
    before: null as ((what: string, n: number) => void) | null,
  };
  let next = 0;
  const write = (what: string) => {
    state.before?.(what, state.writes.length);
    state.writes.push(what);
  };
  market.items = async () => items;
  market.myOrders = async () => state.listings.map((o) => ({ ...o }));
  market.book = (async (slug: string) => {
    state.reads++;
    return sellers(books[slug] ?? 20);
  }) as never;
  market.create = (async (c: { itemId: string; platinum: number; quantity: number; rank: number | null }) => {
    write(`create ${c.itemId} ${c.quantity}x${c.platinum}`);
    const o: MyOrder = { id: `new${next++}`, itemId: c.itemId, type: "sell", platinum: c.platinum, quantity: c.quantity, rank: c.rank, subtype: null, visible: true, updatedAt: null };
    state.listings.push(o);
    return o;
  }) as never;
  market.update = (async (id: string, c: { quantity?: number; platinum?: number }) => {
    // Written as the listing becomes: a change with no quantity keeps the copies warframe.market has.
    const had = state.listings.find((o) => o.id === id);
    write(`update ${id} ${c.quantity ?? had?.quantity}x${c.platinum}`);
    state.sentQuantity.push(c.quantity ?? null);
    state.listings = state.listings.map((o) => (o.id === id ? { ...o, quantity: c.quantity ?? o.quantity, platinum: c.platinum ?? o.platinum } : o));
    return {} as never;
  }) as never;
  market.remove = (async (id: string) => {
    write(`remove ${id}`);
    state.listings = state.listings.filter((o) => o.id !== id);
  }) as never;
  return state;
}

const settings = (extra: Partial<MarketSettings> = {}): MarketSettings => ({ ...defaultMarketSettings(), minPrice: 1, minShare: 0, ...extra });
const advice = { ...defaultAdvice(), platPerDucat: 0 };
/** What a plan would send, as the stand-in writes it down. */
const lines = () =>
  (mkt.bulk?.actions ?? [])
    .map((a) => (a.type === "create" ? `create ${a.item.id} ${a.quantity}x${a.platinum}` : a.type === "update" ? `update ${a.order.id} ${a.quantity}x${a.platinum}` : a.type === "remove" ? `remove ${a.order.id}` : null))
    .filter((x): x is string => !!x);

beforeEach(() => {
  Object.assign(market, real);
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.items = [];
  mkt.orders = [];
  mkt.books = {};
  mkt.log = [];
  mkt.op = null;
  mkt.pass = null;
  mkt.error = null;
  mkt.bulk = null;
  mkt.applying = null;
  mkt.advice = null;
  mkt.rules = null;
  mkt.model = null;
  mkt.fullMode = null;
  mkt.masteryRank = null;
});

const listed = (id: string, itemId: string, quantity: number, platinum = 40): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: 0, subtype: null, visible: true, updatedAt: null });
const neverSell = (id: string, name: string) => {
  const s = settings();
  s.spares = { ...s.spares, neverSell: [{ id, name }] } as never;
  return s;
};

test("a listing set to be left alone keeps its price and copies when there are spares to add", async () => {
  const m = model({ Alpha: 5 });
  const st = standIn({}, [listed("la", "alpha", 1)]);
  const s = settings({ paused: { "alpha|0|": true } });
  assert.equal(await mkt.planBulk(m, s, advice), true);
  await mkt.applyBulk(m, s, advice);
  assert.deepEqual(st.writes, []);
});

test("a hidden listing keeps its price and copies when there are spares to add", async () => {
  const m = model({ Bravo: 5 });
  const st = standIn({}, [{ ...listed("lb", "bravo", 1), visible: false }]);
  const s = settings();
  assert.equal(await mkt.planBulk(m, s, advice), true);
  await mkt.applyBulk(m, s, advice);
  assert.deepEqual(st.writes, []);
});

test("Apply pressed twice at once sends each line once", async () => {
  const m = model({ Alpha: 5, Bravo: 4 });
  const s = settings();
  const st = standIn({});
  await mkt.planBulk(m, s, advice);
  await Promise.all([mkt.applyBulk(m, s, advice), mkt.applyBulk(m, s, advice)]);
  assert.deepEqual(st.writes, ["create alpha 3x20", "create bravo 2x20"]);
});

test("an inventory read three days old plans nothing, and takes no listing down", async () => {
  const m = model({ Bravo: 4 });
  (m as { observedAt: Date }).observedAt = new Date(Date.now() - 3 * 86_400_000);
  const st = standIn({}, [listed("la", "alpha", 3)]);
  const s = settings();
  await mkt.planBulk(m, s, advice);
  assert.equal(mkt.bulk, null);
  assert.match(mkt.error ?? "", /Nothing planned/);
  assert.deepEqual(st.writes, []);
});

test("a never-sell listing stays as listed when the inventory shows none left", async () => {
  const m = model({ Bravo: 2 });
  const st = standIn({}, [listed("la", "alpha", 3)]);
  const s = neverSell("alpha", "Example Alpha");
  await mkt.planBulk(m, s, advice);
  assert.ok(mkt.bulk, mkt.error ?? "");
  await mkt.applyBulk(m, s, advice);
  assert.ok(!st.writes.some((w) => w.includes(" la")), st.writes.join());
});

// ------------------------------------------------------- never-sell, worth more as ducats

const PART = "/Lotus/Types/Recipes/Weapons/WeaponParts/GunPrimeBarrel";
const barrel: MarketItem = { id: "bar", slug: "bar", gameRef: PART, name: "Gun Prime Barrel", maxRank: null, subtypes: null, tags: ["weapon", "prime", "component"] };

test("a never-sell Prime part worth more as ducats keeps its listing", async () => {
  const row = (item_id: string, name: string, category: string, quantity: number, mastered = false) => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
  const m = buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [row(PART, "Gun Prime Barrel", "prime_part", 3), row("/Example/GunPrime", "Gun Prime", "weapon", 1, true)],
    catalog: [{ uniqueName: "/Example/GunPrime", name: "Gun Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: PART, name: "Barrel", ducats: 100, itemCount: 1 }] }],
    relics: [],
    prices: { prices: { "Gun Prime Barrel": 2 }, trade_rate: { "Gun Prime Barrel": [5, 0, ""] } },
  } as never);
  const st = standIn({}, [{ ...listed("lp", "bar", 1, 2), rank: null }]);
  market.items = async () => [barrel];
  const s = neverSell("bar", "Gun Prime Barrel");
  s.spares = { ...s.spares, prime: { ...s.spares.prime, sellAs: "parts" } } as never;
  const ducats = { ...advice, platPerDucat: 1 };
  await mkt.planBulk(m, s, ducats);
  assert.ok(mkt.bulk, mkt.error ?? "");
  await mkt.applyBulk(m, s, ducats);
  assert.deepEqual(st.writes, []);
});

// ------------------------------------------------------------------ Mastery Rank

test("the player's Mastery Rank reaches the plan: under 8 a veiled riven gets no line to put it up", async () => {
  const VEILED = "/Lotus/Upgrades/Mods/Randomized/PlayerMeleeWeaponRandomModRare";
  // Held under the game's veiled path and unmarked name; warframe.market lists it as "(Veiled)".
  const RAW = "/Lotus/Upgrades/Mods/Randomized/RawMeleeRandomMod";
  const riven: MarketItem = { id: "v", slug: "melee_riven_mod_veiled", gameRef: VEILED, name: "Melee Riven Mod (Veiled)", maxRank: null, subtypes: null, tags: ["mod", "riven_mod", "veiled_riven"] };
  const m = buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [{ item_id: RAW, name: "Melee Riven Mod", category: "mod", quantity: 3, mastered: false, image_name: null, rank: null, max_rank: null }, { item_id: "/Example/Weapon", name: "Example Rifle", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null }],
    catalog: [{ uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true }],
    relics: [],
    prices: { prices: { "Melee Riven Mod (Veiled)": 20 }, trade_rate: { "Melee Riven Mod (Veiled)": [600, 0, ""] } },
  } as never);
  const s = settings();
  s.spares = { ...s.spares, resources: { ...s.spares.resources, on: true } } as never;
  s.sellable = { ...s.sellable, veiledRivens: true } as never;
  standIn({ melee_riven_mod_veiled: 20 });
  market.items = async () => [riven];
  market.book = (async () => sellers(20).map((o) => ({ ...o, rank: null }))) as never;
  const creates = () => (mkt.bulk?.actions ?? []).filter((a) => a.type === "create").length;
  mkt.masteryRank = 8;
  await mkt.planBulk(m, s, advice);
  assert.equal(creates(), 1, mkt.error ?? "at Mastery Rank 8 it is offered");
  mkt.masteryRank = 5;
  await mkt.planBulk(m, s, advice);
  assert.ok(mkt.bulk, mkt.error ?? "");
  assert.equal(creates(), 0);
});
