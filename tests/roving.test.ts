// A grid of cards is one Tab stop; the arrow keys move between its cards.
import { test } from "node:test";
import assert from "node:assert/strict";

const { arrowTarget, columnsOf, rovingKey } = await import("../src/lib/ui/roving");

test("the columns are the cards sharing the first one's row", () => {
  assert.equal(columnsOf([0, 0, 0, 200, 200, 200, 400]), 3);
  assert.equal(columnsOf([0, 0.4, 200]), 2, "a fraction of a pixel is the same row");
  assert.equal(columnsOf([0, 200, 400]), 1, "one column");
  assert.equal(columnsOf([]), 1);
});

test("Left and Right step one card, carrying over between rows, and stop at the ends", () => {
  assert.equal(arrowTarget("ArrowRight", 2, 7, 3), 3);
  assert.equal(arrowTarget("ArrowLeft", 3, 7, 3), 2);
  assert.equal(arrowTarget("ArrowLeft", 0, 7, 3), null);
  assert.equal(arrowTarget("ArrowRight", 6, 7, 3), null);
});

test("Up and Down keep to the column; below a short last row, the last card", () => {
  assert.equal(arrowTarget("ArrowDown", 1, 8, 3), 4);
  assert.equal(arrowTarget("ArrowUp", 4, 8, 3), 1);
  assert.equal(arrowTarget("ArrowUp", 1, 8, 3), null, "the top row");
  // Eight cards in three columns: the last row has two. Down from the third column has no card
  // under it, so it goes to the last one; from the second, the card under it is the last.
  assert.equal(arrowTarget("ArrowDown", 5, 8, 3), 7);
  assert.equal(arrowTarget("ArrowDown", 4, 8, 3), 7);
  assert.equal(arrowTarget("ArrowDown", 7, 8, 3), null, "the last row");
});

test("Home and End go to the first and the last card; other keys go nowhere", () => {
  assert.equal(arrowTarget("Home", 4, 8, 3), 0);
  assert.equal(arrowTarget("End", 4, 8, 3), 7);
  assert.equal(arrowTarget("Home", 0, 8, 3), null);
  assert.equal(arrowTarget("Enter", 4, 8, 3), null);
  assert.equal(arrowTarget("a", 4, 8, 3), null);
  assert.equal(arrowTarget("ArrowRight", 0, 0, 3), null, "no cards");
});

function grid(n: number, cols: number) {
  const focused: number[] = [];
  const items = Array.from({ length: n }, (_, i) => ({ focus: () => void focused.push(i), getBoundingClientRect: () => ({ top: Math.floor(i / cols) * 200 }) }));
  return { items, focused };
}
const press = (key: string, target: unknown, extra: Record<string, boolean> = {}) => {
  const e = { key, target, preventDefault() { this.prevented = true; }, prevented: false, ...extra };
  return e;
};

test("an arrow key on a card focuses the neighbour and is kept from scrolling the page", () => {
  const { items, focused } = grid(8, 3);
  const e = press("ArrowRight", items[0]);
  assert.equal(rovingKey(e, items), true);
  assert.deepEqual(focused, [1]);
  assert.equal(e.prevented, true);
  const down = press("ArrowDown", items[1]);
  rovingKey(down, items);
  assert.deepEqual(focused, [1, 4]);
});

test("a key from something inside a card (its star, a field), or with a modifier, is left alone", () => {
  const { items, focused } = grid(8, 3);
  const inner = press("ArrowRight", { notACard: true });
  assert.equal(rovingKey(inner, items), false);
  assert.equal(inner.prevented, false);
  const shifted = press("ArrowRight", items[0], { shiftKey: true });
  assert.equal(rovingKey(shifted, items), false);
  assert.deepEqual(focused, []);
});

test("Enter and Space aren't taken: the card opens itself on them", () => {
  const { items, focused } = grid(4, 2);
  for (const k of ["Enter", " "]) {
    const e = press(k, items[0]);
    assert.equal(rovingKey(e, items), false);
    assert.equal(e.prevented, false);
  }
  assert.deepEqual(focused, []);
});

// A list drawn in part (Browse.svelte): 100 cards in rows of 4, only cards 40–59 drawn.
function partGrid() {
  const focused: number[] = [];
  const drawnNow = new Set(Array.from({ length: 20 }, (_, i) => 40 + i));
  const card = (i: number) => ({ i, focus: () => void focused.push(i), getBoundingClientRect: () => ({ top: 0 }) });
  const items = [...drawnNow].map(card);
  const asked: number[] = [];
  const place = {
    of: (it: { i: number }) => it.i,
    count: () => 100,
    columns: () => 4,
    // The card at a place: drawn first if it isn't.
    at: (i: number) => {
      asked.push(i);
      drawnNow.add(i);
      return card(i);
    },
  };
  return { items, focused, place, asked };
}

test("a list drawn in part: the arrow keys go by the whole list, the card past the drawn ones drawn and focused", () => {
  const { items, focused, place, asked } = partGrid();
  // Down from the last drawn row (card 57) to card 61, not drawn yet.
  const down = press("ArrowDown", items[17]);
  assert.equal(rovingKey(down, items, place), true);
  assert.equal(down.prevented, true);
  assert.deepEqual(asked, [61]);
  assert.deepEqual(focused, [61]);
  // Up from the first drawn row (card 41) to card 37.
  rovingKey(press("ArrowUp", items[1]), items, place);
  assert.deepEqual(focused, [61, 37]);
  // Home and End: the list's first and last cards, whichever are drawn.
  rovingKey(press("Home", items[5]), items, place);
  rovingKey(press("End", items[5]), items, place);
  assert.deepEqual(focused, [61, 37, 0, 99]);
  // Left from the list's first drawn card carries over to the row above.
  rovingKey(press("ArrowLeft", items[0]), items, place);
  assert.deepEqual(focused, [61, 37, 0, 99, 39]);
});

test("a list drawn in part: a key from inside a card, or with a modifier, is still left alone", () => {
  const { items, focused, place, asked } = partGrid();
  assert.equal(rovingKey(press("ArrowDown", { notACard: true }), items, place), false);
  assert.equal(rovingKey(press("ArrowDown", items[0], { altKey: true }), items, place), false);
  assert.equal(rovingKey(press("Enter", items[0]), items, place), false);
  assert.deepEqual(focused, []);
  assert.deepEqual(asked, []);
});
