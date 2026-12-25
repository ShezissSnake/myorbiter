// MyOrbiter and TennoScope talk through files in the player's runtime folder, and each side writes
// the files' names in its own source: MyOrbiter in bridge.rs, presence.rs and companion.rs,
// TennoScope in its orbiter_bridge.rs. Nothing links the two at build time, so a name changed on
// one side only would show as an overlay or a status that goes quiet, with no error. This test
// reads both sides' sources as text and holds the two lists of names to each other.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const OURS = ["src-tauri/src/bridge.rs", "src-tauri/src/presence.rs", "src-tauri/src/companion.rs"];
const THEIRS = ["tennoscope/app/src-tauri/src/orbiter_bridge.rs"];

/** Files in the runtime folder that one side uses on purpose and the other never reads. */
const OURS_ALONE: Record<string, string> = {
  // companion.rs remembers the TennoScope it started, across a MyOrbiter restart, so it can tell
  // that process apart from one the player started. TennoScope has no use for it.
  "orbiter-tennoscope.pid": "MyOrbiter's record of the TennoScope it started",
};
const THEIRS_ALONE: Record<string, string> = {};

/** The file names a source declares, as `const NAME: &str = "name.json";` (or `.pid`), by file. */
function names(files: string[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of files) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const here = [...text.matchAll(/\bconst [A-Z_]+: &str = "([^"/\\]+\.(?:json|pid))";/g)].map((m) => m[1]);
    found.set(file, here);
  }
  return found;
}
const all = (byFile: Map<string, string[]>) => new Set([...byFile.values()].flat());

test("each source still declares the shared file names where this test looks for them", () => {
  for (const [file, here] of [...names(OURS), ...names(THEIRS)])
    assert.ok(here.length > 0, `${file} names no shared file: has it moved, or does it write the names another way?`);
});

test("MyOrbiter and TennoScope name the same shared files", () => {
  const ours = all(names(OURS));
  const theirs = all(names(THEIRS));
  const oursOnly = [...ours].filter((name) => !theirs.has(name) && !(name in OURS_ALONE)).sort();
  const theirsOnly = [...theirs].filter((name) => !ours.has(name) && !(name in THEIRS_ALONE)).sort();
  const say = (list: string[]) => list.map((name) => `"${name}"`).join(", ") || "none";
  assert.deepEqual(
    { oursOnly, theirsOnly },
    { oursOnly: [], theirsOnly: [] },
    `The shared file names differ. Named by MyOrbiter only (bridge.rs, presence.rs, companion.rs): ${say(oursOnly)}. ` +
      `Named by TennoScope only (orbiter_bridge.rs): ${say(theirsOnly)}.`,
  );
});

test("a file kept to one side is still that side's alone", () => {
  // So that the list above can't go stale: a name in it must still be used by its own side only.
  const ours = all(names(OURS));
  const theirs = all(names(THEIRS));
  for (const name of Object.keys(OURS_ALONE)) {
    assert.ok(ours.has(name), `"${name}" is listed as MyOrbiter's alone, but MyOrbiter no longer names it`);
    assert.ok(!theirs.has(name), `"${name}" is listed as MyOrbiter's alone, but TennoScope names it too`);
  }
  for (const name of Object.keys(THEIRS_ALONE)) {
    assert.ok(theirs.has(name), `"${name}" is listed as TennoScope's alone, but TennoScope no longer names it`);
    assert.ok(!ours.has(name), `"${name}" is listed as TennoScope's alone, but MyOrbiter names it too`);
  }
});
