// Small faults found reading the inventory pages: the Builds age box, "mastered" in Not needed's
// reasons, Dual Coda, builds with lines that couldn't be checked, rotated Home bounties, a relic held
// only refined, an unlisted item in Baro's stock, and "1 months ago".
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { notNeeded } from "../src/lib/core/notNeeded";
import { ageFromInput, ago, buildCount, buildStatus, readyBuild } from "../src/lib/core/buildsPage";
import { boardRotated } from "../src/lib/core/board";
import { crackValue } from "../src/lib/core/crack";
import { baroStock } from "../src/lib/core/traders";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";
import type { RelicRow } from "../src/lib/core/views";

const W = "/Lotus/Weapons/";
const CATALOG: CatalogItem[] = [
  { uniqueName: `${W}Latron`, name: "Latron", category: "x", productCategory: "LongGuns", masterable: true },
  { uniqueName: `${W}DualCodaTorxica`, name: "Dual Coda Torxica", category: "x", productCategory: "SpaceGuns", masterable: true },
  { uniqueName: `${W}CodaHirudo`, name: "Coda Hirudo", category: "x", productCategory: "LongGuns", masterable: true },
];
const row = (u: string, quantity: number, mastered: boolean): InventoryRow => {
  const c = CATALOG.find((x) => x.uniqueName === u)!;
  return { item_id: u, name: c.name, category: "weapon", quantity, mastered, image_name: null, rank: null, max_rank: null };
};
const model = (rows: InventoryRow[], live?: Parameters<typeof buildModel>[1]) => buildModel({ observed_at: 1, inventory: rows, catalog: CATALOG, relics: [], prices: null } as Bundle, live);

test("the Builds age box: a number input's value is a number, empty is null; none of them throws", () => {
  assert.equal(ageFromInput(90), 90);
  assert.equal(ageFromInput(0), 0);
  assert.equal(ageFromInput(null), 0, "emptied: never hidden");
  assert.equal(ageFromInput(""), 0);
  assert.equal(ageFromInput(" 45 "), 45);
  assert.equal(ageFromInput(-3), 730, "an odd value falls back to the default");
  assert.equal(ageFromInput("abc"), 730);
  assert.equal(ageFromInput(1e9), 36500);
});

test("Not needed: an unmastered item held twice is not said to be mastered", () => {
  const r = notNeeded(model([row(`${W}Latron`, 2, false)]), []);
  assert.equal(r.go.length, 1);
  assert.equal(r.go[0].copies, 1);
  assert.doesNotMatch(r.go[0].why, /mastered/i);
  assert.match(r.go[0].why, /keep 1 copy to level it/);
  const done = notNeeded(model([row(`${W}Latron`, 2, true)]), []);
  assert.match(done.go[0].why, /it's mastered: one is enough/);
});

test("Not needed: a spare Dual Coda weapon is fused like a Coda one, not sold", () => {
  for (const u of [`${W}DualCodaTorxica`, `${W}CodaHirudo`]) {
    const r = notNeeded(model([row(u, 2, true)]), []);
    assert.equal(r.go.length, 0, u);
    assert.match(r.kept[0].why, /Valence Fusion/, u);
  }
});

test("a build's count: lines that couldn't be checked aren't done, and are said apart", () => {
  const lines = (...have: string[]) => have.map((h) => ({ have: h })) as never;
  const none = { endo: 0, credits: 0, costUnknown: [] };
  const a = buildCount({ lines: lines("ok", "ok", "unknown", "missing"), todo: 1, unchecked: 1, ...none });
  assert.deepEqual([a.have, a.of, a.todo, a.unchecked], [2, 3, 1, 1]);
  assert.equal(buildStatus(a), "1 missing, 1 couldn't be checked");
  const b = buildCount({ lines: lines("ok", "unknown"), todo: 0, unchecked: 1, ...none });
  assert.deepEqual([b.have, b.of], [1, 1]);
  assert.equal(readyBuild(b), false, "not ready while a line couldn't be checked");
  assert.equal(buildStatus(b), "None missing, 1 couldn't be checked");
  const c = buildCount({ lines: lines("ok", "ok"), todo: 0, unchecked: 0, ...none });
  assert.equal(readyBuild(c), true);
  assert.equal(buildStatus(c), "Complete");
});

test("Home's bounties: a listed board past its expiry has rotated; a rotating one never does", () => {
  const now = Date.parse("2026-10-31T20:00:00Z");
  assert.equal(boardRotated({ expiry: "2026-10-31T19:00:00Z", rotating: false }, now), true);
  assert.equal(boardRotated({ expiry: "2026-10-31T21:00:00Z", rotating: false }, now), false);
  assert.equal(boardRotated({ expiry: "2026-10-31T19:00:00Z", rotating: true }, now), false);
  assert.equal(boardRotated({ expiry: null, rotating: false }, now), false);
});

test("a relic held only refined is valued and counted as that refinement", () => {
  const out = (v: number) => [{ chance: 1, value: v }];
  const r: Pick<RelicRow, "owned" | "byRefinement"> = {
    owned: { Flawless: 3 },
    byRefinement: { Intact: { ev: 5, out: out(5) }, Flawless: { ev: 9.04, out: out(9.04) }, Radiant: { ev: 20, out: out(20) } },
  };
  assert.deepEqual(crackValue(r, 1), { v: 9, refinement: "Flawless" });
  assert.equal(crackValue({ ...r, owned: { Intact: 1, Radiant: 1 } }, 1).refinement, "Radiant");
  assert.equal(crackValue({ ...r, owned: { Intact: 1 } }, 1).v, 5);
  assert.equal(crackValue({ ...r, owned: { Exceptional: 2 } }, 1).v, null, "no value worked out for it");
  assert.equal(crackValue({ ...r, owned: { Exceptional: 2 } }, 1).refinement, "Exceptional");
});

test("Baro: a mod or arcane the catalog doesn't list is marked, a cosmetic isn't", () => {
  const live = {
    fissures: null, resurgence: null, resurgenceExpiry: null,
    baro: { activation: "2026-01-01T00:00:00Z", expiry: "2026-01-03T00:00:00Z", location: "Strata Relay (Earth)", inventory: [
      { uniqueName: "/Lotus/StoreItems/Upgrades/Mods/Warframe/BrandNewMod", item: "Brand New Mod", ducats: 100, credits: 1 },
      { uniqueName: "/Lotus/StoreItems/Upgrades/CosmeticEnhancers/Brand/NewArcane", item: "New Arcane", ducats: 200, credits: 1 },
      { uniqueName: "/Lotus/StoreItems/Upgrades/Skins/Thing", item: "Some Skin", ducats: 500, credits: 1 },
    ] },
  };
  const s = baroStock(model([], live as never));
  const mark = (n: string) => s.find((x) => x.name === n)!.mark;
  assert.equal(mark("Brand New Mod"), "unlisted");
  assert.equal(mark("New Arcane"), "unlisted");
  assert.equal(mark("Some Skin"), null);
});

test("ages in words: day 60 is 2 months, never 1 months", () => {
  const now = Date.UTC(2026, 5, 1);
  const day = 86_400_000;
  assert.equal(ago(now - 59 * day, now), "8 weeks ago");
  assert.equal(ago(now - 60 * day, now), "2 months ago");
  assert.equal(ago(now - 90 * day, now), "2 months ago");
  for (let d = 0; d < 800; d++) assert.doesNotMatch(ago(now - d * day, now), /^1 (months|weeks|days)/, `${d}`);
});
