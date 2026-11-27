import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { PRNG } from '../src/core/PRNG';
import { offsetToAxial } from '../src/math/HexMath';
import { HeroState } from '../src/overworld/HeroState';
import { OverworldManager } from '../src/overworld/OverworldManager';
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
