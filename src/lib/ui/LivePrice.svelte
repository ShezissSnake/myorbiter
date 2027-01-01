<script lang="ts">
  // An item's price on warframe.market right now, on the item itself: the best buyer and the
  // cheapest seller the player can trade with, the two figures the buy order form shows when it
  // opens. Read when it's first shown, and again for another item. It posts nothing.
  import { untrack } from "svelte";
  import { mkt, type LiveEnds } from "../marketStore.svelte";
  import P from "./P.svelte";

  let { name, unique = null }: { name: string; unique?: string | null } = $props();

  /** The read's answer: null while it's under way, "failed" when it couldn't be made, "unlisted" when warframe.market doesn't list the item. */
  let read = $state<LiveEnds | "failed" | "unlisted" | null>(null);
  const current = $derived(`${name}|${unique}`);
  $effect(() => {
    // Only another item reads again: neither the same item's new row (the model is built again
    // while a row stays open in the table) nor anything the store looks at on the way does. An
    // answer that comes after another item was opened is the other item's to leave alone.
    const want = current;
    read = null;
    void untrack(() => mkt.liveEnds(name, unique)).then(
      (ends) => {
        if (current === want) read = ends ?? "unlisted";
      },
      () => {
        if (current === want) read = "failed";
      },
    );
  });
  /** Which copies the figures are of, where the item has several: unranked ones, its first variant (a relic: intact), a sculpture's with stars in or not. */
  const kind = $derived(read && typeof read === "object" ? [read.rank === 0 ? "unranked" : null, read.subtype, read.anyStars ? "filled or empty" : null].filter((x) => x != null).join(", ") : "");
</script>

<p class="small live">
  {#if read == null}<span>Reading its order book…</span>
  {:else if read === "failed"}<span class="warn">Couldn't read its order book from warframe.market.</span>
  {:else if read === "unlisted"}<span>Not listed on warframe.market.</span>
  {:else if read.topBuy == null && read.cheapestSell == null}<span>Nobody is buying or selling it right now{kind ? ` (${kind})` : ""}.</span>
  {:else}
    <span>Live on warframe.market{kind ? `, ${kind}` : ""}:</span>
    <span title="The highest buy order from someone you can trade with">Best buyer <P v={read.topBuy} /></span>
    <span title="The cheapest seller you can trade with, online now">Cheapest seller <P v={read.cheapestSell} /></span>
  {/if}
</p>

<style>
  /* As the buy order form sets the same two figures. */
  .live { display: flex; flex-wrap: wrap; gap: .3rem 1.1rem; margin: 0 0 .8rem; color: var(--platinum-dim); }
  .live span { display: inline-flex; align-items: center; gap: .35rem; }
  .warn { color: var(--gold); }
</style>
