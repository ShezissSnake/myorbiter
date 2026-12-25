// A Prime part whose price isn't known is said to have none: it is never weighed as 0 platinum on
// the reward screen (another card would get "Take this" over it), nor advised for ducats on Prime
// parts and Home (a Ducat Kiosk's trade can't be undone).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import * as pick from "../src/lib/core/pick";
import * as notice from "../src/lib/core/rewardNotice";
import * as worth from "../src/lib/core/worthSelling";
import { sellTargets, type BulkRules } from "../src/lib/core/bulk";
import { partRows, type PartRow } from "../src/lib/core/views";
import { defaultAdvice } from "../src/lib/backend";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const { bestCard, defaultPickWeights, scoreCards } = pick;
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const RHINO = "/Lotus/Powersuits/Rhino/RhinoPrime";
const BOAR = "/Lotus/Weapons/Tenno/Shotgun/BoarPrime";
const RHINO_DONE = inv(RHINO, "Rhino Prime", "frame", 0, { mastered: true });
const BOAR_DONE = inv(BOAR, "Boar Prime", "weapon", 0, { mastered: true });
/** Rhino Prime Blueprint (100 ducats) has no price unless `prices` gives one. */
const model = (inventory: InventoryRow[], prices: Record<string, number | null> | null = {}) =>
  buildModel({
    observed_at: 1_700_000_000,
    inventory,
    catalog: [
      { uniqueName: RHINO, name: "Rhino Prime", category: "Warframes", masterable: true, isPrime: true, components: [
        { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100, itemCount: 1 },
        { uniqueName: "/R/Chassis", name: "Chassis", ducats: 15, itemCount: 1 },
        { uniqueName: "/R/Helmet", name: "Neuroptics", ducats: 15, itemCount: 1 },
        { uniqueName: "/R/Systems", name: "Systems", ducats: 45, itemCount: 1 },
      ] },
      { uniqueName: BOAR, name: "Boar Prime", category: "Primary", masterable: true, isPrime: true, components: [
        { uniqueName: "/B/Bp", name: "Blueprint", ducats: 15, itemCount: 1 },
        { uniqueName: "/B/Barrel", name: "Barrel", ducats: 15, itemCount: 1 },
        { uniqueName: "/B/Receiver", name: "Receiver", ducats: 45, itemCount: 1 },
        { uniqueName: "/B/Stock", name: "Stock", ducats: 100, itemCount: 1 },
      ] },
    ],
    relics: [],
    prices: prices && { prices: { "Rhino Prime Blueprint": null, "Boar Prime Barrel": 15, "Boar Prime Blueprint": 3, "Boar Prime Receiver": 5, "Boar Prime Stock": 40, ...prices }, max_rank_prices: {} },
  } as Bundle);
const X = "Rhino Prime Blueprint";
const Y = "Boar Prime Barrel";
const both = [RHINO_DONE, BOAR_DONE];

// ------------------------------------------------------------------ the reward screen

test("a Prime part with no known price could be the best card: no other card is named over it", () => {
  const m = model(both);
  assert.equal(bestCard(scoreCards(m, [X, Y])), null);
  assert.equal(bestCard(scoreCards(m, [Y, X])), null, "whatever its place");
  assert.equal(bestCard(scoreCards(m, [X, "Forma Blueprint"])), null, "nor a Forma, at your own value for it");
  // Its price known, live or from the daily file, the pick is back.
  assert.equal(bestCard(scoreCards(m, [X, Y], undefined, { [X]: 2 })), 1);
  assert.equal(bestCard(scoreCards(model(both, { [X]: 90 }), [X, Y])), 0);
});

test("with no price for any card, the most ducats isn't named the card to take", () => {
  assert.equal(bestCard(scoreCards(model(both, null), [Y, X, "Boar Prime Receiver"])), null);
});

test("a Prime part too new for the catalog has no known price either", () => {
  assert.equal(bestCard(scoreCards(model(both), ["Akstiletto Prime Receiver", Y])), null);
});

test("a card that comes first whatever the unknown price is, is still the one to take", () => {
  // The unpriced card itself: needed, against a 3p part that isn't.
  const needed = scoreCards(model([BOAR_DONE]), ["Boar Prime Blueprint", X]);
  assert.equal(needed[1].needed, true);
  assert.equal(bestCard(needed), 1);
  // Another card, on need, when need is weighed over platinum.
  const w = { plat: 2, needed: 8, ducats: 2, set: 1, forma: 3 };
  assert.equal(bestCard(scoreCards(model([RHINO_DONE]), [X, Y], w)), 1);
  // Platinum not weighed at all: ducats alone say, whichever card has no price.
  const ducats = { plat: 0, needed: 0, ducats: 1, set: 0, forma: 3 };
  assert.equal(bestCard(scoreCards(model(both), [X, Y], ducats)), 0);
  assert.equal(bestCard(scoreCards(model(both, { "Rhino Prime Chassis Blueprint": null }), ["Rhino Prime Chassis Blueprint", "Boar Prime Stock"], ducats)), 1);
  // Two copies of the one unpriced part are worth the same: either will do.
  assert.equal(bestCard(scoreCards(model(both), [X, X])), 0);
});

test("the unknown price can decide between two other cards too: then none is named", () => {
  // Need over platinum, just. The Stock (40p, 100 ducats) leads the needed Neuroptics (5p) unless
  // the Barrel, unpriced here, sells for far more than 40p and makes 40p small change.
  const w = { plat: 4, needed: 5, ducats: 2, set: 0, forma: 3 };
  const names = ["Boar Prime Stock", "Rhino Prime Neuroptics Blueprint", Y];
  const at = (barrel: number | null) => bestCard(scoreCards(model([BOAR_DONE], { "Rhino Prime Neuroptics Blueprint": 5, [Y]: barrel }), names, w));
  assert.equal(at(1), 0);
  assert.equal(at(400), 1);
  assert.equal(at(null), null);
});

test("what isn't sold on warframe.market doesn't stop the pick: Kuva, a Forma valued at 0", () => {
  const m = model(both);
  assert.equal(bestCard(scoreCards(m, ["1200X Kuva", Y])), 1);
  assert.equal(bestCard(scoreCards(m, ["Forma Blueprint", Y], { ...defaultPickWeights(), forma: 0 })), 1);
});

test("the card's reasons, which the overlay shows too, say its price isn't known", () => {
  const [x, y, forma] = scoreCards(model(both), [X, Y, "Forma Blueprint"], { ...defaultPickWeights(), forma: 0 });
  assert.deepEqual(x.reasons, ["100 ducats", "price not known"]);
  assert.deepEqual(y.reasons, ["15p", "15 ducats"]);
  assert.deepEqual(forma.reasons, [], "a Forma isn't sold: nothing unknown about it");
});

test("the page and the pop-up name the card with no known price", () => {
  const none = scoreCards(model(both), [X, Y]);
  assert.equal(notice.pickLine(none, bestCard(none)), "no pick: Rhino Prime Blueprint has no known price and could be worth the most");
  const w = { plat: 2, needed: 8, ducats: 2, set: 1, forma: 3 };
  const picked = scoreCards(model([RHINO_DONE]), [X, Y], w);
  assert.equal(notice.pickLine(picked, bestCard(picked)), "the same pick is marked on its overlay, the best whatever Rhino Prime Blueprint sells for (its price isn't known)");
  assert.equal(notice.rewardNotice(picked, 1).body, "15p, needed for Boar Prime, 15 ducats (best of the two cards). Rhino Prime Blueprint has no known price");
  const two = scoreCards(model(both, null), [X, Y, X]);
  assert.equal(notice.pickLine(two, bestCard(two)), "no pick: Rhino Prime Blueprint and Boar Prime Barrel have no known price and could be worth the most");
  // As before with every price known, or nothing to choose.
  const priced = scoreCards(model(both), [Y, "Boar Prime Stock"]);
  assert.equal(notice.pickLine(priced, bestCard(priced)), "the same pick is marked on its overlay");
  const kuva = scoreCards(model(both), ["1200X Kuva"]);
  assert.equal(notice.pickLine(kuva, bestCard(kuva)), "nothing here has a price or a score, so no pick");
});

test("a card with no price says \"Not traded\" only of a Forma, which can't be", () => {
  const [x, forma, kuva] = scoreCards(model(both), [X, "Forma Blueprint", "1200X Kuva"], { ...defaultPickWeights(), forma: 0 });
  assert.deepEqual(pick.noPriceWords(forma), { word: "no price", title: "Not traded on warframe.market" });
  assert.deepEqual(pick.noPriceWords(x), { word: "price not known", title: "Its price isn't known: not in the daily prices, and TennoScope's overlay gave none" });
  assert.deepEqual(pick.noPriceWords(kuva), pick.noPriceWords(x));
  const page = src("lib/tabs/InMission.svelte");
  assert.doesNotMatch(page, /Not traded on warframe\.market/, "the words come from noPriceWords");
  assert.match(page, /noPriceWords\(c\)/);
  assert.match(page, /pickLine\(onScreen, pick\)/);
});

// ------------------------------------------------------------------ Prime parts and Home

const advice = defaultAdvice(); // 0.1p a ducat, 5p a trade at least
const part = (name: string, x: Partial<PartRow>): PartRow => ({ name, keep: 0, forSet: 0, spare: 2, inSets: 0, price: 20, ducats: 45, tradesPerDay: 10, ...x }) as PartRow;

test("Spares for ducats leaves out a spare part with no known price", () => {
  const rows = [part("Cheap", { price: 2, ducats: 100 }), part("Unknown", { price: null, ducats: 100 }), part("Unknown, some in sets", { price: null, spare: 3, inSets: 1 })];
  assert.deepEqual(worth.partsForDucats(rows, advice), [{ name: "Cheap", copies: 2, ducats: 200 }]);
  assert.equal(worth.unpricedSpares(rows), 4, "said beside the total: the loose copies left out");
});

test("with no price file at all, no spare part counts for ducats and none gets a verdict", () => {
  const held = [RHINO_DONE, inv("/R/Bp", X, "prime_part", 3), inv("/R/Systems", "Rhino Prime Systems Blueprint", "prime_part", 1)];
  const m = model(held, null);
  assert.equal(m.hasPrices, false);
  const rows = partRows(m);
  assert.equal(rows.length, 2);
  assert.deepEqual(worth.partsForDucats(rows, advice), []);
  assert.deepEqual(rows.map((r) => worth.bestAs(r, advice, m.hasPrices)), ["Unknown", "Unknown"]);
  // A whole set isn't said to sell best as one either; what you still need to build is kept, a price or not.
  assert.equal(worth.bestAs(part("In a set", { price: null, inSets: 2 }), advice, false), "Unknown");
  assert.equal(worth.bestAs(part("To build", { price: null, keep: 1, spare: 0 }), advice, false), "Keep");
});

test("Best as: a spare part with no known price is neither Sell nor Ducats", () => {
  const as = (x: Partial<PartRow>) => worth.bestAs(part("P", x), advice, true);
  assert.equal(as({ price: null }), "Unknown");
  assert.equal(as({}), "Sell");
  assert.equal(as({ price: 2, ducats: 100 }), "Ducats");
  assert.equal(as({ inSets: 1 }), "Set");
  assert.equal(as({ inSets: 1, price: null }), "Set", "the set has its own price");
  assert.equal(as({ spare: 0, keep: 1 }), "Keep");
  assert.equal(as({ spare: 0, keep: 1, forSet: 1 }), "Save");
  const page = src("lib/tabs/Parts.svelte");
  assert.match(page, /bestAs\(r, advice, model\.hasPrices\)/);
  assert.doesNotMatch(page, /\bdecide\(/, "the page has no rule of its own");
});

test("Sell spares still holds back a part with no known price, and leaves a listing of it alone", () => {
  const rules: BulkRules = { sets: false, arcanes: false, mods: false, parts: true, partsKeep: 0, other: false, imprints: false, priority: "plat" };
  const targets = sellTargets(model([RHINO_DONE, inv("/R/Bp", X, "prime_part", 3)]), rules, advice);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].hold?.takeDown, false);
  assert.equal(targets[0].rule, "prime.ducats");
});
