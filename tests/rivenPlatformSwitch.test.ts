// A change of platform (Settings → Platform) while a riven auction is being closed, repriced or put
// up (rivenStore.svelte.ts): each stays with the account and platform it began on. The stand-in
// warframe.market below keeps each platform's auctions apart and notes the platform each change
// reached it on; a read answers with the list of the platform in use as it was sent, after any wait
// in the queue. Made-up rivens; nothing reaches the network.
import { effectRoot, flush } from "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { market, type Platform } from "../src/lib/backend";
import { parseMyAuctions, type AuctionItem, type MyAuction, type RivenMeta } from "../src/lib/core/rivens";
import { errorText } from "../src/lib/core/errorText";
import * as lists from "../src/lib/core/rivenLists";
import * as sale from "../src/lib/core/rivenSold";
import { rivenVerdict, stillToClose, type RivenSold } from "../src/lib/core/rivenSold";
import { tradeKey } from "../src/lib/core/trades";
import type { Trade, TradeItem } from "../src/lib/core/types";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { rivens } = await import("../src/lib/rivenStore.svelte");
const { mkt } = await import("../src/lib/marketStore.svelte");
// @ts-expect-error: Svelte's client internals have no type declarations
const internal = (await import("svelte/internal/client")) as { proxy: <T>(v: T) => T; user_effect: (f: () => void) => void; untrack: <T>(f: () => T) => T };
const real = { ...market };

const TIMED_OUT = "Couldn't reach warframe.market (timed out)";
const item: AuctionItem = {
  type: "riven", weapon_url_name: "braton", name: "visi-critatis", re_rolls: 2, mastery_level: 8, mod_rank: 0, polarity: "madurai",
  attributes: [
    { url_name: "critical_chance", value: 150.5, positive: true },
    { url_name: "damage_vs_grineer", value: -40.2, positive: false },
  ],
};
type Raw = { id: string; starting_price: number; buyout_price: number; visible: boolean; closed: boolean; note_raw: string; minimal_reputation: number; item: AuctionItem };
const raw = (id: string): Raw => ({ id, starting_price: 100, buyout_price: 100, visible: true, closed: false, note_raw: "", minimal_reputation: 0, item: { ...item } });

/** The stand-in: what each platform holds, and every change with the platform it reached the site on. */
const site = {
  on: "pc" as Platform,
  auctions: {} as Partial<Record<Platform, Raw[]>>,
  sent: [] as string[],
  /** Called as a request leaves; what it returns is waited for before the answer. */
  hold: null as ((what: string) => Promise<void> | void) | null,
  /** While set, a read of the auctions waits for it before it leaves. */
  queue: null as Promise<void> | null,
  /** Changes that get no answer in time ("close", "create"), and whether the site made them all the same. */
  lost: new Set<string>(),
  madeAnyway: false,
};
const held = () => {
  let go = () => {};
  const p = new Promise<void>((r) => (go = r));
  return { p, go };
};
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};
/** The auction a close is for, while a read still has it open. */
const still = (id: string) => (list: MyAuction[]) => list.find((a) => a.id === id && !a.closed) ?? null;
/** What a call came to: its answer, or the reason it threw. */
const outcome = (p: Promise<unknown>) => p.then((v) => `answered: ${v ?? "done"}`, (e) => `threw: ${(e as Error).message}`);

beforeEach(async () => {
  Object.assign(market, real);
  site.hold = null;
  site.queue = null;
  site.lost.clear();
  site.madeAnyway = false;
  market.setPlatform = (async (p: Platform) => {
    await site.hold?.("platform");
    site.on = p;
  }) as never;
  market.myAuctions = async () => {
    // A read waiting for its turn names its platform only when it goes.
    if (site.queue) await site.queue;
    const on = site.on;
    await site.hold?.("auctions");
    return (site.auctions[on] ?? []).map((a) => ({ ...a }));
  };
  market.closeAuction = async (id: string) => {
    const on = site.on;
    site.sent.push(`close ${id} on ${on}`);
    await site.hold?.("close");
    const done = () => (site.auctions[on] ?? []).forEach((a) => a.id === id && (a.closed = true));
    if (!site.lost.has("close")) return done();
    if (site.madeAnyway) done();
    throw new Error(TIMED_OUT);
  };
  market.updateAuction = (async (id: string, change: { buyout_price: number }) => {
    const on = site.on;
    site.sent.push(`reprice ${id} to ${change.buyout_price} on ${on}`);
    (site.auctions[on] ?? []).forEach((a) => a.id === id && (a.buyout_price = change.buyout_price));
  }) as never;
  market.createAuction = (async () => {
    const on = site.on;
    site.sent.push(`create on ${on}`);
    await site.hold?.("create");
    const done = () => (site.auctions[on] ??= []).push(raw(`new-${on}`));
    if (!site.lost.has("create")) return done();
    if (site.madeAnyway) done();
    throw new Error(TIMED_OUT);
  }) as never;
  // Back on PC, with nothing kept from the test before.
  await mkt.usePlatform("pc");
  site.on = "pc";
  site.auctions = {};
  site.sent = [];
  rivens.forgetMine();
  Object.assign(rivens as unknown as object, { unchecked: false, sending: [], notFound: [], changing: 0 });
});

/** A close for a riven sold in game whose read is out, on PC, when a switch to Xbox begins; `through`: the switch ends before the read answers. */
async function closeAcross(through: boolean) {
  site.auctions = { pc: [raw("a1")], xbox: [] };
  const read = held();
  const move = held();
  site.hold = (what) => (what === "auctions" ? read.p : what === "platform" && !through ? move.p : undefined);
  const close = rivens.closeIfStill("a1", still("a1"));
  await settle();
  const change = mkt.usePlatform("xbox");
  await settle();
  // The read sent on PC answers now, with PC's list.
  read.go();
  try {
    assert.equal(await outcome(close), "answered: unread");
    assert.deepEqual(site.sent, [], "no close goes out");
  } finally {
    move.go();
    await change;
  }
  assert.equal(site.auctions.pc?.[0].closed, false);
}

test("a close for a riven sold in game, whose read was answered after a platform switch, sends nothing", async () => {
  await closeAcross(true);
});

test("a close for a riven sold in game, whose read was answered while a platform switch that began after it is under way, sends nothing", async () => {
  await closeAcross(false);
});

test("a close for a riven sold in game, asked for while a platform switch is under way, sends nothing", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [] };
  const move = held();
  site.hold = (what) => (what === "platform" ? move.p : undefined);
  const change = mkt.usePlatform("xbox");
  await settle();
  try {
    // The read is answered at once, with the list of whichever platform the site is on by then.
    assert.equal(await outcome(rivens.closeIfStill("a1", still("a1"))), "answered: unread");
    assert.deepEqual(site.sent, [], "no close goes out");
  } finally {
    move.go();
    await change;
  }
  // Once the switch is through and back, the same close goes out, on PC.
  await mkt.usePlatform("pc");
  site.hold = null;
  assert.equal(await outcome(rivens.closeIfStill("a1", still("a1"))), "answered: closed");
  assert.deepEqual(site.sent, ["close a1 on pc"]);
});

test("a close that got no answer isn't counted as closed because the new platform's list lacks the auction", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [] };
  site.lost.add("close");
  const out = held();
  site.hold = (what) => (what === "close" ? out.p : undefined);
  const close = rivens.closeIfStill("a1", still("a1"));
  await settle();
  assert.deepEqual(site.sent, ["close a1 on pc"]);
  // The platform changes while the close is out; the look after it reads Xbox's auctions.
  await mkt.usePlatform("xbox");
  out.go();
  assert.match(await outcome(close), /^threw: .*timed out/);
  assert.equal(site.auctions.pc?.[0].closed, false, "it is still open on PC");
  // Without a switch, a look that no longer has it open still counts as closed.
  await mkt.usePlatform("pc");
  site.madeAnyway = true;
  site.hold = null;
  assert.equal(await outcome(rivens.closeIfStill("a1", still("a1"))), "answered: closed");
});

/** The same riven, sold in game on PC just now, and what the decision about its auction reads besides the auctions. */
const meta: RivenMeta = { weapons: [{ slug: "braton", gameRef: "/W/Braton", name: "Braton", group: "primary", rivenType: "rifle" }], attributes: [] };
const given: TradeItem = { name: "Braton Visi-critatis", rank: 0, count: 1, riven: true };
/** The steps for a riven sold in game: read the auctions, decide, close. What became of it. */
async function sold(read: Promise<MyAuction[] | null>): Promise<string> {
  const auctions = await read;
  if (!auctions) return "not read";
  const trade: Trade = { uptime: 1, at: Math.floor(Date.now() / 1000), partner: "ExamplePlayer", offered: [given], received: [], platinum_offered: 0, platinum_received: 100 };
  // Seen as it was made, and no inventory read since (`seen`, `sameRead`): for a decision that asks.
  const facts = { trade, item: given, autoTrades: true, linked: true, recent: true, auctions, meta, held: { rivens: [], at: Date.now() }, seen: Date.now(), sameRead: true };
  const v = rivenVerdict(facts);
  if (v.do !== "close") return v.do;
  return outcome(rivens.closeIfStill(v.auction.id, (list) => stillToClose(meta, list, v.auction.id, given.name, given.rank)));
}

test("a riven sold on PC, whose auctions were read across a platform switch, never closes the same riven's auction on the new platform", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
  const turn = held();
  site.queue = turn.p;
  const read = rivens.readNow();
  await settle();
  // The player switches while the read waits for its turn: it goes on Xbox, and answers with x1.
  await mkt.usePlatform("xbox");
  site.queue = null;
  turn.go();
  const came = await sold(read);
  assert.deepEqual(site.sent, [], "no close goes out");
  assert.equal(came, "not read");
  assert.match(rivens.nowError ?? "", /account or platform changed/);
  assert.deepEqual([site.auctions.pc?.[0].closed, site.auctions.xbox?.[0].closed], [false, false]);
  // Back on PC, the next read decides it: its own auction is closed there.
  await mkt.usePlatform("pc");
  assert.equal(await sold(rivens.readNow()), "answered: closed");
  assert.equal(rivens.nowError, null);
  assert.deepEqual(site.sent, ["close a1 on pc"]);
});

test("a read of the auctions for a riven sold in game, asked for while a platform switch is under way, tells nothing", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
  const move = held();
  site.hold = (what) => (what === "platform" ? move.p : undefined);
  const change = mkt.usePlatform("xbox");
  await settle();
  try {
    assert.equal(await rivens.readNow(), null);
    assert.match(rivens.nowError ?? "", /account or platform changed/);
  } finally {
    move.go();
    await change;
  }
});

test("a riven sold on PC, decided once a platform switch is through, never closes the same riven's auction on the new platform", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
  await mkt.usePlatform("xbox");
  const came = await sold(rivens.readNow());
  assert.deepEqual(site.sent, [], "no close goes out");
  assert.equal(came, "not read");
  assert.match(rivens.nowError ?? "", /the platform in use is Xbox/);
  assert.deepEqual([site.auctions.pc?.[0].closed, site.auctions.xbox?.[0].closed], [false, false]);
  // Back on PC it is decided as ever.
  await mkt.usePlatform("pc");
  assert.equal(await sold(rivens.readNow()), "answered: closed");
  assert.deepEqual(site.sent, ["close a1 on pc"]);
});

test("a close asked for once a platform switch is through sends nothing, and doesn't take the auction for closed", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
  await mkt.usePlatform("xbox");
  for (const id of ["a1", "x1"]) assert.equal(await outcome(rivens.closeIfStill(id, still(id))), "answered: unread");
  assert.deepEqual(site.sent, []);
  await mkt.usePlatform("pc");
  assert.equal(await outcome(rivens.closeIfStill("a1", still("a1"))), "answered: closed");
  assert.deepEqual(site.sent, ["close a1 on pc"]);
});

/** Whether something done at `at` is still under `age` ms ago, and not in the future: for the page's code below, should it ask. */
const isFresh = (at: number, age: number, now = Date.now()) => now - at >= 0 && now - at < age;

/**
 * App.svelte's own decision about rivens sold in game (`decideRivens`), run from its source with
 * the stores above and stand-ins for the rest of the app: what it records and tells. `readsMade`:
 * the reads of the auctions already made for the trade.
 */
function appDecides(readsMade = 0) {
  const app = readFileSync("src/App.svelte", "utf8");
  const from = app.indexOf("  function recordRiven(");
  const to = app.indexOf("  // Development only: window.__trade(");
  assert.ok(from > 0 && to > from, "the decision is where this test looks for it");
  const js = ts.transpileModule(app.slice(from, to), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const settings = { market: { platform: "pc" as Platform, autoTrades: true, rivenSold: [] as RivenSold[] } };
  const trade: Trade = { uptime: 1, at: Math.floor(Date.now() / 1000), partner: "ExamplePlayer", offered: [given], received: [], platinum_offered: 0, platinum_received: 100 };
  const key = tradeKey(1, trade);
  const run = {
    settings,
    told: [] as string[],
    /** Called when the settings are saved, just before a close. */
    saving: null as (() => Promise<void>) | null,
    states: () => settings.market.rivenSold.map((r) => `${r.riven}: ${r.state}`),
    /** Settings → Platform, as the app does it: the setting first, then the market follows. */
    to: async (p: Platform) => {
      settings.market.platform = p;
      await mkt.usePlatform(p);
    },
    decide: async () => {},
  };
  const env: Record<string, unknown> = {
    ...sale, tradeKey, isFresh, madeSignedOut: () => false, tradeSignedOut: null, settings, rivens, errorText,
    mkt: { get platform() { return mkt.platform; }, linked: true },
    rivenSeenAt: new Map([[key, Date.now()]]), rivenFirstSeen: new Map([[key, false]]), rivenSessionsRead: new Map([[1, Date.now() - 60_000]]),
    rivenReads: new Map([[key, readsMade]]), rivenHandling: new Set([key]), rivenWaitLogged: new Set(),
    heldRivens: () => ({ rivens: [], at: Date.now() }),
    // The inventory read held, and the one each trade was first seen with, should the page compare them: none.
    rivensSeen: null, rivenSeenRead: new Map(),
    logLine: () => {}, tell: (_kind: string, title: string) => run.told.push(title),
    settled: async () => {}, flushSettings: async () => run.saving?.(),
    // The retry a minute later isn't waited for here.
    setTimeout: () => 0,
  };
  const decide = new Function(...Object.keys(env), `let rivenReadAgainAt = 0, rivenReadFailedAt = 0, rivenRetry = 0;\n${js}\nreturn decideRivens;`)(...Object.values(env));
  run.decide = () => decide([trade], 1, meta, 1);
  return run;
}
const BRATON = given.name;

test("the app leaves a riven sold on PC undecided when the platform is another by the time its auctions are read", async () => {
  // The last of its reads too: the list then held may be the new platform's.
  for (const reads of [0, sale.RIVEN_READS - 1]) {
    site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
    site.sent = [];
    const app = appDecides(reads);
    const turn = held();
    site.queue = turn.p;
    const out = app.decide();
    await settle();
    await app.to("xbox");
    site.queue = null;
    // A page reads Xbox's auctions meanwhile.
    await rivens.loadMine();
    assert.deepEqual(rivens.mine.map((a) => a.id), ["x1"]);
    turn.go();
    await out;
    assert.deepEqual([app.states(), app.told, site.sent], [[], [], []], `after ${reads} reads`);
    await app.to("pc");
  }
});

test("the app never records a riven sold on PC as having no auction because the new platform has none", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [] };
  const app = appDecides();
  await app.to("xbox");
  await app.decide();
  assert.deepEqual([app.states(), app.told, site.sent], [[], [], []]);
  // PC again: the same riven is decided, and its auction closed there.
  await app.to("pc");
  await app.decide();
  assert.deepEqual([app.states(), site.sent], [[`${BRATON}: closed`], ["close a1 on pc"]]);
});

test("the app never records a riven's auction as closed when the platform changed just before the close", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
  const app = appDecides();
  app.saving = () => app.to("xbox");
  await app.decide();
  assert.deepEqual(site.sent, [], "no close goes out");
  assert.deepEqual(app.states(), [`${BRATON}: told`], "told, so a1 is still offered for closing on PC");
  assert.deepEqual(app.told, [`${BRATON}: sold in game, still up on warframe.market`]);
  assert.equal(site.auctions.pc?.[0].closed, false);
});

test("without a switch the app closes the riven's auction and records it", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
  const app = appDecides();
  await app.decide();
  assert.deepEqual([app.states(), site.sent], [[`${BRATON}: closed`], ["close a1 on pc"]]);
});

/**
 * App.svelte's own effect that starts the decision, and the decision, run from their source as
 * Svelte runs them: the effect runs again by itself, in the microtask after something it read
 * changed. The stores are the real ones, the rest of the app stand-ins. `signedOut`: the trade was
 * read while not signed in.
 */
function appRuns(signedOut: boolean) {
  const app = readFileSync("src/App.svelte", "utf8");
  const from = app.indexOf("  $effect(() => {\n    const trades = mission?.trades ?? [];\n    const session = mission?.session_start ?? null;\n    const meta = rivens.meta;");
  const to = app.indexOf("  // Development only: window.__trade(");
  assert.ok(from > 0 && to > from, "the effect and the decision are where this test looks for them");
  const js = ts.transpileModule(app.slice(from, to), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const settings = internal.proxy({ market: { platform: "pc" as Platform, autoTrades: true, rivenSold: [] as RivenSold[] } });
  // The game's log as read: no trade in it yet.
  const mission = internal.proxy({ session_start: 1, trades: [] as Trade[] });
  const run = { told: [] as string[], log: [] as string[], reads: () => [] as number[], stop: () => {}, sell: () => {}, to: async (_: Platform) => {} };
  const env: Record<string, unknown> = {
    ...sale, ...lists, tradeKey, isFresh, errorText, settings, mission, rivens, mkt,
    madeSignedOut: () => signedOut, tradeSignedOut: null, runSession: { of: () => 1 }, ts: { report: null }, model: null,
    logLine: (_tone: string, _area: string, text: string) => run.log.push(text), tell: (_kind: string, title: string) => run.told.push(title),
    settled: async () => {}, flushSettings: async () => {},
    // The retry a minute later isn't waited for here.
    setTimeout: () => 0,
    $effect: internal.user_effect, $state: (v: unknown) => v, untrack: internal.untrack,
  };
  const start = new Function(...Object.keys(env), `${js}\nreturn () => [...rivenReads.values()];`);
  run.stop = effectRoot(() => (run.reads = start(...Object.values(env))));
  flush();
  run.sell = () => mission.trades.push({ uptime: 1, at: Math.ceil(Date.now() / 1000), partner: "ExamplePlayer", offered: [given], received: [], platinum_offered: 0, platinum_received: 100 });
  run.to = async (p) => {
    settings.market.platform = p;
    await mkt.usePlatform(p);
  };
  return run;
}
const PLAYER = { linked: true, profile: { id: "u1", ingameName: "ExamplePlayer", platform: "pc", crossplay: true } } as never;
const LEFT_UP = `${BRATON}: sold in game, still up on warframe.market`;

test("signing in tells at once of a riven sold while signed out, on the first read", async () => {
  site.auctions = { pc: [raw("a1")] };
  rivens.meta = meta;
  const app = appRuns(true);
  try {
    app.sell();
    await settle();
    assert.deepEqual([app.told, app.reads()], [[], []], "nothing while signed out");
    // The store has the account before the change of account counts as over.
    market.signIn = (async () => {}) as never;
    market.account = (async () => PLAYER) as never;
    await mkt.signIn("player@example.com", "example-password");
    await settle();
    assert.deepEqual(app.log.filter((l) => l.includes("couldn't be read")), [], "no read is thrown away");
    assert.deepEqual([app.told, app.reads()], [[LEFT_UP], [1]]);
  } finally {
    app.stop();
    mkt.account = null;
    rivens.meta = null;
  }
});

test("the platform back on PC decides at once a riven sold meanwhile, on the first read", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("x1")] };
  rivens.meta = meta;
  mkt.account = PLAYER;
  const app = appRuns(false);
  try {
    await app.to("xbox");
    app.sell();
    await settle();
    assert.deepEqual([app.told, app.reads()], [[], []], "it waits while the platform is Xbox");
    await app.to("pc");
    await settle();
    assert.deepEqual(app.log.filter((l) => l.includes("couldn't be read")), [], "no read is thrown away");
    assert.deepEqual([app.told, app.reads()], [[LEFT_UP], [1]]);
  } finally {
    app.stop();
    mkt.account = null;
    rivens.meta = null;
  }
});

test("the app starts no decision about a riven sold in game while the platform isn't PC, and looks again once it is", () => {
  const app = readFileSync("src/App.svelte", "utf8");
  const effect = app.slice(app.indexOf("const trades = mission?.trades ?? [];\n    const session = mission?.session_start ?? null;\n    const meta = rivens.meta;"), app.indexOf("void decideRivens(step.due"));
  // Read before untrack, so that a change of platform runs the effect again.
  assert.match(effect.slice(0, effect.indexOf("untrack(")), /const away = rivensAway\(\) \|\| rivens\.moving;/);
  // After the trades are marked as seen, before the lists or the auctions are asked for.
  const stop = effect.indexOf("if (away) return;");
  assert.ok(stop > effect.indexOf("rivenSeenAt.set(") && stop < effect.indexOf("rivenTradeStep("), "checked between the two");
});

test("a new buyout and a Take down send nothing while a platform switch is under way", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("b1")] };
  const [a] = parseMyAuctions(site.auctions.pc);
  const move = held();
  site.hold = (what) => (what === "platform" ? move.p : undefined);
  const change = mkt.usePlatform("xbox");
  await settle();
  try {
    assert.match(await outcome(rivens.reprice(a, 90)), /^threw: .*being changed.*nothing was sent/);
    assert.match(await outcome(rivens.close(a)), /^threw: .*being changed.*nothing was sent/);
    assert.deepEqual(site.sent, []);
  } finally {
    move.go();
    await change;
  }
  assert.deepEqual([site.auctions.pc?.[0].buyout_price, site.auctions.pc?.[0].closed], [100, false]);
  // Once it is through, both go out as before, for an auction of the platform now in use.
  const [b] = parseMyAuctions(site.auctions.xbox);
  await rivens.reprice(b, 90);
  await rivens.close(b);
  assert.deepEqual(site.sent, ["reprice b1 to 90 on xbox", "close b1 on xbox"]);
});

test("a sign-in or sign-out under way holds a new buyout and a Take down too", async () => {
  site.auctions = { pc: [raw("a1")] };
  const [a] = parseMyAuctions(site.auctions.pc);
  rivens.accountChanging(true);
  try {
    assert.match(await outcome(rivens.reprice(a, 90)), /^threw: .*being changed.*nothing was sent/);
    assert.match(await outcome(rivens.close(a)), /^threw: .*being changed.*nothing was sent/);
  } finally {
    rivens.accountChanging(false);
  }
  assert.deepEqual(site.sent, []);
});

test("a create that got no answer isn't counted as put up because the new platform has an auction of that riven", async () => {
  // The same riven is up on Xbox already; on PC it isn't, and this create is never made.
  site.auctions = { pc: [], xbox: [raw("x1")] };
  site.lost.add("create");
  const out = held();
  site.hold = (what) => (what === "create" ? out.p : undefined);
  const sell = rivens.sell(item, 100, 100);
  await settle();
  assert.deepEqual(site.sent, ["create on pc"]);
  // The platform changes while the create is out; the look after it reads Xbox's auctions.
  await mkt.usePlatform("xbox");
  out.go();
  assert.match(await outcome(sell), /^threw: .*timed out/, "the create's own reason, not put up");
  assert.deepEqual(site.auctions.pc, []);
  assert.deepEqual(site.sent, ["create on pc"]);
});

test("a create that got no answer across a switch, but was made: back on its platform, Sell reads first and sends nothing more", async () => {
  site.auctions = { pc: [], xbox: [] };
  site.lost.add("create");
  site.madeAnyway = true;
  const out = held();
  site.hold = (what) => (what === "create" ? out.p : undefined);
  const sell = rivens.sell(item, 100, 100);
  await settle();
  await mkt.usePlatform("xbox");
  out.go();
  assert.match(await outcome(sell), /^threw: .*timed out/);
  await mkt.usePlatform("pc");
  site.hold = null;
  assert.match(await outcome(rivens.sell(item, 100, 100)), /^threw: .*already up/);
  assert.deepEqual(site.sent, ["create on pc"]);
});
