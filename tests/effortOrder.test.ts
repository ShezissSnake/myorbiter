// The one "easiest first" order Mastery sorts by and Home's "Easiest mastery next" card uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { effortOrder, type MasteryRow } from "../src/lib/core/views";

const row = (name: string, difficulty: number, partsOwned: number, partsTotal: number, points: number): MasteryRow =>
  ({ name, acq: { difficulty }, partsOwned, partsTotal, points }) as unknown as MasteryRow;

test("easiest first: difficulty, then the parts already held, then the most mastery", () => {
  const rows = [
    row("Harder", 3, 4, 4, 9000),
    row("Easy, no parts", 1, 0, 4, 6000),
    row("Easy, most parts", 1, 3, 4, 3000),
    row("Easy, no parts, more mastery", 1, 0, 4, 9000),
    row("Easy, nothing to collect", 1, 0, 0, 3000),
  ];
  assert.deepEqual(
    [...rows].sort((a, b) => effortOrder(a) - effortOrder(b)).map((r) => r.name),
    ["Easy, most parts", "Easy, no parts, more mastery", "Easy, no parts", "Easy, nothing to collect", "Harder"],
  );
});
