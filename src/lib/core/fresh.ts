/**
 * Whether something done or read at `at` is still fresh at `now`: under `maxAge` ms ago, and not "in
 * the future" (the computer's clock was set back since). Every check that asks how long ago its last
 * one was goes by this, so that none waits for the clock to catch up.
 */
export const fresh = (at: number, maxAge: number, now = Date.now()) => now - at >= 0 && now - at < maxAge;
