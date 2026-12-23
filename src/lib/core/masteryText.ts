// Words for the Mastery page that depend on how sure a figure is, kept apart so they can be tested.

/** A row's mastery points as the list shows them: with a "≈" where they are an estimate. */
export function pointsText(r: { points: number; estimated?: boolean }): string {
  return `${r.estimated ? "≈ " : ""}${r.points.toLocaleString("en")}`;
}

/** What hovering a row's points says. */
export function pointsTitle(r: { estimated?: boolean }): string {
  return r.estimated ? "An estimate: the item catalog doesn't list it yet, so its mastery points go by its kind (a frame or companion 6,000, a weapon 3,000), and a Necramech or a Kuva, Tenet or Coda weapon gives more" : "Mastery points at max rank";
}
