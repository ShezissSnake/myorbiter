// The small wrongs from the Mastery, Foundry, Mods and Arcanes bug hunt (T188), one test group each.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("Arcanes: every segmented choice has a name for a screen reader", () => {
  const page = src("src/lib/tabs/Arcanes.svelte");
  const segs = page.match(/<Seg\b[^>]*>/g) ?? [];
  assert.ok(segs.length > 0);
  for (const s of segs) assert.match(s, /\blabel="[^"]+"/, `a Seg with no label renders a radiogroup nothing names: ${s.slice(0, 60)}`);
});
