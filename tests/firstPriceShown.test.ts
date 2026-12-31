// Browse market with no price list loaded (a PC where TennoScope brought no prices): an item opened
// there shows its live best buyer and cheapest seller itself, the two figures the buy order form
// shows, and says the daily prices aren't loaded rather than that it has no recent price or sales.
// With a price list loaded the page is as it was; with one, or on a console, it reads no order book.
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
  let { initial }: { initial: any } = $props();
  let model = $state.raw(initial);
  export const setModel = (m: any) => (model = m);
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
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => { setModel: (m: unknown) => void }; unmount: (c: object) => void };
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { setShownPage } = await import("../src/lib/pane.svelte");
setShownPage(() => "browse");
/** The layout Browse market was left in on this computer: cards, or "list" for the table. */
let layout: "cards" | "list" = "cards";
Object.assign(globalThis, { innerHeight: 800, localStorage: { getItem: (k: string) => (k === "orbiter-layout-market-browse" ? layout : null), setItem() {} } });

const BLADE: MarketItem = { id: "blade", slug: "example_prime_blade", gameRef: "/Example/Blade", name: "Example Prime Blade", maxRank: null, subtypes: null, tags: ["prime", "component"] };
const MOD: MarketItem = { id: "mod", slug: "example_mod", gameRef: "/Example/Mod", name: "Example Mod", maxRank: 10, subtypes: null, tags: ["mod", "rare"] };
const RELIC: MarketItem = { id: "relic", slug: "lith_x1_relic", gameRef: "/Example/Relic", name: "Lith X1 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic", "lith"] };
const SCULPTURE: MarketItem = { id: "sculpture", slug: "ayatan_example_sculpture", gameRef: "/Example/Sculpture", name: "Ayatan Example Sculpture", maxRank: null, subtypes: null, tags: ["ayatan_sculpture"] };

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
/** `blades`: how many Example Prime Blades the inventory read found (none read: null). */
const modelOf = (prices: PriceFile | null, blades: number | null = null) =>
  buildModel({
    observed_at: blades == null ? null : "2026-12-21T12:00:00Z",
    inventory: blades == null ? [] : [{ item_id: BLADE.gameRef, name: BLADE.name, category: "resource", quantity: blades, mastered: false, image_name: null, rank: null, max_rank: null }],
    catalog: [],
    relics: [],
    prices,
  } as unknown as Bundle);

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
  layout = "cards";
});

/** The page's words 25 ms on. */
const later = async (text: () => Promise<string>) => {
  await new Promise((r) => setTimeout(r, 25));
  return text();
};

/** Browse market mounted on `prices`: `open` clicks the card (in the table: the row) of an item and gives the page's words after it; `setModel` hands the page a model built anew; `hover` gives what the first `tag` holding `words` says on hover. */
async function page(prices: PriceFile | null, run: (p: { text: () => Promise<string>; hover: (tag: string, words: string) => string; open: (name: string) => Promise<string>; setModel: (m: unknown) => void }) => Promise<void>) {
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { initial: modelOf(prices) } });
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
      setModel: handle.setModel,
      hover: (tag, words) => target.findAll((e) => e.localName === tag && e.textContent.includes(words))[0]?.getAttribute("title") ?? "",
      open: async (name) => {
        const find = () => target.findAll((e) => e.localName === (layout === "list" ? "tr" : "article") && e.textContent.includes(name))[0];
        // The table draws its rows a moment after the page.
        for (let i = 0; i < 80 && !find(); i++) await later(text);
        const card = find();
        assert.ok(card, `${name} has a card, or a row`);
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

/** The tape's figure and the Sold/day column's heading in the table, with what each says on hover. */
const salesFigures = async (prices: PriceFile | null) => {
  layout = "list";
  let out = { tape: "", tapeTitle: "", heading: "" };
  await page(prices, async ({ text, hover }) => {
    let words = await text();
    for (let i = 0; i < 80 && !hover("th", "Sold/day"); i++) words = await later(text);
    out = { tape: words.match(/1\+ sold\/day (\S+) /)?.[1] ?? "", tapeTitle: hover("span", "1+ sold/day"), heading: hover("th", "Sold/day") };
  });
  return out;
};

test("no price list: the tape has a dash for what sells daily, not 0, and the Sold/day column says sales aren't known", async () => {
  for (const platform of ["pc", "xbox"] as const) {
    mkt.platform = platform;
    for (const [what, prices] of NO_LIST) {
      const { tape, tapeTitle, heading } = await salesFigures(prices);
      assert.equal(tape, "–", `${what}, ${platform}`);
      assert.match(tapeTitle, /not known/, `${what}, ${platform}`);
      assert.match(heading, /not known/, `${what}, ${platform}`);
      assert.doesNotMatch(heading, /hasn't sold lately/, `${what}, ${platform}`);
    }
  }
});

test("with a price list loaded, the tape counts what sells daily and the Sold/day column reads as it did", async () => {
  const { tape, tapeTitle, heading } = await salesFigures(LOADED);
  assert.equal(tape, "1");
  assert.match(tapeTitle, /^1\+ sold\/day: of the \d+ shown, the ones that sell at least once a day/);
  assert.match(heading, /^How many sold a day on warframe\.market lately .*, blank hasn't sold lately\. A relic: only days with three or more sold count/);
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

test("a sculpture's are of filled and empty ones alike, as the buy order form's are, and the item says so", async () => {
  const full = { amberStars: 2, cyanStars: 2 };
  const none = { amberStars: 0, cyanStars: 0 };
  mkt.items = [SCULPTURE, BLADE];
  books[SCULPTURE.slug] = [offer("buy", 14, full), offer("buy", 4, none), offer("sell", 6, none), offer("sell", 16, full)];
  await page(null, async ({ open }) => {
    assert.match(await open(SCULPTURE.name), /Live on warframe\.market, filled or empty: Best buyer 14 Cheapest seller 6\b/);
    await mkt.startBuy(SCULPTURE.name, { unique: SCULPTURE.gameRef });
    assert.deepEqual([mkt.buyDraft?.topBuy, mkt.buyDraft?.cheapestSell], [14, 6]);
    assert.doesNotMatch(await open(BLADE.name), /filled or empty/);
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

test("in the table, an opened row keeps its figures when the model is built again, and reads no second order book", async () => {
  layout = "list";
  const now = Date.now;
  try {
    await page(null, async ({ text, open, setModel }) => {
      assert.match(await open(BLADE.name), /Best buyer 108 Cheapest seller 169\b/);
      // Past the minute an order book is kept for, a second read would go out, and stay unanswered here.
      books[BLADE.slug] = () => new Promise<BookOrder[]>(() => {});
      Date.now = () => now() + 61_000;
      setModel(modelOf(null, 3));
      // The list takes new rows a moment later (ui/Browse.svelte).
      let after = await text();
      for (let i = 0; i < 80 && !/you have 3\b/.test(after); i++) after = await later(text);
      assert.match(after, /you have 3\b/, "the opened row is the new model's");
      assert.match(after, /Best buyer 108 Cheapest seller 169\b/);
      assert.doesNotMatch(after, /Reading its order book/);
      assert.deepEqual(asked, [BLADE.slug]);
    });
  } finally {
    Date.now = now;
  }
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

test("on a console an opened item is as it was: no order book is read for it", async () => {
  mkt.platform = "xbox";
  await page(null, async ({ open }) => {
    const text = await open("Example Prime Blade");
    assert.match(text, /Prime parts · no recent price · sales not known/);
    assert.doesNotMatch(text, /Best buyer|Cheapest seller|order book|not loaded/);
    assert.deepEqual(asked, []);
  });
});
