// Words for the Mastery page that depend on how sure a figure is, kept apart so they can be tested.

/** A row's mastery points as the list shows them: with a "≈" where they are an estimate. */
export function pointsText(r: { points: number; estimated?: boolean }): string {
  return `${r.estimated ? "≈ " : ""}${r.points.toLocaleString("en")}`;
}

/** What hovering a row's points says. */
export function pointsTitle(r: { estimated?: boolean }): string {
  return r.estimated ? "An estimate, worked out from the item's name and kind rather than the game's own figure, so it may be off" : "Mastery points at max rank";
}
