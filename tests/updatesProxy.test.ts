// A new install behind a proxy set that MyOrbiter can't use (SOCKS, https://, …): the reads that
// settle its channel go through MyOrbiter's own client, which sends nothing then (updates.rs,
// `first_read_stopped`), so the check ends at once with words that name the proxy, and Settings
// says why no channel is chosen instead of "asks again at its next check", which would change
// nothing. The app's side is stubbed: nothing here reaches GitHub, GitLab or any proxy.
import "./support/runes";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { updater, type UpdateCheck } from "../src/lib/backend";
import { newInstallUpdates, unsettledWords, type Channel, type UpdateSettings } from "../src/lib/core/updates";

const { Updates } = await import("../src/lib/updates.svelte");
const { proxy } = await import("../src/lib/proxy.svelte");

const T0 = Date.UTC(2026, 11, 23, 9, 0);
/** The reason `presence.rs` gives (`unusable`), as `proxy_problem` hands it to the page. */
const SOCKS = "ALL_PROXY is set to a SOCKS proxy, so MyOrbiter sends nothing through it or around it, and update checks may not get through such a proxy either: only an http:// proxy works (http://host:port, with user:password@ before the host if it asks for a sign-in). Change or remove ALL_PROXY, then start MyOrbiter again.";
/** What the app answers a `firstOnly` check with then (updates.rs, `proxy_failure`). */
const STOPPED = (c: string) => new Error(`Can't read the ${c} channel's manifest on GitHub through the proxy set`);

const micro = async (n = 20) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

/** A new install of 0.2.104 (an AppImage), unsettled, behind `problem`; its checks answer `answers` in turn. */
async function newInstall(t: TestContext, problem: string | null, answers: (UpdateCheck | Error)[]) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: T0 });
  const real = { ...updater };
  const before = proxy.problem;
  proxy.problem = problem;
  const calls: { channel: Channel; firstOnly: boolean }[] = [];
  updater.info = async () => ({ version: "0.2.104", install: { how: "appImage", path: "/home/user/Apps/myorbiter.AppImage" } });
  updater.check = async (channel, firstOnly) => {
    calls.push({ channel, firstOnly: firstOnly === true });
    const a = answers.shift();
    if (!a) throw new Error("no answer stubbed");
    if (a instanceof Error) throw a;
    return a;
  };
  const settings: UpdateSettings = { ...newInstallUpdates() };
  const u = new Updates();
  t.after(() => {
    u.stop();
    Object.assign(updater, real);
    proxy.problem = before;
  });
  u.start(() => settings);
  await micro();
  return { u, settings, calls };
}

async function startCheck(t: TestContext) {
  t.mock.timers.tick(0);
  t.mock.timers.tick(300);
  await micro();
}

test("a new install behind a proxy that can't be used: the check ends at once, saying so, and Settings says why no channel is chosen", async (t) => {
  const { u, settings, calls } = await newInstall(t, SOCKS, [STOPPED("Stable")]);
  // Before the first check: not "it asks them at its first check", which can't get through.
  const before = u.unsettled ?? "";
  assert.match(before, /^Stable is shown, but no channel is chosen yet: /);
  assert.ok(before.includes(SOCKS), "the proxy's own reason, as the other pages give it");
  assert.doesNotMatch(before, /It asks them at its first check/);
  await startCheck(t);
  assert.deepEqual(calls, [{ channel: "stable", firstOnly: true }], "one check, of GitHub alone; nothing else asked");
  assert.equal(settings.picked, false, "nothing settles without an answer");
  assert.equal(settings.lastCheck, Date.now(), "the check ended: the next one when due, not at every tick");
  assert.match(u.status(Date.now()), /^Can't read the Stable channel's manifest on GitHub through the proxy set \(at \d\d:\d\d, just now\)\.$/);
  const after = u.unsettled ?? "";
  assert.ok(after.includes(SOCKS));
  assert.match(after, /it can't read them through the proxy set/);
  assert.doesNotMatch(after, /asks again at its next check/, "asking again changes nothing until the proxy is changed");
  assert.equal(u.offer, null);
});

test("the words while no channel is chosen name the proxy when one set can't be used, and are as before otherwise", () => {
  const plain = unsettledWords("stable", true);
  assert.equal(unsettledWords("stable", true, false, null), plain, "no proxy problem: the words as before");
  assert.match(plain, /asks again at its next check/);
  for (const failed of [false, true]) {
    const said = unsettledWords("beta", failed, false, SOCKS);
    assert.equal(said, `Beta is shown, but no channel is chosen yet: MyOrbiter finds out which channel to use by reading the channels' files on GitHub, and it can't read them through the proxy set. ${SOCKS} Until a channel is chosen no update is offered.`);
    const unreadable = unsettledWords("stable", failed, true, SOCKS);
    assert.match(unreadable, /^Stable is shown, but no channel is chosen: MyOrbiter couldn't read your saved settings/);
    assert.ok(unreadable.includes(SOCKS));
    assert.match(unreadable, /kept until MyOrbiter restarts/, "nothing chosen now is saved, said as before");
    assert.doesNotMatch(unreadable, /asks again at its next check|It asks them at its first check/);
  }
});
