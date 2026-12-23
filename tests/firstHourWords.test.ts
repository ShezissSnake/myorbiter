// The words a new player meets in the first hour: each says what is true with nothing read yet, no
// game on this PC and no warframe.market account, and names the one way on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as missionWords from "../src/lib/core/mission";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");

test("the Planner's both tables say why they are empty, not that no relic drops a missing part", () => {
  const page = src("src/lib/tabs/Planner.svelte");
  const tables = page.match(/<Table rows=\{(?:setsRows|radRows)\}[^\n]*\/>/g) ?? [];
  assert.equal(tables.length, 2);
  // Table draws the reason in place of its plain empty text (ui/Table.svelte).
  for (const t of tables) assert.match(t, / \{why\} \/>$/, t.slice(0, 40));
});

test("Current fissure with no game log: says there's none on this PC yet and when the page works, not that EE.log wasn't found", () => {
  const { NO_LOG_NOTE, NO_LOG_TITLE } = missionWords;
  assert.equal(NO_LOG_NOTE, "No Warframe log on this PC yet: this page wakes up when you play here");
  // A log kept in another folder still has its way: on hover, by the name Settings gives the section.
  assert.equal(NO_LOG_TITLE, `${NO_LOG_NOTE}. A log kept somewhere else is set in Settings, Where things are.`);
  assert.match(src("src/lib/SettingsSheet.svelte"), /Where things are/);
  const page = src("src/lib/tabs/InMission.svelte");
  assert.doesNotMatch(page, /EE\.log not found/);
  assert.match(page, /: "Waiting for a fissure"\) : NO_LOG_NOTE\)\}/);
  // Only with no log and no error of its own: a log that can't be read keeps its reason.
  assert.match(page, /title=\{!error && !ms \? NO_LOG_TITLE : null\}/);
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
