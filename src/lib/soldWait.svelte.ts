// A Sold clicked on Orders waits a few seconds, with Undo, before it's sent: marking sold on
// warframe.market goes on the player's profile and lowers or closes the listing, which a slip of
// the mouse shouldn't do. Undo in that time sends nothing.
//
// A page once opened stays until MyOrbiter goes, and quitting, the window's X and Reload the
// window take no page away first: so while a Sold waits or is being sent, a hook is set with
// backend.ts (whenQuitting) that sends what waits at once and hands leaving the sends that are out,
// which it waits for a moment (beforeLeaving). With nothing waiting and nothing out, no hook is set.
// A Sold clicked while MyOrbiter is already leaving is sent at once (madeWhileLeaving).
//
// A stop with no leaving (a crash, a kill, the machine going down) runs no hook: so while a Sold
// waits it is also kept in the settings (`keep`, core/soldOut.ts › soldWaiting), saved just after
// the click, and the next start tells the player it wasn't sent. It goes when undone or handed to
// the send, whose own record is saved, or tried for at most SAVE_SOON_CAP, before the request goes.
import { madeWhileLeaving, saveSoon, whenQuitting } from "./backend";

/** How long a Sold waits before it's sent. */
export const SOLD_WAIT = 4000;
/**
 * How long after a Sold click or an Undo its record is saved: after the row is drawn, so the
 * save's work doesn't hold the click's answer back, and well inside the wait.
 */
export const SOLD_SAVE_AFTER = 50;

/** A Sold waiting kept in the settings (Orders: core/soldOut.ts › withSoldWaiting, soldWaitOver). */
export interface SoldKeep {
  /** `n` copies of listing `id`, which had `quantity`, wait to be marked sold. */
  waiting(id: string, n: number, quantity: number): void;
  /** Listing `id`'s Sold no longer waits: undone, or handed to the send. */
  over(id: string): void;
}

/**
 * A Sold from its wait, sent with its record (core/soldOut.ts): `record()` writes the record in
 * the settings, and once that save is over (saveSoon) the copies to send are counted (`count`,
 * so a trade from the game that marked some while the save ran is taken off) and the request
 * goes for them; none left, nothing is sent and it resolves to undefined. A waiting Sold handed
 * to the send loses its own record in the same turn (SoldWaits › commit), so when the save went
 * through, a stop at the request leaves the disk saying the Sold is out, told as a maybe. The
 * request goes all the same when the save failed or was still unfinished at SAVE_SOON_CAP: then a
 * stop before the next good save can leave the click's record saying the Sold waits, and the
 * next start tells as not sent a Sold that may have gone. Try again and "That sale" have no
 * waiting record and don't come here. Never throws on its own; the request's rejection comes through.
 */
export function sendRecorded<T>(record: () => void, count: () => number, request: (n: number) => Promise<T>): Promise<T | undefined> {
  record();
  return saveSoon().then(() => {
    const n = count();
    return n < 1 ? undefined : request(n);
  });
}

export class SoldWaits {
  /** How many each listing waits to be marked sold, by listing id, for the row's "Sold n · Undo". */
  pending = $state<Record<string, number>>({});
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Each listing's quantity when the Sold was clicked. */
  private from = new Map<string, number>();
  /** Sends under way, until warframe.market answers. */
  private out = new Set<Promise<unknown>>();
  /** While something waits or is out: leaving sends and waits for it (backend.ts › beforeLeaving). */
  private quitting: (() => void) | null = null;

  /**
   * `send(id, n, from)`: marks `n` of listing `id` sold, `from` being its quantity at the click
   * (the caller sends only what a trade from the game didn't mark meanwhile).
   */
  constructor(
    private send: (id: string, n: number, from: number | undefined) => void | Promise<unknown>,
    private ms = SOLD_WAIT,
    private keep?: SoldKeep,
  ) {}

  /** A Sold of `n` copies of listing `id`, which had `quantity` then: sent once the wait is up. Clicked again, the wait restarts. */
  hold(id: string, n: number, quantity: number) {
    clearTimeout(this.timers.get(id));
    this.pending = { ...this.pending, [id]: n };
    this.from.set(id, quantity);
    this.timers.set(id, setTimeout(() => this.commit(id), this.ms));
    this.quitting ??= whenQuitting(() => this.leave());
    this.kept(() => this.keep?.waiting(id, n, quantity));
    // Clicked while MyOrbiter is already leaving: the wait would outlast the window, so it's sent now.
    if (madeWhileLeaving()) this.commit(id);
  }

  /** Undo: nothing is sent. */
  undo(id: string) {
    const was = id in this.pending;
    this.drop(id);
    this.done();
    if (was) this.kept(() => {});
  }

  /** Sends one now (its wait is up, or MyOrbiter or the page is going away). Once only: a second call finds nothing waiting. */
  commit(id: string) {
    const n = this.pending[id];
    const from = this.from.get(id);
    this.drop(id);
    if (n) this.track(this.send(id, n, from));
    this.done();
  }

  /** Every Sold still waiting is sent: leaving the page doesn't lose one. */
  flush() {
    for (const id of [...this.timers.keys()]) this.commit(id);
  }

  /** A send under way (a Sold, a Try again, a trade's sale): leaving waits for it a moment. */
  track(p: void | Promise<unknown>) {
    if (!p) return;
    this.out.add(p);
    this.quitting ??= whenQuitting(() => this.leave());
    // A send that starts while MyOrbiter is leaving (a Try again, That sale, a Sold clicked then):
    // leaving takes it in, its record saved and its answer waited for while the wait lasts.
    madeWhileLeaving();
    const end = () => {
      this.out.delete(p);
      this.done();
    };
    p.then(end, end);
  }

  /** MyOrbiter is going: every Sold waiting is sent now; resolves once every send out has been answered. */
  leave(): Promise<void> {
    this.flush();
    return Promise.allSettled([...this.out]).then(() => {});
  }

  private drop(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.from.delete(id);
    if (id in this.pending) {
      const { [id]: _, ...rest } = this.pending;
      this.pending = rest;
      // Handed to the send (commit), whose record replaces this one in the same turn, or undone.
      this.guard(() => this.keep?.over(id));
    }
  }
  /** Changes the kept record and saves it soon, off the click. A failure there never stops the Sold or its Undo. */
  private kept(change: () => void) {
    if (!this.keep) return;
    this.guard(change);
    void saveSoon(SOLD_SAVE_AFTER);
  }
  private guard(f: () => void) {
    try {
      f();
    } catch (e) {
      console.error("keeping a waiting Sold in the settings failed", e);
    }
  }
  /** Nothing waits and nothing is out: leaving has nothing to do here. */
  private done() {
    if (this.timers.size || this.out.size || !this.quitting) return;
    this.quitting();
    this.quitting = null;
  }
}
