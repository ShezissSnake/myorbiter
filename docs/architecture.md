# How MyOrbiter is built

The parts of the code, what each may know of the others, how data moves through them, and the
patterns a change follows. Every section names the files it rests on. Other documents say what the
app reads and keeps ([privacy.md](privacy.md)), what each page does ([features.md](features.md)),
how to run and test it ([development.md](development.md)), why Sell spares works as it does
([design/spares-plan.md](design/spares-plan.md)) and what TennoScope's folder is
([../tennoscope/ORBITER.md](../tennoscope/ORBITER.md)); this one does not repeat them. "Held by"
says what makes a rule true: a test, a build file, or only the code. This document is held by
`tests/overview.test.ts`: it fails when a file named here is not in the repository, when the table
of hosts in section 4 differs from the hosts the code asks, when the page ids that differ from
their files, or `lazyPages`, are not as section 4 says, and when the commands `backend.ts` invokes
and those `lib.rs` registers differ.

## 1. The parts and their borders

```mermaid
flowchart TB
  subgraph rust["Rust"]
    data["crates/myorbiter-data"]
    app["src-tauri/src"]
  end
  subgraph ui["Interface: src/"]
    bridge["lib/backend.ts"]
    core["lib/core/"]
    stores["lib/*.svelte.ts stores"]
    shell["App.svelte"]
    tabs["lib/tabs/ pages"]
    shared["lib/ui/ shared pieces"]
    help["lib/help/"]
    bundled["lib/data/, public/"]
  end
  ts["tennoscope/ (own program)"]
  app --> data
  bridge -->|"invoke, events"| app
  bridge --> core
  stores --> bridge
  stores --> core
  stores --> bundled
  shell --> stores
  shell --> tabs
  tabs --> stores
  tabs --> shared
  tabs --> core
  shared --> stores
  shared --> core
  shared --> help
  help --> core
  core --> bundled
  app -->|"starts, files, flags"| ts
  data -->|"reads its files"| ts
```

The arrows are "may import" or "may ask", not data flow; every part above the bridge may also import
`backend.ts` (`core/` for types only, two exceptions below). Scripts, tests and the demo sit outside
it: they read these parts and nothing in the app reads them.

| Part | For | Files | May know | May not know |
| --- | --- | --- | --- | --- |
| Data crate | Reading TennoScope's folder (inventory, catalogs, prices, its log) and the game's `EE.log`, read-only. Its own types, shipped to the page as JSON. | `crates/myorbiter-data/src/lib.rs`, `ee_log.rs`, `reward_log.rs`, `reward_cards.rs`, `bin/dump.rs` | std, rusqlite, serde, serde_json, thiserror | Tauri, the network, settings, the page. Held by its `Cargo.toml` dependency list. |
| Rust app | Everything that touches the machine or the network: commands, files, processes, sockets, notifications, updates. | `src-tauri/src/*.rs`, `tauri.conf.json`, `capabilities/default.json` | The data crate, the OS, the hosts in section 4. Settings as opaque JSON: the only fields it reads by name are `dataDir` (`settings_data_dir` in `settings.rs`) and `notifyOptions.discord.url`, blanked when moving folders (`datamove.rs`). | Any rule about what to sell, keep or show. `market.rs` paces and forwards; it refuses a price outside 1 to 900,000 or a quantity outside 1 to 9,999 before sending, and when warframe.market refuses a new listing for a missing `perTrade` or missing stars it adds `perTrade` 1 or zero stars and tries again (`fill_required`). Held by the code only. |
| Bridge | The one place the page calls Rust. A browser path for each call (`inTauri`, `inDemo`: a dev file, `localStorage`, a refusal or a pretended write), and the `Settings` shape. | `src/lib/backend.ts` | `@tauri-apps/api`; `core/` (shapes, defaults and sanitizers for settings; the world-state rules of `core/live.ts`, which it re-exports), `pages.ts`, `whatsNew.ts`, `timing.ts`, `notices.ts` | Svelte components. Only this file imports `@tauri-apps/api` or calls `invoke`; held by the code only. Every name it passes to `invoke` is a command in `generate_handler!` (`src-tauri/src/lib.rs`), and every command there is invoked; held by `tests/overview.test.ts`. `core/` and `backend.ts` import each other (see Plain logic). |
| Plain logic | Models, rules, plans, parsing: values in, values out. Tested without a window. | `src/lib/core/*.ts`, `core/builds/` | Other `core/` files, `backend.ts` (types), `notices.ts`, bundled JSON | Svelte, stores, components, help. `core/` imports none of them (checked by reading its imports; no test). Exceptions: `gettingIn.ts` and `tsReport.ts` import values from `backend.ts` (`nothingYet`, `logLine`) and `savedGame.ts` imports `notices.ts`. |
| State | Shared state with a life of its own: warframe.market, rivens, TennoScope, updates, links, notices. | `src/lib/marketStore.svelte.ts`, `rivenStore.svelte.ts`, `tennoscopeStore.svelte.ts`, `updates.svelte.ts`, `links.svelte.ts`, `pane.svelte.ts`, `progress.svelte.ts`, `persist.svelte.ts` and the other `*.svelte.ts`; `lastCopyHiding.ts` (the last-copy rule's steps, run through `mkt` and the saved setting that `App.svelte` hands it) | `backend.ts`, `core/`, other stores, `notices.ts`, `applog.ts`, `whatsNew.ts`, `motion.ts`, bundled JSON (`rivenStore.svelte.ts` imports `data/riven-model.json`) | Pages and components (the one `ui/soon` import in `updates.svelte.ts` is a timing helper). Checked by reading imports. |
| Shell | Owns the settings, the collection and the live state; builds the model; polls; hands each page its model. | `src/App.svelte`, `src/main.ts` | Everything in the interface | Rust beyond `backend.ts`. |
| Pages | One screen each; a page is a component taking the model and the settings it needs as props. | `src/lib/tabs/*.svelte`, listed in `src/lib/pages.ts`; a page's own plain helper sits beside it (`tabs/masteryList.ts`, Mastery's lists and counts) | Stores, `core/`, shared pieces, `backend.ts`, `whatsNew.ts`, small helpers (`motion.ts`, `nox.ts`, `build.ts`) | Each other: no page imports another page (checked by reading imports). |
| Shared pieces | Cards, tables, dialogs, icons used by several pages. | `src/lib/ui/`, top-level `*.svelte` in `src/lib/` | Stores, `core/`, `help/` (`HelpMark`, `HelpDialog`), `backend.ts`, `pages.ts`, `notices.ts`, `whatsNew.ts`, `timing.ts`, small helpers (`motion.ts`, `nox.ts`, `build.ts`, `ui/trap.ts`, `ui/scrim.ts`), the wordmark picture (`SettingsSheet.svelte` imports `src-tauri/icons/wordmark.svg`) | Pages. |
| Bundled data | Facts that ship with the app: research and drop rules, riven model, wiki tables, Overframe's list, game icons. | `src/lib/data/*.json`, `public/data/`, `public/game/` | Nothing: data only | `public/data/wiki/` has its own licence (`public/data/wiki/LICENSE.md`). |
| Help | Walkthroughs of each page, their pictures, and the `?` that opens them. | `src/lib/help/*.ts`, `ui/HelpMark.svelte`, `ui/HelpDialog.svelte`, `public/help/` | `pages.ts`, types and a few constants from `core/` | Svelte components at run time: the list and its types are plain TypeScript (types only from `ui/GameIcon.svelte`), so the tests and the picture script read them too. `help/help.svelte.ts` holds the open state. |
| Scripts | Building the site, icons, pictures, demo data, signing, release notes, the sweep. | `scripts/` | The source files they read | The app does not run them. |
| Tests | One suite: logic, stores, source-reading checks. Rust tests sit inside the Rust files. | `tests/*.test.ts`, `tests/support/`, `tests/fixtures/` | Everything | Signing in to or writing to warframe.market (CLAUDE.md). |
| Demo | An invented account that stands in for the player's data in a browser. | `demo/`, `demoData()` in `vite.config.ts`, `core/standIn.ts` | Same file shapes as the real data | Real data: `public/dev-*.json` is the player's own and is git-ignored. |
| TennoScope | A separate program that reads the game. Its own workspace and pnpm project. | `tennoscope/`, `tennoscope/ORBITER.md` | Files in a shared runtime folder, command-line flags | Any MyOrbiter code: nothing in `src` or `src-tauri` links to it as code. |

What the app takes from `tennoscope/`, and the ways it does so:

- Its data folder, read-only: `tennoscope.sqlite3`, `collection-prices.json`, `catalog/*.json`
  (`crates/myorbiter-data/src/lib.rs`), its log folder (`reward_log.rs`), and the notes beside
  the reward card pictures it keeps for Settings › Developer options (the `.txt` files in `reward-cards`,
  `reward_cards.rs`, through `kept_card_reads` in `lib.rs`; the switch goes to it as
  `keepCardPictures` in `orbiter-overlay.json`). Detailed logging for one game session goes there as
  `detailedLogging` too (always false when MyOrbiter starts). The file is written once the saved
  settings are loaded, and on a start that couldn't read them whole (unreadable, or damaged and
  moved aside) only once the player changes an overlay setting, never with `keepCardPictures`
  (`overlayGoes` and `overlayPrefsOf` in `backend.ts`); `tennoscope/app/src-tauri/src/reader_log.rs` lets TennoScope's
  own debug lines into its log file while it is true and says the level back as `log_level` in its
  status.
- Shared files in the user's runtime folder (`bridge.rs`, `companion.rs`, `presence.rs`), on Linux
  only while that folder is private to the user (`runtime_dir`): it reads
  `tennoscope-status.json` and `tennoscope-reward-screen.json`; it writes `orbiter-reward-pick.json`,
  `orbiter-overlay.json`, `orbiter-riven-cycle.json`, `orbiter-relics.json` and `orbiter-presence.json`.
  It also keeps its own `orbiter-tennoscope.pid` there, the TennoScope it started, across a restart
  of MyOrbiter (`companion.rs`); TennoScope does not read it.
- Why the inventory isn't read (`src/lib/core/readerFault.ts`): from the status's shape number
  (`bridge`, `tennoscope/app/src-tauri/src/orbiter_bridge.rs`), the steps of its last inventory read by their fixed
  codes (`health.acquisition_stages[].code`, `app-core`), why there is no report when there is none
  (`no_report`, `companion.rs`), the game log's sign-in, and MyOrbiter's last `--sync`. One fault at
  most, said on the sidebar's Inventory line, the TennoScope button's dot, a banner, Sync and one
  notice a game session (`App.svelte`), and on the TennoScope panel with TennoScope's own message
  under Details. A sign-in not found counts two minutes after the sign-in, once asked since.
- Its process (`companion.rs`): started with `--background`, or with no flag to show its window
  (`tennoscope_show`); asked only for `--sync`, `--authorize-capture`, `--access=full` or
  `--access=overlay` (`allowed_ask`). Which program: the bundled one, one the player chose
  (`tennoscope_choose_program`), or in a development window `tennoscope/target/release/tennoscope`.
  The bundled path is kept even when the file isn't there and looked at again at each status read and
  start, so a copy an antivirus removed and the player restored is found without a restart; the
  status then carries `bundled_path` and `bundled_missing` (the file gone from a folder that is still
  there, nothing else found, no program chosen) for the pages to name the path. A `tennoscope` on
  `PATH` is taken only by a build that carries no copy of its own (`own_copy_only`).
- Its built program, as a release resource: `../vendor/tennoscope/` into `tennoscope/`
  (`src-tauri/tauri.bundle.json`), put there by `ci/build.sh` or `scripts/build-local.sh`.

## 2. The flows

Where each thing enters, where it is kept, what reads it, and how often. Timers are in `onMount` of
`App.svelte`.

| Enters from | Read by | Kept in | Pace | Reaches the page as |
| --- | --- | --- | --- | --- |
| TennoScope's data folder | `load_collection`, `load_catalogs`, `data_stamp` (`lib.rs`) | TennoScope's folder (read-only) | `data_stamp` every 20 s; a new stamp reloads, and so does each look while the stamp is ahead of the computer's clock | `bundle` in `App.svelte` |
| Game log (`EE.log`) | `mission_state` (`LogFollower`, `ee_log.rs`) | Nowhere: read incrementally | Every 2 s (`pollMission`) | `mission`, `mission.trades` |
| This machine, for Copy diagnostics: the system, its kernel release (Linux: the kernel's osrelease file), the game log's path with the home folder as `~` and the account name as `<user>` elsewhere (`applog::path_for_diagnostics`) | `diagnostics_env` (`lib.rs`, `timing.rs`, `applog.rs`) | Nowhere | When Settings › Developer options is opened | Settings › Developer options (`ui/DeveloperOptions.svelte`), worded by `core/diagnostics.ts` with TennoScope's report (its health and `sign_in_scan`) |
| Game log, the newest 10 trades' own lines | `recent_trades` (the same `LogFollower`'s state; the lines are never in `mission`; the other player's name becomes `PLAYER`) | Nowhere | While Settings › Developer options is open, every 10 s | Settings › Developer options (`ui/DeveloperOptions.svelte`), worded by `core/recentTrades.ts` |
| TennoScope's log folder | `reward_screens` (`reward_log.rs`) | TennoScope's folder | Every 10 min (`importScreens`) | Relic runs in `settings.game.relicRuns` |
| TennoScope's runtime files | `tennoscope_status`, `reward_cards` (`companion.rs`, `bridge.rs`) | The runtime folder | Status every 15 s (3 s on the setup page); cards every 0.8 s, 5 s while no game runs unless the game's log says the reward screen is open (`core/cardsPoll.ts`) | `tennoscopeStore`, `screenCards` (and `cardsTrouble`: no private folder, or a card file that stays unreadable) |
| World state | `worldstate` (`lib.rs`, `fissures.rs`) | Cache folder `worldstate.json` (`saved_write`) | Every 5 min (`refreshLive`), looked at every 30 s, so a read missed asleep comes within 30 s of waking | `live` |
| Drop tables, recipes | `relic_data`, `recipe_data` (`relicdata.rs`, `recipes.rs`) | Config folder; fresh for 12 h and 7 days | Page asks every 3 h; Rust decides whether to fetch | `relicTables`, `recipes` |
| warframe.market | `market_*` commands (`market.rs`), sockets (`presence.rs`, `feed.rs`) | Token in the keyring or `market-token`; items in the cache folder (1 day) | Listings every 30 s (120 s hidden, backoff to 10 min), repricing per the player's timer | `mkt` in `marketStore.svelte.ts` |
| Bundled data | `import` or `fetch("/data/...")` (`core/wikiData.ts`) | In the build | Once | The files' own types |
| The player's settings | `load_settings`, `save_settings` (`settings.rs`) | `settings.json` in the config folder | Loaded once; saved 300 ms after a change; a save still being written as MyOrbiter quits, reloads or updates is waited for: by the page (`flushSettings` in `backend.ts`; the window's X gives it 2 s), then up to 2 s more by the app as it exits (`close_down` in `lib.rs`) | `settings` in `App.svelte` |

### 2.1 From the game to a page

```mermaid
flowchart LR
  game["Warframe"] -->|"memory or screen"| ts["TennoScope"]
  game -->|"EE.log"| follower["LogFollower"]
  ts --> folder["its data folder"]
  ts --> tslog["its log folder"]
  ts --> runtime["runtime folder: status, reward screen"]
  folder -->|"read-only"| cmds["lib.rs commands"]
  follower --> cmds
  tslog --> cmds
  runtime --> cmds
  net["world state, drop tables, recipes"] --> cmds
  cmds -->|"invoke"| backend["backend.ts"]
  backend --> shell["App.svelte"]
  backend --> tsstore["tennoscopeStore"]
```

Rests on: `crates/myorbiter-data/src/lib.rs`, `ee_log.rs`, `reward_log.rs`; `src-tauri/src/lib.rs`
(`generate_handler!`), `companion.rs`, `bridge.rs`, `fissures.rs`, `relicdata.rs`, `recipes.rs`
(the three share `tablecache.rs`: the clock, the rule for when a saved table still holds, and the
fetch); `src/lib/backend.ts`; `src/lib/core/live.ts` (a world-state read merged over the last,
pruned, restored); `src/App.svelte` (`reloadNow`, `pollMissionNow`, `refreshLive`);
`src/lib/tennoscopeStore.svelte.ts`. The collection comes in two parts: the inventory and prices on
every reload, the catalogs only when `catalog_rev` changes (`Collection` and `Catalogs` in the data
crate; `loadBundle` in `backend.ts`).

### 2.2 From the page to warframe.market, and back

```mermaid
flowchart LR
  page["pages, App.svelte"] --> mkt["marketStore: mkt"]
  mkt --> guard["core/listGuard, drift, approved"]
  guard -->|"allowed"| api["backend.ts: market"]
  api -->|"invoke market_*"| client["market.rs: Client"]
  client --> gate["one gate: MIN_GAP, SLOW_GAP, budgets"]
  gate --> wfm["api.warframe.market"]
  wfm -->|"orders, books, items"| client
  client --> api
  api --> mkt
  sock["presence.rs, feed.rs"] -->|"wss"| wfmws["ws.warframe.market"]
  sock -->|"market-order events"| api
  trade["a trade in EE.log"] --> mark["core/trades: markTrades, called by App.svelte"]
  mark --> mkt
  mkt -->|"sold: market_close"| api
  trade --> rsold["core/rivenSold: a riven given, called by App.svelte"]
  rsold -->|"rivenStore.closeIfStill: market_close_auction"| api
```

Rests on: `src/lib/marketStore.svelte.ts` (`allowed`, `guardContext`, `sold`), `core/listGuard.ts`,
`core/drift.ts`, `core/approved.ts`, `core/market.ts`, `core/trades.ts`; `src/lib/backend.ts`
(`market`, `presence`, `onMarketOrder`, which reaches `mkt.feedOrder` through `App.svelte`);
`src-tauri/src/market.rs`, `presence.rs`, `feed.rs`. Reads and writes share
one gate in `market.rs`; the sockets use `market::socket_request` and `presence::connect`. A trade
that the game log shows marks its listing sold and logs the sale (`autoTrades`, off unless the
player turns it on); one from before this run first read the log, or from while it wasn't signed in,
is logged and its listing left (`before` in `tradesToMark`); a riven given in one is looked at on its own (`core/rivenSold.ts`, in
`App.svelte`): its auction is closed through `rivenStore.closeIfStill` when sure (never for a trade
from before that first read or that sign-in, `rivenRecent`), and otherwise the player is told (`ui/RivenSoldBand.svelte` on Orders and Rivens). A trade's sale is logged with
its marking pending (`unmarked.pending`) before the close goes, and given what the close did once
warframe.market answers: marked, still listed when it was refused or not sent, or unclear when no
answer says (`soldFailure`), with the listing's copies as it went; a pending one left by a quit is
told at the next start and becomes unclear (`pendingAtStart`). "Yes, that sale" on an unclear one
waits for the next read of the listings and sends only the copies its fall doesn't account for
(`unclearWent`, `markTradeSale` in `core/soldMarks.ts`); its own send is recorded as unclear before
it goes, until a clear answer (`sendingFor`, `answeredFor`), so a quit before the answer never has
it sent again unread, and sends nothing on a listing other than the one it may have gone to; the
question on Orders turns Yes off, and says why, whenever it would send nothing (`tradeSaleAsk`). A trade's platinum is shared out in whole
platinum that adds up to what was received (`shareOut`, `linePriced`). A Sold clicked on Orders waits
4 s with Undo (`soldWait.svelte.ts`); quitting, the window's X, Reload the window and Update and
restart send a waiting one first and wait a moment for warframe.market's answer (`beforeLeaving`
and `beforeUpdating` in `backend.ts`; a Sold or Undo removal clicked while leaving is made at once,
`madeWhileLeaving`), and a send still unanswered when the window goes, or failed while it goes or while
an update is on its way, its download included (`windowGoing`), leaves a record in the settings (`core/soldOut.ts`) that the next start tells in words that say
no more than is known (`soldFailure`), with when it was sent, sending nothing again. A Sold still
inside its wait is kept in the settings too (`soldWaiting`), saved just after the click and gone
when it is undone or handed to the send; the send's record is then saved (or tried for at most
500 ms) before the request goes, and the copies are counted after that save (`sendRecorded` in
`soldWait.svelte.ts`, `copiesLeftToSend` in `core/soldMarks.ts`, which takes off the more of the
copies the trades' sales say they marked since the click, `tradesMarked`, and the listing's fall
since then: nothing left by then, a listing gone or as many copies marked by a trade as were
clicked, sends nothing and says nothing, its record taken away and saved at once; Try again counts
the copies again as it is pressed and sends at once, unless a trade read since the click may be that
sale, when it sends nothing and asks what a first click asks, `askSince` in `Orders.svelte`; and
"That sale" sends at once). A Sold whose wait ends in that question is not sent either: it stays in
`soldWaiting`, as `asked`, until it is answered, put away or its listing is gone (`closeAsk`), so the
next start tells it. Each listing has its own question (`askSold`), which a Sold on another row leaves
open; asked again on the same row, the new one keeps the tie to that record. With the focus
on none of its answers, Esc closes the last one opened, only when that one asks about a trade's sale
not marked sold, and only while Orders is on screen with no dialog open (`escAsk`). When the platform
changed in the wait, the question is drawn once the listing is shown again; Try again, pressed after
such a change, is sent without asking. As for a Sold still inside its wait,
a stop that runs no leaving (a crash, a kill, the machine going down) leaves it, and the next start
tells it, sending nothing: not sent if MyOrbiter closed then, maybe sent if every later save failed,
which the file can't tell apart (`soldWaitingNotice`). Update and restart makes what waits at the click before the
install begins, on every system, and what was clicked since before the restart; a Sold clicked
during the download is not made when the Windows installer closes MyOrbiter first, in the last
seconds, and is told at the next start the same way. When the update stops and the window stays
(no longer on offer, the save before the install, the install or the restart failed: `stayed`), a
failure kept is let go, its row showing it; so is one for a listing a later Sold of at least as
many copies marked sold, and one its row moves on from (Try again, Log n sold, Dismiss:
`soldSettled`). Any other sale since lets go of nothing, as which copies it was can't be known, so the
notice says only what is known of the Sold itself (that it failed or may have gone through, and
logged no sale itself) and starts by sending the player to Sales and the listing, as the pop-up
and the bell's list show only its first four lines. A listing's Solds are told in one notice that names each (`soldToTell`). A quit that joins a leaving still held by a save counts as leaving again.
A row's own actions (Save, Shown, Remove, Sold) run one at a time per row (`rowWork.svelte.ts`):
one pressed while the row works, or while a Sold waits out its Undo on it, is refused and changes
nothing (a Sold answer is the exception on a row whose Sold waits: it replaces the waiting count and
restarts the wait, never adds to it), so the row's words and its Try again are those of the action that ran. Save, Shown and "List n
instead" judge the listing as it is when they send, Try again included (`rowNow` in
`Orders.svelte`): a quantity typed for another count is dropped for good, and a raise goes through the rules
and questions of a first press; an "anyway" counts for one send, and only for the quantity and price
it was given for. After one that may have gone through (its answer lost, or the read
after it failed), the listings are read before anything more is sent from that row, and nothing is
sent when that read fails (`listingNow` in `marketStore.svelte.ts`). A Sold whose wait
ends while its row still works on an action started before the click would be sent once that action
is over (the row hook of `SoldWaits`), its waiting record kept until then; this is a safeguard the
page cannot reach today: a Sold isn't taken on a row that is working, and a row waiting out its Undo
takes no other action. A failed Sold's row says what is known (`soldFailure`): after an unclear
end, the row and its Try again are held (`doubt` in `rowWork.svelte.ts`) until a read of the
listings kept after the failure is in, of the account and platform the Sold went out on
(`readAnswers`; `sold` in the store counts putting the copies back as a change on the spot, so a
read that left before it is dropped), and Remove all my listings waits too (`anyChecking`); then
Try again sends what is still owed (or asks first, as above), or, with the copies gone and no trade to explain it
(`soldChecked`), the row offers to log the sale without sending, and says copies taken off
another way would look the same.

A warframe.market error reaches the page as text only (`MarketError`'s words in `market.rs`, sent on
by `blocking` in `lib.rs`), and the page acts on their words, so those words are a contract between
the two sides. Every pattern that reads them is in `core/marketErrors.ts`, and
`tests/marketErrorWords.test.ts` reads `market.rs` and fails when one no longer matches the message
it is for: "Not signed in" and "refused the sign-in" (`isAuthError` in `marketStore.svelte.ts`),
"asked us to wait until" (`core/marketWait.ts`, read in `backend.ts`'s `invoke`; and "asked us to
wait" in `App.svelte`, where automatic +rep stops its run, and in `tabs/Rivens.svelte`), the words
of a failed +rep (`repFailureWords`), and every variant's opening words in `core/soldOut.ts`
(`soldFailure` and the words of a Sold whose send was cut off, including "is unreachable" and
"answered with something MyOrbiter couldn't read"); the buy form's post reads `soldFailure` too
(`placeBuy` in `marketStore.svelte.ts`): a refusal is told as not posted, and a post that got no
answer stays not known, sending no buy order, until the next routine read of the orders settles it. Every place that takes a leading "Error:" off an
error's words, for the player or the log, does it with `errorText` (`core/errorText.ts`), which
changes nothing else; `tests/errorText.test.ts` holds that no place writes its own.

### 2.3 Inside the window: settings, model, pages

```mermaid
flowchart LR
  load["loadSettings"] --> settings["settings: $state in App.svelte"]
  bundle["bundle"] --> build["buildModel (core/model.ts)"]
  live["live, relicTables, recipes"] --> build
  names["market list: names of mods and arcanes by path (marketNamesOf)"] --> build
  settings --> build
  build --> model["model"]
  model --> shown["shownModel, then bgModel"]
  shown --> modelfor["modelFor(id)"]
  modelfor --> pages["pages: model prop"]
  pages --> rows["core rows, whileShown"]
  settings --> persist["persistSettings effects"]
  persist -->|"300 ms debounce"| save["save_settings: page token and rev"]
  save --> file["settings.json, 0600, atomic"]
```

Rests on: `src/App.svelte` (`built`, `shownModel`, `bgModel`, `drawn`, `modelFor`, `lazyPages`),
`src/lib/core/model.ts`, `core/memo.ts`, `src/lib/pane.svelte.ts`, `src/lib/progress.svelte.ts`,
`src/lib/persist.svelte.ts`, `src/lib/backend.ts` (`HEAVY_SETTINGS`, `saveSettings`),
`src-tauri/src/settings.rs` (`SaveGate`, `save_settings`). A new model reaches the shown page in one
task, the notifications and bookkeeping (`bgModel`) in the next. Each long log in `HEAVY_SETTINGS`
is serialized by its own effect (`persistSettings`); hidden pages keep the model they were drawn
with (`drawn`) and catch up when idle (`catchUpHidden`).

### 2.4 The reward screen

```mermaid
flowchart LR
  ts["TennoScope reads the cards"] --> cards["tennoscope-reward-screen.json"]
  cards --> read["reward_cards"]
  read --> poll["pollCardsNow in App.svelte"]
  poll --> score["core/pick.ts: scoreCards"]
  score --> write["write_reward_pick"]
  write --> pick["orbiter-reward-pick.json"]
  pick --> overlay["TennoScope's overlay"]
```

Rests on: `src-tauri/src/bridge.rs` (`CARDS_FILE`, `PICK_FILE`), `src/lib/core/pick.ts`,
`core/cardsPoll.ts`, `src/App.svelte`. The "Take …" pop-up goes once per screen
(`core/rewardNotice.ts`), what the page shows without a reading is `core/rewardPage.ts`, and a failed write of the pick is tried again by `core/writeRetry.ts`. The overlay's
settings and a riven cycle go out the same way (`write_overlay_prefs`, `write_riven_cycle`).

## 3. The data model

```mermaid
erDiagram
  BUNDLE ||--o{ INVENTORY_ROW : inventory
  BUNDLE ||--o{ CATALOG_ITEM : catalog
  BUNDLE ||--o{ RELIC_ENTRY : relics
  CATALOG_ITEM ||--o{ COMPONENT : parts
  RELIC_ENTRY ||--o{ RELIC_REWARD : rewards
  MODEL }o--|| BUNDLE : built_from
  MODEL }o--|| LIVE : reads
  MODEL ||--o{ PRIME_PART : partsByParent
  MODEL ||--o{ GEAR_COPY : gear
  SETTINGS ||--|| MARKET_SETTINGS : market
  SETTINGS ||--|| GAME_STATE : game
  SETTINGS ||--o{ BUILD : builds
  MARKET_SETTINGS ||--o{ SALE : sales
  MARKET_SETTINGS ||--o{ TRADE_LOG_ENTRY : trades
  MARKET_SETTINGS ||--o{ APPROVAL : approvedFor
  MARKET_SETTINGS ||--o{ APPROVAL : approvedGone
  APPROVAL }o--o| MY_ORDER : orderId
  GAME_STATE ||--o{ VALUE_POINT : valueHistory
  GAME_STATE ||--o{ RELIC_RUN : relicRuns
  MARKET_ITEM ||--o{ MY_ORDER : itemId
  TRADE_LOG_ENTRY |o--o{ SALE : tradeKey
  MISSION_STATE ||--o{ TRADE : trades
  MISSION_STATE ||--o{ MISSION_ENTRY : history
  TRADE ||--o| TRADE_LOG_ENTRY : becomes
```

| Thing | Defined in | What it is |
| --- | --- | --- |
| `InventoryRow`, `CatalogItem`, `Component`, `RelicEntry`, `RelicReward`, `Bundle`, `PriceFile` | `src/lib/core/types.ts`; Rust twin `InventoryRow`, `Bundle`, `Collection`, `Catalogs` in `crates/myorbiter-data/src/lib.rs` | What TennoScope keeps: what is held, the item list, the relic list, daily prices |
| `Model`, `PrimePart`, `RelicGroup` | `src/lib/core/model.ts` (`buildModel`) | The collection: the bundle, the world state, recipes and gear joined and indexed, with warframe.market's names for mods and arcanes the catalog doesn't list yet, and the mods the saved builds use (`core/builds/uses.ts`: the copies kept from sale for them); pages read it |
| `Live`, `Fissure` and the other world-state shapes | `src/lib/core/types.ts` (`Live`) | Fissures, Baro, Varzia, cycles, sorties, invasions |
| `GearCopy` | `src/lib/core/notNeeded.ts` | One copy of a warframe, weapon or companion with its Forma and shards, from a patched TennoScope |
| `Settings`, `MarketSettings`, `GameState` (and `RelicRun`, `core/relicRuns.ts`) | `src/lib/backend.ts` | What the player chose, plus what MyOrbiter keeps of the account: the sales log, trade log, value history, relic runs, notified keys |
| `Sale`, `TradeLogEntry`, `ValuePoint` | `src/lib/backend.ts` | A sale of the player's; a trade the game log showed (`key` is `tradeKey`, `core/trades.ts`); one point of inventory value |
| `MarketItem`, `MyOrder` | `src/lib/core/market.ts` | warframe.market's item and one of the player's listings. A listing is told from the next by `listingKey`, the key of `floors`, `paused`, `approved` and `changes` |
| `ApprovedFor`, `Approval`, `ApprovedGone` | `src/lib/core/approved.ts` (`WithApprovedFor`) | Approved prices by listing (warframe.market's order id), kept in `settings.market` beside `approved` as `approvedFor`; `approvedGone` keeps those of listings a read no longer had (an approval there has no current listing), so a listing read again gets its approval back. Not in `MarketSettings`' type: read through `approvedForOf` and `approvedGoneOf` |
| `MissionState`, `Trade`, `MissionEntry` | `src/lib/core/types.ts`; Rust twin in `crates/myorbiter-data/src/ee_log.rs` | The squad's relics and the trades the game log showed |
| `Build` | `src/lib/core/builds/types.ts` | A mod and arcane loadout: pasted, the player's own, or suggested |
| `Riven`, `RivenAuction`, `MyAuction` | `src/lib/core/rivens.ts`, `core/rivenModel.ts` | A riven, its roll, and the market's auctions for it |
| `Walkthrough`, `HelpPage`, `Shot` | `src/lib/help/types.ts` | A help walkthrough, its pages and how its picture is taken |

## 4. Patterns a change follows

### Where logic goes, and how it is tested

A rule is a pure function in `src/lib/core/`, taking the model and settings as arguments, and a test
in `tests/` calls it with a built model. Example: `src/lib/core/listGuard.ts` (`guardListing`) with
`tests/listGuard.test.ts`. The store or page only calls it and acts on the answer. Tests run with
`tsx --test tests/*.test.ts` (`npm test`), which also runs the website's offline check
(`scripts/site.mjs`). Fixtures are made up (`tests/fixtures/`). Rust logic is tested inside its file
(`#[cfg(test)] mod tests`), against local servers (`test_http` in `src-tauri/src/lib.rs`). Some
tests read source to hold a rule across files, for example `tests/links.test.ts` and
`tests/settingsToken.test.ts`.

### How state is held

Anything the player chose is a field of `Settings` (`src/lib/backend.ts`), owned by `App.svelte`
and passed to pages as props (`bind:` where a page edits it); `persistSettings` saves it. State that
more than one page shares and that is not a setting is a store, a class or object in a
`*.svelte.ts` file. Example: `src/lib/marketStore.svelte.ts` (`mkt`). A store may also write
settings it is handed: `App.svelte` sets `mkt.rules` to `settings.market`, and the market store
writes `approved`, `approvedFor`, `approvedGone`, `changes`, `hideUnder.hidden` (Orders' Hide
under a price, `core/hideUnder.ts`), `lastCheck`, `platform` and `relicPrices` there, which `persistSettings` then saves like any change. In the same way,
`lastCopyHiding.ts` writes `lastCopy.hidden` in the `settings.market.lastCopy` that `App.svelte`
hands it, each listing with the account and platform it was hidden on. Both rules can hold one listing hidden at once: the store's `setShown` takes the rule
asking (`HideHolder`), joins a listing the other rule hid without a request, and lets go instead
of showing one the other rule still holds. A store test imports
`tests/support/runes.ts` first and replaces members of the `market` object to fake the backend
(`tests/stores.test.ts`). A new long log goes in `HEAVY_SETTINGS`.

### How a page says why it is empty

A page built on the inventory has nothing true to show until TennoScope has read one (and none at
all without item data). It says why, and offers one next step, from one rule:
`emptyWhy(page, state)` in `src/lib/core/emptyWhy.ts`.

- `page` is an `EmptyPage` (`mastery`, `foundry`, `wishlist`, `arcanes`, `parts`, `mods`, `sets`,
  `spares`, `relics`, `inventory`, `planner`); `EMPTY_LEAD` holds each page's first half.
- `state` is a `ReadState` of plain values: `nothingRead` (`noInventoryRead`), `noItems` (no item
  list), `fullMode` (TennoScope's report, null with none), `without` (`"console"`, `"mac"` or
  null), `failing` (a reader fault the sidebar says, `core/readerFault.ts`) and `starting`
  (MyOrbiter is starting TennoScope and it hasn't reported yet, or the first start's question is
  open).
- The answer is `{ words, step }`, or null once an inventory was read and there is item data.
  `step` is an `EmptyStep`, `"tennoscope"` or `"sync"`, or null where the player can do nothing
  (a console, macOS, or TennoScope still starting); `STEP_LABEL` names its button. Failing reads,
  Full mode off, no report, or an inventory read with no item data give `"tennoscope"`; Full mode
  on with nothing read and nothing failing gives `"sync"`. No report while `starting` says
  TennoScope is starting, with no button, rather than for a moment that it isn't running: the
  app sets it while Start TennoScope with MyOrbiter is on, there is no report and no fault, for
  the first start's question and then `LIMITS.start` + `REPORT_GRACE_MS` from its first look.

The step is only named. `src/lib/nextStep.svelte.ts` (`nextStep`) does it: `App.svelte` hands it
what each step does once (`provide`: `tennoscope` opens the TennoScope panel and nothing more, since
Full mode is turned on there beside its warning; `sync` is the Sync button's read) and keeps its
`fullMode`, `without`, `failing` and `starting` current. A page asks `nextStep.why(page, model)` and draws the answer with
`ui/EmptyNote.svelte` (the words and the one button), either at its top (Mastery, Foundry,
Wishlist, Sell spares) or through the `why` prop of `Browse`, `Table` and
`Showcase`, which draw it in place of their own empty text. A list under a page's note says
`SEE_ABOVE` rather than the reason twice. Held by `tests/emptyWhy.test.ts`. A new step is a new
`EmptyStep` member, its label, and its action in `App.svelte`'s `provide`.

### How a page is added

1. A `PageId` and a `PAGES` entry in `src/lib/pages.ts` (section, icon from `public/game/`, hint).
   Add it to `CONSOLE` there only if it works without reading the game.
2. A component in `src/lib/tabs/` taking `model` and what it needs. Page ids and files differ in
   three places: `market` is `Orders.svelte`, `browse` is `Market.svelte`, `mission` is
   `InMission.svelte`.
3. In `src/App.svelte`: a `once(() => import(...))` loader, a snippet, a `{@render pane("id", snippet)}`
   line, and an entry in `lazyPages` (the idle warm-up; Rivens and Builds have none).
4. A walkthrough in `src/lib/help/` with `app` set to the page and `guide: guideOf(id)`
   (`help/guide.ts`); its main one carries the `does` lines. The Guide's own text is written by hand
   in `src/lib/tabs/Guide.svelte`.
5. `tests/pages.test.ts`, `tests/help.test.ts` and `tests/landing.test.ts` read these lists and
   hold them to their limits (a picture for each page, the help's and landing's shapes).
   Example: `src/lib/tabs/Sales.svelte`, walkthrough in `src/lib/help/trade.ts`.

### How background work is paced

| Work | How it is held back | File |
| --- | --- | --- |
| Page timers | Fixed intervals in one `onMount`, cleared on teardown; failures back off with `backoff(base, failures, cap)` | `src/App.svelte`, `src/lib/core/upkeep.ts` |
| Hidden pages | `whileShown(id, ...)` works rows out only while the page is shown; `catchUp` when idle | `src/lib/pane.svelte.ts` (example `src/lib/tabs/Sets.svelte`) |
| Idle work | `whenIdle` waits for a quiet moment: `requestIdleCallback` where there is one; else (WebKitGTK) a timer, then a shared queue that stops starting jobs once 12 ms have passed since the frame's first job and goes on after the next frame; each waiting job runs in a task of its own, and one job is never cut | `src/lib/pane.svelte.ts`, `core/slices.ts` |
| Long lists | Drawn in slices, the rows in sight first | `src/lib/progress.svelte.ts`, `core/progress.ts` |
| Card lists | Only the rows in and near the window are drawn, a few rows a frame toward it; the rest keep their room, so the scroll bar is the whole list's and a page costs the same at any depth; a list on a hidden page draws its first screenful in idle moments. The window's top card is held where it is on the screen when what's above it changes size, the columns change, or the cards come back into sight (another page, the Table). The card Tab lands on stays drawn; each card says its place in the list (`aria-posinset`, `aria-setsize`). The Table view draws all its rows | `src/lib/ui/Browse.svelte`, `core/cards.ts`, `ui/roving.ts` |
| A sync | `holdBackground` holds the rest until its read is on screen | `src/App.svelte`, `pane.svelte.ts` |
| warframe.market | One gate: `MIN_GAP` 400 ms, `SLOW_GAP` 1.5 s for 90 s after a 429, `Retry-After` honoured, 10 contract requests and 120 writes a minute | `src-tauri/src/market.rs` |
| warframe.market's riven lists | Kept for the run once read; after a failed read no page asks again for a minute, doubling to 10 minutes while the failures go on (`RivenListsWait`; Rivens' Try now skips it); a riven trade's own tries, three a minute apart (`RivenListsTries`) | `src/lib/rivenStore.svelte.ts`, `core/rivenLists.ts` |
| Automatic repricing | Per listing: a dead band, at most one change an hour and six a day; never under `AUTO_FLOOR_SHARE` (0.7) of the approved price | `src/lib/core/drift.ts`, `core/approved.ts` |
| Nox's Frame | `Spacer`, 3 s apart, a 15 min cool-off, a week's cache | `src-tauri/src/noxsframe.rs` |
| Cached reads | Relic tables 12 h, recipes 7 days, market items 1 day; riven auctions a few minutes per search, all dropped on a platform switch (`rivens.platformChanged`, called by `marketStore`), with the list of your own auctions, which a sign-out drops too. Order books, price histories and cheap buys go with a switch as well, and one still being read at it is never kept as the new platform's (`platformTurn` in `marketStore`): a repricing pass, a Sell spares plan or a run of listing changes under way stops there, nothing but a Sold is sent for the listings held until the new platform's are read, and an approval stays with the account and platform its change was sent on. Every change to an order names the platform it was asked on (`on` in `backend.ts` and `market.rs`); a Sold names the one its listing was read on as it was clicked, so it goes there after a switch too (`listingsOf`). A table stamped later than the clock is old (`fresh` in `tablecache.rs`) | `relicdata.rs`, `recipes.rs`, `tablecache.rs`, `market.rs`, `src/lib/rivenStore.svelte.ts` |

### How a host is asked

Rust asks; the one host the window asks itself is the last row below. Every HTTP request MyOrbiter
builds goes through `crate::request(method, url)` in `src-tauri/src/lib.rs`, which sets
`user_agent()` and takes the proxy route, follows no redirect except the one pair in
`REDIRECTS_FOLLOWED`, and reads a JSON body up to `MAX_BODY` (`read_body`). The Rust test
`no_request_is_built_around_the_user_agent` fails a request built any other way. Sockets go through
`market::socket_request` and `presence::connect`. The update check and download are
`tauri-plugin-updater`'s own requests; only the reads that settle or follow the channel (a new
install's first check, and an install following the most stable build reading the more stable
channels: `firstOnly` in `updater.check`) first read the channel's file through `request` with the
updater's User-Agent (`first_read` in `updates.rs`). A new host, request
or upload needs the maintainer's say first (CLAUDE.md) and a line in `docs/privacy.md`.

| Host | Asked by |
| --- | --- |
| `api.warframe.market`, `ws.warframe.market` | `market.rs`, `presence.rs`, `feed.rs` |
| `warframe.market` (item pictures) | `images.rs` |
| `api.warframestat.us` | `lib.rs` (`worldstate`) |
| `api.warframe.com`, `content.warframe.com` | `fissures.rs` |
| `raw.githubusercontent.com` | `fissures.rs`, `relicdata.rs`, `recipes.rs`, `images.rs` |
| `cdn.warframestat.us` | `images.rs` (a redirect to `raw.githubusercontent.com` is followed) |
| `drops.warframestat.us` | `relicdata.rs` |
| `noxsframe.com` | `noxsframe.rs` |
| `github.com`, `gitlab.com` | `updates.rs`, through `tauri-plugin-updater` (check and download; where a download is handed on: `docs/privacy.md`) |
| `discord.com`, `discordapp.com`, `ptb.discord.com`, `canary.discord.com` (only a webhook the player gives) | `lib.rs` (`discord_post`, `discord_webhook`) |
| `www-static.warframe.com` | The window itself: `rivenStore.svelte.ts` fetches it, allowed by `connect-src` in `tauri.conf.json`, held by `tests/links.test.ts` |

`tests/overview.test.ts` holds this table to the code both ways: its hosts are those in the
addresses written in the Rust code outside its tests, in the window's CSP (every directive; today
only `connect-src` names an outside host) and in the updater's endpoints (`tauri.conf.json`).

TennoScope's own hosts are in `docs/privacy.md`. The browser dev mode (not Tauri) also fetches
`api.warframestat.us`, `api.warframe.market` and item pictures from `warframe.market` and
`raw.githubusercontent.com` from the page (`backend.ts`, `imageUrl`); the desktop app never does. Links
the player opens are a separate list: `LINK_SITES` in `src/lib/core/links.ts` and the matching list in
`src-tauri/src/link.rs`, held equal by `tests/links.test.ts`. The window's permissions are event
listening, webview zoom, window state and restart, with no opener or dialog
(`src-tauri/capabilities/default.json`).

### How money and trust code is told apart

Two kinds. Trust boundaries: `.github/CODEOWNERS` lists the paths that need the maintainer's review
(CI, `scripts/`, `tauri.conf.json`, capabilities, `links.ts`, `link.rs`, `updates.rs`, lockfiles), and
CLAUDE.md lists what to ask first. Money: no file lists it; read from headers, it is the code that
decides whether copies go up on warframe.market, at what price, and whether a sale is recorded:

- `core/listGuard.ts`, the last check before a listing, from the inventory as it is now; `core/bulk.ts`
  and `core/sparesRules.ts` (what is spare), with the counts `bulk.ts` decides from, and through it
  the listing guard: `partRows`, `modRows`, `modSpares`, `arcaneRows` and `saveForSets` in
  `core/views.ts`, `spareRows` in `core/spares.ts`, and `core/builds/uses.ts` (the mod copies saved builds use);
  `core/approved.ts`, `core/drift.ts` (repricing limits);
  `core/lastCopy.ts` (hiding listings) and `lastCopyHiding.ts` (its steps: what is hidden and
  shown, in which order, and what is saved); `core/hideUnder.ts` (Orders' Hide under a price: which
  listings one press hides, and which of them the press that shows them again may show);
  `core/trades.ts` (which listing a trade closes; a veiled riven's only by the last inventory read,
  `surelyUnrevealed`; an Ayatan sculpture's never while one with stars is listed,
  and else only for exactly the price asked), `core/sameSale.ts`, `core/tradedName.ts` (the market's
  name for a traded thing), `core/saleTelling.ts` (joins what became of a sale's listing with its
  notification, whichever comes first),
  `core/soldMarks.ts` (marking and logging sales), `core/rankRepair.ts` (a sale's rank filled in
  from the log), `core/repRetry.ts` (when automatic +rep that failed is tried again).
- The store that sends: `marketStore.svelte.ts` (`allowed` before each listing); only it calls
  `market.create`, `update`, `remove` and `close`. Riven auctions are put up and repriced by
  hand only, in `rivenStore.svelte.ts`, with its own check against a second auction of the same
  riven; they do not call `guardListing`. They are closed by hand, or, with `autoTrades` on, after a
  trade the game log shows sold the riven for platinum alone: `core/rivenSold.ts` decides (one
  fitting auction, the same rank, nothing else held that could be it, a recent trade, once per
  trade, recorded before the close) and `rivenStore.closeIfStill` reads the auctions again and
  closes only one still open and still fitting; anything short of that closes nothing and is told.
- `src/App.svelte`, which starts and orders them: marking trades (`markTrades`), the riven close
  (`rivenTradeStep`, `closeIfStill`), automatic +rep (`autoRepOnce`, whose run is `autoRepRun` in
  `core/trades.ts`) and last-copy hiding (`lastCopyHiding.hide` on a whisper, `showDue` on its
  timer).
- `src-tauri/src/market.rs` (the gate, the sign-in); `bridge.rs`, `companion.rs` (shared files, flags).

The pattern: the rule is pure and in `core/`, the store asks it at one point and sends only on yes,
and a refusal is told and logged. A change adds a test beside `tests/listGuard.test.ts`,
`tests/sparesPlan.test.ts` or `tests/repricingGuards.test.ts` showing what it refuses. Tests never
sign in or write to warframe.market.

### How help text and pictures are tied to pages

A walkthrough in `src/lib/help/*.ts` names its page (`app`) and the parts it covers (`covers`:
part id to page). A `<HelpMark part="sales.empty" />` in a page opens the walkthrough that covers
that part (`forPart` in `help/index.ts`). A page's picture is `public/help/<walkthrough id>-<page>.webp`, kept
current by `src/lib/help/pictures.json` (a hash of the picture's definition) and retaken with
`npm run screenshots -- --only help`. Example: `src/lib/help/trade.ts`, `tabs/Sales.svelte`.
`tests/help.test.ts` fails on a `?` with no walkthrough, a covered part with no `?`, and a picture
missing or out of date.

### How demo data stands in for an account

In a browser, `backend.ts` answers its reads from `/dev-*.json` (`inTauri` is false). With
`MYORBITER_DEMO=1` (`npm run dev:demo`) the `demoData()` plugin in `vite.config.ts` serves those
from `demo/`, with every time moved to now. The demo's files are built by `scripts/demo-data.mjs`;
what it holds is in `demo/README.md`. Browser writes to warframe.market are pretended (`devNoop` in
`backend.ts`). The pictures, the sweep and the help check run on it, with
`scripts/picture-cache.mjs` and `scripts/no-world-state.mjs` stopping any outside request. The
demo's files hold no settings: the pictures and the sweep put the demo's saved builds
(`scripts/demo-builds.mjs`) in their own browser's settings. `core/standIn.ts` plays TennoScope in the demo's first-start pictures.

## 5. Where do I look

| To change or find | Look in |
| --- | --- |
| What a page shows; the list of pages, their order and hints | `src/lib/tabs/<page>.svelte` (ids differ for three, section 4), rows in `src/lib/core/views.ts`; `src/lib/pages.ts` |
| A rule for what to sell or keep | `src/lib/core/sparesRules.ts`, `bulk.ts`, `listGuard.ts`; `docs/design/spares-plan.md` |
| What counts as an inventory read that lost most or all of a kind of item | `src/lib/core/readKinds.ts` (`takeRead`, `readDoubt`); `App.svelte` keeps the counts in `settings.game.readCounts` and sets `Model.doubted`, which `heldFor` (`market.ts`), `bulkPlan` and `guardListing` go by |
| A call to Rust, or its browser fallback | `src/lib/backend.ts`, then `generate_handler!` in `src-tauri/src/lib.rs` |
| What is read from TennoScope's folder, and from the game log | `crates/myorbiter-data/src/lib.rs`, `ee_log.rs` |
| Files and flags shared with TennoScope | `src-tauri/src/bridge.rs`, `companion.rs`, `tennoscope/ORBITER.md` |
| warframe.market pacing or sign-in | `src-tauri/src/market.rs` |
| Status on warframe.market, the live feed | `presence.rs`, `feed.rs`, `src/lib/marketStore.svelte.ts` |
| Fissures, Baro, Varzia, and what the game's own file fills in when api.warframestat.us doesn't answer | `fissures.rs`, `lib.rs` (`worldstate`, `fill_from_game`), `core/types.ts` (`Live`); what a new read keeps of the last one, and what a kept read drops at its end: `core/live.ts` (`mergeLive`, `pruneLive`, `restoreLive`, called by `App.svelte`; `backend.ts` re-exports them, and `loadLive` there reads Baro's and Varzia's stock with its `baroOf` and `stockOf`) |
| A modular item's parts, numbers and what it still takes (Modular) | `src/lib/tabs/Modular.svelte`, `core/modularPlan.ts`; the numbers and part tables in `core/recipes.ts`, the families in `core/modular.ts`, the resource totals as in `core/buildPlan.ts` |
| Relic and recipe data; item pictures (the `img://` scheme) | `relicdata.rs`, `recipes.rs`, `core/relicData.ts`, `core/recipes.ts`; `images.rs` |
| Where a setting lives, or a new one | `Settings` in `src/lib/backend.ts`, `persist.svelte.ts` |
| Settings and files on disk | `src-tauri/src/settings.rs` (the settings file), `lib.rs`, `datamove.rs`; `docs/privacy.md` |
| Notifications, the app's own log | `src/lib/notices.ts` (kinds), `src/lib/backend.ts` (`defaultNotify`, `quietOnce`: which start on, and the one-time reset), `src/lib/NoticeChoices.svelte` (Settings, Notifications), `src/lib/NoticesSheet.svelte` (the bell), `src-tauri/src/desktop.rs`, `src-tauri/src/applog.rs` |
| Updates | `src/lib/updates.svelte.ts`, `core/updates.ts`, `src-tauri/src/updates.rs`; the banner, the version and its panel: `UpdateBanner.svelte`, `UpdatesChip.svelte`, `UpdatesPanel.svelte` |
| Opening a link | `src/lib/links.svelte.ts`, `core/links.ts`, `src-tauri/src/link.rs` |
| The website | `site/`, `scripts/site.mjs` (reads `site/`, the root `README.md`, `public/game/` and app source: `Guide.svelte`, `whatsNew.ts`, `FullMode.svelte`, `pages.ts`, `help/index.ts`, `core/links.ts`, `ui/evened.ts`, icons; not `docs/`) |
| Release builds | `.github/workflows/release.yml`, `ci/build.sh`, `docs/releases/README.md` |
| A test for X | `tests/<x>.test.ts`; Rust tests are at the end of each `.rs` file |

## 6. Open: not established from the code

- Which files count as money code. No file lists them; section 4 reads them from headers.
- Which borders hold by test or build file: the request rule, the CSP and capabilities, the links
  lists, the settings token, the data crate's dependencies (`Cargo.toml`). "Only `backend.ts` calls
  Tauri", "`core/` imports no Svelte" and "pages import no other page" hold in the code as read.
- TennoScope's inside: its hosts come from `docs/privacy.md`, its file names from one search of
  `tennoscope/app/src-tauri/src`. Windows and macOS code (`#[cfg(windows)]`, `companion.rs`'s job
  object, `sysinfo`) was read for its borders, not traced.
