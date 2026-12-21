<script lang="ts">
  import { imageUrl } from "../backend";
  import { info } from "../hover.svelte";
  import GameIcon, { eraIcon, kindIcon, type GameIconName } from "./GameIcon.svelte";
  import { marketThumb } from "../marketStore.svelte";
  import { pictureFile } from "./pictureFile";
  import { ERA_ALT } from "../core/model";
  /** A relic's name, its era first ("Axi A1 Relic"): its era's icon. */
  const RELIC_NAME = new RegExp(`^(${ERA_ALT}) [A-Z]\\d+\\b`);
  // An item's artwork in a sunk square. Without art in the game data, warframe.market's thumbnail
  // for it (a new arcane); without any, the game's icon for its kind (a blueprint the Foundry, a
  // relic its era), else a small Orokin diamond.
  // `name`: what it shows, for a hover card about it and to find its art or kind.
  // `of`: what it shows, to find its art or kind, without a hover card (Named has its own).
  // `fallback`: the kind's icon when the caller knows it better than the name says.
  let { file, size = 28, alt = "", tint, name, of = null, fallback = null }: { file: string | null | undefined; size?: number; alt?: string; tint?: string | null; name?: string | null; of?: string | null; fallback?: GameIconName | null } = $props();
  // Each picture that didn't load (none in the image cache, or offline): the next one is tried.
  let failed = $state<string[]>([]);
  const src = $derived([file, marketThumb(name ?? of ?? alt)].find((f): f is string => !!f && !failed.includes(f)) ?? null);
  const what = $derived(name ?? of ?? alt);
  const relic = $derived(RELIC_NAME.exec(what ?? ""));
  // Until the picture has loaded, the well shows its fallback icon faintly, not a dark square: the
  // icon is the well's own background (CSS), under the picture, and the load takes it away. `loaded`
  // is the picture that has: a new `src` (the next one tried) is not loaded until its own onload.
  let loadedSrc = $state<string | null>(null);
  const loaded = $derived(loadedSrc !== null && loadedSrc === src);
  const icon = $derived<GameIconName | null>(fallback ?? (/\bBlueprint$/.test(what ?? "") ? "foundry" : relic ? eraIcon(relic[1]) : kindIcon(null, what ?? "")));
</script>

<span class="thumb" class:ready={loaded} use:info={name} style:width="{size}px" style:height="{size}px" style:border-color={tint ?? null} style:--wait={src && icon ? `url(/game/${icon}.png)` : null}>
  {#if src}
    {#if !icon && !loaded}<span class="wait" aria-hidden="true"><i class="none"></i></span>{/if}
    <img src={imageUrl(src)} {alt} loading="lazy" decoding="async" width={size} height={size} data-file={src} onload={(e) => { const f = pictureFile(e); if (f) loadedSrc = f; }} onerror={(e) => { const f = pictureFile(e); if (f) failed = [...failed, f]; }} />
  {:else if icon}
    <span class="kind"><GameIcon name={icon} size={Math.round(size * 0.7)} /></span>
  {:else}
    <i class="none" aria-hidden="true"></i>
  {/if}
</span>

<style>
  .thumb {
    display: inline-flex; align-items: center; justify-content: center; flex: none; vertical-align: middle;
    background: radial-gradient(circle at 50% 40%, var(--raised), var(--well)); border: 1px solid var(--rule); overflow: hidden;
    box-shadow: var(--struck);
  }
  .kind { display: inline-flex; opacity: .6; }
  .thumb { position: relative; isolation: isolate; }
  /* The fallback icon, faint behind the picture until it has loaded (--wait: set only while there's a picture to wait for). */
  .thumb::before { content: ""; position: absolute; inset: 0; z-index: -1; background: var(--wait, none) center / 70% no-repeat; opacity: .5; pointer-events: none; }
  .thumb.ready::before { display: none; }
  .wait { position: absolute; inset: 0; display: grid; place-items: center; opacity: .5; pointer-events: none; }
  img { width: 100%; height: 100%; object-fit: contain; }
  /* No picture: a small Orokin diamond rather than an empty well. */
  .none { width: 32%; height: 32%; border: 1px solid var(--rule-control); transform: rotate(45deg); opacity: .6; }
</style>
