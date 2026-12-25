// A settings save still being written when MyOrbiter quits, or an update is about to restart it, is
// waited for (backend.ts › flushSettings), and one text cut inside an emoji doesn't stop the saves
// (joinSettings). The app's commands are a stand-in `invoke` whose saves end when the test says;
// the page is told it runs in the desktop app before backend.ts is first loaded.
import { effectRoot, flush } from "./support/runes";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

interface Save {
  settings: { tab: string; builds: { title?: string; note?: string }[]; market: { sales: { item: string }[] } };
  done: () => void;
  fail: (why: string) => void;
}
/** What the app was asked, in order: "save" or the command's name. */
const asked: string[] = [];
/** Each save handed to the app. */
let saves: Save[] = [];
/** Whether a save waits for the test to end it; otherwise it is on disk at once. */
let held = false;
/** What the Rust JSON reader refuses: half of a surrogate pair, as JSON.stringify writes it (settings.rs has the test). */
const HALF = /(?<!\\)(?:\\\\)*\\ud[89a-f][0-9a-f]{2}/;
(globalThis as { window?: unknown }).window = {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: Record<string, unknown> = {}) => {
      if (cmd !== "save_settings") {
        asked.push(cmd);
        return Promise.resolve(null);
      }
      asked.push("save");
      const text = JSON.stringify(args);
      if (HALF.test(text)) return Promise.reject("lone leading surrogate in hex escape at line 1 column 80");
      return new Promise((r, j) => {
        saves.push({ settings: JSON.parse(text).settings, done: () => r(null), fail: j });
        if (!held) r(null);
      });
    },
  },
};
const { beforeLeaving, beforeUpdating, defaultSettings, flushSettings, joinSettings, leavingOver, lightSettings, LEAVE_CAP, quit, saveSettings } = await import("../src/lib/backend");
const { persistSettings } = await import("../src/lib/persist.svelte");
// @ts-expect-error: Svelte's client internals have no type declarations
const { proxy } = (await import("svelte/internal/client")) as { proxy: <T>(v: T) => T };

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Lets every promise callback that can run do so, and timers already due. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  await later(5);
};
const on = (tab: string) => {
  const s = defaultSettings();
  s.tab = tab as typeof s.tab;
  return s;
};
const tabs = () => saves.map((s) => s.settings.tab);
/** A change whose save has been handed to the app and is still being written. */
async function writing(tab: string) {
  saveSettings(on(tab));
  void flushSettings();
  await settle();
  assert.equal(tabs().at(-1), tab, "handed to the app");
}

beforeEach(async () => {
  held = false;
  await flushSettings();
  asked.length = 0;
  saves = [];
  held = true;
});
afterEach(async () => {
  // Whatever a failed check left held is let go, so it holds up no later test.
  held = false;
  for (const s of saves) s.done();
  await settle();
  await leavingOver();
  await flushSettings();
});

// ---- a save still being written

test("quitting waits for a settings save still being written", async () => {
  await writing("sales");
  const going = quit();
  await later(100);
  assert.deepEqual(asked, ["save"], "not told to quit while the save is being written");
  saves[0].done();
  await going;
  assert.deepEqual(asked, ["save", "quit"], "one save, then the quit");
});

test("the save the 300 ms timer began is waited for as well", async () => {
  saveSettings(on("sales"));
  await later(350);
  assert.deepEqual(tabs(), ["sales"]);
  const going = quit();
  await later(50);
  assert.deepEqual(asked, ["save"]);
  saves[0].done();
  await going;
  assert.deepEqual(asked, ["save", "quit"]);
});

test("an update's own step waits for a save still being written", async () => {
  await writing("sales");
  let over = false;
  const going = beforeUpdating().then(() => (over = true));
  await later(100);
  assert.equal(over, false);
  saves[0].done();
  await going;
});

test("flushSettings answers how the save being written ended", async () => {
  await writing("sales");
  let answer: boolean | null = null;
  const asking = flushSettings().then((ok) => (answer = ok));
  await later(50);
  assert.equal(answer, null, "no answer before it is known");
  saves[0].done();
  await asking;
  assert.equal(answer, true);
  assert.equal(saves.length, 1, "nothing new: not saved twice");
});

test("a save that fails while a quit waits for it is tried once more before the quit", async () => {
  await writing("sales");
  const going = quit();
  await settle();
  saves[0].fail("disk full");
  await settle();
  assert.deepEqual(tabs(), ["sales", "sales"], "tried again at once, not 15 s later");
  assert.deepEqual(asked, ["save", "save"], "and waited for");
  saves[1].fail("disk full");
  await going;
  assert.deepEqual(asked, ["save", "save", "quit"], "a disk that stays full doesn't keep MyOrbiter open");
  const asking = flushSettings();
  await settle();
  saves[2].fail("disk full");
  assert.equal(await asking, false, "answered as not saved");
});

test("a change made while a quit waits for the save before it is saved too", async () => {
  await writing("sales");
  const going = quit();
  await settle();
  saveSettings(on("market"));
  saves[0].done();
  await settle();
  assert.deepEqual(tabs(), ["sales", "market"]);
  assert.deepEqual(asked, ["save", "save"], "the quit waits for it");
  saves[1].done();
  await going;
  assert.deepEqual(asked, ["save", "save", "quit"]);
});

test("two waiting for the same save: a change one of them saves is waited for by the other too", async () => {
  await writing("sales");
  const first = flushSettings();
  let answer: boolean | null = null;
  const second = flushSettings().then((ok) => (answer = ok));
  await settle();
  saveSettings(on("market"));
  saves[0].done();
  await settle();
  assert.deepEqual(tabs(), ["sales", "market"], "saved once");
  assert.equal(answer, null, "no answer while it is being written");
  saves[1].done();
  assert.equal(await first, true);
  await second;
  assert.equal(answer, true);
});

test("a save that never ends holds a quit no longer than the cap", async () => {
  await writing("sales");
  const end = Date.now() + LEAVE_CAP;
  // Checked by order: a timer due 300 ms after the cap's runs after it, however late both run.
  const went = await Promise.race([quit().then(() => "went"), later(end - Date.now() + 300).then(() => "held")]);
  assert.equal(went, "went");
  assert.deepEqual(asked, ["save", "quit"]);
  // Nothing says it is on disk, and the next to ask doesn't wait the cap over again.
  const again = await Promise.race([flushSettings(), later(300).then(() => "held")]);
  assert.equal(again, false);
});

test("leaving with nothing being written doesn't wait", async () => {
  held = false;
  await writing("sales");
  const went = await Promise.race([beforeLeaving().then(() => "went"), later(LEAVE_CAP / 2).then(() => "waited")]);
  assert.equal(went, "went");
});

// ---- a text cut inside an emoji

test("half an emoji in one text doesn't stop the settings from being saved", async () => {
  held = false;
  const settings = proxy(defaultSettings());
  const stop = effectRoot(() => persistSettings(() => settings, () => true));
  try {
    settings.builds = [{ id: "b1", item: "/Example", kind: "warframe", mods: [], arcanes: [], shards: [], source: "pasted", importedAt: 1, title: "Example \ud83d", note: "whole \u{1F600}, and \\ud83d typed out" }];
    settings.market.sales = [{ at: 1, item: "Example \ude00 Set", rank: null, quantity: 1, platinum: 5 }];
    flush();
    assert.equal(await flushSettings(), true, "saved");
    const s = saves.at(-1)!.settings;
    assert.equal(s.builds[0].title, "Example ", "without the half");
    assert.equal(s.builds[0].note, "whole \u{1F600}, and \\ud83d typed out", "everything else as it was");
    assert.equal(s.market.sales[0].item, "Example  Set", "in a long log too");
  } finally {
    stop();
    // If it couldn't be saved, it isn't tried again for ever.
    saveSettings(on("sales"));
  }
});

test("settings with no half character are put together exactly as they are", () => {
  const s = defaultSettings();
  s.builds = [{ id: "b1", item: "/Example", kind: "warframe", mods: [], arcanes: [], shards: [], source: "pasted", importedAt: 1, title: 'C:\\ud83d "\u{1F468}\u200D\u{1F469}" \\\\ud83d\n' }];
  assert.deepEqual(joinSettings(JSON.stringify(lightSettings(s)), {}).builds, s.builds);
});
