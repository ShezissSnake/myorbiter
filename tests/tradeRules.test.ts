// What the game and warframe.market let a player put up, each rule at its edge (one under, at, one
// over): Legendary arcanes need Mastery Rank 11 and rivens 8 (the wiki's Trading page); at most 3
// orders for one item and 50 contracts, and 100 orders unless a patron (warframe.market's own
// messages); a price is at most 900,000 (warframe.market's order API). The player is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { bulkPlan, fitLimit, fitSameItem, LISTING_LIMIT, orderLimit, sellTargets, type BulkAction, type BulkContext, type BulkRules } from "../src/lib/core/bulk";
import { guardListing, rankRefusal } from "../src/lib/core/listGuard";
import { indexItems, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { CONTRACT_LIMIT, contractLimitShort, legendaryArcaneShort, LEGENDARY_ARCANE_MR, RIVEN_MR, rivenShort, SAME_ITEM_LIMIT } from "../src/lib/core/tradeRules";
import { MAX_PLAT, amountProblem } from "../src/lib/core/amounts";
import { defaultAdvice } from "../src/lib/backend";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const ENERGIZE = "/A/Energize";
const MOLT = "/A/Molt";
const VEILED = "/Lotus/Upgrades/Mods/Randomized/RawMeleeRandomMod";
const bundle = (inventory: InventoryRow[]): Bundle => ({
  observed_at: Math.floor(Date.now() / 1000),
  inventory,
  catalog: [
    { uniqueName: ENERGIZE, name: "Arcane Energize", category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity: "Legendary" },
    { uniqueName: MOLT, name: "Molt Augmented", category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity: "Rare" },
  ],
  relics: [],
  prices: {
    prices: { "Arcane Energize": 8, "Molt Augmented": 5, "Melee Riven Mod (Veiled)": 30 },
    max_rank_prices: { "Arcane Energize": 160, "Molt Augmented": 90 },
    trade_rate: { "Arcane Energize": [8, 0, ""], "Molt Augmented": [8, 0, ""], "Melee Riven Mod (Veiled)": [600, 0, ""] },
  },
} as unknown as Bundle);
const maxed = (unique: string, name: string, n: number) => inv(unique, name, "arcane", n, { rank: 5 });
const only = (k: Partial<BulkRules>): BulkRules => ({ sets: false, arcanes: false, mods: false, parts: false, partsKeep: 0, other: false, imprints: false, priority: "plat", ...k });
const veiledOn = { veiledRivens: true, relicsWorthSelling: false, saveForSets: false };

const items: MarketItem[] = [
  { id: "ene", slug: "arcane_energize", gameRef: ENERGIZE, name: "Arcane Energize", maxRank: 5, subtypes: null, tags: ["arcane_enhancement"] },
  { id: "molt", slug: "molt_augmented", gameRef: MOLT, name: "Molt Augmented", maxRank: 5, subtypes: null, tags: ["arcane_enhancement"] },
  { id: "vr", slug: "melee_riven_mod_(veiled)", gameRef: VEILED, name: "Melee Riven Mod (Veiled)", maxRank: null, subtypes: null, tags: ["mod"] },
  { id: "axi", slug: "axi_a1_relic", gameRef: "/R/AxiA1", name: "Axi A1 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] },
];
const index = indexItems(items);
const byId = (id: string) => index.byId.get(id)!;
const me = { id: "me", platform: "pc", crossplay: true };
const seller = (platinum: number, rank: number | null = null): BookOrder => ({
  id: `b${platinum}`, type: "sell", platinum, quantity: 1, rank, subtype: null, visible: true,
  user: { id: `u${platinum}`, ingameName: `Seller${platinum}`, status: "ingame", platform: "pc", crossplay: true },
});
const order = (id: string, itemId: string, quantity: number, platinum: number, rank: number | null = null, extra: Partial<MyOrder> = {}): MyOrder => ({
  id, itemId, type: "sell", platinum, quantity, rank, subtype: null, visible: true, updatedAt: null, ...extra,
});
const ctx = (m: ReturnType<typeof buildModel>, orders: MyOrder[], books: BulkContext["books"], extra: Partial<BulkContext> = {}): BulkContext => ({
  model: m, index, orders, me, books, minPrice: 10, minShare: 0.5, floors: {}, paused: {}, ...extra,
});

// ------------------------------------------------------------------ Mastery Rank

test("the rank rules: under the rank is held, at it and over it is not, unknown is not", () => {
  assert.deepEqual([LEGENDARY_ARCANE_MR, RIVEN_MR], [11, 8]);
  assert.equal(legendaryArcaneShort(10), "trading Legendary arcanes needs Mastery Rank 11, and yours is 10");
  assert.equal(legendaryArcaneShort(11), null);
  assert.equal(legendaryArcaneShort(12), null);
  assert.equal(rivenShort(7), "trading rivens needs Mastery Rank 8, and yours is 7");
  assert.equal(rivenShort(8), null);
  assert.equal(rivenShort(9), null);
  assert.equal(legendaryArcaneShort(null), null, "a rank not read holds nothing back");
  assert.equal(rivenShort(undefined), null);
});

test("Legendary arcanes: held at Mastery Rank 10, listed at 11 and 12; other arcanes at any rank", () => {
  const m = buildModel(bundle([maxed(ENERGIZE, "Arcane Energize", 3), maxed(MOLT, "Molt Augmented", 3)]));
  const rules = only({ arcanes: true });
  const at = (mr: number | null) => sellTargets(m, rules, defaultAdvice(), null, undefined, new Map(), mr).map((t) => [t.name, t.quantity, t.hold ? t.ruleText : "listed"]);
  assert.deepEqual(at(10), [["Arcane Energize", 2, "Mastery Rank 11"], ["Molt Augmented", 2, "listed"]]);
  assert.deepEqual(at(11), [["Arcane Energize", 2, "listed"], ["Molt Augmented", 2, "listed"]]);
  assert.deepEqual(at(12), at(11));
  assert.deepEqual(at(null), at(11), "the rank isn't known: as before");
  const held = sellTargets(m, rules, defaultAdvice(), null, undefined, new Map(), 10)[0];
  assert.deepEqual([held.rule, held.hold], ["arcanes.rank", { why: "Trading Legendary arcanes needs Mastery Rank 11, and yours is 10: kept until then", takeDown: false }]);
});

test("Legendary arcanes under the rank: nothing is listed and a listing of yours is left as you listed it", () => {
  const m = buildModel(bundle([maxed(ENERGIZE, "Arcane Energize", 3)]));
  const rules = only({ arcanes: true });
  const targets = sellTargets(m, rules, defaultAdvice(), index, undefined, new Map(), 10);
  const fresh = bulkPlan(ctx(m, [], { arcane_energize: [seller(150, 5)] }), rules, targets);
  assert.deepEqual(fresh.map((a) => [a.type, a.rule]), [["skip", "arcanes.rank"]]);
  const listed = bulkPlan(ctx(m, [order("e5", "ene", 2, 150, 5)], { arcane_energize: [seller(150, 5)] }), rules, targets);
  assert.deepEqual(listed.map((a) => a.type), ["skip"], "never taken down for it");
  assert.match(listed[0].type === "skip" ? listed[0].why : "", /needs Mastery Rank 11, and yours is 10: kept until then: left as you listed it$/);
  // At 11 the same plan lists them.
  const ok = bulkPlan(ctx(m, [], { arcane_energize: [seller(150, 5)] }), rules, sellTargets(m, rules, defaultAdvice(), index, undefined, new Map(), 11));
  assert.deepEqual(ok.map((a) => a.type === "create" && [a.item.name, a.quantity, a.platinum]), [["Arcane Energize", 2, 150]]);
});

test("veiled rivens: held at Mastery Rank 7, listed at 8 and 9", () => {
  const m = buildModel(bundle([inv(VEILED, "Melee Riven Mod", "mod", 4)]));
  const rules = only({ other: true });
  const at = (mr: number | null) => sellTargets(m, rules, defaultAdvice(), null, veiledOn, new Map(), mr).map((t) => [t.name, t.quantity, t.hold ? t.ruleText : "listed"]);
  assert.deepEqual(at(7), [["Melee Riven Mod (Veiled)", 4, "Mastery Rank 8"]]);
  assert.deepEqual(at(8), [["Melee Riven Mod (Veiled)", 4, "listed"]]);
  assert.deepEqual(at(9), at(8));
  assert.deepEqual(at(null), at(8));
});

test("the last check refuses what the rank can't trade, by hand too on PC with a recent whole read; other things and unknown ranks pass it", () => {
  // Something mastered makes the read a whole one: by hand, only a rank that came with such a read refuses (oldRankByHand.test.ts).
  const whole = bundle([maxed(ENERGIZE, "Arcane Energize", 3), maxed(MOLT, "Molt Augmented", 3), inv(VEILED, "Melee Riven Mod", "mod", 4), inv("/W/Example", "Example Weapon", "weapon", 1, { mastered: true })]);
  whole.catalog.push({ uniqueName: "/W/Example", name: "Example Weapon", category: "Primary", masterable: true } as never);
  const m = buildModel(whole);
  assert.equal(rankRefusal({ model: m, masteryRank: 10 }, byId("ene")), "trading Legendary arcanes needs Mastery Rank 11, and yours is 10");
  assert.equal(rankRefusal({ model: m, masteryRank: 11 }, byId("ene")), null);
  assert.equal(rankRefusal({ model: m, masteryRank: 2 }, byId("molt")), null, "a rare arcane trades from rank 2");
  assert.equal(rankRefusal({ model: m, masteryRank: 7 }, byId("vr")), "trading rivens needs Mastery Rank 8, and yours is 7");
  assert.equal(rankRefusal({ model: m, masteryRank: 8 }, byId("vr")), null);
  assert.equal(rankRefusal({ model: m, masteryRank: null }, byId("ene")), null);
  // Without a catalog entry, warframe.market's tag tells a Legendary arcane.
  const tagged: MarketItem = { id: "x", slug: "arcane_x", gameRef: null, name: "Arcane X", maxRank: 5, subtypes: null, tags: ["arcane_enhancement", "legendary"] };
  assert.match(rankRefusal({ model: m, masteryRank: 10 }, tagged) ?? "", /Mastery Rank 11/);
  const guard = (mr: number | null, manual = true) => guardListing({ model: m, index, masteryRank: mr, platform: "pc" }, { item: byId("ene"), rank: 5, subtype: null, quantity: 1, platinum: 150, manual });
  assert.deepEqual(guard(10), { ok: false, why: "Didn't list Arcane Energize R5: Trading Legendary arcanes needs Mastery Rank 11, and yours is 10" });
  assert.equal(guard(11).ok, true);
  assert.deepEqual(guard(10, false), guard(10), "and what MyOrbiter lists by itself");
});

// ------------------------------------------------------------------ 3 orders for one item

const create = (subtype: string, platinum: number, quantity = 1): Extract<BulkAction, { type: "create" }> => ({
  type: "create", kind: "other", item: byId("axi"), rank: null, subtype, quantity, platinum, why: "", priceWhy: "", cat: "relics",
});
const refinements = [create("intact", 10, 3), create("exceptional", 12), create("flawless", 15), create("radiant", 40)];

test("3 orders for one item: a relic at four refinements gets the 3 worth most, the 4th is left out", () => {
  assert.equal(SAME_ITEM_LIMIT, 3);
  const out = fitSameItem({ orders: [] }, refinements);
  assert.deepEqual(out.map((a) => [a.type, a.type === "create" || a.type === "skip" ? a.subtype : null]), [["create", "intact"], ["skip", "exceptional"], ["create", "flawless"], ["create", "radiant"]], "3 × 10p and 40p and 15p beat 12p");
  const left = out[1];
  assert.equal(left.type === "skip" && [left.rule, left.ruleText, left.why, left.quantity, left.each].join("|"), "plan.sameItem|3 of one item|warframe.market takes 3 orders at most for one item: 3 new ones worth more take the places|1|12");
});

test("3 orders for one item: exactly 3, and 2, all go up", () => {
  assert.deepEqual(fitSameItem({ orders: [] }, refinements.slice(0, 3)), refinements.slice(0, 3));
  assert.deepEqual(fitSameItem({ orders: [] }, refinements.slice(0, 2)), refinements.slice(0, 2));
});

test("3 orders for one item: your listings of it take their places first, hidden ones too; one the plan removes doesn't", () => {
  const two = [order("a", "axi", 1, 20, null, { subtype: "intact" }), order("b", "axi", 1, 20, null, { subtype: "exceptional", visible: false })];
  const out = fitSameItem({ orders: two }, [create("flawless", 15), create("radiant", 40)]);
  assert.deepEqual(out.map((a) => a.type), ["skip", "create"], "one place left: the radiant one");
  assert.match(out[0].type === "skip" ? out[0].why : "", /2 listings of yours and 1 new one worth more take the places$/);
  const three = [...two, order("c", "axi", 1, 20, null, { subtype: "flawless" })];
  assert.deepEqual(fitSameItem({ orders: three }, [create("radiant", 40)]).map((a) => a.type), ["skip"]);
  const removed: BulkAction = { type: "remove", kind: "other", item: byId("axi"), order: three[2], why: "" };
  assert.deepEqual(fitSameItem({ orders: three }, [removed, create("radiant", 40)]).map((a) => a.type), ["remove", "create"]);
  // Other items' listings don't count.
  assert.deepEqual(fitSameItem({ orders: [order("x", "ene", 1, 5, 0), order("y", "ene", 1, 5, 1), order("z", "ene", 1, 5, 2)] }, [create("radiant", 40)]).map((a) => a.type), ["create"]);
});

// ------------------------------------------------------------------ 100 orders, and patrons

test("the order limit: 100, none for a patron", () => {
  assert.equal(orderLimit(null), LISTING_LIMIT);
  assert.equal(orderLimit({ subscription: false }), LISTING_LIMIT);
  assert.equal(orderLimit({}), LISTING_LIMIT, "a profile without the field is an ordinary account");
  assert.equal(orderLimit({ subscription: true }), Infinity);
});

/** `n` listings of yours, each a Molt Augmented at its own price (managed under arcanes), and a create worth `newWorth`. */
const crowd = (n: number) => Array.from({ length: n }, (_, i) => order(`o${i}`, "molt", 1, 10 + i, 0));
const managed = () => true;
const newOne = (platinum: number): Extract<BulkAction, { type: "create" }> => ({ type: "create", kind: "arcane", item: byId("ene"), rank: 5, subtype: null, quantity: 1, platinum, why: "", priceWhy: "", cat: "arcanes" });

test("100 orders: at the limit nothing new fits; one under, the new one goes up; nothing comes down for nothing", () => {
  const m = buildModel(bundle([]));
  const at = (n: number, actions: BulkAction[], limit?: number) => fitLimit(ctx(m, crowd(n), {}, { limit }), managed, actions);
  // One under the limit: room for one.
  assert.deepEqual(at(99, [newOne(5)]).map((a) => a.type), ["create"]);
  // At the limit, worth less than every listing: left out, nothing removed.
  assert.deepEqual(at(100, [newOne(5)]).map((a) => [a.type, a.rule]), [["skip", "plan.limit"]]);
  // At the limit, worth more: exactly one cheaper listing makes room.
  const swap = at(100, [newOne(500)]);
  assert.deepEqual(swap.map((a) => [a.type, a.type === "remove" ? a.order.id : null]), [["create", null], ["remove", "o0"]]);
  // One over the limit already, nothing new: nothing comes down.
  assert.deepEqual(at(101, []), []);
  assert.deepEqual(at(130, [newOne(5)]).map((a) => a.type), ["skip"], "a new one that doesn't win takes nothing down");
  // Over the limit, a new one that wins: one comes down for it, the cheapest, never more.
  const removals = (n: number, actions: BulkAction[]) => at(n, actions).filter((a) => a.type === "remove").map((a) => a.type === "remove" && a.order.id);
  assert.deepEqual(removals(101, [newOne(500)]), ["o0"]);
  assert.deepEqual(removals(250, [newOne(500)]), ["o0"], "a patron read as an ordinary account loses one, not 151");
  assert.deepEqual(removals(250, [newOne(500), newOne(600)]), ["o0", "o1"], "two new ones kept, two come down");
  assert.deepEqual(removals(99, [newOne(500), newOne(600)]), ["o0"], "one under, two new ones: room for one, one cheaper listing comes down for the other");
});

test("100 orders: a patron's plan is never held to it and takes nothing down", () => {
  const m = buildModel(bundle([]));
  const actions = [newOne(5), newOne(6)];
  const patron = fitLimit(ctx(m, crowd(150), {}, { limit: orderLimit({ subscription: true }) }), managed, actions);
  assert.equal(patron, actions);
  assert.deepEqual(fitLimit(ctx(m, crowd(150), {}, { limit: orderLimit({ subscription: false }) }), managed, actions).map((a) => a.type), ["skip", "skip"]);
});

// ------------------------------------------------------------------ 50 contracts

test("50 contracts: 49 up, one more goes; at 50 or 51 it doesn't; a patron's always does", () => {
  assert.equal(CONTRACT_LIMIT, 50);
  assert.equal(contractLimitShort(49, false), null);
  assert.equal(contractLimitShort(50, false), "warframe.market allows 50 contracts at once (only patrons can have more), and you have 50 up: close one first");
  assert.match(contractLimitShort(51, false) ?? "", /you have 51 up/);
  assert.equal(contractLimitShort(50, true), null);
});

// ------------------------------------------------------------------ the price cap

test("the price cap is warframe.market's 900,000, the same the back end checks", () => {
  assert.equal(MAX_PLAT, 900_000);
  const rust = readFileSync(new URL("../src-tauri/src/market.rs", import.meta.url), "utf8");
  const bounds = [...rust.matchAll(/!\(1\.\.=([\d_]+)\)\.contains\(&(?:new\.platinum|p)\)/g)].map((x) => Number(x[1].replace(/_/g, "")));
  assert.deepEqual(bounds, [MAX_PLAT, MAX_PLAT], "a new listing's price and a changed one's");
  assert.equal(amountProblem(1, 899_999), null);
  assert.equal(amountProblem(1, 900_000), null);
  assert.equal(amountProblem(1, 900_001), "The price is a whole number of platinum from 1 to 900,000.");
});
