// Sell spares' one action, Plan the changes, sits at the top beside the totals (ui/SparesPlan.svelte),
// once, with its help mark; after a plan, the plan below the kinds is brought into sight.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("Plan the changes: at the top, once, with its help mark; the plan scrolled into sight after", () => {
  const plan = readFileSync("src/lib/ui/SparesPlan.svelte", "utf8");
  const header = plan.slice(plan.indexOf('<header class="top">'), plan.indexOf("</header>"));
  assert.match(header, /\{#if actions\}<span class="act">\{@render actions\(\)\}<HelpMark part="spares\.plan-button" \/><\/span>\{\/if\}/);
  assert.equal([...plan.matchAll(/@render actions\(\)/g)].length, 1);
  assert.equal([...plan.matchAll(/part="spares\.plan-button"/g)].length, 1);
  const page = readFileSync("src/lib/tabs/Spares.svelte", "utf8");
  assert.equal([...page.matchAll(/class="planbtn"/g)].length, 1);
  assert.match(page, /querySelector\("\.pane\.shown section\.planned"\)\?\.scrollIntoView\(\{ block: "start", behavior: calm\.current \? "auto" : "smooth" \}\)/, "instant with reduced motion");
});
