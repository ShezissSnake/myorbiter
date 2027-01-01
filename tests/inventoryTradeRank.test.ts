// Inventory by what the player's Mastery Rank can trade yet (rivens from 8, Legendary arcanes from 11):
// Sell off for veiled rivens, the spare figures without what can't be traded, and a greyed Listed
// button that still says what is up. The pages are drawn as the app draws them (rendered on the
// server), on a made-up collection and made-up listings; nothing reaches the network.
import { effectRoot } from "./support/runes";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { compile } from "svelte/compiler";
import { componentHooks } from "./support/component-hooks";
import { buildModel } from "../src/lib/core/model";
import type { MarketItem, MyOrder } from "../src/lib/core/market";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

registerHooks(componentHooks);
// Arcanes opened on All arcanes, or on Sell or dissolve, which on the page takes a click. Its copies bars are left blank: their
// motion asks for the page's own context, which a page drawn on the server alone doesn't have.
registerHooks({
  load(url, context, next) {
    if (url.endsWith("/ui/Segments.svelte")) return { format: "module", source: compile("<i></i>", { generate: "server" }).js.code, shortCircuit: true };
    const view = /\/Arcanes\.svelte\?(all|spares)$/.exec(url)?.[1];
    if (!view) return next(url, context);
    const file = fileURLToPath(url);
    const first = '"all">("unfinished")';
    const source = readFileSync(file, "utf8");
    assert.ok(source.includes(first), "Arcanes still opens on Still collecting");
    return { format: "module", source: compile(source.replace(first, `"all">("${view}")`), { generate: "server", filename: file }).js.code, shortCircuit: true };
  },
});
globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;

const inv = (item_id: string, name: string, quantity: number, rank: number | null, category = "arcane"): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank, max_rank: category === "arcane" ? 5 : null,
});
const arcane = (uniqueName: string, name: string, rarity: string) => ({ uniqueName, name, category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity });
const RIVEN = "/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod";
const legend = [inv("/A/Legend#5", "Example Legend", 3, 5), inv("/A/Legend", "Example Legend", 4, null)];
const rare = inv("/A/Rare#5", "Example Rare", 3, 5);
const rivens = inv(RIVEN, "Rifle Riven Mod", 2, null, "mod");
/** Something mastered, held no more: a read with no mastery in it is a partial one (core/listGuard.ts, inventoryTrust). */
const mastered: InventoryRow = { ...inv("/W/Mastered", "Example Mastered", 0, null, "weapon"), mastered: true };
/** A whole read of the game, a minute old unless `ago` (seconds) says older. */
const modelOf = (inventory: InventoryRow[], ago = 60) =>
  buildModel({
    observed_at: Date.now() / 1000 - ago,
    catalog: [arcane("/A/Legend", "Example Legend", "Legendary"), arcane("/A/Rare", "Example Rare", "Rare"), { uniqueName: "/M/Unsold", name: "Example Unsold", category: "Mods", maxRank: 5, tradable: true }, { uniqueName: "/W/Mastered", name: "Example Mastered", category: "Primary", masterable: true }],
    inventory: [...inventory, mastered],
    relics: [],
    prices: {
      prices: { "Example Legend": 8, "Example Rare": 5, "Example Unsold": 30, "Rifle Riven Mod (Veiled)": 20 },
      max_rank_prices: { "Example Legend": 160, "Example Rare": 90 },
      trade_rate: { "Example Legend": [5, 5, ""], "Example Rare": [5, 5, ""], "Rifle Riven Mod (Veiled)": [5, 0, ""] },
    },
  } as unknown as Bundle);
const model = modelOf([...legend, rare, rivens]);

const { render } = await import("svelte/server");
const { defaultAdvice, loadSettings } = await import("../src/lib/backend");
const { mkt } = await import("../src/lib/marketStore.svelte");
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null };
const settings = await loadSettings();
// The player is on PC: only there does a saved Mastery Rank turn a Sell button off.
mkt.rules = settings.market;
const sell = { ...settings.market.sellable, veiledRivens: true };
const draw = async (page: string, props: Record<string, unknown>, how = ""): Promise<string> => {
  const { default: Page } = (await import(new URL(`../src/lib/tabs/${page}.svelte${how}`, import.meta.url).href)) as { default: never };
  let body = "";
  effectRoot(() => (body = render(Page, { props } as never).body))();
  return body.replace(/<!--[\s\S]*?-->/g, "");
};
const inventory = (masteryRank: number | null, m = model) => draw("Inventory", { model: m, sell, masteryRank });
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "";
/** Every Sell or Listed button for `name`: whether it's off, and its tooltip. */
const buttons = (html: string, name: string) =>
  [...html.matchAll(/<button[^>]*aria-label="([^"]+)"[^>]*>/g)].filter((x) => /^(Sell|Listed)\b/.test(x[1]) && x[1].endsWith(`: ${name}`)).map((x) => ({ off: /\sdisabled(=|\s|>)/.test(x[0]), title: attr(x[0], "title") }));
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
/** The page above its list, as words: each figure stands before its label. */
const top = (html: string) => words(html.slice(0, html.indexOf('id="inventory-list"')));

const RIVEN_WHY = "Trading rivens needs Mastery Rank 8, and yours is 7: kept until then";
const LEGEND_WHY = "Trading Legendary arcanes needs Mastery Rank 11, and yours is 10: kept until then";
const VEILED = "Rifle Riven Mod (Veiled)";

test("below Mastery Rank 8 Sell is off for a veiled riven, and says why; from 8, or with no rank read, it's on", async () => {
  assert.deepEqual(buttons(await inventory(7), VEILED), [{ off: true, title: RIVEN_WHY }]);
  for (const mr of [8, 30, null]) {
    const [b, ...more] = buttons(await inventory(mr), VEILED);
    assert.equal(more.length, 0);
    assert.equal(b.off, false, `at ${mr}`);
    assert.match(b.title, /^Sell on warframe\.market: 2 /);
  }
});

test("Spare value, Spare copies and Sell daily leave out what the rank can't trade yet, and the page says so", async () => {
  // What is left comes to what the same collection does without the held items.
  const figures = (html: string) => ["Spare value", "Spare copies", "Sell daily"].map((label) => new RegExp(`([\\d,]+) ${label}`).exec(top(html))?.[1]);
  const rareOnly = await inventory(7, modelOf([rare]));
  const at7 = await inventory(7);
  assert.deepEqual(figures(at7), figures(rareOnly));
  assert.deepEqual(figures(at7), ["180", "2", "1"], "two Example Rare at 90p");
  assert.match(top(at7), /Of 1 items, beyond what you keep · 8 more kept until your Mastery Rank can trade them/);
  assert.match(at7, /<div class="note[^"]* keep[^"]*"><span[^>]*>Of 1 items/, "said with details off too");
  // From 8 the two rivens count, from 11 everything does, and nothing more is said.
  const at8 = await inventory(8);
  assert.deepEqual(figures(at8), ["220", "4", "2"]);
  assert.match(top(at8), /· 6 more kept until/);
  const at11 = await inventory(11);
  assert.equal(figures(at11)[1], "10");
  assert.doesNotMatch(at11, /until your Mastery Rank|Not counted/);
  assert.equal(await inventory(null), at11, "no rank read holds nothing back");
});

test("a held row says why its spares aren't counted, and nothing says they are", async () => {
  const at7 = await inventory(7);
  assert.match(at7, /Not counted in Spare value yet: trading rivens needs Mastery Rank 8, and yours is 7/);
  assert.match(at7, /Not counted in Spare value yet: trading Legendary arcanes needs Mastery Rank 11, and yours is 7/);
  assert.doesNotMatch(at7, /of a maxed one \(160p\) in Spare value/, "not said of the unranked ones held");
  assert.match(await inventory(11), /count as 1\/21 of a maxed one \(160p\) in Spare value/, "said once they count");
  // With nothing else spare, the showcase doesn't say nothing is.
  const only = await inventory(7, modelOf([rivens]));
  assert.match(only, /No spares to trade yet: your dearest/);
  assert.doesNotMatch(only, /Nothing spare: your dearest/);
});

test("the showcase says no spares can be traded yet only when none can", async () => {
  const caption = async (masteryRank: number, ...held: InventoryRow[]) => /([\w ]+): your dearest/.exec(words(await inventory(masteryRank, modelOf(held))))?.[1].trim();
  // A mod with a price and no recorded sales: 4 to trade now, and nothing in Spare value.
  const unsold = inv("/M/Unsold", "Example Unsold", 6, 0, "mod");
  assert.match(await caption(7, rivens, unsold) ?? "", /Nothing in Spare value$/);
  assert.match(await caption(30, unsold) ?? "", /Nothing in Spare value$/, "nor that nothing is spare");
  assert.match(await caption(7, rivens) ?? "", /No spares to trade yet$/);
  assert.match(await caption(30, inv("/M/Unsold", "Example Unsold", 1, 0, "mod")) ?? "", /Nothing spare$/);
});

test("a held veiled riven's tooltip doesn't say it counts as spare and that it isn't counted", async () => {
  const said = async (masteryRank: number) => [...new Set([...(await inventory(masteryRank, modelOf([rivens]))).matchAll(/title="([^"]*(?:Not counted in Spare value|all count as spare)[^"]*)"/g)].map((x) => x[1]))];
  assert.deepEqual(await said(7), ["Not counted in Spare value yet: trading rivens needs Mastery Rank 8, and yours is 7"]);
  assert.doesNotMatch(await inventory(7, modelOf([rivens])), /all count as spare/, "nor anywhere else on the page");
  assert.deepEqual(await said(8), ["Veiled rivens all count as spare: unveil any you'd rather roll yourself first"], "said once they can be traded");
});

test("a greyed Listed button gives the listing's quantity and price, then the reason, on Inventory and Arcanes", async () => {
  const item = { id: "legend", slug: "example_legend", name: "Example Legend", gameRef: "/A/Legend", maxRank: 5, tags: ["arcane_enhancement", "legendary"], subtypes: null, thumb: null } as unknown as MarketItem;
  const order = (visible: boolean): MyOrder => ({ id: "o", itemId: "legend", type: "sell", platinum: 150, quantity: 2, rank: 5, subtype: null, visible, updatedAt: null });
  const pages = {
    Inventory: (masteryRank: number) => inventory(masteryRank),
    Arcanes: (masteryRank: number) => draw("Arcanes", { model, masteryRank, advice: defaultAdvice() }, "?all"),
  };
  mkt.items = [item];
  try {
    for (const [page, at] of Object.entries(pages)) {
      mkt.orders = [order(true)];
      const listed = buttons(await at(10), "Example Legend").filter((b) => b.title.startsWith("Listed"));
      assert.deepEqual(listed, [{ off: true, title: `Listed: 2 at 150p. ${LEGEND_WHY}` }], page);
      mkt.orders = [order(false)];
      assert.ok(buttons(await at(10), "Example Legend").some((b) => b.title === `Listed: 2 at 150p, hidden from buyers. ${LEGEND_WHY}`), page);
      assert.ok(buttons(await at(11), "Example Legend").some((b) => !b.off && b.title.startsWith("Listed: 2 at 150p, hidden from buyers. Click to add more or change the price.")), page);
    }
  } finally {
    mkt.items = [];
    mkt.orders = [];
  }
});

test("a Mastery Rank read long ago turns no Sell button off: with a read 60 days old, Sell stays on, on Inventory and Arcanes", async () => {
  const old = modelOf([...legend, rare, rivens], 60 * 86_400);
  const sellOn = (html: string, name: string) => buttons(html, name).map((b) => [b.off, /^Sell\b/.test(b.title)]);
  assert.deepEqual(sellOn(await inventory(7, old), VEILED), [[false, true]]);
  const arcanes = (m: typeof model) => draw("Arcanes", { model: m, masteryRank: 10, advice: defaultAdvice() }, "?all");
  const onArcanes = buttons(await arcanes(old), "Example Legend");
  assert.ok(onArcanes.length > 0, "Arcanes offers Sell for the Legendary arcane");
  assert.deepEqual(onArcanes.filter((b) => b.off), []);
  assert.ok((await inventory(7, old)).includes("Not counted in Spare value yet: trading rivens needs Mastery Rank 8, and yours is 7"), "the figures still go by the saved rank");
  // The same collection read a minute ago: the rank came with it, and Sell is off.
  assert.ok(buttons(await arcanes(model), "Example Legend").every((b) => b.off && b.title.endsWith(LEGEND_WHY)));
  // On a console no rank is used.
  mkt.rules = { ...settings.market, platform: "xbox" };
  try {
    assert.deepEqual(sellOn(await inventory(7), VEILED), [[false, true]]);
    assert.deepEqual(buttons(await arcanes(model), "Example Legend").filter((b) => b.off), []);
  } finally {
    mkt.rules = settings.market;
  }
});

test("Sell or dissolve on Arcanes: a rank read long ago marks the arcane Keep, and Sell is there all the same; one read a minute ago leaves it out", async () => {
  const spares = (m: typeof model, masteryRank: number) => draw("Arcanes", { model: m, masteryRank, advice: defaultAdvice() }, "?spares");
  const old = modelOf([...legend, rare, rivens], 60 * 86_400);
  const then = await spares(old, 10);
  assert.ok(then.includes(LEGEND_WHY), "still marked Keep, with why");
  assert.deepEqual(buttons(then, "Example Legend").map((b) => b.off), [false]);
  assert.deepEqual(buttons(await spares(model, 10), "Example Legend"), []);
  assert.deepEqual(buttons(await spares(model, 11), "Example Legend").map((b) => b.off), [false]);
});

test("a page goes by its own read, not the one the store took before it, and by its age now", () => {
  const old = modelOf([rivens], 60 * 86_400);
  const before = mkt.model;
  try {
    // The app hands the store a new read just after the pages have drawn it.
    mkt.model = old;
    assert.deepEqual(mkt.handRank(model, 7), { sure: 7, unsure: null });
    mkt.model = model;
    assert.deepEqual(mkt.handRank(old, 7), { sure: null, unsure: 7 });
    // The same read four hours on, with nothing read since: the pages ask again each minute.
    assert.deepEqual(mkt.handRank(model, 7, Date.now() + 4 * 3_600_000), { sure: null, unsure: 7 });
  } finally {
    mkt.model = before;
  }
  for (const [page, id] of [["Arcanes", "arcanes"], ["Inventory", "inventory"], ["Rivens", "rivens"]]) {
    const text = readFileSync(new URL(`../src/lib/tabs/${page}.svelte`, import.meta.url), "utf8");
    assert.ok(text.includes(`whileShownEvery("${id}", 60_000, () => (rankAt = Date.now()), () => rankAt)`), `${page} has the clock`);
    assert.match(text, /mkt\.handRank\(model, [\w.]+, rankAt\)/, page);
  }
});
