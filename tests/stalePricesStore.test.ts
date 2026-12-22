// The store's own floor rule (marketStore.svelte.ts › floorRule, what Check prices, Reprice and the
// timer plan with) carries the daily price's age: an old one doesn't price an over-asked listing.
// No market call is made: the order book is set by hand.
import "./support/runes";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultMarketSettings } from "../src/lib/backend";
import type { BookOrder, MarketItem, MyOrder } from "../src/lib/core/market";
import { buildModel } from "../src/lib/core/model";
import type { Bundle } from "../src/lib/core/types";

const { mkt } = await import("../src/lib/marketStore.svelte");

const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const part: MarketItem = { id: "a", slug: "mesa_prime_neuroptics", gameRef: null, name: "Mesa Prime Neuroptics", maxRank: null, subtypes: null, tags: [] };
let n = 0;
const sell = (platinum: number): BookOrder => ({
  id: `o${n++}`, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true,
  user: { id: `u${n}`, ingameName: `ExampleSeller${n}`, status: "ingame", platform: "pc", crossplay: true } as BookOrder["user"],
});
const mine: MyOrder = { id: "mine", itemId: "a", type: "sell", platinum: 35, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null };
const modelDated = (dump_date: string) =>
  buildModel({ observed_at: 1, inventory: [], catalog: [], relics: [], prices: { prices: { "Mesa Prime Neuroptics": 10 }, max_rank_prices: {}, dump_date } } as Bundle);
const day = (msAgo: number) => new Date(Date.now() - msAgo).toISOString().slice(0, 10);

test("planFor: an old daily price leaves an over-asked listing matched to the sellers; a current one prices it at the median", () => {
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null };
  mkt.items = [part];
  mkt.books = { [part.slug]: { at: Date.now(), orders: [sell(30), sell(31), sell(40)] } };
  mkt.advice = null;
  const s = { ...defaultMarketSettings(), minShare: 0.5, minPrice: 1 };
  const old = mkt.planFor(modelDated("2000-01-01"), s, mine);
  assert.deepEqual([old?.target, old?.reason, old?.referenceOld], [31, "match", true], "the second-cheapest seller, as repricing follows");
  const current = mkt.planFor(modelDated(day(86_400_000)), s, mine);
  assert.deepEqual([current?.target, current?.reason, current?.referenceOld], [10, "median", undefined]);
  // The share floor is the same either way: it still goes by the daily price.
  assert.equal(old?.floor, current?.floor);
  mkt.items = [];
  mkt.books = {};
  mkt.account = null;
});
