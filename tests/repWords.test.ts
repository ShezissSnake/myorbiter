// The words of a failed +rep, as the player meets them where it is given: the +rep button (on the
// strip at the top of the page, and on a sale's notification), the desktop notification's Give
// +rep, and automatic +rep. A refusal with status 403 is said as "refused it", with what may be
// wrong; every other error is said in its own words, even where stray digits in them look like a
// status; a wait asked for is said as it came, and it alone stops automatic +rep's run. The words
// are decided by marketErrors.ts (repFailureWords, WAIT_ASKED); this runs them through the code
// that says them, not through a copy of it.
//
// The real RepButton is mounted on a stand-in DOM (support/dom.ts) and clicked; it gives through
// the real `mkt` store, whose backend (`market`) is faked here. App.svelte's own `repFromNotice`,
// `runAutoRep`, `autoRepOnce`, `markRep` and its notification's RepButton tag are taken from its
// source into a small component with the state they read (the settings, a `tell` that keeps what
// it is told, a `setTimeout` that runs the pause between trades at once and keeps the retry).
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { market, type MarketUser, type TradeLogEntry } from "../src/lib/backend";
import { DEFERRED_WORDS, WAIT_ASKED } from "../src/lib/core/marketErrors";
import { AUTO_REP_WINDOW } from "../src/lib/core/trades";
import { tradesOf } from "../src/lib/core/saleLog";
import { clientComponentHooks } from "./support/client-component-hooks";

const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
/** App.svelte's text from `start` to the first `end` after it, `end` included. */
function piece(start: string, end: string): string {
  const from = app.indexOf(start);
  assert.ok(from >= 0, `App.svelte has ${start.trim()}`);
  assert.equal(app.indexOf(start, from + 1), -1, `one ${start.trim()} in App.svelte`);
  const to = app.indexOf(end, from);
  assert.ok(to > from, `${start.trim()} ends`);
  return app.slice(from, to + end.length);
}
const line = (re: RegExp) => {
  const m = app.match(re);
  assert.ok(m, `App.svelte has ${re}`);
  return m[0];
};
const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import RepButton from "${src("lib/ui/RepButton.svelte")}";
  import { mkt } from "${src("lib/marketStore.svelte")}";
  import { offerTime, repOffered, repStripOpen } from "${src("lib/core/saleNotice")}";
  import { repCandidates, tradeKey } from "${src("lib/core/trades")}";
  import { accountNotice, accountToldKey, logShowsName, marketSideOf, otherAccount, repByAccount, sessionOfKey, toHold, withMatched, type Held, type MarketSide } from "${src("lib/core/tradeAccount")}";
  import { keepSeen } from "${src("lib/core/upkeep")}";
  import type { TradeLogEntry } from "${src("lib/backend")}";
  import { WAIT_ASKED } from "${src("lib/core/marketErrors")}";
  import { errorText } from "${src("lib/core/errorText")}";
  import { untrack } from "svelte";
  let { page }: { page: any } = $props();
  const settings = page.settings;
  const clock = $derived(page.clock);
  // The game's log as read: its trades' game accounts, by key (\`tradeAccounts\` below).
  const mission = page.mission;
  const logTried = true;
  const settingsLoaded = true;
  const tradeAccounts = new Map<string, string | null>(page.accounts);
  const heldTrades = new Set<string>();
  const logLine = (_level: string, _area: string, text: string) => void page.logged.push(text);
  const notify = async (title: string, body: string, ..._: unknown[]) => void page.notified.push([title, body]);
  const tell = (_kind: string, title: string, body: string) => (page.told.push([title, body]), null);
  // The pause between trades runs at once; the retry is kept, not run.
  const setTimeout = (f: () => void, ms: number) => {
    if (ms === 1500) f();
    else page.retries.push(ms);
    return 0 as never;
  };
${line(/^ {2}const repFailed = .*$/m)}
${line(/^ {2}const REP_RETRY = .*$/m)}
${line(/^ {2}let repRetry: .*$/m)}
${line(/^ {2}let repRunning = false;$/m)}
${line(/^ {2}let repAgain = false;$/m)}
${piece("  async function runAutoRep() {", "\n  }\n")}
${piece("  async function autoRepOnce() {", "\n  }\n")}
${piece("  function tellAccount(", "\n  }\n")}
${piece("  function namedAccounts(", "\n  }\n")}
${piece("  function marketSide(", "\n  }\n")}
${piece("  function holdTrade(", "\n  }\n")}
${piece("  // A game session signed in as warframe.market's in-game name: saved", "\n  });\n")}
${piece("  // Each trade this run's reads of the log showed in another game account", "\n  });\n")}
${piece("  function holdKnown(", "\n  }\n")}
${piece("  function accountOfTrade(", "\n  }\n")}
${piece("  const repDue = $derived.by(", "\n  });\n")}
${piece("  function markRep(", "\n  }\n")}
${line(/^ {2}const givenFor = .*$/m)}
${piece("  function repShown(", "\n  }\n")}
${piece("  async function repFromNotice(", "\n  }\n")}
  page.run = { runAutoRep, autoRepOnce, repFromNotice, retrying: () => repRetry !== null, strip: () => repDue?.t.key ?? null };
</script>

{#each page.notices as n (n.id)}
  {@const r = repShown(n)}
  {#if r}<div class="notice">${line(/<RepButton partner=\{r\.partner\}[^\n]*?\/>/)}</div>{/if}
{/each}
<div class="direct"><RepButton partner="Alpha" text=":)" /></div>
`;
const HARNESS = new URL("./repWords.virtual.svelte", import.meta.url).href;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { mkt } = await import("../src/lib/marketStore.svelte");
const { default: Page, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
// @ts-expect-error: Svelte's client internals have no type declarations
const internal = (await import("svelte/internal/client")) as { proxy: <T>(v: T) => T };
const { document } = await import("./support/dom");

const START = Date.UTC(2026, 11, 4, 12);
const HOUR = 3_600_000;
const user = (name: string): MarketUser => ({ ingameName: name, slug: name.toLowerCase(), reputation: 3, status: "ingame" });
const trade = (key: string, partner: string, at: number): TradeLogEntry => ({ key, at, partner, offered: [], received: [], platOut: 0, platIn: 20 });

// The Rust side's words (src-tauri/src/market.rs, MarketError's Display; marketErrorWords.test.ts
// holds them to it), as a failed give carries them to the page.
const REFUSED = "warframe.market refused it: your account may not be allowed to leave reviews yet, or your sign-in expired (sign out on Orders and in again)";
const FORBIDDEN = "warframe.market rejected the request: 403 Example refusal";
const SERVER_ERROR = "warframe.market rejected the request: 503 <html>Example error 429 Too Many Requests</html>";
const UNREACHABLE = "warframe.market is unreachable: https://api.warframe.market/v1/profile/exampleplayer403/review: Connection Failed: Example";
const WAIT = `${DEFERRED_WORDS} 1795744290000`;

const real = { ...market };
let given: string[];
/** What each give to a partner fails with, by partner (a give to one not named here goes through). */
let fails: Record<string, string>;
beforeEach(() => {
  given = [];
  fails = {};
  market.user = (async (name: string) => user(name)) as never;
  market.myReview = (async () => 0) as never;
  market.giveRep = (async (name: string) => {
    given.push(name);
    if (fails[name]) throw new Error(fails[name]);
  }) as never;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  mkt.users = { alpha: user("Alpha"), bravo: user("Bravo"), cid: user("Cid") };
  mock.timers.enable({ apis: ["Date"], now: START });
});
afterEach(async () => {
  await settle();
  mock.timers.reset();
  Object.assign(market, real);
});

/**
 * The page at START, with `trades` (and a sale's notification for each), automatic +rep `auto`,
 * and the game's log read, every trade made in the game account signed in to warframe.market
 * unless `accounts` says otherwise (by key); `matched`: a game session signed in as warframe.market's
 * name seen before (saved for its account, `accountsMatched`).
 */
function open(trades: TradeLogEntry[] = [], auto = false, accounts: Record<string, string | null | undefined> = {}, matched = true) {
  const notices = trades.map((t) => ({ id: `n-${t.key}`, at: t.at, rep: { key: t.key, partner: t.partner }, kind: "sold", title: "Sold", body: "", read: false }));
  const page = internal.proxy({
    settings: { market: { trades, rep: {} as Record<string, string>, repText: ":)", autoRep: auto, tradesTold: [] as string[], accountsMatched: matched ? ["me"] : [] }, game: { notices }, notifyOptions: { desktop: true } },
    mission: { session: null, session_start: null, trades: [] },
    accounts: trades.flatMap((t) => { const a = t.key in accounts ? accounts[t.key] : "ExamplePlayer"; return a === undefined ? [] : [[t.key, a] as [string, string | null]]; }),
    clock: Date.now(),
    notices,
    told: [] as [string, string][],
    notified: [] as [string, string][],
    retries: [] as number[],
    logged: [] as string[],
    run: null as null | { runAutoRep: () => Promise<void>; autoRepOnce: () => Promise<void>; repFromNotice: (id: string) => Promise<void>; retrying: () => boolean; strip: () => string | null },
  });
  const target = document.body.appendChild(document.createElement("div"));
  const shown = mount(Page, { target, props: { page } });
  flush();
  const button = (where: "notice" | "direct") => target.findAll((e) => e.localName === "div" && e.className === where).flatMap((d) => d.findAll((e) => e.localName === "button"))[0];
  return {
    page,
    target,
    button,
    close() {
      unmount(shown);
      target.remove();
    },
  };
}
const press = async (b: { click: () => void }) => {
  b.click();
  flush();
  await settle();
  flush();
};

// ------------------------------------------------------------------ the +rep button

for (const where of ["direct", "notice"] as const) {
  const shownOn = where === "direct" ? "the button" : "a sale's notification's button";
  const p = () => open([trade("t1", "Alpha", START - HOUR)]);

  test(`${shownOn}: a refusal with status 403 says "refused it", with what may be wrong, beside Try again`, async () => {
    fails = { Alpha: FORBIDDEN };
    const o = p();
    await press(o.button(where));
    const b = o.button(where);
    assert.equal(b.textContent, "Try again");
    assert.equal(b.getAttribute("title"), `Couldn't give +rep: ${REFUSED}`);
    assert.ok(o.target.textContent.includes("warframe.market refused it"), "the short reason beside the button");
    assert.equal(o.target.textContent.includes("rejected the request"), false);
    assert.deepEqual(o.page.settings.market.rep, {}, "nothing recorded");
    o.close();
  });

  test(`${shownOn}: any other error is said in its own words, though stray digits in them read as a status`, async () => {
    for (const text of [SERVER_ERROR, UNREACHABLE]) {
      fails = { Alpha: text };
      const o = p();
      await press(o.button(where));
      assert.equal(o.button(where).getAttribute("title"), `Couldn't give +rep: ${text}`, text);
      assert.equal(o.target.textContent.includes("refused it"), false, text);
      o.close();
    }
  });

  test(`${shownOn}: a wait asked for is said as it came`, async () => {
    fails = { Alpha: WAIT };
    const o = p();
    await press(o.button(where));
    assert.equal(o.button(where).getAttribute("title"), `Couldn't give +rep: ${WAIT}`);
    assert.equal(o.target.textContent.includes("slow down"), false);
    o.close();
  });
}

// ------------------------------------------------------------------ the desktop notification's Give +rep

test("the desktop notification's Give +rep: a refusal with status 403 is told as \"refused it\", and nothing is recorded", async () => {
  fails = { Alpha: FORBIDDEN };
  const o = open([trade("t1", "Alpha", START - HOUR)]);
  await o.page.run!.repFromNotice("n-t1");
  assert.deepEqual(o.page.told, [["Couldn't give Alpha +rep", `${REFUSED}. The sale's notification under the bell still has its +rep button.`]]);
  assert.deepEqual(o.page.notified, [], "no confirmation");
  assert.deepEqual(o.page.settings.market.rep, {});
  o.close();
});

test("the desktop notification's Give +rep: any other error is told in its own words", async () => {
  for (const text of [SERVER_ERROR, UNREACHABLE, WAIT]) {
    fails = { Alpha: text };
    const o = open([trade("t1", "Alpha", START - HOUR)]);
    await o.page.run!.repFromNotice("n-t1");
    assert.deepEqual(o.page.told, [["Couldn't give Alpha +rep", `${text}. The sale's notification under the bell still has its +rep button.`]], text);
    o.close();
  }
});

test("the desktop notification's Give +rep: a give that goes through is recorded and confirmed", async () => {
  const o = open([trade("t1", "Alpha", START - HOUR)]);
  await o.page.run!.repFromNotice("n-t1");
  assert.deepEqual(given, ["Alpha"]);
  assert.deepEqual(o.page.settings.market.rep, { t1: "given" });
  assert.deepEqual(o.page.notified, [["+rep given to Alpha", ""]]);
  assert.deepEqual(o.page.told, []);
  o.close();
});

// ------------------------------------------------------------------ automatic +rep

const AUTO_FAILS = "MyOrbiter tries again later; Stats has a +rep button for that trade.";

test("automatic +rep: a refusal with status 403 is told once as \"refused it\", and the run goes on to the next trade", async () => {
  fails = { Alpha: FORBIDDEN };
  const o = open([trade("t1", "Alpha", START - 2 * HOUR), trade("t2", "Bravo", START - HOUR)], true);
  await o.page.run!.autoRepOnce();
  assert.deepEqual(given, ["Alpha", "Bravo"], "Bravo is tried after Alpha's refusal");
  assert.deepEqual(o.page.told, [["Couldn't give Alpha +rep", `${REFUSED}. ${AUTO_FAILS}`]]);
  assert.deepEqual(o.page.settings.market.rep, { t2: "given" });
  assert.equal(o.page.run!.retrying(), true, "Alpha's trade is tried again later");
  o.close();
});

test("automatic +rep: any other error is told in its own words, and the run goes on to the next trade", async () => {
  for (const text of [SERVER_ERROR, UNREACHABLE]) {
    given = [];
    fails = { Alpha: text };
    const o = open([trade("t1", "Alpha", START - 2 * HOUR), trade("t2", "Bravo", START - HOUR)], true);
    await o.page.run!.autoRepOnce();
    assert.deepEqual(given, ["Alpha", "Bravo"], text);
    assert.deepEqual(o.page.told, [["Couldn't give Alpha +rep", `${text}. ${AUTO_FAILS}`]], text);
    o.close();
  }
});

test("automatic +rep: a wait asked for stops the run, for the trades after it too, and is told once", async () => {
  assert.ok(WAIT_ASKED.test(WAIT));
  fails = { Alpha: WAIT };
  const o = open([trade("t1", "Alpha", START - 2 * HOUR), trade("t2", "Bravo", START - HOUR)], true);
  await o.page.run!.autoRepOnce();
  assert.deepEqual(given, ["Alpha"], "Bravo waits for a later run");
  assert.deepEqual(o.page.told, [["Couldn't give Alpha +rep", `${WAIT}. ${AUTO_FAILS}`]]);
  assert.deepEqual(o.page.settings.market.rep, {});
  assert.deepEqual(o.page.retries, [15 * 60_000 + 1_000], "one retry timer, after the retry time");
  o.close();
});

test("automatic +rep: a sign-in refused, or none, is told as it came and does not stop the run", async () => {
  for (const text of ["warframe.market refused the sign-in; sign in again", "Sign in to warframe.market on Orders first"]) {
    given = [];
    fails = { Alpha: text };
    const o = open([trade("t1", "Alpha", START - 2 * HOUR), trade("t2", "Bravo", START - HOUR)], true);
    await o.page.run!.autoRepOnce();
    assert.deepEqual(given, ["Alpha", "Bravo"], text);
    assert.deepEqual(o.page.told, [["Couldn't give Alpha +rep", `${text}. ${AUTO_FAILS}`]], text);
    o.close();
  }
});

test("automatic +rep: a failed trade is not told again on a later run, and a trade older than a day is left alone", async () => {
  fails = { Alpha: FORBIDDEN };
  const o = open([trade("t1", "Alpha", START - HOUR), trade("t0", "Cid", START - AUTO_REP_WINDOW - HOUR)], true);
  await o.page.run!.autoRepOnce();
  await o.page.run!.autoRepOnce(); // inside the retry time: Alpha is not tried at all
  assert.deepEqual(given, ["Alpha"]);
  assert.equal(o.page.told.length, 1, "told once");
  o.close();
});

test("automatic +rep: none for a trade known to be another game account's, which is marked held; one whose account isn't known gets it as before", async () => {
  const s = "1791972000";
  const o = open(
    [trade(`${s}|10`, "Alpha", START - 3 * HOUR), trade(`${s}|20`, "Alpha", START - 2 * HOUR), trade(`${s}|30`, "Bravo", START - HOUR), trade("1791900000|5", "Cid", START - 4 * HOUR)],
    true,
    { [`${s}|10`]: "SecondAccount", "1791900000|5": null },
  );
  await o.page.run!.autoRepOnce();
  assert.deepEqual(given, ["Cid", "Alpha", "Bravo"], "Cid's account isn't known: given as before; Alpha for this account's own trade, not the other account's older one");
  assert.deepEqual(o.page.settings.market.rep, { "1791900000|5": "given", [`${s}|20`]: "given", [`${s}|30`]: "given" });
  assert.deepEqual(o.page.told.map(([title]) => title), ["Trades not acted on: another game account"], "nothing told for the unknown account");
  assert.ok(o.page.told[0][1].includes("In game: SecondAccount. On warframe.market: ExamplePlayer."), "both names");
  assert.equal(o.page.settings.market.trades.find((t: { key: string }) => t.key === `${s}|10`)?.otherAccount, true, "marked held in the trade history");
  assert.deepEqual(o.page.settings.market.trades.filter((t: { otherAccount?: true }) => t.otherAccount).length, 1, "that one only");
  assert.deepEqual(o.page.logged, [], "a game session this run never read is not counted in MyOrbiter's log");
  await o.page.run!.autoRepOnce();
  assert.deepEqual(given, ["Cid", "Alpha", "Bravo"], "nothing more");
  assert.equal(o.page.told.length, 1, "told once for the game session");
  o.close();
});

test("the +rep offers by hand: none for a trade known to be another game account's, on its notification or on the strip", async () => {
  const s = "1791972000";
  for (const [account, shown] of [["SecondAccount", false], ["exampleplayer\uE000", true], [null, true]] as const) {
    const o = open([trade(`${s}|10`, "Alpha", START - 10 * 60_000)], false, { [`${s}|10`]: account });
    assert.equal(o.button("notice") !== undefined, shown, `the notification's button, ${account}`);
    assert.equal(o.page.run!.strip(), shown ? `${s}|10` : null, `the strip, ${account}`);
    // Marked held in the trade history with nothing switched on (the Stats page and later runs go by it).
    assert.equal(o.page.settings.market.trades[0].otherAccount, shown ? undefined : true, `the mark, ${account}`);
    o.close();
  }
  // The desktop notification's Give +rep gives nothing for it either.
  const o = open([trade(`${s}|10`, "Alpha", START - HOUR)], false, { [`${s}|10`]: "SecondAccount" });
  await o.page.run!.repFromNotice(`n-${s}|10`);
  assert.deepEqual(given, []);
  assert.deepEqual(o.page.settings.market.rep, {});
  o.close();
});

test("a differing name before any game session signed in as warframe.market's name: +rep as before, by hand and by itself, and told once the names could not be compared", async () => {
  const s = "1791972000";
  const hand = open([trade(`${s}|10`, "Alpha", START - 10 * 60_000)], false, { [`${s}|10`]: "SecondAccount" }, false);
  assert.ok(hand.button("notice"), "the notification's button");
  assert.equal(hand.page.run!.strip(), `${s}|10`, "the strip");
  hand.close();
  const o = open([trade(`${s}|10`, "Alpha", START - HOUR)], true, { [`${s}|10`]: "SecondAccount" }, false);
  await o.page.run!.autoRepOnce();
  await o.page.run!.autoRepOnce();
  assert.deepEqual(given, ["Alpha"]);
  assert.deepEqual(o.page.told.map(([title]) => title), ["Trades acted on without checking the game account"], "told once");
  assert.match(o.page.told[0][1], /could not be compared/);
  assert.deepEqual(o.page.settings.market.tradesTold, [`${s}|account-unchecked`], "under the key for \"could not compare\"");
  assert.equal(o.page.settings.market.trades[0].otherAccount, undefined, "not marked held");
  // A match seen later in the same run: the trade is marked, so nothing more is given or offered,
  // but its session is not told its trades were not acted on: they were.
  o.page.settings.market.accountsMatched = ["me"];
  flush();
  assert.equal(o.page.settings.market.trades[0].otherAccount, true, "marked once the match is seen");
  assert.deepEqual(o.page.told.map(([title]) => title), ["Trades acted on without checking the game account"], "no \"not acted on\" for it");
  await o.page.run!.autoRepOnce();
  assert.deepEqual(given, ["Alpha"], "no second +rep");
  assert.equal(o.page.run!.strip(), null, "no offer on the strip");
  o.close();
});

test("a game session signed in as warframe.market's name in this run's reads: the yes is saved for that warframe.market account, and a differing name is held", async () => {
  const s = "1791972000";
  const o = open([trade(`${s}|10`, "Alpha", START - 2 * HOUR), trade(`${s}|20`, "Bravo", START - HOUR)], true, { [`${s}|10`]: "ExamplePlayer", [`${s}|20`]: "SecondAccount" }, false);
  assert.deepEqual(o.page.settings.market.accountsMatched, ["me"], "the account's id, no name");
  assert.deepEqual(o.page.settings.market.trades.map((t: { otherAccount?: true }) => t.otherAccount ?? null), [null, true]);
  await o.page.run!.autoRepOnce();
  assert.deepEqual(given, ["Alpha"]);
  assert.deepEqual(o.page.told.map(([title]) => title), ["Trades not acted on: another game account"]);
  o.close();
});

test("a trade held back stays held after MyOrbiter and the game restart: automatic +rep on, under a day, the log no longer holding its session", async () => {
  const s = "1791972000";
  // Before: held (a match saved for the warframe.market account), with +rep off, and marked.
  const before = open([trade(`${s}|10`, "Alpha", START - HOUR)], false, { [`${s}|10`]: "SecondAccount" });
  assert.equal(before.page.settings.market.trades[0].otherAccount, true);
  // Both restarted: the trade history as the settings file gives it back; the log no longer
  // holds that session (no account known for the trade), and nothing in this run's reads matches.
  const saved = tradesOf(JSON.parse(JSON.stringify(before.page.settings.market.trades)));
  before.close();
  for (const matched of [true, false]) {
    const o = open(saved, true, { [`${s}|10`]: undefined }, matched);
    await o.page.run!.autoRepOnce();
    assert.deepEqual(given, [], `no +rep given (match saved: ${matched})`);
    assert.deepEqual(o.page.settings.market.rep, {});
    assert.deepEqual(o.page.told, [], "told before the restart: nothing again");
    o.close();
  }
  // Automatic +rep off: none offered by hand on the strip, the notification or the desktop notification.
  const o = open(saved, false, { [`${s}|10`]: undefined }, false);
  assert.equal(o.button("notice"), undefined, "the notification's button");
  assert.equal(o.page.run!.strip(), null, "the strip");
  await o.page.run!.repFromNotice(`n-${s}|10`);
  assert.deepEqual(given, []);
  o.close();
});
