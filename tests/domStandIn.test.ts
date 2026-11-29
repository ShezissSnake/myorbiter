// The tests' stand-in page (support/dom.ts) clicks as a browser does: a click on a disabled button
// reaches no listener, neither the button's nor one above it, so a test that presses a disabled
// button sees what the player would, nothing.
import "./support/dom";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Element } from "./support/dom";

const { document } = await import("./support/dom");

/** `el` under a div in the body, and every click heard at the div (where Svelte's listeners sit). */
function heard(el: Element, under: Element = el) {
  const root = document.body.appendChild(document.createElement("div"));
  root.appendChild(under);
  const clicks: string[] = [];
  root.addEventListener("click", (e) => clicks.push((e.target as Element).localName));
  el.addEventListener("click", () => clicks.push("own"));
  return { clicks, done: () => root.remove() };
}

test("a click on a button reaches its listeners; once disabled, none; enabled again, they hear it", () => {
  const b = document.createElement("button");
  const h = heard(b);
  b.click();
  assert.deepEqual(h.clicks, ["own", "button"]);
  b.setAttribute("disabled", "");
  b.click();
  assert.deepEqual(h.clicks, ["own", "button"], "disabled: nothing heard");
  (b as unknown as { disabled: boolean }).disabled = false;
  b.click();
  assert.deepEqual(h.clicks, ["own", "button", "own", "button"]);
  h.done();
});

test("each disabled form control ignores a click; other elements are not disabled by the attribute", () => {
  for (const name of ["button", "input", "select", "textarea"]) {
    const el = document.createElement(name);
    el.setAttribute("disabled", "");
    const h = heard(el);
    el.click();
    assert.deepEqual(h.clicks, [], name);
    h.done();
  }
  const div = document.createElement("div");
  div.setAttribute("disabled", "");
  const h = heard(div);
  div.click();
  assert.deepEqual(h.clicks, ["own", "div"], "a div has no disabled state");
  h.done();
});

test("a disabled fieldset disables the buttons in it, except those in its first legend", () => {
  const fieldset = document.createElement("fieldset");
  fieldset.setAttribute("disabled", "");
  const legend = fieldset.appendChild(document.createElement("legend"));
  const inLegend = legend.appendChild(document.createElement("button"));
  const inside = fieldset.appendChild(document.createElement("p")).appendChild(document.createElement("button"));
  const h = heard(inside, fieldset);
  inside.click();
  assert.deepEqual(h.clicks, [], "a button inside the disabled fieldset");
  inLegend.click();
  assert.deepEqual(h.clicks, ["button"], "a button in its first legend is not disabled by it");
  fieldset.removeAttribute("disabled");
  inside.click();
  assert.deepEqual(h.clicks, ["button", "own", "button"], "the fieldset enabled again");
  h.done();
});
