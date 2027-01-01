// Last copies hidden when a private chat opens in game (core/lastCopy.ts holds the rule): hidden
// as it opens, shown again once the wait is over and an inventory read taken since still holds
// the copy, unless they sold or the player showed or hid them by hand meanwhile. After a change of
// account or platform they wait for their own listings to be read again.
//
// The steps around the rule: what is asked of warframe.market, in which order, what is written
// into the saved hidden list and when, and what the log says. They go through the market store
// (`mkt`), given here as `market`, so a test runs them with the stand-in market; App.svelte calls
// `hide` as a chat opens and `showDue` on its timer.
//
// Hide under a price (Orders) can want the same listing hidden. Both ask as their rule
// (`"last-copy"` here), and the store's setShown keeps the two apart: a listing that press hid
// is joined without a request, and one it still holds when this wait ends is let go, not shown.

import { SYNC_READS_NOW } from "./core/fullModeOff";
import { clockSetBack, dueToShow, hideMinutesOf, hideNow, lastCopies, type HiddenForWhisper } from "./core/lastCopy";
import type { MyOrder } from "./core/market";
import { chatWith } from "./core/privateChats";

/** What of the market store (`mkt`) the hiding uses. */
export interface LastCopyMarket {
  readonly linked: boolean;
  readonly orders: MyOrder[];
  /** The account and platform `orders` are of; null when not known. */
  readonly ordersWhose: string | null;
  /** The model the last check counts from: its inventory read's time. */
  readonly model: { observedAt: Date | null } | null;
  item(id: string): { name: string } | undefined;
  note(text: string, tone: "info"): void;
  setShown(orders: MyOrder[], visible: boolean, reread?: boolean, each?: (o: MyOrder) => void, missed?: (o: MyOrder, why: string) => void, by?: "last-copy"): Promise<MyOrder[]>;
}

/** The saved setting (`settings.market.lastCopy`), read afresh at each use: settings can be loaded again meanwhile. */
export type LastCopySettings = () => { optIn: boolean; minutes: number; hidden: HiddenForWhisper[] };

export class LastCopyHiding {
  /** Listings already said to be waiting for a newer inventory read (by id and hide time): said once each. */
  private readonly toldWaiting = new Set<string>();

  constructor(
    private readonly market: LastCopyMarket,
    private readonly lastCopy: LastCopySettings,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** A private chat with each of `who` opened: hides every last copy shown, if the rule is on. */
  async hide(who: string[]) {
    const mkt = this.market;
    const lc = this.lastCopy();
    if (!lc.optIn || !mkt.linked) return;
    const toHide = lastCopies(mkt.orders);
    // Whose they are, as they're asked: the platform can change before the last answer.
    const whose = mkt.ordersWhose;
    // An inventory read dated ahead of the clock is noted as each is hidden: by the timer's next
    // look the clock may have passed its time, and it would count as taken after the hiding.
    const hideOne = (o: MyOrder) => {
      const now = this.now();
      const readAt = mkt.model?.observedAt ? +mkt.model.observedAt : null;
      this.lastCopy().hidden = clockSetBack(hideNow(this.lastCopy().hidden, [o], now, whose), now, readAt);
    };
    // Each one into the list as warframe.market takes it: a quit part way leaves none hidden that
    // MyOrbiter doesn't know of (and so wouldn't show again).
    const hiddenNow = toHide.length ? await mkt.setShown(toHide, false, true, hideOne, undefined, "last-copy") : [];
    if (hiddenNow.length) {
      const names = hiddenNow.map((o) => mkt.item(o.itemId)?.name ?? "a listing");
      mkt.note(`${chatWith(who)}: hid ${names.length === 1 ? names[0] : `${names.length} last-copy listings (${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : ""})`} for ${hideMinutesOf(lc.minutes)} min, back after that if a newer inventory read still has it`, "info");
    }
  }

  /** The timer's turn: shows again the hidden listings whose wait is over, and says once which still wait for a read. */
  async showDue() {
    const mkt = this.market;
    const lc = this.lastCopy();
    if (!lc.hidden.length || !mkt.linked || !mkt.orders.length) return;
    // An emptied minutes box mustn't leave them hidden for ever.
    // Turned off: whatever it hid comes back now (still only against a read taken since).
    const minutes = !lc.optIn ? 0 : hideMinutesOf(lc.minutes);
    // The read the last check (setShown) counts from: a copy sold in game after the whisper is
    // still in an older one.
    const readAt = mkt.model?.observedAt ? +mkt.model.observedAt : null;
    // Saved at once, so that the wait started again isn't started afresh at each look.
    const hidden = clockSetBack(lc.hidden, this.now(), readAt);
    if (hidden !== lc.hidden) this.lastCopy().hidden = hidden;
    const { show, keep, waiting } = dueToShow(hidden, mkt.orders, this.now(), minutes, readAt, mkt.ordersWhose);
    const untold = waiting.filter((h) => !this.toldWaiting.has(`${h.id}|${h.at}`));
    for (const h of untold) this.toldWaiting.add(`${h.id}|${h.at}`);
    if (untold.length) {
      const names = untold.map((h) => mkt.item(mkt.orders.find((o) => o.id === h.id)?.itemId ?? "")?.name ?? "a listing");
      const one = names.length === 1;
      const list = `${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`;
      mkt.note(`Still hidden: ${list}. ${one ? "It comes back only if an inventory read newer than the whisper still has the copy" : "Each comes back only if an inventory read newer than the whisper still has its copy"}. ${SYNC_READS_NOW}. To show ${one ? "it" : "one"} sooner, use ${one ? "its" : "the listing's"} Shown switch on Orders (never-sell and the minimum still count, and the copies you can spare when your inventory has been read)`, "info");
    }
    if (!show.length) {
      if (keep.length !== hidden.length) this.lastCopy().hidden = keep;
      return;
    }
    const before = new Set(hidden.map((h) => h.id));
    const kept = new Set(keep.map((h) => h.id));
    // One Hide under a price still holds is let go (off the list) and stays hidden.
    const shown = await mkt.setShown(show, true, true, undefined, undefined, "last-copy");
    // From the list as it is now: a whisper while this waited may have hidden more, and those stay;
    // one the player showed or hid by hand meanwhile has left the list, and isn't put back.
    const listNow = this.lastCopy().hidden;
    const still = new Map(listNow.map((h) => [h.id, h]));
    const failed = show.filter((o) => !shown.some((x) => x.id === o.id) && still.has(o.id)).map((o) => ({ ...still.get(o.id)!, at: this.now() }));
    this.lastCopy().hidden = [...listNow.filter((h) => !before.has(h.id) || kept.has(h.id)), ...failed];
    if (shown.length) mkt.note(`Shown again${minutes ? `, not sold in ${minutes} min` : ""}: ${shown.map((o) => mkt.item(o.itemId)?.name ?? "a listing").join(", ")}`, "info");
  }
}
