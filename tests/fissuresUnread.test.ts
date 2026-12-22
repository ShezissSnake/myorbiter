// A worldstate read that lands with no fissure list (api.warframestat.us gave none, and the game's
// own file couldn't be read) is not a read of the fissures: never "none open", no new wishlist
// baseline, no wishlist notice from it, and Watching doesn't wait on it for good. Nothing here asks
// any host: fetch is stood in for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadLive, mergeLive } from "../src/lib/backend";
import { restoreLive } from "../src/lib/core/live";
import { fissuresCurrent, fissuresOutOfDate, fromGameNote, keptFissuresNote, liveCurrent, noFissureListNote, type WorldRead } from "../src/lib/core/worldAge";
import { wishlistNews } from "../src/lib/core/worldOnce";
import { historyTitle, noHistoryLine } from "../src/lib/core/priceTrend";
import type { Fissure, Live } from "../src/lib/core/types";

const T0 = Date.parse("2026-12-22T10:00:00Z");
const MIN = 60_000;
const fissure = (id: string, tier: string, mins: number): Fissure =>
  ({ id, node: "Hepit (Void)", missionType: "Capture", enemy: "Corrupted", tier, tierNum: 1, isStorm: false, isHard: false, expiry: new Date(T0 + mins * MIN).toISOString() }) as Fissure;
const read = (extra: Partial<WorldRead> = {}): WorldRead => ({ at: T0, error: null, read: true, ...extra });
const WISHED = new Set(["Lith", "Meso", "Neo", "Axi", "Requiem"]);

/** loadLive over a stood-in api.warframestat.us that answers each part from `parts` (null for the rest). */
async function readWith(parts: Record<string, unknown>): Promise<Live> {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    const name = /\/pc\/([^?]+)/.exec(String(url))?.[1] ?? "";
    return new Response(JSON.stringify(parts[name] ?? null), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    return await loadLive();
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("a read with an empty or missing fissure list lands as not read for fissures, and keeps the list from before", async () => {
  const alerts = [{ id: "a1", expiry: new Date(T0 + 60 * MIN).toISOString() }];
  for (const fissures of [[], null]) {
    const live = await readWith({ fissures, alerts });
    assert.equal(live.fissures, null, `${JSON.stringify(fissures)}: no list from this read`);
    assert.equal(live.fissuresUnread, true);
    assert.equal(live.apiAnswered, true, "the rest of the read came");
    // Merged over the last read: the last list stays, said as from before.
    const before: Live = { fissures: [fissure("f1", "Axi", 30)], resurgence: null, resurgenceExpiry: null };
    const merged = mergeLive(before, live, T0);
    assert.deepEqual(merged.fissures?.map((f) => f.id), ["f1"]);
    assert.equal(merged.fissuresUnread, true);
  }
  const good = await readWith({ fissures: [fissure("f2", "Lith", 30)], alerts });
  assert.deepEqual([good.fissures?.length, good.fissuresUnread], [1, false], "a read with fissures is a read of them");
  assert.equal(mergeLive({ ...good, fissuresUnread: true }, good, T0).fissuresUnread, false, "the next good read clears it");
});

test("with no fissures in the last read, the list shown is never 'none open', and nothing is announced from it", () => {
  // Every fissure kept has closed, or none was kept: on a current read, that was "none open".
  assert.equal(fissuresOutOfDate([], read(), T0 + MIN), false, "a read with fissures, none open: none open (as before)");
  assert.equal(fissuresOutOfDate([], read({ fissuresUnread: true }), T0 + MIN), true, "a read without them: out of date");
  assert.equal(fissuresOutOfDate([fissure("a", "Axi", 30)], read({ fissuresUnread: true }), T0 + MIN), false, "one kept still open: listed");
  assert.equal(fissuresCurrent(read(), T0 + MIN), true);
  assert.equal(fissuresCurrent(read({ fissuresUnread: true }), T0 + MIN), false);
  assert.equal(liveCurrent(read({ fissuresUnread: true }), T0 + MIN), true, "the rest of the read is current");

  // The wishlist: Axi and Lith open; then a read without fissures (the kept list pruned to none);
  // then a good read with the same eras. No baseline from the empty one, so nothing is news.
  let before: Set<string> | null = null;
  const step = (fs: Fissure[], r: WorldRead, now: number) => {
    const out = wishlistNews(before, fs, now, fissuresCurrent(r, now), WISHED);
    before = out.baseline;
    return out.fresh;
  };
  assert.deepEqual(step([fissure("a", "Axi", 60), fissure("b", "Lith", 60)], read(), T0), []);
  assert.deepEqual(step([], read({ at: T0 + 5 * MIN, fissuresUnread: true }), T0 + 5 * MIN), [], "nothing from a read without fissures");
  assert.deepEqual(before && [...before].sort(), ["Axi", "Lith"], "the baseline stays the last list read");
  assert.deepEqual(step([fissure("c", "Axi", 60), fissure("d", "Lith", 60)], read({ at: T0 + 10 * MIN }), T0 + 10 * MIN), [], "the same eras again: no notice");
});

test("Watching with no fissure list at all: why, never 'Reading the worldstate…' after a read landed", () => {
  assert.equal(noFissureListNote({ at: null, error: null, read: false }), "Reading the worldstate…");
  assert.equal(noFissureListNote(read({ fissuresUnread: true })), "The fissures couldn't be read just now.");
  assert.equal(noFissureListNote(read({ error: "api.warframestat.us didn't answer" })), "The worldstate can't be read right now.");
});

test("Home's game-fallback note names what was missing", () => {
  assert.equal(fromGameNote({ apiAnswered: true }), "Fissures read from the game's own worldstate: api.warframestat.us gave none just now.");
  assert.match(fromGameNote({ apiAnswered: false }), /api\.warframestat\.us isn't answering, so Nightwave and the Circuit may be out of date/);
});

test("the price chart's title names the rank it draws, and an empty one says so", () => {
  assert.equal(historyTitle(0), "Unranked copies sold for, last 90 days", "a ranked item asked for with no rank (item details) draws unranked copies");
  assert.equal(historyTitle(5), "Rank 5 sold for, last 90 days");
  assert.equal(historyTitle(null), "Sold for, last 90 days");
  assert.equal(noHistoryLine(false, null), "Nobody has sold one on warframe.market in 90 days.");
  assert.equal(noHistoryLine(true, null), "No price history from warframe.market for the last 90 days.", "a price known, no history: said, not blank");
  assert.equal(noHistoryLine(true, 0), "No price history for unranked copies in the last 90 days.");
  assert.equal(noHistoryLine(true, 3), "No price history for this rank.");
});

test("a kept list with some fissures still open says it is from an earlier read", () => {
  const list = [fissure("a", "Lith", 30), fissure("b", "Meso", 50)];
  // Current: no note.
  assert.equal(keptFissuresNote(list, read(), T0), null);
  // The last read had none: the list shown is older, and says so.
  assert.match(keptFissuresNote(list, read({ fissuresUnread: true }), T0) ?? "", /^Out of date: these are from an earlier read, as the last read had no fissures/);
  // The read failed, or the last one is old, or none since start (a kept read restored).
  assert.match(keptFissuresNote(list, read({ error: "x" }), T0) ?? "", /can't be read right now/);
  assert.match(keptFissuresNote(list, read(), T0 + 11 * MIN) ?? "", /waiting for the next read/);
  assert.match(keptFissuresNote(list, read({ read: false }), T0) ?? "", /waiting for the next read/);
  // All closed: the board's own out-of-date line says it instead; no list: nothing over it.
  assert.equal(keptFissuresNote(list, read({ fissuresUnread: true }), T0 + 60 * MIN), null);
  assert.equal(keptFissuresNote(null, read({ fissuresUnread: true }), T0), null);
});

test("what the last read lacked isn't brought back with the kept worldstate at the next start", () => {
  const live = { fissures: [fissure("a", "Lith", 30)], resurgence: null, resurgenceExpiry: null, fissuresUnread: true, apiAnswered: true, fromGame: true } as unknown as Live;
  const kept = restoreLive({ at: T0, live }, T0 + MIN);
  assert.ok(kept);
  assert.equal(kept!.live.fissures?.length, 1, "the list itself is kept");
  assert.equal(kept!.live.fissuresUnread, undefined);
  assert.equal(kept!.live.apiAnswered, undefined);
  // Nor where it came from: Home says nothing of api.warframestat.us not answering until a read since start.
  assert.equal(kept!.live.fromGame, undefined);
  // Until a read since start, that list is said as from an earlier read.
  assert.match(keptFissuresNote(kept!.live.fissures, { at: kept!.at, error: null, read: false, fissuresUnread: kept!.live.fissuresUnread }, T0 + MIN) ?? "", /waiting for the next read/);
});
