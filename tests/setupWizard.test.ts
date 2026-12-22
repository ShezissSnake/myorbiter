// The setup's steps (core/setupWizard.ts, SetupWizard.svelte): when they open, that Use defaults
// only ever switches off, that nothing is turned on, signed in or switched over without the
// player's click, and how the app opens and closes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultMarketSettings, defaultNotifyOptions, defaultSettings } from "../src/lib/backend";
import { autoKeys, autoOn, basicsDefaults, defaultsFor, nextOf, openAt, prevOf, setAuto, setupDue, stepWords, useDefaults, WIZARD_STEPS, type AutoKey } from "../src/lib/core/setupWizard";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");
const wizard = src("src/lib/SetupWizard.svelte");
const app = src("src/App.svelte");

const allOn = () => {
  const m = defaultMarketSettings();
  for (const k of autoKeys(false)) setAuto(m, k, true);
  return m;
};

test("it opens by itself only for a new install whose settings could be read", () => {
  assert.equal(setupDue({ setupDone: false, unreadable: false }), true);
  assert.equal(setupDue({ setupDone: true, unreadable: false }), false);
  assert.equal(setupDue({ setupDone: false, unreadable: true }), false);
  assert.equal(defaultSettings().setupDone, false);
});

test("four steps, in order; the first start's question is step 1 when asked", () => {
  assert.deepEqual(WIZARD_STEPS, ["access", "market", "auto", "basics"]);
  assert.equal(stepWords("access"), "Step 1 of 4");
  assert.equal(stepWords("basics"), "Step 4 of 4");
  assert.equal(nextOf("basics"), null);
  assert.equal(prevOf("access"), null);
  assert.equal(openAt(true), "market");
  assert.equal(openAt(false), "access");
});

test("every automatic action is off for a new install", () => {
  const m = defaultMarketSettings();
  for (const k of autoKeys(false)) assert.equal(autoOn(m, k), false, k);
  for (const [k, v] of Object.entries(defaultsFor("auto"))) assert.equal(v, false, k);
});

test("the switches keep Settings' coupling: Apply on turns Check on, Check off turns Apply off", () => {
  const m = defaultMarketSettings();
  setAuto(m, "auto", true);
  assert.deepEqual([m.auto, m.autoCheck], [true, true]);
  setAuto(m, "autoCheck", false);
  assert.deepEqual([m.auto, m.autoCheck], [false, false]);
  setAuto(m, "lastCopy", true);
  assert.equal(m.lastCopy.optIn, true);
});

test("Use defaults only ever switches off: never on, on any step, from any state", () => {
  for (const step of WIZARD_STEPS) {
    for (const start of [defaultMarketSettings(), allOn()]) {
      const before = autoKeys(false).map((k) => autoOn(start, k));
      useDefaults(step, start);
      const after = autoKeys(false).map((k) => autoOn(start, k));
      after.forEach((on, i) => assert.ok(!on || before[i], `${step}: ${autoKeys(false)[i]} turned on`));
      if (step === "auto") assert.deepEqual(after, after.map(() => false), "all off");
      else assert.deepEqual(after, before, `${step} leaves the automatic actions alone`);
    }
  }
  // The only patch: the automatic actions' step, every value false.
  for (const step of WIZARD_STEPS) for (const v of Object.values(defaultsFor(step))) assert.equal(v, false, step);
  assert.deepEqual(Object.keys(defaultsFor("auto")).sort(), ["auto", "autoCheck", "autoRep", "autoTrades", "lastCopy"]);
  // The basics' defaults are what a new install has: Use defaults there keeps them.
  assert.deepEqual(basicsDefaults(), { launch: defaultSettings().tennoscope.launch, toasts: defaultNotifyOptions().toasts, desktop: defaultNotifyOptions().desktop });
});

test("a console shows only the two actions Settings shows there", () => {
  assert.deepEqual(autoKeys(true), ["autoCheck", "auto"] satisfies AutoKey[]);
  assert.match(wizard, /\{#if !console\}\s*<Switch name="setup\.auto-trades"/);
});

test("the dialog: modal, Esc closes, each switch its own name, the automatic ones set only through setAuto", () => {
  assert.match(wizard, /role="dialog" aria-modal="true"/);
  assert.match(wizard, /use:trap=\{\{ onescape: onclose \}\}/);
  const names = [...wizard.matchAll(/<Switch name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ["setup.auto-check", "setup.auto-reprice", "setup.auto-trades", "setup.auto-rep", "setup.hide-last-copies", "setup.toasts", "setup.desktop", "setup.tennoscope-launch"]);
  // Each automatic switch reads and writes through autoOn/setAuto, and nothing else writes them.
  for (const k of ["autoCheck", "auto", "autoTrades", "autoRep", "lastCopy"]) assert.match(wizard, new RegExp(`bind:on=\\{\\(\\) => autoOn\\(settings\\.market, "${k}"\\), \\(v\\) => setAuto\\(settings\\.market, "${k}", v\\)\\}`));
  assert.doesNotMatch(wizard, /settings\.market\.(auto|autoCheck|autoTrades|autoRep)\s*=|optIn\s*=/);
  // Use defaults: useDefaults, then on; nothing else.
  assert.match(wizard, /function defaults\(\) \{\s*useDefaults\(step, settings\.market\);\s*go\(next\);\s*\}/);
});

test("the update channel changes only on a click of the channel, and Full mode only by its own button", () => {
  assert.equal([...wizard.matchAll(/setChannel\(/g)].length, 1);
  assert.match(wizard, /<Seg label="Update channel" value=\{settings\.updates\.channel\} options=\{CHANNELS\.map\(\(c\) => \(\{ \.\.\.c \}\)\)\} manual onchange=\{\(c\) => updates\.setChannel\(c\)\} \/>/);
  assert.doesNotMatch(wizard, /updates\.picked|settings\.updates\.channel\s*=/);
  assert.match(wizard, /<FullMode \/>/, "the button kind, with its own confirmation");
  assert.doesNotMatch(wizard, /ts\.(setFull|answer|start)|fullMode\s*=/);
});

test("warframe.market: Later is the default way on, nothing signs out, and the sign-in is Orders' own", () => {
  assert.match(wizard, /step === "market" && !mkt\.linked \? "Later"/);
  assert.doesNotMatch(wizard, /signOut|logout|forget/i);
  const calls = [...wizard.matchAll(/mkt\.(\w+)\(/g)].map((m) => m[1]).sort();
  assert.deepEqual(calls, ["errorOf", "signIn", "useToken"]);
  // The password is cleared once sent; nothing in the wizard keeps or logs it.
  assert.match(wizard, /mkt\.signIn\(email, password\)\.then\(\(\) => \(password = ""\)\)/);
  assert.doesNotMatch(wizard, /logLine|localStorage|settings\.[\w.]*(password|token)/i);
});

test("the app: opened after the question or at start, done when closed, again from Settings", () => {
  assert.match(app, /wizardDue = setupDue\(\{ setupDone: settings\.setupDone, unreadable: settingsUnreadable\(\) \}\);/);
  assert.match(app, /if \(wizardDue\) wizard = \{ from: openAt\(askedNow\), rerun: false \};/);
  assert.match(app, /function closeWizard\(\) \{[^}]*settings\.setupDone = true;/);
  assert.match(app, /onsetup=\{\(\) => \(wizard = \{ from: "access", rerun: true \}\)\}/);
  assert.match(app, /<SetupWizard bind:settings [^>]*onclose=\{closeWizard\} \/>/);
  // The setup page's waits begin once the setup closes.
  assert.match(app, /const up = setupShown && !firstRun && !wizard;/);
  // Only the first start's question holds TennoScope: the wizard opens after it is answered.
  const start = app.indexOf("if (wizardDue) wizard =");
  assert.ok(start > app.indexOf("ts.answer(access)"), "after the answer");
  // Settings' button.
  assert.match(src("src/lib/SettingsSheet.svelte"), /onclick=\{\(\) => \{ open = false; onsetup\(\); \}\}>Run setup again</);
});

test("the check scripts keep the setup closed", () => {
  for (const f of ["scripts/help-shots.mjs", "scripts/screenshots.mjs", "scripts/ui-sweep.mjs", "scripts/perf/run.mjs"]) assert.match(src(f), /s\.setupDone ?= ?true;/, f);
});
