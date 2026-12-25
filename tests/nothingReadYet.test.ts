// Before an inventory is read, nothing on Home's Worth doing today, Inventory or Prime parts is said
// as known: no Circuit pick or deal is marked "not mastered", and no figure counts 0 of what was never
// read. An inventory that was read and holds nothing keeps its marks and its zeros. The pages are
// drawn as the app draws them (rendered on the server), on a made-up collection.
import { effectRoot } from "./support/runes";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { compile } from "svelte/compiler";
import { componentHooks } from "./support/component-hooks";
import { buildModel } from "../src/lib/core/model";
import { today } from "../src/lib/core/today";
import { circuitNews } from "../src/lib/core/worldOnce";
import type { Bundle, InventoryRow, Live } from "../src/lib/core/types";

registerHooks(componentHooks);
// Home with Worth doing today opened (Everything), which on the page takes a click.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith("/Home.svelte?everything")) return next(url, context);
    const file = fileURLToPath(url);
    const folded = "let openToday = $state(false);";
    const source = readFileSync(file, "utf8");
    assert.ok(source.includes(folded), "Home still starts with the card folded");
    return { format: "module", source: compile(source.replace(folded, "let openToday = $state(true);"), { generate: "server", filename: file }).js.code, shortCircuit: true };
  },
});

const NOW = Date.now();
const LATER = new Date(NOW + 2 * 86_400_000).toISOString();
const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const gear = (uniqueName: string, name: string, category: string) => ({ uniqueName, name, category, masterable: true, components: [{ uniqueName: `${uniqueName}Blueprint`, name: "Blueprint", itemCount: 1 }] });
const catalog = [gear("/W/Mag", "Mag", "Warframes"), gear("/W/Volt", "Volt", "Warframes"), gear("/P/Braton", "Braton", "Primary"), gear("/P/Paris", "Paris", "Primary")];
/** `inventory` null: never read. */
const modelOf = (inventory: InventoryRow[] | null, foundry: Record<string, number> | null = null) =>
  buildModel({ observed_at: inventory ? NOW / 1000 - 60 : null, inventory: inventory ?? [], catalog, relics: [], prices: { prices: { "Example Mod": 20 }, max_rank_prices: {} } } as unknown as Bundle, undefined, foundry);
const live = {
  fissures: [], resurgence: [], resurgenceExpiry: null,
  duviriCycle: { expiry: LATER, state: "joy", choices: [{ category: "normal", choices: ["Mag", "Volt"] }, { category: "hard", choices: ["Braton", "Paris"] }] },
  darvo: { item: "Paris", uniqueName: "/Lotus/StoreItems/P/Paris", originalPrice: 200, salePrice: 100, discount: 50, total: 100, sold: 10, expiry: LATER },
} as unknown as Live;

const { render } = await import("svelte/server");
const { defaultAdvice, loadSettings } = await import("../src/lib/backend");
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null };
const settings = await loadSettings();
const draw = async (page: string, props: Record<string, unknown>): Promise<string> => {
  const { default: Page } = (await import(new URL(`../src/lib/tabs/${page}`, import.meta.url).href)) as { default: never };
  let body = "";
  // A page's search box follows in an effect (typed.svelte.ts), which needs an owner to be made.
  effectRoot(() => (body = render(Page, { props } as never).body))();
  return body.replace(/<!--[\s\S]*?-->/g, "");
};
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- what is worked out

test("nothing read: no Circuit pick is marked, and none is said to be not mastered or without a weapon", () => {
  const c = today(modelOf(null), live, NOW).circuit!;
  assert.deepEqual(c.frames.map((f) => [f.name, f.wanted, f.note]), [["Mag", false, "not known yet"], ["Volt", false, "not known yet"]]);
  assert.deepEqual(c.incarnons.map((f) => [f.name, f.wanted, f.note]), [["Braton", false, "not known yet"], ["Paris", false, "not known yet"]]);
  // The notice goes by the same marks: none is told, nor counted as told.
  assert.deepEqual(circuitNews(c, []), { frames: [], incarnons: [], keys: [] });
});

test("nothing read, but the Foundry was: what builds there is said, and still nothing is marked", () => {
  const c = today(modelOf(null, { "/W/MagBlueprint": 1, "/P/BratonBlueprint": 1 }), live, NOW).circuit!;
  assert.deepEqual(c.frames.map((f) => [f.wanted, f.note]), [[false, "in your Foundry"], [false, "not known yet"]]);
  assert.deepEqual(c.incarnons.map((f) => [f.wanted, f.note]), [[false, "the weapon is in your Foundry"], [false, "not known yet"]]);
});

test("nothing read: Darvo's deal isn't marked, and says whether it's mastered isn't known", () => {
  const d = today(modelOf(null), live, NOW).darvo!;
  assert.deepEqual([d.wanted, d.note], [false, "whether you've mastered it isn't known yet"]);
});

test("an inventory read, even an empty one, marks as before", () => {
  const t = today(modelOf([]), live, NOW);
  assert.deepEqual(t.circuit!.frames.map((f) => [f.wanted, f.note]), [[true, "not mastered"], [true, "not mastered"]]);
  assert.deepEqual(t.circuit!.incarnons.map((f) => [f.wanted, f.note]), [[false, "no weapon for it"], [false, "no weapon for it"]]);
  assert.deepEqual([t.darvo!.wanted, t.darvo!.note], [true, "not mastered"]);
});

// ---------------------------------------------------------------- Home, Worth doing today

const UNKNOWN = /What you've mastered and which weapons you have aren't known yet/;
const LEGEND = /a weapon you have, with no adapter yet/;
async function card(model: unknown, opts: { open?: boolean; console?: boolean } = {}): Promise<string> {
  const html = await draw(opts.open ? "Home.svelte?everything" : "Home.svelte", { model, live, mission: null, settings, go: () => {}, shortListings: [], console: opts.console ?? false });
  const at = html.indexOf('data-card="today"');
  assert.ok(at > 0, "the card is drawn");
  return html.slice(at, html.indexOf("</section>", at));
}

test("Home, folded: the Circuit's line says when the picks change, and nothing of what's mastered", async () => {
  for (const model of [modelOf(null), modelOf([])]) {
    const html = await card(model);
    const head = html.slice(html.indexOf("Duviri Circuit"), html.indexOf('class="chips'));
    assert.match(words(head), /new picks in/);
    assert.doesNotMatch(words(head), /not mastered/);
    assert.doesNotMatch(words(html), LEGEND);
    assert.doesNotMatch(words(html), /Steel Path: Incarnon/, "a heading with its picks folded away");
  }
});

test("Home, open, with an inventory read: the legends and the marks", async () => {
  const html = await card(modelOf([inv("/P/Braton", "Braton", "weapon", 1)]), { open: true });
  assert.match(words(html), /Duviri Circuit not mastered · ?new picks in/);
  assert.match(words(html), LEGEND);
  assert.equal(html.match(/title="Not mastered: worth taking"/g)?.length, 2);
  assert.doesNotMatch(words(html), UNKNOWN);
});

test("Home, open, with nothing read: no mark, no legend, and why", async () => {
  const html = await card(modelOf(null), { open: true });
  assert.doesNotMatch(html, /worth taking/i);
  assert.doesNotMatch(html, /class="[^"]*\bwant\b/);
  assert.doesNotMatch(words(html), /not mastered/);
  assert.doesNotMatch(words(html), LEGEND);
  assert.match(words(html), UNKNOWN);
  assert.match(words(html), /Mag .*Volt .*Steel Path: Incarnon .*Braton .*Paris/, "the picks themselves are listed");
  assert.match(words(html), /Paris for 100p .*whether you've mastered it isn't known yet/);
  // On a console nothing is measured against a collection, so nothing is said of one.
  assert.doesNotMatch(words(await card(modelOf(null), { open: true, console: true })), /known yet/);
});

// ---------------------------------------------------------------- the figures

/** A page's figures: the label, what is struck large, and the note under it. */
function figures(html: string): Record<string, { value: string; note: string }> {
  const out: Record<string, { value: string; note: string }> = {};
  for (const m of html.matchAll(/<div class="v mark[^>]*>([\s\S]*?)<\/div>\s*<div class="register l[^>]*>([\s\S]*?)<\/div>\s*(?:<div class="note[^>]*>([\s\S]*?)<\/div>)?/g)) out[words(m[2])] = { value: words(m[1]), note: words(m[3] ?? "") };
  return out;
}
const pages: [string, Record<string, unknown>, string[]][] = [
  ["Inventory.svelte", { sell: settings.market.sellable }, ["Spare value", "Spare copies", "Sell daily", "Quick-sale value", "Market value"]],
  ["Parts.svelte", { sell: settings.market.sellable, advice: defaultAdvice() }, ["Worth selling", "Spares for ducats", "Ducats held"]],
];

test("Inventory and Prime parts: a dash for every figure before a read, never 0", async () => {
  for (const [page, props, labels] of pages) {
    const f = figures(await draw(page, { ...props, model: modelOf(null) }));
    assert.deepEqual(Object.keys(f), labels, page);
    for (const l of labels) {
      assert.equal(f[l].value, "–", `${page}, ${l}`);
      assert.doesNotMatch(f[l].note, /\b0\b/, `${page}, ${l}: its note counts nothing either`);
    }
  }
});

test("Inventory and Prime parts: a read that holds nothing is a real 0", async () => {
  for (const [page, props, labels] of pages) {
    const f = figures(await draw(page, { ...props, model: modelOf([]) }));
    assert.deepEqual(labels.map((l) => f[l].value), labels.map(() => "0"), page);
  }
  const held = figures(await draw("Parts.svelte", { ...pages[1][1], model: modelOf([inv("/Lotus/Types/Items/MiscItems/PrimeBucks", "Orokin Ducats", "resource", 320)]) }));
  assert.equal(held["Ducats held"].value, "320");
});
