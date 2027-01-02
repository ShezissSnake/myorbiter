// Gear the game lets players trade already built, and whether a copy of it was ever used. The wiki's
// Trading page (read 2026-12-25): only gear bought ready-made (Baro's, the relay syndicates') is
// traded whole, and only while "unaltered by any Affinity, Forma, Lens, or Orokin Catalysts". A
// lens goes only on fully levelled gear (the wiki's Focus Lens page), so affinity or Forma tells of
// it too.
import research from "../data/acquisition.json";
import { gearKindOf, usesReactor } from "./builds/gear";
import type { MarketItem } from "./market";
import { baseId, heldCount, type Model } from "./model";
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
  /** The part of a set these are copies of, by its name: "Prisma Shade". */
  of?: string;
  /** In a set, the part that runs out before these do, with none of it used: why no more sets go. */
  least?: { held: number; of: string };
}

type AnItem = Pick<MarketItem, "gameRef" | "name" | "tags">;

/**
 * The sets of gear traded whole that warframe.market lists beside what goes in them: its "Prisma
 * Shade Set", the sentinel and the weapon that comes with it. That was its only one (its item list,
 * read 2026-12-26), and the list doesn't say what is in a set. The set has the sentinel's path.
 */
const WHOLE_SETS: { path: string; name: string; parts: { path: string; name: string }[] }[] = [
  {
    path: "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit",
    name: "Prisma Shade Set",
    parts: [
      { path: "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit", name: "Prisma Shade" },
      { path: "/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol", name: "Prisma Burst Laser" },
    ],
  },
];
const isOne = (item: AnItem, of: { path: string; name: string }) => item.gameRef === of.path || item.name === of.name;
const wholeSet = (item: AnItem) => (item.tags?.includes("set") ? WHOLE_SETS.find((s) => isOne(item, s)) : undefined);

/**
 * The same sets by name alone, with their parts as a trade names them: what the reading of trades goes
 * by (trades.ts, sameSale.ts). It needs no inventory read.
 */
export const WHOLE_SET_PARTS: readonly { name: string; parts: { name: string; required: number }[] }[] = WHOLE_SETS.map((s) => ({ name: s.name, parts: s.parts.map((p) => ({ name: p.name, required: 1 })) }));

/**
 * Whether one of two names is such a set and the other a part of it: a sale of the one may be the
 * other's. Which parts the game's log names when a set is traded isn't known yet: one, or both.
 */
export function setAndPart(a: string, b: string): boolean {
  const [x, y] = [a.trim().toLowerCase(), b.trim().toLowerCase()];
  const holds = (set: string, part: string) => WHOLE_SET_PARTS.some((s) => s.name.toLowerCase() === set && s.parts.some((p) => p.name.toLowerCase() === part));
  return holds(x, y) || holds(y, x);
}

/** Whether a name is such a set's. */
export const isWholeSet = (name: string) => WHOLE_SET_PARTS.some((s) => s.name.toLowerCase() === name.trim().toLowerCase());
/** Whether a name is such a set's or a part's of one. */
export const ofWholeSet = (name: string) => isWholeSet(name) || WHOLE_SET_PARTS.some((s) => setAndPart(s.name, name));

/** The part of a set of gear traded whole that an item sold by itself is, by its name: the Prisma Shade in its set. Null when that set doesn't hand it over. */
export const wholeSetPart = (set: AnItem, item: AnItem): string | null => (notGear(item) ? null : (wholeSet(set)?.parts.find((p) => isOne(item, p))?.name ?? null));

/** A market item that is never gear traded built, whatever it is of. */
function notGear(item: Pick<MarketItem, "tags">): boolean {
  return !!item.tags?.some((t) => t === "set" || t === "blueprint" || t === "imprint" || t === "mod");
}

/**
 * The copies held of a market item that is gear traded built, or null for anything else (a
 * blueprint, gear built from parts) and with none held; of a set of such gear, usedInSet. Copies the
 * gear read doesn't list can't be told; when it lists more than are held, any of them may be the one
 * that went.
 */
export function usedOf(m: Model, item: AnItem): UsedHeld | null {
  if (item.tags?.includes("set")) return usedInSet(m, item);
  if (notGear(item)) return null;
  const at = item.gameRef ? (m.inventoryByBase.get(item.gameRef) ?? []) : [];
  const rows = at.length ? at : (m.inventoryByName.get(item.name) ?? []);
  const held = rows.reduce((n, r) => n + r.quantity, 0);
  const path = held > 0 ? baseId(rows[0].item_id) : "";
  const cat = m.catalogByUnique.get(path);
  return cat?.masterable && tradedBuilt(cat) ? usedAt(m, path, held, cat) : null;
}

function usedAt(m: Model, path: string, held: number, cat: CatalogItem): UsedHeld {
  const copies = m.gearOf(path);
  const gone = Math.max(0, copies.length - held);
  const count = (is: boolean) => Math.max(0, copies.filter((c) => neverUsed(c) === is).length - gone);
  const used = count(false);
  return { held, used, untold: held - used - count(true), doubler: doublerOf(cat), alone: soldAlone(cat) };
}

/** The copies held of each part of a set in WHOLE_SETS, none held too; null for any other item. */
function wholeSetHeld(m: Model, item: AnItem): (UsedHeld & { of: string })[] | null {
  const set = wholeSet(item);
  if (!set) return null;
  return set.parts.map((p) => {
    const at = m.inventoryByBase.get(p.path) ?? [];
    const rows = at.length ? at : (m.inventoryByName.get(p.name) ?? []);
    const held = rows.reduce((n, r) => n + r.quantity, 0);
    const path = held > 0 ? baseId(rows[0].item_id) : p.path;
    const cat = m.catalogByUnique.get(path) ?? byPath({ gameRef: p.path, name: p.name, tags: [] })!;
    return { ...usedAt(m, path, held, cat), of: p.name };
  });
}

/**
 * The part of a set of gear traded whole that isn't held while another part of it is, by its name:
 * the set can't be handed over, and it doesn't look sold. Null for any other item, with every part
 * held or none (the set may have been sold), and with no inventory read.
 */
export function missingPart(m: Model, item: AnItem): string | null {
  if (!m.observedAt && m.inventoryByBase.size === 0) return null;
  const parts = wholeSetHeld(m, item);
  return parts?.some((u) => u.held > 0) ? (parts.find((u) => u.held === 0)?.of ?? null) : null;
}

/**
 * What a listing's row says when the copies it sells are up twice, by themselves and in a set of gear
 * traded whole, and there are too few for both: "You can hand over 1 Prisma Shade, but 2 are listed:
 * 1 on its own and 1 in your Prisma Shade Set". `listed`: your sell listings, hidden ones too, as the
 * last check counts them. Null when there are enough, for any other item, and with no inventory read.
 */
export function twiceListed(m: Model, item: AnItem, listed: readonly { item: AnItem; quantity: number }[]): string | null {
  if (!m.observedAt && m.inventoryByBase.size === 0) return null;
  const copies = (is: (x: AnItem) => boolean) => listed.reduce((n, l) => n + (is(l.item) ? l.quantity : 0), 0);
  for (const s of WHOLE_SETS) {
    const set: AnItem = { gameRef: s.path, name: s.name, tags: ["set"] };
    const own = wholeSet(item) === s ? null : wholeSetPart(set, item);
    if (wholeSet(item) !== s && !own) continue;
    const inSets = copies((x) => wholeSet(x) === s);
    for (const u of wholeSetHeld(m, set)!) {
      if (own && u.of !== own) continue;
      const alone = copies((x) => wholeSetPart(set, x) === u.of);
      const free = Math.max(0, unused(u));
      if (alone && inSets && alone + inSets > free) return `You can hand over ${free || "no"} ${u.of}, but ${alone + inSets} are listed: ${alone} on ${alone === 1 ? "its" : "their"} own and ${inSets} in your ${s.name}`;
    }
  }
  return null;
}

/**
 * The part that lets the fewest sets go. Where two let as many: one with used copies first, then the
 * one with the fewest copies not surely used, the one listings of its own hold back least.
 */
const fewest = <T extends UsedHeld>(parts: readonly T[], free: (u: T) => number): T => [...parts].sort((a, b) => free(a) - free(b) || Number(b.used > 0) - Number(a.used > 0) || unused(a) - unused(b))[0];
const unused = (u: UsedHeld) => u.held - u.used;

/**
 * A part of a set of gear traded whole with copies the read can't tell used or not: `sure` sets go
 * before one of those copies is needed, and `line` says what to check past that.
 */
export interface UntoldPart {
  sure: number;
  line: string;
}

/**
 * How many sets of gear traded whole the copies held make, and why no more: the part that runs out
 * first, once `taken` copies of a part (by its name) are up in listings of their own. `listed`: the
 * parts, by name, that let no more sets go than that one and have such copies: those listings hold
 * the sets back as well. `untold`: the parts with copies that can't be told used or not, which count
 * as free, as they do by themselves. Null for any other item, and with no inventory read.
 */
export function wholeSetsFree(m: Model, item: AnItem, taken: (part: string) => number = () => 0): { free: number; why: string; listed: string[]; untold: UntoldPart[] } | null {
  if (!m.observedAt && m.inventoryByBase.size === 0) return null;
  const parts = wholeSetHeld(m, item);
  if (!parts) return null;
  const free = (u: UsedHeld & { of: string }) => unused(u) - taken(u.of);
  const least = fewest(parts, free);
  const untold = parts.filter((u) => u.untold).map((u) => ({ sure: free(u) - u.untold, line: untoldWords(u) }));
  const listed = parts.filter((u) => free(u) === free(least) && taken(u.of) > 0).map((u) => u.of);
  return { free: free(least), why: least.used ? usedWhy(least) : `you hold ${partHeld(least)}`, listed, untold };
}

/**
 * The same as usedOf for a set of gear traded built (a sentinel and its weapon): the copies held of a
 * part of it that was used, the one that lets the fewest sets go first. `least` is the part that lets
 * fewer go still, none of it used: it is what the sets are counted by (wholeSetsFree). Null while no
 * copy is surely used, and for any other set, which is the parts its gear is built from (a Prime's
 * too while the item data has no parts of it). A set that is itself such gear, under the gear's own
 * path, is that gear's copies (ownSetHeld).
 */
function usedInSet(m: Model, item: AnItem): UsedHeld | null {
  const whole = wholeSetHeld(m, item);
  if (whole) {
    const used = whole.filter((u) => u.used);
    if (!used.length) return null;
    const named = fewest(used, unused);
    const least = fewest(whole, unused);
    return unused(least) < unused(named) ? { ...named, least: { held: least.held, of: least.of } } : named;
  }
  const u = ownSetHeld(m, item);
  return u?.used ? u : null;
}

/**
 * The copies held of a set that is itself gear traded built, under the gear's own path and with no
 * parts in the item data, by the gear's name. Null for any other set (a Prime's, one built from
 * parts) and with none held.
 */
function ownSetHeld(m: Model, item: AnItem): (UsedHeld & { of: string }) | null {
  const path = item.gameRef ?? "";
  const cat = m.catalogByUnique.get(path);
  if (item.tags?.includes("prime") || !cat?.masterable || !tradedBuilt(cat)) return null;
  const held = heldCount(m, path);
  return held > 0 ? { ...usedAt(m, path, held, cat), of: cat.name } : null;
}

/**
 * What to check before such a set goes up while the read can't tell whether a copy held of it was
 * used: untoldLine's sentence, with the gear named. It is said of any quantity, as nothing counts
 * which copies its sets take (wholeSetsFree does for a set in WHOLE_SETS, in its `untold`). Null
 * with every copy told, for a set in WHOLE_SETS and for any other item.
 */
export function ownSetUntold(m: Model, item: AnItem): string | null {
  if (!item.tags?.includes("set") || wholeSet(item)) return null;
  const u = ownSetHeld(m, item);
  return u?.untold ? untoldWords(u) : null;
}

const onlyUnused = (u: Pick<UsedHeld, "doubler" | "alone">) => `only a never-used copy (no affinity, Forma or ${u.doubler}) ${u.alone ? "can be traded" : "may be tradable"}`;

const ofSet = (u: UsedHeld) => (u.of ? `${u.held === 1 ? "" : " copies of"} ${u.of}` : "");
/** "1 Prisma Shade", "2 copies of Prisma Shade", "no Prisma Shade". */
const partHeld = (u: { held: number; of: string }) => (u.held === 0 ? `no ${u.of}` : u.held === 1 ? `1 ${u.of}` : `${u.held} copies of ${u.of}`);

/** Why used copies can't go: "the one you hold was used, and only a never-used copy (…) can be traded"; in a set, "the Prisma Shade you hold was …", or the part of it that runs out first. */
export const usedWhy = (u: UsedHeld) =>
  u.least ? `you hold ${partHeld(u.least)}` : `${u.used < u.held ? `${u.used} of the ${u.held}${ofSet(u)} you hold ${u.used === 1 ? "was" : "were"}` : u.held === 1 ? `the ${u.of ?? "one"} you hold was` : `the ${u.held}${ofSet(u)} you hold were`} used, and ${onlyUnused(u)}`;

/** "MyOrbiter can't tell whether it was used: … check in game before listing."; of a part of a set, "whether the Prisma Shade you hold was used". */
const untoldWords = (u: UsedHeld) =>
  `MyOrbiter can't tell whether ${u.held === 1 ? (u.of ? `the ${u.of} you hold was` : "it was") : `${u.untold} of the ${u.held}${ofSet(u)} you hold ${u.untold === 1 ? "was" : "were"}`} used: ${onlyUnused(u)}, so check in game before listing.`;

/** What to check before `free` copies, those not surely used, go up: `quantity` of them asked for. Null when nothing needs it. */
export function untoldLine(u: UsedHeld, quantity: number, free: number): string | null {
  if (u.untold && quantity > free - u.untold) return untoldWords(u);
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
export const holdWords = (u: UsedHeld | null, free: number | null) => (u?.used ? `you hold ${u.least ? `${partHeld(u.least)}, and ` : ""}${u.held}${ofSet(u)} but ${u.held === 1 ? "it was" : `${u.used} ${u.used === 1 ? "was" : "were"}`} used` : `you hold ${free ?? "?"}`);

/**
 * What Home's list and the notification say of a listing for more than can be delivered, `free` of
 * them: what you hold, and what may have become of the rest. A set of gear traded whole with a part
 * of it gone, and none of what is left used, doesn't look sold: that part is named, as on Orders'
 * row (missingPart).
 */
export function shortWords(m: Model, item: AnItem, free: number | null): { holds: string; why: string } {
  const used = usedOf(m, item);
  const missing = used?.used ? null : missingPart(m, item);
  return missing ? { holds: `you hold no ${missing}`, why: "the set can't be handed over without it" } : { holds: holdWords(used, free), why: "sold in game, or used" };
}

/** After a count in New listing's search: copies used, or not known to be never used. */
export const usedTag = (u: UsedHeld | null): string => (!u ? "" : u.untold ? " · can't tell if used" : u.used ? ` · ${u.used === u.held ? "" : `${u.used} `}used` : "");
