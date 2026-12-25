// The Rivens page's two tabs, and the way from a found riven to its auction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openable } from "../src/lib/core/links";

const page = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");

test("each riven found opens its auction on warframe.market, by the link rules", () => {
  assert.match(page, /const url = `https:\/\/warframe\.market\/auction\/\$\{encodeURIComponent\(a\.id\)\}`/);
  assert.match(page, /onclick=\{\(\) => openUrl\(url\)\}><Opening \{url\}>Open<\/Opening>/);
  // An id comes from the site: whatever it holds, the address stays an auction's.
  for (const id of ["0123abc", "../../profile/x", "a?b#c", "//example.com"]) {
    const url = openable(`https://warframe.market/auction/${encodeURIComponent(id)}`);
    assert.ok(url?.startsWith("https://warframe.market/auction/"), id);
  }
});

test("a console has the finder alone, with its title and no tabs", () => {
  assert.match(page, /const view = \$derived\(console \? "find" : tab\);/);
  assert.match(page, /\{#if !console\}\s*<div class="views"><Tabs /);
  assert.match(page, /\{#if console\}\s*<div class="hmark"><h2 class="register lead">Find a riven<\/h2>/);
});

test("a press on a showcase riven goes to the list its card is in", () => {
  assert.match(page, /open: \(\) => \{[^}]*tab = "mine";\s*opened = r;/);
});
