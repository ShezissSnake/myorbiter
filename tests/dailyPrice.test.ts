// The daily price is one figure for two things: what an item sold for that day, or what sellers ask
// for it when few sold. Where the file shows that none sold, it is called what sellers ask; where it
// can't be told, the words say both. A relic's always comes from sales.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { DAILY_PRICE, dailyPriceTitle, priceIs } from "../src/lib/core/dailyPrice";
import type { Bundle } from "../src/lib/core/types";

const model = (trade_rate: Record<string, [number, number, string]> | undefined, dump_date: string | undefined = "2026-12-22") =>
  buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: { Asked: 45, Sold: 10, "Axi A1 Relic": 5 }, trade_rate, dump_date } } as unknown as Bundle);

test("no sale in the day's file: the price is what sellers ask", () => {
  assert.equal(priceIs(model({ Sold: [4, 9, "2026-12-22"] }), "Asked"), "asked", "none in any file read");
  assert.equal(priceIs(model({ Asked: [0.3, 9, "2026-12-20"], Sold: [4, 9, "2026-12-22"] }), "Asked"), "asked", "last sold two days before this file's");
  assert.equal(priceIs(model({ Asked: [2, 1, "2026-12-22"] }), "Asked"), "asked", "first seen selling in this file, and only two did: under the three a sale price takes");
});

test("some sold that day: which of the two it is isn't known, and isn't guessed", () => {
  assert.equal(priceIs(model({ Asked: [3, 1, "2026-12-22"] }), "Asked"), "either");
  assert.equal(priceIs(model({ Asked: [0.3, 9, "2026-12-22"] }), "Asked"), "either");
});

test("no trade counts, or counts without a date, say nothing about it", () => {
  assert.equal(priceIs(model(undefined), "Asked"), "either");
  assert.equal(priceIs(model({}), "Asked"), "either");
  assert.equal(priceIs(model({ Asked: [0.3, 9, ""], Sold: [4, 9, ""] }), "Asked"), "either");
  assert.equal(priceIs(buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: { Asked: 45 }, trade_rate: { Asked: [1, 4, "2026-12-20"] } } } as unknown as Bundle), "Asked"), "either");
});

test("a relic's price comes from sales alone", () => {
  assert.equal(priceIs(model({ Sold: [4, 9, "2026-12-22"] }), "Axi A1 Relic"), "sold");
});

test("the words for each", () => {
  const m = model({ Sold: [4, 9, "2026-12-22"] });
  assert.match(DAILY_PRICE, /what it sold for, or what sellers ask when few sold/);
  assert.equal(dailyPriceTitle(m, "Sold"), "The daily price on warframe.market: what it sold for, or what sellers ask when few sold");
  assert.equal(dailyPriceTitle(m, "Asked"), "The daily price on warframe.market: what sellers ask, as none or too few sold that day");
  assert.equal(dailyPriceTitle(m, "No Price Known"), DAILY_PRICE, "nothing is said of sellers for a price that isn't there");
  assert.equal(dailyPriceTitle(m, "Axi A1 Relic"), "What it sold for lately on warframe.market");
});
