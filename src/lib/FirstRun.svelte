<script lang="ts">
  // The first start's one question, asked before TennoScope starts at all: may it read the game's
  // memory (Full mode), or only the reward screen (Overlay)? Full mode's warning is the same words
  // as beside every other switch that turns it on, and the page it names opens from it without
  // answering. There's no closing it without an answer: a click outside does nothing, and Esc is
  // the safe answer (overlay only); either is changed later in Settings, TennoScope.
  import { scrim } from "./ui/scrim";
  import HelpMark from "./ui/HelpMark.svelte";
  import { trap } from "./ui/trap";
  import { opens, shade } from "./motion";
  import FullModeWarning from "./FullModeWarning.svelte";
  import type { TennoscopeAccess } from "./backend";
  import { ts } from "./tennoscopeStore.svelte";
  import { absentWords, copyAbsent } from "./core/tsMissing";

  // `step`: "Step 1 of 4" when the question opens the setup (SetupWizard.svelte follows it), with
  // its Use defaults, which is the safe answer too.
  let { onanswer, step = null }: { onanswer: (access: TennoscopeAccess) => void; step?: string | null } = $props();
  // Esc answers the safe way: overlay only, nothing read from the game's memory (changed any time
  // in Settings, TennoScope). Not in its first moment either.
  function onkey(e: KeyboardEvent) {
    if (e.key !== "Escape" || !ready) return;
    e.preventDefault();
    onanswer("--access=overlay");
  }
  // It opens by itself during start-up: a click meant for the page behind doesn't answer it.
  let ready = $state(false);
  // The status is read before the question is asked (App.svelte): a copy known missing is said here.
  const absent = $derived(copyAbsent(ts.status));
  $effect(() => {
    const t = setTimeout(() => (ready = true), 600);
    return () => clearTimeout(t);
  });
</script>

<svelte:window onkeydown={onkey} />
<div class="scrim" use:scrim in:shade|global out:shade|global>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="first-run-title" aria-describedby="first-run-what first-run-warning" tabindex="-1" in:opens|global={{ fade: false }} out:opens|global={{ fade: false }} use:trap>
    <header>
      <span class="register kicker">First start{step ? ` · ${step}` : ""}</span>
      <h2 class="mark" id="first-run-title">Should TennoScope read your inventory?</h2>
      <HelpMark part="first-run" corner />
    </header>
    <div class="prose" id="first-run-what">
      <p>{#if absent}{absentWords(absent)} You can still choose now: the Getting set up page after this says how to get it back.{:else}TennoScope comes inside MyOrbiter: there is nothing to download or install.{/if} It reads the game for MyOrbiter, and each choice is what it may read.</p>
      <ul>
        <li><b>Overlay only</b> gives you the reward screen (the best item to take, drawn over it), relic runs, fissures, alerts and the world's clocks, prices and your warframe.market listings: everything that doesn't need your inventory.</li>
        <li><b>Full mode</b> adds your own collection, read from the running game: what your items are worth, your mastery, your Foundry and the spares to sell.</li>
      </ul>
    </div>
    <p class="warn" id="first-run-warning"><FullModeWarning disabled={!ready} /></p>
    <p class="dim small">Playing on a console? Prices, trading and Orders work without either; reading your inventory needs the PC game.</p>
    <p class="dim small">MyOrbiter doesn't start TennoScope or ask it anything until you choose. You can change it any time in Settings, TennoScope.</p>
    <footer>
      {#if step}<button type="button" class="link quiet defaults" data-field="setup.first-defaults" disabled={!ready} title="The default: overlay only, nothing read from the game's memory (the same as Not now)" onclick={() => onanswer("--access=overlay")}>Use defaults</button>{/if}
      <button class="stamp" disabled={!ready} onclick={() => onanswer("--access=overlay")}>Not now: overlay only</button>
      <button class="stamp" disabled={!ready} onclick={() => onanswer("--access=full")}>Read my inventory (Full mode)</button>
    </footer>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 50; background: rgb(6 7 9 / 72%); display: grid; place-items: center; padding: 1rem; }
  .dialog { clip-path: var(--cut); width: min(40rem, 100%); max-height: calc(100vh - 2rem); overflow: auto; background: var(--plate); border: 1px solid var(--rule-bright); box-shadow: 0 1.5rem 4rem rgb(0 0 0 / 50%), inset 3px 0 0 var(--gold-dim); padding: 1.3rem 1.5rem 1.1rem; display: grid; gap: .9rem; outline: none; }
  header { display: grid; gap: .3rem; position: relative; padding-right: 2rem; }
  .kicker { color: var(--gold); }
  h2 { font-size: 1.7rem; margin: 0; }
  p { margin: 0; }
  ul { margin: .5rem 0 0; padding-left: 1.2rem; display: grid; gap: .35rem; }
  .warn { color: var(--platinum-deep); line-height: 1.5; border-left: 2px solid var(--gold-dim); padding-left: .7rem; }
  .dim { color: var(--platinum-deep); }
  .small { font-size: .8rem; }
  footer { display: flex; flex-wrap: wrap; gap: .7rem; justify-content: flex-end; padding-top: .3rem; }
  .defaults { margin-right: auto; }
</style>
