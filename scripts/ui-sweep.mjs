// The clipping sweep: opens every view of the demo (`npm run dev:demo`, demo/: the invented
// account, never public/dev-*.json) at the window sizes MyOrbiter is used at, and flags every
// element cut off by a box that doesn't scroll, or pushed past the window, and every text that
// runs out of its own box without an ellipsis, or is cut in height by it. Then, at 1280×800, it walks every one of those
// views with the keyboard: Tab until focus comes back round (at most 400 presses), and flags each
// element focus lands on that is hidden (its own visibility, or inside something hidden) or that
// has no accessible name (an icon-only button or link with no label, title or text). In every
// view it also checks the help: each part (a head bar, a tool or filter row, a table, a band of
// figures, a labelled section; PART_HEADS and PART_BODIES below) carries a "?" (ui/HelpMark.svelte)
// or sits under a head that does, each "?" names a part the help list knows, and the page it opens
// is written (has its picture); a part whose page isn't is listed as pending. With the help
// open on Orders and Sell spares it checks the dialog at every size too. In every view it also
// checks each picture's shape: one drawn more than 2 % wider or narrower than its own shape fails
// (findStretched); a last view, Current fissure's reward cards with the demo's Forma Blueprint and
// every item picture swapped for a wide one, makes sure a picture well is tried with a picture
// that isn't square. It also checks that a sheet's Close and "?" sit on one line, and that in a
// page's band of figures no label wraps where those beside it don't and no single note stretches
// the band (findOffLine). It also checks every tag drawn (`.tag`) for words, and for 4.5:1 between them
// and their fill (findTags). At 1280×800 it sorts Orders by each column, both ways, and checks
// that no part of the table is left with a transform or an animation (sortCheck), and that the
// rows read the same at rest with reduced motion on. Also at 1280×800 it counts the Tab presses to
// get past Inventory as Cards and as Table (the table must take about as many as the cards) and past
// Orders by its "Skip past the listings" link, and reads the names of the controls on Orders' first
// two listings (each must name its item); measures the click targets the 24 px rule names
// (Orders' switches, the page head's Details, Sell spares' boxes, Home's ticks: each must take a
// click all round a 24 px square); and opens the folded sidebar's More menu by keyboard, where no
// focus tip may cover the menu; and reads the list pages' headings, none of which may jump a level
// (keyboardExtras). In every view each walk looks at, the window's line that something went wrong
// (App.svelte's `[data-banner="frame-failed"]`, shown for an error outside a page) is a finding with
// the view's name (lineShows), as it is in the views the sorting and keyboard-count checks visit.
// Every view a page offers by a tab (role tab: Mastery, Sets, Arcanes, Planner) or by a view switch
// (a radio group whose options are a list page's Cards and Table, or Settings' General and
// Notifications: VIEW_SWITCHES) is opened too, on both walks, and looked at as a page, named
// "<page>: <view>" (pageViews); the other radio groups are filters or kept choices and are left as
// they are. The summary says how many views were opened, by page; a view that doesn't come (its
// option not chosen after a click, its row not drawn, or the page's error in its place) is printed
// as it happens, by page and view, and fails the sweep. Each walk is held against the list of every
// page and view there is (scripts/sweep-views.mjs): one it didn't open is named and fails the
// sweep, and so is one it opened that the list lacks, so each size opens the same ones, run alone
// or with the others. The Guide has no row in the sidebar and is opened from Help at its foot
// (openGuide). What it doesn't open (Builds' tabs, which come with a picked item) is listed there
// too and named in the summary. A page is looked at once its code has come
// (goTo), however long that takes on a busy computer, up to READY_MS; one that hasn't by then is
// named and fails the sweep too. A page or view showing its own error ("This page hit an error",
// App.svelte's `.pagefail`) is a finding too (pageFails); it is read after each look of the walks,
// not in the sorting and keyboard-count visits. It goes two levels deep: under a view opened by its
// tab, the Cards and Table switch drawn there is opened too ("Sets: Almost complete: Table",
// Arcanes' Sell or dissolve); any other row of views drawn by a view it opened is not opened, and
// the summary names each. Faults on `main` that only these views showed, each waiting for its fix,
// are listed as known and counted, not failing the run (KNOWN_FAULTS: a button on the Guide, today); a known off-line
// label matches in its page's views too. Exits 1 when it finds any of these.
//
//   npm run sweep [-- --port 1432] [-- --out <folder>] [-- --only 1280x800] [-- --coverage]
//
// --only: one window size; one the sweep doesn't know stops it and names the ones it does.
// --coverage: only the help check, at 1280×800 and 1920×1080 (where the Watching column shows).
//
// Headless Chromium, so it runs without a display server. It uses Playwright's Chromium if it's
// installed (`npx playwright install chromium` puts it in Playwright's own cache) and stops with
// that hint if not: it never downloads anything itself. MyOrbiter itself draws with WebKitGTK on
// Linux and WebView2 on Windows; text widths differ a little between engines, which is why the
// layouts this checks are meant to hold with room to spare. With --out, one contact sheet per
// window size (every view, flagged elements outlined in red) is saved there as PNG; needs
// ImageMagick (`magick`). The world state is the demo's own (demo/dev-worldstate.json): a request
// to a world-state service that the page's routes are shown is stopped and counted, and fails the
// sweep (scripts/no-world-state.mjs).
// The sweep is built to contact no host: item pictures (and Rivens' weekly file) come from the
// picture cache, so their shapes are measured on the real pictures; a request or `WebSocket` off
// this machine that the cache's guard is shown (warframe.market's included, from the page or a
// frame or window it opens) is refused and counted, and fails the sweep; a picture the cache lacks
// is listed by address, with the page or panel that asked for it, and fails the sweep. scripts/picture-cache.mjs (whose --fill step fills the
// cache) says what its guard is shown, what it leaves to the browser's launch rule (a redirect the
// browser follows from localhost among them, this sweep's reward-screen route's included), and
// what was probed.

import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { demoBuilds } from "./demo-builds.mjs";
import { requestsLine, stopWorldState, worldStateAsked } from "./no-world-state.mjs";
import { LAUNCH_ARGS, cacheEnd, cacheStartLine, guard, hidePaths, relay } from "./picture-cache.mjs";
import { PANEL_VIEWS, notSweptLine, sizesFor, walkCheck } from "./sweep-views.mjs";
import { deflateSync } from "node:zlib";

const root = fileURLToPath(new URL("..", import.meta.url));
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};
const port = arg("--port") ?? "1432";
if (!/^[0-9]{2,5}$/.test(port)) throw new Error(`not a port: ${port}`);
const out = arg("--out") ? resolve(arg("--out")) : null;
const coverageOnly = process.argv.includes("--coverage");
// --setup: only the setup's stops (setupStops), at each size and on the keyboard walk.
const setupOnly = process.argv.includes("--setup");
const url = `http://localhost:${port}/`;

/** The window sizes this run walks (all of them, or by --only and --coverage); one it doesn't know stops it here. */
const SIZES = sizesFor(process.argv.slice(2));

/**
 * Clipping that is meant to be there, by a selector the clipped element or its clipping box
 * matches, and why. Anything else the sweep finds is a layout bug.
 */
const DELIBERATE = [
  { selector: ".art img", why: "card art cropped to its frame (object-fit: cover)" },
];

/**
 * Runs in the page: what's clipped or overflowing now. An element counts when it's drawn (not
 * display: none, visibility: hidden, or a 1 px screen-reader box), and is checked against each
 * ancestor that clips it (overflow other than visible, up to its containing block for a positioned
 * one) and against the window.
 */
function findClipping(deliberate) {
  const found = [];
  const seen = new Set();
  const describe = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter((c) => !c.startsWith("svelte-")).slice(0, 3).join(".") : "";
    const label = el.getAttribute("aria-label") || el.getAttribute("title") || (el.textContent ?? "").trim();
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${label ? ` "${label.replace(/\s+/g, " ").slice(0, 60)}"` : ""}`;
  };
  const isDeliberate = (...els) => {
    for (const d of deliberate) for (const el of els) if (el && el.closest(d.selector)) return d.why;
    return null;
  };
  const report = (kind, el, by, detail) => {
    const why = isDeliberate(el, by);
    const key = `${kind}|${describe(el)}|${by ? describe(by) : ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ kind, element: describe(el), by: by ? describe(by) : null, detail, deliberate: why });
    if (!why) el.setAttribute("data-sweep", "");
  };
  const W = innerWidth;
  const H = innerHeight;
  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest("svg, .skip, [inert]")) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility !== "visible" || cs.display === "contents") continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    // Hidden by an ancestor's opacity or a closed fold: not drawn.
    if (el.closest("[aria-hidden='true']") && !el.matches("button, a, input, select")) continue;
    // Each ancestor that clips this element: its containing blocks' chain. A positioned box
    // escapes the static ancestors between it and the box it's placed in; a fixed one, all of them.
    const mode = (st) => (st.position === "fixed" ? "fixed" : st.position === "absolute" ? "abs" : "flow");
    let at = mode(cs);
    const scrolls = { x: false, y: false };
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      if (at === "fixed") break;
      const as = getComputedStyle(a);
      const places = as.position !== "static" || as.transform !== "none" || as.filter !== "none" || as.contain.includes("paint");
      if (at === "abs" && !places) continue;
      at = mode(as);
      const ox = as.overflowX;
      const oy = as.overflowY;
      if (ox === "visible" && oy === "visible") continue;
      const b = a.getBoundingClientRect();
      if (b.width <= 1 || b.height <= 1) break; // a closed fold: nothing in it is drawn
      // The box's inside edges, without its borders and scrollbars.
      const left = b.left + a.clientLeft;
      const top = b.top + a.clientTop;
      const right = left + a.clientWidth;
      const bottom = top + a.clientHeight;
      const outX = r.left < left - 1 || r.right > right + 1;
      // An inline box's font area is taller than its line: a few pixels over isn't a cut glyph.
      const slackY = cs.display === "inline" ? 4 : 1;
      const outY = r.top < top - slackY || r.bottom > bottom + slackY;
      if (outX) {
        if (ox === "auto" || ox === "scroll") scrolls.x = true;
        else if (!scrolls.x) report("cut off", el, a, `x ${Math.round(r.left)}..${Math.round(r.right)} in ${Math.round(left)}..${Math.round(right)}`);
      }
      if (outY) {
        if (oy === "auto" || oy === "scroll") scrolls.y = true;
        else if (!scrolls.y) report("cut off", el, a, `y ${Math.round(r.top)}..${Math.round(r.bottom)} in ${Math.round(top)}..${Math.round(bottom)}`);
      }
      // Further out than a box that scrolls: it's reached by scrolling, not clipped.
      if (scrolls.x && scrolls.y) break;
    }
    // Past the window, where nothing scrolls to it.
    if (cs.position !== "fixed" && !scrolls.x && (r.right > W + 1 || r.left < -1)) report("past the window", el, null, `x ${Math.round(r.left)}..${Math.round(r.right)} of ${W}`);
    if (cs.position === "fixed" && (r.right > W + 1 || r.bottom > H + 1 || r.left < -1 || r.top < -1)) report("past the window", el, null, `fixed at ${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)} of ${W}×${H}`);
    // Its own text running out of it: clipped without an ellipsis, or drawn over what's beside it.
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (ownText && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && cs.display !== "inline") {
      if (cs.overflowX === "visible") report("text runs out", el, null, `${el.scrollWidth} px of text in ${el.clientWidth}`);
      else if (cs.textOverflow !== "ellipsis" && cs.overflowX !== "auto" && cs.overflowX !== "scroll") report("text cut", el, null, `${el.scrollWidth} px of text in ${el.clientWidth}, no ellipsis`);
    }
    // Its own text cut in height: a box that hides what overflows it, cut through a line of its text
    // (an ellipsis only marks text cut in width). A box as tall as a whole number of its lines isn't:
    // a face's glyph area can be taller than its line without its letters reaching past it. A clamp
    // to some lines (line-clamp) is meant.
    if (ownText && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0 && cs.display !== "inline" && cs.overflowY !== "visible" && cs.overflowY !== "auto" && cs.overflowY !== "scroll" && (cs.webkitLineClamp ?? "none") === "none") {
      // A line height of "normal" is the face's own, not known here: the box is short when it is
      // shorter than the text's size.
      const set = Number.parseFloat(cs.lineHeight);
      const line = set || Number.parseFloat(cs.fontSize);
      const inside = el.clientHeight - Number.parseFloat(cs.paddingTop) - Number.parseFloat(cs.paddingBottom);
      const lines = Math.max(1, Math.round(inside / line));
      if (set ? Math.abs(inside - lines * line) > 1.5 : inside < line - 1) report("text cut in height", el, null, `${Math.round(inside)} px tall for ${lines === 1 ? "a line" : `${lines} lines`} of ${Math.round(line * 10) / 10} px`);
    }
  }
  return found;
}

/** How far apart in height (px) the middles of two controls side by side may be before they count as off one line. */
const LINE_SLACK = 2;
/**
 * Band labels known to take two lines at the app's minimum window, each where its neighbours take
 * one, and not yet settled (a shorter label or more room): listed on every run as "known off line",
 * and not failing it. Matched by window size, view and the finding's own words; a view of a page
 * ("Foundry: Table") matches its page's entry, as the band above the list is the same in every view.
 */
const KNOWN_OFF_LINE = [
  { size: "900×500", view: "Foundry", f: `the band's label "Owned, not mastered" takes 2 lines where another beside it takes 1` },
  { size: "900×500", view: "Current fissure, cards not read", f: `the band's label "Earned this session" takes 2 lines where another beside it takes 1` },
];
const knownOffLine = (l) => KNOWN_OFF_LINE.some((k) => k.size === l.size && (l.view === k.view || l.view.startsWith(`${k.view}: `)) && k.f === l.f);

/**
 * Faults on `main` that only the views behind a tab or switch showed, each waiting for its fix:
 * listed on every run as "known fault", counted in the summary, and not failing it. The fix that
 * settles one removes its entry. Each entry: `{ kind, view, sizes, is }`, matched by kind (clipped,
 * keyboard), view, window size and the finding's own shape (`is`); any other finding in the same
 * view still fails the sweep.
 */
const KNOWN_FAULTS = [
  // The Guide's steps are a two-column grid: the step's "more" wraps into the number's column.
  { kind: "clipped", view: "Guide", sizes: ["900×500", "1280×800", "1366×768", "1920×1080", "2560×1440"], is: (f) => f.kind === "text runs out" && f.element === 'button.more "Everything about it"' },
];
/** Known faults passed over this run, for the summary. */
const knownPassed = [];
/** Whether a finding of a kind is a known fault (KNOWN_FAULTS); noted if it is. */
const knownFault = (kind, f) => {
  const k = KNOWN_FAULTS.find((x) => x.kind === kind && x.view === f.view && x.sizes.includes(f.size) && x.is(f));
  if (k) knownPassed.push({ ...f, kind, found: f.kind });
  return !!k;
};

/**
 * Runs in the page: parts drawn off the line their neighbours keep. A sheet's close cross and its
 * "?" (side by side at its top right) whose middles are more than `slack` px apart in height; in a
 * page's band of figures, a label that takes more lines than another in the same row, and a note
 * that takes more than one line where no other note in the row does (it stretches the band for
 * every figure); in Home's market figures, a label that takes more lines than another in the same
 * row. Lines are counted from the text's own boxes.
 */
function findOffLine(slack) {
  const bad = [];
  const shown = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility === "visible";
  const mid = (e) => {
    const r = e.getBoundingClientRect();
    return (r.top + r.bottom) / 2;
  };
  const linesOf = (e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    return new Set([...range.getClientRects()].filter((x) => x.width > 0 && x.height > 0).map((x) => Math.round(x.bottom))).size;
  };
  for (const head of document.querySelectorAll(".sheet header")) {
    const close = head.querySelector(":scope > .close");
    const help = head.querySelector(":scope > .helpmark");
    if (!shown(close) || !shown(help)) continue;
    const off = Math.abs(mid(close) - mid(help));
    if (off > slack) bad.push(`a sheet's Close and its "?" (${help.getAttribute("data-help")}) are ${Math.round(off)} px apart in height`);
  }
  for (const band of document.querySelectorAll("section.band")) {
    if (!shown(band)) continue;
    // The band's cells by row (a narrow window puts them two to a row).
    const rows = new Map();
    for (const cell of band.children) {
      if (!shown(cell) || !cell.classList.contains("cell")) continue;
      const top = Math.round(cell.getBoundingClientRect().top);
      rows.set(top, [...(rows.get(top) ?? []), cell]);
    }
    for (const cells of rows.values()) {
      if (cells.length < 2) continue;
      const labels = cells.map((c) => c.querySelector(":scope > .l")).filter(shown);
      const n = labels.map(linesOf);
      const least = Math.min(...n);
      labels.forEach((l, i) => n[i] > least && bad.push(`the band's label "${l.textContent.trim()}" takes ${n[i]} lines where another beside it takes ${least}`));
      const notes = cells.map((c) => c.querySelector(":scope > .note > span")).filter(shown);
      const m = notes.map(linesOf);
      const longest = notes.filter((_, i) => m[i] > 1);
      if (longest.length === 1) bad.push(`the band's note "${longest[0].textContent.trim().slice(0, 60)}" takes ${Math.max(...m)} lines where every other note beside it takes one`);
    }
  }
  // Home's market figures (Your orders): a row of figures, each with its label under it.
  for (const figs of document.querySelectorAll('[data-card="market"] .figs')) {
    if (!shown(figs)) continue;
    const rows = new Map();
    for (const fig of figs.children) {
      if (!shown(fig)) continue;
      const top = Math.round(fig.getBoundingClientRect().top);
      rows.set(top, [...(rows.get(top) ?? []), fig]);
    }
    for (const row of rows.values()) {
      if (row.length < 2) continue;
      const labels = row.map((f) => f.querySelector(":scope > .register")).filter(shown);
      const n = labels.map(linesOf);
      const least = Math.min(...n);
      labels.forEach((l, i) => n[i] > least && bad.push(`the figure's label "${l.textContent.trim()}" takes ${n[i]} lines where another beside it takes ${least}`));
    }
  }
  return bad;
}

/** How far a picture's drawn shape may be from its own (width over height) before it counts as stretched. */
const SHAPE_SLACK = 0.02;
/** The least contrast a tag's words may have against their fill (the design rules' 4.5:1). */
const TAG_CONTRAST = 4.5;

/**
 * Runs in the page: every tag drawn now (`.tag`, the small labelled bars on cards and rows) that has
 * no words, or whose words are under `minRatio`:1 against what is behind them (its own fill, or the
 * first fill behind it, laid over its parents'). A tag once drew gold words on its own gold fill.
 */
function findTags(minRatio) {
  const bad = [];
  let checked = 0;
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // Any CSS colour (rgb, color-mix, color(srgb ...)) as [r, g, b, a], by painting it.
  const rgba = (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => {
    const [r, g, b] = c.map((x) => { const v = x / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const el of document.querySelectorAll(".tag")) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (cs.display === "none" || cs.visibility !== "visible" || r.width < 1 || r.height < 1) continue;
    checked++;
    const words = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    const where = `${typeof el.className === "string" ? el.className.replace(/svelte-\w+/g, "").trim().replace(/\s+/g, ".") : "tag"} "${words.slice(0, 40)}"`;
    if (!words && !el.querySelector("svg, img")) {
      bad.push(`${where}: no words`);
      el.setAttribute("data-sweep", "");
      continue;
    }
    // What is behind the words: fills from the tag outward, until one is opaque.
    const fills = [];
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c[3] > 0) fills.push(c);
      if (c[3] >= 1) break;
    }
    let back = [11, 13, 16];
    for (const c of fills.reverse()) back = over(c, back);
    const fg = rgba(cs.color);
    const text = fg[3] < 1 ? over(fg, back) : fg.slice(0, 3);
    const [hi, lo] = [lum(text), lum(back)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < minRatio) {
      bad.push(`${where}: words ${ratio.toFixed(2)}:1 on their fill`);
      el.setAttribute("data-sweep", "");
    }
  }
  return { checked, bad };
}

/**
 * Runs in the page: every picture drawn now at a shape other than its own. A picture is an
 * `<img>` that has loaded, or a background or mask picture (`url(…)`) on an element or its
 * ::before or ::after. An `<img>` keeps its shape unless its object-fit is `fill` (the default),
 * which stretches it to its box; a background keeps it unless its size names both a width and a
 * height. SVG drawings are left out: they are the page's own marks, drawn to the box they're given.
 * Async: a background picture's own size is read by loading it again (from the cache).
 */
async function findStretched(slack) {
  const found = [];
  let checked = 0;
  const describe = (el, pseudo) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter((c) => c && !c.startsWith("svelte-")).slice(0, 3).join(".") : "";
    const label = el.getAttribute("alt") || el.getAttribute("aria-label") || el.getAttribute("title") || "";
    // Where it is: the nearest ancestor that names itself (a card's label, a dialog's).
    const named = el.parentElement?.closest("[aria-label]");
    const where = named ? ` in "${named.getAttribute("aria-label").replace(/\s+/g, " ").slice(0, 50)}"` : "";
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${pseudo ?? ""}${label ? ` "${label.replace(/\s+/g, " ").slice(0, 50)}"` : ""}${where}`;
  };
  const isSvg = (src) => /^data:image\/svg|\.svg(\?|#|$)/i.test(src);
  const fileOf = (src) => (src.startsWith("data:") ? "inline picture" : decodeURIComponent(src.split(/[?#]/)[0].split("/").pop()));
  const drawn = (el, cs) => {
    if (cs.display === "none" || cs.visibility !== "visible") return null;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 ? r : null;
  };
  const report = (el, pseudo, src, own, w, h) => {
    checked++;
    const off = (w / h) / (own.w / own.h) - 1;
    if (Math.abs(off) <= slack) return;
    found.push({ picture: `${describe(el, pseudo)} (${fileOf(src)})`, own: `${own.w}×${own.h}`, drawn: `${w.toFixed(1)}×${h.toFixed(1)}`, off: `${off > 0 ? "+" : ""}${(off * 100).toFixed(1)}%` });
    el.setAttribute("data-sweep", "");
  };
  for (const img of document.querySelectorAll("img")) {
    if (!img.complete || !img.naturalWidth || !img.naturalHeight || isSvg(img.currentSrc || img.src)) continue;
    const cs = getComputedStyle(img);
    const r = drawn(img, cs);
    if (!r) continue;
    const own = { w: img.naturalWidth, h: img.naturalHeight };
    // Its content box: what the picture is fitted into.
    const px = (v) => parseFloat(v) || 0;
    const w = r.width - px(cs.borderLeftWidth) - px(cs.borderRightWidth) - px(cs.paddingLeft) - px(cs.paddingRight);
    const h = r.height - px(cs.borderTopWidth) - px(cs.borderBottomWidth) - px(cs.paddingTop) - px(cs.paddingBottom);
    if (w <= 1 || h <= 1) continue;
    // contain, scale-down and none keep the picture's own shape; cover crops it but keeps it too.
    if (cs.objectFit === "fill") report(img, null, img.currentSrc || img.src, own, w, h);
    else report(img, null, img.currentSrc || img.src, own, own.w, own.h);
  }
  // Background and mask pictures, each layer with its own size.
  const sizes = new Map();
  const ownSize = (src) => {
    if (!sizes.has(src))
      sizes.set(src, new Promise((done) => {
        const im = new Image();
        im.onload = () => done(im.naturalWidth && im.naturalHeight ? { w: im.naturalWidth, h: im.naturalHeight } : null);
        im.onerror = () => done(null);
        im.src = src;
      }));
    return sizes.get(src);
  };
  const layers = (v) => v.split(/,(?![^(]*\))/).map((s) => s.trim());
  for (const el of document.body.querySelectorAll("*")) {
    for (const pseudo of [null, "::before", "::after"]) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo && (cs.content === "none" || cs.content === "normal")) continue;
      for (const [image, size] of [[cs.backgroundImage, cs.backgroundSize], [cs.maskImage || cs.webkitMaskImage, cs.maskSize || cs.webkitMaskSize]]) {
        if (!image || !image.includes("url(")) continue;
        const r = pseudo ? null : drawn(el, cs);
        if (!pseudo && !r) continue;
        const sz = layers(size ?? "auto");
        for (const [i, layer] of layers(image).entries()) {
          const m = /^url\("?(.*?)"?\)$/.exec(layer);
          if (!m || isSvg(m[1])) continue;
          const s = (sz[i % sz.length] ?? "auto").split(/\s+/);
          // cover, contain, one length (the height follows) or either side auto: its own shape.
          if (s.length < 2 || s.includes("auto")) continue;
          const own = await ownSize(m[1]);
          if (!own) continue;
          // Percentages are of the box the picture is placed in (the padding box, near enough).
          const box = pseudo ? { width: parseFloat(cs.width) || 0, height: parseFloat(cs.height) || 0 } : r;
          const len = (v, of) => (v.endsWith("%") ? (parseFloat(v) / 100) * of : parseFloat(v));
          const w = len(s[0], box.width);
          const h = len(s[1], box.height);
          if (w > 1 && h > 1) report(el, pseudo, m[1], own, w, h);
        }
      }
    }
  }
  return { found, checked };
}

/**
 * The shapes a part takes, for the help check. A head (a list plate's head bar, a section heading
 * on a page or in a panel, a tool or filter row) must hold its own "?"; a body (a table, the band
 * of figures under a title, a labelled section, anything marked data-part) is covered by a "?"
 * inside it or in the head just above it.
 */
const PART_HEADS = [".plate-head", ".page h2.register", ".page h3.register.lead", ".page .bar", ".page .tools", ".sheet section > h3.register", "aside.side section > h3.register", ".sheet section > .hmark > h3.register", "aside.side section > .hmark > h3.register"];
const PART_BODIES = ["table", ".band", "section[aria-label]", "[data-part]"];
/** Groups inside a part that its own "?" covers: they repeat, and aren't parts of their own. */
const PART_OF = [{ selector: ".dayblock", why: "the notifications' day groups: one list, under the panel's own \"?\"" }];

/** Runs in the page: the parts drawn now without a "?", the "?"s whose walk-through is a placeholder, and any naming no part. */
function coverage({ heads, bodies, inside }) {
  const drawn = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility === "visible" && cs.display !== "none" && !el.closest("[inert], [hidden], [aria-hidden='true'], .zone") && !(inside && el.closest(inside));
  };
  const describe = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter((c) => c && !c.startsWith("svelte-")).slice(0, 2).join(".") : "";
    const label = el.getAttribute("aria-label") || (el.textContent ?? "").trim();
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${label ? ` "${label.replace(/\s+/g, " ").slice(0, 40)}"` : ""}`;
  };
  const head = heads.join(", ");
  const marked = (el) => !!el?.querySelector?.("[data-help]");
  const isHead = (el) => !!el?.matches?.(head);
  // A head carries its "?", or its row does, at the right end (a heading beside the row's buttons).
  const headOk = (el) => marked(el) || !!el.parentElement?.querySelector(":scope > [data-help]");
  // The head an element is or starts with: itself, its first child (a heading row), or that
  // child's first child (a heading in its row with the "?" beside it, .hmark, inside a wider row).
  const headOf = (el) => [el, el?.firstElementChild, el?.firstElementChild?.firstElementChild].find(isHead) ?? null;
  // A body sits under a head with a "?": the head just before it, or the first child of a box it
  // is in (a section and its heading), a few levels up at most.
  const underHead = (el) => {
    for (let n = el, i = 0; n && i < 5 && !n.matches(".pane, .page-inner, .sheet, aside.side, [role=dialog]"); n = n.parentElement, i++) {
      // A heading row (a heading with a note or the "?" beside it) counts as the head it starts with.
      for (let s = n.previousElementSibling, j = 0; s && j < 3; s = s.previousElementSibling, j++) {
        const h = headOf(s);
        if (h) return headOk(h);
      }
      const first = n.parentElement?.firstElementChild;
      const fh = first && first !== n ? headOf(first) : null;
      if (fh && headOk(fh)) return true;
      if (n !== el && n.matches("[data-part]") && marked(n)) return true;
      // A "?" in the corner of a box covers what the box holds (the band's figures, the signature strip).
      if (n.parentElement?.querySelector(":scope > [data-help].corner")) return true;
    }
    return false;
  };
  // With a dialog or panel open, only what is in it can be reached: the one on top is checked, and
  // it is a part itself. Otherwise the whole window, the sidebar's foot included.
  const modals = [...document.querySelectorAll("[aria-modal='true']")].filter((m) => drawn(m) && !m.closest(".zone"));
  const root = modals.length ? modals[modals.length - 1] : document;
  const missing = [];
  if (root !== document && !marked(root)) missing.push(`the open ${describe(root).slice(0, 60)} has no "?"`);
  if (root === document) for (const el of document.querySelectorAll(".rail .foot")) if (drawn(el) && !marked(el)) missing.push("the sidebar's foot");
  for (const el of root.querySelectorAll(head)) if (drawn(el) && !headOk(el)) missing.push(describe(el));
  for (const el of root.querySelectorAll(bodies.join(", "))) {
    if (!drawn(el) || el.closest("td") || el.matches(head)) continue;
    if (marked(el) || underHead(el)) continue;
    missing.push(describe(el));
  }
  const marks = [...root.querySelectorAll("[data-help]")].filter(drawn);
  return {
    missing,
    pending: marks.filter((m) => m.hasAttribute("data-pending")).map((m) => m.dataset.help),
    unknown: marks.filter((m) => m.hasAttribute("data-unknown")).map((m) => m.dataset.help),
    count: marks.length,
  };
}

/**
 * The reward screen the wide-picture view shows: the demo's own first screen with a Forma
 * Blueprint on it (demo/dev-reward-screens.json), whose item art is the widest-looking on a card.
 */
const FORMA_SCREEN = JSON.parse(readFileSync(join(root, "demo/dev-reward-screens.json"), "utf8")).find((s) => s.cards?.includes("Forma Blueprint"));
if (!FORMA_SCREEN) throw new Error("demo/dev-reward-screens.json has no screen with a Forma Blueprint: the wide-picture view needs one");

/**
 * A wide stand-in picture (2:1, two round discs, so a stretch shows at a glance), served in the
 * wide-picture view for every item picture: WFCD's art is square, and a square picture can't show
 * a well that squeezes it. Made here as a PNG, so the sweep needs no picture files of its own.
 */
function widePicture(w = 320, h = 160) {
  const row = w * 4 + 1;
  const raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const disc = Math.hypot(x - w / 4, y - h / 2) < h * 0.38 ? [127, 209, 224] : Math.hypot(x - (3 * w) / 4, y - h / 2) < h * 0.38 ? [214, 174, 74] : null;
      raw.set(disc ? [...disc, 255] : [40, 46, 54, 255], y * row + 1 + x * 4);
    }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8); // 8 bits a channel, RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const WIDE_PICTURE = widePicture();

// Node's own requests ask the demo server's port only, and follow no redirect off it.
const answers = async () => {
  try {
    return (await fetch(url, { redirect: "manual" })).ok;
  } catch {
    return false;
  }
};
// The demo server (vite.config.ts) tags each demo file with its size and time in demo/.
async function isDemo() {
  const st = statSync(join(root, "demo/dev-market.json"));
  const res = await fetch(new URL("dev-market.json", url), { redirect: "manual" }).catch(() => null);
  return res?.headers.get("etag") === `"${st.size}-${Math.round(st.mtimeMs)}"`;
}

let server;
let browser;
let work;
const cleanUp = () => {
  server?.kill();
  if (work) rmSync(work, { recursive: true, force: true });
};
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    cleanUp();
    void (browser?.close() ?? Promise.resolve()).finally(() => process.exit(130));
  });
}

const pause = (p, ms) => p.waitForTimeout(ms);

/** How long a page, a panel or a view may take to come before it counts as not opened (ms). */
const READY_MS = 60000;
/** A panel or dialog open now. A panel kept built while closed (ui/Sheet.svelte's `keep`) isn't modal then. */
const OPEN_SHEET = ".sheet[aria-modal='true']";
const OPEN_DIALOG = "[role=dialog][aria-modal='true']";

/** Waits until the page has drawn what the last click changed: a tab or a switch hands its choice on a frame later (ui/soon.ts). */
const drawn = (p) => p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0)))));

/**
 * Opens a page by its name in the sidebar and waits until it is there: its code is fetched on the
 * first visit, and until then the page only says "Loading…" (App.svelte's `.lazyload`), with none of
 * its tabs. Then gives it its time to draw. False, and the page noted as not opened, if it doesn't come.
 */
async function goTo(p, size, label) {
  await p.locator("button.nav", { hasText: label }).first().click();
  return pageCame(p, size, label);
}

/** Waits for the page just opened, its code fetched on the first visit; false, and listed as not opened, if it doesn't come. */
async function pageCame(p, size, label) {
  await drawn(p);
  const came = await p
    .waitForFunction(() => {
      const pane = document.querySelector(".pane.shown");
      return !!pane && !pane.querySelector(".lazyload, .lazyfail") && !!pane.textContent?.trim();
    }, null, { timeout: READY_MS })
    .then(() => true, () => false);
  if (!came) {
    const says = await p.evaluate(() => {
      const pane = document.querySelector(".pane.shown");
      return !pane ? "no page is shown" : (pane.querySelector(".lazyload, .lazyfail")?.textContent ?? "an empty page").trim();
    });
    viewMissed(size, label, label, `${READY_MS / 1000} s after its click the window shows "${says}"`);
    return false;
  }
  await pause(p, 2500);
  return true;
}

/** Waits until a panel or dialog is open, its code fetched on the first visit too; false if it doesn't come in `ms`. */
const opens = (p, sel, ms = READY_MS) => p.locator(sel).first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);
let loadsAgain = 0;

/** A page at one window size, the demo loaded, What's New and the Full mode question answered unless asked to show them. */
async function open(size, { firstRun = false, noInventory = false, cardsUnread = false, widePictures = false, reducedMotion = "no-preference", setup = null } = {}) {
  const p = await browser.newPage({ viewport: { width: size.w, height: size.h }, reducedMotion });
  // The guard: pictures come from the cache, the rest it is shown (warframe.market included) is refused.
  await guard(p);
  await stopWorldState(p);
  // No inventory read yet: TennoScope's setup steps.
  if (noInventory) await p.route(/\/dev-bundle\.json/, (r) => r.fulfill({ status: 404, body: "" }));
  // The reward screen open with its cards not read (TennoScope started mid-mission): Current
  // fissure shows its band of figures, with the parts the player needs, above the pool.
  if (cardsUnread) await p.route(/\/dev-reward-screen\.json/, (r) => r.fulfill({ status: 404, body: "" }));
  // The setup's stops (setupStops): no warframe.market sign-in in the demo (its account file
  // missing), or its answer never coming, as a start whose account call hangs.
  if (setup?.signedOut) await p.route(/\/dev-market\.json/, (r) => r.fulfill({ status: 404, body: "" }));
  if (setup?.hangMarket) await p.route(/\/dev-market\.json/, () => {});
  // The reward screen with the Forma Blueprint, at the time the demo server gives it, and every
  // item picture wide. Only the demo server's file: `r.fetch()` asks again from here, past the
  // guard and the browser's launch rule, and follows no redirect. A 3xx whose body is JSON is
  // passed on to the browser, which follows it unseen by the guard (left to the launch rule); for
  // one with any other body `res.json()` throws, and the page's request waits until it closes.
  if (widePictures) {
    const demo = new URL(url).origin;
    await p.route((u) => u.origin === demo && u.pathname === "/dev-reward-screen.json", async (r) => {
      try {
        const res = await r.fetch({ maxRedirects: 0 });
        await r.fulfill({ response: res, json: { ...(await res.json()), cards: FORMA_SCREEN.cards } });
      } catch {} // the page closed while it was asked, or the answer wasn't JSON
    });
    await p.route(/\/WFCD\/warframe-items\/[^/]+\/data\/img\//, (r) => r.fulfill({ contentType: "image/png", body: WIDE_PICTURE }));
  }
  p.on("pageerror", (e) => console.error(`  page error: ${hidePaths(e.message)}`));
  await p.addInitScript(({ first, builds, setup }) => {
    try {
      const s = JSON.parse(localStorage.getItem("orbiter-settings") ?? "{}");
      s.newsSeen = "9999";
      // The demo's saved builds (scripts/demo-builds.mjs), so Builds' landing is checked with some.
      if (!Array.isArray(s.builds) || !s.builds.length) s.builds = builds;
      // Every page in the sidebar, the three it leaves out to start with (Planner, Browse market,
      // Stats) too, so each is checked.
      s.pagesHidden = [];
      s.simplified = 2;
      // Settings that exist count as asked unless they say otherwise (backend.ts).
      s.fullModeAsked = !first;
      // The setup's other steps stay closed, so the first start's question and the setup page are swept as they were.
      s.setupDone = true;
      // The setup's stops: a new install's setup still to go through (a saved false: settings that
      // exist and lack the key read as done), What's New not seen, two automatic actions on.
      if (setup?.fresh) s.setupDone = false;
      if (setup?.news) s.newsSeen = "1";
      if (setup?.autoOn) s.market = { ...(s.market ?? {}), autoTrades: true, autoRep: true };
      localStorage.setItem("orbiter-settings", JSON.stringify(s));
    } catch {}
  }, { first: firstRun, builds: demoBuilds(), setup });
  // The first load compiles the app, and a busy machine can run the load's 30 s out: a load that
  // timed out is tried again, up to three times in all, and said so.
  for (let t = 1; ; t++) {
    try {
      await p.goto(url);
      break;
    } catch (e) {
      if (t >= 3 || !/timeout/i.test(String(e))) throw e;
      console.log(`  the page load timed out (try ${t} of 3); trying again`);
      loadsAgain++;
    }
  }
  // The app up and the demo read, however long that takes on a busy computer: before that the sidebar
  // isn't whole and every page is empty. A new install's first question or setup, open over it, is
  // up too: the app reads nothing before the question is answered.
  await p.waitForFunction((dialog) => document.querySelector("button.nav") && (document.querySelector("main")?.getAttribute("aria-busy") !== "true" || document.querySelector(dialog)), OPEN_DIALOG, { timeout: 2 * READY_MS });
  await pause(p, 6000);
  // Notifications come and go, and would be flagged or cover a view.
  await p.addStyleTag({ content: ".toasts { display: none !important; } [data-sweep] { outline: 2px solid #f00 !important; outline-offset: -1px; }" });
  // Not with the setup open: the +rep reminder's "Not now" is behind it, where no click reaches.
  if (!firstRun && !setup?.fresh) {
    const notNow = p.getByRole("button", { name: /not now/i }).first();
    if (await notNow.count()) {
      await notNow.click();
      await pause(p, 600);
    }
  }
  return p;
}

/**
 * Runs in the page after each Tab: the element focus is on now, whether it was already visited
 * this walk (the walk ends there), and why it can't be seen once focused: its own visibility, or
 * an ancestor that is hidden (the hidden attribute, aria-hidden, opacity 0, or a box a pixel or
 * less across that clips what's in it, as a closed fold does). Its own opacity isn't counted: a
 * checkbox or radio drawn by the page keeps the real one at opacity 0, under its own drawing.
 */
function focusNow() {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return { none: true };
  const seen = (window.__sweepFocus ??= []);
  const again = seen.includes(el);
  if (!again) seen.push(el);
  const named = (e) => {
    const cls = typeof e.className === "string" ? e.className.trim().split(/\s+/).filter((c) => c && !c.startsWith("svelte-")).slice(0, 3).join(".") : "";
    return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${cls ? `.${cls}` : ""}`;
  };
  // Where it is: the nearest two ancestors that have a class or an id.
  const where = [];
  for (let a = el.parentElement; a && a !== document.body && where.length < 2; a = a.parentElement) if (a.id || (typeof a.className === "string" && a.className.trim())) where.push(named(a));
  const place = where.length ? ` in ${where.reverse().join(" > ")}` : "";
  const hidden = [];
  const cs = getComputedStyle(el);
  if (cs.visibility !== "visible") hidden.push(`visibility: ${cs.visibility}`);
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
    const as = getComputedStyle(a);
    if (a.hidden) hidden.push(`inside hidden ${named(a)}`);
    else if (a.getAttribute("aria-hidden") === "true") hidden.push(`inside aria-hidden ${named(a)}`);
    else if (Number(as.opacity) === 0) hidden.push(`inside opacity 0 ${named(a)}`);
    else if (as.overflowX !== "visible" || as.overflowY !== "visible") {
      const b = a.getBoundingClientRect();
      if (b.width <= 1 || b.height <= 1) hidden.push(`inside closed ${named(a)}`);
    }
  }
  return { again, tag: named(el), place, hidden };
}

const findings = [];
/** The views that showed the window's line that something went wrong, and how many views were looked at for it. */
const wentWrong = [];
let wentWrongLooked = 0;
/**
 * Whether the window shows its line that something went wrong (an error outside a page), noted
 * with the view's name if it does. The line stays until the page is opened again, so each view
 * after the first one to show it shows it too.
 */
async function lineShows(p, size, view) {
  wentWrongLooked++;
  if (await p.locator('[data-banner="frame-failed"]').count()) wentWrong.push({ size: `${size.w}×${size.h}`, view });
}
/** Lists the views that showed the line, once: at the end of the run, or where it stopped on an error. */
let wentWrongTold = false;
function tellWentWrong() {
  if (wentWrongTold) return;
  wentWrongTold = true;
  for (const f of wentWrong) console.log(`WENT WRONG ${f.size} ${f.view}: the window shows its line that something went wrong`);
  console.log(`${wentWrong.length} views showing the line that something went wrong, ${wentWrongLooked} looked at`);
}
/** Pictures drawn out of their own shape, and how many pictures were looked at. */
const stretched = [];
let picturesChecked = 0;
/** Tags drawn with no words, or words unreadable on their fill, and how many tags were looked at. */
const tagFindings = [];
let tagsChecked = 0;
/** Parts off the line their neighbours keep (findOffLine). */
const lineFindings = [];
/** The window sizes where the wide-picture view didn't get the Forma Blueprint's card drawn with its picture. */
const wideMissed = [];
const helpMissing = [];
const helpUnknown = [];
const helpPending = new Map();
let helpMarks = 0;
/** Switches drawn without a name of their own (ui/Switch.svelte's `name`), or with one another switch has. */
const switchFindings = new Map();
let switchesSeen = 0;
const keyFindings = [];
const keyNotes = [];
/** How many elements focus landed on in each view, so a walk that reached nothing shows. */
const keyStops = [];
const shots = [];
async function helpCheck(p, size, view) {
  const c = await p.evaluate(coverage, { heads: PART_HEADS, bodies: PART_BODIES, inside: PART_OF.map((x) => x.selector).join(", ") });
  // The Guide is the help itself: its own parts carry no "?".
  for (const element of view === "Guide" ? [] : c.missing) helpMissing.push({ size: `${size.w}×${size.h}`, view, element });
  for (const part of c.unknown) helpUnknown.push({ size: `${size.w}×${size.h}`, view, part });
  for (const part of c.pending) helpPending.set(part, helpPending.get(part) ?? view);
  helpMarks += c.count;
  // Every switch on screen by a name of its own: the help's pictures find it by that name.
  const sw = await p.evaluate(() => {
    const drawn = [...document.querySelectorAll("input[role=switch]")].filter((i) => i.closest("label")?.getClientRects().length);
    const names = drawn.map((i) => i.closest("[data-switch]")?.getAttribute("data-switch") ?? "");
    const what = (i) => i.closest("label")?.querySelector(".label")?.textContent?.trim() ?? "a switch";
    return {
      count: drawn.length,
      bad: drawn.flatMap((i, k) => (!names[k] ? [`${what(i)}: no name`] : names.indexOf(names[k]) !== k ? [`${what(i)}: "${names[k]}" is another switch's name too`] : [])),
    };
  });
  switchesSeen += sw.count;
  for (const b of sw.bad) if (!switchFindings.has(b)) switchFindings.set(b, view);
}

async function check(p, size, view) {
  await p.mouse.move(size.w - 5, size.h - 5);
  await pause(p, 500);
  await helpCheck(p, size, view);
  if (coverageOnly) return;
  const found = await p.evaluate(findClipping, DELIBERATE.map(({ selector, why }) => ({ selector, why })));
  for (const f of found) findings.push({ size: `${size.w}×${size.h}`, view, ...f });
  const shapes = await p.evaluate(findStretched, SHAPE_SLACK);
  for (const f of shapes.found) stretched.push({ size: `${size.w}×${size.h}`, view, ...f });
  picturesChecked += shapes.checked;
  const tags = await p.evaluate(findTags, TAG_CONTRAST);
  for (const f of tags.bad) tagFindings.push({ size: `${size.w}×${size.h}`, view, f });
  tagsChecked += tags.checked;
  for (const f of await p.evaluate(findOffLine, LINE_SLACK)) lineFindings.push({ size: `${size.w}×${size.h}`, view, f });
  if (work) {
    const png = join(work, `${size.w}x${size.h}-${String(shots.length).padStart(3, "0")}.png`);
    await p.screenshot({ path: png });
    shots.push({ size, view, png });
  }
  await p.evaluate(() => document.querySelectorAll("[data-sweep]").forEach((e) => e.removeAttribute("data-sweep")));
}

/** The keyboard walk's window size, and the most Tab presses one view gets. */
const KEYS_SIZE = { w: 1280, h: 800 };
const KEYS_CAP = 400;

/**
 * Tab through one view until focus comes back to an element already visited (or KEYS_CAP presses),
 * and note each element that is hidden or has no accessible name. The name is Chromium's own
 * (its accessibility tree, through the DevTools protocol), as a screen reader would get it.
 */
async function tabThrough(p, size, view) {
  await p.mouse.move(size.w - 5, size.h - 5);
  await p.evaluate(() => (window.__sweepFocus = []));
  const cdp = await p.context().newCDPSession(p);
  const nameNow = async () => {
    const { result } = await cdp.send("Runtime.evaluate", { expression: "document.activeElement", objectGroup: "sweep-keys" });
    if (!result.objectId) return "";
    const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
    await cdp.send("Runtime.releaseObjectGroup", { objectGroup: "sweep-keys" });
    return (nodes[0]?.name?.value ?? "").trim();
  };
  let visited = 0;
  let cycled = false;
  for (let presses = 0; presses < KEYS_CAP; presses++) {
    await p.keyboard.press("Tab");
    let at = await p.evaluate(focusNow);
    if (process.env.SWEEP_TRACE) console.log(`    tab ${presses}: ${at.none ? "none" : `${at.tag}${at.place}`}`);
    if (at.none) continue;
    if (at.again) {
      cycled = true;
      break;
    }
    visited++;
    // A control shown on focus may still be fading in: look again before calling it hidden.
    if (at.hidden.length) {
      await pause(p, 400);
      at = await p.evaluate(focusNow);
    }
    const name = await nameNow();
    const why = [...at.hidden];
    if (!name) why.push("no accessible name");
    const element = `${at.tag}${name ? ` "${name.replace(/\s+/g, " ").slice(0, 50)}"` : ""}${at.place}`;
    for (const reason of why) keyFindings.push({ size: `${size.w}×${size.h}`, view, element, reason });
  }
  keyStops.push(`${view} ${visited}${cycled ? "" : "+"}`);
  if (!cycled) keyNotes.push(`${view}: focus didn't come back round in ${KEYS_CAP} presses (${visited} elements)`);
  await p.evaluate(() => {
    document.activeElement?.blur?.();
    delete window.__sweepFocus;
  });
  await cdp.detach();
}

/**
 * Runs in the page: each part of a table on the shown page (the table, a body, a row, a cell) that
 * has a transform or a running animation now. The app's engines (WebKitGTK, WebView2) may leave a
 * cell's text undrawn once a transform on its row or body ends (motion.ts), so none may have one.
 * It reads once the page has drawn two more frames, so what it reads is the page as it is then, not
 * as it was in the frame before the click on a page that is slow to draw.
 *
 * A CSS transition of a colour alone (COLOUR_ONLY: a header's text or fill when it becomes the
 * sorted one, or when it is no longer pressed) is not counted: it repaints the cell in its place
 * and moves nothing, so there is no transform to end. Under reduced motion every transition lasts
 * .01 ms (app.css), so each colour change on a cell is a transition that ends with the next frame
 * drawn; on a busy machine that frame can come after a read. Anything else (a transition of any
 * other property, a CSS or script animation, a transform) is counted, however short.
 */
function movingTableParts(colourOnly) {
  return new Promise((done) =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const paint = new Set(colourOnly);
        const found = [];
        for (const el of document.querySelectorAll(".pane.shown :is(table, thead, tbody, tfoot, tr, td, th)")) {
          const transform = getComputedStyle(el).transform;
          const anims = el.getAnimations().filter((a) => !(a.transitionProperty && paint.has(a.transitionProperty)));
          if ((transform && transform !== "none") || anims.length) {
            const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter((c) => c && !c.startsWith("svelte-")).slice(0, 2).join(".") : "";
            const what = anims.map((a) => `${a.transitionProperty ? `a transition of ${a.transitionProperty}` : a.animationName ? `the animation ${a.animationName}` : "a script animation"} ${a.playState} at ${Math.round(Number(a.currentTime ?? 0))} of ${Math.round(Number(a.effect?.getComputedTiming().endTime ?? 0))} ms`).join(", ");
            found.push(`${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${transform && transform !== "none" ? ` transform ${transform}` : ""}${anims.length ? ` (${what})` : ""}`);
          }
        }
        done(found);
      }),
    ),
  );
}
/** What a colour-only transition may change: paint, never the box or its place. */
const COLOUR_ONLY = ["color", "background-color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "outline-color", "text-decoration-color", "caret-color", "fill", "stroke"];

/**
 * Runs in the page: where Orders' table sits and its size, measured from the top of the pane's
 * content (so scrolling doesn't change it), or null while the page isn't at rest: a font loading, a
 * picture in the table's view still loading, or a table part moving (movingTableParts' rule).
 */
function ordersLayout(colourOnly) {
  const pane = document.querySelector(".pane.shown");
  const table = pane?.querySelector("table.orders");
  if (!table || document.fonts.status !== "loaded") return null;
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  };
  if ([...table.querySelectorAll("img")].some((i) => !i.complete && inView(i))) return null;
  const paint = new Set(colourOnly);
  for (const el of table.querySelectorAll(":scope, thead, tbody, tfoot, tr, td, th")) {
    const t = getComputedStyle(el).transform;
    if ((t && t !== "none") || el.getAnimations().some((a) => !(a.transitionProperty && paint.has(a.transitionProperty)))) return null;
  }
  const r = table.getBoundingClientRect();
  return `${r.top - pane.firstElementChild.getBoundingClientRect().top} ${r.width}×${r.height}`;
}

/**
 * Waits until both pages are at rest (ordersLayout) with Orders laid out the same on each, three
 * reads in a row 200 ms apart, for at most 30 s. The two pages show the same demo and reduced motion
 * changes no layout, so they differ only while one is still settling: a line above the table that
 * the app fills in once the page is idle (Sell spares' summary) moves the table by a fraction of a
 * pixel, and every row is then drawn a little differently. Returns null when they are at rest, or
 * what each page showed when they didn't come to rest (the caller reports it: never a pass).
 */
async function notAtRest(pages) {
  let last = null;
  let same = 0;
  let seen = [];
  for (const until = Date.now() + 30000; Date.now() < until; ) {
    seen = await Promise.all(pages.map((p) => p.evaluate(ordersLayout, COLOUR_ONLY)));
    const now = seen.every((l) => l !== null && l === seen[0]) ? seen[0] : null;
    same = now === null ? 0 : now === last ? same + 1 : 1;
    last = now;
    if (same >= 3) return null;
    await new Promise((r) => setTimeout(r, 200));
  }
  return seen.map((l) => l ?? "not at rest").join(" against ");
}

/** Table parts found moving after a sort on Orders, and how many sorts were tried. */
const sortFindings = [];
let sortsTried = 0;
/**
 * Orders, sorted by each column in turn, both ways, with the pointer off the table: no part of the
 * table may move (a transform or an animation) just after the click or once the list's close-up
 * time (240 ms) has passed, and with reduced motion on the rows read the same at rest as with it
 * off. Each page is its own browser context, so the sort chosen here isn't kept for other views.
 * The first sort waits for both pages to be at rest (notAtRest), and so do the pictures after
 * each sort; pictures that differ are taken once more, at rest again. The fault they look for
 * (cells left undrawn until the pointer passes over them, motion.ts) stays until then, and the
 * pointer is kept off the table, so the second pair can't hide it.
 */
async function sortCheck(size) {
  const pages = [];
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const p = await open(size, { reducedMotion });
    await goTo(p, size, "Orders");
    pages.push(p);
  }
  const [moving, calm] = pages;
  const heads = await moving.locator(".pane.shown table.orders th.sortable").count();
  if (!heads || (await moving.locator(".pane.shown table.orders tbody tr.order").count()) < 2) {
    sortFindings.push("Orders: no listings to sort, not checked");
  }
  const restless = heads ? await notAtRest(pages) : null;
  if (restless) {
    sortFindings.push(`Orders didn't come to rest in 30 s before the first sort (${restless}), not checked`);
    for (const p of pages) {
      await lineShows(p, size, p === calm ? "Orders, sorted with reduced motion" : "Orders, sorted");
      await p.close();
    }
    return;
  }
  const picture = (p) => p.locator(".pane.shown table.orders").screenshot();
  for (let h = 0; h < heads; h++) {
    for (let k = 0; k < 2; k++) {
      const views = [];
      for (const p of pages) {
        const th = p.locator(".pane.shown table.orders th.sortable").nth(h);
        const name = ((await th.textContent()) ?? "").replace(/[▴▾]/g, "").trim();
        await th.click();
        await p.mouse.move(size.w - 5, size.h - 5);
        const when = `${name}, click ${k + 1}${p === calm ? ", reduced motion" : ""}`;
        await pause(p, 40);
        for (const f of await p.evaluate(movingTableParts, COLOUR_ONLY)) sortFindings.push(`${when}, just after: ${f}`);
        await pause(p, 300);
        for (const f of await p.evaluate(movingTableParts, COLOUR_ONLY)) sortFindings.push(`${when}, after 340 ms: ${f}`);
        views.push({ when, order: await p.locator(".pane.shown table.orders tbody tr.order .c-item").allTextContents() });
      }
      sortsTried++;
      const [a, b] = views;
      if (a.order.join("|") !== b.order.join("|")) {
        sortFindings.push(`${a.when}: the rows come in another order with reduced motion on`);
        continue;
      }
      for (let read = 1; read <= 2; read++) {
        const restless = await notAtRest(pages);
        if (restless) {
          sortFindings.push(`${a.when}: Orders didn't come to rest in 30 s after the sort (${restless})`);
          break;
        }
        const [pa, pb] = [await picture(moving), await picture(calm)];
        if (pa.equals(pb)) break;
        if (read === 2) sortFindings.push(`${a.when}: the table at rest isn't drawn the same with reduced motion on`);
      }
    }
  }
  for (const p of pages) {
    await lineShows(p, size, p === calm ? "Orders, sorted with reduced motion" : "Orders, sorted");
    await p.close();
  }
}

/**
 * Tab presses from a page's title until the focus leaves the page (or `cap`), counted as a keyboard
 * player gets past it. With `skip`, the link of that name is taken with Enter when Tab reaches it.
 */
async function pressesToLeave(p, cap, skip = null) {
  await p.locator(".pane.shown h1").first().focus();
  let presses = 0;
  let skipped = false;
  for (; presses < cap; presses++) {
    const at = await p.evaluate(() => {
      const el = document.activeElement;
      return { inside: !!el?.closest(".pane.shown"), name: (el?.getAttribute("aria-label") ?? el?.textContent ?? "").trim() };
    });
    if (presses > 0 && !at.inside) break;
    if (skip && !skipped && at.name === skip) {
      skipped = true;
      await p.keyboard.press("Enter");
      await pause(p, 300);
      continue;
    }
    await p.keyboard.press("Tab");
  }
  return { presses, left: presses < cap, skipped };
}

/** The keyboard's counts (page and presses), and what they found. */
const keyCounts = [];
const countFindings = [];
/** Click targets under 24 px with nothing round them that takes the click, and how many were measured. */
const targetFindings = [];
let targetsMeasured = 0;
/** The More menu opened by keyboard: a focus tip drawn over the menu itself. */
const menuTipFindings = [];

/**
 * Runs in the page: each drawn control matching `sel` whose click does not reach it all round a
 * 24 px square centred on it (elementFromPoint at the middle of each side, a hair inside). A hit
 * counts when it lands on the control, inside it, or on a label that clicks it.
 */
function smallTargets(sel) {
  const bad = new Set();
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const takes = (x, y) => {
      const hit = document.elementFromPoint(x, y);
      if (!hit) return false;
      if (hit === el || el.contains(hit)) return true;
      const label = hit.closest("label");
      return !!label && (label.control === el || label.contains(el));
    };
    // Only one wholly in sight: its 24 px square inside the window and its middle taking the click
    // (one cut by the window's or the page's edge is measured where it is shown whole).
    if (cy - 12 < 0 || cy + 12 > innerHeight || cx - 12 < 0 || cx + 12 > innerWidth || !takes(cx, cy)) continue;
    n++;
    const named = (x) => (x ? `${x.tagName.toLowerCase()}${[...x.classList].filter((c) => !c.startsWith("svelte-")).map((c) => `.${c}`).join("")}` : "nothing");
    const sides = { top: [cx, cy - 11.5], bottom: [cx, cy + 11.5], left: [cx - 11.5, cy], right: [cx + 11.5, cy] };
    const missed = Object.entries(sides).filter(([, [x, y]]) => !takes(x, y)).map(([side, [x, y]]) => `${side} on ${named(document.elementFromPoint(x, y))}`);
    if (missed.length) bad.add(`${named(el)} ${Math.round(r.width)}×${Math.round(r.height)} at y ${Math.round(r.top)}: ${missed.length} of 4 sides miss (${missed.join(", ")})`);
  }
  return { n, bad: [...bad] };
}

/** A list page's headings in the order a screen reader lists them, where one jumps a level. */
const headingFindings = [];
/** Pages whose headings were read. */
let headingPages = 0;
/** List pages: the cards' names are h3s, under the page's h1 (and the reward screen's, Current fissure). */
const HEADING_PAGES = ["Current fissure", "Relics", "Mastery", "Foundry", "Inventory", "Prime parts", "Sets", "Mods", "Arcanes", "Rivens", "Browse market"];

/** Runs in the page: the shown page's headings that are drawn, as their levels, and the first jump. */
function headingLevels() {
  const pane = document.querySelector(".pane.shown");
  if (!pane) return { levels: [], jump: "no page shown" };
  const levels = [];
  let jump = null;
  for (const h of pane.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (h.closest("[aria-hidden='true']")) continue;
    if (typeof h.checkVisibility === "function" ? !h.checkVisibility() : !h.getClientRects().length) continue;
    const n = Number(h.tagName[1]);
    if (!jump && levels.length && n > levels[levels.length - 1] + 1) jump = `h${levels[levels.length - 1]} then h${n} "${(h.textContent ?? "").trim().slice(0, 40)}"`;
    levels.push(n);
  }
  return { levels, jump };
}

/** The names of the controls on Orders' first two listings, as a screen reader says them. */
const orderNames = [];
const nameFindings = [];

/** Runs in the page: the aria-labels of the controls on Orders' first two listings, row by row. */
function orderRowNames() {
  return [...document.querySelectorAll(".pane.shown table.orders tbody tr.order")].slice(0, 2).map((tr) =>
    [...tr.querySelectorAll("button, input, select, a, [role=switch], [tabindex='0']")].map((el) => el.getAttribute("aria-label") ?? "").filter(Boolean),
  );
}

/** Whether the focus tip is drawn over the open More menu. */
function tipOverMenu() {
  const menu = document.querySelector(".moremenu");
  const tip = document.querySelector(".focus-tip");
  if (!menu) return "the menu isn't open";
  if (!tip) return null;
  const a = menu.getBoundingClientRect();
  const b = tip.getBoundingClientRect();
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom ? `the tip "${(tip.textContent ?? "").slice(0, 40)}" covers the menu` : null;
}

/**
 * The keyboard's own counts: Tab presses to get past Inventory as Cards and as Table, and past
 * Orders (and by its skip link); the click targets the 24 px rule names, measured; the More menu,
 * opened by keyboard in the folded sidebar, with its focus tip off the menu.
 */
async function keyboardExtras(size) {
  const p = await open(size);
  // These checks read focus, names, headings and boxes, not pictures: every item picture is the
  // sweep's own stand-in, so the pages they visit ask the picture cache for nothing.
  await p.route(/\/WFCD\/warframe-items\/[^/]+\/data\/img\//, (r) => r.fulfill({ contentType: "image/png", body: WIDE_PICTURE }));
  const go = async (label) => {
    await goTo(p, size, label);
    await lineShows(p, size, `${label}, keyboard counts`);
  };
  const told = (r) => `${r.presses}${r.left ? "" : "+"}`;
  await go("Inventory");
  const cards = await pressesToLeave(p, 2000);
  await p.locator(".pane.shown [role=radio][aria-label='Table']").first().click();
  await pause(p, 2500);
  const table = await pressesToLeave(p, 2000);
  keyCounts.push(`Inventory as Cards ${told(cards)}`, `Inventory as Table ${told(table)}`);
  if (!table.left || table.presses > cards.presses + 20) countFindings.push(`Inventory as Table takes ${told(table)} Tab presses to leave, as Cards ${told(cards)}`);
  await p.locator(".pane.shown [role=radio][aria-label='Cards']").first().click();
  await pause(p, 1000);
  await go("Orders");
  const listings = await p.locator(".pane.shown table.orders tbody tr.order").count();
  const orders = await pressesToLeave(p, 2000);
  const skipped = await pressesToLeave(p, 2000, "Skip past the listings");
  keyCounts.push(`Orders (${listings} listings) ${told(orders)}`, `Orders by its skip link ${skipped.skipped ? told(skipped) : "(no link)"}`);
  if (!skipped.skipped) countFindings.push('Orders: Tab reaches no "Skip past the listings" link');
  else if (!skipped.left || skipped.presses > 60) countFindings.push(`Orders by its skip link still takes ${told(skipped)} Tab presses to leave`);
  // Each listing's controls name its item ("Remove: Arcane Energize"), so two rows' read apart.
  const rowsNamed = await p.evaluate(orderRowNames);
  const items = rowsNamed.map((labels, i) => {
    orderNames.push(`row ${i + 1}: ${labels.join(" | ") || "(none)"}`);
    const named = new Set(labels.filter((l) => l.includes(": ")).map((l) => l.slice(l.lastIndexOf(": ") + 2)));
    if (labels.filter((l) => l.includes(": ")).length < 3 || named.size !== 1) nameFindings.push(`Orders row ${i + 1}: its controls don't all name one item (${[...named].join(", ") || "none"})`);
    return [...named][0];
  });
  if (rowsNamed.length < 2) nameFindings.push(`Orders: ${rowsNamed.length} listings drawn, two wanted`);
  else if (items[0] && items[0] === items[1]) nameFindings.push(`Orders: the first two rows' controls have the same names (${items[0]})`);
  // The click targets: Orders' switches, the page head's Details, Sell spares' boxes, Home's ticks.
  const measure = async (view, sel) => {
    // Only what is in the window is measured: the first match brought into it (Home's ticks are below the fold).
    await p.locator(sel).first().scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await p.mouse.move(size.w - 5, size.h - 5);
    await pause(p, 300);
    const r = await p.evaluate(smallTargets, sel);
    targetsMeasured += r.n;
    if (!r.n) targetFindings.push(`${view}: nothing drawn matches ${sel}, not measured`);
    for (const b of r.bad) targetFindings.push(`${view}: ${b}`);
  };
  await measure("Orders", ".pane.shown table.orders .tog");
  await go("Inventory");
  await measure("Inventory", ".pane.shown header.head button.more");
  await go("Sell spares");
  await measure("Sell spares", ".pane.shown .cat .box");
  await go("Home");
  await measure("Home", ".pane.shown button.tick");
  // Headings on the list pages: none jumps a level (h1 then h3), so a section after the list doesn't
  // read as part of its last card.
  for (const label of HEADING_PAGES) {
    await go(label);
    const r = await p.evaluate(headingLevels);
    headingPages++;
    if (!r.levels.length) headingFindings.push(`${label}: no heading drawn`);
    else if (r.jump) headingFindings.push(`${label}: ${r.jump} (${r.levels.slice(0, 12).join(" ")}${r.levels.length > 12 ? " …" : ""})`);
  }
  // The More menu by keyboard: the sidebar folded (the full one shows no More).
  await p.locator(".rail button.fold").first().click();
  await pause(p, 800);
  const more = p.locator(".rail .foot button.more");
  if (await more.count()) {
    await more.focus();
    await p.keyboard.press("Enter");
    await pause(p, 400);
    for (const step of ["Enter", "ArrowDown", "ArrowDown"]) {
      if (step !== "Enter") {
        await p.keyboard.press(step);
        await pause(p, 300);
      }
      const bad = await p.evaluate(tipOverMenu);
      if (bad) menuTipFindings.push(`after ${step}: ${bad}`);
    }
    await p.keyboard.press("Escape");
  } else menuTipFindings.push("no More button in the folded sidebar: not checked");
  await lineShows(p, size, "More menu, by keyboard");
  await p.close();
}

/** Presses one of the sidebar foot's buttons by its name (`data-item`): in the full sidebar it shows
 *  in the foot; folded, it is in More's menu, opened first. */
async function footItem(p, name) {
  const cell = p.locator(`.rail .foot [data-item='${name}']`);
  if (!(await cell.count())) {
    await p.locator(".rail .foot button.more").click();
    await pause(p, 300);
  }
  await p.locator(`:is(.rail .foot, .moremenu) [data-item='${name}']`).first().click();
}

/**
 * The controls a page offers its views by, found by their role. Each tab of a tab row
 * (role tab: ui/Tabs.svelte on Mastery, Sets, Arcanes and Planner, Builds' row of builds once an
 * item is picked) is a view. A radio group (ui/Seg.svelte) is a view switch only when its options
 * are one of VIEW_SWITCHES (a list page's Cards and Table, Settings' General and Notifications);
 * every other radio group is a filter or a kept choice (squad, span, rank by…) and is left as it is.
 */
const VIEW_ROLES = [
  { group: "tablist", option: "tab", chosen: "aria-selected" },
  { group: "radiogroup", option: "radio", chosen: "aria-checked", switches: true },
];
/** The radio groups that switch a view, by their options' names, in order. */
const VIEW_SWITCHES = [["Cards", "Table"], ["General", "Notifications"]];
/** The views opened by their tab or switch, by page (one count for every window size and walk). */
const viewsOpened = new Map();
/** The views that couldn't be opened, by window size, page and view, and why: not counted as opened. */
const viewsMissed = [];
/** The walk under way: its name, and the pages and views it opened and couldn't, held against the list at its end (walkEnds). */
let walking = { name: "", pages: new Set(), views: new Set(), missed: new Set() };
/** Pages and views a walk opened that the list (scripts/sweep-views.mjs) lacks. */
const viewsUnlisted = new Set();
/** Each walk's count of the pages and views it opened, for the summary. */
const walkLines = [];
/** The time spent opening those views and looking at them (ms), for the run's cost. */
let viewsTime = 0;
/** Notes a view that couldn't be opened, printed at once so a run that stops later keeps it. */
function viewMissed(size, page, view, why) {
  viewsMissed.push({ size: `${size.w}×${size.h}`, page, view, why });
  walking.missed.add(view);
  console.log(`VIEW NOT OPENED ${size.w}×${size.h} ${view}: ${why}`);
}
/** Holds the walk that ends against the list of every page and view: one it neither opened nor named is noted as not opened. */
function walkEnds(size) {
  const { lost, unlisted, line } = walkCheck(walking);
  for (const name of lost) {
    const page = name.split(": ")[0];
    const why = name === page ? "it isn't in the sidebar" : walking.pages.has(page) || page in PANEL_VIEWS ? "the page didn't offer it" : "its page wasn't opened";
    viewMissed(size, page, name, why);
  }
  for (const name of unlisted) {
    viewsUnlisted.add(name);
    console.log(`VIEW NOT LISTED ${walking.name} ${name}: add it to scripts/sweep-views.mjs`);
  }
  walkLines.push(`${walking.name}: ${line}`);
  console.log(`  ${line}`);
}
/** The views that showed a page's own error ("This page hit an error", App.svelte's `.pagefail`). */
const pageFailed = [];
/** Whether the window shows a page's error now, in place of the page or view. */
const failsNow = async (p) => (await p.locator(".pagefail").filter({ visible: true }).count()) > 0;
/** Notes the view, and prints it at once, when the window shows a page's error after its look. */
async function pageFails(p, size, view) {
  if (!(await failsNow(p))) return;
  pageFailed.push({ size: `${size.w}×${size.h}`, view });
  console.log(`PAGE ERROR ${size.w}×${size.h} ${view}: the page shows "This page hit an error"`);
}

/** The rows of views drawn only by a view this sweep opened and not opened by it: named in the summary. */
const viewsNotFollowed = new Set();
/**
 * Runs in the page: the rows of views drawn now in `within` (a tab row, or a radio group whose
 * options are a pair of VIEW_SWITCHES) that aren't marked as the starting view's, nor as opened
 * under a tab (`data-sweep-seen`), by name; with `mark`, marks them as the starting view's. The
 * row being opened is left out.
 */
function newViewRows({ within, switches, mark }) {
  const text = (e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === "visible";
  const rows = [];
  for (const row of document.querySelectorAll(`${within} [role=tablist], ${within} [role=radiogroup]`)) {
    if (row.hasAttribute("data-sweep-row") || row.hasAttribute("data-sweep-seen") || !shown(row)) continue;
    const names = [...row.querySelectorAll("[role=tab], [role=radio]")].map((o) => (!text(o) && o.getAttribute("aria-label")) || text(o));
    const isSwitch = row.getAttribute("role") === "radiogroup";
    if (isSwitch && !switches.some((s) => s.length === names.length && s.every((x, i) => x === names[i]))) continue;
    if (row.hasAttribute("data-sweep-start")) continue;
    if (mark) row.setAttribute("data-sweep-start", "");
    rows.push(row.getAttribute("aria-label") || names.join("/"));
  }
  return rows;
}

/**
 * Runs in the page: each option of a group, by a name that tells it from the others, and whether
 * it is the one chosen. The name is its own label: its aria-label for an icon-only option, else
 * the text of its first part that is not hidden from a screen reader (a tab's label without its
 * count, a build's name without what it still needs), else its whole text, else its title; and failing
 * all of these, its place in the named row ("Latron's builds, 2 of 5").
 */
function optionsOf(group, { option, chosen }) {
  const els = [...group.querySelectorAll(`[role=${option}]`)];
  const text = (e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
  return els.map((e, i) => {
    const part = [...e.children].find((c) => c.getAttribute("aria-hidden") !== "true" && text(c));
    const name = (!text(e) && e.getAttribute("aria-label")) || text(part) || text(e) || e.getAttribute("aria-label") || (e.getAttribute("title") ?? "").slice(0, 40);
    return { name: name || `${group.getAttribute("aria-label") || "unnamed row"}, ${i + 1} of ${els.length}`, on: e.getAttribute(chosen) === "true" };
  });
}

/**
 * Opens each view the shown page (or the sheet, `within`) offers by a tab or a view switch
 * (VIEW_ROLES), other than the one it starts on, and looks at it as at a page, named
 * "<page>: <view>". A view counts as opened once its option shows as chosen and, after the page
 * has had its time to draw, no page error shows in its place; then the starting option is picked
 * again, so the rest of the walk sees the page as before (a list page's layout is kept per page in
 * localStorage, `orbiter-layout-<id>`). A view that doesn't come is listed by page and view. Under
 * a view opened by its tab, each view switch drawn there (the starting view's own too: under
 * another tab it lists other rows, as on Sets) is opened in turn, its views named
 * "<page>: <tab>: <view>" (Sets: Almost complete: Table). Two levels only: a row drawn by a view
 * opened by a switch, or a tab row drawn under a tab, isn't opened, and is named in the summary.
 */
async function pageViews(p, size, page, look, within = ".pane.shown") {
  const began = Date.now();
  const rows = { within, switches: VIEW_SWITCHES };
  try {
    await p.evaluate(newViewRows, { ...rows, mark: true });
    for (const role of VIEW_ROLES) {
      const groups = p.locator(`${within} [role=${role.group}]`);
      for (let g = 0, n = await groups.count(); g < n; g++) await openRow(p, size, { page, prefix: page, look, group: groups.nth(g), role, rows, depth: 0 });
    }
  } finally {
    await p.locator("[data-sweep-start], [data-sweep-seen], [data-sweep-inner]").evaluateAll((els) => els.forEach((e) => ["data-sweep-start", "data-sweep-seen", "data-sweep-inner"].forEach((a) => e.removeAttribute(a)))).catch(() => {});
    viewsTime += Date.now() - began;
  }
}

/**
 * Opens each option of one row of views (`group`, of `role`) other than its starting one, as
 * pageViews says. `prefix` begins its views' names ("Sets", or "Sets: Almost complete" under a
 * tab); `depth` is 0 for the page's own rows, 1 for a switch under a tab. The row is marked while
 * its views are opened (`data-sweep-row`, by depth): the rows drawn can change with the view.
 */
async function openRow(p, size, { page, prefix, look, group, role, rows, depth }) {
  const named = await group.evaluate(optionsOf, role);
  if (role.switches && !VIEW_SWITCHES.some((s) => s.length === named.length && s.every((x, i) => x === named[i].name))) return;
  const row = (await group.getAttribute("aria-label")) ?? named.map((o) => o.name).join("/");
  if (!(await group.isVisible())) {
    viewMissed(size, page, `${prefix}: its row ${row}`, "isn't drawn");
    return;
  }
  await group.evaluate((e, d) => e.setAttribute("data-sweep-row", String(d)), depth);
  const options = p.locator(`[data-sweep-row='${depth}'] [role=${role.option}]`);
  const start = named.findIndex((o) => o.on);
  // Picks one option and waits for it to show as chosen (Tabs.svelte and Seg.svelte change the view a frame later).
  const pick = async (i) => {
    await options.nth(i).click({ timeout: 30000 });
    for (let t = 0; t < 100; t++) {
      if ((await options.nth(i).getAttribute(role.chosen)) === "true") {
        await drawn(p);
        return true;
      }
      await pause(p, 100);
    }
    return false;
  };
  for (const [i, o] of named.entries()) {
    if (i === start) continue;
    const view = `${prefix}: ${o.name}`;
    if (!(await pick(i).catch(() => false))) {
      viewMissed(size, page, view, "didn't show as chosen after its click");
      continue;
    }
    await pause(p, 2500);
    // Drawn, or the page's error in its place (which the look lists as a finding of its own too).
    if (await failsNow(p)) viewMissed(size, page, view, "shows the page's error instead");
    else {
      viewsOpened.set(page, (viewsOpened.get(page) ?? 0) + 1);
      walking.views.add(view);
    }
    await look(p, size, view);
    // Under a tab: each view switch drawn there, the starting view's own included, opened in turn.
    if (depth === 0 && !role.switches) {
      const radio = VIEW_ROLES.find((r) => r.switches);
      const switches = p.locator(`${rows.within} [role=${radio.group}]:not([data-sweep-row])`);
      const inner = [];
      for (let j = 0, n = await switches.count(); j < n; j++) {
        if (!(await switches.nth(j).isVisible())) continue;
        await switches.nth(j).evaluate((e, j) => e.setAttribute("data-sweep-inner", String(j)), j);
        inner.push(j);
      }
      for (const j of inner) {
        const sw = p.locator(`[data-sweep-inner='${j}']`);
        // A filter's radio group is left as it is (openRow passes it over).
        await openRow(p, size, { page, prefix: view, look, group: sw, role: radio, rows, depth: 1 });
        await sw.evaluate((e) => e.setAttribute("data-sweep-seen", "")).catch(() => {});
      }
      await p.locator("[data-sweep-inner]").evaluateAll((els) => els.forEach((e) => e.removeAttribute("data-sweep-inner")));
    }
    // A row of views this view draws, which the walk doesn't open.
    for (const r of await p.evaluate(newViewRows, { ...rows, mark: false })) viewsNotFollowed.add(`${view} (${r})`);
    await p.locator("[data-sweep-seen]").evaluateAll((els) => els.forEach((e) => e.removeAttribute("data-sweep-seen")));
  }
  if (start >= 0 && named.length > 1) {
    if (!(await pick(start).catch(() => false))) viewMissed(size, page, `${prefix}: ${named[start].name}`, "didn't show as chosen when picked again, so the rest of the walk may see another view");
    await pause(p, 1500);
  }
  await p.locator(`[data-sweep-row='${depth}']`).evaluateAll((els) => els.forEach((e) => e.removeAttribute("data-sweep-row")));
}
/** The summary of the views opened by their tab or switch, of the ones that didn't open, and of page errors. */
function tellViews() {
  const by = [...viewsOpened].map(([page, n]) => `${page} ${n}`).join(", ");
  const pages = [...new Set(viewsMissed.map((m) => m.page))];
  console.log(`${[...viewsOpened.values()].reduce((a, b) => a + b, 0)} views opened by their tab or switch (${by || "none"}), ${viewsMissed.length} not opened${pages.length ? ` (on ${pages.join(", ")})` : ""}, ${Math.round(viewsTime / 1000)} s spent on them`);
  for (const l of walkLines) console.log(`opened at ${l}`);
  console.log(notSweptLine());
  console.log(`${viewsUnlisted.size} pages or views opened that scripts/sweep-views.mjs doesn't list${viewsUnlisted.size ? `: ${[...viewsUnlisted].join(", ")}` : ""}`);
  console.log(`${viewsNotFollowed.size} rows of views drawn by an opened view, not opened (two levels only)${viewsNotFollowed.size ? `: ${[...viewsNotFollowed].join(", ")}` : ""}`);
  console.log(`${pageFailed.length} views showing a page's error`);
}

/** What the setup's stops found (setupStops): a step not drawn as it should be, or focus going wrong in it. */
const setupFindings = [];
/** Which of the setup and What's New the window draws on top, at each size. */
const setupNotes = [];
const SETUP = '.dialog[aria-labelledby="setup-title"]';

/** Lists the setup's findings, once: at the end of the run, or where it stopped on an error. */
let setupTold = false;
function tellSetup() {
  if (setupTold) return;
  setupTold = true;
  for (const f of setupFindings) console.log(`SETUP ${f}`);
  for (const n of setupNotes) console.log(`setup and What's New: ${n}`);
  console.log(`${setupFindings.length} setup findings`);
}

/** Runs in the page: the setup dialog's kicker and step title, and its five automatic switches as on or off. */
function setupNow(sel) {
  const d = document.querySelector(sel);
  if (!d) return null;
  const sw = [...d.querySelectorAll("[data-switch^='setup.auto-'], [data-switch='setup.hide-last-copies']")].map((l) => `${l.getAttribute("data-switch")}=${l.querySelector("input")?.checked ? "on" : "off"}`);
  return { kicker: d.querySelector(".kicker")?.textContent?.trim() ?? "", title: d.querySelector("#setup-title")?.textContent?.trim() ?? "", text: d.textContent ?? "", sw };
}

/**
 * The sign-in step with the keyboard: Tab from the dialog round and back, each stop inside the
 * dialog (the trap), drawn with a focus ring, and the form's order email, password, Sign in, the token's link.
 * Findings go with the keyboard's (KEYBOARD lines).
 */
async function setupFocus(p, size, view) {
  await p.locator(SETUP).focus();
  const stops = [];
  for (let i = 0; i < 30; i++) {
    await p.keyboard.press("Tab");
    const at = await p.evaluate((sel) => {
      const el = document.activeElement;
      if (!el || el === document.body) return { none: true };
      const cs = getComputedStyle(el);
      const ring = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== "none";
      const what = el.getAttribute("aria-label") || el.getAttribute("role") || "";
      return { inside: !!el.closest(sel), tag: `${el.tagName.toLowerCase()}${el.getAttribute("type") ? `[type=${el.getAttribute("type")}]` : ""}${what ? ` "${what}"` : ""} ${(el.textContent ?? "").trim().slice(0, 30)}`.trim(), kind: el.matches("[data-field='setup.sign-in-how']") ? "token" : el.matches("input[type=email]") ? "email" : el.matches("input[type=password]") ? "password" : el.matches("button.stamp") && /Sign in/.test(el.textContent ?? "") ? "signin" : "", visible: el.matches(":focus-visible"), ring };
    }, SETUP);
    if (at.none) {
      keyFindings.push({ size: `${size.w}×${size.h}`, view, element: "the setup dialog", reason: "focus went to the page's body" });
      break;
    }
    if (!at.inside) keyFindings.push({ size: `${size.w}×${size.h}`, view, element: at.tag, reason: "focus left the setup dialog (the trap)" });
    else if (!at.visible || !at.ring) keyFindings.push({ size: `${size.w}×${size.h}`, view, element: at.tag, reason: "focused with no focus ring drawn" });
    if (stops.length && stops[0].tag === at.tag) break;
    stops.push(at);
  }
  const order = stops.map((x) => x.kind).filter(Boolean);
  // Sign in waits, disabled, until both fields hold something (nothing is typed here): then it is
  // no Tab stop, and the order is email, password, the token's link.
  const signIn = p.locator(`${SETUP} button.stamp`, { hasText: "Sign in" }).first();
  const waits = (await signIn.count()) && (await signIn.isDisabled());
  if (!(await signIn.count())) setupFindings.push(`${size.w}×${size.h} ${view}: no Sign in button`);
  const want = waits ? ["email", "password", "token"] : ["email", "password", "signin", "token"];
  const firsts = want.map((k) => order.indexOf(k));
  if (firsts.some((i) => i < 0) || firsts.some((i, k) => k && i < firsts[k - 1])) setupFindings.push(`${size.w}×${size.h} ${view}: Tab order through the form is ${order.join(" → ") || "nothing"}, not ${want.join(" → ")}`);
  return stops.length;
}

/**
 * The setup (SetupWizard.svelte), in a new install's state: the first start's question as step 1,
 * the four steps, the sign-in step signed out and still looking, What's New held until it closes, a run again
 * from Settings with automatic actions on and Use defaults on step 3, and Esc. `keys` adds the
 * sign-in step's own focus walk (the clipping walk at every size does it; the keyboard walk's
 * `look` already tabs through each view).
 */
async function setupStops(size, lookAt, keys) {
  const at = `${size.w}×${size.h}`;
  // With --out, each of the setup's views is also kept on its own (the contact sheet has them small).
  let shot = 0;
  const look = async (p, size, view) => {
    console.log(`  ${view}`);
    await lookAt(p, size, view);
    if (out && keys) {
      mkdirSync(out, { recursive: true });
      await p.screenshot({ path: join(out, `setup-${size.w}x${size.h}-${String(++shot).padStart(2, "0")}-${view.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}.png`) });
    }
  };
  const step = async (p, title, kicker) => {
    if (process.env.SWEEP_TRACE) console.log(`    setup: reading ${title}`);
    const s = await p.evaluate(setupNow, SETUP);
    if (!s) setupFindings.push(`${at} ${title}: the setup isn't open`);
    else {
      if (s.title !== title) setupFindings.push(`${at} ${title}: the step shown is "${s.title}"`);
      if (kicker && !s.kicker.includes(kicker)) setupFindings.push(`${at} ${title}: the kicker reads "${s.kicker}", not "${kicker}"`);
    }
    return s;
  };
  const next = async (p) => {
    await p.locator(`${SETUP} [data-field="setup.next"]`).click();
    await pause(p, 700);
  };
  // 1. A new install's first start, signed out: the question, then steps 2 to 4.
  const firstStart = { firstRun: true, setup: { fresh: true, signedOut: true } };
  let p = await open(size, firstStart);
  const kicker = (await p.locator(".kicker").first().textContent({ timeout: 2000 }).catch(() => ""))?.trim() ?? "";
  if (!kicker.includes("First start · Step 1 of 4")) setupFindings.push(`${at} Setup 1 of 4, the question: its kicker reads "${kicker}"`);
  await look(p, size, "Setup 1 of 4: the first start's question");
  // The keyboard walk reads each focused element's accessible name over the DevTools protocol,
  // which leaves the page's accessibility tree on; Chromium's renderer then crashes ("Page
  // crashed", no memory limit reached) as the question closes and the setup opens over it. The
  // rest goes on in a fresh page, the question not tabbed through. The clipping walk keeps the one
  // page, so the question's answer leading into step 2 is still checked there. (`keys` is true on
  // the clipping walk, whose look doesn't tab.)
  if (!keys) {
    await p.close();
    p = await open(size, firstStart);
  }
  const trace = (w) => process.env.SWEEP_TRACE && console.log(`    setup: ${w}`);
  trace("click Not now");
  await p.getByRole("button", { name: /not now/i }).first().click();
  trace("clicked");
  // The form is drawn once the account has answered, which takes a while on a busy computer.
  await opens(p, `${SETUP} input[type=email]`);
  await pause(p, 700);
  trace("the form");
  const market = await step(p, "warframe.market", "First start · Step 2 of 4");
  if (market && !/Email/.test(await p.locator(SETUP).innerHTML())) setupFindings.push(`${at} Setup 2 of 4: no sign-in form while signed out`);
  await look(p, size, "Setup 2 of 4: warframe.market, signed out");
  if (keys) await setupFocus(p, size, "Setup 2 of 4: warframe.market, signed out");
  await next(p);
  const auto = await step(p, "Automatic actions", "First start · Step 3 of 4");
  if (auto && (auto.sw.length || !/Once you're signed in to warframe\.market/.test(auto.text))) setupFindings.push(`${at} Setup 3 of 4, signed out: the switches are ${auto.sw.join(", ") || "none"}, not one line in their place`);
  await look(p, size, "Setup 3 of 4: automatic actions, signed out");
  await next(p);
  await step(p, "Basics", "First start · Step 4 of 4");
  await look(p, size, "Setup 4 of 4: basics");
  await next(p);
  if (await p.locator(SETUP).count()) setupFindings.push(`${at} Setup: Done didn't close it`);
  await p.close();
  // 2. Step 1 on its own (the question answered before), and step 2 while the account is still being looked for.
  const q = await open(size, { setup: { fresh: true, hangMarket: true } });
  await step(q, "Game access", "First start · Step 1 of 4");
  await look(q, size, "Setup 1 of 4: game access");
  await next(q);
  const looking = await step(q, "warframe.market");
  if (looking && !/Looking for a sign-in kept from before/.test(looking.text)) setupFindings.push(`${at} Setup 2 of 4: not "Looking for a sign-in kept from before…" while the account hasn't answered`);
  await look(q, size, "Setup 2 of 4: looking for a sign-in");
  // A sign-in may still be there: step 3 offers its switches, all off.
  await next(q);
  const offered = await step(q, "Automatic actions", "First start · Step 3 of 4");
  if (offered && (offered.sw.length !== 5 || offered.sw.some((x) => x.endsWith("=on")))) setupFindings.push(`${at} Setup 3 of 4: the switches are ${offered.sw.join(", ") || "none"}, not five off`);
  await look(q, size, "Setup 3 of 4: automatic actions");
  // Esc closes it, and nothing stays focused outside it.
  await q.keyboard.press("Escape");
  await pause(q, 700);
  if (await q.locator(SETUP).count()) setupFindings.push(`${at} Setup: Esc didn't close it`);
  await q.close();
  // 3. What's New not seen yet, on a new install's start: held while the setup is open, and opened
  // once it closes (newsOnce.svelte.ts's `held`).
  const NEWS_UP = "[role=dialog][aria-labelledby='upd-title'][aria-modal='true']";
  const n = await open(size, { setup: { fresh: true, news: true } });
  await pause(n, 1000);
  const top = await n.evaluate(({ sel, news }) => {
    const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return { setupUp: !!document.querySelector(sel), newsUp: !!document.querySelector(news), top: el?.closest(sel) ? "the setup" : el?.closest(news) ? "What's New" : "neither" };
  }, { sel: SETUP, news: NEWS_UP });
  setupNotes.push(`${at}: setup ${top.setupUp ? "open" : "not open"}, What's New ${top.newsUp ? "open" : "not open"}, on top: ${top.top}`);
  if (!top.setupUp) setupFindings.push(`${at} Setup with What's New: the setup isn't open`);
  if (top.newsUp) setupFindings.push(`${at} Setup with What's New: What's New is open under the setup, not held until it closes`);
  // The keyboard: Tab stays in the setup, with nothing under it holding the focus.
  if (keys && top.setupUp) {
    for (let i = 0; i < 4; i++) {
      await n.keyboard.press("Tab");
      const where = await n.evaluate((sel) => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        return el.closest(sel) ? "" : `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className ? `.${el.className.split(/\s+/).filter((c) => c && !c.startsWith("svelte-")).slice(0, 2).join(".")}` : ""} in ${el.closest('[aria-modal="true"]')?.getAttribute("aria-label") ?? "the page"}`;
      }, SETUP);
      if (where) {
        keyFindings.push({ size: at, view: "Setup with What's New held", element: where, reason: "focus is outside the setup, drawn on top" });
        break;
      }
    }
    await n.evaluate(() => document.activeElement?.blur?.());
  }
  await look(n, size, "Setup with What's New held");
  // Esc closes the setup: What's New opens then, once.
  await n.keyboard.press("Escape");
  await pause(n, 1500);
  const after = await n.evaluate(({ sel, news }) => ({ setupUp: !!document.querySelector(sel), newsUp: !!document.querySelector(news) }), { sel: SETUP, news: NEWS_UP });
  setupNotes.push(`${at}: after Esc, setup ${after.setupUp ? "open" : "not open"}, What's New ${after.newsUp ? "open" : "not open"}`);
  if (after.setupUp) setupFindings.push(`${at} Setup with What's New: Esc didn't close the setup`);
  else if (!after.newsUp) setupFindings.push(`${at} Setup with What's New: What's New didn't open once the setup closed`);
  else await look(n, size, "What's New once the setup closed");
  await n.close();
  // 4. Run again from Settings, two automatic actions on: Use defaults on step 3 switches them off and says so.
  const r = await open(size, { setup: { autoOn: true } });
  await footItem(r, "Settings");
  await pause(r, 1200);
  const again = r.locator('[data-field="settings.setup-again"]');
  await again.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  await again.click();
  await pause(r, 1200);
  await step(r, "Game access", "Setup · Step 1 of 4");
  await look(r, size, "Setup again from Settings: game access");
  await next(r);
  await next(r);
  const before = await step(r, "Automatic actions", "Setup · Step 3 of 4");
  if (before && !before.sw.some((x) => x.endsWith("=on"))) setupFindings.push(`${at} Setup again: no automatic action shows on before Use defaults (${before.sw.join(", ")})`);
  // The pop-ups, hidden for the other views, shown for this one.
  await r.evaluate(() => document.querySelectorAll("style").forEach((st) => { if (st.textContent?.includes(".toasts { display: none")) st.textContent = st.textContent.replace(".toasts { display: none !important; }", ""); }));
  await r.locator(`${SETUP} [data-field="setup.defaults"]`).click();
  await pause(r, 1500);
  const toast = (await r.locator(".toasts").textContent().catch(() => "")) ?? "";
  if (!/Automatic actions? switched off/.test(toast)) setupFindings.push(`${at} Setup again: Use defaults on step 3 switched actions off and no notice popped up ("${toast.trim().slice(0, 80)}")`);
  await look(r, size, "Setup again: Use defaults switched actions off");
  await r.locator(`${SETUP} [data-field="setup.close"]`).click();
  await pause(r, 700);
  if (await r.locator(SETUP).count()) setupFindings.push(`${at} Setup: Close didn't close it`);
  await r.close();
}

/**
 * Opens the Guide the way a player does (it has no row in the sidebar): Help at the sidebar's foot,
 * in More's menu where the sidebar is folded. False, and listed as not opened, if it doesn't come.
 */
async function openGuide(p, size) {
  const missed = (why) => (viewMissed(size, "Guide", "Guide", why), false);
  const pressed = await footItem(p, "Help").then(() => true, () => false);
  if (!pressed) return missed("the sidebar's foot offers no Help");
  if (!(await pageCame(p, size, "Guide"))) return false;
  const title = (await p.locator(".pane.shown h1").first().textContent({ timeout: 1000 }).catch(() => null))?.trim();
  return title === "Guide" ? true : missed(`Help shows "${title ?? "no heading"}" instead`);
}

/**
 * The demo's items the listing form and the item sheet are opened for, by name. Named, not taken
 * from the top of the list: the list's order and how soon a dialog comes depend on the computer,
 * and another item asks for other pictures.
 */
const LISTED_ITEM = "Lavos Prime Chassis Blueprint";
const SHEET_ITEM = "Computer Cop";

/**
 * Narrows Inventory to `name` with its filter box (`find`), so the item is drawn wherever the list's
 * order would have it, and presses what `selector` finds for it, if it comes.
 */
async function openOnly(p, find, name, selector, press) {
  await find.fill(name);
  const it = p.locator(`.pane.shown ${selector}`).first();
  if (await it.waitFor({ state: "attached", timeout: READY_MS }).then(() => true, () => false)) {
    await pause(p, 800);
    await press(it);
  }
}

/** Every view of the demo at one size, `look` called on each. Settings is one view per section
 *  (scrolled into view), or one view when `settingsOnce` (the keyboard walk: its Tab order is the
 *  same whichever section is in view). */
async function walk(size, lookAt, { settingsOnce = false, widePictures = true } = {}) {
  // Each view looked at is also read for the window's line that something went wrong, and for a
  // page's own error ("This page hit an error"), once its look is done: what the look itself raised
  // is read too, the last view of each page's included.
  const look = async (p, size, view) => {
    await lookAt(p, size, view);
    await lineShows(p, size, view);
    await pageFails(p, size, view);
  };
  if (setupOnly) return setupStops(size, look, lookAt === check);
  walking = { name: `${size.w}×${size.h}${lookAt === tabThrough ? ", keyboard" : ""}`, pages: new Set(), views: new Set(), missed: new Set() };
  const p = await open(size);
  const labels = await p.locator("button.nav").evaluateAll((els) => els.map((e) => e.querySelector(".lbl")?.textContent?.trim() ?? ""));
  for (const label of labels.filter(Boolean)) {
    if (!(await goTo(p, size, label))) continue;
    walking.pages.add(label);
    await look(p, size, label);
    await pageViews(p, size, label, look);
  }
  if (await openGuide(p, size)) {
    walking.pages.add("Guide");
    await look(p, size, "Guide");
    await pageViews(p, size, "Guide", look);
  }
  // Back to the last page of the sidebar, so what opens next is drawn over a page as before.
  await goTo(p, size, labels.filter(Boolean).at(-1));
  // The folded sidebar's More menu, open (drawn over the page: nothing in it may be cut off). The
  // full sidebar shows every button in its foot and has no More.
  const more = p.locator(".rail .foot button.more");
  if (await more.count()) {
    await more.click();
    await pause(p, 400);
    await look(p, size, "More menu");
    await p.keyboard.press("Escape");
    await pause(p, 300);
  }
  // Settings, each section scrolled into view.
  await footItem(p, "Settings");
  if (!(await opens(p, OPEN_SHEET))) viewMissed(size, "Settings", "Settings", "its panel didn't open");
  await pause(p, 1200);
  if (settingsOnce) await look(p, size, "Settings");
  else {
    const sections = await p.locator(`${OPEN_SHEET} .body > *`).count();
    for (let i = 0; i < sections; i++) {
      const s = p.locator(`${OPEN_SHEET} .body > *`).nth(i);
      await s.evaluate((e) => e.scrollIntoView({ block: "start" }));
      await pause(p, 300);
      const name = (await s.locator("h3").first().textContent({ timeout: 1000 }).catch(() => null))?.trim() || (await s.getAttribute("id"))?.replace(/^settings-/, "") || `part ${i + 1}`;
      await look(p, size, `Settings: ${name}`);
    }
  }
  // Settings' other part, behind its General and Notifications switch, from its top.
  await p.locator(`${OPEN_SHEET} .body`).evaluate((e) => e.scrollTo(0, 0)).catch(() => {});
  await pageViews(p, size, "Settings", look, OPEN_SHEET);
  walkEnds(size);
  await p.keyboard.press("Escape");
  await pause(p, 600);
  // Notifications.
  await p.locator("button[data-card='notices']").click();
  if (!(await opens(p, OPEN_SHEET))) viewMissed(size, "Notifications", "Notifications", "its panel didn't open");
  await pause(p, 1200);
  await look(p, size, "Notifications");
  await p.keyboard.press("Escape");
  await pause(p, 600);
  // The listing form and an item's sheet, each of an item named above (LISTED_ITEM, SHEET_ITEM).
  await goTo(p, size, "Inventory");
  const find = p.locator(".pane.shown input[type=search]").first();
  // Shown on hover: pressed as a keyboard user would.
  await openOnly(p, find, LISTED_ITEM, `button.list[aria-label$=": ${LISTED_ITEM}"]`, (b) => b.evaluate((e) => e.click()));
  if (await opens(p, `${OPEN_DIALOG} input`)) {
    await pause(p, 1500);
    await look(p, size, "Listing form");
  } else viewMissed(size, "Inventory", "Listing form", `no list button for ${LISTED_ITEM} opened one`);
  await p.keyboard.press("Escape");
  await pause(p, 400);
  await openOnly(p, find, SHEET_ITEM, `article.card[aria-label="${SHEET_ITEM}: details"]`, (c) => c.click());
  if (await opens(p, OPEN_SHEET)) {
    await pause(p, 1500);
    await look(p, size, "Item sheet");
  } else viewMissed(size, "Inventory", "Item sheet", `no card for ${SHEET_ITEM} opened one`);
  await p.keyboard.press("Escape");
  await pause(p, 400);
  await find.fill("");
  // The buy order form, from Browse market's first Buy order (the order book isn't read: every
  // request to warframe.market is stopped, so the form says so and leaves the price to you).
  await goTo(p, size, "Browse market");
  const buy = p.locator(".pane.shown button", { hasText: /^Buy order$/ }).first();
  if (await buy.count()) {
    await buy.evaluate((b) => b.click());
    if (await opens(p, OPEN_DIALOG)) {
      await pause(p, 1500);
      await look(p, size, "Buy dialog");
    } else viewMissed(size, "Browse market", "Buy dialog", "Buy order didn't open it");
    await p.keyboard.press("Escape");
    await pause(p, 400);
  } else viewMissed(size, "Browse market", "Buy dialog", "no Buy order button on Browse market");
  // The help itself, open over Orders and Sell spares: its first "?" on each.
  for (const label of ["Orders", "Sell spares"]) {
    await goTo(p, size, label);
    const mark = p.locator(".pane.shown [data-help]").first();
    if (!(await mark.count())) {
      viewMissed(size, label, `Help over ${label}`, `no "?" on ${label}`);
      continue;
    }
    await mark.evaluate((b) => b.click());
    if (await opens(p, OPEN_DIALOG)) {
      await pause(p, 800);
      await look(p, size, `Help over ${label}`);
    } else viewMissed(size, label, `Help over ${label}`, 'its "?" didn\'t open the help');
    await p.keyboard.press("Escape");
    await pause(p, 400);
  }
  await p.close();
  // The first-run question, and TennoScope's setup steps before anything is read.
  const first = await open(size, { firstRun: true });
  await look(first, size, "First run");
  await first.close();
  const setup = await open(size, { noInventory: true });
  await look(setup, size, "TennoScope setup");
  await setup.close();
  // The setup's four steps (a new install's), What's New with them, and a run again from Settings.
  await setupStops(size, look, lookAt === check);
  // Current fissure with the reward screen's cards not read: its band of figures (not on the
  // keyboard walk, whose Tab order there is Current fissure's own).
  if (widePictures) {
    const unread = await open(size, { cardsUnread: true });
    if (await goTo(unread, size, "Current fissure")) await look(unread, size, "Current fissure, cards not read");
    await unread.close();
  }
  // Current fissure's reward cards with wide pictures (the Forma Blueprint's among them): a
  // picture well that squeezes or stretches its picture shows here first.
  if (widePictures) {
    const wide = await open(size, { widePictures: true });
    await goTo(wide, size, "Current fissure");
    // The cards in view and their pictures loaded (they load lazily).
    await wide.locator(".rc").first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await wide.waitForFunction(() => [...document.querySelectorAll(".rc .art img")].every((i) => i.complete), null, { timeout: 15000 }).catch(() => {});
    const reached = await wide.evaluate(() => {
      const card = [...document.querySelectorAll(".rc")].find((c) => /: Forma Blueprint(,|$)/.test(c.getAttribute("aria-label") ?? ""));
      const img = card?.querySelector(".art img");
      return !!img && img.complete && img.naturalWidth > img.naturalHeight;
    });
    if (!reached) wideMissed.push(`${size.w}×${size.h}`);
    await look(wide, size, "Current fissure, wide pictures");
    await wide.close();
  }
}

try {
  const { chromium } = await import("playwright");
  if (await answers()) throw new Error(`something already answers at ${url}: stop it or pick another --port`);
  server = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--port", port, "--strictPort"], {
    cwd: root,
    env: { ...process.env, MYORBITER_DEMO: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  // What the server says goes on with paths hidden.
  relay(server.stderr, process.stderr);
  let ended = false;
  server.on("exit", () => (ended = true));
  for (let i = 0; !(await answers()); i++) {
    if (ended) throw new Error("the demo dev server stopped before it answered");
    if (i >= 120) throw new Error(`the demo dev server didn't answer at ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  if (ended || !(await isDemo())) throw new Error(`the server at ${url} isn't the demo one`);
  try {
    browser = await chromium.launch({ args: LAUNCH_ARGS });
  } catch (e) {
    throw new Error(`Playwright's Chromium didn't start (${String(e).split("\n")[0]}). Install it with: npx playwright install chromium`);
  }
  if (out) work = mkdtempSync(join(tmpdir(), "myorbiter-sweep-"));
  console.log(cacheStartLine());
  for (const size of SIZES) {
    console.log(`${size.w}×${size.h}`);
    await walk(size, check, { widePictures: !coverageOnly });
  }
  // The keyboard, on its own walk so the clipping checks above see the views as before.
  const keys = !coverageOnly && SIZES.some((s) => s.w === KEYS_SIZE.w && s.h === KEYS_SIZE.h);
  if (keys) {
    console.log(`keyboard, ${KEYS_SIZE.w}×${KEYS_SIZE.h}`);
    await walk(KEYS_SIZE, tabThrough, { settingsOnce: true, widePictures: false });
  }
  // Orders sorted by each column: no table part left moving (motion.ts), the same at rest with reduced motion.
  if (keys && !setupOnly) {
    console.log(`sorting Orders, ${KEYS_SIZE.w}×${KEYS_SIZE.h}`);
    await sortCheck(KEYS_SIZE);
    console.log(`keyboard counts and click targets, ${KEYS_SIZE.w}×${KEYS_SIZE.h}`);
    await keyboardExtras(KEYS_SIZE);
  }
  if (out) {
    mkdirSync(out, { recursive: true });
    for (const size of SIZES) {
      const mine = shots.filter((s) => s.size === size);
      if (!mine.length) continue;
      const sheet = join(out, `sweep-${size.w}x${size.h}.png`);
      const tiles = mine.flatMap((s) => ["-label", s.view, s.png]);
      execFileSync("magick", ["montage", "-background", "#222", "-fill", "#ddd", "-pointsize", "18", ...tiles, "-tile", "4x", "-geometry", `${Math.round(size.w / 3)}x${Math.round(size.h / 3)}+6+6`, sheet], { stdio: ["ignore", "ignore", "pipe"] });
      console.log(hidePaths(sheet));
    }
  }
  const bugs = findings.filter((f) => !f.deliberate && !knownFault("clipped", f));
  // Keyboard findings that are known faults waiting for their fix are passed over (KNOWN_FAULTS).
  const keyBugs = keyFindings.filter((f) => !knownFault("keyboard", f));
  const offLine = lineFindings.filter((l) => !knownOffLine(l));
  const meant = findings.filter((f) => f.deliberate);
  for (const f of bugs) console.log(`CLIPPED ${f.size} ${f.view}: ${f.kind}: ${f.element}${f.by ? ` by ${f.by}` : ""} (${f.detail})`);
  for (const f of meant) console.log(`deliberate ${f.size} ${f.view}: ${f.element} (${f.deliberate})`);
  console.log(`${bugs.length} clipped, ${meant.length} deliberate, ${shots.length || "no"} views saved`);
  // Pictures out of their own shape.
  if (!coverageOnly) {
    for (const f of stretched) console.log(`STRETCHED ${f.size} ${f.view}: ${f.picture}: its own shape ${f.own}, drawn ${f.drawn} (${f.off})`);
    for (const s of wideMissed) console.log(`NOT REACHED ${s}: the reward cards' Forma Blueprint wasn't drawn with a wide picture, so the wells weren't checked with one`);
    console.log(`${stretched.length} pictures out of shape, ${picturesChecked} pictures checked`);
    for (const t of tagFindings) console.log(`TAG ${t.size} ${t.view}: ${t.f}`);
    console.log(`${tagFindings.length} tags without words or unreadable, ${tagsChecked} tags checked`);
    for (const l of offLine) console.log(`OFF LINE ${l.size} ${l.view}: ${l.f}`);
    for (const l of lineFindings.filter(knownOffLine)) console.log(`known off line ${l.size} ${l.view}: ${l.f}`);
    console.log(`${offLine.length} parts off their neighbours' line, ${lineFindings.length - offLine.length} known`);
  }
  if (keys) {
    for (const f of keyBugs) console.log(`KEYBOARD ${f.size} ${f.view}: ${f.element}: ${f.reason}`);
    for (const n of keyNotes) console.log(`keyboard note: ${n}`);
    console.log(`keyboard stops: ${keyStops.join(", ")}`);
    const unique = new Set(keyBugs.map((f) => `${f.element}|${f.reason}`)).size;
    console.log(`${keyBugs.length} keyboard findings (${unique} distinct element and reason)`);
    console.log(`Tab presses to leave: ${keyCounts.join(", ")}`);
    for (const f of countFindings) console.log(`PRESSES ${f}`);
    for (const f of targetFindings) console.log(`TARGET ${f}`);
    console.log(`${countFindings.length} press-count findings, ${targetFindings.length} click targets under 24 px, ${targetsMeasured} measured`);
    for (const f of menuTipFindings) console.log(`MENU TIP ${f}`);
    console.log(`${menuTipFindings.length} focus tips over the More menu`);
    console.log(`Orders' controls by name: ${orderNames.join("; ")}`);
    for (const f of nameFindings) console.log(`NAMES ${f}`);
    console.log(`${nameFindings.length} Orders rows whose controls don't name their item`);
    for (const f of headingFindings) console.log(`HEADINGS ${f}`);
    console.log(`${headingFindings.length} list pages whose headings jump a level, of ${headingPages} read`);
  }
  // The help: every part with its "?", every "?" naming a part the list knows.
  const missingSeen = new Set();
  for (const f of helpMissing) {
    const k = `${f.view}|${f.element}`;
    if (missingSeen.has(k)) continue;
    missingSeen.add(k);
    console.log(`NO HELP ${f.size} ${f.view}: ${f.element}`);
  }
  for (const f of helpUnknown) console.log(`UNKNOWN HELP ${f.size} ${f.view}: "${f.part}" is in no walk-through`);
  for (const [part, view] of [...helpPending].sort()) console.log(`PENDING HELP ${view}: "${part}" opens a page that isn't written`);
  console.log(`${missingSeen.size} parts without a "?", ${helpUnknown.length} unknown, ${helpPending.size} pending, ${helpMarks} "?" seen`);
  // Known faults on `main` passed over, each waiting for its fix (KNOWN_FAULTS).
  for (const f of knownPassed) console.log(`known fault ${f.kind} ${f.size} ${f.view}: ${f.kind === "keyboard" ? `${f.element}: ${f.reason}` : `${f.found}: ${f.element}${f.by ? ` by ${f.by}` : ""}`}`);
  console.log(`${knownPassed.length} known faults passed over, each waiting for its fix`);
  // The window's line that something went wrong: an error outside a page, which a page error above may say more of.
  tellWentWrong();
  tellViews();
  if (keys) {
    for (const f of sortFindings) console.log(`SORT ${f}`);
    console.log(`${sortFindings.length} sort findings, ${sortsTried} sorts on Orders tried both ways of motion`);
  }
  tellSetup();
  for (const [b, view] of switchFindings) console.log(`SWITCH ${view}: ${b}`);
  console.log(`${switchFindings.size} switches without a name of their own, ${switchesSeen} seen`);
  console.log(`${loadsAgain} page loads tried again after a timeout`);
  console.log(requestsLine());
  const cache = cacheEnd();
  for (const l of cache.lines) console.log(l);
  if (cache.failed || worldStateAsked.count || setupFindings.length || sortFindings.length || switchFindings.size || bugs.length || stretched.length || tagFindings.length || offLine.length || wideMissed.length || keyBugs.length || countFindings.length || targetFindings.length || menuTipFindings.length || headingFindings.length || nameFindings.length || missingSeen.size || helpUnknown.length || helpPending.size) process.exitCode = 1;
  if (wentWrong.length || viewsMissed.length || viewsUnlisted.size || pageFailed.length) process.exitCode = 1;
} catch (e) {
  console.error(hidePaths(e instanceof Error ? e.message : e));
  if (wentWrong.length) tellWentWrong();
  tellSetup();
  if (viewsOpened.size || viewsMissed.length || pageFailed.length) tellViews();
  process.exitCode = 2;
} finally {
  await browser?.close();
  cleanUp();
}
