// Why a page that shows what the player holds has nothing true to show, and the one step that
// fixes it. Pages built on the inventory (Mastery, Foundry, Wishlist, Arcanes, Prime parts, Mods,
// Sets, Sell spares, Relics, Inventory, Planner) would otherwise show an empty collection as if it
// were the player's: 0 mastered, every part missing, pack advice from nothing held.
//
// One rule, values in and words out. The page draws the words and one button (ui/EmptyNote.svelte);
// what a button does is the app's (nextStep.svelte.ts): `tennoscope` only opens the TennoScope
// panel, never turns Full mode on, since Full mode's warning stays beside its switch.

/** The pages that can stand empty for want of an inventory. */
export type EmptyPage = "mastery" | "foundry" | "wishlist" | "arcanes" | "parts" | "mods" | "sets" | "spares" | "relics" | "inventory" | "planner";

/**
 * The one next step, named, not done: `tennoscope` opens the TennoScope panel (where Full mode,
 * starting TennoScope and its faults are), `sync` asks for a read as the Sync button does.
 */
export type EmptyStep = "tennoscope" | "sync";

/** Where reading the inventory stands: plain values the app and the page already hold. */
export type ReadState = {
  /** No inventory was ever read (`noInventoryRead`, core/listGuard.ts). */
  nothingRead: boolean;
  /** No item list at all: TennoScope has written no data yet, so even the catalog is empty. */
  noItems: boolean;
  /**
   * TennoScope's Full mode report (`mkt.fullMode`): null with no report (not running, its copy
   * inside MyOrbiter missing, or a build that doesn't report). The panel tells those apart
   * (core/readerFault.ts, core/tsMissing.ts), so the rule only sends the player there.
   */
  fullMode: boolean | null;
  /** Why there's no TennoScope here: a console player, or macOS. Null on a PC. */
  without: "console" | "mac" | null;
  /**
   * TennoScope's reads are failing (a `readerFault`, core/readerFault.ts: no bridge, no sign-in
   * found, a failed step, its copy missing): Sync would fail the same way, so the panel, which
   * says why, is the step.
   */
  failing: boolean;
  /**
   * MyOrbiter is starting TennoScope and it hasn't reported yet, within the time a start and its
   * first report may take (core/firstStart.ts `LIMITS.start`, core/readerFault.ts
   * `REPORT_GRACE_MS`), or the first start's question is still open. With no report then, it isn't
   * known yet whether it reads the inventory: the page waits rather than say it isn't running.
   * Never with Start TennoScope with MyOrbiter off. Left out: false.
   */
  starting?: boolean;
};

/** The page's reason and its one step (null: no button, nothing the player can do here). */
export type EmptyWhy = { words: string; step: EmptyStep | null };

/** Each page's first half: what isn't known there. */
export const EMPTY_LEAD: Record<EmptyPage, string> = {
  mastery: "What you've mastered and what you own isn't known yet, so nothing here is counted as yours",
  foundry: "Which parts you hold isn't known yet, so none is counted as in hand",
  wishlist: "Which parts you hold isn't known yet, so every part of what you starred counts as missing",
  arcanes: "Which arcanes you hold isn't known yet, so there's no advice on which packs to open",
  parts: "No prime parts yet",
  mods: "No mods yet",
  sets: "No sets yet",
  spares: "Nothing to list yet: what you can spare isn't known",
  relics: "No relics yet",
  inventory: "Nothing in your inventory yet",
  planner: "No relics to plan with yet",
};

/** The labels of the steps' buttons. */
export const STEP_LABEL: Record<EmptyStep, string> = { tennoscope: "Open the TennoScope panel", sync: "Sync now" };

/** While TennoScope is being started and hasn't reported: no button, since there is nothing to do yet. */
export const STARTING = "TennoScope is starting and hasn't said yet whether it reads your inventory: this note changes by itself in a moment.";

/** The second half: why, from where reading stands. */
function reason(s: ReadState): EmptyWhy {
  if (s.without === "console") return { words: "TennoScope only reads Warframe on a PC, so your inventory isn't read on a console.", step: null };
  if (s.without === "mac") return { words: "TennoScope, which reads your inventory from the game, doesn't run on macOS.", step: null };
  // An inventory read, but no item list to show it with (a failing catalog is a fault too, said so).
  if (!s.nothingRead) return { words: "TennoScope's item data isn't there, so what you hold can't be shown: the TennoScope panel says why.", step: "tennoscope" };
  if (s.failing) return { words: "TennoScope can't read your inventory right now: the TennoScope panel says why, and what to do.", step: "tennoscope" };
  const data = s.noItems ? "TennoScope hasn't written its data yet. " : "";
  if (s.fullMode === false) return { words: `${data}Full mode is off, so TennoScope doesn't read your inventory: it's turned on in the TennoScope panel, beside what it means for your account.`, step: "tennoscope" };
  if (s.fullMode === null && s.starting) return { words: `${data}${STARTING}`, step: null };
  if (s.fullMode === null) return { words: `${data}TennoScope isn't running, or hasn't said whether it reads your inventory: the TennoScope panel says why, and what to do.`, step: "tennoscope" };
  return { words: `${data}TennoScope, in Full mode, hasn't read your inventory yet: start Warframe, then Sync.`, step: "sync" };
}

/**
 * Why `page` has nothing true to show, and its one step; null once an inventory was read and there
 * is item data, when the page shows what it holds (and its own empty text, if any, is true).
 */
export function emptyWhy(page: EmptyPage, s: ReadState): EmptyWhy | null {
  if (!s.nothingRead && !s.noItems) return null;
  const r = reason(s);
  return { words: `${EMPTY_LEAD[page]}. ${r.words}`, step: r.step };
}

/** A list's own empty text under a page's note, which already says why: no second copy of the reason. */
export const SEE_ABOVE = "Nothing to show here yet: why, and what to do, is said above.";
