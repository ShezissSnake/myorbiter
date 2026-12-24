// Find anything (Ctrl+K): a run of spaces in what's typed counts as one, as the list filters do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupHits, pageHits } from "../src/lib/core/lookup";
import { PAGES, pagesFor } from "../src/lib/pages";

const all = ["Mesa Prime", "Mesa Prime Blueprint", "Mesa Prime Chassis Blueprint", "Mesa", "Axi A1 Relic"].map((name) => ({ name }));
const names = (text: string) => lookupHits(all, text).map((h) => h.name);

test("two spaces, a tab or a pasted run of spaces find what one space finds", () => {
  const one = names("mesa prime");
  assert.deepEqual(one, ["Mesa Prime", "Mesa Prime Blueprint", "Mesa Prime Chassis Blueprint"]);
  assert.deepEqual(names("mesa  prime"), one);
  assert.deepEqual(names(" mesa \t prime  "), one);
  assert.deepEqual(names("prime   chassis"), ["Mesa Prime Chassis Blueprint"]);
});

test("the ranking is kept: start of the name, then a word, then anywhere; nothing for blank", () => {
  assert.deepEqual(names("mesa"), ["Mesa", "Mesa Prime", "Mesa Prime Blueprint", "Mesa Prime Chassis Blueprint"]);
  assert.deepEqual(names("a1"), ["Axi A1 Relic"]);
  assert.deepEqual(names("   "), []);
});

// Pages: by name or by the line on what they're for, after the items and never crowded out by them.
const pages = PAGES.map((p) => ({ ...p, name: p.label }));
const found = (text: string, of = pages) => pageHits(of, text).map((p) => p.name);

test("a page is found by its name or any part of it, the name's start first", () => {
  assert.equal(found("planner")[0], "Planner");
  assert.equal(found("stats")[0], "Stats");
  for (const p of PAGES) {
    assert.equal(found(p.label)[0], p.label, "its whole name puts it first");
    for (let from = 0; from < p.label.length - 2; from++) {
      const part = p.label.slice(from, from + 3);
      if (part.trim().length === 3) assert.ok(found(part.toUpperCase()).includes(p.label), `"${part}" finds ${p.label}`);
    }
  }
  assert.deepEqual(found("  sell \t spares "), ["Sell spares"]);
});

test("a page is found by the words of its line, after the pages whose name matches", () => {
  for (const p of PAGES) for (const w of p.hint.match(/[\p{L}\d]{2,}/gu) ?? []) assert.ok(found(w).includes(p.label), `"${w}" finds ${p.label}`);
  assert.deepEqual(found("vosfor"), ["Arcanes"]);
  assert.deepEqual(found("prime sets you"), ["Sets"]);
  assert.equal(found("relics")[0], "Relics");
  assert.ok(found("relics").includes("Planner"), "its line speaks of relics");
  assert.deepEqual(found("osfor"), [], "the middle of a word in the line isn't what it says");
});

test("one letter goes by the names alone; nothing typed, no page", () => {
  assert.ok(found("w").length > 0);
  for (const n of found("w")) assert.match(n, /w/i);
  assert.deepEqual(found("   "), []);
  assert.deepEqual(found("no page says this"), []);
});

test("only the pages the platform has, by the line it shows there", () => {
  const console = pagesFor(true).map((p) => ({ ...p, name: p.label }));
  assert.deepEqual(found("planner", console), []);
  assert.deepEqual(found("stats", console), []);
  assert.deepEqual(found("varzia", console), ["Home"]);
  assert.deepEqual(found("mastery", console), [], "Home's line on a console has no mastery");
});
