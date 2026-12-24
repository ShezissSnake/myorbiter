// Joins what the marking of sales made of a trade (markTrades' outcome) with the trade's
// notification, whichever is ready first. The notification waits a while for the marking; an
// outcome that comes after it went (the game's log is read before the account: signed out, or
// warframe.market not answering) is handed to `late`, never dropped.
import type { SoldLine } from "./saleNotice";
import type { Trade } from "./types";

export interface SaleTellingPage {
  /** Whether a trade's notification has gone, in this run or an earlier one (settings.market.tradesTold). */
  toldBefore(key: string): boolean;
  /** An outcome that came after its trade's notification: `id`, its entry in the history; null: told by an earlier run. */
  late(id: string | null, t: Trade, lines: SoldLine[]): void;
}

export class SaleTelling {
  /** Trades the marking is working on: their notifications wait for it. */
  private marking = new Set<string>();
  /** What the marking made of a trade, when it finished before its notification asked. */
  private outcomes = new Map<string, SoldLine[] | null>();
  private waits = new Map<string, (lines: SoldLine[] | null) => void>();
  /** Trades whose notification is being made in this run, or went. */
  private asked = new Set<string>();
  /** The history entry of each notification that went; null: none was made (its kind is off). */
  private entries = new Map<string, string | null>();

  constructor(private page: SaleTellingPage) {}

  /** The trade's notification is on its way: called as its key is recorded as told (toldBefore). */
  expect(key: string) {
    this.asked.add(key);
  }
  /** The marking has begun on this trade. */
  start(key: string) {
    this.marking.add(key);
  }
  isMarking(key: string) {
    return this.marking.has(key);
  }
  /** What the marking made of trade `t`; null: it wasn't a sale, or the marking went wrong. */
  outcome(key: string, t: Trade, lines: SoldLine[] | null) {
    this.marking.delete(key);
    const waiting = this.waits.get(key);
    if (waiting) {
      this.waits.delete(key);
      return waiting(lines);
    }
    const id = this.entries.get(key);
    // Told by an earlier run, whose entry isn't known here: no notification of this run will ask.
    const earlier = !this.asked.has(key) && this.page.toldBefore(key);
    if (id === undefined && !earlier) this.outcomes.set(key, lines);
    else if (id !== null && lines) this.page.late(id ?? null, t, lines);
  }
  /**
   * What a trade's notification can say of its listing, once `meanwhile` (the buyer's lookup) is
   * done too. It waits when the marking is on this trade, or will be once the listings are read
   * (`loading`: MyOrbiter starting, or back after an outage). Null: nothing known by then.
   */
  async linesFor(key: string, now: { linked: boolean; autoTrades: boolean; loading: boolean }, meanwhile: () => Promise<unknown>): Promise<SoldLine[] | null> {
    this.expect(key);
    const wait = this.marking.has(key) || this.outcomes.has(key) ? 60_000 : now.linked && now.autoTrades && now.loading ? 20_000 : 0;
    const [lines] = await Promise.all([wait ? this.wait(key, wait) : null, meanwhile()]);
    // One that came while the buyer was looked up is still in time.
    return lines ?? this.take(key);
  }
  /** The trade's notification went, as entry `id` of the history; null: its kind is off. */
  told(key: string, id: string | null) {
    this.entries.set(key, id);
  }
  private take(key: string): SoldLine[] | null {
    const lines = this.outcomes.get(key) ?? null;
    this.outcomes.delete(key);
    return lines;
  }
  private wait(key: string, ms: number): Promise<SoldLine[] | null> {
    if (this.outcomes.has(key)) return Promise.resolve(this.take(key));
    return new Promise((done) => {
      const timer = setTimeout(() => {
        this.waits.delete(key);
        done(null);
      }, ms);
      this.waits.set(key, (lines) => {
        clearTimeout(timer);
        done(lines);
      });
    });
  }
}
