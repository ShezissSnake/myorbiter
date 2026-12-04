// A trade read from the game's log is not acted on (its listing marked sold, a sale logged, +rep
// given, a riven's auction closed) when the game account it was made in is known and is not the one
// signed in to warframe.market (core/tradeAccount.ts); one whose account isn't known is acted on as
// before. The three paths are played here as App.svelte runs them:
// the marking (tradesToMark, byAccount, seenAtOnce, markTrades), automatic +rep (repByAccount) and
// the rivens (rivenTradesByAccount before rivenTradeStep). The trades carry the accounts the log's
// reader gives them (crates/myorbiter-data/src/ee_log.rs, `each_trade_carries_the_account_of_its_session`).
// Made-up names only. Nothing reaches warframe.market: the store's `sold` is a stand-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accountKey, accountNotice, accountToldKey, byAccount, checkAccount, logShowsName, marketSideOf, MATCHED_KEPT, otherAccount, otherAccountSale, repByAccount, rivenTradesByAccount, sessionOfKey, soldInGame, toHold, unknownAccountLine, withMatched, type MarketSide } from "../src/lib/core/tradeAccount";
import { tradesOf } from "../src/lib/core/saleLog";
import { saleNotice } from "../src/lib/core/saleNotice";
import { AUTO_REP_WINDOW, markTrades, seenAtOnce, tradeKey, tradesToMark, type TradeMarking, type TradeSale } from "../src/lib/core/trades";
import { rivenTradeStep } from "../src/lib/core/rivenLists";
import { keepSeen } from "../src/lib/core/upkeep";
import { redact } from "../src/lib/core/redact";
import type { MyOrder } from "../src/lib/core/market";
import type { Trade } from "../src/lib/core/types";
import type { Sale, TradeLogEntry } from "../src/lib/backend";

const SESSION = 1_792_500_000;
const now = () => (SESSION + 7200) * 1000;
const listing: MyOrder = { id: "la", itemId: "a", type: "sell", platinum: 20, quantity: 3, rank: null, subtype: null, visible: true, updatedAt: null };
const sale = (uptime: number, account: string | null | undefined, partner = "ExampleBuyer"): Trade => ({ uptime, at: now() / 1000 - 60, partner, offered: [{ name: "Example Alpha", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: 20, ...(account === undefined ? {} : { account }) });
/** warframe.market's side, a game session signed in as its in-game name seen before (`matched`), or not yet. */
const seen = (name: string | null | undefined): MarketSide => ({ name, matched: true });
const unseen = (name: string | null | undefined): MarketSide => ({ name, matched: false });

/** One read of the game log by the marking effect, marking on, as App.svelte runs it. */
async function markingRead(trades: Trade[], market: MarketSide, state = { tradesSeen: [] as string[], sales: [] as Sale[] }) {
  const sold: string[] = [];
  const io: TradeMarking = {
    sales: () => state.sales,
    setSales: (s) => (state.sales = s),
    seen: (key) => void (state.tradesSeen = keepSeen([key], state.tradesSeen, 300, String(SESSION))),
    salesOf: (t): TradeSale[] => t.offered.map((x) => ({ name: x.name, rank: null, count: x.count, subtype: null, platinumEach: t.platinum_received, order: listing })),
    orders: () => [listing],
    sold: async (o, n) => (sold.push(o.id), { quantity: n }),
    outcome: () => {},
    failed: (key, e) => assert.fail(`${key}: ${String(e)}`),
    now,
  };
  const { fresh, recent } = tradesToMark(trades, SESSION, state.tradesSeen, now(), false);
  const { acting, held, unchecked } = byAccount(recent, (t) => t.account, market);
  const atOnce = seenAtOnce(fresh, acting, SESSION);
  if (atOnce.length) state.tradesSeen = keepSeen(atOnce, state.tradesSeen, 300, String(SESSION));
  if (acting.length) await markTrades(acting, SESSION, io);
  return { sold, held, unchecked, state };
}

test("case 1: the log's account is warframe.market's: the sale is marked and logged as before", async () => {
  const { sold, held, unchecked, state } = await markingRead([sale(100, "ExamplePlayer")], seen("ExamplePlayer"));
  assert.deepEqual(sold, ["la"]);
  assert.equal(state.sales.length, 1);
  assert.deepEqual(state.tradesSeen, [`${SESSION}|100`]);
  assert.deepEqual([held, unchecked], [[], null], "nothing held, nothing to tell");
  assert.equal(accountNotice("same", "ExamplePlayer", "ExamplePlayer"), null);
});

test("case 2: another game account's sale: nothing sent, no sale logged, judged once; the notice names both names", async () => {
  const { sold, held, state } = await markingRead([sale(100, "SecondAccount")], seen("ExamplePlayer"));
  assert.deepEqual(sold, [], "nothing sent to warframe.market");
  assert.deepEqual(state.sales, [], "no sale logged");
  assert.deepEqual(state.tradesSeen, [`${SESSION}|100`], "recorded with the trades not acted on: judged once");
  assert.deepEqual(held.map((h) => [h.check, h.account]), [["other", "SecondAccount"]]);
  // Read again (the log shows it on every read): still nothing.
  const again = await markingRead([sale(100, "SecondAccount")], seen("ExamplePlayer"), state);
  assert.deepEqual([again.sold, again.state.sales, again.held], [[], [], []]);
  const n = accountNotice("other", "SecondAccount", "ExamplePlayer")!;
  assert.ok(n.body.includes("SecondAccount") && n.body.includes("ExamplePlayer"), n.body);
  assert.match(n.body, /correct your in-game name on warframe\.market/);
  assert.match(n.body, /stay in the trade history/);
});

test("case 2: no +rep for another account's trade; another account's trade with a partner never stands in for this one's", () => {
  const hour = 60 * 60_000;
  const entry = (key: string, partner: string, ago: number): TradeLogEntry => ({ key, at: now() - ago, partner, offered: [], received: [], platOut: 0, platIn: 20 });
  const accounts = new Map<string, string | null>([["s|1", "SecondAccount"], ["s|2", "ExamplePlayer"], ["s|3", "exampleplayer\uE000"], ["s|4", null]]);
  const trades = [entry("s|1", "BuyerA", 3 * hour), entry("s|2", "BuyerA", 2 * hour), entry("s|3", "BuyerB", hour), entry("s|4", "BuyerC", hour), entry("s|5", "BuyerD", hour)];
  const r = repByAccount(trades, {}, now(), (k) => accounts.get(k), seen("ExamplePlayer"));
  assert.deepEqual(r.due.map((t) => t.key), ["s|2", "s|3", "s|4", "s|5"], "BuyerA for this account's trade, BuyerB (the name with a mark and in another case), and the two whose account isn't known");
  assert.deepEqual(r.held.map((h) => [h.item.key, h.check]), [["s|1", "other"]], "another account's only");
  // Held already this run (by the marking or the rivens): left out quietly.
  assert.deepEqual(repByAccount(trades, {}, now(), (k) => accounts.get(k), seen("ExamplePlayer"), new Set(["s|1"])).held, []);
  // A partner given +rep before still counts as given; skipped and old trades are left as before.
  assert.deepEqual(repByAccount(trades, { "s|1": "given" }, now(), (k) => accounts.get(k), seen("ExamplePlayer")).due.map((t) => t.key), ["s|3", "s|4", "s|5"]);
  assert.deepEqual(repByAccount([entry("s|2", "BuyerA", AUTO_REP_WINDOW + 1)], {}, now(), () => "ExamplePlayer", seen("ExamplePlayer")).due, []);
});

test("case 2: another account's riven trade is neither decided nor told as still up, whatever the switch", () => {
  const riven = (uptime: number, account: string | null): Trade => ({ ...sale(uptime, account), offered: [{ name: "Braton Crita-hexacan", rank: 0, count: 1, riven: true }] });
  const trades = [riven(100, "SecondAccount"), riven(200, "ExamplePlayer"), sale(300, "SecondAccount")];
  const key = (t: Trade) => tradeKey(SESSION, t);
  const r = rivenTradesByAccount(trades, key, seen("ExamplePlayer"), new Set(), (t) => t.offered.some((i) => i.riven));
  assert.deepEqual(r.acting.map((t) => t.uptime), [200]);
  assert.deepEqual(r.held.map((h) => h.item.uptime), [100, 300]);
  assert.equal(r.tell?.item.uptime, 100, "told for the riven given from the other account");
  const step = rivenTradeStep({ trades: r.acting, linked: true, sold: [], key, busy: () => false, meta: null });
  assert.equal(step.do, "lists");
  assert.deepEqual(step.do === "lists" ? step.due.map((t) => t.uptime) : [], [200], "only this account's riven goes on to be decided");
  // Only another account's trades with no riven: nothing is told about rivens.
  assert.equal(rivenTradesByAccount([sale(300, "SecondAccount")], key, seen("ExamplePlayer"), new Set(), (t) => t.offered.some((i) => i.riven)).tell, null);
});

test("case 3: names compared without regard to case, the game's platform marks or characters that draw nothing", () => {
  assert.equal(checkAccount("ExamplePlayer\uE000", seen("exampleplayer")), "same");
  assert.equal(checkAccount("\uE001EXAMPLEPLAYER", seen("ExamplePlayer")), "same");
  assert.equal(checkAccount("Example\u200BPlayer", seen("ExamplePlayer")), "same");
  assert.equal(checkAccount(" ExamplePlayer ", seen("ExamplePlayer\uFFFD")), "same");
  assert.equal(checkAccount("ExamplePlayer2", seen("ExamplePlayer")), "other");
  assert.equal(checkAccount("Example.Player", seen("Example_Player")), "other", "other characters are not folded");
  assert.equal(accountKey("\uE000"), "");
});

test("case 4: a trade whose account isn't known is acted on as before, one known and different is held, one known and the same is acted on; each session by its own account", async () => {
  // The log's reader stamps each trade with its session's account at the time (ee_log.rs).
  const { sold, held, state } = await markingRead([sale(20, null), sale(100, "ExamplePlayer"), sale(500, "SecondAccount"), sale(600, undefined)], seen("ExamplePlayer"));
  assert.deepEqual(sold, ["la", "la", "la"], "the trade made in the account signed in to warframe.market, and the two whose account isn't known");
  assert.equal(state.sales.length, 3);
  assert.deepEqual(state.sales.map((x) => x.trade).sort(), [`${SESSION}|100`, `${SESSION}|20`, `${SESSION}|600`]);
  assert.deepEqual(held.map((h) => [h.item.uptime, h.check]), [[500, "other"]], "only the one known to be another account's");
  const split = byAccount([sale(20, null), sale(100, "ExamplePlayer"), sale(500, "SecondAccount"), sale(600, undefined)], (t) => t.account, seen("ExamplePlayer"));
  assert.deepEqual(split.unknown.map((t) => t.uptime), [20, 600]);
  assert.equal(split.unchecked, null);
  // Nothing is told for an unknown account; MyOrbiter's log counts them once per session, with no name.
  assert.equal(accountNotice("unknown", null, "ExamplePlayer"), null);
  assert.equal(unknownAccountLine(SESSION, 2), `game session ${SESSION}: 2 trades with no game account named in the log before them, acted on without the account check`);
  assert.equal(unknownAccountLine("?", 1), "game session ?: 1 trade with no game account named in the log before it, acted on without the account check");
  // The riven close goes on for them too.
  const riven = (uptime: number, account: string | null): Trade => ({ ...sale(uptime, account), offered: [{ name: "Braton Crita-hexacan", rank: 0, count: 1, riven: true }] });
  const r = rivenTradesByAccount([riven(100, null), riven(200, "SecondAccount")], (t) => tradeKey(SESSION, t), seen("ExamplePlayer"), new Set(), () => true);
  assert.deepEqual([r.acting.map((t) => t.uptime), r.held.map((h) => h.item.uptime), r.unchecked], [[100], [200], null]);
  // Told once per game session: each session's key, sessions with no clock told apart by their clock line.
  assert.equal(accountToldKey("other", SESSION), `${SESSION}|account`);
  assert.equal(accountToldKey("other", "1792400000"), "1792400000|account");
  assert.notEqual(accountToldKey("other", null, "Tue Oct 13 21:08:47 2026"), accountToldKey("other", "?", "Wed Oct 14 10:00:00 2026"));
  assert.equal(sessionOfKey(`${SESSION}|100.5`), String(SESSION));
  assert.equal(sessionOfKey("?|100.5"), "?");
  // The key keeps its session's place in the told list, as its trades' keys do.
  assert.ok(keepSeen([accountToldKey("other", SESSION)], Array.from({ length: 400 }, (_, i) => `1|${i}`), 300, String(SESSION)).includes(`${SESSION}|account`));
});

test("case 5: warframe.market gives no in-game name: trades are acted on as before, and the page says it couldn't compare", async () => {
  for (const market of [null, undefined, "", "\uE000"]) {
    const { sold, held, unchecked } = await markingRead([sale(100, "ExamplePlayer"), sale(200, null)], seen(market));
    assert.deepEqual(sold, ["la", "la"], String(market));
    assert.deepEqual(held, []);
    assert.equal(unchecked?.check, "uncompared");
  }
  const n = accountNotice("uncompared", "ExamplePlayer", null)!;
  assert.match(n.body, /can't tell whether/);
  assert.match(n.title, /without checking the game account/);
});

test("case 6: the notices keep the names out of MyOrbiter's log and Discord, and a bug report hides the game account", () => {
  for (const check of ["other", "uncompared", "unmatched"] as const) {
    const n = accountNotice(check, "SecondAccount", "ExamplePlayer")!;
    // App.svelte's `tell` writes the title and the body's first line to the log.
    const logged = `${n.title} (${n.body.split("\n")[0].slice(0, 200)})`;
    for (const name of ["SecondAccount", "ExamplePlayer"]) {
      assert.ok(!logged.includes(name), `${check}: ${logged}`);
      assert.ok(!n.forward.includes(name) && !n.title.includes(name), `${check}: ${n.forward}`);
    }
  }
  // Names the game or warframe.market give are cleaned before they are shown.
  assert.ok(!accountNotice("other", "Second\u202EAccount", "ExamplePlayer")!.body.includes("\u202E"));
  // The bug report hides it as the player's own name (App.svelte's reportNames puts it in `self`).
  const text = "warn notice: a trade by SecondAccount and secondaccount";
  const out = redact(text, { self: ["ExamplePlayer", "SecondAccount"] });
  assert.ok(!/secondaccount/i.test(out), out);
});

test("a sale known to be another game account's: its notification says so, offers no +rep, and names no account", () => {
  assert.equal(otherAccount("SecondAccount", seen("ExamplePlayer")), true);
  for (const game of ["ExamplePlayer", "exampleplayer\uE000", null, undefined]) assert.equal(otherAccount(game, seen("ExamplePlayer")), false, String(game));
  assert.equal(otherAccount("SecondAccount", seen(null)), false, "no name from warframe.market: not known to be another's");
  const one = sale(100, "SecondAccount");
  const n = otherAccountSale(one);
  assert.equal(saleNotice(one).title, "You sold Example Alpha to ExampleBuyer for 20 platinum");
  assert.equal(n.title, "Another game account sold Example Alpha to ExampleBuyer for 20 platinum");
  assert.match(n.body, /another game account than the one signed in to warframe\.market/);
  assert.match(n.body, /no \+rep offered/);
  const several = otherAccountSale({ ...one, offered: [{ name: "Example Alpha", rank: null, count: 2 }, { name: "Example Beta", rank: null, count: 1 }] });
  assert.equal(several.title, "Another game account sold 3 items to ExampleBuyer for 20 platinum");
  // What MyOrbiter's log takes of it (the title and the body's first line) holds no account's name.
  for (const x of [n, several]) assert.ok(!/SecondAccount|ExamplePlayer/.test(`${x.title} (${x.body.split("\n")[0]})`));
});

/** The warframe.market account signed in, as the store gives it (`mkt.me`): an id and an in-game name. */
const ME = { id: "mkt-a", ingameName: "ExamplePlayer" };

test("a differing name before any game session signed in as warframe.market's name: acted on as before, told once that the names could not be compared", async () => {
  // A first run: the log has named only SecondAccount, never ExamplePlayer.
  const side = marketSideOf(ME, [], ["SecondAccount"]);
  assert.deepEqual(side, unseen("ExamplePlayer"));
  const { sold, held, unchecked, state } = await markingRead([sale(100, "SecondAccount"), sale(200, null)], side);
  assert.deepEqual(sold, ["la", "la"], "marked and logged as before");
  assert.equal(state.sales.length, 2);
  assert.deepEqual(held, []);
  assert.deepEqual([unchecked?.check, unchecked?.account], ["unmatched", "SecondAccount"]);
  assert.equal(otherAccount("SecondAccount", side), false, "no +rep held back for it either");
  const n = accountNotice("unmatched", "SecondAccount", "ExamplePlayer")!;
  assert.match(n.title, /without checking the game account/);
  assert.match(n.forward, /could not be compared/);
  assert.match(n.forward, /acts on this session's trades as before/);
  assert.ok(n.body.split("\n")[1].includes("In game: SecondAccount. On warframe.market: ExamplePlayer."), n.body);
  // One key for "could not compare" (whatever the reason), another for "another game account".
  assert.equal(accountToldKey("unmatched", SESSION), `${SESSION}|account-unchecked`);
  assert.equal(accountToldKey("uncompared", SESSION), accountToldKey("unmatched", SESSION));
  assert.notEqual(accountToldKey("unmatched", SESSION), accountToldKey("other", SESSION));
  assert.notEqual(accountToldKey("unmatched", null, "Tue Oct 13 21:08:47 2026"), accountToldKey("other", null, "Tue Oct 13 21:08:47 2026"));
  assert.ok(keepSeen([accountToldKey("unmatched", SESSION)], Array.from({ length: 400 }, (_, i) => `1|${i}`), 300, String(SESSION)).includes(`${SESSION}|account-unchecked`), "kept with its session, as the other key");
});

test("a game session signed in as warframe.market's name seen, then a differing name: held; the yes is saved for that warframe.market account", async () => {
  // One read: the session was signed in as ExamplePlayer, then as SecondAccount.
  const trades = [sale(100, "ExamplePlayer"), sale(500, "SecondAccount")];
  const side = marketSideOf(ME, [], trades.map((t) => t.account));
  assert.deepEqual(side, seen("ExamplePlayer"), "the log's names and warframe.market's are the same kind of name");
  const { sold, held } = await markingRead(trades, side);
  assert.deepEqual(sold, ["la"]);
  assert.deepEqual(held.map((h) => [h.item.uptime, h.check]), [[500, "other"]]);
  // Saved by the account's id, no name: a later run whose log never shows the name holds it too.
  const saved = withMatched([], ME.id);
  assert.deepEqual(saved, ["mkt-a"]);
  assert.ok(!saved.some((x) => /exampleplayer/i.test(x)), "no name with it");
  assert.deepEqual(marketSideOf(ME, saved, ["SecondAccount"]), seen("ExamplePlayer"));
  assert.equal(checkAccount("SecondAccount", marketSideOf(ME, saved, [])), "other");
  // The name is matched as names are compared: case, the game's marks.
  assert.equal(logShowsName(["exampleplayer\uE000"], "ExamplePlayer"), true);
  assert.equal(logShowsName(["ExamplePlayer2", null, undefined], "ExamplePlayer"), false);
  assert.equal(logShowsName(["ExamplePlayer"], null), false, "no market name: nothing to match");
});

test("the yes is kept apart for each warframe.market account", () => {
  const other = { id: "mkt-b", ingameName: "ExampleTrader" };
  const saved = withMatched([], ME.id);
  assert.equal(marketSideOf(other, saved, ["SecondAccount"]).matched, false, "another warframe.market account's yes is not this one's");
  assert.equal(checkAccount("SecondAccount", marketSideOf(other, saved, ["SecondAccount"])), "unmatched");
  assert.equal(marketSideOf(ME, saved, []).matched, true);
  const both = withMatched(withMatched(saved, other.id), ME.id);
  assert.deepEqual(both, ["mkt-a", "mkt-b"], "each once");
  assert.equal(marketSideOf(other, both, []).matched, true);
  // A market account with no id or no in-game name matches nothing; the list stays short.
  assert.equal(marketSideOf({ id: "", ingameName: "ExamplePlayer" }, [""], []).matched, false);
  assert.equal(marketSideOf({ id: "mkt-a", ingameName: null }, both, []).matched, false);
  assert.equal(marketSideOf(null, both, ["ExamplePlayer"]).matched, false);
  const many = Array.from({ length: MATCHED_KEPT + 10 }, (_, i) => `mkt-${i}`).reduce((s, id) => withMatched(s, id), [] as string[]);
  assert.equal(many.length, MATCHED_KEPT);
  assert.equal(many[0], `mkt-${MATCHED_KEPT + 9}`, "the newest first");
});

test("a trade held back stays held after MyOrbiter and the game restart: the mark in the trade history, no +rep within the day", () => {
  const hour = 60 * 60_000;
  const entry = (key: string, partner: string, ago: number, mark = false): TradeLogEntry => ({ key, at: now() - ago, partner, offered: [], received: [], platOut: 0, platIn: 20, ...(mark ? { otherAccount: true as const } : {}) });
  // Held and marked, then both restarted: the log no longer holds its session, so no account is known for it.
  const trades = [entry("s|1", "BuyerA", hour, true), entry("s|2", "BuyerB", 2 * hour)];
  const r = repByAccount(trades, {}, now(), () => undefined, seen("ExamplePlayer"));
  assert.deepEqual(r.due.map((t) => t.key), ["s|2"], "the marked trade gets no +rep; the other, whose account isn't known, gets it as before");
  assert.deepEqual(r.held, [], "left out quietly: told already");
  // With no market name, or before any match, the mark holds all the same.
  assert.deepEqual(repByAccount(trades, {}, now(), () => undefined, unseen(null)).due.map((t) => t.key), ["s|2"]);
  // A partner's marked trade never stands in for their own: BuyerA's later trade gets it.
  assert.deepEqual(repByAccount([entry("s|3", "BuyerA", hour / 2), ...trades], {}, now(), () => undefined, seen("ExamplePlayer")).due.map((t) => t.key).sort(), ["s|2", "s|3"]);
  // Which entries get the mark: those this run's reads showed in another game account, not marked yet.
  const read = new Map<string, string | null>([["s|1", "SecondAccount"], ["s|2", "SecondAccount"], ["s|3", "ExamplePlayer"], ["s|4", null]]);
  const history = [...trades, entry("s|3", "BuyerC", hour), entry("s|4", "BuyerD", hour), entry("s|5", "BuyerE", hour)];
  assert.deepEqual(toHold(history, read, seen("ExamplePlayer")), ["s|2"]);
  assert.deepEqual(toHold(history, read, unseen("ExamplePlayer")), [], "before any match: none");
  // The settings file keeps the mark (a real true only), and no name with it.
  const saved = JSON.parse(JSON.stringify(trades));
  const loaded = tradesOf(saved);
  assert.deepEqual(loaded.map((t) => t.otherAccount), [true, undefined]);
  assert.deepEqual(tradesOf([{ ...saved[1], otherAccount: "yes" }]).map((t) => "otherAccount" in t), [false], "anything but true is no mark");
  assert.ok(!JSON.stringify(loaded).includes("SecondAccount"));
});

test("a sale's notification never says \"You sold\" while warframe.market's in-game name is still being read", () => {
  assert.equal(soldInGame(saleNotice(sale(100, "SecondAccount")).title), "Sold in game: Example Alpha to ExampleBuyer for 20 platinum");
  // App.svelte's tellSale: waits for the sign-in being read, then says "Sold in game" while linked and still nameless.
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  const tell = app.slice(app.indexOf("async function tellSale("), app.indexOf("function repShown("));
  assert.match(tell, /for \(let waited = 0; marketPending\(\) && waited < 20_000; waited \+= 500\)/);
  assert.ok(tell.indexOf("marketPending()") < tell.indexOf("otherAccount(t.account, side)"), "waited for before whose sale it is is decided");
  assert.match(tell, /const whose = !t\.account \|\| \(!!mkt\.account && !mkt\.account\.linked\) \|\| !!side\.name;/);
  assert.match(tell, /whose \? title : soldInGame\(title\)/);
  assert.match(app, /const marketPending = \(\) => !mkt\.account \|\| \(mkt\.account\.linked && !mkt\.account\.profile && !mkt\.account\.error\);/);
});

test("the Stats page's trade history has no +rep button for a trade held back", () => {
  const stats = readFileSync(new URL("../src/lib/tabs/Stats.svelte", import.meta.url), "utf8");
  assert.match(stats, /\{#if !t\.otherAccount\}<RepButton partner=\{t\.partner\}/);
  assert.equal(stats.match(/<RepButton /g)?.length, 1, "no other +rep button there");
});
