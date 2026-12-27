// The notification for a sale in game: what you sold, to whom, for how much. Every trade where
// you gave items and got only platinum back is told once, whether or not you're signed in to
// warframe.market; when MyOrbiter also marked the listing sold there, that goes on a second line.
import type { Trade, TradeItem } from "./types";
import { isWholeSet } from "./usedCopy";

/** What became of one item of a sale on warframe.market, when MyOrbiter marked sales from the game. */
/**
 * "unclear": warframe.market gave no answer that says whether the marking went through. "left":
 * logged without marking, as the game's log gave the trade no time (see App.svelte's trade effect).
 * "left before": logged without marking, as the trade is from before this run read the game's log,
 * or from while it wasn't signed in (both with "unasked", as below).
 * "price", "which", "other copy", with "unasked" where Sold wouldn't ask: listed, and not closed
 * (TradeSale.held). "set": it may be part of a set listed whose parts
 * aren't known. "in set": it isn't listed by itself, but in a set of gear traded whole (TradeSale.held). "beside": listed, and left up because of a set in the same trade. "gone": its listing went before it was marked. "unsure": the log doesn't say which riven was traded, so no listing was marked (TradeSale.unsure).
 * "unsure ranked": the same, for one with a rank: Sold on a veiled one's listing wouldn't ask
 * whether it is this sale and would log it again, so the player is sent to Remove instead.
 * "unsure sculpture": an Ayatan sculpture is listed, but which one was traded isn't sure.
 * "hand": in the sales log already. "hand guess": taken for a sale logged by hand that may be another (guessedSale);
 * "hand guess listed": the same, with a listing up it may have sold from instead.
 */
export type SaleOutcome = "marked" | "still listed" | "unclear" | "left" | "left unasked" | "left before" | "left before unasked" | "not listed" | "price" | "price unasked" | "which" | "which unasked" | "other copy" | "set" | "in set" | "beside" | "beside unasked" | "gone" | "unsure" | "unsure ranked" | "unsure sculpture" | "hand" | "hand guess" | "hand guess listed" | "riven";

/** One line of a sale: an item (a whole set when the trade was one), with what became of its listing. */
export interface SoldLine extends TradeItem {
  outcome?: SaleOutcome;
  /** "marked", but its listing held fewer than the `of` copies to mark (those not logged by hand before): `marked` of them. */
  short?: { marked: number; of: number };
  /** Logged, but a set logged by hand just before may be this same sale (TradeSale's `twice`). */
  twice?: true;
  /** The listings left up that this line may have sold from, when a set in the trade kept every one up (TradeSale's `up`); for one logged by hand already, the sets listed that it may be a part of (its `sets`). */
  up?: string[];
}

/** A sale: items out, only platinum in. Buying (platinum out), swaps and gifts aren't. */
export const isSale = (t: Trade) => t.platinum_received > 0 && t.platinum_offered <= 0 && t.offered.length > 0 && t.received.length === 0;

/** How long after a trade it's still worth telling (and acting on): as the marking of sales does. */
export const TELL_WINDOW = 30 * 60_000;

/**
 * Whether a trade is recent enough to tell: from the last half hour. A trade with no time (the
 * log's session start wasn't seen) only once it turns up after this run's first read of its
 * session: the first read can be hours late, after MyOrbiter was closed.
 */
export const recentTrade = (t: Trade, now: number, firstRead: boolean) => (t.at ? now - t.at * 1000 < TELL_WINDOW : !firstRead);

/** "3 × Gauss Prime Neuroptics Blueprint", "Arcane Energize (rank 5)". */
export function soldName(x: TradeItem): string {
  return `${x.count > 1 ? `${x.count} × ` : ""}${x.name}${x.rank != null && x.rank > 0 ? ` (rank ${x.rank})` : ""}`;
}

/** The second line, when every item came out the same; `many`: more than one item. */
const outcomeLine = (o: SaleOutcome, many: boolean) => {
  // What to do when it may have been a listing of yours: Sold asks for ten minutes, then not.
  const soldAsks = `Sold on it in Orders in the next ten minutes asks whether it is this sale. After that, lower or remove the listing instead: Sold would log the sale a second time.`;
  const soldLogsAgain = "lower or remove that listing in Orders. Sold there may log it a second time.";
  const leftBefore = "Logged, and left listed on warframe.market: the trade was made before MyOrbiter read the game's log, or while it wasn't signed in to warframe.market, and the listing may have been changed since. If it still lists what you sold,";
  const noTime = "Logged, and left listed on warframe.market: the game's log gave this trade no time, so MyOrbiter can't be sure it was made while it was running and signed in to warframe.market, and didn't mark it sold by itself";
  const guessed = `Taken for the sale${many ? "s" : ""} you logged by hand around the same time, so not logged again. The game's log doesn't say enough to be sure.`;
  const farPrice = `Logged, but not marked sold on warframe.market: the trade paid under half, or over double, what your listing${many ? "s ask" : " asks"}, so another copy may have been sold.`;
  const whichOne = "Logged, but not marked sold on warframe.market: MyOrbiter can't be sure which of your listings it was, if any.";
  const besideSet = "Logged, but not marked sold on warframe.market: the trade may hold parts of a set, so every listing was left as it is.";
  return {
    marked: "Marked sold on warframe.market and logged.",
    "still listed": `Logged, but still listed on warframe.market: ${many ? "they" : "it"} couldn't be marked sold (see Orders).`,
    unclear: `Logged; warframe.market didn't answer clearly, so ${many ? "they" : "it"} may or may not be marked sold there. Sold on it in Orders in the next ten minutes reads the listing again before marking anything.`,
    left: `${noTime}: Sold on it in Orders in the next ten minutes asks whether it is this sale.`,
    "left unasked": `${noTime}. If the listing still has what you sold, ${soldLogsAgain}`,
    "left before": `${leftBefore} ${soldAsks}`,
    "left before unasked": `${leftBefore} ${soldLogsAgain}`,
    price: `${farPrice} If it was one you list, ${soldAsks}`,
    "price unasked": `${farPrice} If it was one you list, ${soldLogsAgain}`,
    which: `${whichOne} If it was one of them, ${soldAsks}`,
    "which unasked": `${whichOne} If it was one of them, ${soldLogsAgain}`,
    "other copy": `Logged; ${many ? "they are" : "it is"} listed only at another rank or refinement, so no listing was marked sold.`,
    // Followed by what to do about the set (saleNotice).
    set: "Logged, but not marked sold on warframe.market.",
    "in set": `Logged, but not marked sold on warframe.market: the game's log may name only a part of a set when the whole set is sold, and you list the set. If the set was what sold, Sold on it in Orders asks whether it is this sale.`,
    beside: `${besideSet} If it was one you list, ${soldAsks}`,
    "beside unasked": `${besideSet} If it was one you list, ${soldLogsAgain}`,
    gone: `Logged. The listing${many ? "s" : ""} it matched ${many ? "were" : "was"} no longer among your listings, so nothing was marked sold.`,
    "not listed": `Logged; ${many ? "they weren't" : "it wasn't"} listed on warframe.market.`,
    unsure: "Logged, but not marked sold on warframe.market: the game's log doesn't say for sure which riven it was. If it was one of your listings, Sold on it in Orders in the next ten minutes asks whether it is this sale. After that, lower or remove the listing instead: Sold would log the sale a second time.",
    "unsure ranked": "Logged, but not marked sold on warframe.market: the game's log gives it a rank, and a veiled riven has none. If it was the veiled one you list, lower or remove that listing in Orders. Sold there would log it a second time.",
    "unsure sculpture": `Logged, but not marked sold on warframe.market: the game's log doesn't say whether ${many ? "these sculptures" : "this sculpture"} had stars in, so MyOrbiter can't be sure which listing it was. If it was one of yours, Sold on it in Orders in the next ten minutes asks whether it is this sale. After that, lower or remove the listing instead: Sold would log the sale a second time.`,
    hand: "Already in your sales log.",
    "hand guess": guessed,
    "hand guess listed": `${guessed} If ${many ? "one of them" : "it"} was another sale, its listing may still be up: Sold on that listing in Orders marks and logs it.`,
    riven: `Logged. A riven's auction on warframe.market is looked at on its own: if one fits, a notification says what became of it.`,
  }[o];
};
const OUTCOME_WORD: Record<SaleOutcome, string> = {
  marked: "marked sold",
  "still listed": "still listed",
  unclear: "may or may not be marked sold",
  left: "left listed",
  "left unasked": "left listed",
  "left before": "left listed",
  "left before unasked": "left listed",
  "not listed": "not listed",
  price: "not marked sold: the price is far from your listing's",
  "price unasked": "not marked sold: the price is far from your listing's",
  which: "not marked sold: not sure which",
  "which unasked": "not marked sold: not sure which",
  "other copy": "listed only at another rank or refinement",
  set: "not marked sold: may be part of a set you list",
  "in set": "not marked sold: may be the set you list",
  beside: "not marked sold",
  "beside unasked": "not marked sold",
  gone: "its listing was gone",
  unsure: "not marked sold: not sure which",
  "unsure ranked": "not marked sold: it has a rank, a veiled riven has none",
  "unsure sculpture": "not marked sold: not sure which",
  hand: "logged by hand",
  "hand guess": "taken for a sale logged by hand",
  "hand guess listed": "taken for a sale logged by hand; another listing may still be up",
  riven: "riven, its auction looked at on its own",
};

/** The second line of a one-item sale whose listing held fewer copies than were sold. */
function shortLine(count: number, { marked, of }: { marked: number; of: number }): string {
  const rest = of - marked;
  const hand = count - of;
  return (
    `${marked} of ${of} marked sold on warframe.market: the listing held no more. All ${count} are in your sales log${hand > 0 ? `, ${hand} of them from before` : ""}.` +
    ` If you have another listing of it, Sold there in Orders in the next ten minutes asks about the ${rest === 1 ? "one" : rest} not marked. After that, lower that listing instead: Sold would log the sale a second time.`
  );
}

/**
 * The words of a sale's notification. `lines`: the items as MyOrbiter logged them, with what became
 * of each listing, when it marked the sale on warframe.market; else the trade's own items.
 * One item: the title says it all. Several: the title has the count and the total, and the body
 * one line each. What became of the listings is the last line, or beside each item when they differ.
 * `partnerUnread`: the buyer couldn't be looked up on warframe.market, which is what keeps +rep
 * off the notification: the last line says so.
 */
export function saleNotice(t: Trade, lines: SoldLine[] | null = null, partnerUnread = false): { title: string; body: string } {
  const items: SoldLine[] = lines?.length ? lines : t.offered;
  const plat = `${t.platinum_received} platinum`;
  const copies = items.reduce((n, x) => n + x.count, 0);
  const title = items.length === 1 ? `You sold ${soldName(items[0])} to ${t.partner} for ${plat}` : `You sold ${copies} items to ${t.partner} for ${plat}`;
  const outcomes = [...new Set(items.map((x) => x.outcome))];
  // Several items, one of them marked in part: each says what became of it.
  const one = outcomes.length === 1 && (items.length === 1 || !items.some((x) => x.short)) ? outcomes[0] : undefined;
  const body: string[] = [];
  if (items.length > 1) for (const x of items) body.push(`${soldName(x)}${!one && x.outcome ? ` (${x.short ? `${x.short.marked} of ${x.short.of} marked sold` : OUTCOME_WORD[x.outcome]})` : ""}`);
  if (one) body.push(items.length === 1 && items[0].short ? shortLine(items[0].count, items[0].short) : outcomeLine(one, items.length > 1));
  const ofSet = items.filter((x) => x.outcome === "set").reduce((n, x) => n + x.count, 0);
  if (ofSet) body.push(`${ofSet > 1 ? "These may be parts" : "This may be part"} of a set you list, and MyOrbiter doesn't know that set's parts. If the set was what sold, lower or remove its listing in Orders: Sold on it logs the sale a second time. If a part was sold on its own, lower or remove that part's listing instead, if it has one.`);
  if (items.some((x) => x.twice)) body.push("The set you logged by hand around the same time may be this same sale. If it is, it's in your sales log twice: delete either the set or its parts on Sales.");
  const up = [...new Set(items.flatMap((x) => x.up ?? []))];
  // Sold on a set whose parts were logged asks nothing (soldQuestion goes by the name logged), unless the
  // trade logged one of that set too, or it is a set of gear traded whole (soldMarks.ts › loggedOfSet). Said already of a set whose parts aren't known.
  const again = ofSet ? [] : up.filter((n) => / Set$/.test(n) && !isWholeSet(n) && !items.some((x) => x.name === n && !x.outcome?.startsWith("hand")));
  if (up.length) body.push(`No listing in this trade was marked sold on warframe.market. Still listed: ${up.join(", ")}. Lower or remove what sold in Orders.${again.length ? ` Sold on ${again.join(" or ")} there would log this sale a second time.` : ""}`);
  if (partnerUnread) body.push(`Couldn't check whether ${t.partner} is on warframe.market, so no +rep here (see Stats).`);
  return { title, body: body.join("\n") };
}

/** Outcomes that leave nothing to do on Orders. */
const SETTLED: readonly (SaleOutcome | undefined)[] = [undefined, "marked", "not listed", "other copy", "gone", "hand", "hand guess", "riven"];
/** The page a sale's notification opens: Orders when one of its items may still be listed there, else Sales. */
export const saleNoticePage = (lines: SoldLine[] | null): "market" | "sales" => (lines?.some((x) => !!x.short || !!x.up?.length || !SETTLED.includes(x.outcome)) ? "market" : "sales");

/**
 * What to say of a sale whose outcome came after its notification went (core/saleTelling.ts).
 * `again`: something may be left to do on Orders, so it pops up again, under a title that doesn't
 * read as a second sale, as when the sale may be in the log twice; else only its entry in the history
 * is brought up to date.
 */
export function lateSaleNotice(t: Trade, lines: SoldLine[]): { title: string; body: string; to: "market" | "sales"; again: boolean } {
  const { title, body } = saleNotice(t, lines);
  const to = saleNoticePage(lines);
  const again = to === "market" || lines.some((x) => x.twice);
  return { title: again ? `Check your ${to === "market" ? "listings" : "sales log"}: y${title.slice(1)}` : title, body, to, again };
}

/**
 * Which of the game log's trades to tell now, and the keys to remember as looked at. A trade is
 * looked at once (its key goes in `seen`, kept across restarts), told only when it's a sale and
 * recent (see recentTrade).
 */
export function salesToTell<T extends Trade>(trades: T[], key: (t: T) => string, seen: Iterable<string>, now: number, firstRead: boolean): { tell: T[]; fresh: string[] } {
  const had = new Set(seen);
  const fresh = trades.filter((t) => !had.has(key(t)));
  return { tell: fresh.filter((t) => isSale(t) && recentTrade(t, now, firstRead)), fresh: fresh.map(key) };
}

/** How long a notification's +rep button stays: the same day's reach as automatic +rep. */
export const REP_OFFER_WINDOW = 24 * 60 * 60_000;

/** How long the +rep strip after a trade stays (the latest trade's, from its time). */
export const REP_STRIP_WINDOW = 30 * 60_000;
/** Whether the latest trade, made at `at`, is still within the strip's window at `now`. */
export const repStripOpen = (at: number, now: number) => now - at <= REP_STRIP_WINDOW;

/**
 * The time an offer is shown by: the page's clock, which moves on the tick that passes an offer's
 * end; or the real time, when the clock lags behind it (up to 5 s at the slow pace). So an offer
 * that turns up with its end already past (a trade read late) is never shown, not even for a tick.
 */
export const offerTime = (clock: number, now: number) => Math.max(clock, now);

/**
 * Gives +rep only if its offer is still open at the moment of giving: `open` is asked with `now()`
 * then, not with the page's clock (which can be up to a tick behind). An offer whose window has
 * ended gives nothing (undefined); else `give`'s result.
 */
export async function giveWhileOpen<T>(open: (now: number) => boolean, now: () => number, give: () => Promise<T>): Promise<T | undefined> {
  if (!open(now())) return undefined;
  return give();
}

/**
 * Where the +rep offers' windows end: the strip's for the latest trade, and each notification's
 * that offers +rep (from its trade's time, else the notification's). The page's clock moves on the
 * tick that passes one (core/cardsPoll.ts `clockMoves`), so an offer ends within a tick of it.
 * Each is the first millisecond the offer is over (a window's last one still offers it).
 */
export function repDeadlines(trades: readonly { key: string; at: number }[], notices: readonly { at: number; rep?: { key: string } | null }[]): number[] {
  const out: number[] = [];
  if (trades[0]) out.push(trades[0].at + REP_STRIP_WINDOW + 1);
  for (const n of notices) {
    if (!n.rep) continue;
    const key = n.rep.key;
    out.push((trades.find((x) => x.key === key)?.at ?? n.at) + REP_OFFER_WINDOW + 1);
  }
  return out;
}

/**
 * Whether a sale's notification offers +rep for its buyer: you give +rep by hand (automatic +rep
 * off), you're signed in, the buyer is on warframe.market, and neither this trade has been given
 * or let go (Not now) nor the player given +rep on another trade (warframe.market takes one per player).
 */
export function repOffered(o: { key: string; partner: string; at: number; now: number; autoRep: boolean; linked: boolean; onMarket: boolean; rep: Record<string, "given" | "skipped">; trades: { key: string; partner: string }[] }): boolean {
  if (o.autoRep || !o.linked || !o.onMarket || o.rep[o.key] || o.now - o.at > REP_OFFER_WINDOW) return false;
  const who = o.partner.toLowerCase();
  return !o.trades.some((x) => x.partner.toLowerCase() === who && o.rep[x.key] === "given");
}
