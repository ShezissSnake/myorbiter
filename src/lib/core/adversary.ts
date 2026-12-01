// The adversary weapons, for Mastery's Adversary view: every Kuva, Tenet and Coda weapon in the
// catalog, whether the player holds it and has mastered it, how it is got, and what going for one
// takes: the mods that finish its adversary (Requiem mods for a Kuva Lich and a Sister of Parvos,
// Antivirus mods for a Technocyte Coda), what each kind of adversary needs to appear, and which
// warframe gives a Lich's or a Sister's weapon which bonus element.
//
// Held and mastered are told apart: the game keeps the mastery of a weapon the player has since
// sold, so a weapon can be mastered and not held. What is left is what is not mastered.
import type { Model } from "./model";
import type { CatalogItem } from "./types";
import type { Acquisition } from "./acquire";
import { masteryRow, requiemUsedUp, REQUIEM_MOD, ANTIVIRUS_MOD } from "./views";
import { overframeItemPage, type OverframeFile } from "./builds/overframeList";

export type AdversaryKind = "kuva" | "tenet" | "coda";
export const ADVERSARY_KINDS: readonly AdversaryKind[] = ["kuva", "tenet", "coda"];
export type ModFamily = "requiem" | "antivirus";

export interface AdversaryInfo {
  /** The group's heading. */
  label: string;
  /** Who carries the weapons. */
  adversary: string;
  /** The mods that finish that adversary. */
  mods: ModFamily;
  /**
   * What the game asks before the adversary appears, as far as the researched notes
   * (`src/lib/data/acquisition.json`) and the official wiki's progenitor page (PROGENITOR_SOURCE)
   * say it; `tests/adversary.test.ts` holds each fact to one of them.
   */
  start: string;
  /** How its mods are used, as the wiki says it. */
  modsRule: string;
  /** Where players say they go for one: a popular choice, not MyOrbiter's finding. Null: none known. */
  popular: string | null;
}

export const ADVERSARY: Record<AdversaryKind, AdversaryInfo> = {
  kuva: {
    label: "Kuva",
    adversary: "Kuva Lich",
    mods: "requiem",
    start: "A Kuva Lich needs The War Within, MR 5 and Railjack. It comes from a Kuva Larvling, which appears in a regular Grineer mission of level 20 or more (not in Sorties, Void Fissures, Invasions, quests or Dark Sectors): retry Larvlings until one shows the weapon you want, then vanquish the Lich with the right Requiem mods.",
    modsRule: "Oull stands in for any one missing Requiem mod.",
    popular: "Cassini, on Saturn",
  },
  tenet: {
    label: "Tenet",
    adversary: "Sister of Parvos",
    mods: "requiem",
    start: "A Sister of Parvos's candidate appears after the Granum Void in a Corpus Ship mission of level 10 or more: spawn candidates until one carries the weapon you want, then hunt and vanquish her. Some Tenet melee weapons are sold by Ergo Glast instead.",
    modsRule: "Oull stands in for any one missing Requiem mod.",
    popular: "the Pluto ship capture",
  },
  coda: {
    label: "Coda",
    adversary: "Technocyte Coda",
    mods: "antivirus",
    start: "Coda weapons are bought from Eleanor (The Hex, Höllvania Central Mall) for Live Heartcell, earned by vanquishing a Technocyte Coda; the stock rotates every 4 days, and buying needs MR 17. MyOrbiter's notes don't say what makes a Technocyte Coda appear.",
    modsRule: "A Coda has no sequence: one of the eight Antivirus mods is the right one, up to three are fitted at once, and no mod stands for another.",
    popular: null,
  },
};

const WEAPON = /^(Primary|Secondary|Melee|Arch-Gun|Arch-Melee)$/;

/** Which adversary a weapon comes from, by its name; null for anything else. */
export function adversaryKind(name: string): AdversaryKind | null {
  if (/^Kuva /.test(name)) return "kuva";
  if (/^Tenet /.test(name)) return "tenet";
  if (/^(Dual )?Coda /.test(name)) return "coda";
  return null;
}

/** Where the progenitor table comes from, and when that page was last edited. */
export const PROGENITOR_SOURCE = { page: "Adversary System/Progenitor", site: "wiki.warframe.com", edited: "2 April 2026", read: "2026-12-01" } as const;

/**
 * Which warframe, as a Kuva Lich's or a Sister of Parvos's progenitor, gives its weapon which bonus
 * element: the one table made by hand here, copied from the official wiki's progenitor page
 * (PROGENITOR_SOURCE). A Prime or Umbra frame gives its base frame's element. A Technocyte Coda is
 * outside it ("exempt from the Progenitor Warframe system", the wiki says). Frames the item catalog
 * doesn't know stay in, shown by name; `tests/adversary.test.ts` names them.
 */
export const PROGENITOR: readonly { element: string; frames: readonly string[] }[] = [
  { element: "Impact", frames: ["Baruuk", "Dante", "Gauss", "Grendel", "Rhino", "Sevagoth", "Sirius & Orion", "Wukong", "Zephyr"] },
  { element: "Heat", frames: ["Chroma", "Ember", "Inaros", "Jade", "Kullervo", "Nezha", "Protea", "Temple", "Uriel", "Vauban", "Wisp"] },
  { element: "Cold", frames: ["Frost", "Gara", "Hildryn", "Koumei", "Narin", "Revenant", "Styanax", "Titania", "Trinity"] },
  { element: "Electricity", frames: ["Banshee", "Caliban", "Excalibur", "Follie", "Gyre", "Limbo", "Nova", "Valkyr", "Volt"] },
  { element: "Toxin", frames: ["Atlas", "Dagath", "Ivara", "Khora", "Nekros", "Nidus", "Nokko", "Oberon", "Oraxia", "Saryn"] },
  { element: "Magnetic", frames: ["Citrine", "Cyte-09", "Harrow", "Hydroid", "Lavos", "Mag", "Mesa", "Xaku", "Yareli"] },
  { element: "Radiation", frames: ["Ash", "Equinox", "Garuda", "Loki", "Mirage", "Nyx", "Octavia", "Qorvex", "Voruna"] },
];

/** How big the bonus is, as the wiki says it. */
export const BONUS_RANGE = "between 25 % and 60 % of the weapon's base damage";

/** The element a frame gives as a progenitor (a Prime or Umbra gives its base frame's); null when the table hasn't got it. */
export function progenitorElement(frame: string): string | null {
  const base = frame.replace(/ (Prime|Umbra)$/, "");
  return PROGENITOR.find((r) => r.frames.includes(base))?.element ?? null;
}

/** A held copy's bonus element, as the inventory read passed it: the game's tag and value. */
export interface Bonus {
  /** The element in words ("Heat"), or null for a tag MyOrbiter doesn't know. */
  element: string | null;
  tag: string;
}

/**
 * The element a bonus tag names (`InnateHeatDamage`). The tag's shape and its words are a guess,
 * not yet checked against a live account's inventory: the element's own name, and the game's
 * internal words its mod paths and colour keys use (`WeaponFireDamageMod`, `WeaponFreezeDamageMod`,
 * `DT_POISON_COLOR`); Mag and Rad have nothing behind them. An unknown tag names no element.
 */
const TAG_ELEMENT: Record<string, string> = {
  Heat: "Heat",
  Fire: "Heat",
  Cold: "Cold",
  Freeze: "Cold",
  Electricity: "Electricity",
  Toxin: "Toxin",
  Poison: "Toxin",
  Impact: "Impact",
  Magnetic: "Magnetic",
  Mag: "Magnetic",
  Radiation: "Radiation",
  Rad: "Radiation",
};
export function bonusElement(tag: string): string | null {
  const m = /^Innate([A-Za-z]+)Damage$/.exec(tag);
  return m ? (TAG_ELEMENT[m[1]] ?? null) : null;
}

export interface AdversaryWeapon {
  unique: string;
  name: string;
  kind: AdversaryKind;
  /** Primary, Secondary, Melee, Arch-Gun… */
  category: string;
  held: boolean;
  mastered: boolean;
  /** How it is got (as if not held, so a held one still says where it came from). */
  acq: Acquisition;
  /** Its own page on Overframe (all its builds), from the bundled list's helper; null when the list gives none. */
  overframe: string | null;
  /** Each held copy's bonus element, when the inventory read passed one. */
  bonuses: Bonus[];
}

/** The copies' bonus elements, from the gear the inventory read passed (`bonus: [[tag, value]]`). */
function bonusesOf(m: Model, unique: string): Bonus[] {
  const out: Bonus[] = [];
  for (const copy of m.gearOf(unique)) {
    const list: unknown = copy.bonus;
    if (!Array.isArray(list)) continue;
    for (const b of list) {
      if (!Array.isArray(b) || typeof b[0] !== "string") continue;
      out.push({ element: bonusElement(b[0]), tag: b[0] });
    }
  }
  return out;
}

/** Every adversary weapon the catalog has, by kind then name. */
export function adversaryWeapons(m: Model, overframe: OverframeFile | null = null): AdversaryWeapon[] {
  const out: AdversaryWeapon[] = [];
  for (const item of m.catalogByUnique.values()) {
    const kind = adversaryKind(item.name);
    if (!kind || !item.masterable || !WEAPON.test(item.category)) continue;
    out.push(weapon(m, item, kind, overframe));
  }
  const order = (k: AdversaryKind) => ADVERSARY_KINDS.indexOf(k);
  return out.sort((a, b) => order(a.kind) - order(b.kind) || a.name.localeCompare(b.name));
}

function weapon(m: Model, item: CatalogItem, kind: AdversaryKind, overframe: OverframeFile | null): AdversaryWeapon {
  return {
    unique: item.uniqueName,
    name: item.name,
    kind,
    category: item.category,
    held: m.owned(item.uniqueName) > 0,
    mastered: m.isMastered(item.uniqueName),
    acq: masteryRow(m, item, true).acq,
    overframe: overframeItemPage(overframe, item),
    bonuses: bonusesOf(m, item.uniqueName),
  };
}

export interface AdversaryGroup {
  kind: AdversaryKind;
  weapons: AdversaryWeapon[];
  held: number;
  mastered: number;
  total: number;
}

/** The weapons by kind, each with how many are held and mastered, of how many. */
export function adversaryGroups(weapons: AdversaryWeapon[]): AdversaryGroup[] {
  return ADVERSARY_KINDS.map((kind) => {
    const ws = weapons.filter((w) => w.kind === kind);
    return { kind, weapons: ws, held: ws.filter((w) => w.held).length, mastered: ws.filter((w) => w.mastered).length, total: ws.length };
  });
}

/** What is left: not mastered. */
export const isLeft = (w: AdversaryWeapon): boolean => !w.mastered;

// ---------------------------------------------------------------- the mods

/** The Requiem mod that stands for any other: a Lich or Sister's missing one can be Oull. */
export const STAND_IN = "Oull";

export interface ModHeld {
  unique: string;
  name: string;
  /** Usable copies held. */
  have: number;
}

/** How many kinds the game has: eight Antivirus mods, as the wiki says (a catalog listing fewer is told apart). */
export const FAMILY_KINDS: Partial<Record<ModFamily, number>> = { antivirus: 8 };

export interface ModCheck {
  family: ModFamily;
  /** The kinds, each with the usable copies held (Oull not among them). */
  kinds: ModHeld[];
  /** The mod that stands for any other kind (Oull), when the family has one. */
  standIn: ModHeld | null;
  /** The kinds with no usable copy. */
  missing: string[];
  /** The maintainer's rule (needsWarning). */
  warn: boolean;
  /**
   * Whether it can be told: the inventory was read and the catalog lists the family's mods.
   * When not, nothing is missing and nothing warns.
   */
  known: boolean;
}

/**
 * Copies of a mod that can still be used: a Requiem mod's copies with every charge spent are still
 * held but don't count (requiemUsedUp, as Sell spares counts them; its max rank from the inventory,
 * else the catalog). Copies installed on the Parazon count: that is where they are used from.
 */
export function usableCopies(m: Model, unique: string): number {
  const rows = m.inventoryByBase.get(unique) ?? [];
  const maxRank = rows.find((r) => r.max_rank != null)?.max_rank ?? m.catalogByUnique.get(unique)?.maxRank ?? null;
  return rows.filter((r) => !requiemUsedUp(unique, r.rank, maxRank)).reduce((n, r) => n + Math.max(0, r.quantity), 0);
}

/**
 * Whether the mods held fall short of finishing an adversary: no warning when every kind is held,
 * none when one kind is missing and a usable stand-in (Oull) is held, a warning otherwise.
 */
export function needsWarning(missing: number, standInHeld: boolean): boolean {
  if (missing <= 0) return false;
  if (missing === 1 && standInHeld) return false;
  return true;
}

/** No inventory read at all (as listGuard.ts's noInventoryRead): nothing held can be told. */
export const noRead = (m: Model): boolean => !m.observedAt && m.inventoryByBase.size === 0;

const FAMILY_PATH: Record<ModFamily, RegExp> = { requiem: REQUIEM_MOD, antivirus: ANTIVIRUS_MOD };

/** The family's mods as the catalog lists them (and any the inventory holds that it doesn't), with what is held. */
export function modCheck(m: Model, family: ModFamily): ModCheck {
  const re = FAMILY_PATH[family];
  const names = new Map<string, string>();
  for (const item of m.catalogByUnique.values()) if (re.test(item.uniqueName)) names.set(item.uniqueName, item.name);
  for (const [unique, rows] of m.inventoryByBase) if (re.test(unique) && !names.has(unique)) names.set(unique, rows[0].name);
  const all: ModHeld[] = [...names].map(([unique, name]) => ({ unique, name, have: usableCopies(m, unique) })).sort((a, b) => a.name.localeCompare(b.name));
  const standIn = family === "requiem" ? (all.find((x) => x.name === STAND_IN) ?? null) : null;
  const kinds = all.filter((x) => x !== standIn);
  const known = !noRead(m) && kinds.length > 0;
  const missing = known ? kinds.filter((k) => k.have <= 0).map((k) => k.name) : [];
  return { family, kinds, standIn, missing, warn: known && needsWarning(missing.length, (standIn?.have ?? 0) > 0), known };
}

/** The warning's words: what is missing, and that Oull would cover one. Null when nothing warns. */
export function modWarning(c: ModCheck): string | null {
  if (!c.warn) return null;
  const list = c.missing.length < 2 ? c.missing.join("") : `${c.missing.slice(0, -1).join(", ")} and ${c.missing.at(-1)}`;
  const word = c.family === "requiem" ? "Requiem" : "Antivirus";
  const s = c.standIn;
  const oull = !s ? "" : c.missing.length === 1 ? `, and no ${s.name} to stand in for it` : s.have > 0 ? ` (${s.name} stands in for one only)` : `, and no ${s.name}`;
  return `Missing ${c.missing.length === 1 ? "the" : c.missing.length} ${word} mod${c.missing.length === 1 ? "" : "s"}: ${list}${oull}.`;
}
