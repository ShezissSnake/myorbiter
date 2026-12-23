// Copies added to a listing (core/listingAdd.ts): whether a change with no answer went through, and
// the form's own words for what it will send.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addLabel, addNote, changeWent } from "../src/lib/core/listingAdd";

const seen = (quantity: number, platinum = 40, updatedAt: string | null = null) => ({ quantity, platinum, updatedAt });

test("a change with no answer: went through, didn't, or can't be told", () => {
  const add = { quantity: 5 };
  assert.equal(changeWent(seen(3), add, seen(5), false), "went");
  assert.equal(changeWent(seen(3), add, seen(5, 35), false), "went", "repriced since: the copies are there");
  assert.equal(changeWent(seen(3), add, seen(3), false), "not");
  assert.equal(changeWent(seen(3), add, seen(4), false), "unclear");
  assert.equal(changeWent(seen(3), add, null, false), "unclear", "the listing is gone");
  assert.equal(changeWent(seen(3), { quantity: 4 }, seen(3), true), "unclear", "one sold meanwhile");
  assert.equal(changeWent(seen(3, 40, "a"), { quantity: 4 }, seen(3, 40, "b"), false), "unclear", "changed since, back to the same count");
  assert.equal(changeWent(seen(3, 40, "a"), add, seen(3, 40, "a"), false), "not");
  assert.equal(changeWent(seen(3), { quantity: 5, platinum: 55 }, seen(5), false), "unclear", "the copies without the price sent with them");
  assert.equal(changeWent(seen(3), { platinum: 55 }, seen(3, 55), false), "went");
  assert.equal(changeWent(seen(3), { platinum: 55 }, seen(3), false), "not");
});

test("the button and the line above say when every copy's price changes", () => {
  const at = (adding: number | null, platinum: number | null, listed = 3) => ({ adding, platinum, listed, own: 40 });
  assert.deepEqual([addLabel(at(1, 40)), addNote(at(1, 40))], ["Add 1 at 40p", ""]);
  assert.deepEqual([addLabel(at(1, 55)), addNote(at(1, 55))], ["Add 1, all 4 at 55p", ": sets all 4 copies to 55p"]);
  assert.deepEqual([addLabel(at(0, 55)), addNote(at(0, 55))], ["Set all 3 to 55p", ": sets all 3 copies to 55p"]);
  assert.deepEqual([addLabel(at(0, 55, 1)), addNote(at(0, 55, 1))], ["Set price to 55p", ": sets it to 55p"]);
  assert.deepEqual([addLabel(at(1, null)), addNote(at(1, null))], ["Add 1", ""]);
  assert.equal(addLabel(at(null, 40)), "Add … at 40p");
  assert.equal(addLabel(at(0, null)), "Set the price");
  assert.deepEqual([addLabel(at(0, 40)), addNote(at(0, 40))], ["Set the price", ""], "nothing to change");
});
