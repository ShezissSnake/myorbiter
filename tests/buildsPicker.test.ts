// The Builds page's item picker (ItemPicker.svelte mounted on the stand-in DOM of support/dom.ts).
// Its list opens on typing, a click, an arrow key or a call for it (New build, Browse by kind),
// never because the box has the cursor; and a list called for stays open, although the press that
// called for it first took the cursor from the box.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const PICKER = new URL("../src/lib/ui/builds/ItemPicker.svelte", import.meta.url).href;
const HARNESS = new URL("./itemPicker.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import ItemPicker from "${PICKER}";
  let { take, out, owned = true }: { take: (u: string) => void; out: { picker?: any }; owned?: boolean } = $props();
  const items = [{ unique: "/Test/Rhino", name: "Rhino", kind: "warframe", label: "Warframe", owned, modular: false }];
</script>
<ItemPicker bind:this={out.picker} model={{ imageOf: () => null } as any} {items} recent={(owned ? items : []) as any} onpick={take} autofocus />
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

// Svelte asks whether a listener is on a media element; the stand-in DOM has none.
(globalThis as { HTMLMediaElement?: unknown }).HTMLMediaElement ??= class {};
// The list's thumbnails mark their element for the hover card.
const { Element: Stand } = await import("./support/dom");
Object.defineProperty(Stand.prototype, "dataset", { configurable: true, get(this: { data_?: object }) { return (this.data_ ??= {}); } });
const { document } = await import("./support/dom");
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };

let shown: object;
let target: Element;
let taken: string[];
let out: { picker?: { focus: () => void } };
beforeEach(async () => {
  taken = [];
  out = {};
  target = document.createElement("div") as unknown as Element;
  document.body.appendChild(target as never);
  shown = mount(Wrapper, { target, props: { take: (u: string) => taken.push(u), out } });
  flush();
  await settle();
});
afterEach(() => {
  unmount(shown);
  (target as unknown as { remove: () => void }).remove();
});

const all = (e: Element, name: string): Element[] => [...e.childNodes].flatMap((c) => ((c as Element).nodeName?.toLowerCase() === name ? [c as Element] : []).concat(all(c as Element, name)));
const input = () => all(target, "input")[0];
const open = () => all(target, "ul").length === 1;
function fire(type: string, more: object = {}) {
  input().dispatchEvent({ type, ...more });
  flush();
}
/** Longer than the moment the list takes to close once the box loses the cursor. */
const later = () => new Promise((r) => setTimeout(r, 200)).then(() => flush());

test("the cursor in the box, as on arrival, opens no list, and Enter then takes nothing", () => {
  fire("focus");
  assert.equal(open(), false);
  fire("keydown", { key: "Enter" });
  assert.deepEqual(taken, []);
});

test("a click, typing or an arrow key opens the list, and Enter takes the one marked", () => {
  for (const [type, more] of [["click", {}], ["input", {}], ["keydown", { key: "ArrowDown" }]] as const) {
    fire("keydown", { key: "Escape" });
    assert.equal(open(), false);
    fire(type, more);
    assert.equal(open(), true, type);
  }
  fire("keydown", { key: "Enter" });
  assert.deepEqual(taken, ["/Test/Rhino"]);
});

test("a list called for right after the box lost the cursor stays open (New build)", async () => {
  fire("focus");
  fire("blur");
  out.picker!.focus();
  flush();
  await later();
  assert.equal(open(), true);
});

test("leaving the box closes the list a moment later", async () => {
  fire("click");
  fire("blur");
  assert.equal(open(), true);
  await later();
  assert.equal(open(), false);
});

test("with nothing owned or opened yet, a list called for still has items", () => {
  unmount(shown);
  shown = mount(Wrapper, { target, props: { take: () => {}, out, owned: false } });
  flush();
  out.picker!.focus();
  flush();
  assert.equal(open(), true);
});
