// Home's Needs you row: the order of its cards, and which of them are out of sight.

/** Things to put right first, then gear still needed, then rare rewards: the end of the row is what may be out of sight. */
export const needsOrder = <T>(row: { problems: T[]; needed: T[]; rare: T[] }): T[] => [...row.problems, ...row.needed, ...row.rare];

/** A card's place in the row. */
export interface Box {
  left: number;
  width: number;
}

// Sizes on screen can be a fraction of a pixel out.
const SLACK = 1;

/** How many cards aren't wholly in view, before and after what is. */
export function outOfSight(boxes: Box[], scroll: number, view: number): { before: number; after: number } {
  return {
    before: boxes.filter((b) => b.left < scroll - SLACK).length,
    after: boxes.filter((b) => b.left >= scroll - SLACK && b.left + b.width > scroll + view + SLACK).length,
  };
}

/** Where to scroll to for the next cards (1) or the ones before (-1). */
export function turnTo(boxes: Box[], scroll: number, view: number, dir: 1 | -1): number {
  const next = dir > 0 ? boxes.find((b) => b.left + b.width > scroll + view + SLACK) : boxes.find((b) => b.left >= scroll - view - SLACK);
  return next ? next.left : scroll;
}
