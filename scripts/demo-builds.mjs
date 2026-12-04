// The demo account's saved builds: invented like the rest of demo/, for the pictures and the sweep,
// which put them in the settings of their own throwaway browser (help-shots.mjs, ui-sweep.mjs); the
// demo's files hold no settings. A mix a player could have: their own builds and a few pasted ones,
// on ten items (two on Chroma), one for a warframe the account hasn't got, one complete and some
// far off, one needing more Endo and credits than the account holds. tests/yourBuilds.test.ts reads them
// against the demo's inventory.

const W = "/Lotus/Upgrades/Mods/Warframe/";
const M = {
  corrosiveProjection: "/Lotus/Upgrades/Mods/Aura/EnemyArmorReductionAuraMod",
  energySiphon: "/Lotus/Upgrades/Mods/Aura/PlayerEnergyRegenAuraMod",
  steelCharge: "/Lotus/Upgrades/Mods/Aura/PlayerMeleeAuraMod",
  intensify: `${W}AvatarAbilityStrengthMod`,
  transientFortitude: `${W}DualStat/CorruptedPowerStrengthPowerDurationWarframe`,
  blindRage: `${W}DualStat/CorruptedPowerEfficiencyWarframe`,
  overextended: `${W}DualStat/CorruptedRangePowerWarframe`,
  primedFlow: `${W}Expert/AvatarPowerMaxModExpert`,
  primedContinuity: `${W}Expert/AvatarAbilityDurationModExpert`,
  primedSureFooted: `${W}Expert/AvatarKnockdownResistanceModExpert`,
  streamline: `${W}AvatarAbilityEfficiencyMod`,
  stretch: `${W}AvatarAbilityRangeMod`,
  vitality: `${W}AvatarHealthMaxMod`,
  steelFiber: `${W}AvatarArmourMod`,
  redirection: `${W}AvatarShieldMaxMod`,
  rollingGuard: `${W}AvatarInvulnOnRollMod`,
  archonStretch: `${W}Kahl/KahlAvatarAbilityRangeMod`,
  archonIntensify: `${W}Kahl/KahlAvatarAbilityStrengthMod`,
  adaptation: "/Lotus/Upgrades/Mods/Nemesis/AvatarSentientArmourMod",
  augurSecrets: "/Lotus/Upgrades/Mods/Sets/Augur/WarframeAugurSecretsMod",
  primedPointBlank: "/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponDamageAmountModExpert",
  hellsChamber: "/Lotus/Upgrades/Mods/Shotgun/WeaponFireIterationsMod",
  primedRavage: "/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponCritDamageModExpert",
  primedChargedShell: "/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponElectricityDamageModExpert",
  blunderbuss: "/Lotus/Upgrades/Mods/Shotgun/WeaponCritChanceMod",
  seekingForce: "/Lotus/Upgrades/Mods/Shotgun/WeaponPunctureDepthMod",
  toxicBarrage: "/Lotus/Upgrades/Mods/Shotgun/DualStat/PoisonEventShotgunMod",
  shotgunElementalist: "/Lotus/Upgrades/Mods/Shotgun/ShotgunStatusDamageDuoMod",
  serration: "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod",
  splitChamber: "/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsMod",
  vitalSense: "/Lotus/Upgrades/Mods/Rifle/WeaponCritDamageMod",
  heavyCaliber: "/Lotus/Upgrades/Mods/Rifle/DualStat/CorruptedDamageRecoilRifle",
  galvanizedAptitude: "/Lotus/Upgrades/Mods/Rifle/WeaponStatusChanceSPMod",
  primedBaneOfGrineer: "/Lotus/Upgrades/Mods/Rifle/Expert/PrimedWeaponFactionDamageGrineer",
  primedCryoRounds: "/Lotus/Upgrades/Mods/Rifle/Expert/WeaponFreezeDamageModExpert",
  primedFastHands: "/Lotus/Upgrades/Mods/Rifle/Expert/WeaponReloadSpeedModExpert",
  hornetStrike: "/Lotus/Upgrades/Mods/Pistol/WeaponDamageAmountMod",
  primedTargetCracker: "/Lotus/Upgrades/Mods/Pistol/Expert/PrimedWeaponCritDamageMod",
  galvanizedShot: "/Lotus/Upgrades/Mods/Pistol/WeaponStatusChanceSPMod",
  lethalTorrent: "/Lotus/Upgrades/Mods/Pistol/DualStat/GrinderMod",
  barrelDiffusion: "/Lotus/Upgrades/Mods/Pistol/WeaponFireIterationsMod",
  primedPistolGambit: "/Lotus/Upgrades/Mods/Pistol/Expert/WeaponCritChanceModBeginnerExpert",
  primedHeatedCharge: "/Lotus/Upgrades/Mods/Pistol/Expert/WeaponFireDamageModExpert",
  hydraulicCrosshairs: "/Lotus/Upgrades/Mods/Pistol/Event/CritChanceWhileAimingPistolMod",
  pressurePoint: "/Lotus/Upgrades/Mods/Melee/WeaponMeleeDamageOnHeavyKillMod",
  bloodRush: "/Lotus/Upgrades/Mods/Melee/Event/ComboCritChanceMod",
  conditionOverload: "/Lotus/Upgrades/Mods/Melee/WeaponDamageIfVictimProcActive",
  organShatter: "/Lotus/Upgrades/Mods/Melee/WeaponCritDamageMod",
  primedReach: "/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeRangeIncModExpert",
  gladiatorMight: "/Lotus/Upgrades/Mods/Sets/Gladiator/MeleeGladiatorMightMod",
  weepingWounds: "/Lotus/Upgrades/Mods/Melee/Event/ComboStatusChanceMod",
  feverStrike: "/Lotus/Upgrades/Mods/Melee/WeaponToxinDamageMod",
  moltAugmented: "/Lotus/Upgrades/CosmeticEnhancers/Offensive/PowerStrengthOnKill",
  energize: "/Lotus/Upgrades/CosmeticEnhancers/Utility/GolemArcaneRadialEnergyOnEnergyPickup",
  grace: "/Lotus/Upgrades/CosmeticEnhancers/Defensive/HealthRegenOnDamage",
  guardian: "/Lotus/Upgrades/CosmeticEnhancers/Defensive/ArmourOnDamage",
  merciless: "/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryDamageOnKill",
  deadhead: "/Lotus/Upgrades/CosmeticEnhancers/Offensive/SecondaryDamageOnNoMelee",
};
const ITEM = {
  chroma: "/Lotus/Powersuits/Dragon/Dragon",
  rhino: "/Lotus/Powersuits/Rhino/Rhino",
  volt: "/Lotus/Powersuits/Volt/Volt",
  citrine: "/Lotus/Powersuits/Geode/CitrinePrime",
  banshee: "/Lotus/Powersuits/Banshee/BansheePrime",
  saryn: "/Lotus/Powersuits/Saryn/SarynPrime",
  kuvaHek: "/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Hek/KuvaHekWeapon",
  latron: "/Lotus/Weapons/Tenno/Rifle/SemiAutoRifle",
  ballistica: "/Lotus/Weapons/Tenno/Pistols/PrimeBallistica/PrimeBallistica",
  atterax: "/Lotus/Weapons/Grineer/Melee/GrineerWhip/GrineerWhip",
};
const mods = (...names) => names.map((n) => ({ path: M[n] }));
const arcanes = (...names) => names.map((n) => ({ path: M[n] }));

/** [id, item, kind, title, source, days ago, slots, extra] */
const ROWS = [
  ["demo-chroma-vex", ITEM.chroma, "warframe", "Vex Armor", "mine", 1, { aura: M.corrosiveProjection, mods: mods("intensify", "transientFortitude", "blindRage", "primedFlow", "streamline", "stretch", "overextended", "vitality"), arcanes: arcanes("moltAugmented", "energize"), shards: [{ colour: "crimson", tauforged: false }, { colour: "crimson", tauforged: false }, { colour: "azure", tauforged: true }] }],
  ["demo-latron", ITEM.latron, "primary", "Grineer, Steel Path", "mine", 2, { mods: mods("serration", "splitChamber", "vitalSense", "primedBaneOfGrineer", "primedCryoRounds", "heavyCaliber", "galvanizedAptitude", "primedFastHands"), arcanes: arcanes("merciless") }],
  ["demo-hek", ITEM.kuvaHek, "primary", "Steel Path", "mine", 4, { mods: mods("primedPointBlank", "hellsChamber", "primedRavage", "primedChargedShell", "blunderbuss", "seekingForce", "toxicBarrage", "shotgunElementalist") }],
  ["demo-chroma-tank", ITEM.chroma, "warframe", "Chroma survival", "pasted", 6, { aura: M.corrosiveProjection, mods: mods("adaptation", "primedContinuity", "archonStretch", "primedSureFooted", "rollingGuard", "steelFiber", "redirection", "vitality"), arcanes: arcanes("guardian", "grace") }],
  ["demo-rhino", ITEM.rhino, "warframe", "Iron Skin", "mine", 9, { aura: M.steelCharge, mods: mods("steelFiber", "vitality", "intensify", "transientFortitude", "stretch", "primedContinuity", "adaptation", "redirection"), arcanes: arcanes("guardian") }],
  ["demo-ballistica", ITEM.ballistica, "secondary", "Chain crits", "mine", 12, { mods: mods("hornetStrike", "primedTargetCracker", "galvanizedShot", "lethalTorrent", "barrelDiffusion", "primedPistolGambit", "primedHeatedCharge", "hydraulicCrosshairs"), arcanes: arcanes("deadhead") }],
  ["demo-volt", ITEM.volt, "warframe", "Discharge", "mine", 15, { mods: mods("intensify", "transientFortitude", "blindRage", "primedFlow", "streamline", "overextended", "stretch", "primedContinuity"), arcanes: arcanes("energize", "moltAugmented") }],
  ["demo-atterax", ITEM.atterax, "melee", "Heavy attack", "pasted", 20, { mods: mods("pressurePoint", "bloodRush", "conditionOverload", "organShatter", "primedReach", "gladiatorMight", "weepingWounds", "feverStrike") }],
  ["demo-banshee", ITEM.banshee, "warframe", "Resonating Quake", "mine", 27, { aura: M.energySiphon, mods: mods("intensify", "transientFortitude", "blindRage", "primedFlow", "streamline", "stretch", "vitality", "archonIntensify"), arcanes: arcanes("energize", "grace") }],
  ["demo-citrine", ITEM.citrine, "warframe", "Crystal support", "mine", 34, { aura: M.corrosiveProjection, mods: mods("intensify", "primedContinuity", "stretch", "vitality", "streamline", "adaptation", "steelFiber", "augurSecrets"), arcanes: arcanes("grace") }],
  ["demo-saryn", ITEM.saryn, "warframe", "Spores, for later", "mine", 41, { aura: M.corrosiveProjection, mods: mods("intensify", "transientFortitude", "primedContinuity", "stretch", "overextended", "vitality", "streamline", "primedFlow"), arcanes: arcanes("moltAugmented", "energize") }],
];

/** The demo's saved builds, as `settings.builds` keeps them, dated back from `now` (ms). */
export function demoBuilds(now = Date.now()) {
  const day = 86_400_000;
  return ROWS.map(([id, item, kind, title, source, ago, slots]) => ({ id, item, kind, title, source, mods: [], arcanes: [], shards: [], ...slots, ...(slots.aura ? { aura: { path: slots.aura } } : {}), importedAt: now - ago * day - 3_600_000 * (ago % 5) }));
}
