// The Foundry browser: every masterable item, with the state of each thing it's built from (the
// blueprint, its parts and resources), whether you own and have mastered it, and what it's worth.
import { masteryPoints } from "./acquire";
import { capturedCount, partFullName, REVIVE_WITH_SON, UNOBTAINABLE, type Model } from "./model";
import { primeAvailability, primeVaulted } from "./views";
import type { CatalogItem, Component } from "./types";
import { buildPlan, type BuildTier, type WaitingPart } from "./buildPlan";
import { blueprintOf } from "./partPaths";
import { familyOf, modularNext, type ModularStep } from "./modular";

export type Group = "warframes" | "primary" | "secondary" | "melee" | "companions" | "archwing" | "amps" | "kdrives" | "other";

export const GROUPS: { v: Group; label: string }[] = [
  { v: "warframes", label: "Warframes" },
  { v: "primary", label: "Primary" },
  { v: "secondary", label: "Secondary" },
  { v: "melee", label: "Melee" },
  { v: "companions", label: "Companions" },
  { v: "archwing", label: "Archwing" },
  { v: "amps", label: "Amps" },
  { v: "kdrives", label: "K-Drives" },
  { v: "other", label: "Other" },
];

const GROUP_OF: Record<string, Group> = {
  Warframes: "warframes",
  Primary: "primary",
  Secondary: "secondary",
  Melee: "melee",
  Sentinels: "companions",
  Pets: "companions",
  Archwing: "archwing",
  "Arch-Gun": "archwing",
  "Arch-Melee": "archwing",
  Misc: "other",
};

/** Catalog categories that are never in the Codex, whatever an entry says. */
const NOT_CODEX = new Set(["Mods", "Arcanes"]);

/** The Codex category an item's catalog category falls in ("Arch-Gun" → archwing); null outside them. */
export const groupOf = (category: string): Group | null => GROUP_OF[category] ?? null;

/** The Railjack's Plexus: ranked like a companion, 200 a rank. */
const PLEXUS = "/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness";

/**
 * The Codex categories an item counts in, its own first: a kitgun chamber is a Primary and a
 * Secondary (the game masters it once, so totals count it once); amps (Sirocco too) and K-Drive
 * boards have their own; companion weapons and the Plexus go with Companions. A masterable item of
 * a category the game adds goes in Other rather than nowhere. Empty outside the Codex (mods,
 * resources).
 */
export function groupsOf(item: { uniqueName: string; category: string; type?: string; productCategory?: string; masterable?: boolean }): Group[] {
  const family = familyOf(item.uniqueName);
  if (family) return family.groups;
  if (item.productCategory === "OperatorAmps" || item.type === "Amp") return ["amps"];
  if (item.type === "K-Drive Component") return ["kdrives"];
  if (item.productCategory === "SentinelWeapons" || item.type === "Companion Weapon") return ["companions"];
  if (item.uniqueName === PLEXUS || item.type === "Plexus") return ["companions"];
  const g = GROUP_OF[item.category];
  return g ? [g] : item.masterable && !NOT_CODEX.has(item.category) ? ["other"] : [];
}

/** What a modular part is, in the Foundry's words: "Kitgun chamber", "Zaw strike", "MOA"; null for anything else. */
export function modularType(unique: string): string | null {
  const f = familyOf(unique);
  if (!f || f.id === "creature") return null;
  if (f.id === "moa" || f.id === "hound") return f.build === "MOA" ? "MOA" : "Hound";
  if (!f.assemble) return "Amp";
  return `${f.build[0].toUpperCase()}${f.build.slice(1)} ${f.part}`;
}

/** In the Codex: masterable, in one of its categories. Every page counts the same items. */
export const inCodex = (item: { masterable?: boolean; uniqueName: string; category: string; type?: string; productCategory?: string }): boolean =>
  !!item.masterable && groupsOf(item).length > 0;

export interface PartState {
  /** The component's own name: "Blueprint", "Chassis", "Orokin Cell". */
  label: string;
  /** What it's traded and listed as, for prime parts ("Mesa Prime Chassis Blueprint"). */
  name: string;
  image: string | null;
  required: number;
  /** Blueprints and built parts together, or the resource count. What is in the Foundry isn't in it. */
  have: number;
  /** Of those, the ones already built (a blueprint in hand still has to be). */
  built: number;
  /** A resource (Orokin Cell, Morphics…) rather than a blueprint or part. */
  resource: boolean;
  /** Copies in your Foundry: building, or built and waiting to be claimed. They can't go into a build before they're claimed. */
  building: number;
  /** When the copies in the Foundry it takes are all done; null when none is needed, or when TennoScope didn't say. */
  readyAt: number | null;
  /** Trade price at the daily price, for tradable prime parts. */
  price: number | null;
  ducats: number | null;
  tradable: boolean;
  /** The main blueprint: drawn as the item's own art, tinted blue (WFCD's generic blueprint image is missing). */
  blueprint?: boolean;
}

export interface CollectionItem {
  unique: string;
  name: string;
  /** Its own Codex category (the first of `groups`). */
  group: Group;
  /** Every Codex category it counts in: a kitgun chamber is a Primary and a Secondary. */
  groups: Group[];
  category: string;
  type: string;
  image: string | null;
  owned: boolean;
  mastered: boolean;
  /** Its main blueprint is building in the foundry. */
  building: boolean;
  isPrime: boolean;
  vaulted: boolean;
  resurgence: boolean;
  unobtainable: boolean;
  masteryReq: number;
  points: number;
  parts: PartState[];
  /** Every part (not resources) in hand or in the Foundry: `waiting` names the ones to claim before it can be built. */
  buildable: boolean;
  /** Parts it takes that are still in the Foundry, once nothing is left to get. */
  waiting: WaitingPart[];
  /** Resources it takes that you don't have enough of ("Mortus Horn"), parts' own blueprints included once the recipes are read. */
  short: string[];
  /** Every part in hand: how easy building is now (buildPlan.ts); null otherwise. */
  tier: BuildTier | null;
  /** Set price at the daily price, for primes. */
  setPrice: number | null;
  wiki: string | null;
  /**
   * Modular gear's next step once its part is in the Foundry or in hand, or it's built: claim,
   * assemble, gild, level (modular.ts). A Predasite or Vulpaphyla caught and not revived yet: revive.
   */
  step: ModularStep | "revive" | null;
  /** That step in a few words ("Built · gild it"), in a sentence, and in a short one naming only who to see. */
  stepTag: string | null;
  stepHow: string | null;
  stepBrief: string | null;
  /**
   * Modular gear whose part is built: the chamber, strike, prism, model or board is in hand or
   * already in a build. Its blueprint and resources are spent; nothing is left to collect.
   */
  partBuilt: boolean;
}

// Necramech parts (Capsule, Casing, Engine, Weapon Pod) live under Resources but are parts you
// build or find, counted and shown like any other part. Anything that's a blueprint is a part too,
// wherever it lives (a K-Drive board's, under Vehicles).
export const isResource = (c: Component) => !/\/Recipes\//.test(c.uniqueName) && !/\/Weapons\//.test(c.uniqueName) && !/\/Resources\/Mechs\//.test(c.uniqueName) && !/Blueprint$/.test(c.uniqueName);

/**
 * What you have of a part, told apart: built, as a blueprint, and in the Foundry. The one count
 * every page goes by. A weapon another is built from (Akbronco takes two Broncos) counts built and
 * building; its own blueprint isn't one.
 */
function partCount(m: Model, item: CatalogItem, c: Component): { built: number; blueprints: number; building: number; times: number[] } {
  const u = c.uniqueName;
  if (m.catalogByUnique.get(u)?.masterable) {
    const building = m.building(u);
    return { built: m.owned(u) - building, blueprints: 0, building, times: m.finishTimes(u) };
  }
  const bp = blueprintOf(u);
  let built = bp === u ? 0 : m.owned(u);
  let have = built + m.owned(bp);
  let building = m.inFoundry(bp);
  if (c.name !== "Blueprint" && c.ducats != null && c.tradable !== false) {
    // Prime part blueprints sit under a different path in TennoScope's inventory: count by name.
    const name = partFullName(item, c);
    const crafting = m.craftingPartQty.get(name) ?? 0;
    have = Math.max(have, m.partHave(name) - crafting);
    building = Math.max(building, crafting);
    // Only a warframe's or an Archwing's parts drop as blueprints; a prime weapon's barrel drops as the barrel.
    built = /Component$/.test(u) ? Math.max(built, m.partHave(name) - crafting - (m.ownedPartQty.get(name) ?? 0)) : have;
  } else if (c.name === "Blueprint" && c.ducats != null && c.tradable !== false) {
    have = Math.max(have, m.ownedPartQty.get(partFullName(item, c)) ?? 0);
  }
  return { built, blueprints: have - built, building, times: m.finishTimes(bp) };
}

/** Every copy of it a build takes is in hand or in the Foundry: nothing left to get. */
export const covered = (p: Pick<PartState, "have" | "building" | "required">) => p.have + p.building >= p.required;
/** Nothing left to get, but a copy is still in the Foundry: it has to be claimed before it can be used. */
export const waitsForFoundry = (p: Pick<PartState, "resource" | "have" | "built" | "building" | "required" | "blueprint">) =>
  !p.resource && !p.blueprint && covered(p) && p.building > 0 && p.built < p.required;
/** The parts a build waits on, by name, with when each is done. */
export const waitingParts = (parts: PartState[]): WaitingPart[] => parts.filter(waitsForFoundry).map((p) => ({ label: p.label, readyAt: p.readyAt }));

export function partState(m: Model, item: CatalogItem, c: Component): PartState {
  const resource = isResource(c);
  const name = resource ? c.name : partFullName(item, c);
  const traded = !resource && c.ducats != null && c.tradable !== false;
  const blueprint = !resource && c.name === "Blueprint";
  const required = c.itemCount ?? 1;
  const n = resource ? null : partCount(m, item, c);
  // The soonest ones done are the ones it takes; one with no time read leaves it unknown.
  const wanted = n ? Math.min(n.building, required - n.built) : 0;
  return {
    label: c.name,
    name,
    image: blueprint ? (item.imageName ?? m.imageOf(item.name)) : (c.imageName ?? m.imageOf(name)),
    required,
    have: n ? n.built + n.blueprints : m.owned(c.uniqueName),
    built: n?.built ?? 0,
    resource,
    building: n?.building ?? 0,
    readyAt: n && wanted > 0 && n.times.length >= n.building ? n.times[wanted - 1] : null,
    price: traded ? m.price(name) : null,
    ducats: traded ? (c.ducats ?? null) : null,
    tradable: traded,
    blueprint,
  };
}

/**
 * Components with the same name told apart: Wrath has two Blades (an Orion one and a Sirius one),
 * which become "Orion Blade" and "Sirius Blade" from their paths, or "Blade 1" and "Blade 2".
 */
export function distinctComponents(components: Component[]): Component[] {
  const count = new Map<string, number>();
  for (const c of components) count.set(c.name, (count.get(c.name) ?? 0) + 1);
  if (![...count.values()].some((n) => n > 1)) return components;
  const seen = new Map<string, number>();
  const word = (c: Component) => {
    const last = c.uniqueName.split("/").pop() ?? "";
    const stem = last.replace(/(Blueprint|Component)$/, "").replace(new RegExp(`${c.name.replace(/\s+/g, "")}$`), "");
    return stem.match(/^[A-Z][a-z]+/)?.[0] ?? null;
  };
  const words = new Map<Component, string | null>(components.map((c) => [c, count.get(c.name)! > 1 ? word(c) : null]));
  return components.map((c) => {
    if (count.get(c.name)! < 2) return c;
    const n = (seen.get(c.name) ?? 0) + 1;
    seen.set(c.name, n);
    const w = words.get(c);
    // A word that tells this one apart from its namesakes, else a number.
    const unique = w && components.filter((x) => x.name === c.name && words.get(x) === w).length === 1;
    return { ...c, name: unique ? `${w} ${c.name}` : `${c.name} ${n}` };
  });
}

/** Copies in hand: built and claimed. Not the ones still in the Foundry, nor a modular part (a chamber, a MOA's model) not put together yet. */
export function inHand(m: Model, unique: string): number {
  const mod = m.modular(unique);
  return mod && mod.family.assemble != null ? mod.built : Math.max(0, m.owned(unique) - m.building(unique));
}

/** An infested companion caught, not revived and not mastered: what's left before it can be ranked. Null for anything else. */
export function reviveNext(m: Model, item: CatalogItem): { step: "revive"; tag: string; how: string; brief: string } | null {
  if (m.isMastered(item.uniqueName) || m.owned(item.uniqueName) > 0 || capturedCount(m, item.name) <= 0) return null;
  return { step: "revive", tag: "Captured · revive it", how: `You've captured one: ${REVIVE_WITH_SON}.`, brief: "Revive it with Son in the Necralisk, with a Mutagen and an Antigen." };
}

export function collectionItem(m: Model, item: CatalogItem): CollectionItem {
  const parts = distinctComponents(item.components ?? []).map((c) => partState(m, item, c));
  // Blueprint first, then parts, then resources, as the game lists them.
  parts.sort((a, b) => Number(a.resource) - Number(b.resource) || Number(b.label === "Blueprint") - Number(a.label === "Blueprint"));
  const isPrime = item.isPrime === true || / Prime$/.test(item.name);
  const building = m.building(item.uniqueName) > 0;
  // Held built, not counting the one in the foundry: that one shows as Building. A modular part
  // you hold (a chamber, a MOA's model) isn't the gear until it's put together.
  const mod = m.modular(item.uniqueName);
  const owned = inHand(m, item.uniqueName) > 0;
  const partBuilt = !!mod && mod.family.assemble != null && (mod.loose > 0 || mod.built > 0);
  const pieces = parts.filter((p) => !p.resource);
  const buildable = !owned && !building && !partBuilt && pieces.length > 0 && pieces.every(covered);
  const plan = buildable && m.recipes ? buildPlan(m, item, m.recipes) : null;
  const groups = groupsOf(item);
  const next = modularNext(mod, m.isMastered(item.uniqueName)) ?? reviveNext(m, item);
  return {
    unique: item.uniqueName,
    name: item.name,
    group: groups[0] ?? "other",
    groups: groups.length ? groups : ["other"],
    category: item.category,
    // The catalog files Kubrows, Kavats and the like as "Pets": Mastery calls them companions.
    // Modular parts say what they are of what ("Kitgun chamber", not "Pistol" or "Misc").
    type: modularType(item.uniqueName) ?? (item.type === "Pets" ? "Companion" : item.type === "Plexus" ? "Railjack Plexus" : item.type) ?? item.category,
    image: item.imageName ?? m.imageOf(item.name),
    owned,
    mastered: m.isMastered(item.uniqueName),
    building,
    isPrime,
    vaulted: isPrime ? primeVaulted(m, item) : item.vaulted === true,
    resurgence: isPrime && primeAvailability(m, item) === "resurgence",
    unobtainable: UNOBTAINABLE.has(item.name),
    masteryReq: item.masteryReq ?? 0,
    points: masteryPoints(item),
    parts,
    buildable,
    waiting: buildable ? waitingParts(parts) : [],
    short: plan ? plan.short.map((r) => r.name) : partBuilt ? [] : parts.filter((p) => p.resource && p.have < p.required).map((p) => p.label),
    tier: plan?.tier ?? null,
    setPrice: isPrime ? m.price(`${item.name} Set`) : null,
    wiki: item.wikiaUrl ?? null,
    step: next?.step ?? null,
    stepTag: next?.tag ?? null,
    stepHow: next?.how ?? null,
    stepBrief: next?.brief ?? null,
    partBuilt,
  };
}

/**
 * What the item's details say beside a part or resource. While the item itself is in the Foundry,
 * what it took is spent: any copies still held are left over, and are named as in hand.
 */
export function partWords(c: Pick<CollectionItem, "owned" | "mastered" | "partBuilt" | "building">, p: PartState, now = Date.now()): string {
  const n = p.have.toLocaleString("en");
  const done = c.owned || c.mastered || c.partBuilt;
  if (c.building && !done) return p.have > 0 ? `${n} in hand` : p.resource ? "Used" : "In the build";
  if (!done && waitsForFoundry(p)) return `${p.readyAt == null ? "In your Foundry" : p.readyAt <= now ? "Built: claim it" : "Building now"}${p.have ? `, ${n} in hand` : ""}`;
  if (p.resource) return `${n} held · ${p.required} needed`;
  if (p.have >= p.required) return `${!p.blueprint && !done && p.built < p.required ? "Blueprint in hand" : "In hand"}${p.have > p.required ? ` (${p.have})` : ""}`;
  if (c.partBuilt) return "Used";
  if (done) return p.have ? `${n} held` : "None held";
  return `Missing${p.required > 1 ? ` ${p.required - p.have - p.building} of ${p.required}` : ""}${p.building ? `, ${p.building} in your Foundry` : ""}`;
}

/** Every masterable item MyOrbiter knows, by name. */
export function collection(m: Model): CollectionItem[] {
  const out: CollectionItem[] = [];
  for (const item of m.catalogByUnique.values()) {
    // Not `excludeFromCodex`: the hound weapons (Akaten, Batoten, Lacerten) carry it but give
    // mastery all the same, as Mastery counts them. Orion's second suit is dropped as NO_MASTERY.
    if (!inCodex(item)) continue;
    out.push(collectionItem(m, item));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
