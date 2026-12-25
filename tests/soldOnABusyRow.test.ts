// A listing row's own work on Orders (rowWork.svelte.ts): one action at a time per row, its words
// and its Try again belonging to the action that runs; a Sold whose Undo time ends while the row
// works on something else is sent once that ends (soldWait.svelte.ts, the row's hook), never
// dropped; while a Sold waits out its Undo, the row's other actions aren't offered; Try again
// after a failed Sold sends the copies left as it is pressed.
import { settle } from "./support/runes";
import { test } from "node:test";
import assert from "node:assert/strict";
import { copiesLeftToSend } from "../src/lib/core/soldMarks";

const { RowWork, soldOnRow } = await import("../src/lib/rowWork.svelte");
const { SoldWaits } = await import("../src/lib/soldWait.svelte");

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits until `ok()` holds, looking every few ms: a slow machine makes it take longer, never fail. */
async function eventually(ok: () => boolean, what: string, ms = 15_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`still not so after ${ms} ms: ${what}`);
    await later(5);
  }
}
/** A change warframe.market answers when the test says: `end(true)` took it, `end(false)` refused it. */
function held() {
  let end!: (ok: boolean) => void;
  const p = new Promise<boolean>((r) => (end = r));
  return { p, end };
}
const SAVE = { working: "Saving…", done: "Saved", fail: "Couldn't save" };
const SHOW = { working: "Hiding…", done: "Hidden", fail: "Couldn't hide it" };

test("an action pressed while its row works is ignored and changes neither the row's words nor its Try again", async () => {
  const rows = new RowWork(() => "Example refusal");
  const save = held();
  let saves = 0;
  let shows = 0;
  const saving = rows.act("a", SAVE, () => (saves++, save.p));
  assert.equal(rows.busy("a"), true);
  // Shown pressed while Save works: nothing runs, and the row still speaks of the Save.
  assert.equal(await rows.act("a", SHOW, async () => void shows++), false);
  assert.equal(shows, 0);
  assert.deepEqual({ ...rows.words.a }, SAVE);
  // The Save fails: its own words, its own reason; Try again saves again and doesn't hide.
  save.end(false);
  assert.equal(await saving, false);
  const j = rows.jobs.get("a");
  assert.equal(j.state, "failed");
  assert.equal(rows.words.a.fail, "Couldn't save");
  assert.equal(j.error, "Example refusal");
  rows.retryOf.a();
  await settle();
  assert.equal(saves, 2, "Try again repeats the Save");
  assert.equal(shows, 0, "and nothing else");
});

test("while a Sold waits out its Undo, the row's other actions aren't offered: nothing runs, nothing is said", async () => {
  const waits = { a: 1 } as Record<string, number>;
  const rows = new RowWork(() => "Example refusal", undefined, (id) => !!waits[id]);
  let runs = 0;
  assert.equal(await rows.act("a", SAVE, async () => void runs++), false);
  assert.equal(runs, 0);
  assert.equal(rows.words.a, undefined, "no words for an action that never ran");
  assert.equal(rows.jobs.get("a").state, "idle");
  assert.equal(rows.free("a"), false);
  // Another row is free; and once the Sold is undone or sent, this one is too.
  assert.equal(rows.free("b"), true);
  delete waits.a;
  assert.equal(rows.free("a"), true);
  assert.equal(await rows.act("a", SAVE, async () => void runs++), true);
  assert.equal(runs, 1);
});

/** Orders' Sold, as its row sends it: SoldWaits, the row's hook, soldOnRow. `answer` stands in for warframe.market. */
function soldRow(rows: InstanceType<typeof RowWork>, listings: { id: string; quantity: number }[], answer: (n: number) => Promise<boolean>, ms = 20) {
  const sent: number[] = [];
  const waits = new SoldWaits(
    (id, n, from) => {
      const at = from ?? 0;
      const left = () => copiesLeftToSend(listings, id, n, at);
      const first = left();
      if (first < 1) return;
      return soldOnRow(rows, id, first, left, true, async (count, recount) => {
        const m = recount ? recount() : count;
        if (m < 1) return null;
        sent.push(m);
        if (!(await answer(m))) throw new Error("Example refusal");
      });
    },
    ms,
    undefined,
    (id) => (rows.busy(id) ? rows.whenFree(id) : null),
  );
  return { waits, sent };
}

test("a Sold whose wait ends while its row saves is sent once, after the Save, with its own words", async () => {
  const rows = new RowWork(() => "Example refusal");
  const listings = [{ id: "a", quantity: 3 }];
  const { waits, sent } = soldRow(rows, listings, async () => true);
  const save = held();
  const saving = rows.act("a", SAVE, () => save.p);
  waits.hold("a", 2, 3);
  await later(80);
  assert.deepEqual(sent, [], "not sent while the row works on the Save");
  const queuedThen = { ...waits.queued };
  save.end(true);
  assert.equal(await saving, true);
  // The Save's own "done" shows first, for a turn; then the Sold runs and ends.
  await eventually(() => sent.length === 1 && rows.jobs.get("a").state === "done", "the Sold through");
  assert.deepEqual(sent, [2], "sent once, after the Save");
  assert.equal(rows.jobs.get("a").note, "Sold 2");
  assert.deepEqual(queuedThen, { a: 2 }, "meanwhile the row said the Sold would go");
  assert.deepEqual(waits.queued, {});
});

test("a Sold queued behind a Save that fails still goes, and Try again then sends the Sold, not the Save", async () => {
  const rows = new RowWork(() => "Example refusal");
  const listings = [{ id: "a", quantity: 1 }];
  let tries = 0;
  const { waits, sent } = soldRow(rows, listings, async () => ++tries > 1);
  const save = held();
  let saves = 0;
  void rows.act("a", SAVE, () => (saves++, save.p));
  waits.hold("a", 1, 1);
  await later(80);
  assert.deepEqual(sent, []);
  save.end(false);
  await eventually(() => rows.jobs.get("a").state === "failed" && sent.length === 1, "the Sold tried and refused");
  assert.equal(rows.words.a.fail, "Couldn't mark sold", "the Sold's own failure, in the Sold's words");
  rows.retryOf.a();
  await eventually(() => rows.jobs.get("a").state === "done", "Try again through");
  assert.deepEqual(sent, [1, 1], "Try again sent the Sold again");
  assert.equal(saves, 1, "and never the Save");
});

test("Try again after a failed Sold sends the copies left as it is pressed: one a trade marked after the failure isn't marked again", async () => {
  const rows = new RowWork(() => "Example refusal");
  // A Sold of two, clicked with two listed; the first try is refused, and warframe.market's store
  // puts the copies back (marketStore › sold).
  const listings = [{ id: "a", quantity: 2 }];
  let tries = 0;
  const { waits, sent } = soldRow(rows, listings, async () => ++tries > 1);
  waits.hold("a", 2, 2);
  await eventually(() => rows.jobs.get("a").state === "failed", "the first try refused");
  assert.deepEqual(sent, [2]);
  // Then a trade from the game marks one of them.
  listings[0].quantity = 1;
  rows.retryOf.a();
  await eventually(() => rows.jobs.get("a").state === "done", "Try again through");
  assert.deepEqual(sent, [2, 1], "Try again sends one");
  assert.equal(rows.jobs.get("a").note, "Sold 1");
});

test("Try again after a failed Sold whose copies a trade has all marked since sends nothing, and the row goes back", async () => {
  const rows = new RowWork(() => "Example refusal");
  const listings = [{ id: "a", quantity: 2 }];
  const { waits, sent } = soldRow(rows, listings, async () => false);
  waits.hold("a", 2, 2);
  await eventually(() => rows.jobs.get("a").state === "failed", "the first try refused");
  listings[0].quantity = 0;
  rows.retryOf.a();
  await settle();
  assert.deepEqual(sent, [2], "nothing more sent");
  assert.equal(rows.jobs.get("a").state, "idle", "the row goes back, nothing to tell");
});
