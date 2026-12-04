// A Requiem mod's copies with every charge spent, as the Mods page words them: "used up" where the
// mod's max rank is known, "charge spent" (Inventory's words, with its tooltip) where it is not,
// since a ranked copy of such a mod may be only partly used. Words only: the copies are the same
// either way (views.ts, requiemUsedUp). The words come from views.ts's usedUpWord, run here on the
// rows Mods draws from; Mods.svelte's source is read to hold that all three places it says them
// (the table's column, the card and the details) go through it, with the tooltip that goes with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { modRows, usedUpWord } from "../src/lib/core/views";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const OULL = "/Lotus/Upgrades/Mods/Immortal/ImmortalWildcardMod";
const inv = (item_id: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name: "Oull", category: "mod", quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
/** Two whole Oull and three copies at rank 3; `maxRank` is what the game and the catalog tell of the mod, or null. */
const account = (maxRank: number | null): Bundle =>
  ({
    observed_at: Math.floor(Date.now() / 1000) - 600,
    inventory: [inv(OULL, 2, { max_rank: maxRank }), inv(`${OULL}#3`, 3, { rank: 3, max_rank: maxRank })],
    catalog: [{ uniqueName: OULL, name: "Oull", category: "Mods", tradable: true, rarity: "Rare", type: "Parazon Mod", ...(maxRank == null ? {} : { maxRank }) } as CatalogItem],
    relics: [],
    prices: { prices: { Oull: 20 }, max_rank_prices: {}, trade_rate: { Oull: [30, 22, ""] } },
  }) as Bundle;
const row = (maxRank: number | null) => modRows(buildModel(account(maxRank))).find((r) => r.name === "Oull")!;
const read = (p: string) => readFileSync(new URL(`../src/lib/${p}`, import.meta.url), "utf8");

test("mods: a Requiem mod's copies at its max rank, which is known, are \"used up\"", () => {
  const r = row(3);
  assert.equal(r.usedUp, 3);
  assert.equal(r.maxRank, 3);
  assert.equal(usedUpWord(r.maxRank), "used up");
});

test("mods: where the max rank is not known they are \"charge spent\", and set apart all the same", () => {
  const r = row(null);
  assert.equal(r.maxRank, null);
  assert.equal(r.usedUp, 3, "the same copies are set apart as when the rank is known");
  assert.equal(r.total, 2, "and not counted in what is held");
  assert.equal(usedUpWord(r.maxRank), "charge spent");
  for (const unknown of [null, undefined, 0]) assert.equal(usedUpWord(unknown), "charge spent", `${unknown}`);
});

test("mods: the page says it through usedUpWord in its column, its cards and its details, with Inventory's tooltip", () => {
  const mods = read("tabs/Mods.svelte");
  assert.equal(mods.match(/\+\$\{r\.usedUp\} \$\{usedWords\(r\)\}/g)?.length, 1, "the column");
  assert.equal(mods.match(/\+\{r\.usedUp\} \{usedWords\(r\)\}/g)?.length, 1, "the card");
  assert.equal(mods.match(/\{r\.usedUp\} more \{usedWords\(r\)\}/g)?.length, 1, "the details");
  assert.match(mods, /const usedWords = \(r: ModRow\) => usedUpWord\(r\.maxRank\)/);
  // No "used up" is written beside a count any more: only the word from usedUpWord is.
  assert.equal(/\} used up|\}\s+used up</.test(mods), false);
  const note = (src: string) => src.match(/const MAYBE_USED_UP = "([^"]+)"/)?.[1];
  assert.ok(note(read("tabs/Inventory.svelte")), "Inventory has its tooltip");
  assert.equal(note(mods), note(read("tabs/Inventory.svelte")), "Mods words it as Inventory does");
});
