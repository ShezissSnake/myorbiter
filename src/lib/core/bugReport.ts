// A bug report, made in the app and sent by the player. MyOrbiter never posts it itself: there's no
// token and no network write. Open on GitHub puts the report's text on the clipboard (the sections
// of the issue form, .github/ISSUE_TEMPLATE/bug_report.yml) and opens the form with only the app's
// version and the system filled in, in its Build and system line: nothing of the report is in the page's address, so github.com
// gets it only when the player pastes it there, adds a title and presses Submit new issue.
// Copy report puts it on the clipboard as Markdown, to send another way.
//
// What goes in is the player's own words (what happened, how to make it happen, what they
// expected) and, if they leave "Include technical details" on, a plain-text block they can read in
// full first: the version, the system, the page, TennoScope's state and the log's last lines.
// Everything is cleaned on the way in (core/untrusted.ts: no hidden characters, no HTML comments)
// and redacted (core/redact.ts: no sign-ins, addresses, ids, players' names, this computer's user
// name where MyOrbiter knows it, or folder names in the paths it recognises). The technical block
// goes in a `text` code block no line of it can close, so GitHub shows it as text, never as
// Markdown or HTML.

import { homeNamesIn, MARKS, redact, type RedactOptions } from "./redact";
import { cleanBlock, cleanLine, cutChars, stripHidden, stripHtmlComments } from "./untrusted";

/** The repository's new-issue page. Its host and path are in the opener's allowed sites (core/links.ts). */
export const NEW_ISSUE = "https://github.com/ShezissSnake/myorbiter/issues/new";
/** The issue form (its file name). Its fields' ids, in the form's order; the form also has a
 *  Screenshots box (`FORM_ONLY`), the reporter's own: the app attaches no picture. `build` is the
 *  field its page opens with the version and system in. */
export const TEMPLATE = "bug_report.yml";
export const FIELDS = { what: "what", expected: "expected", steps: "steps", build: "build", details: "details" } as const;
export const FORM_ONLY = { screenshots: "screenshots" } as const;
/** The form's field labels, which the text put on the clipboard uses as its headings: the form and
 *  this list must agree (tests/bugReport.test.ts). */
export const SECTIONS = { what: "What happened", expected: "What you expected", steps: "Steps to reproduce", build: "Build and system", details: "Technical details" } as const;
/** How many of the log's last lines a report offers. */
export const LOG_LINES = 50;
/** The most each field keeps. */
export const MAX = { title: 90, what: 4000, steps: 4000, expected: 2000, logLine: 400 } as const;

export interface ReportInput {
  what: string;
  steps: string;
  expected: string;
}

/** The technical details, as gathered when the dialog opens. */
export interface ReportDetails {
  version: string;
  /** The commit it was built from, and its date. */
  commit: string;
  buildDate: string;
  /** Stable, Beta or Experimental; null where this build doesn't know (no in-app updates yet). */
  channel: string | null;
  os: string;
  arch: string;
  /** The page open behind the dialog. */
  page: string;
  /** "connected", "running, not reporting", "not running", "not used here". */
  tennoscope: string;
  /** "on", "off" or "unknown". */
  fullMode: string;
  /** MyOrbiter's log, last lines (already redacted once by applog.rs). */
  log: string[];
}

/** The report as it will be sent: every field cleaned and redacted. */
export interface Report {
  title: string;
  what: string;
  steps: string;
  expected: string;
  /** Null when technical details are left out. */
  details: ReportDetails | null;
}

/** What applog.rs writes after a line it cut at its limit (its CUT_MARK): the line's end may be the
 *  first part of a name, an id or an address. */
export const CUT_MARK = " [cut]";
/** The most of a text's end that a value cut there can leave: longer than any e-mail address, name
 *  or id, with the words after a name that tell it for one ("… whispered you"). */
const CUT_LEFT = 256;
/** How many characters a text box takes: more than the `max` the report keeps, so that what the
 *  box's own limit cut in two lies in the end `cleanUserText` leaves out. */
export const boxLength = (max: number) => max + 2 * CUT_LEFT;

/** `s`, already hidden, without the end a cut made before the hiding may have left private: its last
 *  `CUT_LEFT` characters, or what follows the first mark in them (a mark is nothing cut in two). A
 *  mark glued to text before it goes too, with that text back to the last space (`CUT_LEFT`
 *  characters at most): it may be the first part of an address the cut kept from being known for
 *  one, with this computer's user name hidden inside it ("orren.[user]@exam").
 *  Taken off after the hiding, which read all there was: leaving words out before it would only move
 *  the cut, into a name with spaces for one. */
function withoutCutEnd(s: string): string {
  const from = Math.max(0, s.length - CUT_LEFT);
  const marks = MARKS.map((m) => ({ at: s.indexOf(m, Math.max(0, from - m.length + 1)), length: m.length })).filter((m) => m.at >= 0);
  if (!marks.length) return s.slice(0, from);
  const first = marks.reduce((a, b) => (b.at < a.at ? b : a));
  const glued = /\S*$/.exec(s.slice(Math.max(0, first.at - CUT_LEFT), first.at))![0].length;
  return s.slice(0, glued ? first.at - glued : first.at + first.length);
}

/** A cleaned text with nothing private in it, then cut to `max` characters. In that order: a name,
 *  an id or an address cut in two loses the shape its rule looks for, and its first part would stay.
 *  `wasCut`: the text came cut already. */
function hiddenThenCut(s: string, max: number, names: RedactOptions, wasCut = false): string {
  const hidden = redact(s, names);
  return cutChars(wasCut ? withoutCutEnd(hidden) : hidden, max).trimEnd();
}

/** The player's text, cleaned: no hidden characters, no HTML comments, nothing private, capped. One
 *  long enough that its box may have cut it (`boxLength`) is read as cut. */
export function cleanUserText(s: string, max: number, names: RedactOptions = {}): string {
  // Hidden characters first: one inside "<!--" would otherwise hide a comment from the check.
  const c = cleanBlock(stripHtmlComments(stripHidden(s ?? "")), Infinity);
  return c ? hiddenThenCut(c, max, names, (s ?? "").length > max + CUT_LEFT) : "";
}

/** Text that goes inside a code block: a run of backticks can't close it. */
const inert = (s: string) => s.replace(/`{3,}/g, (m) => "'".repeat(m.length));

/** The details, cleaned and redacted line by line. */
export function cleanDetails(d: ReportDetails, names: RedactOptions = {}): ReportDetails {
  const line = (v: string, max = 80) => {
    const whole = cleanLine(v, Infinity) ?? "";
    const wasCut = whole.endsWith(CUT_MARK);
    return inert(hiddenThenCut(wasCut ? whole.slice(0, -CUT_MARK.length) : whole, max, names, wasCut));
  };
  return {
    version: line(d.version, 40) || "unknown",
    commit: line(d.commit, 40) || "unknown",
    buildDate: line(d.buildDate, 20),
    channel: d.channel ? line(d.channel, 30) || null : null,
    os: line(d.os, 30) || "unknown",
    arch: line(d.arch, 30),
    page: line(d.page, 40) || "unknown",
    tennoscope: line(d.tennoscope, 40) || "unknown",
    fullMode: line(d.fullMode, 20) || "unknown",
    log: d.log.slice(-LOG_LINES).map((l) => line(l, MAX.logLine)).filter(Boolean),
  };
}

/** The names to hide in one report: `names`, and as this computer's user name, the home folder's
 *  name in any line of it that writes one (`homeNamesIn`), so every field hides what one shows.
 *  Read from the lines whole, before any is cut to its length. */
export function namesOfReport(input: ReportInput, details: ReportDetails | null, names: RedactOptions = {}): RedactOptions {
  const lines = [input.what, input.steps, input.expected, ...(details?.log ?? [])].map((s) => stripHidden(s ?? ""));
  return { ...names, user: [...(names.user ?? []), ...homeNamesIn(lines)] };
}

/** The whole report, cleaned and redacted. `include`: whether the technical details go in. */
export function buildReport(input: ReportInput, details: ReportDetails | null, known: RedactOptions = {}): Report {
  const names = namesOfReport(input, details, known);
  const what = cleanUserText(input.what, MAX.what, names);
  const first = (cleanLine(what.split("\n")[0] ?? "", MAX.title) ?? "").replace(/[.:;,\s]+$/, "");
  return {
    title: first || "Bug report",
    what,
    steps: cleanUserText(input.steps, MAX.steps, names),
    expected: cleanUserText(input.expected, MAX.expected, names),
    details: details ? cleanDetails(details, names) : null,
  };
}

/** The "Build and system" line: the app's version and the system, nothing more. The address and the
 *  report's section both use it. */
export function buildLine(version: string, os: string, arch: string): string {
  return `MyOrbiter ${version} on ${[os, arch].filter(Boolean).join(" ")}`;
}

/** The technical block, as plain text. */
export function detailsText(d: ReportDetails): string {
  const lines = [
    `MyOrbiter ${d.version} (${d.commit}${d.buildDate ? `, ${d.buildDate}` : ""})`,
    `Channel: ${d.channel ?? "not known in this build"}`,
    `System: ${[d.os, d.arch].filter(Boolean).join(" ")}`,
    `Page: ${d.page}`,
    `TennoScope: ${d.tennoscope}`,
    `Full mode: ${d.fullMode}`,
    "",
  ];
  if (!d.log.length) lines.push("Log: no lines (MyOrbiter's log is only kept by the desktop app).");
  else {
    lines.push(`Log, last ${d.log.length} line${d.log.length === 1 ? "" : "s"} (sign-ins, addresses, ids, players' names, this computer's user name where known and folder names in recognised paths hidden):`);
    lines.push(...d.log);
  }
  return lines.join("\n");
}

/** The longest run of backticks in some text. */
const longestTicks = (s: string) => Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));

/** The report's sections in Markdown, as the form has them, in its order: the player's words, the
 *  build line (`build`: "" when the details are left out), then the details (`details`: their text,
 *  "" when left out) in a text code block. */
function sections(what: string, expected: string, steps: string, build: string, details: string): string[] {
  const out = [`### ${SECTIONS.what}`, "", what || "_(not filled in)_"];
  if (expected) out.push("", `### ${SECTIONS.expected}`, "", expected);
  if (steps) out.push("", `### ${SECTIONS.steps}`, "", steps);
  if (build) out.push("", `### ${SECTIONS.build}`, "", build);
  if (details) {
    const fence = "`".repeat(Math.max(3, longestTicks(details) + 1));
    out.push("", `### ${SECTIONS.details}`, "", `${fence}text`, details, fence);
  }
  out.push("", "_Made with MyOrbiter's Report a bug._");
  return out;
}

/** The page Open on GitHub opens: the issue form with only the app's version and the system in
 *  its Build and system line (what the app itself is, not what the player wrote). Nothing else is
 *  in its address: no channel, page, account or log, and nothing of the report; the player pastes
 *  that in there. */
export function newIssuePage(env: { version: string; os: string; arch: string }, names: RedactOptions = {}): string {
  const line = (v: string, max: number) => inert(redact(cleanLine(v, max) ?? "", names));
  const text = buildLine(line(env.version, 40) || "unknown", line(env.os, 30) || "unknown", line(env.arch, 30));
  return `${NEW_ISSUE}?template=${encodeURIComponent(TEMPLATE)}&${FIELDS.build}=${encodeURIComponent(text)}`;
}

/** The report's build line: only when the technical details go in (it is their version and system). */
const buildOf = (r: Report) => (r.details ? buildLine(r.details.version, r.details.os, r.details.arch) : "");

/** What Open on GitHub puts on the clipboard, to paste into the new issue: the form's sections.
 *  The title is typed on GitHub (`Report.title` suggests one). */
export function issueText(r: Report): string {
  return sections(r.what, r.expected, r.steps, buildOf(r), r.details ? detailsText(r.details) : "").join("\n") + "\n";
}

/** The report as Markdown, for Copy report: the title, then the form's sections, the details in a
 *  text code block. */
export function reportMarkdown(r: Report): string {
  return [`## ${r.title}`, "", ...sections(r.what, r.expected, r.steps, buildOf(r), r.details ? detailsText(r.details) : "")].join("\n") + "\n";
}
