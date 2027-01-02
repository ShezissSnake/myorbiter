<script lang="ts">
  import { DAILY_PRICE } from "../core/dailyPrice";
  import { shownPage, whileShown, whileShownEvery } from "../pane.svelte";
  import { links, openUrl } from "../links.svelte";
  import { MARKET_LINE, MARKET_SITE } from "../core/setupWizard";
  import { proxy } from "../proxy.svelte";
  import Opening from "../ui/Opening.svelte";
  import Fold from "../ui/Fold.svelte";
  import GameIcon from "../ui/GameIcon.svelte";
  import { MAX_PLAT, MAX_QTY, rowChange, typedQuantity, wholeIn, type RowEdit } from "../core/amounts";
  import { tradeAllowance, tradesADay } from "../core/tradeLimit";
  import { until } from "../core/traders";
  import { hideMinutesOf, hidesOf } from "../core/lastCopy";
  import { onDestroy, untrack } from "svelte";
  import type { Model } from "../core/model";
  import { MAX_SAVED_PRICE, settingsNotRead, whenStaying, windowGoing, type AdviceSettings, type Sale, type MarketSettings, type OrderSortKey } from "../backend";
  import { aboveCrack, heldFor, holdings, isPaused, listingKey, overListed, floorTyped, typedFloor, withOwnFloor, wtsLines, type MarketItem, type MyOrder, type Plan } from "../core/market";
  import { heldPricesWords, LISTING_LIMIT, minimumForItem, orderLimit, unreadAuctionWords, unreadListingWords, unreadRepriceWords } from "../core/bulk";
  import { KEEP_UNCHECKED_WARNING, keepUnchecked, offersMore, raiseLine } from "../core/listGuard";
  import { listingTag, noInventoryRead } from "../core/listGuard";
  import { holdWords, missingPart, twiceListed, usedOf, usedTag, usedWhy } from "../core/usedCopy";
  import { minimumOf, minimumsText } from "../core/sparesRules";
  import { BAND_WORDS, GREY_AREA } from "../core/drift";
  import { asksWhy, unchangedWhy } from "../core/willSet";
  import { FAR_TOO_LOW_PLAT, FAR_TOO_LOW_SHARE, farTooLow, followedAsks, goesFor, tooLowTitle, usualPrice, usualWords, type Usual } from "../core/farTooLow";
  import { AUTO_CHECK_LINE, AUTO_REP_LINE, AUTO_REP_SHORT, AUTO_TRADES_LINE, AUTO_TRADES_SHORT, LAST_COPY_LINE, autoApplyLine, autoApplyShort, autoCheckShort } from "../core/automation";
  import { SYNC_READS_NOW } from "../core/fullModeOff";
  import { AUTO_FLOOR_SHARE } from "../core/approved";
  import { EVERY_CHOICES, everyWords, nextCheckShown, nextCheckWhy, whenWords } from "../core/schedule";
  import { arcaneRows, saveForSets, spareOf } from "../core/views";
  import { drops } from "../drops.svelte";
  import { crackAdvice, crackFigures, leansWords } from "../core/crackWords";
  import { mkt } from "../marketStore.svelte";
  import { hiddenUnderNow, hideLabel, hidePriceTyped, leftWords, showBackLabel, shownLines, shownWord, underPrice, type ShownAgain, type ToldLine } from "../core/hideUnder";
  import HelpMark from "../ui/HelpMark.svelte";
  import RivenSoldBand from "../ui/RivenSoldBand.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import Vessel from "../ui/Vessel.svelte";
  import Named from "../ui/Named.svelte";
  import P from "../ui/P.svelte";
  import Chip from "../ui/Chip.svelte";
  import Presence from "../ui/Presence.svelte";
  import Toggle from "../ui/Toggle.svelte";
  import { sparesSummary } from "../sparesSummary.svelte";
  import { flip, leave, opens, OUT_CSS, calm, SETTLE } from "../motion";
  import Check from "../ui/Tick.svelte";
  import Metal from "../ui/Metal.svelte";
  import Icon from "../ui/Icon.svelte";
  import IconButton from "../ui/IconButton.svelte";
  import { named, refocus } from "../ui/refocus";
  import SendAnyway from "../ui/SendAnyway.svelte";
  import PriceHistory from "../ui/PriceHistory.svelte";
  import ProgressButton from "../ui/ProgressButton.svelte";
  import CopyButton from "../ui/CopyButton.svelte";
  import { Job, JobError } from "../job.svelte";
  import { rivens } from "../rivenStore.svelte";
  import type { MyAuction, RivenAuction } from "../core/rivens";
  import { estimateWords, priceTag } from "../core/auctionWords";
  import { estimateListed } from "../core/rivenModel";
  import { copiesLeftToSend, markTradeSale, readAnswers, SOLD_COULDNT, SOLD_MAYBE, soldAfterUnmarked, soldAnswers, soldChecked, soldDoubtWords, soldElsewhere, soldQuestion, soldUnclear, soldWaited, tradeSaleAsk, tradesLogged, tradesMarked, withSold, type SoldListing } from "../core/soldMarks";
  import { soldAnswered, soldFailure, soldSettled, soldStayed, soldWaitOver, withSoldOut, withSoldWaiting } from "../core/soldOut";
  import { SOLD_WAIT, SoldWaits, sendRecorded } from "../soldWait.svelte";
  import { RowWork, soldOnRow, type RowWords } from "../rowWork.svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { errorText } from "../core/errorText";

  // console: you play on a console or phone, so MyOrbiter can't see what you hold. New listing then
  // finds anything warframe.market trades, and what needs your inventory (spares, "Listed more than you can deliver") is left out.
  let { model, settings = $bindable(), advice, console = false, masteryRank = null, whispers = [], go = () => {} }: { model: Model; settings: MarketSettings; advice: AdviceSettings; console?: boolean; masteryRank?: number | null; whispers?: { name: string; uptime: number; at: number | null }[]; go?: (to: string) => void } = $props();

  // Remove all my listings, kept away from the buttons pressed every day: it asks first, with the
  // safe choice focused, so Esc or Enter keeps them.
  const removeJob = new Job();
  let confirmRemoveAll = $state(false);
  const removeFill = () => (mkt.op === "Removing every listing" && mkt.progress?.total ? mkt.progress.done / mkt.progress.total : null);
  const removeCount = () => (mkt.op === "Removing every listing" && mkt.progress ? `Removing ${mkt.progress.done}/${mkt.progress.total}` : "Removing…");
  function removeAll() {
    // A Sold that may have gone through waits for the read that tells: copies taken off now would read as that Sold gone.
    if (rowWork.anyChecking()) return;
    void removeJob.run(async () => {
      const r = await mkt.removeAll();
      if (!r) return null;
      const e = mkt.errorOf("Removing every listing");
      if (e) throw new JobError("Stopped", e);
      if (r.failed) throw new JobError(`${r.failed} failed`, `${r.done} removed, ${r.failed} couldn't be: Activity below says why`);
      return `${r.done} removed`;
    });
  }
  const keepOnEsc = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    confirmRemoveAll = false;
  };
  // Who a private chat opened with this game session (from EE.log, which logs neither the message nor who wrote first), newest first.
  const whisperers = $derived(
    [...new Map([...whispers].sort((a, b) => (a.at ?? a.uptime) - (b.at ?? b.uptime)).map((w) => [w.name, w])).values()].reverse().slice(0, 8),
  );
  const agoWord = (at: number | null) => (at == null ? "" : (() => { const m = Math.max(0, Math.round((minute / 1000 - at) / 60)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`; })());
  // The daily trade limit (core/tradeLimit.ts), refreshed each minute.
  let minute = $state(Date.now());
  $effect(() => whileShownEvery("market", 60_000, () => (minute = Date.now()), () => minute));
  const trades = $derived(tradeAllowance(settings.trades, masteryRank, minute));
  // Arcanes you're still collecting copies of to max: an unranked listing of one works against that.
  const collecting = $derived(console ? new Map<string, { copies: number; needed: number }>() : new Map(arcaneRows(model).filter((a) => !a.complete && a.copies > 0).map((a) => [a.name, { copies: a.copies, needed: a.needed }])));

  let email = $state("");
  let password = $state("");
  let token = $state("");
  let how = $state<"password" | "token">("password");
  let search = $state("");

  const orders = $derived.by(whileShown("market", () => [...mkt.orders].sort((a, b) => (mkt.item(a.itemId)?.name ?? "").localeCompare(mkt.item(b.itemId)?.name ?? ""))));
  // The table's order: by name until you click a column (kept). Ties stay in name order.
  const sortBy = $derived(settings.ordersSort ?? { key: "name" as OrderSortKey, desc: false });
  function sortOn(key: OrderSortKey) {
    // A number column starts high-first; the name column A to Z.
    settings.ordersSort = sortBy.key === key ? { key, desc: !sortBy.desc } : { key, desc: key !== "name" };
  }
  const sortValue = (o: MyOrder): number | string | null => {
    switch (sortBy.key) {
      case "name": return mkt.item(o.itemId)?.name ?? "";
      case "qty": return o.quantity;
      case "price": return o.platinum;
      case "total": return o.platinum * o.quantity;
      case "cheapest": return planOf(o)?.competitor.price ?? null;
      case "change": { const p = planOf(o); return p?.change ? p.target - o.platinum : null; }
    }
  };
  const sortedOrders = $derived.by(() => {
    const dir = sortBy.desc ? -1 : 1;
    // A ghost (sold out or removed, still saying so) keeps its place among the rest until it leaves.
    // While the page is hidden `orders` is the list it was last drawn with, which can still hold a
    // listing that has since become a ghost: it's there once.
    const gone = ghosts.filter((g) => !orders.some((o) => o.id === g.id));
    return (gone.length ? [...orders, ...gone] : orders)
      .map((o, i) => ({ o, i, v: sortValue(o) }))
      .sort((a, b) => {
        // Nothing to sort by (not checked yet) goes last either way.
        if (a.v == null || b.v == null) return a.v == null && b.v == null ? a.i - b.i : a.v == null ? 1 : -1;
        const c = typeof a.v === "string" ? a.v.localeCompare(b.v as string) : a.v - (b.v as number);
        return c * dir || a.i - b.i;
      })
      .map((x) => x.o);
  });
  const listed = $derived(orders.filter((o) => o.visible).reduce((n, o) => n + o.platinum * o.quantity, 0));
  const plans = $derived.by(whileShown("market", () => new Map(orders.map((o) => [o.id, mkt.planFor(model, settings, o)]))));
  /** A gone listing's last plan, so a ghost row sorts where the listing was. */
  const keptPlans = new Map<string, Plan | null | undefined>();
  const planOf = (o: MyOrder) => plans.get(o.id) ?? keptPlans.get(o.id);
  const hiddenOrders = $derived(orders.filter((o) => !o.visible));
  /** Apply automatically only checks at this start: the saved settings weren't read (marketStore › reprice). */
  const held = $derived.by(() => (void settings, settingsNotRead()));
  /** The folded repricer settings, in one line: "Auto: check every 5 min · floor 50% · min 10p". */
  const autoLine = $derived(`Auto: ${settings.auto && !held ? `apply ${everyWords(settings.every)}` : settings.auto || settings.autoCheck ? `check ${everyWords(settings.every)}` : "off"} · floor ${settings.minShare ? `${settings.minShare * 100}%` : "none"} · min ${minimumsText(settings)}`);
  const pending = $derived(orders.filter((o) => o.visible && !isPaused(settings.paused, o) && plans.get(o.id)?.change).length);
  // The timer waits longer while warframe.market isn't answering (passDelay): the next check is then, not at your interval.
  const passWait = $derived(mkt.passDelay(settings.every * 60_000));
  /** The last check: this run's, or the one saved from an earlier run (core/schedule.ts). */
  const lastCheck = $derived(mkt.lastCheckOf(settings));
  /** When the next timed check runs; one already due runs within a few seconds, so it says now. */
  const nextPass = $derived.by(() => {
    if (!(settings.auto || settings.autoCheck) || lastCheck == null) return null;
    const at = nextCheckShown(lastCheck, passWait, minute);
    return at == null ? null : new Date(at);
  });
  /** Oldest order book behind what's on screen, so you know how fresh "Market price" is. */
  const checkedAt = $derived.by(whileShown("market", () => {
    const times = orders.map((o) => mkt.books[mkt.item(o.itemId)?.slug ?? ""]?.at).filter((t): t is number => t != null);
    return times.length ? Math.min(...times) : null;
  }));
  /**
   * A listing's price against the cheapest other seller online or in game at the last check: its price as it
   * is on warframe.market (never a price being typed), minus that seller's. Above zero, undercut.
   * Null when there's no check or nobody else sells it. Shown only; nothing is priced from it (the
   * repricer follows the second-cheapest down and raises no higher than the cheapest, core/drift.ts, core/market.ts).
   */
  const againstLowest = (o: MyOrder, p: Plan | null | undefined): number | null =>
    p?.competitor.lowest && o.platinum > 0 ? o.platinum - p.competitor.lowest.platinum : null;
  /** The shown listings with a cheapest seller to stand against, and how many of them are undercut. */
  const against = $derived(orders.filter((o) => isShown(o)).map((o) => againstLowest(o, plans.get(o.id))).filter((d): d is number => d != null));
  const undercut = $derived(against.filter((d) => d > 0).length);
  /** The undercut listings Reprice leaves as they are (left alone, or no change: Will set says why). */
  const undercutLeft = $derived(orders.filter((o) => isShown(o) && (againstLowest(o, plans.get(o.id)) ?? 0) > 0 && (isPaused(settings.paused, o) || !plans.get(o.id)?.change)).length);
  /** What each listing's item usually goes for (core/farTooLow.ts), known or not. Shown only, like the count under it. */
  const usuals = $derived.by(whileShown("market", () => new Map(orders.map((o): [string, Usual | null] => {
    const it = mkt.item(o.itemId);
    return [o.id, it ? usualPrice(model, it, o, plans.get(o.id)?.competitor.askLevel ?? null) : null];
  }))));
  /** The shown listings priced far under both that and the cheapest seller at the last check: marked in the row, counted beside Undercut. */
  const tooLow = $derived(new Set(orders.filter((o) => isShown(o) && farTooLow(o.platinum, usuals.get(o.id)?.price, plans.get(o.id)?.competitor.lowest?.platinum)).map((o) => o.id)));

  // New listing: anything tradable you hold, searchable. On a console, or with no inventory read
  // (overlay only, no TennoScope, macOS, before the first read): anything tradable, since what you
  // hold isn't known, which isn't none.
  const unread = $derived(!console && noInventoryRead(model));
  const anything = $derived(console || unread);
  const sellable = $derived.by(whileShown("market", () => {
    if (!mkt.items.length) return [];
    if (anything) return mkt.items.map((it) => ({ it, held: 0 }));
    return mkt.items
      .map((it) => ({ it, held: (holdings(model, it) ?? []).reduce((n, h) => n + h.count, 0) }))
      .filter((x) => x.held > 0)
      .sort((a, b) => a.it.name.localeCompare(b.it.name));
  }));
  // Names that start with what you typed first, then the ones you hold most of; with what you can
  // spare, never more than the last check would let go (copies your other listings offer taken off,
  // a relic Sell spares keeps at 0).
  const matches = $derived.by(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return [];
    if (anything) {
      return sellable
        .filter((x) => x.it.name.toLowerCase().includes(q))
        .sort((a, b) => Number(b.it.name.toLowerCase().startsWith(q)) - Number(a.it.name.toLowerCase().startsWith(q)) || a.it.name.length - b.it.name.length || a.it.name.localeCompare(b.it.name))
        .slice(0, 10)
        .map((x) => ({ ...x, spare: null, spareShown: null }));
    }
    return sellable
      .filter((x) => x.it.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.it.name.toLowerCase().startsWith(q)) - Number(a.it.name.toLowerCase().startsWith(q)) || b.held - a.held)
      .slice(0, 40)
      .map((x) => ({ ...x, spare: spareOf(model, x.it.name, x.it.tags, saveForSets(settings.sellable, advice.platPerDucat, drops.recent), x.it.gameRef) }))
      // Things you can actually spare first.
      .sort((a, b) => Number((b.spare?.quantity ?? b.held) > 0) - Number((a.spare?.quantity ?? a.held) > 0))
      .slice(0, 10)
      // The page's own count goes to the form (pick), which cuts it again and says why.
      .map((x) => ({ ...x, spareShown: mkt.spareShown(model, x.it, x.spare) }));
  });

  // The results follow the arrow keys, Enter picks, Esc or a click elsewhere closes them.
  let searchOpen = $state(false);
  let active = $state(0);
  let searchBox = $state<HTMLElement | null>(null);
  function pick(x: (typeof matches)[number]) {
    const sp = x.spare;
    mkt.startListing(model, x.it.name, sp ? { unique: x.it.gameRef, rank: sp.rank, quantity: sp.quantity } : { unique: x.it.gameRef });
    search = "";
  }
  function searchKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (search) e.stopPropagation();
      search = "";
      return;
    }
    if (!matches.length || !searchOpen) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
    } else if (e.key === "Enter") {
      e.preventDefault();
      const x = matches[active];
      if (x) pick(x);
    }
  }
  function outside(e: PointerEvent) {
    if (searchOpen && searchBox && !searchBox.contains(e.target as Node)) searchOpen = false;
  }

  // What you hold of each listing (as of TennoScope's last read): a listing for more than you
  // have, or for something you no longer have, sells what you can't deliver.
  function stock(o: MyOrder): number | null {
    const it = mkt.item(o.itemId);
    return it ? heldFor(model, it, o) : null;
  }
  /** The sell listings with their items, hidden ones too, for the copies up twice (twiceListed). */
  const sells = $derived(orders.flatMap((o) => { const it = o.type === "buy" ? null : mkt.item(o.itemId); return it ? [{ item: it, quantity: o.quantity }] : []; }));
  // Counted like Home and the notices: the visible ones first (a buyer can be let down), the hidden
  // ones beside them (nobody can buy those, but their rows still ask "Sold?").
  const over = $derived.by(whileShown("market", () => overListed(orders, stock)));
  const shortShown = $derived(over.shown.length);
  const shortHidden = $derived(over.hidden.length);

  const rankLabel = (o: { rank: number | null; subtype: string | null }) =>
    [o.rank != null ? `R${o.rank}` : null, o.subtype].filter(Boolean).join(" · ");

  /** The item's first variant: a listing that names none is that one (core/market.ts › typedFloor). */
  const firstVariant = (o: MyOrder) => mkt.item(o.itemId)?.subtypes?.[0] ?? null;
  /**
   * A buy order's rank and variant: one that names no variant, of an item that has several, is
   * the first, and says so, so two buy orders for one relic at different refinements differ.
   */
  const buyLabel = (o: MyOrder) => rankLabel({ rank: o.rank, subtype: o.subtype ?? ((mkt.item(o.itemId)?.subtypes?.length ?? 0) > 1 ? firstVariant(o) : null) });
  /** The floor typed for this listing (core/market.ts › typedFloor); one it falls back on shows in the placeholder, as the plan counts it. */
  const floorOf = (o: MyOrder) => typedFloor(settings.floors, o, firstVariant(o));
  /** Listings whose Floor field refused the last value typed (over the limit), by order id. */
  let floorRefused = $state<Record<string, boolean>>({});
  /** How long the Floor field's refusal stays up (it sits over the next row): it also goes when the field is used again. */
  const FLOOR_REFUSAL_MS = 8000;
  const floorRefusalTimers = new Map<string, ReturnType<typeof setTimeout>>();
  function floorRefusalGone(id: string) {
    clearTimeout(floorRefusalTimers.get(id));
    floorRefusalTimers.delete(id);
    if (floorRefused[id]) floorRefused = Object.fromEntries(Object.entries(floorRefused).filter(([k]) => k !== id));
  }
  onDestroy(() => {
    for (const t of floorRefusalTimers.values()) clearTimeout(t);
  });
  function setFloor(o: MyOrder, input: HTMLInputElement) {
    const floor = floorTyped(input.value, MAX_SAVED_PRICE, input.validity.badInput);
    floorRefusalGone(o.id);
    // No floor typed (0, or what isn't a number): the box shows the floor kept.
    if (floor === "keep") {
      input.value = String(floorOf(o) ?? "");
      return;
    }
    if (floor === "over") {
      // Refused here rather than saved and cut at the next start: the floor stays as it was.
      floorRefused = { ...floorRefused, [o.id]: true };
      floorRefusalTimers.set(o.id, setTimeout(() => floorRefusalGone(o.id), FLOOR_REFUSAL_MS));
      input.value = String(floorOf(o) ?? "");
      return;
    }
    settings.floors = withOwnFloor(settings.floors, o, firstVariant(o), floor);
  }
  function togglePause(o: MyOrder) {
    // Kept under the listing's own key: a filled sculpture's pause is its own once set here.
    settings.paused = { ...settings.paused, [listingKey(o)]: !isPaused(settings.paused, o) };
  }
  // Quantity and price change a live listing, so an edit is held (gold) until you press Enter or
  // Save; Esc or Undo puts the listing's value back. While a row's Save runs its boxes take no typing.
  // A quantity typed before the listing's own changed under it (a sale marked meanwhile) is dropped
  // (core/amounts › typedQuantity): the box shows the listing's again, and Save doesn't send it.
  let edits = $state<Record<string, RowEdit>>({});
  /**
   * The rows whose Save (or its Try again) runs. Only a Save sends what the boxes hold, so only a
   * Save closes them: the row's other work (a Sold sent as its wait ends, Shown, Remove) leaves
   * them open, and a number being typed as that starts goes in whole.
   */
  let saving = $state<Record<string, boolean>>({});
  async function whileSaving<T>(id: string, f: () => Promise<T>): Promise<T> {
    saving[id] = true;
    try {
      return await f();
    } finally {
      delete saving[id];
    }
  }
  /** A whole number from 1 to `max` (core/amounts), as the dialogs take; anything else isn't a change. */
  const whole = (v: string | undefined, max: number) => {
    const n = v == null || v.trim() === "" ? NaN : Number(v);
    return wholeIn(n, 1, max) ? n : null;
  };
  /** What's wrong with a number typed into a row, so a box that can't be saved says why. */
  function badEdit(o: MyOrder): string | null {
    const e = edits[o.id];
    if (!e) return null;
    const off = (v: string | undefined, max: number) => v != null && v.trim() !== "" && whole(v, max) == null;
    if (off(typedQuantity(e, o.quantity), MAX_QTY)) return `Quantity: a whole number from 1 to ${MAX_QTY.toLocaleString("en")}`;
    if (off(e.platinum, MAX_PLAT)) return `Price: whole platinum from 1 to ${MAX_PLAT.toLocaleString("en")}`;
    return null;
  }
  function changeOf(o: MyOrder): { quantity?: number; platinum?: number } | null {
    return rowChange(edits[o.id], o);
  }
  function edit(o: MyOrder, field: "quantity" | "platinum", v: string) {
    // Not while the row's Save runs: a Save or Try again sends the boxes as they stood at its press,
    // and the listings may be read first, which takes a while. The boxes are read-only meanwhile, so
    // a number half typed is never sent, nor recorded as the price set.
    if (saving[o.id]) return;
    edits[o.id] = field === "quantity" ? { ...edits[o.id], quantity: v, quantityOf: o.quantity } : { ...edits[o.id], platinum: v };
    if (field === "quantity") mkt.quantityTyped(o.id);
    // Typed on under the unread settings' question: that asked about another change, so Save asks again.
    if (settingsNotRead() && askUnchecked?.id === o.id) askUnchecked = null;
    // Held back from the repricer only while there's an actual change waiting.
    if (changeOf(o)) mkt.editing.add(o.id);
    else mkt.editing.delete(o.id);
  }
  // Your shown listings as trade chat lines (core/market.ts, wtsLines); each press copies the next.
  const wts = $derived.by(whileShown("market", () => wtsLines(mkt.orders.filter((o) => o.visible).map((o) => ({ name: mkt.item(o.itemId)?.name ?? o.itemId, rank: o.rank, platinum: o.platinum })))));
  let wtsNext = $state(0);
  const wtsAt = $derived(wts.length ? wtsNext % wts.length : 0);
  function revert(o: MyOrder) {
    if (askUnchecked?.id === o.id) askUnchecked = null;
    delete edits[o.id];
    mkt.editing.delete(o.id);
  }
  /**
   * The quantity typed in a row no longer answers its listing, and never will again, whatever count
   * the listing comes to. The number stays only to tell whether the listing has what was asked.
   */
  function letGo(id: string) {
    const e = edits[id];
    if (e?.quantityOf != null) edits[id] = { quantity: e.quantity, platinum: e.platinum };
  }
  /**
   * Full mode before the first inventory read: a change that offers more copies (shown again, a
   * quantity raised) goes as asked, as the listing form's does, so the row asks first with the
   * form's warning (a line under it, like "Sold?"), and nothing is sent until the answer. So does
   * one of copies the keep rules can't judge (raiseLine), where the form warns too. At a start whose
   * saved settings couldn't be read, a new price asks as well: the lowest prices and the rest of what
   * holds a sale back aren't known (unreadListingWords).
   */
  const unchecked = $derived(keepUnchecked(model, mkt.fullMode));
  let askUnchecked = $state<{ id: string; show: boolean; line: string } | null>(null);
  /** A saved Mastery Rank under what the listing's trade needs, which may be an old one: said too, as the form does. */
  function oldRankLine(o: MyOrder, change: { quantity?: number; visible?: boolean }): string | null {
    const it = mkt.item(o.itemId);
    return it && offersMore(o, change) ? mkt.rankWarning(model, it) : null;
  }
  /** The warning to answer before a change is sent, or null when it can go at once. */
  function askLine(o: MyOrder, change: { quantity?: number; platinum?: number; visible?: boolean }): string | null {
    const notRead = settingsNotRead();
    const keep = [keepLine(o, change), oldRankLine(o, change)].filter(Boolean).join(" ") || null;
    if (!notRead || (change.platinum == null && !offersMore(o, change))) return keep;
    return keep ? `${unreadListingWords(notRead)} ${keep}` : unreadListingWords(notRead);
  }
  /**
   * Whether a change about to go asks first, judged against the listing as it is now: a change sent
   * again (the row's Try again) asks what a first press asks, as each send has its own answer. The
   * question is then on the row.
   */
  function askAgain(o: MyOrder, change: { quantity?: number; platinum?: number; visible?: boolean }, show: boolean): boolean {
    const line = askLine(o, change);
    if (line) askUnchecked = { id: o.id, show, line };
    return !!line;
  }
  /** What an "anyway" is given for: the copies and the price the listing would have. */
  const offerOf = (o: MyOrder, change: { quantity?: number; platinum?: number } = {}) => `${change.quantity ?? o.quantity} at ${change.platinum ?? o.platinum}p`;
  /** An "anyway": what it was given for, and the question it answered. */
  const answerTo = (o: MyOrder, change?: { quantity?: number; platinum?: number }) => ({ offer: offerOf(o, change), line: askUnchecked?.id === o.id ? askUnchecked.line : "" });
  /**
   * Whether an "anyway" still answers for a change about to go: the same copies and price, and no
   * warning about the Mastery Rank that its question didn't have. The inventory read can pass 3 hours
   * while the question stands, and its rank then stops refusing: that is said first.
   */
  function covers(yes: ReturnType<typeof answerTo> | null, o: MyOrder, change: { quantity?: number; platinum?: number; visible?: boolean }): boolean {
    if (yes?.offer !== offerOf(o, change)) return false;
    const oldRank = oldRankLine(o, change);
    return !oldRank || yes.line.includes(oldRank);
  }
  function keepLine(o: MyOrder, change: { quantity?: number; visible?: boolean }): string | null {
    if (!offersMore(o, change)) return null;
    if (unchecked) return KEEP_UNCHECKED_WARNING;
    const it = mkt.item(o.itemId);
    return it ? raiseLine({ model, index: mkt.index }, it, change.quantity ?? o.quantity, mkt.spareNow(model, it, o.rank, o.subtype, o.id)) : null;
  }
  async function save(o: MyOrder, sure = false) {
    // Not while the row works, nor while a Sold waits out its Undo on it (Enter in a box, too).
    if (overHeld(o) || !rowWork.free(o.id)) return;
    const change = changeOf(o);
    if (!change) return revert(o);
    const line = sure ? null : askLine(o, change);
    if (line) {
      askUnchecked = { id: o.id, show: false, line };
      return;
    }
    // Refused (or warframe.market turned MyOrbiter away): what you typed stays, to save again.
    let answer = sure ? answerTo(o, change) : null;
    if (askUnchecked?.id === o.id) askUnchecked = null;
    // A number let go before this press isn't part of it: the box shows the listing's own.
    if (edits[o.id] && typedQuantity(edits[o.id], o.quantity) == null) edits[o.id] = { platinum: edits[o.id].platinum };
    const words = { working: "Saving…", done: "Saved", fail: "Couldn't save" };
    await rowAct(o.id, words, () => whileSaving(o.id, async () => {
      // The answer counts for this run alone, whatever becomes of it, and only for what it was given for.
      const yes = answer;
      answer = null;
      // The listing as it is now, Try again's included, read again first when the last change may
      // have gone through. A quantity typed for another count is dropped (typedQuantity): nothing
      // else typed, nothing is sent.
      const read = await rowNow(o);
      if (!read) return false;
      const { now, lost } = read;
      const change = now && changeOf(now);
      const typed = edits[o.id];
      // The number typed was let go, and the listing has another one.
      const missed = !!now && typed?.quantity != null && change?.quantity == null && Number(typed.quantity) !== now.quantity;
      if (missed && lost) {
        edits[o.id] = { platinum: typed.platinum };
        throw new Error(`Nothing sent: the last change may have gone through, and the listing has ${now.quantity} at ${now.platinum}p now. Type the quantity again if it should still change`);
      }
      if (!change) {
        revert(o);
        return lost === "went" ? undefined : null;
      }
      words.done = missed ? "Price saved" : "Saved";
      const over = overHeld(now);
      if (over) throw new Error(over);
      const goAhead = covers(yes, now, change);
      if (!goAhead && askAgain(now, change, false)) return null;
      if (!(await mkt.update(now, change, goAhead))) return false;
      revert(o);
    }));
  }

  /** Don't send, under a row whose saved settings couldn't be read: what was typed stays, and the focus goes back to it. */
  function dontSave(e: Event) {
    const listing = (e.currentTarget as HTMLElement).closest("tbody");
    refocus(e.currentTarget as HTMLElement, () => listing?.querySelector<HTMLElement>("input.edited"));
    askUnchecked = null;
  }

  // ------------------------------------------------------------ each row's own work
  // Save, Remove, Shown, Sold and the like: the row says what it's doing, then that it's done, or
  // why it failed with Try again, in the row itself (rowWork.svelte.ts). One at a time per row; and
  // while a Sold waits out its Undo, the row's other changes aren't offered: they would change the
  // listing under it (a quantity saved lower would read as copies a trade marked). Undo first.
  /** The store's error for a change you made on a row: shown in the row, so not at the top as well. */
  function rowError(): string {
    const why = mkt.error ?? "warframe.market didn't take it";
    mkt.error = null;
    return why;
  }
  const rowWork: RowWork = new RowWork(rowError, undefined, (id): boolean => !!soldWaits.pending[id]);
  const REMOVE_ALL_WAITS = "Waits while a Sold that may have gone through is checked on warframe.market: copies taken off now would look like that Sold";
  const rowBusy = rowWork.jobs;
  const rowAct = (id: string, words: RowWords, f: () => Promise<boolean | null | void>) => rowWork.act(id, words, f);
  /** A row action can be pressed: nothing you asked for is running, this row isn't working and no Sold waits on it. A timed check doesn't count. */
  const rowFree = (id: string) => !mkt.op && rowWork.free(id);
  /**
   * The listing of a row as it is now, before its action sends anything (Try again included): read
   * again first when the last change may have gone through (mkt.listingNow); false when it couldn't
   * be. Whichever action settles that change, a quantity typed for another count is let go; so is a
   * higher one when the change may be up with copies sold since, the count the same as before it.
   */
  async function rowNow(o: MyOrder) {
    const read = await mkt.listingNow(o);
    if (!read) return false;
    const { now, lost } = read;
    if (now && lost) {
      const typed = changeOf(now)?.quantity;
      if (typedQuantity(edits[o.id], now.quantity) == null || (lost === "unclear" && typed != null && typed > now.quantity)) letGo(o.id);
    }
    return read;
  }
  /** A Sold button can't be pressed: the row works, or an earlier Sold there may have gone through and the listing is still to be read again, or a press's lower number for it isn't settled. */
  const soldOff = (id: string) => rowBusy.busy(id) || rowWork.checking(id) || mkt.lowering(id);
  function removeRow(o: MyOrder, buy = false) {
    if (!rowWork.free(o.id)) return;
    // A listing taken down leaves the table as warframe.market confirms it: a faded copy of its row
    // stays to say "✓ Removed", then goes and the rows close up (see ghosts).
    if (!buy) {
      removed[o.id] = o;
      keptPlans.set(o.id, plans.get(o.id));
    }
    void rowAct(o.id, { working: buy ? "Taking down…" : "Removing…", done: buy ? "Taken down" : "Removed", fail: buy ? "Couldn't take it down" : "Couldn't remove" }, () => mkt.remove(o));
  }
  // Shown moves at once: the switch (and the row's dimming) follow what you set while warframe.market
  // is asked; if it refuses, they go back with a shake, and the row says why with Try again.
  let shownNow = $state<Record<string, boolean>>({});
  const isShown = (o: MyOrder) => shownNow[o.id] ?? o.visible;
  /** Each listing's refusals so far: a new one shakes its switch. */
  let refusedShown = $state<Record<string, number>>({});
  function setVisible(o: MyOrder, v: boolean, sure = false) {
    if (!rowWork.free(o.id)) return;
    const line = sure ? null : askLine(o, { visible: v });
    if (line) {
      askUnchecked = { id: o.id, show: true, line };
      return;
    }
    let answer = sure ? answerTo(o) : null;
    if (askUnchecked?.id === o.id) askUnchecked = null;
    void rowAct(o.id, { working: v ? "Showing…" : "Hiding…", done: v ? "Shown" : "Hidden", fail: v ? "Couldn't show it" : "Couldn't hide it" }, async () => {
      // The answer counts once, and only for what it was given for (as Save).
      const yes = answer;
      answer = null;
      // As it is now, read again first when the last change may have gone through (as Save).
      const read = await rowNow(o);
      if (!read) return false;
      const { now, lost } = read;
      if (!now || now.visible === v) return now && lost ? undefined : null;
      const goAhead = covers(yes, now, { visible: v });
      if (!goAhead && askAgain(now, { visible: v }, true)) return null;
      shownNow[o.id] = v;
      let ok = false;
      try {
        ok = await mkt.update(now, { visible: v }, goAhead);
        return ok;
      } finally {
        delete shownNow[o.id];
        if (!ok) refusedShown[o.id] = (refusedShown[o.id] ?? 0) + 1;
      }
    });
  }
  /** A switch that went back: a short shake (none under reduced motion; the row's reason still shows). */
  function shake(node: HTMLElement, n: number | undefined) {
    let last = n;
    return {
      update(v: number | undefined) {
        if (v === last) return;
        last = v;
        if (v && !calm.current && typeof node.animate === "function")
          node.animate([{ transform: "none" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(-4px)" }, { transform: "translateX(2px)" }, { transform: "none" }], { duration: SETTLE, easing: OUT_CSS });
      },
    };
  }
  function lowerTo(o: MyOrder, n: number) {
    // Refused, changing nothing, while the row works or a Sold waits on it (rowWork.svelte.ts).
    void rowAct(o.id, { working: "Saving…", done: `Listed ${n}`, fail: "Couldn't change it" }, async () => {
      // The listing as it is now, Try again's included: at `n` or under it since (a trade lowered
      // it), or gone, there is nothing left to lower, and sending `n` would put copies back up.
      // Read again first when the last change may have gone through.
      const read = await rowNow(o);
      if (!read) return false;
      const { now, lost } = read;
      if (now && now.quantity > n) return mkt.update(now, { quantity: n });
      return lost === "went" && now?.quantity === n ? undefined : null;
    });
  }

  // The buttons above the table.
  const checkJob = new Job();
  const repriceJob = new Job();
  const reloadJob = new Job();
  const showJob = new Job();
  const retryJob = new Job();
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  // Why the last Check prices or Reprice went wrong, kept under the buttons (with Try again) until
  // the next press: the button's own word only lasts a moment.
  let lastFail = $state<{ why: string; again: () => void } | null>(null);
  function failed(short: string, why: string, again: () => void) {
    lastFail = { why, again };
    return new JobError(short, why);
  }
  function checkPrices() {
    lastFail = null;
    void checkJob.run(async () => {
      const r = await mkt.reprice(model, settings, false);
      if (!r) return null;
      if (r.error) throw failed("Failed", r.error, checkPrices);
      if (r.stopped) throw failed("Stopped", "warframe.market stopped answering part way through: try again in a minute", checkPrices);
      if (r.failed) throw failed(`${r.failed} unread`, `${plural(r.failed, "order book")} couldn't be read${r.off ? `; ${r.off} to reprice among the rest` : ""}. Check again in a minute.`, checkPrices);
      return r.off ? `${r.off} to reprice` : r.opened || r.unpriced ? "None to change" : "All match";
    });
  }
  // At a start whose saved settings couldn't be read, Reprice asks first: the lowest prices and the
  // listings left alone aren't known. Read again at each press, Try again's included. With no new
  // price to send (Try again, when only a listing whose order book couldn't be read is left), there is
  // nothing to ask about: the books are read again, and nothing is sent.
  let askReprice = $state(false);
  function pressReprice() {
    if (!settingsNotRead()) repriceNow();
    else if (pending) askReprice = true;
    else checkPrices();
  }
  // Nothing left to reprice: the question goes, and doesn't come back by itself.
  $effect(() => {
    if (!pending) askReprice = false;
  });
  function dontReprice(e: Event) {
    const bar = (e.currentTarget as HTMLElement).closest(".tools");
    refocus(e.currentTarget as HTMLElement, () => bar?.querySelector<HTMLElement>("button.reprice"));
    askReprice = false;
  }
  function repriceNow(goAhead = false) {
    lastFail = null;
    askReprice = false;
    void repriceJob.run(async () => {
      const r = await mkt.reprice(model, settings, true, false, goAhead);
      if (!r) return null;
      if (r.unread) throw failed("Nothing sent", unreadRepriceWords(settingsNotRead() ?? "unreadable"), pressReprice);
      if (r.error) throw failed("Failed", r.error, pressReprice);
      if (r.failed) throw failed(`${r.failed} failed`, `${plural(r.failed, "listing")} couldn't be repriced${r.changed ? `; ${r.changed} ${r.changed === 1 ? "was" : "were"}` : ""}. The Activity log below says why.`, pressReprice);
      return r.changed ? `${r.changed} repriced` : r.opened || r.unpriced ? "None to change" : "All match";
    });
  }
  const passCount = $derived(mkt.passProgress ? `${mkt.passProgress.done}/${mkt.passProgress.total}` : "");
  const passFill = $derived(mkt.passProgress?.total ? mkt.passProgress.done / mkt.passProgress.total : null);
  function reloadListings() {
    void reloadJob.run(async () => {
      await mkt.reload();
      if (mkt.error) throw new Error(mkt.error);
      return "Reloaded";
    });
  }
  // At a start whose saved settings couldn't be read, the presses that show hidden listings ask first,
  // each time: the never-sell list, the copies to keep and the lowest prices aren't known.
  let askShow = $state<"all" | "under" | null>(null);
  // Nothing left to show: the question goes, and doesn't come back by itself.
  $effect(() => {
    if (askShow && !(askShow === "all" ? hiddenOrders : underBack.back).length) askShow = null;
  });
  /** What the last press left to tell (a listing shown with fewer copies, or still hidden, and why), until the next press or Dismiss. */
  let allTold = $state<ToldLine[] | null>(null);
  function showAll(goAhead = false) {
    askShow = null;
    allTold = null;
    if (settingsNotRead() && !goAhead) {
      askShow = "all";
      return;
    }
    const list = hiddenOrders;
    void showJob.run(async (j) => {
      j.step(0, list.length);
      const r: ShownAgain = { shown: [], lowered: [], stayed: [] };
      const n = await mkt.showHidden(list, (d, t) => j.step(d, t), goAhead, r);
      if (r.stayed.length || r.lowered.length || r.gone?.length || r.unsure?.length) allTold = shownLines(r, tagOf);
      const unsure = r.unsure?.length ?? 0;
      const untold = list.length - n - (r.gone?.length ?? 0) - unsure - r.stayed.length;
      if (untold > 0) throw new JobError(`${untold} still hidden`, `${plural(untold, "listing")} couldn't be shown; the Activity log below says why`);
      return shownSaid(r, allTold);
    });
  }
  /** The button's word for what a press showed; thrown, as a failure, only when something went wrong. */
  function shownSaid(r: ShownAgain, lines: ToldLine[] | null): string {
    const { word, bad } = shownWord(r);
    if (bad) throw new JobError(word, (lines ?? []).filter((l) => l.bad).map((l) => l.text).join("\n"));
    return word;
  }
  // Hide under a price (core/hideUnder.ts): one press hides the sell listings buyers can see under
  // the figure, one press shows those again. Nothing here acts by itself.
  const hideJob = new Job();
  const showUnderJob = new Job();
  const hidePrice = $derived(settings.hideUnder.price);
  /** What the press would hide now. */
  const toHide = $derived(underPrice(orders, hidePrice));
  /** The listings that press hid that are still hidden and unchanged, of the account and platform signed in. */
  const underBack = $derived.by(() => {
    const whose = mkt.whose;
    if (!whose) return { back: [] as MyOrder[], entries: [] as typeof settings.hideUnder.hidden };
    const { keep, back } = hiddenUnderNow(settings.hideUnder.hidden, orders, whose);
    return { back, entries: keep.filter((h) => h.whose === whose) };
  });
  /** How many last copies a whisper hid wait to come back, of the account and platform signed in. */
  const whisperHid = $derived(hidesOf(settings.lastCopy.hidden, mkt.whose).length);
  /** What the last press of either left to tell (a listing not hidden, or still hidden, and why), until the next press or Dismiss. */
  let underTold = $state<ToldLine[] | null>(null);
  /** What the two buttons wait for: a repricing pass or another change of yours, not their own. */
  const underWaits = $derived(mkt.busy && !hideJob.working && !showUnderJob.working ? mkt.busy : null);
  /** A listing in the lines under the buttons: its name, rank and refinement. */
  const tagOf = (o: MyOrder) => {
    const it = mkt.item(o.itemId);
    return it ? listingTag(it, o.rank, o.subtype) : o.itemId;
  };
  function setHidePrice(box: HTMLInputElement) {
    settings.hideUnder.price = hidePriceTyped(box.value);
  }
  function hideUnder() {
    const under = hidePrice;
    if (under == null || !toHide.length) return;
    underTold = null;
    void hideJob.run(async (j) => {
      const r = await mkt.hideUnderPrice(under, (d, t) => j.step(d, t));
      if (!r) return null;
      if (r.failed.length) {
        const text = `Not hidden: ${r.failed.map((f) => `${tagOf(f.o)} (${f.why})`).join("; ")}. The rest went on: ${plural(r.hidden.length, "listing")} hidden.`;
        underTold = [{ text, bad: true }];
        throw new JobError(`${r.failed.length} failed`, text);
      }
      return r.hidden.length ? `${r.hidden.length} hidden` : "None to hide";
    });
  }
  function showUnder(goAhead = false) {
    askShow = null;
    if (settingsNotRead() && !goAhead) {
      askShow = "under";
      return;
    }
    underTold = null;
    void showUnderJob.run(async (j) => {
      const r = await mkt.showHiddenUnder((d, t) => j.step(d, t), goAhead);
      if (!r) return null;
      // Changed, sold out or removed since the hide press: left as they are, and said so.
      const left = r.left.length ? [{ text: `Left as they are, no longer as this button hid them: ${leftWords(r.left)}.` }] : [];
      if (r.stayed.length || r.lowered.length || r.gone?.length || r.unsure?.length || left.length) underTold = [...shownLines(r, tagOf), ...left];
      return shownSaid(r, underTold);
    });
  }
  function retryAccount() {
    void retryJob.run(async () => {
      await mkt.init();
      if (mkt.accountError) throw new Error(mkt.accountError);
      if (mkt.error) throw new Error(mkt.error);
      return "Connected";
    });
  }
  /** A quantity over what you hold can't be delivered: refused, as the List form refuses it. */
  /** Whether what the listing really goes for comes from sales (a relic's), not the daily price (dailyPrice.ts). */
  const fromSales = (it: Pick<MarketItem, "tags"> | null | undefined) => !!it?.tags?.includes("relic");
  /** The listing's minimum price (Sell spares), when it's what holds the price up: no other floor is as high. */
  function minimumHeld(o: MyOrder, p: Plan): number | null {
    if (p.reason !== "floor") return null;
    const it = mkt.item(o.itemId);
    const min = it ? minimumForItem(settings, model, it) : settings.minPrice;
    return p.floor === min && p.hard === min ? min : null;
  }
  /** How many share a crack, as set on Relics: 1 solo, 4 in a radshare. */
  const squad = () => mkt.advice?.squad ?? 1;
  const inRadshare = () => (squad() > 1 ? " in a radshare" : "");
  /** The relic's crack value, when it is the floor that holds the price up: it sells for more than that then (core/market.ts › plan). */
  function crackHeld(o: MyOrder, p: Plan): number | null {
    if (p.reason !== "floor" || p.crack) return null;
    const it = mkt.item(o.itemId);
    const crack = it ? mkt.crackWorth(model, it.name, o.subtype ?? it.subtypes?.[0] ?? null) : null;
    return crack != null && aboveCrack(crack) === p.floor ? crack : null;
  }
  /**
   * A relic worth no less opened than it sells for, to say so under its row: not for one none is
   * held of (nothing to open), nor, while what it sells for isn't known, for one listed above its crack value.
   */
  function betterOpened(o: MyOrder, p: Plan | null | undefined, have: number | null) {
    const c = p?.crack;
    return c && have !== 0 && (c.sells != null || o.platinum <= c.worth) ? c : null;
  }

  function overHeld(o: MyOrder): string | null {
    const q = changeOf(o)?.quantity;
    const held = stock(o);
    if (q == null || held == null || q <= held) return null;
    const it = mkt.item(o.itemId);
    const used = it ? usedOf(model, it) : null;
    if (used?.used) return `You can list ${held} at most: ${usedWhy(used)}.`;
    return `You hold ${held}${o.rank != null ? " at this rank" : o.subtype ? " of this variant" : ""}: you can't list more than that.`;
  }
  function editKey(o: MyOrder, e: KeyboardEvent) {
    if (e.key === "Enter") {
      // Its key press stops here: a question it opens (the unchecked warning) takes the focus on
      // "Keep", which the same Enter would otherwise press.
      e.preventDefault();
      if (!overHeld(o)) save(o);
    }
    else if (e.key === "Escape") {
      e.stopPropagation();
      revert(o);
    }
    // Any other key in a box while its Save runs takes the focus off it (as the wheel does): the
    // box is read-only and takes no key then, and the rest of a number typed across the end of the
    // Save would land as a shorter one, 150 as 50. Tab, Shift and a chord (copy) keep the focus.
    else if (saving[o.id] && !(e.ctrlKey || e.metaKey || e.altKey || e.key === "Tab" || e.key === "Shift")) (e.currentTarget as HTMLElement).blur();
  }
  // A row whose only change was a quantity dropped as stale (the listing's quantity changed under
  // it) no longer holds the repricer back; and the number is let go for good, so it doesn't come
  // back as unsaved when the listing has the old count again.
  $effect(() => {
    const byId = new Map(mkt.orders.map((o) => [o.id, o]));
    for (const id of Object.keys(edits)) {
      const o = byId.get(id);
      if (o && !changeOf(o)) untrack(() => mkt.editing.delete(id));
      if (o && edits[id].quantity != null && typedQuantity(edits[id], o.quantity) == null) letGo(id);
    }
  });
  // Edits that never got saved don't hold the repricer back once the page is gone.
  $effect(() => () => {
    for (const id of Object.keys(edits)) mkt.editing.delete(id);
  });
  // Your riven auctions: warframe.market keeps them apart from listings (Rivens has the same, per
  // riven). Read while this page is on screen, at most every 5 minutes (rivenStore, refreshMine);
  // repricing or closing one here reads them again at once.
  $effect(() => {
    void mkt.ordersAt;
    if (!mkt.linked) return;
    void rivens.loadMeta();
    if (shownPage("market")) void rivens.refreshMine(`${mkt.me?.id ?? ""}|${mkt.platform}`);
  });
  const auctions = $derived(rivens.mine.filter((a) => !a.closed));
  // Each auction against MyOrbiter's estimate for a riven like it: the weapon's cheapest listed
  // (one search per weapon, shared with Rivens), last week's trades and the price model.
  // Keyed by platform and weapon, and asked again after half an hour, so a long session doesn't
  // judge auctions by hours-old listings. One that failed is asked again on the next round.
  let anyBy = $state<Record<string, { at: number; auctions: RivenAuction[] }>>({});
  const anyAsking = new Set<string>();
  let anyTick = $state(0);
  let anyLast = Date.now();
  $effect(() => whileShownEvery("market", 5 * 60_000, () => ((anyLast = Date.now()), anyTick++), () => anyLast));
  const anyKey = (w: string) => `${mkt.platform}|${w}`;
  $effect(() => {
    void anyTick;
    const now = Date.now();
    const weapons = [...new Set(auctions.map((a) => a.weapon))].filter((w) => !anyAsking.has(anyKey(w)) && !(now - (untrack(() => anyBy[anyKey(w)])?.at ?? 0) < 30 * 60_000));
    if (!weapons.length) return;
    for (const w of weapons) anyAsking.add(anyKey(w));
    void rivens.loadModel();
    void rivens.loadTrades(mkt.platform);
    void (async () => {
      for (const w of weapons) {
        const k = anyKey(w);
        const any = await rivens.search(w, [], null).catch(() => null);
        anyAsking.delete(k);
        if (any) anyBy = { ...anyBy, [k]: { at: Date.now(), auctions: any } };
      }
    })();
  });
  const auctionEst = (a: MyAuction) => estimateListed(rivens.model, rivens.meta, rivens.trades, a, anyBy[anyKey(a.weapon)]?.auctions);
  const weaponOf = (a: MyAuction) => rivens.meta?.weapons.find((w) => w.slug === a.weapon);
  const auctionTitle = (a: MyAuction) => `${weaponOf(a)?.name ?? a.weapon.replace(/_/g, " ")} ${a.name.replace(/(^|-)\p{L}/gu, (c) => c.toUpperCase())}`;
  let auctionPrice = $state<{ id: string; buyout: number | null; busy: boolean; error: string | null; ask?: boolean } | null>(null);
  let auctionBusy = $state<string | null>(null);
  let auctionError = $state<string | null>(null);
  async function saveAuctionPrice(a: MyAuction, goAhead = false) {
    const f = auctionPrice;
    if (!f || !f.buyout) return;
    // At a start whose saved settings couldn't be read, it asks first, each time.
    f.ask = !!settingsNotRead() && !goAhead;
    if (f.ask) return;
    const buyout = Math.round(f.buyout);
    f.busy = true;
    f.error = null;
    try {
      // No bidding stays no bidding; bids from where they were, never above the new buyout; the minimum reputation, note and private setting as read.
      await rivens.reprice(a, buyout, goAhead);
      auctionPrice = null;
    } catch (e) {
      f.error = errorText(e);
      f.busy = false;
    }
  }
  async function takeDownAuction(a: MyAuction) {
    auctionBusy = a.id;
    auctionError = null;
    try {
      await rivens.close(a);
    } catch (e) {
      auctionError = errorText(e);
    } finally {
      auctionBusy = null;
    }
  }
  /** Remove asks twice: the listing (and its place in the queue) is gone for good. */
  let removing = $state<string | null>(null);
  /** The listing whose "Sold" box is open, and how many. */
  let selling = $state<{ id: string; n: number } | null>(null);
  /** Sign out asks first: listing and repricing stop until you sign in again. */
  let signingOut = $state(false);
  // A confirm takes the focus on its safe choice, so Esc (or Enter) keeps things as they are.
  const focusIt = (node: HTMLInputElement | HTMLButtonElement) => {
    node.focus();
    if (node instanceof HTMLInputElement) node.select();
  };
  /** `keep`: a row's Remove? closing, whose focus goes back to the row's Remove (keepRow). */
  const onEsc = (undo: () => void, keep = false) => (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (keep) keepRow(e);
    undo();
  };
  /**
   * A row's Remove? closing (Keep, or Esc) takes its buttons away, and the keyboard focus would fall
   * to the top of the page: it goes back to the row's own Remove (or Take down) instead.
   */
  function keepRow(e: Event) {
    const from = e.currentTarget as HTMLElement;
    const row = from.closest(".acts, li");
    refocus(from, () => row?.querySelector<HTMLElement>("[data-remove]"));
  }
  // Sold waits a few seconds, with Undo, before it's sent: marking sold on warframe.market goes on
  // your profile and lowers or closes the listing, which a slip of the mouse shouldn't do. Quitting,
  // the window's X and Reload the window send what waits first (soldWait.svelte.ts). While it
  // waits it is kept in the settings too, saved just after the click: a stop with no leaving (a
  // crash, a kill) is told at the next start (core/soldOut.ts).
  // A Sold whose wait ends while its row works on another action (one started before the click)
  // is sent once that is over (the row's hook), its waiting record kept until then; the row says
  // "Sold n" meanwhile.
  /** `asked`: its wait is over, and its question (askSold) has no answer yet. */
  const keepWaiting = (id: string, n: number, quantity: number, at = Date.now(), asked = false) => {
    // The listing as it was clicked, on its own platform: another may be shown by the end of the wait.
    const o = mkt.listingsOf(clickedOn.get(id) ?? null).find((x) => x.id === id);
    if (!o) return;
    settings.soldWaiting = withSoldWaiting(settings.soldWaiting ?? [], { key: id, id, item: mkt.item(o.itemId)?.name ?? "A listing", rank: o.rank, quantity: Math.max(1, Math.min(n, quantity)), platinum: o.platinum, at, ...(asked ? { asked: true as const } : {}) });
  };
  const waitOver = (id: string) => {
    if (settings.soldWaiting?.some((x) => x.id === id)) settings.soldWaiting = soldWaitOver(settings.soldWaiting, id);
  };
  const soldWaits: SoldWaits = new SoldWaits((id, n, from) => commitSale(id, n, from), SOLD_WAIT, { waiting: keepWaiting, over: waitOver }, (id): Promise<void> | null => (rowWork.busy(id) ? rowWork.whenFree(id) : null), mkt.selling);
  /** focusIt, on the one button of a question that is to take the focus. */
  const focusIf = (node: HTMLButtonElement, on: boolean) => {
    if (on) focusIt(node);
  };
  /**
   * A Sold click on a listing a trade from the game lowered in the last ten minutes (`marked`), or
   * that a trade's copies not marked sold wait for (`unmarked`), or both: it may be that sale, so
   * it asks before lowering the listing again (soldQuestion). One for each listing, by its id: a
   * Sold on another row leaves it open. `waited`: a Sold whose wait is over asks it (commitSale),
   * on a listing of the account and platform `whose`. It was accepted and isn't sent, so until the answer
   * it stays among the waiting Solds in the settings, and MyOrbiter gone first tells it at the next start.
   * Asked again on the same listing (Sold, Try again), the new question keeps that tie. `no`: counts
   * up as questions open, the highest being the last one opened (escAsk).
   */
  let askSold = $state<Record<string, { id: string; no: number; n: number; waited: { whose: string | null } | null; marked: { count: number; partner: string | null; trades?: number; as?: string } | null; unmarked: { count: number; partner: string | null; trades: number; as?: string } | null }>>({});
  let asksOpened = 0;
  /** The question on listing `id` closes: answered, put away, or with nothing left to ask about. */
  function closeAsk(id: string) {
    const ask = askSold[id];
    if (!ask) return;
    delete askSold[id];
    if (ask.waited) waitOver(id);
  }
  /**
   * Esc with the focus elsewhere: it closes the question opened last of those shown, when that is one
   * a trade's sale waits in. When the last is the other kind ("Sold again?"), which its own buttons
   * close, every question stays: an older one on another row isn't what the Esc is for. Only while
   * Orders is on screen with no dialog open: the page stays mounted when it is left, and hears an
   * Esc before a dialog does, and one meant for those must not put away a question (and the record
   * of a Sold that wasn't sent) unseen.
   */
  function escAsk() {
    if (!shownPage("market") || document.querySelector('[aria-modal="true"]')) return;
    const shown = Object.values(askSold).filter((a) => mkt.orders.some((o) => o.id === a.id)).sort((a, b) => b.no - a.no);
    if (shown[0]?.unmarked) closeAsk(shown[0].id);
  }
  // A read of the listings that no longer has the one asked about: nothing is left to answer, or to tell.
  $effect(() => {
    if (mkt.ordersAt == null) return;
    untrack(() => {
      for (const a of Object.values(askSold)) if (a.waited && a.waited.whose === mkt.ordersWhose && !mkt.orders.some((o) => o.id === a.id)) closeAsk(a.id);
    });
  });
  /** The time the open questions go by: their ten minutes can end while they are open. */
  let askNow = $state(0);
  /** Trades with a "that sale" out (claimTradeSale): none is sent twice for their copies. */
  const thatOut = new SvelteSet<string>();
  /** A listing as the trade's-sale question compares it (soldAfterUnmarked). */
  const soldListing = (o: MyOrder): SoldListing => ({ id: o.id, name: mkt.item(o.itemId)?.name ?? "", rank: o.rank, subtype: o.subtype });
  /** When each listing's Sold was clicked (its latest click: clicked again, the wait restarts), for the copies trades marked since. */
  const clickedAt = new Map<string, number>();
  /** The trades the sales log had at that click: a sale one read since logged may be the click's own (soldElsewhere, soldUnclear, withSold). */
  const clickedHad = new Map<string, ReadonlySet<string>>();
  /** Whose listing it was at that click (the store's `ordersWhose`): the Sold goes out on that platform, whatever changes in its wait. */
  const clickedOn = new Map<string, string | null>();
  function recordSale(o: MyOrder, n: number, sure = false) {
    // Not while the row works: the count at the click would be the one before that change. Nor
    // while an earlier Sold there may have gone through and the listing is still to be read again:
    // the copies on screen may be sold already. Nor while a press's lower number for it isn't
    // settled: the copies it takes off would count as sold since the click.
    if (n < 1 || n > o.quantity || rowWork.busy(o.id) || rowWork.checking(o.id) || mkt.lowering(o.id)) return;
    selling = null;
    // A trade marked this listing sold minutes ago, or logged a sale of it but couldn't mark it
    // sold (its notification said "see Orders"), or both: the click may be that sale.
    const q = sure ? null : soldQuestion(soldListing(o), settings.sales, settings.trades, Date.now(), thatOut);
    if (q) return askWhich(o.id, n, q);
    closeAsk(o.id);
    clickedAt.set(o.id, Date.now());
    clickedHad.set(o.id, tradesLogged(settings.sales));
    clickedOn.set(o.id, mkt.ordersWhose);
    soldWaits.hold(o.id, n, o.quantity);
  }
  function askWhich(id: string, n: number, q: NonNullable<ReturnType<typeof soldQuestion>>, waited: { whose: string | null } | null = askSold[id]?.waited ?? null) {
    const u = q.unmarked;
    askSold[id] = { id, no: ++asksOpened, n, waited, marked: q.marked, unmarked: u && { count: u.count, partner: u.partner, trades: u.trades, as: u.as } };
    askNow = Date.now();
  }
  /**
   * What a Sold on `its` asks before it is sent, if anything: a trade read since its click (none of
   * `had`) marked the listing of its set or its part, or its marking of this listing got no clear
   * answer, so this may be that sale. Looked at when the wait is up, and again on each Try again.
   * `again`: Try again, which also asks when such a trade's sale waits for this listing: not marked,
   * or with a "that sale" for it sent from another listing and not clearly answered (soldWaited).
   * When the wait is up that sale is taken as this Sold's, with no question.
   */
  const askSince = (its: SoldListing, had: ReadonlySet<string>, again = false) => {
    const now = Date.now();
    return soldElsewhere(its, settings.sales, had) || soldUnclear(its, settings.sales, had) || (again && soldWaited(its, settings.sales, had, now)) ? soldQuestion(its, settings.sales, settings.trades, now, thatOut) : null;
  };
  /** `n` sold of listing `id`, which had `from` copies at the click: its wait is up, or MyOrbiter is leaving. */
  async function commitSale(id: string, n: number, from: number | undefined) {
    const whose = clickedOn.get(id) ?? null;
    const o = mkt.listingsOf(whose).find((x) => x.id === id);
    if (!o) return;
    // The game's trade log got there first while Undo was showing: it already marked copies sold
    // and recorded the sale. Only what's left is yours: counted now, again right before the
    // request, after its record's save (sendRecorded), and on Try again. The copies taken are the
    // more of what the trades' sales say they marked since the click and the listing's fall since
    // then (copiesToSend): copies added to the listing meanwhile don't hide a trade's marking.
    // Nothing left by then sends nothing and says nothing: a listing gone (a trade closed it, or it
    // was removed), or trades that marked as many copies as were clicked, the listing staying.
    const click = { n, at: from ?? o.quantity, since: clickedAt.get(id) ?? Date.now(), had: clickedHad.get(id) ?? tradesLogged(settings.sales), whose };
    const left = () => copiesLeftToSend(mkt.listingsOf(whose), id, n, click.at, tradesMarked(settings.sales, id, click.since));
    const send = left();
    if (send < 1) return;
    // A trade read in the wait marked the listing of this one's set or its part, or its marking of this
    // listing got no clear answer: this may be that sale. MyOrbiter may be leaving, and the question
    // with it: what is kept in the settings is saved before it goes. After a change of platform the
    // question is drawn once the listing is shown again. It isn't sent unasked: a sale of its own
    // would be taken for that trade's and never reach the log (withSold).
    const q = askSince(soldListing(o), click.had);
    if (q) {
      askWhich(id, send, q, { whose });
      return keepWaiting(id, send, o.quantity, click.since, true);
    }
    await sendSale(o, send, left, true, click);
  }
  /**
   * Waits for a read of the listings newer than the call (`mkt.ordersAt` moving on): the routine
   * read, every 30 s (every 2 minutes while hidden, longer while warframe.market doesn't answer);
   * none is asked for here. A read that left before a failed Sold put its copies back is dropped
   * by the store (marketStore › sold), so the next one kept left after the failure. Only a read
   * of the same account and platform answers (core/soldMarks.ts › readAnswers): after a change of
   * account the row keeps checking until a read of the first one is in. `whose`: the account and
   * platform the Sold went out on, taken as it was sent (sendSale), so a wait that begins after
   * a sign-out still ends with a read of that account once it is signed in again.
   */
  const readWaits = new Set<{ seen: number | null; whose: string | null; go: () => void }>();
  $effect(() => {
    const at = mkt.ordersAt;
    untrack(() => {
      const whose = mkt.whose;
      for (const w of [...readWaits])
        if (readAnswers(w, at, whose)) {
          readWaits.delete(w);
          w.go();
        }
    });
  });
  const nextRead = (whose: string | null) => new Promise<void>((go) => readWaits.add({ seen: mkt.ordersAt, whose, go }));
  /** Sends told apart in their records (core/soldOut.ts). */
  let soldOuts = 0;
  /**
   * `mkt.sold`, with a record in the settings while it's out (core/soldOut.ts), taken away as
   * warframe.market answers: MyOrbiter gone before the answer (quit, the window closed, a reload)
   * leaves the record, and the next start tells the player. A failure while MyOrbiter is leaving
   * or an update is on its way (backend.ts › windowGoing) is kept too, with what is known of it
   * (core/soldOut.ts › soldFailure: refused, not sent, the listing already gone, or unclear): the
   * row that would say so goes with the window. Leaving waits a
   * moment for the answer (soldWait.svelte.ts › track). `trade`: "That sale", whose trade logged
   * the sale already. `recount`: a Sold from its wait (commitSale), whose record is saved before
   * the request goes and whose copies are counted again after that save (soldWait.svelte.ts ›
   * sendRecorded): a stop just after it was handed here leaves the disk saying it is out, told as
   * a maybe. Not when that save failed or was cut off at its cap: the request goes anyway, and a
   * stop then can leave the disk saying it waits, told as maybe sent. Resolves to undefined when
   * nothing is left to send by then (a trade marked every copy, or as many as were clicked, the
   * listing staying; or the listing is gone): nothing sent, and the record is taken away and saved
   * at once (sendRecorded). Try again (counted again as it is pressed, sendSale) and "That sale"
   * send at once. `whose`: the account and platform the listing was read on as it was clicked
   * (the store's `ordersWhose`), where the Sold goes even after a switch.
   */
  // The window stays after all (an update that stopped: no longer on offer, its install or its restart failed): a
  // failure kept for the next start is on its row, with Try again, and isn't told again.
  onDestroy(whenStaying(() => (settings.soldOut = soldStayed(settings.soldOut ?? []))));
  function soldOut(o: MyOrder, n: number, whose: string | null, failed: (reason: string) => void, trade = false, recount?: () => number, went?: (m: number, listing: MyOrder | undefined) => void): Promise<Sale | null | undefined> {
    const cur = mkt.listingsOf(whose).find((x) => x.id === o.id) ?? o;
    const at = Date.now();
    const key = `${o.id}|${at}|${++soldOuts}`;
    let why = "";
    const record = () => (settings.soldOut = withSoldOut(settings.soldOut ?? [], { key, id: o.id, item: mkt.item(o.itemId)?.name ?? "A listing", rank: cur.rank, quantity: Math.max(1, Math.min(n, cur.quantity)), platinum: cur.platinum, at, ...(trade ? { trade: true as const } : {}) }));
    const request = (m: number) => {
      // Fewer left after the save (a trade marked some): the record says what goes.
      if (m !== n) settings.soldOut = (settings.soldOut ?? []).map((x) => (x.key === key ? { ...x, quantity: m } : x));
      // The listing as the request goes, before the store lowers it on screen (`went`: sendSale's measure for an unclear end).
      went?.(m, mkt.listingsOf(whose).find((x) => x.id === o.id));
      return mkt.sold(o, m, {
        whose,
        failed: (r) => {
          why = r;
          failed(r);
        },
      });
    };
    let sent: Promise<Sale | null | undefined>;
    const unrecord = () => (settings.soldOut = (settings.soldOut ?? []).filter((x) => x.key !== key));
    if (recount) sent = sendRecorded(record, recount, request, unrecord);
    else {
      record();
      sent = request(n);
    }
    const p = sent.then(
      (sale) => {
        // Nothing left to send (a trade marked every copy, or as many as were clicked, and logged
        // its sale; or the listing is gone): taken away already (sendRecorded), and here again.
        if (sale === undefined) unrecord();
        else settings.soldOut = soldAnswered(settings.soldOut ?? [], key, { ok: !!sale, why, leaving: windowGoing() });
        return sale;
      },
      (e: unknown) => {
        settings.soldOut = soldAnswered(settings.soldOut ?? [], key, { ok: false, why: errorText(e), leaving: windowGoing() });
        throw e;
      },
    );
    soldWaits.track(p);
    return p;
  }
  /**
   * Sends a sale (after the undo wait, or Try again). A listing sold out leaves the table at once:
   * a faded copy of its row stays, saying "Sending…" then "Sold", until it's through; if
   * warframe.market refuses, the listing comes back with the reason and Try again.
   */
  let sending = $state<Record<string, MyOrder>>({});
  /** Listings you removed, still saying so on a faded row until it leaves. */
  let removed = $state<Record<string, MyOrder>>({});
  function sendSale(o: MyOrder, n: number, left: () => number, fromWait: boolean, click: { n: number; at: number; since: number; had: ReadonlySet<string>; whose: string | null }) {
    // Only the first try comes from the wait (its record saved first, its copies counted again).
    // Try again counts the copies left as it is pressed (`left`, counted from the click), so copies
    // a trade from the game marked since the failure aren't marked a second time, and sends them at
    // once, unless a trade read since the click may be this sale: then it asks first (below).
    // A failure of this Sold kept while an update downloads goes once its row moves on: not told again.
    const settled = () => (settings.soldOut = soldSettled(settings.soldOut ?? [], o.id, click.since));
    const none = () => {
      settled();
      delete sending[o.id];
      keptPlans.delete(o.id);
    };
    /** The last send as it went: its copies, the listing then (count and price), when, and whose listing (the click's). */
    let last: { count: number; quantity: number; listing: MyOrder; at: number; whose: string | null } | null = null;
    /** The sale into the log, joined to one a trade read since the click logged of it (withSold). */
    const log = (sale: Sale) => (settings.sales = withSold(settings.sales, soldListing(o), sale, { had: click.had, sentAt: last?.at ?? click.since, now: Date.now() }).slice(0, 2000));
    // An unclear end (it may have gone through): the row waits for the routine read of the
    // listings; then Try again sends what is still owed (or asks first, below), or the row offers to
    // log what most likely went (soldOnRow).
    const check = {
      unclear: (why: string) => soldFailure(why) === "unclear",
      // The account and platform the Sold went out on: the store may have none, or another, by the time it failed.
      read: () => nextRead(last?.whose ?? mkt.whose),
      verdict: () => (last ? soldChecked({ orders: mkt.orders, sales: settings.sales, id: o.id, n: click.n, quantityAtClick: click.at, clickAt: click.since, sent: last.count, quantityAtSend: last.quantity, sentAt: last.at }) : { kind: "none" as const }),
      // "Log n sold": the sale as a Sold logs it, at the price it was sent with; nothing is sent.
      log: (k: number) => {
        const l = last?.listing ?? o;
        settled();
        log(mkt.saleOf(l, k, last?.at));
      },
    };
    return soldOnRow(rowWork, o.id, n, left, fromWait, async (count, recount) => {
      // Try again (no `recount`): a trade read since the click is looked at as when the wait was up
      // (commitSale), and a sale of it that waits for this listing is asked about too: the listing
      // still holds its copies, so the trade may be another sale. Sent without asking, the Sold's
      // own sale would be taken for that trade's and never reach the log (withSold). Nothing is
      // sent, and the row goes back: "another" is a new click, which logs its own sale, and "that
      // sale" marks the copies and logs nothing. Only while the listing is among those shown, where
      // the question is drawn: after a change of platform the Sold goes without it, and a
      // set's own sale isn't logged apart from that trade's.
      const q = recount || !mkt.orders.some((x) => x.id === o.id) ? null : askSince(soldListing(o), click.had, true);
      if (q) {
        // Asked once the row is free: until then its answers are off, and one that is off can't take the focus.
        void rowWork.whenFree(o.id).then(() => askWhich(o.id, count, q));
        none();
        return null;
      }
      // Set once the row has taken the Sold, never before: a row that refused it keeps no faded copy.
      sending[o.id] = o;
      keptPlans.set(o.id, plans.get(o.id));
      let why = "";
      settled();
      const sale = await soldOut(o, count, click.whose, (r) => (why = r), false, recount, (m, l) => (last = l ? { count: Math.max(1, Math.min(m, l.quantity)), quantity: l.quantity, listing: l, at: Date.now(), whose: click.whose } : null));
      // Nothing left to send once the record was saved (a trade from the game marked every copy, or
      // as many as were clicked, and logged its sale; or the listing is gone): the row goes back,
      // and nothing is told.
      if (sale === undefined) {
        none();
        return null;
      }
      if (!sale) throw new Error(why || "warframe.market didn't take it");
      log(sale);
    }, none, check);
  }
  /**
   * "That sale", for a trade's sale the marking couldn't mark sold: the copies it couldn't mark
   * are marked now (the same call as Sold), and the trade's sale records them (markedForTrade).
   * No second sale is logged. One at a time for a trade's copies (claimTradeSale): an answer on
   * another listing while this one is out sends nothing.
   */
  function sendTradeSale(o: MyOrder, count: number) {
    if (!rowWork.free(o.id) || mkt.lowering(o.id)) return;
    const l = soldListing(o);
    // Nothing to send any more since the question was last drawn: it stays open and says why.
    askNow = Date.now();
    if (!tradeSaleAsk(l, o.platinum, [], settings.sales, askNow, thatOut).sends) return;
    closeAsk(o.id);
    const whose = mkt.ordersWhose;
    // A failure of it kept while an update downloads goes once it is tried again or settled.
    const since = Date.now();
    const settled = () => (settings.soldOut = soldSettled(settings.soldOut ?? [], o.id, since, true));
    sending[o.id] = o;
    keptPlans.set(o.id, plans.get(o.id));
    const words = { working: `Sending ${count} sold…`, done: `Sold ${count}`, fail: "Couldn't mark sold" };
    return rowAct(o.id, words, () =>
      markTradeSale(l, count, words, {
        sales: () => settings.sales,
        setSales: (sales) => (settings.sales = sales),
        out: thatOut,
        now: Date.now,
        close: (n, failed) => {
          settled();
          return soldOut(o, n, whose, failed, true).then((sale) => sale ?? null);
        },
        phase: (w) => (rowBusy.get(o.id).phase = w),
        // A trade's marking that may have gone through: the routine read of the listings after
        // this answer settles it before anything is sent (core/soldMarks.ts › unclearWent).
        read: () => nextRead(whose),
        orders: () => mkt.listingsOf(whose),
        unclear: (why) => soldFailure(why) === "unclear",
      }).then(() => void settled()),
    );
  }
  // A Sold (or "That sale") that runs on a row, failed there, or waits for its question's answer: until it
  // is settled, a press that shows hidden listings doesn't lower that listing under it (marketStore › notLoweredNow).
  mkt.soldOwed = (id) => {
    if (askSold[id]) return true;
    const stage = rowWork.doubt[id]?.stage;
    if (stage) return stage !== "gone";
    if (rowWork.soldFailed.has(id)) return true;
    const state = rowBusy.get(id).state;
    return (state === "working" || state === "failed") && [SOLD_COULDNT, SOLD_MAYBE].includes(rowWork.words[id]?.fail);
  };
  onDestroy(() => (mkt.soldOwed = () => false));
  /**
   * Rows gone from your listings (sold out, or removed), still showing how it went: "Sending…" or
   * "Removing…", then ticked off ("✓ Sold 2", "✓ Removed"). Once the tick has been seen the row
   * leaves and the rows below close up, as Sell spares' plan lines do.
   */
  // A Sold that may have gone through stays too, the listing gone, until the player acts on it ("Log n sold", Dismiss).
  const ghosts = $derived([...new Map([...Object.values(sending), ...Object.values(removed)].map((o) => [o.id, o])).values()].filter((o) => !mkt.orders.some((x) => x.id === o.id) && (rowBusy.get(o.id).state !== "idle" || !!rowWork.doubt[o.id])));
  const ghostIds = $derived(new Set(ghosts.map((o) => o.id)));
  /** How long a ticked-off row stays before it leaves (as Sell spares' plan lines). */
  const SEEN_MS = 650;
  const seeing = new Map<string, ReturnType<typeof setTimeout>>();
  $effect(() => {
    for (const o of ghosts) {
      const id = o.id;
      if (seeing.has(id) || rowBusy.get(id).state !== "done") continue;
      seeing.set(id, setTimeout(() => {
        seeing.delete(id);
        keptPlans.delete(id);
        delete sending[id];
        delete removed[id];
      }, SEEN_MS));
    }
  });
  $effect(() => () => {
    for (const t of seeing.values()) clearTimeout(t);
  });
  /** The table's rows: your listings, and any ghost, in its place. */
  const rows = $derived(sortedOrders);
  // The page going away (a page once opened stays until MyOrbiter quits) sends a sale that was
  // waiting. Quitting, the window's X and Reload the window don't take pages away: they send it
  // through the hook soldWaits sets while one waits or is out (backend.ts › beforeLeaving).
  $effect(() => () => soldWaits.flush());
  // While a trade's sale is asked about, the question follows the clock too (tradeSaleAsk).
  const askedUnmarked = $derived(Object.values(askSold).some((a) => a.unmarked));
  $effect(() => (askedUnmarked ? whileShownEvery("market", 1000, () => (askNow = Date.now()), () => askNow) : undefined));
  const fmt = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  /** The listing whose price history is open under its row. */
  let charted = $state<string | null>(null);
  // A minimum typed in: a whole number from 1 to 100,000 (as Sell spares takes it); an emptied or odd box keeps the one you had.
  function minFrom(box: HTMLInputElement, was: number): number {
    const v = box.value.trim() === "" ? null : minimumOf(Number(box.value));
    if (v == null) {
      box.value = String(was);
      return was;
    }
    return v;
  }
</script>

<!-- Esc closes the trade's-sale question opened last wherever the focus is (an answer may be off, the focus left on Sold): escAsk. -->
<svelte:window onpointerdown={outside} onkeydown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) escAsk(); }} />

<div class="page"><div class="page-inner">
  <PageHead title="Orders" brief="Your listings, repriced to the market price." blurb="Your warframe.market listings, repriced to the market price: Reprice follows the second-cheapest seller online or in game down, and a raise goes no higher than the cheapest." />

  <!-- The figures you trade by, one tile each: the headline figures, so vessels (pass 2, §8). -->
  {#if mkt.linked}
    {@const hiddenN = orders.filter((o) => !o.visible).length}
    <!-- One count for the vessel, the note and the tooltip: a buy order whose post got no answer yet takes a place too. -->
    <!-- A patron's account has no limit (orderLimit): no vessel, and no count of what is left. -->
    {@const limited = orderLimit(mkt.me) < Infinity}
    {@const allowed = LISTING_LIMIT - mkt.otherOrders - mkt.buyHeld}
    <section class="tiles" aria-label="Your trading">
      <div class="tile" title={limited ? `Listings: ${orders.length} of the ${allowed} warframe.market allows you here (${LISTING_LIMIT} in all, less your buy orders${mkt.buyHeld ? ", and a buy order whose post got no answer yet" : ""}), ${hiddenN} hidden` : `Listings: ${orders.length}, ${hiddenN} hidden; a patron's account has no limit on warframe.market`}>
        <span class="register">Listings</span>
        <div class="fv"><span class="mark fig" class:gold={mkt.room <= 0}>{orders.length}</span>
          {#if limited}<Vessel key="orders.listings" max={allowed} parts={[{ value: orders.length - hiddenN, label: "shown", tone: "var(--platinum)" }, { value: hiddenN, label: "hidden", tone: "var(--platinum-deep)" }]} label="Listings of those allowed" />{/if}</div>
        <p class="note">{!limited ? "No limit (patron)" : mkt.room <= 0 ? "At warframe.market's limit" : `${mkt.room} more allowed`} · {hiddenN} hidden</p>
        {#if !console && (shortShown || shortHidden)}
          <!-- Something to fix, so it shows whatever Details is set to. -->
          <p class="note" class:over={shortShown} title={`Listed more than you can deliver: ${shortShown} visible listing${shortShown === 1 ? "" : "s"} for more copies than you can deliver now, as Home counts them${shortHidden ? `, and ${shortHidden} hidden, which nobody can buy` : ""}. Each is flagged in the list, with what to do`}>{shortShown ? `! ${shortShown} listed more than you can deliver: fix ${shortShown === 1 ? "it" : "them"} below` : `${shortHidden} hidden listed more than you can deliver`}</p>
        {/if}
      </div>
      <div class="tile" title="Listed value: your visible listings, price × quantity">
        <span class="register">Listed value</span>
        <div class="fv"><span class="mark fig plat"><P v={listed} big /></span></div>
        <p class="note">platinum, at your prices</p>
      </div>
      <div class="tile" title={checkedAt ? `Undercut: ${undercut} of your ${against.length} shown listing${against.length === 1 ? "" : "s"} with another seller online or in game ask more than the cheapest of those sellers, at the check of ${fmt(checkedAt)}${nextPass ? `; next at ${fmt(+nextPass)}` : ""}. ${undercutLeft ? `Reprice leaves ${undercutLeft} of them as they are` : "Reprice changes each of them"}: it follows the second-cheapest seller down (never the cheapest alone), sends no change within ${BAND_WORDS}, and skips listings set to be left alone; Will set says why` : "Undercut: press Check prices to compare"}>
        <span class="register">Undercut</span>
        {#if checkedAt && against.length}
          <div class="fv"><span class="mark fig" class:bad={undercut}>{undercut}</span>
            <Vessel key="orders.undercut" value={undercut} max={against.length} tone="var(--oxblood)" label="Listings undercut, of those checked" /></div>
          <p class="note">of the {against.length} checked · {fmt(checkedAt)}</p>
          {#if tooLow.size}
            <!-- The other way round: priced so low that a sale loses platinum. Something to look at, so it shows whatever Details is set to. -->
            <p class="note low" title="Far too low: {tooLow.size} of your shown listings {tooLow.size === 1 ? 'asks' : 'ask'} under {Math.round(FAR_TOO_LOW_SHARE * 100)}% of both the item's daily price (a relic's: what it sold for lately) and the cheapest other seller online or in game, and at least {FAR_TOO_LOW_PLAT}p less than each. Marked in the list; the mark changes no price">! {tooLow.size} priced far too low: marked below</p>
          {/if}
        {:else}
          <div class="fv"><span class="mark fig none">–</span></div>
          <p class="note">{!checkedAt ? "not checked yet" : `${orders.some((o) => isShown(o)) ? "nobody else online sells them" : "none shown to buyers"} · ${fmt(checkedAt)}`}</p>
        {/if}
      </div>
      {#if !console && trades.limit != null}
        {@const resets = until(new Date(trades.resets).toISOString(), minute)}
        <div class="tile" title={`Trades left today: ${trades.used} made since 00:00 UTC, refreshes in ${resets}. ${tradesADay(trades.limit)}, each counting once whatever it carried (up to 6 items each way). Counted from the game's log while MyOrbiter was reading it`}>
          <span class="register">Trades left</span>
          {#if trades.left != null}
            <div class="fv"><span class="mark fig" class:gold={trades.left <= 3}>{trades.left}</span>
              <Vessel key="orders.trades" value={trades.left} max={trades.limit} label="Trades left today" /></div>
          {:else}
            <div class="fv"><span class="mark fig none">–</span></div>
          {/if}
          <p class="note">of {trades.limit} today · resets in {resets}</p>
        </div>
      {/if}
      <HelpMark part="orders.tiles" corner />
    </section>
  {/if}

  <!-- Only when signed in: it holds nothing else, and an empty plate would show. Beside the
       listings when the page is wide, above them otherwise; above the reason when warframe.market
       can't be reached. -->
  {#snippet statusPlate()}
    <section class="status">
      <span class="register">Your status</span>
      <div class="presence"><Presence {settings} tradesLeft={trades.left} resets={trades.resets} /></div>
      <div class="grow"></div>
      <span class="account">
        <span class="who register" title={`MyOrbiter's own sign-in to warframe.market; the token is kept in ${mkt.account?.backing === "keyring" ? "the system keyring" : "a private file"}`}>Signed in as <strong>{mkt.me?.ingameName ?? "?"}</strong></span>
        <ProgressButton variant="icon" icon="refresh" spin tone="quiet" job={reloadJob} label="Reload" working="Reloading…" doneLabel="Reloaded" failLabel="Couldn't reload" title="Fetch your listings from warframe.market again" disabled={!!mkt.op} onclick={reloadListings} />
        {@render signOut()}
      </span>
      <HelpMark part="orders.status" />
    </section>
  {/snippet}
  {#if mkt.linked && mkt.accountError}{@render statusPlate()}{/if}

  {#snippet signOut()}
    <span class="out">
      {#if signingOut}
        <span class="small">Sign out of warframe.market? Listing and repricing stop until you sign in again.</span>
        <button class="danger" onclick={() => { signingOut = false; mkt.signOut(); }} onkeydown={onEsc(() => (signingOut = false))}>Sign out</button>
        <button class="link quiet" onclick={() => (signingOut = false)} onkeydown={onEsc(() => (signingOut = false))} use:focusIt>Stay signed in</button>
      {:else}
        <IconButton icon="sign-out" tone="quiet" label="Sign out" title="Sign out: forget MyOrbiter's warframe.market sign-in" onclick={() => (signingOut = true)} />
      {/if}
    </span>
  {/snippet}

  <!-- A sortable column heading: click or Enter, again for the other way. -->
  {#snippet sh(key: OrderSortKey, label: string, cls: string, title: string)}
    <th class="sortable {cls}" {title} tabindex="0" aria-sort={sortBy.key === key ? (sortBy.desc ? "descending" : "ascending") : undefined} onclick={() => sortOn(key)} onkeydown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), sortOn(key))}>{label}{#if sortBy.key === key}<span class="arrow" aria-hidden="true">{sortBy.desc ? "▾" : "▴"}</span>{/if}</th>
  {/snippet}

  <!-- What a press that shows or hides several listings left to tell: red only where something went wrong. -->
  {#snippet toldLines(lines: ToldLine[], dismiss: () => void)}
    <div class="told small">
      <div role="status">{#each lines as l, i (i)}<p class:bad={l.bad}>{l.text}</p>{/each}</div>
      <button type="button" class="link quiet" onclick={dismiss}>Dismiss</button>
    </div>
  {/snippet}
  {#snippet showQuestion(how: "unreadable" | "damaged", n: number, disabled: boolean, onsend: () => void, from: string)}
    <SendAnyway words={unreadListingWords(how, n > 1)} question={n === 1 ? "Show this listing anyway?" : `Show these ${n} listings anyway?`} send={n === 1 ? "Show it anyway" : "Show them anyway"}
      title="Make {n === 1 ? 'it' : 'them'} visible to buyers, though your saved never-sell list and lowest prices couldn't be read" keep="Nothing is sent: what is hidden stays hidden" {disabled} {onsend} onkeep={() => (askShow = null)} back={(box) => box?.querySelector<HTMLElement>(from)} />
  {/snippet}

  <!-- A row's own work: what it's doing, then done, or why it failed with Try again. A Sold that
       may have gone through says so until the player acts on it: checking (Try again waits for the
       next read of the listings), then still listed (Try again) or gone (Log n sold). Try again on a
       Sold may ask a question instead of sending (sendSale), so its tooltips promise no send. -->
  {#snippet rowStatus(id: string)}
    {@const j = rowBusy.get(id)}
    {@const d = rowWork.doubt[id]}
    {#if d && j.state !== "working" && j.state !== "done"}
      <div class="rowst failed" role="status">
        <b class="bang" aria-hidden="true">!</b><span>{SOLD_MAYBE}: {d.why.replace(/[.\s]+$/, "")}. {soldDoubtWords(d.stage, d.count)}</span>
        {#if d.stage === "gone"}<button type="button" class="link" title="Log {d.count} sold in Sales, at the price it was sent with: nothing is sent to warframe.market" disabled={!rowFree(id)} onclick={d.log}>Log {d.count} sold</button>
        {:else if rowWork.retryOf[id]}<button type="button" class="link" title={d.stage === "checking" ? "Waits for the next read of your listings: the Sold may have gone through" : `Send the Sold again: ${d.count}; it may ask first when a trade since then could be this sale`} disabled={!rowFree(id)} onclick={rowWork.retryOf[id]}>Try again</button>{/if}
        {#if d.stage !== "checking"}<button type="button" class="link quiet" title="Leave it as it is: nothing is sent or logged" onclick={() => rowWork.dismiss(id)}>Dismiss</button>{/if}
      </div>
    {:else if j.state !== "idle"}
      <div class="rowst {j.state}" role="status">
        {#if j.state === "working"}<span class="busyword">{j.phase}<i aria-hidden="true"></i></span>
        {:else if j.state === "done"}<span class="tickoff"><Check on drawn size={.95} /></span>{j.note}
        {:else}<b class="bang" aria-hidden="true">!</b><span>{rowWork.words[id]?.fail ?? "Failed"}: {j.error}</span>{#if rowWork.retryOf[id]}<button type="button" class="link" title="Try the same change again" disabled={!rowFree(id)} onclick={rowWork.retryOf[id]}>Try again</button>{/if}{/if}
      </div>
    {/if}
  {/snippet}

  {#if mkt.error}<div class="alert">{mkt.error}</div>{/if}

  {#if mkt.accountError}
    <section class="panel">
      <HelpMark part="orders.unreachable" corner />
      {#if mkt.signInRefused}
        <h2 class="mark">warframe.market refused the sign-in</h2>
        <p class="prose">It no longer accepts MyOrbiter's sign-in (it expired, or was signed out elsewhere). Sign out, then sign in again: listing and repricing wait until you do.</p>
        <div class="row"><button class="stamp" onclick={() => mkt.signOut()}>Sign out</button></div>
      {:else if proxy.problem}
        <!-- Nothing but the update check is sent while the proxy set can't be used: trying again would change nothing. -->
        <h2 class="mark">Can't reach warframe.market</h2>
        <p class="prose">You're signed in, but {proxy.problem}</p>
        <div class="row">{@render signOut()}</div>
      {:else}
        <h2 class="mark">Can't reach warframe.market</h2>
        <p class="prose">You're signed in, but warframe.market didn't answer: {mkt.accountError}. MyOrbiter tries again every minute; your listings and the repricer come back on their own.</p>
        <div class="row"><ProgressButton job={retryJob} label="Try again now" working="Trying…" doneLabel="Connected" failLabel="Still no answer" status title="Try reaching warframe.market now instead of waiting for the next minute" disabled={!!mkt.op} onclick={retryAccount} />{@render signOut()}</div>
      {/if}
    </section>
  {:else if !mkt.linked}
    <section class="panel signin">
      <HelpMark part="orders.sign-in" corner />
      <h2 class="mark">Sign in to warframe.market</h2>
      <p class="prose">{console ? "MyOrbiter signs in to warframe.market itself." : "MyOrbiter keeps its own sign-in, separate from TennoScope's."} The token goes into your system keyring; the password is sent to warframe.market once and never stored.</p>
      <p class="prose dim small">{MARKET_LINE} You need one to list, reprice, import sales, trade rivens, give +rep, go online and plan sales on Sell spares. Prices, the reward screen, fissures and the other pages work without one. No account yet? <button type="button" class="link" title="Open warframe.market in your browser, where an account is made" aria-busy={links.isOpening(MARKET_SITE)} onclick={() => openUrl(MARKET_SITE)}><Opening url={MARKET_SITE}>Make one on warframe.market ↗</Opening></button></p>
      {#if how === "password"}
        <form class="row" onsubmit={(e) => { e.preventDefault(); mkt.signIn(email, password).then(() => (password = "")); }}>
          <input type="email" placeholder="Email" aria-label="warframe.market email" bind:value={email} autocomplete="username" />
          <input type="password" placeholder="Password" aria-label="warframe.market password" bind:value={password} autocomplete="current-password" />
          <button class="stamp" disabled={!email || !password || !!mkt.busy}>{mkt.busy ?? "Sign in"}</button>
        </form>
      {:else}
        <form class="row" onsubmit={(e) => { e.preventDefault(); mkt.useToken(token).then(() => (token = "")); }}>
          <input class="wide" type="password" placeholder="JWT token from a signed-in browser" aria-label="warframe.market token" bind:value={token} />
          <button class="stamp" disabled={!token || !!mkt.busy}>{mkt.busy ?? "Use token"}</button>
        </form>
        <p class="dim small">In a browser signed in to warframe.market: developer tools → Storage → Cookies → copy the value of <code>JWT</code>.</p>
      {/if}
      <p class="dim small"><button type="button" class="link" data-field="orders.sign-in-how" title={how === "password" ? "Sign in with the token of a browser already signed in to warframe.market" : "Back to the email and password"} onclick={() => (how = how === "password" ? "token" : "password")}>{how === "password" ? "Paste a token instead" : "Use email and password instead"}</button></p>
    </section>
  {:else}
  <div class="desk">
  <div class="side">
    {@render statusPlate()}

    {#if whisperers.length}
      <!-- The private chats of this session: one place to find a buyer again once the toast is gone. -->
      <section class="whispers" aria-label="Private chats this session">
        <span class="register" title="Who a private chat opened with in game this session: they whispered you, or you whispered them (the game's log doesn't say which)">Private chats this session</span>
        {#each whisperers as w (w.name)}
          <span class="wh">
            <b>{w.name}</b>{#if w.at != null}<span class="dim small">{agoWord(w.at)}</span>{/if}
            <CopyButton look="chip" text={`/invite ${w.name}`} label="Invite" title="Copy /invite {w.name}, to paste in game chat and invite them to your squad for the trade" />
            <button type="button" class="link quiet small" title="Their warframe.market profile: reputation and reviews" aria-busy={links.isOpening(`https://warframe.market/profile/${encodeURIComponent(w.name)}`)} onclick={() => openUrl(`https://warframe.market/profile/${encodeURIComponent(w.name)}`)}><Opening url={`https://warframe.market/profile/${encodeURIComponent(w.name)}`}>profile ↗</Opening></button>
          </span>
        {/each}
        <HelpMark part="orders.whispers" />
        {#if whisperHid}<span class="dim small" title={`The last-copy rule (Settings, Trades): your last copies are hidden when a private chat opens, so a second buyer doesn't come for the same one. Each comes back after the wait only if an inventory read newer than the chat's opening still has the copy. ${SYNC_READS_NOW}. To show one sooner, use its Shown switch: the rule then leaves it as you set it until the next chat opens`}>{whisperHid} last cop{whisperHid === 1 ? "y" : "ies"} hidden for now</span>{/if}
      </section>
    {/if}

    <!-- Sell spares has a page of its own: one line here says what it would list, and a plan being
         applied stays in sight. -->
    {#if !console}
      {@const plan = mkt.bulk ? sparesSummary.changes : 0}
      <button type="button" class="sparesline" id="spares" title="Sell spares: choose what to sell and how, look over the plan, list it in one go" onclick={() => go("spares")}>
        <GameIcon name="platinum" size={18} />
        <span class="register">Sell spares</span>
        <span class="small dim sub">{#if mkt.applying && mkt.progress}Applying the plan: {mkt.progress.done} of {mkt.progress.total}{:else}{#if sparesSummary.at != null}{sparesSummary.listings} listing{sparesSummary.listings === 1 ? "" : "s"} ready from {sparesSummary.kinds} kind{sparesSummary.kinds === 1 ? "" : "s"} · {sparesSummary.estimate ? "~" : ""}<P v={Math.round(sparesSummary.plat)} dim />{:else}Choose what to sell and how{/if}{#if plan} · a plan of {plan} change{plan === 1 ? "" : "s"} to look over{/if}{/if}</span>
        <span class="go register">Open <Icon name="arrow-right" size={12} /></span>
      </button>
    {/if}

  </div>
  <div class="work">
    <!-- Your listings: the heading and the trade-chat line on one row, where to add one under it. -->
    <div class="listhead">
      <div class="lhtop">
      <h2 class="register yours">Your listings</h2>
      {#if wts.length}<CopyButton class="wts" text={() => wts[wtsAt]} label={wts.length > 1 ? `Copy trade-chat line ${wtsAt + 1} of ${wts.length}` : "Copy trade-chat line"} sizer={wts.length > 1 ? [`Copy trade-chat line ${wts.length} of ${wts.length}`] : []} oncopied={() => (wtsNext = wtsAt + 1)}
        title={`Copy your shown listings as a trade chat line, to paste in game too:\n${wts[wtsAt]}${wts.length > 1 ? `\n(${wts.length} lines: each press copies the next)` : ""}`} />{/if}
      <HelpMark part="orders.listings" />
      </div>
      <section class="newlisting" aria-label="New listing">
        <span class="register">New listing</span>
        <span class="searchbox" bind:this={searchBox}><input type="search" title="Shows only what matches what you type" placeholder={anything ? "Find anything to sell…" : "Find something you own…"} bind:value={search} aria-label={anything ? "Find anything to sell" : "Find something you own"}
          oninput={() => { searchOpen = true; active = 0; }} onfocus={() => (searchOpen = true)} onkeydown={searchKey} />
        {#if matches.length && searchOpen}<div class="results">
            {#each matches as x, i (x.it.id)}
              <button class="pick" class:active={i === active} tabindex="-1" onpointerenter={() => (active = i)} onclick={() => pick(x)}>
                <Named file={model.imageOf(x.it.name.replace(/ Set$/, ""))} name={x.it.name} size={26} />
                {#if unread}<span class="dim small">how many you hold isn't known</span>{:else if !console}<span class="dim small">{x.spareShown ? `${x.spareShown.quantity} spare of ${x.held}` : `you hold ${x.held}`}{usedTag(usedOf(model, x.it))}</span>{/if}
              </button>
            {/each}
          </div>{/if}</span>
        {#if anything && (!matches.length || !searchOpen)}<span class="dim small hint">Type a name, pick it, then set how many you have to sell and the price.{#if unread}{" "}No inventory has been read, so MyOrbiter can't check how many you hold: list only what you have and can spare.{/if}</span>
        {:else if !matches.length || !searchOpen}<span class="dim small hint">or the <Icon name="list" size={13} /> on any card or row in Inventory, Sets, Prime parts, Arcanes, Mods or Relics.</span>{/if}
        <HelpMark part="orders.new-listing" />
      </section>
    </div>
    <div class="bar tools">
      <div class="grp">
        <ProgressButton job={checkJob} busy={mkt.pass === "Checking prices"} progress={mkt.pass === "Checking prices" ? passFill : undefined} label="Check prices" working={passCount ? `Checking ${passCount}` : "Checking…"} sizer={["Checking 00/00", "00 to reprice"]}
          title={mkt.pass === "Checking prices" && !mkt.passManual ? "The timer's own check is running" : "Read the order books and show, per listing below, what it would be repriced to"} disabled={!!mkt.busy} onclick={checkPrices} />
        <ProgressButton tone="primary" class="reprice" job={repriceJob} busy={mkt.pass === "Repricing"} progress={mkt.pass === "Repricing" ? passFill : undefined} label={pending ? `Reprice ${pending}` : "Reprice"} working={passCount ? `Repricing ${passCount}` : "Repricing…"} sizer={["Repricing 00/00", "00 repriced"]}
          title={mkt.pass === "Repricing" && !mkt.passManual ? "Apply automatically is sending new prices now" : pending ? `Send the new prices to warframe.market: the ${pending} listing${pending === 1 ? "" : "s"} with a Will set` : "Nothing to change: Check prices first, or every listing matches already"} disabled={!!mkt.busy || !pending} onclick={pressReprice} />
      </div>
      {#if askReprice && held && pending}
        <div class="askreprice" role="group" aria-label="Reprice without your saved lowest prices?">
          <p class="small warn" role="note">{unreadRepriceWords(held)} Reprice {pending === 1 ? "this listing" : `these ${pending} listings`} anyway?</p>
          <button type="button" class="danger" disabled={!!mkt.busy} title="Send the new prices to warframe.market, though your saved lowest prices and the listings left alone couldn't be read" onclick={() => repriceNow(true)}>Reprice anyway</button>
          <button type="button" title="Nothing is sent: your listings keep their prices" onclick={dontReprice} onkeydown={(e) => { if (e.key === "Escape") { e.stopPropagation(); dontReprice(e); } }} use:focusIt>Don't send</button>
        </div>
      {/if}
      {#if lastFail && !mkt.pass}<p class="err small lastfail" role="status">{lastFail.why} <button type="button" class="link" onclick={lastFail.again}>Try again</button> <button type="button" class="link quiet" onclick={() => (lastFail = null)}>Dismiss</button></p>{/if}
      <!-- The repricer's settings fold into one line that says how it's set: they're set once, not each
           visit. Open, plain groups, each with its heading, its controls and a short line under the
           control it explains; the full rules are in each switch's tooltip and behind the "?". The
           panel shows every switch that makes MyOrbiter act on warframe.market by itself, the same
           list as Settings, Trades. -->
      <Fold label={autoLine} title="The automatic settings: checking and changing prices on a timer, the floor under prices, the lowest price anything is listed at, and what happens after a trade">
        <div class="autopanel">
          <section class="pg" aria-labelledby="auto-check-h">
            <h3 class="register" id="auto-check-h">Checking prices<HelpMark part="orders.automatic" /></h3>
            <div class="grp autos">
              <!-- Time left to the next timed pass: a hairline that runs out (longer while warframe.market isn't answering). -->
              {#if nextPass && !mkt.pass}{#key `${lastCheck}|${passWait}`}<i class="countdown" aria-hidden="true" style:animation-duration="{passWait}ms" style:animation-delay="-{Math.min(passWait, Math.max(0, Date.now() - (lastCheck ?? 0)))}ms"></i>{/key}{/if}
              <Chip bind:on={settings.autoCheck} label="Check automatically" title={AUTO_CHECK_LINE} onchange={(on) => { if (!on) settings.auto = false; }} />
              <select bind:value={settings.every} aria-label="How often" title="How often the automatic check runs" disabled={!settings.autoCheck && !settings.auto}>
                {#each EVERY_CHOICES as m (m)}<option value={m}>{everyWords(m)}</option>{/each}
              </select>
            </div>
            <p class="dim small why">{autoCheckShort(settings.every)}</p>
          </section>
          <section class="pg" aria-labelledby="auto-apply-h">
            <h3 class="register" id="auto-apply-h">Changing prices</h3>
            <div class="grp"><Chip bind:on={settings.auto} label="Apply automatically" title={held ? heldPricesWords(held, settings.auto) : autoApplyLine(console)} onchange={(on) => { if (on) settings.autoCheck = true; }} /></div>
            {#if held}<p class="small why">{heldPricesWords(held, settings.auto)}.</p>{:else}<p class="dim small why">{autoApplyShort(console)}</p>{/if}
            <p class="dim small why">It never lowers a price under {Math.round(AUTO_FLOOR_SHARE * 100)}% of the one you last set or approved for that listing, nor under the floors below; that mark never holds back a raise, and more than halving waits for Reprice. {GREY_AREA}.</p>
            <div class="grp">
              <span class="register">Floor</span>
              <select bind:value={settings.minShare} aria-label="Floor" title="Never lower a listing under this share of the item's daily market price (or a listing's own floor in the table, if higher)">
                {#each [0, 0.3, 0.5, 0.7, 0.85] as f (f)}<option value={f}>{f ? `${f * 100}% of market` : "none"}</option>{/each}
              </select>
              <span class="register" title="Nothing is listed or repriced below this, anywhere in MyOrbiter, unless its kind has its own minimum on Sell spares. The same setting as Never under on Sell spares">Never under</span>
              <input class="minp" type="number" min="1" inputmode="numeric" value={settings.minPrice} aria-label="Minimum price" onchange={(e) => (settings.minPrice = minFrom(e.currentTarget, settings.minPrice))} onwheel={(e) => e.currentTarget.blur()} />
              <Metal kind="plat" size={14} />
              <button type="button" class="link small" title="Minimums by kind (relics, mods, prime parts…), each replacing this one for its kind: set on Sell spares{Object.keys(settings.minByCategory ?? {}).length ? `. Now: ${minimumsText(settings)}` : ""}" onclick={() => go("spares")}>by kind on Sell spares</button>
            </div>
            <p class="dim small why">Floor: no listing lowered under this share of its daily price (or a listing's own floor, if higher). Never under: nothing listed or repriced lower, unless its kind has its own minimum.</p>
          </section>
          {#if !console}
            <section class="pg" aria-labelledby="auto-trade-h">
              <h3 class="register" id="auto-trade-h">After a trade</h3>
              <div class="pair">
                <div><Chip bind:on={settings.autoTrades} label="Mark sales sold from the game" title={AUTO_TRADES_LINE} /><p class="dim small why">{AUTO_TRADES_SHORT}</p></div>
                <div><Chip bind:on={settings.autoRep} label="Give +rep by itself" title={AUTO_REP_LINE} /><p class="dim small why">{AUTO_REP_SHORT}</p></div>
              </div>
            </section>
            <section class="pg" aria-labelledby="auto-whisper-h">
              <h3 class="register" id="auto-whisper-h">When a private chat opens</h3>
              <div class="grp"><Chip bind:on={settings.lastCopy.optIn} label="Hide last copies when a private chat opens" title={`Off unless you turn it on. ${LAST_COPY_LINE.replace("after the time below", `after ${hideMinutesOf(settings.lastCopy.minutes)} min (Settings, Trades)`)}`} /></div>
              <p class="dim small why">Off unless you turn it on. Any private chat that opens in game hides each listing you have one copy of; it comes back after {hideMinutesOf(settings.lastCopy.minutes)} min if a newer inventory read still has it.</p>
            </section>
          {/if}
        </div>
      </Fold>
      {#if nextPass}<span class="register next" title={nextCheckWhy(settings.every, mkt.passFailures, passWait, +nextPass, minute)}>{mkt.pass && !mkt.passManual ? "Checking now" : `Next check ${whenWords(+nextPass, minute)}`}</span>{/if}
      {#if hiddenOrders.length || showJob.state !== "idle"}<ProgressButton class="showall" variant="link" job={showJob} label={hiddenOrders.length === 1 ? "Make 1 hidden listing visible" : `Make ${hiddenOrders.length} hidden listings visible`} working="Showing {showJob.done}/{showJob.total ?? '…'}" sizer={[`Showing ${hiddenOrders.length}/${hiddenOrders.length}`]} title="Make every hidden listing visible to buyers again. One with more copies than can go by now is shown with the ones that can" disabled={!!mkt.op} onclick={() => showAll()} />{/if}
      {#if askShow === "all" && held}{@render showQuestion(held, hiddenOrders.length, !!mkt.op, () => showAll(true), "button.showall")}{/if}
      {#if allTold}{@render toldLines(allTold, () => (allTold = null))}{/if}
      <HelpMark part="orders.reprice" />
    </div>

    <!-- Hide under a price: for a day with few trades left, the cheap listings come off for a while
         and the dear ones stay up. Each press asks warframe.market once per listing; nothing acts by itself. -->
    <section class="hideunder" id="hide-under" aria-label="Hide under a price">
      <span class="register">Hide under</span>
      <input class="minp" type="number" min="1" step="1" inputmode="numeric" value={hidePrice ?? ""} placeholder="price" aria-label="Hide shown listings priced under" title="Whole platinum: listings priced under this are hidden by the button, not those at it" oninput={(e) => setHidePrice(e.currentTarget)} onwheel={(e) => e.currentTarget.blur()} />
      <Metal kind="plat" size={14} />
      <ProgressButton job={hideJob} label={hideLabel(toHide.length, hidePrice)} working="Hiding {hideJob.done}/{hideJob.total ?? '…'}" sizer={[`Hiding ${toHide.length}/${toHide.length}`]}
        title={underWaits ? `Waits until ${underWaits.toLowerCase()} is done: the two don't run at once` : hidePrice == null ? "Type a price first: the button hides your shown listings priced under it" : toHide.length ? `Hide from buyers, one after another, the ${plural(toHide.length, "shown listing")} priced under ${hidePrice}p. Listings at ${hidePrice}p or more, hidden ones and buy orders are left as they are` : `No shown listing is priced under ${hidePrice}p`}
        disabled={!!mkt.busy || !toHide.length} onclick={hideUnder} />
      {#if underBack.back.length || showUnderJob.state !== "idle"}<ProgressButton class="showunder" variant="link" job={showUnderJob} label={showBackLabel(underBack.entries)} working="Showing {showUnderJob.done}/{showUnderJob.total ?? '…'}" sizer={[`Showing ${underBack.back.length}/${underBack.back.length}`]}
        title={underWaits ? `Waits until ${underWaits.toLowerCase()} is done: the two don't run at once` : "Make visible again the listings this button hid that are still hidden and unchanged, each checked again as it comes up. Each is checked as Make hidden listings visible checks it (never-sell, the minimum, the copies you can spare): one with more copies than can go by now is shown with the ones that can, and one held back stays hidden; both are named. Listings hidden another way stay hidden, and one a whisper hid too stays hidden until that wait is over"}
        disabled={!!mkt.busy || !underBack.back.length} onclick={() => showUnder()} />{/if}
      {#if askShow === "under" && held}{@render showQuestion(held, underBack.back.length, !!mkt.busy, () => showUnder(true), "button.showunder")}{/if}
      {#if underWaits && (toHide.length || underBack.back.length)}<span class="dim small" role="status">Waits until {underWaits.toLowerCase()} is done</span>{/if}
      {#if !console && trades.left != null}<span class="dim small tradesleft" title="Trades left today, as the Trades left tile counts them. Shown here only: nothing is hidden or shown by itself">{plural(trades.left, "trade")} left today</span>{/if}
      <HelpMark part="orders.hide-under" />
      {#if underTold}{@render toldLines(underTold, () => (underTold = null))}{/if}
    </section>

    <!-- Each row's controls stay Tab stops (each must be reachable), about eight a listing: a
         keyboard player can jump past them all, as Skip to page jumps the sidebar. Shown on focus. -->
    {#if rows.length}<a class="skiprows" href="#orders-after" title="Jump past the listings' table" onclick={(e) => { e.preventDefault(); document.getElementById("orders-after")?.focus(); }}>Skip past the listings</a>{/if}
    <table class="orders" class:ownfloors={rows.some((o) => floorOf(o) != null)}>
      <thead data-card="sort">
        <tr>
          {@render sh("name", "Item", "", "Sort by name")}{@render sh("qty", "Qty", "right", "Sort by how many you list")}{@render sh("price", "Your price", "right", "Sort by your price (click again for the other way)")}{@render sh("cheapest", "Market price", "", "The second-cheapest seller online or in game right now, one order each, and how many sellers there are, from the last check. Reprice follows it down (the cheapest alone isn't followed: it may be bait); a raise goes no higher than the cheapest seller. Sort by it")}<th class="vslow" title="Your price against the cheapest seller online or in game at the last check: +n when someone is under you (undercut), Even when you match them, −n when you're the cheapest. Reprice follows the second-cheapest seller down, not the cheapest; a raise goes no higher than the cheapest seller">Against lowest</th>
          {@render sh("change", "Will set", "right willset", "What the repricer would change the price to, and why. Sort by the change (the biggest rises first, falls last)")}<th class="right floorcol" title="Never go below this">Floor</th><th class="center" title="Reprice on: you change this listing's price with Reprice, down to the second-cheapest seller online or in game (never under its floor), and a raise goes no higher than the cheapest seller; MyOrbiter changes it by itself only while Apply automatically is on. Off: left alone, its price stays as you set it">Reprice</th><th class="center" title="Whether buyers see the listing on warframe.market (hidden ones keep their place)">Shown</th><th></th>
        </tr>
      </thead>
      <!-- One body a listing (its row, and the rows under it), so it can leave whole. It fades in its
           place and the rest close up once it has gone; a sort snaps to the new order: no transform on
           a table part (motion.ts). -->
      {#each rows as o (o.id)}
        {@const it = mkt.item(o.itemId)}
        <tbody out:leave={{ duration: SETTLE }}>
          {#if ghostIds.has(o.id)}
            <!-- Sold out or removed: the listing is gone, this row stays to say how it went, then leaves. -->
            <tr class="order ghost" class:done={rowBusy.get(o.id).state === "done"}>
              <td class="fade c-item" colspan="10"><div class="ghostline"><Named file={model.imageOf(it?.name ?? "")} name={it?.name ?? o.itemId} />{@render rowStatus(o.id)}</div></td>
            </tr>
          {:else}
          {@const p = plans.get(o.id)}
          {@const shown = isShown(o)}
          {@const paused = isPaused(settings.paused, o)}
          {@const have = stock(o)}
          {@const change = changeOf(o)}
          {@const nm = it?.name ?? o.itemId}
          {@const usual = usuals.get(o.id)}
          <tr class="order" class:hidden={!shown}>
            <td class="fade c-item">
              <Named file={model.imageOf(it?.name ?? "")} name={it?.name ?? o.itemId}>
                {#if it}<button type="button" class="charted" class:on={charted === o.id} aria-label="Price history: {nm}" aria-expanded={charted === o.id} title="What it sold for over the last 90 days, against your price" onclick={() => (charted = charted === o.id ? null : o.id)}><Icon name="chart" size={13} /></button>{/if}
                {#if rankLabel(o)}<span class="tag">{rankLabel(o)}</span>{/if}
                {#if it && collecting.has(it.name) && !o.rank}{@const c = collecting.get(it.name)!}<span class="tag ok" title="You're collecting copies to max it ({c.copies} of {c.needed}, on Arcanes): selling these sets you back">still collecting</span>{/if}
              </Named>
              {@render rowStatus(o.id)}
            </td>
            <td class="right c-qty" data-label="Qty">
              <input type="number" min="1" inputmode="numeric" class:edited={change?.quantity != null} value={typedQuantity(edits[o.id], o.quantity) ?? o.quantity} readonly={!!saving[o.id]}
                oninput={(e) => edit(o, "quantity", e.currentTarget.value)} onkeydown={(e) => editKey(o, e)} onwheel={(e) => e.currentTarget.blur()} aria-label="Quantity: {nm}" />
            </td>
            <td class="right c-price" data-label="Your price">
              <input type="number" min="1" inputmode="numeric" class:edited={change?.platinum != null} value={edits[o.id]?.platinum ?? o.platinum} readonly={!!saving[o.id]}
                oninput={(e) => edit(o, "platinum", e.currentTarget.value)} onkeydown={(e) => editKey(o, e)} onwheel={(e) => e.currentTarget.blur()} aria-label="Your price: {nm}" />
              <!-- Narrow windows hide Will set: what Reprice would do shows under the price instead. -->
              {#if p?.change && !paused && shown && !change}<div class="willnote" class:up={p.target > o.platinum} title={p.reason === "floor" ? "Reprice sets this, held up by the floor" : "Reprice sets this"}>→ {p.target}p{p.reason === "floor" ? (p.competitor.price != null && p.target > p.competitor.price ? " · over market" : " · floor") : ""}</div>{/if}
              {#if tooLow.has(o.id)}<!-- svelte-ignore a11y_no_noninteractive_tabindex --><div class="lowmark"><span class="tag alert" tabindex="0" title={tooLowTitle(o.platinum, usuals.get(o.id)!, p!.competitor.lowest!.platinum)}>too low</span></div>{/if}
              {#if badEdit(o)}<p class="err small">{badEdit(o)}</p>{/if}
              {#if change}
                {@const over = overHeld(o)}
                {#if over}<p class="err small">{over}</p>{/if}
                <div class="save">
                  <ProgressButton variant="icon" icon="check" tone="gold" job={rowBusy.get(o.id)} state={rowBusy.get(o.id).working ? "working" : "idle"} label="Save: {nm}" working="Saving…" title={over ?? (soldWaits.pending[o.id] ? "A Sold waits on this listing: save once it's sent, or Undo it first" : "Save: update the listing on warframe.market (Enter)")} disabled={!!mkt.op || !!over || !!soldWaits.pending[o.id]} onclick={() => save(o)} />
                  <IconButton icon="undo" tone="quiet" label="Undo: {nm}" title="Undo: put back {o.quantity} at {o.platinum}p (Esc)" onclick={() => revert(o)} />
                </div>
              {/if}
            </td>
            <td class="fade c-comp" data-label="Market price">
              {#if p && p.competitor.price != null}
                <span class="comp"><P v={p.competitor.price} /> <span class="dim small"><span class="who" title={p.competitor.cheapest?.name ?? undefined}>{p.competitor.cheapest?.name}</span>&nbsp;· <span class="nowrap" title="Sellers online or in game, one order each">{p.competitor.sellers} online</span>{#if p.competitor.lowest && p.competitor.lowest.platinum !== p.competitor.price}<span class="nowrap" title="{p.competitor.lowest.name ?? 'One seller'} asks {p.competitor.lowest.platinum}p, the cheapest. The cheapest alone isn't followed down, the second-cheapest is, so one listing (bait or a mistake) can't pull your price down; a raise stops at this price. Buy it if it's a deal."> · cheapest {p.competitor.lowest.platinum}p</span>{/if}</span></span>
                {@const goes = goesFor(p, usual)}
                {@const asks = followedAsks(p, usual)}
                {#if goes != null}<div class="register goes" title={fromSales(it) ? `Every seller online or in game asks more than twice what it really goes for: what it sold for lately, or what sellers on the site ask if that's lower (${p.competitor.askLevel ?? "–"}p, in game or not).${p.crack ? "" : " Priced at that, so it sells."}` : `Every seller online or in game asks more than twice its daily price. ${DAILY_PRICE}. Priced at that, so it sells.`}>{fromSales(it) ? "goes for" : "daily price"} ~{goes}p</div>
                {:else if asks != null}<div class="register goes" title="{asksWhy(p, asks)}. That is only what is asked, not a price it sold at">sellers ask ~{asks}p</div>
                {/if}
              {:else if p}<span class="dim small" title="The market price needs two sellers online or in game">{p.competitor.sellers ? "One seller online" : "Nobody online"}</span>
              {:else if !shown || paused}<span class="none" title="The order book isn't read for a listing that's {shown ? 'left alone' : 'hidden'}">–</span>
              {:else}<span class="dim small">Not checked yet</span>{/if}
              <!-- The next prices up, and what it usually goes for, on one line; not the latter when the line above says it (goesFor). -->
              {#if !(p && goesFor(p, usual) != null)}
                <div class="also">
                  {#if p && p.competitor.price != null && p.competitor.ladder.length > 1}<span class="register ladder" title="The market price and the next ones up, sellers online or in game">{p.competitor.ladder.join(" · ")}</span>{/if}
                  {#if it && usual}{@const w = usualWords(usual, model, it)}<span class="register usual" class:unknown={usual.price == null} title={w.title}>{w.word}</span>{/if}
                </div>
              {/if}
            </td>
            <td class="vslow">
              {#if shown}
                {@const d = againstLowest(o, p)}
                {#if d != null}<span class="tag vs" class:under={d > 0} title={d > 0 ? `${p?.competitor.lowest?.name ?? "A seller"} asks ${p?.competitor.lowest?.platinum}p, ${d}p under your ${o.platinum}p` : d === 0 ? "You match the cheapest seller online or in game" : `You're the cheapest, ${-d}p under the next seller online or in game`}>{d > 0 ? `+${d}` : d === 0 ? "Even" : `−${-d}`}</span>{/if}
              {/if}
            </td>
            <td class="right fade willset">
              {#if p?.change && !paused && shown}<span class="target" class:down={p.target < o.platinum} class:up={p.target > o.platinum}><span class="dim">{o.platinum} →</span> <P v={p.target} /> <span class="delta">{p.target > o.platinum ? "+" : "−"}{Math.abs(p.target - o.platinum)}</span>{#if p.reason === "floor" && crackHeld(o, p) != null}<!-- svelte-ignore a11y_no_noninteractive_tabindex --><span class="tag ok" tabindex="0" title="A crack of it is worth about {crackHeld(o, p)}p{inRadshare()}, and the relic sells for more: its price isn't set under {p.floor}p">crack</span>{:else if p.reason === "floor" && p.competitor.price != null && p.target > p.competitor.price}<!-- svelte-ignore a11y_no_noninteractive_tabindex --><span class="tag alert" tabindex="0" title={minimumHeld(o, p) != null ? `Your ${p.floor}p minimum (Sell spares) is over the market price (${p.competitor.price}p): at this price it's unlikely to sell. Lower the minimum on Sell spares, or take it down.` : `Your floor (${p.floor}p) is over the market price (${p.competitor.price}p): at this price it's unlikely to sell. Lower this listing's floor, or take it down.`}>over market</span>{:else if p.reason === "floor"}<!-- svelte-ignore a11y_no_noninteractive_tabindex --><span class="tag ok" tabindex="0" title={minimumHeld(o, p) != null ? `Held up by your ${p.floor}p minimum (Sell spares)` : "Held up by the floor"}>{minimumHeld(o, p) != null ? "minimum" : "floor"}</span>{:else if p.reason === "median" && followedAsks(p, usual) != null}<span class="tag" title="{asksWhy(p, followedAsks(p, usual)!)}">sellers ask</span>{:else if p.reason === "median"}<span class="tag" title="Every seller online or in game asks more than twice {fromSales(it) ? 'what it really goes for' : 'its daily price'} ({p.competitor.lowest?.platinum ?? p.competitor.price}p and up): priced at that instead">{fromSales(it) ? "sells for" : "daily price"}</span>{/if}</span>
              {:else if !shown}<span class="register" title="Hidden listings aren't repriced">hidden</span>
              {:else if paused}<span class="register" title="Its Reprice switch is off: neither Reprice nor Apply automatically changes this price">left alone</span>
              {:else if p && p.reason !== "crack" && goesFor(p, usual) != null}<span class="register ok" title="At {fromSales(it) ? 'what it really goes for' : 'its daily price'}: sellers online or in game ask {p.competitor.lowest?.platinum ?? p.competitor.price}p and up">at its value</span>
              {:else if p}{@const u = unchangedWhy(p, o.platinum, followedAsks(p, usual))}<span class="register" class:ok={u.known} title={u.title}>{u.word}</span>{/if}
            </td>
            <td class="right floorcol"><input type="number" min="1" max={MAX_SAVED_PRICE} style:width="4.8rem" placeholder={p ? `auto ${p.floor}` : "auto"} aria-label="Floor: {nm}" aria-invalid={floorRefused[o.id] ? "true" : undefined} title="Your own floor for this listing, up to {MAX_SAVED_PRICE.toLocaleString("en")}p; empty uses the automatic one" value={floorOf(o) ?? ""} onfocus={() => floorRefusalGone(o.id)} onchange={(e) => setFloor(o, e.currentTarget)} />{#if floorRefused[o.id]}<p class="floorerr small" role="status">Not saved: a floor goes up to {MAX_SAVED_PRICE.toLocaleString("en")}p</p>{/if}</td>
            <td class="center c-auto" data-label="Reprice"><Toggle on={!paused && shown} disabled={!shown} label="Reprice: {nm}" title={!shown ? "Hidden listings aren't repriced" : paused ? "Off: left alone. Neither Reprice nor Apply automatically changes its price; it stays as you set it" : `On: you change its price with Reprice${held ? "; MyOrbiter changes no price by itself at this start: your saved settings couldn't be read" : settings.auto ? ", and MyOrbiter changes it by itself too, since Apply automatically is on" : "; MyOrbiter changes it by itself only while Apply automatically is on (it's off)"}. Reprice follows the second-cheapest seller online or in game down; a raise goes no higher than the cheapest seller`} onchange={() => togglePause(o)} /></td>
            <td class="center c-shown" data-label="Shown"><span class="shake" use:shake={refusedShown[o.id]}><Toggle on={shown} label="Shown to buyers: {nm}" title={soldWaits.pending[o.id] ? "A Sold waits on this listing: change it once it's sent, or Undo it first" : shown ? "Visible to buyers" : "Hidden from buyers"} disabled={!rowFree(o.id)} onchange={(v) => setVisible(o, v)} /></span></td>
            <td class="right c-acts">
              <!-- Three fixed places, the same on every row: sold one, sold several, remove. A
                   confirm takes over the same places, its safe choice where the click just was. -->
              <span class="acts">
                {#if soldWaits.pending[o.id]}
                  <span class="pendrow">
                    <span class="register pending" title="Sent to warframe.market in a moment: marked sold, the listing lowered, the sale logged">Sold {soldWaits.pending[o.id]}<i aria-hidden="true"></i></span>
                    <button type="button" class="link undo" aria-label="Undo the sale: {nm}" title="Undo: nothing is sent" onclick={(e) => { const acts = e.currentTarget.closest(".acts"); refocus(e.currentTarget, () => acts?.querySelector<HTMLElement>("[data-remove]")); soldWaits.undo(o.id); }}>Undo</button>
                  </span>
                {:else if soldWaits.queued[o.id]}
                  <!-- Its wait is over while the row works on another change: sent as soon as that is through. -->
                  <span class="pendrow">
                    <span class="register pending" title="Sent to warframe.market as soon as this listing's other change is through: marked sold, the listing lowered, the sale logged">Sold {soldWaits.queued[o.id]}<i aria-hidden="true"></i></span>
                  </span>
                {:else if selling?.id === o.id}
                  {@const n = selling.n}
                  {@const bad = n < 1 ? "At least 1" : n > o.quantity ? `Only ${o.quantity} listed` : null}
                  <input type="number" min="1" max={o.quantity} inputmode="numeric" class:bad value={selling.n} aria-label="How many you sold: {nm}" title={bad ?? "How many you sold"} use:focusIt oninput={(e) => selling && (selling.n = Math.round(Number(e.currentTarget.value)) || 0)} onkeydown={(e) => { if (e.key === "Enter") recordSale(o, selling?.n ?? 1); else if (e.key === "Escape") { e.stopPropagation(); selling = null; } }} onwheel={(e) => e.currentTarget.blur()} />
                  <IconButton icon="check" tone="gold" label="{bad ?? `Sold ${n}`}: {nm}" title={bad ?? `Mark ${n} sold on warframe.market and log the sale`} disabled={!!bad || soldOff(o.id)} onclick={() => recordSale(o, selling?.n ?? 1)} />
                  <IconButton icon="close" tone="quiet" label="Cancel: {nm}" title="Cancel" onclick={() => (selling = null)} />
                {:else if removing === o.id}
                  <span class="ask register">Remove?</span>
                  <IconButton icon="trash" tone="danger" label="Remove it: {nm}" title="Remove it: take {nm} off warframe.market" disabled={!rowFree(o.id)} onclick={() => { removing = null; removeRow(o); }} onkeydown={onEsc(() => (removing = null), true)} />
                  <button type="button" class="ib quiet" aria-label="Keep: {nm}" title="Keep it" onclick={(e) => { keepRow(e); removing = null; }} onkeydown={onEsc(() => (removing = null), true)} use:focusIt><Icon name="close" /></button>
                {:else}
                  <IconButton icon="sold" tone="gold" disabled={soldOff(o.id)} label="{o.quantity > 1 ? 'Sold one' : 'Sold'}: {nm}" title="Sold {o.quantity > 1 ? 'one' : 'it'} in game: marked sold on warframe.market (recorded on your profile), the listing goes down by one and the sale is logged. You get a few seconds to undo." onclick={() => recordSale(o, 1)} />
                  {#if o.quantity > 1}<IconButton icon="sold-many" tone="quiet" disabled={soldOff(o.id)} label="Sold several: {nm}" title="Sold several at once: say how many" onclick={() => (selling = { id: o.id, n: 2 })} />{:else}<span class="slot"></span>{/if}
                  <!-- Set apart from the sale buttons: a slip of the mouse shouldn't land on it. -->
                  <span class="apart"><IconButton icon="trash" tone="danger quiet" label="Remove: {nm}" data-remove title="Remove: take this listing off warframe.market" disabled={rowBusy.busy(o.id)} onclick={() => (removing = o.id)} /></span>
                {/if}
              </span>
            </td>
          </tr>
          {#if shown && !paused && betterOpened(o, p, have)}
            {@const c = betterOpened(o, p, have)!}
            {@const leans = mkt.crackLeans(model, o, { crack: c })}
            <!-- A relic that sells for no more than a crack of it is worth: Reprice leaves its price, and the choice is the player's. -->
            <tr class="fixrow opened"><td colspan="10">
                <div class="fix">
                  <span class="small q"><b class="held">{crackFigures(c, squad())}</b>: {crackAdvice(true)}.{#if leans}{" "}<span class="dim">{leansWords(leans)}.</span>{/if}</span>
                  <button class="stamp" disabled={!rowFree(o.id)} onclick={() => (removing = o.id)} title="Take the listing down on warframe.market, to open the relic instead: it asks once more">Take it down</button>
                </div>
            </td></tr>
          {/if}
          {#if askSold[o.id]}
            {@const ask = askSold[o.id]}
            <!-- A trade from the game lowered this listing minutes ago, or logged a sale of it it couldn't mark: the click may be that same sale. -->
            <tr class="fixrow asksold"><td colspan="10">
                {#if ask.unmarked}
                <!-- The copies as they wait now; as they were at the click once none do. -->
                {@const u = soldAfterUnmarked(soldListing(o), settings.sales, settings.trades, askNow, thatOut) ?? ask.unmarked}
                <!-- Yes is off, and the words say why, whenever it would send nothing. -->
                {@const yes = tradeSaleAsk(soldListing(o), o.platinum, mkt.orders.map((x) => ({ ...soldListing(x), platinum: x.platinum, quantity: x.quantity })), settings.sales, askNow, thatOut)}
                {@const a = soldAnswers(ask.n, Math.min(u.count, o.quantity), !!ask.marked)}
                {@const theirs = u.trades > 1 ? `${u.trades} trades (the last with ${u.partner ?? "a buyer"}) logged ${u.as ?? u.count} between them` : `trade${u.partner ? ` with ${u.partner}` : ""} logged ${u.as ?? u.count}`}
                <!-- A trade logged this sale but couldn't mark it sold: "That sale" marks those copies and logs nothing more. With a trade's copies also marked on this listing, a third answer: that one, and nothing is sent. -->
                <div class="fix" role="group" aria-label={ask.marked ? "Which sale?" : "The trade's sale?"}>
                  <span class="small q"><b class="held">{ask.marked ? `MyOrbiter already marked ${ask.marked.count} sold from your trade${ask.marked.partner ? ` with ${ask.marked.partner}` : ""}; your ${theirs}` : `Your ${theirs}`}{yes.waits ? ", not marked sold" : ""}.</b> <span class="dim">· {yes.words}</span></span>
                  <!-- The focus starts on the answer that sends least; Esc closes it, with the focus elsewhere too while it is the last one opened (escAsk), and sends nothing. -->
                  <button class="stamp" use:focusIf={a.focus === "that" && yes.sends} disabled={!rowFree(o.id) || mkt.lowering(o.id) || !yes.sends} onclick={() => void sendTradeSale(o, a.that)} onkeydown={onEsc(() => closeAsk(o.id))} title={yes.sends ? `The trade's sale: mark ${a.that} sold on warframe.market; no second sale is logged` : `Off: ${yes.words}`}>Yes, that sale{yes.sends ? `: mark ${a.that}` : ""}</button>
                  {#if a.same}
                    <button class="stamp" use:focusIf={a.focus === "same"} onclick={() => closeAsk(o.id)} onkeydown={onEsc(() => closeAsk(o.id))} title="The sale MyOrbiter already marked: nothing is sent">No, the one marked already</button>
                  {/if}
                  <button class="stamp" use:focusIf={a.focus === "another" && yes.sends} disabled={soldOff(o.id)} onclick={() => recordSale(o, a.another, true)} onkeydown={onEsc(() => closeAsk(o.id))} title="Another sale: mark {a.another} sold on warframe.market and log it">No, another: mark {a.another}</button>
                </div>
                {:else if ask.marked}
                <div class="fix" role="group" aria-label="Sold again?">
                  <!-- `as`: the trade's sale is of this listing's set, or of a part of it, and may be this very sale. -->
                  <span class="small q"><b class="held">{ask.marked.as ? `Your sales log has ${ask.marked.as} from your ${(ask.marked.trades ?? 1) > 1 ? `${ask.marked.trades} trades, the last` : "trade"}` : `MyOrbiter already marked ${ask.marked.count} sold from your trade`}{ask.marked.partner ? ` with ${ask.marked.partner}` : ""}.</b> <span class="dim">· {ask.marked.as ? `Is this another sale? If it's the same one, answer No and remove or lower this listing.` : `Sold ${ask.n} more since?`}</span></span>
                  <button class="stamp" disabled={soldOff(o.id)} onclick={() => recordSale(o, ask.n, true)} title="Another sale: mark {ask.n} sold on warframe.market and log it">Yes: mark {ask.n} more sold</button>
                  <button class="stamp" use:focusIt onclick={() => closeAsk(o.id)} onkeydown={onEsc(() => closeAsk(o.id))} title="The same sale: nothing is sent">No, that was the same sale</button>
                </div>
                {/if}
            </td></tr>
          {/if}
          {#if askUnchecked?.id === o.id}
            {@const ask = askUnchecked}
            {@const q = changeOf(o)?.quantity}
            <!-- Full mode before the first inventory read, or copies the keep rules can't judge, or a Mastery Rank that may be an old one, or saved
                 settings that couldn't be read: shown again or raised, it goes as asked, so the listing form's warning comes first, and names the
                 question to a screen reader. The focus starts on the answer that sends nothing. -->
            <tr class="fixrow unchecked"><td colspan="10">
                <div class="fix" role="group" aria-label={settingsNotRead() ? "Send it without your saved settings?" : ask.line}>
                  <span class="small q"><b class="held">! {ask.line}</b></span>
                  {#if ask.show}
                    <button class="stamp" disabled={!rowFree(o.id)} onclick={() => setVisible(o, true, true)} title="Make it visible to buyers as it is ({o.quantity} at {o.platinum}p)">Show it anyway</button>
                    <button class="stamp" use:focusIt onclick={() => (askUnchecked = null)} onkeydown={onEsc(() => (askUnchecked = null))} title="Nothing is sent: it stays hidden">Keep it hidden</button>
                  {:else if settingsNotRead()}
                    {@const c = changeOf(o)}
                    <button class="stamp" disabled={!rowFree(o.id) || !c || !!overHeld(o)} onclick={() => save(o, true)} title="Send it to warframe.market, though your saved never-sell list and lowest prices couldn't be read">{c?.quantity != null ? `Save ${c.quantity} at ${c.platinum ?? o.platinum}p` : `Save ${c?.platinum ?? o.platinum}p`} anyway</button>
                    <button class="stamp" use:focusIt onclick={dontSave} onkeydown={(e) => { if (e.key === "Escape") { e.stopPropagation(); dontSave(e); } }} title="Nothing is sent: what you typed stays in the row, to save or undo">Don't send</button>
                  {:else}
                    <button class="stamp" disabled={!rowFree(o.id) || q == null} onclick={() => save(o, true)} title="Raise it to {q} on warframe.market">List {q} anyway</button>
                    <button class="stamp" use:focusIt onclick={() => revert(o)} onkeydown={onEsc(() => revert(o))} title="Nothing is sent: it stays at {o.quantity}">Keep {o.quantity}</button>
                  {/if}
                </div>
            </td></tr>
          {/if}
          {#if have != null && have < o.quantity}
            <!-- Its own row under the listing, so the listing keeps to one line. -->
            {@const used = it ? usedOf(model, it) : null}
            {@const missing = it ? missingPart(model, it) : null}
            <tr class="fixrow"><td colspan="10">
                {#if used?.used}
                <!-- A used Prisma: still held, but the game won't trade it. No sale to log here (the row's Sold does that). -->
                <div class="fix">
                  <span class="small q"><b class="held" title="As of TennoScope's last read of your inventory">! You{holdWords(used, have).slice(3)}</b> <span class="dim">· {used.alone ? "only a never-used copy can be traded" : "only a never-used copy may be tradable"}. If you sold a never-used one, press Sold on its row.</span></span>
                  {#if have === 0}<button class="stamp" onclick={() => (removing = o.id)} title="Take the listing down on warframe.market">Remove listing</button>
                  {:else}<button class="stamp" disabled={!rowFree(o.id)} onclick={() => lowerTo(o, have)} title="Lower the listing to {have} on warframe.market">List {have} instead</button>{/if}
                </div>
                {:else if missing}
                <!-- A set sold takes every part of it along: with one still held, no sale is asked about (the row's Sold logs one). -->
                <div class="fix">
                  <span class="small q"><b class="held" title="As of TennoScope's last read of your inventory">! You hold no {missing}</b> <span class="dim">· the set can't be handed over without it. If you sold the set, press Sold on its row.</span></span>
                  <button class="stamp" onclick={() => (removing = o.id)} title="Take the listing down on warframe.market">Remove listing</button>
                </div>
                {:else}
                <!-- Holding fewer than you list usually means some sold: say so, and MyOrbiter closes them. -->
                <!-- A question with two answers: both buttons change the listing on warframe.market. -->
                <div class="fix">
                  <span class="small q"><b class="held" title="As of TennoScope's last read of your inventory">! You {have === 0 ? "have none" : `hold ${have}`}</b> <span class="dim">· {o.quantity - have} gone since you listed. Sold?</span></span>
                  <button class="stamp" disabled={soldOff(o.id)} onclick={() => recordSale(o, o.quantity - have)} title="Log the sale on Sales and {have === 0 ? 'close the listing' : `lower the listing to ${have}`} on warframe.market">Yes: log {o.quantity - have} sold</button>
                  {#if have === 0}<button class="stamp" onclick={() => (removing = o.id)} title="You didn't sell it (used it in game, say): just take the listing down on warframe.market">No: remove listing</button>
                  {:else}<button class="stamp" disabled={!rowFree(o.id)} onclick={() => lowerTo(o, have)} title="You didn't sell them (used in game, say): just lower the listing to {have} on warframe.market">No: list {have} instead</button>{/if}
                </div>
                {/if}
            </td></tr>
          {:else if have != null && it}
            {@const twice = twiceListed(model, it, sells)}
            {#if twice}
              <!-- The same copies up by themselves and in a set: said only, nothing is taken down by itself. -->
              <tr class="fixrow"><td colspan="10">
                <div class="fix"><span class="small q"><b class="held" title="As of TennoScope's last read of your inventory">! {twice}</b> <span class="dim">· they can't all sell. MyOrbiter takes none down by itself: lower or remove one.</span></span></div>
              </td></tr>
            {/if}
          {/if}
          {#if charted === o.id && it}
            <tr class="chartrow">
              <td colspan="10">
                <PriceHistory name={it.name} rank={it.maxRank != null ? (o.rank ?? 0) : null} subtype={o.subtype ?? it.subtypes?.[0] ?? null} height={160}
                  lines={[{ label: "Your price", value: o.platinum, color: "var(--chart-mine)" }, ...(p?.competitor.price != null ? [{ label: "Market price", value: p.competitor.price, color: "var(--chart-theirs)" }] : [])]} />
              </td>
            </tr>
          {/if}
          {/if}
        </tbody>
      {:else}
        <tbody><tr><td colspan="10" class="nothing">No sell listings yet</td></tr></tbody>
      {/each}
    </table>
    <span id="orders-after" tabindex="-1" aria-label="Past the listings"></span>
    {#if mkt.orders.length}
      <!-- Away from the buttons you press every day: it takes every listing down. -->
      <div class="danger-zone">
        {#if confirmRemoveAll}
          <span class="small warn" in:opens>Take all {mkt.orders.length} listings off warframe.market?</span>
          <button class="danger" in:opens disabled={!!mkt.busy || rowWork.anyChecking()} title={rowWork.anyChecking() ? REMOVE_ALL_WAITS : "Take every one of your sell listings down now"} onclick={() => { confirmRemoveAll = false; removeAll(); }} onkeydown={keepOnEsc}>Remove all</button>
          <button in:opens title="Keep your listings as they are" onclick={(e) => { const zone = e.currentTarget.closest(".danger-zone"); refocus(e.currentTarget, () => named(zone, null)); confirmRemoveAll = false; }} onkeydown={keepOnEsc} use:focusIt>Keep them</button>
        {:else}
          <ProgressButton variant="link" tone="danger" class="removeall" job={removeJob} label="Remove all my listings" working={removeCount()} progress={removeFill()} sizer={["Removing 000/000"]} title={rowWork.anyChecking() ? REMOVE_ALL_WAITS : "Take every one of your sell listings off warframe.market (it asks first)"} disabled={!!mkt.busy || rowWork.anyChecking()} onclick={() => (confirmRemoveAll = true)} />
        {/if}
      </div>
      {#if removeJob.state === "failed" && removeJob.error}<p class="small err" role="status">{removeJob.error}</p>{/if}
    {/if}
    {#if mkt.buys.length}
      <!-- Buy orders you posted (from Wishlist, or on the website): what you're paying, and a way to take one down. -->
      <section class="buys" aria-label="Your buy orders">
        <div class="hmark"><h2 class="register yours">Your buy orders</h2><HelpMark part="orders.buy-orders" /></div>
        <ul>
          {#each mkt.buys as o (o.id)}
            {@const it = mkt.item(o.itemId)}
            {@const nm = it?.name ?? o.itemId}
            <li out:leave animate:flip>
              <Named file={model.imageOf(it?.name ?? "")} name={it?.name ?? o.itemId} size={26}>{#if buyLabel(o)}<span class="tag">{buyLabel(o)}</span>{/if}{#if !o.visible}<span class="tag">hidden</span>{/if}</Named>
              <span class="dim small">wants {o.quantity}</span>
              {@render rowStatus(o.id)}
              <P v={o.platinum} />
              {#if removing === o.id}
                <IconButton icon="trash" tone="danger" label="Take it down: {nm}" title="Take this buy order off warframe.market" disabled={!rowFree(o.id)} onclick={() => { removing = null; removeRow(o, true); }} onkeydown={onEsc(() => (removing = null), true)} />
                <button type="button" class="ib quiet" aria-label="Keep: {nm}" title="Keep it" onclick={(e) => { keepRow(e); removing = null; }} onkeydown={onEsc(() => (removing = null), true)} use:focusIt><Icon name="close" /></button>
              {:else}
                <IconButton icon="trash" tone="danger quiet" label="Remove: {nm}" data-remove title="Remove: take this buy order off warframe.market" disabled={rowBusy.busy(o.id)} onclick={() => (removing = o.id)} />
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if auctions.length}
      <!-- Riven auctions: warframe.market keeps them apart from listings, and they aren't repriced automatically. -->
      <section class="buys" aria-label="Your riven auctions">
        <div class="hmark"><h2 class="register yours">Your riven auctions</h2><HelpMark part="orders.auctions" /></div>
        <RivenSoldBand bind:list={settings.rivenSold} />
        <ul class="auctions">
          {#each auctions as a (a.id)}
            {@const w = weaponOf(a)}
            <li out:leave animate:flip>
              <Named file={w ? (model.catalogByUnique.get(w.gameRef)?.imageName ?? model.imageOf(w.name)) : null} name={auctionTitle(a)} size={26}>{#if !a.visible}<span class="tag">hidden</span>{/if}</Named>
              {#if auctionPrice?.id === a.id}
                <span class="plat"><input type="number" min="1" bind:value={auctionPrice.buyout} aria-label="New buyout price" use:focusIt onkeydown={onEsc(() => (auctionPrice = null))} /></span>
                <ProgressButton variant="icon" icon="check" tone="gold" state={auctionPrice.busy ? "working" : "idle"} label="Save the new price" working="Saving…" title="Save: change this auction's buyout on warframe.market" disabled={!auctionPrice.buyout} onclick={() => saveAuctionPrice(a)} />
                <IconButton icon="close" tone="quiet" label="Cancel" onclick={() => (auctionPrice = null)} />
                {#if auctionPrice.error}<span class="err small">{auctionPrice.error}</span>{/if}
                {#if auctionPrice.ask && held}<SendAnyway words={unreadAuctionWords(held)} question="Save it anyway?" send={auctionPrice.buyout ? `Save ${Math.round(auctionPrice.buyout)}p anyway` : "Save anyway"} title="Change this auction's buyout on warframe.market, though your saved settings couldn't be read"
                  keep="Nothing is sent: the auction keeps its price" disabled={!auctionPrice.buyout || auctionPrice.busy} onsend={() => saveAuctionPrice(a, true)} onkeep={() => auctionPrice && (auctionPrice.ask = false)} back={(box) => box?.querySelector("input")} />{/if}
              {:else}
                {@const e = auctionEst(a)}
                <span class="dim small">{a.topBid != null ? `top bid ${a.topBid}p · ` : ""}{a.starting < (a.buyout ?? Infinity) ? `bids from ${a.starting}p` : "no bidding"}</span>
                {#if e}
                  {@const est = estimateWords(e, a.rank)}
                  {@const tag = priceTag(e, a.buyout, a.rank)}
                  <span class="dim small nowrap" title={est.title}>{est.label}</span>
                  {#if tag}<span class="tag" class:alert={tag.kind === "over"} title={tag.title}>{tag.label}</span>{/if}
                {/if}
                {#if a.buyout != null}<P v={a.buyout} />{:else}<span class="dim small">no buyout</span>{/if}
                <IconButton icon="pencil" tone="quiet" label="Change price" title="Change its buyout price" onclick={() => (auctionPrice = { id: a.id, buyout: a.buyout, busy: false, error: null })} />
                <ProgressButton variant="icon" icon="external" tone="quiet" label="Open on warframe.market" working="Opening…" busy={links.isOpening(`https://warframe.market/auction/${a.id}`)} onclick={() => openUrl(`https://warframe.market/auction/${a.id}`)} />
                {#if removing === `auction:${a.id}`}
                  <IconButton icon="trash" tone="danger" label="Take it down" title="Close this auction (it stays among your profile's closed auctions)" disabled={auctionBusy === a.id} onclick={() => { removing = null; void takeDownAuction(a); }} onkeydown={onEsc(() => (removing = null), true)} />
                  <button type="button" class="ib quiet" aria-label="Keep" title="Keep it" onclick={(e) => { keepRow(e); removing = null; }} onkeydown={onEsc(() => (removing = null), true)} use:focusIt><Icon name="close" /></button>
                {:else}
                  <ProgressButton variant="icon" icon="trash" tone="danger quiet" state={auctionBusy === a.id ? "working" : "idle"} label="Take down" data-remove working="Taking down…" title="Take down: close this auction on warframe.market" onclick={() => (removing = `auction:${a.id}`)} />
                {/if}
              {/if}
            </li>
          {/each}
        </ul>
        {#if auctionError}<p class="err small">{auctionError}</p>{/if}
        <p class="dim small">Riven auctions aren't repriced automatically: change a price here or on Rivens, where each riven's card has what similar ones are listed for.</p>
      </section>
    {/if}
    {#if mkt.log.length}
      <section class="log" aria-label="Activity">
        <div class="loghead"><span class="register">Activity</span><HelpMark part="orders.activity" /></div>
        {#each mkt.log.slice(0, 30) as l (l.at + l.text)}
          <div class="line {l.tone}"><span class="register">{fmt(l.at)}</span> {l.text}</div>
        {/each}
      </section>
    {/if}
  </div>
  </div>
  {/if}
</div></div>

<style>
  /* The figure tiles: four across, two by two in a compact pane; three fill the row on a console. */
  .tiles { position: relative; display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 16px; margin-bottom: var(--step); }
  :global(html[data-room~="lt1100"]) .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tile {
    min-width: 0; padding: 14px 18px 12px; clip-path: var(--cut);
    background: var(--plate-sheen), var(--plate); border: 1px solid var(--rule); box-shadow: var(--plate-light);
  }
  .tile .register { color: var(--platinum-dim); }
  .fv { display: flex; align-items: center; gap: 14px; margin-top: 10px; min-width: 0; }
  .fv :global(.meter) { flex: 1; min-width: 0; }
  .fig { font-size: clamp(1.9rem, 2.6vw, 2.5rem); font-variant-numeric: tabular-nums; line-height: 1; }
  .fig.gold { color: var(--gold); }
  .fig.bad { color: var(--oxblood); }
  .fig.none { color: var(--platinum-deep); }
  .tile .note { margin: 8px 0 0; font-size: .74rem; color: var(--platinum-deep); }
  .tile .note.over { color: var(--oxblood); }
  .tile .note.low { color: var(--alert); }
  /* A wide pane: your status, the private chats and Sell spares beside the listings rather than above them. */
  :global(html[data-room~="ge1700"]) .desk { display: grid; grid-template-columns: minmax(0, 1fr) 22rem; column-gap: 24px; align-items: start; }
  :global(html[data-room~="ge1700"]) .side { grid-column: 2; grid-row: 1; display: grid; gap: var(--step); margin-top: var(--step); }
  :global(html[data-room~="ge1700"]) .side > :global(*) { margin: 0; }
  :global(html[data-room~="ge1700"]) .work { grid-column: 1; grid-row: 1; min-width: 0; }
  :global(html[data-room~="ge1700"]) .side .sparesline { flex-wrap: wrap; }
  :global(html[data-room~="ge1700"]) .side .sparesline .sub { order: 3; flex-basis: 100%; white-space: normal; }
  :global(html[data-room~="ge1700"]) .side .sparesline .go { margin-left: auto; }
  .status { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .6rem 1rem; margin-top: var(--step); padding: .6rem; background: var(--plate); border: 1px solid var(--rule); }
  .status > .register { padding-top: .55rem; }
  .status > :global(.helpmark) { margin-top: 4px; }
  .whispers > :global(.helpmark) { margin-left: auto; }
  /* The activity's head stays in sight while its lines scroll under it. */
  .loghead { position: sticky; top: -.7rem; display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-top: -.2rem; background: var(--plate); }
  .account { display: inline-flex; align-items: center; gap: .4rem; white-space: nowrap; padding-top: .2rem; }
  .account .who { margin-right: .4rem; }
  .account :global(.ib) { --ib: 32px; }
  .who strong { color: var(--platinum); font-weight: 600; }
  h2.yours { margin: 0; }
  .buys { margin-top: var(--step); display: grid; gap: .5rem; }
  .buys ul { list-style: none; margin: 0; padding: 0; display: grid; gap: .3rem; }
  .buys li { display: flex; align-items: center; gap: .9rem; padding: .35rem .5rem; border: 1px solid var(--rule); }
  .buys li > :global(.named) { flex: 1; }
  /* In a narrow window the name takes a line of its own: beside the bids, the estimate and its tag it would be squeezed under them. */
  .buys ul.auctions { container-type: inline-size; }
  @container (max-width: 52rem) {
    .auctions li { flex-wrap: wrap; justify-content: flex-end; row-gap: .3rem; }
    .auctions li > :global(.named) { flex-basis: 100%; }
  }
  /* The question before a new price is sent takes a line of its own, under the row. */
  .auctions li:has(> :global(.sendanyway)) { flex-wrap: wrap; }
  .buys .plat input { width: 5.5rem; }
  .listhead { display: grid; gap: .7rem; margin-top: var(--step); padding-top: .9rem; border-top: 1px solid var(--rule); }
  .lhtop { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem 1.6rem; }
  /* The trade-chat line and the "?" together at the right end. */
  .lhtop > h2 { margin-right: auto; }
  .lhtop > :global(.helpmark) { margin-left: -1rem; }
  .minp { width: 4.2rem; padding: .4rem .5rem; }

  /* New listing: a search with a dropdown of what you hold. */
  .newlisting { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; flex: 1; min-width: 0; }
  .newlisting input { min-width: 16rem; }
  .hint :global(svg) { display: inline-block; vertical-align: -2px; color: var(--gold); }
  .searchbox { position: relative; display: inline-block; }
  .results { position: absolute; z-index: 5; top: calc(100% + 2px); left: 0; width: max(100%, 32rem); display: grid; background: var(--plate); border: 1px solid var(--rule-bright); box-shadow: 0 1rem 2rem rgb(0 0 0 / 50%); }
  .results .pick { display: flex; align-items: center; justify-content: space-between; gap: 1rem; text-align: left; border: 0; border-bottom: 1px solid var(--rule); background: transparent; padding: .4rem .8rem; }
  .results .pick:last-child { border-bottom: 0; }
  .results .pick:hover, .results .pick.active { background: var(--raised); }
  .results .pick .small { white-space: nowrap; text-transform: none; letter-spacing: 0; font-family: var(--face-text); }

  /* Quiet text actions in the table; Remove turns red only when you reach for it. */
  input.edited { border-color: var(--gold); color: var(--gold); box-shadow: inset 0 0 0 1px var(--gold-dim); }
  .save { display: flex; justify-content: flex-end; gap: .35rem; margin-top: .35rem; }
  .err { color: var(--oxblood); margin: .3rem 0 0; text-align: right; white-space: normal; }
  .out { display: inline-flex; align-items: center; gap: .8rem; }
  .row .out { margin-left: 0; padding-left: 0; border-left: 0; }
  .acts { display: inline-grid; grid-template-columns: auto 30px 30px; align-items: center; justify-items: end; gap: .35rem; white-space: nowrap; vertical-align: middle; }
  .acts .slot { width: 30px; }
  .orders .acts input[type="number"] { width: 3.4rem; height: 30px; padding: .3rem .4rem; }
  .orders .acts input.bad { border-color: var(--oxblood); color: var(--oxblood); }
  .ask { color: var(--oxblood); font-size: 11px; }
  .pendrow { grid-column: 1 / -1; display: inline-flex; align-items: center; gap: .7rem; }
  .pending { position: relative; color: var(--gold); font-size: 11px; padding-bottom: 3px; }
  /* Time left before it's sent: a line that runs out. */
  .pending i { position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: var(--gold); transform-origin: left; animation: wait 4s linear forwards; }
  @keyframes wait { from { transform: scaleX(1); } to { transform: scaleX(0); } }
  @media (prefers-reduced-motion: reduce) { .pending i { animation: none; } }
  .undo { font-size: 11px; }
  .fix { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem .9rem; padding-left: calc(34px + .75rem); }
  /* The sold question sits in a row of its own under its listing, joined to it (no rule between). */
  .orders tr.fixrow > td { padding-top: 0; }
  .orders tr.order:has(+ tr.fixrow) > td { border-bottom-color: transparent; }
  :global(html[data-room~="lt760"]) .orders tr.order:has(+ tr.fixrow) { border-bottom: 0; padding-bottom: .3rem; }
  :global(html[data-room~="lt760"]) .orders tr.fixrow { display: block; padding: 0 0 .7rem; border-bottom: 1px solid var(--rule); }
  :global(html[data-room~="lt760"]) .orders tr.fixrow > td { display: block; border: 0; padding: 0; }
  .lastfail { flex-basis: 100%; margin: 0; }
  .told { flex-basis: 100%; color: var(--platinum-dim); white-space: normal; }
  .told p { margin: 0 0 .15rem; }
  .told p.bad { color: var(--oxblood); }
  .askreprice { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .7rem; }
  .askreprice .warn { flex-basis: 100%; margin: 0; color: var(--alert); }
  .fix .held { color: var(--alert); font-weight: 600; }
  .fix .stamp { padding: .35rem .7rem; }
  /* Each button on one line; in a narrow window they sit under the name rather than squeezed beside it. */
  .fix button { white-space: nowrap; }
  :global(html[data-room~="lt1100"]) .fix { padding-left: 0; }

  /* The page's error box; not the tags of the same name ("over market"), which keep the tag's own look. */
  div.alert { border: 1px solid var(--oxblood); color: var(--oxblood); padding: .7rem 1rem; margin: var(--step) 0; font-size: .84rem; }
  .panel { position: relative; border: 1px solid var(--rule); background: var(--plate); padding: 1.2rem 1.4rem; margin: var(--step) 0; display: grid; gap: .8rem; }
  .signin h2 { font-size: 1.9rem; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
  .wide { min-width: 28rem; }
  code { font-family: var(--face-figures); color: var(--platinum); }

  /* Groups kept apart by space, not rules: a rule would start the second line when they wrap. */
  .tools { gap: .6rem 2.2rem; }
  .grp { display: flex; align-items: center; gap: .5rem; }
  .next { margin-left: auto; }
  /* Hide under a price: one row under the buttons above the table. */
  .hideunder { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .8rem; margin-top: .6rem; }
  .hideunder .tradesleft { margin-left: auto; }
  /* Check / Apply automatically: a hairline under them runs out until the next timed pass. */
  .autos { position: relative; }
  /* The automatic panel: plain groups, each a heading, its controls, and a short line under the
     control it explains. */
  .autopanel { display: grid; gap: 1rem; padding: .3rem 0 .2rem; max-width: 62rem; }
  .pg { display: grid; gap: .4rem; justify-items: start; }
  .pg h3 { margin: 0; display: flex; align-items: center; gap: .4rem; color: var(--platinum); font-size: 11px; }
  .pg .grp { flex-wrap: wrap; }
  .pg .why { margin: 0; max-width: 92ch; line-height: 1.45; }
  .pg .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: .4rem 1.6rem; width: 100%; }
  .pg .pair > div { display: grid; gap: .4rem; justify-items: start; align-content: start; }
  .countdown { position: absolute; left: 0; right: 0; bottom: -5px; height: 1px; background: var(--gold-dim); transform-origin: left center; animation: runout linear forwards; pointer-events: none; }
  @keyframes runout { from { transform: scaleX(1); } to { transform: scaleX(0); } }
  @media (prefers-reduced-motion: reduce) { .countdown { display: none; } }

  /* A row's own work, under its name. */
  .rowst { display: flex; flex-wrap: wrap; align-items: center; gap: .2rem .5rem; margin-top: .3rem; padding-left: calc(34px + .75rem); font-family: var(--face-register); font-size: .74rem; letter-spacing: .08em; text-transform: uppercase; color: var(--platinum-dim); white-space: normal; }
  .buys .rowst { margin-top: 0; padding-left: 0; }
  :global(html[data-room~="lt1100"]) .rowst { padding-left: 0; }
  .rowst.done { color: var(--verdigris); }
  .rowst.failed { color: var(--oxblood); text-transform: none; letter-spacing: 0; font-family: var(--face-text); font-size: .78rem; }
  .rowst .link { font-size: 11px; }
  .busyword { position: relative; padding-bottom: 3px; }
  /* The band runs by transform (app.css, sweep-band), clipped to the word's width. */
  .busyword i { position: absolute; left: 0; right: 0; bottom: 0; height: 1px; overflow: hidden; }
  .busyword i::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 40%; background: linear-gradient(90deg, transparent, var(--gold), transparent); animation: sweep-band 1.2s ease-in-out infinite; }
  @media (prefers-reduced-motion: reduce) { .busyword i { background: var(--gold-dim); } .busyword i::before { display: none; } }
  .bang { display: inline-grid; place-items: center; width: 1.05em; height: 1.05em; border: 1px solid currentColor; font-family: var(--face-register); font-size: .72rem; font-weight: 700; line-height: 1; }
  /* Sold out, on its way off: dimmed by colour, not opacity, so its words stay readable (about 5:1). */
  tr.ghost td { color: var(--platinum-deep); --platinum: var(--platinum-deep); --platinum-dim: var(--platinum-deep); }
  tr.ghost td :global(img), tr.ghost td :global(.mk) { opacity: .6; }
  /* Its name and how it went on one line, so the row keeps about a listing's height. */
  .ghostline { display: flex; align-items: center; flex-wrap: wrap; gap: .3rem 1.2rem; min-height: 36px; }
  .ghostline .rowst { margin-top: 0; padding-left: 0; }
  /* Ticked off: the name struck through, as Sell spares strikes a sent line. */
  tr.ghost.done :global(.name-mark) { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--verdigris) 70%, transparent); }
  .tickoff { display: inline-grid; line-height: 0; }
  /* The Shown switch's own box, for the shake when warframe.market refuses. */
  .shake { display: inline-block; }

  .log { margin-top: var(--step); max-height: 9.5rem; overflow: auto; display: grid; gap: .3rem; padding: .7rem 1rem; border: 1px solid var(--rule); background: var(--plate); }
  .line { font-size: .82rem; color: var(--platinum-dim); }
  .line.ok { color: var(--platinum); }
  .line.warn { color: var(--oxblood); }
  .line .register { margin-right: .6rem; }

  /* The listings table. */
  table.orders { width: 100%; border-collapse: collapse; margin-top: var(--step); border-top: 1px solid var(--rule); font-variant-numeric: tabular-nums; }
  .orders th { text-align: left; font-family: var(--face-register); font-weight: 500; font-size: .72rem; letter-spacing: .15em; text-transform: uppercase; color: var(--platinum-deep); padding: .7rem .6rem; border-bottom: 1px solid var(--rule); white-space: nowrap; }
  .orders th.right { text-align: right; }
  .whispers { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem 1.2rem; margin: var(--step) 0 0; padding: .55rem .8rem; border: 1px solid var(--rule); border-left: 2px solid var(--gold-dim); background: var(--plate); }
  .wh { display: inline-flex; align-items: center; gap: .45rem; }
  /* Sell spares in one line: the whole line opens the page. */
  .sparesline { all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: .7rem; margin: var(--step) 0 .4rem; padding: .7rem .9rem; border: 1px solid var(--rule); background: var(--plate); cursor: pointer; transition: border-color var(--quick) var(--out); }
  .sparesline:hover, .sparesline:focus-visible { border-color: var(--rule-bright); }
  .sparesline:hover .register, .sparesline:focus-visible .register { color: var(--platinum); }
  .sparesline:focus-visible { outline: 2px solid var(--gold); outline-offset: -2px; }
  .sparesline:active .go { transform: translateX(1px); }
  .sparesline .sub { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: .25rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sparesline .go { display: inline-flex; align-items: center; gap: .35rem; color: var(--platinum-dim); transition: transform var(--snap) var(--out); }
  /* Skip past the listings: a screen-reader box until the keyboard reaches it, then drawn where it
     stands, over the table's head, moving nothing (as App's Skip to page). */
  .skiprows { position: absolute; z-index: 3; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .skiprows:focus { width: auto; height: auto; overflow: visible; clip-path: none; padding: .55rem .9rem; background: var(--plate); color: var(--platinum); border: 1px solid var(--gold); font-size: .85rem; }
  #orders-after:focus { outline: none; }
  .danger-zone .warn { color: var(--alert); }
  .danger-zone { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; justify-content: flex-end; margin-top: .7rem; }
  .danger-zone :global(.removeall:not(.done):not(.failed)) { color: var(--platinum-deep); white-space: nowrap; }
  .danger-zone :global(.removeall:not(.done):not(.failed):hover:not(:disabled)) { color: var(--oxblood); }
  .orders th.sortable { cursor: pointer; user-select: none; }
  .orders th.sortable:hover, .orders th[aria-sort] { color: var(--platinum); }
  .orders th.sortable:focus-visible { outline: none; box-shadow: inset 0 -2px 0 var(--gold); color: var(--platinum); }
  .orders .arrow { margin-left: .3rem; color: var(--gold); }
  .orders th.center { text-align: center; }
  .orders td { padding: var(--row-pad) .6rem; border-bottom: 1px solid var(--rule); vertical-align: middle; }
  .orders tbody tr:hover td { background: rgb(255 255 255 / 1.5%); }
  /* The table is a plate (app.css): its first and last columns keep off the plate's edges. */
  .orders th:first-child, .orders td:first-child { padding-left: .6rem; }
  .orders th:last-child, .orders td:last-child { padding-right: .6rem; }
  .orders input[type="number"] { width: 4.6rem; padding: .35rem .45rem; text-align: right; }
  /* Less room: the "Will set" column goes first, its note under the price instead. Page area under
     950 px (App sets the flag, by the room pages actually have): a 1000 px window with the sidebar
     folded, where the row's actions otherwise ran past the right edge. */
  :global(html[data-room~="lt950"]) .willset { display: none; }
  /* Against lowest: a tag, red when someone is under you. Narrow windows keep the market price's own "cheapest" note instead. */
  .tag.vs { margin-left: 0; }
  .orders :is(th, td).vslow { width: 1%; white-space: nowrap; }
  /* Its heading on two lines: the tags under it are short, the room goes to the market price. */
  .orders th.vslow { white-space: normal; line-height: 1.35; }
  .tag.vs.under { color: var(--oxblood); border-color: color-mix(in srgb, var(--oxblood) 55%, transparent); background: color-mix(in srgb, var(--oxblood) 14%, transparent); }
  :global(html[data-room~="lt1100"]) .vslow { display: none; }
  .willnote { display: none; margin-top: .2rem; font-family: var(--face-register); font-size: .74rem; letter-spacing: .06em; color: var(--oxblood); white-space: nowrap; }
  .willnote.up { color: var(--verdigris); }
  :global(html[data-room~="lt950"]) .willnote { display: block; }
  /* "auto 10" whole: the floor's placeholder without the wide capitals (and the box set wide enough, inline). */
  /* The column is narrow: the refusal shows under the field, over the next row, in one line. */
  .floorcol { position: relative; }
  .floorerr { position: absolute; z-index: 4; right: .6rem; top: calc(100% - .5rem); margin: 0; padding: .2rem .45rem; white-space: nowrap; color: var(--oxblood); background: var(--plate); border: 1px solid var(--oxblood); box-shadow: 0 .4rem 1rem rgb(0 0 0 / 45%); }
  .floorcol input::placeholder { text-transform: none; letter-spacing: 0; font-size: .74rem; }
  /* The per-listing floor box goes next (your floors still apply, and the overall floor is above
     the table): half a 1080p screen leaves the page about 800 px, where it no longer fits. */
  :global(html[data-room~="lt900"]) .floorcol { display: none; }
  /* Details off: the per-listing floor goes (the automatic one still applies; Details shows it),
     unless a listing has a floor of your own. */
  :global(html:not([data-details])) .orders:not(.ownfloors) .floorcol { display: none; }
  /* Less still: the headings wrap onto two lines rather than set the column widths. */
  :global(html[data-room~="lt760"]) .orders th { white-space: normal; line-height: 1.35; }
  /* A narrow window: each listing a card. The item across the top, the rest in a row under it, each with its name. */
  :global(html[data-room~="lt760"]) table.orders thead { display: none; }
  :global(html[data-room~="lt760"]) table.orders, :global(html[data-room~="lt760"]) table.orders tbody { display: block; }
  :global(html[data-room~="lt760"]) .orders tr.order { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto auto auto; grid-template-areas: "item item item item item item" "qty price comp auto shown acts"; column-gap: .6rem; row-gap: .45rem; align-items: end; padding: .7rem .6rem; border-bottom: 1px solid var(--rule); }
  :global(html[data-room~="lt760"]) .orders tr.order > td { display: block; height: auto; border: 0; padding: 0 !important; }
  :global(html[data-room~="lt760"]) .orders tr.order > td:is(.willset, .floorcol, .vslow) { display: none; }
  :global(html[data-room~="lt760"]) .orders tr.order > td[data-label]::before { content: attr(data-label); display: block; margin-bottom: .25rem; font-family: var(--face-register); font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: var(--platinum-deep); text-align: left; white-space: nowrap; }
  :global(html[data-room~="lt760"]) .orders .c-item { grid-area: item; }
  :global(html[data-room~="lt760"]) .orders .c-qty { grid-area: qty; }
  :global(html[data-room~="lt760"]) .orders .c-price { grid-area: price; }
  :global(html[data-room~="lt760"]) .orders .c-comp { grid-area: comp; min-width: 0; }
  :global(html[data-room~="lt760"]) .orders .c-auto { grid-area: auto; }
  :global(html[data-room~="lt760"]) .orders .c-shown { grid-area: shown; }
  :global(html[data-room~="lt760"]) .orders .c-acts { grid-area: acts; }
  :global(html[data-room~="lt760"]) .orders tr.chartrow, :global(html[data-room~="lt760"]) .orders tr.chartrow > td { display: block; }
  :global(html[data-room~="lt760"]) .orders input[type="number"] { width: 3.3rem; }
  :global(html[data-room~="lt760"]) .acts { gap: .3rem; }
  :global(html[data-room~="lt760"]) .orders :is(td, th):not(:first-child):not(:last-child) { padding-left: .3rem; padding-right: .3rem; }
  /* Page area under 1100 px (App sets the flag, by the room pages actually have). */
  :global(html[data-room~="lt1100"]) .orders input[type="number"] { width: 3.8rem; }
  /* The floor's "auto 10" has to fit whole, or it reads as a 1p floor. */
  :global(html[data-room~="lt1100"]) .orders :is(td, th) { padding-left: .4rem; padding-right: .4rem; }
  :global(html[data-room~="lt1100"]) .orders :is(td, th):first-child { padding-left: .5rem; }
  :global(html[data-room~="lt1100"]) .orders :is(td, th):last-child { padding-right: .5rem; }
  :global(html[data-room~="lt1100"]) .ladder { display: none; }
  :global(html[data-room~="lt1100"]) .acts { gap: .6rem; }
  /* A hidden listing reads faded; its switches and actions stay at full strength. Faded by colour
     (the tokens its parts use, turned down), not opacity, so its words stay readable (about 5:1). */
  tr.hidden td.fade { color: var(--platinum-deep); --platinum: var(--platinum-deep); --platinum-dim: var(--platinum-deep); --gold: var(--gold-dim); }
  tr.hidden td.fade :global(img), tr.hidden td.fade :global(.mk) { opacity: .45; }
  .right { text-align: right; }
  .center { text-align: center; }
  /* One height for every listing (a cell's height is its least): one with a ladder or a tag under it no taller than the rest. */
  .orders tr.order:not(.ghost) > td { height: 3.65rem; }
  .comp { display: inline-flex; align-items: center; gap: .45rem; }
  /* The seller's name cut short (whole on hover), so who sets it, how many sell and the cheapest
     take two lines at most and the row keeps its height. */
  .comp .who { display: inline-block; max-width: 6.5rem; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }
  :global(html[data-room~="lt1100"]) .comp .who { max-width: 4.5rem; }
  /* "3 in game" stays on one line when the seller's name wraps. */
  .nowrap { white-space: nowrap; }
  .also { display: flex; flex-wrap: wrap; column-gap: .8rem; margin-top: .15rem; }
  .ladder { font-size: 11px; }
  .usual { font-size: 11px; white-space: nowrap; color: var(--platinum-dim); }
  .usual.unknown { color: var(--platinum-deep); }
  .lowmark { margin-top: .25rem; }
  .lowmark .tag { margin-left: 0; }
  .goes { margin-top: .15rem; font-size: 11px; color: var(--gold); }
  .none { color: var(--platinum-deep); }
  .target { display: inline-flex; align-items: center; justify-content: flex-end; white-space: nowrap; }
  .target.down .delta { color: var(--oxblood); }
  .target.up .delta { color: var(--verdigris); }
  .delta { font-family: var(--face-register); font-size: .74rem; margin-left: .3rem; }
  .register.ok { color: var(--verdigris); }
  .charted { all: unset; cursor: pointer; display: inline-grid; place-items: center; width: 22px; height: 22px; color: var(--platinum-deep); border: 1px solid transparent; }
  .charted:hover, .charted:focus-visible { color: var(--platinum); border-color: var(--rule-control); }
  .charted:focus-visible { outline: 1px solid var(--gold); outline-offset: 2px; }
  .charted.on { color: var(--gold); border-color: var(--gold-dim); }
  /* The chart sits in from the table's edges, which its first and last cells otherwise touch. */
  .orders tr.chartrow > td, :global(html[data-room~="lt1100"]) .orders tr.chartrow > td { padding: .6rem 1rem 1.1rem; background: var(--well); }
  .apart { display: inline-flex; margin-left: .55rem; padding-left: .55rem; border-left: 1px solid var(--rule); }
</style>
