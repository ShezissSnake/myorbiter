// Whose trade it is: a trade read from the game's log is acted on (its listing marked sold, a sale
// logged, +rep given, a riven's auction closed) only when the game account it was made in is the
// one signed in to warframe.market. The log names the account at each sign-in (ee_log.rs,
// `Trade.account`); warframe.market names its account's in-game name. A player with two game
// accounts on one computer then never has the other account's trades taken for this one's.
import { cleanName } from "./untrusted";
import { AUTO_REP_WINDOW, repCandidates } from "./trades";
import type { TradeLogEntry } from "../backend";
import type { Trade } from "./types";

/**
 * What a trade's game account is to the account signed in to warframe.market:
 * - `same`: the same name, acted on;
 * - `other`: another name, not acted on;
 * - `unknown`: the log hadn't named the game account when the trade was made, not acted on;
 * - `uncompared`: warframe.market gave no in-game name to compare with, acted on as before.
 */
export type AccountCheck = "same" | "other" | "unknown" | "uncompared";

/** The private-use area, where the game draws its platform marks after a name, and the character that stands for an unreadable one. */
const MARKS = /[\uE000-\uF8FF\uFFFD]/gu;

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

/** Whether a trade with this check is acted on. */
export const actsOn = (c: AccountCheck): boolean => c === "same" || c === "uncompared";

/** A trade held back, with why. */
export interface Held<T> {
  item: T;
  check: AccountCheck;
  /** The game account it was made in, as the log named it; null when not known. */
  account: string | null;
}

/**
 * `items` (trades, or trade-history entries) split by the account each was made in (`accountOf`):
 * `acting`, those to act on; `held`, the others, with why; `uncompared`, whether any is acted on
 * without a name to compare (the player is told so).
 */
export function byAccount<T>(items: T[], accountOf: (x: T) => string | null | undefined, market: string | null | undefined): { acting: T[]; held: Held<T>[]; uncompared: Held<T> | null } {
  const acting: T[] = [];
  const held: Held<T>[] = [];
  let uncompared: Held<T> | null = null;
  for (const item of items) {
    const account = accountOf(item) ?? null;
    const check = checkAccount(account, market);
    if (!actsOn(check)) {
      held.push({ item, check, account });
      continue;
    }
    if (check === "uncompared") uncompared ??= { item, check, account };
    acting.push(item);
  }
  return { acting, held, uncompared };
}

/**
 * Automatic +rep's trades (`repCandidates`), only those made in the account signed in to
 * warframe.market: `due`, to give +rep for; `held`, the last day's not given or skipped yet whose
 * account is another or not known (`accountOf`, by the history entry's key; `skip`, keys held
 * already this run, left out of both). Held trades are left out before a partner's trade is
 * picked, so another account's trade with a partner never stands in for this account's later
 * one with them; trades given +rep before still count as given.
 */
export function repByAccount(trades: TradeLogEntry[], rep: Record<string, "given" | "skipped">, now: number, accountOf: (key: string) => string | null | undefined, market: string | null | undefined, skip: ReadonlySet<string> = new Set()): { due: TradeLogEntry[]; held: Held<TradeLogEntry>[]; uncompared: Held<TradeLogEntry> | null } {
  const open = trades.filter((t) => !rep[t.key] && now - t.at <= AUTO_REP_WINDOW && !skip.has(t.key));
  const { acting, held, uncompared } = byAccount(open, (t) => accountOf(t.key), market);
  const due = repCandidates([...acting, ...trades.filter((t) => rep[t.key] === "given")], rep, now);
  return { due, held, uncompared: due.length ? uncompared : null };
}

/**
 * A read's trades for the rivens' decision (`rivenTradeStep`, core/rivenLists.ts), only those made
 * in the account signed in to warframe.market: `acting`, the trades to decide; `held`, the others
 * (`skip`: keys held already this run, left out of both); `tell`, the first held trade that gave
 * a riven not decided yet (`undecided`), the one the player is told of, and `uncompared`, the
 * first such trade acted on with no name to compare. Held trades are left out whole: their
 * rivens are neither closed nor told as still up, whatever the switch says.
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
 * The notification that says why a game session's trades are not acted on, or that they are
 * acted on unchecked (`uncompared`); null for `same`. The names stand only after the body's
 * first line: what goes into MyOrbiter's log is the title and that line (App.svelte's `tell`),
 * and the game account's name is kept out of it as the market account's is. `forward`, what may
 * go to Discord, is the body without that second line.
 */
export function accountNotice(check: AccountCheck, game: string | null, market: string | null): { title: string; body: string; forward: string } | null {
  const g = cleanName(game ?? "");
  const m = cleanName(market ?? "");
  const what = "MyOrbiter doesn't mark its sales sold, log them, give +rep or close riven auctions for them. They stay in the trade history.";
  let title: string;
  let first: string;
  let names: string;
  if (check === "other") {
    title = "Trades not acted on: another game account";
    first = `This game session is signed in to another game account than the one signed in to warframe.market, so ${what}`;
    names = `In game: ${g}. On warframe.market: ${m}. If they are the same account, correct your in-game name on warframe.market.`;
  } else if (check === "unknown") {
    title = "Trades not acted on: game account not known";
    first = `The game's log doesn't say which game account made these trades, so ${what}`;
    names = `On warframe.market: ${m}. Mark a sale sold on Orders, or give +rep from Stats.`;
  } else if (check === "uncompared") {
    title = "Trades acted on without checking the game account";
    first = "warframe.market gives no in-game name for the account signed in, so MyOrbiter can't tell whether this game session's trades are that account's, and acts on them as before.";
    names = g ? `In game: ${g}.` : "";
  } else return null;
  return { title, body: names ? `${first}\n${names}` : first, forward: first };
}
