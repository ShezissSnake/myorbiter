// The setup (SetupWizard.svelte): four steps a new install's first start goes through, each one
// skippable, and the whole run again from Settings. It holds no settings of its own: every step
// shows the setting Settings or Orders already has, with that setting's own words, and changes it
// only by the player's click there. Values in and words out; the dialog does the rest.
//
// 1. Game access: the first start's question (FirstRun.svelte) when it is asked, else Full mode's
//    own button with its warning (FullMode.svelte), or why TennoScope doesn't run here.
// 2. warframe.market: the same sign-in as Orders', now or Later (Later is the default).
// 3. Automatic actions: each off, as for every new install, with its line from Orders; with no
//    sign-in and none on, one line on where they are later.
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

/**
 * Step 2's sign-in, as the step finds it: signed in; a sign-in on its way (the email and password,
 * or the token, already sent: it isn't stopped by going on); one kept from before that
 * warframe.market hasn't answered for yet (MyOrbiter keeps trying with it, marketStore
 * `retryIfDisconnected`); the keyring not read yet (a sign-in kept there is used at start); or none.
 */
export type SignInState = "none" | "looking" | "sending" | "kept" | "signedIn";
export function signInState(o: { known: boolean; linked: boolean; kept: boolean; sending: boolean }): SignInState {
  if (o.linked) return "signedIn";
  if (o.sending) return "sending";
  if (o.kept) return "kept";
  return o.known ? "none" : "looking";
}

/**
 * Step 2's tooltips, Later's (or Next's) and Use defaults', by the sign-in's state. Only with no
 * sign-in at all do they say MyOrbiter sends none (TennoScope can keep a sign-in of its own).
 * MyOrbiter still reads the item list and prices from warframe.market without an account, so the
 * line is about the account, not every request.
 */
export function marketTitles(s: SignInState): { next: string; defaults: string } {
  switch (s) {
    case "none":
      return { next: "Sign in later, on Orders: MyOrbiter sends no email, password or token to warframe.market", defaults: "Sign in later and go on: MyOrbiter sends no email, password or token to warframe.market" };
    case "looking":
      return { next: "Go on without signing in here: a sign-in kept from before, if the keyring holds one, is still used with warframe.market, as at every start", defaults: "Go on without signing in here: a sign-in kept from before, if the keyring holds one, is still used with warframe.market" };
    case "sending":
      return { next: "Go on: the sign-in is already sent to warframe.market and finishes by itself; Orders says how it went", defaults: "Go on: the sign-in already sent to warframe.market finishes by itself (Orders says how it went)" };
    case "kept":
      return { next: "Go on with the sign-in kept from before: MyOrbiter keeps trying warframe.market with it, as at every start; Orders says how it stands", defaults: "Go on with the sign-in kept from before: MyOrbiter keeps trying warframe.market with it (Orders says how it stands)" };
    case "signedIn":
      return { next: "Keep this step as it is and go on: you stay signed in to warframe.market", defaults: "Go on signed in as you are: Use defaults doesn't sign you out of warframe.market" };
  }
}

/**
 * Use defaults' tooltip on each step: what it does there, in a line. `noTennoScope`: a console or
 * macOS, where step 1 has no Full mode and step 4 no "Start TennoScope with MyOrbiter". Step 2's
 * follows the sign-in's state in the dialog (`marketTitles`); this is its word with none.
 * `absent`: the copy inside MyOrbiter is known missing (core/tsMissing.ts `copyAbsent`), so Full
 * mode is greyed out and TennoScope starts only once it is found.
 */
export function defaultsTitle(step: WizardStep, noTennoScope: boolean, absent = false): string {
  switch (step) {
    case "access":
      if (!noTennoScope && absent) return "Leave Full mode as it is and go on (it is off for a new install, and it can't be changed until TennoScope is found)";
      return noTennoScope ? "Nothing to set on this step: go on" : "Leave Full mode as it is and go on (it is off for a new install; it changes only by its own button, beside its warning)";
    case "market":
      return marketTitles("none").defaults;
    case "auto":
      return "Every automatic action off, as for a new install, and go on";
    case "basics":
      if (!noTennoScope && absent) return "Keep these as they are and finish: TennoScope starts with MyOrbiter once it is found, notifications pop up unless you turned them off, and the update channel stays as it is";
      return noTennoScope
        ? "Keep these as they are and finish: notifications pop up unless you turned them off, and the update channel stays as it is"
        : "Keep these as they are and finish: TennoScope starts with MyOrbiter and notifications pop up unless you turned them off, and the update channel stays as it is";
  }
}

/** The basics' defaults, as a new install has them (for the test, and the step's words). */
export const basicsDefaults = () => ({ launch: defaultSettings().tennoscope.launch, toasts: defaultNotifyOptions().toasts, desktop: defaultNotifyOptions().desktop });

/** Step 4's line under Start TennoScope with MyOrbiter: Settings, TennoScope says the same. */
export const LAUNCH_LINE = "In the background, with no window of its own, and closed again when you close MyOrbiter. A TennoScope you start yourself is left alone.";

/** What warframe.market is, for a player who has never seen it: said where MyOrbiter signs in to it (step 2, and Orders). */
export const MARKET_LINE = "warframe.market is the players' trading site: what people buy and sell for platinum is listed there and traded in the game. An account is free.";

/** Where an account is made: the site itself, as Orders linked it already. */
export const MARKET_SITE = "https://warframe.market/";

/** Step 2's line: what an account is for, and that the rest works without one. */
export const ACCOUNT_LINE = "An account is needed only to list, reprice, import your sales and go online on warframe.market. Prices, the reward screen, fissures and every other page work without one.";

/** Each automatic switch by its name on Orders and in Settings, Trades (as core/gettingIn.ts SWITCH_LABEL). */
export const AUTO_LABEL: Record<AutoKey, { orders: string; settings: string }> = {
  autoCheck: { orders: "Check automatically", settings: "Check my prices on a timer (Check automatically)" },
  auto: { orders: "Apply automatically", settings: "Change my prices on warframe.market by itself (Apply automatically)" },
  autoTrades: { orders: "Mark sales sold from the game", settings: "Mark sales sold from the game" },
  autoRep: { orders: "Give +rep by itself", settings: "Give +rep by itself after a trade" },
  lastCopy: { orders: "Hide last copies when a private chat opens", settings: "Hide last copies when a private chat opens" },
};

/**
 * What Use defaults on `step` would switch off in `m` that the player is told of: the automatic
 * actions on now, in Orders' order, of those this platform shows (a console's Orders and Settings
 * show two). Use defaults still switches the hidden ones off too (`useDefaults`).
 */
export function switchedOffBy(step: WizardStep, m: Pick<MarketSettings, "platform" | "auto" | "autoCheck" | "autoTrades" | "autoRep" | "lastCopy">): AutoKey[] {
  const d = defaultsFor(step);
  return autoKeys(m.platform !== "pc").filter((k) => d[k] === false && autoOn(m, k));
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

/**
 * The setup's own line on step 4 after Use defaults on a run again (`defaultsNotice`'s body), while
 * every switch it names is still off: one turned on again since (Back to step 3) takes it away.
 */
export function offSaid(off: AutoKey[], m: Pick<MarketSettings, "auto" | "autoCheck" | "autoTrades" | "autoRep" | "lastCopy">): string | null {
  return off.every((k) => !autoOn(m, k)) ? (defaultsNotice(off)?.body ?? null) : null;
}

/**
 * Whether step 3 offers its switches: every one acts with the warframe.market sign-in, so with none
 * (`signInState`) and nothing on, `AUTO_LATER_LINE` stands in their place. One that is on and
 * shown on this platform keeps them there, to be seen and switched off.
 */
export function autoOffered(s: SignInState, m: Pick<MarketSettings, "platform" | "auto" | "autoCheck" | "autoTrades" | "autoRep" | "lastCopy">): boolean {
  return s !== "none" || autoKeys(m.platform !== "pc").some((k) => autoOn(m, k));
}

/** Step 3 with no sign-in and nothing on. */
export const AUTO_LATER_LINE = "Once you're signed in to warframe.market, MyOrbiter can act there by itself, such as keeping your prices in line. Every such action is off until you turn it on, on Orders or in Settings, Trades.";

/**
 * Step 3's intro: Check automatically only reads the order books (it changes nothing, as its own
 * line says); the others act on warframe.market as the player. A console shows two of them.
 * `held`: the saved settings weren't read at this start, so Apply automatically only checks too.
 */
export const autoIntro = (console: boolean, held = false) =>
  console
    ? `These run by themselves while MyOrbiter is open. Check automatically only reads the order books and changes nothing; Apply automatically ${held ? "only checks prices at this start" : "changes your prices on warframe.market"}. Both are off for a new install and stay off until you turn them on: here, on Orders or in Settings, Trades.`
    : `These run by themselves while MyOrbiter is open. Check automatically only reads the order books and changes nothing; the others act on warframe.market as you${held ? ", except Apply automatically, which only checks prices at this start" : ""}. Every one is off for a new install and stays off until you turn it on: here, on Orders or in Settings, Trades.`;

/**
 * Step 3's line on a first start: the setup page's Finish later switches three of these off again
 * (core/gettingIn.ts `leaveSetup`). Named by its heading, "Getting set up" (App.svelte): a new
 * player hasn't seen it yet, as it waits behind the setup or doesn't show at all.
 */
export const FINISH_LATER_LINE = "If MyOrbiter shows its Getting set up page (TennoScope's steps) after this setup, that page's Finish later (or Esc) switches Apply automatically, Mark sales sold from the game and Give +rep by itself off again, and says so: turn them on afterwards on Orders or in Settings, Trades.";
