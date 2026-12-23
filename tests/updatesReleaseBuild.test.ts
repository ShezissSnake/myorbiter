// Which builds are release builds and which are made locally. The Release workflow gives every build
// its version at build time, over the version checked in to tauri.conf.json (0.1.0), which a local
// build keeps (src-tauri/src/lib.rs `VERSION`, scripts/build-local.sh). So a build is local when it
// carries the checked-in version, and a release build otherwise, whatever its first numbers: a
// 0.3.x or 1.0.x build from the workflow asks the channels on a new install as a 0.2.x one does, and
// never lands on Stable unasked, where Stable's older build would read as a step back. The build
// number (`buildNumber`) and the release page stay with the 0.2.<n> form the workflow names today.
import "./support/runes";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { updater, type UpdateCheck } from "../src/lib/backend";
import { buildNumber, cameFrom, channelWord, defaultUpdates, followWords, publishedTo, releasePage, settleChannel, settlesByAsking, versionLine, type Channel, type UpdateSettings } from "../src/lib/core/updates";

const { Updates } = await import("../src/lib/updates.svelte");

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The version checked in: what a build made without the workflow's version carries. */
const CHECKED_IN: string = JSON.parse(read("../src-tauri/tauri.conf.json")).version;

/** Release builds whose first numbers moved on from 0.2. */
const MOVED_ON = ["0.3.0", "0.3.7", "1.0.0", "1.0.12"];

test("the checked-in version is the same everywhere, and is the local build's", () => {
  assert.equal(CHECKED_IN, "0.1.0");
  assert.equal(JSON.parse(read("../package.json")).version, CHECKED_IN);
  assert.match(read("../src-tauri/Cargo.toml"), new RegExp(`^version = "${CHECKED_IN.replace(/\./g, "\\.")}"$`, "m"));
  const u = { ...defaultUpdates(), channel: "beta" as Channel };
  assert.equal(cameFrom(CHECKED_IN, u), "local");
  assert.equal(versionLine(CHECKED_IN, u), `${CHECKED_IN} · local build`);
  assert.equal(publishedTo(CHECKED_IN), "stable");
  assert.equal(settlesByAsking(CHECKED_IN, true), false);
});

test("a release build is one whose version isn't the checked-in one, whatever its first numbers", () => {
  const u: UpdateSettings = { ...defaultUpdates(), channel: "beta" };
  for (const v of ["0.2.1", "0.2.120", "0.2.900", ...MOVED_ON]) {
    assert.equal(publishedTo(v), "experimental", v);
    assert.equal(settlesByAsking(v, true), true, v);
    assert.equal(settlesByAsking(v, false), false, `${v}: a copy that doesn't check asks nothing`);
    assert.equal(cameFrom(v, u), "beta", v);
    assert.equal(versionLine(v, u), `${v} · Beta`, v);
    assert.equal(channelWord(v, u), "Beta", v);
    assert.equal(followWords(v, u), "Beta stays as chosen: MyOrbiter never switches it by itself.", v);
  }
});

test("anything that isn't three numbers is never taken for a release build", () => {
  for (const v of ["", "junk", "0.3", "1.0.0-beta.1", "v1.0.0", "1.0.0.1"]) {
    assert.equal(publishedTo(v), "stable", v);
    assert.equal(settlesByAsking(v, true), false, v);
    assert.equal(cameFrom(v, defaultUpdates()), "local", v);
  }
});

test("the build number and the release page keep the workflow's 0.2.<n> form", () => {
  assert.equal(buildNumber("0.2.131"), 131);
  for (const v of MOVED_ON) {
    assert.equal(buildNumber(v), null, v);
    assert.equal(releasePage(v), "https://github.com/ShezissSnake/myorbiter/releases", `${v}: the list of releases, never a guessed tag`);
  }
});

test("a release build that doesn't check for updates settles on Experimental, where it was published first", () => {
  for (const v of MOVED_ON) {
    const u: UpdateSettings = { ...defaultUpdates(), picked: false };
    assert.equal(settleChannel(u, v), true);
    assert.equal(u.channel, "experimental", v);
  }
});

test("the sidebar's chip names the channel of a release build by the same rule", () => {
  const chip = read("../src/lib/UpdatesChip.svelte");
  assert.doesNotMatch(chip, /buildNumber/, "not by the 0.2.<n> form");
  assert.match(chip, /releaseBuild\(info\.version\)/);
});

// The store, on a new install of an AppImage that checks (as tests/updatesStore.test.ts runs it):
// Stable and Beta hold an older build, Experimental this one.

/** Lets resolved promises' callbacks run (the timers are mocked, so no setTimeout here). */
const micro = async (n = 20) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

const OLDER = (version: string): UpdateCheck => ({ state: "older", version, notes: null, date: null });

async function newInstall(t: TestContext, version: string, answers: UpdateCheck[]) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.UTC(2026, 11, 23, 1, 0) });
  const real = { ...updater };
  const calls: Channel[] = [];
  updater.info = async () => ({ version, install: { how: "appImage", path: "/home/user/Apps/myorbiter.AppImage" } });
  updater.check = async (c) => {
    calls.push(c);
    const a = answers.shift();
    if (!a) throw new Error("no answer stubbed");
    return a;
  };
  const settings: UpdateSettings = { ...defaultUpdates(), channel: "stable", picked: false };
  const u = new Updates();
  t.after(() => {
    u.stop();
    Object.assign(updater, real);
  });
  u.start(() => settings);
  await micro();
  return { u, settings, calls };
}

test("a new install of a 0.3.x or 1.0.x release build asks the channels, and is never offered Stable's older build", async (t) => {
  for (const v of MOVED_ON) {
    await t.test(v, async (t2) => {
      const current: UpdateCheck = { state: "current", version: v };
      const { u, settings, calls } = await newInstall(t2, v, [OLDER("0.2.150"), OLDER("0.2.160"), current]);
      assert.equal(settings.picked, false, "not settled on Stable before any channel is asked");
      assert.equal(u.line, `${v} · channel not chosen yet`);
      t2.mock.timers.tick(0);
      t2.mock.timers.tick(300);
      await micro();
      assert.deepEqual(calls, ["stable", "beta", "experimental"]);
      assert.equal(settings.channel, "experimental");
      assert.equal(settings.picked, true);
      assert.equal(u.offer, null, "no step back to Stable's or Beta's older build");
      assert.equal(u.notice, null);
      assert.equal(u.line, `${v} · Experimental`);
    });
  }
});

test("a new install of the local build still settles on Stable at once", async (t) => {
  const { u, settings, calls } = await newInstall(t, CHECKED_IN, [{ state: "current", version: CHECKED_IN }]);
  assert.equal(settings.picked, true);
  assert.equal(settings.channel, "stable");
  assert.equal(u.line, `${CHECKED_IN} · local build`);
  assert.deepEqual(calls, []);
});

// Follow, which a 0.3.x or 1.0.x release build now has as a 0.2.x one does: it moves only to a more
// stable channel whose build is the running one or newer, never back to an older build.

/** A store on saved settings (Experimental, following) of `version`, whose checks answer `answers`. */
async function following(t: TestContext, version: string, answers: UpdateCheck[]) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.UTC(2026, 11, 23, 1, 0) });
  const real = { ...updater };
  const calls: string[] = [];
  updater.info = async () => ({ version, install: { how: "appImage", path: "/home/user/Apps/myorbiter.AppImage" } });
  updater.check = async (c: Channel, firstOnly = false) => {
    calls.push(firstOnly ? `${c} (GitHub alone)` : c);
    const a = answers.shift();
    if (!a) throw new Error("no answer stubbed");
    return a;
  };
  const settings: UpdateSettings = { ...defaultUpdates(), channel: "experimental", follows: true };
  const u = new Updates();
  t.after(() => {
    u.stop();
    Object.assign(updater, real);
  });
  u.start(() => settings);
  await micro();
  t.mock.timers.tick(0);
  t.mock.timers.tick(300);
  await micro(40);
  return { u, settings, calls };
}

test("a 0.3.x or 1.0.x build following on Experimental never steps back to Stable's or Beta's older build", async (t) => {
  for (const v of MOVED_ON) {
    await t.test(v, async (t2) => {
      const { u, settings, calls } = await following(t2, v, [OLDER("0.2.150"), OLDER("0.2.160"), { state: "current", version: v }]);
      assert.equal(u.followable, true, "Follow is offered, as to a 0.2.x build");
      assert.deepEqual(calls, ["stable (GitHub alone)", "beta (GitHub alone)", "experimental"]);
      assert.equal(settings.channel, "experimental", "stays: no more stable channel has this build or a newer one");
      assert.equal(settings.follows, true);
      assert.equal(u.offer, null, "no older build offered");
      assert.equal(u.banner, null);
    });
  }
});

test("a 0.3.x build following on Experimental moves to Beta once Beta has it", async (t) => {
  const { u, settings, calls } = await following(t, "0.3.0", [OLDER("0.2.150"), { state: "current", version: "0.3.0" }]);
  assert.deepEqual(calls, ["stable (GitHub alone)", "beta (GitHub alone)"]);
  assert.equal(settings.channel, "beta");
  assert.equal(u.offer, null);
});
