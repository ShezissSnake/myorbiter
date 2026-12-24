// The market's name for a thing the game's log names otherwise (core/tradedName.ts), and the median
// a sale is compared with, by that name. Made-up prices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isVeiledRiven, tradedName } from "../src/lib/core/tradedName";
import { indexItems, saleMedian, type MarketItem } from "../src/lib/core/market";
import { buildModel } from "../src/lib/core/model";
import type { Bundle } from "../src/lib/core/types";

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

test("a sale logged under the short name has the veiled riven's median; a maxed copy the maxed one", () => {
  const m = buildModel({ observed_at: null, inventory: [], relics: [], catalog: [{ uniqueName: "/C/CO", name: "Condition Overload", maxRank: 5 }], prices: { prices: { "Rifle Riven Mod (Veiled)": 28, "Condition Overload": 9 }, max_rank_prices: { "Condition Overload": 40 } } } as unknown as Bundle);
  const veiled = { id: "r", slug: "r", gameRef: null, name: "Rifle Riven Mod (Veiled)", maxRank: null, subtypes: ["unrevealed", "revealed"], tags: ["mod", "riven_mod"] } as MarketItem;
  for (const index of [indexItems([veiled]), indexItems([])]) {
    const of = (item: string, rank: number | null) => saleMedian(m, index, { item, rank });
    assert.equal(of("Rifle Riven Mod", 0), 28);
    assert.equal(of("Rifle Riven Mod", null), 28);
    assert.equal(of("Rifle Riven Mod (Veiled)", null), 28);
    assert.equal(of("Rifle Riven Mod", 3), null, "not known which riven: no price");
    assert.equal(of("Condition Overload", 0), 9);
    assert.equal(of("Condition Overload", 5), 40);
  }
});
