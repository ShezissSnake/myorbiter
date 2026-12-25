<script lang="ts">
  // Vault state as a struck cartouche. Shape and word together, never colour alone. `own` replaces
  // the state's tip where the mark stands for several parts (Mastery's chip on a prime). `seller`:
  // who sells a vendor relic, for its tip. `relic`: the mark is on a relic itself, not on a part.
  let { v, tip: own, seller, relic = false }: { v: string; tip?: string; seller?: string | null; relic?: boolean } = $props();
  const label: Record<string, string> = { farmable: "Farmable", vendor: "Vendor", vaulted: "Vaulted", resurgence: "Resurgence", unknown: "No relic" };
  const partTip: Record<string, string> = {
    farmable: "At least one relic that drops it is in the current drop tables",
    vendor: "No mission drops it, but a trader sells it",
    vaulted: "Every relic that drops it is vaulted",
    resurgence: "No mission drops it, but Varzia sells it in Prime Resurgence right now",
    unknown: "Not found in any relic",
  };
  /** Of a relic itself, where a part's words would speak of the relics that drop it. */
  const relicTip: Record<string, string> = {
    farmable: "It drops in missions now",
    vaulted: "It drops nowhere now, and no trader sells it",
  };
  const tip = $derived(relic ? { ...partTip, ...relicTip } : partTip);
</script>

<span class="cart {v}" title={own ?? (v === "vendor" && seller ? `No mission drops it, but ${seller} sells it` : tip[v])}>{label[v] ?? v}</span>

<style>
  .cart {
    display: inline-block; padding: .2rem .55rem .42rem; clip-path: var(--cartouche);
    font-family: var(--face-register); font-size: .72rem; font-weight: 600; letter-spacing: .12em; text-transform: uppercase;
    white-space: nowrap; background: var(--raised); color: var(--platinum-dim);
  }
  /* Most relics are vaulted, so vaulted is the quiet one (a dark plate, gold letters) and the
     states you can act on stand out: farmable now, sold by a trader, or in Varzia's Resurgence. */
  .farmable, .vendor { background: var(--rule-bright); color: var(--platinum); }
  .vaulted { background: color-mix(in srgb, var(--gold) 9%, var(--well)); color: var(--gold); }
  .resurgence { background: var(--verdigris); color: var(--slab); }
  .unknown { color: var(--platinum-deep); }
</style>
