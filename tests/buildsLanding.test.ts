// Builds' landing shows when nothing is picked, or when the pick takes no build: its lists are then
// the player's own builds, never an empty "No builds of yours yet" while builds exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onLanding } from "../src/lib/core/buildsPage";
import { CATALOG, P } from "./support/buildsCatalog";

test("the landing shows with nothing picked, or a pick that takes no build", () => {
  assert.equal(onLanding(null), true);
  assert.equal(onLanding(undefined), true);
  const rhino = CATALOG.find((c) => c.uniqueName === P.rhino)!;
  assert.equal(onLanding(rhino), false, "a warframe opens its page");
  // A catalog item that takes no build: a resource, or a blueprint.
  assert.equal(onLanding({ uniqueName: "/Lotus/Types/Items/MiscItems/Ferrite", category: "Resources", type: "Resource" }), true);
  assert.equal(onLanding({ uniqueName: `${P.rhino}Blueprint`, category: "Warframes", type: "Warframe", productCategory: "Suits" }), true);
});

test("the landing's own lists follow whether it shows, not whether something is picked", () => {
  const src = readFileSync(new URL("../src/lib/tabs/Builds.svelte", import.meta.url), "utf8");
  const lists = ["yours", "orphans"];
  for (const name of lists) {
    const at = src.indexOf(`const ${name} = `);
    assert.ok(at >= 0, name);
    const body = src.slice(at, src.indexOf("\n  const ", at + 1));
    assert.doesNotMatch(body, /\bpick \?|if \(pick\)/, `${name} is empty whenever something is picked`);
    assert.match(body, /\blanding\b/, `${name} follows the landing`);
  }
  assert.match(src, /const landing = \$derived\(onLanding\(/);
});
