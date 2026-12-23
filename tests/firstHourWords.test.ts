// The words a new player meets in the first hour: each says what is true with nothing read yet, no
// game on this PC and no warframe.market account, and names the one way on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");

test("the Planner's both tables say why they are empty, not that no relic drops a missing part", () => {
  const page = src("src/lib/tabs/Planner.svelte");
  const tables = page.match(/<Table rows=\{(?:setsRows|radRows)\}[^\n]*\/>/g) ?? [];
  assert.equal(tables.length, 2);
  // Table draws the reason in place of its plain empty text (ui/Table.svelte).
  for (const t of tables) assert.match(t, / \{why\} \/>$/, t.slice(0, 40));
});
