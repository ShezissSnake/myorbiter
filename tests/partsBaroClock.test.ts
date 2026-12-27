// Prime parts, left open: Baro's countdown goes on counting, says he is here once he has arrived and
// nothing of him once he has left, with no new read of the world. The page is mounted as the app
// mounts it, on the stand-in DOM, and the time is moved on.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const PARTS = new URL("../src/lib/tabs/Parts.svelte", import.meta.url).href;
const HARNESS = new URL("./partsBaroClock.virtual.svelte", import.meta.url).href;
registerHooks(
  clientComponentHooks({
    [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import Parts from "${PARTS}";
  let { model, advice, sell }: any = $props();
  let kept = $state(advice);
</script>
<Parts {model} bind:advice={kept} {sell} />
`,
  }),
);
const { document, HTMLElement } = await import("./support/dom");
Object.assign(HTMLElement.prototype, { animate: () => ({ cancel() {}, currentTime: 0, onfinish: null }) });
Object.assign(document, { documentElement: new HTMLElement("html") });
// What the page's parts and Svelte's select binding use, which the stand-in DOM leaves out.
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
Object.assign(globalThis, { MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } } });
(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: () => null, setItem() {} };
const { default: Page, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { buildModel } = await import("../src/lib/core/model");
const { defaultAdvice, loadSettings } = await import("../src/lib/backend");
const { setShownPage } = await import("../src/lib/pane.svelte");

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 25, 13, 30);

test("Baro's countdown on Prime parts counts on by itself: before, during and after his visit", async () => {
  const settings = await loadSettings();
  setShownPage(() => "parts");
  mock.timers.enable({ apis: ["Date", "setInterval"], now: T0 });
  const baro = { activation: new Date(T0 + 30 * MIN).toISOString(), expiry: new Date(T0 + 90 * MIN).toISOString(), location: "Example Relay (Earth)" };
  const model = buildModel({ observed_at: T0 / 1000, inventory: [], catalog: [], relics: [], prices: { prices: {} } } as never, { fissures: null, resurgence: null, resurgenceExpiry: null, baro });
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Page, { target, props: { model, advice: { ...defaultAdvice }, sell: settings.market.sellable } });
  /** What the page says of Baro, in the figure's note and over Ducats for less. */
  const said = () => target.textContent.match(/Baro (?:is here|arrives)[^a-z]*(?:: |· )?(?:leaves )?(?:in )?(?:\d+ h )?\d* ?min|Baro's schedule unavailable/g);
  try {
    await settle();
    flush();
    assert.deepEqual(said(), ["Baro arrives in 30 min", "Baro arrives in 30 min"]);
    mock.timers.tick(10 * MIN);
    flush();
    assert.deepEqual(said(), ["Baro arrives in 20 min", "Baro arrives in 20 min"]);
    mock.timers.tick(25 * MIN);
    flush();
    assert.deepEqual(said(), ["Baro is here · leaves in 55 min", "Baro is here: leaves in 55 min"]);
    // Gone, before the world state drops his visit.
    mock.timers.tick(56 * MIN);
    flush();
    assert.deepEqual(said(), ["Baro's schedule unavailable"]);
  } finally {
    unmount(handle);
    target.remove();
    mock.timers.reset();
  }
});
