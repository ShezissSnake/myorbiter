import { test } from "node:test";
import assert from "node:assert/strict";
import { auctionItemFor, auctionOf, gradeAuction, gradeOf, isAuctionOf, marketValue, mayBeAuctionOf, parseMyAuctions, statValue, type AuctionItem, type Riven, type RivenAuction, type RivenMeta, type RivenStatDef } from "../src/lib/core/rivens";

const meta: RivenMeta = {
  weapons: [{ slug: "okina", gameRef: "/Lotus/Weapons/Tenno/Melee/Okina", name: "Okina", group: "primary", rivenType: "melee" }],
  attributes: [
    { slug: "critical_damage", gameRef: "WeaponCritDamageMod", name: "Critical Damage", unit: "percent" },
    { slug: "channeling_efficiency", gameRef: "WeaponMeleeComboEfficiencyMod", name: "Heavy Attack Efficiency", unit: "percent" },
    { slug: "damage_vs_grineer", gameRef: "WeaponFactionDamageGrineer", name: "Damage to Grineer", unit: "multiply" },
    { slug: "range", gameRef: "WeaponMeleeRangeIncMod", name: "Range", unit: "seconds" },
  ],
};
const stat = (tag: string, value: number, buff = true) => ({ tag, label: tag, display: "", value, buff, quality: 0.5, grade: "B", spliced: false });
const riven: Riven = {
  id: "r1", type: "PlayerMeleeWeaponRandomModRare", kind: "Melee", weapon: "Okina", weaponUnique: "/Lotus/Weapons/Tenno/Melee/Okina", image: null,
  name: "Cali-Acritio", rank: 8, rerolls: 221, mastery: 13, polarity: "vazarin",
  stats: [stat("WeaponCritDamageMod", 0.961), stat("WeaponMeleeRangeIncMod", 1.23), stat("WeaponMeleeComboEfficiencyMod", -0.634, false)],
  quality: 0.5, grade: "B", spliced: false, companion: false,
};

test("a riven in warframe.market's auction form, in the numbers the site shows", () => {
  const made = auctionItemFor(meta, riven);
  assert.ok("item" in made);
  assert.deepEqual(made.item, {
    type: "riven", weapon_url_name: "okina", name: "cali-acritio", mastery_level: 13, mod_rank: 8, re_rolls: 221, polarity: "vazarin",
    attributes: [
      { url_name: "critical_damage", positive: true, value: 96.1 },
      { url_name: "range", positive: true, value: 1.23 },
      { url_name: "channeling_efficiency", positive: false, value: -63.4 },
    ],
  });
  assert.equal(marketValue(meta, "damage_vs_grineer", -0.16), 0.84);
});

test("a riven the site can't take says why", () => {
  const made = auctionItemFor(meta, { ...riven, stats: [...riven.stats, stat("WeaponSomethingNew", 0.2)] });
  assert.ok("error" in made && /no stat for WeaponSomethingNew/.test(made.error));
  const nowhere = auctionItemFor(meta, { ...riven, weapon: "Mystery", weaponUnique: "/X" });
  assert.ok("error" in nowhere && /doesn't list rivens for Mystery/.test(nowhere.error));
});

test("your open auction for a riven is found by weapon and name", () => {
  const mine = parseMyAuctions([
    { id: "a1", starting_price: 100, buyout_price: 150, top_bid: 120, closed: false, visible: true, note_raw: "", minimal_reputation: 0, updated: "", item: { type: "riven", weapon_url_name: "okina", name: "cali-acritio" } },
    { id: "a2", starting_price: 50, buyout_price: 50, closed: true, item: { type: "riven", weapon_url_name: "okina", name: "cali-acritio" } },
    { id: "a3", item: { type: "lich" } },
  ]);
  assert.equal(mine.length, 2);
  assert.equal(auctionOf(meta, riven, mine)?.id, "a1", "the closed one doesn't count");
  assert.equal(mine[0].topBid, 120);
});

test("an auction sent without its rank: said to have none, and matched to a riven as before", () => {
  const made = auctionItemFor(meta, { ...riven, rank: 0 });
  assert.ok("item" in made);
  const { mod_rank, ...item } = made.item;
  const [none] = parseMyAuctions([{ id: "n", closed: false, item }]);
  const [zero] = parseMyAuctions([{ id: "z", closed: false, item: { ...item, mod_rank } }]);
  assert.deepEqual([none.rank, zero.rank], [null, 0]);
  for (const a of [none, zero]) {
    assert.equal(isAuctionOf(a, made.item), true);
    assert.equal(isAuctionOf(a, { ...made.item, mod_rank: 8 }), false);
  }
});

// ---------------------------------------------------------------- stats shown the other way round

/**
 * warframe.market's riven attribute list (v2/riven/attributes): only `recoil` carries
 * `positiveIsNegative`; `ammo_efficiency` carries nothing, `chance_to_gain_combo_count` is `negativeOnly`.
 */
const signMeta: RivenMeta = {
  weapons: [
    { slug: "braton", gameRef: "/Lotus/Weapons/Tenno/Rifle/Braton", name: "Braton", group: "primary", rivenType: "rifle" },
    { slug: "okina", gameRef: "/Lotus/Weapons/Tenno/Melee/Okina", name: "Okina", group: "primary", rivenType: "melee" },
  ],
  attributes: [
    { slug: "critical_chance", gameRef: "WeaponCritChanceMod", name: "Critical Chance", unit: "percent" },
    { slug: "ammo_efficiency", gameRef: "WeaponAmmoEfficiency", name: "Ammo Efficiency", unit: "percent" },
    { slug: "recoil", gameRef: "WeaponRecoilReductionMod", name: "Weapon Recoil", unit: "percent" },
    { slug: "critical_damage", gameRef: "WeaponCritDamageMod", name: "Critical Damage", unit: "percent" },
    { slug: "chance_to_gain_combo_count", gameRef: "WeaponMeleeComboPointsOnHitMod", name: "Chance to Gain Combo Count", unit: "percent", negativeOnly: true },
    { slug: "multishot", gameRef: "WeaponFireIterationsMod", name: "Multishot", unit: "percent" },
    { slug: "status_chance", gameRef: "WeaponStunChanceMod", name: "Status Chance", unit: "percent" },
  ],
};
const RIFLE_DEFS: RivenStatDef[] = [
  { tag: "WeaponCritChanceMod", value: 0.016666001 },
  { tag: "WeaponAmmoEfficiency", value: -0.0049999999 },
  { tag: "WeaponRecoilReductionMod", value: -0.0099999998 },
  { tag: "WeaponCritDamageMod", value: 0.013333 },
  { tag: "WeaponFireIterationsMod", value: 0.0099999998 },
];
const MELEE_DEFS: RivenStatDef[] = [
  { tag: "WeaponCritDamageMod", value: 0.0099999998 },
  { tag: "WeaponMeleeComboPointsOnHitMod", value: -0.01165 },
  { tag: "WeaponCritChanceMod", value: 0.016666001 },
  { tag: "WeaponStunChanceMod", value: 0.0099999998 },
];
const signTables = new Map([["LotusRifleRandomModRare", RIFLE_DEFS], ["PlayerMeleeWeaponRandomModRare", MELEE_DEFS]]);

/** A rank 8 riven with these rolls ([tag, roll, buff]), its values as the game makes them. */
function rolled(weapon: string, defs: RivenStatDef[], rolls: [string, number, boolean][]): Riven {
  const nb = rolls.filter((x) => x[2]).length;
  const nc = rolls.length - nb;
  const stats = rolls.map(([tag, roll, buff]) => stat(tag, statValue(defs.find((d) => d.tag === tag)!, roll, buff, nb, nc, 8), buff));
  return { ...riven, weapon, weaponUnique: `/Lotus/Weapons/Tenno/X/${weapon}`, name: "Test-name", stats };
}
const listed = (made: AuctionItem): RivenAuction => ({ id: "x", price: 100, starting: 100, name: made.name, rank: 8, rerolls: 0, mr: 8, polarity: "madurai", attributes: made.attributes, seller: "ExamplePlayer", status: "ingame", updated: "" });

test("an Ammo Efficiency buff goes to a contract as the positive number the site and the card show, and grades back", () => {
  const r = rolled("Braton", RIFLE_DEFS, [["WeaponCritChanceMod", 0.8, true], ["WeaponAmmoEfficiency", 0.3, true]]);
  const made = auctionItemFor(signMeta, r);
  assert.ok("item" in made);
  const eff = made.item.attributes.find((a) => a.url_name === "ammo_efficiency")!;
  // 2 buffs, no curse, roll 0.3: 0.5346 × (0.9 + 0.06) = 51.3% on the card and on the site.
  assert.deepEqual(eff, { url_name: "ammo_efficiency", positive: true, value: 51.3 });
  const g = gradeAuction(signMeta, signTables, "braton", listed(made.item));
  assert.deepEqual(g.grades, [gradeOf(0.8), gradeOf(0.3)], "each stat grades as it rolled, none \"?\"");
});

test("an Ammo Efficiency curse goes as a negative number; a Weapon Recoil buff stays negative (positiveIsNegative)", () => {
  const r = rolled("Braton", RIFLE_DEFS, [["WeaponCritChanceMod", 0.5, true], ["WeaponRecoilReductionMod", 0.6, true], ["WeaponAmmoEfficiency", 0.2, false]]);
  const made = auctionItemFor(signMeta, r);
  assert.ok("item" in made);
  const by = (slug: string) => made.item.attributes.find((a) => a.url_name === slug)!;
  assert.ok(by("ammo_efficiency").value < 0 && !by("ammo_efficiency").positive);
  assert.ok(by("recoil").value < 0 && by("recoil").positive);
  const g = gradeAuction(signMeta, signTables, "braton", listed(made.item));
  assert.deepEqual(g.grades, [gradeOf(0.5), gradeOf(0.6), gradeOf(1 - 0.2)], "a smaller curse grades better");
});

test("a Chance to Gain Combo Count curse goes to a contract as the negative number the site and the card show", () => {
  const r = rolled("Okina", MELEE_DEFS, [["WeaponCritDamageMod", 0.5, true], ["WeaponMeleeComboPointsOnHitMod", 0.5, false]]);
  assert.ok(r.stats[1].value > 0, "its raw value is positive");
  const made = auctionItemFor(signMeta, r);
  assert.ok("item" in made);
  const combo = made.item.attributes.find((a) => a.url_name === "chance_to_gain_combo_count")!;
  assert.equal(combo.value, marketValue(signMeta, "chance_to_gain_combo_count", -r.stats[1].value));
  assert.ok(combo.value < 0 && !combo.positive);
  assert.deepEqual(gradeAuction(signMeta, signTables, "okina", listed(made.item)).grades, [gradeOf(0.5), gradeOf(0.5)]);
});

/** A rank 8 listing as warframe.market gives it back: the numbers its seller typed, in the site's direction. */
const siteListing = (attributes: RivenAuction["attributes"]): RivenAuction => ({ id: "s", price: 200, starting: 200, name: "test-name", rank: 8, rerolls: 5, mr: 10, polarity: "madurai", attributes, seller: "ExamplePlayer", status: "ingame", updated: "" });

test("listings as the site shapes them grade: a -94.9 Combo Count curse, a +54.5 Ammo Efficiency buff", () => {
  // +3 -1 melee riven: the curse spans -84.9% to -103.8% (wiki); -94.9 sits a little over the middle.
  const melee = gradeAuction(signMeta, signTables, "okina", siteListing([
    { url_name: "critical_chance", value: 170.0, positive: true },
    { url_name: "critical_damage", value: 100.0, positive: true },
    { url_name: "status_chance", value: 100.0, positive: true },
    { url_name: "chance_to_gain_combo_count", value: -94.9, positive: false },
  ]));
  assert.deepEqual(melee.grades, ["B", "B", "B", "B"]);
  // +3 -1 rifle riven: Ammo Efficiency spans +45.6% to +55.7% (wiki), so +54.5 is near the top;
  // a Multishot curse spans -72.9% to -89.1%, and -79.0 is a smaller one than the middle.
  const rifle = gradeAuction(signMeta, signTables, "braton", siteListing([
    { url_name: "critical_chance", value: 170.0, positive: true },
    { url_name: "ammo_efficiency", value: 54.5, positive: true },
    { url_name: "critical_damage", value: 135.0, positive: true },
    { url_name: "multishot", value: -79.0, positive: false },
  ]));
  assert.deepEqual(rifle.grades, ["B", "A+", "B", "B+"]);
  assert.notEqual(rifle.grade, "?");
  // With the old direction these were out of any range the riven could roll.
  const flipped = gradeAuction(signMeta, signTables, "braton", siteListing([{ url_name: "ammo_efficiency", value: -54.5, positive: true }]));
  assert.deepEqual(flipped.grades, ["?"]);
  // Sent without its rank, a number can't be told good from poor.
  // These would grade at rank 0.
  const l = siteListing([{ url_name: "critical_chance", value: 20.0, positive: true }, { url_name: "critical_damage", value: 16.0, positive: true }]);
  assert.ok(!gradeAuction(signMeta, signTables, "braton", { ...l, rank: 0 }).grades.includes("?"));
  assert.deepEqual(gradeAuction(signMeta, signTables, "braton", { ...l, rank: null }), { grades: ["?", "?"], grade: "?", quality: null });
});

test("an Ammo Efficiency riven put up with the old sign still counts as up, so Sell makes no second auction", () => {
  const r = rolled("Braton", RIFLE_DEFS, [["WeaponCritChanceMod", 0.8, true], ["WeaponAmmoEfficiency", 0.3, true]]);
  const made = auctionItemFor(signMeta, r);
  assert.ok("item" in made);
  const old = made.item.attributes.map((a) => (a.url_name === "ammo_efficiency" ? { ...a, value: -a.value } : a));
  const [mine] = parseMyAuctions([
    { id: "old", starting_price: 100, buyout_price: 100, closed: false, visible: true, item: { type: "riven", weapon_url_name: "braton", name: made.item.name, re_rolls: made.item.re_rolls, mastery_level: made.item.mastery_level, mod_rank: made.item.mod_rank, polarity: made.item.polarity, attributes: old } },
  ]);
  assert.equal(isAuctionOf(mine, made.item), false, "the values differ in sign");
  assert.equal(mayBeAuctionOf(mine, made.item), true);
  // Another riven of the same weapon and name, other stats: the old auction isn't exactly that one either.
  const other = auctionItemFor(signMeta, rolled("Braton", RIFLE_DEFS, [["WeaponCritChanceMod", 0.1, true], ["WeaponAmmoEfficiency", 0.9, true]]));
  assert.ok("item" in other);
  assert.equal(mayBeAuctionOf(mine, made.item, [other.item]), true);
});

test("a contract never carries a value MyOrbiter didn't read: a stat its tables lack, or a roll it can't read, refuses", () => {
  // A stat the market lists that the catalog's riven tables lack: parseRiven gives value 0 and "?".
  const unknown = auctionItemFor(meta, { ...riven, stats: [{ ...stat("WeaponCritDamageMod", 0), display: "?" }, riven.stats[1]] });
  assert.ok("error" in unknown && /couldn't read the value of the riven's WeaponCritDamageMod stat/.test(unknown.error));
  // A roll outside its range: parseRiven makes up a middle value, and no quality.
  const unread = auctionItemFor(meta, { ...riven, stats: [{ ...stat("WeaponCritDamageMod", 0.5), quality: null }, riven.stats[1]] });
  assert.ok("error" in unread && /couldn't read the value/.test(unread.error));
  // Its auction is still found by weapon and name, so the card shows it up and Sell stays shut.
  const up = parseMyAuctions([{ id: "u", closed: false, item: { type: "riven", weapon_url_name: "okina", name: "cali-acritio", attributes: [] } }]);
  assert.equal(auctionOf(meta, { ...riven, stats: [{ ...stat("WeaponCritDamageMod", 0), display: "?" }] }, up)?.id, "u");
});
