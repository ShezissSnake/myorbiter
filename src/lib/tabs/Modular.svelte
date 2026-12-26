<script lang="ts">
  // Modular: plan one kitgun, zaw, amp, MOA, hound, Predasite or Vulpaphyla from its parts. Pick a
  // family and a part for each role; the page shows the combination's numbers (the same as Builds'
  // Recipes card), where each part stands and where it's got, what the parts still to build take
  // less what you hold, and what of the family you've built already. The pick lives on this page
  // only; core/modularPlan.ts does the work.
  import type { Model } from "../core/model";
  import { bandOf, choicesFor, defaultPick, familyHoldings, pickForItem, planModular, PLAN_FAMILIES, STATE_LABEL, unknowns, type ModularPick, type PlanFamily } from "../core/modularPlan";
  import { RANKING_LABEL, type KitgunSlot, type PartRole, type Stat } from "../core/recipes";
  import { takeIntent } from "../intent.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import HelpMark from "../ui/HelpMark.svelte";
  import StatBox from "../ui/Stat.svelte";
  import Count from "../ui/Count.svelte";
  import Seg from "../ui/Seg.svelte";
  import WikiCredit from "../ui/WikiCredit.svelte";

  let { model }: { model: Model } = $props();

  let family = $state<PlanFamily>("kitgun");
  let pick = $state<ModularPick | null>(defaultPick("kitgun"));

  // A link may ask for an item by its identifying part's path ("modular?item=…", from the search).
  $effect(() => {
    const want = takeIntent("modular");
    if (!want?.item) return;
    const p = pickForItem(want.item);
    if (p) {
      family = p.family;
      pick = p;
    }
  });

  function setFamily(f: PlanFamily) {
    family = f;
    pick = defaultPick(f);
  }
  function setPart(role: PartRole, name: string) {
    if (!pick) return;
    // A new chamber, strike, prism, model or subspecies starts from its own best combination.
    if (choicesFor(pick.family, pick.slot)[0]?.role === role) pick = defaultPick(pick.family, name, pick.slot) ?? pick;
    else pick = { ...pick, parts: { ...pick.parts, [role]: name } };
  }
  function setSlot(slot: KitgunSlot) {
    if (!pick) return;
    pick = defaultPick("kitgun", pick.parts.chamber ?? null, slot);
  }

  const choices = $derived(choicesFor(family, pick?.slot));
  const plan = $derived(pick ? planModular(model, pick) : null);
  const have = $derived(familyHoldings(model, family));
  const cannot = $derived(unknowns(model, family));
  const info = $derived(PLAN_FAMILIES.find((f) => f.id === family)!);
  const figures = $derived(bandOf(plan, have));

  const fmt = (s: Stat) => (typeof s.value === "string" ? s.value : s.unit === "%" ? `${Math.round(s.value * 1000) / 10}%` : s.unit === "x" ? `${s.value.toFixed(1)}×` : s.unit === "s" ? `${s.value}s` : s.unit === "/s" ? `${s.value}/s` : Math.round(s.value).toLocaleString("en"));
  const RECIPE_WORDS: Record<string, string> = {
    absent: "Its recipe isn't in the recipe data: its resources aren't counted.",
    unread: "The recipes aren't read yet: its resources aren't counted.",
  };
</script>

<div class="page"><div class="page-inner">
  <PageHead title="Modular" help={{ band: "modular.band" }} brief="Plan a modular item from its parts." blurb="Pick a kitgun, zaw, amp, MOA, hound, Predasite or Vulpaphyla part by part: its numbers, where each part stands and where it's got, and the resources still to get, less what you hold.">
    {#snippet band()}
      <StatBox label="Parts to build or get" tone={figures.parts.value == null ? "dim" : undefined} note={figures.parts.note}>{#if figures.parts.value == null}?{:else}<Count value={figures.parts.value} />{/if}</StatBox>
      <StatBox label="Resources short" tone={figures.short.value ? "gold" : "dim"} note={figures.short.note}>{#if figures.short.value == null}?{:else}<Count value={figures.short.value} />{/if}</StatBox>
      <StatBox label={`${info.label}s built`} tone="dim" note={figures.built.note}>{#if figures.built.value == null}?{:else}<Count value={figures.built.value} />{/if}</StatBox>
    {/snippet}
  </PageHead>

  {#if cannot.length}
    <ul class="cannot" aria-label="What MyOrbiter can't know here">
      {#each cannot as line (line)}<li class="small">{line}</li>{/each}
    </ul>
  {/if}

  <section class="pick" data-card="modular-pick" aria-label="Pick the parts">
    <div class="bar">
      <Seg label="Family" bind:value={() => family, (v) => setFamily(v)} options={PLAN_FAMILIES.map((f) => ({ v: f.id, label: f.label, title: `Plan a ${f.build}` }))} />
      {#if family === "kitgun" && pick}<Seg label="As a" bind:value={() => pick?.slot ?? "secondary", (v) => setSlot(v)} options={[{ v: "secondary", label: "Secondary", title: "A secondary kitgun" }, { v: "primary", label: "Primary", title: "A primary kitgun" }]} />{/if}
      <HelpMark part="modular.pick" />
    </div>
    {#if family === "kdrive"}
      <p class="none">MyOrbiter has no part data for K-Drives: no names or numbers for reactors, noses and jets, so there's nothing to pick. What you've built and hold of them is below.</p>
    {:else if !choices.length || !pick}
      <p class="none">The bundled part tables didn't load, so no parts can be picked. Reloading the window reads them again.</p>
    {:else}
      <div class="roles">
        {#each choices as c (c.role)}
          <label class="role">
            <span class="register">{c.label}</span>
            <select value={pick.parts[c.role] ?? ""} onchange={(e) => setPart(c.role, (e.currentTarget as HTMLSelectElement).value)} aria-label={c.label}>
              {#each c.names as n (n)}<option value={n}>{n}</option>{/each}
            </select>
          </label>
        {/each}
      </div>
      <p class="dim small">The other parts start at the first combination in {RANKING_LABEL} for the part the item goes by; change any of them.</p>
    {/if}
  </section>

  {#if plan}
    <section class="numbers" data-card="modular-numbers" aria-label="Its numbers">
      <h2 class="register">{plan.slot ? `${plan.name} · ${plan.slot}` : plan.name}{#if plan.built} <span class="tag good" title="You have a copy of exactly this combination">Built already</span>{:else if plan.builtSlotUnknown} <span class="tag" title="You have a copy of these parts, but the gear read doesn't say whether as a primary or a secondary">Built, slot not known</span>{/if}</h2>
      {#if plan.stats}
        <dl class="stats">
          {#each plan.stats as s (s.id)}<div><dt>{s.label}</dt><dd>{fmt(s)}</dd></div>{/each}
        </dl>
        {#each plan.gaps as g (g)}<p class="dim small">{g}</p>{/each}
        <WikiCredit />
      {:else}
        <p class="none">The bundled tables have no numbers for this combination, so none are shown.</p>
      {/if}
      <HelpMark part="modular.numbers" corner />
    </section>

    <section class="plist" data-card="modular-parts" aria-label="Its parts">
      <h2 class="register">Parts</h2>
      <ul>
        {#each plan.parts as p (p.role)}
          <li class={p.state}>
            <span class="pr register">{p.label}</span>
            <b class="name-mark">{p.name}</b>
            <span class="tag" class:ok={p.state === "built" || p.state === "caught"} class:warn={p.state === "blueprint" || p.state === "building"}>{STATE_LABEL[p.state]}{#if p.held > 1} ×{p.held}{/if}</span>
            <span class="where small">{p.where}</span>
            {#if RECIPE_WORDS[p.recipe]}<span class="small norecipe">{RECIPE_WORDS[p.recipe]}</span>{/if}
          </li>
        {/each}
      </ul>
      {#if plan.assemble}<p class="small dim">{plan.gild ? `Put together at ${plan.assemble}. Gilded at ${plan.gild}.` : `Put together at ${plan.assemble}.`}</p>{:else if plan.gild}<p class="small dim">Revived and gilded at {plan.gild}.</p>{/if}
      <HelpMark part="modular.parts" corner />
    </section>

    <section class="resources" data-card="modular-resources" aria-label="Resources still to get">
      <h2 class="register">Resources for the parts still to build</h2>
      {#if plan.resources.length}
        <table>
          <thead><tr><th>Resource</th><th>Needed</th><th>Held</th><th>Still to get</th><th>For</th></tr></thead>
          <tbody>
            {#each plan.resources as r (r.path)}
              <tr class:short={r.have < r.need}>
                <td>{r.name}</td>
                <td class="num">{r.need.toLocaleString("en")}</td>
                <td class="num">{have.inventoryRead ? r.have.toLocaleString("en") : "?"}</td>
                <td class="num">{Math.max(0, r.need - r.have).toLocaleString("en")}</td>
                <td class="small dim">{r.for.join(", ")}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if plan.creditsLeftOut.length}<p class="small norecipe">{plan.credits ? `And ${plan.credits.toLocaleString("en")} credits for the builds, before putting it together, not counting the credits for ${plan.creditsLeftOut.join(", ")}: the recipe data doesn't give them.` : `The credits for ${plan.creditsLeftOut.join(", ")} aren't in the recipe data, so no credits are counted.`}</p>{:else if plan.credits}<p class="small dim">And {plan.credits.toLocaleString("en")} credits for the builds, before putting it together.</p>{/if}
      {:else if plan.noRecipe.length}
        <p class="none">No resources counted: no recipe is known for {plan.noRecipe.join(", ")}.</p>
      {:else}
        <p class="none">Nothing left to build: every part is built, being built, or caught.</p>
      {/if}
      {#if plan.resources.length && plan.noRecipe.length}<p class="small norecipe">Not counted, no recipe known: {plan.noRecipe.join(", ")}.</p>{/if}
      <HelpMark part="modular.resources" corner />
    </section>
  {/if}

  <section class="built" data-card="modular-built" aria-label="What you have of this family">
    <h2 class="register">Your {info.build}s</h2>
    {#if have.copies.length}
      <ul class="copies">
        {#each have.copies as c, i (i)}<li><b>{c.name}</b>{#if c.slot} <span class="dim small">{c.slot}</span>{/if}{#if c.gilded} <span class="tag ok">Gilded</span>{/if}</li>{/each}
      </ul>
    {:else if have.gearKnown}
      <p class="none">None built.</p>
    {:else}
      <p class="none">{have.oddBuild ? "Not known: the parts of one of your builds couldn't be read." : "Not known: TennoScope hasn't read your gear."}</p>
    {/if}
    {#if have.loose.length}<p class="small">Held, not yet put together: {have.loose.map((l) => (l.count > 1 ? `${l.name} ×${l.count}` : l.name)).join(", ")}.</p>{/if}
    {#if have.mastered.length}<p class="small dim">Mastered: {have.mastered.join(", ")}.</p>{/if}
    <HelpMark part="modular.built" corner />
  </section>
</div></div>

<style>
  section { position: relative; margin: 0 0 var(--step); padding: .9rem 2.4rem .9rem 1rem; border: 1px solid var(--rule); background: var(--plate); }
  h2 { margin: 0 0 .6rem; }
  /* The page-wide filter row is a plate of its own; inside this plate it is only a row. */
  .bar { display: flex; flex-wrap: wrap; gap: .6rem 1rem; align-items: center; margin: 0 0 .7rem; padding: 0; background: none; border: 0; }
  .roles { display: flex; flex-wrap: wrap; gap: .6rem 1rem; }
  .role { display: flex; flex-direction: column; gap: .25rem; }
  .role select { min-width: 11rem; }
  .cannot { margin: 0 0 var(--step); padding: .6rem 1rem .6rem 2rem; border: 1px solid var(--gold-dim); color: var(--platinum); }
  .none { margin: 0; color: var(--platinum-dim); }
  .stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: .4rem 1rem; margin: 0 0 .6rem; }
  .stats div { display: flex; justify-content: space-between; gap: .5rem; border-bottom: 1px solid var(--rule); padding: .15rem 0; }
  .stats dt { color: var(--platinum-dim); }
  .stats dd { margin: 0; color: var(--platinum); font-variant-numeric: tabular-nums; text-align: right; }
  .plist ul, .copies { list-style: none; margin: 0 0 .5rem; padding: 0; display: grid; gap: .45rem; }
  .plist li { display: grid; grid-template-columns: 6.5rem 10rem auto 1fr; gap: .2rem .8rem; align-items: baseline; }
  .plist .where, .plist .norecipe { grid-column: 2 / -1; }
  .norecipe { color: var(--gold); }
  .where { color: var(--platinum-dim); }
  table { width: 100%; border-collapse: collapse; font-size: .86rem; }
  th { text-align: left; color: var(--platinum-dim); font-weight: 500; border-bottom: 1px solid var(--rule); padding: .25rem .4rem; }
  td { padding: .25rem .4rem; border-bottom: 1px solid color-mix(in srgb, var(--rule) 50%, transparent); }
  td.num { font-variant-numeric: tabular-nums; text-align: right; }
  tr.short td:first-child { color: var(--gold); }
</style>
