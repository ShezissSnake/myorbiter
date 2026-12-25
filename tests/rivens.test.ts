import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { checkFor, cycleCost, displayValue, gradeOf, KUVA_NOTE, kuvaLine, kuvaSpent, lastCycle, recordRivens, rivenAuctionsIn, rollChoice, rollKey, weaponSlug, parseRiven, priceCheck, rivenName, rivenTables, rollOf, searchFor, statValue, type Riven, type RivenMeta, type RivenStatDef } from "../src/lib/core/rivens";
import { auctionsIn } from "../src/lib/backend";
import type { Bundle, CatalogItem } from "../src/lib/core/types";

const def = (tag: string, value: number, prefix = "", suffix = "", locTag = "|val|% x"): RivenStatDef => ({ tag, value, prefix, suffix, locTag });
const MELEE = [def("WeaponMeleeDamageMod", 0.018300001, "visi", "ata", "|val|% Melee Damage"), def("WeaponElectricityDamageMod", 0.0099999998, "vexi", "tio"), def("WeaponFireRateMod", 0.0060999999, "croni", "dra"), def("WeaponArmorPiercingDamageMod", 0.0133, "insi", "cak")];
const PISTOL = [def("WeaponReloadSpeedMod", 0.0055550002, "feva", "tak"), def("WeaponProjectileSpeedMod", 0.0099999998, "conci", "nak"), def("WeaponFreezeDamageMod", 0.0099999998, "geli", "do")];
const RIFLE = [def("WeaponElectricityDamageMod", 0.0099999998, "vexi", "tio"), def("WeaponClipMaxMod", 0.0055550002, "arma", "tin"), def("WeaponStunChanceMod", 0.0099999998, "hexa", "dex"), def("WeaponAmmoMaxMod", 0.0055499999, "ampi", "bin", "|val|% Ammo Maximum"), def("WeaponCritChanceMod", 0.016666001, "crita", "cron", "|val|% Critical Chance (x2 for Heavy Attacks)"), def("WeaponCritDamageMod", 0.013333, "acri", "tis", "|val|% Critical Damage"), def("WeaponFactionDamageCorpus", 0.0049999999, "manti", "tron", "|val| Damage to Corpus")];

/** Values as the game showed them on three real rivens, at the dispositions they had then. */
function shown(defs: RivenStatDef[], buffs: [string, number][], curses: [string, number][], disposition: number) {
  const MAX = 0x3fffffff;
  const at = (tag: string) => defs.find((d) => d.tag === tag)!;
  return [
    ...buffs.map(([t, v]) => Math.round(statValue(at(t), v / MAX, true, buffs.length, curses.length, 8, disposition) * 1000) / 10),
    ...curses.map(([t, v]) => Math.round(statValue(at(t), v / MAX, false, buffs.length, curses.length, 8, disposition) * 1000) / 10),
  ];
}

test("riven values match what the game showed on real rivens", () => {
  assert.deepEqual(shown(MELEE, [["WeaponMeleeDamageMod", 40881867], ["WeaponElectricityDamageMod", 176959], ["WeaponFireRateMod", 257573658]], [["WeaponArmorPiercingDamageMod", 400514956]], 1.1), [154.2, 83.5, 53.7, -96.2]);
  assert.deepEqual(shown(PISTOL, [["WeaponReloadSpeedMod", 1031084030], ["WeaponProjectileSpeedMod", 979115818], ["WeaponFreezeDamageMod", 287446961]], [], 1.0), [40.9, 73.1, 64.4]);
  assert.deepEqual(shown(RIFLE, [["WeaponElectricityDamageMod", 258268665], ["WeaponClipMaxMod", 57385833], ["WeaponStunChanceMod", 590970762]], [["WeaponAmmoMaxMod", 462255655]], 1.3), [104, 55.5, 110.8, -48]);
});

test("a shown value works back to its roll, and rolls grade S to F", () => {
  const cc = RIFLE[4];
  const v = statValue(cc, 0.75, true, 2, 1, 8);
  assert.ok(Math.abs(rollOf(cc, v, true, 2, 1, 8) - 0.75) < 1e-9);
  assert.deepEqual([gradeOf(1), gradeOf(0.5), gradeOf(0), gradeOf(0.9)], ["S", "B", "F", "A+"]);
  assert.equal(displayValue("WeaponFactionDamageCorpus", 0.45), "×1.45");
  assert.equal(displayValue("WeaponCritChanceMod", 1.784), "+178.4%");
  assert.equal(displayValue("WeaponAmmoMaxMod", -0.48), "-48%");
});

test("a fingerprint becomes a named, graded riven for its weapon", () => {
  const catalog = [
    { uniqueName: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", name: "Rifle Riven Mod", category: "Mods", rivenStats: RIFLE } as unknown as CatalogItem,
    { uniqueName: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", name: "Braton Prime", category: "Primary", masterable: true, imageName: "BratonPrime.png" } as CatalogItem,
  ];
  const m = buildModel({ observed_at: 1, inventory: [], catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } } as Bundle);
  const tables = rivenTables(m.catalogByUnique.values());
  const MAX = 0x3fffffff;
  const r = parseRiven(m, tables, {
    type: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
    id: "a",
    fp: { compat: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", lvl: 8, lvlReq: 11, rerolls: 3, pol: "AP_ATTACK", buffs: [{ Tag: "WeaponCritChanceMod", Value: MAX }, { Tag: "WeaponCritDamageMod", Value: Math.round(MAX / 2) }], curses: [{ Tag: "WeaponAmmoMaxMod", Value: 0 }] },
  })!;
  assert.equal(r.weapon, "Braton Prime");
  assert.equal(r.kind, "Rifle");
  assert.equal(r.polarity, "madurai");
  assert.equal(r.name, "Critatis");
  assert.deepEqual(r.stats.map((s) => [s.label, s.grade]), [["Critical Chance", "S"], ["Critical Damage", "B"], ["Ammo Maximum", "S"]]);
  assert.equal(r.grade, "A−", "the buffs average 0.75");
  assert.equal(r.spliced, false);
  assert.equal(r.companion, false);
  const pet = parseRiven(m, tables, { type: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", id: "c", fp: { compat: "/Lotus/Types/Sentinels/SentinelWeapons/DethMachineRifle", lvl: 8, buffs: [{ Tag: "WeaponCritChanceMod", Value: MAX }] } })!;
  assert.ok(pet.companion, "a sentinel's weapon takes a rifle riven, and it's a companion one");
  const spliced = parseRiven(m, tables, { type: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", id: "b", fp: { compat: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", lvl: 8, buffs: [{ Tag: "WeaponCritChanceMod", Value: MAX }, { Tag: "WeaponCorrosiveDamageMod", Value: MAX }] } })!;
  assert.ok(spliced.spliced, "Corrosive only comes from Riven Splicing");
  assert.deepEqual(spliced.stats.map((s) => s.spliced), [false, true]);
  assert.equal(rivenName(RIFLE, [{ Tag: "WeaponCritDamageMod", Value: 1 }, { Tag: "WeaponCritChanceMod", Value: 9 }, { Tag: "WeaponStunChanceMod", Value: 5 }]), "Crita-hexatis");

  const meta: RivenMeta = {
    weapons: [{ slug: "braton_prime", gameRef: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", name: "Braton Prime", group: "primary", rivenType: "rifle" }],
    attributes: [{ slug: "critical_chance", gameRef: "WeaponCritChanceMod", name: "Critical Chance" }, { slug: "critical_damage", gameRef: "WeaponCritDamageMod", name: "Critical Damage" }, { slug: "ammo_maximum", gameRef: "WeaponAmmoMaxMod", name: "Ammo Maximum" }],
  };
  assert.deepEqual(searchFor(meta, r), { weapon: "braton_prime", positive: ["critical_chance", "critical_damage"], negative: "ammo_maximum" });
  const fam: RivenMeta = { weapons: [{ slug: "rubico", gameRef: "/x/Rubico", name: "Rubico", group: "primary", rivenType: "rifle" }, { slug: "kuva_bramma", gameRef: "/x/KB", name: "Kuva Bramma", group: "primary", rivenType: "rifle" }], attributes: [] };
  assert.equal(weaponSlug(fam, null, "Rubico Prime"), "rubico", "a Prime takes its family's riven");
  assert.equal(weaponSlug(fam, "/x/KB", "whatever"), "kuva_bramma");
  const a = (price: number | null) => ({ id: String(price), price, starting: price, name: "", rank: 8, rerolls: 0, mr: 8, polarity: "madurai", attributes: [], seller: "x", status: "ingame", updated: "" });
  assert.deepEqual(priceCheck([a(300), a(90), a(null), a(120), a(150), a(100)]), { lowest: 90, typical: 120, count: 5 });
});

test("Ammo Efficiency and Chance to Gain Combo Count show the other way round from their raw value, as the game shows them", () => {
  // Bases as the catalog has them: negative for these two and for Weapon Recoil.
  const ammo = def("WeaponAmmoEfficiency", -0.0049999999);
  const combo = def("WeaponMeleeComboPointsOnHitMod", -0.01165);
  const recoil = def("WeaponRecoilReductionMod", -0.0099999998);
  const ends = (d: RivenStatDef, buff: boolean, nb: number, nc: number) => [0, 1].map((u) => displayValue(d.tag, statValue(d, u, buff, nb, nc, 8)));
  // The game's wiki (Riven Mods), at rank 8: an Ammo Efficiency buff on a +2 −0 riven is 48.1% to
  // 58.8%; a Chance to Gain Combo Count curse on a +3 −1 riven −84.9% to −103.8%, on +2 −1 −56.1% to −68.5%.
  assert.deepEqual(ends(ammo, true, 2, 0), ["+48.1%", "+58.8%"]);
  assert.deepEqual(ends(combo, false, 3, 1), ["-84.9%", "-103.8%"]);
  assert.deepEqual(ends(combo, false, 2, 1), ["-56.1%", "-68.5%"]);
  assert.ok(displayValue(ammo.tag, statValue(ammo, 0.5, false, 2, 1, 8)).startsWith("-"), "an Ammo Efficiency curse is a minus");
  assert.ok(displayValue(recoil.tag, statValue(recoil, 0.5, true, 2, 1, 8)).startsWith("-"), "a Weapon Recoil buff stays a minus, as the game shows it");
  assert.equal(displayValue("WeaponAmmoMaxMod", -0.48), "-48%", "other stats keep their sign");

  // How good a roll is doesn't depend on the sign: a card's grade and keep score are the roll's.
  const catalog = [
    { uniqueName: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", name: "Rifle Riven Mod", category: "Mods", rivenStats: [...RIFLE, ammo] } as unknown as CatalogItem,
    { uniqueName: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", name: "Braton Prime", category: "Primary", masterable: true } as CatalogItem,
  ];
  const m = buildModel({ observed_at: 1, inventory: [], catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } } as Bundle);
  const MAX = 0x3fffffff;
  const r = parseRiven(m, rivenTables(m.catalogByUnique.values()), {
    type: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
    id: "e",
    fp: { compat: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", lvl: 8, buffs: [{ Tag: "WeaponCritChanceMod", Value: MAX }, { Tag: "WeaponAmmoEfficiency", Value: MAX }] },
  })!;
  const eff = r.stats.find((s) => s.tag === "WeaponAmmoEfficiency")!;
  assert.equal(eff.display, "+58.8%");
  assert.ok(eff.value < 0, "the raw value stays the game's");
  assert.deepEqual([eff.quality, eff.grade], [1, "S"]);
});

test("Kuva spent is the least the cycles can have cost", () => {
  // The wiki's own totals: 16,450 for the first nine cycles, 31,500 for the next nine.
  assert.equal(kuvaSpent(9), 16450);
  assert.equal(kuvaSpent(18) - kuvaSpent(9), 31500);
  // A cycle with a trait locked costs double and the riven doesn't record which were: the card says "at least".
  assert.equal(kuvaLine(3), "at least 3,100 Kuva spent · next roll 1,400");
  assert.equal(kuvaLine(12), `at least ${(16450 + 3 * 3500).toLocaleString("en")} Kuva spent · next roll 3,500`);
  assert.match(KUVA_NOTE, /^The least/);
  assert.match(KUVA_NOTE, /locked costs double/);
});

test("cycling: Kuva costs, and the roll before the last cycle", () => {
  assert.equal(kuvaSpent(0), 0);
  assert.equal(kuvaSpent(3), 900 + 1000 + 1200);
  assert.equal(kuvaSpent(11), 900 + 1000 + 1200 + 1400 + 1700 + 2000 + 2350 + 2750 + 3150 + 3500 + 3500);
  assert.equal(cycleCost(25), 3500);

  const catalog = [
    { uniqueName: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", name: "Rifle Riven Mod", category: "Mods", rivenStats: RIFLE } as unknown as CatalogItem,
    { uniqueName: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", name: "Braton Prime", category: "Primary", masterable: true } as CatalogItem,
  ];
  const m = buildModel({ observed_at: 1, inventory: [], catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } } as Bundle);
  const tables = rivenTables(m.catalogByUnique.values());
  const raw = (rerolls: number, cc: number) => ({
    type: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare",
    id: "r1",
    fp: { compat: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", lvl: 8, rerolls, buffs: [{ Tag: "WeaponCritChanceMod", Value: cc }], curses: [] },
  });
  let hist = recordRivens({}, [raw(2, 100)], 1)!;
  assert.equal(hist.r1.length, 1);
  assert.equal(recordRivens(hist, [raw(2, 100)], 2), null, "same roll, nothing to record");
  assert.equal(lastCycle(m, tables, raw(2, 100), hist), null, "one roll seen: nothing to compare");
  hist = recordRivens(hist, [raw(3, 0x3fffffff)], 3)!;
  const ch = lastCycle(m, tables, raw(3, 0x3fffffff), hist)!;
  assert.equal(ch.kept, false);
  assert.ok((ch.prev.quality ?? 1) < 0.01);
  hist = recordRivens(hist, [raw(4, 0x3fffffff)], 4)!;
  assert.equal(lastCycle(m, tables, raw(4, 0x3fffffff), hist)!.kept, true, "cycled but kept the old roll");
  assert.deepEqual(recordRivens(hist, [], 5), {}, "a riven you no longer have drops out");
});

test("DE's weekly riven trades: the file reads, and a riven finds its weapon's line", async () => {
  const { parseWeeklyRivens, tradesFor, tradeUrl } = await import("../src/lib/core/rivens");
  const text = `[
  { itemType: 'Rifle Riven Mod', compatibility: null, rerolled: false, avg: 68, stddev: 116, min: 10, max: 300, pop: 1, median: 10 },
  { itemType: 'Rifle Riven Mod', compatibility: 'Rubico', rerolled: false, avg: 133.36, stddev: 567.82, min: 5, max: 4300, pop: 4, median: 25 },
  { itemType: 'Rifle Riven Mod', compatibility: 'Rubico', rerolled: true, avg: 352.51, stddev: 816.94, min: 10, max: 4600, pop: 2, median: 100 },
  { itemType: 'Melee Riven Mod', compatibility: 'Vinquibus (Melee)', rerolled: true, avg: 50, stddev: 1, min: 20, max: 90, pop: 1 },
  { itemType: 'Melee Riven Mod', compatibility: 'Ack & Brunt', rerolled: false, avg: 40, stddev: 1, min: 20, max: 90, pop: 1, median: 30 },
]`;
  const t = parseWeeklyRivens(text);
  assert.equal(t.length, 5);
  assert.deepEqual([t[1].kind, t[1].weapon, t[1].median], ["Rifle", "Rubico", 25]);
  assert.equal(t[3].weapon, "Vinquibus", "the melee Vinquibus is listed as 'Vinquibus (Melee)'");
  assert.equal(t[3].median, null, "no median given");
  const r = tradesFor(t, "Rifle", "Rubico", true, null, null);
  assert.equal(r.same?.median, 100, "a cycled Rubico riven compares with cycled Rubico ones");
  assert.equal(r.other?.median, 25);
  assert.equal(tradesFor(t, "Melee", "Ack & Brunt", false, null, null).same?.median, 30);
  assert.equal(tradesFor(t, "Pistol", "Rubico", false, null, null).same, null, "another kind's line doesn't count");
  assert.equal(tradeUrl("xbox"), "https://www-static.warframe.com/repos/weeklyRivensXB1.json");
  // The real file's shape, if it ever becomes plain JSON.
  assert.equal(parseWeeklyRivens(JSON.stringify([{ itemType: "Zaw Riven Mod", compatibility: "Balla", rerolled: false, avg: 1, stddev: 0, min: 1, max: 1, pop: 1, median: 1 }]))[0].weapon, "Balla");
});

/** Lines of DE's weekly file, and warframe.market's riven weapons (the ones with rivens of their own). */
const weekly = (rows: [string, string, boolean, number][]) =>
  rows.map(([kind, weapon, rerolled, median]) => ({ kind, weapon, rerolled, median, avg: median, min: median, max: median, pop: 1 }));
const listedWeapons = (...names: string[]): RivenMeta => ({
  weapons: names.map((name) => ({ slug: name.toLowerCase().replace(/ /g, "_"), gameRef: `/Example/${name.replace(/ /g, "")}`, name, group: "primary", rivenType: "rifle" })),
  attributes: [],
});

test("a weapon with rivens of its own never shows another weapon's trades", async () => {
  const { tradesFor } = await import("../src/lib/core/rivens");
  // Each of these has its own rivens and no line this week; the weapon its name starts or ends with has.
  const meta = listedWeapons("Quanta", "Mutalist Quanta", "Kamas", "Dual Kamas");
  const t = weekly([["Rifle", "Quanta", false, 40], ["Rifle", "Quanta", true, 90], ["Melee", "Kamas", false, 30]]);
  for (const [kind, weapon] of [["Rifle", "Mutalist Quanta"], ["Melee", "Dual Kamas"]]) {
    const own = listedWeapons(weapon).weapons[0].gameRef;
    for (const rerolled of [false, true]) {
      assert.deepEqual(tradesFor(t, kind, weapon, rerolled, meta, own), { same: null, other: null }, `${weapon}: no trades of its own`);
      assert.deepEqual(tradesFor(t, kind, weapon, rerolled, meta, null), { same: null, other: null }, `${weapon}, known by name`);
    }
  }
  // The list knows it by its game path, whatever the catalog calls it.
  const renamed: RivenMeta = { weapons: [...meta.weapons, { slug: "example", gameRef: "/Example/Own", name: "Quanta Example", group: "primary", rivenType: "rifle" }], attributes: [] };
  assert.equal(tradesFor(t, "Rifle", "Mutalist Quanta", false, renamed, "/Example/Own").same, null);
  // Without the list, only the weapon's own lines count.
  assert.deepEqual(tradesFor(t, "Rifle", "Mutalist Quanta", false, null, null), { same: null, other: null });
  // Its own line, when it has one, is the one shown.
  const own = tradesFor(weekly([["Rifle", "Quanta", false, 40], ["Rifle", "Mutalist Quanta", false, 12]]), "Rifle", "Mutalist Quanta", false, meta, null);
  assert.deepEqual([own.same?.weapon, own.same?.median, own.other], ["Mutalist Quanta", 12, null]);
});

test("a variant with no rivens of its own shows its family's trades", async () => {
  const { tradesFor } = await import("../src/lib/core/rivens");
  // Neither variant is in the list of weapons with rivens of their own.
  const meta = listedWeapons("Rubico", "Quanta", "Mutalist Quanta");
  const t = weekly([["Rifle", "Rubico", false, 25], ["Rifle", "Rubico", true, 100], ["Rifle", "Quanta", false, 40], ["Rifle", "Mutalist Quanta", false, 12]]);
  const prime = tradesFor(t, "Rifle", "Rubico Prime", true, meta, "/Example/RubicoPrime");
  assert.deepEqual([prime.same?.weapon, prime.same?.median, prime.other?.median], ["Rubico", 100, 25]);
  assert.equal(tradesFor(t, "Rifle", "Quanta Vandal", false, meta, "/Example/QuantaVandal").same?.median, 40);
  // Its family had no trade either: none.
  assert.deepEqual(tradesFor(weekly([["Rifle", "Rubico", false, 25]]), "Rifle", "Quanta Vandal", false, meta, null), { same: null, other: null });
});

test("keep or take a cycled riven: crit and multishot beat reload and zoom, a zoom curse costs nothing", async () => {
  const { rollScore, statWant } = await import("../src/lib/core/rivens");
  assert.equal(statWant("WeaponCritChanceMod"), 3);
  assert.equal(statWant("WeaponWeakpointCriticalChance"), 1);
  assert.equal(statWant("WeaponElectricityDamageMod"), 2.5);
  assert.equal(statWant("WeaponZoomFovMod"), 0.4);
  const stat = (tag: string, buff: boolean, quality = 0.5) => ({ tag, label: tag, display: "", value: 0, buff, quality, grade: "B", spliced: false });
  const riven = (stats: ReturnType<typeof stat>[]) => ({ stats }) as unknown as import("../src/lib/core/rivens").Riven;
  const good = riven([stat("WeaponCritChanceMod", true), stat("WeaponFireIterationsMod", true), stat("WeaponZoomFovMod", false)]);
  const poor = riven([stat("WeaponReloadSpeedMod", true, 1), stat("WeaponClipMaxMod", true, 1), stat("WeaponProjectileSpeedMod", true, 1)]);
  const cursed = riven([stat("WeaponCritChanceMod", true), stat("WeaponFireIterationsMod", true), stat("WeaponDamageAmountMod", false)]);
  assert.ok(rollScore(good) > rollScore(poor));
  assert.ok(rollScore(good) > rollScore(cursed), "a damage curse hurts; a zoom one doesn't");
});

test("riven stats against the market: share of listings and asking price with and without", async () => {
  const { statMarket } = await import("../src/lib/core/rivens");
  const meta = { weapons: [], attributes: [{ slug: "critical_chance", gameRef: "WeaponCritChanceMod" }, { slug: "zoom", gameRef: "WeaponZoomFovMod" }] } as unknown as RivenMeta;
  const a = (price: number, ...stats: string[]) => ({ id: `${price}${stats}`, price, attributes: stats.map((url_name) => ({ url_name, value: 1, positive: true })) }) as never;
  const listed = [a(200, "critical_chance"), a(300, "critical_chance"), a(250, "critical_chance", "zoom"), a(20), a(30, "zoom"), a(25), a(40), a(35, "zoom")];
  const r = { stats: [{ tag: "WeaponCritChanceMod", buff: true }, { tag: "WeaponZoomFovMod", buff: true }] } as never;
  const m = statMarket(meta, r, listed)!;
  const crit = m.find((x) => x.slug === "critical_chance")!;
  assert.equal(crit.share, 3 / 8);
  assert.deepEqual([crit.withIt, crit.without, crit.sought], [250, 30, true]);
  const zoom = m.find((x) => x.slug === "zoom")!;
  assert.equal(zoom.sought, false);
  assert.equal(statMarket(meta, r, listed.slice(0, 5)), null, "too few listings to say");
});

test("price checks kept between runs come back the same, and only for the same platform and roll", async () => {
  const { packListed, packPrices, readSavedPrices, searchKey, unpackListed, unpackPrices, withSaved, checkedWhen } = await import("../src/lib/core/rivens");
  const auction = (price: number | null, buffs: string[]) => ({ id: "x", price, starting: null, name: "", rank: 0, rerolls: 0, mr: 0, polarity: "", attributes: [...buffs.map((url_name) => ({ url_name, value: 1, positive: true })), { url_name: "zoom", value: -1, positive: false }], seller: "s", status: "ingame", updated: "" });
  const similar = [auction(40, ["a"]), auction(null, []), auction(25, ["b"]), auction(90, ["a", "b"])];
  const listed = [auction(12, ["a"]), auction(30, ["b", "c"])];
  const now = Date.UTC(2026, 10, 1, 12);
  let s = readSavedPrices(null, "pc");
  s = withSaved(s, now, { id: "r1", key: searchKey("soma", ["b", "a"]), prices: packPrices(similar) }, { slug: "soma", listed: packListed(listed) });
  // Written and read back: the same price check, and the same buffs for "its stats on the market".
  const back = readSavedPrices(JSON.parse(JSON.stringify(s)), "pc");
  assert.deepEqual(priceCheck(unpackPrices(back.rivens.r1.prices)), priceCheck(similar));
  assert.equal(back.rivens.r1.key, "soma|a,b");
  assert.deepEqual(unpackListed(back.weapons.soma.listed).map((a) => [a.price, a.attributes.map((x) => x.url_name)]), [[12, ["a"]], [30, ["b", "c"]]]);
  // Another platform's, or a broken file: nothing kept.
  assert.deepEqual(readSavedPrices(back, "ps4").rivens, {});
  assert.deepEqual(readSavedPrices({ v: 1, platform: "pc", rivens: { r1: { key: 1 } }, weapons: [] }, "pc").rivens, {});
  // A month on, a riven not checked since (sold, say) drops out.
  const later = withSaved(back, now + 31 * 86_400_000, { id: "r2", key: "soma|c", prices: [5] });
  assert.deepEqual(Object.keys(later.rivens), ["r2"]);
  assert.deepEqual(later.weapons, {});
  assert.match(checkedWhen(now - 3600_000, now), /^today /);
  assert.match(checkedWhen(now - 86_400_000, now), /^yesterday /);
  assert.equal(checkedWhen(now - 3 * 86_400_000, now), "3 days ago");
});

test("item prices count as out of date once they're a day behind the newest figures", async () => {
  const { pricesBehind } = await import("../src/lib/core/timers");
  const now = Date.parse("2026-11-01T13:00:00Z");
  assert.equal(pricesBehind("2026-11-01", now), null, "today's");
  assert.equal(pricesBehind("2026-10-31", now), null, "yesterday's: the newest published");
  assert.equal(pricesBehind("2026-10-30", now), 1);
  assert.equal(pricesBehind("2026-10-28", now), 3);
  assert.equal(pricesBehind(null, now), null);
  assert.equal(pricesBehind("28 Oct", now), null);
});

test("a riven naming its family's Base path is the plain weapon's (the Hek's say QuadShotgunBase)", async () => {
  const { compatWeapon } = await import("../src/lib/core/rivens");
  const cat = (uniqueName: string, name: string) => ({ uniqueName, name, category: "Primary", masterable: true });
  const m = buildModel({
    observed_at: 1,
    inventory: [],
    catalog: [cat("/Lotus/Weapons/Tenno/Shotgun/QuadShotgun", "Hek"), cat("/Lotus/Weapons/Tenno/Shotgun/QuadShotgunPrime", "Hek Prime"), cat("/Lotus/Weapons/Tenno/Shotgun/DoubleBarrel", "Sobek")],
    relics: [],
    prices: null,
  } as Bundle);
  assert.equal(compatWeapon(m, "/Lotus/Weapons/Tenno/Shotgun/QuadShotgunBase")?.name, "Hek");
  assert.equal(compatWeapon(m, "/Lotus/Weapons/Tenno/Shotgun/QuadShotgunPrime")?.name, "Hek Prime", "an exact path stays itself");
  assert.equal(compatWeapon(m, "/Lotus/Weapons/Tenno/Shotgun/NothingBase"), undefined);
});

test("a new buyout keeps an auction what it was: no bidding stays no bidding", async () => {
  const { startingFor } = await import("../src/lib/core/rivens");
  assert.equal(startingFor({ starting: 500, buyout: 500 }, 600), 600, "fixed price: starts at the new buyout");
  assert.equal(startingFor({ starting: 200, buyout: 500 }, 600), 200, "taking bids: from where it was");
  assert.equal(startingFor({ starting: 200, buyout: 500 }, 150), 150, "never above the buyout");
});

test("a clock kept from yesterday still rolls forward, Orb Vallis included", async () => {
  const { cycleTimers } = await import("../src/lib/core/timers");
  const read = Date.parse("2026-11-01T08:00:00Z");
  const live = { fissures: null, resurgence: null, resurgenceExpiry: null, cycles: [{ key: "vallis", state: "warm", expiry: new Date(read + 60_000).toISOString() }] } as never;
  assert.equal(cycleTimers(live, read + 20 * 3_600_000).length, 1);
});

test("a riven cycle as TennoScope's overlay draws it", async () => {
  const { cycleOverlay } = await import("../src/lib/core/rivens");
  const roll = (name: string, grade: string) => ({ weapon: "Rubico Prime", name, grade, stats: [{ label: "Multishot", display: "+120.4%", grade: "A", buff: true, tag: "x", value: 1.2, quality: 0.8, spliced: false }] }) as never;
  const o = cycleOverlay("r|4", { current: roll("Crita-acridon", "C"), next: roll("Visi-critatis", "A-"), verdict: "take", why: "Multishot beats damage." }, 1000, 25_000);
  assert.equal(o.until, 26_000);
  assert.equal(o.next.name, "Rubico Prime Visi-critatis");
  assert.deepEqual(o.current.stats[0], { label: "Multishot", display: "+120.4%", grade: "A", buff: true });
  assert.equal(o.verdict, "take");
});

test("a curse is called harmless or hurts, not given a letter", async () => {
  const { curseWord } = await import("../src/lib/core/rivens");
  assert.equal(curseWord("WeaponAmmoMaxMod"), "harmless", "Zylok's −57.7% Ammo Maximum costs nothing");
  assert.equal(curseWord("WeaponZoomFovMod"), "harmless");
  assert.equal(curseWord("WeaponCritChanceMod"), "hurts");
  assert.equal(curseWord("WeaponFireDamageMod"), "hurts");
  assert.equal(curseWord("WeaponFireRateMod"), "hurts");
});

test("two Grimoire rivens: warframe.market names the slug twice, the weapon list offers it once", async () => {
  const { weaponChoices, weaponSlug } = await import("../src/lib/core/rivens");
  const meta: RivenMeta = {
    weapons: [
      { slug: "gammacor", gameRef: "/Lotus/Weapons/Gammacor", name: "Gammacor", group: "secondary", rivenType: "pistol" },
      { slug: "grimoire", gameRef: "/Lotus/Weapons/Tenno/Grimoire/TnDoppelgangerGrimoire", name: "Grimoire", group: "secondary", rivenType: "pistol" },
      { slug: "grimoire", gameRef: "/Lotus/Weapons/Tenno/Grimoire/TnGrimoire", name: "Grimoire", group: "secondary", rivenType: "pistol" },
    ],
    attributes: [],
  };
  // The list the page draws is keyed on the slug (Svelte's each_key_duplicate otherwise): unique.
  const slugs = weaponChoices(meta).map((w) => w.slug);
  assert.deepEqual(slugs, ["gammacor", "grimoire"]);
  assert.equal(new Set(slugs).size, slugs.length);
  // Both Grimoires' rivens still find the one slug.
  assert.equal(weaponSlug(meta, "/Lotus/Weapons/Tenno/Grimoire/TnGrimoire", "Grimoire"), "grimoire");
  assert.equal(weaponSlug(meta, "/Lotus/Weapons/Tenno/Grimoire/TnDoppelgangerGrimoire", "Grimoire"), "grimoire");
});

// ---------------------------------------------------------------- the similar search, and whose check it is

const SEARCH_META: RivenMeta = {
  weapons: [{ slug: "braton_prime", gameRef: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", name: "Braton Prime", group: "primary", rivenType: "rifle" }],
  attributes: [
    { slug: "zoom", gameRef: "WeaponZoomFovMod", name: "Zoom" },
    { slug: "reload_speed", gameRef: "WeaponReloadSpeedMod", name: "Reload Speed" },
    { slug: "critical_chance", gameRef: "WeaponCritChanceMod", name: "Critical Chance" },
    { slug: "critical_damage", gameRef: "WeaponCritDamageMod", name: "Critical Damage" },
    { slug: "multishot", gameRef: "WeaponFireIterationsMod", name: "Multishot" },
    { slug: "ammo_maximum", gameRef: "WeaponAmmoMaxMod", name: "Ammo Maximum" },
  ],
};
const st = (tag: string, quality: number | null, buff = true) => ({ tag, label: tag, display: "", value: 0.1, buff, quality, grade: "B", spliced: false });
const braton = (stats: ReturnType<typeof st>[]): Riven => ({
  id: "s", type: "LotusRifleRandomModRare", kind: "Rifle", weapon: "Braton Prime", weaponUnique: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", image: null, name: "X", rank: 8, rerolls: 1, mastery: 8, polarity: "madurai", stats, quality: 0.5, grade: "B", spliced: false, companion: false,
});

test("similar rivens are searched by the two best stats, not the first two as stored", () => {
  // Zoom and Reload first, as the game stored them; Critical Chance, the one players want, last.
  const r = braton([st("WeaponZoomFovMod", 0.9), st("WeaponReloadSpeedMod", 0.8), st("WeaponCritChanceMod", 0.1), st("WeaponAmmoMaxMod", 0.5, false)]);
  const q = searchFor(SEARCH_META, r);
  assert.deepEqual(q.positive.slice(0, 2), ["critical_chance", "zoom"], "crit first; of the two wanted alike, the better roll");
  assert.equal(q.negative, "ammo_maximum");
  // Wanted alike: the better roll first; tied, the riven's own order.
  assert.deepEqual(searchFor(SEARCH_META, braton([st("WeaponCritDamageMod", 0.2), st("WeaponFireIterationsMod", 0.9), st("WeaponCritChanceMod", 0.2)])).positive, ["multishot", "critical_damage", "critical_chance"]);
  // A stat the market has no slug for drops out before the two are taken.
  assert.deepEqual(searchFor(SEARCH_META, braton([st("WeaponSomethingNew", 1), st("WeaponZoomFovMod", 0.5), st("WeaponReloadSpeedMod", 0.5)])).positive, ["zoom", "reload_speed"]);
});

test("a price check is its roll's: a riven cycled since doesn't take it, one ranked up does", () => {
  const before = braton([st("WeaponCritChanceMod", 0.4), st("WeaponZoomFovMod", 0.7)]);
  const check = { auctions: [], roll: rollKey(before) };
  assert.equal(checkFor(check, before), check);
  const ranked: Riven = { ...before, rank: 3, stats: before.stats.map((s) => ({ ...s, value: s.value / 2 })) };
  assert.equal(checkFor(check, ranked), check, "the same roll at another rank");
  assert.equal(checkFor(check, braton([st("WeaponCritChanceMod", 0.9), st("WeaponZoomFovMod", 0.7)])), undefined, "cycled: the same stats, rolled otherwise");
  assert.equal(checkFor(check, braton([st("WeaponCritChanceMod", 0.4), st("WeaponReloadSpeedMod", 0.7)])), undefined, "cycled: another stat");
  assert.equal(checkFor(check, braton([st("WeaponCritChanceMod", 0.4), st("WeaponZoomFovMod", 0.7), st("WeaponAmmoMaxMod", 0.2, false)])), undefined, "a curse now");
  const noRoll: { auctions: never[]; roll?: string } = { auctions: [] };
  assert.equal(checkFor(noRoll, before), undefined, "a check that says no roll is no one's");
  assert.equal(checkFor(undefined, before), undefined);
});

test("riven search results are shape-checked: one odd listing is dropped, the rest stay", () => {
  const good = { id: "a", price: 90, starting: 90, name: "visi-critatis", rank: 8, rerolls: 2, mr: 10, polarity: "madurai", attributes: [{ url_name: "critical_chance", value: 120.5, positive: true }], seller: "ExamplePlayer", status: "ingame", updated: "x" };
  const list = rivenAuctionsIn([
    good,
    { ...good, id: "b", attributes: null },
    { ...good, id: "c", attributes: [{ url_name: "critical_chance", value: "lots", positive: true }] },
    { ...good, id: "d", attributes: [null] },
    { ...good, id: "e", price: "90" },
    { ...good, id: "f", price: null },
    null,
    42,
    { ...good, id: undefined },
  ]);
  assert.deepEqual(list.map((a) => a.id), ["a", "f"]);
  // A rank that didn't come isn't rank 0.
  assert.deepEqual(rivenAuctionsIn([good, { ...good, rank: 0 }, { ...good, rank: null }, { ...good, rank: undefined }, { ...good, rank: "8" }]).map((a) => a.rank), [8, 0, null, null, null]);
  assert.deepEqual(rivenAuctionsIn(null), []);
  assert.deepEqual(rivenAuctionsIn({ auctions: [good] }), []);
  // The page's own reader (backend.ts) goes through it.
  assert.deepEqual(auctionsIn([good, { ...good, id: "b", attributes: null }]).map((a) => a.id), ["a"]);
});

test("the close-call verdict says what the page shows: asking prices, not sales", () => {
  const catalog = [
    { uniqueName: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", name: "Rifle Riven Mod", category: "Mods", rivenStats: RIFLE } as unknown as CatalogItem,
    { uniqueName: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", name: "Braton Prime", category: "Primary", masterable: true } as CatalogItem,
  ];
  const m = buildModel({ observed_at: 1, inventory: [], catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } } as Bundle);
  const MAX = 0x3fffffff;
  const buffs = [{ Tag: "WeaponCritChanceMod", Value: Math.round(MAX / 2) }];
  const c = rollChoice(m, rivenTables(m.catalogByUnique.values()), { type: "/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare", id: "v", fp: { compat: "/Lotus/Weapons/Tenno/Rifle/BratonPrime", lvl: 8, buffs }, pending: { buffs, rerolls: 1 } } as never)!;
  assert.equal(c.verdict, "close");
  assert.match(c.why, /listed for decides/);
  assert.doesNotMatch(c.why, /sell for/);
});

test("until warframe.market's riven list is read, a variant's riven says its trades aren't read yet, not that none traded", async () => {
  const { noTradesWords, parseWeeklyRivens, tradesFor } = await import("../src/lib/core/rivens");
  const t = parseWeeklyRivens(JSON.stringify([{ itemType: "Rifle Riven Mod", compatibility: "Rubico", rerolled: false, median: 25, avg: 25, min: 25, max: 25, pop: 1 }]));
  // Without the list the variant has no line, whatever its plain weapon's rivens went for.
  assert.deepEqual(tradesFor(t, "Rifle", "Rubico Prime", false, null, "/Example/RubicoPrime"), { same: null, other: null });
  const unread = noTradesWords("Rubico Prime", "last week", false);
  assert.equal(unread.text, "warframe.market's riven list isn't read yet, so no trade figures for Rubico Prime rivens");
  assert.doesNotMatch(`${unread.text} ${unread.title}`, /traded|demand/);
  const read = noTradesWords("Rubico Prime", "last week", true);
  assert.equal(read.text, "No Rubico Prime rivens traded in game last week");
  assert.equal(read.title, "Digital Extremes' weekly figures list no in-game trade of a riven for this weapon last week: little demand");
  const tab = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");
  assert.match(tab, /noTradesWords\(r\.weapon, rivens\.tradesWeek \?\? "last week", !!rivens\.meta\)/);
});
