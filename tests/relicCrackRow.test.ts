// Orders' row and line for a relic worth more opened than it sells for: Will set says it is better
// opened, and the line under the row gives both figures and a button that takes it down. The parts of
// Orders.svelte behind them are taken from the page's own source and mounted in a small component on
// the stand-in DOM of support/dom.ts, over the real store's own plan. The account, the relic and every
// price are made up, and every warframe.market call is replaced.
import "./support/dom";
import { flush } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { h, mkt, order, seller, settings } from "./support/pass";
import type { Element } from "./support/dom";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { MarketItem } from "../src/lib/core/market";
import { buildModel } from "../src/lib/core/model";

const page = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
/** Orders.svelte's text from `start` up to the first `end` after it. */
function piece(start: string, end: string): string {
  const from = page.indexOf(start);
  const to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, `Orders.svelte has ${start.trim()}`);
  return page.slice(from, to);
}
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href;
const HARNESS = new URL("./relicCrackRow.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { aboveCrack, isPaused } from "${src("core/market")}";
  import { minimumForItem } from "${src("core/bulk")}";
  import { crackAdvice, crackFigures, leansWords } from "${src("core/crackWords")}";
  import { followedAsks, goesFor, usualPrice } from "${src("core/farTooLow")}";
  import { asksWhy, unchangedWhy } from "${src("core/willSet")}";
  import { mkt } from "${src("marketStore.svelte")}";
  import P from "${src("ui/P.svelte")}";
  let { model, settings, held }: { model: any; settings: any; held: number | null } = $props();
  let removing = $state<string | null>(null);
  const rowFree = (_: string) => true;
${piece("  const fromSales = ", "\n")}
${piece("  /** The listing's minimum price (Sell spares)", "  function overHeld(o: MyOrder)")}
</script>
{#each mkt.orders as o (o.id)}
  {@const it = mkt.item(o.itemId)}
  {@const p = mkt.planFor(model, settings, o)}
  {@const shown = o.visible}
  {@const paused = isPaused(settings.paused, o)}
  {@const have = held}
  {@const usual = usualPrice(model, it, o, p?.competitor.askLevel ?? null)}
${piece('              {#if p?.change && !paused && shown}<span class="target"', "            </td>")}
${piece("          {#if shown && !paused && betterOpened(", "          {#if askSold?.id === o.id}")}
{/each}
{#if removing}(asks to remove {removing}){/if}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));
const { default: Row, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { document } = await import("./support/dom");

const relic: MarketItem = { id: "z9", slug: "neo_z9_relic", gameRef: null, name: "Neo Z9 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] };
const PART = "Example Prime Systems Blueprint";
const model = (asked = false, intact = 5, unknown = false) => {
  const rewards = (rare: number) => [{ name: PART, rarity: "Rare", chance: rare }, { name: "1200X Kuva", rarity: "Common", chance: 100 - rare }];
  return buildModel({
    observed_at: h.now / 1000 - 60,
    inventory: [],
    catalog: [{ uniqueName: "/Example/ExamplePrime", name: "Example Prime", category: "Warframes", masterable: true, isPrime: true, components: [{ uniqueName: "/Example/Systems", name: "Systems", ducats: 45, itemCount: 1 }] }],
    relics: [
      { uniqueName: "/Relic/Z9Intact", name: "Neo Z9 Intact", vaulted: false, rewards: rewards(2) },
      { uniqueName: "/Relic/Z9Radiant", name: "Neo Z9 Radiant", vaulted: false, rewards: rewards(10) },
    ],
    prices: { prices: { [PART]: 436.2, ...(unknown ? {} : { "Neo Z9 Relic": intact, "Neo Z9 Relic (Radiant)": 20 }) }, max_rank_prices: {}, dump_date: "2026-11-08", trade_rate: { "Example Other Part": [4, 9, "2026-11-08"], [PART]: [asked ? 0.1 : 4, 9, asked ? "2026-11-02" : "2026-11-08"] } },
  } as never);
};
const textOf = (n: Element): string => (n as unknown as { textContent: string }).textContent.replace(/\s+/g, " ").trim();
const buttons = (n: Element): Element[] => [...(n.localName === "button" ? [n] : []), ...n.children.flatMap((c) => buttons(c as Element))];
/** The row and its line, listed at `price`, with sellers at `asks`; `press` clicks the line's button. */
function drawn(price: number, subtype: "intact" | "radiant", squad: number, asks: number, o: { held?: number | null; asked?: boolean; paused?: boolean; press?: boolean; intact?: number; unknown?: boolean; rate?: number } = {}): string {
  const mine = order(price, "a", { itemId: "z9", subtype });
  Object.assign(mkt, { items: [relic], orders: [mine], advice: { platPerDucat: o.rate ?? 0, minPlat: 0, slowBelow: 1, squad }, books: { neo_z9_relic: { at: h.now, orders: o.unknown ? [] : [seller(asks, subtype), seller(asks, subtype), seller(asks + 1, subtype)] } } });
  const s = settings({}, o.paused ? { paused: { [`z9||${subtype}`]: true } } : {});
  mkt.rules = s;
  const target = document.createElement("div") as unknown as Element;
  document.body.appendChild(target as never);
  const app = mount(Row, { target, props: { model: model(o.asked, o.intact, o.unknown), settings: s, held: o.held === undefined ? 5 : o.held } });
  try {
    flush();
    if (o.press) {
      const b = buttons(target).find((x) => textOf(x) === "Take it down");
      assert.ok(b, "the button is drawn");
      (b as unknown as { click(): void }).click();
      flush();
    }
    return textOf(target);
  } finally {
    unmount(app);
    target.remove();
  }
}

for (const [subtype, squad, asks, says] of [
  ["radiant", 4, 20, "Worth about 150p opened in a radshare, sells for about 20p"],
  ["radiant", 1, 20, "Worth about 43.6p opened, sells for about 20p"],
  ["intact", 4, 5, "Worth about 33.9p opened in a radshare, sells for about 5p"],
  ["intact", 1, 5, "Worth about 8.7p opened, sells for about 5p"],
] as const)
  test(`${subtype}, ${squad > 1 ? "in a radshare" : "solo"}: the row says it is better opened, at the market price and at its crack value`, () => {
    for (const price of [asks, 151]) assert.equal(drawn(price, subtype, squad, asks), `better opened ${says}: open it, or take it down. Take it down`);
  });

test("Take it down asks as the row's Remove does", () => {
  assert.match(drawn(151, "radiant", 4, 20, { press: true }), /\(asks to remove a\)$/);
});

test("a relic better opened only at a price nobody paid says what that depends on, and which price is a guess", () => {
  const guess = (counts: string) => `One reward's price is a guess: sellers ask 436.2p for Example Prime Systems Blueprint, but none or too few sold that day, so it counts ${counts}. Take it down`;
  assert.equal(
    drawn(20, "radiant", 4, 20, { asked: true }),
    `depends on a guess Worth about 0p opened in a radshare, sells for about 20p. Which is better depends on what Example Prime Systems Blueprint really sells for. If for little, the relic is better listed than opened. If at what sellers ask, it's worth about 150p opened: open it, or take it down. ${guess("for nothing")}`,
  );
  // Its 45 ducats at 2p each: 90p, 31p opened in a radshare, over the 20p it sells for either way.
  assert.equal(drawn(20, "radiant", 4, 20, { asked: true, rate: 2 }), `better opened Worth about 31p opened in a radshare, sells for about 20p: open it, or take it down. ${guess("at its ducats, 90p at your rate")}`);
});

test("nothing is said under a relic none is held of, one whose Reprice is off, or one that sells for more than a crack", () => {
  assert.doesNotMatch(drawn(20, "radiant", 4, 20, { held: 0 }), /open it/);
  assert.match(drawn(20, "radiant", 4, 20, { held: null }), /open it/, "how many are held isn't known");
  assert.equal(drawn(20, "radiant", 4, 20, { paused: true }), "left alone");
  assert.doesNotMatch(drawn(20, "intact", 1, 20, { intact: 20 }), /opened/);
});

test("nothing known of what it sells for: Will set says there is no market price, never that it is better opened", () => {
  assert.equal(drawn(200, "radiant", 4, 20, { unknown: true }), "no market price");
  assert.equal(drawn(20, "radiant", 4, 20, { unknown: true }), "no market price Worth about 150p opened in a radshare, what it sells for isn't known: open it, or take it down. Take it down", "listed for less than a crack is worth");
});

test("nothing known of what it sells for, and a reward's price a guess: both values, and nothing on which is better", () => {
  const says = drawn(20, "radiant", 4, 20, { unknown: true, asked: true });
  assert.doesNotMatch(says, /better/);
  assert.equal(says, "no market price Worth about 0p opened in a radshare, what it sells for isn't known. With Example Prime Systems Blueprint at what sellers ask, it's worth about 150p opened: open it, or take it down. One reward's price is a guess: sellers ask 436.2p for Example Prime Systems Blueprint, but none or too few sold that day, so it counts for nothing. Take it down");
});
