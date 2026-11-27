import {
  AIBehavior,
  CombatContext,
  getTauntTargetInRange,
  selectBestEnemyInRange,
  stepTowardHex,
} from './AIBehavior';
import { findPathAStar, getNeighbors, hexDistance } from '../math/HexMath';
import { UnitEntity } from '../sim/UnitEntity';

/**
 * Assassin AI — DiveBehavior
 * - Ignores frontline tanks and selects the living enemy unit in the furthest backline row.
 * - Paths to the least-contested unoccupied neighbor hex of that backline target.
 * - At 100 mana when adjacent to target (or any adjacent enemy if blocked), casts Umbral Execution (2.2x damage).
 */
export class DiveBehavior implements AIBehavior {
  public evaluateTurn(unit: UnitEntity, context: CombatContext): void {
    const enemyTeam = unit.teamId === 'player' ? 'enemy' : 'player';
    const enemies = context.board.getLivingUnits(enemyTeam);
    if (enemies.length === 0) return;

    // Respect taunt override if an adjacent taunter is forcing focus
    const tauntTarget = getTauntTargetInRange(unit, enemies);
    if (tauntTarget) {
      this.attackOrExecuteTarget(unit, tauntTarget, context);
      return;
    }

    // Select furthest backline enemy:
    // Player deploys on rows 0..3 -> enemy backline is highest row index (7 down to 4)
    // Enemy deploys on rows 4..7 -> player backline is lowest row index (0 up to 3)
    const backlineCandidates = [...enemies].sort((a, b) => {
      const rowDiff =
        unit.teamId === 'player' ? b.row - a.row : a.row - b.row;
      if (rowDiff !== 0) return rowDiff;
      if (a.aggroWeight !== b.aggroWeight) return a.aggroWeight - b.aggroWeight;
      if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
      return a.hex.r - b.hex.r;
    });

    const primaryTarget = backlineCandidates[0];

    // If already in attack range of primary backline target, strike or cast ability!
    if (hexDistance(unit.hex, primaryTarget.hex) <= unit.attackRange) {
      this.attackOrExecuteTarget(unit, primaryTarget, context);
      return;
    }

    // Otherwise, find the least-contested unoccupied neighbor hex of primaryTarget
    const targetNeighbors = getNeighbors(
      primaryTarget.hex,
      context.board.cols,
      context.board.rows
    ).filter((nHex) => !context.reservations.isOccupied(nHex, unit.id));

    const occupiedSet = context.reservations.getOccupiedSet(unit.id);

    if (targetNeighbors.length > 0) {
      const scoredNeighbors = targetNeighbors
        .map((nHex) => {
          // Contested score = count of living enemies adjacent to this landing hex
          const adjacentEnemies = enemies.filter(
            (e) => hexDistance(nHex, e.hex) <= 1
          ).length;
          const path = findPathAStar(
            unit.hex,
            nHex,
            occupiedSet,
            context.board.cols,
            context.board.rows
          );
          return {
            hex: nHex,
            adjacentEnemies,
            path,
            pathLen: path.length > 0 ? path.length : 999,
          };
        })
        .filter((entry) => entry.path.length > 0)
        .sort((a, b) => {
          if (a.adjacentEnemies !== b.adjacentEnemies) {
            return a.adjacentEnemies - b.adjacentEnemies;
          }
          if (a.pathLen !== b.pathLen) return a.pathLen - b.pathLen;
          if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
          return a.hex.r - b.hex.r;
        });

      if (scoredNeighbors.length > 0) {
        const bestNextStep = scoredNeighbors[0].path[0];
        if (context.tryMoveUnit(unit, bestNextStep, 'flank')) {
          context.logDecision(
            unit,
            `Flanking toward backline target ${primaryTarget.name}`
          );
          return;
        }
      }
    }

    // Fallback: step directly toward primaryTarget via A*
    if (stepTowardHex(unit, primaryTarget.hex, 'flank', context)) {
      context.logDecision(unit, `Diving toward ${primaryTarget.name}`);
      return;
    }

    // If completely blocked from moving, attack any adjacent enemy in range
    const fallbackEnemy = selectBestEnemyInRange(unit, enemies, false);
    if (fallbackEnemy) {
      this.attackOrExecuteTarget(unit, fallbackEnemy, context);
    }
  }

  private attackOrExecuteTarget(
    unit: UnitEntity,
    target: UnitEntity,
    context: CombatContext
  ): void {
    if (unit.mana >= unit.maxMana) {
      const mult = unit.ability.damageMultiplier ?? 2.2;
      const rawAbilityDamage = Math.max(
        1,
        Math.round(unit.getOutgoingBaseDamage() * mult)
      );
      unit.consumeFullMana();
      unit.actionCooldown = unit.attackCooldownTicks;

      context.dealAbilityDamage(
        unit,
        target,
        rawAbilityDamage,
        unit.ability.id,
        unit.ability.name,
        `${unit.name} executed ${unit.ability.name} on ${target.name} for ${rawAbilityDamage} damage`
      );
      context.logDecision(
        unit,
        `Cast ${unit.ability.name} on ${target.name} (${rawAbilityDamage} dmg)`
      );
      return;
    }

    context.executePhysicalAttack(unit, target);
  }
}
