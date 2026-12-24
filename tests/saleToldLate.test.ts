// What became of a sale's listing can be known only after its notification went: the log was read
// before the account (signed out, or warframe.market not answering yet). With something left to do
// on Orders it pops up again; else only the entry under the bell says it. Played with the real
// marking and a stand-in for warframe.market. The trades are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SaleTelling } from "../src/lib/core/saleTelling";
import { lateSaleNotice, saleNotice, type SoldLine } from "../src/lib/core/saleNotice";
import { growNotice, logNotice, type Notice } from "../src/lib/notices";
import { markTrades, tradeKey, tradesToMark } from "../src/lib/core/trades";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { salesFromTrade } from "../src/lib/core/trades";
import type { Trade } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";

const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const NOW = AT * 1000 + 600_000;
const index = indexItems([{ id: "gem", slug: "gem", gameRef: "/Gem", name: "Example Gem", maxRank: null, subtypes: null, tags: ["gem"] } as MarketItem]);
const up: MyOrder = { id: "g", itemId: "gem", type: "sell", platinum: 20, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null };
const t: Trade = { uptime: 100, at: AT, partner: "ExampleBuyer", offered: [{ name: "Example Gem", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: 20 };
const key = tradeKey(SESSION, t);
const signedOut = { linked: false, autoTrades: true, loading: true };

/** One run of MyOrbiter: its bell, its pop-ups, and what App.svelte does with a sale. `told`: saved, so kept across runs. */
function run(told = new Set<string>(), bell: Notice[] = []) {
  const popped: Notice[] = [];
  const r = {
    bell,
    popped,
    told,
    telling: new SaleTelling({
      toldBefore: (k) => told.has(k),
      late: (id, trade, lines) => {
        const { again, ...say } = lateSaleNotice(trade, lines);
        if (!again) return void (r.bell = r.bell.map((x) => (x.id === id ? { ...x, body: say.body, to: say.to } : x)));
        r.bell = growNotice(r.bell, id, { at: NOW, kind: "sold", ...say });
        popped.push(r.bell[0]);
      },
    }),
    /** The notification effect and tellSale. */
    async tell() {
      if (told.has(key)) return;
      told.add(key);
      const lines = await r.telling.linesFor(key, signedOut, async () => {});
      const { title, body } = saleNotice(t, lines);
      r.bell = logNotice(r.bell, { at: NOW, kind: "sold", title, body });
      popped.push(r.bell[0]);
      r.telling.told(key, r.bell[0].id);
    },
    /** The account is there: the trade effect, with the log first read before. */
    async mark(orders: MyOrder[], when: "before" | "since") {
      const sent: string[] = [];
      let sales: Sale[] = [];
      const first = when === "before" ? { at: NOW - 5000, had: new Set([key]) } : { at: AT * 1000 - 5000, had: new Set<string>() };
      const { before, recent } = tradesToMark([t], SESSION, [], NOW, true, false, first);
      const acting = [...before, ...recent];
      assert.equal(acting.length, 1);
      r.telling.start(key);
      await markTrades(acting, SESSION, {
        sales: () => sales,
        setSales: (s) => (sales = s),
        seen: () => {},
        salesOf: (x) => salesFromTrade(x, orders, index),
        orders: () => orders,
        sold: async (o, n) => (sent.push(o.id), { quantity: n }),
        outcome: (k, lines) => r.telling.outcome(k, t, lines),
        failed: (_k, e) => assert.fail(String(e)),
        now: () => NOW,
      }, new Set(before.map((x) => tradeKey(SESSION, x))));
      return { sent, sales };
    },
  };
  return r;
}

test("the log read before the account: the listing left up is told in a second pop-up, on the same entry, and opens Orders", async () => {
  const r = run();
  await r.tell();
  assert.equal(r.popped.length, 1);
  assert.equal(r.popped[0].body, "", "nothing known of the listing yet");
  const { sent, sales } = await r.mark([up], "before");
  assert.deepEqual([sent, sales.length], [[], 1], "logged, its listing left");
  assert.equal(r.popped.length, 2, "it pops up again");
  assert.match(r.popped[1].body, /left listed on warframe\.market/);
  assert.equal(r.popped[1].to, "market");
  assert.notEqual(r.popped[1].title, r.popped[0].title, "not to be read as a second sale");
  assert.equal(r.bell.length, 1, "one entry for one trade");
  assert.deepEqual([r.bell[0].id, r.bell[0].read, r.bell[0].body], [r.popped[0].id, false, r.popped[1].body]);
});

test("a late outcome with nothing left to do is only written on the entry", async () => {
  for (const [orders, when, says] of [[[up], "since", /^Marked sold/], [[], "before", /wasn't listed/]] as const) {
    const r = run();
    await r.tell();
    await r.mark([...orders], when);
    assert.equal(r.popped.length, 1);
    assert.match(r.bell[0].body, says);
  }
});

test("told signed out, then MyOrbiter started again signed in: the listing left up is still told", async () => {
  const first = run();
  await first.tell();
  const again = run(first.told, first.bell);
  await again.tell();
  await again.mark([up], "before");
  assert.equal(again.popped.length, 1);
  assert.match(again.popped[0].body, /left listed on warframe\.market/);
});

test("the entry cleared from the bell meanwhile: what is left to do is told all the same", async () => {
  const r = run();
  await r.tell();
  r.bell = [];
  await r.mark([up], "before");
  assert.equal(r.popped.length, 2);
  assert.equal(r.bell.length, 1);
});

test("an outcome in time, or while the notification looks its buyer up, is said once in the first pop-up", async () => {
  const lines: SoldLine[] = [{ ...t.offered[0], outcome: "left before" }];
  const late: string[] = [];
  const make = () => new SaleTelling({ toldBefore: () => true, late: (_i, x) => void late.push(x.partner) });
  // Marked before the notification asked (toldBefore is false until it does).
  const a = new SaleTelling({ toldBefore: () => false, late: () => assert.fail("not late") });
  a.start(key);
  a.outcome(key, t, lines);
  assert.equal(await a.linesFor(key, signedOut, async () => {}), lines);
  // Being marked: waited for.
  const b = make();
  b.start(key);
  const waited = b.linesFor(key, signedOut, async () => {});
  setTimeout(() => b.outcome(key, t, lines), 5);
  assert.equal(await waited, lines);
  // Not waited for, but there by the time the buyer was looked up.
  const c = make();
  assert.equal(await c.linesFor(key, signedOut, async () => c.outcome(key, t, lines)), lines);
  // Recorded as told, its notification just starting: the outcome lands before it asks.
  const e = make();
  e.expect(key);
  e.outcome(key, t, lines);
  assert.equal(await e.linesFor(key, signedOut, async () => {}), lines);
  // The kind is off (no entry): nothing is told late either.
  const d = make();
  await d.linesFor(key, signedOut, async () => {});
  d.told(key, null);
  d.outcome(key, t, lines);
  assert.deepEqual(late, []);
});

test("App.svelte tells sales through it, and a late one that needs the player pops up", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /new SaleTelling\(\{ toldBefore: \(key\) => settings\.market\.tradesTold\.includes\(key\), late: tellSaleLate \}\)/);
  assert.match(app, /saleTelling\.expect\(key\(t\)\);\s*void tellSale\(t, key\(t\)\);/, "in the same step as the trade is recorded as told");
  const late = /function tellSaleLate\([\s\S]*?\n  \}/.exec(app)?.[0] ?? "";
  assert.match(late, /lateSaleNotice\(t, lines\)/);
  assert.match(late, /growNotice\(/);
  assert.match(late, /void popUp\(/);
});
