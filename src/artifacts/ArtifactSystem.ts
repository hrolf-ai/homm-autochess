import { ArtifactDefinition } from '../types/contracts';
import { EventBus } from '../core/EventBus';
import { UnitEntity } from '../sim/UnitEntity';

export interface ArtifactExecutionContext {
  tick: number;
  eventBus: EventBus;
  dealDamage: (
    source: UnitEntity,
    target: UnitEntity,
    rawAmount: number,
    damageType: 'physical' | 'ability' | 'burn' | 'thorns',
    triggerOnTakeDamage?: boolean
  ) => void;
}

export class ArtifactSystem {
  private definitions: Map<string, ArtifactDefinition> = new Map();

  public registerArtifacts(defs: ArtifactDefinition[]): void {
    this.definitions.clear();
    for (const def of defs) {
      this.definitions.set(def.id, def);
    }
  }

  public getDefinition(id: string): ArtifactDefinition | undefined {
    return this.definitions.get(id);
  }

  public onCombatStart(unit: UnitEntity, _context: ArtifactExecutionContext): void {
    if (!unit.isAlive) return;
    // Extensible hook for start-of-combat artifacts
  }

  public onTick(unit: UnitEntity, _context: ArtifactExecutionContext): void {
    if (!unit.isAlive) return;
    // Extensible hook for per-tick artifacts
  }

  public onBeforeAttack(
    attacker: UnitEntity,
    target: UnitEntity,
    _context: ArtifactExecutionContext
  ): void {
    if (!attacker.isAlive || !target.isAlive) return;
    // Extensible hook before physical attack
  }

  public onHit(
    attacker: UnitEntity,
    target: UnitEntity,
    physicalDamageDealt: number,
    context: ArtifactExecutionContext
  ): void {
    if (!attacker.isAlive || physicalDamageDealt <= 0) return;

    for (const artifactId of attacker.equippedArtifactIds) {
      const def = this.definitions.get(artifactId);
      const ratio = def?.params.lifestealRatio ?? 0.25;
      const artifactName = def?.name ?? artifactId;

      if (artifactId === 'vampiric_banner' || def?.params.lifestealRatio) {
        const rawHeal = Math.max(1, Math.round(physicalDamageDealt * ratio));
        const healResult = attacker.applyHeal(rawHeal);

        context.eventBus.emit('ARTIFACT_TRIGGERED', {
          tick: context.tick,
          ownerId: attacker.id,
          ownerName: attacker.name,
          artifactId,
          artifactName,
          hook: 'onHit',
          targetId: attacker.id,
          targetName: attacker.name,
          value: healResult.healedAmount > 0 ? healResult.healedAmount : rawHeal,
          description: `${artifactName} healed ${attacker.name} for ${healResult.healedAmount} HP`,
        });

        context.eventBus.emit('UNIT_HEALED', {
          tick: context.tick,
          sourceId: attacker.id,
          sourceName: attacker.name,
          targetId: attacker.id,
          targetName: attacker.name,
          healAmount: healResult.healedAmount,
          newPoolHP: attacker.currentPoolHP,
          newStackSize: attacker.currentStackSize,
          reason: 'lifesteal',
        });

        if (healResult.newStackSize !== healResult.previousStackSize) {
          context.eventBus.emit('STACK_COUNT_CHANGED', {
            tick: context.tick,
            unitId: attacker.id,
            unitName: attacker.name,
            teamId: attacker.teamId,
            previousStackSize: healResult.previousStackSize,
            newStackSize: healResult.newStackSize,
            delta: healResult.newStackSize - healResult.previousStackSize,
          });
        }
      }

      if (
        (artifactId === 'cinderblade' || def?.params.totalMaxHpPct) &&
        target.isAlive
      ) {
        const totalPct = def?.params.totalMaxHpPct ?? 0.02;
        const durationTicks = def?.params.durationTicks ?? 4;
        const dmgPerTick = Math.max(
          1,
          Math.round((target.maxPoolHP * totalPct) / durationTicks)
        );
        target.addBurnStack(attacker.id, dmgPerTick, durationTicks);

        context.eventBus.emit('ARTIFACT_TRIGGERED', {
          tick: context.tick,
          ownerId: attacker.id,
          ownerName: attacker.name,
          artifactId,
          artifactName,
          hook: 'onHit',
          targetId: target.id,
          targetName: target.name,
          value: dmgPerTick * durationTicks,
          description: `${artifactName} ignited ${target.name} (${dmgPerTick} burn/tick for ${durationTicks} ticks)`,
        });
      }
    }
  }

  public onTakeDamage(
    target: UnitEntity,
    attacker: UnitEntity,
    damageTaken: number,
    distance: number,
    isPhysicalHit: boolean,
    context: ArtifactExecutionContext
  ): void {
    if (damageTaken <= 0 || !attacker.isAlive) return;

    for (const artifactId of target.equippedArtifactIds) {
      const def = this.definitions.get(artifactId);
      const artifactName = def?.name ?? artifactId;

      if (artifactId === 'aegis_of_thorns' || def?.params.reflectRatio) {
        const meleeOnly = def?.params.meleeOnly ?? true;
        if (isPhysicalHit && (!meleeOnly || distance === 1)) {
          const reflectRatio = def?.params.reflectRatio ?? 0.2;
          const reflectDamage = Math.max(1, Math.round(damageTaken * reflectRatio));

          context.eventBus.emit('ARTIFACT_TRIGGERED', {
            tick: context.tick,
            ownerId: target.id,
            ownerName: target.name,
            artifactId,
            artifactName,
            hook: 'onTakeDamage',
            targetId: attacker.id,
            targetName: attacker.name,
            value: reflectDamage,
            description: `${artifactName} reflected ${reflectDamage} thorns damage to ${attacker.name}`,
          });

          context.dealDamage(target, attacker, reflectDamage, 'thorns', false);
        }
      }
    }
  }

  public onKill(
    killer: UnitEntity,
    victim: UnitEntity,
    context: ArtifactExecutionContext
  ): void {
    if (!killer.isAlive) return;

    for (const artifactId of killer.equippedArtifactIds) {
      const def = this.definitions.get(artifactId);
      const artifactName = def?.name ?? artifactId;

      if (
        artifactId === 'soul_harvester' ||
        def?.hook === 'onKill' ||
        def?.params.reviveCountOnKill
      ) {
        const reviveCount = def?.params.reviveCountOnKill ?? 2;
        const rawHeal = Math.max(1, Math.round(reviveCount * killer.baseHP));
        const healResult = killer.applyHeal(rawHeal);

        context.eventBus.emit('ARTIFACT_TRIGGERED', {
          tick: context.tick,
          ownerId: killer.id,
          ownerName: killer.name,
          artifactId,
          artifactName,
          hook: 'onKill',
          targetId: killer.id,
          targetName: killer.name,
          value: healResult.healedAmount > 0 ? healResult.healedAmount : rawHeal,
          description: `${artifactName} harvested ${victim.name}'s soul, restoring ${healResult.healedAmount} HP to ${killer.name}`,
        });

        context.eventBus.emit('UNIT_HEALED', {
          tick: context.tick,
          sourceId: killer.id,
          sourceName: killer.name,
          targetId: killer.id,
          targetName: killer.name,
          healAmount: healResult.healedAmount,
          newPoolHP: killer.currentPoolHP,
          newStackSize: killer.currentStackSize,
          reason: 'soul_harvest',
        });

        if (healResult.newStackSize !== healResult.previousStackSize) {
          context.eventBus.emit('STACK_COUNT_CHANGED', {
            tick: context.tick,
            unitId: killer.id,
            unitName: killer.name,
            teamId: killer.teamId,
            previousStackSize: healResult.previousStackSize,
            newStackSize: healResult.newStackSize,
            delta: healResult.newStackSize - healResult.previousStackSize,
          });
        }
      }
    }
  }

  public onDeath(
    victim: UnitEntity,
    killer: UnitEntity,
    _context: ArtifactExecutionContext
  ): void {
    void victim;
    void killer;
  }
}
