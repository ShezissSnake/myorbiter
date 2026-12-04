// Which cards a long card grid (ui/Browse.svelte) draws. Only the rows in and near the window are
// drawn; the rows above and below them keep their room (the grid's padding), so the scroll bar is
// as long as the whole list and a list costs the same however far it has been scrolled. The
// numbers here are that window, in rows:
// - `rowHeights`, `rowTops`: each row's height, measured where it has been drawn (a row as tall as
//   its tallest card) and guessed from the rows measured so far where it hasn't; and from those,
//   where each row starts.
// - `rowsNear`: the rows on the screen, half a screen above them and a screen below; `rowsInSight`:
//   those on the screen only, drawn first.
// - `stepToward`: what's drawn moves to the rows wanted a few rows at a time, the rows on the
//   screen at once.
// - `drawPlan`: the rows drawn as runs (the window, and the row holding the card Tab lands on,
//   kept wherever it is), with the room before, between and after them.
// Whole rows always: a run that stops mid-row would let the next run's cards slide into its gaps.

/** `n` cards rounded up to whole rows of `perRow`. */
export function wholeRows(n: number, perRow: number): number {
  const per = Math.max(1, Math.floor(perRow) || 1);
  return Math.ceil(Math.max(0, n) / per) * per;
}

/** Rows `[from, to)`. */
export interface Span {
  from: number;
  to: number;
}

/**
 * The height (px) of each of the `cards`' rows of `perRow`: a row whose every card was measured in
 * a drawn row (`seen`, by the card's key: the height of the row it was in) is as tall as the
 * tallest of those; any other is `guess` (the measured rows' average).
 */
export function rowHeights(cards: number, perRow: number, keyAt: (i: number) => string, seen: ReadonlyMap<string, number>, guess: number): number[] {
  const per = Math.max(1, Math.floor(perRow) || 1);
  const rows = Math.ceil(Math.max(0, cards) / per);
  const out = new Array<number>(rows);
  for (let r = 0; r < rows; r++) {
    let h = 0;
    for (let i = r * per; i < Math.min(cards, (r + 1) * per); i++) {
      const s = seen.get(keyAt(i));
      if (s == null) {
        h = -1;
        break;
      }
      h = Math.max(h, s);
    }
    out[r] = h < 0 ? guess : h;
  }
  return out;
}

/**
 * Where each row starts (px from the list's top), the gap between rows counted with the row above
 * it: `tops[r]` for row r, and `tops[rows]` the whole list with one gap more.
 */
export function rowTops(heights: readonly number[], gap: number): number[] {
  const tops = new Array<number>(heights.length + 1);
  tops[0] = 0;
  for (let r = 0; r < heights.length; r++) tops[r + 1] = tops[r] + Math.max(0, heights[r]) + Math.max(0, gap);
  return tops;
}

/** The whole list's height (px): its rows and the gaps between them. */
export const listHeight = (tops: readonly number[], gap: number) => (tops.length > 1 ? tops[tops.length - 1] - Math.max(0, gap) : 0);

/** The row that `y` (px from the list's top) falls in, the gap under a row counted as that row's; clamped to the list. */
export function rowAt(tops: readonly number[], y: number): number {
  const rows = tops.length - 1;
  if (rows <= 0) return 0;
  let lo = 0;
  let hi = rows - 1;
  // The last row whose top is at or above y.
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (tops[m] <= y) lo = m;
    else hi = m - 1;
  }
  return lo;
}

/**
 * The rows any part of which is between `top` and `top + height` (px from the list's top: the
 * window, `top` past 0 once the list's top has scrolled above it). Empty when the list is wholly
 * above or below.
 */
export function rowsInSight(tops: readonly number[], top: number, height: number): Span {
  const rows = tops.length - 1;
  if (rows <= 0 || top + height <= 0 || top >= tops[rows]) return { from: 0, to: 0 };
  return { from: rowAt(tops, Math.max(0, top)), to: rowAt(tops, top + Math.max(0, height) - 0.5) + 1 };
}

/**
 * The rows to draw for a window `height` px tall at `top`: those in sight, `above` screens over
 * them and `below` screens under them, so a scroll finds the next rows there. A list that starts
 * below the window: its first rows, as far as `below` screens past the window's foot. At least one
 * row while the list has any.
 */
export function rowsNear(tops: readonly number[], top: number, height: number, { above = 0.5, below = 1 }: { above?: number; below?: number } = {}): Span {
  const rows = tops.length - 1;
  if (rows <= 0) return { from: 0, to: 0 };
  const h = Math.max(0, height);
  const a = Math.max(0, top - above * h);
  const b = Math.max(a, top + h + below * h);
  if (b <= 0) return { from: 0, to: 1 };
  const from = Math.min(rows - 1, rowAt(tops, a));
  return { from, to: Math.max(from + 1, Math.min(rows, rowAt(tops, b - 0.5) + 1)) };
}

/**
 * The rows to draw now on the way from `drawn` to `want`: all of `sight` (the rows on the screen)
 * at once, those of `drawn` that are still wanted, and `step` more rows a side toward `want`, as
 * one run (never with a hole in it). Drawn rows with none of the screen's among them (a jump: the
 * scroll bar dragged, End pressed) are dropped for the screen's rows. Never past `want`.
 */
export function stepToward(drawn: Span, want: Span, sight: Span, step: number): Span {
  const s = sight.to > sight.from ? { from: Math.max(sight.from, want.from), to: Math.min(sight.to, want.to) } : { from: want.from, to: want.from };
  const keep = { from: Math.max(drawn.from, want.from), to: Math.min(drawn.to, want.to) };
  // What's drawn and the screen's rows, as one run: when they don't meet, the screen's rows alone.
  let from: number;
  let to: number;
  if (keep.to > keep.from && (s.to <= s.from || (keep.from <= s.to && s.from <= keep.to))) {
    from = s.to > s.from ? Math.min(keep.from, s.from) : keep.from;
    to = s.to > s.from ? Math.max(keep.to, s.to) : keep.to;
  } else if (s.to > s.from) {
    from = s.from;
    to = s.to;
  } else {
    from = want.from;
    to = Math.min(want.to, want.from + Math.max(1, step));
    return { from, to };
  }
  const n = Math.max(0, Math.floor(step));
  return { from: Math.max(want.from, from - n), to: Math.min(want.to, to + n) };
}

/** One run of drawn rows, and the room (px) between the run before it (or the list's top) and its first row. */
export interface Run extends Span {
  skip: number;
}

/**
 * The rows drawn, as runs in order (the window, and `pin`: the row of the card Tab lands on, kept
 * drawn wherever it is; -1 for none), each with the room before it; and the room under the last.
 * Room is in px: the skipped rows and their gaps, as `rowTops` gives them. The grid lays the runs
 * out with its own gap between rows, so the room before a later run is the rows it skips only.
 */
export function drawPlan(tops: readonly number[], spans: readonly Span[], gap: number): { runs: Run[]; under: number } {
  const rows = tops.length - 1;
  const sorted = spans.filter((s) => s.to > s.from && s.from < rows).map((s) => ({ from: Math.max(0, s.from), to: Math.min(rows, s.to) })).sort((a, b) => a.from - b.from);
  const merged: Span[] = [];
  for (const s of sorted) {
    const last = merged[merged.length - 1];
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else merged.push({ ...s });
  }
  const runs = merged.map((s, i) => ({ ...s, skip: tops[s.from] - (i ? tops[merged[i - 1].to] : 0) }));
  const end = merged.length ? merged[merged.length - 1].to : 0;
  const under = merged.length ? Math.max(0, tops[rows] - tops[end]) : listHeight(tops, gap);
  return { runs, under };
}
