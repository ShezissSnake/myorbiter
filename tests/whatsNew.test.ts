// What's New as an update screen: entries out the same day are one update, the tour steps through
// the changes that have a place to show, and every Show me lands on a page and spot that exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { NEWS, batches, sinceSeen, tourStops, type NewsEntry } from "../src/lib/whatsNew";
import { PAGES } from "../src/lib/pages";

/** A link's page and spot, as App's goTo reads it ("market?spares=1#spares"). */
const parseTarget = (to: string) => {
  const [rest, spot] = to.split("#");
  return { page: rest.split("?")[0], spot: spot ?? null };
};

const item = (title: string, open?: string) => ({ title, text: "", icon: { line: "check" }, ...(open ? { open } : {}) });

test("entries out the same day are one update, newest first, their changes in order", () => {
  const entries: NewsEntry[] = [
    { id: 4, date: "2026-11-04", items: [item("d", "home")] },
    { id: 3, date: "2026-11-04", items: [item("c"), "an older sentence"] },
    { id: 2, date: "2026-11-02", items: ["b"] },
    { id: 1, date: "2026-11-01", items: ["a"] },
  ];
  const b = batches(entries);
  assert.deepEqual(b.map((u) => [u.date, u.ids]), [["2026-11-04", [4, 3]], ["2026-11-02", [2]], ["2026-11-01", [1]]]);
  assert.deepEqual(b[0].items.map((x) => (typeof x === "string" ? x : x.title)), ["d", "c", "an older sentence"]);
  // The entries themselves are left as they were.
  assert.equal(entries[0].items.length, 1);
  assert.deepEqual(batches([]), []);
});

test("the tour stops at each change with a place to show, in order", () => {
  const stops = tourStops([item("a", "home#today"), "a sentence", item("b"), item("c", "relics")]);
  assert.deepEqual(stops.map((s) => s.title), ["a", "c"]);
});

/** The page `id`'s file, as App loads it (Home is imported whole). */
function pageFile(id: string): string {
  if (id === "home") return "src/lib/tabs/Home.svelte";
  const app = readFileSync("src/App.svelte", "utf8");
  const loader = app.split("\n").map((l) => l.match(/\{#await (load\w+)\(lazyTry\)\}.*pageError\("(\w+)"/)).find((m) => m?.[2] === id)?.[1];
  assert.ok(loader, `App draws no page ${id}`);
  const file = app.match(new RegExp(`const ${loader} = once\\(\\(\\) => import\\("\\./(lib/tabs/\\w+\\.svelte)"\\)\\)`))?.[1];
  assert.ok(file, `${loader} imports no page`);
  return `src/${file}`;
}

/** A .svelte file and every .svelte component it draws, read once each. */
function drawn(file: string, seen = new Set<string>()): string {
  // A store imported as "./x.svelte" is x.svelte.ts, not a component.
  if (seen.has(file) || !existsSync(file)) return "";
  seen.add(file);
  const src = readFileSync(file, "utf8");
  let out = src;
  for (const m of src.matchAll(/from "(\.{1,2}\/[^"]+\.svelte)"/g)) out += drawn(join(dirname(file), m[1]), seen);
  return out;
}

test("every Show me opens a real page, at a spot that page (or the sidebar) has", () => {
  const ids = new Set<string>(PAGES.map((p) => p.id));
  const sidebar = readFileSync("src/App.svelte", "utf8");
  for (const n of NEWS) {
    for (const x of n.items) {
      if (typeof x === "string" || !x.open) continue;
      const t = parseTarget(x.open);
      // Settings isn't a page: its panel opens at a section marked id="settings-<spot>".
      if (t.page === "settings") {
        assert.ok(t.spot && readFileSync("src/lib/SettingsSheet.svelte", "utf8").includes(`id="settings-${t.spot}"`), `${x.title}: Settings has no section "${t.spot}"`);
        continue;
      }
      assert.ok(ids.has(t.page), `${x.title}: no page ${t.page}`);
      if (!t.spot) continue;
      const file = pageFile(t.page);
      // The hero under the title: PageHead marks it only when the page gives it one.
      if (t.spot === "hero") {
        assert.match(readFileSync(file, "utf8"), /<PageHead[^>]*\bhero=\{|\{#snippet hero\(\)\}/, `${x.title}: ${t.page} has no hero under its title`);
        continue;
      }
      // On the page, in what it draws, or in the sidebar: data-card="spot", id="spot", Stat's
      // spot="spot", or a spot chosen in code ("spot" : …).
      const marks = [`data-card="${t.spot}"`, `id="${t.spot}"`, `spot="${t.spot}"`, `"${t.spot}" :`, `: "${t.spot}"`];
      const src = drawn(file);
      assert.ok(marks.some((s) => src.includes(s) || sidebar.includes(s)), `${x.title}: nothing on ${t.page} is marked "${t.spot}"`);
    }
  }
});

test("the latest update leads with a change that has a title and somewhere to show it", () => {
  const latest = batches(NEWS)[0];
  const head = latest.items[0];
  assert.ok(typeof head !== "string" && head.open, "the headline has Show me");
  assert.ok(tourStops(latest.items).length > 1, "a tour of more than one stop");
});

test("the update screen shows what's new since the entry last seen, and tours all of it", () => {
  const entries: NewsEntry[] = [
    { id: 5, date: "2026-11-04", items: [item("e", "home"), item("f", "relics")] },
    { id: 4, date: "2026-11-04", items: [item("d", "sales")] },
    { id: 3, date: "2026-11-03", items: [item("c", "market"), "a sentence"] },
    { id: 2, date: "2026-11-02", items: ["b"] },
    { id: 1, date: "2026-11-01", items: ["a"] },
  ];
  // Seen up to 4: only entry 5, though entry 4 came out the same day.
  const one = sinceSeen("4", entries);
  assert.deepEqual(one.updates.map((u) => u.ids), [[5]]);
  assert.equal(one.count, 2);
  assert.deepEqual(one.stops.map((s) => s.title), ["e", "f"]);
  // Seen up to 2: two days, counted and toured together.
  const two = sinceSeen("2", entries);
  assert.deepEqual(two.updates.map((u) => [u.date, u.ids]), [["2026-11-04", [5, 4]], ["2026-11-03", [3]]]);
  assert.equal(two.count, 5);
  assert.deepEqual(two.stops.map((s) => s.title), ["e", "f", "d", "c"]);
  // Nothing seen yet: at most the last three entries.
  assert.deepEqual(sinceSeen("", entries).updates.flatMap((u) => u.ids), [5, 4, 3]);
  assert.equal(sinceSeen("5", entries).count, 0);
});

test("entries run newest first, by id and by date", () => {
  for (let i = 1; i < NEWS.length; i++) {
    assert.ok(NEWS[i - 1].id > NEWS[i].id, `entry ${NEWS[i - 1].id} before ${NEWS[i].id}`);
    assert.ok(NEWS[i - 1].date >= NEWS[i].date, `entry ${NEWS[i - 1].id} (${NEWS[i - 1].date}) is older than ${NEWS[i].id} (${NEWS[i].date})`);
  }
});

test("every titled change in the newest entry has somewhere to show it", () => {
  for (const x of NEWS[0].items) if (typeof x !== "string") assert.ok(x.open, `${x.title} has no Show me`);
});

test("the entry on relic choices says when a crack's value is a floor on a console, as Settings does", () => {
  const text = NEWS.find((n) => n.id === 27)!.items.map((x) => (typeof x === "string" ? x : x.text)).join(" ");
  assert.doesNotMatch(text, /the crack value stays a floor\./);
  assert.match(text, /on a console the crack value stays a floor for a relic that sells for more than that\./);
});
