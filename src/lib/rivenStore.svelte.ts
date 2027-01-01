// warframe.market's riven data: weapon and stat names (cached for a day on the Rust side; also
// read for a riven trade that needs them, core/rivenLists.ts) and riven auctions, cached a few
// minutes per search so opening a card twice doesn't refetch.
import { market, onSearchWait, PLATFORM_LABEL, saved as disk, settingsNotRead, type Platform } from "./backend";
import { unreadAuctionWords } from "./core/bulk";
import type { RivenModel } from "./core/rivenModel";
import { waitWords } from "./core/marketWait";
import { mayAskFromWindow } from "./proxy.svelte";
import { RivenListsTries, RivenListsWait, rivenListsUsable } from "./core/rivenLists";
import { untrack } from "svelte";
import { packListed, packPrices, startingFor, isAuctionOf, mayBeAuctionOf, sameRiven, myAuctionsList, parseMyAuctions, parseWeeklyRivens, readSavedPrices, tradeUrl, withSaved, type AuctionItem, type MyAuction, type RivenAuction, type RivenMeta, type RivenTrade, type SavedRivenPrices } from "./core/rivens";
import { errorText } from "./core/errorText";
import { fresh } from "./core/fresh";
import { contractLimitShort, rivenShort } from "./core/tradeRules";

const TTL = 10 * 60_000;
/** Why a read of your auctions told nothing though it was answered. */
const NOT_A_LIST = "warframe.market's answer wasn't a list of auctions";
/** A search answered after a platform switch: the old platform's listings, not given back. */
const SWITCHED = "The platform changed while warframe.market was being searched: search again";
/** Why Sell, a new buyout or a Take down sends nothing while a sign-in, sign-out or platform switch is under way. */
const CHANGING = "The warframe.market account or platform is being changed, so nothing was sent. Try again in a moment.";
/** How often the pages read your riven auctions at most (`refreshMine`). */
export const MINE_EVERY_MS = 5 * 60_000;
/** After a failed read, how long until the pages try again. */
const MINE_RETRY_MS = 60_000;
/** How old a read of your auctions putting one up may go by (as the pages read them before). */
const SELL_FRESH_MS = 30_000;

class Rivens {
  meta = $state.raw<RivenMeta | null>(null);
  metaError = $state<string | null>(null);
  results = $state.raw<Record<string, { at: number; auctions: RivenAuction[] } | { at: number; error: string }>>({});
  private loading: Promise<RivenMeta | null> | null = null;

  /**
   * While a search, or a riven being put up, waits for warframe.market's contract budget (10 a
   * minute, kept in market.rs): when the queued one goes (unix ms). Requests wait their turn; none
   * is dropped. Null otherwise.
   */
  searchWait = $state<number | null>(null);
  private waitDone: ReturnType<typeof setTimeout> | undefined;
  private waitListener: Promise<() => void> | null = null;
  /** Hears from the Rust side when a riven request (a search, or putting one up) waits its turn. */
  private listenForWaits() {
    this.waitListener ??= onSearchWait((until) => this.waiting(until)).catch(() => () => {});
  }
  /** A search queued until `until`: shown until then, or a later one's time. */
  waiting(until: number) {
    if (this.searchWait != null && this.searchWait > until) return;
    this.searchWait = until;
    clearTimeout(this.waitDone);
    this.waitDone = setTimeout(() => (this.searchWait = null), Math.max(0, until - Date.now()) + 500);
  }

  /**
   * warframe.market's riven lists (weapons and stats), signed out, for the pages: read once and
   * kept for the run, whatever came back; a read already out is shared. One that failed is shown
   * (`metaError`), and the next is sent only once the wait after it is over (core/rivenLists.ts,
   * RivenListsWait: a minute, growing to ten while the failures go on); a call inside the wait
   * sends nothing and gets what a failed read gives (null, `metaError` set). `now`: the player
   * asked to try again (Rivens' Try now), so the wait is skipped. The Rust side answers from its
   * copy while that is under a day old. Asked for by Orders, Rivens and Builds, and a riven cycle
   * shown. Usable lists a riven trade's read brought (`loadMetaForTrades`) are kept here too.
   */
  async loadMeta(now = false): Promise<RivenMeta | null> {
    if (this.meta) return this.meta;
    if (this.loading) return this.loading;
    if (!now && this.listsWait.holds(this.clock())) {
      // A wait a riven trade's failed read started shows on the pages only once a page asks.
      untrack(() => {
        if (this.metaError == null) this.metaError = this.listsWait.reason ?? "no answer";
      });
      return null;
    }
    this.pageReadOut = true;
    this.loading = market
      .rivenMeta()
      .then((m) => {
        this.pageReadOut = false;
        this.listsWait.worked();
        if (!rivenListsUsable(this.meta)) this.meta = m;
        this.metaError = null;
        return this.meta;
      })
      .catch((e) => {
        this.pageReadOut = false;
        const why = errorText(e);
        this.listsWait.failed(why, this.clock());
        this.metaError = why;
        this.loading = null;
        return null;
      });
    return this.loading;
  }
  /** The wait after a failed read of the lists, kept for every page's call (core/rivenLists.ts). */
  private listsWait = new RivenListsWait();
  /** The time the wait goes by (unix ms); replaced in tests. */
  clock = () => Date.now();
  /** Whether a page's read of the lists (`loading`) is out. */
  private pageReadOut = false;
  /** Why the last read of the lists for riven trades brought no usable lists; null after one that did. */
  metaFailure: string | null = null;

  /**
   * One read of the lists for riven trades: a page's read that is out, shared, or else one of its
   * own through the same call. It answers only usable lists (with weapons), never what is kept, and
   * keeps usable lists for the pages when they have no usable ones; a failure, or lists with no weapon, are
   * not kept and not shown on the pages, only told by `metaFailure`. Its own read is not held by the
   * pages' wait (the trade keeps its own tries), but its failure starts or grows that wait, and its
   * answer ends it.
   */
  private async readForTrades(): Promise<RivenMeta | null> {
    const fail = (why: string) => {
      this.metaFailure = why;
      return null;
    };
    const noWeapon = "warframe.market's riven list came back with no weapon MyOrbiter can read";
    if (this.pageReadOut && this.loading) {
      const m = await this.loading;
      if (!rivenListsUsable(m)) return fail(m ? noWeapon : (this.metaError ?? "no answer"));
      this.metaFailure = null;
      return m;
    }
    let m: RivenMeta;
    try {
      m = await market.rivenMeta();
    } catch (e) {
      // Counted in the pages' wait, without showing on them (`metaError` is left as it is).
      const why = errorText(e);
      this.listsWait.failed(why, this.clock());
      return fail(why);
    }
    this.listsWait.worked();
    if (!rivenListsUsable(m)) return fail(noWeapon);
    if (!rivenListsUsable(this.meta)) {
      this.meta = m;
      this.metaError = null;
    }
    this.metaFailure = null;
    return m;
  }

  /** The tries at the lists made for riven trades in this run (core/rivenLists.ts). */
  private tradeTries = new RivenListsTries();
  /**
   * The lists for riven trades that are due while there are no usable ones (`keys`: the trades'
   * keys, core/rivenLists.ts): one read (`readForTrades`), when a try may go now. `try`: its number
   * for these trades, out of RIVEN_LISTS_TRIES; `done`: the lists if usable ones came, and whether
   * any of these trades has a try left. Null when usable lists are here already, or no try may go
   * now: one is out, the gap after a failed one isn't over, or every one of these trades has had
   * its tries.
   */
  loadMetaForTrades(keys: string[], now = Date.now()): { try: number; done: Promise<{ meta: RivenMeta | null; again: boolean }> } | null {
    if (rivenListsUsable(this.meta)) return null;
    const n = this.tradeTries.take(keys, now);
    if (n == null) return null;
    const done = this.readForTrades().then((m) => {
      this.tradeTries.done(m != null, Date.now());
      return { meta: m, again: m == null && this.tradeTries.left(keys) };
    });
    return { try: n, done };
  }

  static key(weapon: string, positive: string[], negative: string | null) {
    return `${weapon}|${[...positive].sort().join(",")}|${negative ?? ""}`;
  }

  /**
   * Moved by each platform switch (`platformChanged`): a search sent before it is the old
   * platform's, so its answer is neither kept nor given back.
   */
  private searchGen = 0;
  /**
   * The platform in use (`platformChanged`). Rivens sold in game are read from the game's log on
   * this PC, so their auctions are PC's: on any other platform none is read or closed for them.
   */
  private platform: Platform = "pc";
  async search(weapon: string, positive: string[], negative: string | null, maxAge = TTL): Promise<RivenAuction[]> {
    const key = Rivens.key(weapon, positive, negative);
    const hit = this.results[key];
    // Results are reused for a while; a failure isn't, so "Try again" really tries again.
    if (hit && !("error" in hit) && fresh(hit.at, maxAge)) return hit.auctions;
    this.listenForWaits();
    const gen = this.searchGen;
    let auctions: RivenAuction[];
    try {
      auctions = await market.rivenAuctions(weapon, positive, negative);
    } catch (e) {
      if (gen === this.searchGen) this.keep(key, { at: Date.now(), error: String(e) });
      throw e;
    }
    if (gen !== this.searchGen) throw new Error(SWITCHED);
    this.keep(key, { at: Date.now(), auctions });
    return auctions;
  }
  /**
   * When the listings a search answers with were read (unix ms): the time of the answer kept for
   * it, which may be up to the cache's life (10 minutes) before the search was asked. Null when
   * nothing is kept.
   */
  searchedAt(weapon: string, positive: string[], negative: string | null): number | null {
    const hit = this.results[Rivens.key(weapon, positive, negative)];
    return hit && !("error" in hit) ? hit.at : null;
  }
  /**
   * The market's platform changed (marketStore.switchPlatform): every search answer kept was the old
   * platform's, and so was the list of your auctions. Searches still out are dropped when they
   * answer (`searchGen`), and so are reads of your auctions (`forgetMine`).
   */
  platformChanged(to: Platform = this.platform) {
    this.platform = to;
    this.searchGen++;
    this.results = {};
    this.forgetMine();
  }

  // ------------------------------------------------------------ the price model

  /** MyOrbiter's riven price model (core/rivenModel.ts), loaded when the Rivens page first wants it. */
  model = $state.raw<RivenModel | null>(null);
  private modelLoad: Promise<void> | null = null;
  loadModel() {
    this.modelLoad ??= import("./data/riven-model.json")
      .then((m) => {
        this.model = (m.default ?? m) as unknown as RivenModel;
      })
      .catch(() => {
        this.modelLoad = null;
      });
    return this.modelLoad;
  }

  // ------------------------------------------------------------ price checks kept between runs

  /** Your rivens' last price checks, read once per platform (see SavedRivenPrices). */
  saved = $state.raw<SavedRivenPrices | null>(null);
  private savedRead: { platform: string; done: Promise<SavedRivenPrices> } | null = null;
  async loadSaved(platform: string): Promise<SavedRivenPrices> {
    if (this.savedRead?.platform !== platform) {
      this.savedRead = {
        platform,
        done: disk
          .read("riven-prices")
          .then((raw) => (this.saved = readSavedPrices(raw, platform))),
      };
    }
    return this.savedRead.done;
  }
  /** Keeps a check of one of your rivens; written to disk a moment later, once for a run of them. */
  remember(platform: string, id: string, key: string, similar: RivenAuction[], weapon: string, listed: RivenAuction[] | undefined, at = Date.now()) {
    // Kept per platform: a check made after switching isn't filed under the old one.
    if (this.saved?.platform !== platform) return void this.loadSaved(platform);
    // Kept with when its listings were read (`at`), not when it was asked for (a search answered from the cache).
    this.saved = withSaved(this.saved, at, { id, key, prices: packPrices(similar) }, listed ? { slug: weapon, listed: packListed(listed) } : undefined);
    clearTimeout(this.writeSoon);
    this.writeSoon = setTimeout(() => void disk.write("riven-prices", this.saved).catch(() => {}), 3000);
  }
  private writeSoon: ReturnType<typeof setTimeout> | undefined;

  // ------------------------------------------------------------ last week's trades in game

  /** DE's weekly riven trade figures for your platform (see core/rivens.ts, RivenTrade). */
  trades = $state.raw<RivenTrade[] | null>(null);
  /** The week the figures cover ("19–25 Oct"): the seven days before the Monday they were published. */
  tradesWeek = $state<string | null>(null);
  tradesError = $state<string | null>(null);
  private tradesFor: { platform: string; at: number } | null = null;
  /** The platform `trades` are for. */
  private tradesPlatform: string | null = null;
  /**
   * Whether the window may make this read itself (proxy.svelte.ts, `windowMayAsk`): the read goes
   * through neither the agent nor the sockets, so a proxy set that can't be used stops it here.
   */
  tradesMayAsk: () => Promise<boolean> = mayAskFromWindow;
  /**
   * Read once per platform, and again after six hours: the file changes on Mondays. Not made while
   * a proxy is set that can't be used: what was read before stays, the next visit asks again,
   * and nothing is said here (Home gives the reason).
   */
  async loadTrades(platform: string) {
    if (this.tradesFor?.platform === platform && Date.now() - this.tradesFor.at < 6 * 3600_000) return;
    this.tradesFor = { platform, at: Date.now() };
    // Last read's figures show at once (they change once a week), until this read comes in.
    if (this.tradesPlatform !== platform) {
      const k = (await disk.read("riven-trades")) as { platform?: string; at?: number; week?: string | null; trades?: RivenTrade[] } | null;
      const kept = k?.platform === platform && typeof k.at === "number" && Date.now() - k.at < 8 * 86_400_000 && Array.isArray(k.trades);
      if (this.tradesFor?.platform === platform) {
        this.trades = kept ? k!.trades! : null;
        this.tradesWeek = kept ? (k!.week ?? null) : null;
        this.tradesPlatform = platform;
      }
    }
    if (!(await this.tradesMayAsk())) {
      if (this.tradesFor?.platform === platform) this.tradesFor = null;
      return;
    }
    try {
      const res = await fetch(tradeUrl(platform), { cache: "no-cache" });
      if (!res.ok) throw new Error(`warframe.com answered ${res.status}`);
      const trades = parseWeeklyRivens(await res.text());
      const published = Date.parse(res.headers.get("last-modified") ?? "");
      const week = Number.isFinite(published) ? weekBefore(published) : null;
      if (this.tradesFor?.platform !== platform) return;
      this.trades = trades;
      this.tradesWeek = week;
      this.tradesPlatform = platform;
      this.tradesError = null;
      void disk.write("riven-trades", { platform, at: Date.now(), week, trades }).catch(() => {});
    } catch (e) {
      // Tried again on the next visit to the page rather than in six hours.
      this.tradesFor = null;
      this.tradesError = errorText(e);
    }
  }

  // ------------------------------------------------------------ your auctions

  /** Your riven auctions on warframe.market (signed in), from the last read. */
  mine = $state.raw<MyAuction[]>([]);
  mineAt = $state<number | null>(null);
  /**
   * When the read kept as `mine` was sent (unix ms), if its answer was a list of auctions; null
   * otherwise. A riven sold in game goes by this time, never by when the answer came back.
   */
  mineSentAt: number | null = null;
  mineError = $state<string | null>(null);
  /** Why the last `readNow` gave nothing: its read failed, its answer wasn't a list, the account or platform changed, or the platform isn't PC. */
  nowError: string | null = null;
  /** When the pages last asked for your auctions (`refreshMine`), and for whose. */
  private mineAsked: { at: number; who: string } | null = null;
  /**
   * The pages' read of your auctions (Orders, Rivens, while one of them is on screen): at most once
   * every 5 minutes for the same account and platform (`who`); another one reads at once, and a
   * read that failed is tried again after a minute. Putting one up, repricing or closing one reads
   * them again at once (`loadMine`).
   */
  async refreshMine(who: string, now = Date.now()) {
    const last = this.mineAsked;
    if (last && last.who === who && fresh(last.at, MINE_EVERY_MS, now)) return;
    // Another account or platform: the list read before is not its own.
    if (last && last.who !== who) this.forgetMine();
    const asked = (this.mineAsked = { at: now, who });
    const ok = await this.loadMine();
    if (!ok && this.mineAsked === asked) this.mineAsked = { at: now - MINE_EVERY_MS + MINE_RETRY_MS, who };
  }
  /**
   * A create failed and the read after it did too, or its answer wasn't a list of auctions: it may
   * have been made, so the next Sell reads first. Only a read whose answer was a list clears it.
   */
  private unchecked = false;
  /**
   * Moved each time a create ends, and each time one of Sell's own reads is kept as `mine`. A read
   * sent before that and answered after it is out of date (each request runs on its own thread in
   * the app, so answers can come back in any order): its list could lack an auction just made,
   * which would let that riven be sent again. Such an answer changes neither the list nor its time.
   * A create that ends also makes the list not fresh (`mineAt` null) until a read is kept, so if
   * the look after it is the answer dropped, the next Sell reads first.
   */
  private epoch = 0;
  /**
   * Reads your auctions: the list, or null if the read failed. Kept as `mine` unless the answer is
   * out of date (`epoch`); one of Sell's own reads (`own`) that is kept moves `epoch`, so a page
   * read sent before it and answered after can't put an older list back.
   */
  private async readMine(own: boolean): Promise<MyAuction[] | null> {
    return (await this.readMineAnswer(own))?.list ?? null;
  }
  /**
   * `readMine`, also saying whether the answer was a list at all (`sure`: `myAuctionsList`; one
   * that isn't is still kept as no auctions, as the pages always have).
   */
  private async readMineAnswer(own: boolean): Promise<{ list: MyAuction[]; sure: boolean } | null> {
    const asked = this.epoch;
    const whose = this.whose;
    const sent = Date.now();
    try {
      const raw = await market.myAuctions();
      const list = parseMyAuctions(raw);
      const sure = myAuctionsList(raw) != null;
      if (asked === this.epoch) {
        this.mine = list;
        // An answer that isn't a list says nothing about a create whose check was lost.
        if (sure) this.unchecked = false;
        this.mineAt = Date.now();
        this.mineSentAt = sure ? sent : null;
        this.mineError = sure ? null : NOT_A_LIST;
        if (own) this.epoch++;
      }
      return { list, sure };
    } catch (e) {
      const why = errorText(e);
      // Sell's own read keeps its reason for the message it shows, however late it came back
      // (`ownError`; after an account or platform change Sell says that instead). The page's line
      // shows it only while the account and platform are the ones it was asked for: a late failure
      // for the old ones isn't the new account's.
      if (own) this.ownError = why;
      if (whose === this.whose && (own || asked === this.epoch)) this.mineError = why;
      return null;
    }
  }
  /**
   * Moved each time the list of your auctions stops being anyone's (`forgetMine`: a platform switch,
   * a sign-out, the pages reading for another account). A Sell that began before it sends nothing,
   * and neither does a close for a riven sold in game (`closeIfStill`).
   */
  private whose = 0;
  /**
   * Sign-ins, sign-outs and platform switches under way (`accountChanging`): Sell, a new buyout
   * and a close send nothing meanwhile.
   */
  private changing = $state(0);
  /**
   * Whether one is under way. The new account or platform is known to the market store a moment
   * before it is over, and a read of your auctions asked for in between is dropped: the decision
   * about a riven sold in game (App.svelte) starts only once this is false.
   */
  get moving(): boolean {
    return this.changing > 0;
  }
  /**
   * A sign-in, sign-out or platform switch begins (`true`) or ends (`false`). warframe.market may
   * answer for the new account or platform at any point in between, so the list of your auctions is
   * forgotten at both ends, and Sell, a new buyout and a close refuse while one is under way.
   */
  accountChanging(begins: boolean) {
    this.changing = Math.max(0, this.changing + (begins ? 1 : -1));
    this.forgetMine();
  }
  /**
   * Whether the account and platform are still the ones in use when `whose` was noted, with no
   * change of them under way: only then is a read's answer theirs, and only then does a change go
   * out under their name.
   */
  private unmoved(whose: number): boolean {
    return whose === this.whose && this.changing === 0;
  }
  /** Why Sell's own last read failed, for its message (`mineError` is the page's, and may be dropped). */
  private ownError: string | null = null;
  /**
   * The list of your auctions is no one's now (signed out, or another account or platform): it goes,
   * with its time and the last read's error, and reads still out are dropped when they answer.
   * What makes Sell read first (`unchecked`, `notFound`) and the rivens being sent stay: forgetting
   * them could only let a riven be sent twice.
   */
  forgetMine() {
    this.epoch++;
    this.whose++;
    this.mine = [];
    this.mineAt = null;
    this.mineSentAt = null;
    this.mineError = null;
    this.mineAsked = null;
  }
  /** A create has ended: older reads are out of date, and the list isn't fresh until one is kept. */
  private createEnded() {
    this.epoch++;
    this.mineAt = null;
    this.mineSentAt = null;
  }
  /**
   * Reads your auctions (the pages, a reprice, a close); whether the read worked. An answer that
   * came back out of date is dropped and counts as worked, a failed one too, so nothing tries it
   * again sooner. The list kept is not always the fresher one. After a create has ended, the
   * Sell's own read that follows keeps the fresher list; but a Sell's own read kept meanwhile may
   * have been asked for before a reprice or a close was done, and then the page shows the old
   * price, or the closed auction as open, until the next read.
   */
  async loadMine(): Promise<boolean> {
    const asked = this.epoch;
    const list = await this.readMine(false);
    return list != null || asked !== this.epoch;
  }
  /**
   * At a start whose saved settings couldn't be read, no auction is put up or repriced before the
   * player, told so by the page, goes ahead (unreadAuctionWords): refused, nothing read or sent.
   */
  private unreadHolds(goAhead: boolean) {
    const notRead = settingsNotRead();
    if (notRead && !goAhead) throw new Error(unreadAuctionWords(notRead));
  }
  /** Rivens being put up now: a second Sell for one of them is refused until the first has ended. */
  private sending: AuctionItem[] = [];
  /** Rivens whose create failed and wasn't found by the look after it: their next Sell reads first, however fresh the list. */
  private notFound: AuctionItem[] = [];
  /**
   * Puts a riven up: `buyout` is the price to buy it outright; `starting` the lowest bid taken
   * (the same as the buyout: no bidding, it just sells at that price). `others`: the player's
   * other rivens of its weapon and name (core/rivens.ts, othersLike), so that an auction of one
   * of them isn't taken for this one. `account`: the player's Mastery Rank when known (a riven
   * trades only at 8 or more) and whether the warframe.market account is a patron's (no 50-contract
   * limit), core/tradeRules.ts. `goAhead`: see `unreadHolds`.
   */
  async sell(item: AuctionItem, buyout: number, starting: number, note = "", minRep = 0, others: AuctionItem[] = [], account: { masteryRank?: number | null; patron?: boolean } = {}, goAhead = false) {
    this.unreadHolds(goAhead);
    // Nothing is read or sent for a riven the player's rank can't trade.
    const low = rivenShort(account.masteryRank);
    if (low) throw new Error(`Not put up: ${low}.`);
    // One Sell at a time per riven, whatever the page does (a form cancelled and opened again
    // while the first create is out): until the first has ended (made, failed, or failed and
    // looked for), a second one can't tell whether the first was made. Marked before anything is
    // awaited, so two calls in a row can't both pass.
    if (this.sending.some((s) => sameRiven(s, item))) throw new Error("This riven is still being put up: wait for it to finish.");
    this.sending.push(item);
    // A create waits in the same queue as searches; the form says so while it does (`searchWait`).
    this.listenForWaits();
    try {
      await this.put(item, buyout, starting, note, minRep, others, account.patron === true);
    } finally {
      const at = this.sending.indexOf(item);
      if (at >= 0) this.sending.splice(at, 1);
    }
  }
  private async put(item: AuctionItem, buyout: number, starting: number, note: string, minRep: number, others: AuctionItem[], patron: boolean) {
    // What you have up already, read first if it hasn't been, or not in the last half minute (the
    // pages read it only every few minutes): without it, one that timed out but was made can't be
    // told from one that wasn't, and sending again would put the riven up twice; with an old list,
    // one put up meanwhile on the site could be taken for this one.
    // When that read fails nothing is sent: an earlier create may have been made, and the list
    // can't say. The same, however fresh the list, after a create whose check failed
    // (`unchecked`), and for a riven whose create failed and wasn't found (`notFound`): the site
    // may have made it after that look.
    // What this Sell goes by is its own read's answer, even when that answer came back too late to
    // be kept as `mine` (another Sell's create ended meanwhile).
    // An answer that wasn't a list of auctions (`mineSentAt` null) says nothing about what is up:
    // it is never gone by, however fresh, and one to Sell's own read sends nothing.
    const retry = this.notFound.some((s) => sameRiven(s, item));
    // The account and platform this Sell goes by: if they change before the create, nothing is sent.
    const whose = this.whose;
    const moved = () => new Error("The warframe.market account or platform changed while this riven was being checked, so nothing was sent. Try again.");
    if (this.changing > 0) throw new Error(CHANGING);
    let list = this.mine;
    if (retry || this.unchecked || this.mineAt == null || this.mineSentAt == null || !fresh(this.mineAt, SELL_FRESH_MS)) {
      this.ownError = null;
      const read = await this.readMineAnswer(true);
      if (whose !== this.whose) throw moved();
      if (!read) {
        // The read's own reason: where the site asked to wait or the sign-in ended, a moment won't do.
        const why = (this.ownError ? waitWords(this.ownError) : "").replace(/[.\s]+$/, "").replace(/^[A-Z](?=[a-z'])/, (c) => c.toLowerCase());
        throw new Error(`MyOrbiter could not check the auctions already up on warframe.market, so nothing was sent${why ? `: ${why}.` : ". Try again in a moment."}`);
      }
      if (!read.sure) throw new Error(`MyOrbiter could not check the auctions already up on warframe.market, so nothing was sent: ${NOT_A_LIST}. Try again in a moment.`);
      // Cleared only by this Sell's own read, not by a page's read that may have begun earlier.
      if (retry) this.notFound = this.notFound.filter((s) => !sameRiven(s, item));
      list = read.list;
    }
    // Already up (put up on the site since the page last read your auctions): not a second time.
    // The same match as the page's "up for sale" mark (core/rivens.ts, auctionOf): weapon and
    // name, unless the auction is exactly another of your rivens of that name and not this one.
    if (list.some((a) => !a.closed && mayBeAuctionOf(a, item, others))) throw new Error("This riven is already up on warframe.market: reprice or close that auction instead");
    // warframe.market's 50 contracts at once ("Only patrons can have more than 50 auctions."), from
    // the same fresh list. It holds rivens only, so other contracts up aren't counted.
    const full = contractLimitShort(list.filter((a) => !a.closed).length, patron);
    if (full) throw new Error(`Not put up: ${full}.`);
    const before = new Set(list.map((a) => a.id));
    // Checked last thing before the create: a switch that landed after the read refuses.
    if (whose !== this.whose) throw moved();
    try {
      await market.createAuction({ starting_price: starting, buyout_price: buyout, minimal_reputation: minRep, private: false, note, item });
    } catch (e) {
      // Ended: a read sent before now and answered later is out of date (`epoch`).
      this.createEnded();
      // No answer in time doesn't mean it wasn't made: look before letting you send it again.
      // If that look fails too, the next Sell reads first (and sends nothing if that fails).
      // A look whose answer wasn't a list counts as a failed one.
      const look = await this.readMineAnswer(true);
      this.unchecked = !look?.sure;
      // The look tells only for the account and platform the create went out on. After a change of
      // either, or during one, it may have read the other one's auctions: one of this riven there
      // isn't this create's, so the create's own reason is given.
      // Only this riven counts: another one for the same weapon, put up meanwhile, doesn't.
      if (this.unmoved(whose) && look?.sure && look.list.some((a) => !before.has(a.id) && !a.closed && isAuctionOf(a, item))) return;
      // Not found: it may still be made after this look, so this riven's next Sell reads first.
      if (!this.notFound.some((s) => sameRiven(s, item))) this.notFound.push(item);
      throw e;
    }
    this.createEnded();
    // The create worked; if the read after it fails, the next Sell reads first (the list lacks this auction).
    this.unchecked = !(await this.readMineAnswer(true))?.sure;
  }
  /**
   * A new buyout for one of your auctions. It stays what it was: one with no bidding (starting at
   * the buyout) keeps starting at the new buyout; one taking bids keeps its starting bid unless the
   * buyout goes under it. Everything else goes back as it was read: the minimum reputation, the
   * note and `private`. `goAhead`: see `unreadHolds`. Nothing is sent while a sign-in, sign-out or
   * platform switch is under way: the auction may be one of the account or platform before it, and
   * the change would go out under the new one's name.
   */
  async reprice(a: MyAuction, buyout: number, goAhead = false) {
    this.unreadHolds(goAhead);
    if (this.changing > 0) throw new Error(CHANGING);
    const starting = startingFor(a, buyout);
    await market.updateAuction(a.id, { starting_price: starting, buyout_price: buyout, minimal_reputation: a.minRep, private: a.private, note: a.note });
    await this.loadMine();
  }
  /** Takes one of your auctions down. As with a new buyout, nothing is sent while the account or platform is being changed. */
  async close(a: MyAuction) {
    if (this.changing > 0) throw new Error(CHANGING);
    await market.closeAuction(a.id);
    await this.loadMine();
  }
  /**
   * Reads your auctions now, for a decision that can't go by an older list (a riven sold in game):
   * that read's own answer, or null if it failed or wasn't a list of auctions (then `nowError` says
   * which). Null too when a sign-in, sign-out or platform switch began or ended before it answered,
   * or is under way: a read names the platform in use when it goes, so its list may be the new
   * one's, and an auction there for the same riven would be taken for the one sold. Null for the
   * same reason, with nothing read, while the platform in use isn't PC (`platform`). Kept as `mine`
   * as any read is (`readMine`).
   */
  async readNow(): Promise<MyAuction[] | null> {
    if (this.platform !== "pc") {
      this.nowError = `the platform in use is ${PLATFORM_LABEL[this.platform]}, and a riven sold in game is PC's`;
      return null;
    }
    const whose = this.whose;
    const r = await this.readMineAnswer(false);
    if (!this.unmoved(whose)) {
      this.nowError = "the warframe.market account or platform changed while they were being read";
      return null;
    }
    this.nowError = !r ? (this.mineError ?? "no answer") : r.sure ? null : NOT_A_LIST;
    return r?.sure ? r.list : null;
  }
  /**
   * Closes auction `id` for a riven sold in game, only if a read made now still has it open and
   * `still` (core/rivenSold.ts, stillToClose) still finds it on that read. "closed": closed now,
   * or found closed already by a read after a close that failed; "gone": not open any more, so
   * nothing was sent; "changed": open but no longer the riven sold, nothing sent; "unread": the
   * read failed, or its answer wasn't a list of auctions, nothing sent. A close that fails and is
   * still open after it throws its reason. "gone" and "closed" come only from answers that were lists.
   * The read, the close and the look after a failed close stay with the account and platform the
   * call began on. A read answered after a sign-in, sign-out or platform switch began or ended, or
   * while one is under way, is "unread": its list may be the other one's, and the close would go
   * out under the new one's name. A look answered so says nothing of the auction, so the failed
   * close throws its reason. While the platform in use isn't PC (`platform`) it is "unread" too, with
   * nothing read: the auction is PC's, and another platform's list can't tell whether it is open. A
   * change of account that ended before the call isn't seen here: for an auction chosen from the
   * list of the account before it, "gone" says only that the one in use now doesn't have it open.
   */
  async closeIfStill(id: string, still: (auctions: MyAuction[]) => MyAuction | null): Promise<"closed" | "gone" | "changed" | "unread"> {
    if (this.platform !== "pc") return "unread";
    const whose = this.whose;
    const read = await this.readMineAnswer(false);
    if (!this.unmoved(whose)) return "unread";
    if (!read?.sure) return "unread";
    const list = read.list;
    if (!list.some((a) => a.id === id && !a.closed)) return "gone";
    const a = still(list);
    if (!a || a.id !== id) return "changed";
    try {
      await market.closeAuction(id);
    } catch (e) {
      // No answer in time doesn't mean it wasn't closed: a read that no longer has it open says so.
      const look = await this.readMineAnswer(false);
      // Another account's or platform's list never has this auction: that doesn't make it closed.
      if (this.unmoved(whose) && look?.sure && !look.list.some((x) => x.id === id && !x.closed)) return "closed";
      throw e;
    }
    await this.loadMine();
    return "closed";
  }

  /** Stores a result; ones older than three times the cache life go, so hours of browsing don't pile up. */
  private keep(key: string, entry: { at: number; auctions: RivenAuction[] } | { at: number; error: string }) {
    const old = entry.at - 3 * TTL;
    const next: typeof this.results = {};
    for (const [k, v] of Object.entries(this.results)) if (v.at >= old) next[k] = v;
    next[key] = entry;
    this.results = next;
  }
}

/** "19–25 Oct": the seven days before a Monday the weekly figures came out (UTC). */
export function weekBefore(publishedMs: number): string {
  const day = 86_400_000;
  const monday = Math.floor(publishedMs / day) * day;
  const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const from = monday - 7 * day;
  const to = monday - day;
  const a = fmt(from);
  const b = fmt(to);
  return a.split(" ")[1] === b.split(" ")[1] ? `${a.split(" ")[0]}–${b}` : `${a} – ${b}`;
}

export const rivens = new Rivens();
