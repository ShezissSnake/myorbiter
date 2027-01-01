// A curse on Impact, Puncture or Slash: what it costs goes by how much of the weapon's damage that
// type is, on the card, in keep-or-take and on Builds alike. The weapon, its damage and every roll
// are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import * as rivens from "../src/lib/core/rivens";
import { idealRiven, rivenFit } from "../src/lib/core/builds/riven";
import type { Bundle, CatalogItem } from "../src/lib/core/types";

const { curseWord, parseRiven, rivenTables, rollChoice, rollScore } = rivens;
type RivenRaw = rivens.RivenRaw;

const TYPE = "/Lotus/Upgrades/Mods/Randomized/PlayerMeleeWeaponRandomModRare";
const BLADE = "/Example/Weapons/ExampleBlade";
const MID = Math.round(0x3fffffff / 2);
const at = (...tags: string[]) => tags.map((Tag) => ({ Tag, Value: MID }));
const CC = "WeaponCritChanceMod", CD = "WeaponCritDamageMod", DMG = "WeaponMeleeDamageMod";
const SLASH = "WeaponSlashDamageMod", IMPACT = "WeaponImpactDamageMod", PUNCTURE = "WeaponArmorPiercingDamageMod";
const STATS = [[CC, 0.01, "Critical Chance"], [CD, 0.005, "Critical Damage"], [DMG, 0.0183, "Melee Damage"], [SLASH, 0.0133, "Slash"], [IMPACT, 0.0133, "Impact"], [PUNCTURE, 0.0133, "Puncture"], ["WeaponRecoilReductionMod", -0.01, "Weapon Recoil"]] as const;

const MOSTLY_SLASH = { impact: 7.1, puncture: 14.2, slash: 120.7 };
/** What the catalog gives a Zaw's strike or a Kitgun's chamber for its damage, with a total of 0: not what it deals. */
const STAND_IN = { magnetic: 0.50006479 };
/** The catalog with one weapon dealing `damage` (none, or the stand-in: the catalog doesn't say what it deals). */
function world(damage: Record<string, number> | undefined) {
  const blade = { uniqueName: BLADE, name: "Example Blade", category: "Melee", masterable: true, criticalChance: 0.25, criticalMultiplier: 2.2, procChance: 0.1, totalDamage: damage === STAND_IN ? 0 : 142, ...(damage ? { damage } : {}) } as unknown as CatalogItem;
  const mod = { uniqueName: TYPE, name: "Melee Riven Mod", category: "Mods", rivenStats: STATS.map(([tag, value, name]) => ({ tag, value, prefix: "exa", suffix: "ple", locTag: `|val|% ${name}` })) } as unknown as CatalogItem;
  const m = buildModel({ observed_at: 1, inventory: [], catalog: [mod, blade], relics: [], prices: { prices: {}, max_rank_prices: {} } } as Bundle);
  return { m, blade, tables: rivenTables(m.catalogByUnique.values()) };
}
const raw = (buffs: string[], curse: string | null): RivenRaw => ({ type: TYPE, id: "r", fp: { compat: BLADE, lvl: 8, buffs: at(...buffs), curses: curse ? at(curse) : [] } });
const cursed = (damage: Record<string, number> | undefined, curse: string | null) => {
  const w = world(damage);
  const r = parseRiven(w.m, w.tables, raw([CC, CD, DMG], curse))!;
  return { ...w, r, curse: r.stats.find((s) => !s.buff)! };
};
/** Two buffs and no curse, offered three buffs and `curse`. */
const cycling = (damage: Record<string, number> | undefined, curse: string) => {
  const w = world(damage);
  return rollChoice(w.m, w.tables, { ...raw([CC, CD], null), pending: { buffs: at(CC, CD, DMG), curses: at(curse), rerolls: 1 } })!;
};

test("keep or take: a third buff doesn't pay for a curse that takes away most of the weapon's damage", () => {
  const c = cycling(MOSTLY_SLASH, SLASH);
  assert.equal(c.next.stats.at(-1)!.display, "-107.7%");
  assert.equal(c.verdict, "keep", c.why);
  assert.equal(c.why, "The one it has is better: Critical Chance leads it, with no curse.");
});

test("a better roll whose Slash curse costs something says so", () => {
  const w = world(MOSTLY_SLASH);
  const c = rollChoice(w.m, w.tables, { ...raw(["WeaponRecoilReductionMod"], null), pending: { buffs: at(CC, CD, DMG), curses: at(SLASH), rerolls: 1 } })!;
  assert.equal(c.why, "The new roll is better: Critical Chance leads it, though its Slash curse hurts.");
});

test("a physical curse is taken off by the type's share of the damage: nothing under a quarter", () => {
  const score = (damage: Record<string, number> | undefined, curse: string | null) => rollScore(cursed(damage, curse).r);
  const clean = score(MOSTLY_SLASH, null);
  const half = score({ impact: 50, slash: 50 }, SLASH);
  assert.ok(score(MOSTLY_SLASH, SLASH) < half && half < score({ impact: 75, slash: 25 }, SLASH), "the more of it the weapon deals, the more it costs");
  assert.equal(half, score(MOSTLY_SLASH, CC), "half the damage costs as much as a crit curse");
  assert.ok(score({ impact: 75, slash: 25 }, SLASH) < clean, "a quarter costs something");
  assert.equal(score({ impact: 76, slash: 24 }, SLASH), clean);
  assert.equal(score(MOSTLY_SLASH, IMPACT), clean);
  assert.ok(score(undefined, SLASH) < clean, "not known how much of it the weapon deals: not free");
});

test("the card's word follows the weapon: Slash hurts a weapon that deals it, Impact at 5% is harmless", () => {
  const word = (damage: Record<string, number> | undefined, tag: string) => {
    const { curse } = cursed(damage, tag);
    return curseWord(curse.tag, curse.share);
  };
  assert.equal(word(MOSTLY_SLASH, SLASH), "hurts");
  assert.equal(word(MOSTLY_SLASH, IMPACT), "harmless");
  assert.equal(word(MOSTLY_SLASH, PUNCTURE), "harmless");
  assert.equal(word({ impact: 60, puncture: 40 }, PUNCTURE), "hurts");
  // An element counts in the damage; a type the weapon doesn't deal is none of it.
  assert.equal(word({ slash: 20, blast: 80 }, SLASH), "harmless");
  assert.equal(word({ electricity: 62 }, SLASH), "harmless");
  // An even quarter that the catalog's figures put a hair under is still a quarter.
  assert.equal(word({ impact: 15, puncture: 30.0000004, slash: 14.9999999 }, SLASH), "hurts");
  // No damage by type in the catalog: such a curse usually rolls on a quarter or more.
  assert.equal(word(undefined, SLASH), "hurts");
  // Other curses are as they were.
  assert.equal(word(MOSTLY_SLASH, "WeaponRecoilReductionMod"), "harmless");
  assert.equal(word(MOSTLY_SLASH, CC), "hurts");
});

test("the same riven goes by the catalog's damage of the day: once an update moves it off Slash, the curse is harmless", () => {
  assert.equal(cycling(MOSTLY_SLASH, SLASH).verdict, "keep");
  const after = cycling({ impact: 120.7, puncture: 14.2, slash: 7.1 }, SLASH);
  assert.equal(after.verdict, "take");
  assert.equal(after.why, "The new roll is better: Critical Chance leads it, and its Slash curse costs little.");
  assert.equal(cycling(MOSTLY_SLASH, "WeaponRecoilReductionMod").why, "The new roll is better: Critical Chance leads it, and its Weapon Recoil curse costs nothing.");
});

test("a Zaw's strike or a Kitgun's chamber: the catalog's stand-in damage is not known, not 0%, until it has real figures", () => {
  for (const [tag, label] of [[SLASH, "Slash"], [IMPACT, "Impact"], [PUNCTURE, "Puncture"]] as const) {
    const { blade, r, curse } = cursed(STAND_IN, tag);
    assert.equal(curse.share, null, label);
    assert.equal(curseWord(curse.tag, curse.share), "hurts");
    assert.match(rivens.curseNote(curse, r.weapon), new RegExp(`^A curse on ${label}: how much of Example Blade's damage that is isn't known`));
    assert.equal(rollScore(r), rollScore(cursed(undefined, tag).r), "as a weapon with no damage in the catalog");
    const ideal = idealRiven(blade);
    assert.equal(rivenFit(r, ideal).text, `3 of 3 wanted stats, a negative that hurts (−${label})`);
    assert.ok(!ideal.negatives.some((n) => n.tags.includes(tag)), `Builds doesn't name ${label} harmless`);
  }
  assert.doesNotMatch(cycling(STAND_IN, SLASH).why, /costs (little|nothing)/);
  // The same weapon once the catalog says what it deals: a half of it Slash, a twentieth Impact.
  const real = { impact: 10, puncture: 90, slash: 100 };
  const slash = cursed(real, SLASH), impact = cursed(real, IMPACT);
  assert.equal(slash.curse.share, 0.5);
  assert.equal(curseWord(slash.curse.tag, slash.curse.share), "hurts");
  assert.equal(impact.curse.share, 0.05);
  assert.equal(curseWord(impact.curse.tag, impact.curse.share), "harmless");
  assert.equal(rivenFit(impact.r, idealRiven(impact.blade)).text, "3 of 3 wanted stats, harmless negative (−Impact)");
  assert.equal(cycling(real, IMPACT).why, "The new roll is better: Critical Chance leads it, and its Impact curse costs little.");
});

test("Builds and the Rivens page say the same of a physical curse", () => {
  for (const [damage, tag, says] of [
    [MOSTLY_SLASH, SLASH, "a negative that hurts (−Slash)"],
    [MOSTLY_SLASH, IMPACT, "harmless negative (−Impact)"],
    [undefined, SLASH, "a negative that hurts (−Slash)"],
  ] as const) {
    const { blade, r, curse } = cursed(damage, tag);
    const fit = rivenFit(r, idealRiven(blade));
    assert.equal(fit.text, `3 of 3 wanted stats, ${says}`);
    assert.equal(fit.negative, curseWord(curse.tag, curse.share));
  }
});

test("hovering the word says how much of the weapon's damage the curse is on", () => {
  const note = (damage: Record<string, number> | undefined, tag: string) => {
    const { r, curse } = cursed(damage, tag);
    return rivens.curseNote(curse, r.weapon);
  };
  assert.equal(note(MOSTLY_SLASH, SLASH), "A curse on Slash, which is 85% of Example Blade's damage: it costs you something. Rolled 50% of the way to the mildest curse");
  assert.equal(note(MOSTLY_SLASH, IMPACT), "A curse on Impact, which is 5% of Example Blade's damage: it costs little");
  assert.equal(note(undefined, SLASH), "A curse on Slash: how much of Example Blade's damage that is isn't known, but it's usually a quarter or more when a riven rolls this curse, so it likely costs you something. Rolled 50% of the way to the mildest curse");
  assert.equal(note(MOSTLY_SLASH, CC), "A curse on Critical Chance, which players want on a riven: it costs you something. Rolled 50% of the way to the mildest curse");
  assert.equal(note(MOSTLY_SLASH, "WeaponRecoilReductionMod"), "A curse on Weapon Recoil, which hardly matters on most builds: it costs next to nothing");
});
