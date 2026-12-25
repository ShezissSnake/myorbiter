// The small wrongs from the Mastery, Foundry, Mods and Arcanes bug hunt (T188), one test group each.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("Arcanes: every segmented choice has a name for a screen reader", () => {
  const page = src("src/lib/tabs/Arcanes.svelte");
  const segs = page.match(/<Seg\b[^>]*>/g) ?? [];
  assert.ok(segs.length > 0);
  for (const s of segs) assert.match(s, /\blabel="[^"]+"/, `a Seg with no label renders a radiogroup nothing names: ${s.slice(0, 60)}`);
});

// ---------------------------------------------------------------- the Sell price's tooltip
import { sellWhy } from "../src/lib/core/arcaneText";
import type { SpareArcane } from "../src/lib/core/vosfor";
import type { ArcaneRow } from "../src/lib/core/views";

const spare = (row: Partial<ArcaneRow>, x: Partial<SpareArcane>): SpareArcane =>
  ({ row: { needed: 21, price: null, priceMax: null, ...row } as ArcaneRow, maxed: 0, unranked: 0, sellPlat: null, each: null, vosfor: null, dissolvePlat: null, verdict: "sell", why: "", ...x }) as SpareArcane;

test("the Sell tooltip names a share of a maxed price only when there is a maxed price", () => {
  // No maxed price: each loose copy is its own price, so there is no "1/21 of a maxed one" to take.
  const own = sellWhy(spare({ price: 3 }, { unranked: 4, each: 3 }));
  assert.doesNotMatch(own, /lower of|1\/21/, own);
  assert.match(own, /4 loose at 3p each \(its own 3p/);
  // Both prices: the lower of the two, as before.
  assert.equal(sellWhy(spare({ price: 3, priceMax: 21 }, { unranked: 4, each: 1 })), "4 loose at 1p each (the lower of its own 3p and 1/21 of a maxed one)");
  // No price of its own: the share alone.
  assert.equal(sellWhy(spare({ priceMax: 42 }, { unranked: 4, each: 2 })), "4 loose at 2p each (1/21 of a maxed one)");
  // Maxed copies and loose ones together.
  assert.equal(sellWhy(spare({ priceMax: 42 }, { maxed: 2, unranked: 4, each: 2 })), "2 maxed at 42p + 4 loose at 2p each (1/21 of a maxed one)");
  assert.equal(sellWhy(spare({ priceMax: 42 }, { maxed: 2 })), "2 maxed at 42p");
});

// ---------------------------------------------------------------- the Collection cell
import { collectionLabel } from "../src/lib/core/arcaneText";

test("the Collection cell says maxed only of a copy that is maxed; enough loose copies are ready to fuse", () => {
  const row = (copies: number, maxedCopies: number, needed = 21) => ({ complete: copies >= needed || maxedCopies > 0, copies, needed, maxedCopies });
  assert.equal(collectionLabel(row(21, 1)), "maxed", "a maxed copy");
  assert.equal(collectionLabel(row(21, 0)), "ready to fuse", "21 unranked copies are not a maxed arcane yet");
  assert.equal(collectionLabel(row(21, 0, 21)), "ready to fuse", "R4 (15 copies) and 6 unranked: enough, not fused");
  assert.equal(collectionLabel(row(10, 0, 10)), "ready to fuse", "an arcane that maxes at R3 takes 10");
  assert.equal(collectionLabel(row(10, 0)), "10/21", "short of a maxed one");
  assert.equal(collectionLabel(row(43, 1)), "43/21", "more than one maxed one's worth: the count, as before");
});

// ---------------------------------------------------------------- the Mods detail's spare line
import { spareBeyond } from "../src/lib/core/modText";
import { LICH_MOD_KEEP } from "../src/lib/core/views";

test("a mod kept for liches says it is spare beyond the copies kept, not beyond one and one to give away", () => {
  assert.equal(spareBeyond({ extras: 3, keptFor: null, keep: 2 }), "3 spare, beyond your best copy and one to give away");
  const kept = spareBeyond({ extras: 3, keptFor: `${LICH_MOD_KEEP} kept for the 1 Kuva weapon you haven't mastered`, keep: LICH_MOD_KEEP });
  assert.equal(kept, `3 spare, beyond the ${LICH_MOD_KEEP} kept`);
  assert.doesNotMatch(kept, /one to give away/);
});

test("the Mods detail words its spare line through spareBeyond", () => {
  assert.match(src("src/lib/tabs/Mods.svelte"), /\{spareBeyond\(r\)\}/);
});

// ---------------------------------------------------------------- Mods: Spare copies
import { modsSpareCopies } from "../src/lib/core/modText";

test("Mods' Spare copies counts the spares of tradable mods, whatever the filters show", () => {
  assert.equal(modsSpareCopies([{ extras: 3, tradable: true }, { extras: 4, tradable: true }, { extras: 5, tradable: false }, { extras: 0, tradable: true }]), 7, "an untradable mod's spares are not copies to trade");
  assert.equal(modsSpareCopies([]), 0);
  // The page sums every row, not the filtered list (Tradable and Sold daily are on to start and hide
  // slow sellers' spares, which Worth selling, beside it, doesn't leave out for the filters either).
  const page = src("src/lib/tabs/Mods.svelte");
  assert.match(page, /const extras = \$derived\(modsSpareCopies\(all\)\)/);
  assert.doesNotMatch(page, /rows\.reduce\(\(n, r\) => n \+ r\.extras/);
});

// ---------------------------------------------------------------- Mastery: gear the catalog doesn't list
import { buildModel } from "../src/lib/core/model";
import { masteryRows } from "../src/lib/core/views";
import { pointsText } from "../src/lib/core/masteryText";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null });
const bundleOf = (inventory: InventoryRow[], catalog: CatalogItem[] = []) => ({ observed_at: 1_700_000_000, inventory, catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } }) as unknown as Bundle;

test("gear the catalog doesn't list shows its mastery points as an estimate; listed gear doesn't", () => {
  const listed = { uniqueName: "/Lotus/Weapons/Tenno/Rifle/ListedRifle", name: "Listed Rifle", category: "Primary", type: "Rifle", masterable: true } as CatalogItem;
  const held = [inv("/Lotus/Weapons/Tenno/Rifle/BrandNewRifle", "Brand New Rifle", "weapon", 1), inv("/Lotus/Powersuits/NewFrame/NewFrameSuit", "New Frame", "frame", 1), inv(listed.uniqueName, "Listed Rifle", "weapon", 1)];
  const rows = new Map(masteryRows(buildModel(bundleOf(held, [listed]))).map((r) => [r.name, r]));
  assert.equal(rows.get("Brand New Rifle")?.estimated, true);
  assert.equal(rows.get("New Frame")?.estimated, true);
  assert.equal(rows.get("Brand New Rifle")?.points, 3000, "the numbers themselves are unchanged");
  assert.equal(rows.get("New Frame")?.points, 6000);
  assert.notEqual(rows.get("Listed Rifle")?.estimated, true, "the catalog gives its own");
  assert.equal(pointsText(rows.get("Brand New Rifle")!), "≈ 3,000");
  assert.equal(pointsText(rows.get("Listed Rifle")!), "3,000");
  assert.match(src("src/lib/tabs/Mastery.svelte"), /pointsText\(r\)/);
});

// ---------------------------------------------------------------- Mastery: Ranking up
import { rankingUp } from "../src/lib/core/foundry";

test("Ranking up counts what is in your arsenal, not an item still in the Foundry", () => {
  const item = (uniqueName: string, name: string, extra: Partial<CatalogItem> = {}) => ({ uniqueName, name, category: "Warframes", masterable: true, ...extra }) as CatalogItem;
  const catalog = [
    item("/W/Rhino", "Rhino"),
    item("/W/Nidus", "Nidus", { components: [{ uniqueName: "/Lotus/Types/Recipes/Nidus/Blueprint", name: "Blueprint", itemCount: 1 }] } as Partial<CatalogItem>),
    item("/W/Mesa", "Mesa", { components: [{ uniqueName: "/Lotus/Types/Recipes/Mesa/Blueprint", name: "Blueprint", itemCount: 1 }] } as Partial<CatalogItem>),
  ];
  // Rhino held; Nidus building; Mesa held and a second one building (it is in the arsenal too).
  const foundry = { "/Lotus/Types/Recipes/Nidus/Blueprint": 1, "/Lotus/Types/Recipes/Mesa/Blueprint": 1 };
  const m = buildModel(bundleOf([inv("/W/Rhino", "Rhino", "frame", 1), inv("/W/Mesa", "Mesa", "frame", 1)], catalog), undefined, foundry);
  const open = masteryRows(m);
  assert.deepEqual(open.filter((r) => r.acq.difficulty === 0).map((r) => r.name).sort(), ["Mesa", "Nidus", "Rhino"], "all three are rows to level, the Foundry's one with its stage tag");
  assert.deepEqual(rankingUp(m, open).map((r) => r.name).sort(), ["Mesa", "Rhino"], "Nidus can't be ranked until it is built");
  assert.match(src("src/lib/tabs/Mastery.svelte"), /const levelRows = \$derived\(rankingUp\(model, open\)\)/);
});

test("Home's to rank up is Mastery's Ranking up: the same function, so a Foundry item counts in neither", () => {
  const home = src("src/lib/tabs/Home.svelte");
  assert.match(home, /const toLevel = \$derived\(rankingUp\(model, rows\)\.sort\(/);
  assert.match(home, /import \{[^}]*\brankingUp\b[^}]*\} from "\.\.\/core\/foundry"/);
});

import { pointsTitle } from "../src/lib/core/masteryText";

test("the ≈ hover says the figure is an estimate, without claiming why or what a kind gives", () => {
  const t = pointsTitle({ estimated: true });
  assert.match(t, /^An estimate/);
  assert.doesNotMatch(t, /catalog|lists it|3,000|6,000|a weapon/i, t);
  assert.equal(pointsTitle({}), "Mastery points at max rank");
});
