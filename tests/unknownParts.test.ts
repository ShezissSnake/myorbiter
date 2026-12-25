// A weapon part, component or blueprint that isn't Prime and that the item data can't place: a new
// update's, before the item data lists its weapon, or a piece of a modular family MyOrbiter doesn't
// know. What needs it can't be told, so nothing MyOrbiter does by itself offers one, and by hand the
// last copy is refused with why. Everything the item data places goes as before.
// Every name is made up and every market call is replaced; nothing reaches the network.
import "./support/runes";
import { readFileSync } from "node:fs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultAdvice, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import { bulkPlan, sellTargets, sparesPreview, type BulkAction, type BulkContext } from "../src/lib/core/bulk";
import { guardListing, spareNow } from "../src/lib/core/listGuard";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import { defaultSellChoices, spareRows } from "../src/lib/core/spares";
import { defaultSparesRules, type SparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const { mkt } = await import("../src/lib/marketStore.svelte");

const real = { ...market };
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const UNKNOWN = /item data doesn.t say yet what/;

const BRATON = "/Lotus/Weapons/Tenno/Rifle/Braton";
const EXAMPLAR = "/Lotus/Weapons/Tenno/LongGuns/Examplar/ExamplarRifle";
const FAMILY = "/Lotus/Weapons/Example/ModularBow/";
const HOUNDS = "/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetParts/";
const HOUND_BP = "/Lotus/Types/Recipes/ZanukaPetParts/";
const CHAMBERS = "/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/";

const item = (id: string, gameRef: string, name: string, tags: string[]): MarketItem => ({ id, slug: `slug_${id}`, gameRef, name, maxRank: null, subtypes: null, tags });
const inv = (item_id: string, name: string, category: string, quantity: number, mastered = false): InventoryRow => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });

const blueprint = item("bp", `${EXAMPLAR}Blueprint`, "Examplar Blueprint", ["blueprint", "weapon"]);
const barrel = item("barrel", `${EXAMPLAR}Barrel`, "Examplar Barrel", ["component", "weapon"]);
const stock = item("stock", "/Lotus/Types/Recipes/Weapons/WeaponParts/ExamplarStock", "Examplar Stock", ["component", "weapon"]);
/** A piece of a modular family no path here knows, and its blueprint. */
const limb = item("limb", `${FAMILY}Limb/LimbOne`, "Example Limb", ["component", "weapon"]);
const limbBp = item("limbbp", `${FAMILY}Limb/LimbOneBlueprint`, "Example Limb Blueprint", ["blueprint", "weapon"]);
/** New pieces of families MyOrbiter does know. */
const hound = item("hound", `${HOUND_BP}ZanukaPetPartHeadZBlueprint`, "Example Hound Blueprint", ["blueprint", "component"]);
const chamber = item("chamber", `${CHAMBERS}Barrel/SUModularSecondaryBarrelZPartBlueprint`, "Example Chamber Blueprint", ["blueprint", "component"]);
/** Known, or nothing anything is built from. */
const grip = item("grip", `${CHAMBERS}Handle/SUModularSecondaryHandleAPartBlueprint`, "Sample Grip Blueprint", ["blueprint", "component"]);
const knownHound = item("knownhound", `${HOUND_BP}ZanukaPetPartHeadABlueprint`, "Sample Hound Blueprint", ["blueprint", "component"]);
const ship = item("ship", "/Lotus/Types/Recipes/LandingCraftRecipes/ExampleShipHullBlueprint", "Example Ship Hull Blueprint", ["blueprint", "component"]);
const key = item("key", "/Lotus/Types/Keys/InfestedAladVKeyBlueprint", "Mutalist Alad V Nav Coordinate Blueprint", ["blueprint"]);
/** A key known by its name alone, and the lens blueprints warframe.market trades: no tag of theirs says lens, only their folder does. */
const namedKey = item("namedkey", "/Lotus/Types/Recipes/ExampleBossKeyBlueprint", "Jordas Precept Blueprint", ["blueprint"]);
const eidolonLens = item("eidolonlens", "/Lotus/Types/Recipes/Lens/ExampleEidolonLensBlueprint", "Eidolon Lens Blueprint", ["misc", "blueprint"]);
const luaLens = item("lualens", "/Lotus/Types/Recipes/Lens/ExampleLuaLensBlueprint", "Lua Lens Blueprint", ["misc", "blueprint"]);
const gem = item("gem", "/Lotus/Types/Items/Gems/Example/ExampleGemCutItem", "Example Gem", ["gem"]);
const fish = item("fish", "/Lotus/Types/Items/Fish/Example/ExampleFishItem", "Example Fish", ["fish"]);
const lens = item("lens", "/Lotus/Upgrades/Focus/ExampleLens", "Example Lens", ["lens", "component"]);
const resource = item("resource", "/Lotus/Types/Items/MiscItems/ExampleHeart", "Example Heart", ["resource"]);
const mutagen = item("mutagen", "/Lotus/Types/Friendly/Pets/CreaturePets/CreaturePetParts/Deimos/ExampleMutagen", "Example Mutagen", ["component"]);
const ALL = [blueprint, barrel, stock, limb, limbBp, hound, chamber, grip, knownHound, ship, key, namedKey, eidolonLens, luaLens, gem, fish, lens, resource, mutagen];

const examplar = { uniqueName: EXAMPLAR, name: "Examplar", category: "Primary", masterable: true, components: [{ uniqueName: blueprint.gameRef, name: "Blueprint", itemCount: 1 }, { uniqueName: barrel.gameRef, name: "Barrel", itemCount: 1 }, { uniqueName: stock.gameRef, name: "Stock", itemCount: 1 }] };
const limbItem = (masterable: boolean) => ({ uniqueName: limb.gameRef, name: "Example Limb", category: "Misc", type: "Bow Component", masterable, components: [{ uniqueName: limbBp.gameRef, name: "Blueprint", itemCount: 1 }] });
/** The same piece listed as the weapon it makes, not as a component. */
const limbBow = (masterable: boolean) => ({ ...limbItem(masterable), category: "Primary", type: "Bow" });

function model(held: InventoryRow[], more: object[] = []): Model {
  const catalog = [
    { uniqueName: BRATON, name: "Braton", category: "Primary", masterable: true },
    // Every hound and Solaris kitgun the item data here lists is mastered.
    { uniqueName: `${HOUNDS}ZanukaPetPartHeadA`, name: "Sample Hound", category: "Pets", type: "Pets", masterable: true, components: [{ uniqueName: knownHound.gameRef, name: "Blueprint", itemCount: 1 }] },
    { uniqueName: mutagen.gameRef, name: "Example Mutagen", category: "Pets", type: "Pet Parts", masterable: false, components: [] },
    ...more,
  ] as unknown as CatalogItem[];
  const done = [inv(BRATON, "Braton", "weapon", 1, true), inv(`${HOUNDS}ZanukaPetPartHeadA`, "Sample Hound", "companion", 1, true)];
  // The two Infested chambers the model always knows.
  const infested = ["Egg/InfModularBarrelEggPart", "Beam/InfModularBarrelBeamPart"].map((p) => inv(`/Lotus/Weapons/Infested/Pistols/InfKitGun/Barrels/InfBarrel${p}`, "Sample Chamber", "weapon", 0, true));
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [...done, ...infested, ...held],
    catalog,
    relics: [],
    prices: { prices: Object.fromEntries(ALL.map((x) => [x.name, 20])), trade_rate: Object.fromEntries(ALL.map((x) => [x.name, [5, 7, ""]])) },
  } as unknown as Bundle);
}
const heldAs = (it: MarketItem, quantity: number, category = it.tags!.includes("blueprint") ? "blueprint" : "resource") => inv(it.gameRef!, it.name, category, quantity);

/** Weapon parts sold as sets first, then parts; `everything`: Resources and more ticked too. */
function rulesFor(everything = true): SparesRules {
  const r = defaultSparesRules();
  r.gear.on = true;
  r.gear.sellAs = "setsFirst";
  r.resources.on = everything;
  return r;
}
const advice = { ...defaultAdvice(), platPerDucat: 0 };
const sellers = () => [0, 1, 2].map((i) => ({ id: `b${i}`, type: "sell" as const, platinum: 25, quantity: 1, rank: null, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } }));
const listing = (it: MarketItem, quantity: number, visible = true): MyOrder => ({ id: "a", itemId: it.id, type: "sell", platinum: 20, quantity, rank: null, subtype: null, visible, updatedAt: null });
const context = (m: Model, it: MarketItem, rules = rulesFor()) => ({ model: m, index: indexItems([it]), sell: defaultSellChoices(), advice, rules });

function plan(m: Model, it: MarketItem, orders: MyOrder[] = [], rules = rulesFor()) {
  const index = indexItems([it]);
  const targets = sellTargets(m, rules, advice, index, defaultSellChoices());
  const c = { model: m, index, orders, me, books: { [it.slug]: sellers() }, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell: defaultSellChoices(), advice } as unknown as BulkContext;
  return { offered: targets.filter((t) => !t.hold).reduce((n, t) => n + t.quantity, 0), actions: bulkPlan(c, rules, targets) };
}
const sent = (a: BulkAction) => (a.type === "update" ? [a.quantity, a.platinum] : a.type);
const check = (m: Model, it: MarketItem, quantity: number, manual: boolean, listed: MyOrder[] = []) => guardListing(context(m, it), { item: it, rank: null, subtype: null, quantity, platinum: 25, manual, listed });
const why = (g: ReturnType<typeof guardListing>) => (g.ok ? `went: ${g.audit}` : g.why);
const row = (m: Model, it: MarketItem) => spareRows(m, indexItems([it])).find((r) => r.name === it.name)!;

/** What the item data can't place: [what it is, its item, how it's held, what the item data lists besides]. */
const CASES: [string, MarketItem, string, object[]][] = [
  ["a new weapon's blueprint", blueprint, "blueprint", []],
  ["the same, filed as a resource", blueprint, "resource", []],
  ["a new weapon's part", barrel, "resource", []],
  ["a new weapon's part, by a weapon part's path", stock, "resource", []],
  ["the blueprint of a weapon listed without it", blueprint, "blueprint", [{ ...examplar, components: [] }]],
  ["a piece of a modular family nothing lists", limb, "resource", []],
  ["its blueprint", limbBp, "blueprint", []],
  ["a piece of an unknown modular family the item data lists", limb, "resource", [limbItem(false)]],
  ["the same, one that gives mastery", limb, "resource", [limbItem(true)]],
  ["its blueprint, listed", limbBp, "blueprint", [limbItem(false)]],
  ["the blueprint of a piece the item data lists as a weapon that gives no mastery", limbBp, "blueprint", [limbBow(false)]],
  ["the piece itself, listed so", limb, "resource", [limbBow(false)]],
  ["a new hound's blueprint, every listed hound mastered", hound, "blueprint", []],
  ["a new kitgun chamber's blueprint, every listed one mastered", chamber, "blueprint", []],
];

for (const [how, it, category, more] of CASES) {
  const holding = (n: number) => model([heldAs(it, n, category)], more);

  test(`${how}: one copy is kept, and Inventory says why`, () => {
    for (const n of [1, 2, 3]) {
      const r = row(holding(n), it);
      assert.deepEqual([r.quantity, r.keep, r.spare], [n, 1, n - 1]);
      assert.match(r.why, UNKNOWN);
      assert.doesNotMatch(r.why, /Nothing you still need|is mastered/, "nor claims to know");
    }
  });

  test(`${how}: Sell spares offers none, with or without Resources and more, and says why`, () => {
    for (const n of [1, 2, 3]) {
      const m = holding(n);
      for (const everything of [false, true]) assert.equal(plan(m, it, [], rulesFor(everything)).offered, 0, `${n} held`);
      const { actions } = plan(m, it);
      assert.deepEqual(actions.map(sent), ["skip"]);
      assert.match(actions[0].why, UNKNOWN);
      const tally = sparesPreview({ ...context(m, it), minPrice: 1 }, rulesFor());
      assert.equal(tally.gear.listings + tally.resources.listings, 0, "nor does its row count one");
    }
  });

  test(`${how}: a listing of it is never raised, only lowered to its spare copies or to what is held`, () => {
    assert.deepEqual(plan(holding(3), it, [listing(it, 1)]).actions.map(sent), ["skip"]);
    assert.deepEqual(plan(holding(3), it, [listing(it, 3)]).actions.map(sent), [[2, 20]]);
    assert.deepEqual(plan(holding(1), it, [listing(it, 1)]).actions.map(sent), ["skip"], "the only copy, listed by the player");
    assert.deepEqual(plan(holding(1), it, [listing(it, 2)]).actions.map(sent), [[1, 20]], "more than is held");
  });

  test(`${how}: the last check refuses any copy not asked for by hand`, () => {
    for (const n of [1, 2, 3]) for (let q = 1; q <= n; q++) assert.match(why(check(holding(n), it, q, false)), UNKNOWN, `${q} of ${n}`);
  });

  test(`${how}: by hand the last copy is refused, with the reason, and the rest go`, () => {
    for (const n of [1, 2, 3]) {
      const m = holding(n);
      if (n > 1) assert.equal(check(m, it, n - 1, true).ok, true, why(check(m, it, n - 1, true)));
      assert.match(why(check(m, it, n, true)), UNKNOWN);
      if (n > 1) assert.equal(check(m, it, 1, true, [listing(it, n - 1)]).ok, false, "with the others listed already");
      const now = spareNow(context(m, it), it, null, null, [])!;
      assert.deepEqual([now.free, now.spare], [n - 1, n - 1], "the form's own count");
      if (n === 1) assert.match(now.kept ?? "", UNKNOWN);
    }
  });
}

test("no rule counts it, by its tags or how it's filed: by hand the last copy is refused all the same", () => {
  // A warframe's part has no rule to be counted by, nor has a part filed as a Prime part.
  const framed = { ...barrel, tags: ["component", "warframe"] };
  for (const [it, category] of [[framed, "resource"], [barrel, "prime_part"]] as const) {
    for (const n of [1, 2]) {
      const m = model([heldAs(it, n, category)]);
      assert.equal(check(m, it, 1, false).ok, false);
      assert.match(why(check(m, it, n, true)), UNKNOWN, `${category}, ${n} held`);
      if (n > 1) assert.equal(check(m, it, 1, true).ok, true, why(check(m, it, 1, true)));
      const now = spareNow(context(m, it), it, null, null, [])!;
      assert.equal(now.free, n - 1);
      if (n === 1) assert.match(now.kept ?? "", UNKNOWN);
    }
    assert.match(why(check(model([heldAs(it, 1, category)]), it, 2, true)), /you hold 1/i, "more than is held is said as that");
  }
});

test("copies of one name under a known path and an unknown one: one more is kept than the known ones need", () => {
  const rows = [heldAs(barrel, 2), inv("/Lotus/Types/Recipes/Weapons/WeaponParts/ExamplarBarrelNew", barrel.name, "resource", 1)];
  for (const held of [rows, [...rows].reverse()]) {
    const m = model(held, [examplar]);
    assert.equal(plan(m, barrel).offered, 0);
    assert.equal(check(m, barrel, 1, false).ok, false);
    assert.equal(check(m, barrel, 3, true).ok, false);
  }
});

// ------------------------------------------------------------------ what stays as it was

test("once the item data lists the weapon, its parts are counted by what is still to build", () => {
  for (const it of [blueprint, barrel, stock]) {
    const m = model([heldAs(it, 3)], [examplar]);
    assert.deepEqual([row(m, it).keep, row(m, it).why], [1, "For Examplar"]);
    assert.equal(plan(m, it).offered, 2);
    assert.equal(check(m, it, 2, false).ok, true, why(check(m, it, 2, false)));
    const built = model([heldAs(it, 3), inv(EXAMPLAR, "Examplar", "weapon", 1, true)], [examplar]);
    assert.deepEqual([row(built, it).keep, row(built, it).why], [0, "Nothing you still need to build takes it"]);
    assert.equal(plan(built, it).offered, 3, "built and mastered: every copy can go");
    assert.equal(check(built, it, 3, true).ok, true);
  }
});

test("a part shared by a weapon that gives mastery and an item that gives none is counted by the weapon", () => {
  const twin = { ...examplar, uniqueName: `${EXAMPLAR}Skin`, name: "Examplar Twin", masterable: false };
  for (const more of [[examplar, twin], [twin, examplar]]) {
    const r = row(model([heldAs(blueprint, 3)], more), blueprint);
    assert.deepEqual([r.keep, r.spare], [1, 2]);
    assert.doesNotMatch(r.why, UNKNOWN);
  }
});

test("known modular pieces, ship parts, keys, gems, fish, lenses, mutagens and resources go as before", () => {
  // Grips aren't in the item data at all, so a kitgun's is known by its family alone.
  for (const it of [knownHound, grip, ship, key, namedKey, eidolonLens, luaLens, gem, fish, lens, mutagen, resource]) {
    const m = model([heldAs(it, 2)]);
    const r = row(m, it);
    assert.deepEqual([r.keep, r.spare], [0, 2], it.name);
    assert.doesNotMatch(r.why, UNKNOWN);
    assert.equal(plan(m, it).offered, 2, it.name);
    // A plain resource has no rule the last check counts it by, so it goes by hand only.
    if (it !== resource) assert.equal(check(m, it, 2, false).ok, true, why(check(m, it, 2, false)));
    assert.equal(check(m, it, 2, true).ok, true, why(check(m, it, 2, true)));
  }
});

test("a family with a piece still to master keeps every copy, a new piece's too, in its own words", () => {
  const more = [{ uniqueName: `${HOUNDS}ZanukaPetPartHeadB`, name: "Other Hound", category: "Pets", type: "Pets", masterable: true, components: [] }];
  const r = row(model([heldAs(hound, 2)], more), hound);
  assert.deepEqual([r.keep, r.spare], [2, 0]);
  assert.match(r.why, /1 hound still to master/);
});

test("nothing the demo item data lists is called unknown, however it is held", () => {
  const bundle = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
  // Every part and blueprint an item is built from, tagged as one, and every catalogued modular piece.
  const parts = new Map<string, MarketItem>();
  for (const i of bundle.catalog as unknown as CatalogItem[]) {
    if (/ Prime\b/.test(i.name)) continue;
    const pieces = (i.components ?? []).filter((c) => /Blueprint$/.test(c.uniqueName) || /\/(WeaponParts|WarframeRecipes|Mechs)\//.test(c.uniqueName));
    for (const c of pieces) parts.set(c.uniqueName, item(c.uniqueName, c.uniqueName, `${i.name} ${c.name} ${parts.size}`, [/Blueprint$/.test(c.uniqueName) ? "blueprint" : "component"]));
    if (/ZanukaPetPart|MoaPetParts|SUModular|InfKitGun|ModularMelee|OperatorAmplifiers|CreaturePetParts|Hoverboard/.test(i.uniqueName)) parts.set(i.uniqueName, item(i.uniqueName, i.uniqueName, `${i.name} piece ${parts.size}`, ["component"]));
  }
  const items = [...parts.values()];
  assert.ok(items.length > 700, `${items.length}`);
  const prices = { ...bundle.prices, prices: Object.fromEntries(items.map((i) => [i.name, 20])) };
  // Everything mastered: a family's own rule then keeps nothing either.
  const mastered = (bundle.catalog as unknown as CatalogItem[]).filter((i) => i.masterable).map((i) => inv(i.uniqueName, i.name, "weapon", 0, true));
  const m = buildModel({ ...bundle, inventory: [...mastered, ...items.map((i) => heldAs(i, 2))], prices } as unknown as Bundle);
  const rows = spareRows(m, indexItems(items));
  const counted = new Set(rows.map((r) => r.unique));
  assert.ok(items.filter((i) => counted.has(i.gameRef!)).length > 700, "they are all counted");
  assert.deepEqual(rows.filter((r) => UNKNOWN.test(r.why)).map((r) => r.unique), []);
});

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

test("Sell spares, planned and applied, sends nothing, and no rule shows a hidden one again", async () => {
  const settings: MarketSettings = { ...defaultMarketSettings(), auto: true, minPrice: 1, minShare: 0, spares: rulesFor() };
  for (const [how, it, category, more] of CASES) for (const n of [1, 2]) {
    const writes: string[] = [];
    const m = model([heldAs(it, n, category)], more);
    let mine: MyOrder[] = [];
    market.items = async () => [it];
    market.myOrders = async () => mine.map((o) => ({ ...o }));
    market.book = (async () => sellers()) as never;
    market.create = (async () => (writes.push("create"), listing(it, 1))) as never;
    market.update = (async () => (writes.push("update"), {})) as never;
    market.remove = (async () => void writes.push("remove")) as never;
    mkt.items = [];
    mkt.orders = [];
    mkt.model = m;
    await mkt.planBulk(m, settings, advice);
    assert.equal(mkt.error, null);
    await mkt.applyBulk(m, settings, advice);
    assert.deepEqual(writes, [], `${how}, ${n} held`);
    mine = [listing(it, 1, false)];
    mkt.items = [it];
    mkt.orders = mine.map((o) => ({ ...o }));
    assert.equal(await mkt.showHidden(mkt.orders), 0);
    assert.deepEqual(writes, [], `${how}, ${n} held, hidden`);
  }
});
