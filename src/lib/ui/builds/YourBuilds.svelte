<script lang="ts" module>
  import type { Build, TierResult } from "../../core/builds";
  import type { CatalogItem } from "../../core/types";

  /** One saved build as the landing lists it: its tier and what it is missing against the inventory. */
  export interface YourBuildRow {
    b: Build;
    tier: TierResult;
    have: number;
    of: number;
    todo: number;
    /** Of `todo`: to get, to build or claim, and only to rank up. */
    get: number;
    build: number;
    rank: number;
    /** Lines MyOrbiter couldn't check: not counted in have or of. */
    unchecked: number;
    /** Endo and credits to rank its mods (partial when a mod's rarity isn't covered). */
    endo: number;
    credits: number;
    partial: boolean;
  }
  /** An item's saved builds, newest first. */
  export interface YourBuildGroup {
    item: CatalogItem;
    label: string;
    rows: YourBuildRow[];
  }
</script>

<script lang="ts">
  // The landing's Your builds: every saved build (but Overframe's links), grouped by item, the item
  // changed last first; each with its tier, what it is missing against the inventory, and the Endo
  // and credits ranking its mods takes against what the last inventory read holds. New build sits
  // in its head.
  import { ageLine, buildStatus, sourceName, tierWord, UNSURE_TIP, type Wallet } from "../../core/buildsPage";
  import HelpMark from "../HelpMark.svelte";
  import Icon from "../Icon.svelte";
  import Kind from "../Kind.svelte";
  import Segments from "../Segments.svelte";
  import GameIcon from "../GameIcon.svelte";

  let { groups, wallet, onopen, onitem, onnew }: { groups: YourBuildGroup[]; wallet: Wallet; onopen: (b: Build) => void; onitem: (unique: string) => void; onnew: () => void } = $props();

  /** Items shown before "Show all": the rest fold, so a long list doesn't push Browse by kind away. */
  const FIRST = 8;
  let all = $state(false);
  const shown = $derived(all ? groups : groups.slice(0, FIRST));
  const total = $derived(groups.reduce((n, g) => n + g.rows.length, 0));
  const fig = (n: number) => n.toLocaleString("en");
  const titleOf = (b: Build) => b.title ?? (b.source === "mine" ? "Your build" : b.source === "orbiter" ? "MyOrbiter's suggestion" : "Pasted build");
  const endoTip = (r: YourBuildRow) => {
    const held = (h: number | null, unit: string, need: number) => (h == null ? `your ${unit} not read yet` : need > h ? `${fig(need - h)} short of the ${fig(h)} held` : `of ${fig(h)} held`);
    return `To rank its mods: ${fig(r.endo)} Endo (${held(wallet.endo, "Endo", r.endo)}) and ${fig(r.credits)} credits (${held(wallet.credits, "credits", r.credits)})${r.partial ? ". Partial: a mod's rarity isn't one the rule covers" : ""}`;
  };
</script>

<section class="plate-box yourb" aria-label="Your builds">
  <div class="plate-head">
    <span class="register">Your builds</span>
    {#if total}<span class="cnt">{fig(total)} build{total === 1 ? "" : "s"} for {groups.length} item{groups.length === 1 ? "" : "s"}</span>{/if}
    <button type="button" class="primary newb" title="Make a build of your own: pick what it's for, then fill it slot by slot" onclick={onnew}><Icon name="plus" size={12} /> New build</button>
    <HelpMark part="builds.yours" />
  </div>
  {#if !groups.length}
    <p class="none dim">No builds of yours yet. New build makes one: pick what it's for, then fill it slot by slot. A build pasted or saved on an item's page is listed here too.</p>
  {:else}
    <div class="scroll">
    <table>
      <thead><tr><th>Build</th><th class="c-tier">Tier</th><th>Against your inventory</th><th class="right c-endo">To rank</th><th class="right c-when">Changed</th></tr></thead>
      {#each shown as g (g.item.uniqueName)}
        <tbody>
          <tr class="grp">
            <th colspan="5" scope="rowgroup"><button type="button" class="link gi" title="Every build for {g.item.name}, in its tiers" onclick={() => onitem(g.item.uniqueName)}><Kind kind={g.label} label={g.item.name} size={12} /></button><span class="gn dim">{g.rows.length} build{g.rows.length === 1 ? "" : "s"}</span></th>
          </tr>
          {#each g.rows as r (r.b.id)}
            <tr>
              <td><span class="named"><button type="button" class="link rb" title="Open {titleOf(r.b)} on {g.item.name}" onclick={() => onopen(r.b)}>{titleOf(r.b)}</button><span class="src dim">{sourceName(r.b.source)}</span></span></td>
              <td class="c-tier"><span class="tag" title={r.tier.unsure ? UNSURE_TIP : null}>{tierWord(r.tier)}</span></td>
              <td><span class="inv"><Segments key="build:{r.b.id}:inv" value={r.have} max={Math.max(1, r.of)} fill label="{r.have} of {r.of} things this build takes that MyOrbiter could check, against your inventory{r.unchecked ? `; ${r.unchecked} it couldn't check` : ''}" /><span class:dim={r.todo > 0 || r.unchecked > 0} title={r.unchecked ? "Lines MyOrbiter can't see yet (the Helminth, an Arcane Adapter, what's already on your copy) aren't counted as done" : null}>{buildStatus(r)}</span></span></td>
              <td class="right c-endo">{#if r.endo || r.partial}<span class="endo" class:over={wallet.endo != null && r.endo > wallet.endo} title={endoTip(r)}><GameIcon name="endo" size={12} />{fig(r.endo)}{r.partial ? "+" : ""}</span>{:else}<span class="dim">Ranked</span>{/if}</td>
              <td class="right dim c-when">{ageLine(r.b, Date.now()).replace(/^(added|updated) /, "")}</td>
            </tr>
          {/each}
        </tbody>
      {/each}
    </table>
    </div>
    {#if groups.length > FIRST}
      <button type="button" class="link more" aria-expanded={all} onclick={() => (all = !all)}><span class="chev" class:open={all} aria-hidden="true">›</span> {all ? "Fewer" : `All ${fig(total)} builds, for ${groups.length} items`}</button>
    {/if}
  {/if}
</section>

<style>
  .plate-box { background: var(--plate-sheen), var(--plate); border: 1px solid var(--rule); box-shadow: var(--plate-light); min-width: 0; }
  /* The table scrolls inside the box, never past it, in a pane too narrow for it. */
  .scroll { overflow-x: auto; }
  .cnt { font-size: .8rem; color: var(--platinum-dim); font-variant-numeric: tabular-nums; }
  /* New build after the head's rule, at its right; the "?" last. */
  .newb { order: 9; display: inline-flex; align-items: center; gap: .45rem; padding: .26rem .7rem; font-size: 11px; }
  .plate-head > :global(.helpmark) { order: 10; }
  .none { margin: 0; padding: .8rem 12px; max-width: 72ch; font-size: .85rem; line-height: 1.55; }
  table { width: 100%; border-collapse: collapse; background: none; }
  th { height: 32px; padding: 0 12px; text-align: left; font-family: var(--face-register); font-weight: 500; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--platinum-dim); border-bottom: 1px solid var(--rule); background: none; }
  /* An item's head row: its name opens its builds. */
  .grp th { height: 34px; padding-top: .35rem; font-family: var(--face-text); font-size: .85rem; letter-spacing: 0; text-transform: none; background: color-mix(in srgb, var(--sec) 6%, transparent); }
  .gi { font-weight: 600; color: var(--platinum); text-decoration: none; }
  .gi:hover { text-decoration: underline; }
  .gn { margin-left: .8rem; font-size: .78rem; }
  td { height: 44px; padding: 0 12px; white-space: nowrap; border-bottom: 1px solid var(--rule); }
  tbody:last-of-type tr:last-child td { border-bottom: none; }
  .right { text-align: right; }
  /* A long name of the player's, and what a build misses, take a second line where the pane is
     narrow; neither goes under a width that reads. */
  .named { display: flex; align-items: center; gap: .6rem; }
  .rb { min-width: 9rem; white-space: normal; overflow-wrap: anywhere; font-family: var(--face-text); font-size: 14px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--platinum); text-decoration: none; text-align: left; padding-left: .9rem; }
  .rb:hover { text-decoration: underline; }
  .src { flex: none; font-size: .74rem; }
  .inv { display: inline-flex; align-items: center; gap: 12px; }
  .inv > span:last-child { min-width: 10rem; white-space: normal; }
  /* Every row's meter the same length, whatever the build takes. */
  .inv > :global(.meter) { width: 120px; }
  .endo { display: inline-flex; align-items: center; gap: .25rem; font-family: var(--face-figures); font-variant-numeric: tabular-nums; color: var(--platinum-dim); }
  .endo.over { color: var(--alert); }
  .more { display: inline-flex; align-items: center; gap: .35rem; margin: .5rem 12px .6rem; font-size: .8rem; }
  .chev { display: inline-block; transition: transform var(--quick) var(--out); }
  .chev.open { transform: rotate(90deg); }
  :global(html[data-room~="lt900"]) .c-tier, :global(html[data-room~="lt760"]) .c-endo, :global(html[data-room~="lt640"]) .c-when { display: none; }
</style>
