// Whose trade it is: a trade read from the game's log is not acted on (its listing marked sold, a
// sale logged, +rep given, a riven's auction closed) when the game account it was made in is known
// and is not the one signed in to warframe.market. The log names the account at each sign-in
// (ee_log.rs, `Trade.account`, only from a sign-in line of the whole expected form); warframe.market
// names its account's in-game name. A player with two game accounts on one computer then never has
// the other account's trades taken for this one's.
//
// A differing name holds a trade back only once this installation has seen a game session signed
// in as warframe.market's in-game name itself (`MarketSide.matched`, saved for each warframe.market
// account): that shows the log's names and warframe.market's are the same kind of name. Until then
// a differing name is acted on as before and the player is told the names could not be compared,
// so no form of the sign-in line and no kind of name can stop the marking of sales for a player
// whose log has never shown their market name. A trade whose account isn't known (no sign-in line
// of that form read for it) is acted on as before. A trade held back is marked so in the trade
// history (`TradeLogEntry.otherAccount`), so it stays held after MyOrbiter and the game restart.
import { cleanName } from "./untrusted";
import { AUTO_REP_WINDOW, repCandidates } from "./trades";
import { saleNotice } from "./saleNotice";
import type { TradeLogEntry } from "../backend";
import type { Trade } from "./types";

/**
 * What a trade's game account is to the account signed in to warframe.market:
 * - `same`: the same name, acted on;
 * - `other`: another name, once this installation has seen the market's own name in the log: not acted on;
 * - `unmatched`: another name, before that: the names could not be compared, acted on as before;
 * - `unknown`: the log hadn't named the game account when the trade was made, acted on as before;
 * - `uncompared`: warframe.market gave no in-game name to compare with, acted on as before.
 */
export type AccountCheck = "same" | "other" | "unmatched" | "unknown" | "uncompared";

/**
 * warframe.market's side of the check: the signed-in account's in-game name, and whether this
 * installation has seen a game session signed in as that very name (`matched`).
 */
export interface MarketSide {
  name: string | null | undefined;
  matched: boolean;
}

/** The private-use area, where the game draws its platform marks after a name, and the character that stands for an unreadable one. */
const MARKS = /[\uE000-\uF8FF\uFFFD]/gu;

/**
 * A name as compared: without the game's platform marks (the private-use area; the log's trade
 * partners carry U+E000 after their name) and the characters that draw nothing, in lower case.
 * "" for no name.
 */
export const accountKey = (name: string | null | undefined): string => cleanName(typeof name === "string" ? name.replace(MARKS, "") : "").toLowerCase();

/** A trade's game account (`game`, as the log named it) against warframe.market's side (`market`). */
export function checkAccount(game: string | null | undefined, market: MarketSide): AccountCheck {
  const m = accountKey(market.name);
  if (!m) return "uncompared";
  const g = accountKey(game);
  if (!g) return "unknown";
  if (g === m) return "same";
  return market.matched ? "other" : "unmatched";
}

/** Whether a trade with this check is acted on: all but another account's. */
export const actsOn = (c: AccountCheck): boolean => c !== "other";

/** Whether a trade with this check is acted on with the names not compared, which the player is told once. */
export const unchecked = (c: AccountCheck): boolean => c === "uncompared" || c === "unmatched";

/** Whether a trade made in game account `game` is known to be another account's than warframe.market's. */
export const otherAccount = (game: string | null | undefined, market: MarketSide): boolean => checkAccount(game, market) === "other";

/** Whether `accounts` (game accounts the log named this run) include warframe.market's in-game name `market`. */
export const logShowsName = (accounts: Iterable<string | null | undefined>, market: string | null | undefined): boolean => {
  const m = accountKey(market);
  if (!m) return false;
  for (const a of accounts) if (accountKey(a) === m) return true;
  return false;
};

/** The most warframe.market accounts the saved "seen matching" list keeps. */
export const MATCHED_KEPT = 50;

/** The saved list of warframe.market accounts seen matching (`accountsMatched`), with `id` added first. */
export const withMatched = (saved: readonly string[], id: string): string[] => [id, ...saved.filter((x) => x !== id)].slice(0, MATCHED_KEPT);

/**
 * warframe.market's side of the check for the account signed in (`me`): its in-game name, and
 * whether a game session signed in as it was seen, saved for that warframe.market account by its id
 * (`saved`, `accountsMatched`) or among the game accounts the log named this run (`named`). Another
 * warframe.market account's yes is not this one's.
 */
export function marketSideOf(me: { id?: string | null; ingameName?: string | null } | null | undefined, saved: readonly string[], named: Iterable<string | null | undefined>): MarketSide {
  const name = me?.ingameName;
  return { name, matched: !!accountKey(name) && ((!!me?.id && saved.includes(me.id)) || logShowsName(named, name)) };
}

/**
 * The keys of the trade-history entries to mark held (`TradeLogEntry.otherAccount`): not marked
 * yet, and made, as the log named it (`accounts`, by key: this run's reads), in another game account.
 */
export const toHold = (entries: readonly TradeLogEntry[], accounts: ReadonlyMap<string, string | null>, market: MarketSide): string[] =>
  entries.filter((e) => e.otherAccount !== true && accounts.has(e.key) && checkAccount(accounts.get(e.key), market) === "other").map((e) => e.key);

/** A trade held back, or acted on unchecked, with why. */
export interface Held<T> {
  item: T;
  check: AccountCheck;
  /** The game account it was made in, as the log named it; null when not known. */
  account: string | null;
}

/**
 * `items` (trades, or trade-history entries) split by the account each was made in (`accountOf`):
 * `acting`, those to act on; `held`, another account's, with why; `unchecked`, the first acted on
 * with the names not compared (`uncompared` or `unmatched`: the player is told so); `unknown`,
 * those acted on whose game account the log hadn't named (MyOrbiter's log counts them).
 */
export function byAccount<T>(items: T[], accountOf: (x: T) => string | null | undefined, market: MarketSide): { acting: T[]; held: Held<T>[]; unchecked: Held<T> | null; unknown: T[] } {
  const acting: T[] = [];
  const held: Held<T>[] = [];
  const unknown: T[] = [];
  let first: Held<T> | null = null;
  for (const item of items) {
    const account = accountOf(item) ?? null;
    const check = checkAccount(account, market);
    if (!actsOn(check)) {
      held.push({ item, check, account });
      continue;
    }
    if (unchecked(check)) first ??= { item, check, account };
    if (check === "unknown") unknown.push(item);
    acting.push(item);
  }
  return { acting, held, unchecked: first, unknown };
}

/**
 * Automatic +rep's trades (`repCandidates`), less those known to be another game account's: `due`,
 * to give +rep for; `held`, the last day's not given or skipped yet that another account made
 * (`accountOf`, by the history entry's key; `skip`, keys held already this run, and entries marked
 * held in the history, `otherAccount`, left out of both); `unchecked`, one acted on with the names
 * not compared. Held trades are left out before a partner's trade is picked, so another account's
 * trade with a partner never stands in for this account's later one with them; trades given +rep
 * before still count as given.
 */
export function repByAccount(trades: TradeLogEntry[], rep: Record<string, "given" | "skipped">, now: number, accountOf: (key: string) => string | null | undefined, market: MarketSide, skip: ReadonlySet<string> = new Set()): { due: TradeLogEntry[]; held: Held<TradeLogEntry>[]; unchecked: Held<TradeLogEntry> | null } {
  const open = trades.filter((t) => !rep[t.key] && now - t.at <= AUTO_REP_WINDOW && !skip.has(t.key) && t.otherAccount !== true);
  const split = byAccount(open, (t) => accountOf(t.key), market);
  const due = repCandidates([...split.acting, ...trades.filter((t) => rep[t.key] === "given")], rep, now);
  return { due, held: split.held, unchecked: due.length ? split.unchecked : null };
}

/**
 * A read's trades for the rivens' decision (`rivenTradeStep`, core/rivenLists.ts), less those known
 * to be another game account's: `acting`, the trades to decide; `held`, the others (`skip`: keys
 * held already, left out of both); `tell`, the first held trade that gave a riven not decided yet
 * (`undecided`), the one the player is told of, and `unchecked`, the first such trade acted on with
 * the names not compared. Held trades are left out whole: their rivens are neither closed nor told
 * as still up, whatever the switch says.
 */
export function rivenTradesByAccount<T extends Trade>(trades: T[], key: (t: T) => string, market: MarketSide, skip: ReadonlySet<string>, undecided: (t: T) => boolean): { acting: T[]; held: Held<T>[]; tell: Held<T> | null; unchecked: Held<T> | null } {
  const { acting, held } = byAccount(trades.filter((t) => !skip.has(key(t))), (t) => t.account, market);
  const first = acting.find(undecided);
  const check = first ? checkAccount(first.account, market) : null;
  return { acting, held, tell: held.find((h) => undecided(h.item)) ?? null, unchecked: first && check && unchecked(check) ? { item: first, check, account: first.account ?? null } : null };
}

/**
 * The key, in the told list (`tradesTold`), that says this game session's account notice was told:
 * one for "another game account" (`other`) and another for "could not compare" (any other check),
 * each told once. The session's start, as a trade key's; for a log with no UTC clock, the session's
 * own clock line too, so that every such session is told once of its own.
 */
export const accountToldKey = (check: AccountCheck, sessionStart: number | string | null | undefined, sessionText: string | null | undefined = null): string => {
  const what = check === "other" ? "account" : "account-unchecked";
  return sessionStart == null || sessionStart === "?" ? `?|${what}|${sessionText ?? ""}` : `${sessionStart}|${what}`;
};

/** The game session a trade key (`tradeKey`, "start|uptime") belongs to: its start, or "?" when its log had no clock. */
export const sessionOfKey = (key: string): string => key.slice(0, Math.max(0, key.lastIndexOf("|")));

/**
 * The notification that says why a game session's trades are not acted on (`other`), or that they
 * are acted on with the names not compared (`uncompared`, `unmatched`); null for the others
 * (`unknown` is acted on without a word to the player: MyOrbiter's log counts them,
 * `unknownAccountLine`). The names stand only after the body's first line: what goes into
 * MyOrbiter's log is the title and that line (App.svelte's `tell`), and the game account's name is
 * kept out of it as the market account's is. `forward`, what may go to Discord, is the body
 * without that second line.
 */
export function accountNotice(check: AccountCheck, game: string | null, market: string | null): { title: string; body: string; forward: string } | null {
  const g = cleanName(game ?? "");
  const m = cleanName(market ?? "");
  let title: string;
  let first: string;
  let names: string;
  if (check === "other") {
    title = "Trades not acted on: another game account";
    first = "This game session is signed in to another game account than the one signed in to warframe.market, so MyOrbiter doesn't mark its sales sold, log them, give +rep or close riven auctions for them. They stay in the trade history.";
    names = `In game: ${g}. On warframe.market: ${m}. If they are the same account, correct your in-game name on warframe.market.`;
  } else if (check === "uncompared") {
    title = "Trades acted on without checking the game account";
    first = "warframe.market gives no in-game name for the account signed in, so MyOrbiter can't tell whether this game session's trades are that account's, and acts on them as before.";
    names = g ? `In game: ${g}.` : "";
  } else if (check === "unmatched") {
    title = "Trades acted on without checking the game account";
    first = "The game account's name could not be compared: the game is signed in under another name than warframe.market's in-game name, and MyOrbiter hasn't yet seen a game session signed in under warframe.market's name, so it can't tell whether the two are the same kind of name. It acts on this session's trades as before.";
    names = `In game: ${g}. On warframe.market: ${m}. Once a game session signed in as ${m} is seen, trades of another game account are held back.`;
  } else return null;
  return { title, body: names ? `${first}\n${names}` : first, forward: first };
}

/**
 * The line MyOrbiter's log gets, once per game session this run read, for its trades acted on with
 * no game account known (`unknown`): their count and the session, never a name, so that a bug
 * report shows a log whose sign-in lines the reader doesn't recognise.
 */
export const unknownAccountLine = (session: number | string | null | undefined, count: number): string =>
  `game session ${session ?? "?"}: ${count} trade${count === 1 ? "" : "s"} with no game account named in the log before ${count === 1 ? "it" : "them"}, acted on without the account check`;

/**
 * The notification for a sale made in another game account (`otherAccount`): it says what was
 * traded as a sale's does, but as that account's, with no +rep offered. No name of either account
 * (the session's account notice gives them), since the title and first line go into MyOrbiter's log.
 */
export function otherAccountSale(t: Trade): { title: string; body: string } {
  const { title } = saleNotice(t);
  return {
    title: title.replace(/^You sold /, "Another game account sold "),
    body: "Made in another game account than the one signed in to warframe.market: not marked sold, not logged as your sale, and no +rep offered here.",
  };
}

/**
 * A sale's title when whose sale it is can't be told yet: warframe.market is linked but its
 * in-game name wasn't read when the notification went out. It says the sale was made in game,
 * not "You sold".
 */
export const soldInGame = (title: string): string => title.replace(/^You sold /, "Sold in game: ");
