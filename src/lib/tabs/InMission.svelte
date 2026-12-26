<script lang="ts">
  import { dailyPriceTitle } from "../core/dailyPrice";
  import NeedTags from "../ui/NeedTags.svelte";
  import { rewardMarks } from "../core/rewardNeed";
  import { whileShown, whileShownEvery } from "../pane.svelte";
  import { eraTint } from "../ui/table";
  import type { Model } from "../core/model";
  import type { Fissure, MissionState } from "../core/types";
  import { guessShort, leansWords } from "../core/crackWords";
  import { squadPool, squadRelics, yourRelicIndex, type SquadRelic } from "../core/views";
  import P from "../ui/P.svelte";
  import Thumb from "../ui/Thumb.svelte";
  import GameIcon, { relicIcon as refIcon, type GameIconName } from "../ui/GameIcon.svelte";
  import { traceCap, traceCapWord, voidTraces } from "../core/traces";
  import HelpMark from "../ui/HelpMark.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import Stat from "../ui/Stat.svelte";
  import Avail from "../ui/Avail.svelte";
  import ListButton from "../ui/ListButton.svelte";
  import { shareCheck } from "../core/radshare";
  import { pickLine, theCards } from "../core/rewardNotice";
  import { bestCard, noPriceWords, resolveName, scoreCards, unpricedNames, type PickCard, type PickWeights, type WeightKey } from "../core/pick";
  import { onWindows, type ScreenCards } from "../backend";
  import { info } from "../hover.svelte";
  import { inFissure, NO_LOG_NOTE } from "../core/mission";
  import { afterLine, findRewards, fissureStage, headLines, notReadWhy, poolGaps, screenUp } from "../core/rewardPage";
  import type { FissureMode } from "../core/board";
  import FissureBoard from "../ui/FissureBoard.svelte";
  import type { WorldRead } from "../core/worldAge";
  import CopyButton from "../ui/CopyButton.svelte";
  import Art from "../ui/Art.svelte";
  import { arrive, reveal } from "../motion";

  // The score weights are set in Settings → Fissures (something you set once, not look at in a
  // fissure): here they're only named, with the way there.
  let {
    model,
    // Called `ms` here: a local `state` would clash with the $state rune.
    state: ms,
    error,
    cards = null,
    cardsTrouble = null,
    weights = $bindable(),
    windowMode = null,
    tennoscopeRunning = true,
    onsettings = null,
    fissures = null,
    worldRead,
    masteryRank = null,
    platPerDucat = 0,
  }: { model: Model; masteryRank?: number | null; platPerDucat?: number; state: MissionState | null; error: string | null; cards?: ScreenCards | null; cardsTrouble?: string | null; weights: PickWeights; windowMode?: string | null; tennoscopeRunning?: boolean; onsettings?: (() => void) | null; fissures?: Fissure[] | null; worldRead: WorldRead } = $props();

  // Relics loaded, and the log heard from lately: a squad from hours ago is the last fissure, not this one.
  let liveNow = $state(Date.now());
  $effect(() => whileShownEvery("mission", 60_000, () => (liveNow = Date.now()), () => liveNow));
  // Without the log's clock, it ends with the fissure's own expiry (core/mission.ts).
  const live = $derived(inFissure(ms, liveNow, fissures));
  const paths = $derived(ms ? (ms.relics.length ? ms.relics : ms.last_relics) : []);
  const relics = $derived.by(whileShown("mission", () => squadRelics(model, paths, platPerDucat)));
  const pool = $derived(squadPool(relics));
  /** The reward the log says your own relic gave, of these relics (the screen's, or the last round's): it names your relic. */
  const gotReward = $derived.by(() => {
    // The log's newest rewards stay with the relics they came from until the next relic or mission loads.
    const p = ms?.rewards_given.length ? ms.rewards_given.at(-1) : [...(ms?.history ?? [])].reverse().find((h) => h.relics.length && h.relics.join("|") === paths.join("|"))?.rewards.at(-1);
    return p ? resolveName(model, model.nameOf(p)) : null;
  });
  /** Which of the four is your own relic, when only one of them drops what you got. */
  const mine = $derived(yourRelicIndex(relics, gotReward));
  /** With four relics: whether they're a 4b4 (one relic, one refinement), and which are off if not. */
  // A relic MyOrbiter can't name gets a placeholder ("Meso relic"): four of those aren't known to match.
  const share = $derived(relics.every((r) => r.known) ? shareCheck(relics) : null);
  const best = $derived(pool.reduce<(typeof pool)[number] | null>((b, r) => (r.price != null && (b == null || r.price > (b.price ?? 0)) ? r : b), null));
  const needed = $derived(pool.filter((r) => r.needed));
  /** On Windows nothing draws over exclusive fullscreen: TennoScope's overlay can't show. */
  const fullscreenBlocks = $derived(onWindows && windowMode === "MODE_FULLSCREEN");
  // Which reward to take. With TennoScope's reading of the screen: exactly those cards, in screen
  // order. Without it: everything the squad's relics can drop, best first, to find yours in.
  // The scored cards and when they were read, held together: the page keeps what it last worked out
  // while another page is shown, and `cards` itself goes null once TennoScope's reading expires, so
  // anything about the reading (its time) has to come from this same object, never from `cards`.
  const reading = $derived.by(whileShown("mission", () => (cards ? { rows: scoreCards(model, cards.cards, weights, cards.prices), at: cards.at } : null)));
  const onScreen = $derived(reading?.rows ?? null);
  const stage = $derived(fissureStage(ms, !!onScreen, liveNow, fissures));
  const screenIsUp = $derived(screenUp(ms, stage));
  const head = $derived(headLines({ mission: ms?.mission, live, stage, screenUp: screenIsUp, relics: paths.length }));
  /** The reward screen is up but no cards came: why, as far as MyOrbiter can tell. */
  const why = $derived(notReadWhy({ relics: relics.length, tennoscopeRunning, trouble: cardsTrouble, fullscreen: fullscreenBlocks }));
  const pick = $derived(onScreen ? bestCard(onScreen) : null);
  const ranked = $derived.by(whileShown("mission", () => scoreCards(model, pool.map((x) => x.name), weights).map((c, i) => ({ ...c, from: pool[i].from, owned: pool[i].owned, rarity: pool[i].rarity })).sort((a, b) => b.score - a.score || (b.price ?? 0) - (a.price ?? 0))));
  /** Drops of the squad's relics whose price isn't known: their place in the list leaves it out. */
  const poolUnpriced = $derived(unpricedNames(ranked).length);
  /** What the list leaves out: relics without data, or none named for this round. */
  const gaps = $derived(poolGaps({ listed: ranked.length, relics: relics.length, unknown: relics.filter((r) => !r.known).length, lastRound: !ms?.relics.length }));
  /** The card looked for in the list while the screen is unread; the next screen starts without it. */
  let query = $state("");
  $effect(() => {
    if (stage !== "unread") query = "";
  });
  const found = $derived(findRewards(ranked, query));
  /** The score is a floor: the card's price isn't known, and platinum counts. */
  const atLeast = (c: PickCard) => !!c.unpriced && c.scoreRange.high > c.score;
  /** Your own relic's reward, which the log names as soon as the screen opens. */
  const yours = $derived.by(whileShown("mission", () => new Set((ms?.reward_screen_open ? ms.rewards_given : []).map((p) => resolveName(model, model.nameOf(p))))));
  const WEIGHTS: { k: WeightKey; label: string; title: string; bar: string }[] = [
    { k: "plat", bar: "b-plat", label: "Plat", title: "Market price, as a share of the best card on the screen" },
    { k: "needed", bar: "b-need", label: "Unmastered", title: "A part for something you haven't mastered or built, that you don't have yet" },
    { k: "ducats", bar: "b-ducat", label: "Ducats", title: "Ducat value, out of 100" },
    { k: "set", bar: "b-set", label: "Complete set", title: "Finishes a set (half for leaving it one part short)" },
  ];
  // The cards with their prices, for squad chat ("Saryn Prime Systems 15p | Forma Blueprint | …").
  const chatLine = $derived((onScreen ?? []).map((c) => `${c.name}${c.price != null && !c.priceIsYours ? ` ${Math.round(c.price)}p` : ""}${c.ducats ? ` (${c.ducats} ducats)` : ""}`).join(" | "));
  /** "Meso C10 R" (a relic and its refinement's letter) → the relic, for its hover card. */
  const relicOf = (from: string) => from.replace(/ [IEFR]$/, "");
  /** The pick order shows its top few; the rest, and each relic's own table, a click away. */
  const TOP = 6;
  const LIKELY = "Plat is scored against the most valuable drop on this list; on the reward screen it's scored against the four cards, so close calls can change. With TennoScope, MyOrbiter reads your four cards and picks for you (see the Guide).";
  let showAll = $state(false);
  let showRelics = $state(false);
  /** After the round, the possible rewards are folded: nothing is left to compare them with. */
  let showPool = $state(false);
  /** The kind of open fissures shown after the round. */
  let kind = $state<FissureMode>("normal");
  /** "Meso C10 R" → the Meso relic as it looks at that refinement. */
  const REF_OF: Record<string, string> = { I: "intact", E: "exceptional", F: "flawless", R: "radiant" };
  const relicIcon = (from: string): GameIconName | null => refIcon(from.split(" ")[0] ?? "", REF_OF[from.slice(-1)] ?? "intact");
  /** When TennoScope read the cards: a time of day, which can't go stale the way "n s ago" would. */
  const readAt = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  // This session's missions, newest first, with what your relics gave.
  const history = $derived.by(whileShown("mission", () => [...(ms?.history ?? [])].reverse().map((h) => {
      const rewards = h.rewards.map((p) => {
        const name = model.nameOf(p);
        return { name, price: model.price(name) };
      });
      return { ...h, rewardsNamed: rewards, value: rewards.reduce((n, x) => n + (x.price ?? 0), 0) };
    })));
  const fissureCount = $derived(history.filter((h) => h.relics.length).length);
  const sessionValue = $derived(history.reduce((n, h) => n + h.value, 0));
  const sessionRewards = $derived(history.reduce((n, h) => n + h.rewards.length, 0));
  // The session at a glance: what the rewards come to in ducats, which go toward gear you haven't
  // built, and the Void Traces you're at (the cracks bring more, up to the cap).
  const sessionGot = $derived(history.flatMap((h) => h.rewardsNamed));
  const sessionDucats = $derived(sessionGot.reduce((n, x) => n + (model.partByName.get(x.name)?.[0]?.ducats ?? 0), 0));
  const sessionForGear = $derived(
    sessionGot.filter((x) => {
      const part = model.partByName.get(x.name)?.[0];
      return !!part && !model.isMastered(part.parentUnique) && model.owned(part.parentUnique) === 0;
    }),
  );
  const traces = $derived(voidTraces(model));
  const cap = $derived(traceCap(masteryRank));
  const capWord = $derived(traceCapWord(traces, cap));
  const clock = (h: { started_at: number | null; uptime: number }) =>
    h.started_at != null
      ? new Date(h.started_at * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
      : `+${Math.round(h.uptime / 60)} min`;
  /** A reward's rarity, as the squad's relics give it (the card's bar along the bottom edge). */
  const rarityOf = (name: string): string | null => pool.find((x) => x.name === name)?.rarity ?? model.sourcesByReward.get(name)?.[0]?.rarity ?? null;
  /** The four places of the reward screen while there are no cards: the squad's relics, or four empty slots. */
  const SLOT_ERAS = ["lith", "meso", "neo", "axi"];
  // The Held column only when you hold any of them.
  const anyHeld = $derived(ranked.some((x) => x.owned > 0));
</script>

{#snippet bars(c: PickCard)}
  <span class="bars" title="Plat {c.unpriced ? "not known" : Math.round(c.marks.plat * 100)} · unmastered {c.marks.needed * 100} · ducats {Math.round(c.marks.ducats * 100)} · set {c.marks.set * 100}">
    <i class="b-plat" style:--v={c.marks.plat}></i><i class="b-need" style:--v={c.marks.needed}></i><i class="b-ducat" style:--v={c.marks.ducats}></i><i class="b-set" style:--v={c.marks.set}></i>
  </span>
{/snippet}

{#snippet weightControls()}
  <p class="weights dim small">
    <span class="legend" title="The score is the weighted average of the four bars, 0–100; each bar's colour is one of these">Scored by (how much each counts) {#each WEIGHTS.filter((w) => weights[w.k] > 0) as w, i (w.k)}{#if i}{" · "}{/if}<span class="lg"><i class="sw {w.bar}"></i>{w.label.toLowerCase()} {weights[w.k]}</span>{/each}</span>
    {#if onsettings}<button class="link" title="Set how much plat, unmastered parts, ducats and sets count, in Settings → Fissures" onclick={onsettings}>Change in Settings</button>{/if}
  </p>
{/snippet}

{#snippet relicCard(r: SquadRelic)}
  <article class="relic" class:era-wash={!!eraTint(r.name)} style:--tint={eraTint(r.name)} class:vaulted={r.status === "vaulted"}>
    <header>
      <div class="who" use:info={r.known ? r.name : null}>
        <Thumb file={model.imageOf(r.name)} size={44} />
        <div class="grow">
          <h3>{r.name} <span class="ref ref-{r.refinement}">{r.refinement}</span></h3>
          <div class="dim small sub">
            <span>{r.youOwn ? `You hold ${r.youOwn}` : r.ownOther ? `None ${r.refinement.toLowerCase()}; you hold ${r.ownOther} at other refinements` : "Not in your inventory"}</span>
            {#if r.ev != null}<span title="What one crack gives on average, alone: each reward at its price, or its ducats at your rate when that's more or its price is only what sellers ask">avg <P v={r.ev} /> a crack</span>{#if r.guesses?.length}<span title={leansWords(r.guesses)}>{guessShort(r.guesses)}</span>{/if}{/if}
          </div>
        </div>
      </div>
      {#if r.known}<Avail relic v={r.status} seller={r.seller} />{/if}
    </header>
    {#if r.known}
      <ul>
        {#each r.rewards as x (x.name)}
          <li class="rar-{x.rarity}" class:need={x.needed} use:info={x.name}>
            <Thumb file={model.imageOf(x.name)} size={22} />
            <span class="nmw"><span class="nm" class:done={!x.needed && x.parentMastered}>{x.name}</span>{#if x.needed}<span class="tag warn">need</span>{/if}</span>
            <span class="pc"><P v={x.price} /></span>
            <span class="pc dc" title="{x.rarity ? `${x.rarity}: ` : ''}ducats at a Ducat Kiosk"><P v={x.ducats} d dim /></span>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="dim small">This relic isn't in TennoScope's relic data, so its rewards can't be shown.</p>
    {/if}
  </article>
{/snippet}

{#snippet rewardCard(c: PickCard, i: number)}
  {@const rar = rarityOf(c.name)}
  {@const best = i === pick}
  <article class="rc rar-{rar}" class:best class:yours={yours.has(c.name)} aria-label="Choice {i + 1}: {c.name}{best ? ', take this' : ''}">
    <div class="rc-top">{#if best}<span class="take" title="The best card for you: {(onScreen?.length ?? 0) > 1 ? `highest score of ${theCards(onScreen?.length ?? 0)}` : "the only card read"} ({c.score})">Take this</span>{:else}<span class="register lot">Choice {i + 1}</span>{/if}</div>
    <div class="rc-art" use:info={c.name}><Art file={model.imageOf(c.name)} size={136} fallback={/Blueprint$/.test(c.name) ? "foundry" : null} /></div>
    <h3 class="rc-name" title={c.name}>{c.name}</h3>
    <div class="rc-val">
      {#if c.price != null}<span title={c.priceIsYours ? "What a Forma Blueprint is worth to you (Settings → Fissures)" : c.priceIsLive ? "Its price on warframe.market, as TennoScope's overlay shows it" : dailyPriceTitle(model, c.name)}><P v={c.price} /></span>{:else}{@const none = noPriceWords(c)}<span class="dim small" title={none.title}>{none.word}</span>{/if}
      {#if c.ducats}<span title="Ducats at a Ducat Kiosk"><P v={c.ducats} d /></span>{/if}
    </div>
    <div class="rc-marks">
      {#if yours.has(c.name)}<span class="tag" title="The game's log names this as your own relic's reward">your relic</span>{/if}
      <!-- Need and sets in the words Home's alerts and invasions use too (core/rewardNeed.ts), from the same rules as the score. -->
      <NeedTags marks={rewardMarks(model, { name: c.name }, [])} held={false} />
    </div>
    <div class="rc-foot">
      <span class="rar" title={rar ? `A ${rar.toLowerCase()} reward` : "Rarity unknown"}>{rar ?? "–"}</span>
      <span class="rc-score" title={`Its score, 0–100, from ${atLeast(c) ? "unmastered, ducats and sets, and more with its price, which isn't known" : "plat, unmastered, ducats and sets"}: ${c.reasons.join(" · ") || "nothing it's worth to you"}`}>{@render bars(c)}<b>{c.score}{atLeast(c) ? "+" : ""}</b></span>
    </div>
  </article>
{/snippet}

{#snippet poolTable(rows: { row: (typeof ranked)[number]; place: number }[])}
  <table class="pool">
    <thead><tr><th title="Its place in the pick order, best first">#</th>{#if !onScreen}<th class="right" title="0–100: the weighted average of the four bars">Score</th><th class="bc" title="The four marks behind the score: plat · unmastered · ducats · completes a set">Score split</th>{/if}<th>Reward</th><th title="The squad relics that can give it. The letter after each is its refinement: I intact, E exceptional, F flawless, R radiant">From</th>{#if anyHeld}<th class="right" title="Copies you already hold">Held</th>{/if}<th class="right">Plat</th><th class="right">Ducats</th></tr></thead>
    <tbody>
      {#each rows as { row: x, place } (x.name)}
        <tr class="rar-{x.rarity}" class:need={x.needed} class:yours={yours.has(x.name)} in:arrive>
          <td class="rank" title={x.rarity ? `${x.rarity} reward` : undefined}>{place}</td>
          {#if !onScreen}
            <td class="sc" title={atLeast(x) ? "At least this: its price isn't known" : undefined}>{x.score}{atLeast(x) ? "+" : ""}</td>
            <td class="bc">{@render bars(x)}</td>
          {/if}
          <td><div class="rw"><span class="rw-name" use:info={x.name}><Thumb file={model.imageOf(x.name)} size={24} /><span>{x.name}</span></span>{#if yours.has(x.name)}<span class="tag">your relic gave this</span>{/if}{#if x.needed}<span class="tag warn">need</span>{/if}{#if x.set === 1}<span class="tag good">completes set</span>{/if}</div></td>
          <td class="dim small from">{#each x.from as f, j (j)}{j ? ", " : ""}<span class="rl" style:--tint={eraTint(f)} use:info={relicOf(f)}>{#if relicIcon(f)}<GameIcon name={relicIcon(f)!} size={14} />{/if}{f}</span>{/each}</td>
          {#if anyHeld}<td class="dim right">{x.owned || ""}</td>{/if}
          <td class="right"><P v={x.price} /></td>
          <td class="right dc" title={x.rarity && x.ducats ? `${x.rarity}: ducats at a Ducat Kiosk` : undefined}><P v={x.ducats || null} d dim /></td>
        </tr>
      {/each}
    </tbody>
  </table>
{/snippet}

{#snippet unpricedNote()}{#if poolUnpriced}{" "}{poolUnpriced === 1 ? "One reward here has no known price: its place leaves that out, and it" : `${poolUnpriced} rewards here have no known price: their places leave that out, and they`} may be worth more.{/if}{/snippet}

<!-- The reward screen is open and its cards weren't read: the countdown is running in the game, so
     what to do and every reward to find the cards in come before anything else on the page. -->
{#snippet unread()}
  <section class="unread">
    {#if ranked.length}<p class="lead">Find your cards in this list: the one highest up is the likely pick.</p>{/if}
    <p class="whynot dim small">{why}{#if gaps}{" "}{gaps}{/if}{#if ranked.length}{@render unpricedNote()}{/if}</p>
    {#if ranked.length}
      <div class="pool-head find">
        <div class="hmark"><h2 class="register" title={LIKELY}>{gaps ? "" : "All "}{ranked.length} possible rewards, best pick first</h2><HelpMark part="mission.pool" /></div>
        <input type="search" aria-label="Find a card by name" title="Shows only the rewards whose name has what you type; each keeps its place in the whole list" placeholder="Find a card…" bind:value={query} />
      </div>
      {#if found.length}{@render poolTable(found)}
      {:else}<p class="dim small">No possible reward has that in its name. <button type="button" class="link" onclick={() => (query = "")}>Show them all</button></p>{/if}
      {@render weightControls()}
    {/if}
  </section>
{/snippet}

<!-- The round is over: what's next, the fissures open now. -->
{#snippet after()}
  <section class="after">
    {#if gotReward}<p class="lead got-line" use:info={gotReward}>{afterLine(gotReward)}</p>{/if}
    <h2 class="register">Open fissures</h2>
    {#if fissures}<FissureBoard {fissures} read={worldRead} bind:mode={kind} now={liveNow} />
    {:else}<p class="dim small">The list of open fissures hasn't been read.</p>{/if}
  </section>
{/snippet}

{#snippet screen()}
  <section class="screen" aria-labelledby="screen-h">
    <!-- For a screen reader: the cards' names are h3s, and they come before the page's first h2. -->
    <h2 class="sr" id="screen-h">{onScreen ? "The reward screen" : stage === "unread" || stage === "last" ? "The squad's relics" : "The reward screen, before it opens"}</h2>
    {#if onScreen}
      <div class="row" class:few={onScreen.length < 4} style:--n={onScreen.length}>{#each onScreen as c, i (i + c.name)}{@render rewardCard(c, i)}{/each}</div>
      <div class="screen-foot">
        <span class="dim small">Read by TennoScope at {readAt(reading?.at ?? 0)} · {pickLine(onScreen, pick)}</span>
        <CopyButton text={chatLine} label="Copy for squad chat" title="Copy {theCards(onScreen.length)} with {onScreen.length > 1 ? "their prices" : "its price"}, to paste in squad chat: {chatLine}" />
      </div>
      {@render weightControls()}
    {:else if relics.length}
      <div class="row">
        {#each relics as r, i (r.path + i)}
          {@const icon = refIcon(r.name.split(" ")[0] ?? "", r.refinement)}
          <div class="rc slot relic-slot" style:--tint={eraTint(r.name)} use:info={r.known ? r.name : null}>
            <div class="rc-top">{#if i === mine}<span class="register lot mine" title="Your own relic: the game's log says yours gave {gotReward}, and of these only this one can drop it">Your relic</span>{:else}<span class="register lot" title="A relic someone in the squad brought. It cracks into one reward card when the reward screen opens">Relic {i + 1}</span>{/if}</div>
            <div class="rc-art">{#if icon}<GameIcon name={icon} size={84} />{:else}<GameIcon name="void-tear" size={64} />{/if}</div>
            <h3 class="rc-name">{r.name}</h3>
            <span class="register ref-word">{r.refinement}</span>
          </div>
        {/each}
      </div>
      <p class="screen-foot dim small">{stage === "unread" ? (ms?.relics.length ? "The squad's relics this round." : "The squad's relics from the round before: the log named none for this one.") : live ? "Each relic cracks into one reward here when the reward screen opens: with TennoScope, the cards stand here and the one to take is lit." : "The squad's relics from the last round. The next ones to load replace them."}
        <!-- Under the relics it's about: whether they're all one relic at one refinement. -->
        {#if share}<span class="share" class:off={!share.matched} title={share.matched ? "4×4 (a 4b4): all four players brought the same relic at the same refinement, so the four reward cards are four rolls on one table" : `4×4 (a 4b4) is all four players bringing the same relic at the same refinement. ${share.allDiffer ? "Each of the squad brought a different relic or refinement" : `Most of the squad brought ${share.main}; the odd ones out (${share.off.join(", ")}) roll on a different table`}`}>{share.text}</span>{/if}</p>
    {:else}
      <div class="row">
        {#each SLOT_ERAS as e, i (e)}
          <div class="rc slot empty-slot">
            <div class="rc-top"><span class="register lot">Choice {i + 1}</span></div>
            <div class="rc-art"><GameIcon name={refIcon(e)!} size={64} /></div>
            <span class="slot-word">A squad member's reward</span>
          </div>
        {/each}
      </div>
      <p class="screen-foot dim small">When a void fissure's reward screen opens, its four rewards stand here, the one to take lit.</p>
    {/if}
  </section>
{/snippet}

<div class="page"><div class="page-inner">
  {#snippet stats()}
      <Stat keep label="Status" tone={live ? "gold" : "dim"} note={error ?? (ms ? (screenIsUp ? "Reward screen open" : live ? `${relics.length} relic${relics.length === 1 ? "" : "s"} in the squad` : paths.length ? "Last fissure round" : "Waiting for a fissure") : NO_LOG_NOTE)}>
        {ms ? (live ? "Live" : "Ready") : "Idle"}
      </Stat>
      <Stat label="Most valuable" hover={best?.name ?? null} note={best?.name ?? "No fissure yet"}><P v={best?.price} big /></Stat>
      <Stat keep line label="You need" tone={needed.length ? "gold" : "dim"} note={needed.map((n) => n.name).join(", ") || "Nothing on the table"}>{needed.length}</Stat>
      <Stat label="Earned this session" note={`What your relics gave · ${history.length} mission${history.length === 1 ? "" : "s"}${fissureCount ? ` · ${fissureCount} fissure${fissureCount === 1 ? "" : "s"}` : ""}`}><P v={sessionValue || null} big /></Stat>
  {/snippet}
  <PageHead
    title={stage === "cards" || stage === "unread" ? "Choose a reward" : stage === "last" ? "Last fissure round" : "Current fissure"}
    brief={head.brief}
    blurb={head.blurb}
    band={onScreen ? undefined : stats}
    hero={stage === "unread" ? unread : stage === "last" ? after : screen}
    help={{ band: "mission.band", hero: stage === "unread" || stage === "last" ? undefined : "mission.screen" }}
  />

  <!-- Under the list or the open fissures: the relics they are about. -->
  {#if relics.length && (stage === "unread" || stage === "last")}<div class="lower">{@render screen()}<HelpMark part="mission.screen" corner /></div>{/if}

  {#if fullscreenBlocks && stage !== "unread"}<p class="why dim small" title="Warframe's display mode, from its settings file">Warframe is in exclusive fullscreen, where TennoScope's overlay can't show: set Display Mode to Borderless in its options.</p>{/if}

  {#if relics.length}
    {#if ranked.length && stage === "last"}
      <div class="hmark"><h2 class="register relhead"><button class="link" aria-expanded={showPool} onclick={() => (showPool = !showPool)} title="Every reward the last round's relics could drop, in pick order"><span class="chev side" aria-hidden="true">▸</span> What the relics could drop · {ranked.length}</button></h2><HelpMark part="mission.pool" /></div>
      {#if showPool}<div class="reveal" transition:reveal><div>{@render weightControls()}{@render poolTable(findRewards(ranked, ""))}</div></div>{/if}
    {:else if ranked.length && stage !== "unread"}
      <div class="pool-head">
        <div class="hmark"><h2 class="register">{onScreen ? "Everything the squad's relics can drop" : "Possible rewards, best pick first"}</h2><HelpMark part="mission.pool" /></div>
        {#if !onScreen}<span class="dim small" title={LIKELY}>On the reward screen, your card highest here is the likely pick.{@render unpricedNote()}</span>{/if}
      </div>
      {#if !onScreen}{@render weightControls()}{/if}
      {@render poolTable(findRewards(ranked, "").slice(0, showAll ? undefined : TOP))}
      {#if ranked.length > TOP}<button class="link more" onclick={() => (showAll = !showAll)} title="Every reward the squad's relics can drop, in pick order">{showAll ? `Show the top ${TOP}` : `Show all ${ranked.length}`}</button>{/if}
    {/if}

    <!-- Each relic's own rewards, a click away: the list above already says what to take. -->
    <div class="hmark"><h2 class="register relhead"><button class="link" aria-expanded={showRelics} onclick={() => (showRelics = !showRelics)} title="Each relic in the squad with its rewards and odds"><span class="chev side" aria-hidden="true">▸</span> The squad's relics · {relics.length}</button>{#if showRelics}<span class="legend">Gold: a part you still need · dimmed: you've mastered what it builds · the edge: its rarity (bronze common, silver uncommon, gold rare)</span>{/if}</h2><HelpMark part="mission.relics" /></div>
    {#if showRelics}<div class="reveal" transition:reveal><div><section class="cards">{#each relics as r, i (r.path + i)}{@render relicCard(r)}{/each}</section></div></div>{/if}
  {:else if stage === "none" || stage === "running"}
    <div class="empty" class:compact={history.length > 0}>
      <HelpMark part="mission.empty" corner />
      <p>Start a void fissure and the squad's relics show up here as the mission loads. Warframe writes them to its log, and MyOrbiter only reads that file.</p>
      <p class="dim small">The relic picker before a mission isn't logged by the game, so the vaulted tags for choosing a relic are on <strong>Relics</strong>.</p>
    </div>
  {/if}

  {#if history.length}
    <div class="hmark"><h2 class="register">This session{sessionRewards ? ` · ${sessionRewards} relic reward${sessionRewards === 1 ? "" : "s"}` : ""}</h2><HelpMark part="mission.session" /></div>
    <p class="sum small">
      <span>{history.length} mission{history.length === 1 ? "" : "s"}{fissureCount ? ` · ${fissureCount} fissure${fissureCount === 1 ? "" : "s"}` : ""}</span>
      {#if sessionValue}<span title="The rewards your relics gave, at their daily prices: what things sold for, or what sellers ask when few sold"><P v={sessionValue} /></span>{/if}
      {#if sessionDucats}<span title="What they'd fetch at a Ducat Kiosk, in ducats"><GameIcon name="ducats" size={13} />{sessionDucats.toLocaleString("en")}</span>{/if}
      {#if sessionForGear.length}<span class="gold" title={`Parts of gear you haven't built or mastered: ${sessionForGear.map((x) => x.name).join(", ")}`}>{sessionForGear.length} toward gear you haven't built</span>{/if}
      <span class="dim" class:near={!!capWord} title="Void Traces you hold (as of the last inventory read) and the most you can: past the cap, a crack's traces are lost"><GameIcon name="void-traces" size={13} />{traces.toLocaleString("en")}{cap != null ? ` / ${cap.toLocaleString("en")}` : ""} traces{capWord ? ` · ${capWord}` : ""}</span>
    </p>
    <table class="pool history">
      <thead><tr><th>Time</th><th>Mission</th><th>Relics</th><th>Rewards</th><th class="right" title="What the rewards are worth on warframe.market">Plat</th></tr></thead>
      <tbody>
        {#each history as h, i (h.uptime + "-" + i)}
          <tr class:current={i === 0}>
            <td class="dim time">{clock(h)}</td>
            <td><span>{h.name}</span>{#if i === 0 && live}<span class="tag ok">now</span>{/if}</td>
            <td class="dim small">
              {#if h.relics.length}{h.relics.length} relic{h.relics.length === 1 ? "" : "s"}{h.rounds ? ` · ${h.rounds} round${h.rounds === 1 ? "" : "s"}` : ""}{/if}
            </td>
            <td class="small">{#each h.rewardsNamed as x, j (j)}<span class="got" use:info={x.name}><Thumb file={model.imageOf(x.name)} size={20} />{x.name}{#if model.price(x.name) != null}<ListButton {model} name={x.name} labelled hint="Put it on warframe.market" />{/if}</span>{/each}</td>
            <td class="right">{#if h.value}<P v={h.value} />{/if}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</div></div>

<style>
  h2 { margin: var(--course) 0 .6rem; }
  .hmark { margin: var(--course) 0 .6rem; }
  .hmark > h2 { margin: 0; }
  .sum { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem 1.1rem; margin: -.2rem 0 .6rem; }
  .sum > span { display: inline-flex; align-items: center; gap: .3rem; }
  .sum .gold { color: var(--gold); }
  .sum .near { color: var(--alert); }
  /* A squad is at most four: 2×2 or one row of four, never three and a stray. */
  .why { margin: 0 0 var(--step); }
  /* Unread, or after the round: the sentence that says what to do, large enough to read at a glance. */
  .unread, .after { display: grid; gap: .5rem; }
  .lead { margin: 0; font-size: 1.15rem; line-height: 1.35; font-weight: 600; color: var(--platinum); }
  .got-line { font-size: 1rem; font-weight: 400; }
  .whynot { margin: 0; }
  .after h2 { margin: .3rem 0 0; }
  .pool-head.find { justify-content: space-between; align-items: center; margin: .3rem 0 0; }
  .find input { flex: 0 1 16rem; min-width: 9rem; }
  .lower { position: relative; padding-right: 36px; margin-bottom: var(--step); }
  .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; border-top: 1px solid var(--rule); border-left: 1px solid var(--rule); margin-top: var(--step); }
  .relic { border-right: 1px solid var(--rule); border-bottom: 1px solid var(--rule); padding: 1rem 1.1rem 1.1rem; background: var(--plate); }
  .relic.era-wash { background: var(--era-bg); }
  /* Page area under 640 px (App sets the flag, by the room pages actually have). */
  :global(html[data-room~="lt640"]) .cards { grid-template-columns: minmax(0, 1fr); }
  /* The bars behind the score go before the list stops fitting: the score itself stays. */
  :global(html[data-room~="lt760"]) .pool .bc { display: none; }
  :global(html[data-room~="lt760"]) .from .rl :global(.gi) { display: none; }
  /* Page area 1850 or wider px (App sets the flag, by the room pages actually have). */
  :global(html[data-room~="ge1850"]) .cards { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .relic header { display: flex; justify-content: space-between; align-items: center; gap: .8rem; margin-bottom: .8rem; }
  .who { display: flex; align-items: center; gap: .8rem; min-width: 0; flex: 1; }
  .who .grow { display: grid; gap: .3rem; min-width: 0; flex: 1 1 0; }
  /* The badge (Avail's .cart), keyed by its class: a bare :last-child is tried on every element in
     the app and makes WebKit restyle a whole subtree whenever any node is added or removed. */
  .relic header > :global(.cart) { flex: none; }
  /* One line each, cut short with an ellipsis rather than running under the badge beside it. */
  .sub { display: grid; gap: .1rem; min-width: 0; }
  .sub > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  h3 { margin: 0; font-family: var(--face-mark); font-weight: 700; font-size: 1.45rem; text-transform: uppercase; letter-spacing: -.01em; line-height: 1; }
  .ref { font-family: var(--face-register); font-size: .72rem; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; padding: .1rem .4rem; border: 1px solid var(--rule-bright); color: var(--platinum-dim); vertical-align: 4px; margin-left: .3rem; }
  .ref-Radiant { color: var(--platinum); border-color: var(--platinum-dim); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: .3rem; }
  li { display: grid; grid-template-columns: 22px 1fr 3.6rem 3.6rem; align-items: center; gap: .6rem; font-size: .84rem; padding-left: .45rem; box-shadow: inset 2px 0 0 var(--rar, var(--rule)); }
  /* A reward's rarity: the edge on its row, and its ducats in the same metal. */
  .rar-Common { --rar: var(--rarity-common); }
  .rar-Uncommon { --rar: var(--rarity-uncommon); }
  .rar-Rare { --rar: var(--rarity-rare); }
  .dc :global(.amt b) { color: color-mix(in srgb, var(--rar, var(--gold-dim)) 85%, var(--slab)); }
  li.need .nm { color: var(--gold); font-weight: 600; }
  .nm { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .nmw { display: flex; align-items: center; min-width: 0; }
  .pc { text-align: right; }
  .pool { border-collapse: collapse; width: 100%; border-top: 1px solid var(--rule); }
  .nm.done { color: var(--platinum-deep); }
  .legend { margin-left: .8rem; font-family: var(--face-text); letter-spacing: normal; text-transform: none; font-size: .74rem; color: var(--platinum-deep); }
  .pool { font-variant-numeric: tabular-nums; }
  .pool th { position: sticky; top: 0; z-index: 1; background: var(--plate); text-align: left; font-family: var(--face-register); font-weight: 500; font-size: .72rem; letter-spacing: .15em; text-transform: uppercase; color: var(--platinum-deep); padding: .55rem .6rem; border-bottom: 1px solid var(--rule); }
  .pool th:first-child { padding-left: .5rem; }
  .pool th.right { text-align: right; }
  .pool td { padding: var(--row-pad) .6rem; border-bottom: 1px solid var(--rule); font-size: .84rem; }
  .pool td:first-child { padding-left: .5rem; }
  .pool tr.need .rw-name { color: var(--gold); font-weight: 600; }
  .right { text-align: right; }
  .why { color: var(--platinum-dim); }
  /* The reward screen, as the game draws it: the cards side by side, each item's art large, its
     rarity a bar along the bottom edge. The one to take glows with the Void. */
  .screen { display: grid; gap: .7rem; }
  /* Out of the grid's flow (absolute), so the gap stays as it was. */
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; margin: 0; }
  /* Always in quarters across the page, as the figures below are: a solo screen's one card keeps its place. */
  .row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .8rem; }
  :global(html[data-room~="lt640"]) .row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  /* On a narrow window, fewer than four cards share the width rather than each keeping a quarter. */
  :global(html[data-room~="lt1100"]) .row.few { grid-template-columns: repeat(var(--n), minmax(0, 15rem)); }
  :global(html[data-room~="lt640"]) .row.few { grid-template-columns: repeat(min(var(--n), 2), minmax(0, 15rem)); }
  .rc {
    --rar: var(--rule-bright);
    /* One column that may be narrower than its art: the art and the bar shrink to it instead of
       pushing the card wider than its quarter. */
    position: relative; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto auto auto 1fr auto; justify-items: center; text-align: center; gap: .45rem;
    min-height: 19rem; padding: .7rem .8rem 0; border: 1px solid var(--rule); border-bottom: 0;
    background: linear-gradient(180deg, rgb(11 12 15 / 40%), var(--well)), var(--well);
    box-shadow: inset 0 -4px 0 var(--rar);
  }
  .rc.rar-Common { --rar: var(--rarity-common); }
  .rc.rar-Uncommon { --rar: var(--rarity-uncommon); }
  .rc.rar-Rare { --rar: var(--rarity-rare); }
  .rc-top { min-height: 1.3rem; display: flex; align-items: center; justify-content: center; }
  .lot { font-size: 11px; color: var(--platinum-deep); }
  .lot.mine { color: var(--sec); }
  .rc-art { display: flex; align-items: center; justify-content: center; width: 100%; height: 8.8rem; }
  .rc-art :global(.art) { max-width: 100%; }
  .rc-name {
    margin: 0; font-family: var(--face-mark); font-weight: 700; font-size: 1.05rem; line-height: 1.08; text-transform: uppercase; letter-spacing: .005em;
    display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2.2em;
  }
  .rc-val { display: flex; align-items: center; justify-content: center; gap: .9rem; }
  .rc-val :global(.amt b) { font-size: 1.15rem; }
  .rc-marks { align-self: start; display: flex; flex-wrap: wrap; justify-content: center; align-content: start; gap: .3rem; min-height: 1.3rem; }
  .rc-marks .tag { margin: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Out to the card's edges through its padding: negative margins on a stretched item, which every
     engine places the same way (a wider centred item overflows to one side in WebKitGTK). */
  .rc-foot { align-self: end; justify-self: stretch; margin-inline: -.8rem; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: .4rem; padding: .45rem .8rem .7rem; border-top: 1px solid var(--rule); }
  .rar { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--face-register); font-size: .72rem; letter-spacing: .14em; text-transform: uppercase; color: var(--rar); }
  .rc-score { display: inline-flex; align-items: center; gap: .5rem; }
  .rc-score b { font-family: var(--face-mark); font-size: 1.2rem; line-height: 1; color: var(--platinum-dim); font-variant-numeric: tabular-nums; }
  .rc-score .bars { height: 1rem; grid-template-columns: repeat(4, .55rem); gap: 2px; }
  /* The pick: lit by the Void, the frame in the section's violet, a glow that breathes. */
  .rc.best { border-color: var(--sec); background: radial-gradient(ellipse 70% 45% at 50% 42%, color-mix(in srgb, var(--sec) 22%, transparent), transparent 70%), linear-gradient(180deg, rgb(11 12 15 / 40%), var(--well)), var(--well); }
  /* The frame and a tight glow stay; the wide glow over it breathes by its opacity alone, which the
     compositor runs without redrawing the card (a breathing box-shadow repainted it every frame
     for as long as the page was open). */
  .rc.best::before, .rc.best::after { content: ""; position: absolute; inset: -1px -1px 0; pointer-events: none; }
  .rc.best::before { box-shadow: 0 0 0 1px var(--sec), 0 0 18px -8px var(--sec); }
  .rc.best::after { box-shadow: 0 0 34px -6px var(--sec); animation: void-breathe 3.2s ease-in-out infinite; }
  @keyframes void-breathe { 50% { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .rc.best::after { animation: none; } }
  .rc.best .rc-score b { color: var(--sec); }
  .take { font-family: var(--face-register); font-size: .74rem; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--slab); background: var(--sec); padding: .18rem .6rem; }
  .rc.yours { outline: 1px dashed var(--rule-bright); outline-offset: -5px; }
  /* Before the cards: the squad's relics in their places, or four empty places. */
  .slot { min-height: 0; padding-bottom: .9rem; grid-template-rows: auto 1fr auto auto; border-bottom: 1px solid var(--rule); box-shadow: none; }
  .relic-slot { box-shadow: inset 0 -3px 0 color-mix(in srgb, var(--tint, var(--sec)) 70%, transparent); }
  .relic-slot .rc-name { min-height: 0; color: color-mix(in srgb, var(--tint, var(--platinum)) 75%, var(--platinum)); }
  .ref-word { font-size: 11px; color: var(--platinum-deep); }
  .empty-slot { border-style: dashed; border-color: var(--rule-bright); background: var(--well); }
  .slot .rc-art { height: 6.5rem; }
  .empty-slot .rc-art :global(.gi) { opacity: .3; filter: saturate(.4); }
  .slot-word { font-size: .76rem; color: var(--platinum-deep); }
  .screen-foot { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem 1.2rem; margin: 0; }
  .bars { display: inline-grid; grid-template-columns: repeat(4, 1.1rem); gap: 3px; align-items: end; height: 1.4rem; }
  .bars i { display: block; height: calc(max(var(--v), .04) * 100%); background: var(--platinum-deep); }
  .bars .b-plat { background: var(--platinum); }
  .bars .b-need { background: var(--verdigris); }
  .bars .b-ducat { background: repeating-linear-gradient(135deg, var(--gold-dim) 0 2px, transparent 2px 4px); box-shadow: inset 0 0 0 1px var(--gold-dim); }
  /* A set: hollow verdigris, so it reads apart from the solid unmastered bar. */
  .bars .b-set { background: color-mix(in srgb, var(--verdigris) 22%, transparent); box-shadow: inset 0 0 0 1px var(--verdigris); }
  .weights { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem 1rem; margin: 0; }
  .sw { display: inline-block; width: .55rem; height: .55rem; margin-right: .3rem; }
  .lg { white-space: nowrap; }
  .sw.b-plat { background: var(--platinum); }
  .sw.b-need { background: var(--verdigris); }
  .sw.b-ducat { background: repeating-linear-gradient(135deg, var(--gold-dim) 0 2px, transparent 2px 4px); box-shadow: inset 0 0 0 1px var(--gold-dim); }
  .sw.b-set { background: color-mix(in srgb, var(--verdigris) 22%, transparent); box-shadow: inset 0 0 0 1px var(--verdigris); }
  .share { color: var(--platinum-dim); }
  .share.off { color: var(--alert); }
  .pool-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: .3rem 1rem; margin: var(--course) 0 .6rem; }
  .pool-head h2, .pool-head .hmark { margin: 0; }
  .pool .rank { width: 2rem; color: var(--platinum-deep); font-family: var(--face-figures); font-size: 11px; }
  .pool:not(.history) .rank { padding-left: .5rem; box-shadow: inset 3px 0 0 var(--rar, transparent); }
  .pool .sc { width: 2.6rem; text-align: right; font-family: var(--face-mark); font-size: 1.15rem; }
  .pool .bc { width: 5.6rem; }
  .pool tr.yours td { background: var(--raised); }
  .history .time { width: 6rem; white-space: nowrap; font-family: var(--face-figures); font-size: 11px; letter-spacing: .08em; color: var(--platinum-deep); }
  .history tr.current td { background: var(--raised); }
  .got { display: inline-flex; align-items: center; gap: .4rem; margin-right: 1.1rem; }
  .rw { display: flex; align-items: center; }
  .rw-name { display: inline-flex; align-items: center; gap: .5rem; }
  .from span:hover { color: var(--platinum); }
  /* A relic's name stays whole ("Meso C10 R"); two relics may wrap between them. */
  .from span { white-space: nowrap; }
  /* Each relic in its era's colour, as on the fissure board. */
  .from .rl { display: inline-flex; align-items: center; gap: .25rem; color: color-mix(in srgb, var(--tint, var(--platinum-dim)) 80%, var(--platinum)); }
  .empty { position: relative; margin-top: var(--step); max-width: 46rem; padding: 1.4rem 2.6rem 1.4rem 1.6rem; border: 1px solid var(--rule); background: var(--plate); }
  .empty.compact p:last-child { display: none; }
  /* Details off: the score's make-up and the weights go to hover (the Score keeps it in its title). */
  :global(html:not([data-details])) .pool .bc, :global(html:not([data-details])) .weights { display: none; }
  .more { display: block; margin: .5rem 0 0; }
  .relhead .link { font: inherit; letter-spacing: inherit; text-transform: inherit; padding: 0; color: var(--platinum-dim); }
  .relhead .link:hover { color: var(--gold); }
</style>
