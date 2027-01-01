// The listing form drawn as the page draws it (ListDialog.svelte mounted on the stand-in DOM):
// added to a listing already up, the box starts at that listing's price, and a price typed over it
// makes the button and the line above say that every copy changes. Every market call is replaced.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const FORM = new URL("../src/lib/ui/ListDialog.svelte", import.meta.url).href;
const HARNESS = new URL("./listForm.virtual.svelte", import.meta.url).href;
registerHooks(
  clientComponentHooks({
    [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import ListDialog from "${FORM}";
  let { model }: { model: any } = $props();
</script>
<ListDialog {model} go={() => {}} />
`,
  }),
);
const { document, HTMLElement } = await import("./support/dom");
// What the dialog's shade, hover card and opening motion use, which the stand-in DOM leaves out.
const data = new WeakMap<object, Record<string, string>>();
Object.defineProperty(HTMLElement.prototype, "dataset", {
  get(this: object) {
    if (!data.has(this)) data.set(this, {});
    return data.get(this);
  },
});
Object.assign(HTMLElement.prototype, { animate: () => ({ cancel() {}, currentTime: 0, onfinish: null }) });
Object.assign(document, { documentElement: new HTMLElement("html") });
// What Svelte asks of a box that listens for the wheel: whether it is a media element.
Object.assign(globalThis, { HTMLMediaElement: class {} });
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { h, mkt, order, seller, settings, T0 } = await import("./support/pass");
const { loadSettings, market } = await import("../src/lib/backend");
const { buildModel } = await import("../src/lib/core/model");

test("adding to a listing: the box starts at its price; another price says it sets every copy", async () => {
  h.mine = [order(40, "a", { quantity: 3 })];
  h.book = [seller(55), seller(55)];
  mkt.items = [h.it];
  mkt.books = {};
  const s = settings({});
  mkt.rules = s;
  // No inventory read: nothing is counted.
  const model = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: {} } } as never);
  await mkt.refresh(s);
  await mkt.startListing(model, "It");
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model } });
  const drawn = async () => {
    await settle();
    flush();
    return target.textContent.replace(/\s+/g, " ");
  };
  try {
    let text = await drawn();
    assert.equal(mkt.draft!.platinum, 40);
    assert.match(text, /Add to your listing \(3 at 40p\) instead of making a second one(?!:)/);
    assert.match(text, /Add 1 at 40p/);
    mkt.draft!.platinum = 55;
    text = await drawn();
    assert.match(text, /instead of making a second one: sets all 4 copies to 55p/);
    assert.match(text, /Add 1, all 4 at 55p/);
    // On its own instead: the order book's price, until one is typed.
    mkt.draft!.platinum = 40;
    mkt.draft!.addToExisting = false;
    text = await drawn();
    assert.equal(mkt.draft!.platinum, 55);
    assert.match(text, /Sell 1 at 55p/);
  } finally {
    unmount(handle);
    target.remove();
  }
});

test("a set the item data doesn't know: the form says it can't tell, and still lets it go", async () => {
  h.mine = [];
  h.book = [seller(55), seller(55)];
  const set = { ...h.it, id: "newset", slug: "unheard_set", name: "Unheard Set", gameRef: "/Lotus/Weapons/Example/Unheard", maxRank: null, subtypes: null, tags: ["set", "weapon"] };
  mkt.items = [set];
  mkt.books = {};
  mkt.orders = [];
  mkt.rules = settings({});
  const held = { item_id: "/Lotus/Weapons/Example/Sample", name: "Sample", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null };
  const model = buildModel({ observed_at: Math.floor(Date.now() / 1000) - 60, inventory: [held], catalog: [{ uniqueName: held.item_id, name: "Sample", category: "Primary", masterable: true }], relics: [], prices: { prices: {} } } as never);
  await mkt.refresh(mkt.rules);
  await mkt.startListing(model, "Unheard Set");
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model } });
  try {
    await settle();
    flush();
    const text = target.textContent.replace(/\s+/g, " ");
    assert.match(text, /MyOrbiter can.t work out what to keep of this set/);
    assert.match(text, /Sell 1 at 55p/);
    assert.doesNotMatch(text, /You can spare/);
  } finally {
    unmount(handle);
    target.remove();
    mkt.closeDraft();
  }
});

test("a Mastery Rank read long ago: the form warns that it can't tell, and still lets it go; a console is told nothing", async () => {
  h.mine = [];
  h.book = [seller(55), seller(55)];
  const veiled = { ...h.it, id: "veiled", slug: "rifle_riven_mod_(veiled)", name: "Rifle Riven Mod (Veiled)", gameRef: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", maxRank: null, subtypes: null, tags: ["mod", "riven_mod"] };
  mkt.items = [veiled];
  mkt.books = {};
  mkt.orders = [];
  mkt.masteryRank = 7;
  // No inventory read: the rank saved is from an older one.
  const model = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: {} } } as never);
  const drawnOn = async (platform: "pc" | "xbox") => {
    mkt.rules = settings({}, { platform });
    await mkt.refresh(mkt.rules);
    await mkt.startListing(model, "Rifle Riven Mod (Veiled)");
    const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
    const handle = mount(Wrapper, { target, props: { model } });
    try {
      await settle();
      flush();
      return target.textContent.replace(/\s+/g, " ");
    } finally {
      unmount(handle);
      target.remove();
      mkt.closeDraft();
    }
  };
  try {
    const text = await drawnOn("pc");
    assert.match(text, /Trading rivens needs Mastery Rank 8, and yours was 7 when it was last read from the game\. Without a recent, whole inventory read MyOrbiter can.t tell whether you have ranked up since: go ahead only if you have reached Mastery Rank 8\./);
    assert.match(text, /Sell 1 at 55p/);
    assert.doesNotMatch(await drawnOn("xbox"), /Mastery Rank/);
  } finally {
    mkt.masteryRank = null;
  }
});

/**
 * The form for one of two veiled rivens held, at 40p, drawn with a Mastery Rank of 5 read `minutes`
 * before now. `click` presses the button of that label; `made` is what was put up.
 */
async function veiledForm(minutes: number, f: (form: { text: () => Promise<string>; click: (label: string) => Promise<void>; enter: () => Promise<void>; made: unknown[] }) => Promise<void>) {
  const veiled = { ...h.it, id: "veiled", slug: "rifle_riven_mod_(veiled)", name: "Rifle Riven Mod (Veiled)", maxRank: null, subtypes: null, tags: ["mod", "riven_mod"] };
  h.it = veiled;
  h.book = [seller(40), seller(40)];
  mkt.items = [veiled];
  mkt.books = {};
  mkt.masteryRank = 5;
  mkt.draftError = null;
  mkt.draftDone = null;
  mkt.rules = settings({}, { platform: "pc", sellable: { veiledRivens: true, relicsWorthSelling: false, saveForSets: false } });
  const made: unknown[] = [];
  market.create = (async (c: unknown) => {
    made.push(c);
    return order(40, "new");
  }) as never;
  const model = buildModel({
    observed_at: Math.floor(T0 / 1000) - minutes * 60,
    inventory: [
      { item_id: "/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod", name: "Rifle Riven Mod", category: "mod", quantity: 2, mastered: false, image_name: null, rank: null, max_rank: null },
      { item_id: "/W/Example", name: "Example Weapon", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
    ],
    catalog: [{ uniqueName: "/W/Example", name: "Example Weapon", category: "Primary", masterable: true }],
    relics: [],
    prices: { prices: {}, trade_rate: {} },
  } as never);
  await mkt.refresh(mkt.rules);
  await mkt.startListing(model, veiled.name, { quantity: 1 });
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model } });
  const all = (n: Element): Element[] => [n, ...n.children.flatMap((c) => all(c as Element))];
  const text = async () => {
    await settle();
    flush();
    return target.textContent.replace(/\s+/g, " ");
  };
  try {
    await text();
    await f({
      text,
      made,
      async click(label) {
        const b = all(target).find((n) => n.localName === "button" && n.textContent.replace(/\s+/g, " ").includes(label));
        assert.ok(b, `${label} is in the form: ${await text()}`);
        b.dispatchEvent({ type: "click" } as never);
        await text();
      },
      async enter() {
        const box = all(target).find((n) => n.localName === "input" && n.getAttribute("class")?.includes("price"));
        assert.ok(box, "the price box is in the form");
        box.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {} } as never);
        await text();
      },
    });
  } finally {
    unmount(handle);
    target.remove();
    mkt.closeDraft();
    mkt.masteryRank = null;
  }
}
const VEILED_WARN = /Trading rivens needs Mastery Rank 8, and yours was 5 when it was last read from the game\./;

for (const by of ["the button", "Enter"] as const)
  test(`a form open as the inventory read passes 3 hours: a press by ${by} says the rank may be old and sends nothing, and the next one sends`, async () => {
    await veiledForm(2 * 60 + 59, async (form) => {
      const press = () => (by === "Enter" ? form.enter() : form.click("Sell 1 at 40p"));
      assert.doesNotMatch(await form.text(), VEILED_WARN, "the read still counts");
      await press();
      assert.match(await form.text(), /Mastery Rank 8, and yours is 5/, "so a press is refused");
      h.now = T0 + 3 * 60_000;
      await press();
      assert.deepEqual(form.made, [], "nothing goes up before the line was on screen");
      const held = await form.text();
      assert.match(held, VEILED_WARN);
      assert.doesNotMatch(held, /yours is 5/, "the refusal from before is gone");
      await press();
      assert.equal(form.made.length, 1, mkt.draftError ?? "");
    });
  });

test("a form opened with a read past 3 hours has the line from the start: one press sends", async () => {
  await veiledForm(3 * 60 + 2, async (form) => {
    assert.match(await form.text(), VEILED_WARN);
    await form.click("Sell 1 at 40p");
    assert.equal(form.made.length, 1, mkt.draftError ?? "");
  });
});

test("saved settings not read: an answer given as the read passes 3 hours is held for the line too, and the question stays", async () => {
  const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
  const before = win.__TAURI_INTERNALS__;
  let whole = false;
  win.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string) => (cmd !== "load_settings" ? null : whole ? { settings: { schema: 2 }, page: 1, fresh: false } : { settings: null, page: 1, fresh: false, movedAside: "settings.json.broken-1793814960" }),
  };
  try {
    await loadSettings();
    await veiledForm(2 * 60 + 59, async (form) => {
      await form.click("Sell 1 at 40p");
      h.now = T0 + 3 * 60_000;
      await form.click("Sell 1 at 40p anyway");
      assert.deepEqual(form.made, []);
      assert.match(await form.text(), VEILED_WARN);
      await form.click("Sell 1 at 40p anyway");
      assert.equal(form.made.length, 1, mkt.draftError ?? "");
    });
  } finally {
    whole = true;
    await loadSettings();
    win.__TAURI_INTERNALS__ = before;
  }
});
