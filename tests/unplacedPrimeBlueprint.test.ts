// A Prime blueprint TennoScope files as a blueprint, held under a path the item catalog doesn't
// place (not its item's path + "Blueprint", not a component it lists): what is kept to build its
// item can't be counted, so nothing MyOrbiter does by itself offers a copy of it. Sell spares, a
// raised listing, a hidden one shown again and a pass on the timer all leave it; by hand it goes as
// before, and a blueprint the catalog places is counted as before.
// Every market call is replaced; nothing reaches the network.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultAdvice, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import { bulkPlan, kindOfItem, sellTargets, sparesPreview, type BulkContext } from "../src/lib/core/bulk";
import { guardListing, spareNow } from "../src/lib/core/listGuard";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import { defaultSellChoices } from "../src/lib/core/spares";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const { mkt } = await import("../src/lib/marketStore.svelte");

const real = { ...market };
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const UNPLACED = /can.t place this Prime item/;

const LATO = "/Lotus/Weapons/Tenno/Pistol/LatoPrime";
/** In the catalog, unbuilt, its blueprint's path not known to it. */
const ODD_ITEM = "/Lotus/Weapons/Tenno/LongGuns/PrimeExample/PrimeExampleRifle";
const ODD = "/Lotus/Types/Recipes/Weapons/PrimeExampleRecipe";
/** In the catalog, unbuilt, with its blueprint and a part's as components (no ducats, so not Prime parts). */
const KNOWN_ITEM = "/Lotus/Weapons/Tenno/LongGuns/PrimeSample/PrimeSampleRifle";
const KNOWN = `${KNOWN_ITEM}Blueprint`;
const CHASSIS = "/Lotus/Types/Recipes/WarframeRecipes/SamplePrimeChassisBlueprint";

const item = (id: string, gameRef: string, name: string, tags: string[]): MarketItem => ({ id, slug: `slug_${id}`, gameRef, name, maxRank: null, subtypes: null, tags });
const odd = item("odd", ODD, "Example Prime Blueprint", ["prime", "blueprint"]);
/** The same with nothing but its name saying Prime. */
const oddByName = item("odd", ODD, "Example Prime Blueprint", ["blueprint"]);
/** The same with nothing but its tags saying Prime. */
const oddByTag = item("odd", ODD, "Example Collar Blueprint", ["prime", "blueprint"]);
const ordinary = item("ordinary", "/Lotus/Types/Recipes/Weapons/ExampleRecipe", "Example Rifle Blueprint", ["blueprint"]);
const known = item("known", KNOWN, "Sample Prime Blueprint", ["prime", "blueprint"]);
const chassis = item("chassis", CHASSIS, "Sample Prime Chassis Blueprint", ["prime", "component", "blueprint"]);

const inv = (item_id: string, name: string, category: string, quantity: number, mastered = false): InventoryRow => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
const NAMES = [odd, oddByTag, ordinary, known, chassis].map((x) => x.name);
function model(held: InventoryRow[]): Model {
  const catalog = [
    { uniqueName: LATO, name: "Lato Prime", category: "Secondary", masterable: true },
    { uniqueName: ODD_ITEM, name: "Example Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: `${ODD_ITEM}Barrel`, name: "Barrel", ducats: 45, itemCount: 1 }] },
    { uniqueName: KNOWN_ITEM, name: "Sample Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: KNOWN, name: "Blueprint", itemCount: 1 }, { uniqueName: CHASSIS.replace(/Blueprint$/, "Component"), name: "Chassis", itemCount: 1 }] },
  ] as unknown as CatalogItem[];
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [inv(LATO, "Lato Prime", "weapon", 1, true), ...held],
    catalog,
    relics: [],
    prices: { prices: Object.fromEntries(NAMES.map((n) => [n, 20])), trade_rate: Object.fromEntries(NAMES.map((n) => [n, [5, 7, ""]])) },
  } as unknown as Bundle);
}
const oddHeld = (quantity = 2, category = "blueprint") => inv(ODD, "Prime Example Recipe", category, quantity);

const rules = defaultSparesRules();
rules.gear.on = true;
rules.gear.sellAs = "parts";
const advice = { ...defaultAdvice(), platPerDucat: 0 };
const sellers = (platinum: number) => [0, 1, 2].map((i) => ({ id: `b${i}`, type: "sell" as const, platinum, quantity: 1, rank: null, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } }));
const listing = (id: string, itemId: string, quantity: number, platinum = 20, visible = true): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible, updatedAt: null });
const context = (m: Model, items: MarketItem[]) => ({ model: m, index: indexItems(items), sell: defaultSellChoices(), advice, rules });

/** What Sell spares would put up of `it`, and send for `orders`, with every other rule letting it go. */
function plan(m: Model, it: MarketItem, orders: MyOrder[] = []) {
  const index = indexItems([it]);
  const targets = sellTargets(m, rules, advice, index, defaultSellChoices());
  const c = { model: m, index, orders, me, books: { [it.slug]: sellers(25) }, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell: defaultSellChoices(), advice } as unknown as BulkContext;
  return { offered: targets.filter((t) => !t.hold).reduce((n, t) => n + t.quantity, 0), actions: bulkPlan(c, rules, targets) };
}
const auto = (m: Model, it: MarketItem, quantity: number, listed: MyOrder[] = []) => guardListing(context(m, [it]), { item: it, rank: null, subtype: null, quantity, platinum: 25, listed });
const why = (g: ReturnType<typeof guardListing>) => (g.ok ? `went: ${g.audit}` : g.why);

// ------------------------------------------------------------------ Sell spares

for (const [how, it] of [["tagged Prime", odd], ["Prime by its name alone", oddByName], ["Prime by its tags alone", oddByTag]] as const) {
  test(`Sell spares offers none of 2 held, and says why (${how})`, () => {
    const m = model([oddHeld()]);
    assert.equal(kindOfItem(m, it), "other", "counted by the rule for everything else");
    const { offered, actions } = plan(m, it);
    assert.equal(offered, 0);
    assert.deepEqual(actions.map((a) => a.type), ["skip"]);
    assert.match(actions[0].why, UNPLACED);
    const tally = sparesPreview({ ...context(m, [it]), minPrice: 1 }, rules);
    assert.equal(tally.gear.listings, 0, "nor does its row count one");
  });
}

test("Sell spares neither raises nor reprices a listing of it, and lowers it only to what is held", () => {
  const m = model([oddHeld()]);
  assert.deepEqual(plan(m, odd, [listing("a", "odd", 1)]).actions.map((a) => a.type), ["skip"], "1 listed, 2 held");
  assert.deepEqual(plan(m, odd, [listing("a", "odd", 2)]).actions.map((a) => a.type), ["skip"], "2 listed, at another price");
  const over = plan(m, odd, [listing("a", "odd", 3)]).actions;
  assert.deepEqual(over.map((a) => (a.type === "update" ? [a.quantity, a.platinum] : a.type)), [[2, 20]]);
});

test("copies under the catalog's path and an odd one, named alike: none goes by itself", () => {
  // TennoScope's rows of one name are one row: the odd copies are in its count, whichever came first.
  for (const order of [0, 1]) {
    const rows = [inv(KNOWN, "Sample Prime Blueprint", "blueprint", 2), inv(ODD, "Sample Prime Blueprint", "blueprint", 2)];
    const m = model(order ? rows.reverse() : rows);
    assert.equal(plan(m, known).offered, 0);
    assert.match(why(auto(m, known, 1)), UNPLACED);
  }
});

test("two names for one listing, one of them under an odd path: none goes by itself", () => {
  // warframe.market's item has the odd path; the other copies are found by its name.
  const it = item("two", ODD, "Sample Prime Blueprint", ["prime", "blueprint"]);
  const rows = [inv(KNOWN, it.name, "blueprint", 3), oddHeld(1)];
  for (const held of [rows, [...rows].reverse()]) {
    const m = model(held);
    assert.equal(plan(m, it).offered, 0);
    assert.match(why(auto(m, it, 1)), UNPLACED);
  }
});

test("filed as a resource, it is refused the same", () => {
  const m = model([oddHeld(2, "resource")]);
  assert.equal(plan(m, odd).offered, 0);
  assert.match(why(auto(m, odd, 1)), UNPLACED);
});

test("an ordinary blueprint under an odd path goes as before", () => {
  const m = model([inv(ordinary.gameRef!, "Example Recipe", "blueprint", 2)]);
  assert.equal(plan(m, ordinary).offered, 2);
  assert.equal(auto(m, ordinary, 2).ok, true, why(auto(m, ordinary, 2)));
});

// ------------------------------------------------------------------ the last check

test("the last check refuses it for anything MyOrbiter lists, raises or shows again by itself", () => {
  const m = model([oddHeld()]);
  for (const it of [odd, oddByName]) for (const quantity of [1, 2]) assert.match(why(auto(m, it, quantity)), UNPLACED, `${quantity}`);
  assert.match(why(auto(m, odd, 1, [listing("a", "odd", 1)])), UNPLACED, "with one listed already");
});

test("by hand it goes as before, up to what is held", () => {
  const m = model([oddHeld()]);
  const c = context(m, [odd]);
  const by = (quantity: number) => guardListing(c, { item: odd, rank: null, subtype: null, quantity, platinum: 25, manual: true });
  assert.equal(by(2).ok, true, why(by(2)));
  assert.equal(by(3).ok, false);
  const now = spareNow(c, odd, null, null, []);
  assert.deepEqual([now?.free, now?.spare, now?.kept], [2, 2, null]);
});

test("a Prime blueprint the catalog places is counted as before: one kept to build, the rest go", () => {
  // By its item's own component, and by the built part its blueprint makes (…ChassisComponent).
  for (const [it, path] of [[known, KNOWN], [chassis, CHASSIS]] as const) {
    const m = model([inv(path, it.name, "blueprint", 3)]);
    assert.equal(kindOfItem(m, it), "other");
    const { offered, actions } = plan(m, it);
    assert.equal(offered, 2, it.name);
    assert.deepEqual(actions.map((a) => (a.type === "create" ? [a.quantity, a.platinum] : a.type)), [[2, 25]], it.name);
    assert.deepEqual(plan(m, it, [listing("a", it.id, 1)]).actions.map((a) => (a.type === "update" ? [a.quantity, a.platinum] : a.type)), [[2, 25]], `${it.name}: raised`);
    assert.equal(auto(m, it, 2).ok, true, why(auto(m, it, 2)));
    assert.match(why(auto(m, it, 3)), /only 2 can go/i);
  }
});

test("a listed Prime part's blueprint held under an odd path as well: the part rule counts it, as before", () => {
  // The part rule counts every copy by the part's name and keeps the one to build with.
  const path = `${ODD_ITEM}Blueprint`;
  const it = item("part", path, "Example Prime Blueprint", ["prime", "blueprint"]);
  const rows = [inv(path, it.name, "prime_part", 2), inv(ODD, it.name, "blueprint", 1)];
  for (const held of [rows, [...rows].reverse()]) {
    const m = buildModel({
      observed_at: Math.floor(Date.now() / 1000) - 60,
      inventory: [inv(LATO, "Lato Prime", "weapon", 1, true), ...held],
      catalog: [
        { uniqueName: LATO, name: "Lato Prime", category: "Secondary", masterable: true },
        { uniqueName: ODD_ITEM, name: "Example Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: path, name: "Blueprint", ducats: 15, itemCount: 1 }] },
      ],
      relics: [],
      prices: { prices: { [it.name]: 20 }, trade_rate: { [it.name]: [5, 7, ""] } },
    } as unknown as Bundle);
    assert.equal(kindOfItem(m, it), "part");
    assert.equal(auto(m, it, 2).ok, true, why(auto(m, it, 2)));
    assert.match(why(auto(m, it, 3)), /only 2 can go .*the copy to build Example Prime is kept/i);
  }
});

// ------------------------------------------------------------------ what the store sends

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
function standIn(items: MarketItem[], listings: MyOrder[]) {
  const state = { listings: listings.map((o) => ({ ...o })), writes: [] as string[] };
  market.items = async () => items;
  market.myOrders = async () => state.listings.map((o) => ({ ...o }));
  market.book = (async () => sellers(25)) as never;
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

test("Sell spares, planned and applied: nothing is sent for it, listed already or not", async () => {
  for (const listings of [[], [listing("a", "odd", 1)]]) {
    const m = model([oddHeld()]);
    const st = standIn([odd], listings);
    mkt.model = m;
    await mkt.planBulk(m, settings(), advice);
    assert.equal(mkt.error, null);
    await mkt.applyBulk(m, settings(), advice);
    assert.deepEqual(st.writes, []);
  }
});

test("a hidden listing of it isn't shown again by a rule or Show all hidden", async () => {
  const st = standIn([odd], [listing("a", "odd", 1, 25, false)]);
  mkt.items = [odd];
  mkt.orders = st.listings.map((o) => ({ ...o }));
  mkt.model = model([oddHeld()]);
  const missed: string[] = [];
  assert.deepEqual(await mkt.setShown(mkt.orders, true, true, undefined, (_, w) => missed.push(w), "last-copy"), []);
  assert.match(missed.join(), UNPLACED);
  assert.equal(await mkt.showHidden(mkt.orders), 0);
  assert.deepEqual(st.writes, []);
});

test("a pass on the timer leaves its price; Reprice pressed changes it, and a placed one's goes either way", async () => {
  const run = async (it: MarketItem, held: InventoryRow, timed: boolean) => {
    mkt.items = [];
    mkt.books = {};
    const m = model([held]);
    const st = standIn([it], [listing("a", it.id, 1, 20)]);
    if (!timed) await mkt.reprice(m, settings(), false);
    await mkt.reprice(m, settings(), true, timed);
    return st.writes;
  };
  assert.deepEqual(await run(odd, oddHeld(), true), []);
  assert.match(mkt.log.map((l) => l.text).join("\n"), UNPLACED, "and says why");
  assert.deepEqual(await run(odd, oddHeld(), false), ['update a {"platinum":25}']);
  assert.deepEqual(await run(known, inv(KNOWN, known.name, "blueprint", 3), true), ['update a {"platinum":25}']);
});
