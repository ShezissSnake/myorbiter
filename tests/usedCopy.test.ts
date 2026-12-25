// Whether a copy of gear was ever used, which gear is traded built, and what a better version is
// lower in: what "Gear to sell for credits" goes by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { neverUsed, tradedBuilt } from "../src/lib/core/usedCopy";
import { lowerIn } from "../src/lib/core/versionStats";
import type { CatalogItem } from "../src/lib/core/types";

const T = "/Lotus/Weapons/PrismaGrakata";
const copy = (extra: object = {}) => ({ type: T, f: 0, p: 0, s: "LongGuns", ...extra });
const gear = (name: string, extra: Partial<CatalogItem> = {}): CatalogItem => ({ uniqueName: `/x/${name}`, name, category: "x", productCategory: "LongGuns", masterable: true, ...extra });

test("a copy with no affinity, Forma or Catalyst was never used; any one of them is use", () => {
  assert.equal(neverUsed(copy()), true);
  assert.equal(neverUsed(copy({ x: 0 })), true);
  assert.equal(neverUsed(copy({ x: 1 })), false, "affinity");
  assert.equal(neverUsed(copy({ p: 1 })), false, "Forma, which takes the rank back to 0");
  assert.equal(neverUsed(copy({ f: 1 })), false, "a Catalyst");
});

test("a copy that can't be judged is neither: an older read passes no affinity, and another change isn't one the trade rule names", () => {
  assert.equal(neverUsed({ type: T, f: 0, p: 0 }), null, "no section: a read that passed no affinity either");
  assert.equal(neverUsed({ type: T, f: 0, p: 2 }), false, "Forma is told by any read");
  assert.equal(neverUsed(copy({ f: 2 })), null, "an Exilus Adapter");
  assert.equal(neverUsed(copy({ f: 512 })), null, "an Incarnon Genesis");
});

test("traded built: bought ready-made, by the item data or the researched how-to-get; never what is built from parts", () => {
  assert.equal(tradedBuilt(gear("Prisma Grakata", { tradable: true })), true);
  assert.equal(tradedBuilt(gear("Synoid Gammacor", { tradable: true })), true);
  assert.equal(tradedBuilt(gear("Mara Detron", { tradable: false })), true, "the item data denies it; the wiki lists it as traded unranked");
  assert.equal(tradedBuilt(gear("Zylok", { tradable: false })), true);
  assert.equal(tradedBuilt(gear("Karak Wraith", { tradable: true, components: [{ uniqueName: "/x/b", name: "Blueprint" }] })), false, "its parts are traded, not the built one");
  assert.equal(tradedBuilt(gear("Braton", { tradable: false })), false);
  assert.equal(tradedBuilt(gear("Kuva Hek", { tradable: false })), false);
  assert.equal(tradedBuilt(undefined), false);
});

const gun = (name: string, o: Partial<CatalogItem>) => gear(name, { totalDamage: 100, criticalChance: 0.2, criticalMultiplier: 2, procChance: 0.1, fireRate: 5, magazineSize: 30, reloadTime: 2, multishot: 1, trigger: "Auto", ...o });

test("what a better version is lower in is named, with both figures as the item's page rounds them", () => {
  const a = gun("Opticor", { totalDamage: 999.99994 });
  assert.deepEqual(lowerIn(a, gun("Opticor Vandal", { totalDamage: 400, fireRate: 6 })), ["lower damage a shot (400, not 1,000)"]);
  assert.deepEqual(lowerIn(a, gun("X", { totalDamage: 1000, criticalChance: 0.19999999 })), [], "rounding isn't a difference");
  assert.deepEqual(
    lowerIn(gun("Quartakk", { criticalMultiplier: 2.3, fireRate: 6.3333335, trigger: "Burst" }), gun("Kuva Quartakk", { criticalMultiplier: 1.9, fireRate: 4.8333335 })),
    ["a lower critical multiplier (×1.9, not ×2.3)", "a lower fire rate (4.83, not 6.33)", "a different trigger (Auto, not Burst)"],
  );
  assert.deepEqual(lowerIn(gun("Braton", {}), gun("Braton Prime", { reloadTime: 2.15 })), ["a slower reload (2.2 s, not 2 s)"]);
});

test("every pellet counts in a shot's damage; a melee weapon has an attack speed; a frame its health", () => {
  assert.deepEqual(lowerIn(gun("Tigris", { totalDamage: 210, multishot: 5, procChance: 0.168 }), gun("Tigris Prime", { totalDamage: 195, multishot: 8, procChance: 0.1125 })), ["a lower status chance (11.3%, not 16.8%)"]);
  const melee = (name: string, fireRate: number) => gear(name, { productCategory: "Melee", totalDamage: 200, criticalChance: 0.2, criticalMultiplier: 2, procChance: 0.1, fireRate });
  assert.deepEqual(lowerIn(melee("Gram", 0.95), melee("Gram Prime", 0.8)), ["a lower attack speed (0.8, not 0.95)"]);
  assert.deepEqual(lowerIn(gear("Wyrm", { health: 560, shield: 1 }), gear("Wyrm Prime", { health: 450, shield: 1 })), ["lower health (450, not 560)"]);
});

test("stats that aren't there on both sides can't be compared, and it isn't guessed", () => {
  assert.equal(lowerIn(gear("A"), gear("A Prime")), null);
  assert.equal(lowerIn(gun("A", {}), gun("A Prime", { magazineSize: undefined })), null);
  assert.equal(lowerIn(gun("A", {}), undefined), null);
});
