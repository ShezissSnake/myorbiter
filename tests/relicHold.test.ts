// The relic plate on Relics and the Planner: your relics by era.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel, eraOfName, eraOfPath, ERAS, isRelicTradeName, RELIC_BASE, relicEraOf, relicImage } from "../src/lib/core/model";
import { OTHER_ERA, relicsByEra } from "../src/lib/core/relicHold";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null });
const bundle = (inventory: InventoryRow[]): Bundle => ({ observed_at: 1, inventory, catalog: [], relics: [], prices: { prices: {}, max_rank_prices: {} } }) as unknown as Bundle;

test("a relic MyOrbiter can only name by its path still counts, under the era its tier says", () => {
  // Neither the relic list nor the drop tables know it yet (a new relic): the row keeps the path's name.
  const m = buildModel(
    bundle([
      inv("/Lotus/Types/Game/Projections/T1VoidProjectionZZNewBronze", "T 1 Void Projection ZZ New Bronze", "relic", 2),
      inv("/Lotus/Types/Game/Projections/T4VoidProjectionZZNewPlatinum", "T 4 Void Projection ZZ New Platinum", "relic", 3),
      inv("/Lotus/Types/Game/Projections/T4VoidProjectionVaultAGold", "T 4 Void Projection Vault A Gold", "relic", 1),
      inv("/Lotus/Types/Game/Projections/T5VoidProjectionZZNewBronze", "T 5 Void Projection ZZ New Bronze", "relic", 1),
      inv("/R/A2G", "Axi B2 Flawless", "relic", 1),
    ]),
  );
  assert.deepEqual(
    relicsByEra(m).map((e) => [e.era, e.total, e.radiant]),
    [["Lith", 2, 0], ["Meso", 0, 0], ["Neo", 0, 0], ["Axi", 5, 3], ["Requiem", 1, 0]],
    "Platinum is Radiant, as the squad's relics read it",
  );
});

test("a relic with no era in its path or name still counts, last, under Other", () => {
  const m = buildModel(bundle([inv("/Lotus/Types/Game/Projections/Strange", "Strange Thing", "relic", 4), inv("/R/L1B", "Lith A1 Intact", "relic", 1)]));
  assert.deepEqual(relicsByEra(m).map((e) => [e.era, e.total]), [["Lith", 1], ["Meso", 0], ["Neo", 0], ["Axi", 0], [OTHER_ERA, 4]]);
});

test("an era the game adds is shown by the name's first word; Vanguard counts by its name", () => {
  const m = buildModel(
    bundle([
      inv("/R/Z1", "Zeta A1 Radiant", "relic", 2),
      inv("/R/Z2", "Zeta B3 Intact", "relic", 1),
      inv("/R/V1", "Vanguard C1 Flawless", "relic", 1),
      // A path with a tier no era has yet, and no name to read: Other.
      inv("/Lotus/Types/Game/Projections/T9VoidProjectionNewBronze", "T 9 Void Projection New Bronze", "relic", 3),
    ]),
  );
  assert.deepEqual(
    relicsByEra(m).map((e) => [e.era, e.total, e.radiant]),
    [["Lith", 0, 0], ["Meso", 0, 0], ["Neo", 0, 0], ["Axi", 0, 0], ["Vanguard", 1, 0], ["Zeta", 3, 2], [OTHER_ERA, 3, 0]],
  );
});

test("relics by era: held and radiant, the four main eras always, others only when held", () => {
  const m = buildModel(
    bundle([
      inv("/R/L1B", "Lith A1 Intact", "relic", 3),
      inv("/R/L1P", "Lith A1 Radiant", "relic", 2),
      inv("/R/A2G", "Axi B2 Flawless", "relic", 1),
      inv("/R/Req", "Requiem Eterna Relic", "relic", 1),
      inv("/R/Gone", "Neo Z9 Radiant", "relic", 0),
    ]),
  );
  assert.deepEqual(
    relicsByEra(m).map((e) => [e.era, e.total, e.radiant]),
    [["Lith", 5, 2], ["Meso", 0, 0], ["Neo", 0, 0], ["Axi", 1, 0], ["Requiem", 1, 0]],
  );
});

test("one list of eras: names are read by ERAS, so a new era goes in one place", () => {
  for (const era of ERAS) {
    assert.equal(eraOfName(`${era} A1 Relic`), era);
    assert.equal(eraOfName(`${era.toUpperCase()} A1`), era, "any case, spelt as ERAS spells it");
    assert.ok(RELIC_BASE.test(`${era} A1`), era);
    assert.ok(isRelicTradeName(`${era} A1`), era);
  }
  // Pictures: each era that has one; Vanguard has none, so none (not a broken file name).
  assert.deepEqual(ERAS.map((e) => relicImage(`${e} A1 Radiant`)), ["RelicLithC.png", "RelicMesoC.png", "RelicNeoC.png", "RelicAxiC.png", "RelicImmortalC.png", null]);
  assert.equal(relicImage("Vanguard C1 Relic"), null);
  // Paths: Vanguard's name its era after the tier, not as a VoidProjection.
  assert.equal(eraOfPath("/Lotus/Types/Game/Projections/T4VanguardVaultCalibanBronze"), "Vanguard");
  assert.equal(eraOfPath("/Lotus/Types/Game/Projections/T4VoidProjectionVaultABronze"), "Axi");
  // The thumbnail's icon: every era in ERAS by name, nothing for a name that is no relic.
  for (const era of ERAS) assert.equal(relicEraOf(`${era} C1 Relic`), era, `${era} thumbnail`);
  assert.equal(relicEraOf("Vanguard C1 Relic [Radiant]"), "Vanguard");
  assert.equal(relicEraOf("Lithos Prime Blueprint"), null);
  assert.equal(relicEraOf(null), null);
  assert.equal(eraOfName("Lithos Radiant"), null);
  assert.equal(eraOfName("Radiant Zodian"), null);
  assert.ok(isRelicTradeName("Requiem IV") && isRelicTradeName("Requiem Eterna") && isRelicTradeName("Zeta A1 Relic"));
  assert.ok(!isRelicTradeName("Zeta A1") && !isRelicTradeName("Serration"), "an era not in ERAS needs the word Relic in the name");
});

test("a Vanguard relic named only by its path counts under Vanguard, Radiant by its Platinum path", () => {
  const m = buildModel(bundle([inv("/Lotus/Types/Game/Projections/T4VanguardVaultCalibanPlatinum", "T 4 Vanguard Vault Caliban Platinum", "relic", 2)]));
  assert.deepEqual(relicsByEra(m).find((e) => e.era === "Vanguard"), { era: "Vanguard", total: 2, radiant: 2 });
  assert.equal(relicsByEra(m).find((e) => e.era === "Axi")?.total, 0);
});
