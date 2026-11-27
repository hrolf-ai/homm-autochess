import {
  AIBehavior,
  CombatContext,
  selectBestEnemyInRange,
  stepTowardHex,
} from './AIBehavior';
import { findPathAStar, getNeighbors, hexDistance } from '../math/HexMath';
import { UnitEntity } from '../sim/UnitEntity';

/**
 * Support AI — TetherHealBehavior
 * - Casts Mend Stack (mend_stack) at 100 mana on the living allied stack with the lowest HP percentage,
 *   restoring `unit.currentStackSize * healPerUnit` HP and reviving fallen troops in that stack!
 * - Tethers adjacent (distance 1) to the highest-threat allied Tank (preferring hexes furthest from enemies).
 * - Attacks nearest enemy in range (3) when already tethered.
 */
export class TetherHealBehavior implements AIBehavior {
  public evaluateTurn(unit: UnitEntity, context: CombatContext): void {
    const allies = context.board.getLivingUnits(unit.teamId);
    const enemyTeam = unit.teamId === 'player' ? 'enemy' : 'player';
    const enemies = context.board.getLivingUnits(enemyTeam);

    // 1. Check Mana Ability: Mend Stack (mend_stack)
    if (unit.mana >= unit.maxMana && allies.length > 0) {
      // Pick wounded ally with lowest HP %, or highest aggroWeight ally if all are at 100%
      const sortedAllies = [...allies].sort((a, b) => {
        const pctA = a.currentPoolHP / a.maxPoolHP;
        const pctB = b.currentPoolHP / b.maxPoolHP;
        if (Math.abs(pctA - pctB) > 1e-6) return pctA - pctB;
        if (b.aggroWeight !== a.aggroWeight) return b.aggroWeight - a.aggroWeight;
        if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
        return a.hex.r - b.hex.r;
      });

      const healTarget = sortedAllies[0];
      const healPerUnit = unit.ability.healPerUnit ?? 12;
      const rawHealAmount = Math.max(1, unit.currentStackSize * healPerUnit);

      unit.consumeFullMana();
      unit.actionCooldown = unit.attackCooldownTicks;

      const healResult = healTarget.applyHeal(rawHealAmount);

      context.eventBus.emit('ABILITY_CAST', {
        tick: context.tick,
        casterId: unit.id,
        casterName: unit.name,
        casterTeam: unit.teamId,
        abilityId: unit.ability.id,
        abilityName: unit.ability.name,
        targetId: healTarget.id,
        targetName: healTarget.name,
        fromHex: { ...unit.hex },
        toHex: { ...healTarget.hex },
        value: healResult.healedAmount > 0 ? healResult.healedAmount : rawHealAmount,
        description: `${unit.name} cast ${unit.ability.name} on ${healTarget.name} (+${healResult.healedAmount} HP)`,
      });

      context.eventBus.emit('UNIT_HEALED', {
        tick: context.tick,
        sourceId: unit.id,
        sourceName: unit.name,
        targetId: healTarget.id,
        targetName: healTarget.name,
        healAmount: healResult.healedAmount,
        newPoolHP: healTarget.currentPoolHP,
        newStackSize: healTarget.currentStackSize,
        reason: 'mend_stack',
      });

      if (healResult.newStackSize !== healResult.previousStackSize) {
        context.eventBus.emit('STACK_COUNT_CHANGED', {
          tick: context.tick,
          unitId: healTarget.id,
          unitName: healTarget.name,
          teamId: healTarget.teamId,
          previousStackSize: healResult.previousStackSize,
          newStackSize: healResult.newStackSize,
          delta: healResult.newStackSize - healResult.previousStackSize,
        });
      }

      context.logDecision(
        unit,
        `Cast ${unit.ability.name} on ${healTarget.name} (+${healResult.healedAmount} HP, stack ${healResult.previousStackSize}->${healResult.newStackSize})`
      );
      return;
    }

    // 2. Find highest-threat allied Tank (or highest aggroWeight ally other than self)
    const otherAllies = allies.filter((a) => a.id !== unit.id);
    const anchorAlly = otherAllies.sort((a, b) => {
      const aIsTank = a.archetype === 'Tank' ? 1 : 0;
      const bIsTank = b.archetype === 'Tank' ? 1 : 0;
      if (aIsTank !== bIsTank) return bIsTank - aIsTank;
      if (b.aggroWeight !== a.aggroWeight) return b.aggroWeight - a.aggroWeight;
      if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
      return a.hex.r - b.hex.r;
    })[0];

    if (anchorAlly && hexDistance(unit.hex, anchorAlly.hex) > 1) {
      const occupiedSet = context.reservations.getOccupiedSet(unit.id);
      const tetherNeighbors = getNeighbors(
        anchorAlly.hex,
        context.board.cols,
        context.board.rows
      ).filter((nHex) => !context.reservations.isOccupied(nHex, unit.id));

      const scoredTetherHexes = tetherNeighbors
        .map((nHex) => {
          let minEnemyDist = Infinity;
          for (const enemy of enemies) {
            const d = hexDistance(nHex, enemy.hex);
            if (d < minEnemyDist) minEnemyDist = d;
          }
          const path = findPathAStar(
            unit.hex,
            nHex,
            occupiedSet,
            context.board.cols,
            context.board.rows
          );
          return {
            hex: nHex,
            minEnemyDist,
            path,
            pathLen: path.length > 0 ? path.length : 999,
          };
        })
        .filter((entry) => entry.path.length > 0)
        .sort((a, b) => {
          // Prefer safest hex behind the tank (largest distance from enemies), then shortest path
          if (b.minEnemyDist !== a.minEnemyDist) {
            return b.minEnemyDist - a.minEnemyDist;
          }
          if (a.pathLen !== b.pathLen) return a.pathLen - b.pathLen;
          if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
          return a.hex.r - b.hex.r;
        });

      if (scoredTetherHexes.length > 0) {
        const nextStep = scoredTetherHexes[0].path[0];
        if (context.tryMoveUnit(unit, nextStep, 'tether')) {
          context.logDecision(unit, `Tethering toward ally ${anchorAlly.name}`);
          return;
        }
      }
    }

    // 3. If already tethered (or no anchor ally needs tethering), attack enemy in range
    if (enemies.length === 0) return;
    const targetInRange = selectBestEnemyInRange(unit, enemies, false);
    if (targetInRange) {
      context.executePhysicalAttack(unit, targetInRange);
      return;
    }

    // 4. If no anchor ally is alive and no enemy in range, advance toward nearest enemy
    if (!anchorAlly) {
      const nearestEnemy = [...enemies].sort(
        (a, b) => hexDistance(unit.hex, a.hex) - hexDistance(unit.hex, b.hex)
      )[0];
      if (nearestEnemy && stepTowardHex(unit, nearestEnemy.hex, 'advance', context)) {
        context.logDecision(unit, `Advancing toward ${nearestEnemy.name}`);
      }
    }
  }
}
