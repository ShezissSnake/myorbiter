// Tries again a write that failed (the reward pick, the overlay settings: a file briefly locked,
// say by an antivirus scan), a few times, a little later each time: nothing else would trigger it.
// Counted per thing written, so one that gave up doesn't stop the next for good.

/** Tries for one thing written before giving up on it. */
export const RETRIES = 5;

export interface WriteRetry {
  /** A write of `key` failed: `again` runs later (1 s, 2 s, 4 s…), or false when its tries are spent. */
  failed(key: string, again: () => void): boolean;
  /** A write went through: the count starts again. */
  ok(): void;
}

/**
 * The tries are counted for the last key that failed. Another key (a new screen's pick, changed
 * overlay settings) starts the count again, as does a write that went through.
 */
export function writeRetry(later: (f: () => void, ms: number) => unknown = setTimeout): WriteRetry {
  let key: string | null = null;
  let tries = 0;
  return {
    failed(k, again) {
      if (k !== key) {
        key = k;
        tries = 0;
      }
      if (tries >= RETRIES) return false;
      later(again, 1000 * 2 ** tries++);
      return true;
    },
    ok() {
      key = null;
      tries = 0;
    },
  };
}
