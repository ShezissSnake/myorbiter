// One pass over the bundle that builds every lookup the views need.

import { imprintCounts, type ImprintRaw } from "./imprints";
import type { ReadKind } from "./readKinds";
import type { RecipeData } from "./buildPlan";
import { familyOf, GILDED, MOTE, MOTE_HELD_AS, partOfBlueprint, type ModularHave } from "./modular";
import type { PriceIs } from "./dailyPrice";
import type { GearCopy } from "./notNeeded";
import type { SavedBuild } from "./builds/uses";
import { BARO, FIXED_SELLERS, relicKind, type RelicKind } from "./relicKinds";
import type {
  Bundle,
  CatalogItem,
  Component,
  InventoryRow,
  Live,
  RelicEntry,
  RelicReward,
} from "./types";

export const REFINEMENTS = ["Intact", "Exceptional", "Flawless", "Radiant"] as const;
export type Refinement = (typeof REFINEMENTS)[number];
export const ERAS = ["Lith", "Meso", "Neo", "Axi", "Requiem", "Vanguard"] as const;
/**
 * "Lith|Meso|…|Vanguard": every era in ERAS, for a pattern that reads one off a name. Each place
 * that does builds its own pattern from it (its own anchors and case), so a new era goes into
 * ERAS once and every one of them knows it.
 */
export const ERA_ALT = ERAS.join("|");
const ERA_FIRST = new RegExp(`^(${ERA_ALT})\\s`, "i");
/** The era a name starts with ("Axi A1 Relic", "vanguard c1 radiant" → "Axi", "Vanguard"), as ERAS spells it; null when it starts with none. */
export function eraOfName(name: string): string | null {
  const m = ERA_FIRST.exec(typeof name === "string" ? name.trim() : "");
  return m ? (ERAS.find((e) => e.toLowerCase() === m[1].toLowerCase()) ?? null) : null;
}
/**
 * A relic's base name as trades and listings write it ("Axi A22", "Vanguard C1", "Requiem IV",
 * "Requiem Eterna"): an era and a code, or a named Requiem relic.
 */
export const RELIC_BASE = new RegExp(`^(?:${ERA_ALT}) (?:[A-Z]+\\d+|[IVX]+)$|^Requiem [A-Z][a-z]+$`);
/** A traded item's name is a relic's: "… Relic", or a base name alone (Stats' profit by type). */
export const isRelicTradeName = (name: string): boolean => / Relic$/.test(name) || RELIC_BASE.test(name);
const RELIC_NAME = new RegExp(`^(${ERA_ALT}) [A-Z]\\d+\\b`);
/** A relic's era from its name, as written ("Axi A1 Relic" → "Axi"), for its icon; null for any other name. */
export const relicEraOf = (name: string | null | undefined): string | null => RELIC_NAME.exec(name ?? "")?.[1] ?? null;
/**
 * The era of the fissures a relic opens in, from its name or era ("Axi A1", "Vanguard C1"): its own,
 * but Axi for a Vanguard one. Those are Axi relics by the game's path (T4) and the wiki, and no
 * fissure is Vanguard's. For fissures only: the relic keeps its own name and era everywhere else.
 */
export const fissureEra = (relic: string): string => {
  const era = relic.split(" ")[0];
  return era === "Vanguard" ? "Axi" : era;
};
/** A relic's path says its era by its tier: `/Projections/T4VoidProjection…` is Axi. */
export const TIER_ERA: Record<string, string> = { T1: "Lith", T2: "Meso", T3: "Neo", T4: "Axi", T5: "Requiem" };
/**
 * The era a relic's path names, or null when it has no tier (or one the game doesn't have). The
 * Vanguard relics' paths name their era after the tier (`/T4VanguardVault…`).
 */
export const eraOfPath = (path: string): string | null =>
  /\/T\d+Vanguard/.test(path) ? "Vanguard" : (TIER_ERA[path.match(/\/(T\d)VoidProjection/)?.[1] ?? ""] ?? null);
/** Eras with a picture of their own (`Relic<Era><letter>.png`); Vanguard has none. */
const PICTURED_ERAS: readonly string[] = ["Lith", "Meso", "Neo", "Axi", "Requiem"];

const RARITY_CHANCE: Record<string, [string, number][]> = {
  Intact: [["Common", 25.33], ["Uncommon", 11], ["Rare", 2]],
  Exceptional: [["Common", 23.33], ["Uncommon", 13], ["Rare", 4]],
  Flawless: [["Common", 20], ["Uncommon", 17], ["Rare", 6]],
  Radiant: [["Common", 16.67], ["Uncommon", 20], ["Rare", 10]],
};

/**
 * A relic reward's rarity, read from its chance at that refinement. The relic data files commons
 * as "Uncommon" (25.33% at Intact), so the label it gives can't be trusted; a chance that matches
 * no tier (two rewards merged into one, an odd relic) keeps the label it came with.
 */
/**
 * Relics have one picture per era and refinement, not one each: any name that is a relic ("Lith
 * A13", "Neo V8 Radiant", "Axi C12 Relic", "Requiem Eterna Intact") gets its era's, intact unless
 * it names another refinement. The game files call Requiem relics "Immortal". An era with no
 * picture (Vanguard) gets none: the caller shows its fallback icon.
 */
const REFINEMENT_LETTER: Record<string, string> = { Exceptional: "A", Flawless: "B", Radiant: "C", Intact: "D" };
const RELIC_IMAGE_NAME = new RegExp(`^(${ERA_ALT}) \\S+(?: (Intact|Exceptional|Flawless|Radiant))?(?: Relic)?$`, "i");
export function relicImage(name: string): string | null {
  const m = name.match(RELIC_IMAGE_NAME);
  if (!m) return null;
  const era = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  if (!PICTURED_ERAS.includes(era)) return null;
  const ref = m[2] ? m[2][0].toUpperCase() + m[2].slice(1).toLowerCase() : "Intact";
  return `Relic${era === "Requiem" ? "Immortal" : era}${REFINEMENT_LETTER[ref]}.png`;
}

export function relicRewardRarity(refinement: string, chance: number | null | undefined, given: string | null | undefined): string {
  const tiers = RARITY_CHANCE[refinement];
  if (tiers && chance != null) for (const [rarity, c] of tiers) if (Math.abs(chance - c) < 0.05) return rarity;
  return given ?? "";
}

/** Founders and other items nobody can get any more. Hidden from the mastery to-do by default. */
export const UNOBTAINABLE = new Set(["Excalibur Prime", "Skana Prime", "Lato Prime"]);

export interface PrimePart {
  fullName: string; // the trade name, e.g. "Rhino Prime Chassis Blueprint"
  componentUnique: string;
  parentUnique: string;
  parentName: string;
  required: number;
  ducats: number;
}

export interface RelicSource {
  base: string; // "Axi R1"
  rarity: string;
  chanceIntact: number;
  chanceRadiant: number;
  /** Its group's kind (relicKinds.ts): farmable, vendor, resurgence or vaulted. */
  kind: RelicKind;
  /** Who sells it, when it is a vendor relic. */
  seller: string | null;
  /** No new copies but from Varzia, or none at all: resurgence or vaulted. */
  vaulted: boolean;
  resurgence: boolean;
  /** In Varzia's stock, whatever its kind (a farmable relic she also sells too). */
  varzia: boolean;
}

export interface RelicGroup {
  base: string;
  era: string;
  /** What kind of relic it is now (relicKinds.ts): farmable, vendor, resurgence or vaulted. */
  kind: RelicKind;
  /** Who sells it, when it is a vendor relic: a fixed seller, or Baro Ki'Teer while he stocks it. */
  seller: string | null;
  /** No new copies but from Varzia, or none at all: resurgence or vaulted. A vendor relic isn't. */
  vaulted: boolean;
  /** In Varzia's stock and in no drop table (a farmable relic she also sells is farmable). */
  resurgence: boolean;
  /** In Varzia's stock, whatever its kind: what her filters and "Varzia has it" go by. */
  varzia: boolean;
  byRefinement: Partial<Record<Refinement, RelicEntry>>;
}

export interface Model {
  observedAt: Date | null;
  /** The kinds of item the read behind this has under a quarter left of since the one before (readKinds.ts), set by App.svelte: what's held of them is unknown. Absent or null: none. */
  doubted?: ReadonlySet<ReadKind> | null;
  priceDate: string | null;
  /** TennoScope's price file has any item price: none (no file, an empty one) leaves every price blank. */
  hasPrices: boolean;
  catalogByUnique: Map<string, CatalogItem>;
  inventoryByBase: Map<string, InventoryRow[]>;
  mastered: Set<string>;
  primeParents: CatalogItem[];
  partsByParent: Map<string, PrimePart[]>;
  partByName: Map<string, PrimePart[]>;
  /** Inventory rows by item name, for things whose path differs from warframe.market's. */
  inventoryByName: Map<string, InventoryRow[]>;
  /** Every item name in the catalog: an item it knows that you don't hold is a known zero. */
  catalogNames: Set<string>;
  /** Tradable prime parts in your inventory, by trade name. */
  ownedPartQty: Map<string, number>;
  /** Prime parts being crafted in the foundry (no longer tradable, but no longer needed either). */
  craftingPartQty: Map<string, number>;
  /** Copies of a prime part you have toward building its item: held plus being crafted. */
  partHave(name: string): number;
  relicGroups: Map<string, RelicGroup>;
  relicByUnique: Map<string, RelicEntry>;
  /** Display name for an item or component path, store paths included. */
  nameOf(path: string): string;
  /** WFCD image file name for an item, part, mod, arcane or relic ("Axi A1"), if known. */
  imageOf(name: string): string | null;
  sourcesByReward: Map<string, RelicSource[]>;
  ownedRelicCount: Map<string, number>; // by base, all refinements
  price(name: string): number | null;
  priceMax(name: string): number | null;
  tradesPerDay(name: string): number | null;
  /**
   * Sales a day over every price file read (at most the last 30): TennoScope averages an item over
   * the files since its first sale in them only, so the files before it, with none, are counted in.
   */
  salesPace(name: string): number | null;
  /**
   * How many days' price files the trade counts come from, at the least: 0 without trade counts,
   * null when they carry no dates.
   */
  priceDays: number | null;
  /**
   * How many days' files there can be at the most: no more than the files read (the same one read
   * again counts there), nor than the days from the oldest last sale to the newest. priceDays stays
   * low for good when the files are read days apart, as a count goes 30 days after its last sale.
   * 0 and null as priceDays.
   */
  priceDaysAtMost: number | null;
  /** What an item's daily price is, as far as the file tells: see core/dailyPrice.ts. */
  priceIs(name: string): PriceIs;
  /** A relic's price on warframe.market: intact, or radiant when asked (null if unknown). */
  relicPrice(base: string, refinement?: string): number | null;
  /**
   * The day relicPrice's figure for it is of, when it came from TennoScope's price file: the file's
   * date, or for a price carried from an earlier file, that file's date. Null when the figure is
   * MyOrbiter's own read of what it sold for, when there is none, or when the file has no date.
   */
  relicPriceDate(base: string, refinement?: string): string | null;
  /** Copies you hold, counting one being built in the foundry (you'll have it once it's claimed). */
  owned(unique: string): number;
  /** Copies of an item being built in the foundry right now. */
  building(unique: string): number;
  /** How many of this recipe are building in the foundry right now. */
  inFoundry(recipe: string): number;
  /**
   * When the builds of an item (by its path) or of a recipe are done, soonest first, as TennoScope
   * read them; empty when it gave no times. Fewer than building()/inFoundry() say: some weren't read.
   */
  finishTimes(path: string): number[];
  isMastered(unique: string): boolean;
  inResurgence(unique: string): boolean;
  live: Live;
  /** Imprints you hold, by the breed's companion path ("" for a breed MyOrbiter couldn't read); null before TennoScope has passed any. */
  imprints: Map<string, number> | null;
  /** Every Foundry recipe, parts' own included (recipes.rs); null until read. */
  recipes: RecipeData | null;
  /** Each copy of your gear, as the patched TennoScope read it; null before it has. */
  gear: GearCopy[] | null;
  /** The gear list is from an earlier read than the inventory (gearIsOld): a copy may have been ranked, changed, traded or bought since. */
  gearOld: boolean;
  /** Whether the modular builds you have are known: the gear was read, with every build's parts. */
  buildsKnown: boolean;
  /**
   * Your copies of one item (by path), as the patched TennoScope read them: their Forma, feature
   * bits, slot polarities, archon shards and Helminth abilities (notNeeded.ts reads those). Empty
   * when you hold none, or before TennoScope has passed your gear.
   */
  gearOf(path: string): GearCopy[];
  /** The warframes you fed to the Helminth (their abilities are subsumed), by path; null before a patched TennoScope passed them. */
  consumedSuits: Set<string> | null;
  /**
   * A kitgun chamber, zaw strike, amp prism, MOA or hound model, Predasite or Vulpaphyla, or K-Drive
   * board: the parts you hold, those in the Foundry, the copies built from it and how many of those are gilded (modular.ts).
   * Null for anything else.
   */
  modular(unique: string): ModularHave | null;
  /**
   * warframe.market's mods and arcanes by game path (marketNamesOf): the rarity of one the catalog
   * doesn't list yet (its name is in the inventory already). Empty before the market list is read.
   */
  marketNames: ReadonlyMap<string, MarketName>;
  /** The builds saved on Builds, as far as they say which mods they use (builds/uses.ts): the copies they use are kept from sale. */
  savedBuilds: readonly SavedBuild[];
}

export function baseId(itemId: string): string {
  const i = itemId.indexOf("#");
  return i < 0 ? itemId : itemId.slice(0, i);
}

/** One piece of a set that isn't prime: a blueprint or part its recipe takes. */
export interface GearSetPart {
  unique: string;
  /** warframe.market's name for it: "Mandonel Barrel". */
  name: string;
  required: number;
}

/**
 * What warframe.market sells together as a set that isn't prime ("Mandonel Set", "Lato Vandal
 * Set", "Voidrig Set"): the blueprint and the parts the recipe takes, not its resources. Null for prime sets
 * (partsByParent has those) and for anything without parts.
 */
export function gearSetParts(m: Model, unique: string): GearSetPart[] | null {
  if (m.partsByParent.has(unique)) return null;
  const item = m.catalogByUnique.get(unique);
  // Necramechs and their arch-guns (Voidrig, Cortege) keep their parts under /Resources/Mechs/,
  // and warframe.market's set is those parts alone: the blueprint (Necraloid's) isn't in it.
  const mech = (item?.components ?? []).some((c) => c.uniqueName.includes("/Resources/Mechs/"));
  const parts = (item?.components ?? [])
    .filter((c) => (mech ? c.uniqueName.includes("/Resources/Mechs/") : c.uniqueName.includes("/Recipes/")))
    .map((c) => ({ unique: baseId(c.uniqueName), name: c.name.startsWith(item!.name) ? c.name : `${item!.name} ${c.name}`, required: c.itemCount ?? 1 }));
  return parts.length ? parts : null;
}

/**
 * Infested companions caught and not revived yet: the game holds a "Weakened" Predasite or
 * Vulpaphyla under the creature's own name, at a path under `/Deimos/WoundedInfested`. Mastery and
 * Recipes both go by this count.
 */
export function capturedCount(m: Model, name: string): number {
  return (m.inventoryByName.get(name) ?? []).reduce((n, r) => n + (r.quantity > 0 && r.item_id.includes("/Deimos/WoundedInfested") ? r.quantity : 0), 0);
}
/** What's left for a captured one. */
export const REVIVE_WITH_SON = "revive it with Son in the Necralisk (Revivification, with a Mutagen and an Antigen)";

/** How many of a thing you hold, every copy of it in your inventory. */
export function heldCount(m: Model, unique: string): number {
  return (m.inventoryByBase.get(unique) ?? []).reduce((n, r) => n + r.quantity, 0);
}

/**
 * Relics TennoScope only knows by their path show up under a name made from it ("T 4 Void
 * Projection Citrine Prime C Bronze"). Their real name comes from the relic list, which the drop
 * tables bring up to date (relicData.ts): "Axi C13 Intact". Mods and arcanes the catalog doesn't
 * list yet take warframe.market's name for their path (`marketNames`, marketNamesOf).
 */
export function withKnownNames(bundle: Bundle, marketNames: ReadonlyMap<string, MarketName> | null = null): Bundle {
  const relic = (r: InventoryRow) => r.category === "relic" && !splitRelicName(r.name);
  // By the path without its rank ("…AvatarSlideBoostMod#5").
  const known = (r: InventoryRow) => NAME_BY_PATH[r.item_id.split("#")[0]] ?? marketNameOf(bundle, marketNames, r);
  if (!bundle.inventory.some((r) => relic(r) || known(r))) return bundle;
  const byPath = new Map(bundle.relics.map((r) => [r.uniqueName, r.name]));
  return {
    ...bundle,
    inventory: bundle.inventory.map((r) => {
      if (known(r)) return { ...r, name: known(r) };
      if (!relic(r)) return r;
      const name = byPath.get(r.item_id);
      return name && splitRelicName(name) ? { ...r, name } : r;
    }),
  };
}

/**
 * warframe.market's name and rarity for a mod or arcane, by its game path. A game update adds mods
 * and arcanes the catalog TennoScope carries doesn't list yet; TennoScope names those from their
 * path ("Weapon Tau Damage Mod" for Sensate Rounds, and for Sensate Shot too), so their prices,
 * trade rates and rarity, all looked up by name, would stay unknown until it does.
 */
export interface MarketName {
  name: string;
  /** As the catalog spells it ("Uncommon"); null when the market's tags don't say. */
  rarity: string | null;
}

const MARKET_RARITY: Record<string, string> = { common: "Common", uncommon: "Uncommon", rare: "Rare", legendary: "Legendary" };

/**
 * The market list's mods and arcanes by game path (their `gameRef`). Only those: a set or an
 * imprint shares its path with the frame or companion it builds, which keeps its own name.
 */
export function marketNamesOf(items: readonly { gameRef: string | null; name: string; tags: string[] | null }[]): Map<string, MarketName> {
  const out = new Map<string, MarketName>();
  for (const it of items) {
    const tags = it.tags ?? [];
    if (!it.gameRef || !it.name || tags.includes("set") || !(tags.includes("mod") || tags.includes("arcane_enhancement"))) continue;
    const rarity = tags.find((t) => t in MARKET_RARITY);
    out.set(it.gameRef, { name: it.name, rarity: rarity ? MARKET_RARITY[rarity] : null });
  }
  return out;
}

/** The catalog's paths, kept per catalog list (a sync keeps the list: backend.ts, bundleLoader). */
const catalogPaths = new WeakMap<object, Set<string>>();
function inCatalog(bundle: Bundle, path: string): boolean {
  let set = catalogPaths.get(bundle.catalog);
  if (!set) catalogPaths.set(bundle.catalog, (set = new Set(bundle.catalog.map((c) => c?.uniqueName))));
  return set.has(path);
}

/** warframe.market's name for a mod or arcane the catalog doesn't list (rivens aside), if it lists it. */
function marketNameOf(bundle: Bundle, marketNames: ReadonlyMap<string, MarketName> | null, r: InventoryRow): string | undefined {
  if (!marketNames?.size || (r.category !== "mod" && r.category !== "arcane")) return undefined;
  const path = r.item_id.split("#")[0];
  if (path.includes("/Randomized/") || inCatalog(bundle, path)) return undefined;
  return marketNames.get(path)?.name;
}

/**
 * Items the catalog doesn't carry, so TennoScope names them from their path: the Zid-An arcanes
 * ("Ultimate Invisibilty" is Zid-An Sek-Eel), a few mods ("Avatar Slide Boost Mod" is Maglev).
 * Names as warframe.market lists them by path.
 */
export const NAME_BY_PATH: Record<string, string> = {
  "/Lotus/Upgrades/CosmeticEnhancers/Antiques/UltimateInvisibilty": "Zid-An Sek-Eel",
  "/Lotus/Upgrades/CosmeticEnhancers/Antiques/StatusChanceOnUltimateHit": "Zid-An Asheir",
  "/Lotus/Upgrades/CosmeticEnhancers/Antiques/HeatStatusProcOnUltimateKill": "Zid-An Uskos",
  "/Lotus/Upgrades/CosmeticEnhancers/Antiques/AmmoEfficencyDuringUltimate": "Zid-An Haras",
  "/Lotus/Upgrades/CosmeticEnhancers/Antiques/VoidSlingsOverguardStrip": "Zid-An Osbok",
  // Mods the catalog has only as their Beginner versions.
  "/Lotus/Upgrades/Mods/Warframe/AvatarSlideBoostMod": "Maglev",
  "/Lotus/Upgrades/Mods/Warframe/AvatarPowerToHealthOnDeathMod": "Quick Thinking",
  "/Lotus/Weapons/Tenno/Melee/MeleeTrees/StaffCmbOneMeleeTree": "Clashing Forest",
  "/Lotus/Types/Sentinels/SentinelPrecepts/LocateCreatures": "Scan Aquatic Lifeforms",
};

export function splitRelicName(name: string): { base: string; refinement: Refinement } | null {
  // A read with a nameless row: no relic to split (withKnownNames may still name it by its path).
  if (typeof name !== "string") return null;
  const parts = name.trim().split(/\s+/);
  const last = parts[parts.length - 1];
  if (parts.length < 3) return null;
  // Requiem Eterna can't be refined: the game calls it "Requiem Eterna Relic". It's an intact one.
  if (last === "Relic") return { base: parts.slice(0, -1).join(" "), refinement: "Intact" };
  if (!REFINEMENTS.includes(last as Refinement)) return null;
  return { base: parts.slice(0, -1).join(" "), refinement: last as Refinement };
}

const BLUEPRINT_SUFFIXED = new Set(["Neuroptics", "Chassis", "Systems", "Harness", "Wings"]);

/** Builds the name a part is traded and listed under from its parent and component name. */
export function partFullName(parent: CatalogItem, comp: Component): string {
  if (comp.name === "Blueprint") return `${parent.name} Blueprint`;
  // Necramech parts come named already ("Bonewidow Capsule").
  if (comp.name.startsWith(`${parent.name} `)) return comp.name;
  if (
    (parent.category === "Warframes" || parent.category === "Archwing") &&
    BLUEPRINT_SUFFIXED.has(comp.name)
  ) {
    return `${parent.name} ${comp.name} Blueprint`;
  }
  return `${parent.name} ${comp.name}`;
}

/** Varzia's stock uses StoreItems paths; strip that and a relic's refinement suffix. */
export function normaliseStoreUnique(unique: string): string {
  return unique.replace("/Lotus/StoreItems/", "/Lotus/").replace(/(Bronze|Silver|Gold|Platinum)$/, "");
}

/**
 * `foundry`: builds waiting in your foundry, by recipe path, as TennoScope last read them (null
 * when it hasn't this run). A part being crafted counts toward building its item (not as a part
 * you could trade); an item being built counts as owned.
 */
/**
 * Relic prices by refinement, read from warframe.market's sales (TennoScope's daily prices mostly
 * have the intact one only): by relic ("Axi A1"), then by refinement in its words ("radiant").
 * `how` marks prices taken as the middle sale (older reads averaged them, and are read again).
 */
export type RelicMarket = Record<string, { at: number; prices: Record<string, number>; how?: "median" }>;

/**
 * Things that give mastery but aren't in the catalog TennoScope carries (WFCD files them as parts,
 * not masterable): amp prisms (mastery goes by the prism, once the amp is gilded), the Infested
 * kitgun chambers, and the Plexus (Railjack: 200 a rank to 30). Added unless the catalog has them.
 */
export const EXTRA_MASTERABLE: CatalogItem[] = [
  {"uniqueName": "/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingBarrel", "name": "Mote Amp", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartA", "name": "Raplak Prism", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartB", "name": "Shwaak Prism", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartC", "name": "Granmu Prism", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set2/Barrel/SentAmpSet2BarrelPartA", "name": "Rahn Prism", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Corpus/OperatorAmplifiers/Set1/Barrel/CorpAmpSet1BarrelPartA", "name": "Cantic Prism", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Corpus/OperatorAmplifiers/Set1/Barrel/CorpAmpSet1BarrelPartB", "name": "Lega Prism", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Corpus/OperatorAmplifiers/Set1/Barrel/CorpAmpSet1BarrelPartC", "name": "Klamora Prism", "category": "Misc", "type": "Amp", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Infested/Pistols/InfKitGun/Barrels/InfBarrelEgg/InfModularBarrelEggPart", "name": "Sporelacer", "category": "Misc", "type": "Kitgun Component", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Weapons/Infested/Pistols/InfKitGun/Barrels/InfBarrelBeam/InfModularBarrelBeamPart", "name": "Vermisplicer", "category": "Misc", "type": "Kitgun Component", "masterable": true, "tradable": false},
  {"uniqueName": "/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness", "name": "Plexus", "category": "Misc", "type": "Plexus", "masterable": true, "tradable": false}
];
/**
 * The Railjack's Plexus. The game lists it (with its XP) once you have one, but with no count: being
 * listed at all means you have one, on every page that asks what you own.
 */
export const PLEXUS = "/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness";
/** Held as something else: the game gives the Mote Amp as a built training amp. */
const HELD_AS: Record<string, string> = { [MOTE]: MOTE_HELD_AS };
/** The Plexus is mastered at rank 30: 200 a rank, so 1,000 × 30² affinity. */
const PLEXUS_MASTERED_XP = 900_000;

/** Categories the catalog TennoScope carries has wrong (WFCD and the wiki agree on these). */
const CATEGORY_NOW: Record<string, string> = { "/Lotus/Weapons/Tenno/Archwing/Melee/PrimeCorufell/PrimeCorufellScytheWeapon": "Melee" };

/**
 * Ducat values the game changed since the catalog TennoScope carries was made (the game's own
 * export, primeSellingPrice): the Boar and Fang Prime Blueprints went from 15 to 25 in Hotfix 45.0.5
 * (17 December 2026).
 */
const DUCATS_NOW: Record<string, number> = { "Nami Skyla Prime Blade": 65, "Boar Prime Blueprint": 25, "Fang Prime Blueprint": 25 };

/**
 * Items WFCD files under a stand-in picture, by name, with their own picture in WFCD's image set.
 * Forma is filed under GenericComponent.png, the generic component picture, in which the Forma is
 * drawn squeezed to about three fifths of its width; WFCD's Forma.png shows it as it is (a Forma
 * Blueprint and a "2X Forma Blueprint" stack show it too, through imageOf).
 */
const OWN_PICTURE: Record<string, string> = { Forma: "Forma.png" };

/**
 * Catalog entries marked masterable that give no mastery of their own: Sirius & Orion's second son
 * (the pair counts once, under Sirius & Orion), and the second Grimoire the game keeps for the
 * Doppelganger (only the Tenno one counts). Left in, they'd sit on Mastery as never finished.
 */
export const NO_MASTERY = new Set(["/Lotus/Powersuits/SiriusOrion/OrionSuit", "/Lotus/Weapons/Tenno/Grimoire/TnDoppelgangerGrimoire"]);

interface CatalogPart {
  /** The catalog as the views read it: the extra masterables added, known mistakes fixed. */
  catalog: CatalogItem[];
  catalogByUnique: Map<string, CatalogItem>;
  primeParents: CatalogItem[];
  partsByParent: Map<string, PrimePart[]>;
  partByName: Map<string, PrimePart[]>;
  partByComponentUnique: Map<string, string>;
  /** Every item's own blueprint, primes and non-primes alike: blueprint path to the item's. */
  mainBlueprint: Map<string, string>;
  /** Each path's name: the items', then their prime parts' trade names. */
  nameByUnique: Map<string, string>;
  catalogNames: Set<string>;
  /** Image file names by name: each item's, then its parts' (the first of a name wins). */
  imageByName: Map<string, string>;
}

/**
 * The parts of a model worked out from a catalog alone, kept per catalog (a model never changes
 * what it's given). The length guards against a catalog grown in place.
 */
const catalogParts = new WeakMap<readonly CatalogItem[], { length: number; part: CatalogPart }>();
function catalogPart(raw: CatalogItem[]): CatalogPart {
  const hit = catalogParts.get(raw);
  if (hit && hit.length === raw.length) return hit.part;
  // Some items list the same component twice (Akbronco Prime: two Bronco Prime, one each); merge
  // them so it reads as one component needed twice.
  const known = new Set(raw.map((c) => c.uniqueName));
  const extra = new Map(EXTRA_MASTERABLE.map((x) => [x.uniqueName, x]));
  const catalog = [...raw, ...EXTRA_MASTERABLE.filter((x) => !known.has(x.uniqueName))].map((item) => {
    // A component without a name or path (a damaged catalog) can't be counted or named: left out,
    // rather than failing the whole collection.
    if (item.components?.some((c) => typeof c?.name !== "string" || typeof c?.uniqueName !== "string")) {
      item = { ...item, components: item.components.filter((c) => typeof c?.name === "string" && typeof c?.uniqueName === "string") };
    }
    if (item.masterable && NO_MASTERY.has(item.uniqueName)) item = { ...item, masterable: false };
    // The catalog has it (myorbiter-data keeps the prisms and Infested chambers now), but calls it
    // not masterable in an older read, and the Mote Amp "Mote Prism": the game's word wins.
    const x = extra.get(item.uniqueName);
    if (x && (!item.masterable || item.name !== x.name)) item = { ...item, masterable: true, name: x.name };
    const fixed = CATEGORY_NOW[item.uniqueName];
    if (fixed && item.category !== fixed) item = { ...item, category: fixed, type: fixed };
    // A few melee weapons come typed as rifles in the catalog (Venato, Prova, Ruvox…).
    if (item.category === "Melee" && /^(Rifle|Pistol|Shotgun)$/.test(item.type ?? "")) item = { ...item, type: "Melee" };
    // Ducat values that changed since the catalog was made.
    if (item.components?.some((c) => DUCATS_NOW[partFullName(item, c)] != null)) {
      item = { ...item, components: item.components.map((c) => (DUCATS_NOW[partFullName(item, c)] != null ? { ...c, ducats: DUCATS_NOW[partFullName(item, c)] } : c)) };
    }
    const comps = item.components;
    if (!comps || new Set(comps.map((c) => c.uniqueName)).size === comps.length) return item;
    const merged = new Map<string, Component>();
    for (const c of comps) {
      const prev = merged.get(c.uniqueName);
      merged.set(c.uniqueName, prev ? { ...prev, itemCount: (prev.itemCount ?? 1) + (c.itemCount ?? 1) } : { ...c });
    }
    return { ...item, components: [...merged.values()] };
  });

  const catalogByUnique = new Map<string, CatalogItem>();
  for (const item of catalog) catalogByUnique.set(item.uniqueName, item);

  // Prime parts: components that carry a ducat value.
  const primeParents: CatalogItem[] = [];
  const partsByParent = new Map<string, PrimePart[]>();
  const partByName = new Map<string, PrimePart[]>();
  const partByComponentUnique = new Map<string, string>();
  for (const item of catalog) {
    const parts: PrimePart[] = [];
    for (const comp of item.components ?? []) {
      if (comp.ducats == null || comp.tradable === false) continue;
      const part: PrimePart = {
        fullName: partFullName(item, comp),
        componentUnique: comp.uniqueName,
        parentUnique: item.uniqueName,
        parentName: item.name,
        required: comp.itemCount ?? 1,
        ducats: comp.ducats,
      };
      part.ducats = DUCATS_NOW[part.fullName] ?? part.ducats;
      parts.push(part);
      const same = partByName.get(part.fullName);
      if (same) same.push(part);
      else partByName.set(part.fullName, [part]);
      partByComponentUnique.set(comp.uniqueName, part.fullName);
    }
    if (parts.length) {
      primeParents.push(item);
      partsByParent.set(item.uniqueName, parts);
    }
  }

  const mainBlueprint = new Map<string, string>();
  for (const item of catalog) {
    for (const c of item.components ?? []) if (c.name === "Blueprint") mainBlueprint.set(c.uniqueName, item.uniqueName);
  }

  const nameByUnique = new Map<string, string>();
  for (const item of catalog) nameByUnique.set(item.uniqueName, item.name);
  for (const [u, name] of partByComponentUnique) nameByUnique.set(u, name);

  const imageByName = new Map<string, string>();
  for (const item of catalog) {
    if (item.imageName && !imageByName.has(item.name)) imageByName.set(item.name, item.imageName);
    for (const comp of item.components ?? []) {
      if (!comp.imageName) continue;
      const full = partFullName(item, comp);
      if (!imageByName.has(full)) imageByName.set(full, comp.imageName);
    }
  }

  const part: CatalogPart = { catalog, catalogByUnique, primeParents, partsByParent, partByName, partByComponentUnique, mainBlueprint, nameByUnique, catalogNames: new Set(catalog.map((c) => c.name)), imageByName };
  catalogParts.set(raw, { length: raw.length, part });
  return part;
}

interface RelicPart {
  /** The relic list with each reward once per relic. */
  relics: RelicEntry[];
  relicByUnique: Map<string, RelicEntry>;
  /** A relic's picture by its "Era Code" (the first relic of a code wins). */
  imageByBase: Map<string, string>;
  /** Groups and rewards' relics, by Varzia's and then Baro's stock they were worked out with (relicGroupsOf). */
  groups: WeakMap<object, WeakMap<object, { relicGroups: Map<string, RelicGroup>; sourcesByReward: Map<string, RelicSource[]> }>>;
}

/** The parts of a model worked out from the relic list alone, kept per list (as catalogPart). */
const relicParts = new WeakMap<readonly RelicEntry[], { length: number; part: RelicPart }>();
function relicPart(raw: RelicEntry[]): RelicPart {
  const hit = relicParts.get(raw);
  if (hit && hit.length === raw.length) return hit.part;
  // Some relic entries list a reward twice ("2X Forma Blueprint" in Meso D1); merge them so every
  // reward name appears once per relic, with the chances added up.
  const relics = raw.map((r) => {
    const merged = new Map<string, RelicReward>();
    for (const rw of r.rewards) {
      const prev = merged.get(rw.name);
      merged.set(rw.name, prev ? { ...prev, chance: (prev.chance ?? 0) + (rw.chance ?? 0) } : { ...rw });
    }
    return merged.size === r.rewards.length ? r : { ...r, rewards: [...merged.values()] };
  });
  const relicByUnique = new Map<string, RelicEntry>();
  for (const relic of relics) relicByUnique.set(relic.uniqueName, relic);
  const imageByBase = new Map<string, string>();
  for (const relic of relics) {
    const split = splitRelicName(relic.name);
    if (split && relic.imageName && !imageByBase.has(split.base)) imageByBase.set(split.base, relic.imageName);
  }
  const part: RelicPart = { relics, relicByUnique, imageByBase, groups: new WeakMap() };
  relicParts.set(raw, { length: raw.length, part });
  return part;
}

/** No Varzia or Baro stock read: the key relicGroupsOf keeps that case under. */
const NO_STOCK = {};
/**
 * Relics grouped by "Era Code" with their kind (relicKinds.ts), and each reward's relics. Kept per
 * relic list and per stock (Varzia's, Baro's): the worldstate keeps each as one object until it
 * changes (modelLive.ts). `fromBaro`: whether a relic (by its path or its "Era Code") is in Baro's stock.
 */
function relicGroupsOf(rel: RelicPart, resurgence: object | null, inResurgence: (unique: string) => boolean, baro: object | null, fromBaro: (unique: string, base: string) => boolean) {
  let byBaro = rel.groups.get(resurgence ?? NO_STOCK);
  if (!byBaro) rel.groups.set(resurgence ?? NO_STOCK, (byBaro = new WeakMap()));
  const hit = byBaro.get(baro ?? NO_STOCK);
  if (hit) return hit;
  const relicGroups = new Map<string, RelicGroup>();
  for (const relic of rel.relics) {
    const split = splitRelicName(relic.name);
    if (!split) continue;
    let group = relicGroups.get(split.base);
    if (!group) {
      group = {
        base: split.base,
        era: split.base.split(" ")[0],
        kind: "farmable",
        seller: null,
        vaulted: false,
        resurgence: false,
        varzia: false,
        byRefinement: {},
      };
      relicGroups.set(split.base, group);
    }
    group.byRefinement[split.refinement] = relic;
    if (split.refinement === "Intact") {
      // In a drop table: farmable, whoever else sells it. Else a seller, Varzia, or vaulted.
      const inTables = relic.vaulted !== true;
      const seller = inTables ? null : (FIXED_SELLERS[split.base] ?? (fromBaro(relic.uniqueName, split.base) ? BARO : null));
      group.varzia = inResurgence(relic.uniqueName);
      group.kind = relicKind(inTables, seller, group.varzia);
      group.seller = group.kind === "vendor" ? seller : null;
      group.vaulted = group.kind === "vaulted" || group.kind === "resurgence";
      group.resurgence = group.kind === "resurgence";
    }
  }

  const sourcesByReward = new Map<string, RelicSource[]>();
  for (const group of relicGroups.values()) {
    const intact = group.byRefinement.Intact;
    if (!intact) continue;
    const radiant = group.byRefinement.Radiant;
    for (const reward of intact.rewards) {
      const rad = radiant?.rewards.find((r) => r.name === reward.name);
      const src: RelicSource = {
        base: group.base,
        rarity: relicRewardRarity("Intact", reward.chance, reward.rarity),
        chanceIntact: reward.chance ?? 0,
        chanceRadiant: rad?.chance ?? reward.chance ?? 0,
        kind: group.kind,
        seller: group.seller,
        vaulted: group.vaulted,
        resurgence: group.resurgence,
        varzia: group.varzia,
      };
      const list = sourcesByReward.get(reward.name);
      if (list) list.push(src);
      else sourcesByReward.set(reward.name, [src]);
    }
  }
  const out = { relicGroups, sourcesByReward };
  byBaro.set(baro ?? NO_STOCK, out);
  return out;
}

/**
 * Whether the saved gear list is from before the inventory read shown, or from a read not known.
 * The two come apart: the inventory from TennoScope's folder, the gear with its report, which leaves
 * it out when MyOrbiter can't read it and may not have come yet. Times in unix seconds.
 */
export const gearIsOld = (gear: readonly GearCopy[] | null, gearAt: number | null, inventoryAt: number | null): boolean => gear != null && inventoryAt != null && (gearAt == null || gearAt < inventoryAt);

/** No item data: a catalog with nothing but what MyOrbiter adds to every one (EXTRA_MASTERABLE). */
export const noItemData = (m: Pick<Model, "catalogByUnique">): boolean => {
  for (const u of m.catalogByUnique.keys()) if (!EXTRA_PATHS.has(u)) return false;
  return true;
};
const EXTRA_PATHS: ReadonlySet<string> = new Set(EXTRA_MASTERABLE.map((x) => x.uniqueName));

export function buildModel(bundle: Bundle, live: Live = { fissures: null, resurgence: null, resurgenceExpiry: null }, foundry: Record<string, number> | null = null, relicMarket: RelicMarket | null = null, imprints: ImprintRaw[] | null = null, recipes: RecipeData | null = null, gear: GearCopy[] | null = null, consumedSuits: string[] | null = null, marketNames: ReadonlyMap<string, MarketName> | null = null, savedBuilds: readonly SavedBuild[] = [], foundryReady: readonly [string, number][] | null = null, gearOld = false): Model {
  // A row without a path, or still without a name once the known ones are filled in (a damaged
  // read), is left out rather than breaking every page.
  const whole = (ok: (r: InventoryRow) => boolean) => (b: Bundle): Bundle => (b.inventory.every(ok) ? b : { ...b, inventory: b.inventory.filter(ok) });
  bundle = whole((r) => typeof r.name === "string")(withKnownNames(whole((r) => !!r && typeof r.item_id === "string")(bundle), marketNames));
  // The catalog and the relic list are most of the data and change only with a new game update:
  // the desktop app keeps them across syncs (backend.ts, bundleLoader), so what's worked out from
  // them alone is kept per list (catalogPart, relicPart) and a sync redoes only the inventory's part.
  const cat = catalogPart(bundle.catalog);
  const rel = relicPart(bundle.relics);
  bundle = { ...bundle, catalog: cat.catalog, relics: rel.relics };

  const { catalogByUnique, primeParents, partsByParent, partByName, partByComponentUnique, mainBlueprint } = cat;

  const inventoryByBase = new Map<string, InventoryRow[]>();
  const mastered = new Set<string>();
  for (const row of bundle.inventory) {
    const b = baseId(row.item_id);
    const list = inventoryByBase.get(b);
    if (list) list.push(row);
    else inventoryByBase.set(b, [row]);
    if (row.mastered) mastered.add(b);
  }
  /** Items being built in the foundry (filled in below, once the parts are known). */
  const building = new Map<string, number>();
  const held = (unique: string) => (inventoryByBase.get(unique) ?? []).reduce((n, r) => n + r.quantity, 0);

  // Modular builds, by the part their mastery goes by: a primary or a secondary kitgun both by its
  // chamber, a Predasite by its subspecies (held under its own path), the Mote Amp as the training amp.
  const copies = Array.isArray(gear) ? gear.filter((g) => g && typeof g.type === "string") : null;
  // A build whose parts MyOrbiter couldn't read may be of any chamber, strike or model.
  const buildsKnown = copies != null && !copies.some((g) => g.odd && Array.isArray(g.m) && !g.m.length);
  const copiesByType = new Map<string, GearCopy[]>();
  for (const g of copies ?? []) {
    const list = copiesByType.get(g.type);
    if (list) list.push(g);
    else copiesByType.set(g.type, [g]);
  }
  const builds = new Map<string, { built: number; gilded: number; sections: string[] }>();
  for (const g of copies ?? []) {
    const parts = Array.isArray(g.m) && g.m.length ? g.m : [g.type === MOTE_HELD_AS ? MOTE : g.type];
    for (const p of parts) {
      if (typeof p !== "string" || !familyOf(p)) continue;
      const b = builds.get(p) ?? { built: 0, gilded: 0, sections: [] };
      b.built++;
      if ((g.f & GILDED) !== 0) b.gilded++;
      if (g.s && !b.sections.includes(g.s)) b.sections.push(g.s);
      builds.set(p, b);
    }
    // The Plexus has one copy, ranked like a frame: mastered at 30.
    if (g.type === PLEXUS && (g.x ?? 0) >= PLEXUS_MASTERED_XP) mastered.add(PLEXUS);
  }
  const modular = (unique: string): ModularHave | null => {
    const family = familyOf(unique);
    if (!family) return null;
    const b = builds.get(unique);
    // Held whole (a revived Predasite, the training amp) or only as parts (the rest: built
    // kitguns, zaws, amps, MOAs, hounds and K-Drives aren't in the inventory TennoScope stores).
    const whole = family.assemble == null;
    const inArsenal = whole ? held(HELD_AS[unique] ?? unique) : 0;
    return {
      family,
      loose: whole ? 0 : held(unique),
      building: whole ? 0 : (building.get(unique) ?? 0),
      built: Math.max(inArsenal, b?.built ?? 0),
      gilded: b?.gilded ?? 0,
      known: buildsKnown,
      sections: b?.sections ?? [],
    };
  };
  const owned = (unique: string) => {
    // A kitgun chamber, zaw strike, amp prism, MOA or hound model or K-Drive board: the part you
    // hold and the builds made from it (the inventory only has the part). Either way you have it,
    // for everything that asks whether there's more to collect; Foundry and Mastery tell the two
    // apart (modular()).
    const family = familyOf(unique);
    if (family && family.assemble != null) return held(unique) + (builds.get(unique)?.built ?? 0) + (building.get(unique) ?? 0);
    const n = held(unique) + (HELD_AS[unique] ? held(HELD_AS[unique]) : 0) + (building.get(unique) ?? 0);
    return n === 0 && unique === PLEXUS && inventoryByBase.has(PLEXUS) ? 1 : n;
  };

  // Only entries with a path (loadLive keeps no other): one odd entry doesn't stop the collection.
  const resurgence = new Set<string>(
    (Array.isArray(live.resurgence) ? live.resurgence : []).filter((v) => typeof v?.uniqueName === "string").map((v) => normaliseStoreUnique(v.uniqueName)),
  );
  const inResurgence = (unique: string) => resurgence.has(normaliseStoreUnique(unique));
  // Baro's stock while he is here, by path (as Varzia's) and by relic name ("Neo O1 Relic").
  const baroStock = Array.isArray(live.baro?.inventory) ? live.baro.inventory.filter((v) => typeof v?.uniqueName === "string") : [];
  const baroPaths = new Set(baroStock.map((v) => normaliseStoreUnique(v.uniqueName)));
  const baroBases = new Set(baroStock.map((v) => (typeof v.item === "string" ? splitRelicName(v.item)?.base : undefined)).filter((b): b is string => !!b));
  const fromBaro = (unique: string, base: string) => baroPaths.has(normaliseStoreUnique(unique)) || baroBases.has(base);

  // Owned parts. TennoScope stores warframe part blueprints under a different path than the
  // catalog's component, so fall back to the name when the path does not match.
  const ownedPartQty = new Map<string, number>();
  const builtPartQty = new Map<string, number>();
  for (const row of bundle.inventory) {
    if (row.category !== "prime_part" && row.category !== "blueprint") continue;
    const name = partByComponentUnique.get(baseId(row.item_id)) ?? (partByName.has(row.name) ? row.name : null);
    if (!name || row.quantity <= 0) continue;
    // A part already built from its blueprint (…SystemsComponent, "Valkyr Prime Systems") can't be
    // traded: it counts toward building the item, not toward selling.
    if (/Component$/.test(baseId(row.item_id)) && !/Blueprint$/.test(row.name)) {
      builtPartQty.set(name, (builtPartQty.get(name) ?? 0) + row.quantity);
      continue;
    }
    ownedPartQty.set(name, (ownedPartQty.get(name) ?? 0) + row.quantity);
  }

  // The foundry. Building the item itself (its main blueprint) means you'll own it: its parts are
  // no longer needed. Crafting a part from its blueprint (…ChassisBlueprint → …ChassisComponent)
  // means you'll hold that part.
  const foundryRecipes = new Map<string, number>();
  const craftingPartQty = new Map<string, number>();
  for (const [path, count] of Object.entries(foundry ?? {})) {
    if (!(count > 0)) continue;
    const recipe = baseId(path);
    foundryRecipes.set(recipe, (foundryRecipes.get(recipe) ?? 0) + count);
    const parent = mainBlueprint.get(recipe) ?? partOfBlueprint(recipe);
    if (parent) {
      building.set(parent, (building.get(parent) ?? 0) + count);
      continue;
    }
    const part = partByComponentUnique.get(recipe) ?? partByComponentUnique.get(recipe.replace(/Blueprint$/, "Component"));
    if (part) craftingPartQty.set(part, (craftingPartQty.get(part) ?? 0) + count);
  }

  // When each is done, under its recipe and under the item it builds.
  const finish = new Map<string, number[]>();
  for (const [path, at] of foundryReady ?? []) {
    if (typeof path !== "string" || !Number.isFinite(at)) continue;
    const recipe = baseId(path);
    const parent = mainBlueprint.get(recipe) ?? partOfBlueprint(recipe);
    for (const k of parent ? [recipe, parent] : [recipe]) finish.set(k, [...(finish.get(k) ?? []), at].sort((a, b) => a - b));
  }

  // Relics, grouped by "Era Code", and each reward's relics: kept with the relic list while Varzia's
  // stock is the same.
  const { relicGroups, sourcesByReward } = relicGroupsOf(rel, live.resurgence ?? null, inResurgence, live.baro ?? null, fromBaro);

  // Names by path: the catalog's (its parts by their trade names), then the inventory's for the rest.
  const heldName = new Map<string, string>();
  for (const row of bundle.inventory) {
    const b = baseId(row.item_id);
    if (!cat.nameByUnique.has(b) && !heldName.has(b)) heldName.set(b, row.name);
  }
  const nameOf = (path: string) => {
    const u = path.replace("/Lotus/StoreItems/", "/Lotus/");
    const known = cat.nameByUnique.get(u) ?? heldName.get(u);
    if (known) return known;
    // Not in the trimmed catalog (Forma, resources): make the last path segment readable.
    const last = u.split("/").pop() ?? u;
    return last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  };

  // Rows you hold, by name.
  const inventoryByName = new Map<string, InventoryRow[]>();
  for (const row of bundle.inventory) {
    if (row.quantity <= 0) continue;
    const list = inventoryByName.get(row.name);
    if (list) list.push(row);
    else inventoryByName.set(row.name, [row]);
  }
  const catalogNames = cat.catalogNames;

  // Image file names by display name. Inventory names win: they are what the game shows. Then the
  // catalog's (items, then their parts), then a relic's by its "Era Code".
  const heldImage = new Map<string, string>();
  for (const row of bundle.inventory) if (row.image_name) heldImage.set(row.name, row.image_name);
  // A prime's main blueprint is filed under the generic blueprint picture, which the image set
  // doesn't have: show the item it builds instead.
  const own = (name: string) => {
    const f = heldImage.get(name) ?? cat.imageByName.get(name) ?? rel.imageByBase.get(name);
    return f && f !== "blueprint.png" ? f : undefined;
  };
  const imageOf = (name: string): string | null => {
    // A stack ("2X Forma Blueprint") looks like one of it.
    const one = name.replace(/^\d+\s*X\s+/i, "");
    const base = one.replace(/ Blueprint$/, "");
    // An item's own picture first, before anything the inventory, catalog or relics file it under.
    return OWN_PICTURE[one] ?? OWN_PICTURE[base] ?? own(one) ?? own(base) ?? relicImage(one);
  };

  const relicByUnique = rel.relicByUnique;

  const ownedRelicCount = new Map<string, number>();
  for (const row of bundle.inventory) {
    if (row.category !== "relic") continue;
    const split = splitRelicName(row.name);
    if (!split || row.quantity <= 0) continue;
    ownedRelicCount.set(split.base, (ownedRelicCount.get(split.base) ?? 0) + row.quantity);
  }

  const p = bundle.prices ?? {};
  // The market's spelling can differ in case from the game's ("Zid-an Sek-eel"), so a name that
  // doesn't match exactly is looked up without case.
  const lowered = new Map<object, Map<string, string>>();
  const lookup = <T>(table: Record<string, T> | undefined, name: string): T | undefined => {
    if (!table) return undefined;
    if (name in table) return table[name];
    let low = lowered.get(table);
    if (!low) lowered.set(table, (low = new Map(Object.keys(table).map((k) => [k.toLowerCase(), k]))));
    const key = low.get(name.toLowerCase());
    return key == null ? undefined : table[key];
  };
  const price = (name: string) => lookup(p.prices, name) ?? null;
  const priceMax = (name: string) => lookup(p.max_rank_prices, name) ?? null;
  const tradesPerDay = (name: string) => {
    const t = lookup(p.trade_rate, name);
    return t ? t[0] : null;
  };
  // A trade count is [sales a day, the files that average covers, the last file that saw a sale].
  // The second is not days sold: it goes up by one with each download, sales or not, and with the
  // same file downloaded again.
  const counts = Object.values(p.trade_rate ?? {});
  const filesRead = counts.reduce((n, t) => Math.max(n, t[1]), 0);
  const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const saleDates = new Set(counts.map((t) => t[2]).filter(isDay));
  const priceDays = counts.length ? saleDates.size || null : 0;
  const saleTimes = [...saleDates].map((d) => Date.parse(`${d}T00:00:00Z`)).filter(Number.isFinite);
  const daysSpanned = saleTimes.length ? Math.round((saleTimes.reduce((a, b) => Math.max(a, b)) - saleTimes.reduce((a, b) => Math.min(a, b))) / 86_400_000) + 1 : 0;
  const priceDaysAtMost = priceDays ? Math.min(filesRead, daysSpanned) : priceDays;
  const salesPace = (name: string) => {
    const t = lookup(p.trade_rate, name);
    return t ? (t[0] * t[1]) / Math.max(1, filesRead) : null;
  };
  /** A sale price takes this many sales in the day (MIN_CLOSED_VOLUME in TennoScope's collection_prices.rs). */
  const SALES_FOR_A_PRICE = 3;
  const priceIs = (name: string): PriceIs => {
    if (/ Relic(?: \(\w+\))?$/.test(name)) return "sold";
    if (!saleDates.size || !isDay(p.dump_date)) return "either";
    const t = lookup(p.trade_rate, name);
    if (!t) return "asked";
    if (!isDay(t[2])) return "either";
    // Last sold in an earlier file, or counted over this one alone and too few for a sale price.
    return t[2] < p.dump_date || (t[1] === 1 && t[0] < SALES_FOR_A_PRICE) ? "asked" : "either";
  };
  /** A relic's price at a refinement (intact when none is named): what it sold for lately on warframe.market, else TennoScope's daily price. */
  const relicSold = (base: string, refinement?: string) => relicMarket?.[base]?.prices[(refinement ?? "Intact").toLowerCase()] ?? null;
  /** A relic's price from the price file, with the day it's of (a carried one: its own file's day). */
  const relicFromFile = (base: string, refinement?: string): { price: number; date: string | null } | null => {
    const key = refinement === "Radiant" ? `${base} Relic (Radiant)` : `${base} Relic`;
    if (refinement && refinement !== "Intact" && refinement !== "Radiant") return null;
    const today = p.prices?.[key];
    if (today != null) return { price: today, date: p.dump_date ?? null };
    const carried = p.carried_relic_prices?.[key];
    if (!carried) return null;
    // A carried price is as old as its own file; a date that isn't a day, or one later than the
    // file it's carried in, is no date to go by: then it is as old as that file, never newer.
    const from = carried[1];
    const day = typeof from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(from) && Number.isFinite(Date.parse(`${from}T00:00:00Z`)) && (!p.dump_date || from <= p.dump_date) ? from : null;
    return { price: carried[0], date: day ?? p.dump_date ?? null };
  };
  const relicPrice = (base: string, refinement?: string) => relicSold(base, refinement) ?? relicFromFile(base, refinement)?.price ?? null;

  return {
    observedAt: bundle.observed_at ? new Date(bundle.observed_at * 1000) : null,
    priceDate: p.dump_date ?? null,
    hasPrices: !!p.prices && Object.keys(p.prices).length > 0,
    catalogByUnique,
    inventoryByBase,
    mastered,
    primeParents,
    partsByParent,
    partByName,
    ownedPartQty,
    relicGroups,
    relicByUnique,
    nameOf,
    imageOf,
    inventoryByName,
    catalogNames,
    sourcesByReward,
    ownedRelicCount,
    price,
    priceMax,
    salesPace,
    priceDays,
    priceDaysAtMost,
    priceIs,
    tradesPerDay,
    relicPrice,
    relicPriceDate: (base: string, refinement?: string) => (relicSold(base, refinement) != null ? null : (relicFromFile(base, refinement)?.date ?? null)),
    owned,
    craftingPartQty,
    building: (unique) => building.get(unique) ?? 0,
    partHave: (name) => (ownedPartQty.get(name) ?? 0) + (builtPartQty.get(name) ?? 0) + (craftingPartQty.get(name) ?? 0),
    inFoundry: (recipe) => foundryRecipes.get(baseId(recipe)) ?? 0,
    finishTimes: (path) => finish.get(baseId(path)) ?? [],
    isMastered: (u) => mastered.has(u),
    inResurgence,
    live,
    imprints: imprints ? imprintCounts(imprints, (path) => catalogByUnique.has(path)) : null,
    recipes,
    gear: copies,
    gearOld: copies != null && gearOld,
    buildsKnown,
    gearOf: (path) => copiesByType.get(path) ?? [],
    consumedSuits: Array.isArray(consumedSuits) ? new Set(consumedSuits.filter((s) => typeof s === "string")) : null,
    modular,
    marketNames: marketNames ?? new Map(),
    savedBuilds,
  };
}
