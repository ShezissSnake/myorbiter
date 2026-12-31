// The first start's answer about reading the inventory, kept between runs. A yes given while
// TennoScope wasn't there to take it (its file missing from the install folder) is saved with the
// settings, so the start after a reinstall passes it on: the player isn't asked again, and the yes
// isn't dropped. It is kept until TennoScope reports that mode, and gone once the player chooses
// again (which takes a TennoScope that runs) or TennoScope wouldn't switch. Never a default: only a real answer, saved beside a real
// "asked", loads as one. The browser path: localStorage stands in for the settings file.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./support/runes";
import { firstStart } from "../src/lib/core/firstStart";
import { defaultSettings, flushSettings, loadSettings, saveSettings, tennoscope, type Settings, type TennoscopeAccess } from "../src/lib/backend";

const { ts } = await import("../src/lib/tennoscopeStore.svelte");

const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};
beforeEach(() => stored.clear());

const file = () => JSON.parse(stored.get("orbiter-settings") ?? "null") as Record<string, unknown> | null;

/**
 * A stand-in for TennoScope: `here` is whether its file is in the install folder (a start does
 * nothing without it), `mode` what it reports once it runs (null: no mode chosen yet), and
 * `switches` whether it does what `--access=…` asks.
 */
function standIn(o: { here: boolean; mode: string | null; switches?: boolean }) {
  const calls: string[] = [];
  let running = false;
  const status = () =>
    ({
      running,
      supported: true,
      binary: o.here ? "/home/user/myorbiter/tennoscope/tennoscope" : null,
      custom: null,
      bundled: true,
      started_by_myorbiter: running,
      report: running ? { at: 1, pid: 1, game_running: false, health: {}, last_error: null, setup: { setup_complete: !!o.mode, access_mode: o.mode, desktop_capture_action_available: false } } : null,
    }) as never;
  const real = { start: tennoscope.start, status: tennoscope.status, ask: tennoscope.ask };
  tennoscope.start = async () => {
    calls.push("start");
    running = o.here;
    return status();
  };
  tennoscope.status = async () => status();
  tennoscope.ask = async (a) => {
    // Nothing runs to hear it: the request fails, as the app's does.
    if (!running) throw new Error("TennoScope isn't running");
    calls.push(`ask ${a}`);
    if (a.startsWith("--access=") && o.switches !== false) o.mode = a.slice("--access=".length);
  };
  return { calls, o, restore: () => Object.assign(tennoscope, real) };
}

/**
 * What a start does with the saved settings (App.svelte, onMount): the store begins as a new run's,
 * takes the kept answer back, and from then on tells the settings each time the answer changes.
 */
async function start(): Promise<Settings> {
  const settings = await loadSettings();
  Object.assign(ts, { status: null, asking: false, wanted: null, pending: null, error: null, askedAccess: null, follows: 0 });
  ts.keep = (answer) => (settings.fullModeAnswer = answer);
  ts.wanted = settings.fullModeAnswer;
  return settings;
}
/** The first start's question (App.svelte): nothing starts until it is answered, and the settings note that it was asked. */
async function question(settings: Settings, answer: TennoscopeAccess) {
  ts.asking = true;
  await ts.check();
  settings.fullModeAsked = true;
  ts.answer(answer);
}
/** The next look at TennoScope (the 15 s check), once the last request's wait is over. */
async function look(startIt = true) {
  ts.pending = null;
  await ts.check(startIt);
}
async function quit(settings: Settings) {
  saveSettings(settings);
  await flushSettings();
}
const asks = (calls: string[]) => calls.filter((c) => c.startsWith("ask --access="));

test("a saved answer loads as itself; anything else, or one not beside a real asked, is no answer", async () => {
  const load = async (saved: unknown) => {
    stored.set("orbiter-settings", JSON.stringify(saved));
    return (await loadSettings()).fullModeAnswer;
  };
  assert.equal(await load({ fullModeAsked: true, fullModeAnswer: "--access=full" }), "--access=full");
  assert.equal(await load({ fullModeAsked: true, fullModeAnswer: "--access=overlay" }), "--access=overlay");
  // Never a default: a new install, the defaults and a file from before the answer was kept have none.
  assert.equal(defaultSettings().fullModeAnswer, null);
  stored.clear();
  assert.equal((await loadSettings()).fullModeAnswer, null, "a new install");
  assert.equal(await load({ fullModeAsked: true }), null, "a file from before the answer was kept");
  assert.equal(await load({ tab: "home" }), null);
  // A damaged or hand-edited value is not a yes.
  for (const bad of ["full", "--access=Full", " --access=full", "--access=full ", "--access=companion", "yes", true, 1, null, "", {}, [], ["--access=full"], { 0: "--access=full" }]) {
    assert.equal(await load({ fullModeAsked: true, fullModeAnswer: bad }), null, JSON.stringify(bad));
  }
  // Nor is an answer in a file that doesn't plainly say the question was asked.
  for (const asked of [false, "true", "junk", 1, null, {}, []]) {
    assert.equal(await load({ fullModeAsked: asked, fullModeAnswer: "--access=full" }), null, `asked: ${JSON.stringify(asked)}`);
  }
  assert.equal(await load({ fullModeAnswer: "--access=full" }), null, "no word that it was asked");
});

test("yes with TennoScope's file missing, then a reinstall: the next start asks TennoScope for Full mode, and the player isn't asked again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // The first start: TennoScope's file is gone from the install folder.
  let tsx = standIn({ here: false, mode: null });
  try {
    let settings = await start();
    assert.equal(settings.fullModeAsked, false, "a new install: the question is asked");
    await question(settings, "--access=full");
    assert.equal(settings.fullModeAnswer, "--access=full", "the yes is in the settings");
    await look();
    await look();
    assert.deepEqual(asks(tsx.calls), [], "nothing runs to take it");
    assert.equal(settings.fullModeAnswer, "--access=full", "still waiting");
    await quit(settings);
    assert.equal(file()?.fullModeAsked, true);
    assert.equal(file()?.fullModeAnswer, "--access=full", "saved with the settings");
    tsx.restore();

    // Reinstalled: TennoScope is back, in the mode a new one has. MyOrbiter starts afresh.
    tsx = standIn({ here: true, mode: "overlay" });
    settings = await start();
    assert.equal(settings.fullModeAsked, true, "no question this time");
    await look();
    assert.deepEqual(tsx.calls, ["start", "ask --access=full"], "the yes given before is passed on, once");
    assert.equal(settings.fullModeAnswer, "--access=full", "kept until TennoScope reports the mode");
    await look();
    assert.equal(ts.wanted, null, "applied");
    assert.equal(settings.fullModeAnswer, null, "TennoScope reports Full mode: nothing kept any more");
    await quit(settings);
    assert.equal(file()?.fullModeAnswer, null);
    tsx.restore();

    // A later start, Full mode since turned off in TennoScope's own window: it stays off.
    tsx = standIn({ here: true, mode: "overlay" });
    settings = await start();
    for (let i = 0; i < 4; i++) await look();
    assert.deepEqual(asks(tsx.calls), [], "an answer already applied is never passed on again");
  } finally {
    tsx.restore();
  }
});

test("a TennoScope with no mode chosen yet gets the kept yes too", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stored.set("orbiter-settings", JSON.stringify({ fullModeAsked: true, fullModeAnswer: "--access=full" }));
  const tsx = standIn({ here: true, mode: null });
  try {
    const settings = await start();
    await look();
    assert.deepEqual(asks(tsx.calls), ["ask --access=full"]);
    await look();
    assert.equal(settings.fullModeAnswer, null);
  } finally {
    tsx.restore();
  }
});

test("a kept yes can't be taken back until TennoScope runs; then the setup page's Not now takes it back before Full mode is reported", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  /** What the setup page offers for the store as it stands, besides Finish later, which leaves the answer alone. */
  const offered = () =>
    firstStart({
      now: Date.now(),
      status: ts.status && { supported: true, running: ts.status.running, binary: ts.status.binary, bundledMissing: ts.status.binary ? null : "/home/user/myorbiter/tennoscope/tennoscope", report: ts.report },
      tsError: ts.error,
      since: Date.now(),
      runningSince: ts.runningSince,
      asked: ts.askedAccess,
      gameSince: null,
      signedInSince: null,
      log: null,
      pickup: { error: "TennoScope hasn't written it yet", entries: 0, observedAt: null },
      ptraceScope: null,
    }).actions;
  let tsx = standIn({ here: false, mode: null });
  try {
    let settings = await start();
    await question(settings, "--access=full");
    await look();
    assert.deepEqual(offered(), ["retry", "settings"], "TennoScope's file missing: no other mode to choose");
    // Nor in Settings or on the TennoScope panel: their switch does nothing without a report.
    const full = readFileSync(new URL("../src/lib/FullMode.svelte", import.meta.url), "utf8");
    assert.ok(full.includes("const ready = $derived(ts.running && !!ts.report);") && full.includes("if (!ready || busy || full === on) return;"));
    assert.equal(settings.fullModeAnswer, "--access=full");
    await quit(settings);
    tsx.restore();

    // TennoScope is back, and is asked for Full mode at its first report. "Not now" is offered from then.
    tsx = standIn({ here: true, mode: "overlay" });
    settings = await start();
    await look();
    assert.deepEqual(asks(tsx.calls), ["ask --access=full"]);
    assert.equal(ts.report?.setup.access_mode, "overlay", "Full mode not reported yet");
    assert.deepEqual(offered(), ["retry", "overlay"]);
    await ts.ask("--access=overlay");
    assert.equal(settings.fullModeAnswer, null, "the newer choice clears the kept answer");
    for (let i = 0; i < 4; i++) await look();
    assert.deepEqual(asks(tsx.calls), ["ask --access=full", "ask --access=overlay"], "Full mode isn't asked for again");
    await quit(settings);
    assert.equal(file()?.fullModeAnswer, null);
    tsx.restore();

    tsx = standIn({ here: true, mode: "overlay" });
    settings = await start();
    for (let i = 0; i < 4; i++) await look();
    assert.deepEqual(asks(tsx.calls), [], "nor at a later start");
  } finally {
    tsx.restore();
  }
  // The privacy page says so where it says the answer is kept.
  const doc = readFileSync(new URL("../docs/privacy.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.ok(doc.includes("a kept yes can't be taken back in MyOrbiter until then"), "docs/privacy.md");
});

test("a request for Overlay clears the kept yes even when the request fails", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stored.set("orbiter-settings", JSON.stringify({ fullModeAsked: true, fullModeAnswer: "--access=full" }));
  // The store alone: no page offers this request while TennoScope isn't running. It covers a
  // TennoScope that stopped just before the press.
  let tsx = standIn({ here: false, mode: null });
  try {
    let settings = await start();
    await look();
    await ts.ask("--access=overlay");
    assert.match(ts.error ?? "", /isn't running/, "the request failed");
    assert.equal(ts.wanted, null);
    assert.equal(settings.fullModeAnswer, null);
    await quit(settings);
    assert.equal(file()?.fullModeAnswer, null);
    tsx.restore();

    tsx = standIn({ here: true, mode: "overlay" });
    settings = await start();
    for (let i = 0; i < 4; i++) await look();
    assert.deepEqual(asks(tsx.calls), [], "Full mode is never asked for");
  } finally {
    tsx.restore();
  }
});

test("no yes was given: no start asks for Full mode, whatever TennoScope reports", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Overlay only answered with TennoScope's file missing; then a TennoScope that comes back in Full mode.
  let tsx = standIn({ here: false, mode: null });
  try {
    let settings = await start();
    await question(settings, "--access=overlay");
    assert.equal(settings.fullModeAnswer, "--access=overlay");
    await look();
    await quit(settings);
    tsx.restore();

    tsx = standIn({ here: true, mode: "full" });
    settings = await start();
    await look();
    assert.deepEqual(asks(tsx.calls), ["ask --access=overlay"], "the answer given, never Full");
    await look();
    assert.equal(settings.fullModeAnswer, null);
    tsx.restore();

    // Settings that hold no answer (an install from before it was kept, or a damaged value).
    for (const saved of [{ fullModeAsked: true }, { fullModeAsked: true, fullModeAnswer: "full" }, { fullModeAnswer: "--access=full" }, { fullModeAsked: "true", fullModeAnswer: "--access=full" }]) {
      stored.set("orbiter-settings", JSON.stringify(saved));
      tsx = standIn({ here: true, mode: "overlay" });
      settings = await start();
      for (let i = 0; i < 4; i++) await look();
      assert.deepEqual(asks(tsx.calls), [], JSON.stringify(saved));
      tsx.restore();
    }
  } finally {
    tsx.restore();
  }
});

test("a TennoScope that won't switch is asked three times, then the kept yes is let go", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stored.set("orbiter-settings", JSON.stringify({ fullModeAsked: true, fullModeAnswer: "--access=full" }));
  let tsx = standIn({ here: true, mode: "overlay", switches: false });
  try {
    let settings = await start();
    for (let i = 0; i < 6; i++) await look();
    assert.equal(asks(tsx.calls).length, 3);
    // Only because no time passes between these looks: once TennoScope has been seen running for
    // more than 30 s, the look that sets this line clears it again, and the player sees nothing.
    assert.match(ts.error ?? "", /didn't switch to Full mode: choose it in Settings, TennoScope/);
    assert.equal(settings.fullModeAnswer, null, "not tried again at every start");
    await quit(settings);
    tsx.restore();

    tsx = standIn({ here: true, mode: "overlay", switches: false });
    settings = await start();
    for (let i = 0; i < 4; i++) await look();
    assert.deepEqual(asks(tsx.calls), []);
  } finally {
    tsx.restore();
  }
});

test("the start hands the kept answer to the store before the question and before TennoScope's first start", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  const keep = app.indexOf("ts.keep = (answer) => (settings.fullModeAnswer = answer);");
  const back = app.indexOf("ts.wanted = settings.fullModeAnswer;");
  const question = app.indexOf("ts.asking = true;");
  const firstStart = app.indexOf("await ts.check(true)");
  assert.ok(keep > 0 && back > keep, "told of every change, then given what was kept");
  assert.ok(question > back && firstStart > question, "before the question, and before anything starts");
  // The only places that write the kept answer: the loader's reading and the store's telling.
  assert.equal(app.match(/fullModeAnswer\s*=[^=]/g)?.length, 1);
  assert.equal(app.match(/ts\.wanted\s*=[^=]/g)?.length, 1);
});
