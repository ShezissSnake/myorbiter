// Sell spares: what you'd want listed under the rows you tick and their choices (sparesRules.ts),
// and the changes that bring your warframe.market listings in line with it, each with the rule that
// decided it. Pure: the store fetches order books and sends the changes (marketStore.planBulk /
// applyBulk); the page shows each row's numbers (sparesPreview) and the plan.
import { decide, type DucatOptions } from "./advice";
import { betterOpened, competitor, countHeld, findItem, heldFor, marketValue, overAsked, overAskedReference, type BookOrder, type FloorRule, type Me, type MarketIndex, type MarketItem, type MyOrder, hasStars, isPaused, ownFloor, priceAtLeast, referencePrice, dailyReferenceOld, shareFloor } from "./market";
import { allSetRows, gearSetRows, partPlaced, placedByPath, RELIC_CHOICE_LABEL, RELIC_GROUPS, relicChoicesIn, relicChoicesOf, saysPart, saysPrime, spareRows, type RelicGroupTick, type RelicHold, type SellChoices, type SpareRow } from "./spares";
import type { Model } from "./model";
import { buildCopies, buildsWhat, itemState } from "./keptWords";
import { buildsNamed } from "./builds/uses";
import { ANTIVIRUS_MOD, arcaneRowFor, arcaneRows, copiesForRank, countsForListing, inventoryRows, keptByBuilds, LICH_KEEP_ALL, MOD_KEEP, modRowFor, modRows, modSpares, partRows, REQUIEM_MOD, saveForSets, savedLine, setRows, type ArcaneRow, type ModRow } from "./views";
import { bothWorths, crackDepends, dependsWords, guessShort } from "./crackWords";
import type { CrackGuess } from "./crackGuess";
import { allOn, CATEGORY_WORD, LICH_FAMILIES, minimumFor, rulesV2, SPARE_CATEGORIES, type MinByCategory, type ModFamily, type PlanRules, type ResourceFamily, type SpareCategory, type SparesRules } from "./sparesRules";
import { baseId, gearSetParts } from "./model";
import { readDoubt } from "./readKinds";
import { usedOf, wholeSetPart } from "./usedCopy";
import { packValues, spareArcanes, vosforWorth } from "./vosfor";
import { arcaneShort, keptUntilRank, LEGENDARY_ARCANE_MR, RIVEN_MR, rivenShort, SAME_ITEM_LIMIT } from "./tradeRules";

/**
 * Sell spares' warning at a start whose saved settings couldn't be read (backend.ts ›
 * settingsNotRead), before anything is sent: what the plan can't go by, and what brings it back.
 */
export function unreadRulesWords(how: "unreadable" | "damaged"): string {
  return `MyOrbiter couldn't read your saved settings at this start, so the never-sell list, copies to keep, lowest prices, listings left alone and saved builds in them aren't known: it started from the usual choices, and a plan can offer things you meant to keep. ${how === "unreadable" ? "A restart tries to read them again, but may not bring them back." : "Nothing is read back from the damaged file: set them again before you sell."}`;
}

/** The same start, said by Orders before a Reprice pressed by hand is sent. */
export function unreadRepriceWords(how: "unreadable" | "damaged"): string {
  return `MyOrbiter couldn't read your saved settings at this start, so the lowest prices and the listings left alone saved in them aren't known: Reprice goes by what is set now, and can lower listings you meant to hold. ${how === "unreadable" ? "A restart tries to read them again, but may not bring them back." : "Nothing is read back from the damaged file: set them again before you reprice."}`;
}

/**
 * The same start, said by the listing form before it sends, and by Orders before a price or quantity
 * typed in a row is sent or a hidden listing is shown (`many`: several at once).
 */
export function unreadListingWords(how: "unreadable" | "damaged", many = false): string {
  return `MyOrbiter couldn't read your saved settings at this start, so the never-sell list, copies to keep, lowest prices and saved builds in them aren't known: ${many ? "among these may be something you meant to keep" : "this may be something you meant to keep"}, or a price under your lowest. ${how === "unreadable" ? "A restart tries to read them again, but may not bring them back." : "Nothing is read back from the damaged file: set them again before you sell."}`;
}

/**
 * The same start, said before a riven auction is put up or its price changed. No saved rule is checked
 * for an auction at any start, so the words say that, and don't send the player to set them again for it.
 */
export function unreadAuctionWords(how: "unreadable" | "damaged"): string {
  return `MyOrbiter couldn't read your saved settings at this start, so what you had set in them isn't known. MyOrbiter never checks a riven auction against the never-sell list or the lowest prices: check the riven and its price yourself. ${how === "unreadable" ? "A restart tries to read them again, but may not bring them back." : "Nothing is read back from the damaged file."}`;
}

/**
 * Apply automatically while it is held at such a start (marketStore.svelte.ts › reprice), without the
 * last full stop: it only checks, and what a restart does. After a damaged file the next start sends
 * again, by the settings as they are then. `on`: whether the switch is on; off, the words say what it
 * would do.
 */
export function heldPricesWords(how: "unreadable" | "damaged", on = true): string {
  return `${on ? "Apply automatically" : "If you turn on Apply automatically, it"} only checks prices at this start and sends nothing: ${how === "unreadable" ? "your saved floors and the listings you left alone couldn't be read. A restart tries to read them again, but may not bring them back" : `your floors and the listings you left alone are gone with the damaged settings file. Set them again before you restart MyOrbiter: from the next start on, ${on ? "" : "while it's on, "}it sends prices by what is set then`}`;
}

export type BulkKind = "set" | "arcane" | "mod" | "part" | "imprint" | "other";

export interface BulkRules {
  /**
   * Complete sets you don't need: all of them once mastered or built, otherwise all but one. Prime
   * sets, and the others warframe.market trades whole (Mandonel, Lato Vandal…), sold as the set
   * rather than part by part.
   */
  sets: boolean;
  /** Maxed arcanes beyond the one you keep, at max rank. */
  arcanes: boolean;
  /** Mods beyond the two you keep (your best and one to give away), if they sell at least once a day. */
  mods: boolean;
  /**
   * Spare prime parts, as Prime parts counts them (all but what you need to build and master),
   * never leaving you fewer than `partsKeep` of one; not the ones worth more as ducats.
   */
  parts: boolean;
  partsKeep: number;
  /**
   * Everything else you hold more of than you need (see spares.ts): weapon parts and blueprints,
   * relics, gems, fish, Captura scenes, Ayatan sculptures, veiled rivens. Only what sells at least
   * once a day, and never a relic worth more cracked.
   */
  other: boolean;
  /**
   * Kubrow and Kavat imprints (and Vulpaphyla, Predasite, Helminth Charger ones): every one you
   * hold, by breed, since an imprint only hatches a companion. Imprints sell a few times a week, so
   * they aren't held to the once-a-day rule of everything else.
   */
  imprints: boolean;
  /**
   * When there's more to list than warframe.market's 100 listings allow, which win: the ones worth
   * the most platinum, or the ones that sell most often (most trades a day), so the slots turn over.
   * Either way only what the rules above let through.
   */
  priority: "plat" | "trades";
}
export const defaultBulkRules = (): BulkRules => ({ sets: true, arcanes: true, mods: true, parts: true, partsKeep: 0, other: false, imprints: true, priority: "plat" });

export const KIND_LABEL: Record<BulkKind, string> = { set: "Set", arcane: "Arcane", mod: "Mod", part: "Prime part", imprint: "Imprint", other: "Other item" };
export const BULK_KINDS: BulkKind[] = ["set", "arcane", "mod", "part", "imprint", "other"];

/** Where a thing goes on Sell spares, below its category: a mod family, a kind of resource, or neither. */
export type SpareFamily = ModFamily | ResourceFamily | "ordinary" | "veiled";

/** One thing you'd want listed: an item, at a rank, and how many. */
export interface SellTarget {
  kind: BulkKind;
  /** The name warframe.market lists it under. */
  name: string;
  unique: string | null;
  rank: number | null;
  /** The variant to list (a relic's refinement); the item's default when absent. */
  subtype?: string | null;
  quantity: number;
  why: string;
  /** Each, when the target knows it (relics by refinement). */
  each?: number | null;
  /**
   * Not to be sold, and why: worth more to you as ducats, say. A listing of yours for it comes
   * down when `takeDown` is set; otherwise it's left as you listed it. With `lower`, one that offers
   * more than `quantity` (the copies counted as spare) is lowered to it, its price kept.
   */
  hold?: { why: string; takeDown: boolean; lower?: true };
  /**
   * Nothing new of it goes up by itself, and why. Not a `hold`: the plan reads the order book for it,
   * and a listing of yours comes down when its ducats win, as any set's does. Otherwise the listing
   * is only lowered to `quantity`, its price kept.
   */
  noNew?: string;
  /** Relics: what one crack at this refinement is worth. A price at or under it isn't worth selling for. */
  crack?: number | null;
  /** Relics: set when `crack` rests on a guess, with the value to show. */
  crackGuess?: CrackGuess;
  /** Its row on Sell spares (worked out from `kind` when absent) and, for mods and resources, its family. */
  cat?: SpareCategory;
  family?: SpareFamily;
  /** The rule that put it in or held it back: an id ("mods.keep") and its words for the plan ("Keep 2"). */
  rule?: string;
  ruleText?: string;
}

/** Spare-rows that go under weapon parts, relics or resources: not prime parts, sets, arcanes or (non-riven) mods. */
export function otherSpare(r: SpareRow): boolean {
  return r.kind === "resource" || r.kind === "blueprint" || r.kind === "relic" || r.type === "Veiled riven";
}

/** Why a Prime item the item catalog can't place doesn't go. */
export const UNPLACED_PRIME = "MyOrbiter can't place this Prime item (the item catalog doesn't list it yet), so it can't count the copies kept to build it";
/** Why nothing automatic offers a part that isn't Prime and that the item data doesn't say the use of. */
export const UNKNOWN_PART = "MyOrbiter lists none of these by itself: the item data doesn't say yet what this goes into, so how many to keep isn't known";
/** Why nothing automatic offers a whole set that is counted without its blueprint. */
export const SET_NO_BLUEPRINT = "MyOrbiter counts this set from its other parts, without its blueprint, so it can't tell whether you have a blueprint to spare";

/**
 * Whether a set is counted from parts that leave its blueprint out: the item data lists none, or
 * lists it in a way the count passes over (a Prime's without ducats, a weapon's outside the recipes
 * folder). Sets counted complete may then share one blueprint, or have none. Not a Necramech's or its
 * arch-gun's: warframe.market's set is their parts alone (gearSetParts).
 */
export function setWithoutBlueprint(m: Model, unique: string): boolean {
  const item = m.catalogByUnique.get(unique);
  const counted = m.partsByParent.get(unique)?.map((p) => baseId(p.componentUnique)) ?? gearSetParts(m, unique)?.map((p) => p.unique);
  if (!item || !counted) return false;
  const components = item.components ?? [];
  if (components.some((c) => c.uniqueName.includes("/Resources/Mechs/"))) return false;
  return !components.some((c) => (c.name === "Blueprint" || c.name === `${item.name} Blueprint`) && counted.includes(baseId(c.uniqueName)));
}
/** Such a set on the plan: none goes up, and a listing of yours for it is never raised. */
const noBlueprint = (cat: "prime" | "gear"): Pick<SellTarget, "noNew" | "rule" | "ruleText"> => ({ noNew: SET_NO_BLUEPRINT, rule: `${cat}.noBlueprint`, ruleText: "Blueprint not counted" });

/** The row a kind of target belongs to when it doesn't say (an older caller's target). */
const CAT_OF_KIND: Record<BulkKind, SpareCategory> = { set: "prime", part: "prime", mod: "mods", arcane: "arcanes", imprint: "imprints", other: "resources" };
export const catOfTarget = (t: Pick<SellTarget, "kind" | "cat">): SpareCategory => t.cat ?? CAT_OF_KIND[t.kind];

/** Keys to boss fights and what they're made from: kept as "Keys and the rest" (spares.ts keeps them while needed). */
const KEY_LIKE = /InfestedAlad|Mutalist (Alad V )?Nav Coordinate|Jordas Precept|GolemKey/i;

/**
 * Which row a spare thing other than a prime part, mod or arcane goes under: weapon parts and
 * blueprints (and Necramech parts) under weapon parts and sets, relics under relics, the rest under
 * resources by kind.
 */
export function spareCategoryOf(r: SpareRow): { cat: SpareCategory; family?: SpareFamily } {
  if (r.kind === "relic") return { cat: "relics" };
  switch (r.type) {
    case "Veiled riven": return { cat: "resources", family: "veiled" };
    case "Gem": return { cat: "resources", family: "gems" };
    case "Fish": return { cat: "resources", family: "fish" };
    case "Ayatan sculpture": return { cat: "resources", family: "ayatan" };
    case "Ayatan star": return { cat: "resources", family: "stars" };
    case "Captura scene":
    case "Simulacrum": return { cat: "resources", family: "captura" };
    case "Focus lens": return { cat: "resources", family: "lenses" };
    case "Ship part blueprint":
    case "Resource": return { cat: "resources", family: "other" };
  }
  if (KEY_LIKE.test(r.unique) || KEY_LIKE.test(r.name)) return { cat: "resources", family: "other" };
  // Weapon parts, their blueprints, Necramech parts, and other gear blueprints.
  return { cat: "gear" };
}

/** A mod's family on Sell spares, or null for an ordinary mod. Augments by path: the catalog marks every warframe mod as one. */
export function modFamilyOf(mod: { unique: string; name: string; type?: string }): ModFamily | null {
  if (REQUIEM_MOD.test(mod.unique)) return "requiem";
  if (ANTIVIRUS_MOD.test(mod.unique)) return "antivirus";
  if (/^Primed /.test(mod.name)) return "primed";
  if (/^(Galvanized|Archon) /.test(mod.name)) return "galvanized";
  if (mod.type === "Stance Mod") return "stance";
  if (/\/Powersuits\/.*AugmentCard$/.test(mod.unique)) return "augment";
  return null;
}

/**
 * Copies of a mod kept, installed ones counted: its family's number, or every other mod's. Requiem
 * and Antivirus mods keep theirs while a weapon they're for is left to master (every copy while
 * that isn't known), then the ordinary number.
 */
export function modKeepOf(r: SparesRules, mod: ModRow): number {
  const fam = modFamilyOf(mod);
  if (mod.keptFor) return mod.keep === LICH_KEEP_ALL ? LICH_KEEP_ALL : r.mods.families[fam === "antivirus" ? "antivirus" : "requiem"].keep;
  if (fam && !(LICH_FAMILIES as readonly string[]).includes(fam)) return r.mods.families[fam].keep;
  return r.mods.keep;
}

/** Copies of a spare row kept on top of its own rule: a relic's keep number, resources' margin. */
export function extraKeepOf(r: SparesRules, row: SpareRow): number {
  const { cat } = spareCategoryOf(row);
  return cat === "relics" ? r.relics.keep : cat === "resources" ? r.resources.margin : 0;
}
/** A plan line's short words for each rule that keeps every copy of a relic back. */
export const RELIC_HOLD_TEXT: Record<RelicHold, string> = { newest: "Newest release", vaulted: "Vaulted", needed: "Parts you need", crack: "Worth cracking", noPrice: "No price", noCrack: "Crack unknown", off: "Relics kept" };
const isGroupTick = (h: RelicHold): h is RelicGroupTick => (RELIC_GROUPS as readonly string[]).includes(h);
const quoted = (xs: string[]) => (xs.length <= 1 ? xs.map((x) => `"${x}"`).join("") : `${xs.slice(0, -1).map((x) => `"${x}"`).join(", ")} and "${xs.at(-1)}"`);
/** The choice on Sell spares that would let a held relic go, in its words, for the end of a plan line. */
export function relicHoldChoice(hold: readonly RelicHold[]): string {
  const ticks = hold.filter(isGroupTick);
  if (ticks.length) return ` (Sell spares, Relics: ${quoted(ticks.map((t) => RELIC_CHOICE_LABEL[t]))} ${ticks.length === 1 ? "isn't" : "aren't"} ticked)`;
  if (hold[0] === "crack" || hold[0] === "noCrack") return ` (Sell spares, Relics: "${RELIC_CHOICE_LABEL.crackToo}" is off)`;
  return "";
}
/**
 * A relic a relic rule keeps every copy of: a line the plan shows, named by that rule (the groups
 * whose tick is off, together), never sent. A listing of yours for it is left as you listed it.
 */
function relicHeld(row: SpareRow): SellTarget {
  const hold = row.relicHold ?? [];
  const ticks = hold.filter(isGroupTick);
  return {
    kind: "other",
    cat: "relics",
    name: row.name,
    unique: null,
    rank: null,
    subtype: row.subtype,
    quantity: row.quantity,
    why: `${row.quantity} held`,
    hold: { why: `${row.why}${relicHoldChoice(hold)}`, takeDown: false },
    rule: `relics.${ticks.length ? ticks.join("+") : hold[0]}`,
    ruleText: ticks.length ? ticks.map((t) => RELIC_HOLD_TEXT[t]).join(", ") : RELIC_HOLD_TEXT[hold[0]],
  };
}
/** A spare row's spare copies under these rules. */
export const rowSpareUnder = (r: SparesRules, row: SpareRow) => Math.max(0, Math.min(row.spare, row.quantity - row.keep - extraKeepOf(r, row)));

/** Unranked copies of an arcane beyond what the maxed ones kept (and any listed) take. */
export const arcaneUnrankedSpare = (a: ArcaneRow, keepMaxed: number) => Math.min(a.unranked, Math.max(0, a.copies - Math.max(keepMaxed, a.maxedCopies) * a.needed));

/** Every part of a prime set drops from a relic you hold: once sold, another can be cracked. */
export function setFromYourRelics(m: Model, unique: string): boolean {
  const parts = m.partsByParent.get(unique) ?? [];
  return parts.length > 0 && parts.every((p) => (m.sourcesByReward.get(p.fullName) ?? []).some((s) => (m.ownedRelicCount.get(s.base) ?? 0) > 0));
}

/** A mod family in a plan line's rule, short: "Requiem 5", "Primed 2". */
const FAMILY_WORD: Record<ModFamily, string> = { primed: "Primed", galvanized: "Galvanized", augment: "Augments", stance: "Stances", requiem: "Requiem", antivirus: "Antivirus" };
export const NEVER_WHY = "On your never-sell list (Sell spares): Sell again puts it back";
/**
 * A target the player's Mastery Rank can't trade yet (`short`, from tradeRules.ts): held back with
 * the rule in its words. A listing of yours for it is left as you listed it.
 */
function rankHold(short: string | null, need: number, rule: string): Pick<SellTarget, "hold" | "rule" | "ruleText"> {
  return short ? { hold: { why: keptUntilRank(short), takeDown: false }, rule, ruleText: `Mastery Rank ${need}` } : {};
}
/** Why every complete set can go, or that one is kept. One still in the Foundry isn't called built. */
const setWhy = (s: { mastered: boolean; ownedBuilt: boolean; inFoundry?: boolean }): string =>
  s.mastered || s.ownedBuilt ? `${s.mastered ? "Mastered" : s.inFoundry ? "In your Foundry" : "Built"}: every complete set can go` : "A spare set: one is kept to build and master";
const plural =(n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What your collection says should be on sale, under the choices on Sell spares (settings.market.
 * spares; the old switches are read as their migration). Every category keeps what its rules
 * keep; a thing on the never-sell list is held back (with warframe.market's item list to know it
 * by). `drops`: what you got of each part lately (core/drops.ts), for which parts wait for a set.
 * `masteryRank`: the player's, when known; under what trading a Legendary arcane or a riven takes
 * (tradeRules.ts), those are held back.
 */
export function sellTargets(m: Model, rules: PlanRules, advice: DucatOptions, index: MarketIndex | null = null, sell?: SellChoices, drops: ReadonlyMap<string, number> = new Map(), masteryRank: number | null = null): SellTarget[] {
  const r = rulesV2(rules);
  const out: SellTarget[] = [];
  const rate = advice.platPerDucat;

  // Prime sets and parts.
  if (r.prime.on) {
    if (r.prime.sellAs !== "parts") {
      for (const s of setRows(m)) {
        if (s.sellable <= 0) continue;
        const set: SellTarget = {
          kind: "set",
          cat: "prime",
          name: `${s.name} Set`,
          unique: null,
          rank: null,
          quantity: s.sellable,
          why: setWhy(s),
          rule: "prime.set",
          ruleText: "Spare set",
        };
        // Worth more sold for ducats, part by part, than sold for platinum (or close to it): kept for
        // ducats. The whole set's price against every part's ducats, at your rate.
        const asDucats = s.ducatsKnown === false ? "A part's ducat value isn't known: kept until it can be weighed against its ducats" : ducatsWin(s.setPrice, s.ducats, advice);
        if (asDucats) Object.assign(set, { hold: { why: asDucats, takeDown: true }, rule: "prime.ducats", ruleText: s.ducatsKnown === false ? "Ducats unknown" : "Ducats" });
        else if (setWithoutBlueprint(m, s.unique)) Object.assign(set, noBlueprint("prime"));
        else if (r.prime.onlyRelicsHeld && !setFromYourRelics(m, s.unique)) Object.assign(set, { hold: { why: "Not every part drops from a relic you hold: kept whole (Only sets my relics drop)", takeDown: false }, rule: "prime.relics", ruleText: "Not your relics" });
        out.push(set);
      }
    }
    if (r.prime.sellAs !== "sets") {
      const keepN = r.prime.keep;
      const inSets = r.prime.sellAs === "setsFirst";
      for (const p of partRows(m, saveForSets(sell, rate, drops))) {
        // Parts going out inside a set aren't listed again on their own.
        const taken = inSets ? p.inSets : 0;
        const n = Math.min(p.spare - taken, p.quantity - taken - keepN);
        if (n <= 0) {
          // Every copy you don't need to build waits for a set (Sell spares): a listing of yours
          // for it comes down. With copies kept to build or inside complete sets too, it's left as listed.
          if (p.saving && p.spare <= 0) out.push({ kind: "part", cat: "prime", name: p.name, unique: null, rank: null, quantity: p.forSet, why: `${p.quantity} held`, hold: { why: savedLine(p.forSet, p.saving), takeDown: p.keep === p.forSet }, rule: "prime.saving", ruleText: "Saving for a set" });
          continue;
        }
        const build = buildCopies(p);
        const state = itemState(p);
        let why = `${p.quantity} held, ${build ? `${build} kept to build ${buildsWhat(p)}` : state ? `${p.parentName} ${state}` : `what ${p.parentName} needs of it is in your Foundry`}`;
        if (p.saving) why = `${why}, ${savedLine(p.forSet, p.saving)}`;
        const part: SellTarget = { kind: "part", cat: "prime", name: p.name, unique: null, rank: null, quantity: n, why: keepN > p.keep ? `${why}, ${keepN} kept in all` : why, rule: keepN ? "prime.keep" : "prime.part", ruleText: keepN ? `Keep ${keepN}` : "Spare part" };
        // Better sold for ducats: kept for ducats, and a listing of yours for it comes down. Not worth a
        // trade, or slow and close to its ducats: not listed, but a listing you made stays.
        const asDucats = ducatsWin(p.price, p.ducats, advice);
        const d = decide(p.price, p.ducats, p.tradesPerDay, advice, n);
        if (asDucats) Object.assign(part, { hold: { why: asDucats, takeDown: true }, rule: "prime.ducats", ruleText: "Ducats" });
        else if (d.verdict === "ducats") Object.assign(part, { hold: { why: `Better as ducats: ${d.reason.charAt(0).toLowerCase()}${d.reason.slice(1)}`, takeDown: false }, rule: "prime.ducats", ruleText: "Ducats" });
        out.push(part);
      }
    }
  }

  // Weapon sets warframe.market trades whole (Mandonel, Lato Vandal, Necramechs).
  if (r.gear.on && r.gear.sellAs !== "parts") {
    for (const s of gearSetRows(m, index)) {
      if (s.sellable <= 0) continue;
      out.push({
        kind: "set",
        cat: "gear",
        name: `${s.name} Set`,
        unique: null,
        rank: null,
        quantity: s.sellable,
        why: setWhy(s),
        rule: "gear.set",
        ruleText: "Spare set",
        ...(setWithoutBlueprint(m, s.unique) ? noBlueprint("gear") : {}),
      });
    }
  }

  if (r.arcanes.on) {
    // Arcanes worth more dissolved for Vosfor stay off the market, like parts worth more as ducats.
    const rows = arcaneRows(m);
    const lens = advice.vosforLens ?? "need";
    const { perVosfor } = vosforWorth(packValues(m, rows), lens);
    const dissolve = new Set(spareArcanes(m, rows, perVosfor, { lens, minPrice: advice.minPlat }).filter((s) => s.verdict === "dissolve").map((s) => s.row.name));
    const k = r.arcanes.keepMaxed;
    for (const a of rows) {
      if (!a.tradable || dissolve.has(a.name)) continue;
      if (!r.arcanes.legendary && a.rarity === "Legendary") continue;
      // Trading a Legendary arcane takes Mastery Rank 11 (the wiki's Trading page, Update 36).
      const low = rankHold(arcaneShort(a.rarity, masteryRank), LEGENDARY_ARCANE_MR, "arcanes.rank");
      const extra = Math.max(0, a.maxedCopies - k);
      if (extra > 0) out.push({ kind: "arcane", cat: "arcanes", name: a.name, unique: a.unique, rank: a.maxRank, quantity: extra, why: `${a.maxedCopies} maxed, ${k === 1 ? "one" : k} kept`, rule: "arcanes.maxed", ruleText: `Keep ${k} maxed`, ...low });
      const unranked = r.arcanes.which === "any" ? arcaneUnrankedSpare(a, k) : 0;
      if (unranked > 0) out.push({ kind: "arcane", cat: "arcanes", name: a.name, unique: a.unique, rank: 0, quantity: unranked, why: `${a.unranked} unranked, ${a.copies} copies in all: ${k * a.needed} kept for ${plural(k, "maxed one")}`, rule: "arcanes.any", ruleText: "Spare copies", ...low });
    }
  }

  if (r.mods.on) {
    for (const mod of modRows(m)) {
      // Rivens aren't kept two to a name: veiled ones go under resources, unveiled ones by auction.
      if (!mod.tradable || / Riven Mod/.test(mod.name)) continue;
      // A mod the catalog lists under two paths with one name: only the row the last check counts
      // (modRowFor, the market's path first) is offered, so the plan offers what the check lets go.
      if (!countsForListing(m, index, mod)) continue;
      const fam = modFamilyOf(mod);
      if (fam && !r.mods.families[fam].on) continue;
      // Common mods at a few platinum hardly ever move: by default, only the ones that trade daily.
      // A new mod with no trade rate yet (the catalog doesn't list it, the daily prices don't have
      // it) isn't known to be slow: it goes on, and the plan holds back a new listing of it until it
      // has a daily price. A catalogued mod with no rate stays out, as a slow one.
      if (r.mods.dailyOnly && (mod.tradesPerDay == null ? m.catalogByUnique.has(mod.unique) : mod.tradesPerDay < 1)) continue;
      const k = modKeepOf(r, mod);
      const spares = modSpares({ ...mod, keep: k });
      const forBuilds = keptByBuilds({ ...mod, keep: k });
      if (!spares.length && !forBuilds.length) continue;
      const best = mod.ranks[0];
      const installed = mod.ranks.reduce((n, x) => n + (x.installed ?? 0), 0);
      const lich = !!mod.keptFor;
      // A Requiem mod's used-up copies are said apart: they are neither kept nor spare.
      const copies = mod.usedUp ? `${mod.total} copies that can still be used (${mod.usedUp} used up, not counted)` : `${mod.total} copies`;
      const why = lich
        ? `${copies}: ${mod.keptFor!.split(":")[0].replace(/^\d+ kept/, `${k} kept`)}`
        : k === 2 && !installed
          ? `${copies}: your best (R${best?.rank ?? 0}) and one to give away kept`
          : `${copies}: ${k} kept${installed ? `, ${installed} of them installed in a build` : `, your best (R${best?.rank ?? 0}) counted`}`;
      const label = fam ? (fam === "galvanized" && /^Archon /.test(mod.name) ? "Archon" : FAMILY_WORD[fam]) : null;
      const line = { kind: "mod", cat: "mods", family: fam ?? "ordinary", name: mod.name, unique: mod.unique } as const;
      // Every copy at a rank that the rule would let go is one a saved build uses: shown, never put
      // up. A listing of yours for it is left as you listed it, or lowered to what the rule leaves.
      // `why` goes to the log once its line is sent, so it names a build by its item: the title is
      // the player's own text, and stays on the page (`hold`, a line that is never sent).
      for (const b of forBuilds) {
        if (spares.some((x) => x.rank === b.rank)) continue;
        out.push({ ...line, rank: mod.maxRank != null ? b.rank : null, quantity: b.count, why: `${why}; ${b.count} more for ${buildsNamed(b.builds, false)}`, hold: { why: `Kept for ${buildsNamed(b.builds)}`, takeDown: false, lower: true }, rule: "mods.build", ruleText: "Saved build" });
      }
      for (const x of spares) {
        const b = forBuilds.find((y) => y.rank === x.rank);
        out.push({
          ...line,
          rank: mod.maxRank != null ? x.rank : null,
          quantity: x.count,
          why: b ? `${why}; ${b.count} more for ${buildsNamed(b.builds, false)}` : why,
          rule: fam ? `mods.${fam}` : "mods.keep",
          ruleText: label ? `${label} ${k}` : `Keep ${k}`,
        });
      }
    }
  }

  if (r.imprints.on) {
    // Every imprint you hold, by breed, less the ones kept: warframe.market lists them under the companion's path.
    const k = r.imprints.keep;
    for (const row of inventoryRows(m)) {
      if (row.kind !== "imprint" || !row.marketName || row.quantity - k <= 0) continue;
      out.push({ kind: "imprint", cat: "imprints", name: row.marketName, unique: row.unique, rank: null, quantity: row.quantity - k, why: k ? `${row.quantity} held, ${k} kept to breed` : `${row.quantity} held: an imprint only hatches a companion`, rule: k ? "imprints.keep" : "imprints.all", ruleText: k ? `Keep ${k}` : "Breeding only" });
    }
  }

  const looseGear = r.gear.on && r.gear.sellAs !== "sets";
  // The relic choices read as the rows read them: one that isn't true or false is the usual one.
  const relicsAre = relicChoicesOf(r.relics);
  if (looseGear || r.relics.on || r.resources.on) {
    for (const row of spareRows(m, index, sell, rate, advice.squad ?? 1, drops, relicsAre)) {
      if (!otherSpare(row)) continue;
      const { cat, family } = spareCategoryOf(row);
      if (cat === "gear" ? !looseGear : cat === "relics" ? !r.relics.on : !r.resources.on || (family !== "veiled" && !r.resources.families[family as ResourceFamily])) continue;
      const kind: BulkKind = "other";
      const extra = extraKeepOf(r, row);
      const spare = rowSpareUnder(r, row);
      if (spare <= 0) {
        // Every copy waits for a set (a Lato Vandal part): a listing of yours for it comes down.
        if (row.spare <= 0 && row.forSet > 0 && row.keep === row.forSet) out.push({ kind, cat, family, name: row.name, unique: row.unique, rank: null, subtype: row.subtype, quantity: row.forSet, why: `${row.quantity} held`, hold: { why: row.why, takeDown: true }, rule: `${cat}.saving`, ruleText: "Saving for a set" });
        // A relic a relic rule keeps back: the plan says which, in the words of its choice. A
        // listing of yours for it is left as you listed it, as before these lines were shown.
        else if (row.kind === "relic" && row.spare <= 0 && row.relicHold?.length) out.push(relicHeld(row));
        // The last copy of a part the item data doesn't say the use of: shown as kept, with why.
        else if (row.unknown) out.push({ kind, cat, family, name: row.name, unique: row.unique, rank: null, subtype: row.subtype, quantity: row.quantity, why: `${row.quantity} held`, hold: { why: UNKNOWN_PART, takeDown: false }, rule: `${cat}.unplaced`, ruleText: "Can't place it" });
        continue;
      }
      // Copies that go out inside a whole set (weapon sets, then parts) aren't listed again on their own.
      const loose = spare - (cat === "gear" && r.gear.sellAs === "setsFirst" ? row.inSets : 0);
      if (loose <= 0) continue;
      const kept = row.keep + extra;
      const why = kept ? `${row.quantity} held, ${kept} kept: ${row.why}${extra ? ` (${extra} more on Sell spares)` : ""}` : `${row.quantity} held: ${row.why.charAt(0).toLowerCase()}${row.why.slice(1)}`;
      // Shown, never put up; a listing of yours for it is left as you listed it, or lowered to the
      // copies counted as spare when it offers more: what is known to be kept stays off sale. Asked
      // before how often it sells: a slow one, or one with no trade count yet, is held the same way.
      if (row.unplaced || row.unknown) {
        out.push({ kind, cat, family, name: row.name, unique: row.unique, rank: null, subtype: row.subtype, quantity: loose, why, hold: { why: row.unplaced ? UNPLACED_PRIME : UNKNOWN_PART, takeDown: false, lower: true }, rule: `${cat}.unplaced`, ruleText: "Can't place it" });
        continue;
      }
      // Relics have no trade count of their own: what they sell for decides, and cracking may beat
      // it (unless relics worth more cracked may go too).
      if (row.kind === "relic" ? !relicsAre.crackToo && row.crack != null && row.price != null && row.crack >= row.price : (row.tradesPerDay ?? 0) < 1) continue;
      // A relic that goes only because relics worth more cracked may go too (or its crack value is unknown).
      const anyway = row.kind === "relic" && relicsAre.crackToo &&(row.crack == null || (row.price != null && row.crack >= row.price));
      const builds = cat === "gear" || family === "gems" || family === "other" || family === "lenses";
      const ruleText =
        cat === "relics" ? (extra ? `Keep ${extra}` : anyway ? "Worth more cracked too" : "Beats a crack")
        : family === "veiled" ? "Veiled riven"
        : extra ? (builds ? `Builds + ${extra}` : `Keep ${extra}`)
        : family === "captura" ? "One kept"
        : row.keep ? "Beyond builds"
        : builds ? "Builds don't need it" : "Not needed";
      out.push({
        kind,
        cat,
        family,
        name: row.name,
        // The game's path finds internally named parts; relics and veiled rivens go by name.
        unique: row.kind === "relic" || row.type === "Veiled riven" ? null : row.unique,
        rank: null,
        subtype: row.subtype,
        quantity: loose,
        // No crack value with "worth more cracked too": nothing then holds the price above it.
        crack: row.kind === "relic" && !relicsAre.crackToo ? row.crack : undefined,
        ...(row.crackGuess ? { crackGuess: row.crackGuess } : {}),
        why,
        each: row.price,
        rule: cat === "relics" ? (extra ? "relics.keep" : anyway ? "relics.crackToo" : "relics.crack") : `${cat}.${family ?? "spare"}`,
        ruleText,
        // Rivens, veiled ones too, trade only at Mastery Rank 8 (the wiki's Trading page).
        ...(family === "veiled" ? rankHold(rivenShort(masteryRank), RIVEN_MR, "resources.rank") : {}),
      });
    }
  }

  // Never sold: held back in every category, a listing of yours for it left as you listed it. A
  // part on the list holds back its set too, and a set its parts.
  if (index && r.neverSell.length) {
    const never = neverTest(r, m, index);
    for (const t of out) {
      if (t.hold && t.rule === "prime.ducats") continue;
      const it = resolve(index, t);
      const held = it && never(it);
      if (held) Object.assign(t, { hold: { why: neverWhy(held), takeDown: false }, rule: "never", ruleText: "Never sold" });
    }
  }
  return out;
}

/** A count and its platinum: what a row, or one family in it, would put up. */
export interface Tally {
  listings: number;
  plat: number;
}
/** What a row of Sell spares would put up, what its price minimum leaves out, and by family. */
export interface CategoryTally extends Tally {
  /** Listings left out because they sell for under your minimum. */
  under: number;
  families: Partial<Record<SpareFamily, Tally>>;
}
export type SparesTally = Record<SpareCategory, CategoryTally>;

const emptyTally = (): SparesTally => Object.fromEntries(SPARE_CATEGORIES.map((c) => [c, { listings: 0, plat: 0, under: 0, families: {} }])) as unknown as SparesTally;
const addTo = (t: CategoryTally, family: SpareFamily | undefined, plat: number) => {
  t.listings++;
  t.plat += plat;
  if (!family) return;
  const f = (t.families[family] ??= { listings: 0, plat: 0 });
  f.listings++;
  f.plat += plat;
};

export interface PreviewContext extends SpareContext {
  advice: DucatOptions;
  minPrice: number;
  /** Category minimums, each replacing minPrice for its category (sparesRules.ts, minimumFor). */
  minByCategory?: MinByCategory;
}

/**
 * What each row of Sell spares would list before a plan is made: every row as if ticked (an
 * unticked row shows what ticking it would add), under its own options, at the daily prices. The
 * same targets the plan starts from; what the plan then leaves out at the cheapest price in game
 * (or the 100-listing limit) it says itself.
 */
export function sparesPreview(c: PreviewContext, rules: SparesRules): SparesTally {
  const out = emptyTally();
  const m = c.model;
  const seen = new Set<string>();
  for (const t of sellTargets(m, allOn(rules), c.advice, c.index, c.sell, c.drops, c.masteryRank ?? null)) {
    if (t.hold || t.noNew) continue;
    const cat = catOfTarget(t);
    const it = c.index ? resolve(c.index, t) : null;
    if (c.index && !it) continue;
    const rank = it ? (it.maxRank != null ? (t.rank ?? 0) : null) : t.rank;
    const subtype = t.subtype ?? it?.subtypes?.[0] ?? null;
    // Counted once, as the plan counts it.
    const key = `${it?.id ?? t.name}|${rank ?? ""}|${subtype ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const each = t.each ?? (it ? referencePrice(m, it, rank, subtype) : m.price(t.name));
    if (each == null) continue;
    if (it && (t.kind === "part" || t.kind === "set")) {
      const duc = ducatWorth(m, it, c.advice.platPerDucat);
      if (duc != null && ducatsBeat(each, duc)) continue;
    }
    if (t.crack != null && each <= t.crack) continue;
    // The item's own category decides, as repricing and the listing form judge it (minimumForItem).
    if (each < (it ? minimumForItem(c, m, it) : minimumFor(c, cat))) {
      out[cat].under++;
      continue;
    }
    addTo(out[cat], t.family, each * t.quantity);
  }
  return out;
}

/** The same, from a plan: its new and changed listings by row, and what its minimum left out. */
export function planTally(actions: BulkAction[]): SparesTally {
  const out = emptyTally();
  for (const a of actions) {
    if (!a.cat) continue;
    if (a.type === "create" || a.type === "update") addTo(out[a.cat], a.family, a.quantity * a.platinum);
    else if (a.type === "skip" && a.rule === "plan.min") out[a.cat].under++;
  }
  return out;
}

/**
 * When something's ducats are worth more to you than what it sells for, at your own ducat rate
 * (Prime parts, Your rates): why, in words. Null when platinum wins, or it has no ducats.
 */
/**
 * What a prime part, or a prime set (every part in it), is worth to you as ducats, in platinum at
 * your rate; null for anything else. A listing at or under it is better sold for ducats.
 */
export function ducatWorth(m: Model, it: MarketItem, platPerDucat: number): number | null {
  if (!(platPerDucat > 0)) return null;
  const part = m.partByName.get(it.name)?.[0];
  if (part?.ducats) return part.ducats * platPerDucat;
  if (it.tags?.includes("set") && it.gameRef) {
    const parts = m.partsByParent.get(it.gameRef);
    const ducats = parts?.reduce((n, p) => n + p.ducats * p.required, 0) ?? 0;
    return ducats > 0 ? ducats * platPerDucat : null;
  }
  return null;
}

/**
 * Platinum has to beat a prime part's or set's ducats clearly to be worth a trade: by a fifth of
 * their worth and at least 2p. Close to its ducats, it goes for ducats (no buyer to wait for, no
 * trade to spend).
 */
export const DUCAT_EDGE = 0.2;
export const DUCAT_EDGE_MIN = 2;
/** The least platinum that beats ducats worth `worth` to you, by the edge above. */
export const platToBeat = (worth: number) => worth + Math.max(DUCAT_EDGE_MIN, worth * DUCAT_EDGE);
/** The first whole price that beats ducats worth `worth` (a hair of float error forgiven: 33.000…01 is 33). */
const firstWholeAbove = (worth: number) => Math.ceil(platToBeat(worth) - 1e-9);
/**
 * Ducats worth `worth` to you win over selling at `plat`: worth more, or too close to call. Judged
 * by the same whole price aboveDucats gives, so the floor a listing is held at always passes.
 */
export const ducatsBeat = (plat: number, worth: number) => plat < firstWholeAbove(worth);
/** The least a prime part or set is listed or repriced at: the first whole price that beats its ducats. */
export const aboveDucats = (worth: number | null) => (worth == null ? null : firstWholeAbove(worth));

export function ducatsWin(plat: number | null, ducats: number, advice: DucatOptions): string | null {
  if (!ducats || plat == null || !(advice.platPerDucat > 0)) return null;
  const worth = ducats * advice.platPerDucat;
  const words = `${ducats} ducats are ~${Math.round(worth * 10) / 10}p to you, its price is ${Math.round(plat * 10) / 10}p`;
  if (worth >= plat) return `Worth more as ducats: ${words}`;
  return ducatsBeat(plat, worth) ? `Close to its ducats, so kept for them: ${words}` : null;
}

const OTHER_TAGS = ["relic", "gem", "fish", "scene", "simulacrum", "ayatan_sculpture", "ayatan_star", "blueprint", "component", "lens"];

/** Which category a listing of yours belongs to, if any of the four. */
export function kindOfItem(m: Model, it: MarketItem): BulkKind | null {
  const tags = it.tags ?? [];
  // Imprints share the companion's path; MyOrbiter counts them apart from your companions.
  if (tags.includes("imprint")) return m.imprints ? "imprint" : null;
  // Only sets MyOrbiter knows the parts of: the rest it can't count, so it doesn't manage them.
  if (tags.includes("set")) return it.gameRef && (m.partsByParent.has(it.gameRef) || gearSetParts(m, it.gameRef)) ? "set" : null;
  if (tags.includes("arcane_enhancement")) return "arcane";
  if (/ \(Veiled\)$/.test(it.name)) return "other";
  if (tags.includes("mod")) return "mod";
  if (m.partByName.has(it.name)) return "part";
  // Everything else MyOrbiter counts: never built gear, which can't be traded once built.
  if (OTHER_TAGS.some((t) => tags.includes(t)) && !tags.includes("warframe") && !tags.includes("set")) return "other";
  return null;
}

/**
 * Which row of Sell spares a listing's item belongs to, by its kind and tags: prime sets and parts,
 * weapon sets and parts (anything else built from parts), relics, resources. Null when MyOrbiter
 * doesn't count it.
 */
export function catOfItem(m: Model, it: MarketItem, kind: BulkKind | null = kindOfItem(m, it)): SpareCategory | null {
  if (!kind) return null;
  if (kind === "set") return it.gameRef && m.partsByParent.has(it.gameRef) ? "prime" : "gear";
  if (kind !== "other") return CAT_OF_KIND[kind];
  const tags = it.tags ?? [];
  if (tags.includes("relic")) return "relics";
  if (/ \(Veiled\)$/.test(it.name) || ["gem", "fish", "scene", "simulacrum", "ayatan_sculpture", "ayatan_star", "lens"].some((t) => tags.includes(t))) return "resources";
  return tags.includes("component") || tags.includes("blueprint") ? "gear" : "resources";
}

/**
 * The lowest price MyOrbiter lists or reprices an item at: its Sell spares category's minimum,
 * or the global one (also for things outside every category).
 */
export function minimumForItem(s: { minPrice: number; minByCategory?: MinByCategory | null }, m: Model | null, it: MarketItem): number {
  return minimumFor(s, m ? catOfItem(m, it) : catOfTags(it));
}
/** Without a collection read: the categories warframe.market's tags settle alone (anything else, the global minimum). */
function catOfTags(it: MarketItem): SpareCategory | null {
  const tags = it.tags ?? [];
  if (tags.includes("relic")) return "relics";
  if (tags.includes("imprint")) return "imprints";
  if (tags.includes("arcane_enhancement")) return "arcanes";
  if (tags.includes("mod") && !/ \(Veiled\)$/.test(it.name)) return "mods";
  return null;
}

/**
 * Whether the plan looks after your listings of an item: its row is ticked, and for sets and parts
 * the row sells that way (Whole sets leaves part listings be; Parts only, set listings). Listings
 * you set to be left alone or hid are left alone whatever this says.
 */
export function managedBy(r: SparesRules, m: Model, it: MarketItem): boolean {
  const kind = kindOfItem(m, it);
  const cat = catOfItem(m, it, kind);
  if (!cat || !r[cat].on) return false;
  if (cat === "prime") return kind === "set" ? r.prime.sellAs !== "parts" : r.prime.sellAs !== "sets";
  if (cat === "gear") return kind === "set" ? r.gear.sellAs !== "parts" : r.gear.sellAs !== "sets";
  return true;
}

/**
 * Where a line of the plan belongs and the rule that decided it, for the review list: its row on
 * Sell spares (null for a listing MyOrbiter doesn't count), the family inside it, a rule id
 * ("mods.keep", "plan.min") and the rule in a few words ("Keep 2", "Under 10p").
 */
export interface Ruled {
  cat?: SpareCategory | null;
  family?: SpareFamily;
  rule?: string;
  ruleText?: string;
}

export type BulkAction = Ruled &
  (
    | { type: "create"; kind: BulkKind; item: MarketItem; rank: number | null; subtype: string | null; quantity: number; platinum: number; why: string; priceWhy: string }
    | { type: "update"; kind: BulkKind; item: MarketItem; order: MyOrder; quantity: number; platinum: number; why: string; priceWhy: string }
    | { type: "remove"; kind: BulkKind; item: MarketItem; order: MyOrder; why: string }
    | {
        type: "skip";
        kind: BulkKind;
        name: string;
        rank: number | null;
        why: string;
        subtype?: string | null;
        /** warframe.market's item, when it's known: what Never sell and Sell again go by. */
        itemId?: string;
        /** Copies that would have gone, and each at the price that decided it, when known. */
        quantity?: number;
        each?: number | null;
      }
  );

/**
 * One line of the plan, the same from one plan to the next: a new listing by its item, rank and
 * variant, a change or removal by the listing. What Skip this time remembers.
 */
export function actionKey(a: BulkAction): string {
  if (a.type === "create") return `c|${a.item.id}|${a.rank ?? ""}|${a.subtype ?? ""}`;
  if (a.type === "skip") return `s|${a.itemId ?? a.name}|${a.rank ?? ""}|${a.subtype ?? ""}`;
  return `${a.type === "update" ? "u" : "r"}|${a.order.id}`;
}
/** The item a line lists or changes, when known. */
export const actionItemId = (a: BulkAction): string | null => (a.type === "skip" ? (a.itemId ?? null) : a.item.id);

/** warframe.market's cap on how many orders one account can have up at once. */
export const LISTING_LIMIT = 100;
/**
 * The orders an account may have up at once: 100, or no limit for a patron ("Only patrons can have
 * more than 100 orders at once."), told by `subscription` on the signed-in profile.
 */
export const orderLimit = (me: Pick<Me, "subscription"> | null | undefined): number => (me?.subscription === true ? Infinity : LISTING_LIMIT);
/**
 * Why a one-item form (the listing form, the buy form) sends nothing with no room left: the 100
 * hold sell listings and buy orders together, so both are counted. The form adds what to do.
 */
export function noRoomWords(listings: number, buys: number, notKnown = 0): string {
  const count = (n: number, one: string) => (n === 0 ? `no ${one}s` : `${n} ${one}${n === 1 ? "" : "s"}`);
  const words = `warframe.market allows ${LISTING_LIMIT} orders, sell listings and buy orders together, and you have ${count(listings, "sell listing")} and ${count(buys, "buy order")}`;
  // A buy order post with no answer yet may have gone up: it counts as one.
  return notKnown > 0 ? `${words}, and a buy order whose post got no answer yet` : words;
}
export const LIMIT_WHY = `Over warframe.market's ${LISTING_LIMIT}-listing limit: your other listings are worth more`;
export const LIMIT_WHY_TRADES = `Over warframe.market's ${LISTING_LIMIT}-listing limit: your other listings sell more often`;
/** How the plan ends the reason for a listing of yours it leaves up though a rule wouldn't have made it. */
export const AS_LISTED = "left as you listed it";

export interface BulkContext {
  model: Model;
  index: MarketIndex;
  orders: MyOrder[];
  me: Me;
  books: Record<string, BookOrder[] | undefined>;
  /** Never list or keep a listing under this price, unless its category has its own minimum. */
  minPrice: number;
  /** Category minimums, each replacing minPrice for its category (sparesRules.ts, minimumFor). */
  minByCategory?: MinByCategory;
  minShare: number;
  floors: Record<string, number>;
  paused: Record<string, boolean>;
  /** Orders that aren't sell listings (buy orders): they count toward the limit too. */
  otherOrders?: number;
  /** The account's order limit (orderLimit): Infinity for a patron. Defaults to LISTING_LIMIT. */
  limit?: number;
  /** Which veiled rivens and relics count as spare (see SellChoices). */
  sell?: SellChoices;
  /** Your ducat rate: a prime part or set worth more as ducats comes off the market. */
  advice?: DucatOptions;
  /** What you got of each part lately (core/drops.ts): which parts wait for a set. */
  drops?: ReadonlyMap<string, number>;
  /** The platform the relic choices go by in the plan's last counts (SpareContext). Absent: the usual choices. */
  platform?: string | null;
  /** The time the daily prices' age is counted at (priceFor, market.ts › dailyReferenceOld). Absent: now. */
  now?: number;
}

/** The market item for a target, or null when warframe.market doesn't trade it. */
export function resolve(idx: MarketIndex, t: SellTarget): MarketItem | null {
  return findItem(idx, t.name, t.unique);
}

/**
 * Clearly under your minimum by its daily price (less than half of it): not worth fetching its
 * order book to find out. Saves most of the time on a collection of cheap mods.
 */
export function cheapByMedian(m: Model, it: MarketItem, rank: number | null, minPrice: number, subtype: string | null = it.subtypes?.[0] ?? null): number | null {
  const ref = referencePrice(m, it, rank, subtype);
  return ref != null && ref < minPrice / 2 ? ref : null;
}

/**
 * Whether the daily prices know a mod or arcane at all: a price for it unranked or maxed. A rank
 * they have no price for (a rank-3 mod) doesn't count: the item is known.
 */
export function hasDailyPrice(m: Model, it: MarketItem): boolean {
  return m.price(it.name) != null || m.priceMax(it.name) != null;
}

/**
 * Whether the item catalog lists a market item: by its game path (a set's is its item's), as a
 * component of an item it lists, as an item's own blueprint, or by its name or a Prime part's trade
 * name. One it doesn't is a new update's, before the catalog has it.
 */
export function inItemCatalog(m: Model, it: MarketItem): boolean {
  if (it.gameRef && placedByPath(m, it.gameRef)) return true;
  return m.catalogNames.has(it.name) || m.partByName.has(it.name);
}

/**
 * A new mod or arcane (one the catalog doesn't list yet) the daily prices don't know yet: the plan
 * makes no new listing of it (bulkPlan). A catalogued one without a daily price goes on as before.
 */
export const noDailyPriceYet = (m: Model, kind: BulkKind, it: MarketItem) => (kind === "mod" || kind === "arcane") && !hasDailyPrice(m, it) && !inItemCatalog(m, it);

/** priceFor's reason when nobody is in game and the daily price is too old to propose one. */
export const OLD_PRICE_WHY = "nobody in game, and the daily price is too old to propose one";

/** The price to ask: the cheapest seller in game, held at your floors; with nobody in game, the daily price (none while it's too old). `goes`: that price before any floor. */
export function priceFor(c: BulkContext, it: MarketItem, rank: number | null, subtype: string | null, book: BookOrder[], existing: MyOrder | null = null): { price: number | null; why: string; value: number | null; goes: number | null } {
  const probe: MyOrder = { id: "", itemId: it.id, type: "sell", platinum: 0, quantity: 1, rank, subtype, visible: true, updatedAt: null };
  // Your own floor for this listing, read as repricing and Orders read it (ownFloor): Orders keeps
  // it under the listing's own key, whose variant may be unnamed (null) where the probe names the
  // default one.
  const def = it.subtypes?.[0] ?? null;
  const floor0 = (existing ? ownFloor(c.floors, existing, def) : null) ?? ownFloor(c.floors, probe, def);
  const relic = !!it.tags?.includes("relic");
  const rule: FloorRule = { floor: floor0, minShare: c.minShare, reference: referencePrice(c.model, it, rank, subtype), atLeast: priceAtLeast(c.model, it, subtype), defaultSubtype: it.subtypes?.[0] ?? null };
  const comp = competitor(probe, book, c.me, rule.defaultSubtype ?? null);
  // Relics: what one sells for now, not what a few lucky ones sold for.
  const value = relic ? marketValue(rule.reference, comp) : rule.reference;
  const floor = Math.max(1, rule.floor ?? 0, shareFloor(value, rule.minShare), shareFloor(rule.atLeast ?? null, rule.minShare));
  const held = "held at your floor";
  const old = dailyReferenceOld(c.model, it, c.now, subtype);
  if (comp.price != null) {
    // A daily price too old (market.ts › dailyReferenceOld) never sets it this way: a relic goes by
    // what sellers on the site ask now, anything else matches the sellers (overAskedReference).
    const sells = overAsked(comp.price, overAskedReference(value, comp, old, relic));
    const goes = sells ?? comp.price;
    if (sells != null) return sells >= floor ? { price: sells, why: old ? `what sellers on the site ask: in game it's ${comp.price}p and up, far above that` : `${relic ? "what it sells for" : "its daily price"}: in game it's ${comp.price}p and up, far above that`, value, goes } : { price: floor, why: held, value, goes };
    return comp.price >= floor ? { price: comp.price, why: `cheapest in game: ${comp.cheapest?.name ?? "?"}`, value, goes } : { price: floor, why: held, value, goes };
  }
  // Nobody in game and the daily price too old: no price is proposed, for a relic too (what sellers
  // offline ask is no price to propose: with one or two of them it is the dearer ask), and the
  // player lists it at a price of their own.
  if (old) return { price: null, why: OLD_PRICE_WHY, value, goes: null };
  if (value != null) return { price: Math.max(floor, Math.round(value)), why: !relic ? "nobody in game: the daily price" : rule.reference != null && value < rule.reference ? "nobody in game: what sellers on the site ask" : "nobody in game: what it sold for lately", value, goes: Math.round(value) };
  return { price: null, why: "no price to go by", value, goes: null };
}

/**
 * The plan as Apply sends it: without the lines skipped this time (by actionKey), and without a
 * new or changed listing of anything on the never-sell list (put there while looking it over):
 * the item ids on it, or a test that also holds back a set by its parts and parts by their set.
 */
export function toApply(actions: BulkAction[], skipped: ReadonlySet<string>, never: ReadonlySet<string> | ((it: MarketItem) => unknown)): BulkAction[] {
  const held = typeof never === "function" ? never : (it: MarketItem) => never.has(it.id);
  return actions.filter((a) => !skipped.has(actionKey(a)) && !((a.type === "create" || a.type === "update") && held(a.item)));
}

/**
 * One line per change, to tell whether two plans would do the same thing. An update names the copies
 * its listing has as well: a listing lowered since the plan (a sale) makes it another plan.
 */
export function planSignature(actions: BulkAction[]): string {
  return actions
    .filter((a) => a.type !== "skip")
    .map((a) => (a.type === "create" ? `c|${a.item.id}|${a.rank}|${a.quantity}|${a.platinum}` : a.type === "update" ? `u|${a.order.id}|${a.order.quantity}|${a.quantity}|${a.platinum}` : a.type === "remove" ? `r|${a.order.id}` : ""))
    .sort()
    .join("\n");
}

/** A line's rule when the plan decided it, not the category's keep rule. */
const PLAN_RULE = {
  market: { rule: "plan.market", ruleText: "Not on the market" },
  twice: { rule: "plan.twice", ruleText: "Counted once" },
  alone: { rule: "plan.alone", ruleText: "Left alone" },
  hidden: { rule: "plan.hidden", ruleText: "Hidden" },
  unread: { rule: "plan.unread", ruleText: "No prices" },
  noPrice: { rule: "plan.noprice", ruleText: "No price" },
  held: { rule: "plan.held", ruleText: "What you hold" },
  ducats: { rule: "prime.ducats", ruleText: "Ducats" },
  crack: { rule: "relics.crack", ruleText: "Worth cracking" },
  hard: { rule: "plan.hard", ruleText: "Always kept" },
  listed: { rule: "plan.listed", ruleText: "As you listed" },
  incomplete: { rule: "plan.incomplete", ruleText: "Read incomplete" },
  never: { rule: "never", ruleText: "Never sold" },
} as const;
const minRule = (min: number) => ({ rule: "plan.min", ruleText: `Under ${min}p` });

/**
 * The changes, for the ticked categories only, each with its row and the rule that decided it.
 * Listings you set to be left alone, or hid, are never touched. One for something you never sell
 * (or a set or part it holds back) gets a line lowering it to what you hold, but `toApply` keeps
 * that line out of what is sent; only its removal, when you hold none, goes. Nothing counted from a
 * kind the last read looks to have missed (readKinds.ts) is listed, changed or taken down.
 */
export function bulkPlan(c: BulkContext, rules: PlanRules, targets: SellTarget[]): BulkAction[] {
  const r = rulesV2(rules);
  // Never sold (by itself, by a part of a set or by its set): a listing of yours for it is left as
  // you listed it, even past the listing limit.
  const never = neverTest(r, c.model, c.index);
  const doubt = (it: MarketItem) => readDoubt(c.model, it);
  const looksAfter = (it: MarketItem) => managedBy(r, c.model, it) && !never(it);
  const managed = (it: MarketItem) => looksAfter(it) && !doubt(it);
  const leaveUnread = (kind: BulkKind, it: MarketItem, o: MyOrder, why: string, tag: Ruled) =>
    actions.push({ type: "skip", kind, name: it.name, itemId: it.id, rank: it.maxRank != null ? (o.rank ?? 0) : null, subtype: o.subtype, quantity: o.quantity, each: o.platinum, why: `${upper(why)}: ${AS_LISTED} until a later read agrees`, ...tag, ...PLAN_RULE.incomplete });
  const actions: BulkAction[] = [];
  const claimed = new Set<string>();
  const planned = new Map<string, BulkKind>();
  const keyOf = (it: MarketItem, rank: number | null, subtype: string | null) => `${it.id}|${it.maxRank != null ? (rank ?? 0) : ""}|${subtype ?? it.subtypes?.[0] ?? ""}`;
  const orderKey = (o: MyOrder, it: MarketItem) => keyOf(it, o.rank, o.subtype);
  const spareCtx: SpareContext = { ...c, rules: r };
  /**
   * A listing of yours that a rule (your minimum, the copies MyOrbiter keeps) wouldn't have made:
   * it stays up as you listed it, only lowered to what you hold, and the plan says why.
   */
  const leaveListed = (kind: BulkKind, it: MarketItem, o: MyOrder, why: string, tag: Ruled) => {
    const held = heldFor(c.model, it, o);
    if (held != null && held <= 0) actions.push({ type: "remove", kind, item: it, order: o, why: "You don't hold any now", ...tag, ...PLAN_RULE.held });
    else if (held != null && held < o.quantity) actions.push({ type: "update", kind, item: it, order: o, quantity: held, platinum: o.platinum, why: `You hold ${held} now`, priceWhy: "price kept", ...tag, ...PLAN_RULE.held });
    else actions.push({ type: "skip", kind, name: it.name, itemId: it.id, rank: it.maxRank != null ? (o.rank ?? 0) : null, subtype: o.subtype, quantity: o.quantity, each: o.platinum, why: `${why}: ${AS_LISTED}`, ...tag });
  };
  /** Your listings as the plan so far leaves them: what a new or raised one is counted against. */
  const listedNow = (): (Listed & { id: string })[] => {
    const now = new Map(c.orders.map((o) => [o.id, { id: o.id, itemId: o.itemId, rank: o.rank, subtype: o.subtype, quantity: o.quantity }]));
    for (const a of actions) {
      if (a.type === "remove") now.delete(a.order.id);
      else if (a.type === "update") now.set(a.order.id, { ...now.get(a.order.id)!, quantity: a.quantity });
      else if (a.type === "create") now.set(`+${keyOf(a.item, a.rank, a.subtype)}`, { id: "", itemId: a.item.id, rank: a.rank, subtype: a.subtype, quantity: a.quantity });
    }
    return [...now.values()];
  };
  /** The items whose listings take copies from this one's: the arcane itself at other ranks, a set's parts, a part's sets. */
  const linkedIds = (kind: BulkKind, it: MarketItem): Set<string> => {
    const links = kind === "arcane" ? [{ item: it }] : kind === "set" ? (partsOfSet(c.model, c.index, it) ?? []) : kind === "part" || kind === "other" ? setsOfPart(c.model, c.index, it) : [];
    return new Set(links.flatMap((l) => (l.item ? [l.item.id] : [])));
  };

  for (const target of targets) {
    const cat = catOfTarget(target);
    const where: Ruled = { cat, family: target.family };
    const own: Ruled = { ...where, rule: target.rule ?? `${cat}.spare`, ruleText: target.ruleText ?? "Spare" };
    const it = resolve(c.index, target);
    if (!it) {
      actions.push({ type: "skip", kind: target.kind, name: target.name, rank: target.rank, quantity: target.quantity, why: "Not on warframe.market", ...where, ...PLAN_RULE.market });
      continue;
    }
    // Ranked on warframe.market: a rank always (unranked is 0), even when MyOrbiter's catalog
    // doesn't know the item has ranks (Quick Thinking), so in-game rank-0 sellers count.
    const t = { ...target, rank: it.maxRank != null ? (target.rank ?? 0) : null };
    const subtype = t.subtype ?? it.subtypes?.[0] ?? null;
    const key = keyOf(it, t.rank, subtype);
    const skip = (why: string, tag: Ruled, each: number | null = t.each ?? null): BulkAction => ({ type: "skip", kind: t.kind, name: it.name, itemId: it.id, rank: t.rank, subtype, quantity: t.quantity, each, why, ...where, ...tag });
    // One thing is counted under one category only: a second target for it (a mod turning up under
    // resources too) would list the same copies twice.
    const first = planned.get(key);
    if (first) {
      actions.push(skip(`Already counted under ${KIND_LABEL[first]}`, PLAN_RULE.twice));
      continue;
    }
    planned.set(key, t.kind);
    // Sell spares lists empty Ayatan sculptures only: a filled one's listing is a listing of its own.
    const existing = c.orders.find((o) => o.itemId === it.id && orderKey(o, it) === key && !hasStars(o)) ?? null;
    if (existing) claimed.add(existing.id);
    if (existing && (isPaused(c.paused, existing) || !existing.visible)) {
      actions.push(existing.visible ? skip("Your listing is set to be left alone", PLAN_RULE.alone) : skip("Your listing is hidden: left as it is", PLAN_RULE.hidden));
      continue;
    }
    // What's held of it can't be told from this read: nothing new, and a listing stays as it is.
    const unread = doubt(it);
    if (unread) {
      if (existing) leaveUnread(t.kind, it, existing, unread, where);
      else actions.push(skip(`${upper(unread)}: not listed until a later read agrees`, PLAN_RULE.incomplete));
      continue;
    }
    // Never sold, whatever the category's rules say: a listing of yours for it stays as listed.
    const nh = never(it);
    const hold: SellTarget["hold"] = nh && !(t.hold && t.rule === "never") ? { why: neverWhy(nh), takeDown: false } : t.hold;
    const holdTag = hold && nh ? { ...where, ...PLAN_RULE.never } : own;
    if (hold && !(hold.lower && existing)) {
      if (existing && hold.takeDown) actions.push({ type: "remove", kind: t.kind, item: it, order: existing, why: hold.why, ...holdTag });
      else if (existing) leaveListed(t.kind, it, existing, hold.why, holdTag);
      else actions.push(skip(hold.why, holdTag));
      continue;
    }
    if (t.noNew && !existing) {
      actions.push(skip(t.noNew, own));
      continue;
    }
    // Copies counted once: what your other listings offer of the same copies (this arcane at
    // another rank, a set and the parts inside it), as the plan so far leaves them, is taken off.
    const linked = linkedIds(t.kind, it);
    if (linked.size) {
      const now = listedNow().filter((o) => !existing || o.id !== existing.id);
      const proven = now.some((o) => linked.has(o.itemId)) ? provenSpare(spareCtx, t.kind, it, t.rank, subtype) : null;
      if (proven) {
        const sameKey = (o: Listed) => o.itemId === it.id && keyOf(it, o.rank, o.subtype) === key;
        const same = now.filter(sameKey).reduce((n, o) => n + o.quantity, 0);
        const { free, across } = freeToList(spareCtx, t.kind, it, t.rank, proven, same, now.filter((o) => !sameKey(o)));
        if (across && free < t.quantity) {
          if (free <= 0) {
            const why = `Its spare copies are listed already: ${across}`;
            if (existing) leaveListed(t.kind, it, existing, why, { ...where, ...PLAN_RULE.twice });
            else actions.push(skip(why, PLAN_RULE.twice));
            continue;
          }
          t.quantity = free;
          t.why = `${t.why}; ${across}`;
        }
      }
    }
    const book = c.books[it.slug];
    const asked = book ? priceFor(c, it, t.rank, subtype, book, existing) : null;
    // Prime parts and sets: what the price you'd list at would fetch against its ducats, at the
    // cheapest in-game price (it can be well under the daily price the targets were judged by).
    const duc = (t.kind === "part" || t.kind === "set") && c.advice ? ducatWorth(c.model, it, c.advice.platPerDucat) : null;
    const ducatsWhy = duc != null && asked?.price != null && ducatsBeat(asked.price, duc) ? `At ${asked.price}p (${asked.why}) it's ${asked.price <= duc ? "worth more as ducats" : "too close to its ducats to sell"}: ~${Math.round(duc * 10) / 10}p to you` : null;
    // Listed, but nothing new goes up: it is never raised, so one whose ducats beat what sellers ask,
    // or the price it is listed at, comes down.
    const down = t.noNew && !hold && existing ? (ducatsWhy ?? ducatsFor(c, t.kind, it, existing)) : null;
    if (down && existing) {
      actions.push({ type: "remove", kind: t.kind, item: it, order: existing, why: down, ...where, ...PLAN_RULE.ducats });
      continue;
    }
    // Held, or nothing new goes up, but listed: never more than its spare copies, less what your
    // other listings offer of them; the price stays, and it is never raised.
    const kept = hold?.why ?? t.noNew;
    if (kept != null && existing) {
      const held = heldFor(c.model, it, existing);
      if (existing.quantity > t.quantity && (held == null || held > t.quantity)) actions.push({ type: "update", kind: t.kind, item: it, order: existing, quantity: t.quantity, platinum: existing.platinum, why: t.why, priceWhy: "price kept", ...holdTag });
      else leaveListed(t.kind, it, existing, kept, holdTag);
      continue;
    }
    // The item's own category decides, as repricing, the listing form and the last check judge it.
    const minCat = catOfItem(c.model, it);
    const min = minimumForItem(c, c.model, it);
    const minWords = minCat && c.minByCategory?.[minCat] != null ? `${min}p ${CATEGORY_WORD[minCat]} minimum` : `${min}p minimum`;
    const cheap = cheapByMedian(c.model, it, t.rank, min, subtype);
    if (cheap != null) {
      const why = `${it.tags?.includes("relic") ? "Sells for about" : "Its daily price is about"} ${Math.round(cheap)}p, under your ${minWords}`;
      if (existing) leaveListed(t.kind, it, existing, why, { ...where, ...minRule(min) });
      else actions.push(skip(why, minRule(min), cheap));
      continue;
    }
    // No new mod or arcane goes up before the daily prices know it (a new update's, the first
    // days): with no median to hold it at, it would follow the cheapest seller down to your
    // minimum. A listing you have of it is repriced as before.
    if (!existing && noDailyPriceYet(c.model, t.kind, it)) {
      actions.push(skip("No daily price yet: it goes up once warframe.market's daily prices have it", PLAN_RULE.noPrice));
      continue;
    }
    // What a built part is worth at least: it has no daily price of its own (priceAtLeast).
    const least = priceAtLeast(c.model, it, subtype);
    if (!asked) {
      // With no daily price to judge it by above, its listing still comes down to what you hold.
      if (existing && least != null) leaveListed(t.kind, it, existing, "Couldn't load its prices", { ...where, ...PLAN_RULE.unread });
      else actions.push(skip("Couldn't load its prices", PLAN_RULE.unread));
      continue;
    }
    if (ducatsWhy) {
      if (existing) actions.push({ type: "remove", kind: t.kind, item: it, order: existing, why: ducatsWhy, ...where, ...PLAN_RULE.ducats });
      else actions.push(skip(ducatsWhy, PLAN_RULE.ducats, asked.price));
      continue;
    }
    const { price, why: priceWhy, value, goes } = asked;
    // A relic that sells for no more than a crack of it is worth: crack it instead. What it
    // sells for is what sellers you could trade with ask, not a few lucky sales. Its price is never
    // held up at the crack value: nobody pays that while others ask less. A floor (the share of the
    // market value, or a typed one) is no price anyone pays either, so it is judged before them.
    const seen = value == null ? goes : goes == null ? value : Math.min(goes, value);
    // Orders and the listing form judge a listing of it by the sellers online or in game, in whole
    // platinum (market.ts › betterOpened). Where they would call it better opened it is kept here
    // too, at their figure: with nobody in game it would else go up at what it sold for lately, for
    // the next check to say so of, at a price Reprice then leaves alone. What the sellers in game
    // alone keep, as before, stays kept.
    const opened = t.crack != null && book ? betterOpened({ rank: t.rank, subtype }, book, c.me, { crack: t.crack, reference: referencePrice(c.model, it, t.rank, subtype), referenceOld: dailyReferenceOld(c.model, it, c.now, subtype), defaultSubtype: it.subtypes?.[0] ?? null }) : undefined;
    const worth = opened?.sells != null && (seen == null || opened.sells < seen) ? opened.sells : seen;
    if (worth != null && t.crack != null && worth <= t.crack) {
      const ref = subtype ?? "intact";
      const aRef = `${/^[aeiou]/.test(ref) ? "an" : "a"} ${ref}`;
      const at = `Goes for about ${Math.round(worth * 10) / 10}p`;
      const about = `about ${t.crackGuess?.worth ?? t.crack}p${t.crackGuess ? `; ${guessShort(t.crackGuess.names)}` : ""}`;
      const why = `${crackDepends(t.crackGuess, worth) ? `${at}: ${dependsWords(t.crackGuess)} (${aRef} crack is worth ${bothWorths(t.crackGuess, t.crack)}): kept` : `${at}, no more than ${aRef} crack is worth (${about}): kept to crack`}${relicHoldChoice(["crack"])}`;
      if (!existing) {
        actions.push(skip(why, PLAN_RULE.crack, worth));
        continue;
      }
      // A listing only the sellers online keep to crack, with a price to go by: but for them it
      // would be repriced below, to the spare count and a price no lower than the floor and
      // minimum. Its price doesn't follow what it sold for lately, and the rest of that holds: no
      // more copies stay up than are spare (none is added either), and one under the floor typed
      // for it or the minimum is raised to them, as repricing raises it (market.ts › plan, `yours`:
      // the share of the market value is no floor for a relic better opened). Its own floor is read
      // as priceFor reads it. Any other listing kept to crack stays as listed.
      const def = it.subtypes?.[0] ?? null;
      const floorOwn = ownFloor(c.floors, existing, def) ?? ownFloor(c.floors, { itemId: it.id, rank: t.rank, subtype }, def);
      const quantity = Math.min(existing.quantity, t.quantity);
      const platinum = Math.max(existing.platinum, floorOwn ?? 0, min);
      const held = heldFor(c.model, it, existing);
      const moved = !(seen != null && seen <= t.crack) && price != null && price >= min && (held == null || held >= quantity);
      if (moved && (quantity !== existing.quantity || platinum !== existing.platinum)) {
        const raised = platinum === existing.platinum ? "price kept" : floorOwn != null && floorOwn >= min ? "raised to your floor" : `raised to your ${minWords}`;
        actions.push({ type: "update", kind: t.kind, item: it, order: existing, quantity, platinum, why: quantity < existing.quantity ? `${why}: lowered to the ${quantity} spare` : why, priceWhy: raised, ...where, ...PLAN_RULE.crack });
      } else leaveListed(t.kind, it, existing, why, { ...where, ...PLAN_RULE.crack });
      continue;
    }
    // Where a built part's listing keeps its price, its copies still come down to the spare ones.
    const toSpare = (o: MyOrder): boolean => {
      const held = heldFor(c.model, it, o);
      if (o.quantity <= t.quantity || (held != null && held <= t.quantity)) return false;
      actions.push({ type: "update", kind: t.kind, item: it, order: o, quantity: t.quantity, platinum: o.platinum, why: t.why, priceWhy: "price kept", ...own });
      return true;
    };
    if (price == null && existing && least != null && toSpare(existing)) continue;
    if (price == null || price < min) {
      // No price (none known, or only a daily price too old to propose one): no price is sent. A
      // listing you have keeps its price (its quantity can still come down to what you hold); a
      // new one isn't listed, and the line says to list it yourself.
      const why = price == null ? (priceWhy === OLD_PRICE_WHY ? upper(OLD_PRICE_WHY) : "No price to go by") : `Its price would be ${price}p, under your ${minWords}`;
      const tag = price == null ? PLAN_RULE.noPrice : minRule(min);
      if (existing) leaveListed(t.kind, it, existing, why, { ...where, ...tag });
      else actions.push(skip(priceWhy === OLD_PRICE_WHY && price == null ? `${why}: list it yourself at a price you choose` : why, tag, price));
      continue;
    }
    // While what a built part is worth at least is under your minimum, its listing's price is never
    // lowered: the sellers alone would set it.
    if (existing && least != null && least < min && price < existing.platinum) {
      if (!toSpare(existing)) leaveListed(t.kind, it, existing, `Its daily price, built or as a blueprint, is about ${Math.round(least)}p, under your ${minWords}`, { ...where, ...minRule(min) });
      continue;
    }
    if (!existing) {
      actions.push({ type: "create", kind: t.kind, item: it, rank: it.maxRank != null ? t.rank : null, subtype, quantity: t.quantity, platinum: price, why: t.why, priceWhy, ...own });
    } else if (existing.quantity !== t.quantity || existing.platinum !== price) {
      actions.push({ type: "update", kind: t.kind, item: it, order: existing, quantity: t.quantity, platinum: price, why: t.why, priceWhy, ...own });
    }
  }

  // Other listings in a ticked category (ones you made yourself, or for spares that are gone):
  // never more than you hold. Removed when you hold none, lowered when you hold fewer, else kept.
  // One that lists copies the keep rules would hold back is your call: it stays, and the plan says so.
  for (const o of c.orders) {
    if (claimed.has(o.id) || !o.visible || isPaused(c.paused, o)) continue;
    const it = c.index.byId.get(o.itemId);
    if (!it || !looksAfter(it)) continue;
    const kind = kindOfItem(c.model, it)!;
    const where: Ruled = { cat: catOfItem(c.model, it, kind) };
    const unread = doubt(it);
    if (unread) {
      leaveUnread(kind, it, o, unread, where);
      continue;
    }
    // A weapon traded whole, still held but used: told on Orders, not taken for sold here.
    const gear = usedOf(c.model, it);
    if (gear?.used && o.quantity <= gear.held) continue;
    const held = heldFor(c.model, it, o);
    // null: MyOrbiter can't count it (a set it doesn't know the parts of, a renamed mod): leave it.
    if (held == null) continue;
    if (held <= 0) {
      actions.push({ type: "remove", kind, item: it, order: o, why: "You don't hold any now", ...where, ...PLAN_RULE.held });
      continue;
    }
    if (held < o.quantity) {
      actions.push({ type: "update", kind, item: it, order: o, quantity: held, platinum: o.platinum, why: `You hold ${held} now`, priceWhy: "price kept", ...where, ...PLAN_RULE.held });
      continue;
    }
    // A prime part or set now worth more to you as ducats than it sells for (at the price it's
    // listed at, or what it sells for if that's less): it comes down.
    const asDucats = c.advice && (kind === "part" || kind === "set") ? ducatsFor(c, kind, it, o) : null;
    if (asDucats) {
      actions.push({ type: "remove", kind, item: it, order: o, why: asDucats, ...where, ...PLAN_RULE.ducats });
      continue;
    }
    const rule = provenSpare(spareCtx, kind, it, o.rank, o.subtype);
    // Copies a hard rule holds back (Requiem mods while lich weapons are left, copies installed in a
    // build): a listing for them comes down to what can go, whoever made it. An earlier MyOrbiter
    // listed Requiem mods two to a name.
    if (rule?.cap != null && rule.cap < o.quantity) {
      if (rule.cap <= 0) actions.push({ type: "remove", kind, item: it, order: o, why: upper(rule.short), ...where, ...PLAN_RULE.hard });
      else actions.push({ type: "update", kind, item: it, order: o, quantity: rule.cap, platinum: o.platinum, why: `${upper(rule.short)}: lowered to the ${rule.cap} spare`, priceWhy: "price kept", ...where, ...PLAN_RULE.hard });
      continue;
    }
    if (rule && rule.spare < o.quantity) {
      actions.push({ type: "skip", kind, name: it.name, itemId: it.id, rank: it.maxRank != null ? (o.rank ?? 0) : null, subtype: o.subtype, quantity: o.quantity, each: o.platinum, why: `${upper(rule.kept)} would be kept: ${AS_LISTED}`, ...where, ...PLAN_RULE.listed });
    }
  }
  return fitLimit(c, managed, fitSameItem(c, actions), r.priority ?? "plat");
}

/**
 * warframe.market takes at most 3 orders for one item ("You can't create more than 3 orders for the
 * same item."): a relic at four refinements, or a mod at several ranks, is more. Your listings of
 * it that stay (hidden ones, ones left alone and starred sculptures included) take their places
 * first; the new ones worth the most fill what is left, and the rest are left out. Nothing of yours
 * comes down for this rule. Buy orders aren't counted: the plan knows them only as a number.
 */
export function fitSameItem(c: Pick<BulkContext, "orders">, actions: BulkAction[]): BulkAction[] {
  const removed = new Set(actions.flatMap((a) => (a.type === "remove" ? [a.order.id] : [])));
  const up = new Map<string, number>();
  for (const o of c.orders) if (!removed.has(o.id)) up.set(o.itemId, (up.get(o.itemId) ?? 0) + 1);
  const creates = new Map<string, Extract<BulkAction, { type: "create" }>[]>();
  for (const a of actions) if (a.type === "create") creates.set(a.item.id, [...(creates.get(a.item.id) ?? []), a]);
  const drop = new Map<BulkAction, string>();
  for (const [id, list] of creates) {
    const listed = up.get(id) ?? 0;
    const room = Math.max(0, SAME_ITEM_LIMIT - listed);
    if (list.length <= room) continue;
    const kept = [...list].sort((a, b) => b.quantity * b.platinum - a.quantity * a.platinum).slice(0, room);
    const taken = [listed ? `${listed} listing${listed === 1 ? "" : "s"} of yours` : "", kept.length ? `${kept.length} new one${kept.length === 1 ? "" : "s"} worth more` : ""].filter(Boolean).join(" and ");
    for (const a of list) if (!kept.includes(a)) drop.set(a, `warframe.market takes ${SAME_ITEM_LIMIT} orders at most for one item: ${taken} take${listed + kept.length === 1 ? "s" : ""} the places`);
  }
  if (!drop.size) return actions;
  return actions.map((a) => {
    const why = a.type === "create" ? drop.get(a) : undefined;
    if (a.type !== "create" || why == null) return a;
    return { type: "skip", kind: a.kind, name: a.item.name, itemId: a.item.id, rank: a.rank, subtype: a.subtype, quantity: a.quantity, each: a.platinum, why, cat: a.cat, family: a.family, rule: "plan.sameItem", ruleText: `${SAME_ITEM_LIMIT} of one item` };
  });
}

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A prime part's or set's ducats against what it sells for, at your rate: why it's better as
 * ducats, or null. A listing is judged at its own price when that's under the daily price (a set
 * listed at 5p sells for 5p, whatever the daily price says); a set by all its parts' ducats together.
 */
function ducatsFor(c: BulkContext, kind: BulkKind, it: MarketItem, o: MyOrder | null = null): string | null {
  if (!c.advice) return null;
  const median = c.model.price(it.name);
  const plat = o ? (median == null ? o.platinum : Math.min(o.platinum, median)) : median;
  if (kind === "part") {
    const part = c.model.partByName.get(it.name)?.[0];
    return part ? ducatsWin(plat, part.ducats, c.advice) : null;
  }
  const parts = it.gameRef ? c.model.partsByParent.get(it.gameRef) : undefined;
  if (!parts?.length) return null;
  return ducatsWin(plat, parts.reduce((n, p) => n + p.ducats * p.required, 0), c.advice);
}

/** What the keep rules are worked out from, for a plan or for one listing about to be made. */
export interface SpareContext {
  model: Model;
  index: MarketIndex | null;
  sell?: SellChoices;
  advice?: DucatOptions;
  drops?: ReadonlyMap<string, number>;
  /** The choices on Sell spares: their keep numbers, and what's never sold. Absent: the usual numbers. */
  rules?: SparesRules;
  /**
   * The platform (Settings → Platform). Sell spares' relic choices decide only on a PC, with its
   * Relics row ticked (spares.ts `relicChoicesIn`). Absent: not known to be a PC, so the usual
   * choices.
   */
  platform?: string | null;
  /** The player's Mastery Rank, when known: Legendary arcanes and rivens need a rank to trade (tradeRules.ts). */
  masteryRank?: number | null;
}

export interface ProvenSpare {
  /** Copies the keep rules leave you to sell, at this rank and variant. */
  spare: number;
  /** What's kept, in words ("your own copy and one to give away"). */
  kept: string;
  /** The rule, in a short sentence, for a notice ("Requiem mods are kept while Kuva and Tenet weapons are left"). */
  short: string;
  /**
   * The most a listing may keep up whoever made it, when a hard rule applies: Requiem and Antivirus
   * mods while lich weapons are left, copies installed in a build. Null: no hard rule.
   */
  cap: number | null;
}

const REQUIEM_RANKED = "a Requiem mod is sold only whole, unranked: a ranked copy has charges spent";

/** Whether `it` is a Requiem mod you hold copies of (by its path, else by name), whatever their rank. */
function heldRequiem(m: Model, it: MarketItem): boolean {
  if (it.gameRef && !REQUIEM_MOD.test(it.gameRef)) return false;
  let rows = it.gameRef ? (m.inventoryByBase.get(it.gameRef) ?? []) : [];
  if (!rows.length) rows = m.inventoryByName.get(it.name) ?? [];
  return rows.some((r) => r.quantity > 0 && REQUIEM_MOD.test(baseId(r.item_id)));
}

/** The spare rows the "other" rule counts by. The relic choices only while they decide: not on a console, nor with the Relics row unticked. */
const otherRows = (c: SpareContext) => spareRows(c.model, c.index, c.sell, c.advice?.platPerDucat ?? 0, c.advice?.squad ?? 1, c.drops, relicChoicesIn(c.rules?.relics, c.platform)).filter(otherSpare);

/**
 * Whether you hold copies of a Prime blueprint or part the item catalog can't place
 * (SpareRow.unplaced): the "other" rule finds nothing that needs them and calls every copy spare,
 * the one kept to build its item too, so MyOrbiter lists, raises and shows again none by itself.
 */
export const unplacedPart = (c: SpareContext, it: MarketItem): boolean => saysPrime(it) && kindOfItem(c.model, it) === "other" && otherRows(c).some((r) => r.name === it.name && r.unplaced);

/**
 * Whether you hold copies of a part or blueprint that isn't Prime and that the item data doesn't say
 * the use of (SpareRow.unknown): MyOrbiter lists, raises and shows again none by itself. Repricing
 * goes on as before.
 */
export const unknownPart = (c: SpareContext, it: MarketItem): boolean => kindOfItem(c.model, it) === "other" && otherRows(c).some((r) => r.name === it.name && r.unknown);

/**
 * Whether a listing of yours is of a Prime blueprint or part you hold under a path the item catalog
 * can't place, however TennoScope files it (as a blueprint, a Prime part, a resource) and whatever
 * else its item is tagged (a warframe's blueprint, which kindOfItem doesn't count). Not one the
 * part rule counts: it knows the copy to keep. Repricing by itself never lowers one. While the last
 * read looks to have missed its kind, one the catalog can't place counts as held.
 */
export function unplacedListing(c: SpareContext, it: MarketItem): boolean {
  if (!saysPrime(it)) return false;
  if (unplacedPart(c, it)) return true;
  if (!saysPart(it)) return false;
  const m = c.model;
  if ((m.ownedPartQty.get(it.name) ?? 0) > 0) return false;
  if (readDoubt(m, it) && !m.partByName.has(it.name) && !(it.gameRef && partPlaced(m, baseId(it.gameRef)))) return true;
  const held = [...(it.gameRef ? (m.inventoryByBase.get(it.gameRef) ?? []) : []), ...(m.inventoryByName.get(it.name) ?? [])];
  return held.some((r) => r.quantity > 0 && !partPlaced(m, baseId(r.item_id)));
}

/**
 * What the keep rules leave you to sell of an item at a rank and variant, or null when no rule
 * applies (MyOrbiter can't count it): a set and the parts to build anything unbuilt, two copies of
 * each mod (five of a Requiem or Antivirus mod while lich weapons are left, every one while that
 * isn't known), copies installed in a build never, the copies of your one maxed arcane. An arcane
 * at a rank between 0 and its max has a rule only `byHand` (the listing form, an edit). The copies of
 * a mod your saved builds use are kept too, but not `byHand`: that is the player's own call.
 */
export function provenSpare(c: SpareContext, kind: BulkKind, it: MarketItem, rank: number | null, subtype: string | null, byHand = false): ProvenSpare | null {
  const m = c.model;
  if (kind === "mod") {
    const mod = modRowFor(m, it);
    // A Requiem mod held only as used-up copies has no row (modRows counts the copies that can
    // still be used): still a hard rule, none of it goes, at any rank.
    if (!mod) return heldRequiem(m, it) ? { spare: 0, kept: "every copy: none can still be used", short: REQUIEM_RANKED, cap: 0 } : null;
    const at = (r: { rank: number }) => it.maxRank == null || r.rank === (rank ?? 0);
    const keep = c.rules ? modKeepOf(c.rules, mod) : (mod.keep ?? MOD_KEEP);
    const count = (rows: { rank: number; count: number }[]) => rows.filter(at).reduce((n, r) => n + r.count, 0);
    // By hand, and for the most a hard rule leaves up (`cap`): without the saved builds.
    const hand = count(modSpares({ ...mod, keep, builds: undefined }));
    const forBuilds = byHand ? [] : keptByBuilds({ ...mod, keep }).filter(at);
    const spare = hand - count(forBuilds);
    const installed = mod.ranks.filter(at).reduce((n, r) => n + (r.installed ?? 0), 0);
    const lich = /\/Immortal\/Antivirus/.test(mod.unique) ? "Antivirus mods are kept while Coda weapons are left to master" : "Requiem mods are kept while Kuva and Tenet weapons are left to master";
    const usual = keep === MOD_KEEP;
    // A Requiem mod above rank 0 has spent charges (requiemUsedUp): only whole copies are offered.
    const spent = mod.charges && it.maxRank != null && (rank ?? 0) > 0;
    if (spent) return { spare: 0, kept: "every copy at this rank", short: REQUIEM_RANKED, cap: 0 };
    const short = mod.keptFor
      ? keep === LICH_KEEP_ALL
        ? `${lich.split(" are kept")[0]} are all kept: which lich weapons you have left isn't known`
        : `${lich} (${keep} kept)`
      : installed
        ? `${installed} installed in a build; ${usual ? "your best copy and one to give away are kept" : `${keep} kept in all (Sell spares), one loose to give away`}`
        : usual ? "your best copy and one to give away are kept" : `${keep} of each are kept (Sell spares), your best counted`;
    // Installed copies: the count a listing was made from likely took them for loose ones.
    const kept = mod.keptFor ? mod.keptFor.split(":")[0].replace(/^\d+ kept/, `${keep} kept`) : installed ? `the ${installed} installed and one to give away` : usual ? "your own copy and one to give away" : `${keep} copies, your best counted`;
    const cap = mod.keptFor || installed ? hand : null;
    if (forBuilds.length) {
      // By the item alone: these words go to the log, and a build's title is the player's own text.
      const n = count(forBuilds);
      const builds = forBuilds.flatMap((b) => b.builds);
      const named = buildsNamed(builds, false);
      return { spare, kept: `${kept}, and ${n === 1 ? "the copy" : `the ${n} copies`} ${named} use${/^your saved builds /.test(named) ? "" : "s"}`, short: `${named} use${/^your saved builds /.test(named) ? "" : "s"} ${n === 1 ? "one" : n} of these; ${short}`, cap };
    }
    return { spare, kept, short, cap };
  }
  if (kind === "set") {
    const set = it.gameRef ? allSetRows(m, c.index).find((r) => r.unique === it.gameRef) : undefined;
    return set ? { spare: set.sellable, kept: "one set to build and master", short: "a set is kept while you still have it to build or master", cap: null } : null;
  }
  if (kind === "part") {
    const part = partRows(m, saveForSets(c.sell, c.advice?.platPerDucat ?? 0, c.drops)).find((r) => r.name === it.name);
    if (!part) return null;
    const build = buildCopies(part);
    const keepN = c.rules?.prime.keep ?? 0;
    const spare = Math.max(0, Math.min(part.spare, part.quantity - keepN));
    const kept = [build ? `the ${build > 1 ? "copies" : "copy"} to build ${buildsWhat(part)}` : "", part.forSet ? `${part.forSet} saved for the ${part.parentName} Set` : "", keepN > part.keep ? `${keepN} in all (Sell spares)` : ""].filter(Boolean).join(" and ");
    return { spare, kept: kept || "nothing", short: kept ? `${kept} ${part.keep === 1 && keepN <= 1 ? "is" : "are"} kept` : "nothing is kept", cap: null };
  }
  if (kind === "imprint") {
    const held = it.gameRef ? (m.imprints?.get(it.gameRef) ?? 0) : 0;
    const keepN = c.rules?.imprints.keep ?? 0;
    if (!m.imprints) return null;
    return keepN ? { spare: Math.max(0, held - keepN), kept: `${keepN} of the breed`, short: `${keepN} of each breed are kept (Sell spares)`, cap: null } : { spare: held, kept: "nothing", short: "imprints are all spare", cap: null };
  }
  if (kind === "other") {
    const rows = otherRows(c);
    const r = rows.find((x) => x.name === it.name && (x.subtype ?? "") === (subtype ?? it.subtypes?.[0] ?? "")) ?? rows.find((x) => x.name === it.name && !x.subtype);
    if (!r) return null;
    const extra = c.rules ? extraKeepOf(c.rules, r) : 0;
    const spare = c.rules ? rowSpareUnder(c.rules, r) : r.spare;
    const kept = r.keep + extra;
    const why = `${r.why.charAt(0).toLowerCase()}${r.why.slice(1)}${extra ? `, and ${extra} more (Sell spares)` : ""}`;
    return { spare, kept: kept ? `${kept} (${why})` : "nothing", short: kept ? `${kept} kept: ${why}` : "nothing is kept", cap: null };
  }
  const a = arcaneRowFor(m, it);
  if (!a) return null;
  const r = rank ?? 0;
  const k = c.rules?.arcanes.keepMaxed ?? 1;
  const yours = k === 1 ? "your maxed copy" : `your ${k} maxed copies`;
  // Whole maxed ones still to fuse count too: a listing made for them (Arcanes' List button) stays.
  if (r >= a.maxRank) return { spare: Math.max(0, Math.floor(a.copies / a.needed) - k), kept: yours, short: `${yours} ${k === 1 ? "is" : "are"} kept`, cap: null };
  if (r === 0) {
    const kept = a.complete ? (k === 1 ? "the copies your maxed one needs" : `the copies your ${k} maxed ones need`) : `the copies toward a maxed one (${a.copies}/${a.needed})`;
    return { spare: a.complete ? Math.min(a.unranked, Math.max(0, a.copies - k * a.needed)) : 0, kept, short: `${kept} are kept`, cap: null };
  }
  // A rank in between, listed by hand only: the copies held at it, as far as the copies beyond the
  // kept maxed ones go. Nothing automatic lists one (no keep rule, as before).
  if (byHand && r > 0 && r < a.maxRank) {
    const at = countHeld(m, it, { rank: r, subtype }) ?? 0;
    const kept = !a.complete ? `the copies toward a maxed one (${a.copies}/${a.needed})` : k === 1 ? "the copies your maxed one needs" : `the copies your ${k} maxed ones need`;
    return { spare: a.complete ? Math.min(at, Math.max(0, Math.floor((a.copies - k * a.needed) / copiesForRank(r)))) : 0, kept, short: `${kept} are kept`, cap: null };
  }
  return null;
}

/**
 * warframe.market takes at most 100 orders per account. When the plan would go over, the listings
 * worth the most platinum (quantity × price) win, or with `priority` "trades" the ones that sell
 * most often (trades a day, worth breaking ties): the rest of the new ones are left out, and the
 * rest of your existing ones in the ticked categories make way. Listings you set to be left
 * alone, hidden ones and ones outside the ticked categories are never moved: they just take a slot.
 * A listing comes down only to make room for a new one that wins, one for each new one kept at
 * most, the cheapest first: an account over the limit (a patron's read as an ordinary one, say)
 * never loses more listings than the plan puts up, and with nothing new to list keeps every
 * listing. A patron has no limit (`c.limit`, orderLimit).
 */
export function fitLimit(c: BulkContext, managed: (it: MarketItem) => boolean, actions: BulkAction[], priority: BulkRules["priority"] = "plat"): BulkAction[] {
  const limit = c.limit ?? LISTING_LIMIT;
  if (!(limit < Infinity)) return actions;
  const removed = new Set(actions.flatMap((a) => (a.type === "remove" ? [a.order.id] : [])));
  const updates = new Map(actions.flatMap((a) => (a.type === "update" ? [[a.order.id, a] as const] : [])));

  type Slot = { value: number; trades: number; create?: Extract<BulkAction, { type: "create" }>; order?: MyOrder; item?: MarketItem; kind?: BulkKind };
  const tradesOf = (it: MarketItem) => c.model.tradesPerDay(it.name) ?? 0;
  const flexible: Slot[] = [];
  let fixed = c.otherOrders ?? 0;
  for (const o of c.orders) {
    if (removed.has(o.id)) continue;
    const it = c.index.byId.get(o.itemId);
    const kind = it ? kindOfItem(c.model, it) : null;
    if (!it || !kind || !managed(it) || !o.visible || isPaused(c.paused, o)) {
      fixed++;
      continue;
    }
    const u = updates.get(o.id);
    flexible.push({ value: (u ? u.quantity * u.platinum : o.quantity * o.platinum), trades: tradesOf(it), order: o, item: it, kind });
  }
  for (const a of actions) if (a.type === "create") flexible.push({ value: a.quantity * a.platinum, trades: tradesOf(a.item), create: a });

  const room = Math.max(0, limit - fixed);
  if (flexible.length <= room) return actions;

  const byTrades = priority === "trades";
  const ranked = [...flexible].sort((a, b) => (byTrades ? b.trades - a.trades : 0) || b.value - a.value);
  const keep = new Set(ranked.slice(0, room));
  const dropCreates = new Set(flexible.filter((f) => !keep.has(f) && f.create).map((f) => f.create!));
  // One comes down for each new one kept at most, the lowest ranked first: with none kept, none
  // (they would make room for nothing), and an account far over the limit loses no more than that.
  const madeFor = ranked.filter((f) => keep.has(f) && f.create).length;
  const dropOrders = new Map(ranked.filter((f) => !keep.has(f) && f.order).reverse().slice(0, madeFor).map((f) => [f.order!.id, f] as const));

  const out: BulkAction[] = [];
  for (const a of actions) {
    if (a.type === "create" && dropCreates.has(a)) out.push({ type: "skip", kind: a.kind, name: a.item.name, itemId: a.item.id, rank: a.rank, subtype: a.subtype, quantity: a.quantity, each: a.platinum, why: byTrades ? LIMIT_WHY_TRADES : LIMIT_WHY, cat: a.cat, family: a.family, rule: "plan.limit", ruleText: `Over ${limit} listings` });
    else if (a.type === "update" && dropOrders.has(a.order.id)) continue; // replaced by the removal below
    else out.push(a);
  }
  for (const f of dropOrders.values()) {
    out.push({ type: "remove", kind: f.kind!, item: f.item!, order: f.order!, why: `Makes room for listings ${byTrades ? "that sell more often" : "worth more"} (warframe.market allows ${limit})`, cat: catOfItem(c.model, f.item!, f.kind!), rule: "plan.room", ruleText: "Makes room" });
  }
  return out;
}

// ---------------------------------------------------------------- copies counted once

/** A listing as the copies it offers: what's counted against a new one. */
export type Listed = Pick<MyOrder, "itemId" | "rank" | "subtype" | "quantity">;

/** A set's part, or a part's set, with how many of the part one set takes and its market item when warframe.market has one. */
export interface SetLink {
  name: string;
  item: MarketItem | null;
  required: number;
}

/**
 * The parts warframe.market sells inside a set (a prime set's, or a weapon set's it trades whole:
 * Lato Vandal, Mandonel), or null when it isn't a set whose parts the catalog names.
 */
export function partsOfSet(m: Model, index: MarketIndex | null, set: MarketItem): SetLink[] | null {
  if (!set.gameRef || !set.tags?.includes("set")) return null;
  const prime = m.partsByParent.get(set.gameRef);
  if (prime?.length) return prime.map((p) => ({ name: p.fullName, item: index ? findItem(index, p.fullName, p.componentUnique) : null, required: p.required }));
  const gear = gearSetParts(m, set.gameRef);
  return gear ? gear.map((p) => ({ name: p.name, item: index ? findItem(index, p.name, p.unique) : null, required: p.required })) : null;
}

/** Weapon sets warframe.market trades whole, by the path of each part in them. */
const gearSetsMemo = new WeakMap<Model, WeakMap<MarketIndex, Map<string, SetLink[]>>>();
function gearSetsByPart(m: Model, index: MarketIndex): Map<string, SetLink[]> {
  let byIndex = gearSetsMemo.get(m);
  if (!byIndex) gearSetsMemo.set(m, (byIndex = new WeakMap()));
  let out = byIndex.get(index);
  if (out) return out;
  out = new Map();
  byIndex.set(index, out);
  for (const it of index.byId.values()) {
    if (!it.gameRef || !it.tags?.includes("set") || it.tags.includes("prime")) continue;
    for (const p of gearSetParts(m, it.gameRef) ?? []) {
      const list = out.get(p.unique) ?? [];
      list.push({ name: it.name, item: it, required: p.required });
      out.set(p.unique, list);
    }
  }
  return out;
}

/** The sets a part goes into, prime or weapon sets: [] for anything else. */
export function setsOfPart(m: Model, index: MarketIndex | null, part: MarketItem): SetLink[] {
  if (part.tags?.includes("set")) return [];
  const prime = (m.partByName.get(part.name) ?? []).map((p) => ({
    name: `${p.parentName} Set`,
    item: index ? (index.byGameRef.get(p.parentUnique) ?? findItem(index, `${p.parentName} Set`)) : null,
    required: p.required,
  }));
  if (prime.length || !index || !part.gameRef) return prime;
  return gearSetsByPart(m, index).get(baseId(part.gameRef)) ?? [];
}

const copiesOf = (listed: readonly Listed[], it: MarketItem | null) => (it ? listed.filter((o) => o.itemId === it.id).reduce((n, o) => n + o.quantity, 0) : 0);
const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** A part's copies the keep rules leave spare, before what's listed: what sets of it can be made from. */
function partSpare(c: SpareContext, part: MarketItem): number {
  const prime = partRows(c.model, saveForSets(c.sell, c.advice?.platPerDucat ?? 0, c.drops)).find((r) => r.name === part.name);
  if (prime) return prime.spare;
  return provenSpare(c, "other", part, null, null)?.spare ?? 0;
}

/** What other listings already offer of an item's copies, and the words for it ("2 inside your Bronco Prime Set listing"). */
export interface FreeToList {
  /** Copies at this rank and variant that can still go up: under 0 when more is listed than is spare. */
  free: number;
  /** The other listings that took copies, in words; null when none did. */
  across: string | null;
}

/**
 * Copies of an item at a rank still free to list, once your listings are counted: the keep rules'
 * spare, less the copies listed of the same thing (`same`), less what listings of related things
 * offer from the same copies. An arcane's copies are one pool across its ranks (a maxed one is the
 * 21 unranked it was fused from); a set takes copies of each of its parts, and parts listed on
 * their own leave fewer sets to make. `listed`: your other listings, every item; those of the same
 * item and rank are left to `same`.
 */
export function freeToList(c: SpareContext, kind: BulkKind, it: MarketItem, rank: number | null, proven: ProvenSpare, same: number, listed: readonly Listed[]): FreeToList {
  const base = proven.spare - same;
  const m = c.model;
  if (kind === "arcane") {
    const a = arcaneRowFor(m, it);
    const r = rank ?? 0;
    const others = listed.filter((o) => o.itemId === it.id && (o.rank ?? 0) !== r && o.quantity > 0);
    if (!a || !others.length) return { free: base, across: null };
    const k = c.rules?.arcanes.keepMaxed ?? 1;
    const units = others.reduce((n, o) => n + o.quantity * copiesForRank(o.rank ?? 0), 0);
    const each = copiesForRank(r);
    const free = Math.min(base, Math.floor((a.copies - k * a.needed - units - same * each) / each));
    return { free, across: free < base ? `${andList(others.map((o) => `${o.quantity} at R${o.rank ?? 0}`))} listed at another rank` : null };
  }
  if (kind === "set") {
    let free = base;
    const took: string[] = [];
    for (const p of partsOfSet(m, c.index, it) ?? []) {
      const q = copiesOf(listed, p.item);
      if (!q) continue;
      const sets = Math.floor((partSpare(c, p.item!) - q) / p.required) - same;
      if (sets < base) took.push(`${q} ${p.name} listed on ${q === 1 ? "its" : "their"} own`);
      free = Math.min(free, sets);
    }
    return { free, across: took.length ? andList(took) : null };
  }
  if (kind === "part" || kind === "other") {
    let inSets = 0;
    const took: string[] = [];
    for (const s of setsOfPart(m, c.index, it)) {
      const q = copiesOf(listed, s.item) * s.required;
      if (!q) continue;
      inSets += q;
      took.push(`${q} inside your ${s.name} listing`);
    }
    return { free: base - inSets, across: took.length ? andList(took) : null };
  }
  return { free: base, across: null };
}

// ---------------------------------------------------------------- never-sell across a set

/** The never-sell entries that hold an item back: its own, or (across a set) its parts' or its set's. */
export interface NeverHeld {
  /** The item itself is on the list. */
  self: boolean;
  /** The entries that hold it: its own, or the related items'. */
  by: { id: string; name: string }[];
  /** A set held back by a part on the list (rather than a part held back by its set). */
  isSet: boolean;
}

/**
 * Whether the never-sell list holds an item back, and by which entries. A part on the list holds
 * back every set with it inside, and a set on the list holds back its parts. The catalog names a
 * set's parts; without it (no inventory read yet, a console) the names do: a part's name starts
 * with its set's ("Bronco Prime Barrel", "Bronco Prime Set"). A set of gear traded whole (the
 * Prisma Shade's) has its own list of what it hands over (wholeSetPart).
 */
export function neverHeld(rules: Pick<SparesRules, "neverSell"> | null | undefined, m: Model | null, index: MarketIndex | null, it: MarketItem): NeverHeld | null {
  const list = rules?.neverSell ?? [];
  if (!list.length) return null;
  const isSet = !!it.tags?.includes("set");
  const own = list.filter((n) => n.id === it.id);
  if (own.length) return { self: true, by: own, isSet };
  const links = m ? (isSet ? (partsOfSet(m, index, it) ?? []) : setsOfPart(m, index, it)) : [];
  const ids = new Set(links.flatMap((l) => (l.item ? [l.item.id] : [])));
  const names = new Set(links.map((l) => l.name.toLowerCase()));
  const base = it.name.replace(/ Set$/, "").toLowerCase();
  const byName = (n: string) => {
    const name = n.toLowerCase();
    return isSet ? !name.endsWith(" set") && name.startsWith(`${base} `) : name.endsWith(" set") && it.name.toLowerCase().startsWith(`${name.slice(0, -" set".length)} `);
  };
  const whole = (n: { id: string; name: string }) => {
    const other = index?.byId.get(n.id) ?? { gameRef: null, name: n.name, tags: / Set$/.test(n.name) ? ["set"] : [] };
    return !!(isSet ? wholeSetPart(it, other) : wholeSetPart(other, it));
  };
  const by = list.filter((n) => ids.has(n.id) || names.has(n.name.toLowerCase()) || byName(n.name) || whole(n));
  return by.length ? { self: false, by, isSet } : null;
}

/** The entries that hold it back, by name: "Bronco Prime Barrel", "A and B". */
export const neverNames = (h: NeverHeld) => andList(h.by.map((b) => b.name));

/**
 * What Sell again takes off the never-sell list, by name, said before the click: the entry itself,
 * or for a set held back by a part (a part by its set) that part (or set).
 */
export function sellAgainTakes(h: NeverHeld, item: string): string {
  return h.self ? `Take ${item} off the never-sell list` : `Take ${neverNames(h)} off the never-sell list, so ${item} can be sold too`;
}

/**
 * The words of a plan line Apply doesn't send because the never-sell list holds its item back
 * (toApply): a change to your listing ("You hold 2 now") is left as you listed it. Null for a line
 * that isn't such a change.
 */
export function unsentWhy(a: BulkAction, heldBack: boolean): string | null {
  if (!heldBack || a.type !== "update") return null;
  return `${a.why}; never sold, so Apply doesn't change it: ${AS_LISTED}`;
}

/** Why the never-sell list holds it back, for the plan and the last check. */
export function neverWhy(h: NeverHeld): string {
  if (h.self) return NEVER_WHY;
  const names = andList(h.by.map((b) => b.name));
  const is = h.by.length === 1 ? "is" : "are";
  return h.isSet
    ? `${names} ${is} on your never-sell list (Sell spares): a set with ${h.by.length === 1 ? "it" : "them"} inside isn't sold either`
    : `${names} ${is} on your never-sell list (Sell spares): its parts aren't sold on their own either`;
}

/** The never-sell test for one plan or one page, by market item, each item worked out once. */
export function neverTest(rules: Pick<SparesRules, "neverSell"> | null | undefined, m: Model | null, index: MarketIndex | null): (it: MarketItem) => NeverHeld | null {
  const memo = new Map<string, NeverHeld | null>();
  return (it) => {
    if (!rules?.neverSell.length) return null;
    let h = memo.get(it.id);
    if (h === undefined) memo.set(it.id, (h = neverHeld(rules, m, index, it)));
    return h;
  };
}
