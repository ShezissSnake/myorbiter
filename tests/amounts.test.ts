// The listing and buy forms only send whole, sane numbers to warframe.market.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PLAT, MAX_QTY, amountProblem, overQtyCap, rowChange, shown, typedQuantity, wholeIn } from "../src/lib/core/amounts";

test("prices and quantities are whole numbers in range", () => {
  assert.equal(wholeIn(12, 1, MAX_PLAT), true);
  assert.equal(wholeIn(12.75, 1, MAX_PLAT), false);
  assert.equal(wholeIn(-5, 1, MAX_PLAT), false);
  assert.equal(wholeIn(0, 1, MAX_PLAT), false);
  assert.equal(wholeIn(0, 0, MAX_QTY), true, "adding nothing to a listing only changes its price");
  assert.equal(wholeIn(null, 0, MAX_QTY), false, "an empty box isn't 0");
  assert.equal(wholeIn(undefined, 1, MAX_QTY), false);
  assert.equal(wholeIn(Number.NaN, 1, MAX_QTY), false);
  assert.equal(wholeIn(MAX_PLAT + 1, 1, MAX_PLAT), false);
  assert.equal(wholeIn(MAX_QTY, 1, MAX_QTY), true);
});

test("labels show … for an empty box, and the form says what's wrong with a typed number", () => {
  assert.equal(shown(null), "…");
  assert.equal(shown(undefined), "…");
  assert.equal(shown(3), "3");
  assert.equal(amountProblem(null, null), null, "empty boxes: the button says … and stays off");
  assert.equal(amountProblem(2, 15), null);
  assert.match(amountProblem(2.5, 15)!, /quantity is a whole number from 1/);
  assert.match(amountProblem(0, 15, 0) ?? "ok", /ok/);
  assert.match(amountProblem(2, -5)!, /price is a whole number/);
  assert.match(amountProblem(2, 12.75)!, /price/);
});

test("copies added to a listing never take it past the most one listing holds, and the form says how many still fit", () => {
  assert.equal(overQtyCap(9_000, 999), null, "9,999 fits");
  assert.equal(overQtyCap(9_500, 600), "Your listing has 9,500: adding 600 would make 10,100, over the 9,999 copies one listing can hold. Add at most 499.");
  assert.match(overQtyCap(MAX_QTY, 1)!, /Add none/, "a full listing takes no more");
});

test("an Orders row's typed quantity is sent only while the listing still has the copies it was typed against", () => {
  // A price typed on a ×3 row whose quantity box holds 3, typed earlier.
  const e = { quantity: "3", quantityOf: 3, platinum: "12" };
  assert.deepEqual(rowChange(e, { quantity: 3, platinum: 15 }), { platinum: 12 }, "the same quantity is no change");
  // A trade sells 2: the listing has 1. The 3 typed before isn't sent, the price is.
  assert.equal(typedQuantity(e, 1), undefined, "the box shows the listing's own quantity again");
  assert.deepEqual(rowChange(e, { quantity: 1, platinum: 15 }), { platinum: 12 }, "no quantity sent: the copies sold stay sold");
  // A quantity typed against the listing as it is now still goes.
  assert.deepEqual(rowChange({ quantity: "2", quantityOf: 1 }, { quantity: 1, platinum: 15 }), { quantity: 2 });
  // Only a stale quantity typed: nothing to send.
  assert.equal(rowChange({ quantity: "3", quantityOf: 3 }, { quantity: 1, platinum: 15 }), null);
});
