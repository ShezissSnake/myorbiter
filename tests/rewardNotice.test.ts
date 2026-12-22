// The "Take …" pop-up on the reward screen: once per screen, however often TennoScope reads it,
// in the words the card itself uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alreadyTold, rewardNotice, theCards } from "../src/lib/core/rewardNotice";
import { SAME_SCREEN_MS } from "../src/lib/core/relicRuns";
import { writeRetry, RETRIES } from "../src/lib/core/writeRetry";
import { scoreCards, type PickCard } from "../src/lib/core/pick";
import { buildModel } from "../src/lib/core/model";

const AT = 1_792_700_000_000;
const SCREEN = ["Rhino Prime Systems Blueprint", "Forma Blueprint", "Boar Prime Stock", "Lex Prime Receiver"];

test("a screen read again under a new time is the screen already told: no second pop-up or Discord message", () => {
  const told = { at: AT, cards: SCREEN };
  assert.equal(alreadyTold(null, AT, SCREEN), false, "nothing told yet");
  assert.equal(alreadyTold(told, AT, SCREEN), true, "the same reading again (its prices came in)");
  assert.equal(alreadyTold(told, AT + 4_000, SCREEN), true, "read again 4 s later");
  assert.equal(alreadyTold(told, AT + 4_000, [...SCREEN].reverse()), true, "in another order");
  assert.equal(alreadyTold(told, AT + 4_000, SCREEN.slice(0, 3)), true, "a card fewer (one read badly)");
  assert.equal(alreadyTold({ at: AT, cards: SCREEN.slice(0, 3) }, AT + 4_000, SCREEN), true, "a card more");
});

test("the next screen is told, whether its cards differ or it comes later", () => {
  const told = { at: AT, cards: SCREEN };
  assert.equal(alreadyTold(told, AT + 30_000, ["Forma Blueprint", "Akstiletto Prime Barrel", "Rhino Prime Systems Blueprint", "Lex Prime Receiver"]), false, "a quick fissure: other cards close in time");
  assert.equal(alreadyTold(told, AT + SAME_SCREEN_MS, SCREEN), false, "the same cards a run later");
  assert.equal(alreadyTold(told, AT - SAME_SCREEN_MS, SCREEN), false, "nor the clock set back that far");
});

const card = (name: string, extra: Partial<PickCard> = {}): PickCard => ({ name, price: null, ducats: 0, needed: false, neededFor: null, set: 0, setName: null, marks: { plat: 0, needed: 0, ducats: 0, set: 0 }, score: 0, reasons: [], ...extra }) as PickCard;

test("the pop-up says what the card says: a Forma's value as yours, prices rounded, and how many cards", () => {
  const forma = [card("Forma Blueprint", { price: 3, priceIsYours: true, reasons: ["Forma, worth 3p to you"] }), card("Bronco Prime Barrel", { price: 2, reasons: ["2p"] })];
  assert.deepEqual(rewardNotice(forma, 0), { title: "Take Forma Blueprint", body: "Forma, worth 3p to you (best of the two cards)" });
  // Scored for real: a daily median of 7.5p and a Forma, as the card words them.
  const m = buildModel({ observed_at: 1, inventory: [], catalog: [], relics: [], prices: { prices: { "Bronco Prime Barrel": 7.5 }, max_rank_prices: {} } } as never);
  const scored = scoreCards(m, ["Bronco Prime Barrel", "Forma Blueprint", "1200X Kuva", "Riven Sliver"]);
  assert.equal(rewardNotice(scored, 0).body, "8p (best of the four cards)", "rounded, as on the card");
  assert.equal(rewardNotice(scored, 1).body, "Forma, worth 3p to you (best of the four cards)", "not a market price");
  assert.equal(rewardNotice([card("X", { reasons: ["5p"] }), card("Y"), card("Z")], 0).body, "5p (best of the three cards)");
  assert.equal(rewardNotice([card("X", { reasons: ["5p"] })], 0).body, "5p (the only card read)");
  assert.deepEqual([1, 2, 3, 4].map(theCards), ["the card", "the two cards", "the three cards", "the four cards"]);
});

test("the page tells the reward screen once per screen, by the screen's cards, not the reading's time", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /if \(file\.best != null && settings\.notify\.reward && !alreadyTold\(toldScreen, freshCards\.at, names\)\) \{\s*\n\s*toldScreen = \{ at: freshCards\.at, cards: names \};/);
  assert.doesNotMatch(app, /notifiedScreen/);
});

test("a failed write is tried again 5 times; the next thing written gets its own tries, so it never stops for good", () => {
  const waits: number[] = [];
  const r = writeRetry((_f, ms) => waits.push(ms));
  for (let i = 0; i < RETRIES; i++) assert.equal(r.failed("screen 1", () => {}), true);
  assert.equal(r.failed("screen 1", () => {}), false, "spent for that screen");
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16000]);
  assert.equal(r.failed("screen 2", () => {}), true, "the next screen's pick is tried again");
  assert.equal(waits.at(-1), 1000, "from the start");
  r.ok();
  assert.equal(r.failed("screen 2", () => {}), true, "after a write went through, again from the start");
  assert.equal(waits.at(-1), 1000);
});
