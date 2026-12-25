// The setup's words (core/setupWizard.ts, SetupWizard.svelte): each line says only what is true in
// the state the player is in, and names only what the step shows on this platform.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultMarketSettings } from "../src/lib/backend";
import { AUTO_LATER_LINE, autoOffered, FINISH_LATER_LINE, autoIntro, autoKeys, defaultsTitle, offSaid, autoOn, defaultsNotice, marketTitles, setAuto, signInState, switchedOffBy, useDefaults, type SignInState } from "../src/lib/core/setupWizard";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");
const wizard = src("src/lib/SetupWizard.svelte");

const STATES: SignInState[] = ["none", "looking", "sending", "kept", "signedIn"];
const NOTHING = /nothing is sent|no email, password or token|no password or token/i;

test("step 2's sign-in state: signed in, a sign-in on its way, one kept from before, the keyring not read yet, or none", () => {
  const base = { known: true, linked: false, kept: false, sending: false };
  assert.equal(signInState(base), "none");
  assert.equal(signInState({ ...base, known: false }), "looking");
  assert.equal(signInState({ ...base, sending: true }), "sending");
  assert.equal(signInState({ ...base, kept: true }), "kept");
  assert.equal(signInState({ ...base, kept: true, linked: true }), "signedIn");
  assert.equal(signInState({ ...base, sending: true, kept: true, linked: true }), "signedIn");
});

test("step 2 says nothing of the account is sent only when no sign-in is kept, on its way or done", () => {
  for (const s of STATES) {
    const t = marketTitles(s);
    if (s === "none") {
      assert.match(t.next, /MyOrbiter sends no email, password or token to warframe\.market/, s);
      assert.match(t.defaults, /MyOrbiter sends no email, password or token to warframe\.market/, s);
    } else {
      assert.doesNotMatch(t.next, NOTHING, s);
      assert.doesNotMatch(t.defaults, NOTHING, s);
    }
  }
  // What was or is sent, said where it is.
  assert.match(marketTitles("sending").next, /already sent to warframe\.market/);
  assert.match(marketTitles("kept").next, /kept from before/);
  assert.match(marketTitles("signedIn").defaults, /signed in/);
  // The wizard takes its words from the state, and the state from the sign-in's own labels.
  assert.doesNotMatch(wizard, /nothing is sent to warframe\.market/);
  assert.match(wizard, /step === "market" \? titles\.defaults/);
  assert.match(wizard, /step === "market" \? titles\.next/);
  assert.match(wizard, /sending: mkt\.op === "Signing in" \|\| mkt\.op === "Checking token"/);
  const store = src("src/lib/marketStore.svelte.ts");
  assert.match(store, /guard\("Signing in"/);
  assert.match(store, /guard\("Checking token"/);
  // The help says it with the same condition.
  const help = src("src/lib/help/panels.ts");
  assert.doesNotMatch(help, /Later skips signing in: nothing is sent to warframe\.market/);
  // MyOrbiter is the one that sends none: TennoScope can keep a sign-in of its own.
  assert.match(help, /"Later skips signing in; with no sign-in kept from before, MyOrbiter sends no password or token\."/);
});

test("step 3's intro: Check automatically only reads; the others act on warframe.market, on a PC and on a console", () => {
  for (const console of [false, true]) {
    const t = autoIntro(console);
    assert.doesNotMatch(t, /Each of these acts on warframe\.market/, String(console));
    assert.match(t, /Check automatically only reads the order books and changes nothing/, String(console));
    assert.match(t, /off for a new install/, String(console));
  }
  assert.match(autoIntro(false), /the others act on warframe\.market as you/);
  // A console shows two switches: the intro names the other one and no more.
  assert.match(autoIntro(true), /Apply automatically changes your prices on warframe\.market/);
  assert.doesNotMatch(autoIntro(true), /others|Each of these/);
  assert.match(wizard, /<p class="prose">\{autoIntro\(console, held != null\)\}<\/p>/);
});

test("Use defaults on a run again says in the setup itself what it switched off, on the step it goes on to", () => {
  // Read before Use defaults, as the notice the app pops up (behind the setup's shade) and logs.
  assert.match(wizard, /if \(step === "auto"\) saidOff = rerun \? switchedOffBy\(step, settings\.market\) : \[\];\s*const off = switchedOffBy\(step, settings\.market\);\s*useDefaults\(step, settings\.market\);/);
  // Shown on step 4, where Use defaults on step 3 goes, inside the dialog, while what it names is still off.
  assert.match(wizard, /const said = \$derived\(offSaid\(saidOff, settings\.market\)\);/);
  assert.match(wizard, /\{:else\}\s*\{#if said\}<p class="prose small" role="status" data-field="setup\.switched-off">\{said\}<\/p>\{\/if\}\s*<div class="field">/);
  assert.match(wizard, /let saidOff = \$state<AutoKey\[\]>\(\[\]\);/);
});

test("the setup's switched-off line goes once a switch it names is on again: Use defaults, Back, Apply automatically on, Next", () => {
  const m = defaultMarketSettings();
  setAuto(m, "auto", true);
  const off = switchedOffBy("auto", m);
  useDefaults("auto", m);
  assert.match(offSaid(off, m)!, /^Use defaults in the setup switched off Check automatically and Apply automatically\./);
  // Back to step 3, Apply automatically on again (which turns Check on), Next: nothing is said.
  setAuto(m, "auto", true);
  assert.equal(offSaid(off, m), null);
  // Off again by hand: what it said is true again.
  setAuto(m, "autoCheck", false);
  assert.ok(offSaid(off, m));
  assert.equal(offSaid([], m), null);
});

test("on a console, what Use defaults says it switched off names only the two switches a console shows", () => {
  const m = defaultMarketSettings();
  for (const k of autoKeys(false)) setAuto(m, k, true);
  m.platform = "xbox";
  assert.deepEqual(switchedOffBy("auto", m), ["autoCheck", "auto"]);
  const w = defaultsNotice(switchedOffBy("auto", m))!;
  assert.doesNotMatch(w.body + w.line, /Give \+rep|Mark sales sold|Hide last copies/);
  // Only hidden ones on: nothing is said, as a console shows none of them.
  const hidden = defaultMarketSettings();
  hidden.platform = "ps4";
  setAuto(hidden, "autoRep", true);
  assert.deepEqual(switchedOffBy("auto", hidden), []);
  // Use defaults itself still switches all five off, the hidden ones too.
  useDefaults("auto", m);
  for (const k of autoKeys(false)) assert.equal(autoOn(m, k), false, k);
  // A PC names all five.
  const pc = defaultMarketSettings();
  for (const k of autoKeys(false)) setAuto(pc, k, true);
  assert.deepEqual(switchedOffBy("auto", pc), autoKeys(false));
});

test("Use defaults' tooltip on steps 1 and 4 names Full mode and TennoScope's start only where the step shows them", () => {
  // A console or macOS: no Full mode on step 1, no "Start TennoScope with MyOrbiter" on step 4.
  assert.doesNotMatch(defaultsTitle("access", true), /Full mode/);
  assert.doesNotMatch(defaultsTitle("basics", true), /TennoScope/);
  assert.match(defaultsTitle("basics", true), /notifications pop up unless you turned them off, and the update channel stays as it is/);
  // A PC with TennoScope: as before.
  assert.match(defaultsTitle("access", false), /Leave Full mode as it is and go on/);
  assert.match(defaultsTitle("basics", false), /TennoScope starts with MyOrbiter/);
  for (const t of [true, false]) {
    assert.equal(defaultsTitle("auto", t), "Every automatic action off, as for a new install, and go on");
    assert.equal(defaultsTitle("market", t), marketTitles("none").defaults);
  }
  // The dialog asks with its own platform: noTennoScope is a console or macOS.
  assert.match(wizard, /title=\{step === "market" \? titles\.defaults : defaultsTitle\(step, noTennoScope, !!absent\)\}/);
  assert.match(wizard, /const noTennoScope = \$derived\(console \|\| mac\);/);
});

test("step 3's first-start line names the setup page by the heading the player sees, and only where that page can show", () => {
  assert.doesNotMatch(FINISH_LATER_LINE, /^If the setup page/);
  assert.match(FINISH_LATER_LINE, /^If MyOrbiter shows its Getting set up page \(TennoScope's steps\) after this setup, that page's Finish later \(or Esc\) switches/);
  const app = src("src/App.svelte");
  assert.match(app, /<h2 class="mark">Getting set up/);
  // That page never shows on a console or macOS, so neither does the line.
  assert.match(app, /const setupShown = \$derived\(!model && notYet && !noTennoScope\);/);
  assert.match(wizard, /\{#if !noTennoScope\}\{#if !rerun\}<p class="dim small">\{FINISH_LATER_LINE\}<\/p>\{\/if\}\{\/if\}/);
});

test("step 3 offers the automatic actions only with a warframe.market sign-in, or while one is on", () => {
  const m = defaultMarketSettings();
  assert.equal(autoOffered("none", m), false, "no account: nothing they could act with");
  // One that may still turn out to be there, or is: offered.
  for (const s of STATES) if (s !== "none") assert.equal(autoOffered(s, m), true, s);
  // Signed out with one on (a run again): shown, so that it can be seen and switched off.
  for (const k of autoKeys(false)) {
    const on = defaultMarketSettings();
    setAuto(on, k, true);
    assert.equal(autoOffered("none", on), true, k);
  }
  // On a console, one it doesn't show isn't a reason to show the others.
  const box = defaultMarketSettings();
  box.platform = "xbox";
  setAuto(box, "autoRep", true);
  assert.equal(autoOffered("none", box), false);
  // In their place: what they are, that all are off, and where they are later.
  assert.equal(AUTO_LATER_LINE, "Once you're signed in to warframe.market, MyOrbiter can act there by itself, such as keeping your prices in line. Every such action is off until you turn it on, on Orders or in Settings, Trades.");
  assert.match(wizard, /\{#if offered \|\| keptOffered\}\s*<p class="prose">\{autoIntro\(console, held != null\)\}<\/p>/);
  assert.match(wizard, /\{:else\}\s*<p class="prose" data-field="setup\.auto-later">\{AUTO_LATER_LINE\}<\/p>\s*\{\/if\}\s*\{:else\}/);
  // Switching the last one off there doesn't take the switches away under the pointer.
  assert.match(wizard, /if \(step !== "auto"\) keptOffered = false;\s*else if \(offered\) keptOffered = true;/);
});
