// The rank repair fills in a trade's sale's rank once the game log has it, but an unranked arcane
// sold in the same trade as a ranked copy keeps no rank (rank 0): it is never given the ranked
// line's rank, which would compare it with the maxed price.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankRepairable, ranksFilled } from "../src/lib/core/rankRepair";
import type { Sale } from "../src/lib/backend";

const sale = (item: string, rank: number | null, quantity = 1, platinum = 10, trade = "s|1"): Sale => ({ at: 1, item, rank, quantity, platinum, trade });
const none = () => undefined;

test("a ranked arcane's sale takes its rank; every record of the line does", () => {
  const sales = [sale("Arcane Example", null, 2, 30), sale("Arcane Example", null, 1, 31), sale("Arcane Example", null, 1, 30, "s|2")];
  const next = ranksFilled(sales, "s|1", [{ name: "Arcane Example", rank: 5 }], none);
  assert.deepEqual(next.map((s) => s.rank), [5, 5, null], "both records of this trade, not another trade's");
});

test("an unranked arcane next to a ranked copy in one trade keeps no rank", () => {
  const sales = [sale("Arcane Example", null, 1, 5)];
  const offered = [{ name: "Arcane Example", rank: null }, { name: "Arcane Example", rank: 5 }];
  assert.equal(ranksFilled(sales, "s|1", offered, none), sales, "nothing changed");
  assert.equal(rankRepairable(offered, 1), false);
  assert.equal(rankRepairable([{ name: "Arcane Example", rank: 5 }], 0), true);
  // Two ranks of one item and a sale with none: which it is isn't known.
  assert.equal(ranksFilled(sales, "s|1", [{ name: "Arcane Example", rank: 3 }, { name: "Arcane Example", rank: 5 }], none), sales);
});

test("the log's name or the market's name", () => {
  const next = ranksFilled([sale("Arcane Market Name", null)], "s|1", [{ name: "Arcane Log Name", rank: 2 }], (n) => (n === "Arcane Log Name" ? "Arcane Market Name" : undefined));
  assert.equal(next[0].rank, 2);
});

test("App.svelte repairs ranks through the guarded helpers only", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /ranksFilled\(settings\.market\.sales, tradeKey\(session, t\), t\.offered/);
  assert.match(app, /!rankRepairable\(t\.offered, i\)/);
  assert.doesNotMatch(app, /s\.trade === key && s\.rank == null/);
});
