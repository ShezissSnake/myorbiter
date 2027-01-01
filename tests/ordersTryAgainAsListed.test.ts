// A listing's row on Orders after a send that failed: Try again goes by the listing as it is now,
// never by the one of the first press. A quantity typed for another count is dropped, a raise goes
// through the rules and questions of a first press, and after a change that may have gone through
// (its answer lost, or the read after it failed) the listings are read before anything is sent.
//
// The parts of Orders.svelte behind Save, Shown and "List n instead" are taken from the page's own
// source and mounted in a small component on the stand-in DOM of support/dom.ts. The store is the
// real one; every warframe.market call is replaced, and the listings are made up.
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
/** What the app answers when asked for the saved settings: a file read whole, or a damaged one moved aside. */
let readWhole = true;
(globalThis as unknown as { window: Record<string, unknown> }).window.__TAURI_INTERNALS__ = {
  invoke: async (cmd: string) => (cmd !== "load_settings" ? null : readWhole ? { settings: { schema: 2 }, page: 1, fresh: false } : { settings: null, page: 1, fresh: false, movedAside: "settings.json.broken-1793814960" }),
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
const HARNESS = new URL("./ordersTryAgainAsListed.virtual.svelte", import.meta.url).href;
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
  const focusIt = (_: unknown) => {};
  const onEsc = (_: () => void) => () => {};
  const soldWaits = { pending: {} as Record<string, number> };
${piece("  function stock(o: MyOrder)", "  // Counted like Home")}
${piece("  let edits = $state<", "  // Your shown listings as trade chat lines")}
${piece("  function revert(o: MyOrder) {", "  // ------------------------------------------------------------ each row's own work")}
${piece("  function rowError(): string {", "  const REMOVE_ALL_WAITS")}
${piece("  const rowBusy = rowWork.jobs;", "  /** A Sold button can't be pressed")}
${piece("  let shownNow = $state<", "  /** A switch that went back")}
${piece("  function lowerTo(o: MyOrder", "  // The buttons above the table.")}
${piece("  function overHeld(o: MyOrder)", "  // A row whose only change was a quantity dropped")}
${piece("  // A row whose only change was a quantity dropped", "  // Edits that never got saved")}
</script>
{#each mkt.orders as o (o.id)}
  <p>[{o.quantity} at {o.platinum}p, typed {typedQuantity(edits[o.id], o.quantity) ?? "none"}]</p>
  {#each [2, 3, 4, 6, 7, 31] as n (n)}<button type="button" onclick={() => edit(o, "quantity", String(n))}>Type {n}</button>{/each}
  {#each [20, 30] as p (p)}<button type="button" onclick={() => edit(o, "platinum", String(p))}>Type {p}p</button>{/each}
  <button type="button" onkeydown={(e) => editKey(o, e)}>Quantity box</button>
  <button type="button" onclick={() => save(o)}>Save</button>
  <button type="button" onclick={() => setVisible(o, true)}>Show</button>
  <button type="button" onclick={() => lowerTo(o, 3)}>List 3 instead</button>
  {#if rowBusy.get(o.id).state === "working"}(working){/if}
  {#if rowBusy.get(o.id).state === "done"}(done: {rowBusy.get(o.id).note}){/if}
  {#if rowBusy.get(o.id).state === "failed"}<span>(failed: {rowBusy.get(o.id).error})</span><button type="button" onclick={rowWork.retryOf[o.id]}>Try again</button>{/if}
${piece("          {#if askUnchecked?.id === o.id}", "          {#if have != null && have < o.quantity}")}
{/each}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { market, loadSettings } = await import("../src/lib/backend");
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { KEEP_UNCHECKED_WARNING } = await import("../src/lib/core/listGuard");
const { default: Rows, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { document } = await import("./support/dom");

const REFUSED = "warframe.market rejected the request: 400 Bad Request";
const TIMEOUT = "warframe.market didn't answer in time";
const item: MarketItem = { id: "alpha", slug: "example_alpha", gameRef: "/Example/Mods/Alpha", name: "Example Alpha", maxRank: 5, subtypes: null, tags: ["mod"] };
/** An inventory read `minutes` ago with `held` copies; none read at all with null. */
const modelOf = (held: number | null, minutes = 1) =>
  buildModel({
    observed_at: held == null ? null : Math.floor(Date.now() / 1000) - minutes * 60,
    inventory: held == null ? [] : [
      { item_id: item.gameRef, name: item.name, category: "mod", quantity: held, mastered: false, image_name: null, rank: null, max_rank: null },
      { item_id: "/Example/Weapon", name: "Example Rifle", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
    ],
    catalog: [
      { uniqueName: item.gameRef, name: item.name, category: "Mods", maxRank: 5 },
      { uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true },
    ],
    relics: [],
    prices: { prices: { [item.name]: 20 }, trade_rate: { [item.name]: [5, 0, ""] } },
  } as never);

const textOf = (n: Element): string => (n as unknown as { textContent: string }).textContent;
function buttons(n: Element, out: Element[] = []): Element[] {
  if (n.localName === "button") out.push(n);
  for (const c of n.children) buttons(c as Element, out);
  return out;
}

let ids = 0;
/** One listing on warframe.market and its row drawn over it. */
async function row(quantity: number, { held = 20 as number | null, visible = true, fullMode = false, dated = true, whole = true, minutes = 1 } = {}) {
  // The store is one for the file: a listing of its own id in each test.
  const id = `row${++ids}`;
  let stamp = 0;
  const site = {
    mine: [{ id, itemId: item.id, type: "sell", platinum: 25, quantity, rank: 0, subtype: null, visible, updatedAt: dated ? "t0" : null }] as MyOrder[],
    /** Every change sent, in order. */
    sent: [] as { quantity?: number; platinum?: number; visible?: boolean }[],
    reads: 0,
    /** What becomes of a change: taken, refused, taken with the answer lost, or lost on its way. */
    update: "taken" as "taken" | "refused" | "answer lost" | "never came",
    readFails: false,
    /** Called as each read of the listings starts. */
    onRead: null as (() => void) | null,
    /** The listing changed on warframe.market. */
    change(c: Partial<MyOrder>) {
      site.mine = site.mine.map((o) => ({ ...o, ...c, updatedAt: dated ? `t${++stamp}` : null }));
    },
  };
  readWhole = whole;
  const settings = (await loadSettings()).market;
  const model = modelOf(held, minutes);
  market.items = async () => [item];
  market.myOrders = async () => {
    site.reads++;
    site.onRead?.();
    if (site.readFails) throw new Error("warframe.market is unreachable");
    return site.mine.map((o) => ({ ...o }));
  };
  market.update = (async (_: string, c: { quantity?: number; platinum?: number; visible?: boolean }) => {
    site.sent.push(c);
    if (site.update === "refused") throw new Error(REFUSED);
    if (site.update !== "never came") site.change(c);
    if (site.update !== "taken") throw new Error(TIMEOUT);
  }) as never;
  market.close = (async (_: string, n: number) => site.change({ quantity: site.mine[0].quantity - n })) as never;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  Object.assign(mkt, { items: [item], orders: site.mine.map((o) => ({ ...o })), rules: settings, model, fullMode, error: null });
  const target = document.createElement("div") as unknown as Element;
  document.body.appendChild(target as never);
  const app = mount(Rows, { target, props: { model } });
  flush();
  const button = (label: string) => buttons(target).find((b) => textOf(b).trim() === label);
  return {
    site,
    text: () => textOf(target),
    /** What the row's question is called to a screen reader, and its buttons' tooltips, by label. */
    asked() {
      const all = (n: Element): Element[] => [n, ...n.children.flatMap((c) => all(c as Element))];
      const group = all(target).find((n) => n.getAttribute("role") === "group");
      return { group: group?.getAttribute("aria-label") ?? null, tips: Object.fromEntries((group ? buttons(group) : []).map((b) => [textOf(b).trim(), b.getAttribute("title")])) };
    },
    button,
    /** A press on its own, not waiting for what it starts. */
    click: (label: string) => button(label)!.dispatchEvent({ type: "click" } as never),
    /** The listing as the app has it. */
    here: () => mkt.orders.find((o) => o.id === id)!,
    /** A trade sold `n`, marked by MyOrbiter. */
    async trade(n: number) {
      await mkt.sold(mkt.orders.find((o) => o.id === id)!, n, { quiet: true });
      flush();
    },
    /** The routine read of the listings. */
    async read() {
      await mkt.refresh();
      flush();
    },
    async press(label: string) {
      const b = button(label);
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
const rowTest = (name: string, opts: Parameters<typeof row>, f: (r: Row) => Promise<void>) =>
  test(name, async () => {
    const r = await row(...opts);
    try {
      await f(r);
    } finally {
      r.close();
    }
  });
const sentCounts = (r: Row) => r.site.sent.map((c) => c.quantity);

// ------------------------------------------------------------------ refused

rowTest("5 listed, 4 typed, refused, a trade leaves 2: Try again sends nothing and the row shows 2", [5], async (r) => {
  r.site.update = "refused";
  await r.press("Type 4");
  await r.press("Save");
  assert.match(r.text(), /failed: .*400/);
  r.site.update = "taken";
  await r.trade(3);
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4], "only the first press");
  assert.equal(r.site.mine[0].quantity, 2);
  assert.match(r.text(), /\[2 at 25p, typed none\]/);
  assert.doesNotMatch(r.text(), /failed/);
});

rowTest("refused with the listing as it was: Try again sends the same change, with no read of its own first", [5], async (r) => {
  r.site.update = "refused";
  await r.press("Type 4");
  await r.press("Save");
  r.site.update = "taken";
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4, 4]);
  assert.equal(r.site.reads, 1, "the read after the change");
  assert.equal(r.here().quantity, 4);
  assert.match(r.text(), /done: Saved/);
});

rowTest("a price typed beside the quantity still goes after a trade, without the quantity", [5], async (r) => {
  r.site.update = "refused";
  await r.press("Type 4");
  await r.press("Type 30p");
  await r.press("Save");
  r.site.update = "taken";
  await r.trade(3);
  await r.press("Try again");
  assert.deepEqual(r.site.sent, [{ quantity: 4, platinum: 30 }, { platinum: 30 }]);
  assert.equal(r.site.mine[0].quantity, 2);
});

rowTest("a raise sent again asks what the first press asked: no inventory read yet, in Full mode", [5, { held: null, fullMode: true }], async (r) => {
  r.site.update = "refused";
  await r.press("Type 7");
  await r.press("Save");
  assert.deepEqual(r.site.sent, [], "the first press asks");
  await r.press("List 7 anyway");
  r.site.update = "taken";
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [7], "Try again asks too");
  await r.press("List 7 anyway");
  assert.deepEqual(sentCounts(r), [7, 7]);
  assert.equal(r.here().quantity, 7);
});

rowTest("a listing hidden with 2, Show refused, 5 in it since: Try again judges all 5, and sends nothing over what can go", [2, { held: 4, visible: false }], async (r) => {
  r.site.update = "refused";
  await r.press("Show");
  assert.equal(r.site.sent.length, 1, r.text());
  r.site.update = "taken";
  r.site.change({ quantity: 5 });
  await r.read();
  await r.press("Try again");
  assert.equal(r.site.sent.length, 1, r.text());
  assert.equal(r.site.mine[0].visible, false);
});

// ------------------------------------------------------------------ while a press that shows hidden listings lowers it

for (const [name, press] of [
  ["Show the listings hidden under a price", () => mkt.showHiddenUnder()],
  ["Make hidden listings visible", () => mkt.showHidden([...mkt.orders])],
] as [string, () => Promise<unknown>][])
  rowTest(`${name}: 31 typed and Enter while its lower number is on its way isn't sent over it, and the row says so`, [40, { held: 31, visible: false }], async (r) => {
    mkt.rules!.hideUnder.hidden = [{ id: r.here().id, whose: mkt.whose!, platinum: 25, quantity: 40, under: 50, at: Date.now() }];
    let answer = () => {};
    const out = new Promise<void>((go) => (answer = go));
    const send = market.update;
    market.update = (async (...a: Parameters<typeof send>) => {
      await send(...a);
      if (a[1].visible) await out;
    }) as never;
    const pressed = press();
    for (let i = 0; i < 400 && !r.site.sent.length; i++) await new Promise((go) => setTimeout(go, 2));
    assert.deepEqual(r.site.sent, [{ visible: true, quantity: 29 }]);
    await r.press("Type 31");
    r.button("Quantity box")!.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {} } as never);
    for (let i = 0; i < 10; i++) await new Promise((go) => setTimeout(go, 2));
    answer();
    await pressed;
    flush();
    assert.deepEqual(r.site.sent, [{ visible: true, quantity: 29 }], "no second change");
    assert.deepEqual([r.site.mine[0].visible, r.site.mine[0].quantity], [true, 29]);
    assert.match(r.text(), /failed: Nothing sent: a press that shows hidden listings is lowering this listing's copies.* set 31 again/);
  });

// ------------------------------------------------------------------ the answer lost

rowTest("5 listed, 4 typed, the answer lost, a trade sells 2 the app hasn't seen: Try again reads first, and never puts 4 back", [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 4");
  await r.press("Save");
  r.site.update = "taken";
  r.site.change({ quantity: 2 });
  await r.press("Try again");
  assert.equal(r.site.reads, 1, "read before anything is sent");
  assert.deepEqual(sentCounts(r), [4]);
  assert.equal(r.site.mine[0].quantity, 2);
  assert.equal(r.here().quantity, 2);
});

rowTest("7 typed over 5, the answer lost, 2 sold since: at 5 again, Try again sends nothing and says so", [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  r.site.change({ quantity: 5 });
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [7]);
  assert.match(r.text(), /Nothing sent: .*may have gone through.*has 5 at 25p now/);
  assert.match(r.text(), /typed none/);
  // Pressed again, there is nothing left of it to send; typed again, it goes.
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [7]);
  await r.press("Type 6");
  await r.press("Save");
  assert.deepEqual(sentCounts(r), [7, 6]);
});

rowTest("the same with the routine read in before Try again", [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  r.site.change({ quantity: 5 });
  await r.read();
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [7]);
  // A quantity typed over what that read shows is a new one.
  await r.press("Type 6");
  await r.press("Save");
  assert.deepEqual(sentCounts(r), [7, 6]);
});

rowTest("the same for a listing that comes with no date of its last change: nothing is sent", [5, { dated: false }], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  r.site.change({ quantity: 5 });
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [7]);
  assert.match(r.text(), /Nothing sent: /);
});

rowTest("the answer lost and the change is up: Try again says Saved and sends nothing", [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [7]);
  assert.match(r.text(), /done: Saved/);
  assert.equal(r.here().quantity, 7);
});

rowTest("the change never came: Try again reads, then sends it", [5], async (r) => {
  r.site.update = "never came";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [7, 7]);
  assert.equal(r.site.reads, 2, "one before it, one after");
  assert.equal(r.here().quantity, 7);
});

rowTest("the read before Try again fails: nothing is sent and the row says so; once it works, Try again goes by it", [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 4");
  await r.press("Save");
  r.site.update = "taken";
  r.site.change({ quantity: 2 });
  r.site.readFails = true;
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4]);
  assert.match(r.text(), /failed: Nothing sent: .*your listings couldn't be read/);
  // Save pressed again instead is held the same way.
  await r.press("Save");
  assert.deepEqual(sentCounts(r), [4]);
  r.site.readFails = false;
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4]);
  assert.equal(r.here().quantity, 2);
});

rowTest("taken, and the read after it failed: Try again reads, and never puts 4 back after a sale", [5], async (r) => {
  r.site.readFails = true;
  await r.press("Type 4");
  await r.press("Save");
  assert.match(r.text(), /failed/);
  r.site.readFails = false;
  r.site.change({ quantity: 2 });
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4]);
  assert.equal(r.here().quantity, 2);
});

rowTest('"List 3 instead", the answer lost, 1 sold since: Try again reads, and never puts 3 back', [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("List 3 instead");
  r.site.update = "taken";
  // Marked by MyOrbiter: 4 by the app's count, 2 on warframe.market.
  await r.trade(1);
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [3]);
  assert.equal(r.site.mine[0].quantity, 2);
  assert.equal(r.here().quantity, 2);
});

rowTest('"List 3 instead", the answer lost and the read before Try again fails: nothing is sent and the row says so', [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("List 3 instead");
  r.site.update = "taken";
  r.site.readFails = true;
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [3]);
  assert.match(r.text(), /failed: Nothing sent: .*your listings couldn't be read/);
});

rowTest("Show, the answer lost and it is up: Try again reads and sends nothing", [2, { visible: false }], async (r) => {
  r.site.update = "answer lost";
  await r.press("Show");
  r.site.update = "taken";
  await r.press("Try again");
  assert.equal(r.site.sent.length, 1);
  assert.equal(r.here().visible, true);
  assert.match(r.text(), /done: Shown/);
});

rowTest("7 typed over a hidden 5, the answer lost, 2 sold since, then Show: a Save after it doesn't send the 7 either", [5, { visible: false }], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  r.site.change({ quantity: 5 });
  await r.press("Show");
  assert.match(r.text(), /\[5 at 25p, typed none\]/);
  await r.press("Save");
  assert.deepEqual(r.site.sent, [{ quantity: 7 }, { visible: true }]);
});

rowTest("Show answered for 2 copies, and the read before it finds 7: it asks again", [2, { held: null, fullMode: true, visible: false }], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 7");
  await r.press("Save");
  await r.press("List 7 anyway");
  r.site.update = "taken";
  await r.press("Show");
  await r.press("Show it anyway");
  assert.deepEqual(r.site.sent, [{ quantity: 7 }], "nothing shown yet");
  await r.press("Show it anyway");
  assert.deepEqual(r.site.sent, [{ quantity: 7 }, { visible: true }]);
});

// ------------------------------------------------------------------ another number typed since, or an old one left

const NOT_SENT = (n: number) => new RegExp(`failed: Nothing sent: .*the listing has ${n} at 25p now\\. Type the quantity again`);
for (const [first, then, sold, listed] of [[4, 3, 0, 4], [7, 6, 0, 7], [7, 4, 1, 6]] as const)
  for (const button of ["Save", "Try again"] as const)
    rowTest(`${first} typed, the answer lost but it is up${sold ? `, ${sold} sold since` : ""}, then ${then} typed and ${button}: not called Saved with ${listed} listed`, [5], async (r) => {
      r.site.update = "answer lost";
      await r.press(`Type ${first}`);
      await r.press("Save");
      r.site.update = "taken";
      if (sold) r.site.change({ quantity: first - sold });
      await r.press(`Type ${then}`);
      await r.press(button);
      assert.deepEqual(sentCounts(r), [first]);
      assert.match(r.text(), NOT_SENT(listed));
      assert.match(r.text(), /typed none/);
      // Typed again over the count the row shows now, it goes.
      await r.press(`Type ${then}`);
      await r.press("Save");
      assert.deepEqual(sentCounts(r), [first, then]);
      assert.match(r.text(), /done: Saved/);
    });

rowTest("4 taken but the read after it failed, then 3 typed and Save: not called Saved with 4 listed", [5], async (r) => {
  r.site.readFails = true;
  await r.press("Type 4");
  await r.press("Save");
  r.site.readFails = false;
  await r.press("Type 3");
  await r.press("Save");
  assert.deepEqual(sentCounts(r), [4]);
  assert.match(r.text(), NOT_SENT(4));
});

rowTest("4 typed, the answer lost, 3 typed, then the routine read finds 4: Try again isn't called Saved", [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 4");
  await r.press("Save");
  r.site.update = "taken";
  await r.press("Type 3");
  await r.read();
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4]);
  assert.match(r.text(), NOT_SENT(4));
});

rowTest('2 typed, the answer lost but it is up, then "List 3 instead": not called Listed 3 with 2 listed', [5], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 2");
  await r.press("Save");
  r.site.update = "taken";
  await r.press("List 3 instead");
  assert.deepEqual(sentCounts(r), [2]);
  assert.equal(r.here().quantity, 2);
  assert.doesNotMatch(r.text(), /done:/);
});

rowTest("Show, the answer lost, 4 typed and 2 sold on the site: Save isn't called Saved with 3 listed", [5, { visible: false }], async (r) => {
  r.site.update = "answer lost";
  await r.press("Show");
  r.site.update = "taken";
  await r.press("Type 4");
  r.site.change({ quantity: 3 });
  await r.press("Save");
  assert.equal(r.site.sent.length, 1);
  assert.match(r.text(), NOT_SENT(3));
});

rowTest("4 and 30p typed, refused, a trade leaves 2: Try again says only the price was saved", [5], async (r) => {
  r.site.update = "refused";
  await r.press("Type 4");
  await r.press("Type 30p");
  await r.press("Save");
  r.site.update = "taken";
  await r.trade(3);
  await r.press("Try again");
  assert.match(r.text(), /done: Price saved/);
});

rowTest("7 typed over a hidden 5, the answer lost but it is up, Show, then a trade sells 2: the 7 doesn't come back at 5", [5, { visible: false }], async (r) => {
  r.site.update = "answer lost";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  await r.press("Show");
  assert.equal(r.here().quantity, 7);
  await r.trade(2);
  assert.match(r.text(), /\[5 at 25p, typed none\]/);
  await r.press("Save");
  assert.deepEqual(r.site.sent, [{ quantity: 7 }, { visible: true }]);
});

rowTest("7 typed over 5, refused, a trade leaves 3 and the listing is back at 5: the 7 doesn't come back", [5], async (r) => {
  r.site.update = "refused";
  await r.press("Type 7");
  await r.press("Save");
  r.site.update = "taken";
  await r.trade(2);
  assert.match(r.text(), /\[3 at 25p, typed none\]/);
  r.site.change({ quantity: 5 });
  await r.read();
  assert.match(r.text(), /\[5 at 25p, typed none\]/);
  await r.press("Try again");
  await r.press("Save");
  assert.deepEqual(sentCounts(r), [7]);
});

// ------------------------------------------------------------------ "anyway" counts once, for what it was given for

const UNCHECKED = [5, { held: null, fullMode: true }] as [number, Parameters<typeof row>[1]];
const UNREAD = [5, { whole: false }] as [number, Parameters<typeof row>[1]];
/** 4 typed over 5 and saved, the answer lost; warframe.market answers again after it. `up`: the 4 is up. */
async function fourLost(r: Row, up = true) {
  r.site.update = up ? "answer lost" : "never came";
  await r.press("Type 4");
  await r.press("Save");
  r.site.update = "taken";
  assert.deepEqual(sentCounts(r), [4]);
}

rowTest('"List 6 anyway" sent nothing, then 7 typed and Try again: it asks for the 7', UNCHECKED, async (r) => {
  await fourLost(r);
  await r.press("Type 6");
  await r.press("Save");
  await r.press("List 6 anyway");
  assert.match(r.text(), /Nothing sent: /);
  await r.press("Type 7");
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4]);
  await r.press("List 7 anyway");
  assert.deepEqual(sentCounts(r), [4, 7]);
});

rowTest('"List 6 anyway" and the read failed, then 7 typed and Try again: it asks for the 7', UNCHECKED, async (r) => {
  await fourLost(r, false);
  await r.press("Type 6");
  await r.press("Save");
  r.site.readFails = true;
  await r.press("List 6 anyway");
  assert.match(r.text(), /your listings couldn't be read/);
  r.site.readFails = false;
  await r.press("Type 7");
  await r.press("Try again");
  assert.deepEqual(sentCounts(r), [4]);
  assert.ok(r.button("List 7 anyway"), r.text());
});

// The row takes no typing while it works (ordersSaveAsPressed.test.ts): the answer stays with its number.
rowTest('7 typed while the read after "List 6 anyway" is running is not taken: the 6 answered for goes, and nothing asks for a 7', UNCHECKED, async (r) => {
  await fourLost(r, false);
  await r.press("Type 6");
  await r.press("Save");
  r.site.onRead = () => {
    r.site.onRead = null;
    r.click("Type 7");
  };
  await r.press("List 6 anyway");
  assert.deepEqual(sentCounts(r), [4, 6]);
  assert.equal(r.here().quantity, 6);
  assert.equal(r.button("List 7 anyway"), undefined, r.text());
  assert.match(r.text(), /done: Saved/);
});

rowTest('"List 6 anyway" and the read finds the listing as it was: the answer still counts, once', UNCHECKED, async (r) => {
  await fourLost(r, false);
  await r.press("Type 6");
  await r.press("Save");
  await r.press("List 6 anyway");
  assert.deepEqual(sentCounts(r), [4, 6]);
  assert.match(r.text(), /done: Saved/);
});

rowTest('settings not read: "Save 6 at 25p anyway" sent nothing, then 20p typed and Try again: it asks for the 20p', UNREAD, async (r) => {
  await fourLost(r);
  await r.press("Type 6");
  await r.press("Save");
  await r.press("Save 6 at 25p anyway");
  assert.match(r.text(), /Nothing sent: /);
  await r.press("Type 20p");
  await r.press("Try again");
  assert.deepEqual(r.site.sent, [{ quantity: 4 }]);
  await r.press("Save 20p anyway");
  assert.deepEqual(r.site.sent, [{ quantity: 4 }, { platinum: 20 }]);
});

rowTest('settings not read: "Save 30p anyway" and the read failed, then 20p typed and Try again: it asks for the 20p', UNREAD, async (r) => {
  r.site.update = "never came";
  await r.press("Type 30p");
  await r.press("Save");
  await r.press("Save 30p anyway");
  r.site.update = "taken";
  r.site.readFails = true;
  await r.press("Save");
  await r.press("Save 30p anyway");
  assert.match(r.text(), /your listings couldn't be read/);
  r.site.readFails = false;
  await r.press("Type 20p");
  await r.press("Try again");
  assert.deepEqual(r.site.sent, [{ platinum: 30 }]);
  assert.ok(r.button("Save 20p anyway"), r.text());
});

rowTest('settings not read: "Show it anyway" at 25p and the read failed, at 15p since: Try again asks', [2, { visible: false, whole: false }], async (r) => {
  r.site.update = "never came";
  await r.press("Show");
  await r.press("Show it anyway");
  r.site.update = "taken";
  r.site.readFails = true;
  await r.press("Show");
  await r.press("Show it anyway");
  assert.match(r.text(), /your listings couldn't be read/);
  r.site.readFails = false;
  r.site.change({ platinum: 15 });
  await r.press("Try again");
  assert.equal(r.site.sent.length, 1);
  assert.equal(r.site.mine[0].visible, false);
  assert.ok(r.button("Show it anyway"), r.text());
});

rowTest('settings not read: "Show it anyway" at 25p, and the read before it finds 15p: it asks again', [2, { visible: false, whole: false }], async (r) => {
  r.site.update = "never came";
  await r.press("Show");
  await r.press("Show it anyway");
  r.site.update = "taken";
  r.site.change({ platinum: 15 });
  await r.press("Show");
  await r.press("Show it anyway");
  assert.equal(r.site.sent.length, 1);
  assert.ok(r.button("Show it anyway"), r.text());
});

// ------------------------------------------------------------------ a Mastery Rank read long ago

const OLD_RANK = /Trading Legendary arcanes needs Mastery Rank 11, and yours was 10 when it was last read from the game\./;
/** The listed item is a Legendary arcane, and the saved Mastery Rank is 10, on `platform`. */
async function underRank(r: Row, platform: "pc" | "xbox", f: () => Promise<void>) {
  const { tags } = item;
  item.tags = ["arcane_enhancement", "legendary"];
  Object.assign(mkt, { masteryRank: 10, rules: { ...mkt.rules!, platform } });
  try {
    await f();
  } finally {
    item.tags = tags;
    mkt.masteryRank = null;
  }
}

rowTest("a Legendary arcane's listing shown again under a rank that may be old: the row warns first, and the answer sends it", [2, { held: null, visible: false }], (r) =>
  underRank(r, "pc", async () => {
    await r.press("Show");
    assert.deepEqual(r.site.sent, [], "asked first");
    assert.match(r.text(), OLD_RANK);
    await r.press("Show it anyway");
    assert.deepEqual(r.site.sent, [{ visible: true }]);
  }),
);

rowTest("on a console the row says nothing of the rank and sends at once", [2, { held: null, visible: false }], (r) =>
  underRank(r, "xbox", async () => {
    await r.press("Show");
    assert.deepEqual(r.site.sent, [{ visible: true }], r.text());
    assert.doesNotMatch(r.text(), /Mastery Rank/);
  }),
);

// The copies were counted, in a read too old to vouch for the rank: the question is about the rank alone.
rowTest("asked for the rank alone, the row doesn't say that what you keep couldn't be checked: shown again", [2, { minutes: 5 * 60, visible: false }], (r) =>
  underRank(r, "pc", async () => {
    await r.press("Show");
    assert.match(r.text(), OLD_RANK);
    const { group, tips } = r.asked();
    assert.match(group ?? "", OLD_RANK, "the question is read out by its reason");
    assert.deepEqual(tips, { "Show it anyway": "Make it visible to buyers as it is (2 at 25p)", "Keep it hidden": "Nothing is sent: it stays hidden" });
    await r.press("Show it anyway");
    assert.deepEqual(r.site.sent, [{ visible: true }]);
  }),
);

rowTest("asked for the rank alone, the row doesn't say that what you keep couldn't be checked: raised", [2, { minutes: 5 * 60 }], (r) =>
  underRank(r, "pc", async () => {
    await r.press("Type 3");
    await r.press("Save");
    assert.deepEqual(r.site.sent, [], "asked first");
    const { group, tips } = r.asked();
    assert.match(group ?? "", OLD_RANK);
    assert.deepEqual(tips, { "List 3 anyway": "Raise it to 3 on warframe.market", "Keep 2": "Nothing is sent: it stays at 2" });
    await r.press("List 3 anyway");
    assert.deepEqual(r.site.sent, [{ quantity: 3 }]);
  }),
);

rowTest("asked before the first inventory read, the row is still read out by that reason", [2, { held: null, visible: false, fullMode: true }], async (r) => {
  await r.press("Show");
  assert.equal(r.asked().group, KEEP_UNCHECKED_WARNING);
});

// The inventory read passes 3 hours while the row's question about the unread settings stands: the
// rank refused until then, so the question said nothing of it.
/** Runs `f` with a clock it can move on by some minutes. */
async function onClock(f: (later: (minutes: number) => void) => Promise<void>) {
  const real = Date.now;
  try {
    await f((minutes) => (Date.now = () => real() + minutes * 60_000));
  } finally {
    Date.now = real;
  }
}
const ALMOST_OLD = { whole: false, minutes: 2 * 60 + 58 };

for (const [what, visible, ask, answer, sent] of [
  ["shown again", false, ["Show"], "Show it anyway", { visible: true }],
  ["raised", true, ["Type 3", "Save"], "Save 3 at 25p anyway", { quantity: 3 }],
] as const)
  rowTest(`the read passes 3 hours with the question open, ${what}: the answer sends nothing and the rank is said, the next one sends`, [2, { ...ALMOST_OLD, visible }], (r) =>
    underRank(r, "pc", () =>
      onClock(async (later) => {
        for (const b of ask) await r.press(b);
        assert.match(r.text(), /couldn't read your saved settings/);
        assert.doesNotMatch(r.text(), /Mastery Rank/, "the read still counts");
        later(5);
        await r.press(answer);
        assert.deepEqual(r.site.sent, [], "nothing goes before the rank was on screen");
        assert.match(r.text(), OLD_RANK);
        assert.match(r.text(), /couldn't read your saved settings/);
        await r.press(answer);
        assert.deepEqual(r.site.sent, [sent]);
        assert.match(r.text(), visible ? /done: Saved/ : /done: Shown/);
      }),
    ),
  );

rowTest("the read passes 3 hours while the listing is read again after the answer: asked again too", [2, { ...ALMOST_OLD, visible: false }], (r) =>
  underRank(r, "pc", () =>
    onClock(async (later) => {
      r.site.update = "never came";
      await r.press("Type 30p");
      await r.press("Save");
      await r.press("Save 30p anyway");
      r.site.update = "taken";
      await r.press("Show");
      r.site.onRead = () => later(5);
      await r.press("Show it anyway");
      assert.deepEqual(r.site.sent, [{ platinum: 30 }]);
      assert.match(r.text(), OLD_RANK);
      await r.press("Show it anyway");
      assert.deepEqual(r.site.sent, [{ platinum: 30 }, { visible: true }]);
    }),
  ),
);

rowTest("the read passes 3 hours with a new price's question open: no rank is asked about, and the answer sends", [2, ALMOST_OLD], (r) =>
  underRank(r, "pc", () =>
    onClock(async (later) => {
      await r.press("Type 30p");
      await r.press("Save");
      later(5);
      await r.press("Save 30p anyway");
      assert.deepEqual(r.site.sent, [{ platinum: 30 }]);
    }),
  ),
);
