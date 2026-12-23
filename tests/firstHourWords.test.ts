// The words a new player meets in the first hour: each says what is true with nothing read yet, no
// game on this PC and no warframe.market account, and names the one way on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as missionWords from "../src/lib/core/mission";
import * as setupWords from "../src/lib/core/setupWizard";
import { openable } from "../src/lib/core/links";
import * as firstStartWords from "../src/lib/core/firstStart";
import type { Signs } from "../src/lib/core/firstStart";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");

test("the Planner's both tables say why they are empty, not that no relic drops a missing part", () => {
  const page = src("src/lib/tabs/Planner.svelte");
  const tables = page.match(/<Table rows=\{(?:setsRows|radRows)\}[^\n]*\/>/g) ?? [];
  assert.equal(tables.length, 2);
  // Table draws the reason in place of its plain empty text (ui/Table.svelte).
  for (const t of tables) assert.match(t, / \{why\} \/>$/, t.slice(0, 40));
});

test("Current fissure with no game log: true with Warframe never played here, a log in another folder or a wrong path set, and Settings is named in sight", () => {
  const { NO_LOG_NOTE } = missionWords;
  assert.equal(NO_LOG_NOTE, "No Warframe log found. Not played here yet, or set its place in Settings, Where things are");
  // Playing alone does not help a log MyOrbiter does not find, so nothing promises it.
  assert.doesNotMatch(NO_LOG_NOTE, /wakes up|on this PC yet/);
  assert.match(src("src/lib/SettingsSheet.svelte"), /Where things are/);
  const page = src("src/lib/tabs/InMission.svelte");
  assert.doesNotMatch(page, /EE\.log not found|NO_LOG_TITLE/);
  // The note itself, drawn with Details off too (`keep`), not words kept for hover.
  assert.match(page, /<Stat keep label="Status" [^\n]*: "Waiting for a fissure"\) : NO_LOG_NOTE\)\}>/);
});

test("Home's Start here begins with reading the inventory: ticked by a read, it only opens the TennoScope panel", () => {
  const home = src("src/lib/tabs/Home.svelte");
  const steps = home.slice(home.indexOf("const startSteps = "), home.indexOf("// ---", home.indexOf("const startSteps = ")));
  const labels = [...steps.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(labels, ["Read your inventory", "Sign in to warframe.market", "Set your rates", "Star what you're after", "Add a fissure alert", "Choose Home's cards"]);
  // Full mode is turned on in the panel, beside its warning; the step never asks for it.
  assert.match(steps, /label: "Read your inventory", why: "in Full mode, while Warframe runs: most pages show your collection", [^\n]*done: !nothingRead, go: \(\) => nextStep\.take\("tennoscope"\) \}/);
  assert.doesNotMatch(steps, /ts\.ask|--access/);
  // macOS has no TennoScope: a step that can never be ticked isn't listed, so the card can still finish.
  assert.match(steps, /\.\.\.\(nextStep\.without === "mac" \? \[\] : \[\{ label: "Read your inventory"/);
  // The help counts nothing (macOS has one step fewer) and names the first step.
  assert.doesNotMatch(src("src/lib/help/home.ts"), /Five steps/);
  assert.match(src("src/lib/help/panels.ts"), /Start here card lists first steps: read your inventory, sign in to warframe\.market…/);
});

test("both warframe.market sign-ins say what the site is and link it, with the token behind a second step", () => {
  const { MARKET_LINE, MARKET_SITE } = setupWords;
  assert.equal(MARKET_LINE, "warframe.market is the players' trading site: what people buy and sell for platinum is listed there and traded in the game. An account is free.");
  // The one address both open, which links could open before.
  assert.equal(MARKET_SITE, "https://warframe.market/");
  assert.equal(openable(MARKET_SITE), MARKET_SITE);
  for (const f of ["src/lib/tabs/Orders.svelte", "src/lib/SetupWizard.svelte"]) {
    const s = src(f);
    assert.match(s, /\{MARKET_LINE\}/, f);
    assert.match(s, /onclick=\{\(\) => openUrl\(MARKET_SITE\)\}><Opening url=\{MARKET_SITE\}>Make one on warframe\.market ↗<\/Opening><\/button>/, f);
    // Email and password first; the token's form only after its link, one button that keeps the focus as it swaps.
    assert.match(s, /let how = \$state<"password" \| "token">\("password"\);/, f);
    assert.doesNotMatch(s, /label: "Paste a token"|label="Sign in with"/, f);
    assert.match(s, /<button type="button" class="link" data-field="(?:setup|orders)\.sign-in-how"[^\n]*onclick=\{\(\) => \(how = how === "password" \? "token" : "password"\)\}>\{how === "password" \? "Paste a token instead" : "Use email and password instead"\}<\/button>/, f);
  }
});

test("the setup's warframe.market step keeps the space between the two lines", () => {
  // Svelte drops a plain space at the end of an {#if} block, so the two sentences ran together.
  assert.match(src("src/lib/SetupWizard.svelte"), /\{#if !mkt\.linked\}\{MARKET_LINE\}\{" "\}\{\/if\}\{ACCOUNT_LINE\}/);
});

test("the first screen says what MyOrbiter is before anything else, and keeps the risk with the button that takes it", () => {
  const first = src("src/lib/FirstRun.svelte");
  const page = first.slice(first.indexOf('<div class="dialog"'), first.indexOf("<style>"));
  const at = (s: string) => {
    const i = page.indexOf(s);
    assert.ok(i >= 0, s);
    return i;
  };
  const title = at('<h2 class="mark" id="first-run-title">Welcome to MyOrbiter</h2>');
  const what = at("<p>MyOrbiter is a companion app for Warframe: fissures, prices, your warframe.market listings and, if you let it, your own collection.</p>");
  const question = at("<h3>Should TennoScope read your inventory?</h3>");
  const tennoscope = at("TennoScope comes inside MyOrbiter");
  const overlay = at("Not now: overlay only</button>");
  const warning = at("<FullModeWarning");
  const full = at("Read my inventory (Full mode)</button>");
  assert.deepEqual([title, what, question, tennoscope, overlay, warning, full], [title, what, question, tennoscope, overlay, warning, full].sort((a, b) => a - b), "in this order");
  // The warning is the Full mode button's: in its block, just above it, and read out with it.
  assert.match(page, /<div class="fullchoice">\s*<p class="warn" id="first-run-warning">[^\n]*<\/p>\s*<button class="stamp" aria-describedby="first-run-warning" [^\n]*onanswer\("--access=full"\)\}>/);
  assert.match(page, /aria-describedby="first-run-what" tabindex/, "the dialog itself opens on what MyOrbiter is");
});

/** Getting set up with Full mode on and TennoScope reporting; the game running or not. */
const settingUp = (game_running: boolean): Signs => ({
  now: 1_000,
  status: { supported: true, running: true, binary: "/opt/tennoscope", report: { game_running, setup: { access_mode: "full" }, health: { game_reader: { state: "ready", message: "Ready" } }, last_error: null } },
  tsError: null, since: 0, runningSince: 0, asked: null, gameSince: game_running ? 0 : null, signedInSince: null,
  log: { found: false, signedIn: false }, pickup: { error: "not found", entries: 0, observedAt: null }, ptraceScope: null,
});

test("Getting set up without the game: Finish later is said to be fine, and no seconds are counted down at the player", () => {
  const { firstStart, countsDown } = firstStartWords;
  const none = firstStart(settingUp(false));
  assert.equal(none.stage, "Warframe isn't running");
  assert.equal(none.todo, "Start Warframe and sign in; this page turns into your collection by itself. Not playing now, or Warframe isn't on this PC? Finish later is fine: the pages that don't need your inventory all work, and it fills in once you play here.");
  // The player's own step, before the game is up and at its sign-in: its limit stays, its seconds aren't shown.
  assert.equal(countsDown(none), false);
  const login = firstStart(settingUp(true));
  assert.equal(login.waitingFor, "you to sign in");
  assert.ok(login.limit);
  assert.equal(countsDown(login), false);
  // TennoScope's own waits still show theirs, until they are past.
  const starting = firstStart({ ...settingUp(false), status: { supported: true, running: true, binary: "/opt/tennoscope", report: null } });
  assert.equal(countsDown(starting), true);
  assert.equal(countsDown({ ...starting, stuck: true }), false);
  const app = src("src/App.svelte");
  assert.match(app, /role="status">\{setup\.stage\}\{#if countsDown\(setup\) && setup\.limit\}/);
});

test("Finish later's tooltip speaks of automatic actions only while one is on", () => {
  const app = src("src/App.svelte");
  assert.match(app, /data-field="setup\.later" title=\{`Use MyOrbiter without your inventory for now: it fills in as soon as TennoScope reads it\.\$\{leaveSetup\("later", settings\.market, true\)\.off\.length \? " Automatic actions go off; a notification names those that were on\." : ""\} \(Esc\)`\}/);
});

test("Getting set up leaves the sidebar usable while no game is seen: a page opened there leaves setup as Finish later does", () => {
  const { gameRunning } = firstStartWords;
  assert.equal(gameRunning(settingUp(false)), false);
  assert.equal(gameRunning(settingUp(true)), true);
  const app = src("src/App.svelte");
  // It waits for the first question, and while the game is up (TennoScope reads it in a moment).
  assert.match(app, /const railWaits = \$derived\(!!firstRun \|\| \(setupShown && gameRunning\(setupSigns\)\)\);/);
  assert.match(app, /<aside class="rail" aria-label="MyOrbiter" inert=\{railWaits\} class:waits=\{railWaits\}/);
  // The same way out, so the same switch-offs, notice and log line; the Guide opens over the page instead.
  assert.match(app, /function openFromSetup\(id: string\) \{\s*if \(id === "guide"\) return void \(setupGuide = true\);\s*settings\.tab = id;\s*finishLater\(\);\s*\}/);
  assert.match(app, /function navigate\(id: string\) \{\s*navCancel\?\.\(\);\s*if \(setupShown\) return openFromSetup\(id\);/);
  assert.match(app, /const go = \(id: string\) => \{\s*e\.preventDefault\(\);\s*if \(setupShown\) openFromSetup\(id\);\s*else settings\.tab = id;/);
  assert.match(app, /run: \(\) => \(setupShown \? openFromSetup\("guide"\) : \(settings\.tab = "guide"\)\) \}/, "the foot's Help");
  // The page's shortcuts wait only while the sidebar does; the search has nothing to search yet.
  assert.match(app, /if \(ctrl && \(e\.key\.toLowerCase\(\) === "k" \|\| \(railWaits && /);
  // Said on the page, each way.
  assert.match(app, /\{railWaits \? "Meanwhile the sidebar waits: its pages open once you're set up, or after Finish later\." : "Opening a page from the sidebar is the same as Finish later\."\}/);
});
