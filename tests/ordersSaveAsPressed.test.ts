// A listing's row on Orders while its own work runs (Save, Try again): what goes to
// warframe.market is the price and the quantity as the boxes held them at the press. Before
// anything is sent the listings may be read again, which can take seconds; the boxes take no typing
// until the row is done, so a number half typed meanwhile is never sent, and never becomes the
// price recorded as the one the player set. Once the row is done the boxes take typing again, for
// the next Save.
//
// The parts of Orders.svelte behind Save are taken from the page's own source, the two boxes'
// markup included, and mounted in a small component on the stand-in DOM of support/dom.ts. The
// store is the real one; every warframe.market call is replaced, and the listings are made up.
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
// Svelte asks for it when a box listens to the wheel.
Object.assign(globalThis, { HTMLMediaElement: class {} });
(globalThis as unknown as { window: Record<string, unknown> }).window.__TAURI_INTERNALS__ = {
  invoke: async (cmd: string) => (cmd !== "load_settings" ? null : { settings: { schema: 2 }, page: 1, fresh: false }),
};

const page = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
/** Orders.svelte's text from `start` up to the first `end` after it. */
function piece(start: string, end: string): string {
  const from = page.indexOf(start);
  const to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, `Orders.svelte has ${start.trim()}`);
  return page.slice(from, to);
}
const BOX = '<input type="number" min="1" inputmode="numeric" class:edited={change?.';
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href;
const HARNESS = new URL("./ordersSaveAsPressed.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { untrack } from "svelte";
  import { settingsNotRead } from "${src("backend")}";
  import { unreadListingWords } from "${src("core/bulk")}";
  import { KEEP_UNCHECKED_WARNING, keepUnchecked, offersMore, raiseLine } from "${src("core/listGuard")}";
  import { rowChange, typedQuantity, wholeIn, MAX_PLAT, MAX_QTY } from "${src("core/amounts")}";
  import { heldFor } from "${src("core/market")}";
  import { usedOf, usedWhy } from "${src("core/usedCopy")}";
  import { mkt } from "${src("marketStore.svelte")}";
  import { RowWork } from "${src("rowWork.svelte")}";
  let { model }: { model: any } = $props();
  const refocus = (..._: unknown[]) => {};
  const soldWaits = { pending: {} as Record<string, number> };
${piece("  function stock(o: MyOrder)", "  // Counted like Home")}
${piece("  let edits = $state<", "  // Your shown listings as trade chat lines")}
${piece("  function revert(o: MyOrder) {", "  // ------------------------------------------------------------ each row's own work")}
${piece("  function rowError(): string {", "  const REMOVE_ALL_WAITS")}
${piece("  const rowBusy = rowWork.jobs;", "  /** A Sold button can't be pressed")}
${piece("  function overHeld(o: MyOrder)", "  // Edits that never got saved")}
</script>
{#each mkt.orders as o (o.id)}
  {@const change = changeOf(o)}
  {@const nm = mkt.item(o.itemId)?.name ?? o.itemId}
  <p>[{o.quantity} at {o.platinum}p]</p>
  ${piece(`${BOX}quantity`, "</td>")}
  ${piece(`${BOX}platinum`, "<!-- Narrow windows hide Will set")}
  <button type="button" onclick={() => save(o)}>Save</button>
  {#if rowBusy.get(o.id).state === "working"}(working){/if}
  {#if rowBusy.get(o.id).state === "done"}(done: {rowBusy.get(o.id).note}){/if}
  {#if rowBusy.get(o.id).state === "failed"}<span>(failed: {rowBusy.get(o.id).error})</span><button type="button" onclick={rowWork.retryOf[o.id]}>Try again</button>{/if}
{/each}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { market, loadSettings } = await import("../src/lib/backend");
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { default: Rows, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { document } = await import("./support/dom");

const TIMEOUT = "warframe.market didn't answer in time";
const item: MarketItem = { id: "alpha", slug: "example_alpha", gameRef: "/Example/Mods/Alpha", name: "Example Alpha", maxRank: 5, subtypes: null, tags: ["mod"] };
/** An inventory read with 20 copies held. */
const model = buildModel({
  observed_at: Math.floor(Date.now() / 1000) - 60,
  inventory: [
    { item_id: item.gameRef, name: item.name, category: "mod", quantity: 20, mastered: false, image_name: null, rank: null, max_rank: null },
    { item_id: "/Example/Weapon", name: "Example Rifle", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
  ],
  catalog: [
    { uniqueName: item.gameRef, name: item.name, category: "Mods", maxRank: 5 },
    { uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true },
  ],
  relics: [],
  prices: { prices: { [item.name]: 20 }, trade_rate: { [item.name]: [5, 0, ""] } },
} as never);

type Box = Element & { value: string; readOnly?: boolean };
type Change = { quantity?: number; platinum?: number; visible?: boolean };
const textOf = (n: Element): string => (n as unknown as { textContent: string }).textContent;
/** A box that takes no typing, as a browser counts it, once the page is drawn as it stands (a key press never comes sooner). */
const closed = (box: Box) => {
  flush();
  return !!box.readOnly || box.hasAttribute("readonly") || box.hasAttribute("disabled");
};

let ids = 0;
/** One listing on warframe.market, 5 copies at 100p, and its row drawn over it. */
async function row() {
  // The store is one for the file: a listing of its own id in each test.
  const id = `row${++ids}`;
  let stamp = 0;
  const site = {
    mine: [{ id, itemId: item.id, type: "sell", platinum: 100, quantity: 5, rank: 0, subtype: null, visible: true, updatedAt: "t0" }] as MyOrder[],
    /** Every change sent, in order. */
    sent: [] as Change[],
    /** What becomes of a change: taken, taken with the answer lost, or lost on its way. */
    update: "taken" as "taken" | "answer lost" | "never came",
    /** Called as each read of the listings starts, and as each change is sent. */
    onRead: null as (() => void) | null,
    onSend: null as (() => void) | null,
    change(c: Partial<MyOrder>) {
      site.mine = site.mine.map((o) => ({ ...o, ...c, updatedAt: `t${++stamp}` }));
    },
  };
  const settings = (await loadSettings()).market;
  market.items = async () => [item];
  market.myOrders = async () => {
    site.onRead?.();
    return site.mine.map((o) => ({ ...o }));
  };
  market.update = (async (_: string, c: Change) => {
    site.sent.push(c);
    site.onSend?.();
    if (site.update !== "never came") site.change(c);
    if (site.update !== "taken") throw new Error(TIMEOUT);
  }) as never;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  Object.assign(mkt, { items: [item], orders: site.mine.map((o) => ({ ...o })), rules: settings, model, fullMode: false, error: null });
  const target = document.createElement("div") as unknown as Element;
  document.body.appendChild(target as never);
  const app = mount(Rows, { target, props: { model } });
  flush();
  const box = (label: "Quantity" | "Your price") => {
    const found = target.findAll((e) => e.localName === "input" && e.getAttribute("aria-label") === `${label}: ${item.name}`)[0] as Box | undefined;
    assert.ok(found, `the ${label} box is on the page`);
    return found;
  };
  return {
    site,
    settings,
    text: () => textOf(target),
    box,
    /** The listing as the app has it. */
    here: () => mkt.orders.find((o) => o.id === id)!,
    /** Keys pressed in a box, as a browser takes them: none in a box that is read-only or disabled. True when the text went in. */
    type(label: "Quantity" | "Your price", text: string): boolean {
      const b = box(label);
      if (closed(b)) return false;
      b.value = text;
      b.dispatchEvent({ type: "input" } as never);
      flush();
      return true;
    },
    /** A box's change that reaches the page whatever the box says of itself. */
    force(label: "Quantity" | "Your price", text: string) {
      const b = box(label);
      b.value = text;
      b.dispatchEvent({ type: "input" } as never);
      flush();
    },
    async press(label: string) {
      const b = target.findAll((e) => e.localName === "button" && textOf(e).trim() === label)[0];
      assert.ok(b, `${label} is on the page: ${textOf(target)}`);
      b.dispatchEvent({ type: "click" } as never);
      for (let i = 0; i < 400; i++) {
        await new Promise((r) => setTimeout(r, 2));
        flush();
        if (i > 2 && !textOf(target).includes("(working)")) return;
      }
      assert.fail("the change never ended");
    },
    close() {
      unmount(app);
      target.remove();
    },
  };
}
type Row = Awaited<ReturnType<typeof row>>;
const rowTest = (name: string, f: (r: Row) => Promise<void>) =>
  test(name, async () => {
    const r = await row();
    try {
      await f(r);
    } finally {
      r.close();
    }
  });
/** 120p typed over 100p and saved, with no answer in time; warframe.market answers again after it. `up`: the 120p is up. */
async function noAnswer(r: Row, up: boolean) {
  r.site.update = up ? "answer lost" : "never came";
  assert.ok(r.type("Your price", "120"));
  await r.press("Save");
  assert.match(r.text(), /failed: /);
  assert.deepEqual(r.site.sent, [{ platinum: 120 }]);
  r.site.update = "taken";
}

rowTest("100p listed, 120p saved with no answer, Try again, and 15 typed on the way to 150 while the listings are read: 120p goes, never 15p", async (r) => {
  await noAnswer(r, false);
  r.site.onRead = () => {
    r.site.onRead = null;
    r.type("Your price", "15");
  };
  await r.press("Try again");
  assert.deepEqual(r.site.sent, [{ platinum: 120 }, { platinum: 120 }], "the price of the press, both times");
  assert.equal(r.site.mine[0].platinum, 120);
  assert.equal(mkt.approvedPrice(r.here(), r.settings), 120, "the price recorded as set is the one pressed for");
  assert.match(r.text(), /\[5 at 120p\]/);
  assert.match(r.text(), /done: Saved/);
});

rowTest("the 120p is up, its answer lost: Try again with 15 typed while the listings are read sends nothing more", async (r) => {
  await noAnswer(r, true);
  r.site.onRead = () => {
    r.site.onRead = null;
    r.type("Your price", "15");
  };
  await r.press("Try again");
  assert.deepEqual(r.site.sent, [{ platinum: 120 }]);
  assert.equal(r.site.mine[0].platinum, 120);
  assert.equal(mkt.approvedPrice(r.here(), r.settings), 120);
  assert.match(r.text(), /done: Saved/);
});

rowTest("5 listed, 8 saved with no answer, Try again, and 1 typed on the way to 10 while the listings are read: 8 goes, never 1", async (r) => {
  r.site.update = "never came";
  assert.ok(r.type("Quantity", "8"));
  await r.press("Save");
  r.site.update = "taken";
  r.site.onRead = () => {
    r.site.onRead = null;
    r.type("Quantity", "1");
  };
  await r.press("Try again");
  assert.deepEqual(r.site.sent, [{ quantity: 8 }, { quantity: 8 }]);
  assert.equal(r.site.mine[0].quantity, 8);
  assert.match(r.text(), /done: Saved/);
});

rowTest("both boxes take no typing while the listings are read and while the change is sent, and take it again once the row is done", async (r) => {
  await noAnswer(r, false);
  const seen: string[] = [];
  const look = (when: string) => () => seen.push(`${when}: ${closed(r.box("Quantity")) ? "closed" : "open"}, ${closed(r.box("Your price")) ? "closed" : "open"}`);
  r.site.onRead = look("read");
  r.site.onSend = look("send");
  assert.equal(closed(r.box("Quantity")) || closed(r.box("Your price")), false, "open after the failure, for Try again");
  await r.press("Try again");
  // The read before the change, the change, and the read after it.
  assert.deepEqual(seen, ["read: closed, closed", "send: closed, closed", "read: closed, closed"]);
  r.site.onRead = r.site.onSend = null;
  // What is typed after it is kept in the row, and goes with the next Save.
  assert.ok(r.type("Your price", "150"), "the price box takes typing again");
  assert.ok(r.type("Quantity", "4"), "the quantity box takes typing again");
  assert.deepEqual(r.site.sent, [{ platinum: 120 }, { platinum: 120 }], "typing alone sends nothing");
  await r.press("Save");
  assert.deepEqual(r.site.sent, [{ platinum: 120 }, { platinum: 120 }, { quantity: 4, platinum: 150 }]);
  assert.equal(mkt.approvedPrice(r.here(), r.settings), 150);
});

rowTest("a row that never worked before: its boxes take no typing during the first Save either", async (r) => {
  const seen: string[] = [];
  r.site.onSend = () => seen.push(`${closed(r.box("Quantity")) ? "closed" : "open"}, ${closed(r.box("Your price")) ? "closed" : "open"}`);
  assert.ok(r.type("Your price", "120"));
  await r.press("Save");
  assert.deepEqual(seen, ["closed, closed"]);
  assert.deepEqual(r.site.sent, [{ platinum: 120 }]);
  assert.equal(closed(r.box("Quantity")) || closed(r.box("Your price")), false, "open again once it is saved");
});

rowTest("a box's change that arrives anyway while the row works is not taken: the change of the press goes", async (r) => {
  await noAnswer(r, false);
  r.site.onRead = () => {
    r.site.onRead = null;
    r.force("Your price", "15");
    r.force("Quantity", "1");
  };
  await r.press("Try again");
  assert.deepEqual(r.site.sent, [{ platinum: 120 }, { platinum: 120 }]);
  assert.equal(r.site.mine[0].quantity, 5);
  assert.equal(mkt.approvedPrice(r.here(), r.settings), 120);
});
