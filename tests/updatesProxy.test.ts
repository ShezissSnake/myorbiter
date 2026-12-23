// A new install behind a proxy set that MyOrbiter can't use (SOCKS, https://, …): the reads that
// settle its channel go through MyOrbiter's own client, which sends nothing then (updates.rs,
// `first_read_stopped`), so the check ends at once with words that name the proxy, and Settings
// says why no channel is chosen instead of "asks again at its next check", which would change
// nothing. The app's side is stubbed: nothing here reaches GitHub, GitLab or any proxy.
import "./support/runes";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { updater, type UpdateCheck } from "../src/lib/backend";
import { newInstallUpdates, stoppedCheckWords, unsettledWords, type Channel, type UpdateSettings } from "../src/lib/core/updates";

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

/** `presence.rs` `unusable()` for `name` set to `what`, as the page gets it. */
const reason = (name: string, what: string) => `${name} is set to ${what}, so MyOrbiter sends nothing through it or around it, and update checks may not get through such a proxy either: only an http:// proxy works (http://host:port, with user:password@ before the host if it asks for a sign-in). Change or remove ${name}, then start MyOrbiter again.`;
const PICK = /pick one and MyOrbiter looks for its updates at once/;

/**
 * The words behind a proxy the update check goes through (`through`: the variable whose proxy it
 * takes, presence.rs `update_check_proxy_from`, never the address): picking a channel still works.
 */
function saysPickingWorks(problem: string, through: string) {
  for (const failed of [false, true]) {
    const said = unsettledWords("stable", failed, false, problem, through);
    assert.equal(said, `Stable is shown, but no channel is chosen yet: MyOrbiter finds out which channel to use by reading the channels' files on GitHub, and it can't read them through the proxy set. ${problem} Until a channel is chosen no update is offered: pick one and MyOrbiter looks for its updates at once, as the check of a chosen channel goes through the proxy in ${through}, and that channel stays.`);
    const unreadable = unsettledWords("beta", failed, true, problem, through);
    assert.match(unreadable, /^Beta is shown, but no channel is chosen: MyOrbiter couldn't read your saved settings/);
    assert.ok(unreadable.includes(`${problem} Until a channel is chosen no update is offered: pick one and MyOrbiter looks for its updates at once, as the check of a chosen channel goes through the proxy in ${through}. Nothing is saved`), unreadable);
    assert.match(unreadable, /kept until MyOrbiter restarts/);
  }
}

/** The words behind a proxy the update check doesn't go through: as before, nothing of picking. */
function saysNothingOfPicking(problem: string) {
  for (const [failed, unreadable] of [[false, false], [true, false], [false, true], [true, true]]) {
    const said = unsettledWords("stable", failed, unreadable, problem, null);
    assert.equal(said, unsettledWords("stable", failed, unreadable, problem), "the words as before");
    assert.doesNotMatch(said, PICK);
    assert.doesNotMatch(said, /pick a channel/);
  }
}

test("behind an https:// proxy, the words say picking a channel still works, through that proxy", () => {
  saysPickingWorks(reason("HTTPS_PROXY", "an https:// proxy"), "HTTPS_PROXY");
  saysPickingWorks(reason("ALL_PROXY", "an https:// proxy"), "ALL_PROXY");
});

test("behind a login without a password, the words say picking a channel still works, through that proxy", () => {
  saysPickingWorks(reason("HTTPS_PROXY", "a proxy address with a user name but no password"), "HTTPS_PROXY");
});

test("behind SOCKS, the words say nothing of picking a channel", () => {
  // The update check fails through SOCKS: no proxy it goes through, so `through` is null.
  saysNothingOfPicking(SOCKS);
  saysNothingOfPicking(reason("HTTPS_PROXY", "a SOCKS proxy"));
});

test("behind an address that doesn't read, the words say nothing of picking a channel", () => {
  // The update check ignores such an address and goes straight: `through` is null.
  saysNothingOfPicking(reason("https_proxy", "an address MyOrbiter can't read as a proxy"));
  // No proxy problem: the words as before, whatever is passed as `through`.
  assert.equal(unsettledWords("stable", true, false, null, "HTTPS_PROXY"), unsettledWords("stable", true));
});

test("a new install behind an https:// proxy: Settings names the proxy and says a channel picked now is looked for through it", async (t) => {
  const problem = reason("HTTPS_PROXY", "an https:// proxy");
  const before = proxy.through;
  t.after(() => {
    proxy.through = before;
  });
  proxy.through = "HTTPS_PROXY";
  const { u } = await newInstall(t, problem, [STOPPED("Stable")]);
  const said = u.unsettled ?? "";
  assert.ok(said.includes(problem), said);
  assert.match(said, /pick one and MyOrbiter looks for its updates at once, as the check of a chosen channel goes through the proxy in HTTPS_PROXY/);
  await startCheck(t);
  assert.match(u.unsettled ?? "", /goes through the proxy in HTTPS_PROXY/, "still said after the check");
});

test("a new install behind SOCKS: Settings says nothing of picking a channel", async (t) => {
  const before = proxy.through;
  t.after(() => {
    proxy.through = before;
  });
  proxy.through = null;
  const { u } = await newInstall(t, SOCKS, [STOPPED("Stable")]);
  assert.ok((u.unsettled ?? "").includes(SOCKS));
  assert.doesNotMatch(u.unsettled ?? "", PICK);
});

test("at start, nothing is said of the channel until the proxy is known: never the words for no proxy, then the proxy's", async (t) => {
  // The answers of `proxy_problem` and `proxy_update_check` come in after the page starts: until
  // then the Updates store holds back its build too (`proxyRead`), so Settings shows nothing on
  // the channel rather than "It asks them at its first check", then the proxy's reason.
  const proxyModule = (await import("../src/lib/proxy.svelte")) as { proxyRead?: { done: Promise<unknown> } };
  const read = proxyModule.proxyRead ?? { done: Promise.resolve() };
  const was = read.done;
  let known = () => {};
  read.done = new Promise<void>((r) => (known = r));
  t.after(() => {
    read.done = was;
  });
  const { u, calls } = await newInstall(t, null, [STOPPED("Stable")]);
  assert.equal(u.unsettled, null, "nothing said while the route isn't known");
  assert.equal(u.info, null, "the build is held back with it, so nothing keyed on it shows either");
  proxy.problem = SOCKS;
  known();
  await micro();
  const said = u.unsettled ?? "";
  assert.ok(said.includes(SOCKS), said);
  await startCheck(t);
  assert.deepEqual(calls, [{ channel: "stable", firstOnly: true }], "the first check as before, once known");
});

/** Check now's tooltip while unsettled, as before this change: true only where the check can ask. */
const OLD_TIPS = /Ask the channels now which one to start on|Look for a newer build on/;

test("Check now's tooltip, unsettled behind a proxy that can't be used: the check ends at once, sending nothing, with the proxy's reason", async (t) => {
  const before = proxy.through;
  t.after(() => {
    proxy.through = before;
  });
  proxy.through = null;
  const { u } = await newInstall(t, SOCKS, [STOPPED("Stable")]);
  const tip = u.stoppedCheck ?? "";
  assert.equal(tip, `No channel is chosen yet, and MyOrbiter can't read the channels' files on GitHub through the proxy set, so a check now ends at once and sends nothing. ${SOCKS}`);
  assert.doesNotMatch(tip, OLD_TIPS);
  assert.doesNotMatch(tip, /pick/i, "nothing of picking where the check of a chosen channel wouldn't go through the proxy");
  await startCheck(t);
  assert.equal(u.stoppedCheck, tip, "the same after the check, which ended so");
});

test("Check now's tooltip, unsettled behind an https:// proxy the check goes through: picking a channel is named", async (t) => {
  const problem = reason("HTTPS_PROXY", "an https:// proxy");
  const before = proxy.through;
  t.after(() => {
    proxy.through = before;
  });
  proxy.through = "HTTPS_PROXY";
  const { u } = await newInstall(t, problem, [STOPPED("Stable")]);
  assert.equal(u.stoppedCheck, `No channel is chosen yet, and MyOrbiter can't read the channels' files on GitHub through the proxy set, so a check now ends at once and sends nothing. ${problem} Pick a channel instead: the check of a chosen channel goes through the proxy in HTTPS_PROXY.`);
});

test("Check now's tooltip keeps its words with no proxy problem", async (t) => {
  const { u } = await newInstall(t, null, []);
  assert.ok(u.unsettled, "unsettled, as in the tests above");
  assert.equal(u.stoppedCheck, null, "no proxy problem: the tooltip as before");
});

test("Check now's tooltip keeps its words once a channel is picked", async (t) => {
  const { u, settings } = await newInstall(t, SOCKS, []);
  assert.ok(u.stoppedCheck);
  settings.picked = true;
  assert.equal(u.stoppedCheck, null, "a picked channel's check is the updater's own, not stopped so");
});

test("both Check now buttons take the stopped words first, before their own", () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, "..", f), "utf8");
  for (const f of ["src/lib/SettingsSheet.svelte", "src/lib/UpdatesPanel.svelte"]) {
    const button = src(f).split("\n").find((l) => l.includes('label="Check now"')) ?? "";
    assert.match(button, /title=\{updates\.stoppedCheck \?\? /, f);
  }
});

/** A Check now button's line in a component's source. */
const checkNowLine = (f: string) =>
  readFileSync(join(import.meta.dirname, "..", f), "utf8")
    .split("\n")
    .find((l) => l.includes('label="Check now"')) ?? "";

test("a following Beta install behind a proxy that can't be used: the more stable channels' reads are stopped, and the store says so", async (t) => {
  const { u, settings, calls } = await newInstall(t, SOCKS, [STOPPED("Stable"), { state: "current", version: "0.2.104" }]);
  Object.assign(settings, { channel: "beta", picked: true, follows: true });
  assert.equal(u.firstReadsStopped, true, "the reads of GitHub alone are never sent behind such a proxy");
  await u.checkNow();
  // Stable's read of GitHub alone is the one the app stops unsent (updates.rs, `first_read_stopped`);
  // the check goes on with Beta's own read, through the updater.
  assert.deepEqual(calls, [
    { channel: "stable", firstOnly: true },
    { channel: "beta", firstOnly: false },
  ]);
  assert.equal(settings.channel, "beta", "nothing moves");
});

test("a following Beta install with no proxy problem: the more stable channels' reads are sent", async (t) => {
  const { u, settings } = await newInstall(t, null, []);
  Object.assign(settings, { channel: "beta", picked: true, follows: true });
  assert.equal(u.firstReadsStopped, false);
});

test("both Check now buttons name the more stable channels' reads only where they are sent", () => {
  assert.match(checkNowLine("src/lib/SettingsSheet.svelte"), /updates\.followable && !updates\.firstReadsStopped && settings\.updates\.picked && settings\.updates\.follows && settings\.updates\.channel !== "stable" \?", also reading the more stable channels' file, to follow the most stable build" : ""/);
  assert.match(checkNowLine("src/lib/UpdatesPanel.svelte"), /!updates\.firstReadsStopped && u\.picked && u\.follows && u\.channel !== "stable" \? ", and on the more stable channels" : ""/);
});

/** Check now's own words while no channel is chosen and the channels can be asked (`settle`). */
const ASK_TO_START = '"Ask the channels now which one to start on, and look for a newer build there"';

test("both Check now buttons, while no channel is chosen, say the press asks the channels which one to start on", () => {
  const tip = new RegExp(`title=\\{updates\\.stoppedCheck \\?\\? .*updates\\.unsettled \\? ${ASK_TO_START} : \`Look for a newer build on \\$\\{CHANNEL_LABEL\\[`);
  assert.match(checkNowLine("src/lib/SettingsSheet.svelte"), tip, "Settings, as before");
  assert.match(checkNowLine("src/lib/UpdatesPanel.svelte"), tip, "the version's panel: not \"Look for a newer build on Stable now\" with no channel chosen");
});

test("a new install with no proxy problem: a press asks Stable, then Beta and Experimental as need be, and looks for a newer build on the one settled", async (t) => {
  const { u, settings, calls } = await newInstall(t, null, [{ state: "empty", system: false }, { state: "empty", system: false }, { state: "newer", version: "0.2.105", notes: null, date: null }]);
  assert.ok(u.unsettled);
  assert.equal(u.stoppedCheck, null, "the buttons' own words");
  await u.checkNow();
  assert.deepEqual(calls, [
    { channel: "stable", firstOnly: true },
    { channel: "beta", firstOnly: true },
    { channel: "experimental", firstOnly: true },
  ]);
  assert.deepEqual({ channel: settings.channel, picked: settings.picked }, { channel: "experimental", picked: true });
  assert.equal(u.offer?.version, "0.2.105", "the newer build there, from the read that settled it");
});

test("Check now's stopped words after a start whose saved settings couldn't be read: no \"yet\", as the note above it", () => {
  for (const through of [null, "HTTPS_PROXY"]) {
    const unreadable = stoppedCheckWords(SOCKS, through, true);
    assert.equal(unreadable, stoppedCheckWords(SOCKS, through).replace(/^No channel is chosen yet, /, "No channel is chosen, "), "the same words but for \"yet\"");
    assert.match(unreadable, /^No channel is chosen, and MyOrbiter can't read/);
    assert.match(unsettledWords("stable", true, true, SOCKS, through), /no channel is chosen: /, "the note's words, without \"yet\"");
    assert.equal(stoppedCheckWords(SOCKS, through, false), stoppedCheckWords(SOCKS, through), "a new install's, as before");
  }
});
