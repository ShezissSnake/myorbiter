// "no recent sales" on an Inventory card: only where MyOrbiter reads the sales.
import { test } from "node:test";
import assert from "node:assert/strict";
import { salesCounted } from "../src/lib/core/views";

test("relics' and veiled rivens' sales aren't read, so none of them is said to have no sales", () => {
  const row = (kind: string, unique: string) => ({ kind, unique }) as Parameters<typeof salesCounted>[0];
  assert.equal(salesCounted(row("relic", "/Lotus/Types/Game/Projections/T4VoidProjectionABronze")), false);
  assert.equal(salesCounted(row("mod", "/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod")), false);
  assert.equal(salesCounted(row("gear", "/Lotus/Weapons/Braton")), false);
  assert.equal(salesCounted(row("mod", "/Lotus/Upgrades/Mods/Rifle/Serration")), true);
  assert.equal(salesCounted(row("part", "/Lotus/Types/Recipes/X")), true);
});
