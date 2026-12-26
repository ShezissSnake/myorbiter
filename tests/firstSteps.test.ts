// The first steps a new player takes, in plain words: Home's rates open on arrival, notifications by
// the system MyOrbiter runs on, how a sale goes, and Sell spares' help from its first step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as notices from "../src/lib/notices";
import { walkthroughById, forPart } from "../src/lib/help/index";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");

test("Home's Set your rates opens Prime parts with the rates open and lit, and leaves the page's filters alone", () => {
  assert.match(src("src/lib/tabs/Home.svelte"), /label: "Set your rates", [^\n]*go: \(\) => go\("parts\?rates=open#rates"\) \}/);
  const parts = src("src/lib/tabs/Parts.svelte");
  assert.match(parts, /<Fold bind:open=\{ratesOpen\} spot="rates" label="Your rates"/);
  // Opened before the filters are touched: a link for the rates alone returns there.
  const taken = parts.slice(parts.indexOf('takeIntent("parts")'), parts.indexOf('query = "";', parts.indexOf('takeIntent("parts")')));
  assert.match(taken, /if \(want\.rates\) ratesOpen = true;\s*if \(!want\.best\) return;/);
  const fold = src("src/lib/ui/Fold.svelte");
  assert.match(fold, /open = \$bindable\(false\)/);
  assert.match(fold, /class="folded" data-card=\{spot\}/);
});

test("the setup's messages while you play: Windows players read of Windows, Linux players of KDE Plasma", () => {
  assert.equal(
    notices.desktopLine(false, "windows"),
    "While you're in the game, or MyOrbiter is behind another window. Click one to open what it's about. Off: they are only listed in Notifications, under Recent. Windows can hold them back while the game fills the screen: see Do not disturb (Focus assist on Windows 10) in Windows Settings, under System.",
  );
  assert.equal(
    notices.desktopLine(false, "linux"),
    "While you're in the game, or MyOrbiter is behind another window. Click one to open what it's about. Off: they are only listed in Notifications, under Recent. Your desktop can hold them back: Do Not Disturb does, and KDE Plasma can turn that on by itself while the game fills the screen (System Settings, Notifications).",
  );
  // A click brings MyOrbiter up on Windows and Linux only.
  assert.equal(
    notices.desktopLine(false, "macos"),
    "While you're in the game, or MyOrbiter is behind another window. Off: they are only listed in Notifications, under Recent. Your desktop can hold them back: Do Not Disturb does.",
  );
  for (const console of [false, true]) for (const system of ["windows", "macos"] as const) assert.doesNotMatch(notices.desktopLine(console, system), /KDE|Plasma/);
  for (const system of ["windows", "macos", "linux"] as const) assert.doesNotMatch(notices.desktopLine(true, system), /Click one/);
});

test("the two notification switches have one name each, in the setup, in Settings and in what a test says", () => {
  assert.equal(notices.TOASTS_LABEL, "Pop-ups while you use MyOrbiter");
  assert.equal(notices.DESKTOP_LABEL, "Messages from your desktop while you play");
  for (const f of ["src/lib/SetupWizard.svelte", "src/lib/NoticeChoices.svelte"]) {
    const s = src(f);
    assert.match(s, /label=\{TOASTS_LABEL\}/, f);
    assert.match(s, /label=\{DESKTOP_LABEL\}/, f);
    assert.match(s, /\{desktopLine\(console, systemOf\(navigator\.userAgent\)\)\}/, f);
    assert.doesNotMatch(s, /Desktop notifications|Pop-ups inside MyOrbiter/, f);
  }
  assert.equal(notices.outcomeText({ how: "off", where: "app" }), `Not shown: "${notices.TOASTS_LABEL}" is off`);
  assert.equal(notices.outcomeText({ how: "off", where: "desktop" }), `Not sent: "${notices.DESKTOP_LABEL}" is off`);
  const lines = walkthroughById.notices.pages.flatMap((p) => p.lines);
  for (const name of [notices.TOASTS_LABEL, notices.DESKTOP_LABEL]) assert.ok(lines.some((l) => l.startsWith(`${name}: `)), `help: ${name}`);
});

test("the Guide's first step says what Inventory is for", () => {
  assert.match(src("src/lib/tabs/Guide.svelte"), />Inventory<\/button> to see what your things are worth;/);
});

test("the sell box says how a sale goes; how a price follows the market is behind its ?", () => {
  const dialog = src("src/lib/ui/ListDialog.svelte");
  assert.match(dialog, /\{#if !merging\}<p class="dim small foot">Once it's listed, buyers message you in the game\. You trade there, and they pay you in platinum\.<\/p>\{\/if\}/);
  assert.doesNotMatch(dialog, /second-cheapest/);
  const sell = walkthroughById.sell;
  // The "?" opens on the box itself; the rule is on the page after it.
  assert.equal(forPart("sell")!.at, 0);
  const after = sell.pages[1].lines.join("\n");
  assert.match(after, /second-cheapest seller online or in game/);
  // Every floor can lift a price above the cheapest, not only the player's own.
  assert.match(after, /A raise goes no higher than the cheapest, unless a floor or your minimum is higher\./);
  assert.match(after, /Apply automatically[^\n]*off until you turn it on/);
});

test("Sell spares' help starts with the steps, where the page's own ? opens it", () => {
  const { wt, at } = forPart("spares.kinds")!;
  assert.equal(wt.id, "spares");
  assert.equal(at, 0);
  const [tick, plan, look, apply] = wt.pages[0].lines;
  assert.match(tick, /^Tick /);
  assert.match(plan, /^Press Plan the changes[^\n]*nothing is sent yet/);
  assert.match(look, /^Look /);
  // A line that takes a listing down has no ⋯.
  assert.match(look, /the ⋯ on a new or changed line leaves that one out/);
  assert.match(apply, /^Press Apply the plan/);
  // The other parts' "?" still open the page about them.
  assert.equal(wt.pages[forPart("spares.minimums")!.at].title, "Minimum prices");
  assert.equal(wt.pages[forPart("spares.plan")!.at].title, "Plan, look it over, apply");
  assert.equal(wt.pages[forPart("spares.plan-button")!.at].title, "Plan, look it over, apply");
});
