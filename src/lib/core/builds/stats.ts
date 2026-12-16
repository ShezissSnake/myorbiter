// A mod's or an arcane's effect text, read into numbers: line by line, a stat and a value, and for
// a conditional line what switches it on, its stacks and its time.
//
// The text is the item data's max-rank text (`maxStats`), cleaned and with repeated entries
// dropped as `effectLines` does. Each entry is split at its line breaks, and "+1 Arcane Revive"
// (which ends every warframe arcane and is not a stat) is left out. A line that is only a trigger
// ("On Kill:") belongs to the lines after it (readEffects says which). Each line then comes out as
// one of three kinds:
//
//   plain        "+30% Ability Strength", "+165% Damage", "+120% Puncture": always on;
//   conditional  "On Kill: +30% Damage for 4s. Stacks up to 12x.", "x1.3 Damage to Grineer",
//                "+330% Damage while Invisible": on only when something happens, with its trigger,
//                chance, stacks and seconds where the text names them;
//   not counted  anything else, kept with its words: ability augments, stance text, a stat
//                MyOrbiter doesn't know, a sentence it can't read.
//
// The reader fails closed: a line is turned into numbers only when every part of it is read, and
// a stat is read only when its name is in STAT_NAMES. Anything else is "not counted", never
// dropped and never guessed at. A word is found in the reader's tables only when the table itself
// holds it (`has`), so a name every object inherits ("constructor", "__proto__") is never found.
// A few effects the text alone gets wrong are corrected by EFFECT_EXCEPTIONS below, each entry
// with the effect's own words.
//
// One line is read in part, on purpose: Arcane Crepuscular's "While invisible, gain +30% Ability
// Strength and +3x Final Critical Damage." counts the strength and leaves the "+3x Final Critical
// Damage" out (its note says so). A final critical multiplier is no stat the reader knows, and the
// strength is the part a frame's numbers need. It is the one exception to "whole or not at all".
//
// Values are at max rank, as the item data keeps them. A stacking value is the value of one
// stack; `fullValue` gives it at full stacks. How values add up into a build's numbers is not
// here: that is the builds' numbers, which stand on this reader.
//
// For the stage that adds numbers up: Retribution's "+80 Electricity" is counted as a flat value,
// but it follows a sentence about damage when the shield is struck by melee enemies, which may
// govern it; it is not a weapon's "%" element. "Multishot cannot be modified" (Pistol and Primary
// Acuity) and the sentences that convert damage ("Convert all base Physical Damage to ...",
// "Converts all elemental damage ...") are not counted, and they limit no line beside them here.

import { cleanText, effectLines } from "../describe";
import type { CatalogItem } from "../types";

/** What a value raises, by the effect text's own name for it (STAT_NAMES). */
export type StatKey =
  | "abilityStrength" | "abilityDuration" | "abilityEfficiency" | "abilityRange" | "castingSpeed"
  | "health" | "maxHealth" | "healthRegen" | "shieldCapacity" | "shieldRecharge" | "shieldRechargeDelay" | "armor" | "energyMax" | "overguardMax"
  | "sprintSpeed" | "parkourVelocity" | "slide" | "friction" | "aimGlideWallLatch"
  | "damage" | "meleeDamage" | "factionDamage" | "impact" | "puncture" | "slash"
  | "heat" | "cold" | "electricity" | "toxin" | "blast" | "corrosive" | "gas" | "magnetic" | "radiation" | "viral"
  | "tau" | "bind" | "marrow" | "rend"
  | "criticalChance" | "criticalDamage" | "statusChance" | "statusDuration" | "statusDamage"
  | "multishot" | "fireRate" | "attackSpeed" | "reloadSpeed" | "magazineCapacity" | "ammoMaximum"
  | "punchThrough" | "projectileSpeed" | "beamRange" | "range" | "accuracy" | "weaponRecoil" | "zoom"
  | "headshotMultiplier" | "weakPointDamage" | "finisherDamage" | "slamAttackDamage" | "heavyAttackEfficiency" | "heavyAttackWindUp"
  | "comboDuration" | "initialCombo" | "comboCountChance";

/** A table's own entry for a word, never one every object inherits ("constructor", "__proto__"). */
function has<T>(table: Readonly<Record<string, T>>, word: string): T | undefined {
  return Object.hasOwn(table, word) ? table[word] : undefined;
}

/**
 * The stat names the reader knows, lower-cased as the effect text writes them after the number.
 * A name not here makes its line "not counted".
 */
export const STAT_NAMES: Readonly<Record<string, StatKey>> = {
  "ability strength": "abilityStrength",
  "ability duration": "abilityDuration",
  "ability efficiency": "abilityEfficiency",
  "ability range": "abilityRange",
  "casting speed": "castingSpeed",
  "health": "health",
  "max health": "maxHealth",
  "health regen/s": "healthRegen",
  "shield capacity": "shieldCapacity",
  "shield recharge": "shieldRecharge",
  "shield recharge delay": "shieldRechargeDelay",
  "armor": "armor",
  "energy max": "energyMax",
  "overguard max": "overguardMax",
  "sprint speed": "sprintSpeed",
  "to parkour velocity": "parkourVelocity",
  "parkour velocity": "parkourVelocity",
  "slide": "slide",
  "friction": "friction",
  "aim glide/wall latch duration": "aimGlideWallLatch",
  "damage": "damage",
  "melee damage": "meleeDamage",
  "impact": "impact",
  "puncture": "puncture",
  "slash": "slash",
  "heat": "heat",
  "cold": "cold",
  "electricity": "electricity",
  "toxin": "toxin",
  "blast": "blast",
  "corrosive": "corrosive",
  "gas": "gas",
  "magnetic": "magnetic",
  "radiation": "radiation",
  "viral": "viral",
  "tau": "tau",
  "tau damage": "tau",
  "bind": "bind",
  "marrow": "marrow",
  "rend": "rend",
  "critical chance": "criticalChance",
  "critical damage": "criticalDamage",
  "status chance": "statusChance",
  "status duration": "statusDuration",
  "status damage": "statusDamage",
  "multishot": "multishot",
  "fire rate": "fireRate",
  "attack speed": "attackSpeed",
  "reload speed": "reloadSpeed",
  "magazine capacity": "magazineCapacity",
  "ammo maximum": "ammoMaximum",
  "punch through": "punchThrough",
  "projectile speed": "projectileSpeed",
  "beam range": "beamRange",
  "range": "range",
  "accuracy": "accuracy",
  "weapon recoil": "weaponRecoil",
  "zoom": "zoom",
  "to headshot multiplier": "headshotMultiplier",
  "weak point damage": "weakPointDamage",
  "finisher damage": "finisherDamage",
  "slam attack damage": "slamAttackDamage",
  "heavy attack efficiency": "heavyAttackEfficiency",
  "heavy attack wind up speed": "heavyAttackWindUp",
  "combo duration": "comboDuration",
  "initial combo": "initialCombo",
  "combo count chance": "comboCountChance",
};

/**
 * Stat names with a doubling the text gives in brackets ("+60% Fire Rate (x2 for Bows)"): read as
 * the stat, with `doubledFor` naming where the value counts twice. That the value doubles there,
 * on bows or on heavy attacks, is recalled from the game's rules and not checked in game; nothing
 * here doubles it.
 */
const DOUBLED: Readonly<Record<string, string>> = {
  "fire rate (x2 for bows)": "Bows",
  "critical chance (x2 for heavy attacks)": "Heavy Attacks",
};

/**
 * Conditions the text puts after a stat ("+330% Damage while Invisible"), as a conditional line's
 * trigger. That "when Aiming" (Galvanized Scope and the like) holds only while aiming, apart from
 * the trigger before it, is recalled and not checked in game.
 */
const CONDITIONS: Readonly<Record<string, string>> = {
  "when aiming": "When aiming",
  "while aim gliding": "While aim gliding",
  "while airborne": "While airborne",
  "while invisible": "While invisible",
};

/** Weapons a value is limited to ("+150% Damage to Pistols"), as the text names them. */
const SCOPES: Readonly<Record<string, string>> = {
  "primary weapons": "Primary weapons",
  "primary weapons (excludes shotguns)": "Primary weapons, not shotguns",
  "primary and secondary weapons": "Primary and secondary weapons",
  "pistols": "Pistols",
  "shotguns": "Shotguns",
  "sniper rifles": "Sniper rifles",
  "melee weapons": "Melee weapons",
};

export type EffectKind = "plain" | "conditional" | "not-counted";

/** One number read from a line. `unit` "%" is a percentage, "flat" a plain amount, "s" seconds, "x" a multiplier. */
export interface EffectValue {
  stat: StatKey;
  value: number;
  unit: "%" | "flat" | "s" | "x";
  /** Where the value counts twice, as the text says it ("Bows", "Heavy Attacks"). */
  doubledFor?: string;
}

export interface EffectLine {
  kind: EffectKind;
  /** The line's own words, cleaned, with a trigger line before it joined on ("On Kill: +30% Damage for 4s…"). */
  text: string;
  /** Empty when not counted. For a stacking line, each value is one stack's. */
  values: EffectValue[];
  /** What switches a conditional line on: "On Kill", "When aiming", "Against Grineer". */
  trigger?: string;
  /** The chance the trigger has to switch it on, in percent ("30% chance for…"). */
  chance?: number;
  /** The most stacks it can have. */
  stacks?: number;
  /** How long it lasts once on, in seconds. */
  seconds?: number;
  /** Weapons it is limited to ("Pistols"). */
  scope?: string;
  /** Why it is not counted, or what an exception's reading leaves out. */
  note?: string;
  /** Read from EFFECT_EXCEPTIONS rather than from the text. */
  exception?: true;
}

type ExceptionRead = Omit<EffectLine, "text" | "exception">;

/**
 * Effects whose text alone reads wrongly, by item name. Each entry has the line's own words (as
 * `readEffects` gives them in `text`) and how that line is read instead. A line whose words no
 * longer match is read from its text as any other.
 *
 * Recalled from the game's rules and not checked in game: that Power Donation's lost 30% shows in
 * the player's own strength; that Growing Power raises the wearer's strength too, not only the
 * squad's; that Molt Efficiency reaches its 36% in six steps of 6%; that Molt Vigor's unsigned 45%
 * is a gain.
 */
export const EFFECT_EXCEPTIONS: Readonly<Record<string, readonly { words: string; read: ExceptionRead }[]>> = {
  "Precision Intensify": [
    { words: "+90% Ability Strength for your 4th Ability", read: { kind: "conditional", values: [{ stat: "abilityStrength", value: 90, unit: "%" }], trigger: "For the fourth ability only" } },
  ],
  "Power Donation": [
    { words: "You lose 30% Ability Strength", read: { kind: "plain", values: [{ stat: "abilityStrength", value: -30, unit: "%" }] } },
    { words: "Squadmates gain 30% Ability Strength", read: { kind: "not-counted", values: [], note: "The squad's strength, not this build's." } },
  ],
  "Growing Power": [
    { words: "On Status Effect with Weapon: Squad increases personal Ability Strength by 25% for 6s.", read: { kind: "conditional", values: [{ stat: "abilityStrength", value: 25, unit: "%" }], trigger: "On status effect with a weapon", seconds: 6 } },
  ],
  "Archon Intensify": [
    { words: "Restoring health with abilities grants +30% Ability Strength for 10s.", read: { kind: "conditional", values: [{ stat: "abilityStrength", value: 30, unit: "%" }], trigger: "On healing with an ability", seconds: 10 } },
  ],
  "Molt Vigor": [
    { words: "On Operator Ability: 45% Ability Strength on next Warframe Ability Cast", read: { kind: "conditional", values: [{ stat: "abilityStrength", value: 45, unit: "%" }], trigger: "On Operator ability, for the next Warframe ability" } },
  ],
  "Molt Efficiency": [
    { words: "While Shields are Active: Gain 6% Ability Duration per second, up to a maximum of 36%", read: { kind: "conditional", values: [{ stat: "abilityDuration", value: 6, unit: "%" }], trigger: "While shields are active, a stack a second", stacks: 6 } },
  ],
  "Arcane Power Ramp": [
    { words: "On Ability Cast: Next Ability cast gains +9% Ability Strength, stacking up to 4x. Resets when the same ability is recast consecutively.", read: { kind: "conditional", values: [{ stat: "abilityStrength", value: 9, unit: "%" }], trigger: "On ability cast, for the next other ability", stacks: 4 } },
  ],
  "Arcane Crepuscular": [
    { words: "While invisible, gain +30% Ability Strength and +3x Final Critical Damage.", read: { kind: "conditional", values: [{ stat: "abilityStrength", value: 30, unit: "%" }], trigger: "While invisible", note: "The +3x Final Critical Damage is not counted." } },
  ],
  "Arcane Bellicose": [
    { words: "Gain 6% Ability Strength for every 250 Max Health up to 72%.", read: { kind: "not-counted", values: [], note: "Worked out from the frame's health, which is not counted yet." } },
  ],
  "Arcane Expertise": [
    { words: "100% of Ability Strength modifiers are also applied to Max Shields.", read: { kind: "not-counted", values: [], note: "Worked out from the build's strength and the frame's shields, which are not counted yet." } },
  ],
  "Arcane Battery": [
    { words: "Gain 0.30 maximum Energy per Armor point, up to 1000 Energy.", read: { kind: "not-counted", values: [], note: "Worked out from the frame's armour and energy, which are not counted yet." } },
  ],
  "Primary Overcharge": [
    { words: "While at or above 90% Energy: Gain 35% of Max Energy as Multishot, capped at 350%.", read: { kind: "not-counted", values: [], note: "Worked out from the frame's energy, which is not counted yet." } },
  ],
};

const REVIVE = "+1 Arcane Revive";
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const num = (s: string) => Number(s.replace(/,/g, ""));

/** A line that is only a trigger, for the line after it: "On Kill:", "On Weak Point Hit:". */
const HEADER = /^((?:On|While|When) [^:]{1,60}):$/;
/** A trigger and its effect on one line: "On Enemy Frozen: Gain +2% Ability Strength…". */
const INLINE = /^((?:On|While|When) [^:]{1,60}):\s+(.+)$/;
const STACKS = /\.? Stacks up to (\d+)x\.?$/;
const SECONDS = new RegExp(String.raw` for (${NUM})s\.?$`);
const CHANCE = new RegExp(String.raw`^(${NUM})% chance for (.+)$`);
// A faction mod's "x1.3 Damage to Grineer": a multiplier on top of everything else, against that
// faction only. Recalled from the game's rules and not checked in game.
const FACTION = new RegExp(String.raw`^x(${NUM}) Damage to (Grineer|Corpus|Infested|Orokin|Murmur|Sentients?|Corrupted)$`);
const PART = new RegExp(String.raw`^([+-])(${NUM})(%|s)? (.+)$`);

/** One stat part ("+30% Ability Strength"), or null when any of it is not read. */
function readPart(part: string): EffectValue | null {
  const m = PART.exec(part.trim());
  if (!m) return null;
  const name = m[4].trim().toLowerCase();
  const doubledFor = has(DOUBLED, name);
  const stat = has(STAT_NAMES, doubledFor ? name.replace(/ \(x2 for [^)]+\)$/, "") : name);
  if (!stat) return null;
  const value = (m[1] === "-" ? -1 : 1) * num(m[2]);
  const unit = m[3] === "%" ? "%" : m[3] === "s" ? "s" : "flat";
  return doubledFor ? { stat, value, unit, doubledFor } : { stat, value, unit };
}

/** A line's effect, after any trigger before it: the values and what limits them, or null when not read. */
function readBody(body: string): Omit<EffectLine, "kind" | "text"> | null {
  let rest = body.trim();
  const out: Omit<EffectLine, "kind" | "text"> = { values: [] };
  const faction = FACTION.exec(rest);
  if (faction) return { values: [{ stat: "factionDamage", value: num(faction[1]), unit: "x" }], trigger: `Against ${faction[2]}` };
  const chance = CHANCE.exec(rest);
  if (chance) { out.chance = num(chance[1]); rest = chance[2]; }
  const stacks = STACKS.exec(rest);
  if (stacks) { out.stacks = Number(stacks[1]); rest = rest.slice(0, stacks.index); }
  const seconds = SECONDS.exec(rest);
  if (seconds) { out.seconds = num(seconds[1]); rest = rest.slice(0, seconds.index); }
  rest = rest.replace(/\.$/, "");
  for (const [words, trigger] of Object.entries(CONDITIONS)) {
    if (rest.toLowerCase().endsWith(` ${words}`)) { out.trigger = trigger; rest = rest.slice(0, -words.length - 1); break; }
  }
  const scope = / to ([A-Za-z ()]+)$/.exec(rest);
  const scopeName = scope ? has(SCOPES, scope[1].toLowerCase()) : undefined;
  if (scope && scopeName) { out.scope = scopeName; rest = rest.slice(0, scope.index); }
  rest = rest.replace(/^Gain (?=[+-])/, "");
  for (const part of rest.split(" and ")) {
    const v = readPart(part);
    if (!v) return null;
    out.values.push(v);
  }
  return out;
}

/** One line, with the trigger line before it if there was one. */
function readLine(name: string, header: string | null, line: string): EffectLine {
  const text = header ? `${header}: ${line}` : line;
  const fix = has(EFFECT_EXCEPTIONS, name)?.find((e) => e.words === text);
  if (fix) return { ...fix.read, text, exception: true };
  let trigger = header;
  let body = line;
  if (!trigger) {
    const inline = INLINE.exec(line);
    if (inline) { trigger = inline[1]; body = inline[2]; }
  }
  const read = readBody(body);
  if (!read) return { kind: "not-counted", text, values: [], note: "Not read as a number." };
  if (trigger) read.trigger = read.trigger ? `${trigger}, ${read.trigger.toLowerCase()}` : trigger;
  const conditional = read.trigger != null || read.chance != null || read.stacks != null || read.seconds != null;
  if (conditional && !read.trigger) return { kind: "not-counted", text, values: [], note: "Timed or stacking, with nothing that says what switches it on." };
  return { kind: conditional ? "conditional" : "plain", text, ...read };
}

/**
 * An item's effect text before reading: cleaned, repeated entries dropped (`effectLines`), each
 * entry split at its line breaks, "+1 Arcane Revive" left out.
 */
export function effectEntries(item: Pick<CatalogItem, "maxStats">): string[][] {
  return effectLines(item as CatalogItem)
    .map((e) => e.split("\n").map((l) => cleanText(l)).filter((l) => l && l !== REVIVE))
    .filter((ls) => ls.length > 0);
}

const NO_EFFECT = "A trigger with no effect after it.";
const AFTER_UNKNOWN = "Follows a line ending in a colon that is not read, which may limit it.";
const AFTER_EMPTY = "Follows a trigger line with nothing under it in its own entry, which may be its trigger.";
const GROUP_DIFFERS = "Shares its trigger with other lines whose time, stacks or limits differ, so which of them applies to it is not known.";

const uncounted = (l: EffectLine, note: string): EffectLine => ({ kind: "not-counted", text: l.text, values: [], note });
// The limits compared are chance, stacks, time and weapons. A condition after the stat ("when
// Aiming") is not part of them: it goes into that line's own trigger, so two lines under one
// trigger where only one says "when Aiming" are both counted, each with its own trigger.
const limits = (l: EffectLine) => JSON.stringify([l.chance, l.stacks, l.seconds, l.scope]);

/**
 * Two or more lines under one trigger line: counted only when every one of them is read and they
 * name the same chance, stacks, time and weapons. Otherwise the text doesn't say whether one
 * line's "for 12s" or "Stacks up to 4x" holds for the others (Split Flights, Combo Fury).
 */
function settleGroup(group: EffectLine[]): EffectLine[] {
  if (group.length < 2) return group;
  const same = group.every((l) => l.kind !== "not-counted" && !l.exception && limits(l) === limits(group[0]));
  return same ? group : group.map((l) => (l.kind === "not-counted" ? l : uncounted(l, GROUP_DIFFERS)));
}

/**
 * A mod's or an arcane's effect text, read line by line. Every line of the text comes out once,
 * as plain, conditional or not counted.
 *
 * A trigger line ("On Kill:") is joined to the lines after it in the same entry, up to the next
 * trigger line, except a line the item data also gives as an entry of its own: an arcane repeats
 * its always-on lines that way (Primary Merciless's "+30% Reload Speed"); that such a repeated
 * line is always on is recalled and not checked in game. A line ending in a colon that is not a
 * trigger the reader knows makes the rest of its entry not counted. A trigger line that ends its
 * entry with nothing under it makes the lines of the entries after it not counted: the text
 * doesn't say whether they are its.
 */
export function readEffects(item: Pick<CatalogItem, "name" | "maxStats">): EffectLine[] {
  const own = new Set((item.maxStats ?? []).map(cleanText));
  const out: EffectLine[] = [];
  let orphaned = false;
  for (const entry of effectEntries(item)) {
    if (orphaned) {
      for (const line of entry) out.push({ kind: "not-counted", text: line, values: [], note: AFTER_EMPTY });
      continue;
    }
    let header: string | null = null;
    let group: number[] = [];
    let blocked = false;
    const close = () => {
      if (header != null && !group.length) out.push({ kind: "not-counted", text: `${header}:`, values: [], note: NO_EFFECT });
      settleGroup(group.map((i) => out[i])).forEach((l, k) => { out[group[k]] = l; });
      group = [];
    };
    for (const line of entry) {
      if (blocked) { out.push({ kind: "not-counted", text: line, values: [], note: AFTER_UNKNOWN }); continue; }
      const h = HEADER.exec(line);
      if (h) { close(); header = h[1]; continue; }
      if (line.endsWith(":")) {
        close();
        header = null;
        blocked = true;
        out.push({ kind: "not-counted", text: line, values: [], note: "Not read as a number." });
        continue;
      }
      const under = header != null && (!group.length || !own.has(line));
      if (under) group.push(out.length);
      out.push(readLine(item.name, under ? header : null, line));
    }
    if (header != null && !group.length && !blocked) orphaned = true;
    close();
  }
  return out;
}

/**
 * A value at full stacks: one stack's value times the line's stacks (or the value as it is). That
 * stacks add up this way (Molt Augmented 0.24 x 250 = 60) is recalled and not checked in game.
 */
export const fullValue = (line: Pick<EffectLine, "stacks">, v: Pick<EffectValue, "value">): number => v.value * (line.stacks ?? 1);
