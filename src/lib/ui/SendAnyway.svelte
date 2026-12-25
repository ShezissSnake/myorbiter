<script lang="ts">
  // The question before a send at a start whose saved settings couldn't be read (backend.ts ›
  // settingsNotRead): what isn't known, the answer that sends, and Don't send, which has the focus
  // (Esc is the same). Nothing goes to warframe.market until it is answered.
  import { refocus } from "./refocus";

  let {
    words,
    question,
    send,
    title,
    keep,
    disabled = false,
    onsend,
    onkeep,
    back,
  }: {
    /** What isn't known (core/bulk.ts › unreadListingWords, unreadAuctionWords). */
    words: string;
    question: string;
    /** The answer that sends. */
    send: string;
    title: string;
    /** What Don't send leaves, as its tooltip: "Nothing is sent: …". */
    keep: string;
    disabled?: boolean;
    onsend: () => void;
    onkeep: () => void;
    /** Where the keyboard focus goes after Don't send, given the box the question stood in. */
    back: (box: HTMLElement | null) => HTMLElement | null | undefined;
  } = $props();

  let group: HTMLElement;
  const focusIt = (node: HTMLButtonElement) => node.focus();
  function dontSend(e: Event) {
    const box = group.parentElement;
    refocus(e.currentTarget as HTMLElement, () => back(box));
    onkeep();
  }
</script>

<div class="sendanyway" role="group" aria-label={question} bind:this={group}>
  <p class="small warn" role="note">{words} {question}</p>
  <button type="button" class="danger" {disabled} {title} onclick={onsend}>{send}</button>
  <button type="button" title={keep} onclick={dontSend} onkeydown={(e) => { if (e.key === "Escape") { e.stopPropagation(); dontSend(e); } }} use:focusIt>Don't send</button>
</div>

<style>
  .sendanyway { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .7rem; }
  .warn { flex-basis: 100%; margin: 0; color: var(--alert); }
</style>
