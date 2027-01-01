# What MyOrbiter reads and sends

MyOrbiter runs on your PC and has no server or account of its own. No telemetry, analytics or crash
reports are built in. What it does read, what it sends and to whom, and what it keeps on your disk
is all listed below, as the code does it.

The page covers MyOrbiter and the TennoScope that comes with it (`tennoscope/ORBITER.md`), which
MyOrbiter starts in the background on Linux and Windows. Paths are given for Linux, with the Windows
path beside each.

## In short

| What | Where it goes | When |
| --- | --- | --- |
| The game's memory, read only | your login session goes to Digital Extremes, for your inventory; the rest stays on your PC | only in Full mode, which is off until you choose it |
| Pictures of the game's screen (the monitor it's on, its own window, or whole monitors, by system: below), captured and read on your PC | the pictures stay on your PC; the item names on them are priced on warframe.market | in TennoScope's Overlay mode (what the first start's "Not now" picks) and Full mode, during void fissure missions |
| Running programs' names; on Linux, the memory maps of Chromium-based apps while the game is closed | stays on your PC | while TennoScope watches for the game, to find it and its launcher |
| The game's log (`EE.log`) | a trade that sold one of your listings marks it sold on warframe.market (off unless you turn it on); each player you traded with in the last 24 hours, whatever the trade, gets +rep there, a review in your name, unless they aren't on it or already have a review from you (off unless you turn it on, whether or not sales are marked); the names of players you trade with or a private chat opens with in game are looked up there, and appear in your Discord notifications if you set them up; the rest stays on your PC | while MyOrbiter runs, on PC |
| Order books, prices, the live feed of new orders; signed in: your profile, orders, auctions, chats, status and your changes | warframe.market | while MyOrbiter runs (below) |
| Item data, drop tables, world state, pictures | WFCD (`api.warframestat.us`, `drops.warframestat.us`, `cdn.warframestat.us`, `raw.githubusercontent.com`), Digital Extremes, relics.run, warframe.market | at start, on timers, and as pages need them (below) |
| Builds | Nox's Frame | when you open an item or a build on Builds (on unless you turn it off) |
| The notifications you pick | your Discord webhook | only if you set one |
| An update check | github.com, then gitlab.com if GitHub has no answer; an install that follows the most stable build also reads the more stable channels' file on github.com alone, the check right after you turn Follow on included | at start and every 6 hours, on the AppImage and the Windows installer |
| A bug report | github.com: the issue form opens with the app's version and your system in its address; the report itself only if you paste it in and submit | when you press Open on GitHub in Report a bug |

## Full mode: the game's memory

Full mode is off until you choose it: in Settings (TennoScope), on the TennoScope panel, in the
first-run steps, or in TennoScope's own window. One exception: a TennoScope folder kept from an
older TennoScope where Full mode (or its old "risk accepted" setting) was chosen starts in Full
mode, without asking again. The answer given in the first-run steps is kept in MyOrbiter's settings
while TennoScope hasn't taken it (its file was missing, say, until MyOrbiter was installed again),
and passed on once TennoScope runs, at that start or a later one. It is dropped once TennoScope
reports that mode, once you choose another mode in MyOrbiter, or after three requests TennoScope
didn't follow. MyOrbiter can change the mode only once TennoScope runs and reports to it, so a kept
yes can't be taken back in MyOrbiter until then, and TennoScope is asked for Full mode at that first
report. From there, *Not now: overlay only* on the setup page (while that page is up) or, once Full
mode is on, turning it off in Settings (TennoScope) takes it back. With Full mode on:

- **What is read.** TennoScope opens Warframe's process (`Warframe.x64.exe`) for reading and
  searches its memory for your login session: your account id and the session's nonce, in the
  game's own request text or its login data. It reads about 150 MB of the game's writable memory
  first, then samples 64 MB more and, if the pair still isn't there, reads the rest of its readable
  memory. When the samples turned up one pair that isn't confirmed yet, it first reads again, whole,
  the parts of memory that hold that pair, and reads the rest only if that doesn't confirm it.
- **What is sent.** It downloads your inventory from Digital Extremes
  (`mobile.warframe.com/api/inventory.php`), with those two values in the address and nothing else;
  the request names no program (no User-Agent), and redirects elsewhere are refused. The pair isn't
  logged or kept. The inventory gives MyOrbiter your items, mastery, platinum, credits, Endo,
  rivens, imprints, each copy of your gear, the warframes fed to the Helminth and your Foundry.
- **When.** When the game's log says an inventory sync finished; when a new game process appears,
  and when TennoScope starts or Full mode is turned on while the game runs; when you press Sync (in
  MyOrbiter or in TennoScope); and when MyOrbiter asks: by itself in a game session while there
  is no read or the last is older than the session (below), after a trade in the log is marked as a sale, when you
  press the riven overlay key, and when you press Try again on the setup page. At most one read
  every 15 seconds; an ask inside that time is dropped.
  By itself, MyOrbiter asks at most three times a game session each time it runs, and stops once a
  read from that session arrives. The first ask is 90 seconds after the game started, or 20 seconds after its log
  says you signed in, if that is later and already known. The next is 20 seconds after the sign-in
  if the last ask came before it, otherwise five minutes after the first. The third is made only if
  the sign-in came after both others, 20 seconds after it.
- **Nothing is written into the game's memory or folder.** No keys, no clicks, no input of any kind.
  On Linux, memory is opened for reading only: `/proc/<pid>/mem` opened read-only. On Windows it
  reads through `ReadProcessMemory` and `VirtualQueryEx`, with handles that two libraries open. What
  the code shows: MyOrbiter's code doesn't set their access rights itself, and its comments call them
  read access (`PROCESS_VM_READ`). What wasn't audited: the access those libraries actually ask
  Windows for. Nothing in the code writes to the game's memory on either system, and TennoScope
  writes nothing to the game's process at all.
- **The risk.** Digital Extremes publishes no list of allowed or forbidden third-party programs;
  [its forum post](https://forums.warframe.com/topic/1383123/) leaves using them at your own risk.
  Full mode could put your account at risk: that's your call. MyOrbiter never calls it safe.

## Overlay mode: the game's screen

Until a mode is chosen, TennoScope runs in Companion mode and doesn't look at the game at all, but
for one corner: it looks for the game's window to show MyOrbiter's riven cycle over it (below). In
Overlay mode (the first-run "Not now", or Full mode turned off), and in Full mode, it reads the
game's log and captures the game's screen: every 2 seconds during a void fissure mission (from when
the log shows the relics loaded until the reward screen closes, at most 45 minutes), and more often
once the cards show. Nothing is drawn over the inventory or Baro's kiosk, and neither screen is
read.

While the game runs, in Overlay and in Full mode, TennoScope also looks for the game's window, and
not only when it captures: about every 3 seconds for the status it gives MyOrbiter, about every
2.5 seconds more while its own window is showing, when its mode is changed, and at each capture and
each overlay it places. Each look reads the titles of the open windows and takes the largest one
named "Warframe". On Linux, when none is, the look also runs `xwininfo -root -tree` to find the game
inside a Wine virtual desktop: at most every 5 seconds while that finds nothing, and at each look
once it has found the game that way.

The riven cycle's overlay is the corner: in every mode, Companion included, TennoScope checks
MyOrbiter's request for it every 0.7 seconds, and while MyOrbiter asks for it (only with that
overlay on in MyOrbiter, and for at most two minutes per request), TennoScope looks for the game's
window to place it: once when the request comes, then about every 2.8 seconds for as long as the
overlay isn't showing (on Linux it shows only once it knows where the game is: its window found, or where a reward screen was last read). These looks read
the same window titles, and on Linux run `xwininfo` the same way.

What is captured depends on the system:

- **Windows, and Linux on an X11 desktop:** the whole monitor the game's window is on, cut in memory
  to the game's window before anything is read from it. No permission is asked.
- **Linux on a Wayland desktop, with the game under XWayland** (found among the open windows, as
  above): the game's own window, nothing around it. No permission is asked.
- **Linux on a Wayland desktop, with the game a Wayland window of its own:** no program may ask
  where another program's window is, so whole monitors are captured, nothing is cut away, and each
  is read in turn as the game's screen. On desktops that offer wlroots' screen copy, every monitor,
  with no permission asked. On KDE, every monitor with no permission asked, but only for a
  TennoScope that doesn't run from an AppImage, and only if KWin accepts the installed program (one
  it refuses doesn't capture this way, and isn't offered *Allow screen capture* either); the
  TennoScope inside MyOrbiter is an AppImage, so it doesn't capture this way. Otherwise, the monitors you choose (one or more) in the desktop's
  screen-share dialog, which *Allow screen capture* opens (in MyOrbiter's TennoScope panel, or in
  TennoScope's own window) while the game runs and nothing else can capture it; the desktop shows a screen being shared while that capture is open,
  and the permission is kept in `screencast.token` (below).

The captures stay in memory. It reads the cards with Tesseract on your PC: each card's title is cut
out to your temporary folder for Tesseract and deleted once read (if Tesseract fails to run, that
cut-out is left there; a debug build made from source keeps more there).

To find the game and its log on Linux, TennoScope reads every process's name in `/proc` on each pass
of its watch, about ten times a second and about a hundred while a reward screen is open, and the
game's `stat`, `maps`, `exe` link and `environ` (for its Wine prefix). While the
game isn't running, it also reads the `maps` of any process whose name starts with `Cr`
(Chromium-based apps) to tell whether Warframe's launcher is open. On Windows it reads the process
list (names and start times) and the log in `%LOCALAPPDATA%\Warframe`.

## The game's log

MyOrbiter reads Warframe's `EE.log` (read only) every 2 seconds, every 10 while TennoScope says the
game isn't running, and not at all for console players. The first read goes through the log from
the start of the game session; each one after takes only what the game added. On Linux it finds the
log through Steam's library list (`steamapps/libraryfolders.vdf` in Steam's folders, Flatpak
included) under each library's Proton prefix for Warframe, takes only a log your user owns (one
another user on the PC owns is passed over, and MyOrbiter's log says so in a line), and looks again
every minute, whether it found one or not; on Windows
in `%LOCALAPPDATA%\Warframe`; or at a path you set in Settings (a local file named `EE.log`, nothing
else).

From the log MyOrbiter takes:

- the relics the squad brings into a fissure, with their refinement, and the rewards the log says
  were given (yours among them);
- the name and start time of each mission this game session, and the session's clock;
- from private chats, only the name of each player a private chat tab opens with (yours or theirs),
  never what is written;
- from each trade that goes through: the other player's name, the items on both sides (with rank
  and count) and the platinum each way; for the newest 10, also the log's own lines of the trade,
  in memory only, for *Copy recent trades* (Settings, Developer options): they leave the reading
  only with the other player's name written `PLAYER` (on the dialog's lines; when a trade's lines
  lack the line that names the player, every line but the log's own is left out), and only by
  your click, to the clipboard.

The log's first 4 KB (which hold the game's command line, your user name and computer name) stay in
memory to notice a new game session; they're never saved or sent. The log's location goes into
MyOrbiter's own log with your home folder written `~`; your user name stays in it when a folder
outside your home is named after you (`/run/media/<your name>/Games`).

What is kept: every trade (partner, items, platinum) in your trade history, up to 2000; the names of
players a private chat opened with in game, up to 300; and the sale and private chat notifications, with names, in the
notification history and in MyOrbiter's own log. When you're signed in to warframe.market and
marking sales automatically is on (it is off unless you turn it on), a trade from the last 30
minutes that sold one of your listings goes into your sales log, the listing is marked sold on
warframe.market, and TennoScope is asked to read your inventory again. When you're signed in and
*Give +rep by itself after a trade* is on (it is off unless you turn it on), each player you traded
with in the last 24 hours gets +rep, once per player, whatever the trade was (a sale, a purchase, a
swap or a gift), whether marking sales is on or not; a player who isn't on warframe.market, or who
already has a +rep or a negative review from you there, gets none. A +rep is a positive review,
with your +rep message, posted on the other player's warframe.market profile in your name. The
names of players you trade with, and of a player a private chat opens with in game, whoever wrote
first (with that notification on), are looked up on warframe.market to show their reputation.

MyOrbiter reads `EE.cfg` beside the log and keeps only the display mode (`Graphics.WindowMode`): at
start, every 5 minutes, and when you change the log's path (not on console).
`myorbiter-dump --ee-log`, a developer tool built from the source (`crates/myorbiter-data`, not in
the downloads), prints everything MyOrbiter reads from the log.

TennoScope reads the same log, only in Overlay and Full mode and only while the game runs (ten
times a second, a hundred while a reward screen is open): for the inventory sync, the reward screen
(the squad's relics, the screen opening and closing, the rewards, and the squad's account ids,
which nothing uses any more). Its own bug report can
save a copy of the log on this computer, only if you ask for it, in `reports/` in TennoScope's
folder (the five newest reports kept). Only IPv4 addresses, IPv6 addresses written in full and e-mail addresses are removed from that copy; the rest of the log stays in it, IPv6 addresses written short (with `::`), other players'
names, the squad's account ids, your trades and the log's first lines (the game's command line,
your user name and computer name) among them.

## warframe.market

Every request MyOrbiter makes to warframe.market says who it is, with the User-Agent
`MyOrbiter/<version> (+https://github.com/ShezissSnake/myorbiter)`. Its API calls also carry your
platform (`Platform`), `Crossplay: true` and `Language: en`, except the item and riven lists (only
`Language: en`) and signing in with an email and password (none of them).

- **Read without signing in:**
  - the item list, when MyOrbiter starts or a page needs it; the riven lists (weapons and stats),
    when a page needs them (Orders, also drawn in the background shortly after start once you are
    signed in and your inventory is read; Rivens; Builds with a weapon that takes a riven), when a
    riven cycle is shown, and, signed in, when the game's log shows you gave a riven in a trade not
    decided yet while they aren't loaded (whether or not Mark sales sold from the game is on, to
    tell which of your auctions is that riven's; at most three tries for each trade each time
    MyOrbiter runs, the next a minute after one fails); each only if the copy kept is more than a
    day old. After a read of them fails, no page or riven cycle asks again until a wait is over: a
    minute at first, doubling after each failure in a row, to 10 minutes at the most, until a
    read works. That is the least time between two reads, not the time they come at: the next
    read goes when a page next asks after the wait, so it can be later (Try now on Rivens asks
    at once; a trade's tries keep their own pace, above);
  - order books: when you open an item, price or list something, post a buy order, plan Sell spares
    or reprice, or press Find seller on a build's missing mod or arcane; every 10 minutes on PC, once your inventory is read, for cheap buys (up to 20 things
    you're missing, plus one per price alert you set), while the Cheap parts and arcanes
    notification is on (off unless you turn it on), or Home's Cheap buys card is on and the window
    isn't hidden; and, if you turn on automatic checking or repricing, each of your listings' books every 5 minutes or the
    interval you set (over an hour, a pass that stopped part way is tried again an hour later);
  - price history: when you open an item's chart or the buy form, and once a day for each relic you
    hold;
  - riven searches: when you search, every 5 minutes for each riven you watch, when a riven cycle
    is on screen, and, on Orders, every 30 minutes for each weapon you have an auction for;
  - pictures of items WFCD has no picture of (once per size, then kept; a missing one is asked for
    again after a day);
  - the in-game names of players you trade with or a private chat opens with in game (their profile and reputation),
    signed in or not;
  - your closed orders, when you press Import on Sales;
  - warframe.market's live feed of new orders on your platform: one connection, held while there
    is something to watch for (up to 300 things you're after, your price alerts among them) and
    closed once there has been nothing for 10 minutes.
- **Signed in** (your own sign-in: an email and password used once for a token, or a pasted
  token): your profile (at start and after signing in, and every minute or more while
  warframe.market isn't answering); your orders (every 30 seconds, every 2 minutes while the window
  is hidden, backing off to 10 minutes while warframe.market isn't answering, after each
  change, and before the next change to a listing whose last one may not have gone through); your riven auctions (while Orders or Rivens is on screen, at most every 5 minutes, at
  once for another account or platform, a minute after a failed read; before putting one up, if
  the last read is over 30 seconds old; when the game's log shows you gave a riven in a trade,
  whether or not Mark sales sold from the game is on, to see whether one of your auctions is that riven's, and
  again just before closing one; and after each change); your chats (every minute);
  before giving +rep, that player's reviews, to see whether you already gave one; and, if you
  choose a status, a second connection held while MyOrbiter is open, which sends it again every 2
  minutes (about every 4 seconds until warframe.market confirms or refuses it), puts it back if something else
  changes it (at the third such change within 10 minutes, it leaves the status alone for 10
  minutes), and switches "online in game" to online while the game isn't running.
- **Changes** go out when you ask (list, change a price or quantity, hide or show, mark sold,
  remove one listing or all, reprice, post a buy order, apply a Sell spares plan, give +rep, put up,
  reprice or close a riven auction); when a trade in the game's log in the last half hour, made
  while MyOrbiter ran and was signed in to warframe.market, shows you sold a listing, or sold a riven
  whose auction it can tell apart from every other (the same switch: off unless you turn it on in Settings, Trades or on Orders; otherwise you are told, and the
  auction is closed only on your click); to give each player
  you trade with +rep with your message (off unless you turn it on); to hide your last copies when a
  private chat opens in game and show each again after the minutes you set, once an inventory read
  newer than the chat's opening still has the copy (if you turn it on); and with automatic
  repricing (off unless you turn it on; its limits are in Settings, Trades).
- **How often, at most.** API calls go out one at a time, at least 0.4 seconds apart (1.5 seconds
  for a minute and a half after warframe.market says to slow down), which keeps them under 3 a
  second, warframe.market's published limit for listings; warframe.market's pictures keep their
  own 0.4-second spacing. Riven auction requests (searches for a price check, a comparison, a
  riven alert or Search on Rivens; your own auctions; putting one up, changing or closing it)
  also share a budget of 10 a minute, warframe.market's limit for contracts: more wait their turn,
  in order, and Rivens says "Waiting for warframe.market's search limit…" meanwhile.
  At most 120 changes (listings, auctions, +rep) go out in any minute; more wait their turn. A
  status sent on the status connection isn't counted among them. When warframe.market answers
  "too many requests", nothing more goes to it before the time its reply gives (Retry-After, in
  full; a minute when it gives none): a read or change that would wait more than 10 seconds isn't
  sent, and MyOrbiter says "warframe.market asked us to wait until" that time. A read turned away
  is tried again only after that wait, at most twice; a change turned away that way isn't
  sent again by that request. Some features you turned on do try again later. A +rep that failed, for whatever reason, is tried again 15 minutes
  later, while its trade is under 24 hours old (that player's reviews are read first, so one already
  given isn't given twice). A last copy hidden on a whisper that couldn't be shown again is tried
  again after the minutes you set, once an inventory read made since still has the copy.
  Automatic repricing works the prices out anew at each check, and can send a change that failed before once an hour has passed. A new listing that
  warframe.market refuses because a field is missing is sent again with that field, at most twice.

TennoScope talks to warframe.market too, on its own clock (at least a third of a second between
requests), naming itself `TennoScope/<version> (+https://github.com/Deftera186/tennoscope)` on its
web requests; its status connection sends no User-Agent.

- In Overlay and Full mode it reads the top orders (the lowest sell prices) for every reward your
  squad's relics can give, while the mission runs, and for any card still unpriced when the reward
  screen opens; prices are kept 15 minutes. It also reads them for the items you refresh in its own
  window.
- Only with a sign-in made in TennoScope's own window (kept from an earlier run): the item list and
  your orders when it starts and after each change, with no timer; changes to your orders only when
  you press them there; and your status, which it can switch with the game. While MyOrbiter holds
  your status, TennoScope lets go of its own and refuses to change it.

## Item data, world state and pictures

- **WFCD's item catalogue** (`api.warframestat.us/items`, about 70 MB), downloaded by TennoScope:
  once, when it starts watching for the game and has no copy; in Full mode, again at an inventory
  read once its copy is a day old; after a failed download, again an hour later while TennoScope
  keeps running (at once after a restart, and at every inventory read while there is no copy at
  all). This request names no program (no User-Agent).
- **WFCD's relic list** (a fixed version on `raw.githubusercontent.com`, no User-Agent), downloaded
  by TennoScope only if MyOrbiter hasn't given it its relic tables and it has no copy of its own.
- **Prices**: TennoScope downloads the daily price history from `relics.run` when it starts and when
  you choose its mode, unless it already has today's or yesterday's (today's file, then up to 5
  days back: at most 6 requests). The files usually run two days behind, so most starts download
  again (about 4 MB).
- **World state**: `api.warframestat.us` at start, every 5 minutes (a read missed while the
  computer slept goes out when it wakes), and when you press Sync or Try
  again (fissures, events, alerts, cycles, invasions, Baro, Varzia, Darvo, Nightwave, the Sortie,
  Archon Hunt, Archimedeas, Steel Path, the Duviri Circuit, the 1999 calendar, Descendia,
  bounties): one request for all of it. Only when that answer can't be used are its 21 parts asked
  for one by one in that read: not after an answer of "too many requests", and no more once three
  in a row are refused (the rest are left empty). When it doesn't answer, or leaves out fissures, Baro, Varzia, a cycle, the Sortie,
  Archon Hunt or bounties, MyOrbiter reads the game's own world state (`api.warframe.com`, then
  `content.warframe.com`) and WFCD's tables that name its places (four files on
  `raw.githubusercontent.com`, kept a week; a copy that lacks the Sortie's bosses, the bounties'
  names or the other items' names is read again at the next use). Whichever answered, a place or
  mission that comes without a name (new in the game) has the two of those tables that name places
  and missions read again, at most once every 3 hours while a name is missing. Invasions, Darvo, Nightwave, the
  Circuit and events are filled in from the same file then; one of them missing alone is no reason
  to ask for it.
- **Drop tables**: `drops.warframestat.us` is asked whether they changed at start and every 3 hours,
  once the last successful check is 12 hours old (a failed check is tried again 3 hours later); the
  tables and WFCD's relic list (`raw.githubusercontent.com`) are downloaded when they changed. The
  relic list alone is also downloaded at such a check while it lacks a relic the tables drop (or
  none of it was saved), and a saved copy of the tables without the newer parts (the bounties, the
  Sortie) is read again whatever its age.
- **Foundry recipes**: warframe-public-export-plus on `raw.githubusercontent.com`, three files, once
  a week (a failed download is tried again at the next start or 3 hours later).
- **Last week's riven trades** for your platform: `www-static.warframe.com`, when you open Rivens,
  when Orders shows your riven auctions, and when a riven reroll is shown; at most once every 6
  hours while MyOrbiter runs (a failed read is tried again on the next visit). This one is read by
  MyOrbiter's window, so it carries the window's own User-Agent, not MyOrbiter's.
- **Item pictures**: WFCD's (`raw.githubusercontent.com`, then `cdn.warframestat.us`, which may
  send the request on to `raw.githubusercontent.com`; MyOrbiter follows it there and to no other
  host); for items WFCD has no picture of, warframe.market's. MyOrbiter downloads each size once
  and keeps it.
  TennoScope's own window, when you open it, loads WFCD's pictures from `raw.githubusercontent.com`
  itself, with the window's User-Agent, and keeps only what the window caches.

## Builds: Overframe and Nox's Frame

- **Overframe is never contacted.** Its popular-build list ships with MyOrbiter as a file; a build
  link, or the link to an item's own page there, opens overframe.gg in your browser when you click
  it.
- **Nox's Frame** (`noxsframe.com`): an item's top builds, read when you open the item on Builds,
  and a build's page when you open it (on unless you turn it off in Settings; a settings file whose
  value for it is damaged, neither on nor off, reads as off). At most one request
  every 3 seconds; each answer kept a week (Refresh reads it again; a page MyOrbiter can't read
  isn't kept); after a refusal or a browser check, nothing goes out for 15 minutes. These requests say
  `MyOrbiter/<version> (Warframe companion; build lookup; contact via noxsframe Discord)`.

## Discord, only if you set a webhook

If you give MyOrbiter a Discord webhook, the notifications of the kinds ticked under *Send these to
Discord* are posted there. Five are ticked to begin with: Rivens you watch for, Cheap parts and
arcanes, Fissures you watch for, A private chat opens and Something sold; all of them but the
fissures carry other players' names (the seller of a riven or a cheap part, whoever a private chat opened with,
the buyer). A kind is posted only while its switch is on: Cheap parts and arcanes starts off, like
most kinds, so nothing about cheap buys goes to Discord until you turn it on. Posts are text, the same title and text MyOrbiter shows: item names, prices, places, your ducats, other
players' names (buyers, sellers, whoever a private chat opened with, with their reputation) and, if you pick
warframe.market messages, the first 140 characters of each. Posts are cut to 1,900 characters,
@mentions are off, and they're signed "MyOrbiter". Only Discord webhook addresses are accepted
(`discord.com`, `discordapp.com`, `ptb.discord.com`, `canary.discord.com`). When you enter a new
address, or at start for one saved but not yet confirmed, a native dialog asks for a yes; nothing
is posted to an address until then, and after a no, nothing new is asked until MyOrbiter restarts.
At most 20 posts a minute. Test sends a sample post. Without a webhook, nothing goes to Discord.

## Updates

The AppImage and the Windows installer check for a new build at start, every 6 hours (counted from
the last check, so a check missed while the computer slept runs when it wakes), when you press Check
now and when you change the channel. They read the channel's `latest.json` from this
project's releases on github.com and, only if github.com can't be reached or doesn't serve that
channel's manifest, from its package registry on gitlab.com, with the updater's own User-Agent
(`tauri-plugin-updater/<version>`); the address names only the channel it asks (stable, beta or
experimental), with no version, system or id. When the channel you picked has no build yet, the same
check also reads the nearest other channel's `latest.json` (the next one if that one is empty too),
the same way, so MyOrbiter can name a channel that has one; that read switches nothing. A new install (no
settings saved yet) has no channel, and is offered no update, until its first check hears back.
That check reads github.com alone, never gitlab.com: Stable's `latest.json`, Beta's too if Stable
has no build or an older one than yours, and Experimental's only if neither has yours or a newer
one, and starts on the most stable channel whose build is yours or newer (Stable, else Beta, else
Experimental). For each channel it first
reads the file's address once, following no redirect, with the updater's User-Agent; a 404 there
is that channel having no build, and when github.com answers with the file, the updater reads it
there (two reads of github.com, and of the file storage github.com hands the file to). Anything
else (no connection, a time-out, another status) is no answer: nothing is chosen, the next check
asks again, and a less stable channel is never chosen in its place. The same when Experimental too
has no build yours or newer, as when github.com answers 404 for every channel. A channel you pick
meanwhile stays, and its updates are looked for at once. That first read goes the way MyOrbiter's
own requests go about a proxy (below), not the updater's way: behind a proxy MyOrbiter can't use,
it isn't made at all (Settings says why), and such an install has a channel only once you pick
one. A local build
starts on Stable and a copy that doesn't check on Experimental, without reading anything for it;
a local build given a version other than 0.1.0 reads the channels' files as a published build does.
A channel settled so follows the most stable build: each later check first reads the more stable
channels' `latest.json` (Stable's, and Beta's too for an install on Experimental, most stable
first, stopping at the first whose build is yours or newer), from github.com alone and the same way
as that first check, and moves to that channel: the file just read answers the check, and its own
channel's file is not read at all. Only when none of them has your build or a newer one (or a read
of one gets no answer) does the check go on to read its own channel's `latest.json` as before. So a
check that moves reads one or two files of github.com, each read as that first check reads it,
and nothing of gitlab.com; one that stays reads those and then its own channel's. It never moves by itself to a less stable channel or to an older build,
nor while an update downloads; a read of a more stable channel that gets no answer moves nothing,
and the check goes on with its own channel's file as before (gitlab.com too, if github.com doesn't
answer). An install on Stable, and one whose
channel was picked, reads nothing more than before. A channel you pick never moves by itself. Follow
the most stable build (in the panel the version at the top of the sidebar opens, and in Settings,
Updates) turns following back on: a check at once reads what any following check reads, the more
stable channels' files and, unless it moves to one of them, then its own channel's, and moves to the most stable whose build is
yours or newer; to follow, it reads no less stable channel and never moves to one. On a channel
with no build, that check also reads the nearest other channel's file for the offer to switch, as
above, and Follow alone leaves the install where it is; after Switch to, following moves it to a
more stable channel once one has your build or a newer one. Turned on while an update downloads,
Follow waits for the first check after it. Switch to, offered when your channel has no build, changes the channel and nothing
else: an install that follows still follows, and one picked by hand stays picked.
An install that has saved settings from before this keeps its channel, as one picked: it never
moves by itself. One whose settings file turns out damaged, and
is moved aside (below), can't read the channel saved in it, so it starts as a new install does: no
channel until its first check hears back, then the most stable one with its build or a newer one.
So does a start that can't read the settings file at all, with the same reads; it saves nothing
over that file, so the channel it settles on, or one you pick then, lasts only until MyOrbiter
restarts and reads the file again, and each start that still can't read it asks again the same way.
An update downloads only when you click, from where
that `latest.json` points, and only if that is one of this project's own addresses for the version
on offer and your system: a `build-<n>` release of this project on github.com, which hands the
download to GitHub's file storage (`release-assets.githubusercontent.com` or
`objects.githubusercontent.com`), or that version's folder in this project's package registry on
gitlab.com, which may hand it to a file storage of its choosing that wasn't audited. A `latest.json`
that points anywhere else is refused, and nothing is downloaded. Other installs
(.deb and .rpm, a build run straight from its folder, a development build) don't check.
TennoScope's own updater is switched off in this build: it never asks GitHub for a new version, and
MyOrbiter's update brings the next TennoScope.

On Windows, the installer downloads Microsoft's WebView2 installer if WebView2 is missing (Tauri's
usual setting, which the configuration doesn't change; the hosts that download uses weren't
audited).

## Reporting a bug

MyOrbiter itself sends nothing. Report a bug shows you the report first; *Open on GitHub* then puts
it on the clipboard and opens the repository's issue form on github.com in your browser. The page's
address carries only `template=bug_report.yml` and the app's version and your system, in the
form's one-line Build and system field (`build=MyOrbiter <version> on <system> <architecture>`),
nothing of what you wrote or of the log, for you to
paste the report into, give it a title and submit; your browser may keep that address in its
history. *Copy report* only puts it on the clipboard.
Either way the report stays on the clipboard, and in its history if your system keeps one. What
github.com's page does with what you type or paste there before you press Submit new issue (drafts
it may keep, for one) is github.com's and wasn't audited. Technical details are
included unless you untick them, and you can read them in full first: the version, commit and build
date, channel, system and architecture, the page open, TennoScope's state, whether Full mode is on,
and the last 50 lines of MyOrbiter's log, with sign-ins, e-mail and IP addresses, account ids,
players' names (those MyOrbiter knows, the sellers in the notifications it keeps among them, and others
by the shape of the lines that name them) and, once MyOrbiter has seen it, your user name on this computer (below) hidden.
Paths are cleaned by their shape: the folder names in the paths of the
shapes MyOrbiter recognises are hidden, wherever they point (`/mnt/[drive]/[folder]/Warframe/EE.log`).
Those shapes are `/a/b`, `\a\b`, `~/a`, `~name/a`, `$HOME/a` and `%USERPROFILE%\a` (any variable),
`D:\a` and `D:/a`, `\\?\D:\a`, a network share (`\\computer\share`, `\\?\UNC\computer\share`,
`//computer/share`, `smb://computer/share`, `file://computer/share`) and `file:///` addresses, with
either slash, bare or in quotes. A user name becomes `[user]`, a drive's label `[drive]`, a
computer's name `[host]`, Steam's account number `[id]`, any other folder `[folder]`; the file's
name, the root (`/`, `D:`, `~`, a variable) and the folders the system, Steam, Proton, the game and
MyOrbiter make stay. A folder or user name with spaces in it is hidden whole when a slash follows
it, except under a bare `drive_c\users` (below) or after a `: `, `{` or backtick inside it
(`/srv/Name: Other/x` becomes `/srv/[folder]: Other/x`). A last name that is hidden, with spaces or
not, takes the words after it with it, unless it is a folder name whose first word is one of those
kept folders, a number or a file's name: up to the end of the sentence (`. `, `, `, `; ` and ` (`
included), a mark such as `:`, `>` or `|`, or the next path, except after a user name under
`C:\Users\` written with backslashes (below), and except that a `. `, `, ` or `; ` straight after a
one-word user name under a home folder does not end it, as the home rule keeps the mark in the name
(`/home/name, has 30p` becomes `/home/[user]`). So a word too many may be hidden, prices and
amounts included (`/home/name has 30p` becomes `/home/[user]`), and none of those words is kept as
the file's name. A later slash on the line takes the words before it as folder names, a file's
name and a price among them (`couldn't read D:\Games\Warframe\EE.log, retrying 1/3` becomes
`couldn't read D:\Games\Warframe\[folder]/3`), and a price written like `~name/a` is read as one
(`costs ~50p/each` becomes `costs ~[user]/[folder]`). The marks, shapes and cases this page names are examples, not whole lists: another
mark inside a name can leave the words after it as written, or a name can take more words with it
than named here. Left as written: the words after a sure end or a mark inside such a last name, such
as `. `, `, `, `; `, ` (`, `: `, `{`, a backtick, `"`, `?`, `*`, `}`, `)`, a lone `~`, `/` or `\`
after a space, or `(`, `,` or `;` with no space before it (`D:\Games\Name A. Other` becomes
`D:\Games\[folder]. Other`, `D:\Games\Name, Other` becomes `D:\Games\[folder], Other`,
`D:\Games\Name(Old) Other` becomes `D:\Games\[folder](Old) Other`, `/home/Name A. Other` becomes
`/home/[user]. Other`), in most shapes: not under `C:\Users\` with backslashes (except after `: `),
not in quotes, not with a slash after the name (except after `: `, `{` or a backtick), and not for a
`. `, `, ` or `; ` straight after a one-word user name under a home folder, where those words, and a
price among them, are hidden; after a user name under `C:\Users\` (or `C:\Documents and Settings\`,
or `file:///C:\Users\`) written with backslashes and with no backslash after it, the words up to the
next `:`, slash or quote go with it, the next path's drive letter included, so that path's last
folder name stays when it has only one (`C:\Users\Name to E:\Other` becomes
`C:\Users\[user]:\Other`); a last folder name whose first word is a kept folder, a number or a
file's name, with no slash after it (`D:\Games\Dev Name`, `~/Steam Name`, `D:\Games\2024 Name`),
as it can't be told from a kept folder followed by other words; the words after the first of a user
name under a `drive_c\users` that is not inside a longer path, which is a relative path, with or
without a slash after it (`drive_c/users/Name Other` becomes `drive_c/users/[user] Other`,
`drive_c/users/Name Other/x` becomes `drive_c/users/[user] Other/x`, `drive_c/users/O'Name` becomes
`drive_c/users/[user]'Name`); a name with an apostrophe in a path in single quotes
(`'D:\a\O'Name'`), where the apostrophe reads as the closing quote; a path after a quote that never
closes, whose last name runs to the end of the line and is kept when it ends in a file's name
(`"/mnt/Name see EE.log`); `~` with a name that has spaces in it (`~Name Other/x`); the folder
names of a path glued to a `,`, `;`, `=` or bracket after a last name with spaces, which that name
takes up to the path's drive letter (`/home/Name Other,D:\Folder\Name` becomes
`/home/[user]:\Folder\Name`); after a warframe.market profile address's player name
(`/profile/`, `/chat/with/`, `/orders/user/` and the like), a `file:///` path glued to the name,
which is read with it (`https://warframe.market/profile/Name,file:///srv/Folder/x` becomes
`https://warframe.market/profile/[player]///srv/Folder/x`), and a path glued to a second name after it, or to the name
by `=` or `[` (`/profile/Name, Other,D:/Folder/x` becomes `/[folder]/[player]:/Folder/x`); in
such an address (a profile, user, orders, review or chat address), a word written as a variable
before a slash and glued by a mark to the player's name, which is kept as a variable, whatever the
word, though it may be part of the name
(`https://warframe.market/profile/Name,$Word/x` becomes
`https://warframe.market/profile/[player],$Word/[folder]`); and
`//computer/share` straight after `://`, which reads as an address. Where the name such a gap
leaves is your user name, MyOrbiter has seen it and it is no everyday word (below), it is hidden all
the same.
Encoded slashes count only as `%2F` at the start of a path (`%2Fa%2Fb`) and as `%2F` or `%5C` after
a drive letter: an encoded share, `~`, variable or whole address (`%5C%5Ccomputer`, `~%2Fa`,
`file%3A%2F%2F…`) passes as written. Also left as written: a lone `/word` or `\word`, `D:word`, a
relative path (`./a/b`), `~name` with nothing after it, a path broken over two lines, and an address's path (`/v2/…`, `/api/…`,
after `GET` and the like). A path of an unusual shape can pass, which is why the report is shown to
you in full before anything is sent: read it first. The prices of listings and sales are kept,
except those that go with a hidden name or are read as part of a path, as above: they are public on warframe.market and help
find a repricing fault.

Your user name on this computer is hidden as a known name, as `[user]` (the path rule's own mark),
wherever it stands as a word, in what you wrote too: in any case, outside paths, in paths of the
gaps above and in encoded ones (`%2F…`), as a path's `~name` or variable, whose folder names are
hidden as they are when the name isn't known (`~name/a` becomes `~[user]/[folder]`, `$Name/a`
becomes `$[user]/[folder]`), and with spaces in it (whole, with any spaces or `%20`
between its words, and each of its words on its own, but an everyday one, below). MyOrbiter knows
it as your home folder's name, which is your user name on a usual setup, and learns it without
asking your system anything new: from
the paths it already holds as the report opens, the game log's file and TennoScope's folder, as
saved in Settings or as found (the folder after `/home`, `/var/home`, `/Users`, `C:\Users`,
`C:\Documents and Settings`, Wine's `Z:\home`, a Wine prefix's `drive_c\users` but not Proton's
`steamuser`, or `/run/media`, a `~name`, or the folder that holds `.local/share`, `.steam`,
`.var/app`, `AppData\Roaming`, `AppData\Local`, `AppData\LocalLow` or `Library/Application
Support`), and from a home folder written in
the report itself (after `/home/`, `/Users/`, `C:\Users\` and the other home folders above, or as
`~name/`, but not by the folders a home holds; in a line, a name with spaces counts whole only with
a slash after it, otherwise its first word does; a warframe.market chat's words are not read). The
name is kept only while the report is made: never saved, logged or sent. The report is first made
exactly as it is made when the name isn't known, and the name is then hidden in what that leaves,
so knowing it hides nothing less than not knowing it, whatever the name is (`/home/name),more`
becomes `/home/[user]` either way). It is never cut out of a longer word (`Name_2` and `Nameholm`
stay as written), but a hyphen, a dot or `@` joins two words (`Name-PC` becomes `[user]-PC`,
`name@desktop` becomes `[user]@desktop`), and after an encoded character (`%40`, `%2F`, `%252F`
and the like) or a written-out `\n`, `\t` or `\u` escape it is a word of its own (`%40name`
becomes `%40[user]`), also when it begins with hex digits and follows a bare `%` (with the name
`2Fmnt`, `%2Fmnt%2Fa%2Fb` becomes `%[user]%2F[drive]%2F[folder]`: the path rule has hidden the
folders of the encoded `/mnt` path first). Where another rule has hidden the name, its mark stays,
as when your user name isn't known: your in-game name, when it is your user name too, reads
`[you]`, and another player's name found by its shape (after `buyer:`, `/w`, a price's `from` and
the like) reads `[player]`, also when it is or holds your user name (`buyer: Name` and
`buyer: Name-Alt` become `buyer: [player]`). Where such a rule hides part of the name and leaves the
rest glued to its mark, the rest goes too (with the name `Orrén`, `buyer: Orrén` becomes
`buyer: [player]`, where it is `buyer: [player]én` when the name isn't known), and what it leaves
of a longer name stays as it is then (`buyer: Orrén-Alt` becomes `buyer: [player]-Alt`). An e-mail
address is hidden whole by its own rule. A name that is also a word a report needs is hidden only
where the path rule hides a user name (`/home/deck/…` becomes `/home/[user]/…`), so the report
keeps its words (`Steam Deck`): a name of fewer than 3 characters, one with no letter (a number),
the names systems and devices give an account (`deck`, the Steam Deck's, `admin`, `guest` and the
like), the folder names the path rule keeps (`user`, `home`, `steam`, `games` and the like), the
marks the report writes, the words of its details' own lines (the system, the architecture, the
channel and TennoScope's state: `linux`, `connected` and the like), and the small words of a
sentence (`the`, `new`, `my` and the like); a name of several words is such a name when each of
its words is. Any other name is hidden wherever it stands as a word, also where it is an ordinary
word too or a word the rules for players' names and paths read (with the name `buyer`,
`buyer: Name` becomes `[user]: [player]`), and a name of several words is hidden whole wherever it
stands whole, an everyday word in it too (`Deck Name left the Steam Deck` becomes
`[user] left the Steam Deck`). Not hidden: the name with its accents written in another of
Unicode's forms (a letter and a combining accent for one accented letter), in a case some languages
fold their own way (Turkish `İ` and `ı`), glued to a longer word in letters, digits or `_`
(Chinese and Japanese characters included), written with its own letters percent-encoded (`Orr%C3%A9n` for `Orrén`, `O%27Brien` for `O'Brien`, which stay as they are, whether the name is known or not), or cut short before it reached the log (below).
The report hides what is private in a text first and shortens it after. Two limits come before that:
the log cuts a line at 2,000 characters and writes `[cut]` after it, and a text box takes 512
characters more than the report keeps of it. Of a line so marked, and of a text more than 256
characters over what the report keeps, the report leaves out the last 256 characters once they are
hidden, or only what follows the first mark in them (with that mark and the word it is part of,
when it stands inside one), so no name, id or address cut in two there
stays. Some shorter cuts are not marked, such as a notification's text (its first line, at 200
characters) and warframe.market's words for an error (at 300): they are cut as they are logged, and
the first part of a name, an id or an address cut in two there can stay.
When MyOrbiter hasn't seen your home folder (the game log and TennoScope's folder are not under it,
as when TennoScope's folder is set elsewhere, or MyOrbiter runs in a browser, and the report writes
none), your user name is hidden only where the path rule hides a user name. MyOrbiter's own log
already writes your home folder as `~`.

## Links

Links open in your browser, which then visits that site. MyOrbiter opens only https links to
warframe.market, wiki.warframe.com, warframe.fandom.com, overframe.gg, noxsframe.com, this
project on github.com (its releases, its issues and Report a bug, its files on `main`, this page
among them, and its security pages) and its website (shezisssnake.github.io/myorbiter), and this
project's pages on gitlab.com (anything under its `/-/` path: older builds' release pages, its
issues and the like). TennoScope opens its upstream project on github.com
(its own bug report and release pages).

## Nothing else

Those are all the hosts MyOrbiter and its TennoScope contact themselves: `api.warframe.market`,
`ws.warframe.market`, `warframe.market` (pictures), `api.warframestat.us`, `drops.warframestat.us`,
`cdn.warframestat.us`, `raw.githubusercontent.com`, `api.warframe.com`, `content.warframe.com`,
`www-static.warframe.com`, `mobile.warframe.com`, `relics.run`, `noxsframe.com`, `github.com`,
`gitlab.com`, and the Discord webhook address you give it. More can be reached on the way: github.com
hands an update download to `release-assets.githubusercontent.com` or
`objects.githubusercontent.com`, gitlab.com may hand one to its file storage, and the Windows
installer fetches Microsoft's WebView2 installer when WebView2 is missing; gitlab.com's and
Microsoft's hosts are theirs to choose and weren't audited.

If you set a proxy (`ALL_PROXY`, `HTTPS_PROXY` or `HTTP_PROXY`, in capitals or not, read in that
order), MyOrbiter's requests and its connections to warframe.market go through it; the read of
last week's riven trades is made by the window itself and goes the way the system's web view
goes. Only an `http://` proxy works (`http://host:port`, with `user:password@` before the host if
it asks for a sign-in; an IPv6 number goes in square brackets, without a zone:
`http://[::1]:8080`). When none set is one it can use (`https://`, SOCKS, an address that can't
be read), or a `socks://`, `socks4://`, `socks4a://` or `socks5://` one comes before the first it
can use, MyOrbiter sends nothing but its update check, which follows the rules of the next
paragraph, and says why, on the page and in its log, rather than going around the proxy; the
window's read of last week's riven trades isn't made then either, nor the reads of a channel's
file on github.com that settle or follow the channel (a new install's first check, and an install
following the most stable build), which are MyOrbiter's own requests (Updates, above).
`NO_PROXY` isn't read: none of MyOrbiter's own requests and connections skips the proxy.

The update check and its download, and TennoScope's web requests, choose for themselves (all but
the reads of a channel's file on github.com that settle or follow the channel, which go MyOrbiter's way, by
the paragraph above: no system proxy settings, `HTTP_PROXY` read, `NO_PROXY` not): they use
`HTTPS_PROXY`, else (on Windows and macOS) the system's own proxy settings, else `ALL_PROXY`, and
never `HTTP_PROXY`, their addresses all being https. They take an `https://` proxy too, skip the
proxy for the hosts `NO_PROXY` names, and go straight when the address set can't be read and no
other is set. The update check and its download also take an address with a user name but no
password.

The update check and its download go straight, around a proxy you set, in these cases
(TennoScope's web requests weren't checked for them):

- the address can't be read by the check (`ftp://…`, `socks://…`, a scheme in capitals other than
  `HTTP` or `HTTPS`, spaces around the address, which MyOrbiter's own requests trim and use, a
  login with nine or more colons, or an address longer than 65534 bytes): it is ignored, and they
  go straight unless another proxy they read is set;
- only `HTTP_PROXY` (or `http_proxy`) is set, which they never read (on Windows and macOS, unless
  the system's own proxy settings name one);
- the host is one `NO_PROXY` names (MyOrbiter's own requests don't read `NO_PROXY`);
- on Windows, with the system's proxy turned on (Internet Options) and `NO_PROXY` not set or
  empty, the host is one the system's bypass list names, even with `HTTPS_PROXY` set;
- `REQUEST_METHOD` is set in the environment: the check then takes no proxy at all, neither the
  variables nor the system's settings;
- an upper-case variable is set but empty (`HTTPS_PROXY=`, `ALL_PROXY=`): the check reads it as no
  proxy and never reads the lower-case one beside it, which MyOrbiter's own requests use; they go
  straight unless another proxy they read is set;
- a variable holds something that isn't Unicode text: the check reads it as not set, and goes
  straight unless another proxy it reads is set, where MyOrbiter's own requests count it as a
  proxy they can't use.

Through a SOCKS proxy (`socks4://`, `socks4a://`, `socks5://`, `socks5h://`) the check fails
before it connects, and sends nothing.

TennoScope's status connection never goes through a proxy. It opens only when you switch your
status in TennoScope's own window, or start TennoScope with `--presence=`; never at MyOrbiter's
request, and never while MyOrbiter holds your status.

This page covers what MyOrbiter's and TennoScope's code does; what the system's web view
(WebView2, WebKitGTK) does on its own wasn't audited. No telemetry, analytics or crash reporting
is built in, and your records (sales, trades, value over time, settings) stay on this computer,
in `settings.json` (below); single events reach warframe.market or Discord only as described
above.

## Files on this computer

### TennoScope's folder

Your Warframe inventory and account figures come from TennoScope
(`~/.local/share/io.github.deftera186.tennoscope` on Linux,
`%APPDATA%\io.github.deftera186.tennoscope` on Windows, or the folder set in Settings):

| File | Used for |
| --- | --- |
| `tennoscope.sqlite3` | your inventory and mastery (opened **read-only**; only the `inventory` and `snapshot_audit` tables) |
| `catalog/catalog-generation.json` | WFCD's item data: names, categories, stats, components and ducats, vault flags, drop locations |
| `catalog/relic-generation.json` | relic contents, vault flags and where each relic drops |
| `collection-prices.json` | the daily prices TennoScope downloads (relics.run) |
| `logs/tennoscope*.log` | TennoScope's own log, read in full for the reward screens (every file, except one over 64 MB, which is skipped; at start, then every 10 minutes when a file's size or time changed) and only the last 64 KB of the current `tennoscope.log` for start failures (when TennoScope keeps stopping as it starts; on Windows also in `%LOCALAPPDATA%\io.github.deftera186.tennoscope\logs`). While Settings, Developer options, Detailed logging for one game session is on (off again at the next start), TennoScope also writes its own debug lines there: what it read on each reward card and the match (with the path of a kept picture, your home folder written `~`), how its screen capture went, counts from its sign-in scan; no sign-in and no player names. The log can grow large while it is on |

| `reward-cards/*.txt` | only with Settings, Developer options, Keep pictures of reward cards that read poorly on (off unless you turn it on): the newest 20 of the notes TennoScope keeps beside each picture (when, what it read, the card it matched, its score, the card count, the slot and the screen size), listed there and copied only by your click; the pictures themselves are never opened by MyOrbiter |

MyOrbiter reloads whenever TennoScope's database, prices or item data change.

With that developer option on, TennoScope keeps each reward card title it read poorly (no match,
or one it is less than 85 % sure of) as a picture in `reward-cards`, in its own data folder: the
strip of the screen with that card's name, thresholded as it was read, never the whole screen. Its
note beside it says what was read. That strip is cut from whatever was on screen at the time,
which is a reward card's name when the screen was up. They stay on this computer: at most 200, each
removed after 7 days (at TennoScope's start and whenever a new one is kept), and all of them when
the switch is turned off (by TennoScope, within seconds while it runs, otherwise at its next
start). Nothing is sent anywhere.

TennoScope and MyOrbiter also share a runtime folder: `$XDG_RUNTIME_DIR` (usually
`/run/user/<uid>`), or else `tennoscope-orbiter-<uid>` in the temporary folder; on Windows
`%TEMP%\tennoscope-orbiter`. On Linux MyOrbiter uses the folder only while it is yours and nobody
else can open it. If the one `$XDG_RUNTIME_DIR` names isn't, MyOrbiter reads and writes nothing
there, and what it gets from TennoScope through these files is missing; TennoScope doesn't check
that folder, and still writes its files into it. From the shared folder MyOrbiter reads TennoScope's
status report (`tennoscope-status.json`, written every 3 seconds: Foundry and its finish times,
mastery rank, platinum, credits, Endo, rivens, imprints, each copy of your gear, the warframes fed
to the Helminth, whether the game runs, and whether TennoScope is signed in to warframe.market and
where it keeps that sign-in, not the sign-in itself, and its sign-in scan's last counts line: how
many memory regions and bytes it looked at and how many candidates it found, numbers only, and
the level its own lines reach its log at) and the
reward-screen file
(`tennoscope-reward-screen.json`: the cards, the time and their prices). MyOrbiter writes a few
small files there for TennoScope (`orbiter-*.json`: the reward pick, the overlay with the
developer options to keep pictures of poorly read reward cards and for detailed logging, the riven cycle, the relics, the
status it holds) and notes the TennoScope it started (`orbiter-tennoscope.pid`). To
find that TennoScope, MyOrbiter reads process names and start times (`/proc/*/comm` and `stat` on
Linux).

MyOrbiter never reads the warframe.market sign-in TennoScope keeps (in its database or the system
keyring).

TennoScope also keeps the reports its own bug report saves, in `reports/` in its folder (above). On
Linux, once you've given it the desktop's screen-share permission, it keeps that permission in
`~/.config/tennoscope/screencast.token` (under `$XDG_CONFIG_HOME` when that is set), readable only
by you, and offers it to the desktop again the next time *Allow screen capture* is used.

### MyOrbiter's own files

- `~/.config/dev.myorbiter.app/` (under `$XDG_CONFIG_HOME` when that is set; `%APPDATA%\dev.myorbiter.app` on Windows):
  - `settings.json`: your settings (the Discord address you entered among them, and with each
    listing's approved price, and each listing MyOrbiter hid to show again, your warframe.market
    account's id and the platform); your records:
    the sales log, the trade log (other players' names, items, platinum), value history, riven
    history, relic runs and drops, notifications, who you gave +rep, the whispers and chats already
    seen; how many of each kind of item the last inventory read held (counts alone, to tell a read
    that lost most of a kind); and what MyOrbiter last learned of your account from TennoScope, kept so alerts and
    figures outlive a TennoScope restart: the Foundry's builds and their finish times, mastery rank,
    platinum, credits, Endo, rivens, imprints, each copy of your gear, the warframes fed to the
    Helminth, the sets your loose parts were saved for, the gear you chose to keep, and what it has
    already told you about;
  - `settings.json.broken-<seconds>`: a `settings.json` that couldn't be read as it started
    (damaged, or JSON that holds no settings object), moved aside whole rather than saved over. MyOrbiter then starts with the usual settings, says so in a
    banner that names the file until you dismiss it, and writes one line naming it (never the
    folder) in its log. It never reads one back: to use it again, close MyOrbiter and repair it by
    hand as `settings.json`, or delete it;
  - `relic-data.json` (drop tables), `recipe-data.json` (Foundry recipes),
    `worldstate-tables.json` (the world state's place names);
  - `tennoscope-program` (a TennoScope you chose in Settings), and on Linux `rendering` and
    `rendering-trial` (and `rendering-dmabuf` while the experimental DMA-BUF switch is on);
  - `discord-webhook`: the address you confirmed in the dialog, which posts go to; and, when the
    keyring can't store it, the warframe.market token (`market-token`).
- `~/.cache/dev.myorbiter.app/` (`%LOCALAPPDATA%\dev.myorbiter.app` on Windows): the last world
  state, riven prices and trades, warframe.market's item and riven lists, Nox's Frame pages (a
  week), and item pictures in `img/`, each kept in two sizes, so after the first look they work
  offline.
- `~/.local/share/dev.myorbiter.app/logs/` (`%LOCALAPPDATA%\dev.myorbiter.app\logs`): its log,
  `myorbiter.log` (and `myorbiter.1.log`, 2 MB each; Settings, Logs opens the folder): what it did
  on warframe.market, your notifications (with other players' names), the game log's location and
  errors. Readable only by you on Linux. Before a line is written, these are cut out: a JWT
  (`eyJ…`); the word after "Bearer", "JWT" or "token", or after a Cookie or Authorization header,
  and in a Cookie header each `name=value` after a pair that ends in `;` (`a=1; b=2`, no space
  before the `;`); the value of a `key=value` pair that is the word's first (its key all that comes
  before the `=`) or follows a `?`, `&` or `;` (a quoted one to its closing quote; after a `?`, `&`
  or `;` to the word's end; otherwise to the line's end, with the rest of the line, since such a
  value can hold a space), or of a JSON pair with a key of up to 64 characters (an object or a list
  to its closing bracket, on whatever line, or with none to the end of what is written; a bracket
  inside its strings not counted), whose key contains token,
  password, passwd, secret, cookie, session, nonce or jwt; and a Discord webhook address, its
  slashes escaped (`\/`) or not (the lines that say you confirmed or turned down a webhook don't
  give its id number). A secret written another way (`password: x` in plain text, a key such as `api_key`,
  another site's webhook address) isn't caught (nothing MyOrbiter writes there is meant to hold one, though another player's chat line in a notification can), and your home folder is written `~`. A line break or another control character in a message is written as a space, so one message is one line of the log; an error from the window is cut at 2,000 characters, with `[cut]` after it. Nothing else in a path is replaced in the log: a folder outside your home that is named after you, as a drive mounted at `/run/media/<your name>/Games`, keeps your user name there (a bug report made in the app hides it). Its last lines leave your PC only in a bug report you paste into
  GitHub (or copy and send another way).
- Record timings (Settings, Logs; off unless you turn it on) writes how long clicks, page switches, opening and closing panels, scrolling, frames and MyOrbiter's own work take into that log each minute, and Copy timing report saves a `timings-<date>.txt` beside it (the ten newest kept): numbers, MyOrbiter's version, the system and its architecture, the web view's version, how frames reach the window (the rendering line) and the graphics card's maker, never a name or a price; it sends nothing.
- Copy diagnostics (Settings, Developer options) puts a short text on the clipboard at your click
  and keeps nothing: MyOrbiter's version and channel, TennoScope's health states (the states, not
  their messages), the sign-in scan's last counts (only the parts that are numbers), the game log's
  location with your home folder written `~` and your account name written `<user>` wherever else
  it is a folder's name (another drive or mount), the screen's size, and the system's name, kernel
  version (Linux: `/proc/sys/kernel/osrelease`, which names no computer) and architecture. No
  sign-in, player name or network address is read into it. The account name is hidden only where
  it is a whole folder's name: inside a longer folder name (`name-games`), in a network share's
  host or in a custom kernel's release it would stay, so read the text before you pass it on.
- CSV exports go to your Downloads folder as `myorbiter-<what>-<date>.csv`, never over an existing
  file.
- The window's own storage (kept by the system web view) remembers the cards or rows layout of each
  page.
- The same folders under `dev.orbiter.app`, their name before the rename to MyOrbiter: on its first
  start MyOrbiter copies each one to its new place and puts a `.copied-from-dev.orbiter.app` file
  in the copy (also where there was no old folder). Until that file is there, every start checks
  again. A copy that failed is tried again, but only over a new folder nothing was written to since
  the old one last changed: once MyOrbiter has written there after a failed copy, the new folder is
  left as it is, nothing is copied over it, and MyOrbiter puts the same `.copied-from-dev.orbiter.app`
  file in it and says so once in its log. That is final: no later start compares or copies again,
  even if the old folder changes (where the file can't be written, a read-only folder say, or a
  time in the new folder can't be read, the next start decides again). The old folder then stays
  where it was, not brought over: to have what it holds, quit MyOrbiter and copy its files into the
  new folder by hand. Deleting the
  `.copied-from-dev.orbiter.app` file doesn't bring them over either: the next start compares the
  folders again, and only if the old one changed since does it copy, setting the folder in use aside.
  A new folder older than the old one's last change (an older version was run again since) is kept
  beside the copy as `dev.myorbiter.app.before-copy-<n>`, without the warframe.market sign-in or
  the Discord webhook address (a new folder that was a link is set aside as that link, and nothing changes where
  it points). On Linux, an empty new folder that is a link isn't copied into: that start's copy
  fails, with nothing changed, and the log says so. An old folder that is a link to the new one, or
  lies inside it or holds it or the place where it goes, is never copied: both are left as they are. A
  start stopped midway can leave a temporary copy, `dev.myorbiter.app.partial-<number>` (sometimes
  with a second number), or a folder set aside with its sign-in and webhook address still in it. A
  later start that could take both lock files (below) removes the first and takes those out of the
  second, but only where they can't be part of the old folder. They stay as
  they are, with what they hold, beside such a pair that is never copied, where the old folder is a
  link to one of them or into it, and where the old folder is a link and a real path can't be read.
  The old folders are only read, never changed or removed. Two empty lock files beside the config
  folder keep starts apart:
  `dev.myorbiter.app.copy.lock` while a start copies, and `dev.myorbiter.app.lock` for as long as
  MyOrbiter runs, so a second start leaves the folders alone. A sign-in kept in the system keyring
  under the old name isn't read: sign in once more. Signing out removes it where the keyring answers
  (below).

### Your warframe.market sign-in

The token is kept in your system's credential store (a Secret Service keyring on Linux: GNOME
Keyring, or KWallet with Secret Service on; the Credential Manager on Windows), under
`dev.myorbiter.app` / `warframe.market`. When the keyring can't store it, it goes to `market-token`
in the config folder (readable only by your user on Linux; on Windows it has the folder's usual
permissions).

Signing out (Orders) removes the token from the keyring and the file, and the sign-in kept under
the old name, `dev.orbiter.app` / `warframe.market`, if there is one. When the keyring refuses to
let go of the token or doesn't answer while it holds it, or the file can't be deleted, MyOrbiter
says so and stays signed in; when only the one under the old name stays, it signs out and says so.
When the sign-in in use was kept in the file and no keyring answers, or the keyring won't let go of
what it holds, it signs out from the file and says that a sign-in kept in the keyring before, if
there is one, stays there: one under `dev.myorbiter.app` would sign MyOrbiter in again at its next
start, and one under `dev.orbiter.app` isn't read. A `market-token` in the old `dev.orbiter.app` config folder stays, as
the old folders are only read.

### Removing what is kept

To remove what MyOrbiter keeps on this computer, delete it by hand, with MyOrbiter closed (it
writes `settings.json` as it runs):

- MyOrbiter's folders: `~/.config/dev.myorbiter.app/`, `~/.cache/dev.myorbiter.app/` and
  `~/.local/share/dev.myorbiter.app/` (`%APPDATA%\dev.myorbiter.app` and
  `%LOCALAPPDATA%\dev.myorbiter.app` on Windows), and the two lock files beside the config folder;
- the folders left from the rename: the old `dev.orbiter.app` folders, and any
  `dev.myorbiter.app.before-copy-<n>` or `dev.myorbiter.app.partial-<number>`; the config ones keep
  an old `settings.json`, with the trade log it held then, and one left by a start stopped midway
  can still hold the sign-in and the webhook address (above);
- the sign-in in the system keyring, `dev.myorbiter.app` / `warframe.market` (and, if one was kept,
  the one under the old name), which signing out removes too where the keyring answers;
- TennoScope's own folder (above), the sign-in it keeps if you signed in through its window, and on
  Linux `screencast.token`.

Emptying the Discord address in Settings, Notifications removes `discord-webhook`, the address you confirmed,
from the config folder (pausing notifications or unticking kinds keeps it). MyOrbiter also removes
it when it starts with no Discord address in its settings, such as a file an older MyOrbiter kept
after the field was emptied. A start that can't read the settings removes nothing. Nor does a start
that finds them damaged: it moves them aside and goes on with the usual settings, which hold no
address, so the file goes at a later start that still has none. The trade log (other players'
names, items and platinum, up to 2000 trades) has no removal in the app: nothing there takes out a
trade, a player or the whole log. `settings.json` can be edited by hand (the log is `trades`, under
`market`) or deleted.

### Without a network

Item values on most pages come from warframe.market's daily figures, which TennoScope downloads
from relics.run when it starts; when they're a day or more behind the newest, a note says so.
Orders and price checks use live order books. Without a network, what comes from TennoScope's
files, the game's log and the saved copies (the last world state, riven prices, pictures already
fetched) still shows; warframe.market, Nox's Frame, a fresh world state and update checks don't.
That's what the code reads from disk; it wasn't tried page by page without a network.
