// A Prime blueprint TennoScope files as a blueprint, held under a path the item catalog doesn't
// place (not its item's path + "Blueprint", not a component it lists): what is kept to build its
// item can't be counted, so nothing MyOrbiter does by itself offers a copy of it. Sell spares, a
// raised listing and a hidden one shown again all leave it, and a pass on the timer never lowers its
// price, only raises it to a floor; by hand it goes as before, and a blueprint the catalog places is
// counted as before.
// Every market call is replaced; nothing reaches the network.
import "./support/runes";
import { readFileSync } from "node:fs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultAdvice, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import { bulkPlan, kindOfItem, sellTargets, sparesPreview, unplacedListing, type BulkContext } from "../src/lib/core/bulk";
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
/** `parts`: more components the catalog lists for the odd blueprint's item. */
function model(held: InventoryRow[], parts: object[] = []): Model {
  const catalog = [
    { uniqueName: LATO, name: "Lato Prime", category: "Secondary", masterable: true },
    { uniqueName: ODD_ITEM, name: "Example Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: `${ODD_ITEM}Barrel`, name: "Barrel", ducats: 45, itemCount: 1 }, ...parts] },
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

test("an ordinary blueprint under an odd path isn't offered either, in words of its own (unknownParts.test.ts)", () => {
  const m = model([inv(ordinary.gameRef!, "Example Recipe", "blueprint", 2)]);
  assert.equal(plan(m, ordinary).offered, 0);
  assert.match(why(auto(m, ordinary, 1)), /item data doesn.t say yet what/);
  assert.doesNotMatch(why(auto(m, ordinary, 1)), UNPLACED);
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

test("a pass on the timer doesn't follow the market with it; Reprice pressed changes it, and a placed one's goes either way", async () => {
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

const demo = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));
const demoItems: MarketItem[] = (() => {
  const x = demo("dev-market-items.json");
  return Array.isArray(x) ? x : x.items;
})();
const demoPrimes = demoItems.filter((i) => i.tags?.includes("prime") && i.tags.includes("blueprint"));
/** Every set of tags warframe.market gives a Prime blueprint: a warframe's, a weapon's, an archwing's, a sentinel's. */
const TAGS = [...new Map(demoPrimes.map((i) => [[...i.tags!].sort().join(), i.tags!])).values()];

/** One pass on the timer over a listing at 20p, with the market at `asks`: what it sends. */
async function timed(it: MarketItem, m: Model, asks: number, extra: Partial<MarketSettings> = {}, passes = 1) {
  mkt.items = [];
  mkt.books = {};
  mkt.log = [];
  const st = standIn([it], [listing("a", it.id, 1, 20)], asks);
  const s = { ...settings(), ...extra };
  for (let i = 0; i < passes; i++) await mkt.reprice(m, s, true, true);
  assert.equal(mkt.error, null);
  return st.writes;
}

test("however it is filed, tagged or named, the timer never lowers it, and nothing else offers it", async () => {
  assert.deepEqual(TAGS.map((t) => t.filter((x) => x !== "prime" && x !== "blueprint").join()).sort(), ["archwing", "sentinel", "warframe", "weapon"]);
  for (const tags of TAGS) for (const category of ["blueprint", "prime_part", "resource"]) for (const listedPart of [false, true]) {
    // `listedPart`: the catalog lists a part of this name, under its own path; the copies are under the odd one.
    const it = item("odd", ODD, "Example Prime Blueprint", tags);
    const at = `${tags.join("+")}, filed as ${category}${listedPart ? ", named as a listed part" : ""}`;
    const m = model([oddHeld(2, category)], listedPart ? [{ uniqueName: `${ODD_ITEM}Blueprint`, name: "Blueprint", ducats: 15, itemCount: 1 }] : []);
    assert.equal(m.partByName.has(it.name), listedPart, at);
    for (const now of [15, 25]) assert.deepEqual(await timed(it, m, now), [], `${at}: the market at ${now}p`);
    assert.equal(plan(m, it).offered, 0, `${at}: the plan`);
    assert.equal(auto(m, it, 1).ok, false, `${at}: the last check`);
  }
});

test("the timer finds the copies by the market's name too, and follows the market as before with what isn't one", async () => {
  // warframe.market lists another path than the one held: the copies are found by its name.
  const elsewhere = item("odd", `${ODD}Listed`, "Example Prime Blueprint", ["prime", "blueprint", "warframe"]);
  assert.deepEqual(await timed(elsewhere, model([inv(ODD, elsewhere.name, "prime_part", 2)]), 15), []);
  // A listed Prime part, some copies under an odd path: the part rule counts it and keeps one to build.
  const path = `${ODD_ITEM}Blueprint`;
  const part = item("part", path, "Example Prime Blueprint", ["prime", "blueprint", "weapon"]);
  const counted = model([inv(path, part.name, "prime_part", 2), inv(ODD, part.name, "blueprint", 1)], [{ uniqueName: path, name: "Blueprint", ducats: 15, itemCount: 1 }]);
  assert.deepEqual(await timed(part, counted, 15), ['update a {"platinum":15}']);
  // A Prime part the catalog lists, and a blueprint that isn't Prime. (One it can't place, a
  // blueprint or not, is left: unplacedPrimeParts.test.ts.)
  const stock = item("stock", `${ODD_ITEM}Stock`, "Example Prime Stock", ["prime", "component", "weapon"]);
  assert.deepEqual(await timed(stock, model([inv(stock.gameRef!, stock.name, "prime_part", 2)], [{ uniqueName: stock.gameRef, name: "Stock", itemCount: 1 }]), 15), ['update a {"platinum":15}']);
  assert.deepEqual(await timed(ordinary, model([inv(ordinary.gameRef!, "Example Recipe", "blueprint", 2)]), 15), ['update a {"platinum":15}']);
});

test("the timer raises it to your floor or minimum, as it does one the catalog places", async () => {
  const placed = model([inv(KNOWN, known.name, "blueprint", 3)]);
  const floors = (it: MarketItem) => ({ floors: { [listingKey(listing("a", it.id, 1))]: 40 } });
  const justNow = (it: MarketItem) => ({ changes: { [listingKey(listing("a", it.id, 1))]: [Date.now() - 60_000] } }) as Partial<MarketSettings>;
  const cases: [string, number, (it: MarketItem) => Partial<MarketSettings>, number][] = [
    ["your floor", 25, floors, 40],
    ["your minimum", 25, () => ({ minPrice: 30 }), 30],
    ["your floor, the market under the price", 10, floors, 40],
    ["your floor, changed a minute ago", 25, (it) => ({ ...floors(it), ...justNow(it) }), 40],
  ];
  for (const tags of TAGS) {
    const it = item("odd", ODD, "Example Prime Blueprint", tags);
    const m = model([oddHeld()]);
    for (const [what, now, extra, to] of cases) {
      // Two passes: raised once, by its price alone, then left.
      const got = await timed(it, m, now, extra(it), 2);
      assert.deepEqual(got, [`update a {"platinum":${to}}`], `${tags.join("+")}: ${what}`);
      assert.deepEqual(got, await timed(known, placed, now, extra(known), 2), `${what}: as a placed one`);
    }
  }
});

test("none of the demo account's Prime blueprints is one, as filed or as blueprints", () => {
  const bundle = demo("dev-bundle.json") as Bundle;
  const index = indexItems(demoItems);
  for (const inventory of [bundle.inventory, bundle.inventory.map((r) => (r.category === "prime_part" ? { ...r, category: "blueprint" } : r))]) {
    const m = buildModel({ ...bundle, inventory });
    const c = { model: m, index, sell: defaultSellChoices(), advice, rules };
    assert.ok(demoPrimes.length > 100);
    assert.deepEqual(demoPrimes.filter((it) => unplacedListing(c, it)).map((it) => it.name), []);
  }
});
