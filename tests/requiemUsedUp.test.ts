// A Requiem mod with every charge spent is still held, but it kills no lich: "keep at least N" counts
// only copies that can still be used, and a spent copy is never offered as if it were a whole one.
// The game keeps a Requiem mod's charges in the rank it reads as (views.ts, requiemUsedUp): a whole
// copy is unranked, each use adds a rank, and at its max rank (three) none is left. The models are
// shaped as TennoScope reads them (the path, `#rank` rows); the player is made up. Oull's path is
// taken to be …/Immortal/ImmortalWildcardMod, which REQUIEM_MOD matches as it matches the other eight.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { bulkPlan, provenSpare, sellTargets, type BulkContext, type BulkRules } from "../src/lib/core/bulk";
import { guardListing, spareNow } from "../src/lib/core/listGuard";
import { indexItems, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { inventoryRows, modRows, modSpares, requiemUsedUp } from "../src/lib/core/views";
import { spareRows, defaultSellChoices } from "../src/lib/core/spares";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import { defaultAdvice } from "../src/lib/backend";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const NOW = Date.UTC(2026, 11, 1, 8, 0, 0);
const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const cat = (uniqueName: string, name: string, category: string, extra: Partial<CatalogItem> = {}) => ({ uniqueName, name, category, ...extra }) as CatalogItem;

const OULL = "/Lotus/Upgrades/Mods/Immortal/ImmortalWildcardMod";
const COP = "/Lotus/Upgrades/Mods/Immortal/AntivirusEightMod";
const KUVA = ["Kuva Bramma", "Kuva Brakk", "Tenet Livia"];
const kuvaPath = (n: string) => `/Lotus/Weapons/Lich/${n.replace(/ /g, "")}`;

/** Oull: `whole` unranked copies, and copies at a rank (charges spent) by rank. */
const oull = (whole: number, byRank: Record<number, number> = {}): InventoryRow[] => [
  ...(whole ? [inv(OULL, "Oull", "mod", whole, { max_rank: 3 })] : []),
  ...Object.entries(byRank).map(([rank, n]) => inv(`${OULL}#${rank}`, "Oull", "mod", n, { rank: Number(rank), max_rank: 3 })),
];

/**
 * An account's read; `mastered`: every Kuva and Tenet weapon mastered (the lich rule no longer holds
 * five); "unknown": the catalog lists no Kuva or Tenet weapon (every copy is kept).
 */
const account = (held: InventoryRow[], mastered: boolean | "unknown" = false): Bundle => ({
  observed_at: Math.floor(NOW / 1000) - 600,
  inventory: [...held, ...(mastered === "unknown" ? [] : KUVA.filter((n, i) => mastered || i === 0).map((n) => inv(kuvaPath(n), n, "weapon", 0, { mastered: true })))],
  catalog: [
    ...(mastered === "unknown" ? [] : KUVA.map((n) => cat(kuvaPath(n), n, n === "Kuva Brakk" ? "Secondary" : n === "Tenet Livia" ? "Melee" : "Primary", { masterable: true }))),
    cat(OULL, "Oull", "Mods", { maxRank: 3, tradable: false, rarity: "Rare", type: "Parazon Mod" }),
    cat(COP, "Computer Cop", "Mods", { maxRank: 3, tradable: false, rarity: "Rare", type: "Parazon Mod" }),
  ],
  relics: [],
  prices: { prices: { Oull: 20, "Computer Cop": 6 }, max_rank_prices: { Oull: 40, "Computer Cop": 6 }, trade_rate: { Oull: [30, 22, ""], "Computer Cop": [20, 22, ""] } },
});

const items: MarketItem[] = [
  { id: "oull", slug: "oull", gameRef: OULL, name: "Oull", maxRank: 3, subtypes: null, tags: ["mod", "rare", "parazon"] },
];
const index = indexItems(items);
const me = { id: "me", platform: "pc", crossplay: true };
const seller = (platinum: number, rank: number): BookOrder => ({
  id: `b${platinum}-${rank}`, type: "sell", platinum, quantity: 1, rank, subtype: null, visible: true,
  user: { id: `u${platinum}`, ingameName: `Seller${platinum}`, status: "ingame", platform: "pc", crossplay: true },
});
const order = (id: string, quantity: number, platinum: number, rank: number): MyOrder => ({
  id, itemId: "oull", type: "sell", platinum, quantity, rank, subtype: null, visible: true, updatedAt: null,
});
const RULES: BulkRules = { sets: true, arcanes: true, mods: true, parts: true, partsKeep: 10, other: true, imprints: true, priority: "trades" };
const advice = defaultAdvice();
type M = ReturnType<typeof buildModel>;
const ctx = (m: M, orders: MyOrder[] = []): BulkContext => ({
  model: m, index, orders, me, books: { oull: [seller(18, 0), seller(38, 3)] }, minPrice: 5, minByCategory: {}, minShare: 0.5, floors: {}, paused: {}, sell: defaultSellChoices(), advice,
});
const targets = (m: M) => sellTargets(m, RULES, advice, index, defaultSellChoices()).filter((t) => t.name === "Oull").map((t) => `R${t.rank}×${t.quantity}`);
const plan = (m: M, orders: MyOrder[] = []) => bulkPlan(ctx(m, orders), RULES, sellTargets(m, RULES, advice, index, defaultSellChoices()));
const created = (m: M) => plan(m).flatMap((a) => (a.type === "create" ? [`${a.item.name}|R${a.rank}|${a.quantity}`] : []));
const guard = (m: M, quantity: number, rank: number, manual = false) =>
  guardListing({ model: m, index, sell: defaultSellChoices(), advice, now: NOW, rules: defaultSparesRules() }, { item: items[0], rank, subtype: null, quantity, platinum: 18, manual });
/** What the listing form and Orders' search count as free to go up at a rank, by hand. */
const free = (m: M, rank: number) => spareNow({ model: m, index, sell: defaultSellChoices(), advice, rules: defaultSparesRules() }, items[0], rank, null, []);
const row = (m: M) => modRows(m).find((r) => r.name === "Oull")!;

test("requiem used up: four used up and two whole, keep five: nothing is offered", () => {
  const m = buildModel(account(oull(2, { 3: 4 })));
  const r = row(m);
  assert.deepEqual([r.total, r.usedUp, r.extras], [2, 4, 0], "two copies can still be used; the four used up are apart");
  assert.deepEqual(r.ranks, [{ rank: 0, count: 2 }]);
  assert.deepEqual(targets(m), []);
  assert.deepEqual(created(m), []);
  const g = guard(m, 1, 0);
  assert.equal(g.ok, false, "the last check sends nothing either");
  assert.match(!g.ok ? g.why : "", /^Didn't list Oull R0: Requiem mods are kept while Kuva and Tenet weapons are left to master \(5 kept\)/);
});

test("requiem used up: six whole, keep five: one is offered, unranked", () => {
  const m = buildModel(account(oull(6)));
  assert.deepEqual([row(m).total, row(m).usedUp, row(m).extras], [6, 0, 1]);
  assert.deepEqual(targets(m), ["R0×1"]);
  assert.deepEqual(created(m), ["Oull|R0|1"]);
  assert.equal(guard(m, 1, 0).ok, true);
  assert.equal(guard(m, 2, 0).ok, false, "never one that would leave four");
});

test("requiem used up: more used up than the keep, only whole copies beyond five go, none as maxed", () => {
  const m = buildModel(account(oull(6, { 3: 7 })));
  assert.deepEqual([row(m).total, row(m).usedUp, row(m).extras], [6, 7, 1]);
  assert.deepEqual(targets(m), ["R0×1"]);
  assert.deepEqual(created(m), ["Oull|R0|1"]);
  // A used-up copy, rank 3, isn't priced or valued as a maxed one.
  assert.equal(row(m).extrasValue, 20);
  const g = guard(m, 1, 3);
  assert.equal(g.ok, false);
  assert.match(!g.ok ? g.why : "", /Didn't list Oull R3: A Requiem mod is sold only whole, unranked: a ranked copy has charges spent/);
});

test("requiem used up: with every lich weapon mastered, two usable are kept and used-up copies still never go", () => {
  const m = buildModel(account(oull(3, { 3: 4 }), true));
  const r = row(m);
  assert.equal(r.keptFor, null, "the lich rule no longer holds five");
  assert.deepEqual([r.total, r.usedUp, r.extras], [3, 4, 1]);
  assert.deepEqual(targets(m), ["R0×1"], "not the used-up copies as the spare 'maxed' ones");
  assert.equal(guard(m, 1, 0).ok, true);
  assert.equal(guard(m, 1, 3).ok, false);
});

test("requiem used up: a partly used copy counts toward the five kept, and is never offered", () => {
  // Six with charges spent (rank 2) and one whole: seven usable, five kept, the partly used first.
  const m = buildModel(account(oull(1, { 2: 6 })));
  const r = row(m);
  assert.deepEqual([r.total, r.usedUp, r.extras], [7, 0, 1]);
  assert.deepEqual(modSpares(r), [{ rank: 0, count: 1 }]);
  assert.deepEqual(targets(m), ["R0×1"]);
  assert.equal(guard(m, 1, 2).ok, false, "a ranked Requiem copy never goes up as if whole");
  // Three partly used and four whole: five kept (the three and two whole), two whole go.
  assert.deepEqual(targets(buildModel(account(oull(4, { 1: 3 })))), ["R0×2"]);
});

test("requiem used up: a listing of a ranked Requiem copy comes down, whoever made it", () => {
  const m = buildModel(account(oull(3, { 3: 4 }), true));
  const actions = plan(m, [order("spent", 2, 38, 3)]);
  const down = actions.find((a) => a.type === "remove");
  assert.ok(down && down.type === "remove" && down.order.id === "spent", "a used-up copy isn't left up as a maxed one");
  assert.match(down.type === "remove" ? down.why : "", /sold only whole/);
  const p = provenSpare({ model: m, index }, "mod", items[0], 3, null);
  assert.deepEqual([p?.spare, p?.cap], [0, 0]);
});

test("requiem used up: Inventory shows them apart, unpriced and with nothing to list", () => {
  const m = buildModel(account(oull(2, { 3: 4 })));
  const rows = inventoryRows(m).filter((r) => r.name === "Oull");
  const spent = rows.find((r) => r.rank === 3)!;
  assert.equal(spent.usedUp, true);
  assert.deepEqual([spent.quantity, spent.price, spent.worth, spent.marketName], [4, null, null, null]);
  const whole = rows.find((r) => r.rank === 0)!;
  assert.equal(whole.usedUp, undefined);
  assert.equal(whole.price, 20);
  assert.deepEqual(spareRows(m, index).filter((r) => r.name === "Oull").map((r) => [r.rank, r.quantity, r.spare]), [[0, 2, 0]]);
});

test("requiem used up: only a Requiem mod at its max rank, known", () => {
  assert.equal(requiemUsedUp(OULL, 3, 3), true);
  assert.equal(requiemUsedUp(`${OULL}#3`, 3, 3), true);
  assert.equal(requiemUsedUp(OULL, 2, 3), false);
  assert.equal(requiemUsedUp(OULL, null, 3), false);
  assert.equal(requiemUsedUp(OULL, 3, null), true, "with no max rank known, a ranked copy may be used up: it isn't counted");
  assert.equal(requiemUsedUp(OULL, 1, null), true);
  assert.equal(requiemUsedUp(OULL, 0, null), false, "an unranked copy is whole");
  assert.equal(requiemUsedUp(COP, 3, 3), false, "Antivirus mods keep their ranks as they were");
  // An Antivirus mod's rows are counted as before: its maxed copies are its best ones.
  const m = buildModel(account([inv(COP, "Computer Cop", "mod", 3, { max_rank: 3 }), inv(`${COP}#3`, "Computer Cop", "mod", 4, { rank: 3, max_rank: 3 })]));
  const cop = modRows(m).find((r) => r.name === "Computer Cop")!;
  assert.deepEqual([cop.total, cop.usedUp, cop.charges], [7, undefined, undefined]);
  assert.deepEqual(cop.ranks, [{ rank: 3, count: 4 }, { rank: 0, count: 3 }]);
});

test("requiem used up: with no max rank known, a ranked copy is never counted toward the five, so no whole copy goes for it", () => {
  // The read and the catalog give Oull no max rank: which ranked copies are used up can't be told.
  const b = account(oull(2, { 3: 4 }).map((r) => ({ ...r, max_rank: null })));
  b.catalog = b.catalog.map((c) => (c.uniqueName === OULL ? { ...c, maxRank: undefined } : c));
  const m = buildModel(b);
  const r = row(m);
  assert.deepEqual([r.total, r.usedUp, r.extras], [2, 4, 0]);
  assert.deepEqual(targets(m), []);
  assert.equal(guard(m, 1, 0, true).ok, false);
  const spent = inventoryRows(m).find((x) => x.name === "Oull" && x.rank === 3)!;
  assert.deepEqual([spent.usedUp, spent.price, spent.tradesPerDay], [true, null, null]);
});

test("requiem used up: Inventory gives used-up and partly used copies no price, worth or sold a day", () => {
  const m = buildModel(account(oull(2, { 1: 3, 3: 4 })));
  const rows = inventoryRows(m).filter((r) => r.name === "Oull");
  const at = (rank: number) => rows.find((r) => r.rank === rank)!;
  assert.deepEqual([at(3).usedUp, at(3).price, at(3).worth, at(3).tradesPerDay, at(3).marketName], [true, null, null, null, null]);
  assert.deepEqual([at(1).partlyUsed, at(1).usedUp, at(1).price, at(1).worth, at(1).tradesPerDay, at(1).marketName], [true, undefined, null, null, null, null]);
  // The whole copies keep theirs.
  assert.deepEqual([at(0).partlyUsed, at(0).price, at(0).worth, at(0).marketName], [undefined, 20, 40, "Oull"]);
  assert.ok((at(0).tradesPerDay ?? 0) > 0);
});

// Copies with charges spent and no whole copy: the mod has no row on Mods (nothing there can be
// sold), but its keep rule still answers for it, by hand and in the plan.
const NO_WHOLE: [string, InventoryRow[], number][] = [
  ["four used up and no whole one", oull(0, { 3: 4 }), 3],
  ["partly used copies only, at ranks 1 and 2", oull(0, { 1: 3, 2: 4 }), 2],
];
for (const [what, held, listedAt] of NO_WHOLE) {
  for (const weapons of [false, true, "unknown"] as const) {
    const when = weapons === "unknown" ? "lich weapons unknown" : weapons ? "every lich weapon mastered" : "lich weapons left";
    test(`requiem used up: ${what}, ${when}: nothing of it goes, by hand or by the plan`, () => {
      const m = buildModel(account(held, weapons));
      assert.deepEqual(targets(m), []);
      for (const rank of [0, 1, 2, 3]) {
        const g = guard(m, 1, rank, true);
        assert.equal(g.ok, false, `by hand at R${rank}`);
        assert.match(!g.ok ? g.why : "", new RegExp(`^Didn't list Oull R${rank}: `));
        assert.equal(guard(m, 1, rank).ok, false, `the plan's own listing at R${rank}`);
        const n = free(m, rank);
        assert.deepEqual([n?.free, n?.spare], [0, 0], `the spare count shown at R${rank}`);
        const p = provenSpare({ model: m, index }, "mod", items[0], rank, null, true);
        assert.equal(p?.spare, 0, `provenSpare at R${rank}`);
        // Above rank 0, a hard rule: a listing there comes down whoever made it.
        if (rank > 0) assert.equal(p?.cap, 0, `provenSpare's cap at R${rank}`);
      }
      assert.deepEqual(spareRows(m, index).filter((r) => r.name === "Oull" && r.spare > 0), []);
      // A listing of those copies comes down, whoever made it.
      const actions = plan(m, [order("ranked", 2, 38, listedAt)]);
      const down = actions.find((a) => a.type === "remove");
      assert.ok(down && down.type === "remove" && down.order.id === "ranked", JSON.stringify(actions.map((a) => a.type)));
      assert.equal(actions.filter((a) => a.type === "create" || a.type === "update").length, 0);
    });
  }
}
