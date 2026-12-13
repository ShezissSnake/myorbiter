// Settings › Developer options (ui/DeveloperOptions.svelte): its switches start off and read a
// damaged value as off, the kept reward card reads are listed and copied as TennoScope wrote them,
// and the switch reaches TennoScope with the overlay settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keptReadsText, keptTime, rawLine, scoreText } from "../src/lib/core/keptCards";
import type { KeptCardRead, Sale } from "../src/lib/backend";
import { matchOf, PLAYER, recentTradesText, tradeTime, type TradeLines } from "../src/lib/core/recentTrades";
import type { RivenSold } from "../src/lib/core/rivenSold";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("Keep pictures of reward cards that read poorly is off unless switched on", async () => {
  const { loadSettings, defaultSettings } = await import("../src/lib/backend");
  assert.equal(defaultSettings().keepCardPictures, false);
  const as = async (v: unknown) => {
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => JSON.stringify(v) };
    return (await loadSettings()).keepCardPictures;
  };
  assert.equal(await as({ keepCardPictures: true }), true);
  assert.equal(await as({ keepCardPictures: false }), false);
  for (const bad of ["true", "yes", 1, null, {}, [true]]) assert.equal(await as({ keepCardPictures: bad }), false, JSON.stringify(bad));
  assert.equal(await as({}), false, "settings from before it: off");
});

const read = (over: Partial<KeptCardRead> = {}): KeptCardRead => ({
  time: "20261213T155058.123Z",
  raw: "Forma\nBlueprlnt\n",
  match: "Forma Blueprint",
  score: 0.8123,
  cards: 4,
  slot: 2,
  screen: "1920x1080",
  ...over,
});

test("a kept read is listed by its UTC time, its raw text on one line, its match and score", () => {
  assert.equal(keptTime("20261213T155058.123Z"), "2026-12-13 15:50:58 UTC");
  assert.equal(keptTime("not a stamp"), "not a stamp");
  assert.equal(rawLine("Forma\nBlueprlnt\n"), "Forma / Blueprlnt");
  assert.equal(scoreText(0.8123), "0.81");
  assert.equal(scoreText(null), "none");
});

test("the copied list has a header and one read a line, newest first as given", () => {
  const text = keptReadsText([read(), read({ time: "20261213T155001.000Z", match: null, score: null, raw: "Wukong Prlme" })]);
  assert.deepEqual(text.split("\n"), [
    "time (UTC)\traw\tmatch\tscore\tcards\tslot\tscreen",
    "2026-12-13 15:50:58 UTC\tForma / Blueprlnt\tForma Blueprint\t0.81\t4\t2\t1920x1080",
    "2026-12-13 15:50:01 UTC\tWukong Prlme\tnone\tnone\t4\t2\t1920x1080",
  ]);
});

test("the switch goes to TennoScope with the overlay settings, under the name TennoScope reads", () => {
  const app = src("src/App.svelte");
  assert.match(app, /const prefs = \{ \.\.\.\$state\.snapshot\(settings\.overlay\), keepCardPictures: settings\.keepCardPictures \};/);
  const tennoscope = src("tennoscope/app/src-tauri/src/reward_cards.rs");
  assert.match(tennoscope, /pub const SWITCH_KEY: &str = "keepCardPictures";/);
  assert.match(tennoscope, /pub const FOLDER: &str = "reward-cards";/);
  assert.match(src("crates/myorbiter-data/src/reward_cards.rs"), /pub const FOLDER: &str = "reward-cards";/);
});

test("Developer options is its own Settings section, folded until opened", () => {
  const sheet = src("src/lib/SettingsSheet.svelte");
  assert.match(sheet, /<section id="settings-developer">[\s\S]*?<HelpMark part="settings\.developer" \/>[\s\S]*?<DeveloperOptions /);
  const dev = src("src/lib/ui/DeveloperOptions.svelte");
  assert.match(dev, /let shown = \$state\(false\);/);
  assert.match(dev, /<details class="dev" bind:open=\{shown\}>/);
  assert.match(dev, /name="settings\.keep-card-pictures" bind:on=\{settings\.keepCardPictures\} label="Keep pictures of reward cards that read poorly"/);
});

// Copy recent trades: made-up trades of the shape ee_log.rs gives (recent_trades), the other
// player's name already PLAYER there; an item named like a player keeps its name.
const trade = (over: Partial<TradeLines> = {}): TradeLines => ({
  uptime: 3127.384,
  at: 1_791_921_654,
  lines: [
    "3127.384 Script [Info]: Dialog.lua: Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering:",
    "Forma Blueprint",
    "and will receive from PLAYER the following:",
    "Platinum x 17",
    "3131.276 Script [Info]: Dialog.lua: Dialog::CreateOk(description=The trade was successful!, title= leftItem=/Menu/Confirm_Item_Ok)",
  ],
  offered: [{ name: "Forma Blueprint", rank: null, count: 1 }],
  received: [],
  platinum_offered: 0,
  platinum_received: 17,
  ...over,
});

test("Copy recent trades gives the log's lines, then each item and what it matched", () => {
  const key = "1791918527|3127.384";
  const sales = [{ at: 0, item: "Forma Blueprint", rank: null, quantity: 1, platinum: 17, trade: key, lowered: { listing: "lst-1", count: 1, at: 0 } }] as Sale[];
  const text = recentTradesText({ session_start: 1_791_918_527, trades: [trade()] }, sales, []);
  assert.equal(
    text,
    [
      `Trade 1: 2026-10-13 20:00:54 UTC (key ${key})`,
      "Log lines:",
      ...trade().lines.map((l) => `  ${l}`),
      "Read as:",
      "  gave Forma Blueprint: logged as 1 × Forma Blueprint at 17p, listing lst-1 marked sold (1)",
      "  got 17p",
    ].join("\n"),
  );
  assert.equal(recentTradesText({ session_start: null, trades: [] }, [], []), "No trade read from the game's log this session.");
});

test("a riven matches its auction, anything else unmatched reads none", () => {
  const key = "1791918527|3127.384";
  const riven = { name: "Braton Crita-hexacan", rank: 0, count: 1, riven: true };
  const rivens = [{ trade: key, riven: riven.name, rank: 0, at: 0, partner: "SomeBuyer", auctions: ["auc-9"], state: "closed", why: "SomeBuyer said" }] as RivenSold[];
  assert.equal(matchOf(riven, key, [], rivens), "auction auc-9 (closed)");
  assert.equal(matchOf(riven, "other|1", [], rivens), "none");
  assert.equal(matchOf({ name: "Vitus Essence", rank: null, count: 2 }, key, [], []), "none");
  const text = recentTradesText({ session_start: 1_791_918_527, trades: [trade({ offered: [riven] })] }, [], rivens);
  assert.ok(text.includes("  gave Braton Crita-hexacan, rank 0, riven: auction auc-9 (closed)"), text);
  // The other player's name is in no part of it, not even from what the riven's record keeps.
  assert.ok(!text.includes("SomeBuyer"), text);
  assert.ok(text.includes(PLAYER));
});

test("a trade with no clock reads its uptime", () => {
  assert.equal(tradeTime(trade({ at: null })), "uptime 3127.384");
});

test("the backend hides the other player's name, and the page's polled state carries no line", () => {
  const ee = src("crates/myorbiter-data/src/ee_log.rs");
  assert.match(ee, /#\[serde\(skip\)\]\s*pub lines: Vec<String>/);
  assert.match(ee, /lines: t\.lines\.iter\(\)\.map\(\|l\| mask_partner\(l\)\)/);
  const tauri = src("src-tauri/src/lib.rs");
  assert.match(tauri, /fn recent_trades\(/);
  assert.match(src("src/lib/ui/DeveloperOptions.svelte"), /label="Copy recent trades"/);
});
