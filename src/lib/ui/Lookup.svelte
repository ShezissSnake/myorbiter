<script lang="ts">
  import NeverSoldTag from "./spares/NeverSoldTag.svelte";
  import type { SparesRules } from "../core/sparesRules";
  import { neverTest } from "../core/bulk";
  import { scrim } from "./scrim";
  // Ctrl+K: find anything by name from any page. Gear opens its details; a prime part its item's
  // details (a modular item's identifying part is also offered on Modular, to plan it); a relic,
  // mod or arcane opens its page searched for it; anything else held opens Inventory at its row; and
  // anything else warframe.market trades opens Browse market searched for it. The best matches
  // first: names that start with what you typed, then names with a word that does, then the rest.
  // After them the pages whose name or line matches, also those hidden from the sidebar, then
  // Settings and Notifications. With no match, the closest name, and what the search covers.
  import { tick } from "svelte";
  import { splitRelicName, type Model } from "../core/model";
  import { details, itemPanels } from "../details.svelte";
  import { drops } from "../drops.svelte";
  import { noInventoryRead } from "../core/listGuard";
  import { defaultSellChoices, spareRows, type SellChoices } from "../core/spares";
  import Thumb from "./Thumb.svelte";
  import GameIcon, { eraIcon, kindIcon } from "./GameIcon.svelte";
  import Icon from "./Icon.svelte";
  import { kindSlot } from "../core/kinds";
  import { closestHit, heldHits, lookupHits, pageHits } from "../core/lookup";
  import { modularSearchHits } from "../core/modularPlan";
  import { MASTERY_CATEGORIES, masteryCategory } from "../core/views";
  import { trap } from "./trap";
  import { opens, shade } from "../motion";
  import { mkt } from "../marketStore.svelte";
  import { typed } from "../typed.svelte";
  import { PANELS, pagesFor, type Page } from "../pages";

  // spares: Sell spares' choices, for a match that's on the never-sell list ("Never sold · Sell again").
  // sell, platPerDucat, squad: what Inventory counts spares by, so its rows (and their names) are the ones already worked out.
  let { open = $bindable(false), model, go, spares = null, sell = defaultSellChoices(), platPerDucat = 0, squad = 1, onsellagain = () => {} }: { open: boolean; model: Model; go: (tab: string) => void; spares?: SparesRules | null; sell?: SellChoices; platPerDucat?: number; squad?: number; onsellagain?: (ids: string[]) => void } = $props();
  // On the list itself or across a set: a part of a never-sell set, a set with a never-sell part.
  const never = $derived(neverTest(spares, model, mkt.index));
  /** The warframe.market item a match trades as (gear as its set), when the never-sell list holds it back, and what holds it. */
  const neverOf = (name: string) => {
    if (!spares?.neverSell.length || !mkt.index) return null;
    const it = mkt.index.byName.get(name.toLowerCase()) ?? mkt.index.byName.get(`${name} set`.toLowerCase());
    const held = it ? never(it) : null;
    return it && held ? { name: it.name, held } : null;
  };

  interface Hit {
    key: string;
    name: string;
    kind: string;
    image: string | null;
    era?: string;
    /** A page's (or panel's) own icon and line. */
    page?: Pick<Page, "icon" | "hint">;
    act: () => void;
  }

  let query = $state("");
  /** The matches follow the box a moment later while you type (typed.svelte.ts); Enter uses the box as it is. */
  const typedQuery = $derived.by(typed(() => query, (v) => !v.trim()));
  let at = $state(0);
  let field = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (open) {
      query = "";
      at = 0;
      void tick().then(() => field?.focus());
    }
  });

  /** Opens a page asked for `want`, at `spot` on it: a target as App's links put it (intent.svelte.ts, parseTarget). */
  const page = (tab: string, want: Record<string, string>, spot = "") => () => {
    const asked = new URLSearchParams(want).toString();
    go(`${tab}${asked ? `?${asked}` : ""}${spot ? `#${spot}` : ""}`);
  };

  // Everything findable, worked out as the search opens, once per inventory read.
  const all = $derived.by((): Hit[] => {
    const out: Hit[] = [];
    const gear = new Set<string>();
    for (const item of model.catalogByUnique.values()) {
      if (!item.masterable || !(item.category in MASTERY_CATEGORIES)) continue;
      gear.add(item.uniqueName);
      out.push({ key: item.uniqueName, name: item.name, kind: masteryCategory(item) ?? "Item", image: model.imageOf(item.name), act: () => details.open(item.uniqueName) });
    }
    // A chamber, strike, prism, model or subspecies: also planned on Modular, from its best combination.
    for (const h of modularSearchHits()) out.push({ key: h.key, name: h.name, kind: h.kind, image: model.imageOf(h.name), act: page("modular", h.want) });
    for (const [name, parts] of model.partByName) {
      const p = parts[0];
      if (!p) continue;
      out.push({ key: `part|${name}`, name, kind: `Part of ${p.parentName}`, image: model.imageOf(name), act: () => details.open(p.parentUnique) });
    }
    // Relics you hold: Relics lists only those (one you don't hold is in its rewards' details).
    const held = new Set<string>();
    for (const rows of model.inventoryByBase.values()) for (const r of rows) if (r.category === "relic" && r.quantity > 0) { const b = splitRelicName(r.name)?.base; if (b) held.add(b); }
    for (const base of model.relicGroups.keys()) if (held.has(base)) out.push({ key: `relic|${base}`, name: `${base} Relic`, kind: "Relic you hold", image: null, era: base.split(" ")[0], act: page("relics", { q: base }) });
    // Everything else you hold: Inventory, at its row.
    const listed = new Set([...held].filter((b) => model.relicGroups.has(b)));
    for (const h of heldHits(model, spareRows(model, mkt.index, sell, platPerDucat, squad, drops.recent), gear, listed)) out.push({ ...h, act: page("inventory", h.want, "inventory-list") });
    const seen = new Set<string>();
    for (const rows of model.inventoryByBase.values()) {
      for (const r of rows) {
        if ((r.category !== "mod" && r.category !== "arcane") || seen.has(r.name)) continue;
        seen.add(r.name);
        const tab = r.category === "mod" ? "mods" : "arcanes";
        out.push({ key: `${tab}|${r.name}`, name: r.name, kind: r.category === "mod" ? "Mod you hold" : "Arcane you hold", image: model.imageOf(r.name), act: page(tab, { q: r.name }) });
      }
    }
    // Everything else warframe.market trades (cosmetics, Captura, mods you don't hold…), from the
    // item list the app already loads: Browse market, searched for it. Names found above stay theirs.
    const named = new Set(out.map((h) => h.name.toLowerCase()));
    for (const it of mkt.items) {
      if (named.has(it.name.toLowerCase())) continue;
      out.push({ key: `browse|${it.slug}`, name: it.name, kind: "On warframe.market", image: model.imageOf(it.name) ?? it.thumb ?? null, act: page("browse", { q: it.name }) });
    }
    return out;
  });

  // The pages this platform has, hidden from the sidebar or not.
  const pages = $derived(pagesFor(mkt.platform !== "pc").map((p) => ({ key: `page|${p.id}`, name: p.label, kind: "Page", image: null, hint: p.hint, page: p, act: page(p.id, {}) })));

  /** Settings and Notifications: found as the pages are, and opened over the page you're on. */
  const panels = PANELS.map((p) => ({ key: `panel|${p.id}`, name: p.label, kind: "Panel", image: null, hint: p.hint, page: p, act: () => go(p.id) }));

  /** The items first, then the pages on top of the items' own limit, so a full list never hides one. */
  const hitsFor = (text: string): Hit[] => (text.trim() ? [...lookupHits(all, text), ...pageHits([...pages, ...panels], text)] : []);
  const found = $derived(hitsFor(typedQuery));
  /** Nothing found: the closest name, offered as the one match. */
  const closest = $derived(typedQuery.trim() && !found.length ? closestHit<Hit>([...all, ...pages, ...panels], typedQuery) : null);
  const hits = $derived(closest ? [closest] : found);
  /** What a search looks through, as things are now: said when it finds nothing. */
  const covers = $derived.by(() => {
    const unread = noInventoryRead(model);
    const parts = ["gear", "prime parts", ...(unread ? [] : ["everything on your Inventory page"]), ...(mkt.items.length ? ["what warframe.market trades"] : []), "MyOrbiter's pages"];
    const not = [...(unread ? ["Your inventory hasn't been read yet, so what you hold isn't in it."] : ["Anything else is found only while you hold it."]), ...(mkt.items.length ? [] : ["warframe.market's item list hasn't loaded yet: anything it trades is on Browse market."])];
    return `Search covers ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}. ${not.join(" ")}`;
  });
  $effect(() => {
    hits;
    at = 0;
  });

  function pick(h: Hit | undefined) {
    if (!h) return;
    open = false;
    // Over an item's panel: what you picked takes its place.
    itemPanels.closeAll();
    h.act();
  }
  /** Where the pointer was last. A list scrolled by the arrow keys under a still pointer isn't a move onto a match. */
  let pointer = "";
  function over(e: MouseEvent, i: number) {
    const now = `${e.screenX},${e.screenY}`;
    if (now === pointer) return;
    pointer = now;
    at = i;
  }

  // Esc anywhere in it closes it, Tab stays inside, and closed the focus goes back (use:trap).
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hits.length) at = (at + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      void tick().then(() => document.getElementById(`lk-${at}`)?.scrollIntoView({ block: "nearest" }));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Typed and Enter before the list caught up: the best match for what's in the box. Never the
      // closest name then: it's a guess, opened only once it has been shown.
      pick(typedQuery === query ? hits[at] : hitsFor(query)[0]);
    }
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" use:scrim={() => (open = false)} in:shade|global out:shade|global>
    <div class="dialog" role="dialog" in:opens|global={{ fade: false }} out:opens|global={{ fade: false }} tabindex="-1" aria-modal="true" aria-label="Find anything" use:trap={{ onescape: () => (open = false) }} onclick={(e) => e.stopPropagation()}>
      <input bind:this={field} type="search" aria-label="Find an item, anything you hold or a page by name" title="Shows only what matches what you type" placeholder="Find an item, anything you hold or a page…" bind:value={query} onkeydown={key} aria-controls="lookup-hits" aria-activedescendant={hits[at] ? `lk-${at}` : undefined} />
      {#if closest}<p class="dim small" role="status">Nothing by that name. The closest is:</p>{/if}
      {#if hits.length}
        <ul id="lookup-hits" role="listbox" aria-label="Matches">
          {#each hits as h, i (h.key)}
            {@const ns = h.page ? null : neverOf(h.name)}
            <li id="lk-{i}" role="option" aria-selected={i === at}>
              <button class="hit" class:on={i === at} onmousemove={(e) => over(e, i)} onfocus={() => (at = i)} onclick={() => pick(h)}>
                {#if h.page}{#if "game" in h.page.icon}<GameIcon name={h.page.icon.game} size={24} even />{:else}<span class="li"><Icon name={h.page.icon.line} size={18} stroke={1.5} /></span>{/if}{:else if h.era}<GameIcon name={eraIcon(h.era)} size={24} />{:else}<Thumb file={h.image} size={24} />{/if}
                <span class="n" class:own={h.page}>{h.name}</span>
                {#if h.page}<span class="h">{h.page.hint}</span>{/if}
                <span class="k">{#if kindSlot(h.kind)}<span class="ki"><Icon name="kind-{kindSlot(h.kind)}" size={12} stroke={1.4} /></span>{:else if kindIcon(h.kind, h.name)}<GameIcon name={kindIcon(h.kind, h.name)!} size={12} />{/if}{h.kind}</span>
              </button>
              {#if ns && spares}<span class="ns"><NeverSoldTag name={ns.name} held={ns.held} onsellagain={() => onsellagain(ns.held.by.map((b) => b.id))} /></span>{/if}
            </li>
          {/each}
        </ul>
      {:else if typedQuery.trim()}
        <p class="dim small" role="status">Nothing by that name, or close to it.</p>
      {:else}
        <p class="dim small">Gear opens its details, a prime part its item's, a relic, mod or arcane its page, anything else you hold Inventory, anything else on warframe.market Browse market. The name of a page, of Settings or of Notifications, or what it's for, opens it. ↑↓ to pick, Enter to open, Esc to close.</p>
      {/if}
      {#if typedQuery.trim() && !found.length}<p class="dim small">{covers}</p>{/if}
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 60; background: rgb(6 7 9 / 66%); display: grid; justify-items: center; align-items: start; padding: 12vh 1rem 1rem; }
  .dialog { clip-path: var(--cut); width: min(36rem, 100%); background: var(--plate); border: 1px solid var(--rule-bright); padding: .9rem; display: grid; gap: .6rem; box-shadow: 0 1.5rem 4rem rgb(0 0 0 / 50%); }
  input { width: 100%; font-size: 1rem; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; max-height: 60vh; overflow: auto; }
  li { display: flex; align-items: center; gap: .5rem; }
  .hit { all: unset; box-sizing: border-box; flex: 1; min-width: 0; display: flex; align-items: center; gap: .65rem; padding: .4rem .55rem; cursor: pointer; }
  .ns { flex: none; padding-right: .4rem; font-size: .74rem; }
  button.on { background: color-mix(in srgb, var(--gold) 12%, var(--well)); box-shadow: inset 2px 0 0 var(--gold); }
  /* all: unset took the focus ring away: Tab onto a match shows where you are. */
  .hit:focus-visible { outline: 1px solid var(--select); outline-offset: -1px; }
  .n { flex: 1; min-width: 0; color: var(--platinum); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* A page: its name whole, and its line in the room left, wrapped so the word that matched shows. */
  .n.own { flex: none; }
  .h { flex: 1; min-width: 0; font-size: .8rem; line-height: 1.35; color: var(--platinum-deep); }
  .li { flex: none; display: grid; place-items: center; width: 24px; height: 24px; }
  .k { display: inline-flex; align-items: center; gap: .3rem; font-size: .74rem; color: var(--platinum-deep); white-space: nowrap; }
  .k .ki { display: inline-flex; color: var(--sec); }
  p { margin: .2rem .3rem; }
</style>
