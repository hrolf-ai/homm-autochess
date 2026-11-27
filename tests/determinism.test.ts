import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { PRNG } from '../src/core/PRNG';
import {
  axialToCube,
  axialToOffset,
  cubeRound,
  findPathAStar,
  getNeighbors,
  getRing,
  getSpiral,
  hasLineOfSight,
  hexDistance,
  hexKey,
  hexToWorld,
  offsetToAxial,
  pixelToHex,
} from '../src/math/HexMath';
import { CombatManager } from '../src/sim/CombatManager';
import { UnitEntity } from '../src/sim/UnitEntity';
import {
  ArenaDefinition,
  ArtifactDefinition,
  UnitDefinition,
} from '../src/types/contracts';

const TEST_UNITS: UnitDefinition[] = [
  {
    id: 'aegis_vanguard',
    name: 'Aegis Vanguard',
    archetype: 'Tank',
    aiBehavior: 'GuardBehavior',
    defaultStackSize: 15,
    stats: {
      baseHP: 60,
      baseAttack: 8,
      attackRange: 1,
      initiative: 5,
      moveCooldownTicks: 1,
      attackCooldownTicks: 2,
      maxMana: 100,
      aggroWeight: 10,
    },
    ability: {
      id: 'aegis_taunt',
      name: 'Phalanx Wall',
      description: 'Gain 25% barrier and taunt adjacent enemies',
      barrierPct: 0.25,
      durationTicks: 6,
      tauntRadius: 1,
    },
    visuals: {
      primaryColor: '#3b82f6',
      accentColor: '#fbbf24',
      shape: 'shield_knight',
      scale: 1.0,
    },
  },
  {
    id: 'shadow_dancer',
    name: 'Shadow Dancer',
    archetype: 'Assassin',
    aiBehavior: 'DiveBehavior',
    defaultStackSize: 12,
    stats: {
      baseHP: 30,
      baseAttack: 16,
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
      scale: 1.0,
    },
  },
  {
    id: 'sylvan_marksman',
    name: 'Sylvan Marksman',
    archetype: 'Archer',
    aiBehavior: 'KiteBehavior',
    defaultStackSize: 20,
    stats: {
      baseHP: 22,
      baseAttack: 11,
      attackRange: 4,
      initiative: 8,
      moveCooldownTicks: 1,
      attackCooldownTicks: 2,
      maxMana: 100,
      aggroWeight: 3,
      kiteCooldownTicks: 2,
    },
    ability: {
      id: 'volley_of_thorns',
      name: 'Starlight Volley',
      description: 'Deal 175% ranged damage',
      damageMultiplier: 1.75,
    },
    visuals: {
      primaryColor: '#10b981',
      accentColor: '#fde047',
      shape: 'ranger_bow',
      scale: 1.0,
    },
  },
  {
    id: 'luminary_cleric',
    name: 'Luminary Cleric',
    archetype: 'Support',
    aiBehavior: 'TetherHealBehavior',
    defaultStackSize: 10,
    stats: {
      baseHP: 35,
      baseAttack: 6,
      attackRange: 3,
      initiative: 7,
      moveCooldownTicks: 1,
      attackCooldownTicks: 2,
      maxMana: 100,
      aggroWeight: 2,
      passiveManaPerTick: 10,
    },
    ability: {
      id: 'mend_stack',
      name: 'Mend Stack',
      description: 'Restore 12 HP per surviving cleric',
      healPerUnit: 12,
    },
    visuals: {
      primaryColor: '#f59e0b',
      accentColor: '#ffffff',
      shape: 'cleric_staff',
      scale: 1.0,
    },
  },
];

const TEST_ARTIFACTS: ArtifactDefinition[] = [
  {
    id: 'vampiric_banner',
    name: 'Vampiric Banner',
    hook: 'onHit',
    icon: '🩸',
    color: '#ef4444',
    description: 'Heal 25% of physical damage dealt',
    params: { lifestealRatio: 0.25 },
  },
  {
    id: 'cinderblade',
    name: 'Cinderblade',
    hook: 'onHit',
    icon: '🔥',
    color: '#f97316',
    description: 'Ignite target for 2% max HP over 4 ticks',
    params: { totalMaxHpPct: 0.02, durationTicks: 4 },
  },
  {
    id: 'aegis_of_thorns',
    name: 'Aegis of Thorns',
    hook: 'onTakeDamage',
    icon: '🛡️',
    color: '#14b8a6',
    description: 'Reflect 20% melee physical damage',
    params: { reflectRatio: 0.2, meleeOnly: true },
  },
];

function createEmptyArena(): ArenaDefinition {
  return {
    id: 'test_arena',
    name: 'Test Arena',
    cols: 7,
    rows: 8,
    hexRadius: 1.0,
    hexHeight: 0.25,
    playerZoneRows: [0, 1, 2, 3],
    enemyZoneRows: [4, 5, 6, 7],
    maxArtifactsPerStack: 2,
    simTickMs: 250,
    manaOnAttack: 20,
    manaOnDamage: 15,
    initialPlayerPlacements: [],
    initialPlayerBench: [],
    initialArtifactBench: [
      'vampiric_banner',
      'cinderblade',
      'aegis_of_thorns',
    ],
    initialEnemyPlacements: [],
  };
}

describe('HexMath & Pathfinding Determinism', () => {
  it('converts bijectively between offset (col, row), axial (q, r), and world coordinates', () => {
    for (let col = 0; col < 7; col++) {
      for (let row = 0; row < 8; row++) {
        const axial = offsetToAxial(col, row);
        const offset = axialToOffset(axial);
        expect(offset).toEqual({ col, row });

        const cube = axialToCube(axial);
        expect(cube.q + cube.r + cube.s).toBe(0);
        expect(cubeRound(cube)).toEqual(axial);

        const world = hexToWorld(axial, 1.0, 7, 8);
        const picked = pixelToHex(world.x, world.z, 1.0, 7, 8);
        expect(picked).toEqual(axial);
      }
    }
  });

  it('computes hexDistance, getNeighbors, getRing, getSpiral, and hasLineOfSight accurately', () => {
    const center = offsetToAxial(3, 3);
    expect(hexDistance(center, center)).toBe(0);

    const neighbors = getNeighbors(center, 7, 8);
    expect(neighbors).toHaveLength(6);
    for (const n of neighbors) {
      expect(hexDistance(center, n)).toBe(1);
    }

    const ring2 = getRing(center, 2, 7, 8);
    for (const h of ring2) {
      expect(hexDistance(center, h)).toBe(2);
    }

    const spiral1 = getSpiral(center, 1, 7, 8);
    expect(spiral1).toHaveLength(7);

    const target = offsetToAxial(3, 6);
    const mid = offsetToAxial(3, 4);
    expect(hasLineOfSight(center, target, new Set())).toBe(true);
    expect(hasLineOfSight(center, target, new Set([hexKey(mid)]))).toBe(false);
  });

  it('breaks A* ties deterministically (fScore -> hScore -> smaller q -> smaller r)', () => {
    const start = offsetToAxial(3, 1);
    const goal = offsetToAxial(3, 5);
    const blocker = offsetToAxial(3, 3);
    const occupied = new Set([hexKey(blocker)]);

    const pathA = findPathAStar(start, goal, occupied, 7, 8);
    const pathB = findPathAStar(start, goal, occupied, 7, 8);
    expect(pathA).toEqual(pathB);
    expect(pathA.length).toBeGreaterThan(0);
    // Should prefer smaller q when bypassing blocker at col 3
    const bypassStep = pathA.find((h) => h.q !== 3);
    expect(bypassStep).toBeDefined();
    expect(bypassStep!.q).toBeLessThan(3);
  });
});

describe('HoMM2 Stack Attrition Model', () => {
  it('scales pool HP, surviving stack count (ceil), and outgoing base damage', () => {
    const vanguardDef = TEST_UNITS[0]; // baseHP: 60, baseAttack: 8
    const unit = new UnitEntity(
      'test_stack',
      vanguardDef,
      'player',
      10,
      offsetToAxial(2, 2)
    );

    expect(unit.maxPoolHP).toBe(600);
    expect(unit.currentPoolHP).toBe(600);
    expect(unit.currentStackSize).toBe(10);
    expect(unit.getOutgoingBaseDamage()).toBe(80);

    // Deal 59 damage -> 541 HP remaining -> ceil(541/60) = 10 troops survive
    unit.applyDamage(59);
    expect(unit.currentPoolHP).toBe(541);
    expect(unit.currentStackSize).toBe(10);
    expect(unit.getOutgoingBaseDamage()).toBe(80);

    // Deal 2 more damage -> 539 HP remaining -> ceil(539/60) = 9 troops survive!
    const res = unit.applyDamage(2);
    expect(res.previousStackSize).toBe(10);
    expect(res.newStackSize).toBe(9);
    expect(unit.currentStackSize).toBe(9);
    expect(unit.getOutgoingBaseDamage()).toBe(72);

    // Heal 10 HP -> 549 HP -> ceil(549/60) = 10 troops restored!
    const healRes = unit.applyHeal(10);
    expect(healRes.previousStackSize).toBe(9);
    expect(healRes.newStackSize).toBe(10);
    expect(unit.getOutgoingBaseDamage()).toBe(80);
  });
});

describe('Archetype AI Behaviors', () => {
  it('GuardBehavior casts Phalanx Wall at 100 mana, granting barrier and taunting adjacent enemies', () => {
    const bus = new EventBus();
    const cm = new CombatManager(bus, new PRNG(42));
    const arena = createEmptyArena();
    arena.initialPlayerPlacements = [
      { unitDefId: 'aegis_vanguard', stackSize: 15, col: 3, row: 3 },
    ];
    arena.initialEnemyPlacements = [
      { unitDefId: 'shadow_dancer', stackSize: 12, col: 3, row: 4 },
    ];
    cm.loadArena(arena, TEST_UNITS, TEST_ARTIFACTS);
    cm.startCombat(42);

    const tank = cm.getBoardState().getLivingUnits('player')[0];
    const enemy = cm.getBoardState().getLivingUnits('enemy')[0];
    tank.mana = 100;

    cm.stepTick();

    expect(tank.barrierHP).toBeGreaterThan(0);
    expect(enemy.tauntedByUnitId).toBe(tank.id);
    expect(enemy.tauntRemainingTicks).toBeGreaterThan(0);
  });

  it('DiveBehavior targets the furthest backline enemy instead of frontline tanks', () => {
    const bus = new EventBus();
    const cm = new CombatManager(bus, new PRNG(42));
    const arena = createEmptyArena();
    arena.initialPlayerPlacements = [
      { unitDefId: 'shadow_dancer', stackSize: 12, col: 1, row: 3 },
    ];
    arena.initialEnemyPlacements = [
      { unitDefId: 'aegis_vanguard', stackSize: 15, col: 5, row: 4 }, // Frontline row 4
      { unitDefId: 'sylvan_marksman', stackSize: 10, col: 1, row: 7 }, // Backline row 7
    ];
    cm.loadArena(arena, TEST_UNITS, TEST_ARTIFACTS);
    cm.startCombat(42);

    const moveReasons: string[] = [];
    bus.on('UNIT_MOVED', (ev) => {
      if (ev.teamId === 'player') moveReasons.push(ev.reason);
    });

    cm.stepTick();
    expect(moveReasons).toContain('flank');
  });

  it('KiteBehavior retreats 1 hex away from adjacent melee threats and sets 2-tick kiteCooldown', () => {
    const bus = new EventBus();
    const cm = new CombatManager(bus, new PRNG(42));
    const arena = createEmptyArena();
    arena.initialPlayerPlacements = [
      { unitDefId: 'sylvan_marksman', stackSize: 20, col: 3, row: 2 },
    ];
    arena.initialEnemyPlacements = [
      { unitDefId: 'aegis_vanguard', stackSize: 15, col: 3, row: 3 },
    ];
    cm.loadArena(arena, TEST_UNITS, TEST_ARTIFACTS);
    cm.startCombat(42);

    const archer = cm.getBoardState().getLivingUnits('player')[0];
    const enemy = cm.getBoardState().getLivingUnits('enemy')[0];
    const initialDist = hexDistance(archer.hex, enemy.hex);
    expect(initialDist).toBe(1);

    let kited = false;
    bus.on('UNIT_MOVED', (ev) => {
      if (ev.unitId === archer.id && ev.reason === 'kite') {
        kited = true;
      }
    });

    cm.stepTick();
    expect(kited).toBe(true);
    expect(archer.kiteCooldown).toBe(2);
  });

  it('TetherHealBehavior tethers to allied Tank and casts Mend Stack to revive fallen troops', () => {
    const bus = new EventBus();
    const cm = new CombatManager(bus, new PRNG(42));
    const arena = createEmptyArena();
    arena.initialPlayerPlacements = [
      { unitDefId: 'aegis_vanguard', stackSize: 15, col: 3, row: 3 },
      { unitDefId: 'luminary_cleric', stackSize: 10, col: 1, row: 0 },
    ];
    arena.initialEnemyPlacements = [
      { unitDefId: 'aegis_vanguard', stackSize: 15, col: 3, row: 6 },
    ];
    cm.loadArena(arena, TEST_UNITS, TEST_ARTIFACTS);
    cm.startCombat(42);

    const tank = cm
      .getBoardState()
      .getLivingUnits('player')
      .find((u) => u.archetype === 'Tank')!;
    const cleric = cm
      .getBoardState()
      .getLivingUnits('player')
      .find((u) => u.archetype === 'Support')!;

    // First tick: Cleric should tether toward Tank
    let tethered = false;
    bus.on('UNIT_MOVED', (ev) => {
      if (ev.unitId === cleric.id && ev.reason === 'tether') {
        tethered = true;
      }
    });
    cm.stepTick();
    expect(tethered).toBe(true);

    // Now damage the tank so it loses 2 troops (130 damage on 60 baseHP) and give Cleric 100 mana
    tank.applyDamage(130);
    expect(tank.currentStackSize).toBe(13);
    cleric.actionCooldown = 0;
    cleric.mana = 100;

    let healedStackSize = 0;
    bus.on('UNIT_HEALED', (ev) => {
      if (ev.targetId === tank.id && ev.reason === 'mend_stack') {
        healedStackSize = ev.newStackSize;
      }
    });

    cm.stepTick();
    // Cleric heals 10 * 12 = 120 HP -> Tank goes from 770 to 890 HP -> ceil(890/60) = 15 troops restored!
    expect(healedStackSize).toBe(15);
  });
});

describe('Reactive Artifact Hooks', () => {
  it('triggers Vampiric Banner (25% lifesteal), Cinderblade (burn DoT), and Aegis of Thorns (20% melee reflect)', () => {
    const bus = new EventBus();
    const cm = new CombatManager(bus, new PRNG(99));
    const arena = createEmptyArena();
    arena.initialPlayerPlacements = [
      {
        unitDefId: 'shadow_dancer',
        stackSize: 10,
        col: 3,
        row: 3,
        artifacts: ['vampiric_banner', 'cinderblade'],
      },
    ];
    arena.initialEnemyPlacements = [
      {
        unitDefId: 'aegis_vanguard',
        stackSize: 15,
        col: 3,
        row: 4,
        artifacts: ['aegis_of_thorns'],
      },
    ];
    cm.loadArena(arena, TEST_UNITS, TEST_ARTIFACTS);
    cm.startCombat(99);

    const assassin = cm.getBoardState().getLivingUnits('player')[0];
    const tank = cm.getBoardState().getLivingUnits('enemy')[0];

    // Pre-damage assassin by 50 HP so Vampiric Banner lifesteal is observable
    assassin.applyDamage(50);

    const triggeredArtifacts: string[] = [];
    bus.on('ARTIFACT_TRIGGERED', (ev) => {
      triggeredArtifacts.push(ev.artifactId);
    });

    cm.stepTick();

    expect(triggeredArtifacts).toContain('aegis_of_thorns');
    expect(triggeredArtifacts).toContain('vampiric_banner');
    expect(triggeredArtifacts).toContain('cinderblade');
    expect(tank.burnStacks.length).toBeGreaterThan(0);
  });
});

describe('100% Seeded Combat Simulation Determinism', () => {
  function runFullBattle(seed: number) {
    const bus = new EventBus();
    const cm = new CombatManager(bus, new PRNG(seed));
    const arena = createEmptyArena();
    arena.initialPlayerPlacements = [
      {
        unitDefId: 'aegis_vanguard',
        stackSize: 15,
        col: 2,
        row: 3,
        artifacts: ['aegis_of_thorns'],
      },
      {
        unitDefId: 'shadow_dancer',
        stackSize: 12,
        col: 5,
        row: 2,
        artifacts: ['vampiric_banner'],
      },
      {
        unitDefId: 'sylvan_marksman',
        stackSize: 20,
        col: 1,
        row: 0,
        artifacts: ['cinderblade'],
      },
      { unitDefId: 'luminary_cleric', stackSize: 10, col: 3, row: 1 },
    ];
    arena.initialEnemyPlacements = [
      { unitDefId: 'aegis_vanguard', stackSize: 15, col: 3, row: 4 },
      { unitDefId: 'shadow_dancer', stackSize: 11, col: 1, row: 5 },
      { unitDefId: 'sylvan_marksman', stackSize: 18, col: 5, row: 7 },
      { unitDefId: 'luminary_cleric', stackSize: 10, col: 2, row: 6 },
    ];

    cm.loadArena(arena, TEST_UNITS, TEST_ARTIFACTS);

    const eventLog: string[] = [];
    bus.on('UNIT_MOVED', (e) =>
      eventLog.push(
        `T${e.tick}:MOVE:${e.unitId}:${e.fromHex.q},${e.fromHex.r}->${e.toHex.q},${e.toHex.r}:${e.reason}`
      )
    );
    bus.on('UNIT_ATTACKED', (e) =>
      eventLog.push(`T${e.tick}:ATK:${e.attackerId}->${e.targetId}:${e.rawDamage}`)
    );
    bus.on('ABILITY_CAST', (e) =>
      eventLog.push(`T${e.tick}:CAST:${e.casterId}:${e.abilityId}:${e.value}`)
    );
    bus.on('DAMAGE_DEALT', (e) =>
      eventLog.push(
        `T${e.tick}:DMG:${e.targetId}:${e.damageType}:${e.damage}:HP${e.remainingPoolHP}`
      )
    );
    bus.on('COMBAT_ENDED', (e) =>
      eventLog.push(`T${e.tick}:END:${e.winner}:${e.survivingUnits.length}`)
    );

    cm.startCombat(seed);
    let safety = 0;
    while (cm.getPhase() === 'COMBAT' && safety < 500) {
      cm.stepTick();
      safety++;
    }

    return {
      finalTick: cm.getTick(),
      phase: cm.getPhase(),
      units: cm.getUnitSnapshots(),
      eventLog,
    };
  }

  it('produces identical tick counts, positions, HP pools, stack counts, and event logs across runs with seed 1337', () => {
    const run1 = runFullBattle(1337);
    const run2 = runFullBattle(1337);

    expect(run1.phase).toBe('COMBAT_OVER');
    expect(run1.finalTick).toBeGreaterThan(5);
    expect(run1.finalTick).toBe(run2.finalTick);
    expect(run1.units).toEqual(run2.units);
    expect(run1.eventLog).toEqual(run2.eventLog);
  });
});
