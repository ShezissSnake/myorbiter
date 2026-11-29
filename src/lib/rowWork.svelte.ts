// A listing row's own work on Orders (Save, Remove, Shown, Sold and the like): the row says what
// it's doing, then that it's done, or why it failed with Try again, in the row itself. A row that
// is working ignores more clicks, and so does a row whose Sold waits out its Undo: an action
// refused so changes nothing, its words and its Try again included, so the row's words and its
// Try again always belong to the action that ran. A failure stays a while, with its reason and
// Try again. A Sold whose wait ends while its row works isn't refused: it waits for the row
// (`whenFree`, through SoldWaits' row hook) and is sent then.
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
  /** The words of each row's action: the last one that ran. */
  words = $state<Record<string, RowWords>>({});
  /** Each row's Try again: the last action that ran, again. */
  retryOf = $state<Record<string, () => void>>({});
  /** Each row's run under way, while it works (whenFree). */
  private runs = new Map<string, Promise<boolean>>();

  /**
   * `error`: why a change that returned false didn't go through (the store's error, taken from
   * the top of the page). `held`: a row whose Sold waits out its Undo, whose other actions aren't
   * offered meanwhile.
   */
  constructor(
    private error: () => string,
    failMs = 20_000,
    private held: (id: string) => boolean = () => false,
  ) {
    this.jobs = new Jobs(undefined, failMs);
  }

  /** That row's job is working. */
  busy(id: string): boolean {
    return this.jobs.busy(id);
  }

  /** A row action can start: the row isn't working, and no Sold waits out its Undo on it. */
  free(id: string): boolean {
    return !this.busy(id) && !this.held(id);
  }

  /**
   * Resolves once the run under way on that row is over (at once when none is). Another may have
   * started by the time it resolves: the caller looks again (SoldWaits' row hook does).
   */
  async whenFree(id: string): Promise<void> {
    // A job working that this row didn't start (none today): looked at again a moment later, not in a loop of turns.
    await (this.runs.get(id) ?? (this.busy(id) ? new Promise((r) => setTimeout(r, 50)) : undefined));
  }

  /**
   * Runs a row's change; `f` returns false (or throws) when it didn't go through. Refused (false,
   * and nothing changes) while the row isn't free; a Try again likewise.
   */
  act(id: string, words: RowWords, f: () => Promise<boolean | null | void>): Promise<boolean> {
    const j = this.jobs.get(id);
    const go = (): Promise<boolean> => {
      if (!this.free(id)) return Promise.resolve(false);
      // Set as the action starts, never before: one refused leaves the last one's words and Try again.
      this.words[id] = words;
      this.retryOf[id] = () => void go();
      // `null` from `f`: nothing was done after all, and the row goes back as it was.
      const run = j.run(async (job) => {
        job.phase = words.working;
        const r = await f();
        if (r === false) throw new Error(this.error());
        return r === null ? null : words.done;
      });
      this.runs.set(id, run);
      void run.then(() => {
        if (this.runs.get(id) === run) this.runs.delete(id);
      });
      return run;
    };
    return go();
  }
}

/**
 * A Sold sent on its row (Orders.svelte › sendSale): `n` copies, `left()` the copies a trade from
 * the game left to send, counted from the click. The first try comes from the wait (`fromWait`:
 * `send` is given the count to take after its record's save). A Try again counts again as it is
 * pressed, so copies a trade marked since the failure aren't marked a second time; none left, it
 * sends nothing, says nothing (`nothing()`), and the row goes back. `send` returns as a row action
 * does (null: nothing was left to send). The row's words follow the count that goes.
 */
export function soldOnRow(rows: RowWork, id: string, n: number, left: () => number, fromWait: boolean, send: (count: number, recount?: () => number) => Promise<boolean | null | void>, nothing: () => void = () => {}): Promise<boolean> {
  let count = n;
  const words: RowWords = { working: `Sending ${n} sold…`, done: `Sold ${n}`, fail: "Couldn't mark sold" };
  // Fewer left (a trade marked some): the row says the count that goes.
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
    if (first) return send(count, counted);
    if (counted() < 1) {
      nothing();
      return Promise.resolve(null);
    }
    return send(count);
  });
}
