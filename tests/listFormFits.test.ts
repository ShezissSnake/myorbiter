// The listing form at the smallest window MyOrbiter allows: with every line it can show it is taller
// than the window, so it is held to the window's height and scrolls, as the other dialogs do, and its
// Cancel and send buttons stay in reach. The drawing itself needs a browser: here the style's rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the listing form is no taller than the window and scrolls", () => {
  const src = readFileSync("src/lib/ui/ListDialog.svelte", "utf8");
  const rule = (sel: string) => src.match(new RegExp(`\\n  \\${sel} \\{([^}]*)\\}`))?.[1] ?? "";
  // The room the shade leaves around it: 1rem above and below.
  assert.match(rule(".scrim"), /padding: 1rem;/);
  assert.match(rule(".dialog"), /max-height: calc\(100vh - 2rem\);/);
  assert.match(rule(".dialog"), /overflow: auto;/);
});
