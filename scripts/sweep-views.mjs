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

/** Every page, those in the sidebar in its order and then the Guide, with its views behind a tab or a switch. */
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
  Rivens: ["Rivens: Find a riven", "Rivens: Table"],
  Orders: [],
  "Sell spares": [],
  "Browse market": ["Browse market: Table"],
  Sales: [],
  Stats: [],
  // Not a row of the sidebar: opened from Help at its foot.
  Guide: [],
};

/** The pages and views the sweep doesn't open, and why: its summary names them (notSweptLine), so its counts don't read as the whole app. */
export const NOT_SWEPT = [
  ...["New player", "Intermediate", "Veteran", "From other sites"].map((tab) => ({ name: `Builds: ${tab}`, why: "shown once an item is picked" })),
];
/** The summary's line for them, each reason said once. */
export function notSweptLine() {
  const whys = [...new Set(NOT_SWEPT.map((n) => n.why))];
  return `${NOT_SWEPT.length} pages or views not swept: ${whys.map((why) => `${NOT_SWEPT.filter((n) => n.why === why).map((n) => n.name).join(", ")} (${why})`).join(", ")}`;
}

/** The panels opened over a page, with their views. */
export const PANEL_VIEWS = { Settings: ["Settings: Notifications"] };

/** The pages' names, in the order the sweep opens them. */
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

/** The app's minimum window (src-tauri/tauri.conf.json), the Steam Deck, a common laptop, 1080p, 1440p. */
export const SIZES = [
  { w: 900, h: 500 },
  { w: 1280, h: 800 },
  { w: 1366, h: 768 },
  { w: 1920, h: 1080 },
  { w: 2560, h: 1440 },
];

/**
 * The window sizes a run walks, by its arguments: all, the one after `--only`, or with `--coverage`
 * the help check's two. A size that isn't one of them, or none after `--only`, is an error naming
 * them: a run without a size would look at nothing and pass.
 */
export function sizesFor(args) {
  const coverage = args.includes("--coverage");
  const known = SIZES.filter((s) => !coverage || s.w === 1280 || s.w === 1920);
  const i = args.indexOf("--only");
  if (i < 0) return known;
  const only = args[i + 1] ?? "";
  const sizes = known.filter((s) => only === `${s.w}x${s.h}`);
  if (!sizes.length) throw new Error(`not a window size the sweep ${coverage ? "checks with --coverage" : "knows"}: "${only}". Known: ${known.map((s) => `${s.w}x${s.h}`).join(", ")}`);
  return sizes;
}
