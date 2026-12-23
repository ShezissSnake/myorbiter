// The market's name for a thing as a trade in the game's log names it, where the name alone says it.
// Names that need more than the text are worked out in core/trades.ts: a set from its parts (foldSets),
// a relic's refinement (splitRefinement), an imprint from the inventory (imprintSale). Imports
// nothing, so every file that compares names can use it.

/** A veiled riven's market item: "Rifle Riven Mod (Veiled)". */
export const isVeiledRiven = (marketName: string) => / Riven Mod \(Veiled\)$/i.test(marketName);

/** A riven named by its kind alone, "Rifle Riven Mod", not by a weapon and a name of its own. */
export const isRivenKind = (name: string) => / Riven Mod$/i.test(name);

/**
 * The market's name for a traded thing, or for a sale logged by the log's name. The game calls a
 * veiled riven "Rifle Riven Mod"; warframe.market lists it as "Rifle Riven Mod (Veiled)", with
 * no rank. One the log gives a rank isn't taken for it and keeps its name. Every other name comes
 * back as it is. A line marked as an unveiled riven is the
 * caller's to leave out.
 */
export const tradedName = (name: string, rank: number | null = null) => (isRivenKind(name) && !rank ? `${name} (Veiled)` : name);
