<script lang="ts" generics="T">
  import type { Snippet } from "svelte";
  import { fixedScale, sortRows, type Column } from "./table";
  import { nearEnd } from "./nearEnd";
  import { sideways } from "./sideways";
  import { roving } from "./roving";
  import NoMatch from "./NoMatch.svelte";
  import EmptyNote from "./EmptyNote.svelte";
  import type { EmptyWhy } from "../core/emptyWhy";
  import { inView, progressive } from "../progress.svelte";

  let {
    rows,
    columns,
    key,
    sort = $bindable(),
    detail,
    empty = "Nothing matches these filters.",
    why = null,
    limit = 50,
    tint,
    clear = null,
    fixed = false,
    name,
    opens = false,
  }: {
    rows: T[];
    columns: Column<T>[];
    key: (r: T) => string;
    sort: { key: string; desc: boolean };
    detail?: Snippet<[T]>;
    empty?: string;
    /** Why the table has nothing true to show, and its one step (core/emptyWhy.ts): in place of `empty` while it's empty. */
    why?: EmptyWhy | null;
    limit?: number;
    /** A row's era colour (table.ts, eraTint): drawn as a faint wash (app.css, .era-wash). */
    tint?: (r: T) => string | null;
    /** Set while a search or filter is on: an empty table then says so, with a Clear, rather than `empty`. */
    clear?: (() => void) | null;
    /** Columns of the same widths whatever the rows hold (every column has a `width`, one `grow`s): the table doesn't re-flow when a filter changes which rows show. */
    fixed?: boolean;
    /** A row's name, as its card's title: a row that opens is named "<name>: details", as a card that opens is (ItemCard). */
    name?: (r: T) => string;
    /** Rows open elsewhere on a click or Enter (Browse's `onopen`, handled there), even with no `detail` in place. */
    opens?: boolean;
  } = $props();
  /** Whether a row opens: its details in place, or what the page opens for it. */
  const clickable = $derived(!!detail || opens);

  let open = $state<string | null>(null);
  /** The table is wider than the room it has: it scrolls sideways (sideways.ts). */
  let wide = $state(false);
  // A first screenful of rows at once, then more as you scroll; back to it when a filter changes
  // how many rows there are, not when a sync brings the same rows again (see Browse).
  let shown = $state(50);
  const rowCount = $derived(rows.length);
  $effect(() => {
    rowCount;
    shown = limit;
  });

  const sorted = $derived(sortRows(rows, columns, sort));
  const scale = $derived(fixed ? fixedScale(columns) : null);
  // The rows in sight drawn at once, the rest a slice a frame after (lib/progress.svelte.ts): a
  // re-sort or a filter waits only for the screenful you see.
  let body = $state<HTMLElement | null>(null);
  const view = inView(() => body);
  const drawn = $derived.by(progressive(() => sorted.slice(0, shown), (r) => key(r), { first: view.count, measure: view.measure, hidden: view.hidden, onShow: view.onShow }));

  function setSort(c: Column<T>) {
    if (c.sortable === false) return;
    if (sort.key === c.key) sort = { key: c.key, desc: !sort.desc };
    else sort = { key: c.key, desc: c.defaultDesc ?? true };
  }
</script>

<div class="wrap" class:wide use:view.watch use:sideways={(w) => (wide = w)}>
  <table class:fixed style:--fixed-scale={scale}>
    <thead>
      <tr>
        {#each columns as c (c.key)}
          <th
            class:right={c.align === "right"}
            class:center={c.align === "center"}
            class:sortable={c.sortable !== false}
            class:minor={c.minor} class:spare={c.spare}
            style:width={fixed && c.width ? (c.minor ? c.width : `calc(${c.width} * var(--fx, 1))`) : c.width}
            title={c.title}
            aria-sort={sort.key === c.key ? (sort.desc ? "descending" : "ascending") : undefined}
            tabindex={c.sortable !== false ? 0 : undefined}
            onclick={() => setSort(c)}
            onkeydown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSort(c))}
          >
            {c.label}{#if sort.key === c.key}<span class="arrow" class:up={!sort.desc} aria-hidden="true">▾</span>{/if}
          </th>
        {/each}
        {#if detail}<th class="chev" aria-label="Details"></th>{/if}
      </tr>
    </thead>
    <!-- Rows that open are one Tab stop for the whole table, as a grid of cards is (roving.ts): the
         arrow keys move between them, Enter or Space opens one, and the controls of the row last
         focused are the ones Tab reaches. An open row's details stay in the Tab order. Each such row is
         named as its card is ("<name>: details"), so a screen reader says which one has the focus. -->
    <tbody bind:this={body} use:roving>
      {#each drawn as r (key(r))}
        {@const k = key(r)}
        {@const t = tint?.(r) ?? null}
        <tr
          class:era-wash={!!t}
          style:--tint={t}
          class:clickable
          class:open={open === k}
          tabindex={clickable ? 0 : undefined}
          aria-label={clickable && name ? `${name(r)}: details` : undefined}
          aria-expanded={detail ? open === k : undefined}
          onclick={() => detail && (open = open === k ? null : k)}
          onkeydown={(e) => detail && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), (open = open === k ? null : k))}
        >
          {#each columns as c (c.key)}
            <td class:right={c.align === "right"} class:center={c.align === "center"} class:muted={c.muted} class:minor={c.minor} class:spare={c.spare}>
              {#if c.cell}{@render c.cell(r)}{:else}{@const v = c.value(r)}{#if v == null}<span class="nil" aria-label="none">–</span>{:else}{v}{/if}{/if}
            </td>
          {/each}
          {#if detail}<td class="chev" aria-hidden="true"><span>›</span></td>{/if}
        </tr>
        {#if detail && open === k}
          <tr class="detail"><td colspan={columns.length + 1}>{@render detail(r)}</td></tr>
        {/if}
      {:else}
        <tr><td class="nothing" colspan={columns.length + (detail ? 1 : 0)}>{#if clear}<NoMatch {clear} />{:else if why}<EmptyNote {why} bare />{:else}{empty}{/if}</td></tr>
      {/each}
    </tbody>
  </table>
  {#if sorted.length > shown}
    <div class="more dim small" use:nearEnd={() => (shown += 120)}>{sorted.length - shown} more below</div>
  {/if}
</div>

<style>
  /* Painted on its own: a fold opening above it, a row hovered or a figure rolling elsewhere on the
     page doesn't repaint the whole table, nor a row changing the rest of the page. */
  .wrap { border-top: 1px solid var(--rule); contain: paint; }
  /* A table wider than the room scrolls sideways rather than running off the window; only then, so
     the header sticks to the page's top otherwise (sideways.ts). */
  .wrap.wide { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  /* Fixed: the columns keep their widths (percent of the table) for any rows, so a filter that changes
     which rows show doesn't move them. The minor columns, when they show, are taken out of the
     others' (--fx); headings wrap where there's little room, as they do at lt760 below. */
  table.fixed { table-layout: fixed; min-width: 40rem; }
  :global(html[data-details]:not([data-room~="lt1100"])) table.fixed { --fx: var(--fixed-scale); }
  table.fixed :is(th, td) { overflow: hidden; text-overflow: ellipsis; }
  :global(html[data-room~="lt1100"]) table.fixed th { white-space: normal; line-height: 1.35; }
  th {
    position: sticky; top: 0; z-index: 1; background: var(--plate); text-align: left;
    font-family: var(--face-register); font-weight: 500; font-size: .72rem; letter-spacing: .15em; text-transform: uppercase;
    color: var(--platinum-deep); padding: .7rem .75rem; border-bottom: 1px solid var(--rule); white-space: nowrap;
    user-select: none;
  }
  th.sortable { cursor: pointer; }
  th.sortable:focus-visible { outline: none; box-shadow: inset 0 -2px 0 var(--select); color: var(--platinum); }
  th.sortable:hover { color: var(--platinum); }
  th[aria-sort] { color: var(--platinum); }
  /* The sort's arrow turns over when the order flips (QUICK); a header sinks as it's pressed (app.css). */
  .arrow { display: inline-block; margin-left: .3rem; color: var(--platinum); transition: transform var(--quick) var(--out); }
  .arrow.up { transform: rotate(180deg); }
  td { padding: var(--row-pad) .75rem; border-bottom: 1px solid var(--rule); vertical-align: middle; font-size: .84rem; }
  /* The table is a plate (app.css): its first column keeps off the plate's edge. */
  td:first-child, th:first-child { padding-left: .6rem; }
  .right { text-align: right; }
  .center { text-align: center; }
  .muted { color: var(--platinum-dim); font-size: .8rem; }
  tr.clickable { cursor: pointer; }
  /* A row that opens shows an edge in the section's colour on hover; the open one and its detail keep it. */
  tr.clickable:hover td:first-child, tr.open td:first-child { box-shadow: inset 2px 0 0 var(--sec-dim); }
  tbody tr:hover td { background: rgb(241 243 246 / 2.5%); }
  /* The open row and its detail sink into the plate, so the buttons in them stand out. */
  tr.open td { background: var(--well); border-bottom-color: transparent; }
  tr.detail td { background: var(--well); padding: .4rem 1rem 1.2rem .6rem; cursor: default; border-bottom: 1px solid var(--rule-bright); box-shadow: inset 2px 0 0 var(--sec-dim), var(--sunk); }
  tr.detail:hover td { background: var(--well); }
  .more { margin: 1.2rem auto; display: block; text-align: center; min-height: 2rem; }
  /* Nothing here: quiet, but still readable (about 5:1). */
  .nil { color: var(--platinum-deep); }
  /* Page area under 1100 px (App sets the flag, by the room pages actually have). */
  :global(html[data-room~="lt1100"]) .minor { display: none; }
  /* Details off (Settings, or the switch by the page title): the minor columns go at any width. */
  :global(html:not([data-details])) .minor { display: none; }
  :global(html[data-room~="lt760"]) .spare { display: none; }
  /* Little room (half a small screen): headings wrap onto two lines rather than widen their columns. */
  :global(html[data-room~="lt760"]) th { white-space: normal; line-height: 1.35; }
  .chev { width: 1.6rem; padding-right: 0; text-align: center; color: var(--platinum-deep); }
  .chev span { display: inline-block; font-size: 1.1rem; transition: transform var(--quick) var(--out); }
  tr.open .chev span { transform: rotate(90deg); color: var(--sec); }
  tr.clickable:hover .chev span { color: var(--platinum); }
  tr.clickable:focus-visible { outline: 1px solid var(--select); outline-offset: -1px; }
</style>
