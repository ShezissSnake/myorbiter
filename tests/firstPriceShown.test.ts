// Browse market with no price list loaded (a PC where TennoScope brought no prices): an item opened
// there shows its live best buyer and cheapest seller itself, the two figures the buy order form
// shows, and says the daily prices aren't loaded rather than that it has no recent price or sales.
// With a price list loaded, or on a console, the page is as it was and reads no order book.
// The page is mounted as the app mounts it (tabs/Market.svelte on the stand-in DOM) and its cards
// are clicked. Every market call is replaced: nothing reaches warframe.market. Items, prices and
// players are made up.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";
import { market } from "../src/lib/backend";
import type { BookOrder, MarketItem } from "../src/lib/core/market";
import type { Bundle, PriceFile } from "../src/lib/core/types";

const PAGE = new URL("../src/lib/tabs/Market.svelte", import.meta.url).href;
const HARNESS = new URL("./firstPriceShown.virtual.svelte", import.meta.url).href;
registerHooks(
  clientComponentHooks({
    [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import Market from "${PAGE}";
  let { model }: { model: any } = $props();
</script>
<Market {model} />
`,
  }),
);
const { document, HTMLElement } = await import("./support/dom");
// What the page's selects, hover cards, sheet and card grid use, which the stand-in DOM leaves out.
const data = new WeakMap<object, Record<string, string>>();
Object.defineProperty(HTMLElement.prototype, "dataset", {
  get(this: object) {
    if (!data.has(this)) data.set(this, {});
    return data.get(this);
  },
});
Object.defineProperty(HTMLElement.prototype, "options", {
  get(this: Element) {
    return this.findAll((e) => e.localName === "option");
  },
});
Object.assign(HTMLElement.prototype, {
  animate: () => ({ cancel() {}, currentTime: 0, onfinish: null }),
  matches: () => false,
  closest: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
});
Object.assign(document, { documentElement: new HTMLElement("html") });
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { MutationObserver: Watcher, ResizeObserver: Watcher, IntersectionObserver: Watcher, HTMLMediaElement: class {} });
globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");

const BLADE: MarketItem = { id: "blade", slug: "example_prime_blade", gameRef: "/Example/Blade", name: "Example Prime Blade", maxRank: null, subtypes: null, tags: ["prime", "component"] };
const MOD: MarketItem = { id: "mod", slug: "example_mod", gameRef: "/Example/Mod", name: "Example Mod", maxRank: 10, subtypes: null, tags: ["mod", "rare"] };
const RELIC: MarketItem = { id: "relic", slug: "lith_x1_relic", gameRef: "/Example/Relic", name: "Lith X1 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic", "lith"] };

let n = 0;
const who = (extra: Partial<BookOrder["user"]> = {}): BookOrder["user"] => ({ id: `u${++n}`, ingameName: `ExamplePlayer${n}`, status: "ingame", platform: "pc", crossplay: true, ...extra });
const offer = (type: "buy" | "sell", platinum: number, extra: Partial<BookOrder> = {}, user: Partial<BookOrder["user"]> = {}): BookOrder => ({ id: `o${++n}`, type, platinum, quantity: 1, rank: null, subtype: null, visible: true, user: who(user), ...extra });

/** The blade's order book: 108 is the best buyer and 169 the cheapest seller a PC player can trade with now. */
const BLADE_BOOK = [
  offer("buy", 108),
  offer("buy", 90, {}, { status: "online" }),
  offer("buy", 120, {}, { status: "offline" }),
  offer("buy", 115, {}, { platform: "switch" }),
  offer("buy", 130, { visible: false }),
  offer("sell", 169, {}, { status: "online" }),
  offer("sell", 200),
  offer("sell", 150, {}, { status: "offline" }),
  offer("sell", 140, {}, { platform: "xbox", crossplay: false }),
  offer("sell", 160, { visible: false }),
];

/** No price list loaded, as three files can say it: none, an empty one, one with an empty table. */
const NO_LIST: [string, PriceFile | null][] = [["no price file", null], ["an empty price file", {}], ["a price file with no prices", { prices: {} }]];
const LOADED: PriceFile = { prices: { "Example Prime Blade": 40 }, trade_rate: { "Example Prime Blade": [2, 20, "2026-12-21"], "Example Mod": [0.5, 20, "2026-12-21"] }, dump_date: "2026-12-21" };
const modelOf = (prices: PriceFile | null) => buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices } as unknown as Bundle);

/** Order books by slug, as warframe.market would answer; a function answers when it likes, or throws. */
let books: Record<string, BookOrder[] | (() => Promise<BookOrder[]>)> = {};
/** Every order book asked for, in order. */
let asked: string[] = [];
const real = { ...market };

beforeEach(() => {
  Object.assign(market, real);
  books = { [BLADE.slug]: BLADE_BOOK };
  asked = [];
  market.book = (async (slug: string) => {
    asked.push(slug);
    const b = books[slug] ?? [];
    return typeof b === "function" ? b() : b;
  }) as never;
  market.history = (async () => []) as never;
  mkt.items = [BLADE, MOD, RELIC];
  mkt.books = {};
  mkt.account = null;
  mkt.platform = "pc";
  mkt.closeBuy();
});

/** Browse market mounted on `prices`: `open` clicks the card of an item and gives the page's words after it. */
async function page(prices: PriceFile | null, run: (p: { text: () => Promise<string>; open: (name: string) => Promise<string> }) => Promise<void>) {
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model: modelOf(prices) } });
  const text = async () => {
    await settle();
    flush();
    await settle();
    flush();
    return target.textContent.replace(/\s+/g, " ");
  };
  try {
    await text();
    await run({
      text,
      open: async (name) => {
        const card = target.findAll((e) => e.localName === "article" && e.textContent.includes(name))[0];
        assert.ok(card, `${name} has a card`);
        card.click();
        return text();
      },
    });
  } finally {
    unmount(handle);
    target.remove();
  }
}

test("no price list, on a PC: an item opened in Browse market shows its live best buyer and cheapest seller", async () => {
  for (const [what, prices] of NO_LIST) {
    mkt.books = {};
    asked = [];
    await page(prices, async ({ open }) => {
      const text = await open("Example Prime Blade");
      assert.match(text, /Best buyer 108\b/, what);
      assert.match(text, /Cheapest seller 169\b/, what);
      assert.deepEqual(asked, [BLADE.slug], `${what}: one read of its order book`);
    });
  }
});

test("they are the two figures the buy order form shows, and the form reads no second order book for them", async () => {
  await page(null, async ({ open }) => {
    const text = await open("Example Prime Blade");
    await mkt.startBuy("Example Prime Blade", { unique: BLADE.gameRef });
    assert.deepEqual([mkt.buyDraft?.topBuy, mkt.buyDraft?.cheapestSell], [108, 169]);
    assert.match(text, /Best buyer 108 Cheapest seller 169\b/);
    assert.deepEqual(asked, [BLADE.slug]);
  });
});

test("no price list, on a PC: the item says the daily prices aren't loaded, not that it has no recent price", async () => {
  for (const [what, prices] of NO_LIST) {
    mkt.books = {};
    await page(prices, async ({ open }) => {
      const text = await open("Example Prime Blade");
      assert.match(text, /Prime parts · daily prices not loaded · sales not known/, what);
      assert.doesNotMatch(text, /no recent price/i, what);
    });
  }
});

// This one held before an opened item showed its live price: with no trade counts read,
// core/browse.ts says "Sales not known" and Sold weekly holds nothing back. It stays here so the
// page is checked whole, cards and opened items, for the words a missing price list must not bring.
test("no price list: Browse market never says there were no recent sales, or that anything sells too rarely", async () => {
  for (const [what, prices] of NO_LIST) {
    mkt.books = {};
    await page(prices, async ({ text, open }) => {
      const seen = [await text(), await open("Example Prime Blade"), await open("Example Mod"), await open("Lith X1 Relic")].join(" ");
      assert.match(seen, /Shown 3 /, `${what}: Sold weekly hides nothing`);
      assert.match(seen, /Sales not known/, what);
      assert.doesNotMatch(seen, /no recent sales|none sold so far|sold rarely|too rarely|too few sales|less than once a week|may not be real|still being gathered/i, what);
    });
  }
});

test("a mod's are the unranked copies', a relic's the intact ones', and the item says which", async () => {
  books[MOD.slug] = [offer("buy", 5, { rank: 0 }), offer("sell", 9, { rank: 0 }), offer("buy", 60, { rank: 10 }), offer("sell", 80, { rank: 10 }), offer("sell", 8)];
  books[RELIC.slug] = [offer("sell", 3, { subtype: "intact" }), offer("sell", 2), offer("sell", 1, { subtype: "radiant" }), offer("buy", 8, { subtype: "radiant" })];
  await page(null, async ({ open }) => {
    const mod = await open("Example Mod");
    assert.match(mod, /unranked: Best buyer 5 Cheapest seller 8\b/);
    const relic = await open("Lith X1 Relic");
    assert.match(relic, /intact: Best buyer – Cheapest seller 2\b/);
    const part = await open("Example Prime Blade");
    assert.match(part, /Live on warframe\.market: Best buyer 108 Cheapest seller 169\b/);
  });
});

test("an order book that can't be read, or with nobody to trade with, is said as that, with no figure", async () => {
  books[BLADE.slug] = async () => {
    throw new Error("warframe.market is unreachable");
  };
  books[MOD.slug] = [offer("sell", 4, { rank: 0 }, { status: "offline" })];
  await page(null, async ({ open }) => {
    const failed = await open("Example Prime Blade");
    assert.match(failed, /Couldn't read its order book from warframe\.market/);
    assert.doesNotMatch(failed, /Best buyer|Cheapest seller/);
    const empty = await open("Example Mod");
    assert.match(empty, /Nobody is buying or selling it right now/);
    assert.doesNotMatch(empty, /Best buyer|Cheapest seller|Couldn't read/);
  });
});

test("another item opened while the first one's order book is still being read shows its own figures, never the first one's", async () => {
  let release: (b: BookOrder[]) => void = () => {};
  books[BLADE.slug] = () => new Promise<BookOrder[]>((r) => (release = r));
  books[MOD.slug] = [offer("buy", 5, { rank: 0 }), offer("sell", 9, { rank: 0 })];
  await page(null, async ({ text, open }) => {
    assert.match(await open("Example Prime Blade"), /Reading its order book…/);
    assert.match(await open("Example Mod"), /Best buyer 5 Cheapest seller 9\b/);
    release(BLADE_BOOK);
    const after = await text();
    assert.match(after, /Best buyer 5 Cheapest seller 9\b/);
    assert.doesNotMatch(after, /108|169/);
  });
});

test("with a price list loaded nothing changes: no order book is read for an opened item, and its line is the one it was", async () => {
  await page(LOADED, async ({ open }) => {
    const priced = await open("Example Prime Blade");
    assert.match(priced, /Prime parts · daily price 40p · 2 sold\/day/);
    // One the list has no price for: still "no recent price", as before.
    const unpriced = await open("Example Mod");
    assert.match(unpriced, /Mods · no recent price · ~4 sold\/week/);
    assert.doesNotMatch(priced + unpriced, /Best buyer|Cheapest seller|order book|not loaded/);
    assert.deepEqual(asked, []);
  });
});

test("on a console nothing changes: no order book is read for an opened item", async () => {
  mkt.platform = "xbox";
  await page(null, async ({ open }) => {
    const text = await open("Example Prime Blade");
    assert.match(text, /Prime parts · no recent price · sales not known/);
    assert.doesNotMatch(text, /Best buyer|Cheapest seller|order book|not loaded/);
    assert.deepEqual(asked, []);
  });
});
