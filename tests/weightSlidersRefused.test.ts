// Settings › reward pick weights (ui/WeightSliders.svelte), mounted on the stand-in DOM of
// support/dom.ts. A slider refused at 0 (the last one above 0) goes back to its weight on screen:
// the weight is unchanged, and Svelte skips writing a value it already wrote, so without the field
// being put back it would sit at 0 while the label and the scoring keep the old weight. The Forma
// box shows what was kept of what was typed, a negative included.
import "./support/dom";
import { flush } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element as StandIn } from "./support/dom";

const SLIDERS = new URL("../src/lib/ui/WeightSliders.svelte", import.meta.url).href;
const HARNESS = new URL("./weightSlidersRefused.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
  import type { PickWeights } from "../src/lib/core/pick";
  /** The weights as Settings holds them. */
  export const held = $state({ weights: { plat: 8, needed: 0, ducats: 0, set: 0, forma: 3 } as PickWeights });
</script>
<script lang="ts">
  import WeightSliders from "${SLIDERS}";
</script>
<WeightSliders bind:weights={held.weights} />
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { document } = await import("./support/dom");
const { default: Wrapper, mount, unmount, held } = (await import(HARNESS)) as {
  default: unknown;
  mount: (c: unknown, o: unknown) => object;
  unmount: (c: object) => void;
  held: { weights: { plat: number; needed: number; ducats: number; set: number; forma: number } };
};

function all(n: StandIn, pick: (e: StandIn) => boolean, out: StandIn[] = []): StandIn[] {
  if (pick(n)) out.push(n);
  for (const c of n.children) all(c as StandIn, pick, out);
  return out;
}
const field = (target: StandIn, label: string) => all(target, (e) => e.localName === "input" && (e.getAttribute("aria-label") ?? "").startsWith(label))[0] as StandIn & { value: string };
const textOf = (n: StandIn): string => (n as unknown as { textContent: string }).textContent;

test("the last slider above 0, dragged to 0: refused, and back at its weight on screen", () => {
  const target = document.createElement("div") as unknown as StandIn;
  document.body.appendChild(target as never);
  const app = mount(Wrapper, { target });
  flush();
  try {
    const plat = field(target, "Plat weight");
    assert.equal(String(plat.value), "8");
    // The drag: the browser puts 0 in the field, then sends input.
    plat.value = "0";
    plat.dispatchEvent({ type: "input" });
    flush();
    assert.equal(held.weights.plat, 8, "the weight is unchanged");
    assert.equal(String(plat.value), "8", "the slider is back at its weight");
    assert.match(textOf(target), /Keep at least one above 0/);
    // Another slider moved: taken as before.
    const ducats = field(target, "Ducats weight");
    ducats.value = "2";
    ducats.dispatchEvent({ type: "input" });
    flush();
    assert.equal(held.weights.ducats, 2);
    assert.doesNotMatch(textOf(target), /Keep at least one above 0/);
  } finally {
    unmount(app);
    target.remove();
  }
});

test("a negative typed for the Forma blueprint, which is already the usual 3: the box shows 3 again", () => {
  held.weights = { plat: 8, needed: 4, ducats: 2, set: 1, forma: 3 };
  const target = document.createElement("div") as unknown as StandIn;
  document.body.appendChild(target as never);
  const app = mount(Wrapper, { target });
  flush();
  try {
    const forma = field(target, "What a Forma Blueprint is worth");
    forma.value = "-5";
    forma.dispatchEvent({ type: "change" });
    flush();
    assert.equal(held.weights.forma, 3);
    assert.equal(String(forma.value), "3", "not the refused -5");
    forma.value = "12.34";
    forma.dispatchEvent({ type: "change" });
    flush();
    assert.equal(held.weights.forma, 12.3);
    assert.equal(String(forma.value), "12.3", "what was kept of what was typed");
  } finally {
    unmount(app);
    target.remove();
  }
});
