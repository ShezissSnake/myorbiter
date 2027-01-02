// Dreamer's Bond has a polarity of its own in the item data ("aura"): it matches whatever polarity
// the aura slot has, so it adds twice its value in any polarized one, and its plain value only in a
// slot with none. A mod whose polarity is "universal" has none that matters, as before. Where it is
// got is said too, until the item data lists a drop for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Bundle, CatalogItem } from "../src/lib/core/types";
import { buildModel } from "../src/lib/core/model";
import { capacityOf, missing, tierOf, whereFrom } from "../src/lib/core/builds";
import { bonusIn, modIndex, STARTER_AURA, suggest, toBuild, type Owned } from "../src/lib/core/builds/suggest";

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const index = modIndex(demo.catalog);
const CAT = new Map(demo.catalog.map((c) => [c.uniqueName, c]));
const frame = (name: string) => demo.catalog.find((c) => c.name === name && c.category === "Warframes")!;
const mod = (name: string) => index.byName.get(name)!;
const bond = mod(STARTER_AURA);
const BASICS = ["Vitality", "Redirection", "Steel Fiber", "Streamline", "Continuity", "Intensify", "Stretch", "Flow"];
const owns = (names: string[]): Owned => new Map(names.map((n) => [mod(n).uniqueName, mod(n).maxRank ?? 0]));

/** What the aura adds on a frame, by the suggestion's count and by the card's. */
function adds(name: string, aura: CatalogItem = bond): [number, number] {
  const it = frame(name);
  const slot = (Array.isArray(it.aura) ? it.aura[0] : it.aura) as string | null | undefined;
  const pol = (slot === "aura" ? "universal" : (slot ?? null)) as Parameters<typeof bonusIn>[2];
  const b = { ...toBuild(suggest(it, "low", owns(BASICS), index)), source: "pasted" as const, aura: { path: aura.uniqueName }, mods: [] };
  return [bonusIn(aura, aura.maxRank ?? 0, pol), capacityOf(b, it, new Map([...CAT, [aura.uniqueName, aura]])).capacity - 30];
}

test("Dreamer's Bond adds 14 in an aura slot of any polarity, and 7 in one with none", () => {
  for (const name of ["Volt", "Mag", "Rhino", "Jade", "Dante"]) assert.deepEqual(adds(name), [14, 14], name);
  for (const name of ["Excalibur", "Nekros", "Sevagoth"]) assert.deepEqual(adds(name), [7, 7], name);
});

test("a mod the item data calls universal has no polarity: its plain value in any slot", () => {
  const plain: CatalogItem = { ...bond, polarity: "universal" };
  for (const name of ["Volt", "Jade", "Excalibur"]) assert.deepEqual(adds(name, plain), [7, 7], name);
});

test("a New player suggestion with Dreamer's Bond held counts 44, and says which slot doubles it", () => {
  const volt = frame("Volt");
  const s = suggest(volt, "low", owns([...BASICS, STARTER_AURA]), index);
  assert.equal(s.aura?.path, bond.uniqueName);
  assert.equal(s.capacity.max, 44);
  assert.match(s.reasons.aura ?? "", /\(14 in this slot\)/);
  const t = tierOf(toBuild(s), volt, CAT);
  assert.equal(t.tier, "low");
  assert.match(t.reasons.join(" | "), /Fits in 30 with the Dreamer's Bond aura on its Madurai slot: drain \d+ of 44\./);
  // A slot with no polarity doubles nothing, and no slot is named.
  const ex = frame("Excalibur");
  const e = tierOf(toBuild(suggest(ex, "low", owns([...BASICS, STARTER_AURA]), index)), ex, CAT);
  assert.match(e.reasons.join(" | "), /Fits in 30 with the Dreamer's Bond aura: drain \d+ of 37\./);
});

test("not held, the capacity it would add is the slot's: 14 more on Volt, 7 on Excalibur", () => {
  for (const [name, more] of [["Volt", 14], ["Jade", 14], ["Excalibur", 7]] as const) {
    const it = frame(name);
    const s = suggest(it, "low", owns(BASICS), index);
    assert.deepEqual(s.uncounted, ["aura"], name);
    assert.match(s.reasons.aura ?? "", new RegExp(`isn't counted: ${more} more once you have it\\.$`), name);
    const t = tierOf(toBuild(s), it, CAT, "warframe", { uncounted: s.uncounted });
    assert.ok(t.reasons.includes(`Dreamer's Bond (aura) not owned yet, so not counted: capacity 30, ${30 + more} once you have it.`), `${name}: ${t.reasons.join(" | ")}`);
  }
});

test("Jade's New player suggestion keeps every mod it has room for at full rank", () => {
  const all: Owned = new Map(demo.catalog.filter((c) => c.category === "Mods").map((c) => [c.uniqueName, c.maxRank ?? 0]));
  const s = suggest(frame("Jade"), "low", all, index);
  assert.equal(s.aura?.path, bond.uniqueName);
  assert.equal(s.capacity.max, 44);
  for (const name of ["Flow", "Continuity"]) {
    const at = s.names.mods.indexOf(name);
    assert.ok(at >= 0, name);
    assert.equal(s.mods[at]?.rank ?? mod(name).maxRank, mod(name).maxRank, name);
  }
});

test("where Dreamer's Bond is got: its known source while the item data lists no drop, its drop once it does", () => {
  const SOURCE = "From the Earth to Venus Junction, or Nightwave for 20 creds";
  assert.deepEqual(bond.drops ?? [], []);
  assert.equal(whereFrom(bond), SOURCE);
  const dropped: CatalogItem = { ...bond, drops: [{ location: "Example Crewman", chance: 0.02, rarity: "Rare" }] as CatalogItem["drops"] };
  assert.equal(whereFrom(dropped), "Drops from Example Crewman");
  // The card's line on it, with a made-up price.
  const volt = frame("Volt");
  const s = suggest(volt, "low", owns(BASICS), index);
  const m = buildModel({ observed_at: null, inventory: [], catalog: demo.catalog, relics: [], prices: { prices: { [STARTER_AURA]: 4 } } }, undefined, null, null, null, null, []);
  const line = missing(toBuild(s), m).lines.find((l) => l.path === bond.uniqueName)!;
  assert.equal(line.how, `${SOURCE}; or about 4 platinum on warframe.market.`);
});
