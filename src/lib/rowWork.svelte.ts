// A listing row's own work on Orders (Save, Remove, Shown, Sold and the like): the row says what
// it's doing, then that it's done, or why it failed with Try again, in the row itself. A row that
// is working ignores more clicks. A failure stays a while, with its reason and Try again.
import { Jobs } from "./job.svelte";

/** A row action's words: while it works, once done, and before the reason when it failed. */
export interface RowWords {
  working: string;
  done: string;
  fail: string;
}

export class RowWork {
  /** Each row's job, by listing id. */
  readonly jobs: Jobs;
  /** The words of each row's action. */
  words = $state<Record<string, RowWords>>({});
  /** Each row's Try again. */
  retryOf = $state<Record<string, () => void>>({});

  /** `error`: why a change that returned false didn't go through (the store's error, taken from the top of the page). */
  constructor(
    private error: () => string,
    failMs = 20_000,
  ) {
    this.jobs = new Jobs(undefined, failMs);
  }

  /** That row's job is working. */
  busy(id: string): boolean {
    return this.jobs.busy(id);
  }

  /** Runs a row's change; `f` returns false (or throws) when it didn't go through. */
  act(id: string, words: RowWords, f: () => Promise<boolean | null | void>): Promise<boolean> {
    const j = this.jobs.get(id);
    this.words[id] = words;
    // `null` from `f`: nothing was done after all, and the row goes back as it was.
    const go = () =>
      j.run(async (job) => {
        job.phase = words.working;
        const r = await f();
        if (r === false) throw new Error(this.error());
        return r === null ? null : words.done;
      });
    this.retryOf[id] = () => void go();
    return go();
  }
}

/**
 * A Sold sent on its row (Orders.svelte › sendSale): `n` copies, `left()` the copies a trade from
 * the game left to send. Only the first try comes from the wait (`fromWait`: `send` is given the
 * count to take after its record's save); Try again sends at once the count that went. `send`
 * returns as a row action does (null: nothing was left to send). The row's words follow the count
 * that goes.
 */
export function soldOnRow(rows: RowWork, id: string, n: number, left: () => number, fromWait: boolean, send: (count: number, recount?: () => number) => Promise<boolean | null | void>): Promise<boolean> {
  let count = n;
  const words: RowWords = { working: `Sending ${n} sold…`, done: `Sold ${n}`, fail: "Couldn't mark sold" };
  // Fewer left after the save (a trade marked some): the row says the count that goes.
  const counted = () => {
    const m = left();
    if (m >= 1 && m !== count) {
      count = m;
      words.working = `Sending ${m} sold…`;
      words.done = `Sold ${m}`;
      rows.jobs.get(id).phase = words.working;
    }
    return m;
  };
  return rows.act(id, words, () => {
    const first = fromWait;
    fromWait = false;
    return send(count, first ? counted : undefined);
  });
}
