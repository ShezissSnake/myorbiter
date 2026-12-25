<script lang="ts">
  // An item's last 90 days on warframe.market: what it sold for each day, how many sold, and
  // whether this week runs dearer or cheaper than the month before. Read when it's first shown.
  import { findItem } from "../core/market";
  import { chartOf, historyTitle, noHistoryLine, trend, trendWords, type Day } from "../core/priceTrend";
  import { mkt } from "../marketStore.svelte";
  import { soldPerDay } from "./table";
  import TimeChart from "./TimeChart.svelte";

  let {
    name,
    unique = null,
    rank = null,
    subtype = null,
    height = 150,
    lines = [],
    known = false,
  }: {
    name: string;
    unique?: string | null;
    rank?: number | null;
    subtype?: string | null;
    height?: number;
    /** Prices to draw across the chart for comparison: your listing, the cheapest in game. */
    lines?: { label: string; value: number; color: string }[];
    /** The page already shows a price or how often it sells: no history then isn't "nobody sold one". */
    known?: boolean;
  } = $props();

  let days = $state<Day[] | null>(null);
  /** The rank the line is drawn for (a ranked item's, unranked when none is asked), null for an unranked item: what the title names. */
  let drawn = $state<number | null>(null);
  /** The size, form or refinement the line is drawn for (chartOf), null for an item without any: named beside the title. */
  let kind = $state<string | null>(null);
  let failed = $state(false);
  /** warframe.market's item list was read and doesn't have it: nothing failed, there's just nothing there to read. */
  let unlisted = $state(false);
  $effect(() => {
    const want = `${name}|${unique}|${rank}|${subtype}`;
    days = null;
    failed = false;
    unlisted = false;
    void (async () => {
      try {
        await mkt.ensureItems();
        const it = findItem(mkt.index, name, unique);
        // Not in warframe.market's item list: no history to read, which isn't "nobody sold one". An
        // empty list is one that wasn't really read, so that isn't "not listed" either.
        if (!it) {
          if (current === want) {
            if (mkt.items.length) unlisted = true;
            else failed = true;
          }
          return;
        }
        const points = await mkt.history(it.slug);
        // Ranked items: the rank asked for; unranked ones ignore it.
        const r = it.maxRank != null ? (rank ?? 0) : null;
        if (current === want) {
          drawn = r;
          // One kind, never several under one line: the one asked for, else the item's first.
          ({ days, kind } = chartOf(points, r, subtype, it.subtypes?.[0] ?? null));
        }
      } catch {
        if (current === want) failed = true;
      }
    })();
  });
  const current = $derived(`${name}|${unique}|${rank}|${subtype}`);
  const t = $derived(days?.length ? trend(days) : null);
  const words = $derived(t ? trendWords(t) : null);
  /** Sold a day, as a column shows it (whole from 10 up): one sale in the last 30 days reads in words, never "about 0". */
  const pace = $derived(t == null || t.perDay >= 10 ? Math.round(t?.perDay ?? 0) : soldPerDay(t.perDay));
  const GOLD = "var(--chart-gold)";
  /** Cheap things to a tenth of a platinum, so 1.6p and 1.2p don't both read as 2p and 1p. */
  const p = (v: number) => (v < 10 ? Math.round(v * 10) / 10 : Math.round(v));
</script>

{#if failed}
  <p class="dim small">Couldn't read its price history from warframe.market.</p>
{:else if unlisted}
  <p class="dim small">Not listed on warframe.market, so it has no price history there.</p>
{:else if days == null}
  <p class="dim small">Reading its price history…</p>
{:else if days.length}
  <div class="ph">
    <TimeChart title={historyTitle(drawn, kind)} since="in 90 days" at={days.map((d) => d.at)} series={[{ label: "Median", color: GOLD, values: days.map((d) => d.median) }, ...lines.map((l) => ({ label: l.label, color: l.color, values: (days ?? []).map(() => l.value) }))]} {height} empty="No trades in 90 days." single="Sold on one day in the last 90." />
    <p class="small">
      {#if words}<b class:up={(t?.change ?? 0) >= 0.05} class:down={(t?.change ?? 0) <= -0.05}>{words}</b>{" · "}{/if}<span class="dim">{pace === "<0.1" ? "sold less than once in ten days" : `about ${pace} sold a day`}{t?.week != null ? ` · ${p(t.week)}p this week` : ""}{t?.month != null ? `, ${p(t.month)}p the month before` : ""}</span>
    </p>
  </div>
{:else}
  <p class="dim small">{noHistoryLine(known, drawn, kind)}</p>
{/if}

<style>
  .ph { display: grid; gap: .3rem; }
  .ph p { margin: 0; }
  b { font-weight: 600; color: var(--platinum); }
  .up { color: var(--verdigris); }
  .down { color: var(--oxblood); }
</style>
