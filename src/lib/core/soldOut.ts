// A Sold from Orders while it is being sent to warframe.market. Orders writes a record in the
// settings as the send goes out and takes it away when warframe.market answers, in the same turn
// as the sale goes into the sales log (no save can come between them). Two kinds of record are
// left for the next start:
// - one still out when MyOrbiter went (quit, the window closed, a reload, an update's install or
//   restart, a crash): the sale may or may not have gone through;
// - one that failed while MyOrbiter was leaving or an update was on its way, its download included
//   (`answer`, `why`): the row that would have said so, with Try again, is gone with the window.
//   What is said depends on what is known (`soldFailure`): warframe.market answered with a refusal;
//   it wasn't sent; the listing was already gone; or the answer didn't come or couldn't be read,
//   which says no more than "maybe".
// A third kind is kept apart (`soldWaiting`): a Sold still inside its Undo wait
// (soldWait.svelte.ts), written at the click and saved about 50 ms later, gone when it is undone or
// handed to the send (whose record is saved before the request goes, unless that save fails or
// runs past its 500 ms cap). A stop with no leaving (a crash, a kill, the machine going down)
// leaves it. So does a Sold sent while every later save failed, and the file can't tell the two
// apart: it is told as maybe sent.
// The player is told once at the next start, with when the Sold was sent, and nothing is sent
// again by itself. If the window stays after all (an update that stopped: no longer on offer, the
// save before the install, the install or the restart failed), a failure kept is let go
// (`soldStayed`): its row shows it. So is one the player settles on its row meanwhile
// (`soldSettled`), one whose copies are all marked sold since, however many Solds or trades from
// the game that took (`soldMarked`, `soldTraded`), and one of as many copies as a new Sold of the
// listing, which takes its place (`withSoldOut`). With some of its copies sold since, it says so.
import { deferredUntil } from "./marketWait";
import { DEFERRED_MS, SOLD_NOT_KEPT, SOLD_NOT_SIGNED_IN, SOLD_REFUSED, SOLD_REJECTED, SOLD_SERVER_ERROR, SOLD_SIGN_IN_REFUSED, SOLD_UNREACHABLE, SOLD_UNREAD, SOLD_WAIT_ASKED } from "./marketErrors";
import { errorText } from "./errorText";
import { tradesMarked } from "./soldMarks";
import type { Sale } from "../backend";

export interface SoldOut {
  /** Tells this send from another of the same listing (a Try again). */
  key: string;
  /** The listing's id on warframe.market. */
  id: string;
  item: string;
  rank: number | null;
  /** Copies being marked sold. */
  quantity: number;
  /** Each, as listed. */
  platinum: number;
  /** When the send went out (unix ms). */
  at: number;
  /** "That sale" for a trade from the game: the trade logged the sale already. */
  trade?: true;
  /** What became of it while MyOrbiter was leaving or updating (soldFailure); none: no answer yet. */
  answer?: SoldFailure;
  /** The reason that came with it, as said. */
  why?: string;
  /** Copies of the listing marked sold, and logged, on Orders since it failed (soldMarked). */
  marked?: number;
  /** Copies of the listing the trades from the game marked sold since it was sent (soldTraded). */
  traded?: number;
  /** Copies the trades from the game logged since for the listing, without marking them sold (soldTraded). */
  logged?: number;
}

/**
 * What a Sold's failure says is known:
 * - "refused": warframe.market answered no (a 4xx HTTP status, or its refusal of the sign-in);
 * - "unsent": MyOrbiter didn't send it, or warframe.market had asked to wait (not signed in, the
 *   sign-in couldn't be kept, a wait asked for, an id or count MyOrbiter itself turned down);
 * - "gone": nothing was sent, the listing was already gone from your listings (marketStore's sold);
 * - "unclear": anything else (unreachable, a 5xx server or gateway error, an answer that couldn't
 *   be read, words not known here): it may or may not have gone through.
 */
export type SoldFailure = "refused" | "unsent" | "gone" | "unclear";
const FAILURES: SoldFailure[] = ["refused", "unsent", "gone", "unclear"];

/** marketStore's reason when the listing is gone before anything was sent. */
export const NO_LONGER_LISTED = "it's no longer listed (already sold or removed)";

/**
 * The kind of a failure from its words: the Rust side's MarketError reaches the page as text
 * (src-tauri/src/market.rs, `Display`; its patterns in core/marketErrors.ts). Only words known to come from an answer say "refused";
 * anything not known says no more than "unclear".
 */
export function soldFailure(why: string): SoldFailure {
  const w = errorText(why).trim();
  if (w === NO_LONGER_LISTED) return "gone";
  // Rejected after an answer carries its HTTP status first. For a Sold, the ones without are MyOrbiter's own checks,
  // before sending (the sign-in also writes three without one, after an answer; they never come here).
  // A 4xx is a refusal; a 5xx (a server or gateway error) may come after the change was made.
  if (SOLD_SERVER_ERROR.test(w)) return "unclear";
  if (SOLD_REFUSED.test(w) || SOLD_SIGN_IN_REFUSED.test(w)) return "refused";
  if (SOLD_REJECTED.test(w) || SOLD_WAIT_ASKED.test(w) || SOLD_NOT_SIGNED_IN.test(w) || SOLD_NOT_KEPT.test(w)) return "unsent";
  return "unclear";
}

/** Records kept at the most: one per send out at a time, so a handful at most in practice. */
export const SOLD_OUT_MAX = 50;

/** Copies a later Sold or trade is known to have marked: a whole number from 1, else none. */
const some = (v: unknown): v is number => fine(v) && Number.isInteger(v) && v >= 1;
const fine = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Settings' list as saved: records of the right shape only. */
export function soldOutOf(raw: unknown): SoldOut[] {
  if (!Array.isArray(raw)) return [];
  const out: SoldOut[] = [];
  for (const x of raw as Partial<SoldOut>[]) {
    if (!x || typeof x !== "object" || typeof x.key !== "string" || typeof x.id !== "string" || typeof x.item !== "string" || !x.item) continue;
    if (!fine(x.quantity) || !Number.isInteger(x.quantity) || x.quantity < 1 || !fine(x.platinum) || x.platinum < 0 || !fine(x.at)) continue;
    const rank = fine(x.rank) ? x.rank : null;
    const why = typeof x.why === "string" && x.why.trim() ? x.why.slice(0, 300) : undefined;
    // A reason without a known kind says no more than "unclear".
    const answer = FAILURES.includes(x.answer as SoldFailure) ? x.answer : why ? "unclear" : undefined;
    out.push({ key: x.key.slice(0, 100), id: x.id.slice(0, 100), item: x.item.slice(0, 200), rank, quantity: x.quantity, platinum: x.platinum, at: x.at, ...(x.trade === true ? { trade: true as const } : {}), ...(answer ? { answer } : {}), ...(why ? { why } : {}), ...(some(x.marked) ? { marked: x.marked } : {}), ...(some(x.traded) ? { traded: x.traded } : {}), ...(some(x.logged) ? { logged: x.logged } : {}) });
    if (out.length >= SOLD_OUT_MAX) break;
  }
  return out;
}

/** The copies of a failed Sold not marked sold since. */
const owed = (x: SoldOut) => x.quantity - (x.marked ?? 0) - (x.traded ?? 0);

/**
 * Whether a new Sold `r` takes the place of the failure `x`: the same listing, for as many copies
 * as are still not marked, so the same sale clicked again. Not one that may have gone through:
 * what it says (look at the listing first) is still needed.
 */
const replaces = (r: SoldOut, x: SoldOut) => x.id === r.id && !!x.answer && x.answer !== "unclear" && !!x.trade === !!r.trade && owed(x) === r.quantity;

/** The list with a record for a send going out, in the place of a failure of the same sale. */
export const withSoldOut = (list: SoldOut[], r: SoldOut): SoldOut[] => [r, ...list.filter((x) => x.key !== r.key && !replaces(r, x))].slice(0, SOLD_OUT_MAX);

/**
 * The list once `n` more copies of listing `id` are marked sold and logged on Orders: the failures
 * kept earlier for it count them, and one whose copies are all sold by then is let go.
 */
export const soldMarked = (list: SoldOut[], id: string, n: number): SoldOut[] =>
  list.map((x) => (x.id === id && x.answer ? { ...x, marked: (x.marked ?? 0) + n } : x)).filter((x) => !x.answer || owed(x) > 0);

/**
 * The list with what the trades from the game did since each failure was sent, read from their
 * sales (`lowered`, "That sale" too: tradesMarked): one whose copies are all marked sold by then
 * is let go. Copies a trade logged but couldn't mark are counted apart (`logged`): the listing
 * still holds them, so the failure is told, with that. The same list when nothing changes.
 */
export function soldTraded(list: SoldOut[], sales: readonly Sale[]): SoldOut[] {
  let changed = false;
  const out: SoldOut[] = [];
  for (const x of list) {
    if (!x.answer) {
      out.push(x);
      continue;
    }
    const traded = tradesMarked(sales, x.id, x.at);
    // "That sale" itself failing: its trade logged the sale, and its words say so already.
    const logged = x.trade ? 0 : sales.reduce((n, s) => n + (s.trade != null && s.unmarked?.listing === x.id && s.unmarked.at >= x.at ? s.unmarked.count : 0), 0);
    if (traded === (x.traded ?? 0) && logged === (x.logged ?? 0)) {
      out.push(x);
      continue;
    }
    changed = true;
    const next = { ...x, traded, logged };
    if (owed(next) > 0) out.push(next);
  }
  return changed ? out : list;
}

/**
 * The list once that send is answered: its record taken away, or, when it failed while MyOrbiter
 * was leaving or an update was on its way (`leaving`: backend.ts › windowGoing), kept with what is
 * known of it (soldFailure) for the next start. A failure while MyOrbiter stays is said on its
 * row, with Try again: no record.
 */
export function soldAnswered(list: SoldOut[], key: string, answer: { ok: boolean; why: string; leaving: boolean }): SoldOut[] {
  if (answer.ok) {
    // Marked sold: a failure kept earlier for the same listing is no longer worth telling once
    // its copies are all marked, by this Sold or with those before it. "That sale" is counted
    // from its trade's sale instead (soldTraded), once.
    const r = list.find((x) => x.key === key);
    const rest = list.filter((x) => x.key !== key);
    return r && !r.trade ? soldMarked(rest, r.id, r.quantity) : rest;
  }
  if (!answer.leaving) return list.filter((x) => x.key !== key);
  const why = answer.why.trim().slice(0, 300);
  return list.map((x) => (x.key === key ? { ...x, answer: why ? soldFailure(why) : "unclear", ...(why ? { why } : {}) } : x));
}

/**
 * The list once the window stays after all (backend.ts › stayed: an update that stopped, the save
 * before the install, the install or the restart failed): a failure kept while MyOrbiter was
 * leaving is on its row, with Try again, so it isn't told again at the next start. A send still
 * out keeps its record.
 */
export const soldStayed = (list: SoldOut[]): SoldOut[] => list.filter((x) => !x.answer);

/**
 * The list once the row of listing `id` moves on from a failure kept since `since` (its Sold's
 * click, or "That sale"'s with `trade`): Try again, "Log n sold", Dismiss, or nothing left to send.
 * The row stays in use while an update downloads, so without this the next start would tell a
 * failure already settled, or one sale's failures one by one. A send still out keeps its record.
 */
export const soldSettled = (list: SoldOut[], id: string, since: number, trade = false): SoldOut[] => list.filter((x) => !(x.id === id && x.answer && !!x.trade === trade && x.at >= since));

/**
 * The list of Sold clicks still waiting out their Undo, with this one (one per listing: clicked
 * again, the wait restarts with the new count).
 */
export const withSoldWaiting = (list: SoldOut[], r: SoldOut): SoldOut[] => [r, ...list.filter((x) => x.id !== r.id)].slice(0, SOLD_OUT_MAX);

/** The list once listing `id`'s Sold no longer waits: undone, or handed to the send. */
export const soldWaitOver = (list: SoldOut[], id: string): SoldOut[] => list.filter((x) => x.id !== id);

/** When the Sold was sent, for a record told maybe days later: "at 14:05" today, "on Tue 24 Nov at 14:05" another day. */
export function sentWhen(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? `at ${time}` : `on ${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} at ${time}`;
}

/**
 * What the player is told at the next start about a Sold whose last saved record says it was
 * waiting out its Undo. MyOrbiter stopped then without leaving (a crash, a kill, the machine going
 * down), and it wasn't sent; or it was sent and every save since failed, and it may have gone
 * through. The file is the same either way, so both are said, and nothing is sent now.
 */
export function soldWaitingNotice(r: SoldOut, now = Date.now()): { title: string; body: string; line: string } {
  const name = `${r.item}${r.rank != null ? ` R${r.rank}` : ""}`;
  const title = `${name}: maybe not marked sold`;
  const body = `The Sold of ${r.quantity} on warframe.market (${r.platinum}p each), clicked ${sentWhen(r.at, now)}, was still inside its Undo when MyOrbiter last saved it. If MyOrbiter closed then, it wasn't sent. If saving your settings failed after that, it may have been sent. No sale was logged for this click. Nothing was sent again: look at the listing on Orders before marking it sold again.`;
  return { title, body, line: `${title}: ${body}` };
}

/**
 * Everything the next start tells about Sold clicks MyOrbiter didn't see through, oldest first:
 * the sends out or failed while it left (`out`), and the ones still waiting out their Undo
 * (`waiting`). The caller clears both lists once told, so each is told once.
 */
export function soldToTell(out: SoldOut[], waiting: SoldOut[], now = Date.now()): { title: string; body: string; line: string }[] {
  // A Sold waiting takes the place of a failure of the same sale, as it does once sent (withSoldOut).
  out = out.filter((x) => !waiting.some((w) => w.at >= x.at && replaces(w, x)));
  // Each list is newest first: told oldest first, a waiting one after a send of the same moment.
  const all = [...[...out].reverse().map((r) => ({ r, waiting: false })), ...[...waiting].reverse().map((r) => ({ r, waiting: true }))];
  all.sort((a, b) => a.r.at - b.r.at);
  return all.map(({ r, waiting }) => (waiting ? soldWaitingNotice(r, now) : soldOutNotice(r, now)));
}

/**
 * What the player is told at the next start about a send MyOrbiter didn't see through, and the
 * log line, which says the same. Never more than is known: "not marked sold" only when it is
 * known not to have gone through, "warframe.market refused" only when it answered so.
 */
export function soldOutNotice(r: SoldOut, now = Date.now()): { title: string; body: string; line: string } {
  const name = `${r.item}${r.rank != null ? ` R${r.rank}` : ""}`;
  const what = `${r.quantity} sold on warframe.market (${r.platinum}p each)`;
  const when = sentWhen(r.at, now);
  // Copies of the listing sold since: said, as the player may take them for the ones not marked.
  const since = (r.marked ?? 0) + (r.traded ?? 0) + (r.logged ?? 0);
  const copies = `${since} ${since === 1 ? "copy" : "copies"} of this listing ${since === 1 ? "was" : "were"}`;
  const log = r.trade
    ? `The trade from the game logged its sale already.${since ? ` ${copies} marked sold after it.` : ""}`
    : since
      ? `No sale was logged for it, but ${copies} sold and logged after it.`
      : "No sale was logged.";
  const next = since ? "Nothing was sent again: look at the listing on Orders and at Sales before marking more sold." : "Nothing was sent again: if it sold, mark it sold on Orders.";
  // A wait asked for is said as the clock shows it ("until 14:05"), not as the Rust side's milliseconds.
  const until = r.why ? deferredUntil(r.why) : null;
  const why = (r.why ?? "").replace(DEFERRED_MS, (m) => (until != null && Number(m) === until ? new Date(until).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : m)).replace(/[.\s]+$/, "");
  let title: string, body: string;
  if (r.answer === "refused") {
    title = `${name}: not marked sold`;
    body = `warframe.market refused to mark ${what}, sent ${when} while MyOrbiter was closing or updating: ${why}. ${log} ${next}`;
  } else if (r.answer === "unsent") {
    title = `${name}: not marked sold`;
    body = `The Sold of ${r.quantity} on warframe.market (${r.platinum}p each) ${when}, while MyOrbiter was closing or updating, didn't go through: ${why}. ${log} ${next}`;
  } else if (r.answer === "gone") {
    title = `${name}: nothing sent`;
    body = `The Sold of ${r.quantity} (${r.platinum}p each) ${when}, while MyOrbiter was closing or updating, wasn't sent: the listing was already gone from your listings (sold or removed). ${log} Nothing was sent again: look at the listing on Orders and at Sales.`;
  } else {
    title = `${name}: maybe not marked sold`;
    // A failure kept came while the window was still open, maybe minutes before an update's restart.
    const marking = `MyOrbiter ${r.answer === "unclear" ? "was closing or updating" : "closed"} while it was marking ${what}, sent ${when}`;
    // Said as it happened: an answer that came is never said not to have come, and a server's
    // error is said without the words of a refusal.
    const w = errorText(r.why ?? "").trim();
    const server = SOLD_SERVER_ERROR.exec(w);
    const unread = SOLD_UNREAD.exec(w);
    const detail = unread ? unread[1].replace(/[.\s]+$/, "") : "";
    const how =
      r.answer !== "unclear"
        ? `${marking}, before warframe.market answered.`
        : server
          ? `${marking}, and warframe.market answered with a server error (${server[1]}), which doesn't say whether the sale was marked.`
          : unread
            ? `${marking}, and warframe.market answered, but MyOrbiter couldn't read the answer${detail ? ` (${detail})` : ""}.`
            : SOLD_UNREACHABLE.test(w)
              ? `${marking}, and warframe.market's answer didn't come through, or not in full (${why}).`
              : `${marking}, and what warframe.market made of it isn't known${why ? ` (${why})` : ""}.`;
    body = `${how} It may or may not have gone through. ${log} ${since ? next : "Nothing was sent again: look at the listing on Orders before marking it sold again."}`;
  }
  return { title, body, line: `${title}: ${body}` };
}
