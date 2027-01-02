// The build editor and the build grid for a frame with two aura slots (BuildEditor.svelte,
// ModGrid.svelte), mounted on the stand-in DOM of support/dom.ts: Jade shows both, a build saved
// before the second slot opens with its aura in the first and saves back whole, and another frame
// shows the one it has.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import type { Bundle, CatalogItem } from "../src/lib/core/types";
import { sanitizeBuilds, tierOf, type Build } from "../src/lib/core/builds";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const at = (f: string) => new URL(`../src/lib/ui/builds/${f}`, import.meta.url).href;
const HARNESS = new URL("./twoAuraSlotsShown.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import BuildEditor from "${at("BuildEditor.svelte")}";
  import ModGrid from "${at("ModGrid.svelte")}";
  let { grid = null, editor = null }: { grid?: any; editor?: any } = $props();
</script>
{#if grid}<ModGrid {...grid} />{/if}
{#if editor}<BuildEditor {...editor} />{/if}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

// What Svelte asks a browser for here and the stand-in lacks: it watches a <select>'s options with an
// observer (nothing here changes them) and reads those options, and asks whether an element is a media one.
Object.assign(globalThis, { HTMLMediaElement: class {}, MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } } });

const { document, Element: StandIn } = await import("./support/dom");
// The dialog's shade marks <html> (ui/scrim.ts), and its opening is an animation: over at once here.
Object.assign(StandIn.prototype, { animate: () => ({ cancel() {}, finish() {}, currentTime: 0, startTime: 0, effect: null, onfinish: null }) });
Object.defineProperty(StandIn.prototype, "options", { get(this: Element) { return this.findAll((e) => e.localName === "option"); } });
Object.assign(document, { documentElement: document.createElement("html") });
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const model = buildModel(demo);
const frameOf = (name: string) => demo.catalog.find((c) => c.name === name && c.category === "Warframes")!;
const jade = frameOf("Jade");
const rhino = frameOf("Rhino Prime");
const STEEL = "/Lotus/Upgrades/Mods/Aura/PlayerMeleeAuraMod";
const REJUV = "/Lotus/Upgrades/Mods/Aura/PlayerHealthRegenAuraMod";
/** A build as `settings.builds` held it before the second slot. */
const before = (item: CatalogItem, extra: Partial<Build> = {}): Build => sanitizeBuilds([{ id: "b1", item: item.uniqueName, kind: "warframe", title: "Mine", aura: { path: STEEL, rank: 4 }, mods: Array(8).fill(null), arcanes: [], shards: [], source: "mine", importedAt: 1, ...extra }])[0];

async function draw(props: Record<string, unknown>, look: (t: Element) => void | Promise<void>) {
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props });
  await settle();
  flush();
  try {
    await look(target);
  } finally {
    unmount(handle);
    target.remove();
  }
}
type Field = Element & { value: string };
const field = (t: Element, label: string) => t.findAll((e) => e.localName === "input" && e.getAttribute("aria-label") === `${label}: mod name`)[0] as Field | undefined;
const press = (t: Element, re: RegExp) => t.findAll((e) => e.localName === "button" && re.test(e.textContent))[0].dispatchEvent({ type: "click" } as never);
const caps = (t: Element) => t.findAll((e) => e.className.split(" ").includes("cell")).map((c) => c.textContent.replace(/\s+/g, " ").trim());

test("the editor opens an old Jade build with its aura first and an empty second slot, and saves it whole", async () => {
  const old = before(jade);
  const saved: Build[] = [];
  const props = { model, item: jade, kind: "warframe", build: old, copy: false, onsave: (b: Build) => saved.push(b), onclose: () => {} };
  await draw({ editor: props }, async (t) => {
    assert.equal(field(t, "Aura")?.value, "Steel Charge");
    assert.equal(field(t, "Second aura")?.value, "");
    press(t, /^Save/);
  });
  assert.equal(saved.length, 1);
  assert.deepEqual(sanitizeBuilds([JSON.parse(JSON.stringify(saved[0]))]), [old]);
});

test("an aura typed in the second slot is saved there, and the first can't go in twice", async () => {
  const old = before(jade);
  const saved: Build[] = [];
  const props = { model, item: jade, kind: "warframe", build: old, copy: false, onsave: (b: Build) => saved.push(b), onclose: () => {} };
  await draw({ editor: props }, async (t) => {
    const second = field(t, "Second aura")!;
    const type = (v: string) => {
      second.value = v;
      second.dispatchEvent({ type: "input" } as never);
      second.dispatchEvent({ type: "change" } as never);
      flush();
    };
    type("Steel Charge");
    assert.match(t.textContent, /Already in Aura\./);
    type("Intensify");
    assert.match(t.textContent, /A regular mod, not an aura\./);
    type("Rejuvenation");
    press(t, /^Save/);
  });
  assert.equal(saved.length, 1);
  assert.deepEqual(sanitizeBuilds([JSON.parse(JSON.stringify(saved[0]))]), [{ ...old, aura2: { path: REJUV } }]);
});

test("another frame's editor and grid have the one aura slot", async () => {
  const b = before(rhino);
  await draw({ editor: { model, item: rhino, kind: "warframe", build: b, copy: false, onsave: () => {}, onclose: () => {} } }, (t) => {
    assert.ok(field(t, "Aura"));
    assert.equal(field(t, "Second aura"), undefined);
  });
  await draw({ grid: { model, build: b, tier: tierOf(b, rhino, model.catalogByUnique) } }, (t) => assert.equal(caps(t).filter((c) => /aura/i.test(c)).length, 1));
});

test("the grid shows both of Jade's aura slots, the second empty until it has one", async () => {
  const old = before(jade);
  await draw({ grid: { model, build: old, tier: tierOf(old, jade, model.catalogByUnique) } }, (t) => {
    const [first, second] = caps(t);
    assert.match(first, /^Aura.*\+16.*Steel Charge/);
    assert.match(second, /^Second aura\s*Second aura$/, "its name over an empty slot");
  });
  const two = { ...old, aura2: { path: REJUV } };
  await draw({ grid: { model, build: two, tier: tierOf(two, jade, model.catalogByUnique) } }, (t) => assert.match(caps(t)[1], /^Second aura.*\+14.*Rejuvenation/));
});

test("Dreamer's Bond in the grid: the doubled capacity in green in a polarized aura slot, plain in one with none", async () => {
  const BOND = "/Lotus/Upgrades/Mods/Aura/PlayerEnergyHealthRegenAuraMod";
  for (const [name, adds, tone] of [["Rhino Prime", "+14", true], ["Jade", "+14", true], ["Excalibur", "+7", false]] as const) {
    const it = frameOf(name);
    const b = before(it, { aura: { path: BOND } });
    await draw({ grid: { build: b, model, tier: tierOf(b, it, model.catalogByUnique) } }, (t) => {
      const drain = t.findAll((e) => e.className.split(" ").includes("drain"))[0];
      assert.equal(drain.textContent.trim(), adds, name);
      assert.equal(drain.className.split(" ").includes("match"), tone, name);
    });
  }
});
