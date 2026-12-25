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
// `runAutoRep`, `planRepRetry`, `autoRepOnce`, `markRep` and its notification's RepButton tag are taken from its
// source into a small component with the state they read (the settings, a `tell` that keeps what
// it is told, a `setTimeout` that runs the pause between trades at once and keeps the retry).
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { market, type MarketUser } from "../src/lib/backend";
import { DEFERRED_WORDS, WAIT_ASKED } from "../src/lib/core/marketErrors";
import { AUTO_REP_WINDOW } from "../src/lib/core/trades";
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
  import { offerTime, repOffered } from "${src("lib/core/saleNotice")}";
  import { autoRepRun, repCandidates } from "${src("lib/core/trades")}";
  import { repRetryIn } from "${src("lib/core/repRetry")}";
  import { WAIT_ASKED } from "${src("lib/core/marketErrors")}";
  import { errorText } from "${src("lib/core/errorText")}";
  let { page }: { page: any } = $props();
  const settings = page.settings;
  const clock = $derived(page.clock);
  const logLine = (..._: unknown[]) => {};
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
${piece("  function planRepRetry() {", "\n  }\n")}
${piece("  async function autoRepOnce() {", "\n  }\n")}
${line(/^ {2}const repWhyLogged = .*$/m)}
${piece("  function repFailureLogged(", "\n  }\n")}
${piece("  function markRep(", "\n  }\n")}
${line(/^ {2}const givenFor = .*$/m)}
${piece("  function repShown(", "\n  }\n")}
${piece("  async function repFromNotice(", "\n  }\n")}
  page.run = { runAutoRep, autoRepOnce, repFromNotice, retrying: () => repRetry !== null };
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
const trade = (key: string, partner: string, at: number) => ({ key, at, partner, offered: [], received: [], platOut: 0, platIn: 20 });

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

/** The page at START, with `trades` (and a sale's notification for each), automatic +rep `auto`. */
function open(trades: ReturnType<typeof trade>[] = [], auto = false) {
  const notices = trades.map((t) => ({ id: `n-${t.key}`, at: t.at, rep: { key: t.key, partner: t.partner }, kind: "sold", title: "Sold", body: "", read: false }));
  const page = internal.proxy({
    settings: { market: { trades, rep: {} as Record<string, string>, repText: ":)", autoRep: auto }, game: { notices }, notifyOptions: { desktop: true } },
    clock: Date.now(),
    notices,
    told: [] as [string, string][],
    notified: [] as [string, string][],
    retries: [] as number[],
    run: null as null | { runAutoRep: () => Promise<void>; autoRepOnce: () => Promise<void>; repFromNotice: (id: string) => Promise<void>; retrying: () => boolean },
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

const RETRY = 15 * 60_000;
/** A page whose trades with Alpha and Bravo both failed at START, now a second past their retry time. */
async function bothDue() {
  fails = { Alpha: FORBIDDEN, Bravo: FORBIDDEN };
  const o = open([trade("t1", "Alpha", START - 2 * HOUR), trade("t2", "Bravo", START - HOUR)], true);
  await o.page.run!.runAutoRep();
  assert.equal(o.page.retries.at(-1), RETRY + 1_000);
  mock.timers.setTime(START + RETRY + 1_000);
  given = [];
  return o;
}

test("automatic +rep: after a wait asked for, a trade already due is not tried by a run a second later, but with the next retry", async () => {
  const o = await bothDue();
  fails = { Alpha: WAIT };
  await o.page.run!.runAutoRep();
  assert.deepEqual(given, ["Alpha"], "the wait stops the run before Bravo");
  assert.equal(o.page.retries.at(-1), RETRY + 1_000, "the next run is a retry time away, not at once");
  assert.equal(o.page.told.length, 2, "nothing more is told: both failures were told on the first run");
  // A trade made meanwhile gets its own run: it is tried, Bravo's still waits.
  mock.timers.setTime(Date.now() + 2 * 60_000);
  o.page.settings.market.trades = [trade("t3", "Cid", Date.now()), ...o.page.settings.market.trades];
  given = [];
  await o.page.run!.runAutoRep();
  assert.deepEqual(given, ["Cid"], "the new trade's run doesn't try Bravo early");
  assert.equal(o.page.retries.at(-1), RETRY + 1_000 - 2 * 60_000, "the retry stays when it was");
  mock.timers.setTime(Date.now() + o.page.retries.at(-1)!);
  given = [];
  fails = {};
  await o.page.run!.runAutoRep();
  assert.deepEqual(given, ["Alpha", "Bravo"], "both on the retry");
  assert.deepEqual(o.page.settings.market.rep, { t1: "given", t2: "given", t3: "given" });
  o.close();
});

test("automatic +rep: a trade that comes in during a run a wait stops doesn't get the due ones tried at once", async () => {
  const o = await bothDue();
  fails = { Alpha: WAIT };
  const give = market.giveRep;
  market.giveRep = (async (name: string, text: string) => {
    if (name === "Alpha") {
      o.page.settings.market.trades = [trade("t3", "Cid", Date.now()), ...o.page.settings.market.trades];
      void o.page.run!.runAutoRep(); // the new trade's run, asked for while this one goes
    }
    return give(name, text);
  }) as never;
  await o.page.run!.runAutoRep();
  assert.deepEqual(given, ["Alpha", "Cid"], "the run after it tries the new trade only");
  assert.equal(o.page.retries.at(-1), RETRY + 1_000);
  o.close();
});

test("automatic +rep: after a wait asked for, a trade not yet due keeps its own retry time", async () => {
  fails = { Alpha: FORBIDDEN, Bravo: FORBIDDEN, Cid: FORBIDDEN };
  const o = open([trade("t1", "Alpha", START - 2 * HOUR), trade("t2", "Bravo", START - HOUR)], true);
  await o.page.run!.runAutoRep();
  // Cid's trade fails five minutes before Alpha's and Bravo's are tried again.
  mock.timers.setTime(START + RETRY - 5 * 60_000);
  o.page.settings.market.trades = [trade("t3", "Cid", Date.now()), ...o.page.settings.market.trades];
  given = [];
  await o.page.run!.runAutoRep();
  assert.deepEqual(given, ["Cid"]);
  mock.timers.setTime(START + RETRY + 1_000);
  given = [];
  fails = { Alpha: WAIT };
  await o.page.run!.runAutoRep();
  assert.deepEqual(given, ["Alpha"]);
  assert.equal(o.page.retries.at(-1), 10 * 60_000, "Cid's retry, a second past its own 15 minutes");
  mock.timers.setTime(Date.now() + 10 * 60_000);
  given = [];
  fails = {};
  await o.page.run!.runAutoRep();
  assert.deepEqual(given, ["Cid"], "Alpha and Bravo wait out theirs");
  assert.equal(o.page.retries.at(-1), 5 * 60_000 + 1_000);
  o.close();
});

test("automatic +rep: two trades that failed seconds apart in one run: a wait asked for on the first's retry holds the second too", async () => {
  // Each give takes its time, so Bravo's failure comes 2.5 s after Alpha's, as in the app.
  const takes: Record<string, number> = { Alpha: 400, Bravo: 2_500 };
  const give = market.giveRep;
  market.giveRep = (async (name: string, text: string) => {
    mock.timers.setTime(Date.now() + takes[name]);
    return give(name, text);
  }) as never;
  const nextRun = async () => {
    mock.timers.setTime(Date.now() + o.page.retries.at(-1)!);
    given = [];
    await o.page.run!.runAutoRep();
  };
  fails = { Alpha: FORBIDDEN, Bravo: FORBIDDEN };
  const o = open([trade("t1", "Alpha", START - 2 * HOUR), trade("t2", "Bravo", START - HOUR)], true);
  await o.page.run!.runAutoRep();
  const bravoDue = Date.now() + RETRY;
  fails = { Alpha: WAIT };
  await nextRun();
  assert.deepEqual(given, ["Alpha"]);
  assert.ok(Date.now() < bravoDue, "Bravo's retry is still a moment away at the wait");
  assert.equal(o.page.retries.at(-1), RETRY + 1_000, "no run seconds later for Bravo");
  fails = {};
  await nextRun();
  assert.deepEqual(given, ["Alpha"]);
  await nextRun();
  assert.deepEqual(given, ["Bravo"]);
  assert.ok(Date.now() - takes.Bravo >= bravoDue + 1_000 + RETRY, "a retry time after the run it would have had, no sooner");
  assert.deepEqual(o.page.settings.market.rep, { t1: "given", t2: "given" });
  o.close();
});
