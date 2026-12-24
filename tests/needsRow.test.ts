import test from "node:test";
import assert from "node:assert/strict";
import { needsOrder, outOfSight, turnTo } from "../src/lib/core/needsRow.ts";

// Five cards of 300 with 8 between them, in a row 620 wide: two are whole, the third isn't in view.
const boxes = [0, 1, 2, 3, 4].map((i) => ({ left: i * 308, width: 300 }));

test("Needs you puts problems first, then needed gear, then rare rewards", () => {
  assert.deepEqual(needsOrder({ rare: ["forma"], needed: ["barrel"], problems: ["overlisted"] }), ["overlisted", "barrel", "forma"]);
});

test("the row counts every card that isn't wholly in view", () => {
  assert.deepEqual(outOfSight(boxes, 0, 620), { before: 0, after: 3 });
  assert.deepEqual(outOfSight(boxes, 616, 620), { before: 2, after: 1 });
  assert.deepEqual(outOfSight(boxes, 912, 620), { before: 3, after: 0 });
  // A card half in view counts, and so does one a few pixels over the edge.
  assert.deepEqual(outOfSight(boxes, 0, 910), { before: 0, after: 3 });
  assert.deepEqual(outOfSight(boxes.slice(0, 2), 0, 607.5), { before: 0, after: 0 });
});

test("turning the row starts at the first card not yet seen whole, and back again", () => {
  assert.equal(turnTo(boxes, 0, 620, 1), 616);
  assert.equal(turnTo(boxes, 616, 620, -1), 0);
  assert.equal(turnTo(boxes, 0, 910, 1), 616);
  assert.equal(turnTo(boxes, 0, 620, -1), 0);
});
