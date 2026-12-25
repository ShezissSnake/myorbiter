// Two neighbours of a Prime blueprint the item catalog can't place (unplacedPrimeBlueprint.test.ts):
//  - a Prime part that isn't a blueprint, filed as a resource under a path the catalog doesn't place;
//  - a Prime item's own blueprint (its path + "Blueprint") when the catalog lists the item but not
//    that blueprint among its components.
// Nothing found needs either, so every copy counted as spare, the one kept to build the item too.
// Nothing MyOrbiter does by itself offers or lowers one; by hand it goes as before.
// Every market call is replaced; nothing reaches the network.
import "./support/runes";
import { readFileSync } from "node:fs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultAdvice, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import { bulkPlan, kindOfItem, sellTargets, sparesPreview, unplacedListing, type BulkAction, type BulkContext } from "../src/lib/core/bulk";
import { guardListing, spareNow } from "../src/lib/core/listGuard";
import { indexItems, listingKey, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import { defaultSellChoices } from "../src/lib/core/spares";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const { mkt } = await import("../src/lib/marketStore.svelte");

const real = { ...market };
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const UNPLACED = /can.t place this Prime item/;

const LATO = "/Lotus/Weapons/Tenno/Pistol/LatoPrime";
/** In the catalog, unbuilt: a Barrel and a Stock listed, not its blueprint. */
const RIFLE = "/Lotus/Weapons/Tenno/LongGuns/PrimeExample/PrimeExampleRifle";
const ODD_STOCK = "/Lotus/Types/Recipes/Weapons/WeaponParts/PrimeExampleStockNew";
/** In the catalog, unbuilt, its blueprint not listed, and itself a part of the Twin Sample Prime. */
const PISTOL = "/Lotus/Weapons/Tenno/Pistol/PrimeSample/PrimeSamplePistol";
const TWIN = "/Lotus/Weapons/Tenno/Pistol/PrimeSample/PrimeSampleTwin";

const item = (id: string, gameRef: string, name: string, tags: string[]): MarketItem => ({ id, slug: `slug_${id}`, gameRef, name, maxRank: null, subtypes: null, tags });
const inv = (item_id: string, name: string, category: string, quantity: number, mastered = false): InventoryRow => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });

const stock = item("stock", ODD_STOCK, "Example Prime Grip", ["prime", "component", "weapon"]);
/** The same with nothing but its name, or its tags, saying Prime. */
const stockByName = item("stock", ODD_STOCK, "Example Prime Grip", ["component", "weapon"]);
const stockByTag = item("stock", ODD_STOCK, "Example Collar Band", ["prime", "component"]);
const blueprint = item("bp", `${RIFLE}Blueprint`, "Example Prime Blueprint", ["prime", "blueprint", "weapon"]);
/** The blueprint of an item another one takes: that need is for the built item, not this blueprint. */
const shared = item("shared", `${PISTOL}Blueprint`, "Sample Prime Blueprint", ["prime", "blueprint", "weapon"]);
/** Placed: this goes as before. The two after it aren't Prime (unknownParts.test.ts). */
const barrel = item("barrel", `${RIFLE}Barrel`, "Example Prime Barrel", ["prime", "component", "weapon"]);
const plain = item("plain", "/Lotus/Types/Recipes/Weapons/WeaponParts/PlainGripNew", "Plain Grip", ["component", "weapon"]);
const plainBp = item("plainbp", "/Lotus/Weapons/Tenno/LongGuns/Plain/PlainRifleBlueprint", "Plain Blueprint", ["blueprint", "weapon"]);
const scene = item("scene", "/Lotus/Types/Items/MiscItems/PrimeExampleScene", "Example Prime Scene", ["scene"]);
/** A part the catalog lists with its ducats, so the part rule knows its name. */
const listedPart = "Sample Prime Barrel";
const NAMES = [stock, stockByTag, blueprint, shared, barrel, plain, plainBp, scene].map((x) => x.name).concat(listedPart);

function model(held: InventoryRow[], done: string[] = []): Model {
  const catalog = [
    { uniqueName: LATO, name: "Lato Prime", category: "Secondary", masterable: true },
    // No ducats, so its parts are counted by the rule for everything else.
    { uniqueName: RIFLE, name: "Example Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: `${RIFLE}Barrel`, name: "Barrel", itemCount: 1 }, { uniqueName: `${RIFLE}Stock`, name: "Stock", itemCount: 1 }] },
    { uniqueName: PISTOL, name: "Sample Prime", category: "Secondary", masterable: true, isPrime: true, components: [{ uniqueName: `${PISTOL}Barrel`, name: "Barrel", ducats: 45, itemCount: 1 }] },
    { uniqueName: TWIN, name: "Twin Sample Prime", category: "Secondary", masterable: true, isPrime: true, components: [{ uniqueName: PISTOL, name: "Sample Prime", itemCount: 1 }] },
    { uniqueName: "/Lotus/Weapons/Tenno/LongGuns/Plain/PlainRifle", name: "Plain", category: "Primary", masterable: true, components: [] },
  ] as unknown as CatalogItem[];
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [inv(LATO, "Lato Prime", "weapon", 1, true), ...done.map((u) => inv(u, "Built", "weapon", 1, true)), ...held],
    catalog,
    relics: [],
    prices: { prices: Object.fromEntries(NAMES.map((n) => [n, 20])), trade_rate: Object.fromEntries(NAMES.map((n) => [n, [5, 7, ""]])) },
  } as unknown as Bundle);
}
const heldStock = (quantity = 2) => inv(ODD_STOCK, "Prime Example Stock New", "resource", quantity);

const rules = defaultSparesRules();
rules.gear.on = true;
rules.gear.sellAs = "parts";
rules.resources.on = true;
const advice = { ...defaultAdvice(), platPerDucat: 0 };
const sellers = (platinum: number) => [0, 1, 2].map((i) => ({ id: `b${i}`, type: "sell" as const, platinum, quantity: 1, rank: null, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } }));
const listing = (id: string, itemId: string, quantity: number, platinum = 20, visible = true): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible, updatedAt: null });
const context = (m: Model, items: MarketItem[]) => ({ model: m, index: indexItems(items), sell: defaultSellChoices(), advice, rules });

function plan(m: Model, it: MarketItem, orders: MyOrder[] = [], its = rules, others: MarketItem[] = []) {
  const index = indexItems([it, ...others]);
  const targets = sellTargets(m, its, advice, index, defaultSellChoices());
  const c = { model: m, index, orders, me, books: { [it.slug]: sellers(25) }, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell: defaultSellChoices(), advice } as unknown as BulkContext;
  return { offered: targets.filter((t) => !t.hold).reduce((n, t) => n + t.quantity, 0), actions: bulkPlan(c, its, targets) };
}
/** What a line of the plan does to a listing: the copies and price it sends, or its kind. */
const sent = (a: BulkAction) => (a.type === "update" ? [a.quantity, a.platinum] : a.type);
const auto = (m: Model, it: MarketItem, quantity: number, listed: MyOrder[] = []) => guardListing(context(m, [it]), { item: it, rank: null, subtype: null, quantity, platinum: 25, listed });
const why = (g: ReturnType<typeof guardListing>) => (g.ok ? `went: ${g.audit}` : g.why);

// ------------------------------------------------------------------ the store, over a stand-in market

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
  mkt.bulk = null;
  mkt.applying = null;
  mkt.advice = null;
  mkt.rules = null;
  mkt.model = null;
  mkt.fullMode = null;
  mkt.editing.clear();
});

/** The stand-in warframe.market: your listings as it holds them, and every write, in order. */
function standIn(items: MarketItem[], listings: MyOrder[], asks = 25) {
  const state = { listings: listings.map((o) => ({ ...o })), writes: [] as string[] };
  market.items = async () => items;
  market.myOrders = async () => state.listings.map((o) => ({ ...o }));
  market.book = (async () => sellers(asks)) as never;
  market.create = (async (c: { itemId: string; quantity: number }) => {
    state.writes.push(`create ${c.itemId} ${c.quantity}`);
    return listing("new", c.itemId, c.quantity);
  }) as never;
  market.update = (async (id: string, c: object) => {
    state.writes.push(`update ${id} ${JSON.stringify(c)}`);
    state.listings = state.listings.map((o) => (o.id === id ? { ...o, ...c } : o));
    return {} as never;
  }) as never;
  market.remove = (async (id: string) => void state.writes.push(`remove ${id}`)) as never;
  return state;
}
const settings = (): MarketSettings => ({ ...defaultMarketSettings(), auto: true, minPrice: 1, minShare: 0, spares: rules });

/** One pass over a listing at 20p with the market at `asks`, on the timer or pressed: what it sends. */
async function reprice(it: MarketItem, m: Model, asks: number, extra: Partial<MarketSettings> = {}, timed = true, id = "a") {
  mkt.items = [];
  mkt.books = {};
  mkt.log = [];
  const st = standIn([it], [listing(id, it.id, 1, 20)], asks);
  const s = { ...settings(), ...extra };
  if (!timed) await mkt.reprice(m, s, false);
  await mkt.reprice(m, s, true, timed);
  assert.equal(mkt.error, null);
  return st.writes;
}

// ------------------------------------------------------------------ the two cases

/** Every shape of the two cases, 2 copies held. */
const CASES: [string, MarketItem, InventoryRow][] = [
  ["a part filed as a resource", stock, heldStock()],
  ["the same, Prime by its name alone", stockByName, heldStock()],
  ["the same, Prime by its tags alone", stockByTag, heldStock()],
  ["an item's own blueprint, filed as a blueprint", blueprint, inv(blueprint.gameRef!, blueprint.name, "blueprint", 2)],
  ["an item's own blueprint, filed as a resource", blueprint, inv(blueprint.gameRef!, blueprint.name, "resource", 2)],
  ["the blueprint of an item another one takes", shared, inv(shared.gameRef!, shared.name, "blueprint", 2)],
];

for (const [how, it, held] of CASES) {
  test(`${how}: Sell spares offers none of 2 held, and says why`, () => {
    const m = model([held]);
    assert.equal(kindOfItem(m, it), "other");
    const { offered, actions } = plan(m, it);
    assert.equal(offered, 0);
    assert.deepEqual(actions.map((a) => a.type), ["skip"]);
    assert.match(actions[0].why, UNPLACED);
    const tally = sparesPreview({ ...context(m, [it]), minPrice: 1 }, rules);
    assert.equal(tally.gear.listings + tally.resources.listings, 0, "nor does its row count one");
  });

  test(`${how}: a listing of it is neither raised nor repriced by Sell spares, only lowered to its spare copies`, () => {
    const m = model([held]);
    // One another item takes: what that item needs is known, and never stays on sale.
    const spare = it === shared ? 1 : 2;
    for (let n = 1; n <= 3; n++) {
      const got = plan(m, it, [listing("a", it.id, n)]).actions;
      assert.deepEqual(got.map(sent), n > spare ? [[spare, 20]] : ["skip"], `${n} listed`);
      if (n <= spare) assert.match(got[0].why, UNPLACED);
    }
  });

  test(`${how}: the last check refuses it for anything not asked for by hand`, () => {
    const m = model([held]);
    for (const quantity of [1, 2]) assert.match(why(auto(m, it, quantity)), UNPLACED, `${quantity}`);
    assert.match(why(auto(m, it, 1, [listing("a", it.id, 1)])), UNPLACED, "with one listed already");
  });

  test(`${how}: by hand it goes as before, up to what is held`, () => {
    const c = context(model([held]), [it]);
    const by = (quantity: number) => guardListing(c, { item: it, rank: null, subtype: null, quantity, platinum: 25, manual: true });
    // One another item takes keeps what that item needs, by hand too, as before.
    const free = it === shared ? 1 : 2;
    assert.equal(by(free).ok, true, why(by(free)));
    assert.equal(by(3).ok, false);
    const now = spareNow(c, it, null, null, []);
    assert.equal(now?.free, free);
  });

  test(`${how}: nothing is sent by Sell spares, a rule showing it again, or Show all hidden`, async () => {
    for (const listings of [[], [listing("a", it.id, 1)]]) {
      const m = model([held]);
      const st = standIn([it], listings);
      mkt.model = m;
      await mkt.planBulk(m, settings(), advice);
      assert.equal(mkt.error, null);
      await mkt.applyBulk(m, settings(), advice);
      assert.deepEqual(st.writes, []);
    }
    const st = standIn([it], [listing("a", it.id, 1, 25, false)]);
    mkt.items = [it];
    mkt.orders = st.listings.map((o) => ({ ...o }));
    mkt.model = model([held]);
    const missed: string[] = [];
    assert.deepEqual(await mkt.setShown(mkt.orders, true, true, undefined, (_, w) => missed.push(w), "last-copy"), []);
    assert.match(missed.join(), UNPLACED);
    assert.equal(await mkt.showHidden(mkt.orders), 0);
    assert.deepEqual(st.writes, []);
  });

  test(`${how}: the timer never follows the market with it, only raises it to a floor; Reprice pressed changes it`, async () => {
    const m = model([held]);
    for (const asks of [15, 25]) {
      // Said once for each listing, so each pass has a listing of its own.
      assert.deepEqual(await reprice(it, m, asks, {}, true, `${how} ${asks}`), [], `the market at ${asks}p`);
      assert.match(mkt.log.map((l) => l.text).join("\n"), UNPLACED, "and says why");
    }
    assert.deepEqual(await reprice(it, m, 25, { minPrice: 30 }), ['update a {"platinum":30}'], "your minimum");
    assert.deepEqual(await reprice(it, m, 25, { floors: { [listingKey(listing("a", it.id, 1))]: 40 } }), ['update a {"platinum":40}'], "your floor");
    assert.deepEqual(await reprice(it, m, 25, {}, false), ['update a {"platinum":25}'], "by hand");
  });
}

test("a listing offering a copy known to be kept is lowered to the spare ones, and the change is sent", async () => {
  const taken = (n: number) => model([inv(shared.gameRef!, shared.name, "blueprint", n)]);
  for (const n of [2, 3]) {
    const [a] = plan(taken(n), shared, [listing("a", "shared", n)]).actions;
    assert.deepEqual(sent(a), [n - 1, 20], `${n} held, ${n} listed`);
    assert.match(a.why, /1 kept: For Twin Sample Prime/);
    const st = standIn([shared], [listing("a", "shared", n)]);
    mkt.model = taken(n);
    await mkt.planBulk(mkt.model, settings(), advice);
    await mkt.applyBulk(mkt.model, settings(), advice);
    assert.deepEqual(st.listings.map((o) => [o.quantity, o.platinum]), [[n - 1, 20]], "as warframe.market holds it now");
    assert.equal(st.writes.length, 1);
  }
});

test("the copies kept on Sell spares (Keep more) come off a listing of it too", () => {
  const margin = structuredClone(rules);
  margin.resources.margin = 1;
  const m = model([inv(blueprint.gameRef!, blueprint.name, "resource", 3)]);
  assert.deepEqual(plan(m, blueprint, [listing("a", "bp", 3)], margin).actions.map(sent), [[2, 20]]);
  assert.deepEqual(plan(m, blueprint, [listing("a", "bp", 2)], margin).actions.map(sent), ["skip"]);
});

test("copies your listing of the set offers come off a listing of the part, as before", () => {
  const named = { ...stock, name: listedPart };
  const set = item("set", PISTOL, "Sample Prime Set", ["prime", "set", "weapon"]);
  const got = plan(model([heldStock()]), named, [listing("a", "stock", 2), listing("s", "set", 1)], rules, [set]).actions;
  assert.deepEqual(got.filter((a) => a.type === "update" && a.order.id === "a").map(sent), [[1, 20]]);
});

test("however it is tagged, or named as a part the catalog lists, the timer leaves a part filed as a resource", async () => {
  // A warframe's part has no rule to count it by at all; the timer still finds what is held.
  for (const tags of [["prime", "component", "warframe"], ["prime", "component", "sentinel"], ["prime", "component"]]) {
    const it = { ...stock, tags };
    for (const asks of [15, 25]) assert.deepEqual(await reprice(it, model([heldStock()]), asks), [], `${tags.join("+")} at ${asks}p`);
    assert.equal(auto(model([heldStock()]), it, 1).ok, false);
  }
  const named = { ...stock, name: listedPart };
  const m = model([heldStock()]);
  assert.equal(kindOfItem(m, named), "part");
  for (const asks of [15, 25]) assert.deepEqual(await reprice(named, m, asks), [], `named as a listed part, at ${asks}p`);
  assert.equal(plan(m, named).offered, 0);
  assert.equal(auto(m, named, 1).ok, false);
});

test("either filed as a Prime part: the timer leaves it, nothing else offers it", async () => {
  for (const it of [blueprint, stock]) {
    const m = model([inv(it.gameRef!, it.name, "prime_part", 2)]);
    for (const asks of [15, 25]) assert.deepEqual(await reprice(it, m, asks), [], `${it.name} at ${asks}p`);
    assert.equal(plan(m, it).offered, 0, it.name);
    assert.equal(auto(m, it, 1).ok, false, it.name);
  }
});

test("an item's own blueprint is held once the item is built and mastered too, and still goes by hand", () => {
  const m = model([inv(blueprint.gameRef!, blueprint.name, "blueprint", 2)], [RIFLE]);
  assert.ok(m.owned(RIFLE) > 0 && m.isMastered(RIFLE));
  assert.equal(plan(m, blueprint).offered, 0);
  assert.match(why(auto(m, blueprint, 1)), UNPLACED);
  const byHand = guardListing(context(m, [blueprint]), { item: blueprint, rank: null, subtype: null, quantity: 2, platinum: 25, manual: true });
  assert.equal(byHand.ok, true, why(byHand));
});

test("what the catalog places and what isn't a part go as before; what isn't Prime is held in words of its own", () => {
  const placed = model([inv(barrel.gameRef!, barrel.name, "resource", 3)]);
  assert.equal(plan(placed, barrel).offered, 2, "one kept to build");
  assert.equal(auto(placed, barrel, 2).ok, true, why(auto(placed, barrel, 2)));
  for (const [it, category] of [[plain, "resource"], [plainBp, "blueprint"]] as const) {
    const m = model([inv(it.gameRef!, it.name, category, 2)]);
    assert.equal(plan(m, it).offered, 0, it.name);
    assert.match(why(auto(m, it, 1)), /item data doesn.t say yet what/);
    assert.doesNotMatch(why(auto(m, it, 1)), UNPLACED);
  }
  const m = model([inv(scene.gameRef!, scene.name, "resource", 3)]);
  assert.equal(plan(m, scene).offered, 2, "a Captura scene keeps its one");
  assert.equal(auto(m, scene, 2).ok, true, why(auto(m, scene, 2)));
});

const demo = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));

test("none of the demo account's Prime parts or blueprints is held back, however they are filed", () => {
  const bundle = demo("dev-bundle.json") as Bundle;
  const list = demo("dev-market-items.json");
  const items = (Array.isArray(list) ? list : list.items) as MarketItem[];
  const primes = items.filter((i) => i.tags?.includes("prime") && (i.tags.includes("component") || i.tags.includes("blueprint")));
  assert.ok(primes.length > 200);
  const index = indexItems(items);
  for (const category of ["prime_part", "blueprint", "resource"]) {
    // Every Prime part and blueprint of the market held, under its own path.
    const inventory = [...bundle.inventory.filter((r) => r.category !== "prime_part"), ...primes.map((i) => inv(i.gameRef!, i.name, category, 2))];
    const c = { model: buildModel({ ...bundle, inventory }), index, sell: defaultSellChoices(), advice, rules };
    assert.deepEqual(primes.filter((it) => unplacedListing(c, it)).map((it) => it.name), [], category);
  }
});
