// Inventory's Sell button for Legendary arcanes, which trade only from Mastery Rank 11: off below it
// with the reason, as on Arcanes, and as before at 11 or with no rank read. The player is on PC and
// the collection is a whole read a minute old: only a rank that came with such a read turns Sell off
// (inventoryTradeRank.test.ts has the older read). The page is drawn as the app draws it (rendered
// on the server), on a made-up collection.
import { effectRoot } from "./support/runes";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentHooks } from "./support/component-hooks";
import { buildModel, marketNamesOf } from "../src/lib/core/model";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

registerHooks(componentHooks);

const inv = (item_id: string, name: string, quantity: number, rank: number | null, category = "arcane"): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank, max_rank: category === "arcane" ? 5 : null,
});
const arcane = (uniqueName: string, name: string, rarity: string) => ({ uniqueName, name, category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity });
const NEW = "/A/New";
// New isn't in the catalog yet: only warframe.market's list names it and says it is Legendary.
const market = marketNamesOf([{ gameRef: NEW, name: "Example New", tags: ["arcane_enhancement", "legendary"] }]);
const model = buildModel(
  {
    observed_at: Date.now() / 1000 - 60,
    // Example Twin is listed under two paths, and only the first says its rarity.
    catalog: [arcane("/A/Legend", "Example Legend", "Legendary"), arcane("/A/Rare", "Example Rare", "Rare"), arcane("/A/Twin", "Example Twin", "Legendary"), { ...arcane("/A/TwinToo", "Example Twin", ""), rarity: undefined }, { uniqueName: "/W/Mastered", name: "Example Mastered", category: "Primary", masterable: true }],
    // Something mastered, held no more: without any mastery the read would be a partial one.
    inventory: [inv("/A/Legend#5", "Example Legend", 3, 5), inv("/A/Legend", "Example Legend", 4, null), inv("/A/Rare#5", "Example Rare", 3, 5), inv("/A/TwinToo#5", "Example Twin", 3, 5), inv(`${NEW}#5`, "New", 3, 5), { ...inv("/W/Mastered", "Example Mastered", 0, null, "weapon"), mastered: true }],
    relics: [],
    prices: { prices: { "Example Legend": 8, "Example Rare": 5, "Example Twin": 8, "Example New": 8 }, max_rank_prices: { "Example Legend": 160, "Example Rare": 90, "Example Twin": 160, "Example New": 160 } },
  } as unknown as Bundle,
  undefined, null, null, null, null, null, null, market,
);

const { render } = await import("svelte/server");
const { loadSettings } = await import("../src/lib/backend");
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null };
const settings = await loadSettings();
const { mkt } = await import("../src/lib/marketStore.svelte");
mkt.rules = settings.market;
const { default: Page } = (await import(new URL("../src/lib/tabs/Inventory.svelte", import.meta.url).href)) as { default: never };
const draw = (masteryRank: number | null | undefined, m = model): string => {
  let body = "";
  effectRoot(() => (body = render(Page, { props: { model: m, sell: settings.market.sellable, ...(masteryRank === undefined ? {} : { masteryRank }) } } as never).body))();
  return body.replace(/<!--[\s\S]*?-->/g, "");
};
/** Every Sell button drawn: what it sells, whether it's off, and its tooltip. */
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*aria-label="Sell: ([^"]+)"[^>]*>/g)].map((x) => ({ name: x[1], off: /\sdisabled(=|\s|>)/.test(x[0]), title: /title="([^"]*)"/.exec(x[0])?.[1] ?? "" }));
const WHY = "Trading Legendary arcanes needs Mastery Rank 11, and yours is 10: kept until then";

test("below Mastery Rank 11 Sell is off for every rank held of a Legendary arcane, and says why", () => {
  const all = buttons(draw(10));
  const legend = all.filter((b) => b.name === "Example Legend");
  assert.equal(legend.length, 2, "its maxed and its unranked copies");
  for (const b of legend) assert.deepEqual([b.off, b.title], [true, WHY]);
  const rare = all.filter((b) => b.name === "Example Rare");
  assert.equal(rare.length, 1);
  assert.equal(rare[0].off, false, "other arcanes trade at any rank");
  assert.match(rare[0].title, /^Sell on warframe\.market/);
});

test("the rarity is the one Arcanes goes by: under a second path, and from the market's list", () => {
  const all = buttons(draw(10));
  for (const name of ["Example Twin", "Example New"]) assert.deepEqual(all.filter((b) => b.name === name).map((b) => [b.off, b.title]), [[true, WHY]], name);
});

test("at Mastery Rank 11 and over, or with no rank read, nothing changes", () => {
  const at11 = draw(11);
  const all = buttons(at11);
  assert.ok(all.filter((b) => b.name === "Example Legend").length === 2 && all.every((b) => !b.off));
  assert.equal(draw(12), at11);
  assert.equal(draw(null), at11, "a rank not read holds nothing back");
  assert.equal(draw(undefined), at11);
});

test("the app hands Inventory the rank it hands Arcanes", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  for (const page of ["arcanes", "inventory"]) assert.match(app, new RegExp(`<Page model=\\{modelFor\\("${page}"\\)\\}[^>]* masteryRank=\\{settings\\.game\\.masteryRank\\}`), page);
});
