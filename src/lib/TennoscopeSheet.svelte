<script lang="ts">
  // Everything MyOrbiter can see and do about TennoScope, so its own window is rarely needed.
  import { ts } from "./tennoscopeStore.svelte";
  import { onWindows, type Health, type HealthState } from "./backend";
  import Sheet from "./ui/Sheet.svelte";
  import HelpMark from "./ui/HelpMark.svelte";
  import Switch from "./ui/Switch.svelte";
  import ProgressButton from "./ui/ProgressButton.svelte";
  import { Job } from "./job.svelte";
  import FullMode from "./FullMode.svelte";
  import type { ReaderFault } from "./core/readerFault";
  import { lostCopy, lostTailFor, LOST_LEAD, LOST_NO_PLACE, MISSING_LEAD, MISSING_TAIL, missingPath } from "./core/tsMissing";
  /** Where the TennoScope inside MyOrbiter should be, when it is gone. */
  const gone = $derived(missingPath(ts.status));
  /** A build installed with a TennoScope has none at all: where it was installed, when known. */
  const lost = $derived(ts.status ? lostCopy(ts.status) : null);

  // `onsync` is the sidebar's Sync: TennoScope reads the inventory, then MyOrbiter reloads it; `job`
  // is that sync's progress, shown here as on the sidebar's button.
  // `windowMode`: Warframe's display mode from its EE.cfg; `opaqueOverlay`: the Windows setting.
  let {
    open = $bindable(),
    synced,
    job,
    onsync,
    windowMode = null,
    opaqueOverlay = $bindable(false),
    fault = null,
  }: { open: boolean; synced: string; job: Job; onsync: () => void; windowMode?: string | null; opaqueOverlay?: boolean; fault?: ReaderFault | null } = $props();
  const MODE_WORD: Record<string, string> = { MODE_BORDERLESS: "Borderless", MODE_FULLSCREEN: "Fullscreen (exclusive)", MODE_WINDOWED: "Windowed" };
  /** On Windows nothing can draw over exclusive fullscreen: the overlay can't show at all. */
  const blocksOverlay = $derived(onWindows && windowMode === "MODE_FULLSCREEN");

  // A fresh look whenever the sheet opens, and every few seconds while it is open.
  $effect(() => {
    if (!open) return;
    ts.check();
    const t = setInterval(() => ts.check(), 4000);
    return () => clearInterval(t);
  });

  const r = $derived(ts.report);
  const ROWS: { key: keyof NonNullable<typeof r>["health"]; label: string }[] = [
    { key: "game_reader", label: "Warframe" },
    { key: "log_monitor", label: "Game log" },
    { key: "capture", label: "Reward screen" },
    { key: "catalog", label: "Item data" },
    { key: "collection_prices", label: "Daily prices" },
    { key: "market_account", label: "warframe.market" },
  ];
  const STATE_WORD: Record<HealthState, string> = { ready: "OK", idle: "Waiting", degraded: "Needs attention", failed: "Not working", unknown: "Not known" };

  const ACCESS: Record<string, { name: string; note: string }> = {
    full: { name: "Full", note: "Reads your inventory when the game starts, and the reward screen." },
    overlay: { name: "Overlay", note: "Reads the reward screen, but not your inventory: no automatic sync." },
    companion: { name: "Companion", note: "Never looks at the game: no overlay, no inventory sync." },
  };
  const access = $derived(r?.setup.access_mode ? ACCESS[r.setup.access_mode] : null);

  const canSync = $derived(!!r && r.setup.access_mode === "full" && r.game_running);
  const recentError = $derived(r?.last_error && Date.now() - r.last_error.at < 60_000 ? r.last_error.message : null);
  const dot = (h: Health) => h.state;

  // Start, Open and Allow show they're working until TennoScope has done it (or said why not).
  const startJob = new Job();
  const openJob = new Job();
  const allowJob = new Job();
  /** Waits until `ok()` holds, looking twice a second, for up to `ms`. */
  async function until(ok: () => boolean, ms: number): Promise<boolean> {
    for (let t = 0; t < ms && !ok(); t += 500) await new Promise((r) => setTimeout(r, 500));
    return ok();
  }
  const start = () =>
    startJob.run(async () => {
      await ts.check(true, true);
      // A check already under way runs the start right after it; the sheet looks every few seconds.
      if (!(await until(() => ts.running, 12_000))) throw new Error(ts.error ?? "TennoScope didn't start: check its program in Settings");
      return "Started";
    });
  const openWindow = () =>
    openJob.run(async () => {
      await ts.show();
      if (ts.error) throw new Error(ts.error);
      return "Opened";
    });
  const allow = () =>
    allowJob.run(async () => {
      await ts.ask("--authorize-capture");
      if (ts.error) throw new Error(ts.error);
      // Its report says when the desktop's question has been asked (or answered).
      await until(() => ts.pending !== "--authorize-capture", 10_000);
      return "Asked";
    });
</script>

<Sheet bind:open title="TennoScope" kicker="Runs alongside MyOrbiter" help="tennoscope">
  <section class="state">
    {#if !ts.status}
      <p class="prose">TennoScope's state is only available in the desktop app.</p>
    {:else if ts.status.supported === false}
      <p class="prose">TennoScope doesn't run on macOS, so MyOrbiter works without your inventory here.</p>
    {:else if !ts.running}
      <div class="line"><i class="dot failed"></i><strong>Not running</strong></div>
      <p class="prose">
        {#if ts.status.binary}{#if ts.status.restart?.gave_up}It kept failing to start or stopping soon after, so MyOrbiter has stopped starting it by itself. Start it now to try again.{:else if ts.launch}MyOrbiter starts it in the background when it opens. Start it now, or check Settings if it keeps stopping.{:else if ts.onConsole}MyOrbiter doesn't start it by itself: your warframe.market platform is a console one, and TennoScope reads Warframe on a PC only.{:else}MyOrbiter doesn't start it by itself: Start TennoScope with MyOrbiter is off in Settings. Start it now.{/if}{:else if lost}{#if lost.path}{LOST_LEAD} <code class="path">{lost.path}</code>.{:else}{LOST_NO_PLACE}{/if} {lostTailFor(onWindows)}{:else if gone}{MISSING_LEAD} <code class="path">{gone}</code> {MISSING_TAIL}{:else if ts.status.custom}The program chosen in Settings isn't there any more: <code class="path">{ts.status.custom}</code>. Choose it again in Settings, or press Find it there to use the one MyOrbiter finds.{:else}MyOrbiter couldn't find TennoScope. Set its program in Settings.{/if}
      </p>
      {#if ts.status.binary}<div><ProgressButton job={startJob} label="Start TennoScope" working="Starting…" failLabel="Didn't start" status title="Start TennoScope in the background now" onclick={start} /></div>{/if}
    {:else}
      <div class="line">
        <i class="dot ready"></i>
        <strong>Running{ts.status.started_by_myorbiter ? " in the background" : ""}</strong>
        <span class="dim small">{ts.status.started_by_myorbiter ? "MyOrbiter started it and closes it when you close MyOrbiter" : "you started it; MyOrbiter leaves it running"}</span>
      </div>
      <div class="row">
        <ProgressButton job={openJob} stamp={false} label="Open its window" working="Opening…" failLabel="Couldn't open" status title="Bring TennoScope's own window up" onclick={openWindow} />
      </div>
    {/if}
    {#if ts.error}<p class="err small">{ts.error}</p>{/if}
    {#if recentError}<p class="err small">TennoScope: {recentError}</p>{/if}
  </section>

  <!-- Why the inventory isn't read (core/readerFault.ts), in MyOrbiter's words; TennoScope's own
       message only under Details. Covered by the panel's "?" (its heading isn't a part's head). -->
  {#if fault}
    <section class="callout fault {fault.tone}" role="status" data-fault={fault.kind}>
      <h3 class="fault-head">{fault.short}</h3>
      <p class="prose">{fault.words}</p>
      {#if fault.details}
        <details class="small"><summary>Details</summary><p class="dim">TennoScope says: <code>{fault.details}</code></p></details>
      {/if}
    </section>
  {/if}

  {#if ts.unpatched}
    <section class="callout">
      <div class="hmark"><h3 class="register">This TennoScope doesn't talk to MyOrbiter</h3><HelpMark part="tennoscope.unpatched" /></div>
      <p class="prose">It's an unpatched build, so MyOrbiter can't show its state, read the reward cards or run it without a window. Build MyOrbiter's TennoScope (see <code>tennoscope/ORBITER.md</code> in MyOrbiter's folder) and point Settings at it.</p>
    </section>
  {/if}

  {#if r}
    {#if r.setup.desktop_capture_action_available}
      <section class="callout gold">
        <div class="hmark"><h3 class="register">Allow screen capture</h3><HelpMark part="tennoscope.screen-capture" /></div>
        <p class="prose">TennoScope can't see the reward screen yet, so there's no overlay and MyOrbiter gets no cards. Your desktop asks once which screen it may read.</p>
        <div><ProgressButton job={allowJob} tone="gold" label="Allow screen capture" working="Asking…" failLabel="Couldn't ask" status title="Ask TennoScope to request screen capture: your desktop asks which screen it may read" onclick={allow} /></div>
      </section>
    {/if}

    <section class:callout={blocksOverlay} class:gold={blocksOverlay}>
      <div class="hmark"><h3 class="register">Reward overlay</h3><HelpMark part="tennoscope.reward-overlay" /></div>
      {#if windowMode}
        <div class="kv"><span>Warframe's display mode</span><strong>{MODE_WORD[windowMode] ?? windowMode}</strong></div>
      {/if}
      {#if blocksOverlay}
        <p class="prose">In exclusive fullscreen nothing can draw over Warframe, so the overlay never shows. In Warframe's options, set <b>Display Mode</b> to <b>Borderless</b>.</p>
      {/if}
      <p class="dim small">It shows on a fissure's reward screen when there's a choice: two or more cards. Solo there's one card, so nothing shows. A screen TennoScope couldn't read, or the first one after it starts mid-mission, is missed too.</p>
      {#if onWindows}
        <Switch name="tennoscope.opaque-overlay" bind:on={opaqueOverlay} label="Solid overlay background">
          <span class="dim small">If the overlay never appears even in Borderless: some drivers draw a see-through window invisibly. This draws it on a dark background instead. From TennoScope's next start (restart MyOrbiter).</span>
        </Switch>
      {/if}
    </section>

    <section>
      <div class="hmark"><h3 class="register">Inventory</h3><HelpMark part="tennoscope.inventory" /></div>
      <div class="kv">
        <span>Last read</span><strong>{synced}</strong>
        <span>Access</span><strong>{access?.name ?? "Not set up"}</strong>
      </div>
      <p class="dim small">{access?.note ?? "Not set up yet: nothing is read from the game."}</p>
      <FullMode />
      <div class="row">
        <ProgressButton {job} label="Sync inventory now" working={job.phase ? `Syncing: ${job.phase.toLowerCase()}` : "Syncing…"} failLabel="Not synced" sizer={["Syncing: waiting…"]} status disabled={!canSync} title="Ask TennoScope to read your inventory from the game now; done when the new read has arrived" onclick={onsync} />
        <span class="dim small">
          {#if r.setup.access_mode !== "full"}Needs Full mode.{:else if !r.game_running}Works while Warframe is running.{:else}After trading, crafting or opening relics.{/if}
        </span>
      </div>

    </section>

    <section>
      <div class="hmark"><h3 class="register">Health</h3><HelpMark part="tennoscope.health" /></div>
      <ul class="health">
        {#each ROWS as row (row.key)}
          {@const h = r.health[row.key]}
          <li title={h.last_success ? `Last success: ${h.last_success}` : undefined}>
            <i class="dot {dot(h)}"></i>
            <span class="hl">{row.label}</span>
            <span class="hs {h.state}">{STATE_WORD[h.state]}</span>
            <span class="hm">{h.message}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</Sheet>

<style>
  /* The missing program's path, plain text to select and copy. */
  code.path { font-family: var(--face-register); font-size: .8rem; word-break: break-all; user-select: text; }
  section { display: grid; gap: .7rem; }
  h3 { margin: 0; color: var(--platinum-dim); display: flex; align-items: center; }
  .hmark > :global(.helpmark) { margin-left: auto; }
  .line { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; }
  .line strong { font-family: var(--face-mark); font-size: 1.2rem; text-transform: uppercase; letter-spacing: .01em; }
  .row { display: flex; align-items: center; gap: .8rem; flex-wrap: wrap; }
  .kv { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1.2rem; font-size: .86rem; }
  .kv span { color: var(--platinum-deep); }
  .kv strong { font-weight: 500; }
  .dot { display: inline-block; width: .55rem; height: .55rem; flex: none; background: var(--platinum-deep); }
  .dot.ready { background: var(--verdigris); }
  .dot.degraded { background: var(--gold); }
  .dot.failed { background: var(--oxblood); }
  .callout { border: 1px solid var(--rule-bright); background: var(--well); padding: 1rem 1.1rem; }
  .callout.gold { border-color: var(--gold-dim); box-shadow: inset 3px 0 0 var(--gold); }
  .callout h3 { color: var(--platinum); }
  .callout.fault { box-shadow: inset 3px 0 0 var(--gold); border-color: var(--gold-dim); }
  .callout.fault.bad { box-shadow: inset 3px 0 0 var(--oxblood); border-color: var(--rule-bright); }
  .fault-head { font-family: var(--face-mark); font-size: 1.05rem; text-transform: uppercase; letter-spacing: .01em; }
  .fault details summary { cursor: pointer; color: var(--platinum-dim); }
  .fault code { overflow-wrap: anywhere; }
  .health { list-style: none; margin: 0; padding: 0; display: grid; }
  .health li { display: grid; grid-template-columns: .55rem 8.5rem 7.5rem 1fr; align-items: baseline; gap: .7rem; padding: .5rem 0; border-bottom: 1px solid var(--rule); font-size: .82rem; }
  .health li:first-child { border-top: 1px solid var(--rule); }
  .health .dot { align-self: center; }
  .hl { color: var(--platinum); }
  .hs { font-family: var(--face-register); font-size: .72rem; letter-spacing: .12em; text-transform: uppercase; color: var(--platinum-deep); }
  .hs.ready { color: var(--verdigris); }
  .hs.degraded { color: var(--gold); }
  .hs.failed { color: var(--oxblood); }
  .hm { color: var(--platinum-dim); font-size: .78rem; }
  .err { color: var(--oxblood); margin: 0; }
  code { font-family: var(--face-figures); font-size: .9em; color: var(--platinum); }
</style>
