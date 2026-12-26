// The automatic actions on warframe.market besides repricing, in one line each: what the switch
// does on the site. Settings (Trades) and Orders show the same lines, so the two can't drift apart.
// Both are off for a new install and stay off until the player turns them on (backend.ts,
// marketSafetyOf: only an explicit true survives loading).

import { SYNC_READS_NOW } from "./fullModeOff";
import { BAND_WORDS, DRIFT, DRIFT_RULES, GREY_AREA, every } from "./drift";
import { AUTO_LIMITS, AUTO_LIMITS_CONSOLE, CRACK_FLOOR_UNLESS } from "./approved";
import { everyWords } from "./schedule";

/** `autoCheck` (Check automatically): reads on a timer, sends nothing. Orders' and the setup's line. */
export const AUTO_CHECK_LINE =
  "Off unless you turn it on. Read the order books on a timer while MyOrbiter is open, and show what each listing would change to. It sends nothing; turning it off turns Apply automatically off too";

/** Check automatically's line under its switch, on Orders and in the setup: `everyMin` is how often (Orders). */
export const autoCheckShort = (everyMin: number) =>
  `Off unless you turn it on. While MyOrbiter is open it reads the order books ${everyWords(everyMin)} and shows what each listing would change to; it sends nothing.`;

/** Apply automatically's line under its switch, on Orders and in the setup. */
export const autoApplyShort = (console: boolean) =>
  `Off unless you turn it on. It sends new prices on that timer without asking, only past a drift of ${BAND_WORDS}, at most once ${every(DRIFT.cooldownMs)} and ${DRIFT.perDay} times a day per listing; a listing under its own floor (in its row), a relic's crack value${console ? "" : ` (${CRACK_FLOOR_UNLESS})`}, a Prime part's or set's ducats, or Never under is lifted to at least that at once, waiting for neither limit.`;

/** Hide last copies' line under its switch, on Orders and in the setup. */
export const lastCopyShort = (minutes: number) =>
  `Off unless you turn it on. Any private chat that opens in game hides each listing you have one copy of; it comes back after ${minutes} min if a newer inventory read still has it.`;

/** `auto` (Apply automatically): sends new prices by itself on that timer. Orders' and the setup's line. */
export const autoApplyLine = (console: boolean) =>
  `Off unless you turn it on. Also send the new prices to warframe.market on that timer, without asking. ${DRIFT_RULES}. ${console ? AUTO_LIMITS_CONSOLE : AUTO_LIMITS}. ${GREY_AREA}.`;

/** `autoTrades`: a sale read from the game's log closes or lowers the listing it sold from, or closes a sold riven's auction when sure (core/rivenSold.ts). */
export const AUTO_TRADES_LINE =
  "Off unless you turn it on. On: when a trade in game shows you gave items for platinum, MyOrbiter marks the listing it sold from sold on warframe.market (recorded on your profile there) and logs the sale. A riven sold so has its auction closed, only when exactly one of your auctions and its rank fit and nothing else you hold could be it; otherwise nothing is closed and you are told. When just one auction fits, one click closes it; if its rank and the riven's don't agree, or one isn't known, check first which riven it is for.";

/** `autoRep`: +rep is a review on the partner's warframe.market profile, posted as you. */
export const AUTO_REP_LINE =
  "Off unless you turn it on. On: each player you trade with in game gets +rep on warframe.market, a review on their profile with your +rep message, posted as you, once per player. Off: a +rep button shows after each trade instead.";

/** The two lines above, short enough for Orders' automatic panel (the full lines are the switches' tooltips). */
export const AUTO_TRADES_SHORT = "Off unless you turn it on. A sale in game marks its listing sold on warframe.market and logs it; a riven's auction is closed only when sure.";
export const AUTO_REP_SHORT = "Off unless you turn it on. Each partner gets +rep on warframe.market once, posted as you.";

/** `lastCopy.optIn`: listings with one copy hidden on warframe.market when a private chat opens in game. */
export const LAST_COPY_LINE =
  `When a private chat opens in game (with a buyer, a friend, or a seller you whisper), MyOrbiter hides every listing you have one copy of, so a second buyer doesn't message you for one that's already promised. The game's log says who the chat is with, not who wrote first or what about, so that's usually most of your listings. Each comes back after the time below, and only if an inventory read newer than the chat's opening still has the copy; until then it stays hidden. ${SYNC_READS_NOW}, and a listing's Shown switch on Orders shows it at any time, with the checks any listing you show yourself gets. A later chat doesn't make the wait longer, and one you show or hide yourself is left as you set it until the next chat opens.`;
