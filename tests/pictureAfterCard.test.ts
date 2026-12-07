// A card's picture that fails, or loads, after its card is gone (a windowed list draws a card out
// as it leaves the window, and a lazy picture may answer later): its handler reads nothing of the
// card that was (Svelte warns `derived_inert` on a derived read after its component is destroyed)
// and writes nothing to it. ModCard, Art and Thumb, mounted on the stand-in DOM of support/dom.ts in
// cards drawn by key as a list draws them; one card leaves the list with its picture still waiting,
// then the picture's error (and Thumb's load) is sent.
import "./support/dom";
import { flush } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element as StandIn } from "./support/dom";

const UI = (f: string) => new URL(`../src/lib/ui/${f}.svelte`, import.meta.url).href;
const HARNESS = new URL("./pictureAfterCard.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
  /** The keys of the cards drawn: the test takes one out. */
  export const keys = $state({ list: [] as string[] });
</script>
<script lang="ts">
  import ModCard from "${UI("ModCard")}";
  import Art from "${UI("Art")}";
  import Thumb from "${UI("Thumb")}";
  let { which }: { which: string } = $props();
</script>
<!-- Cards drawn by key, as a list draws them: a key taken out draws its card out. -->
{#each keys.list as k (k)}
  <div class="slot" data-k={k}>
    {#if which === "ModCard"}<ModCard name="Serration" image="serration-{k}.png" rarity="Rare" />
    {:else if which === "Art"}<Art file="excalibur-{k}.png" name="Excalibur" />
    {:else}<Thumb file="lato-{k}.png" name="Lato" />{/if}
  </div>
{/each}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { document, Element } = await import("./support/dom");
// Svelte asks whether an element with a load or error handler is a video or audio element; the
// stand-in DOM has none.
(globalThis as Record<string, unknown>).HTMLMediaElement ??= class {};
// Thumb's hover card marks its node by `dataset` (hover.svelte.ts), which the stand-in DOM lacks.
const proto = Element.prototype as unknown as Record<string, unknown>;
if (!("dataset" in proto))
  Object.defineProperty(proto, "dataset", {
    get(this: { __dataset?: Record<string, string> }) {
      return (this.__dataset ??= {});
    },
  });
const { default: Wrapper, mount, unmount, keys } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void; keys: { list: string[] } };

function imgIn(n: StandIn): StandIn | null {
  if (n.localName === "img") return n;
  for (const c of n.children) {
    const f = imgIn(c as StandIn);
    if (f) return f;
  }
  return null;
}
const slotOf = (target: StandIn, k: string) => (target.children as StandIn[]).find((c) => c.getAttribute("data-k") === k) ?? null;

for (const which of ["ModCard", "Art", "Thumb"]) {
  test(`${which}: a picture that answers after its card is gone reads and writes nothing of it`, () => {
    const target = document.createElement("div") as unknown as StandIn;
    document.body.appendChild(target as never);
    keys.list = ["a", "b"];
    const app = mount(Wrapper, { target, props: { which } });
    flush();
    const img = imgIn(slotOf(target, "a")!);
    assert.ok(img, `${which} draws its picture`);
    // The list moves on: card "a" leaves it, its picture still waiting.
    keys.list = ["b", "c"];
    flush();
    assert.equal(slotOf(target, "a"), null, "the card left the list");
    assert.equal(img.isConnected, false, "the picture left with its card");
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => void warned.push(a.map(String).join(" "));
    try {
      // Sent twice: a handler that wrote to the card that is gone reads that write back the second
      // time (the first read of a derived that was clean can pass unwarned).
      for (let i = 0; i < 2; i++) {
        img.dispatchEvent({ type: "error" });
        if (which === "Thumb") img.dispatchEvent({ type: "load" });
        flush();
      }
    } finally {
      console.warn = warn;
    }
    assert.deepEqual(warned, [], "no warning from the card that is gone");
    unmount(app);
    target.remove();
  });
}

test("a picture that fails while its card is drawn still makes way for the next one", () => {
  // ModCard: the game's art fails, then warframe.market's thumbnail is tried.
  const target = document.createElement("div") as unknown as StandIn;
  document.body.appendChild(target as never);
  keys.list = ["a"];
  const app = mount(Wrapper, { target, props: { which: "ModCard" } });
  flush();
  const first = imgIn(target)!.getAttribute("src");
  imgIn(target)!.dispatchEvent({ type: "error" });
  flush();
  const next = imgIn(target)?.getAttribute("src") ?? null;
  assert.notEqual(next, first, "the failed picture isn't asked for again");
  unmount(app);
  target.remove();
});
