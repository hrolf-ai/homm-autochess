import {
  AxialCoord,
  HeroArmyStack,
  HeroSnapshot,
  OverworldDefinition,
  UnitSnapshot,
} from '../types/contracts';
import { offsetToAxial } from '../math/HexMath';

export class HeroState {
  public id: string = 'hero_lord_vaelen';
  public name: string = 'Lord Vaelen';
  public title: string = 'High Marshal of Haven';
  public level: number = 1;
  public xp: number = 0;
  public xpToNextLevel: number = 100;
  public col: number = 1;
  public row: number = 1;
  public hex: AxialCoord = offsetToAxial(1, 1);
  public movementPoints: number = 8;
  public maxMovementPoints: number = 8;
  public gold: number = 1500;
  public crystals: number = 4;
  public glbUrl: string = '/assets/models/hero_paladin.glb';
  public army: HeroArmyStack[] = [];
  public discoveredArtifactIds: string[] = [];

  constructor(config?: OverworldDefinition['startingHero']) {
    if (config) {
      this.loadFromConfig(config);
    }
  }

  public loadFromConfig(config: OverworldDefinition['startingHero']): void {
    this.id = config.id;
    this.name = config.name;
    this.title = config.title;
    this.level = 1;
    this.xp = 0;
    this.xpToNextLevel = 100;
    this.col = config.col;
    this.row = config.row;
    this.hex = offsetToAxial(config.col, config.row);
    this.maxMovementPoints = config.maxMovementPoints;
    this.movementPoints = config.maxMovementPoints;
    this.gold = config.startingGold;
    this.crystals = config.startingCrystals;
    this.glbUrl = config.glbUrl;
    this.army = config.initialArmy.map((stack, idx) => ({
      slotIndex: stack.slotIndex ?? idx,
      unitDefId: stack.unitDefId,
      stackSize: stack.stackSize,
      equippedArtifactIds: [...(stack.equippedArtifactIds ?? [])],
      preferredCol: stack.preferredCol,
      preferredRow: stack.preferredRow,
    }));
    this.discoveredArtifactIds = [...config.initialArtifacts];
  }

  public setPosition(col: number, row: number): void {
    this.col = col;
    this.row = row;
    this.hex = offsetToAxial(col, row);
  }

  public addResources(gold: number, crystals = 0): void {
    if (gold > 0) {
      this.gold += Math.round(gold);
    }
    if (crystals > 0) {
      this.crystals += Math.round(crystals);
    }
  }

  public spendResources(gold: number, crystals = 0): boolean {
    const cleanGold = Math.max(0, Math.round(gold));
    const cleanCrystals = Math.max(0, Math.round(crystals));
    if (this.gold < cleanGold || this.crystals < cleanCrystals) {
      return false;
    }
    this.gold -= cleanGold;
    this.crystals -= cleanCrystals;
    return true;
  }

  public gainXp(amount: number): { leveledUp: boolean; newLevel: number } {
    if (amount <= 0) {
      return { leveledUp: false, newLevel: this.level };
    }
    this.xp += Math.round(amount);
    let leveledUp = false;

    while (this.xp >= this.xpToNextLevel) {
      this.xp -= this.xpToNextLevel;
      this.level += 1;
      this.maxMovementPoints += 1;
      this.movementPoints += 1;
      this.xpToNextLevel += 150;
      leveledUp = true;
    }

    return { leveledUp, newLevel: this.level };
  }

  public addOrMergeTroopStack(
    unitDefId: string,
    count: number,
    preferredCoords?: { col: number; row: number }
  ): HeroArmyStack {
    const sanitizedCount = Math.max(1, Math.round(count));
    const existing = this.army.find((s) => s.unitDefId === unitDefId);

    if (existing) {
      existing.stackSize += sanitizedCount;
      if (preferredCoords) {
        existing.preferredCol = preferredCoords.col;
        existing.preferredRow = preferredCoords.row;
      }
      return existing;
    }

    const usedSlots = new Set(this.army.map((s) => s.slotIndex));
    let nextSlot = 0;
    while (usedSlots.has(nextSlot) && nextSlot < 6) {
      nextSlot += 1;
    }

    const newStack: HeroArmyStack = {
      slotIndex: nextSlot,
      unitDefId,
      stackSize: sanitizedCount,
      equippedArtifactIds: [],
      preferredCol: preferredCoords?.col,
      preferredRow: preferredCoords?.row,
    };

    this.army.push(newStack);
    return newStack;
  }

  public discoverArtifact(artifactId: string): boolean {
    if (!artifactId || this.discoveredArtifactIds.includes(artifactId)) {
      return false;
    }
    this.discoveredArtifactIds.push(artifactId);
    return true;
  }

  public syncFromArenaPlacements(playerUnits: UnitSnapshot[]): void {
    const surviving = playerUnits.filter(
      (u) => u.teamId === 'player' && u.currentStackSize > 0
    );

    for (const u of playerUnits) {
      for (const artId of u.equippedArtifactIds) {
        this.discoverArtifact(artId);
      }
    }

    if (surviving.length === 0) {
      this.army = [
        {
          slotIndex: 0,
          unitDefId: 'royal_pikeman',
          stackSize: 4,
          equippedArtifactIds: [],
          preferredCol: 2,
          preferredRow: 3,
        },
      ];
      return;
    }

    const updatedStacks: HeroArmyStack[] = surviving.map((unit, idx) => ({
      slotIndex: idx,
      unitDefId: unit.defId,
      stackSize: unit.currentStackSize,
      equippedArtifactIds: [...unit.equippedArtifactIds],
      preferredCol: unit.col,
      preferredRow: unit.row,
    }));

    this.army = updatedStacks;
  }

  public toSnapshot(): HeroSnapshot {
    return {
      id: this.id,
      name: this.name,
      title: this.title,
      level: this.level,
      xp: this.xp,
      xpToNextLevel: this.xpToNextLevel,
      col: this.col,
      row: this.row,
      hex: { q: this.hex.q, r: this.hex.r },
      movementPoints: this.movementPoints,
      maxMovementPoints: this.maxMovementPoints,
      gold: this.gold,
      crystals: this.crystals,
      army: this.army.map((s) => ({
        ...s,
        equippedArtifactIds: [...s.equippedArtifactIds],
      })),
      discoveredArtifactIds: [...this.discoveredArtifactIds],
      glbUrl: this.glbUrl,
    };
  }
}
