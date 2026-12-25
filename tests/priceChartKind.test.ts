// The price chart draws one size or kind of an item and names it: a fish's sizes, a part sold built
// and as a blueprint and a relic's refinements each sell at their own price, and a line through all
// of them moves when nobody's price did.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as priceTrend from "../src/lib/core/priceTrend";
import type { PricePoint } from "../src/lib/core/priceTrend";

const { historyTitle, noHistoryLine, trend, trendWords } = priceTrend;
const chartOf = (priceTrend as Record<string, unknown>).chartOf as (points: PricePoint[], rank: number | null, subtype: string | null, first: string | null) => { days: priceTrend.Day[]; kind: string | null };

const NOW = Date.parse("2026-11-20T00:00:00Z");
const DAY = 86_400_000;
const pt = (ago: number, median: number, volume: number, subtype: string | null, rank: number | null = null): PricePoint => ({ at: new Date(NOW - ago * DAY).toISOString(), median, volume, min: median, max: median, rank, subtype });
/** Five weeks of a fish whose small one stays at 2p and whose large one stays at 10p; more large ones sold this week. */
const fish = Array.from({ length: 35 }, (_, i) => [pt(i + 1, 2, 10, "small"), pt(i + 1, 10, i < 7 ? 40 : 2, "large")]).flat();

test("with no size named, the chart draws the item's first one, and neither price moved", () => {
  const c = chartOf(fish, null, null, "small");
  assert.equal(c.kind, "small");
  assert.ok(c.days.length === 35 && c.days.every((d) => d.median === 2), "only the small one's days");
  assert.equal(trendWords(trend(c.days, NOW)), "Steady this week");
});

test("the size named is the one drawn", () => {
  const c = chartOf(fish, null, "large", "small");
  assert.equal(c.kind, "large");
  assert.ok(c.days.every((d) => d.median === 10));
  assert.equal(trendWords(trend(c.days, NOW)), "Steady this week");
});

test("an item whose kinds the item list doesn't have still gets one line, never a mix", () => {
  const c = chartOf(fish, null, null, null);
  assert.equal(new Set(c.days.map((d) => d.median)).size, 1);
  assert.ok(c.kind === "small" || c.kind === "large");
  assert.equal(chartOf([pt(1, 9, 1, "radiant"), pt(1, 3, 1, "intact")], null, null, null).kind, "intact", "a relic's is intact");
});

test("a kind nobody sold has no days, and another kind's aren't drawn for it", () => {
  const c = chartOf([pt(1, 10, 3, "crafted")], null, null, "blueprint");
  assert.deepEqual(c, { days: [], kind: "blueprint" });
});

test("an item without kinds has none to name", () => {
  assert.deepEqual([chartOf([pt(1, 5, 1, null)], null, null, null).kind, chartOf([], null, null, "small").kind], [null, null]);
  assert.equal(chartOf([pt(1, 5, 1, null)], null, null, "small").days.length, 1, "days warframe.market gives without a kind are still drawn");
});

test("the title and the empty line name the kind", () => {
  const title = historyTitle as (rank: number | null, kind?: string | null) => string;
  const none = noHistoryLine as (known: boolean, rank: number | null, kind?: string | null) => string;
  assert.equal(title(null, "small"), "Sold for, last 90 days (small)");
  assert.equal(title(0, "regular"), "Unranked copies sold for, last 90 days (regular)");
  assert.equal(title(null, null), "Sold for, last 90 days");
  assert.equal(none(false, null, "blueprint"), "No price history for this kind (blueprint) in the last 90 days.");
  const panel = readFileSync("src/lib/ui/PriceHistory.svelte", "utf8");
  assert.match(panel, /chartOf\(points, r, subtype, it\.subtypes\?\.\[0\] \?\? null\)/, "the panel falls back on the item's first kind");
  assert.match(panel, /historyTitle\(drawn, kind\)/);
  assert.match(panel, /noHistoryLine\(known, drawn, kind\)/);
});
