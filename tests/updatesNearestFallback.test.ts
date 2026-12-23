// An empty channel's nearest channel with a build, when a neighbour's manifest isn't served by
// GitHub and GitLab's frozen copy answers with its bridge build (0.2.119 at most). updates.rs now
// sets that answer aside and says the neighbour is empty (`heard`; the Rust test
// `gitlabs_frozen_build_is_never_offered_as_a_step_back`), so the search goes on to the next
// channel and the switch offered is never the step back to GitLab's build. The app's side is
// stubbed: nothing here reaches GitHub or GitLab.
import "./support/runes";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { updater, type UpdateCheck } from "../src/lib/backend";
import { NEAREST, sanitizeUpdates, type Channel, type UpdateSettings } from "../src/lib/core/updates";

const { Updates } = await import("../src/lib/updates.svelte");

const T0 = Date.UTC(2026, 11, 23, 12, 0);
const RUN = "0.2.200";
const EMPTY: UpdateCheck = { state: "empty", system: false };

const micro = async (n = 30) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

/** A store on an AppImage of 0.2.200 with Stable picked by hand, whose checks answer `answers` by channel. */
async function onStable(t: TestContext, answers: Record<Channel, UpdateCheck>) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: T0 });
  const real = { ...updater };
  const calls: Channel[] = [];
  updater.info = async () => ({ version: RUN, install: { how: "appImage", path: "/home/user/Apps/myorbiter.AppImage" } });
  updater.check = async (c: Channel) => {
    calls.push(c);
    return answers[c];
  };
  const settings: UpdateSettings = sanitizeUpdates({ channel: "stable", later: "", lastCheck: null, from: null, picked: true });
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
  return { u, calls };
}

test("a neighbour whose GitLab answer was set aside reads empty: the search goes on to the next channel with a build", async (t) => {
  assert.deepEqual(NEAREST.stable, ["beta", "experimental"]);
  // Stable and Beta have no file on GitHub; GitLab's 0.2.119 for Beta is set aside by updates.rs.
  const { u, calls } = await onStable(t, { stable: EMPTY, beta: EMPTY, experimental: { state: "current", version: RUN } });
  assert.deepEqual(calls, ["stable", "beta", "experimental"]);
  const o = u.outcome;
  assert.equal(o?.kind, "empty");
  if (o?.kind !== "empty") return;
  assert.equal(o.nearest?.channel, "experimental");
  assert.equal(o.nearest?.version, RUN);
  assert.equal(u.switchOffer?.to, "experimental", "the way out shows outside Settings too");
  assert.equal(u.offer, null, "no step back on offer");
});

test("as on main, where GitLab's 0.2.119 came back as Beta's older build: the search stopped there and offered the step back", async (t) => {
  const { u, calls } = await onStable(t, { stable: EMPTY, beta: { state: "older", version: "0.2.119", notes: null, date: null }, experimental: { state: "current", version: RUN } });
  assert.deepEqual(calls, ["stable", "beta"], "Experimental was never asked");
  const o = u.outcome;
  assert.equal(o?.kind, "empty");
  if (o?.kind !== "empty") return;
  assert.equal(o.nearest?.channel, "beta");
  assert.equal(o.nearest?.version, "0.2.119", "Settings named Beta's 0.2.119 as the channel to switch to");
  assert.equal(u.switchOffer, null, "and the way out outside Settings was gone");
});
