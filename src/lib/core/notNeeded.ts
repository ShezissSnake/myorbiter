// Gear you no longer need and can't trade: a weapon, frame or companion a better version of
// which you own (the Dual Decurion once you have Prisma Dual Decurions; what that version is lower
// in is named), and extra copies of something mastered. They go for credits (or, for a plain
// warframe not subsumed yet, to the Helminth).
//
// Held apart, to trade: a never-used copy of gear traded built (a Prisma, a syndicate's weapon,
// usedCopy.ts). A copy MyOrbiter can't tell about isn't put down for credits either.
//
// Kept back, and said why: one you haven't mastered yet; one a recipe you haven't mastered takes
// (two Broncos for the Akbronco); one with its Incarnon Genesis installed when the better one
// has none; one you chose to keep. Versions side by side (a Prime and a Vandal, a Prime and an
// Umbra) aren't straight upgrades of each other: neither is offered.
import { gearKindOf, usesReactor } from "./builds/gear";
import { familyOf as modularFamily } from "./modular";
import type { EmptyWhy } from "./emptyWhy";
import type { Model } from "./model";
import { neverUsed, soldAlone, tradedBuilt } from "./usedCopy";
import { lowerIn } from "./versionStats";

/**
 * One copy of a weapon, frame or companion, as the patched TennoScope read it from the game. Every
 * field after `p` is optional: an older TennoScope doesn't pass it, and a copy without any (no
 * Forma'd slot, no shard) leaves it out.
 */
export interface GearCopy {
  /** The item's path. */
  type: string;
  /** The game's feature bits (FEATURE): 1 Orokin Catalyst/Reactor, 2 Exilus, 8 gilded, 512 Incarnon Genesis installed. */
  f: number;
  /** Forma used on it. */
  p: number;
  /** The inventory section it sits in (LongGuns, Pistols, OperatorAmps, MoaPets, MechSuits, SpecialItems…), once TennoScope passes it. */
  s?: string;
  /** A modular build's parts: its chamber, strike, prism, model or board among them. */
  m?: string[];
  /** Its affinity, when it has any. */
  x?: number;
  /** Its polarised slots: [slot, the game's code, "AP_ATTACK"…]. `slotPolarities` names them as the catalog does. */
  pol?: [number, string][];
  /** A warframe's archon shards: [slot, colour ("ACC_RED", "ACC_GREEN_MYTHIC"…; null if the game gave none), the upgrade's path]. */
  shards?: [number, string | null, string][];
  /** The Helminth ability each of a warframe's configs puts in: [config, the ability's path, the ability slot it replaces]. */
  ab?: [number, string, number][];
  /** A Kuva, Tenet or Coda weapon's bonus element: [the game's tag ("InnateHeatDamage"…), its value as the game stores it]. `bonusElement` (adversary.ts) names it. */
  bonus?: [string, number][];
}

/**
 * The game's feature bits on a copy (`Features`). As the SpaceNinjaServer emulator sets them
 * (`eEquipmentFeatures`, and in its upgrades handler which item sets which): the catalyst or
 * reactor, the Exilus Adapter, the gravimag (`HeavyWeaponCatalyst`, arch-guns), gilding, an
 * arcane adapter (`Weapon…ArcaneUnlocker`: the first slot 32, the second 64), an Incarnon Genesis
 * and the Valence Adapter. Not yet checked against a live account's inventory.
 */
export const FEATURE = {
  DOUBLED: 1,
  EXILUS: 2,
  GRAVIMAG: 4,
  GILDED: 8,
  ARCANE_SLOT: 32,
  SECOND_ARCANE_SLOT: 64,
  INCARNON: 512,
  VALENCE_SWAP: 1024,
} as const;

/**
 * The game's polarity codes by the catalog's names (WFCD's config/polarities.json, lower-cased the
 * way the catalog writes them). AP_ANY is what WFCD calls the aura polarity.
 */
const POLARITY: Record<string, string> = {
  AP_ATTACK: "madurai",
  AP_DEFENSE: "vazarin",
  AP_TACTIC: "naramon",
  AP_POWER: "zenurik",
  AP_WARD: "unairu",
  AP_UMBRA: "umbra",
  AP_PRECEPT: "penjaga",
  AP_UNIVERSAL: "universal",
  AP_ANY: "aura",
};

/** A polarity code as the catalog names it ("AP_ATTACK" → "madurai"); null for a code MyOrbiter doesn't know. */
export function polarityName(code: string): string | null {
  return POLARITY[code] ?? null;
}

/**
 * A copy's polarised slots, by slot, named as the catalog does; a code MyOrbiter doesn't know keeps
 * the game's own ("AP_NEW"), so the slot still reads as polarised. Malformed entries are left out.
 */
export function slotPolarities(c: GearCopy): { slot: number; polarity: string }[] {
  if (!Array.isArray(c.pol)) return [];
  return c.pol
    .filter((e) => Array.isArray(e) && typeof e[0] === "number" && typeof e[1] === "string")
    .map(([slot, code]) => ({ slot, polarity: polarityName(code) ?? code }))
    .sort((a, b) => a.slot - b.slot);
}

export interface InstalledShard {
  slot: number;
  /** "red", "yellow", "blue", "green", "orange", "violet"; null when the game didn't say. */
  colour: string | null;
  /** Tauforged (the colour ends in _MYTHIC). */
  tauforged: boolean;
  /** The upgrade's path: which stat it gives. */
  upgrade: string;
}


export const INCARNON = 512;
/**
 * Weapons an Incarnon Genesis fits (and so every version of them), as of November 2026: used only
 * to warn when MyOrbiter can't see whether one is installed (a TennoScope without MyOrbiter's patch).
 */
const GENESIS = new Set([
  "Ack & Brunt", "Angstrum", "Anku", "Atomos", "Ballistica", "Bo", "Boar", "Boltor", "Braton", "Bronco", "Burston", "Ceramic Dagger", "Cestra", "Dera", "Despair",
  "Destreza", "Dread", "Dual Ichor", "Dual Toxocyst", "Furax", "Furis", "Gammacor", "Gorgon", "Hate", "Kunai", "Lato", "Latron", "Lex", "Magistar", "Miter",
  "Nami Solo", "Obex", "Okina", "Paris", "Sibear", "Sicarus", "Skana", "Soma", "Strun", "Stug", "Sybaris", "Torid", "Vasto", "Vectis", "Zylok",
]);
const DOUBLED = 1;

export interface CanGo {
  unique: string;
  name: string;
  /** How many copies can go. */
  copies: number;
  /** Of how many you have. */
  of: number;
  why: string;
  /** Which copies may go, when others are held apart (ToTrade): only used ones. Null when any may. */
  only: string | null;
  /** What each better version you have is lower in, with the figures; empty when one of them is lower in nothing. */
  lower: string[];
  /** What's in it, and what to do instead (Helminth, which copy to keep). */
  notes: string[];
  /** Something MyOrbiter can't see that would keep it: check before selling. */
  check: string | null;
  /** A plain warframe the Helminth hasn't had, as far as MyOrbiter can tell. */
  helminth: boolean;
}

/** Copies past what you keep that aren't put down for credits: never used, so traded for platinum, or not known to be used. */
export interface ToTrade {
  unique: string;
  name: string;
  /** How many of them were never used; 0 when that can't be told. */
  copies: number;
  /** Of how many you have. */
  of: number;
  notes: string[];
}

export interface KeptBack {
  unique: string;
  name: string;
  why: string;
  /** You chose to keep it (Undo puts it back on the list). */
  yours: boolean;
}

/** The slots whose gear is compared: same slot, same family. Modular parts (a chamber, a strike, a MOA's model, a K-Drive's board) aren't. */
const SLOTS = new Set(["LongGuns", "Pistols", "Melee", "Suits", "SpaceGuns", "SpaceMelee", "SpaceSuits", "SentinelWeapons", "Sentinels"]);
const LOWER = /^mk1-/i;
// Mutalist and Proboscis versions play differently from the plain ones: not counted as upgrades.
const PREFIX = /^(Prisma|Kuva|Tenet|Coda|Dex|Rakta|Sancti|Secura|Synoid|Telos|Vaykor|Ceti|Carmine|Mara) /;
const SUFFIX = / (Prime|Vandal|Wraith|Umbra)$/;

/**
 * An item's family and how it ranks in it: 0 for the MK1 version, 1 for the plain one, 2 for any
 * other (Prime, Prisma, Vandal, Wraith, Kuva, Tenet, a syndicate's). Names are compared without a
 * plural "s" ("Prisma Dual Decurions" is the Dual Decurion's).
 */
export function familyOf(name: string): { base: string; rank: number; key: string } {
  let base = name.trim();
  let rank = 1;
  if (LOWER.test(base)) {
    base = base.replace(LOWER, "");
    rank = 0;
  } else if (PREFIX.test(base) || SUFFIX.test(base)) {
    base = base.replace(PREFIX, "").replace(SUFFIX, "");
    rank = 2;
  }
  const key = base.toLowerCase().replace(/\s+/g, " ").replace(/s$/, "");
  return { base, rank, key };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

export function notNeeded(m: Model, gear: GearCopy[] | null, keep: ReadonlySet<string> = new Set()): { go: CanGo[]; trade: ToTrade[]; kept: KeptBack[] } {
  // Built copies you hold (the foundry's aren't yours yet), by path.
  const held = new Map<string, { name: string; qty: number; slot: string; frame: boolean }>();
  for (const [unique, rows] of m.inventoryByBase) {
    const cat = m.catalogByUnique.get(unique);
    if (!cat?.masterable || !cat.productCategory || !SLOTS.has(cat.productCategory) || /Modular|InfKitGun/.test(unique) || modularFamily(unique)) continue;
    const qty = rows.filter((r) => r.category === "weapon" || r.category === "frame" || r.category === "companion").reduce((n, r) => n + r.quantity, 0);
    if (qty > 0) held.set(unique, { name: cat.name, qty, slot: cat.productCategory, frame: cat.productCategory === "Suits" });
  }
  // What recipes you haven't mastered (and haven't built) still take of each: two Broncos for the Akbronco.
  const needs = new Map<string, { qty: number; for: string[] }>();
  for (const cat of m.catalogByUnique.values()) {
    if (!cat.masterable || !cat.components?.length || m.isMastered(cat.uniqueName) || m.owned(cat.uniqueName) > 0) continue;
    const counts = new Map<string, number>();
    for (const c of cat.components) if (held.has(c.uniqueName)) counts.set(c.uniqueName, (counts.get(c.uniqueName) ?? 0) + (c.itemCount ?? 1));
    for (const [u, n] of counts) {
      const was = needs.get(u) ?? { qty: 0, for: [] };
      needs.set(u, { qty: was.qty + n, for: [...was.for, cat.name] });
    }
  }
  const copies = new Map<string, GearCopy[]>();
  for (const g of gear ?? []) copies.set(g.type, [...(copies.get(g.type) ?? []), g]);
  const incarnon = (u: string) => (copies.get(u) ?? []).some((c) => (c.f & INCARNON) !== 0);
  const families = new Map<string, string[]>();
  for (const [u, h] of held) {
    const k = `${familyOf(h.name).key}|${h.slot}`;
    families.set(k, [...(families.get(k) ?? []), u]);
  }
  const genesisFor = (base: string) => GENESIS.has(base) || m.catalogNames.has(`${base} Incarnon Genesis`);

  const go: CanGo[] = [];
  const trade: ToTrade[] = [];
  const kept: KeptBack[] = [];
  for (const [u, h] of held) {
    const fam = familyOf(h.name);
    const better = (families.get(`${fam.key}|${h.slot}`) ?? []).filter((o) => o !== u && familyOf(held.get(o)!.name).rank > fam.rank);
    const betterNames = better.map((o) => held.get(o)!.name);
    const mastered = m.isMastered(u);
    const need = needs.get(u);
    const superseded = better.length > 0;
    // How many copies to keep: one to level while it isn't mastered; what recipes still take; and
    // your own copy unless something better does its job.
    const keepN = !mastered ? Math.max(1, need?.qty ?? 0) : (need?.qty ?? 0) + (superseded ? 0 : 1);
    const extra = h.qty - keepN;
    if (extra <= 0) {
      if (superseded) {
        const why = !mastered ? `Not mastered yet: level it to 30 first (${list(betterNames)} would replace it after)` : need ? `${list(need.for)} ${need.for.length === 1 ? "takes" : "take"} it, and you haven't mastered ${need.for.length === 1 ? "it" : "them"}` : "";
        if (why) kept.push({ unique: u, name: h.name, why, yours: false });
      }
      continue;
    }
    // A spare Kuva, Tenet or Coda copy is worth fusing into the one you keep (Valence Fusion), not selling.
    if (!superseded && /^(Kuva|Tenet|(Dual )?Coda) /.test(h.name)) {
      kept.push({ unique: u, name: h.name, why: `You have ${h.qty}: fuse the spare into the one you keep (Valence Fusion) to raise its bonus, rather than selling it`, yours: false });
      continue;
    }
    if (keep.has(u)) {
      kept.push({ unique: u, name: h.name, why: "You chose to keep it", yours: true });
      continue;
    }
    // Its Incarnon Genesis is installed and the better one has none: keep it.
    if (superseded && gear && incarnon(u) && !better.some(incarnon)) {
      kept.push({ unique: u, name: h.name, why: `Its Incarnon Genesis is installed, and ${list(betterNames)} ${betterNames.length === 1 ? "has" : "have"} none`, yours: false });
      continue;
    }
    const mine = copies.get(u) ?? [];
    // Gear traded built: the never-used copies past what you keep go to a player, and only the ones
    // known to be used go for credits.
    let credits = extra;
    let only: string | null = null;
    const cat = m.catalogByUnique.get(u)!;
    const kind = gearKindOf(cat);
    const doubler = kind && usesReactor(kind) ? "Orokin Reactor" : "Orokin Catalyst";
    if (tradedBuilt(cat)) {
      const unused = mine.filter((c) => neverUsed(c) === true).length;
      const unknown = mine.filter((c) => neverUsed(c) === null).length + Math.max(0, h.qty - mine.length);
      credits = Math.max(0, extra - unused - unknown);
      const toTrade = Math.min(extra, unused);
      const settled = soldAlone(cat);
      const worth = settled ? "can be traded for platinum" : "may be tradable for platinum";
      const say: string[] = [];
      if (toTrade) say.push(`${plural(toTrade, "never-used copy", "never-used copies")} ${worth}: ${settled ? "don't sell" : "check before selling"} ${toTrade === 1 ? "it" : "them"} for credits`);
      if (credits + toTrade < extra) {
        // With used copies to sell, the warning is about the untold ones only, as the credits row is about the rest.
        const [which, check] = h.qty === 1 ? ["whether it was used", "before selling it"]
          : !credits ? ["which copies were used", "before selling any"]
          : unknown === 1 ? ["whether 1 of them was used", "it before selling it"]
          : [`whether ${unknown} of them were used`, "them before selling them"];
        say.push(`MyOrbiter can't tell ${which}: a never-used one (no affinity, Forma or ${doubler}) ${worth}, so check ${check} for credits`);
      }
      if (credits && credits < extra) {
        const used = `(with affinity, Forma or an ${doubler} in it)`;
        only = unknown
          ? `Sell only a copy you're sure was used ${used}: MyOrbiter can't tell for ${unknown} of them, and a never-used one ${worth}`
          : `Sell only a used copy ${used}: a never-used one ${worth}`;
      }
      if (say.length) trade.push({ unique: u, name: h.name, copies: toTrade, of: h.qty, notes: say });
      if (!credits) continue;
    }
    const notes: string[] = [];
    const forma = mine.reduce((n, c) => n + (c.p || 0), 0);
    const doubled = mine.some((c) => (c.f & DOUBLED) !== 0);
    if (forma || doubled) notes.push(`${[forma ? plural(forma, "Forma", "Forma") : "", doubled ? `an ${doubler}` : ""].filter(Boolean).join(" and ")} in ${h.qty > 1 ? "your copies" : "it"}`);
    if (!superseded && h.qty > 1 && mine.length > 1) notes.push("Keep the copy with the most in it");
    // The Helminth takes only plain warframes (never a Prime or Umbra), each one once.
    const helminth = h.frame && fam.rank === 1 && !m.consumedSuits?.has(u);
    if (helminth) notes.push(m.consumedSuits ? "Or feed it to the Helminth: you haven't subsumed its ability" : "Or feed it to the Helminth, if you haven't subsumed its ability");
    if (need) notes.push(`Keep ${plural(need.qty, "copy", "copies")} for ${list(need.for)}`);
    const check = superseded && !gear && genesisFor(fam.base) ? `MyOrbiter can't see installed Incarnons yet: if you put its Incarnon Genesis in, keep it` : null;
    const versus = better.map((o) => ({ name: held.get(o)!.name, lower: lowerIn(cat, m.catalogByUnique.get(o)) }));
    const clear = versus.filter((v) => v.lower?.length === 0).map((v) => v.name);
    const unknownStats = !clear.length && versus.some((v) => v.lower === null);
    const tail = mastered ? ", and this one is mastered" : `: keep ${plural(keepN, "copy", "copies")} to level first`;
    go.push({
      unique: u,
      name: h.name,
      copies: credits,
      of: h.qty,
      why: superseded
        ? clear.length
          ? `${list(clear)} ${clear.length === 1 ? "is" : "are"} as good or better in every stat MyOrbiter compares${tail}`
          : `You have ${list(betterNames)}, ${betterNames.length === 1 ? "another version" : "other versions"} of it${tail}${unknownStats ? ". The stats aren't there for both, so check them before selling" : ""}`
        : mastered
          ? `You have ${h.qty}, and it's mastered${only ? "" : ": one is enough"}`
          : `You have ${h.qty}: keep ${plural(keepN, "copy", "copies")} to level it${only ? "" : ", the rest aren't needed"}`,
      only,
      lower: clear.length ? [] : versus.filter((v) => v.lower?.length).map((v) => `${v.name} has ${list(v.lower!)}`),
      notes,
      check,
      helminth,
    });
  }
  go.sort((a, b) => a.name.localeCompare(b.name));
  trade.sort((a, b) => a.name.localeCompare(b.name));
  kept.sort((a, b) => Number(a.yours) - Number(b.yours) || a.name.localeCompare(b.name));
  return { go, trade, kept };
}

/**
 * The list's words with nothing to sell for credits. `why`: the page's reason when nothing could be
 * read (emptyWhy.ts, null once it was): then what can go isn't known, and the page says above what to
 * do. `trade`: whether copies to trade are shown, which aren't "still needed".
 */
export function nothingToGo(why: EmptyWhy | null, trade: boolean): string {
  if (why?.step === "sync") return "Sync first: what can go isn't known until TennoScope reads your inventory.";
  if (why) return "What can go isn't known: why, and what to do, is said above.";
  return trade ? "Nothing to sell for credits." : "Nothing to let go: everything you hold is the best version you have of it, or still needed.";
}
