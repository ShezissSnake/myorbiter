// A listing row's own work on Orders (Save, Remove, Shown, Sold and the like): the row says what
// it's doing, then that it's done, or why it failed with Try again, in the row itself. A row that
// is working ignores more clicks, and so does a row whose Sold waits out its Undo: an action
// refused so changes nothing, its words and its Try again included, so the row's words and its
// Try again always belong to the action that ran. A failure stays a while, with its reason and
// Try again. A Sold whose wait ends while its row works isn't refused: it waits for the row
// (`whenFree`, through SoldWaits' row hook) and is sent then. A Sold whose send ended unclearly
// (it may have gone through) holds its row until warframe.market's listing has been read again
// (`doubt`), then says what that read showed until the next action on the row.
import { Jobs } from "./job.svelte";
import { errorText } from "./core/errorText";
import { SOLD_COULDNT, SOLD_MAYBE, type SoldChecked } from "./core/soldMarks";

/** A row action's words: while it works, once done, and before the reason when it failed. */
export interface RowWords {
  working: string;
  done: string;
  fail: string;
}

/**
 * A Sold whose send ended unclearly, on its row (soldOnRow): "checking" until a read of the
 * listings newer than the failure is in, then what it showed (core/soldMarks.ts › soldChecked):
 * "listed", Try again sends `count`, unless Orders asks first (Orders.svelte › sendSale: a trade
 * read since the click may be that sale); "gone", the Sold most likely went through, and `log` logs
 * the `count` copies sent, sending nothing. `why`: the failure's words. `done`: the row lets go
 * of its marks (Orders' faded row), as when nothing was left to send.
 */
export interface SoldDoubt {
  stage: "checking" | "listed" | "gone";
  count: number;
  why: string;
  turn: number;
  log: () => void;
  done: () => void;
}

export class RowWork {
  /** Each row's job, by listing id. */
  readonly jobs: Jobs;
  /** The words of each row's action: the last one that ran. */
  words = $state<Record<string, RowWords>>({});
  /** Each row's Try again: the last action that ran, again. */
  retryOf = $state<Record<string, () => void>>({});
  /** A Sold that may have gone through, on its row, until the next action there starts (SoldDoubt). */
  doubt = $state<Record<string, SoldDoubt>>({});
  /**
   * Rows whose Sold failed, until the next action there starts, Dismiss, or a read that shows nothing
   * is owed: longer than the row says so, as the copies may be sold and still on the listing.
   */
  readonly soldFailed = new Set<string>();
  private doubts = 0;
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

  /**
   * A row action can start: the row isn't working, no Sold waits out its Undo on it, and no Sold
   * that may have gone through waits there for the read that tells (`checking`).
   */
  free(id: string): boolean {
    return !this.busy(id) && !this.held(id) && !this.checking(id);
  }

  /** A Sold on that row may have gone through, and warframe.market's listing is still to be read again. */
  checking(id: string): boolean {
    return this.doubt[id]?.stage === "checking";
  }

  /**
   * Some row's Sold may have gone through and waits for the read that tells: a change to every
   * listing (Orders' Remove all my listings) waits too, since copies it takes off would read as
   * that Sold gone (core/soldMarks.ts › soldChecked).
   */
  anyChecking(): boolean {
    return Object.values(this.doubt).some((d) => d.stage === "checking");
  }

  /** A new mark for a doubt, so the read for an older one changes nothing (soldOnRow). */
  doubtTurn(): number {
    return ++this.doubts;
  }

  /** The player lets go of a Sold's doubt once the read is in ("Dismiss"): nothing is sent or logged. */
  dismiss(id: string) {
    const d = this.doubt[id];
    if (!d || d.stage === "checking") return;
    delete this.doubt[id];
    this.soldFailed.delete(id);
    d.done();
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
      // A Sold's doubt on the row goes too: the row speaks of this action now.
      delete this.doubt[id];
      this.soldFailed.delete(id);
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
 * What a Sold on its row needs to tell an unclear end from a refusal, and to settle one
 * (Orders.svelte › sendSale).
 */
export interface SoldCheck {
  /** The failure's words say it may have gone through (core/soldOut.ts › soldFailure, "unclear"). */
  unclear(why: string): boolean;
  /** Resolves once a read of the listings newer than now is in: the routine read, no request of its own. */
  read(): Promise<void>;
  /** After that read, what the `sent` copies of the send that failed come to (core/soldMarks.ts › soldChecked). */
  verdict(sent: number): SoldChecked;
  /** Logs `count` copies sold, at the send's price, sending nothing ("Log n sold"). */
  log(count: number): void;
}

/**
 * A Sold sent on its row (Orders.svelte › sendSale): `n` copies, `left()` the copies still owed,
 * counted from the click (the trades' markings and the listing's fall taken off: copiesToSend).
 * The first try comes from the wait (`fromWait`: `send` is given the count to take after its
 * record's save). A Try again counts again as it is pressed, so copies a trade marked since the
 * failure aren't marked a second time; none left, it sends nothing, says nothing (`nothing()`),
 * and the row goes back. `send` returns as a row action does (null: nothing was left to send, or
 * Orders asked a question instead of sending).
 * The row's words follow the count that goes.
 *
 * A failure is said as what it is known to be: a refusal, or a send that didn't go, "Couldn't
 * mark sold"; an unclear end (`check.unclear`), that it may or may not have gone through. Then the
 * row is held, Try again included, until a read of the listings newer than the failure is in
 * (`check.read`), however long that takes, and then says what that read showed
 * (`check.verdict`): copies still listed, Try again sends what is owed (`send` may ask first
 * instead, as above); the copies gone with no trade to explain it, the Sold most likely went
 * through, and "Log n sold" logs the sale without sending; the trades' markings took them all,
 * the row goes back. That stays until the next action on the row, or "Dismiss".
 */
export function soldOnRow(rows: RowWork, id: string, n: number, left: () => number, fromWait: boolean, send: (count: number, recount?: () => number) => Promise<boolean | null | void>, nothing: () => void = () => {}, check?: SoldCheck): Promise<boolean> {
  let count = n;
  const words: RowWords = { working: `Sending ${n} sold…`, done: `Sold ${n}`, fail: SOLD_COULDNT };
  /** The `sent` copies' send ended unclearly: the row waits for the read that tells. */
  const doubt = (c: SoldCheck, why: string, sent: number) => {
    const turn = rows.doubtTurn();
    const d: SoldDoubt = { stage: "checking", count: sent, why, turn, log: () => void logSale(c, sent), done: nothing };
    rows.doubt[id] = d;
    void c.read().then(() => {
      // Another action on the row since (a Sold, a Save, Dismiss) has taken its place.
      if (rows.doubt[id]?.turn !== turn) return;
      const v = c.verdict(sent);
      if (v.kind === "none") {
        delete rows.doubt[id];
        rows.soldFailed.delete(id);
        const j = rows.jobs.get(id);
        if (j.state === "failed") j.reset();
        nothing();
      } else if (v.kind === "gone") rows.doubt[id] = { ...d, stage: "gone", count: v.log, log: () => void logSale(c, v.log) };
      else rows.doubt[id] = { ...d, stage: "listed", count: v.send };
    });
  };
  /** "Log n sold": a row action of its own, which sends nothing. */
  const logSale = (c: SoldCheck, k: number) =>
    rows.act(id, { working: `Logging ${k} sold…`, done: `Logged ${k} sold`, fail: "Couldn't log it" }, async () => {
      c.log(k);
    });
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
  return rows.act(id, words, async () => {
    const first = fromWait;
    fromWait = false;
    if (!first && counted() < 1) {
      nothing();
      return null;
    }
    try {
      return await (first ? send(count, counted) : send(count));
    } catch (e) {
      // Said as what is known, as the row fails (core/soldOut.ts › soldFailure).
      const why = errorText(e instanceof Error ? e.message : e);
      const unsure = !!check?.unclear(why);
      words.fail = unsure ? SOLD_MAYBE : SOLD_COULDNT;
      rows.words[id] = { ...words };
      rows.soldFailed.add(id);
      if (check && unsure) doubt(check, why, count);
      throw e;
    }
  });
}
