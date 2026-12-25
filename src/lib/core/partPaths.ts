// The two paths a part goes by: the part itself, which is what the catalog lists as an item's
// component, and the blueprint it is built from, which is what the inventory and the Foundry hold
// until it is claimed. The game's published recipes pair them; nearly always the blueprint is the
// part's own path with "Blueprint" at its end ("…ChassisComponent" and "…ChassisBlueprint").

/** Folders whose parts and blueprints live apart: the part's side, then the blueprint's. */
const FOLDERS: [string, string][] = [
  ["/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/Mechs/", "/Lotus/Types/Recipes/DeimosRecipes/Mechs/"],
  ["/Lotus/Types/Friendly/Pets/MoaPets/MoaPetParts/", "/Lotus/Types/Recipes/MoaPetParts/"],
  ["/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetParts/", "/Lotus/Types/Recipes/ZanukaPetParts/"],
];
/** Words the game spells one way in the part and another in its blueprint: Bonewidow's parts, the Ambassador's. */
const WORDS: [RegExp, string][] = [
  [/\/Thanomech(?=\w*$)/, "/Thanotech"],
  [/\/WeaponParts\/CrpArSniper(?=(?:Barrel|Receiver|Stock)$)/, "/WeaponParts/Ambassador"],
];

/** The blueprint a part is built from, by the part's path. A blueprint's own path is given back as it is. */
export function blueprintOf(part: string): string {
  if (/Blueprint$/.test(part)) return part;
  let p = part;
  for (const [from, to] of FOLDERS) if (p.startsWith(from)) p = to + p.slice(from.length);
  for (const [word, as] of WORDS) p = p.replace(word, as);
  return `${p.replace(/(?:Component|(?<=\/(?:Mechs|WeaponParts)\/\w+)Item)$/, "")}Blueprint`;
}
