// The last check before MyOrbiter puts copies up for sale on warframe.market: a new listing, a
// listing raised to more copies, or a hidden one shown again. It works the keep rules out again
// from the inventory as it is now, whatever path asked (the spares plan, the listing form, Orders,
// the last-copy timer), and refuses anything it can't prove is spare. Pure: the store sends or
// doesn't, and writes the line it returns to the log.
import { KIND_LABEL, ducatWorth, ducatsBeat, freeToList, inItemCatalog, kindOfItem, neverHeld, neverNames, neverWhy, platToBeat, provenSpare, setWithoutBlueprint, SET_NO_BLUEPRINT, unknownPart, unplacedPart, UNKNOWN_PART, UNPLACED_PRIME, type Listed, type SpareContext } from "./bulk";
import { maybeUnknown, partUnknown, placedByPath, saysPart, UNKNOWN_KEPT } from "./spares";
import { countHeld, type MarketItem } from "./market";
import { readDoubt } from "./readKinds";
import { PLEXUS, baseId, heldCount, type Model } from "./model";
import type { CatalogItem } from "./types";
import { ownSetUntold, unreadLine, untoldLine, usedOf, usedWhy, wholeSetPart, wholeSetsFree, type UntoldPart } from "./usedCopy";
import { LEGENDARY_ARCANE_MR, rankDoubt, rankShort, RIVEN_MR } from "./tradeRules";

/** The refusal for something on the never-sell list, after "Didn't list Khra R0: ". */
export const NEVER_SOLD_REFUSAL = "it's on your never-sell list (Sell spares). Sell again takes it off the list, then it can be listed";
/** The refusal for a set held back by a part on the never-sell list, or a part by its set: Sell again takes those entries off, named. */
const neverAcrossRefusal = (why: string, names: string) => `${why}. Sell again takes ${names} off the list`;

/**
 * An inventory read older than this proves nothing for a listing MyOrbiter makes by itself: copies
 * may have been sold, traded, used or installed since. Full mode reads again after each trade.
 */
export const MAX_INVENTORY_AGE_MS = 3 * 60 * 60_000;

/**
 * A read time this far ahead of the clock proves nothing either: a time in the wrong unit or a
 * clock set wrong would otherwise count as fresh for as long as it stays ahead.
 */
export const MAX_CLOCK_AHEAD_MS = 10 * 60_000;

export type Trust = { ok: true } | { ok: false; why: string };

/** No inventory read at all: on a console, or on PC before TennoScope's first read. */
export const noInventoryRead = (m: Model) => !m.observedAt && m.inventoryByBase.size === 0;

/**
 * A listing made by hand before the first inventory read, in Full mode (on PC): it goes as typed,
 * since nothing can be checked, and the listing form says so before it's sent. Nothing MyOrbiter
 * lists by itself goes up then: an automatic listing needs a trusted read (inventoryTrust).
 */
export const keepUnchecked = (m: Model, fullMode: boolean | null) => fullMode === true && noInventoryRead(m);
export const KEEP_UNCHECKED_WARNING = "MyOrbiter hasn't read your inventory yet, so it can't check what you keep: list only copies you know you can spare.";

/**
 * A change on Orders that offers more copies than the listing does now: a quantity raised, or a
 * hidden listing shown again. The last check holds such a change. Orders asks first with
 * KEEP_UNCHECKED_WARNING before the first read in Full mode (keepUnchecked), and with raiseLine's
 * words when the keep rules can't judge the copies.
 */
export const offersMore = (o: { quantity: number; visible: boolean }, change: { quantity?: number; visible?: boolean }) =>
  (change.quantity != null && change.quantity > o.quantity) || (change.visible === true && !o.visible);

/**
 * Whether the inventory read can prove anything spare: there is one, with the item catalog the keep
 * rules are worked out from and the mastery they depend on, and it's recent. `fullMode`: whether
 * TennoScope reads the inventory at all (null: unknown), only to say why.
 */
export function inventoryTrust(m: Model, now = Date.now(), fullMode: boolean | null = null, maxAge = MAX_INVENTORY_AGE_MS): Trust {
  const off = fullMode === false ? " (Full mode is off, so TennoScope doesn't read it)" : "";
  if (!m.observedAt && m.inventoryByBase.size === 0) return { ok: false, why: `your inventory hasn't been read${off}` };
  if (m.inventoryByBase.size === 0) return { ok: false, why: `the last inventory read was empty${off}` };
  // The catalog TennoScope downloads names what's held: with none of it known, no keep rule can be worked out.
  let named = false;
  for (const u of m.inventoryByBase.keys()) if (m.catalogByUnique.has(u)) {
    named = true;
    break;
  }
  if (!named) return { ok: false, why: "the item catalog hasn't been read, so the keep rules can't be worked out" };
  // Every account has mastered something: a read without any mastery is a partial one, and the keep
  // rules (sets to build, Requiem mods while lich weapons are left) depend on it. The Plexus doesn't
  // say there was any: model.ts takes its mastery from the gear list, which comes apart from it.
  if (m.mastered.size === (m.mastered.has(PLEXUS) ? 1 : 0)) return { ok: false, why: "the inventory read has no mastery in it (a partial read)" };
  if (!m.observedAt) return { ok: false, why: "when your inventory was read isn't known" };
  const age = now - +m.observedAt;
  if (!Number.isFinite(age)) return { ok: false, why: "when your inventory was read isn't known" };
  if (age < -MAX_CLOCK_AHEAD_MS) return { ok: false, why: "your inventory's read time is ahead of this PC's clock, so how recent it is can't be told" };
  if (age > maxAge) {
    const h = age / 3_600_000;
    const ago = h >= 48 ? `${Math.round(h / 24)} days` : h >= 1.5 ? `${Math.round(h)} hours` : `${Math.round(age / 60_000)} minutes`;
    return { ok: false, why: `your inventory was last read ${ago} ago${off || ": sync first"}` };
  }
  return { ok: true };
}

export interface GuardContext extends SpareContext {
  now?: number;
  fullMode?: boolean | null;
}

export interface GuardRequest {
  item: MarketItem;
  rank: number | null;
  subtype: string | null;
  /** Copies this listing would offer once sent. */
  quantity: number;
  platinum: number | null;
  /**
   * Copies of the same item, rank and variant already up in your other listings (hidden ones
   * included). Counted from `listed` when left out.
   */
  listedElsewhere?: number;
  /**
   * Your other listings, every item, hidden ones included (not the one being changed): the copies
   * they offer are counted once, across an arcane's ranks and between a set and its parts.
   */
  listed?: readonly Listed[];
  /**
   * The item's minimum price (its Sell spares category's, or the global one): a price under it is
   * refused, asked for by hand or not. Left out where a price isn't being chosen (shown again as listed).
   */
  minimum?: number;
  /**
   * You asked for this one listing yourself (the listing form, a switch on Orders): the keep rules
   * still hold when there's an inventory to check against, but an old read doesn't stop it, and
   * with no inventory at all (a console) what you typed goes. Nor does a Mastery Rank saved from an
   * old read stop it, or any rank on a console (handRank). Everything else is automatic: no trusted
   * inventory, no listing.
   */
  manual?: boolean;
}

/** `room`: how many copies could go, when it is only that the listing offers more than that (never 0). */
export type GuardResult = { ok: true; audit: string } | { ok: false; why: string; room?: number };

/** What the last check would let go by hand now, for the figure a page shows ("You can spare N"). */
export interface SpareNow {
  /** Copies at this rank and variant that can still go up, beyond the ones already listed of it. */
  free: number;
  /** Copies of the same item, rank and variant in your listings, hidden ones included. */
  same: number;
  /**
   * "You can spare N": what can go in all, the ones already listed of it counted in (0 when more is
   * listed than is spare). Not the copies a saved build uses, though they are `free` to go by hand.
   */
  spare: number;
  /** What your other listings took of the same copies, in words ("2 inside your Bronco Prime Set listing"); null when nothing. */
  across: string | null;
  /** Why no more go of a weapon traded whole, or of a set of such gear: copies that were used, which the game doesn't trade (usedWhy), or the part of the set that runs out, with any part a listing of its own holds back as far. */
  used?: string;
  /**
   * Of a set of gear traded whole: its parts with copies the read can't tell used or not, and how
   * many more sets go before one of those copies is needed (the sets listed already counted first).
   */
  untold?: UntoldPart[];
  /** When the keep rules leave none at all: what's kept, in a short sentence. Null otherwise. */
  kept: string | null;
  /** A saved build uses some of the free copies: how many go before those, and what to say past that. */
  build?: { free: number; line: string };
}

/**
 * A Prime part or set MyOrbiter can't place (one a new update added, before the item catalog lists
 * it): it can't tell the copies kept to build it, so none go by hand either, rather than every
 * copy held. One the catalog lists goes by hand as before. Copies held under a path the catalog
 * doesn't list can't be placed either, whatever the item's name: a new part named as a listed one
 * (the catalog has the old path) would otherwise go by hand to the last copy, the one kept to build.
 */
const unplacedPrime = (m: Model, item: MarketItem) => !!item.tags?.includes("prime") && (!inItemCatalog(m, item) || heldUnplaced(m, item));
const heldUnplaced = (m: Model, item: MarketItem) => !!item.gameRef && (m.inventoryByBase.get(item.gameRef) ?? []).some((r) => r.quantity > 0) && !placedByPath(m, item.gameRef);
export { UNPLACED_PRIME };

/**
 * Why a Prime item by hand can't go (unplacedPrime), or null when it can. A Prime blueprint under a
 * path the catalog doesn't place (not its item's path + "Blueprint", not a component it lists) is
 * placed by the recipe data when a recipe makes an item the catalog lists from it: it goes once you
 * have that item (built, or mastered) and nothing you don't have yet is built from that item (Lex
 * Prime for Aklex Prime); until then it is kept to build. Without the recipe data, or for anything
 * else, it stays unplaced.
 */
function unplacedWhy(m: Model, item: MarketItem): string | null {
  if (!unplacedPrime(m, item)) return null;
  const made = blueprintResult(m, item);
  if (!made) return UNPLACED_PRIME;
  const have = (unique: string) => heldCount(m, unique) > 0 || m.isMastered(unique);
  if (!have(made.uniqueName)) return keptToBuild(made.name);
  const next = recipesWith(m, made.uniqueName).find((u) => !have(u));
  return next ? keptToBuild(m.catalogByUnique.get(next)?.name ?? made.name) : null;
}

/**
 * Whether the last copy of an item no keep rule counts (a warframe's part, one filed as a Prime part)
 * is kept: a blueprint or part that isn't Prime, held under a path the item data doesn't say the use
 * of. What a rule counts keeps it in its spare row (spares.ts, SpareRow.unknown).
 */
function keepsLast(m: Model, item: MarketItem): boolean {
  if (!maybeUnknown(item) || !saysPart(item)) return false;
  const at = item.gameRef ? (m.inventoryByBase.get(item.gameRef) ?? []) : [];
  const rows = at.length ? at : (m.inventoryByName.get(item.name) ?? []);
  return rows.some((r) => r.quantity > 0 && partUnknown(m, baseId(r.item_id)));
}

export const keptToBuild = (name: string) => `it is kept to build ${name}, which you don't have yet`;

/** The item the catalog lists that a recipe makes from this blueprint (recipe-data.json), if any. */
function blueprintResult(m: Model, item: MarketItem): CatalogItem | null {
  if (!item.gameRef || !item.tags?.includes("blueprint")) return null;
  for (const result of recipesWith(m, item.gameRef)) {
    const made = m.catalogByUnique.get(result);
    if (made) return made;
  }
  return null;
}

/** What the recipe data builds from a path (the results whose recipes take it). */
function recipesWith(m: Model, path: string): string[] {
  const out: string[] = [];
  for (const [result, r] of Object.entries(m.recipes?.recipes ?? {})) {
    if (Array.isArray(r?.i) && r.i.some((x) => Array.isArray(x) && x[0] === path)) out.push(result);
  }
  return out;
}

/**
 * What can go of the `held` copies of an item no keep rule counts, once your other listings are
 * counted: a set of gear traded whole (the Prisma Shade's) and what goes in it are the same copies.
 * `across`: what those listings took, in words; `why`: why no more go, null when only the count says;
 * `untold`: the parts of such a set with copies that can't be told used or not (wholeSetsFree).
 * Of such a set, listings that leave as many sets as the copies held make take none away, so
 * `across` is null; one that holds a part back as far as the part named in `why` is said there,
 * after it: "you hold 1 Prisma Burst Laser, 1 Prisma Shade listed on its own".
 */
function heldFree(c: SpareContext, item: MarketItem, held: number, listed: readonly Listed[]): { free: number; across: string | null; why: string | null; untold: UntoldPart[] } {
  const m = c.model;
  // Listed copies by the part they are (of this set), or by the set they are in (of this part).
  const isSet = !!item.tags?.includes("set");
  const took = new Map<string, number>();
  for (const o of listed) {
    const it = o.quantity > 0 ? c.index?.byId.get(o.itemId) : undefined;
    const name = !it ? null : isSet ? wholeSetPart(item, it) : wholeSetPart(it, item) && it.name;
    if (name) took.set(name, (took.get(name) ?? 0) + o.quantity);
  }
  const words = (say: (q: number, name: string) => string, only?: readonly string[]) => [...took].filter(([name]) => !only || only.includes(name)).map(([name, q]) => say(q, name)).join(" and ");
  const sets = wholeSetsFree(m, item, (part) => took.get(part) ?? 0);
  if (sets) {
    const own = (q: number, name: string) => `${q} ${name} listed on ${q === 1 ? "its" : "their"} own`;
    if (sets.free < held) return { free: sets.free, across: words(own), why: sets.why, untold: sets.untold };
    const too = words(own, sets.listed);
    return { free: sets.free, across: null, why: too ? `${sets.why}, ${too}` : sets.why, untold: sets.untold };
  }
  const u = usedOf(m, item);
  const inSets = [...took.values()].reduce((a, b) => a + b, 0);
  return { free: held - inSets, across: words((q, name) => `${q} inside your ${name} listing`) || null, why: u?.used ? usedWhy(u) : null, untold: [] };
}

/**
 * The count the last check (guardListing) makes for a listing by hand of `item` at a rank and
 * variant, against `listed` (your other listings, every item, hidden ones included): the keep
 * rules' spare less what your listings already offer of the same copies (freeToList), or with no
 * keep rule to count by, what you hold less what's listed of it. Null when nothing can be counted
 * (no inventory read: what's typed goes, as the check lets it). Never-sell is left to its own line.
 */
export function spareNow(c: SpareContext, item: MarketItem, rank: number | null, subtype: string | null, listed: readonly Listed[]): SpareNow | null {
  const m = c.model;
  if (noInventoryRead(m)) return null;
  const def = item.subtypes?.[0] ?? null;
  const sameKey = (o: Listed) => o.itemId === item.id && (item.maxRank == null || (o.rank ?? 0) === (rank ?? 0)) && (o.subtype ?? def) === (subtype ?? def);
  const same = listed.filter(sameKey).reduce((n, o) => n + o.quantity, 0);
  const kind = kindOfItem(m, item);
  const proven = kind ? provenSpare(c, kind, item, rank, subtype, true) : null;
  if (!kind || !proven) {
    const held = countHeld(m, item, { rank, subtype });
    // As the last check says it: none held is said as that, before what can't be placed; with
    // nothing held counted, nothing is counted (null), as before.
    const unplaced = held != null && held !== 0 ? unplacedWhy(m, item) : null;
    if (unplaced) return { free: 0, same, spare: 0, across: null, kept: unplaced };
    if (held == null) return null;
    const own = heldFree(c, item, held, listed);
    // Taken by other listings: they are the reason, not the copies themselves.
    const across = held > 0 ? own.across : null;
    const spare = Math.max(0, own.free - (keepsLast(m, item) ? 1 : 0));
    // The sets listed already have the copies known to be never used.
    const untold = own.untold.length ? { untold: own.untold.map((p) => ({ ...p, sure: p.sure - same })) } : null;
    if (across) return { free: Math.max(0, spare - same), same, spare, across, kept: null, ...untold };
    if (own.why) return { free: Math.max(0, spare - same), same, spare, across: null, used: own.why, kept: spare ? null : own.why, ...untold };
    return { free: Math.max(0, spare - same), same, spare, across: null, kept: held > 0 && !spare ? UNKNOWN_KEPT : null, ...untold };
  }
  const { free, across } = freeToList(c, kind, item, rank, proven, same, listed.filter((o) => !sameKey(o)));
  const now: SpareNow = { free: Math.max(0, free), same, spare: Math.max(0, free + same), across, kept: proven.spare <= 0 ? proven.short : null };
  // The copies of a mod your saved builds use go by hand, but aren't called spare.
  const auto = kind === "mod" ? provenSpare(c, kind, item, rank, subtype) : null;
  if (!auto || auto.spare >= proven.spare) return now;
  const left = Math.max(0, now.free - (proven.spare - auto.spare));
  return { ...now, spare: Math.min(now.spare, auto.spare), kept: auto.spare <= 0 ? auto.short : null, build: { free: left, line: `${upper(auto.short.split(";")[0])}: listing ${left ? `more than ${left}` : "it"} takes a copy from the build.` } };
}

/** Beside "You can spare N", which counts the set's other parts alone. */
export const SET_NO_BLUEPRINT_WARNING = "The count of sets you can spare leaves out the blueprint: list it only if you hold a blueprint for it and don't need that one yourself.";
/** The same where no count is shown (Orders). */
export const SET_NO_BLUEPRINT_RAISE_WARNING = "MyOrbiter counts this set without its blueprint: list it only if you hold a blueprint for it and don't need that one yourself.";
/** A set no keep rule counts: the item data doesn't know it, or leaves out its parts or their ducats, or isn't read. */
export const SET_NO_RULE_WARNING = "MyOrbiter can't work out what to keep of this set: list it only if you have all of it and don't need any part of it yourself.";
/** The same beside "You can spare N", which then keeps none back. */
export const SET_NO_RULE_COUNTED_WARNING = "The count of sets you can spare keeps none back for you, as MyOrbiter can't work out what to keep of this set: list it only if you have all of it and don't need any part of it yourself.";

/**
 * What the listing form says before copies go by hand that the keep rules can't judge, though the
 * last check lets them go: a set no keep rule counts, one counted without its blueprint, or
 * every copy counted as spare of a Prime part it can't place; and for copies of a mod a saved build
 * uses, which build. Of a set of gear traded whole (the Prisma Shade's), first the part with a copy
 * the read can't tell used or not, to check in game, as untoldLine says of such gear by itself; of
 * a set that is itself such gear, the same of its copies, whatever the quantity (ownSetUntold).
 * `quantity`: the copies typed; `now`: spareNow's
 * count. Null when there is nothing to say; with no inventory read (keepUnchecked has its own line),
 * only what is true of any copy of gear traded whole (unreadLine).
 */
export function cantTellLine(c: SpareContext, item: MarketItem, quantity: number, now: Pick<SpareNow, "free" | "build" | "untold"> | null): string | null {
  return cantTell(c, item, quantity, now, true);
}

/** cantTellLine, or with `counted` false raiseLine's words: for a row that shows no count of sets. */
function cantTell(c: SpareContext, item: MarketItem, quantity: number, now: Pick<SpareNow, "free" | "build" | "untold"> | null, counted: boolean): string | null {
  const m = c.model;
  if (!(quantity > 0)) return null;
  if (noInventoryRead(m)) return unreadLine(m, item);
  if (now?.build && quantity > now.build.free) return now.build.line;
  if (item.tags?.includes("set") && !item.tags.includes("mod")) {
    // None left to list: the last check refuses it, and says why.
    if (now && now.free <= 0) return null;
    if (kindOfItem(m, item) !== "set" || !provenSpare(c, "set", item, null, null, true)) {
      // Copies known to be never used go first; with nothing counted, every part that can't be told is named.
      const untold = now ? (now.untold ?? []).filter((p) => quantity > p.sure) : (wholeSetsFree(m, item)?.untold ?? []);
      const own = ownSetUntold(m, item);
      return [...untold.map((p) => p.line), ...(own ? [own] : []), now && counted ? SET_NO_RULE_COUNTED_WARNING : SET_NO_RULE_WARNING].join(" ");
    }
    return item.gameRef && setWithoutBlueprint(m, item.gameRef) ? (counted ? SET_NO_BLUEPRINT_WARNING : SET_NO_BLUEPRINT_RAISE_WARNING) : null;
  }
  const u = usedOf(m, item);
  if (u) return now && now.free <= 0 ? null : untoldLine(u, quantity, now?.free ?? 0);
  return now && quantity === now.free && unplacedPart(c, item) ? "MyOrbiter can't place this Prime item, so it can't count the copies kept to build it. This lists every copy counted as spare: keep one back if you still want to build it." : null;
}

/**
 * The same for a listing raised to `quantity` copies, or shown again with them, by hand on Orders
 * (offersMore), which asks first with it. `now`: spareNow's count without that listing. Null too for
 * more copies than can go: the last check refuses them and says why. It can still refuse a change
 * asked about here for another reason (never sold, or under its minimum). The row shows no count of
 * sets, so the words speak of none. Null as well with no inventory read: the change goes as asked.
 */
export function raiseLine(c: SpareContext, item: MarketItem, quantity: number, now: Pick<SpareNow, "free" | "build" | "untold"> | null): string | null {
  if (noInventoryRead(c.model) || (now && quantity > now.free)) return null;
  return cantTell(c, item, quantity, now, false);
}

/** What the listing form says of spareNow: the copies free to go up, those listed already, what other listings took. */
export type FormSpare = Pick<SpareNow, "free" | "same" | "across" | "used">;

/**
 * How many the listing form lets go: what you can spare, less your listing when adding to it, and
 * never more than the last check (guardListing) allows, which is spareNow's free copies whichever
 * way the copies go up. With nothing counted (`now` null), what the page counted.
 */
export function formRoom(available: number, merging: boolean, existingQty: number | null, now: FormSpare | null): number {
  return Math.max(0, Math.min(available - (merging && existingQty != null ? existingQty : 0), now ? now.free : Infinity));
}

/** "You can spare N": with, for a listing of its own, how many of them your listings already hold. */
export function spareLine(available: number, why: string | null, merging: boolean, now: FormSpare | null): string {
  return `You can spare ${available}${why ?? ""}${!merging && now?.same ? `, ${now.same} on your listings already` : ""}`;
}

/** The form's warning when it asks for more than `room`: what holds the other copies, said truly. */
export function tooManyLine(x: { available: number; room: number; quantity: number; merging: boolean; existingQty: number | null; now: FormSpare | null }): string {
  if (x.merging && x.existingQty != null) return `You can spare ${x.available} and ${x.existingQty} are listed already, so ${x.room} more at most.`;
  const rest = x.now?.used ? x.now.used : x.now?.across ? `the rest are kept back for you or offered already (${x.now.across})` : "the rest are copies MyOrbiter keeps back for you";
  const listed = x.now?.same ?? 0;
  if (!listed) return `That's more than the ${x.room} you can spare; ${rest}.`;
  const head = `That's more than the ${x.room} that can go up: ${listed} of the ${x.available} you can spare ${listed === 1 ? "is" : "are"} on your listings already`;
  return x.quantity > x.available ? `${head}; ${rest}.` : `${head}.`;
}

/** "Khra R0", "Axi A1 Relic (radiant)": the listing in a few words. */
export function listingTag(it: MarketItem, rank: number | null, subtype: string | null): string {
  return `${it.name}${it.maxRank != null ? ` R${rank ?? 0}` : ""}${subtype && it.subtypes && it.subtypes.length > 1 ? ` (${subtype})` : ""}`;
}

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** A refusal without "Didn't list Khra R0: ", for a line that names the listing itself. */
export const refusalAlone = (why: string, tag: string) => (why.startsWith(`Didn't list ${tag}: `) ? why.slice(`Didn't list ${tag}: `.length) : why);

/** A prime part or set offered at a price its ducats beat (or come close to), at your rate: why, or null. */
export function ducatRefusal(c: SpareContext, it: MarketItem, platinum: number | null): string | null {
  const kind = kindOfItem(c.model, it);
  if ((kind !== "part" && kind !== "set") || platinum == null || !c.advice) return null;
  const worth = ducatWorth(c.model, it, c.advice.platPerDucat);
  if (worth == null || !ducatsBeat(platinum, worth)) return null;
  return `at ${platinum}p it's ${platinum <= worth ? "worth less than" : "too close to"} its ducats (~${round1(worth)}p to you at ${c.advice.platPerDucat}p a ducat; it needs ${Math.ceil(platToBeat(worth) - 1e-9)}p or more)`;
}

/** A Legendary arcane: by the catalog's rarity, else warframe.market's tag. */
function legendaryArcane(m: Model, it: MarketItem): boolean {
  if (!it.tags?.includes("arcane_enhancement")) return false;
  const rarity = it.gameRef ? m.catalogByUnique?.get(baseId(it.gameRef))?.rarity : undefined;
  return rarity ? rarity.toLowerCase() === "legendary" : !!it.tags.includes("legendary");
}

/** The Mastery Rank trading `it` takes: 8 for a veiled riven, 11 for a Legendary arcane (the wiki's Trading page). Null for anything else. */
function rankNeed(m: Model, it: MarketItem): { need: number; what: string } | null {
  if (/ Riven Mod \(Veiled\)$/.test(it.name)) return { need: RIVEN_MR, what: "rivens" };
  return legendaryArcane(m, it) ? { need: LEGENDARY_ARCANE_MR, what: "Legendary arcanes" } : null;
}

/**
 * Something your known Mastery Rank can't trade yet: a Legendary arcane under 11, a veiled riven
 * under 8 (the wiki's Trading page). Why, after "Didn't list …: ", or null.
 */
export function rankRefusal(c: Pick<SpareContext, "model" | "masteryRank">, it: MarketItem): string | null {
  if (c.masteryRank == null) return null;
  const n = rankNeed(c.model, it);
  return n && rankShort(c.masteryRank, n.need, n.what);
}

/** The saved Mastery Rank, as a listing made by hand goes by it (handRank). */
export interface HandRank {
  /** The rank that refuses: the saved one, on PC with an inventory read that still counts. Null otherwise. */
  sure: number | null;
  /** The saved rank where it only warns: on PC without such a read, so it may be an old one. Null on a console, and when `sure`. */
  unsure: number | null;
}

/**
 * How far the saved Mastery Rank counts for a listing made by hand. The rank comes with an
 * inventory read and is saved with no date of its own, and nothing clears it when the platform
 * changes or Full mode is turned off. So it is the player's rank now only as far as that read
 * goes: on PC, with a read that still counts (inventoryTrust). With an older read, a partial one or
 * none, it may be a rank the player has left behind: the form warns (rankWarning) and the listing
 * goes. On a console, or while the platform isn't known to be a PC, no rank is used at all.
 */
export function handRank(c: Pick<GuardContext, "model" | "masteryRank" | "platform" | "fullMode" | "now">): HandRank {
  if (c.masteryRank == null || c.platform !== "pc") return { sure: null, unsure: null };
  return inventoryTrust(c.model, c.now ?? Date.now(), c.fullMode ?? null).ok ? { sure: c.masteryRank, unsure: null } : { sure: null, unsure: c.masteryRank };
}

/**
 * What the listing form says before `it` goes up by hand under a saved rank that may be an old one
 * (handRank): the last check lets it go. Null when there is nothing to say.
 */
export function rankWarning(c: Pick<GuardContext, "model" | "masteryRank" | "platform" | "fullMode" | "now">, it: MarketItem): string | null {
  const n = rankNeed(c.model, it);
  return n && rankDoubt(handRank(c).unsure, n.need, n.what);
}

/** A price under the minimum: why, after "Didn't list Khra R0: ", or null. */
export function minimumRefusal(platinum: number | null, minimum: number | null | undefined): string | null {
  if (platinum == null || minimum == null || platinum >= minimum) return null;
  return `${platinum}p is under your ${minimum}p minimum (Sell spares): it needs ${minimum}p or more`;
}

/**
 * Whether `r` may go up: never more copies than the keep rules prove spare, less the ones already
 * listed, never under its minimum when one is given, and (automatic listings) never a prime part
 * or set at a price its ducats beat. The audit
 * line says why it was spare, for the log; a refusal says why not, as "Didn't list …: …".
 */
export function guardListing(c: GuardContext, r: GuardRequest): GuardResult {
  const tag = listingTag(r.item, r.rank, r.subtype);
  const refuse = (why: string, room?: number): GuardResult => ({ ok: false, why: `Didn't list ${tag}: ${upper(why)}`, ...(room ? { room } : {}) });
  if (!(r.quantity > 0)) return refuse("nothing to list");
  // warframe.market takes whole copies and whole platinum; anything else is a fault upstream, and a
  // missing price would also skip the ducat check below.
  if (!Number.isInteger(r.quantity)) return refuse(`${r.quantity} isn't a whole number of copies`);
  if (r.platinum == null ? !r.manual : !(Number.isInteger(r.platinum) && r.platinum >= 1)) return refuse(r.platinum == null ? "it has no price" : `${r.platinum}p isn't a price warframe.market takes`);
  if (r.listedElsewhere != null && !Number.isFinite(r.listedElsewhere)) return refuse("your other listings of it couldn't be counted");
  const def = r.item.subtypes?.[0] ?? null;
  const sameKey = (o: Listed) => o.itemId === r.item.id && (r.item.maxRank == null || (o.rank ?? 0) === (r.rank ?? 0)) && (o.subtype ?? def) === (r.subtype ?? def);
  const listed = r.listed ?? [];
  const elsewhere = Math.max(0, r.listedElsewhere ?? listed.filter(sameKey).reduce((n, o) => n + o.quantity, 0));
  // Never sold, whoever asks (the plan, the listing form, Orders): Sell again takes it off the list.
  // A part on the list holds back the sets it goes into, and a set its parts.
  const never = neverHeld(c.rules, c.model, c.index, r.item);
  if (never) return refuse(never.self ? NEVER_SOLD_REFUSAL : neverAcrossRefusal(neverWhy(never), neverNames(never)));
  // Not tradable at your Mastery Rank, inventory or none: whatever rank is saved, for a listing
  // MyOrbiter makes by itself. By hand only a rank known to be yours now refuses (handRank): one
  // that may be old is left to the form's warning, and the log line says it wasn't held to it.
  const by = r.manual ? handRank(c) : null;
  const rank = rankRefusal(by ? { model: c.model, masteryRank: by.sure } : c, r.item);
  if (rank) return refuse(rank);
  const unsure = by?.unsure;
  const need = unsure != null ? rankNeed(c.model, r.item) : null;
  const oldRank = unsure != null && need && unsure < need.need ? `; the saved Mastery Rank (${unsure}) is under the ${need.need} trading ${need.what} needs, but may be an old one: not held to it` : "";
  // Never under the minimum, typed in by hand or not, inventory or none.
  const cheap = minimumRefusal(r.platinum, r.minimum);
  if (cheap) return refuse(cheap);
  const m = c.model;
  // By hand with no inventory read (a console, or Full mode before its first read, where the form
  // warns first): what you typed goes. Nothing automatic: inventoryTrust refuses below.
  if (r.manual && noInventoryRead(m)) {
    const why = c.fullMode === true ? "Full mode, before the first inventory read: what you keep wasn't checked" : "no inventory read to check against";
    return { ok: true, audit: `${tag}: ${r.quantity} at ${r.platinum ?? "?"}p, as asked (${why})${oldRank}` };
  }
  let trust = inventoryTrust(m, c.now ?? Date.now(), c.fullMode ?? null);
  // A read that looks to have missed this kind of item proves nothing of it. By hand the counts of
  // the read still hold, and a refusal by them says that it looks incomplete.
  const doubt = readDoubt(m, r.item);
  if (trust.ok && doubt) trust = { ok: false, why: doubt };
  const short = (why: string, room?: number) => refuse(doubt ? `${why}. ${upper(doubt)}: sync, then try again` : why, room);
  if (!trust.ok && !r.manual) return refuse(`MyOrbiter can't prove it's spare: ${trust.why}`);
  // Counted as spare to the last copy, by a rule that can't tell what needs it: by hand only.
  if (!r.manual && unplacedPart(c, r.item)) return refuse(UNPLACED_PRIME);
  if (!r.manual && unknownPart(c, r.item)) return refuse(UNKNOWN_PART);
  const kind = kindOfItem(m, r.item);
  if (!r.manual && kind === "set" && r.item.gameRef && setWithoutBlueprint(m, r.item.gameRef)) return refuse(SET_NO_BLUEPRINT);
  const held = countHeld(m, r.item, { rank: r.rank, subtype: r.subtype });
  const proven = kind ? provenSpare(c, kind, r.item, r.rank, r.subtype, r.manual === true) : null;
  const stale = trust.ok ? "" : ` (${trust.why})`;
  if (!kind || !proven) {
    if (!r.manual) return refuse("MyOrbiter has no keep rule to count it by");
    const own = held != null ? heldFree(c, r.item, held, listed) : null;
    if (own && r.quantity + elsewhere > own.free) return short(`${own.why ?? `you hold ${held}`}${elsewhere ? `, ${elsewhere} already listed` : ""}${own.across ? `, ${own.across}` : ""}`);
    const unplaced = held != null ? unplacedWhy(m, r.item) : null;
    if (unplaced) return refuse(unplaced);
    if (held != null && r.quantity + elsewhere >= held && keepsLast(m, r.item)) return refuse(`${UNKNOWN_KEPT} (${held} held${elsewhere ? `, ${elsewhere} already listed` : ""})`);
    return { ok: true, audit: `${tag}: ${r.quantity} at ${r.platinum ?? "?"}p, as asked; ${held ?? "?"} held, no keep rule applies${stale}${oldRank}` };
  }
  // Copies counted once: what your other listings offer of the same copies is taken off.
  const { free, across } = freeToList(c, kind, r.item, r.rank, proven, elsewhere, listed.filter((o) => !sameKey(o)));
  const allowed = Math.max(0, free);
  if (r.quantity > allowed) {
    const counts = `${held ?? "?"} held, ${proven.spare} spare${elsewhere ? `, ${elsewhere} already listed` : ""}${across ? `, ${across}` : ""}`;
    if (allowed > 0) return short(`only ${allowed} can go (${counts}): ${proven.short}`, allowed);
    return short(across && proven.spare > elsewhere ? `its spare copies are listed already (${counts})` : `${proven.short} (${counts})`);
  }
  if (!r.manual) {
    const ducats = ducatRefusal(c, r.item, r.platinum);
    if (ducats) return refuse(ducats);
  }
  return {
    ok: true,
    audit: `${tag}: ${r.quantity} at ${r.platinum ?? "?"}p; ${held ?? "?"} held, ${proven.spare} spare${elsewhere ? `, ${elsewhere} already listed` : ""}${across ? `, ${across}` : ""}; kept: ${proven.kept} (${KIND_LABEL[kind].toLowerCase()} rule)${stale}${oldRank}`,
  };
}
