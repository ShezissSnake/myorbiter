// Home's Ready to list gives the same figures as before its working-out moved into core: the card's
// block of code as it is on origin/main and as it is in this tree, each run as written (TypeScript
// types taken off, Svelte's $derived and Home's whileShown run at once), on the demo account under
// several choices and on the made-up lines of tests/readyToList.test.ts.
// Kept for the branch that moves it: once origin/main has the new block, there is nothing older to
// compare with, and the test says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { buildModel, type Model } from "../src/lib/core/model";
import { BULK_KINDS, catOfItem, catOfTarget, KIND_LABEL, minimumForItem, resolve, sellTargets } from "../src/lib/core/bulk";
import { indexItems, type MarketIndex, type MyOrder } from "../src/lib/core/market";
import { defaultSparesRules, minimumFor, SPARE_CATEGORIES, type SparesRules } from "../src/lib/core/sparesRules";
import { sellableCopies, UNKNOWN_TRADES_PER_DAY } from "../src/lib/core/spares";
import { worthSelling } from "../src/lib/core/worthSelling";
import { worthATrade } from "../src/lib/core/advice";
import { homeSellRules, listsWorthKind, notListedYet, readyToList } from "../src/lib/core/readyToList";
import { defaultAdvice, defaultMarketSettings } from "../src/lib/backend";
import { fixtureMinimums, fixtureModel, fixtureOrders, fixtureTargets, fixtureWorth } from "./support/readyToListFixtures";

const FROM = "// ------------------------------------------------------------ ready to list";
const TO = "// ------------------------------------------------------------ fissures";
const HOME = "src/lib/tabs/Home.svelte";

/** The card's block of a Home.svelte, made into a function of what it reads. */
function cardCode(svelte: string, where: string) {
  const a = svelte.indexOf(FROM);
  const b = svelte.indexOf(TO);
  assert.ok(a > 0 && b > a, `${where}: Ready to list's block`);
  let block = svelte.slice(a, b);
  // $derived runs at once here, not when read: a constant the block declares after its first use
  // (WORTH_CAT, on main) goes first, as it would be by the time Svelte reads it.
  const late = block.match(/^ {2}const WORTH_CAT\b.*\n/m);
  if (late) block = late[0] + block.replace(late[0], "");
  const js = ts.transpileModule(block, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const names = Object.keys(scope({} as never));
  const run = new Function(...names, `${js}\nreturn { worthy, under, underMin, underSplit, byKind, unlisted, listsPart: listsKind("part"), ticked };`);
  return (s: Scope) => {
    const v = scope(s);
    return run(...names.map((n) => v[n as keyof typeof v]));
  };
}

interface Scope {
  model: Model;
  settings: { advice: ReturnType<typeof defaultAdvice>; market: ReturnType<typeof defaultMarketSettings> };
  index: MarketIndex | null;
  item: (id: string) => { name: string } | undefined;
  orders: Pick<MyOrder, "itemId" | "rank" | "quantity" | "visible">[];
  worthSelling?: typeof worthSelling;
  sellTargets?: typeof sellTargets;
}
const derived = Object.assign(<T>(x: T) => x, { by: <T>(f: () => T) => f() });
/** Every name either block reads: the page's props and stores, and what it imports. */
const scope = (s: Scope) => ({
  $derived: derived,
  whileShown: (_key: string, f: () => unknown) => f,
  model: s.model,
  settings: s.settings,
  mkt: { index: s.index, item: s.item },
  drops: { recent: new Map<string, number>() },
  orders: s.orders,
  worthSelling: s.worthSelling ?? worthSelling,
  sellTargets: s.sellTargets ?? sellTargets,
  BULK_KINDS, KIND_LABEL, catOfItem, catOfTarget, minimumForItem, resolve, minimumFor, SPARE_CATEGORIES, sellableCopies, UNKNOWN_TRADES_PER_DAY, worthATrade, notListedYet,
  homeSellRules, listsWorthKind, readyToList,
});

function mainHome(): string {
  const home = execFileSync("git", ["show", `origin/main:${HOME}`], { encoding: "utf8" });
  assert.ok(home.includes("const candidates = $derived(["), "origin/main already works Ready to list out in core: this branch's comparison has nothing older to compare with");
  return home;
}

const demo = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));

test("Ready to list: the same figures as main's page code, on the demo account under several choices", () => {
  const before = cardCode(mainHome(), "origin/main");
  const after = cardCode(readFileSync(new URL(`../${HOME}`, import.meta.url), "utf8"), "this tree");
  const model = buildModel(demo("dev-bundle.json"), undefined, null, null, null, demo("dev-recipe-data.json"));
  const index = indexItems(demo("dev-market-items.json"));
  const orders = (demo("dev-market.json").orders as MyOrder[]).filter((o) => o.type === "sell");
  assert.ok(orders.length);
  const rules: [string, (r: SparesRules) => void][] = [
    ["the usual", () => {}],
    ["prime parts loose only", (r) => (r.prime.sellAs = "parts")],
    ["prime sets only", (r) => (r.prime.sellAs = "sets")],
    ["every spare arcane copy", (r) => (r.arcanes.which = "any")],
    ["no mods", (r) => (r.mods.on = false)],
    ["every row ticked", (r) => { for (const c of SPARE_CATEGORIES) r[c].on = true; }],
  ];
  const minimums: [string, { minPrice: number; minByCategory: Record<string, number> }][] = [
    ["the usual minimums", { minPrice: 10, minByCategory: { relics: 3 } }],
    ["40p", { minPrice: 40, minByCategory: { relics: 3 } }],
    ["own minimums for mods and weapon parts", { minPrice: 10, minByCategory: { relics: 3, mods: 25, gear: 50 } }],
  ];
  let filled = { under: 0, byKind: 0, unlisted: 0, listed: 0 };
  for (const [rn, rf] of rules) {
    for (const [mn, mins] of minimums) {
      for (const idx of [index, null]) {
        const spares = defaultSparesRules();
        rf(spares);
        const market = { ...defaultMarketSettings(), spares, ...mins } as ReturnType<typeof defaultMarketSettings>;
        // Without the item list (not read yet), the listings have no names either, as on the page.
        const s: Scope = { model, settings: { advice: defaultAdvice(), market }, index: idx, item: (id) => idx?.byId.get(id), orders };
        const want = before(s);
        const got = after(s);
        assert.deepEqual(got, want, `${rn}, ${mn}, ${idx ? "with" : "without"} warframe.market's item list`);
        if (want.under.length) filled.under++;
        if (want.byKind.length) filled.byKind++;
        if (want.unlisted) filled.unlisted++;
        if (want.worthy.length && want.unlisted < new Set(want.worthy.map((t: { name: string }) => t.name)).size) filled.listed++;
      }
    }
  }
  // The comparison isn't of empty lists: each figure has something in it in most runs.
  for (const [k, n] of Object.entries(filled)) assert.ok(n >= 6, `${k}: filled in ${n} of 36 runs`);
});

test("Ready to list: the same figures as main's page code, on the made-up lines", () => {
  const before = cardCode(mainHome(), "origin/main");
  const after = cardCode(readFileSync(new URL(`../${HOME}`, import.meta.url), "utf8"), "this tree");
  const orders = fixtureOrders.map((o) => ({ itemId: o.name, rank: o.rank, quantity: o.quantity, visible: o.visible }));
  const variants: [string, (r: SparesRules) => void, typeof fixtureMinimums | { minPrice: number; minByCategory: Record<string, number> }][] = [
    ["the usual", () => {}, fixtureMinimums],
    ["every spare arcane copy", (r) => (r.arcanes.which = "any"), fixtureMinimums],
    ["no mods, prime sets only", (r) => { r.mods.on = false; r.prime.sellAs = "sets"; }, fixtureMinimums],
    ["a 55p minimum", () => {}, { minPrice: 55, minByCategory: { relics: 3 } }],
  ];
  for (const [n, f, mins] of variants) {
    for (const listed of [orders, []]) {
      const spares = defaultSparesRules();
      f(spares);
      const market = { ...defaultMarketSettings(), spares, ...mins } as ReturnType<typeof defaultMarketSettings>;
      const s: Scope = { model: fixtureModel, settings: { advice: defaultAdvice(), market }, index: null, item: (id) => ({ name: id }), orders: listed, worthSelling: () => fixtureWorth, sellTargets: () => fixtureTargets };
      const want = before(s);
      assert.ok(want.worthy.length && want.byKind.length, n);
      assert.deepEqual(after(s), want, `${n}, ${listed.length ? "with" : "without"} listings`);
    }
  }
});
