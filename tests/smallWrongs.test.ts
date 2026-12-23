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

// ---------------------------------------------------------------- the Sell price's tooltip
import { sellWhy } from "../src/lib/core/arcaneText";
import type { SpareArcane } from "../src/lib/core/vosfor";
import type { ArcaneRow } from "../src/lib/core/views";

const spare = (row: Partial<ArcaneRow>, x: Partial<SpareArcane>): SpareArcane =>
  ({ row: { needed: 21, price: null, priceMax: null, ...row } as ArcaneRow, maxed: 0, unranked: 0, sellPlat: null, each: null, vosfor: null, dissolvePlat: null, verdict: "sell", why: "", ...x }) as SpareArcane;

test("the Sell tooltip names a share of a maxed price only when there is a maxed price", () => {
  // No maxed price: each loose copy is its own price, so there is no "1/21 of a maxed one" to take.
  const own = sellWhy(spare({ price: 3 }, { unranked: 4, each: 3 }));
  assert.doesNotMatch(own, /lower of|1\/21/, own);
  assert.match(own, /4 loose at 3p each \(its own 3p/);
  // Both prices: the lower of the two, as before.
  assert.equal(sellWhy(spare({ price: 3, priceMax: 21 }, { unranked: 4, each: 1 })), "4 loose at 1p each (the lower of its own 3p and 1/21 of a maxed one)");
  // No price of its own: the share alone.
  assert.equal(sellWhy(spare({ priceMax: 42 }, { unranked: 4, each: 2 })), "4 loose at 2p each (1/21 of a maxed one)");
  // Maxed copies and loose ones together.
  assert.equal(sellWhy(spare({ priceMax: 42 }, { maxed: 2, unranked: 4, each: 2 })), "2 maxed at 42p + 4 loose at 2p each (1/21 of a maxed one)");
  assert.equal(sellWhy(spare({ priceMax: 42 }, { maxed: 2 })), "2 maxed at 42p");
});
