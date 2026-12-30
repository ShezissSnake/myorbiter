// A listing's row on Orders while its Save runs (Save, Try again): what goes to warframe.market is
// the price and the quantity as the boxes held them at the press. Before anything is sent the
// listings may be read again, which can take seconds; the boxes take no typing until the Save is
// over, so a number half typed meanwhile is never sent, and never becomes the price recorded as the
// one the player set. A key that would type in a box meanwhile takes the focus off it, so the rest
// of a number typed across the end of the Save lands nowhere instead of as a shorter number. Once
// the Save is over the boxes take typing again, for the next Save.
//
// The row's other work sends nothing of the boxes and leaves them open: a number typed across the
// end of a Sold's wait, when the Sold starts by itself, goes in whole.
//
// The parts of Orders.svelte behind Save are taken from the page's own source, the two boxes'
// markup and their key handler included, and mounted in a small component on the stand-in DOM of
// support/dom.ts. The store is the real one; every warframe.market call is replaced, and the
// listings are made up. A Sold goes into the real wait (a short one here) and is sent on its row by
// the row's own helper as that wait ends; what the page does around it (its questions, the sales
// log, the records kept for a stop) is left out.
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
/** A Sold's wait here, in place of the page's seconds. */
const SOLD_WAIT = 40;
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
  import { RowWork, soldOnRow } from "${src("rowWork.svelte")}";
  import { SoldWaits } from "${src("soldWait.svelte")}";
  let { model }: { model: any } = $props();
  const refocus = (..._: unknown[]) => {};
  // A Sold as the page holds it and sends it, without its questions and records: the click goes
  // into the wait, and the wait's end sends it on the row (after the row's other work, if any).
  const soldWaits: SoldWaits = new SoldWaits(
    (id, n) => {
      const o = mkt.orders.find((x) => x.id === id);
      if (o) return soldOnRow(rowWork, id, n, () => n, true, async (count) => !!(await mkt.sold(o, count)));
    },
    ${SOLD_WAIT},
    undefined,
    (id): Promise<void> | null => (rowWork.busy(id) ? rowWork.whenFree(id) : null),
    mkt.selling,
  );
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
  <button type="button" onclick={() => soldWaits.hold(o.id, 1, o.quantity)}>Sold 1</button>
  {#if soldWaits.pending[o.id]}(Sold waits){/if}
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
    /** Called as a Sold's request goes. */
    onClose: null as (() => void) | null,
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
  market.close = (async (_: string, n: number) => {
    site.onClose?.();
    site.change({ quantity: site.mine[0].quantity - n });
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
  /** The box the keys go to, and whether its number is selected (the next character takes its place). */
  let focused: Box | null = null;
  let selected = false;
  /** Waits for the row's work under way to end. */
  const settled = async () => {
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 2));
      flush();
      if (i > 2 && !textOf(target).includes("(working)")) return;
    }
    assert.fail("the change never ended");
  };
  return {
    site,
    settings,
    text: () => textOf(target),
    box,
    settled,
    /** A click in a box: it has the focus, read-only or not, and its number is selected. */
    into(label: "Quantity" | "Your price") {
      const b = box(label);
      // The stand-in page keeps no focus of its own: what the page takes off this box is seen here.
      (b as unknown as { blur: () => void }).blur = () => {
        if (focused === b) focused = null;
      };
      focused = b;
      selected = true;
    },
    /** The label of the box that has the focus, or null. */
    focus: () => focused?.getAttribute("aria-label")?.split(":")[0] ?? null,
    /**
     * One key pressed, as a browser takes it: the page's own key handler hears it in the box that
     * has the focus, and then a character goes into that box, unless it is read-only or the page
     * took the focus off it. With no box in focus the key goes nowhere. True when a character went in.
     */
    key(k: string, held: { ctrlKey?: boolean } = {}): boolean {
      const b = focused;
      if (!b) return false;
      flush();
      b.dispatchEvent({ type: "keydown", key: k, ...held } as never);
      flush();
      if (k.length !== 1 || held.ctrlKey || focused !== b || closed(b)) return false;
      b.value = (selected ? "" : String(b.value)) + k;
      selected = false;
      b.dispatchEvent({ type: "input" } as never);
      flush();
      return true;
    },
    /** A click on a button, and no waiting. */
    click(label: string) {
      const b = target.findAll((e) => e.localName === "button" && textOf(e).trim() === label)[0];
      assert.ok(b, `${label} is on the page: ${textOf(target)}`);
      b.dispatchEvent({ type: "click" } as never);
      flush();
    },
    /** Waits until the row says `words`. */
    async says(words: RegExp) {
      for (let i = 0; i < 400; i++) {
        if (words.test(textOf(target))) return;
        await new Promise((r) => setTimeout(r, 2));
        flush();
      }
      assert.fail(`the row never said ${words}: ${textOf(target)}`);
    },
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
      await settled();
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

rowTest("100p listed, Sold clicked, and 150 typed key by key across the end of its wait: every key goes in, and the next Save sends 150p", async (r) => {
  const seen: string[] = [];
  // The wait is over and the Sold is on its way, started by itself: the last key falls now.
  r.site.onClose = () => {
    flush();
    seen.push(`row ${/\(working\)/.test(r.text()) ? "working" : "idle"}, box ${closed(r.box("Your price")) ? "closed" : "open"}`);
    seen.push(r.key("0") ? "0 in" : "0 dropped");
  };
  r.click("Sold 1");
  r.into("Your price");
  assert.ok(r.key("1") && r.key("5"), "the box is open while the Sold waits");
  assert.match(r.text(), /\(Sold waits\)/, "15 is in before the wait ends");
  await r.says(/done: Sold 1/);
  await r.press("Save");
  assert.deepEqual(r.site.sent, [{ platinum: 150 }], "the whole number, not the 15 the Sold's start would cut it to");
  assert.equal(mkt.approvedPrice(r.here(), r.settings), 150);
  assert.deepEqual(seen, ["row working, box open", "0 in"]);
  assert.match(r.text(), /\[4 at 150p\]/);
});

rowTest("5 at 100p, 4 saved with Enter, and 150 typed in the price box across the end of that Save: its first key takes the focus off the box, and no shorter number lands or is sent", async (r) => {
  r.into("Quantity");
  assert.ok(r.key("4"));
  const keys: string[] = [];
  const press = (k: string) => keys.push(`${k} ${r.key(k) ? "in" : "dropped"}`);
  // The 1 falls while the row still saves.
  r.site.onSend = () => {
    r.site.onSend = null;
    r.into("Your price");
    press("1");
  };
  r.key("Enter");
  await r.settled();
  assert.match(r.text(), /done: Saved/);
  // The 5 and the 0 after it is done, and Enter as after a whole number.
  press("5");
  press("0");
  r.key("Enter");
  await r.settled();
  assert.deepEqual(r.site.sent, [{ quantity: 4 }], "no 50p, the end of the 150 typed");
  assert.equal(String(r.box("Your price").value), "100");
  assert.deepEqual(keys, ["1 dropped", "5 dropped", "0 dropped"]);
  assert.equal(r.focus(), null, "the focus left the box at the key it refused");
  // Clicked again once the row is done, the box takes the whole number.
  r.into("Your price");
  assert.ok(r.key("1") && r.key("5") && r.key("0"));
  r.key("Enter");
  await r.settled();
  assert.deepEqual(r.site.sent, [{ quantity: 4 }, { platinum: 150 }]);
  assert.equal(mkt.approvedPrice(r.here(), r.settings), 150);
});

rowTest("while a Save runs, a key that types nothing (Tab, Shift, a chord with Ctrl) leaves the focus on the box; outside a Save no key takes it", async (r) => {
  r.into("Your price");
  assert.ok(r.key("1") && r.key("2") && r.key("0"));
  assert.equal(r.focus(), "Your price", "typing keeps the focus while the row is idle");
  const seen: string[] = [];
  r.site.onSend = () => {
    r.site.onSend = null;
    // Each in a box clicked anew.
    for (const [k, held] of [["Shift"], ["Tab"], ["c", { ctrlKey: true }], ["ArrowUp"], ["Backspace"], ["7"]] as [string, { ctrlKey?: boolean }?][]) {
      r.into("Your price");
      r.key(k, held);
      seen.push(`${held ? "Ctrl+" : ""}${k}: ${r.focus() ? "kept" : "taken off"}`);
    }
  };
  r.key("Enter");
  await r.settled();
  assert.deepEqual(seen, ["Shift: kept", "Tab: kept", "Ctrl+c: kept", "ArrowUp: taken off", "Backspace: taken off", "7: taken off"]);
  assert.deepEqual(r.site.sent, [{ platinum: 120 }]);
});
