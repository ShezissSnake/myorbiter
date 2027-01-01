// New listing on Orders with no inventory read on a PC: it finds items in warframe.market's own
// list, says that how many the player holds can't be checked, and sends nothing before the form's own
// button is pressed. With an inventory read it still finds only what is held.
//
// The search is taken from Orders.svelte's own source and mounted with the real listing form on the
// stand-in DOM of support/dom.ts. The store is the real one; every warframe.market call is replaced,
// and the items, prices and player are made up.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { MarketItem } from "../src/lib/core/market";
import type { Element } from "./support/dom";
import { clientComponentHooks } from "./support/client-component-hooks";

globalThis.fetch = (() => {
  throw new Error("test: no network");
}) as never;
/** What the app answers: the saved settings, read whole, and nothing else. */
(globalThis as unknown as { window: Record<string, unknown> }).window.__TAURI_INTERNALS__ = {
  invoke: async (cmd: string) => (cmd === "load_settings" ? { settings: { schema: 2 }, page: 1, fresh: false } : null),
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
const HARNESS = new URL("./newListingNoInventory.virtual.svelte", import.meta.url).href;
registerHooks(
  clientComponentHooks({
    [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import { holdings } from "${src("core/market")}";
  import { noInventoryRead } from "${src("core/listGuard")}";
  import { saveForSets, spareOf } from "${src("core/views")}";
  import { usedOf, usedTag } from "${src("core/usedCopy")}";
  import { drops } from "${src("drops.svelte")}";
  import { mkt } from "${src("marketStore.svelte")}";
  import Named from "${src("ui/Named.svelte")}";
  import Icon from "${src("ui/Icon.svelte")}";
  import HelpMark from "${src("ui/HelpMark.svelte")}";
  import ListDialog from "${src("ui/ListDialog.svelte")}";
  let { model, settings, advice, console = false }: { model: any; settings: any; advice: any; console?: boolean } = $props();
  const whileShown = (_: string, f: () => any) => f;
  let search = $state("");
${piece("  // New listing: anything tradable you hold", "  // What you hold of each listing (as of")}
</script>
${piece('      <section class="newlisting"', "</section>")}</section>
<ListDialog {model} go={() => {}} market={settings} />
`,
  }),
);
const { document, HTMLElement } = await import("./support/dom");
// What the dialog's shade and opening motion use, which the stand-in DOM leaves out.
const data = new WeakMap<object, Record<string, string>>();
Object.defineProperty(HTMLElement.prototype, "dataset", {
  get(this: object) {
    if (!data.has(this)) data.set(this, {});
    return data.get(this);
  },
});
Object.assign(HTMLElement.prototype, { animate: () => ({ cancel() {}, currentTime: 0, onfinish: null }) });
Object.assign(document, { documentElement: new HTMLElement("html") });
Object.assign(globalThis, { HTMLMediaElement: class {}, MutationObserver: class { observe() {} disconnect() {} } });
// And what its Rank and Variant lists use: a select's options, and the one picked.
const picked = new WeakMap<object, unknown>();
Object.defineProperties(HTMLElement.prototype, {
  options: { get(this: Element) { return this.findAll((e) => e.localName === "option"); } },
  selected: { set(this: Element, on: boolean) { if (on) picked.set(this.parentNode!, this); } },
  querySelector: { value(this: Element, q: string) { return q === ":checked" ? (picked.get(this) ?? null) : null; } },
});
const { default: NewListing, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { defaultAdvice, defaultMarketSettings, emptyBundle, loadSettings, market } = await import("../src/lib/backend");
const { mkt } = await import("../src/lib/marketStore.svelte");
const { nextStep } = await import("../src/lib/nextStep.svelte");
const { buildModel } = await import("../src/lib/core/model");
const { guardListing } = await import("../src/lib/core/listGuard");
// The saved settings read once, as at a start: without that the form asks first for its own reason.
await loadSettings();

const item = (id: string, name: string): MarketItem => ({ id, slug: `example_${id}`, gameRef: `/Example/Misc/${id}`, name, maxRank: null, subtypes: null, tags: ["misc"] });
const ALPHA = item("alpha", "Example Alpha");
const BRAVO = item("bravo", "Example Bravo");
/** One sold by variant and one by rank. */
const RELIC: MarketItem = { ...item("relic", "Sample E1 Relic"), subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] };
const MOD: MarketItem = { ...item("mod", "Sample Mod"), maxRank: 5, tags: ["mod"] };
const ITEMS = [ALPHA, BRAVO, RELIC, MOD];
const catalog = [ALPHA, BRAVO].map((it) => ({ uniqueName: it.gameRef, name: it.name, category: "Misc" }));
const weapon = { uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true };
const held = (item_id: string, name: string, category: string, quantity: number, mastered = false) => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });

type State = { name: string; bundle: unknown; fullMode: boolean | null; without: "console" | "mac" | null };
/** The three places a PC has no inventory for good: each as the app holds it. */
const NEVER: State[] = [
  { name: "overlay only", bundle: { ...emptyBundle(), catalog }, fullMode: false, without: null },
  { name: "TennoScope missing", bundle: emptyBundle(), fullMode: null, without: null },
  { name: "macOS", bundle: emptyBundle(), fullMode: null, without: "mac" },
];
const BEFORE_FIRST: State = { name: "Full mode, before its first read", bundle: { ...emptyBundle(), catalog }, fullMode: true, without: null };
const READ: State = {
  name: "read",
  bundle: { observed_at: Math.floor(Date.now() / 1000) - 60, inventory: [held(ALPHA.gameRef!, ALPHA.name, "misc", 9), held(weapon.uniqueName, weapon.name, "weapon", 1, true)], catalog: [...catalog, weapon], relics: [], prices: null },
  fullMode: true,
  without: null,
};

/** The search and the form over a stand-in warframe.market, in `state`. */
async function open(state: State, { console = false, listed = [] as unknown[] } = {}) {
  const writes: string[] = [];
  const mine: unknown[] = [...listed];
  market.items = async () => ITEMS;
  market.myOrders = (async () => [...mine]) as never;
  market.book = (async () => []) as never;
  market.create = (async (c: { itemId: string; platinum: number; quantity: number; rank: number | null; subtype: string | null }) => {
    writes.push(`create ${c.itemId} ${c.quantity}x${c.platinum}`);
    mine.push({ id: "made", type: "sell", visible: true, updatedAt: null, ...c });
    return { id: "made" };
  }) as never;
  for (const call of ["update", "remove", "close"] as const) (market as unknown as Record<string, unknown>)[call] = async () => void writes.push(call);
  const settings = { ...defaultMarketSettings(), minPrice: 1, minShare: 0 };
  const model = buildModel(state.bundle as never);
  nextStep.without = state.without;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  Object.assign(mkt, { items: ITEMS, orders: [], books: {}, rules: settings, model, fullMode: state.fullMode, error: null, draft: null, draftError: null, draftDone: null });
  await mkt.refresh(settings);
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const app = mount(NewListing, { target, props: { model, settings, advice: defaultAdvice(), console } });
  const drawn = async () => {
    await settle();
    flush();
    return target.textContent.replace(/\s+/g, " ").trim();
  };
  /** Draws until `done`, as what a press starts ends by itself. */
  const until = async (what: string, done: () => boolean) => {
    for (let i = 0; i < 400; i++) {
      const text = await drawn();
      if (done()) return text;
      await new Promise((r) => setTimeout(r, 2));
    }
    assert.fail(`${what} never came: ${await drawn()}`);
  };
  await drawn();
  const input = target.findAll((e) => e.localName === "input")[0] as Element & { value: string };
  const picks = () => target.findAll((e) => e.localName === "button" && e.classList.contains("pick"));
  return {
    model, writes, drawn, until, input, picks,
    hint: () => target.findAll((e) => e.classList.contains("hint")).map((e) => e.textContent.replace(/\s+/g, " ").trim()).join(" "),
    async type(text: string) {
      input.value = text;
      input.dispatchEvent({ type: "input" });
      await drawn();
      return picks().map((b) => b.textContent.replace(/\s+/g, " ").trim());
    },
    /** Picks `label` in the form's Rank or Variant list, as the player does. */
    async choose(label: string) {
      const option = target.findAll((e) => e.localName === "option" && e.textContent.trim() === label)[0];
      assert.ok(option, `the form offers ${label}`);
      (option as unknown as { selected: boolean }).selected = true;
      option.parentNode!.dispatchEvent({ type: "change" });
      return drawn();
    },
    send: () => target.findAll((e) => e.localName === "button" && /^Sell \d/.test(e.textContent.trim()))[0],
    close() {
      unmount(app);
      target.remove();
      mkt.closeDraft();
      nextStep.without = null;
    },
  };
}

const CANT_CHECK = /No inventory has been read, so MyOrbiter can't check how many you hold/;

for (const state of NEVER)
  test(`${state.name}: New listing finds an item by name, says the count can't be checked, and sends only at the form's press`, async () => {
    const p = await open(state);
    try {
      const before = { hint: p.hint(), placeholder: p.input.getAttribute("placeholder") };
      const rows = await p.type("example al");
      assert.equal(rows.length, 1, "found, though nothing says it is held");
      assert.match(before.hint, CANT_CHECK);
      assert.equal(before.placeholder, "Find anything to sell…");
      assert.match(rows[0], /^Example Alpha\b.*how many you hold isn't known$/);
      assert.deepEqual(p.writes, [], "typing sends nothing");

      p.picks()[0].click();
      const form = await p.until("the form", () => !!p.send());
      assert.equal(mkt.draft?.itemId, "alpha");
      assert.doesNotMatch(form, /You can spare/, "no count is made up");
      mkt.draft!.platinum = 20;
      await p.drawn();
      assert.deepEqual(p.writes, [], "picking and pricing send nothing");

      p.send().click();
      await p.until("the listing", () => !!mkt.draftDone);
      assert.deepEqual(p.writes, ["create alpha 1x20"], "one press, one listing");

      // Nothing MyOrbiter lists by itself goes up without an inventory.
      const own = guardListing({ model: p.model, index: mkt.index, fullMode: state.fullMode }, { item: ALPHA, rank: null, subtype: null, quantity: 1, platinum: 20, manual: false });
      assert.equal(own.ok, false);
    } finally {
      p.close();
    }
  });

test("Full mode before its first read: New listing finds it too, and the form warns before the press", async () => {
  const p = await open(BEFORE_FIRST);
  try {
    assert.match(p.hint(), CANT_CHECK);
    assert.equal((await p.type("bravo")).length, 1);
    p.picks()[0].click();
    assert.match(await p.until("the form", () => !!p.send()), /hasn't read your inventory yet, so it can't check what you keep/);
    assert.deepEqual(p.writes, []);
  } finally {
    p.close();
  }
});

/** What the form says of a count, made up when none was read. */
const COUNTED = /You can spare|the \d+ you can spare|You hold|keeps back/;

for (const state of [...NEVER, BEFORE_FIRST, { ...NEVER[1], name: "a console", without: "console" } as State])
  for (const [it, label, key] of [[RELIC, "radiant", { rank: null, subtype: "radiant" }], [MOD, "5 (max)", { rank: 5, subtype: null }]] as const)
    test(`${state.name}: another ${it.maxRank == null ? "variant" : "rank"} picked in the form is no more counted than the first`, async () => {
      const p = await open(state, { console: state.without === "console" });
      try {
        await p.type(it.name);
        p.picks()[0].click();
        await p.until("the form", () => !!p.send());
        assert.equal(mkt.draft?.quantity, 1);
        const form = await p.choose(label);
        assert.deepEqual({ rank: mkt.draft?.rank, subtype: mkt.draft?.subtype }, key);
        assert.equal(mkt.draft?.quantity, 1, "not the 0 of none held");
        assert.equal(mkt.draft?.available, null, "still not known");
        assert.doesNotMatch(form, COUNTED);

        Object.assign(mkt.draft!, { quantity: 2, platinum: 20 });
        assert.doesNotMatch(await p.drawn(), COUNTED, "nor for the quantity typed");
        assert.deepEqual(p.writes, [], "nothing is sent before the press");
        p.send().click();
        await p.until("the listing", () => !!mkt.draftDone);
        assert.deepEqual(p.writes, [`create ${it.id} 2x20`]);
      } finally {
        p.close();
      }
    });

test("a variant picked that is listed already: the form still takes copies to add, and doesn't say all to spare is listed", async () => {
  const p = await open(NEVER[0], { listed: [{ id: "up", type: "sell", visible: true, updatedAt: null, itemId: RELIC.id, platinum: 15, quantity: 3, rank: null, subtype: "radiant" }] });
  try {
    await p.type(RELIC.name);
    p.picks()[0].click();
    await p.until("the form", () => !!p.send());
    const form = await p.choose("radiant");
    assert.equal(mkt.draft?.quantity, 1);
    assert.match(form, /\bAdd\b/);
    assert.doesNotMatch(form, /is listed already/);
    assert.doesNotMatch(form, COUNTED);
  } finally {
    p.close();
  }
});

test("the first inventory read lands with the form open: another variant picked is counted from it", async () => {
  const p = await open(BEFORE_FIRST);
  try {
    await p.type(RELIC.name);
    p.picks()[0].click();
    await p.until("the form", () => !!p.send());
    const now = Math.floor(Date.now() / 1000);
    const late = buildModel({ ...emptyBundle(), observed_at: now, inventory: [held(`${RELIC.gameRef}Platinum`, RELIC.name, "relic", 4)], catalog } as never);
    mkt.model = late;
    const spare = (subtype: string) => mkt.spareNow(late, RELIC, null, subtype)?.spare;
    assert.ok(spare("radiant")! > 0, "some to spare by the read");
    await p.choose("radiant");
    assert.equal(mkt.draft?.available, spare("radiant"), "what the read holds, not the none of the form's opening");
    await p.choose("flawless");
    assert.equal(mkt.draft?.available, 0, "none held by the read");
  } finally {
    p.close();
  }
});

test("with an inventory read, New listing still finds only what is held", async () => {
  const p = await open(READ);
  try {
    assert.doesNotMatch(p.hint(), CANT_CHECK);
    assert.equal(p.input.getAttribute("placeholder"), "Find something you own…");
    const rows = await p.type("example");
    assert.equal(rows.length, 1);
    assert.match(rows[0], /^Example Alpha\b.*(of 9|you hold 9)/);
  } finally {
    p.close();
  }
});

test("on a console New listing is as it was: anything, with no word on an inventory", async () => {
  const p = await open({ ...NEVER[1], without: "console" }, { console: true });
  try {
    assert.match(p.hint(), /^Type a name, pick it, then set how many you have to sell and the price\./);
    assert.doesNotMatch(p.hint(), CANT_CHECK);
    const rows = await p.type("example");
    assert.equal(rows.length, 2);
    for (const r of rows) assert.doesNotMatch(r, /hold/);
  } finally {
    p.close();
  }
});

test("the Guide and the help say what New listing finds with no inventory read", () => {
  const guide = readFileSync(new URL("../src/lib/tabs/Guide.svelte", import.meta.url), "utf8");
  assert.doesNotMatch(guide, /it finds nothing before the first inventory read/);
  assert.match(guide, /New listing finds what you hold \(on a console, or with no inventory read, anything warframe\.market trades/);
  const help = readFileSync(new URL("../src/lib/help/trade.ts", import.meta.url), "utf8");
  assert.match(help, /Type something you hold \(on a console or with no inventory, anything\) and pick it/);
});
