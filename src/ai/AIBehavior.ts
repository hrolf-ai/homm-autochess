import { AxialCoord } from '../types/contracts';
import { EventBus } from '../core/EventBus';
import { findPathAStar, hexDistance } from '../math/HexMath';
import { BoardState } from '../sim/BoardState';
import { ReservationTable } from '../sim/ReservationTable';
import { UnitEntity } from '../sim/UnitEntity';

export interface CombatContext {
  tick: number;
  board: BoardState;
  reservations: ReservationTable;
  eventBus: EventBus;
  executePhysicalAttack: (attacker: UnitEntity, target: UnitEntity) => void;
  dealAbilityDamage: (
    caster: UnitEntity,
    target: UnitEntity,
    rawDamage: number,
    abilityId: string,
    abilityName: string,
    description: string
  ) => void;
  tryMoveUnit: (
    unit: UnitEntity,
    toHex: AxialCoord,
    reason: 'advance' | 'flank' | 'kite' | 'tether'
  ) => boolean;
  logDecision: (unit: UnitEntity, message: string) => void;
}

export interface AIBehavior {
  evaluateTurn(unit: UnitEntity, context: CombatContext): void;
}

/**
 * Taunt Override Helper:
 * If `unit.tauntedByUnitId` refers to a living enemy within `unit.attackRange`,
 * returns that taunting enemy so the unit is forced to target it.
 */
export function getTauntTargetInRange(
  unit: UnitEntity,
  enemies: UnitEntity[]
): UnitEntity | undefined {
  if (!unit.tauntedByUnitId || unit.tauntRemainingTicks <= 0) {
    return undefined;
  }
  const taunter = enemies.find(
    (e) => e.id === unit.tauntedByUnitId && e.isAlive
  );
  if (!taunter) return undefined;

  if (hexDistance(unit.hex, taunter.hex) <= unit.attackRange) {
    return taunter;
  }
  return undefined;
}

/**
 * Deterministic comparator for enemy targets in range:
 * 1. Shortest distance first
 * 2. Highest aggroWeight first (unless `preferLowestAggro` is true)
 * 3. Smallest q, then smallest r
 */
export function selectBestEnemyInRange(
  unit: UnitEntity,
  enemies: UnitEntity[],
  preferHighestAggro = true
): UnitEntity | undefined {
  const taunter = getTauntTargetInRange(unit, enemies);
  if (taunter) return taunter;

  const inRange = enemies.filter(
    (e) => e.isAlive && hexDistance(unit.hex, e.hex) <= unit.attackRange
  );
  if (inRange.length === 0) return undefined;

  inRange.sort((a, b) => {
    const distA = hexDistance(unit.hex, a.hex);
    const distB = hexDistance(unit.hex, b.hex);
    if (distA !== distB) return distA - distB;
    if (a.aggroWeight !== b.aggroWeight) {
      return preferHighestAggro
        ? b.aggroWeight - a.aggroWeight
        : a.aggroWeight - b.aggroWeight;
    }
    if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
    return a.hex.r - b.hex.r;
  });

  return inRange[0];
}

/**
 * Step 1 hex along A* path toward `goalHex`.
 */
export function stepTowardHex(
  unit: UnitEntity,
  goalHex: AxialCoord,
  reason: 'advance' | 'flank' | 'kite' | 'tether',
  context: CombatContext
): boolean {
  const occupied = context.reservations.getOccupiedSet(unit.id);
  const path = findPathAStar(
    unit.hex,
    goalHex,
    occupied,
    context.board.cols,
    context.board.rows
  );
  if (path.length === 0) return false;
  const nextStep = path[0];
  if (context.reservations.isOccupied(nextStep, unit.id)) {
    return false;
  }
  return context.tryMoveUnit(unit, nextStep, reason);
}
