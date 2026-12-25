// Find anything (Ctrl+K) and what the player holds: every row of Inventory is found by the name it
// has there and opens Inventory at that row; Settings and Notifications are found; with no match the
// closest name is offered; and over an item's panel what is picked takes the item's place.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const LOOKUP = new URL("../src/lib/ui/Lookup.svelte", import.meta.url).href;
const HARNESS = new URL("./searchHeld.virtual.svelte", import.meta.url).href;
registerHooks(
  clientComponentHooks({
    [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import Lookup from "${LOOKUP}";
  let { model, go }: { model: any; go: (tab: string) => void } = $props();
  let open = $state(true);
</script>
<Lookup bind:open {model} {go} />
`,
  }),
);
const { document, HTMLElement } = await import("./support/dom");
// What the dialog's shade and opening motion use, which the stand-in DOM leaves out.
const data = new WeakMap<object, Record<string, string>>();
Object.defineProperty(HTMLElement.prototype, "dataset", {
  get(this: object) {
    if (!data.has(this)) data.set(this, {});
    return data.get(this);
  },
});
Object.assign(HTMLElement.prototype, { animate: () => ({ cancel() {}, currentTime: 0, onfinish: null }) });
Object.assign(document, { documentElement: new HTMLElement("html") });
Object.assign(globalThis, { HTMLMediaElement: class {} });
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { arcaneRows, inventoryRows, modRows } = await import("../src/lib/core/views");
const { spareRows } = await import("../src/lib/core/spares");
const { parseTarget } = await import("../src/lib/intent.svelte");
const { details, itemPanels } = await import("../src/lib/details.svelte");
const { closestHit, heldHits, searchOver } = await import("../src/lib/core/lookup");

const bundle = JSON.parse(read("demo/dev-bundle.json"));
// Beside the demo's: gear with no mastery, a built kitgun, a built prime part, a part the game names
// by its insides, and an imprint.
const row = (item_id: string, name: string, category: string, quantity = 1) => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null });
bundle.inventory.push(
  row("/Lotus/Types/Items/MiscItems/HeavyWeaponCatalyst", "Gravimag", "weapon", 2),
  row("/Lotus/Weapons/SolarisUnited/Secondary/LotusModularSecondary", "Lotus Modular Secondary", "weapon"),
  row("/Lotus/Types/Recipes/WarframeRecipes/RhinoPrimeSystemsComponent", "Rhino Prime Systems", "prime_part"),
  row("/Lotus/Types/Recipes/Weapons/WeaponParts/TnConcreteArchgunBarrel", "Tn Concrete Archgun Barrel", "resource"),
  row("/Lotus/Types/Items/MiscItems/UmbraForma", "Umbra Forma", "resource"),
  // A Requiem mod held only as a used-up copy, and unveiled rivens at two ranks: Mods lists neither.
  { ...row("/Lotus/Upgrades/Mods/Immortal/ImmortalWildcardMod#3", "Oull", "mod"), rank: 3, max_rank: 3 },
  { ...row("/Lotus/Upgrades/Mods/Randomized/LotusShotgunRandomModRare", "Shotgun Riven Mod", "mod"), rank: 0, max_rank: 8 },
  { ...row("/Lotus/Upgrades/Mods/Randomized/LotusShotgunRandomModRare#8", "Shotgun Riven Mod", "mod"), rank: 8, max_rank: 8 },
);
const model = buildModel(bundle);
const empty = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: {} } } as never);
const items = JSON.parse(read("demo/dev-market-items.json"));
items.push({ id: "zz1", slug: "mausolon_barrel", name: "Mausolon Barrel", tags: ["component", "blueprint"], thumb: null, gameRef: "/Lotus/Types/Recipes/Weapons/WeaponParts/TnConcreteArchgunBarrel" });
mkt.platform = "pc";

/** The matches drawn for `text`, the words under them, and where Enter (or a click on `pick`) goes. */
async function search(text: string, opts: { pick?: string; m?: object; quick?: boolean } = {}) {
  const opened: string[] = [];
  details.close();
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model: opts.m ?? model, go: (t: string) => opened.push(t) } });
  try {
    await settle();
    flush();
    const input = target.findAll((e) => e.localName === "input")[0] as Element & { value: string };
    input.value = text;
    input.dispatchEvent({ type: "input" });
    if (!opts.quick) await new Promise((r) => setTimeout(r, 400));
    if (!opts.quick) await settle();
    flush();
    const hits = target.findAll((e) => e.localName === "button" && e.classList.contains("hit"));
    const rows = hits.map((b) => b.textContent.replace(/\s+/g, " ").trim());
    const words = target.findAll((e) => e.localName === "p").map((p) => p.textContent.replace(/\s+/g, " ").trim()).join(" ");
    if (opts.pick) hits.find((b) => b.textContent.includes(opts.pick!))!.click();
    else input.dispatchEvent({ type: "keydown", key: "Enter" } as never);
    flush();
    const at = opened[0] ? parseTarget(opened[0]) : null;
    return { rows, words, opened: opened.map((o) => parseTarget(o).page), want: at?.want, spot: at?.spot, item: details.unique };
  } finally {
    unmount(handle);
    target.remove();
  }
}

test("a resource, Forma included, is found and opens Inventory at its own row", async () => {
  mkt.items = items;
  const forma = await search("forma");
  assert.match(forma.rows[0], /^Forma\b.*Resource you hold$/);
  assert.deepEqual(forma.opened, ["inventory"]);
  assert.equal(forma.want?.q, "Forma");
  assert.equal(forma.spot, "inventory-list", "at the list, scrolled to");
  const at = inventoryRows(model).find((r) => r.key === forma.want?.item);
  assert.equal(at?.name, "Forma", "its row, not Umbra Forma's");
  assert.match((await search("plastids")).rows[0], /^Plastids\b/);
});

test("every row of Inventory is found, by the name Inventory shows", async () => {
  mkt.items = items;
  const spares = new Map(spareRows(model, mkt.index).map((s) => [s.key, s]));
  const rows = inventoryRows(model).filter((r) => r.kind !== "mod" && r.kind !== "arcane");
  const kinds = new Set(rows.map((r) => r.kind));
  for (const k of ["gear", "part", "relic", "resource", "blueprint"]) assert.ok(kinds.has(k as never), `the account holds a ${k}`);
  // One of each kind line, and every one of those the search had no answer for.
  const seen = new Map<string, number>();
  let asked = 0;
  for (const r of rows) {
    const type = r.builtAs ? "built" : r.type;
    const many = r.kind === "gear" || r.kind === "part" || r.kind === "relic" ? 2 : 100;
    if ((seen.get(type) ?? 0) >= many && !["Gravimag", "Rhino Prime Systems"].includes(r.name)) continue;
    seen.set(type, (seen.get(type) ?? 0) + 1);
    asked++;
    const shown = r.builtAs ?? (spares.get(r.key)?.heldAs ? spares.get(r.key)!.name : r.name);
    const name = r.kind === "relic" ? `${shown.split(" ").slice(0, 2).join(" ")} Relic` : shown;
    const { rows: found } = await search(name);
    assert.ok(found.some((f) => f.startsWith(name)), `${name} (${r.type}) is found: ${found.join(" / ")}`);
  }
  assert.ok(asked > 30, `${asked} asked`);
});

test("every mod and arcane held is found by the name Inventory shows, on a page that lists it", () => {
  const rows = inventoryRows(model).filter((r) => r.kind === "mod" || r.kind === "arcane");
  const hits = heldHits(model, spareRows(model, mkt.index), new Set(), new Set()).filter((h) => /^(mods|arcanes|inventory)\|/.test(h.key));
  const on = { mods: new Set(modRows(model).map((r) => r.name)), arcanes: new Set(arcaneRows(model).map((r) => r.name)), inventory: new Set(rows.map((r) => r.name)) };
  for (const r of rows) {
    const mine = hits.filter((h) => h.name === r.name);
    assert.equal(mine.length, 1, `${r.name}: one match`);
    const [h] = mine;
    assert.equal(h.want.q, r.name);
    assert.ok(on[h.tab].has(r.name), `${r.name}: ${h.tab} lists it`);
    if (h.want.item) assert.equal(h.want.item, r.key, `${r.name}: its own row`);
  }
  assert.deepEqual(hits.filter((h) => h.tab === "inventory").map((h) => h.name).sort(), ["Melee Riven Mod (Veiled)", "Oull", "Rifle Riven Mod (Veiled)", "Shotgun Riven Mod"]);
});

test("a riven and a used-up Requiem mod open Inventory, where they are listed", async () => {
  mkt.items = items;
  const key = (name: string) => inventoryRows(model).find((r) => r.name === name)!.key;
  for (const [text, name] of [["rifle riven", "Rifle Riven Mod (Veiled)"], ["rifle riven mod (veiled)", "Rifle Riven Mod (Veiled)"], ["oull", "Oull"]]) {
    const hit = await search(text);
    assert.ok(hit.rows[0].startsWith(name), `${text}: ${hit.rows.join(" / ")}`);
    assert.deepEqual([hit.opened, hit.want, hit.spot], [["inventory"], { q: name, item: key(name) }, "inventory-list"]);
  }
  // Held at two ranks: one match, and Inventory shows both.
  const both = await search("shotgun riven mod");
  assert.equal(both.rows.filter((r) => r.startsWith("Shotgun Riven Mod")).length, 1);
  assert.deepEqual([both.opened, both.want], [["inventory"], { q: "Shotgun Riven Mod" }]);
});

test("what the game names by its insides goes by the market's name, as on Inventory; built gear by its family", async () => {
  mkt.items = items;
  assert.match((await search("mausolon barrel")).rows[0], /^Mausolon Barrel\b.*you hold$/);
  assert.match((await search("kitgun")).rows[0], /^Kitgun.*Built gear you hold$/);
  assert.match((await search("rhino prime systems", { pick: "Built part you hold" })).want!.item, /^part:/);
  assert.match((await search("gravimag")).rows[0], /^Gravimag\b.*you hold$/);
});

test("gear, prime parts, relics and mods open what they opened before, once each", async () => {
  mkt.items = items;
  const rhino = await search("rhino prime");
  assert.match(rhino.rows[0], /^Rhino Prime Warframe$/);
  assert.ok(rhino.item, "its details");
  const relic = await search("axi a7 relic");
  assert.equal(relic.rows.filter((r) => r.startsWith("Axi A7")).length, 1, "one entry, not one for each refinement");
  assert.deepEqual([relic.opened, relic.want], [["relics"], { q: "Axi A7" }]);
  const mod = await search("amalgam serration");
  assert.equal(mod.rows.length, 1);
  assert.deepEqual(mod.opened, ["mods"]);
});

test("Settings and Notifications are found beside the pages, and open", async () => {
  mkt.items = items;
  const settings = await search("settings");
  assert.match(settings.rows[0], /^Settings\b.*Panel$/);
  assert.deepEqual(settings.opened, ["settings"]);
  assert.deepEqual((await search("notifications")).opened, ["notifications"]);
});

test("with no match the closest name is offered, and what the search covers is said", async () => {
  mkt.items = items;
  const rihno = await search("rihno");
  assert.match(rihno.rows[0], /^Rhino\b/);
  assert.equal(rihno.rows.length, 1);
  assert.match(rihno.words, /Nothing by that name\. The closest is:/);
  assert.match(rihno.words, /Search covers gear, prime parts, everything on your Inventory page, what warframe\.market trades and MyOrbiter's pages\./);
  assert.ok(rihno.item, "Enter opens it");
  assert.match((await search("setings")).rows[0], /^Settings\b/);
  const none = await search("zzqqxxvv");
  assert.deepEqual([none.rows, none.opened], [[], []]);
  assert.match(none.words, /Nothing by that name, or close to it\. Search covers /);
});

test("the closest name is a guess: Enter doesn't open it before it is shown", async () => {
  mkt.items = items;
  assert.equal((await search("rihno", { quick: true })).item, null);
  assert.ok((await search("rhino", { quick: true })).item, "a true match it does");
});

test("what the search covers is said as it is: no inventory read, no market list", async () => {
  mkt.items = [];
  const { words } = await search("zzqqxxvv", { m: empty });
  assert.match(words, /Search covers gear, prime parts and MyOrbiter's pages\. Your inventory hasn't been read yet, so what you hold isn't in it\. warframe\.market's item list hasn't loaded yet/);
  mkt.items = items;
});

const names = (...n: string[]) => n.map((name) => ({ name }));
const near = (text: string, ...n: string[]) => closestHit(names(...n), text)?.name ?? null;

test("the closest name: swapped, missing, extra and wrong letters, words in another order or run together", () => {
  const all = ["Rhino Prime Blueprint", "Rhino Prime", "Rhino", "Nano Spores", "Serration", "Amalgam Serration", "Forma", "Ash"];
  assert.equal(near("rihno", ...all), "Rhino");
  assert.equal(near("rihno prime", ...all), "Rhino Prime");
  assert.equal(near("prime rhino", ...all), "Rhino Prime");
  assert.equal(near("serraton", ...all), "Serration");
  assert.equal(near("nanospores", ...all), "Nano Spores");
  assert.equal(near("formma", ...all), "Forma");
  assert.equal(near("serar", ...all), "Serration", "a word not typed to its end");
});

test("the closest name: a first word too far off still leaves the whole, spaces left out", () => {
  assert.equal(near("na nospores", "Rhino", "Nano Spores"), "Nano Spores");
});

test("the closest name: many mistyped words take no longer than a few", () => {
  const many = Array.from({ length: 9000 }, (_, i) => ({ name: `${["Rhino", "Nikana", "Gauss", "Serration"][i % 4]} Prime Part${i % 700} Blueprint` }));
  const took = (text: string) => Math.min(...[0, 1, 2].map(() => {
    const t = performance.now();
    closestHit(many, text);
    return performance.now() - t;
  }));
  // Against a search of one word, so a busy computer slows both alike.
  const one = took("zzqqxxvv");
  for (const [what, text] of [["unlike any name", Array.from({ length: 100 }, (_, i) => `zzqq${i}xxvv`).join(" ")], ["like common words", "nikna prmie prat blueprnit seration gaus"]]) {
    const all = took(text);
    assert.ok(all < one * 15 + 15, `words ${what}: ${all.toFixed(1)} ms, one word ${one.toFixed(1)} ms`);
  }
});

test("the closest name: nothing far off, and nothing for a couple of letters", () => {
  assert.equal(near("orokin reactor", "Orokin Cell", "Rhino Prime", "Receiver"), null);
  assert.equal(near("zz", "Ash", "Zaw"), null);
  assert.equal(near("  ", "Ash"), null);
});

// ------------------------------------------------------------------ over an open item

test("Ctrl+K opens over an item's panel alone, never over a form or another panel", () => {
  const modal = (item: boolean, field = false) => ({ hasAttribute: (a: string) => item && a === "data-item", querySelector: (q: string) => (field && /\binput\b.*\btextarea\b.*\bselect\b/.test(q) ? {} : null) }) as never;
  assert.equal(searchOver([modal(true)]), true);
  assert.equal(searchOver([modal(true), modal(false)]), false, "the sell form over an item");
  assert.equal(searchOver([modal(false)]), false);
  assert.equal(searchOver([modal(true, true)]), false, "a riven's auction form, open in its panel");
  const app = read("src/App.svelte");
  assert.match(app, /if \(modals\.length && !\(ctrl && e\.key\.toLowerCase\(\) === "k" && searchOver\(modals\)\)\) return;/);
  // The two panels about one item are marked, and nothing with a field to fill in is.
  const sheets = ["src/lib/ItemDetails.svelte", "src/lib/ui/Browse.svelte", "src/lib/SettingsSheet.svelte", "src/lib/NoticesSheet.svelte", "src/lib/TennoscopeSheet.svelte"];
  assert.deepEqual(sheets.map((f) => /<Sheet item /.test(read(f))), [true, true, false, false, false]);
  assert.doesNotMatch(read("src/lib/ItemDetails.svelte"), /<(input|textarea|select)\b/);
  // Every list with a panel of its own: only a riven's can hold a field (its auction's form), so
  // search opens over all the others.
  const fields = new Set<string>();
  const FIELD = /<(input|textarea|select)\b/;
  const markup = (src: string) => src.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, "");
  const drawn = (file: string, body: string, seen: Set<string>) => {
    if (FIELD.test(body)) fields.add(file);
    const src = read(file);
    for (const [, name] of body.matchAll(/<([A-Z]\w+)/g)) {
      const from = new RegExp(`import (?:${name}\\b|\\w+, \\{[^}]*\\b${name}\\b)[^;]*? from "(\\.[^"]+\\.svelte)"`).exec(src)?.[1];
      if (!from) continue;
      const at = new URL(from, `file:///${file}`).pathname.slice(1);
      if (seen.has(at)) continue;
      seen.add(at);
      drawn(at, markup(read(at)), seen);
    }
    // Its own snippets too: {@render rivenCard(r)}.
    for (const [, name] of body.matchAll(/\{@render (\w+)\(/g)) {
      const own = `${file}#${name}`;
      const inner = new RegExp(`\\{#snippet ${name}\\([^]*?\\n?\\{/snippet\\}`).exec(src)?.[0];
      if (!inner || seen.has(own)) continue;
      seen.add(own);
      drawn(file, inner, seen);
    }
  };
  const tabs = readdirSync(new URL("../src/lib/tabs/", import.meta.url)).filter((f) => f.endsWith(".svelte"));
  let panels = 0;
  for (const f of tabs) {
    const src = read(`src/lib/tabs/${f}`);
    for (const [, use] of src.matchAll(/<Browse \{filters\}([^]*?)\/?>\n/g)) {
      const name = /\bdetail=\{(\w+)\}/.exec(use)?.[1] ?? (/\{detail\}/.test(use) ? "detail" : null);
      if (!name) continue;
      panels++;
      const body = new RegExp(`\\{#snippet ${name}\\([^]*?\\n?\\{/snippet\\}`).exec(src)?.[0];
      assert.ok(body, `${f}'s ${name}`);
      drawn(`src/lib/tabs/${f}`, body, new Set());
    }
  }
  assert.ok(panels >= 9, `${panels} panels read`);
  assert.deepEqual([...fields], ["src/lib/tabs/Rivens.svelte"]);
});

test("what is picked over an item's panel closes it, and gear takes its place", async () => {
  mkt.items = items;
  let closed = 0;
  const done = itemPanels.add(() => closed++);
  try {
    assert.ok((await search("rhino prime")).item, "the new item is open");
    assert.equal(closed, 1);
    await search("forma");
    assert.equal(closed, 2, "a page too: it would open under the panel");
  } finally {
    done();
  }
  await search("forma");
  assert.equal(closed, 2, "a closed panel is asked nothing");
});

test("Inventory shows the one row asked for while the box holds its name", () => {
  const page = read("src/lib/tabs/Inventory.svelte");
  // A page's own target: what it was asked for reaches it as it was, whatever is in the name.
  assert.deepEqual(parseTarget(`inventory?${new URLSearchParams({ q: "A & B #1?", item: "resource:A & B #1?:" })}#inventory-list`), { page: "inventory", want: { q: "A & B #1?", item: "resource:A & B #1?:" }, spot: "inventory-list" });
  assert.match(page, /takeIntent\("inventory"\)/);
  assert.match(page, /<div id="inventory-list"><Browse /);
  assert.match(page, /if \(exact && query !== exact\.q\) exact = null;/, "typed over, and typed again: a plain search");
  assert.match(page, /only \? r\.key === only : matches\(q,/);
});

test("a page still loading is waited for before its spot is given up on", () => {
  const app = read("src/App.svelte");
  assert.match(app, /document\.querySelector\("\.pane\.shown \.lazyload"\) \? \+\+waits < 375 : \+\+tries < 30/);
  // Left by the sidebar, or by a link to a page without a spot: the look ends, so a spot of the
  // same name on the next page isn't lit.
  assert.match(app, /const asked = \+\+spotAsk;\s*if \(!card\) return;/);
  assert.match(app, /const at = settings\.tab;/);
  assert.match(app, /if \(asked !== spotAsk \|\| settings\.tab !== at\) return;/);
});
