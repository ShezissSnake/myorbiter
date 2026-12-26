// A weapon the game trades whole (a Prisma, a syndicate's) is offered only as long as it was never
// used: what is held for a listing, the listing form's count, the last check and the words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { bulkPlan, kindOfItem } from "../src/lib/core/bulk";
import { cantTellLine, guardListing, raiseLine, spareNow, tooManyLine } from "../src/lib/core/listGuard";
import { heldFor, holdings, indexItems, overListed, type MarketItem, type MyOrder } from "../src/lib/core/market";
import type { GearCopy } from "../src/lib/core/notNeeded";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem } from "../src/lib/core/types";
import { holdWords, usedOf } from "../src/lib/core/usedCopy";
import research from "../src/lib/data/acquisition.json";

const W = "/Lotus/Weapons/";
const GORGON = `${W}PrismaGorgon`;
const ZYLOK = `${W}Zylok`;
const LASER = "/Lotus/Types/Sentinels/PrismaBurstLaser";
const SHADE = "/Lotus/Types/Sentinels/PrismaShade";
const WRAITH = `${W}KarakWraith`;
const cat = (uniqueName: string, name: string, productCategory: string, extra: Partial<CatalogItem> = {}): CatalogItem => ({ uniqueName, name, category: "x", productCategory, masterable: true, ...extra });
const CATALOG = [
  cat(GORGON, "Prisma Gorgon", "LongGuns", { tradable: true }),
  cat(ZYLOK, "Zylok", "Pistols", { tradable: false }),
  cat(LASER, "Prisma Burst Laser", "SentinelWeapons", { tradable: false }),
  cat(SHADE, "Prisma Shade", "Sentinels", { tradable: true }),
  cat(WRAITH, "Karak Wraith", "LongGuns", { tradable: true, components: [{ uniqueName: `${W}KarakWraithBlueprint`, name: "Blueprint" }] }),
];
const market = (unique: string, tags = ["weapon", "primary"]): MarketItem => {
  const name = CATALOG.find((c) => c.uniqueName === unique)!.name;
  return { id: name, slug: name.toLowerCase().replaceAll(" ", "_"), gameRef: unique, name, maxRank: null, subtypes: null, tags } as MarketItem;
};
const model = (unique: string, quantity: number, gear: GearCopy[] | null) =>
  buildModel(
    { observed_at: Date.now() / 1000, inventory: [{ item_id: unique, name: CATALOG.find((c) => c.uniqueName === unique)!.name, category: "weapon", quantity, mastered: true, image_name: null, rank: null, max_rank: null }], catalog: CATALOG, relics: [], prices: null } as Bundle,
    undefined, null, null, null, null, gear,
  );
const copy = (extra: object = {}, type = GORGON): GearCopy => ({ type, f: 0, p: 0, s: "LongGuns", ...extra });
const one = { rank: null, subtype: null };
const ctx = (m: ReturnType<typeof model>, it: MarketItem) => ({ model: m, index: indexItems([it]), fullMode: true });
const list = (m: ReturnType<typeof model>, it: MarketItem, quantity = 1, more: object = {}) => guardListing(ctx(m, it), { item: it, ...one, quantity, platinum: 45, manual: true, ...more });

// What each state lets go: [the copies read, held, tradable or untold, untold].
const STATES: [string, GearCopy[] | null, number, number, number][] = [
  ["affinity", [copy({ x: 1 })], 1, 0, 0],
  ["Forma", [copy({ p: 1 })], 1, 0, 0],
  ["a Catalyst", [copy({ f: 1 })], 1, 0, 0],
  ["never used", [copy()], 1, 1, 0],
  ["one of each", [copy({ x: 9 }), copy()], 2, 1, 0],
  ["no section read", [{ type: GORGON, f: 0, p: 0 }], 1, 1, 1],
  ["only an Exilus Adapter", [copy({ f: 2 })], 1, 1, 1],
  ["gear not read", null, 2, 2, 2],
  ["fewer copies read than held", [copy({ x: 9 })], 3, 2, 2],
  ["more copies read than held: which one went isn't known", [copy({ x: 9 }), copy()], 1, 1, 1],
  ["more read than held, all used", [copy({ x: 9 }), copy({ x: 9 })], 1, 0, 0],
];

for (const [state, gear, held, free, untold] of STATES)
  test(`${state}: only what may be never used is held for a listing or let through`, () => {
    const it = market(GORGON);
    const m = model(GORGON, held, gear);
    assert.deepEqual(holdings(m, it), [{ rank: null, subtype: null, count: held }], "the player still holds them all");
    assert.equal(heldFor(m, it, one), free);
    const now = spareNow(ctx(m, it), it, null, null, [])!;
    assert.deepEqual([now.free, now.spare], [free, free]);
    for (let n = 1; n <= held + 1; n++) assert.equal(list(m, it, n).ok, n <= free, `${n} by hand`);
    if (free) assert.equal(list(m, it, 1, { listedElsewhere: free }).ok, false, "less what is listed already");
    assert.equal(list(m, it, 1, { manual: false }).ok, false, "never by itself");
    // The words where it can't be told, in the form and asked first on Orders.
    const say = cantTellLine(ctx(m, it), it, Math.max(1, free), now);
    if (untold && free) {
      assert.match(say ?? "", /^MyOrbiter can't tell whether .*only a never-used copy \(no affinity, Forma or Orokin Catalyst\) can be traded/);
      assert.equal(raiseLine(ctx(m, it), it, free, now), say);
    } else assert.equal(say, null);
  });

test("a refusal says why, and never that a held weapon isn't held", () => {
  const it = market(GORGON);
  const used = list(model(GORGON, 1, [copy({ x: 9 })]), it);
  assert.deepEqual(used, { ok: false, why: "Didn't list Prisma Gorgon: The one you hold was used, and only a never-used copy (no affinity, Forma or Orokin Catalyst) can be traded" });
  const m = model(GORGON, 2, [copy({ x: 9 }), copy()]);
  const two = list(m, it, 2);
  assert.equal(two.ok ? "" : two.why, "Didn't list Prisma Gorgon: 1 of the 2 you hold was used, and only a never-used copy (no affinity, Forma or Orokin Catalyst) can be traded");
  const now = spareNow(ctx(m, it), it, null, null, [])!;
  assert.match(tooManyLine({ available: 1, room: 1, quantity: 2, merging: false, existingQty: null, now }), /the 1 you can spare; 1 of the 2 you hold was used/);
  const none = spareNow(ctx(model(GORGON, 1, [copy({ x: 9 })]), it), it, null, null, [])!;
  assert.match(none.kept ?? "", /^the one you hold was used/);
  // None held at all: as before.
  const other = list(model(ZYLOK, 1, null), it);
  assert.equal(other.ok ? "" : other.why, "Didn't list Prisma Gorgon: You hold 0");
});

test("copies known to be never used go first: the question comes only past them", () => {
  const it = market(GORGON);
  const m = model(GORGON, 2, [copy(), copy({ f: 2 })]);
  const now = spareNow(ctx(m, it), it, null, null, []);
  assert.equal(cantTellLine(ctx(m, it), it, 1, now), null);
  assert.match(cantTellLine(ctx(m, it), it, 2, now) ?? "", /can't tell whether 1 of the 2 you hold was used/);
});

test("gear the item data denies but the wiki lists goes by the same rule, a sentinel by its Reactor", () => {
  assert.equal(heldFor(model(ZYLOK, 1, [copy({ x: 1 }, ZYLOK)]), market(ZYLOK), one), 0);
  assert.equal(heldFor(model(ZYLOK, 1, [copy({}, ZYLOK)]), market(ZYLOK), one), 1);
  const shade = list(model(SHADE, 1, [copy({ f: 1 }, SHADE)]), market(SHADE, ["sentinel"]));
  assert.match(shade.ok ? "" : shade.why, /Orokin Reactor/);
});

test("the Prisma Burst Laser may be tradable: said so before listing, and in how to get it", () => {
  const it = market(LASER);
  const m = model(LASER, 1, [copy({}, LASER)]);
  assert.match(cantTellLine(ctx(m, it), it, 1, spareNow(ctx(m, it), it, null, null, [])) ?? "", /isn't settled/);
  const used = list(model(LASER, 1, [copy({ x: 1 }, LASER)]), it);
  assert.match(used.ok ? "" : used.why, /may be tradable$/);
  const how = (research as Record<string, { how: string }>)["Prisma Burst Laser"].how;
  assert.match(how, /may be tradable/);
  assert.doesNotMatch(how, /can (also )?be bought/);
});

test("anything else is counted as before: gear built from parts, and with no inventory read", () => {
  assert.equal(usedOf(model(WRAITH, 1, [copy({ x: 9 }, WRAITH)]), market(WRAITH)), null);
  assert.equal(heldFor(model(WRAITH, 1, [copy({ x: 9 }, WRAITH)]), market(WRAITH), one), 1);
  const empty = buildModel({ observed_at: null, inventory: [], catalog: CATALOG, relics: [], prices: null } as unknown as Bundle);
  assert.equal(heldFor(empty, market(GORGON), one), null);
  assert.equal(list(empty, market(GORGON)).ok, true, "a console: as typed");
});

test("with no inventory read the form still says only a never-used copy can be traded, and it goes as typed", () => {
  const empty = buildModel({ observed_at: null, inventory: [], catalog: CATALOG, relics: [], prices: null } as unknown as Bundle);
  const say = (it: MarketItem, quantity = 1) => cantTellLine(ctx(empty, it), it, quantity, spareNow(ctx(empty, it), it, null, null, []));
  const line = "MyOrbiter can't tell whether yours was used: only a never-used copy (no affinity, Forma or Orokin Catalyst) can be traded, so check in game before listing.";
  assert.equal(say(market(GORGON)), line);
  assert.equal(say(market(ZYLOK), 2), line);
  assert.equal(say({ ...market(GORGON), gameRef: null } as unknown as MarketItem), line, "found by its name");
  assert.match(say(market(SHADE, ["sentinel"])) ?? "", /Forma or Orokin Reactor\) can be traded/);
  assert.match(say(market(LASER)) ?? "", /Orokin Catalyst\) may be tradable, so check/);
  assert.equal(say(market(GORGON), 0), null, "only its price changed");
  assert.equal(say(market(WRAITH)), null, "built from parts");
  assert.equal(say(market(GORGON, ["weapon", "set"])), null);
  assert.equal(say({ ...market(GORGON), gameRef: "/Lotus/Unknown", name: "Unknown" }), null, "not in the item data");
  assert.equal(list(empty, market(GORGON), 2).ok, true, "said, never refused");
  assert.equal(raiseLine(ctx(empty, market(GORGON)), market(GORGON), 2, null), line, "Orders asks with the same words");
  assert.equal(raiseLine(ctx(empty, market(WRAITH)), market(WRAITH), 2, null), null, "and of nothing else");
});

test("so does it with no item data either (a console where TennoScope never ran)", () => {
  const bare = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: null } as unknown as Bundle);
  const say = (gameRef: string | null, tags: string[], quantity = 1) => {
    const it = { ...market(GORGON), gameRef, tags } as MarketItem;
    return cantTellLine(ctx(bare, it), it, quantity, null);
  };
  assert.match(say(GORGON, ["weapon", "primary"]) ?? "", /^MyOrbiter can't tell whether yours was used: only a never-used copy \(no affinity, Forma or Orokin Catalyst\) can be traded/);
  assert.match(say("/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit", ["sentinel"]) ?? "", /Orokin Reactor\) can be traded/);
  assert.match(say("/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaser", ["weapon"]) ?? "", /Orokin Catalyst\) may be tradable/);
  assert.equal(say(GORGON, ["weapon"], 0), null);
  // What else warframe.market lists under those paths, or anywhere else.
  for (const tag of ["set", "mod", "blueprint", "component"]) assert.equal(say(GORGON, ["weapon", tag]), null, tag);
  assert.equal(say("/Lotus/Types/Recipes/Weapons/WeaponParts/PrimeBarrel", ["weapon"]), null);
  assert.equal(say(null, ["weapon"]), null);
  const items = JSON.parse(readFileSync(new URL("../demo/dev-market-items.json", import.meta.url), "utf8")) as MarketItem[];
  assert.deepEqual(items.filter((it) => cantTellLine(ctx(bare, it), it, 1, null)).map((it) => it.name), [], "no item of the demo list is gear traded whole");
});

test("a listing of a used one is flagged with what is true, never taken down or logged as a sale by the plan", () => {
  const it = market(GORGON);
  const m = model(GORGON, 1, [copy({ x: 9 })]);
  const order = { id: "o", itemId: it.id, rank: null, subtype: null, quantity: 1, platinum: 45, visible: true, type: "sell" } as unknown as MyOrder;
  assert.equal(overListed([order], (o) => heldFor(m, it, o)).shown.length, 1);
  assert.equal(holdWords(usedOf(m, it), 0), "you hold 1 but it was used");
  assert.equal(holdWords(usedOf(model(GORGON, 3, [copy({ x: 9 }), copy({ x: 9 }), copy()]), it), 1), "you hold 3 but 2 were used");
  assert.equal(holdWords(null, 2), "you hold 2");
  assert.equal(kindOfItem(m, it), null);
  // Nor one for more copies than are held: the plan looks after no gear traded whole.
  for (const quantity of [1, 2]) assert.deepEqual(bulkPlan({ model: m, index: indexItems([it]), orders: [{ ...order, quantity }], competitors: new Map(), paused: [] } as never, defaultSparesRules(), []), []);
});

test("were warframe.market to tag it as a part, none goes at all, as before, and the plan leaves its listing alone", () => {
  const it = market(GORGON, ["weapon", "component"]);
  for (const gear of [[copy({ x: 9 })], [copy()], null]) {
    const m = model(GORGON, 1, gear);
    assert.equal(spareNow(ctx(m, it), it, null, null, [])?.free, 0);
    assert.equal(list(m, it).ok, false);
    const order = { id: "o", itemId: it.id, rank: null, subtype: null, quantity: 1, platinum: 45, visible: true, type: "sell" } as unknown as MyOrder;
    const plan = bulkPlan({ model: m, index: indexItems([it]), orders: [order], competitors: new Map(), paused: [] } as never, defaultSparesRules(), []);
    assert.deepEqual(plan.filter((a) => a.type !== "skip"), []);
  }
});

// warframe.market's Prisma Shade Set, as its list has it: the sentinel's own path, and the weapon that comes with it.
const SET_SHADE = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
const SET_LASER = "/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol";
const SHADE_SET = { id: "set", slug: "prisma_shade_set", gameRef: SET_SHADE, name: "Prisma Shade Set", maxRank: null, subtypes: null, tags: ["sentinel", "set"] } as unknown as MarketItem;
const setCatalog = [cat(SET_SHADE, "Prisma Shade", "Sentinels", { tradable: true }), cat(SET_LASER, "Prisma Burst Laser", "SentinelWeapons", { tradable: false })];
const pair = (shades: number, lasers: number, gear: GearCopy[] | null, catalog = setCatalog) =>
  buildModel(
    { observed_at: Date.now() / 1000, inventory: [[SET_SHADE, "Prisma Shade", shades], [SET_LASER, "Prisma Burst Laser", lasers]].filter((r) => r[2]).map(([item_id, name, quantity]) => ({ item_id, name, category: "weapon", quantity, mastered: true, image_name: null, rank: null, max_rank: null })), catalog, relics: [], prices: null } as unknown as Bundle,
    undefined, null, null, null, null, gear,
  );
const shade = (extra: object = {}) => copy(extra, SET_SHADE);
const laser = (extra: object = {}) => copy(extra, SET_LASER);
const REACTOR = "only a never-used copy (no affinity, Forma or Orokin Reactor) can be traded";

// [the copies read, Shades, Burst Lasers, sets that may go, why no more].
const SETS: [string, GearCopy[], number, number, number, string][] = [
  ["the sentinel used", [shade({ x: 9 }), laser()], 1, 1, 0, `the Prisma Shade you hold was used, and ${REACTOR}`],
  ["its weapon used", [shade(), laser({ p: 1 })], 1, 1, 0, "the Prisma Burst Laser you hold was used, and only a never-used copy (no affinity, Forma or Orokin Catalyst) may be tradable"],
  ["both used", [shade({ f: 1 }), laser({ x: 9 })], 1, 1, 0, `the Prisma Shade you hold was used, and ${REACTOR}`],
  ["the sentinel used, no weapon of it read", [shade({ x: 9 })], 1, 0, 0, `the Prisma Shade you hold was used, and ${REACTOR}`],
  ["one of two used", [shade({ x: 9 }), shade(), laser(), laser()], 2, 2, 1, `1 of the 2 copies of Prisma Shade you hold was used, and ${REACTOR}`],
  ["two used", [shade({ x: 9 }), shade({ p: 2 }), laser(), laser()], 2, 2, 0, `the 2 copies of Prisma Shade you hold were used, and ${REACTOR}`],
];
for (const [state, gear, shades, lasers, free, why] of SETS)
  test(`a set of gear traded whole, ${state}: refused past what may be never used, and every page's count agrees`, () => {
    const m = pair(shades, lasers, gear);
    for (let n = 1; n <= 3; n++) {
      const r = list(m, SHADE_SET, n);
      assert.equal(r.ok, n <= free, `${n} by hand`);
      if (!r.ok) assert.equal(r.why, `Didn't list Prisma Shade Set: ${why.charAt(0).toUpperCase()}${why.slice(1)}`);
    }
    assert.equal(list(m, SHADE_SET, 1, { listedElsewhere: free }).ok, false, "less what is listed already");
    // What Orders, Home and the notice count a listing of it against, and the form's figure.
    assert.equal(heldFor(m, SHADE_SET, one), free);
    const now = spareNow(ctx(m, SHADE_SET), SHADE_SET, null, null, [])!;
    assert.deepEqual([now.free, now.used, now.kept], [free, why, free ? null : why]);
    assert.equal(overListed([{ visible: true, quantity: free + 1 }], () => heldFor(m, SHADE_SET, one)).shown.length, 1);
    // Nothing is taken down or put up by itself for it.
    const order = { id: "o", itemId: "set", rank: null, subtype: null, quantity: 1, platinum: 45, visible: true, type: "sell" } as unknown as MyOrder;
    assert.deepEqual(bulkPlan({ model: m, index: indexItems([SHADE_SET]), orders: [order], competitors: new Map(), paused: [] } as never, defaultSparesRules(), []), []);
    // New listing's search still doesn't offer it.
    assert.equal(holdings(m, SHADE_SET), null);
  });

test("with fewer sentinels than never-used weapons, the sentinels are what limits it, and the reason", () => {
  const m = pair(1, 3, [shade(), laser({ x: 9 }), laser(), laser()]);
  assert.equal(list(m, SHADE_SET, 1).ok, true);
  assert.deepEqual(list(m, SHADE_SET, 2), { ok: false, why: "Didn't list Prisma Shade Set: You hold 1 Prisma Shade" });
});

test("the set's weapon is told used where the item data leaves companion weapons out", () => {
  const r = list(pair(1, 1, [shade(), laser({ x: 9 })], [setCatalog[0]]), SHADE_SET);
  assert.match(r.ok ? "" : r.why, /The Prisma Burst Laser you hold was used/);
});

test("the row under a listing of the set names what was used", () => {
  const says = (m: ReturnType<typeof pair>) => holdWords(usedOf(m, SHADE_SET), heldFor(m, SHADE_SET, one));
  assert.equal(says(pair(1, 1, [shade({ x: 9 }), laser()])), "you hold 1 Prisma Shade but it was used");
  assert.equal(says(pair(2, 2, [shade(), shade(), laser({ x: 9 }), laser()])), "you hold 2 copies of Prisma Burst Laser but 1 was used");
});

test("a set with nothing surely used goes as before, and so does one built from parts", () => {
  for (const m of [pair(1, 1, [shade(), laser()]), pair(1, 1, null), pair(1, 1, [shade({ f: 2 }), laser()])]) {
    assert.equal(usedOf(m, SHADE_SET), null);
    assert.equal(heldFor(m, SHADE_SET, one), 1);
    assert.equal(list(m, SHADE_SET, 1).ok, true);
  }
  const used = [copy({ x: 9 }, WRAITH)];
  assert.equal(usedOf(model(WRAITH, 1, used), market(WRAITH, ["weapon", "set"])), null, "a used Karak Wraith isn't in a set of its parts");
  // A new Prime the item data has no parts of yet: its set is its parts all the same.
  assert.equal(usedOf(model(GORGON, 1, [copy({ x: 9 })]), market(GORGON, ["weapon", "prime", "set"])), null);
});

test("the pages say it: the search, Orders' row under a listing, Home and the notice", () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const orders = read("src/lib/tabs/Orders.svelte");
  assert.match(orders, /\{usedTag\(usedOf\(model, x\.it\)\)\}/);
  assert.match(orders, /\{@const used = it \? usedOf\(model, it\) : null\}/);
  // The used one's row offers no sale to log.
  const row = orders.slice(orders.indexOf("{#if used?.used}"), orders.indexOf("{:else}", orders.indexOf("{#if used?.used}")));
  assert.match(row, /Remove listing/);
  assert.doesNotMatch(row, /recordSale|Sold\?/);
  // The form on a used one already listed: not "all you can spare is listed".
  assert.match(read("src/lib/ui/ListDialog.svelte"), /now\?\.used && !now\.spare \? "None you hold can be traded: /);
  assert.match(read("src/lib/tabs/Home.svelte"), /holdWords\(/);
  assert.match(read("src/App.svelte"), /holdWords\(/);
});
