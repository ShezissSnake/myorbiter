// The words for a TennoScope that comes inside MyOrbiter but is gone (core/tsMissing.ts), and the
// pages that carry them: the panel names the path as plain text and says what to do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MISSING_LEAD, MISSING_TAIL, missingPath, missingWords } from "../src/lib/core/tsMissing";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const PATH = "/home/user/myorbiter/tennoscope/tennoscope.exe";

test("the path is named only when the status says the copy is missing", () => {
  assert.equal(missingPath({ bundled_missing: true, bundled_path: PATH }), PATH);
  assert.equal(missingPath({ bundled_missing: false, bundled_path: PATH }), null, "a copy that is there");
  assert.equal(missingPath({ bundled_missing: true, bundled_path: null }), null);
  assert.equal(missingPath({ bundled_path: PATH }), null, "a status from an older MyOrbiter side");
  assert.equal(missingPath(null), null);
});

test("the message names the path, the antivirus, the quarantine and both ways on", () => {
  const w = missingWords(PATH);
  assert.equal(w, `${MISSING_LEAD} ${PATH}. ${MISSING_TAIL}`);
  for (const part of [PATH, "antivirus may have removed it", "quarantine", "allow it, or reinstall MyOrbiter"]) assert.ok(w.includes(part), part);
  // A restored copy is found while MyOrbiter runs (companion.rs `find_binary` looks each time): no restart asked for.
  assert.doesNotMatch(w, /reopen|restart/i);
});

test("the panel shows the path as selectable text, the old words stay for a build without a copy, and nothing opens a folder", () => {
  const sheet = src("src/lib/TennoscopeSheet.svelte");
  assert.match(sheet, /\{:else if gone\}\{MISSING_LEAD\} <code class="path">\{gone\}<\/code> \{MISSING_TAIL\}\{:else if ts\.status\.custom\}[^{]*<code class="path">\{ts\.status\.custom\}<\/code>[^{]*\{:else\}MyOrbiter couldn't find TennoScope\. Set its program in Settings\./);
  assert.match(sheet, /code\.path \{[^}]*user-select: text/);
  const settings = src("src/lib/SettingsSheet.svelte");
  assert.match(settings, /<span class="dim">Missing:<\/span> \{tsMissing\}\{:else\}<span class="dim">Not found<\/span>/);
  // A program chosen in Settings that went away while MyOrbiter runs (the status has it, and no program found) is said missing too.
  assert.match(settings, /\{#if tsStatus\?\.custom\}\{#if !tsStatus\.binary\}<span class="dim">Missing:<\/span> \{\/if\}\{tsStatus\.custom\}/);
  assert.ok(!/@html/.test(sheet + settings));
});

test("the Rust side's words are the page's", () => {
  const rs = src("src-tauri/src/companion.rs");
  assert.ok(rs.includes(`"The TennoScope inside MyOrbiter is missing: {}. ${MISSING_TAIL}"`));
});
