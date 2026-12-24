// Find anything (Ctrl+K) drawn as the app draws it (Lookup.svelte mounted on the stand-in DOM):
// a page is offered by its name or its line, after every item whose name matches, and opens.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const LOOKUP = new URL("../src/lib/ui/Lookup.svelte", import.meta.url).href;
const HARNESS = new URL("./lookup.virtual.svelte", import.meta.url).href;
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

const model = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: {} } } as never);
const trades = (...names: string[]) => names.map((name) => ({ id: name, slug: name.toLowerCase().replace(/\W+/g, "_"), name, tags: [], thumb: null })) as never;

/** The matches drawn for `text`, and the page Enter (or a click on `pick`) then opens. */
async function search(text: string, pick?: string): Promise<{ rows: string[]; opened: string[] }> {
  const opened: string[] = [];
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model, go: (t: string) => opened.push(t) } });
  try {
    await settle();
    flush();
    const input = target.findAll((e) => e.localName === "input")[0] as Element & { value: string };
    input.value = text;
    input.dispatchEvent({ type: "input" });
    await new Promise((r) => setTimeout(r, 400));
    await settle();
    flush();
    const hits = target.findAll((e) => e.localName === "button" && e.classList.contains("hit"));
    const rows = hits.map((b) => b.textContent.replace(/\s+/g, " ").trim());
    if (pick) hits.find((b) => b.textContent.includes(pick))!.click();
    else input.dispatchEvent({ type: "keydown", key: "Enter" } as never);
    flush();
    return { rows, opened };
  } finally {
    unmount(handle);
    target.remove();
  }
}

test("planner and stats offer their pages, and Enter opens them", async () => {
  mkt.items = trades("Mesa Prime Set");
  mkt.platform = "pc";
  const planner = await search("planner");
  assert.match(planner.rows[0], /^Planner\b.*Which relics to crack.*Page$/, "its name, what it's for and that it's a page");
  assert.deepEqual(planner.opened, ["planner"]);
  assert.deepEqual((await search("stats")).opened, ["stats"]);
  assert.deepEqual((await search("vosfor", "Arcanes")).opened, ["arcanes"], "by what it's for");
});

test("items come first however short the page's name, and a full list of them still has the page", async () => {
  mkt.platform = "pc";
  mkt.items = trades("Relics of the Long Ago", ...Array.from({ length: 30 }, (_, i) => `Example ${i} Prime Set`));
  const one = await search("relics");
  assert.match(one.rows[0], /^Relics of the Long Ago/);
  assert.match(one.rows[1], /^Relics\b.*Page$/);
  const many = await search("prime");
  assert.equal(many.rows.findIndex((r) => r.endsWith("Page")), 12, "twelve items, then the pages");
  assert.match(many.rows[12], /^Prime parts/);
});

test("a console's pages alone are offered on a console", async () => {
  mkt.items = trades("Mesa Prime Set");
  mkt.platform = "xbox";
  try {
    assert.deepEqual(await search("planner"), { rows: [], opened: [] });
    assert.deepEqual((await search("orders")).opened, ["market"]);
  } finally {
    mkt.platform = "pc";
  }
});

test("the Search button's tooltip says it finds pages too", () => {
  const app = readFileSync("src/App.svelte", "utf8");
  assert.ok(app.includes('title: "Find anything by name: an item, a prime part, a relic, a mod or arcane you hold, or a page (Ctrl+K)"'));
});
