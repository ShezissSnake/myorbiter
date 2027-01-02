// Rivens, from the game's own fingerprints (passed through by the patched TennoScope): each stat's
// value as the game shows it, how good its roll is, and the riven's name.
//
// A stat's value is its base (per riven type and stat, from the catalog) × 10 × 1.5 × the
// weapon's disposition × the riven's buff/curse count factor × a roll between 0.9 and 1.1 ×
// (rank + 1). Since the 22 Oct 2026 hotfix every weapon's disposition is 1.2.
import type { Model } from "./model";
import type { CatalogItem } from "./types";
export { checkedWhen } from "./timers";

/** One stat on a riven as the game stores it: a tag and a roll from 0 to 0x3FFFFFFF. */
export interface RivenStatRaw {
  Tag: string;
  Value: number;
}

export interface RivenFingerprint {
  compat?: string;
  lim?: number;
  lvlReq?: number;
  lvl?: number;
  rerolls?: number;
  pol?: string;
  buffs?: RivenStatRaw[];
  curses?: RivenStatRaw[];
  [k: string]: unknown;
}

export interface RivenRaw {
  type: string;
  id: string;
  fp: RivenFingerprint;
  /** Mid-cycle: the new roll on offer, waiting for you to keep the old one or take it. */
  pending?: RivenFingerprint;
}

export interface RivenStatDef {
  tag: string;
  value: number;
  locTag?: string | null;
  prefix?: string | null;
  suffix?: string | null;
}

/** Every weapon's riven disposition since the 22 Oct 2026 hotfix. */
export const DISPOSITION = 1.2;
const MAX = 0x3fffffff;
const BUFF_ATTEN = [0, 1, 0.66000003, 0.5, 0.40000001, 0.34999999];
const CURSE_BY_BUFFS = [0, 1, 0.33000001, 0.5, 1.25, 1.5];
const FACTION = /FactionDamage/;
const PLAIN = new Set(["WeaponMeleeComboInitialBonusMod", "ComboDurationMod", "WeaponMeleeRangeIncMod", "WeaponPunctureDepthMod", "WeaponMeleeParryAngleMod"]);

/**
 * The stats only Riven Splicing makes (Update 44.1, October 2026): two of a riven's stats fused
 * into one of these. They can't roll by cycling, so a riven with one has been spliced.
 */
export const SPLICED_TAGS = new Set([
  "WeaponGasDamageMod", "WeaponCorrosiveDamageMod", "WeaponViralDamageMod", "WeaponRadiationDamageMod", "WeaponBlastDamageMod", "WeaponMagneticDamageMod",
  "WeaponFactionDamageOrokin", "WeaponFactionDamageTechrot", "WeaponFactionDamageScaldra",
  "WeaponWeakpointDamage", "WeaponWeakpointCriticalChance", "WeaponAmmoEfficiency", "WeaponMagazineReloadHolstered", "WeaponStatusDamage",
  "WeaponMeleeHeavyAttackDamageMod", "WeaponMeleeHeavyAttackChargeMod", "WeaponMeleeParryAngleMod", "WeaponMeleeSlamDamageMod",
]);

export const RIVEN_KIND: Record<string, string> = {
  LotusRifleRandomModRare: "Rifle",
  LotusShotgunRandomModRare: "Shotgun",
  LotusPistolRandomModRare: "Pistol",
  PlayerMeleeWeaponRandomModRare: "Melee",
  LotusArchgunRandomModRare: "Archgun",
  LotusModularPistolRandomModRare: "Kitgun",
  LotusModularMeleeRandomModRare: "Zaw",
};

export interface RivenStat {
  tag: string;
  label: string;
  /** The number the game shows: a percentage, a multiplier (×1.45) or a plain amount. */
  display: string;
  value: number;
  buff: boolean;
  /** How the roll sits in its range, 0 (worst) to 1 (best); a smaller curse is better. */
  quality: number | null;
  grade: string;
  /** A stat only Riven Splicing makes. */
  spliced: boolean;
  /** A curse on Impact, Puncture or Slash: how much of the weapon's damage that is (`damageShare`). */
  share?: number | null;
}

export interface Riven {
  id: string;
  type: string;
  kind: string;
  weapon: string;
  weaponUnique: string | null;
  image: string | null;
  name: string;
  rank: number;
  rerolls: number;
  mastery: number;
  polarity: string | null;
  stats: RivenStat[];
  /** Average roll quality of the buffs, 0..1. */
  quality: number | null;
  grade: string;
  /** Has a stat from Riven Splicing. */
  spliced: boolean;
  /** For a companion's weapon (a sentinel's or MOA's gun, a hound's claws…). */
  companion: boolean;
}

/**
 * Impact, Puncture and Slash on a riven since Update 45 (9 December 2026: "Riven Mods with IPS
 * bonuses will also receive a x1.5 increase"): one base on all seven kinds in the game's own export
 * of 10 December. Before it was 0.01333 or 0.013333, 0.0133 on melee and Zaw rivens, 0.01 on Arch-guns.
 */
const PHYSICAL_BASE = 0.02;
const physicalBefore = (type: string) => ({ Archgun: 0.01, Melee: 0.0133, Zaw: 0.0133 })[RIVEN_KIND[type]] ?? 0.01333;
/** The three as warframe.market names them. */
export const PHYSICAL_SLUGS = new Set(["impact_damage", "puncture_damage", "slash_damage"]);
/** How big a number of the three was before Update 45, against the same roll's now: each older base, as the item data wrote it. */
const PHYSICAL_WAS = [0.0133, 0.01333, 0.013333, 0.01].map((base) => base / PHYSICAL_BASE);
/**
 * Whether `was`, in an auction, is the number from before Update 45 of the roll that reads `now`:
 * the two were rounded to a tenth each. The kind isn't asked for: a roll moves a number by a tenth
 * either way, so no kind's older number is near what another kind's share would make it.
 */
const olderNumber = (slug: string, was: number, now: number) => PHYSICAL_SLUGS.has(slug) && PHYSICAL_WAS.some((k) => Math.abs(was - now * k) < 0.05 * (1 + k) + 0.001);

/**
 * The name syllables of four spliced stats on the Melee kind since Update 45, from the same export.
 * Before, all four had laci and nus, which a Zaw riven's still have.
 */
const MELEE_SYLLABLES: Record<string, { prefix: string; suffix: string }> = {
  WeaponMeleeHeavyAttackDamageMod: { prefix: "tori", suffix: "bo" },
  WeaponMeleeHeavyAttackChargeMod: { prefix: "uti", suffix: "tia" },
  WeaponMeleeParryAngleMod: { prefix: "defi", suffix: "so" },
  WeaponMeleeSlamDamageMod: { prefix: "proci", suffix: "lam" },
};
const SYLLABLES_BEFORE = { prefix: "laci", suffix: "nus" };

/**
 * A stat as the game has it since Update 45. Only what the item data still gives as it was before
 * is replaced: once it has caught up, or the game has moved on again, its own stands.
 */
function sinceUpdate45(type: string, def: RivenStatDef): RivenStatDef {
  if (def.tag in PHYSICAL && type in RIVEN_KIND && Math.abs(def.value - physicalBefore(type)) < 0.0001) return { ...def, value: PHYSICAL_BASE };
  const now = RIVEN_KIND[type] === "Melee" ? MELEE_SYLLABLES[def.tag] : undefined;
  return now && def.prefix === SYLLABLES_BEFORE.prefix && def.suffix === SYLLABLES_BEFORE.suffix ? { ...def, ...now } : def;
}

/** Riven stat tables by riven type ("LotusRifleRandomModRare"), from the catalog (`sinceUpdate45`). */
export function rivenTables(catalog: Iterable<CatalogItem>): Map<string, RivenStatDef[]> {
  const out = new Map<string, RivenStatDef[]>();
  for (const c of catalog) {
    const defs = (c as CatalogItem & { rivenStats?: RivenStatDef[] }).rivenStats;
    const type = c.uniqueName.split("/").pop()!;
    if (defs?.length) out.set(type, defs.map((d) => sinceUpdate45(type, d)));
  }
  return out;
}

/**
 * The name a riven had before Update 45, and the stats its syllables changed for; null when its
 * name has none of those. An auction put up before, or with item data from before, keeps that name
 * on warframe.market. A name is its prefixes joined by "-" with the suffix straight after the last
 * (`rivenName`), and no other stat's syllables start or end as these do.
 */
export function nameBefore45(name: string): { name: string; tags: string[] } | null {
  let was = name.toLowerCase();
  const tags: string[] = [];
  for (const [tag, s] of Object.entries(MELEE_SYLLABLES)) {
    const next = was.replace(new RegExp(`(^|-)${s.prefix}`), `$1${SYLLABLES_BEFORE.prefix}`).replace(new RegExp(`${s.suffix}$`), SYLLABLES_BEFORE.suffix);
    if (next !== was) tags.push(tag);
    was = next;
  }
  return tags.length ? { name: was, tags } : null;
}
/** Whether an auction goes by this riven name, or by the one the riven had before Update 45. */
export const goesBy = (auction: string, name: string) => auction.toLowerCase() === name.toLowerCase() || auction.toLowerCase() === nameBefore45(name)?.name;

/** A letter for a roll quality (0..1), like the game's community graders: S at the very top. */
export function gradeOf(quality: number): string {
  const v = -10 + 20 * quality;
  if (v < -11.5 || v > 11.5) return "?";
  if (v >= 9.5) return "S";
  if (v >= 7.5) return "A+";
  if (v >= 5.5) return "A";
  if (v >= 3.5) return "A−";
  if (v >= 1.5) return "B+";
  if (v >= -1.5) return "B";
  if (v >= -3.5) return "B−";
  if (v >= -5.5) return "C+";
  if (v >= -7.5) return "C";
  if (v >= -9.5) return "C−";
  return "F";
}

/** The multiplier for a stat's value before its base and roll. */
function factor(buff: boolean, nBuffs: number, nCurses: number, rank: number, disposition = DISPOSITION): number {
  const base = 10 * 1.5 * disposition * (rank + 1);
  return buff ? base * 1.25 ** nCurses * BUFF_ATTEN[Math.min(nBuffs, 5)] : -base * CURSE_BY_BUFFS[Math.min(nBuffs, 5)] * BUFF_ATTEN[Math.min(nCurses, 5)];
}

export function statValue(def: RivenStatDef, roll: number, buff: boolean, nBuffs: number, nCurses: number, rank: number, disposition = DISPOSITION): number {
  return def.value * factor(buff, nBuffs, nCurses, rank, disposition) * (0.9 + 0.2 * roll);
}

/** Where a value sits in its range (0..1): for grading a listing someone typed in. */
export function rollOf(def: RivenStatDef, value: number, buff: boolean, nBuffs: number, nCurses: number, rank: number, disposition = DISPOSITION): number {
  return (value / (def.value * factor(buff, nBuffs, nCurses, rank, disposition)) - 0.9) / 0.2;
}

/**
 * Stats the game shows as −100v%, the other way round from the raw value (the game's wiki, Riven
 * Mods). Their catalog base is negative, so an Ammo Efficiency buff is a negative raw value the card
 * shows as "+50.1%", and a Chance to Gain Combo Count curse a positive one it shows as "−90%".
 * Weapon Recoil also has a negative base, but shows as it is: a buff reads "−50%".
 */
const SHOWN_NEGATED = new Set(["WeaponAmmoEfficiency", "WeaponMeleeComboPointsOnHitMod"]);
/** The raw value in the direction the game's card shows it. */
export const shownValue = (tag: string, value: number) => (SHOWN_NEGATED.has(tag) ? -value : value);

/** As the game shows it, from the raw value (a fraction for percentages). */
export function displayValue(tag: string, raw: number): string {
  if (FACTION.test(tag)) return `×${(1 + raw).toFixed(2)}`;
  const value = shownValue(tag, raw);
  const sign = value > 0 ? "+" : "";
  if (PLAIN.has(tag)) return `${sign}${Math.round(value * 10) / 10}${tag === "ComboDurationMod" ? "s" : ""}`;
  return `${sign}${Math.round(value * 1000) / 10}%`;
}

export function statLabel(def: RivenStatDef | undefined, tag: string): string {
  // A stat the catalog doesn't know: its tag in words ("WeaponMultishotMod" → "Multishot").
  if (!def?.locTag) return tag.replace(/^Weapon/, "").replace(/Mod$/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
  const raw = def.locTag;
  return raw
    .replace(/<[A-Z_]+>/g, "")
    .replace(/\|(val|STAT1)\|%?s?\s*/g, "")
    .replace(/\s*\(x2 for Heavy Attacks\)/, "")
    .trim();
}

const POLARITY: Record<string, string> = { AP_ATTACK: "madurai", AP_DEFENSE: "vazarin", AP_TACTIC: "naramon", AP_POWER: "zenurik", AP_WARD: "unairu", AP_UMBRA: "umbra", AP_PRECEPT: "penjaga" };

/** One riven from the game's fingerprint, or null when it isn't an unveiled one. */
export function parseRiven(m: Model, tables: Map<string, RivenStatDef[]>, raw: RivenRaw): Riven | null {
  const type = raw.type.split("/").pop() ?? "";
  const fp = raw.fp ?? {};
  const buffs = fp.buffs ?? [];
  const curses = fp.curses ?? [];
  if (!buffs.length) return null;
  const table = tables.get(type) ?? [];
  const rank = fp.lvl ?? 0;
  const weaponItem = fp.compat ? compatWeapon(m, fp.compat) : undefined;
  const stats: RivenStat[] = [];
  for (const [list, buff] of [[buffs, true], [curses, false]] as const) {
    for (const s of list) {
      const def = table.find((d) => d.tag === s.Tag);
      const roll = s.Value / MAX;
      const ok = roll >= 0 && roll <= 1;
      const value = def ? statValue(def, ok ? roll : 0.5, buff, buffs.length, curses.length, rank) : 0;
      const quality = ok ? (buff ? roll : 1 - roll) : null;
      stats.push({ tag: s.Tag, label: statLabel(def, s.Tag), display: def ? displayValue(s.Tag, value) : "?", value, buff, quality, grade: quality == null ? "?" : gradeOf(quality), spliced: SPLICED_TAGS.has(s.Tag), ...(!buff && PHYSICAL[s.Tag] ? { share: damageShare(weaponItem, PHYSICAL[s.Tag]) } : {}) });
    }
  }
  const qs = stats.filter((s) => s.buff && s.quality != null).map((s) => s.quality as number);
  const quality = qs.length ? qs.reduce((a, b) => a + b, 0) / qs.length : null;
  const weapon = weaponItem?.name ?? (fp.compat ? m.nameOf(fp.compat) : "Unknown weapon");
  return {
    id: raw.id,
    type,
    kind: RIVEN_KIND[type] ?? "Riven",
    weapon,
    weaponUnique: weaponItem?.uniqueName ?? fp.compat ?? null,
    image: weaponItem?.imageName ?? m.imageOf(weapon),
    name: rivenName(table, buffs),
    rank,
    rerolls: fp.rerolls ?? 0,
    mastery: fp.lvlReq ?? 0,
    polarity: fp.pol ? (POLARITY[fp.pol] ?? null) : null,
    stats,
    quality,
    grade: quality == null ? "?" : gradeOf(quality),
    spliced: stats.some((x) => x.spliced),
    companion: !!fp.compat && (weaponItem?.type === "Companion Weapon" || /\/SentinelWeapons\//.test(fp.compat)),
  };
}

/** The game's name for a riven: prefixes by the strongest buff, the last buff's suffix. */
export function rivenName(table: RivenStatDef[], buffs: RivenStatRaw[]): string {
  const syl = (tag: string) => table.find((d) => d.tag === tag);
  const sorted = [...buffs].sort((a, b) => b.Value - a.Value || (syl(a.Tag)?.value ?? 0) - (syl(b.Tag)?.value ?? 0));
  if (!sorted.length) return "";
  const parts = sorted.map((b, i) => (i === sorted.length - 1 ? (syl(b.Tag)?.suffix ?? "") : (syl(b.Tag)?.prefix ?? "")));
  const head = parts.slice(0, -1);
  const word = head.length ? `${head.join("-")}${parts[parts.length - 1]}` : parts[0];
  return word.charAt(0).toUpperCase() + word.slice(1);
}

// ---------------------------------------------------------------- cycling

/**
 * How much players want each stat on a riven, 0 to 3: what makes a riven sell is crit, multishot,
 * damage and the elements; reload, zoom or punch through add little. What a curse costs is
 * `curseCost`.
 */
const WANT: [RegExp, number][] = [
  [/SlideAttackCrit|MeleeHeavyAttack|MeleeComboInitialBonus|ComboDuration|MeleeRangeInc|MeleeSlam/, 1.5],
  [/Weakpoint|Faction|ProcTime|AmmoEfficiency|ImpactDamage|ArmorPiercing|SlashDamage/, 1],
  [/CritChance|CritDamage|FireIterations|WeaponDamageAmount|WeaponMeleeDamage/, 3],
  [/(Toxin|Fire|Freeze|Electricity|Viral|Corrosive|Radiation|Gas|Blast|Magnetic)Damage/, 2.5],
  [/StunChance|StatusDamage|FireRate/, 2],
  [/Clip|AmmoMax|Reload|PunctureDepth|ProjectileSpeed|Recoil|ZoomFov|ParryAngle|Finisher|ComboEfficiency|ComboPointsOnHit|ComboBonusOnHit/, 0.4],
];
export const statWant = (tag: string) => WANT.find(([re]) => re.test(tag))?.[1] ?? 1;

/** The stats on a physical damage type, by tag: the type as the catalog's damage names it. */
const PHYSICAL: Record<string, "impact" | "puncture" | "slash"> = { WeaponImpactDamageMod: "impact", WeaponArmorPiercingDamageMod: "puncture", WeaponSlashDamageMod: "slash" };
/** A physical damage type that is less of a weapon's damage than this is one it barely deals. */
export const LOW_SHARE = 0.25;

/**
 * A physical damage type's share of a weapon's damage, 0..1, in whole percents as the page shows it
 * (the catalog's figures put an even quarter a hair under); null when the catalog doesn't say what it
 * deals. That is also a total of 0: a Zaw's strike or a Kitgun's chamber, which a riven names, has
 * half a point of Magnetic there in place of its real damage.
 */
export function damageShare(w: CatalogItem | undefined, type: "impact" | "puncture" | "slash"): number | null {
  if (w?.totalDamage === 0) return null;
  const total = Object.values(w?.damage ?? {}).reduce((s, v) => s + (v > 0 ? v : 0), 0);
  return total > 0 ? Math.round(((w?.damage?.[type] ?? 0) / total) * 100) / 100 : null;
}

/**
 * How much a curse hurts, on `statWant`'s scale; 0 for one that costs next to nothing (ammo, zoom,
 * recoil, reload). One on Impact, Puncture or Slash goes by the type's `share` of the weapon's
 * damage, as at max rank it takes most or all of that part away: nothing under a quarter, at a
 * quarter as the least of the curses that hurt (1.5), at half as one on crit or damage (3), and on
 * from there. With the share not known it counts as a quarter: a riven seldom rolls a physical type
 * that is less of its weapon's damage (the game's wiki, Riven Mods).
 */
function curseCost(tag: string, share?: number | null): number {
  if (PHYSICAL[tag]) return (share ?? LOW_SHARE) < LOW_SHARE ? 0 : 6 * (share ?? LOW_SHARE);
  const want = statWant(tag);
  return want >= 1.5 ? want : 0;
}

/**
 * A curse in words rather than a letter: "hurts" when it's on a stat players want (crit, damage, an
 * element, status, fire rate, heavy attacks…) or on a physical damage type that is a quarter or more
 * of the weapon's damage (`share`), "harmless" when it isn't (ammo, zoom, recoil, reload).
 * A letter grade on a harmless curse (C− for −57.7% Ammo Maximum) reads as a flaw it isn't.
 */
export const curseWord = (tag: string, share?: number | null): "hurts" | "harmless" => (curseCost(tag, share) > 0 ? "hurts" : "harmless");

/** The word's tooltip: why the curse hurts or doesn't, on this weapon. */
export function curseNote(s: Pick<RivenStat, "tag" | "label" | "quality" | "share">, weapon: string): string {
  const hurts = curseWord(s.tag, s.share) === "hurts";
  const rolled = `Rolled ${s.quality == null ? "?" : Math.round(s.quality * 100)}% of the way to the mildest curse`;
  if (PHYSICAL[s.tag]) {
    if (s.share == null) return `A curse on ${s.label}: how much of ${weapon}'s damage that is isn't known, but it's usually a quarter or more when a riven rolls this curse, so it likely costs you something. ${rolled}`;
    const part = `A curse on ${s.label}, which is ${Math.round(s.share * 100)}% of ${weapon}'s damage`;
    return hurts ? `${part}: it costs you something. ${rolled}` : `${part}: it costs little`;
  }
  return hurts ? `A curse on ${s.label}, which players want on a riven: it costs you something. ${rolled}` : `A curse on ${s.label}, which hardly matters on most builds: it costs next to nothing`;
}

/**
 * A roll's worth for keep-or-take, on its own: each buff by how much it's wanted and how well it
 * rolled, more stats being better, and a curse counted against by how much it hurts (`curseCost`: a
 * curse on zoom or recoil is free).
 */
export function rollScore(r: Riven): number {
  let s = 0;
  for (const x of r.stats) {
    const q = x.quality ?? 0.5;
    if (x.buff) s += statWant(x.tag) * (0.75 + 0.5 * q);
    else s -= curseCost(x.tag, x.share) * (0.6 + 0.4 * (1 - q));
  }
  return Math.round(s * 10) / 10;
}

export interface RollChoice {
  /** The roll it has now. */
  current: Riven;
  /** The roll on offer. */
  next: Riven;
  /** keep: the one it has; take: the new one; close: too close to call on the stats alone. */
  verdict: "keep" | "take" | "close";
  why: string;
}

/** One cycle of one riven: the riven, the cycle count and the roll on offer. */
export const cycleKey = (raw: RivenRaw) => `${raw.id}|${raw.pending?.rerolls ?? ""}|${JSON.stringify(raw.pending?.buffs ?? [])}`;

/** A riven mid-cycle: the roll it has and the one on offer, side by side, and which to keep. */
export function rollChoice(m: Model, tables: Map<string, RivenStatDef[]>, raw: RivenRaw): RollChoice | null {
  if (!raw.pending?.buffs?.length) return null;
  const current = parseRiven(m, tables, raw);
  // The new roll's own curses: none when it has none, never the old roll's.
  const next = parseRiven(m, tables, { ...raw, fp: { ...raw.fp, ...raw.pending, curses: raw.pending.curses ?? [] } });
  if (!current || !next) return null;
  const a = rollScore(current);
  const b = rollScore(next);
  const best = (r: Riven) => r.stats.filter((x) => x.buff).sort((x, y) => statWant(y.tag) - statWant(x.tag))[0]?.label ?? "";
  const curse = (r: Riven) => r.stats.find((x) => !x.buff);
  const curseLine = (r: Riven) => {
    const c = curse(r);
    if (!c) return ", with no curse";
    if (curseWord(c.tag, c.share) === "hurts") return `, though its ${c.label} curse hurts`;
    return `, and its ${c.label} curse costs ${PHYSICAL[c.tag] ? "little" : "nothing"}`;
  };
  if (Math.abs(a - b) < 0.6) return { current, next, verdict: "close", why: "About as good either way on the stats: what similar rivens are listed for decides." };
  return b > a
    ? { current, next, verdict: "take", why: `The new roll is better: ${best(next)} leads it${curseLine(next)}.` }
    : { current, next, verdict: "keep", why: `The one it has is better: ${best(current)} leads it${curseLine(current)}.` };
}

/** A riven's roll as MyOrbiter saw it on one read. */
export interface RivenSnap {
  at: number;
  rerolls: number;
  buffs: RivenStatRaw[];
  curses: RivenStatRaw[];
}

/** Kuva for each cycle: 900 for the first, rising to 3,500 from the tenth on. */
export const KUVA_COSTS = [900, 1000, 1200, 1400, 1700, 2000, 2350, 2750, 3150, 3500];
/** What the next cycle costs after `done` of them. */
export const cycleCost = (done: number) => KUVA_COSTS[Math.min(done, KUVA_COSTS.length - 1)];
/**
 * Kuva spent on a riven cycled `rerolls` times with no trait locked: the least it can have cost. A
 * cycle with a trait locked costs double, and the riven keeps no record of which cycles were (a
 * spliced trait's own lock costs nothing extra).
 */
export function kuvaSpent(rerolls: number): number {
  // The costs up to the tenth, then the last one for every cycle after it: no loop over the
  // count, so a count however large is summed at once.
  const head = Math.max(0, Math.min(rerolls, KUVA_COSTS.length));
  let t = 0;
  for (let i = 0; i < head; i++) t += KUVA_COSTS[i];
  return t + Math.max(0, Math.ceil(rerolls) - KUVA_COSTS.length) * KUVA_COSTS[KUVA_COSTS.length - 1];
}

/** The Kuva line on a cycled riven's card: a floor, since locked cycles cost double. */
export const kuvaLine = (rerolls: number) => `at least ${kuvaSpent(rerolls).toLocaleString("en")} Kuva spent · next roll ${cycleCost(rerolls).toLocaleString("en")}`;
/** The Kuva line's tooltip. */
export const KUVA_NOTE =
  "The least its cycles have cost (counting any before it was yours): a cycle with a trait locked costs double, and the riven doesn't record which were. The next cycle costs the figure shown, double with a trait locked (a spliced trait's own lock costs nothing extra).";

const sameRoll = (a: { buffs: RivenStatRaw[]; curses: RivenStatRaw[] }, b: { buffs: RivenStatRaw[]; curses: RivenStatRaw[] }) =>
  JSON.stringify([a.buffs, a.curses]) === JSON.stringify([b.buffs, b.curses]);

/** Adds each riven's roll to its history when it's new or was cycled. Null when nothing changed. */
export function recordRivens(hist: Record<string, RivenSnap[]>, raws: RivenRaw[], now = Date.now()): Record<string, RivenSnap[]> | null {
  const out: Record<string, RivenSnap[]> = {};
  let changed = false;
  for (const raw of raws) {
    const fp = raw.fp ?? {};
    if (!fp.buffs?.length) continue;
    const snap: RivenSnap = { at: now, rerolls: fp.rerolls ?? 0, buffs: fp.buffs, curses: fp.curses ?? [] };
    const list = hist[raw.id] ?? [];
    const last = list.at(-1);
    if (!last || last.rerolls !== snap.rerolls || !sameRoll(last, snap)) {
      out[raw.id] = [...list, snap].slice(-6);
      changed = true;
    } else out[raw.id] = list;
  }
  // Rivens you no longer have drop out.
  if (Object.keys(hist).some((k) => !(k in out))) changed = true;
  return changed ? out : null;
}

export interface RivenChange {
  /** The roll before the last cycle, at today's rank so the numbers compare. */
  prev: Riven;
  /** Cycled, but you kept the roll you had. */
  kept: boolean;
  at: number;
}

/** What the last cycle MyOrbiter saw did to a riven. */
export function lastCycle(m: Model, tables: Map<string, RivenStatDef[]>, raw: RivenRaw, hist: Record<string, RivenSnap[]>): RivenChange | null {
  const list = hist[raw.id];
  if (!list || list.length < 2) return null;
  const before = list[list.length - 2];
  const now = list[list.length - 1];
  const prev = parseRiven(m, tables, { ...raw, fp: { ...raw.fp, buffs: before.buffs, curses: before.curses, rerolls: before.rerolls } });
  return prev ? { prev, kept: sameRoll(before, now), at: now.at } : null;
}

// ---------------------------------------------------------------- warframe.market

export interface RivenMeta {
  weapons: { slug: string; gameRef: string; name: string; group: string; rivenType: string }[];
  attributes: { slug: string; gameRef: string; name: string; unit?: string | null; positiveOnly?: boolean; negativeOnly?: boolean; exclusiveTo?: string[] | null }[];
}

/** Melee rivens use their own tags for a few stats warframe.market lists once. */
const MARKET_ALIAS: Record<string, string> = {
  WeaponMeleeDamageMod: "base_damage_/_melee_damage",
  WeaponMeleeFactionDamageCorpus: "damage_vs_corpus",
  WeaponMeleeFactionDamageGrineer: "damage_vs_grineer",
  WeaponMeleeFactionDamageInfested: "damage_vs_infested",
};

export const attributeSlug = (meta: RivenMeta, tag: string) => MARKET_ALIAS[tag] ?? meta.attributes.find((a) => a.gameRef === tag)?.slug ?? null;
/**
 * The weapons to offer by name: one per warframe.market slug. The list can name a slug twice
 * (Grimoire, once for each of the game's two), and one slug is one weapon on the market.
 */
export function weaponChoices(meta: RivenMeta): RivenMeta["weapons"] {
  const seen = new Set<string>();
  return meta.weapons.filter((w) => !seen.has(w.slug) && !!seen.add(w.slug));
}
/** A riven fits a weapon family: Rubico Prime takes a Rubico riven. */
export function weaponSlug(meta: RivenMeta, unique: string | null, name: string): string | null {
  const exact = meta.weapons.find((w) => w.gameRef === unique) ?? meta.weapons.find((w) => w.name.toLowerCase() === name.toLowerCase());
  if (exact) return exact.slug;
  const n = name.toLowerCase();
  const family = meta.weapons.filter((w) => n.startsWith(`${w.name.toLowerCase()} `) || n.endsWith(` ${w.name.toLowerCase()}`)).sort((a, b) => b.name.length - a.name.length)[0];
  return family?.slug ?? null;
}

export interface RivenAuction {
  id: string;
  price: number | null;
  starting: number | null;
  name: string;
  /** Null when the listing came without one. */
  rank: number | null;
  rerolls: number;
  mr: number;
  polarity: string;
  attributes: { url_name: string; value: number; positive: boolean }[];
  seller: string;
  status: string;
  updated: string;
}

/**
 * The weapon a riven's `compat` names. Usually the weapon's own path; for some families the game
 * names a shared base instead (the Hek's rivens say `.../Shotgun/QuadShotgunBase`), so a path
 * ending in Base is the family's plain weapon beside it: the shortest path that starts with it.
 */
export function compatWeapon(m: Model, compat: string): CatalogItem | undefined {
  const exact = m.catalogByUnique.get(compat);
  if (exact || !/Base$/.test(compat)) return exact;
  const stem = compat.replace(/Base$/, "");
  const folder = compat.slice(0, compat.lastIndexOf("/") + 1);
  const leaf = stem.slice(folder.length);
  let best: CatalogItem | undefined;
  for (const c of m.catalogByUnique.values()) {
    if (!c.masterable) continue;
    const u = c.uniqueName;
    // In the same folder (QuadShotgun) or a folder of its own under it (QuadShotgun/QuadShotgun).
    if (!(u === stem || u.startsWith(`${stem}/`) || (u.startsWith(folder) && u.slice(folder.length).startsWith(leaf)))) continue;
    if (!best || u.length < best.uniqueName.length) best = c;
  }
  return best;
}

/**
 * A riven's buffs as market slugs, best first, and its curse, to find comparable ones for sale.
 * Best: the stats players want most (`statWant`: crit, multishot, damage and elements first), then
 * the better roll; buffs that tie keep the riven's own order. The first two are the "two best
 * stats" the similar search and its link use.
 */
export function searchFor(meta: RivenMeta, r: Riven): { weapon: string | null; positive: string[]; negative: string | null } {
  const weapon = weaponSlug(meta, r.weaponUnique, r.weapon);
  const positive = r.stats
    .filter((s) => s.buff)
    .map((s) => ({ slug: attributeSlug(meta, s.tag), want: statWant(s.tag), q: s.quality ?? -1 }))
    .filter((x): x is { slug: string; want: number; q: number } => !!x.slug)
    .sort((a, b) => b.want - a.want || b.q - a.q)
    .map((x) => x.slug)
    .slice(0, 3);
  const curse = r.stats.find((s) => !s.buff);
  return { weapon, positive, negative: curse ? attributeSlug(meta, curse.tag) : null };
}

/**
 * The roll a price check was made for: each stat, buff or curse, and how it rolled. A riven cycled
 * since (a new roll) has another, and the check is not its own; ranking it up keeps it.
 */
export const rollKey = (r: Pick<Riven, "stats">) => r.stats.map((s) => `${s.buff ? "+" : "-"}${s.tag}:${s.quality ?? "?"}`).join(",");
/** A price check, if it was made for the roll the riven has now (`rollKey`); undefined otherwise. */
export function checkFor<C extends { roll?: string }>(c: C | undefined, r: Pick<Riven, "stats">): C | undefined {
  return c && c.roll === rollKey(r) ? c : undefined;
}

/** What comparable rivens sell for: the cheapest, and the middle of the five cheapest. */
export function priceCheck(auctions: RivenAuction[]): { lowest: number | null; typical: number | null; count: number } {
  const prices = auctions.map((a) => a.price).filter((p): p is number => p != null && p > 0).sort((a, b) => a - b);
  const first = prices.slice(0, 5);
  return { lowest: prices[0] ?? null, typical: first.length ? first[Math.floor(first.length / 2)] : null, count: prices.length };
}

/** One of a riven's buffs against what's listed for its weapon. */
export interface StatMarket {
  tag: string;
  slug: string;
  /** Share of the weapon's listed rivens with it as a buff, 0..1. */
  share: number;
  /** Median asking price of listings with it, and without it. */
  withIt: number | null;
  without: number | null;
  /** Listings with it ask clearly more (half again or more): a stat buyers pay for. */
  sought: boolean;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * What each of a riven's buffs is worth on the market for its weapon, from the rivens listed for it
 * (any stats): how many of them carry it, and what they ask with it and without it. Asking prices,
 * and only what's listed, so a hint, not a valuation; nothing is said with fewer than 8 listings.
 */
export function statMarket(meta: RivenMeta, r: Riven, listed: RivenAuction[]): StatMarket[] | null {
  const priced = listed.filter((a) => a.price != null && a.price > 0);
  if (priced.length < 8) return null;
  const out: StatMarket[] = [];
  for (const s of r.stats.filter((x) => x.buff)) {
    const slug = attributeSlug(meta, s.tag);
    if (!slug) continue;
    const has = (a: RivenAuction) => a.attributes.some((x) => x.positive && x.url_name === slug);
    const yes = priced.filter(has).map((a) => a.price!);
    const no = priced.filter((a) => !has(a)).map((a) => a.price!);
    const withIt = median(yes);
    const without = median(no);
    out.push({ tag: s.tag, slug, share: yes.length / priced.length, withIt, without, sought: yes.length >= 3 && withIt != null && without != null && withIt >= without * 1.5 && withIt - without >= 20 });
  }
  return out;
}

/** The game's riven type for a weapon warframe.market lists, to read its rivens' numbers. */
export function rivenTypeOf(meta: RivenMeta, slug: string): string | null {
  const w = meta.weapons.find((x) => x.slug === slug);
  if (!w) return null;
  if (w.group === "archgun") return "LotusArchgunRandomModRare";
  if (w.group === "kitgun") return "LotusModularPistolRandomModRare";
  if (w.group === "zaw") return "LotusModularMeleeRandomModRare";
  return { rifle: "LotusRifleRandomModRare", shotgun: "LotusShotgunRandomModRare", pistol: "LotusPistolRandomModRare", melee: "PlayerMeleeWeaponRandomModRare" }[w.rivenType] ?? null;
}

/** A market attribute slug back to the stat tag a riven of this type uses. */
export function tagFor(meta: RivenMeta, slug: string, type: string): string | null {
  if (type === "PlayerMeleeWeaponRandomModRare" || type === "LotusModularMeleeRandomModRare") {
    const melee = Object.entries(MARKET_ALIAS).find(([, s]) => s === slug);
    if (melee) return melee[0];
  }
  return meta.attributes.find((a) => a.slug === slug)?.gameRef ?? null;
}

/**
 * How well a listed riven rolled, from the numbers its seller typed: a grade per stat and overall.
 * Stats that fall outside anything the riven could roll (old listings from before dispositions
 * changed, typos) get "?" and don't count. Impact, Puncture and Slash typed before Update 45 are
 * graded in the range they had then: its top is well under the lowest roll since, on every kind, so
 * a number is in one of the two at most.
 */
export function gradeAuction(meta: RivenMeta, tables: Map<string, RivenStatDef[]>, weapon: string, a: RivenAuction): { grades: string[]; grade: string; quality: number | null } {
  const type = rivenTypeOf(meta, weapon);
  const table = type ? (tables.get(type) ?? []) : [];
  const nb = a.attributes.filter((x) => x.positive).length;
  const nc = a.attributes.length - nb;
  const qs: number[] = [];
  const grades = a.attributes.map((x) => {
    const tag = type ? tagFor(meta, x.url_name, type) : null;
    const def = tag ? table.find((d) => d.tag === tag) : undefined;
    // Without its rank, a number can't be told good from poor.
    if (!def || !tag || a.rank == null) return "?";
    const unit = meta.attributes.find((m) => m.slug === x.url_name)?.unit;
    const raw = marketDirection(tag, unit === "percent" ? x.value / 100 : unit === "multiply" ? x.value - 1 : x.value);
    let roll = rollOf(def, raw, x.positive, nb, nc, a.rank);
    if (type && tag in PHYSICAL && roll < -0.075) roll = rollOf({ ...def, value: physicalBefore(type) }, raw, x.positive, nb, nc, a.rank);
    if (!(roll >= -0.075 && roll <= 1.075)) return "?";
    const q = Math.min(1, Math.max(0, x.positive ? roll : 1 - roll));
    if (x.positive) qs.push(q);
    return gradeOf(q);
  });
  const quality = qs.length ? qs.reduce((p, q) => p + q, 0) / qs.length : null;
  return { grades, grade: quality == null ? "?" : gradeOf(quality), quality };
}

// ---------------------------------------------------------------- selling (auctions)

/** A riven as warframe.market's auction form takes it. */
export interface AuctionItem {
  type: "riven";
  weapon_url_name: string;
  name: string;
  attributes: { url_name: string; positive: boolean; value: number }[];
  mastery_level: number;
  mod_rank: number;
  re_rolls: number;
  polarity: string;
}

/**
 * Stats whose number on warframe.market is the card's (`shownValue`) rather than the raw value.
 * The site's riven attribute list marks only `recoil` as `positiveIsNegative` (a buff is a negative
 * number there, as on the card and as the raw value), not `ammo_efficiency`, so an Ammo Efficiency
 * buff is a positive number on the site, as on the card. Chance to Gain Combo Count, a curse only
 * (`negativeOnly`), is a negative number on the site, as on the card: public auctions list it as
 * −94.9 or −102.2, where its raw value is positive.
 */
const MARKET_AS_SHOWN = new Set(["WeaponAmmoEfficiency", "WeaponMeleeComboPointsOnHitMod"]);
/** A raw value in warframe.market's direction, and back: the flip is its own inverse. */
const marketDirection = (tag: string, value: number) => (MARKET_AS_SHOWN.has(tag) ? shownValue(tag, value) : value);

/** The number warframe.market shows for a stat: percentages as 93.8, multipliers as 1.45, plain amounts (range, combo time) as 1.23. */
export function marketValue(meta: RivenMeta, slug: string, value: number): number {
  const unit = meta.attributes.find((a) => a.slug === slug)?.unit;
  if (unit === "percent") return Math.round(value * 1000) / 10;
  if (unit === "multiply") return Math.round((1 + value) * 100) / 100;
  return Math.round(value * 100) / 100;
}

/** One of your rivens in warframe.market's auction form, or why it can't be listed. */
export function auctionItemFor(meta: RivenMeta, r: Riven): { item: AuctionItem } | { error: string } {
  const weapon = weaponSlug(meta, r.weaponUnique, r.weapon);
  if (!weapon) return { error: `warframe.market doesn't list rivens for ${r.weapon}` };
  const attributes: AuctionItem["attributes"] = [];
  for (const s of r.stats) {
    const slug = attributeSlug(meta, s.tag);
    if (!slug) return { error: `warframe.market has no stat for ${s.label}` };
    // A stat MyOrbiter's tables lack (its value would go up as 0), or a roll it can't read (a made-up
    // middle value): never sent. Such a stat also leaves its syllable out of the riven's name.
    if (s.display === "?" || s.quality == null) return { error: `MyOrbiter couldn't read the value of the riven's ${s.label} stat, so it can't be put up: press Sync to read your rivens again, and if it still can't, wait for a MyOrbiter update that knows the stat` };
    attributes.push({ url_name: slug, positive: s.buff, value: marketValue(meta, slug, marketDirection(s.tag, s.value)) });
  }
  if (!r.name) return { error: "The riven's name couldn't be worked out" };
  // Listed with the wrong polarity, it would show the wrong one to buyers.
  if (!r.polarity) return { error: "The riven's polarity couldn't be read" };
  return {
    item: { type: "riven", weapon_url_name: weapon, name: r.name.toLowerCase(), attributes, mastery_level: r.mastery, mod_rank: r.rank, re_rolls: r.rerolls, polarity: r.polarity },
  };
}

/**
 * A riven search's answer, checked: only listings MyOrbiter can read (an id, a list of stats each
 * with a slug and a number, a price that is a number or none), so one odd listing (stats sent as
 * null) can't break a page that reads them; anything else in the answer is dropped.
 */
export function rivenAuctionsIn(raw: unknown): RivenAuction[] {
  if (!Array.isArray(raw)) return [];
  const out: RivenAuction[] = [];
  const num = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? v : or);
  /** A number, or null where there is none. */
  const maybe = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  for (const a of raw as unknown[]) {
    if (!a || typeof a !== "object") continue;
    const x = a as Record<string, unknown>;
    if ((typeof x.id !== "string" && typeof x.id !== "number") || !Array.isArray(x.attributes)) continue;
    if (x.price != null && maybe(x.price) == null) continue;
    const attributes = (x.attributes as unknown[]).filter(
      (t): t is RivenAuction["attributes"][number] => !!t && typeof t === "object" && typeof (t as Record<string, unknown>).url_name === "string" && typeof (t as Record<string, unknown>).value === "number" && Number.isFinite((t as Record<string, unknown>).value) && typeof (t as Record<string, unknown>).positive === "boolean",
    ).map((t) => ({ url_name: t.url_name, value: t.value, positive: t.positive }));
    if (attributes.length !== (x.attributes as unknown[]).length) continue;
    out.push({
      ...(x as object),
      id: String(x.id),
      price: maybe(x.price),
      starting: maybe(x.starting),
      name: String(x.name ?? ""),
      rank: maybe(x.rank),
      rerolls: num(x.rerolls, 0),
      mr: num(x.mr, 0),
      polarity: String(x.polarity ?? ""),
      attributes,
      seller: String(x.seller ?? ""),
      status: String(x.status ?? ""),
      updated: String(x.updated ?? ""),
    } as RivenAuction);
  }
  return out;
}

/** One of your auctions on warframe.market. */
export interface MyAuction {
  id: string;
  weapon: string;
  name: string;
  starting: number;
  buyout: number | null;
  topBid: number | null;
  closed: boolean;
  visible: boolean;
  /**
   * The answer's own `private` field, kept as read so a price change can send it back unchanged.
   * An answer without one (not a boolean) falls back to what MyOrbiter always sent: private when hidden.
   */
  private: boolean;
  note: string;
  minRep: number;
  updated: string;
  /** The riven as listed, for its estimate. */
  attributes: { url_name: string; value: number; positive: boolean }[];
  rerolls: number;
  mr: number;
  /** Null when the answer came without one. */
  rank: number | null;
  polarity: string;
}

/**
 * Your riven auctions, or null when the answer isn't a list at all: for a decision that mustn't
 * take a bad answer for "no auctions" (a riven sold in game). `parseMyAuctions` reads such an
 * answer as none, as the pages always have.
 */
export function myAuctionsList(raw: unknown): MyAuction[] | null {
  return Array.isArray(raw) ? parseMyAuctions(raw) : null;
}

/** `v1/profile/auctions` → your riven auctions. */
export function parseMyAuctions(raw: unknown): MyAuction[] {
  if (!Array.isArray(raw)) return [];
  const out: MyAuction[] = [];
  for (const a of raw as (Record<string, unknown> | null)[]) {
    // Anything but an auction object (null, a number) in warframe.market's answer is skipped.
    if (!a || typeof a !== "object") continue;
    const item = (a.item && typeof a.item === "object" ? a.item : {}) as Record<string, unknown>;
    if (item.type !== "riven" || typeof a.id !== "string") continue;
    out.push({
      id: a.id,
      weapon: String(item.weapon_url_name ?? ""),
      name: String(item.name ?? ""),
      starting: Number(a.starting_price ?? 0),
      buyout: a.buyout_price == null ? null : Number(a.buyout_price),
      topBid: a.top_bid == null ? null : Number(a.top_bid),
      closed: a.closed === true,
      visible: a.visible !== false,
      private: typeof a.private === "boolean" ? a.private : a.visible === false,
      note: String(a.note_raw ?? a.note ?? ""),
      minRep: Number(a.minimal_reputation ?? 0),
      updated: String(a.updated ?? ""),
      attributes: Array.isArray(item.attributes) ? (item.attributes as MyAuction["attributes"]).filter((x) => x && typeof x.url_name === "string" && typeof x.value === "number") : [],
      rerolls: Number(item.re_rolls ?? 0),
      mr: Number(item.mastery_level ?? 0),
      rank: item.mod_rank == null ? null : Number(item.mod_rank),
      polarity: String(item.polarity ?? ""),
    });
  }
  return out;
}

/**
 * Your open auction for this riven, if you have one (`mayBeAuctionOf`): same weapon and name,
 * unless it is exactly one of `rivens` (your others of that weapon and name) and not this one.
 * Without `rivens`, or for a riven that can't be put in the auction form, weapon and name alone.
 */
export function auctionOf(meta: RivenMeta, r: Riven, mine: MyAuction[], rivens: Riven[] = []): MyAuction | undefined {
  const made = auctionItemFor(meta, r);
  if ("error" in made) {
    const weapon = weaponSlug(meta, r.weaponUnique, r.weapon);
    return mine.find((a) => !a.closed && a.weapon === weapon && goesBy(a.name, r.name));
  }
  const others = othersLike(meta, r, rivens);
  return mine.find((a) => !a.closed && mayBeAuctionOf(a, made.item, others));
}

/** Your other rivens of this one's weapon and name (or its name before Update 45), in the auction form (the ones `mayBeAuctionOf` tells it from). */
export function othersLike(meta: RivenMeta, r: Riven, rivens: Riven[]): AuctionItem[] {
  const weapon = weaponSlug(meta, r.weaponUnique, r.weapon);
  const was = (x: Riven) => nameBefore45(x.name)?.name ?? x.name.toLowerCase();
  const name = was(r);
  const out: AuctionItem[] = [];
  for (const o of rivens) {
    if (o.id === r.id || was(o) !== name || weaponSlug(meta, o.weaponUnique, o.weapon) !== weapon) continue;
    const made = auctionItemFor(meta, o);
    if ("item" in made) out.push(made.item);
  }
  return out;
}

/** What tells one riven from another in an auction: `MyAuction`'s fields that `isAuctionOf` reads. */
type RivenFacts = Pick<MyAuction, "weapon" | "name" | "rerolls" | "mr" | "rank" | "polarity" | "attributes">;

/**
 * Whether one of your auctions is this riven, as warframe.market gives it back: the weapon and
 * name, and what tells two rivens of one weapon with one name apart (stats with their values and
 * signs, cycles, mastery, rank, polarity; an auction sent without a rank counts as rank 0 here).
 * Values are compared to the second decimal, the precision they are sent with; Impact, Puncture and
 * Slash also as the number the same roll had before Update 45, which an auction put up then keeps
 * (`olderNumber`). An auction it doesn't know as this riven may still be it (a value given back
 * rounded another way, the riven ranked or cycled since): see `mayBeAuctionOf`.
 */
export function isAuctionOf(a: RivenFacts, item: AuctionItem): boolean {
  if (a.weapon !== item.weapon_url_name || !goesBy(a.name, item.name)) return false;
  if (a.rerolls !== (item.re_rolls ?? 0) || a.mr !== (item.mastery_level ?? 0) || (a.rank ?? 0) !== (item.mod_rank ?? 0) || a.polarity !== (item.polarity ?? "")) return false;
  const want = item.attributes ?? [];
  if (a.attributes.length !== want.length) return false;
  return want.every((w) => a.attributes.some((x) => x.url_name === w.url_name && x.positive === w.positive && (Math.abs(x.value - w.value) < 0.01 || olderNumber(w.url_name, x.value, w.value))));
}

/** Whether two rivens in the auction form are one, told apart as `isAuctionOf` does. */
export function sameRiven(x: AuctionItem, y: AuctionItem): boolean {
  return isAuctionOf({ weapon: x.weapon_url_name, name: x.name, rerolls: x.re_rolls ?? 0, mr: x.mastery_level ?? 0, rank: x.mod_rank ?? 0, polarity: x.polarity ?? "", attributes: x.attributes ?? [] }, y);
}

/**
 * Whether one of your auctions may be this riven, so that putting it up would make a second: the
 * same weapon and name, unless the auction is exactly one of `others` (your other rivens of that
 * weapon and name, `othersLike`) and not this one. It errs to "up": an auction that can't be told
 * apart (a value given back rounded another way, no stats in the answer, one of the rivens ranked
 * or cycled since) counts for each of them, as weapon and name alone did; except an auction of
 * this riven given back changed (a value altered on the way, or the riven ranked since it was put
 * up) so that it is exactly another of `others`: it counts as that one's, and this riven can be
 * put up again. A known corner, kept: telling auctions apart by their id would close it.
 */
export function mayBeAuctionOf(a: MyAuction, item: AuctionItem, others: AuctionItem[] = []): boolean {
  if (a.weapon !== item.weapon_url_name || !goesBy(a.name, item.name)) return false;
  return isAuctionOf(a, item) || !others.some((o) => isAuctionOf(a, o));
}

// ---------------------------------------------------------------- what rivens traded for in game

/**
 * Digital Extremes' weekly figures for riven trades completed in game (www-static.warframe.com,
 * weeklyRivensPC.json and the like, refreshed each Monday): per riven kind and weapon, cycled or
 * not, what they went for. Trades for 1p are left out. Unlike warframe.market's listings, these
 * are sales; they don't say which stats sold.
 */
export interface RivenTrade {
  /** "Rifle", "Melee"… as the riven kinds go. */
  kind: string;
  /** The weapon ("Rubico" for a Rubico Prime too); null for veiled rivens of the kind. */
  weapon: string | null;
  rerolled: boolean;
  median: number | null;
  avg: number;
  min: number;
  max: number;
  /** DE's measure of how often they traded, relative to the rest. */
  pop: number;
}

/** The weekly file's platform names. */
export const TRADE_FILE: Record<string, string> = { pc: "PC", ps4: "PS4", xbox: "XB1", switch: "SWI", mobile: "PC" };
export const tradeUrl = (platform: string) => `https://www-static.warframe.com/repos/weeklyRivens${TRADE_FILE[platform] ?? "PC"}.json`;

/** Reads the weekly file: a JavaScript literal (bare keys, single quotes) as much as JSON. */
export function parseWeeklyRivens(text: string): RivenTrade[] {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"') {
      let s = "";
      i++;
      while (i < text.length && text[i] !== ch) {
        if (text[i] === "\\" && i + 1 < text.length) {
          s += text[i + 1];
          i += 2;
        } else s += text[i++];
      }
      i++;
      out += JSON.stringify(s);
    } else if (/[A-Za-z_]/.test(ch)) {
      let w = "";
      while (i < text.length && /[A-Za-z0-9_]/.test(text[i])) w += text[i++];
      let j = i;
      while (j < text.length && /\s/.test(text[j])) j++;
      out += text[j] === ":" ? JSON.stringify(w) : w;
    } else {
      out += ch;
      i++;
    }
  }
  const raw = JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")) as Record<string, unknown>[];
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return raw
    .filter((r) => typeof r.itemType === "string")
    .map((r) => ({
      kind: String(r.itemType).replace(/ Riven Mod$/, ""),
      weapon: typeof r.compatibility === "string" ? r.compatibility.replace(/ \((Melee|Primary|Secondary)\)$/, "") : null,
      rerolled: r.rerolled === true,
      median: num(r.median),
      avg: num(r.avg) ?? 0,
      min: num(r.min) ?? 0,
      max: num(r.max) ?? 0,
      pop: num(r.pop) ?? 0,
    }));
}

/**
 * Last week's trades for rivens like this one: same kind and weapon, cycled or never cycled as it
 * is; `other` is the other way round. A variant with no rivens of its own takes its family's (a
 * Rubico Prime riven is a Rubico one). Which weapons have their own comes from `meta`,
 * warframe.market's riven list (by game path or name): one that does never shows another's figures,
 * even in a week it had no trade. Without the list, only the weapon's own lines count.
 */
export function tradesFor(trades: RivenTrade[], kind: string, weapon: string, rerolled: boolean, meta: RivenMeta | null, unique: string | null): { same: RivenTrade | null; other: RivenTrade | null } {
  const ofKind = trades.filter((t) => t.kind === kind && t.weapon);
  const linesOf = (name: string) => ofKind.filter((t) => t.weapon!.toLowerCase() === name.toLowerCase());
  let lines = linesOf(weapon);
  if (!lines.length && meta) {
    // The listed weapon this one's rivens are: itself when it has its own, else its family's.
    const slug = weaponSlug(meta, unique, weapon);
    const listed = meta.weapons.find((w) => w.slug === slug);
    // As DE's file names it once read (parseWeeklyRivens).
    if (listed) lines = linesOf(listed.name.replace(/ \((Melee|Primary|Secondary)\)$/, ""));
  }
  return { same: lines.find((t) => t.rerolled === rerolled) ?? null, other: lines.find((t) => t.rerolled !== rerolled) ?? null };
}

/**
 * Said, with its tooltip, where the weekly figures have no line for a riven's weapon. Until
 * warframe.market's riven list is read (`listRead`), a variant can't be told from a weapon with
 * rivens of its own (`tradesFor`), so nothing says that none traded.
 */
export function noTradesWords(weapon: string, week: string, listRead: boolean): { text: string; title: string } {
  if (!listRead) return { text: `warframe.market's riven list isn't read yet, so no trade figures for ${weapon} rivens`, title: "Until that list is read, MyOrbiter can't tell whether this weapon's rivens go by another weapon's name, as a variant's do" };
  return { text: `No ${weapon} rivens traded in game ${week}`, title: `Digital Extremes' weekly figures list no in-game trade of a riven for this weapon ${week}: little demand` };
}

// ---------------------------------------------------------------- price checks kept between runs

/**
 * The last price check of each of your rivens, kept on disk so the next start shows them at once
 * (warframe.market answers slowly when asked about many rivens) until they're checked again.
 * Only what the cards use: asking prices of the similar rivens, and for each weapon the price and
 * buffs of the rivens listed for it.
 */
export interface SavedRivenPrices {
  v: 1;
  platform: string;
  /** Per riven: the search it was checked with (a cycled riven's new roll is a new search). */
  rivens: Record<string, { key: string; at: number; prices: number[] }>;
  /** Per weapon: [asking price, buff slugs] of the rivens listed for it. */
  weapons: Record<string, { at: number; listed: [number, string[]][] }>;
}

/** How long a kept check is worth keeping at all: a riven sold since drops out after this. */
const KEEP_FOR = 30 * 86_400_000;

export const searchKey = (weapon: string, positive: string[]) => `${weapon}|${[...positive].sort().join(",")}`;

export const packPrices = (auctions: RivenAuction[]): number[] => auctions.map((a) => a.price).filter((p): p is number => p != null && p > 0);
export const packListed = (auctions: RivenAuction[]): [number, string[]][] =>
  auctions.filter((a) => a.price != null && a.price > 0).map((a) => [a.price!, a.attributes.filter((x) => x.positive).map((x) => x.url_name)]);

const kept = (price: number, buffs: string[] = []): RivenAuction => ({
  id: "",
  price,
  starting: null,
  name: "",
  rank: 0,
  rerolls: 0,
  mr: 0,
  polarity: "",
  attributes: buffs.map((url_name) => ({ url_name, value: 0, positive: true })),
  seller: "",
  status: "",
  updated: "",
});
export const unpackPrices = (prices: number[]): RivenAuction[] => prices.map((p) => kept(p));
export const unpackListed = (listed: [number, string[]][]): RivenAuction[] => listed.map(([p, buffs]) => kept(p, buffs));

/** A file read back: anything malformed, or for another platform, counts as nothing kept. */
export function readSavedPrices(raw: unknown, platform: string): SavedRivenPrices {
  const empty: SavedRivenPrices = { v: 1, platform, rivens: {}, weapons: {} };
  const s = raw as SavedRivenPrices | null;
  if (!s || s.v !== 1 || s.platform !== platform || typeof s.rivens !== "object" || typeof s.weapons !== "object") return empty;
  const nums = (xs: unknown): xs is number[] => Array.isArray(xs) && xs.every((x) => typeof x === "number");
  const rivens: SavedRivenPrices["rivens"] = {};
  for (const [id, r] of Object.entries(s.rivens ?? {})) if (r && typeof r.key === "string" && typeof r.at === "number" && nums(r.prices)) rivens[id] = r;
  const weapons: SavedRivenPrices["weapons"] = {};
  for (const [w, x] of Object.entries(s.weapons ?? {}))
    if (x && typeof x.at === "number" && Array.isArray(x.listed) && x.listed.every((l) => Array.isArray(l) && typeof l[0] === "number" && Array.isArray(l[1]))) weapons[w] = x;
  return { v: 1, platform, rivens, weapons };
}

/** The kept checks with this one added, and ones older than a month gone. */
export function withSaved(s: SavedRivenPrices, now: number, riven?: { id: string; key: string; prices: number[] }, weapon?: { slug: string; listed: [number, string[]][] }): SavedRivenPrices {
  const old = now - KEEP_FOR;
  const rivens = Object.fromEntries(Object.entries(s.rivens).filter(([, r]) => r.at >= old));
  const weapons = Object.fromEntries(Object.entries(s.weapons).filter(([, w]) => w.at >= old));
  if (riven) rivens[riven.id] = { key: riven.key, at: now, prices: riven.prices };
  if (weapon) weapons[weapon.slug] = { at: now, listed: weapon.listed };
  return { ...s, rivens, weapons };
}

/** The starting bid an auction keeps under a new buyout (see Rivens.reprice). */
export function startingFor(a: { starting: number; buyout: number | null }, buyout: number): number {
  // Bids only (no buyout), or bids under the buyout: it keeps taking bids.
  return a.buyout == null || a.starting < a.buyout ? Math.min(a.starting, buyout) : buyout;
}

/** A riven cycle as TennoScope's overlay draws it (its RivenOverlay.tsx): both rolls, graded, and which to keep. */
export interface CycleOverlay {
  key: string;
  at: number;
  /** Shown until then (unix ms). */
  until: number;
  weapon: string;
  verdict: RollChoice["verdict"];
  why: string;
  current: { name: string; grade: string; stats: { label: string; display: string; grade: string; buff: boolean }[]; price?: number | null };
  next: CycleOverlay["current"];
}

export function cycleOverlay(key: string, c: RollChoice, now = Date.now(), showFor = 25_000): CycleOverlay {
  const roll = (r: Riven) => ({ name: `${r.weapon} ${r.name}`, grade: r.grade, stats: r.stats.map((s) => ({ label: s.label, display: s.display, grade: s.grade, buff: s.buff })) });
  return { key, at: now, until: now + showFor, weapon: c.current.weapon, verdict: c.verdict, why: c.why, current: roll(c.current), next: roll(c.next) };
}
