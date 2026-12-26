// Each function turns the model into the rows one tab shows. Pure, so they are tested directly.

import { collectionItem, covered, inCodex, reviveNext, waitsForFoundry } from "./collection";
import { familyOf, isOtherPart, modularNext, type ModularNext, type ModularStep } from "./modular";
import { buildPlan, shortLine, type BuildTier, type WaitingPart } from "./buildPlan";
import { BARO, BARO_VISIT_RELICS, type RelicKind } from "./relicKinds";
import { NO_MASTERY, REFINEMENTS, TIER_ERA, UNOBTAINABLE, baseId, relicRewardRarity, splitRelicName, type Model, type PrimePart, type Refinement, type RelicSource } from "./model";
export { relicRewardRarity };
import type { CatalogItem, InventoryRow } from "./types";
import { acquisition, comesWith, masteryPoints, vendorBlueprint, type Acquisition } from "./acquire";
import { perModel } from "./memo";
import { buildUses, type BuildUse } from "./builds/uses";
import { findItem, type MarketIndex } from "./market";
import { dropsVersion } from "./drops";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Where a part's copies can come from: the best kind of the relics that drop it (relicKinds.ts), or "unknown" with none. */
export type PartAvailability = "farmable" | "vendor" | "resurgence" | "vaulted" | "unknown";

/** Vaulted unless a relic that drops it is still in the drop tables, sold by a trader, or with Varzia. */
export function partAvailability(m: Model, partName: string): PartAvailability {
  const sources = m.sourcesByReward.get(partName) ?? [];
  if (sources.some((s) => s.kind === "farmable")) return "farmable";
  if (sources.some((s) => s.kind === "vendor")) return "vendor";
  // Varzia sells special relics for the items she has in stock; match on the item itself.
  const parent = m.partByName.get(partName)?.[0]?.parentUnique;
  if (sources.some((s) => s.resurgence) || (parent && m.inResurgence(parent))) return "resurgence";
  if (!sources.length) return "unknown";
  return "vaulted";
}

/**
 * The relics that drop a part, in the order every page lists them, with how many you hold: Varzia's
 * while she sells one (it is the one sure to be had, and a page shows only the first few), then the
 * ones you hold, then the ones still to be had, then the best odds.
 */
export function partRelics(m: Model, partName: string): (RelicSource & { owned: number })[] {
  return (m.sourcesByReward.get(partName) ?? [])
    .map((s) => ({ ...s, owned: m.ownedRelicCount.get(s.base) ?? 0 }))
    .sort((a, b) => Number(b.varzia) - Number(a.varzia) || b.owned - a.owned || Number(a.vaulted) - Number(b.vaulted) || b.chanceRadiant - a.chanceRadiant);
}

/**
 * What to do about a relic that is in no drop table and nobody's stock. Varzia isn't in it: she
 * brings primes back, mostly in relics made for her shop, not the old ones. Other relics are named
 * only when one of them has a prime part of this one.
 */
export function vaultedLine(m: Model, base: string): string {
  const rewards = m.relicGroups.get(base)?.byRefinement.Intact?.rewards ?? [];
  const parts = rewards.filter((r) => m.partByName.has(r.name));
  const elsewhere = parts.some((r) => (m.sourcesByReward.get(r.name) ?? []).some((s) => s.base !== base));
  const trade = elsewhere ? "rade for it, or look for its parts in other relics." : parts.length ? "rade for it: no other relic has its parts." : "rade for it.";
  return `Vaulted: it drops nowhere now. ${BARO_VISIT_RELICS.has(base) ? `${BARO} sells it on some visits; until then, t` : "T"}${trade}`;
}

/** Prime sentinel weapons have no parts: they come with their sentinel, and are vaulted with it. */
const COMES_WITH: Record<string, string> = {
  "/Lotus/Types/Sentinels/SentinelWeapons/PrimeDethMachineRifle": "/Lotus/Types/Sentinels/SentinelPowersuits/PrimeDethCubePowerSuit",
  "/Lotus/Types/Sentinels/SentinelWeapons/PrimeLaserRifle": "/Lotus/Types/Sentinels/SentinelPowersuits/PrimeWyrmPowerSuit",
  "/Lotus/Types/Sentinels/SentinelWeapons/PrimeSentShotgun": "/Lotus/Types/Sentinels/SentinelPowersuits/PrimeCarrierPowerSuit",
};

/**
 * Where a whole prime can be had from: the hardest of its parts to get, as the drop tables and the
 * traders' stock have them (Vaulted before Resurgence, as Mastery's mark for a prime's missing
 * parts), else by the catalog's flag. The flag lags: Nyx Prime's parts drop from Railjack cache
 * relics while it says vaulted.
 */
export function primeAvailability(m: Model, item: { uniqueName: string; name?: string; vaulted?: boolean }): PartAvailability {
  // A companion's weapon goes by its companion: by path, else by the name the researched text gives.
  const name = item.name ? comesWith(item.name) : null;
  const companion = COMES_WITH[item.uniqueName] ? m.catalogByUnique.get(COMES_WITH[item.uniqueName]) : name ? m.primeParents.find((p) => p.name === name) : undefined;
  if (companion && companion.uniqueName !== item.uniqueName) return primeAvailability(m, companion);
  const avail = new Set((m.partsByParent.get(item.uniqueName) ?? []).map((p) => partAvailability(m, p.fullName)));
  for (const a of ["vaulted", "resurgence", "vendor", "farmable"] as const) if (avail.has(a)) return a;
  return m.inResurgence(item.uniqueName) ? "resurgence" : item.vaulted === true ? "vaulted" : "unknown";
}

/** Whether no mission or lasting trader gives some part of a prime. Varzia's stock counts as vaulted here; primeAvailability tells hers apart. */
export function primeVaulted(m: Model, item: { uniqueName: string; name?: string; vaulted?: boolean }): boolean {
  const a = primeAvailability(m, item);
  return a === "vaulted" || a === "resurgence";
}

/** Who sells the relics that give a part, when no drop table has any of them (partAvailability's "vendor"). */
export function partSellers(m: Model, partName: string): string[] {
  const sources = m.sourcesByReward.get(partName) ?? [];
  if (sources.some((s) => s.kind === "farmable")) return [];
  return [...new Set(sources.flatMap((s) => (s.kind === "vendor" && s.seller ? [s.seller] : [])))];
}

// ---------------------------------------------------------------- 1. complete sets

export interface SetRow {
  name: string; // "Rhino Prime"
  unique: string;
  category: string;
  completeSets: number;
  sellable: number;
  keptForBuild: boolean;
  /** What the sets kept are for: the prime itself, or a weapon made from it (Akvasto Prime). Prime sets only. */
  keptFor?: string;
  mastered: boolean;
  ownedBuilt: boolean;
  /** The only copy is still in the Foundry: it counts as built for what to keep, but isn't in hand yet. */
  inFoundry?: boolean;
  setPrice: number | null;
  partsPrice: number | null;
  ducats: number;
  /** Every part of the set has a ducat value (prime sets): without one, `ducats` falls short. */
  ducatsKnown?: boolean;
  /** Where the set's parts can be had from (primeAvailability); null for a set that isn't prime. */
  availability: PartAvailability | null;
  tradesPerDay: number | null;
  /**
   * Parts still missing for the next set (nextSetMissing): one still to build counts a part in any
   * form, one to sell only the tradable copies beyond those kept to build.
   */
  missing: { name: string; count: number; price: number | null }[];
  /**
   * The next set is one still to build, and `missing` counts a part held built or being crafted:
   * finished, it can be built but not sold whole.
   */
  countsBuilt?: boolean;
  parts: { name: string; owned: number; required: number }[];
  /** A prime set (with ducats and relics), or one of the gear sets warframe.market also trades. */
  prime: boolean;
}

/** Every copy of an item is still in the Foundry, building or waiting to be claimed: none is in hand. */
export const onlyInFoundry = (m: Model, unique: string): boolean => m.building(unique) > 0 && m.owned(unique) <= m.building(unique);

/**
 * Copies of a prime still to build, and what for: one to master it, and as many as an unbuilt
 * weapon made from it takes (Akvasto Prime takes two Vasto Primes), less the ones you have.
 */
const toBuildMemo = new WeakMap<Model, Map<string, { copies: number; for: string }>>();
export function primeToBuild(m: Model, unique: string): { copies: number; for: string } {
  let memo = toBuildMemo.get(m);
  if (!memo) {
    memo = new Map();
    toBuildMemo.set(m, memo);
    // Weapons built from other primes, not yet built or mastered.
    for (const item of m.catalogByUnique.values()) {
      if (!item.masterable || m.isMastered(item.uniqueName) || m.owned(item.uniqueName) > 0) continue;
      for (const c of item.components ?? []) {
        if (!m.partsByParent.has(c.uniqueName)) continue;
        const short = Math.max(0, (c.itemCount ?? 1) - m.owned(c.uniqueName));
        if (short > (memo.get(c.uniqueName)?.copies ?? 0)) memo.set(c.uniqueName, { copies: short, for: item.name });
      }
    }
  }
  const self = m.isMastered(unique) || m.owned(unique) > 0 ? 0 : 1;
  const composite = memo.get(unique);
  if (composite && composite.copies >= self && composite.copies > 0) return composite;
  return { copies: self, for: m.catalogByUnique.get(unique)?.name ?? "" };
}

/**
 * Whether a prime part is still needed to build: fewer copies held in any form (loose, built, being
 * crafted) than the copies still to build take (primeToBuild, as Prime parts keeps them). A
 * Bronco Prime Receiver is still needed while Akbronco Prime wants a second Bronco Prime.
 */
export function partNeeded(m: Model, part: { fullName: string; parentUnique: string; required: number }): boolean {
  const copies = primeToBuild(m, part.parentUnique).copies;
  return copies > 0 && m.partHave(part.fullName) < copies * part.required;
}

/** Every prime set you hold a part of. Worked out once a model (several pages and the reward-pick
 * score ask for it, the last once a relic), so callers must not change the list. */
const setRowsMemo = new WeakMap<Model, SetRow[]>();
export const setRows = perModel(setRowsFresh, () => "", (r: SetRow) => r.unique);
function setRowsFresh(m: Model): SetRow[] {
  let rows = setRowsMemo.get(m);
  if (!rows) setRowsMemo.set(m, (rows = computeSetRows(m)));
  return rows;
}

/**
 * The copies of each part still missing for the next set. While the prime is still to build
 * (primeToBuild), that set is one to build, and a part counts in any form: loose, built or being
 * crafted. Past that, the next set is one to sell, and only tradable copies count, after the ones
 * Prime parts keeps to build (partRows' keep).
 */
function nextSetMissing(m: Model, parts: { fullName: string; required: number }[], owned: number[], build: number): { counts: number[]; countsBuilt: boolean } {
  if (build > 0) {
    const have = parts.map((p) => m.partHave(p.fullName));
    const built = Math.min(...parts.map((p, i) => Math.floor(have[i] / p.required)));
    if (built < build) return { counts: parts.map((p, i) => Math.max(0, (built + 1) * p.required - have[i])), countsBuilt: parts.some((p, i) => Math.min(have[i], (built + 1) * p.required) > owned[i]) };
  }
  const free = parts.map((p, i) => owned[i] - Math.min(owned[i], Math.max(0, build * p.required - (m.craftingPartQty.get(p.fullName) ?? 0))));
  const sets = Math.min(...parts.map((p, i) => Math.floor(free[i] / p.required)));
  return { counts: parts.map((p, i) => Math.max(0, (sets + 1) * p.required - free[i])), countsBuilt: false };
}

/** Copies still to get for the next set (2× Blade is two): Sets' "Almost complete" and Planner's near sets both count by it. */
export const setPartsAway = (r: Pick<SetRow, "missing">) => r.missing.reduce((n, x) => n + x.count, 0);
/**
 * Sets' "Almost complete": one or two copies short of the next set, whether or not a set is
 * already held (a second Rhino Prime one part short counts, as on Planner).
 */
export const almostComplete = (r: Pick<SetRow, "missing">) => {
  const n = setPartsAway(r);
  return n > 0 && n <= 2;
};

function computeSetRows(m: Model): SetRow[] {
  const rows: SetRow[] = [];
  for (const parent of m.primeParents) {
    const parts = m.partsByParent.get(parent.uniqueName)!;
    const owned = parts.map((p) => m.ownedPartQty.get(p.fullName) ?? 0);
    if (owned.every((n) => n === 0)) continue;
    const complete = Math.min(...parts.map((p, i) => Math.floor(owned[i] / p.required)));
    const mastered = m.isMastered(parent.uniqueName);
    const ownedBuilt = m.owned(parent.uniqueName) > 0;
    const build = primeToBuild(m, parent.uniqueName);
    const keptForBuild = complete > 0 && build.copies > 0;
    const partPrices = parts.map((p) => m.price(p.fullName));
    const next = nextSetMissing(m, parts, owned, build.copies);
    rows.push({
      name: parent.name,
      unique: parent.uniqueName,
      category: parent.category,
      completeSets: complete,
      sellable: Math.max(0, complete - build.copies),
      keptForBuild,
      keptFor: build.for,
      mastered,
      ownedBuilt,
      ...(onlyInFoundry(m, parent.uniqueName) ? { inFoundry: true } : {}),
      setPrice: m.price(`${parent.name} Set`),
      partsPrice: partPrices.every((x) => x != null)
        ? sum(parts.map((p, i) => (partPrices[i] as number) * p.required))
        : null,
      ducats: sum(parts.map((p) => p.ducats * p.required)),
      ducatsKnown: parts.every((p) => p.ducats > 0),
      availability: primeAvailability(m, parent),
      tradesPerDay: m.tradesPerDay(`${parent.name} Set`),
      missing: next.counts
        .map((count, i) => ({ name: parts[i].fullName, count, price: partPrices[i] }))
        .filter((x) => x.count > 0),
      ...(next.countsBuilt ? { countsBuilt: true } : {}),
      parts: parts.map((p, i) => ({ name: p.fullName, owned: owned[i], required: p.required })),
      prime: true,
    });
  }
  return rows;
}

// ---------------------------------------------------------------- 2. prime parts

export interface PartRow {
  name: string;
  quantity: number;
  parentName: string;
  parentUnique: string;
  parentMastered: boolean;
  parentOwned: boolean;
  /** The only copy is still in the Foundry (SetRow.inFoundry). */
  parentInFoundry?: boolean;
  /** What the kept copies are for: the item itself, or a weapon built from it (Akvasto Prime). */
  keptFor: string;
  /** Copies held back so you can still build and master the item (none once it is mastered or built). */
  keep: number;
  /** Copies not needed for a set you would still build (parent not mastered, not owned). */
  spare: number;
  /** Spare copies that go into complete sets you can sell (sell those as a set). */
  inSets: number;
  /** Copies held toward one more set worth more than its parts, whose missing parts you can get (counted in `keep`). */
  forSet: number;
  /** That set, when `forSet` > 0. */
  saving: SetSave | null;
  price: number | null;
  ducats: number;
  ducatsPerPlat: number | null;
  availability: ReturnType<typeof partAvailability>;
  tradesPerDay: number | null;
}

// ---------------------------------------------------------------- saving parts for sets

/** How you can get a part a set you're saving for is missing. */
export type SaveSource = "relic" | "farmable" | "vendor" | "resurgence" | "dropped";
export const SAVE_SOURCE_LABEL: Record<SaveSource, string> = {
  relic: "a relic you own",
  farmable: "relics that still drop",
  vendor: "relics a trader sells",
  resurgence: "Varzia's relics",
  dropped: "what you've been getting",
};

/** A prime set worth more whole than as parts, whose missing parts you can get: its loose parts wait for it. */
export interface SetSave {
  set: string; // "Rhino Prime"
  unique: string;
  setPrice: number;
  /** Its parts, each sold one by one or sold for ducats, whichever is worth more at your ducat rate. */
  partsPrice: number;
  /** Copies of each part held toward the set. */
  held: { name: string; count: number }[];
  /** Each missing part, where you'd get it, and how many you got in the last 30 days (core/drops.ts). */
  missing: { name: string; count: number; from: SaveSource; got: number }[];
  prime: boolean;
}

/**
 * Turned on by Sell spares ("Save prime parts for sets"). Your ducat rate, so a set worth more
 * as ducats isn't waited on, and what you got of each part lately (core/drops.ts): a part you
 * keep getting can be waited for even when no relic drops it.
 */
export interface SaveForSets {
  platPerDucat: number;
  drops: ReadonlyMap<string, number>;
}

/** "1 saved for a Rhino Prime Set: 2 parts to go, from relics you own" */
export function savedLine(count: number, s: SetSave): string {
  const left = s.missing.reduce((n, x) => n + x.count, 0);
  const from = [...new Set(s.missing.map((x) => SAVE_SOURCE_LABEL[x.from]))];
  return `${count} saved for a ${s.set} Set (${Math.round(s.setPrice)}p, ${Math.round(s.partsPrice)}p as parts): ${left} part${left === 1 ? "" : "s"} to go, from ${from.join(" or ")}`;
}

/** A set is only waited for when it's worth clearly more than its parts: this much more… */
export const SAVE_MIN_SHARE = 0.1;
/** …and at least this many platinum. */
export const SAVE_MIN_PLAT = 5;
/** Whether a set at `setPrice` is worth waiting for over parts worth `loose`. */
export const worthSaving = (setPrice: number, loose: number) => setPrice - loose >= Math.max(SAVE_MIN_PLAT, loose * SAVE_MIN_SHARE);

/** Off when the setting is: what partRows and the pages that sell parts take. */
const NO_DROPS: ReadonlyMap<string, number> = new Map();
// The same object for the same rate and drop totals, so setSaves works each out once.
const optsMemo = new WeakMap<ReadonlyMap<string, number>, Map<number, SaveForSets>>();
export function saveForSets(sell: { saveForSets?: boolean } | null | undefined, platPerDucat = 0, drops: ReadonlyMap<string, number> = NO_DROPS): SaveForSets | null {
  if (sell?.saveForSets === false) return null;
  let byRate = optsMemo.get(drops);
  if (!byRate) optsMemo.set(drops, (byRate = new Map()));
  let o = byRate.get(platPerDucat);
  if (!o) byRate.set(platPerDucat, (o = { platPerDucat, drops }));
  return o;
}

/**
 * Where you'd get a part from: a relic you own first, then relics that drop now, then a trader's, then Varzia, then
 * copies you've been getting anyway; null when none of those.
 */
export function saveSource(m: Model, partName: string, drops: ReadonlyMap<string, number> = new Map()): SaveSource | null {
  const sources = m.sourcesByReward.get(partName) ?? [];
  if (sources.some((s) => (m.ownedRelicCount.get(s.base) ?? 0) > 0)) return "relic";
  if (sources.length) {
    const a = partAvailability(m, partName);
    if (a === "farmable" || a === "vendor" || a === "resurgence") return a;
  }
  return (drops.get(partName) ?? 0) > 0 ? "dropped" : null;
}

/**
 * The prime sets your loose parts wait for, by the set's path. A set qualifies when it sells for
 * clearly more (worthSaving) than its parts one by one, each at its price or its ducats at your rate, and every
 * part still missing comes from a relic you own, one that still drops, or Varzia. The copies held
 * are the loose ones, after what building and mastering takes and the complete sets you can sell,
 * enough for one more set. A set some part of which you can't get anymore isn't waited on.
 */
const savesMemo = new WeakMap<Model, WeakMap<SaveForSets, Map<string, SetSave>>>();
export function setSaves(m: Model, opts: SaveForSets): Map<string, SetSave> {
  let byOpts = savesMemo.get(m);
  if (!byOpts) savesMemo.set(m, (byOpts = new WeakMap()));
  let out = byOpts.get(opts);
  if (out) return out;
  out = new Map();
  byOpts.set(opts, out);
  for (const s of setRows(m)) {
    if (s.setPrice == null || s.partsPrice == null) continue;
    const parts = m.partsByParent.get(s.unique) ?? [];
    // Each part the way it's worth most loose: its price, or its ducats at your rate.
    const loose = sum(parts.map((p) => Math.max(m.price(p.fullName) ?? 0, p.ducats * opts.platPerDucat) * p.required));
    if (!worthSaving(s.setPrice, loose)) continue;
    const build = primeToBuild(m, s.unique);
    const held: SetSave["held"] = [];
    const short: { name: string; count: number }[] = [];
    for (const p of parts) {
      const owned = m.ownedPartQty.get(p.fullName) ?? 0;
      // The same count partRows makes: kept to build, then the complete sets you can sell.
      const keep = Math.min(owned, Math.max(0, build.copies * p.required - (m.craftingPartQty.get(p.fullName) ?? 0)));
      const spare = Math.max(0, owned - keep - s.sellable * p.required);
      const have = Math.min(spare, p.required);
      if (have) held.push({ name: p.fullName, count: have });
      if (have < p.required) short.push({ name: p.fullName, count: p.required - have });
    }
    if (!held.length || !short.length) continue;
    const missing: SetSave["missing"] = [];
    for (const x of short) {
      const from = saveSource(m, x.name, opts.drops);
      if (!from) break;
      missing.push({ ...x, from, got: opts.drops.get(x.name) ?? 0 });
    }
    if (missing.length < short.length) continue;
    out.set(s.unique, { set: s.name, unique: s.unique, setPrice: s.setPrice, partsPrice: loose, held, missing, prime: true });
  }
  return out;
}

/** Every prime part you hold. With `save` (Sell spares), loose copies wait for a set worth more whole (setSaves). */
export const partRows = perModel(partRowsFresh, (save = null) => (save ? `${save.platPerDucat}|${dropsVersion(save.drops)}` : "-"), (r: PartRow) => r.name);
function partRowsFresh(m: Model, save: SaveForSets | null = null): PartRow[] {
  const rows: PartRow[] = [];
  const saves = save ? setSaves(m, save) : null;
  // Parts that make up complete sets you can sell: you'd rather sell those as a set.
  const inSets = new Map<string, number>();
  for (const s of setRows(m)) {
    if (s.sellable <= 0) continue;
    for (const p of m.partsByParent.get(s.unique) ?? []) inSets.set(p.fullName, (inSets.get(p.fullName) ?? 0) + s.sellable * p.required);
  }
  for (const [name, qty] of m.ownedPartQty) {
    const part: PrimePart | undefined = m.partByName.get(name)?.[0];
    if (!part) continue;
    const parentMastered = m.isMastered(part.parentUnique);
    const parentOwned = m.owned(part.parentUnique) > 0;
    // Copies already being crafted in the foundry count toward the build: fewer held ones are kept.
    // Kept for each copy still to build: to master it, or for a weapon made from it (Akvasto Prime).
    const build = primeToBuild(m, part.parentUnique);
    const keep = Math.min(qty, Math.max(0, build.copies * part.required - (m.craftingPartQty.get(name) ?? 0)));
    const saving = saves?.get(part.parentUnique) ?? null;
    const forSet = saving?.held.find((h) => h.name === name)?.count ?? 0;
    const price = m.price(name);
    rows.push({
      name,
      quantity: qty,
      parentName: part.parentName,
      parentUnique: part.parentUnique,
      keptFor: build.for,
      parentMastered,
      parentOwned,
      ...(onlyInFoundry(m, part.parentUnique) ? { parentInFoundry: true } : {}),
      keep: Math.min(qty, keep + forSet),
      spare: Math.max(0, qty - keep - forSet),
      inSets: Math.min(Math.max(0, qty - keep - forSet), inSets.get(name) ?? 0),
      forSet,
      saving: forSet ? saving : null,
      price,
      ducats: part.ducats,
      ducatsPerPlat: price ? part.ducats / price : null,
      availability: partAvailability(m, name),
      tradesPerDay: m.tradesPerDay(name),
    });
  }
  return rows;
}

// ---------------------------------------------------------------- 3. mastery to-do

/** Modular gear adds three of its own: a part in the Foundry to claim, a part in hand to put together, a build to gild. */
export type MasteryStatus = "level" | "build" | "parts" | "missing" | "claim" | "assemble" | "gild";

export interface MasteryRow {
  name: string;
  unique: string;
  category: string;
  type: string;
  masteryReq: number;
  isPrime: boolean;
  status: MasteryStatus;
  unobtainable: boolean;
  vaulted: boolean;
  setPrice: number | null;
  partsOwned: number;
  partsTotal: number;
  /** For primes: missing parts with their relics. */
  missingParts: { name: string; /** Copies still to get. */ need: number; availability: string; sources: (RelicSource & { owned: number })[] }[];
  /** Relics you own that drop a missing part. */
  ownedRelicsForIt: number;
  /** For non-primes: where its blueprint or parts drop, if known. */
  sources: string[];
  wiki: string | null;
  /** How to get it and how hard that is. */
  acq: Acquisition;
  /** Mastery points at max rank. */
  points: number;
  /** The points are a guess from the item's kind: the catalog doesn't list it yet (gear held that it lacks). */
  estimated?: boolean;
  /** Primes: plat for the parts you're missing, at the daily price. */
  buyFor: number | null;
  /** Every part in hand: how easy building is now (null when not that far, or the recipes aren't read yet). */
  buildTier: BuildTier | null;
  /** Parts still in the Foundry, to claim before it can be built, once nothing is left to get. */
  waiting?: WaitingPart[];
  /** A captured infested companion: revived with Son in the Necralisk, not built in the Foundry. */
  revive?: boolean;
  /** What's short to build it, in a line. */
  buildShort: string;
  /** The same by name, for the tag (readyTag): what is short, from the plan, or from the catalog's own resources while the recipes are unread. */
  buildNames: string[];
  /** Modular gear's next step once its part is in the Foundry or in hand: claim, assemble, gild, level (modular.ts). */
  step?: ModularStep;
  /** That step in a few words, for a card's tag ("Built · gild it"). */
  stepTag?: string;
  /** That step in a short sentence naming only who to see, for a card (the full one is acq.how). */
  stepBrief?: string;
}

export const MASTERY_CATEGORIES: Record<string, string> = {
  Warframes: "Warframe",
  Primary: "Primary",
  Secondary: "Secondary",
  Melee: "Melee",
  "Arch-Gun": "Arch-Gun",
  "Arch-Melee": "Arch-Melee",
  Archwing: "Archwing",
  Sentinels: "Companion",
  Pets: "Companion",
  Misc: "Other",
};

/**
 * The kind an item is shown as: its catalog category, made plainer where the catalog lumps things
 * together (a MOA's or sentinel's gun filed as Primary, kitgun and K-Drive parts as Misc).
 */
export function masteryCategory(item: { category: string; type?: string | null; productCategory?: string | null; uniqueName?: string }): string | undefined {
  const type = item.type ?? "";
  if (item.productCategory === "SentinelWeapons" || type === "Companion Weapon") return "Companion weapon";
  const family = item.uniqueName ? familyOf(item.uniqueName) : null;
  // The Infested chambers come typed as pistols; the prisms as plain "Amp" Misc.
  if (family?.id === "kitgun") return "Kitgun";
  if (family?.id === "amp" || item.productCategory === "OperatorAmps" || type === "Amp") return "Amp";
  if (/^Kitgun/i.test(type)) return "Kitgun";
  if (/^K-Drive/i.test(type)) return "K-Drive";
  if (/^Zaw/i.test(type)) return "Zaw";
  if (type === "Plexus") return "Railjack Plexus";
  // Filed under Warframes by the catalog; Foundry, Wishlist and the item's card call it a Necramech.
  if (type === "Necramech") return "Necramech";
  return MASTERY_CATEGORIES[item.category];
}

/** Inventory rows filed as weapons/companions that are really consumables or tools. */
const NOT_GEAR = /Genetic Code|Heartcell|Arcane Adapter|Training Amp|Pulsar Mk/i;
/**
 * Railjack armaments (Carcinnox, Apoc, Cryophon, Photor, Laith, Milati, Vort, the ordnance), every
 * make of each: TennoScope reads them from the ship's weapon section and files them as weapons. They
 * give no mastery, and the app's catalog never lists them (Railjack is not a category it keeps), so
 * the path says it.
 */
const ARMAMENT = /^\/Lotus\/Weapons\/CrewShip\//;
/**
 * A row filed as a weapon whose path is a miscellaneous item's (the Gravimag, `/Types/Items/MiscItems/`):
 * the game's weapons live under `/Weapons/`, `/Powersuits/` and the like, so this is a part, whether or
 * not the catalog lists it (it lists those typed as weapons since the data crate keeps them).
 */
const MISC_ITEM = /^\/Lotus\/Types\/Items\/MiscItems\//;

/**
 * Built modular gear the inventory names by its path ("Lotus Modular Primary Shotgun", a zaw, an
 * amp, a MOA): its mastery goes by the chamber, strike, prism or model, which has a row of its own.
 */
const BUILT_MODULAR = /\/LotusModular\w*$|\/OperatorAmplifiers\/OperatorAmpWeapon$|\/MoaPetPowerSuit$|\/ZanukaPet\w*PowerSuit$|\/HoverboardSuit$/;

/**
 * The family a built modular item is shown as, by its path: the inventory only has the path's words
 * ("Lotus Modular Primary Beam", "Moa Pet Power Suit"). Null for a BUILT_MODULAR path that doesn't
 * say its family (a `LotusModular…` path outside the kitgun slots and the zaw's folder), which
 * keeps the inventory's name.
 */
const BUILT_FAMILY: [RegExp, string][] = [
  [/\/LotusModularPrimary\w*$/, "Kitgun (primary)"],
  [/\/LotusModularSecondary\w*$/, "Kitgun (secondary)"],
  [/\/Ostron\/Melee\/LotusModular\w*$/, "Zaw"],
  [/\/OperatorAmplifiers\/OperatorAmpWeapon$/, "Amp"],
  [/\/MoaPetPowerSuit$/, "MOA"],
  [/\/ZanukaPet\w*PowerSuit$/, "Hound"],
  [/\/HoverboardSuit$/, "K-Drive"],
];
export function builtModularName(unique: string): string | null {
  if (!BUILT_MODULAR.test(unique)) return null;
  return BUILT_FAMILY.find(([re]) => re.test(unique))?.[1] ?? null;
}

/**
 * Whether ranking an inventory row filed as a frame, weapon or companion gives mastery. The catalog
 * decides where it knows the item: the Gravimag (typed "Rifle" under Misc), MOA, hound and zaw parts
 * and Infested mutagens are filed the same way and say they are not masterable. Only an item the
 * catalog does not list is taken for gear to level (a new weapon the catalog hasn't caught up with),
 * and not a modular part no mastery goes by (a new grip).
 * A built modular item never does, on Mastery or Inventory: its mastery is its part's.
 */
function levels(m: Model, unique: string, name: string): boolean {
  if (NOT_GEAR.test(name) || ARMAMENT.test(unique) || MISC_ITEM.test(unique) || BUILT_MODULAR.test(unique)) return false;
  const item = m.catalogByUnique.get(unique);
  return item ? !!item.masterable : !isOtherPart(unique);
}

const INVENTORY_KIND: Record<string, string> = { frame: "Warframe", weapon: "Weapon", companion: "Companion" };

/** Easiest first; among equally easy things, the one you're closest to having, then the most mastery. */
export const effortOrder = (r: MasteryRow) => r.acq.difficulty * 100_000 + (r.partsTotal ? (1 - r.partsOwned / r.partsTotal) * 50_000 : 50_000) - r.points;
/** Everything left to master, a row each: worked out once per model (Home, Mastery and Varzia's notice all ask). */
export const masteryRows = perModel(masteryRowsFresh, () => "", (r: MasteryRow) => r.unique);
function masteryRowsFresh(m: Model): MasteryRow[] {
  const rows: MasteryRow[] = [];
  const seen = new Set<string>();
  for (const item of m.catalogByUnique.values()) {
    if (!inCodex(item)) continue;
    seen.add(item.uniqueName);
    if (m.isMastered(item.uniqueName)) continue;
    rows.push(masteryRow(m, item));
  }
  // Things the game says you have but the catalog does not list as masterable (modular parts...).
  for (const [unique, invRows] of m.inventoryByBase) {
    const r = invRows[0];
    if (seen.has(unique) || !(r.category in INVENTORY_KIND) || m.isMastered(unique)) continue;
    if (r.quantity <= 0 || !levels(m, unique, r.name)) continue;
    // A new strike or chamber by its path: its own next step, as for the ones the catalog lists.
    const next = modularNext(m.modular(unique), false);
    rows.push({
      name: r.name,
      unique,
      category: INVENTORY_KIND[r.category],
      type: INVENTORY_KIND[r.category],
      masteryReq: 0,
      isPrime: / Prime\b/.test(r.name),
      status: "level",
      unobtainable: false,
      vaulted: false,
      setPrice: null,
      partsOwned: 0,
      partsTotal: 0,
      missingParts: [],
      ownedRelicsForIt: 0,
      sources: [],
      wiki: null,
      acq: { method: "level", difficulty: 0, how: "You have it: take it to max rank.", icon: "mastery", available: true, tradable: false, researched: false, wiki: null },
      buyFor: null,
      buildTier: null,
      buildShort: "",
      buildNames: [],
      points: masteryPoints({ name: r.name, category: r.category === "frame" ? "Warframes" : r.category === "companion" ? "Pets" : "Primary" }),
      estimated: true,
      ...(next ? stepFields(next, null) : {}),
    });
  }
  return rows;
}

/**
 * `again`: as if the player didn't hold it, for what getting one more takes (a companion's weapon
 * comes only with building its companion again, Akbronco Prime takes a second Bronco Prime).
 */
export function masteryRow(m: Model, item: CatalogItem, again = false): MasteryRow {
  const next = modularNext(m.modular(item.uniqueName), m.isMastered(item.uniqueName));
  if (next) return modularRow(m, item, next);
  const owned = !again && m.owned(item.uniqueName) > 0;
  const parts = m.partsByParent.get(item.uniqueName) ?? [];
  const isPrime = parts.length > 0 || item.isPrime === true;
  let partsOwned = 0;
  const missingParts: MasteryRow["missingParts"] = [];
  const relicsForIt = new Set<string>();
  // Already built: only levelling is left, so parts and relics do not matter.
  for (const p of owned ? [] : parts) {
    const have = m.partHave(p.fullName);
    if (have >= p.required) {
      partsOwned++;
      continue;
    }
    const sources = partRelics(m, p.fullName);
    for (const s of sources) if (s.owned > 0) relicsForIt.add(s.base);
    missingParts.push({ name: p.fullName, need: p.required - have, availability: partAvailability(m, p.fullName), sources });
  }

  // Non-prime: blueprint/parts drop locations and whether the market sells it.
  const sources: string[] = [];
  // A vendor's blueprint (a zaw strike's at Hok): the vendor, not Conclave's twin's drops.
  const vendor = isPrime ? null : vendorBlueprint(item.name, item.uniqueName);
  if (vendor) sources.push(vendor.who);
  else if (!isPrime) {
    const locs = new Map<string, number>();
    for (const c of item.components ?? []) {
      for (const d of c.drops ?? []) {
        const loc = d.location.replace(/,\s*Rotation [ABC]$/, "");
        locs.set(loc, Math.max(locs.get(loc) ?? 0, d.chance));
      }
    }
    if (item.bpCost || item.marketCost) sources.push("Market");
    sources.push(...[...locs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l]) => l));
  }

  // Built from other weapons too (Akbronco Prime takes two Bronco Primes): every part in hand
  // isn't enough to build it without those.
  const lackingWeapons = owned ? [] : (item.components ?? []).filter((c) => m.catalogByUnique.get(c.uniqueName)?.masterable && m.owned(c.uniqueName) < (c.itemCount ?? 1));
  // Not a relic prime (Hildryn, Aeolak, Sagek Prime): its blueprint and parts as the Foundry
  // counts them, so what you already hold isn't sent to be farmed again.
  let pieces: { label: string; held: boolean; name: string }[] = [];
  if (!owned && !parts.length) {
    pieces = collectionItem(m, item)
      .parts.filter((p) => !p.resource)
      .map((p) => ({ label: p.label, held: covered(p), name: waitsForFoundry(p) ? `${p.label} (in your Foundry)` : p.label }));
    partsOwned = pieces.filter((p) => p.held).length;
  }
  const total = parts.length || pieces.length;
  // Infested companions you've captured (held as a "Weakened" creature under its own name):
  // only reviving it with Son is left.
  const revive = owned ? null : reviveNext(m, item);
  const captured = !!revive;
  let status: MasteryStatus = "missing";
  if (owned) status = "level";
  else if (captured) status = "build";
  else if (total && partsOwned === total && !lackingWeapons.length) status = "build";
  else if (partsOwned > 0) status = "parts";

  // Every part in hand: what building still takes, parts' own blueprints included.
  const plan = status === "build" && !captured && m.recipes ? buildPlan(m, item, m.recipes) : null;
  const waiting = status === "build" && !captured ? collectionItem(m, item).waiting : [];
  const vaulted = isPrime && missingParts.some((p) => p.availability === "vaulted");
  const partPrices = missingParts.map((p) => m.price(p.name));
  // Each missing copy is bought: two Blades still to get cost two Blades.
  const buyFor = missingParts.length && partPrices.every((x) => x != null) ? Math.round(missingParts.reduce((a, p, i) => a + (partPrices[i] as number) * p.need, 0)) : null;
  const made: Acquisition = revive
    ? { method: "revive", difficulty: 1, how: revive.how, icon: "mastery", available: true, tradable: false, researched: true, wiki: item.wikiaUrl ?? null }
    : acquisition(m, item, {
    isPrime,
    owned,
    inFoundry: owned && onlyInFoundry(m, item.uniqueName),
    buildable: status === "build",
    build: plan ? { tier: plan.tier, short: shortLine(plan.short) } : null,
    partsTotal: parts.length,
    held: pieces.filter((p) => p.held).map((p) => p.name),
    waiting,
    toGet: pieces.filter((p) => !p.held).map((p) => p.label),
    unobtainable: UNOBTAINABLE.has(item.name),
    missingParts,
    lackingWeapons: lackingWeapons.map((c) => ({ name: m.catalogByUnique.get(c.uniqueName)?.name ?? c.name, need: c.itemCount ?? 1, have: m.owned(c.uniqueName) })),
    ownedRelicsForIt: relicsForIt.size,
    buyFor,
  });
  const acq = owned ? made : withWeapons(m, lackingWeapons, withCompanion(m, item, made));
  return {
    name: item.name,
    unique: item.uniqueName,
    category: masteryCategory(item) ?? "Other",
    type: item.type ?? item.category,
    masteryReq: item.masteryReq ?? 0,
    isPrime,
    status,
    unobtainable: UNOBTAINABLE.has(item.name),
    vaulted: primeVaulted(m, item) || vaulted,
    setPrice: isPrime ? m.price(`${item.name} Set`) : null,
    partsOwned,
    partsTotal: total,
    missingParts,
    ownedRelicsForIt: relicsForIt.size,
    sources,
    wiki: item.wikiaUrl ?? null,
    acq,
    points: masteryPoints(item),
    buyFor: isPrime ? buyFor : null,
    buildTier: plan?.tier ?? null,
    waiting,
    buildShort: plan ? shortLine(plan.short) : "",
    buildNames: plan ? plan.short.map((r) => r.name) : status === "build" && !captured ? collectionItem(m, item).short : [],
    revive: captured,
  };
}

/**
 * A prime companion's weapon comes with its companion (Deth Machine Rifle Prime with Dethcube
 * Prime): as available, and as hard to get, as the companion is.
 */
function withCompanion(m: Model, item: CatalogItem, acq: Acquisition): Acquisition {
  const name = comesWith(item.name);
  const pet = name ? [...m.catalogByUnique.values()].find((i) => i.name === name && i.uniqueName !== item.uniqueName) : undefined;
  if (!pet) return acq;
  // Building the companion (again, when it's held) is what gets the weapon.
  const its = masteryRow(m, pet, true).acq;
  const out: Acquisition = { ...acq, available: its.available, difficulty: Math.max(1, its.difficulty) };
  if (its.tradeOnly) out.tradeOnly = true;
  else delete out.tradeOnly;
  return out;
}

/**
 * A prime built from other primes the player doesn't hold enough of (Akbronco Prime from two
 * Bronco Primes): when getting one of those takes trading, so does this one.
 */
function withWeapons(m: Model, lacking: { uniqueName: string }[], acq: Acquisition): Acquisition {
  if (!acq.available) return acq;
  for (const c of lacking) {
    const weapon = m.catalogByUnique.get(c.uniqueName);
    const its = weapon ? masteryRow(m, weapon, true).acq : null;
    if (its?.tradeOnly) return { ...acq, available: false, tradeOnly: true, difficulty: Math.max(acq.difficulty, its.difficulty) };
  }
  return acq;
}

/**
 * How each modular step counts: levelling is only levelling; a part in hand or in the Foundry is a
 * vendor visit; gilding takes the build to 30 first, and a syndicate rank.
 */
const STEP_EFFORT: Record<ModularStep, Pick<Acquisition, "method" | "difficulty">> = {
  claim: { method: "assemble", difficulty: 1 },
  assemble: { method: "assemble", difficulty: 1 },
  gild: { method: "gild", difficulty: 2 },
  level: { method: "level", difficulty: 0 },
};

/** What a modular item's next step says on its Mastery row. */
const stepFields = (next: ModularNext, wiki: string | null) => ({
  status: next.step,
  acq: { ...STEP_EFFORT[next.step], how: next.how, icon: next.icon, available: true, tradable: false, researched: true, wiki } as Acquisition,
  step: next.step,
  stepTag: next.tag,
  stepBrief: next.brief,
});

/**
 * A kitgun, zaw, amp, MOA, hound, Predasite or K-Drive past getting its part: claim it, assemble it,
 * gild it or level it, at the vendor that does that.
 */
function modularRow(m: Model, item: CatalogItem, next: ModularNext): MasteryRow {
  return {
    name: item.name,
    unique: item.uniqueName,
    category: masteryCategory(item) ?? "Other",
    type: item.type ?? item.category,
    masteryReq: item.masteryReq ?? 0,
    isPrime: false,
    unobtainable: false,
    vaulted: false,
    setPrice: null,
    partsOwned: 0,
    partsTotal: 0,
    missingParts: [],
    ownedRelicsForIt: 0,
    sources: [],
    wiki: item.wikiaUrl ?? null,
    points: masteryPoints(item),
    buyFor: null,
    buildTier: null,
    buildShort: "",
    buildNames: [],
    ...stepFields(next, item.wikiaUrl ?? null),
  };
}

// ---------------------------------------------------------------- 4. arcanes

/** Copies it takes to reach a rank: 1, 3, 6, 10, 15, 21. */
export const copiesForRank = (rank: number) => ((rank + 1) * (rank + 2)) / 2;

export interface ArcaneRow {
  name: string;
  unique: string;
  type: string;
  rarity: string;
  maxRank: number;
  /** Rank-0 copies you hold, counting fused copies at what they cost. */
  copies: number;
  needed: number;
  highestRank: number | null;
  hasMaxed: boolean;
  /** Copies at max rank. */
  maxedCopies: number;
  /** Maxed copies beyond the one you keep: sell these at the max-rank price. */
  extraMaxed: number;
  /**
   * Whole maxed arcanes your copies make beyond the one you keep, fused or not: 43 copies of a
   * 21-copy arcane make two, so one extra. Sold at the max-rank price.
   */
  extraSets: number;
  /** Of those, how many you still have to fuse in game before you can trade them. */
  toFuse: number;
  /** Unranked copies you hold. */
  unranked: number;
  complete: boolean;
  /** Copies beyond one maxed arcane (sellable). */
  spare: number;
  missing: number;
  price: number | null;
  priceMax: number | null;
  /** Cheapest way to finish: buy the missing copies or one maxed copy. */
  costToFinish: number | null;
  tradesPerDay: number | null;
  tradable: boolean;
  /** Your copies by rank, from every path the row merges (the detail shows these). */
  ranks: { rank: number; count: number }[];
}

export const arcaneRows = perModel(arcaneRowsFresh, () => "", (r: ArcaneRow) => r.unique);
function arcaneRowsFresh(m: Model): ArcaneRow[] {
  const rows: ArcaneRow[] = [];
  const make = (unique: string, item: CatalogItem | undefined, inv: InventoryRow[]) => {
    const name = item?.name ?? inv[0]?.name ?? unique;
    const maxRank = inv.find((r) => r.max_rank)?.max_rank ?? (item?.maxRank && item.maxRank > 0 ? item.maxRank : 5);
    const copies = sum(inv.map((r) => r.quantity * copiesForRank(r.rank ?? 0)));
    const ranks = inv.filter((r) => r.quantity > 0).map((r) => r.rank ?? 0);
    const highestRank = ranks.length ? Math.max(...ranks) : null;
    const needed = copiesForRank(maxRank);
    const hasMaxed = highestRank != null && highestRank >= maxRank;
    const maxedCopies = sum(inv.filter((r) => (r.rank ?? 0) >= maxRank).map((r) => r.quantity));
    const complete = hasMaxed || copies >= needed;
    const missing = Math.max(0, needed - copies);
    const price = m.price(name);
    const priceMax = m.priceMax(name);
    const options = [price != null ? missing * price : null, priceMax].filter((x): x is number => x != null);
    // Spare = rank-0 copies beyond the one maxed arcane you keep.
    const spare = complete ? Math.max(0, copies - needed) : 0;
    const byRank = new Map<number, number>();
    for (const r of inv) if (r.quantity > 0) byRank.set(r.rank ?? 0, (byRank.get(r.rank ?? 0) ?? 0) + r.quantity);
    rows.push({
      name,
      unique,
      type: (item?.type ?? "Arcane").replace(/ Arcane$/, "") || "Arcane",
      rarity: item?.rarity ?? marketRarity(m, unique),
      maxRank,
      copies,
      needed,
      highestRank,
      hasMaxed,
      maxedCopies,
      extraMaxed: Math.max(0, maxedCopies - 1),
      extraSets: copies >= needed ? Math.floor(copies / needed) - 1 : 0,
      toFuse: Math.max(0, (copies >= needed ? Math.floor(copies / needed) - 1 : 0) - Math.max(0, maxedCopies - 1)),
      unranked: sum(inv.filter((r) => !r.rank).map((r) => r.quantity)),
      complete,
      spare,
      missing,
      price,
      priceMax,
      costToFinish: complete ? 0 : options.length ? Math.min(...options) : null,
      tradesPerDay: m.tradesPerDay(name),
      tradable: item?.tradable !== false,
      ranks: [...byRank].map(([rank, count]) => ({ rank, count })),
    });
  };
  for (const g of arcaneGroups(m)) make(g.unique, g.item, g.inv);
  return rows;
}

interface ArcaneGroup {
  /** The row's path: the first the catalog lists it under, or its own. */
  unique: string;
  item?: CatalogItem;
  inv: InventoryRow[];
  /** Every path the row counts the copies of. */
  paths: string[];
}

/**
 * The catalog lists some arcanes under more than one path: one row per name. An arcane the catalog
 * doesn't list is a row of its own path, unless its name is a listed arcane's (warframe.market's
 * name for the same item): two new arcanes TennoScope names alike from their paths are two items.
 */
const arcaneGroups = perModel(arcaneGroupsFresh, () => "");
function arcaneGroupsFresh(m: Model): ArcaneGroup[] {
  const byName = new Map<string, ArcaneGroup>();
  const seen = new Set<string>();
  for (const item of m.catalogByUnique.values()) {
    if (item.category !== "Arcanes" || !item.name.trim()) continue;
    let e = byName.get(item.name);
    if (!e) byName.set(item.name, (e = { unique: item.uniqueName, inv: [], paths: [] }));
    e.item ??= item;
    e.inv.push(...(m.inventoryByBase.get(item.uniqueName) ?? []));
    e.paths.push(item.uniqueName);
    seen.add(item.uniqueName);
  }
  const own: ArcaneGroup[] = [];
  for (const [unique, inv] of m.inventoryByBase) {
    if (seen.has(unique) || inv[0].category !== "arcane") continue;
    const listed = byName.get(inv[0].name);
    if (listed) {
      listed.inv.push(...inv);
      listed.paths.push(unique);
    } else own.push({ unique, inv: [...inv], paths: [unique] });
  }
  return [...byName.values(), ...own];
}

/** The arcane row that counts the copies held under a path, for every path an arcane row counts. */
export const arcaneRowByPath = perModel(arcaneRowByPathFresh, () => "");
function arcaneRowByPathFresh(m: Model): Map<string, ArcaneRow> {
  const rows = new Map(arcaneRows(m).map((r) => [r.unique, r]));
  const out = new Map<string, ArcaneRow>();
  for (const g of arcaneGroups(m)) {
    const row = rows.get(g.unique);
    if (row) for (const p of g.paths) out.set(p, row);
  }
  return out;
}

/** warframe.market's rarity for a mod or arcane the catalog doesn't list (model.ts, marketNamesOf); "" when unknown. */
function marketRarity(m: Model, unique: string): string {
  return (!m.catalogByUnique?.has(unique) && m.marketNames?.get(unique)?.rarity) || "";
}

// ---------------------------------------------------------------- 5. duplicate mods

export interface ModRow {
  name: string;
  unique: string;
  total: number;
  extras: number;
  /**
   * Copies by rank, best first; `installed`: how many of them sit in a build (and can't be traded).
   * A Requiem mod's used-up copies are not among them (`usedUp`).
   */
  ranks: { rank: number; count: number; installed?: number }[];
  /**
   * A Requiem mod: its rank counts the charges spent (requiemUsedUp), so only a whole, unranked copy
   * is ever spare; a partly used one counts toward the copies kept and is never offered.
   */
  charges?: boolean;
  /** A Requiem mod's copies with every charge spent: not in `total` or `ranks`, never kept or spare. */
  usedUp?: number;
  /**
   * Kept five deep (LICH_MOD_KEEP), and why: Requiem mods while a Kuva or Tenet weapon is left to
   * master (Kuva Liches and Sisters take them), Antivirus mods while a Coda weapon is (the Technocyte Coda).
   * When which of those weapons are left can't be told (no catalog, no mastery read), every copy is kept.
   */
  keptFor: string | null;
  /** Copies the keep rule holds back in all: MOD_KEEP, LICH_MOD_KEEP, or every copy (LICH_KEEP_ALL). */
  keep?: number;
  /** The copies your saved builds use, by rank, and which builds: never spare. Left out when no build uses one. */
  builds?: BuildUse[];
  maxRank: number | null;
  rarity: string;
  type: string;
  tradable: boolean;
  price: number | null;
  priceMax: number | null;
  extrasValue: number | null;
  tradesPerDay: number | null;
  augment: boolean;
}

/**
 * Mod copies you can spare, by rank (`ranks` best first). Two copies are always kept: your best one,
 * to use, and one of the lowest rank, to give a new player. So a mod you hold one or two of is
 * never sold.
 */
export const MOD_KEEP = 2;
/** Requiem and Antivirus mods while lich weapons are left: five of each, the best ranks first; the rest are spare. */
export const LICH_MOD_KEEP = 5;
/** Requiem and Antivirus mods when which lich weapons are left can't be told: every copy is kept. */
export const LICH_KEEP_ALL = Number.MAX_SAFE_INTEGER;
/**
 * Copies installed in a build can't be traded: they are never spare, and count toward what's kept
 * (an installed copy is the one you use). A mod outside the lich rule still keeps one loose copy to
 * give away besides. `keep` (MOD_KEEP when absent) is the copies kept in all, installed ones
 * counted: the best loose one first when none is installed, then the lowest-ranked one (to give
 * away), then the best of the rest. A copy a saved build uses (`builds`) is kept too: one of those
 * already kept when there is one at its rank, else one more. Never more spare than without builds.
 */
export function modSpares(mod: Kept & { builds?: BuildUse[] }): { rank: number; count: number }[] {
  const spare = ruleSpares(mod);
  if (!mod.builds?.length) return spare;
  const held = new Map(mod.ranks.map((r) => [r.rank, r.count]));
  const used = new Map(mod.builds.map((b) => [b.rank, b.count]));
  return spare.map((r) => ({ rank: r.rank, count: Math.min(r.count, held.get(r.rank)! - (used.get(r.rank) ?? 0)) })).filter((r) => r.count > 0);
}

/** The copies only your saved builds keep, by rank: spare but for them. */
export function keptByBuilds(mod: Kept & { builds?: BuildUse[] }): BuildUse[] {
  if (!mod.builds?.length) return [];
  const spare = new Map(modSpares(mod).map((r) => [r.rank, r.count]));
  const without = new Map(ruleSpares(mod).map((r) => [r.rank, r.count]));
  return mod.builds.flatMap((b) => {
    const count = (without.get(b.rank) ?? 0) - (spare.get(b.rank) ?? 0);
    return count > 0 ? [{ ...b, count }] : [];
  });
}

/** What the keep rules read of a mod. */
type Kept = { ranks: { rank: number; count: number; installed?: number }[]; keptFor?: string | null; keep?: number; charges?: boolean };
/** modSpares before your saved builds are asked. */
function ruleSpares(mod: Kept): { rank: number; count: number }[] {
  // A Requiem mod: the copies kept are counted as for any mod (partly used ones first, as the best
  // ranks), but only whole copies, unranked, can go: a partly used one is never offered as whole.
  if (mod.charges) return ruleSpares({ ...mod, charges: false }).filter((r) => r.rank === 0);
  const installed = mod.ranks.reduce((n, r) => n + Math.min(r.count, Math.max(0, r.installed ?? 0)), 0);
  // What can leave the inventory at all, by rank, best first.
  const loose = mod.ranks.map((r) => ({ rank: r.rank, count: Math.max(0, r.count - Math.max(0, r.installed ?? 0)) }));
  if (mod.keptFor) {
    let keep = Math.max(0, (mod.keep ?? LICH_MOD_KEEP) - installed);
    return loose
      .map((r) => {
        const k = Math.min(keep, r.count);
        keep -= k;
        return { rank: r.rank, count: r.count - k };
      })
      .filter((r) => r.count > 0);
  }
  const left = loose.map((r) => ({ ...r }));
  // Loose copies kept: what's left of the keep after the installed ones, and always one to give away.
  let n = Math.max(1, Math.max(1, mod.keep ?? MOD_KEEP) - installed);
  const take = (r: { count: number } | undefined) => {
    if (n > 0 && r && r.count > 0) {
      r.count--;
      n--;
    }
  };
  // Your best copy: an installed one when there is one.
  if (!installed) take(left.find((r) => r.count > 0));
  take([...left].reverse().find((r) => r.count > 0)); // one to give away
  for (const r of left) while (n > 0 && r.count > 0) take(r);
  return left.filter((r) => r.count > 0);
}

/**
 * What a mod copy at a rank sells for a day, as a listing of it is priced (market.ts,
 * referencePrice): a maxed copy at the maxed price. A copy between unranked and maxed has no daily
 * price of its own; it is counted at the unranked one, as is a maxed copy without a maxed price.
 */
export const modRankPrice = (mod: Pick<ModRow, "maxRank" | "price" | "priceMax">, rank: number) => (mod.maxRank != null && rank >= mod.maxRank && mod.priceMax != null ? mod.priceMax : mod.price);

/** Requiem mods (the eight and Oull) and the Coda's Antivirus mods, by their paths. */
export const REQUIEM_MOD = /^\/Lotus\/Upgrades\/Mods\/Immortal\/Immortal[A-Za-z]+Mod$/;
export const ANTIVIRUS_MOD = /^\/Lotus\/Upgrades\/Mods\/Immortal\/Antivirus[A-Za-z]+Mod$/;

/**
 * A copy of a Requiem mod with every charge spent. The game keeps a Requiem mod's charges in the
 * rank it reads as: a whole copy is unranked, each Mercy with it adds a rank, and at its max rank
 * (three) none is left. Such a copy is still held, but it kills no lich: it is never one of the
 * copies kept, and never spare. With no max rank known, any ranked copy is taken for used up: it
 * may be, so it never stands in for a whole one among the copies kept.
 */
export function requiemUsedUp(unique: string, rank: number | null | undefined, maxRank: number | null | undefined): boolean {
  if (!REQUIEM_MOD.test(baseId(unique)) || !((rank ?? 0) > 0)) return false;
  return maxRank == null || maxRank <= 0 || rank! >= maxRank;
}

/**
 * What a page calls a Requiem mod's copies with every charge spent: "used up" where the mod's max
 * rank is known, and "charge spent" where it is not, since a ranked copy of such a mod may be only
 * partly used (requiemUsedUp takes it for used up all the same).
 */
export const usedUpWord = (maxRank: number | null | undefined): "used up" | "charge spent" => (maxRank != null && maxRank > 0 ? "used up" : "charge spent");

/** A Requiem mod copy above rank 0: some or all of its charges spent. Never offered, never priced. */
export function requiemRanked(unique: string, rank: number | null | undefined): boolean {
  return REQUIEM_MOD.test(baseId(unique)) && (rank ?? 0) > 0;
}

/**
 * The weapons a lich or sister still has to give you: Kuva and Tenet ones (Requiem mods kill those)
 * and Coda ones (Antivirus mods), not mastered yet. A Tenet weapon Ergo Glast sells counts too:
 * sisters are how most of them come.
 */
export function lichWeaponsLeft(m: Model): { requiem: string[]; antivirus: string[]; known: { requiem: boolean; antivirus: boolean } } {
  const requiem: string[] = [];
  const antivirus: string[] = [];
  const known = { requiem: false, antivirus: false };
  for (const i of m.catalogByUnique.values()) {
    if (!i.masterable || !/^(Primary|Secondary|Melee|Arch-Gun|Arch-Melee)$/.test(i.category)) continue;
    const kuva = /^(Kuva|Tenet) /.test(i.name);
    const coda = /^(Dual )?Coda /.test(i.name);
    if (kuva) known.requiem = true;
    if (coda) known.antivirus = true;
    if (m.isMastered(i.uniqueName)) continue;
    if (kuva) requiem.push(i.name);
    else if (coda) antivirus.push(i.name);
  }
  // A family is known only when the catalog has its weapons: without them (no catalog read yet, an
  // older one), "none left to master" would let every Requiem or Antivirus mod go. A weapon with
  // no mastery read counts as left, so a missing mastery read keeps them too.
  return { requiem, antivirus, known };
}
const some = (names: string[]) => (names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`);

export const modRows = perModel(modRowsFresh, () => "", (r: ModRow) => r.unique);
function modRowsFresh(m: Model): ModRow[] {
  const rows: ModRow[] = [];
  const left = lichWeaponsLeft(m);
  for (const [unique, inv] of m.inventoryByBase) {
    if (inv[0].category !== "mod" || unique.includes("/Randomized/")) continue;
    const item = m.catalogByUnique.get(unique);
    const requiem = REQUIEM_MOD.test(unique);
    const maxRank = inv.find((r) => r.max_rank != null)?.max_rank ?? item?.maxRank ?? null;
    // A Requiem mod's used-up copies are shown apart (`usedUp`), never counted with the whole ones.
    const spent = (r: InventoryRow) => requiem && requiemUsedUp(unique, r.rank, maxRank);
    const usedUp = sum(inv.filter(spent).map((r) => Math.max(0, r.quantity)));
    const usable = inv.filter((r) => !spent(r));
    const total = sum(usable.map((r) => r.quantity));
    if (total <= 0) continue;
    const name = item?.name ?? inv[0].name;
    const byRank = new Map<number, { count: number; installed: number }>();
    for (const r of usable) {
      const at = byRank.get(r.rank ?? 0) ?? { count: 0, installed: 0 };
      at.count += r.quantity;
      at.installed += Math.max(0, Math.min(r.quantity, r.equipped ?? 0));
      byRank.set(r.rank ?? 0, at);
    }
    const price = m.price(name);
    const antivirus = ANTIVIRUS_MOD.test(unique);
    const unknown = (requiem && !left.known.requiem) || (antivirus && !left.known.antivirus);
    const keptFor =
      unknown
        ? `Every copy kept: which ${requiem ? "Kuva and Tenet" : "Coda"} weapons you have left to master isn't known (the item catalog doesn't list them yet)`
        : requiem && left.requiem.length
          ? `${LICH_MOD_KEEP} kept for the ${left.requiem.length} Kuva and Tenet weapon${left.requiem.length === 1 ? "" : "s"} you haven't mastered (${some(left.requiem)}): Kuva Liches and Sisters of Parvos take Requiem mods`
          : antivirus && left.antivirus.length
            ? `${LICH_MOD_KEEP} kept for the ${left.antivirus.length} Coda weapon${left.antivirus.length === 1 ? "" : "s"} you haven't mastered (${some(left.antivirus)}): the Technocyte Coda take Antivirus mods`
            : null;
    const keep = keptFor ? (unknown ? LICH_KEEP_ALL : LICH_MOD_KEEP) : MOD_KEEP;
    const ranks = [...byRank.entries()]
      .filter(([, c]) => c.count > 0)
      .sort((a, b) => b[0] - a[0])
      .map(([rank, c]) => (c.installed ? { rank, count: c.count, installed: c.installed } : { rank, count: c.count }));
    const builds = buildUses(m, unique, ranks, maxRank);
    const spares = modSpares({ ranks, keptFor, keep, charges: requiem, builds });
    const extras = sum(spares.map((r) => r.count));
    const priceMax = m.priceMax(name);
    // Each spare copy at the price of its own rank.
    const rankPrice = (rank: number) => modRankPrice({ maxRank, price, priceMax }, rank);
    const extrasValue = !spares.length ? (price != null ? 0 : null) : spares.every((r) => rankPrice(r.rank) != null) ? sum(spares.map((r) => rankPrice(r.rank)! * r.count)) : null;
    rows.push({
      name,
      unique,
      total,
      extras,
      keptFor,
      keep,
      ...(builds.length ? { builds } : {}),
      ranks,
      ...(requiem ? { charges: true, usedUp } : {}),
      // The game's own number (TennoScope reads it) beats the catalog's.
      maxRank,
      rarity: item?.rarity ?? marketRarity(m, unique),
      type: item?.type ?? "",
      // warframe.market pricing it settles it: the catalog marks some it lists as untradable (Turbo Protect).
      tradable: (item?.tradable !== false || price != null) && !STICKER.test(unique),
      price,
      priceMax,
      extrasValue,
      tradesPerDay: m.tradesPerDay(name),
      augment: item?.isAugment === true,
    });
  }
  return rows;
}

// ---------------------------------------------------------------- 6/7. relics

export interface RelicRewardRow {
  name: string;
  rarity: string;
  chance: number;
  /** The same reward's chance from a Radiant relic, when known. */
  chanceRadiant?: number;
  price: number | null;
  ducats: number | null;
  owned: number;
  /** A part of something you have not mastered and do not have enough of yet. */
  needed: boolean;
  parentMastered: boolean | null;
}

export interface RelicRow {
  base: string;
  era: string;
  owned: Record<string, number>;
  total: number;
  /** Farmable, vendor, resurgence or vaulted (relicKinds.ts). */
  kind: RelicKind;
  /** Who sells it, for a vendor relic. */
  seller: string | null;
  vaulted: boolean;
  resurgence: boolean;
  /** In Varzia's stock, whatever its kind: the "Varzia" filter goes by it. */
  varzia: boolean;
  relicPrice: number | null;
  rewards: RelicRewardRow[];
  neededCount: number;
  /** Expected platinum per crack, intact and radiant, solo: each reward at crackPlat. */
  evIntact: number | null;
  evRadiant: number | null;
  /** Radiant minus intact, per crack. */
  evGain: number | null;
  /** (chance 0..1, plat) per reward, to work out squad cracks (best of n). */
  outIntact: { chance: number; value: number }[];
  outRadiant: { chance: number; value: number }[];
  /**
   * Every refinement's rewards and solo crack value: exceptional and flawless have odds of their
   * own. `ev` is null when a prime part among the rewards has no price (see evIntact).
   * `asked`: the same with each guess at what sellers ask, only when there is one: never shown as the
   * relic's value, but what decides about selling it (spares.ts › crackToSell).
   */
  byRefinement: Partial<Record<Refinement, { ev: number | null; out: { chance: number; value: number }[]; asked?: { ev: number | null; out: { chance: number; value: number }[] } }>>;
  /** The rewards those values count at their ducats, as their price is only what sellers ask. None when there is no value. */
  guesses: RewardGuess[];
  evDucatsIntact: number;
}

/** Relics you hold that TennoScope's relic data doesn't list yet (newly added ones), by base. */
export function unknownRelics(m: Model): { base: string; era: string; owned: Record<string, number>; total: number }[] {
  const out = new Map<string, { base: string; era: string; owned: Record<string, number>; total: number }>();
  for (const [, inv] of m.inventoryByBase) {
    for (const r of inv) {
      if (r.category !== "relic" || r.quantity <= 0) continue;
      const split = splitRelicName(r.name);
      if (!split || m.relicGroups.has(split.base)) continue;
      const e = out.get(split.base) ?? { base: split.base, era: split.base.split(" ")[0], owned: {}, total: 0 };
      e.owned[split.refinement] = (e.owned[split.refinement] ?? 0) + r.quantity;
      e.total += r.quantity;
      out.set(split.base, e);
    }
  }
  return [...out.values()].sort((a, b) => a.base.localeCompare(b.base, "en", { numeric: true }));
}

/** Each reward's chance by rarity and refinement (percent): 3 common, 2 uncommon, 1 rare. */
/**
 * Platinum a relic reward is worth to you: its market price, or its ducats at your rate (Prime
 * parts, Your rates) when that's more, since you'd sell it for ducats instead. 0 for things that
 * neither sell nor give ducats (Forma, Kuva, Riven Sliver…).
 */
export function rewardPlat(m: Model, name: string, platPerDucat = 0): number {
  const ducats = m.partByName.get(name)?.[0]?.ducats ?? 0;
  return Math.max(m.price(name) ?? 0, ducats * platPerDucat);
}

/** A relic reward whose daily price is only what sellers ask (Model.priceIs), and what a crack counts it at instead. */
export interface RewardGuess {
  name: string;
  /** What sellers ask. */
  price: number;
  /** Its ducats at the player's rate; 0 for a reward without any. */
  counts: number;
}

/** A reward's guess, when nobody is known to have paid its price and its ducats don't beat it anyway. */
function rewardGuess(m: Model, name: string, platPerDucat = 0): RewardGuess | null {
  const price = m.price(name);
  if (price == null || m.priceIs(name) !== "asked") return null;
  const counts = (m.partByName.get(name)?.[0]?.ducats ?? 0) * platPerDucat;
  return price > counts ? { name, price, counts } : null;
}

/** The rewards a crack counts at their ducats because their price is a guess, the dearest ask first. */
export const rewardGuesses = (m: Model, rewards: readonly { name: string }[], platPerDucat = 0): RewardGuess[] =>
  rewards.flatMap((rw) => rewardGuess(m, rw.name, platPerDucat) ?? []).sort((a, b) => b.price - a.price);

/**
 * What a reward counts for in what opening a relic is worth, everywhere that is shown: as
 * rewardPlat, but its ducats alone when the price is only what sellers ask. One silly ask would
 * otherwise lift the whole relic. The price file keeps no earlier price to go by instead.
 */
export const crackPlat = (m: Model, name: string, platPerDucat = 0): number => rewardGuess(m, name, platPerDucat)?.counts ?? rewardPlat(m, name, platPerDucat);

/**
 * What one crack of a relic averages in platinum, solo, each reward at crackPlat, to a tenth: the
 * one figure for Relics, Home, the hover card and Current fissure. Null when a prime part among the
 * rewards has no price yet (a new one, say): its ducats alone could make a valuable relic look
 * cheap. Anything else unpriced is worth 0.
 */
export function crackAverage(m: Model, rewards: readonly { name: string; chance?: number | null }[], platPerDucat = 0, valueOf = crackPlat): number | null {
  if (rewards.some((rw) => m.price(rw.name) == null && m.partByName.has(rw.name))) return null;
  return Math.round(sum(rewards.map((rw) => ((rw.chance ?? 0) / 100) * valueOf(m, rw.name, platPerDucat))) * 10) / 10;
}

export const relicRows = perModel(relicRowsFresh, (opts = {}) => `${opts.includeUnowned ? 1 : 0}|${opts.platPerDucat ?? 0}`, (r: RelicRow) => r.base);
function relicRowsFresh(m: Model, opts: { includeUnowned?: boolean; platPerDucat?: number } = {}): RelicRow[] {
  const rate = opts.platPerDucat ?? 0;
  const ownedByBase = new Map<string, Record<string, number>>();
  for (const [, inv] of m.inventoryByBase) {
    for (const r of inv) {
      if (r.category !== "relic" || r.quantity <= 0) continue;
      const split = splitRelicName(r.name);
      if (!split) continue;
      const rec = ownedByBase.get(split.base) ?? {};
      rec[split.refinement] = (rec[split.refinement] ?? 0) + r.quantity;
      ownedByBase.set(split.base, rec);
    }
  }
  const rows: RelicRow[] = [];
  for (const group of m.relicGroups.values()) {
    const owned = ownedByBase.get(group.base) ?? {};
    const total = sum(Object.values(owned));
    if (!total && !opts.includeUnowned) continue;
    const intact = group.byRefinement.Intact;
    const radiant = group.byRefinement.Radiant;
    if (!intact) continue;
    const rewards: RelicRewardRow[] = intact.rewards.map((rw) => {
      const part = m.partByName.get(rw.name)?.[0];
      const have = m.partHave(rw.name);
      return {
        name: rw.name,
        rarity: relicRewardRarity("Intact", rw.chance, rw.rarity),
        chance: rw.chance ?? 0,
        chanceRadiant: radiant?.rewards.find((x) => x.name === rw.name)?.chance ?? undefined,
        price: m.price(rw.name),
        ducats: part?.ducats ?? null,
        owned: have,
        needed: part ? partNeeded(m, part) : false,
        parentMastered: part ? m.isMastered(part.parentUnique) : null,
      };
    });
    const out = (entry: typeof intact | undefined, valueOf = crackPlat) =>
      (entry?.rewards ?? []).map((rw) => ({ chance: (rw.chance ?? 0) / 100, value: valueOf(m, rw.name, rate) }));
    const ev = (entry: typeof intact | undefined, valueOf = crackPlat) => (entry ? crackAverage(m, entry.rewards, rate, valueOf) : null);
    const evIntact = ev(intact);
    const evRadiant = ev(radiant);
    const guesses = evIntact == null ? [] : rewardGuesses(m, intact.rewards, rate);
    const asked = (entry: typeof intact | undefined) => (guesses.length ? { asked: { ev: ev(entry, rewardPlat), out: out(entry, rewardPlat) } } : {});
    rows.push({
      base: group.base,
      era: group.era,
      owned,
      total,
      kind: group.kind,
      seller: group.seller,
      vaulted: group.vaulted,
      resurgence: group.resurgence,
      varzia: group.varzia,
      relicPrice: m.relicPrice(group.base),
      rewards,
      neededCount: rewards.filter((r) => r.needed).length,
      evIntact,
      evRadiant,
      evGain: evIntact != null && evRadiant != null ? Math.round((evRadiant - evIntact) * 10) / 10 : null,
      outIntact: out(intact),
      outRadiant: out(radiant),
      byRefinement: Object.fromEntries(REFINEMENTS.filter((f) => group.byRefinement[f]).map((f) => [f, { ev: ev(group.byRefinement[f]), out: out(group.byRefinement[f]), ...asked(group.byRefinement[f]) }])),
      guesses,
      evDucatsIntact: Math.round(sum(rewards.map((r) => ((r.chance ?? 0) / 100) * (r.ducats ?? 0)))),
    });
  }
  return rows;
}

// ---------------------------------------------------------------- inventory (everything you own)

export type InventoryKind = "gear" | "part" | "relic" | "mod" | "arcane" | "resource" | "blueprint" | "imprint";

const KIND: Record<string, InventoryKind> = {
  frame: "gear",
  weapon: "gear",
  companion: "gear",
  prime_part: "part",
  relic: "relic",
  mod: "mod",
  arcane: "arcane",
  resource: "resource",
  blueprint: "blueprint",
};

export interface InventoryItem {
  /** One row per item, or per item and rank for mods and arcanes. */
  key: string;
  name: string;
  unique: string;
  kind: InventoryKind;
  /** "Warframe", "Primary"..., or the inventory's own category. */
  type: string;
  quantity: number;
  rank: number | null;
  maxRank: number | null;
  mastered: boolean;
  /** Gear only: ranking it up gives mastery. False for a part filed as gear (the Gravimag, a MOA gyro, a zaw link, a Railjack armament). */
  levels: boolean;
  /**
   * Gear not mastered whose mastery goes by a modular part (a loose strike, a revived Predasite): its
   * next step, as Foundry and Mastery give it (modular.ts). A part is nothing to level by itself.
   */
  step?: ModularNext;
  /** Each, at this rank where the market prices ranks. */
  price: number | null;
  ducats: number | null;
  worth: number | null;
  tradesPerDay: number | null;
  /** warframe.market's name for it ("Lith A1 Relic"), when it trades there. */
  marketName: string | null;
  /** Relics: the refinement as warframe.market spells it. */
  subtype: string | null;
  /**
   * A built kitgun, zaw, amp, MOA, hound or K-Drive: the family it's shown as ("Kitgun (primary)"),
   * with "Built" as its kind line. Only what's shown: `name`, `kind`, `type` and `unique` stay the
   * inventory's.
   */
  builtAs?: string;
  /**
   * A Requiem mod with every charge spent (requiemUsedUp): its own row, at the rank the game reads
   * it at, with no price, no sold a day and nothing to list. It is no maxed copy.
   */
  usedUp?: true;
  /**
   * A Requiem mod above rank 0 with charges left: some spent, so never offered (only whole copies
   * are). Unpriced and out of the totals, like a used-up one.
   */
  partlyUsed?: true;
}

const TYPE_NAME: Record<string, string> = { frame: "Warframe", weapon: "Weapon", companion: "Companion", prime_part: "Prime part", relic: "Relic", mod: "Mod", arcane: "Arcane", resource: "Resource", blueprint: "Blueprint" };

/**
 * Whether MyOrbiter reads how often a row's item sells, so that no figure means no recent sales. Not
 * for gear, nor for relics and veiled rivens: the market counts their sales, but they aren't read here.
 */
export const salesCounted = (r: Pick<InventoryItem, "kind" | "unique">): boolean => r.kind !== "gear" && r.kind !== "relic" && !/\/Randomized\/Raw/.test(r.unique);

const STICKER = /\/Upgrades\/Stickers\//;

export const inventoryRows = perModel(inventoryRowsFresh, () => "", (r: InventoryItem) => r.key);
function inventoryRowsFresh(m: Model): InventoryItem[] {
  const rows = new Map<string, InventoryItem>();
  const arcaneAt = arcaneRowByPath(m);
  for (const [unique, inv] of m.inventoryByBase) {
    for (const r of inv) {
      if (r.quantity <= 0) continue;
      // Genetic codes, Heartcells, adapters and the like are filed as gear but are consumables.
      const kind = KIND[r.category] === "gear" && NOT_GEAR.test(r.name) ? "resource" : KIND[r.category];
      if (!kind) continue;
      const ranked = kind === "mod" || kind === "arcane";
      const rank = ranked ? (r.rank ?? 0) : null;
      // TennoScope names some parts differently from the market and the Parts page ("Valkyr Prime
      // Systems" for the Systems Blueprint): use the part's own name so prices and spares line up.
      // A warframe part already built from its blueprint (…SystemsComponent) can't be traded.
      const built = kind === "part" && /Component$/.test(unique) && !/Blueprint$/.test(r.name);
      const canon = kind === "part" && !built ? m.nameOf(unique) : r.name;
      // Veiled rivens (…/Randomized/Raw…) and unveiled ones share a name in the game's data; the
      // market sells the veiled ones as "Rifle Riven Mod (Veiled)", the unveiled ones by auction.
      const veiled = kind === "mod" && /\/Randomized\/Raw/.test(unique);
      const name = kind === "part" && !built && m.partByName.has(canon) ? canon : veiled ? `${r.name} (Veiled)` : r.name;
      // A mod by its path, an arcane by the path of the row that counts it (arcaneRows): two new
      // mods TennoScope names alike from their paths (Sensate Rounds and Sensate Shot are both
      // "Weapon Tau Damage Mod" until the catalog lists them) are two rows, each with its own spares.
      // Rivens stay one row by name: the game holds one kind of veiled riven under two paths.
      const key = `${kind}:${kind === "mod" && !unique.includes("/Randomized/") ? unique : kind === "arcane" ? (arcaneAt.get(unique)?.unique ?? unique) : name}:${rank ?? ""}`;
      const have = rows.get(key);
      if (have) {
        have.quantity += r.quantity;
        have.worth = have.price == null ? null : have.price * have.quantity;
        continue;
      }
      const item = m.catalogByUnique.get(unique);
      const gearLevels = kind === "gear" && levels(m, unique, r.name);
      const mastered = kind === "gear" ? m.isMastered(unique) || r.mastered : false;
      const step = gearLevels ? modularNext(m.modular(unique), mastered) : null;
      const relic = kind === "relic" ? splitRelicName(name) : null;
      const maxRank = ranked ? (r.max_rank ?? item?.maxRank ?? null) : null;
      const atMax = maxRank != null && rank != null && rank >= maxRank && maxRank > 0;
      // A Requiem mod above rank 0 has charges spent (all of them: used up; some: partly used).
      const charged = kind === "mod" && requiemRanked(unique, rank);
      const usedUp = charged && requiemUsedUp(unique, rank, maxRank);
      const tradeName = relic ? `${relic.base} Relic` : name;
      // A relic at its own refinement only: never the intact price standing in for an exceptional or
      // flawless one, which sells for something else (as spares.ts prices them). A Requiem mod with
      // charges spent has no price: it is never offered, and not what the maxed price is for.
      const price = built || charged ? null : relic ? m.relicPrice(relic.base, relic.refinement) : atMax ? (m.priceMax(name) ?? m.price(name)) : m.price(name);
      const part = kind === "part" ? m.partByName.get(name)?.[0] : undefined;
      // A part with no ducats and no market price (Sagek Prime's, from the Perita Rebellion) isn't a
      // relic part and can't be traded; nor are the Sticker items, which TennoScope lists under mods
      // by their internal names.
      const builtAs = kind === "gear" ? builtModularName(unique) : null;
      const tradable = !charged && ((kind === "part" && !built && (m.partByName.has(name) || price != null)) || kind === "relic" || ((kind === "mod" || kind === "arcane") && item?.tradable !== false && !STICKER.test(unique)) || price != null);
      rows.set(key, {
        key,
        name,
        unique,
        kind,
        type: built ? "Built part" : kind === "gear" ? (!gearLevels && !BUILT_MODULAR.test(unique) && !NO_MASTERY.has(unique) ? (ARMAMENT.test(unique) ? "Railjack armament" : r.category === "frame" ? TYPE_NAME.frame : "Part") : item?.category ? (masteryCategory(item) ?? TYPE_NAME[r.category]) : TYPE_NAME[r.category]) : TYPE_NAME[r.category],
        quantity: r.quantity,
        rank,
        maxRank,
        mastered,
        levels: gearLevels,
        ...(step ? { step } : {}),
        price,
        ducats: part?.ducats ?? null,
        worth: price == null ? null : price * r.quantity,
        tradesPerDay: relic || built || charged ? null : m.tradesPerDay(name),
        // Resources list only when warframe.market prices them (Heart Noctrul, fish, gems).
        marketName: tradable && kind !== "gear" && (kind !== "resource" || price != null) ? tradeName : null,
        subtype: relic ? relic.refinement.toLowerCase() : null,
        ...(builtAs ? { builtAs } : {}),
        ...(usedUp ? { usedUp: true as const } : charged ? { partlyUsed: true as const } : {}),
      });
    }
  }
  // Imprints: not collection items, so not in the rows above. warframe.market lists them by breed,
  // under the companion's path ("Sunika Kubrow Imprint").
  for (const [breed, quantity] of m.imprints ?? []) {
    const companion = breed ? m.catalogByUnique.get(breed)?.name : null;
    const name = companion ? `${companion} Imprint` : "Imprint (breed not read)";
    const price = companion ? m.price(name) : null;
    rows.set(`imprint:${name}`, {
      key: `imprint:${name}`,
      name,
      unique: breed,
      kind: "imprint",
      type: "Imprint",
      quantity,
      rank: null,
      maxRank: null,
      mastered: false,
      levels: false,
      price,
      ducats: null,
      worth: price == null ? null : price * quantity,
      tradesPerDay: companion ? m.tradesPerDay(name) : null,
      marketName: companion ? name : null,
      subtype: null,
    });
  }
  return [...rows.values()];
}

/**
 * What you can spare of something warframe.market lists, by the same rules as the pages: a set kept
 * for anything unbuilt, two copies of each mod (your best and one to give away), one maxed arcane. Null: no rule, use what
 * you hold. `rank` is the rank to list at, when it matters.
 */
/** A market listing as these lookups need it: its name and game path. */
type Listing = { name: string; gameRef?: string | null };

/**
 * The mod row whose copies a listing counts: by the listing's game path first, then by name. The
 * last check (provenSpare), the spares plan and Sell spares all count by this one row, so a mod the
 * catalog lists under two paths with one name has its copies counted once, under one path.
 */
export function modRowFor(m: Model, it: Listing): ModRow | undefined {
  const rows = modRows(m);
  return (it.gameRef ? rows.find((r) => r.unique === baseId(it.gameRef!)) : undefined) ?? rows.find((r) => r.name === it.name);
}

/**
 * Whether a mod row's copies are the ones its listing counts (modRowFor): not when warframe.market
 * lists the mod under another path you also hold it under, with the same name. Without the market
 * list (null) every row counts: nothing can be listed then.
 */
export function countsForListing(m: Model, index: MarketIndex | null, mod: { name: string; unique: string }): boolean {
  const it = index ? findItem(index, mod.name, mod.unique) : null;
  return !it || modRowFor(m, it)?.unique === mod.unique;
}

/**
 * The arcane row that counts a listing's copies: by its game path first (a new arcane the catalog
 * doesn't list yet has a row of its own path), then by name, as mods are found.
 */
export function arcaneRowFor(m: Model, it: Listing): ArcaneRow | undefined {
  return (it.gameRef ? arcaneRowByPath(m).get(baseId(it.gameRef)) : undefined) ?? arcaneRows(m).find((r) => r.name === it.name);
}

export function spareOf(m: Model, name: string, tags: string[] | null, save: SaveForSets | null = null, gameRef: string | null = null): { rank: number | null; quantity: number } | null {
  if (tags?.includes("set")) {
    const set = setRows(m).find((s) => `${s.name} Set` === name);
    // Other sets (Mandonel, Sarofang) aren't counted here: what you hold decides.
    return set ? { rank: null, quantity: set.sellable } : tags.includes("prime") ? { rank: null, quantity: 0 } : null;
  }
  const part = partRows(m, save).find((p) => p.name === name);
  if (part) return { rank: null, quantity: part.spare };
  if (tags?.includes("mod")) {
    const mod = modRowFor(m, { name, gameRef });
    if (!mod) return null;
    const lowest = modSpares(mod).at(-1);
    return { rank: lowest?.rank ?? 0, quantity: lowest?.count ?? 0 };
  }
  if (tags?.includes("arcane_enhancement") || tags?.includes("arcane")) {
    const a = arcaneRowFor(m, { name, gameRef });
    if (!a) return null;
    const loose = Math.min(a.unranked, a.spare);
    if (loose > 0) return { rank: 0, quantity: loose };
    return { rank: a.maxRank, quantity: a.extraMaxed };
  }
  return null;
}

// ---------------------------------------------------------------- in mission (EE.log)

const REFINEMENT_SUFFIX: Record<string, string> = { Bronze: "Intact", Silver: "Exceptional", Gold: "Flawless", Platinum: "Radiant" };

export interface SquadRelic {
  path: string;
  name: string; // "Meso G7"
  refinement: string;
  known: boolean;
  status: RelicKind;
  /** Who sells it, for a vendor relic. */
  seller?: string | null;
  /** How many of this relic at this refinement you hold (one of them may be the one in play). */
  youOwn: number;
  /** Copies of this relic at other refinements. */
  ownOther: number;
  rewards: (RelicRewardRow & { chance: number })[];
  neededCount: number;
  ev: number | null;
  /** The rewards `ev` counts at their ducats, as their price is only what sellers ask. */
  guesses?: RewardGuess[];
}

/**
 * Which of the squad's relics is yours: the one whose rewards hold the reward the game's log says
 * you got. Null when none or several could have given it (a Forma, a 4b4), so it's never a guess.
 */
export function yourRelicIndex(relics: readonly { rewards: readonly { name: string }[] }[], reward: string | null | undefined): number | null {
  if (!reward) return null;
  const hits = relics.flatMap((r, i) => (r.rewards.some((x) => x.name === reward) ? [i] : []));
  return hits.length === 1 ? hits[0] : null;
}

/** `platPerDucat`: your ducat rate, so a relic averages what Relics says of it. */
export function squadRelics(m: Model, paths: string[], platPerDucat = 0): SquadRelic[] {
  return paths.map((path) => {
    const suffix = path.match(/(Bronze|Silver|Gold|Platinum)$/)?.[1] ?? "Bronze";
    const refinement = REFINEMENT_SUFFIX[suffix];
    const entry = m.relicByUnique.get(path);
    const tier = path.match(/\/(T\d)VoidProjection/)?.[1] ?? "";
    // Varzia's resurgence relics ("...VaultA...") are sometimes missing from the relic data.
    const resurgenceRelic = /Vault[A-Z]?(Bronze|Silver|Gold|Platinum)$/.test(path);
    if (!entry) {
      return {
        path,
        name: `${TIER_ERA[tier] ?? "Unknown"} ${resurgenceRelic ? "Prime Resurgence " : ""}relic`,
        refinement,
        known: false,
        status: "vaulted",
        youOwn: 0,
        ownOther: 0,
        rewards: [],
        neededCount: 0,
        ev: null,
      };
    }
    const split = splitRelicName(entry.name);
    const base = split?.base ?? entry.name;
    const group = m.relicGroups.get(base);
    const youOwn = (m.inventoryByBase.get(path) ?? []).reduce((n, r) => n + r.quantity, 0);
    const rewards = entry.rewards.map((rw) => {
      const part = m.partByName.get(rw.name)?.[0];
      const have = m.partHave(rw.name);
      return {
        name: rw.name,
        rarity: relicRewardRarity(refinement, rw.chance, rw.rarity),
        chance: rw.chance ?? 0,
        price: m.price(rw.name),
        ducats: part?.ducats ?? null,
        owned: have,
        needed: part ? partNeeded(m, part) : false,
        parentMastered: part ? m.isMastered(part.parentUnique) : null,
      };
    });
    const ev = crackAverage(m, entry.rewards, platPerDucat);
    return {
      path,
      name: base,
      refinement,
      known: true,
      // Its group's kind: farmable when a drop table has it, else a trader's, Varzia's (only while
      // she stocks it) or vaulted. Without a group, the entry's own flag.
      status: group?.kind ?? (entry.vaulted ? "vaulted" : "farmable"),
      seller: group?.seller ?? null,
      youOwn,
      ownOther: Math.max(0, (m.ownedRelicCount.get(base) ?? 0) - youOwn),
      rewards,
      neededCount: rewards.filter((r) => r.needed).length,
      ev,
      guesses: ev == null ? [] : rewardGuesses(m, entry.rewards, platPerDucat),
    };
  });
}

/** Every reward the squad's relics can give, best platinum first, duplicates merged. */
export function squadPool(relics: SquadRelic[]) {
  const pool = new Map<string, RelicRewardRow & { from: string[] }>();
  for (const r of relics) {
    for (const rw of r.rewards) {
      const e = pool.get(rw.name);
      if (e) e.from.push(`${r.name} ${r.refinement[0]}`);
      else pool.set(rw.name, { ...rw, from: [`${r.name} ${r.refinement[0]}`] });
    }
  }
  return [...pool.values()].sort((a, b) => Number(b.needed) - Number(a.needed) || (b.price ?? -1) - (a.price ?? -1));
}

export { baseId };
