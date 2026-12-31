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
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { h, mkt, order, seller, settings } = await import("./support/pass");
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
