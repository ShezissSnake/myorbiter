// Whether a copy of gear was ever used, which gear is traded built, and what a better version is
// lower in: what "Gear to sell for credits" goes by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { neverUsed, soldAlone, tradedBuilt } from "../src/lib/core/usedCopy";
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
  assert.deepEqual(lowerIn(a, gun("Opticor Vandal", { totalDamage: 400, fireRate: 6 })), ["lower listed damage (400, not 1,000)"]);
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

test("a companion's weapon comes with its companion: that it is traded alone isn't settled", () => {
  assert.equal(soldAlone(gear("Prisma Burst Laser", { productCategory: "SentinelWeapons" })), false);
  assert.equal(soldAlone(gear("Prisma Shade", { productCategory: "Sentinels" })), true);
  assert.equal(soldAlone(gear("Prisma Grakata")), true);
});

test("a Kuva, Tenet or Coda weapon's damage is lower only when it is with the highest bonus element too", () => {
  // The bonus adds 25% to 60%. Ahead even at 25%: nothing is lower.
  assert.deepEqual(lowerIn(gun("Nukor", { totalDamage: 22 }), gun("Kuva Nukor", { totalDamage: 21 })), []);
  assert.deepEqual(lowerIn(gun("Detron", { totalDamage: 40, multishot: 7 }), gun("Tenet Detron", { totalDamage: 26, multishot: 10 })), []);
  // Behind at 25%, ahead at 60%: it depends on the copy, so it is neither lower nor as good.
  assert.deepEqual(lowerIn(gun("Karak", { totalDamage: 29 }), gun("Kuva Karak", { totalDamage: 23 })), ["listed damage that may be lower, depending on its bonus element (23 before the bonus, not 29)"]);
  // Behind at 60% too.
  assert.deepEqual(lowerIn(gun("Grattler", { totalDamage: 535 }), gun("Kuva Grattler", { totalDamage: 205 })), ["lower listed damage (205 before its bonus element, not 535)"]);
  // Any other version has no such bonus.
  assert.deepEqual(lowerIn(gun("Nukor", { totalDamage: 22 }), gun("Nukor Prime", { totalDamage: 21 })), ["lower listed damage (21, not 22)"]);
});

test("damage added up over several pellets says so, as the item's page shows one pellet's", () => {
  assert.deepEqual(lowerIn(gun("Kohm", { totalDamage: 30, multishot: 12 }), gun("Kohm Prime", { totalDamage: 20, multishot: 12 })), ["lower listed damage, every pellet counted (240, not 360)"]);
});
