// Current fissure when TennoScope's reading of the cards isn't there: which state the page is in,
// what it says over the list of possible rewards, and finding a card's name in that list.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { afterLine, findRewards, fissureStage, headLines, notReadWhy, poolGaps, screenUp } from "../src/lib/core/rewardPage";
import type { Fissure, MissionState } from "../src/lib/core/types";

const T0 = 1_790_000_000;
const NOW = (T0 + 1000) * 1000;
const state = (x: Partial<MissionState>): MissionState => ({
  path: "/home/user/EE.log", session: "s", mission: "Mot (Void)", relics: [], last_relics: [], reward_screen_open: false, rewards_given: [],
  last_event: 990, session_start: T0, history: [], ...x,
});

test("the page's state follows the log: before, on and after the reward screen", () => {
  assert.equal(fissureStage(null, false, NOW), "none");
  assert.equal(fissureStage(state({}), false, NOW), "none");
  assert.equal(fissureStage(state({ relics: ["a"] }), false, NOW), "running");
  assert.equal(fissureStage(state({ relics: ["a"], reward_screen_open: true }), false, NOW), "unread");
  assert.equal(fissureStage(state({ relics: ["a"], reward_screen_open: true }), true, NOW), "cards");
  // The screen closed: the log moves the round's relics aside.
  assert.equal(fissureStage(state({ last_relics: ["a"] }), false, NOW), "last");
  // TennoScope's reading outlives the screen by a little: the cards stay while it does.
  assert.equal(fissureStage(state({ last_relics: ["a"] }), true, NOW), "cards");
});

test("a reward screen the log never closed is over once the log has been silent for long", () => {
  const open = state({ relics: ["a"], reward_screen_open: true });
  assert.equal(fissureStage(open, false, NOW + 60 * 60_000), "last", "the game closed on it an hour ago");
  // Without the log's clock there is no telling how old it is: open is what the log last said.
  assert.equal(fissureStage({ ...open, session_start: null }, false, NOW + 60 * 60_000), "unread");
});

test("without the log's clock, the round lasts while its fissure is open", () => {
  const f = { id: "1", node: "Mot (Void)", expiry: new Date(NOW + 60_000).toISOString() } as Fissure;
  const ms = state({ relics: ["a"], session_start: null });
  assert.equal(fissureStage(ms, false, NOW, [f]), "running");
  assert.equal(fissureStage(ms, false, NOW + 120_000, [f]), "last");
});

test("why the cards weren't read, as far as it is known", () => {
  const w = { relics: 4, tennoscopeRunning: true, trouble: null, fullscreen: false };
  assert.match(notReadWhy(w), /^TennoScope hasn't read this screen/);
  assert.match(notReadWhy({ ...w, tennoscopeRunning: false }), /TennoScope isn't running/);
  assert.equal(notReadWhy({ ...w, trouble: "The card file can't be read." }), "The card file can't be read.");
  assert.match(notReadWhy({ ...w, fullscreen: true }), /exclusive fullscreen.*Borderless/);
  // The log names a relic once however many brought it: one relic is a solo run, or a squad on the same one.
  const one = notReadWhy({ ...w, relics: 1 });
  assert.match(one, /On your own/);
  assert.match(one, /same relic/);
  // A squad on the same relic still has cards nobody read: the reason follows.
  assert.match(one, /TennoScope hasn't read this screen/);
  assert.match(notReadWhy({ ...w, relics: 1, tennoscopeRunning: false }), /^The log names one relic.*TennoScope isn't running/);
  assert.match(notReadWhy({ ...w, relics: 1, fullscreen: true }), /^The log names one relic.*exclusive fullscreen/);
});

test("with the reward screen open, the line under the title names the mission, cards read or not", () => {
  const line = (ms: MissionState, cards: boolean, live = false) => {
    const stage = fissureStage(ms, cards, NOW);
    return headLines({ mission: ms.mission, live, stage, screenUp: screenUp(ms, stage), relics: ms.relics.length || ms.last_relics.length });
  };
  const mission = { brief: "Mot (Void)", blurb: "Mot (Void)" };
  // The log named no relics for this round, so the fissure doesn't count as live.
  const unnamed = state({ reward_screen_open: true });
  assert.deepEqual(line(unnamed, true), mission);
  assert.deepEqual(line({ ...unnamed, last_relics: ["a"] }, true), mission);
  assert.deepEqual(line(unnamed, false), mission);
  // The log's clock is unknown, and no open fissure matches the mission.
  assert.deepEqual(line(state({ relics: ["a"], reward_screen_open: true, session_start: null }), true), mission);
  // No mission named either: cards to choose from are never "not in a fissure".
  assert.equal(line({ ...unnamed, mission: null }, true).brief, "The squad's relics and rewards.");
  // The other states keep their words.
  assert.deepEqual(line(state({ relics: ["a"] }), false, true), mission);
  assert.match(line(state({ last_relics: ["a"] }), false).brief, /^The round is over/);
  assert.equal(line(state({ last_relics: ["a"] }), true).brief, "The squad's relics and rewards.");
  assert.equal(line(state({}), false).brief, "Not in a fissure right now.");
});

test("what the list of possible rewards leaves out is said", () => {
  const all = { listed: 23, relics: 4, unknown: 0, lastRound: false };
  assert.equal(poolGaps(all), null);
  assert.match(poolGaps({ ...all, unknown: 1 })!, /^1 of the squad's 4 relics isn't in TennoScope's relic data: its rewards are missing here\.$/);
  assert.match(poolGaps({ ...all, unknown: 2 })!, /^2 of the squad's 4 relics aren't in .*: their rewards are missing here\.$/);
  // The screen opened with no relic named for this round: the list is the round before's.
  assert.match(poolGaps({ ...all, lastRound: true })!, /named no relics for this round.*round before/);
  assert.match(poolGaps({ listed: 0, relics: 0, unknown: 0, lastRound: false })!, /named no relics.*can't be listed/);
  assert.match(poolGaps({ listed: 0, relics: 2, unknown: 2, lastRound: false })!, /can't be listed/);
});

test("a search finds a card by any of its words, and keeps its place in the whole order", () => {
  const rows = ["Dual Zoren Prime Blade", "Vadarya Prime Blueprint", "2X Forma Blueprint", "Lex Prime Barrel", "Silva & Aegis Prime Hilt"].map((name) => ({ name }));
  const got = (q: string) => findRewards(rows, q).map((x) => [x.place, x.row.name]);
  assert.equal(findRewards(rows, "").length, 5);
  assert.equal(findRewards(rows, "   ").length, 5);
  assert.deepEqual(got("lex"), [[4, "Lex Prime Barrel"]]);
  assert.deepEqual(got("BARREL lex"), [[4, "Lex Prime Barrel"]]);
  assert.deepEqual(got("blueprint"), [[2, "Vadarya Prime Blueprint"], [3, "2X Forma Blueprint"]]);
  assert.deepEqual(got("silva and aegis"), [[5, "Silva & Aegis Prime Hilt"]]);
  assert.deepEqual(got("silva & aegis"), [[5, "Silva & Aegis Prime Hilt"]]);
  assert.deepEqual(got("nikana"), []);
});

test("after the round, the page names what your relic gave, never a card as taken", () => {
  assert.equal(afterLine("Lex Prime Barrel"), "Your relic gave Lex Prime Barrel. The log doesn't say which card was taken.");
  assert.equal(afterLine(null), null);
});

// ------------------------------------------------------------------ the page's order

const page = readFileSync(new URL("../src/lib/tabs/InMission.svelte", import.meta.url), "utf8");
const markup = page.slice(page.indexOf('<div class="page">'), page.indexOf("<style>"));

test("unread, the list comes first on the page, whole, with its search", () => {
  assert.match(markup, /hero=\{stage === "unread" \? unread : stage === "last" \? after : screen\}/);
  const unread = page.slice(page.indexOf("{#snippet unread()}"), page.indexOf("{/snippet}", page.indexOf("{#snippet unread()}")));
  assert.ok(unread.indexOf('class="lead"') < unread.indexOf("poolTable(found"), "the sentence, then the list");
  assert.match(unread, /type="search"/);
  assert.doesNotMatch(unread, /TOP|showAll/, "every possible reward, not the first few");
});

test("the page takes its line under the title from headLines", () => {
  assert.match(markup, /brief=\{head\.brief\}\s+blurb=\{head\.blurb\}/);
});

test("the session's worth is what your relics gave, never called rewards you took", () => {
  assert.doesNotMatch(page, /rewards you (took|got)/);
  assert.doesNotMatch(page, /log says you got/, "nor on your own relic's tooltip");
  assert.match(markup, /note=\{`What your relics gave · /);
});

test("the Guide tells of the list when the cards weren't read, and of the page after the round", () => {
  const guide = readFileSync(new URL("../src/lib/tabs/Guide.svelte", import.meta.url), "utf8");
  const entry = guide.split("\n").find((l) => l.includes('["mission", "Current fissure", "once a void fissure loads')) ?? "";
  assert.match(entry, /Cards not read\? Every possible reward comes first instead, best pick on top, with a search/);
  assert.match(entry, /Once the round is over, the fissures open now come first/);
  assert.match(entry, /what your own relic gave \(the log doesn't say which card was taken\)/);
  assert.doesNotMatch(entry, /solo runs show one card/, "one relic in the log can be a squad on the same relic");
});

test("after the round, the title says it was the last one and the open fissures lead", () => {
  assert.match(markup, /stage === "last" \? "Last fissure round" : "Current fissure"/);
  const after = page.slice(page.indexOf("{#snippet after()}"), page.indexOf("{/snippet}", page.indexOf("{#snippet after()}")));
  assert.match(after, /<FissureBoard /);
  assert.match(markup, /aria-expanded=\{showPool\}/, "the possible rewards are folded");
});

test("after the round, the board is told how old the fissure list is, as Home's is", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  const tag = app.split("\n").find((l) => l.includes("{#snippet pMission()}")) ?? "";
  assert.match(tag, /worldRead=\{\{ at: liveAt, error: liveError, read: liveRead, fissuresUnread: live\.fissuresUnread \}\}/);
  const after = page.slice(page.indexOf("{#snippet after()}"), page.indexOf("{/snippet}", page.indexOf("{#snippet after()}")));
  assert.match(after, /<FissureBoard \{fissures\} read=\{worldRead\} /);
});

test("the fissure board, not told how old its list is, says none known rather than none open", () => {
  const board = readFileSync(new URL("../src/lib/ui/FissureBoard.svelte", import.meta.url), "utf8");
  assert.match(board, /\$\{read \? "" : "known to be "\}open right now/);
});
