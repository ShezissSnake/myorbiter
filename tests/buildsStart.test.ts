// The Builds landing with nothing picked: Your builds comes before Your most built, and a figure is
// drawn for your gear only when it was read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formaOn } from "../src/lib/core/builds/forma";

const src = readFileSync(new URL("../src/lib/tabs/Builds.svelte", import.meta.url), "utf8");

test("no copy read is no Forma figure; a read copy with none is 0", () => {
  const of = (copy: object | null, gearOld = false) => formaOn({ gear: copy ? [{ type: "/Test/Rhino", ...copy }] : null, gearOld } as never, "/Test/Rhino");
  assert.equal(of(null), null);
  assert.equal(formaOn({ gear: [], gearOld: false } as never, "/Test/Rhino"), null);
  assert.equal(of({ p: 0, f: 0 }), 0);
  assert.equal(of({ f: 0 }), 0);
  assert.equal(of({ p: 3, f: 1 }), 3);
  // From a list older than the inventory, or a copy not read whole: what it shows, and never none.
  assert.equal(of({ p: 3, f: 1 }, true), 3);
  assert.equal(of({ p: 0, f: 0 }, true), null);
  assert.equal(of({ p: 0, f: 0, odd: true }), null);
});

test("the landing draws Your builds before the most built, and no figure it doesn't have", () => {
  const yours = src.indexOf("<YourBuilds groups=");
  assert.ok(yours > 0 && yours < src.indexOf("{startTitle}</h2>"));
  const drawn = [...src.matchAll(/\{r\.fig\}/g)];
  assert.ok(drawn.length >= 2);
  for (const m of drawn) assert.match(src.slice(Math.max(0, m.index - 80), m.index), /\{#if r\.fig != null\}/);
});

test("with nothing to rank by, the heading claims no most", () => {
  assert.match(src, /const unranked = \$derived\(mostBuilt\.every\(\(r\) => r\.fig == null\)\)/);
  assert.match(src, /unranked \? "Start with something you own" : "Your most built"/);
  assert.match(src, /unranked \? "More of yours" : "Also often built"/);
});

test("New build asks for anything: a kind picked earlier under Browse by kind is cleared", () => {
  const body = src.slice(src.indexOf("function newBuild()"), src.indexOf("function openBuild("));
  assert.match(body, /wantNew = true;[\s\S]*browse = null;[\s\S]*picker\?\.focus\(\)/);
});
