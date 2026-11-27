import {
  AIBehavior,
  CombatContext,
  selectBestEnemyInRange,
  stepTowardHex,
} from './AIBehavior';
import { getNeighbors, hexDistance } from '../math/HexMath';
import { UnitEntity } from '../sim/UnitEntity';

/**
 * Archer AI — KiteBehavior
 * - Stutter-step Kite Check: If any living enemy melee unit (attackRange === 1) is adjacent (distance === 1)
 *   and `unit.kiteCooldown === 0`, steps 1 hex to the unoccupied neighbor that maximizes minimum distance
 *   to all living enemies, sets `kiteCooldown = 2`, and logs `'kite'`.
 * - At 100 mana, casts Starlight Volley (1.75x damage) on best target in range (4).
 * - Otherwise fires ranged attack at nearest enemy in range (4), or advances if none in range.
 */
export class KiteBehavior implements AIBehavior {
  public evaluateTurn(unit: UnitEntity, context: CombatContext): void {
    const enemyTeam = unit.teamId === 'player' ? 'enemy' : 'player';
    const enemies = context.board.getLivingUnits(enemyTeam);
    if (enemies.length === 0) return;

    // 1. Check Stutter-Step Kite condition
    const adjacentMeleeThreats = enemies.filter(
      (e) => e.attackRange <= 1 && hexDistance(unit.hex, e.hex) === 1
    );

    if (adjacentMeleeThreats.length > 0 && unit.kiteCooldown === 0) {
      const candidateNeighbors = getNeighbors(
        unit.hex,
        context.board.cols,
        context.board.rows
      ).filter((nHex) => !context.reservations.isOccupied(nHex, unit.id));

      const scoredKiteHexes = candidateNeighbors
        .map((nHex) => {
          let minEnemyDist = Infinity;
          let minThreatDist = Infinity;
          for (const enemy of enemies) {
            const d = hexDistance(nHex, enemy.hex);
            if (d < minEnemyDist) minEnemyDist = d;
          }
          for (const threat of adjacentMeleeThreats) {
            const d = hexDistance(nHex, threat.hex);
            if (d < minThreatDist) minThreatDist = d;
          }
          return { hex: nHex, minEnemyDist, minThreatDist };
        })
        // Must increase distance from the adjacent melee threat (> 1)
        .filter((entry) => entry.minThreatDist > 1)
        .sort((a, b) => {
          if (b.minEnemyDist !== a.minEnemyDist) {
            return b.minEnemyDist - a.minEnemyDist;
          }
          if (b.minThreatDist !== a.minThreatDist) {
            return b.minThreatDist - a.minThreatDist;
          }
          if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
          return a.hex.r - b.hex.r;
        });

      if (scoredKiteHexes.length > 0) {
        const bestRetreatHex = scoredKiteHexes[0].hex;
        if (context.tryMoveUnit(unit, bestRetreatHex, 'kite')) {
          unit.kiteCooldown = unit.kiteCooldownMax;
          context.logDecision(
            unit,
            `Kited 1 hex away from melee threat ${adjacentMeleeThreats[0].name} (cooldown ${unit.kiteCooldownMax}t)`
          );
          return;
        }
      }
    }

    // 2. Check for target in attack range (4)
    const targetInRange = selectBestEnemyInRange(unit, enemies, false);
    if (targetInRange) {
      if (unit.mana >= unit.maxMana) {
        const mult = unit.ability.damageMultiplier ?? 1.75;
        const volleyDamage = Math.max(
          1,
          Math.round(unit.getOutgoingBaseDamage() * mult)
        );
        unit.consumeFullMana();
        unit.actionCooldown = unit.attackCooldownTicks;

        context.dealAbilityDamage(
          unit,
          targetInRange,
          volleyDamage,
          unit.ability.id,
          unit.ability.name,
          `${unit.name} fired ${unit.ability.name} at ${targetInRange.name} for ${volleyDamage} damage`
        );
        context.logDecision(
          unit,
          `Cast ${unit.ability.name} on ${targetInRange.name} (${volleyDamage} dmg)`
        );
        return;
      }

      context.executePhysicalAttack(unit, targetInRange);
      return;
    }

    // 3. Advance toward nearest enemy if out of range
    const nearestEnemies = [...enemies].sort((a, b) => {
      const dA = hexDistance(unit.hex, a.hex);
      const dB = hexDistance(unit.hex, b.hex);
      if (dA !== dB) return dA - dB;
      if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
      return a.hex.r - b.hex.r;
    });

    for (const enemy of nearestEnemies) {
      if (stepTowardHex(unit, enemy.hex, 'advance', context)) {
        context.logDecision(unit, `Advancing to get ${enemy.name} in bow range`);
        return;
      }
    }
  }
}
