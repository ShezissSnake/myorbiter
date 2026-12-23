import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_REP_WINDOW, autoRepRun, marketNameOk, repCandidates, type AutoRepRun } from "../src/lib/core/trades";
import type { TradeLogEntry } from "../src/lib/backend";

const trade = (key: string, partner: string, at: number): TradeLogEntry => ({ key, at, partner, offered: [], received: [], platOut: 0, platIn: 20 });
const now = 10 * AUTO_REP_WINDOW;

test("auto +rep: one per partner, oldest trade first, none for someone already given", () => {
  const trades = [trade("c", "Bob", now - 1000), trade("b", "Ann", now - 2000), trade("a", "ann", now - 3000), trade("d", "Cid", now - 500)];
  assert.deepEqual(repCandidates(trades, { d: "given" }, now).map((t) => t.key), ["a", "c"], "Ann once (the older trade), Bob; Cid already has it");
});

test("auto +rep: skipped trades and old ones are left alone", () => {
  const trades = [trade("a", "Ann", now - 1000), trade("b", "Bob", now - AUTO_REP_WINDOW - 1)];
  assert.deepEqual(repCandidates(trades, { a: "skipped" }, now), []);
});

test("auto +rep: a purchase counts like a sale, within the last 24 hours only", () => {
  const hour = 60 * 60_000;
  const bought = (key: string, at: number): TradeLogEntry => ({ key, at, partner: "ExampleSeller", offered: [], received: [{ name: "Example Prime Blueprint", rank: null, count: 1 }], platOut: 30, platIn: 0 });
  assert.deepEqual(repCandidates([bought("p", now - 20 * hour)], {}, now).map((t) => t.partner), ["ExampleSeller"], "bought from 20 hours ago: that seller");
  assert.deepEqual(repCandidates([bought("p", now - 25 * hour)], {}, now), [], "25 hours ago: nobody");
});

/** One run of automatic +rep against stand-ins: what it looked up, gave, marked, told and how often it paced. */
function repRun(opts: { lookup?: (name: string) => Promise<unknown>; give?: (name: string) => Promise<"given" | "already" | "reported">; failedAt?: Record<string, number>; clock?: number } = {}) {
  const seen = { looked: [] as string[], given: [] as string[], marked: {} as Record<string, string>, told: [] as string[], failed: [] as string[], held: {} as Record<string, number>, paused: 0 };
  const run: AutoRepRun = {
    on: () => true,
    failedAt: (key) => opts.failedAt?.[key],
    lookup: async (name) => {
      seen.looked.push(name);
      return opts.lookup ? opts.lookup(name) : { slug: name.toLowerCase() };
    },
    give: async (name) => {
      seen.given.push(name);
      return opts.give ? opts.give(name) : "given";
    },
    mark: (key, how) => (seen.marked[key] = how),
    failed: (t, why, first) => {
      seen.failed.push(t.key);
      if (first) seen.told.push(`${t.partner}: ${why}`);
    },
    hold: (key, from) => void (seen.held[key] = from),
    waitAsked: (why) => /asked us to wait/.test(why),
    errorText: (e) => (e instanceof Error ? e.message : String(e)),
    pause: async () => {
      seen.paused++;
    },
    now: () => opts.clock ?? now,
    retryAfter: 15 * 60_000,
  };
  return { run, seen };
}

test("auto +rep: a lookup that fails is told once, kept for a later try and paced like a give that fails", async () => {
  const list = [trade("a", "Ann", now - 1000), trade("b", "Bob", now - 900)];
  const { run, seen } = repRun({ lookup: async (name) => { if (name === "Ann") throw new Error("warframe.market didn't answer"); return { slug: "bob" }; } });
  await autoRepRun(list, run);
  assert.deepEqual(seen.failed, ["a"], "Ann's trade is kept as failed, so the next run waits before trying it again");
  assert.deepEqual(seen.told, ["Ann: warframe.market didn't answer"], "and the player is told");
  assert.deepEqual(seen.given, ["Bob"], "Bob still gets +rep");
  assert.equal(seen.paused, 2, "the room between requests after the failed lookup too");
  assert.deepEqual(seen.marked, { b: "given" }, "Ann's trade is neither given nor skipped: tried again later");
});

test("auto +rep: a trade that failed lately waits out the retry, and is told no second time", async () => {
  const list = [trade("a", "Ann", now - 1000)];
  const lookupFails = async () => { throw new Error("warframe.market didn't answer"); };
  const early = repRun({ lookup: lookupFails, failedAt: { a: now - 60_000 } });
  await autoRepRun(list, early.run);
  assert.deepEqual(early.seen.looked, [], "a minute after the failure: not tried");
  const later = repRun({ lookup: lookupFails, failedAt: { a: now - 16 * 60_000 } });
  await autoRepRun(list, later.run);
  assert.deepEqual(later.seen.looked, ["Ann"], "after the wait: tried again");
  assert.deepEqual(later.seen.told, [], "failed before: not told again");
  assert.deepEqual(later.seen.failed, ["a"]);
});

test("auto +rep: warframe.market asking to wait on a lookup stops the run; a partner with no profile is skipped for good", async () => {
  const list = [trade("a", "Ann", now - 1000), trade("b", "Bob", now - 900), trade("c", "Cid", now - 800)];
  const { run, seen } = repRun({ lookup: async (name) => { if (name === "Ann") return null; if (name === "Bob") throw new Error("warframe.market asked us to wait until 12:00"); return {}; } });
  await autoRepRun(list, run);
  assert.deepEqual(seen.marked, { a: "skipped" }, "Ann has no profile: skipped");
  assert.deepEqual(seen.looked, ["Ann", "Bob"], "Cid waits for a later run");
  assert.deepEqual(seen.failed, ["b"]);
});

test("auto +rep: a wait asked for holds the failed trades due by then or within a minute, from when their run would have come; the others keep theirs", async () => {
  const min = 60_000;
  const list = [trade("a", "Ann", now - 1000), trade("b", "Bob", now - 900), trade("c", "Cid", now - 800), trade("d", "Dan", now - 700), trade("e", "Eve", now - 600), trade("f", "Fay", now - 500), trade("g", "Gus", now - 400)];
  const failedAt = { a: now - 15 * min + 2_000, b: now - 16 * min, c: now - 16 * min, d: now - 5 * min, f: now - 14 * min, g: now - 14 * min + 1 };
  const wait = repRun({ failedAt, give: async () => { throw new Error("warframe.market asked us to wait until 12:00"); } });
  await autoRepRun(list, wait.run);
  assert.deepEqual(wait.seen.given, ["Bob"]);
  assert.deepEqual(wait.seen.failed, ["b"], "only Bob's try failed");
  // The timer runs a trade a second past its wait: Cid's run would have come a second from now, Ann's
  // (due in 2 s) in 3 s, Fay's (due in a minute) in 61 s. Counted from any sooner, one could go sooner.
  assert.deepEqual(wait.seen.held, { a: now + 3_000, c: now + 1_000, f: now + min + 1_000 }, "Dan and Gus are over a minute from theirs, Eve hasn't been tried");
  assert.deepEqual(wait.seen.told, []);
  const other = repRun({ failedAt, give: async () => { throw new Error("warframe.market didn't answer"); } });
  await autoRepRun(list, other.run);
  assert.deepEqual(other.seen.given, ["Bob", "Cid", "Eve"]);
  assert.deepEqual(other.seen.held, {}, "any other failure holds nothing");
});

test("auto +rep: a partner whose name no warframe.market profile can have is skipped for good, not looked up on every run", async () => {
  assert.equal(marketNameOk("Example_Player-1.2"), true);
  assert.equal(marketNameOk("Example Player"), false, "a space");
  assert.equal(marketNameOk(".hidden"), false, "a dot first");
  assert.equal(marketNameOk("x".repeat(41)), false, "over 40");
  const { run, seen } = repRun();
  await autoRepRun([trade("a", "Example Player", now - 1000), trade("b", "Bob", now - 900)], run);
  assert.deepEqual(seen.looked, ["Bob"]);
  assert.deepEqual(seen.marked, { a: "skipped", b: "given" });
  assert.deepEqual(seen.told, []);
});
