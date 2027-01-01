// Home's Ready to list under the player's own choices on Sell spares: what is on the never-sell list,
// within a number to keep, or not tradable yet at the player's Mastery Rank is not ready to list, and
// nothing the choices do makes the card promise more than Worth selling does. Worked out from a whole
// made-up collection, as the page does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { bulkPlan, sellTargets } from "../src/lib/core/bulk";
import { indexItems, type BookOrder, type MarketIndex, type MarketItem, type Me, type MyOrder } from "../src/lib/core/market";
import { readyToList, type ListedCopies } from "../src/lib/core/readyToList";
import { defaultSparesRules, SELL_AS, type SparesRules } from "../src/lib/core/sparesRules";
import { arcanesWorthSelling, arcaneSpares, worthSelling, worthTotal } from "../src/lib/core/worthSelling";
import { defaultAdvice } from "../src/lib/backend";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const EXAMPLE = "/W/ExamplePrime";
const bundle = {
  observed_at: 1_700_000_000,
  inventory: [
    // Kept by the usual rule: a maxed copy and an unranked one. Spare: 2 maxed and 9 unranked.
    inv("/M/Dear", "Dear Mod", "mod", 3, { rank: 10 }), inv("/M/Dear", "Dear Mod", "mod", 10),
    inv("/M/Plain", "Plain Mod", "mod", 6),
    inv("/M/Slow", "Slow Mod", "mod", 6),
    inv("/A/Rare", "Arcane Rare", "arcane", 3, { rank: 5 }), inv("/A/Rare", "Arcane Rare", "arcane", 7),
    inv("/A/Legend", "Arcane Legend", "arcane", 3, { rank: 5 }),
    // Two maxed ones' worth of copies, none fused yet.
    inv("/A/Loose", "Arcane Loose", "arcane", 42),
    inv(EXAMPLE, "Example Prime", "weapon", 1, { mastered: true }),
    inv("/P/Bp", "Example Prime Blueprint", "prime_part", 1), inv("/P/Barrel", "Example Prime Barrel", "prime_part", 5),
  ],
  catalog: [
    { uniqueName: "/M/Dear", name: "Dear Mod", category: "Mods", maxRank: 10, tradable: true },
    { uniqueName: "/M/Plain", name: "Plain Mod", category: "Mods", maxRank: 5, tradable: true },
    { uniqueName: "/M/Slow", name: "Slow Mod", category: "Mods", maxRank: 5, tradable: true },
    { uniqueName: "/A/Rare", name: "Arcane Rare", category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity: "Rare" },
    { uniqueName: "/A/Legend", name: "Arcane Legend", category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity: "Legendary" },
    { uniqueName: "/A/Loose", name: "Arcane Loose", category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity: "Rare" },
    {
      uniqueName: EXAMPLE, name: "Example Prime", category: "Primary", masterable: true, isPrime: true,
      components: [
        { uniqueName: "/P/Bp", name: "Blueprint", ducats: 15, itemCount: 1 },
        { uniqueName: "/P/Barrel", name: "Barrel", ducats: 15, itemCount: 1 },
      ],
    },
  ],
  relics: [],
  prices: {
    prices: { "Dear Mod": 12, "Plain Mod": 20, "Slow Mod": 20, "Arcane Rare": 8, "Arcane Legend": 8, "Arcane Loose": 8, "Example Prime Set": 60, "Example Prime Blueprint": 20, "Example Prime Barrel": 30 },
    max_rank_prices: { "Dear Mod": 40, "Arcane Rare": 105, "Arcane Legend": 160, "Arcane Loose": 90 },
    trade_rate: Object.fromEntries(["Dear Mod", "Plain Mod", "Arcane Rare", "Arcane Legend", "Arcane Loose", "Example Prime Set", "Example Prime Blueprint", "Example Prime Barrel"].map((n) => [n, [8, 0, ""]]).concat([["Slow Mod", [0.2, 0, ""]]])),
  },
} as unknown as Bundle;
const model = buildModel(bundle);
const item = (id: string, name: string, gameRef: string, maxRank: number | null, tags: string[]): MarketItem => ({ id, slug: id, gameRef, name, maxRank, subtypes: null, tags });
const index = indexItems([
  item("dear", "Dear Mod", "/M/Dear", 10, ["mod"]),
  item("plain", "Plain Mod", "/M/Plain", 5, ["mod"]),
  item("slow", "Slow Mod", "/M/Slow", 5, ["mod"]),
  item("rare", "Arcane Rare", "/A/Rare", 5, ["arcane_enhancement"]),
  item("legend", "Arcane Legend", "/A/Legend", 5, ["arcane_enhancement", "legendary"]),
  item("loose", "Arcane Loose", "/A/Loose", 5, ["arcane_enhancement"]),
  item("set", "Example Prime Set", EXAMPLE, null, ["set", "prime"]),
  item("barrel", "Example Prime Barrel", "/P/Barrel", null, ["component", "prime"]),
]);
const advice = { ...defaultAdvice(), vosforLens: "market" as const };
const NO_DROPS = new Map<string, number>();
const never = (id: string, name: string): SparesRules["neverSell"][number] => ({ id, name, cat: null });

interface Setup { masteryRank?: number | null; index?: MarketIndex | null; listings?: ListedCopies[]; minPrice?: number; minPlat?: number; model?: typeof model }
/** The card as Home works it out, for these choices. */
function card(f: (r: SparesRules) => void = () => {}, { masteryRank = null, index: ix = index, listings = [], minPrice = 5, minPlat = advice.minPlat, model: m = model }: Setup = {}) {
  const rates = { ...advice, minPlat };
  const spares = defaultSparesRules();
  f(spares);
  const worth = worthSelling(m, rates, undefined, NO_DROPS, masteryRank);
  const targets = sellTargets(m, spares, rates, ix, undefined, NO_DROPS, masteryRank);
  return { worth, targets, spares, ...readyToList({ model: m, worth, targets, spares, minimums: { minPrice }, advice: rates, index: ix, listings }) };
}
type Card = ReturnType<typeof card>;
const lines = (c: Card, name: string) => c.ready.filter((t) => t.name === name).map((t) => [t.quantity, t.each, t.plat]);

test("the usual choices: Worth selling's own lines", () => {
  const c = card();
  assert.deepEqual(lines(c, "Plain Mod"), [[4, 20, 80]]);
  assert.deepEqual(lines(c, "Dear Mod"), [[11, 188 / 11, 188]]);
  assert.deepEqual(lines(c, "Arcane Rare"), [[2, 105, 210]]);
  assert.deepEqual(lines(c, "Arcane Legend"), [[2, 160, 320]]);
  assert.deepEqual(lines(c, "Example Prime Barrel"), [[4, 30, 120]]);
  assert.deepEqual(lines(c, "Example Prime Set"), [[1, 60, 60]]);
  assert.deepEqual(lines(c, "Slow Mod"), []);
});

test("a mod on the never-sell list isn't ready to list", () => {
  const c = card((r) => (r.neverSell = [never("plain", "Plain Mod")]));
  assert.deepEqual(lines(c, "Plain Mod"), []);
  assert.deepEqual(lines(c, "Dear Mod"), lines(card(), "Dear Mod"), "the others stay");
  assert.equal(c.unlisted, card().unlisted - 1);
});

test("a never-sold arcane or set: nothing of it is ready, the set's loose parts included", () => {
  assert.deepEqual(lines(card((r) => (r.neverSell = [never("rare", "Arcane Rare")])), "Arcane Rare"), []);
  const c = card((r) => (r.neverSell = [never("set", "Example Prime Set")]));
  assert.deepEqual([lines(c, "Example Prime Set"), lines(c, "Example Prime Barrel")], [[], []]);
});

test("never sold holds before warframe.market's item list is read: by the names saved with it", () => {
  // The store's list is empty until it is read (marketStore.svelte.ts, `index`), never null.
  for (const ix of [indexItems([]), null]) {
    const c = card((r) => (r.neverSell = [never("plain", "Plain Mod")]), { index: ix });
    assert.deepEqual(lines(c, "Plain Mod"), []);
    assert.deepEqual(lines(c, "Arcane Rare"), [[2, 105, 210]]);
  }
});

test("a prime part priced close to its ducats: Sell spares keeps it for them, so it isn't ready", () => {
  // The barrel's 15 ducats at 1.8p are 27p; its 30p is more, but by less than a fifth.
  const rates = { ...advice, platPerDucat: 1.8 };
  const spares = defaultSparesRules();
  const worth = worthSelling(model, rates);
  assert.ok(worth.some((x) => x.name === "Example Prime Barrel"));
  const c = readyToList({ model, worth, targets: sellTargets(model, spares, rates, index), spares, minimums: { minPrice: 5 }, advice: rates, index, listings: [] });
  assert.ok(!c.ready.some((t) => t.name === "Example Prime Barrel"));
  assert.match(c.keptSplit, /Prime parts 120p/);
});

test("a higher number to keep: only the copies beyond it, at the price of the ranks left", () => {
  assert.deepEqual(lines(card((r) => (r.mods.keep = 5)), "Plain Mod"), [[1, 20, 20]]);
  assert.deepEqual(lines(card((r) => (r.mods.keep = 6)), "Plain Mod"), []);
  // Four kept: every maxed copy and one unranked. Nine unranked are left, at 12p each, not at the
  // average with the maxed ones.
  assert.deepEqual(lines(card((r) => (r.mods.keep = 4)), "Dear Mod"), [[9, 12, 108]]);
  assert.deepEqual(lines(card((r) => (r.arcanes.keepMaxed = 2)), "Arcane Rare"), [[1, 105, 105]]);
  assert.deepEqual(lines(card((r) => (r.prime.keep = 3)), "Example Prime Barrel"), [[1, 30, 30]]);
});

test("too few copies left to be worth a trade: not ready", () => {
  // Four at 20p are an 80p trade, one is 20p: under a 30p trade.
  const spares = defaultSparesRules();
  spares.mods.keep = 5;
  const rates = { ...advice, minPlat: 30 };
  const c = readyToList({ model, worth: worthSelling(model, rates), targets: sellTargets(model, spares, rates, index), spares, minimums: { minPrice: 5 }, advice: rates, index, listings: [] });
  assert.ok(!c.ready.some((t) => t.name === "Plain Mod"));
});

test("Legendary arcanes: left out of Ready to list and Worth selling under Mastery Rank 11, the same as ever at 11", () => {
  const low = card(undefined, { masteryRank: 10 });
  assert.deepEqual(lines(low, "Arcane Legend"), []);
  assert.ok(!low.worth.some((x) => x.name === "Arcane Legend"), "Worth selling");
  assert.deepEqual(lines(low, "Arcane Rare"), [[2, 105, 210]], "other arcanes at any rank");
  assert.deepEqual(card(undefined, { masteryRank: 11 }), card());
  assert.equal(worthTotal(card().worth) - worthTotal(low.worth), 320);
});

test("maxed arcanes still to fuse aren't ready to list: Sell spares lists fused ones only", () => {
  const c = card();
  assert.ok(c.worth.some((x) => x.name === "Arcane Loose"), "Arcanes counts it, with a word to fuse it first");
  assert.deepEqual(lines(c, "Arcane Loose"), []);
});

test("the lines add up to Worth selling: listed kinds, under the minimum and kept back", () => {
  for (const f of [() => {}, (r: SparesRules) => (r.mods.keep = 4), (r: SparesRules) => (r.neverSell = [never("plain", "Plain Mod"), never("rare", "Arcane Rare")])]) {
    const c = card(f, { minPrice: 15 });
    const ownKinds = c.candidates.filter((t) => t.kind !== "set" && t.kind !== "other").reduce((n, t) => n + t.plat, 0);
    assert.equal(Math.round(ownKinds) + c.kept, worthTotal(c.worth));
  }
  // Arcane Rare's 7 unranked copies (5p each) and Arcane Loose's maxed one to fuse (90p), by the
  // usual choices; the never-sold mod's 80p on top.
  assert.deepEqual([card().kept, card().keptSplit], [125, "Arcanes 125p"]);
  const c = card((r) => (r.neverSell = [never("plain", "Plain Mod")]));
  assert.deepEqual([c.kept, c.keptSplit], [205, "Arcanes 125p · Mods 80p"]);
  // A kind that isn't ticked isn't on the card at all.
  assert.equal(card((r) => (r.arcanes.on = false)).kept, 0);
});

/** The same catalog and prices, holding only these. */
const holding = (...inventory: InventoryRow[]) => buildModel({ ...bundle, inventory } as Bundle);
const LOOSE = inv("/A/Loose", "Arcane Loose", "arcane", 42);
const PLAIN = inv("/M/Plain", "Plain Mod", "mod", 6);
/** What Sell spares' own targets come to, at the daily prices. */
const offered = (c: Card) => c.targets.filter((t) => !t.hold && !t.noNew).map((t) => [t.name, t.rank, t.quantity]);

test("nothing on the card, but Sell spares lists the unranked copies of an arcane to fuse: said so", () => {
  const c = card((r) => (r.arcanes.which = "any"), { model: holding(LOOSE) });
  assert.deepEqual(offered(c), [["Arcane Loose", 0, 21]]);
  assert.deepEqual([c.byKind, c.kept, c.more, c.keptListed], [[], 90, true, true]);
  // Maxed copies only: Sell spares lists nothing of it, and "kept back" is the word.
  const usual = card(undefined, { model: holding(LOOSE) });
  assert.deepEqual([usual.targets, usual.kept, usual.more, usual.keptListed], [[], 90, false, false]);
});

test("nothing on the card, but Sell spares lists a whole set's parts loose: said so, and the mod is kept back", () => {
  const m = holding(PLAIN, inv(EXAMPLE, "Example Prime", "weapon", 1, { mastered: true }), inv("/P/Bp", "Example Prime Blueprint", "prime_part", 2), inv("/P/Barrel", "Example Prime Barrel", "prime_part", 2));
  const c = card((r) => ((r.prime.sellAs = "parts"), (r.mods.keep = 6)), { model: m });
  assert.deepEqual(offered(c).sort(), [["Example Prime Barrel", null, 2], ["Example Prime Blueprint", null, 2]]);
  assert.deepEqual([c.byKind, c.kept, c.more, c.keptListed], [[], 80, true, false]);
  // Without the parts, nothing is what Sell spares would list.
  const none = card((r) => (r.mods.keep = 6), { model: holding(PLAIN) });
  assert.deepEqual([none.byKind, none.kept, none.more, none.keptListed], [[], 80, false, false]);
});

test("everything on the card is listed: Sell spares is out of copies only when its own targets are", () => {
  const plain = { name: "Plain Mod", rank: 0, quantity: 4 };
  const c = card((r) => (r.arcanes.which = "any"), { model: holding(LOOSE, PLAIN), listings: [plain] });
  assert.ok(c.worthy.length);
  assert.deepEqual([c.byKind, c.more], [[], true]);
  const all = card((r) => (r.arcanes.which = "any"), { model: holding(LOOSE, PLAIN), listings: [plain, { name: "Arcane Loose", rank: 0, quantity: 21 }] });
  assert.deepEqual([all.byKind, all.more], [[], false]);
  // A listing of unranked copies, its rank given or not, leaves the maxed ones to list.
  const rare = holding(inv("/A/Rare", "Arcane Rare", "arcane", 3, { rank: 5 }));
  for (const rank of [0, null]) assert.equal(card(undefined, { model: rare, listings: [{ name: "Arcane Rare", rank, quantity: 2 }] }).more, true);
  assert.equal(card(undefined, { model: rare, listings: [{ name: "Arcane Rare", rank: 5, quantity: 2 }] }).more, false);
});

const me: Me = { id: "me", ingameName: "MadeUpSeller", platform: "pc", crossplay: true };
/** The cheapest seller in game, asking `platinum` for a copy at `rank`. */
const seller = (platinum: number, rank: number | null): BookOrder => ({
  id: `s${platinum}-${rank}`, type: "sell", platinum, quantity: 1, rank, subtype: null, visible: true,
  user: { id: "u1", ingameName: "ExamplePlayer", status: "ingame", platform: "pc", crossplay: true },
});
/** What the plan puts up new beside `orders`, with a seller in game asking `asks` for every item at every rank: name, rank, copies, price. */
const planned = (c: Card, m: typeof model, minPrice: number, asks: number, orders: MyOrder[] = []) => {
  const books = Object.fromEntries([...index.byId.values()].map((it) => [it.slug, (it.maxRank == null ? [null] : [0, it.maxRank]).map((rank) => seller(asks, rank))]));
  return bulkPlan({ model: m, index, orders, me, books, minPrice, minShare: 0, floors: {}, paused: {}, advice }, c.spares, c.targets)
    .flatMap((a) => (a.type === "create" ? [[a.item.name, a.rank, a.quantity, a.platinum]] : []));
};

test("a listing of an arcane's copies comes off the line of its own rank: unranked ones leave the maxed line alone", () => {
  // Two maxed copies to spare at 105p, and seven unranked ones at 5p each (a 21st of a maxed one).
  const any = (r: SparesRules) => (r.arcanes.which = "any");
  const MAXED = [2, 105, 210], LOOSE_7 = [7, 5, 35];
  const at = (rank: number | null, quantity: number): ListedCopies[] => [{ name: "Arcane Rare", rank, quantity }];
  const arcanes = (c: Card) => c.byKind.find((k) => k.kind === "arcane");
  const only = (r: SparesRules) => ((r.arcanes.legendary = false), any(r));
  assert.deepEqual(lines(card(any), "Arcane Rare"), [MAXED, LOOSE_7]);
  // Some of the unranked copies, all of them, and more than the line has.
  assert.deepEqual(lines(card(any, { listings: at(0, 3) }), "Arcane Rare"), [MAXED, [4, 5, 20]]);
  assert.deepEqual(lines(card(any, { listings: at(0, 7) }), "Arcane Rare"), [MAXED]);
  assert.deepEqual(lines(card(any, { listings: at(0, 20) }), "Arcane Rare"), [MAXED]);
  assert.deepEqual(arcanes(card(only, { listings: at(0, 7) })), { kind: "arcane", count: 2, plat: 210 });
  // Maxed copies only: no unranked line, and the maxed one is still whole.
  assert.deepEqual(lines(card(undefined, { listings: at(0, 7) }), "Arcane Rare"), [MAXED]);
  // A listing with no rank given is of unranked copies, as the plan reads it.
  assert.deepEqual(lines(card(any, { listings: at(null, 3) }), "Arcane Rare"), [MAXED, [4, 5, 20]]);
  // A copy ranked part way is on neither line: it comes off the unranked one, never the maxed one.
  assert.deepEqual(lines(card(any, { listings: at(3, 1) }), "Arcane Rare"), [MAXED, [6, 5, 30]]);
  // Maxed copies listed come off the maxed line first, and off the unranked one only beyond it: the
  // third is the one kept.
  assert.deepEqual(lines(card(any, { listings: at(5, 1) }), "Arcane Rare"), [[1, 105, 105], LOOSE_7]);
  assert.deepEqual(lines(card(any, { listings: at(5, 2) }), "Arcane Rare"), [LOOSE_7]);
  assert.deepEqual(lines(card(any, { listings: at(5, 3) }), "Arcane Rare"), [[6, 5, 30]]);
  // Both listed, whichever is read first.
  for (const listings of [[...at(0, 3), ...at(5, 1)], [...at(5, 1), ...at(0, 3)]]) assert.deepEqual(lines(card(any, { listings }), "Arcane Rare"), [[1, 105, 105], [4, 5, 20]]);
  // A mod is one line whatever the rank: a listing at any rank comes off it, as before.
  for (const rank of [0, 10, null]) assert.equal(lines(card(undefined, { listings: [{ name: "Dear Mod", rank, quantity: 1 }] }), "Dear Mod")[0][0], 10);
});

test("more maxed copies of an arcane listed than are spare: the kept one comes off the unranked line", () => {
  const rare = (quantity: number, rank: number | null = null) => inv("/A/Rare", "Arcane Rare", "arcane", quantity, { rank });
  const at = (maxed: number, unranked: number, listed: number) => {
    const m = holding(rare(maxed, 5), rare(unranked));
    return { m, c: card((r) => (r.arcanes.which = "any"), { model: m, listings: listed ? [{ name: "Arcane Rare", rank: 5, quantity: listed }] : [] }) };
  };
  const ready = (maxed: number, unranked: number, listed: number) => lines(at(maxed, unranked, listed).c, "Arcane Rare");
  // Two maxed, one of them kept, and one unranked.
  assert.deepEqual(ready(2, 1, 0), [[1, 105, 105], [1, 5, 5]]);
  assert.deepEqual(ready(2, 1, 1), [[1, 5, 5]]);
  assert.deepEqual(ready(2, 1, 2), []);
  assert.deepEqual(ready(2, 7, 2), [[6, 5, 30]]);
  // With that listing hidden, so left as it is, the plan puts up nothing of the arcane either.
  const { m, c } = at(2, 1, 2);
  const hidden: MyOrder = { id: "o1", itemId: "rare", type: "sell", platinum: 105, quantity: 2, rank: 5, subtype: null, visible: false, updatedAt: null };
  assert.deepEqual(planned(c, m, 5, 105, [hidden]), []);
  assert.deepEqual(planned(c, m, 5, 105, [{ ...hidden, quantity: 1 }]).map((x) => x.slice(0, 3)), [["Arcane Rare", 0, 1]]);
});

test("an arcane with no maxed line: a listing of its copies at any rank comes off the unranked line", () => {
  const ready = (held: InventoryRow[], rank: number | null, quantity = 1, f: (r: SparesRules) => void = () => {}) =>
    lines(card((r) => ((r.arcanes.which = "any"), f(r)), { model: holding(...held), listings: quantity ? [{ name: "Arcane Rare", rank, quantity }] : [] }), "Arcane Rare");
  const rare = (quantity: number, rank: number | null = null) => inv("/A/Rare", "Arcane Rare", "arcane", quantity, { rank });
  // The one maxed copy is the one kept. With it listed all the same, the unranked copy isn't spare.
  assert.deepEqual(ready([rare(1, 5), rare(1)], null, 0), [[1, 5, 5]]);
  assert.deepEqual(ready([rare(1, 5), rare(1)], 5), []);
  assert.deepEqual(ready([rare(1, 5), rare(7)], null, 0), [[7, 5, 35]]);
  assert.deepEqual(ready([rare(1, 5), rare(7)], 5), [[6, 5, 30]]);
  // A copy ranked part way, listed.
  const part = [rare(1, 3), rare(12)];
  assert.deepEqual(ready(part, null, 0), [[1, 5, 5]]);
  assert.deepEqual(ready(part, 3), []);
  // Three maxed copies, all kept by the number to keep: no maxed line either.
  const keepAll = (r: SparesRules) => (r.arcanes.keepMaxed = 3);
  assert.deepEqual(ready([rare(3, 5), rare(7)], 5, 1, keepAll), [[6, 5, 30]]);
  // Unranked copies listed come off it as ever, the rank given or not.
  for (const rank of [0, null]) assert.deepEqual(ready([rare(1, 5), rare(7)], rank, 3), [[4, 5, 20]]);
});

test("a daily price from half the minimum up to it: the plan goes by the sellers, so the card doesn't say nothing is left", () => {
  // Plain Mod's daily price is 20p. Dear Mod is never sold: what the card says is kept back.
  const m = holding(PLAIN, inv("/M/Dear", "Dear Mod", "mod", 10));
  const at = (minPrice: number, ix: MarketIndex | null = index) => card((r) => (r.neverSell = [never("dear", "Dear Mod")]), { model: m, minPrice, index: ix });
  assert.deepEqual([at(25).byKind, at(25).kept > 0, at(25).more], [[], true, true]);
  assert.deepEqual(planned(at(25), m, 25, 26), [["Plain Mod", 0, 4, 26]]);
  // Half the minimum exactly is still asked about; under it, whatever the sellers ask, it isn't.
  assert.equal(at(40).more, true);
  assert.deepEqual(planned(at(40), m, 40, 40), [["Plain Mod", 0, 4, 40]]);
  assert.equal(at(41).more, false);
  assert.deepEqual(planned(at(41), m, 41, 41), []);
  // The same before warframe.market's item list is read.
  for (const ix of [indexItems([]), null]) assert.deepEqual([at(25, ix).more, at(40, ix).more, at(41, ix).more], [true, true, false]);
});

test("everything on the card listed, and a spare priced between half the minimum and the minimum: not all Sell spares would list", () => {
  const m = holding(PLAIN, inv("/A/Rare", "Arcane Rare", "arcane", 3, { rank: 5 }));
  const at = (minPrice: number) => card(undefined, { model: m, minPrice, listings: [{ name: "Arcane Rare", rank: 5, quantity: 2 }] });
  for (const [minPrice, more] of [[25, true], [41, false]] as const) {
    assert.ok(at(minPrice).worthy.length);
    assert.deepEqual([at(minPrice).byKind, at(minPrice).more], [[], more]);
  }
});

test("the minimum is weighed at each rank's own daily price; a rank with none is never ruled out", () => {
  // Two maxed at 40p and nine unranked at 12p, 17p on average.
  const m = holding(inv("/M/Dear", "Dear Mod", "mod", 3, { rank: 10 }), inv("/M/Dear", "Dear Mod", "mod", 10));
  const at = (minPrice: number) => card(undefined, { model: m, minPrice });
  for (const [minPrice, more] of [[20, true], [50, true], [80, true], [81, false]] as const) assert.deepEqual([at(minPrice).byKind, at(minPrice).more], [[], more], `${minPrice}p`);
  assert.deepEqual(planned(at(50), m, 50, 55), [["Dear Mod", 10, 2, 55]]);
  // Ranked part way: the daily prices are for unranked and maxed copies only.
  const part = holding(inv("/M/Dear", "Dear Mod", "mod", 4, { rank: 5 }));
  for (const ix of [index, null]) assert.deepEqual([card(undefined, { model: part, minPrice: 81, index: ix }).byKind, card(undefined, { model: part, minPrice: 81, index: ix }).more], [[], true]);
});

test("too few copies left for a trade: Sell spares may still list them, so not all of it is kept back", () => {
  const at = (minPrice: number) => card((r) => (r.mods.keep = 5), { model: holding(PLAIN), minPlat: 30, minPrice });
  assert.deepEqual([at(5).byKind, at(5).kept, at(5).more, at(5).keptListed], [[], 80, true, true]);
  // From half the minimum up, the sellers decide; under half of it, that copy is left out too.
  assert.deepEqual([at(25).kept, at(25).more, at(25).keptListed], [80, true, true]);
  assert.deepEqual([at(41).kept, at(41).more, at(41).keptListed], [80, false, false]);
});

test("the page says nothing or everything of Sell spares only when its own targets agree", () => {
  const home = readFileSync(new URL("../src/lib/tabs/Home.svelte", import.meta.url), "utf8");
  assert.match(home, /\{card\.more \? "Nothing counted here, but Sell spares may have more to list\." : kept \? "Nothing Sell spares would list, as it is set\."/);
  assert.match(home, /\{card\.more \? "Everything counted here" : kept \? "Everything Sell spares would list"/);
  assert.match(home, /\{card\.keptListed \? "of Worth selling not counted here" : "kept back by Sell spares"\}/);
});

test("what is under the minimum may still be listed from half of it up, and the note under the card says so", () => {
  // Plain Mod's daily price is 20p: under a minimum of 25p or 41p, and under half of the second only.
  const m = holding(PLAIN);
  const at = (minPrice: number) => card(undefined, { model: m, minPrice });
  for (const minPrice of [25, 40, 41]) assert.deepEqual(at(minPrice).under.map((x) => x.name), ["Plain Mod"], `${minPrice}p`);
  assert.deepEqual(planned(at(25), m, 25, 26), [["Plain Mod", 0, 4, 26]]);
  assert.deepEqual(planned(at(40), m, 40, 40), [["Plain Mod", 0, 4, 40]]);
  // Sellers who don't ask enough: not listed, so the note promises nothing.
  assert.deepEqual(planned(at(25), m, 25, 24), []);
  assert.deepEqual(planned(at(41), m, 41, 60), []);
  // A mod whose average is under the minimum is one line here, at that average; the plan weighs each
  // rank by itself. 17p on average is under half of 50p, and the maxed copies' own 40p isn't.
  const dear = holding(inv("/M/Dear", "Dear Mod", "mod", 3, { rank: 10 }), inv("/M/Dear", "Dear Mod", "mod", 10));
  const mixed = card(undefined, { model: dear, minPrice: 50 });
  assert.deepEqual(mixed.under.map((x) => [x.name, x.each! < 25]), [["Dear Mod", true]]);
  assert.deepEqual(planned(mixed, dear, 50, 55), [["Dear Mod", 10, 2, 55]]);

  const home = readFileSync(new URL("../src/lib/tabs/Home.svelte", import.meta.url), "utf8");
  const note = home.match(/\{#if underMin >= 1\}<p class="dim small note" title="([^"]*)">/)?.[1] ?? "";
  assert.match(note, /priced under your minimum \(Sell spares\)/);
  assert.doesNotMatch(note, /not listed/);
  assert.match(note, /not in the figure above\./);
  assert.match(note, /Sell spares puts up nothing new whose own daily price, at its rank, is under half your minimum\. The rest it may still list: sellers in game may ask enough\./);
});

test("Prime parts, Mods and Arcanes: a spare counted there under the minimum may still be listed, and each page says so", () => {
  // Barrels 30p, Plain Mod 20p, Arcane Rare maxed 105p: counted in Worth selling whatever the minimum.
  const put = (minPrice: number, asks: number, name: string) => {
    const c = card(undefined, { minPrice });
    assert.ok(c.worth.some((x) => x.name === name), `${name} is counted`);
    assert.ok(c.under.some((x) => x.name === name), `${name} is under ${minPrice}p`);
    return planned(c, model, minPrice, asks).filter((x) => x[0] === name);
  };
  // From half the minimum up, the sellers decide; under half, nothing new goes up whatever they ask.
  assert.deepEqual([put(40, 45, "Example Prime Barrel"), put(40, 39, "Example Prime Barrel"), put(61, 65, "Example Prime Barrel")], [[["Example Prime Barrel", null, 4, 45]], [], []]);
  assert.deepEqual([put(25, 26, "Plain Mod"), put(25, 24, "Plain Mod"), put(41, 45, "Plain Mod")], [[["Plain Mod", 0, 4, 26]], [], []]);
  assert.deepEqual([put(150, 160, "Arcane Rare"), put(150, 149, "Arcane Rare"), put(211, 215, "Arcane Rare")], [[["Arcane Rare", 5, 2, 160]], [], []]);
  // The minimum is for a copy and Worth selling weighs a trade of up to six: a minimum lower than the
  // smallest trade leaves copies out too.
  const cheap = card(undefined, { minPrice: 41, minPlat: 60 });
  assert.ok(cheap.worth.some((x) => x.name === "Plain Mod"));
  assert.deepEqual(planned(cheap, model, 41, 45).filter((x) => x[0] === "Plain Mod"), []);

  for (const [page, what, rank] of [["Parts", "a part", ""], ["Mods", "a mod", ", at its rank,"], ["Arcanes", "an arcane", ", at its rank,"]]) {
    const src = readFileSync(new URL(`../src/lib/tabs/${page}.svelte`, import.meta.url), "utf8");
    const note = src.match(/<p class="dim small floor">([^<]*)<\/p>/)?.[1] ?? "";
    assert.doesNotMatch(note, /not listed there|nothing is left out/, page);
    assert.equal(note.replace(/^.*?\(set under Your rates on Prime parts\)\. /, ""), `Sell spares goes by its minimum price per copy (Never under, or the kind's own): ${what} whose daily price is under it can be counted here and still be listed there, as sellers in game may ask enough. It puts up nothing new whose own daily price${rank} is under half that minimum.`, page);
  }
});

test("under the minimum on Home: Worth selling counts the prime parts, mods and arcanes of it, not the sets", () => {
  // Sets are ticked from the start. At 61p the 60p set is under the minimum, and Arcane Rare is ready.
  const c = card(undefined, { minPrice: 61 });
  assert.ok(c.byKind.length);
  assert.ok(c.under.some((x) => x.kind === "set" && x.name === "Example Prime Set"));
  assert.ok(!c.worth.some((x) => x.name === "Example Prime Set"));
  for (const x of c.under.filter((t) => t.kind === "part" || t.kind === "mod" || t.kind === "arcane")) assert.ok(c.worth.some((w) => w.name === x.name), x.name);

  const home = readFileSync(new URL("../src/lib/tabs/Home.svelte", import.meta.url), "utf8");
  const note = home.match(/\{#if underMin >= 1\}<p class="dim small note" title="([^"]*)">/)?.[1] ?? "";
  assert.doesNotMatch(note, /\(Sell spares\): counted in Worth selling/);
  assert.match(note, /\(Sell spares\): not in the figure above\. Worth selling, on their pages, counts only the prime parts, mods and arcanes among them\. Sell spares puts up nothing new/);
});

test("whatever is chosen, never more than Worth selling: copies, platinum each, platinum in all", () => {
  const some: ((r: SparesRules) => void)[] = [
    () => {},
    (r) => (r.mods.keep = 1),
    (r) => (r.mods.keep = 3),
    (r) => (r.mods.dailyOnly = false),
    (r) => (r.arcanes.which = "any"),
    (r) => (r.arcanes.legendary = false),
    (r) => ((r.arcanes.which = "any"), (r.arcanes.keepMaxed = 2)),
    (r) => (r.prime.keep = 2),
    (r) => (r.neverSell = [never("dear", "Dear Mod")]),
  ];
  for (const sellAs of SELL_AS) for (const f of some) for (const masteryRank of [null, 10, 11]) for (const minPrice of [5, 15]) for (const listings of [[], [{ name: "Dear Mod", rank: 0, quantity: 2 }, { name: "Arcane Rare", rank: 5, quantity: 1 }]]) {
    const c = card((r) => ((r.prime.sellAs = sellAs), f(r)), { masteryRank, minPrice, listings });
    const said = `${sellAs} ${f} ${masteryRank} ${minPrice} ${listings.length}`;
    for (const name of new Set(c.candidates.filter((x) => x.kind === "part" || x.kind === "mod" || x.kind === "arcane").map((x) => x.name))) {
      const got = c.candidates.filter((x) => x.name === name);
      const most = c.worth.filter((x) => x.name === name);
      assert.ok(got.reduce((n, x) => n + x.quantity, 0) <= most.reduce((n, x) => n + x.copies, 0), `${name}, copies: ${said}`);
      assert.ok(got.reduce((n, x) => n + x.plat, 0) <= most.reduce((n, x) => n + x.plat, 0) + 1e-9, `${name}, platinum: ${said}`);
      // A mod's copies at the ranks that reach the minimum are priced at those ranks: over the average
      // of all its spares, which is Worth selling's price each, and never over its dearest rank's own.
      const top = (x: (typeof got)[number], w: (typeof most)[number]) => (x.kind === "mod" ? Math.max(model.price(name) ?? 0, model.priceMax(name) ?? 0) : w.each);
      assert.ok(got.every((x) => most.some((w) => x.quantity <= w.copies && x.each! <= top(x, w))), `${name}, each: ${said}`);
    }
    assert.ok(c.kept >= 0, said);
    // Sets and the rest: line for line as with the rules the card asked by before the choices for
    // prime parts, mods and arcanes were its own (those three off, prime sets whole).
    const r = c.spares;
    const setsOnly: SparesRules = { ...r, prime: { ...r.prime, on: r.prime.on && r.prime.sellAs !== "parts", sellAs: "sets" }, mods: { ...r.mods, on: false }, arcanes: { ...r.arcanes, on: false } };
    const before = readyToList({ model, worth: [], targets: sellTargets(model, setsOnly, advice, index, undefined, NO_DROPS, masteryRank), spares: r, minimums: { minPrice }, advice, index, listings });
    assert.deepEqual(c.candidates.filter((x) => !["part", "mod", "arcane"].includes(x.kind)), before.candidates, said);
  }
});

/** What the minimum leaves out of an item: copies, platinum each, platinum in all. */
const left = (c: Card, name: string) => c.under.filter((t) => t.name === name).map((t) => [t.quantity, t.each, t.plat]);

test("a mod's minimum is judged rank by rank: copies under it at their own rank aren't counted", () => {
  // Dear Mod's spares: two maxed at 40p and nine unranked at 12p, 188p in all, 17p on average.
  const at = (minPrice: number, f?: (r: SparesRules) => void, listings: ListedCopies[] = []) => card(f, { minPrice, listings });
  assert.deepEqual([lines(at(12), "Dear Mod"), left(at(12), "Dear Mod")], [[[11, 188 / 11, 188]], []], "every rank reaches 12p");
  // From 13p up the unranked copies are under the minimum, and the average still reaches it.
  for (const minPrice of [13, 15, 17]) assert.deepEqual([lines(at(minPrice), "Dear Mod"), left(at(minPrice), "Dear Mod")], [[[2, 40, 80]], [[9, 12, 108]]], `${minPrice}p`);
  // Plain Mod's four copies at 20p are the rest of the mods' line.
  assert.deepEqual(at(15).byKind.find((k) => k.kind === "mod"), { kind: "mod", count: 6, plat: 160 });
  assert.deepEqual([at(15).underMin, at(15).underSplit], [108, "Mods 108p"]);
  // An average under the minimum counts nothing, as before: the card never says more than it did.
  assert.deepEqual([lines(at(18), "Dear Mod"), left(at(18), "Dear Mod")], [[], [[11, 188 / 11, 188]]]);
  // One copy kept: Sell spares lists one more unranked copy than Worth selling counts. Three kept:
  // one maxed copy fewer, so one is left at 40p, and the average of the ten is 14.8p.
  assert.deepEqual([lines(at(15, (r) => (r.mods.keep = 1)), "Dear Mod"), left(at(15, (r) => (r.mods.keep = 1)), "Dear Mod")], [[[2, 40, 80]], [[9, 12, 108]]]);
  assert.deepEqual([lines(at(13, (r) => (r.mods.keep = 3)), "Dear Mod"), left(at(13, (r) => (r.mods.keep = 3)), "Dear Mod")], [[[1, 40, 40]], [[9, 12, 108]]]);
  // A maxed copy already listed is taken out of the two.
  assert.deepEqual(lines(at(15, undefined, [{ name: "Dear Mod", rank: 10, quantity: 1 }]), "Dear Mod"), [[1, 40, 40]]);
  // The same before warframe.market's item list is read.
  for (const ix of [indexItems([]), null]) {
    const c = card(undefined, { minPrice: 15, index: ix });
    assert.deepEqual([lines(c, "Dear Mod"), left(c, "Dear Mod")], [[[2, 40, 80]], [[9, 12, 108]]]);
  }
  // Copies ranked part way are priced as unranked ones, as Worth selling counts them: three of the
  // four at rank 5 are spare with the two maxed ones, 116p in all, 23.2p on average.
  const part = card(undefined, { model: holding(inv("/M/Dear", "Dear Mod", "mod", 3, { rank: 10 }), inv("/M/Dear", "Dear Mod", "mod", 4, { rank: 5 })), minPrice: 15 });
  assert.deepEqual([lines(part, "Dear Mod"), left(part, "Dear Mod")], [[[2, 40, 80]], [[3, 12, 36]]]);
});

test("a mod judged rank by rank: never more than on its average, and no copy under the minimum at its rank", () => {
  const of = (c: Card) => c.ready.filter((t) => t.name === "Dear Mod");
  const plat = (c: Card) => of(c).reduce((n, t) => n + t.plat, 0);
  const keeps: ((r: SparesRules) => void)[] = [() => {}, (r) => (r.mods.keep = 1), (r) => (r.mods.keep = 3), (r) => (r.mods.keep = 4)];
  const listed: ListedCopies[][] = [[], [{ name: "Dear Mod", rank: 10, quantity: 1 }], [{ name: "Dear Mod", rank: 0, quantity: 3 }], [{ name: "Dear Mod", rank: null, quantity: 2 }], [{ name: "Dear Mod", rank: 0, quantity: 9 }]];
  for (const f of keeps) for (const listings of listed) {
    // At 1p every rank reaches the minimum: the line as its average judges it.
    const whole = card(f, { minPrice: 1, listings });
    const average = whole.candidates.find((t) => t.name === "Dear Mod")!.each!;
    for (let minPrice = 1; minPrice <= 45; minPrice++) {
      const c = card(f, { minPrice, listings });
      const said = `${f} ${JSON.stringify(listings)} ${minPrice}p`;
      assert.ok(plat(c) <= (average >= minPrice ? plat(whole) : 0) + 1e-9, `platinum: ${said}`);
      // What Sell spares has of it at the ranks whose daily price reaches the minimum.
      const reach = c.targets.filter((t) => t.name === "Dear Mod" && !t.hold && (t.rank === 10 ? 40 : 12) >= minPrice).reduce((n, t) => n + t.quantity, 0);
      assert.ok(of(c).reduce((n, t) => n + t.quantity, 0) <= reach, `copies: ${said}`);
      assert.ok(of(c).every((t) => t.each! >= minPrice && t.plat <= t.each! * t.quantity + 1e-9), `each: ${said}`);
    }
  }
});

test("a mod held under two game paths with one name: rank by rank too, whichever path comes first", () => {
  const [A, B] = ["/M/DearOld", "/M/Dear"];
  const listing = (path: string) => indexItems([item("dear", "Dear Mod", path, 10, ["mod"])]);
  const of = (path: string, maxed: number, unranked: number) => [...(maxed ? [inv(path, "Dear Mod", "mod", maxed, { rank: 10 })] : []), inv(path, "Dear Mod", "mod", unranked)];
  /** What is ready, in all: copies and platinum. `ix`: the market's list, naming one path, or not read. */
  const ready = (rows: InventoryRow[], minPrice: number, ix: MarketIndex | null, listings: ListedCopies[] = []) => {
    const m = buildModel({ ...bundle, catalog: [...bundle.catalog, { uniqueName: A, name: "Dear Mod", category: "Mods", maxRank: 10, tradable: true }], inventory: rows } as unknown as Bundle);
    const c = card(undefined, { model: m, minPrice, index: ix, listings });
    const said = `${rows.map((r) => `${r.item_id} R${r.rank ?? 0} x${r.quantity}`).join(", ")} at ${minPrice}p`;
    // The lines still add up to Worth selling, and none has more copies than Sell spares at those ranks.
    assert.ok(Math.abs(c.candidates.reduce((n, t) => n + t.plat, 0) + c.kept - c.worth.reduce((n, x) => n + x.plat, 0)) <= 0.5, `adds up: ${said}`);
    const reach = c.targets.filter((t) => (t.rank === 10 ? 40 : 12) >= minPrice).reduce((n, t) => n + t.quantity, 0);
    assert.ok(c.ready.reduce((n, t) => n + t.quantity, 0) <= reach, `copies: ${said}`);
    return [c.ready.reduce((n, t) => n + t.quantity, 0), c.ready.reduce((n, t) => n + t.plat, 0)];
  };
  // Spare: three unranked under one path, two maxed and nine unranked under the other (17p on average).
  const [few, dear] = [of(A, 0, 5), of(B, 3, 10)];
  for (const rows of [[...few, ...dear], [...dear, ...few]]) {
    const said = rows[0].item_id;
    for (const ix of [listing(B), indexItems([]), null]) assert.deepEqual(ready(rows, 15, ix), [2, 80], `${said} first`);
    // The market lists the path with no maxed copy: nothing of it reaches the minimum.
    assert.deepEqual(ready(rows, 15, listing(A)), [0, 0], `${said} first`);
  }
  // Ten spares under each: four maxed and six unranked, and one maxed and nine unranked. Each path's
  // own maxed copies are counted, once.
  const [four, one] = [of(A, 5, 7), of(B, 2, 10)];
  for (const rows of [[...four, ...one], [...one, ...four]]) {
    const said = rows[0].item_id;
    for (const ix of [indexItems([]), null]) assert.deepEqual(ready(rows, 14, ix), [5, 200], `${said} first`);
    assert.deepEqual(ready(rows, 14, listing(B)), [1, 40], `${said} first`);
    // Where the path not listed comes first, its line stands for the listed copies: all four, and no
    // more platinum than its own ten came to.
    assert.deepEqual(ready(rows, 14, listing(A)), [4, rows[0].item_id === A ? 160 : 148], `${said} first`);
  }
  // Two maxed spares under one path, three maxed and five unranked under the other, which the market
  // lists. Whichever line comes first, the two together count the listed three and no more.
  const [two, three] = [of(A, 3, 1), of(B, 4, 6)];
  for (const rows of [[...two, ...three], [...three, ...two]]) assert.deepEqual(ready(rows, 15, listing(B)), [3, 120], `${rows[0].item_id} first`);
  // One maxed spare under each path, and four unranked under the one the market lists. The line that
  // comes first counts the listed maxed copy, so the other has none left to count and is left out whole.
  assert.deepEqual(ready([...of(A, 2, 1), ...of(B, 2, 5)], 15, listing(B)), [1, 40]);
  // One maxed and four unranked spares, 88p, stand for the listed path's four maxed ones: four copies
  // at 22p, not 40p. With one of them on a listing, the three left come to 66p; at 40p, up to the
  // line's 88p, they would be more than the 70.4p the average counted.
  const stands = [...of(A, 2, 5), ...of(B, 5, 2)];
  assert.deepEqual(ready(stands, 15, listing(B)), [4, 88]);
  assert.deepEqual(ready(stands, 15, listing(B), [{ name: "Dear Mod", rank: 10, quantity: 1 }]), [3, 66]);
});

test("a mod with more spares than a month sells: the ranks that reach the minimum, and the line's platinum in all", () => {
  // Four maxed spares at 40p and 59 unranked at 12p, 868p; one trade a day, so 30 of the 63 count.
  const many = buildModel({ ...bundle, inventory: [inv("/M/Dear", "Dear Mod", "mod", 5, { rank: 10 }), inv("/M/Dear", "Dear Mod", "mod", 60)], prices: { ...bundle.prices, trade_rate: { "Dear Mod": [1, 0, ""] } } } as unknown as Bundle);
  const at = (minPrice: number) => card(undefined, { model: many, minPrice });
  const month = (868 / 63) * 30;
  assert.deepEqual(lines(at(12), "Dear Mod"), [[63, 868 / 63, month]]);
  // The four maxed copies sell within the month; what is left of the line's platinum is under the minimum.
  const c = at(13);
  assert.deepEqual(lines(c, "Dear Mod"), [[4, 40, 160]]);
  assert.deepEqual(left(c, "Dear Mod").map((x) => x.slice(0, 2)), [[59, 12]]);
  assert.ok(Math.abs(c.candidates.reduce((n, t) => n + t.plat, 0) - month) < 1e-9);
  assert.equal(Math.round(c.candidates.reduce((n, t) => n + t.plat, 0)) + c.kept, worthTotal(c.worth));
  // Twenty maxed and forty unranked, 1,280p: the month's 30 come to 640p at the average. The twenty at
  // 40p would be 800p, so the line's 640p is all that counts, and nothing is left for the others.
  const maxed = buildModel({ ...bundle, inventory: [inv("/M/Dear", "Dear Mod", "mod", 21, { rank: 10 }), inv("/M/Dear", "Dear Mod", "mod", 41)], prices: { ...bundle.prices, trade_rate: { "Dear Mod": [1, 0, ""] } } } as unknown as Bundle);
  const most = card(undefined, { model: maxed, minPrice: 15 });
  assert.deepEqual([lines(most, "Dear Mod"), left(most, "Dear Mod")], [[[20, 40, 640]], [[40, 12, 0]]]);
});

test("Arcanes: a Legendary one better sold is kept under Mastery Rank 11, and its row says why", () => {
  const at = (mr: number | null) => arcaneSpares(model, advice, mr);
  const row = (mr: number | null) => at(mr).find((x) => x.row.name === "Arcane Legend")!;
  assert.equal(row(10).held, "Trading Legendary arcanes needs Mastery Rank 11, and yours is 10: kept until then");
  assert.ok(!arcanesWorthSelling(at(10)).some((x) => x.name === "Arcane Legend"));
  // At 11, or with no rank read, nothing changes, and no other arcane is ever held for it.
  assert.deepEqual(at(11), at(null));
  assert.equal(row(11).held, undefined);
  assert.ok(at(1).every((x) => !x.held || x.row.rarity === "Legendary"));
  // The page is handed the rank, says the reason on the row, card and details, and offers no Sell.
  const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  assert.match(src("src/App.svelte"), /<Page model=\{modelFor\("arcanes"\)\}[^>]* masteryRank=\{settings\.game\.masteryRank\}/);
  const page = src("src/lib/tabs/Arcanes.svelte");
  assert.match(page, /spareArcanes\(model, all, worth\.perVosfor, \{ lens, minPrice: advice\.minPlat, masteryRank \}\)/);
  assert.equal(page.match(/\{x\.held \?\? x\.why\}<\/(span|p)>/g)?.length, 3);
  assert.equal(page.match(/why=\{rankWhy\(r\)\}/g)?.length, 2);
  assert.doesNotMatch(page, /#if x\.verdict === "sell"|:else if x\.verdict === "sell"/);
});

test("Home hands the card the player's own choices, whole", () => {
  const home = readFileSync(new URL("../src/lib/tabs/Home.svelte", import.meta.url), "utf8");
  assert.match(home, /sellTargets\(model, spares, settings\.advice, mkt\.index, settings\.market\.sellable, drops\.recent, settings\.game\.masteryRank\)/);
  assert.match(home, /worthSelling\(model, settings\.advice, settings\.market\.sellable, drops\.recent, settings\.game\.masteryRank\)/);
  assert.equal(home.match(/@render keptNote\(\)/g)?.length, 3, "said whatever else the card says");
});
