// Settings › Developer options, Copy recent trades: what each item given matched, for a relic
// logged with its refinement, an imprint logged by its pet's name and a part sold as a whole set.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Sale } from "../src/lib/backend";
import { matchOf } from "../src/lib/core/recentTrades";

test("Copy recent trades names a relic's, an imprint's and a folded set's sale", () => {
  const key = "1791918527|3127.384";
  const sales = [
    { at: 0, item: "Axi A1 Relic", rank: null, quantity: 1, platinum: 8, trade: key },
    { at: 0, item: "Example Kubrow Imprint", rank: null, quantity: 1, platinum: 30, trade: key },
    { at: 0, item: "Example Prime Set", rank: null, quantity: 1, platinum: 60, trade: key, lowered: { listing: "set-1", count: 1, at: 0 } },
  ] as Sale[];
  assert.equal(matchOf({ name: "Axi A1 Relic [Radiant]", rank: null, count: 1 }, key, sales, []), "logged as 1 × Axi A1 Relic at 8p, no listing marked");
  assert.equal(matchOf({ name: "Imprint of ExamplePet", rank: null, count: 1 }, key, sales, []), "logged as 1 × Example Kubrow Imprint at 30p, no listing marked");
  assert.equal(matchOf({ name: "Example Prime Chassis Blueprint", rank: null, count: 1 }, key, sales, []), "logged as part of 1 × Example Prime Set at 60p, listing set-1 marked sold (1)");
  assert.equal(matchOf({ name: "Other Prime Chassis Blueprint", rank: null, count: 1 }, key, sales, []), "none");
  assert.equal(matchOf({ name: "Axi A1 Relic", rank: null, count: 1 }, "other|1", sales, []), "none", "another trade's sale");
});
