// The total at the top of Sell spares counts one listing as "1 listing".
import "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentHooks } from "./support/component-hooks";
import { defaultSparesRules } from "../src/lib/core/sparesRules";

registerHooks(componentHooks);

const { render } = await import("svelte/server");
const { default: SparesPlan } = await import("../src/lib/ui/SparesPlan.svelte");

/** The totals line's words, with every ticked row's preview making `n` listings between them. */
function totals(n: number): string {
  const rules = defaultSparesRules();
  const ticked = (Object.keys(rules) as string[]).filter((c) => (rules as unknown as Record<string, { on?: boolean }>)[c]?.on);
  const preview = Object.fromEntries(ticked.map((c, i) => [c, { listings: i ? 0 : n, plat: 10, under: 0, families: {}, estimate: true }]));
  const facts = { lichLeft: { requiem: 0, antivirus: 0 }, platPerDucat: 0.1, minPrice: 10, minByCategory: {}, squad: 1, newest: "" };
  const { body } = render(SparesPlan, { props: { rules, preview, facts, minPrice: 10, minByCategory: {} } as never });
  const line = body.slice(body.indexOf('class="totals'), body.indexOf("</header>"));
  return line.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

test("one thing to sell reads 1 listing", () => {
  assert.match(totals(1), /\b1 listing\b(?!s)/);
});

test("none or several read listings", () => {
  assert.match(totals(0), /\b0 listings\b/);
  assert.match(totals(2), /\b2 listings\b/);
});
