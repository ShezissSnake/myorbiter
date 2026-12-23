// Automatic +rep that failed is tried again after a wait (App.svelte's REP_RETRY). One timer serves
// every failure: after each run it is set for the soonest of them, so a second failure in the same
// run (or one whose retry failed again) is never left for the next trade, sign-in or restart. When
// warframe.market asks to wait, the trades due by then count from that moment too (autoRepRun's
// `hold`), so the timer isn't set for them at once.

/**
 * How long until the soonest retry of automatic +rep is due, a second past its wait so the run
 * finds it due; null when no trade still waiting for +rep (`candidates`, repCandidates) has failed.
 */
export function repRetryIn(candidates: readonly { key: string }[], failedAt: (key: string) => number | undefined, now: number, retryAfter: number): number | null {
  let soonest: number | null = null;
  for (const t of candidates) {
    const f = failedAt(t.key);
    if (f == null) continue;
    const due = f + retryAfter - now;
    if (soonest == null || due < soonest) soonest = due;
  }
  return soonest == null ? null : Math.max(0, soonest) + 1_000;
}
