// Shared strict contracts across Simulation (Subagent A), Three.js Render (Subagent B), and HUD UI (Subagent C)
// Zero THREE or DOM imports in this file so simulation modules can import it safely.

export type TeamId = 'player' | 'enemy';

export type ArchetypeId = 'Tank' | 'Assassin' | 'Archer' | 'Support';

export type AIBehaviorId =
  | 'GuardBehavior'
  | 'DiveBehavior'
  | 'KiteBehavior'
  | 'TetherHealBehavior';

export type CombatPhase = 'PLACEMENT' | 'COMBAT' | 'COMBAT_OVER';

/**
 * Axial coordinate (q, r) with implicit s = -q - r.
 * Mapped bijectively to flat-top offset coordinates (col, row):
 *   q = col
 *   r = row - Math.floor(col / 2)
 */
export interface AxialCoord {
  q: number;
  r: number;
}

export interface CubeCoord {
  q: number;
  r: number;
  s: number;
}

export interface OffsetCoord {
  col: number;
  row: number;
}

export interface WorldVec2 {
  x: number;
  z: number;
}

export interface WorldVec3 {
  x: number;
  y: number;
  z: number;
}

export interface UnitStatsConfig {
  baseHP: number;
  baseAttack: number;
  attackRange: number;
  initiative: number;
  moveCooldownTicks: number;
  attackCooldownTicks: number;
  maxMana: number;
  aggroWeight: number;
  kiteCooldownTicks?: number;
  passiveManaPerTick?: number;
}

export interface UnitAbilityConfig {
  id: string;
  name: string;
  description: string;
  barrierPct?: number;
  durationTicks?: number;
  tauntRadius?: number;
  damageMultiplier?: number;
  healPerUnit?: number;
}

export interface UnitVisualConfig {
  primaryColor: string;
  accentColor: string;
  shape: 'shield_knight' | 'twin_dagger' | 'ranger_bow' | 'cleric_staff';
  scale: number;
  glbUrl?: string;
}

export interface UnitDefinition {
  id: string;
  name: string;
  archetype: ArchetypeId;
  aiBehavior: AIBehaviorId;
  defaultStackSize: number;
  stats: UnitStatsConfig;
  ability: UnitAbilityConfig;
  visuals: UnitVisualConfig;
}

export type ArtifactHookType =
  | 'onCombatStart'
  | 'onTick'
  | 'onBeforeAttack'
  | 'onHit'
  | 'onTakeDamage'
  | 'onKill'
  | 'onDeath';

export interface ArtifactDefinition {
  id: string;
  name: string;
  hook: ArtifactHookType;
  icon: string;
  color: string;
  description: string;
  params: {
    lifestealRatio?: number;
    totalMaxHpPct?: number;
    durationTicks?: number;
    reflectRatio?: number;
    meleeOnly?: boolean;
    reviveCountOnKill?: number;
  };
}

export interface InitialUnitPlacement {
  unitDefId: string;
  stackSize: number;
  col: number;
  row: number;
  artifacts?: string[];
}

export interface BenchUnitConfig {
  benchInstanceId: string;
  unitDefId: string;
  stackSize: number;
}

export interface ArenaDefinition {
  id: string;
  name: string;
  cols: number;
  rows: number;
  hexRadius: number;
  hexHeight: number;
  playerZoneRows: number[];
  enemyZoneRows: number[];
  maxArtifactsPerStack: number;
  simTickMs: number;
  manaOnAttack: number;
  manaOnDamage: number;
  initialPlayerPlacements: InitialUnitPlacement[];
  initialPlayerBench: BenchUnitConfig[];
  initialArtifactBench: string[];
  initialEnemyPlacements: InitialUnitPlacement[];
}

export interface BurnStackStatus {
  sourceUnitId: string;
  damagePerTick: number;
  remainingTicks: number;
}

export interface UnitSnapshot {
  id: string;
  defId: string;
  name: string;
  teamId: TeamId;
  archetype: ArchetypeId;
  aiBehavior: AIBehaviorId;
  hex: AxialCoord;
  col: number;
  row: number;
  initialStackSize: number;
  currentStackSize: number;
  baseHP: number;
  baseAttack: number;
  maxPoolHP: number;
  currentPoolHP: number;
  barrierHP: number;
  mana: number;
  maxMana: number;
  attackRange: number;
  initiative: number;
  actionCooldown: number;
  kiteCooldown: number;
  tauntedByUnitId: string | null;
  tauntRemainingTicks: number;
  shieldRemainingTicks: number;
  burnStacks: BurnStackStatus[];
  equippedArtifactIds: string[];
  isAlive: boolean;
  visuals: UnitVisualConfig;
}

// ==========================================
// Strictly Typed EventBus Payload Map
// ==========================================
export interface GameEventMap {
  PHASE_CHANGED: {
    phase: CombatPhase;
    tick: number;
  };
  BOARD_RESET: {
    units: UnitSnapshot[];
  };
  UNIT_SPAWNED: {
    unit: UnitSnapshot;
  };
  UNIT_REMOVED: {
    unitId: string;
  };
  UNIT_REPOSITIONED: {
    unit: UnitSnapshot;
    fromHex: AxialCoord;
    toHex: AxialCoord;
  };
  ARTIFACT_EQUIPPED: {
    unit: UnitSnapshot;
    artifactId: string;
  };
  ARTIFACT_UNEQUIPPED: {
    unit: UnitSnapshot;
    artifactId: string;
  };
  TICK_STARTED: {
    tick: number;
  };
  TICK_COMPLETED: {
    tick: number;
    units: UnitSnapshot[];
  };
  UNIT_MOVED: {
    tick: number;
    unitId: string;
    unitName: string;
    teamId: TeamId;
    fromHex: AxialCoord;
    toHex: AxialCoord;
    reason: 'advance' | 'flank' | 'kite' | 'tether';
  };
  UNIT_ATTACKED: {
    tick: number;
    attackerId: string;
    attackerName: string;
    attackerTeam: TeamId;
    targetId: string;
    targetName: string;
    fromHex: AxialCoord;
    toHex: AxialCoord;
    distance: number;
    rawDamage: number;
  };
  ABILITY_CAST: {
    tick: number;
    casterId: string;
    casterName: string;
    casterTeam: TeamId;
    abilityId: string;
    abilityName: string;
    targetId: string;
    targetName: string;
    fromHex: AxialCoord;
    toHex: AxialCoord;
    value: number;
    description: string;
  };
  ARTIFACT_TRIGGERED: {
    tick: number;
    ownerId: string;
    ownerName: string;
    artifactId: string;
    artifactName: string;
    hook: ArtifactHookType;
    targetId: string;
    targetName: string;
    value: number;
    description: string;
  };
  DAMAGE_DEALT: {
    tick: number;
    sourceId: string;
    sourceName: string;
    targetId: string;
    targetName: string;
    targetTeam: TeamId;
    damage: number;
    barrierAbsorbed: number;
    hpDamage: number;
    damageType: 'physical' | 'ability' | 'burn' | 'thorns';
    remainingPoolHP: number;
    remainingBarrierHP: number;
  };
  UNIT_HEALED: {
    tick: number;
    sourceId: string;
    sourceName: string;
    targetId: string;
    targetName: string;
    healAmount: number;
    newPoolHP: number;
    newStackSize: number;
    reason: 'lifesteal' | 'mend_stack' | 'soul_harvest';
  };
  STACK_COUNT_CHANGED: {
    tick: number;
    unitId: string;
    unitName: string;
    teamId: TeamId;
    previousStackSize: number;
    newStackSize: number;
    delta: number;
  };
  UNIT_DIED: {
    tick: number;
    unitId: string;
    unitName: string;
    teamId: TeamId;
    killerId: string;
    killerName: string;
    hex: AxialCoord;
  };
  COMBAT_ENDED: {
    tick: number;
    winner: TeamId | 'draw';
    survivingUnits: UnitSnapshot[];
  };
  AI_DECISION_LOG: {
    tick: number;
    unitId: string;
    unitName: string;
    archetype: ArchetypeId;
    message: string;
  };
  // Phase 2: Overworld & Town Economy Events
  GAME_MODE_CHANGED: {
    mode: GameMode;
    activeEncounterId: string | null;
  };
  OVERWORLD_STATE_CHANGED: {
    snapshot: OverworldSnapshot;
  };
  HERO_MOVED_OVERWORLD: {
    fromHex: AxialCoord;
    toHex: AxialCoord;
    path: AxialCoord[];
    remainingMP: number;
  };
  OVERWORLD_POI_VISITED: {
    poi: OverworldPOISnapshot;
    message: string;
    rewardGold?: number;
    rewardCrystals?: number;
    rewardArtifactId?: string;
    recruitedUnitDefId?: string;
    recruitedCount?: number;
  };
  OVERWORLD_DAY_ADVANCED: {
    day: number;
    week: number;
    isNewWeek: boolean;
    goldIncome: number;
    crystalIncome: number;
    message: string;
  };
  OVERWORLD_ENCOUNTER_TRIGGERED: {
    poi: OverworldPOISnapshot;
  };
}

// ==========================================
// Phase 2: Overworld, Hero & Town Economy Contracts
// ==========================================
export type GameMode = 'OVERWORLD' | 'ARENA';

export type OverworldTerrainType =
  | 'grass'
  | 'road'
  | 'forest'
  | 'water'
  | 'mountain'
  | 'citadel'
  | 'corrupted'
  | 'dirt'
  | 'snow'
  | 'swamp'
  | 'desert'
  | 'beach';

export type OverworldScenarioId =
  | 'valley_campaign'
  | 'broken_alliance'
  | 'random_map';

export interface MonsterZOCTile {
  col: number;
  row: number;
  monsterPoiId: string;
}

export interface CameraViewportNormalized {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}

export interface EditorGhostPreview {
  col: number;
  row: number;
  brushSize?: 1 | 2 | 3;
  footprintOffsets?: Array<{ dCol: number; dRow: number }>;
  valid: boolean;
  isStayFront?: boolean;
}

export type OverworldPOIType =
  | 'town'
  | 'dwelling'
  | 'mine_gold'
  | 'mine_crystal'
  | 'treasure_chest'
  | 'shrine_artifact'
  | 'enemy_army';

export interface HeroArmyStack {
  slotIndex: number;
  unitDefId: string;
  stackSize: number;
  equippedArtifactIds: string[];
  preferredCol?: number;
  preferredRow?: number;
}

export interface HeroSnapshot {
  id: string;
  name: string;
  title: string;
  level: number;
  xp: number;
  xpToNextLevel: number;
  col: number;
  row: number;
  hex: AxialCoord;
  movementPoints: number;
  maxMovementPoints: number;
  gold: number;
  crystals: number;
  army: HeroArmyStack[];
  discoveredArtifactIds: string[];
  glbUrl: string;
}

export interface TownDwellingConfig {
  id: string;
  name: string;
  unitDefId: string;
  tier: number;
  builtByDefault: boolean;
  buildCostGold: number;
  buildCostCrystals: number;
  recruitCostGoldPerUnit: number;
  recruitCostCrystalsPerUnit: number;
  weeklyGrowth: number;
  initialAvailable: number;
  description: string;
}

export interface TownDwellingSnapshot extends TownDwellingConfig {
  isBuilt: boolean;
  availableCount: number;
  bonusGrowth: number;
}

export interface OverworldTileConfig {
  col: number;
  row: number;
  terrain: OverworldTerrainType;
  moveCost: number;
  passable: boolean;
  tilIndex?: number;
  flipX?: boolean;
  flipY?: boolean;
  roadIndex?: number;
  passabilityMask?: number;
}

export interface OverworldPOIConfig {
  id: string;
  name: string;
  type: OverworldPOIType;
  col: number;
  row: number;
  description: string;
  icon: string;
  spriteVariant?:
    | 'windmill'
    | 'campfire'
    | 'observatory'
    | 'pile_gold'
    | 'pile_crystal'
    | 'pile_wood'
    | 'pile_ore'
    | 'pile_gems'
    | 'relic_aegis'
    | 'relic_cinderblade'
    | 'relic_vampiric'
    | 'relic_soul_harvester';
  monsterSpriteKey?:
    | 'pikeman'
    | 'archer'
    | 'raider'
    | 'cavalry'
    | 'mage'
    | 'lich'
    | 'umbral'
    | 'dreadlord';
  isStayFront?: boolean;
  scoutRadius?: number;
  // Optional type-specific fields
  dwellingUnitDefId?: string;
  dwellingFreeRecruits?: number;
  dwellingBonusGrowth?: number;
  dailyGoldIncome?: number;
  dailyCrystalIncome?: number;
  chestGoldReward?: number;
  chestXpReward?: number;
  artifactId?: string;
  enemyStacks?: InitialUnitPlacement[];
  enemyDifficulty?: 'Normal' | 'Elite' | 'Boss';
  victoryGoldReward?: number;
  victoryCrystalsReward?: number;
  victoryXpReward?: number;
  victoryArtifactId?: string;
}

export interface OverworldPOISnapshot extends OverworldPOIConfig {
  hex: AxialCoord;
  owner: 'player' | 'neutral' | 'enemy';
  visited: boolean;
  defeated: boolean;
}

export interface OverworldDefinition {
  id: string;
  name: string;
  subtitle: string;
  cols: number;
  rows: number;
  hexRadius: number;
  staticMapUrl?: string;
  fogOfWarEnabled?: boolean;
  startingHero: {
    id: string;
    name: string;
    title: string;
    col: number;
    row: number;
    maxMovementPoints: number;
    startingGold: number;
    startingCrystals: number;
    glbUrl: string;
    initialArmy: HeroArmyStack[];
    initialArtifacts: string[];
  };
  town: {
    id: string;
    name: string;
    baseDailyGold: number;
    dwellings: TownDwellingConfig[];
  };
  tiles: OverworldTileConfig[];
  pois: OverworldPOIConfig[];
}

export interface OverworldSnapshot {
  id: string;
  name: string;
  subtitle: string;
  cols: number;
  rows: number;
  hexRadius: number;
  day: number;
  week: number;
  dailyGoldIncome: number;
  dailyCrystalIncome: number;
  hero: HeroSnapshot;
  townName: string;
  dwellings: TownDwellingSnapshot[];
  tiles: OverworldTileConfig[];
  pois: OverworldPOISnapshot[];
  activeEncounterId: string | null;
  staticMapUrl?: string;
  fogOfWarEnabled: boolean;
  exploredTiles: string[];
  zocTiles: MonsterZOCTile[];
  blockedFootprintTiles: string[];
}

