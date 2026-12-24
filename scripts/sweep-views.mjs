// What a walk of the sweep (scripts/ui-sweep.mjs) has to open: every page, by its name in the
// sidebar, and every view a page offers behind a tab or a view switch, by the name the sweep gives
// it. Each walk, at every window size and with the keyboard, is held against these lists, so one
// that finds fewer fails and names what it didn't open.
//
// Without them a walk could only count what it found. A page's code is fetched when the page is
// first opened, and on a busy computer the page can still say "Loading…" when the sweep looks: it
// has no tabs then, so its views were neither opened nor missed and the walk passed. A run of one
// window size meets this most, as its only walk is the one the demo server compiles every page for;
// in a run of all sizes the later walks find the pages compiled.
//
// A page, tab or view added to the app or renamed is changed here too: the sweep fails on one it
// opens that isn't listed.

/** Every page in the sidebar, with its views behind a tab or a switch. */
export const PAGE_VIEWS = {
  Home: [],
  "Current fissure": [],
  Relics: ["Relics: Table"],
  Planner: ["Planner: Make radiant"],
  Mastery: ["Mastery: Buy with plat", "Mastery: Adversary weapons", "Mastery: Table"],
  Foundry: ["Foundry: Table"],
  Modular: [],
  Builds: [],
  Wishlist: [],
  Inventory: ["Inventory: Table"],
  "Prime parts": ["Prime parts: Table"],
  Sets: ["Sets: Almost complete", "Sets: Almost complete: Table", "Sets: Saving up", "Sets: Saving up: Table", "Sets: Table"],
  Mods: ["Mods: Table"],
  Arcanes: ["Arcanes: Sell or dissolve", "Arcanes: Sell or dissolve: Table", "Arcanes: All arcanes", "Arcanes: All arcanes: Table", "Arcanes: Table"],
  Rivens: ["Rivens: Table"],
  Orders: [],
  "Sell spares": [],
  "Browse market": ["Browse market: Table"],
  Sales: [],
  Stats: [],
};

/** The panels opened over a page, with their views. */
export const PANEL_VIEWS = { Settings: ["Settings: Notifications"] };

/** The pages' names, in the sidebar's order. */
export const PAGES = Object.keys(PAGE_VIEWS);
/** Every view behind a tab or a switch, by its name. */
export const VIEWS = [...Object.values(PAGE_VIEWS), ...Object.values(PANEL_VIEWS)].flat();

/**
 * Holds one walk against the lists: `pages` and `views` are the names it opened, `missed` the ones
 * it already said it couldn't. `lost` are the listed ones it neither opened nor named, `unlisted`
 * the ones it opened that no list has, and `line` its count for the summary.
 */
export function walkCheck({ pages, views, missed }) {
  const page = new Set(pages);
  const view = new Set(views);
  const told = new Set(missed);
  const pagesOpened = PAGES.filter((n) => page.has(n)).length;
  const viewsOpened = VIEWS.filter((n) => view.has(n)).length;
  return {
    lost: [...PAGES.filter((n) => !page.has(n)), ...VIEWS.filter((n) => !view.has(n))].filter((n) => !told.has(n)),
    unlisted: [...[...page].filter((n) => !PAGES.includes(n)), ...[...view].filter((n) => !VIEWS.includes(n))],
    line: `${pagesOpened} of ${PAGES.length} pages, ${viewsOpened} of ${VIEWS.length} views behind a tab or switch`,
  };
}
