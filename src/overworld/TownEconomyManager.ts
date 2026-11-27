import {
  OverworldDefinition,
  TownDwellingSnapshot,
} from '../types/contracts';
import { HeroState } from './HeroState';

export class TownEconomyManager {
  public townId: string = 'haven_citadel';
  public townName: string = 'Haven Citadel';
  public baseDailyGold: number = 500;
  private dwellings: Map<string, TownDwellingSnapshot> = new Map();

  constructor(config?: OverworldDefinition['town']) {
    if (config) {
      this.loadTown(config);
    }
  }

  public loadTown(config: OverworldDefinition['town']): void {
    this.townId = config.id;
    this.townName = config.name;
    this.baseDailyGold = config.baseDailyGold;
    this.dwellings.clear();

    for (const d of config.dwellings) {
      this.dwellings.set(d.id, {
        ...d,
        isBuilt: d.builtByDefault,
        availableCount: d.builtByDefault ? d.initialAvailable : 0,
        bonusGrowth: 0,
      });
    }
  }

  public getDwellings(): TownDwellingSnapshot[] {
    return Array.from(this.dwellings.values()).map((d) => ({ ...d }));
  }

  public getDwelling(dwellingId: string): TownDwellingSnapshot | undefined {
    const d = this.dwellings.get(dwellingId);
    return d ? { ...d } : undefined;
  }

  public addDwellingBonusGrowth(unitDefId: string, bonusGrowth: number): void {
    const cleanBonus = Math.max(0, Math.round(bonusGrowth));
    if (cleanBonus <= 0) return;

    for (const dwelling of this.dwellings.values()) {
      if (dwelling.unitDefId === unitDefId) {
        dwelling.bonusGrowth += cleanBonus;
        dwelling.availableCount += cleanBonus;
      }
    }
  }

  public buildDwelling(
    dwellingId: string,
    hero: HeroState
  ): { success: boolean; reason?: string } {
    const dwelling = this.dwellings.get(dwellingId);
    if (!dwelling) {
      return { success: false, reason: `Dwelling ${dwellingId} not found` };
    }
    if (dwelling.isBuilt) {
      return { success: false, reason: `${dwelling.name} is already built` };
    }
    if (
      hero.gold < dwelling.buildCostGold ||
      hero.crystals < dwelling.buildCostCrystals
    ) {
      return {
        success: false,
        reason: `Insufficient resources (Requires ${dwelling.buildCostGold} Gold, ${dwelling.buildCostCrystals} Crystals)`,
      };
    }

    hero.spendResources(dwelling.buildCostGold, dwelling.buildCostCrystals);
    dwelling.isBuilt = true;
    dwelling.availableCount = Math.max(
      dwelling.availableCount,
      dwelling.initialAvailable
    );

    return { success: true };
  }

  public recruitUnits(
    dwellingId: string,
    count: number,
    hero: HeroState
  ): { success: boolean; recruited: number; reason?: string } {
    const dwelling = this.dwellings.get(dwellingId);
    if (!dwelling) {
      return {
        success: false,
        recruited: 0,
        reason: `Dwelling ${dwellingId} not found`,
      };
    }
    if (!dwelling.isBuilt) {
      return {
        success: false,
        recruited: 0,
        reason: `${dwelling.name} has not been constructed yet`,
      };
    }

    const sanitizedCount = Math.floor(count);
    if (sanitizedCount <= 0) {
      return {
        success: false,
        recruited: 0,
        reason: 'Recruit count must be greater than zero',
      };
    }
    if (sanitizedCount > dwelling.availableCount) {
      return {
        success: false,
        recruited: 0,
        reason: `Only ${dwelling.availableCount} troops available to recruit`,
      };
    }

    const totalGold = sanitizedCount * dwelling.recruitCostGoldPerUnit;
    const totalCrystals = sanitizedCount * dwelling.recruitCostCrystalsPerUnit;

    if (hero.gold < totalGold || hero.crystals < totalCrystals) {
      return {
        success: false,
        recruited: 0,
        reason: `Insufficient resources (Requires ${totalGold} Gold, ${totalCrystals} Crystals)`,
      };
    }

    hero.spendResources(totalGold, totalCrystals);
    dwelling.availableCount -= sanitizedCount;
    hero.addOrMergeTroopStack(dwelling.unitDefId, sanitizedCount);

    return { success: true, recruited: sanitizedCount };
  }

  public triggerWeeklyGrowth(): void {
    for (const dwelling of this.dwellings.values()) {
      if (dwelling.isBuilt) {
        dwelling.availableCount += dwelling.weeklyGrowth + dwelling.bonusGrowth;
      }
    }
  }
}
