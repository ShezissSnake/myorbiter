# Overframe's popular builds

`popular.json` is a copy of Overframe's public build **lists** (overframe.gg/builds/…): for each
build, its title, item, author, votes, Forma count, game update, created and updated dates, and
its address on overframe.gg. Never a build page, and none of a build's contents (mods, arcanes,
shards). The Builds page shows an item's entries under "Popular on Overframe", each one a link
that opens the build on overframe.gg, so its author gets the visit, and one link more to the
item's own page there (`/items/arsenal/<number>/<name>/`), where the player browses all its builds.

## Permission

Overframe's team, by email on 3 Nov 2026: MyOrbiter may take Overframe's lists of
popular builds and show all of that information, not the build pages themselves. They suggested
collecting the lists in a browser and keeping the result in MyOrbiter's own data, since relying on
access through Cloudflare could break. So:

- MyOrbiter never contacts Overframe. The app reads this file from its own assets.
- The file is dated (`collected`) and the page shows that date.
- Only the list pages were read, never a `/build/<id>/` page or an item's page.

## What's in it

- `collected`: when the lists were read (ISO time). This copy: 2026-12-01, 1,828 builds of 491
  items.
- `builds`: one per line. `uniqueName` is MyOrbiter's catalog path for the item, matched by name;
  builds whose item matched nothing (companion claws, items newer than the catalog) keep `item`
  only, and the page finds them by name.
- `itemId`: the number Overframe's list gives the build's item. The item's page is
  `/items/arsenal/<itemId>/<the second segment of the build's path>/`; the app forms it only from a
  whole number and a plain name, and a build without one gives no item link. Files from before
  2026-12-01 have no numbers, and still read.
- Six list pages: `warframes`, `primary-weapons`, `secondary-weapons`, `melee-weapons`,
  `archwing` and `sentinels` (the Companions tab). For each, four views, each showing the top
  100: by rating, by rating for update 44, by rating for update 43, and most recently updated.
  Repeats are kept once.

The page shows at most 5 builds per item: the most voted among those updated in the last two years,
so the list stays short and current.

## Refreshing it

Collect Overframe's popular builds again in a browser. The steps (and below them, what differed
on 2026-12-01):

1. In an ordinary browser window, open one list page, e.g.
   `https://overframe.gg/builds/warframes/`. Never sign in, and never press vote, copy or comment.
   On a Cloudflare challenge or a sign-in prompt, stop.
2. From that page's console, for each list page and view (`?patch=44`, `?patch=43`, `?sort=Updated`, and
   none), `fetch()` the page (same origin), at least 3 seconds apart, and parse it with DOMParser.
   `<script id="__NEXT_DATA__">`'s `props.pageProps.builds` holds each build's id, dates, score,
   url, author, Forma count and title; the row whose link is the build's url names the item ("…
   guide by …"). The update chip is drawn in the browser, from the build's `updated` time and
   Overframe's patch list (the page's `patchlogs` data): the newest entry of type 0 or 1 at or
   before that time, written "Update <tag>", with ".0" added when the tag has no dot.
3. Keep only: `id`, `path`, `title`, `item`, `author`, `score`, `formas`, `created`, `updated`
   (days), `patch`, `category`, and `itemId` (the list's number for the item). Drop Overframe's
   private-use icon characters from titles.
4. Copy the rows out of the browser as text, check them against a hash, and save them as one JSON array.
5. Match and write the file:

   ```
   npx tsx scripts/overframe-popular.ts <collected.json> <TennoScope catalog-generation.json> <collected ISO time> --previous <the current popular.json>
   ```

   It prints the match rate and the unmatched item names (add a spelling to `ALIASES` in the
   script when the catalog names an item differently). With `--previous`, an item the current
   file matched keeps that path (same name, same list page; a name it gave two paths is reported
   and not carried), and only the rest is looked up in the catalog.
6. Compare the new file with the old one: among builds whose id and `updated` day are unchanged,
   none should differ in `patch` or `item`, and none should lose or change its `uniqueName`.
7. `npm test`, look at the Builds page, and commit the new file.

### The refresh of 2026-12-01

- The list pages were fetched in a signed-out browser, without credentials: one request for each
  of the 24 views, some seconds apart. No build page and no item page was read.
- The update chip is not in a fetched page. It was worked out from the patch list the page holds:
  the newest entry of type 0 or 1 at or before the build's `updated` time, written
  "Update <tag>", with ".0" added when the tag has no dot. This gave all 100 chips the live page
  drew.
- A row may be a loadout naming several items: its item is the name that matches the second
  segment of the build's path, and a row with no such name is dropped (none was, of 70 loadouts).
- Titles lost the private-use characters and runs of spaces.
- The paths: no full catalog was at hand, so the file of 2026-11-03 served as one (`--previous`):
  1,740 builds kept their item's path from it, 39 were matched in the demo catalog
  (`demo/dev-bundle.json`), and 49 keep their item's name only (97.3 % matched, against 97.5 %
  before). A full catalog at the next refresh would fill what is left.
