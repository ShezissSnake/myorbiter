// Search on the lists of names (Relics, the Planner, Sets to save): a row matches when its own name,
// or one single reward, holds every typed word. Words never add up across rewards, and a whole item
// name finds only the relics holding that exact item.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { mergeRelics, type RelicData } from "../src/lib/core/relicData";
import { relicRows } from "../src/lib/core/views";
import { matchesNames, nameSet, namesHolding } from "../src/lib/ui/table";
import type { Bundle } from "../src/lib/core/types";

const PROJ = "/Lotus/Types/Game/Projections";
const pathOf = (base: string) => `${PROJ}/T1VoidProjection${base.replace(" ", "")}Bronze`;
const reward = (name: string) => ({ name, chance: 25.33, rarity: "Common" });
const HOLDINGS: Record<string, string[]> = {
  "Neo N7": ["Banshee Prime Blueprint", "Forma Blueprint"],
  "Meso B2": ["Banshee Prime Chassis Blueprint", "Forma Blueprint"],
  "Axi B1": ["Banshee Prime Systems Blueprint", "Ash Prime Chassis Blueprint"],
  "Lith A1": ["Banshee Prime Neuroptics Blueprint", "Ash Prime Systems Blueprint"],
};
const data: RelicData = {
  hash: "h", modified: 0, checkedAt: 0,
  relics: Object.entries(HOLDINGS).map(([b, r]) => ({ name: `${b} Intact`, rewards: r.map(reward) })),
  drops: Object.fromEntries(Object.keys(HOLDINGS).map((b) => [b, [{ location: "Somewhere", chance: 10, rarity: "Rare" }]])),
  paths: Object.fromEntries(Object.keys(HOLDINGS).map((b) => [pathOf(b), `${b} Intact`])),
};
const model = buildModel({ observed_at: 1_700_000_000, inventory: [], catalog: [], relics: mergeRelics([], data), prices: { prices: {}, max_rank_prices: {} } } as Bundle);
const rows = relicRows(model, { includeUnowned: true });
const known = nameSet(rows.flatMap((r) => r.rewards.map((x) => x.name)));
const find = (q: string) => rows.filter((r) => matchesNames(q, [r.base, ...r.rewards.map((x) => x.name)], known)).map((r) => r.base).sort();

test("the fixture relics carry the rewards the tester's searches are about", () => {
  assert.deepEqual(rows.map((r) => r.base).sort(), ["Axi B1", "Lith A1", "Meso B2", "Neo N7"]);
  assert.ok(known.has("banshee prime blueprint"));
});

test("a whole item name finds the relics holding that exact item, not longer names", () => {
  assert.deepEqual(find("banshee prime blueprint"), ["Neo N7"]);
  assert.deepEqual(find("  Banshee   Prime Blueprint "), ["Neo N7"]);
  assert.deepEqual(find("forma blueprint"), ["Meso B2", "Neo N7"]);
});

test("words found across two rewards don't add up: Axi B1 has no Banshee chassis", () => {
  assert.deepEqual(find("banshee prime chassis blueprint"), ["Meso B2"]);
  // Not a whole name, so the word rule: every word inside one reward.
  assert.deepEqual(find("banshee chassis"), ["Meso B2"]);
  assert.deepEqual(find("ash banshee"), []);
  assert.deepEqual(find("prime systems"), ["Axi B1", "Lith A1"]);
});

test("a relic's name still finds it, whole or in part", () => {
  assert.deepEqual(find("meso b2"), ["Meso B2"]);
  assert.deepEqual(find("axi"), ["Axi B1"]);
  assert.deepEqual(find(""), ["Axi B1", "Lith A1", "Meso B2", "Neo N7"]);
});

test("the rewards a search found are the ones marked in an open relic", () => {
  const axi = rows.find((r) => r.base === "Axi B1")!;
  const names = axi.rewards.map((x) => x.name);
  assert.deepEqual(namesHolding("ash prime", names, known), ["Ash Prime Chassis Blueprint"]);
  assert.deepEqual(namesHolding("banshee prime chassis blueprint", names, known), []);
  assert.deepEqual(namesHolding("", names, known), []);
});

test("Sets to save: a set's name or one of its missing parts, never words from two of them", () => {
  const names = ["Banshee Prime", "Banshee Prime Chassis Blueprint", "Banshee Prime Systems Blueprint"];
  assert.ok(matchesNames("systems blueprint", names));
  assert.ok(matchesNames("banshee prime", names));
  assert.ok(!matchesNames("chassis systems", names));
  const page = readFileSync(new URL("../src/lib/tabs/Sets.svelte", import.meta.url), "utf8");
  assert.match(page, /matchesNames\(q, \[r\.name, \.\.\.saveOf\(r\)\.missing\.map/);
});
