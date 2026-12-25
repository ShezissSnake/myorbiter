// Gear the game lets players trade already built, and whether a copy of it was ever used. The wiki's
// Trading page (read 2026-12-25): only gear bought ready-made (Baro's, the relay syndicates') is
// traded whole, and only while "unaltered by any Affinity, Forma, Lens, or Orokin Catalysts". A
// lens goes only on fully levelled gear (the wiki's Focus Lens page), so affinity or Forma tells of
// it too.
import research from "../data/acquisition.json";
import { FEATURE, type GearCopy } from "./notNeeded";
import type { CatalogItem } from "./types";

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
