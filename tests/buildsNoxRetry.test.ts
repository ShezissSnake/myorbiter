// The Builds page's "From other sites" tab after Nox's Frame's list was read again from the list
// itself: once the site answers the list's own Try again, the tab no longer says the site didn't
// answer. A second failure leaves it saying so.
//
// The parts of Builds.svelte behind the tab's words and the list (the page's read of its network
// sources, what the tab says, and the list as the page draws it) are taken from the page's own
// source and mounted in a small component on the stand-in DOM of support/dom.ts, with the real
// NoxList.svelte and the real source (makeNox) over a made-up fetcher: no request leaves the test.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";
import type { CatalogItem } from "../src/lib/core/types";
import type { NoxAnswer, NoxFetcher, NoxListing } from "../src/lib/core/builds";

const page = readFileSync(new URL("../src/lib/tabs/Builds.svelte", import.meta.url), "utf8");
/** Builds.svelte's text from `start` up to the first `end` after it. */
function piece(start: string, end: string): string {
  const from = page.indexOf(start);
  const to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, `Builds.svelte has ${start.trim()}`);
  return page.slice(from, to);
}
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href;
const HARNESS = new URL("./buildsNoxRetry.virtual.svelte", import.meta.url).href;
const harness = `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import NoxList from "${src("ui/builds/NoxList.svelte")}";
  import { buildSources, sourceBuilds, NOX_HOST, type Build } from "${src("core/builds")}";
  import { sitesWord } from "${src("core/buildsPage")}";
  import { errorText } from "${src("core/errorText")}";
  let { nox, model, pick }: { nox: any; model: any; pick: string } = $props();
  const settings = { buildsFromNox: true, buildsMaxAgeDays: 0, builds: [] as Build[] };
  const item = $derived(model.catalogByUnique.get(pick) ?? null);
  const noxShows = $derived(settings.buildsFromNox && !!item);
  let showOld = $state(false);
  let noxHidden = $state(0);
  let noxListed = $state(0);
  const hiddenOld = $derived(noxShows ? noxHidden : 0);
  const noxOpen = () => {};
  const noxShow = () => false;
  const catalog = $derived(model.catalogByUnique);
${piece("  let net = $state<", "  /** Nox's Frame builds opened from its list this session")}
${piece("  const sitesSay = $derived(sitesWord({", "  /** One tab stop for the row")}
${piece("  const noxError = $derived(", "  /** Clears the tags and the age that would hide a build")}
</script>
<p class="tab">{sitesSay}</p>
{#if noxShows}
${piece("      <NoxList ", "    {/if}")}
{/if}
`;
registerHooks(clientComponentHooks({ [HARNESS]: harness }));

const { document } = await import("./support/dom");
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { makeNox, registerSource, unregisterSource, NOX_HOST } = await import("../src/lib/core/builds");

const RHINO: CatalogItem = { uniqueName: "/Lotus/Powersuits/Rhino/RhinoPrime", name: "Rhino Prime", category: "Warframes", type: "Warframe", productCategory: "Suits" };
const MODEL = { catalogByUnique: new Map([[RHINO.uniqueName, RHINO]]) };
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const CARD: NoxListing = { path: "aaaaaaaaaaaa-example-tank", url: "https://noxsframe.com/builds/aaaaaaaaaaaa-example-tank", title: "Example Tank", item: "Rhino Prime", author: "ExamplePlayer", votes: 12, date: day(20), tags: ["Steel Path"] };

let shown: { stop: () => void } | null = null;
afterEach(() => {
  shown?.stop();
  shown = null;
  unregisterSource(NOX_HOST);
});

/** The tab and the list for Rhino Prime, over a site whose list read fails `failures` times and then answers. */
async function draw(failures: number) {
  let asked = 0;
  const fetcher: NoxFetcher = {
    async list(): Promise<NoxAnswer<NoxListing[]>> {
      if (++asked <= failures) throw new Error("the site sent no page (made up)");
      return { fetchedAt: Date.now(), fromCache: false, stale: false, data: [CARD] };
    },
    build: async () => null,
    decode: async () => {
      throw new Error("no code is read here");
    },
  };
  const nox = makeNox(fetcher, () => true);
  registerSource(nox.source);
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { nox, model: MODEL, pick: RHINO.uniqueName } });
  shown = { stop: () => (unmount(handle), target.remove()) };
  const rest = async () => {
    await settle();
    flush();
    await settle();
    flush();
  };
  await rest();
  return {
    target,
    rest,
    asked: () => asked,
    tab: () => target.findAll((e) => e.localName === "p" && e.className === "tab")[0].textContent,
    tryAgain: () => target.findAll((e) => e.localName === "button" && e.textContent === "Try again"),
  };
}

test("the list's Try again answered: the tab above no longer says the site didn't answer", async () => {
  const { target, rest, asked, tab, tryAgain } = await draw(1);
  assert.equal(tab(), "Nox's Frame didn't answer", "the page's read failed");
  assert.match(target.textContent, /Couldn't read Nox's Frame's builds: the site sent no page \(made up\)/);
  assert.equal(tryAgain().length, 1, "the list offers to ask again");
  assert.equal(asked(), 1);

  tryAgain()[0].click();
  await rest();
  assert.match(target.textContent, /Example Tank/, "the list shows what the site answered");
  assert.doesNotMatch(target.textContent, /Couldn't read/);
  assert.equal(tab(), "Overframe, Nox's Frame", "the site answered: the tab says so too");
  assert.equal(asked(), 2, "the read that failed and the one that answered: the site isn't asked a third time");
});

test("the list's Try again failed too: the tab still says the site didn't answer", async () => {
  const { target, rest, asked, tab, tryAgain } = await draw(2);
  assert.equal(tab(), "Nox's Frame didn't answer");
  tryAgain()[0].click();
  await rest();
  assert.match(target.textContent, /Couldn't read Nox's Frame's builds/);
  assert.equal(tab(), "Nox's Frame didn't answer");
  assert.equal(asked(), 2);

  // The third time it answers.
  tryAgain()[0].click();
  await rest();
  assert.match(target.textContent, /Example Tank/);
  assert.equal(tab(), "Overframe, Nox's Frame");
  assert.equal(asked(), 3);
});

test("a read that went through says the sites, and offers nothing to ask again", async () => {
  const { target, asked, tab, tryAgain } = await draw(0);
  assert.match(target.textContent, /Example Tank/);
  assert.equal(tab(), "Overframe, Nox's Frame");
  assert.equal(tryAgain().length, 0);
  assert.equal(asked(), 1, "the page's read and the list's share one answer");
});
