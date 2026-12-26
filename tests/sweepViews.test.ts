// The sweep's list of every page and view a walk has to open (scripts/sweep-views.mjs): what a walk
// that opened fewer, or one the list lacks, comes to; that the list is the app's own; and that the
// sweep waits for a page's code, holds each walk against the list and fails on what it finds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PAGES as APP_PAGES } from "../src/lib/pages";
import { SITES_TAB, TIERS, TIER_NAME } from "../src/lib/core/buildsPage";
import { NOT_SWEPT, PAGES, PAGE_VIEWS, SIZES, VIEWS, notSweptLine, sizesFor, walkCheck } from "../scripts/sweep-views.mjs";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");
const sweep = src("scripts/ui-sweep.mjs");

test("a walk that opened every page and view passes, with its count", () => {
  assert.deepEqual(walkCheck({ pages: PAGES, views: VIEWS, missed: [] }), { lost: [], unlisted: [], line: `${PAGES.length} of ${PAGES.length} pages, ${VIEWS.length} of ${VIEWS.length} views behind a tab or switch` });
});

test("a page still loading when it was looked at: its views are named, not passed over", () => {
  // What the sweep once passed with "0 not opened": Relics, Planner and Mastery looked at before their code came.
  const early = ["Relics", "Planner", "Mastery"];
  const views = VIEWS.filter((v) => !early.some((p) => v.startsWith(`${p}: `)));
  const r = walkCheck({ pages: PAGES, views, missed: [] });
  assert.deepEqual(r.lost, ["Relics: Table", "Planner: Make radiant", "Mastery: Buy with plat", "Mastery: Adversary weapons", "Mastery: Table"]);
  assert.match(r.line, new RegExp(`, ${VIEWS.length - 5} of ${VIEWS.length} views`));
});

test("a walk that opened nothing names every page and view", () => {
  assert.deepEqual(walkCheck({ pages: [], views: [], missed: [] }).lost, [...PAGES, ...VIEWS]);
});

test("one already said not to open isn't named twice, and still isn't counted", () => {
  const r = walkCheck({ pages: PAGES, views: VIEWS.filter((v) => v !== "Sets: Table"), missed: ["Sets: Table"] });
  assert.deepEqual(r.lost, []);
  assert.match(r.line, new RegExp(`, ${VIEWS.length - 1} of ${VIEWS.length} views`));
});

test("a page or view the list lacks is named", () => {
  assert.deepEqual(walkCheck({ pages: [...PAGES, "New page"], views: [...VIEWS, "Sets: New tab"], missed: [] }).unlisted, ["New page", "Sets: New tab"]);
});

const named = (sizes: { w: number; h: number }[]) => sizes.map((s) => `${s.w}x${s.h}`);

test("a run takes every window size, the one asked for, or the help check's two", () => {
  assert.deepEqual(named(sizesFor([])), ["900x500", "1280x800", "1366x768", "1920x1080", "2560x1440"]);
  for (const s of named(SIZES)) assert.deepEqual(named(sizesFor(["--port", "1470", "--only", s])), [s]);
  assert.deepEqual(named(sizesFor(["--coverage"])), ["1280x800", "1920x1080"]);
  assert.deepEqual(named(sizesFor(["--coverage", "--only", "1920x1080"])), ["1920x1080"]);
});

test("a window size the run doesn't know, or none after --only, is an error that names the known ones", () => {
  const all = /900x500, 1280x800, 1366x768, 1920x1080, 2560x1440$/;
  for (const args of [["--only", "1280x801"], ["--only", ""], ["--only"], ["--only", "--port", "1470"]]) assert.throws(() => sizesFor(args), { message: all }, args.join(" "));
  // The help check runs at two of the sizes only.
  assert.throws(() => sizesFor(["--coverage", "--only", "900x500"]), { message: /--coverage: "900x500"\. Known: 1280x800, 1920x1080$/ });
});

test("the sweep itself stops on such a size, before it starts anything", () => {
  for (const args of [["--only", "1280x801"], ["--only", ""], ["--only"], ["--coverage", "--only", "900x500"]]) {
    // A port no server can take, so a sweep that went on would stop on that instead of starting one.
    const r = spawnSync(process.execPath, [join(root, "scripts/ui-sweep.mjs"), "--port", "99999", ...args], { encoding: "utf8", timeout: 60_000 });
    assert.notEqual(r.status, 0, args.join(" "));
    assert.match(r.stderr, /not a window size .*1280x800, /, args.join(" "));
  }
});

test("what the sweep leaves out is named in its summary: Builds' tabs, by the app's own names", () => {
  assert.deepEqual(NOT_SWEPT.map((n) => n.name), [...TIERS.map((t) => TIER_NAME[t]), SITES_TAB].map((t) => `Builds: ${t}`));
  // Not listed as opened too.
  for (const n of NOT_SWEPT) assert.ok(!PAGES.includes(n.name) && !VIEWS.includes(n.name), n.name);
  for (const n of NOT_SWEPT) assert.ok(notSweptLine().includes(n.name), n.name);
  assert.match(notSweptLine(), /^4 pages or views not swept: Builds: New player, /);
  assert.match(sweep, /function tellViews\(\) \{[^]*?console\.log\(notSweptLine\(\)\);[^]*?\n\}/);
});

test("the list is the app's: every page, each tab but the one a page starts on, and every list page's Table", () => {
  assert.deepEqual([...PAGES].sort(), APP_PAGES.map((p) => p.label).sort());
  const file: Record<string, string> = { mission: "InMission", parts: "Parts", market: "Orders", browse: "Market" };
  for (const page of APP_PAGES) {
    const f = `src/lib/tabs/${file[page.id] ?? page.id[0].toUpperCase() + page.id.slice(1)}.svelte`;
    assert.ok(existsSync(join(root, f)), f);
    const text = src(f);
    const tabs = [...text.matchAll(/<Tabs [^]*?options=\{\[([^]*?)\]\}/g)].flatMap((m) => [...m[1].matchAll(/label: "([^"]+)"/g)].slice(1).map((x) => `${page.label}: ${x[1]}`));
    const listed = PAGE_VIEWS[page.label];
    assert.deepEqual(listed.filter((v) => !v.endsWith(": Table")), tabs, page.label);
    assert.equal(listed.includes(`${page.label}: Table`), /<Browse[\s>]/.test(text), `${page.label}: Table`);
  }
});

test("the Guide is opened from the sidebar's Help, and one that doesn't come is named", () => {
  assert.match(sweep, /if \(await openGuide\(p, size\)\) \{\s*walking\.pages\.add\("Guide"\);\s*await look\(p, size, "Guide"\);/);
  assert.match(sweep, /async function openGuide\([^]*?viewMissed\(size, "Guide", "Guide", why\)[^]*?footItem\(p, "Help"\)[^]*?pageCame\(p, size, "Guide"\)/);
  // Help is the foot's name for it, in the app.
  assert.match(src("src/App.svelte"), /\{ label: "Help", icon: "guide"/);
  // Not opened and not already named: the walk's end names it.
  assert.deepEqual(walkCheck({ pages: PAGES.filter((n) => n !== "Guide"), views: VIEWS, missed: [] }).lost, ["Guide"]);
});

test("the listing form and the item sheet are opened for a named item of the demo", () => {
  const demo = src("demo/dev-bundle.json");
  for (const which of ["LISTED_ITEM", "SHEET_ITEM"]) {
    const name = new RegExp(`const ${which} = "([^"]+)";`).exec(sweep)?.[1];
    assert.ok(name && demo.includes(JSON.stringify(name)), which);
  }
  // Not the first of the list that happens to open something.
  assert.doesNotMatch(sweep, /lists\.nth\(i\)|cards\.nth\(i\)/);
});

test("the sweep looks at a page once its code has come, and fails on a view it didn't open or doesn't know", () => {
  assert.match(sweep, /if \(!\(await goTo\(p, size, label\)\)\) continue;\s*walking\.pages\.add\(label\);\s*await look\(p, size, label\);/);
  // Pages are opened through goTo alone, which waits for "Loading…" to go.
  assert.equal(sweep.match(/locator\("button\.nav", \{ hasText/g)?.length, 1);
  assert.match(sweep, /async function goTo\([^]*?!pane\.querySelector\("\.lazyload, \.lazyfail"\)/);
  assert.match(src("src/App.svelte"), /<p class="lazyload register" role="status">Loading…<\/p>/);
  assert.match(sweep, /await pageViews\(p, size, "Settings", look, OPEN_SHEET\);\s*walkEnds\(size\);/);
  assert.match(sweep, /viewsMissed\.length \|\| viewsUnlisted\.size \|\| pageFailed\.length\) process\.exitCode = 1;/);
});
