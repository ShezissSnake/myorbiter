// A TennoScope that doesn't talk to MyOrbiter, and where the reward cards come from: no player is
// told to build TennoScope from its source. The TennoScope panel is rendered as the app draws it, for
// each way such a TennoScope comes to be running; each says what is true of it and a way on that is
// there: Find it (Settings, TennoScope, Program) is only there for a chosen program, and forgetting
// the choice leaves the running one in place until MyOrbiter is restarted (companion.rs
// `set_custom`, `start`). The help page and the Guide are read the same way.
import "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentHooks } from "./support/component-hooks";

registerHooks(componentHooks);

const { render } = await import("svelte/server");
const { ts } = await import("../src/lib/tennoscopeStore.svelte");
const { default: Sheet } = await import("../src/lib/TennoscopeSheet.svelte");
const { default: Guide } = await import("../src/lib/tabs/Guide.svelte");
const { walkthroughById } = await import("../src/lib/help");

const BUILD_IT = /ORBITER\.md|tennoscope\/|[Bb]uild MyOrbiter|built from|unpatched|point Settings at it/;
const text = (html: string) => html.replace(/<!--.*?-->/g, "").replace(/<[^>]*>/g, "").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

type Running = { ours?: boolean; custom?: string | null; bundled?: boolean; expected?: boolean };

/** The panel's warning for a TennoScope that has run a minute and written no report. */
function warning({ ours = true, custom = null, bundled = false, expected = true }: Running): string {
  ts.status = {
    binary: "/opt/example/tennoscope", custom, bundled, bundled_path: "/opt/example/inside/tennoscope", bundled_missing: false, bundled_expected: expected,
    supported: true, running: true, started_by_myorbiter: ours, started_bundled: false, custom_dropped: null, no_report: "no_file", report: null, restart: null,
  } as unknown as typeof ts.status;
  const since = ts as unknown as { checkedAt: number; upSince: number };
  since.checkedAt = Date.now();
  since.upSince = Date.now() - 60_000;
  const { body } = render(Sheet, { props: { open: true, synced: "never", job: {} as never, onsync: () => {} } });
  const found = body.split("<section").filter((s) => text(s).includes("This TennoScope doesn't talk to MyOrbiter"));
  assert.equal(found.length, 1, "the warning shows");
  const words = text(found[0].match(/<p class="prose[^"]*">([\s\S]*?)<\/p>/)![1]);
  assert.doesNotMatch(words, BUILD_IT);
  return words;
}

const SO = "so MyOrbiter can't show its state or read the reward cards.";

test("a program chosen in Settings: Find it forgets it, and a restart brings back the one inside MyOrbiter", () => {
  assert.equal(
    warning({ custom: "/home/user/tennoscope" }),
    `The program chosen in Settings can't talk to MyOrbiter, ${SO} To go back to the one inside MyOrbiter, press Find it (Settings, TennoScope, Program), then restart MyOrbiter.`,
  );
});

test("a chosen program on a build that carries no TennoScope: back to the one MyOrbiter finds", () => {
  assert.equal(
    warning({ custom: "/home/user/tennoscope", expected: false }),
    `The program chosen in Settings can't talk to MyOrbiter, ${SO} To go back to the one MyOrbiter finds, press Find it (Settings, TennoScope, Program), then restart MyOrbiter.`,
  );
});

test("the choice forgotten while that program still runs: restart", () => {
  assert.equal(warning({ bundled: true }), `The TennoScope running can't talk to MyOrbiter, ${SO} Restart MyOrbiter to go back to the one inside it.`);
});

test("started outside MyOrbiter: close it, whatever Settings holds", () => {
  const want = `This TennoScope was started outside MyOrbiter and can't talk to it, ${SO} Close it, so MyOrbiter can start TennoScope itself.`;
  assert.equal(warning({ ours: false, bundled: true }), want);
  assert.equal(warning({ ours: false, custom: "/home/user/tennoscope" }), want);
});

test("the copy inside MyOrbiter not found, an installed one started instead: put it back", () => {
  assert.equal(
    warning({}),
    `MyOrbiter can't find the TennoScope that comes with it, and the one it started instead can't talk to it, ${SO} Reinstall MyOrbiter to put it back, or choose its program in Settings, TennoScope.`,
  );
});

test("a build that carries no TennoScope, with one it found itself: another can be chosen", () => {
  assert.equal(
    warning({ expected: false }),
    `The TennoScope MyOrbiter found on this computer can't talk to it, ${SO} An installed MyOrbiter comes with one that can, or choose another program in Settings, TennoScope.`,
  );
});

test("the help page says how to leave a chosen program that can't talk", () => {
  const lines = walkthroughById.tennoscope.pages.flatMap((p) => p.lines);
  assert.ok(lines.includes("Chosen program can't talk to MyOrbiter? Find it in Settings, then restart: the inside one returns."), lines.join("\n"));
  for (const l of lines) assert.doesNotMatch(l, BUILD_IT);
});

test("the Guide: the reward cards come from the TennoScope inside MyOrbiter", () => {
  const { body } = render(Guide, { props: { go: (() => {}) as never, plannerMode: "sets", console: false, platform: "PC", hidden: [], expanded: true } });
  const items = body.split("<li").map((s) => text(`<li${s.split("</li>")[0]}`)).filter((s) => s.startsWith("The four reward cards"));
  assert.equal(items.length, 1, "the line is there");
  assert.equal(
    items[0],
    "The four reward cards: Warframe only logs your own, so MyOrbiter gets them from the TennoScope inside MyOrbiter, changed to share them. That change also puts MyOrbiter's score and Pick on TennoScope's overlay. Without it, Current fissure ranks everything the squad's relics can drop.",
  );
});
