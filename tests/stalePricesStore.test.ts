// The store's own floor rule (marketStore.svelte.ts › floorRule, what Check prices, Reprice and the
// timer plan with) carries the daily price's age: an old one doesn't price an over-asked listing.
// Under an old price the timed pass still keeps its bounds: never past the cheapest seller, never
// under a floor, never under 70% of the approved price, never more than halving. Every market call
// is replaced by a stand-in; nothing reaches the network.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import type { BookOrder, MarketItem, MyOrder } from "../src/lib/core/market";
import { buildModel } from "../src/lib/core/model";
import type { Bundle } from "../src/lib/core/types";

const { mkt } = await import("../src/lib/marketStore.svelte");

const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const real = { ...market };
const item = (id: string): MarketItem => ({ id, slug: `slug_${id}`, gameRef: null, name: `Example Item ${id}`, maxRank: null, subtypes: null, tags: [] });
let n = 0;
const sell = (platinum: number): BookOrder => ({
  id: `o${n++}`, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true,
  user: { id: `u${n}`, ingameName: `ExampleSeller${n}`, status: "ingame", platform: "pc", crossplay: true } as BookOrder["user"],
});
const listing = (id: string, itemId: string, platinum: number): MyOrder => ({ id, itemId, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null });
/** A price file where every item named is worth `price`, dated `dump_date`. */
const modelDated = (dump_date: string, names: string[], price = 10) =>
  buildModel({ observed_at: 1, inventory: [], catalog: [], relics: [], prices: { prices: Object.fromEntries(names.map((x) => [x, price])), max_rank_prices: {}, dump_date } } as Bundle);
const day = (msAgo: number) => new Date(Date.now() - msAgo).toISOString().slice(0, 10);
const OLD = "2000-01-01";
const settings = (extra: Partial<MarketSettings> = {}): MarketSettings => ({ ...defaultMarketSettings(), auto: true, minShare: 0.5, minPrice: 1, ...extra });

/** The stand-in warframe.market: listings, order books by slug, and every price sent. */
function standIn(items: MarketItem[], listings: MyOrder[], books: Record<string, BookOrder[]>) {
  const state = { listings: listings.map((o) => ({ ...o })), sent: [] as { id: string; platinum: number | undefined }[] };
  market.items = async () => items;
  market.myOrders = async () => state.listings.map((o) => ({ ...o }));
  market.book = (async (slug: string) => books[slug] ?? []) as never;
  market.update = (async (id: string, c: { platinum?: number }) => {
    state.sent.push({ id, platinum: c.platinum });
    state.listings = state.listings.map((o) => (o.id === id ? { ...o, platinum: c.platinum ?? o.platinum } : o));
    return {} as never;
  }) as never;
  return state;
}

beforeEach(() => {
  Object.assign(market, real);
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.items = [];
  mkt.orders = [];
  mkt.books = {};
  mkt.log = [];
  mkt.op = null;
  mkt.pass = null;
  mkt.passFailures = 0;
  mkt.lastPass = null;
  mkt.error = null;
  mkt.advice = null;
  mkt.rules = null;
  mkt.model = null;
  mkt.editing.clear();
});

test("planFor: an old daily price leaves an over-asked listing matched to the sellers; a current one prices it at the median", () => {
  const part = item("a");
  mkt.items = [part];
  mkt.books = { [part.slug]: { at: Date.now(), orders: [sell(30), sell(31), sell(40)] } };
  const s = settings();
  const mine = listing("mine", "a", 35);
  const old = mkt.planFor(modelDated(OLD, [part.name]), s, mine);
  assert.deepEqual([old?.target, old?.reason, old?.referenceOld], [31, "match", true], "the second-cheapest seller, as repricing follows");
  const current = mkt.planFor(modelDated(day(86_400_000), [part.name]), s, mine);
  assert.deepEqual([current?.target, current?.reason, current?.referenceOld], [10, "median", undefined]);
  // The share floor is the same either way: it still goes by the daily price.
  assert.equal(old?.floor, current?.floor);
});

test("a timed pass under an old price: a raise stops at the cheapest seller, and never under your floor", async () => {
  const [r, f] = [item("r"), item("f")];
  const m = standIn([r, f], [listing("r", "r", 20), listing("f", "f", 45)], { slug_r: [sell(30), sell(31), sell(40)], slug_f: [sell(30), sell(31), sell(40)] });
  // Every seller asks 30p and up for things the old file says are worth 10p.
  const s = settings({ approved: { "r||": 20, "f||": 45 }, floors: { "f||": 33 } });
  await mkt.reprice(modelDated(OLD, [r.name, f.name]), s, true, true);
  assert.deepEqual(m.sent, [{ id: "r", platinum: 30 }, { id: "f", platinum: 33 }], "raised to the cheapest seller (30p), not past it; cut to your 33p floor, not under it");
});

test("a timed pass under an old price: never under 70% of the approved price, and never more than halving", async () => {
  const [a, h] = [item("s"), item("h")];
  // 40p approved, sellers from 21p: the market says 22p, the timer goes only to 28p (70% of 40p).
  // 100p listed with 50p approved, sellers at 40p: a cut of more than half, left for Reprice.
  const m = standIn([a, h], [listing("s", "s", 40), listing("h", "h", 100)], { slug_s: [sell(21), sell(22), sell(23)], slug_h: [sell(40), sell(40), sell(40)] });
  const s = settings({ approved: { "s||": 40, "h||": 50 } });
  await mkt.reprice(modelDated(OLD, [a.name, h.name], 10), s, true, true);
  assert.deepEqual(m.sent, [{ id: "s", platinum: 28 }], "the 70% line holds; the halving listing isn't sent");
  assert.ok(mkt.log.some((l) => l.tone === "warn" && /left for you to check/.test(l.text)));
});
