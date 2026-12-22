// A TennoScope that keeps ending: MyOrbiter's Rust side holds the routine start back and gives up
// (companion.rs, `Relaunch`); the page passes Start as `force`, says so once when it has given up,
// and stops asking.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./support/runes";
import { tennoscope } from "../src/lib/backend";
import { gaveUpWords } from "../src/lib/core/upkeep";

type Restart = { tries: number; gave_up: boolean; retry_in_ms: number | null; start_error?: string | null };

function stub(restart: Restart, startFails: string | null = null) {
  const calls: string[] = [];
  const status = () => ({ running: false, supported: true, binary: "/home/user/tennoscope", custom: null, bundled: true, started_by_myorbiter: false, report: null, restart }) as never;
  const real = { start: tennoscope.start, status: tennoscope.status, failure: tennoscope.failure };
  tennoscope.start = async (force = false) => {
    calls.push(`start${force ? " force" : ""}`);
    if (startFails) throw new Error(startFails);
    return status();
  };
  tennoscope.status = async () => status();
  tennoscope.failure = async () => null;
  return { calls, set: (r: Restart) => (restart = r), restore: () => Object.assign(tennoscope, real) };
}

test("once MyOrbiter has given up, the routine check only looks, says so once, and Start starts it again", async () => {
  const { ts } = await import("../src/lib/tennoscopeStore.svelte");
  const s = stub({ tries: 1, gave_up: false, retry_in_ms: 15_000 });
  try {
    ts.status = null;
    ts.error = null;
    // Waiting out a restart: the routine check asks; the Rust side holds the start back.
    await ts.check(true);
    assert.deepEqual(s.calls, ["start"]);
    assert.equal(ts.error, null, "one end is in the log, not a notice");
    // Given up.
    s.set({ tries: 4, gave_up: true, retry_in_ms: null });
    await ts.check(true);
    assert.equal(ts.error, gaveUpWords(4, null));
    const calls = s.calls.length;
    ts.error = "seen";
    for (let i = 0; i < 3; i++) await ts.check(true);
    assert.equal(s.calls.length, calls, "no start asked for while it has given up");
    assert.equal(ts.error, "seen", "said once, not at every check");
    // Start pressed: forced, so it starts whatever came before.
    await ts.check(true, true);
    assert.equal(s.calls.at(-1), "start force");
  } finally {
    s.restore();
    ts.status = null;
    ts.error = null;
  }
});

test("the words say what happened and what to do", () => {
  const w = gaveUpWords(4, "database schema version 5 is not supported");
  assert.match(w, /4 times in a row/);
  assert.match(w, /database schema version 5/);
  // Start is in the TennoScope panel (readerFault's gave_up says so too); Settings has none.
  assert.match(w, /Press Start TennoScope in the TennoScope panel to try again\./);
  assert.doesNotMatch(w, /Settings/);
  assert.doesNotMatch(gaveUpWords(4, null), /Its log says/);
  const rs = readFileSync(new URL("../src-tauri/src/companion.rs", import.meta.url), "utf8");
  assert.doesNotMatch(rs, /Settings, TennoScope, Start/);
  assert.match(rs, /\(Start TennoScope, in the TennoScope panel, tries again\)/);
});

const BLOCKED = "Couldn't start /home/user/tennoscope: Operation did not complete successfully because the file contains a virus or potentially unwanted software. (os error 225)";

test("a start the system refuses keeps its cause once MyOrbiter gives up, not an empty log's words", async () => {
  const { ts } = await import("../src/lib/tennoscopeStore.svelte");
  const s = stub({ tries: 3, gave_up: false, retry_in_ms: 60_000, start_error: BLOCKED }, BLOCKED);
  try {
    ts.status = null;
    ts.error = null;
    // Start pressed, and it fails: said as the system said it.
    await ts.check(true, true);
    assert.equal(s.calls.at(-1), "start force");
    assert.equal(ts.error, BLOCKED);
    // Given up; TennoScope's log has nothing (it never ran): the cause stays in the words.
    s.set({ tries: 4, gave_up: true, retry_in_ms: null, start_error: BLOCKED });
    // The check that made it give up still asked for a start; the next one only looks.
    await ts.check(true);
    await ts.check(true);
    const said: string = ts.error ?? "";
    assert.equal(said, gaveUpWords(4, null, BLOCKED));
    assert.ok(said.includes("contains a virus") && said.includes("antivirus") && said.includes("TennoScope panel"), said);
    assert.doesNotMatch(said, /soon after it started, so|Its log says/);
  } finally {
    s.restore();
    ts.status = null;
    ts.error = null;
  }
});

test("MyOrbiter's log says that it took over a TennoScope only once the log is open", () => {
  const lib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  const init = lib.indexOf("applog::init(&dir);");
  const adopt = lib.indexOf(".adopt();");
  assert.ok(init > 0 && adopt > init, "adopt() runs after applog::init");
  assert.equal(lib.indexOf(".adopt();", adopt + 1), -1, "once");
});

test("TennoScope's main window is created hidden, so a background start never maps it over the game", () => {
  const conf = JSON.parse(readFileSync(new URL("../tennoscope/app/src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { app: { windows: { label: string; visible?: boolean }[] } };
  const main = conf.app.windows.find((w) => w.label === "main");
  assert.equal(main?.visible, false);
  const lib = readFileSync(new URL("../tennoscope/app/src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.match(lib, /!orbiter_bridge::wants_background\(&std::env::args\(\)\.collect::<Vec<_>>\(\)\)\s*&& let Some\(window\) = app\.get_webview_window\("main"\)\s*\{\s*let _ = window\.show\(\);/);
});

test("the panel and Settings say what the code does", () => {
  const sheet = readFileSync(new URL("../src/lib/TennoscopeSheet.svelte", import.meta.url), "utf8");
  // Not running: given up, switched off, or started by MyOrbiter as it opens, each said as that.
  assert.match(sheet, /\{#if ts\.status\.restart\?\.gave_up\}It kept failing to start or stopping soon after, so MyOrbiter has stopped starting it by itself\. Start it now to try again\.\{:else if ts\.launch\}MyOrbiter starts it in the background when it opens\.[^{]*\{:else if ts\.onConsole\}MyOrbiter doesn't start it by itself: your warframe\.market platform is a console one[^{]*\{:else\}MyOrbiter doesn't start it by itself: Start TennoScope with MyOrbiter is off in Settings\. Start it now\.\{\/if\}/);
  // `bundled` is the program found now, not the one running: not named.
  assert.doesNotMatch(sheet, /copy inside it/);
  assert.match(sheet, /"MyOrbiter started it and closes it when you close MyOrbiter"/);
  // The panel reads whether MyOrbiter starts it by itself, and why not, as they change.
  const store = readFileSync(new URL("../src/lib/tennoscopeStore.svelte.ts", import.meta.url), "utf8");
  assert.match(store, /launch = \$state\(true\);/);
  assert.match(store, /onConsole = \$state\(false\);/);
  assert.match(readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8"), /ts\.launch = settings\.tennoscope\.launch && !onConsole;\s*ts\.onConsole = onConsole;/);
  // The unpatched warning goes by the copy running, not the program found now.
  assert.match(store, /ours: !!st\?\.started_by_myorbiter, bundled: !!st\?\.started_bundled \}/);
  // Settings: where MyOrbiter looks (companion.rs `find_binary`), and no older checkout.
  const settings = readFileSync(new URL("../src/lib/SettingsSheet.svelte", import.meta.url), "utf8");
  assert.match(settings, /the copy inside MyOrbiter, then \(in a development build\) one built in MyOrbiter's tennoscope\/ folder, then an installed one\./);
  assert.doesNotMatch(settings, /older checkout/);
  // A chosen program dropped as MyOrbiter opened is said, with why.
  assert.match(settings, /\{#if tsStatus\?\.custom_dropped && !tsStatus\.custom\}<span class="hint err">The program you chose couldn't be started when MyOrbiter opened \(\{tsStatus\.custom_dropped\}\), so MyOrbiter uses the one it finds\. Choose it again to use it, or press Find it to keep the one MyOrbiter finds\.<\/span>\{\/if\}/);
  // Find it is there while that note shows, so it can be cleared (set_custom(None) clears custom_dropped).
  assert.match(settings, /\{#if tsStatus\?\.custom \|\| tsStatus\?\.custom_dropped\}<button type="button" class="stamp"[^>]*onclick=\{forgetProgram\}>Find it<\/button>\{\/if\}/);
});

test("the schema-version words send the player to what can update TennoScope", async () => {
  const { failureWords } = await import("../src/lib/core/upkeep");
  const w = failureWords("database schema version 5 is not supported", 0);
  assert.match(w, /Update MyOrbiter, which brings the TennoScope inside it \(Settings, Updates\)/);
  assert.doesNotMatch(w, /Settings → TennoScope/);
});
