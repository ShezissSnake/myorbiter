// Gear the game lets players trade already built, and whether a copy of it was ever used. The wiki's
// Trading page (read 2026-12-25): only gear bought ready-made (Baro's, the relay syndicates') is
// traded whole, and only while "unaltered by any Affinity, Forma, Lens, or Orokin Catalysts". A
// lens goes only on fully levelled gear (the wiki's Focus Lens page), so affinity or Forma tells of
// it too.
import research from "../data/acquisition.json";
import { gearKindOf, usesReactor } from "./builds/gear";
import type { MarketItem } from "./market";
import { baseId, type Model } from "./model";
import type { GearCopy } from "./notNeeded";
import type { CatalogItem } from "./types";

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

const RESEARCH = research as Record<string, { method: string; tradable: boolean }>;

/**
 * Whether this copy was never used, so the game still trades it: true or false when the read tells,
 * null when it can't. A TennoScope that passes no section (`s`) passed no affinity either, so a copy
 * without one may be ranked. Any other change (an Exilus Adapter, an Incarnon Genesis) isn't one the
 * trade rule names, so it isn't settled either way.
 */
export function neverUsed(c: GearCopy): boolean | null {
  if ((c.x ?? 0) > 0 || c.p > 0 || (c.f & FEATURE.DOUBLED) !== 0) return false;
  if (c.s == null || c.f !== 0) return null;
  return true;
}

/**
 * Whether a never-used copy is traded whole: gear the item data calls tradable with no parts to
 * build it from, or gear whose researched how-to-get has Baro selling it ready-made and players
 * trading it (the item data denies the Mara Detron, Zylok, Gotva Prime, Vastilok and Vericres, which
 * the wiki's Trading page lists as traded unranked).
 * Gear built from parts trades by its parts, never built.
 */
export function tradedBuilt(item: CatalogItem | undefined): boolean {
  if (!item || item.components?.length) return false;
  const r = Object.hasOwn(RESEARCH, item.name) ? RESEARCH[item.name] : undefined;
  return item.tradable === true || (r?.method === "baro" && r.tradable);
}

/**
 * Whether it is settled that players trade this gear by itself. Not for a companion's weapon: the
 * wiki's page on the Prisma Burst Laser says both that a never-used one is traded and that it comes
 * with its companion, and the Trading page doesn't list it.
 */
export const soldAlone = (item: CatalogItem): boolean => item.productCategory !== "SentinelWeapons";

/** The Orokin Catalyst or Reactor this gear takes. */
export function doublerOf(item: CatalogItem): string {
  const kind = gearKindOf(item);
  return kind && usesReactor(kind) ? "Orokin Reactor" : "Orokin Catalyst";
}

/** What is known of the copies held of gear traded built: how many, how many were surely used, and of how many that can't be told. */
export interface UsedHeld {
  held: number;
  used: number;
  untold: number;
  doubler: string;
  /** Whether it is settled that players trade it by itself (soldAlone). */
  alone: boolean;
}

/** A market item that is never gear traded built, whatever it is of. */
const notGear = (item: Pick<MarketItem, "tags">) => !!item.tags?.some((t) => t === "set" || t === "blueprint" || t === "imprint" || t === "mod");

/**
 * The copies held of a market item that is gear traded built, or null for anything else (a set, a
 * blueprint, gear built from parts) and with none held. Copies the gear read doesn't list can't be
 * told; when it lists more than are held, any of them may be the one that went.
 */
export function usedOf(m: Model, item: Pick<MarketItem, "gameRef" | "name" | "tags">): UsedHeld | null {
  if (notGear(item)) return null;
  const at = item.gameRef ? (m.inventoryByBase.get(item.gameRef) ?? []) : [];
  const rows = at.length ? at : (m.inventoryByName.get(item.name) ?? []);
  const held = rows.reduce((n, r) => n + r.quantity, 0);
  const path = held > 0 ? baseId(rows[0].item_id) : "";
  const cat = m.catalogByUnique.get(path);
  if (!cat?.masterable || !tradedBuilt(cat)) return null;
  const copies = m.gearOf(path);
  const gone = Math.max(0, copies.length - held);
  const count = (is: boolean) => Math.max(0, copies.filter((c) => neverUsed(c) === is).length - gone);
  const used = count(false);
  return { held, used, untold: held - used - count(true), doubler: doublerOf(cat), alone: soldAlone(cat) };
}

const onlyUnused = (u: Pick<UsedHeld, "doubler" | "alone">) => `only a never-used copy (no affinity, Forma or ${u.doubler}) ${u.alone ? "can be traded" : "may be tradable"}`;

/** Why used copies can't go: "the one you hold was used, and only a never-used copy (…) can be traded". */
export const usedWhy = (u: UsedHeld) =>
  `${u.used < u.held ? `${u.used} of the ${u.held} you hold ${u.used === 1 ? "was" : "were"}` : u.held === 1 ? "the one you hold was" : `the ${u.held} you hold were`} used, and ${onlyUnused(u)}`;

/** What to check before `free` copies, those not surely used, go up: `quantity` of them asked for. Null when nothing needs it. */
export function untoldLine(u: UsedHeld, quantity: number, free: number): string | null {
  if (u.untold && quantity > free - u.untold)
    return `MyOrbiter can't tell whether ${u.held === 1 ? "it was" : `${u.untold} of the ${u.held} you hold ${u.untold === 1 ? "was" : "were"}`} used: ${onlyUnused(u)}, so check in game before listing.`;
  return u.alone ? null : "Whether players can trade this by itself, without the companion it comes with, isn't settled: check in game before listing it.";
}

/**
 * Gear traded built, told by its path alone, for an item the item data doesn't have: every one where
 * TennoScope never ran, as on a console. warframe.market lists only what players trade, so a weapon or sentinel there
 * that is no set, part, blueprint or mod is one traded whole.
 */
function byPath(item: Pick<MarketItem, "gameRef" | "name" | "tags">): CatalogItem | undefined {
  const at = /^\/Lotus\/(?:Weapons|Types\/Sentinels\/(SentinelPowersuits|SentinelWeapons))\//.exec(item.gameRef ?? "");
  if (!at || item.tags?.includes("component")) return undefined;
  const productCategory = at[1] === "SentinelPowersuits" ? "Sentinels" : (at[1] ?? "");
  return { uniqueName: item.gameRef!, name: item.name, category: "", productCategory, masterable: true, tradable: true };
}

/** The same with no inventory read, when nothing is known of the copies: null for anything but gear traded built. */
export function unreadLine(m: Model, item: Pick<MarketItem, "gameRef" | "name" | "tags">): string | null {
  if (notGear(item)) return null;
  const cat = m.catalogByUnique.get(item.gameRef ?? "") ?? [...m.catalogByUnique.values()].find((c) => c.name === item.name) ?? byPath(item);
  if (!cat?.masterable || !tradedBuilt(cat)) return null;
  return `MyOrbiter can't tell whether yours was used: ${onlyUnused({ doubler: doublerOf(cat), alone: soldAlone(cat) })}, so check in game before listing.`;
}

/** "you hold 2", for a listing that can offer `free` of them; of used copies, that they were. */
export const holdWords = (u: UsedHeld | null, free: number | null) => (u?.used ? `you hold ${u.held} but ${u.held === 1 ? "it was" : `${u.used} ${u.used === 1 ? "was" : "were"}`} used` : `you hold ${free ?? "?"}`);

/** After a count in New listing's search: copies used, or not known to be never used. */
export const usedTag = (u: UsedHeld | null): string => (!u ? "" : u.untold ? " · can't tell if used" : u.used ? ` · ${u.used === u.held ? "" : `${u.used} `}used` : "");
