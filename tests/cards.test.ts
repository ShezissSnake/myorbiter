// A long card grid's window (core/cards.ts): only the rows in and near the screen are drawn, the
// rest keep their room, and what's drawn is the same however far the list has been scrolled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawPlan, listHeight, rowAt, rowHeights, rowsInSight, rowsNear, rowTops, stepToward, wholeRows } from "../src/lib/core/cards";

test("whole rows", () => {
  assert.equal(wholeRows(0, 4), 0);
  assert.equal(wholeRows(1, 4), 4);
  assert.equal(wholeRows(28, 4), 28);
  assert.equal(wholeRows(29, 4), 32);
  // No measured row yet: one card a row.
  assert.equal(wholeRows(29, 0), 29);
  assert.equal(wholeRows(-3, 4), 0);
});

test("row heights: a row measured in full is as tall as its tallest card's row; any other is the guess", () => {
  const seen = new Map([["0", 200], ["1", 240], ["2", 240], ["4", 300]]);
  const key = (i: number) => String(i);
  // 7 cards, 3 a row: rows [0,1,2] measured, [3,4,5] half measured, [6] not.
  assert.deepEqual(rowHeights(7, 3, key, seen, 230), [240, 230, 230]);
  assert.deepEqual(rowHeights(0, 3, key, seen, 230), []);
  // No columns measured yet: one card a row.
  assert.deepEqual(rowHeights(3, 0, key, seen, 230), [200, 240, 240]);
});

test("row tops: each row starts under the one above and its gap; the list's height leaves out the last gap", () => {
  const tops = rowTops([100, 200, 50], 10);
  assert.deepEqual(tops, [0, 110, 320, 380]);
  assert.equal(listHeight(tops, 10), 370);
  assert.equal(listHeight(rowTops([], 10), 10), 0);
});

test("the row a point falls in, its gap counted with it, clamped to the list", () => {
  const tops = rowTops([100, 200, 50], 10);
  assert.equal(rowAt(tops, -50), 0);
  assert.equal(rowAt(tops, 0), 0);
  assert.equal(rowAt(tops, 105), 0);
  assert.equal(rowAt(tops, 110), 1);
  assert.equal(rowAt(tops, 319), 1);
  assert.equal(rowAt(tops, 320), 2);
  assert.equal(rowAt(tops, 9999), 2);
  assert.equal(rowAt([0], 10), 0);
});

// 100 rows of 200 px with a 10 px gap: a row every 210 px; a screen of 800 px.
const tops = rowTops(new Array(100).fill(200), 10);

test("rows in sight: those any part of which is on the screen; none when the list is off it", () => {
  assert.deepEqual(rowsInSight(tops, 0, 800), { from: 0, to: 4 });
  assert.deepEqual(rowsInSight(tops, 2100, 800), { from: 10, to: 14 });
  // The list starts 300 px below the screen's top: its rows from the top to the screen's foot.
  assert.deepEqual(rowsInSight(tops, -300, 800), { from: 0, to: 3 });
  // Wholly below the screen, or wholly above it.
  assert.deepEqual(rowsInSight(tops, -900, 800), { from: 0, to: 0 });
  assert.deepEqual(rowsInSight(tops, 30000, 800), { from: 0, to: 0 });
  assert.deepEqual(rowsInSight(rowTops([], 10), 0, 800), { from: 0, to: 0 });
});

test("rows near: half a screen above the screen and a screen below it, at least one row", () => {
  // At the top: nothing above, down to 1600 px.
  assert.deepEqual(rowsNear(tops, 0, 800), { from: 0, to: 8 });
  // Deep: 400 px above 10 500 and 800 px below its screen.
  assert.deepEqual(rowsNear(tops, 10500, 800), { from: 48, to: 58 });
  // At the end: the last rows only.
  assert.deepEqual(rowsNear(tops, tops[100] - 800, 800), { from: 94, to: 100 });
  // A list far below the screen: its first row, to keep a card for Tab.
  assert.deepEqual(rowsNear(tops, -5000, 800), { from: 0, to: 1 });
  assert.deepEqual(rowsNear(rowTops([], 10), 0, 800), { from: 0, to: 0 });
});

test("the rows near the screen are as many at any depth: what's drawn never grows with the scroll", () => {
  const top = rowsNear(tops, 0, 800);
  for (let y = 0; y < tops[100]; y += 137) {
    const n = rowsNear(tops, y, 800);
    // Half a screen above the screen's rows that the top has nothing of: at most 3 rows more.
    assert.ok(n.to - n.from <= top.to - top.from + 3, `at ${y}: ${n.from}–${n.to}`);
  }
});

test("a step toward the rows wanted: the screen's rows at once, a few rows more a side, never past what's wanted", () => {
  const want = { from: 48, to: 58 };
  const sight = { from: 50, to: 54 };
  // Nothing drawn there yet (a jump): the screen's rows and a step a side.
  assert.deepEqual(stepToward({ from: 0, to: 8 }, want, sight, 2), { from: 48, to: 56 });
  // The next step: what's drawn and wanted, and a step more.
  assert.deepEqual(stepToward({ from: 48, to: 56 }, want, sight, 2), { from: 48, to: 58 });
  // There: it stays.
  assert.deepEqual(stepToward({ from: 48, to: 58 }, want, sight, 2), want);
  // Drawn rows no longer wanted are dropped at once.
  assert.deepEqual(stepToward({ from: 40, to: 60 }, want, sight, 2), want);
});

test("a step keeps what's drawn and the screen's rows as one run, without a hole", () => {
  // Scrolled a little: the drawn rows meet the screen's.
  assert.deepEqual(stepToward({ from: 0, to: 6 }, { from: 0, to: 10 }, { from: 3, to: 7 }, 1), { from: 0, to: 8 });
  // The screen's rows past what's drawn but touching it.
  assert.deepEqual(stepToward({ from: 0, to: 6 }, { from: 2, to: 12 }, { from: 6, to: 10 }, 0), { from: 2, to: 10 });
});

test("a step with no rows on the screen (the list below it, or a hidden page): the first rows wanted, a step's worth", () => {
  assert.deepEqual(stepToward({ from: 0, to: 0 }, { from: 0, to: 8 }, { from: 0, to: 0 }, 3), { from: 0, to: 3 });
  assert.deepEqual(stepToward({ from: 0, to: 3 }, { from: 0, to: 8 }, { from: 0, to: 0 }, 3), { from: 0, to: 6 });
  assert.deepEqual(stepToward({ from: 0, to: 6 }, { from: 0, to: 8 }, { from: 0, to: 0 }, 3), { from: 0, to: 8 });
});

test("stepping from the top to the end and back draws as many rows at the end as at the top", () => {
  let drawn = { from: 0, to: 0 };
  const settle = (y: number) => {
    for (let i = 0; i < 50; i++) drawn = stepToward(drawn, rowsNear(tops, y, 800), rowsInSight(tops, y, 800), 2);
    return drawn.to - drawn.from;
  };
  const atTop = settle(0);
  for (let y = 0; y < tops[100]; y += 600) settle(y);
  const atEnd = settle(tops[100] - 800);
  assert.ok(atEnd <= atTop, `${atEnd} rows at the end, ${atTop} at the top`);
  assert.equal(settle(0), atTop);
});

test("the draw plan: the runs drawn with the room before each, and the room under the last", () => {
  const t = rowTops([100, 100, 100, 100, 100, 100], 10);
  // One run, rows 2–4: 220 px above, the last row and its gap below.
  assert.deepEqual(drawPlan(t, [{ from: 2, to: 4 }], 10), { runs: [{ from: 2, to: 4, skip: 220 }], under: 220 });
  // The window and a row kept elsewhere: the room between them is the rows skipped.
  assert.deepEqual(drawPlan(t, [{ from: 4, to: 6 }, { from: 0, to: 1 }], 10), {
    runs: [
      { from: 0, to: 1, skip: 0 },
      { from: 4, to: 6, skip: 330 },
    ],
    under: 0,
  });
  // Runs that meet or overlap are one.
  assert.deepEqual(drawPlan(t, [{ from: 1, to: 3 }, { from: 3, to: 4 }, { from: 2, to: 3 }], 10).runs, [{ from: 1, to: 4, skip: 110 }]);
  // Nothing drawn: all the room is under; empty and out-of-range runs are left out.
  assert.deepEqual(drawPlan(t, [{ from: 3, to: 3 }, { from: 9, to: 12 }], 10), { runs: [], under: 650 });
});

test("the draw plan's room and rows add up to the whole list, however it is split", () => {
  const heights = [120, 90, 300, 150, 150, 80, 200, 210];
  const gap = 12;
  const t = rowTops(heights, gap);
  for (const spans of [[{ from: 0, to: 8 }], [{ from: 3, to: 5 }], [{ from: 6, to: 8 }, { from: 0, to: 1 }], [{ from: 2, to: 3 }, { from: 5, to: 6 }]]) {
    const { runs, under } = drawPlan(t, spans, gap);
    // The grid lays a run's rows with a gap between them, and a gap between runs.
    let h = 0;
    runs.forEach((r, i) => {
      h += r.skip + (i ? gap : 0);
      for (let row = r.from; row < r.to; row++) h += heights[row] + (row > r.from ? gap : 0);
    });
    assert.equal(h + under, listHeight(t, gap), JSON.stringify(spans));
  }
});
