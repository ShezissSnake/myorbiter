<script lang="ts">
  // Why a page has nothing true to show, and its one next step (core/emptyWhy.ts), as one line and
  // one button. The button only names the step; the app does it (nextStep.svelte.ts): open the
  // TennoScope panel, or Sync. A step the app didn't give (a page drawn on its own) has no button.
  import { STEP_LABEL, type EmptyWhy } from "../core/emptyWhy";
  import { nextStep } from "../nextStep.svelte";

  let { why, bare = false }: { why: EmptyWhy; bare?: boolean } = $props();
  const step = $derived(why.step && nextStep.can(why.step) ? why.step : null);
</script>

<div class="why" class:bare role="status" data-empty-step={why.step ?? "none"}>
  <p>{why.words}</p>
  {#if step}<button type="button" class="stamp" onclick={() => nextStep.take(step)}>{STEP_LABEL[step]}</button>{/if}
</div>

<style>
  .why { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem 1rem; margin: 0 0 1rem; padding: .65rem .9rem; border: 1px solid var(--rule); border-left: 2px solid var(--gold-dim); color: var(--platinum-dim); font-size: .86rem; }
  .why p { flex: 1 1 22rem; margin: 0; max-width: 72ch; }
  .why button { flex: none; }
  /* In a list or a showcase, where the list's own empty text would be: no frame of its own. */
  .bare { border: 0; padding: 1.2rem 0 1.4rem; margin: 0; }
</style>
