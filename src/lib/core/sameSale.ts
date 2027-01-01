// Whether a sale logged by hand and a line of a sale trade from the game log are one sale: the
// question the trade marking (handLoggedSale, upkeep.ts) and Stats' revenue
// (salesCoveredByTrades, market.ts) both ask, each within its own window of time.
import type { Sale } from "../backend";
import { tradedName } from "./tradedName";
import { setAndPart } from "./usedCopy";

/** The log and warframe.market sometimes name a thing differently ("… Blueprint", "… Relic", a veiled riven: tradedName). */
export const saleName = (n: string) => tradedName(n).toLowerCase().replace(/ (blueprint|relic)$/, "");

/**
 * A rank as both sides write it; no rank is rank 0. A Sold click writes the listing's (0 for an
 * unranked one). The game writes a mod's rank in its tag even at rank 0 ("Condition Overload
 * (RARE RANK 0)", the parser's own sample in ee_log.rs), and an arcane's as pips, none when
 * unranked: so a trade line with no rank is an item without ranks or an arcane with no pips.
 * That rests on the log's lines as seen so far, not on proof for every item.
 */
const rankOf = (r: number | null | undefined) => r ?? 0;

/** The same item at the same rank: a hand-logged sale of another rank is another sale. */
export const sameSaleItem = (sale: Pick<Sale, "item" | "rank">, line: { name: string; rank: number | null }) =>
  saleName(sale.item) === saleName(line.name) && rankOf(sale.rank) === rankOf(line.rank);

/** The game logs an imprint by its pet's name ("Imprint of Biscuit"), warframe.market lists it by breed ("Huras Kubrow Imprint"). */
export const isPetImprint = (name: string) => /^\s*imprint of\s/i.test(name);

/** Both refinements (or variants) known, and different: two sales. With either not known, they may be one. */
const otherVariant = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() !== b.toLowerCase();

/** A trade's line as a sale logged by hand is compared with it: `subtype`, the refinement the line itself names, never one taken from a listing. */
export interface TradedLine {
  name: string;
  rank: number | null;
  subtype?: string | null;
}

/**
 * Whether a sale logged by hand is of what this line names: the same item at the same rank
 * (sameSaleItem), and not two different refinements. A line that names an imprint by its pet, whose
 * breed nothing tells, may be any imprint's sale.
 */
export const mayBeNamed = (sale: Pick<Sale, "item" | "rank" | "subtype">, line: TradedLine) =>
  (sameSaleItem(sale, line) || (isPetImprint(line.name) && / Imprint$/i.test(sale.item))) && !otherVariant(sale.subtype, line.subtype);

/**
 * Whether a sale logged by hand may be this line's: of what it names (mayBeNamed), or of the set of
 * gear traded whole that it is a part of, or the other way round (setAndPart): the log may name only
 * the Prisma Shade when its set is sold.
 */
export const mayBeSale = (sale: Pick<Sale, "item" | "rank" | "subtype">, line: TradedLine) => mayBeNamed(sale, line) || setAndPart(sale.item, line.name);

/**
 * A sale and a line that may be one (mayBeSale), matched on a guess: the line names an imprint only
 * by its pet, or a part of the set sold (or the set), or just one of the two names a refinement (or variant).
 */
export const guessedSale = (sale: Pick<Sale, "item" | "rank" | "subtype">, line: TradedLine) => !sameSaleItem(sale, line) || !sale.subtype !== !line.subtype;

/** Whether a sale and a line that may be one (mayBeSale) name the same refinement: such a pair goes before one that doesn't tell. */
export const sameVariant = (sale: Pick<Sale, "subtype">, line: Pick<TradedLine, "subtype">) => !!sale.subtype && sale.subtype.toLowerCase() === line.subtype?.toLowerCase();

/**
 * What the records of one sale share: its trade, item, rank (none is rank 0) and refinement or
 * variant; null for a sale no trade logged, which is one by itself. A trade's line is saved in two
 * records when its copies don't share a whole price (trades.ts › linePriced).
 */
export const oneSaleKey = (s: Pick<Sale, "trade" | "item" | "rank" | "subtype">): string | null => (s.trade == null ? null : `${s.trade}\n${s.item}\n${rankOf(s.rank)}\n${s.subtype ?? ""}`);

/**
 * How many copies of a trade's line a hand-logged sale of the same item stands for: as many as
 * both have. A hand-logged sale of 1 and a trade of 3 are 1 copy of the trade (2 are not logged
 * yet); a hand-logged sale of 3 and a trade of 1 are that trade's copy and 2 sold some other way.
 */
export const copiesInCommon = (sale: Pick<Sale, "quantity">, line: { count: number }) => Math.max(0, Math.min(sale.quantity, line.count));
