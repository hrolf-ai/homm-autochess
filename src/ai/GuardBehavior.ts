import {
  AIBehavior,
  CombatContext,
  selectBestEnemyInRange,
  stepTowardHex,
} from './AIBehavior';
import { hexDistance } from '../math/HexMath';
import { UnitEntity } from '../sim/UnitEntity';

/**
 * Tank AI — GuardBehavior
 * - Casts Phalanx Wall (aegis_taunt) at 100 mana: +25% maxPoolHP barrier for 6 ticks & taunts adjacent enemies.
 * - Attacks highest-aggro / closest enemy in melee range (1).
 * - Advances toward nearest enemy stack if none in melee range.
 */
export class GuardBehavior implements AIBehavior {
  public evaluateTurn(unit: UnitEntity, context: CombatContext): void {
    const enemyTeam = unit.teamId === 'player' ? 'enemy' : 'player';
    const enemies = context.board.getLivingUnits(enemyTeam);
    if (enemies.length === 0) return;

    // 1. Check Mana Ability: Phalanx Wall (aegis_taunt)
    if (unit.mana >= unit.maxMana) {
      const barrierPct = unit.ability.barrierPct ?? 0.25;
      const durationTicks = unit.ability.durationTicks ?? 6;
      const tauntRadius = unit.ability.tauntRadius ?? 1;
      const barrierAmount = Math.max(1, Math.round(unit.maxPoolHP * barrierPct));

      unit.consumeFullMana();
      unit.addBarrier(barrierAmount, durationTicks);

      let tauntedCount = 0;
      for (const enemy of enemies) {
        if (hexDistance(unit.hex, enemy.hex) <= tauntRadius) {
          enemy.applyTaunt(unit.id, durationTicks);
          tauntedCount++;
        }
      }

      unit.actionCooldown = unit.attackCooldownTicks;

      context.eventBus.emit('ABILITY_CAST', {
        tick: context.tick,
        casterId: unit.id,
        casterName: unit.name,
        casterTeam: unit.teamId,
        abilityId: unit.ability.id,
        abilityName: unit.ability.name,
        targetId: unit.id,
        targetName: unit.name,
        fromHex: { ...unit.hex },
        toHex: { ...unit.hex },
        value: barrierAmount,
        description: `${unit.name} cast ${unit.ability.name} (+${barrierAmount} Barrier, taunted ${tauntedCount} enemies)`,
      });

      context.logDecision(
        unit,
        `Cast ${unit.ability.name}: +${barrierAmount} barrier & taunted ${tauntedCount} adjacent enemies`
      );
      return;
    }

    // 2. Attack enemy in melee range if available
    const targetInRange = selectBestEnemyInRange(unit, enemies, true);
    if (targetInRange) {
      context.executePhysicalAttack(unit, targetInRange);
      return;
    }

    // 3. Advance toward nearest living enemy
    const sortedByDistance = [...enemies].sort((a, b) => {
      const dA = hexDistance(unit.hex, a.hex);
      const dB = hexDistance(unit.hex, b.hex);
      if (dA !== dB) return dA - dB;
      if (b.aggroWeight !== a.aggroWeight) return b.aggroWeight - a.aggroWeight;
      if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
      return a.hex.r - b.hex.r;
    });

    for (const candidate of sortedByDistance) {
      if (stepTowardHex(unit, candidate.hex, 'advance', context)) {
        context.logDecision(unit, `Advancing toward ${candidate.name}`);
        return;
      }
    }
  }
}
