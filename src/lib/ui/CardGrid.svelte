<script lang="ts">
  import type { Snippet } from "svelte";
  import { roving, type RovingOptions } from "./roving";
  // Cards flowing into as many columns as fit. One Tab stop for the lot, the arrow keys between
  // the cards (roving.ts): a page of hundreds takes one Tab, not hundreds, to get past.
  // `keys`: how the arrow keys find the cards (roving.ts), for a list that draws its cards in list
  // items and only those near the window (Browse.svelte). `labelledby`: the grid is a list, named
  // by that heading, whose items say their own place in it.
  let { min = "17rem", children, keys = {}, labelledby, grid = $bindable(null) }: { min?: string; children: Snippet; keys?: RovingOptions; labelledby?: string; grid?: HTMLElement | null } = $props();
</script>

<div class="grid" style:--min={min} use:roving={keys} role={labelledby ? "list" : undefined} aria-labelledby={labelledby} bind:this={grid}>{@render children()}</div>

<style>
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(var(--min), 100%), 1fr)); gap: .8rem; }
</style>
