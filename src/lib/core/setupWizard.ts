// The setup (SetupWizard.svelte): four steps a new install's first start goes through, each one
// skippable, and the whole run again from Settings. It holds no settings of its own: every step
// shows the setting Settings or Orders already has, with that setting's own words, and changes it
// only by the player's click there. Values in and words out; the dialog does the rest.
//
// 1. Game access: the first start's question (FirstRun.svelte) when it is asked, else Full mode's
//    own button with its warning (FullMode.svelte), or why TennoScope doesn't run here.
// 2. warframe.market: the same sign-in as Orders', now or Later (Later is the default).
// 3. Automatic actions: each off, as for every new install, with its line from Orders.
// 4. Basics: the update channel, how notifications reach you, starting TennoScope with MyOrbiter.

import { defaultMarketSettings, defaultNotifyOptions, defaultSettings, type MarketSettings } from "../backend";

export type WizardStep = "access" | "market" | "auto" | "basics";
export const WIZARD_STEPS: readonly WizardStep[] = ["access", "market", "auto", "basics"];
export const STEP_TITLE: Record<WizardStep, string> = { access: "Game access", market: "warframe.market", auto: "Automatic actions", basics: "Basics" };

/** "Step 2 of 4". */
export const stepWords = (s: WizardStep) => `Step ${WIZARD_STEPS.indexOf(s) + 1} of ${WIZARD_STEPS.length}`;
export const nextOf = (s: WizardStep): WizardStep | null => WIZARD_STEPS[WIZARD_STEPS.indexOf(s) + 1] ?? null;
export const prevOf = (s: WizardStep): WizardStep | null => WIZARD_STEPS[WIZARD_STEPS.indexOf(s) - 1] ?? null;

/**
 * Whether the setup opens by itself at this start: a new install's, until it is gone through or
 * closed (`setupDone`, backend.ts). Never when the settings couldn't be read: what is chosen
 * couldn't be kept, and the install isn't known to be new.
 */
export const setupDue = (o: { setupDone: boolean; unreadable: boolean }) => !o.setupDone && !o.unreadable;

/**
 * Where it opens: at the first start's question when that question is asked this start
 * (FirstRun.svelte is step 1 then, and the rest follows its answer), else at step 1.
 */
export const openAt = (askedFirst: boolean): WizardStep => (askedFirst ? "market" : "access");

/** The automatic actions step 3 shows, in Orders' order; on a console only the two Settings shows there. */
export type AutoKey = "autoCheck" | "auto" | "autoTrades" | "autoRep" | "lastCopy";
export const autoKeys = (console: boolean): AutoKey[] => (console ? ["autoCheck", "auto"] : ["autoCheck", "auto", "autoTrades", "autoRep", "lastCopy"]);

/** What each automatic switch reads in `m`. */
export function autoOn(m: Pick<MarketSettings, "auto" | "autoCheck" | "autoTrades" | "autoRep" | "lastCopy">, k: AutoKey): boolean {
  return k === "lastCopy" ? m.lastCopy.optIn : m[k];
}

/**
 * A switch of step 3 set by the player's click, with the coupling Settings and Orders have: Apply
 * automatically on turns Check automatically on, Check automatically off turns Apply off.
 */
export function setAuto(m: Pick<MarketSettings, "auto" | "autoCheck" | "autoTrades" | "autoRep" | "lastCopy">, k: AutoKey, on: boolean): void {
  if (k === "lastCopy") m.lastCopy.optIn = on;
  else m[k] = on;
  if (k === "auto" && on) m.autoCheck = true;
  if (k === "autoCheck" && !on) m.auto = false;
}

/**
 * Use defaults, per step: what it sets. Only ever toward MyOrbiter's defaults, and only in the safe
 * direction: it switches off what a new install has off, and never switches anything on, signs in
 * or out, changes Full mode, the platform or the update channel. On a first start nothing differs
 * from the defaults yet, so it just goes on.
 *
 * - access: nothing (Full mode changes only by its own button, beside its warning);
 * - market: nothing (Later: no sign-in, and an existing one stays);
 * - auto: every automatic action off, as `defaultMarketSettings` has them;
 * - basics: nothing (starting TennoScope and the notifications are on by default, and the channel
 *   is the install's own: a new install's is settled by its first check, core/updates.ts).
 */
export function defaultsFor(step: WizardStep): { auto?: false; autoCheck?: false; autoTrades?: false; autoRep?: false; lastCopy?: false } {
  if (step !== "auto") return {};
  const d = defaultMarketSettings();
  // The defaults themselves, which are all off: read here so a changed default can't slip by (the test holds them off).
  return { auto: d.auto as false, autoCheck: d.autoCheck as false, autoTrades: d.autoTrades as false, autoRep: d.autoRep as false, lastCopy: d.lastCopy.optIn as false };
}

/** Applies `defaultsFor(step)` to the market settings: switches off only. */
export function useDefaults(step: WizardStep, m: Pick<MarketSettings, "auto" | "autoCheck" | "autoTrades" | "autoRep" | "lastCopy">): void {
  const d = defaultsFor(step);
  for (const k of Object.keys(d) as AutoKey[]) if (d[k] === false) setAuto(m, k, false);
}

/** Use defaults' tooltip on each step: what it does there, in a line. */
export const DEFAULTS_TITLE: Record<WizardStep, string> = {
  access: "Leave Full mode as it is and go on (it is off for a new install; it changes only by its own button, beside its warning)",
  market: "Sign in later and go on: nothing is sent to warframe.market",
  auto: "Every automatic action off, as for a new install, and go on",
  basics: "Keep these as they are and finish: TennoScope starts with MyOrbiter and notifications pop up unless you turned them off, and the update channel stays as it is",
};

/** The basics' defaults, as a new install has them (for the test, and the step's words). */
export const basicsDefaults = () => ({ launch: defaultSettings().tennoscope.launch, toasts: defaultNotifyOptions().toasts, desktop: defaultNotifyOptions().desktop });

/** Step 4's line under Start TennoScope with MyOrbiter: Settings, TennoScope says the same. */
export const LAUNCH_LINE = "In the background, with no window of its own, and closed again when you close MyOrbiter. A TennoScope you start yourself is left alone.";

/** Step 2's line: what an account is for, and that the rest works without one. */
export const ACCOUNT_LINE = "An account is needed only to list, reprice, import your sales and go online on warframe.market. Prices, the reward screen, fissures and every other page work without one.";

/** Each automatic switch by its name on Orders and in Settings, Trades (as core/gettingIn.ts SWITCH_LABEL). */
export const AUTO_LABEL: Record<AutoKey, { orders: string; settings: string }> = {
  autoCheck: { orders: "Check automatically", settings: "Check my prices on a timer (Check automatically)" },
  auto: { orders: "Apply automatically", settings: "Change my prices on warframe.market by itself (Apply automatically)" },
  autoTrades: { orders: "Mark sales sold from the game", settings: "Mark sales sold from the game" },
  autoRep: { orders: "Give +rep by itself", settings: "Give +rep by itself after a trade" },
  lastCopy: { orders: "Hide last copies while someone whispers you", settings: "Hide last copies while someone whispers you" },
};

/** What Use defaults on `step` would switch off in `m`: the automatic actions on now, in Orders' order. */
export function switchedOffBy(step: WizardStep, m: Pick<MarketSettings, "auto" | "autoCheck" | "autoTrades" | "autoRep" | "lastCopy">): AutoKey[] {
  const d = defaultsFor(step);
  return autoKeys(false).filter((k) => d[k] === false && autoOn(m, k));
}

/**
 * What the player is told when Use defaults on a re-run switched automatic actions off that were on
 * (as core/gettingIn.ts `leftSetupNotice` for the setup page): each by name, and where it is turned
 * on again. Null when nothing was on, so nothing is said.
 */
export function defaultsNotice(off: AutoKey[]): { title: string; body: string; line: string } | null {
  if (!off.length) return null;
  const and = (xs: string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const names = off.map((k) => AUTO_LABEL[k].orders);
  const renamed = off.filter((k) => AUTO_LABEL[k].settings !== AUTO_LABEL[k].orders).map((k) => `${AUTO_LABEL[k].orders} is "${AUTO_LABEL[k].settings}"`);
  const one = names.length === 1;
  return {
    title: one ? "Automatic action switched off" : "Automatic actions switched off",
    body: `Use defaults in the setup switched off ${and(names)}. ${one ? "It stays" : "They stay"} off until you turn ${one ? "it" : "them"} on again: on Orders, under the Auto line when you're signed in, or in Settings, Trades${renamed.length ? `, where ${and(renamed)}` : ""}.`,
    line: `setup run again: Use defaults on "${STEP_TITLE.auto}"; switched off: ${names.join(", ")}`,
  };
}

/** Step 3's line on a first start: the setup page's Finish later switches three of these off again (core/gettingIn.ts `leaveSetup`). */
export const FINISH_LATER_LINE = "If the setup page is still up after this, its Finish later (or Esc) switches Apply automatically, Mark sales sold from the game and Give +rep by itself off again, and says so: turn them on afterwards on Orders or in Settings, Trades.";
