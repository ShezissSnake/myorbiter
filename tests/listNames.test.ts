// Each page's card list is named for its page (ui/Browse.svelte's `heading`, which names the list
// to a screen reader): read from the pages' own markup, every list a page draws gives a heading,
// and no two pages' lists share a name. That the heading becomes the list's name is
// cardsWindowed.test.ts's to show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const TABS = new URL("../src/lib/tabs/", import.meta.url);

/** Each `<Browse …>` a page draws, by page: the names its `heading` can take (its quoted strings). */
function listsByPage(): { page: string; names: string[] }[] {
  const out: { page: string; names: string[] }[] = [];
  for (const f of readdirSync(TABS).filter((f) => f.endsWith(".svelte"))) {
    const src = readFileSync(new URL(f, TABS), "utf8");
    for (const m of src.matchAll(/<Browse\b[\s\S]*?\/>/g)) {
      const tag = m[0];
      const plain = /\sheading="([^"]+)"/.exec(tag);
      const given = /\sheading=\{([^}]*)\}/.exec(tag);
      const names = plain ? [plain[1]] : given ? [...given[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
      out.push({ page: f.replace(/\.svelte$/, ""), names });
    }
  }
  return out;
}

test("every page's card list gives its own heading, and no two pages' lists share a name", () => {
  const lists = listsByPage();
  assert.ok(lists.length >= 10, `${lists.length} lists found among the pages`);
  for (const l of lists) assert.ok(l.names.length > 0 && l.names.every((n) => n.trim() && n !== "The list"), `${l.page}: its list is named for the page (${JSON.stringify(l.names)})`);
  const seen = new Map<string, string>();
  for (const l of lists)
    for (const n of l.names) {
      assert.ok(!seen.has(n), `"${n}" names a list on ${seen.get(n)} and on ${l.page}`);
      seen.set(n, l.page);
    }
  // Two pages' lists, named apart.
  const name = (page: string) => lists.find((l) => l.page === page)?.names[0];
  assert.equal(name("Inventory"), "Inventory");
  assert.equal(name("Relics"), "Relics");
  assert.notEqual(name("Inventory"), name("Relics"));
});
