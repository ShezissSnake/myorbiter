// The card grid of a page's list (ui/Browse.svelte), mounted on the stand-in DOM of support/dom.ts
// with a small layout of its own (below: cards in rows of four, each as tall as its key says, the
// page 800 px tall), and given the longest list of the demo at ten times its size (Inventory's,
// scripts/demo-scale.mjs). Scrolled to the end and back to the top as a wheel would, it never draws
// more than the cards near the window: at any depth, at most four rows more than at its top once
// scrolled (half a screen above the screen, a part row at each edge, and the row of the card Tab
// lands on); at the end and back at the top, the cards it drew at its top, within a row. Opened,
// it draws no more than that. The list's last card is drawn at the end.
import "./support/dom";
import { flush } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clientComponentHooks } from "./support/client-component-hooks";
import { scaleDemo } from "../scripts/demo-scale.mjs";
import { buildModel } from "../src/lib/core/model";
import { inventoryRows, type InventoryItem } from "../src/lib/core/views";
import { sortRows } from "../src/lib/ui/table";
import type { Element as StandIn } from "./support/dom";

const BROWSE = new URL("../src/lib/ui/Browse.svelte", import.meta.url).href;
const HARNESS = new URL("./cardsWindowed.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import Browse from "${BROWSE}";
  let { rows, heading }: { rows: any[]; heading: string } = $props();
  let sort = $state({ key: "name", desc: false });
  const columns = [{ key: "name", label: "Name", value: (r: any) => r.name }];
</script>
<Browse id="windowed-test" {heading} {rows} {columns} key={(r: any) => r.key} bind:sort>
  {#snippet card(r: any, open: () => void)}<article class="card" role="button" tabindex="0" data-key={r.key} onclick={open}><h3>{r.name}</h3></article>{/snippet}
</Browse>
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { document, Element } = await import("./support/dom");
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };

// ---- The layout: what the browser would answer, for the parts the list reads. ----
const PAGE_H = 800;
const ABOVE = 60; // the sort row above the cards (px)
const PER_ROW = 4;
/** A scroll: three screens at a time, as a fast wheel or a flick would. */
const STEP = 3 * 800;
const GAP = 12;
const GRID_W = 4 * 250 + 3 * GAP;
/** A card's height (px), from its key: 180 to 260, so rows differ. */
const cardHeight = (key: string) => {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return 180 + (h % 5) * 20;
};

type El = StandIn & { [k: string]: unknown };
/** A one-part selector (a tag, classes, attributes, `:not(…)`); any other never matches. */
function matchOne(el: StandIn, sel: string): boolean {
  const s = sel.trim();
  const m = /^([a-z][a-z0-9-]*|\*)?((?:\.[\w-]+|\[[^\]]+\]|:not\([^)]*\))*)$/i.exec(s);
  if (!s || !m) return false;
  if (m[1] && m[1] !== "*" && el.localName !== m[1].toLowerCase()) return false;
  for (const t of m[2].match(/\.[\w-]+|\[[^\]]+\]|:not\([^)]*\)/g) ?? []) {
    if (t[0] === ".") {
      if (!el.classList.contains(t.slice(1))) return false;
    } else if (t[0] === "[") {
      const [k, v] = t.slice(1, -1).split("=");
      if (v == null ? !el.hasAttribute(k) : el.getAttribute(k) !== v.replace(/^["']|["']$/g, "")) return false;
    } else if (matchOne(el, t.slice(5, -1))) return false;
  }
  return true;
}
const matches = (el: StandIn, sel: string) => sel.split(",").some((s) => matchOne(el, s));

let page: El;
let scrollTop = 0;
const proto = Element.prototype as unknown as Record<string, unknown>;
proto.matches = function (this: StandIn, sel: string) {
  return matches(this, sel);
};
proto.closest = function (this: StandIn, sel: string) {
  for (let n: unknown = this; n instanceof Element; n = n.parentNode) if (matches(n, sel)) return n;
  return null;
};
proto.querySelectorAll = function (this: StandIn, sel: string) {
  return this.findAll((e) => matches(e, sel));
};
proto.querySelector = function (this: StandIn, sel: string) {
  return this.findAll((e) => matches(e, sel))[0] ?? null;
};

/** The grid's box and each child's, laid out as CSS grid would: in rows of four, a row as tall as its tallest card (and its margin). */
function layout() {
  const win = page.findAll((e) => e.classList.contains("win"))[0];
  const grid = page.findAll((e) => e.classList.contains("grid"))[0];
  const px = (el: StandIn | undefined, p: string) => parseFloat((el?.style as { getPropertyValue: (k: string) => string } | undefined)?.getPropertyValue(p) ?? "") || 0;
  const padTop = px(win, "padding-top");
  const padBottom = px(win, "padding-bottom");
  const top = ABOVE - scrollTop;
  const boxes = new Map<StandIn, { top: number; height: number }>();
  const kids = grid?.children ?? [];
  let y = 0;
  for (let r = 0; r * PER_ROW < kids.length; r++) {
    const row = kids.slice(r * PER_ROW, (r + 1) * PER_ROW);
    const own = row.map((c) => {
      const art = c.localName === "article" ? c : c.children[0];
      return { c, m: px(c, "margin-top"), h: cardHeight(art?.getAttribute("data-key") ?? "") };
    });
    const h = Math.max(...own.map((o) => o.m + o.h));
    for (const o of own) boxes.set(o.c, { top: top + padTop + y + o.m, height: h - o.m });
    y += h + GAP;
  }
  const gridH = Math.max(0, y - GAP);
  const winH = padTop + gridH + padBottom;
  return { grid, win, boxes, gridTop: top + padTop, gridH, winTop: top, winH, height: ABOVE + winH + 40 };
}
const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: GRID_W, width: GRID_W, x: 0, y: top });
proto.getBoundingClientRect = function (this: StandIn) {
  if (this === page) return rect(0, PAGE_H);
  const l = layout();
  if (this === l.win) return rect(l.winTop, l.winH);
  if (this === l.grid) return rect(l.gridTop, l.gridH);
  const b = l.boxes.get(this) ?? (this.parentNode instanceof Element ? l.boxes.get(this.parentNode) : undefined);
  if (b) return rect(b.top, b.height);
  // Anything else (a marker after the cards): at the list's foot.
  return rect(l.winTop + l.winH, 0);
};
// The sort's <select> (Svelte sets its value through its options).
Object.defineProperty(proto, "options", {
  get(this: StandIn) {
    return this.findAll((e) => e.localName === "option");
  },
  configurable: true,
});
Object.defineProperty(proto, "clientWidth", { get: () => GRID_W, configurable: true });
Object.defineProperty(proto, "clientHeight", { get: () => PAGE_H, configurable: true });
Object.defineProperty(proto, "scrollHeight", { get: () => layout().height, configurable: true });
Object.defineProperty(proto, "scrollTop", {
  get(this: StandIn) {
    return this === page ? scrollTop : 0;
  },
  set(this: StandIn, v: number) {
    if (this === page) scrollTop = Math.max(0, Math.min(layout().height - PAGE_H, v));
  },
  configurable: true,
});
const g = globalThis as unknown as Record<string, unknown>;
g.innerHeight = PAGE_H;
g.getComputedStyle = (el: StandIn) =>
  el.classList?.contains("grid")
    ? { gridTemplateColumns: new Array(PER_ROW).fill("250px").join(" "), rowGap: `${GAP}px`, getPropertyValue: () => "" }
    : { getPropertyValue: () => "" };
g.MutationObserver ??= class {
  observe() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
};

// ---- The list: Inventory's rows at ten times the demo. ----
const read = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));
const files = scaleDemo(read);
const rows: InventoryItem[] = inventoryRows(buildModel(files["dev-bundle.json"], undefined, null, null, [], read("dev-recipe-data.json")));

/** The cards drawn now, and whether the list's last card is among them. */
function drawn() {
  const grid = page.findAll((e) => e.classList.contains("grid"))[0];
  const cards = grid ? grid.findAll((e) => e.localName === "article") : [];
  return { n: cards.length, keys: new Set(cards.map((c) => c.getAttribute("data-key"))) };
}
/** Lets the list draw what a scroll asks for: frames until nothing more changes. */
async function settle() {
  let last = -1;
  for (let quiet = 0, i = 0; quiet < 3 && i < 200; i++) {
    await new Promise((r) => setTimeout(r, 0));
    flush();
    const n = drawn().n;
    quiet = n === last ? quiet + 1 : 0;
    last = n;
  }
}
async function scrollTo(y: number) {
  page.scrollTop = y;
  page.dispatchEvent({ type: "scroll" });
  await settle();
}

test("at any depth of the longest list, the cards drawn stay as few as at its top; the last card is reached", async () => {
  assert.ok(rows.length > 6000, `Inventory at ten times the demo: ${rows.length} rows`);
  const pane = document.body.appendChild(document.createElement("div"));
  pane.className = "pane shown";
  page = pane.appendChild(document.createElement("div")) as unknown as El;
  page.className = "page";
  scrollTop = 0;
  const target = page.appendChild(document.createElement("div"));
  const handle = mount(Wrapper, { target, props: { rows, heading: "Inventory" } });
  try {
    await settle();
    // The list is named by the heading its page gives it.
    const list = page.findAll((e) => e.getAttribute("role") === "list")[0];
    const named = list && page.findAll((e) => (e.getAttribute("id") ?? (e as El).id) === list.getAttribute("aria-labelledby"))[0];
    assert.equal(named?.textContent, "Inventory", "the list takes its page's heading as its name");
    // Opened: the screen's cards (and the first rows it draws before it's measured), no more.
    const opened = drawn().n;
    // At the top once scrolled: the screen's rows and a screen below them, ready for the wheel.
    await scrollTo(PAGE_H);
    await scrollTo(0);
    const atTop = drawn().n;
    assert.ok(opened > 0 && opened <= atTop, `${opened} cards drawn when opened, ${atTop} at the top once scrolled`);
    assert.ok(atTop < 80, `${atTop} cards drawn at the top`);
    const bound = atTop + 4 * PER_ROW;
    // Down to the end, three screens at a time.
    let most = atTop;
    for (let y = 0, still = 0; still < 3; ) {
      const was = scrollTop;
      await scrollTo((y += STEP));
      most = Math.max(most, drawn().n);
      still = scrollTop === was ? still + 1 : 0;
    }
    const end = drawn();
    assert.ok(end.keys.has(rows.length ? sortedLast() : ""), "the list's last card is drawn at its end");
    assert.ok(most <= bound, `at most ${most} cards drawn on the way down; ${atTop} at the top`);
    assert.ok(end.n <= atTop + PER_ROW, `${end.n} cards drawn at the end; ${atTop} at the top`);
    // And back up to the top.
    for (let y = scrollTop; y > 0; ) {
      await scrollTo((y -= STEP));
      most = Math.max(most, drawn().n);
    }
    await scrollTo(0);
    const back = drawn().n;
    assert.ok(most <= bound, `at most ${most} cards drawn on the way back; ${atTop} at the top`);
    assert.ok(Math.abs(back - atTop) <= PER_ROW, `${back} cards drawn back at the top; ${atTop} at first`);
    console.log(`# ${rows.length} cards in the list; drawn: ${opened} when opened, ${atTop} at the top, ${end.n} at the end, ${back} back at the top, ${most} at most`);
  } finally {
    unmount(handle);
    pane.remove();
  }
});

/** The key of the list's last card in the order shown (by name, A to Z, as the list sorts). */
function sortedLast() {
  return sortRows(rows, [{ key: "name", label: "Name", value: (r: InventoryItem) => r.name }], { key: "name", desc: false }).at(-1)!.key;
}
