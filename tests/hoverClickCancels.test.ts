// An item card that is about to open (the pointer has rested on a name, the wait isn't over) is
// cancelled by a click, as an open one is closed: otherwise it comes up over what the click opened
// (the graph button beside a name on Orders).
import "./support/runes";
import "./support/dom";
import { test } from "node:test";
import assert from "node:assert/strict";

const { document } = await import("./support/dom");
const { hover, info } = await import("../src/lib/hover.svelte");

/** A name on the page with its card, and a pointer resting on it. */
function pointAt() {
  const node = document.body.appendChild(document.createElement("span"));
  Object.assign(node, {
    dataset: {},
    closest: (sel: string) => (sel === "[data-hover]" ? node : null),
    getBoundingClientRect: () => ({ width: 80, height: 20 }),
  });
  const action = info(node as never, "Rhino Prime Set");
  node.dispatchEvent({ type: "pointerover" });
  return { node, done: () => (action.destroy(), node.remove()) };
}

test("resting on a name opens its card after the wait", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = pointAt();
  t.mock.timers.tick(1000);
  assert.equal(hover.target?.name, "Rhino Prime Set");
  p.done();
});

test("a click before the card opens cancels it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = pointAt();
  t.mock.timers.tick(100);
  p.node.dispatchEvent({ type: "pointerdown" });
  t.mock.timers.tick(1000);
  assert.equal(hover.target, null);
  p.done();
});

// Pressing on a button's icon moves the pointer between its parts, which the browser reports as
// pointing at it afresh: the card stays away until the pointer has left the name.
test("after a click the card stays away until the pointer leaves", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = pointAt();
  p.node.dispatchEvent({ type: "pointerdown" });
  p.node.dispatchEvent({ type: "pointerover" });
  t.mock.timers.tick(1000);
  assert.equal(hover.target, null, "pointed at again without leaving");
  p.node.dispatchEvent({ type: "pointerout" });
  p.node.dispatchEvent({ type: "pointerover" });
  t.mock.timers.tick(1000);
  assert.equal((hover.target as { name: string } | null)?.name, "Rhino Prime Set", "left and came back");
  p.done();
});
