// A Windows player whose TennoScope is gone (core/tsMissing.ts): every place says where it was looked
// for and the way on that works on an installed build (install MyOrbiter again, after allowing it in
// Windows Security). The Settings way stays beside it, for a build bundled without its copy (a local
// `npm run tauri build`, a package made the same way), which this can't tell from an install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LOST_LEAD, LOST_NO_PLACE, LOST_TAIL_ELSEWHERE, LOST_TAIL_WINDOWS, lostCopy, lostWords, MISSING_TAIL, MISSING_TAIL_ELSEWHERE, MISSING_TAIL_WINDOWS, missingTailFor, missingWords } from "../src/lib/core/tsMissing";
import { readerFault, type FaultSigns } from "../src/lib/core/readerFault";
import { firstStart, type Signs } from "../src/lib/core/firstStart";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const PATH = "C:\\Users\\ExamplePlayer\\AppData\\Local\\myorbiter\\tennoscope\\tennoscope.exe";
const NONE = { binary: null, custom: null, bundled_missing: false, bundled_path: PATH };

test("a build installed with a TennoScope that has none at all is told apart from a development build", () => {
  assert.deepEqual(lostCopy({ ...NONE, bundled_expected: true }), { path: PATH });
  assert.deepEqual(lostCopy({ ...NONE, bundled_expected: true, bundled_path: null }), { path: null }, "MyOrbiter couldn't tell its own folder");
  assert.equal(lostCopy({ ...NONE, bundled_expected: false }), null, "a development build keeps the words that point to Settings");
  assert.equal(lostCopy(NONE), null, "a status from an older MyOrbiter side");
  assert.equal(lostCopy({ ...NONE, bundled_expected: true, bundled_missing: true }), null, "the file alone is gone: the missing words say it");
  assert.equal(lostCopy({ ...NONE, bundled_expected: true, binary: "C:\\x\\tennoscope.exe" }), null, "one was found");
  assert.equal(lostCopy({ ...NONE, bundled_expected: true, custom: "C:\\x\\tennoscope.exe" }), null, "a program chosen in Settings is the player's own to fix");
  assert.equal(lostCopy(null), null);
});

test("the words name where it was looked for and say to install again, allowing it in Windows Security first", () => {
  const win = lostWords({ path: PATH }, true);
  assert.equal(win, `${LOST_LEAD} ${PATH}. ${LOST_TAIL_WINDOWS}`);
  for (const part of [PATH, "Run MyOrbiter's installer again", "Windows Security", "allow it there first", "Virus & threat protection, then Protection history"]) assert.ok(win.includes(part), part);
  assert.ok(win.includes("or choose its program in Settings, TennoScope"), win);
  assert.ok(lostWords({ path: PATH }, false).includes("or choose its program in Settings, TennoScope"));
  assert.equal(lostWords({ path: null }, true), `${LOST_NO_PLACE} ${LOST_TAIL_WINDOWS}`);
  assert.equal(lostWords({ path: PATH }, false), `${LOST_LEAD} ${PATH}. ${LOST_TAIL_ELSEWHERE}`);
  assert.doesNotMatch(lostWords({ path: PATH }, false), /Windows/);
});

test("the reader fault, the first start and the TennoScope panel say it, with the Settings way beside it", () => {
  const fs: FaultSigns = { now: 1, status: { supported: true, running: false, binary: null, bundledLost: { path: PATH }, gaveUp: false, noReport: null, report: null }, runningSince: null, signedInAt: null, askedAt: null, readAt: null, ptraceScope: null };
  const f = readerFault(fs)!;
  assert.equal(f.kind, "no_program");
  assert.equal(f.short, "TennoScope missing");
  assert.equal(f.words, lostWords({ path: PATH }));
  assert.match(f.words, /or choose its program in Settings, TennoScope/);
  const s: Signs = { now: 1, status: { supported: true, running: false, binary: null, bundledLost: { path: PATH }, report: null }, tsError: null, since: 1, runningSince: null, asked: null, gameSince: null, signedInSince: null, log: { found: true, signedIn: false }, pickup: { error: null, entries: 0, observedAt: null }, ptraceScope: null };
  const st = firstStart(s);
  assert.equal(st.stage, "TennoScope is missing");
  assert.equal(st.reason, `${LOST_LEAD} ${PATH}`);
  assert.match(st.todo, /Reinstall MyOrbiter to put it back, or choose its program in Settings, TennoScope\. Then try again, or finish later/);
  assert.deepEqual(st.actions, ["retry", "settings"], "the same ways on as a missing file");
  assert.match(st.todo, /or choose its program in Settings, TennoScope/);
  assert.equal(firstStart({ ...s, status: { ...s.status!, bundledLost: { path: null } } }).reason, LOST_NO_PLACE.replace(/\.$/, ""));
  const app = src("src/App.svelte");
  assert.equal(app.match(/binary: ts\.status\.binary, bundledLost: lostCopy\(ts\.status\), bundledMissing: missingPath\(ts\.status\),/g)?.length, 2, "both the setup's signs and the fault's");
  const sheet = src("src/lib/TennoscopeSheet.svelte");
  assert.match(sheet, /\{:else if lost\}\{#if lost\.path\}\{LOST_LEAD\} <code class="path">\{lost\.path\}<\/code>\.\{:else\}\{LOST_NO_PLACE\}\{\/if\} \{lostTailFor\(onWindows\)\}\{:else if gone\}/);
});

test("the missing words name Windows Security's Protection history on Windows, and the reinstall comes after allowing it", () => {
  assert.equal(missingTailFor(true), MISSING_TAIL_WINDOWS);
  assert.equal(missingTailFor(false), MISSING_TAIL_ELSEWHERE);
  assert.equal(MISSING_TAIL, MISSING_TAIL_ELSEWHERE, "these tests run off Windows");
  for (const part of ["antivirus may have removed it", "quarantine", "Windows Security: Virus & threat protection, then Protection history", "allow it there and reinstall MyOrbiter by running its installer again"]) assert.ok(MISSING_TAIL_WINDOWS.includes(part), part);
  assert.ok(missingWords(PATH, true).includes(PATH) && missingWords(PATH, true).endsWith(MISSING_TAIL_WINDOWS));
  assert.match(src("src/lib/help/settings.ts"), /Missing: restore or allow it in your antivirus, or reinstall\./);
});

test("the Rust side's words are the page's, on both systems", () => {
  const rs = src("src-tauri/src/companion.rs");
  assert.ok(rs.includes(`"The TennoScope inside MyOrbiter is missing: {}. ${MISSING_TAIL_WINDOWS}"`));
  assert.ok(rs.includes(`"The TennoScope inside MyOrbiter is missing: {}. ${MISSING_TAIL_ELSEWHERE}"`));
  assert.ok(rs.includes(`"${LOST_LEAD} {}."`));
  assert.ok(rs.includes(`"${LOST_NO_PLACE}"`));
  assert.ok(rs.includes(`"${LOST_TAIL_WINDOWS}"`));
  assert.ok(rs.includes(`"${LOST_TAIL_ELSEWHERE}"`));
  // Set from what the build is, as MyOrbiter opens.
  assert.match(src("src-tauri/src/lib.rs"), /expect_bundled\(companion::carries_copy\(cfg!\(debug_assertions\), std::env::consts::OS, tauri::utils::platform::bundle_type\(\)\.is_some\(\)\)\)/);
});

test("with TennoScope missing, the banner over the pages says why there's no inventory, not that it fills in soon", async () => {
  const { NO_INVENTORY_TS_MISSING } = await import("../src/lib/core/tsMissing");
  assert.equal(NO_INVENTORY_TS_MISSING, "No inventory: TennoScope is missing, so nothing reads it until it's back. Set up says how to get it back.");
  const app = src("src/App.svelte");
  // The no_program fault raises no banner of its own (readerFault.ts NO_BANNER), so the plain one says it.
  assert.match(app, /: tsUnsupported \? "No inventory: TennoScope, which reads it from the game, doesn't run on macOS\." : fullModeOff\(mkt\.fullMode, true\) \? FULL_MODE_OFF : fault\?\.kind === "no_program" \? NO_INVENTORY_TS_MISSING : "No inventory yet: your collection fills in as soon as TennoScope reads it from the game\."\}/);
  assert.match(app, /\{#if !noTennoScope\}<button class="link" onclick=\{\(\) => \(showTennoscope = true\)\}>Set up<\/button>\{\/if\}/, "the button the words name");
});

test("Sync never says Up to date while TennoScope is missing", async () => {
  const { SYNC_NO_TENNOSCOPE } = await import("../src/lib/core/syncWord");
  assert.equal(SYNC_NO_TENNOSCOPE, "No TennoScope", "the no_program fault's own short word (readerFault.ts), no wider than Full mode off");
  const app = src("src/App.svelte");
  assert.match(app, /const syncNoTennoScope = \$derived\(fault\?\.kind === "no_program"\);/);
  // The sync itself still reloads the saved data as before, then ends with the word.
  assert.match(app, /if \(error\) throw new JobError\("Not read", loadProblem\(error\)\);\s*if \(syncNoTennoScope\) return SYNC_NO_TENNOSCOPE;\s*return syncFullModeOff \? SYNC_FULL_MODE_OFF : syncNothingRead \? SYNC_NOTHING_READ : "Up to date";/);
  // Between syncs: the word while it lasts, and back to the usual words once TennoScope is found.
  assert.match(app, /idleWord=\{syncNoTennoScope \? SYNC_NO_TENNOSCOPE : syncIdleWord\(syncEnd, !!error, !!bundle, syncFullModeOff, syncNothingRead\)\}/);
  assert.match(app, /sizer=\{\["Waiting…", "Up to date", "Not synced", SYNC_FULL_MODE_OFF, SYNC_NO_TENNOSCOPE, SYNC_NOTHING_READ\]\}/);
  // The tooltip gives the fault's words.
  assert.match(app, /title=\{`\$\{syncNoTennoScope && fault \? `\$\{fault\.words\}\\n\\n` : ""\}\$\{syncStep/);
});

test("the first start's question and the setup's first step don't say there's nothing to install while the copy is known missing", async () => {
  const { copyAbsent, absentWords } = await import("../src/lib/core/tsMissing");
  assert.deepEqual(copyAbsent({ ...NONE, bundled_missing: true }), { path: PATH, lost: false }, "the file alone is gone");
  assert.deepEqual(copyAbsent({ ...NONE, bundled_expected: true }), { path: PATH, lost: true }, "its whole folder is gone");
  assert.equal(copyAbsent({ ...NONE, binary: PATH }), null, "there");
  assert.equal(copyAbsent(NONE), null, "a development build: nothing known missing");
  assert.equal(absentWords({ path: PATH, lost: false }), `The TennoScope that comes inside MyOrbiter is missing from ${PATH}.`);
  // No copy at all claims no more than the lost-copy words: a build bundled without one gets them too.
  assert.equal(absentWords({ path: PATH, lost: true }), `${LOST_LEAD} ${PATH}.`);
  assert.equal(absentWords({ path: null, lost: true }), LOST_NO_PLACE);
  const first = src("src/lib/FirstRun.svelte");
  assert.match(first, /const absent = \$derived\(copyAbsent\(ts\.status\)\);/);
  assert.match(first, /<p>\{#if absent\}\{absentWords\(absent\)\} You can still choose now: the TennoScope panel says how to get it back\.\{:else\}TennoScope comes inside MyOrbiter: there is nothing to download or install\.\{\/if\} It reads the game for MyOrbiter, and each choice is what it may read\.<\/p>/);
  const wizard = src("src/lib/SetupWizard.svelte");
  assert.match(wizard, /<p class="prose">\{#if absent\}\{absentWords\(absent\)\} The TennoScope panel says how to get it back\.\{:else\}TennoScope comes inside MyOrbiter: there is nothing to download or install\.\{\/if\} It reads the game for MyOrbiter\./);
});

test("Full mode greyed out with no TennoScope found says why and where to look", async () => {
  const { FULL_MODE_NO_TENNOSCOPE } = await import("../src/lib/core/tsMissing");
  assert.equal(FULL_MODE_NO_TENNOSCOPE, "TennoScope is missing, so this can't be changed yet: the TennoScope panel says how to get it back.");
  const fm = src("src/lib/FullMode.svelte");
  assert.match(fm, /const noProgram = \$derived\(!!ts\.status && ts\.status\.supported !== false && !ts\.running && !ts\.status\.binary\);/);
  // The switch (Settings), the button's tooltip and the line under it (the setup, the TennoScope panel).
  assert.match(fm, /\{#if !ready\}<span class="state">\{noProgram \? FULL_MODE_NO_TENNOSCOPE : "TennoScope has to be running to change it\."\}<\/span>/);
  assert.match(fm, /title=\{ready \? "TennoScope then reads your inventory from the game" : noProgram \? FULL_MODE_NO_TENNOSCOPE : "TennoScope has to be running first"\}/);
  assert.match(fm, /\{#if !ready\}<p class="dim small">\{noProgram \? FULL_MODE_NO_TENNOSCOPE : "TennoScope has to be running first\."\}<\/p>\{\/if\}/);
});

test("the setup's Use defaults says nothing untrue while the copy is known missing", async () => {
  const { defaultsTitle } = await import("../src/lib/core/setupWizard");
  const access = defaultsTitle("access", false, true);
  assert.equal(access, "Leave Full mode as it is and go on (it is off for a new install, and it can't be changed until TennoScope is found)");
  assert.doesNotMatch(access, /its own button/);
  const basics = defaultsTitle("basics", false, true);
  assert.equal(basics, "Keep these as they are and finish: TennoScope starts with MyOrbiter once it is found, notifications pop up unless you turned them off, and the update channel stays as it is");
  // Unchanged elsewhere: with the copy there, and on a console or macOS.
  assert.equal(defaultsTitle("access", false, false), defaultsTitle("access", false));
  assert.equal(defaultsTitle("basics", true, true), defaultsTitle("basics", true));
  assert.match(src("src/lib/SetupWizard.svelte"), /defaultsTitle\(step, noTennoScope, !!absent\)/);
});
