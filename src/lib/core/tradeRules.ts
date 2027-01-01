// What the game and warframe.market let a player put up, beyond a listing's price and quantity
// (amounts.ts), the 100-order limit (bulk.ts, orderLimit) and the trades a day (tradeLimit.ts).
// - The wiki's Trading page: Riven mods trade only between players of Mastery Rank 8 or more
//   (since 23.8.2; the Riven Mods page says the same), and trading Legendary arcanes needs Mastery
//   Rank 11 (Update 36).
// - warframe.market's own messages (the English strings its site ships): "You can't create more
//   than 3 orders for the same item." and "Only patrons can have more than 50 auctions." Only the
//   messages are published, not the rules behind them.
// The Mastery Rank checks need a known rank: with none read (a console, no inventory yet) nothing
// is held back for it. The rank is saved from the inventory read it came with, with no date of its
// own, and nothing clears it: after a move to a console, or with Full mode turned off, it stays what
// it was. So a listing made by hand is refused for it only on PC with a recent, whole inventory
// read; with an older one the form warns (rankDoubt) and the listing goes, and on a console no
// rank is used (listGuard.ts, handRank). What MyOrbiter lists by itself needs such a read anyway.

/** Riven mods, veiled ones and riven contracts: both players need this Mastery Rank. */
export const RIVEN_MR = 8;
/** Legendary arcanes: this Mastery Rank to trade one. */
export const LEGENDARY_ARCANE_MR = 11;
/**
 * warframe.market's most orders for one item on one account. Only sell listings are counted against
 * it here: the plan knows buy orders as a number, not by item.
 */
export const SAME_ITEM_LIMIT = 3;
/** warframe.market's most contracts (auctions) up at once, unless a patron. */
export const CONTRACT_LIMIT = 50;

/** Why a known Mastery Rank under `need` can't trade `what`; null when it can, or the rank isn't known. */
export function rankShort(masteryRank: number | null | undefined, need: number, what: string): string | null {
  if (masteryRank == null || !Number.isFinite(masteryRank) || masteryRank >= need) return null;
  return `trading ${what} needs Mastery Rank ${need}, and yours is ${masteryRank}`;
}
/**
 * The same of a saved rank that may be an old one: what a form says before a listing made by hand
 * goes up all the same. Null when the rank is enough, or isn't known.
 */
export function rankDoubt(masteryRank: number | null | undefined, need: number, what: string): string | null {
  if (rankShort(masteryRank, need, what) == null) return null;
  return `Trading ${what} needs Mastery Rank ${need}, and yours was ${masteryRank} when it was last read from the game. Without a recent, whole inventory read MyOrbiter can't tell whether you have ranked up since: go ahead only if you have reached Mastery Rank ${need}.`;
}
export const legendaryArcaneShort = (masteryRank: number | null | undefined) => rankShort(masteryRank, LEGENDARY_ARCANE_MR, "Legendary arcanes");
/** The same for one arcane, by its rarity: null for any that isn't Legendary. */
export const arcaneShort = (rarity: string | null | undefined, masteryRank: number | null | undefined) => (rarity === "Legendary" ? legendaryArcaneShort(masteryRank) : null);
/** That reason as a sentence of its own, for something held back: "Trading Legendary arcanes needs …: kept until then". */
export const keptUntilRank = (short: string) => `${short.charAt(0).toUpperCase()}${short.slice(1)}: kept until then`;
export const rivenShort = (masteryRank: number | null | undefined) => rankShort(masteryRank, RIVEN_MR, "rivens");
export const rivenDoubt = (masteryRank: number | null | undefined) => rankDoubt(masteryRank, RIVEN_MR, "rivens");

/**
 * Why one more contract can't go up with `open` already up; null when it can. Only rivens are
 * counted (the app reads no other contracts), so `open` can be fewer than warframe.market counts.
 */
export function contractLimitShort(open: number, patron: boolean): string | null {
  if (patron || open < CONTRACT_LIMIT) return null;
  return `warframe.market allows ${CONTRACT_LIMIT} contracts at once (only patrons can have more), and you have ${open} up: close one first`;
}
