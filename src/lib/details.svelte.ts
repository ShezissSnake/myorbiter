// Which item's details sheet is open. Any card or row can open it; App renders the one sheet.
class Details {
  unique = $state<string | null>(null);
  open(unique: string) {
    this.unique = unique;
  }
  close() {
    this.unique = null;
  }
}

export const details = new Details();

/**
 * Every open panel about one item: the sheet above, or a list's own panel for a row (Sheet.svelte
 * with `item`). What search opens over one takes its place, so search closes them all first.
 */
class ItemPanels {
  #open = new Set<() => void>();
  /** A panel opened: `close` closes it. Returns what to call once it's closed. */
  add(close: () => void): () => void {
    this.#open.add(close);
    return () => void this.#open.delete(close);
  }
  closeAll() {
    for (const close of [...this.#open]) close();
  }
}

export const itemPanels = new ItemPanels();
