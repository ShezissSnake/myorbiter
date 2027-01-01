// Orders: a listing priced far under both what the item usually goes for and the cheapest other
// seller is marked, and an unknown price is said to be unknown. Nothing here reaches warframe.market.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { FAR_TOO_LOW_PLAT, FAR_TOO_LOW_SHARE, farTooLow, followedAsks, goesFor, tooLowTitle, usualPrice, usualWords } from "../src/lib/core/farTooLow";
import { indexItems, plan, referencePrice, saleMarket, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { unchangedWhy } from "../src/lib/core/willSet";
import type { Bundle } from "../src/lib/core/types";

test("far too low: well under both the usual price and the cheapest seller", () => {
  // Rhino Prime Set at 50p: a daily price of 89p, the only other seller asks 115p.
  assert.equal(farTooLow(50, 89, 115), true);
  assert.equal(farTooLow(12, 40, 24), true, "far under both");
  assert.equal(farTooLow(55, 96, 63), false, "near the cheapest seller, whatever the daily price");
  assert.equal(farTooLow(55, 60, 200), false, "near the daily price, whatever one seller asks");
  assert.equal(farTooLow(120, 89, 115), false, "over both");
});

test("far too low: the edges are under 70% and at least 5p, of each price", () => {
  assert.deepEqual([FAR_TOO_LOW_SHARE, FAR_TOO_LOW_PLAT], [0.7, 5]);
  assert.equal(farTooLow(70, 100, 100), false, "70% exactly");
  assert.equal(farTooLow(69, 100, 100), true);
  assert.equal(farTooLow(70, 101, 100), false, "each price has to be far over it");
  assert.equal(farTooLow(2, 3, 3), false, "1p less is no loss worth a warning");
  assert.equal(farTooLow(5, 9, 9), false, "4p under");
  assert.equal(farTooLow(5, 10, 10), true, "5p under");
});

test("far too low: never with a price that isn't known", () => {
  for (const no of [null, undefined, NaN, Infinity, 0]) {
    assert.equal(farTooLow(5, no, 100), false, `usual ${no}`);
    assert.equal(farTooLow(5, 100, no), false, `cheapest ${no}`);
    assert.equal(farTooLow(no as number, 100, 100), false, `price ${no}`);
  }
});

// Noon UTC on 22 Dec: the newest daily figures are the 21st's.
const NOW = Date.parse("2026-12-22T12:00:00Z");
const FRESH = "2026-12-21";
const OLD = "2026-12-18";
const base = { gameRef: null, maxRank: null, subtypes: null, tags: [] as string[] };
const rhino: MarketItem = { ...base, id: "a", slug: "rhino_prime_set", name: "Rhino Prime Set" };
const mod: MarketItem = { ...base, id: "m", slug: "blood_rush", name: "Blood Rush", maxRank: 10 };
const fish: MarketItem = { ...base, id: "f", slug: "mawfish", name: "Mawfish", subtypes: ["small", "large"] };
const ayatan: MarketItem = { ...base, id: "y", slug: "ayatan_anasa", name: "Ayatan Anasa Sculpture" };
const relic: MarketItem = { ...base, id: "r", slug: "lith_k1_relic", name: "Lith K1 Relic", subtypes: ["intact", "radiant"], tags: ["relic"] };
const unpriced: MarketItem = { ...base, id: "u", slug: "new_thing", name: "New Thing" };
const riven: MarketItem = { ...base, id: "v", slug: "rifle_riven_mod_veiled", name: "Rifle Riven Mod (Veiled)", subtypes: ["unrevealed", "revealed"], tags: ["mod"] };
const bundle = (dump_date: string): Bundle => ({
  observed_at: 1, inventory: [], catalog: [], relics: [],
  prices: { prices: { "Rhino Prime Set": 89, "Blood Rush": 14.5, Mawfish: 2, "Ayatan Anasa Sculpture": 10, "Lith K1 Relic": 20, "Rifle Riven Mod (Veiled)": 30 }, max_rank_prices: { "Blood Rush": 60 }, dump_date },
});
const fresh = buildModel(bundle(FRESH));
const old = buildModel(bundle(OLD));
const at = (rank: number | null = null, subtype: string | null = null, extra: Partial<MyOrder> = {}) => ({ rank, subtype, ...extra });

test("the usual price: the daily one, by rank and kind, and not known where there is none", () => {
  assert.deepEqual(usualPrice(fresh, rhino, at(), 200, NOW), { price: 89, from: "daily" });
  assert.deepEqual(usualPrice(fresh, rhino, at(), 10, NOW), { price: 89, from: "daily" }, "what sellers ask isn't what it is");
  assert.deepEqual(usualPrice(fresh, mod, at(0), null, NOW), { price: 14.5, from: "daily" });
  assert.deepEqual(usualPrice(fresh, mod, at(10), null, NOW), { price: 60, from: "daily" });
  const none = { price: null, from: "none" };
  assert.deepEqual(usualPrice(fresh, mod, at(5), 30, NOW), none, "a rank in between has no daily price");
  assert.deepEqual(usualPrice(fresh, fish, at(null, "large"), 30, NOW), none, "nor has another size");
  assert.deepEqual(usualPrice(fresh, fish, at(), 30, NOW), { price: 2, from: "daily" }, "an unnamed one is the first");
  assert.deepEqual(usualPrice(fresh, ayatan, at(null, null, { amberStars: 2, cyanStars: 2 }), 30, NOW), none, "nor a filled sculpture");
  assert.deepEqual(usualPrice(fresh, unpriced, at(), 30, NOW), none);
  assert.deepEqual(usualPrice(old, rhino, at(), 200, NOW), { price: null, from: "old" });
});

test("the usual price of a relic: what it sold for, or what sellers ask when that is less", () => {
  assert.deepEqual(usualPrice(fresh, relic, at(), null, NOW), { price: 20, from: "sold" });
  assert.deepEqual(usualPrice(fresh, relic, at(null, "intact"), 30, NOW), { price: 20, from: "sold" });
  assert.deepEqual(usualPrice(fresh, relic, at(), 4, NOW), { price: 4, from: "asks" });
  assert.deepEqual(usualPrice(fresh, relic, at(null, "radiant"), 30, NOW), { price: null, from: "none" }, "sellers' asks alone don't say what it goes for");
  assert.deepEqual(usualPrice(old, relic, at(), 30, NOW), { price: null, from: "old" });
});

const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true };
let n = 0;
const seller = (platinum: number): BookOrder => ({ id: `s${++n}`, type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, user: { id: `u${n}`, ingameName: `ExampleSeller${n}`, status: "ingame", platform: "pc", crossplay: true } });
const mine = (platinum: number): MyOrder => ({ id: "mine", itemId: "a", type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null });

test("a known usual price is the one repricing goes by", () => {
  for (const [it, asks] of [[rhino, 115], [relic, 4], [relic, 30]] as const) {
    const u = usualPrice(fresh, it, at(), asks, NOW);
    const p = plan(mine(50), [seller(asks)], me, { floor: null, minShare: 0.5, reference: it === relic ? 20 : 89, capByAsks: it === relic, drift: true });
    assert.equal(u.price, p.value, `${it.name}, asks ${asks}`);
  }
});

test("one seller online: the price is marked, and Will set says No market price without calling it fine", () => {
  const p = plan(mine(50), [seller(115)], me, { floor: null, minShare: 0.5, reference: 89, drift: true });
  assert.equal(p.reason, "no-sellers");
  assert.equal(farTooLow(50, usualPrice(fresh, rhino, at(), p.competitor.askLevel, NOW).price, p.competitor.lowest?.platinum), true);
  const none = unchangedWhy(p, 50);
  assert.deepEqual([none.word, none.known], ["no market price", false]);
  // Where the market price is known the word stays green.
  assert.equal(unchangedWhy(plan(mine(50), [seller(50), seller(50)], me, { floor: null, minShare: 0, reference: null, drift: true }), 50).known, true);
});

test("one seller asking over twice the daily price sets nothing: the listing isn't at its value", () => {
  const rule = { floor: null, minShare: 0.5, reference: 85, drift: true };
  const daily = { price: 85, from: "daily" } as const;
  const one = plan(mine(50), [seller(200)], me, rule);
  assert.deepEqual([one.reason, one.change], ["no-sellers", false], "the price stays as it is");
  assert.equal(goesFor(one, daily), null);
  assert.equal(farTooLow(50, 85, one.competitor.lowest?.platinum), true);
  // Two of them: the listing is priced at what it goes for instead.
  const two = plan(mine(50), [seller(200), seller(210)], me, rule);
  assert.deepEqual([two.target, goesFor(two, daily)], [85, 85]);
  assert.equal(goesFor(plan(mine(50), [seller(100), seller(110)], me, rule), daily), null, "sellers near it are followed");
});

// Three online ask 30p to 32p while five who are offline ask 4p, and it's listed at 4p: repricing goes
// by the 4p, but that is only what is asked. (With two online and no sold price, it is never lowered:
// tests/fewSellersNoLowering.test.ts.)
for (const [from, m, subtype, reference] of [["none", fresh, "radiant", null], ["old", old, "intact", 20]] as const) {
  test(`a relic whose sold price is ${from === "none" ? "missing" : "out of date"}: sellers' asks are named as asks, never as what it goes for, nor in green`, () => {
    const of = (platinum: number, status: string): BookOrder => { const s = seller(platinum); return { ...s, subtype, user: { ...s.user, status } }; };
    const book = [of(30, "ingame"), of(31, "ingame"), of(32, "online"), ...[4, 4, 4, 4, 4].map((x) => of(x, "offline"))];
    const planned = (price: number, floor: number | null = null) =>
      plan({ ...mine(price), itemId: "r", subtype }, book, me, { floor, minShare: 0.5, reference, referenceOld: from === "old", capByAsks: true, drift: true });
    const p = planned(4);
    const u = usualPrice(m, relic, at(null, subtype), p.competitor.askLevel, NOW);
    assert.deepEqual([u, p.change, p.competitor.askLevel], [{ price: null, from }, false, 4]);
    assert.equal(goesFor(p, u), null, "not what it goes for");
    assert.equal(followedAsks(p, u), 4);
    const why = unchangedWhy(p, 4, followedAsks(p, u));
    assert.deepEqual([why.word, why.known], ["follows asks", false]);
    assert.match(why.title, /No up-to-date sold price.*sellers on the site ask \(~4p, in game or not\).*30p and up/);
    // The other reasons to leave a price keep their words, not in green either.
    const floored = planned(20, 20);
    assert.deepEqual([floored.reason, unchangedWhy(floored, 20, followedAsks(floored, u)).word, unchangedWhy(floored, 20, followedAsks(floored, u)).known], ["floor", "on its floor", false]);
    // A price it would change goes by the asks too.
    assert.deepEqual([planned(12).target, planned(12).reason, followedAsks(planned(12), u)], [4, "median", 4]);
    // Known, the figure is what it goes for.
    const sold = { price: 4, from: "sold" } as const;
    assert.deepEqual([goesFor(p, sold), followedAsks(p, sold)], [4, null]);
  });
}

test("a veiled riven's listing has the daily price its sale has on Sales, its challenge revealed or not", () => {
  const index = indexItems([riven]);
  for (const subtype of [null, "unrevealed", "revealed"]) {
    const sold = saleMarket(fresh, index, { item: riven.name, rank: null, ...(subtype ? { subtype } : {}) });
    assert.equal(sold, 30, `Sales, ${subtype}`);
    assert.equal(usualPrice(fresh, riven, at(null, subtype), null, NOW).price, sold, `Orders, ${subtype}`);
  }
  // Another item's second variant has none on either page, as before.
  assert.equal(saleMarket(fresh, indexItems([fish]), { item: fish.name, rank: null, subtype: "large" }), null);
  assert.equal(usualPrice(fresh, fish, at(null, "large"), null, NOW).price, null);
  // Out of date, neither has one, as with any other daily price.
  for (const subtype of [null, "unrevealed", "revealed"]) assert.deepEqual([usualPrice(old, riven, at(null, subtype), null, NOW).price, usualPrice(old, riven, at(null, subtype), null, NOW).from], [null, "old"], `${subtype}`);
});

test("a revealed riven's daily price is shown only: its floor and what Reprice sets stay as they were, and the row says so", () => {
  // The floors' own price for it, as before: none for a revealed one.
  assert.equal(referencePrice(fresh, riven, null, "revealed"), null);
  assert.equal(referencePrice(fresh, riven, null, "unrevealed"), 30);
  assert.match(readFileSync("src/lib/marketStore.svelte.ts", "utf8"), /reference: hasStars\(o\) \? null : referencePrice\(m, it, o\.rank, o\.subtype \?\? def\),/, "the floor rule reads that one");
  const def = riven.subtypes![0];
  const planned = (subtype: string, price: number, asks: number[]) =>
    plan({ ...mine(price), itemId: "v", subtype }, asks.map((x) => ({ ...seller(x), subtype })), me, { floor: null, minShare: 0.5, reference: referencePrice(fresh, riven, null, subtype), defaultSubtype: def, drift: true });
  // Sellers at 8p, 9p and 10p: a revealed one follows them down, with no floor from the 30p; an unrevealed one is held at half of it.
  const low = planned("revealed", 20, [8, 9, 10]);
  assert.deepEqual([low.value, low.floor, low.target, low.reason], [null, 1, 9, "match"]);
  const held = planned("unrevealed", 20, [8, 9, 10]);
  assert.deepEqual([held.value, held.floor, held.target, held.reason], [30, 15, 15, "floor"]);
  // With two sellers, and no daily price repricing goes by, it isn't lowered; the words hold beside the 30p the row shows.
  const two = planned("revealed", 20, [8, 9]);
  assert.deepEqual([two.change, two.target, two.reason], [false, 20, "few-sellers"]);
  assert.match(unchangedWhy(two, 20, followedAsks(two, usualPrice(fresh, riven, at(null, "revealed"), null, NOW))).title, /^No daily price to go by for it .*fewer than three sellers online or in game/);
  assert.equal(planned("unrevealed", 20, [8, 9]).target, 15, "an unrevealed one goes by the 30p: lowered to half of it");
  // Sellers at 100p and 110p, over twice the 30p: an unrevealed one is priced at it, a revealed one never.
  const high = planned("revealed", 20, [100, 110]);
  assert.deepEqual([high.value, high.target, high.reason], [null, 100, "match"]);
  assert.deepEqual([planned("unrevealed", 20, [100, 110]).target, planned("unrevealed", 20, [100, 110]).reason], [30, "median"]);
  // The row: the price, marked as one no floor or price goes by; the lines that speak of a price followed stay silent.
  const shown = usualPrice(fresh, riven, at(null, "revealed"), null, NOW);
  assert.deepEqual(shown, { price: 30, from: "daily", shownOnly: true });
  for (const p of [low, high]) assert.deepEqual([goesFor(p, shown), followedAsks(p, shown)], [null, null]);
  const said = usualWords(shown, fresh, riven);
  // Said in the row itself, not on hover only: the page's Floor line holds listings to a share of the daily price.
  assert.equal(said.word, "daily price 30p, no floor from it");
  assert.match(said.title, /\. A veiled riven has one daily price, whether its challenge is revealed or not\. This listing is of a revealed one: Reprice and the floor that is a share of the daily price don't go by it, only the mark on a price far too low does$/);
  // An unrevealed one's is the price repricing goes by: its words are as they were, like any other item's.
  for (const subtype of [null, "unrevealed"]) {
    const u = usualPrice(fresh, riven, at(null, subtype), null, NOW);
    assert.deepEqual(u, { price: 30, from: "daily" }, `${subtype}`);
    assert.equal(usualWords(u, fresh, riven).word, "daily price 30p");
    assert.doesNotMatch(usualWords(u, fresh, riven).title, /revealed/);
  }
  assert.doesNotMatch(usualWords(usualPrice(fresh, rhino, at(), null, NOW), fresh, rhino).title, /veiled|revealed/);
  // The Guide's line on following the daily price leaves it out too.
  assert.match(readFileSync("src/lib/tabs/Guide.svelte", "utf8"), /when everyone in game asks more than twice the daily price, it's priced at that [^.]*\. A revealed veiled riven's daily price is only shown: its listing follows the sellers \(down only when three or more are online or in game\), with no floor from it\./);
  // The mark goes by it, and changes no price.
  assert.equal(farTooLow(5, shown.price, 20), true);
  assert.match(tooLowTitle(5, shown, 20), /its daily price is 30p.*changes no price/);
});

test("with the daily prices out of date, a revealed riven's row still says no floor comes from its own", () => {
  // Floors keep using an old daily price: an unrevealed one is held at half of its 30p, a revealed one follows the sellers down.
  const planned = (subtype: string) =>
    plan({ ...mine(20), itemId: "v", subtype }, [8, 9, 10].map((x) => ({ ...seller(x), subtype })), me, { floor: 3, minShare: 0.5, reference: referencePrice(old, riven, null, subtype), referenceOld: true, defaultSubtype: riven.subtypes![0], drift: true });
  assert.deepEqual([planned("unrevealed").floor, planned("unrevealed").target], [15, 15]);
  assert.deepEqual([planned("revealed").floor, planned("revealed").target], [3, 9]);
  const shown = usualPrice(old, riven, at(null, "revealed"), null, NOW);
  assert.deepEqual(shown, { price: null, from: "old", shownOnly: true });
  const said = usualWords(shown, old, riven);
  assert.equal(said.word, "daily price out of date, no floor from it");
  assert.match(said.title, /more than two days old, so a price of yours that is far too low isn't marked\. A veiled riven has one daily price, whether its challenge is revealed or not\. This listing is of a revealed one: Reprice and the floor that is a share of the daily price don't go by it$/);
  // An unrevealed one, any other item and a relic do have a floor from an old price: their words are as they were.
  for (const [it, subtype, word] of [[riven, null, "daily price out of date"], [riven, "unrevealed", "daily price out of date"], [rhino, null, "daily price out of date"], [relic, "intact", "sold price out of date"]] as const) {
    const u = usualPrice(old, it, at(null, subtype), null, NOW);
    assert.deepEqual(u, { price: null, from: "old" }, `${it.name}, ${subtype}`);
    assert.equal(usualWords(u, old, it).word, word);
    assert.doesNotMatch(usualWords(u, old, it).title, /revealed|floor/);
  }
});

test("the row says what the price is, or that it isn't known", () => {
  const words = (m: typeof fresh, it: MarketItem, o: ReturnType<typeof at>, asks: number | null = null) => usualWords(usualPrice(m, it, o, asks, NOW), m, it);
  assert.equal(words(fresh, rhino, at()).word, "daily price 89p");
  assert.match(words(fresh, rhino, at()).title, /daily price|what sellers ask/i);
  assert.equal(words(fresh, relic, at()).word, "sold for 20p");
  assert.equal(words(fresh, relic, at(), 4).word, "sellers ask 4p");
  assert.equal(words(fresh, unpriced, at()).word, "no daily price");
  assert.equal(words(fresh, relic, at(null, "radiant")).word, "no sold price");
  assert.equal(words(old, rhino, at()).word, "daily price out of date");
  assert.equal(words(old, relic, at()).word, "sold price out of date");
  for (const w of [words(fresh, unpriced, at()), words(old, rhino, at())]) assert.match(w.title, /isn't marked/);
});

test("the mark names both prices it is far under, each for what it is", () => {
  const said = tooLowTitle(50, { price: 89, from: "daily" }, 115);
  assert.match(said, /you ask 50p, while its daily price is 89p and the cheapest other seller online or in game asks 115p/);
  assert.match(said, /changes no price/);
  assert.match(tooLowTitle(5, { price: 20, from: "sold" }, 30), /it sold for 20p lately/);
  assert.match(tooLowTitle(5, { price: 12, from: "asks" }, 30), /sellers on the site ask 12p/);
});

test("Orders marks and counts by that one rule, over the listings buyers see", () => {
  const orders = readFileSync("src/lib/tabs/Orders.svelte", "utf8");
  assert.equal([...orders.matchAll(/farTooLow\(/g)].length, 1, "the rule is asked in one place");
  assert.match(orders, /const tooLow = \$derived\(new Set\(orders\.filter\(\(o\) => isShown\(o\) && farTooLow\(/);
  assert.match(orders, /tooLow\.has\(o\.id\)/, "a row's mark");
  assert.match(orders, /\{#if tooLow\.size\}/, "the count under Undercut");
  assert.match(orders, /\{#if !\(p && goesFor\(p, usual\) != null\)\}/, "the unknown price's words stay unless the line above says what it goes for");
  assert.doesNotMatch(orders, /goesFor\(p\)/, "never asked without the usual price");
  assert.match(orders, /class:ok=\{u\.known\}/, "green only where the price is known");
});
