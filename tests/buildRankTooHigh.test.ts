// What a build's card says of a mod held only above the rank wanted (BuildCard.svelte, ModGrid.svelte),
// mounted on the stand-in DOM of support/dom.ts: a mod can't be ranked down, so it takes another copy,
// and neither the slot nor the line calls it "Not ranked enough".
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import type { Bundle } from "../src/lib/core/types";
import { sanitizeBuilds, tierOf } from "../src/lib/core/builds";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const HARNESS = new URL("./buildRankTooHigh.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import BuildCard from "${new URL("../src/lib/ui/builds/BuildCard.svelte", import.meta.url).href}";
  let props: any = $props();
</script>
<BuildCard {...props} />
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));
const { document, Element: Stand } = await import("./support/dom");
// What the stand-in lacks: the hover card marks its node by `dataset`, and the meters wait to be on screen.
Object.defineProperty(Stand.prototype, "dataset", { configurable: true, get(this: { data_?: object }) { return (this.data_ ??= {}); } });
Object.assign(globalThis, { IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const rhino = demo.catalog.find((c) => c.name === "Rhino Prime" && c.category === "Warframes")!;
const vitality = demo.catalog.find((c) => c.name === "Vitality" && c.category === "Mods")!;

/** The card's words on Vitality, held once at `held` and wanted at rank 7: its slot, its line's mark. */
async function words(held: number): Promise<{ slot: string; mark: string; line: string }> {
  const inventory = [...demo.inventory.filter((r) => r.item_id.split("#")[0] !== vitality.uniqueName), { item_id: `${vitality.uniqueName}#${held}`, name: "Vitality", category: "mod", quantity: 1, mastered: false, image_name: null, rank: held, max_rank: vitality.maxRank ?? null }] as Bundle["inventory"];
  const model = buildModel({ ...demo, inventory });
  const [build] = sanitizeBuilds([{ id: "b1", item: rhino.uniqueName, kind: "warframe", title: "Mine", mods: [{ path: vitality.uniqueName, rank: 7 }, ...Array(7).fill(null)], arcanes: [], shards: [], source: "mine", importedAt: 1 }]);
  const tier = tierOf(build, rhino, model.catalogByUnique);
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model, shown: { build, tier, saved: true }, now: 2, onfav: () => {}, onedit: () => {}, onsave: null, ondelete: null } });
  await settle();
  flush();
  try {
    const cls = (e: Element) => e.className.split(" ");
    const slot = target.findAll((e) => cls(e).includes("slot") && /^Vitality/.test(e.getAttribute("title") ?? ""))[0];
    const line = target.findAll((e) => cls(e).includes("ln") && /Vitality/.test(e.textContent))[0];
    const mark = slot.findAll((e) => cls(e).includes("have"))[0];
    return { slot: slot.getAttribute("title")!, mark: mark?.getAttribute("aria-label") ?? "", line: line?.findAll((e) => cls(e).includes("mk"))[0].getAttribute("title") ?? "" };
  } finally {
    unmount(handle);
    target.remove();
  }
}

test("a mod held only above the rank wanted takes another copy: the slot, its mark and the line say so", async () => {
  const w = await words(10);
  const says = "Ranked too high for this build, so it takes another copy";
  assert.equal(w.slot.split("\n").at(-1), `${says}: yours is rank 10`);
  assert.equal(w.mark, says);
  assert.equal(w.line, says);
});

test("one held below the rank wanted still isn't ranked enough, and one at it is held", async () => {
  const low = await words(5);
  const says = "Not ranked enough, or too few copies";
  assert.deepEqual([low.slot.split("\n").at(-1), low.mark, low.line], [`${says}: yours is rank 5`, says, says]);
  const at = await words(7);
  assert.equal(at.slot.split("\n").at(-1), "You have it");
  assert.equal(at.mark, "", "no mark on one you have");
});

test("a Flawed mod's slot has its own name, and the capacity's reasons stay folded until asked for", async () => {
  // The catalog files the Flawed version under …/Beginner/, with the full mod's name.
  const flawed = { ...vitality, uniqueName: "/Lotus/Upgrades/Mods/Warframe/Beginner/AvatarHealthMaxModBeginner", maxRank: 3 };
  const model = buildModel({ ...demo, catalog: [...demo.catalog, flawed] });
  const [build] = sanitizeBuilds([{ id: "b2", item: rhino.uniqueName, kind: "warframe", title: "Mine", mods: [{ path: flawed.uniqueName }, { path: vitality.uniqueName }, ...Array(6).fill(null)], arcanes: [], shards: [], source: "mine", importedAt: 1 }]);
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model, shown: { build, tier: tierOf(build, rhino, model.catalogByUnique), saved: true }, now: 2, onfav: () => {}, onedit: () => {}, onsave: null, ondelete: null } });
  await settle();
  flush();
  try {
    const has = (e: Element, c: string) => e.className.split(" ").includes(c);
    const slots = target.findAll((e) => has(e, "slot") && /Vitality/.test(e.getAttribute("title") ?? ""));
    assert.deepEqual(slots.map((e) => e.findAll((x) => has(x, "nm"))[0].textContent), ["Flawed Vitality", "Vitality"]);
    assert.match(slots[0].getAttribute("title")!, /^Flawed Vitality/);
    const fold = target.findAll((e) => e.getAttribute("data-fold") === "why")[0];
    assert.equal(fold.getAttribute("aria-expanded"), "false");
    assert.match(fold.textContent, /Capacity \d+\/\d+, no Forma, and why/);
    assert.equal(target.findAll((e) => has(e, "tier")).length, 0, "the reasons aren't drawn while folded");
  } finally {
    unmount(handle);
    target.remove();
  }
});
