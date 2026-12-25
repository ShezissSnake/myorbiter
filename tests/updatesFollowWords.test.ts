// What is said of following the most stable build is true where the reads it needs aren't made:
// behind a proxy set that MyOrbiter can't use, the more stable channels are never read (updates.rs,
// `first_read_stopped`), so nothing promises a move; and while an update downloads or installs, a
// check reads its own channel alone, so Check now names no other. A copy that doesn't check for
// updates says nothing on following. The app's side is stubbed: nothing here reaches GitHub,
// GitLab or any proxy.
import "./support/runes";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { updater, type UpdateCheck, type UpdateInfo } from "../src/lib/backend";
import * as core from "../src/lib/core/updates";
import { defaultUpdates, followWords, switchAfter, type Channel, type UpdateSettings } from "../src/lib/core/updates";
import { componentHooks } from "./support/component-hooks";

registerHooks(componentHooks);

const { render } = await import("svelte/server");
const { Updates, updates, updatesPanel } = await import("../src/lib/updates.svelte");
const { proxy } = await import("../src/lib/proxy.svelte");
const { default: UpdateBanner } = await import("../src/lib/UpdateBanner.svelte");
const { default: UpdatesPanel } = await import("../src/lib/UpdatesPanel.svelte");

const RUN = "0.2.141";
/** Reasons `presence.rs` gives (`unusable`), as the page gets them. */
const reason = (name: string, what: string) => `${name} is set to ${what}, so MyOrbiter sends nothing through it or around it, and update checks may not get through such a proxy either: only an http:// proxy works (http://host:port, with user:password@ before the host if it asks for a sign-in). Change or remove ${name}, then start MyOrbiter again.`;
const SOCKS = reason("ALL_PROXY", "a SOCKS proxy");
const HTTPS = reason("HTTPS_PROXY", "an https:// proxy");
const MOVES = /moves to .* by itself/;

const micro = async (n = 40) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

const APPIMAGE: UpdateInfo["install"] = { how: "appImage", path: "/home/user/Apps/myorbiter.AppImage" };

/** A store on `version`, with `saved` update settings, behind `problem`; its checks answer `answers` in turn. */
async function store(t: TestContext, saved: Partial<UpdateSettings>, { problem = null, answers = [], install = APPIMAGE }: { problem?: string | null; answers?: UpdateCheck[]; install?: UpdateInfo["install"] } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.UTC(2026, 11, 23, 9, 0) });
  const real = { ...updater };
  const before = proxy.problem;
  proxy.problem = problem;
  const calls: string[] = [];
  updater.info = async () => ({ version: RUN, install });
  updater.check = async (c: Channel, firstOnly = false) => {
    calls.push(firstOnly ? `${c} (GitHub alone)` : c);
    const a = answers.shift();
    if (!a) throw new Error("no answer stubbed");
    return a;
  };
  const settings: UpdateSettings = { ...defaultUpdates(), ...saved };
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

const following = (channel: Channel): UpdateSettings => ({ ...defaultUpdates(), channel, picked: true, follows: true });

test("following behind a proxy that can't be used: no move is promised, and the proxy's reason is given", () => {
  for (const why of [SOCKS, HTTPS]) {
    for (const [c, name] of [["beta", "Beta"], ["experimental", "Experimental"]] as const) {
      const said = followWords(RUN, following(c), why) ?? "";
      assert.equal(said, `Following the most stable build, but MyOrbiter can't read the more stable channels' files on GitHub through the proxy set, so it stays on ${name} until that changes. ${why}`);
      assert.doesNotMatch(said, MOVES);
    }
  }
});

test("the words that promise no move are the same behind such a proxy, and all are as before without one", () => {
  const still: UpdateSettings[] = [following("stable"), { ...following("beta"), follows: false }, { ...following("stable"), picked: false }];
  for (const u of still) assert.equal(followWords(RUN, u, SOCKS), followWords(RUN, u));
  assert.equal(followWords("0.1.0", following("beta"), SOCKS), null, "a local build: nothing said");
  assert.equal(followWords(RUN, following("beta"), null), "Following the most stable build: MyOrbiter moves to Stable by itself once Stable has this build or a newer one, never to a less stable channel or an older build.");
  assert.equal(followWords(RUN, following("experimental"), null), "Following the most stable build: MyOrbiter moves to Stable or Beta by itself once one of them has this build or a newer one, never to a less stable channel or an older build.");
});

test("the store's line on following takes the proxy's reason", async (t) => {
  const { u } = await store(t, following("beta"), { problem: SOCKS });
  assert.equal(u.followLine, followWords(RUN, following("beta"), SOCKS));
  proxy.problem = null;
  assert.match(u.followLine ?? "", MOVES);
});

test("the store says nothing on following until the build is known, nor while no channel is chosen", async (t) => {
  assert.equal(new Updates().followLine, null);
  const { u } = await store(t, { picked: false });
  assert.equal(u.followLine, null);
  assert.ok(u.unsettled, "the unsettled line says it instead");
});

test("Settings and the version's panel show the store's line, not one that doesn't know of the proxy", () => {
  for (const f of ["SettingsSheet", "UpdatesPanel"]) {
    const text = readFileSync(new URL(`../src/lib/${f}.svelte`, import.meta.url), "utf8");
    assert.match(text, /updates\.followLine/, f);
    assert.doesNotMatch(text, /followWords/, f);
  }
});

test("a check follows, except while an update downloads or installs", async (t) => {
  const beta: UpdateCheck = { state: "newer", version: "0.2.150", notes: null, date: null };
  const { u, calls } = await store(t, following("beta"), { answers: [{ state: "empty", system: false }, beta, beta] });
  assert.equal(u.checkFollows, true);
  await u.checkNow();
  assert.deepEqual(calls.splice(0), ["stable (GitHub alone)", "beta"]);
  let end!: () => void;
  const held = new Promise<null>((r) => (end = () => r(null)));
  void u.installJob.run(() => held);
  assert.equal(u.checkFollows, false, "the more stable channels aren't read now");
  u.checkJob.reset();
  await u.checkNow();
  assert.deepEqual(calls, ["beta"], "and a check then reads its own channel alone");
  end();
  await micro();
  assert.equal(u.checkFollows, true, "once it ended, a check follows again");
});

test("a check doesn't follow on a channel picked by hand, or on a build without a number", async (t) => {
  const { u, settings } = await store(t, following("beta"));
  assert.equal(u.checkFollows, true);
  settings.follows = false;
  assert.equal(u.checkFollows, false, "picked by hand");
  settings.follows = true;
  u.info = { ...u.info!, version: "0.1.0" };
  assert.equal(u.checkFollows, false, "a local build");
});

test("both Check now buttons name the more stable channels only when a check now follows", () => {
  for (const f of ["SettingsSheet", "UpdatesPanel"]) {
    const line = readFileSync(new URL(`../src/lib/${f}.svelte`, import.meta.url), "utf8").split("\n").find((l) => l.includes('label="Check now"')) ?? "";
    assert.match(line, / now\$\{updates\.checkFollows && /, f);
  }
});

test("a copy that doesn't check for updates says nothing on following, proxy or not", async (t) => {
  for (const how of ["package", "manual", "mac", "dev"] as const) {
    for (const problem of [null, SOCKS]) {
      await t.test(`${how}${problem ? ", behind a proxy that can't be used" : ""}`, async (t) => {
        const { u } = await store(t, following("beta"), { problem, install: { how } });
        assert.equal(u.followable, false);
        assert.equal(u.followLine, null);
      });
    }
  }
});

test("an AppImage that can't replace its file still checks, so it still says how it follows", async (t) => {
  const { u } = await store(t, following("beta"), { install: { how: "readOnly", folder: "/opt/apps" } });
  assert.match(u.followLine ?? "", MOVES);
});

test("Switch to's words promise no move where the more stable channels can't be read", () => {
  const unread = "can't read the more stable channels' files on GitHub through the proxy set";
  for (const [from, to, f, x] of [["stable", "beta", "Stable", "Beta"], ["beta", "experimental", "Beta", "Experimental"]] as const) {
    assert.equal(switchAfter(from, to, true, true), `MyOrbiter still follows the most stable build, but ${unread}, so it doesn't come back to ${f} by itself until that changes`);
    assert.equal(switchAfter(from, to, false, true), `${x} then stays until you choose again: MyOrbiter ${unread}, so Follow the most stable build wouldn't bring it back to ${f} until that changes`);
  }
  // Towards a more stable channel no move back was promised: the same words.
  for (const follows of [true, false]) assert.equal(switchAfter("experimental", "beta", follows, true), switchAfter("experimental", "beta", follows));
});

test("Switch to's words are as before where the channels can be read", () => {
  const up = "it moves by itself to a more stable channel, Stable included, once that one has this build or a newer one";
  assert.equal(switchAfter("stable", "beta", true), `MyOrbiter still follows the most stable build: ${up}`);
  assert.equal(switchAfter("stable", "beta", false), `Beta then stays until you choose again, or turn on Follow the most stable build: ${up}`);
});

test("the Follow switch's description, behind a proxy that can't be used, says following moves nothing", () => {
  const stopped = "MyOrbiter can't read the more stable channels' files on GitHub through the proxy set, so following moves nothing until that changes.";
  assert.equal(core.followSwitchWords("settings", true, "beta"), `${stopped} Choosing a channel above turns it off.`);
  assert.equal(core.followSwitchWords("panel", true, "beta"), `${stopped} Choosing a channel by hand turns it off.`);
  assert.equal(core.followSwitchWords("settings", false, "beta"), "MyOrbiter moves by itself only to a more stable channel, once that one has this build or a newer one, and never to an older build. Choosing a channel above turns it off.");
  assert.equal(core.followSwitchWords("panel", false, "beta"), "Moves by itself only to a more stable channel, once that one has this build or a newer one, and never to an older build. Choosing a channel by hand turns it off.");
});

test("on Stable, the Follow switch's description gives the channel as the reason, not the proxy", () => {
  const why = "Stable is the most stable channel, so there is nothing to move to.";
  assert.equal(core.followSwitchWords("settings", true, "stable"), `${why} Choosing a channel above turns it off.`);
  assert.equal(core.followSwitchWords("panel", true, "stable"), `${why} Choosing a channel by hand turns it off.`);
  // With no proxy in the way, and on the other channels, the words are those of any channel.
  for (const at of ["settings", "panel"] as const) {
    assert.equal(core.followSwitchWords(at, false, "stable"), core.followSwitchWords(at, false, "beta"));
    assert.equal(core.followSwitchWords(at, true, "experimental"), core.followSwitchWords(at, true, "beta"));
  }
});

/** A component's markup as text, with the quotes and apostrophes it escapes put back. */
const shown = (body: string) => body.replaceAll("&quot;", '"').replaceAll("&#39;", "'");

test("behind a proxy that can't be used, the banner and the version's panel promise no move", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.UTC(2026, 11, 23, 9, 0) });
  const real = { ...updater };
  const before = proxy.problem;
  proxy.problem = HTTPS;
  updater.info = async () => ({ version: RUN, install: APPIMAGE });
  // The read of GitHub alone is stopped unsent; Beta has no build, Experimental has this one.
  updater.check = async (c: Channel, firstOnly = false): Promise<UpdateCheck> => {
    if (firstOnly) throw new Error("stopped");
    return c === "experimental" ? { state: "current", version: RUN } : { state: "empty", system: false };
  };
  const settings = following("beta");
  t.after(() => {
    updates.stop();
    updatesPanel.open = false;
    Object.assign(updater, real);
    proxy.problem = before;
  });
  updates.start(() => settings);
  await micro();
  await updates.checkNow();
  updatesPanel.open = true;
  const banner = () => shown(render(UpdateBanner).body);
  const panel = () => shown(render(UpdatesPanel, { props: { settings: () => settings, onsettings: () => {} } }).body);

  for (const [where, html] of [["banner", banner()], ["panel", panel()]] as const) {
    assert.match(html, /Switch to Experimental/, where);
    assert.match(html, /so it doesn't come back to Beta by itself until that changes\./, where);
    assert.doesNotMatch(html, /moves by itself/i, where);
  }
  assert.match(panel(), /so following moves nothing until that changes\. Choosing a channel by hand turns it off\./);

  proxy.problem = null;
  for (const [where, html] of [["banner", banner()], ["panel", panel()]] as const) assert.match(html, /it moves by itself to a more stable channel, Beta included/, where);
  assert.match(panel(), /Moves by itself only to a more stable channel/);
});

test("Settings shows the same words as the banner and the panel", () => {
  const src = (f: string) => readFileSync(new URL(`../src/lib/${f}.svelte`, import.meta.url), "utf8");
  for (const f of ["SettingsSheet", "UpdatesPanel", "UpdateBanner"]) {
    assert.match(src(f), /updates\.switchWords\(/, f);
    assert.doesNotMatch(src(f), /switchAfter/, f);
  }
  assert.match(src("SettingsSheet"), /followSwitchWords\("settings", updates\.firstReadsStopped, settings\.updates\.channel\)/);
  assert.match(src("UpdatesPanel"), /followSwitchWords\("panel", updates\.firstReadsStopped, u\.channel\)/);
});
