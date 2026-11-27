import {
  AIBehaviorId,
  ArenaDefinition,
  ArtifactDefinition,
  AxialCoord,
  CombatPhase,
  TeamId,
  UnitDefinition,
  UnitSnapshot,
} from '../types/contracts';
import { AIBehavior, CombatContext } from '../ai/AIBehavior';
import { DiveBehavior } from '../ai/DiveBehavior';
import { GuardBehavior } from '../ai/GuardBehavior';
import { KiteBehavior } from '../ai/KiteBehavior';
import { TetherHealBehavior } from '../ai/TetherHealBehavior';
import {
  ArtifactExecutionContext,
  ArtifactSystem,
} from '../artifacts/ArtifactSystem';
import { EventBus } from '../core/EventBus';
import { PRNG } from '../core/PRNG';
import {
  axialToOffset,
  hexDistance,
  hexEquals,
  offsetToAxial,
} from '../math/HexMath';
import { BoardState } from './BoardState';
import { ReservationTable } from './ReservationTable';
import { UnitEntity } from './UnitEntity';

interface SavedPlacementSpec {
  id: string;
  unitDefId: string;
  teamId: TeamId;
  stackSize: number;
  hex: AxialCoord;
  equippedArtifactIds: string[];
}

export class CombatManager {
  public readonly eventBus: EventBus;
  public readonly prng: PRNG;
  public readonly board: BoardState;
  public readonly reservations: ReservationTable;
  public readonly artifacts: ArtifactSystem;

  private unitDefs: Map<string, UnitDefinition> = new Map();
  private artifactDefs: Map<string, ArtifactDefinition> = new Map();
  private arenaConfig: ArenaDefinition | null = null;
  private behaviors: Record<AIBehaviorId, AIBehavior>;

  private phase: CombatPhase = 'PLACEMENT';
  private tick = 0;
  private nextUnitSeq = 1;
  private savedPlacementSnapshot: SavedPlacementSpec[] = [];

  constructor(eventBus: EventBus, prng: PRNG = new PRNG(1337)) {
    this.eventBus = eventBus;
    this.prng = prng;
    this.board = new BoardState();
    this.reservations = new ReservationTable();
    this.artifacts = new ArtifactSystem();

    this.behaviors = {
      GuardBehavior: new GuardBehavior(),
      DiveBehavior: new DiveBehavior(),
      KiteBehavior: new KiteBehavior(),
      TetherHealBehavior: new TetherHealBehavior(),
    };
  }

  public loadArena(
    arena: ArenaDefinition,
    unitDefs: UnitDefinition[],
    artifactDefs: ArtifactDefinition[]
  ): void {
    this.arenaConfig = arena;
    this.unitDefs.clear();
    for (const def of unitDefs) {
      this.unitDefs.set(def.id, def);
    }

    this.artifactDefs.clear();
    for (const art of artifactDefs) {
      this.artifactDefs.set(art.id, art);
    }
    this.artifacts.registerArtifacts(artifactDefs);

    this.board.configureDimensions(
      arena.cols,
      arena.rows,
      arena.playerZoneRows,
      arena.enemyZoneRows
    );

    this.resetToDefaultArena();
  }

  public resetToDefaultArena(): void {
    if (!this.arenaConfig) return;

    this.phase = 'PLACEMENT';
    this.tick = 0;
    this.nextUnitSeq = 1;
    this.board.clear();

    for (const p of this.arenaConfig.initialPlayerPlacements) {
      const def = this.unitDefs.get(p.unitDefId);
      if (!def) continue;
      const hex = offsetToAxial(p.col, p.row);
      const id = `player_${def.id}_${this.nextUnitSeq++}`;
      const entity = new UnitEntity(
        id,
        def,
        'player',
        p.stackSize,
        hex,
        p.artifacts ? [...p.artifacts] : []
      );
      this.board.addUnit(entity);
    }

    for (const e of this.arenaConfig.initialEnemyPlacements) {
      const def = this.unitDefs.get(e.unitDefId);
      if (!def) continue;
      const hex = offsetToAxial(e.col, e.row);
      const id = `enemy_${def.id}_${this.nextUnitSeq++}`;
      const entity = new UnitEntity(
        id,
        def,
        'enemy',
        e.stackSize,
        hex,
        e.artifacts ? [...e.artifacts] : []
      );
      this.board.addUnit(entity);
    }

    this.captureCurrentPlacementSnapshot();
    this.reservations.reset(this.board.getLivingUnits());

    this.eventBus.emit('PHASE_CHANGED', { phase: this.phase, tick: this.tick });
    this.eventBus.emit('BOARD_RESET', { units: this.getUnitSnapshots() });
  }

  /**
   * Restores the board to the pre-combat placement layout (preserving the player's
   * placed units, positions, and equipped artifacts from before `startCombat` was pressed).
   */
  public resetToPlacement(): void {
    if (!this.arenaConfig) return;
    if (this.savedPlacementSnapshot.length === 0) {
      this.resetToDefaultArena();
      return;
    }

    this.phase = 'PLACEMENT';
    this.tick = 0;
    this.board.clear();

    for (const spec of this.savedPlacementSnapshot) {
      const def = this.unitDefs.get(spec.unitDefId);
      if (!def) continue;
      const entity = new UnitEntity(
        spec.id,
        def,
        spec.teamId,
        spec.stackSize,
        { q: spec.hex.q, r: spec.hex.r },
        [...spec.equippedArtifactIds]
      );
      this.board.addUnit(entity);
    }

    this.reservations.reset(this.board.getLivingUnits());
    this.eventBus.emit('PHASE_CHANGED', { phase: this.phase, tick: this.tick });
    this.eventBus.emit('BOARD_RESET', { units: this.getUnitSnapshots() });
  }

  private captureCurrentPlacementSnapshot(): void {
    this.savedPlacementSnapshot = this.board.getAllUnits().map((u) => ({
      id: u.id,
      unitDefId: u.defId,
      teamId: u.teamId,
      stackSize: u.initialStackSize,
      hex: { q: u.hex.q, r: u.hex.r },
      equippedArtifactIds: [...u.equippedArtifactIds],
    }));
  }

  public deployUnitFromBench(
    unitDefId: string,
    stackSize: number,
    targetHex: AxialCoord,
    teamId: TeamId = 'player'
  ): UnitSnapshot | null {
    if (this.phase !== 'PLACEMENT') return null;
    const def = this.unitDefs.get(unitDefId);
    if (!def) return null;

    if (!this.board.isValidHex(targetHex)) return null;
    if (teamId === 'player' && !this.board.isPlayerZone(targetHex)) return null;
    if (teamId === 'enemy' && !this.board.isEnemyZone(targetHex)) return null;
    if (this.board.getUnitAt(targetHex)) return null;

    const id = `${teamId}_${def.id}_${this.nextUnitSeq++}`;
    const entity = new UnitEntity(id, def, teamId, stackSize, targetHex, []);
    this.board.addUnit(entity);
    this.captureCurrentPlacementSnapshot();

    const snap = entity.toSnapshot();
    this.eventBus.emit('UNIT_SPAWNED', { unit: snap });
    return snap;
  }

  public movePlacedUnit(unitId: string, targetHex: AxialCoord): boolean {
    if (this.phase !== 'PLACEMENT') return false;
    const unit = this.board.getUnitById(unitId);
    if (!unit) return false;

    if (!this.board.isValidHex(targetHex)) return false;
    if (unit.teamId === 'player' && !this.board.isPlayerZone(targetHex)) {
      return false;
    }
    if (unit.teamId === 'enemy' && !this.board.isEnemyZone(targetHex)) {
      return false;
    }

    if (hexEquals(unit.hex, targetHex)) return true;

    const existingAtTarget = this.board.getUnitAt(targetHex);
    const oldHex = { ...unit.hex };

    if (existingAtTarget) {
      if (existingAtTarget.teamId !== unit.teamId) return false;
      // Swap the two friendly units
      existingAtTarget.hex = { ...oldHex };
      unit.hex = { ...targetHex };
      this.captureCurrentPlacementSnapshot();

      this.eventBus.emit('UNIT_REPOSITIONED', {
        unit: unit.toSnapshot(),
        fromHex: oldHex,
        toHex: { ...targetHex },
      });
      this.eventBus.emit('UNIT_REPOSITIONED', {
        unit: existingAtTarget.toSnapshot(),
        fromHex: { ...targetHex },
        toHex: oldHex,
      });
      return true;
    }

    unit.hex = { ...targetHex };
    this.captureCurrentPlacementSnapshot();

    this.eventBus.emit('UNIT_REPOSITIONED', {
      unit: unit.toSnapshot(),
      fromHex: oldHex,
      toHex: { ...targetHex },
    });
    return true;
  }

  public removeUnitToBench(unitId: string): boolean {
    if (this.phase !== 'PLACEMENT') return false;
    const unit = this.board.getUnitById(unitId);
    if (!unit || unit.teamId !== 'player') return false;

    this.board.removeUnit(unitId);
    this.captureCurrentPlacementSnapshot();
    this.eventBus.emit('UNIT_REMOVED', { unitId });
    return true;
  }

  public equipArtifact(
    unitId: string,
    artifactId: string
  ): { success: boolean; reason?: string } {
    if (this.phase !== 'PLACEMENT') {
      return {
        success: false,
        reason: 'Artifacts can only be equipped during Placement phase',
      };
    }

    const unit = this.board.getUnitById(unitId);
    if (!unit) {
      return { success: false, reason: 'Target unit not found' };
    }
    if (unit.teamId !== 'player') {
      return {
        success: false,
        reason: 'Artifacts can only be equipped on friendly units',
      };
    }

    const maxArtifacts = this.arenaConfig?.maxArtifactsPerStack ?? 2;
    if (unit.equippedArtifactIds.length >= maxArtifacts) {
      return {
        success: false,
        reason: `Maximum of ${maxArtifacts} artifacts per stack reached`,
      };
    }

    if (!this.artifactDefs.has(artifactId)) {
      return { success: false, reason: `Unknown artifact ${artifactId}` };
    }

    unit.equippedArtifactIds.push(artifactId);
    this.captureCurrentPlacementSnapshot();

    this.eventBus.emit('ARTIFACT_EQUIPPED', {
      unit: unit.toSnapshot(),
      artifactId,
    });
    return { success: true };
  }

  public unequipArtifact(unitId: string, artifactId: string): boolean {
    if (this.phase !== 'PLACEMENT') return false;
    const unit = this.board.getUnitById(unitId);
    if (!unit) return false;

    const idx = unit.equippedArtifactIds.indexOf(artifactId);
    if (idx === -1) return false;

    unit.equippedArtifactIds.splice(idx, 1);
    this.captureCurrentPlacementSnapshot();

    this.eventBus.emit('ARTIFACT_UNEQUIPPED', {
      unit: unit.toSnapshot(),
      artifactId,
    });
    return true;
  }

  public startCombat(seed = 1337): boolean {
    if (this.phase !== 'PLACEMENT') return false;

    const playerUnits = this.board.getLivingUnits('player');
    const enemyUnits = this.board.getLivingUnits('enemy');
    if (playerUnits.length === 0 || enemyUnits.length === 0) {
      return false;
    }

    this.captureCurrentPlacementSnapshot();
    this.prng.reset(seed);
    this.tick = 0;
    this.phase = 'COMBAT';

    const living = this.sortUnitsDeterministically(this.board.getLivingUnits());
    this.reservations.reset(living);

    const artCtx = this.createArtifactContext();
    for (const unit of living) {
      this.artifacts.onCombatStart(unit, artCtx);
    }

    this.eventBus.emit('PHASE_CHANGED', { phase: this.phase, tick: this.tick });
    return true;
  }

  public stepTick(): void {
    if (this.phase !== 'COMBAT') return;

    this.tick += 1;
    this.eventBus.emit('TICK_STARTED', { tick: this.tick });

    const initialLiving = this.sortUnitsDeterministically(
      this.board.getLivingUnits()
    );
    this.reservations.reset(initialLiving);

    const artCtx = this.createArtifactContext();

    // Phase 1: Cooldowns, Passive Mana, Shield/Taunt Expiry, and Burn DoT Ticks
    for (const unit of initialLiving) {
      if (!unit.isAlive) continue;

      if (unit.actionCooldown > 0) {
        unit.actionCooldown = Math.max(0, unit.actionCooldown - 1);
      }
      if (unit.kiteCooldown > 0) {
        unit.kiteCooldown = Math.max(0, unit.kiteCooldown - 1);
      }

      if (unit.tauntRemainingTicks > 0) {
        unit.tauntRemainingTicks = Math.max(0, unit.tauntRemainingTicks - 1);
        const taunter = unit.tauntedByUnitId
          ? this.board.getUnitById(unit.tauntedByUnitId)
          : undefined;
        if (unit.tauntRemainingTicks === 0 || !taunter || !taunter.isAlive) {
          unit.tauntedByUnitId = null;
          unit.tauntRemainingTicks = 0;
        }
      }

      if (unit.shieldRemainingTicks > 0) {
        unit.shieldRemainingTicks = Math.max(0, unit.shieldRemainingTicks - 1);
        if (unit.shieldRemainingTicks === 0) {
          unit.barrierHP = 0;
        }
      }

      if (unit.passiveManaPerTick > 0) {
        unit.addMana(unit.passiveManaPerTick);
      }

      this.artifacts.onTick(unit, artCtx);

      if (unit.burnStacks.length > 0 && unit.isAlive) {
        for (const burn of unit.burnStacks) {
          if (!unit.isAlive) break;
          const burnSource =
            this.board.getUnitById(burn.sourceUnitId) ?? unit;
          this.dealDamageInternal(
            burnSource,
            unit,
            burn.damagePerTick,
            'burn',
            false
          );
          burn.remainingTicks -= 1;
        }
        unit.burnStacks = unit.burnStacks.filter((b) => b.remainingTicks > 0);
      }
    }

    // Check if burn ticks ended combat
    if (this.checkAndHandleCombatEnd()) {
      return;
    }

    // Phase 2: Action Evaluation in Deterministic Initiative Order
    const actingQueue = this.sortUnitsDeterministically(
      this.board.getLivingUnits()
    );
    const combatContext = this.createCombatContext();

    for (const unit of actingQueue) {
      if (!unit.isAlive) continue;

      if (
        this.board.getLivingUnits('player').length === 0 ||
        this.board.getLivingUnits('enemy').length === 0
      ) {
        break;
      }

      if (unit.actionCooldown > 0) {
        continue;
      }

      const behavior = this.behaviors[unit.aiBehavior];
      if (behavior) {
        behavior.evaluateTurn(unit, combatContext);
      }
    }

    this.eventBus.emit('TICK_COMPLETED', {
      tick: this.tick,
      units: this.getUnitSnapshots(),
    });

    this.checkAndHandleCombatEnd();
  }

  private sortUnitsDeterministically(units: UnitEntity[]): UnitEntity[] {
    return [...units].sort((a, b) => {
      if (b.initiative !== a.initiative) return b.initiative - a.initiative;
      if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
      if (a.hex.r !== b.hex.r) return a.hex.r - b.hex.r;
      return a.id.localeCompare(b.id);
    });
  }

  private createArtifactContext(): ArtifactExecutionContext {
    return {
      tick: this.tick,
      eventBus: this.eventBus,
      dealDamage: (
        source,
        target,
        rawAmount,
        damageType,
        triggerOnTakeDamage = false
      ) => {
        this.dealDamageInternal(
          source,
          target,
          rawAmount,
          damageType,
          triggerOnTakeDamage
        );
      },
    };
  }

  private createCombatContext(): CombatContext {
    return {
      tick: this.tick,
      board: this.board,
      reservations: this.reservations,
      eventBus: this.eventBus,
      executePhysicalAttack: (attacker: UnitEntity, target: UnitEntity) => {
        this.executePhysicalAttackInternal(attacker, target);
      },
      dealAbilityDamage: (
        caster: UnitEntity,
        target: UnitEntity,
        rawDamage: number,
        abilityId: string,
        abilityName: string,
        description: string
      ) => {
        this.eventBus.emit('ABILITY_CAST', {
          tick: this.tick,
          casterId: caster.id,
          casterName: caster.name,
          casterTeam: caster.teamId,
          abilityId,
          abilityName,
          targetId: target.id,
          targetName: target.name,
          fromHex: { ...caster.hex },
          toHex: { ...target.hex },
          value: rawDamage,
          description,
        });
        this.dealDamageInternal(caster, target, rawDamage, 'ability', false);
      },
      tryMoveUnit: (
        unit: UnitEntity,
        toHex: AxialCoord,
        reason: 'advance' | 'flank' | 'kite' | 'tether'
      ) => {
        if (!this.board.isValidHex(toHex)) return false;
        const fromHex = { ...unit.hex };
        if (!this.reservations.tryReserveMove(unit.id, fromHex, toHex)) {
          return false;
        }
        unit.hex = { q: toHex.q, r: toHex.r };
        unit.actionCooldown = unit.moveCooldownTicks;

        this.eventBus.emit('UNIT_MOVED', {
          tick: this.tick,
          unitId: unit.id,
          unitName: unit.name,
          teamId: unit.teamId,
          fromHex,
          toHex: { ...toHex },
          reason,
        });
        return true;
      },
      logDecision: (unit: UnitEntity, message: string) => {
        this.eventBus.emit('AI_DECISION_LOG', {
          tick: this.tick,
          unitId: unit.id,
          unitName: unit.name,
          archetype: unit.archetype,
          message,
        });
      },
    };
  }

  private executePhysicalAttackInternal(
    attacker: UnitEntity,
    target: UnitEntity
  ): void {
    if (!attacker.isAlive || !target.isAlive) return;

    const artCtx = this.createArtifactContext();
    this.artifacts.onBeforeAttack(attacker, target, artCtx);

    const rawDamage = attacker.getOutgoingBaseDamage();
    const distance = hexDistance(attacker.hex, target.hex);

    attacker.actionCooldown = attacker.attackCooldownTicks;
    const manaOnAttack = this.arenaConfig?.manaOnAttack ?? 20;
    attacker.addMana(manaOnAttack);

    this.eventBus.emit('UNIT_ATTACKED', {
      tick: this.tick,
      attackerId: attacker.id,
      attackerName: attacker.name,
      attackerTeam: attacker.teamId,
      targetId: target.id,
      targetName: target.name,
      fromHex: { ...attacker.hex },
      toHex: { ...target.hex },
      distance,
      rawDamage,
    });

    const dealt = this.dealDamageInternal(
      attacker,
      target,
      rawDamage,
      'physical',
      true
    );

    // Trigger onHit artifacts (Vampiric Banner lifesteal, Cinderblade burn)
    if (attacker.isAlive && dealt > 0) {
      this.artifacts.onHit(attacker, target, dealt, artCtx);
    }
  }

  private dealDamageInternal(
    source: UnitEntity,
    target: UnitEntity,
    rawAmount: number,
    damageType: 'physical' | 'ability' | 'burn' | 'thorns',
    isPhysicalHit: boolean
  ): number {
    if (!target.isAlive || rawAmount <= 0) return 0;

    const distance = hexDistance(source.hex, target.hex);
    const result = target.applyDamage(rawAmount);

    if (damageType === 'physical' || damageType === 'ability') {
      const manaOnDamage = this.arenaConfig?.manaOnDamage ?? 15;
      if (target.isAlive) {
        target.addMana(manaOnDamage);
      }
    }

    this.eventBus.emit('DAMAGE_DEALT', {
      tick: this.tick,
      sourceId: source.id,
      sourceName: source.name,
      targetId: target.id,
      targetName: target.name,
      targetTeam: target.teamId,
      damage: result.totalDamage,
      barrierAbsorbed: result.barrierAbsorbed,
      hpDamage: result.hpDamage,
      damageType,
      remainingPoolHP: target.currentPoolHP,
      remainingBarrierHP: target.barrierHP,
    });

    if (result.newStackSize !== result.previousStackSize) {
      this.eventBus.emit('STACK_COUNT_CHANGED', {
        tick: this.tick,
        unitId: target.id,
        unitName: target.name,
        teamId: target.teamId,
        previousStackSize: result.previousStackSize,
        newStackSize: result.newStackSize,
        delta: result.newStackSize - result.previousStackSize,
      });
    }

    const artCtx = this.createArtifactContext();

    if (isPhysicalHit && result.totalDamage > 0) {
      this.artifacts.onTakeDamage(
        target,
        source,
        result.totalDamage,
        distance,
        true,
        artCtx
      );
    }

    if (result.died) {
      this.reservations.releaseUnit(target.id);
      this.artifacts.onKill(source, target, artCtx);
      this.artifacts.onDeath(target, source, artCtx);

      this.eventBus.emit('UNIT_DIED', {
        tick: this.tick,
        unitId: target.id,
        unitName: target.name,
        teamId: target.teamId,
        killerId: source.id,
        killerName: source.name,
        hex: { ...target.hex },
      });
    }

    return result.totalDamage;
  }

  private checkAndHandleCombatEnd(): boolean {
    const playerLiving = this.board.getLivingUnits('player');
    const enemyLiving = this.board.getLivingUnits('enemy');

    if (playerLiving.length > 0 && enemyLiving.length > 0) {
      return false;
    }

    let winner: TeamId | 'draw' = 'draw';
    if (playerLiving.length > 0 && enemyLiving.length === 0) {
      winner = 'player';
    } else if (enemyLiving.length > 0 && playerLiving.length === 0) {
      winner = 'enemy';
    }

    this.phase = 'COMBAT_OVER';
    const survivingUnits = this.board
      .getLivingUnits()
      .map((u) => u.toSnapshot());

    this.eventBus.emit('TICK_COMPLETED', {
      tick: this.tick,
      units: this.getUnitSnapshots(),
    });
    this.eventBus.emit('PHASE_CHANGED', {
      phase: this.phase,
      tick: this.tick,
    });
    this.eventBus.emit('COMBAT_ENDED', {
      tick: this.tick,
      winner,
      survivingUnits,
    });

    return true;
  }

  public getPhase(): CombatPhase {
    return this.phase;
  }

  public getTick(): number {
    return this.tick;
  }

  public getBoardState(): BoardState {
    return this.board;
  }

  public getArenaConfig(): ArenaDefinition | null {
    return this.arenaConfig;
  }

  public getUnitDefinition(defId: string): UnitDefinition | undefined {
    return this.unitDefs.get(defId);
  }

  public getArtifactDefinition(
    artifactId: string
  ): ArtifactDefinition | undefined {
    return this.artifactDefs.get(artifactId);
  }

  public getUnitSnapshots(): UnitSnapshot[] {
    return this.board
      .getAllUnits()
      .sort((a, b) => {
        const offA = axialToOffset(a.hex);
        const offB = axialToOffset(b.hex);
        if (offA.row !== offB.row) return offA.row - offB.row;
        if (offA.col !== offB.col) return offA.col - offB.col;
        return a.id.localeCompare(b.id);
      })
      .map((u) => u.toSnapshot());
  }

  public getUnitSnapshot(id: string): UnitSnapshot | undefined {
    return this.board.getUnitById(id)?.toSnapshot();
  }
}
