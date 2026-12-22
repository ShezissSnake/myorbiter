// TennoScope's daily price, once more than two days old (as the banner counts), no longer sets a
// listing's price when every seller asks more than twice it, nor counts as a cheap buy's usual
// price. The floors and the worth figures keep going by it. Nothing here reaches warframe.market.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { dailyReferenceOld, indexItems, plan, type BookOrder, type FloorRule, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { bulkPlan, priceFor, sellTargets, OLD_PRICE_WHY, type BulkContext, type BulkRules } from "../src/lib/core/bulk";
import { defaultAdvice } from "../src/lib/backend";
import { alertWatches, dealFromOrder, findDeals, type Watch } from "../src/lib/core/deals";
import { DAILY_PRICE_MAX_DAYS, dailyPricesTooOld, pricesBehind, pricesState } from "../src/lib/core/timers";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true };
let n = 0;
const sell = (platinum: number, status = "ingame"): BookOrder => ({
  id: `o${n++}`, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true,
  user: { id: `u${n}`, ingameName: `ExampleSeller${n}`, status, platform: "pc", crossplay: true } as BookOrder["user"],
});
const mine = (platinum: number): MyOrder => ({ id: "mine", itemId: "a", type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null });

// Noon UTC on 22 Dec: the newest daily figures are the 21st's (pricesBehind counts from there).
const NOW = Date.parse("2026-12-22T12:00:00Z");
const DAYS_OLD: Record<number, string> = { 0: "2026-12-21", 1: "2026-12-20", 2: "2026-12-19", 3: "2026-12-18" };

const part: MarketItem = { id: "a", slug: "mesa_prime_neuroptics", gameRef: null, name: "Mesa Prime Neuroptics", maxRank: null, subtypes: null, tags: [] };
const lex: MarketItem = { id: "b", slug: "lex_prime_barrel", gameRef: null, name: "Lex Prime Barrel", maxRank: null, subtypes: null, tags: [] };
const relic: MarketItem = { id: "r", slug: "lith_k1_relic", gameRef: null, name: "Lith K1 Relic", maxRank: null, subtypes: ["intact", "radiant"], tags: ["relic"] };
const index = indexItems([part, lex, relic]);
const bundle = (dump_date?: string): Bundle => ({
  observed_at: 1, inventory: [], catalog: [], relics: [],
  prices: { prices: { "Mesa Prime Neuroptics": 10, "Lex Prime Barrel": 5, "Lith K1 Relic": 4 }, max_rank_prices: {}, ...(dump_date ? { dump_date } : {}) },
});
const modelAt = (days: number) => buildModel(bundle(DAYS_OLD[days]));

test("the age rule: more than two days behind, as the banner counts; exactly two still counts as current", () => {
  assert.equal(DAILY_PRICE_MAX_DAYS, 2);
  assert.deepEqual([0, 1, 2, 3].map((d) => pricesBehind(DAYS_OLD[d], NOW)), [null, 1, 2, 3], "the banner's count");
  assert.deepEqual([0, 1, 2, 3].map((d) => dailyPricesTooOld(DAYS_OLD[d], NOW)), [false, false, false, true]);
  // No date, or one that isn't a day: its age isn't known, so it isn't called too old (the banner says so instead).
  assert.equal(dailyPricesTooOld(null, NOW), false);
  assert.equal(dailyPricesTooOld("2026-12-01T00:00:00Z", NOW), false);
  assert.equal(dailyReferenceOld(modelAt(3), part, NOW), true);
});

/** The model 3 days old, with MyOrbiter's own read of what Lith K1 sold for (intact 4p, radiant 9p). */
const withSoldRead = () => buildModel(bundle(DAYS_OLD[3]), undefined, null, { "Lith K1": { at: NOW, prices: { intact: 4, radiant: 9 } } });

test("relics: the rule holds for a price from the price file, not for one from MyOrbiter's own read of sales", () => {
  // No sold-price read: the relic's price is the file's, as old as the file.
  assert.equal(modelAt(3).relicPriceDate("Lith K1"), DAYS_OLD[3]);
  assert.equal(dailyReferenceOld(modelAt(3), relic, NOW), true);
  assert.equal(dailyReferenceOld(modelAt(3), relic, NOW, "intact"), true);
  assert.equal(dailyReferenceOld(modelAt(1), relic, NOW), false, "a current file");
  // MyOrbiter's own read: its age isn't the file's, so the old file's date leaves it alone.
  assert.equal(withSoldRead().relicPriceDate("Lith K1"), null);
  assert.equal(dailyReferenceOld(withSoldRead(), relic, NOW), false);
  assert.equal(dailyReferenceOld(withSoldRead(), relic, NOW, "radiant"), false);
  // Read for the radiant only: the intact still comes from the file.
  const radiantOnly = buildModel(bundle(DAYS_OLD[3]), undefined, null, { "Lith K1": { at: NOW, prices: { radiant: 9 } } });
  assert.equal(dailyReferenceOld(radiantOnly, relic, NOW, "intact"), true);
  assert.equal(dailyReferenceOld(radiantOnly, relic, NOW, "radiant"), false);
});

test("relics in priceFor: a file price 3 days old doesn't set the price when every seller asks far more; MyOrbiter's own read still does", () => {
  const book = [{ ...sell(20), subtype: "intact" }, { ...sell(21), subtype: "intact" }];
  // From the file (4p, 3 days old): the sellers are matched.
  assert.equal(priceFor(ctx(3, {}), relic, null, "intact", book).price, 20);
  // From a current file: priced at what it sells for, as before.
  assert.match(priceFor(ctx(1, {}), relic, null, "intact", book).why, /^what it sells for/);
  // From MyOrbiter's own read (4p sold lately), with the same old file: unchanged, what it sells for.
  const own = priceFor(ctx(3, {}, { model: withSoldRead() }), relic, null, "intact", book);
  assert.match(own.why, /^what it sells for/);
  assert.ok(own.price! < 20);
});

const pick = (p: { target: number; reason: string }) => [p.target, p.reason];
const rule = (days: number, extra: Partial<FloorRule> = {}): FloorRule => {
  const m = modelAt(days);
  return { floor: null, minShare: 0.5, reference: m.price(part.name), referenceOld: dailyReferenceOld(m, part, NOW), ...extra };
};

test("plan: a 3-day-old daily price doesn't price a listing when every seller asks more than twice it; a 1-day-old one does", () => {
  // Every seller asks 30p or more for a part whose daily price says 10p.
  const book = [sell(30), sell(31), sell(40), sell(5, "offline")];
  const fresh = plan(mine(30), book, me, rule(1));
  assert.deepEqual([fresh.target, fresh.reason, fresh.referenceOld], [10, "median", undefined], "1 day old: priced at what it sells for");
  const edge = plan(mine(30), book, me, rule(2));
  assert.deepEqual([edge.target, edge.reason], [10, "median"], "exactly 2 days old: still used");
  const old = plan(mine(35), book, me, rule(3));
  assert.deepEqual([old.target, old.reason, old.referenceOld], [30, "match", true], "3 days old: the sellers are matched, as if none were over-asked");
  // The same as a plan with no over-asking to find: what matching gives, never more.
  assert.equal(old.target, plan(mine(35), book, me, { floor: null, minShare: 0.5, reference: null }).target);
  // Every floor is the same as with a current price: the share floor still goes by the daily price.
  for (const [a, b] of [[old, plan(mine(35), book, me, rule(1))]]) assert.deepEqual([a.floor, a.hard, a.value], [b.floor, b.hard, b.value]);
  assert.deepEqual([old.floor, old.value], [5, 10]);
});

test("plan: with an old daily price the floors still hold, and repricing still never raises past the cheapest seller", () => {
  const book = [sell(30), sell(31), sell(40)];
  // Your floor over the market: held there, as with a current price.
  const held = plan(mine(35), book, me, rule(3, { floor: 33, min: 3 }));
  assert.deepEqual([held.target, held.reason, held.hard], [33, "floor", 33]);
  assert.deepEqual([held.floor, held.hard], [plan(mine(35), book, me, rule(1, { floor: 33, min: 3 })).floor, 33]);
  // Repricing (drift): a raise from 20p goes no higher than the cheapest seller in game (30p), not
  // to the bait-proof 31p; with a current price it would have gone down to 10p.
  const up = plan(mine(20), book, me, rule(3, { drift: true }));
  assert.deepEqual([up.target, up.reason], [30, "match"]);
  assert.deepEqual(pick(plan(mine(20), book, me, rule(1, { drift: true }))), [10, "median"], "a current price: cut to what it sells for");
  // A cut is still a cut past the dead band only: 32p against 30p is inside it.
  assert.equal(plan(mine(32), book, me, rule(3, { drift: true })).reason, "steady");
  // Sellers under twice the price: nothing changes whatever the price's age.
  const near = [sell(15), sell(16)];
  assert.deepEqual(plan(mine(20), near, me, rule(3)), { ...plan(mine(20), near, me, rule(1)), referenceOld: true });
});

const ctx = (days: number, books: BulkContext["books"], extra: Partial<BulkContext> = {}): BulkContext => ({
  model: modelAt(days), index, orders: [], me, books, minPrice: 1, minShare: 0.5, floors: {}, paused: {}, now: NOW, ...extra,
});

test("priceFor (a new listing): an old daily price doesn't set it when every seller asks far more; a current one does", () => {
  const book = [sell(30), sell(31), sell(40)];
  const fresh = priceFor(ctx(1, {}), part, null, null, book);
  assert.deepEqual([fresh.price, fresh.value], [10, 10]);
  assert.match(fresh.why, /^what it sells for/);
  assert.equal(priceFor(ctx(2, {}), part, null, null, book).price, 10, "exactly 2 days old: still used");
  const old = priceFor(ctx(3, {}), part, null, null, book);
  assert.deepEqual([old.price, old.value], [30, 10], "matched; its worth still says 10p");
  assert.match(old.why, /^cheapest in game/);
  // The floors still hold: your own floor for the listing, and the share of the daily price.
  assert.equal(priceFor(ctx(3, {}, { floors: { "a||": 35 } }), part, null, null, book).price, 35);
  assert.equal(priceFor(ctx(3, {}, { minShare: 4 }), part, null, null, book).price, 40, "share floor: 4 × 10p");
  // Nobody in game: with an old daily price, no price is proposed (never that old median); the
  // player lists it at a price of their own. With a current one (up to 2 days old), the daily
  // median as on main.
  const none = priceFor(ctx(3, {}), part, null, null, [sell(30, "offline")]);
  assert.deepEqual([none.price, none.why], [null, OLD_PRICE_WHY]);
  assert.deepEqual([priceFor(ctx(2, {}), part, null, null, [sell(30, "offline")]).price, priceFor(ctx(0, {}), part, null, null, [sell(30, "offline")]).price], [10, 10]);
  assert.equal(priceFor(ctx(2, {}), part, null, null, [sell(30, "offline")]).why, "nobody in game: the daily median");
});

test("relics under an old file price: the far-above check goes by what sellers on the site ask now, not by nothing", () => {
  // The relic at 4p in a 3-day-old file; two sellers in game at 30p and 31p, ten offline at 3p.
  const book = [...[30, 31].map((p) => ({ ...sell(p), subtype: "intact" })), ...Array.from({ length: 10 }, () => ({ ...sell(3, "offline"), subtype: "intact" }))];
  const old = priceFor(ctx(3, {}), relic, null, "intact", book);
  assert.equal(old.price, 3, "what sellers on the site ask: the same as main gives, and as a relic with no file price");
  assert.match(old.why, /^what sellers on the site ask/);
  assert.equal(priceFor(ctx(1, {}), relic, null, "intact", book).price, 3, "a current file: as on main");
  // The same in plan(), as repricing and the listing form use it (a relic is held to the asks).
  const m = modelAt(3);
  const r: FloorRule = { floor: null, minShare: 0.5, reference: m.relicPrice("Lith K1", "Intact"), referenceOld: dailyReferenceOld(m, relic, NOW, "intact"), capByAsks: true, defaultSubtype: "intact" };
  assert.equal(r.referenceOld, true);
  const relicListing: MyOrder = { ...mine(30), itemId: "r", subtype: "intact" };
  const p = plan(relicListing, book, me, { ...r, drift: true });
  assert.deepEqual([p.target, p.reason, p.askedValue], [3, "median", 3]);
  assert.deepEqual(pick(plan(relicListing, book, me, { ...r, referenceOld: false, drift: true })), [3, "median"], "main's answer");
  // Nobody in game, an old file price: no price, as for anything else. What sellers offline ask is
  // no price to propose (with one or two of them it is the dearer ask: one at 500p would be 500p).
  const offline = book.slice(2);
  assert.deepEqual([priceFor(ctx(3, {}), relic, null, "intact", offline).price, priceFor(ctx(3, {}), relic, null, "intact", offline).why], [null, OLD_PRICE_WHY]);
  assert.equal(priceFor(ctx(3, {}), relic, null, "intact", [{ ...sell(500, "offline"), subtype: "intact" }]).price, null, "one offline seller at 500p: still none");
  assert.equal(priceFor(ctx(3, {}), relic, null, "intact", []).price, null);
});

test("a carried relic price is as old as its own file, not the file it's carried in", () => {
  const carried = (from: string) => buildModel({
    ...bundle(DAYS_OLD[0]),
    prices: { prices: { "Mesa Prime Neuroptics": 10 }, max_rank_prices: {}, carried_relic_prices: { "Lith K1 Relic": [4, from] }, dump_date: DAYS_OLD[0] },
  });
  const tenDays = new Date(NOW - 11 * 86_400_000).toISOString().slice(0, 10);
  assert.equal(carried(tenDays).relicPrice("Lith K1"), 4);
  assert.equal(carried(tenDays).relicPriceDate("Lith K1"), tenDays);
  assert.equal(dailyReferenceOld(carried(tenDays), relic, NOW, "intact"), true, "carried from 10+ days ago: old, in a file dated today");
  assert.equal(dailyReferenceOld(carried(DAYS_OLD[1]), relic, NOW, "intact"), false, "carried from yesterday's file: current");
  assert.equal(dailyReferenceOld(modelAt(0), relic, NOW), false, "today's own price");
  // A carried date that is empty, not a day, or later than the file's: as old as the file it is in, never newer.
  const inOldFile = (from: string) => buildModel({
    ...bundle(DAYS_OLD[3]),
    prices: { prices: {}, max_rank_prices: {}, carried_relic_prices: { "Lith K1 Relic": [4, from] }, dump_date: DAYS_OLD[3] },
  });
  for (const from of ["", "soon", "2026-13-45", DAYS_OLD[0]]) {
    assert.equal(inOldFile(from).relicPriceDate("Lith K1"), DAYS_OLD[3], `carried date ${JSON.stringify(from)}`);
    assert.equal(dailyReferenceOld(inOldFile(from), relic, NOW, "intact"), true);
  }
  assert.equal(inOldFile(DAYS_OLD[3]).relicPriceDate("Lith K1"), DAYS_OLD[3], "its own day, the file's");
});

// Sell spares with nobody in game and an old daily price: the row proposes nothing and Apply sends nothing.
const RHINO = "/Lotus/Powersuits/Rhino/RhinoPrime";
const row = (item_id: string, name: string, quantity: number): InventoryRow => ({ item_id, name, category: "prime_part", quantity, mastered: false, image_name: null, rank: null, max_rank: null });
const rhinoBundle = (dump_date: string): Bundle => ({
  observed_at: 1, relics: [],
  inventory: [row("/R/Bp", "Rhino Prime Blueprint", 2), row("/R/Chassis", "Rhino Prime Chassis Blueprint", 2), row("/R/Helmet", "Rhino Prime Neuroptics Blueprint", 2), row("/R/Systems", "Rhino Prime Systems Blueprint", 2)],
  catalog: [{ uniqueName: RHINO, name: "Rhino Prime", category: "Warframes", masterable: true, isPrime: true, components: ["Blueprint", "Chassis", "Neuroptics", "Systems"].map((n, i) => ({ uniqueName: `/R/${["Bp", "Chassis", "Helmet", "Systems"][i]}`, name: n, ducats: 15, itemCount: 1 })) }],
  prices: { prices: { "Rhino Prime Set": 60 }, max_rank_prices: {}, dump_date },
} as Bundle);
const rhinoSet: MarketItem = { id: "set", slug: "rhino_prime_set", gameRef: RHINO, name: "Rhino Prime Set", maxRank: null, subtypes: null, tags: ["prime", "warframe", "set"] };
const setsOnly: BulkRules = { sets: true, arcanes: false, mods: false, parts: false, partsKeep: 10, other: false, imprints: false, priority: "plat" };
const spares = (days: number, orders: MyOrder[]) => {
  const m = buildModel(rhinoBundle(DAYS_OLD[days]));
  const c: BulkContext = { model: m, index: indexItems([rhinoSet]), orders, me, books: { rhino_prime_set: [sell(70, "offline")] }, minPrice: 10, minShare: 0.5, floors: {}, paused: {}, now: NOW };
  return bulkPlan(c, setsOnly, sellTargets(m, setsOnly, defaultAdvice()));
};

test("Sell spares, nobody in game: an old daily price proposes no price and sends nothing; a current one lists at the median", () => {
  const old = spares(3, []);
  assert.deepEqual(old.filter((a) => a.type !== "skip"), [], "nothing to send");
  const skip = old.find((a) => a.type === "skip" && a.name === "Rhino Prime Set");
  assert.ok(skip && skip.type === "skip" && /too old to propose one: list it yourself/.test(skip.why));
  // A listing you have of it keeps its price: no update, no removal, and the line says it's left.
  const listed: MyOrder = { id: "o1", itemId: "set", type: "sell", platinum: 80, quantity: 2, rank: null, subtype: null, visible: true, updatedAt: null };
  const kept = spares(3, [listed]);
  assert.deepEqual(kept.filter((a) => a.type !== "skip"), []);
  const left = kept.find((a) => a.type === "skip" && a.name === "Rhino Prime Set");
  assert.equal(left?.type === "skip" && left.why, "Nobody in game, and the daily price is too old to propose one: left as you listed it");
  // Current (2 days old): as on main, at the daily median.
  const fresh = spares(2, []).find((a) => a.type === "create");
  assert.equal(fresh?.type === "create" && fresh.platinum, 60);
});

test("deals: a 3-day-old usual price finds no cheap buy, a 1-day-old one does; your price alert still alerts", () => {
  const watch: Watch[] = [{ name: "Mesa Prime Neuroptics", kind: "part", rank: null, why: "the last part of Mesa Prime" }];
  const books = { mesa_prime_neuroptics: [sell(5)] };
  const fresh = findDeals(modelAt(1), index, books, watch, me, NOW);
  assert.deepEqual(fresh.map((d) => [d.price, d.usual]), [[5, 10]]);
  assert.equal(findDeals(modelAt(2), index, books, watch, me, NOW).length, 1, "exactly 2 days old: still used");
  assert.deepEqual(findDeals(modelAt(3), index, books, watch, me, NOW), [], "too old to call anything cheap");
  // The live feed goes by the same rule.
  const bySlug = new Map([["mesa_prime_neuroptics", watch[0]]]);
  const order = { id: "n1", type: "sell", platinum: 5, itemId: "a", user: { id: "u9", ingameName: "ExampleSeller", status: "ingame" } };
  assert.equal(dealFromOrder(modelAt(1), index, order, bySlug, me, NOW)?.usual, 10);
  assert.equal(dealFromOrder(modelAt(3), index, order, bySlug, me, NOW), null);
  // An alert goes by your own price: it still alerts, and the struck price is yours, not the old one.
  const alerts = alertWatches([{ name: "Mesa Prime Neuroptics", rank: null, maxPrice: 6, at: 1 }]);
  assert.deepEqual(findDeals(modelAt(3), index, books, alerts, me, NOW).map((d) => [d.price, d.usual]), [[5, 6]]);
  assert.equal(dealFromOrder(modelAt(3), index, order, new Map([["mesa_prime_neuroptics", alerts[0]]]), me, NOW)?.usual, 6);
});

test("the price banner: days behind, no prices at all, or a date it can't read", () => {
  assert.equal(pricesState(true, DAYS_OLD[0], NOW), null, "current");
  assert.deepEqual(pricesState(true, DAYS_OLD[3], NOW), { behind: 3 });
  assert.deepEqual(pricesState(false, null, NOW), { none: true }, "TennoScope wrote no price file");
  assert.deepEqual(pricesState(false, DAYS_OLD[0], NOW), { none: true }, "an empty one");
  assert.deepEqual(pricesState(true, null, NOW), { undated: true });
  assert.deepEqual(pricesState(true, "2026-12-21T00:00:00Z", NOW), { undated: true }, "another shape");
  assert.deepEqual(pricesState(true, "2026-13-45", NOW), { undated: true }, "not a day");
  // The model says whether it has prices.
  assert.equal(buildModel({ ...bundle(), prices: null }).hasPrices, false);
  assert.equal(buildModel({ ...bundle(), prices: { prices: {} } }).hasPrices, false);
  assert.equal(modelAt(0).hasPrices, true);
});
