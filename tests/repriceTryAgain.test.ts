// Reprice and its Try again on Orders, at a start whose saved settings couldn't be read (a damaged
// file moved aside). With a new price to send, a press asks first. With none left, because the one
// listing that failed has no order book yet, Try again reads the books again and sends nothing; the
// question never opens later without a press.
//
// The part of Orders.svelte behind its two buttons, the question and the Try again line are taken
// from the page's own source and mounted in a small component, on the stand-in DOM of support/dom.ts.
// The store is the real one; every warframe.market call is replaced, and the settings are made up.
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
const HARNESS = new URL("./repriceTryAgain.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { settingsNotRead } from "${src("backend")}";
  import { isPaused } from "${src("core/market")}";
  import { unreadRepriceWords } from "${src("core/bulk")}";
  import { mkt } from "${src("marketStore.svelte")}";
  import { Job, JobError } from "${src("job.svelte")}";
  let { model, settings }: { model: any; settings: any } = $props();
  const refocus = (..._: unknown[]) => {};
  const focusIt = (_: unknown) => {};
  const orders = $derived(mkt.orders);
  const plans = $derived(new Map(orders.map((o) => [o.id, mkt.planFor(model, settings, o)])));
  const held = $derived.by(() => (void settings, settingsNotRead()));
${piece("  const pending = $derived(", "\n")}
${piece("  const checkJob = new Job();", "  const passCount = ")}
</script>
<button type="button" disabled={!!mkt.busy || !pending} onclick={pressReprice}>Reprice {pending}</button>
${piece("      {#if askReprice && held", "      <!-- The repricer's settings fold")}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { market, loadSettings, settingsNotRead } = await import("../src/lib/backend");
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { default: Buttons, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { document } = await import("./support/dom");

const item = (id: string, name: string): MarketItem => ({ id, slug: `example_${id}`, gameRef: `/Example/Mods/${name}`, name: `Example ${name}`, maxRank: 5, subtypes: null, tags: ["mod"] });
const items = [item("alpha", "Alpha"), item("bravo", "Bravo")];
const listed = (id: string, itemId: string): MyOrder => ({ id, itemId, type: "sell", platinum: 25, quantity: 1, rank: 0, subtype: null, visible: true, updatedAt: null });
const seller = (i: number) => ({ id: `b${i}`, type: "sell", platinum: 20, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } });

const textOf = (n: Element): string => (n as unknown as { textContent: string }).textContent;
function buttons(n: Element, out: Element[] = []): Element[] {
  if (n.localName === "button") out.push(n);
  for (const c of n.children) buttons(c as Element, out);
  return out;
}

test("Try again with no new price left to send reads the books again, sends nothing, and asks only once pressed again", async () => {
  const settings = (await loadSettings()).market;
  assert.equal(settingsNotRead(), "damaged");
  const model = buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: items.map((x) => ({ item_id: x.gameRef, name: x.name, category: "mod", quantity: 5, mastered: false, image_name: null, rank: null, max_rank: null })),
    catalog: items.map((x) => ({ uniqueName: x.gameRef, name: x.name, category: "Mods", maxRank: 5 })),
    relics: [],
    prices: { prices: Object.fromEntries(items.map((x) => [x.name, 20])), trade_rate: Object.fromEntries(items.map((x) => [x.name, [5, 0, ""]])) },
  } as never);
  const mine = [listed("a", "alpha"), listed("b", "bravo")];
  const writes: string[] = [];
  let reads: string[] = [];
  /** The second listing's order book can't be read while this is on. */
  let down = true;
  market.items = async () => items;
  market.myOrders = async () => mine.map((o) => ({ ...o }));
  market.book = (async (slug: string) => {
    reads.push(slug);
    if (down && slug === "example_bravo") throw new Error("warframe.market rejected the request: 502 Bad Gateway");
    return [0, 1, 2].map(seller);
  }) as never;
  market.update = (async (id: string, c: { platinum?: number }) => {
    writes.push(`update ${id} ${c.platinum}`);
    Object.assign(mine.find((o) => o.id === id)!, c);
  }) as never;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  mkt.rules = settings;

  const target = document.createElement("div") as unknown as Element;
  document.body.appendChild(target as never);
  // The first check: one new price to send, and one book that couldn't be read.
  await mkt.reprice(model, settings, false);
  const app = mount(Buttons, { target, props: { model, settings } });
  flush();
  const button = (label: string) => buttons(target).find((b) => textOf(b).trim() === label);
  const press = async (label: string) => {
    const b = button(label);
    assert.ok(b, `${label} is on the page: ${textOf(target)}`);
    b.dispatchEvent({ type: "click" } as never);
    // Until the pass it started, if any, is over.
    for (let i = 0; i < 400; i++) {
      await new Promise((r) => setTimeout(r, 5));
      flush();
      if (i > 2 && !mkt.busy) return;
    }
    assert.fail("the pass never ended");
  };
  try {
    await press("Reprice 1");
    assert.deepEqual(writes, [], "it asks first");
    await press("Reprice anyway");
    assert.deepEqual(writes.splice(0), ["update a 20"]);
    assert.match(textOf(target), /1 listing couldn't be repriced; 1 was/);
    assert.ok(button("Reprice 0"), "nothing is left to send");

    reads = [];
    await press("Try again");
    assert.ok(reads.includes("example_bravo"), "the book that failed is read again");
    assert.deepEqual(writes, []);
    assert.match(textOf(target), /1 order book couldn't be read/, "and says it failed again");

    // The timer's check reads it at last: a new price shows, and no question opens by itself.
    down = false;
    await mkt.reprice(model, settings, false, true);
    flush();
    assert.ok(button("Reprice 1"), textOf(target));
    assert.equal(button("Reprice anyway"), undefined, "no question without a press");
    await press("Reprice 1");
    assert.ok(button("Reprice anyway"), "a press asks");
    assert.deepEqual(writes, []);
    await press("Reprice anyway");
    assert.deepEqual(writes, ["update b 20"]);
  } finally {
    unmount(app);
    target.remove();
  }
});
