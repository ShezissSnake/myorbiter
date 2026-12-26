// A sell listing's row on Orders. Its Reprice switch's tooltip says that prices don't change by
// themselves when the saved settings couldn't be read at this start, and only then: how many copies
// are held, none and not known included, has no say in it. And Try again after "List 3 instead"
// was refused never puts back up a listing a trade has lowered to that count or under it since.
//
// The parts of Orders.svelte behind them are taken from the page's own source, the row's own values
// (`{@const …}`) included, and mounted in a small component on the stand-in DOM of support/dom.ts.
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
/** What the app answers when asked for the saved settings: a file read whole, or a damaged one moved aside. */
let readWhole = true;
(globalThis as unknown as { window: Record<string, unknown> }).window.__TAURI_INTERNALS__ = {
  invoke: async (cmd: string) => (cmd !== "load_settings" ? null : readWhole ? { settings: { schema: 2 }, page: 1, fresh: false } : { settings: null, page: 1, fresh: false, movedAside: "settings.json.broken-1793814960" }),
};

const page = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
/** Orders.svelte's text from `start` up to the first `end` after it. */
function piece(start: string, end: string, from = page.indexOf(start)): string {
  const to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, `Orders.svelte has ${start.trim()}`);
  return page.slice(from, to);
}
/** The line under a listing for more than is held: from the `{#if}` around it. */
const shortLine = "<!-- Its own row under the listing";
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href;
const HARNESS = new URL("./ordersRowSettingsHeld.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { settingsNotRead } from "${src("backend")}";
  import { heldFor, isPaused } from "${src("core/market")}";
  import { holdWords, missingPart, twiceListed, usedOf } from "${src("core/usedCopy")}";
  import { mkt } from "${src("marketStore.svelte")}";
  import { RowWork } from "${src("rowWork.svelte")}";
  import Toggle from "${src("ui/Toggle.svelte")}";
  let { model, settings }: { model: any; settings: any } = $props();
  const soldWaits = { pending: {} as Record<string, number> };
  const isShown = (o: any) => o.visible;
  const changeOf = (_: unknown) => null;
  const togglePause = (_: unknown) => {};
  const recordSale = (..._: unknown[]) => {};
  const soldOff = (_: string) => false;
  let removing = $state<string | null>(null);
  const orders = $derived(mkt.orders);
${piece("  const held = $derived.by(", "\n")}
${piece("  function stock(o: MyOrder)", "  // Counted like Home")}
${piece("  function rowError(): string {", "  const REMOVE_ALL_WAITS")}
${piece("  const rowBusy = rowWork.jobs;", "  /** A Sold button can't be pressed")}
${piece("  function lowerTo(o: MyOrder", "  // The buttons above the table.")}
</script>
{#each mkt.orders as o (o.id)}
  {@const it = mkt.item(o.itemId)}
${piece("          {@const shown = isShown(o)}", "          {@const usual = ")}
${piece('            <td class="center c-auto"', '            <td class="center c-shown"')}
  {#if rowBusy.get(o.id).state === "working"}(working){/if}
  {#if rowBusy.get(o.id).state === "failed"}<button type="button" onclick={rowWork.retryOf[o.id]}>Try again</button>{/if}
${piece("{#if", "          {#if charted === o.id && it}", page.lastIndexOf("{#if", page.indexOf(shortLine)))}
{/each}
{#if held}(settings not read){/if}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { market, loadSettings, settingsNotRead } = await import("../src/lib/backend");
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { default: Rows, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { document } = await import("./support/dom");

const item = (id: string, name: string, more: Partial<MarketItem> = {}): MarketItem => ({ id, slug: `example_${id}`, gameRef: `/Example/Mods/${name}`, name: `Example ${name}`, maxRank: 5, subtypes: null, tags: ["mod"], ...more });
const held = item("held", "Held");
const none = item("none", "None");
const unknown = item("unknown", "Unknown", { maxRank: null, subtypes: ["small", "large"], tags: [] });
const items = [held, none, unknown];
const listed = (it: MarketItem, quantity = 1, more: Partial<MyOrder> = {}): MyOrder => ({ id: it.id, itemId: it.id, type: "sell", platinum: 25, quantity, rank: it.maxRank == null ? null : 0, subtype: null, visible: true, updatedAt: null, ...more });
const model = buildModel({
  observed_at: Math.floor(Date.now() / 1000) - 60,
  inventory: [{ item_id: held.gameRef, name: held.name, category: "mod", quantity: 3, mastered: false, image_name: null, rank: null, max_rank: null }],
  catalog: items.map((x) => ({ uniqueName: x.gameRef, name: x.name, category: "Mods", maxRank: 5 })),
  relics: [],
  prices: { prices: {} },
} as never);

const textOf = (n: Element): string => (n as unknown as { textContent: string }).textContent;
function buttons(n: Element, out: Element[] = []): Element[] {
  if (n.localName === "button") out.push(n);
  for (const c of n.children) buttons(c as Element, out);
  return out;
}
/** The rows drawn over `orders`, at a start whose saved settings were read whole or not. */
async function draw(orders: MyOrder[], whole: boolean, auto: boolean, list = items, m = model) {
  readWhole = whole;
  const settings = (await loadSettings()).market;
  assert.equal(settingsNotRead(), whole ? null : "damaged");
  settings.auto = auto;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  Object.assign(mkt, { items: list, orders, rules: settings, model: m });
  const target = document.createElement("div") as unknown as Element;
  document.body.appendChild(target as never);
  const app = mount(Rows, { target, props: { model: m, settings } });
  flush();
  return { target, close: () => (unmount(app), target.remove()) };
}

const NOT_READ = "; MyOrbiter changes no price by itself at this start: your saved settings couldn't be read";
const AUTO_ON = ", and MyOrbiter changes it by itself too, since Apply automatically is on";
const AUTO_OFF = "; MyOrbiter changes it by itself only while Apply automatically is on (it's off)";

for (const [whole, auto, says] of [[true, true, AUTO_ON], [true, false, AUTO_OFF], [false, true, NOT_READ], [false, false, NOT_READ]] as const)
  for (const [it, copies, more] of [[held, "held", {}], [none, "not held", {}], [unknown, "held or not isn't known", { subtype: "large" }]] as const)
    test(`the Reprice switch's tooltip: settings ${whole ? "read" : "not read"}, Apply automatically ${auto ? "on" : "off"}, ${copies}`, async () => {
      const { target, close } = await draw([listed(it, 1, more)], whole, auto);
      try {
        const b = buttons(target).find((x) => x.getAttribute("role") === "switch");
        assert.ok(b, "the switch is drawn");
        assert.equal(b.getAttribute("title"), `On: you change its price with Reprice${says}. Reprice follows the second-cheapest seller online or in game down; a raise goes no higher than the cheapest seller`);
      } finally {
        close();
      }
    });

for (const [now, sends, why] of [
  [5, ["held 3"], "still over it: sent again"],
  [4, ["held 3"], "lowered, still over it: sent"],
  [3, [], "at it already: nothing to send"],
  [2, [], "under it: never raised"],
  [0, [], "sold out: nothing is there to lower"],
] as const)
  test(`"List 3 instead" refused, then a trade leaves ${now} listed, then Try again: ${why}`, async () => {
    let mine = [listed(held, 5)];
    const writes: string[] = [];
    let down = true;
    market.items = async () => items;
    market.myOrders = async () => mine.map((o) => ({ ...o }));
    market.update = (async (id: string, c: { quantity?: number }) => {
      writes.push(`${id} ${c.quantity}`);
      if (down) throw new Error("warframe.market rejected the request: 400 Bad Request");
      mine = mine.map((o) => (o.id === id ? { ...o, ...c } : o));
    }) as never;
    const { target, close } = await draw(mine.map((o) => ({ ...o })), true, false);
    const press = async (label: string) => {
      const b = buttons(target).find((x) => textOf(x).trim() === label);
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
      await press("No: list 3 instead");
      assert.deepEqual(writes.splice(0), ["held 3"], "the press itself is sent");
      const again = buttons(target).find((x) => textOf(x).trim() === "Try again");
      assert.ok(again, "refused: Try again is offered");
      // The trade lowers the listing (or closes it), and Orders reads it.
      mine = now ? mine.map((o) => ({ ...o, quantity: now })) : [];
      mkt.orders = mine.map((o) => ({ ...o }));
      down = false;
      // Pressed just as a listing sold out leaves the page, too: the button as it was.
      if (now) flush();
      again.dispatchEvent({ type: "click" } as never);
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
      flush();
      assert.deepEqual(writes, [...sends]);
      assert.equal(mkt.orders.find((o) => o.id === "held")?.quantity ?? 0, Math.min(now, 3));
      assert.doesNotMatch(textOf(target), /Try again/, "the row is done with it");
    } finally {
      close();
    }
  });

test("a listing of a set with a used weapon in it: the row says which, and asks about no sale", async () => {
  const SHADE = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
  const set = item("set", "Set", { gameRef: SHADE, name: "Prisma Shade Set", maxRank: null, tags: ["sentinel", "set"] });
  const used = buildModel(
    {
      observed_at: Math.floor(Date.now() / 1000) - 60,
      inventory: [{ item_id: SHADE, name: "Prisma Shade", category: "sentinel", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null }],
      catalog: [{ uniqueName: SHADE, name: "Prisma Shade", category: "Sentinels", productCategory: "Sentinels", masterable: true, tradable: true }],
      relics: [],
      prices: { prices: {} },
    } as never,
    undefined, null, null, null, null, [{ type: SHADE, f: 0, p: 0, s: "Sentinels", x: 9 }],
  );
  const { target, close } = await draw([listed(set)], true, false, [set], used);
  try {
    const text = textOf(target).replace(/\s+/g, " ");
    assert.match(text, /! You hold 1 Prisma Shade but it was used · only a never-used copy can be traded/);
    assert.match(text, /Remove listing/);
    assert.doesNotMatch(text, /Sold\?/);
  } finally {
    close();
  }
});

test("2 sets listed with 1 Shade and a used Burst Laser: the used copy is named, and no sale is asked about", async () => {
  const SHADE = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
  const LASER = "/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol";
  const set = item("set", "Set", { gameRef: SHADE, name: "Prisma Shade Set", maxRank: null, tags: ["sentinel", "set"] });
  const row = (item_id: string, name: string, quantity: number) => ({ item_id, name, category: "weapon", quantity, mastered: true, image_name: null, rank: null, max_rank: null });
  const m = buildModel(
    {
      observed_at: Math.floor(Date.now() / 1000) - 60,
      inventory: [row(SHADE, "Prisma Shade", 1), row(LASER, "Prisma Burst Laser", 3)],
      catalog: [
        { uniqueName: SHADE, name: "Prisma Shade", category: "Sentinels", productCategory: "Sentinels", masterable: true, tradable: true },
        { uniqueName: LASER, name: "Prisma Burst Laser", category: "Sentinels", productCategory: "SentinelWeapons", masterable: true, tradable: false },
      ],
      relics: [],
      prices: { prices: {} },
    } as never,
    undefined, null, null, null, null,
    [{ type: SHADE, f: 0, p: 0, s: "Sentinels" }, { type: LASER, f: 0, p: 0, s: "SentinelWeapons", x: 9 }, { type: LASER, f: 0, p: 0, s: "SentinelWeapons" }, { type: LASER, f: 0, p: 0, s: "SentinelWeapons" }],
  );
  const { target, close } = await draw([listed(set, 2)], true, false, [set], m);
  try {
    const text = textOf(target).replace(/\s+/g, " ");
    assert.match(text, /! You hold 1 Prisma Shade, and 3 copies of Prisma Burst Laser but 1 was used/);
    assert.match(text, /List 1 instead/);
    assert.doesNotMatch(text, /Sold\?/);
  } finally {
    close();
  }
});

const SHADE = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
const LASER = "/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol";
const shadeSet = item("set", "Set", { gameRef: SHADE, name: "Prisma Shade Set", maxRank: null, tags: ["sentinel", "set"] });
const shade = item("shade", "Shade", { gameRef: SHADE, name: "Prisma Shade", maxRank: null, tags: ["sentinel"] });
const laser = item("laser", "Laser", { gameRef: LASER, name: "Prisma Burst Laser", maxRank: null, tags: ["weapon"] });
/** `shades` and `lasers` held, the first `used` Shades used. */
const holds = (shades: number, lasers: number, used = 0) =>
  buildModel(
    {
      observed_at: Math.floor(Date.now() / 1000) - 60,
      inventory: ([[SHADE, "Prisma Shade", shades], [LASER, "Prisma Burst Laser", lasers], ["/Lotus/Weapons/Example", "Example Weapon", 1]] as const).filter((r) => r[2]).map(([item_id, name, quantity]) => ({ item_id, name, category: "weapon", quantity, mastered: true, image_name: null, rank: null, max_rank: null })),
      catalog: [
        { uniqueName: SHADE, name: "Prisma Shade", category: "Sentinels", productCategory: "Sentinels", masterable: true, tradable: true },
        { uniqueName: LASER, name: "Prisma Burst Laser", category: "Sentinels", productCategory: "SentinelWeapons", masterable: true, tradable: false },
      ],
      relics: [],
      prices: { prices: {} },
    } as never,
    undefined, null, null, null, null,
    [...Array.from({ length: shades }, (_, i) => ({ type: SHADE, f: 0, p: 0, s: "Sentinels", ...(i < used ? { x: 9 } : {}) })), ...Array.from({ length: lasers }, () => ({ type: LASER, f: 0, p: 0, s: "SentinelWeapons" }))],
  );
async function rowsText(orders: MyOrder[], m: ReturnType<typeof holds>): Promise<string> {
  const { target, close } = await draw(orders, true, false, [shadeSet, shade, laser], m);
  try {
    return textOf(target).replace(/\s+/g, " ");
  } finally {
    close();
  }
}

test("a set listed with one of its two parts not held: the row names it and asks about no sale; with neither held it asks", async () => {
  for (const [s, l, none] of [[1, 0, "Prisma Burst Laser"], [0, 1, "Prisma Shade"], [0, 3, "Prisma Shade"]] as const) {
    const text = await rowsText([listed(shadeSet)], holds(s, l));
    assert.ok(text.includes(`! You hold no ${none}`), text);
    assert.match(text, /Remove listing/);
    assert.doesNotMatch(text, /Sold\?|Yes: log/);
  }
  assert.match(await rowsText([listed(shadeSet)], holds(0, 0)), /! You have none · 1 gone since you listed\. Sold\?/);
  // Both still held, for fewer sets than listed: one may have been sold.
  assert.match(await rowsText([listed(shadeSet, 2)], holds(1, 1)), /! You hold 1 · 1 gone since you listed\. Sold\?/);
});

test("one Shade listed by itself and in its set: both rows say so, and offer no button", async () => {
  const LINE = "! You can hand over 1 Prisma Shade, but 2 are listed: 1 on its own and 1 in your Prisma Shade Set";
  for (const [m, more] of [[holds(1, 1), {}], [holds(1, 1), { visible: false }], [holds(2, 1, 1), {}]] as const) {
    const text = await rowsText([listed(shade), listed(shadeSet, 1, more)], m);
    assert.equal(text.split(LINE).length - 1, 2, text);
    assert.doesNotMatch(text, /Sold\?|Yes: log|Remove listing|instead/);
  }
  // The Burst Laser twice, the Shade once: the set's row and the Burst Laser's.
  assert.equal((await rowsText([listed(laser), listed(shadeSet)], holds(1, 1))).split("but 2 are listed: 1 on its own").length - 1, 2);
  // Enough of each, or only one of the two up: nothing to say.
  for (const [orders, m] of [[[listed(shade), listed(shadeSet)], holds(2, 1)], [[listed(shade), listed(laser)], holds(1, 1)], [[listed(shadeSet)], holds(1, 1)]] as const)
    assert.doesNotMatch(await rowsText([...orders], m), /listed:|!/);
});

test("Sales counts a possible sale only where Orders asks", () => {
  const sales = readFileSync(new URL("../src/lib/tabs/Sales.svelte", import.meta.url), "utf8");
  assert.match(sales, /!usedOf\(model, it\)\?\.used && !missingPart\(model, it\) \? heldFor/);
});
