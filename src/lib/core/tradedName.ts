// The market's name for a thing as a trade in the game's log names it: the one place that says
// where the two differ. Imports nothing, so every file that compares names can use it.

/** A veiled riven's market item: "Rifle Riven Mod (Veiled)". */
export const isVeiledRiven = (marketName: string) => / Riven Mod \(Veiled\)$/i.test(marketName);

/** A riven named by its kind alone, "Rifle Riven Mod", not by a weapon and a name of its own. */
export const isRivenKind = (name: string) => / Riven Mod$/i.test(name);

/**
 * The market's name for a traded thing, or for a sale logged by the log's name. The game calls a
 * veiled riven "Rifle Riven Mod"; warframe.market lists it as "Rifle Riven Mod (Veiled)". One with
 * a rank isn't veiled (a veiled riven can't be ranked), so it keeps its name. Every other name is
 * the same on both sides and comes back as it is. A line marked as an unveiled riven is the
 * caller's to leave out.
 */
export const tradedName = (name: string, rank: number | null = null) => (isRivenKind(name) && !rank ? `${name} (Veiled)` : name);
