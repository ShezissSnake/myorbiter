// Why the inventory isn't read, from every sign MyOrbiter has (core/readerFault.ts): each kind of
// fault, its words by TennoScope's fixed code (never by its message), what counts only after the
// sign-in has had its time, and the places each kind is said.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ASK_GRACE_MS, BRIDGE, readerFault, REPORT_GRACE_MS, signedInAt, SIGN_IN_GRACE_MS, stageKind, syncFault, unpatchedShown, type FaultKind, type FaultReport, type FaultSigns } from "../src/lib/core/readerFault";
import { reportOf, statusOf } from "../src/lib/core/tsReport";
import type { AcquisitionStage, NoReportKind, TennoscopeReport } from "../src/lib/backend";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

const NOW = 10_000_000;
const SIGNED_IN = NOW - 5 * 60_000;
const READY: AcquisitionStage[] = ["game_discovery", "memory_permission", "authorization_discovery", "endpoint_fetch", "schema_validation"].map((stage) => ({ stage, state: "ready", code: "ready", message: "Ready" }));
const failed = (stage: string, code: string | undefined, state: AcquisitionStage["state"] = "failed"): AcquisitionStage[] => [{ stage, state, ...(code ? { code } : {}), message: `TennoScope's words for ${code ?? stage} (pid 4242)` }];

const report = (over: Partial<FaultReport> = {}): FaultReport => ({ game_running: true, setup: { access_mode: "full" }, health: { catalog: { state: "ready", message: "Item data up to date" } }, acquisition_stages: READY, bridge: BRIDGE, ...over });
/** Signed in five minutes ago, asked a minute ago, the last read from before the sign-in. */
const signs = (over: Partial<FaultSigns> = {}, st: Partial<NonNullable<FaultSigns["status"]>> = {}): FaultSigns => ({
  now: NOW,
  status: { supported: true, running: true, binary: "/opt/tennoscope", gaveUp: false, noReport: null, report: report(), ...st },
  runningSince: NOW - 10 * 60_000,
  signedInAt: SIGNED_IN,
  askedAt: NOW - 60_000,
  readAt: SIGNED_IN - 3_600_000,
  ptraceScope: null,
  ...over,
});
const withStages = (stages: AcquisitionStage[], over: Partial<FaultSigns> = {}) => signs(over, { report: report({ acquisition_stages: stages }) });
const kind = (s: FaultSigns) => readerFault(s)?.kind ?? null;

test("nothing wrong, nothing said: a read since the sign-in, every step ready", () => {
  assert.equal(readerFault(signs({ readAt: NOW - 30_000 })), null);
  // No status yet, or a system TennoScope doesn't run on: not this module's to say.
  assert.equal(readerFault(signs({ status: null })), null);
  assert.equal(kind(signs({}, { supported: false, running: false })), null);
});

test("each failed step is said by its code, whatever TennoScope's message says", () => {
  const cases: [string, string, FaultKind][] = [
    ["game_discovery", "process_discovery_failed", "game_lost"],
    ["memory_permission", "memory_permission_denied", "not_allowed"],
    ["memory_permission", "memory_read_failed", "memory"],
    ["authorization_discovery", "authorization_not_found", "sign_in"],
    ["authorization_discovery", "authorization_unconfirmed", "unconfirmed"],
    ["authorization_discovery", "authorization_ambiguous", "two_sign_ins"],
    ["endpoint_fetch", "inventory_request_failed", "server"],
    ["endpoint_fetch", "inventory_response_too_large", "too_large"],
    ["schema_validation", "snapshot_invalid", "format"],
    // A code from a newer TennoScope: said by its step, or as a read that failed.
    ["schema_validation", "a_code_from_a_newer_tennoscope", "format"],
    ["a_newer_step", "a_code_from_a_newer_tennoscope", "unknown"],
  ];
  const seen = new Set<string>();
  for (const [stage, code, want] of cases) {
    const f = readerFault(withStages([...READY.slice(0, 1), ...failed(stage, code)]));
    assert.equal(f?.kind, want, code);
    // MyOrbiter's words, never TennoScope's (its message has a process number in it).
    assert.ok(!f!.words.includes("pid") && !f!.short.includes("pid"), code);
    assert.match(f!.details!, /TennoScope's words/, `${code}: its own words only under Details`);
    assert.ok(f!.sidebar && f!.banner && f!.notice, `${code} is said everywhere`);
    seen.add(f!.words);
  }
  // Each kind its own words (format twice: by code and by its step).
  assert.equal(seen.size, cases.length - 1);
});

test("a TennoScope before the codes: each step is said by the step and its state", () => {
  const old = (stages: AcquisitionStage[]) => signs({ readAt: NOW - 1_000 }, { report: report({ acquisition_stages: stages, bridge: undefined }) });
  assert.equal(kind(old(failed("game_discovery", undefined))), "game_lost");
  assert.equal(kind(old(failed("memory_permission", undefined))), "memory");
  // (A sign-in not found waits on a read since the sign-in not having come.)
  assert.equal(kind(signs({}, { report: report({ acquisition_stages: failed("authorization_discovery", undefined, "degraded"), bridge: undefined }) })), "sign_in");
  assert.equal(kind(old(failed("authorization_discovery", undefined))), "two_sign_ins");
  assert.equal(kind(old(failed("endpoint_fetch", undefined))), "server");
  assert.equal(kind(old(failed("schema_validation", undefined))), "format");
  // No step went wrong: then it's the version that is said.
  assert.equal(kind(old(READY)), "other_version");
  assert.equal(stageKind({ stage: "game_discovery", state: "idle", message: "Warframe is not running" }), null);
  // The game not up yet is no fault, whatever state a TennoScope gives it.
  for (const code of ["game_not_running", "launcher_running", "ready"]) for (const state of ["idle", "degraded", "failed"] as const) assert.equal(stageKind({ stage: "game_discovery", state, code, message: "x" }), null, `${code} ${state}`);
});

test("the Linux limit on reading another program gets its own advice", () => {
  const denied = failed("memory_permission", "memory_permission_denied");
  assert.doesNotMatch(readerFault(withStages(denied))!.words, /ptrace_scope/);
  assert.match(readerFault(withStages(denied, { ptraceScope: 1 }))!.words, /sudo sysctl kernel\.yama\.ptrace_scope=0/);
  assert.doesNotMatch(readerFault(withStages(denied, { ptraceScope: 0 }))!.words, /ptrace_scope/);
});

test("a sign-in not found counts two minutes after the game's log says signed in, once MyOrbiter asked since", () => {
  const notFound = failed("authorization_discovery", "authorization_not_found", "degraded");
  // At the login screen: the game's log hasn't said signed in.
  assert.equal(kind(withStages(notFound, { signedInAt: null })), null);
  // Signed in a minute ago: still the sign-in's time.
  assert.equal(kind(withStages(notFound, { signedInAt: NOW - 60_000, askedAt: NOW - 30_000 })), null);
  // Signed in long enough, but not asked since (the ask was at the login screen).
  assert.equal(kind(withStages(notFound, { askedAt: SIGNED_IN - 1_000 })), null);
  assert.equal(kind(withStages(notFound, { askedAt: null })), null);
  // Asked just now: its outcome isn't in yet.
  assert.equal(kind(withStages(notFound, { askedAt: NOW - ASK_GRACE_MS + 1 })), null);
  // A read came since the sign-in and a later one didn't find it: still said (the read on screen stands).
  assert.equal(kind(withStages(notFound, { readAt: SIGNED_IN + 1_000 })), "sign_in");
  // All of it: a fault.
  const f = readerFault(withStages(notFound))!;
  assert.equal(f.kind, "sign_in");
  assert.equal(f.tone, "warn");
  assert.match(f.words, /game update/);
  assert.match(f.words, /Report a bug/);
  assert.equal(kind(withStages(notFound, { signedInAt: NOW - SIGN_IN_GRACE_MS, askedAt: NOW - SIGN_IN_GRACE_MS })), "sign_in");
  // A sign-in found but not confirmed waits the same way.
  const unconfirmed = failed("authorization_discovery", "authorization_unconfirmed", "degraded");
  assert.equal(kind(withStages(unconfirmed, { signedInAt: null })), null);
  assert.equal(kind(withStages(unconfirmed)), "unconfirmed");
  // A failure that isn't the login screen counts at once.
  assert.equal(kind(withStages(failed("schema_validation", "snapshot_invalid"), { signedInAt: null, askedAt: null })), "format");
});

test("only a read that is due is checked: Full mode, the game running", () => {
  const bad = failed("schema_validation", "snapshot_invalid");
  assert.equal(kind(signs({}, { report: report({ acquisition_stages: bad, setup: { access_mode: "overlay" } }) })), null);
  assert.equal(kind(signs({}, { report: report({ acquisition_stages: bad, game_running: false }) })), null);
});

test("no item list: TennoScope can't read anything", () => {
  const f = readerFault(signs({ readAt: NOW - 1_000 }, { report: report({ health: { catalog: { state: "failed", message: "catalog download failed" } } }) }))!;
  assert.equal(f.kind, "no_items");
  assert.equal(f.details, "catalog download failed");
});

test("signed in, asked, and the inventory still from before this session: an old read", () => {
  // No step says why (none written yet, or the game's step idle), the ask long enough ago.
  const noSteps = (over: Partial<FaultSigns> = {}) => signs(over, { report: report({ acquisition_stages: undefined }) });
  const old = readerFault(noSteps())!;
  assert.equal(old.kind, "old_read");
  // Said on the sidebar, the dot and the banner; no notice.
  assert.deepEqual([old.sidebar, old.banner, old.notice], [true, true, false]);
  assert.equal(kind(withStages([{ stage: "game_discovery", state: "idle", code: "game_not_running", message: "x" }])), "old_read");
  // About a minute after the ask: the read, MyOrbiter's 20 s look for new data, its reload.
  assert.equal(kind(noSteps({ askedAt: NOW - 59_000 })), null);
  assert.equal(kind(noSteps({ askedAt: NOW - 60_000 })), "old_read");
  // Every step ready: a read in this game run worked and isn't loaded yet. Not an old read.
  assert.equal(kind(signs()), null);
  // No inventory at all is the first start's to say.
  assert.equal(kind(noSteps({ readAt: null })), null);
  assert.equal(kind(noSteps({ signedInAt: null })), null);
});

test("a missing copy inside MyOrbiter is said with its path and what to do; a build without one keeps the old words", () => {
  const path = "C:\\Users\\ExamplePlayer\\AppData\\Local\\myorbiter\\tennoscope\\tennoscope.exe";
  const gone = readerFault(signs({}, { running: false, binary: null, bundledMissing: path, report: null }))!;
  assert.equal(gone.kind, "no_program", "the same kind, so it is said in the same places");
  assert.equal(gone.short, "TennoScope missing");
  assert.ok(gone.words.includes(path) && /antivirus/.test(gone.words) && /quarantine/.test(gone.words) && /allow it, or reinstall MyOrbiter/.test(gone.words) && !/reopen/.test(gone.words), gone.words);
  assert.ok(!/Choose its program/.test(gone.words), gone.words);
  assert.deepEqual([gone.sidebar, gone.banner, gone.notice], [true, false, false]);
  // No copy expected (no folder, or a path chosen in Settings): the old message.
  for (const bundledMissing of [null, undefined]) {
    const old = readerFault(signs({}, { running: false, binary: null, bundledMissing, report: null }))!;
    assert.equal(old.short, "No TennoScope");
    assert.match(old.words, /Choose its program in Settings, TennoScope\./);
  }
  // Found some other way (the status then says nothing is missing): not a fault.
  assert.equal(kind(signs({}, { running: false, binary: "/opt/tennoscope", bundledMissing: null, report: null })), null);
});

test("TennoScope not running, or not answering, is said as that", () => {
  assert.equal(kind(signs({}, { running: false, binary: null, report: null })), "no_program");
  assert.equal(kind(signs({}, { running: false, gaveUp: true, report: null })), "gave_up");
  // Between starts: not news.
  assert.equal(kind(signs({}, { running: false, report: null })), null);
  const none = (noReport: NoReportKind | null, over: Partial<FaultSigns> = {}) => kind(signs(over, { report: null, noReport }));
  // Just started: its first report is on the way.
  for (const k of ["stale", "unreadable", "no_folder", "no_file", "gone", null] as const) assert.equal(none(k, { runningSince: NOW - REPORT_GRACE_MS + 1 }), null, String(k));
  assert.equal(none("stale"), "stale");
  assert.equal(none("unreadable"), "unreadable");
  assert.equal(none("no_folder"), "no_folder");
  assert.equal(none("no_file"), "silent");
  assert.equal(none("gone"), "silent");
  assert.equal(none(null), "silent");
  // TennoScope absent, stopped or silent: the sidebar, the dot and the panel, never a banner on
  // every page; a notice only for one that can't be found (gave_up has its own, the store's).
  const flags = (k: FaultKind, f = readerFault(k === "no_program" ? signs({}, { running: false, binary: null, report: null }) : k === "gave_up" ? signs({}, { running: false, gaveUp: true, report: null }) : signs({}, { report: null }))!) => [f.kind, f.sidebar, f.banner, f.notice];
  assert.deepEqual(flags("no_program"), ["no_program", true, false, false]);
  assert.deepEqual(flags("gave_up"), ["gave_up", true, false, false]);
  assert.deepEqual(flags("silent"), ["silent", true, false, false]);
  for (const k of ["stale", "unreadable", "no_folder"] as const) {
    const f = readerFault(signs({}, { report: null, noReport: k }))!;
    assert.deepEqual([f.kind, f.sidebar, f.banner, f.notice], [k, true, true, true], k);
  }
  // The clock set back clears by itself: said only on the panel and the dot.
  const clock = readerFault(signs({ runningSince: NOW }, { report: null, noReport: "ahead" }))!;
  assert.equal(clock.kind, "clock");
  assert.ok(!clock.sidebar && !clock.banner && !clock.notice);
});

test("another version of TennoScope is said on the panel and the dot, and nowhere a read is said", () => {
  for (const bridge of [undefined, 0, 2]) {
    const f = readerFault(signs({ readAt: NOW - 1_000 }, { report: report({ bridge }) }))!;
    assert.equal(f.kind, "other_version", String(bridge));
    assert.ok(!f.sidebar && !f.banner && f.notice);
    assert.equal(f.tone, "warn");
  }
  // A fault of the read comes first.
  assert.equal(kind(signs({}, { report: report({ bridge: 2, acquisition_stages: failed("endpoint_fetch", "inventory_request_failed") }) })), "server");
});

test("tones: a read that can't work is bad; one still waiting on the player, or the version, a warning", () => {
  const warn: FaultKind[] = ["sign_in", "unconfirmed", "old_read", "clock", "other_version", "silent"];
  const words = src("src/lib/core/readerFault.ts");
  for (const k of warn) assert.match(words, new RegExp(`  ${k}: \\{ short: "[^"]+", words: [^\\n]+, tone: "warn" \\}`), k);
  assert.equal((words.match(/tone: "warn" \}/g) ?? []).length, warn.length);
});

test("every kind has a few words for the sidebar and a sentence or two", () => {
  const words = src("src/lib/core/readerFault.ts");
  const rows = [...words.matchAll(/^  (\w+): \{ short: "([^"]+)", words: (?:"([^"]+)"|`([^`]+)`)/gm)];
  assert.equal(rows.length, 20, "one row per kind");
  for (const [, k, short, plain, tpl] of rows) {
    // The sidebar's line has room for about twenty characters.
    assert.ok(short.length <= 20, `${k}: "${short}"`);
    const w = plain ?? tpl;
    assert.ok(w.length <= 240, `${k}: short enough for the banner`);
    assert.ok(!/\b(I|we|you'll|she|her)\b/.test(w.replace(/\$\{[^}]+\}/g, "")), `${k}: neutral voice`);
  }
});

test("Sync ends with why: a fault that holds after its ask, never the old read it is waiting to replace", () => {
  const asked = NOW - ASK_GRACE_MS;
  const bad = withStages(failed("endpoint_fetch", "inventory_request_failed"), { askedAt: null });
  assert.equal(syncFault(bad, asked)?.kind, "server");
  assert.equal(syncFault(bad, NOW - 1_000), null, "too early");
  // A sign-in not found counts from this ask.
  const notFound = withStages(failed("authorization_discovery", "authorization_not_found", "degraded"), { askedAt: null });
  assert.equal(syncFault(notFound, asked)?.kind, "sign_in");
  // A read since the sign-in doesn't make Sync wait out a sign-in this ask didn't find.
  assert.equal(syncFault(withStages(failed("authorization_discovery", "authorization_not_found", "degraded"), { askedAt: null, readAt: SIGNED_IN + 1_000 }), asked)?.kind, "sign_in");
  // The old read is what Sync waits for a new one of; the version doesn't stop a read.
  assert.equal(syncFault(signs({ askedAt: null }), NOW - 60_000), null);
  assert.equal(syncFault(signs({ readAt: NOW - 1_000 }, { report: report({ bridge: 0 }) }), asked), null);
});

test("signed in at: the session's start plus the uptime at the game log's line", () => {
  assert.equal(signedInAt({ session_start: 1_793_812_080, signed_in: 95 }), 1_793_812_175_000);
  assert.equal(signedInAt({ session_start: 1_793_812_080, signed_in: null }), null);
  assert.equal(signedInAt({ session_start: null, signed_in: 95 }), null);
  assert.equal(signedInAt(null), null);
});

test("the report's steps come through whole, with their codes, or not at all", () => {
  const base = { at: 1, game_running: true, setup: { access_mode: "full" }, bridge: 1 };
  const withSteps = (acquisition_stages: unknown) => ({ ...base, health: { acquisition_stages } });
  const stages = [...READY.slice(0, 2), ...failed("authorization_discovery", "authorization_not_found", "degraded")];
  const r = reportOf(withSteps(stages))!;
  assert.deepEqual(r.acquisition_stages, stages);
  assert.equal(r.bridge, 1);
  // Without codes (an older TennoScope) they still come through.
  const plain = stages.map(({ code: _code, ...s }) => s);
  assert.deepEqual(reportOf(withSteps(plain))!.acquisition_stages, plain);
  // One row in another shape: the list is left out, the rest of the report reads.
  for (const bad of [5, "x", [5], [{ ...stages[0], state: "broken" }], [{ ...stages[0], code: 5 }], [{ ...stages[0], message: null }], [{ ...stages[0], stage: "x".repeat(65) }]]) {
    const out = reportOf(withSteps(bad));
    assert.ok(out, JSON.stringify(bad));
    assert.equal(out.acquisition_stages, undefined, JSON.stringify(bad));
  }
  assert.equal(reportOf({ ...base, health: {}, bridge: "1" })!.bridge, undefined);
});

test("why there is no report comes through when there is none, and an unreadable report reads as unreadable", () => {
  const st = { binary: "/opt/tennoscope", running: true, started_by_myorbiter: true };
  assert.equal(statusOf({ ...st, report: null, no_report: "stale" })?.no_report, "stale");
  assert.equal(statusOf({ ...st, report: null, no_report: "made_up" as NoReportKind })?.no_report, null);
  assert.equal(statusOf({ ...st, report: "junk" as unknown as TennoscopeReport })?.no_report, "unreadable");
  // An older MyOrbiter side that doesn't say: nothing is made up.
  assert.equal(statusOf({ ...st, report: null })?.no_report, undefined);
});

test("App says each fault in its five places, and the panel shows TennoScope's words only under Details", () => {
  const app = src("src/App.svelte");
  assert.match(app, /else if \(fault\?\.sidebar\) items\.push\(\{ label: "Inventory", value: fault\.short/);
  assert.match(app, /if \(fault\?\.tone === "bad"\) return "bad";/);
  assert.match(app, /\{#if fault\?\.banner\}\s*<div class="stale" role="status" data-fault=\{fault\.kind\}>/);
  assert.match(app, /abort: stop,/);
  assert.match(app, /throw new JobError\("Not read", `\$\{failedRead\.short\}: \$\{failedRead\.words\}`\)/);
  // Once a game session, whatever the kind.
  assert.match(app, /const key = String\(session \?\? "-"\);/);
  assert.match(app, /if \(settings\.notify\.tennoscope\) tell\("tennoscope", "TennoScope", `\$\{f\.short\}: \$\{f\.words\}`\);/);
  const sheet = src("src/lib/TennoscopeSheet.svelte");
  assert.match(sheet, /<details class="small"><summary>Details<\/summary><p class="dim">TennoScope says: <code>\{fault\.details\}<\/code><\/p><\/details>/);
  // The log says the kind, never TennoScope's text.
  assert.match(app, /`inventory not read: \$\{kind\}`/);
});

test("the demo's stand-ins: one shows a read that failed over the demo's inventory, the others no fault of the read", async () => {
  const { STAND_INS, standInKeepsData, standInStatus } = await import("../src/lib/core/standIn");
  const at = (k: (typeof STAND_INS)[number], over: Partial<FaultSigns> = {}) => {
    const st = statusOf(standInStatus(k, NOW))!;
    return kind(signs({ signedInAt: null, askedAt: null, readAt: standInKeepsData(k) ? NOW - 60_000 : null, runningSince: NOW - 5_000, ...over }, { binary: st.binary, noReport: st.no_report ?? null, report: st.report }));
  };
  assert.equal(at("readfails"), "format");
  assert.ok(standInKeepsData("readfails"));
  for (const k of STAND_INS.filter((x) => x !== "readfails")) {
    assert.equal(at(k), null, k);
    assert.equal(standInKeepsData(k), false, k);
  }
  // Each one writes the shape this MyOrbiter reads.
  for (const k of STAND_INS.filter((x) => x !== "silent")) assert.equal(standInStatus(k, NOW).report?.bridge, BRIDGE, k);
});

test("the demo's TennoScope has nothing to say: its shape, every read fine, never signed in", () => {
  const demo = statusOf(JSON.parse(src("demo/dev-tennoscope.json")))!;
  assert.equal(demo.report?.bridge, BRIDGE);
  const mission = JSON.parse(src("demo/dev-mission.json"));
  const at: number = JSON.parse(src("demo/meta.json")).now;
  assert.equal(readerFault(signs({ now: at, signedInAt: signedInAt(mission), askedAt: null, readAt: at - 240_000, runningSince: at - 600_000 }, { binary: demo.binary, report: demo.report })), null);
  // The generator writes it the same way.
  assert.match(src("scripts/demo-data.mjs"), /    pid: 4242,\n    bridge: 1,\n/);
});

test("a silent TennoScope MyOrbiter started isn't met with closing one the player started", () => {
  const theirs = readerFault(signs({}, { report: null, noReport: "no_file" }))!;
  assert.equal(theirs.kind, "silent");
  assert.match(theirs.words, /Close a TennoScope you started yourself/);
  const ours = readerFault(signs({}, { report: null, noReport: "no_file", ours: true }))!;
  assert.equal(ours.kind, "silent");
  assert.doesNotMatch(ours.words, /Close a TennoScope you started yourself/);
  assert.match(ours.words, /The TennoScope MyOrbiter started runs but doesn't answer it/);
  assert.match(ours.words, /Report a bug \(Shift\+F1\)/);
  // The page passes whose it is.
  assert.match(src("src/App.svelte"), /report: ts\.report, ours: ts\.status\.started_by_myorbiter \}/);
  // Given up: the panel says why (a refused start's cause, or its log's); no log to go and read.
  const gave = readerFault(signs({}, { running: false, gaveUp: true, report: null }))!;
  assert.match(gave.words, /keeps stopping or won't start/);
  assert.match(gave.words, /Start it from the TennoScope panel, which says why\./);
});

test("the panel's unpatched-build warning waits for a first report as readerFault does, and never names the copy MyOrbiter started", () => {
  const base = { now: NOW, running: true, hasReport: false, noReport: "no_file" as NoReportKind | null, runningSince: NOW - REPORT_GRACE_MS, ours: false, bundled: false };
  assert.equal(unpatchedShown(base), true, "45 s and no report: a build that never reports");
  // Just started: a TennoScope that hasn't written yet, or an old run's file, isn't a build to replace.
  for (const noReport of ["no_file", "gone", null] as const) assert.equal(unpatchedShown({ ...base, noReport, runningSince: NOW - REPORT_GRACE_MS + 1 }), false, String(noReport));
  assert.equal(unpatchedShown({ ...base, runningSince: null }), false);
  assert.equal(unpatchedShown({ ...base, noReport: "gone" }), true);
  assert.equal(unpatchedShown({ ...base, noReport: null }), true);
  // Said as what it is elsewhere, or nothing to say.
  for (const noReport of ["stale", "unreadable", "no_folder", "ahead"] as const) assert.equal(unpatchedShown({ ...base, noReport }), false, noReport);
  assert.equal(unpatchedShown({ ...base, hasReport: true }), false);
  assert.equal(unpatchedShown({ ...base, running: false }), false);
  // The copy inside MyOrbiter, started by MyOrbiter, is the patched build: its silence is "silent".
  assert.equal(unpatchedShown({ ...base, ours: true, bundled: true }), false);
  assert.equal(unpatchedShown({ ...base, ours: true, bundled: false }), true, "a program chosen in Settings may be unpatched");
  assert.equal(unpatchedShown({ ...base, ours: false, bundled: true }), true, "one the player started may be another build");
});
