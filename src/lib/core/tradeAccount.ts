// Whose trade it is: a trade read from the game's log is not acted on (its listing marked sold, a
// sale logged, +rep given, a riven's auction closed) when the game account it was made in is known
// and is not the one signed in to warframe.market. The log names the account at each sign-in
// (ee_log.rs, `Trade.account`); warframe.market names its account's in-game name. A player with
// two game accounts on one computer then never has the other account's trades taken for this
// one's. A trade whose account isn't known (no sign-in line read for it, or one the reader
// couldn't read) is acted on as before: the sign-in line's form is taken from the project's own
// fixture, not checked against a real log, so the check only ever holds back a trade it is sure of.
import { cleanName } from "./untrusted";
import { AUTO_REP_WINDOW, repCandidates } from "./trades";
import { saleNotice } from "./saleNotice";
import type { TradeLogEntry } from "../backend";
import type { Trade } from "./types";

/**
 * What a trade's game account is to the account signed in to warframe.market:
 * - `same`: the same name, acted on;
 * - `other`: another name, not acted on;
 * - `unknown`: the log hadn't named the game account when the trade was made, acted on as before;
 * - `uncompared`: warframe.market gave no in-game name to compare with, acted on as before.
 */
export type AccountCheck = "same" | "other" | "unknown" | "uncompared";

/** The private-use area, where the game draws its platform marks after a name, and the character that stands for an unreadable one. */
const MARKS = /[-�]/gu;

/**
 * A name as compared: without the game's platform marks (the private-use area; the log's trade
 * partners carry U+E000 after their name) and the characters that draw nothing, in lower case.
 * "" for no name.
 */
export const accountKey = (name: string | null | undefined): string => cleanName(typeof name === "string" ? name.replace(MARKS, "") : "").toLowerCase();

/** A trade's game account (`game`, as the log named it) against warframe.market's in-game name (`market`). */
export function checkAccount(game: string | null | undefined, market: string | null | undefined): AccountCheck {
  const m = accountKey(market);
  if (!m) return "uncompared";
  const g = accountKey(game);
  if (!g) return "unknown";
  return g === m ? "same" : "other";
}

/** Whether a trade with this check is acted on: all but another account's. */
export const actsOn = (c: AccountCheck): boolean => c !== "other";

/** Whether a trade made in game account `game` is known to be another account's than warframe.market's `market`. */
export const otherAccount = (game: string | null | undefined, market: string | null | undefined): boolean => checkAccount(game, market) === "other";

/** A trade held back, or acted on unchecked, with why. */
export interface Held<T> {
  item: T;
  check: AccountCheck;
  /** The game account it was made in, as the log named it; null when not known. */
  account: string | null;
}

/**
 * `items` (trades, or trade-history entries) split by the account each was made in (`accountOf`):
 * `acting`, those to act on; `held`, another account's, with why; `uncompared`, the first acted on
 * without a name from warframe.market to compare (the player is told so); `unknown`, those acted on
 * whose game account the log hadn't named (MyOrbiter's log counts them).
 */
export function byAccount<T>(items: T[], accountOf: (x: T) => string | null | undefined, market: string | null | undefined): { acting: T[]; held: Held<T>[]; uncompared: Held<T> | null; unknown: T[] } {
  const acting: T[] = [];
  const held: Held<T>[] = [];
  const unknown: T[] = [];
  let uncompared: Held<T> | null = null;
  for (const item of items) {
    const account = accountOf(item) ?? null;
    const check = checkAccount(account, market);
    if (!actsOn(check)) {
      held.push({ item, check, account });
      continue;
    }
    if (check === "uncompared") uncompared ??= { item, check, account };
    if (check === "unknown") unknown.push(item);
    acting.push(item);
  }
  return { acting, held, uncompared, unknown };
}

/**
 * Automatic +rep's trades (`repCandidates`), less those known to be another game account's: `due`,
 * to give +rep for; `held`, the last day's not given or skipped yet that another account made
 * (`accountOf`, by the history entry's key; `skip`, keys held already this run, left out of both);
 * `unknown`, the open ones acted on whose account isn't known (one of a game session this run never
 * read among them). Held trades are left out before a partner's trade is picked, so another
 * account's trade with a partner never stands in for this account's later one with them; trades
 * given +rep before still count as given.
 */
export function repByAccount(trades: TradeLogEntry[], rep: Record<string, "given" | "skipped">, now: number, accountOf: (key: string) => string | null | undefined, market: string | null | undefined, skip: ReadonlySet<string> = new Set()): { due: TradeLogEntry[]; held: Held<TradeLogEntry>[]; uncompared: Held<TradeLogEntry> | null; unknown: TradeLogEntry[] } {
  const open = trades.filter((t) => !rep[t.key] && now - t.at <= AUTO_REP_WINDOW && !skip.has(t.key));
  const { acting, held, uncompared, unknown } = byAccount(open, (t) => accountOf(t.key), market);
  const due = repCandidates([...acting, ...trades.filter((t) => rep[t.key] === "given")], rep, now);
  return { due, held, uncompared: due.length ? uncompared : null, unknown };
}

/**
 * A read's trades for the rivens' decision (`rivenTradeStep`, core/rivenLists.ts), less those known
 * to be another game account's: `acting`, the trades to decide; `held`, the others (`skip`: keys
 * held already this run, left out of both); `tell`, the first held trade that gave a riven not
 * decided yet (`undecided`), the one the player is told of, and `uncompared`, the first such trade
 * acted on with no name to compare. Held trades are left out whole: their rivens are neither closed
 * nor told as still up, whatever the switch says.
 */
export function rivenTradesByAccount<T extends Trade>(trades: T[], key: (t: T) => string, market: string | null | undefined, skip: ReadonlySet<string>, undecided: (t: T) => boolean): { acting: T[]; held: Held<T>[]; tell: Held<T> | null; uncompared: Held<T> | null } {
  const { acting, held } = byAccount(trades.filter((t) => !skip.has(key(t))), (t) => t.account, market);
  const first = acting.find(undecided);
  return { acting, held, tell: held.find((h) => undecided(h.item)) ?? null, uncompared: first && checkAccount(first.account, market) === "uncompared" ? { item: first, check: "uncompared", account: first.account ?? null } : null };
}

/**
 * The key, in the told list (`tradesTold`), that says this game session's account notice was
 * told: the session's start, as a trade key's; for a log with no UTC clock, the session's own
 * clock line too, so that every such session is told once of its own.
 */
export const accountToldKey = (sessionStart: number | string | null | undefined, sessionText: string | null | undefined = null): string =>
  sessionStart == null || sessionStart === "?" ? `?|account|${sessionText ?? ""}` : `${sessionStart}|account`;

/** The game session a trade key (`tradeKey`, "start|uptime") belongs to: its start, or "?" when its log had no clock. */
export const sessionOfKey = (key: string): string => key.slice(0, Math.max(0, key.lastIndexOf("|")));

/**
 * The notification that says why a game session's trades are not acted on (`other`), or that they
 * are acted on unchecked (`uncompared`); null for the others (`unknown` is acted on without a word
 * to the player: MyOrbiter's log counts them, `unknownAccountLine`). The names stand only after the
 * body's first line: what goes into MyOrbiter's log is the title and that line (App.svelte's
 * `tell`), and the game account's name is kept out of it as the market account's is. `forward`,
 * what may go to Discord, is the body without that second line.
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
  } else return null;
  return { title, body: names ? `${first}\n${names}` : first, forward: first };
}

/**
 * The line MyOrbiter's log gets, once per game session, for its trades acted on with no game
 * account known (`unknown`): their count and the session, never a name, so that a bug report
 * shows a log whose sign-in lines the reader doesn't recognise.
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
