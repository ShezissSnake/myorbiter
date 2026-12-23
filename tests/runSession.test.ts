// Two game sessions with no clock line in one run: each gets a key of this run's own, so what was
// read of the first (read once, read empty) says nothing of the second. A trade with no time already
// in the second session's log at its first read is neither logged nor marked sold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runSessions, type SessionRead } from "../src/lib/core/runSession";
import { tradesToMark } from "../src/lib/core/trades";
import type { Trade } from "../src/lib/core/types";

const NOW = 1_792_500_000_000;
const untimed = (uptime: number): Trade => ({ uptime, at: null as unknown as number, partner: "ExampleBuyer", offered: [{ name: "Example Alpha", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: 20 });
const read = (last_event: number | null, session: string | null = null, session_start: number | null = null): SessionRead => ({ session_start, session, last_event });

test("a session's key: its start when it has one; else one id per session, new when the uptime goes back or the session line changes", () => {
  const s = runSessions();
  assert.equal(s.of(read(100, null, 1_792_000_000)), 1_792_000_000);
  const a = s.of(read(100));
  assert.equal(s.of(read(250)), a, "the same session read again");
  const b = s.of(read(20));
  assert.notEqual(b, a, "uptime went back: the game started again");
  assert.notEqual(s.of(read(30, "another session line")), b);
  assert.match(String(a), /^nc:/);
});

/** The trade effect's bookkeeping, as App.svelte keeps it, over a run's reads. */
function run(reads: readonly { m: SessionRead; trades: readonly Trade[] }[]) {
  const sessions = runSessions();
  const readOnce = new Set<number | string>();
  const empty = new Set<number | string>();
  const seen: string[] = [];
  let acted: { recent: Trade[]; untimed: Trade[] } = { recent: [], untimed: [] };
  for (const { m, trades } of reads) {
    const key = sessions.of(m);
    if (!trades.length) {
      empty.add(key);
      continue;
    }
    const r = tradesToMark([...trades], m.session_start, seen, NOW, !readOnce.has(key), empty.has(key));
    if (!r.fresh.length) continue;
    readOnce.add(key);
    seen.push(...r.fresh);
    acted = { recent: r.recent, untimed: r.untimed };
  }
  return acted;
}

for (const [variant, first] of [
  ["the first session had trades", [{ m: read(500), trades: [untimed(400)] }]],
  ["the first session was read with no trade", [{ m: read(500), trades: [] }]],
] as const) {
  test(`two sessions with no clock line (${variant}): the second's first read, already holding a trade, logs and closes nothing`, () => {
    const acted = run([...first, { m: read(90), trades: [untimed(60)] }]);
    assert.deepEqual(acted, { recent: [], untimed: [] });
  });
}

test("one session with no clock line: read empty, then a trade (logged, not closed); a later read's trade goes as on main (marked)", () => {
  const t1 = untimed(60);
  assert.deepEqual(run([{ m: read(50), trades: [] }, { m: read(90), trades: [t1] }]), { recent: [], untimed: [t1] });
  const t2 = untimed(120);
  assert.deepEqual(run([{ m: read(50), trades: [] }, { m: read(90), trades: [t1] }, { m: read(130), trades: [t1, t2] }]), { recent: [t2], untimed: [] });
});

test("App.svelte keys the run's session sets by runSession, never by a shared \"?\"", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.doesNotMatch(app, /session \?\? "\?"/);
  for (const set of ["tradeSessionsRead", "tradeSessionsEmpty", "toldSessionsRead", "rivenSessionsRead"]) assert.match(app, new RegExp(`${set}\\.(has|add|set|get)\\(read!?`));
});
