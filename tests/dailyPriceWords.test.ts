// Every page that shows TennoScope's daily price calls it that, and says somewhere on it what it is:
// what the item sold for, or what sellers ask when few sold. A page must not say an item sold for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");
const PAGES = ["Inventory", "Parts", "Sets", "Mods", "Arcanes", "Foundry", "Mastery", "Planner", "Stats", "Sales", "Market", "InMission", "Guide", "Orders"].map((n) => `src/lib/tabs/${n}.svelte`);
const SHARED = ["src/lib/ItemDetails.svelte", "src/lib/HoverCard.svelte", "src/lib/ui/UpgradeDetail.svelte", "src/lib/ui/PlatMastery.svelte", "src/lib/ui/BuyDialog.svelte", "src/lib/core/buildNeeds.ts", "src/lib/ui/ListDialog.svelte"];
const HELP = ["collection", "collection-b", "panels", "stats", "progress", "trade"].map((n) => `src/lib/help/${n}.ts`);

test("no page calls the daily price a median, or what an item sold for", () => {
  for (const f of [...PAGES, ...SHARED, ...HELP]) {
    assert.doesNotMatch(src(f), /daily median/i, f);
    assert.doesNotMatch(src(f), /(set|it) sold for lately on|sold for at (least|most)|sold for \$\{r\.price/i, f);
  }
});

test("each of them says what the daily price is", () => {
  for (const f of [...PAGES, ...SHARED]) assert.match(src(f), /what sellers ask(ed)? when few(er than three)? sold|only what sellers ask when fewer than three sold|\bDAILY_PRICE\b|dailyPriceTitle\(|\bpriceIs\(/, f);
});

test("the buy form says Sold for only of sales: the price a card showed is the daily one", () => {
  const form = src("src/lib/ui/BuyDialog.svelte");
  for (const m of form.matchAll(/^.*Sold for.*<P\b.*$/gm)) assert.match(m[0], /d\.median == null( && d\.known != null)? \? "Daily price" : "Sold for"/, m[0].trim());
  assert.match(form, /historyUnread\}[\s\S]{0,200}Daily price <P/, "with the history unread, there are no sales to speak of");
});

test("Browse market says when prices are still being gathered, and never reads downloads as days sold", () => {
  const page = src("src/lib/tabs/Market.svelte");
  assert.match(page, /Prices are still being gathered/);
  assert.doesNotMatch(page, /several different days|sold too rarely/);
  assert.doesNotMatch(src("src/lib/tabs/Guide.svelte"), /on only a few days/);
});
