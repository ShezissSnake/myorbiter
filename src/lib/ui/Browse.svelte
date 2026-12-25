<script lang="ts" generics="T">
  // A page's list, as cards (the default) or as a table, with the same sort either way. The choice
  // is remembered per page on this computer. A click on a card or a row does whatever `onopen` does
  // (the item details sheet, for gear); where it declines (returns null or false), or there's no
  // `onopen`, the row's own details open instead: in a panel for a card, in place for a row.
  import { flushSync, getContext, untrack, type Snippet } from "svelte";
  import { sortRows, type Column } from "./table";
  import Table from "./Table.svelte";
  import CardGrid from "./CardGrid.svelte";
  import Seg from "./Seg.svelte";
  import IconButton from "./IconButton.svelte";
  import Sheet from "./Sheet.svelte";
  import NoMatch from "./NoMatch.svelte";
  import EmptyNote from "./EmptyNote.svelte";
  import type { EmptyWhy } from "../core/emptyWhy";
  import Count from "./Count.svelte";
  import { keepWhile, shownPage, whenIdle } from "../pane.svelte";
  import { PANE } from "../statusStrip.svelte";
  import { drawPlan, rowHeights, rowsInSight, rowsNear, rowTops, stepToward, type Span } from "../core/cards";
  import type { RovingOptions } from "./roving";
  import { arrive, fresh } from "../motion";
  import HelpMark from "./HelpMark.svelte";
  import { drawingQuietly, holdWhileScrolling } from "../progress.svelte";

  let {
    id,
    rows,
    columns,
    key,
    sort = $bindable(),
    detail,
    card,
    title,
    kicker,
    onopen,
    min = "19rem",
    empty = "Nothing matches these filters.",
    why = null,
    limit = 50,
    cardLimit = 24,
    tint,
    clear = null,
    tools,
    filters,
    fixed = false,
    count,
    opened = $bindable(null),
    help,
    heading,
  }: {
    /** Remembers the layout under this name. */
    id: string;
    rows: T[];
    columns: Column<T>[];
    key: (r: T) => string;
    sort: { key: string; desc: boolean };
    detail?: Snippet<[T]>;
    /** One row as a card. It's given an `open` callback to wire to the card's click. */
    card: Snippet<[T, () => void]>;
    /** The details panel's heading. */
    title?: (r: T) => string;
    /** The line over that heading (its kind), as the item details sheet has. */
    kicker?: (r: T) => string;
    /** A row's era colour in the table (see Table.svelte); cards take theirs from the page. */
    tint?: (r: T) => string | null;
    /** Opens a row its own way; null or false declines, and the row's `detail` opens instead. */
    onopen?: (r: T) => unknown;
    min?: string;
    empty?: string;
    /** Why the list has nothing true to show, and its one step (core/emptyWhy.ts): said, with its button, in place of `empty` while the list is empty. */
    why?: EmptyWhy | null;
    limit?: number;
    cardLimit?: number;
    /** Set while a search or filter is on: an empty list then says so, with a Clear that calls this, rather than `empty`. */
    clear?: (() => void) | null;
    /** The page's own buttons, at the right end of the sort row (Rivens' Check prices). */
    tools?: Snippet;
    /** The page's filter controls: drawn at the left of the same row as the sort, count and layout switch, which wrap onto a second row only when the width runs out. */
    filters?: Snippet;
    /** The table's columns keep their widths for any rows (Table.svelte, `fixed`). */
    fixed?: boolean;
    /** The count's words, when "N items" would mislead (Sets: copies against kinds of set). */
    count?: (n: number) => string;
    /** The row whose details panel is open: the page can open one itself (the showcase above it). */
    opened?: T | null;
    /** The parts' ids for the "?": the list (its sort row) and a row's details panel; `<id>.list` and `<id>.sheet` unless given. */
    help?: { list?: string; sheet?: string };
    /** The list's heading, for a screen reader only: the cards' names are h3s, under the page's h1.
     *  It names the list too, so each page gives its own: its name, or what it calls what it lists. */
    heading: string;
  } = $props();
  const helpList = $derived(help?.list ?? `${id}.list`);
  const helpSheet = $derived(help?.sheet ?? `${id}.sheet`);

  const key_ = () => `orbiter-layout-${id}`;
  let layout = $state<"cards" | "list">(read());
  function read(): "cards" | "list" {
    try {
      return localStorage.getItem(key_()) === "list" ? "list" : "cards";
    } catch {
      return "cards";
    }
  }
  function remember(v: "cards" | "list") {
    try {
      localStorage.setItem(key_(), v);
    } catch {
      // Not kept; the page still works.
    }
  }

  const sortable = $derived(columns.filter((c) => c.sortable !== false));
  // While you type in a filter the rows change on every key: redraw the cards for the first key at
  // once, then once the typing pauses, rather than for every letter.
  let view = $state.raw(untrack(() => rows));
  let lastSync = 0;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const next = rows;
    clearTimeout(syncTimer);
    const now = performance.now();
    if (now - lastSync > 250) {
      view = next;
      lastSync = now;
    } else {
      syncTimer = setTimeout(() => {
        view = next;
        lastSync = performance.now();
      }, 110);
    }
    return () => clearTimeout(syncTimer);
  });
  const sorted = $derived(sortRows(view, columns, sort));

  /** Whether `onopen` took the row. */
  function took(r: T) {
    if (!onopen) return false;
    const v = onopen(r);
    return v !== null && v !== false;
  }
  function open(r: T) {
    if (!took(r) && detail) opened = r;
  }

  // In the list, a row `onopen` takes opens that way (the item sheet) rather than in place. Each row
  // carries its key in its first cell, so a click finds its row whatever the table's order.
  const listColumns = $derived(columns.map((c, i) => (i === 0 ? { ...c, cell: firstCell } : c)));
  function rowOpener(node: HTMLElement) {
    const handle = (e: Event) => {
      if (!onopen) return;
      const t = e.target as HTMLElement | null;
      const tr = t?.closest("tr");
      const k = tr?.querySelector<HTMLElement>(":scope > td [data-row-key]")?.dataset.rowKey;
      if (!tr || k == null) return;
      if (e instanceof KeyboardEvent && ((e.key !== "Enter" && e.key !== " ") || e.target !== tr)) return;
      // Buttons and links in the row do their own thing.
      const hit = t?.closest("button, a, input, select, label");
      if (hit && tr.contains(hit)) return;
      const r = view.find((x) => key(x) === k);
      if (r === undefined || !took(r)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    node.addEventListener("click", handle, true);
    node.addEventListener("keydown", handle, true);
    return {
      destroy() {
        node.removeEventListener("click", handle, true);
        node.removeEventListener("keydown", handle, true);
      },
    };
  }
  const sheet = { get v() { return opened != null; }, set v(x: boolean) { if (!x) opened = null; } };

  // Cards and table: once you've seen both, both stay drawn and the one not chosen is hidden, as it
  // was, so switching back only shows it. While hidden it keeps its rows and sort; it catches up
  // with filters and sorting done meanwhile when it's shown again.
  let drawnList = $state(untrack(() => layout === "list"));
  let drawnCards = $state(untrack(() => layout === "cards"));
  $effect.pre(() => {
    if (layout === "list") drawnList = true;
    else drawnCards = true;
  });
  const listRows = $derived.by(keepWhile(() => layout === "list", () => view));
  const listSort = $derived.by(keepWhile(() => layout === "list", () => sort));
  const cardRows = $derived.by(keepWhile(() => layout === "cards", () => sorted));
  // The cards: only the rows in and near the window are drawn (core/cards.ts), and the rows above and
  // below them keep their room (the padding of `win`, the box around the grid), so the scroll bar is
  // true to the whole list and a page costs the same however far down it was scrolled. Each row is
  // measured where it's drawn; one never drawn is guessed from those that were. The card Tab lands
  // on (roving.ts) is kept drawn wherever it is, so the focus is never taken from under the player
  // and Tab comes back to where it left the list. Out of sight (another page, or the Table shown)
  // nothing is measured or drawn anew: shown again, the same cards are where they were.
  /** The grid (CardGrid's element), and the box around it whose padding is the undrawn rows' room. */
  let grid = $state<HTMLElement | null>(null);
  let win = $state<HTMLElement | null>(null);
  /** The page the list is on (PaneId), if it's on one. */
  const pane = getContext<string | undefined>(PANE);
  const pageShown = () => pane == null || shownPage(pane);
  /** Whether the cards are out of sight: on a hidden page, or kept drawn behind the Table. */
  const cardsHidden = () => !win || !!win.closest(".pane:not(.shown), .off");
  /** The box that scrolls the list: its page. */
  const scroller = () => win?.closest<HTMLElement>(".page") ?? null;
  /** Each step toward the window's rows draws about this many cards a side, in whole rows. */
  const STEP_CARDS = 6;
  /** Cards a list drawn out of sight (a page opened in the background) draws at first. */
  const BACKGROUND_FIRST = 6;
  /** A row's height before any row has been measured (px): about an item's card. */
  const GUESS_PX = 230;

  /** Cards a row and the gap between rows (px), as measured; one a row until then. */
  let perRow = $state(1);
  let gap = $state(0);
  let width = 0;
  /** The height of the row each card was last drawn in (px), by its key; their sum, for the guess. */
  const seen = new Map<string, number>();
  let seenSum = 0;
  let seenAt = $state(0);
  function see(k: string, h: number): boolean {
    const was = seen.get(k);
    if (was === h) return false;
    seenSum += h - (was ?? 0);
    seen.set(k, h);
    return true;
  }
  const heights = $derived.by(() => {
    seenAt;
    const rows = cardRows;
    return rowHeights(rows.length, perRow, (i) => key(rows[i]), seen, seen.size ? seenSum / seen.size : GUESS_PX);
  });
  const tops = $derived(rowTops(heights, gap));
  /** Each card's place in the list, by key. */
  const indexOf = $derived.by(() => {
    const m = new Map<string, number>();
    const rows = cardRows;
    for (let i = 0; i < rows.length; i++) m.set(key(rows[i]), i);
    return m;
  });

  /** The window over the list (px): its top from the list's top (past 0 once the list's top is above the page's top edge), and its height. */
  let viewTop = 0;
  let viewH = typeof window === "undefined" ? 800 : window.innerHeight;
  let measured = false;
  /** Whether the page has been scrolled since the list was drawn: until then only the rows in sight are drawn (a page opened costs no more than its screen). */
  let scrolled = false;
  /** The first rows a list draws before it's measured: a screenful in sight, a few cards in the background. */
  const firstRows = (): Span => ({ from: 0, to: Math.min(cardRows.length, pageShown() && !drawingQuietly() ? cardLimit : BACKGROUND_FIRST) });
  /** The rows drawn, and those to draw (the window's): what's drawn moves toward them a step at a time. */
  let drawn = $state<Span>(untrack(firstRows));
  let want: Span = untrack(() => ({ from: 0, to: Math.min(cardRows.length, cardLimit) }));
  // Rows that came after the list was first drawn (it was empty): its first rows, as when it opens.
  $effect.pre(() => {
    const n = cardRows.length;
    untrack(() => {
      if (measured || drawn.to > drawn.from || !n) return;
      want = { from: 0, to: Math.min(n, cardLimit) };
      setDrawn(firstRows());
    });
  });

  /** The card Tab lands on in the grid (the last one focused; the first until then), by key: drawn wherever it is. */
  let pinKey = $state<string | null>(null);
  const pinAt = $derived(cardRows.length ? (pinKey == null ? 0 : (indexOf.get(pinKey) ?? 0)) : -1);
  function pinFocus(e: FocusEvent) {
    const slot = (e.target as HTMLElement | null)?.closest?.("[data-i]");
    const i = Number(slot?.getAttribute("data-i"));
    if (i >= 0 && i < cardRows.length) pinKey = key(cardRows[i]);
  }
  /** The rows drawn as runs, with the room before each and after the last (core/cards.ts). */
  const plan = $derived.by(() => {
    const spans: Span[] = [drawn];
    if (pinAt >= 0) spans.push({ from: Math.floor(pinAt / perRow), to: Math.floor(pinAt / perRow) + 1 });
    return drawPlan(tops, spans, gap);
  });
  /** The cards drawn: each with its place in the list, the room before its row where a run starts after a skip, and its row's height. */
  const slots = $derived.by(() => {
    const out: { r: T; i: number; skip: number; h: number }[] = [];
    const rows = cardRows;
    const per = perRow;
    const hs = heights;
    const was = drawnAs;
    drawnAs = new Map();
    plan.runs.forEach((run, n) => {
      for (let row = run.from; row < run.to; row++)
        for (let i = row * per; i < Math.min(rows.length, (row + 1) * per); i++) {
          const k = key(rows[i]);
          const before = was.get(k);
          const skip = n > 0 && row === run.from ? run.skip : 0;
          const h = before?.h ?? hs[row];
          // The same card in the same place: the same entry, so the card isn't drawn again.
          const s = before && before.r === rows[i] && before.i === i && before.skip === skip ? before : { r: rows[i], i, skip, h };
          drawnAs.set(k, s);
          out.push(s);
        }
    });
    return out;
  });
  /**
   * Each drawn card's entry, by key, while it stays drawn. Its slot keeps the size it was given
   * before it was first painted (its row's height when it was drawn): once painted the slot keeps
   * its own (`contain-intrinsic-size: auto`), so its row measured later changes nothing in the page.
   */
  let drawnAs = new Map<string, { r: T; i: number; skip: number; h: number }>();

  /** The card at the window's top, by key, and how far below the page's top edge it was (px), at the last measure; the page's scroll then. */
  let anchor: { key: string; top: number } | null = null;
  let lastScroll = NaN;
  /** Whether the list's top was above the page's top edge at the last measure. */
  let listAbove = false;
  /** The drawn card at index `i`'s list item, if it's drawn. */
  function slotAt(i: number): Element | null {
    for (const c of grid?.children ?? []) if (c.getAttribute("data-i") === String(i)) return c;
    return null;
  }
  /**
   * What's above the window's top card changed size (rows drawn or measured anew, a card grown):
   * the page scrolls by as much, so that card stays where it was on the screen. Not after a scroll
   * of the page itself, which moves it on purpose, nor while the list's top is in sight.
   */
  function holdPlace(page: HTMLElement): number {
    const a = held ?? anchor;
    if (!a || (!held && (!listAbove || page.scrollTop !== lastScroll))) return 0;
    const i = indexOf.get(a.key);
    if (i == null) return (held = null), 0;
    const el = slotAt(i);
    if (!el) {
      if (!held || !win || redrawn) return 0;
      // The held card isn't drawn (a sort or filter while out of sight): the page goes to where the
      // room says its row is, and the rows around it are drawn; the next measure puts it exactly.
      const row = Math.floor(i / perRow);
      const d = win.getBoundingClientRect().top - page.getBoundingClientRect().top + tops[row] - a.top;
      page.scrollTop += d;
      lastScroll = page.scrollTop;
      const around = rowsNear(tops, tops[row] - a.top, viewH, { above: 0.5, below: 1 });
      drawn = { from: Math.min(around.from, row), to: Math.max(around.to, row + 1) };
      return d || 1;
    }
    const d = el.getBoundingClientRect().top - page.getBoundingClientRect().top - a.top;
    if (Math.abs(d) < 0.5) return 0;
    page.scrollTop += d;
    lastScroll = page.scrollTop;
    return d;
  }
  /**
   * The window's top card while the cards flow anew (the columns changed) or come back into sight
   * (the Table, or another page, shown meanwhile): held where it was on the screen whatever the page's
   * scroll says, until the rows around it are drawn and measured, or the player scrolls.
   */
  let held: { key: string; top: number; until: number } | null = null;
  /** The cards went out of sight (with the window's top card known): hold that card when they're back. */
  let away = false;
  function holdFor(a: typeof anchor) {
    held = a && listAbove ? { ...a, until: performance.now() + 3000 } : null;
  }
  /**
   * Reads where the list is (after a scroll, a redraw, a resize, the page shown again): the
   * columns, the rows drawn and their heights, the window's place over the list and the card at its
   * top; then moves what's drawn toward the window's rows. Reads the layout: called when it's fresh
   * (in a frame, or just after the cards were drawn, which lays them out anyway).
   */
  function measure() {
    const page = scroller();
    if (!grid || !win || !page) return;
    if (cardsHidden()) {
      away = true;
      return;
    }
    if (away) {
      away = false;
      if (measured) holdFor(anchor);
    }
    if (held && performance.now() > held.until) held = null;
    const cs = getComputedStyle(grid);
    const cols = Math.max(1, (cs.gridTemplateColumns || "").split(" ").filter((t) => t && t !== "none").length);
    const w = grid.clientWidth;
    if (cols !== perRow || Math.abs(w - width) >= 1) {
      // The cards flowed anew (a window made wider or narrower): what was measured no longer holds,
      // and the window's top card is held where it was (the same cards stay drawn, in new rows).
      if (measured && !held) holdFor(anchor);
      const reflowed = cols !== perRow;
      if (reflowed) drawn = { from: Math.floor((drawn.from * perRow) / cols), to: Math.ceil((drawn.to * perRow) / cols) };
      perRow = cols;
      width = w;
      seen.clear();
      seenSum = 0;
      seenAt++;
      // The cards on the screen still sit in the old rows' places (each run's room is the old one):
      // they're measured once drawn anew. Not at the first measure: the list's first rows are one
      // run from its top, laid out as they are, and measured at once (a page opened shows no later).
      if (reflowed && measured) return;
    }
    const g = parseFloat(cs.rowGap) || 0;
    if (g !== gap) gap = g;
    const shift = holdPlace(page);
    const pr = page.getBoundingClientRect();
    const rows = cardRows;
    let changed = false;
    let first: typeof anchor = null;
    const got: { i: number; h: number }[] = [];
    let moved = 0;
    let kept = 0;
    for (const c of grid.children) {
      const i = Number(c.getAttribute("data-i"));
      if (!(i >= 0 && i < rows.length) || i % perRow) continue;
      const b = c.getBoundingClientRect();
      if (!(b.height > 0)) continue;
      got.push({ i, h: b.height });
      const was = seen.get(key(rows[i]));
      if (was != null) {
        if (Math.abs(was - b.height) >= 1) moved++;
        else kept++;
      }
      if (!first && b.bottom > pr.top + 1) first = { key: key(rows[i]), top: b.top - pr.top };
    }
    // Most of the rows seen before have changed height (the Details switch, a new text size): the
    // rows out of sight have too, so what was measured of them no longer holds.
    if (moved >= 2 && moved > kept) {
      seen.clear();
      seenSum = 0;
      changed = true;
    }
    for (const { i, h } of got) for (let j = i; j < Math.min(rows.length, i + perRow); j++) if (see(key(rows[j]), h)) changed = true;
    if (changed) seenAt++;
    measured = true;
    viewTop = pr.top - win.getBoundingClientRect().top;
    viewH = page.clientHeight || viewH;
    anchor = held ? { key: held.key, top: held.top } : first;
    lastScroll = page.scrollTop;
    listAbove = viewTop > 0;
    want = rowsNear(tops, viewTop, viewH, scrolled ? { above: 0.5, below: 1 } : { above: 0, below: 0 });
    // Not scrolled yet: the screen's rows, and no fewer than the list first drew (as before it was measured).
    if (!scrolled && want.from === 0) want = { from: 0, to: Math.max(want.to, Math.min(tops.length - 1, Math.ceil(cardLimit / perRow))) };
    // Just after a redraw, what's drawn changes in the next frame (grow), not in the same update: two
    // redraws in one go left a later run's old first row with its room as well as the new first row,
    // in Chromium, and the list grew by as much (the page jumped far down when scrolled up).
    if (redrawn) setDrawn(drawn);
    else setDrawn(stepToward(drawn, want, rowsInSight(tops, viewTop, viewH), stepRows()));
    // Held until the rows around it are drawn and measured with nothing left to move.
    if (held && Math.abs(shift) < 0.5 && !changed && drawn.from === want.from && drawn.to === want.to) held = null;
  }
  const stepRows = () => Math.max(1, Math.round(STEP_CARDS / perRow));
  function setDrawn(next: Span) {
    if (next.from !== drawn.from || next.to !== drawn.to) drawn = next;
    if (drawn.from !== want.from || drawn.to !== want.to) grow();
    else stopGrowing();
  }
  let growing: (() => void) | null = null;
  function stopGrowing() {
    growing?.();
    growing = null;
  }
  /**
   * The next step toward the window's rows: in sight, in the next frame; out of sight (a page
   * opened in the background), when the app is idle (pane.svelte.ts, whenIdle).
   */
  function grow() {
    if (growing) return;
    const step = () => {
      growing = null;
      // In sight, the rows on the screen at the last measure are drawn at once (after a sort or a filter).
      setDrawn(stepToward(drawn, want, measured && !cardsHidden() ? rowsInSight(tops, viewTop, viewH) : { from: 0, to: 0 }, stepRows()));
    };
    if (cardsHidden() || !pageShown() || drawingQuietly()) growing = whenIdle(step);
    else {
      const f = requestAnimationFrame(step);
      growing = () => cancelAnimationFrame(f);
    }
  }
  /** Whether the measure under way is the one just after the cards were drawn anew. */
  let redrawn = false;
  // Drawn anew (a step, a scroll, a sort or a filter): measured while the layout is fresh, and the
  // window's top card held where it was.
  $effect(() => {
    slots;
    redrawn = true;
    try {
      untrack(measure);
    } finally {
      redrawn = false;
    }
  });
  /**
   * The action for `win`: measures after each scroll of its page (in the next frame; background
   * work waits until the scroll has stopped, progress.svelte.ts), when it comes into sight (its page
   * or the cards shown again), and when it changes size (a card grown, the window resized). A size
   * change holds the window's top card in place at once, before the frame is drawn.
   */
  function watchCards(node: HTMLElement) {
    const page = node.closest<HTMLElement>(".page");
    let frame = 0;
    const later = () => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), measure()));
    };
    const onScroll = () => {
      scrolled = true;
      holdWhileScrolling();
      later();
    };
    page?.addEventListener("scroll", onScroll, { passive: true });
    // The player scrolling (the wheel, the scroll bar, a key) or moving the focus moves on from a held card.
    const letGo = () => (held = null);
    const input = ["wheel", "pointerdown", "keydown", "touchstart", "focusin"] as const;
    for (const t of input) page?.addEventListener(t, letGo, { passive: true, capture: true });
    window.addEventListener("resize", later);
    const io = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(() => later());
    io?.observe(node);
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            const p = scroller();
            if (p && !cardsHidden()) holdPlace(p);
            later();
          });
    ro?.observe(node);
    // A list drawn out of sight (a page opened in the background) goes on to its first screenful
    // when the app is idle, so the page shows it at once when it's opened.
    setDrawn(drawn);
    return {
      destroy() {
        cancelAnimationFrame(frame);
        page?.removeEventListener("scroll", onScroll);
        for (const t of input) page?.removeEventListener(t, letGo, { capture: true });
        window.removeEventListener("resize", later);
        io?.disconnect();
        ro?.disconnect();
        stopGrowing();
      },
    };
  }
  /** The card at index `i`, drawn first if it isn't (an arrow key, Home or End to a card out of the window): the rows around it drawn at once. */
  function cardAt(i: number): HTMLElement | null {
    if (!(i >= 0 && i < cardRows.length)) return null;
    const find = () => {
      const s = slotAt(i);
      return s ? itemIn(s) : null;
    };
    const there = find();
    if (there) return there;
    const row = Math.floor(i / perRow);
    // The page goes to the card's row first (where the room says it is: the card's own focus puts
    // it exactly in sight), so the window measured after the redraw is the card's.
    const page = scroller();
    const top = tops[row] - Math.max(0, (viewH - heights[row]) / 2);
    if (page && win) page.scrollTop = Math.max(0, page.scrollTop + win.getBoundingClientRect().top - page.getBoundingClientRect().top + top);
    const around = rowsNear(tops, top, viewH, { above: 0.5, below: 1 });
    drawn = { from: Math.min(around.from, row), to: Math.max(around.to, row + 1) };
    flushSync();
    return find();
  }
  /** The card in a list item: what takes the focus, under any wrappers of its own (Browse market's box for long names). */
  const itemIn = (c: Element): HTMLElement | null => {
    let f = c.firstElementChild;
    while (f instanceof HTMLElement && !f.hasAttribute("tabindex") && f.childElementCount === 1) f = f.firstElementChild;
    return f instanceof HTMLElement && f.hasAttribute("tabindex") ? f : null;
  };
  /** How the arrow keys find the cards (roving.ts): in their list items, by their place in the whole list. */
  const keys: RovingOptions = {
    item: itemIn,
    place: { of: (item) => Number(item.closest("[data-i]")?.getAttribute("data-i") ?? -1), count: () => cardRows.length, columns: () => perRow, at: cardAt },
  };
  /** The list's heading's id: the grid is a list named by it. */
  const uid = $props.id();
</script>

<!-- An h2 between the page's h1 and the cards' h3, so headings don't jump a level (a screen reader's
     list of them), and a section after the list doesn't read as part of its last card. -->
<h2 class="sr" id="{uid}-h">{heading}</h2>
<div class="tools" class:bar={!!filters}>
  {#if filters}{@render filters()}{/if}
  {#if layout === "cards" && sortable.length}
    <label class="sort">
      <span class="register">Sort</span>
      <select value={sort.key} onchange={(e) => { const c = columns.find((x) => x.key === e.currentTarget.value); if (c) sort = { key: c.key, desc: c.defaultDesc ?? true }; }} aria-label="Sort by" title="What to put the cards in order by (the table sorts by any column)">
        {#each sortable as c (c.key)}<option value={c.key}>{c.label}</option>{/each}
      </select>
      <IconButton icon="sort-desc" class={sort.desc ? "sortdir" : "sortdir asc"} label={sort.desc ? "Highest first" : "Lowest first"} title={`${sort.desc ? "Highest first" : "Lowest first"}: click to reverse`} onclick={() => (sort = { ...sort, desc: !sort.desc })} />
    </label>
  {/if}
  <!-- The count and the switch stay together: they go to the next row as a pair, or not at all. -->
  <div class="end">
    <span class="dim small nowrap"><Count value={view.length} format={(n) => (count ? count(Math.round(n)) : `${Math.round(n).toLocaleString("en")} ${Math.round(n) === 1 ? "item" : "items"}`)} /></span>
    <Seg bind:value={layout} onchange={remember} options={[{ v: "cards", label: "Cards", icon: "cards", title: "Show them as cards" }, { v: "list", label: "Table", icon: "rows", title: "Show them as a table you can sort by any column" }]} />
    {#if tools}{@render tools()}{/if}
  </div>
  <!-- One "?" for the row: with the page's filters in it, theirs (at the end, after the count and the switch) opens the walk-through that covers the list too. -->
  {#if !filters}<HelpMark part={helpList} />{/if}
</div>

{#snippet firstCell(r: T)}
  {@const c = columns[0]}
  <span class="rowkey" data-row-key={key(r)} hidden></span>{#if c.cell}{@render c.cell(r)}{:else}{@const v = c.value(r)}{#if v == null}<span class="nil" aria-label="none">–</span>{:else}{v}{/if}{/if}
{/snippet}

{#if drawnList}
  <div class="list swap" class:off={layout !== "list"} use:rowOpener use:fresh={layout === "list"} in:arrive={{ y: 0 }}><Table rows={listRows} columns={listColumns} {key} bind:sort={() => listSort, (v) => (sort = v)} {detail} {empty} {why} {clear} {limit} {tint} {fixed} name={title} opens={!!onopen} /></div>
{/if}
{#if drawnCards}
  <div class="cards swap" class:off={layout !== "cards"} use:fresh={layout === "cards"} in:arrive={{ y: 0 }}>
    {#if cardRows.length}
      <!-- Only the rows near the window are drawn; the padding is the room of the rest. Each card sits
           in a list item that says its place in the whole list. -->
      <div class="win" bind:this={win} use:watchCards onfocusin={pinFocus} style:padding-top="{plan.runs[0]?.skip ?? 0}px" style:padding-bottom="{plan.under}px">
        <CardGrid {min} {keys} labelledby="{uid}-h" bind:grid>
          {#each slots as s (key(s.r))}<div class="slot" role="listitem" aria-setsize={cardRows.length} aria-posinset={s.i + 1} data-i={s.i} style:margin-top={s.skip ? `${s.skip}px` : null} style:contain-intrinsic-size="auto {s.h}px">{@render card(s.r, () => open(s.r))}</div>{/each}
        </CardGrid>
      </div>
    {:else}
      {#if why && !clear}<EmptyNote {why} bare />{:else}<p class="nothing">{#if clear}<NoMatch {clear} />{:else}{empty}{/if}</p>{/if}
    {/if}
  </div>
{/if}

{#if detail && opened != null}
  <Sheet item bind:open={sheet.v} title={title ? title(opened) : ""} kicker={kicker?.(opened)} wide help={helpSheet}>
    {@render detail(opened)}
  </Sheet>
{/if}

<style>
  /* The layout not chosen: kept laid out but not drawn, so switching back is quick (where
     content-visibility isn't known, simply not there). */
  .off { display: none; }
  @supports (content-visibility: hidden) {
    .off { display: block; content-visibility: hidden; }
  }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; margin: 0; }
  /* The sort row: a plate, as the filter row above it is. */
  .tools.bar { margin-top: var(--step); }
  /* The "?" follows what's before it (the page's own beside its filters); the count and the switch are what go to the right. */
  .tools > :global(.helpmark) { margin-left: 0; }
  .tools.bar > :global(.helpmark) { order: 10; }
  .tools.bar > .end { order: 5; }
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem .8rem; margin: 0 0 .8rem; padding: .6rem; background: var(--plate); border: 1px solid var(--rule); }
  .end { display: flex; align-items: center; gap: .6rem .8rem; margin-left: auto; }
  .sort { display: inline-flex; align-items: center; gap: .5rem; }
  /* Highest or lowest first: one icon that turns over (QUICK) rather than swapping for another. */
  .sort :global(.sortdir svg) { transition: transform var(--quick) var(--out); }
  .sort :global(.sortdir.asc svg) { transform: rotateX(180deg); }
  /* The window keeps its own place (holdPlace): the browser's scroll anchoring, where there is any,
     would move it a second time. */
  .win { overflow-anchor: none; }
  /* A card's list item: the card fills it, as tall as its row. Out of the window's sight it isn't laid
     out (its room is its row's height, as measured), so the card's own skipping is off in here. */
  .slot { display: grid; min-width: 0; content-visibility: auto; }
  .win .slot > :global(*) { content-visibility: visible; }
  /* Nothing here: quiet, but still readable (about 5:1). */
  .nil { color: var(--platinum-deep); }
</style>
