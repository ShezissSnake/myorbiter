// The words of warframe.market's errors that the page decides by, in one place.
//
// A warframe.market error reaches the page as text only: `MarketError`'s `Display` in
// src-tauri/src/market.rs, sent on by `blocking` in lib.rs. What the next start tells about a Sold
// (core/soldOut.ts), whether MyOrbiter counts itself signed out (marketStore.svelte.ts), when a
// request may go again (core/marketWait.ts, backend.ts) and when a run of +rep or riven checks
// stops (App.svelte, tabs/Rivens.svelte) all depend on those words, so every pattern that reads
// them is here. tests/marketErrorWords.test.ts reads market.rs's messages and fails when a pattern
// here no longer matches the message it is for, or when such a message is gone.
//
// The Rust side's messages, by variant (`{d}` is a detail, `{at}` a time in unix ms):
// - NotLinked:    "Not signed in to warframe.market"
// - Unauthorized: "warframe.market refused the sign-in; sign in again"
// - Rejected:     "warframe.market rejected the request: {d}" (an HTTP status first when
//                 warframe.market answered; without one, MyOrbiter's own checks before sending,
//                 and three the sign-in writes after an answer: a wrong email or password, a
//                 sign-in that returned a status, and no token in the reply. Those three come
//                 only from signing in, so they never reach a Sold's verdict.)
// - Unreachable:  "warframe.market is unreachable: {d}"
// - Unexpected:   "warframe.market answered with something MyOrbiter couldn't read: {d}"
// - Storage:      "couldn't keep the warframe.market sign-in: {d}"
// - Deferred:     "warframe.market asked us to wait until {at}" (backend.ts's `invoke` puts the
//                 time as the clock shows it before the page gets it: core/marketWait.ts)
// The page writes two of these words itself: NOT_SIGNED_IN_WORDS (marketStore's plan, without an
// account) and core/soldOut.ts's NO_LONGER_LISTED.

import { errorText } from "./errorText";

/** NotLinked's words; marketStore also throws them itself when it has no account. */
export const NOT_SIGNED_IN_WORDS = "Not signed in to warframe.market";

/** Deferred's words before its time. */
export const DEFERRED_WORDS = "warframe.market asked us to wait until";

/** Deferred as the Rust side writes it, with its time in unix ms (core/marketWait.ts). */
export const DEFERRED = /warframe\.market asked us to wait until (\d{12,14})\b/;

/** A time in unix ms, as Deferred carries it (core/soldOut.ts puts it as the clock shows it). */
export const DEFERRED_MS = /\b\d{12,14}\b/;

/**
 * Signed out: warframe.market refused the sign-in (Unauthorized), or there is none (NotLinked).
 * marketStore's `isAuthError`: anywhere in the text, any case.
 */
export const SIGNED_OUT = /refused the sign-in|Not signed in/i;

/**
 * Turned away for going too fast: a wait asked for (Deferred, a 429's Retry-After, before and after
 * its time is put as the clock shows it). Automatic +rep (App.svelte) stops its run on it; Rivens'
 * price checks pause on it.
 */
export const WAIT_ASKED = /asked us to wait/;

// A Sold's verdict (core/soldOut.ts › soldFailure), on the words with any "Error: " taken off.
// Unreachable and Unexpected are named by none of these: they come out "unclear".

/** Rejected with a 5xx status: a server or gateway error, after which the change may have been made. */
export const SOLD_SERVER_ERROR = /^warframe\.market rejected the request: (5\d\d)\b/;
/** Rejected with a 4xx status: warframe.market answered no. */
export const SOLD_REFUSED = /^warframe\.market rejected the request: 4\d\d\b/;
/** Unauthorized: warframe.market answered no to the sign-in. */
export const SOLD_SIGN_IN_REFUSED = /^warframe\.market refused the sign-in\b/;
/**
 * Rejected without a status (one checked above): for a Sold, MyOrbiter's own checks before sending.
 * (The sign-in also writes three after an answer, which never reach a Sold's verdict.)
 */
export const SOLD_REJECTED = /^warframe\.market rejected the request: /;
/** Deferred, in either form of its time: not sent. */
export const SOLD_WAIT_ASKED = /^warframe\.market asked us to wait until\b/;
/** NotLinked: not sent. */
export const SOLD_NOT_SIGNED_IN = /^Not signed in to warframe\.market\b/;
/** Storage: not sent. */
export const SOLD_NOT_KEPT = /^couldn't keep the warframe\.market sign-in\b/;

// The words of an "unclear" Sold at the next start (core/soldOut.ts › soldOutNotice): how it is
// said, not what is known (SOLD_SERVER_ERROR's status is said too).

/** Unexpected, with its detail: an answer came, but couldn't be read. */
export const SOLD_UNREAD = /^warframe\.market answered with something MyOrbiter couldn't read\b:?\s*(.*)$/s;
/** Unreachable: the answer didn't come through, or not in full. */
export const SOLD_UNREACHABLE = /^warframe\.market is unreachable\b/;

/**
 * A failed +rep or review check that is a refusal but not a sign-out (marketStore.svelte.ts ›
 * giveRepNow): Rejected with its status, 403, first, as `send_once` writes it (a 403 whose codes
 * mean signed out comes as Unauthorized). Read on the words with any "Error: " taken off, as a
 * Sold's verdict reads them, so that a status anywhere else in the text is not read as one: a
 * server's own text in a Rejected, the address, with the partner's name, in an Unreachable, or a
 * parser's "at line 1 column 403" in an Unexpected.
 */
export const REP_REFUSED = /^warframe\.market rejected the request: 403\b/;

/**
 * What the player is told for a failed +rep or review check, from the error's text: a refusal with
 * status 403 in words that say what may be wrong, and every other error in its own words. A 401
 * comes as Unauthorized ("refused the sign-in; sign in again") and a 429 as Deferred ("asked us to
 * wait until …"), so both are said as they come, and automatic +rep stops its run on the wait.
 */
export function repFailureWords(s: string): string {
  return REP_REFUSED.test(errorText(s).trim()) ? "warframe.market refused it: your account may not be allowed to leave reviews yet, or your sign-in expired (sign out on Orders and in again)" : errorText(s);
}
