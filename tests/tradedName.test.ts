// The market's name for a thing the game's log names otherwise (core/tradedName.ts), and the median
// a sale is compared with, by that name. Made-up prices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isVeiledRiven, tradedName } from "../src/lib/core/tradedName";
import { saleMedian } from "../src/lib/core/market";

test("a veiled riven gets the market's (Veiled); nothing else is renamed", () => {
  for (const k of ["Archgun", "Companion Weapon", "Kitgun", "Melee", "Pistol", "Rifle", "Shotgun", "Zaw"]) {
    const market = `${k} Riven Mod (Veiled)`;
    assert.equal(tradedName(`${k} Riven Mod`), market);
    assert.equal(tradedName(`${k} Riven Mod`, 0), market);
    assert.equal(tradedName(market, 0), market, "never twice");
    assert.ok(isVeiledRiven(market));
  }
  assert.equal(tradedName("Rifle Riven Mod", 3), "Rifle Riven Mod", "ranked: not a veiled one");
  for (const n of ["Braton Crita-hexacan", "Riven Sliver", "Veiled Riven Cipher", "Condition Overload", "Axi A12 Relic", "Example Prime Set"]) {
    assert.equal(tradedName(n, 0), n);
    assert.ok(!isVeiledRiven(n));
  }
});

test("a sale logged under the short name has the veiled riven's median; a ranked copy the maxed one", () => {
  const prices: Record<string, number> = { "Rifle Riven Mod (Veiled)": 28, "Condition Overload": 9 };
  const maxed: Record<string, number> = { "Condition Overload": 40 };
  const m = { price: (n: string) => prices[n] ?? null, priceMax: (n: string) => maxed[n] ?? null } as Parameters<typeof saleMedian>[0];
  assert.equal(saleMedian(m, "Rifle Riven Mod", 0), 28);
  assert.equal(saleMedian(m, "Rifle Riven Mod", null), 28);
  assert.equal(saleMedian(m, "Rifle Riven Mod (Veiled)", null), 28);
  assert.equal(saleMedian(m, "Rifle Riven Mod", 3), null, "not known which riven: no price");
  assert.equal(saleMedian(m, "Condition Overload", 0), 9);
  assert.equal(saleMedian(m, "Condition Overload", 5), 40);
  // The median kept with each new sale and the one Sales shows are this one.
  assert.match(readFileSync("src/App.svelte", "utf8"), /saleMedian\(m, s\.item, s\.rank\)/);
  assert.match(readFileSync("src/lib/tabs/Sales.svelte", "utf8"), /s\.median \?\? saleMedian\(model, itemOf\(s\), s\.rank\)/);
});
