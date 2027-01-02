// The computer's clock set back, or the computer asleep, while MyOrbiter runs. Every check asks "has
// enough time passed since the last one?": with the last one in the future (the clock went back since)
// the answer is yes, so no check waits for the clock to catch up. And the world state is read again
// within half a minute of waking. The page's own conditions are taken from App.svelte and run on a
// made-up clock; the stores run with stand-ins. Nothing reaches the network.
import "./support/runes";
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { market } from "../src/lib/backend";
import { cardsPollDue } from "../src/lib/core/cardsPoll";
import { dealsScanDue } from "../src/lib/core/deals";
import { signedInAt } from "../src/lib/core/readerFault";
import { RIVEN_LISTS_GAP_MS, RivenListsTries, RivenListsWait } from "../src/lib/core/rivenLists";
import { rivenRecent, rivenVerdict, type RivenSaleFacts } from "../src/lib/core/rivenSold";
import { madeSignedOut, SignedOutReads, tradeKey, tradesToMark } from "../src/lib/core/trades";
import type { Trade } from "../src/lib/core/types";
import { fresh } from "../src/lib/core/fresh";
import { clockSetBack, dueToShow, hiddenForWhisperOf, type HiddenForWhisper } from "../src/lib/core/lastCopy";
import * as upkeep from "../src/lib/core/upkeep";
import { LastCopyHiding } from "../src/lib/lastCopyHiding";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");
const { rivens, MINE_EVERY_MS } = await import("../src/lib/rivenStore.svelte");

const real = { ...market };
const realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;
beforeEach(() => void Object.assign(market, real));
afterEach(() => void (shift = 0));

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const START = 1_792_700_000_000;

const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
/** The first group of `re` in App.svelte. */
function part(re: RegExp): string {
  const m = app.match(re);
  assert.ok(m, `not in App.svelte: ${re}`);
  return m[1];
}
type Gate = (last: number, now: number) => boolean;
/** A condition of App.svelte that lets a check run (`!` in front: one that holds it back), by the names it reads. */
const gate = (cond: string, last: string, more: Record<string, unknown> = {}): Gate => {
  const names = Object.keys(more);
  const f = new Function(last, "now", "Date", "isFresh", ...names, `return ${cond};`);
  return (at, now) => f(at, now, { now: () => now }, (a: number, age: number, t = now) => fresh(a, age, t), ...names.map((n) => more[n]));
};

/** Each check, how often its timer looks (ms) and whether it runs then. */
const CHECKS: [string, number, Gate][] = [
  ["game log, game closed", 2 * SEC, gate(`!(${part(/if \(missionPolling \|\| \(gameIdle\(\) && (.+)\)\) return;/)})`, "lastMissionPoll")],
  ["TennoScope", 3 * SEC, gate(part(/tsPoll = setInterval\(\(\) => \(setupShown \|\| (.+?)\) && \(\(lastTsCheck = Date\.now\(\)\)/), "lastTsCheck")],
  ["listings", 15 * SEC, gate(part(/if \(mkt\.linked && !mkt\.busy && (.+)\) \{\s*lastOrders = Date\.now\(\);/), "lastOrders", { every: 30 * SEC })],
  ["riven alerts", 30 * SEC, gate(`!(${part(/if \(!settings\.rivenWatch\.length \|\| (.+)\) return;/)})`, "lastRivens")],
  ["relic prices", 30 * SEC, gate(`!(${part(/if \((.+)\) return;\s*relicPricesChecked = Date\.now\(\);/)})`, "relicPricesChecked")],
  ["cheap buys", 30 * SEC, (last, now) => dealsScanDue({ now, last, model: true, console: false, notify: true, cardOn: true, hidden: false })],
  ["reward cards, game closed", 800, (last, now) => cardsPollDue({ now, last, polling: false, console: false, report: { game_running: false } })],
];

/** How often a check runs in each hour of five, the clock set back by `back` ms after the second. */
function perHour(every: number, due: Gate, back: number): number[] {
  const out = [0, 0, 0, 0, 0];
  let last = START;
  for (let t = every; t <= 5 * HOUR; t += every) {
    const now = START + t - (t > 2 * HOUR ? back : 0);
    if (!due(last, now)) continue;
    last = now;
    out[Math.ceil(t / HOUR) - 1]++;
  }
  return out;
}

for (const [what, every, due] of CHECKS)
  test(`${what}: with the clock set back 2 hours, the check keeps its pace`, () => {
    const usual = perHour(every, due, 0);
    const back = perHour(every, due, 2 * HOUR);
    assert.ok(usual[1] > 0);
    // One more in the hour of the change at most: the check due at once.
    for (const [i, n] of back.entries()) assert.ok(n >= usual[i] - 1 && n <= usual[i] + 1, `hour ${i + 1}: ${n} checks, ${usual[i]} with the clock left alone (${back.join(", ")})`);
    // And over the hours after it (an hourly check could miss one hour's by its phase).
    const after = (xs: number[]) => xs.slice(2).reduce((a, b) => a + b, 0);
    assert.ok(after(back) >= after(usual) && after(back) <= after(usual) + 1, `after the change: ${after(back)} checks, ${after(usual)} with the clock left alone`);
  });

test("the pace with the clock left alone is what it was", () => {
  const pace = Object.fromEntries(CHECKS.map(([what, every, due]) => [what, perHour(every, due, 0)[1]]));
  assert.deepEqual(pace, { "game log, game closed": 360, TennoScope: 240, listings: 120, "riven alerts": 12, "relic prices": 1, "cheap buys": 6, "reward cards, game closed": 643 });
});

/**
 * When the page reads the world state (ms of running time), its own timer on a made-up one: a timer
 * counts only the time the computer runs, the clock what `clock` makes of it.
 */
function worldReads(run: number, clock: (t: number) => number): number[] {
  const timer = part(/\n( *livePoll = setInterval\([\s\S]+?\n?.*\);)\n/);
  const reads: number[] = [];
  let t = 0;
  let tick: (() => void) | null = null;
  let every = 0;
  const now = () => START + clock(t);
  new Function("setInterval", "refreshLive", "Date", "isFresh", `let livePoll; let lastLive = Date.now(); ${timer}`)(
    (f: () => void, ms: number) => ((tick = f), (every = ms)),
    () => reads.push(t),
    { now },
    (a: number, age: number, at = now()) => fresh(a, age, at),
  );
  for (t = every; t <= run; t += every) tick!();
  return reads;
}

test("after the computer wakes, the world state is read again within 30 seconds", () => {
  // Asleep for 8 hours, from any moment between two reads.
  for (let at = 20 * MIN; at < 25 * MIN; at += 7 * SEC) {
    const reads = worldReads(HOUR, (t) => t + (t > at ? 8 * HOUR : 0));
    const next = reads.find((t) => t > at)!;
    assert.ok(next - at <= 30 * SEC, `asleep at ${at / SEC} s: read ${(next - at) / SEC} s after waking`);
  }
});

test("a short sleep never leaves the world state older than its 5 minutes and one look", () => {
  for (const slept of [MIN, 3 * MIN, 4 * MIN + 50 * SEC])
    for (let at = 20 * MIN; at < 25 * MIN; at += 7 * SEC) {
      const clock = (t: number) => t + (t > at ? slept : 0);
      const reads = worldReads(HOUR, clock);
      const next = reads.findIndex((t) => t > at);
      // Awake again: what the clock read then, or the age allowed, whichever is later.
      const age = clock(reads[next]) - clock(reads[next - 1]);
      assert.ok(age <= 5 * MIN + 30 * SEC || reads[next] - at <= 30 * SEC, `asleep ${slept / SEC} s at ${at / SEC} s: ${age / SEC} s old`);
    }
});

test("the world state is read no more often than every 5 minutes, awake, after a sleep or with the clock set back", () => {
  assert.equal(worldReads(2 * HOUR, (t) => t).length, 24, "awake: 12 an hour");
  for (const [what, clock] of [
    ["slept 8 hours", (t: number) => t + (t > HOUR + 2 * MIN ? 8 * HOUR : 0)],
    ["set back 2 hours", (t: number) => t - (t > HOUR + 2 * MIN ? 2 * HOUR : 0)],
  ] as const) {
    const reads = worldReads(2 * HOUR, clock);
    assert.ok(reads.length >= 24 && reads.length <= 25, `${what}: ${reads.length}`);
    const close = reads.filter((t, i) => i && t - reads[i - 1] < 5 * MIN);
    assert.ok(close.length <= 1, `${what}: only the read the change itself brings comes sooner`);
  }
});

// ---------------------------------------------------------------- asking for an inventory read

/**
 * When the page asks TennoScope to read the inventory (ms into the game), by its own effect on a
 * made-up clock, set back by `back` at `change` (ms into the game). `reads`: when each inventory read
 * was made. The player signs in a minute into the game, or at `signIn`. The effect runs every 5 s, as
 * the log and the reports change, its timer on running time.
 */
function syncAsks(o: { back: number; change: number; reads: number[]; run: number; signIn?: number }): number[] {
  const js = ts.transpileModule(part(/\n( {2}const syncAsked = [\s\S]+?\n {2}\$effect\(\(\) => \{\n[\s\S]+?\n {2}\}\);)\n/), { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const clock = (t: number) => START + t - (t >= o.change ? o.back : 0);
  const from = Math.min(0, o.change, ...o.reads);
  let t = from;
  const asks: number[] = [];
  let timer: { at: number; f: () => void } | null = null;
  const tsc = { report: { setup: { access_mode: "full" }, game_running: false }, ask: async () => void asks.push(t) };
  const page = new Function(
    "ts", "onConsole", "signedInAt", "Date", "setTimeout", "clearTimeout",
    `let tick = 0, mission = null, model = null, run; const $effect = (f) => (run = f); ${js}; return { run, set: (m, d) => ((mission = m), (model = d)) };`,
  )(tsc, false, signedInAt, { now: () => clock(t) }, (f: () => void, ms: number) => ((timer = { at: t + ms, f }), 1), () => (timer = null)) as { run: () => void | (() => void); set: (m: unknown, d: unknown) => void };
  const signIn = o.signIn ?? MIN;
  let stop: void | (() => void) = undefined;
  for (; t <= o.run; t += SEC) {
    const due = timer as { at: number; f: () => void } | null;
    if (due && t >= due.at) {
      timer = null;
      due.f();
    }
    if (t % (5 * SEC)) continue;
    tsc.report.game_running = t >= 0;
    const read = o.reads.filter((r) => r <= t).at(-1);
    page.set(
      t < 0 ? null : { session_start: Math.floor(clock(0) / SEC), signed_in: t >= signIn ? signIn / SEC : null },
      read == null ? null : { observedAt: new Date(Math.floor(clock(read) / SEC) * SEC) },
    );
    if (stop) stop();
    stop = page.run();
  }
  return asks;
}

test("the clock set back during a game, an inventory read made in it isn't asked for again", () => {
  // Read a minute into the game and just before the change: the game is older than the change is long.
  for (const [back, change] of [[0, 30 * MIN], [MIN, 30 * MIN], [5 * MIN, 30 * MIN], [2 * HOUR, 3 * HOUR], [2 * HOUR, 30 * MIN]])
    assert.deepEqual(syncAsks({ back, change, reads: [-24 * HOUR, MIN, change - 30 * SEC], run: change + 5 * HOUR }), [], `set back ${back / MIN} min at ${change / MIN} min`);
});

test("the clock set back a little during a game, a read from before the game doesn't count as made in it", () => {
  for (const [back, change, read, signIn] of [[MIN, 80 * SEC, -30 * SEC, MIN], [5 * MIN, 68 * SEC, -220 * SEC, 258 * SEC]]) {
    const o = { change, reads: [read], signIn, run: HOUR };
    const usual = syncAsks({ ...o, back: 0 });
    const asks = syncAsks({ ...o, back });
    assert.equal(usual.length, 2);
    // Each ask waits for the clock to catch up, no longer.
    assert.deepEqual(asks.map((t, i) => t >= usual[i] && t <= usual[i] + back + 5 * MIN), [true, true], `set back ${back / MIN} min: asked at ${asks.map((t) => t / SEC)} s, ${usual.map((t) => t / SEC)} s with the clock left alone`);
  }
});

// ---------------------------------------------------------------- picking up new inventory reads

/**
 * The looks (ms of running time) at which the page reads TennoScope's data, by its own 20 s look on a
 * made-up clock. `writes`: when its database is written, and how far ahead of the clock another of its
 * files (the prices, say) was dated at the start. The stamp is the newest of their times, as data_stamp gives it.
 */
async function dataReads(o: { clock: (t: number) => number; ahead: number; writes: number[]; run: number }): Promise<number[]> {
  const js = ts.transpileModule(`const look = async () => {${part(/poll = setInterval\(async \(\) => \{([\s\S]+?)\n {6}\}, 20_000\);/)}\n};`, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  let t = 0;
  const now = () => START + o.clock(t);
  const dataStamp = async () => Math.max(START + o.ahead, ...o.writes.filter((w) => w <= t).map((w) => START + o.clock(w)));
  const reads: number[] = [];
  const look = new Function("dataStamp", "settings", "Date", "noteRead", `let stamp = ${START + o.ahead}, stampAhead = false; const reload = async () => { stamp = await dataStamp(); noteRead(); }; ${js}; return look;`)(dataStamp, { dataDir: "" }, { now }, () => reads.push(t)) as () => Promise<void>;
  for (t = 20 * SEC; t <= o.run; t += 20 * SEC) {
    await look();
    await new Promise((r) => setImmediate(r));
  }
  return reads;
}

test("the clock set back, a new inventory read is picked up at the next look, though another file is dated ahead", async () => {
  // Written as the clock was 2 hours fast, which is corrected at once; the last write comes just before the clock catches up.
  const writes = [90 * SEC, 30 * MIN + 5 * SEC, 100 * MIN, 2 * HOUR - 5 * SEC, 3 * HOUR];
  const reads = await dataReads({ clock: (t) => t, ahead: 2 * HOUR, writes, run: 4 * HOUR });
  for (const w of writes) assert.ok(reads.some((t) => t >= w && t <= w + 20 * SEC), `written at ${w / SEC} s: next read ${reads.find((t) => t >= w) ?? "never"}`);
  // Once the clock has caught up, only for a change.
  assert.deepEqual(reads.filter((t) => t > 2 * HOUR + 20 * SEC), [3 * HOUR]);
});

test("the clock left alone, TennoScope's data is read only when it changed", async () => {
  const writes = [90 * SEC, 30 * MIN + 5 * SEC, HOUR];
  assert.deepEqual(await dataReads({ clock: (t) => t, ahead: -HOUR, writes, run: 2 * HOUR }), [100 * SEC, 30 * MIN + 20 * SEC, HOUR]);
});

// ---------------------------------------------------------------- sales

const sale = (session: number, minutes: number): Trade => ({ uptime: minutes * 60, at: session + minutes * 60, partner: "ExamplePlayer", offered: [{ name: "Example Prime Blueprint", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: 20 });

/** What becomes of `t`, read in a session begun after the clock went back, by the page's steps. */
function soldAfterBack(o: { signedInAt: number; session: number; t: Trade; firstReadAt: number; had?: Trade[] }) {
  const out = new SignedOutReads();
  const old = o.signedInAt / 1000 - 86_400;
  out.read(false, [], old, o.signedInAt - 5 * SEC);
  out.read(true, [], old, o.signedInAt);
  const had = o.had ?? [];
  out.read(true, had, o.session, o.firstReadAt);
  const first = { at: o.firstReadAt, had: new Set(had.map((t) => tradeKey(o.session, t))) };
  const now = o.t.at! * 1000 + 2 * SEC;
  out.read(true, [...had, o.t], o.session, now);
  const m = tradesToMark([o.t], o.session, [], now, false, true, first, out);
  return { marked: m.recent.length, left: m.before.length, out, now };
}

test("a sale made after the clock was set back 2 hours is marked sold, though MyOrbiter signed in by the old clock", () => {
  // Signed in a minute before the clock went back; the game started a minute after.
  const back = START - 2 * HOUR;
  const session = (back + 2 * MIN) / 1000;
  for (const minutes of [5, 30, 90, 150]) {
    const t = sale(session, minutes);
    const { marked, left, out, now } = soldAfterBack({ signedInAt: START, session, t, firstReadAt: back + 2 * MIN + 10 * SEC });
    assert.deepEqual({ marked, left }, { marked: 1, left: 0 }, `${minutes} min into the session`);
    // A riven given in it goes by the same note.
    assert.equal(rivenRecent(t, now, { at: now, firstRead: false, signedOut: madeSignedOut(t, session, out) }, back + 2 * MIN), true);
  }
});

test("the clock set back, a trade that may be from before the sign-in or the first read is still left listed", () => {
  const back = START - 2 * HOUR;
  // In the log at the session's first read.
  const session = (back - 30 * MIN) / 1000;
  const t = sale(session, 31);
  assert.deepEqual((({ marked, left }) => ({ marked, left }))(soldAfterBack({ signedInAt: START, session, t, firstReadAt: back + 2 * MIN, had: [t] })), { marked: 0, left: 1 });
  // A session the old clock began, read while signed out: its times are the old clock's.
  const out = new SignedOutReads();
  const oldSession = (START - 30 * MIN) / 1000;
  out.read(false, [], oldSession, START);
  out.read(true, [], oldSession, START + SEC);
  out.read(true, [], oldSession, back + MIN);
  assert.equal(madeSignedOut({ ...sale(oldSession, 0), at: START / 1000 - 5 }, oldSession, out), true, "made before the sign-in");
  assert.equal(madeSignedOut(sale(oldSession, 40), oldSession, out), false, "made after it");
  // One the old clock began, first read after the change: it starts in the future.
  const late = new SignedOutReads();
  late.read(false, [], null, START);
  late.read(true, [], null, START + SEC);
  late.read(true, [], oldSession, back + MIN);
  assert.equal(madeSignedOut({ ...sale(oldSession, 0), at: START / 1000 - 5 }, oldSession, late), true);
  // Signed out again since: the new clock's sign-in is the one that counts.
  const again = new SignedOutReads();
  const s2 = (back + MIN) / 1000;
  again.read(false, [], null, START);
  again.read(true, [], null, START + SEC);
  again.read(true, [], s2, back + 2 * MIN);
  again.read(false, [], s2, back + 20 * MIN);
  again.read(true, [], s2, back + 25 * MIN);
  assert.equal(madeSignedOut(sale(s2, 22), s2, again), true, "made while signed out");
  assert.equal(madeSignedOut(sale(s2, 30), s2, again), false, "made after signing in again");
});

/**
 * What the page decides of a riven given in a trade at `t.at`, by its own steps on a made-up clock:
 * `reads` are the inventory reads as TennoScope's reports brought them (when, and how many rivens
 * like the auction's they hold), `clock` what the computer's clock says at each moment.
 */
function rivenDecision(o: { clock: (t: number) => number; reads: [number, number][]; from: number; trade: number; tradeAt: number; decided: number }) {
  const body = part(/\n {2}let rivensSeen: [^\n]+\n([\s\S]+?)\n {2}\/\*\* The held rivens/);
  const js = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  let t = o.from;
  const DateNow = { now: () => o.clock(t) };
  const tsc: { report: unknown } = { report: null };
  const page = new Function("ts", "Date", `let tick = Date.now(); let rivensSeen = null; const effects = []; const $effect = (f) => effects.push(f); ${js}; return { run: () => ((tick = Date.now()), effects.forEach((f) => f())), seen: () => rivensSeen };`)(tsc, DateNow) as { run: () => void; seen: () => { list: unknown[]; at: number } | null };
  const key = "s|1";
  const rivenSeenAt = new Map<string, number>();
  const rivenSeenRead = new Map<string, unknown>();
  // What the page notes as it first sees the trade.
  const note = new Function("rivenFirstSeen", "rivenSeenAt", "rivenSeenRead", "rivensSeen", "tradeKey", "Date", "trades", "session", "firstRead", part(/\n( {6}for \(const t of trades\) \{\n {8}if \(rivenFirstSeen[\s\S]+?\n {6}\})\n/));
  let held = 0;
  for (; t <= o.decided; t += SEC) {
    const read = o.reads.find(([at]) => at === t);
    if (read) {
      held = read[1];
      tsc.report = { rivens: Array.from({ length: held }, (_, i) => ({ i })), platinum: t };
    }
    // The effects run as a report comes, and every half minute with the page's `tick`.
    if (tsc.report && (read || (t - o.from) % (30 * SEC) === 0)) page.run();
    if (t === o.trade + 2 * SEC) note(new Map(), rivenSeenAt, rivenSeenRead, page.seen(), () => key, DateNow, [{}], 1, false);
  }
  const trade: Trade = { uptime: 600, at: o.tradeAt / 1000, partner: "ExamplePlayer", offered: [{ name: "Example Rifle Visi-critatis", rank: 8, count: 1, riven: true }], received: [], platinum_offered: 0, platinum_received: 100 };
  const facts = part(/rivenVerdict\((\{ trade: t, item, .+? \})\)/);
  const names = {
    t: trade, item: trade.offered[0], settings: { market: { autoTrades: true } }, mkt: { linked: true }, recent: true, key, rivenSeenAt, rivenSeenRead, heldRead: page.seen()?.list, now: o.clock(o.decided),
    auctions: [{ id: "A", weapon: "example_rifle", name: "visi-critatis", rank: 8, closed: false }],
    meta: { weapons: [{ slug: "example_rifle", name: "Example Rifle" }], attributes: [] },
    held: { rivens: Array.from({ length: held }, () => ({ weapon: "example_rifle", name: "visi-critatis" })), at: page.seen()!.at },
  };
  const v = rivenVerdict(new Function(...Object.keys(names), `return ${facts};`)(...Object.values(names)) as RivenSaleFacts);
  return v.do === "tell" ? `tell: ${v.why}` : v.do;
}

test("the clock set back during a game session, an auction that may be for the riven kept isn't closed", () => {
  // Two rivens of one name, one sold 10 minutes after the change, and a read 20 s after the sale
  // that still holds the other. The session's own times go on by the old clock.
  const trade = START + 10 * MIN;
  const run = (back: number, decided: number, left = 1) => rivenDecision({ clock: (t) => t - (t > START ? back : 0), reads: [[START - MIN, left + 1], [trade + 20 * SEC, left]], from: START - 2 * MIN, trade, tradeAt: trade, decided });
  assert.match(run(0, trade + MIN), /^tell: your inventory still holds a riven that may be it/);
  const unknown = /^tell: whether your inventory was last read before or after this trade isn't known, so another riven of that name can't be ruled out$/;
  assert.match(run(2 * HOUR, trade + MIN), unknown);
  // Decided only once the clock has caught up with the trade's time.
  assert.match(run(5 * MIN, trade + 7 * MIN), unknown);
  // No such riven left: whenever the read was, the auction is the sold one's.
  assert.equal(run(2 * HOUR, trade + MIN, 0), "close");
});

test("the clock set back between a riven's sale and its decision, an auction that may be for the riven kept isn't closed", () => {
  // Two rivens of one name, one sold; the read after the sale still holds the other. The decision
  // waits (the auctions' first read failed, or the riven lists were missing) until the clock has
  // passed the trade's time again.
  const trade = START + 10 * MIN;
  const run = (back: number, change: number, read: number, decided: number, left = 1) =>
    rivenDecision({ clock: (t) => t - (t >= trade + change ? back : 0), reads: [[START - MIN, left + 1], [trade + read, left]], from: START - 2 * MIN, trade, tradeAt: trade, decided: trade + decided });
  for (const [back, change, read, decided] of [
    [0, 20 * SEC, 10 * SEC, 65 * SEC],
    [45 * SEC, 20 * SEC, 10 * SEC, 65 * SEC],
    [2 * MIN, 20 * SEC, 10 * SEC, 130 * SEC],
    [10 * MIN, 20 * SEC, 10 * SEC, 15 * MIN],
    // Set back between the sale and the read.
    [30 * SEC, 10 * SEC, 20 * SEC, 65 * SEC],
  ]) {
    assert.match(run(back, change, read, decided), /^tell: your inventory still holds a riven that may be it$/, `set back ${back / SEC} s, ${change / SEC} s after the sale`);
    assert.equal(run(back, change, read, decided, 0), "close", "none left: the auction is the sold one's");
  }
  // The only such riven sold, and no read since the sale: it is the one the read held.
  for (const back of [0, 45 * SEC]) assert.equal(rivenDecision({ clock: (t) => t - (t >= trade + 20 * SEC ? back : 0), reads: [[START - MIN, 1]], from: START - 2 * MIN, trade, tradeAt: trade, decided: trade + 65 * SEC }), "close");
});

test("an inventory read between a riven's sale and its first sight, the clock set back after: the auction of the riven kept isn't closed", () => {
  // Two rivens of one name, one sold; the read that still holds the other is the one held as the trade is first seen.
  const trade = START + 10 * MIN;
  for (const [back, decided] of [[0, 65 * SEC], [45 * SEC, 65 * SEC], [2 * MIN, 130 * SEC], [10 * MIN, 15 * MIN]])
    assert.match(rivenDecision({ clock: (t) => t - (t >= trade + 20 * SEC ? back : 0), reads: [[START - MIN, 2], [trade + SEC, 1]], from: START - 2 * MIN, trade, tradeAt: trade, decided: trade + decided }), /^tell: your inventory still holds a riven that may be it$/, `set back ${back / SEC} s`);
});

test("the clock set back before a game session, the only such riven sold in it is told until an inventory read comes", () => {
  const trade = START + 12 * MIN;
  const run = (back: number, reads: [number, number][]) => {
    const clock = (t: number) => t - (t > START ? back : 0);
    return rivenDecision({ clock, reads: [[START - MIN, 1], ...reads], from: START - 2 * MIN, trade, tradeAt: clock(trade), decided: trade + MIN });
  };
  assert.equal(run(0, []), "close");
  // The read's time is the old clock's, later than the trade's: not closed, as it can't be told from a read made after it.
  assert.match(run(2 * HOUR, []), /^tell: your inventory still holds a riven that may be it$/);
  // A read since the change, before the sale or after it.
  assert.equal(run(2 * HOUR, [[START + 5 * MIN, 1]]), "close");
  assert.equal(run(2 * HOUR, [[trade + 20 * SEC, 0]]), "close");
});

/** The last-copy rule's timer over `run` ms from a whisper at START, the clock set back by `back` a minute after; `reads`: when an inventory read is made (ms from the whisper). When it was shown again (ms from the whisper), or null. */
async function shownAfter(o: { back: number; reads: number[]; run: number; whisper?: number }) {
  const clock = (t: number) => START + t - (t >= MIN ? o.back : 0);
  const order = { id: "a", itemId: "it", type: "sell", visible: true, quantity: 1 };
  // Read by the clock of that moment, to the second.
  const made = (t: number) => ({ observedAt: new Date(Math.floor(clock(t) / SEC) * SEC) });
  const first = Math.min(...o.reads);
  const market = { linked: true, orders: [order], model: made(first), item: () => ({ name: "Example Mod" }), note: () => {}, setShown: async (os: (typeof order)[], visible: boolean, _r?: boolean, each?: (x: typeof order) => void) => (os.forEach((x) => ((x.visible = visible), each?.(x))), os) };
  let t = o.whisper ?? 0;
  const saved = { optIn: true, minutes: 10, hidden: [] as HiddenForWhisper[] };
  // Started afresh at each look, as after a restart: only what is saved, and loads again, counts.
  const rule = () => {
    saved.hidden = hiddenForWhisperOf(JSON.parse(JSON.stringify(saved.hidden)));
    return new LastCopyHiding(market as never, () => saved, () => clock(t));
  };
  await rule().hide(["ExamplePlayer"]);
  assert.equal(order.visible, false);
  for (t += 30 * SEC; t <= o.run; t += 30 * SEC) {
    const done = o.reads.filter((r) => r <= t);
    market.model = made(Math.max(...done));
    await rule().showDue();
    if (order.visible) return t;
  }
  return null;
}

test("a listing hidden by a whisper before the clock was set back comes back after its wait, from the change", async () => {
  const reads = [-5 * MIN, 5 * MIN, 9 * MIN];
  assert.equal(await shownAfter({ back: 0, reads, run: HOUR }), 10 * MIN);
  const at = await shownAfter({ back: 2 * HOUR, reads, run: 4 * HOUR });
  assert.ok(at != null && at >= 11 * MIN && at <= 11 * MIN + 30 * SEC, `shown ${at == null ? "never" : `after ${at / MIN} min`}`);
});

test("the clock set back, a listing hidden by a whisper still comes back only against a read made since", async () => {
  // The only read is from before the whisper, by the old clock: a later time than the new clock's,
  // which the clock catches up with 2 hours on.
  assert.equal(await shownAfter({ back: 2 * HOUR, reads: [-5 * MIN], run: 5 * HOUR }), null);
  // The same with the whisper itself after the change.
  assert.equal(await shownAfter({ back: 2 * HOUR, reads: [-5 * MIN], run: 5 * HOUR, whisper: 3 * MIN }), null);
  // The clock passes the read's time between the whisper and the timer's next look.
  assert.equal(await shownAfter({ back: 3 * MIN, reads: [40 * SEC], run: 5 * HOUR, whisper: MIN + 155 * SEC }), null);
  // And a read made later brings it back at once.
  assert.equal(await shownAfter({ back: 2 * HOUR, reads: [-5 * MIN, 3 * HOUR], run: 5 * HOUR }), 3 * HOUR);
});

test("the clock set back, a listing hidden on another platform keeps its own, and waits for a read made since as well", () => {
  const read = START - MIN;
  const back = START - 2 * HOUR;
  const hidden = clockSetBack([{ id: "pc1", at: START, whose: "a|pc" }, { id: "x1", at: START, whose: "a|xbox" }], back, read);
  assert.deepEqual(hidden, [{ id: "pc1", at: back, oldRead: read, whose: "a|pc" }, { id: "x1", at: back, oldRead: read, whose: "a|xbox" }]);
  assert.deepEqual(hiddenForWhisperOf(JSON.parse(JSON.stringify(hidden))), hidden, "saved and loaded whole");
  assert.deepEqual(hiddenForWhisperOf([{ id: "a", at: 1, oldRead: "2" }]), [{ id: "a", at: 1 }], "a damaged one loads as none");
  const orders = [{ id: "pc1", itemId: "it", type: "sell", platinum: 20, quantity: 1, rank: null, subtype: null, visible: false, updatedAt: null }] as never;
  // On PC, the clock past the old read's time: neither is shown against it, and Xbox's stays as it is.
  const old = dueToShow(hidden, orders, START + HOUR, 10, read, "a|pc");
  assert.deepEqual([old.show, old.keep, old.waiting], [[], hidden, [hidden[0]]]);
  const since = dueToShow(hidden, orders, START + HOUR, 10, back + 5 * MIN, "a|pc");
  assert.deepEqual([since.show, since.keep], [orders, [hidden[1]]]);
});

test("a riven sale waiting for another try isn't held by the clock set back", () => {
  const tries = new RivenListsTries();
  assert.equal(tries.take(["1|60"], START), 1);
  tries.done(false, START);
  assert.equal(tries.take(["1|60"], START + RIVEN_LISTS_GAP_MS - 1), null, "a minute apart");
  assert.equal(tries.take(["1|60"], START - 2 * HOUR), 2);
  const wait = new RivenListsWait();
  wait.failed("timed out", START);
  assert.equal(wait.holds(START + MIN - 1), true);
  assert.equal(wait.holds(START + MIN), false);
  assert.equal(wait.holds(START - 2 * HOUR), false);
  // The auctions' read, on the page: a minute after one that failed.
  const failed = START;
  const cond = part(/if \((.+)\) return;\s*for \(const t of step\.due\) rivenHandling\.add/);
  const [name, value] = cond.includes("rivenReadAgainAt") ? ["rivenReadAgainAt", failed + MIN] : ["rivenReadFailedAt", failed];
  const held = gate(cond, name as string);
  assert.equal(held(value as number, START + MIN - 1), true);
  assert.equal(held(value as number, START + MIN), false);
  assert.equal(held(value as number, START - 2 * HOUR), false);
});

// ---------------------------------------------------------------- the stores

test("signed in but warframe.market unreachable: the next try comes, though the clock went back", async () => {
  let tries = 0;
  const own = mkt as unknown as { init: () => Promise<void>; lastRetry: number; retries: number };
  own.init = async () => void tries++;
  const account = mkt.account;
  try {
    mkt.account = { linked: true, backing: "keyring", profile: null, error: null } as never;
    Object.assign(own, { lastRetry: 0, retries: 0 });
    await mkt.retryIfDisconnected(START);
    await mkt.retryIfDisconnected(START + 30 * SEC);
    assert.equal(tries, 1, "not sooner than its wait");
    await mkt.retryIfDisconnected(START - 2 * HOUR);
    assert.equal(tries, 2);
  } finally {
    delete (own as { init?: unknown }).init;
    mkt.account = account;
    Object.assign(own, { lastRetry: 0, retries: 0 });
  }
});

test("a riven search kept from before the clock went back is asked again", async () => {
  let asked = 0;
  market.rivenAuctions = (async () => (asked++, [])) as never;
  rivens.results = {};
  await rivens.search("example_rifle", ["critical_chance"], null);
  await rivens.search("example_rifle", ["critical_chance"], null);
  assert.equal(asked, 1, "kept for 10 minutes");
  shift = -2 * HOUR;
  await rivens.search("example_rifle", ["critical_chance"], null);
  assert.equal(asked, 2, "read in the future: asked again");
  await rivens.search("example_rifle", ["critical_chance"], null);
  assert.equal(asked, 2, "and that answer is kept");
});

test("your riven auctions are read again on a page's ask, though the clock went back", async () => {
  let reads = 0;
  market.myAuctions = (async () => (reads++, [])) as never;
  await rivens.refreshMine("example|pc", START);
  await rivens.refreshMine("example|pc", START + MINE_EVERY_MS - 1);
  assert.equal(reads, 1, "every 5 minutes at most");
  await rivens.refreshMine("example|pc", START - 2 * HOUR);
  assert.equal(reads, 2);
  await rivens.refreshMine("example|pc", START - 2 * HOUR + MIN);
  assert.equal(reads, 2, "and at the same pace from there");
});

test("a Sell doesn't go by a list of your auctions read before the clock went back", async () => {
  const sell = () => rivens.sell({ type: "riven", weapon_url_name: "example_rifle", name: "Test-name", attributes: [], re_rolls: 0, mastery_level: 8, mod_rank: 0, polarity: "madurai" } as never, 100, 100).catch(() => {});
  Object.assign(rivens, { mine: [], mineAt: Date.now(), mineSentAt: Date.now() });
  const order: string[] = [];
  market.myAuctions = (async () => (order.push("read"), [])) as never;
  market.createAuction = (async () => (order.push("create"), { id: "new" })) as never;
  shift = -2 * HOUR;
  await sell();
  assert.equal(order[0], "read", order.join(", "));
});

test("relic prices read before the clock went back are read again, and kept a day otherwise", async () => {
  mkt.items = [{ id: "r", slug: "axi_x1_relic", name: "Axi X1 Relic", tags: ["relic"], subtypes: ["intact"] }] as never;
  let asked = 0;
  market.history = (async () => (asked++, [])) as never;
  const had = { "Axi X1": { at: START, prices: {}, how: "median" as const } };
  assert.equal(await mkt.readRelicPrices(["Axi X1"], had, START + 23 * HOUR), null);
  assert.equal(asked, 0);
  const next = await mkt.readRelicPrices(["Axi X1"], had, START - 2 * HOUR);
  assert.equal(next?.["Axi X1"].at, START - 2 * HOUR);
});

// ---------------------------------------------------------------- riven alerts already told

/** The page's own scan of riven alerts, with `search` as warframe.market; what each scan told of. */
function rivenScans(o: { search: (weapon: string) => Promise<{ id: string; price: number | null; name: string; seller: string }[]>; watch: number; notified?: string[] }) {
  const body = part(/const scanRivens = oneAtATime\((async \(\) => \{[\s\S]+?\n {2}\})\);/);
  const js = ts.transpileModule(`const scan = ${body};`, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const settings = {
    game: { rivensNotified: o.notified ?? [] },
    notify: { rivens: true },
    rivenWatch: Array.from({ length: o.watch }, (_, i) => ({ id: `${i}`, weapon: `w${i}`, weaponName: `Example ${i}`, positive: [], negative: null, maxPrice: 100 })),
  };
  const told: number[] = [];
  const tell = (_kind: string, title: string) => void told.push(title.startsWith("A riven") ? 1 : parseInt(title));
  const scan = new Function("settings", "rivens", "tell", "keepListed", `${js}; return scan;`)(settings, { search: o.search }, tell, (upkeep as Record<string, unknown>).keepListed) as () => Promise<void>;
  return { scan, told, settings };
}
const page = (weapon: string, n = 60, price = 50) => Array.from({ length: n }, (_, i) => ({ id: `${weapon}-${i}`, price, name: "Test-name", seller: "ExamplePlayer" }));

test("with more than 500 matching rivens, each is told of once while it stays listed", async () => {
  for (const watch of [8, 9, 12]) {
    const { scan, told } = rivenScans({ watch, search: async (w) => page(w) });
    for (let i = 0; i < 6; i++) await scan();
    assert.deepEqual(told, [watch * 60], `${watch} alerts`);
  }
});

test("a new riven among more than 500 is told of alone, and one whose price went up and back isn't told again", async () => {
  let price = 50;
  let extra: ReturnType<typeof page> = [];
  const { scan, told } = rivenScans({ watch: 10, search: async (w) => (w === "w0" ? [...page(w, 60, price), ...extra] : page(w)) });
  await scan();
  price = 500; // over the player's price: listed still
  extra = [{ id: "new", price: 40, name: "Test-name", seller: "ExamplePlayer" }];
  await scan();
  price = 50;
  extra = [...extra, { id: "newer", price: 40, name: "Test-name", seller: "ExamplePlayer" }];
  await scan();
  await scan();
  assert.deepEqual(told, [600, 1, 1]);
});

// A search gives its 60 cheapest: a cheaper riven listed pushes the last one out, still listed.
test("a riven pushed out of its search's 60 cheapest and back isn't told again", async () => {
  for (const watch of [8, 9, 12]) {
    let cheaper: ReturnType<typeof page> = [];
    const { scan, told } = rivenScans({ watch, search: async (w) => (w === "w0" ? [...cheaper, ...page(w)].slice(0, 60) : page(w)) });
    await scan();
    cheaper = [{ id: "cheaper", price: 40, name: "Test-name", seller: "ExamplePlayer" }];
    await scan();
    cheaper = []; // sold: the one pushed out is 60th again
    await scan();
    assert.deepEqual(told, [watch * 60, 1], `${watch} alerts`);
  }
});

test("a riven listed for long and then pushed out isn't forgotten before those gone earlier", async () => {
  let round = 0;
  let cheaper: ReturnType<typeof page> = [];
  const { scan, told } = rivenScans({ watch: 9, search: async (w) => (w === "w0" ? [...cheaper, ...page(w)].slice(0, 60) : w === "w1" ? page(`${w}-${round}`) : page(w)) });
  await scan();
  for (round = 1; round <= 10; round++) await scan(); // 600 others come and go meanwhile
  round = 10;
  cheaper = [{ id: "cheaper", price: 40, name: "Test-name", seller: "ExamplePlayer" }];
  await scan();
  cheaper = [];
  await scan();
  assert.deepEqual(told, [540, ...Array<number>(10).fill(60), 1]);
});

test("a search that fails for a while doesn't bring its rivens back as news", async () => {
  let down = false;
  let extra: ReturnType<typeof page> = [];
  const { scan, told } = rivenScans({
    watch: 10,
    search: async (w) => {
      if (down && w === "w3") throw new Error("Couldn't reach warframe.market (timed out)");
      return w === "w0" ? [...page(w), ...extra] : page(w);
    },
  });
  await scan();
  down = true;
  extra = [{ id: "new", price: 40, name: "Test-name", seller: "ExamplePlayer" }];
  await scan();
  down = false;
  await scan();
  assert.deepEqual(told, [600, 1]);
});

test("rivens no longer listed leave the memory past 500 besides those listed, newest kept, and it never grows without end", async () => {
  let round = 0;
  const gone = Array.from({ length: 480 }, (_, i) => `gone-${i}`);
  const { scan, settings } = rivenScans({ watch: 1, notified: gone, search: async (w) => page(`${w}-${round}`) });
  await scan();
  const kept = settings.game.rivensNotified;
  assert.equal(kept.length, 540);
  assert.deepEqual(kept.slice(60), gone);
  for (round = 1; round < 30; round++) await scan();
  assert.equal(settings.game.rivensNotified.length, 560);
  // One alert that fails every time (its weapon gone from warframe.market, say).
  const failing = rivenScans({ watch: 2, search: async (w) => {
    if (w === "w1") throw new Error("404");
    return page(`${w}-${round}`);
  } });
  for (round = 0; round < 120; round++) await failing.scan();
  assert.ok(failing.settings.game.rivensNotified.length <= 5_060, `${failing.settings.game.rivensNotified.length}`);
});
