// Talks to the Rust side inside Tauri; in a plain browser (`npm run dev`) it falls back to
// public/dev-bundle.json and localStorage so the UI can be worked on without a build.

import { deferredUntil, waitWords } from "./core/marketWait";
import { approvedOf } from "./core/approved";
import { SECTION_NAMES } from "./pages";
import { changesOf, type ChangeLog } from "./core/drift";
import type { RelicMarket } from "./core/model";
import type { BaroRate } from "./core/traders";
import type { LoggedScreen, RelicRun } from "./core/relicRuns";
import { emptyDropLog, type DropLog } from "./core/drops";
import { emptyReadCounts, type ReadCounts } from "./core/readKinds";
import { defaultSellChoices, type SellChoices } from "./core/spares";
import { defaultBulkRules, type BulkRules } from "./core/bulk";
import { defaultMinByCategory, defaultSparesRules, minByCategoryOf, minimumFor, sparesSettingsOf, toStored, type MinByCategory, type SparesRules } from "./core/sparesRules";
import type { BuyAlert } from "./core/deals";
import { normalizeRule, type FissureRule } from "./core/timers";
import { rivenAuctionsIn, type RivenAuction, type RivenMeta, type RivenRaw, type RivenSnap } from "./core/rivens";
import { rivenSoldOf, type RivenSold } from "./core/rivenSold";
import { soldOutOf, type SoldOut } from "./core/soldOut";
import type { ImprintRaw } from "./core/imprints";
import type { RecentTrades } from "./core/recentTrades";
import { salesOf, tradesOf } from "./core/saleLog";
import { gameStateOf, gearOf, noticesOf, relicRunsOf, rivenWatchOf, rivensOf, valueHistoryOf } from "./core/savedGame";
import type { GearCopy } from "./core/notNeeded";
import { NEWEST } from "./whatsNew";
import { DEFAULT_HIDE_MINUTES, hideMinutesOf, type HiddenForWhisper } from "./core/lastCopy";
import { defaultHideUnder, hideUnderOf, type HideUnderSettings } from "./core/hideUnder";
import { isStandIn, STAND_IN_KEY, EMPTY_CHANNEL_KEY, DAMAGED_SETTINGS_KEY, DAMAGED_SETTINGS_NAME, standInKeepsData, standInLoadError, standInSignedIn, standInStatus, type StandIn } from "./core/standIn";
import type { Invasion } from "./core/invasions";
import type { SaveTrouble } from "./core/gettingIn";
import { everyOf, lastCheckOf } from "./core/schedule";
import { choiceFromHome, fissureChoiceOf, type FissureChoice, type SyndicateMission } from "./core/board";
import type { RecipeData } from "./core/buildPlan";
import type { WorldAlert } from "./core/worldNeeds";
import type { RelicData } from "./core/relicData";
import { marketItemsOf, recipeDataOf, relicDataOf, rivenMetaOf } from "./core/shapes";
import { baroOf, stockOf } from "./core/live";
import type { Archimedea, Bundle, Calendar1999, CatalogPart, CollectionPart, DarvoDeal, Descendia, DuviriCycle, Fissure, Live, MissionState, Nightwave, SortieLike, SteelPath, VaultTraderItem, WorldEvent } from "./core/types";
import { defaultPickWeights, type PickWeights } from "./core/pick";
import type { Notice } from "./notices";
import { DEFAULT_BUILDS_MAX_AGE_DAYS, sanitizeBuilds, sanitizeMaxAgeDays, type Build } from "./core/builds/types";
import { timing, type TimingEnv } from "./timing";
import { defaultUpdates, newInstallUpdates, sanitizeUpdates, type Channel, type Install, type UpdateSettings } from "./core/updates";
import type { NoxAnswer, NoxFetcher, NoxListing, NoxPage } from "./core/builds/noxsframe";
import { meterMemoryOf } from "./core/meterMemory";
import { cleanMessage, cleanName } from "./core/untrusted";


/** warframe.market's platforms: whose market MyOrbiter reads and lists on. */
export type Platform = "pc" | "xbox" | "ps4" | "switch" | "mobile";
export const PLATFORM_LABEL: Record<Platform, string> = { pc: "PC", xbox: "Xbox", ps4: "PlayStation", switch: "Nintendo Switch", mobile: "iOS / Android" };

export interface MarketSettings {
  /** Your platform. Anything but PC has no inventory: TennoScope only reads Warframe on a PC. */
  platform: Platform;
  /** Reprice automatically on a timer: check, and send the new prices (Auto-match). */
  auto: boolean;
  /** Check prices on the timer without sending them: Orders shows what each listing would change to. */
  autoCheck: boolean;
  /** Minutes between automatic passes: one of `EVERY_CHOICES` (core/schedule.ts). */
  every: number;
  /** When the last timed check ran (or a Reprice pressed), kept so a long interval holds across restarts (core/schedule.ts). */
  lastCheck?: number | null;
  /** Never below this share of the item's daily market price. */
  minShare: number;
  /** Per listing (see listingKey): your own floor, and whether it is left alone. */
  floors: Record<string, number>;
  paused: Record<string, boolean>;
  /**
   * Per listing (see listingKey): the price you last set or approved (core/approved.ts). Automatic
   * repricing never takes a listing under 70% of it.
   */
  approved: Record<string, number>;
  /**
   * Per listing (see listingKey): when repricing changed its price in the last day (core/drift.ts).
   * Kept, so a restart doesn't reset the cooldown: at most one change an hour and six a day.
   */
  changes: ChangeLog;
  /** The warframe.market status you last chose; MyOrbiter holds it again when it starts. Null: none. */
  presence: Presence | null;
  /**
   * Gone invisible for the rest of the day because your trades ran out: the status to go back to,
   * and when (the daily trade reset, 00:00 UTC). Null: nothing to go back to.
   */
  presenceBack?: { p: Presence; until: number } | null;
  /** How Orders' table is sorted (by name until you click a column). */
  ordersSort?: { key: OrderSortKey; desc: boolean };
  /** Nothing is listed or repriced below this many platinum, unless its category has its own minimum. */
  minPrice: number;
  /**
   * Minimums by Sell spares category, each replacing `minPrice` for things in it (relics, which
   * sell for a few platinum each and go in stacks, have a lower one by default). A category left
   * out uses `minPrice`. See core/sparesRules.ts, minimumFor.
   */
  minByCategory: MinByCategory;
  /**
   * The Relics minimum, written on every save (lightSettings) for an older build reading the same
   * file, which had only this; never read by this build once `minByCategory` is saved.
   */
  minRelicPrice?: number;
  /** Relic prices by refinement from warframe.market's sales, refreshed daily (see RelicMarket). */
  relicPrices: RelicMarket;
  /** What Sell spares lists and keeps, row by row (core/sparesRules.ts). */
  spares: SparesRules;
  /**
   * The six switches Sell spares replaced, for an older build reading the same settings file:
   * written from `spares` on every save (lightSettings), never read by this build.
   */
  bulk?: BulkRules;
  /**
   * Veiled rivens: spare only when on. Relics: spare when they sell for more than a crack is worth,
   * and never one that drops a part you still need, by the test that tags it "need" on Relics
   * (partNeeded, which counts an Ak weapon's second copy). `relicsWorthSelling` is always on:
   * whether relics are listed is the Relics row on Sell spares now.
   */
  sellable: SellChoices;
  /** Things you sold, newest first (the last 2,000). */
  sales: Sale[];
  /** Trades read from the game log mark their listing sold and log the sale on their own (off unless turned on). */
  autoTrades: boolean;
  /** Trades already handled (session|uptime), newest first. */
  tradesSeen: string[];
  /** Trades the sale notification has looked at (session|uptime), newest first: told once, never again after a restart. */
  tradesTold: string[];
  /**
   * Rivens given in a trade, each decided once (core/rivenSold.ts): its auction closed, told with one
   * click to close, put away, or none fitted. Newest first.
   */
  rivenSold: RivenSold[];
  /**
   * Sold clicks from Orders being sent to warframe.market, until it answers (core/soldOut.ts). One
   * found at load was out when MyOrbiter went: App.svelte tells the player once and clears it.
   */
  soldOut?: SoldOut[];
  /**
   * Sold clicks from Orders still waiting out their Undo (core/soldOut.ts, soldWait.svelte.ts),
   * saved about 50 ms after the click. One found at load was waiting when MyOrbiter stopped without leaving (a
   * crash, a kill): App.svelte tells the player once, and clears it.
   */
  soldWaiting?: SoldOut[];
  /** Every trade from the game log, newest first. */
  trades: TradeLogEntry[];
  /** Price alerts: tell me when someone lists one of these at or under my price (Cheap buys). */
  buyAlerts: BuyAlert[];
  /** +rep on warframe.market, by trade key: "given" once the partner has your +rep, "skipped" for Not now. */
  rep: Record<string, "given" | "skipped">;
  /** The message that goes with +rep (warframe.market's reputation is a positive review). */
  repText: string;
  /** Give each trade partner +rep on warframe.market by itself, with repText, once per player (off unless turned on). */
  autoRep: boolean;
  /**
   * When a private chat opens in game, hide listings down to their last copy so a second buyer doesn't
   * find one already promised; each comes back after `minutes`, and only if an inventory read
   * newer than its hide still has the copy (core/lastCopy.ts). `hidden`: the ones MyOrbiter hid,
   * and when; one shown or hidden by hand leaves it.
   */
  /** optIn, not the first version's `on`: that one was on for everyone, and hid nearly every listing on any whisper. */
  lastCopy: { optIn: boolean; minutes: number; hidden: HiddenForWhisper[] };
  /**
   * Orders' Hide under a price (core/hideUnder.ts): the figure last typed (none in a file from
   * before), and the listings that press hid, so one press shows those again, across a restart.
   */
  hideUnder: HideUnderSettings;
}

export type OrderSortKey = "name" | "qty" | "price" | "total" | "cheapest" | "change";
const ORDER_SORT_KEYS: OrderSortKey[] = ["name", "qty", "price", "total", "cheapest", "change"];
/** A saved Orders sort, if it's one the table knows. */
function ordersSortOf(v: unknown): { key: OrderSortKey; desc: boolean } | undefined {
  const o = v as { key?: unknown; desc?: unknown } | null;
  return o && typeof o === "object" && ORDER_SORT_KEYS.includes(o.key as OrderSortKey) && typeof o.desc === "boolean" ? { key: o.key as OrderSortKey, desc: o.desc } : undefined;
}
/** A saved "back to this status at the reset", if it's whole: a status MyOrbiter knows and a time. */
function presenceBackOf(v: unknown): { p: Presence; until: number } | null {
  const o = v as { p?: unknown; until?: unknown } | null;
  return o && typeof o === "object" && (o.p === "invisible" || o.p === "online" || o.p === "ingame") && typeof o.until === "number" && Number.isFinite(o.until) ? { p: o.p, until: o.until } : null;
}

export const defaultMarketSettings = (): MarketSettings => ({ platform: "pc", auto: false, autoCheck: false, every: 5, minShare: 0.5, floors: {}, paused: {}, approved: {}, changes: {}, presence: null, minPrice: 10, minByCategory: defaultMinByCategory(), minRelicPrice: 3, relicPrices: {}, spares: defaultSparesRules(), bulk: defaultBulkRules(), sellable: defaultSellChoices(), sales: [], autoTrades: false, tradesSeen: [], tradesTold: [], rivenSold: [], soldOut: [], trades: [], buyAlerts: [], rep: {}, repText: ":)", autoRep: false, lastCopy: { optIn: false, minutes: DEFAULT_HIDE_MINUTES, hidden: [] }, hideUnder: defaultHideUnder() });

export interface AdviceSettings {
  platPerDucat: number;
  minPlat: number;
  slowBelow: number;
  squad: number;
  maxMissing: number;
  /** What Vosfor from dissolving arcanes is worth: packs toward arcanes you need, or at market prices. */
  vosforLens: "need" | "market";
  /** The ducat rate Baro's stock gave on his last visit, offered beside Your rates (see traders.ts). */
  baroRate?: BaroRate | null;
}

export const defaultAdvice = (): AdviceSettings => ({ platPerDucat: 0.1, minPlat: 5, slowBelow: 1, squad: 1, maxMissing: 2, vosforLens: "need" });

/** What TennoScope's reward cards show, each on or off. */
export interface OverlayShow { mastered: boolean; vault: boolean; set: boolean; plat: boolean; ducats: boolean; pick: boolean }
export interface OverlaySettings {
  /** The fissure reward screen's overlay. */
  reward: boolean;
  /** A riven being cycled: both rolls and which to keep, over the game. */
  riven: boolean;
  /** The riven key ("Ctrl+Shift+R"): pressed in game, TennoScope reads the inventory. Empty: none. */
  rivenKey: string;
  show: OverlayShow;
}
export const defaultOverlay = (): OverlaySettings => ({ reward: true, riven: true, rivenKey: "", show: { mastered: true, vault: true, set: true, plat: true, ducats: true, pick: true } });

export interface Settings {
  advice: AdviceSettings;
  /** How much each thing counts when scoring reward cards. */
  pick: PickWeights;
  /** Switch to Current fissure when the reward screen opens. */
  jumpToPick: boolean;
  /** TennoScope's overlays: which show over the game, and what the reward cards show. */
  overlay: OverlaySettings;
  /** Start TennoScope (in the background) with MyOrbiter and close it with MyOrbiter. */
  /** opaqueOverlay: TennoScope's overlay on a solid background (Windows, when a transparent one is invisible). */
  tennoscope: { launch: boolean; opaqueOverlay: boolean };
  market: MarketSettings;
  dataDir: string;
  /** Custom EE.log location; empty finds it in the Steam libraries. */
  eeLog: string;
  /** Carry on without an inventory until TennoScope has read one (always so on macOS). */
  withoutInventory: boolean;
  /**
   * The first start's question was answered: whether TennoScope may read the game's memory (Full
   * mode) or only the reward screen. Asked once, before TennoScope first starts (FirstRun.svelte);
   * the answer is changed in Settings, TennoScope. An install from before the question counts as
   * asked: it chose on the setup steps.
   */
  fullModeAsked: boolean;
  /**
   * The answer to that question, while it still waits for TennoScope to take it: kept between runs
   * so that an answer given when TennoScope couldn't run (its file missing until a reinstall) is
   * passed on at a later start, and the player isn't asked again. Null once TennoScope reports
   * that mode, once the player chooses a mode again, or once TennoScope wouldn't switch
   * (tennoscopeStore.svelte.ts, `wanted`). Only what the player answered is ever written here.
   */
  fullModeAnswer: TennoscopeAccess | null;
  /**
   * The setup's four steps (SetupWizard.svelte) were gone through or closed. A new install's first
   * start opens them by itself; any other start only from Settings, Run setup again. Settings saved
   * before the setup existed, and a damaged or unreadable file, count as done: nothing new opens
   * for an install that already had MyOrbiter.
   */
  setupDone: boolean;
  /** Home's cards you turned off (Home → Customise): "market", "baro"… */
  homeHidden: string[];
  /** Which fissures Home lists: normal, Steel Path or Void Storms. */
  homeFissures: "normal" | "steel" | "storm";
  /** Home's fissure board: only the fissures your alerts match, of every kind. */
  homeFissuresOnly: boolean;
  /**
   * The column on the right of a wide window: shown or folded, what it shows, in order, and which
   * fissures its Fissures card lists (its own choice, apart from Home's board).
   */
  side: { on: boolean; cards: string[]; fissures: FissureChoice };
  /** Lines under Needs you on Home you dismissed (an alert, an invasion, a Varzia rotation). */
  homeDismissed: string[];
  /** What you get notifications for (the bell in the sidebar). */
  notify: NotifySettings;
  notifyOptions: NotifyOptions;
  /** Pages you took out of the sidebar (Settings → Pages). */
  pagesHidden: string[];
  /** The What's new entry last seen (its date); "" for none yet. */
  newsSeen: string;
  /**
   * Set once the kinds in NOTIFY_OFF were switched off for these settings (or they started with
   * them off): from then on the switches are as the player leaves them (`quietOnce`).
   */
  notifyQuiet: 1;
  /**
   * Which tidy-ups of the sidebar have been applied (1: Planner, Market and Stats out by default,
   * Oct 2026; 2: the four sections of Nov 2026, so an order saved for the old ones is let go).
   */
  simplified: number;
  /**
   * Show details: the sentence under each figure, full page descriptions, the minor table
   * columns. Off: the pages say the essentials and the rest is on hover (lib/view.svelte.ts).
   */
  details: boolean;
  /** Home's Start here card put away (it also goes once every step is done). */
  startDone: boolean;
  /** The player has chosen Home's cards at least once (any choice, every card shown included): "Choose Home's cards" counts as done (core/homeCards.ts). */
  homeChosen: boolean;
  /** Home's chores ticked off by hand: chore → the reset the tick was for (core/chores.ts). */
  chores: Record<string, number>;
  /** The sidebar's order, when you changed it (Settings → Pages): page ids. */
  pageOrder: string[];
  /** The page MyOrbiter opens on: "last" is where you left it. */
  startPage: string;
  tab: string;
  /** The sidebar: true icons only, false with page names, null folds by itself in a narrow window. */
  folded: boolean | null;
  /** The sidebar's sections you closed (their bars fold them): section names. Absent: open. */
  sectionsClosed: string[];
  /** What each meter last showed, oldest first (core/meterMemory.ts): a changed value moves from it. */
  meters: [string, number][];
  /** The Planner's view: relics to crack for sets, or relics worth making radiant. */
  plannerMode: "sets" | "radiant";
  /** Settings layout version, for one-off moves when a default changes. */
  schema: number;
  /** Invasion rewards already announced (invasion id | part), newest first. */
  notifiedInvasions: string[];
  /** What MyOrbiter last learned about your account and has already told you. */
  game: GameState;
  /** Items you starred, by unique name. */
  favourites: string[];
  /** Fissures you want to hear about. */
  fissureRules: FissureRule[];
  /** Rivens you want: a notification when one is listed at or under your price. */
  rivenWatch: RivenWatch[];
  /** Mod and arcane loadouts: pasted, your own, MyOrbiter's suggestions (core/builds). */
  builds: Build[];
  /** Builds older than this many days are hidden (their source's date, else when added); 0: no limit. */
  buildsMaxAgeDays: number;
  /** Read an item's builds from Nox's Frame when its builds are opened (core/builds/noxsframe.ts). */
  buildsFromNox: boolean;
  /** Record timings (Settings › Logs, lib/timing.ts): off unless switched on. */
  recordTimings: boolean;
  /**
   * Settings › Developer options: TennoScope keeps a picture of each reward card title that read
   * poorly, in reward-cards under its data folder, for a week (sent to it with the overlay settings).
   */
  keepCardPictures: boolean;
  /**
   * Settings › Developer options: TennoScope's log keeps its own debug lines too (sent with the
   * overlay settings). Always off when MyOrbiter starts: on for one game session at most.
   */
  detailedLogging: boolean;
  /** Updates: the release channel, a version put off with Later, the last check (core/updates.ts). */
  updates: UpdateSettings;
  /**
   * The name a damaged settings file was moved aside under (`settings.json.broken-<seconds>`, in the
   * settings folder), kept until the banner that says so is dismissed; null otherwise.
   */
  movedAside: string | null;
}

export interface RivenWatch {
  id: string;
  /** warframe.market weapon slug, and its name to show. */
  weapon: string;
  weaponName: string;
  positive: string[];
  negative: string | null;
  maxPrice: number;
}

export interface Sale {
  at: number;
  item: string;
  rank: number | null;
  quantity: number;
  /** Each. */
  platinum: number;
  /**
   * Which variant was sold: a relic's refinement (from the trade's line, or the listing it sold
   * from), or a listing's variant ("atragraph"). Absent: not known, or the item has none.
   */
  subtype?: string;
  /** An Ayatan sculpture's: whether it had stars in, as the listing it sold from says. Absent: not known, or not a sculpture. */
  stars?: boolean;
  /** The daily price (core/dailyPrice.ts) of what was sold, when it sold (recorded within a day or two of the sale), for "vs market". Read with core/market.ts › saleMarket: older versions kept another refinement's or rank's. */
  median?: number;
  /** The rank `median` is for, on a sale of a ranked copy. Absent on older sales: it may be another rank's. */
  medianRank?: number;
  /** The refinement or variant `median` is for, on a sale logged with one. Absent on older sales: it may be the intact relic's or the first variant's. */
  medianSubtype?: string;
  /**
   * The game-log trade this sale is (see tradeKey): set when a trade logged it, or when a trade
   * matched it to a sale you had logged by hand. Absent: logged by hand, not matched yet.
   */
  trade?: string;
  /** The warframe.market order this sale closed (imported from, or matched to, your profile's closed orders). */
  wfm?: string;
  /**
   * A set sale made of parts sold in one trade: the closed orders of those parts on
   * warframe.market (listed one by one there), so importing them doesn't log the parts again.
   */
  wfmParts?: string[];
  /**
   * The listing the trade's marking lowered for this sale: its id, by how many copies, and when
   * (milliseconds). A Sold click on that listing soon after asks first (soldAfterTrade).
   */
  lowered?: { listing: string; count: number; at: number };
  /**
   * Copies of this trade's sale the marking logged but could not mark sold: the listing it tried
   * (null: none was a sure match, or the marking closed it), how many, when (milliseconds), and
   * the refinement the trade's line names (a relic's, when the log gives it). A Sold click on that
   * listing soon after (or, with none, on a listing of that item, rank and refinement) asks
   * whether it is this sale (soldAfterUnmarked).
   * `unclear`: the marking may have gone through all the same (no clear answer from warframe.market,
   * or MyOrbiter stopped before one came): the listing's copies as it was sent (`from`) and when,
   * with the listing it went to (`listing`) when the sale knows none. "That sale" is recorded so
   * too, from its send until a clear answer (core/soldMarks.ts › sendingFor).
   * "That sale" reads the listing again before it sends anything (core/soldMarks.ts ›
   * unclearWent). `pending`: the marking is still on its way in this run; a Sold click asks nothing
   * about it yet, and a record still pending when MyOrbiter starts is told and becomes unclear
   * (core/soldMarks.ts › pendingAtStart).
   */
  unmarked?: { listing: string | null; count: number; at: number; subtype?: string; unclear?: { from: number; at: number; listing?: string }; pending?: true };
}

export interface GameState {
  /** From TennoScope's last report, kept so alerts and figures outlive a TennoScope restart. */
  foundryReady: [string, number][];
  masteryRank: number | null;
  platinum: number | null;
  credits: number | null;
  endo: number | null;
  /** Unveiled rivens from the patched TennoScope's last read. */
  rivens: RivenRaw[] | null;
  /** Imprints from the patched TennoScope's last read (null before one has passed them). */
  imprints: ImprintRaw[] | null;
  /** Each copy of a warframe, weapon or companion from the patched TennoScope's last read (null before one has passed them). */
  gear: GearCopy[] | null;
  /** The warframes fed to the Helminth, by path, from the same read (null before a TennoScope that passes them has). */
  consumedSuits: string[] | null;
  /** Gear you chose to keep though MyOrbiter says you don't need it (item paths). */
  keepGear: string[];
  /** Each riven's rolls as MyOrbiter has seen them (by riven id, oldest first): for before-and-after on a cycle. */
  rivenHistory: Record<string, RivenSnap[]>;
  /** Announced already (newest first, capped). */
  foundryNotified: string[];
  whispersSeen: string[];
  /** warframe.market chats already announced: chat id → its last update then. */
  chatsSeen: Record<string, string>;
  dealsNotified: string[];
  fissuresNotified: string[];
  rivensNotified: string[];
  /** Riven cycles already told about (riven, cycle and roll), so a restart doesn't tell again. */
  cyclesNotified: string[];
  /** Listings for more than you held, already told (order id | quantity listed). */
  shortNotified: string[];
  /** Inventory value over time: one point per inventory read. */
  valueHistory: ValuePoint[];
  /** Every relic reward screen, oldest first: Stats' relic runs. */
  relicRuns: RelicRun[];
  /** Parts that turned up between inventory reads, from anything but a trade (core/drops.ts). */
  drops: DropLog;
  /** How many of each kind of item the last inventory read held, to tell one that lost most or all of a kind (core/readKinds.ts). */
  readCounts: ReadCounts;
  /** The sets your loose parts were saved for at the last read, with how many complete ones you held then: one more is a set done. */
  savingFor: Record<string, { set: string; complete: number }>;
  /** Notifications sent, newest first (the bell in the sidebar). */
  notices: Notice[];
  /** Alerts, Baro visits, Varzia rotations and Circuit weeks already announced. */
  worldNotified: string[];
}
export interface ValuePoint {
  at: number;
  /** Everything tradable at the daily price. */
  worth: number;
  /** Only what trades at least once a day. */
  liquid: number;
  platinum: number | null;
  /** From the patched TennoScope's read, when it gave them. */
  credits?: number | null;
  endo?: number | null;
  /** What you held of each currency and relics in total: ducats, aya, kuva, traces, vosfor, essence, relics. */
  held?: Record<string, number>;
  /**
   * Worked out with warframe.market's item list, the relic tables and the recipes all in. Until then
   * the point is worked out again as they arrive (App.svelte).
   */
  complete?: boolean;
}

/** Every trade the game log showed, sales, purchases and swaps alike. */
export interface TradeLogEntry {
  /** Game session and time in it: the trade's identity. */
  key: string;
  at: number;
  partner: string;
  offered: { name: string; rank: number | null; count: number }[];
  received: { name: string; rank: number | null; count: number }[];
  platOut: number;
  platIn: number;
}
export const defaultGame = (): GameState => ({ foundryReady: [], masteryRank: null, platinum: null, credits: null, endo: null, rivens: null, imprints: null, gear: null, consumedSuits: null, keepGear: [], rivenHistory: {}, foundryNotified: [], whispersSeen: [], chatsSeen: {}, dealsNotified: [], fissuresNotified: [], rivensNotified: [], cyclesNotified: [], shortNotified: [], valueHistory: [], relicRuns: [], drops: emptyDropLog(), readCounts: emptyReadCounts(), savingFor: {}, notices: [], worldNotified: [] });

export interface NotifySettings {
  /** The reward screen opened: which card to take. */
  reward: boolean;
  /** Listing problems: a listing outgrew what you hold, a change refused, the sign-in expired. */
  market: boolean;
  /** A trade in game sold one of your listings (marked sold and logged). */
  sold: boolean;
  /** A set your loose parts were saved for is complete and can be sold. */
  setDone: boolean;
  /** Apply automatically moved listings to the market price. */
  repriced: boolean;
  /** TennoScope couldn't be started or a request to it failed. */
  tennoscope: boolean;
  /** An invasion rewards a part for something you haven't mastered. */
  invasions: boolean;
  /** A foundry build is ready to claim. */
  foundry: boolean;
  /** A private chat opened in game (the log doesn't say who wrote first). */
  whispers: boolean;
  /** A part or arcane you're after is listed well under its usual price. */
  deals: boolean;
  /** A fissure opened that matches one of your fissure alerts. */
  fissures: boolean;
  /** A riven you're watching for is listed at or under your price. */
  rivens: boolean;
  /** A riven you're cycling: which roll to keep. */
  cycle: boolean;
  /** A fissure opens where a relic you hold drops something on your wishlist. */
  wishlist: boolean;
  /** Someone messaged you on warframe.market's own chat (the website, not the game). */
  siteChat: boolean;
  /** An alert rewards something you haven't mastered, or a part toward it. */
  alerts: boolean;
  /** An alert rewards a catalyst, reactor, Forma, Exilus Adapter or Nitain. */
  alertLoot: boolean;
  /** Baro arrives with gear you haven't mastered or mods you don't have. */
  baro: boolean;
  /** Varzia's rotation changes, with primes you haven't mastered or can't build. */
  varzia: boolean;
  /** The Duviri Circuit's weekly picks include something for you. */
  circuit: boolean;
}
/**
 * The kinds that start on: something went wrong (listings, sign-in, TennoScope), someone is waiting
 * for you (a sale, a whisper, a message on the website), the reward screen, and the watches you set
 * up yourself (fissure alerts, riven alerts, a riven you're cycling).
 */
export const NOTIFY_ON = ["market", "sold", "tennoscope", "reward", "whispers", "siteChat", "fissures", "rivens", "cycle"] as const satisfies readonly (keyof NotifySettings)[];
/**
 * The kinds that start off: what MyOrbiter noticed for you, turned on one by one in Settings,
 * Notifications. Settings saved before this list get these switched off once (`quietOnce`).
 */
export const NOTIFY_OFF = ["deals", "repriced", "setDone", "foundry", "wishlist", "invasions", "alerts", "alertLoot", "baro", "varzia", "circuit"] as const satisfies readonly (keyof NotifySettings)[];
export const defaultNotify = (): NotifySettings => ({ reward: true, market: true, sold: true, setDone: false, repriced: false, tennoscope: true, invasions: false, foundry: false, whispers: true, deals: false, fissures: true, rivens: true, cycle: true, wishlist: false, siteChat: true, alerts: false, alertLoot: false, baro: false, varzia: false, circuit: false });
/**
 * The switches as loaded, with NOTIFY_OFF switched off once for settings saved before it (no
 * `notifyQuiet` in them): only switched off, never on, and only that once. Settings that carry
 * `notifyQuiet` at all, whatever its value, had it done, so a kind turned on afterwards stays on.
 * No settings object (a new install, a damaged file): the defaults, which have them off already.
 */
export function quietOnce(notify: NotifySettings, raw: object | null): NotifySettings {
  if (!raw || Object.hasOwn(raw, "notifyQuiet")) return notify;
  const next = { ...notify };
  for (const k of NOTIFY_OFF) next[k] = false;
  return next;
}

/** How notifications reach you, whatever they're about. */
export interface NotifyOptions {
  /** Paused: notifications still go in the history, but nothing pops up. */
  paused: boolean;
  /** Paused until then (ms), for "an hour" or "until tomorrow"; null: not paused for a while. */
  pausedUntil: number | null;
  /** Which of the two that was, so the panel lights its button. */
  pausedHow?: "hour" | "tomorrow" | null;
  /** While you're looking at MyOrbiter: a pop-up in its window (not the reward to take over Current fissure). */
  toasts: boolean;
  /** While you're not: your desktop's notifications. */
  desktop: boolean;
  /** Nothing pops up while you're in a fissure, but the reward to take (not over Current fissure: `onItsPage`). */
  quietInFissure: boolean;
  /** Kinds that only go in the history, never pop up. */
  quiet: string[];
  /** A Discord webhook the chosen kinds also go to, for when you're away from the PC. "" = none. */
  discord: { url: string; kinds: string[] };
}
export const DISCORD_DEFAULT_KINDS = ["rivens", "deals", "fissures", "whispers", "sold"];
export const defaultNotifyOptions = (): NotifyOptions => ({ paused: false, pausedUntil: null, toasts: true, desktop: true, quietInFissure: false, quiet: [], discord: { url: "", kinds: DISCORD_DEFAULT_KINDS } });
/** A Discord webhook address, and nothing else: MyOrbiter only ever posts to one of these. */
export const isDiscordWebhook = (url: string) => /^https:\/\/(?:(?:ptb\.|canary\.)?discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(url.trim());
/**
 * Whether MyOrbiter may post to this Discord address: true once confirmed. A new one is asked about
 * in a window of MyOrbiter's own (not the page); false when the answer was no, or another question
 * is open. Called while the player is there, through `discordAsk`: when the address field is left,
 * by *Send a test to Discord*, and as MyOrbiter starts.
 */
export async function discordConfirm(url: string): Promise<boolean> {
  if (!isDiscordWebhook(url)) return false;
  return inTauri ? invoke<boolean>("discord_confirm", { url: url.trim() }) : true;
}

/**
 * What the Discord address field does with its value: an empty or blank field removes the
 * confirmed address at once (on input, and again when the field changes or is left); a webhook
 * address is asked about when the field is left (its change event, or focus out, which also
 * covers an address taken out and put back unchanged), never while it is typed or pasted; and
 * anything else does neither. Asking about the address already confirmed reads one file and shows
 * no dialog.
 */
export function discordFieldAction(value: string, event: "input" | "change" | "blur"): "forget" | "confirm" | "none" {
  if (value.trim() === "") return "forget";
  return event !== "input" && isDiscordWebhook(value) ? "confirm" : "none";
}

/**
 * The Discord address field emptied, or none saved at start (`discordAtStart`): the confirmed
 * address leaves MyOrbiter's config folder. `field` is the field's value; nothing is removed unless
 * it is empty.
 */
export async function discordForget(field: string): Promise<void> {
  if (field.trim() !== "") return;
  if (inTauri) await invoke("discord_forget", { field });
}

/**
 * Asks about a Discord address (`discordConfirm`) for every caller: the address field, *Send a test
 * to Discord* and the start. `fieldNow` reads the address in the settings when the answer comes
 * back: a yes given after the field was emptied (while the question was open) wrote the file with
 * the field empty, so the file is removed again and the answer is "emptied", not a yes. `io` is
 * there for the tests.
 */
export async function discordAsk(
  url: string,
  fieldNow: () => string,
  io: { confirm: (url: string) => Promise<boolean>; forget: (field: string) => Promise<void> } = { confirm: discordConfirm, forget: discordForget },
): Promise<"yes" | "no" | "emptied"> {
  if (!(await io.confirm(url))) return "no";
  const now = fieldNow();
  if (now.trim() !== "") return "yes";
  await io.forget(now);
  return "emptied";
}

/**
 * The Discord address at start, once the settings are read (`settingsReadWhole`); `fieldNow` reads
 * the address in the settings. An address saved before MyOrbiter asked about them is asked about
 * now (`discordAsk`). None saved (an empty or blank one, as the field treats it): the confirmed
 * address's file, which an older MyOrbiter left when its field was emptied, is removed
 * (`discordForget`, given the saved value, so the app refuses unless it is empty; no file there
 * is no error). Settings that weren't read whole (they
 * couldn't be read, or were damaged) are not "none saved": nothing is asked or removed. `io` is
 * there for the tests.
 */
export async function discordAtStart(
  fieldNow: () => string,
  readWhole: boolean,
  io: { confirm: (url: string) => Promise<boolean>; forget: (field: string) => Promise<void> } = { confirm: discordConfirm, forget: discordForget },
): Promise<"asked" | "forgot" | "none"> {
  if (!readWhole) return "none";
  const url = fieldNow();
  if (url.trim() === "") {
    await io.forget(url);
    return "forgot";
  }
  await discordAsk(url, fieldNow, io);
  return "asked";
}

/** Posts a notification to your Discord webhook. */
export async function discordPost(url: string, content: string): Promise<void> {
  if (!isDiscordWebhook(url)) throw new Error("Not a Discord webhook address");
  if (inTauri) await invoke("discord_post", { url: url.trim(), content });
}

export const defaultSettings = (): Settings => ({
  advice: defaultAdvice(),
  market: defaultMarketSettings(),
  pick: defaultPickWeights(),
  jumpToPick: true,
  overlay: defaultOverlay(),
  tennoscope: { launch: true, opaqueOverlay: false },
  dataDir: "",
  eeLog: "",
  withoutInventory: false,
  fullModeAsked: false,
  fullModeAnswer: null,
  setupDone: false,
  homeHidden: [],
  homeFissures: "normal",
  homeFissuresOnly: false,
  side: { on: true, cards: ["alerts", "fissures", "clocks", "foundry", "bounties"], fissures: choiceFromHome("normal", false) },
  homeDismissed: [],
  notify: defaultNotify(),
  notifyOptions: defaultNotifyOptions(),
  pagesHidden: ["planner", "browse", "stats"],
  newsSeen: NEWEST,
  notifyQuiet: 1,
  simplified: 2,
  details: false,
  chores: {},
  startDone: false,
  homeChosen: false,
  pageOrder: [],
  startPage: "last",
  tab: "home",
  folded: null,
  sectionsClosed: [],
  meters: [],
  plannerMode: "sets",
  schema: 2,
  notifiedInvasions: [],
  game: defaultGame(),
  favourites: [],
  fissureRules: [],
  rivenWatch: [],
  builds: [],
  buildsMaxAgeDays: DEFAULT_BUILDS_MAX_AGE_DAYS,
  buildsFromNox: true,
  recordTimings: false,
  keepCardPictures: false,
  detailedLogging: false,
  updates: defaultUpdates(),
  movedAside: null,
});

/** The name `read_settings` (src-tauri/src/settings.rs) gives a damaged settings file it moved aside, and nothing else. */
const MOVED_ASIDE = /^settings\.json\.broken-\d{1,20}$/;
const movedAsideOf = (v: unknown): string | null => (typeof v === "string" && MOVED_ASIDE.test(v) ? v : null);

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** Set by vite.config.ts: true only on the demo dev server (MYORBITER_DEMO=1), false in a build and in `npm run dev`. */
declare const __MYORBITER_DEMO__: boolean | undefined;
const inDemo = !inTauri && typeof __MYORBITER_DEMO__ !== "undefined" && __MYORBITER_DEMO__ === true;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  // Record timings: each command's round trip, by name only (never its arguments or answer).
  const t0 = timing.on ? performance.now() : 0;
  let ok = false;
  try {
    const out = await invoke<T>(cmd, args);
    ok = true;
    return out;
  } catch (e) {
    // A warframe.market request held back until a time warframe.market gave: that time as the
    // clock shows it (core/marketWait.ts). Any other error goes on as it came.
    const until = typeof e === "string" ? deferredUntil(e) : null;
    if (until != null) {
      marketWaitUntil = Math.max(marketWaitUntil, until);
      throw waitWords(e as string);
    }
    throw e;
  } finally {
    // The recorder's own (its minute line in the log, its report) are listed apart.
    if (t0) timing.command(cmd, performance.now() - t0, ok, cmd.startsWith("timing_") || (cmd === "log_line" && args?.area === "timings"));
  }
}

/** The latest time warframe.market asked MyOrbiter to wait until (unix ms; 0: never asked). */
let marketWaitUntil = 0;
/** How long until warframe.market's last "wait until" is over, in ms (0 when it is). */
export const marketWaitLeft = (now = Date.now()) => Math.max(0, marketWaitUntil - now);

/** The Bundle `buildModel` reads, from the fresh part and the catalogs held. */
export function assembleBundle(fresh: CollectionPart, catalogs: CatalogPart): Bundle {
  return { observed_at: fresh.observed_at, inventory: fresh.inventory, catalog: catalogs.catalog, relics: catalogs.relics, prices: fresh.prices };
}

/**
 * Loads the Bundle in two parts: the inventory and prices on every call, the catalogs (most of
 * the data) only when their revision differs from the one held, or the data folder changed.
 * Calls made while the catalogs are on their way share that one request.
 */
export function bundleLoader(get: { collection: (dir: string) => Promise<CollectionPart>; catalogs: (dir: string) => Promise<CatalogPart> }) {
  type Held = { dir: string; rev: string | null; part: Promise<CatalogPart> };
  let held: Held | null = null;
  return async (dir: string): Promise<Bundle> => {
    const fresh = await get.collection(dir);
    const rev = fresh.catalog_rev;
    let entry = held;
    if (!entry || entry.dir !== dir || rev === null || entry.rev !== rev) {
      const next: Held = { dir, rev, part: get.catalogs(dir) };
      held = entry = next;
      next.part.then(
        // The revision they were read at: newer than `rev` if TennoScope wrote in between.
        (p) => (next.rev = p.rev),
        // Failed: the next call asks again.
        () => {
          if (held === next) held = null;
        },
      );
    }
    return assembleBundle(fresh, await entry.part);
  };
}

const tauriBundle = bundleLoader({
  collection: (dir) => invoke<CollectionPart>("load_collection", { dir: dir || null }),
  catalogs: (dir) => invoke<CatalogPart>("load_catalogs", { dir: dir || null }),
});

/** No inventory and no item data: MyOrbiter before TennoScope has read anything (or on a Mac). */
export const emptyBundle = (): Bundle => ({ observed_at: null, inventory: [], catalog: [], relics: [], prices: null });

/** TennoScope runs but hasn't read an inventory yet. */
export const NO_INVENTORY_YET = "No inventory read yet";

/**
 * A read that failed because there's nothing there yet, not because something broke: no folder,
 * no item data downloaded yet ("not found at", from the desktop app on every system; os errors 2
 * and 3 are Linux's and Windows' missing file or folder, from an older build), no inventory read.
 */
export const nothingYet = (e: string) => /not found at|No dev bundle|HOME is not set|os error [23]\b|No inventory read yet/i.test(e);

/** Browser dev mode: the catalogs of the last read and the file version they came from. */
let devCatalogs: { tag: string; catalog: Bundle["catalog"]; relics: Bundle["relics"] } | null = null;

export async function loadBundle(dataDir: string): Promise<Bundle> {
  if (inTauri) return tauriBundle(dataDir);
  const stand = demoStandIn();
  if (stand && !standInKeepsData(stand)) throw new Error(standInLoadError(stand));
  // The browser dev mode reads the whole bundle from one file. While the file is the same, its
  // catalogs stay the objects read last, as the desktop app keeps them across syncs (bundleLoader):
  // what's worked out from them alone is then kept too (model.ts), here as there.
  const res = await fetch("/dev-bundle.json");
  if (!res.ok) throw new Error("No dev bundle. Run `npm run dev-bundle` first.");
  const read: Bundle = await res.json();
  const tag = res.headers.get("etag");
  if (tag && devCatalogs?.tag === tag) return { ...read, catalog: devCatalogs.catalog, relics: devCatalogs.relics };
  devCatalogs = tag ? { tag, catalog: read.catalog, relics: read.relics } : null;
  return read;
}

export async function defaultDataDir(): Promise<string> {
  if (inTauri) return (await invoke<string | null>("default_data_dir")) ?? "";
  return "~/.local/share/io.github.deftera186.tennoscope";
}

export async function dataStamp(dataDir: string): Promise<number> {
  if (!inTauri) return 0;
  return invoke<number>("data_stamp", { dir: dataDir || null });
}

/** A worldstate object if it has the field we need; the API answers {} or an error otherwise. */
const obj = <T,>(v: unknown, key: string): T | null => (v && typeof v === "object" && key in (v as object) ? (v as T) : null);

export { circuitEnds, mergeLive, pruneLive, restoreLive, type SavedLive } from "./core/live";

/** Parts of the worldstate MyOrbiter reads only from api.warframestat.us, never from the game's own file (lib.rs, `fill_from_game`). */
const API_ONLY = ["alerts", "steelPath", "zarimanCycle", "archimedeas", "calendar", "descendia"];

export async function loadLive(): Promise<Live> {
  let raw: Record<string, unknown> | null = null;
  try {
    if (inTauri) raw = await invoke("worldstate");
    // The demo (npm run dev:demo, the screenshots, the help-picture check, the sweep): its own
    // invented world state, demo/dev-worldstate.json, so every run sees the same world, online or
    // not; no world-state service is asked.
    else if (inDemo) raw = await fetch("/dev-worldstate.json").then((r) => (r.ok ? r.json() : null));
    else {
      const get = (p: string) => fetch(`https://api.warframestat.us/pc/${p}?language=en`).then((r) => r.json()).catch(() => null);
      const names = ["fissures", "vaultTrader", "voidTrader", "invasions", "nightwave", "sortie", "archonHunt", "steelPath", "duviriCycle", "earthCycle", "cetusCycle", "vallisCycle", "cambionCycle", "zarimanCycle", "alerts", "dailyDeals", "syndicateMissions", "events", "archimedeas", "calendar", "descendia"];
      raw = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await get(n)] as const)));
    }
  } catch {
    raw = null;
  }
  // Nothing at all (offline, api.warframestat.us down): say so, so the caller keeps what it had
  // rather than showing no fissures, no Baro and no cycles until the next read.
  if (!raw || Object.values(raw).every((v) => v == null)) throw new Error("The worldstate couldn't be read");
  const vt = (raw?.vaultTrader ?? null) as { inventory?: VaultTraderItem[]; expiry?: string } | null;
  // Fissures are always open somewhere: an empty list is one that wasn't read (the Rust side asks
  // the game's own file for it), so the last list is kept (mergeLive) and said as old, never as
  // none open.
  const fissuresUnread = !Array.isArray(raw?.fissures) || raw!.fissures.length === 0;
  return {
    fissures: fissuresUnread ? null : (raw!.fissures as Fissure[]),
    fissuresUnread,
    resurgence: stockOf<VaultTraderItem>(vt?.inventory),
    resurgenceExpiry: vt?.expiry ?? null,
    invasions: Array.isArray(raw?.invasions) ? (raw!.invasions as Invasion[]) : null,
    alerts: Array.isArray(raw?.alerts) ? (raw!.alerts as WorldAlert[]) : null,
    syndicates: Array.isArray(raw?.syndicateMissions) ? (raw!.syndicateMissions as SyndicateMission[]) : null,
    events: Array.isArray(raw?.events) ? (raw!.events as WorldEvent[]).filter((e) => e && typeof e.description === "string" && typeof e.expiry === "string") : null,
    fromGame: raw?.fromGame === true,
    apiAnswered: API_ONLY.some((k) => raw?.[k] != null),
    nightwave: obj<Nightwave>(raw?.nightwave, "activeChallenges"),
    sortie: obj<SortieLike>(raw?.sortie, "boss"),
    archonHunt: obj<SortieLike>(raw?.archonHunt, "boss"),
    steelPath: obj<SteelPath>(raw?.steelPath, "currentReward"),
    archimedeas: Array.isArray(raw?.archimedeas) ? (raw!.archimedeas as Archimedea[]).filter((a) => a && typeof a.expiry === "string") : null,
    calendar: obj<Calendar1999>(raw?.calendar, "days"),
    descendia: obj<Descendia>(raw?.descendia, "challenges"),
    darvo: Array.isArray(raw?.dailyDeals) ? ((raw!.dailyDeals as DarvoDeal[]).find((d) => d && typeof d.item === "string" && typeof d.salePrice === "number") ?? null) : null,
    duviriCycle: obj<DuviriCycle>(raw?.duviriCycle, "choices"),
    cycles: (["earth", "cetus", "vallis", "cambion", "zariman", "duviri"] as const)
      .map((k) => ({ key: k, c: obj<{ state: string; expiry: string }>(raw?.[`${k}Cycle`], "state") }))
      .filter((x): x is { key: (typeof x)["key"]; c: { state: string; expiry: string } } => !!x.c?.expiry)
      .map((x) => ({ key: x.key, state: x.c.state, expiry: x.c.expiry })),
    baro: baroOf(raw?.voidTrader),
  };
}

/**
 * What MyOrbiter last read from the network, kept for its next start so pages show it at once and
 * update as new reads come in: your rivens' price checks, the worldstate, last week's riven trades.
 * Null when nothing was kept (or it can't be read). In the browser, kept in localStorage.
 */
export type SavedName = "riven-prices" | "worldstate" | "riven-trades";
export const saved = {
  read: async (name: SavedName): Promise<unknown> => {
    try {
      return inTauri ? await invoke("saved_read", { name }) : JSON.parse(localStorage.getItem(`orbiter-saved-${name}`) ?? "null");
    } catch {
      return null;
    }
  },
  write: async (name: SavedName, value: unknown): Promise<void> => {
    if (inTauri) await invoke("saved_write", { name, value });
    else localStorage.setItem(`orbiter-saved-${name}`, JSON.stringify(value));
  },
};

/** Saves a CSV export in Downloads; where it went. In the browser, a download instead. */
export async function exportFile(what: string, text: string): Promise<string> {
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (inTauri) return invoke<string>("export_file", { what, text, day });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = `myorbiter-${what}.csv`;
  a.click();
  return a.download;
}

/** Every Foundry recipe, parts' own blueprints included (recipes.rs). Null when it can't be read. */
export async function recipeData(): Promise<RecipeData | null> {
  try {
    if (inTauri) return recipeDataOf(await invoke<unknown>("recipe_data"));
    const res = await fetch("/dev-recipe-data.json");
    return res.ok ? recipeDataOf(await res.json()) : null;
  } catch {
    return null;
  }
}

/**
 * The official drop tables' relics (relicdata.rs): cached for half a day, `force` checks now.
 * Null when they can't be read and nothing was kept; the relic list is then TennoScope's alone.
 */
export async function relicData(force = false): Promise<RelicData | null> {
  try {
    if (inTauri) return relicDataOf(await invoke<unknown>("relic_data", { force }));
    const res = await fetch("/dev-relic-data.json");
    return res.ok ? relicDataOf(await res.json()) : null;
  } catch {
    return null;
  }
}

/** A finite number in [lo, hi], or `fallback` (a damaged settings file: a string, NaN, a huge number). */
const numIn = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : fallback);

/** The largest price a saved price may be: the limit floors and minimum prices already have. */
export const MAX_SAVED_PRICE = 100_000;

/**
 * A group of yes-or-no switches as loaded: the fields of `base` and no others. A field missing
 * from the file is its usual value; a field that is there is on only when it is a real true, and
 * off otherwise (a damaged switch never turns something on that read as off before).
 */
function flagsOf<T extends object>(v: unknown, base: T): T {
  const r = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(base).map(([k, d]) => [k, Object.hasOwn(r, k) ? r[k] === true : d])) as T;
}

/**
 * One yes-or-no switch as loaded, by flagsOf's rule: missing from the file (or its group not an
 * object) it is its usual value; there, it is on only when it is a real true.
 */
function switchOf(group: unknown, key: string, usual: boolean): boolean {
  if (!group || typeof group !== "object" || Array.isArray(group) || !Object.hasOwn(group, key)) return usual;
  return (group as Record<string, unknown>)[key] === true;
}

/** A platform MyOrbiter lists, by its own name only: "constructor" or "toString" are not platforms. */
const platformOf = (v: unknown): Platform => (typeof v === "string" && Object.hasOwn(PLATFORM_LABEL, v) ? (v as Platform) : "pc");

/**
 * Saved relic prices as loaded. An entry needs a time that is a finite number and not in the
 * future; each price in it needs to be a finite number above 0 and within MAX_SAVED_PRICE. What
 * fails is left out, and the rest is kept. An entry is left out wholly when it isn't an object,
 * when its time is bad, when its prices aren't an object, or when the relic is named `__proto__`
 * (set on the table, that name would replace its prototype rather than add an entry); a bad price
 * alone leaves out that price; a `how` other than "median" is dropped. A relic left out, or whose
 * `how` was dropped, is read again by the next relic price read. An entry that lost only a price
 * keeps its time and its "median", so it waits for the daily read (marketStore › readRelicPrices
 * reads again what is older than a day): until then that refinement has no saved price.
 */
function relicPricesOf(v: unknown, now = Date.now()): RelicMarket {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: RelicMarket = {};
  for (const [relic, e] of Object.entries(v)) {
    if (relic === "__proto__") continue;
    if (!e || typeof e !== "object" || Array.isArray(e)) continue;
    const { at, prices, how } = e as { at?: unknown; prices?: unknown; how?: unknown };
    if (typeof at !== "number" || !Number.isFinite(at) || at > now) continue;
    if (!prices || typeof prices !== "object" || Array.isArray(prices)) continue;
    const kept = Object.fromEntries(Object.entries(prices).filter(([, p]) => typeof p === "number" && Number.isFinite(p) && p > 0 && p <= MAX_SAVED_PRICE)) as Record<string, number>;
    out[relic] = how === "median" ? { at, prices: kept, how } : { at, prices: kept };
  }
  return out;
}

/**
 * The kinds that go to Discord as loaded. A list is kept (its texts only). Anything saved there
 * that is not a list is damaged: nothing is posted until the player picks again, and the address
 * stays. No list at all is the usual kinds, unless an address was saved: that player had Discord
 * set up, so a missing list is damaged too.
 */
function discordKindsOf(discord: unknown): string[] {
  const d = (discord && typeof discord === "object" && !Array.isArray(discord) ? discord : {}) as { url?: unknown; kinds?: unknown };
  if (Array.isArray(d.kinds)) return d.kinds.filter((k: unknown): k is string => typeof k === "string");
  if (d.kinds === undefined && !(typeof d.url === "string" && d.url !== "")) return [...DISCORD_DEFAULT_KINDS];
  return [];
}

/**
 * The reward-card weights as loaded, only as Settings' sliders offer them (ui/WeightSliders.svelte):
 * each weight a whole number from 0 to 10, and Forma's worth a number from 0 to 100 to one decimal.
 * Another value is the usual one for that field. All four weights at 0, which the sliders refuse
 * (every card would score the same), are the usual four; Forma's worth stays as loaded.
 */
function pickOf(v: unknown, base: PickWeights): PickWeights {
  const r = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const weight = (x: unknown, d: number) => (typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 10 ? x : d);
  const f = r.forma;
  const forma = typeof f === "number" && Number.isFinite(f) && f >= 0 && f <= 100 && Math.round(f * 10) / 10 === f ? f : base.forma;
  const w = { plat: weight(r.plat, base.plat), needed: weight(r.needed, base.needed), ducats: weight(r.ducats, base.ducats), set: weight(r.set, base.set) };
  const none = w.plat === 0 && w.needed === 0 && w.ducats === 0 && w.set === 0;
  return { ...(none ? { plat: base.plat, needed: base.needed, ducats: base.ducats, set: base.set } : w), forma };
}

/**
 * The settings that decide what's listed and repriced by itself, and how low, read from a saved
 * file strictly: anything but `true` leaves automatic repricing, checking and hiding off, and a
 * value that isn't a number in range is the usual one, never a missing floor.
 */
function marketSafetyOf(raw: unknown, base: MarketSettings): Pick<MarketSettings, "auto" | "minPrice" | "minByCategory" | "minRelicPrice" | "minShare" | "every" | "lastCheck" | "floors" | "paused" | "changes" | "autoTrades" | "autoRep" | "presence"> {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const record = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v as Record<string, unknown>) : []);
  return {
    auto: r.auto === true,
    minPrice: Math.round(numIn(r.minPrice, 1, 100_000, base.minPrice)),
    // Per category: only known ones, each a minimum in range; an old file's relic minimum moves in.
    minByCategory: minByCategoryOf(r),
    minRelicPrice: undefined,
    minShare: numIn(r.minShare, 0, 1, base.minShare),
    // Only an interval Orders offers: another number goes to the nearest one not shorter (240 to every
    // 6 hours; past a week, once a week); no number, or one under a minute, is the usual one.
    every: everyOf(r.every, base.every),
    lastCheck: lastCheckOf(r.lastCheck),
    // A floor saved above the limit (typed before Orders' field refused it) is cut to the limit,
    // never dropped: dropping it would let repricing go under where the player put it.
    floors: Object.fromEntries(record(r.floors).flatMap(([k, v]) => (Number.isInteger(v) && (v as number) >= 1 ? [[k, Math.min(v as number, MAX_SAVED_PRICE)]] : []))) as Record<string, number>,
    // A pause turned off is kept as false: for a filled sculpture it says "not paused" over a pause
    // saved under the empty sculpture's key, which it otherwise falls back on (core/market.ts › isPaused).
    paused: Object.fromEntries(record(r.paused).filter(([, v]) => typeof v === "boolean")) as Record<string, boolean>,
    // Repricing's recent changes: only real times of the last day count (never a reason to change sooner).
    changes: changesOf(r.changes, Date.now()),
    // Automatic actions on warframe.market: on only when a file says true. A missing key is off,
    // whatever the defaults were when the file was written (they were on until 2026-11).
    autoTrades: r.autoTrades === true,
    autoRep: r.autoRep === true,
    presence: r.presence === "invisible" || r.presence === "online" || r.presence === "ingame" ? r.presence : null,
  };
}

/** Ducat and selling advice from a saved file: each number in range, or the usual one. */
function adviceOf(raw: unknown, base: AdviceSettings): AdviceSettings {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  return {
    ...base,
    ...r,
    // 0 is not one of the page's choices (they start at 0.05), though the Baro button can set a rate
    // that rounds to 0; it would turn the ducat check off, so it loads as the usual rate.
    platPerDucat: numIn(r.platPerDucat, 0, 100, 0) > 0 ? (r.platPerDucat as number) : base.platPerDucat,
    minPlat: numIn(r.minPlat, 0, 100_000, base.minPlat),
    slowBelow: numIn(r.slowBelow, 0, 10_000, base.slowBelow),
    // The page's choices are solo (1) or a squad of four (4); a hand-edited 2 or 3 would split the pages from Sell spares.
    squad: numIn(r.squad, 1, 4, base.squad) > 1 ? 4 : 1,
    maxMissing: Math.min(4, Math.max(1, Math.round(numIn(r.maxMissing, 0, 50, base.maxMissing)))), // Planner's choices: 1 to 4 parts away
    vosforLens: r.vosforLens === "market" ? "market" : "need",
  } as AdviceSettings;
}

export async function loadSettings(): Promise<Settings> {
  let raw: Partial<Settings> | null = null;
  /** No settings file at all: a new install. */
  let fresh = false;
  movedAside = null;
  if (inTauri) {
    // A file briefly held by something else (an antivirus, a backup): tried a few times. Still
    // unreadable, MyOrbiter runs on defaults but never saves over the file (see flushSettings).
    for (let i = 0; ; i++) {
      try {
        const loaded = await invoke<{ settings: Partial<Settings> | null; page: number; fresh?: boolean; movedAside?: unknown }>("load_settings");
        // A reply without a page token can't be saved to: taken as unreadable, so nothing is
        // saved over the file.
        if (typeof loaded?.page !== "number" || !("settings" in loaded)) throw new Error("load_settings gave an unexpected reply");
        raw = loaded.settings;
        fresh = loaded.fresh === true;
        // A damaged file this start moved aside: its new name, for the banner (App.svelte).
        movedAside = movedAsideOf(loaded.movedAside);
        savePage = loaded.page;
        break;
      } catch (e) {
        if (i >= 4) {
          loadFailed = errorText(e);
          break;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  } else {
    try {
      const saved = localStorage.getItem("orbiter-settings");
      fresh = saved == null;
      raw = JSON.parse(saved ?? "null");
    } catch {
      raw = null;
    }
    // Browser dev mode: the desktop app's start after a damaged file was moved aside, stood in for.
    try {
      if (localStorage.getItem(DAMAGED_SETTINGS_KEY) === "1") {
        raw = null;
        fresh = false;
        movedAside = DAMAGED_SETTINGS_NAME;
      }
    } catch {
      // No storage: nothing stood in for.
    }
  }
  const base = defaultSettings();
  // A file that isn't a settings object at all (a number, a list, text): the usual settings. The
  // desktop app moves such a file aside as a damaged one (read_settings in src-tauri/src/settings.rs).
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) raw = null;
  // Read whole: a settings object, or no file at all (a new install). Not when the file couldn't be
  // read, was damaged (moved aside) or held something else: then the usual settings stand in for it.
  loadedWhole = loadFailed == null && (raw != null || fresh);
  loadTried = true;
  // Schema 2: cracking alone became the default for Relics and Planner alike.
  if (raw && (raw.schema ?? 1) < 2 && raw.advice && typeof raw.advice === "object") raw.advice.squad = 1;
  // `view` was never used; settings saved before it went still carry it.
  if (raw) delete (raw as { view?: unknown }).view;
  // Arcane tiers were taken out: settings saved with them drop them.
  if (raw) delete (raw as { tiers?: unknown }).tiers;
  // TennoScope's program is chosen in a native dialog and kept by MyOrbiter itself: an old path the
  // page saved is dropped rather than carried along (into exports and bug reports).
  if (raw?.tennoscope && typeof raw.tennoscope === "object") delete (raw.tennoscope as { path?: unknown }).path;
  const homeFissures: Settings["homeFissures"] = raw?.homeFissures === "steel" || raw?.homeFissures === "storm" ? raw.homeFissures : "normal";
  const homeFissuresOnly = raw?.homeFissuresOnly === true;
  return {
    ...base,
    ...(raw ?? {}),
    folded: typeof raw?.folded === "boolean" ? raw.folded : null,
    jumpToPick: raw && Object.hasOwn(raw, "jumpToPick") ? (raw.jumpToPick as unknown) === true : base.jumpToPick,
    // Only the four sections' names, once each: anything else is dropped.
    sectionsClosed: Array.isArray(raw?.sectionsClosed) ? [...new Set(raw.sectionsClosed.filter((k: unknown): k is string => typeof k === "string" && SECTION_NAMES.includes(k)))] : [],
    // Pairs of a short key and a number only, each key once, at most METER_CAP.
    meters: meterMemoryOf(raw?.meters),
    withoutInventory: raw?.withoutInventory === true,
    // A first start (no settings yet) asks; settings from before the question don't. Unlike the
    // switches below, anything there but a real false still counts as asked: neither side of a
    // damaged value is the careful one. Read as not asked, the question comes again and its answer
    // is passed to TennoScope over the mode the player had, and the setup page's "Not now: overlay
    // only" takes the start for a first one (automatic actions switched off); read as asked,
    // TennoScope starts in the mode it already has, as it does today.
    fullModeAsked: raw ? raw.fullModeAsked !== false : false,
    // Full mode reads the game's memory, so here the careful side is plain: only one of the two
    // answers, saved beside a real "asked", is an answer. Anything else (a file from before the
    // answer was kept, a damaged value, an "asked" that is only taken as one) is none, and
    // TennoScope keeps the mode it has.
    fullModeAnswer: raw?.fullModeAsked === true && (raw.fullModeAnswer === "--access=full" || raw.fullModeAnswer === "--access=overlay") ? raw.fullModeAnswer : null,
    // Not done only on a new install's start (no settings file at all) or for a file that says so
    // (a first start left before the setup was finished): settings from before the setup, and a
    // damaged file moved aside or one that couldn't be read, open nothing new.
    setupDone: raw ? raw.setupDone !== false : !fresh,
    homeDismissed: Array.isArray(raw?.homeDismissed) ? raw.homeDismissed.filter((k: unknown): k is string => typeof k === "string") : [],
    side: {
      // The Watching column. Here and for the overlays, the pop-ups and Nox's Frame below: missing,
      // the usual value; there, on only for a real true (switchOf).
      on: switchOf(raw?.side, "on", base.side.on),
      cards: Array.isArray(raw?.side?.cards) ? raw.side.cards.filter((k: unknown): k is string => typeof k === "string") : base.side.cards,
      // The Fissures card's own choice; a file from before it (or a part of it that isn't valid)
      // starts from what the card showed then: Home's board's kind and its Only my alerts.
      fissures: fissureChoiceOf(raw?.side?.fissures, choiceFromHome(homeFissures, homeFissuresOnly)),
    },
    homeFissures,
    homeFissuresOnly,
    details: raw?.details === true,
    startDone: raw?.startDone === true,
    homeChosen: raw?.homeChosen === true,
    chores: raw?.chores && typeof raw.chores === "object" && !Array.isArray(raw.chores) ? Object.fromEntries(Object.entries(raw.chores).filter(([, v]) => typeof v === "number" && v > Date.now())) as Record<string, number> : {},
    homeHidden: Array.isArray(raw?.homeHidden) ? raw.homeHidden.filter((k: unknown): k is string => typeof k === "string") : [],
    plannerMode: raw?.plannerMode === "radiant" ? "radiant" : "sets",
    // Sell spares' choices: version 2, or the old switches (and the old relic setting) migrated.
    // Save prime parts for sets keeps anything but a real false as on: on, it keeps parts out of
    // what Sell spares offers, so a damaged value never offers more for sale.
    market: { ...base.market, ...(raw?.market ?? {}), spares: sparesSettingsOf(raw?.market), bulk: undefined, sellable: { veiledRivens: raw?.market?.sellable?.veiledRivens === true, relicsWorthSelling: true, saveForSets: raw?.market?.sellable?.saveForSets !== false }, sales: salesOf(raw?.market?.sales), tradesSeen: Array.isArray(raw?.market?.tradesSeen) ? raw.market.tradesSeen.filter((k: unknown): k is string => typeof k === "string") : [], tradesTold: Array.isArray(raw?.market?.tradesTold) ? raw.market.tradesTold.filter((k: unknown): k is string => typeof k === "string") : [], rivenSold: rivenSoldOf(raw?.market?.rivenSold), soldOut: soldOutOf(raw?.market?.soldOut), soldWaiting: soldOutOf(raw?.market?.soldWaiting), trades: tradesOf(raw?.market?.trades), buyAlerts: Array.isArray(raw?.market?.buyAlerts) ? raw.market.buyAlerts.filter((a: unknown): a is BuyAlert => !!a && typeof (a as BuyAlert).name === "string" && typeof (a as BuyAlert).maxPrice === "number") : [], rep: raw?.market?.rep && typeof raw.market.rep === "object" ? Object.fromEntries(Object.entries(raw.market.rep).filter(([, v]) => v === "given" || v === "skipped")) : {}, platform: platformOf(raw?.market?.platform), autoCheck: typeof raw?.market?.autoCheck === "boolean" ? raw.market.autoCheck : raw?.market?.auto === true, relicPrices: relicPricesOf(raw?.market?.relicPrices), repText: typeof raw?.market?.repText === "string" && raw.market.repText.trim() && raw.market.repText !== "Smooth trade, thanks!" ? raw.market.repText : ":)", lastCopy: { optIn: raw?.market?.lastCopy?.optIn === true, minutes: hideMinutesOf(raw?.market?.lastCopy?.minutes), hidden: Array.isArray(raw?.market?.lastCopy?.hidden) ? raw.market.lastCopy.hidden.filter((h: unknown): h is HiddenForWhisper => !!h && typeof (h as HiddenForWhisper).id === "string" && typeof (h as HiddenForWhisper).at === "number") : [] } , presenceBack: presenceBackOf(raw?.market?.presenceBack), ordersSort: ordersSortOf(raw?.market?.ordersSort), hideUnder: hideUnderOf(raw?.market?.hideUnder), approved: approvedOf(raw?.market?.approved), ...marketSafetyOf(raw?.market, base.market) },
    advice: adviceOf(raw?.advice, base.advice),
    // `forma` came later: settings saved before it get the default (3p).
    pick: pickOf(raw?.pick, base.pick),
    overlay: { reward: switchOf(raw?.overlay, "reward", base.overlay.reward), riven: switchOf(raw?.overlay, "riven", base.overlay.riven), rivenKey: typeof raw?.overlay?.rivenKey === "string" ? raw.overlay.rivenKey.slice(0, 40) : "", show: flagsOf(raw?.overlay?.show, base.overlay.show) },
    tennoscope: flagsOf(raw?.tennoscope, base.tennoscope),
    // "Your listings" was one switch before it was split: off stays off for all three.
    // Settings from before the quieter defaults: the kinds that now start off are switched off, once.
    notify: quietOnce(flagsOf(raw?.notify, { ...base.notify, ...(raw?.notify?.market === false ? { sold: false, repriced: false } : {}) }), raw),
    notifyQuiet: 1,
    notifyOptions: {
      paused: raw?.notifyOptions?.paused === true,
      pausedUntil: typeof raw?.notifyOptions?.pausedUntil === "number" ? raw.notifyOptions.pausedUntil : null,
      pausedHow: raw?.notifyOptions?.pausedHow === "tomorrow" ? "tomorrow" : raw?.notifyOptions?.pausedHow === "hour" ? "hour" : null,
      toasts: switchOf(raw?.notifyOptions, "toasts", base.notifyOptions.toasts),
      desktop: switchOf(raw?.notifyOptions, "desktop", base.notifyOptions.desktop),
      quietInFissure: raw?.notifyOptions?.quietInFissure === true,
      quiet: Array.isArray(raw?.notifyOptions?.quiet) ? raw.notifyOptions.quiet.filter((k: unknown): k is string => typeof k === "string") : [],
      discord: {
        url: typeof raw?.notifyOptions?.discord?.url === "string" ? raw.notifyOptions.discord.url : "",
        kinds: discordKindsOf(raw?.notifyOptions?.discord),
      },
    },
    // Once: the pages most people rarely open leave the sidebar (Settings → Pages puts them back).
    // Someone who had MyOrbiter before this was kept: everything is new to them. A first start: nothing is.
    newsSeen: typeof raw?.newsSeen === "string" ? raw.newsSeen : raw ? "" : NEWEST,
    pagesHidden: (() => {
      const had: string[] = Array.isArray(raw?.pagesHidden) ? raw.pagesHidden.filter((k: unknown): k is string => typeof k === "string") : [];
      return raw && (raw.simplified ?? 0) < 1 ? [...new Set([...had, "planner", "browse", "stats"])] : raw ? had : base.pagesHidden;
    })(),
    simplified: 2,
    // An order saved for the old sections would scatter the new ones: once, the sidebar starts fresh.
    pageOrder: raw && (raw.simplified ?? 0) < 2 ? [] : withPage(Array.isArray(raw?.pageOrder) ? raw.pageOrder.filter((k: unknown): k is string => typeof k === "string") : [], "spares", "market"),
    startPage: typeof raw?.startPage === "string" && raw.startPage ? raw.startPage : "last",
    schema: base.schema,
    notifiedInvasions: Array.isArray(raw?.notifiedInvasions) ? raw.notifiedInvasions : [],
    // Every part of it checked (core/savedGame.ts): an odd entry is left out, the rest kept.
    game: { ...defaultGame(), ...(raw?.game ?? {}), ...gameStateOf(raw?.game), relicRuns: relicRunsOf(raw?.game?.relicRuns), notices: noticesOf(raw?.game?.notices), keepGear: Array.isArray(raw?.game?.keepGear) ? raw.game.keepGear.filter((x: unknown) => typeof x === "string") : [], gear: gearOf(raw?.game?.gear), rivens: rivensOf(raw?.game?.rivens), valueHistory: valueHistoryOf(raw?.game?.valueHistory), imprints: Array.isArray(raw?.game?.imprints) ? raw.game.imprints.filter((x: unknown) => !!x && typeof x === "object" && !Array.isArray(x)) : null, consumedSuits: Array.isArray(raw?.game?.consumedSuits) ? raw.game.consumedSuits.filter((x: unknown) => typeof x === "string") : null },
    favourites: Array.isArray(raw?.favourites) ? raw.favourites : [],
    fissureRules: Array.isArray(raw?.fissureRules) ? raw.fissureRules.map(normalizeRule).filter((r: FissureRule | null): r is FissureRule => !!r) : [],
    rivenWatch: rivenWatchOf(raw?.rivenWatch),
    // Settings from before builds get none, and the one-year age limit.
    builds: sanitizeBuilds(raw?.builds),
    buildsMaxAgeDays: sanitizeMaxAgeDays(raw?.buildsMaxAgeDays),
    // On unless turned off. It decides whether Nox's Frame is asked for builds, so a damaged value
    // reads as off: no request goes out that the player may have switched off.
    buildsFromNox: switchOf(raw, "buildsFromNox", base.buildsFromNox),
    // Off unless switched on.
    recordTimings: raw?.recordTimings === true,
    // Off unless switched on.
    keepCardPictures: raw?.keepCardPictures === true,
    // Never kept from one start to the next: Detailed logging lasts one game session.
    detailedLogging: false,
    // Settings from before updates: Stable, never checked. No settings object to read (no file at
    // all, a damaged one moved aside, JSON that isn't a settings object, or a file that couldn't be
    // read at all): no channel chosen yet, and the new-install rule settles it at the first check
    // (updates.svelte.ts). A file that couldn't be read is still never saved over (flushSettings),
    // so the channel settled or picked at that start lasts until a restart reads the file again.
    updates: raw ? sanitizeUpdates(raw.updates) : newInstallUpdates(),
    // Told once, until dismissed: this start's moved file, else one an earlier start named.
    movedAside: movedAside ?? movedAsideOf(raw?.movedAside),
  };
}

/**
 * The parts of the settings that grow long (logs and history). They're serialized on their own
 * (see persist.svelte.ts), so a small change elsewhere doesn't re-read thousands of entries.
 */
export const HEAVY_SETTINGS = [
  ["market", "sales"],
  ["market", "trades"],
  ["market", "relicPrices"],
  ["game", "valueHistory"],
  ["game", "rivenHistory"],
  ["game", "relicRuns"],
  ["game", "drops"],
  ["game", "notices"],
] as const;
export type HeavyKey = `${(typeof HEAVY_SETTINGS)[number][0]}.${(typeof HEAVY_SETTINGS)[number][1]}`;

/**
 * A page added since the sidebar order was saved goes in right after its neighbour (Sell spares
 * after Orders), where the usual order has it; with no order saved, the usual order has it anyway.
 */
export function withPage(order: string[], page: string, after: string): string[] {
  if (!order.length || order.includes(page)) return order;
  const i = order.indexOf(after);
  return i < 0 ? [...order, page] : [...order.slice(0, i + 1), page, ...order.slice(i + 1)];
}

/** The settings without the heavy parts (shallow copies; nothing is deep-read). */
export function lightSettings(s: Settings) {
  return {
    ...s,
    // The old switches beside Sell spares' choices, and the old relic minimum, for an older build (sparesRules.ts).
    market: { ...s.market, ...(s.market.spares ? toStored(s.market.spares) : {}), minRelicPrice: minimumFor(s.market, "relics"), sales: undefined, trades: undefined, relicPrices: undefined },
    game: { ...s.game, valueHistory: undefined, rivenHistory: undefined, relicRuns: undefined, drops: undefined, notices: undefined },
  };
}

/**
 * Serialized settings without any half of a surrogate pair (an emoji cut in two): no character at
 * all, and the app's JSON reader refuses the whole save over one. JSON.stringify writes such a half
 * as an escape and a whole pair as itself; every escape is stepped over, so `\\ud83d` typed out as
 * text stays.
 */
const wholeText = (json: string) => (json.includes("\\ud") ? json.replace(/\\(?:ud[89a-f][0-9a-f]{2}|.)/g, (e) => (e.length > 2 ? "" : e)) : json);

/**
 * Puts the settings back together from their serialized parts, without any half an emoji in them
 * (wholeText), so one such text never stops the settings from being saved. `kept`: each long log as
 * last read back from its text, read back again only once its text changed. A save follows every
 * change (a page switch saves the page), and reading every log back each time made thousands of
 * objects per switch for the garbage collector. What's read back is only serialized, never changed.
 */
export function joinSettings(light: string, heavy: Partial<Record<HeavyKey, string>>, kept?: Map<HeavyKey, { text: string; value: unknown }>): Settings {
  const s = JSON.parse(wholeText(light)) as Record<string, Record<string, unknown>>;
  for (const [a, b] of HEAVY_SETTINGS) {
    const key: HeavyKey = `${a}.${b}`;
    const text = heavy[key];
    if (text === undefined) continue;
    let hit = kept?.get(key);
    if (!hit || hit.text !== text) {
      hit = { text, value: JSON.parse(wholeText(text)) };
      kept?.set(key, hit);
    }
    s[a][b] = hit.value;
  }
  return s as unknown as Settings;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** Each save's number, so the app writes them in the order they were made. */
let saveRev = 0;
/** The token load_settings gave this page: the app drops saves from a page that has since reloaded. */
let savePage = 0;
let pendingSave: (() => Settings) | null = null;
/**
 * Saves the settings 300 ms after the last change. `s` can be a function, so the settings are
 * put together once per save rather than once per change.
 */
export function saveSettings(s: Settings | (() => Settings)) {
  clearTimeout(saveTimer);
  pendingSave = typeof s === "function" ? s : () => s;
  saveTimer = setTimeout(flushSettings, 300);
}

/** The latest save handed to the app, once one is (never cleared: a finished one is settled). */
let writing: Promise<void> | null = null;
/** When flushSettings stops waiting for `writing`, if it hangs: LEAVE_CAP after it was handed over, however often it is asked. */
let writingEnds = 0;
/** Waits for the latest save handed to the app, while it is being written: whether it is on disk (true with none). */
async function written(): Promise<boolean> {
  if (!writing) return true;
  let ok = false;
  await heldAtMost(
    writing.then(
      () => void (ok = true),
      () => {},
    ),
    writingEnds - Date.now(),
  );
  return ok;
}
/** The most saveSoon holds what follows it, if a save hangs. */
export const SAVE_SOON_CAP = 500;
/**
 * Saves what's waiting to be saved soon rather than 300 ms after the last change, for a record
 * that must be on disk before something happens (a Sold waiting out its Undo, or about to be sent:
 * core/soldOut.ts). Waits `after` ms first, so the page's save effects take the change in (and a
 * click's row is drawn before the save's work), and resolves once that save is done or failed, or
 * after `cap` ms however a save hangs. With nothing new to save, it waits instead for the latest
 * save handed to the app (`writing`), which holds the latest settings; an older one still in
 * flight isn't waited for (the app skips it once a newer one is written). A save that hangs and is
 * never followed by a newer one can make every later call wait its full cap. Never rejects: a failed
 * save is said as any failed save is (onSaveTrouble), and tried again.
 */
export async function saveSoon(after = 0, cap = SAVE_SOON_CAP): Promise<void> {
  await new Promise((r) => setTimeout(r, after));
  const mine = flushSettings().catch(() => {});
  const before = writing?.catch(() => {});
  await heldAtMost(Promise.all([mine, before]).then(() => {}), cap);
}

/**
 * Saves now what's waiting to be saved (before quitting). With nothing new waiting, a save still
 * being written is waited for (written): quitting before it is done would lose it. Never rejects:
 * says whether the settings are on disk as they are now, false when this save failed or hangs, when
 * the last one failed and none came since, or when the saved settings couldn't be read at start
 * (nothing is saved then).
 */
export async function flushSettings(): Promise<boolean> {
  // A listener that throws is logged: it changes neither whether the save reached the disk nor the answer.
  const tell = (trouble: SaveTrouble | null) => {
    try {
      saveListener?.(trouble);
    } catch (e) {
      console.error("telling about the settings save failed", e);
    }
  };
  clearTimeout(saveTimer);
  const get = pendingSave;
  pendingSave = null;
  if (!get) {
    const was = writing;
    const onDisk = await written();
    // Changed meanwhile, or that save failed and is to be tried again: saved now, not on its timer,
    // or waited for when another caller has handed it over already.
    if (pendingSave || writing !== was) return flushSettings();
    return onDisk && loadFailed == null && !saveFailed;
  }
  // Your saved settings couldn't be read: saving now would replace them (sales, floors) with these.
  if (loadFailed) {
    saveFailed = true;
    tell({ unreadable: true, cause: loadFailed });
    return false;
  }
  try {
    const s = get();
    writingEnds = Date.now() + LEAVE_CAP;
    if (inTauri) await (writing = invoke("save_settings", { settings: s, page: savePage, rev: ++saveRev }).then(() => {}));
    else localStorage.setItem("orbiter-settings", JSON.stringify(s));
    if (saveFailed) {
      saveFailed = false;
      tell(null);
    }
    return true;
  } catch (e) {
    console.error("saving settings failed", e);
    saveFailed = true;
    tell({ unreadable: false, cause: errorText(e) });
    // Tried again shortly (a file briefly locked, a full disk freed up), unless a newer save came in.
    if (!pendingSave) {
      pendingSave = get;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSettings, 15_000);
    }
    return false;
  }
}

let saveFailed = false;
/** Why the saved settings couldn't be read at start, if they couldn't: nothing is saved then. */
let loadFailed: string | null = null;
/** The name the settings file was moved aside under at this start, being damaged (see loadSettings). */
let movedAside: string | null = null;
/** Whether the settings at start came from a settings object, or there was no file (see loadSettings). */
let loadedWhole = false;
/** Whether loadSettings got to its answer at this start: before it, nothing is known to be unread. */
let loadTried = false;
let saveListener: ((trouble: SaveTrouble | null) => void) | null = null;
/** Told when saving settings fails (why, and whether it's because they couldn't be read), and when a save goes through again (null). */
export function onSaveTrouble(f: (trouble: SaveTrouble | null) => void) {
  saveListener = f;
}
/** Whether the saved settings couldn't be read at start (then nothing is saved, so nothing is asked). */
export const settingsUnreadable = () => loadFailed != null;
/** Why the saved settings couldn't be read at start, or null when they could. */
export const settingsUnreadableWhy = () => loadFailed;
/** Whether the saved settings were read whole at start, or there were none (a new install). */
export const settingsReadWhole = () => loadedWhole;
/**
 * Why the usual settings stand in for the player's own at this start: the file couldn't be read
 * (a restart tries to read it again, but may not bring it back), or it was damaged (nothing is read
 * back from it). Null when they were read, when there were none (a new install), and before they are
 * loaded. The never-sell list, the floors and the rest of what holds a sale back aren't known then
 * (marketStore.svelte.ts).
 */
export const settingsNotRead = (): "unreadable" | "damaged" | null => (!loadTried || loadedWhole ? null : loadFailed != null ? "unreadable" : "damaged");
/** The name the settings file was moved aside under at this start, being damaged; null otherwise. */
export const settingsMovedAside = () => movedAside;

/**
 * Opens a link MyOrbiter has already checked (`openable` in core/links.ts) in your browser: the
 * app opens it (link.rs, which checks it again), on Linux without the AppImage's libraries, which a
 * browser started through the opener plugin inherited. Rejects with the reason when it couldn't.
 * Pages open links with `openUrl` (links.svelte.ts), which checks them and says how it went.
 */
export const linkOpener = {
  open: async (safe: string): Promise<void> => {
    if (inTauri) return invoke<void>("open_link", { url: safe });
    window.open(safe, "_blank", "noopener");
  },
};

/** warframe.market URL slug for an item name. */
export const marketUrl = (name: string) =>
  `https://warframe.market/items/${name.toLowerCase().replace(/&/g, "and").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`;

export const wikiUrl = (name: string) => `https://wiki.warframe.com/w/${encodeURIComponent(name.replace(/ /g, "_"))}`;

/** The squad's relics from EE.log. `null` when the log isn't found. In the browser dev mode it
 * reads public/dev-mission.json if present. */
export interface TennoscopeStatus {
  /** The program MyOrbiter would start, if found. */
  binary: string | null;
  /** The program chosen in Settings, if one is. */
  custom?: string | null;
  /** That program is the TennoScope that comes inside MyOrbiter. */
  bundled?: boolean;
  /** Where the TennoScope inside MyOrbiter is expected, whether or not the file is there; absent from an older MyOrbiter side. */
  bundled_path?: string | null;
  /** Nothing was found, no program is chosen, and the copy inside MyOrbiter is gone from a folder that is still there (an antivirus may have removed it). */
  bundled_missing?: boolean;
  /** This build was installed with a TennoScope inside it (companion.rs `carries_copy`), so with none found the page says to install MyOrbiter again; absent from an older MyOrbiter side. */
  bundled_expected?: boolean;
  /** TennoScope runs on this system (it doesn't on macOS). */
  supported?: boolean;
  running: boolean;
  started_by_myorbiter: boolean;
  /** The TennoScope MyOrbiter started is the copy inside it (as started, not the program found now); absent from an older MyOrbiter side. */
  started_bundled?: boolean;
  /** The program chosen in Settings was dropped as MyOrbiter opened, and why; absent from an older MyOrbiter side. */
  custom_dropped?: string | null;
  /** What a patched TennoScope last reported, while fresh. */
  report: TennoscopeReport | null;
  /** Why there is no report, when there isn't one (companion.rs `NoReport::code`); absent from an older MyOrbiter side. */
  no_report?: NoReportKind | null;
  /** How MyOrbiter handles a TennoScope that ended by itself: starts in a row that each ended soon, whether it has stopped trying, the wait before the next start. */
  restart?: { tries: number; gave_up: boolean; retry_in_ms: number | null; /** Why the last start failed (the system's words), while that is the latest end; absent from an older MyOrbiter side. */ start_error?: string | null };
}

/** Why MyOrbiter has no report from a running TennoScope (companion.rs `NoReport`). */
export type NoReportKind = "no_folder" | "no_file" | "unreadable" | "stale" | "ahead" | "gone";
/**
 * One step of TennoScope's last inventory read (its `AcquisitionStageView`): which step, how it
 * went, and its diagnostic by a fixed name (`code`, absent from a TennoScope before bridge 1).
 * `message` is TennoScope's own words, shown only under Details.
 */
export interface AcquisitionStage {
  stage: string;
  state: Exclude<HealthState, "unknown">;
  code?: string;
  message: string;
}

/** "unknown": a component the running TennoScope doesn't report (core/tsReport.ts). */
export type HealthState = "ready" | "idle" | "degraded" | "failed" | "unknown";
export interface Health {
  state: HealthState;
  message: string;
  last_success: string | null;
}
export type Presence = "online" | "ingame" | "invisible";
/**
 * TennoScope's report as the page gets it, checked (core/tsReport.ts): `at`, `game_running`,
 * `setup`, `health` and `last_error` are always there; every other field may be absent, when
 * TennoScope didn't write it or wrote it in another shape.
 */
export interface TennoscopeReport {
  at: number;
  pid?: number;
  /** The status file's shape (TennoScope's `orbiter_bridge::BRIDGE`); absent from an older TennoScope. */
  bridge?: number;
  /** The steps of its last inventory read, from `health.acquisition_stages`; absent when it wrote none in this shape. */
  acquisition_stages?: AcquisitionStage[];
  game_running: boolean;
  health: Record<"game_reader" | "log_monitor" | "capture" | "catalog" | "market" | "collection_prices" | "database" | "market_account", Health>;
  market?: {
    link: "unlinked" | "linked" | "needs_relink";
    backing: "keyring" | "database" | null;
    presence: { status: Presence | null; wanted: Presence | null; auto: boolean };
  };
  setup: { setup_complete: boolean; access_mode: "companion" | "overlay" | "full" | null; desktop_capture_action_available: boolean };
  last_error: { at: number; message: string } | null;
  /** Builds waiting in the foundry, by recipe path; null until TennoScope read the inventory this run. */
  foundry?: Record<string, number> | null;
  /** When each of those builds finishes: [recipe path, unix ms]. */
  foundry_ready?: [string, number][] | null;
  /** Your mastery rank and platinum, from the same read. */
  mastery_rank?: number | null;
  platinum?: number | null;
  credits?: number | null;
  endo?: number | null;
  /** Unveiled rivens: the game's own fingerprint, passed through. */
  rivens?: RivenRaw[] | null;
  /** Kubrow and Kavat imprints, the inventory's own rows, passed through. */
  imprints?: ImprintRaw[] | null;
  /**
   * Each copy of a warframe, weapon or companion: path, feature bits, Forma, section, and when it
   * has them a modular build's parts, affinity, slot polarities, archon shards and Helminth abilities.
   */
  gear?: GearCopy[] | null;
  /** The warframes fed to the Helminth (`InfestedFoundry.ConsumedSuits`), by path; absent from an older TennoScope. */
  consumed_suits?: string[] | null;
  /** The sign-in scan's last counts line this run (counts only), for Copy diagnostics; null before a scan. */
  sign_in_scan?: string | null;
  /** The level TennoScope's own lines reach its log at, for Copy diagnostics. */
  log_level?: "debug" | "info";
}

/** `--access=…`: the Full mode switch (FullMode.svelte), Full or back to Overlay. */
export type TennoscopeAsk = "--sync" | "--authorize-capture" | TennoscopeAccess;
/** Full mode, or back to Overlay (never Companion): the switch, and the first start's answer. */
export type TennoscopeAccess = "--access=full" | "--access=overlay";

/** Your warframe.market status as MyOrbiter holds it on its own connection (see presence.rs). */
export interface PresenceState {
  /** What you chose; null: no connection held, which warframe.market shows as offline. */
  wanted: Presence | null;
  /** What warframe.market confirmed: what buyers see. */
  committed: Presence | null;
  connected: boolean;
  error: string | null;
}
let devPresence: PresenceState = { wanted: null, committed: null, connected: false, error: null };
export const presence = {
  state: (): Promise<PresenceState> => (inTauri ? invoke("presence_state") : Promise.resolve(devPresence)),
  /** Hold a status, or "offline" to close the connection. */
  set: (status: Presence | "offline"): Promise<PresenceState> => {
    if (inTauri) return invoke("presence_set", { status });
    devPresence = status === "offline" ? { wanted: null, committed: null, connected: false, error: null } : { wanted: status, committed: status, connected: true, error: null };
    return Promise.resolve(devPresence);
  },
};

/** Browser dev mode: a stand-in for TennoScope (core/standIn.ts), when the demo browser picked one. */
function demoStandIn(): StandIn | null {
  if (inTauri) return null;
  try {
    const k = localStorage.getItem(STAND_IN_KEY);
    return isStandIn(k) ? k : null;
  } catch {
    return null;
  }
}

/**
 * Browser dev mode: a stand-in for the update feed, for an AppImage of 0.2.130, by the value of
 * EMPTY_CHANNEL_KEY in the demo browser's storage: "1", Stable and Beta with no build yet and
 * Experimental with this one (the help picture of an empty channel); "beta", Stable with no build
 * yet and Beta and Experimental with this one; "stable", every channel with this build; "newer",
 * every channel with 0.2.131, a build newer than this one (the update banner); "offline", no
 * channel answers. Read at each check, so a change shows at the next.
 */
const demoFeed = (): "1" | "beta" | "stable" | "newer" | "offline" | null => {
  try {
    const v = inTauri ? null : localStorage.getItem(EMPTY_CHANNEL_KEY);
    return v === "1" || v === "beta" || v === "stable" || v === "newer" || v === "offline" ? v : null;
  } catch {
    return null;
  }
};
const demoEmptyChannel = () => demoFeed() != null;
const EMPTY_DEMO = {
  info: { version: "0.2.130", install: { how: "appImage", path: "/opt/MyOrbiter.AppImage" } } as UpdateInfo,
  // `firstOnly`: a new install's check, or a following channel's read of a more stable one, which asks GitHub alone and words its failure so (updates.rs).
  check: (c: Channel, firstOnly = false): Promise<UpdateCheck> => {
    const feed = demoFeed();
    if (feed === "offline") return Promise.reject(new Error(firstOnly ? `Couldn't read the ${c[0].toUpperCase()}${c.slice(1)} channel's manifest on GitHub` : "Couldn't reach GitHub or GitLab"));
    if (feed === "newer") return Promise.resolve({ state: "newer", version: "0.2.131", notes: "Updates: seen on every page\nThe channel follows the most stable build", date: null });
    return Promise.resolve(feed === "stable" || c === "experimental" || (feed === "beta" && c === "beta") ? { state: "current", version: "0.2.130" } : { state: "empty", system: false });
  },
};

/** Browser dev mode: public/dev-tennoscope.json fakes a running TennoScope. */
const devTennoscope = async (): Promise<TennoscopeStatus | null> => {
  const stand = demoStandIn();
  if (stand) return standInStatus(stand, Date.now());
  const res = await fetch("/dev-tennoscope.json").catch(() => null);
  if (!(res?.ok && res.headers.get("content-type")?.includes("json"))) return null;
  const s = (await res.json()) as TennoscopeStatus;
  return { ...s, report: s.report ? { ...s.report, at: Date.now() } : null };
};

/** TennoScope, started and stopped by MyOrbiter. Only the desktop app does this. */
/** This copy of MyOrbiter: its version, and how it was installed (so how it updates). */
export interface UpdateInfo {
  version: string;
  install: Install;
}

/** What a channel's manifest offered (src-tauri/src/updates.rs `Check`). */
export type UpdateCheck =
  | { state: "current"; version: string }
  | { state: "newer" | "older"; version: string; notes: string | null; date: string | null }
  | { state: "empty"; system: boolean }
  | { state: "off" };

/**
 * Updates (src-tauri/src/updates.rs): what this copy is, a channel's offer, installing it, and the
 * restart after. In the browser (development) nothing updates.
 */
export const updater = {
  info: (): Promise<UpdateInfo> => (inTauri ? invoke("updates_info") : Promise.resolve(demoEmptyChannel() ? EMPTY_DEMO.info : { version: "0.1.0", install: { how: "dev" } })),
  /** `firstOnly`: a new install settling its channel, and a following channel reading the more stable ones, ask the first address alone (updates.rs, `updates_check`); every other check sends what it always did. */
  check: (channel: Channel, firstOnly = false): Promise<UpdateCheck> => (inTauri ? invoke("updates_check", firstOnly ? { channel, firstOnly } : { channel }) : (demoEmptyChannel() ? EMPTY_DEMO.check(channel, firstOnly) : Promise.resolve({ state: "off" }))),
  /** Downloads and installs `version` from `channel`; `older` only for an explicit switch to an older build. */
  async install(channel: Channel, version: string, older: boolean, onProgress: (done: number, total: number | null) => void): Promise<void> {
    if (!inTauri) throw new Error("updates aren't available in dev builds");
    const { Channel: Ipc } = await import("@tauri-apps/api/core");
    const progress = new Ipc<{ done: number; total: number | null }>();
    progress.onmessage = (p) => onProgress(p.done, p.total);
    await invoke("updates_install", { channel, version, older, progress });
  },
  /** Starts the new build (the process plugin's restart). */
  restart: (): Promise<void> => (inTauri ? invoke("plugin:process|restart") : Promise.resolve(location.reload())),
};

export const tennoscope = {
  /** Linux's Yama ptrace_scope: above 0, TennoScope can't read the game's memory. Null: no such limit. */
  ptraceScope: (): Promise<number | null> => (inTauri ? invoke<number | null>("ptrace_scope") : Promise.resolve(null)),
  status: (): Promise<TennoscopeStatus | null> => (inTauri ? invoke("tennoscope_status") : devTennoscope()),
  /**
   * The program MyOrbiter starts as TennoScope, picked in a native file dialog that MyOrbiter's Rust
   * side opens: the page never names one. Null when the dialog was closed without a choice. Kept
   * by the Rust side, which refuses anything not named like TennoScope.
   */
  chooseProgram: (): Promise<TennoscopeStatus | null> => (inTauri ? invoke("tennoscope_choose_program") : Promise.resolve(null)),
  /** MyOrbiter finds TennoScope again, forgetting the program chosen in the dialog. */
  forgetProgram: (): Promise<TennoscopeStatus | null> => (inTauri ? invoke("tennoscope_forget_program") : devTennoscope()),
  /** `force`: Start was pressed, so it starts even while MyOrbiter waits out a restart or has stopped trying. */
  start: (force = false): Promise<TennoscopeStatus | null> => (inTauri ? invoke("tennoscope_start", { force }) : devTennoscope()),
  show: (): Promise<void> => (inTauri ? invoke("tennoscope_show") : Promise.resolve()),
  ask: (ask: TennoscopeAsk): Promise<void> => (inTauri ? invoke("tennoscope_ask", { ask }) : Promise.resolve()),
  /** The last time TennoScope's log says it failed to start, and why (Unix ms, UTC). */
  failure: (dataDir: string): Promise<{ at: number; message: string } | null> => (inTauri ? invoke("tennoscope_failure", { dir: dataDir || null }) : Promise.resolve(null)),
};

/** The reward cards a patched TennoScope read off the screen (empty once it closes), or null. */
// ---------------------------------------------------------------- desktop

// ---------------------------------------------------------------- the log

/** A line for MyOrbiter's log (see applog.rs): the desktop app writes it; in a browser, the console. */
export function logLine(level: "info" | "warn" | "error", area: string, message: string) {
  if (inTauri) void invoke("log_line", { level, area, message }).catch(() => {});
  else if (level !== "info") console[level === "error" ? "error" : "warn"](`[${area}] ${message}`);
}

/** Where MyOrbiter's and TennoScope's logs are (null: none yet, or not the desktop app). */
export async function logFolders(dataDir: string): Promise<{ myorbiter: string | null; tennoscope: string | null }> {
  return inTauri ? invoke("log_folders", { dir: dataDir || null }) : { myorbiter: null, tennoscope: null };
}

/** A reward card read TennoScope kept (Settings › Developer options); `time` is UTC, `20261213T155058.123Z`. */
export interface KeptCardRead {
  time: string;
  raw: string;
  match: string | null;
  score: number | null;
  cards: number | null;
  slot: number | null;
  screen: string | null;
}

/** The newest 20 kept reward card reads and their folder, under TennoScope's data folder (none in a browser). */
export async function keptCardReads(dataDir: string): Promise<{ folder: string | null; reads: KeptCardRead[] }> {
  return inTauri ? invoke("kept_card_reads", { dir: dataDir || null }) : { folder: null, reads: [] };
}

/**
 * The newest ten trades of the game session as the log follower last read them, with their log
 * lines and the other player's name as PLAYER (core/recentTrades.ts; none in a browser).
 */
export async function recentTrades(): Promise<RecentTrades> {
  return inTauri ? invoke("recent_trades") : { session_start: null, trades: [] };
}

/**
 * What Copy diagnostics says about this machine: the system's name, its kernel, the architecture,
 * and the game log `log` with the home folder written as a tilde (none in a browser).
 */
export async function diagnosticsEnv(log: string | null): Promise<{ os: string; kernel: string | null; arch: string; log: string | null }> {
  return inTauri ? invoke("diagnostics_env", { log }) : { os: "browser", kernel: null, arch: "?", log: null };
}

/** Opens a log folder in the file manager. The app decides where it is (TennoScope's from the saved settings). */
export async function openLogFolder(which: "myorbiter" | "tennoscope"): Promise<void> {
  if (inTauri) await invoke("open_log_folder", { which });
}

// ---------------------------------------------------------------- bug reports

/** The last `lines` lines of MyOrbiter's log, redacted by applog.rs (none in a browser). */
export async function logTail(lines: number): Promise<string[]> {
  return inTauri ? invoke<string[]>("log_tail", { lines }) : [];
}

/**
 * Why MyOrbiter sends nothing except its update check, when a proxy set in the environment
 * (HTTPS_PROXY and the like) is one MyOrbiter can't use (`proxy_problem` in lib.rs); null when
 * none is set or it can be used.
 */
export async function proxyProblem(): Promise<string | null> {
  return inTauri ? invoke<string | null>("proxy_problem") : null;
}

/**
 * Behind a proxy MyOrbiter can't use, the variable whose proxy the update check itself goes
 * through (HTTPS_PROXY and the like: `proxy_update_check` in lib.rs), a name and never an address;
 * null when the check would go straight or fail, or when no such proxy is set.
 */
export async function proxyUpdateCheck(): Promise<string | null> {
  return inTauri ? invoke<string | null>("proxy_update_check") : null;
}

/** This copy's version and the system it runs on, for a bug report. */
export async function reportEnv(): Promise<{ version: string; os: string; arch: string }> {
  if (inTauri) return invoke("report_env");
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const os = /Windows/i.test(ua) ? "windows" : /Mac OS/i.test(ua) ? "macos" : /Linux/i.test(ua) ? "linux" : "unknown";
  return { version: "dev (browser)", os, arch: "" };
}

/** How the window is drawn on Linux (src-tauri/src/rendering.rs): this start's mode, and the saved choice. */
export interface RenderingState {
  linux: boolean;
  now: { mode: "accelerated" | "sharedMemory" | "dmaBuf" | "compat" | "yours"; why: "none" | "chosen" | "afterCrash" | "dmaBufFailed"; nvidia: boolean; wayland: boolean; set: string[]; yours: string[] } | null;
  /** Compatibility rendering saved for the next start. */
  next: boolean;
  /** The experimental DMA-BUF frames (NVIDIA) saved for the next start. */
  dmabuf: boolean;
}
export async function renderingState(): Promise<RenderingState> {
  return inTauri ? invoke<RenderingState>("rendering_state") : { linux: false, now: null, next: false, dmabuf: false };
}
/** Experimental, NVIDIA on Linux: frames handed over as DMA-BUF from the next start, or back to shared memory. */
export async function setDmabufRendering(on: boolean): Promise<void> {
  if (inTauri) await invoke("set_dmabuf_rendering", { on });
}

// ---------------------------------------------------------------- Record timings

/** Where a timing report is taken (timing.rs); null in a browser. */
export async function timingEnv(): Promise<TimingEnv | null> {
  return inTauri ? invoke<TimingEnv>("timing_env") : null;
}
/** Saves a timing report in the log folder; gives the file's name (null in a browser). */
export async function saveTimingReport(text: string): Promise<string | null> {
  return inTauri ? invoke<string>("timing_save_report", { text }) : null;
}
/** Compatibility rendering on or off, from the next start. */
export async function setCompatRendering(on: boolean): Promise<void> {
  if (inTauri) await invoke("set_compat_rendering", { on });
}

/**
 * A desktop notification (App's `tell` decides when). `id`: its entry in the history, so clicking
 * it opens what it's about (see onNoticeOpen). `actions`: buttons beside Open, as [action, label]
 * (a sale's "Give +rep"); pressing one tells the page (onNoticeAction) without bringing MyOrbiter up.
 * Linux and Windows. Resolves once the desktop's notification service took it, and rejects with why
 * it didn't (what became of it is written on its history entry). In the browser dev mode it's
 * logged and rejects: there's no desktop to send to.
 */
export async function notify(summary: string, body: string, id?: string, actions: [string, string][] = []): Promise<void> {
  if (inTauri) {
    // Resolves once the desktop's notification service took it; rejects with why not.
    await invoke("notify", { summary, body, id: id ?? null, actions }).catch((e) => {
      throw new Error(errorText(e));
    });
  } else {
    // A browser has no desktop to send to (the demo, the tests): the console stands in, and the caller is told.
    console.info(`[notification] ${summary}: ${body}${actions.length ? ` [${actions.map((a) => a[1]).join("] [")}]` : ""}`);
    throw new Error("only the desktop app can send them");
  }
}

/**
 * What is made before MyOrbiter quits, its window reloads or an update restarts it: removals still
 * inside their five-second Undo (undo.svelte.ts), and Sold clicks on Orders still inside their
 * wait or being sent (soldWait.svelte.ts). A function may return a promise: a sale being sent,
 * waited for.
 */
const beforeQuit = new Set<() => void | Promise<unknown>>();
/** Runs `f` when MyOrbiter quits or reloads, before the settings are saved; the returned function stops that. */
export function whenQuitting(f: () => void | Promise<unknown>): () => void {
  beforeQuit.add(f);
  return () => void beforeQuit.delete(f);
}

/**
 * How long leaving waits for a sale being sent to warframe.market. The window's X gives the page
 * 2 s before the app quits anyway (`QUIT_GRACE` in src-tauri/src/lib.rs): this and the saves
 * around it fit inside that. A sale not answered by then is told at the next start, from the
 * record Orders saved before the wait (core/soldOut.ts).
 */
export const LEAVE_WAIT = 1200;
/**
 * The most a second quit (Ctrl+Q, then the window's X) or an update's install or restart is held by leaving,
 * counted from when leaving began: the wait, and room for the saves around it. Still inside the
 * X's 2 s. The first quit or reload waits for its own save, as it always did; a save handed to the
 * app before it is waited for until this long after that (flushSettings).
 */
export const LEAVE_CAP = LEAVE_WAIT + 500;
const aTurn = () => new Promise((r) => setTimeout(r, 0));
/** `p`, or nothing after `ms`, whichever comes first. */
function heldAtMost(p: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<void>((r) => (timer = setTimeout(r, Math.max(0, ms))))]).finally(() => clearTimeout(timer));
}
let leavingNow: Promise<void> | null = null;
/** When the leaving under way stops holding a second quit or a restart (its start, plus the cap). */
let leaveEnds = 0;
/** Something was clicked while leaving (madeWhileLeaving): leaving takes it in. */
let lateWork = false;
/** The window stays after all (stayed), until the next leaving begins. */
let stayedOn = false;
const onStay = new Set<() => void>();
/**
 * What quitting and Reload the window do before the page goes: everything waiting is made, a sale
 * being sent is waited for until `wait` ms after the start, and the settings are saved. A second
 * call while one runs (Ctrl+Q, then the window's X) joins the first, so the first's wait isn't cut
 * short, and is held no longer than the first's cap, even by a save that hangs. `save`: how the
 * settings are saved (flushSettings; a test gives one that hangs or fails).
 */
export function beforeLeaving(wait = LEAVE_WAIT, save: () => Promise<unknown> = flushSettings): Promise<void> {
  // A quit joining a leaving still held (a save that hangs) after the window stayed: leaving again.
  stayedOn = false;
  if (leavingNow) return heldAtMost(leavingNow, leaveEnds - Date.now());
  leaveEnds = Date.now() + wait + (LEAVE_CAP - LEAVE_WAIT);
  const p = leave(wait, save).finally(() => {
    if (leavingNow === p) leavingNow = null;
  });
  return (leavingNow = p);
}
/** Resolves once the leaving under way, if any, has ended, whatever became of it (the tests start each after the last one's). */
export const leavingOver = (): Promise<void> => (leavingNow ? leavingNow.then(() => {}, () => {}) : Promise.resolve());
/** MyOrbiter is quitting, reloading or making what waits before an update's install or restart: a Sold clicked now is made at once (madeWhileLeaving). */
export const leaving = () => leavingNow != null && !stayedOn;
/** An update is on its way, from the step before its install (beforeUpdating) until the window stays after all (stayed). */
let updating = false;
/**
 * The window is going, or goes once the update under way is installed, its download included: a
 * Sold that fails now is kept for the next start (core/soldOut.ts), its row going with the window.
 * `leaving` is false during the download, where a Sold still waits for its Undo.
 */
export const windowGoing = () => leaving() || updating;
/**
 * A Sold or an Undo removal clicked while MyOrbiter is already leaving: true then, and the caller
 * makes it at once rather than after its wait, which would outlast the window; leaving takes it in
 * (another round of what waits, and another save). False otherwise, and nothing changes.
 */
export function madeWhileLeaving(): boolean {
  if (!leaving()) return false;
  lateWork = true;
  return true;
}
/** Runs `f` when the window stays after a leaving step after all (stayed); the returned function stops that. */
export function whenStaying(f: () => void): () => void {
  onStay.add(f);
  return () => void onStay.delete(f);
}
/**
 * The window stays after all: an update stopped (no longer on offer, the save before the install,
 * the install or the restart failed). From here on nothing counts as leaving, until a quit or another update, and a
 * failure kept for the next start, which its row shows, is let go (whenStaying).
 */
export function stayed() {
  stayedOn = true;
  updating = false;
  for (const f of [...onStay]) {
    try {
      f();
    } catch (e) {
      console.error("letting go of what was kept for the next start failed", e);
    }
  }
}
/**
 * Update and restart, before the install begins (on Windows the installer closes MyOrbiter
 * itself) and again before the restart: what waits is made as quitting does, held no longer than
 * the cap, and the update goes ahead whatever becomes of this step. From here on the window is
 * going (windowGoing), until it stays after all (stayed).
 */
export function beforeUpdating(save: () => Promise<unknown> = flushSettings): Promise<void> {
  updating = true;
  let p: Promise<void>;
  try {
    p = beforeLeaving(LEAVE_WAIT, save);
  } catch (e) {
    p = Promise.reject(e);
  }
  return heldAtMost(
    p.catch((e) => console.error("making what waits before the update failed", e)),
    leaveEnds - Date.now(),
  );
}
/** The functions set with whenQuitting, run: the sends they hand back, each caught. */
function runHooks(): Promise<unknown>[] {
  const out: Promise<unknown>[] = [];
  for (const f of [...beforeQuit]) {
    try {
      const r = f();
      if (r) out.push(r.catch((e) => console.error("a sale being sent failed at quit", e)));
    } catch (e) {
      console.error("a waiting removal failed at quit", e);
    }
  }
  return out;
}
async function leave(wait: number, save: () => Promise<unknown>) {
  const until = Date.now() + wait;
  lateWork = false;
  // Something removed and then Ctrl+Q within the Undo's five seconds stays removed: the change is
  // made, and the page's save effects are given a turn to take it (persist.svelte.ts). One that
  // fails is logged and stops neither the others, the save nor the quit. A Sold or a removal
  // clicked meanwhile is made at once (madeWhileLeaving), and taken in by another round while
  // the wait lasts.
  for (let round = 0; beforeQuit.size && round < 3; round++) {
    const out = runHooks();
    // What the round itself sent isn't late.
    lateWork = false;
    await aTurn();
    if (out.length) {
      // The record of each sale being sent is saved before the wait: if the app goes before the
      // answer (the window's X quits 2 s on), the next start finds it and tells the player.
      await save();
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all(out), new Promise((r) => (timer = setTimeout(r, Math.max(0, until - Date.now()))))]);
      clearTimeout(timer);
      // The answers' changes (the sale logged, its record taken away) reach the save.
      await aTurn();
    }
    if (!lateWork || Date.now() >= until) break;
  }
  // A change from the last 300 ms would otherwise be lost.
  await save();
  // Something clicked during that save: its change (a record, a removal) is saved too.
  if (lateWork) {
    lateWork = false;
    await aTurn();
    await save();
  }
}

/** Quit MyOrbiter (Ctrl+Q, or the window's X), closing the TennoScope it started. */
export async function quit() {
  await beforeLeaving();
  if (inTauri) await invoke("quit");
}

/**
 * The window's X: the desktop app holds the window open and sends "quit-requested" (see
 * `on_close_requested` in src-tauri/src/lib.rs); this saves and quits as Ctrl+Q does. If the page
 * doesn't get that far within 2 s, the app quits without it. Resolves to a function that stops
 * listening.
 */
export async function quitOnWindowClose(): Promise<() => void> {
  if (!inTauri) return () => {};
  try {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen("quit-requested", () => {
      quit().catch((e) => console.error("quitting failed", e));
    });
  } catch (e) {
    // The X still closes MyOrbiter, 2 s later and without the last changes.
    console.error("can't hear the window close", e);
    return () => {};
  }
}

/**
 * Calls `onwait` with when the next riven search goes (unix ms) each time one has to wait for
 * warframe.market's contract budget (10 a minute, market.rs). Resolves to a way to stop.
 */
export async function onSearchWait(onwait: (until: number) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<number>("market-search-wait", (e) => onwait(e.payload));
}

/**
 * Sets the riven key (see `set_riven_key`), or none with "". Resolves to why it couldn't be set,
 * or null. Each press calls `onpress`.
 */
let rivenKeyListener: Promise<() => void> | null = null;
export async function setRivenKey(key: string, onpress: () => void): Promise<string | null> {
  if (!inTauri) return null;
  rivenKeyListener ??= import("@tauri-apps/api/event").then(({ listen }) => listen("riven-key", () => onpress()));
  try {
    await invoke("set_riven_key", { key: key.trim() || null });
    return null;
  } catch (e) {
    return errorText(e);
  }
}

/**
 * The reward screen's cards as TennoScope read them, if it wrote any, and why there are none when
 * that's known: no private folder for the shared files, or a card file that
 * can't be read (bridge.rs, `CardsPoll`).
 */
export async function rewardCards(): Promise<{ cards: ScreenCards | null; trouble?: string | null }> {
  if (inTauri) return invoke<{ cards: ScreenCards | null; trouble?: string | null }>("reward_cards");
  const res = await fetch("/dev-reward-screen.json").catch(() => null);
  return { cards: res?.ok && res.headers.get("content-type")?.includes("json") ? await res.json() : null };
}

/** MyOrbiter's pick, for TennoScope's overlay. Only the desktop app writes it. */
export async function writeRewardPick(pick: RewardPickFile): Promise<void> {
  if (inTauri) await invoke("write_reward_pick", { pick });
}

export interface ScreenCards {
  /** Unix ms when TennoScope read the screen. */
  at: number;
  cards: string[];
  /** The live prices TennoScope's overlay shows on the cards, by card name, once it has them. */
  prices?: Record<string, number>;
}

/** What TennoScope's overlay reads: one entry per card, in screen order. */
export interface RewardPickFile {
  at: number;
  cards: string[];
  scores: number[];
  best: number | null;
  reasons: string[][];
  /** Where each can still be had (Prime Resurgence included); null for what isn't a Prime part. */
  vault: ("vaulted" | "resurgence" | "farmable" | null)[];
}

/** The overlay write under way, if one is: each waits for the one before. */
let overlayWrite: Promise<unknown> = Promise.resolve();
/**
 * Your overlay settings, for TennoScope. Only the desktop app writes them. One at a time, in the
 * order they're made: the Rust side writes off the main thread, where two at once could finish
 * the wrong way round and leave TennoScope with settings already changed. With them goes the
 * developer options that keep pictures of poorly read reward cards (`keepCardPictures`) and raise
 * TennoScope's log to its debug lines (`detailedLogging`); see overlayPrefsOf.
 */
export function writeOverlayPrefs(prefs: OverlaySettings & { keepCardPictures?: boolean; detailedLogging: boolean }): Promise<void> {
  if (!inTauri) return Promise.resolve();
  const next = overlayWrite.catch(() => {}).then(() => invoke<void>("write_overlay_prefs", { prefs }));
  overlayWrite = next;
  return next;
}

/**
 * What goes in the overlay settings file. `detailedLogging` always, so the first write after a
 * start turns it off. `keepCardPictures` only once the saved settings were read whole (`trusted`,
 * settingsReadWhole): before that, or when the file couldn't be read or was damaged and moved
 * aside, the default `false` would have TennoScope remove every kept picture, so the key is left
 * out, which TennoScope takes as saying nothing.
 */
export function overlayPrefsOf(overlay: OverlaySettings, keepCardPictures: boolean, detailedLogging: boolean, trusted: boolean): OverlaySettings & { keepCardPictures?: boolean; detailedLogging: boolean } {
  return trusted ? { ...overlay, keepCardPictures, detailedLogging } : { ...overlay, detailedLogging };
}

/** What went to TennoScope's overlay settings file this start (see overlayGoes). */
export interface OverlayWrites {
  /** On a start whose saved settings weren't read whole: the overlay settings as loaded, held back. Null once anything may go. */
  held?: string | null;
  /** The last ones written (or being written). */
  last: string;
}

/**
 * Whether the overlay settings `key` (overlayPrefsOf, as JSON) are written now. Nothing before the
 * saved settings are loaded: the defaults would replace the overlay settings the file holds. When
 * they weren't read whole (`whole` false: the file couldn't be read, or was damaged and moved aside),
 * the usual settings stand in for them, so the file is left as it is until the player changes
 * something; from then on every change goes. Detailed logging isn't turned off by such a start
 * then: a TennoScope started after it turns it off at its own start, but one still running from
 * before keeps it until the player changes an overlay setting or TennoScope restarts.
 */
export function overlayGoes(w: OverlayWrites, loaded: boolean, whole: boolean, key: string): boolean {
  if (!loaded) return false;
  if (w.held === undefined) w.held = whole ? null : key;
  if (key === w.held || key === w.last) return false;
  w.held = null;
  w.last = key;
  return true;
}

/** A riven cycle for TennoScope to show over the game (see core/rivens.ts, cycleOverlay). */
export async function writeRivenCycle(cycle: unknown): Promise<void> {
  if (inTauri) await invoke("write_riven_cycle", { cycle });
}

/**
 * A pass over TennoScope's own logs: what they are now (`key`), and every relic reward screen in
 * them, oldest first, or null when no log file changed since the pass whose key was given.
 */
export interface LoggedScreens {
  key: string;
  screens: LoggedScreen[] | null;
}

/** The relic reward screens in TennoScope's own logs, unless none changed `since` (see crates/myorbiter-data/src/reward_log.rs). */
export async function rewardScreens(dataDir: string, since: string | null = null): Promise<LoggedScreens> {
  if (inTauri) return invoke<LoggedScreens>("reward_screens", { dir: dataDir || null, since });
  const res = await fetch("/dev-reward-screens.json").catch(() => null);
  return { key: "", screens: res?.ok && res.headers.get("content-type")?.includes("json") ? await res.json() : [] };
}

/** Warframe's display mode from its EE.cfg ("MODE_BORDERLESS", "MODE_FULLSCREEN"…), when known. */
export async function warframeWindowMode(eeLog: string): Promise<string | null> {
  return inTauri ? invoke<string | null>("warframe_window_mode", { path: eeLog || null }).catch(() => null) : null;
}

/** TennoScope's overlay on a solid background from its next start (see settings.tennoscope). */
export async function tennoscopeOpaqueOverlay(on: boolean): Promise<void> {
  if (inTauri) await invoke("tennoscope_opaque_overlay", { on }).catch(() => {});
}

export async function missionState(eeLog: string): Promise<MissionState | null> {
  if (inTauri) return invoke<MissionState | null>("mission_state", { path: eeLog || null });
  const res = await fetch("/dev-mission.json").catch(() => null);
  const m: MissionState | null = res?.ok ? await res.json() : null;
  const stand = demoStandIn();
  return m && stand ? { ...m, signed_in: standInSignedIn(stand) ? 1 : null } : m;
}

// Item artwork goes through MyOrbiter's local cache, its own "img" protocol. Windows' webview
// (WebView2) only reaches an app's protocol as http://img.localhost; Linux and macOS take
// img://localhost. In the browser dev mode it comes straight from WFCD.
export const onWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
const IMG_BASE = onWindows ? "http://img.localhost/" : "img://localhost/";
/** An item's WFCD artwork: a thumbnail, or the larger copy cards and the details sheet show. */
// "wfm." names are warframe.market's own thumbnails (the Market page, for items WFCD has no art for).
export const imageUrl = (file: string, large = false) =>
  inTauri
    ? `${IMG_BASE}${large ? "l/" : ""}${encodeURIComponent(file)}`
    : file.startsWith("wfm.")
      ? `https://warframe.market/static/assets/items/images/en/thumbs/${encodeURIComponent(file.slice(4))}`
      : `https://raw.githubusercontent.com/WFCD/warframe-items/master/data/img/${encodeURIComponent(file)}`;

// ---------------------------------------------------------------- warframe.market (own sign-in)

import type { BookOrder, MarketItem, Me, MyOrder } from "./core/market";
import { errorText } from "./core/errorText";

export interface MarketAccount {
  linked: boolean;
  backing: "keyring" | "file";
  profile: Me | null;
  error: string | null;
}

const needApp = () => Promise.reject(new Error("warframe.market needs the desktop app (not the browser dev mode)"));

/** Browser dev mode only: public/dev-market.json fakes a signed-in account and its orders. */
const devMarket = async (): Promise<{ account: MarketAccount; orders: MyOrder[] } | null> => {
  const res = await fetch("/dev-market.json").catch(() => null);
  return res?.ok && res.headers.get("content-type")?.includes("json") ? res.json() : null;
};
/** Browser dev mode only: /dev-books.json, order books by item slug, read once; null without one. */
let devBooksRead: Promise<Record<string, BookOrder[]> | null> | null = null;
const devBooks = () =>
  (devBooksRead ??= fetch("/dev-books.json")
    .then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? (r.json() as Promise<Record<string, BookOrder[]>>) : null))
    .catch(() => null));
/** In the browser dev mode, changes to listings are pretended: nothing reaches warframe.market. */
const devNoop = () => new Promise<void>((done) => setTimeout(done, 40));

/** A player on warframe.market, from their public profile. */
export interface MarketUser {
  ingameName: string;
  slug: string;
  reputation: number;
  status: string | null;
}
/** Their warframe.market profile page. */
export const profileUrl = (u: MarketUser) => `https://warframe.market/profile/${encodeURIComponent(u.ingameName)}`;

/** One chat on warframe.market's own messenger. */
export interface ChatSummary {
  id: string;
  with: string;
  unread: number;
  lastUpdate: string;
  lastMessage: string | null;
}

// What warframe.market says that the page draws or announces (a chat's partner and newest message,
// a seller's name, a riven's), cleaned where it comes in (core/untrusted.ts): a character that
// draws nothing or reorders the text around it can't make a name read as another, and a message
// is one line in a notification and the chat strip. Ids and times are left as they are.

/** Chats as the page keeps them. */
export const chatsIn = (list: ChatSummary[]): ChatSummary[] => list.map((c) => ({ ...c, with: cleanName(c.with), lastMessage: cleanMessage(c.lastMessage) }));
/** A player's name in an order, as the page keeps it. */
const userIn = <U extends { ingameName?: string | null }>(u: U): U => (u && typeof u.ingameName === "string" ? { ...u, ingameName: cleanName(u.ingameName) } : u);
/** An item's order book, as the page keeps it. */
export const bookIn = (orders: BookOrder[]): BookOrder[] => (Array.isArray(orders) ? orders.map((o) => (o?.user ? { ...o, user: userIn(o.user) } : o)) : orders);
/** A new order from the live feed, as the page keeps it. */
export const feedOrderIn = (o: import("./core/deals").FeedOrder): import("./core/deals").FeedOrder => (o?.user ? { ...o, user: userIn(o.user) } : o);
/** A player's profile, as the page keeps it. */
export const marketUserIn = (u: MarketUser | null): MarketUser | null => (u ? userIn(u) : u);
/** Riven auctions, as the page keeps them: the seller's name and the riven's. */
// Shape-checked first (core/rivens.ts, rivenAuctionsIn): a listing MyOrbiter can't read is dropped.
export const auctionsIn = (list: unknown): RivenAuction[] => rivenAuctionsIn(list).map((a) => ({ ...a, seller: cleanName(a.seller), name: cleanName(a.name) }));

/** warframe.market's live feed of new orders (src-tauri/src/feed.rs). */
export interface FeedState {
  running: boolean;
  connected: boolean;
  received: number;
  error: string | null;
}

/** A desktop notification was clicked: its id in the history. Resolves to a function that stops listening. */
export async function onNoticeOpen(fn: (id: string) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<string>("notice-open", (e) => fn(e.payload));
}

/** One of a desktop notification's own buttons was pressed (see notify's `actions`): its id in the history and the action. */
export async function onNoticeAction(fn: (id: string, action: string) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ id: string; action: string }>("notice-action", (e) => fn(e.payload.id, e.payload.action));
}

/** Each sell order from the live feed, as it goes up. Resolves to a function that stops listening. */
export async function onMarketOrder(fn: (order: import("./core/deals").FeedOrder) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<import("./core/deals").FeedOrder>("market-order", (e) => fn(feedOrderIn(e.payload)));
}

let devPlatform: Platform = "pc";
export const market = {
  /** Starts (or stops) the live feed of new orders; returns how it's doing. */
  feed: (on: boolean): Promise<FeedState> => (inTauri ? invoke("market_feed", { on }) : Promise.resolve({ running: false, connected: false, received: 0, error: null })),
  /** A player's closed orders on warframe.market (newest first). */
  closedOrders: async (name: string): Promise<import("./core/closedOrders").ClosedOrder[]> => (inTauri ? invoke("market_closed_orders", { name }) : []),
  /** An item's daily closed trades, last 90 days. */
  history: async (slug: string): Promise<import("./core/priceTrend").PricePoint[]> => {
    if (inTauri) return invoke("market_item_history", { slug });
    const res = await fetch(`/dev-history-${slug}.json`).catch(() => null);
    return res?.ok && res.headers.get("content-type")?.includes("json") ? res.json() : [];
  },
  /** Your chats on warframe.market's messenger. */
  chats: async (): Promise<ChatSummary[]> => (inTauri ? chatsIn(await invoke<ChatSummary[]>("market_chats")) : []),
  feedState: (): Promise<FeedState> => (inTauri ? invoke("market_feed_state") : Promise.resolve({ running: false, connected: false, received: 0, error: null })),
  /** A trade partner's warframe.market profile by in-game name; null when there's no such account. */
  user: async (name: string): Promise<MarketUser | null> =>
    inTauri ? marketUserIn(await invoke<MarketUser | null>("market_user", { name })) : { ingameName: name, slug: name.toLowerCase(), reputation: 3, status: "offline" },
  /** The review you've left a player: 1 for +rep, -1 for a report, null for none. */
  myReview: (name: string): Promise<number | null> => (inTauri ? invoke("market_my_review", { name }) : Promise.resolve(null)),
  /** +rep: a positive review with your message, from your account. */
  giveRep: (name: string, text: string): Promise<void> => (inTauri ? invoke("market_give_rep", { name, text }) : Promise.resolve()),
  account: async (): Promise<MarketAccount> =>
    inTauri ? invoke<MarketAccount>("market_account").then((a) => (a.error ? { ...a, error: waitWords(a.error) } : a)) : ((await devMarket())?.account ?? { linked: false, backing: "file", profile: null, error: null }),
  signIn: (email: string, password: string): Promise<Me> => (inTauri ? invoke("market_sign_in", { email, password }) : needApp()),
  useToken: (token: string): Promise<Me> => (inTauri ? invoke("market_use_token", { token }) : needApp()),
  signOut: (): Promise<void> => (inTauri ? invoke("market_sign_out") : Promise.resolve()),
  items: async (): Promise<MarketItem[]> => {
    if (inTauri) return marketItemsOf(await invoke<unknown>("market_items"));
    const res = await fetch("/dev-market-items.json").catch(() => null);
    return res?.ok && res.headers.get("content-type")?.includes("json") ? marketItemsOf(await res.json()) : [];
  },
  myOrders: async (): Promise<MyOrder[]> => (inTauri ? invoke("market_my_orders") : ((await devMarket())?.orders ?? needApp())),
  rivenMeta: async (): Promise<RivenMeta> =>
    rivenMetaOf(await (inTauri ? invoke<unknown>("market_riven_meta") : fetch("/dev-rivens.json").then((r) => (r.ok ? r.json() : Promise.reject(new Error("no riven data in the browser")))))),
  rivenAuctions: async (weapon: string, positive: string[], negative: string | null): Promise<RivenAuction[]> =>
    auctionsIn(
      await (inTauri
        ? invoke<RivenAuction[]>("market_riven_auctions", { weapon, positive, negative })
        : fetch("/dev-auctions.json").then((r) => (r.ok ? r.json() : Promise.reject(new Error("warframe.market can only be searched from the desktop app"))))),
    ),
  /** Your riven auctions (raw; see parseMyAuctions). In the browser dev mode, /dev-market.json's `auctions`, or none. */
  myAuctions: async (): Promise<unknown> => (inTauri ? invoke("market_my_auctions") : ((await devMarket()) as { auctions?: unknown } | null)?.auctions ?? []),
  createAuction: (auction: { starting_price: number; buyout_price: number | null; minimal_reputation: number; private: boolean; note: string; item: import("./core/rivens").AuctionItem }): Promise<unknown> =>
    inTauri ? invoke("market_create_auction", { auction }) : needApp(),
  updateAuction: (id: string, change: { starting_price: number; buyout_price: number | null; minimal_reputation: number; private: boolean; note: string }): Promise<unknown> =>
    inTauri ? invoke("market_update_auction", { id, change }) : needApp(),
  closeAuction: (id: string): Promise<void> => (inTauri ? invoke("market_close_auction", { id }) : needApp()),
  /** Which platform's market to use from now on. */
  setPlatform: (platform: Platform): Promise<void> => {
    devPlatform = platform;
    return inTauri ? invoke("market_platform", { platform }) : Promise.resolve();
  },
  book: async (slug: string): Promise<BookOrder[]> => {
    if (inTauri) return bookIn(await invoke<BookOrder[]>("market_order_book", { slug }));
    // Browser dev mode with /dev-books.json (the demo account has one): its books stand in for
    // the whole market, and an item it hasn't got has nobody selling.
    const kept = await devBooks();
    if (kept) return bookIn(kept[slug] ?? []);
    const res = await fetch(`https://api.warframe.market/v2/orders/item/${slug}`, { headers: { Platform: devPlatform, Crossplay: "true" } });
    return bookIn((await res.json()).data);
  },
  // `on`, in each change below: the platform it was asked on, which the request names even when the
  // platform changes before it goes.
  create: (order: { itemId: string; platinum: number; quantity: number; rank?: number | null; subtype?: string | null; visible?: boolean; type?: "sell" | "buy" }, on: Platform): Promise<MyOrder> =>
    inTauri ? invoke("market_create", { order, on }) : devNoop().then(() => ({ id: `dev-${Date.now()}`, itemId: order.itemId, type: order.type ?? "sell", platinum: order.platinum, quantity: order.quantity, rank: order.rank ?? null, subtype: order.subtype ?? null, visible: true, updatedAt: null })),
  update: (id: string, change: { platinum?: number; quantity?: number; visible?: boolean }, on: Platform): Promise<void> =>
    inTauri ? invoke("market_update", { id, change, on }) : devNoop(),
  remove: (id: string, on: Platform): Promise<void> => (inTauri ? invoke("market_delete", { id, on }) : devNoop()),
  /** warframe.market's own "Sold": records the sale on your profile and lowers or closes the order. */
  close: (id: string, quantity: number, on: Platform): Promise<void> => (inTauri ? invoke("market_close", { id, quantity, on }) : devNoop()),
};

// ------------------------------------------------------------------ Nox's Frame builds

/** A pasted build code unpacked in the browser (dev mode only; the app unpacks it in Rust). */
async function decodeNoxInBrowser(code: string): Promise<unknown> {
  const body = code.trim().replace(/^NFB1:/, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (body === code.trim() || typeof DecompressionStream === "undefined") throw new Error("not a Nox's Frame build code");
  const bin = atob(body + "=".repeat((4 - (body.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return JSON.parse(await new Response(stream).text());
}

const needAppForNox = (): Promise<never> => Promise.reject(new Error("Reading Nox's Frame needs the MyOrbiter app"));

/**
 * Nox's Frame through the Rust side (src-tauri/src/noxsframe.rs): spaced 3 s apart, kept a week.
 * Hand it to makeNox (core/builds/noxsframe.ts).
 */
export const noxFetcher: NoxFetcher = {
  list: (item, refresh = false) => (inTauri ? invoke<NoxAnswer<NoxListing[]>>("nox_item_builds", { item, refresh }) : needAppForNox()),
  build: (path, opts = {}) => (inTauri ? invoke<NoxAnswer<NoxPage> | null>("nox_build", { path, refresh: opts.refresh === true, cachedOnly: opts.cachedOnly === true }) : opts.cachedOnly ? Promise.resolve(null) : needAppForNox()),
  decode: (code) => (inTauri ? invoke<unknown>("nox_decode_code", { code }) : decodeNoxInBrowser(code)),
};
