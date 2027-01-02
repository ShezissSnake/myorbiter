// Shared warframe.market state: account, your orders, cached order books, and the repricer.

import { PLATFORM_LABEL, logLine, market, presence, settingsNotRead, type ChatSummary, type FeedState, type MarketAccount, type MarketSettings, type MarketUser, type Platform, type Sale, type Presence, type PresenceState } from "./backend";
import {
  aboveCrack,
  bookEnds,
  findItem,
  holdings,
  indexItems,
  isSculpture,
  listedVariant,
  listingKey,
  plan,
  priceAtLeast,
  referencePrice,
  dailyReferenceOld,
  hasStars,
  isPaused,
  ownFloor,
  type BookOrder,
  type MarketItem,
  type Me,
  type MyOrder,
  type Plan,
  type FloorRule,
} from "./core/market";
import { savesCheck } from "./core/schedule";
import type { Model } from "./core/model";
import { dealFromOrder, findDeals, watchItem, type Deal, type FeedOrder, type Watch } from "./core/deals";
import { recentPrice, type PricePoint } from "./core/priceTrend";
import type { RelicMarket } from "./core/model";
import { planOnGuess, type CrackGuess, type GuessedPlan } from "./core/crackGuess";
import { crackDepends } from "./core/crackWords";
import type { RewardGuess } from "./core/views";
import { crackLeansOn, relicChoicesIn, relicCrackFor, relicCrackToSell, type RelicChoices } from "./core/spares";
import { KIND_LABEL, LISTING_LIMIT, aboveDucats, bulkPlan, orderLimit, type BulkContext, cheapByMedian, ducatWorth, heldPricesWords, unreadListingWords, minimumForItem, noDailyPriceYet, noRoomWords, planSignature, resolve, sellTargets, neverTest, toApply, type BulkAction, type Listed, unplacedListing, UNPLACED_PRIME } from "./core/bulk";
import type { DucatOptions } from "./core/advice";
import { backoff } from "./core/upkeep";
import { fresh } from "./core/fresh";
import { NOT_SIGNED_IN_WORDS, SIGNED_OUT, repFailureWords } from "./core/marketErrors";
import { drops } from "./drops.svelte";
import { MAX_PLAT, MAX_QTY, overQtyCap, wholeIn } from "./core/amounts";
import { ducatRefusal, guardListing, handRank, inventoryTrust, listingTag, minimumRefusal, noInventoryRead, offersMore, rankWarning, refusalAlone, spareNow, type GuardContext, type GuardRequest, type HandRank, type SpareNow } from "./core/listGuard";
import { AUTO_FLOOR_SHARE, approvedForOf, approvedGoneOf, cutTooFar, goneAfter, goneOf, sameEntries, settleApprovals, unattendedMove, whoseRead, type Approval, type ApprovedFor, type UpListing, type WithApprovedFor } from "./core/approved";
import { DRIFT, cooldown, drifted, every, noteChange } from "./core/drift";
import { forget } from "./core/lastCopy";
import { changeWent, type ListingChange, type ListingSeen } from "./core/listingAdd";
import { forgetUnder, hiddenUnderNow, hidUnder, leftWords, underPrice, whyLeft, type HiddenUnder, type LeftUnder, type ShownAgain } from "./core/hideUnder";
import { NO_LONGER_LISTED, soldFailure } from "./core/soldOut";
import { soldAfterUnmarked, tradeHolds } from "./core/soldMarks";
import { errorText } from "./core/errorText";
import { rivens } from "./rivenStore.svelte";

export interface Draft {
  itemId: string;
  name: string;
  slug: string;
  platinum: number | null;
  /** The price the form itself last put in the box: another one there is the player's (marketStore › priceTyped). */
  filled?: number | null;
  /** The price worked out from the order book, for a listing of its own; null until it's read, or with nobody in game. */
  market?: number | null;
  quantity: number;
  rank: number | null;
  subtype: string | null;
  maxRank: number | null;
  subtypes: string[] | null;
  /**
   * How many MyOrbiter thinks you can sell (spare copies), when the page knew: never more than the
   * last check would let go, counted against your other listings (spareNow).
   */
  available: number | null;
  /**
   * What made `available` smaller than the page's count, in a few words to follow it: ", less 2
   * inside your Bronco Prime Set listing", or what's kept when none is spare. Null otherwise.
   */
  spareWhy?: string | null;
  /** The order book was read for the current rank / variant. */
  priced: boolean;
  /** In-game sellers and their prices, cheapest first. */
  inGame: number;
  ladder: number[];
  /** Add to your existing listing for the same thing instead of making a second one. */
  addToExisting: boolean;
  /** What you hold, by rank and variant, so changing either recounts what you can list. */
  held: { rank: number | null; subtype: string | null; count: number }[];
  /** The rank and variant the page asked for, with the copies it said you can spare (its own count, before the last check's). */
  asked: { rank: number | null; subtype: string | null; available: number | null };
}

/** What a page knows about the thing it asks to list. */
export interface ListRequest {
  unique?: string | null;
  rank?: number | null;
  subtype?: string | null;
  /** Copies you can spare. Defaults to everything you hold at that rank. */
  quantity?: number | null;
}

export interface LogLine {
  at: number;
  text: string;
  tone: "ok" | "warn" | "info";
  /** In the Activity log only, no desktop notification: told some other way, or told within the hour. */
  quiet?: boolean;
}

/** The same warning notifies at most once in this long (Auto-match runs every few minutes). */
const WARN_AGAIN_MS = 60 * 60_000;
/** Stepping through the status switch with the arrow keys sends only where you stop. */
const STATUS_SETTLE_MS = 400;

/**
 * How long an order book read is reused. Checking prices, opening a listing form and the cheap-buy
 * scan reuse one up to 10 minutes old: prices hardly move in that time, and reading every book again
 * is most of what makes a check slow. Not longer: who is in game (the sellers repricing matches)
 * changes within the hour.
 */
const BOOK_TTL = 10 * 60_000;
/** Sending new prices reuses a book read in the last 2 minutes (the Check prices just before it), not older. */
const APPLY_TTL = 2 * 60_000;
/** Changes refused in a row before a loop stops sending more (warframe.market is having trouble). */
const WRITE_FAILS = 3;
/** Hide under a price's two presses, as the store's running change names them (`op`). */
const HIDING_UNDER = "Hiding listings under a price";
const SHOWING_UNDER = "Showing listings hidden under a price";
/**
 * The two rules that hide listings and show them again later: Hide under a price (core/hideUnder.ts)
 * and the last-copy rule (core/lastCopy.ts). Both can hold one listing hidden; it is shown again
 * only once neither does (setShown).
 */
export type HideHolder = "hide-under" | "last-copy";
/** Why a rule letting go of a listing didn't show it: the other rule still holds it hidden. */
const HELD_UNDER = "Hide under a price hid it too: it stays hidden until that press shows it again";
const HELD_FOR_WHISPER = "a whisper hid it too (Hide last copies): it comes back after that wait, once an inventory read newer than the whisper still has the copy";
/**
 * What a press of the player's adds to setShown: a listing offering more copies than can go by now
 * is shown with the ones that can. Only `read` allows it: the listings were read just before
 * (readToLower), so the count sent is never more than the listing has on warframe.market. `lost`:
 * those whose change got no clear answer, told by the read after it (lostShown).
 */
interface ShowPress {
  read: boolean;
  lowered: (o: MyOrder, from: number) => void;
  lost: LostShow[];
}
/** Why a press lowers nothing when the read just before it failed: a failure, unlike the other waits (notLoweredNow). */
const UNREAD_BEFORE = ". It can be shown with those, but your listings couldn't be read just before: try again in a minute";
/** A listing a press showed with no clear answer: as it was before, the number sent, the failure's words, and the reads started by then. */
interface LostShow {
  o: MyOrder;
  sent: number;
  why: string;
  after: number;
}
/** A bulk plan older than this has its prices read again before it's applied. */
const PLAN_FRESH_MS = 10 * 60_000;
/** How long the live feed stays connected after the watchlist empties (see `wantFeed`). */
export const FEED_LINGER_MS = 10 * 60_000;

/** Two plain values (rows read from warframe.market) alike field for field. */
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

class MarketStore {
  account = $state<MarketAccount | null>(null);
  items = $state.raw<MarketItem[]>([]);
  index = $derived(indexItems(this.items));
  orders = $state.raw<MyOrder[]>([]);
  books = $state.raw<Record<string, { at: number; orders: BookOrder[] }>>({});
  /** A user action in progress (save, remove, sign in...). */
  op = $state<string | null>(null);
  /** Listings with an unsaved edit on Orders: the repricer leaves them alone until it's saved or undone. */
  editing = new Set<string>();
  /**
   * Listings with a Sold clicked and not answered yet: waiting out its Undo, or on its way
   * (soldWait.svelte.ts). The repricer leaves them alone, so the sale is logged at the price it
   * was clicked at.
   */
  readonly selling = new Set<string>();
  /**
   * Whether a listing's row still has a Sold that isn't settled: it runs, failed, or asks a question
   * (Orders sets it). Its copies are still on the listing, so a press doesn't lower it under that Sold.
   */
  soldOwed: (id: string) => boolean = () => false;
  /** The pass's price change on its way, by listing: a typed price waits for its answer, so it lands last. */
  private passOut = new Map<string, Promise<unknown>>();
  /**
   * Prices the player set whose change got no answer, by listing, with the reads started by then.
   * The first read kept that started after decides (refresh): the listing at that price, it is
   * approved and counted for the cooldown; anything else, it is let go, so the same number set
   * later on the website isn't taken for it. `whose`: the account and platform it was sent on, whose
   * reads alone decide.
   */
  private unanswered = new Map<string, { platinum: number; after: number; whose: string | null }>();
  /** Sales marked on each listing so far (sold), told apart by count: whether one came between two reads. */
  private salesMarked = new Map<string, number>();
  /** Listings with a press's lower number on its way to warframe.market (setShown): marked `lowering` through any read meanwhile. */
  private loweringOut = new Set<string>();
  /** Listings with a new number from their row on its way to warframe.market (update). */
  private savingCount = new Set<string>();
  /** Solds on their way to warframe.market, whatever sent them (sold): Try again and a trade's included, which `selling` leaves out. */
  private closing = new Set<{ id: string }>();
  /** The listing form's change to a listing that got no answer, by listing, until a read settles it (addToListing). */
  private lostAdds = new Map<string, { before: ListingSeen; sent: ListingChange; adding: number; typed: number | null; sales: number }>();
  /**
   * A change sent from a listing's row on Orders (update) that may be up though the listings held
   * don't show it: its answer was lost, or the read after it failed or was dropped. `after`: the
   * reads started by then; `answered`: warframe.market took it. Until a read started later is kept,
   * nothing more is sent from the row (listingNow).
   */
  private unsettled = new Map<string, { before: ListingSeen; sent: ListingChange; sales: number; after: number; answered: boolean }>();
  /** Which read (readsStarted) the listings held are from. */
  private heldRead = 0;
  /** Listings (by order id) with a change of their shown state on its way to warframe.market: a second change waits for its answer. */
  private shownBusy = new Map<string, Promise<void>>();
  /** Listings that left Hide under a price's memory on a read (changed, sold out, removed, shown), told at its next show-again press. */
  private underLeft: LeftUnder[] = [];
  /** A repricing pass in progress. Kept apart from `op` so a quick edit can't end a pass early. */
  pass = $state<string | null>(null);
  /** How far the pass is: listings gone through (book read, failed or skipped) of those it will look at. */
  passProgress = $state<{ done: number; total: number } | null>(null);
  /** The pass running was started by hand (Check prices, Reprice), not by the timer. */
  passManual = $state(false);
  get busy(): string | null {
    return this.op ?? this.pass;
  }
  /** Shown when signed in but warframe.market couldn't be reached. */
  get accountError(): string | null {
    return this.account?.linked && !this.account.profile ? this.account.error : null;
  }
  /** Signed in, but warframe.market turned the sign-in down (expired or revoked): sign out and in again. */
  get signInRefused(): boolean {
    return isAuthError(this.accountError ?? "");
  }
  error = $state<string | null>(null);
  /** Your warframe.market status, held on MyOrbiter's own connection. */
  status = $state<PresenceState | null>(null);
  /** Clicked and not confirmed yet. */
  statusAsked = $state<Presence | "offline" | null>(null);
  /** Whether Warframe is running, as TennoScope last said; null when unknown (App sets it). */
  gameRunning = $state<boolean | null>(null);
  /** "Online in game" only while Warframe runs: Online when TennoScope says it doesn't. */
  presenceFor(p: Presence): Presence {
    return p === "ingame" && this.gameRunning === false ? "online" : p;
  }
  statusError = $state<string | null>(null);
  log = $state<LogLine[]>([]);
  lastPass = $state<number | null>(null);
  /** The platform changed during this run: the check saved from an earlier run was another platform's. */
  private switched = $state(false);
  /** When the last check was: this run's, or the one saved from an earlier run (core/schedule.ts),
   *  which only intervals over an hour keep. None after a platform switch, so the new platform is
   *  checked at once. */
  lastCheckOf(s: { lastCheck?: number | null; every?: number }): number | null {
    return this.lastPass ?? (this.switched || !savesCheck(s.every) ? null : (s.lastCheck ?? null));
  }
  /** Repricing passes in a row that got no answer from warframe.market: the timer waits longer after each. */
  passFailures = $state(0);
  /** When your listings were last read from warframe.market (null: not since signing in). */
  ordersAt = $state<number | null>(null);
  /** Bumped by every change made to `orders` on the spot, so a read that started before it doesn't undo it. */
  private localEdits = 0;
  /** Attempts in a row to pick the account back up after an outage, and when the last was. */
  private retries = 0;
  private lastRetry = 0;
  /** The listing form (a dialog over whatever page you're on). */
  draft = $state<Draft | null>(null);
  /** Why the listing form couldn't open (not tradable, no item list...). */
  draftError = $state<string | null>(null);
  /** The form is being prepared. */
  drafting = $state<string | null>(null);
  /** What the form just listed, shown in it for a moment before it closes. */
  draftDone = $state<string | null>(null);
  /** Counts the listing forms opened and closed: a load that ends after its form closed (or another opened) leaves it be. */
  private draftTurn = 0;

  get me(): Me | null {
    return this.account?.profile ?? null;
  }

  /** The platform whose market is read (Settings → Platform). */
  platform = $state<Platform>("pc");
  /**
   * Switches market: every order book, price history and cheap-buy result read so far was the
   * other platform's, so they go.
   */
  /** `s`: the saved market settings, once they're in; their saved check time goes with a switch (the
   *  old platform's). Before them (the defaults) there's no `s`, and nothing counts as a switch. */
  async usePlatform(p: Platform, s?: { lastCheck?: number | null }) {
    // One switch at a time, in the order asked: PC → Xbox → PC quickly ends on PC.
    const run = this.switching.then(() => this.switchPlatform(p, s));
    this.switching = run.catch(() => {});
    return run;
  }
  private switching: Promise<void> = Promise.resolve();
  /** The saved settings' platform is in: the one MyOrbiter starts on, not a switch. Only a change
   *  after it is one. */
  private chosen = false;
  /**
   * Counts a change of platform beginning, and ending: what was started before it, or while it was
   * under way, is the other platform's (`moved`). An order book or a read of your listings is then
   * dropped, a pass or a plan sends nothing more, and an approval goes to the platform its change
   * was sent on.
   */
  private platformTurn = 0;
  /** Changes of platform under way: from the first word to warframe.market's side until it answered. */
  private platformChanging = 0;
  /**
   * The new platform's listings aren't read yet: `orders` are still the ones of the platform before
   * the switch, or none. Nothing is sent for them, and nothing new is listed: with the new
   * platform's own not counted, a spare listed there already would go up a second time.
   */
  private ordersOld = false;
  /** A read of your listings was dropped as the platform was changing: read again once it has. */
  private readAgain = false;
  /** The platform turn the listings held were read in (`refresh`). */
  private ordersTurn = 0;
  /**
   * After a switch, until the new platform's listings are in: the platform `orders` were read on,
   * and whose they are (`whose` then). Kept with none left in them too: a Sold on its way may have
   * taken the last, and it comes back if the Sold is refused.
   */
  private readOn: { on: Platform; whose: string | null } | null = null;
  /**
   * The listings of each platform switched away from, by whose they are (`whose`), as they were
   * when the new platform's replaced them, for a Sold clicked before (`sold`): it still goes out,
   * on its own platform. Dropped when that platform is read again, or at a sign-out.
   */
  private away = new Map<string, { on: Platform; turn: number; orders: MyOrder[] }>();
  /** The platform the listings held were read on: after a switch the old one, until the new one's are in. */
  private get ordersOn(): Platform {
    return this.readOn?.on ?? this.platform;
  }
  /** The account and platform of the listings held (`whose`, on the platform they were read on). */
  get ordersWhose(): string | null {
    return this.readOn ? this.readOn.whose : this.whose;
  }
  /**
   * That account and platform's listings: the ones held, or, for a Sold clicked before a switch,
   * the ones held until then. None of another account's.
   */
  listingsOf(whose: string | null): MyOrder[] {
    return this.awayOf(whose)?.orders ?? (whose == null || this.ordersWhose == null || whose === this.ordersWhose ? this.orders : []);
  }
  private awayOf(whose: string | null | undefined) {
    const a = whose == null || whose === this.ordersWhose ? undefined : this.away.get(whose);
    return a && this.me?.id && whoseRead(this.me.id, a.on) === whose ? a : undefined;
  }
  private moved(turn: number): boolean {
    return turn !== this.platformTurn;
  }
  /** Why no change to a listing may be sent now, as the platform changed; null when one may. */
  private platformBlock(turn = this.platformTurn): string | null {
    if (!this.platformChanging && !this.ordersOld && !this.moved(turn)) return null;
    return "Nothing sent: the platform changed. Try again once your listings there are read";
  }
  /**
   * Why a change to `o` may not be sent now; null when it may. A row can outlive the listings it
   * came from (Orders keeps a failed Remove's with Try again), so the order must be among the ones
   * held: one of the platform before a switch never goes out under the new one's name.
   */
  private orderBlock(o: Pick<MyOrder, "id" | "type">, turn = this.platformTurn): string | null {
    const what = o.type === "buy" ? "buy order" : "listing";
    const blocked = this.platformBlock(turn);
    if (this.platformChanging) return blocked;
    const here = PLATFORM_LABEL[this.platform];
    const held = this.orders.some((x) => x.id === o.id) || this.buys.some((x) => x.id === o.id);
    if (held && this.readOn && this.readOn.on !== this.platform) return `Nothing sent: the platform is ${here} now, and this ${what} is on ${PLATFORM_LABEL[this.readOn.on]}`;
    // (Not said before the read: what is there isn't known.)
    if (!held && !this.ordersOld) return `Nothing sent: this ${what} isn't among yours on ${here} now`;
    return blocked;
  }
  private async switchPlatform(p: Platform, s?: { lastCheck?: number | null }) {
    const isSwitch = !!s && this.chosen;
    if (s) this.chosen = true;
    if (p === this.platform) return;
    const listed = this.ordersAt != null;
    this.platformTurn++;
    this.platformChanging++;
    this.keepMade();
    try {
      await this.changingAccount(async () => {
        await market.setPlatform(p);
        // Switched again before a read: the listings held are still the first platform's.
        if (listed || this.orders.length || this.buys.length) this.readOn ??= { on: this.platform, whose: this.whose };
        // From here to the end of this step nothing waits: no one sees the new platform with the
        // old one's prices.
        this.platform = p;
        // Riven searches and your auctions read so far were the other platform's too.
        rivens.platformChanged(p);
        this.books = {};
        this.histories.clear();
        this.deals = [];
        this.dealsUnread = [];
        this.dealsAt = null;
        this.lastPass = null;
        this.feedOld = this.feedOn;
        // A Sell spares plan was priced from the old platform's books.
        this.bulk = null;
        // Your listings stay counted until the new platform's are read (none at all would let more
        // copies go up), but nothing is sent until then, even with none held.
        this.ordersOld = this.readOn != null || isSwitch;
        this.ordersAt = null;
        // The buy form's price came from the old platform's sellers.
        if (this.buyDraft) {
          this.closeBuy();
          this.buyError = "The platform changed while this was open: open it again for a price from the new one.";
        }
      });
    } finally {
      this.platformChanging--;
      this.platformTurn++;
      this.repriceDraft();
    }
    // Your listings on the new platform, now rather than at the timer's next read.
    const again = listed || this.readAgain || (isSwitch && this.ordersOld);
    this.readAgain = false;
    if (again && this.linked) void this.refresh().catch(() => {});
    if (isSwitch) {
      this.switched = true;
      s.lastCheck = null;
    }
    // The live feed subscribed to the old platform's new listings: started again if it's on.
    try {
      if (this.feedOn) {
        await market.feed(false);
        this.feed = await market.feed(true);
      }
    } finally {
      this.feedOld = false;
    }
  }
  /** The live feed still sends the old platform's orders: none is taken for a deal. */
  private feedOld = false;
  get linked() {
    return !!this.account?.linked && !!this.account.profile;
  }

  /** Warnings that notified, and when: a repeat within the hour goes to the log quietly. */
  private warned = new Map<string, number>();
  note(text: string, tone: LogLine["tone"] = "info", quiet = false) {
    const at = Date.now();
    if (tone === "warn" && !quiet) {
      const last = this.warned.get(text);
      if (last != null && at - last < WARN_AGAIN_MS) quiet = true;
      else this.warned.set(text, at);
    }
    this.log = [{ at, text, tone, ...(quiet ? { quiet } : {}) }, ...this.log].slice(0, 200);
  }

  /** The account and its platform last taken into Settings → Platform ("id|platform"). */
  private platformTaken: string | null = null;
  /**
   * Signed in: the account says which platform you play on, and Settings → Platform follows it;
   * the relic prices read for the old platform go. After signing in (`always`), every time. At the
   * start and at a reconnect, only when the account or its platform isn't the one last taken in:
   * a platform picked by hand since stays.
   */
  private takePlatform(always: boolean) {
    const me = this.me;
    const s = this.rules;
    const theirs = me?.platform;
    if (!me?.id || !s || !theirs || !Object.hasOwn(PLATFORM_LABEL, theirs)) return;
    const taken = `${me.id}|${theirs}`;
    if (!always && taken === this.platformTaken) return;
    this.platformTaken = taken;
    if (theirs === s.platform) return;
    s.platform = theirs as Platform;
    s.relicPrices = {};
  }

  async init() {
    try {
      this.account = await market.account();
      this.takePlatform(false);
      await this.ensureItems();
      if (this.linked) await this.refresh();
    } catch (e) {
      this.error = clean(e);
    }
  }

  /**
   * Called on a timer: after starting offline, or after an outage, picks the account back up.
   * Tries after one minute, then waits twice as long after each failure (up to 15 minutes).
   */
  async retryIfDisconnected(now = Date.now()) {
    if (!this.account?.linked || this.account.profile) {
      this.retries = 0;
      return;
    }
    if (this.busy || fresh(this.lastRetry, backoff(60_000, this.retries, 15 * 60_000) - 1000, now)) return;
    this.lastRetry = now;
    this.retries++;
    await this.init();
    if (this.linked) this.retries = 0;
  }

  /** How long the repricing timer waits after the last pass: your interval, longer while warframe.market isn't answering. */
  passDelay(everyMs: number) {
    return backoff(everyMs, this.passFailures, Math.max(everyMs, 60 * 60_000));
  }

  /** The item list (several MB): one request at a time, however many callers want it. */
  private itemsLoading: Promise<void> | null = null;
  async ensureItems() {
    if (this.items.length) return;
    this.itemsLoading ??= market
      .items()
      .then((items) => {
        this.items = items;
      })
      .finally(() => {
        this.itemsLoading = null;
      });
    await this.itemsLoading;
  }

  async signIn(email: string, password: string) {
    await this.guard("Signing in", async () => {
      await this.changingAccount(async () => {
        await market.signIn(email, password);
        this.account = await market.account();
      });
      this.takePlatform(true);
      await this.refresh();
    });
  }

  async useToken(token: string) {
    await this.guard("Checking token", async () => {
      await this.changingAccount(async () => {
        await market.useToken(token);
        this.account = await market.account();
      });
      this.takePlatform(true);
      await this.refresh();
    });
  }

  /** Account or platform changes under way, and how many have begun or ended: a read across one settles no approval. */
  private accountChanging = 0;
  private accountTurn = 0;
  /**
   * Signing in, out, or switching platform: warframe.market answers for the new account or
   * platform before the store knows it, so a read that overlaps the change can't tell whose
   * listings it has.
   */
  private async changingAccount(change: () => Promise<void>) {
    this.accountChanging++;
    this.accountTurn++;
    // The riven store sends no auction while the change is under way, nor one checked before it.
    rivens.accountChanging(true);
    try {
      await change();
    } finally {
      this.accountChanging--;
      this.accountTurn++;
      rivens.accountChanging(false);
    }
  }

  async pollStatus() {
    try {
      // Read every 3 s and the same nearly every time: a new object only when something changed,
      // so what reads the status (Home's alerts, the presence switch) doesn't work itself out again.
      const next = await presence.state();
      if (!this.status || JSON.stringify(next) !== JSON.stringify(this.status)) this.status = next;
      // A choice still settling hasn't been sent yet: the switch keeps showing it.
      if (this.statusTimer) return;
      const a = this.statusAsked;
      // Settled: confirmed, gone offline as asked, or refused (the switch then shows the truth).
      if (a && (a === "offline" ? !this.status.wanted : this.status.committed === a || !!this.status.error || !this.status.wanted)) this.statusAsked = null;
    } catch {
      /* not in the app */
    }
  }

  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private statusSettled: (() => void) | null = null;
  /** A choice not sent yet is dropped (a newer one replaces it, or you signed out). */
  private dropStatusTimer() {
    if (this.statusTimer) clearTimeout(this.statusTimer);
    this.statusTimer = null;
    this.statusSettled?.();
    this.statusSettled = null;
  }
  /**
   * Hold a status on warframe.market, or "offline" to drop the connection. The switch shows the
   * choice at once; it's sent once you've stopped on it for a moment, so stepping through with
   * the arrow keys sends only the last one.
   */
  setStatus(s: Presence | "offline"): Promise<void> {
    this.statusAsked = s;
    this.statusError = null;
    this.dropStatusTimer();
    return new Promise((done) => {
      this.statusSettled = done;
      this.statusTimer = setTimeout(async () => {
        this.statusTimer = null;
        this.statusSettled = null;
        try {
          const st = await presence.set(s);
          // Changed again while this was on its way: that newer choice gets its own answer.
          if (this.statusAsked !== s || this.statusTimer) return;
          this.status = st;
          if (s === "offline") this.statusAsked = null;
        } catch (e) {
          if (this.statusAsked === s && !this.statusTimer) {
            this.statusAsked = null;
            this.statusError = clean(e);
          }
        } finally {
          done();
        }
      }, STATUS_SETTLE_MS);
    });
  }

  async signOut() {
    // Kept: the app refused the sign-out and is still signed in (or can't say), so the page stays.
    let kept = false;
    await this.changingAccount(async () => {
      // The words of a sign-out refused before don't outlive this one.
      this.error = null;
      try {
        await market.signOut();
      } catch (e) {
        // The words say what kept the sign-in and what to do (market.rs, TokenStore::clear). Kept
        // where the next start finds it, the app stays signed in now too, and so does the page.
        this.error = clean(e);
        // An account that can't be read now isn't taken for signed out: the page stays as it was,
        // with the sign-out's words.
        const account = await market.account().catch(() => null);
        if (!account || account.linked) {
          kept = true;
          return;
        }
      }
      // A read of the listings or the chats that left before this and lands after it is the
      // signed-out account's: dropped (`refresh`, `readChats`).
      this.localEdits++;
      this.signOuts++;
      this.dropStatusTimer();
      this.statusAsked = null;
      this.status = null;
      // Your riven auctions were the signed-out account's: their buttons go with them.
      rivens.forgetMine();
      this.account = await market.account();
    });
    if (kept) return;
    this.orders = [];
    this.readOn = null;
    this.away.clear();
    this.buys = [];
    this.otherOrders = 0;
    this.ordersAt = null;
    // A buy order post not known is the signed-out account's: no read of it will settle it now.
    this.buyPending = null;
    // What became of earlier posts stays: each belongs to its account and platform, and is said when
    // that account is signed in again. One kept while no account was known belongs to none.
    this.buyNews = this.buyNews.filter((n) => n.whose != null);
    this.chats = [];
  }
  /** Sign-outs so far, so a read of the chats on its way at one doesn't put them back. */
  private signOuts = 0;

  /**
   * Your listings, read again. `s`: the settings whose approvals the read settles (the app's own
   * by default; a pass gives the ones it runs with). True when the read was kept, false when it was
   * dropped because a change made on the spot landed while it was on its way, or the platform was
   * changing as it answered. One the platform changed under is read again, on the new platform.
   */
  async refresh(s: MarketSettings | null = this.rules): Promise<boolean> {
    const edits = this.localEdits;
    // Whose listings these are: the account signed in and the platform, as the read starts (none
    // while either is changing).
    const whose = this.accountChanging ? null : this.whose;
    const turn = this.accountTurn;
    // Which read this is: a buy order post not known is settled only by a read that started after it.
    const n = ++this.readsStarted;
    const platformTurn = this.platformTurn;
    const all = await market.myOrders();
    // A sale was marked on the spot while this read was on its way: the read may predate it, and
    // would bring the sold listing back. The next read has it.
    if (edits !== this.localEdits) return false;
    if (this.platformChanging) {
      // Which platform's it is can't be told: dropped, and read again as the change ends.
      this.readAgain = true;
      return false;
    }
    if (this.moved(platformTurn)) return this.refresh(s);
    // Read every 30 s, and most often the same: the lists stay the objects they were unless a listing
    // changed, so nothing that reads them (the sidebar's badge, Home, Orders) redoes its work.
    const sell = all.filter((o) => o.type === "sell").map((o): MyOrder => (this.loweringOut.has(o.id) ? { ...o, lowering: true } : o));
    const buy = all.filter((o) => o.type === "buy");
    const old = this.readOn;
    this.readOn = null;
    if (old?.whose && old.on !== this.platform) this.away.set(old.whose, { on: old.on, turn: this.ordersTurn, orders: this.orders });
    for (const [k, a] of this.away) if (a.on === this.platform) this.away.delete(k);
    if (!sameJson(this.orders, sell)) this.orders = sell;
    if (!sameJson(this.buys, buy)) this.buys = buy;
    this.otherOrders = all.length - this.orders.length;
    this.ordersAt = Date.now();
    this.heldRead = n;
    this.ordersTurn = platformTurn;
    if (this.ordersOld) {
      this.ordersOld = false;
      // A form open since before the switch: whether it adds to a listing is known again.
      this.fillDraftPrice();
    }
    if (turn === this.accountTurn && whose === this.whose) this.settleBuy(n, buy, whose);
    // Prices the player set whose answer was lost: this read, started after, decides each one. Up:
    // approved below, as if answered. Otherwise let go, also when this read can settle nothing.
    const up: { o: MyOrder; platinum: number }[] = [];
    for (const [id, { platinum, after, whose: sentOn }] of [...this.unanswered]) {
      if (n <= after || (sentOn && whose && sentOn !== whose)) continue;
      this.unanswered.delete(id);
      const o = sell.find((x) => x.id === id);
      if (o?.platinum === platinum) up.push({ o, platinum });
    }
    // Only a read that succeeded and was kept says a listing is gone (core/approved.ts), and only of
    // the account and platform it was read for: with either not known, or changing or changed
    // while the read was on its way, the read settles nothing (no approval ends, moves or is
    // recorded).
    if (s && whose && turn === this.accountTurn && whose === this.whose) {
      this.settleApprovals(s, sell, whose);
      for (const { o, platinum } of up) {
        this.approve(o, platinum, s);
        this.noteChange(o, s);
      }
      // Under the same conditions: a listing Hide under a price hid that this read has shown,
      // changed or gone leaves its memory (core/hideUnder.ts).
      const hu = s.hideUnder;
      if (hu?.hidden.length) {
        const { keep } = hiddenUnderNow(hu.hidden, sell, whose);
        if (keep.length !== hu.hidden.length) {
          this.leftUnder(hu.hidden.filter((h) => !keep.includes(h)), sell);
          hu.hidden = keep;
        }
      }
    }
    return true;
  }

  /**
   * Your listings read until a read is kept (one dropped for a change made on the spot meanwhile is
   * read again, up to `tries` reads). True when one was kept.
   */
  private async readKept(s: MarketSettings | null = this.rules, tries = 3): Promise<boolean> {
    for (let i = 0; i < tries; i++) if (await this.refresh(s)) return true;
    return false;
  }

  /** The account signed in and the platform read (core/approved.ts › whoseRead); null while the account isn't known. */
  get whose(): string | null {
    const me = this.me;
    return me?.id ? whoseRead(me.id, this.platform) : null;
  }

  /** Listings MyOrbiter made since the last read, by whose: each one's key and the price it was listed at (approved by the read that finds it). */
  readonly madeHere = new Map<string, Map<string, number>>();
  /**
   * A listing made here at `platinum` (the listing form, a Sell spares plan): approved at that
   * price. The key's saved price is set now, as older builds read it; the listing's own approval
   * comes with the read that finds it, which tells its order id. `whose`, `turn`: the account and
   * platform it was sent on. When the platform changed since, no read of that one follows: the
   * approval is recorded now, by the id warframe.market gave it, so the key's price is known as
   * that listing's and the new platform's listings don't take it for theirs.
   */
  private approveMade(o: Pick<MyOrder, "itemId" | "rank" | "subtype">, platinum: number, s: MarketSettings | null, id: string | undefined, whose: string | null, turn: number) {
    if (!s || !Number.isInteger(platinum) || platinum < 1) return;
    if (this.moved(turn)) {
      if (id && whose) this.approve({ ...o, id }, platinum, s, whose);
      return;
    }
    const key = this.approvalKey(o);
    if (s.approved?.[key] !== platinum) s.approved = { ...(s.approved ?? {}), [key]: platinum };
    if (!whose) return;
    const mine = this.madeHere.get(whose) ?? new Map<string, number>();
    mine.set(key, platinum);
    this.madeHere.set(whose, mine);
    if (id) this.madeIds.push({ id, key, platinum, whose, s });
  }
  /** The order ids of those listings, for a platform change before a read has found them (keepMade). */
  private madeIds: { id: string; key: string; platinum: number; whose: string; s: MarketSettings }[] = [];
  /**
   * The platform is about to change: a listing made here that no read has found yet gets its own
   * approval now (see approveMade).
   */
  private keepMade() {
    for (const m of this.madeIds) {
      const mine = this.madeHere.get(m.whose);
      if (mine?.get(m.key) !== m.platinum) continue;
      mine.delete(m.key);
      if (!mine.size) this.madeHere.delete(m.whose);
      this.record({ id: m.id }, { key: m.key, platinum: m.platinum }, m.s, m.whose);
    }
    this.madeIds = [];
  }
  /** Each listing's own approved price after a read of `whose` listings that succeeded (core/approved.ts › settleApprovals). */
  private settleApprovals(s: MarketSettings, sell: readonly MyOrder[], whose: string) {
    // Without the item list no key can be told: nothing ends or moves until it is in.
    if (!this.items.length) return;
    const up: UpListing[] = sell.map((o) => {
      const known = !!this.item(o.itemId);
      return { id: o.id, itemId: o.itemId, platinum: o.platinum, key: known ? this.approvalKey(o) : null, starless: known && hasStars(o) ? this.approvalKey({ ...o, amberStars: null, cyanStars: null }) : null };
    });
    const w = s as MarketSettings & WithApprovedFor;
    const made = this.madeHere.get(whose) ?? new Map<string, number>();
    // What this account's earlier reads ended, saved: a listing read again gets its approval back.
    const saved = approvedGoneOf(w.approvedGone);
    const ended = goneOf(saved, whose);
    const next = settleApprovals(s.approved ?? {}, approvedForOf(w.approvedFor), up, ended, whose, made);
    const gone = goneAfter(saved, ended, whose, Date.now());
    // One made here that this read doesn't have yet waits for the next read.
    if (made.size) this.madeHere.set(whose, made);
    else this.madeHere.delete(whose);
    this.madeIds = this.madeIds.filter((m) => m.whose !== whose || made.has(m.key));
    // Assigned only when something changed: each assignment is a save.
    if (!sameEntries(next.approved, s.approved)) s.approved = next.approved;
    if (!sameEntries(next.owned, w.approvedFor as Record<string, unknown> | undefined)) w.approvedFor = next.owned;
    if (!sameEntries(gone, w.approvedGone as Record<string, unknown> | undefined)) w.approvedGone = gone;
  }
  /** The price you last set or approved for this listing, if MyOrbiter has one. */
  approvedPrice(o: MyOrder, s: MarketSettings): number | undefined {
    return approvedForOf((s as MarketSettings & WithApprovedFor).approvedFor)[o.id]?.platinum ?? s.approved?.[this.approvalKey(o)];
  }

  /** Reload pressed on Orders: your listings read again, and the Activity log says how it went. */
  async reload() {
    await this.guard("Reloading", async () => {
      await this.refresh();
      this.note(`Listings reloaded from warframe.market: ${this.orders.length}`, "info");
    });
  }

  /** Buy orders (shown apart, on Orders): they count toward warframe.market's 100-order limit with the listings. */
  otherOrders = $state(0);
  /**
   * Orders warframe.market still has room for: 100 less sell listings and buy orders, and less a
   * buy order post not known yet on this account and platform (it may have gone up). Infinity for
   * a patron's account, which has no limit (orderLimit).
   */
  get room() {
    return Math.max(0, orderLimit(this.me) - this.orders.length - this.otherOrders - this.buyHeld);
  }

  item(id: string): MarketItem | undefined {
    return this.index.byId.get(id);
  }

  /** Trade partners' warframe.market profiles, by lower-case name: null when there's no such account. */
  users = $state<Record<string, MarketUser | null>>({});
  private userLookups = new Map<string, Promise<MarketUser | null>>();
  /** A player's profile, looked up once per run (a failed lookup is tried again next time). */
  user(name: string): Promise<MarketUser | null> {
    const key = name.toLowerCase();
    if (key in this.users) return Promise.resolve(this.users[key]);
    let p = this.userLookups.get(key);
    if (!p) {
      p = market
        .user(name)
        .then((u) => {
          this.users = { ...this.users, [key]: u };
          return u;
        })
        .finally(() => this.userLookups.delete(key));
      this.userLookups.set(key, p);
    }
    return p;
  }

  /**
   * +rep for a trade partner, from your account: "given" now, "already" when they have your +rep
   * from before (warframe.market takes one review per player), "reported" when your review of them
   * is a report (left as it is). Throws with a reason in words.
   */
  async giveRep(name: string, text: string): Promise<"given" | "already" | "reported"> {
    // One at a time per player: a button pressed while the automatic +rep for the same trade is
    // on its way waits for that one, rather than both reading "not given yet" and both sending.
    const key = name.toLowerCase();
    const going = this.repsGoing.get(key);
    if (going) return going.then((r) => (r === "given" ? "already" : r));
    const p = this.giveRepNow(name, text).finally(() => this.repsGoing.delete(key));
    this.repsGoing.set(key, p);
    return p;
  }
  private repsGoing = new Map<string, Promise<"given" | "already" | "reported">>();

  private async giveRepNow(name: string, text: string): Promise<"given" | "already" | "reported"> {
    if (!this.linked) throw new Error("Sign in to warframe.market on Orders first");
    try {
      const mine = await market.myReview(name);
      if (mine === 1) return "already";
      if (mine === -1) return "reported";
      await market.giveRep(name, text);
      this.note(`Gave ${name} +rep on warframe.market`, "info", true);
      const key = name.toLowerCase();
      const u = this.users[key];
      if (u) this.users = { ...this.users, [key]: { ...u, reputation: u.reputation + 1 } };
      return "given";
    } catch (e) {
      throw new Error(repFailureWords(String(e)));
    }
  }

  /** An item's order book, kept up to `maxAge`. One the platform changed under is read again, never kept as the new platform's. */
  async book(slug: string, maxAge = BOOK_TTL): Promise<BookOrder[]> {
    const hit = this.books[slug];
    if (hit && fresh(hit.at, maxAge)) return hit.orders;
    const turn = this.platformTurn;
    const orders = await market.book(slug);
    if (this.moved(turn) || this.platformChanging) {
      await this.switching;
      return this.book(slug, maxAge);
    }
    this.books = { ...this.books, [slug]: { at: Date.now(), orders } };
    return orders;
  }

  /** Your pricing rules (floor share, minimum price), set by the app, so a new listing is priced the way Auto-match would price it. */
  rules: MarketSettings | null = null;
  /** The model the open listing form was started from, for its market reference price. */
  private draftModel: Model | null = null;

  /** Your ducat rate and how you crack relics, set by the app: what a relic listing's price is held against. */
  advice: DucatOptions | null = null;
  /**
   * Your Mastery Rank as last read, set by the app: Legendary arcanes and rivens need a rank to trade
   * (core/tradeRules.ts). Saved with no date: by hand it counts only as far as `handRank` says.
   */
  masteryRank: number | null = null;
  /**
   * What a crack of a relic listing is worth, which its price is held against (core/market.ts ›
   * FloorRule.crack). Null for anything else, and for relics while Sell spares sells relics (its
   * Relics row ticked, on a PC) and lets relics worth more cracked go too: those follow the market.
   * On a console, whatever was saved on a PC, the crack value counts: there is no Sell spares there,
   * and its words say so.
   */
  crackWorth(m: Model, name: string, subtype: string | null): number | null {
    if (this.relicChoices().crackToo) return null;
    return relicCrackFor(m, name, subtype, this.advice?.platPerDucat ?? 0, this.advice?.squad ?? 1);
  }
  /** The guess crackWorth rests on (spares.ts › crackToSell); null when it rests on none. */
  crackGuess(m: Model, name: string, subtype: string | null): CrackGuess | null {
    if (this.relicChoices().crackToo) return null;
    return relicCrackToSell(m, name, subtype, this.advice?.platPerDucat ?? 0, this.advice?.squad ?? 1).guess;
  }
  /** The rewards a listing's crack value counts at their ducats, their price being a guess (crackLeansOn), for a plan with `crack`. */
  crackLeans(m: Model, o: Pick<MyOrder, "itemId" | "subtype">, p: Pick<Plan, "crack">): RewardGuess[] | null {
    const it = this.item(o.itemId);
    return it && p.crack ? crackLeansOn(m, it.name, this.advice?.platPerDucat ?? 0) : null;
  }
  /**
   * The platform the relic choices go by: "pc" only while Settings (what decides whether Sell spares
   * is shown) and the market read both say PC. In the moment of a switch they differ, and the side
   * that isn't a PC holds; settings not in yet are no platform at all. Either way, the usual choices.
   */
  private marketPlatform(): Platform | null {
    const set = this.rules?.platform;
    if (!set) return null;
    return set === "pc" ? this.platform : set;
  }
  /** Sell spares' relic choices as they decide outside its plan (spares.ts `relicChoicesIn`). */
  relicChoices(): RelicChoices {
    return relicChoicesIn(this.rules?.spares?.relics, this.marketPlatform());
  }

  /** The model the app shows now (set by the app): what the last check before a listing counts from. */
  model: Model | null = null;
  /** Whether TennoScope reads your inventory (Full mode), as it last said; null when unknown (set by the app). */
  fullMode: boolean | null = null;

  /**
   * Copies of the same item, rank and variant in your listings, but for `except`. A filled Ayatan
   * sculpture's listing counts too: it is a listing of its own, but the inventory doesn't tell a
   * filled sculpture from an empty one, so its copy is one of those held.
   */
  private listedOf(it: MarketItem, rank: number | null, subtype: string | null, except: string | null = null): number {
    const def = it.subtypes?.[0] ?? null;
    return this.orders
      .filter((o) => o.id !== except && o.itemId === it.id && (it.maxRank == null || (o.rank ?? 0) === (rank ?? 0)) && (o.subtype ?? def) === (subtype ?? def))
      .reduce((n, o) => n + o.quantity, 0);
  }

  /**
   * The last check before copies go up (listGuard.ts): true when they may. A refusal is told (the
   * Activity log, a notification, myorbiter.log) and nothing is sent. `audit` gets the line saying
   * why they were spare, for the log once warframe.market has taken them.
   */
  /** The item's minimum price (its Sell spares category's, or the global one), when the rules are known. */
  private minimumOf(it: MarketItem): number | undefined {
    return this.rules ? minimumForItem(this.rules, this.model ?? this.draftModel, it) : undefined;
  }

  private allowed(m: Model | null, req: GuardRequest, audit: (line: string) => void, refused?: (why: string) => void): boolean {
    if (!m) {
      const why = `Didn't list ${listingTag(req.item, req.rank, req.subtype)}: Your collection isn't loaded yet`;
      this.note(why, "warn");
      logLine("warn", "listing", why);
      refused?.(why);
      return false;
    }
    const r = guardListing(this.guardContext(m), req);
    if (!r.ok) {
      this.note(r.why, "warn");
      logLine("warn", "listing", r.why);
      refused?.(r.why);
      return false;
    }
    audit(r.audit);
    return true;
  }

  /** What the last check counts from, for a model. */
  private guardContext(m: Model): GuardContext {
    return { model: m, index: this.index, sell: this.rules?.sellable, advice: this.advice ?? undefined, drops: drops.recent, fullMode: this.fullMode, rules: this.rules?.spares, platform: this.marketPlatform(), masteryRank: this.masteryRank };
  }

  /**
   * What the last check would let go of an item at a rank and variant, by hand, now: counted against
   * all your listings (hidden ones included) but `except`. Null when nothing can be counted.
   */
  spareNow(m: Model | null, it: MarketItem, rank: number | null, subtype: string | null, except: string | null = null): SpareNow | null {
    const at = this.model ?? m;
    return at ? spareNow(this.guardContext(at), it, rank, subtype, this.orders.filter((o) => o.id !== except)) : null;
  }

  /**
   * How far the saved Mastery Rank counts for something put up by hand now (listGuard.ts, handRank):
   * `sure` is the rank a Sell button or a riven's Sell is held to, null when the rank may be an old
   * one or the platform is a console. By the page's own model and saved rank: the store is handed a
   * new read only after the pages have drawn it. `now`: the page's clock, as the read ages.
   */
  handRank(m: Model | null, masteryRank: number | null = this.masteryRank, now = Date.now()): HandRank {
    // Read for the page's sake: `rules`, which says the platform, isn't state, and this follows it.
    void this.platform;
    const at = m ?? this.model;
    return at ? handRank({ ...this.guardContext(at), masteryRank, now }) : { sure: null, unsure: null };
  }

  /** What the listing form says of a saved Mastery Rank that may be an old one, before `it` goes up by hand (listGuard.ts, rankWarning). */
  rankWarning(m: Model | null, it: MarketItem): string | null {
    const at = m ?? this.model;
    return at ? rankWarning(this.guardContext(at), it) : null;
  }

  /**
   * A page's spare count for an item ("N spare" on Orders' search), never above what the last check
   * would let go: the page's own count, or for something it doesn't count (a relic) what you hold
   * of each variant, each cut to spareNow. Null when neither counts it.
   */
  spareShown(m: Model, it: MarketItem, page: { rank: number | null; quantity: number } | null): { rank: number | null; quantity: number } | null {
    if (page) {
      const now = this.spareNow(m, it, page.rank, null);
      return now ? { rank: page.rank, quantity: Math.min(page.quantity, now.spare) } : page;
    }
    const held = holdings(m, it) ?? [];
    let total: number | null = null;
    for (const h of held.filter((x) => x.count > 0)) {
      const now = this.spareNow(m, it, h.rank, h.subtype);
      if (now) total = (total ?? 0) + Math.min(h.count, now.spare);
    }
    return total == null ? null : { rank: null, quantity: total };
  }

  /** The form's count cut to what the last check would let go, with what cut it, in words. */
  private draftSpare(m: Model, it: MarketItem, rank: number | null, subtype: string | null, page: number | null): { available: number | null; why: string | null } {
    const now = this.spareNow(m, it, rank, subtype);
    if (!now) return { available: page, why: null };
    const count = now.spare;
    if (page != null && page <= count) return { available: page, why: null };
    return { available: count, why: now.across ? `, less ${now.across}` : now.used ? ` (${now.used})` : now.kept && count === 0 ? ` (${now.kept})` : null };
  }

  /** A listing MyOrbiter made or changed, and why, in myorbiter.log: a wrong one can be explained from it. */
  private audit(how: string, line: string) {
    logLine("info", "listing", `${how}: ${line}`);
  }

  /**
   * You set or approved `platinum` for this listing (core/approved.ts): automatic repricing never
   * lowers it under 70% of that. Kept in your settings for that listing (by its order id), and by
   * item, rank and variant as older builds read it. `whose`: the account and platform the change
   * was sent on, where it waited for an answer.
   */
  approve(o: Pick<MyOrder, "id" | "itemId" | "rank" | "subtype" | "amberStars" | "cyanStars">, platinum: number, s: MarketSettings | null = this.rules, whose: string | null = this.whose) {
    this.unanswered.delete(o.id);
    if (!s || !Number.isInteger(platinum) || platinum < 1) return;
    const key = this.approvalKey(o);
    if (s.approved?.[key] !== platinum) s.approved = { ...(s.approved ?? {}), [key]: platinum };
    this.record(o, { key, platinum }, s, whose);
  }
  /** This listing's approval as `a`, for its order id only (the per-key price as it is), marked with whose listing it is. */
  private record(o: Pick<MyOrder, "id">, a: Approval, s: MarketSettings, whose: string | null) {
    if (!o.id) return;
    const w = s as MarketSettings & WithApprovedFor;
    const owned = approvedForOf(w.approvedFor);
    const entry: Approval = { key: a.key, platinum: a.platinum, ...(whose ? { by: whose } : {}), ...(a.legacy ? { legacy: true as const } : {}) };
    if (JSON.stringify(owned[o.id]) !== JSON.stringify(entry)) w.approvedFor = { ...owned, [o.id]: entry } satisfies ApprovedFor;
  }
  /** A price change you made (a typed price, the listing form, a Sell spares plan): the cooldown counts it. */
  noteChange(o: Pick<MyOrder, "itemId" | "rank" | "subtype" | "amberStars" | "cyanStars">, s: MarketSettings | null = this.rules) {
    if (s) s.changes = noteChange(s.changes, this.approvalKey(o), Date.now());
  }
  /** The listing's key with its variant filled in (an intact relic made without one is "intact"), and a filled sculpture's stars. */
  approvalKey(o: Pick<MyOrder, "itemId" | "rank" | "subtype" | "amberStars" | "cyanStars">): string {
    return listingKey({ ...o, subtype: o.subtype ?? this.item(o.itemId)?.subtypes?.[0] ?? null });
  }
  /** Listings (by order id) whose 70% floor was told, with the price it was 70% of: told once, not every pass. */
  private floorTold = new Set<string>();
  /** Listings a pass on the timer left as they are (unplacedListing), told once each. */
  private unplacedTold = new Set<string>();
  /** Said once a start: Apply automatically only checks, the saved settings not read (reprice). */
  private unreadTold = false;
  /** When warframe.market refused a raise up to a floor, by order id: tried again after the hour. */
  private floorRefused = new Map<string, number>();

  /**
   * The floors repricing holds a listing at: its own (Orders' Floor column, read as `ownFloor`
   * reads it) and a prime's ducats, the minimum, a relic's crack value while it sells for more, and
   * the share of the market value (for relics held to what sellers ask). One rule for the pass, Check prices, Orders'
   * rows and the listing form's "your floor".
   */
  private floorRule(m: Model, s: MarketSettings, o: Pick<MyOrder, "itemId" | "rank" | "subtype" | "amberStars" | "cyanStars">, it: MarketItem): FloorRule {
    const def = it.subtypes?.[0] ?? null;
    const own = ownFloor(s.floors, o, def);
    // A prime part or set is never repriced down to (or under) what its ducats are worth to you.
    const ducats = this.advice ? aboveDucats(ducatWorth(m, it, this.advice.platPerDucat)) : null;
    const floors = [own, ducats].filter((x): x is number => x != null);
    return {
      floor: floors.length ? Math.max(...floors) : null,
      crack: this.crackWorth(m, it.name, o.subtype ?? def),
      minShare: s.minShare,
      // The daily price is for an empty sculpture: one with stars in has none.
      reference: hasStars(o) ? null : referencePrice(m, it, o.rank, o.subtype ?? def),
      atLeast: priceAtLeast(m, it, o.subtype),
      referenceOld: dailyReferenceOld(m, it, Date.now(), o.subtype ?? def),
      defaultSubtype: def,
      min: minimumForItem(s, m, it),
      capByAsks: !!it.tags?.includes("relic"),
      // Repricing follows a target that ignores bait, past a dead band (core/drift.ts).
      drift: true,
    };
  }

  planFor(m: Model, s: MarketSettings, o: MyOrder): GuessedPlan | null {
    const it = this.item(o.itemId);
    const book = it ? this.books[it.slug]?.orders : undefined;
    if (!it || !book || !this.me) return null;
    return planOnGuess(o, book, this.me, this.floorRule(m, s, o, it), this.crackGuess(m, it.name, o.subtype ?? it.subtypes?.[0] ?? null));
  }

  /**
   * Where a pass on the timer would take a built part's price (from `approved`, the price last set)
   * by the one daily price it is worth at least (priceAtLeast), were that its own: null for
   * anything else, or when it stays. Only holds a price back, never sets one.
   */
  private leastMove(m: Model, s: MarketSettings, o: MyOrder, approved: number): number | null {
    const it = this.item(o.itemId);
    const book = it ? this.books[it.slug]?.orders : undefined;
    if (!it || !book || !this.me) return null;
    const rule = this.floorRule(m, s, o, it);
    if (rule.atLeast == null) return null;
    const move = unattendedMove(plan(o, book, this.me, { ...rule, reference: rule.atLeast }).target, o.platinum, approved);
    return move.go ? move.target : null;
  }

  /**
   * The floor the listing form names ("Under your 12p floor"): the one repricing would hold the
   * listing at, worked out by planFor itself for your listing it adds to, or for the new one, at
   * the price typed. Never one only a reward's guessed price sets, which no raise is for: where the
   * plan's floor is that one, the floor that holds without the guess (GuessedPlan.sureFloor). Null
   * until the item's order book is read.
   */
  formFloor(m: Model, s: MarketSettings, d: Draft): number | null {
    const p = this.formPlan(m, s, d);
    return p ? (p.sureFloor ?? p.floor) : null;
  }
  /**
   * What repricing would do with the form's listing once it is up at the price typed: formFloor's,
   * whether the relic is worth more opened (Plan.crack), and the floor only a reward's guessed price
   * would set over it (GuessedPlan.guessFloor). Your listing it adds to is planned at the price typed
   * too, not at its own: the form sets that price, and a floor resting on a guess holds at one
   * price and not at another (planOnGuess). With no price in the box, at its own.
   */
  formPlan(m: Model, s: MarketSettings, d: Draft): GuessedPlan | null {
    const existing = this.existingFor(d);
    const o: MyOrder = existing ? { ...existing, platinum: d.platinum ?? existing.platinum } : { id: "", itemId: d.itemId, type: "sell", platinum: d.platinum ?? 0, quantity: d.quantity, rank: d.rank, subtype: d.subtype, visible: true, updatedAt: null };
    return this.planFor(m, s, o);
  }
  /**
   * Why a pass on the timer wouldn't send the raise formPlan plans for the price typed, though
   * Reprice pressed by hand would. The pass has two gates of its own for a listing at or over its
   * hard floors (reprice): "unplaced", a Prime blueprint the catalog can't place, whose price it
   * leaves to the player; "band", a change inside the dead band, which the plan itself asks for only
   * with nobody to follow. Null when the pass sends the raise, or none is planned.
   */
  formTimedHold(m: Model, s: MarketSettings, d: Draft): "unplaced" | "band" | null {
    const p = this.formPlan(m, s, d);
    const it = this.item(d.itemId);
    if (!p || !it || d.platinum == null || !p.change || p.target <= d.platinum || d.platinum < p.hard) return null;
    if (unplacedListing(this.guardContext(m), it)) return "unplaced";
    return drifted(d.platinum, p.target) ? null : "band";
  }

  /**
   * One pass over your visible sell orders. With `apply`, changed prices are sent.
   * Only one pass runs at a time; a pass that fails still counts as a pass, so the timer waits
   * its full interval instead of retrying every few seconds. A change of platform ends it: nothing
   * more is sent for the old platform's listings, and it counts as no pass on the new one, which is
   * checked at once. On the timer at a start whose saved settings couldn't be read, it only checks:
   * the floors and the listings left alone aren't known, so nothing is sent unattended. Pressed by
   * hand at such a start, it does nothing unless `goAhead`: the player was told so and went ahead
   * (unreadRepriceWords).
   */
  async reprice(m: Model, s: MarketSettings, apply: boolean, timed = false, goAhead = false): Promise<PassSummary | null> {
    if (!this.linked || this.pass) return null;
    const notRead = settingsNotRead();
    if (timed && apply && notRead) {
      apply = false;
      if (!this.unreadTold) this.note(heldPricesWords(notRead), "warn");
      this.unreadTold = true;
    }
    if (!timed && apply && notRead && !goAhead) return { changed: 0, failed: 0, off: 0, stopped: false, error: null, unread: true };
    // What Reprice was showing when you pressed it: a book read since can only move a price up
    // past what you approved, never further down (that waits for you to look again).
    const shown = new Map<string, number>();
    if (apply && !timed) for (const o of this.orders) {
      const p = o.visible ? this.planFor(m, s, o) : null;
      if (p?.change) shown.set(o.id, p.target);
    }
    this.pass = apply ? "Repricing" : "Checking prices";
    this.passManual = !timed;
    this.passProgress = null;
    const summary: PassSummary = { changed: 0, failed: 0, off: 0, stopped: false, error: null };
    const failuresBefore = this.passFailures;
    // The platform it runs on: once that changes, nothing more is read or sent.
    const turn = this.platformTurn;
    let switched = false;
    // Ended by a refused sign-in: nothing was checked, so it's dated as a missed pass is.
    let refused = false;
    // A check on a timer reads every book at least once a round: never reuse one from before the last round.
    const checkTtl = Math.min(BOOK_TTL, Math.max(60_000, (s.every || 5) * 60_000 - 30_000));
    this.error = null;
    let changed = 0;
    let skipped = 0;
    let deferred = 0;
    let held = 0;
    let moved = 0;
    let unseen = 0;
    let cooling = 0;
    let failed = 0;
    /** Of `failed`: changes warframe.market refused (each counted for the cooldown as it was sent). */
    let rejected = 0;
    let read = 0;
    // Three reads failing in a row is warframe.market not answering (or turning MyOrbiter away):
    // the pass stops there rather than holding your listings' buttons for every one left.
    let failing = 0;
    let writeFailing = 0;
    let stopped = false;
    // While warframe.market isn't answering, say so once, not on every pass.
    const tone = (): LogLine["tone"] => (this.passFailures > 0 ? "info" : "warn");
    try {
      await this.ensureItems();
      if (!this.items.length) throw new Error("Couldn't load warframe.market's item list; nothing was checked");
      if (!this.moved(turn)) await this.refresh(s);
      const whose = this.whose;
      // What the pass goes through, for its progress: every listing whose order book it reads
      // (Reprice by hand reads them all too, so the button doesn't sit full while it does).
      const looked = this.orders.filter((o) => o.visible && !isPaused(s.paused, o));
      const counted = new Set(looked.map((o) => o.id));
      let gone = 0;
      this.passProgress = { done: 0, total: looked.length };
      const tick = (id: string) => {
        if (!counted.delete(id)) return;
        this.passProgress = { done: ++gone, total: looked.length };
      };
      for (const planned of this.orders) {
        if (this.platformBlock(turn)) break;
        // The list can change under a pass (you hid or edited something); act on the latest.
        const o = this.orders.find((x) => x.id === planned.id);
        if (!o || !o.visible || isPaused(s.paused, o)) {
          tick(planned.id);
          continue;
        }
        const it = this.item(o.itemId);
        if (!it) {
          skipped++;
          tick(o.id);
          continue;
        }
        // Counted once this listing is done with, however it ends.
        try {
          try {
            await this.book(it.slug, apply ? APPLY_TTL : checkTtl);
            if (this.moved(turn)) break;
            read++;
            failing = 0;
          } catch (e) {
            if (this.moved(turn)) break;
            if (isAuthError(e)) throw e;
            failed++;
            if (++failing >= 3) {
              stopped = true;
              break;
            }
            continue;
          }
          const p = this.planFor(m, s, o);
          if (!p?.change || !apply) continue;
          const now = this.orders.find((x) => x.id === o.id);
          if (!now || !now.visible || now.platinum !== o.platinum) continue;
          // You're editing or removing something right now: leave the listings alone this pass
          // rather than race your change (the next pass picks them up). The same while a Sold on it
          // waits out its Undo or is on its way: the sale is at the price it was clicked at.
          if (this.op || this.editing.has(o.id) || this.selling.has(o.id)) {
            deferred++;
            continue;
          }
          // Settings can change during a long pass: Apply automatically turned off, this listing paused.
          if ((timed && !s.auto) || isPaused(s.paused, o)) continue;
          if (!timed) {
            const was = shown.get(o.id);
            if (was == null) {
              unseen++;
              continue;
            }
            if (p.target < was) {
              moved++;
              continue;
            }
          }
          let target = p.target;
          let atFloor = false;
          let toFloor = false;
          if (timed) {
            const tag = `${it.name}${o.rank != null ? ` R${o.rank}` : ""}`;
            // A Prime blueprint the catalog can't place may be the copy kept to build its item:
            // never lowered, nor moved with the market, for you to price (Reprice, or a price typed
            // on Orders). Under a hard floor (yours, its ducats, the minimum) it is raised as any
            // other listing, below.
            if (o.platinum >= p.hard && unplacedListing(this.guardContext(m), it)) {
              held++;
              if (!this.unplacedTold.has(o.id)) {
                this.unplacedTold.add(o.id);
                this.note(`${tag}: left at ${o.platinum}p; ${UNPLACED_PRIME}. Press Reprice to change it, or set a new price`, "warn");
              }
              continue;
            }
            // Never lowered under 70% of the price you last set or approved for this listing (a
            // listing with none, new, starts from what it's listed at now; core/approved.ts).
            const key = this.approvalKey(o);
            const approved = this.approvedPrice(o, s) ?? o.platinum;
            // Recorded for this listing alone when it has none yet (a read that settled nothing): the
            // per-key price stays as it is, and one taken from it stays a per-key one.
            if (approvedForOf((s as MarketSettings & WithApprovedFor).approvedFor)[o.id] == null) this.record(o, { key, platinum: approved, ...(s.approved?.[key] === approved ? { legacy: true as const } : {}) }, s, whose);
            const move = unattendedMove(p.target, o.platinum, approved);
            const mark = `${Math.round(AUTO_FLOOR_SHARE * 100)}% of the ${approved}p you last set`;
            if (!move.go) {
              held++;
              if (!this.floorTold.has(`${o.id}|${approved}`)) {
                this.floorTold.add(`${o.id}|${approved}`);
                // At the mark, or already under it (a price typed or changed on the website): it
                // stays where it is, and the market is lower still.
                const where = o.platinum === move.floor ? mark : `already under ${mark} (${move.floor}p)`;
                this.note(`${tag}: stays at ${o.platinum}p, ${where}; the market says ${p.target}p. Press Reprice to go lower, or set a new price`, "warn");
              }
              continue;
            }
            target = move.target;
            atFloor = move.atFloor;
            if (cutTooFar(target, o.platinum)) {
              // More than halving a price is never done unattended: it waits for you to press Reprice.
              held++;
              this.note(`${tag}: would go from ${o.platinum}p to ${target}p; left for you to check (Reprice)`, "warn");
              continue;
            }
            // A built part whose one daily price (its blueprint's, as a rule) would more than halve it
            // waits too: that price and its sellers disagree too far to lower it unattended.
            const least = target < o.platinum ? this.leastMove(m, s, o, approved) : null;
            if (least != null && cutTooFar(least, o.platinum)) {
              held++;
              this.note(`${tag}: would go from ${o.platinum}p to ${target}p; left for you to check (Reprice), as its only daily price, built or as a blueprint, is far lower`, "warn");
              continue;
            }
            // The 70% floor can bring the move within the dead band: then it's no change either
            // (a raise up to a floor the listing is under still goes), and held there, it says so.
            if (target !== o.platinum && o.platinum >= p.hard && !drifted(o.platinum, target)) {
              if (atFloor) {
                held++;
                if (!this.floorTold.has(`${o.id}|${approved}`)) {
                  this.floorTold.add(`${o.id}|${approved}`);
                  this.note(`${tag}: stays at ${o.platinum}p, too close to ${mark} (${target}p) for a change; the market says ${p.target}p. Press Reprice to go lower, or set a new price`, "warn");
                }
              }
              continue;
            }
            // At most one change an hour and six a day per listing, by itself (core/drift.ts); a
            // raise up to a hard floor the listing is under waits for neither, as for no dead band,
            // unless warframe.market refused it within the hour.
            toFloor = o.platinum < p.hard && target > o.platinum;
            if (!cooldown(s.changes?.[key], Date.now(), toFloor, this.floorRefused.get(o.id)).ok) {
              cooling++;
              continue;
            }
          }
          // Counted for the cooldown before it's sent, by hand or not: a pass on the timer waits an
          // hour after either, and a change warframe.market refused isn't tried again every pass.
          s.changes = noteChange(s.changes, this.approvalKey(o), Date.now());
          try {
            // From here the listing's price is the pass's: a player's price still not answered isn't it.
            this.unanswered.delete(o.id);
            const out = market.update(o.id, { platinum: target }, this.ordersOn);
            this.passOut.set(o.id, out);
            try {
              await out;
            } finally {
              this.passOut.delete(o.id);
            }
            this.floorRefused.delete(o.id);
            writeFailing = 0;
            changed++;
            // Pressed Reprice: the price you approved.
            if (!timed) this.approve(o, target, s, whose);
            const why = atFloor
              ? `${Math.round(AUTO_FLOOR_SHARE * 100)}% of the ${this.approvedPrice(o, s) ?? "?"}p you last set; it goes no lower by itself (the market says ${p.target}p)`
              : p.reason === "floor" ? `held at your floor (${p.floor}p)`
              : p.reason === "median" ? (p.referenceOld ? `what sellers on the site ask now: every seller online or in game asks more than twice that` : `${it.tags?.includes("relic") ? "what it sells for" : "its daily price"}: every seller online or in game asks more than twice that`)
              // A raise stops at the cheapest seller (core/market.ts): then it's their price.
              : p.competitor.lowest && target === p.competitor.lowest.platinum && p.competitor.lowest.platinum !== p.competitor.price ? `up to the cheapest seller, ${p.competitor.lowest.name ?? "?"}`
              : `the market: ${p.competitor.sellers} seller${p.competitor.sellers === 1 ? "" : "s"} online or in game, the second-cheapest ${p.competitor.cheapest?.name ?? "?"}`;
            if (atFloor) this.floorTold.add(`${o.id}|${this.approvedPrice(o, s)}`);
            this.note(`${it.name}${o.rank != null ? ` R${o.rank}` : ""}: ${o.platinum}p → ${target}p, ${why}`, atFloor ? "warn" : "ok");
          } catch (e) {
            if (isAuthError(e)) throw e;
            failed++;
            rejected++;
            if (toFloor) this.floorRefused.set(o.id, Date.now());
            this.note(`${it.name}: couldn't update (${clean(e)})`, "warn");
            // Refused again and again (an outage): stop sending changes this pass.
            if (++writeFailing >= WRITE_FAILS) {
              stopped = true;
              break;
            }
          }
        } finally {
          tick(o.id);
        }
      }
      switched = !!this.platformBlock(turn);
      if (switched) {
        summary.changed = changed;
        summary.failed = failed;
        summary.error = `The platform changed, so this pass stopped${changed ? ` after ${changed} price${changed === 1 ? "" : "s"}` : ""}: nothing more is sent for the old platform's listings`;
        this.note(summary.error, "info");
        return summary;
      }
      if (skipped) this.note(`${skipped} listing${skipped === 1 ? "" : "s"} skipped: item not in warframe.market's list`, "warn");
      if (unseen) this.note(`${unseen} listing${unseen === 1 ? "" : "s"} left as ${unseen === 1 ? "it was" : "they were"}: ${unseen === 1 ? "it" : "they"} needed no change when you checked, and do now; check again`, "info");
      if (moved) this.note(`${moved} listing${moved === 1 ? "" : "s"} left as ${moved === 1 ? "it was" : "they were"}: the price went lower since you checked; check again`, "info");
      if (cooling) this.note(`${cooling} listing${cooling === 1 ? "" : "s"} left as ${cooling === 1 ? "it was" : "they were"} for now: changed ${every(DRIFT.cooldownMs) === "an hour" ? "within the hour" : `less than ${every(DRIFT.cooldownMs).replace(/^every /, "")} ago`}, or ${DRIFT.perDay} times today`, "info", true);
      if (deferred) this.note(`${deferred} listing${deferred === 1 ? "" : "s"} left for the next pass: you were editing, or a Sold was waiting`, "info");
      if (stopped) this.note("warframe.market stopped answering, so this pass stopped early; the rest are checked next pass", read ? "warn" : tone());
      else {
        const unread = failed - rejected;
        if (unread) this.note(`${unread} listing${unread === 1 ? "" : "s"} couldn't be checked; trying again next pass`, read ? "warn" : tone());
        // A change refused was counted as sent, and a raise up to a floor refused is held back an
        // hour too: neither is tried again by itself within the hour.
        if (rejected) this.note(`${rejected} change${rejected === 1 ? "" : "s"} refused by warframe.market (above); not tried again by itself within the hour`, "warn");
      }
      // Left as they are, but not at the market price: said, or "matches" would be untrue of them.
      const unmoved = this.orders.flatMap((o) => (o.visible && !isPaused(s.paused, o) ? (this.planFor(m, s, o) ?? []) : [])).filter((p) => !p.change);
      const leftAlone = unmoved.filter((p) => p.crack || p.heldByGuess);
      const few = unmoved.filter((p) => p.reason === "few-sellers").length;
      const fewWords = few ? `${few} listing${few === 1 ? " is" : "s are"} kept at ${few === 1 ? "its price" : "their prices"}: no daily price to go by for ${few === 1 ? "it" : "them"}, and fewer than three sellers online or in game` : null;
      const unpriced = leftAlone.filter((p) => p.crack && p.crack.sells == null).length;
      const guessed = leftAlone.filter((p) => p.crack?.sells != null && crackDepends(p.crack.guess, p.crack.sells)).length;
      // Sells for more than either crack value: nothing to open, only a raise left out.
      const unraised = leftAlone.filter((p) => p.heldByGuess).length;
      const opened = leftAlone.length - unpriced - guessed - unraised;
      const relics = (n: number, what: string) => `${n} relic listing${n === 1 ? " is" : "s are"} ${what} at ${n === 1 ? "its price" : "their prices"}`;
      const leftWords = [opened ? relics(opened, "worth no less opened, and kept") : null, guessed ? `${relics(guessed, "kept")}: whether ${guessed === 1 ? "it is" : "they are"} better opened rests on a guess` : null, unraised ? `${relics(unraised, "kept")}: only a reward's guessed price would raise ${unraised === 1 ? "it" : "them"}` : null, unpriced ? `${relics(unpriced, "kept")}: what ${unpriced === 1 ? "it sells" : "they sell"} for isn't known` : null, fewWords].filter((x) => x != null).join("; ");
      if (opened + guessed + unraised) summary.opened = opened + guessed + unraised;
      if (unpriced + few) summary.unpriced = unpriced + few;
      if (apply && !changed && !failed && !skipped && !deferred && !held && !moved && !unseen && !cooling) this.note(leftWords ? `Prices checked: nothing to change; ${leftWords}` : "Prices checked: everything already matches", "info");
      // Pressed by hand and something else changed (or failed): these were still left out, and why.
      else if (apply && !timed && fewWords) this.note(fewWords, "info");
      summary.changed = changed;
      summary.failed = failed;
      summary.stopped = stopped;
      if (!apply) {
        const off = this.orders.filter((o) => o.visible && this.planFor(m, s, o)?.change).length;
        summary.off = this.orders.filter((o) => o.visible && !isPaused(s.paused, o) && this.planFor(m, s, o)?.change).length;
        const checked = this.orders.filter((o) => o.visible && this.planFor(m, s, o)).length;
        this.note(
          off
            ? `Prices checked: ${off} listing${off === 1 ? "" : "s"} off the market price (press Reprice)${leftWords ? `; ${leftWords}` : ""}`
            : leftWords && !failed
              ? `Prices checked: nothing to change; ${leftWords}`
            : failed
              ? `Prices checked for ${checked} listing${checked === 1 ? "" : "s"}: ${leftWords ? `nothing to change; ${leftWords}` : "none off the market price"}`
              : "Prices checked: every listing matches",
          "info",
        );
      }
      if (changed) await this.refresh(s);
      if (failed && !read) this.passFailures++;
      else {
        if (this.passFailures) this.note("warframe.market is answering again", "info");
        this.passFailures = 0;
      }
    } catch (e) {
      // One the platform changed under says nothing of whether warframe.market answers for the new one.
      switched = this.moved(turn);
      this.error = clean(e);
      summary.error = clean(e);
      if (isAuthError(e) && this.account) {
        refused = true;
        this.note(clean(e), "warn");
        // Signed out on warframe.market's side: stop acting until you sign in again.
        this.account = { ...this.account, profile: null, error: clean(e) };
        this.ordersAt = null;
      } else {
        this.note(clean(e), tone());
        if (!switched) this.passFailures++;
      }
    } finally {
      // A pass on the timer counts whether it applied or only checked, so "Check automatically"
      // runs every N minutes too, not on every tick.
      // One the platform changed under is no check of the new platform's listings.
      if ((apply || timed) && !switched && !this.moved(turn)) {
        // A pass warframe.market didn't answer, that stopped early, or that a refused sign-in
        // ended, is tried again within the hour on a longer interval, not a whole day or week later.
        const missed = refused || summary.stopped || this.passFailures > failuresBefore;
        const at = Date.now();
        this.lastPass = missed ? at - Math.max(0, s.every * 60_000 - 60 * 60_000) : at;
        // Kept in the settings, so the next start knows when this one was, only for intervals over
        // an hour (core/schedule.ts): a save then comes at most once an hour. An hour or less is
        // kept in memory, as before, and a start checks at once.
        if (savesCheck(s.every)) s.lastCheck = this.lastPass;
      }
      this.pass = null;
      this.passProgress = null;
      this.passManual = false;
    }
    return summary;
  }

  /** Opens the listing form for something from your collection, priced at the cheapest in-game seller. */
  async startListing(m: Model, name: string, req: ListRequest = {}) {
    const turn = ++this.draftTurn;
    this.draft = null;
    this.draftError = null;
    this.draftDone = null;
    this.drafting = name;
    try {
      await this.ensureItems();
    } catch (e) {
      if (turn !== this.draftTurn) return;
      this.draftError = `Couldn't load warframe.market's item list: ${clean(e)}`;
      this.drafting = null;
      return;
    }
    // Closed while the item list loaded, or another form opened: this one stays shut.
    if (turn !== this.draftTurn) return;
    const it = findItem(this.index, name, req.unique);
    if (!it) {
      this.draftError = `${name} isn't tradable on warframe.market.`;
      this.drafting = null;
      return;
    }
    this.draftModel = m;
    const held = holdings(m, it) ?? [];
    // Ranked items: the lowest rank you hold (the spare copies), unless the page says otherwise.
    // Relics: the refinement you hold the most of.
    const rank = req.rank !== undefined ? req.rank : it.maxRank != null ? ([...held].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))[0]?.rank ?? 0) : null;
    const atRank = held.filter((h) => h.rank === rank && (req.subtype == null || h.subtype === req.subtype)).sort((a, b) => b.count - a.count);
    const pick = atRank[0] ?? null;
    const subtype = req.subtype ?? pick?.subtype ?? it.subtypes?.[0] ?? null;
    const page = req.quantity ?? pick?.count ?? null;
    const spare = this.draftSpare(m, it, rank, subtype, page);
    const available = spare.available;
    this.draft = {
      itemId: it.id,
      name: it.name,
      slug: it.slug,
      platinum: null,
      filled: null,
      market: null,
      quantity: Math.max(1, Math.min(available ?? 1, 999)),
      rank,
      subtype,
      maxRank: it.maxRank,
      subtypes: it.subtypes,
      available,
      spareWhy: spare.why,
      priced: false,
      inGame: 0,
      ladder: [],
      addToExisting: true,
      held,
      asked: { rank, subtype, available: page },
    };
    this.drafting = null;
    // A change with no answer from an earlier form, on a listing this one shows as it is since: told
    // by what it shows. Still as it was before that change, it may go up yet, and is kept.
    const listing = this.existingFor(this.draft);
    if (listing && this.lostChange(listing) !== "not") this.lostAdds.delete(listing.id);
    await this.priceDraft();
  }

  /** After the rank or variant changed in the form: what you can list at the new one, then its price. */
  async retarget() {
    const d = this.draft;
    if (!d) return;
    const def = d.subtypes?.[0] ?? null;
    const same = d.rank === d.asked.rank && (d.subtype ?? def) === (d.asked.subtype ?? def);
    // The page's own spare count only holds for what it asked about; elsewhere, what you hold. With
    // no inventory read as the form opened, that isn't known, which isn't none.
    const page = same
      ? d.asked.available
      : this.draftModel && noInventoryRead(this.draftModel)
        ? null
        : d.held.filter((h) => h.rank === d.rank && (h.subtype ?? def) === (d.subtype ?? def)).reduce((n, h) => n + h.count, 0);
    const it = this.item(d.itemId);
    const m = this.model ?? this.draftModel;
    const spare = it && m ? this.draftSpare(m, it, d.rank, d.subtype, page) : { available: page, why: null };
    const available = spare.available;
    d.available = available;
    d.spareWhy = spare.why;
    d.quantity = Math.min(available ?? 1, 999);
    // Another rank or variant sells at another price: the old one doesn't carry over.
    d.platinum = d.filled = d.market = null;
    await this.priceDraft();
  }

  /**
   * Your listing of the same item, rank and variant, if there is one. The form lists empty Ayatan
   * sculptures only: a filled one's listing is a listing of its own, never this one.
   */
  existingFor(d: Draft): MyOrder | null {
    const def = d.subtypes?.[0] ?? null;
    return this.orders.find((o) => o.itemId === d.itemId && (o.rank ?? null) === (d.rank ?? null) && (o.subtype ?? def) === (d.subtype ?? def) && !hasStars(o)) ?? null;
  }

  /** The price in the form is the player's own, not one the form put there. */
  private priceTyped(d: Draft): boolean {
    return (d.platinum ?? null) !== (d.filled ?? null);
  }

  /**
   * The form's price until the player types one: added to a listing, that listing's own (its
   * copies keep their price); for a listing of its own, the one worked out from the order book.
   */
  fillDraftPrice() {
    const d = this.draft;
    if (!d || this.priceTyped(d)) return;
    const existing = d.addToExisting && !this.ordersOld ? this.existingFor(d) : null;
    d.platinum = d.filled = existing ? existing.platinum : (d.market ?? null);
  }

  /** The platform changed (or tried to) with the form open: its price is worked out again; one the player typed stays. */
  private repriceDraft() {
    const d = this.draft;
    if (!d) return;
    if (!this.priceTyped(d)) d.platinum = d.filled = null;
    d.market = null;
    d.inGame = 0;
    d.ladder = [];
    void this.priceDraft();
  }

  async priceDraft() {
    const d = this.draft;
    if (!d) return;
    const turn = this.platformTurn;
    this.fillDraftPrice();
    if (!this.me) return;
    d.priced = false;
    this.draftError = null;
    try {
      const book = await this.book(d.slug);
      const p = plan(
        { id: "", itemId: d.itemId, type: "sell", platinum: 0, quantity: d.quantity, rank: d.rank, subtype: d.subtype, visible: true, updatedAt: null },
        book,
        this.me,
        // The same floor as Auto-match uses, so the price it proposes isn't raised on the next pass.
        (() => {
          const s = this.rules;
          const it = this.item(d.itemId);
          const existing = this.existingFor(d);
          // Your own floor, read as the pass reads it (core/market.ts › ownFloor), of the listing this adds to.
          const own = s && existing ? ownFloor(s.floors, existing, d.subtypes?.[0] ?? null) : null;
          // A prime part or set: never proposed at (or under) what its ducats are worth to you.
          const ducats = it && this.draftModel && this.advice ? aboveDucats(ducatWorth(this.draftModel, it, this.advice.platPerDucat)) : null;
          // A relic's crack value holds the price up only where repricing's own plan does: while the
          // relic sells for more. When it doesn't, the form says it is better opened (ListDialog).
          const worth = it && this.draftModel ? this.crackWorth(this.draftModel, it.name, d.subtype ?? d.subtypes?.[0] ?? null) : null;
          const pass = worth != null && s && this.draftModel ? this.formPlan(this.draftModel, s, d) : null;
          const crack = worth != null && pass && !pass.crack ? aboveCrack(worth) : null;
          // One that is better opened never starts under what the form's own line says it sells for:
          // the cheapest seller in game may ask far less. That stands in for the share of its value,
          // which nobody may pay; the share still holds when what it sells for isn't known.
          const sells = pass?.crack?.sells ?? null;
          const floors = [own, crack, sells, ducats].filter((x): x is number => x != null);
          return {
            floor: floors.length ? Math.max(...floors) : null,
            minShare: sells != null ? 0 : (s?.minShare ?? 0),
            reference: s && it && this.draftModel ? referencePrice(this.draftModel, it, d.rank, d.subtype ?? d.subtypes?.[0] ?? null) : null,
            atLeast: s && it && this.draftModel ? priceAtLeast(this.draftModel, it, d.subtype) : null,
            referenceOld: !!it && !!this.draftModel && dailyReferenceOld(this.draftModel, it, Date.now(), d.subtype ?? d.subtypes?.[0] ?? null),
            defaultSubtype: d.subtypes?.[0] ?? null,
            min: s && it ? minimumForItem(s, this.draftModel, it) : s?.minPrice,
            capByAsks: !!it?.tags?.includes("relic"),
          };
        })(),
      );
      // Priced from the old platform's book: the switch prices it again as it ends (repriceDraft).
      if (this.draft !== d || this.moved(turn)) return;
      d.market = p.competitor.price == null ? null : p.target;
      this.fillDraftPrice();
      d.inGame = p.competitor.sellers;
      d.ladder = p.competitor.ladder;
      d.priced = true;
    } catch (e) {
      if (this.draft === d && !this.moved(turn)) this.draftError = clean(e);
    }
  }

  /**
   * Sends the listing form: a listing of its own, or a change to the one it adds to. At a start whose
   * saved settings couldn't be read, it sends nothing unless `goAhead`: the player was told so and
   * went ahead (unreadListingWords).
   */
  async submitDraft(goAhead = false) {
    const d = this.draft;
    const existing = d?.addToExisting ? this.existingFor(d) : null;
    // Whole numbers in range only (the form checks too): warframe.market refuses anything else.
    if (!d || !wholeIn(d.platinum, 1, MAX_PLAT) || !wholeIn(d.quantity, existing ? 0 : 1, MAX_QTY)) return;
    const blocked = this.platformBlock();
    if (blocked) {
      this.draftError = blocked;
      return;
    }
    const notRead = settingsNotRead();
    if (notRead && !goAhead) {
      this.draftError = unreadListingWords(notRead);
      return;
    }
    if (existing) return this.addToListing(d, existing);
    const checked = this.draftCheck(d, d.quantity, d.platinum, null);
    if (!checked.ok) {
      this.draftError = checked.why;
      return;
    }
    const why = checked.why;
    await this.guard("Listing", async () => {
      const tag = this.draftTag(d);
      if (this.room <= 0) throw new Error(`${noRoomWords(this.orders.length, this.otherOrders, this.buyHeld)}: add to an existing listing, or take a listing or a buy order down first`);
      const before = this.ordersAt != null ? new Set(this.orders.map((o) => o.id)) : null;
      // Whose listing it is and on which platform, and what is sent: a platform changed while the
      // answer is out moves none of it, and the form's price may be worked out again meanwhile.
      const turn = this.platformTurn;
      const whose = this.whose;
      const platform = this.platform;
      const on = PLATFORM_LABEL[platform];
      const { rank, subtype, quantity } = d;
      const platinum = d.platinum!;
      let id: string | undefined;
      try {
        id = (await market.create({ itemId: d.itemId, platinum, quantity, rank, subtype, visible: true }, platform))?.id;
      } catch (e) {
        // A refusal, or not sent (a wait asked for, signed out): not listed, said as it is (as a
        // buy order's post, placeBuy).
        if (soldFailure(clean(e)) !== "unclear") throw e;
        // No answer in time doesn't mean it wasn't made: look before letting you send it again. A
        // read dropped for a change made meanwhile (a sale marked) is read again; with no read
        // kept, or none before to tell a new listing by, it isn't said to have failed.
        // The orders of another platform say nothing of it: with the platform changed by then, it
        // isn't looked for, and isn't said to have failed.
        const read = this.moved(turn) ? false : await this.readKept().catch(() => false);
        if (this.moved(turn)) throw new Error(`${clean(e).replace(/\.$/, "")}. It may have been listed on ${on}, and the platform changed since: check Orders there before listing it again`);
        const mine = (o: MyOrder) => o.itemId === d.itemId && (!before || !before.has(o.id));
        if (read && this.orders.some(mine) && before) {
          // Made after all: carried on below as listed.
          id = this.orders.find((o) => mine(o) && o.platinum === platinum)?.id;
        } else if (read && !this.orders.some(mine)) {
          throw e;
        } else {
          throw new Error(`${clean(e).replace(/\.$/, "")}. It may have been listed: check Orders before listing it again`);
        }
      }
      this.audit("Listing form", why || tag);
      this.note(`Listed ${quantity}× ${tag} at ${platinum}p${this.moved(turn) ? ` on ${on}, before the platform changed` : ""}`, "ok");
      // The price you listed at is the one you approved: from the read below, which tells its order
      // id (core/approved.ts).
      this.approveMade({ itemId: d.itemId, rank, subtype }, platinum, this.rules, id, whose, turn);
      this.draftDone = this.log[0]?.text ?? null;
      this.draft = null;
      await this.refresh();
    });
    if (this.draft === d && this.error) this.draftError = this.error;
  }

  /** "Khra R0", as the listing form's lines name what it lists. */
  private draftTag(d: Draft): string {
    return `${d.name}${d.rank != null ? ` R${d.rank}` : ""}${d.subtype ? ` (${d.subtype})` : ""}`;
  }

  /**
   * The checks before the listing form sends `quantity` copies at `platinum`, on a listing of their
   * own or added to `to`: what made it fine (for the log), or why it doesn't go.
   */
  private draftCheck(d: Draft, quantity: number, platinum: number, to: MyOrder | null): { ok: boolean; why: string } {
    // Added to a listing: never past the most copies one listing holds (market.rs refuses it).
    const overCap = to ? overQtyCap(to.quantity, quantity) : null;
    if (overCap) return { ok: false, why: `Not listed: ${overCap}` };
    const it = this.item(d.itemId);
    if (!it) return { ok: true, why: "" };
    // Never under the item's minimum, a price typed in included (the form says so before you send).
    const minimum = this.rules ? minimumForItem(this.rules, this.model ?? this.draftModel, it) : undefined;
    const cheap = minimumRefusal(platinum, minimum);
    if (cheap) {
      const line = `Didn't list ${listingTag(it, d.rank, d.subtype)}: ${cheap}`;
      this.note(line, "warn");
      logLine("warn", "listing", line);
      return { ok: false, why: line };
    }
    // The keep rules, checked again: what the form offers can be more than you can spare. Against
    // the newest inventory read, not the one the form opened with: copies traded away since are gone.
    let why = "";
    if (quantity > 0 && !this.allowed(this.model ?? this.draftModel, { item: it, rank: d.rank, subtype: d.subtype, quantity, platinum, listedElsewhere: this.listedOf(it, d.rank, d.subtype), listed: this.orders, manual: true, minimum }, (l) => (why = l)))
      return { ok: false, why: this.log[0]?.text ?? "Not listed" };
    return { ok: true, why };
  }

  /** What became of the form's last change to this listing with no answer, by the listing as it is now; null when there's none. */
  private lostChange(now: MyOrder): "went" | "not" | "unclear" | null {
    const lost = this.lostAdds.get(now.id);
    return lost ? changeWent(lost.before, lost.sent, now, (this.salesMarked.get(now.id) ?? 0) !== lost.sales) : null;
  }

  /**
   * The listing form's press on a listing already up: copies added to it, its price changed, or
   * both. It keeps its own price unless the player typed another, which sets every copy. The count
   * sent is worked out from a read made just before; with no such read, nothing is sent. A
   * change with no answer is looked for before anything is sent again: found, it counts as sent.
   */
  private async addToListing(d: Draft, seen: MyOrder) {
    // As pressed: the boxes can be typed in while the listings are read.
    const adding = d.quantity;
    const typed = this.priceTyped(d) ? d.platinum! : null;
    const { rank, subtype } = d;
    // After a change with no answer the copies may be up already: the read below tells first.
    const first = this.lostAdds.has(seen.id) ? { ok: true, why: "" } : this.draftCheck(d, adding, typed ?? seen.platinum, seen);
    if (!first.ok) {
      this.draftError = first.why;
      return;
    }
    const turn = this.platformTurn;
    const whose = this.whose;
    await this.guard("Listing", async () => {
      const tag = this.draftTag(d);
      // An automatic price already on its way lands first, never over the typed one.
      if (typed != null) await this.passAnswered(seen.id);
      const kept = await this.readKept().catch((e) => {
        if (isAuthError(e)) throw e;
        throw new Error(`Nothing sent: your listings couldn't be read first (${clean(e)}). Try again in a minute`);
      });
      const blocked = this.platformBlock(turn);
      if (blocked) throw new Error(blocked);
      if (!kept) throw new Error("Nothing sent: your listings kept changing while they were read (sales being marked). Try again in a minute");
      if (this.draft !== d) {
        this.note(`${tag}: nothing sent, the form was closed first`, "info");
        return;
      }
      if (d.rank !== rank || d.subtype !== subtype || !d.addToExisting) throw new Error("Nothing sent: the form changed while your listings were read. Press again");
      const cur = this.orders.find((o) => o.id === seen.id);
      if (!cur) throw new Error("Nothing sent: the listing is gone (sold or taken down)");
      const sent: ListingChange = { ...(typed != null && typed !== cur.platinum ? { platinum: typed } : {}), ...(adding ? { quantity: cur.quantity + adding } : {}) };
      const lost = this.lostAdds.get(cur.id);
      const last = this.lostChange(cur);
      const at = `${cur.quantity} at ${cur.platinum}p`;
      if (last === "went" || last === "unclear") this.lostAdds.delete(cur.id);
      if (last === "unclear") throw new Error(`Nothing sent: the last change got no answer, and the listing has changed since (${at} now). It may have gone through: check the listing before sending it again`);
      const same = last === "went" && lost!.adding === adding && lost!.typed === typed;
      if (last === "went" && !same) throw new Error(`Nothing sent: the last change got no answer but went through (${at} now). Press again to send this one too`);
      // Pressed again after no answer, and it went through: carried on below as sent, once.
      let why = first.why;
      let has = cur.quantity;
      let answered = true;
      if (!same) {
        const checked = this.draftCheck(d, adding, typed ?? cur.platinum, cur);
        if (!checked.ok) throw new Error(checked.why);
        why = checked.why;
        has = sent.quantity ?? cur.quantity;
        if (typed == null && !adding) throw new Error(`Nothing to change: the listing is at ${cur.platinum}p already`);
        // Whether it's shown is left as it is: a hidden listing (hidden by hand, by the last-copy
        // rule, or left after its copies went) stays hidden. Showing it is a new offer, made on
        // Orders and held there to the whole listing's check, not only the copies added here.
        if (sent.platinum != null || sent.quantity != null) answered = await this.sendAdd(cur, sent, adding, typed);
      }
      const price = typed ?? cur.platinum;
      const priceSent = same ? lost!.sent.platinum : sent.platinum;
      // Only a price the player typed is approved, for every copy of the listing: added at its own
      // price, it keeps the approval it had, so a price the timer lowered never becomes it. One the
      // read found up was counted for the cooldown by that read (refresh).
      if (typed != null) {
        this.approve(cur, typed, this.rules, whose);
        if (priceSent != null && answered) this.noteChange(cur);
      }
      if (why) this.audit(`Listing form, added to ${cur.id}`, why);
      const still = cur.visible ? "" : ", still hidden";
      this.note(adding ? `Added ${adding}× ${tag} to your listing: now ${has} at ${price}p${still}` : `${tag}: listing set to ${price}p${still}`, "ok");
      if (this.draft === d) {
        this.draftDone = this.log[0]?.text ?? null;
        this.draft = null;
      }
      await this.refresh();
    });
    if (this.draft === d && this.error) this.draftError = this.error;
  }

  /**
   * Sends the listing form's change to `cur`. No answer in time doesn't mean it didn't go through:
   * the listing is read again and compared with what was sent. There, it returns as sent; as it
   * was before, it failed; with no read, or a listing changed otherwise meanwhile, it says it may
   * have gone through. Kept until settled, so a second press never adds the copies twice. True when
   * answered, false when only the read told.
   */
  private async sendAdd(cur: MyOrder, sent: ListingChange, adding: number, typed: number | null): Promise<boolean> {
    const sales = this.salesMarked.get(cur.id) ?? 0;
    const turn = this.platformTurn;
    const whose = this.whose;
    const platform = this.platform;
    const on = PLATFORM_LABEL[platform];
    try {
      await market.update(cur.id, sent, platform);
      this.lostAdds.delete(cur.id);
      return true;
    } catch (e) {
      // A refusal, or not sent (a wait asked for, signed out): said as it is. An earlier one with no
      // answer is still kept: it may go up yet.
      if (soldFailure(clean(e)) !== "unclear") throw e;
      this.lostAdds.set(cur.id, { before: { quantity: cur.quantity, platinum: cur.platinum, updatedAt: cur.updatedAt }, sent, adding, typed, sales });
      // Its price is decided by the same read; with none, by the next one.
      if (sent.platinum != null) this.noAnswer(cur.id, sent.platinum, whose);
      // (Not looked for on another platform's orders, as a new listing isn't: submitDraft.)
      const read = this.moved(turn) ? false : await this.readKept().catch(() => false);
      if (this.moved(turn)) throw new Error(`${clean(e).replace(/\.$/, "")}. It may have gone through on ${on}, and the platform changed since: check the listing there before sending it again`);
      const now = read ? this.orders.find((o) => o.id === cur.id) : undefined;
      const went = now ? this.lostChange(now) : "unclear";
      if (went === "went") {
        this.lostAdds.delete(cur.id);
        return false;
      }
      if (went === "not") throw e;
      throw new Error(`${clean(e).replace(/\.$/, "")}. It may have gone through: check the listing on Orders before sending it again`);
    }
  }

  /** No answer to a price the player set: the first read that starts from here on decides (unanswered). */
  private noAnswer(id: string, platinum: number, whose: string | null) {
    this.unanswered.set(id, { platinum, after: this.readsStarted, whose });
  }

  /** Resolves once the pass's own price change to this listing, if one is on its way, was answered. */
  private async passAnswered(id: string) {
    await this.passOut.get(id)?.catch(() => {});
  }

  closeDraft() {
    this.draftTurn++;
    this.draft = null;
    this.draftError = null;
    this.drafting = null;
    this.draftDone = null;
  }

  /**
   * Hides or shows several listings, then reloads them once (unless `reread` is false). Returns
   * the ones warframe.market took; one it refuses is logged and left as it was. `each` is told of
   * every listing taken, before the next is asked, so the caller can keep it at once; `missed` of
   * every one not taken, and why (the check refused it, or, `failed`, warframe.market did or
   * it was cut short).
   *
   * Each listing is taken as the store holds it at its turn, not as the caller found it, and
   * after any change of its shown state already on its way. One already as asked costs no
   * request. `by` names the rule asking (Hide under a price, or the last-copy rule), which can
   * both want one listing hidden: hiding one the other rule holds, that rule joins it (in `done`
   * and `each`, no request); showing one the other rule still holds, it lets go of it instead
   * (out of its memory, told to `missed`), so the listing stays hidden until both have let go. A
   * listing hidden any other way is never taken into a rule's memory. `press`: shown by a press of
   * the player's, with fewer copies where only the count holds it back (ShowPress), unless a Sold, a
   * trade's sale or an earlier change of it isn't settled yet (notLoweredNow); without it, such a
   * listing stays hidden.
   */
  async setShown(orders: MyOrder[], visible: boolean, reread = true, each?: (o: MyOrder) => void, missed?: (o: MyOrder, why: string, failed?: boolean) => void, by?: HideHolder, press?: ShowPress): Promise<MyOrder[]> {
    const done: MyOrder[] = [];
    const turn = this.platformTurn;
    let blockTold = false;
    for (const asked of orders) {
      // Another change of this listing's shown state on its way (the other rule, or a press): its
      // answer first, then this one from the listing as that left it.
      // (No wait at all when none is on its way: the caller's last look at it still holds.)
      if (this.shownBusy.has(asked.id)) await this.shownSettled(asked.id);
      // The platform changed before its turn: a listing of the old one is left as it is.
      const blocked = this.platformBlock(turn);
      if (blocked) {
        if (!blockTold) this.note(`Listings not ${visible ? "shown" : "hidden"}: the platform changed before their turn`, "warn");
        blockTold = true;
        missed?.(asked, "the platform changed before its turn", true);
        continue;
      }
      const o = this.orders.find((x) => x.id === asked.id);
      if (!o) {
        missed?.(asked, NO_LONGER_LISTED);
        continue;
      }
      if (o.visible === visible) {
        // Already as asked: nothing to send.
        if (visible) {
          this.forgetHiddenUnder([o.id]);
          done.push(o);
          each?.(o);
        } else if (by && this.heldByOther(by, o.id)) {
          done.push(o);
          each?.(o);
        }
        continue;
      }
      if (visible && by && this.heldByOther(by, o.id)) {
        if (by === "last-copy") {
          this.forgetWhisperHides([o.id]);
          const line = `${this.item(o.itemId)?.name ?? "A listing"}: still hidden after the whisper's wait, as Hide under a price hid it too; its show-again press brings it back`;
          this.note(line, "info");
          logLine("info", "listing", line);
        } else this.forgetHiddenUnder([o.id]);
        missed?.(o, by === "last-copy" ? HELD_UNDER : HELD_FOR_WHISPER);
        continue;
      }
      // Shown again (after a whisper, Show all hidden): only while it's still all spare, and at a
      // price the guard still takes. A listing hidden at 2p stays hidden once the minimum is 5p:
      // becoming visible is a new offer, held to every floor a new listing is.
      const it = this.item(o.itemId);
      let why = "";
      // The copies it is shown with: its own, or on a press the fewer that can go. Never more.
      let quantity = o.quantity;
      // Why a listing those could go up with isn't lowered now, after the refusal of its own number.
      let wait = "";
      if (visible) {
        if (!it) {
          missed?.(o, "not in warframe.market's item list");
          continue;
        }
        const can = press ? this.withFewer(o) : null;
        if (press && can?.ok) wait = this.notLoweredNow(o, it, press.read);
        // (Refused with fewer copies too: asked about with those, so the reason told is the one that holds it back.)
        if (can && !wait) quantity = Math.min(can.quantity, o.quantity);
        if (!this.allowed(this.model, { ...this.askToShow(it, o), quantity }, (l) => (why = l), (w) => missed?.(o, refusalAlone(w, listingTag(it, o.rank, o.subtype)) + wait, wait === UNREAD_BEFORE))) continue;
      }
      const fewer = quantity < o.quantity;
      let release = () => {};
      const busy = new Promise<void>((r) => (release = r));
      this.shownBusy.set(o.id, busy);
      const sales = this.salesMarked.get(o.id) ?? 0;
      if (fewer) this.markLowering(o.id, true);
      try {
        // Fewer copies go in the same change, so buyers never see the old count.
        await market.update(o.id, fewer ? { visible, quantity } : { visible }, this.ordersOn);
        if (why) this.audit(`Shown again (${o.id})`, why);
        const now = fewer ? { ...o, visible, quantity } : o;
        done.push(now);
        // Kept here at once: the read below can fail or be skipped, and what's hidden must still be known.
        this.orders = this.orders.map((x) => (x.id === o.id ? { ...x, visible, ...(fewer ? { quantity } : {}) } : x));
        if (fewer) this.markLowering(o.id, false);
        // A read already on its way predates this: it mustn't bring the old visibility back. (One of
        // another platform's listings can't.)
        if (!this.moved(turn)) this.localEdits++;
        // Shown, by whatever asked: no longer one Hide under a price hid.
        if (visible) this.forgetHiddenUnder([o.id]);
        if (fewer) {
          this.noteLowered(now, o.quantity);
          press?.lowered(now, o.quantity);
        }
        each?.(now);
      } catch (e) {
        if (press && soldFailure(clean(e)) === "unclear") {
          // It may be shown, and with the lower number: a read that left after this tells (lostShown).
          if (!this.moved(turn)) this.localEdits++;
          this.loweringOut.delete(o.id);
          if (fewer) this.unsettled.set(o.id, { before: { quantity: o.quantity, platinum: o.platinum, updatedAt: o.updatedAt }, sent: { quantity }, sales, after: this.readsStarted, answered: false });
          this.note(`${this.tagOf(o)}: warframe.market gave no clear answer to showing it (${clean(e)})`, "warn");
          press.lost.push({ o, sent: quantity, why: clean(e), after: this.readsStarted });
          continue;
        }
        if (fewer) this.markLowering(o.id, false);
        this.note(`${this.item(o.itemId)?.name ?? "A listing"}: couldn't ${visible ? "show" : "hide"} it (${clean(e)})`, "warn");
        missed?.(o, `warframe.market didn't take it (${clean(e)})`, true);
      } finally {
        if (this.shownBusy.get(o.id) === busy) this.shownBusy.delete(o.id);
        release();
      }
    }
    // What was changed is returned even if this read fails: the caller records it either way.
    if (done.length && reread) await this.refresh().catch(() => {});
    return done;
  }

  /** What the last check is asked about a hidden listing shown again as it is: as an automatic listing, so an old inventory read holds it back. */
  private askToShow(it: MarketItem, o: MyOrder): GuardRequest {
    return { item: it, rank: o.rank, subtype: o.subtype, quantity: o.quantity, platinum: o.platinum, listedElsewhere: this.listedOf(it, o.rank, o.subtype, o.id), listed: this.orders.filter((x) => x.id !== o.id), minimum: this.minimumOf(it) };
  }

  /**
   * The copies of a hidden listing that can go, when the last check refuses it for offering more than
   * that, and whether the check takes it with those (`ok`: its ducats can still be worth more than
   * its price); null otherwise.
   */
  private withFewer(o: MyOrder): { quantity: number; ok: boolean } | null {
    const it = this.item(o.itemId);
    if (!it || !this.model) return null;
    const c = this.guardContext(this.model);
    const ask = this.askToShow(it, o);
    const r = guardListing(c, ask);
    if (r.ok || r.room == null) return null;
    return { quantity: r.room, ok: guardListing(c, { ...ask, quantity: r.room }).ok };
  }

  /**
   * Why a press doesn't lower a listing now, in words that follow the refusal; "" when it can. A
   * Sold on it counts its copies from the click, and goes first, a failed one until its row is
   * settled included; so does a trade's sale that may still be marked on it (tradeHolds).
   * A change of it that isn't answered, or that no later read shows yet, may have set a lower number
   * still. `read`: the listings were read just before.
   */
  private notLoweredNow(o: MyOrder, it: MarketItem, read: boolean): string {
    const id = o.id;
    if (this.selling.has(id) || [...this.closing].some((c) => c.id === id)) return ". It can be shown with those once the Sold on it is through or undone";
    if (this.soldOwed(id)) return ". It can be shown with those once the Sold on its row is settled: answer it or try it again there, or change the listing's number yourself";
    const [listing, sales, now] = [{ id, name: it.name, rank: o.rank, subtype: o.subtype }, this.rules?.sales ?? [], Date.now()];
    if (tradeHolds(listing, sales, now)) {
      // Sold on its row asks, but can't settle one it can't measure here (soldMarks.ts › tradeSaleAsk).
      const asks = soldAfterUnmarked(listing, sales, [], now);
      if (asks?.unmeasured || asks?.elsewhere) return ". It isn't lowered: a trade's sale may be marked sold already, and MyOrbiter can't tell from this listing. Check its count on warframe.market, then change its number on its row";
      return ". It can be shown with those once a trade's sale that may still be marked on it is settled: Sold on its row asks about it";
    }
    const last = this.unsettled.get(id);
    if (this.savingCount.has(id) || (last && this.heldRead <= last.after)) return ". An earlier change of it isn't settled yet, so no lower number was sent: try again in a minute";
    return read ? "" : UNREAD_BEFORE;
  }

  /**
   * A press's lower number for listing `id` is on its way, or got no clear answer and no read came
   * since. Orders takes no Sold on it meanwhile: the copies the press takes off would count as sold.
   */
  lowering(id: string): boolean {
    return this.orders.some((o) => o.id === id && o.lowering);
  }

  /** Marks listing `id` as `lowering`, or takes the mark off once warframe.market answered. */
  private markLowering(id: string, on: boolean) {
    if (on) this.loweringOut.add(id);
    else this.loweringOut.delete(id);
    this.orders = this.orders.map((x) => {
      if (x.id !== id) return x;
      const { lowering: _, ...o } = x;
      return on ? { ...o, lowering: true } : o;
    });
  }

  /** A listing in a line that names it: "Khra R0", "Axi A1 Relic (radiant)". */
  private tagOf(o: MyOrder): string {
    const it = this.item(o.itemId);
    return it ? listingTag(it, o.rank, o.subtype) : "a listing";
  }

  private noteLowered(o: MyOrder, from: number) {
    this.note(`${this.tagOf(o)}: shown with ${o.quantity} ${o.quantity === 1 ? "copy" : "copies"}, not the ${from} it had: no more can go now`, "info");
  }

  /**
   * The listings a press got no clear answer for (`lost`), told in `r` by what the read after them
   * shows: shown, maybe with fewer copies, still hidden, or gone. With no such read they may be
   * shown or not, and that is said.
   */
  private lostShown(lost: readonly LostShow[], r: ShownAgain, turn: number) {
    for (const { o, sent, why, after } of lost) {
      const now = this.orders.find((x) => x.id === o.id);
      if (this.moved(turn) || this.heldRead <= after) (r.unsure ??= []).push({ o, why: `warframe.market gave no clear answer (${why}), and your listings couldn't be read since` });
      else if (!now) (r.gone ??= []).push(o);
      else if (!now.visible) r.stayed.push({ o, why: `warframe.market didn't take it (${why})`, failed: true });
      else {
        r.shown.push(now);
        this.forgetHiddenUnder([o.id]);
        this.forgetWhisperHides([o.id]);
        if (now.quantity >= o.quantity) continue;
        // Lowered by this press only at the number it sent; any other was set or sold on the website.
        const elsewhere = sent === o.quantity || now.quantity !== sent;
        if (!elsewhere) this.noteLowered(now, o.quantity);
        r.lowered.push({ o: now, from: o.quantity, ...(elsewhere ? { elsewhere } : {}) });
      }
    }
    // Told by this press: the next one of Hide under a price doesn't tell them as shown by something else.
    this.underLeft = this.underLeft.filter((l) => !lost.some((x) => x.o.id === l.id));
  }

  /**
   * Before a press shows a listing with fewer copies, your listings are read again: the count sent
   * replaces the one on warframe.market, and one lowered there since the last read mustn't go up.
   * True when they were; false when they couldn't be, or when no lower count would be sent.
   */
  private async readToLower(id: string, turn: number): Promise<boolean> {
    const o = this.orders.find((x) => x.id === id);
    if (!o || o.visible || this.platformBlock(turn) || !this.withFewer(o)?.ok) return false;
    return this.readKept().catch(() => false);
  }

  /**
   * Show all hidden, pressed on Orders: as one change you asked for (so the timer waits for it),
   * saying how far it got. One offering more copies than can go by now is shown with the ones that
   * can (setShown, ShowPress). Returns how many warframe.market took; `told` gets which. At a start
   * whose saved settings couldn't be read, it shows none unless `goAhead`: the player was told so
   * and went ahead (unreadListingWords).
   */
  async showHidden(orders: MyOrder[], step?: (done: number, total: number) => void, goAhead = false, told?: ShownAgain): Promise<number> {
    if (this.unreadHolds(goAhead)) return 0;
    const r: ShownAgain = told ?? { shown: [], lowered: [], stayed: [] };
    const lost: LostShow[] = [];
    const turn = this.platformTurn;
    await this.guard("Showing hidden listings", async () => {
      for (const [i, o] of orders.entries()) {
        const read = await this.readToLower(o.id, turn);
        // The rest are the old platform's: none is sent (the note says so).
        if (this.platformBlock(turn)) {
          this.note(`${orders.length - i} hidden listing${orders.length - i === 1 ? "" : "s"} not shown: the platform changed`, "warn");
          r.stayed.push(...orders.slice(i).map((x) => ({ o: x, why: "the platform changed before its turn", failed: true })));
          break;
        }
        const done = await this.setShown([o], true, false, undefined, (x, why, failed) => {
          if (why === NO_LONGER_LISTED) (r.gone ??= []).push(x);
          else r.stayed.push({ o: x, why, ...(failed ? { failed } : {}) });
        }, undefined, { read, lowered: (x, from) => r.lowered.push({ o: x, from }), lost });
        r.shown.push(...done);
        // Shown by hand: the last-copy rule leaves it alone until a later whisper hides it again.
        this.forgetWhisperHides(done.map((x) => x.id));
        step?.(i + 1, orders.length);
      }
      await (lost.length ? this.readKept() : this.refresh()).catch(() => {});
      this.lostShown(lost, r, turn);
    });
    return r.shown.length;
  }

  /**
   * At a start whose saved settings couldn't be read, a press that shows several hidden listings does
   * nothing before the player goes ahead. Orders asks first; the log says so if a page didn't.
   */
  private unreadHolds(goAhead: boolean): boolean {
    const notRead = settingsNotRead();
    if (!notRead || goAhead) return false;
    this.note(`Hidden listings not shown: ${unreadListingWords(notRead, true)}`, "warn");
    return true;
  }

  /** Kept to tell at the next show-again press: entries leaving the memory because their listing is no longer as the press hid it. */
  private leftUnder(gone: HiddenUnder[], orders: readonly MyOrder[]) {
    for (const h of gone) {
      if (this.underLeft.some((l) => l.id === h.id)) continue;
      const o = orders.find((x) => x.id === h.id);
      this.underLeft.push({ id: h.id, name: o ? (this.item(o.itemId)?.name ?? null) : null, why: whyLeft(h, orders) });
    }
  }

  /** Until the listing's change of shown state already on its way is answered. */
  private async shownSettled(id: string) {
    for (let busy = this.shownBusy.get(id); busy; busy = this.shownBusy.get(id)) await busy;
  }

  /** Whether the rule other than `by` holds the listing hidden (see setShown). */
  private heldByOther(by: HideHolder, id: string): boolean {
    const held = by === "hide-under" ? this.rules?.lastCopy?.hidden : this.rules?.hideUnder?.hidden;
    return !!held?.some((h) => h.id === id);
  }

  /** Takes listings off the last-copy rule's list (core/lastCopy.ts): they're not shown again when its wait ends. */
  private forgetWhisperHides(ids: string[]) {
    const lc = this.rules?.lastCopy;
    if (lc && ids.length) lc.hidden = forget(lc.hidden, ids);
  }

  /** Takes listings out of Hide under a price's memory (core/hideUnder.ts): its show-again press leaves them as they are. */
  private forgetHiddenUnder(ids: string[]) {
    const hu = this.rules?.hideUnder;
    if (!hu || !ids.length) return;
    const next = forgetUnder(hu.hidden, ids);
    if (next !== hu.hidden) hu.hidden = next;
  }

  /**
   * Hide under a price, pressed on Orders: every sell listing buyers can see whose price is under
   * `under` (core/hideUnder.ts › underPrice), hidden one after another as one change you asked
   * for, as Show all hidden shows them. Each one warframe.market takes goes into the saved memory
   * at once, for the press that shows them again. One a whisper's last-copy rule hid meanwhile is
   * joined without a request, and stays hidden until both have let go (setShown). Null when
   * nothing ran: another change of yours or a repricing pass is running, the rules or the
   * account aren't known yet.
   */
  async hideUnderPrice(under: number, step?: (done: number, total: number) => void): Promise<{ hidden: MyOrder[]; failed: { o: MyOrder; why: string }[] } | null> {
    const s = this.rules;
    const whose = this.whose;
    if (this.busy || !s || !whose) return null;
    const hidden: MyOrder[] = [];
    const failed: { o: MyOrder; why: string }[] = [];
    const turn = this.platformTurn;
    await this.guard(HIDING_UNDER, async () => {
      // From the listings as they are at the press, not as a page last drew them.
      const list = underPrice(this.orders, under);
      step?.(0, list.length);
      for (const [i, o] of list.entries()) {
        if (this.platformBlock(turn)) {
          failed.push(...list.slice(i).map((x) => ({ o: x, why: "the platform changed before its turn" })));
          break;
        }
        // After any change of it on its way, and after the wait for the request before: still
        // under the figure, and still shown or hidden meanwhile by a whisper (then joined). The
        // list may have changed since the press; one hidden by hand meanwhile is left alone.
        if (this.shownBusy.has(o.id)) await this.shownSettled(o.id);
        const now = this.orders.find((x) => x.id === o.id);
        if (now && now.type === "sell" && now.platinum < under && (now.visible || this.heldByOther("hide-under", now.id) || this.shownBusy.has(now.id))) {
          const done = await this.setShown(
            [now],
            false,
            false,
            (x) => (s.hideUnder.hidden = hidUnder(s.hideUnder.hidden, x, whose, under, Date.now())),
            (x, why) => failed.push({ o: x, why }),
            "hide-under",
          );
          hidden.push(...done);
        }
        step?.(i + 1, list.length);
      }
      await this.refresh().catch(() => {});
    });
    const names = (l: MyOrder[]) => l.map((o) => this.item(o.itemId)?.name ?? "a listing").join(", ");
    if (hidden.length) this.note(`Hid ${hidden.length} listing${hidden.length === 1 ? "" : "s"} under ${under}p: ${names(hidden)}`, "info");
    if (failed.length) this.note(`Couldn't hide ${failed.length} under ${under}p: ${failed.map((f) => `${this.item(f.o.itemId)?.name ?? "a listing"} (${f.why})`).join("; ")}`, "warn");
    return { hidden, failed };
  }

  /**
   * The listings Hide under a price hid, still hidden and unchanged, shown again one after another
   * (core/hideUnder.ts › hiddenUnderNow): through setShown, so each is held to the check every
   * listing shown again is, and one offering more copies than can go by now is shown with the ones
   * that can (ShowPress). One the check or warframe.market refuses stays hidden and in the
   * memory, and is told with why. Each is checked again as it comes up: one changed, sold out,
   * shown or removed meanwhile is dropped from the memory, not shown. One a whisper's last-copy
   * rule still holds is let go and stays hidden until that rule's wait is over (setShown). Null
   * when nothing ran (another change of yours or a repricing pass is running, the rules or the
   * account aren't known yet), or, at a start whose saved settings couldn't be read, without
   * `goAhead` (as showHidden).
   */
  async showHiddenUnder(step?: (done: number, total: number) => void, goAhead = false): Promise<(ShownAgain & { left: LeftUnder[] }) | null> {
    const s = this.rules;
    const whose = this.whose;
    if (this.busy || !s || !whose || this.unreadHolds(goAhead)) return null;
    const r: ShownAgain = { shown: [], lowered: [], stayed: [] };
    const { shown, lowered, stayed } = r;
    const lost: LostShow[] = [];
    let left: LeftUnder[] = [];
    const turn = this.platformTurn;
    await this.guard(SHOWING_UNDER, async () => {
      // The listings held are another platform's: they say nothing of what this one's memory holds.
      if (this.platformBlock(turn)) {
        this.note("Listings hidden under a price not shown: the platform changed, and your listings there aren't read yet", "warn");
        return;
      }
      const { keep, back } = hiddenUnderNow(s.hideUnder.hidden, this.orders, whose);
      if (keep.length !== s.hideUnder.hidden.length) {
        this.leftUnder(s.hideUnder.hidden.filter((h) => !keep.includes(h)), this.orders);
        s.hideUnder.hidden = keep;
      }
      step?.(0, back.length);
      for (const [i, first] of back.entries()) {
        const read = await this.readToLower(first.id, turn);
        // The rest stay hidden and in the memory, for the next press on their own platform.
        if (this.platformBlock(turn)) {
          stayed.push(...back.slice(i).map((x) => ({ o: x, why: "the platform changed before its turn", failed: true })));
          break;
        }
        // As it is now, not as it was at the press: a sale marked or a read meanwhile may have changed it.
        const mine = s.hideUnder.hidden.filter((h) => h.id === first.id && h.whose === whose);
        const o = mine.length ? hiddenUnderNow(mine, this.orders, whose).back[0] : undefined;
        if (!o) {
          this.leftUnder(mine, this.orders);
          this.forgetHiddenUnder([first.id]);
        } else {
          const done = await this.setShown([o], true, false, undefined, (x, why, failed) => {
            if (why !== NO_LONGER_LISTED) return void stayed.push({ o: x, why, ...(failed ? { failed } : {}) });
            this.leftUnder(mine, this.orders);
            this.forgetHiddenUnder([x.id]);
          }, "hide-under", { read, lowered: (x, from) => lowered.push({ o: x, from }), lost });
          shown.push(...done);
          // Shown by the player's press, as Show all hidden: the last-copy rule leaves it alone.
          this.forgetWhisperHides(done.map((x) => x.id));
        }
        step?.(i + 1, back.length);
      }
      // What left the memory since the hide press (on a read, or just now), told once, here.
      left = this.underLeft;
      this.underLeft = [];
      await (lost.length ? this.readKept() : this.refresh()).catch(() => {});
      this.lostShown(lost, r, turn);
      // Found shown or gone by a read, those left the memory there: told as what this press did.
      left = left.filter((l) => !lost.some((x) => x.o.id === l.id));
    });
    if (shown.length) this.note(`Shown again, hidden under a price before: ${shown.map((o) => this.item(o.itemId)?.name ?? "a listing").join(", ")}`, "info");
    if (stayed.length) this.note(`Still hidden: ${stayed.map((f) => `${this.tagOf(f.o)} (${f.why})`).join("; ")}`, "warn");
    if (left.length) this.note(`Left as they are, no longer as Hide under a price hid them: ${leftWords(left)}`, "info");
    return { ...r, left };
  }

  /**
   * The listing of a row on Orders as it is now, for a change about to be sent from it, Try again
   * included; `now` is undefined once it is gone. After a change that may have gone through
   * (`unsettled`) the listings are read first, unless a later read is in; false (and the error
   * says so) when they couldn't be. `lost`: what became of that change (core/listingAdd.ts ›
   * changeWent), null when there was none.
   */
  async listingNow(o: MyOrder): Promise<{ now: MyOrder | undefined; lost: "went" | "not" | "unclear" | null } | false> {
    const held = () => this.orders.find((x) => x.id === o.id);
    const last = this.unsettled.get(o.id);
    // (Not on another platform, or while it changes: `update` says why nothing is sent.)
    if (!last || this.orderBlock(o)) return { now: held(), lost: null };
    if (this.heldRead <= last.after) {
      const read = await this.guard("Saving", async () => {
        const kept = await this.readKept().catch((e) => {
          if (isAuthError(e)) throw e;
          throw new Error(`Nothing sent: the last change may have gone through, and your listings couldn't be read (${clean(e)}). Try again in a minute`);
        });
        if (!kept) throw new Error("Nothing sent: your listings kept changing while they were read (sales being marked). Try again in a minute");
      });
      if (!read) return false;
    }
    this.unsettled.delete(o.id);
    const now = held();
    const went = changeWent(last.before, last.sent, now, (this.salesMarked.get(o.id) ?? 0) !== last.sales);
    // As it was before the change: changed again since when warframe.market took it, and not told
    // apart from that when the listing came with no date of its last change.
    return { now, lost: went === "not" && (last.answered || !last.before.updatedAt || !now?.updatedAt) ? "unclear" : went };
  }

  /** A quantity typed on a row whose listing was read since a change that may have gone through: it answers what that read shows. */
  quantityTyped(id: string) {
    const last = this.unsettled.get(id);
    if (last && this.heldRead > last.after) this.unsettled.delete(id);
  }

  /**
   * True when warframe.market took the change. At a start whose saved settings couldn't be read, a new
   * price, more copies or a listing shown again isn't sent unless `goAhead`: the player was told so and
   * went ahead (unreadListingWords). Hiding one, or listing fewer, goes as ever.
   */
  async update(o: MyOrder, change: { platinum?: number; quantity?: number; visible?: boolean }, goAhead = false): Promise<boolean> {
    const blocked = this.orderBlock(o);
    if (blocked) {
      this.error = blocked;
      return false;
    }
    const turn = this.platformTurn;
    const whose = this.whose;
    // More copies, or shown again: the keep rules first (your own change, so an old read doesn't stop it).
    const it = this.item(o.itemId);
    const raising = offersMore(o, change);
    const notRead = settingsNotRead();
    if (notRead && !goAhead && (raising || (change.platinum != null && change.platinum !== o.platinum))) {
      this.error = unreadListingWords(notRead);
      return false;
    }
    let why = "";
    // A new price, typed on Orders: never under the item's minimum, as the listing form.
    const cheap = it && this.rules && change.platinum != null && change.platinum !== o.platinum ? minimumRefusal(change.platinum, minimumForItem(this.rules, this.model, it)) : null;
    if (cheap) {
      const line = `Didn't change ${listingTag(it!, o.rank, o.subtype)}: ${cheap}`;
      this.note(line, "warn");
      logLine("warn", "listing", line);
      this.error = line;
      return false;
    }
    // More copies, or shown again, at an unchanged price: still never under the minimum (the
    // listing may have been made before the minimum was raised).
    if (raising && it) {
      const req = { item: it, rank: o.rank, subtype: o.subtype, quantity: change.quantity ?? o.quantity, platinum: change.platinum ?? o.platinum, listedElsewhere: this.listedOf(it, o.rank, o.subtype, o.id), listed: this.orders.filter((x) => x.id !== o.id), manual: true, minimum: this.minimumOf(it) };
      if (!this.allowed(this.model, req, (l) => (why = l))) {
        this.error = this.log[0]?.text ?? "Not listed";
        return false;
      }
    }
    return this.guard("Saving", async () => {
      // An automatic price already on its way lands first, never over the one typed here.
      if (change.platinum != null && this.passOut.has(o.id)) await this.passAnswered(o.id);
      const moved = this.orderBlock(o, turn);
      if (moved) throw new Error(moved);
      const sales = this.salesMarked.get(o.id) ?? 0;
      const unsettled = (answered: boolean) => {
        const { quantity, platinum } = change;
        this.unsettled.set(o.id, { before: { quantity: o.quantity, platinum: o.platinum, updatedAt: o.updatedAt }, sent: { quantity, platinum }, sales, after: this.readsStarted, answered });
      };
      // A read on its way may predate the new number: dropped, so a press that shows hidden listings
      // doesn't send a higher one over it (setShown).
      if (change.quantity != null) {
        // Nor a press's lower number already on its way: this one, set over the count before it, could put copies back up.
        if (this.lowering(o.id)) throw new Error(`Nothing sent: a press that shows hidden listings is lowering this listing's copies, and that isn't settled yet. Once it is, set ${change.quantity} again if the listing should still have that many`);
        this.localEdits++;
        this.savingCount.add(o.id);
      }
      try {
        await market.update(o.id, change, this.ordersOn);
        unsettled(true);
      } catch (e) {
        if (soldFailure(clean(e)) === "unclear") unsettled(false);
        // No answer in time: the price may be up. Approved if the next read shows it.
        if (change.platinum != null && change.platinum !== o.platinum && soldFailure(clean(e)) === "unclear") this.noAnswer(o.id, change.platinum, whose);
        throw e;
      } finally {
        this.savingCount.delete(o.id);
      }
      // Shown or hidden by hand: the player's last word, so the last-copy rule leaves it alone
      // until a later whisper hides it again.
      if (change.visible != null) this.forgetWhisperHides([o.id]);
      // Shown, hidden or changed by hand: no longer as Hide under a price left it.
      this.forgetHiddenUnder([o.id]);
      // A price you typed is the price you approved, and a change: a pass on the timer leaves it an hour.
      if (change.platinum != null) this.approve(o, change.platinum, this.rules, whose);
      if (change.platinum != null && change.platinum !== o.platinum) this.noteChange(o);
      if (why) this.audit(`Orders, ${o.id} changed`, why);
      if (await this.refresh()) this.unsettled.delete(o.id);
    });
  }

  /** The sale `n` copies of a listing are logged as: its item, rank and variant (a relic's refinement, whether a sculpture had stars in), at its price. */
  saleOf(o: MyOrder, n: number, at = Date.now()): Sale {
    const it = this.item(o.itemId);
    const subtype = listedVariant(it, o);
    return { at, item: it?.name ?? "order", rank: o.rank, ...(subtype ? { subtype } : {}), ...(it && isSculpture(it) ? { stars: hasStars(o) } : {}), quantity: n, platinum: o.platinum };
  }

  /**
   * You sold `n` of a listing in game. It goes to warframe.market as its own "Sold" (the sale is
   * recorded on your profile and the order lowered, or closed when that was all of it). The
   * listing changes on screen at once; if warframe.market refuses, it's put back.
   * Returns the sale to log, or null if it didn't go through. `quiet`: the caller tells you about
   * a failure itself, so the log line doesn't notify too; `failed` gets the reason.
   */
  async sold(o: MyOrder, n: number, { quiet = false, failed, whose }: { quiet?: boolean; failed?: (reason: string) => void; whose?: string | null } = {}): Promise<Sale | null> {
    const name = this.item(o.itemId)?.name ?? "order";
    // A press's lower number on its way to it (setShown) is answered first: this takes its copies off that one.
    if (this.loweringOut.has(o.id)) await this.shownSettled(o.id);
    // The listing as it is now, not the copy the caller had: a sale marked meanwhile (a trade with
    // several items, a Sold click on Orders) may have lowered or closed it already.
    const away = this.awayOf(whose);
    const cur = this.listingsOf(whose ?? null).find((x) => x.id === o.id);
    if (!cur) {
      const why = NO_LONGER_LISTED;
      this.note(`${name}: not marked sold again: ${why}`, "info", quiet);
      failed?.(why);
      return null;
    }
    n = Math.max(1, Math.min(cur.quantity, Math.round(n)));
    const all = n >= cur.quantity;
    // It goes out on the platform the listing was read on, whatever platform is in use by now.
    const on = away?.on ?? this.ordersOn;
    const there = () => (on === this.platform ? "" : ` on ${PLATFORM_LABEL[on]}`);
    const held = away ?? this;
    const at = held.orders.indexOf(cur);
    const turn = away?.turn ?? this.ordersTurn;
    // A read on its way may predate the sale; one of another platform has nothing to do with it.
    if (on === this.platform) this.localEdits++;
    this.salesMarked.set(cur.id, (this.salesMarked.get(cur.id) ?? 0) + 1);
    held.orders = all ? held.orders.filter((x) => x.id !== cur.id) : held.orders.map((x) => (x.id === cur.id ? { ...x, quantity: x.quantity - n } : x));
    const out = { id: cur.id };
    this.closing.add(out);
    try {
      await market.close(cur.id, n, on);
      this.note(`Sold ${n} × ${name}${cur.rank != null ? ` R${cur.rank}` : ""} for ${cur.platinum}p${there()}${all ? ": listing closed" : `: ${cur.quantity - n} left listed`}`, "ok");
      return this.saleOf(cur, n);
    } catch (e) {
      // The listings it was among: still the ones held, or put aside by a switch meanwhile. None
      // when that platform was read again since: that read tells.
      const here = turn === this.ordersTurn ? this : [...this.away.values()].find((a) => a.turn === turn);
      // Only this sale is undone: the copies it took go back, whatever else changed meanwhile (a
      // later sale may have closed the rest on screen: then the listing comes back with these).
      const still = here?.orders.find((x) => x.id === cur.id);
      // Putting the copies back is a change on the spot too: a read that left while the close was
      // out may predate warframe.market's handling of it, so it is dropped, and the next read kept
      // started after this failure (Orders waits for one before a Sold that may have gone through).
      if (on === this.platform) this.localEdits++;
      if (here && still) here.orders = here.orders.map((x) => (x === still ? { ...x, quantity: x.quantity + n } : x));
      else if (here) here.orders = [...here.orders.slice(0, at), { ...cur, quantity: n }, ...here.orders.slice(at)];
      this.note(`${name}: couldn't mark it sold${there()} (${clean(e)})`, "warn", quiet);
      failed?.(clean(e));
      if (isAuthError(e) && this.account) {
        this.error = clean(e);
        this.account = { ...this.account, profile: null, error: clean(e) };
        this.ordersAt = null;
      }
      return null;
    } finally {
      this.closing.delete(out);
    }
  }

  // ------------------------------------------------------------ buy orders

  /** Your buy orders on warframe.market (read with your listings). */
  buys = $state.raw<MyOrder[]>([]);
  /** The buy order form, open on one item. */
  buyDraft = $state<BuyDraft | null>(null);
  buyError = $state<string | null>(null);
  /** Counts the buy forms opened and closed (startBuy, closeBuy): which form sent a post. */
  private buyTurn = $state(0);
  /**
   * A buy order post that got no answer it could be told by (core/soldOut.ts › soldFailure:
   * "unclear"), until a read of the orders that started after it settles whether it went up. While
   * it is not known, no buy order is sent (`buyBlock`).
   */
  buyPending = $state.raw<BuyPending | null>(null);
  /**
   * What became of a post the form that sent it can't say (closed, or opened again on another rank
   * or variant, before the answer or the read that settled it): said on the next form opened on
   * that item, before its Post can send, and kept while the form stays on the item, whatever rank or
   * variant it moves to; it goes when that form closes, its Post is pressed, or it moves to another
   * item. One per item and account and platform; a sign-out keeps it for that account.
   */
  buyNews = $state.raw<BuyNews[]>([]);
  /** The form a buy order went up from: pressed again, it sends nothing. */
  private buyPostedFor: BuyDraft | null = null;
  /** Reads of the orders started so far (refresh): which ones began after a post. */
  private readsStarted = 0;

  /**
   * 1 while a buy order post not known holds this account and platform (or one sent before the
   * account was known, which holds every one), else 0: it may have gone up, so it takes a place
   * under the 100.
   */
  get buyHeld(): number {
    const p = this.buyPending;
    return p?.state === "unknown" && (p.whose == null || p.whose === this.whose) ? 1 : 0;
  }

  /**
   * Whether a post not known holds the buy forms here: on the account it was posted from, on any
   * of its platforms (a second post with no answer would take its place), or on any account when
   * it isn't known whose it was. Another account's post doesn't hold this one's forms.
   */
  get buyHoldsHere(): boolean {
    const p = this.buyPending;
    if (p?.state !== "unknown") return false;
    const here = this.whose;
    if (p.whose == null || here == null) return true;
    const account = (w: string) => w.slice(0, w.lastIndexOf("|"));
    return account(p.whose) === account(here);
  }

  /** Which buy form is open now (startBuy and closeBuy count them): the form a post was sent from is told by it. */
  get buyFormTurn(): number {
    return this.buyTurn;
  }

  /**
   * What became of a post on this item that another form sent (`buyNews`), for the form open now on
   * it, whatever its rank or variant: it says so before it posts again. Null when there's none for
   * this item and account.
   */
  get buySettledElsewhere(): { state: "posted" | "not posted"; label: string; platinum: number; quantity: number } | null {
    const d = this.buyDraft;
    const n = d ? this.newsFor(d.itemId) : undefined;
    return n ? { state: n.state, label: n.label, platinum: n.platinum, quantity: n.quantity } : null;
  }

  /**
   * The news of a post on this item from this account and platform. One kept while no account was
   * known is said only while none is: it may be another account's, and never says so on one.
   */
  private newsFor(itemId: string): BuyNews | undefined {
    return this.buyNews.find((n) => n.itemId === itemId && n.whose === this.whose);
  }

  /** Keeps what became of a post for the next form on its item (replacing older news of that item). */
  private tell(n: BuyNews) {
    this.buyNews = [...this.buyNews.filter((o) => !(o.itemId === n.itemId && o.whose === n.whose)), n];
  }

  /** The form open now has said its item's news (it closes, moves to another item, or its Post is pressed): it goes. */
  private toldOn(d: BuyDraft | null) {
    const n = d ? this.newsFor(d.itemId) : undefined;
    if (n) this.buyNews = this.buyNews.filter((o) => o !== n);
  }

  /** How a post with no answer from the form open now was settled by a later read; null for any other form. */
  get buySettledHere(): "posted" | "not posted" | null {
    const p = this.buyPending;
    const d = this.buyDraft;
    return p && d && p.state !== "unknown" && p.turn === this.buyTurn && p.itemId === d.itemId && p.rank === d.rank && p.subtype === d.subtype ? p.state : null;
  }

  /**
   * Why the buy form may not send now, in the words it shows before the click: a post not known
   * yet on this account (on any platform), the orders not read once since the start, or no room left
   * under warframe.market's 100 orders (sell listings and buy orders together). Null when it may.
   */
  get buyBlock(): string | null {
    const p = this.buyPending;
    // One post not known at a time, whichever platform it went to: a second would take its place.
    if (p && this.buyHoldsHere) {
      if (this.buyHeld) return `No answer from warframe.market about the buy order for ${p.label}: checking your orders for it at their next read (Reload on Orders reads them now). No buy order is posted until then.`;
      if (this.whose == null) return `No answer from warframe.market about the buy order for ${p.label}, and your warframe.market account isn't known now: no buy order is posted until a read of the orders it was posted to shows whether it went up.`;
      return `No answer from warframe.market about the buy order for ${p.label}, posted on another platform: no buy order is posted until a read of that platform's orders shows whether it went up.`;
    }
    // After a start (or a sign-in), nothing is posted before the orders were read once: a post
    // left not known before a restart shows there, and the room is known.
    if (this.ordersAt == null) return "Reading your orders on warframe.market first: a buy order is posted once they're read.";
    if (this.room <= 0) return `${noRoomWords(this.orders.length, this.otherOrders)}: take one down on Orders first.`;
    return null;
  }

  /**
   * Closes the buy form (its Close, Cancel, Esc). A post not known yet stays, and keeps holding the
   * form; news of a post on another item stays for that item's next form.
   */
  closeBuy() {
    this.toldOn(this.buyDraft);
    this.buyTurn++;
    this.buyDraft = null;
    this.buyError = null;
    this.buyPostedFor = null;
    if (this.buyPending && this.buyPending.state !== "unknown") this.buyPending = null;
  }

  /**
   * A read that was kept (`n`: which read it was) settles a buy order post not known, when it
   * started after the post and is of the account and platform it went to: a buy order of that item
   * at the price posted (and of its rank and variant where the order names them) that the orders
   * didn't have before, or with more copies than before, is the post. Erring toward "posted": a
   * wrong "posted" sends nothing, a wrong "not posted" would let the form send it twice. The form
   * that sent it, still open, says it; otherwise the next form opened on the item does (`buyNews`).
   */
  private settleBuy(n: number, buys: readonly MyOrder[], whose: string | null) {
    const p = this.buyPending;
    // Only a read of the account and platform it was posted from: another's orders say nothing of it.
    if (!p || p.state !== "unknown" || n <= p.after || !whose || whose !== p.whose) return;
    // The same item at the price posted, and the same rank and variant where the order names them;
    // new since the last read before the post, or with more copies than then.
    const same = (o: MyOrder) => o.itemId === p.itemId && o.platinum === p.platinum && (o.rank == null || o.rank === p.rank) && (o.subtype == null || o.subtype === p.subtype);
    const order = buys.find((o) => same(o) && (p.before == null || !p.before.has(o.id) || o.quantity > p.before.get(o.id)!));
    const found = !!order;
    const state = found ? "posted" : "not posted";
    const d = this.buyDraft;
    if (d && p.turn === this.buyTurn && d.itemId === p.itemId && d.rank === p.rank && d.subtype === p.subtype) {
      // The form that sent it is open: it says so ("Posted" and closes, or "didn't go up"), and
      // counts it as its own (pressed again, it sends nothing).
      this.buyPending = { ...p, found: order ? { platinum: order.platinum, quantity: order.quantity } : null, state };
      if (found) this.buyPostedFor = d;
    } else {
      // Closed, or opened again on another rank or variant: the next form on the item says it.
      this.buyPending = null;
      this.tell({ itemId: p.itemId, label: p.label, whose: p.whose, state, platinum: order?.platinum ?? p.platinum, quantity: order?.quantity ?? p.quantity });
    }
    if (found) {
      this.note(`Buy order for ${p.label}: no answer came when it was posted, and it's found on your orders: it went up`, "ok");
    } else {
      this.note(`Buy order for ${p.label}: no answer came when it was posted, and it isn't on your orders: not posted`, "warn");
    }
  }

  /** Who the order book is read for when buying: the account signed in, else a player of the platform set, with cross-play on. */
  private get buyer(): Me {
    return (this.me ?? { id: "", platform: this.platform, crossplay: true }) as Me;
  }

  /**
   * An item's best buyer and cheapest seller right now, the two the buy order form shows when it
   * opens: for unranked copies of a thing with ranks, and its first variant (a relic: intact);
   * a sculpture's filled and empty copies aren't told apart. Reads the order book unless one was
   * read in the last minute (the form's own read counts), and posts nothing. Null when
   * warframe.market doesn't list the item.
   */
  async liveEnds(name: string, unique: string | null = null): Promise<LiveEnds | null> {
    await this.ensureItems();
    const it = findItem(this.index, name, unique);
    if (!it) return null;
    const rank = it.maxRank != null ? 0 : null;
    const subtype = it.subtypes?.[0] ?? null;
    const book = await this.book(it.slug, 60_000);
    return { ...bookEnds(book, this.buyer, { rank, subtype }, subtype), rank, subtype, anyStars: isSculpture(it) };
  }

  /**
   * Opens the buy order form for something you're after, priced from the order book: one more
   * than the best buyer in game, never up to the cheapest seller (you'd just buy that), or under
   * the 30-day median when nobody's buying.
   */
  async startBuy(name: string, req: { unique?: string | null; rank?: number | null; subtype?: string | null; quantity?: number; known?: number | null } = {}) {
    // Only the form opened last is filled in: an older one's read (another item, rank or variant) ending later leaves it be.
    // The form it replaces: its item's news goes only when this one is on another item (below); a
    // rank or variant changed keeps it, so the select that brings the player to the order they
    // posted still says it went up.
    const was = this.buyDraft;
    const turn = ++this.buyTurn;
    this.buyError = null;
    this.buyDraft = null;
    this.buyPostedFor = null;
    // A settled post its own form said ("Posted", or didn't go up): a new form starts without it.
    if (this.buyPending && this.buyPending.state !== "unknown") this.buyPending = null;
    try {
      await this.ensureItems();
    } catch (e) {
      if (turn === this.buyTurn) this.buyError = `Couldn't load warframe.market's item list: ${clean(e)}`;
      return;
    }
    if (turn !== this.buyTurn) return;
    const it = findItem(this.index, name, req.unique ?? null);
    if (!it) {
      this.buyError = `${name} isn't tradable on warframe.market.`;
      return;
    }
    // Moved to another item: the form it was has said its item's news.
    if (was && was.itemId !== it.id) this.toldOn(was);
    const rank = req.rank ?? (it.maxRank != null ? 0 : null);
    // A relic's refinement (intact unless you pick another): buyers and sellers of others don't count.
    const subtype = req.subtype ?? it.subtypes?.[0] ?? null;
    const draft: BuyDraft = { itemId: it.id, name: it.name, slug: it.slug, rank, maxRank: it.maxRank, subtype, subtypes: it.subtypes, quantity: Math.max(1, req.quantity ?? 1), platinum: null, topBuy: null, cheapestSell: null, median: null, known: req.known ?? null, loading: true };
    this.buyDraft = draft;
    try {
      // Buying: who is selling right now, so a fresh read.
      // A history that couldn't be read is null, not "no sales": the form says it couldn't read it.
      const [book, points] = await Promise.all([this.book(it.slug, 60_000), this.history(it.slug).catch(() => null)]);
      // Closed while the book loaded (the form's Close empties buyDraft), or another one opened.
      if (turn !== this.buyTurn || !this.buyDraft) return;
      const { topBuy, cheapestSell } = bookEnds(book, this.buyer, { rank, subtype }, it.subtypes?.[0] ?? null);
      const median = points ? recentPrice(points, rank, subtype, 30, 2) : null;
      let price = topBuy != null ? topBuy + 1 : median != null ? Math.max(1, Math.round(median * 0.8)) : cheapestSell != null ? Math.max(1, cheapestSell - 1) : null;
      if (price != null && cheapestSell != null && price >= cheapestSell) price = Math.max(1, cheapestSell - 1);
      this.buyDraft = { ...draft, platinum: price, topBuy, cheapestSell, median, historyUnread: !points, loading: false };
    } catch (e) {
      if (turn !== this.buyTurn || !this.buyDraft) return;
      this.buyDraft = { ...draft, loading: false };
      this.buyError = `Couldn't read the order book: ${clean(e)}`;
    }
  }

  /**
   * Posts the buy order in the form, once: "posted" when it went up (a failed read after it
   * changes nothing), "not posted" when it didn't or wasn't sent, "not known" when no answer came
   * (`buyPending`, settled by the next routine read of the orders). `keep`: the form stays open (it
   * says "Posted" first, then closes itself); pressed again, it sends nothing.
   */
  async placeBuy(keep = false): Promise<BuyOutcome> {
    const d = this.buyDraft;
    if (!d || !wholeIn(d.platinum, 1, MAX_PLAT) || !wholeIn(d.quantity, 1, MAX_QTY) || !this.linked) return "not posted";
    if (d === this.buyPostedFor) return "posted";
    const p = this.buyPending;
    if (this.buyHoldsHere && p!.itemId === d.itemId && p!.rank === d.rank && p!.subtype === d.subtype) return "not known";
    // A post settled earlier is over: what this press does is said on its own.
    if (p && p.state !== "unknown") this.buyPending = null;
    // Before anything is sent: no room under the 100, or a post not known yet (the form says so before the click).
    const block = this.platformBlock() ?? this.buyBlock;
    if (block) {
      this.error = block;
      return "not posted";
    }
    // The form showed what became of the last post on this item: pressing Post is the answer to it.
    this.toldOn(d);
    const platinum = Math.round(d.platinum!);
    const quantity = Math.round(d.quantity);
    const label = `${d.name}${d.rank != null ? ` R${d.rank}` : ""}${d.subtype && d.subtypes && d.subtypes.length > 1 ? ` (${d.subtype})` : ""}`;
    // The buy orders before it, by id with their copies: what a look after no answer compares with
    // (none when the orders were never read: then any buy order of the item counts as it).
    const before = this.ordersAt != null ? new Map(this.buys.map((o) => [o.id, o.quantity])) : null;
    // Whose orders it goes to: only a read of those settles a post with no answer.
    const whose = this.whose;
    // The form that sends it, taken now: one closed or opened while the post is on its way isn't it.
    const turn = this.buyTurn;
    const platformTurn = this.platformTurn;
    let outcome = "not posted" as BuyOutcome;
    const ok = await this.guard("Posting a buy order", async () => {
      let made: MyOrder | null = null;
      try {
        made = await market.create({ itemId: d.itemId, platinum, quantity, rank: d.rank, subtype: d.subtype, type: "buy" }, this.platform);
      } catch (e) {
        // A refusal, or not sent (a wait asked for, signed out): not posted, said as it is.
        if (soldFailure(clean(e)) !== "unclear") throw e;
        // No answer in time, or one that couldn't be read: it may have gone up. Not known until the
        // next routine read of the orders (the timer's, or Reload on Orders) settles it: no read is
        // sent for it, and no buy order is sent from any form meanwhile.
        this.buyPending = { itemId: d.itemId, rank: d.rank, subtype: d.subtype, label, platinum, quantity, whose, before, after: this.readsStarted, turn, found: null, state: "unknown" };
        outcome = "not known";
        this.note(`Buy order for ${label}: no answer from warframe.market. It's looked for in your orders at their next read; no buy order is sent until then.`, "warn");
        return;
      }
      outcome = "posted";
      this.buyPostedFor = d;
      this.note(`Buy order posted: ${label}, ${quantity} at ${platinum}p`, "ok");
      // Counted at once, so the room is right even if the read below fails; a read already on its
      // way predates it and mustn't take it off again.
      const up = made as MyOrder | null;
      if (up && typeof up.id === "string" && !this.moved(platformTurn) && !this.buys.some((o) => o.id === up.id)) {
        this.buys = [...this.buys, { ...up, type: "buy" }];
        this.otherOrders++;
        this.localEdits++;
      }
      try {
        await this.refresh();
      } catch (e) {
        this.note(`Buy order posted, but your orders couldn't be read after it (${clean(e)}): Orders shows it at the next read`, "warn");
      }
    });
    if (turn !== this.buyTurn) {
      // The form that sent it was closed, or opened again on another rank or variant, while it was
      // on its way: the form open now sent nothing and isn't told "Posted", "Not posted" or the
      // reason; the log says how it went. One that went up is news for the item's next form (open
      // now, or opened later): nothing more is posted on the item before a form has said it.
      if (outcome === "posted") this.tell({ itemId: d.itemId, label, whose, state: "posted", platinum, quantity });
      if (!ok) {
        this.note(`Buy order for ${label}: not posted (${this.error ?? "no reason given"})`, "warn");
        this.error = null;
      }
      return "closed";
    }
    if (outcome === "posted" && !keep) this.buyDraft = null;
    return outcome;
  }

  /** True when warframe.market took it down. */
  async remove(o: MyOrder): Promise<boolean> {
    const name = this.item(o.itemId)?.name ?? "order";
    return this.guard("Removing", async () => {
      const blocked = this.orderBlock(o);
      if (blocked) throw new Error(blocked);
      await market.remove(o.id, this.ordersOn);
      this.note(`Removed ${name}${o.rank != null ? ` R${o.rank}` : ""}`, "info");
      await this.refresh();
    });
  }

  // ------------------------------------------------------------ cheap buys

  /** Bargains on what you're after, from the last scan (see deals.ts). */
  deals = $state.raw<Deal[]>([]);
  dealsAt = $state<number | null>(null);
  private scanning = false;

  /**
   * Reads the order books for the watchlist, a few a second, and keeps the bargains. Works signed
   * out too: order books are public. Skipped while something else is talking to warframe.market.
   */
  /** How many order books the last scan could read. */
  dealsChecked = $state(0);
  /** The items (slugs) the last scan meant to read and couldn't: its list says nothing of them. */
  dealsUnread = $state.raw<string[]>([]);

  /** Items' last 90 days of trades, by slug, read at most once an hour. */
  private histories = new Map<string, { at: number; points: Promise<PricePoint[]> }>();
  history(slug: string): Promise<PricePoint[]> {
    const hit = this.histories.get(slug);
    if (hit && fresh(hit.at, 3_600_000)) return hit.points;
    const points = market.history(slug);
    this.histories.set(slug, { at: Date.now(), points });
    points.catch(() => this.histories.delete(slug));
    return points;
  }

  /**
   * What each relic you hold sold for lately at every refinement, for the ones not read in the last
   * day: one statistics request each, paced like every other request. Returns the merged prices,
   * or null when there was nothing to read. Runs one at a time.
   */
  /** The read in progress, so a plan can wait for it. */
  relicRead = $state.raw<Promise<RelicMarket | null> | null>(null);
  readRelicPrices(bases: string[], had: RelicMarket, now = Date.now()): Promise<RelicMarket | null> {
    if (this.relicRead) return Promise.resolve(null);
    // Read again when older than a day, or read before prices were the middle sale (an average let one odd sale lift a relic tenfold).
    const stale = bases.filter((b) => !had[b] || !fresh(had[b].at, 86_400_000, now) || had[b].how !== "median");
    if (!stale.length) return Promise.resolve(null);
    const read = this.readRelics(stale, had, now);
    this.relicRead = read;
    void read.finally(() => {
      if (this.relicRead === read) this.relicRead = null;
    });
    return read;
  }
  /** The relics the last read asked for and couldn't read (every one when the item list didn't
   *  come): they keep the prices read before, or TennoScope's, until the next read. */
  relicUnread = $state.raw<string[]>([]);
  private async readRelics(stale: string[], had: RelicMarket, now: number): Promise<RelicMarket | null> {
    const out: RelicMarket = { ...had };
    const unread: string[] = [];
    this.relicUnread = [];
    const turn = this.platformTurn;
    try {
      await this.ensureItems();
      let failing = 0;
      for (const base of stale) {
        // Something you asked for comes first; what's left is read next time.
        if (this.busy || failing >= 3) break;
        const it = this.index.byName.get(`${base} relic`.toLowerCase());
        if (!it) continue;
        try {
          const points = await this.history(it.slug);
          // The old platform's sales: none of this read is the new one's.
          if (this.moved(turn)) return null;
          const prices: Record<string, number> = {};
          for (const sub of it.subtypes ?? ["intact", "exceptional", "flawless", "radiant"]) {
            // At least two sales in 30 days: one is too thin to decide on.
            const p = recentPrice(points, null, sub, 30, 2, now);
            if (p != null) prices[sub] = p;
          }
          out[base] = { at: now, prices, how: "median" };
          failing = 0;
        } catch {
          // Not answering: tried again on the next read.
          failing++;
          unread.push(base);
        }
      }
    } catch {
      this.relicUnread = stale;
      return null;
    }
    this.relicUnread = unread;
    return out;
  }

  /** Your chats on warframe.market's messenger, from the last read (signed in only). */
  chats = $state.raw<ChatSummary[]>([]);
  private chatsReading = false;
  async readChats() {
    if (!this.linked || this.chatsReading) return;
    this.chatsReading = true;
    const signOuts = this.signOuts;
    try {
      const chats = await market.chats();
      if (signOuts === this.signOuts) this.chats = chats;
    } catch {
      // Not answering, or the sign-in expired: the market log already says so elsewhere.
    } finally {
      this.chatsReading = false;
    }
  }

  /** The live feed of new orders: how it's doing, and what it watches for (set by the app). */
  feed = $state<FeedState | null>(null);
  /** Deals the live feed caught, since MyOrbiter started. */
  liveDeals = $state(0);
  private liveWatch = new Map<string, Watch>();
  private liveModel: Model | null = null;
  /** What the live feed looks for: a longer list than the scan's, as it costs no requests. The
   * feed is connected only while this holds something (see `wantFeed`). */
  watchLive(m: Model, watch: Watch[]) {
    this.liveModel = m;
    const map = new Map<string, Watch>();
    for (const w of watch) {
      const it = watchItem(this.index, w);
      if (it && !map.has(it.slug)) map.set(it.slug, w);
    }
    this.liveWatch = map;
    this.wantFeed(map.size > 0);
  }
  /** Whether the live feed is wanted on: set by `wantFeed`, never by the feed's own state. */
  private feedOn = false;
  private feedOff: ReturnType<typeof setTimeout> | null = null;
  /**
   * The live feed on while something is watched. It connects when the watchlist first holds
   * something and stays connected while it does; it closes only once the list has stayed empty
   * for FEED_LINGER_MS, so a list that empties for a moment (a model rebuilt mid-read) doesn't
   * cost a new connection, and it never connects more than once in that time.
   */
  private wantFeed(on: boolean) {
    if (on) {
      if (this.feedOff) clearTimeout(this.feedOff);
      this.feedOff = null;
      if (this.feedOn) return;
      this.feedOn = true;
      void market
        .feed(true)
        .then((s) => (this.feed = s))
        .catch(() => {});
      return;
    }
    if (!this.feedOn || this.feedOff) return;
    this.feedOff = setTimeout(() => {
      this.feedOff = null;
      this.feedOn = false;
      void market
        .feed(false)
        .then((s) => (this.feed = s))
        .catch(() => {});
    }, FEED_LINGER_MS);
  }
  /** One sell order from the live feed: a deal joins the list (and so gets announced). */
  feedOrder(o: FeedOrder) {
    if (this.feedOld || !this.liveModel || !this.liveWatch.size) return;
    const d = dealFromOrder(this.liveModel, this.index, o, this.liveWatch, this.me);
    if (!d || this.deals.some((x) => x.key === d.key)) return;
    this.deals = [d, ...this.deals].slice(0, 40);
    this.liveDeals++;
  }
  async scanDeals(m: Model, watch: Watch[]) {
    if (this.scanning || this.busy || !watch.length) return;
    this.scanning = true;
    const turn = this.platformTurn;
    try {
      await this.ensureItems();
      const slugs = [...new Set(watch.map((w) => watchItem(this.index, w)?.slug).filter((x): x is string => !!x))];
      let failing = 0;
      // The books read this scan: one whose read failed has no deal now, whatever an older copy says.
      const got = new Set<string>();
      for (const slug of slugs) {
        if (this.busy || this.moved(turn)) break; // something you asked for comes first
        try {
          await this.book(slug, 5 * 60_000);
          got.add(slug);
          failing = 0;
        } catch {
          // One item failing doesn't stop the rest; three in a row is warframe.market not
          // answering, and the rest would only wait for their own time-outs.
          if (++failing >= 3) break;
        }
      }
      // Read partly on the platform before a switch: the next scan reads the new one's.
      if (this.moved(turn)) return;
      const books = Object.fromEntries(slugs.map((sl) => [sl, got.has(sl) ? this.books[sl]?.orders : undefined]));
      this.dealsChecked = Object.values(books).filter(Boolean).length;
      this.dealsUnread = slugs.filter((sl) => !got.has(sl));
      const me = this.me ?? { id: "", ingameName: "", platform: this.platform, crossplay: true };
      this.deals = findDeals(m, this.index, books, watch, me as Me);
      this.dealsAt = Date.now();
    } catch {
      // Offline, or no item list yet: the next scan tries again.
    } finally {
      this.scanning = false;
    }
  }

  // ------------------------------------------------------------ sell spares

  /**
   * The changes Sell spares would make, for you to look over before applying: the plan, when it
   * was worked out, the order books it priced from (Apply prices from those, never an older copy),
   * and the lines you skipped this time (by actionKey; a plan you make again starts without them).
   */
  bulk = $state.raw<{ actions: BulkAction[]; at: number; books: Record<string, BookOrder[] | undefined>; skipped: ReadonlySet<string> } | null>(null);

  /** Skip this time, or put it back: one line of the plan, for this plan only. */
  skipLine(key: string, skip: boolean) {
    const b = this.bulk;
    if (!b || this.applying) return;
    const skipped = new Set(b.skipped);
    if (skip) skipped.add(key);
    else skipped.delete(key);
    this.bulk = { ...b, skipped };
  }
  /** A long run's progress (planning, applying, removing everything). */
  progress = $state<{ done: number; total: number } | null>(null);
  /**
   * Applying the spares plan, change by change, for its table to tick off as it goes: the one
   * being sent now, the ones sent, the ones refused. Null when no plan is being applied.
   */
  applying = $state.raw<{ now: BulkAction | null; sent: ReadonlySet<BulkAction>; failed: ReadonlySet<BulkAction> } | null>(null);

  /**
   * What a plan is worked out from, the same for Plan and for Apply's check that nothing changed:
   * your listings, the order books read, your rules, and the account's order limit (none for a patron).
   */
  private bulkContext(m: Model, s: MarketSettings, advice: DucatOptions, me: Me, books: BulkContext["books"]): BulkContext {
    return { model: m, index: this.index, orders: this.orders, me, books, minPrice: s.minPrice, minByCategory: s.minByCategory, minShare: s.minShare, floors: s.floors, paused: s.paused, otherOrders: this.otherOrders, limit: orderLimit(me), sell: s.sellable, advice, drops: drops.recent, platform: this.marketPlatform() };
  }

  /** False when it didn't run (signed out, or a change you asked for is under way). */
  async planBulk(m: Model, s: MarketSettings, advice: DucatOptions, skipped: ReadonlySet<string> = new Set()): Promise<boolean> {
    // A timed price check doesn't hold a plan back (it only reads); a change you asked for does.
    if (!this.linked || this.op) return false;
    this.bulk = null;
    const turn = this.platformTurn;
    const samePlatform = () => {
      if (this.platformBlock(turn)) throw new Error("Nothing planned: the platform changed while prices were read. Plan again");
    };
    await this.guard("Working out what to list", async () => {
      await this.ensureItems();
      if (!this.items.length) throw new Error("Couldn't load warframe.market's item list");
      await this.refresh();
      samePlatform();
      const me = this.me;
      if (!me) throw new Error(NOT_SIGNED_IN_WORDS);
      // Spares are worked out from your inventory: without a recent, whole read nothing is planned.
      const trust = inventoryTrust(m, Date.now(), this.fullMode);
      if (!trust.ok) throw new Error(`Nothing planned: ${trust.why}`);
      const targets = sellTargets(m, s.spares, advice, this.index, s.sellable, drops.recent, this.masteryRank);
      // Fresh order books for everything that might be listed, one at a time (warframe.market
      // allows a few requests a second; the app paces them).
      // Things clearly under your minimum by their daily price are settled without a fetch, and so
      // is a mod or arcane the daily prices don't know yet that you have no listing of (the plan
      // makes no new listing of it).
      const slugs = [
        ...new Set(
          targets
            // Held back (better as ducats): no price needed.
            .filter((t) => !t.hold)
            .map((t) => {
              const it = resolve(this.index, t);
              if (it && noDailyPriceYet(m, t.kind, it) && !this.orders.some((o) => o.itemId === it.id)) return null;
              return it && cheapByMedian(m, it, t.rank, minimumForItem(s, m, it), t.subtype ?? it.subtypes?.[0] ?? null) == null ? it.slug : null;
            })
            .filter((x): x is string => !!x),
        ),
      ];
      this.progress = { done: 0, total: slugs.length };
      let failing = 0;
      // Only books read in this run: one that failed now mustn't be priced from an old copy.
      const got = new Set<string>();
      for (const slug of slugs) {
        try {
          await this.book(slug);
          got.add(slug);
          failing = 0;
        } catch (e) {
          if (isAuthError(e)) throw e;
          // Not answering, or turning MyOrbiter away: no plan from half the prices.
          if (++failing >= 3) throw new Error(`warframe.market stopped answering after ${this.progress.done} of ${slugs.length} prices: try again in a minute`);
        }
        samePlatform();
        this.progress = { done: this.progress.done + 1, total: slugs.length };
      }
      const books = Object.fromEntries(slugs.map((sl) => [sl, got.has(sl) ? this.books[sl]?.orders : undefined]));
      this.bulk = {
        actions: bulkPlan(this.bulkContext(m, s, advice, me, books), s.spares, targets),
        at: Date.now(),
        books,
        skipped,
      };
    });
    this.progress = null;
    return true;
  }

  /**
   * Sends the planned changes, one at a time. What fails is logged and the rest still go. First it
   * works the plan out again from your current inventory and listings (no network: the prices it
   * fetched are reused); if anything changed since you looked, it shows the new plan instead.
   * At a start whose saved settings couldn't be read, it sends nothing unless `goAhead`: the player
   * was told so and went ahead (unreadRulesWords).
   */
  async applyBulk(m: Model, s: MarketSettings, advice: DucatOptions, goAhead = false): Promise<BulkResult | null> {
    const shown = this.bulk;
    if (!shown || this.busy || !this.me) return null;
    if (settingsNotRead() && !goAhead) return { sent: 0, failed: 0, outcome: "unread" };
    // Prices move: a plan looked at a while ago is worked out again from fresh order books first,
    // the lines skipped this time still skipped. One made "in the future" (the clock stepped back) too.
    const age = Date.now() - shown.at;
    if (age < 0 || age > PLAN_FRESH_MS) {
      await this.planBulk(m, s, advice, shown.skipped);
      if (this.bulk) this.note("That plan was over 10 minutes old, so its prices were read again: look it over and apply again.", "warn");
      return { sent: 0, failed: 0, outcome: "replanned" };
    }
    // Busy from here, before the first wait: a second click mustn't start a second run.
    let changed = false;
    // Removals first, so new listings have room under the 100-listing limit.
    const ORDER = { remove: 0, update: 1, create: 2, skip: 3 } as const;
    // Without the lines skipped this time, or put on the never-sell list while looking it over (a
    // part on it holds back its set, and a set its parts).
    const never = neverTest(s.spares, m, this.index);
    const todo = toApply(shown.actions, shown.skipped, never).filter((a) => a.type !== "skip").sort((a, b) => ORDER[a.type] - ORDER[b.type]);
    const sent = new Set<BulkAction>();
    let failed = 0;
    // Held back by the last check (listGuard.ts): told one by one, counted apart from refusals.
    let blocked = 0;
    /** Of those, update lines left because their listing changed during the run (a sale marked). */
    let moved = 0;
    let writeFailing = 0;
    /** Why the run stopped part way when warframe.market refused changes in a row, or the platform changed; null otherwise. */
    let stopped: string | null = null;
    const turn = this.platformTurn;
    const whose = this.whose;
    const SWITCHED = "the platform changed, and nothing more is sent for the old one. Plan again";
    await this.guard("Updating your listings", async () => {
      // The copies already listed cap what may go up (listGuard.ts): counted from an older read of
      // your listings, the cap could be too high, so nothing is sent without a fresh one.
      // A read dropped because a sale was marked while it was on its way is read again: the run
      // never starts from listings older than the newest sale.
      const kept = await this.readKept(s).catch((e) => {
        if (isAuthError(e)) throw e;
        throw new Error(`Nothing changed: your listings couldn't be read first (${clean(e)}). Try again in a minute.`);
      });
      if (this.platformBlock(turn)) {
        stopped = SWITCHED;
        return;
      }
      if (!kept) throw new Error("Nothing changed: your listings kept changing while they were read (sales being marked). Try again in a minute.");
      // The read can be another one than the plan was made from: worked out again from one that
      // proves nothing, the plan would lower and remove listings by it.
      const trust = inventoryTrust(m, Date.now(), this.fullMode);
      if (!trust.ok) throw new Error(`Nothing changed: ${trust.why}`);
      // Priced from the books the plan was priced from: one that failed then isn't priced from an older copy now.
      const fresh = bulkPlan(this.bulkContext(m, s, advice, this.me!, shown.books), s.spares, sellTargets(m, s.spares, advice, this.index, s.sellable, drops.recent, this.masteryRank));
      if (planSignature(toApply(fresh, shown.skipped, never)) !== planSignature(toApply(shown.actions, shown.skipped, never))) {
        this.bulk = { actions: fresh, at: shown.at, books: shown.books, skipped: shown.skipped };
        this.note("Your inventory or listings changed since the plan: here is the updated plan. Look it over and apply again.", "warn");
        changed = true;
        return;
      }
      this.progress = { done: 0, total: todo.length };
      this.applying = { now: null, sent: new Set(), failed: new Set() };
      const refused = new Set<BulkAction>();
      // Your listings as this run leaves them (a new or raised one from the moment it passes the
      // check, a lowered or removed one once warframe.market took it): a later listing counts the
      // copies these offer (the same thing, an arcane at another rank, a set and its parts) as
      // already listed.
      let live: (Listed & { id: string })[] = this.orders.map((o) => ({ id: o.id, itemId: o.itemId, rank: o.rank, subtype: o.subtype, quantity: o.quantity }));
      const keyOf = (it: MarketItem, rank: number | null, subtype: string | null) => `${it.id}|${it.maxRank != null ? (rank ?? 0) : ""}|${subtype ?? it.subtypes?.[0] ?? ""}`;
      let made = 0;
      // `q`: the copies an update sent (none sent: the listing keeps its own).
      const took = (a: BulkAction, q?: number) => {
        if (a.type === "create") live.push({ id: `+${made++}`, itemId: a.item.id, rank: a.rank, subtype: a.subtype, quantity: a.quantity });
        else if (a.type === "update") live = live.map((o) => (o.id === a.order.id ? { ...o, quantity: q ?? o.quantity } : o));
        else if (a.type === "remove") live = live.filter((o) => o.id !== a.order.id);
      };
      for (const a of todo) {
        if (this.platformBlock(turn)) {
          stopped = SWITCHED;
          break;
        }
        this.applying = { now: a, sent: new Set(sent), failed: new Set(refused) };
        const tag = (name: string, rank: number | null) => `${name}${rank != null ? ` R${rank}` : ""}`;
        // An update goes by the listing as it is now, not as the plan saw it: a trade marked sold
        // during the run (App.svelte's trade marking doesn't wait for it) lowers or closes it on the
        // spot (`sold`). The copies sent are never more than it now has, unless the plan raises
        // them from what it has now.
        let qty: number | undefined;
        let hadQty = a.type === "update" ? a.order.quantity : 0;
        if (a.type === "update") {
          const cur = this.orders.find((o) => o.id === a.order.id);
          const skip = (words: string) => {
            const line = `Didn't change ${tag(a.item.name, a.order.rank)}: ${words}`;
            this.note(line, "warn");
            logLine("warn", "listing", line);
            refused.add(a);
            blocked++;
            moved++;
            this.progress = { done: sent.size + failed + blocked, total: todo.length };
          };
          if (!cur) {
            skip("the listing is gone since the plan was made (sold or taken down). Nothing sent.");
            continue;
          }
          // Copies sold since the plan came out of what it counted spare.
          const sold = Math.max(0, a.order.quantity - cur.quantity);
          const lower = a.quantity - sold;
          if ((a.quantity > a.order.quantity && cur.quantity !== a.order.quantity) || (a.quantity < a.order.quantity && lower < 1)) {
            skip(`its copies changed since the plan was made (${a.order.quantity} then, ${cur.quantity} now). Plan again.`);
            continue;
          }
          hadQty = cur.quantity;
          // A price-only line sends no quantity, so warframe.market keeps the copies it has; a lower
          // count takes off the copies sold since the plan too.
          qty = a.quantity === a.order.quantity ? undefined : a.quantity > a.order.quantity ? a.quantity : lower;
        }
        // The last check, per change: more copies than the keep rules prove spare, or a prime part
        // or set under its ducats, never goes. Refused ones are told and left out.
        let why = "";
        if (a.type === "create" || (a.type === "update" && a.quantity > a.order.quantity)) {
          const rank = a.type === "create" ? a.rank : a.order.rank;
          const subtype = a.type === "create" ? a.subtype : a.order.subtype;
          const k = keyOf(a.item, rank, subtype);
          const others = live.filter((o) => a.type !== "update" || o.id !== a.order.id);
          const elsewhere = others.filter((o) => o.itemId === a.item.id && keyOf(a.item, o.rank, o.subtype) === k).reduce((n, o) => n + o.quantity, 0);
          if (!this.allowed(m, { item: a.item, rank, subtype, quantity: a.quantity, platinum: a.platinum, listedElsewhere: elsewhere, listed: others, minimum: minimumForItem(s, m, a.item) }, (l) => (why = l))) {
            refused.add(a);
            blocked++;
            this.progress = { done: sent.size + failed + blocked, total: todo.length };
            continue;
          }
          // Counted from here, sent or not: a create with no answer in time may still have been made.
          took(a, qty);
        } else if (a.type === "update" && a.platinum !== a.order.platinum) {
          const under = ducatRefusal({ model: m, index: this.index, sell: s.sellable, advice, drops: drops.recent, rules: s.spares }, a.item, a.platinum) ?? minimumRefusal(a.platinum, minimumForItem(s, m, a.item));
          if (under) {
            const line = `Didn't reprice ${tag(a.item.name, a.order.rank)}: ${under.charAt(0).toUpperCase()}${under.slice(1)}`;
            this.note(line, "warn");
            logLine("warn", "listing", line);
            refused.add(a);
            blocked++;
            this.progress = { done: sent.size + failed + blocked, total: todo.length };
            continue;
          }
        }
        try {
          if (a.type === "create") {
            // A new listing is approved at the price it is listed at, from the read at the end (core/approved.ts).
            const up = await market.create({ itemId: a.item.id, platinum: a.platinum, quantity: a.quantity, rank: a.rank, subtype: a.subtype, visible: true }, this.platform);
            this.approveMade({ itemId: a.item.id, rank: a.rank, subtype: a.subtype }, a.platinum, s, up?.id, whose, turn);
            this.note(`Listed ${a.quantity}× ${tag(a.item.name, a.rank)} at ${a.platinum}p`, "ok");
            this.audit(`Spares plan, ${KIND_LABEL[a.kind].toLowerCase()} (${a.why}; ${a.priceWhy})`, why);
          } else if (a.type === "update") {
            await market.update(a.order.id, qty == null ? { platinum: a.platinum } : { quantity: qty, platinum: a.platinum }, this.ordersOn);
            // Only a price the plan changes is approved: a line that keeps the price (fewer copies)
            // leaves the approval where it was, so a price the timer lowered never becomes it.
            if (a.platinum !== a.order.platinum) {
              this.approve(a.order, a.platinum, s, whose);
              this.noteChange(a.order, s);
            }
            const was = `${hadQty}× ${a.order.platinum}p`;
            const now = qty == null ? `${a.platinum}p` : `${qty}× ${a.platinum}p`;
            this.note(`${tag(a.item.name, a.order.rank)}: ${was} → ${now}`, "info");
            this.audit(`Spares plan changed ${a.order.id} (${a.why}; ${a.priceWhy})`, why || `${listingTag(a.item, a.order.rank, a.order.subtype)}: ${was} → ${now}`);
          } else if (a.type === "remove") {
            await market.remove(a.order.id, this.ordersOn);
            this.note(`Removed ${tag(a.item.name, a.order.rank)} (${a.why.toLowerCase()})`, "info");
            this.audit(`Spares plan removed ${a.order.id}`, `${listingTag(a.item, a.order.rank, a.order.subtype)}: ${a.why}`);
          }
          sent.add(a);
          if (a.type === "remove" || (a.type === "update" && a.quantity <= a.order.quantity)) took(a, qty);
          writeFailing = 0;
        } catch (e) {
          if (isAuthError(e)) throw e;
          failed++;
          refused.add(a);
          // No answer to a price the plan changed: approved if the next read shows it (refresh).
          if (a.type === "update" && a.platinum !== a.order.platinum && soldFailure(clean(e)) === "unclear") this.noAnswer(a.order.id, a.platinum, whose);
          this.note(`${a.item.name}: couldn't ${a.type} (${clean(e)})`, "warn");
          // Stopped, and ended below as a sign-in that ran out ends it: the lines not sent stay in the plan.
          if (++writeFailing >= WRITE_FAILS) {
            stopped = `warframe.market refused ${WRITE_FAILS} changes in a row, so MyOrbiter stopped: apply again in a minute`;
            break;
          }
        }
        this.progress = { done: sent.size + failed + blocked, total: todo.length };
      }
      this.applying = { now: null, sent: new Set(sent), failed: new Set(refused) };
      // Your listings as they now are, still busy (Apply can't be pressed again meanwhile); the last
      // tick stays a moment before the plan goes, so it's seen.
      await Promise.all([this.refresh(s).catch(() => {}), sent.size ? new Promise((r) => setTimeout(r, 900)) : null]);
    });
    this.progress = null;
    if (changed) {
      this.applying = null;
      return { sent: 0, failed: 0, outcome: "changed" };
    }
    if (this.error || stopped) {
      // Stopped part way (the sign-in expired, or warframe.market refused changes in a row): keep
      // only what wasn't sent, refused lines included, so a second Apply lists nothing twice. As old
      // as it was: its prices weren't read again.
      const left = shown.actions.filter((a) => !sent.has(a));
      // (None when the platform changed: its prices are the old one's.)
      this.bulk = !this.moved(turn) && left.some((a) => a.type !== "skip") ? { actions: left, at: shown.at, books: shown.books, skipped: shown.skipped } : null;
      this.note(`Stopped after ${sent.size} of ${todo.length} changes: ${this.error ?? stopped}`, "warn");
      this.applying = null;
      return { sent: sent.size, failed, outcome: "stopped" };
    }
    // The plan goes before the ticks are cleared, so its rows don't come back for a moment.
    this.bulk = null;
    this.applying = null;
    this.note(`Your spares are on sale: ${sent.size} change${sent.size === 1 ? "" : "s"} made${failed ? `, ${failed} failed (see above)` : ""}${blocked > moved ? `, ${blocked - moved} held back by the keep rules (see above)` : ""}${moved ? `, ${moved} left as their listing changed during the run (see above)` : ""}`, failed || blocked ? "warn" : "ok");
    return { sent: sent.size, failed: failed + blocked, outcome: "done" };
  }

  /** Takes every one of your sell listings off warframe.market. */
  async removeAll(): Promise<{ done: number; failed: number } | null> {
    if (this.busy) return null;
    let done = 0;
    let failed = 0;
    let writeFailing = 0;
    const turn = this.platformTurn;
    await this.guard("Removing every listing", async () => {
      // Pressed on the old platform's listings: the read below would bring the new one's, never shown.
      const blocked = this.platformBlock(turn);
      if (blocked) throw new Error(blocked);
      await this.refresh();
      const all = [...this.orders];
      this.progress = { done: 0, total: all.length };
      for (const [i, o] of all.entries()) {
        if (this.platformBlock(turn)) {
          const rest = all.length - i;
          throw new Error(`${rest} listing${rest === 1 ? "" : "s"} not removed: the platform changed`);
        }
        try {
          await market.remove(o.id, this.ordersOn);
          done++;
          writeFailing = 0;
        } catch (e) {
          if (isAuthError(e)) throw e;
          failed++;
          this.note(`${this.item(o.itemId)?.name ?? "A listing"}: couldn't remove (${clean(e)})`, "warn");
          if (++writeFailing >= WRITE_FAILS) break;
        }
        this.progress = { done: done + failed, total: all.length };
      }
      this.bulk = null;
      await this.refresh();
    });
    this.progress = null;
    if (this.moved(turn) && this.error) this.note(this.error, "warn");
    this.note(`Removed ${done} listing${done === 1 ? "" : "s"} from warframe.market${failed ? `; ${failed} couldn't be removed` : ""}`, failed ? "warn" : "info");
    return { done, failed };
  }

  /** Runs a change you asked for, showing it as in progress; false (and the error shown) when it failed. */
  private async guard(label: string, f: () => Promise<void>): Promise<boolean> {
    // Counted: one change ending mustn't clear "busy" while another still runs (the timer would
    // start a pass in the middle of it).
    this.running++;
    this.op = label;
    this.error = null;
    this.errs.delete(label);
    try {
      await f();
      return true;
    } catch (e) {
      this.error = clean(e);
      this.errs.set(label, clean(e));
      return false;
    } finally {
      if (--this.running === 0) this.op = null;
    }
  }
  private running = 0;
  /**
   * Why the last run of one kind of change failed (by its label), apart from the shared `error`
   * a timed pass also sets and clears: a button asks about its own work, not whatever ran last.
   */
  private errs = new Map<string, string>();
  errorOf(label: string): string | null {
    return this.errs.get(label) ?? null;
  }
}

const clean = (e: unknown) => errorText(e);
const isAuthError = (e: unknown) => SIGNED_OUT.test(String(e));

/**
 * How applying the spares plan went: done (sent, some may have failed), stopped part way (the
 * error says why), the plan changed under it (look again), it was too old and was replanned, or the
 * saved settings weren't read and the player hasn't gone ahead (unread).
 */
export interface BulkResult {
  sent: number;
  failed: number;
  outcome: "done" | "stopped" | "changed" | "replanned" | "unread";
}

/** How a repricing pass went, for the button that started it. */
export interface PassSummary {
  /** Prices sent. */
  changed: number;
  /** Order books that couldn't be read, and prices warframe.market refused. */
  failed: number;
  /** After a check: listings off the market price (Reprice would change them). */
  off: number;
  /** Relics left at their price: worth more opened than they sell for (Plan.crack), or maybe, by a reward's guessed price, or only that price would raise them (GuessedPlan.heldByGuess). */
  opened?: number;
  /** Listings left at their price because too little is known of what they sell for: relics (Plan.crack with no `sells`), and any with no daily price and too few sellers (Plan's "few-sellers"). */
  unpriced?: number;
  /** warframe.market stopped answering part way. */
  stopped: boolean;
  /** Why the whole pass failed, when it did. */
  error: string | null;
  /** Nothing was read or sent: the saved settings weren't read, and the player hasn't gone ahead. */
  unread?: true;
}

/** How a press of the buy form's Post went (placeBuy). */
/** "closed": the form that sent it was closed while it was on its way (the log says how it went). */
export type BuyOutcome = "posted" | "not posted" | "not known" | "closed";

/** A buy order post with no answer, and what a read after it settled (marketStore › settleBuy). */
export interface BuyPending {
  itemId: string;
  rank: number | null;
  subtype: string | null;
  /** The item as the log and the form name it. */
  label: string;
  /** The price and copies posted. */
  platinum: number;
  quantity: number;
  /** The order a read found as it (its price and copies as warframe.market has them); null until then. */
  found: { platinum: number; quantity: number } | null;
  /** The account and platform it was posted from (core/approved.ts › whoseRead); null when not known. */
  whose: string | null;
  /** The buy orders before it, by id with their copies; null when the orders were never read. */
  before: ReadonlyMap<string, number> | null;
  /** The reads started before it: only a later one settles it. */
  after: number;
  /** The form that sent it (marketStore › buyTurn): only that one turns "Posted" when it's found. */
  turn: number;
  state: "unknown" | "posted" | "not posted";
}

/** What became of a post its own form can't say, for the item's next form (marketStore › buyNews). */
export interface BuyNews {
  itemId: string;
  /** The item as the log and the form name it (with the rank and variant posted). */
  label: string;
  /** The account and platform it was posted from (core/approved.ts › whoseRead); null when not known: said only while no account is. */
  whose: string | null;
  state: "posted" | "not posted";
  /** The price and copies of the order found (or posted, when it wasn't found). */
  platinum: number;
  quantity: number;
}

/** An item's order book at its two ends (core/market.ts › bookEnds), and the rank and variant they are of. */
export interface LiveEnds {
  topBuy: number | null;
  cheapestSell: number | null;
  /** 0 for a thing with ranks (unranked copies), else null. */
  rank: number | null;
  /** The item's first variant (a relic: intact), null for one without any. */
  subtype: string | null;
  /** An Ayatan sculpture: the two ends are over its filled and empty copies together. */
  anyStars: boolean;
}

export interface BuyDraft {
  itemId: string;
  name: string;
  slug: string;
  rank: number | null;
  maxRank: number | null;
  /** Relics' refinements and the like: the one you're after, and the ones there are. */
  subtype: string | null;
  subtypes: string[] | null;
  quantity: number;
  platinum: number | null;
  /** The best buy order in game for it now, and the cheapest seller: what the price sits between. */
  topBuy: number | null;
  cheapestSell: number | null;
  median: number | null;
  /** The price history couldn't be read (so `median` is null for that, not for want of sales). */
  historyUnread?: boolean;
  /** What the card that opened the form gave as its price, shown when the order book has none. */
  known?: number | null;
  loading: boolean;
}

export const mkt = new MarketStore();
// The dev build (npm run dev, never a release) hands the store to the page, for screenshots of states
// warframe.market can't be asked for from a plain browser.
if (import.meta.env?.DEV && typeof window !== "undefined") (window as unknown as { __mkt: MarketStore }).__mkt = mkt;

/**
 * warframe.market's own thumbnail for an item the game data has no art for (an arcane newer than
 * the catalog, the Eidolon Lens Blueprint): what Thumb, Art and ModCard fall back to. Null until
 * the item list has loaded, or when the market doesn't list it.
 */
export function marketThumb(name: string | null | undefined): string | null {
  return name ? (mkt.index.byName.get(name.toLowerCase())?.thumb ?? null) : null;
}
