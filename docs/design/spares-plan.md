# Sell spares: what can be sold, and why the page is built this way

Sell spares (`src/lib/tabs/Spares.svelte`, `src/lib/ui/SparesPlan.svelte`, `src/lib/ui/spares/`)
lets the player say, per kind of thing, what MyOrbiter lists and what it keeps. What each row and
option does is in the in-app Guide; the settings, their sanitising and the migration from the old
switches are in `src/lib/core/sparesRules.ts`; the plan is `src/lib/core/bulk.ts`. This page keeps
what neither says: what warframe.market trades, and the reasons behind the design.

## What warframe.market trades

The page offers only what is both tradable and in TennoScope's inventory read.

| Kind | Tradable on warframe.market |
|---|---|
| Prime parts and sets; other sets (Mandonel, Lato Vandal, Necramechs, Spectra Vandal) and their parts | Yes |
| Mods of every kind (Primed, Galvanized, Archon, Requiem, Antivirus, augments, stances, Railjack, Necramech, companion) | Yes |
| Requiem tomes | Yes |
| Arcanes | Yes, by rank |
| Relics | Yes, by refinement |
| Veiled rivens | Yes |
| Unveiled rivens | Auctions only (the Rivens page) |
| Ayatan sculptures (stars in are part of the listing) and Ayatan stars | Yes |
| Refined gems | Yes |
| Raw ores and gems, alloys | No |
| Whole fish (by size) | Yes |
| Fish parts (scales, oils, pebbles) | No |
| Archon shards (Tauforged too), Eidolon shards, Sentient cores | No |
| Captura scenes and simulacra | Mostly (a few scenes aren't traded) |
| Focus lenses and their blueprints; keys, Proof Fragments, ship part blueprints | Yes |
| Imprints | Yes, by breed |
| Kuva and Tenet weapons, liches | Not as listings (lich auctions only; a built weapon can't be traded) |
| Cosmetics (syndicate armour, Arcane helmets, emotes) | Yes, but TennoScope's inventory doesn't carry them |
| Other resources (Kuva, Riven Sliver, Kavat Genetic Code…) | No |

Archon shards, fish parts and raw ores are named once, in the Resources row's "never listed" line,
so a player looking for them knows why they aren't there.

What gear still to build takes is kept, including what its parts' own blueprints take (a
warframe's Neuroptics blueprint takes gems the catalog doesn't list for the warframe).
`needsByUnique` in `spares.ts` takes the item's own components from the catalog and what its parts
take from the Foundry recipes.

## Decisions

- **Its own page, in Trade after Orders, not a fold on Orders.** With a row open and a plan made
  it is 1,500–2,000 px tall, which pushed the listings (what Orders is for) a screen or two down, and
  a menu at the foot of a scroll box gets clipped. Choosing what to put up and keeping listings right
  are two tasks. Orders keeps one line ("Applying the plan: x of y" while it runs); old
  `market?spares=1` links open the page. It isn't offered on consoles: the plan needs the inventory.
- **No presets** ("Careful", "Usual", "Clear everything"). Each closed row already sums up its
  choices in a line; a preset needs a "Custom" state as soon as one number moves; and "Clear
  everything" would have to decide what happens to never-sell items and lich mods, where the safe
  answer matters most. *Back to the usual rules* covers undoing experiments.
- **One row open at a time.** Every row's choices are readable in its closed line, so two open rows
  would only add scrolling.
- **The rules that aren't options are written down** at the foot of each row ("always keeps…"),
  not hidden.
- **Never sell is a plain list**, keyed by warframe.market's item id (every rank and variant), not
  "keep at least N" per item. The keep numbers that matter already exist per family and per row;
  a per-item number would need its own control, column and rule for combining with the family's.
  The last check before any listing (`listGuard.ts`) refuses a never-sell item too, the listing
  form included. An entry reaches across a set: a part on the list holds back every set with it
  inside, and a set on the list holds back its parts (`neverHeld` in `bulk.ts`; the plan's line
  names the entry). Entries can gain a `keep` later if that's ever wanted.
- **Copies are counted once.** What can still be listed is the keep rules' spare less what the
  player's other listings already offer of the same copies: an arcane's copies are one pool across
  its ranks (a maxed listing takes the 21 unranked it was fused from), a listed set takes its
  parts' copies, and parts listed on their own leave fewer sets to make (`freeToList`). The plan
  counts them against the listings as it leaves them; the last check against the listings as they
  are, hidden ones included. The listing form's "You can spare N" and the spare count in Orders'
  New listing are cut to the last check's count (`spareNow` in `listGuard.ts`), so neither offers
  copies the check would then refuse; Inventory's "can spare" stays what is held beyond what is kept.
- **"Only sets my relics drop"** means sets whose every part drops from a relic the player holds,
  so the set can be cracked again (not "sets that aren't vaulted").
- **Ayatan: empty sculptures only.** Filled ones would need each sculpture's star slots, which the
  catalog doesn't have.
- **Relics are their own row**, and that row is the old relic switch of Settings → Selling.
- **Which relics may go is the player's choice.** *Relics worth more cracked too* (off to start)
  stops a relic being kept for its crack value and lets its price follow the market (off, a relic that sells for no more than its
  crack value keeps its listing's price, and Orders and the listing form say it is better opened);
  Never under, the minimums by kind and the copies kept still hold, and a relic with no known
  price is never offered. *Sell these too* has three ticks: the newest Prime release, vaulted
  relics and relics for parts still needed, the first two on to start, which is the plan as it
  was. A relic in more than one group goes only when every group it's in is ticked, and the plan
  shows each relic a relic rule keeps whole with why, in the option's own words (`spareRows`'
  `relicHold`, `relicHeld` in `bulk.ts`); one kept whole only by the copies to keep gets no line.
  What a relic sells for is asked twice before the plan lists it: by the cheapest seller in game,
  as the plan prices everything, and as Orders and the listing form judge a listing of it, by the
  sellers online or in game, in whole platinum (`betterOpened` in `market.ts`, which is `plan`'s
  own answer). Either one at or under the crack value keeps the relic, so the plan lists none that
  the next check calls better opened, and keeps every relic it kept before. A listing already up
  that only the second answer keeps, and that the plan has a price for, keeps its price instead of
  following what it sold for lately: it comes down to the spare copies when it lists more (none is
  added), and one under the floor typed for it or the minimum is raised to them, as repricing
  raises it (`plan`'s `yours`; the share of the market value is no floor for a relic better
  opened), so Reprice finds nothing left to change. One the first answer keeps, or with no price
  to go by, stays as listed, lowered only to what is held.
- **The newest Prime release comes from what's on the machine**: the latest release date the item
  table gives a Prime warframe, and every Prime item released that day; its relics are the
  farmable ones (in the drop tables) that drop their parts (`newestPrimeRelease` in `spares.ts`).
  When the drop tables are newer than the item table (a farmable relic drops a reward of a Prime
  item the item table doesn't know at all), those relics are the newest release instead; a reward
  of a Prime item it knows, with no part entry of its own, tells nothing. Varzia's returning relics
  are old releases: they count as vaulted, never newest, and so do Baro's while he stocks them (he sells
  them for two days at a time; the badge still says Vendor). A relic in no drop table that a trader
  always sells (Palladino's Requiem I–IV; `relicKinds.ts`) is gettable:
  not in the vaulted group, and never newest.
- **Who reads these choices.** Sell spares' plan; the last check (`provenSpare`), on Sell spares'
  listings and on ones made by hand (the listing form, Orders); and what automatic repricing,
  the listing form and Orders' rows hold against a relic's crack value. Outside the plan they decide only on a
  PC with the Relics row ticked (`relicChoicesIn` in `spares.ts`): on a console there is no Sell
  spares, and an unticked row's choices are greyed out, so the usual ones hold there, whatever was
  saved, and so does a platform not known to be a PC (Settings and the market read must both say
  PC). Orders' spare count ("N spare" on its search) and the listing form's spare line are counted
  by the last check, so they read the saved choices on a PC with the row ticked too, and Home's
  Ready to list counts from the plan's own targets, every kind (`readyToList`; prime parts, mods and
  arcanes never past their pages' Worth selling). Inventory's "can spare" and
  the other pages keep the usual ones.
- **An unticked row's options are greyed out**, and its line says "Not sold".
- **Stored beside the old switches.** Version 2 lives under `settings.market.spares`, and the old
  six switches under `settings.market.bulk` are rewritten from it on every save. Version 2 can't go
  under `bulk`: it shares names with the old switches, and an older build (Stable behind
  Experimental) would misread them. An older build reading the same file gets the closest the six
  switches can say.
