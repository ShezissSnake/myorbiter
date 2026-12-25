// Every page that shows TennoScope's daily price calls it that, and says somewhere on it what it is:
// what the item sold for, or what sellers ask when few sold. A page must not say an item sold for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");
const PAGES = ["Home", "Inventory", "Parts", "Sets", "Mods", "Arcanes", "Foundry", "Mastery", "Planner", "Stats", "Sales", "Market", "InMission", "Guide", "Orders"].map((n) => `src/lib/tabs/${n}.svelte`);
const SHARED = ["src/lib/ItemDetails.svelte", "src/lib/HoverCard.svelte", "src/lib/ui/UpgradeDetail.svelte", "src/lib/ui/PlatMastery.svelte", "src/lib/ui/BuyDialog.svelte", "src/lib/core/buildNeeds.ts", "src/lib/ui/ListDialog.svelte"];
const HELP = ["home", "collection", "collection-b", "panels", "stats", "progress", "trade"].map((n) => `src/lib/help/${n}.ts`);

test("no page calls the daily price a median, or what an item sold for", () => {
  for (const f of [...PAGES, ...SHARED, ...HELP, "docs/features.md"]) {
    assert.doesNotMatch(src(f), /daily median/i, f);
    assert.doesNotMatch(src(f), /(set|it) sold for lately on|sold for at (least|most)|sold for \$\{r\.price/i, f);
  }
});

/** Said just before it, "sells for" is of a relic, whose price is from sales alone. */
const FROM_SALES = /[Rr]elic|fromSales/;
test("no page says an item sells for its daily price: that can be only what sellers ask", () => {
  const files = [...PAGES, ...SHARED, ...HELP, "src/lib/core/bulk.ts", "src/lib/core/vosfor.ts", "src/lib/tabs/Wishlist.svelte", "src/lib/ui/SparesPlan.svelte"];
  for (const f of files)
    for (const [i, line] of src(f).split("\n").entries()) {
      // Code's own comments aren't shown to anyone.
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      // A figure right after it, or a set or part said to sell for something (a column of a total, "Spare sells for", is a forecast).
      const said = line.match(/sells? for (?:about )?(?:\$?\{[^}]*\}|~?\d+)p|(?:\b(?:set|each|it|something|that)\b) sells for\b(?! (?:more|no more|under))|\bsells for (?:clearly more|less)\b|\bsells for under \$?\{/i);
      if (said && !FROM_SALES.test(line.slice(Math.max(0, said.index! - 80), said.index! + said[0].length))) assert.fail(`${f}:${i + 1}: ${said[0]}`);
    }
});

test("each of them says what the daily price is", () => {
  for (const f of [...PAGES, ...SHARED, "src/lib/tabs/Wishlist.svelte"]) assert.match(src(f), /what sellers ask(ed)? when few(er than three)? sold|only what sellers ask when fewer than three sold|\bDAILY_PRICE\b|dailyPriceTitle\(|\bpriceIs\(/, f);
});

test("the buy form says Sold for only of sales: the price a card showed is the daily one", () => {
  const form = src("src/lib/ui/BuyDialog.svelte");
  for (const m of form.matchAll(/^.*Sold for.*<P\b.*$/gm)) assert.match(m[0], /d\.median == null( && d\.known != null)? \? shownAs : "Sold for"/, m[0].trim());
  assert.match(form, /historyUnread\}[\s\S]{0,200}\{shownAs\} <P/, "with the history unread, there are no sales to speak of");
  // A relic's price on a card comes from sales alone: never "what sellers ask" there.
  assert.match(form, /const shownAs = \$derived\(d && priceIs\(model, d\.name\) === "sold" \? "Sold for" : "Daily price"\)/);
  assert.match(form, /const shownTitle = \$derived\(d \? `\$\{dailyPriceTitle\(model, d\.name\)\}\./);
  assert.doesNotMatch(form, /DAILY_PRICE/);
});

test("Browse market says when prices are still being gathered, and never reads downloads as days sold", () => {
  const page = src("src/lib/tabs/Market.svelte");
  assert.match(page, /Prices are still being gathered/);
  assert.doesNotMatch(page, /several different days|sold too rarely/);
  assert.doesNotMatch(src("src/lib/tabs/Guide.svelte"), /on only a few days/);
});
