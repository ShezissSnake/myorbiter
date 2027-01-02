// A listing's own Save and Shown on Orders, their Try again, and Make hidden listings visible, at a
// start whose saved settings couldn't be read (a damaged file moved aside): each press asks first,
// a Try again after a failed send included, and only the answer sends. And what Make hidden
// listings visible says of a listing gone by its turn.
//
// The parts of Orders.svelte behind them are taken from the page's own source and mounted in a small
// component, on the stand-in DOM of support/dom.ts. The store is the real one; every warframe.market
// call is replaced, and the settings are made up.
import "./support/dom";
import { flush } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { MarketItem, MyOrder } from "../src/lib/core/market";
import type { Element } from "./support/dom";
import { clientComponentHooks } from "./support/client-component-hooks";

globalThis.fetch = (() => {
  throw new Error("test: no network");
}) as never;
(globalThis as unknown as { window: Record<string, unknown> }).window.__TAURI_INTERNALS__ = {
  invoke: async (cmd: string) => (cmd === "load_settings" ? { settings: null, page: 1, fresh: false, movedAside: "settings.json.broken-1793814960" } : null),
};

const page = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
/** Orders.svelte's text from `start` up to the first `end` after it. */
function piece(start: string, end: string): string {
  const from = page.indexOf(start);
  const to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, `Orders.svelte has ${start.trim()}`);
  return page.slice(from, to);
}
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href;
const HARNESS = new URL("./ordersAskUnreadSettings.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { untrack } from "svelte";
  import { settingsNotRead } from "${src("backend")}";
  import { unreadListingWords } from "${src("core/bulk")}";
  import { shownLines, shownWord, type ShownAgain, type ToldLine } from "${src("core/hideUnder")}";
  import { KEEP_UNCHECKED_WARNING, keepUnchecked, listingTag, offersMore, raiseLine } from "${src("core/listGuard")}";
  import { rowChange, typedQuantity, wholeIn, MAX_PLAT, MAX_QTY } from "${src("core/amounts")}";
  import { mkt } from "${src("marketStore.svelte")}";
  import { Job, JobError } from "${src("job.svelte")}";
  import { RowWork } from "${src("rowWork.svelte")}";
  import SendAnyway from "${src("ui/SendAnyway.svelte")}";
  let { model, settings }: { model: any; settings: any } = $props();
  const refocus = (..._: unknown[]) => {};
  const focusIt = (_: unknown) => {};
  const onEsc = (_: () => void) => () => {};
  const overHeld = (_: unknown) => null;
  const soldWaits = { pending: {} as Record<string, number> };
  const plural = (n: number, one: string) => n + " " + one;
  const showJob = new Job();
${piece("  const tagOf = ", "  function setHidePrice(")}
  const underBack = { back: [] };
  const orders = $derived(mkt.orders);
  const hiddenOrders = $derived(orders.filter((o) => !o.visible));
  const held = $derived.by(() => (void settings, settingsNotRead()));
${piece("  let edits = $state<", "  // Your shown listings as trade chat lines")}
${piece("  function revert(o: MyOrder) {", "  // ------------------------------------------------------------ each row's own work")}
${piece("  function rowError(): string {", "  const REMOVE_ALL_WAITS")}
${piece("  const rowBusy = rowWork.jobs;", "  /** A Sold button can't be pressed")}
${piece("  let shownNow = $state<", "  /** A switch that went back")}
${piece("  let askShow = $state<", "  // Hide under a price (core/hideUnder.ts)")}
</script>
${piece("  {#snippet showQuestion(", "  {#snippet rowStatus(")}
<button type="button" onclick={() => showAll()}>Show all</button>
<p>{showJob.short ?? showJob.note} {allTold?.map((l) => l.text).join("\\n")}</p>
{#if askShow === "all" && held}{@render showQuestion(held, hiddenOrders.length, !!mkt.op, () => showAll(true), "button.showall")}{/if}
{#each orders as o (o.id)}
  <button type="button" onclick={() => { edit(o, "platinum", "20"); void save(o); }}>Type 20</button>
  <button type="button" onclick={() => setVisible(o, true)}>Show</button>
  {#if rowBusy.get(o.id).state === "working" || showJob.state === "working"}(working){/if}
  {#if rowBusy.get(o.id).state === "failed"}<button type="button" onclick={rowWork.retryOf[o.id]}>Try again</button>{/if}
${piece("          {#if askUnchecked?.id === o.id}", "          {#if have != null && have < o.quantity}")}
{/each}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { market, loadSettings, settingsNotRead } = await import("../src/lib/backend");
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { default: Rows, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { document, Element: DomElement } = await import("./support/dom");
// Where the focus goes back to isn't looked at here: the stand-in DOM finds nothing.
(DomElement.prototype as unknown as { closest: () => null }).closest ??= () => null;

const item: MarketItem = { id: "alpha", slug: "example_alpha", gameRef: "/Example/Mods/Alpha", name: "Example Alpha", maxRank: 5, subtypes: null, tags: ["mod"] };
const textOf = (n: Element): string => (n as unknown as { textContent: string }).textContent;
function buttons(n: Element, out: Element[] = []): Element[] {
  if (n.localName === "button") out.push(n);
  for (const c of n.children) buttons(c as Element, out);
  return out;
}

test("a typed price, the row's switch and Make hidden listings visible ask at each press, Try again included", async () => {
  const settings = (await loadSettings()).market;
  assert.equal(settingsNotRead(), "damaged");
  const model = buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    // The weapon: without any mastery read, nothing counts as spare.
    inventory: [
      { item_id: item.gameRef, name: item.name, category: "mod", quantity: 5, mastered: false, image_name: null, rank: null, max_rank: null },
      { item_id: "/Example/Weapon", name: "Example Rifle", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
    ],
    catalog: [
      { uniqueName: item.gameRef, name: item.name, category: "Mods", maxRank: 5 },
      { uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true },
    ],
    relics: [],
    prices: { prices: { [item.name]: 20 }, trade_rate: { [item.name]: [5, 0, ""] } },
  } as never);
  let mine: MyOrder[] = [{ id: "a", itemId: "alpha", type: "sell", platinum: 25, quantity: 1, rank: 0, subtype: null, visible: true, updatedAt: null }];
  const writes: string[] = [];
  /** warframe.market refuses while this is on. */
  let down = true;
  market.items = async () => [item];
  market.myOrders = async () => mine.map((o) => ({ ...o }));
  market.update = (async (id: string, c: { platinum?: number; visible?: boolean }) => {
    writes.push(c.visible != null ? `show ${id}` : `update ${id} ${c.platinum}`);
    if (down) throw new Error("warframe.market rejected the request: 400 Bad Request");
    mine = mine.map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  Object.assign(mkt, { items: [item], orders: mine.map((o) => ({ ...o })), rules: settings, model });

  const target = document.createElement("div") as unknown as Element;
  document.body.appendChild(target as never);
  const app = mount(Rows, { target, props: { model, settings } });
  flush();
  const button = (label: string) => buttons(target).find((b) => textOf(b).trim() === label);
  const press = async (label: string) => {
    const b = button(label);
    assert.ok(b, `${label} is on the page: ${textOf(target)}`);
    b.dispatchEvent({ type: "click" } as never);
    // Until what it started, if anything, is over.
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 5));
      flush();
      if (i > 2 && !textOf(target).includes("(working)")) return;
    }
    assert.fail("the change never ended");
  };
  try {
    await press("Type 20");
    assert.deepEqual(writes, [], "a typed price asks first");
    assert.match(textOf(target), /couldn't read your saved settings at this start/);
    await press("Don't send");
    assert.equal(button("Save 20p anyway"), undefined);
    assert.deepEqual(writes, []);

    await press("Type 20");
    await press("Save 20p anyway");
    assert.deepEqual(writes.splice(0), ["update a 20"]);
    await press("Try again");
    assert.deepEqual(writes, [], "Try again asks too");
    down = false;
    await press("Save 20p anyway");
    assert.deepEqual(writes.splice(0), ["update a 20"]);
    assert.equal(mkt.orders[0].platinum, 20);

    mine = mine.map((o) => ({ ...o, visible: false }));
    mkt.orders = mine.map((o) => ({ ...o }));
    flush();
    down = true;
    await press("Show");
    assert.deepEqual(writes, [], "the switch asks first");
    await press("Show it anyway");
    assert.deepEqual(writes.splice(0), ["show a"]);
    await press("Try again");
    assert.deepEqual(writes, []);
    await press("Keep it hidden");
    assert.deepEqual(writes, []);

    down = false;
    await press("Show all");
    assert.deepEqual(writes, [], "Make hidden listings visible asks first");
    await press("Don't send");
    assert.equal(button("Show it anyway"), undefined);
    await press("Show all");
    await press("Show it anyway");
    assert.deepEqual(writes, ["show a"]);
    assert.equal(mkt.orders[0].visible, true);
    assert.equal(button("Show it anyway"), undefined, "the question goes with the last hidden listing");

    // One with more copies than can go, sold out or removed on the website by the read before it is
    // shown with fewer: gone, so not counted as still hidden.
    mine = [];
    mkt.orders = [{ id: "g", itemId: "alpha", type: "sell", platinum: 25, quantity: 9, rank: 0, subtype: null, visible: false, updatedAt: null }];
    flush();
    await press("Show all");
    await press("Show it anyway");
    assert.deepEqual(writes, ["show a"]);
    assert.match(textOf(target), /None to show 0 listings shown again\.\nExample Alpha R0: it's no longer listed \(already sold or removed\)\./);
    assert.doesNotMatch(textOf(target), /still hidden|stays hidden/);

    // Two refinements of one relic, both held back: each line says which.
    mkt.items = [...mkt.items, { id: "l1", slug: "lith_l1_relic", gameRef: null, name: "Lith L1 Relic", maxRank: null, subtypes: ["intact", "radiant"], tags: ["relic"] } as MarketItem];
    mine = ["intact", "radiant"].map((subtype) => ({ id: subtype, itemId: "l1", type: "sell", platinum: 25, quantity: 6, rank: null, subtype, visible: false, updatedAt: null }));
    mkt.orders = mine.map((o) => ({ ...o }));
    flush();
    await press("Show all");
    await press("Show them anyway");
    assert.match(textOf(target), /2 kept hidden 0 listings shown again\.\nLith L1 Relic \(intact\) stays hidden: .*\nLith L1 Relic \(radiant\) stays hidden: /);
  } finally {
    unmount(app);
    target.remove();
  }
});
