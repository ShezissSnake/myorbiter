// A weapon the game trades whole (a Prisma, a syndicate's) is offered only as long as it was never
// used: what is held for a listing, the listing form's count, the last check and the words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { bulkPlan, kindOfItem } from "../src/lib/core/bulk";
import { cantTellLine, guardListing, raiseLine, SET_NO_RULE_COUNTED_WARNING, SET_NO_RULE_WARNING, spareNow, tooManyLine } from "../src/lib/core/listGuard";
import { heldFor, holdings, indexItems, overListed, type MarketItem, type MyOrder } from "../src/lib/core/market";
import type { GearCopy } from "../src/lib/core/notNeeded";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem } from "../src/lib/core/types";
import { holdWords, shortWords, usedOf } from "../src/lib/core/usedCopy";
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
  assert.equal(raiseLine(ctx(empty, market(GORGON)), market(GORGON), 2, null), null, "Orders asks as before");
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
  assert.deepEqual(bulkPlan({ model: m, index: indexItems([it]), orders: [order], competitors: new Map(), paused: [] } as never, defaultSparesRules(), []), []);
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

test("Home and the notification name the part a listed set is missing, as Orders' row does, and don't call it sold", () => {
  const says = (m: ReturnType<typeof pair>) => shortWords(m, SHADE_SET, heldFor(m, SHADE_SET, one));
  const lacks = (part: string) => ({ holds: `you hold no ${part}`, why: "the set can't be handed over without it" });
  assert.deepEqual(says(pair(1, 0, [shade()])), lacks("Prisma Burst Laser"));
  assert.deepEqual(says(pair(0, 1, [laser()])), lacks("Prisma Shade"));
  // Neither part left: it may have been sold. A used copy, and any other item: as before.
  const sold = "sold in game, or used";
  assert.deepEqual(says(pair(0, 0, [])), { holds: "you hold 0", why: sold });
  assert.deepEqual(says(pair(1, 1, [shade({ x: 9 }), laser()])), { holds: "you hold 1 Prisma Shade but it was used", why: sold });
  assert.deepEqual(says(pair(0, 1, [laser({ x: 9 })])), { holds: "you hold 1 Prisma Burst Laser but it was used", why: sold });
  assert.deepEqual(shortWords(model(GORGON, 1, [copy()]), market(GORGON), 1), { holds: "you hold 1", why: sold });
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

// The same set with nothing surely used, but a copy the read can't tell of: the form, and Orders before
// a raise, say to check in game, as they do of a weapon by itself, and name the part.
const SET_LASER_ITEM = { id: "laser", slug: "prisma_burst_laser", gameRef: SET_LASER, name: "Prisma Burst Laser", maxRank: null, subtypes: null, tags: ["weapon"] } as unknown as MarketItem;
const setCtx = (m: ReturnType<typeof pair>) => ({ model: m, index: indexItems([SHADE_SET, SET_LASER_ITEM]), fullMode: true });
const up = (it: MarketItem, quantity: number) => ({ id: `o-${it.id}`, itemId: it.id, type: "sell", platinum: 45, quantity, rank: null, subtype: null, visible: true, updatedAt: null }) as unknown as MyOrder;
const MAY_BE = "only a never-used copy (no affinity, Forma or Orokin Catalyst) may be tradable";
const CANT_TELL = {
  "Prisma Shade": `MyOrbiter can't tell whether the Prisma Shade you hold was used: ${REACTOR}, so check in game before listing.`,
  "Prisma Burst Laser": `MyOrbiter can't tell whether the Prisma Burst Laser you hold was used: ${MAY_BE}, so check in game before listing.`,
};
/** A copy read without its section: nothing of its affinity came with it. */
const bare = (type: string): GearCopy => ({ type, f: 0, p: 0 });

// [the copies read of 1 Shade and 1 Burst Laser held, the parts whose use can't be told].
const UNTOLD_SETS: [string, GearCopy[] | null, (keyof typeof CANT_TELL)[]][] = [
  ["no gear list saved", null, ["Prisma Shade", "Prisma Burst Laser"]],
  ["the sentinel read without its section", [bare(SET_SHADE), laser()], ["Prisma Shade"]],
  ["its weapon read without its section", [shade(), bare(SET_LASER)], ["Prisma Burst Laser"]],
  ["both read without their section", [bare(SET_SHADE), bare(SET_LASER)], ["Prisma Shade", "Prisma Burst Laser"]],
  ["only an Exilus Adapter in the sentinel", [shade({ f: 2 }), laser()], ["Prisma Shade"]],
  ["its weapon not among the copies read", [shade()], ["Prisma Burst Laser"]],
  ["more sentinels read than held: which one went isn't known", [shade({ x: 9 }), shade(), laser()], ["Prisma Shade"]],
];
for (const [state, gear, parts] of UNTOLD_SETS)
  test(`a set of gear traded whole, ${state}: the form and Orders say to check in game, by the part's name`, () => {
    const m = pair(1, 1, gear);
    const c = setCtx(m);
    const now = spareNow(c, SHADE_SET, null, null, [])!;
    assert.equal(now.free, 1);
    const check = parts.map((p) => CANT_TELL[p]).join(" ");
    // With what is said of any set no keep rule counts, which stays.
    assert.equal(cantTellLine(c, SHADE_SET, 1, now), `${check} ${SET_NO_RULE_COUNTED_WARNING}`);
    assert.equal(raiseLine(c, SHADE_SET, 1, now), `${check} ${SET_NO_RULE_WARNING}`);
    assert.equal(cantTellLine(c, SHADE_SET, 1, null), `${check} ${SET_NO_RULE_WARNING}`, "with nothing counted");
    // Said, never refused: by hand it goes as before, and never by itself.
    assert.equal(list(m, SHADE_SET, 1).ok, true);
    assert.equal(list(m, SHADE_SET, 2).ok, false);
    assert.equal(list(m, SHADE_SET, 1, { manual: false }).ok, false);
  });

test("in a set, the copies known to be never used go first: the question comes only past them", () => {
  const few = (n: string, of: string, words: string) => `MyOrbiter can't tell whether ${n} copies of ${of} you hold was used: ${words}, so check in game before listing. ${SET_NO_RULE_COUNTED_WARNING}`;
  // Two of each, one Shade with only an Exilus Adapter in it.
  const m = pair(2, 2, [shade(), shade({ f: 2 }), laser(), laser()]);
  const c = setCtx(m);
  const now = spareNow(c, SHADE_SET, null, null, [])!;
  assert.equal(now.free, 2);
  assert.equal(cantTellLine(c, SHADE_SET, 1, now), SET_NO_RULE_COUNTED_WARNING);
  assert.equal(cantTellLine(c, SHADE_SET, 2, now), few("1 of the 2", "Prisma Shade", REACTOR));
  // A set up already has the Shade known to be never used.
  const second = spareNow(c, SHADE_SET, null, null, [up(SHADE_SET, 1)])!;
  assert.deepEqual([second.free, second.same], [1, 1]);
  assert.equal(cantTellLine(c, SHADE_SET, 1, second), few("1 of the 2", "Prisma Shade", REACTOR));
  // One Burst Laser more than the Shades need, and it is the one that can't be told: not asked about,
  const spare = pair(1, 2, [shade(), laser(), laser({ f: 2 })]);
  const plain = spareNow(setCtx(spare), SHADE_SET, null, null, [])!;
  assert.equal(plain.free, 1);
  assert.equal(cantTellLine(setCtx(spare), SHADE_SET, 1, plain), SET_NO_RULE_COUNTED_WARNING);
  // until the never-used one is up by itself.
  const taken = spareNow(setCtx(spare), SHADE_SET, null, null, [up(SET_LASER_ITEM, 1)])!;
  assert.equal(taken.free, 1);
  assert.equal(cantTellLine(setCtx(spare), SHADE_SET, 1, taken), few("1 of the 2", "Prisma Burst Laser", MAY_BE));
});

test("a set whose copies are all known goes with the words it had, and a copy surely used stays out", () => {
  const clean = pair(1, 1, [shade(), laser()]);
  const now = spareNow(setCtx(clean), SHADE_SET, null, null, [])!;
  assert.equal(cantTellLine(setCtx(clean), SHADE_SET, 1, now), SET_NO_RULE_COUNTED_WARNING);
  assert.equal(raiseLine(setCtx(clean), SHADE_SET, 1, now), SET_NO_RULE_WARNING);
  // One Shade used, the other with only an Exilus Adapter: one set at most, and it is asked about.
  const m = pair(2, 2, [shade({ x: 9 }), shade({ f: 2 }), laser(), laser()]);
  const left = spareNow(setCtx(m), SHADE_SET, null, null, [])!;
  assert.equal(left.free, 1);
  assert.deepEqual(list(m, SHADE_SET, 2), { ok: false, why: `Didn't list Prisma Shade Set: 1 of the 2 copies of Prisma Shade you hold was used, and ${REACTOR}` });
  assert.equal(list(m, SHADE_SET, 1).ok, true);
  assert.match(cantTellLine(setCtx(m), SHADE_SET, 1, left) ?? "", /^MyOrbiter can't tell whether 1 of the 2 copies of Prisma Shade you hold was used: /);
  // The only Shade used, its weapon read without its section: none goes, and the refusal says why.
  const none = pair(1, 1, [shade({ x: 9 }), bare(SET_LASER)]);
  const zero = spareNow(setCtx(none), SHADE_SET, null, null, [])!;
  assert.equal(zero.free, 0);
  assert.equal(cantTellLine(setCtx(none), SHADE_SET, 1, zero), null);
  assert.deepEqual(list(none, SHADE_SET, 1), { ok: false, why: `Didn't list Prisma Shade Set: The Prisma Shade you hold was used, and ${REACTOR}` });
});

// The other set usedInSet knows: one that is itself gear traded whole, under the gear's own path (a
// made-up "Prisma Gorgon Set"). With no copy surely used nothing is counted of it; with one used, the rest are.
const GORGON_SET = { id: "gorgon-set", slug: "prisma_gorgon_set", gameRef: GORGON, name: "Prisma Gorgon Set", maxRank: null, subtypes: null, tags: ["weapon", "set"] } as unknown as MarketItem;
const CATALYST = "only a never-used copy (no affinity, Forma or Orokin Catalyst) can be traded";
const gorgonCtx = (m: ReturnType<typeof model>) => ({ model: m, index: indexItems([GORGON_SET, market(GORGON)]), fullMode: true });

// [the copies read, held, what is said of them].
const UNTOLD_OWN: [string, GearCopy[] | null, number, string][] = [
  ["no gear list saved", null, 1, "the Prisma Gorgon you hold was"],
  ["its copy read without its section", [bare(GORGON)], 1, "the Prisma Gorgon you hold was"],
  ["only an Exilus Adapter in it", [copy({ f: 2 })], 1, "the Prisma Gorgon you hold was"],
  ["more copies read than held: which one went isn't known", [copy({ x: 9 }), copy()], 1, "the Prisma Gorgon you hold was"],
  ["one never used beside one that can't be told", [copy(), copy({ f: 2 })], 2, "1 of the 2 copies of Prisma Gorgon you hold was"],
  ["fewer copies read than held, none used", [copy()], 3, "2 of the 3 copies of Prisma Gorgon you hold were"],
];
for (const [state, gear, held, whose] of UNTOLD_OWN)
  test(`a set that is itself gear traded whole, ${state}: the form and Orders say to check in game`, () => {
    const m = model(GORGON, held, gear);
    const c = gorgonCtx(m);
    assert.equal(usedOf(m, GORGON_SET), null, "no copy surely used");
    // Nothing is counted of such a set while no copy is surely used, as before.
    const now = spareNow(c, GORGON_SET, null, null, []);
    assert.equal(now, null);
    const check = `MyOrbiter can't tell whether ${whose} used: ${CATALYST}, so check in game before listing.`;
    assert.equal(cantTellLine(c, GORGON_SET, 1, now), `${check} ${SET_NO_RULE_WARNING}`);
    assert.equal(raiseLine(c, GORGON_SET, 1, now), `${check} ${SET_NO_RULE_WARNING}`);
    assert.equal(cantTellLine(c, GORGON_SET, 0, now), null, "only its price changed");
    // Said, never refused: by hand it goes as before, and never by itself.
    assert.equal(list(m, GORGON_SET, 1).ok, true);
    assert.equal(list(m, GORGON_SET, 1, { manual: false }).ok, false);
  });

test("a set that is itself gear traded whole, a copy used beside one that can't be told: the rest is asked about, and the used one stays out", () => {
  const few = (n: string) => `MyOrbiter can't tell whether ${n} copies of Prisma Gorgon you hold ${n.startsWith("1 ") ? "was" : "were"} used: ${CATALYST}, so check in game before listing.`;
  // One with affinity, one with only an Exilus Adapter: one set at most, and it is asked about.
  const m = model(GORGON, 2, [copy({ x: 9 }), copy({ f: 2 })]);
  const now = spareNow(gorgonCtx(m), GORGON_SET, null, null, [])!;
  assert.deepEqual([now.free, now.spare], [1, 1]);
  assert.equal(cantTellLine(gorgonCtx(m), GORGON_SET, 1, now), `${few("1 of the 2")} ${SET_NO_RULE_COUNTED_WARNING}`);
  assert.equal(raiseLine(gorgonCtx(m), GORGON_SET, 1, now), `${few("1 of the 2")} ${SET_NO_RULE_WARNING}`);
  assert.equal(raiseLine(gorgonCtx(m), GORGON_SET, 2, now), null, "more than can go: refused, not asked");
  assert.equal(list(m, GORGON_SET, 1).ok, true);
  assert.deepEqual(list(m, GORGON_SET, 2), { ok: false, why: `Didn't list Prisma Gorgon Set: 1 of the 2 copies of Prisma Gorgon you hold was used, and ${CATALYST}` });
  // A copy known to be never used beside them: said all the same, as nothing tells which copy a set of this kind takes.
  const three = model(GORGON, 3, [copy({ x: 9 }), copy(), copy({ f: 2 })]);
  const two = spareNow(gorgonCtx(three), GORGON_SET, null, null, [])!;
  assert.equal(two.free, 2);
  assert.equal(cantTellLine(gorgonCtx(three), GORGON_SET, 1, two), `${few("1 of the 3")} ${SET_NO_RULE_COUNTED_WARNING}`);
  // The set up already: what is left is the copy that can't be told.
  const second = spareNow(gorgonCtx(three), GORGON_SET, null, null, [up(GORGON_SET, 1)])!;
  assert.deepEqual([second.free, second.same], [1, 1]);
  assert.equal(cantTellLine(gorgonCtx(three), GORGON_SET, 1, second), `${few("1 of the 3")} ${SET_NO_RULE_COUNTED_WARNING}`);
});

test("a set that is itself gear traded whole keeps the words it had with every copy known, and so does any other set", () => {
  // Never used, all of them: only what is said of any set no keep rule counts.
  for (const [held, gear] of [[1, [copy()]], [2, [copy(), copy()]]] as [number, GearCopy[]][]) {
    const m = model(GORGON, held, gear);
    assert.equal(cantTellLine(gorgonCtx(m), GORGON_SET, 1, spareNow(gorgonCtx(m), GORGON_SET, null, null, [])), SET_NO_RULE_WARNING);
    assert.equal(raiseLine(gorgonCtx(m), GORGON_SET, 1, null), SET_NO_RULE_WARNING);
  }
  // One used beside one never used: the reason for the count, and no question.
  const mixed = model(GORGON, 2, [copy({ x: 9 }), copy()]);
  const left = spareNow(gorgonCtx(mixed), GORGON_SET, null, null, [])!;
  assert.equal(left.free, 1);
  assert.equal(cantTellLine(gorgonCtx(mixed), GORGON_SET, 1, left), SET_NO_RULE_COUNTED_WARNING);
  // The only copy used: none goes, and the refusal says why, with no question.
  const used = model(GORGON, 1, [copy({ x: 9 })]);
  const zero = spareNow(gorgonCtx(used), GORGON_SET, null, null, [])!;
  assert.equal(zero.free, 0);
  assert.equal(cantTellLine(gorgonCtx(used), GORGON_SET, 1, zero), null);
  assert.deepEqual(list(used, GORGON_SET, 1), { ok: false, why: `Didn't list Prisma Gorgon Set: The Prisma Gorgon you hold was used, and ${CATALYST}` });
  // A Prime's set under the same path, and a set of gear built from parts, are their parts: nothing is said of the built gear.
  const untold = model(GORGON, 1, null);
  const prime = { ...GORGON_SET, id: "prime-set", name: "Gorgon Prime Set", tags: ["weapon", "prime", "set"] } as MarketItem;
  assert.doesNotMatch(cantTellLine(gorgonCtx(untold), prime, 1, null) ?? "", /can't tell whether/);
  const wraith = { ...GORGON_SET, id: "wraith-set", gameRef: WRAITH, name: "Karak Wraith Set" } as MarketItem;
  assert.doesNotMatch(cantTellLine(gorgonCtx(model(WRAITH, 1, null)), wraith, 1, null) ?? "", /can't tell whether/);
  // None held: nothing to ask about.
  assert.doesNotMatch(cantTellLine(gorgonCtx(model(ZYLOK, 1, null)), GORGON_SET, 1, null) ?? "", /can't tell whether/);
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
  assert.match(read("src/lib/tabs/Home.svelte"), /\{@const short = shortWords\(model, it, heldFor\(model, it, o\)\)\}/);
  assert.match(read("src/lib/tabs/Home.svelte"), /title="Listed more than you can deliver: \{short\.why\}">! listed \{o\.quantity\}, \{short\.holds\}</);
  assert.match(read("src/App.svelte"), /listed \$\{o\.quantity\}, \$\{shortWords\(m, it, heldFor\(m, it, o\)\)\.holds\}/);
});
