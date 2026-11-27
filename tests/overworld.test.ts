import { describe, expect, it } from 'vitest';
import brokenAllianceRaw from '../src/data/broken_alliance.json';
import { EventBus } from '../src/core/EventBus';
import { PRNG } from '../src/core/PRNG';
import { axialToOffset, offsetToAxial } from '../src/math/HexMath';
import { HeroState } from '../src/overworld/HeroState';
import {
  computeAutoTileIndices,
  generateProceduralOverworld,
} from '../src/overworld/MapGenerator';
import { OverworldManager } from '../src/overworld/OverworldManager';
import {
  canStepBetweenTiles,
  computeMonsterZOC,
  DIR_E,
  DIR_N,
  DIR_NE,
  DIR_NW,
  DIR_S,
  DIR_SE,
  DIR_SW,
  DIR_W,
  DIRECTION_BOTTOM_GATE,
  getCompassDir,
  getOppositeDir,
  isStayFrontPOI,
} from '../src/overworld/PassabilityEngine';
import { TownEconomyManager } from '../src/overworld/TownEconomyManager';
import { CombatManager } from '../src/sim/CombatManager';
import {
  ArenaDefinition,
  ArtifactDefinition,
  OverworldDefinition,
  UnitDefinition,
  UnitSnapshot,
} from '../src/types/contracts';

function createTestOverworldDef(): OverworldDefinition {
  return {
    id: 'test_overworld',
    name: 'Crownlands of Solaris',
    subtitle: 'Kingdom of Haven & The Corrupted Marches',
    cols: 10,
    rows: 8,
    hexRadius: 1.0,
    startingHero: {
      id: 'hero_lord_vaelen',
      name: 'Lord Vaelen',
      title: 'High Marshal of Haven',
      col: 1,
      row: 1,
      maxMovementPoints: 8,
      startingGold: 1500,
      startingCrystals: 4,
      glbUrl: '/assets/models/hero_paladin.glb',
      initialArmy: [
        {
          slotIndex: 0,
          unitDefId: 'aegis_vanguard',
          stackSize: 12,
          equippedArtifactIds: ['aegis_of_thorns'],
          preferredCol: 2,
          preferredRow: 3,
        },
        {
          slotIndex: 1,
          unitDefId: 'sylvan_marksman',
          stackSize: 14,
          equippedArtifactIds: [],
          preferredCol: 1,
          preferredRow: 0,
        },
      ],
      initialArtifacts: ['aegis_of_thorns', 'vampiric_banner'],
    },
    town: {
      id: 'haven_citadel',
      name: 'Haven Citadel',
      baseDailyGold: 500,
      dwellings: [
        {
          id: 'dwelling_barracks',
          name: 'Royal Guardhouse',
          unitDefId: 'aegis_vanguard',
          tier: 1,
          builtByDefault: true,
          buildCostGold: 0,
          buildCostCrystals: 0,
          recruitCostGoldPerUnit: 65,
          recruitCostCrystalsPerUnit: 0,
          weeklyGrowth: 8,
          initialAvailable: 10,
          description: 'Trains Aegis Vanguard frontline shield knights.',
        },
        {
          id: 'dwelling_archery',
          name: 'Sunlit Archery',
          unitDefId: 'sylvan_marksman',
          tier: 2,
          builtByDefault: true,
          buildCostGold: 400,
          buildCostCrystals: 0,
          recruitCostGoldPerUnit: 55,
          recruitCostCrystalsPerUnit: 0,
          weeklyGrowth: 10,
          initialAvailable: 12,
          description: 'Trains Sylvan Marksmen ranged archers.',
        },
        {
          id: 'dwelling_sanctum',
          name: 'Cathedral of Light',
          unitDefId: 'luminary_cleric',
          tier: 3,
          builtByDefault: false,
          buildCostGold: 600,
          buildCostCrystals: 2,
          recruitCostGoldPerUnit: 95,
          recruitCostCrystalsPerUnit: 0,
          weeklyGrowth: 5,
          initialAvailable: 6,
          description: 'Construct to recruit Luminary Cleric healers.',
        },
      ],
    },
    tiles: [
      { col: 1, row: 1, terrain: 'citadel', moveCost: 1, passable: true },
      { col: 2, row: 1, terrain: 'road', moveCost: 1, passable: true },
      { col: 3, row: 1, terrain: 'road', moveCost: 1, passable: true },
      { col: 4, row: 1, terrain: 'forest', moveCost: 2, passable: true },
      { col: 2, row: 3, terrain: 'grass', moveCost: 1, passable: true },
      { col: 5, row: 2, terrain: 'mountain', moveCost: 99, passable: false },
      { col: 6, row: 2, terrain: 'corrupted', moveCost: 1, passable: true },
    ],
    pois: [
      {
        id: 'poi_haven_citadel',
        name: 'Haven Citadel',
        type: 'town',
        col: 1,
        row: 1,
        description: 'Capital stronghold of Haven.',
        icon: '🏰',
      },
      {
        id: 'poi_gold_mine',
        name: 'Sunstone Gold Mine',
        type: 'mine_gold',
        col: 3,
        row: 1,
        description: 'Yields +250 Gold per day.',
        icon: '⛏️',
        dailyGoldIncome: 250,
      },
      {
        id: 'poi_ranger_lodge',
        name: 'Emerald Ranger Outpost',
        type: 'dwelling',
        col: 4,
        row: 1,
        description: 'Recruits 4 Sylvan Marksmen for free and +3 weekly growth.',
        icon: '🏹',
        dwellingUnitDefId: 'sylvan_marksman',
        dwellingFreeRecruits: 4,
        dwellingBonusGrowth: 3,
      },
      {
        id: 'poi_relic_shrine',
        name: 'Reliquary of the Harvester',
        type: 'shrine_artifact',
        col: 2,
        row: 3,
        description: 'Bestows the Soul Harvester relic.',
        icon: '⛩️',
        artifactId: 'soul_harvester',
      },
      {
        id: 'poi_corrupted_vanguard',
        name: 'Dread Warlord Pack',
        type: 'enemy_army',
        col: 6,
        row: 2,
        description: 'Hostile warband guarding the eastern ridge.',
        icon: '⚔️',
        enemyDifficulty: 'Elite',
        enemyStacks: [
          { unitDefId: 'aegis_vanguard', stackSize: 10, col: 3, row: 4 },
        ],
        victoryGoldReward: 750,
        victoryCrystalsReward: 2,
        victoryXpReward: 120,
        victoryArtifactId: 'cinderblade',
      },
    ],
  };
}

describe('HeroState Overworld Army & Progression', () => {
  it('merges identical troop stacks via addOrMergeTroopStack and allocates new slots for distinct units', () => {
    const def = createTestOverworldDef();
    const hero = new HeroState(def.startingHero);

    expect(hero.army).toHaveLength(2);
    expect(hero.army[0].unitDefId).toBe('aegis_vanguard');
    expect(hero.army[0].stackSize).toBe(12);

    // Recruiting more aegis_vanguard merges into slot 0 instead of creating a duplicate slot
    const merged = hero.addOrMergeTroopStack('aegis_vanguard', 5);
    expect(merged.slotIndex).toBe(0);
    expect(merged.stackSize).toBe(17);
    expect(hero.army).toHaveLength(2);

    // Recruiting a new unit type creates slot 2
    const added = hero.addOrMergeTroopStack('luminary_cleric', 6, {
      col: 3,
      row: 1,
    });
    expect(added.slotIndex).toBe(2);
    expect(added.stackSize).toBe(6);
    expect(added.preferredCol).toBe(3);
    expect(added.preferredRow).toBe(1);
    expect(hero.army).toHaveLength(3);
  });

  it('spends resources, levels up on XP threshold, and persists post-combat casualties', () => {
    const def = createTestOverworldDef();
    const hero = new HeroState(def.startingHero);

    expect(hero.spendResources(2000, 0)).toBe(false);
    expect(hero.spendResources(500, 2)).toBe(true);
    expect(hero.gold).toBe(1000);
    expect(hero.crystals).toBe(2);

    // Gain 120 XP -> levels up from 1 to 2, +1 maxMovementPoints, xpToNextLevel becomes 250
    const lvlRes = hero.gainXp(120);
    expect(lvlRes.leveledUp).toBe(true);
    expect(lvlRes.newLevel).toBe(2);
    expect(hero.maxMovementPoints).toBe(9);
    expect(hero.xp).toBe(20);
    expect(hero.xpToNextLevel).toBe(250);

    // Post-combat casualty sync
    const survivingSnapshots: UnitSnapshot[] = [
      {
        id: 'player_aegis_vanguard_1',
        defId: 'aegis_vanguard',
        name: 'Aegis Vanguard',
        teamId: 'player',
        archetype: 'Tank',
        aiBehavior: 'GuardBehavior',
        hex: offsetToAxial(2, 3),
        col: 2,
        row: 3,
        initialStackSize: 12,
        currentStackSize: 8, // 4 casualties suffered in battle
        baseHP: 60,
        baseAttack: 8,
        maxPoolHP: 720,
        currentPoolHP: 460,
        barrierHP: 0,
        mana: 40,
        maxMana: 100,
        attackRange: 1,
        initiative: 5,
        actionCooldown: 0,
        kiteCooldown: 0,
        tauntedByUnitId: null,
        tauntRemainingTicks: 0,
        shieldRemainingTicks: 0,
        burnStacks: [],
        equippedArtifactIds: ['aegis_of_thorns'],
        isAlive: true,
        visuals: {
          primaryColor: '#3b82f6',
          accentColor: '#fbbf24',
          shape: 'shield_knight',
          scale: 1,
        },
      },
    ];

    hero.syncFromArenaPlacements(survivingSnapshots);
    expect(hero.army).toHaveLength(1);
    expect(hero.army[0].unitDefId).toBe('aegis_vanguard');
    expect(hero.army[0].stackSize).toBe(8);
    expect(hero.army[0].equippedArtifactIds).toEqual(['aegis_of_thorns']);

    // Total wipeout provides fallback royal_pikeman x4 so player is never soft-locked
    hero.syncFromArenaPlacements([]);
    expect(hero.army).toHaveLength(1);
    expect(hero.army[0].unitDefId).toBe('royal_pikeman');
    expect(hero.army[0].stackSize).toBe(4);
  });
});

describe('TownEconomyManager Haven Citadel Recruitment & Growth', () => {
  it('constructs unbuilt dwellings, recruits troops with Gold/Crystal deduction, and triggers weekly growth', () => {
    const def = createTestOverworldDef();
    const hero = new HeroState(def.startingHero);
    const town = new TownEconomyManager(def.town);

    // Cathedral of Light starts unbuilt
    const sanctumBefore = town.getDwelling('dwelling_sanctum')!;
    expect(sanctumBefore.isBuilt).toBe(false);
    expect(
      town.recruitUnits('dwelling_sanctum', 2, hero).success
    ).toBe(false);

    // Construct Cathedral of Light (costs 600 Gold, 2 Crystals)
    const buildRes = town.buildDwelling('dwelling_sanctum', hero);
    expect(buildRes.success).toBe(true);
    expect(hero.gold).toBe(900);
    expect(hero.crystals).toBe(2);

    const sanctumAfter = town.getDwelling('dwelling_sanctum')!;
    expect(sanctumAfter.isBuilt).toBe(true);
    expect(sanctumAfter.availableCount).toBe(6);

    // Recruit 4 Luminary Clerics (4 * 95 = 380 Gold)
    const recRes = town.recruitUnits('dwelling_sanctum', 4, hero);
    expect(recRes.success).toBe(true);
    expect(recRes.recruited).toBe(4);
    expect(hero.gold).toBe(520);
    expect(town.getDwelling('dwelling_sanctum')!.availableCount).toBe(2);
    expect(
      hero.army.find((s) => s.unitDefId === 'luminary_cleric')?.stackSize
    ).toBe(4);

    // Trigger weekly growth (+5 base growth for sanctum)
    town.triggerWeeklyGrowth();
    expect(town.getDwelling('dwelling_sanctum')!.availableCount).toBe(7);
  });
});

describe('OverworldManager Movement, POI Capture, Day/Week Cycle & Encounters', () => {
  it('paths around impassable mountains, consumes MP, captures mines/dwellings/shrines, and advances to Week 2', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    overworld.loadOverworld(createTestOverworldDef());

    // Path from (1,1) to Sunstone Gold Mine at (3,1)
    const pathPreview = overworld.findOverworldPath(3, 1);
    expect(pathPreview.path.length).toBe(2);
    expect(pathPreview.totalCost).toBe(2);

    const moveMine = overworld.moveHeroTo(3, 1);
    expect(moveMine.moved).toBe(true);
    expect(moveMine.visitedPOI?.id).toBe('poi_gold_mine');
    expect(overworld.hero.movementPoints).toBe(6);
    // +250 immediate capture bonus on top of 1500 starting gold
    expect(overworld.hero.gold).toBe(1750);
    expect(overworld.getDailyIncome().goldIncome).toBe(750); // 500 base + 250 mine

    // Move into forest Outpost Dwelling at (4,1) (cost 2 MP)
    const moveDwelling = overworld.moveHeroTo(4, 1);
    expect(moveDwelling.moved).toBe(true);
    expect(moveDwelling.visitedPOI?.id).toBe('poi_ranger_lodge');
    expect(overworld.hero.movementPoints).toBe(4);
    // Sylvan marksman stack merged +4 free recruits (14 -> 18)
    const marksmanStack = overworld.hero.army.find(
      (s) => s.unitDefId === 'sylvan_marksman'
    )!;
    expect(marksmanStack.stackSize).toBe(18);
    // Town archery dwelling also gained +3 bonusGrowth and +3 immediate available
    const archery = overworld.townEconomy.getDwelling('dwelling_archery')!;
    expect(archery.bonusGrowth).toBe(3);
    expect(archery.availableCount).toBe(15);

    // End days until Day 8 (Week 2)
    for (let d = 0; d < 7; d++) {
      overworld.endDayTurn();
    }
    expect(overworld.day).toBe(8);
    expect(overworld.week).toBe(2);
    // Archery grew by weeklyGrowth (10) + bonusGrowth (3) = +13 -> 28 available
    expect(
      overworld.townEconomy.getDwelling('dwelling_archery')!.availableCount
    ).toBe(28);
  });

  it('claims Relic Shrines, triggers Enemy Army combat encounters, and awards post-combat spoils', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    overworld.loadOverworld(createTestOverworldDef());

    // Visit Relic Shrine at (2, 3)
    const shrineMove = overworld.moveHeroTo(2, 3);
    expect(shrineMove.moved).toBe(true);
    expect(overworld.hero.discoveredArtifactIds).toContain('soul_harvester');

    // Restore MP and march to Enemy Army at (6, 2)
    overworld.endDayTurn();
    const encounterMove = overworld.moveHeroTo(6, 2);
    expect(encounterMove.moved).toBe(true);
    expect(encounterMove.triggeredEncounter?.id).toBe('poi_corrupted_vanguard');
    expect(overworld.activeEncounterId).toBe('poi_corrupted_vanguard');

    // Resolve victory
    const resolution = overworld.resolveActiveEncounter('player', [
      {
        id: 'player_aegis_vanguard_1',
        defId: 'aegis_vanguard',
        name: 'Aegis Vanguard',
        teamId: 'player',
        archetype: 'Tank',
        aiBehavior: 'GuardBehavior',
        hex: offsetToAxial(2, 3),
        col: 2,
        row: 3,
        initialStackSize: 12,
        currentStackSize: 11,
        baseHP: 60,
        baseAttack: 8,
        maxPoolHP: 720,
        currentPoolHP: 660,
        barrierHP: 0,
        mana: 0,
        maxMana: 100,
        attackRange: 1,
        initiative: 5,
        actionCooldown: 0,
        kiteCooldown: 0,
        tauntedByUnitId: null,
        tauntRemainingTicks: 0,
        shieldRemainingTicks: 0,
        burnStacks: [],
        equippedArtifactIds: ['aegis_of_thorns'],
        isAlive: true,
        visuals: {
          primaryColor: '#3b82f6',
          accentColor: '#fbbf24',
          shape: 'shield_knight',
          scale: 1,
        },
      },
    ]);

    expect(resolution.victory).toBe(true);
    expect(resolution.goldEarned).toBe(750);
    expect(resolution.crystalsEarned).toBe(2);
    expect(resolution.xpEarned).toBe(120);
    expect(resolution.artifactEarned).toBe('cinderblade');
    expect(overworld.activeEncounterId).toBeNull();
    expect(overworld.getPOIById('poi_corrupted_vanguard')?.defeated).toBe(true);
    expect(overworld.hero.discoveredArtifactIds).toContain('cinderblade');
    expect(overworld.hero.level).toBe(2);
  });

  it('supports 8-directional diagonal Square-Grid pathfinding while preventing corner-cutting through solid mountain pairs', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    overworld.loadOverworld(createTestOverworldDef());

    // Hero starts at (1, 1); moving diagonally to (2, 2) takes 1 diagonal step on the Square Grid
    const diagPreview = overworld.findOverworldPath(2, 2);
    expect(diagPreview.path).toHaveLength(1);
    expect(diagPreview.totalCost).toBe(1);

    // Moving from (1, 1) to Relic Shrine at (2, 3) takes 2 steps ((1,1) -> (2,2) -> (2,3))
    const shrinePreview = overworld.findOverworldPath(2, 3);
    expect(shrinePreview.path).toHaveLength(2);
    expect(shrinePreview.totalCost).toBe(2);
  });

  it('enforces multi-tile HoMM2 building collision footprints while keeping front entrance tiles reachable', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    overworld.loadOverworld(createTestOverworldDef());

    const buildingCollisions = overworld.getBuildingCollisionSet();
    // Haven Citadel at (1, 1) blocks its upper battlement tiles (0, 0), (1, 0), (2, 0)
    expect(buildingCollisions.has('1,0')).toBe(true);
    // Relic Shrine at (2, 3) blocks its western stone wing (1, 3) while keeping entrance (2, 3) open
    expect(buildingCollisions.has('1,3')).toBe(true);
    expect(buildingCollisions.has('2,3')).toBe(false);
    expect(overworld.findOverworldPath(1, 0).path).toHaveLength(0);
    expect(overworld.findOverworldPath(2, 3).path.length).toBeGreaterThan(0);
  });

  it('supports Map Editor terrain painting, POI placement, and Seeded Procedural Map Generation with 100% POI reachability', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    overworld.loadOverworld(createTestOverworldDef());

    // Paint a mountain at (2, 2) and verify it blocks (2, 2)
    overworld.paintTileTerrain(2, 2, 'mountain');
    expect(overworld.getTileAt(2, 2)?.passable).toBe(false);
    expect(overworld.findOverworldPath(2, 2).path).toHaveLength(0);

    // Place a new Crystal Cavern POI at (4, 3)
    overworld.placeOrReplacePOI({
      id: 'custom_crystal_mine',
      name: 'Custom Crystal Mine',
      type: 'mine_crystal',
      col: 4,
      row: 3,
      description: 'Editor-placed Crystal Mine.',
      icon: '💎',
      dailyCrystalIncome: 3,
    });
    expect(overworld.getPOIAt(4, 3)?.id).toBe('custom_crystal_mine');

    // Generate procedural maps for all 3 templates and verify key POIs are reachable from Hero start
    for (const tpl of ['valley', 'archipelago', 'citadel_war'] as const) {
      const gen = overworld.generateRandomMap(2026, tpl, 12, 10);
      expect(gen.cols).toBe(12);
      expect(gen.rows).toBe(10);
      expect(gen.pois.length).toBeGreaterThanOrEqual(8);

      const goldMine = gen.pois.find((p) => p.type === 'mine_gold')!;
      const pathToGold = overworld.findOverworldPath(goldMine.col, goldMine.row);
      expect(pathToGold.path.length).toBeGreaterThan(0);
    }
  });
});

describe('Soul Harvester onKill Artifact Hook', () => {
  it('revives up to 2 fallen units in the killer stack when wiping out an enemy stack', () => {
    const bus = new EventBus();
    const cm = new CombatManager(bus, new PRNG(77));

    const units: UnitDefinition[] = [
      {
        id: 'shadow_dancer',
        name: 'Shadow Dancer',
        archetype: 'Assassin',
        aiBehavior: 'DiveBehavior',
        defaultStackSize: 10,
        stats: {
          baseHP: 30,
          baseAttack: 20,
          attackRange: 1,
          initiative: 10,
          moveCooldownTicks: 1,
          attackCooldownTicks: 1,
          maxMana: 100,
          aggroWeight: 4,
        },
        ability: {
          id: 'umbral_strike',
          name: 'Umbral Execution',
          description: 'Deal 220% ability damage',
          damageMultiplier: 2.2,
        },
        visuals: {
          primaryColor: '#8b5cf6',
          accentColor: '#f43f5e',
          shape: 'twin_dagger',
          scale: 1,
        },
      },
    ];

    const artifacts: ArtifactDefinition[] = [
      {
        id: 'soul_harvester',
        name: 'Soul Harvester',
        hook: 'onKill',
        icon: '💀',
        color: '#a855f7',
        description: 'On Kill: Revives up to 2 fallen units in this stack.',
        params: { reviveCountOnKill: 2 },
      },
    ];

    const arena: ArenaDefinition = {
      id: 'soul_test_arena',
      name: 'Soul Test Arena',
      cols: 7,
      rows: 8,
      hexRadius: 1,
      hexHeight: 0.25,
      playerZoneRows: [0, 1, 2, 3],
      enemyZoneRows: [4, 5, 6, 7],
      maxArtifactsPerStack: 2,
      simTickMs: 250,
      manaOnAttack: 20,
      manaOnDamage: 15,
      initialPlayerPlacements: [
        {
          unitDefId: 'shadow_dancer',
          stackSize: 10,
          col: 3,
          row: 3,
          artifacts: ['soul_harvester'],
        },
      ],
      initialPlayerBench: [],
      initialArtifactBench: ['soul_harvester'],
      initialEnemyPlacements: [
        {
          unitDefId: 'shadow_dancer',
          stackSize: 2, // 60 HP total, will die in 1 hit from player's Shadow Dancer
          col: 3,
          row: 4,
        },
      ],
    };

    cm.loadArena(arena, units, artifacts);
    cm.startCombat(77);

    const killer = cm.getBoardState().getLivingUnits('player')[0];
    // Damage killer by 90 HP (3 units lost -> 7 units remaining out of 10)
    killer.applyDamage(90);
    expect(killer.currentStackSize).toBe(7);

    let soulHarvestHealed = 0;
    bus.on('UNIT_HEALED', (ev) => {
      if (ev.reason === 'soul_harvest') {
        soulHarvestHealed = ev.healAmount;
      }
    });

    cm.stepTick();

    // Soul Harvester heals 2 * baseHP (60 HP), reviving 2 fallen units (7 -> 9)!
    expect(soulHarvestHealed).toBe(60);
    expect(killer.currentStackSize).toBe(9);
  });
});

describe('Phase 4: PassabilityEngine, Monster ZOC, Stay-Front, FoW, Broken Alliance & Voronoi RMG', () => {
  it('enforces fheroes2 directional bottom gates (0x7C) and tall-building diagonal corner guards', () => {
    expect(DIRECTION_BOTTOM_GATE).toBe(0x7c);
    expect(getCompassDir(4, 4, 4, 3)).toBe(DIR_N);
    expect(getCompassDir(4, 4, 5, 3)).toBe(DIR_NE);
    expect(getCompassDir(4, 4, 3, 3)).toBe(DIR_NW);
    expect(getOppositeDir(DIR_N)).toBe(DIR_S);
    expect(getOppositeDir(DIR_NE)).toBe(DIR_SW);
    expect(getOppositeDir(DIR_E)).toBe(DIR_W);
    expect(getOppositeDir(DIR_SE)).toBe(DIR_NW);
    expect(getOppositeDir(DIR_W)).toBe(DIR_E);
    expect(getOppositeDir(DIR_SW)).toBe(DIR_NE);

    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    const def = createTestOverworldDef();
    // Place Hero north-east of a Gold Mine at (5, 4) where road overrides footprint at (5, 3),
    // and test that Hero CANNOT step south/SW/SE down through the northern roof into (5, 4)!
    def.startingHero.col = 5;
    def.startingHero.row = 2;
    def.startingHero.maxMovementPoints = 16;
    def.pois = [
      {
        id: 'mine_gated',
        name: 'Gated Gold Mine',
        type: 'mine_gold',
        col: 5,
        row: 4,
        description: 'Gated mine.',
        icon: '⛏️',
        dailyGoldIncome: 500,
      },
    ];
    // Make (5, 3) a road so footprint collision doesn't block (5, 3), isolating the directional gate rule!
    def.tiles = [
      { col: 5, row: 3, terrain: 'road', moveCost: 1, passable: true },
    ];
    overworld.loadOverworld(def);

    const tileMap = new Map(
      overworld.getSnapshot().tiles.map((t) => [`${t.col},${t.row}`, t])
    );
    const buildingFootprint = overworld.getBuildingCollisionSet();
    const poiMap = new Map([[`5,4`, overworld.getPOIById('mine_gated')!]]);
    const stepCtx = {
      cols: def.cols,
      rows: def.rows,
      tiles: tileMap,
      blockedSet: new Set(buildingFootprint),
      buildingFootprintSet: buildingFootprint,
      poiByCoord: poiMap,
    };

    // Entering (5, 4) from North (5, 3), NE (6, 3), or NW (4, 3) is blocked by DIRECTION_BOTTOM_GATE
    expect(canStepBetweenTiles(5, 3, 5, 4, stepCtx)).toBe(false);
    expect(canStepBetweenTiles(6, 3, 5, 4, stepCtx)).toBe(false);
    expect(canStepBetweenTiles(4, 3, 5, 4, stepCtx)).toBe(false);

    // Entering (5, 4) from South (5, 5), East (6, 4), SE (6, 5), or SW (4, 5) IS allowed!
    expect(canStepBetweenTiles(5, 5, 5, 4, stepCtx)).toBe(true);
    expect(canStepBetweenTiles(6, 4, 5, 4, stepCtx)).toBe(true);
    expect(canStepBetweenTiles(6, 5, 5, 4, stepCtx)).toBe(true);
    expect(canStepBetweenTiles(4, 5, 5, 4, stepCtx)).toBe(true);

    // Tall-object diagonal wall guard: (4, 4) is in buildingFootprintSet (west cart mound of mine at 5,4),
    // so stepping NE from (3, 4) to (4, 3) across (4, 4)'s upper side wall is blocked!
    expect(buildingFootprint.has('4,4')).toBe(true);
    expect(canStepBetweenTiles(3, 4, 4, 3, stepCtx)).toBe(false);

    // Pathfinding from (5, 2) to (5, 4) must route around the northern roof and enter via E/SE/S
    const routeAroundRoof = overworld.findOverworldPath(5, 4);
    expect(routeAroundRoof.path.length).toBeGreaterThanOrEqual(3);
    const penultimate = axialToOffset(
      routeAroundRoof.path[routeAroundRoof.path.length - 2]
    );
    const approachFromPoi = getCompassDir(5, 4, penultimate.col, penultimate.row);
    expect(approachFromPoi & DIRECTION_BOTTOM_GATE).not.toBe(0);

    // If E, SE, S, SW, W around (5, 4) are all sealed by mountains, (5, 4) becomes unreachable even though (5, 3) is open road!
    overworld.paintTileTerrain(6, 4, 'mountain');
    overworld.paintTileTerrain(6, 5, 'mountain');
    overworld.paintTileTerrain(5, 5, 'mountain');
    overworld.paintTileTerrain(4, 5, 'mountain');
    expect(overworld.findOverworldPath(5, 4).path).toHaveLength(0);
  });

  it('projects 8-neighbor Monster Zone of Control, routes peaceful paths around ZOC, and halts/triggers combat on ZOC entry', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    const def = createTestOverworldDef();
    def.cols = 12;
    def.rows = 10;
    def.startingHero.col = 2;
    def.startingHero.row = 4;
    def.startingHero.maxMovementPoints = 20;
    def.tiles = [];
    def.pois = [
      {
        id: 'town_haven',
        name: 'Haven Citadel',
        type: 'town',
        col: 1,
        row: 2,
        description: 'Town',
        icon: '🏰',
      },
      {
        id: 'enc_center_guard',
        name: 'Bridge Pikemen',
        type: 'enemy_army',
        col: 5,
        row: 4,
        description: 'Projecting 8-neighbor ZOC.',
        icon: '⚔️',
        monsterSpriteKey: 'pikeman',
        enemyDifficulty: 'Normal',
        enemyStacks: [
          { unitDefId: 'aegis_vanguard', stackSize: 8, col: 3, row: 5 },
        ],
      },
      {
        id: 'mine_east_peaceful',
        name: 'Eastern Gold Mine',
        type: 'mine_gold',
        col: 9,
        row: 4,
        description: 'Mine on the far side of the monster.',
        icon: '⛏️',
        dailyGoldIncome: 500,
      },
    ];
    overworld.loadOverworld(def);

    const snap = overworld.getSnapshot();
    // Monster at (5, 4) projects ZOC onto itself + all 8 open neighbors = 9 ZOC tiles
    expect(snap.zocTiles).toHaveLength(9);
    const zocKeySet = new Set(snap.zocTiles.map((z) => `${z.col},${z.row}`));
    expect(zocKeySet.has('5,4')).toBe(true);
    expect(zocKeySet.has('4,4')).toBe(true);
    expect(zocKeySet.has('6,5')).toBe(true);

    // 1. Peaceful pathfinding from (2, 4) to Eastern Gold Mine at (9, 4) routes AROUND all 9 ZOC tiles!
    const peacefulRoute = overworld.findOverworldPath(9, 4);
    expect(peacefulRoute.path.length).toBeGreaterThan(0);
    for (const stepHex of peacefulRoute.path) {
      const { col, row } = axialToOffset(stepHex);
      expect(zocKeySet.has(`${col},${row}`)).toBe(false);
    }

    // 2. Stepping onto a ZOC tile (or targeting the monster directly) halts Hero on the ZOC tile and triggers combat!
    const ambushMove = overworld.moveHeroTo(4, 3); // (4, 3) is NW ZOC neighbor of (5, 4)
    expect(ambushMove.moved).toBe(true);
    expect(overworld.hero.col).toBe(4);
    expect(overworld.hero.row).toBe(3);
    expect(ambushMove.triggeredEncounter?.id).toBe('enc_center_guard');
    expect(overworld.activeEncounterId).toBe('enc_center_guard');

    // Defeating the monster clears all ZOC tiles so (5, 4) is now open for direct passage
    overworld.resolveActiveEncounter('player', []);
    expect(overworld.getSnapshot().zocTiles).toHaveLength(0);

    const directRouteAfterVictory = overworld.findOverworldPath(6, 4);
    expect(directRouteAfterVictory.path.length).toBeGreaterThan(0);
  });

  it('collects Stay-Front Treasure Chests & Campfires from adjacent tiles without stepping onto the pickup tile', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    const def = createTestOverworldDef();
    def.startingHero.col = 1;
    def.startingHero.row = 2;
    def.startingHero.maxMovementPoints = 14;
    def.startingHero.startingGold = 1000;
    def.tiles = [];
    def.pois = [
      {
        id: 'chest_supply',
        name: 'Royal Treasure Chest',
        type: 'treasure_chest',
        col: 4,
        row: 2,
        description: 'Stay-Front chest.',
        icon: '📦',
        chestGoldReward: 600,
        chestXpReward: 50,
      },
      {
        id: 'campfire_warm',
        name: 'Traveler Campfire',
        type: 'treasure_chest',
        col: 4,
        row: 3,
        description: 'Adjacent Stay-Front campfire.',
        icon: '🔥',
        spriteVariant: 'campfire',
        isStayFront: true,
        chestGoldReward: 400,
        chestXpReward: 40,
      },
    ];
    overworld.loadOverworld(def);

    expect(isStayFrontPOI(overworld.getPOIById('chest_supply')!)).toBe(true);

    // Path preview ends at (4, 2) for the green 'X' marker
    const preview = overworld.findOverworldPath(4, 2);
    expect(preview.path).toHaveLength(3);
    expect(axialToOffset(preview.path[preview.path.length - 1])).toEqual({
      col: 4,
      row: 2,
    });

    // Moving to (4, 2) halts Hero on adjacent tile (3, 2) and collects the chest!
    const collectChest = overworld.moveHeroTo(4, 2);
    expect(collectChest.moved).toBe(true);
    expect(overworld.hero.col).toBe(3);
    expect(overworld.hero.row).toBe(2);
    expect(collectChest.visitedPOI?.id).toBe('chest_supply');
    expect(overworld.hero.gold).toBe(1600);
    expect(overworld.hero.xp).toBe(50);
    expect(overworld.getPOIById('chest_supply')?.defeated).toBe(true);
    expect(overworld.getPOIById('chest_supply')?.visited).toBe(true);

    // Hero at (3, 2) is now diagonally adjacent to campfire_warm at (4, 3):
    // Collecting an already-adjacent Stay-Front pickup keeps Hero at (3, 2) and awards Gold + XP!
    const collectAdjacentCampfire = overworld.moveHeroTo(4, 3);
    expect(collectAdjacentCampfire.moved).toBe(true);
    expect(collectAdjacentCampfire.pathTaken).toHaveLength(0);
    expect(overworld.hero.col).toBe(3);
    expect(overworld.hero.row).toBe(2);
    expect(collectAdjacentCampfire.visitedPOI?.id).toBe('campfire_warm');
    expect(overworld.hero.gold).toBe(2000);
    expect(overworld.hero.xp).toBe(90);
  });

  it('tracks Fog of War scouting radius, Redwood Observatory 14-tile wide reveal, and toggleFogOfWar()', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    const def = createTestOverworldDef();
    def.cols = 28;
    def.rows = 28;
    def.startingHero.col = 3;
    def.startingHero.row = 3;
    def.startingHero.maxMovementPoints = 20;
    def.tiles = [];
    def.pois = [
      {
        id: 'town_haven',
        name: 'Haven Citadel',
        type: 'town',
        col: 2,
        row: 2,
        description: 'Town',
        icon: '🏰',
      },
      {
        id: 'obs_tower',
        name: 'Redwood Observatory',
        type: 'shrine_artifact',
        col: 8,
        row: 5,
        description: 'Wide scout reveal.',
        icon: '🔭',
        spriteVariant: 'observatory',
        scoutRadius: 14,
        artifactId: 'vampiric_banner',
      },
    ];
    overworld.loadOverworld(def);

    expect(overworld.isFogOfWarEnabled()).toBe(false);
    expect(overworld.toggleFogOfWar()).toBe(true);
    expect(overworld.isFogOfWarEnabled()).toBe(true);
    expect(overworld.getSnapshot().fogOfWarEnabled).toBe(true);

    // Tiles near Hero/Town are explored; far tile (20, 5) is unexplored
    expect(overworld.isTileExplored(3, 3)).toBe(true);
    expect(overworld.isTileExplored(20, 5)).toBe(false);

    // Visit Redwood Observatory at (8, 5) -> reveals 14-tile radius (reaching (20, 5) at distance 12 <= 14!)
    const visitObs = overworld.moveHeroTo(8, 5);
    expect(visitObs.moved).toBe(true);
    expect(visitObs.visitedPOI?.id).toBe('obs_tower');
    expect(overworld.isTileExplored(20, 5)).toBe(true);
    expect(overworld.isTileExplored(27, 27)).toBe(false);

    expect(overworld.toggleFogOfWar(false)).toBe(false);
  });

  it('loads official 72x72 Broken Alliance MP2 map with Haven Citadel at (28, 25), Hero at (28, 27), and fast A* pathfinding', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    const brokenAllianceDef = brokenAllianceRaw as unknown as OverworldDefinition;

    overworld.loadOverworld(brokenAllianceDef);
    const snap = overworld.getSnapshot();

    expect(snap.cols).toBe(72);
    expect(snap.rows).toBe(72);
    expect(snap.staticMapUrl).toBe('/assets/homm2/maps/broken_alliance_static.png');
    expect(overworld.hero.col).toBe(28);
    expect(overworld.hero.row).toBe(27);

    const havenTown = overworld.getPOIById('town_haven');
    expect(havenTown).toBeDefined();
    expect(havenTown?.col).toBe(28);
    expect(havenTown?.row).toBe(25);

    // Path from Hero (28, 27) into Haven Citadel southern gate (28, 25)
    const pathToCastle = overworld.findOverworldPath(28, 25);
    expect(pathToCastle.path).toHaveLength(2);

    // Performance check: long-range A* across 72x72 grid executes well under 50ms
    const t0 = performance.now();
    const crossMapPath = overworld.findOverworldPath(33, 28);
    const elapsedMs = performance.now() - t0;
    expect(crossMapPath.path.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(50);

    // Collect adjacent Stay-Front Resource Cache at (28, 28) right south of starting Hero
    const goldBefore = overworld.hero.gold;
    const pickupRes = overworld.moveHeroTo(28, 28);
    expect(pickupRes.moved).toBe(true);
    expect(overworld.hero.col).toBe(28);
    expect(overworld.hero.row).toBe(27);
    expect(overworld.hero.gold).toBeGreaterThan(goldBefore);
  });

  it('generates 24x24 & 36x36 Voronoi Regional maps with Chokepoint ZOC, Auto-Tile Indices, and supports Editor Brush + Undo/Redo', () => {
    const bus = new EventBus();
    const overworld = new OverworldManager(bus);
    overworld.loadOverworld(createTestOverworldDef());

    for (const [cols, rows] of [
      [24, 24],
      [36, 36],
    ] as const) {
      const gen = generateProceduralOverworld({
        seed: 4242,
        cols,
        rows,
        template: 'valley',
        monsterStrength: 'strong',
        resourceDensity: 'abundant',
      });
      overworld.loadOverworld(gen);

      expect(gen.cols).toBe(cols);
      expect(gen.rows).toBe(rows);
      expect(gen.pois.length).toBeGreaterThanOrEqual(16);

      // Verify auto-tile GROUND32.TIL & ROAD.ICN indices are populated
      const sampleRoad = gen.tiles.find((t) => t.terrain === 'road')!;
      expect(sampleRoad.tilIndex).toBeDefined();
      expect(sampleRoad.roadIndex).toBeDefined();

      // Verify Windmill, Observatory, and Chokepoint Monster sprite keys exist
      expect(gen.pois.some((p) => p.spriteVariant === 'windmill')).toBe(true);
      expect(gen.pois.some((p) => p.spriteVariant === 'observatory')).toBe(true);
      expect(
        gen.pois.some(
          (p) => p.type === 'enemy_army' && p.monsterSpriteKey !== undefined
        )
      ).toBe(true);

      // Starting Haven Gold Mine, Crystal Mine, and Dwelling must be peacefully reachable without hitting Monster ZOC!
      const startingGoldMine = gen.pois.find((p) => p.id === 'mine_gold_west')!;
      const startingCrystalMine = gen.pois.find(
        (p) => p.id === 'mine_crystal_haven'
      )!;
      const startingDwelling = gen.pois.find(
        (p) => p.id === 'dwelling_outpost_pike'
      )!;

      expect(
        overworld.findOverworldPath(startingGoldMine.col, startingGoldMine.row)
          .path.length
      ).toBeGreaterThan(0);
      expect(
        overworld.findOverworldPath(
          startingCrystalMine.col,
          startingCrystalMine.row
        ).path.length
      ).toBeGreaterThan(0);
      expect(
        overworld.findOverworldPath(startingDwelling.col, startingDwelling.row)
          .path.length
      ).toBeGreaterThan(0);
    }

    // Test Map Editor Multi-Tile Brush, Footprint Lookup, Custom POI Inspector & Undo/Redo
    overworld.loadOverworld(createTestOverworldDef());
    expect(overworld.canUndoEditor()).toBe(false);

    // 3x3 snow brush centered at (5, 5) paints 9 snow tiles with snow GROUND32.TIL indices (130..135)
    overworld.paintTerrainBrush(5, 5, 'snow', 3);
    expect(overworld.canUndoEditor()).toBe(true);
    expect(overworld.getTileAt(4, 4)?.terrain).toBe('snow');
    expect(overworld.getTileAt(6, 6)?.terrain).toBe('snow');
    const centerSnow = overworld.getTileAt(5, 5)!;
    expect(centerSnow.tilIndex).toBeGreaterThanOrEqual(130);
    expect(centerSnow.tilIndex).toBeLessThanOrEqual(135);

    // getPOIAtFootprint resolves Haven Citadel (1, 1) when querying its upper roof tile (1, 0)
    expect(overworld.getPOIAtFootprint(1, 0)?.id).toBe('poi_haven_citadel');

    // updatePOI mutates POI reward/name and pushes undo snapshot
    expect(
      overworld.updatePOI('poi_gold_mine', {
        name: 'Imperial Auric Vault',
        dailyGoldIncome: 1000,
      })
    ).toBe(true);
    expect(overworld.getPOIById('poi_gold_mine')?.dailyGoldIncome).toBe(1000);

    // Undo updatePOI -> dailyGoldIncome reverts to 250
    expect(overworld.undoEditorAction()).toBe(true);
    expect(overworld.getPOIById('poi_gold_mine')?.dailyGoldIncome).toBe(250);
    expect(overworld.canRedoEditor()).toBe(true);

    // Undo paintTerrainBrush -> (5, 5) reverts to grass
    expect(overworld.undoEditorAction()).toBe(true);
    expect(overworld.getTileAt(5, 5)?.terrain).toBe('grass');

    // Redo paintTerrainBrush -> (5, 5) becomes snow again, and computeAutoTileIndices stays deterministic
    expect(overworld.redoEditorAction()).toBe(true);
    expect(overworld.getTileAt(5, 5)?.terrain).toBe('snow');
    const autoTiled = computeAutoTileIndices(
      10,
      8,
      overworld.getSnapshot().tiles
    );
    expect(autoTiled).toHaveLength(80);
  });
});
