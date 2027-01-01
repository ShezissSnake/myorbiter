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
// runs past its 500 ms cap). One whose wait ends in a question (it may be a trade's sale) stays
// there too, as `asked`, until it is answered. A stop with no leaving (a crash, a kill, the machine going down)
// leaves it. So does a Sold sent while every later save failed, and the file can't tell the two
// apart: it is told as maybe sent.
// The player is told once at the next start, with when the Sold was sent, and nothing is sent
// again by itself. If the window stays after all (an update that stopped: no longer on offer, the
// save before the install, the install or the restart failed), a failure kept is let go
// (`soldStayed`): its row shows it. So is one the player settles on its row meanwhile
// (`soldSettled`), and one a later Sold of at least as many copies marked (`soldAnswered`). Any
// other sale since lets go of nothing: which copies it was can't be known. So a notice says only
// what is known of the Sold itself, true whatever was sold or logged since, and always sends the
// player to Sales and the listing first. A listing's Solds are told in one notice.
import { deferredUntil } from "./marketWait";
import { DEFERRED_MS, SOLD_NOT_KEPT, SOLD_NOT_SIGNED_IN, SOLD_REFUSED, SOLD_REJECTED, SOLD_SERVER_ERROR, SOLD_SIGN_IN_REFUSED, SOLD_UNREACHABLE, SOLD_UNREAD, SOLD_WAIT_ASKED } from "./marketErrors";
import { errorText } from "./errorText";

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
  /** In `soldWaiting`: its wait is over and it wasn't sent, as it asks first whether it is a trade's sale (Orders.svelte › askSold). */
  asked?: true;
  /** What became of it while MyOrbiter was leaving or updating (soldFailure); none: no answer yet. */
  answer?: SoldFailure;
  /** The reason that came with it, as said. */
  why?: string;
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
    out.push({ key: x.key.slice(0, 100), id: x.id.slice(0, 100), item: x.item.slice(0, 200), rank, quantity: x.quantity, platinum: x.platinum, at: x.at, ...(x.trade === true ? { trade: true as const } : {}), ...(x.asked === true ? { asked: true as const } : {}), ...(answer ? { answer } : {}), ...(why ? { why } : {}) });
    if (out.length >= SOLD_OUT_MAX) break;
  }
  return out;
}

/** The list with a record for a send going out. */
export const withSoldOut = (list: SoldOut[], r: SoldOut): SoldOut[] => [r, ...list.filter((x) => x.key !== r.key)].slice(0, SOLD_OUT_MAX);

/**
 * The list once that send is answered: its record taken away, or, when it failed while MyOrbiter
 * was leaving or an update was on its way (`leaving`: backend.ts › windowGoing), kept with what is
 * known of it (soldFailure) for the next start. A failure while MyOrbiter stays is said on its
 * row, with Try again: no record.
 */
export function soldAnswered(list: SoldOut[], key: string, answer: { ok: boolean; why: string; leaving: boolean }): SoldOut[] {
  if (answer.ok) {
    // Marked sold: a failure kept earlier for the same listing (a Try again since, the window
    // still open) is no longer worth telling, when this Sold was of at least as many copies. A
    // smaller one leaves the copies the failure was about unmarked: it is still told.
    const r = list.find((x) => x.key === key);
    return list.filter((x) => x.key !== key && !(r && x.answer && x.id === r.id && x.quantity <= r.quantity));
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

/** What a notice says of one Sold: whether it is known to have failed, what became of it in a few words, and in full. */
interface SoldSaid {
  failed: boolean;
  brief: string;
  how: string;
}

/**
 * A Sold whose last saved record says it was waiting out its Undo. MyOrbiter stopped then without
 * leaving (a crash, a kill, the machine going down), and it wasn't sent; or it was sent and every
 * save since failed, and it may have gone through. The file is the same either way, so both are
 * said, and nothing is sent now. `asked`: the same, its wait over and its question not answered.
 */
const waitingSaid = (r: SoldOut, now: number): SoldSaid => ({
  failed: false,
  brief: "may not have been sent",
  how: `The Sold of ${r.quantity} on warframe.market (${r.platinum}p each), clicked ${sentWhen(r.at, now)}, ${r.asked ? "wasn't sent when MyOrbiter last saved it: a trade read after the click may be that same sale, and the question about it had no answer yet." : "was still inside its Undo when MyOrbiter last saved it. If MyOrbiter closed then, it wasn't sent."} If saving your settings failed after that, it may have been sent.`,
});

/**
 * A send MyOrbiter didn't see through. Never more than is known: failed only when it is known not
 * to have gone through, "warframe.market refused" only when it answered so.
 */
function sentSaid(r: SoldOut, now: number): SoldSaid {
  const what = `${r.quantity} sold on warframe.market (${r.platinum}p each)`;
  const when = sentWhen(r.at, now);
  // A wait asked for is said as the clock shows it ("until 14:05"), not as the Rust side's milliseconds.
  const until = r.why ? deferredUntil(r.why) : null;
  const why = (r.why ?? "").replace(DEFERRED_MS, (m) => (until != null && Number(m) === until ? new Date(until).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : m)).replace(/[.\s]+$/, "");
  if (r.answer === "refused") return { failed: true, brief: "refused", how: `warframe.market refused to mark ${what}, sent ${when} while MyOrbiter was closing or updating: ${why}.` };
  if (r.answer === "unsent") return { failed: true, brief: "didn't go through", how: `The Sold of ${r.quantity} on warframe.market (${r.platinum}p each) ${when}, while MyOrbiter was closing or updating, didn't go through: ${why}.` };
  if (r.answer === "gone") return { failed: true, brief: "not sent", how: `The Sold of ${r.quantity} (${r.platinum}p each) ${when}, while MyOrbiter was closing or updating, wasn't sent: the listing was already gone from your listings (sold or removed).` };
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
  return { failed: false, brief: "may or may not have gone through", how: `${how} It may or may not have gone through.` };
}

export interface SoldNotice {
  title: string;
  body: string;
  /** The log line, which says the same. */
  line: string;
}

/**
 * One notice for a listing's Solds. It starts with where to look first, then each Sold's copies and
 * end in brief, as the pop-up and the bell's list show only the first four lines. The details
 * follow, oldest first: when and how each ended, and that it logged no sale itself. Nothing is said
 * of other sales: a Sold may have been marked or logged another way since.
 */
function listingNotice(told: { r: SoldOut; waiting: boolean }[], now: number): SoldNotice {
  const said = told.map(({ r, waiting }) => (waiting ? waitingSaid(r, now) : sentSaid(r, now)));
  const { item, rank } = told[told.length - 1].r;
  const title = `${item}${rank != null ? ` R${rank}` : ""}: ${said.every((s) => s.failed) ? "a Sold failed" : "a Sold may not have gone through"}`;
  const parts = ["Look at Sales and at the listing before you mark it again.", ...said.map((s, i) => `Sold of ${told[i].r.quantity}: ${s.brief}.`)];
  if (said.length > 1) parts.push("These may be one sale clicked again.");
  parts.push(...said.map((s, i) => `${s.how} This Sold logged no sale itself${told[i].r.trade ? ": the trade from the game logged it already" : ""}.`));
  parts.push("MyOrbiter won't send it again by itself.");
  const body = parts.join(" ");
  return { title, body, line: `${title}: ${body}` };
}

/** What the player is told at the next start about one Sold last saved as waiting out its Undo (waitingSaid). */
export const soldWaitingNotice = (r: SoldOut, now = Date.now()): SoldNotice => listingNotice([{ r, waiting: true }], now);

/** What the player is told at the next start about one send MyOrbiter didn't see through (sentSaid). */
export const soldOutNotice = (r: SoldOut, now = Date.now()): SoldNotice => listingNotice([{ r, waiting: false }], now);

/**
 * Everything the next start tells about Sold clicks MyOrbiter didn't see through, one notice per
 * listing, oldest first: the sends out or failed while it left (`out`), and the ones still waiting
 * out their Undo (`waiting`). The caller clears both lists once told, so each is told once.
 */
export function soldToTell(out: SoldOut[], waiting: SoldOut[], now = Date.now()): SoldNotice[] {
  // Each list is newest first: told oldest first, a waiting one after a send of the same moment.
  const all = [...[...out].reverse().map((r) => ({ r, waiting: false })), ...[...waiting].reverse().map((r) => ({ r, waiting: true }))];
  all.sort((a, b) => a.r.at - b.r.at);
  const listings = new Map<string, typeof all>();
  for (const x of all) listings.set(x.r.id, [...(listings.get(x.r.id) ?? []), x]);
  return [...listings.values()].map((told) => listingNotice(told, now));
}
