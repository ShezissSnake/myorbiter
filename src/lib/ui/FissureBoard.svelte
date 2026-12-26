<script lang="ts">
  // Every open void fissure of one kind (normal, Steel Path or Void Storm), by era: what mission,
  // where, against whom, and how long it has left. Each era says your best relic to crack in it.
  // With "Only my alerts", just the ones your fissure alerts match, of every kind.
  import type { Fissure } from "../core/types";
  import { fissureCounts, fissuresByEra, isQuickMission, type FissureMode } from "../core/board";
  import { until } from "../core/traders";
  import { proxy } from "../proxy.svelte";
  import Seg from "./Seg.svelte";
  import Chip from "./Chip.svelte";
  import GameIcon, { eraIcon } from "./GameIcon.svelte";
  import Foe from "./Foe.svelte";
  import Mission from "./Mission.svelte";
  import Icon from "./Icon.svelte";
  import P from "./P.svelte";
  import { info } from "../hover.svelte";
  import { eraTint } from "./table";
  import { recruitLine } from "../core/recruit";
  import CopyButton from "./CopyButton.svelte";
  import { reveal } from "../motion";
  import { fissuresOutOfDate, keptFissuresNote, type WorldRead } from "../core/worldAge";
  import { checkedWhen } from "../core/timers";
  // Only an era with relics of its own goes to Relics: not Omnia, nor a tier the game adds.
  import { ERAS } from "../core/model";

  type Pick = { name: string; refinement: string; held: string; plat: number; radiant: number; /** Why its value rests on a guess, when it does (crackWords.ts). */ guess?: string | null };
  /** Your best relic for the era, and the next ones (`more`) behind a click. */
  type Best = (Pick & { more?: Pick[] }) | null;
  let {
    fissures,
    mode = $bindable(),
    only = $bindable(false),
    alerts = 0,
    now,
    best = () => null,
    watched = new Set<string>(),
    onera = null,
    saving = () => null,
    read = { at: null, error: null, read: true },
  }: {
    fissures: Fissure[] | null;
    mode: FissureMode;
    only?: boolean;
    alerts?: number;
    now: number;
    best?: (era: string) => Best;
    watched?: Set<string>;
    onera?: ((era: string) => void) | null;
    /** Sets you're saving parts for that a relic of yours of this era drops a missing part of, and those relics. */
    saving?: (era: string) => { sets: string[]; relics: string[] } | null;
    /** The last world-state read: an old list is said as old, never as none open. Null: not known here, so an empty list is only none known. */
    read?: WorldRead | null;
  } = $props();
  /** The era whose next-best relics are open. */
  let opened = $state<string | null>(null);

  const counts = $derived(fissureCounts(fissures, now));
  // Only with alerts to go by: none set, it's the whole board again.
  const mine = $derived(only && alerts > 0);
  const eras = $derived(mine ? fissuresByEra((fissures ?? []).filter((f) => watched.has(f.id)), "all", now) : fissuresByEra(fissures, mode, now));
  /** None open, and the list is old (every fissure read has closed, or the read is stale: a sleep, failed reads), not a quiet hour. */
  const outOfDate = $derived(read ? fissuresOutOfDate(fissures, read, now) : false);
  /** Some open, but from an earlier read: shown, with that said over them. */
  const kept = $derived(read ? keptFissuresNote(fissures, read, now) : null);
  /** "A, B and 3 more" */
  const some = (xs: string[], n = 4) => (xs.length <= n ? xs.join(", ") : `${xs.slice(0, n).join(", ")} and ${xs.length - n} more`);
  const left = (f: Fissure) => until(f.expiry, now).replace("under a minute", "<1 min");
</script>

<div class="kinds">
  {#if !mine}<Seg
    bind:value={mode}
    label="Show"
    options={[
      { v: "normal", label: `Normal · ${counts.normal}`, game: "void-tear", title: "Normal fissures on the star chart" },
      { v: "steel", label: `Steel Path · ${counts.steel}`, game: "steel-essence", title: "Steel Path fissures: Steel Path enemies (higher levels, Acolytes), and 1 Steel Essence at the end of the mission for each relic you open yourself" },
      { v: "storm", label: `Void Storms · ${counts.storm}`, game: "railjack", title: "Void Storms: Railjack missions on the Proxima nodes. Open a relic as usual (Reactant drops are shared by the crew), and an extra end-of-mission reward table (Corrupted Holokeys and more) pays even without a relic" },
    ]}
  />{/if}
  {#if alerts > 0}<Chip bind:on={only} label="Only my alerts" title="Show only the fissures your fissure alerts (below) match, normal, Steel Path and Void Storms together. Off: every fissure of the kind you pick" />{/if}
</div>

{#if kept}<p class="dim small">{kept}</p>{/if}
{#if read && outOfDate}
  <p class="dim small">The fissure list is out of date: every fissure MyOrbiter last read{read.at != null ? ` (${checkedWhen(read.at, now)})` : ""} has closed{read.error ? ", and the worldstate can't be read right now (api.warframestat.us and the game's own list)" : read.fissuresUnread ? ", and the last read had no fissures (none from api.warframestat.us, nor from the game's own list)" : ""}. {proxy.problem ?? (read.error || read.fissuresUnread ? "MyOrbiter tries again every few minutes." : "The next read brings the fissures open now.")}</p>
{:else if !eras.length}
  <p class="dim small">{mine ? "None of the fissures open right now match your alerts." : `No ${mode === "steel" ? "Steel Path fissures" : mode === "storm" ? "Void Storms" : "fissures"} ${read ? "" : "known to be "}open right now.`}</p>
{:else}
  <div class="eras">
    {#each eras as e (e.era)}
      {@const b = best(e.era)}
      {@const sv = saving(e.era)}
      <section class="era era-wash" style:--tint={eraTint(e.era)}>
        <header>
          {#if onera && (ERAS as readonly string[]).includes(e.era)}<button class="name go" title="Your {e.era} relics, on Relics" onclick={() => onera(e.era)}><GameIcon name={eraIcon(e.era)} size={22} /><b class="mark">{e.era}</b></button>
          {:else}<span class="name"><GameIcon name={eraIcon(e.era)} size={22} /><b class="mark">{e.era}</b></span>{/if}
          <span class="dim small">{e.list.length}</span>
          {#if sv}<span class="saving" title="Your {some(sv.relics)} drop{sv.relics.length === 1 ? 's' : ''} a part still missing from {some(sv.sets.map((x) => `the ${x} Set`), 6)}, which your loose parts are waiting for (Sets → Saving up)">{sv.sets.length === 1 ? `for ${sv.sets[0]}` : `${sv.sets.length} sets`}</span>{/if}
          <span class="grow"></span>
          {#if b}<span class="best" title="Your relic whose crack is worth most here ({b.held}), and the average platinum of the reward you'd take"><span class="dim small crackw">Crack</span> <b use:info={b.name}>{b.name}</b> <span class="dim small refw">{b.refinement}</span> <span class="pv"><P v={b.plat} /></span>{#if b.guess}<span class="dim small" title={b.guess}>guess</span>{/if}</span><!-- Recruit: the line for a squad sharing your best relic of the era, on the clipboard. --><CopyButton look="chip" class="recruit" text={recruitLine(b.name, b.refinement)} label="Recruit" title="Copy a recruiting line for a squad sharing {b.name} ({recruitLine(b.name, b.refinement)}): paste it in Recruiting chat" />{/if}
          {#if b?.more?.length}<button type="button" class="moreb" aria-expanded={opened === e.era} title="Your next best {e.era} relics to bring{opened === e.era ? '' : ` (${b.more.length} more)`}" onclick={() => (opened = opened === e.era ? null : e.era)}>{#if opened !== e.era}+{b.more.length} {/if}<span class="chev" aria-hidden="true">▾</span></button>{/if}
        </header>
        {#if b && opened === e.era}
          <!-- What else to bring: the next best relics you hold for this era, and how many radiant (to host a radshare). -->
          <div class="reveal" transition:reveal><div><ol class="also">
            {#each [b, ...(b.more ?? [])] as x, k (x.name)}
              <li><span class="dim small">{k + 1}</span><b use:info={x.name}>{x.name}</b><span class="dim small">{x.refinement}</span><span class="pv"><P v={x.plat} /></span>{#if x.guess}<span class="dim small" title={x.guess}>guess</span>{/if}<span class="dim small" title="Radiant copies you hold: four of one relic, radiant, is a radshare">{x.radiant} radiant</span></li>
            {/each}
          </ol></div></div>
        {/if}
        <ul>
          {#each e.list as f (f.id)}
            <li class:hit={watched.has(f.id) && !mine}>
              <span class="mt">{#if watched.has(f.id) && !mine}<Icon name="bell" size={11} />{/if}{#if mine && (f.isHard || f.isStorm)}<span class="kind" title={f.isStorm ? "Void Storm" : "Steel Path"}><GameIcon name={f.isStorm ? "railjack" : "steel-essence"} size={10} />{f.isStorm ? "Storm" : "SP"}</span>{/if}<span class="mg"><Mission type={f.missionType} storm={f.isStorm} size={13} /></span><span class="mtn" title={f.missionType}>{f.missionType}</span>{#if isQuickMission(f.missionType)}<span class="quick" title="A quick mission: kill or grab the target and leave, so your relic opens in a few minutes (Capture, Exterminate, Rescue, Sabotage). Listed first in its era">quick</span>{/if}</span>
              <span class="node dim small" title="{f.node}{f.enemy ? ` · ${f.enemy}` : ''}">{f.node}</span>
              <span class="foe dim small"><Foe enemy={f.enemy} size={13} /></span>
              <span class="left small" class:soon={Date.parse(f.expiry) - now < 10 * 60_000}>{left(f)}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
{/if}

<style>
  .kinds { display: flex; flex-wrap: wrap; gap: .5rem; }
  /* Two across at most (each era card needs room for its header), one when two won't fit. */
  .eras { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, max(26rem, calc((100% - 1.4rem) / 2))), 1fr)); gap: .9rem 1.4rem; }
  /* Each era a plate washed in its relic's colour (app.css, .era-wash), its name in that colour. */
  .era { padding: .55rem .75rem .45rem .85rem; border: 1px solid color-mix(in srgb, var(--tint) 18%, var(--rule)); clip-path: var(--cut); }
  .era header { display: flex; align-items: center; gap: .5rem; padding-bottom: .3rem; border-bottom: 1px solid color-mix(in srgb, var(--tint) 22%, var(--rule)); min-width: 0; }
  .era header .mark { color: color-mix(in srgb, var(--tint) 70%, var(--platinum)); }
  .name { display: inline-flex; align-items: center; gap: .45rem; }
  .name b { font-size: 1.02rem; }
  button.go { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: .45rem; }
  button.go:hover b { color: var(--gold); }
  /* Pressed (all: unset drops the buttons' own): the name sinks a pixel and lights, over --snap. */
  button.go { transition: transform var(--snap) var(--out); }
  button.go:active { transform: translateY(1px); }
  button.go:active b { color: var(--gold); }
  button.go:focus-visible { outline: 1px solid var(--gold); outline-offset: 2px; }
  .grow { flex: 1; }
  /* The relic to crack never shrinks: a card is always wide enough for it (26rem at least; under
     1100 px of room "Crack" and the refinement go), and a share of a pixel would end its name in
     an ellipsis. The "for …" chip gives way instead. */
  .best { flex: none; display: inline-flex; align-items: baseline; gap: .3rem; white-space: nowrap; }
  .moreb { all: unset; box-sizing: border-box; flex: none; min-width: 1.6rem; padding: .05rem .3rem; text-align: center; font-size: .7rem; color: var(--platinum-deep); border: 1px solid var(--platinum-deep); cursor: pointer; }
  .moreb:hover, .moreb[aria-expanded="true"] { color: var(--platinum); border-color: var(--gold-dim); }
  .moreb:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
  .also { list-style: none; margin: 0 0 .5rem; padding: .4rem .5rem; display: grid; gap: .25rem; background: rgb(0 0 0 / 18%); }
  .also li { display: grid; grid-template-columns: 1rem minmax(0, 1fr) auto auto auto; gap: .5rem; align-items: baseline; font-size: .82rem; }
  .also b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Within its part, the relic's name gives way first; its value and the Recruit button never do. */
  .best b { font-weight: 600; color: var(--platinum); font-size: .86rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .pv { flex: none; }
  :global(html[data-room~="lt1100"]) .best .crackw, :global(html[data-room~="lt1100"]) .best .refw { display: none; }
  ul { list-style: none; margin: .3rem 0 0; padding: 0; display: grid; gap: .15rem; }
  /* The enemy column as wide as its longest name needs (Corrupted), up to 6.5rem; the node gives way. */
  li { display: grid; grid-template-columns: minmax(6.5rem, 1.2fr) minmax(0, 1fr) fit-content(6.5rem) 4.6rem; gap: .5rem; align-items: baseline; padding: .12rem 0; }
  .mt { display: inline-flex; align-items: center; gap: .3rem; color: var(--platinum); font-size: .88rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .node, .foe { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .left { text-align: right; font-variant-numeric: tabular-nums; color: var(--platinum-dim); white-space: nowrap; }
  /* Closing soon: fainter, still 4.5:1 on the lightest era's wash (Neo's). */
  .left.soon { color: var(--platinum-deep); }
  li.hit .mt { color: var(--gold); }
  .mtn { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .mg { display: inline-flex; color: color-mix(in srgb, var(--tint) 65%, var(--platinum-dim)); }
  /* "for Kompressa Prime" gives way long before the relic to crack does (flex-shrink 1000 to 1). */
  .saving { flex: 0 1000 auto; font-size: .7rem; color: var(--verdigris); border: 1px solid color-mix(in srgb, var(--verdigris) 45%, transparent); padding: 0 .3rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; cursor: default; }
  /* Set like the other small chips (SP, Storm): capitals in a hairline box, in verdigris. */
  .quick { flex: none; font-family: var(--face-register); font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--verdigris); border: 1px solid color-mix(in srgb, var(--verdigris) 45%, transparent); padding: 0 .2rem; line-height: 1.4; }
  .kind { display: inline-flex; align-items: center; gap: .18rem; font-family: var(--face-register); font-size: .7rem; letter-spacing: .1em; color: var(--gold); border: 1px solid var(--gold-dim); padding: 0 .25rem; }
  .kinds { align-items: center; }
  :global(html[data-room~="lt640"]) li { grid-template-columns: minmax(6rem, 1fr) minmax(0, 1.3fr) 4.4rem; }
  :global(html[data-room~="lt640"]) .foe { display: none; }
  /* Recruit: a small struck button after the best relic (CopyButton's chip). */
  header :global(.recruit) { margin-left: .35rem; }
</style>
