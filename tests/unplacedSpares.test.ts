// What Sell spares holds back, with the reason, when the item data leaves out what a copy is for:
//  - a part it can't place that sells less than once a day, or has no trade count yet: an existing
//    listing still comes down to the spare copies, as one that sells daily does;
//  - a whole set, Prime or not, whose blueprint isn't among the parts it is counted by: the one
//    blueprint held may be the copy kept to build with, or not be held at all.
// By hand each goes as before; the listing form says what can't be told.
// Every name is made up and every market call is replaced; nothing reaches the network.
import "./support/runes";
import { readFileSync } from "node:fs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultAdvice, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import { bulkPlan, sellTargets, setWithoutBlueprint, sparesPreview, SET_NO_BLUEPRINT, UNKNOWN_PART, UNPLACED_PRIME, type BulkAction, type BulkContext } from "../src/lib/core/bulk";
import { cantTellLine, guardListing, SET_NO_BLUEPRINT_WARNING, spareNow, UNKNOWN_SET_WARNING } from "../src/lib/core/listGuard";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, gearSetParts, type Model } from "../src/lib/core/model";
import { defaultSellChoices } from "../src/lib/core/spares";
import { defaultSparesRules, type SparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const { mkt } = await import("../src/lib/marketStore.svelte");

const real = { ...market };
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } as never;
const item = (id: string, gameRef: string, name: string, tags: string[]): MarketItem => ({ id, slug: `slug_${id}`, gameRef, name, maxRank: null, subtypes: null, tags });
const inv = (item_id: string, name: string, category: string, quantity: number, mastered = false): InventoryRow => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });

const BRATON = "/Lotus/Weapons/Tenno/Rifle/Braton";
const PARTS = "/Lotus/Types/Recipes/Weapons/WeaponParts/";
/** Parts the item data can't place: a new weapon's, and a new Prime's. */
const grip = item("grip", `${PARTS}ExampleGripNew`, "Example Grip", ["component", "weapon"]);
const primeGrip = item("pgrip", `${PARTS}PrimeExampleGripNew`, "Example Prime Grip", ["prime", "component", "weapon"]);

/** A Prime and a Vandal of a barrel and a stock, their blueprints listed or not. */
const PRIME = "/Lotus/Weapons/Tenno/LongGuns/PrimeSample/PrimeSampleRifle";
const VANDAL = "/Lotus/Weapons/Tenno/LongGuns/VandalSample/VandalSampleRifle";
const MECH = "/Lotus/Powersuits/EntratiMech/SampleTech";
const primeSet = item("pset", PRIME, "Sample Prime Set", ["prime", "set", "weapon"]);
const vandalSet = item("vset", VANDAL, "Sample Vandal Set", ["set", "weapon"]);
const mechSet = item("mset", MECH, "Samplerig Set", ["set", "warframe"]);
const newSet = item("nset", "/Lotus/Weapons/Tenno/LongGuns/Unheard/UnheardRifle", "Unheard Set", ["set", "weapon"]);

type Shape = "listed" | "missing" | "elsewhere";
/**
 * The item data's entry: `listed` has its blueprint among the counted parts, `missing` has none,
 * and `elsewhere` lists one the count leaves out (a Prime's with no ducats, a weapon's outside
 * the recipes folder).
 */
function entry(unique: string, name: string, shape: Shape) {
  const prime = unique === PRIME;
  const stem = `${PARTS}${name.replace(/ /g, "")}`;
  const bp = { uniqueName: shape === "elsewhere" && !prime ? `${unique}Blueprint` : `/Lotus/Types/Recipes/Weapons/${name.replace(/ /g, "")}Blueprint`, name: "Blueprint", itemCount: 1, ...(prime && shape === "listed" ? { ducats: 15 } : {}) };
  return {
    uniqueName: unique, name, category: "Primary", masterable: true, ...(prime ? { isPrime: true } : {}),
    components: [...(shape === "missing" ? [] : [bp]), ...["Barrel", "Stock"].map((p) => ({ uniqueName: `${stem}${p}`, name: p, itemCount: 1, ...(prime ? { ducats: 15 } : {}) }))],
  };
}

function model(held: InventoryRow[], catalog: object[] = [], rate: number | null = 5): Model {
  const names = [grip, primeGrip, primeSet, vandalSet, mechSet, newSet].map((x) => x.name).concat(["Sample Prime", "Sample Vandal"].flatMap((n) => ["Blueprint", "Barrel", "Stock"].map((p) => `${n} ${p}`)));
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [inv(BRATON, "Braton", "weapon", 1, true), ...held],
    catalog: [{ uniqueName: BRATON, name: "Braton", category: "Primary", masterable: true }, ...catalog] as unknown as CatalogItem[],
    relics: [],
    prices: { prices: Object.fromEntries(names.map((n) => [n, / Set$/.test(n) ? 80 : 20])), trade_rate: rate == null ? {} : Object.fromEntries(names.map((n) => [n, [rate, 7, ""]])) },
  } as unknown as Bundle);
}
/** `n` of each part of the sample Prime or Vandal, its blueprint too when `bp`. */
function parts(set: MarketItem, n: number, shape: Shape, bp = n, extra: InventoryRow[] = []): Model {
  const name = set.name.replace(/ Set$/, "");
  const e = entry(set.gameRef!, name, shape);
  const rows = e.components.map((c) => inv(c.uniqueName, `${name} ${c.name}`, set === primeSet ? "prime_part" : c.name === "Blueprint" ? "blueprint" : "resource", c.name === "Blueprint" ? bp : n));
  return model([...rows, ...extra], [e]);
}
const built = (set: MarketItem) => inv(set.gameRef!, set.name.replace(/ Set$/, ""), "weapon", 1, true);

function rulesFor(sellAs: "setsFirst" | "sets" | "parts" = "setsFirst"): SparesRules {
  const r = defaultSparesRules();
  r.prime.on = r.gear.on = r.resources.on = true;
  r.prime.sellAs = r.gear.sellAs = sellAs;
  return r;
}
const advice = { ...defaultAdvice(), platPerDucat: 0 };
const sellers = (platinum = 85) => [0, 1, 2].map((i) => ({ id: `b${i}`, type: "sell" as const, platinum, quantity: 1, rank: null, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } }));
const listing = (it: MarketItem, quantity: number, visible = true, platinum = 70): MyOrder => ({ id: "a", itemId: it.id, type: "sell", platinum, quantity, rank: null, subtype: null, visible, updatedAt: null });
const context = (m: Model, it: MarketItem, rules = rulesFor()) => ({ model: m, index: indexItems([it]), sell: defaultSellChoices(), advice, rules });
function plan(m: Model, it: MarketItem, orders: MyOrder[] = [], rules = rulesFor(), adv = advice): BulkAction[] {
  const index = indexItems([it]);
  const c = { model: m, index, orders, me, books: { [it.slug]: sellers() }, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell: defaultSellChoices(), advice: adv } as unknown as BulkContext;
  return bulkPlan(c, rules, sellTargets(m, rules, adv, index, defaultSellChoices())).filter((a) => (a.type === "skip" ? a.itemId : a.item.id) === it.id);
}
const sent = (a: BulkAction) => (a.type === "update" ? [a.quantity, a.platinum] : a.type);
const check = (m: Model, it: MarketItem, quantity: number, manual: boolean) => guardListing(context(m, it), { item: it, rank: null, subtype: null, quantity, platinum: 85, manual });
const why = (g: ReturnType<typeof guardListing>) => (g.ok ? `went: ${g.audit}` : g.why);

// ------------------------------------------------------------------ slow sellers

/** [the part, its reason, the copies counted as spare of `n` held] */
const SLOW: [string, MarketItem, string, (n: number) => number][] = [
  ["a part that isn't Prime", grip, UNKNOWN_PART, (n) => n - 1],
  ["a Prime part", primeGrip, UNPLACED_PRIME, (n) => n],
];
for (const [how, it, reason, spare] of SLOW) for (const [rateWords, rate] of [["no trade count", null], ["under one sale a day", 0.4], ["a sale a day", 1]] as const) {
  const holding = (n: number) => model([inv(it.gameRef!, it.name, "resource", n)], [], rate);

  test(`${how} the item data can't place, ${rateWords}: held back with the reason, and never put up`, () => {
    assert.equal(holding(3).tradesPerDay(it.name), rate);
    for (const n of [2, 3]) {
      const got = plan(holding(n), it);
      assert.deepEqual(got.map(sent), ["skip"], `${n} held`);
      assert.equal(got[0].why, reason);
    }
  });

  test(`${how} the item data can't place, ${rateWords}: a listing is lowered to the spare copies, its price kept`, () => {
    const s = spare(3);
    for (let listed = 1; listed <= 4; listed++) {
      const got = plan(holding(3), it, [listing(it, listed)]);
      assert.deepEqual(got.map(sent), [listed > s ? [s, 70] : "skip"], `${listed} listed of 3 held`);
    }
  });
}

test("a slow part the item data places is still left out without a line, as before", () => {
  const e = entry(VANDAL, "Sample Vandal", "listed");
  const barrel = item("barrel", e.components[1].uniqueName, "Sample Vandal Barrel", ["component", "weapon"]);
  const m = model([built(vandalSet), inv(barrel.gameRef!, barrel.name, "resource", 3)], [e], 0.4);
  assert.deepEqual(plan(m, barrel), []);
});

// ------------------------------------------------------------------ whole sets with no blueprint counted

for (const [how, set] of [["a Prime set", primeSet], ["a weapon set", vandalSet]] as const) for (const shape of ["missing", "elsewhere"] as const) {
  const words = `${how} whose blueprint is ${shape === "missing" ? "not listed" : "listed but not counted"}`;

  test(`${words}: never offered, and the plan says why, built or not`, () => {
    for (const extra of [[], [built(set)]]) {
      const m = parts(set, 2, shape, 1, extra);
      const got = plan(m, set);
      assert.deepEqual(got.map(sent), ["skip"]);
      assert.equal(got[0].why, SET_NO_BLUEPRINT);
      assert.equal(got[0].ruleText, "Blueprint not counted");
      const tally = sparesPreview({ ...context(m, set), minPrice: 1 }, rulesFor("sets"));
      assert.equal(tally.prime.listings + tally.gear.listings, 0, "nor does its row count one");
      assert.ok(!check(m, set, 1, false).ok);
      assert.ok(why(check(m, set, 1, false)).includes(SET_NO_BLUEPRINT), "the last check, for anything not by hand");
    }
  });

  test(`${words}: a listing is never raised or repriced, only lowered to the sets counted`, () => {
    const m = parts(set, 3, shape, 1, [built(set)]);
    for (const [listed, want] of [[1, "skip"], [3, "skip"], [4, [3, 70]]] as const) assert.deepEqual(plan(m, set, [listing(set, listed)]).map(sent), [want], `${listed} listed`);
    // One set kept to build: only two are counted as spare.
    assert.deepEqual(plan(parts(set, 3, shape, 1), set, [listing(set, 3)]).map(sent), [[2, 70]]);
  });

  test(`${words}: by hand it goes as before, and the form says what can't be told`, () => {
    const m = parts(set, 2, shape, 1);
    assert.equal(check(m, set, 1, true).ok, true, why(check(m, set, 1, true)));
    const now = spareNow(context(m, set), set, null, null, []);
    assert.equal(now?.free, 1);
    assert.equal(cantTellLine(context(m, set), set, 1, now), SET_NO_BLUEPRINT_WARNING);
  });
}

test("a set whose blueprint is counted goes as before, and the form says nothing of it", () => {
  for (const set of [primeSet, vandalSet]) {
    const m = parts(set, 2, "listed");
    assert.deepEqual(plan(m, set).map(sent), ["create"], set.name);
    assert.deepEqual(plan(m, set, [listing(set, 2)]).map(sent), [[1, 85]], set.name);
    assert.equal(check(m, set, 1, false).ok, true);
    assert.equal(cantTellLine(context(m, set), set, 1, spareNow(context(m, set), set, null, null, [])), null);
  }
});

test("a Necramech's set is its parts alone, so its blueprint isn't missed", () => {
  const pod = "/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/Mechs/SamplePodItem";
  const e = { uniqueName: MECH, name: "Samplerig", category: "Warframes", type: "Necramech", masterable: true, components: [{ uniqueName: "/Lotus/Types/Recipes/Mechs/SampleBlueprint", name: "Blueprint", itemCount: 1 }, { uniqueName: pod, name: "Samplerig Pod", itemCount: 1 }] };
  const m = model([inv(pod, "Samplerig Pod", "resource", 2)], [e]);
  assert.equal(setWithoutBlueprint(m, MECH), false);
  assert.deepEqual(plan(m, mechSet).map(sent), ["create"]);
});

test("a Prime set worth more as ducats still comes down, whatever its blueprint", () => {
  const m = parts(primeSet, 2, "missing", 0);
  const ducats = { ...advice, platPerDucat: 5 };
  const got = plan(m, primeSet, [listing(primeSet, 1)], rulesFor(), ducats);
  assert.deepEqual(got.map(sent), ["remove"]);
  // Its daily price beats its ducats (30 at 1p), the price it is listed at doesn't.
  const cheap = plan(m, primeSet, [listing(primeSet, 1, true, 20)], rulesFor(), { ...advice, platPerDucat: 1 });
  assert.deepEqual(cheap.map(sent), ["remove"]);
});

test("every set the demo item data lists has its blueprint counted, but for one it files with the weapon", () => {
  const m = buildModel(JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle);
  const sets = [...m.catalogByUnique.values()].filter((i) => m.partsByParent.has(i.uniqueName) || gearSetParts(m, i.uniqueName));
  assert.ok(sets.length > 600, `${sets.length}`);
  assert.deepEqual(sets.filter((i) => setWithoutBlueprint(m, i.uniqueName)).map((i) => i.name), ["Vinquibus"]);
});

// ------------------------------------------------------------------ the form's words

test("a set the item data doesn't know goes by hand as before, and the form says it can't tell", () => {
  const m = model([]);
  assert.equal(check(m, newSet, 1, true).ok, true);
  assert.equal(check(m, newSet, 1, false).ok, false, "never by itself");
  assert.equal(spareNow(context(m, newSet), newSet, null, null, []), null);
  assert.equal(cantTellLine(context(m, newSet), newSet, 1, null), UNKNOWN_SET_WARNING);
  assert.equal(cantTellLine(context(m, newSet), newSet, 0, null), null, "only its price changed");
  const unread = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: {} } } as never);
  assert.equal(cantTellLine(context(unread, newSet), newSet, 1, null), null, "nothing read: said in words of its own");
  const mods = { ...newSet, tags: ["mod", "set"] };
  assert.equal(cantTellLine(context(m, mods), mods, 1, null), null);
});

test("the last copy of a Prime part the item data can't place goes by hand, and the form says so first", () => {
  const m = model([inv(primeGrip.gameRef!, primeGrip.name, "resource", 3)]);
  const c = context(m, primeGrip);
  const line = (quantity: number, listed: MyOrder[] = []) => cantTellLine(c, primeGrip, quantity, spareNow(c, primeGrip, null, null, listed));
  assert.equal(check(m, primeGrip, 3, true).ok, true);
  assert.equal(line(2), null, "one is left");
  assert.match(line(3) ?? "", /can.t place this Prime item.*every copy counted as spare/);
  assert.match(line(1, [listing(primeGrip, 2)]) ?? "", /can.t place this Prime item/, "the others listed already");
  assert.equal(cantTellLine(context(m, grip), grip, 1, null), null);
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

test("planned and applied, only the lowering is sent, and no rule shows a hidden one again", async () => {
  const settings: MarketSettings = { ...defaultMarketSettings(), auto: true, minPrice: 1, minShare: 0, spares: rulesFor() };
  const slow = (it: MarketItem) => model([inv(it.gameRef!, it.name, "resource", 3)], [], null);
  // [the item, the model, more than its spare copies, the spare copies]
  const cases: [MarketItem, Model, number, number][] = [
    [grip, slow(grip), 3, 2],
    [primeGrip, slow(primeGrip), 4, 3],
    [primeSet, parts(primeSet, 3, "missing"), 3, 2],
    [vandalSet, parts(vandalSet, 3, "missing"), 3, 2],
  ];
  for (const [it, m, over, spare] of cases) for (const listed of [0, 1, over]) {
    const writes: string[] = [];
    let mine = listed ? [listing(it, listed)] : [];
    market.items = async () => [it];
    market.myOrders = async () => mine.map((o) => ({ ...o }));
    market.book = (async () => sellers()) as never;
    market.create = (async () => (writes.push("create"), listing(it, 1))) as never;
    market.update = (async (_: string, c: object) => (writes.push(JSON.stringify(c)), (mine = mine.map((o) => ({ ...o, ...c }))), {})) as never;
    market.remove = (async () => void writes.push("remove")) as never;
    mkt.items = [];
    mkt.orders = [];
    mkt.model = m;
    await mkt.planBulk(m, settings, advice);
    assert.equal(mkt.error, null);
    await mkt.applyBulk(m, settings, advice);
    assert.equal(writes.length, listed === over ? 1 : 0, `${it.name}, ${listed} listed: ${writes.join()}`);
    if (listed === over) assert.deepEqual(mine.map((o) => [o.quantity, o.platinum]), [[spare, 70]], it.name);
    writes.length = 0;
    mine = [listing(it, 1, false)];
    mkt.items = [it];
    mkt.orders = mine.map((o) => ({ ...o }));
    assert.equal(await mkt.showHidden(mkt.orders), 0, it.name);
    assert.deepEqual(writes, [], `${it.name}, hidden`);
  }
});
