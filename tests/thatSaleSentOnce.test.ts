// "That sale" and a quit before warframe.market answers: the copies are recorded as maybe sent
// before the request goes, so the next start reads the listing before it sends any of them again.
// Nothing reaches warframe.market: `close` and `read` are stand-ins, the trades made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markTradeSale, pendingAtStart, soldQuestion, tradeSaleAsk, tradeSaleLine, type SoldListing } from "../src/lib/core/soldMarks";
import { salesOf } from "../src/lib/core/saleLog";
import { soldFailure } from "../src/lib/core/soldOut";
import type { Sale } from "../src/lib/backend";

const T = 1_792_500_000_000;
const MIN = 60_000;
const A: SoldListing = { id: "la", name: "Example Alpha", rank: null, subtype: null };
const B: SoldListing = { ...A, id: "lb" };
const REFUSED = "warframe.market rejected the request: 403 Forbidden";
const TIMED_OUT = "warframe.market is unreachable: operation timed out";
/** A trade's sale of `count` copies logged at T, not marked: `listing` refused it, or null when none was a sure match. */
const refused = (listing: string | null, count = 1): Sale => ({ at: T, item: "Example Alpha", rank: null, quantity: count, platinum: 20, trade: "s|1", unmarked: { listing, count, at: T } });

/** One run of MyOrbiter: the sales it holds and what warframe.market lists. */
function run(site: Record<string, number>, sales: Sale[], now: number) {
  const r = {
    sales,
    steps: [] as string[],
    words: { working: "", done: "" },
    /** "That sale" on `l`; `answer`: "ok", a failure's words, or null for no answer at all. `takes`: warframe.market made the change. */
    that(l: SoldListing, asked: number, answer: string | null, takes = answer === "ok") {
      return markTradeSale(l, asked, r.words, {
        sales: () => r.sales,
        setSales: (s) => (r.sales = s),
        out: new Set(),
        now: () => now,
        read: async () => void r.steps.push("read"),
        orders: () => Object.entries(site).filter(([, quantity]) => quantity > 0).map(([id, quantity]) => ({ id, quantity })),
        unclear: (why) => soldFailure(why) === "unclear",
        close: (n, failed) => {
          r.steps.push(`close ${l.id} ${n}`);
          if (takes) site[l.id] -= n;
          if (answer === null) return new Promise(() => {});
          if (answer !== "ok") failed(answer);
          return Promise.resolve(answer === "ok" ? { quantity: n } : null);
        },
      });
    },
  };
  return r;
}
/** The next start, from the sales as the settings hold them at the quit. */
const restart = (site: Record<string, number>, sales: Sale[], now: number) => {
  const kept = salesOf(JSON.parse(JSON.stringify(sales)));
  return run(site, pendingAtStart(kept, now)?.sales ?? kept, now);
};

for (const [what, listing] of [["the listing that refused it", "la"], ["a listing picked for it, none a sure match", null]] as const) {
  test(`quit before the answer, warframe.market took it (${what}): after a restart "that sale" reads first and sends nothing`, async () => {
    const site = { la: 3 };
    const one = run(site, [refused(listing)], T + MIN);
    void one.that(A, 1, null, true);
    assert.deepEqual(one.steps, ["close la 1"]);
    const two = restart(site, one.sales, T + 2 * MIN);
    assert.equal(soldQuestion(A, two.sales, [], T + 2 * MIN)?.unmarked?.unclear, true, "the question says it may have gone through");
    await two.that(A, 1, "ok");
    assert.deepEqual(two.steps, ["read"]);
    assert.equal(site.la, 2, "one copy sold, one taken off");
    assert.deepEqual([two.sales[0].lowered?.count, two.sales[0].unmarked], [1, undefined]);
    assert.match(two.words.done, /shows 1 gone already/);
  });

  test(`quit before the answer, warframe.market didn't take it (${what}): after a restart it is read, then sent once`, async () => {
    const site = { la: 3 };
    const one = run(site, [refused(listing)], T + MIN);
    void one.that(A, 1, null);
    const two = restart(site, one.sales, T + 2 * MIN);
    await two.that(A, 1, "ok");
    assert.deepEqual(two.steps, ["read", "close la 1"]);
    assert.equal(site.la, 2);
  });

  test(`no clear answer, the window still open (${what}): Try again reads first too`, async () => {
    const site = { la: 3 };
    const one = run(site, [refused(listing)], T + MIN);
    await assert.rejects(one.that(A, 1, TIMED_OUT, true));
    await one.that(A, 1, "ok");
    assert.deepEqual(one.steps, ["close la 1", "read"]);
    assert.equal(site.la, 2);
  });

  test(`refused (${what}): the trade's sale is as it was, and Try again sends at once`, async () => {
    const site = { la: 3 };
    const one = run(site, [refused(listing)], T + MIN);
    await assert.rejects(one.that(A, 1, REFUSED));
    assert.deepEqual(one.sales, [refused(listing)]);
    await one.that(A, 1, "ok");
    assert.deepEqual(one.steps, ["close la 1", "close la 1"]);
  });
}

test("part of a trade's copies marked: the rest wait as plainly not marked", async () => {
  const site = { la: 2, lb: 5 };
  const one = run(site, [refused(null, 3)], T + MIN);
  await one.that(A, 2, "ok");
  assert.deepEqual(one.sales[0].unmarked, { listing: null, count: 1, at: T });
  await one.that(B, 1, "ok");
  assert.deepEqual(one.steps, ["close la 2", "close lb 1"]);
});

test("maybe sent from one listing: \"that sale\" on another sends nothing and says so", async () => {
  const site = { la: 3, lb: 5 };
  const one = run(site, [refused(null)], T + MIN);
  void one.that(A, 1, null, true);
  const two = restart(site, one.sales, T + 2 * MIN);
  const asked = soldQuestion(B, two.sales, [], T + 2 * MIN)?.unmarked;
  assert.deepEqual([asked?.count, asked?.elsewhere], [1, ["la"]], "Sold on the other listing still asks, and names the one it may be marked on");
  assert.equal(soldQuestion(A, two.sales, [], T + 2 * MIN)?.unmarked?.elsewhere, undefined);
  const listed = [{ ...A, platinum: 20, quantity: 2 }, { ...B, platinum: 25, quantity: 5 }];
  const ask = (l: SoldListing, at = T + 2 * MIN, ls = listed, out = new Set<string>()) => tradeSaleAsk(l, 25, ls, two.sales, at, out);
  // Yes is off, and the words say where it can be settled: only while that listing is there to settle it.
  assert.deepEqual([ask(B).sends, ask(B).waits], [false, false]);
  assert.match(ask(B).words, /nothing is sent from here\. Sold on that listing \(2 at 20p\) can settle it/);
  const alone = ask(B, T + 2 * MIN, listed.slice(1));
  assert.equal(alone.sends, false);
  assert.match(alone.words, /Check your listings on warframe\.market\.$/);
  assert.doesNotMatch(alone.words, /settle/);
  assert.equal(ask(A).sends, true, "on the listing it went to, Yes reads it");
  assert.match(ask(A).words, /Yes reads this listing again first/);
  assert.match(ask(B, T + 2 * MIN, listed, new Set(["s|1"])).words, /marking it sold right now/);
  assert.equal(ask(B, T + 2 * MIN, listed, new Set(["s|1"])).sends, false);
  // Its ten minutes over while the question is open: off, and not said to wait.
  assert.deepEqual([ask(A, T + 10 * MIN).sends, ask(A, T + 10 * MIN).waits], [false, false]);
  assert.match(ask(A, T + 10 * MIN).words, /the ten minutes to ask are over/);
  await assert.rejects(two.that(B, 1, "ok"), /another listing/);
  assert.ok(!two.steps.some((s) => s.startsWith("close")));
  assert.equal(site.lb, 5);
  // The listing it went to settles it.
  await two.that(A, 1, "ok");
  assert.equal(soldQuestion(B, two.sales, [], T + 2 * MIN), null, "nothing waits any more");
  assert.deepEqual(site, { la: 2, lb: 5 });
});

test("a mark with no measure of its own listing: Yes is off, as it would send nothing", async () => {
  const one = run({ la: 3 }, [{ ...refused("la"), unmarked: { listing: "la", count: 1, at: T, unclear: { from: 0, at: T } } }], T + MIN);
  const ask = tradeSaleAsk(A, 20, [{ ...A, platinum: 20, quantity: 3 }], one.sales, T + MIN);
  assert.equal(ask.sends, false);
  assert.match(ask.words, /Check its count on warframe\.market/);
  await assert.rejects(one.that(A, 1, "ok"));
  assert.deepEqual(one.steps, ["read"]);
});

test("copies found gone are laid to an earlier marking, whichever it was: the trade's own or a \"that sale\"", () => {
  assert.equal(tradeSaleLine(0, 1, 1), "warframe.market shows 1 gone already: an earlier marking most likely went through, so nothing was sent.");
  assert.equal(tradeSaleLine(2, 3, 1), "warframe.market shows 1 gone already: an earlier marking most likely went through. Sold 2 more.");
});

test("a damaged mark on a sale that knows no listing is never read as plainly not marked: nothing is sent", async () => {
  for (const unclear of [{}, { from: 3, at: T }, { from: 3, at: T, listing: 7 }, "x"]) {
    const site = { la: 3 };
    const one = restart(site, [{ ...refused(null), unmarked: { listing: null, count: 1, at: T, unclear } } as unknown as Sale], T + MIN);
    await assert.rejects(one.that(A, 1, "ok"), /nothing sent/);
    assert.deepEqual(one.steps, []);
  }
});
