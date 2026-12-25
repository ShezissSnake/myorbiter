// An empty page says why and offers one step (core/emptyWhy.ts): the rule's cases, each page's
// words, and the pages and the app that use it. The Full-mode step only ever opens the panel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EMPTY_LEAD, emptyWhy, SEE_ABOVE, STEP_LABEL, type EmptyPage, type ReadState } from "../src/lib/core/emptyWhy";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");

const PAGES = Object.keys(EMPTY_LEAD) as EmptyPage[];
const read: ReadState = { nothingRead: false, noItems: false, fullMode: true, without: null, failing: false };
const overlay: ReadState = { nothingRead: true, noItems: false, fullMode: false, without: null, failing: false };
const fullNotYet: ReadState = { nothingRead: true, noItems: false, fullMode: true, without: null, failing: false };
const noReport: ReadState = { nothingRead: true, noItems: false, fullMode: null, without: null, failing: false };
const noData: ReadState = { nothingRead: true, noItems: true, fullMode: false, without: null, failing: false };
const console_: ReadState = { nothingRead: true, noItems: false, fullMode: null, without: "console", failing: false };
const mac: ReadState = { nothingRead: true, noItems: false, fullMode: null, without: "mac", failing: false };

test("an inventory read and item data: no reason, the page shows what it holds", () => {
  for (const p of PAGES) assert.equal(emptyWhy(p, read), null, p);
  // A read from before, Full mode since turned off: what was read still shows.
  for (const p of PAGES) assert.equal(emptyWhy(p, { ...read, fullMode: false }), null, p);
});

test("Full mode off, nothing read: Full mode's own sentence, and the TennoScope panel", () => {
  const w = emptyWhy("mastery", overlay)!;
  assert.equal(w.step, "tennoscope");
  assert.match(w.words, /Full mode is off, so TennoScope doesn't read your inventory: it's turned on in the TennoScope panel/);
  assert.doesNotMatch(w.words, /Sync/, "Sync can't read it while Full mode is off");
});

test("Full mode on, nothing read yet: Sync", () => {
  const w = emptyWhy("parts", fullNotYet)!;
  assert.equal(w.step, "sync");
  assert.match(w.words, /start Warframe, then Sync/);
});

test("no report (TennoScope not running, or a build that doesn't say): the TennoScope panel", () => {
  const w = emptyWhy("relics", noReport)!;
  assert.equal(w.step, "tennoscope");
  assert.match(w.words, /isn't running/);
});

test("TennoScope being started, with no report yet: it waits, no button, and never says it isn't running", () => {
  const starting: ReadState = { ...noReport, starting: true };
  for (const p of PAGES) {
    const w = emptyWhy(p, starting)!;
    assert.equal(w.step, null, p);
    assert.match(w.words, /TennoScope is starting/, p);
    assert.doesNotMatch(w.words, /isn't running/, p);
  }
  // Only while there is no report: a report, a fault or no TennoScope here say what they say.
  assert.equal(emptyWhy("relics", { ...overlay, starting: true })!.step, "tennoscope");
  assert.equal(emptyWhy("relics", { ...fullNotYet, starting: true })!.step, "sync");
  assert.match(emptyWhy("relics", { ...noReport, failing: true, starting: true })!.words, /can't read your inventory/);
  assert.equal(emptyWhy("relics", { ...console_, starting: true })!.step, null);
  // The app sets it only while TennoScope is being started, for its start and first report's time.
  const app = src("src/App.svelte");
  assert.match(app, /nextStep\.starting = ts\.launch && !ts\.report && !fault && \(ts\.asking \|\| tsStartWindow\);/);
  assert.match(app, /await ts\.check\(true\);\s*setTimeout\(\(\) => \(tsStartWindow = false\), LIMITS\.start \+ REPORT_GRACE_MS\);/);
});

test("no item data at all is said too; with an inventory read, the words say the item data is missing, not the read", () => {
  const w = emptyWhy("arcanes", noData)!;
  assert.match(w.words, /hasn't written its data yet/);
  assert.equal(w.step, "tennoscope");
  const r = emptyWhy("arcanes", { ...read, noItems: true })!;
  assert.match(r.words, /TennoScope's item data isn't there, so what you hold can't be shown: the TennoScope panel says why\.$/);
  assert.doesNotMatch(r.words, /hasn't read|Sync|Full mode/);
  assert.equal(r.step, "tennoscope");
});

test("Full mode on and TennoScope's reads failing: not Sync (it would fail the same way), the panel that says why", () => {
  for (const s of [fullNotYet, noReport, noData]) {
    const w = emptyWhy("mastery", { ...s, failing: true })!;
    assert.equal(w.step, "tennoscope");
    assert.match(w.words, /TennoScope can't read your inventory right now: the TennoScope panel says why, and what to do\.$/);
    assert.doesNotMatch(w.words, /Sync/);
  }
  // An inventory read with no item data stays said as that, failing or not.
  assert.match(emptyWhy("mastery", { ...read, noItems: true, failing: true })!.words, /TennoScope's item data isn't there/);
  // A read on screen and item data: the page as it is, failing or not (the banner says the fault).
  assert.equal(emptyWhy("mastery", { ...read, failing: true }), null);
  // The app hands the fault over: one the sidebar says, not a clock or version mismatch.
  assert.match(src("src/App.svelte"), /nextStep\.failing = !!fault\?\.sidebar;/);
});

test("a console or macOS: the reason, and no button (nothing the player can do there)", () => {
  for (const s of [console_, mac]) for (const p of PAGES) assert.equal(emptyWhy(p, s)!.step, null, `${p} ${s.without}`);
  assert.match(emptyWhy("inventory", console_)!.words, /only reads Warframe on a PC/);
  assert.match(emptyWhy("inventory", mac)!.words, /doesn't run on macOS/);
});

test("each page's words: its own lead, then the reason; one sentence each, no unexplained promise", () => {
  const want: Record<EmptyPage, RegExp> = {
    mastery: /^What you've mastered and what you own isn't known yet/,
    foundry: /^Which parts you hold isn't known yet/,
    wishlist: /^Which parts you hold isn't known yet, so every part of what you starred counts as missing/,
    arcanes: /^Which arcanes you hold isn't known yet, so there's no advice on which packs to open/,
    parts: /^No prime parts yet\./,
    mods: /^No mods yet\./,
    sets: /^No sets yet\./,
    spares: /^Nothing to list yet: what you can spare isn't known\./,
    relics: /^No relics yet\./,
    inventory: /^Nothing in your inventory yet\./,
    planner: /^No relics to plan with yet\./,
  };
  for (const p of PAGES) {
    for (const s of [overlay, fullNotYet, noReport, { ...noReport, starting: true }, console_, mac, noData, { ...fullNotYet, failing: true }, { ...read, noItems: true }]) {
      const w = emptyWhy(p, s)!;
      assert.match(w.words, want[p], p);
      assert.ok(w.words.startsWith(`${EMPTY_LEAD[p]}. `), p);
      assert.doesNotMatch(w.words, /\.\./, p);
    }
  }
});

test("the steps are named, never done: the Full mode step only opens the panel", () => {
  assert.deepEqual(STEP_LABEL, { tennoscope: "Open the TennoScope panel", sync: "Sync now" });
  const app = src("src/App.svelte");
  assert.match(app, /nextStep\.provide\(\{ tennoscope: \(\) => \(showTennoscope = true\), sync: \(\) => refreshAll\(\) \}\);/);
  // Nothing on this path asks TennoScope for a mode: Full mode goes on beside its warning only.
  for (const f of ["src/lib/core/emptyWhy.ts", "src/lib/nextStep.svelte.ts", "src/lib/ui/EmptyNote.svelte"]) {
    const s = src(f).replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
    assert.doesNotMatch(s, /ts\.ask|--access|wanted|setAccess|tennoscope\(/, f);
  }
});

test("every page that can stand empty asks the rule, and draws its words with the one button", () => {
  const pages: [string, EmptyPage][] = [["Mastery", "mastery"], ["Foundry", "foundry"], ["Wishlist", "wishlist"], ["Arcanes", "arcanes"], ["Parts", "parts"], ["Mods", "mods"], ["Sets", "sets"], ["Spares", "spares"], ["Relics", "relics"], ["Inventory", "inventory"], ["Planner", "planner"]];
  for (const [f, p] of pages) {
    const s = src(`src/lib/tabs/${f}.svelte`);
    assert.match(s, new RegExp(`const (why|emptyWhy) = \\$derived\\((nextStep|emptySteps)\\.why\\("${p}", model\\)\\);`), f);
    assert.match(s, /<EmptyNote \{why\}|\{why\}|why=\{/, f);
  }
  // Mastery and Foundry hold back their figures and rings; Wishlist its band.
  for (const f of ["Mastery", "Foundry"]) assert.match(src(`src/lib/tabs/${f}.svelte`), /band=\{why \? undefined : band\} hero=\{why \? undefined : hero\}/, f);
  assert.match(src("src/lib/tabs/Wishlist.svelte"), /band=\{items\.length && !why \? band : undefined\}/);
  // Foundry's cards don't count parts missing from nothing read.
  assert.match(src("src/lib/tabs/Foundry.svelte"), /\{:else if !why && c\.parts\.some/);
  // The lists that used to say something false say "see above" while the reason shows above them.
  assert.match(src("src/lib/tabs/Parts.svelte"), /empty=\{why \? SEE_ABOVE : "No prime parts of mastered items\."\}/);
  assert.match(src("src/lib/tabs/Mods.svelte"), /empty=\{why \? SEE_ABOVE : foldHidden/);
  assert.match(src("src/lib/tabs/Arcanes.svelte"), /empty=\{why \? SEE_ABOVE : show === "unfinished" \? "Every arcane maxed/);
  // No pack advice from an empty collection: the section waits for a read.
  assert.match(src("src/lib/tabs/Arcanes.svelte"), /\{#if show === "unfinished" && packs\.length && !why\}/);
  assert.match(src("src/lib/tabs/Inventory.svelte"), /empty=\{emptyWhy \? SEE_ABOVE : emptyText\("Nothing in your inventory yet/);
  assert.match(src("src/lib/tabs/Sets.svelte"), /empty=\{why && \(mode !== "save" \|\| saveOn\) \? SEE_ABOVE/);
  assert.match(SEE_ABOVE, /above/);
  assert.doesNotMatch(SEE_ABOVE, /inventory is read/, "true in the item-data case too");
  // A plain element: a page's state, not an announcement each time a page is drawn.
  assert.doesNotMatch(src("src/lib/ui/EmptyNote.svelte"), /role=/);
  // Browse, Table and Showcase draw the reason in place of the plain empty text.
  for (const f of ["Browse", "Table", "Showcase"]) assert.match(src(`src/lib/ui/${f}.svelte`), /<EmptyNote \{why\} bare \/>/, f);
});
