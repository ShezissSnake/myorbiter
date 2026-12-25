// Edge cases that once went wrong: relics without refinements, gems named "Radiant", Necramech
// sets, items sold both as the blueprint and built, and the Orders search for sets that aren't prime.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel, gearSetParts } from "../src/lib/core/model";
import { craftVariantOf, heldFor, holdings, indexItems, type MarketItem } from "../src/lib/core/market";
import { splitRefinement } from "../src/lib/core/trades";
import { spareOf } from "../src/lib/core/views";
import { spareRows } from "../src/lib/core/spares";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const bundle = (inventory: InventoryRow[], catalog: unknown[] = []): Bundle => ({ observed_at: 1_700_000_000, inventory, catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } }) as unknown as Bundle;
const item = (o: Partial<MarketItem> & { name: string }): MarketItem => ({ id: o.name, slug: o.name.toLowerCase().replace(/ /g, "_"), maxRank: null, subtypes: null, tags: [], ...o }) as MarketItem;

test("a relic without refinements (Requiem Eterna) is held as intact", () => {
  const ETERNA = "/Lotus/Types/Game/Projections/T5VoidProjectionImmortalOmniA";
  const m = buildModel(bundle([inv(ETERNA, "Requiem Eterna Intact", "relic", 8)]));
  const it = item({ name: "Requiem Eterna Relic", gameRef: ETERNA, tags: ["relic", "requiem"], subtypes: ["intact", "exceptional", "flawless", "radiant"] });
  assert.deepEqual(holdings(m, it), [{ rank: null, subtype: "intact", count: 8 }]);
  assert.equal(heldFor(m, it, { rank: null, subtype: "intact" }), 8);
});

test("only a relic's name loses its refinement: Radiant Zodian is a gem", () => {
  assert.deepEqual(splitRefinement("Radiant Zodian"), { name: "Radiant Zodian", subtype: null });
  assert.deepEqual(splitRefinement("Axi A1 Relic [Radiant]"), { name: "Axi A1 Relic", subtype: "radiant" });
  assert.deepEqual(splitRefinement("Lith G1 Radiant"), { name: "Lith G1", subtype: "radiant" });
  // Every era in ERAS: Vanguard's relics are relics too, in any case.
  assert.deepEqual(splitRefinement("Vanguard C1 Radiant"), { name: "Vanguard C1", subtype: "radiant" });
  assert.deepEqual(splitRefinement("vanguard c1 flawless"), { name: "vanguard c1", subtype: "flawless" });
  assert.deepEqual(splitRefinement("Requiem IV Exceptional"), { name: "Requiem IV", subtype: "exceptional" });
  // A word that only looks like an era isn't one.
  assert.deepEqual(splitRefinement("Lithos Radiant"), { name: "Lithos Radiant", subtype: null });
});

test("a Necramech set is its Capsule, Casing and so on: not the blueprint, which the market's set leaves out", () => {
  const VOIDRIG = "/Lotus/Powersuits/EntratiMech/NecroMech";
  const MECH = "/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/Mechs/";
  const m = buildModel(bundle([], [{
    uniqueName: VOIDRIG, name: "Voidrig", category: "Misc", masterable: true,
    components: [
      { uniqueName: "/Lotus/Types/Recipes/DeimosRecipes/Mechs/NecromechBlueprint", name: "Blueprint", itemCount: 1 },
      { uniqueName: `${MECH}NecromechPartSystemsItem`, name: "Voidrig Capsule", itemCount: 1 },
      { uniqueName: `${MECH}NecromechPartChassisItem`, name: "Voidrig Casing", itemCount: 1 },
      { uniqueName: "/Lotus/Types/Items/MiscItems/Morphic", name: "Morphics", itemCount: 10 },
    ],
  }]));
  assert.deepEqual(gearSetParts(m, VOIDRIG)?.map((p) => p.name), ["Voidrig Capsule", "Voidrig Casing"]);
});

test("a part sold both as the blueprint and built is listed as the variant you hold", () => {
  const BARREL = "/Lotus/Types/Recipes/Weapons/WeaponParts/CrpArSniperBarrel";
  const LIMB = "/Lotus/Types/Recipes/Weapons/WeaponParts/DaxDuviriAsymmetricalLongBowLowerLimbBlueprint";
  const idx = indexItems([
    item({ name: "Ambassador Barrel", gameRef: BARREL, subtypes: ["blueprint", "crafted"], tags: ["weapon", "component"] }),
    item({ name: "Cinta Lower Limb Blueprint", gameRef: LIMB, subtypes: ["crafted", "blueprint"], tags: ["weapon", "blueprint"] }),
  ]);
  assert.deepEqual(craftVariantOf(idx, `${BARREL}Blueprint`)?.subtype, "blueprint");
  assert.deepEqual(craftVariantOf(idx, BARREL)?.subtype, "crafted");
  assert.deepEqual(craftVariantOf(idx, LIMB)?.subtype, "blueprint");
  assert.deepEqual(craftVariantOf(idx, LIMB.replace(/Blueprint$/, ""))?.subtype, "crafted");
  const m = buildModel(bundle([inv(`${BARREL}Blueprint`, "Ambassador Barrel Blueprint", "blueprint", 3), inv(BARREL, "Ambassador Barrel", "resource", 2)]));
  const amb = idx.byName.get("ambassador barrel")!;
  assert.deepEqual(holdings(m, amb), [{ rank: null, subtype: "blueprint", count: 3 }, { rank: null, subtype: "crafted", count: 2 }]);
  assert.equal(heldFor(m, amb, { rank: null, subtype: "crafted" }), 2);
  const rows = spareRows(m, idx).filter((r) => r.name === "Ambassador Barrel");
  assert.deepEqual(rows.map((r) => [r.subtype, r.quantity]).sort(), [["blueprint", 3], ["crafted", 2]]);
});

test("the Orders search counts sets that aren't prime by what you hold", () => {
  const m = buildModel(bundle([]));
  assert.equal(spareOf(m, "Mandonel Set", ["weapon", "set"]), null);
  assert.deepEqual(spareOf(m, "Rhino Prime Set", ["warframe", "set", "prime"]), { rank: null, quantity: 0 });
});

test("a fissure the log hasn't mentioned in 45 minutes is over", async () => {
  const { inFissure } = await import("../src/lib/core/mission");
  const start = 1_793_600_000;
  const ms = (relics: string[], last: number | null) => ({ relics, last_event: last, session_start: start }) as never;
  const now = (start + 3600) * 1000;
  assert.equal(inFissure(ms(["/a"], 3500), now), true, "100 s ago");
  assert.equal(inFissure(ms(["/a"], 600), now), false, "50 min ago");
  assert.equal(inFissure(ms([], 3500), now), false, "no relics loaded");
  // No clock: the log can't tell how long ago, so the fissure's own expiry does.
  const at = (mins: number) => [{ id: "f", node: "Ukko (Void)", missionType: "Capture", enemy: "Corrupted", tier: "Lith", tierNum: 1, isStorm: false, isHard: false, expiry: new Date(now + mins * 60_000).toISOString() }];
  const noClock = { mission: "Ukko (Void)", relics: ["/a"], last_event: 10, session_start: null } as never;
  assert.equal(inFissure(noClock, now, at(20)), true, "no clock, its fissure still open: live");
  assert.equal(inFissure(noClock, now, at(-1)), false, "no clock, its fissure ended: over");
  assert.equal(inFissure(noClock, now), false, "no clock and no fissure list: nothing says it's live");
});

test("trades left today: your rank's worth, counted since 00:00 UTC", async () => {
  const { tradeAllowance, daysToTrade } = await import("../src/lib/core/tradeLimit");
  const now = Date.UTC(2026, 10, 3, 15, 0);
  const t = (h: number, d = 3) => ({ at: Date.UTC(2026, 10, d, h, 0) });
  const a = tradeAllowance([t(1), t(9), t(14), t(23, 2), t(16)], 24, now);
  assert.equal(a.used, 3, "yesterday's and a later one don't count");
  assert.equal(a.left, 21);
  assert.equal(a.resets, Date.UTC(2026, 10, 4));
  assert.equal(tradeAllowance([], null, now).left, null);
  assert.equal(tradeAllowance([], 1, now).limit, 0, "trading starts at rank 2");
  assert.equal(daysToTrade(4840, 24), 34);
});

test("a recruiting line for a relic share", async () => {
  const { recruitLine } = await import("../src/lib/core/recruit");
  assert.equal(recruitLine("Axi C12", "Radiant"), "H Axi C12 rad 4b4", "4b4: four of the same relic");
  assert.equal(recruitLine("Lith O4", "Intact", 2), "H Lith O4 int 4b4 2/4", "and the head count");
});
