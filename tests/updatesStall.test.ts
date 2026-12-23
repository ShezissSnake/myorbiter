// A download that stalls: the app ends it once nothing has arrived for a while (updates.rs,
// `unless_stalled`) and the install fails with its own words. The page then says them under the
// button, and Later and the install button are usable again. The app's side is stubbed: nothing
// here reaches GitHub or GitLab.
import "./support/runes";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { updater, type UpdateCheck } from "../src/lib/backend";
import { defaultUpdates, type UpdateSettings } from "../src/lib/core/updates";

const { Updates } = await import("../src/lib/updates.svelte");

const T0 = Date.UTC(2026, 11, 23, 12, 0);
const NEWER: UpdateCheck = { state: "newer", version: "0.2.150", notes: "Sales chart", date: null };

const micro = async (n = 30) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

/** The words updates.rs fails a stalled download with (`stalled_words`), as its source writes them. */
function stalledWords(): string {
  const rs = readFileSync(new URL("../src-tauri/src/updates.rs", import.meta.url), "utf8");
  const limit = rs.match(/const STALL_LIMIT: Duration = Duration::from_secs\((\d+)\);/)?.[1];
  const words = rs.match(/fn stalled_words\(\) -> String \{\s*format!\("([^"]+)", STALL_LIMIT\.as_secs\(\)\)/)?.[1];
  assert.ok(limit && words, "updates.rs still has STALL_LIMIT and stalled_words");
  return words.replace("{}", limit);
}

/** A store on an AppImage of 0.2.141 on Experimental, whose check offers 0.2.150. */
async function offered(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: T0 });
  const real = { ...updater };
  updater.info = async () => ({ version: "0.2.141", install: { how: "appImage", path: "/home/user/Apps/myorbiter.AppImage" } });
  updater.check = async () => NEWER;
  const settings: UpdateSettings = { ...defaultUpdates(), channel: "experimental" };
  const u = new Updates();
  t.after(() => {
    u.stop();
    Object.assign(updater, real);
  });
  u.start(() => settings);
  await micro();
  t.mock.timers.tick(0);
  t.mock.timers.tick(300);
  await micro();
  return { u, settings };
}

test("a stalled download: the app's words under the button, and Later and the install usable again", async (t) => {
  const { u } = await offered(t);
  assert.equal(u.offer?.version, "0.2.150");
  const words = stalledWords();
  assert.match(words, /^the download stopped: nothing arrived for \d+ s, so nothing was installed\./);
  let stall!: (e: Error) => void;
  updater.install = (_c, _v, _o, onProgress) =>
    new Promise<void>((_, no) => {
      onProgress(43, 100);
      stall = no;
    });
  const installing = u.install();
  await micro();
  assert.equal(u.installJob.working, true, "Later is disabled while it downloads");
  assert.equal(u.installJob.phase, "Downloading 43%");
  // What Tauri hands the page for a command's Err(String): the string itself.
  stall(words as unknown as Error);
  assert.equal(await installing, false);
  assert.equal(u.installJob.working, false, "Later is enabled again");
  assert.equal(u.installJob.short, "Not installed");
  assert.equal(u.installJob.error, words);
  assert.equal(u.offer?.version, "0.2.150", "the update is still on offer, to try again");
  const banner = readFileSync(new URL("../src/lib/UpdateBanner.svelte", import.meta.url), "utf8");
  assert.match(banner, /disabled=\{updates\.installJob\.working\} onclick=\{\(\) => updates\.later\(\)\}>Later</, "Later waits only for the install job");
});
