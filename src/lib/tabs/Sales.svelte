<script lang="ts">
  import { SALE_DELETE_KEEPS } from "../core/saleLog";
  import { whileShown, whileShownEvery } from "../pane.svelte";
  import { barWords, localDayStart, salesChart } from "../core/salesDays";
  // What you've sold and what it made, and how each sale compares with the market. Sales log
  // themselves from trades in the game log, or when you press Sold on a listing in Orders, or are
  // added here by hand for trades made outside warframe.market.
  import type { Model } from "../core/model";
  import type { Sale, Settings } from "../backend";
  import HelpMark from "../ui/HelpMark.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import Ticker, { type Tick } from "../ui/Ticker.svelte";
  import Stat from "../ui/Stat.svelte";
  import P from "../ui/P.svelte";
  import Named from "../ui/Named.svelte";
  import Seg from "../ui/Seg.svelte";
  import Metal from "../ui/Metal.svelte";
  import Icon from "../ui/Icon.svelte";
  import IconButton from "../ui/IconButton.svelte";
  import Chip from "../ui/Chip.svelte";
  import { missingPart, usedOf } from "../core/usedCopy";
  import { heldFor, keepMedian, knownName, monthVsMedian, noMedianWhy, overListed, saleMarket, underDaily, UNDER_MEDIAN as UNDER } from "../core/market";
  import { isVeiledRiven, tradedName } from "../core/tradedName";
  import { exportFile, market as wfm } from "../backend";
  import { salesCsv } from "../core/exportCsv";
  import { importedLog } from "../core/closedOrders";
  import { mkt } from "../marketStore.svelte";
  import { bestSale, imprintNaming, setPartsOf } from "../core/trades";
  import { secondPress, tradeSaleNear } from "../core/soldMarks";
  import { imprintSaleName } from "../core/imprints";
  import ProgressButton from "../ui/ProgressButton.svelte";
  import { Job } from "../job.svelte";
  import Count from "../ui/Count.svelte";
  import { leave, reveal } from "../motion";
  import { errorText } from "../core/errorText";

  let { model, settings = $bindable(), go }: { model: Model; settings: Settings; go: (t: string) => void } = $props();

  const sales = $derived(settings.market.sales);

  // Sales from warframe.market's side: the orders you've closed there (see closedOrders.ts).
  // Import and Export: each button turns or ticks as it goes; the line beside them says how it went.
  const importJob = new Job();
  const exportJob = new Job();
  const importing = $derived(importJob.working);
  let imported = $state<string | null>(null);
  /** The line beside the buttons is a failure (in oxblood). */
  let importFailed = $state(false);
  function exportSales() {
    void exportJob.run(async () => {
      try {
        imported = `Saved to ${await exportFile("sales", salesCsv(settings.market.sales, (s) => (s.median != null && market(s) === s.median ? s.median : null)))}`;
        importFailed = false;
        return "Saved";
      } catch (e) {
        imported = `Couldn't save the export (${errorText(e)})`;
        importFailed = true;
        throw e;
      }
    });
  }
  function importFromMarket() {
    void importJob.run(async () => {
      await importSales();
      if (importFailed) throw new Error(imported ?? "Couldn't read your closed orders");
      return "Imported";
    });
  }
  async function importSales() {
    const me = mkt.me?.ingameName;
    if (!me) return;
    imported = null;
    importFailed = false;
    try {
      const closed = await wfm.closedOrders(me);
      const r = importedLog(settings.market.sales, closed, setPartsOf(model));
      if (r.sales) settings.market.sales = r.sales;
      imported = r.words;
    } catch (e) {
      imported = `Couldn't read your closed orders: ${errorText(e)}`;
      importFailed = true;
    }
  }
  const DAY = 86_400_000;
  // The page stays open for hours: "today" and the chart move on at midnight without a new sale.
  let now = $state(Date.now());
  $effect(() => whileShownEvery("sales", 60_000, () => (now = Date.now()), () => now));
  /** Local midnight: changes once a day, so what depends on it isn't redone every minute. */
  const dayStart = $derived(localDayStart(now));
  const since = (t: number) => sales.filter((s) => s.at >= t);
  const plat = (xs: Sale[]) => xs.reduce((n, s) => n + s.quantity * s.platinum, 0);
  const trades = (xs: Sale[]) => xs.reduce((n, s) => n + s.quantity, 0);

  const today = $derived(since(dayStart));
  const week = $derived.by(whileShown("sales", () => since(now - 7 * DAY)));
  const month = $derived.by(whileShown("sales", () => since(now - 30 * DAY)));

  // The ticker tape under the title: today, the week and your best sale (the band keeps the month and after).
  // One trade's copies of an item are one sale, though saved in two records when they don't share a price (bestSale).
  const best = $derived.by(whileShown("sales", () => bestSale(sales)));
  const tape = $derived<Tick[]>([
    { key: "today", label: "Today", value: plat(today), plat: true, subN: trades(today), sub: "sold", title: `Today: ${trades(today)} sold since your local midnight (Trades left, on Home and Orders, counts from 00:00 UTC)` },
    { key: "week", label: "7 days", value: plat(week), plat: true, subN: trades(week), sub: "sold", title: `Last 7 days: ${trades(week)} sold in the last 7 × 24 hours (the chart's 7 days are calendar days, today's included)` },
    best
      ? { key: "best", label: "Best sale", value: best.platinum, plat: true, sub: `${best.quantity > 1 ? `${best.quantity}× ` : ""}${best.item} · ${new Date(best.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`, title: `Best sale: the most platinum one sale brought, of everything logged: ${best.quantity > 1 ? (best.each != null ? `${best.quantity} × ${best.each}p for ` : `${best.quantity} × `) : ""}${best.item}` }
      : { key: "best", label: "Best sale", value: null, tone: "dim", title: "Best sale: the most platinum one sale brought, once you've logged some" },
  ]);
  let span = $state<"7" | "30" | "all">("30");
  /** Span picks so far: the chart's bars grow from nothing when a pick redraws them (not on load). */
  let picks = $state(0);
  // The chart's days: calendar days from its first bar's midnight, so the two panels count the same
  // sales. (The tape's 7 days and the band's 30 are the last 7 and 30 × 24 hours, as they say.)
  const inSpan = $derived.by(whileShown("sales", () => span === "all" ? sales : since(chart.bars[0].at)));
  const top = $derived(
    [...inSpan.reduce((m, s) => { const item = tradedName(s.item, s.rank); return m.set(item, { item, qty: (m.get(item)?.qty ?? 0) + s.quantity, plat: (m.get(item)?.plat ?? 0) + s.quantity * s.platinum }); }, new Map<string, { item: string; qty: number; plat: number }>()).values()]
      .sort((a, b) => b.plat - a.plat)
      .slice(0, 8),
  );
  // Platinum per day, for the bar chart: the span's days, or under All every day since the first
  // sale; past three months a bar covers a week or more (salesChart). Days are calendar days (a
  // clock change makes one 23 or 25 hours).
  const chart = $derived.by(whileShown("sales", () => salesChart(sales, dayStart, span)));
  /** What one bar covers, in words: "day", "week", "2 weeks". */
  const unit = $derived(barWords(chart.per));
  /** The average line's height: platinum a day over the days shown, times a bar's days. */
  const perBar = $derived(chart.daily == null ? null : chart.daily * chart.per);
  // The scale's numbers: 1,500 or 15k, kept short beside the bars.
  const tickText = (v: number) => (v >= 10_000 ? `${Math.round(v / 1000)}k` : v.toLocaleString("en"));
  // An average under 10 keeps a tenth (3.4p a day), and one under a tenth says so; above, whole platinum.
  const avgText = (v: number) => (v < 0.05 ? "under 0.1" : v < 10 ? (Math.round(v * 10) / 10).toLocaleString("en") : Math.round(v).toLocaleString("en"));
  const dayText = (t: number, opts: Intl.DateTimeFormatOptions = {}) =>
    new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date(t).getFullYear() !== new Date(dayStart).getFullYear() ? { year: "numeric" } : {}), ...opts });
  const barTitle = (b: { at: number; end: number; plat: number }) =>
    `${chart.per === 1 ? dayText(b.at, { weekday: "short" }) : `${dayText(b.at)} – ${dayText(b.end - 1)}`}: ${b.plat.toLocaleString("en")}p`;

  // Adding one by hand.
  let item = $state("");
  let qty = $state<number | null>(null);
  let price = $state<number | null>(null);
  // Mods and arcanes sell at very different prices maxed and unranked: say which it was.
  let maxed = $state(false);
  /**
   * The item field's suggestions (every tradable name, two thousand or so), drawn the first time
   * it's focused rather than with the page: most visits never open the list.
   */
  let namesWanted = $state(false);
  const names = $derived([...new Set([...model.partByName.keys(), ...model.primeParents.map((p) => `${p.name} Set`), ...[...model.catalogByUnique.values()].filter((c) => c.tradable).map((c) => c.name)])].sort());
  // What you typed, in any case, as MyOrbiter spells it; something it doesn't know can still be logged.
  const known = $derived(knownName(names, item));
  const unknown = $derived(!!item.trim() && !known);
  // Some names have several catalog entries (Serration): the highest max rank is the one that trades.
  const ranked = $derived(known ? ([...model.catalogByUnique.values()].filter((c) => c.name === known && (c.maxRank ?? 0) > 0).sort((a, b) => (b.maxRank ?? 0) - (a.maxRank ?? 0))[0] ?? null) : null);
  /** Why Add is off, when it is. */
  const blocked = $derived(!item.trim() ? "Name the item sold" : qty != null && Math.round(qty) < 1 ? "Sold at least 1" : !price || price < 1 ? "Set the price each" : null);
  /**
   * A trade logged this item at this rank in the ten minutes before (tradeSaleNear): Stats would
   * count the sale typed now as a second one, so the page says so and adds it only on a second,
   * separate press (secondPress: a double press or double-click of Add is one press).
   */
  let twice = $state<{ key: string; at: number; count: number; partner: string | null; trades: number } | null>(null);
  const typedKey = $derived(`${known ?? item.trim()}|${ranked ? (maxed ? ranked.maxRank : 0) : ""}|${Math.round(qty ?? 1)}|${price}`);
  function add() {
    const n = Math.round(qty ?? 1);
    if (blocked || !price) return;
    const rank = ranked ? (maxed ? (ranked.maxRank ?? null) : 0) : null;
    const sale: Sale = { at: Date.now(), item: known ?? item.trim(), rank, quantity: n, platinum: Math.round(price) };
    if (!secondPress(twice, typedKey, sale.at)) {
      if (twice?.key === typedKey) return;
      const near = tradeSaleNear(sales, settings.market.trades, { name: sale.item, rank }, sale.at);
      twice = near ? { key: typedKey, at: sale.at, ...near } : null;
      if (near) return;
    }
    twice = null;
    // Stamped with today's median here, as App stamps every new sale: done now, the log changes once,
    // so its rows close up and the new one arrives (a second rewrite in the same moment loses that).
    settings.market.sales = [keepMedian(model, mkt.index, sale), ...sales].slice(0, 2000);
    added = keyOf(sale);
    item = "";
    maxed = false;
    qty = null;
    price = null;
  }
  // The delete confirm sticks to its sale, not its row: a sale logged meanwhile shifts the rows.
  const keyOf = (s: Sale) => `${s.at}|${s.item}|${s.rank ?? ""}|${s.subtype ?? ""}|${s.stars ?? ""}|${s.quantity}|${s.platinum}|${s.trade ?? ""}`;
  let removing = $state<string | null>(null);
  /** The sale you just added by hand: it arrives in the log with a gold wash. */
  let added = $state<string | null>(null);
  // The log, each row keyed by its sale (a sale logged meanwhile doesn't shift a row's state onto
  // another); two identical sales get a count after the second's key.
  const log = $derived.by(whileShown("sales", () => {
    const seen = new Map<string, number>();
    return sales.slice(0, 200).map((s) => {
      const k = keyOf(s);
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      return { s, key: n ? `${k}#${n}` : k };
    });
  }));
  function drop(key: string) {
    const i = sales.findIndex((x) => keyOf(x) === key);
    if (i >= 0) settings.market.sales = sales.filter((_, j) => j !== i);
    removing = null;
  }

  const when = (t: number) => {
    const d = new Date(t);
    return t >= dayStart ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };
  const image = (name: string) => model.imageOf(name.replace(/ Set$| \(Veiled\)$/, ""));

  // An imprint sale logged by its pet's name ("Imprint of Biscuit", before MyOrbiter named imprints by
  // breed): the market item it is, when the inventory or the name says its breed. Else none, and no price.
  const naming = $derived(imprintNaming(mkt.index, settings.game.imprints));
  // A veiled riven logged by the game's name for it goes by the market's too (tradedName).
  const itemOf = (s: Sale) => imprintSaleName(s.item, naming) ?? tradedName(s.item, s.rank);
  const unnamedImprint = (s: Sale) => /^\s*imprint of\s/i.test(s.item) && itemOf(s) === s.item;

  // Against the market: what each sale made next to the daily price for that item at the refinement
  // or rank sold; none when there is no such price (saleMarket).
  // The daily price when it sold, where MyOrbiter recorded one; other sales go by today's.
  const market = (s: Sale) => saleMarket(model, mkt.index, { ...s, item: itemOf(s) });
  const ratio = (s: Sale) => {
    const m = market(s);
    return m && m > 0 ? s.platinum / m : null;
  };
  const vs = $derived(monthVsMedian(month, market));
  /** The log's "under": by the whole sale, as the band counts it. */
  const under = $derived.by(whileShown("sales", () => underDaily(sales, market)));
  const vsTitle = $derived(`What your sales of the last 30 × 24 hours made against the daily price when each sold (what things sold for, or what sellers ask when few sold; today's where none was kept): a relic's at its refinement, a mod's or arcane's unranked or at its maximum rank, a sculpture's with no stars in.${vs.without ? ` ${vs.without} sale${vs.without === 1 ? " has no such price and is" : "s have no such price and are"} left out.` : ""}`);
  // What sold three or more copies in the last 30 × 24 hours: worth keeping listed, and listing more of.
  /** Listings for more than you hold now: Orders asks "Sold?" under each, and a Yes logs the sale here. */
  const over = $derived.by(whileShown("sales", () => overListed(mkt.orders, (o) => { const it = mkt.item(o.itemId); return it && !usedOf(model, it)?.used && !missingPart(model, it) ? heldFor(model, it, o) : null; })));
  const maybeSold = $derived(over.shown.length + over.hidden.length);
  const OFTEN = 3;
  const fast = $derived(new Set([...month.reduce((m, s) => { const item = tradedName(s.item, s.rank); return m.set(item, (m.get(item) ?? 0) + s.quantity); }, new Map<string, number>())].filter(([, n]) => n >= OFTEN).map(([k]) => k)));
</script>

<div class="page"><div class="page-inner">
  <!-- Nothing logged: no row of zeros, just how sales get here. -->
  <PageHead title="Sales" brief="What you've sold, and the platinum it made." blurb="What you've sold, and the platinum it made." band={sales.length ? band : undefined} hero={ticker} help={{ band: "sales.band", hero: "sales.ticker" }} />
    {#snippet ticker()}<Ticker id="sales" label="Your sales, live" items={tape} />{/snippet}
    {#snippet band()}
      <Stat label="Last 30 days" title="The last 30 × 24 hours (the chart's 30 days are calendar days, today's included)" note={`${trades(month)} sold`}><P v={plat(month)} big tick /></Stat>
      {#if vs.share != null}<Stat label="Vs daily price, 30 days" title={vsTitle} tone={vs.share < UNDER ? "gold" : "platinum"} note={`${vs.under || "No"} sale${vs.under === 1 ? "" : "s"} under ${Math.round(UNDER * 100)}% of it`}><Count value={Math.round(vs.share * 100)} format={(n) => `${Math.round(n)}%`} /></Stat>{/if}
      <Stat label="All logged" note={sales.length ? `since ${new Date(Math.min(...sales.map((s) => s.at))).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : "Nothing yet"}><P v={plat(sales)} big tick /></Stat>
    {/snippet}

  <!-- The first sale logged, or the last one deleted: the empty card and the chart fold into each
       other (reveal), and the log folds away or in, rather than the page snapping. -->
  {#if !sales.length}
    <div class="reveal" transition:reveal><div>
    <section class="panel empty">
      <HelpMark part="sales.empty" corner />
      <h2 class="mark">No sales logged yet</h2>
      {#if settings.market.platform !== "pc"}
      <p class="prose">Press <span class="ic"><Icon name="sold" size={13} /></span> on a listing in <button class="link" onclick={() => go("market")}>Orders</button> when it sells, or import your warframe.market sales below.</p>
      {:else}
      <p class="prose">Signed in, with Mark sales sold from the game on (Settings, Trades), a platinum sale in game logs itself. Otherwise press <span class="ic"><Icon name="sold" size={13} /></span> on a listing in <button class="link" onclick={() => go("market")}>Orders</button>, or add it below.</p>
      {/if}
      {#if maybeSold}<p><button class="link" title="Listings for more than you hold now: on Orders, answer Sold? and a Yes logs the sale here" onclick={() => go("market")}>{maybeSold} possible sale{maybeSold === 1 ? "" : "s"} waiting on Orders →</button></p>{/if}
    </section>
    </div></div>
  {:else}
    <div class="reveal" transition:reveal><div>
    <div class="grid">
      <section class="chart">
        <div class="head"><span class="register">Platinum per {unit}</span>{#if chart.best > 0}<span class="dim small">best {unit} <P v={chart.best} tick /></span>{/if}<span class="grow"></span><Seg bind:value={span} label="Span" onchange={() => picks++} options={[{ v: "7", label: "7 days", title: "The chart and best sellers over the last 7 calendar days, today's included" }, { v: "30", label: "30 days", title: "The chart and best sellers over the last 30 calendar days, today's included" }, { v: "all", label: "All", title: "The chart and best sellers over everything logged: every day since the first sale, a bar a week or more past three months" }]} /><HelpMark part="sales.chart" /></div>
        <!-- The scale (round values, none with nothing sold), then the bars with the average as a
             dashed line across them. -->
        <div class="plot">
          <div class="yaxis register" aria-hidden="true">{#if chart.ticks.length}<span class="widest">{chart.ticks.map(tickText).reduce((w, t) => (t.length > w.length ? t : w), "")}</span>{/if}{#each chart.ticks as t (t)}<span class="tick" style:bottom="{(t / chart.top) * 100}%">{tickText(t)}</span>{/each}</div>
          <!-- A span picked redraws the bars growing up from the axis (scaleY, QUICK); a new sale just changes them. -->
          {#key picks}
          <div class="bars" class:grow={picks > 0} class:dense={chart.bars.length > 31} role="img" aria-label="Platinum made per {unit}{perBar != null ? `, averaging ${avgText(perBar)} platinum a ${unit}` : ""}">
            {#each chart.ticks as t (t)}{#if t > 0}<i class="rule" style:bottom="{(t / chart.top) * 100}%"></i>{/if}{/each}
            {#each chart.bars as b (b.at)}
              <div class="col" title={barTitle(b)}>
                <div class="fill" style:height="{(b.plat / chart.top) * 100}%"></div>
              </div>
            {/each}
            {#if perBar != null}<i class="avg" style:bottom="{(perBar / chart.top) * 100}%"></i>{/if}
          </div>
          {/key}
        </div>
        <div class="axis register"><span>{dayText(chart.bars[0].at)}</span><span>today</span></div>
        <p class="key small dim">{#if perBar != null}<i class="dash" aria-hidden="true"></i><span title="The dashed line: the platinum made over the {chart.days} days shown, shared out over every one of them, days with no sale counted">Average <b>{avgText(perBar)}p</b> a {unit}{#if chart.per > 1}{" "}({avgText(chart.daily ?? 0)}p a day){/if} over {chart.days} days</span>{:else}<span>Nothing sold in these {chart.days} days.</span>{/if}{#if chart.per > 1}<span class="grow"></span><span>One bar: {chart.per} days</span>{/if}</p>
      </section>
      <section class="top">
        <div class="head"><span class="register">Best sellers</span><span class="grow"></span><HelpMark part="sales.best" /></div>
        {#each top as t (t.item)}
          <div class="trow"><Named file={image(t.item)} name={t.item} size={30}>{#if fast.has(t.item)}<span class="tag fast" title="{OFTEN} or more copies sold in the last 30 days (30 × 24 hours): keep it listed, and list more copies if you have them">sells often</span>{/if}</Named><span class="dim small n">{t.qty}×</span><P v={t.plat} /></div>
        {:else}
          <p class="dim small">Nothing sold in this span.</p>
        {/each}
      </section>
    </div>
    </div></div>
  {/if}


  <div class="loghead">
    <div class="import">
      <div class="hmark"><h2 class="register">Sale log</h2><HelpMark part="sales.log" /></div>
      <ProgressButton stamp={false} icon="import" job={importJob} label="Import" working="Importing…" doneLabel="Imported" failLabel="Couldn't import" title={mkt.me?.ingameName ? "Import sales from warframe.market: every sale you marked sold there that isn't logged here yet" : "Import sales from warframe.market: sign in on Orders first"} disabled={!mkt.me?.ingameName} onclick={importFromMarket} />
      {#if sales.length}<ProgressButton variant="icon" icon="export" tone="quiet" job={exportJob} label="Export sales as CSV" doneLabel="Saved" failLabel="Couldn't save" title="Save every logged sale as a CSV file in your Downloads folder, for a spreadsheet" onclick={exportSales} />{/if}
      {#if importing}<span class="small dim" role="status">Reading warframe.market…</span>{:else if imported}<span class="small" class:dim={!importFailed} class:bad={importFailed} role="status">{imported}</span>{/if}
    </div>
    <form class="addsale" onsubmit={(e) => { e.preventDefault(); add(); }}>
      <input class="it" list="sale-names" placeholder="Add a sale by hand: item" title="The item you sold, as warframe.market names it (pick from the list as you type)" bind:value={item} onfocus={() => (namesWanted = true)} aria-label="Item sold" />
      {#if namesWanted}<datalist id="sale-names">{#each names as n (n)}<option value={n}></option>{/each}</datalist>{/if}
      {#if ranked}<Chip bind:on={maxed} label="Maxed" title="Sold at max rank (R{ranked.maxRank}), compared with the maxed price unless it comes in variants" />{/if}
      <input type="number" min="1" placeholder="Qty 1" title="How many you sold (1 if left empty)" bind:value={qty} aria-label="How many" />
      <span class="dim">×</span>
      <span class="plat"><input type="number" min="1" placeholder="Price" title="The platinum you got for each one" bind:value={price} aria-label="Platinum each" /><Metal kind="plat" size={14} /></span>
      <IconButton icon="plus" tone="gold" type="submit" label="Add sale" title={blocked ?? "Add it to the log"} disabled={!!blocked} />
      <HelpMark part="sales.add" />
    </form>
    {#if twice?.key === typedKey}<p class="small warn note" role="status">{twice.trades > 1 ? `${twice.trades} trades (the last with ${twice.partner ?? "a buyer"}) logged ${twice.count} of this between them` : `A trade${twice.partner ? ` with ${twice.partner}` : ""} logged ${twice.count} of this`} minutes ago: if this is that sale, it's in the log already, and Stats would count it twice. Press Add again if it's another sale.</p>
    {:else if unknown}<p class="small warn note">Not an item MyOrbiter knows: it won't be compared with the market.</p>
    {:else if qty != null && Math.round(qty) < 1}<p class="small warn note">Quantity is at least 1.</p>{/if}
  </div>

  {#if sales.length}
    <div class="reveal" transition:reveal><div>
    <table class="log">
      <thead><tr><th>When</th><th>Item</th><th class="right">Qty</th><th class="right">Each</th><th class="right" title="The sale price next to the item's daily price on warframe.market when it sold (today's, for sales from before MyOrbiter recorded it): what it sold for that day, or what sellers asked when few sold, not Orders' Market price, which is the second-cheapest seller now">Vs daily price</th><th class="right">Total</th><th></th></tr></thead>
      <tbody>
        {#each log as { s, key } (key)}
          <tr class:added={added === keyOf(s)} out:leave>
            <td class="dim when">{when(s.at)}</td>
            <td><Named file={image(itemOf(s))} name={itemOf(s)}>{#if s.rank != null && !isVeiledRiven(itemOf(s))}<span class="tag">R{s.rank}</span>{/if}{#if s.subtype}<span class="tag">{s.subtype}</span>{/if}{#if s.stars}<span class="tag">with stars</span>{/if}</Named></td>
            <td class="right">{s.quantity}</td>
            <td class="right"><P v={s.platinum} dim /></td>
            <td class="right">{#if ratio(s) != null}{@const r = ratio(s) ?? 0}<span class="vs" class:under={under(s)} class:over={r >= 1.1} title="Daily price {Math.round(market(s) ?? 0)}p">{Math.round(r * 100)}%</span>{:else}<span class="dim" title={unnamedImprint(s) ? `${s.item}: an imprint, logged by its pet's name. Its breed isn't in the last inventory read or the name, so there's no market price to compare with.` : noMedianWhy(model, mkt.index, { ...s, item: itemOf(s) })}>–</span>{/if}</td>
            <td class="right"><P v={s.quantity * s.platinum} /></td>
            <td class="right">
              {#if removing === keyOf(s)}<span class="acts"><span class="ask register" title={SALE_DELETE_KEEPS}>Delete from the log only?</span><IconButton icon="trash" tone="danger" label="Delete it" onclick={() => drop(keyOf(s))} /><IconButton icon="close" tone="quiet" label="Keep" onclick={() => (removing = null)} /></span>
              {:else}<span class="del"><IconButton icon="trash" tone="danger quiet" label="Delete" title={`Delete: take this sale out of the log. ${SALE_DELETE_KEEPS}`} onclick={() => (removing = keyOf(s))} /></span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if sales.length > 200}<p class="dim small more">Showing the latest 200 of {sales.length}.</p>{/if}
    </div></div>
  {/if}
</div></div>

<style>
  .import { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; }
  .import .bad { color: var(--oxblood); }
  .ic { display: inline-grid; place-items: center; width: 1.3rem; height: 1.3rem; vertical-align: -.3rem; border: 1px solid var(--gold-dim); color: var(--gold); }
  .grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(18rem, 1fr); gap: 1.6rem; margin: var(--step) 0 var(--course); }
  /* Page area under 950 px (App sets the flag, by the room pages actually have). */
  :global(html[data-room~="lt950"]) .grid { grid-template-columns: 1fr; }
  .empty { position: relative; }
  .chart, .top { border: 1px solid var(--rule); background: var(--plate); padding: 1rem 1.2rem; }
  .head { display: flex; align-items: center; margin-bottom: .8rem; gap: 1rem; }
  .head .small { display: inline-flex; align-items: center; gap: .4rem; }
  /* The scale beside the bars: each number centred on its height, its rule drawn across the bars. */
  .plot { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: .5rem; }
  .yaxis { position: relative; color: var(--platinum-deep); font-size: 11px; text-align: right; }
  /* The top value, unseen and in the flow, makes the column as wide as the widest number. */
  .widest { display: block; line-height: 1; visibility: hidden; }
  .tick { position: absolute; right: 0; line-height: 1; transform: translateY(50%); white-space: nowrap; }
  .bars { position: relative; display: flex; align-items: flex-end; gap: 3px; height: 9rem; }
  /* Past a month of bars, a 1 px gap leaves the bar itself the room. */
  .bars.dense { gap: 1px; }
  .rule, .avg { position: absolute; left: 0; right: 0; height: 0; pointer-events: none; }
  .rule { border-top: 1px solid rgb(255 255 255 / 6%); }
  /* The average: a thin dashed line over the bars, in gold so it reads against them. */
  .avg { z-index: 1; border-top: 1px dashed var(--gold); }
  .key { display: flex; flex-wrap: wrap; align-items: center; gap: .2rem .45rem; margin: .5rem 0 0; }
  .key > span { white-space: nowrap; }
  .key b { color: var(--platinum); font-weight: 600; font-variant-numeric: tabular-nums; }
  .dash { display: inline-block; flex: none; width: 1.1rem; border-top: 1px dashed var(--gold); }
  .col { flex: 1; height: 100%; display: flex; align-items: flex-end; background: rgb(255 255 255 / 2%); }
  .fill { width: 100%; background: linear-gradient(var(--platinum), var(--platinum-deep)); transform-origin: bottom; }
  .grow .fill { animation: bar-grow var(--quick) var(--out) both; }
  @keyframes bar-grow { from { transform: scaleY(0); } }
  .col:hover .fill { background: var(--gold); }
  .col:hover { background: rgb(255 255 255 / 5%); }
  .axis { display: flex; justify-content: space-between; margin-top: .4rem; color: var(--platinum-deep); }
  .top { display: grid; gap: .55rem; align-content: start; }
  .top > .head { margin-bottom: .2rem; }
  .trow { display: grid; grid-template-columns: minmax(0, 1fr) 2.4rem 4rem; gap: .8rem; align-items: center; }
  .trow .n, .trow :global(.amt) { justify-self: end; }

  /* The log, headed by the hand-entry form. */
  .loghead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .8rem 1.5rem; padding-bottom: .8rem; }
  .loghead h2 { margin: 0; }
  .addsale { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
  .addsale .it { min-width: 18rem; }
  .note { flex-basis: 100%; margin: 0; text-align: right; }
  .warn { color: var(--gold); }
  .addsale input[type="number"] { width: 5rem; }
  .addsale input, .addsale :global(.ib) { height: 36px; }
  .addsale :global(.ib) { --ib: 36px; }
  .plat { display: inline-flex; align-items: center; gap: .4rem; }
  .log { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; border-top: 1px solid var(--rule); }
  .log th { text-align: left; font-family: var(--face-register); font-weight: 500; font-size: .72rem; letter-spacing: .14em; text-transform: uppercase; color: var(--platinum-deep); padding: .6rem .6rem; border-bottom: 1px solid var(--rule); white-space: nowrap; }
  .log th.right { text-align: right; }
  .log td { padding: var(--row-pad) .6rem; border-bottom: 1px solid var(--rule); }
  /* The table is a plate (app.css): its first and last columns keep off the plate's edges. */
  .log th:first-child, .log td:first-child { padding-left: .6rem; }
  .log th:last-child, .log td:last-child { padding-right: .6rem; }
  .log tbody tr:hover td { background: rgb(255 255 255 / 1.5%); }
  /* Just added by hand: a gold wash that fades over a second (a colour, so it shows under reduced motion too). */
  .log tr.added td { animation: sale-added 1s ease-out; }
  @keyframes sale-added { 0%, 30% { background: color-mix(in srgb, var(--gold) 16%, transparent); } 100% { background: transparent; } }
  .when { white-space: nowrap; font-size: .84rem; }
  .right { text-align: right; }
  .vs { color: var(--platinum-dim); white-space: nowrap; }
  .vs.under { color: var(--oxblood); }
  /* "under" sits in its own fixed slot after the number, so the percentages stay in one column. */
  .vs::after { content: ""; display: inline-block; width: 3.6em; margin-left: .45em; text-align: left; font-family: var(--face-register); font-size: .72rem; letter-spacing: .1em; text-transform: uppercase; }
  .vs.under::after { content: "under"; }
  .vs.over { color: var(--verdigris); }
  .fast { color: var(--verdigris); border-color: var(--verdigris); }
  .acts { display: inline-flex; align-items: center; gap: .35rem; }
  .ask { color: var(--oxblood); font-size: 11px; margin-right: .2rem; }
  /* Delete waits on its row: shown when you point at the row or tab to it. */
  tr .del { display: inline-flex; opacity: 0; transition: opacity .12s; }
  tr:hover .del, .del:focus-within { opacity: 1; }
  .more { margin-top: .6rem; }
</style>
