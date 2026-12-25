// A read of the inventory that has lost most or all of a kind of item. After a game update
// TennoScope can stop understanding one section of the game's answer (every relic, every Prime
// part): the read still comes in, without what that section held, and "none in the read" is then not
// "none held". What each read held of every kind is remembered, counts alone; a kind that held many
// and has under a quarter left is doubted until a later read says the same (as core/drops.ts does
// for the drop log). A big sale can look like that too: it only waits for the next read.
//
// While a kind is doubted, what the player holds of anything counted from it is unknown, not none:
// heldFor (market.ts) says so, the Sell spares plan leaves its listings alone (bulk.ts), and nothing
// of it goes up by itself (listGuard.ts).
import type { MarketItem } from "./market";
import { baseId, type Model } from "./model";
import type { InventoryRow } from "./types";

/**
 * The kinds a read is counted by, no wider than the sections the game's answer comes in: mods apart
 * from arcanes, and their ranked copies from the rest; Prime parts apart from ordinary ones, and
 * blueprints from the parts that come built; weapons by slot, `weapon` for those with none of the
 * three (Archwing, companion and modular ones, one the catalog doesn't list).
 */
export const READ_KINDS = ["relic", "primeBlueprint", "blueprint", "primePart", "part", "mod", "rankedMod", "arcane", "rankedArcane", "ayatan", "resource", "frame", "melee", "primary", "secondary", "weapon", "companion", "imprint"] as const;
export type ReadKind = (typeof READ_KINDS)[number];
export type KindCounts = Partial<Record<ReadKind, number>>;

const KIND_WORDS: Record<ReadKind, string> = {
  relic: "relics",
  primeBlueprint: "Prime blueprints",
  blueprint: "ordinary blueprints",
  primePart: "Prime parts",
  part: "ordinary parts",
  mod: "unranked mods",
  rankedMod: "ranked mods",
  arcane: "unranked arcanes",
  rankedArcane: "ranked arcanes",
  ayatan: "Ayatan sculptures",
  resource: "resources",
  frame: "warframes",
  melee: "melee weapons",
  primary: "primary weapons",
  secondary: "secondary weapons",
  weapon: "other weapons",
  companion: "companions",
  imprint: "imprints",
};

/**
 * Kinds that would go together: a few of each, all gone, are many. Without this an account with
 * three melee, three primary and three secondary weapons would have no kind that held many.
 */
const TOGETHER: readonly (readonly ReadKind[])[] = [["primeBlueprint", "blueprint"], ["primePart", "part"], ["mod", "arcane"], ["rankedMod", "rankedArcane"], ["melee", "primary", "secondary", "weapon"]];

/** What was held of each kind at the last read, kept in the saved game state. Counts alone. */
export interface ReadCounts {
  /** The last read taken in (unix ms); 0: none yet. */
  at: number;
  counts: KindCounts;
  /** The kinds that vanished and no later read has confirmed: what was held before, the read that first missed it, and how many have. */
  missing?: Partial<Record<ReadKind, { had: number; at: number; reads: number }>>;
}
export const emptyReadCounts = (): ReadCounts => ({ at: 0, counts: {} });

/** "Many": more than one trade can take (six items a side), so what one trade can empty is never doubted. */
export const MANY = 7;
/**
 * Vanished: under this share of what was held. Some copies can come in another section (an
 * unranked mod in a build), so a lost section can leave more than a few. A usual evening can go under
 * it as well (80 Prime parts traded for ducats down to 15): that waits for the next read, where a
 * lost section taken for a sale would take listings down.
 */
const LEFT_SHARE = 0.25;
/**
 * How many reads in a row must miss a kind before it's believed: the one that first did and a later
 * one. Imprints come with TennoScope's report, which can arrive after the inventory it goes with, so
 * the read after may still carry the same report: one more.
 */
const readsNeeded = (k: ReadKind) => (k === "imprint" ? 3 : 2);

const fewLeft = (had: number, now: number) => now < had * LEFT_SHARE;
const vanished = (had: number, now: number) => had >= MANY && fewLeft(had, now);

const SLOTS: Record<string, ReadKind> = { Melee: "melee", Primary: "primary", Secondary: "secondary" };

function kindOfRow(r: InventoryRow, m: Pick<Model, "catalogByUnique">): ReadKind {
  const path = baseId(r.item_id);
  if (r.category === "relic" || path.includes("/Projections/")) return "relic";
  if (r.category === "arcane") return (r.rank ?? 0) > 0 ? "rankedArcane" : "arcane";
  if (r.category === "mod") return (r.rank ?? 0) > 0 || /\/Randomized\/(?!Raw)/.test(path) ? "rankedMod" : "mod";
  if (path.includes("/FusionTreasures/")) return "ayatan";
  if (r.category === "prime_part" || r.category === "blueprint") {
    // By its own name too: TennoScope can file a Prime one it can't place as a plain blueprint.
    const prime = r.category === "prime_part" || /Prime[^/]*$/.test(path);
    return /Blueprint$/.test(path) ? (prime ? "primeBlueprint" : "blueprint") : prime ? "primePart" : "part";
  }
  if (r.category === "weapon") return SLOTS[m.catalogByUnique.get(path)?.category ?? ""] ?? "weapon";
  if (r.category === "frame" || r.category === "companion") return r.category;
  return "resource";
}

/** What the read behind `m` holds of each kind: copies, but for resources how many different ones (a player spends thousands of one). */
export function kindCounts(m: Pick<Model, "inventoryByBase" | "imprints" | "catalogByUnique">): KindCounts {
  const out: KindCounts = {};
  for (const k of READ_KINDS) if (k !== "imprint") out[k] = 0;
  for (const rows of m.inventoryByBase.values()) for (const r of rows) {
    if (!(r.quantity > 0)) continue;
    const k = kindOfRow(r, m);
    out[k]! += k === "resource" ? 1 : r.quantity;
  }
  // Not known before TennoScope has passed any: left out, not none.
  if (m.imprints) out.imprint = [...m.imprints.values()].reduce((a, b) => a + b, 0);
  return out;
}

/**
 * The record with a read taken in; the same object when nothing changed. A kind that held many and
 * has under a quarter left keeps its old count as `missing` until enough later reads miss it too; one
 * that is back is counted as usual. The same read seen again (the model rebuilt, MyOrbiter started
 * again) confirms nothing. A read older than the one before (the clock set back) starts the wait again.
 */
export function takeCounts(log: ReadCounts, now: KindCounts, at: number): ReadCounts {
  if (!log.at) return { at, counts: now };
  const again = at === log.at;
  const counts: KindCounts = { ...log.counts };
  const missing: NonNullable<ReadCounts["missing"]> = {};
  const hadOf = (k: ReadKind) => log.missing?.[k]?.had ?? log.counts[k] ?? 0;
  const sum = (ks: readonly ReadKind[], of: (k: ReadKind) => number) => ks.reduce((a, k) => a + of(k), 0);
  const together = new Set(TOGETHER.filter((ks) => vanished(sum(ks, hadOf), sum(ks, (k) => now[k] ?? 0))).flat());
  for (const k of READ_KINDS) {
    const n = now[k];
    const was = log.missing?.[k];
    if (n == null) {
      if (was) missing[k] = was;
      continue;
    }
    // The same read counted again: only the imprints, which come apart from it, can have changed. For
    // the rest a kind already doubted stays so, and others are counted as they are sorted now.
    if (again && k !== "imprint") {
      if (was) missing[k] = was;
      else counts[k] = n;
      continue;
    }
    const had = hadOf(k);
    if (!(vanished(had, n) || (together.has(k) && fewLeft(had, n)))) counts[k] = n;
    else if (!was) missing[k] = { had, at, reads: 1 };
    else if (at === was.at) missing[k] = was;
    else if (at < log.at) missing[k] = { had, at, reads: 1 };
    else if (again) missing[k] = was;
    else if (was.reads + 1 >= readsNeeded(k)) counts[k] = n;
    else missing[k] = { had, at: was.at, reads: was.reads + 1 };
    if (missing[k]) delete counts[k];
  }
  const next: ReadCounts = { at, counts, ...(Object.keys(missing).length ? { missing } : {}) };
  return sameCounts(log, next) ? log : next;
}
function sameCounts(a: ReadCounts, b: ReadCounts): boolean {
  if (a.at !== b.at) return false;
  return READ_KINDS.every((k) => {
    const x = a.missing?.[k], y = b.missing?.[k];
    return a.counts[k] === b.counts[k] && x?.had === y?.had && x?.at === y?.at && x?.reads === y?.reads;
  });
}

/** `takeCounts` for the read behind a model; the record as it was when nothing says when it was read. */
export const takeRead = (log: ReadCounts, m: Pick<Model, "observedAt" | "inventoryByBase" | "imprints" | "catalogByUnique">): ReadCounts => (m.observedAt ? takeCounts(log, kindCounts(m), +m.observedAt) : log);

/** The kinds doubted by a record, as `Model.doubted` holds them; null when none is. */
export function doubtedKinds(log: ReadCounts): ReadonlySet<ReadKind> | null {
  const kinds = READ_KINDS.filter((k) => log.missing?.[k]);
  return kinds.length ? new Set(kinds) : null;
}

/** The gear a mod can be installed in. */
const GEAR: readonly ReadKind[] = ["frame", "melee", "primary", "secondary", "weapon", "companion"];
const PARTS: readonly ReadKind[] = ["primePart", "part", "primeBlueprint", "blueprint", "resource", ...GEAR];
/**
 * The kinds a listing's count and its keep rules are worked out from: a set from its blueprint and
 * its parts, what's kept of them from the gear built already, a relic's from the parts it drops. Parts
 * and relics come in one section with the resources, which every account holds many of: a player with
 * a few parts is told by those. A mod's from the gear too: which copies are installed is read from
 * the builds on it, so a read without that gear counts them as loose, and spare.
 */
function countedFrom(it: Pick<MarketItem, "tags" | "name">): readonly ReadKind[] {
  const tags = it.tags ?? [];
  if (tags.includes("imprint")) return ["imprint"];
  if (tags.includes("relic")) return ["relic", ...PARTS];
  if (tags.includes("arcane_enhancement")) return ["arcane", "rankedArcane"];
  if (tags.includes("mod") || / \(Veiled\)$/.test(it.name)) return ["mod", "rankedMod", ...GEAR];
  if (tags.includes("ayatan_sculpture") || tags.includes("ayatan_star")) return ["ayatan", "resource"];
  return PARTS;
}

/**
 * Why what the player holds of a market item can't be told from the last read ("the last inventory
 * read looks incomplete (relics are missing from it)"), or null when it can.
 */
export function readDoubt(m: Pick<Model, "doubted">, it: Pick<MarketItem, "tags" | "name">): string | null {
  if (!m.doubted) return null;
  const words = countedFrom(it).filter((k) => m.doubted!.has(k)).map((k) => KIND_WORDS[k]);
  if (!words.length) return null;
  const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0];
  return `the last inventory read looks incomplete (${list} you had are missing from it)`;
}
