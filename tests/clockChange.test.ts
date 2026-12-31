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
import { RIVEN_LISTS_GAP_MS, RivenListsTries, RivenListsWait } from "../src/lib/core/rivenLists";
import { rivenRecent } from "../src/lib/core/rivenSold";
import { madeSignedOut, SignedOutReads, tradeKey, tradesToMark } from "../src/lib/core/trades";
import type { Trade } from "../src/lib/core/types";
import { fresh } from "../src/lib/core/fresh";
import * as upkeep from "../src/lib/core/upkeep";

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

test("rivens no longer listed leave the memory past 500, newest kept, and it never grows without end", async () => {
  let round = 0;
  const gone = Array.from({ length: 480 }, (_, i) => `gone-${i}`);
  const { scan, settings } = rivenScans({ watch: 1, notified: gone, search: async (w) => page(`${w}-${round}`) });
  await scan();
  const kept = settings.game.rivensNotified;
  assert.equal(kept.length, 500);
  assert.deepEqual(kept.slice(60), gone.slice(0, 440));
  for (round = 1; round < 30; round++) await scan();
  assert.equal(settings.game.rivensNotified.length, 500);
  // One alert that fails every time (its weapon gone from warframe.market, say).
  const failing = rivenScans({ watch: 2, search: async (w) => {
    if (w === "w1") throw new Error("404");
    return page(`${w}-${round}`);
  } });
  for (round = 0; round < 120; round++) await failing.scan();
  assert.ok(failing.settings.game.rivensNotified.length <= 5_000, `${failing.settings.game.rivensNotified.length}`);
});
