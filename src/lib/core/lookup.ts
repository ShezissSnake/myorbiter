// Find anything (Ctrl+K): what matches the text typed, best first. A name that starts with it,
// then one with a word that does, then one that holds it anywhere; shorter names first in each.
// The pages that match are a list of their own, shown after the items (ui/Lookup.svelte).

/** The text typed as it's matched: a run of spaces counts as one, as in the list filters. */
const asked = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** How well a name matches: 0 starts with it, 1 a word of it does, 2 holds it anywhere, 3 doesn't. */
function rank(name: string, q: string): number {
  const l = name.toLowerCase();
  if (l.startsWith(q)) return 0;
  if (l.split(/\s+/).some((w) => w.startsWith(q))) return 1;
  return l.includes(q) ? 2 : 3;
}

export function lookupHits<T extends { name: string }>(all: readonly T[], text: string, max = 12): T[] {
  const q = asked(text);
  if (!q) return [];
  return all
    .map((h) => ({ h, r: rank(h.name, q) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.h.name.length - b.h.name.length || a.h.name.localeCompare(b.h.name))
    .slice(0, max)
    .map((x) => x.h);
}

/** Whether `q` is in `line` from the start of a word. */
function atWord(line: string, q: string): boolean {
  const l = line.toLowerCase();
  for (let i = l.indexOf(q); i >= 0; i = l.indexOf(q, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(l[i - 1])) return true;
  return false;
}

/**
 * The pages the text typed matches, best first: by name, ranked as the items are, then by the words
 * of their line (`hint`: what the page is for), in the order given. One letter goes by names only:
 * nearly every line has a word that starts with it.
 */
export function pageHits<T extends { name: string; hint: string }>(pages: readonly T[], text: string): T[] {
  const q = asked(text);
  const named = lookupHits(pages, text, pages.length);
  if (q.length < 2) return named;
  return [...named, ...pages.filter((p) => !named.includes(p) && atWord(p.hint, q))];
}
