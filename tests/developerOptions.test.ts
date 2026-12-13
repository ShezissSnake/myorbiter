// Settings › Developer options (ui/DeveloperOptions.svelte): its switches start off and read a
// damaged value as off, the kept reward card reads are listed and copied as TennoScope wrote them,
// and the switch reaches TennoScope with the overlay settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keptReadsText, keptTime, rawLine, scoreText } from "../src/lib/core/keptCards";
import type { KeptCardRead } from "../src/lib/backend";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("Keep pictures of reward cards that read poorly is off unless switched on", async () => {
  const { loadSettings, defaultSettings } = await import("../src/lib/backend");
  assert.equal(defaultSettings().keepCardPictures, false);
  const as = async (v: unknown) => {
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => JSON.stringify(v) };
    return (await loadSettings()).keepCardPictures;
  };
  assert.equal(await as({ keepCardPictures: true }), true);
  assert.equal(await as({ keepCardPictures: false }), false);
  for (const bad of ["true", "yes", 1, null, {}, [true]]) assert.equal(await as({ keepCardPictures: bad }), false, JSON.stringify(bad));
  assert.equal(await as({}), false, "settings from before it: off");
});

const read = (over: Partial<KeptCardRead> = {}): KeptCardRead => ({
  time: "20261213T155058.123Z",
  raw: "Forma\nBlueprlnt\n",
  match: "Forma Blueprint",
  score: 0.8123,
  cards: 4,
  slot: 2,
  screen: "1920x1080",
  ...over,
});

test("a kept read is listed by its UTC time, its raw text on one line, its match and score", () => {
  assert.equal(keptTime("20261213T155058.123Z"), "2026-12-13 15:50:58 UTC");
  assert.equal(keptTime("not a stamp"), "not a stamp");
  assert.equal(rawLine("Forma\nBlueprlnt\n"), "Forma / Blueprlnt");
  assert.equal(scoreText(0.8123), "0.81");
  assert.equal(scoreText(null), "none");
});

test("the copied list has a header and one read a line, newest first as given", () => {
  const text = keptReadsText([read(), read({ time: "20261213T155001.000Z", match: null, score: null, raw: "Wukong Prlme" })]);
  assert.deepEqual(text.split("\n"), [
    "time (UTC)\traw\tmatch\tscore\tcards\tslot\tscreen",
    "2026-12-13 15:50:58 UTC\tForma / Blueprlnt\tForma Blueprint\t0.81\t4\t2\t1920x1080",
    "2026-12-13 15:50:01 UTC\tWukong Prlme\tnone\tnone\t4\t2\t1920x1080",
  ]);
});

test("the switch goes to TennoScope with the overlay settings, under the name TennoScope reads", () => {
  const app = src("src/App.svelte");
  assert.match(app, /const prefs = \{ \.\.\.\$state\.snapshot\(settings\.overlay\), keepCardPictures: settings\.keepCardPictures \};/);
  const tennoscope = src("tennoscope/app/src-tauri/src/reward_cards.rs");
  assert.match(tennoscope, /pub const SWITCH_KEY: &str = "keepCardPictures";/);
  assert.match(tennoscope, /pub const FOLDER: &str = "reward-cards";/);
  assert.match(src("crates/myorbiter-data/src/reward_cards.rs"), /pub const FOLDER: &str = "reward-cards";/);
});

test("Developer options is its own Settings section, folded until opened", () => {
  const sheet = src("src/lib/SettingsSheet.svelte");
  assert.match(sheet, /<section id="settings-developer">[\s\S]*?<HelpMark part="settings\.developer" \/>[\s\S]*?<DeveloperOptions /);
  const dev = src("src/lib/ui/DeveloperOptions.svelte");
  assert.match(dev, /let shown = \$state\(false\);/);
  assert.match(dev, /<details class="dev" bind:open=\{shown\}>/);
  assert.match(dev, /name="settings\.keep-card-pictures" bind:on=\{settings\.keepCardPictures\} label="Keep pictures of reward cards that read poorly"/);
});

