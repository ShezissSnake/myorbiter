// Settings › Developer options (ui/DeveloperOptions.svelte): its switches start off and read a
// damaged value as off, the kept reward card reads are listed and copied as TennoScope wrote them,
// and the switch reaches TennoScope with the overlay settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keptReadsText, keptTime, rawLine, scoreText } from "../src/lib/core/keptCards";
import type { KeptCardRead, OverlayWrites, Sale } from "../src/lib/backend";
import { matchOf, PLAYER, recentTradesText, tradeTime, type TradeLines } from "../src/lib/core/recentTrades";
import type { RivenSold } from "../src/lib/core/rivenSold";
import { diagnosticsText, scanCounts } from "../src/lib/core/diagnostics";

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

test("Detailed logging is off by default and off again at every start, whatever was saved", async () => {
  const { loadSettings, defaultSettings } = await import("../src/lib/backend");
  assert.equal(defaultSettings().detailedLogging, false);
  for (const saved of [{ detailedLogging: true }, { detailedLogging: false }, {}, { detailedLogging: "true" }]) {
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => JSON.stringify(saved) };
    assert.equal((await loadSettings()).detailedLogging, false, JSON.stringify(saved));
  }
  // TennoScope gets it with the overlay settings, so the first write after a start turns it off there.
  assert.match(src("src/App.svelte"), /overlayPrefsOf\(\$state\.snapshot\(settings\.overlay\), settings\.keepCardPictures, settings\.detailedLogging, /);
  const ts = src("tennoscope/app/src-tauri/src/reader_log.rs");
  assert.match(ts, /pub const SWITCH_KEY: &str = "detailedLogging";/);
  assert.match(src("tennoscope/app/src-tauri/src/lib.rs"), /file\.filter\(reader_log::file_keeps\)/);
  assert.match(src("tennoscope/app/src-tauri/src/lib.rs"), /"log_level": reader_log::level_name\(\),/);
  assert.match(src("src/lib/ui/DeveloperOptions.svelte"), /name="settings\.detailed-logging" bind:on=\{settings\.detailedLogging\} label="Detailed logging for one game session"/);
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

test("kept pictures are said to TennoScope only once the saved settings were read whole; detailed logging always", async () => {
  const { overlayPrefsOf, defaultSettings } = await import("../src/lib/backend");
  const overlay = defaultSettings().overlay;
  // At mount, before loadSettings, or with a settings file that couldn't be read: the default
  // (off) is never sent, so TennoScope keeps the pictures; detailed logging goes, off.
  const early = overlayPrefsOf(overlay, false, false, false);
  assert.equal("keepCardPictures" in early, false);
  assert.equal(early.detailedLogging, false);
  assert.equal(JSON.parse(JSON.stringify(early)).keepCardPictures, undefined);
  // Read: both, as they are.
  assert.deepEqual(overlayPrefsOf(overlay, true, true, true), { ...overlay, keepCardPictures: true, detailedLogging: true });
  assert.equal(overlayPrefsOf(overlay, false, false, true).keepCardPictures, false);
  // A missing key is "say nothing" to TennoScope: it neither keeps nor removes.
  assert.match(src("tennoscope/crates/game-watch/src/reward_cards.rs"), /fn switch_in\(prefs: Option<&serde_json::Value>\) -> Option<bool>/);
});

test("the switch goes to TennoScope with the overlay settings, under the name TennoScope reads", () => {
  const app = src("src/App.svelte");
  // Kept pictures only when the saved settings were read whole (not when a damaged file was moved
  // aside), and nothing written before they load or, on such a start, before the player changes
  // something (overlayGoes; damagedSettings.test.ts and unreadableSettings.test.ts).
  assert.match(app, /const whole = settingsLoaded && untrack\(\(\) => settingsReadWhole\(\)\);/);
  assert.match(app, /const prefs = overlayPrefsOf\(\$state\.snapshot\(settings\.overlay\), settings\.keepCardPictures, settings\.detailedLogging, whole\);/);
  assert.match(app, /if \(!overlayGoes\(overlayWrites, settingsLoaded, whole, key\)\) return;\n\s*const tries = untrack\(\(\) => overlayRetry\);\n\s*writeOverlayPrefs\(prefs\)/);
  assert.doesNotMatch(app, /settingsUnreadableWhy\(\)\) == null\);/);
  const tennoscope = src("tennoscope/crates/game-watch/src/reward_cards.rs");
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
  assert.match(ee, /lines: mask_trade_lines\(&t\.lines, &t\.partner\),/);
  const tauri = src("src-tauri/src/lib.rs");
  assert.match(tauri, /fn recent_trades\(/);
  assert.match(src("src/lib/ui/DeveloperOptions.svelte"), /label="Copy recent trades"/);
});

// Copy diagnostics: made-up inputs, with secrets planted where a careless text would pick them up.
const SCAN = "[authorization] regions=3 sampled_bytes=4096 exhaustive=true url_pairs=1 url_max_copies=1 url_overflowed=false login_pairs=1 login_overflowed=false zero_reads=wa:1/0/4096,wf:0/0/0,an:0/0/0,fb:0/0/0,inert:0/0/0,guard:0/0/0";
const LOG = "~/.local/share/Steam/steamapps/compatdata/230410/pfx/drive_c/users/steamuser/AppData/Local/Warframe/EE.log";

test("Copy diagnostics says what it names and nothing else", () => {
  const text = diagnosticsText({
    version: "0.14.0 · Beta",
    health: {
      game_reader: { state: "healthy", message: "signed in as SomePlayer", last_success: "2026-12-13T10:00:00Z" },
      market: { state: "degraded", message: "token abcdef0123456789abcdef01 from 203.0.113.7", last_success: null },
    } as unknown as Record<string, { state: string }>,
    scan: SCAN,
    readerLog: "info",
    log: LOG,
    screen: { width: 1280, height: 720, scale: 2 },
    os: "Fedora Linux 43",
    kernel: "6.17.4-200.fc43.x86_64",
    arch: "x86_64",
  });
  assert.equal(
    text,
    [
      "MyOrbiter 0.14.0 · Beta",
      "TennoScope: game_reader=healthy market=degraded",
      `Sign-in scan: ${SCAN}`,
      "TennoScope logs at: info",
      `Game log: ${LOG}`,
      "Screen: 2560x1440 (scale 2)",
      "System: Fedora Linux 43, x86_64, kernel 6.17.4-200.fc43.x86_64",
    ].join("\n"),
  );
  for (const secret of ["SomePlayer", "abcdef0123456789abcdef01", "203.0.113.7", "token", "signed in"]) assert.ok(!text.includes(secret), secret);
});

test("the scan line keeps only its counts, and a state only its word", () => {
  assert.equal(scanCounts(SCAN), SCAN);
  assert.equal(scanCounts("[authorization] regions=3 account=5f1a2b3c4d5e6f7a8b9c0d1e token=abc nonce=123456789012345678x login_pairs=1"), "[authorization] regions=3 login_pairs=1 (3 parts left out)");
  assert.equal(scanCounts(null), null);
  assert.equal(scanCounts("  "), null);
  const text = diagnosticsText({ version: "v", health: { odd: { state: "Healthy 203.0.113.7" } }, scan: undefined, readerLog: undefined, log: null, screen: null, os: "windows", kernel: null, arch: "x86_64" });
  assert.ok(text.includes("TennoScope: odd=?"), text);
  assert.ok(text.includes("Sign-in scan: none this run"), text);
  assert.ok(!text.includes("logs at"), text);
  assert.ok(!text.includes("203.0.113.7"), text);
});

test("TennoScope's report passes the scan line and the level to the page, in their shapes only", async () => {
  const { reportOf } = await import("../src/lib/core/tsReport");
  const base = { at: 1, game_running: false, setup: {}, health: {}, last_error: null };
  const r = reportOf({ ...base, sign_in_scan: SCAN, log_level: "debug" });
  assert.equal(r?.sign_in_scan, SCAN);
  assert.equal(r?.log_level, "debug");
  const odd = reportOf({ ...base, sign_in_scan: 5, log_level: "trace" });
  assert.equal(odd?.sign_in_scan, undefined);
  assert.equal(odd?.log_level, undefined);
  assert.match(src("tennoscope/app/src-tauri/src/lib.rs"), /"sign_in_scan": warframe_acquisition::last_scan_line\(\),/);
});

test("the overlay settings wait for the saved ones, and a start that read them whole writes at once", async () => {
  const { overlayGoes, overlayPrefsOf, defaultSettings } = await import("../src/lib/backend");
  const overlay = defaultSettings().overlay;
  const w: OverlayWrites = { last: "" };
  // Before loadSettings: the defaults, which would replace the file's, never go.
  assert.equal(overlayGoes(w, false, false, JSON.stringify(overlayPrefsOf(overlay, false, false, false))), false);
  // Read whole: the first key goes (kept pictures included), the same one again does not, a change does.
  const first = JSON.stringify(overlayPrefsOf(overlay, false, false, true));
  assert.equal(overlayGoes(w, true, true, first), true);
  assert.equal(overlayGoes(w, true, true, first), false);
  const off = JSON.stringify(overlayPrefsOf({ ...overlay, reward: false }, false, false, true));
  assert.equal(overlayGoes(w, true, true, off), true);
  // A failed write lets the same key go again (App.svelte clears `last`).
  w.last = "";
  assert.equal(overlayGoes(w, true, true, off), true);
});
