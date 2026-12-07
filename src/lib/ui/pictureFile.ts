// A picture's load or error, which can come after its card is gone: a windowed list (Browse.svelte)
// draws a card out as it leaves the window, and a lazy picture may answer later. The picture names
// its own file (`data-file`), so its handler reads nothing of the card that drew it, and a picture
// no longer in the page answers nothing: no write to a card that is gone (Svelte warns
// `derived_inert` when one is read after it is destroyed).

/** The file of the picture `e` came from, or null when that picture has left the page. */
export function pictureFile(e: Event): string | null {
  const img = e.currentTarget as Element | null;
  return img?.isConnected ? img.getAttribute("data-file") : null;
}
