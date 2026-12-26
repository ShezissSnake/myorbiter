<script lang="ts">
  // Pick what to build: type a name (yours first), or take one of your recent items. The list opens
  // on typing, a click or an arrow key, never just because the box has the cursor (the page puts it
  // there on arrival, and an open list would cover what's below). Arrow keys move through the list,
  // Enter takes the one marked, Escape closes it.
  import type { Model } from "../../core/model";
  import { searchItems, type BuildableItem } from "../../core/buildsPage";
  import Thumb from "../Thumb.svelte";
  import Icon from "../Icon.svelte";
  import Kind from "../Kind.svelte";

  let { model, items, recent = [], onpick, autofocus = false, placeholder = "Find a warframe, weapon, companion…", only = null, onclear, beside = false }: {
    model: Model; items: BuildableItem[]; recent?: BuildableItem[]; onpick: (unique: string) => void; autofocus?: boolean; placeholder?: string;
    /** One kind only (Browse by kind): its name, and which items are of it. */
    only?: { label: string; test: (x: BuildableItem) => boolean } | null;
    /** Drops `only`. */
    onclear?: () => void;
    /** A narrow box at the end of a line: its list is wider than it, from its right edge. */
    beside?: boolean;
  } = $props();
  /** Opens the list with the focus in the box (Browse by kind, New build). */
  export function focus() {
    stay();
    input?.focus();
    open = true;
  }
  /** Leaving the box closes the list a moment later; coming back before then keeps it. */
  let closing: ReturnType<typeof setTimeout> | undefined;
  function stay() {
    clearTimeout(closing);
  }
  function left() {
    stay();
    closing = setTimeout(() => (open = false), 120);
  }

  let q = $state("");
  let open = $state(false);
  let at = $state(0);
  let input = $state<HTMLInputElement | null>(null);
  const id = `pick-${Math.random().toString(36).slice(2, 8)}`;
  // Nothing typed: recent first, then yours; with neither (nothing read yet), the first of all.
  const list = $derived.by(() => {
    if (only) {
      const of = items.filter(only.test);
      return q.trim() ? searchItems(of, q, 60) : of.slice(0, 60);
    }
    if (q.trim()) return searchItems(items, q, 30);
    const seen = new Set(recent.map((r) => r.unique));
    const first = [...recent, ...items.filter((x) => x.owned && !seen.has(x.unique)).slice(0, 30 - recent.length)];
    return first.length ? first : items.slice(0, 30);
  });
  $effect(() => {
    void q;
    at = 0;
  });
  $effect(() => {
    if (autofocus) input?.focus();
  });
  function take(x: BuildableItem | undefined) {
    if (!x) return;
    onpick(x.unique);
    q = "";
    open = false;
    input?.blur();
  }
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      // The first press on a closed list opens it, at the top.
      if (!open) {
        open = true;
        at = 0;
        return;
      }
      at = (at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % Math.max(1, list.length);
      queueMicrotask(() => document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: "nearest" }));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Nothing is taken from a list that isn't shown.
      if (open) take(list[at]);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      open = false;
    }
  }
</script>

<div class="picker" class:open class:beside>
  <span class="glass" aria-hidden="true"><Icon name="search" size={14} /></span>
  <input
    bind:this={input}
    type="search"
    role="combobox"
    aria-expanded={open && list.length > 0}
    aria-controls="{id}-list"
    aria-activedescendant={open && list.length ? `${id}-${at}` : undefined}
    aria-autocomplete="list"
    aria-label="Find something to build"
    title="Type a name: anything that takes mods. Yours come first; ↑↓ to move, Enter to pick"
    {placeholder}
    bind:value={q}
    onfocus={stay}
    onclick={() => (open = true)}
    onblur={left}
    onkeydown={key}
    oninput={() => (open = true)}
  />
  {#if only}<button type="button" class="only" title="Show every kind again" onclick={() => onclear?.()}>Only {only.label}<Icon name="close" size={11} /></button>{/if}
  {#if open && list.length}
    <ul class="list" id="{id}-list" role="listbox" aria-label="Items">
      {#if only}<li class="head register" role="presentation">{only.label}</li>
      {:else if !q.trim() && recent.length}<li class="head register" role="presentation">Recent</li>{/if}
      {#each list as x, i (x.unique)}
        {#if !only && !q.trim() && i === recent.length && recent.length}<li class="head register" role="presentation">Yours</li>{/if}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li id="{id}-{i}" role="option" aria-selected={i === at} class:at={i === at} onmousedown={(e) => e.preventDefault()} onclick={() => take(x)} onmousemove={() => (at = i)}>
          <Thumb file={model.imageOf(x.name)} size={26} />
          <span class="nm">{x.name}</span>
          <span class="kd"><Kind kind={x.label} size={12} /></span>
          {#if x.owned}<span class="own" title="You have it">Yours</span>{/if}
        </li>
      {/each}
    </ul>
  {:else if open && q.trim()}
    <p class="list none dim small">Nothing that takes mods is called “{q.trim()}”.</p>
  {/if}
</div>

<style>
  .picker { position: relative; width: 100%; max-width: 48rem; }
  .only { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); height: 24px; display: inline-flex; align-items: center; gap: .35rem; padding: 0 .5rem; font-size: 11px; }
  .glass { position: absolute; left: .6rem; top: 50%; transform: translateY(-50%); color: var(--platinum-deep); pointer-events: none; display: inline-flex; }
  input { width: 100%; padding-left: 2rem; }
  .list { position: absolute; z-index: 20; top: calc(100% + 3px); left: 0; right: 0; max-height: 22rem; overflow: auto; margin: 0; padding: .25rem 0; list-style: none; background: var(--plate); border: 1px solid var(--rule-bright); box-shadow: 0 1rem 2.4rem rgb(0 0 0 / 55%); }
  .beside input { min-width: 0; }
  .beside .list { left: auto; width: min(26rem, 80vw); }
  .list.none { padding: .6rem .8rem; }
  .head { padding: .4rem .7rem .2rem; font-size: 11px; }
  li[role="option"] { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: .6rem; padding: .3rem .7rem; cursor: pointer; }
  li.at { background: var(--raised); box-shadow: inset 2px 0 0 var(--sec); }
  .nm { color: var(--platinum); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kd { font-family: var(--face-register); font-size: .72rem; letter-spacing: .1em; text-transform: uppercase; color: var(--platinum-deep); white-space: nowrap; }
  .own { font-family: var(--face-register); font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: var(--sec); }
</style>
