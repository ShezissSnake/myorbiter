<script lang="ts">
  // Mastery's Adversary view (core/adversary.ts): every Kuva, Tenet and Coda weapon by the adversary
  // that carries it, held and mastered or not, how each is got and a link to its own page on
  // Overframe; for each group, the mods that finish the adversary (a warning when they fall short)
  // and what the game asks before one appears; and which warframe gives which bonus element.
  // Mastered weapons are shown too.
  import type { Model } from "../core/model";
  import { ADVERSARY, BONUS_RANGE, FAMILY_KINDS, PROGENITOR, PROGENITOR_SOURCE, adversaryGroups, adversaryWeapons, isLeft, modCheck, modWarning, noRead, type AdversaryKind, type ModFamily } from "../core/adversary";
  import { loadOverframe, OVERFRAME_SITE, type OverframeFile } from "../core/builds/overframeList";
  import { details } from "../details.svelte";
  import { links, openUrl } from "../links.svelte";
  import Opening from "./Opening.svelte";
  import Seg from "./Seg.svelte";
  import Thumb from "./Thumb.svelte";
  import HelpMark from "./HelpMark.svelte";

  let { model }: { model: Model } = $props();

  let show = $state<"all" | "left">("all");
  let group = $state<"all" | AdversaryKind>("all");
  let overframe = $state<OverframeFile | null>(null);
  $effect(() => {
    let live = true;
    loadOverframe().then((f) => live && (overframe = f));
    return () => (live = false);
  });

  const unread = $derived(noRead(model));
  const groups = $derived(adversaryGroups(adversaryWeapons(model, overframe)).filter((g) => group === "all" || g.kind === group));
  const mods = $derived({ requiem: modCheck(model, "requiem"), antivirus: modCheck(model, "antivirus") } as Record<ModFamily, ReturnType<typeof modCheck>>);
  const FAMILY_WORD: Record<ModFamily, string> = { requiem: "Requiem mods", antivirus: "Antivirus mods" };
  const showTable = $derived(group !== "coda");
</script>

<div class="bar">
  <Seg label="Show" bind:value={show} options={[{ v: "all", label: "Every weapon", title: "Every Kuva, Tenet and Coda weapon, mastered ones too" }, { v: "left", label: "Left", title: "Only the weapons you haven't mastered" }]} />
  <Seg label="Adversary" bind:value={group} options={[{ v: "all", label: "All" }, { v: "kuva", label: "Kuva", title: "Kuva Lich weapons" }, { v: "tenet", label: "Tenet", title: "Sister of Parvos weapons" }, { v: "coda", label: "Coda", title: "Technocyte Coda weapons" }]} />
  <HelpMark part="mastery.adversary" />
</div>

{#if unread}
  <p class="unread small" role="status">Your inventory hasn't been read yet, so which of these you hold or have mastered, and which mods you have, isn't known. Every weapon is listed with how it's got.</p>
{/if}

{#each groups as g (g.kind)}
  {@const info = ADVERSARY[g.kind]}
  {@const c = mods[info.mods]}
  {@const warning = modWarning(c)}
  {@const game = FAMILY_KINDS[info.mods]}
  {@const short = game != null && c.kinds.length > 0 && c.kinds.length < game}
  {@const shown = show === "left" ? g.weapons.filter(isLeft) : g.weapons}
  <section class="adv" data-kind={g.kind}>
    <header>
      <h3 class="mark">{info.label} <span class="dim">· {info.adversary}</span></h3>
      {#if !unread}<span class="counts" title="Held now, mastered (sold ones included), of every {info.label} weapon in the item catalog"><b>{g.held}</b> held · <b>{g.mastered}</b> mastered · of {g.total}</span>{:else}<span class="counts dim">{g.total} weapons</span>{/if}
    </header>

    <div class="needs">
      <div class="mods">
        <span class="label register">{FAMILY_WORD[info.mods]}</span>
        {#if !c.kinds.length}
          <span class="dim small">The item catalog lists none yet.</span>
        {:else}
          <span class="chips">
            {#each c.kinds as k (k.unique)}<span class="chip" class:have={c.known && k.have > 0} class:gone={c.known && k.have <= 0} title={c.known ? (k.have > 0 ? `${k.name}: ${k.have} held` : `${k.name}: none held`) : k.name}>{k.name}{#if c.known && k.have > 0}<small>{k.have}</small>{/if}</span>{/each}
            {#if c.standIn}<span class="chip standin" class:have={c.known && c.standIn.have > 0} title={`${c.standIn.name} stands in for any one Requiem mod${c.known ? `: ${c.standIn.have > 0 ? `${c.standIn.have} held` : "none held"}` : ""}`}>{c.standIn.name}{#if c.known && c.standIn.have > 0}<small>{c.standIn.have}</small>{/if}</span>{/if}
          </span>
          {#if short}<p class="dim small rule">The item catalog lists {c.kinds.length} of the game's {game}.</p>{/if}
        {/if}
        <p class="dim small rule">{info.modsRule}</p>
        {#if warning}<p class="warn small" role="note">{warning}</p>{:else if c.known && c.kinds.length}<p class="covered small">{c.missing.length ? `${c.missing[0]} missing: ${c.standIn?.name ?? ""} stands in for it.` : short ? "You hold every one the item catalog lists." : "You hold every one."}</p>{/if}
      </div>
      <div class="start small">
        <span class="label register">Where to start</span>
        <p>{info.start}</p>
        {#if info.popular}<p class="dim">Popular with players: {info.popular}.</p>{:else}<p class="dim">MyOrbiter knows of no particular place to find one.</p>{/if}
        {#if g.kind === "coda"}<p class="dim">A Coda's weapons are outside the progenitor table: no warframe sets their bonus element.</p>{/if}
      </div>
    </div>

    {#if !g.total}
      <p class="dim small none">The item catalog lists no {info.label} weapons.</p>
    {:else if !shown.length}
      <p class="dim small none">Every {info.label} weapon is mastered.</p>
    {:else}
      <ol class="ws">
        {#each shown as w (w.unique)}
          <li class:mastered={w.mastered}>
            <button class="it" data-opens aria-label="{w.name}: details" onclick={() => details.open(w.unique)}>
              <Thumb file={model.imageOf(w.name)} name={w.name} size={34} />
              <span class="nm"><b class="mark">{w.name}</b><span class="dim small">{w.category}</span></span>
            </button>
            <span class="state">
              {#if unread}<span class="tag dim">Not known</span>
              {:else if w.mastered}<span class="tag mastery">Mastered{w.held ? "" : " · not held"}</span>
              {:else if w.held}<span class="tag ok">Held · rank it to 40</span>
              {:else}<span class="tag">Not yet</span>{/if}
              {#each w.bonuses as b, i (i)}{#if b.element}<span class="bonus small" title="This copy's bonus element, as the game's inventory says">{b.element}</span>{/if}{/each}
            </span>
            <span class="how small" title={w.acq.how}>{w.acq.how}</span>
            <span class="out">
              {#if w.overframe}{@const url = w.overframe}<button type="button" class="link small" title="Open {OVERFRAME_SITE}'s own page for {w.name} in your browser: all its builds, its most used mods and more" aria-busy={links.isOpening(url)} onclick={() => openUrl(url)}><Opening {url}>{OVERFRAME_SITE} ↗</Opening></button>{/if}
            </span>
          </li>
        {/each}
      </ol>
    {/if}
  </section>
{/each}

{#if showTable}
  <section class="prog" aria-label="Bonus element by progenitor warframe">
    <h3 class="register">Bonus element by progenitor</h3>
    <p class="small dim">The warframe a Kuva Lich or a Sister of Parvos comes from sets the bonus element of the weapon it carries; a Prime or Umbra gives its base frame's. The bonus is {BONUS_RANGE}. A Technocyte Coda is outside this table.</p>
    <dl>
      {#each PROGENITOR as r (r.element)}<dt>{r.element}</dt><dd>{r.frames.join(", ")}</dd>{/each}
    </dl>
    <p class="small dim src">From the official wiki, {PROGENITOR_SOURCE.site}, "{PROGENITOR_SOURCE.page}", last edited {PROGENITOR_SOURCE.edited}.</p>
  </section>
{/if}

<style>
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem 1.2rem; margin-bottom: 1rem; }
  .unread { margin: 0 0 1rem; padding: .45rem .7rem; border-left: 2px solid var(--gold-dim); background: var(--well); color: var(--platinum-dim); max-width: 80ch; }
  .adv { margin-bottom: 1.8rem; }
  .adv header { display: flex; flex-wrap: wrap; align-items: baseline; gap: .4rem 1.2rem; border-bottom: 1px solid var(--rule-bright); padding-bottom: .35rem; margin-bottom: .7rem; }
  .adv h3 { margin: 0; font-size: 1.15rem; }
  .counts { font-variant-numeric: tabular-nums; color: var(--platinum-dim); }
  .counts b { color: var(--platinum); }
  .needs { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: .8rem 1.6rem; margin-bottom: .8rem; }
  :global(html[data-room~="lt900"]) .needs { grid-template-columns: minmax(0, 1fr); }
  .label { display: block; font-size: 11px; color: var(--platinum-deep); margin-bottom: .3rem; }
  .chips { display: flex; flex-wrap: wrap; gap: .3rem; }
  .chip { font-family: var(--face-register); font-size: .77rem; letter-spacing: .06em; padding: .18rem .45rem; border: 1px solid var(--rule-bright); color: var(--platinum-dim); }
  .chip small { margin-left: .35rem; color: var(--gold); font-weight: 600; }
  .chip.have { border-color: var(--gold-dim); color: var(--platinum); }
  .chip.gone { border-style: dashed; opacity: .75; }
  .chip.standin { font-style: italic; }
  .rule { margin: .35rem 0 0; max-width: 70ch; }
  .warn { margin: .45rem 0 0; color: var(--gold); }
  .covered { margin: .45rem 0 0; color: var(--platinum-dim); }
  .start p { margin: 0 0 .25rem; line-height: 1.4; max-width: 70ch; }
  .none { margin: .2rem 0 0; }
  .ws { list-style: none; margin: 0; padding: 0; display: grid; gap: .1rem; }
  .ws li { display: grid; grid-template-columns: minmax(12rem, 1fr) 13rem minmax(0, 2fr) 7rem; gap: .9rem; align-items: center; padding: .35rem .5rem; border-top: 1px solid var(--rule); }
  .ws li:hover { background: var(--raised); }
  .ws li.mastered .mark { color: var(--platinum-dim); }
  :global(html[data-room~="lt900"]) .ws li { grid-template-columns: minmax(10rem, 1fr) 11rem 7rem; }
  :global(html[data-room~="lt900"]) .how { grid-column: 1 / -1; grid-row: 2; }
  .it { all: unset; cursor: pointer; display: flex; align-items: center; gap: .6rem; min-width: 0; }
  .it:hover .mark { color: var(--gold); }
  .it:focus-visible { outline: 1px solid var(--gold); outline-offset: 2px; }
  .nm { display: grid; min-width: 0; }
  .nm b { font-size: 1rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .state { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .5rem; }
  .bonus { font-family: var(--face-register); letter-spacing: .06em; color: var(--platinum); }
  .how { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.35; color: var(--platinum-dim); }
  .out { text-align: right; }
  .prog { margin: .4rem 0 1.4rem; max-width: 90ch; }
  .prog h3 { font-size: 11px; color: var(--platinum-deep); margin: 0 0 .4rem; }
  .prog p { margin: 0 0 .5rem; line-height: 1.4; }
  .prog dl { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: .25rem 1rem; margin: 0 0 .5rem; }
  .prog dt { font-family: var(--face-register); letter-spacing: .06em; color: var(--platinum); }
  .prog dd { margin: 0; color: var(--platinum-dim); }
</style>
