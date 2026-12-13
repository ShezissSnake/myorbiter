<script lang="ts">
  // Settings › Developer options, folded until opened: tools for finding what went wrong. Kept
  // pictures of reward card titles that read poorly (TennoScope keeps them, under its data folder,
  // for a week; core/keptCards.ts words the list), Copy recent trades (core/recentTrades.ts), Copy
  // diagnostics (core/diagnostics.ts) and Detailed logging for one game session (TennoScope's
  // reader_log.rs; off again at MyOrbiter's next start). Nothing here is sent anywhere.
  import { diagnosticsEnv, keptCardReads, recentTrades, type KeptCardRead, type Settings } from "../backend";
  import Switch from "./Switch.svelte";
  import CopyButton from "./CopyButton.svelte";
  import { keptReadsText, keptTime, rawLine, scoreText } from "../core/keptCards";
  import { recentTradesText, type RecentTrades } from "../core/recentTrades";
  import { diagnosticsText } from "../core/diagnostics";
  import { versionLine } from "../core/updates";
  import { updates } from "../updates.svelte";
  import { ts } from "../tennoscopeStore.svelte";

  let { settings = $bindable(), open, console: onConsole, eeFound = null }: { settings: Settings; open: boolean; console: boolean; eeFound?: string | null } = $props();

  /** The fold: closed until opened, kept while the panel is. */
  let shown = $state(false);
  let folder = $state<string | null>(null);
  let reads = $state<KeptCardRead[]>([]);
  let trades = $state.raw<RecentTrades>({ session_start: null, trades: [] });
  let env = $state.raw<Awaited<ReturnType<typeof diagnosticsEnv>> | null>(null);

  // What Copy diagnostics says about this machine and the game log, read when the fold opens.
  $effect(() => {
    if (!open || !shown) return;
    const log = onConsole ? null : eeFound;
    let live = true;
    diagnosticsEnv(log).then(
      (e) => {
        if (live) env = e;
      },
      () => {},
    );
    return () => {
      live = false;
    };
  });

  /** The text Copy diagnostics copies, as things are at the click. */
  const diagnostics = () => {
    const r = ts.report;
    const info = updates.info;
    return diagnosticsText({
      version: info ? versionLine(info.version, settings.updates) : "version not read yet",
      health: r ? r.health : null,
      scan: r?.sign_in_scan,
      readerLog: r?.log_level,
      log: env?.log ?? null,
      screen: typeof screen === "undefined" ? null : { width: screen.width, height: screen.height, scale: devicePixelRatio || 1 },
      os: env?.os ?? "?",
      kernel: env?.kernel ?? null,
      arch: env?.arch ?? "?",
    });
  };

  // Read while the panel and the fold are open, and every 10 s then: TennoScope keeps new ones
  // during a fissure, and removes them all a few seconds after the switch goes off.
  $effect(() => {
    if (!open || !shown || onConsole) return;
    const dir = settings.dataDir;
    void settings.keepCardPictures;
    let live = true;
    const load = () =>
      keptCardReads(dir).then(
        (k) => {
          if (!live) return;
          folder = k.folder;
          reads = k.reads;
        },
        () => {},
      );
    const loadTrades = () =>
      recentTrades().then(
        (r) => {
          if (live) trades = r;
        },
        () => {},
      );
    void load();
    void loadTrades();
    const t = setInterval(() => {
      void load();
      void loadTrades();
    }, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  });
</script>

<details class="dev" bind:open={shown}>
  <summary class="hint">For tracking down a fault: {onConsole ? "diagnostics to copy" : "pictures of reward cards that read poorly, recent trades, diagnostics, detailed logging"}</summary>
  <div class="in">
    {#if !onConsole}
      <Switch name="settings.keep-card-pictures" bind:on={settings.keepCardPictures} label="Keep pictures of reward cards that read poorly">
        Off unless you turn it on. When TennoScope reads a reward card's name badly or not at all, it keeps the strip of the screen it read, the card's title only, never the whole screen, with what it read beside it. On this computer only, in TennoScope's data folder: at most 200, each for 7 days. Turning it off removes them all (TennoScope does, within seconds while it runs, or when it next starts).
      </Switch>
      {#if folder}
        <label class="field" data-field="settings.kept-cards-folder">
          <span class="register">Where they are</span>
          <input class="path" readonly value={folder} title={folder} spellcheck="false" onfocus={(e) => e.currentTarget.select()} />
        </label>
      {/if}
      {#if reads.length}
        <div class="row">
          <span class="register">The newest {reads.length}</span>
          <CopyButton text={() => keptReadsText(reads)} label="Copy the list" title="Put the list on the clipboard: time, what was read, the match, its score" />
        </div>
        <table class="reads">
          <thead><tr><th>Time (UTC)</th><th>Read</th><th>Match</th><th>Score</th></tr></thead>
          <tbody>
            {#each reads as r (r.time + r.slot + r.cards)}
              <tr><td class="mono">{keptTime(r.time).replace(" UTC", "")}</td><td>{rawLine(r.raw)}</td><td>{r.match ?? "none"}</td><td class="mono">{scoreText(r.score)}</td></tr>
            {/each}
          </tbody>
        </table>
      {:else if settings.keepCardPictures}
        <p class="hint">None kept yet.</p>
      {/if}
      <div class="row" data-field="settings.recent-trades">
        <span class="note">
          <span class="register">Recent trades</span>
          Up to the last 10 trades of this game session as read from the game's log: its lines, then what MyOrbiter made of each item and the listing or auction it matched. The other player's name reads PLAYER. Changes nothing.
        </span>
        <CopyButton text={() => recentTradesText(trades, settings.market.sales, settings.market.rivenSold)} label="Copy recent trades" title="Put the last trades read from the game's log on the clipboard, with the other player's name as PLAYER" />
      </div>
      <Switch name="settings.detailed-logging" bind:on={settings.detailedLogging} label="Detailed logging for one game session">
        TennoScope's log also keeps its own step-by-step lines (what it read on each reward card, how its sign-in scan went), for this session only: it turns itself off the next time MyOrbiter starts. The log stays on this computer.
        <span class="grow">While it is on, the log can grow large.</span>
      </Switch>
    {/if}
    <div class="row" data-field="settings.diagnostics">
      <span class="note">
        <span class="register">Diagnostics</span>
        MyOrbiter's version and channel, TennoScope's health, the sign-in scan's last counts, which game log is read (your home folder written ~, your account name &lt;user&gt;), the screen's size and the system. It holds no sign-in; a name inside a longer folder name stays, so read it before you pass it on.
      </span>
      <CopyButton text={diagnostics} label="Copy diagnostics" title="Put a short description of this setup on the clipboard, to pass on with a report" />
    </div>
  </div>
</details>

<style>
  .dev summary { cursor: pointer; }
  .in { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; margin-top: 1rem; }
  .hint { margin: 0; font-size: .76rem; color: var(--platinum-deep); }
  .field { display: grid; grid-template-columns: minmax(0, 1fr); gap: .4rem; }
  .path { font-family: var(--face-register); font-size: .74rem; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: .6rem; }
  .register { color: var(--gold-dim); }
  .note { display: grid; gap: .2rem; font-size: .76rem; color: var(--platinum-deep); }
  .grow { display: block; margin-top: .3rem; }
  .reads { width: 100%; border-collapse: collapse; font-size: .74rem; }
  .reads th { text-align: left; font-weight: 600; color: var(--platinum-dim); padding: .2rem .4rem .2rem 0; }
  .reads td { padding: .2rem .4rem .2rem 0; color: var(--platinum-deep); vertical-align: top; overflow-wrap: anywhere; }
  .mono { font-family: var(--face-figures); font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
