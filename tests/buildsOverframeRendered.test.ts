// The Builds page's "Popular on Overframe" part, rendered as the page draws it (OverframeList.svelte
// mounted on the stand-in DOM of support/dom.ts, its list read through loadOverframe from a made-up
// file): the link to the item's own page on Overframe appears only where overframeItemPage gives an
// address, replaces the search link only where it appears, and opens that address and nothing else;
// each build still opens its own page.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { linkOpener } from "../src/lib/backend";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";
import type { CatalogItem } from "../src/lib/core/types";

// The part itself is mounted through a small wrapper: a component's `svelte` import gets Svelte's
// client build (client-component-hooks.ts), which the test file's own import would not.
const LIST = new URL("../src/lib/ui/builds/OverframeList.svelte", import.meta.url).href;
const HARNESS = new URL("./overframeList.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import OverframeList from "${LIST}";
  let { item }: { item: any } = $props();
</script>
<OverframeList {item} />
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { document } = await import("./support/dom");
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { loadOverframe, resetOverframe } = await import("../src/lib/core/builds");

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const ROW = { title: "Gunslinger", author: "beta", score: 50, formas: 3, created: "2022-01-04", updated: day(30), patch: "Update 43.0", category: "warframes" };
const MESA = "/Lotus/Powersuits/Cowgirl/MesaPrime";
const VOLT = "/Lotus/Powersuits/Volt/Volt";
const EXCALIBUR = "/Lotus/Powersuits/Excalibur/Excalibur";
const RAW = {
  collected: "2026-12-01T10:27:30Z",
  builds: [
    { ...ROW, id: 1, path: "/build/1/mesa-prime/gunslinger/", item: "Mesa Prime", uniqueName: MESA, itemId: 8052 },
    // Volt: a number, but only a build with hardly any votes: nothing popular to list.
    { ...ROW, id: 2, path: "/build/2/volt/shock/", item: "Volt", uniqueName: VOLT, itemId: 17, score: 3 },
    // Excalibur: popular, but its builds carry no number.
    { ...ROW, id: 3, path: "/build/3/excalibur/slash/", item: "Excalibur", uniqueName: EXCALIBUR },
  ],
};
const item = (uniqueName: string, name: string) => ({ uniqueName, name }) as CatalogItem;

const real = { ...linkOpener };
let opened: string[];
let shown: { stop: () => void } | null;
beforeEach(() => {
  opened = [];
  linkOpener.open = async (safe: string) => void opened.push(safe);
  resetOverframe();
});
afterEach(() => {
  shown?.stop();
  shown = null;
  Object.assign(linkOpener, real);
  resetOverframe();
});

/** The part for `it`, drawn once the list has been read (`raw` null: the file is missing). */
async function draw(it: CatalogItem, raw: unknown = RAW) {
  void loadOverframe(() => Promise.resolve(raw));
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { item: it } });
  await settle();
  flush();
  shown = { stop: () => (unmount(handle), target.remove()) };
  const buttons = target.findAll((e) => e.localName === "button");
  const named = (re: RegExp) => buttons.filter((b) => re.test(b.textContent));
  return { target, named, rows: buttons.filter((b) => b.className.split(" ").includes("row")) };
}
// A link's text is followed by the hidden "Opening…" (ui/Opening.svelte).
const PAGE = /^Overframe's page for .*, with all its builds/;
const SEARCH = /^Search Overframe/;

test("the rendered part: a build and a number for the item: its page's link shows beside the build, and opens that page", async () => {
  const { named, rows } = await draw(item(MESA, "Mesa Prime"));
  assert.equal(rows.length, 1, "the build is listed");
  const page = named(PAGE);
  assert.equal(page.length, 1, "one link to the item's page");
  assert.ok(page[0].textContent.startsWith("Overframe's page for Mesa Prime, with all its builds"));
  assert.equal(named(SEARCH).length, 0, "no search link where the page is linked");
  page[0].click();
  await settle();
  assert.deepEqual(opened, ["https://overframe.gg/items/arsenal/8052/mesa-prime/"]);
  rows[0].click();
  await settle();
  assert.deepEqual(opened, ["https://overframe.gg/items/arsenal/8052/mesa-prime/", "https://overframe.gg/build/1/mesa-prime/gunslinger/"], "the build still opens its own page");
});

test("the rendered part: builds without a number for the item: they list, and no link to a page is drawn", async () => {
  const { named, rows } = await draw(item(EXCALIBUR, "Excalibur"));
  assert.equal(rows.length, 1);
  assert.equal(named(PAGE).length, 0, "no page link without a number");
  assert.equal(named(SEARCH).length, 0, "the search link belongs to the empty list only");
});

test("the rendered part: a number but nothing popular: the page's link shows, and the search link is dropped", async () => {
  const { named, rows } = await draw(item(VOLT, "Volt"));
  assert.equal(rows.length, 0);
  assert.equal(named(PAGE).length, 1);
  assert.equal(named(SEARCH).length, 0, "the search link is dropped when a page exists");
});

test("the rendered part: an item the list doesn't hold: only the search link", async () => {
  const { named, rows, target } = await draw(item("/Lotus/Powersuits/Ash/Ash", "Ash"));
  assert.equal(rows.length, 0);
  assert.equal(named(PAGE).length, 0);
  assert.equal(named(SEARCH).length, 1);
  assert.match(target.textContent, /No popular Overframe builds for this item/);
  named(SEARCH)[0].click();
  await settle();
  assert.equal(opened.length, 1);
  assert.match(opened[0], /^https:\/\/overframe\.gg\//);
});

test("the rendered part: the list missing from the install: the search link only, no page link", async () => {
  const { named } = await draw(item(MESA, "Mesa Prime"), null);
  assert.equal(named(PAGE).length, 0);
  assert.equal(named(SEARCH).length, 1);
});
