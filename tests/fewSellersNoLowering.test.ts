// With no daily price for a listing and fewer than three sellers online or in game, repricing never
// lowers its price: the second-cheapest of two is one seller's price, not a market's
// (core/market.ts › plan). A pass on the timer leaves it, Reprice leaves it out and Orders says
// why, and a price typed on Orders still goes. A part sold both built and as a blueprint has no
// daily price for the built one: the price file keeps one figure per item, the cheaper variant's
// (referencePrice); that figure still holds the built one's share floor where it did (priceAtLeast).
// Every market call is replaced; the items, prices and names are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { h, me, mkt, noPrices, order, seller, settings, timedPass, logText } from "./support/pass";
import { AUTO_LIMITS, AUTO_LIMITS_CONSOLE } from "../src/lib/core/approved";
import { DRIFT } from "../src/lib/core/drift";
import { plan, priceAtLeast, referencePrice, saleMedian, indexItems, type BookOrder, type FloorRule, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { unchangedWhy } from "../src/lib/core/willSet";
import { farTooLow, followedAsks, goesFor, tooLowTitle, underHalfDaily, usualPrice, usualWords } from "../src/lib/core/farTooLow";
import { bulkPlan, defaultBulkRules, priceFor, sellTargets, type BulkContext } from "../src/lib/core/bulk";
import { buildModel, type Model } from "../src/lib/core/model";
import { eachPrice, inventoryValue, spareRows } from "../src/lib/core/spares";
import { inventoryRows } from "../src/lib/core/views";
import { defaultAdvice, market } from "../src/lib/backend";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const listing = (platinum: number): MyOrder => ({ id: "a", itemId: "it", type: "sell", platinum, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null });
const away = (platinum: number, status: string): BookOrder => ({ ...seller(platinum), user: { ...seller(platinum).user, status } });
/** Repricing's rule for a listing with no daily price: only the 1p minimum under it. */
const unpriced: FloorRule = { floor: null, minShare: 0, reference: null, min: 1, drift: true };

/** Prices checked, then Reprice pressed, as on Orders. The log is left with what Reprice says: the check says much the same. */
async function byHand(s = settings({}), m: Model = noPrices) {
  mkt.books = {};
  await mkt.reprice(m, s, false);
  mkt.log = [];
  return mkt.reprice(m, s, true);
}

// ------------------------------------------------------------------ the rule

test("no daily price and two sellers: the price is not lowered to theirs", () => {
  assert.equal(DRIFT.sellersForMarket, 3, "the words say three");
  const p = plan(listing(30), [seller(5), seller(6)], me, unpriced);
  assert.deepEqual([p.change, p.target, p.reason], [false, 30, "few-sellers"]);
  assert.equal(p.competitor.price, 6, "where the two sellers are is still told");
  // A daily price of 0p, or one that is no number, is none.
  for (const reference of [0, NaN]) assert.equal(plan(listing(30), [seller(5), seller(6)], me, { ...unpriced, reference }).reason, "few-sellers");
  // One of three offline: two can be reached, as few as before.
  const q = plan(listing(30), [seller(5), away(6, "online"), away(7, "offline")], me, unpriced);
  assert.deepEqual([q.change, q.target, q.reason], [false, 30, "few-sellers"]);
});

test("a third seller, or a daily price, and the price follows as before", () => {
  const three = plan(listing(30), [seller(5), seller(6), seller(7)], me, unpriced);
  assert.deepEqual([three.change, three.target, three.reason], [true, 6, "match"]);
  const priced = plan(listing(30), [seller(5), seller(6)], me, { ...unpriced, reference: 6 });
  assert.deepEqual([priced.change, priced.target, priced.reason], [true, 6, "match"]);
});

test("with two sellers and no daily price a raise still goes, and so does a lift to a floor", () => {
  const raise = plan(listing(10), [seller(20), seller(25)], me, unpriced);
  assert.deepEqual([raise.change, raise.target], [true, 20]);
  const lift = plan(listing(3), [seller(1), seller(2)], me, { ...unpriced, min: 10 });
  assert.deepEqual([lift.change, lift.target, lift.reason], [true, 10, "floor"]);
});

test("a floor under the price is no price to lower it to either", () => {
  const p = plan(listing(30), [seller(5), seller(6)], me, { ...unpriced, floor: 20 });
  assert.deepEqual([p.change, p.target, p.reason], [false, 30, "few-sellers"]);
  assert.equal(p.floor, 20);
});

test("a price within the dead band of the two sellers is left for that reason, as before", () => {
  const p = plan(listing(30), [seller(28), seller(29)], me, unpriced);
  assert.deepEqual([p.change, p.target, p.reason], [false, 30, "steady"]);
  const at = plan(listing(30), [seller(29), seller(30)], me, unpriced);
  assert.deepEqual([at.change, at.reason], [false, "already"]);
});

test("a relic with no sold price and two sellers isn't lowered to what sellers on the site ask", () => {
  // Two in game at 30p and 32p, three offline at 3p: with a sold price unknown, the asks stood in for it.
  const book = [seller(30), seller(32), away(3, "offline"), away(3, "offline"), away(3, "offline")];
  const p = plan(listing(30), book, me, { ...unpriced, capByAsks: true });
  assert.deepEqual([p.change, p.target, p.reason], [false, 30, "few-sellers"]);
  // Orders doesn't say Reprice goes by those asks: it doesn't.
  assert.equal(followedAsks(p, { price: null, from: "none" }), null);
  // What it sold for is known: every seller in game asks more than twice it, and it goes there as before.
  const sold = plan(listing(30), book, me, { ...unpriced, capByAsks: true, reference: 4 });
  assert.deepEqual([sold.change, sold.target, sold.reason], [true, 3, "median"]);
});

test("a new listing's first price is not held: the rule is repricing's", () => {
  const p = plan({ ...listing(0), id: "" }, [seller(5), seller(6)], me, { ...unpriced, drift: false });
  assert.deepEqual([p.change, p.target], [true, 5]);
});

// ------------------------------------------------------------------ the pass

test("on the timer: a 30p listing with no daily price stays at 30p under two sellers at 5p and 6p", async () => {
  h.mine = [order(30)];
  h.book = [seller(5), seller(6)];
  await timedPass(settings({ "it||": 30 }));
  assert.deepEqual(h.sent, [], logText());
  // A third seller makes a market: then the pass goes as far as it may by itself, 70% of the price set.
  h.book = [seller(5), seller(6), seller(7)];
  await timedPass(settings({ "it||": 30 }));
  assert.deepEqual(h.sent, [["a", 21]], logText());
});

test("Reprice leaves it out, and the log says why", async () => {
  h.mine = [order(30)];
  h.book = [seller(5), seller(6)];
  const r = await byHand();
  assert.deepEqual(h.sent, [], logText());
  assert.equal(r?.changed, 0);
  assert.match(logText(), /Prices checked: nothing to change; 1 listing is kept at its price: no daily price to go by for it, and fewer than three sellers online or in game/);
  assert.doesNotMatch(logText(), /already matches|every listing matches/);
  // With three sellers Reprice takes it to the second-cheapest, as before.
  h.book = [seller(5), seller(6), seller(7)];
  await byHand();
  assert.deepEqual(h.sent, [["a", 6]], logText());
});

test("Reprice that changes another listing still says why this one was left", async () => {
  // "b" is under the 10p minimum: Reprice raises it, and leaves "a".
  h.mine = [order(30), order(5, "b")];
  h.book = [seller(5), seller(6)];
  const r = await byHand(settings({}, { minPrice: 10 }));
  assert.deepEqual(h.sent, [["b", 10]], logText());
  assert.deepEqual([r?.changed, r?.unpriced], [1, 1], "and the button doesn't say all match");
  assert.match(logText(), /1 listing is kept at its price: no daily price to go by for it, and fewer than three sellers online or in game/);
});

test("a check with another listing's order book unread still says why this one was left", async () => {
  const other: MarketItem = { ...h.it, id: "other", slug: "other", gameRef: "/other", name: "Other" };
  market.items = async () => [h.it, other];
  market.book = (async (slug: string) => {
    if (slug === "other") throw new Error("503 Service Unavailable");
    return structuredClone(h.book);
  }) as never;
  h.mine = [order(30), order(30, "b", { itemId: "other" })];
  const check = async () => {
    mkt.books = {};
    mkt.log = [];
    return mkt.reprice(noPrices, settings({}), false);
  };
  h.book = [seller(5), seller(6)];
  const r = await check();
  assert.deepEqual([r?.failed, r?.off, r?.unpriced], [1, 0, 1]);
  assert.match(logText(), /Prices checked for 1 listing: nothing to change; 1 listing is kept at its price: no daily price to go by for it, and fewer than three sellers online or in game/);
  assert.doesNotMatch(logText(), /none off the market price/, "the sellers are at 6p, the listing at 30p");
  // The one read is at the market price: said as before.
  h.book = [seller(30), seller(30), seller(30)];
  await check();
  assert.match(logText(), /Prices checked for 1 listing: none off the market price/);
  assert.deepEqual(h.sent, []);
});

test("Orders' Will set says why, and that a price can still be typed", () => {
  const p = plan(listing(30), [seller(5), seller(6)], me, unpriced);
  const u = unchangedWhy(p, 30);
  assert.equal(u.word, "too few sellers");
  assert.equal(u.known, false, "not shown as a price that is fine");
  assert.match(u.title, /No daily price to go by for it \(for a relic, no sold price\), and fewer than three sellers online or in game/);
  assert.match(u.title, /Reprice doesn't lower it from 30p/);
  assert.match(u.title, /type a price/);
});

test("Settings, Orders and the Guide say so, on a console too", () => {
  for (const s of [AUTO_LIMITS, AUTO_LIMITS_CONSOLE]) assert.match(s, /With no daily price to go by for a listing \(for a relic, no sold price\) and fewer than three sellers online or in game, neither it nor Reprice lowers the price: type one to go lower\./);
});

test("a price typed on Orders still goes under the two sellers", async () => {
  h.mine = [order(30)];
  h.book = [seller(5), seller(6)];
  const s = settings({ "it||": 30 });
  mkt.rules = s;
  await byHand(s);
  assert.deepEqual(h.sent, []);
  assert.equal(await mkt.update(mkt.orders[0], { platinum: 6 }), true, logText());
  assert.deepEqual(h.sent, [["a", 6]]);
});

// ------------------------------------------------------------------ built, or its blueprint

const priced = (p: number) => ({ ...noPrices, price: () => p, priceDate: "2026-11-08" }) as unknown as Model;
const price5 = priced(5);
const part = (subtypes: string[]): MarketItem => ({ id: "it", slug: "it", gameRef: "/Example/PartBlueprint", name: "Example Lower Limb Blueprint", maxRank: null, subtypes, tags: ["weapon", "component"] });

test("the daily price of a part sold built and as a blueprint is never the built one's", () => {
  for (const subtypes of [["crafted", "blueprint"], ["blueprint", "crafted"]]) {
    assert.equal(referencePrice(price5, part(subtypes), null, "crafted"), null, `${subtypes}: built`);
  }
  // Listed with no variant named, it is the item's first: the built one here.
  assert.equal(referencePrice(price5, part(["crafted", "blueprint"]), null), null);
  // The blueprint keeps the daily price where it had it, and gets none where it had none.
  assert.equal(referencePrice(price5, part(["blueprint", "crafted"]), null, "blueprint"), 5);
  assert.equal(referencePrice(price5, part(["blueprint", "crafted"]), null), 5);
  assert.equal(referencePrice(price5, part(["crafted", "blueprint"]), null, "blueprint"), null);
  // Other variants are read as before: the first has the daily price.
  const mod: MarketItem = { ...part(["regular", "atragraph"]), name: "Example Mod", tags: ["mod"] };
  assert.equal(referencePrice(price5, mod, null, "regular"), 5);
  assert.equal(referencePrice(price5, mod, null, "atragraph"), null);
});

test("a built part's sale has no blueprint's daily price beside it", () => {
  const it = part(["crafted", "blueprint"]);
  const m = { ...price5, catalogByUnique: new Map() } as unknown as Model;
  assert.equal(saleMedian(m, indexItems([it]), { item: it.name, rank: null, subtype: "crafted" }), null);
});

const NOON = Date.parse("2026-11-08T12:00:00Z");
const builtCopy = { rank: null, subtype: "crafted" };

test("Orders' usual price for a built part is what it goes for at least, never called its daily price", () => {
  const it = part(["crafted", "blueprint"]);
  const u = usualPrice(price5, it, builtCopy, null, NOON);
  assert.deepEqual(u, { price: 5, from: "least" });
  const w = usualWords(u, price5, it);
  assert.equal(w.word, "at least 5p");
  assert.match(w.title, /one daily price for it built and as a blueprint, the cheaper of the two/);
  // Repricing doesn't go by it, so no row says it is at its value.
  const p = plan(listing(30), [seller(30), seller(31), seller(32)], me, { ...unpriced, atLeast: 5 });
  assert.deepEqual([goesFor(p, u), followedAsks(p, u)], [null, null]);
  // Too old, it says nothing; with the blueprint listed first, the built one has none, as before.
  assert.deepEqual(usualPrice(price5, it, builtCopy, null, NOON + 5 * 86_400_000), { price: null, from: "old" });
  assert.deepEqual(usualPrice(price5, part(["blueprint", "crafted"]), builtCopy, null, NOON), { price: null, from: "none" });
});

test("a built part far under even the item's one figure is still marked too low, and the listing form still warns", () => {
  const it = part(["crafted", "blueprint"]);
  const price40 = priced(40);
  const u = usualPrice(price40, it, builtCopy, null, NOON);
  // Listed at 10p, the figure is 40p, and built ones sell from 45p.
  assert.equal(farTooLow(10, u.price, 45), true);
  assert.match(tooLowTitle(10, u, 45), /you ask 10p, while it goes for at least 40p \(built or as a blueprint\) and the cheapest other seller online or in game asks 45p/);
  // The form: under half of it, whatever the floor share is.
  assert.equal(underHalfDaily(price40, it, null, "crafted", 19), true);
  assert.equal(underHalfDaily(price40, it, null, "crafted", 20), false);
  // Anything else goes by its own daily price, or has none.
  assert.equal(underHalfDaily(price40, part(["blueprint", "crafted"]), null, "blueprint", 19), true);
  assert.equal(underHalfDaily(price40, part(["blueprint", "crafted"]), null, "crafted", 19), false);
  assert.match(readFileSync("src/lib/ui/ListDialog.svelte", "utf8"), /const low = \$derived\(.*underHalfDaily\(/);
});

for (const subtypes of [["crafted", "blueprint"], ["blueprint", "crafted"]])
  test(`Inventory and the market value never show the blueprint's figure for a built part named like the item (${subtypes[0]} first)`, () => {
    const BARREL = "/Lotus/Types/Recipes/Weapons/WeaponParts/ExampleSniperBarrel";
    const inv = (item_id: string, name: string, category: string): InventoryRow => ({ item_id, name, category, quantity: 3, mastered: false, image_name: null, rank: null, max_rank: null });
    const m = buildModel({
      observed_at: 1_700_000_000,
      inventory: [inv(BARREL, "Example Barrel", "resource"), inv("/Lotus/Types/Items/ExampleGem", "Example Gem", "resource")],
      catalog: [],
      relics: [],
      prices: { prices: { "Example Barrel": 5, "Example Gem": 2 }, max_rank_prices: {} },
    } as unknown as Bundle);
    const it: MarketItem = { ...part(subtypes), gameRef: BARREL, name: "Example Barrel" };
    const rows = inventoryRows(m);
    const ledger = new Map(spareRows(m, indexItems([it])).map((r) => [r.key, r]));
    const each = Object.fromEntries(rows.map((r) => [r.name, eachPrice(r, ledger.get(r.key))]));
    assert.deepEqual(each, { "Example Barrel": null, "Example Gem": 2 });
    assert.equal(inventoryValue(rows, ledger).market, 6, "the gems alone");
    // The page asks that one rule, in the list and in a row's details.
    const page = readFileSync("src/lib/tabs/Inventory.svelte", "utf8");
    assert.doesNotMatch(page, /\?\? r\.price/);
    assert.match(page, /const priceOf = .*eachPrice\(r, spareOf\(r\)\)/);
  });

test("Sell spares' row for a built part has no blueprint's daily price either", () => {
  const BUILT = "/Lotus/Types/Recipes/Weapons/WeaponParts/ExampleBowLowerLimb";
  const inv = (item_id: string, name: string, category: string): InventoryRow => ({ item_id, name, category, quantity: 2, mastered: false, image_name: null, rank: null, max_rank: null });
  const m = buildModel({
    observed_at: 1_700_000_000,
    inventory: [inv(BUILT, "Example Lower Limb", "resource"), inv(`${BUILT}Blueprint`, "Example Lower Limb Blueprint", "blueprint")],
    catalog: [],
    relics: [],
    prices: { prices: { "Example Lower Limb Blueprint": 5 }, max_rank_prices: {} },
  } as unknown as Bundle);
  const rows = (subtypes: string[]) =>
    spareRows(m, indexItems([{ ...part(subtypes), gameRef: `${BUILT}Blueprint` }]))
      .filter((r) => r.name === "Example Lower Limb Blueprint")
      .map((r) => [r.subtype, r.price])
      .sort();
  assert.deepEqual(rows(["crafted", "blueprint"]), [["blueprint", null], ["crafted", null]]);
  assert.deepEqual(rows(["blueprint", "crafted"]), [["blueprint", 5], ["crafted", null]]);
});

for (const timed of [true, false])
  test(`a built part at 30p among sellers at 30p to 32p is not taken to its blueprint's 5p (${timed ? "on the timer" : "by hand"})`, async () => {
    h.it = part(["crafted", "blueprint"]);
    h.mine = [order(30, "a", { subtype: "crafted" })];
    h.book = [seller(30, "crafted"), seller(31, "crafted"), seller(32, "crafted"), seller(5, "blueprint"), seller(5, "blueprint"), seller(6, "blueprint")];
    const s = settings({ "it||crafted": 30 });
    if (timed) await timedPass(s, price5);
    else await byHand(s, price5);
    assert.deepEqual(h.sent, [], logText());
  });

test("the listing form starts a built part at the cheapest built one in game, not at its blueprint's 5p", async () => {
  h.it = part(["crafted", "blueprint"]);
  h.book = [seller(30, "crafted"), seller(31, "crafted"), seller(32, "crafted"), seller(5, "blueprint")];
  mkt.items = [h.it];
  mkt.books = {};
  mkt.rules = settings({});
  const m = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: { [h.it.name]: 5 } } } as never);
  await mkt.startListing(m, h.it.name, { subtype: "crafted" });
  assert.equal(mkt.draft?.subtype, "crafted");
  assert.equal(mkt.draft?.market, 30, mkt.draftError ?? "");
});

// ------------------------------------------------------------------ the built one's share floor stays

const price40 = priced(40);

test("the item's one figure is no more than the built one's own: only its share floor still goes by it, and only where it did", () => {
  assert.equal(priceAtLeast(price40, part(["crafted", "blueprint"]), "crafted"), 40);
  assert.equal(priceAtLeast(price40, part(["crafted", "blueprint"])), 40, "no variant named: the first, built");
  assert.equal(priceAtLeast(price40, part(["crafted", "blueprint"]), "blueprint"), null);
  // With the blueprint first, the built one was never held by that figure: it isn't raised to it now.
  for (const subtype of ["crafted", "blueprint", null]) assert.equal(priceAtLeast(price40, part(["blueprint", "crafted"]), subtype), null, `${subtype}`);
  // Nothing else has one: its daily price is its own, or it has none.
  const mod: MarketItem = { ...part(["regular", "atragraph"]), name: "Example Mod", tags: ["mod"] };
  assert.equal(priceAtLeast(price40, mod, "regular"), null);
  assert.equal(priceAtLeast(price40, { ...part(["crafted"]), subtypes: null }), null);
});

test("that figure holds the floor where it did, and never sets a price", () => {
  const built: FloorRule = { ...unpriced, minShare: 0.5, atLeast: 40 };
  // Three sellers at 10p to 15p: held at half of 40p, as when the figure was read as its daily price.
  const held = plan(listing(60), [seller(10), seller(12), seller(15)], me, built);
  assert.deepEqual([held.change, held.target, held.reason, held.floor], [true, 20, "floor", 20]);
  const before = plan(listing(60), [seller(10), seller(12), seller(15)], me, { ...unpriced, minShare: 0.5, reference: 40 });
  assert.deepEqual([held.target, held.floor], [before.target, before.floor]);
  // A listing under that floor is raised to it, as before.
  assert.deepEqual(plan(listing(12), [seller(10), seller(12), seller(15)], me, built).target, 20);
  // It is no daily price: sellers asking far more than it are followed, not left for it…
  const dear = plan(listing(100), [seller(80), seller(85), seller(99)], me, { ...built, atLeast: 5 });
  assert.deepEqual([dear.target, dear.reason, dear.value], [85, "match", null]);
  // …and with two sellers the price is not lowered.
  const two = plan(listing(60), [seller(10), seller(12)], me, built);
  assert.deepEqual([two.change, two.target, two.reason, two.floor], [false, 60, "few-sellers", 20]);
  // A figure that is no number is no floor.
  assert.equal(plan(listing(60), [seller(10), seller(12), seller(15)], me, { ...built, atLeast: NaN }).floor, 1);
});

test("Reprice holds a built part at half the item's 40p figure under three sellers at 10p to 15p, as before", async () => {
  h.it = part(["crafted", "blueprint"]);
  h.mine = [order(60, "a", { subtype: "crafted" })];
  h.book = [seller(10, "crafted"), seller(12, "crafted"), seller(15, "crafted")];
  await byHand(settings({ "it||crafted": 60 }, { minShare: 0.5 }), price40);
  assert.deepEqual(h.sent, [["a", 20]], logText());
});

test("the listing form and Sell spares hold a built part at that floor too", async () => {
  const it = part(["crafted", "blueprint"]);
  const book = [seller(10, "crafted"), seller(12, "crafted"), seller(15, "crafted")];
  const m = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: { [it.name]: 40 } } } as never);
  // Sell spares' price for it.
  const c: BulkContext = { model: m, index: indexItems([it]), orders: [], me, books: {}, minPrice: 1, minShare: 0.5, floors: {}, paused: {} };
  const asked = priceFor(c, it, null, "crafted", book);
  assert.deepEqual([asked.price, asked.why, asked.value], [20, "held at your floor", null]);
  // Nobody in game: no price is proposed from the blueprint's figure.
  assert.equal(priceFor(c, it, null, "crafted", []).price, null);
  // The listing form.
  h.it = it;
  h.book = book;
  mkt.items = [it];
  mkt.books = {};
  mkt.rules = settings({}, { minShare: 0.5 });
  await mkt.startListing(m, it.name, { subtype: "crafted" });
  assert.equal(mkt.draft?.market, 20, mkt.draftError ?? "");
});

// ------------------------------------------------------------------ what was left alone stays so

/** Sell spares' line for three spare built parts, listed at `listed` (null: not listed), the item's one figure at `figure`. With `toBuild`, one of them is kept for a bow not built yet; with no `asks`, its prices couldn't be read. */
function sparesLine(figure: number, listed: number | null, asks: (number | BookOrder)[] | null, quantity = 3, held = 3, toBuild = false) {
  const BUILT = "/Lotus/Types/Recipes/Weapons/WeaponParts/ExampleBowLowerLimb";
  const BOW = "/Lotus/Weapons/ExampleBow";
  const it: MarketItem = { ...part(["crafted", "blueprint"]), gameRef: `${BUILT}Blueprint` };
  const inv = (item_id: string, name: string, category: string, n: number, mastered = false) => ({ item_id, name, category, quantity: n, mastered, image_name: null, rank: null, max_rank: null });
  const m = buildModel({
    observed_at: 1_700_000_000,
    inventory: [inv(BUILT, "Example Lower Limb", "resource", held), ...(toBuild ? [] : [inv(BOW, "Example Bow", "primary", 1, true)])],
    catalog: [{ uniqueName: BOW, name: "Example Bow", category: "Primary", masterable: true, components: [{ uniqueName: BUILT, name: "Lower Limb", itemCount: 1 }] }],
    relics: [],
    prices: { prices: { [it.name]: figure }, max_rank_prices: {}, trade_rate: { [it.name]: [5, 0, ""] } },
  } as never);
  const orders: MyOrder[] = listed == null ? [] : [{ ...listing(listed), quantity, subtype: "crafted" }];
  const c: BulkContext = { model: m, index: indexItems([it]), orders, me, books: asks ? { it: asks.map((p) => (typeof p === "number" ? seller(p, "crafted") : p)) } : {}, minPrice: 10, minShare: 0.5, floors: {}, paused: {}, now: 1_700_000_000_000 };
  const rules = { ...defaultBulkRules(), other: true };
  const plan = bulkPlan(c, rules, sellTargets(m, rules, defaultAdvice(), c.index));
  assert.equal(plan.length, 1, JSON.stringify(plan));
  const a = plan[0];
  return { type: a.type, quantity: a.type === "remove" ? 0 : a.quantity, price: a.type === "create" || a.type === "update" ? a.platinum : a.type === "skip" ? a.each : null, why: a.why };
}

test("Sell spares never lowers a built part's listing whose one figure is under the minimum", () => {
  for (const [figure, listed, asks] of [[4, 60, [30, 31, 32]], [8, 60, [30, 31, 32]], [4, 60, [12]], [4, 40, [15]], [8, 40, [15]]] as const) {
    const a = sparesLine(figure, listed, [...asks]);
    assert.deepEqual([a.type, a.price], ["skip", listed], `${figure}p, listed at ${listed}p, sellers at ${asks}`);
    assert.match(a.why, new RegExp(`Its daily price, built or as a blueprint, is about ${figure}p, under your 10p minimum: left as you listed it`));
  }
});

test("Sell spares still lowers how many of it are listed, raises it, and lists a new one by the built ones' sellers", () => {
  // Three listed, two held: the copies come down, the price stays.
  const fewer = sparesLine(4, 60, [12], 3, 2);
  assert.deepEqual([fewer.type, fewer.quantity, fewer.price], ["update", 2, 60]);
  const raised = sparesLine(4, 40, [60, 61]);
  assert.deepEqual([raised.type, raised.price], ["update", 60]);
  const fresh = sparesLine(4, null, [30, 31]);
  assert.deepEqual([fresh.type, fresh.price], ["create", 30]);
  // A figure that isn't under the minimum holds nothing back.
  const known = sparesLine(20, 60, [30, 31, 32]);
  assert.deepEqual([known.type, known.price], ["update", 30]);
});

test("with nobody in game, Sell spares still takes a built part's listing down to its spare copies, and keeps the price", () => {
  const online = [55, 56, 57].map((p) => ({ ...away(p, "online"), subtype: "crafted" }));
  // Three held, one kept for the bow, three listed at 60p: the kept one isn't left up for sale.
  for (const [figure, asks] of [[50, []], [50, online], [8, []]] as const) {
    const a = sparesLine(figure, 60, [...asks], 3, 3, true);
    assert.deepEqual([a.type, a.quantity, a.price], ["update", 2, 60], `${figure}p, ${asks.length} online: ${a.why}`);
    assert.match(a.why, /3 held, 1 kept/);
  }
  // With a seller in game, the same two copies.
  assert.equal(sparesLine(50, 60, [55], 3, 3, true).quantity, 2);
  // Only the spare ones listed, or fewer: nothing to take down, and none is added without a price.
  for (const quantity of [2, 1]) {
    const a = sparesLine(50, 60, [], quantity, 3, true);
    assert.deepEqual([a.type, a.quantity, a.price], ["skip", quantity, 60], a.why);
    assert.match(a.why, /No price to go by: left as you listed it/);
  }
  // Fewer held than are spare to list: down to what is held, as before.
  const fewer = sparesLine(50, 60, [], 3, 2);
  assert.deepEqual([fewer.type, fewer.quantity, fewer.price], ["update", 2, 60]);
});

test("with a built part's prices not read, Sell spares still takes its listing down to what is held", () => {
  // Five listed at 33p, two held; the 4p figure is under half the 10p minimum.
  const a = sparesLine(4, 33, null, 5, 2);
  assert.deepEqual([a.type, a.quantity, a.price], ["update", 2, 33], a.why);
  assert.match(a.why, /You hold 2 now/);
  // Held, all of them: left, and the line says why.
  const b = sparesLine(4, 33, null, 2, 2);
  assert.deepEqual([b.type, b.quantity, b.price], ["skip", 2, 33]);
  assert.match(b.why, /Couldn't load its prices/);
});

test("on the timer: a built part's price that was left for Reprice, for the item's one figure, still is", async () => {
  const run = async (listed: number, approved: number, timed = true) => {
    h.sent = [];
    mkt.log = [];
    h.it = part(["crafted", "blueprint"]);
    h.mine = [order(listed, "a", { subtype: "crafted" })];
    h.book = [seller(35, "crafted"), seller(35, "crafted"), seller(36, "crafted")];
    const s = settings({ "it||crafted": approved });
    if (timed) await timedPass(s, price5);
    else await byHand(s, price5);
    return h.sent;
  };
  // Listed at 60p, 20p last approved: going by the 5p would more than halve it, which waits for Reprice.
  assert.deepEqual(await run(60, 20), [], logText());
  assert.match(logText(), /would go from 60p to 35p; left for you to check \(Reprice\), as its only daily price, built or as a blueprint, is far lower/);
  // Pressed by hand it goes to the built ones' price.
  assert.deepEqual(await run(60, 20, false), [["a", 35]], logText());
  // Where the pass went before, it goes as far as it did: 70% of the 60p approved.
  assert.deepEqual(await run(60, 60), [["a", 42]], logText());
});
