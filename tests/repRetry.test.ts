// Every failed automatic +rep gets its own retry: after each run the one timer is set for the
// soonest failure still waiting, so a second failure in the same run is not stranded until the next
// trade, sign-in or restart (and maybe past the day automatic +rep reaches).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { repRetryIn } from "../src/lib/core/repRetry";

const RETRY = 15 * 60_000;
const t = 1_800_000_000_000;

test("two failures in one run: the retry for the second is set once the first's retry has run", () => {
  const failed = new Map<string, number>([["a", t], ["b", t + 1_500]]);
  const both = [{ key: "a" }, { key: "b" }];
  // After the run: the first one's retry, a second past its wait.
  assert.equal(repRetryIn(both, (k) => failed.get(k), t + 1_600, RETRY), RETRY - 1_600 + 1_000);
  // That retry runs at t + 15 min 1 s: A is due and given now; B is 0.5 s short and was skipped.
  const at = t + RETRY + 1_000;
  failed.delete("a");
  const wait = repRetryIn([{ key: "b" }], (k) => failed.get(k), at, RETRY);
  assert.equal(wait, 500 + 1_000, "B gets its own retry, just past its wait");
  assert.ok(at + wait! - failed.get("b")! > RETRY, "and it is due when that retry runs");
});

test("nothing failed, or the failures are no longer waiting for +rep: no timer", () => {
  assert.equal(repRetryIn([{ key: "a" }], () => undefined, t, RETRY), null);
  assert.equal(repRetryIn([], () => t, t, RETRY), null, "given or past the day since: not a candidate");
  assert.equal(repRetryIn([{ key: "a" }], () => t - 2 * RETRY, t, RETRY), 1_000, "overdue (a run cut short): soon");
});

test("App.svelte sets the timer after every run, from the failures still waiting", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /finally \{\n\s*repRunning = false;\n\s*planRepRetry\(\);/);
  assert.match(app, /repRetryIn\(repCandidates\(settings\.market\.trades, settings\.market\.rep, Date\.now\(\)\), \(key\) => repFailed\.get\(key\)/);
  // A failure is in the app's log whatever the "Something sold" switch (tell() drops it when off).
  assert.match(app, /repFailed\.set\(t\.key, Date\.now\(\)\);\n\s*repFailureLogged\(t\.key, why\);/);
  // By the trade's key, never the player's name; once, and again only when why changes.
  assert.match(app, /logLine\("warn", "rep", `Automatic \+rep for trade \$\{key\} failed/);
  assert.match(app, /if \(repWhyLogged\.get\(key\) === why\) return;/);
  assert.doesNotMatch(app, /logLine\([^\n]*\$\{t\.partner\}/);
});
