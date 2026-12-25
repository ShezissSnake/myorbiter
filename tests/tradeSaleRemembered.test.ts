// A trade's sale and the listing it is matched to (core/trades.ts, core/soldMarks.ts): a price far
// from the asked one marks no listing, and a Sold whose answer never came, or that closing the app
// cut off, is remembered as not known so it isn't sent again blind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { salesFromTrade } from "../src/lib/core/trades";
import { indexItems } from "../src/lib/core/market";
import { pendingAtStart, markTradeSale } from "../src/lib/core/soldMarks";

const index = indexItems([{ id: "it", slug: "it", gameRef: "/it", name: "Example Mod", maxRank: null, subtypes: null, tags: ["mod"] }] as never);
const order = { id: "o", itemId: "it", type: "sell", platinum: 10, quantity: 1, rank: null, subtype: null, visible: true, updatedAt: null } as never;
const trade = (p: number) => ({ uptime: 1, at: 1, partner: "ExamplePlayer", offered: [{ name: "Example Mod", rank: null, count: 1 }], received: [], platinum_offered: 0, platinum_received: p }) as never;

test("a trade paid at over twice, or under half, what the listing asks marks no listing", () => {
  assert.equal(salesFromTrade(trade(20), [order], index)![0].order?.id, "o");
  assert.equal(salesFromTrade(trade(21), [order], index)![0].order, null);
  assert.equal(salesFromTrade(trade(4), [order], index)![0].order, null);
});

const L = { id: "o1", name: "Example Mod", rank: null, subtype: null };
type Kept = { unmarked?: { unclear?: unknown } }[];
/** One press of Sold for a trade's sale, warframe.market giving no answer: what was kept and sent. */
const press = async (sales: never[]) => {
  let kept = sales;
  let sent = 0;
  const io = {
    sales: () => kept,
    setSales: (s: never[]) => (kept = s),
    out: new Set<string>(),
    now: () => 2_000,
    read: async () => {},
    orders: () => [{ id: "o1", quantity: 1 }],
    unclear: () => true,
    close: async (n: number, failed: (why: string) => void) => {
      sent += n;
      failed("timeout");
      return null;
    },
  };
  await markTradeSale(L, 1, { working: "", done: "" }, io as never).catch(() => {});
  return { kept: kept as unknown as Kept, sent };
};
const sale = (unmarked: object) => [{ at: 1_000, item: "Example Mod", rank: null, quantity: 1, platinum: 10, trade: "s|1", unmarked }] as never[];

test("a Sold for a trade whose answer is lost is remembered as not known", async () => {
  const r = await press(sale({ listing: "o1", count: 1, at: 1_000 }));
  assert.equal(r.sent, 1);
  assert.ok(r.kept[0].unmarked?.unclear);
});

test("the app closed while a trade was being marked: at the next start the Sold isn't sent blind", async () => {
  const start = pendingAtStart(sale({ listing: "o1", count: 1, at: 1_000, pending: true }), 1_500)!;
  const r = await press(start.sales as never[]);
  assert.equal(r.sent, 0);
});
