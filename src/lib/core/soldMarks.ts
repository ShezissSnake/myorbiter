// A Sold click on Orders and the marking of sales from the game's trades lower the same listings:
// what a click sends, and when it asks first because a trade lowered that listing just before.
import type { Sale, TradeLogEntry } from "../backend";
import { sameSaleItem } from "./sameSale";
import { isWholeSet, ofWholeSet, setAndPart } from "./usedCopy";

/** How long after a trade lowered a listing a Sold click on it asks first. */
export const SOLD_ASK_MS = 10 * 60_000;

/**
 * How long after a trade a Sold click asks when the trade's sale has the other name of a set of gear
 * traded whole: the set for its part, or the part for its set (setAndPart). Longer than for the same
 * name: which of them was sold is only guessed from the log, and Orders asks "Sold?" of the listing
 * left once a later inventory read has them gone, which can be days later.
 */
export const SET_ASK_MS = 7 * 24 * 60 * 60_000;

/**
 * What a Sold click of `n` sends once its undo wait is over, or on its Try again: the copies a
 * trade's marking took meanwhile are taken off, and never more than is listed. 0: nothing to send.
 * The copies taken are the more of `marked`, what the trades' sales record they marked on this
 * listing since the click (tradesMarked), and the listing's fall since the click
 * (`quantityAtClick` to `quantityNow`). So a fall nobody explains (a quantity saved lower
 * elsewhere) still counts, erring low, and copies added to the listing from outside the row
 * don't hide a trade's marking.
 */
export function copiesToSend(n: number, quantityAtClick: number, quantityNow: number, marked = 0): number {
  const already = Math.max(0, marked, quantityAtClick - quantityNow);
  return n - already < 1 ? 0 : Math.min(n - already, quantityNow);
}

/**
 * `copiesToSend` for listing `id` as the listings stand now (Orders' count when a Sold's wait is
 * up, again right before its request, and on Try again). 0 when the listing is gone (a trade from
 * the game closed it, or it was removed): nothing to send and nothing to say.
 */
export function copiesLeftToSend(orders: readonly { id: string; quantity: number }[], id: string, n: number, quantityAtClick: number, marked = 0): number {
  const cur = orders.find((o) => o.id === id);
  return cur ? copiesToSend(n, quantityAtClick, cur.quantity, marked) : 0;
}

/**
 * A read of the listings answers a Sold's wait (Orders' nextRead): kept (`at`, the store's
 * `ordersAt`) since the wait began (`w.seen`), and of the account and platform the Sold went out
 * on (`w.whose`: the store's `whose` as the close was sent). Another account's listings lack the
 * listing, which would read as its copies gone: such a read leaves the wait as it is, until one
 * of the Sold's account. A wait that holds no account is never answered.
 */
export function readAnswers(w: { seen: number | null; whose: string | null }, at: number | null, whose: string | null): boolean {
  return at != null && at !== w.seen && whose != null && whose === w.whose;
}

/**
 * The copies of listing `id` the trades from the game marked sold since `since` (unix ms), as
 * their sales record it (`lowered`, written once the marking was back; "that sale" too). A
 * marking still on its way at `since` already lowered the listing on screen and is counted here
 * as well: that errs low.
 */
export function tradesMarked(sales: readonly Sale[], id: string, since: number): number {
  let n = 0;
  for (const s of sales) if (s.lowered && s.lowered.listing === id && s.lowered.at >= since) n += s.lowered.count;
  return n;
}

/**
 * What a Sold whose send ended unclearly (soldFailure "unclear": it may have gone through) comes
 * to, once a read of the listings newer than the failure is in (`orders`). `sent` copies went,
 * when the listing showed `quantityAtSend`, at `sentAt`; the click was of `n`, with
 * `quantityAtClick` listed, at `clickAt`.
 * - "gone": the listing fell since the send by at least `sent` more than the trades from the game
 *   marked: the Sold most likely went through (a close takes all its copies or none). Nothing is
 *   sent; the row offers to log the `log` copies.
 * - "listed": not so, and copies are still owed: Try again sends `send`, counted as any Try again
 *   (copiesToSend), unless Orders asks first because a trade read since the click may be that
 *   sale. A smaller fall is not the Sold's: it counts as copies sold elsewhere.
 * - "none": the trades' markings took every copy clicked, or the listing is gone with the
 *   trades explaining it: nothing to send or log (the trades logged their own sales).
 * A raise from outside the row between the send and the read hides the Sold's own fall: it reads
 * as "listed" (the limits of a quantity read, as on any Try again). A fall from outside the row
 * (Sell spares, the website) reads as "gone": the row's words say it may be that.
 */
export type SoldChecked = { kind: "gone"; log: number } | { kind: "listed"; send: number } | { kind: "none" };
export function soldChecked(o: { orders: readonly { id: string; quantity: number }[]; sales: readonly Sale[]; id: string; n: number; quantityAtClick: number; clickAt: number; sent: number; quantityAtSend: number; sentAt: number }): SoldChecked {
  const cur = o.orders.find((x) => x.id === o.id);
  const now = cur?.quantity ?? 0;
  if (o.sent >= 1 && o.quantityAtSend - now - tradesMarked(o.sales, o.id, o.sentAt) >= o.sent) return { kind: "gone", log: o.sent };
  const send = cur ? copiesToSend(o.n, o.quantityAtClick, now, tradesMarked(o.sales, o.id, o.clickAt)) : 0;
  return send >= 1 ? { kind: "listed", send } : { kind: "none" };
}

/**
 * A failed Sold's row, in the next-start notice's terms (core/soldOut.ts): a refusal, or a send
 * that didn't go, "Couldn't mark sold"; an unclear end only that it may or may not have gone
 * through, then what the read after it showed. Still listed: Try again sends the copies, but Orders
 * may ask first (Orders.svelte › askSince), so the words promise no send.
 */
export const SOLD_COULDNT = "Couldn't mark sold";
export const SOLD_MAYBE = "Sold may or may not have gone through";
export function soldDoubtWords(stage: "checking" | "listed" | "gone", count: number): string {
  if (stage === "checking") return "Checking your listing on warframe.market: Try again waits for its next read.";
  if (stage === "listed") return `warframe.market still lists the copies, so it most likely didn't go through. Try again sends ${count}, but may ask first when a trade since then could be this sale.`;
  return `warframe.market shows the ${count} gone, and no trade from the game marked them: the Sold most likely went through. No sale was logged. Copies taken off the listing another way since the Sold (Remove all my listings, Sell spares, the website) look the same.`;
}

/**
 * What trades lowered this listing in the last ten minutes (the sales they logged say so in
 * `lowered`): the copies, and the partner of the latest. Null when none did: a Sold click goes
 * ahead. Otherwise it asks first, since the click may be the same sale.
 */
export function soldAfterTrade(listing: string, sales: readonly Sale[], trades: readonly TradeLogEntry[], now: number): { count: number; partner: string | null } | null {
  let count = 0;
  let latest: Sale | null = null;
  for (const s of sales) {
    const l = s.lowered;
    if (!l || l.listing !== listing || now - l.at >= SOLD_ASK_MS) continue;
    count += l.count;
    if (!latest || l.at > latest.lowered!.at) latest = s;
  }
  if (!latest) return null;
  const partner = trades.find((t) => t.key === latest!.trade)?.partner ?? null;
  return { count, partner };
}

/** A listing as the trade's-sale question sees it: its id, its item's name, its rank and its subtype (a relic's refinement, a variant). */
export interface SoldListing {
  id: string;
  name: string;
  rank: number | null;
  subtype: string | null;
}

/**
 * The sale a trade's line logs (placeTradeLine's `left` copies, at the platinum each it was paid),
 * with what its marking did: `lowered`, the `marked` copies sold on its listing; `unmarked`, the
 * copies logged but not marked (warframe.market refused, no listing was a sure match, or the
 * listing held fewer), with the listing it tried while that listing still holds them (none when
 * no listing was a sure match, or the marking closed it), and the refinement the line names.
 * `variant`: the refinement sold, kept on the sale (TradeSale's `variant`).
 * `unclear`: nothing came back to say whether the marking went through (soldFailure "unclear",
 * or MyOrbiter may stop before the answer): the listing's copies as it went, and when. Kept on
 * the copies not marked only when the listing is known; "that sale" then reads it again first.
 * `pending`: the marking is still on its way (markTrades writes this before it sends).
 */
export function tradeLineSale(o: { at: number; name: string; rank: number | null; subtype: string | null; variant?: string; left: number; platinumEach: number; key: string; order: { id: string } | null; marked: number; now: number; unclear?: { from: number; at: number }; pending?: boolean }): Sale {
  const sale: Sale = { at: o.at, item: o.name, rank: o.rank, quantity: o.left, platinum: o.platinumEach, ...(o.variant ? { subtype: o.variant } : {}), trade: o.key };
  if (o.order && o.marked > 0) sale.lowered = { listing: o.order.id, count: o.marked, at: o.now };
  const short = o.left - o.marked;
  const listing = o.marked > 0 ? null : (o.order?.id ?? null);
  if (short > 0)
    sale.unmarked = {
      listing,
      count: short,
      at: o.now,
      ...(o.subtype ? { subtype: o.subtype } : {}),
      ...(listing && o.unclear ? { unclear: o.unclear } : {}),
      ...(listing && o.pending ? { pending: true as const } : {}),
    };
  return sale;
}

/**
 * Whether a trade's copies not marked may be this listing's: only the listing the trade tried,
 * when it is known; else a listing of the refinement the trade's line names, when it names one (a
 * relic's: a listing without one is intact, as listingFor reads it); else any listing of the item.
 */
const mayBe = (u: NonNullable<Sale["unmarked"]>, l: SoldListing) => (u.listing != null ? u.listing === l.id : !u.subtype || (l.subtype ?? "intact") === u.subtype);

/**
 * The listing a trade's copies may have been marked sold on (`unclear`): the one its close was sent
 * to, kept with the mark when the trade itself knows none ("that sale" on a listing picked for it).
 */
const maybeOn = (s: Sale): string | null => (s.unmarked?.unclear ? (s.unmarked.listing ?? s.unmarked.unclear.listing ?? null) : null);

/**
 * The sales a trade logged in the last ten minutes without marking them sold that may be this
 * listing's (same item and rank, mayBe), and those of the last week of its set or its part
 * (SET_ASK_MS), newest first. Not one whose marking is still on its way
 * (`pending`): a "that sale" then could close the copies a second time.
 */
const unmarkedFor = (l: SoldListing, sales: readonly Sale[], now: number) =>
  sales.filter((s) => s.trade != null && s.unmarked && !s.unmarked.pending && (sameSaleItem(s, l) ? now - s.unmarked.at < SOLD_ASK_MS : setAndPart(s.item, l.name) && now - s.unmarked.at < SET_ASK_MS) && mayBe(s.unmarked, l)).sort((a, b) => b.unmarked!.at - a.unmarked!.at);

/**
 * How many copies of `listing` these sales of trades are, `of` each: of a set of gear traded whole,
 * the parts one trade logged one by one are one set together, not one each.
 */
function copiesFor(listing: SoldListing, mine: readonly Sale[], of: (s: Sale) => number): number {
  const whole = isWholeSet(listing.name);
  const by = new Map<string, Map<string, number>>();
  for (const s of mine) {
    const names = by.get(s.trade!) ?? new Map<string, number>();
    by.set(s.trade!, names.set(s.item, (names.get(s.item) ?? 0) + of(s)));
  }
  let n = 0;
  for (const names of by.values()) {
    const parts = whole ? [...names].filter(([item]) => setAndPart(item, listing.name)).map(([, k]) => k) : [];
    n += [...names].filter(([item]) => !whole || !setAndPart(item, listing.name)).reduce((a, [, k]) => a + k, 0) + (parts.length ? Math.max(...parts) : 0);
  }
  return n;
}
const waiting = (s: Sale) => s.unmarked?.count ?? 0;

/** What these sales are logged as, each item with its copies: "1 Prisma Shade and 1 Prisma Burst Laser". */
function loggedAs(mine: readonly Sale[], of: (s: Sale) => number): string {
  const n = new Map<string, number>();
  for (const s of mine) n.set(s.item, (n.get(s.item) ?? 0) + of(s));
  return [...n].map(([item, k]) => `${k} ${item}`).join(" and ");
}

/**
 * A Sold click on `listing` soon after a trade logged a sale of it but could not mark it sold:
 * the copies not marked, summed over `trades` trades, and the partner of the latest. `guess`: one
 * of them knows no listing and no refinement, so the question says which listing "that sale"
 * lowers. `busy`: a "that sale" for one of these trades is out already (claimTradeSale). Null
 * when there are none: the click goes ahead. Otherwise it asks first: the sale's notification
 * sends the player to Orders for that very sale, and logging it again would count it twice.
 * `unclear`: one of them may have been marked sold after all (no clear answer): "that sale" reads
 * the listing again before it sends anything (markTradeSale). `elsewhere`: the other listings one of
 * them may have been marked on, so "that sale" sends nothing from this one. `unmeasured`: one of them
 * may have been marked on this listing with no measure of it then, so nothing is sent either.
 * `as`: some were logged as the listing's set or its part (setAndPart): what all are logged as, with their copies.
 */
export function soldAfterUnmarked(listing: SoldListing, sales: readonly Sale[], trades: readonly TradeLogEntry[], now: number, out: ReadonlySet<string> = new Set()): { count: number; partner: string | null; trades: number; guess: boolean; busy: boolean; unclear?: true; elsewhere?: string[]; unmeasured?: true; as?: string } | null {
  const mine = unmarkedFor(listing, sales, now);
  if (!mine.length) return null;
  const keys = new Set(mine.map((s) => s.trade!));
  // Not while a "that sale" for it is still out: its answer may yet come.
  const doubt = mine.filter((s) => s.unmarked!.unclear && !out.has(s.trade!));
  const elsewhere = [...new Set(doubt.map((s) => maybeOn(s) ?? "").filter((id) => id !== listing.id))];
  return {
    count: copiesFor(listing, mine, waiting),
    partner: trades.find((t) => t.key === mine[0].trade)?.partner ?? null,
    trades: keys.size,
    guess: mine.some((s) => s.unmarked!.listing == null && !s.unmarked!.subtype),
    busy: [...keys].some((k) => out.has(k)),
    ...(doubt.length ? { unclear: true as const } : {}),
    ...(elsewhere.length ? { elsewhere } : {}),
    ...(doubt.some((s) => maybeOn(s) === listing.id && s.unmarked!.unclear!.from < 1) ? { unmeasured: true as const } : {}),
    ...(mine.some((s) => setAndPart(s.item, listing.name)) ? { as: loggedAs(mine, waiting) } : {}),
  };
}

/**
 * What the question about a trade's sale says and whether its Yes is on, from the copies that wait
 * for `listing` as they are now (soldAfterUnmarked), so the words, the button and its tooltip change
 * together while the question is open. `sends`: Yes may send something (at once, or after reading
 * the listing); off whenever markTradeSale would send nothing for certain. `waits`: the copies are
 * known not to be marked, or only unclear on this listing, so "not marked sold" is said of them.
 * `listed`: the listings as they are now, `platinum` this one's price. When the sale may have been
 * marked on one that Sold there can still settle, the words name it.
 */
export function tradeSaleAsk(
  listing: SoldListing,
  platinum: number,
  listed: readonly (SoldListing & { platinum: number; quantity: number })[],
  sales: readonly Sale[],
  now: number,
  out: ReadonlySet<string> = new Set(),
): { sends: boolean; waits: boolean; words: string } {
  const u = soldAfterUnmarked(listing, sales, [], now, out);
  const off = (words: string) => ({ sends: false, waits: false, words });
  if (!u) return off("Its copies don't wait for this listing any more: they were marked sold since, or the time to ask is over. Check this listing's count.");
  if (u.busy) return off("If it's this sale, MyOrbiter is marking it sold right now.");
  if (u.elsewhere) {
    const other = u.elsewhere.length === 1 ? listed.find((l) => l.id === u.elsewhere![0]) : undefined;
    const there = other && soldAfterUnmarked(other, sales, [], now, out);
    if (there && !there.busy && !there.elsewhere && !there.unmeasured) return off(`It may be marked sold already on another of your listings of this item, so nothing is sent from here. Sold on that listing (${other!.quantity} at ${other!.platinum}p) can settle it: Yes there reads it first, and sends only what it still shows.`);
    return off("It may be marked sold already on another of your listings of this item, so nothing is sent from here. Check your listings on warframe.market.");
  }
  if (u.unmeasured) return off("It may be marked sold already, and MyOrbiter can't tell from this listing, so nothing is sent. Check its count on warframe.market.");
  const lowers = u.guess ? ` Yes lowers this listing (${platinum}p).` : "";
  return { sends: true, waits: true, words: `This sale?${u.unclear ? " warframe.market gave no clear answer to MyOrbiter's marking: Yes reads this listing again first, and sends only what it still shows." : ""}${lowers}` };
}

/**
 * Once a read of the listings newer than "that sale" is in (`orders`): how many of the copies
 * waiting for `listing` whose marking may have gone through (`unclear`) most likely did, or null
 * when it can't be told (a record with no measure of the listing as it was sent: nothing is sent
 * for any of them). Measured as soldChecked measures a Sold: the listing's fall since the oldest
 * such marking went (from its `from` to the copies now, none when it is gone), less the copies
 * the trades from the game marked sold on it since (`lowered`, tradesMarked), at most the copies
 * in doubt. A fall from outside (a Sold on Orders, the website) counts as theirs too: that errs
 * toward sending less. Copies added to the listing since hide a fall, as on any Try again.
 */
export function unclearWent(listing: SoldListing, sales: readonly Sale[], orders: readonly { id: string; quantity: number }[], now: number): number | null {
  const doubt = unmarkedFor(listing, sales, now).filter((s) => maybeOn(s) === listing.id);
  if (!doubt.length) return 0;
  if (doubt.some((s) => s.unmarked!.unclear!.from < 1)) return null;
  const first = doubt.reduce((a, b) => (b.unmarked!.unclear!.at < a.unmarked!.unclear!.at ? b : a));
  const { from, at } = first.unmarked!.unclear!;
  const left = orders.find((o) => o.id === listing.id)?.quantity ?? 0;
  // Only trades marked strictly after the close went: one marked in the same moment (an earlier
  // line of the same batch, answered just before) was already off `from`, the listing as read then.
  const fall = from - left - (tradesMarked(sales, listing.id, at) - markedAt(sales, listing.id, at));
  const copies = copiesFor(listing, doubt, waiting);
  return Math.max(0, Math.min(copies, fall));
}

/**
 * Whether a trade's sale still needs `listing`'s copies as they are, so a press that shows hidden
 * listings doesn't lower it to `room` now: a marking on it is on its way or got no clear answer
 * (unclearWent would take the copies the press takes off for that sale's), or more copies wait to
 * be marked on it than would be left.
 */
export function tradeHolds(listing: SoldListing, sales: readonly Sale[], room: number, now: number): boolean {
  if (sales.some((s) => s.unmarked?.pending && s.unmarked.listing === listing.id)) return true;
  const mine = unmarkedFor(listing, sales, now);
  return mine.some((s) => maybeOn(s) === listing.id) || copiesFor(listing, mine.filter((s) => s.unmarked!.listing === listing.id), waiting) > room;
}

/**
 * How long "that sale" on an unclear marking waits for the next read of the listings (a routine
 * read comes about every 30 s): four of them. Signed out, another account, or reads failing, none
 * comes; then it ends with nothing sent, and Try again waits afresh.
 */
export const READ_WAIT_MS = 120_000;
async function readWithin(read: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error("no new read of your listings came, so nothing was sent: try again once Orders shows them")), ms)));
  try {
    await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Copies the trades' sales say were marked on listing `id` at exactly `at`. */
const markedAt = (sales: readonly Sale[], id: string, at: number) => sales.reduce((n, s) => n + (s.lowered?.listing === id && s.lowered.at === at ? s.lowered.count : 0), 0);

/**
 * The trades' sales once a read settled their unclear markings on `listing` (unclearWent): `went`
 * copies are recorded as marked (`lowered`, nothing sent for them), oldest first; what is left
 * waits as plainly not marked, so "that sale" sends it.
 */
export function settleUnclear(sales: readonly Sale[], listing: SoldListing, went: number, now: number): Sale[] {
  const doubt = unmarkedFor(listing, sales, now).filter((s) => maybeOn(s) === listing.id).reverse();
  const plain = (s: Sale): Sale => {
    const unmarked = { ...s.unmarked! };
    delete unmarked.unclear;
    return { ...s, unmarked };
  };
  const settled = doubt.map(plain);
  return markCopies(sales.map((s) => (doubt.includes(s) ? settled[doubt.indexOf(s)] : s)), settled, listing, went, now);
}

/**
 * The trades' sales as "that sale" for `listing` is sent: its copies still waiting are recorded as
 * unclear, with the listing's copies as the close goes (`from`) and when. Written before the
 * request, so a quit before the answer, or an end that says nothing, leaves them so, and the next
 * "that sale" reads the listing first. A trade that knows no listing keeps knowing none (another
 * listing of the item still asks), and the mark names the one the close went to.
 */
export function sendingFor(sales: readonly Sale[], listing: SoldListing, keys: readonly string[], from: number, now: number): Sale[] {
  const mine = new Set(unmarkedFor(listing, sales, now).filter((s) => keys.includes(s.trade!)));
  return sales.map((s) => (mine.has(s) ? { ...s, unmarked: { ...s.unmarked!, unclear: { from, at: now, ...(s.unmarked!.listing == null ? { listing: listing.id } : {}) } } } : s));
}

/**
 * The trades' sales once that send (sendingFor, at `at`) has a clear answer: its mark is taken off,
 * and the copies wait as they did before it. Found by the mark, not by the record: the sales may
 * have changed while the send was out.
 */
export function answeredFor(sales: readonly Sale[], listing: SoldListing, keys: readonly string[], at: number): Sale[] {
  return sales.map((s) => {
    if (maybeOn(s) !== listing.id || !keys.includes(s.trade!) || s.unmarked!.unclear!.at !== at) return s;
    const unmarked = { ...s.unmarked! };
    delete unmarked.unclear;
    return { ...s, unmarked };
  });
}

/**
 * The sales as MyOrbiter starts: a trade's marking still on its way when it last stopped
 * (`pending`) may or may not have gone through, so it becomes unclear, its ten minutes for
 * "that sale" counted from now. `told`: one line each, for the next-start notice. Null when there
 * are none.
 */
export function pendingAtStart(sales: readonly Sale[], now: number): { sales: Sale[]; told: { item: string; rank: number | null; count: number; at: number }[] } | null {
  if (!sales.some((s) => s.unmarked?.pending)) return null;
  const told: { item: string; rank: number | null; count: number; at: number }[] = [];
  const out = sales.map((s) => {
    const u = s.unmarked;
    if (!u?.pending) return s;
    told.push({ item: s.item, rank: s.rank, count: u.count, at: u.unclear?.at ?? u.at });
    const next = { ...u, at: now, unclear: u.unclear ?? { from: 0, at: u.at } };
    delete next.pending;
    return { ...s, unmarked: next };
  });
  return { sales: out, told };
}

/**
 * The sales trades logged in the last week of the set `listing` is a part of, or of a part of the set
 * it is (setAndPart), that don't wait for it (unmarkedFor): marked on the other's listing, or taken
 * for a sale logged by hand. The copies, the partner of the latest, how many trades, and what they
 * are logged as, with their copies. Null when there are none.
 */
export function loggedOfSet(listing: SoldListing, sales: readonly Sale[], trades: readonly TradeLogEntry[], now: number): { count: number; partner: string | null; trades: number; as: string } | null {
  const wait = new Set(unmarkedFor(listing, sales, now));
  const mine = sales.filter((s) => s.trade != null && !wait.has(s) && now - s.at < SET_ASK_MS && setAndPart(s.item, listing.name)).sort((a, b) => b.at - a.at);
  if (!mine.length) return null;
  return { count: copiesFor(listing, mine, (s) => s.quantity), partner: trades.find((t) => t.key === mine[0].trade)?.partner ?? null, trades: new Set(mine.map((s) => s.trade)).size, as: loggedAs(mine, (s) => s.quantity) };
}

/**
 * What a Sold click on `listing` asks first, if anything: `marked`, copies a trade's sale marked
 * sold on this listing in the last ten minutes (soldAfterTrade), or, with none and nothing that
 * waits, those a trade logged of its set or its part (loggedOfSet, with `as`); `unmarked`, copies of a trade's
 * sale that wait, not marked, for this listing (soldAfterUnmarked). Null: neither, and the click
 * goes ahead. With `marked` alone it asks whether one more sold since; with `unmarked` whether the
 * click is that sale. With both, one question with three answers (soldAnswers): that sale (marks
 * the copies that wait, logs nothing), the one already marked (sends nothing), or another (marks
 * and logs). Whichever was sold, an answer is true and logs no sale a trade already logged.
 */
export function soldQuestion(listing: SoldListing, sales: readonly Sale[], trades: readonly TradeLogEntry[], now: number, out: ReadonlySet<string> = new Set()): { marked: { count: number; partner: string | null; trades?: number; as?: string } | null; unmarked: ReturnType<typeof soldAfterUnmarked> } | null {
  const unmarked = listing.name ? soldAfterUnmarked(listing, sales, trades, now, out) : null;
  const marked = soldAfterTrade(listing.id, sales, trades, now) ?? (unmarked ? null : loggedOfSet(listing, sales, trades, now));
  return marked || unmarked ? { marked, unmarked } : null;
}

/**
 * Before "that sale" (or its Try again) is sent: the trades whose copies it marks, added to `out`
 * (the trades with a "that sale" out), and `send`, the copies to send: the fewer of `asked` (what
 * the question showed) and what is still not marked for them now, as an answer from another
 * listing may have marked some since the question opened. `send` 0, with no keys: nothing is
 * waiting any more, and nothing is sent. Null when one of them is out already, from this listing
 * or another: nothing is sent. So two answers never close the same copies twice. The caller takes
 * the keys out of `out` once its call is back.
 */
export function claimTradeSale(listing: SoldListing, sales: readonly Sale[], now: number, out: Set<string>, asked: number): { keys: string[]; send: number } | null {
  const mine = unmarkedFor(listing, sales, now);
  const keys = [...new Set(mine.map((s) => s.trade!))];
  if (keys.some((k) => out.has(k))) return null;
  const send = Math.min(asked, copiesFor(listing, mine, waiting));
  if (send < 1) return { keys: [], send: 0 };
  for (const k of keys) out.add(k);
  return { keys, send };
}

/**
 * The row's line once "that sale" is back: `Sold n` when all `asked` went. When fewer went, the
 * rest was marked from another listing or is past the time to ask. The record can't always tell
 * which (it may still call copies another listing closed unmarked), so the line names both and
 * sends the player to the listing's count, never to Sold.
 */
export function tradeSaleLine(send: number, asked: number, went = 0): string {
  // An earlier marking, the trade's own or a "that sale", went through as far as the listing shows
  // (unclearWent): those copies weren't sent again.
  if (went > 0) return `warframe.market shows ${went} gone already: an earlier marking most likely went through${send ? `. Sold ${send} more` : ", so nothing was sent"}.`;
  if (send >= asked) return `Sold ${send}`;
  return `${send ? `${send} marked: the rest of that trade` : "None marked: that trade"} was marked already or is too long ago to ask about; check this listing's count.`;
}

/**
 * "That sale" (or its Try again) for `listing`, asked with the `asked` copies the question showed:
 * claims the trades' copies still not marked (claimTradeSale), sets the row's `words` for what is
 * sent, sends nothing when nothing is left, else closes `send` copies with `close` (the store's
 * `sold` for the listing) and records what it closed on the trades' sales (markedForTrade). The
 * claim is given back whatever the call did. Throws when the call fails or another answer for
 * these trades is out. `io.sales` is read when needed, so the record is made on the sales as they
 * are when the call is back.
 *
 * When one of those copies' marking may have gone through (`unclear`), nothing is sent before a
 * read of the listings newer than this answer is in (`io.read`, Orders' wait for the routine
 * read; `io.orders`, the listings then): the copies its fall shows gone are recorded as marked
 * and not sent (unclearWent, settleUnclear), and only the rest go. With no read to wait for, or
 * no measure of the listing, nothing is sent; nor when they may have gone through on another
 * listing, which this one's fall can't tell. Its own close is recorded the same way before it goes
 * (sendingFor), and the mark is taken off once the answer is clear (answeredFor): MyOrbiter gone
 * before the answer, a throw, or an end with no clear answer (`io.unclear`, soldFailure's verdict)
 * leaves it, so Try again, or "that sale" after the next start, reads first too.
 */
export async function markTradeSale(
  listing: SoldListing,
  asked: number,
  words: { working: string; done: string },
  io: {
    sales: () => readonly Sale[];
    setSales: (sales: Sale[]) => void;
    out: Set<string>;
    now: () => number;
    close: (n: number, failed: (why: string) => void) => Promise<{ quantity: number } | null>;
    phase?: (working: string) => void;
    read?: () => Promise<void>;
    /** How long to wait for that read (READ_WAIT_MS): then nothing is sent, and the row says so. */
    readWait?: number;
    orders?: () => readonly { id: string; quantity: number }[];
    unclear?: (why: string) => boolean;
  },
): Promise<void> {
  // Never more than is still not marked: another listing's answer may have marked some.
  const claim = claimTradeSale(listing, io.sales(), io.now(), io.out, asked);
  if (!claim) throw new Error("already being marked sold from another listing");
  try {
    let send = claim.send;
    let went = 0;
    const doubt = send > 0 ? unmarkedFor(listing, io.sales(), io.now()).filter((s) => claim.keys.includes(s.trade!) && s.unmarked!.unclear) : [];
    if (doubt.some((s) => maybeOn(s) !== listing.id)) throw new Error("nothing sent: it may have been marked sold already on another listing of this item. Check your listings on warframe.market");
    if (doubt.length) {
      if (!io.read || !io.orders) throw new Error("it may have been marked sold already: check this listing's count on warframe.market");
      words.working = "Checking your listing on warframe.market…";
      io.phase?.(words.working);
      await readWithin(io.read(), io.readWait ?? READ_WAIT_MS);
      const w = unclearWent(listing, io.sales(), io.orders(), io.now());
      if (w == null) throw new Error("it may have been marked sold already, and MyOrbiter can't tell from the listing: check its count on warframe.market");
      went = w;
      io.setSales(settleUnclear(io.sales(), listing, went, io.now()));
      // What is still not marked now, never more than the question showed less what went.
      const wait = copiesFor(listing, unmarkedFor(listing, io.sales(), io.now()).filter((s) => claim.keys.includes(s.trade!)), waiting);
      send = Math.max(0, Math.min(asked - went, wait));
    }
    // Set afresh on each try (Try again runs this again): the count sent.
    words.done = tradeSaleLine(send, asked, went);
    words.working = `Sending ${send} sold…`;
    io.phase?.(words.working);
    // A close call with 0 would close a copy: the store raises any count under 1 to 1.
    if (!send) return;
    let why = "";
    const before = io.orders?.().find((o) => o.id === listing.id)?.quantity ?? 0;
    // In the same turn as the request: settings saved from here on hold it.
    const at = io.now();
    io.setSales(sendingFor(io.sales(), listing, claim.keys, before, at));
    const sale = await io.close(send, (r) => (why = r));
    if (!sale) {
      if (!io.unclear?.(why)) io.setSales(answeredFor(io.sales(), listing, claim.keys, at));
      throw new Error(why || "warframe.market didn't take it");
    }
    io.setSales(markedForTrade(answeredFor(io.sales(), listing, claim.keys, at), listing, sale.quantity, io.now()));
  } finally {
    for (const k of claim.keys) io.out.delete(k);
  }
}

/**
 * The copies each answer of that question sends: "that sale" the trades' `count` they could not
 * mark (and logs nothing), "another sale" the click's `n` (and logs it). The focus starts on the
 * one that sends least; on "that sale" when both send as many, as it logs nothing more. `marked`:
 * copies of a trade were also marked sold on this listing in the last ten minutes (soldQuestion),
 * so a third answer, `same`, says the click was that sale: it sends nothing, and the focus starts
 * there.
 */
export const soldAnswers = (n: number, count: number, marked = false) => ({
  that: count,
  another: n,
  same: marked,
  focus: marked ? ("same" as const) : count <= n ? ("that" as const) : ("another" as const),
});

/**
 * "That sale": `sent` copies of `listing` were marked sold for the trades' sales that
 * soldAfterUnmarked counted, newest first. Each records its copies in `lowered` (so a further
 * click asks soldAfterTrade's question) and keeps in `unmarked` only what is still not marked. No
 * sale is added. A sale whose `lowered` names another listing had that listing closed by the
 * marking (it held fewer copies than were sold), so it is replaced. The copies of a sale logged
 * as the listing's set or its part (setAndPart) become a sale of the listing's own item (takeAs): the
 * player has said what was sold.
 */
export function markedForTrade(sales: readonly Sale[], listing: SoldListing, sent: number, now: number): Sale[] {
  return markCopies(sales, unmarkedFor(listing, sales, now), listing, sent, now);
}

/** `copies` of `listing` recorded as marked sold on it now, on the sales that wait for it (`mine`, records of `sales`), in their order (markedForTrade). */
function markCopies(sales: readonly Sale[], mine: readonly Sale[], listing: SoldListing, copies: number, now: number): Sale[] {
  const out = [...sales];
  let left = copies;
  const taken = new Set<Sale>();
  for (const s of mine) {
    if (left < 1) break;
    if (taken.has(s)) continue;
    if (setAndPart(s.item, listing.name)) {
      const group = mine.filter((x) => x.trade === s.trade && setAndPart(x.item, listing.name));
      for (const x of group) taken.add(x);
      const n = Math.min(left, copiesFor(listing, group, waiting));
      left -= n;
      takeAs(out, group, listing, n, now);
      continue;
    }
    const u = s.unmarked!;
    const take = Math.min(left, u.count);
    left -= take;
    const had = s.lowered?.listing === listing.id ? s.lowered.count : 0;
    const next: Sale = { ...s, lowered: { listing: listing.id, count: had + take, at: now } };
    if (take < u.count) next.unmarked = { ...u, count: u.count - take };
    else delete next.unmarked;
    out[out.indexOf(s)] = next;
  }
  return out;
}

/**
 * `n` copies of one trade's sales logged as `listing`'s set or its parts (`group`) become sales of
 * the listing's own item in `out`, at the platinum they made together: `n` of each part, for a set.
 * What is left of them stays as it was logged, still waiting. A line logged in two records, some
 * copies one platinum dearer (trades.ts › linePriced), is taken from as one.
 */
function takeAs(out: Sale[], group: readonly Sale[], listing: SoldListing, n: number, now: number): void {
  let platinum = 0;
  const at = out.indexOf(group[0]);
  const wfm = group.find((s) => s.wfm)?.wfm;
  const need = new Map<string, number>();
  for (const s of group) {
    const want = Math.min(need.get(s.item) ?? n, s.unmarked!.count);
    need.set(s.item, (need.get(s.item) ?? n) - want);
    if (want < 1) continue;
    const dearer = out.find((x) => x !== s && x.trade === s.trade && x.item === s.item && x.at === s.at && x.platinum === s.platinum + 1 && !x.unmarked && !x.lowered);
    let left = want;
    const rest: Sale[] = [];
    for (const x of dearer ? [s, dearer] : [s]) {
      const k = Math.min(left, x.quantity);
      left -= k;
      platinum += k * x.platinum;
      const kept: Sale = { ...x, quantity: x.quantity - k };
      if (k) delete kept.wfm;
      delete kept.unmarked;
      delete kept.lowered;
      if (kept.quantity) rest.push(kept);
      out.splice(out.indexOf(x), 1);
    }
    if (rest.length) {
      if (s.unmarked!.count > want) rest[0].unmarked = { ...s.unmarked!, count: s.unmarked!.count - want };
      if (s.lowered) rest[0].lowered = s.lowered;
    }
    out.splice(Math.min(at, out.length), 0, ...rest);
  }
  const each = Math.floor(platinum / n);
  const more = platinum - each * n;
  const { at: when, rank, trade } = group[0];
  const sold: Sale = { at: when, item: listing.name, rank, quantity: n - more, platinum: each, trade, ...(wfm ? { wfm } : {}), lowered: { listing: listing.id, count: n, at: now } };
  out.splice(Math.min(at, out.length), 0, sold, ...(more ? [{ at: when, item: listing.name, rank, quantity: more, platinum: each + 1, trade }] : []));
}

/** The trades the log has sales of: those a Sold click already knew (withSold, soldElsewhere). */
export const tradesLogged = (sales: readonly Sale[]): ReadonlySet<string> => new Set(sales.flatMap((s) => (s.trade != null ? [s.trade] : [])));

/**
 * Whether a trade read since a Sold click on `listing` (none of `had`, tradesLogged at the click) went
 * to a listing of its set or its part, marked there or on its way to be: the click may be that
 * sale, so Orders asks instead of sending it.
 */
export const soldElsewhere = (listing: SoldListing, sales: readonly Sale[], had: ReadonlySet<string>): boolean =>
  sales.some((s) => s.trade != null && !had.has(s.trade) && setAndPart(s.item, listing.name) && (!!s.lowered || !!s.unmarked?.listing));

/**
 * Whether the marking of a trade read since a Sold click on `listing` (none of `had`) ended with no
 * clear answer on that very listing (a server error): it may have lowered it or not, and the click
 * may be that sale, so Orders asks instead of sending it.
 */
export const soldUnclear = (listing: SoldListing, sales: readonly Sale[], had: ReadonlySet<string>): boolean =>
  sales.some((s) => s.trade != null && !had.has(s.trade) && !s.unmarked?.pending && maybeOn(s) === listing.id);

/** Of the sales of trades read since a Sold click (`came`): those that wait for `listing`, not marked, with no marking of theirs in doubt. */
const waitFor = (listing: SoldListing, came: readonly Sale[], now: number) => unmarkedFor(listing, came, now).filter((s) => !s.unmarked!.unclear);

/**
 * Whether a trade read since a Sold click on `listing` (none of `had`), a set of gear traded whole
 * or a part of one, logged a sale that waits for it (unmarkedFor): not marked, or with a "that
 * sale" for it sent from another listing and no clear answer to it yet (the trade knows no listing,
 * so it still waits for this one too). A Sold going through joins its own sale to these (withSold):
 * the copies not marked it records as marked here, and a sale of its set or its part in doubt on
 * another listing it counts as done, so nothing is logged for those copies. That is meant for a
 * trade read while the Sold waits or is on its way. After a Sold that failed the listing still
 * holds its copies, and the trade may be another sale, of a part that wasn't listed or of the
 * other listing: Try again asks instead of sending it, as a first click does (soldQuestion goes by
 * the same sales).
 */
export const soldWaited = (listing: SoldListing, sales: readonly Sale[], had: ReadonlySet<string>, now: number): boolean =>
  ofWholeSet(listing.name) && unmarkedFor(listing, sales.filter((s) => s.trade != null && !had.has(s.trade)), now).length > 0;

/**
 * The log once a Sold click's `sale` on `listing` went through, sent at `sentAt`. For a set of gear
 * traded whole, or a part of one, the copies a trade logged since the click (none of `had`,
 * tradesLogged then) are this sale's: the log may name only a part, and with the listing already
 * lowered the marking finds nothing to mark. They are recorded as marked here, and only the
 * copies beyond them are logged. Copies a trade marked on this listing before the send were taken off
 * it (copiesToSend), so they don't count. Any other item is logged as it is.
 */
export function withSold(sales: readonly Sale[], listing: SoldListing, sale: Sale, o: { had: ReadonlySet<string>; sentAt: number; now: number }): Sale[] {
  if (!ofWholeSet(listing.name)) return [sale, ...sales];
  const came = sales.filter((s) => s.trade != null && !o.had.has(s.trade));
  const wait = waitFor(listing, came, o.now);
  const take = Math.min(sale.quantity, copiesFor(listing, wait, waiting));
  const out = markCopies(sales, wait, listing, take, o.now);
  // Marked, or on its way to be: on this listing since the send, or on one of its set or its part.
  const here = (s: Sale) => (s.lowered?.listing === listing.id && s.lowered.at >= o.sentAt) || (s.unmarked?.listing === listing.id && s.unmarked.at >= o.sentAt);
  const done = came.filter((s) => !wait.includes(s) && (setAndPart(s.item, listing.name) ? !!s.lowered || !!s.unmarked : sameSaleItem(s, listing) && here(s)));
  const left = sale.quantity - take - copiesFor(listing, done, (s) => s.quantity);
  return left > 0 ? [{ ...sale, quantity: left }, ...out] : out;
}

/**
 * A sale typed on the Sales page at `at`, of `item`: the trades' sales of the same item and rank,
 * or of its set or its part (setAndPart), from the ten minutes before (their copies, summed over `trades` trades, and the partner of the
 * latest). Stats counts such a trade by its own sale, so the typed one would be a second; the page
 * says so before it adds it. Null when there are none.
 */
export function tradeSaleNear(sales: readonly Sale[], trades: readonly TradeLogEntry[], item: { name: string; rank: number | null }, at: number): { count: number; partner: string | null; trades: number } | null {
  const mine = sales.filter((s) => s.trade != null && at - s.at >= 0 && at - s.at < SOLD_ASK_MS && (sameSaleItem(s, item) || setAndPart(s.item, item.name))).sort((a, b) => b.at - a.at);
  if (!mine.length) return null;
  const partner = trades.find((t) => t.key === mine[0].trade)?.partner ?? null;
  return { count: mine.reduce((n, s) => n + s.quantity, 0), partner, trades: new Set(mine.map((s) => s.trade)).size };
}

/**
 * The Sales page's Add, a second time for the same sale after it named a trade: the second,
 * explicit press only when it comes at least `SECOND_PRESS_MS` after the first (a double press or
 * double-click is one), with the same fields.
 */
export const SECOND_PRESS_MS = 600;
export const secondPress = (asked: { key: string; at: number } | null, key: string, now: number) => !!asked && asked.key === key && now - asked.at >= SECOND_PRESS_MS;
