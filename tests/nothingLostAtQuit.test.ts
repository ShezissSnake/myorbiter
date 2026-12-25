// A Sold clicked on Orders, and a removal inside its Undo time, are carried out before MyOrbiter
// quits, its window reloads or an update restarts it (backend.ts › beforeLeaving, beforeUpdating,
// soldWait.svelte.ts, undo.svelte.ts); a Sold whose send isn't answered in time, or fails while
// MyOrbiter leaves, leaves a saved record, told at the next start in words that say no more than
// is known, and never sent again (core/soldOut.ts). The page's side is driven as Orders drives it:
// its SoldWaits, a record while the send is out, the sale logged as warframe.market answers, the
// settings saved by the effects.
import { effectRoot, flush } from "./support/runes";
import { test } from "node:test";
import assert from "node:assert/strict";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { beforeLeaving, beforeUpdating, defaultSettings, leaving, leavingOver, onSaveTrouble, flushSettings, LEAVE_CAP, LEAVE_WAIT, loadSettings, quit, stayed, updater, whenStaying, windowGoing, type Settings, type UpdateCheck } from "../src/lib/backend";
import { NO_LONGER_LISTED, sentWhen, soldAnswered, soldFailure, soldOutNotice, soldOutOf, soldSettled, soldStayed, soldToTell, soldWaitingNotice, soldWaitOver, withSoldOut, withSoldWaiting, type SoldOut } from "../src/lib/core/soldOut";
import { clockTime, waitWords } from "../src/lib/core/marketWait";
import { copiesLeftToSend, copiesToSend } from "../src/lib/core/soldMarks";
import { defaultUpdates, type UpdateSettings } from "../src/lib/core/updates";

const { SoldWaits, sendRecorded } = await import("../src/lib/soldWait.svelte");
const { UndoSlots } = await import("../src/lib/undo.svelte");
const { persistSettings } = await import("../src/lib/persist.svelte");
const { bugReport } = await import("../src/lib/bugReport.svelte");
const { Updates } = await import("../src/lib/updates.svelte");
// @ts-expect-error: Svelte's client internals have no type declarations
const { proxy } = (await import("svelte/internal/client")) as { proxy: <T>(v: T) => T };
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits until `ok()` holds, looking every few ms: a slow machine makes it take longer, never fail. Fails only after `ms`. */
async function eventually(ok: () => boolean, what: string, ms = 15_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`still not so after ${ms} ms: ${what}`);
    await later(5);
  }
}
/**
 * How late timers run while a check runs, at worst (ms). A loaded machine runs every timer late, so
 * a bound on a chain of timer turns (`slack(turns)`) allows that much for each: tight on a quiet
 * machine, wider on a slow one. The caps that a hanging save would otherwise outlast are checked by
 * order instead (a timer due just after the cap's), which no slowness changes.
 */
function lagWatch() {
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  return (turns: number) => {
    h.disable();
    return turns * Math.ceil(h.max / 1e6);
  };
}

/**
 * A wait (leaving's, or a Sold's Undo) that no slow machine outlasts, for a test that ends it
 * itself: by answering the send, or by an Undo. A test that needs a wait to run out gives a short one.
 */
const LONG = 60_000;

/** The Rust side's words for each kind of failure (src-tauri/src/market.rs, MarketError's Display). */
const REFUSED = "warframe.market rejected the request: 400 Example refusal";
const UNREACHABLE = "warframe.market is unreachable: Network Error: Example reset";
const UNREADABLE = "warframe.market answered with something MyOrbiter couldn't read: expected value at line 1";
const SERVER_ERROR = "warframe.market rejected the request: 504 Example gateway timeout";

/** Settings saved as App.svelte saves them, into a stand-in for the browser's storage. */
async function saved() {
  // A test that failed part-way, or a slow machine, may have left a leaving under way (one the
  // window stayed after counts as leaving no more, but still runs): the next test starts once it
  // is over, so one test's leaving never joins or carries another's.
  const over = await Promise.race([leavingOver().then(() => true), later(15_000).then(() => false)]);
  assert.ok(over, "no leaving left from an earlier test");
  // Nor an update: a test whose update "restarted" leaves it on its way, as the app would be gone.
  stayed();
  const stored: Record<string, string> = {};
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => (stored[k] = v) };
  const settings = proxy(defaultSettings()) as Settings;
  const stop = effectRoot(() => persistSettings(() => settings, () => true));
  flush();
  await flushSettings();
  const file = () => JSON.parse(stored["orbiter-settings"]) as Settings;
  return { settings, stop, file };
}

/** The stand-in's hook for a window that stays after all, one at a time (the latest test's). */
let unstay: (() => void) | null = null;
/**
 * Orders' Sold, step for step: the record goes in as the send goes out and comes away as it is
 * answered, the sale logged with it (Orders.svelte › soldOut, sendSale); a failure kept is let go
 * when the window stays after all (Orders.svelte › whenStaying). While a Sold waits out its Undo
 * it is kept in the settings (Orders.svelte › soldWaits' keep), and a send's record is saved
 * before the request goes (sendRecorded). `close` stands in for warframe.market: true when it took
 * the sale, or the failure's words.
 */
function orders(settings: Settings, close: (id: string, n: number) => Promise<true | string>, ms?: number, row?: (id: string) => Promise<void> | null) {
  const sent: [string, number][] = [];
  /** How many of the sends were answered (warframe.market's answer, or its failure, taken in). */
  const answered = { n: 0 };
  let k = 0;
  unstay?.();
  unstay = whenStaying(() => (settings.market.soldOut = soldStayed(settings.market.soldOut ?? [])));
  const waits = new SoldWaits(async (id, n) => {
    const key = `${id}|${++k}`;
    sent.push([id, n]);
    const p = sendRecorded(
      () => (settings.market.soldOut = withSoldOut(settings.market.soldOut ?? [], { key, id, item: "Example Prime Set", rank: null, quantity: n, platinum: 45, at: Date.now() })),
      () => n,
      (m) => close(id, m),
    ).then((a) => {
      const ok = a === true;
      settings.market.soldOut = soldAnswered(settings.market.soldOut ?? [], key, { ok, why: ok ? "" : (a ?? ""), leaving: windowGoing() });
      answered.n++;
      return ok;
    });
    waits.track(p);
    if (await p) settings.market.sales = [{ at: Date.now(), item: "Example Prime Set", rank: null, quantity: n, platinum: 45 }, ...settings.market.sales];
  }, ms, {
    waiting: (id, n) => (settings.market.soldWaiting = withSoldWaiting(settings.market.soldWaiting ?? [], { key: id, id, item: "Example Prime Set", rank: null, quantity: n, platinum: 45, at: Date.now() })),
    over: (id) => (settings.market.soldWaiting = soldWaitOver(settings.market.soldWaiting ?? [], id)),
  }, row);
  return { waits, sent, answered };
}
const answers = (ms: number) => () => later(ms).then(() => true as const);
const fails = (why: string, ms = 20) => () => later(ms).then(() => why);
/**
 * A warframe.market that answers when the test says so: `take(id)` marks that listing's sale, and
 * `end` answers the rest (unreachable), any asked later too, so no send stays out into the next
 * test. `asked`: the requests that reached it.
 */
function unanswered() {
  const asked: string[] = [];
  const outs: { id: string; answer: (v: true | string) => void }[] = [];
  let over = false;
  return {
    asked,
    close: (id: string) => {
      asked.push(id);
      return over ? Promise.resolve(UNREACHABLE) : new Promise<true | string>((answer) => void outs.push({ id, answer }));
    },
    take: (id: string) => {
      for (const o of outs) if (o.id === id) o.answer(true);
    },
    end: async () => {
      over = true;
      for (const o of outs) o.answer(UNREACHABLE);
      await later(5);
    },
  };
}
/** A save that hangs until `release`. */
function hangingSave() {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  return { save: () => held, release };
}

// ---- carried out before leaving

test("a Sold clicked and then quit inside its wait is sent, and its sale saved, before the app leaves", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent } = orders(settings, answers(20));
  waits.hold("listing-1", 2, 3);
  try {
    await quit();
    assert.deepEqual(sent, [["listing-1", 2]], "sent at quit, not 4 s later");
    assert.deepEqual(waits.pending, {}, "no longer waiting");
    const f = file();
    assert.equal(f.market.sales.length, 1, "the sale is in the saved settings");
    assert.equal(f.market.sales[0].quantity, 2);
    assert.deepEqual(f.market.soldOut, [], "answered: no record left");
  } finally {
    waits.flush();
    stop();
  }
});

test("Reload the window sends a waiting Sold, and saves its sale, before the page reloads", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent } = orders(settings, answers(20));
  let reloadedWith: Settings | null = null;
  const realLocation = (globalThis as { location?: unknown }).location;
  (globalThis as { location?: unknown }).location = { reload: () => (reloadedWith = file()) };
  waits.hold("listing-1", 1, 1);
  try {
    await bugReport.reload();
    assert.deepEqual(sent, [["listing-1", 1]]);
    assert.ok(reloadedWith, "the page reloaded");
    assert.equal((reloadedWith as Settings).market.sales.length, 1, "with the sale saved before it");
  } finally {
    (globalThis as { location?: unknown }).location = realLocation;
    waits.flush();
    stop();
  }
});

test("a send that isn't answered doesn't hold the quit: the app leaves, and the next start finds the record", async () => {
  const { settings, stop, file } = await saved();
  // warframe.market slow or unreachable: no answer while the app leaves.
  const late = unanswered();
  const { waits, sent } = orders(settings, late.close);
  waits.hold("listing-1", 2, 2);
  const slack = lagWatch();
  try {
    const t0 = Date.now();
    await beforeLeaving(50);
    const took = Date.now() - t0;
    const allowed = 1000 + slack(4);
    assert.ok(took < allowed, `it waited only its moment (${took} ms, allowed ${allowed})`);
    assert.deepEqual(sent, [["listing-1", 2]], "sent once");
    const f = file();
    assert.equal(f.market.sales.length, 0, "no sale logged");
    assert.equal(f.market.soldOut?.length, 1, "the record is saved");
    // The next start: the record is read back as it was saved, and no send is made by itself.
    const next = await loadSettings();
    const [r] = next.market.soldOut ?? [];
    assert.equal(r.id, "listing-1");
    assert.equal(r.quantity, 2);
    assert.equal(r.answer, undefined, "no answer known");
    const words = soldOutNotice(r);
    assert.match(words.title, /Example Prime Set: maybe not marked sold/);
    assert.match(words.body, /before warframe\.market answered\. It may or may not have gone through/);
    assert.match(words.body, /Nothing was sent again/);
    assert.doesNotMatch(words.body, /refused/);
    assert.deepEqual(sent, [["listing-1", 2]], "nothing more sent");
  } finally {
    await late.end();
    stop();
  }
});

test("the record is saved before leaving waits for the answer: an app gone during the wait still left it", async () => {
  const { settings, stop, file } = await saved();
  const late = unanswered();
  const { waits } = orders(settings, late.close);
  waits.hold("listing-1", 1, 1);
  const going = beforeLeaving(LONG);
  try {
    // The window's X ends the app 2 s on whatever the page does: what is on disk during the wait is what the next start finds.
    // Looked at in the turn the request is seen made: the usual save, 300 ms after a change, would come too late.
    await eventually(() => late.asked.length === 1, "the request made");
    assert.equal(file().market.soldOut?.length, 1, "the record is already saved");
    assert.equal(leaving(), true, "still waiting for the answer");
  } finally {
    await late.end();
    await going;
    stop();
  }
});

test("quit, with no wait given, ends within its cap when warframe.market doesn't answer", async () => {
  const { settings, stop } = await saved();
  const late = unanswered();
  const { waits } = orders(settings, late.close);
  waits.hold("listing-1", 1, 1);
  const slack = lagWatch();
  try {
    const t0 = Date.now();
    await quit();
    const took = Date.now() - t0;
    const allowed = LEAVE_WAIT + 700 + slack(4);
    assert.ok(took >= LEAVE_WAIT - 50 && took < allowed, `took ${took} ms, allowed ${allowed}`);
  } finally {
    await late.end();
    stop();
  }
});

test("an Undo clicked before quitting or reloading still sends nothing", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent } = orders(settings, answers(5));
  const realLocation = (globalThis as { location?: unknown }).location;
  (globalThis as { location?: unknown }).location = { reload: () => {} };
  try {
    waits.hold("listing-1", 1, 1);
    waits.undo("listing-1");
    await quit();
    waits.hold("listing-2", 1, 1);
    waits.undo("listing-2");
    await bugReport.reload();
    assert.deepEqual(sent, [], "nothing sent");
    assert.equal(file().market.sales.length, 0);
    assert.deepEqual(file().market.soldOut, []);
  } finally {
    (globalThis as { location?: unknown }).location = realLocation;
    stop();
  }
});

test("Reload the window makes every waiting Undo removal first, as quitting does, and saves it", async () => {
  const { settings, stop, file } = await saved();
  settings.favourites = ["/Lotus/Example/Kept", "/Lotus/Example/Removed"];
  flush();
  await flushSettings();
  let reloadedWith: Settings | null = null;
  const realLocation = (globalThis as { location?: unknown }).location;
  (globalThis as { location?: unknown }).location = { reload: () => (reloadedWith = file()) };
  const u = new UndoSlots();
  u.hold("/Lotus/Example/Removed", () => (settings.favourites = settings.favourites.filter((x) => x !== "/Lotus/Example/Removed")));
  try {
    await bugReport.reload();
    assert.ok(reloadedWith, "the page reloaded");
    assert.deepEqual((reloadedWith as Settings).favourites, ["/Lotus/Example/Kept"], "saved without it before the reload");
    assert.equal(u.has("/Lotus/Example/Removed"), false, "no longer waiting");
  } finally {
    (globalThis as { location?: unknown }).location = realLocation;
    u.flush();
    stop();
  }
});

// ---- rule 2: clicked while MyOrbiter is already leaving

test("a Sold clicked while MyOrbiter is already leaving is sent at once, and its sale saved before it goes", async () => {
  const { settings, stop, file } = await saved();
  const market = unanswered();
  const { waits, sent } = orders(settings, market.close);
  waits.hold("listing-1", 1, 1);
  let left = false;
  const going = beforeLeaving(LONG).then(() => void (left = true));
  try {
    await eventually(() => market.asked.length === 1, "the first Sold's request made");
    assert.equal(leaving(), true);
    waits.hold("listing-2", 1, 1);
    assert.deepEqual(sent, [["listing-1", 1], ["listing-2", 1]], "sent at the click, not 4 s later");
    await eventually(() => market.asked.length === 2, "the second Sold's request made");
    // The first is answered, which ends the round it was waited for in: only another round of
    // leaving waits for the second.
    market.take("listing-1");
    await eventually(() => settings.market.sales.length === 1, "the first Sold's sale logged");
    // One turn after another, not one longer timer: a leaving that ends here is over within a few
    // turns, however slow the machine.
    for (let i = 0; i < 10; i++) await later(5);
    assert.equal(left, false, "still waiting for the second's answer");
    market.take("listing-2");
    await going;
    const f = file();
    assert.equal(f.market.sales.length, 2, "both sales saved before the app went");
    assert.deepEqual(f.market.soldOut, [], "both answered: nothing left to tell");
  } finally {
    await market.end();
    await going;
    waits.flush();
    stop();
  }
});

test("a Sold clicked while leaving waits for another, neither answered in time: each request went with its record saved, and both are told", async () => {
  const { settings, stop, file } = await saved();
  const market = unanswered();
  const unsaved: string[] = [];
  const { waits, sent } = orders(settings, (id) => {
    if (!file().market.soldOut?.some((r) => r.id === id)) unsaved.push(id);
    return market.close(id);
  });
  waits.hold("listing-1", 1, 1);
  try {
    const going = beforeLeaving(50);
    // In the same turn: leaving, however slow the machine.
    waits.hold("listing-2", 1, 1);
    await going;
    assert.deepEqual(sent, [["listing-1", 1], ["listing-2", 1]]);
    const f = file();
    assert.deepEqual(f.market.sales, [], "no answer: no sale logged");
    assert.deepEqual(f.market.soldOut?.map((r) => r.id).sort(), ["listing-1", "listing-2"], "both records saved for the next start");
    await eventually(() => market.asked.length === 2, "both requests made");
    assert.deepEqual(unsaved, [], "no request went before its record was saved");
  } finally {
    await market.end();
    stop();
  }
});

test("a Sold clicked while leaving whose answer doesn't come in time is recorded and told like the others", async () => {
  const { settings, stop, file } = await saved();
  const late = unanswered();
  const { waits, sent } = orders(settings, late.close);
  try {
    // Nothing waiting at the quit: leaving is one save; the click comes during it.
    const going = beforeLeaving(100);
    assert.equal(leaving(), true);
    waits.hold("listing-3", 2, 2);
    await going;
    assert.deepEqual(sent, [["listing-3", 2]], "sent at the click");
    assert.deepEqual(
      soldOutOf(file().market.soldOut).map((r) => r.id),
      ["listing-3"],
      "its record saved for the next start",
    );
  } finally {
    await late.end();
    stop();
  }
});

test("an Undo removal clicked while MyOrbiter is already leaving is made at once and saved", async () => {
  const { settings, stop, file } = await saved();
  settings.favourites = ["/Lotus/Example/Kept", "/Lotus/Example/Late"];
  flush();
  await flushSettings();
  const late = unanswered();
  const { waits } = orders(settings, late.close);
  waits.hold("listing-1", 1, 1);
  const u = new UndoSlots();
  const going = beforeLeaving(LONG);
  try {
    await eventually(() => late.asked.length === 1, "leaving waits for the Sold's answer");
    assert.equal(leaving(), true);
    u.hold("/Lotus/Example/Late", () => (settings.favourites = settings.favourites.filter((x) => x !== "/Lotus/Example/Late")));
    assert.equal(u.has("/Lotus/Example/Late"), false, "made, not waiting five seconds");
    await late.end();
    await going;
    assert.deepEqual(file().favourites, ["/Lotus/Example/Kept"], "saved without it before the app went");
  } finally {
    await late.end();
    await going;
    u.flush();
    stop();
  }
});

test("a Sold or a removal clicked while the app stays open still waits for its Undo", async () => {
  const { settings, stop } = await saved();
  let removed = false;
  // Still waiting some turns after the click: a wait the test never reaches the end of.
  const { waits, sent } = orders(settings, answers(5), LONG);
  const u = new UndoSlots(LONG);
  // Undone: a short wait, let run out after the Undo.
  const short = orders(settings, answers(5), 40);
  const shortU = new UndoSlots(40);
  try {
    waits.hold("listing-1", 1, 1);
    u.hold("k", () => (removed = true));
    await later(10);
    assert.deepEqual(sent, [], "waits for its Undo");
    assert.deepEqual(waits.pending, { "listing-1": 1 });
    assert.equal(removed, false, "waits for its Undo");
    assert.equal(u.has("k"), true);
    // Undone in the turn of the click, then a timer due after the wait's, which runs after it
    // however late both run.
    short.waits.hold("listing-2", 1, 1);
    shortU.hold("k", () => (removed = true));
    short.waits.undo("listing-2");
    shortU.undo("k");
    await later(60);
    assert.deepEqual(short.sent, [], "undone: never sent");
    assert.equal(removed, false, "undone: never removed");
  } finally {
    waits.undo("listing-1");
    u.undo("k");
    stop();
  }
});

// ---- rule 4: a second quit joins the first, held no longer than its cap

test("a second quit while one runs joins it: both end together, the first's wait not cut short", async () => {
  const { settings, stop } = await saved();
  const late = unanswered();
  const { waits, sent } = orders(settings, late.close);
  waits.hold("listing-1", 1, 1);
  try {
    const t0 = Date.now();
    let firstAt = 0;
    let secondDone = false;
    const first = beforeLeaving(300).then(() => (firstAt = Date.now() - t0));
    // In the same turn: the first is under way, however slow the machine.
    const second = beforeLeaving().then(() => (secondDone = true));
    await first;
    assert.ok(firstAt >= 280, `the first waited its time (${firstAt} ms)`);
    // Ended together: the second is over in the same turn as the first, before any timer runs.
    await later(0);
    assert.equal(secondDone, true, "the second ended with the first");
    await second;
    assert.deepEqual(sent, [["listing-1", 1]], "sent once");
  } finally {
    await late.end();
    stop();
  }
});

test("a later Ctrl+Q isn't held by a save that hangs any longer than the first one's cap", async () => {
  await saved();
  const hang = hangingSave();
  const first = beforeLeaving(50, hang.save);
  // The first's cap ends no later than this (its start, plus its wait and the room for the saves).
  const capEnds = Date.now() + 50 + (LEAVE_CAP - LEAVE_WAIT);
  try {
    await later(20);
    // Checked by order: a timer due 300 ms after the cap's runs after it however late both run, so
    // "went" means the second quit was let go at the first's cap, not at some later time.
    const second = await Promise.race([beforeLeaving().then(() => "went"), later(Math.max(0, capEnds - Date.now()) + 300).then(() => "held")]);
    assert.equal(second, "went", "the second quit goes on at the first's cap");
  } finally {
    hang.release();
    await first;
  }
});

test("nothing is sent twice: the wait running out after a quit, or a second quit while one runs", async () => {
  const { settings, stop } = await saved();
  const { waits, sent } = orders(settings, answers(30), 40);
  waits.hold("listing-1", 1, 2);
  try {
    // Ctrl+Q, then the window's X while the first is waiting for the answer.
    await Promise.all([quit(), later(5).then(() => quit())]);
    await later(80);
    assert.deepEqual(sent, [["listing-1", 1]], "one send");
    // The page going away afterwards finds nothing waiting.
    waits.flush();
    assert.deepEqual(sent, [["listing-1", 1]]);
  } finally {
    stop();
  }
});

test("a Sold sent by its wait while the app stays open is sent once, after the wait, and leaves no hook behind", async () => {
  const { settings, stop, file } = await saved();
  let askedAt = 0;
  const { waits, sent, answered } = orders(settings, () => ((askedAt = performance.now()), answers(5)()), 100);
  const clicked = performance.now();
  waits.hold("listing-1", 1, 1);
  try {
    assert.deepEqual(sent, [], "still waiting");
    await eventually(() => answered.n === 1, "the Sold sent by its wait and answered");
    // A slow machine only makes this longer.
    assert.ok(askedAt - clicked >= 95, `sent after its wait (${Math.round(askedAt - clicked)} ms)`);
    assert.deepEqual(sent, [["listing-1", 1]]);
    flush();
    await flushSettings();
    assert.equal(file().market.sales.length, 1);
    // Quitting now has nothing to wait for: as quick as with nothing ever clicked. Checked by
    // order: it is over before a timer due at half the wait, however late that timer runs.
    assert.equal(await Promise.race([quit().then(() => "quit"), later(LEAVE_WAIT / 2).then(() => "waited")]), "quit", "no wait");
    assert.deepEqual(sent, [["listing-1", 1]]);
  } finally {
    stop();
  }
});

test("quitting with nothing waiting doesn't wait", async () => {
  await saved();
  // Checked by order: over before a timer due at half the wait, however late that timer runs.
  assert.equal(await Promise.race([quit().then(() => "quit"), later(LEAVE_WAIT / 2).then(() => "waited")]), "quit");
});

// ---- rule 3: Update and restart

test("the step before an update's restart makes what waits, and is never held past the cap nor stopped by failing", async () => {
  const { settings, stop } = await saved();
  const { waits, sent } = orders(settings, answers(10));
  waits.hold("listing-1", 1, 1);
  try {
    await beforeUpdating();
    assert.deepEqual(sent, [["listing-1", 1]], "the waiting Sold is sent before the restart");
  } finally {
    stop();
  }
  // On a slow machine that step may have been let go at its cap: its leaving is over first.
  await leavingOver();
  // A save that hangs: the restart goes ahead at the cap. Checked by order: a timer due 300 ms
  // after the cap's runs after it however late both run.
  const hang = hangingSave();
  try {
    const step = beforeUpdating(hang.save).then(() => "went");
    const went = await Promise.race([step, later(LEAVE_CAP + 300).then(() => "held")]);
    assert.equal(went, "went", "the restart goes ahead at the cap");
  } finally {
    hang.release();
    await leavingOver();
  }
  // A save that fails: the step ends, and the restart goes ahead.
  await assert.doesNotReject(beforeUpdating(() => Promise.reject(new Error("Example disk full"))));
});

/**
 * Update and restart, clicked (`click`) with the updater faked: `install` and `restart` stand in
 * for downloading and installing, and for the restart. Everything else is the real Updates.
 */
async function updateAndRestart(install: () => Promise<void>, restart: () => Promise<void>, click: (u: InstanceType<typeof Updates>) => Promise<unknown>, own?: UpdateSettings) {
  const real = { ...updater };
  const newer: UpdateCheck = { state: "newer", version: "0.2.150", notes: null, date: null };
  updater.info = async () => ({ version: "0.2.141", install: { how: "appImage", path: "/home/user/Apps/myorbiter.AppImage" } });
  updater.check = async () => newer;
  updater.install = install;
  updater.restart = restart;
  const u = new Updates();
  const us = own ?? { ...defaultUpdates(), channel: "beta" as const };
  try {
    u.start(() => us);
    // The build's own version read, as at a start; then Check now.
    await later(20);
    await u.checkNow();
    assert.equal(u.offer?.version, "0.2.150");
    return await click(u);
  } finally {
    u.stop();
    Object.assign(updater, real);
  }
}

test("Update and restart makes what waits at the click before the install begins, and one clicked during the download before the restart", async () => {
  const { stop } = await saved();
  const order: string[] = [];
  const waits = new SoldWaits(async (id) => {
    order.push(`sent ${id}`);
  });
  try {
    await updateAndRestart(
      async () => {
        order.push("installing");
        // Clicked during the download: the window stays open meanwhile, so it waits for its Undo.
        assert.equal(leaving(), false, "the window stays open during the download");
        waits.hold("listing-2", 1, 1);
        await later(20);
        order.push("installed");
      },
      async () => void order.push("restart"),
      (u) => {
        waits.hold("listing-1", 1, 1);
        return u.install();
      },
    );
    // On Windows the installer closes MyOrbiter during "installing": listing-1 was made before it began.
    assert.deepEqual(order, ["sent listing-1", "installing", "installed", "sent listing-2", "restart"]);
  } finally {
    waits.flush();
    stop();
  }
});

test("the step before the install never holds the install past the cap, even for a Sold never answered", async () => {
  const { settings, stop } = await saved();
  const market = unanswered();
  const { waits, sent } = orders(settings, market.close);
  let began = 0;
  const slack = lagWatch();
  const t0 = Date.now();
  try {
    await updateAndRestart(
      async () => void (began = Date.now()),
      async () => {},
      (u) => {
        waits.hold("listing-1", 1, 1);
        return u.install();
      },
    );
    assert.deepEqual(sent, [["listing-1", 1]], "sent before the install");
    // The cap itself is checked by order in the test before; here, that the install isn't held by
    // a Sold never answered: a bound on the timer turns between the click and the install.
    const allowed = LEAVE_CAP + 300 + slack(6);
    assert.ok(began > 0 && began - t0 < allowed, `the install began ${began - t0} ms after the click (allowed ${allowed})`);
  } finally {
    await market.end();
    stop();
  }
});

test("a Sold failing in the step before the install is kept while the update goes on, and let go when the install fails: its row shows it", async () => {
  for (const installs of [true, false]) {
    const { settings, stop, file } = await saved();
    const { waits, sent } = orders(settings, fails(REFUSED, 5));
    let kept: unknown = null;
    try {
      const done = await updateAndRestart(
        async () => {
          // During the download: on Windows the installer may close MyOrbiter, so it is kept.
          flush();
          await flushSettings();
          kept = file().market.soldOut?.[0]?.answer;
          if (!installs) throw new Error("Example download failure");
        },
        async () => {},
        (u) => {
          waits.hold("listing-1", 1, 1);
          return u.install();
        },
      );
      assert.deepEqual(sent, [["listing-1", 1]]);
      assert.equal(kept, "refused", "kept while the update goes on");
      assert.equal(done, installs);
      flush();
      await flushSettings();
      if (installs) assert.equal(file().market.soldOut?.[0]?.answer, "refused", "the update went on: told at the next start");
      else assert.deepEqual(file().market.soldOut, [], "the install failed and the window stays: not told again");
      assert.equal(leaving(), false);
    } finally {
      stop();
    }
  }
});

/**
 * A Sold of 2 that fails while the update downloads, long after the step before the install: when
 * it was `sent` ("before": waiting out its Undo at the click; "out": on its way already, as a Try
 * again is; "step": clicked during that step; "during": clicked during the download), and whether
 * the update then `goesOn` to the restart. What the settings on disk hold at the restart, or once
 * the update stopped.
 */
async function failsInDownload(when: "before" | "out" | "step" | "during", why: string, goesOn: boolean): Promise<SoldOut[]> {
  const { settings, stop, file } = await saved();
  let fail!: () => void;
  const failing = new Promise<string>((r) => (fail = () => r(why)));
  const { waits, sent, answered } = orders(settings, () => failing, 10);
  const click = () => waits.hold("listing-1", 2, 2);
  let left: SoldOut[] | null = null;
  try {
    const done = await updateAndRestart(
      async () => {
        assert.equal(leaving(), false, "the window stays open during the download: a Sold there waits for its Undo");
        if (when === "during") click();
        await eventually(() => sent.length === 1, "the Sold sent");
        // Its request gone (sendRecorded's save first), then the failure.
        await later(20);
        assert.equal(answered.n, 0, "not answered before the download");
        fail();
        await eventually(() => answered.n === 1, "the Sold's failure taken in");
        if (!goesOn) throw new Error("Example download failure");
      },
      async () => void (left = soldOutOf(file().market.soldOut)),
      async (u) => {
        if (when === "before" || when === "out") click();
        if (when === "out") await eventually(() => sent.length === 1, "the Sold sent before the click");
        const installing = u.install();
        if (when === "step") {
          assert.equal(leaving(), true, "the step before the install");
          click();
        }
        return installing;
      },
    );
    assert.equal(done, goesOn);
    assert.deepEqual(sent, [["listing-1", 2]], "sent once");
    if (!goesOn) {
      flush();
      await flushSettings();
      left = soldOutOf(file().market.soldOut);
      // From here on a failure is its row's alone again.
      waits.hold("listing-2", 1, 1);
      await eventually(() => answered.n === 2, "the later Sold's failure taken in");
      assert.deepEqual(settings.market.soldOut, left, "a Sold failing after the update stopped leaves no record");
    }
    assert.ok(left, "the update came to its end");
    return left;
  } finally {
    fail();
    waits.flush();
    stop();
  }
}

for (const [when, what, why, answer] of [
  ["before", "clicked just before Update and restart", SERVER_ERROR, "unclear"],
  ["out", "already on its way at the click, as a Try again is", UNREACHABLE, "unclear"],
  ["step", "clicked during the step before the install", REFUSED, "refused"],
  ["during", "clicked during the download", REFUSED, "refused"],
] as const)
  test(`a Sold ${what} that fails while the update downloads is on disk at the restart, and told once at the next start`, async () => {
    const left = await failsInDownload(when, why, true);
    assert.deepEqual(left.map((r) => r.answer), [answer]);
    const told = soldToTell(left, []);
    assert.equal(told.length, 1);
    assert.match(told[0].body, answer === "refused" ? /refused to mark 2 sold .*Example refusal/ : /It may or may not have gone through/);
    // The answer came while the window was open: never said to have come after MyOrbiter closed.
    assert.doesNotMatch(told[0].body, /MyOrbiter closed/);
    assert.match(told[0].body, /closing or updating/);
  });

for (const when of ["before", "during"] as const)
  test(`a Sold sent ${when} a download that then fails: its row shows its failure, and it isn't told again at the next start`, async () => {
    assert.deepEqual(await failsInDownload(when, REFUSED, false), []);
  });

test("a kept failure its row moves on from while the update downloads (Try again, Log n sold, Dismiss) isn't told at the next start; others are", () => {
  const kept: SoldOut = { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 2, platinum: 20, at: 1000, answer: "unclear", why: UNREACHABLE };
  assert.deepEqual(soldSettled([kept], "a", 900), []);
  // Another listing's, an earlier Sold's on the same listing, a trade's sale, and a send still out stay.
  const others: SoldOut[] = [{ ...kept, key: "b|1", id: "b" }, { ...kept, key: "a|0", at: 800 }, { ...kept, key: "a|t", trade: true }, { key: "a|2", id: "a", item: "Example Prime Set", rank: null, quantity: 2, platinum: 20, at: 1100 }];
  assert.deepEqual(soldSettled([...others, kept], "a", 900), others);
  // "That sale" settles its own only.
  assert.deepEqual(soldSettled([others[2], kept], "a", 900, true), [kept]);
});

test("a save that fails before the install begins: the update stops, the window stays, and a Sold failing before it isn't told again", async () => {
  const { settings, stop, file } = await saved();
  settings.updates = { ...defaultUpdates(), channel: "beta" };
  flush();
  await flushSettings();
  const { waits, sent, answered } = orders(settings, fails(REFUSED, 5));
  // The save made just before installing (the update's own version recorded) fails, and so does
  // what is told of it (logged; the save still answers false).
  const storage = (globalThis as { localStorage: { setItem: (k: string, v: string) => void } }).localStorage;
  const setItem = storage.setItem;
  storage.setItem = (k, v) => {
    if ((JSON.parse(v) as Settings).updates?.from?.version === "0.2.150") throw new Error("Example disk full");
    setItem(k, v);
  };
  onSaveTrouble((t) => {
    if (t) throw new Error("Example failure while telling it");
  });
  let installed = false;
  try {
    const done = await updateAndRestart(
      async () => void (installed = true),
      async () => {},
      (u) => {
        waits.hold("listing-1", 1, 1);
        return u.install();
      },
      settings.updates,
    );
    assert.deepEqual(sent, [["listing-1", 1]]);
    assert.equal(answered.n, 1);
    assert.equal(installed, false, "the install never began");
    assert.equal(done, false, "the update says it failed");
    assert.equal(leaving(), false, "the window stays: nothing counts as leaving");
    assert.equal(settings.updates.from, null, "not recorded as updating");
    assert.deepEqual(settings.market.soldOut, [], "its row shows it: not told again");
  } finally {
    storage.setItem = setItem;
    onSaveTrouble(() => {});
    flush();
    await flushSettings();
    stop();
  }
  assert.deepEqual(file().market.soldOut, []);
});

// flushSettings never rejects on a failed save (it says so through onSaveTrouble
// and tries again later), so the update reads its answer: a save that fails, told as usual, stops
// the update before the install begins, or the new build wouldn't know which build it came from.
test("a save that fails before the install begins, told as any failed save is: the update stops and says why", async () => {
  const { settings, stop } = await saved();
  settings.updates = { ...defaultUpdates(), channel: "beta" };
  flush();
  await flushSettings();
  const storage = (globalThis as { localStorage: { setItem: (k: string, v: string) => void } }).localStorage;
  const setItem = storage.setItem;
  storage.setItem = (k, v) => {
    if ((JSON.parse(v) as Settings).updates?.from?.version === "0.2.150") throw new Error("Example disk full");
    setItem(k, v);
  };
  const told: unknown[] = [];
  onSaveTrouble((t) => void told.push(t));
  let installed = false;
  const job: { state: string; short: string | null; error: string | null } = { state: "", short: null, error: null };
  try {
    const done = await updateAndRestart(
      async () => void (installed = true),
      async () => {},
      async (u) => {
        const r = await u.install();
        Object.assign(job, { state: u.installJob.state, short: u.installJob.short, error: u.installJob.error });
        return r;
      },
      settings.updates,
    );
    assert.equal(installed, false, "the install never began");
    assert.equal(done, false, "the update says it failed");
    assert.deepEqual({ state: job.state, short: job.short }, { state: "failed", short: "Not installed" });
    assert.match(String(job.error), /saving your settings failed/);
    assert.equal(leaving(), false, "the window stays");
    assert.equal(settings.updates.from, null, "not recorded as updating");
    assert.deepEqual(told.at(-1), { unreadable: false, cause: "Example disk full" }, "told as any failed save is");
  } finally {
    storage.setItem = setItem;
    onSaveTrouble(() => {});
    flush();
    await flushSettings();
    stop();
  }
});

// A listener that throws (the page's banner code, say) changes nothing about the save: one that
// reached the disk is answered true and isn't tried again, and one that failed is answered false.
test("a save listener that throws: flushSettings still answers, and a save that reached the disk isn't tried again", async () => {
  const { settings, stop, file } = await saved();
  const storage = (globalThis as { localStorage: { setItem: (k: string, v: string) => void } }).localStorage;
  const setItem = storage.setItem;
  const errors = console.error;
  console.error = () => {};
  let fail = true;
  let writes = 0;
  storage.setItem = (k, v) => {
    writes++;
    if (fail) throw new Error("Example disk full");
    setItem(k, v);
  };
  onSaveTrouble(() => {
    throw new Error("Example failure while telling it");
  });
  try {
    settings.market.repText = "first";
    flush();
    assert.equal(await flushSettings(), false, "the failed save is answered false, not a rejection");
    // The disk frees up: the next save reaches it, and telling that it did throws.
    fail = false;
    settings.market.repText = "second";
    flush();
    assert.equal(await flushSettings(), true, "on disk: true, however the telling went");
    assert.equal(file().market.repText, "second");
    // Nothing left waiting: a flush now writes nothing (before, the throw was taken for a failed
    // save, and the save was queued to be tried again).
    const after = writes;
    assert.equal(await flushSettings(), true);
    assert.equal(writes, after, "not tried again: nothing waits to be saved");
  } finally {
    storage.setItem = setItem;
    console.error = errors;
    onSaveTrouble(() => {});
    stop();
  }
});

test("an update no longer on offer once the check under way ends: the window stays, and a Sold failing before it isn't told again", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent } = orders(settings, fails(REFUSED, 5));
  let installed = false;
  try {
    const done = await updateAndRestart(
      async () => void (installed = true),
      async () => {},
      async (u) => {
        // Check now, still running at the click, ends with another build on offer once the
        // install waits for it (after the step before the install), however slow the machine.
        let answer!: () => void;
        const held = new Promise<void>((r) => (answer = r));
        updater.check = () => held.then((): UpdateCheck => ({ state: "newer", version: "0.2.151", notes: null, date: null }));
        const checking = u.checkNow();
        await later(5);
        waits.hold("listing-1", 1, 1);
        const installing = u.install();
        await eventually(() => u.installJob.phase === "Checking", "the install waits for the check under way");
        answer();
        const r = await installing;
        await checking;
        return r;
      },
    );
    assert.deepEqual(sent, [["listing-1", 1]]);
    assert.equal(installed, false, "not installed");
    assert.equal(done, false);
    flush();
    await flushSettings();
    assert.deepEqual(file().market.soldOut, [], "its row shows it: not told again");
  } finally {
    stop();
  }
});

test("a Try again that marks the listing sold during the download lets go of the failure kept for it", async () => {
  const { settings, stop, file } = await saved();
  let calls = 0;
  const { waits, sent, answered } = orders(settings, (_id) => later(5).then(() => (++calls === 1 ? REFUSED : (true as const))), 10);
  let after: unknown = null;
  try {
    await updateAndRestart(
      async () => {
        // The first Sold failed in the step before the install; Try again, during the download, is marked sold.
        waits.hold("listing-1", 1, 1);
        await eventually(() => answered.n === 2, "the Try again answered");
        flush();
        await flushSettings();
        after = file().market.soldOut;
      },
      async () => {},
      (u) => {
        waits.hold("listing-1", 1, 1);
        return u.install();
      },
    );
    assert.deepEqual(sent, [["listing-1", 1], ["listing-1", 1]]);
    assert.deepEqual(after, [], "marked sold since: nothing to tell at the next start");
  } finally {
    waits.flush();
    stop();
  }
  // Only that listing's: a failure kept for another listing stays.
  const other: SoldOut = { key: "b|1", id: "b", item: "Example Prime Set", rank: null, quantity: 1, platinum: 20, at: 1, answer: "refused", why: REFUSED };
  const mine: SoldOut = { ...other, key: "a|1", id: "a" };
  const again: SoldOut = { key: "a|2", id: "a", item: "Example Prime Set", rank: null, quantity: 1, platinum: 20, at: 2 };
  assert.deepEqual(soldAnswered([again, mine, other], "a|2", { ok: true, why: "", leaving: false }), [other]);
});

test("a failure kept is let go once later Solds marked as many copies of that listing; until then it is told with their count", () => {
  const kept: SoldOut = { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 3, platinum: 20, at: 1, answer: "refused", why: REFUSED };
  const sold = (quantity: number): SoldOut => ({ key: "a|2", id: "a", item: "Example Prime Set", rank: null, quantity, platinum: 20, at: 2 });
  // A Sold of 1 marks one copy: the 3 the failure was about are not all marked, so it is still told, and counts it.
  const one = soldAnswered([sold(1), kept], "a|2", { ok: true, why: "", leaving: false });
  assert.deepEqual(one, [{ ...kept, marked: 1 }]);
  assert.deepEqual(soldOutOf(JSON.parse(JSON.stringify(one))), one, "the count is kept in the file");
  assert.deepEqual(soldOutOf([{ ...kept, marked: -1, traded: 0.5, logged: "2" }]), [kept]);
  assert.deepEqual(soldAnswered([sold(2), ...one], "a|2", { ok: true, why: "", leaving: false }), []);
  // "That sale" is counted from its trade's sale, once.
  assert.deepEqual(soldAnswered([{ ...sold(1), trade: true }, kept], "a|2", { ok: true, why: "", leaving: false }), [kept]);
  // As many, or more: the listing is marked sold, nothing left to tell.
  assert.deepEqual(soldAnswered([sold(3), kept], "a|2", { ok: true, why: "", leaving: false }), []);
  assert.deepEqual(soldAnswered([sold(5), kept], "a|2", { ok: true, why: "", leaving: false }), []);
});

test("a new Sold of as many copies takes the place of a refusal, never of one that may have gone through, of another listing or of a trade's", () => {
  const kept: SoldOut = { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 2, platinum: 20, at: 1, answer: "refused", why: REFUSED };
  const again: SoldOut = { key: "a|2", id: "a", item: "Example Prime Set", rank: null, quantity: 2, platinum: 20, at: 2 };
  assert.deepEqual(withSoldOut([kept], again), [again]);
  for (const other of [{ ...kept, answer: "unclear" as const }, { ...kept, id: "b" }, { ...kept, trade: true as const }, { ...kept, quantity: 3 }]) assert.deepEqual(withSoldOut([other], again), [again, other]);
  // A Sold last saved as waiting out its Undo is that sale too.
  assert.equal(soldToTell([kept], [again]).length, 1);
  assert.equal(soldToTell([{ ...kept, quantity: 3 }], [again]).length, 2);
});

test("every kind of failure says how many copies were sold since, and never then to mark it sold", () => {
  for (const [answer, why] of [["refused", REFUSED], ["unsent", "Not signed in"], ["gone", NO_LONGER_LISTED], ["unclear", UNREACHABLE]] as const) {
    const r: SoldOut = { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 4, platinum: 20, at: 1, answer, why, marked: 1, traded: 1, logged: 1 };
    const { body } = soldOutNotice(r);
    assert.match(body, /No sale was logged for it, but 3 copies of this listing were sold and logged after it\./);
    assert.match(body, /look at the listing on Orders and at Sales/);
    assert.doesNotMatch(body, /mark it sold on Orders|marking it sold again/);
    assert.match(soldOutNotice({ ...r, trade: true, traded: undefined, logged: undefined }).body, /logged its sale already\. 1 copy of this listing was marked sold after it\./);
  }
});

test("a restart that fails: a Sold failing in the restart's step, shown on its row, isn't told again at the next start", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent } = orders(settings, fails(REFUSED, 5));
  let atRestart: unknown = null;
  try {
    const done = await updateAndRestart(
      async () => {
        // Clicked during the download: made by the restart's step, where it fails.
        waits.hold("listing-1", 1, 1);
      },
      async () => {
        atRestart = file().market.soldOut?.[0]?.answer;
        throw new Error("Example restart failure");
      },
      (u) => u.install(),
    );
    assert.equal(atRestart, "refused", "kept while the window was going");
    assert.equal(done, false, "the update says it failed");
    assert.deepEqual(sent, [["listing-1", 1]]);
    assert.equal(leaving(), false, "the window stays: nothing counts as leaving");
    flush();
    await flushSettings();
    assert.deepEqual(file().market.soldOut, [], "the row shows it: not told again");
  } finally {
    waits.flush();
    stop();
  }
});

test("once the window stays, nothing counts as leaving, even while a leaving held by a save that hangs still runs", async () => {
  const { settings, stop } = await saved();
  const hang = hangingSave();
  const { waits, sent, answered } = orders(settings, fails(REFUSED, 5), 10);
  const going = beforeLeaving(LEAVE_WAIT, hang.save);
  try {
    assert.equal(leaving(), true);
    stayed();
    assert.equal(leaving(), false);
    // A Sold clicked now waits for its Undo as usual, and its failure is said on its row: no record.
    waits.hold("listing-1", 1, 1);
    assert.deepEqual(sent, [], "waits for its Undo");
    await eventually(() => answered.n === 1, "the Sold sent after its wait and answered");
    assert.deepEqual(sent, [["listing-1", 1]]);
    assert.deepEqual(settings.market.soldOut, []);
  } finally {
    hang.release();
    await going;
    stop();
  }
});

test("a quit that joins a leaving still held by a save after the window stayed counts as leaving again", async () => {
  const { settings, stop } = await saved();
  const hang = hangingSave();
  const { waits, sent, answered } = orders(settings, fails(REFUSED, 5));
  const going = beforeLeaving(LEAVE_WAIT, hang.save);
  let again: Promise<void> | null = null;
  try {
    stayed();
    assert.equal(leaving(), false, "the window stayed");
    // Ctrl+Q now joins the leaving still held by its save: MyOrbiter is leaving again.
    again = beforeLeaving();
    assert.equal(leaving(), true, "leaving again");
    // So a Sold clicked now is sent at once, and its failure kept for the next start.
    waits.hold("listing-1", 1, 1);
    assert.deepEqual(sent, [["listing-1", 1]], "sent at the click");
    await eventually(() => answered.n === 1, "the Sold answered");
    assert.equal(settings.market.soldOut?.[0]?.answer, "refused", "kept for the next start");
  } finally {
    hang.release();
    await going;
    await again;
    waits.flush();
    stop();
  }
});

test("a failure kept for the next start is let go when the window stays; a send still out keeps its record", () => {
  const out: SoldOut = { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 1, platinum: 20, at: 1 };
  const failed: SoldOut = { ...out, key: "b|2", id: "b", answer: "refused", why: REFUSED };
  assert.deepEqual(soldStayed([out, failed]), [out]);
  // stayed() runs the hooks, and nothing counts as leaving afterwards.
  let ran = 0;
  const off = whenStaying(() => ran++);
  stayed();
  off();
  stayed();
  assert.equal(ran, 1);
  assert.equal(leaving(), false);
});

// ---- rule 1: the words at the next start say no more than is known

test("what a failure's words say is known: refused only when warframe.market answered so", () => {
  assert.equal(soldFailure(REFUSED), "refused");
  assert.equal(soldFailure("Error: warframe.market rejected the request: 403 Example"), "refused");
  assert.equal(soldFailure("warframe.market refused the sign-in; sign in again"), "refused");
  assert.equal(soldFailure("warframe.market rejected the request: 504 Example gateway timeout"), "unclear", "a server or gateway error: it may have gone through");
  assert.equal(soldFailure("warframe.market rejected the request: 500 Example"), "unclear");
  assert.equal(soldFailure(UNREACHABLE), "unclear", "a network error: it may have gone through");
  assert.equal(soldFailure(UNREADABLE), "unclear", "an answer that couldn't be read");
  assert.equal(soldFailure("warframe.market answered too late"), "unclear", "words not known here");
  assert.equal(soldFailure(NO_LONGER_LISTED), "gone");
  assert.equal(soldFailure("warframe.market asked us to wait until 1795744859843"), "unsent");
  assert.equal(soldFailure(waitWords("warframe.market asked us to wait until 1795744859843")), "unsent", "the form the page gets");
  // Whatever form the clock's time takes: the day period first, other digits, a 12-hour clock.
  for (const at of ["오후 02:05", "٢:٠٥ م", "۱۴:۰۵", "2:05 PM", "14:05:30"]) assert.equal(soldFailure(`warframe.market asked us to wait until ${at}`), "unsent", at);
  assert.equal(soldFailure("Not signed in to warframe.market"), "unsent");
  assert.equal(soldFailure("couldn't keep the warframe.market sign-in: Example"), "unsent");
  assert.equal(soldFailure("warframe.market rejected the request: bad order id"), "unsent", "MyOrbiter's own check, before sending");
});

async function failedWhileLeaving(why: string): Promise<SoldOut> {
  const { settings, stop, file } = await saved();
  const { waits, sent } = orders(settings, fails(why));
  waits.hold("listing-1", 1, 1);
  try {
    await quit();
    assert.deepEqual(sent, [["listing-1", 1]], "sent once, not again");
    const f = file();
    assert.equal(f.market.sales.length, 0, "no sale logged");
    const [r] = soldOutOf(f.market.soldOut);
    assert.ok(r, "kept for the next start");
    return r;
  } finally {
    stop();
  }
}

test("refused by warframe.market while the app leaves: told as not marked sold, refused, with why", async () => {
  const r = await failedWhileLeaving(REFUSED);
  assert.equal(r.answer, "refused");
  const words = soldOutNotice(r);
  assert.equal(words.title, "Example Prime Set: not marked sold");
  assert.match(words.body, /^warframe\.market refused to mark 1 sold/);
  assert.match(words.body, /Example refusal\. No sale was logged\. Nothing was sent again/);
});

test("a network error or an unreadable answer while the app leaves is told as maybe, never as refused", async () => {
  for (const why of [UNREACHABLE, UNREADABLE]) {
    const r = await failedWhileLeaving(why);
    assert.equal(r.answer, "unclear");
    const words = soldOutNotice(r);
    assert.equal(words.title, "Example Prime Set: maybe not marked sold");
    assert.match(words.body, /It may or may not have gone through/);
    assert.doesNotMatch(words.body, /refused|not marked sold/);
  }
  // An answer that came but couldn't be read is never said not to have come.
  const unread = soldOutNotice({ ...(await failedWhileLeaving(UNREADABLE)) });
  assert.match(unread.body, /warframe\.market answered, but MyOrbiter couldn't read the answer \(expected value at line 1\)\. It may/);
  assert.doesNotMatch(unread.body, /didn't come|answered with something/);
  // An answer that didn't come, or not in full (a body cut off part-way is said as unreachable too).
  const lost = soldOutNotice({ ...(await failedWhileLeaving(UNREACHABLE)) });
  assert.match(lost.body, /warframe\.market's answer didn't come through, or not in full \(warframe\.market is unreachable: Network Error: Example reset\)\. It may/);
});

test("a server or gateway error while the app leaves is told as maybe, in no words of a refusal, and as an answer that came", async () => {
  const r = await failedWhileLeaving(SERVER_ERROR);
  assert.equal(r.answer, "unclear");
  const words = soldOutNotice(r);
  assert.equal(words.title, "Example Prime Set: maybe not marked sold");
  assert.match(words.body, /warframe\.market answered with a server error \(504\), which doesn't say whether the sale was marked\. It may or may not have gone through/);
  assert.doesNotMatch(words.line, /refus|reject|didn't come/);
  assert.doesNotMatch(words.body, /not marked sold/);
});

test("a listing already gone when the Sold went: told that nothing was sent, not blamed on warframe.market", async () => {
  const r = await failedWhileLeaving(NO_LONGER_LISTED);
  assert.equal(r.answer, "gone");
  const words = soldOutNotice(r);
  assert.equal(words.title, "Example Prime Set: nothing sent");
  assert.match(words.body, /wasn't sent: the listing was already gone from your listings/);
  assert.doesNotMatch(words.line, /refused|warframe\.market answered/);
});

test("not sent (a wait warframe.market asked for): not marked sold, without blaming a refusal, the wait as the clock says it", async () => {
  // The form the page gets: backend.ts's invoke turns the Rust side's milliseconds into the
  // clock's time (core/marketWait.ts › waitWords) before Orders sees the failure.
  const until = Date.now() + 10 * 60_000;
  const why = waitWords(`warframe.market asked us to wait until ${until}`);
  assert.equal(why, `warframe.market asked us to wait until ${clockTime(until)}`);
  const r = await failedWhileLeaving(why);
  assert.equal(r.answer, "unsent");
  const words = soldOutNotice(r);
  assert.equal(words.title, "Example Prime Set: not marked sold");
  assert.ok(words.body.includes(`didn't go through: warframe.market asked us to wait until ${clockTime(until)}.`), words.body);
  assert.doesNotMatch(words.body, /refused|\d{12}/);
});

test("a refusal while the app stays open leaves no record: its row says so, with Try again", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent, answered } = orders(settings, fails(REFUSED, 5), 10);
  waits.hold("listing-1", 1, 1);
  try {
    await eventually(() => answered.n === 1, "the Sold sent after its wait and answered");
    assert.deepEqual(sent, [["listing-1", 1]]);
    flush();
    await flushSettings();
    assert.deepEqual(file().market.soldOut, []);
  } finally {
    stop();
  }
});

test("the notice says when the Sold was sent, and the log line says the same as the notice", () => {
  const now = Date.UTC(2026, 10, 27, 15, 0);
  const r: SoldOut = { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 1, platinum: 20, at: now - 30 * 60_000 };
  const today = soldOutNotice(r, now);
  assert.ok(today.body.includes(`sent ${sentWhen(r.at, now)}`), today.body);
  assert.match(sentWhen(r.at, now), /^at /);
  // Told days later (an older build kept the record meanwhile): the day is said too.
  const old = { ...r, at: now - 3 * 86_400_000 };
  assert.match(sentWhen(old.at, now), /^on .+ at /);
  assert.ok(soldOutNotice(old, now).body.includes(sentWhen(old.at, now)));
  for (const x of [r, { ...r, answer: "refused" as const, why: REFUSED }, { ...r, answer: "gone" as const, why: NO_LONGER_LISTED }, { ...r, answer: "unsent" as const, why: "Not signed in to warframe.market" }, { ...r, answer: "unclear" as const, why: UNREACHABLE }]) {
    const w = soldOutNotice(x, now);
    assert.equal(w.line, `${w.title}: ${w.body}`);
    assert.ok(w.body.includes(sentWhen(x.at, now)), `${x.answer}: says when`);
  }
});

test("a saved record is read back only when whole", () => {
  const r = { key: "a|1", id: "a", item: "Example Prime Set", rank: 3, quantity: 1, platinum: 20, at: 1 };
  assert.deepEqual(soldOutOf([r]), [r]);
  assert.deepEqual(soldOutOf("nonsense"), []);
  assert.deepEqual(soldOutOf([{ ...r, quantity: 0 }, { ...r, item: "" }, { ...r, at: "x" }, null, 3]), []);
  assert.deepEqual(soldOutOf([{ ...r, rank: "x" }]), [{ ...r, rank: null }]);
  assert.equal(soldOutNotice(r).title, "Example Prime Set R3: maybe not marked sold");
  assert.match(soldOutNotice(r).body, /No sale was logged/);
  // "That sale" for a trade: the trade logged the sale, so the notice doesn't say none was.
  const t = { ...r, trade: true as const, answer: "refused" as const, why: REFUSED };
  assert.deepEqual(soldOutOf([t, { ...r, key: "b", trade: "yes", why: 3 }]), [t, { ...r, key: "b" }]);
  assert.match(soldOutNotice(t).body, /The trade from the game logged its sale already/);
  assert.doesNotMatch(soldOutNotice(t).body, /No sale was logged/);
  // A reason with no known kind, or a kind not known, says no more than "maybe".
  assert.deepEqual(soldOutOf([{ ...r, why: "Example" }]), [{ ...r, answer: "unclear", why: "Example" }]);
  assert.deepEqual(soldOutOf([{ ...r, answer: "sold" }]), [r]);
});

// ---- a Sold still waiting out its Undo when MyOrbiter stops without leaving (a crash, a kill, the
// machine going down): no hook runs, so it is kept in the settings from the click and told at the
// next start (core/soldOut.ts › soldWaiting), sending nothing.

/** The next start, as App.svelte's tellSoldOut reads it: what is told, then both lists cleared and saved. */
async function nextStart(settings: Settings) {
  const next = await loadSettings();
  const told = soldToTell(next.market.soldOut ?? [], next.market.soldWaiting ?? []);
  settings.market.soldOut = [];
  settings.market.soldWaiting = [];
  flush();
  await flushSettings();
  return { next, told };
}

test("a Sold still waiting when MyOrbiter stops without leaving is saved just after the click, and the next start tells it once, sending nothing", async () => {
  const { settings, stop, file } = await saved();
  // A wait that outlasts the test: MyOrbiter "stops" inside it, no quit and no leaving.
  const { waits, sent } = orders(settings, answers(5), 60_000);
  try {
    waits.hold("listing-1", 2, 3);
    assert.deepEqual(waits.pending, { "listing-1": 2 }, "the click's row says Sold 2 at once");
    await eventually(() => (file().market.soldWaiting ?? []).length === 1, "the waiting Sold on disk");
    // On disk while it still waits: nothing sent yet.
    assert.deepEqual(waits.pending, { "listing-1": 2 });
    assert.deepEqual(sent, []);
    const [r] = file().market.soldWaiting ?? [];
    assert.equal(r.id, "listing-1");
    assert.equal(r.quantity, 2);
    assert.equal(r.platinum, 45);
    // The next start, after a stop that ran nothing.
    const { next, told } = await nextStart(settings);
    assert.equal(next.market.soldWaiting?.length, 1, "read back as it was saved");
    assert.equal(told.length, 1, "told once");
    const [w] = told;
    assert.equal(w.title, "Example Prime Set: maybe not marked sold");
    assert.match(w.body, /^The Sold of 2 on warframe\.market \(45p each\), clicked at .*, was still inside its Undo when MyOrbiter last saved it\. /);
    assert.match(w.body, /If MyOrbiter closed then, it wasn't sent\. If saving your settings failed after that, it may have been sent\. No sale was logged for this click\. Nothing was sent again: look at the listing on Orders before marking it sold again\.$/);
    assert.equal(w.line, `${w.title}: ${w.body}`);
    assert.deepEqual(sent, [], "nothing sent by itself");
    // Told once: the start after that finds nothing.
    assert.deepEqual((await nextStart(settings)).told, []);
  } finally {
    waits.undo("listing-1");
    stop();
  }
});

test("an Undo, a Sold sent and answered, and an ordinary quit leave nothing the next start would tell", async () => {
  const { settings, stop, file } = await saved();
  // A wait the test ends itself (`commit`, as the wait's timer does), so the record is seen on disk first.
  const { waits, sent, answered } = orders(settings, answers(5), LONG);
  try {
    // Undo: nothing sent, and the record goes from the disk too.
    waits.hold("listing-1", 1, 1);
    await eventually(() => (file().market.soldWaiting ?? []).length === 1, "the waiting Sold on disk");
    assert.deepEqual(sent, [], "seen on disk while it waits");
    waits.undo("listing-1");
    await eventually(() => (file().market.soldWaiting ?? []).length === 0, "the undone Sold off the disk");
    assert.deepEqual(sent, []);
    // Sent after its wait and answered: neither record is left.
    waits.hold("listing-2", 1, 1);
    await eventually(() => (file().market.soldWaiting ?? []).length === 1, "the waiting Sold on disk");
    assert.deepEqual(sent, [], "seen on disk while it waits");
    waits.commit("listing-2");
    await eventually(() => answered.n === 1, "sent and answered");
    flush();
    await flushSettings();
    assert.deepEqual(file().market.soldWaiting, []);
    assert.deepEqual(file().market.soldOut, []);
    // Clicked again inside its wait: one record, the latest count.
    waits.hold("listing-3", 1, 2);
    waits.hold("listing-3", 2, 2);
    assert.deepEqual(settings.market.soldWaiting?.map((x) => [x.id, x.quantity]), [["listing-3", 2]]);
    // An ordinary quit inside the wait: sent, answered, and nothing left.
    await quit();
    assert.deepEqual(sent, [["listing-2", 1], ["listing-3", 2]]);
    assert.deepEqual(file().market.soldWaiting, []);
    assert.deepEqual(file().market.soldOut, []);
    assert.deepEqual((await nextStart(settings)).told, [], "no notice after a clean day of selling");
  } finally {
    waits.flush();
    stop();
  }
});

test("a waiting Sold handed to the send is on disk as sent before the request goes: when that save went through, a stop then is not told as not sent", async () => {
  const { settings, stop, file } = await saved();
  let atRequest: Settings | null = null;
  const late = unanswered();
  const { waits, sent } = orders(
    settings,
    (id, n) => {
      // What a stop at the moment the request goes would leave.
      atRequest = file();
      return late.close(id);
    },
    LONG,
  );
  try {
    waits.hold("listing-1", 2, 2);
    // Seen on disk as waiting first...
    await eventually(() => (file().market.soldWaiting ?? []).length === 1, "the waiting Sold on disk");
    assert.deepEqual(sent, [], "seen on disk while it waits");
    // ...then handed to the send, as the wait's timer does: at the request, saved as out and no longer as waiting.
    waits.commit("listing-1");
    await eventually(() => atRequest != null, "the request made");
    const f = atRequest as unknown as Settings;
    assert.deepEqual(f.market.soldWaiting, [], "no longer saved as waiting");
    assert.deepEqual(f.market.soldOut?.map((x) => [x.id, x.quantity]), [["listing-1", 2]], "saved as out");
    const [w] = soldToTell(f.market.soldOut ?? [], f.market.soldWaiting ?? []);
    assert.match(w.title, /maybe not marked sold/, "told as a maybe, never as not sent");
    assert.deepEqual(sent, [["listing-1", 2]]);
  } finally {
    await late.end();
    stop();
  }
});

test("a Sold waiting when a quit joins a leaving still held by a save after the window stayed is told at the next start", async () => {
  const { settings, stop, file } = await saved();
  const hang = hangingSave();
  const { waits, sent } = orders(settings, fails(REFUSED, 5), 60_000);
  const going = beforeLeaving(LEAVE_WAIT, hang.save);
  try {
    stayed();
    // Clicked once the window stayed: it waits for its Undo, and is kept on disk.
    waits.hold("listing-1", 1, 1);
    await eventually(() => (file().market.soldWaiting ?? []).length === 1, "the waiting Sold on disk");
    // Ctrl+Q joins the leaving still held, and goes once the cap is past: the hook that would send
    // the Sold doesn't run again (backend.ts › beforeLeaving), and MyOrbiter is gone.
    await beforeLeaving();
    assert.deepEqual(sent, [], "not sent");
    const { told } = await nextStart(settings);
    assert.equal(told.length, 1);
    assert.equal(told[0].title, "Example Prime Set: maybe not marked sold");
    assert.match(told[0].body, /it wasn't sent/);
  } finally {
    hang.release();
    await going;
    waits.undo("listing-1");
    stop();
  }
});

/** A row working on another action (a Save, Shown) until `free()`: Orders' hook for a Sold whose wait ends then (rowWork.svelte.ts › whenFree). */
function busyRow() {
  let busy = true;
  let free!: () => void;
  const working = new Promise<void>((r) => (free = r));
  return {
    row: () => (busy ? working : null),
    free: () => {
      busy = false;
      free();
    },
  };
}

test("a Sold whose wait ends while its row works stays on disk as waiting, and goes once the row is free, the record then being the send's once the Sold has gone", async () => {
  const { settings, stop, file } = await saved();
  const row = busyRow();
  const { waits, sent, answered } = orders(settings, answers(5), 150, row.row);
  try {
    waits.hold("listing-1", 2, 3);
    await eventually(() => (file().market.soldWaiting ?? []).length === 1, "the waiting Sold on disk");
    // The wait is over while the row still works: nothing sent, and nothing taken off the disk.
    await eventually(() => !("listing-1" in waits.pending), "the wait over");
    flush();
    await flushSettings();
    assert.deepEqual(sent, []);
    assert.deepEqual(file().market.soldWaiting?.map((x) => [x.id, x.quantity]), [["listing-1", 2]], "still on disk as waiting");
    assert.deepEqual(waits.queued, { "listing-1": 2 });
    // The row is free: sent once, and the waiting record gives way to the send's own in one turn.
    row.free();
    await eventually(() => sent.length === 1, "sent once the row is free");
    assert.deepEqual(sent, [["listing-1", 2]]);
    assert.deepEqual(settings.market.soldWaiting, []);
    assert.equal(settings.market.soldOut?.length, 1, "the send's record in its place");
    await eventually(() => answered.n === 1, "answered");
    flush();
    await flushSettings();
    assert.deepEqual(file().market.soldWaiting, []);
    assert.deepEqual(file().market.soldOut, []);
    assert.deepEqual(waits.queued, {});
  } finally {
    row.free();
    waits.flush();
    stop();
  }
});

test("a Sold not sent because its row was busy when MyOrbiter stopped is told at the next start, sending nothing", async () => {
  const { settings, stop, file } = await saved();
  const row = busyRow();
  const { waits, sent } = orders(settings, answers(5), 150, row.row);
  try {
    waits.hold("listing-1", 1, 1);
    await eventually(() => !("listing-1" in waits.pending) && (file().market.soldWaiting ?? []).length === 1, "the wait over, the Sold on disk");
    flush();
    await flushSettings();
    // MyOrbiter stops here, with no leaving: the next start.
    const { told } = await nextStart(settings);
    assert.equal(told.length, 1);
    assert.equal(told[0].title, "Example Prime Set: maybe not marked sold");
    assert.match(told[0].body, /it wasn't sent/);
    assert.deepEqual(sent, []);
  } finally {
    row.free();
    await waits.leave();
    stop();
  }
});

test("a save that fails at the click stops neither the Sold nor its Undo, and is said as any failed save", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent, answered } = orders(settings, answers(5), 40);
  const storage = (globalThis as { localStorage: { setItem: (k: string, v: string) => void } }).localStorage;
  const setItem = storage.setItem;
  storage.setItem = () => {
    throw new Error("Example disk full");
  };
  const trouble: unknown[] = [];
  onSaveTrouble((t) => void trouble.push(t));
  try {
    waits.hold("listing-1", 1, 1);
    assert.deepEqual(waits.pending, { "listing-1": 1 });
    await eventually(() => trouble.length > 0, "the failed save said");
    await eventually(() => answered.n === 1, "sent after its wait all the same");
    assert.deepEqual(sent, [["listing-1", 1]]);
    waits.hold("listing-2", 1, 1);
    waits.undo("listing-2");
    assert.deepEqual(waits.pending, {}, "Undo still undoes");
  } finally {
    storage.setItem = setItem;
    onSaveTrouble(() => {});
    flush();
    await flushSettings();
    stop();
  }
  assert.deepEqual(file().market.soldWaiting, []);
  assert.deepEqual(file().market.soldOut, []);
});

test("a Sold sent while every save after its click fails is told at the next start as maybe sent, never only as not sent", async () => {
  const { settings, stop, file } = await saved();
  const { waits, sent, answered } = orders(settings, answers(5), LONG);
  const storage = (globalThis as { localStorage: { setItem: (k: string, v: string) => void } }).localStorage;
  const setItem = storage.setItem;
  onSaveTrouble(() => {});
  try {
    waits.hold("listing-1", 1, 1);
    await eventually(() => (file().market.soldWaiting ?? []).length === 1, "the waiting Sold on disk");
    storage.setItem = () => {
      throw new Error("Example disk full");
    };
    // Its wait ends: sent and marked sold, none of which reaches the disk. MyOrbiter stops here.
    waits.commit("listing-1");
    await eventually(() => answered.n === 1, "the Sold answered");
    assert.deepEqual(sent, [["listing-1", 1]]);
    const next = file().market;
    const told = soldToTell(soldOutOf(next.soldOut), soldOutOf(next.soldWaiting));
    assert.equal(told.length, 1);
    assert.equal(told[0].title, "Example Prime Set: maybe not marked sold");
    assert.match(told[0].body, /it may have been sent/);
    assert.match(told[0].body, /look at the listing on Orders before marking it sold again/);
  } finally {
    storage.setItem = setItem;
    flush();
    await flushSettings();
    stop();
  }
});

test("a waiting record: one per listing, read back only when whole, its words", () => {
  const r: SoldOut = { key: "a", id: "a", item: "Example Prime Set", rank: 3, quantity: 1, platinum: 20, at: Date.now() };
  const b = { ...r, key: "b", id: "b" };
  assert.deepEqual(withSoldWaiting([r], { ...r, quantity: 2 }), [{ ...r, quantity: 2 }]);
  assert.deepEqual(withSoldWaiting([r], b), [b, r]);
  assert.deepEqual(soldWaitOver([b, r], "a"), [b]);
  assert.equal(soldWaitingNotice(r).title, "Example Prime Set R3: maybe not marked sold");
  // Told oldest first, beside the sends out.
  const out = { ...r, key: "o", id: "o", at: r.at - 1000 };
  assert.deepEqual(soldToTell([out], [r]).map((w) => w.title), [soldOutNotice(out).title, soldWaitingNotice(r).title]);
});

test("a Sold from its wait counts its copies after its record's save: a trade that marked some meanwhile is taken off, and one that marked all sends nothing", async () => {
  const { settings, stop, file } = await saved();
  try {
    // The listing had 3 when the Sold of 2 was clicked; a trade from the game marks copies while
    // the record is being saved (after the record is written, before the request).
    let listed = 3;
    const asked: number[] = [];
    const record = () => (settings.market.soldOut = withSoldOut(settings.market.soldOut ?? [], { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 2, platinum: 45, at: Date.now() }));
    const count = () => copiesToSend(2, 3, listed);
    const going = sendRecorded(record, count, async (n) => {
      asked.push(n);
      assert.equal(file().market.soldOut?.[0]?.key, "a|1", "the record is on disk at the request");
      return true as const;
    });
    listed = 2;
    assert.equal(await going, true);
    assert.deepEqual(asked, [1], "one copy left to mark, not two");
    // Every copy marked by the trade meanwhile: no request, and nothing to answer.
    listed = 3;
    const none = sendRecorded(record, count, async (n) => void asked.push(n));
    listed = 1;
    assert.equal(await none, undefined);
    assert.deepEqual(asked, [1], "nothing sent");
  } finally {
    stop();
  }
});

test("the count helper Orders uses after the save (copiesLeftToSend, over a stand-in list): a listing a trade closed or that was removed meanwhile sends nothing, and fewer left sends what is left", async () => {
  const { settings, stop, file } = await saved();
  try {
    // The listings as Orders reads them (mkt.orders), counted as commitSale counts them: a Sold of
    // 2 clicked with 3 listed.
    let listings = [{ id: "a", quantity: 3 }];
    const count = () => copiesLeftToSend(listings, "a", 2, 3);
    const asked: number[] = [];
    const record = () => (settings.market.soldOut = withSoldOut(settings.market.soldOut ?? [], { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 2, platinum: 45, at: Date.now() }));
    const request = async (n: number) => {
      asked.push(n);
      return true as const;
    };
    // A trade from the game closes the listing while the record is saved: nothing is sent.
    const closed = sendRecorded(record, count, request);
    listings = [];
    assert.equal(await closed, undefined, "nothing to answer, so nothing to tell");
    assert.deepEqual(asked, [], "nothing sent for a listing that is gone");
    assert.equal(file().market.soldOut?.[0]?.key, "a|1", "the record was saved first");
    // A trade marks one copy while it saves: the one left goes.
    listings = [{ id: "a", quantity: 3 }];
    const fewer = sendRecorded(record, count, request);
    listings = [{ id: "a", quantity: 2 }];
    assert.equal(await fewer, true);
    assert.deepEqual(asked, [1]);
    // Another listing makes no difference.
    assert.equal(copiesLeftToSend([{ id: "b", quantity: 1 }, { id: "a", quantity: 3 }], "a", 2, 3), 2);
    assert.equal(copiesLeftToSend([{ id: "b", quantity: 1 }], "a", 2, 3), 0);
  } finally {
    stop();
  }
});

test("a Sold with nothing left to send after its record's save takes the record off the disk before it ends: a stop just after tells nothing", async () => {
  const { settings, stop, file } = await saved();
  try {
    const record = () => (settings.market.soldOut = withSoldOut(settings.market.soldOut ?? [], { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 1, platinum: 45, at: Date.now() }));
    const unrecord = () => (settings.market.soldOut = (settings.market.soldOut ?? []).filter((x) => x.key !== "a|1"));
    let seen = false;
    // A trade from the game marked the copy while the record was saved: nothing left to send.
    const none = sendRecorded(record, () => {
      seen = file().market.soldOut?.[0]?.key === "a|1";
      return 0;
    }, async () => assert.fail("nothing is sent"), unrecord);
    assert.equal(await none, undefined);
    assert.ok(seen, "the record was on disk before the count");
    // On disk already, not only after the next ordinary save (300 ms later).
    assert.deepEqual(file().market.soldOut, []);
    assert.deepEqual((await nextStart(settings)).told, [], "nothing told for a Sold never sent");
  } finally {
    stop();
  }
});
