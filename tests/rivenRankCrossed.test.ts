// A riven's Sell form open while the last inventory read passes 3 hours: the saved Mastery Rank
// stops counting between two ticks of the page's minute clock. A press then says so first and sends
// nothing; the next one sends.
//
// Sell's own part of Rivens.svelte is taken from the page's source and mounted in a small component
// on the stand-in DOM of support/dom.ts, with its clock standing still. The market store is the
// real one; the auction isn't sent, only noted.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Element } from "./support/dom";
import { clientComponentHooks } from "./support/client-component-hooks";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;

const page = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");
/** Rivens.svelte's text from `start` up to the first `end` after it. */
function piece(start: string, end: string): string {
  const from = page.indexOf(start);
  const to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, `Rivens.svelte has ${start.trim()}`);
  return page.slice(from, to);
}
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href;
const HARNESS = new URL("./rivenRankCrossed.virtual.svelte", import.meta.url).href;
registerHooks(
  clientComponentHooks({
    [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { mkt } from "${src("marketStore.svelte")}";
  import { rivenDoubt, rivenShort } from "${src("core/tradeRules")}";
  import { errorText } from "${src("core/errorText")}";
  let { model, settings, sent, unread }: { model: any; settings: any; sent: any[]; unread: () => boolean } = $props();
  const r: any = { id: "riven" };
  const meta: any = {};
  const mine: any[] = [];
  const samePlatform = (_: string) => true;
  const rollKey = (_: any) => "roll";
  const auctionItemFor = (..._: any[]) => ({ item: {} }) as any;
  const othersLike = (..._: any[]) => [];
  const settingsNotRead = () => (unread() ? "damaged" : null);
  const whileShownEvery = (..._: any[]) => undefined;
  // As the store does (rivenStore.svelte.ts › sell): refused under a rank it is held to.
  const rivens = {
    sell: async (...a: any[]) => {
      const short = rivenShort(a[6].masteryRank);
      if (short) throw new Error(short);
      sent.push({ buyout: a[1], masteryRank: a[6].masteryRank });
    },
  };
${piece("  let sell = $state<", "  let reprice = $state<")}
  openSell(r, 40);
</script>
{#if sell[r.id]}
  {#if oldRank}<p>{oldRank}</p>{/if}
  <button type="button" onclick={() => list(r)}>Sell it</button>
  {#if sell[r.id].error}<p>{sell[r.id].error}</p>{/if}
  {#if sell[r.id].ask}<button type="button" onclick={() => list(r, true)}>Sell it anyway</button>{/if}
{/if}
`,
  }),
);
const { document } = await import("./support/dom");
const { default: Form, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { defaultMarketSettings } = await import("../src/lib/backend");

const T0 = Date.parse("2026-11-08T12:00:00Z");
const WARN = /Trading rivens needs Mastery Rank 8, and yours was 7 when it was last read from the game\./;
/** The form at 40p for a riven, with a rank of 7 from a whole read `minutes` before T0, on PC. */
async function form(minutes: number, unread: boolean, f: (o: { sent: { buyout: number; masteryRank: number | null }[]; text: () => string; press: (label: string) => Promise<void>; at: (t: number) => void }) => Promise<void>) {
  const realNow = Date.now;
  const rules = mkt.rules;
  let now = T0;
  Date.now = () => now;
  mkt.rules = defaultMarketSettings();
  const model = buildModel({
    observed_at: T0 / 1000 - minutes * 60,
    inventory: [{ item_id: "/W/Example", name: "Example Weapon", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null }],
    catalog: [{ uniqueName: "/W/Example", name: "Example Weapon", category: "Primary", masterable: true }],
    relics: [],
    prices: { prices: {}, trade_rate: {} },
  } as never);
  const sent: { buyout: number; masteryRank: number | null }[] = [];
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const app = mount(Form, { target, props: { model, settings: { market: mkt.rules, game: { masteryRank: 7 } }, sent, unread: () => unread } });
  flush();
  try {
    await f({
      sent,
      text: () => target.textContent,
      at: (t) => (now = t),
      async press(label) {
        const b = target.children.find((n) => (n as Element).localName === "button" && (n as Element).textContent.trim() === label) as Element | undefined;
        assert.ok(b, `${label} is in the form: ${target.textContent}`);
        b.dispatchEvent({ type: "click" } as never);
        await settle();
        flush();
      },
    });
  } finally {
    unmount(app);
    target.remove();
    mkt.rules = rules;
    Date.now = realNow;
  }
}

test("a riven's form open as the read passes 3 hours: the first press says the rank may be old and sends nothing, the next one sends", async () => {
  await form(2 * 60 + 59, false, async ({ sent, text, press, at }) => {
    assert.doesNotMatch(text(), WARN);
    await press("Sell it");
    assert.match(text(), /yours is 7/, "the read still counts, so a press is refused");
    at(T0 + 90_000);
    await press("Sell it");
    assert.deepEqual(sent, [], "nothing goes up before the line was on screen");
    assert.match(text(), WARN);
    assert.doesNotMatch(text(), /yours is 7/, "the refusal from before is gone");
    await press("Sell it");
    assert.deepEqual(sent, [{ buyout: 40, masteryRank: null }]);
  });
});

test("while the read counts, a press is refused for the rank; with an old one the line is there from the start, and one press sends", async () => {
  await form(60, false, async ({ sent, text, press }) => {
    await press("Sell it");
    assert.deepEqual(sent, []);
    assert.match(text(), /trading rivens needs Mastery Rank 8, and yours is 7/);
    assert.doesNotMatch(text(), WARN);
  });
  await form(5 * 60, false, async ({ sent, text, press }) => {
    assert.match(text(), WARN);
    await press("Sell it");
    assert.deepEqual(sent, [{ buyout: 40, masteryRank: null }]);
  });
});

test("saved settings not read: an answer given as the read passes 3 hours is held for the line too, and the question stays", async () => {
  await form(2 * 60 + 59, true, async ({ sent, text, press, at }) => {
    await press("Sell it");
    at(T0 + 90_000);
    await press("Sell it anyway");
    assert.deepEqual(sent, []);
    assert.match(text(), WARN);
    await press("Sell it anyway");
    assert.deepEqual(sent, [{ buyout: 40, masteryRank: null }]);
  });
});
