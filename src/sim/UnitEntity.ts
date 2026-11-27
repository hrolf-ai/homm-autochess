import {
  AIBehaviorId,
  ArchetypeId,
  AxialCoord,
  BurnStackStatus,
  TeamId,
  UnitAbilityConfig,
  UnitDefinition,
  UnitSnapshot,
  UnitVisualConfig,
} from '../types/contracts';
import { axialToOffset } from '../math/HexMath';

export interface DamageApplicationResult {
  totalDamage: number;
  barrierAbsorbed: number;
  hpDamage: number;
  previousStackSize: number;
  newStackSize: number;
  died: boolean;
}

export interface HealApplicationResult {
  healedAmount: number;
  previousStackSize: number;
  newStackSize: number;
}

export class UnitEntity {
  public readonly id: string;
  public readonly defId: string;
  public readonly name: string;
  public readonly teamId: TeamId;
  public readonly archetype: ArchetypeId;
  public readonly aiBehavior: AIBehaviorId;
  public readonly ability: UnitAbilityConfig;
  public readonly visuals: UnitVisualConfig;

  public hex: AxialCoord;

  public readonly initialStackSize: number;
  public currentStackSize: number;

  public readonly baseHP: number;
  public readonly baseAttack: number;
  public readonly maxPoolHP: number;
  public currentPoolHP: number;
  public barrierHP: number = 0;

  public mana: number = 0;
  public readonly maxMana: number;
  public readonly passiveManaPerTick: number;

  public readonly attackRange: number;
  public readonly initiative: number;
  public readonly moveCooldownTicks: number;
  public readonly attackCooldownTicks: number;
  public readonly aggroWeight: number;
  public readonly kiteCooldownMax: number;

  public actionCooldown: number = 0;
  public kiteCooldown: number = 0;

  public tauntedByUnitId: string | null = null;
  public tauntRemainingTicks: number = 0;
  public shieldRemainingTicks: number = 0;

  public burnStacks: BurnStackStatus[] = [];
  public equippedArtifactIds: string[] = [];
  public isAlive: boolean = true;

  constructor(
    id: string,
    def: UnitDefinition,
    teamId: TeamId,
    stackSize: number,
    hex: AxialCoord,
    equippedArtifactIds: string[] = []
  ) {
    this.id = id;
    this.defId = def.id;
    this.name = def.name;
    this.teamId = teamId;
    this.archetype = def.archetype;
    this.aiBehavior = def.aiBehavior;
    this.ability = { ...def.ability };
    this.visuals = { ...def.visuals };

    this.hex = { q: hex.q, r: hex.r };

    this.initialStackSize = Math.max(1, Math.floor(stackSize));
    this.currentStackSize = this.initialStackSize;

    this.baseHP = def.stats.baseHP;
    this.baseAttack = def.stats.baseAttack;
    this.maxPoolHP = this.initialStackSize * this.baseHP;
    this.currentPoolHP = this.maxPoolHP;

    this.maxMana = def.stats.maxMana;
    this.passiveManaPerTick = def.stats.passiveManaPerTick ?? 0;

    this.attackRange = def.stats.attackRange;
    this.initiative = def.stats.initiative;
    this.moveCooldownTicks = def.stats.moveCooldownTicks;
    this.attackCooldownTicks = def.stats.attackCooldownTicks;
    this.aggroWeight = def.stats.aggroWeight;
    this.kiteCooldownMax = def.stats.kiteCooldownTicks ?? 2;

    this.equippedArtifactIds = [...equippedArtifactIds];
  }

  public get col(): number {
    return axialToOffset(this.hex).col;
  }

  public get row(): number {
    return axialToOffset(this.hex).row;
  }

  /**
   * HoMM2 Stack Attrition Model:
   * Outgoing damage scales linearly with surviving troops in the stack.
   */
  public getOutgoingBaseDamage(): number {
    if (!this.isAlive || this.currentStackSize <= 0) return 0;
    return this.currentStackSize * this.baseAttack;
  }

  public recalculateStackSize(): number {
    if (this.currentPoolHP <= 0) {
      this.currentPoolHP = 0;
      this.currentStackSize = 0;
      this.isAlive = false;
      return 0;
    }
    this.currentStackSize = Math.ceil(this.currentPoolHP / this.baseHP);
    return this.currentStackSize;
  }

  public applyDamage(rawAmount: number): DamageApplicationResult {
    const sanitized = Math.max(0, Math.round(rawAmount));
    const previousStackSize = this.currentStackSize;

    if (!this.isAlive || sanitized <= 0) {
      return {
        totalDamage: 0,
        barrierAbsorbed: 0,
        hpDamage: 0,
        previousStackSize,
        newStackSize: previousStackSize,
        died: false,
      };
    }

    const barrierAbsorbed = Math.min(this.barrierHP, sanitized);
    this.barrierHP -= barrierAbsorbed;
    if (this.barrierHP <= 0) {
      this.barrierHP = 0;
      this.shieldRemainingTicks = 0;
    }

    const remainingDamage = sanitized - barrierAbsorbed;
    const hpDamage = Math.min(this.currentPoolHP, remainingDamage);
    this.currentPoolHP -= hpDamage;

    const newStackSize = this.recalculateStackSize();
    const died = !this.isAlive;

    if (died) {
      this.burnStacks = [];
      this.barrierHP = 0;
      this.shieldRemainingTicks = 0;
      this.tauntedByUnitId = null;
      this.tauntRemainingTicks = 0;
    }

    return {
      totalDamage: barrierAbsorbed + hpDamage,
      barrierAbsorbed,
      hpDamage,
      previousStackSize,
      newStackSize,
      died,
    };
  }

  public applyHeal(amount: number): HealApplicationResult {
    const sanitized = Math.max(0, Math.round(amount));
    const previousStackSize = this.currentStackSize;

    if (!this.isAlive || sanitized <= 0) {
      return {
        healedAmount: 0,
        previousStackSize,
        newStackSize: previousStackSize,
      };
    }

    const prevHP = this.currentPoolHP;
    this.currentPoolHP = Math.min(this.maxPoolHP, this.currentPoolHP + sanitized);
    const healedAmount = this.currentPoolHP - prevHP;
    const newStackSize = this.recalculateStackSize();

    return {
      healedAmount,
      previousStackSize,
      newStackSize,
    };
  }

  public addMana(amount: number): void {
    if (!this.isAlive || amount <= 0) return;
    this.mana = Math.min(this.maxMana, this.mana + amount);
  }

  public consumeFullMana(): void {
    this.mana = 0;
  }

  public addBarrier(amount: number, durationTicks: number): void {
    if (!this.isAlive || amount <= 0) return;
    this.barrierHP += Math.round(amount);
    this.shieldRemainingTicks = Math.max(this.shieldRemainingTicks, durationTicks);
  }

  public applyTaunt(taunterId: string, durationTicks: number): void {
    if (!this.isAlive) return;
    this.tauntedByUnitId = taunterId;
    this.tauntRemainingTicks = Math.max(this.tauntRemainingTicks, durationTicks);
  }

  public addBurnStack(
    sourceUnitId: string,
    damagePerTick: number,
    durationTicks: number
  ): void {
    if (!this.isAlive) return;
    this.burnStacks.push({
      sourceUnitId,
      damagePerTick: Math.max(1, Math.round(damagePerTick)),
      remainingTicks: durationTicks,
    });
  }

  public toSnapshot(): UnitSnapshot {
    const { col, row } = axialToOffset(this.hex);
    return {
      id: this.id,
      defId: this.defId,
      name: this.name,
      teamId: this.teamId,
      archetype: this.archetype,
      aiBehavior: this.aiBehavior,
      hex: { q: this.hex.q, r: this.hex.r },
      col,
      row,
      initialStackSize: this.initialStackSize,
      currentStackSize: this.currentStackSize,
      baseHP: this.baseHP,
      baseAttack: this.baseAttack,
      maxPoolHP: this.maxPoolHP,
      currentPoolHP: this.currentPoolHP,
      barrierHP: this.barrierHP,
      mana: this.mana,
      maxMana: this.maxMana,
      attackRange: this.attackRange,
      initiative: this.initiative,
      actionCooldown: this.actionCooldown,
      kiteCooldown: this.kiteCooldown,
      tauntedByUnitId: this.tauntedByUnitId,
      tauntRemainingTicks: this.tauntRemainingTicks,
      shieldRemainingTicks: this.shieldRemainingTicks,
      burnStacks: this.burnStacks.map((b) => ({ ...b })),
      equippedArtifactIds: [...this.equippedArtifactIds],
      isAlive: this.isAlive,
      visuals: { ...this.visuals },
    };
  }
}
