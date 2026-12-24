// The sweep's list of every page and view a walk has to open (scripts/sweep-views.mjs): what a walk
// that opened fewer, or one the list lacks, comes to; that the list is the app's own; and that the
// sweep waits for a page's code, holds each walk against the list and fails on what it finds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PAGES as APP_PAGES } from "../src/lib/pages";
import { PAGES, PAGE_VIEWS, VIEWS, walkCheck } from "../scripts/sweep-views.mjs";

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

test("the list is the app's: every page, each tab but the one a page starts on, and every list page's Table", () => {
  // The Guide has no row in the sidebar (it opens from the foot).
  const inSidebar = APP_PAGES.filter((p) => p.id !== "guide");
  assert.deepEqual([...PAGES].sort(), inSidebar.map((p) => p.label).sort());
  const file: Record<string, string> = { mission: "InMission", parts: "Parts", market: "Orders", browse: "Market" };
  for (const page of inSidebar) {
    const f = `src/lib/tabs/${file[page.id] ?? page.id[0].toUpperCase() + page.id.slice(1)}.svelte`;
    assert.ok(existsSync(join(root, f)), f);
    const text = src(f);
    const tabs = [...text.matchAll(/<Tabs [^]*?options=\{\[([^]*?)\]\}/g)].flatMap((m) => [...m[1].matchAll(/label: "([^"]+)"/g)].slice(1).map((x) => `${page.label}: ${x[1]}`));
    const listed = PAGE_VIEWS[page.label];
    assert.deepEqual(listed.filter((v) => !v.endsWith(": Table")), tabs, page.label);
    assert.equal(listed.includes(`${page.label}: Table`), /<Browse[\s>]/.test(text), `${page.label}: Table`);
  }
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
