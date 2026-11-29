import { EventBus } from '../core/EventBus';
import overworldDataJson from '../data/overworld.json';
import {
  ArchetypeId,
  ArenaDefinition,
  ArtifactDefinition,
  AxialCoord,
  BenchUnitConfig,
  CameraViewportNormalized,
  CombatPhase,
  EditorGhostPreview,
  GameEventMap,
  GameMode,
  HeroSnapshot,
  InitialUnitPlacement,
  OverworldDefinition,
  OverworldPOIConfig,
  OverworldPOISnapshot,
  OverworldScenarioId,
  OverworldSnapshot,
  OverworldTerrainType,
  TeamId,
  UnitDefinition,
  UnitSnapshot,
} from '../types/contracts';
import { MapTemplateId } from '../overworld/MapGenerator';
import { MapEditorUI } from './MapEditorUI';
import {
  OverworldHUD,
  OverworldRaycastResult,
  ProjectOverworldHexFn,
} from './OverworldHUD';
import { RosterBenchUI } from './RosterBenchUI';
import { TelemetryLogUI } from './TelemetryLogUI';
import { TownModalUI } from './TownModalUI';
import { ProjectUnitHeadFn, WorldBadgeOverlay } from './WorldBadgeOverlay';

export interface SimControllerAdapter {
  getPhase(): CombatPhase;
  getTick(): number;
  getUnitSnapshots(): UnitSnapshot[];
  getUnitSnapshot(id: string): UnitSnapshot | undefined;
  deployUnitFromBench(
    unitDefId: string,
    stackSize: number,
    targetHex: AxialCoord,
    teamId?: TeamId
  ): UnitSnapshot | null;
  movePlacedUnit(unitId: string, targetHex: AxialCoord): boolean;
  removeUnitToBench(unitId: string): boolean;
  equipArtifact(
    unitId: string,
    artifactId: string
  ): { success: boolean; reason?: string };
  unequipArtifact(unitId: string, artifactId: string): boolean;
  startCombat(seed?: number): boolean;
  stepTick(): void;
  resetToPlacement(): void;
  resetToDefaultArena?(): void;
  loadEncounter?(
    playerPlacements: InitialUnitPlacement[],
    enemyPlacements: InitialUnitPlacement[],
    discoveredArtifacts?: string[]
  ): void;
}

export interface LoopControllerAdapter {
  setSpeedMultiplier(mult: 1 | 2): void;
  getSpeedMultiplier(): 1 | 2;
  pause(): void;
  resume(): void;
  isPaused(): boolean;
  stepSingleTick(): void;
  resetAccumulator?(): void;
}

export interface BoardRenderAdapter {
  raycastPointer(
    clientX: number,
    clientY: number
  ): {
    hex: AxialCoord | null;
    col: number | null;
    row: number | null;
    unitId: string | null;
  };
  setHoveredHex(hex: AxialCoord | null, isValidDrop?: boolean): void;
  setSelectedHex(hex: AxialCoord | null): void;
  setPhase(phase: CombatPhase): void;
  projectUnitHead: ProjectUnitHeadFn;
  // Optional Phase 2 Overworld render adapters
  setGameMode?(mode: GameMode): void;
  raycastOverworld?(
    clientX: number,
    clientY: number
  ): OverworldRaycastResult | null;
  setHoveredOverworldHex?(hex: AxialCoord | null, passable?: boolean): void;
  projectOverworldHex?: ProjectOverworldHexFn;
  projectHeroPosition?: () => { x: number; y: number; visible: boolean } | null;
  setEditorOverlayActive?: (active: boolean) => void;
  // Optional Phase 4 Minimap, Camera & Editor Debug adapters
  getOverworldViewportNormalized?: () => CameraViewportNormalized | null;
  panOverworldNormalized?: (normX: number, normY: number) => void;
  centerCameraOnHero?: () => void;
  setEditorGhostPreview?: (preview: EditorGhostPreview | null) => void;
  setEditorPassabilityDebug?: (enabled: boolean) => void;
}

export interface OverworldControllerAdapter {
  getSnapshot(): OverworldSnapshot;
  loadScenario?: (scenarioId: OverworldScenarioId) => void;
  toggleFogOfWar?: (enabled?: boolean) => boolean;
  paintTileTerrain?: (
    col: number,
    row: number,
    terrain: OverworldTerrainType
  ) => void;
  paintTerrainBrush?: (
    col: number,
    row: number,
    terrain: OverworldTerrainType,
    brushSize: 1 | 2 | 3
  ) => void;
  placeOrReplacePOI?: (poi: OverworldPOIConfig) => void;
  updatePOI?: (poiId: string, patch: Partial<OverworldPOIConfig>) => boolean;
  removePOIAt?: (col: number, row: number) => void;
  setHeroPositionEditor?: (col: number, row: number) => void;
  undoEditorAction?: () => boolean;
  redoEditorAction?: () => boolean;
  loadCustomDefinition?: (def: OverworldDefinition) => void;
  generateRandomMap?: (
    seed: number,
    template: MapTemplateId,
    cols: number,
    rows: number
  ) => OverworldDefinition;
  resetToDefaultMap?: () => void;
  exportOverworldDefinition?: () => OverworldDefinition;
  moveHeroTo?(
    col: number,
    row: number
  ):
    | {
        moved: boolean;
        path?: AxialCoord[];
        visitedPOI?: OverworldPOISnapshot | null;
        triggeredEncounter?: OverworldPOISnapshot | null;
        message?: string;
      }
    | boolean;
  moveHeroToHex?(hex: AxialCoord): unknown;
  visitPOI?(poiId: string): unknown;
  advanceDay?():
    | {
        day: number;
        week: number;
        isNewWeek: boolean;
        goldIncome: number;
        crystalIncome: number;
        message: string;
      }
    | void;
  endDayTurn?(): unknown;
  buildDwelling(
    dwellingId: string
  ): { success: boolean; reason?: string } | boolean;
  recruitUnits?(
    dwellingId: string,
    count: number
  ): { success: boolean; recruited?: number; reason?: string } | boolean;
  recruitFromDwelling?(
    dwellingId: string,
    count: number
  ): { success: boolean; recruited?: number; reason?: string } | boolean;
  engageNearestEnemy?(): OverworldPOISnapshot | null | boolean;
  resolveEncounterVictory?(
    poiId?: string | null,
    survivingUnits?: UnitSnapshot[]
  ): unknown;
  completeActiveEncounter?(
    victory: boolean,
    survivingUnits?: UnitSnapshot[]
  ): unknown;
}

export interface UIManagerConfig {
  hudContainer: HTMLElement;
  badgeContainer: HTMLElement;
  canvas: HTMLCanvasElement;
  eventBus: EventBus;
  arena: ArenaDefinition;
  units: UnitDefinition[];
  artifacts: ArtifactDefinition[];
  sim: SimControllerAdapter;
  loop: LoopControllerAdapter;
  renderAdapter: BoardRenderAdapter;
  overworld?: OverworldControllerAdapter;
  initialGameMode?: GameMode;
}

function offsetToAxialLocal(col: number, row: number): AxialCoord {
  return {
    q: col,
    r: row - Math.floor(col / 2),
  };
}

function hexDistanceLocal(a: AxialCoord, b: AxialCoord): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

/**
 * Self-contained fallback Overworld controller used if `config.overworld` is not injected.
 * Ensures the Overworld HUD, Town Modal, Recruitment, Day progression, and Encounters work
 * seamlessly even in standalone UI mode.
 */
class FallbackOverworldController implements OverworldControllerAdapter {
  private state: OverworldSnapshot;
  private eventBus: EventBus;

  constructor(def: OverworldDefinition, eventBus: EventBus) {
    this.eventBus = eventBus;
    const heroHex = offsetToAxialLocal(
      def.startingHero.col,
      def.startingHero.row
    );
    this.state = {
      id: def.id,
      name: def.name,
      subtitle: def.subtitle,
      cols: def.cols,
      rows: def.rows,
      hexRadius: def.hexRadius,
      day: 1,
      week: 1,
      dailyGoldIncome: def.town.baseDailyGold,
      dailyCrystalIncome: 0,
      hero: {
        id: def.startingHero.id,
        name: def.startingHero.name,
        title: def.startingHero.title,
        level: 1,
        xp: 0,
        xpToNextLevel: 100,
        col: def.startingHero.col,
        row: def.startingHero.row,
        hex: heroHex,
        movementPoints: def.startingHero.maxMovementPoints,
        maxMovementPoints: def.startingHero.maxMovementPoints,
        gold: def.startingHero.startingGold,
        crystals: def.startingHero.startingCrystals,
        army: def.startingHero.initialArmy.map((a) => ({
          ...a,
          equippedArtifactIds: [...a.equippedArtifactIds],
        })),
        discoveredArtifactIds: [...def.startingHero.initialArtifacts],
        glbUrl: def.startingHero.glbUrl,
      },
      townName: def.town.name,
      dwellings: def.town.dwellings.map((d) => ({
        ...d,
        isBuilt: d.builtByDefault,
        availableCount: d.initialAvailable,
        bonusGrowth: 0,
      })),
      tiles: def.tiles.map((t) => ({ ...t })),
      pois: def.pois.map((p) => ({
        ...p,
        hex: offsetToAxialLocal(p.col, p.row),
        owner:
          p.type === 'town'
            ? 'player'
            : p.type === 'enemy_army'
            ? 'enemy'
            : 'neutral',
        visited: p.type === 'town',
        defeated: false,
      })),
      activeEncounterId: null,
      staticMapUrl: def.staticMapUrl,
      fogOfWarEnabled: Boolean(def.fogOfWarEnabled),
      exploredTiles: def.tiles.map((t) => `${t.col},${t.row}`),
      zocTiles: [],
      blockedFootprintTiles: [],
    };
  }

  public toggleFogOfWar(enabled?: boolean): boolean {
    this.state.fogOfWarEnabled =
      enabled !== undefined ? enabled : !this.state.fogOfWarEnabled;
    this.emitStateChanged();
    return this.state.fogOfWarEnabled;
  }

  public updatePOI(
    poiId: string,
    patch: Partial<OverworldPOIConfig>
  ): boolean {
    const poi = this.state.pois.find((p) => p.id === poiId);
    if (!poi) return false;
    Object.assign(poi, patch);
    this.recomputeIncomes();
    this.emitStateChanged();
    return true;
  }

  public getSnapshot(): OverworldSnapshot {
    return JSON.parse(JSON.stringify(this.state)) as OverworldSnapshot;
  }

  private recomputeIncomes(): void {
    let gold = 500;
    let crystals = 0;
    for (const poi of this.state.pois) {
      if (poi.owner === 'player') {
        if (poi.type === 'mine_gold' && poi.dailyGoldIncome) {
          gold += poi.dailyGoldIncome;
        }
        if (poi.type === 'mine_crystal' && poi.dailyCrystalIncome) {
          crystals += poi.dailyCrystalIncome;
        }
      }
    }
    this.state.dailyGoldIncome = gold;
    this.state.dailyCrystalIncome = crystals;
  }

  public moveHeroTo(col: number, row: number) {
    const tile = this.state.tiles.find((t) => t.col === col && t.row === row);
    if (!tile || !tile.passable) {
      return {
        moved: false,
        message: 'That terrain is impassable.',
      };
    }

    const fromHex = { ...this.state.hero.hex };
    const toHex = offsetToAxialLocal(col, row);
    const dist = hexDistanceLocal(fromHex, toHex);

    if (dist > 0) {
      const mpCost = Math.max(1, dist);
      if (this.state.hero.movementPoints < mpCost) {
        // Auto-refill day if out of MP so click-to-move feels responsive
        this.advanceDay();
      }
      this.state.hero.movementPoints = Math.max(
        0,
        this.state.hero.movementPoints - Math.min(this.state.hero.movementPoints, mpCost)
      );
      this.state.hero.col = col;
      this.state.hero.row = row;
      this.state.hero.hex = toHex;

      this.eventBus.emit('HERO_MOVED_OVERWORLD', {
        fromHex,
        toHex,
        path: [fromHex, toHex],
        remainingMP: this.state.hero.movementPoints,
      });
    }

    const poi = this.state.pois.find(
      (p) => p.col === col && p.row === row && !p.defeated
    );
    if (poi) {
      return this.handleVisitPOI(poi);
    }

    this.emitStateChanged();
    return {
      moved: true,
      message: `${this.state.hero.name} marched to (${col}, ${row}).`,
    };
  }

  private handleVisitPOI(poi: OverworldPOISnapshot) {
    if (poi.type === 'town') {
      poi.visited = true;
      const msg = `${this.state.hero.name} entered ${poi.name}.`;
      this.eventBus.emit('OVERWORLD_POI_VISITED', { poi, message: msg });
      this.emitStateChanged();
      return { moved: true, visitedPOI: poi, message: msg };
    }

    if (poi.type === 'mine_gold') {
      poi.visited = true;
      const alreadyOwned = poi.owner === 'player';
      poi.owner = 'player';
      this.recomputeIncomes();
      if (!alreadyOwned) {
        this.state.hero.gold += poi.dailyGoldIncome ?? 500;
      }
      const msg = alreadyOwned
        ? `Inspected ${poi.name} (+${poi.dailyGoldIncome ?? 500} Gold/day).`
        : `Flagged ${poi.name}! +${poi.dailyGoldIncome ?? 500} Gold/day & immediate +${
            poi.dailyGoldIncome ?? 500
          } 🪙 tribute!`;
      this.eventBus.emit('OVERWORLD_POI_VISITED', {
        poi,
        message: msg,
        rewardGold: alreadyOwned ? 0 : poi.dailyGoldIncome ?? 500,
      });
      this.emitStateChanged();
      return { moved: true, visitedPOI: poi, message: msg };
    }

    if (poi.type === 'mine_crystal') {
      poi.visited = true;
      const alreadyOwned = poi.owner === 'player';
      poi.owner = 'player';
      this.recomputeIncomes();
      if (!alreadyOwned) {
        this.state.hero.crystals += poi.dailyCrystalIncome ?? 3;
      }
      const msg = alreadyOwned
        ? `Inspected ${poi.name} (+${poi.dailyCrystalIncome ?? 3} Crystals/day).`
        : `Flagged ${poi.name}! +${
            poi.dailyCrystalIncome ?? 3
          } Crystals/day & immediate +${poi.dailyCrystalIncome ?? 3} 💎!`;
      this.eventBus.emit('OVERWORLD_POI_VISITED', {
        poi,
        message: msg,
        rewardCrystals: alreadyOwned ? 0 : poi.dailyCrystalIncome ?? 3,
      });
      this.emitStateChanged();
      return { moved: true, visitedPOI: poi, message: msg };
    }

    if (poi.type === 'treasure_chest' && !poi.visited) {
      poi.visited = true;
      poi.defeated = true;
      const gold = poi.chestGoldReward ?? 650;
      const xp = poi.chestXpReward ?? 60;
      this.state.hero.gold += gold;
      this.gainHeroXP(xp);
      const msg = `Opened ${poi.name}! Claimed +${gold} Gold and +${xp} Hero XP.`;
      this.eventBus.emit('OVERWORLD_POI_VISITED', {
        poi,
        message: msg,
        rewardGold: gold,
      });
      this.emitStateChanged();
      return { moved: true, visitedPOI: poi, message: msg };
    }

    if (poi.type === 'shrine_artifact') {
      const artId = poi.artifactId ?? 'soul_harvester';
      const alreadyHas = this.state.hero.discoveredArtifactIds.includes(artId);
      poi.visited = true;
      poi.owner = 'player';
      if (!alreadyHas) {
        this.state.hero.discoveredArtifactIds.push(artId);
        // Also auto-equip on first stack with free slot (< 2 artifacts)
        const openStack = this.state.hero.army.find(
          (s) => s.equippedArtifactIds.length < 2
        );
        if (openStack && !openStack.equippedArtifactIds.includes(artId)) {
          openStack.equippedArtifactIds.push(artId);
        }
      }
      const msg = alreadyHas
        ? `${poi.name} has already bestowed its relic upon your army.`
        : `Claimed relic 💀 Soul Harvester from ${poi.name}!`;
      this.eventBus.emit('OVERWORLD_POI_VISITED', {
        poi,
        message: msg,
        rewardArtifactId: artId,
      });
      this.emitStateChanged();
      return { moved: true, visitedPOI: poi, message: msg };
    }

    if (poi.type === 'dwelling') {
      const alreadyOwned = poi.owner === 'player';
      poi.visited = true;
      poi.owner = 'player';
      const unitId = poi.dwellingUnitDefId ?? 'royal_pikeman';
      const freeCount = poi.dwellingFreeRecruits ?? 4;
      const bonusGrowth = poi.dwellingBonusGrowth ?? 2;

      if (!alreadyOwned) {
        this.addUnitsToHeroArmy(unitId, freeCount);
        const townDwelling = this.state.dwellings.find(
          (d) => d.unitDefId === unitId
        );
        if (townDwelling) {
          townDwelling.bonusGrowth += bonusGrowth;
        }
      }
      const msg = alreadyOwned
        ? `${poi.name} is already supplying +${bonusGrowth} weekly growth to Haven Citadel.`
        : `Flagged ${poi.name}! +${freeCount} troops joined your army & +${bonusGrowth}/week growth!`;
      this.eventBus.emit('OVERWORLD_POI_VISITED', {
        poi,
        message: msg,
        recruitedUnitDefId: unitId,
        recruitedCount: alreadyOwned ? 0 : freeCount,
      });
      this.emitStateChanged();
      return { moved: true, visitedPOI: poi, message: msg };
    }

    if (poi.type === 'enemy_army' && !poi.defeated) {
      this.state.activeEncounterId = poi.id;
      this.emitStateChanged();
      this.eventBus.emit('OVERWORLD_ENCOUNTER_TRIGGERED', { poi });
      return {
        moved: true,
        triggeredEncounter: poi,
        message: `Engaging ${poi.name} (${poi.enemyDifficulty ?? 'Normal'})!`,
      };
    }

    this.emitStateChanged();
    return { moved: true };
  }

  public advanceDay() {
    this.state.day += 1;
    let isNewWeek = false;
    if (this.state.day > 7) {
      this.state.day = 1;
      this.state.week += 1;
      isNewWeek = true;
      for (const dw of this.state.dwellings) {
        if (dw.isBuilt) {
          dw.availableCount += dw.weeklyGrowth + dw.bonusGrowth;
        }
      }
    }

    this.recomputeIncomes();
    this.state.hero.gold += this.state.dailyGoldIncome;
    this.state.hero.crystals += this.state.dailyCrystalIncome;
    this.state.hero.movementPoints = this.state.hero.maxMovementPoints;

    const message = isNewWeek
      ? `🌅 Week ${this.state.week}, Day 1! Collected +${this.state.dailyGoldIncome} 🪙, +${this.state.dailyCrystalIncome} 💎 & Dwelling populations grew!`
      : `🌅 Week ${this.state.week}, Day ${this.state.day}: Collected +${this.state.dailyGoldIncome} 🪙${
          this.state.dailyCrystalIncome > 0
            ? `, +${this.state.dailyCrystalIncome} 💎`
            : ''
        } & restored ${this.state.hero.maxMovementPoints} MP.`;

    const payload = {
      day: this.state.day,
      week: this.state.week,
      isNewWeek,
      goldIncome: this.state.dailyGoldIncome,
      crystalIncome: this.state.dailyCrystalIncome,
      message,
    };

    this.emitStateChanged();
    this.eventBus.emit('OVERWORLD_DAY_ADVANCED', payload);
    return payload;
  }

  public buildDwelling(dwellingId: string): {
    success: boolean;
    reason?: string;
  } {
    const dw = this.state.dwellings.find((d) => d.id === dwellingId);
    if (!dw) return { success: false, reason: 'Dwelling not found.' };
    if (dw.isBuilt) return { success: false, reason: 'Already constructed.' };
    if (this.state.hero.gold < dw.buildCostGold) {
      return {
        success: false,
        reason: `Insufficient Gold (need ${dw.buildCostGold} 🪙).`,
      };
    }
    if (this.state.hero.crystals < dw.buildCostCrystals) {
      return {
        success: false,
        reason: `Insufficient Crystals (need ${dw.buildCostCrystals} 💎).`,
      };
    }

    this.state.hero.gold -= dw.buildCostGold;
    this.state.hero.crystals -= dw.buildCostCrystals;
    dw.isBuilt = true;
    dw.availableCount = dw.initialAvailable;

    this.emitStateChanged();
    return { success: true };
  }

  public recruitUnits(
    dwellingId: string,
    count: number
  ): { success: boolean; recruited?: number; reason?: string } {
    const dw = this.state.dwellings.find((d) => d.id === dwellingId);
    if (!dw || !dw.isBuilt) {
      return { success: false, reason: 'Dwelling is not constructed.' };
    }
    const clamped = Math.min(count, dw.availableCount);
    if (clamped <= 0) {
      return { success: false, reason: 'No troops available to recruit.' };
    }

    const goldCost = clamped * dw.recruitCostGoldPerUnit;
    const crystalCost = clamped * dw.recruitCostCrystalsPerUnit;
    if (this.state.hero.gold < goldCost) {
      return { success: false, reason: `Insufficient Gold (need ${goldCost} 🪙).` };
    }
    if (this.state.hero.crystals < crystalCost) {
      return {
        success: false,
        reason: `Insufficient Crystals (need ${crystalCost} 💎).`,
      };
    }

    this.state.hero.gold -= goldCost;
    this.state.hero.crystals -= crystalCost;
    dw.availableCount -= clamped;
    this.addUnitsToHeroArmy(dw.unitDefId, clamped);

    this.emitStateChanged();
    return { success: true, recruited: clamped };
  }

  public engageNearestEnemy(): OverworldPOISnapshot | null {
    const undefeated = this.state.pois.filter(
      (p) => p.type === 'enemy_army' && !p.defeated
    );
    if (undefeated.length === 0) return null;

    undefeated.sort(
      (a, b) =>
        hexDistanceLocal(this.state.hero.hex, a.hex) -
        hexDistanceLocal(this.state.hero.hex, b.hex)
    );
    const target = undefeated[0];
    this.moveHeroTo(target.col, target.row);
    return target;
  }

  public resolveEncounterVictory(poiId?: string | null): void {
    const targetId = poiId ?? this.state.activeEncounterId;
    const poi = this.state.pois.find((p) => p.id === targetId);
    if (poi && !poi.defeated) {
      poi.defeated = true;
      poi.visited = true;
      poi.owner = 'player';
      const gold = poi.victoryGoldReward ?? 800;
      const crystals = poi.victoryCrystalsReward ?? 3;
      const xp = poi.victoryXpReward ?? 120;
      this.state.hero.gold += gold;
      this.state.hero.crystals += crystals;
      this.gainHeroXP(xp);
    }
    this.state.activeEncounterId = null;
    this.emitStateChanged();
  }

  private addUnitsToHeroArmy(unitDefId: string, count: number): void {
    const existing = this.state.hero.army.find(
      (s) => s.unitDefId === unitDefId
    );
    if (existing) {
      existing.stackSize += count;
    } else {
      this.state.hero.army.push({
        slotIndex: this.state.hero.army.length,
        unitDefId,
        stackSize: count,
        equippedArtifactIds: [],
      });
    }
  }

  private gainHeroXP(amount: number): void {
    this.state.hero.xp += amount;
    while (this.state.hero.xp >= this.state.hero.xpToNextLevel) {
      this.state.hero.xp -= this.state.hero.xpToNextLevel;
      this.state.hero.level += 1;
      this.state.hero.xpToNextLevel = Math.round(
        this.state.hero.xpToNextLevel * 1.5
      );
      this.state.hero.maxMovementPoints += 2;
      this.state.hero.movementPoints = this.state.hero.maxMovementPoints;
    }
  }

  private emitStateChanged(): void {
    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }
}

export class UIManager {
  private cfg: UIManagerConfig;
  private overworldAdapter: OverworldControllerAdapter;
  private gameMode: GameMode = 'OVERWORLD';
  private isEmittingModeChange = false;
  private activeEncounterName: string | null = null;

  private benchUnits: BenchUnitConfig[] = [];
  private savedPreCombatBench: BenchUnitConfig[] = [];
  private selectedUnitId: string | null = null;

  public readonly badgeOverlay: WorldBadgeOverlay;
  public readonly rosterBenchUI: RosterBenchUI;
  public readonly telemetryLogUI: TelemetryLogUI;
  public readonly overworldHUD: OverworldHUD;
  public readonly townModalUI: TownModalUI;
  public readonly mapEditorUI: MapEditorUI;

  // Top Bar & Banner DOM Refs
  private topHudEl!: HTMLElement;
  private phaseBannerEl!: HTMLDivElement;
  private phaseTitleEl!: HTMLSpanElement;
  private phaseSubEl!: HTMLSpanElement;
  private armyCounterEl!: HTMLSpanElement;

  private btnOpenOverworld!: HTMLButtonElement;
  private btnAutoDeploy!: HTMLButtonElement;
  private btnStartCombat!: HTMLButtonElement;
  private btnResetPlacement!: HTMLButtonElement;
  private btnSpeed1x!: HTMLButtonElement;
  private btnSpeed2x!: HTMLButtonElement;
  private btnPauseCombat!: HTMLButtonElement;
  private btnStepTick!: HTMLButtonElement;

  private outcomeBannerEl!: HTMLDivElement;
  private inspectorEl!: HTMLElement;
  private toastEl!: HTMLDivElement;
  private toastTimer: number | null = null;
  private boundOverworldKeyDown!: (e: KeyboardEvent) => void;
  private inputBlockedByFeedback = false;

  private unsubscribers: Array<() => void> = [];

  public getSelectedUnitId(): string | null {
    return this.selectedUnitId;
  }

  public getActiveSubModal(): 'town' | 'map_editor' | 'none' {
    if (this.townModalUI?.isOpen()) return 'town';
    if (this.mapEditorUI?.isOpen()) return 'map_editor';
    return 'none';
  }

  public setFeedbackInputBlocked(blocked: boolean): void {
    this.inputBlockedByFeedback = blocked;
    this.refreshHUD();
  }

  constructor(config: UIManagerConfig) {
    this.cfg = config;
    this.overworldAdapter =
      config.overworld ??
      new FallbackOverworldController(
        overworldDataJson as unknown as OverworldDefinition,
        config.eventBus
      );

    this.benchUnits = config.arena.initialPlayerBench.map((b) => ({ ...b }));
    this.savedPreCombatBench = this.benchUnits.map((b) => ({ ...b }));

    this.buildTopBarDOM();
    this.buildOutcomeBannerDOM();
    this.buildInspectorDOM();
    this.buildToastDOM();

    this.badgeOverlay = new WorldBadgeOverlay({
      container: config.badgeContainer,
      eventBus: config.eventBus,
      artifacts: config.artifacts,
      projectUnitHead: config.renderAdapter.projectUnitHead,
      onUnitBadgeClick: (unitId) => {
        this.rosterBenchUI.handleBadgeClick(unitId);
      },
    });

    this.telemetryLogUI = new TelemetryLogUI(
      config.hudContainer,
      config.eventBus
    );

    this.rosterBenchUI = new RosterBenchUI(
      config.hudContainer,
      config.canvas,
      {
        getPhase: () => this.cfg.sim.getPhase(),
        getBenchUnits: () => this.benchUnits,
        getBoardUnits: () => this.cfg.sim.getUnitSnapshots(),
        getUnitDefinitions: () => this.cfg.units,
        getArtifactDefinitions: () => this.cfg.artifacts,
        getArtifactBenchIds: () => this.cfg.arena.initialArtifactBench,
        isPlayerZoneHex: (col, row) =>
          col >= 0 &&
          col < this.cfg.arena.cols &&
          this.cfg.arena.playerZoneRows.includes(row),
        deployBenchUnitToHex: (benchInstanceId, col, row) =>
          this.deployBenchItemToHex(benchInstanceId, col, row),
        moveBoardUnitToHex: (unitId, col, row) => {
          const hex = offsetToAxialLocal(col, row);
          const ok = this.cfg.sim.movePlacedUnit(unitId, hex);
          if (ok) {
            this.savedPreCombatBench = this.benchUnits.map((b) => ({ ...b }));
            this.refreshHUD();
          }
          return ok;
        },
        returnBoardUnitToBench: (unitId) => this.returnUnitToBench(unitId),
        equipArtifactOnUnit: (artifactId, unitId) => {
          const res = this.cfg.sim.equipArtifact(unitId, artifactId);
          if (res.success) {
            this.selectUnit(unitId);
            this.refreshHUD();
          }
          return res.success;
        },
        unequipArtifactFromUnit: (artifactId, unitId) => {
          const ok = this.cfg.sim.unequipArtifact(unitId, artifactId);
          if (ok) {
            this.refreshHUD();
          }
          return ok;
        },
        raycastCanvas: (clientX, clientY) => {
          if (this.gameMode !== 'ARENA' || this.inputBlockedByFeedback) {
            return { hex: null, unitId: null };
          }
          const r = this.cfg.renderAdapter.raycastPointer(clientX, clientY);
          return {
            hex:
              r.hex && r.col !== null && r.row !== null
                ? { q: r.hex.q, r: r.hex.r, col: r.col, row: r.row }
                : null,
            unitId: r.unitId,
          };
        },
        highlightHex: (hex, valid) => {
          if (this.gameMode === 'ARENA') {
            this.cfg.renderAdapter.setHoveredHex(hex, valid);
          }
        },
        onSelectUnit: (unitId) => this.selectUnit(unitId),
        onHighlightDropUnit: (unitId) =>
          this.badgeOverlay.setDropTargetUnitId(unitId),
        onStatusToast: (msg, tone) => this.showToast(msg, tone),
      }
    );

    // Phase 2: Overworld HUD & Town Recruitment Modal
    this.townModalUI = new TownModalUI(config.hudContainer, {
      getOverworldSnapshot: () => this.overworldAdapter.getSnapshot(),
      getUnitDefinitions: () => this.cfg.units,
      onBuildDwelling: (dwellingId) => this.handleBuildDwelling(dwellingId),
      onRecruitUnits: (dwellingId, count) =>
        this.handleRecruitUnits(dwellingId, count),
      onClose: () => {
        this.overworldHUD.render();
      },
      onStatusToast: (msg, tone) => this.showToast(msg, tone),
    });

    this.mapEditorUI = new MapEditorUI(config.hudContainer, {
      getSnapshot: () => this.overworldAdapter.getSnapshot(),
      onPaintTerrain: (col, row, terrain) => {
        this.overworldAdapter.paintTileTerrain?.(col, row, terrain);
      },
      onPaintTerrainBrush: (col, row, terrain, brushSize) => {
        if (this.overworldAdapter.paintTerrainBrush) {
          this.overworldAdapter.paintTerrainBrush(col, row, terrain, brushSize);
        } else {
          const minOff = brushSize === 3 ? -1 : 0;
          const maxOff = brushSize === 2 ? 1 : brushSize === 3 ? 1 : 0;
          for (let dr = minOff; dr <= maxOff; dr++) {
            for (let dc = minOff; dc <= maxOff; dc++) {
              this.overworldAdapter.paintTileTerrain?.(
                col + dc,
                row + dr,
                terrain
              );
            }
          }
        }
      },
      onPlacePOI: (poi) => {
        this.overworldAdapter.placeOrReplacePOI?.(poi);
      },
      onUpdatePOI: (poiId, patch) => {
        return this.overworldAdapter.updatePOI?.(poiId, patch) ?? false;
      },
      onRemovePOI: (col, row) => {
        this.overworldAdapter.removePOIAt?.(col, row);
      },
      onMoveHeroStart: (col, row) => {
        this.overworldAdapter.setHeroPositionEditor?.(col, row);
      },
      onUndo: () => {
        return this.overworldAdapter.undoEditorAction?.() ?? false;
      },
      onRedo: () => {
        return this.overworldAdapter.redoEditorAction?.() ?? false;
      },
      onGenerateRandomMap: (seed, template, cols, rows) => {
        const gen = this.overworldAdapter.generateRandomMap?.(
          seed,
          template,
          cols,
          rows
        );
        if (gen) {
          this.cfg.renderAdapter.centerCameraOnHero?.();
          this.overworldHUD.setChronicleMessage(
            `🎲 Generated "${gen.name}" (${gen.cols}×${gen.rows}, Seed #${seed}).`
          );
          this.showToast(
            `🎲 Generated new HoMM2 map: ${gen.name} (${gen.cols}×${gen.rows})!`,
            'success'
          );
        }
      },
      onResetDefaultMap: () => {
        this.overworldAdapter.resetToDefaultMap?.();
        this.cfg.renderAdapter.centerCameraOnHero?.();
        this.overworldHUD.setChronicleMessage(
          '🔄 Restored default Solaris / Valley of Aethelgard campaign map.'
        );
        this.showToast('🔄 Restored default campaign map.', 'info');
      },
      onExportJSON: () => {
        return (
          this.overworldAdapter.exportOverworldDefinition?.() ??
          (overworldDataJson as unknown as OverworldDefinition)
        );
      },
      onImportJSON: (def) => {
        this.overworldAdapter.loadCustomDefinition?.(def);
        this.cfg.renderAdapter.centerCameraOnHero?.();
        this.overworldHUD.render();
      },
      onToggleEditorOverlay: (active) => {
        this.cfg.renderAdapter.setEditorOverlayActive?.(active);
        if (!active) {
          this.cfg.renderAdapter.setEditorGhostPreview?.(null);
        }
        this.overworldHUD.render();
      },
      onSetPassabilityDebug: (enabled) => {
        this.cfg.renderAdapter.setEditorPassabilityDebug?.(enabled);
      },
      onClearGhostPreview: () => {
        this.cfg.renderAdapter.setEditorGhostPreview?.(null);
      },
      onStatusToast: (msg, tone) => this.showToast(msg, tone),
    });

    this.overworldHUD = new OverworldHUD(
      config.hudContainer,
      config.badgeContainer,
      config.canvas,
      {
        getSnapshot: () => this.overworldAdapter.getSnapshot(),
        getIsActiveMode: () =>
          this.gameMode === 'OVERWORLD' &&
          !this.townModalUI.isOpen() &&
          !this.inputBlockedByFeedback,
        getUnitDefinitions: () => this.cfg.units,
        getArtifactDefinitions: () => this.cfg.artifacts,
        onMoveHeroToTile: (col, row) => this.handleMoveHeroToTile(col, row),
        onClickPOI: (poi) => this.handleClickOverworldPOI(poi),
        onOpenTownModal: () => this.openTownModal(),
        onEndDayTurn: () => this.handleEndDayTurn(),
        onEngageNearestEnemy: () => this.handleEngageNearestEnemy(),
        onLoadScenario: (scenarioId) => {
          if (this.overworldAdapter.loadScenario) {
            this.overworldAdapter.loadScenario(scenarioId);
            this.cfg.renderAdapter.centerCameraOnHero?.();
            const snap = this.overworldAdapter.getSnapshot();
            this.overworldHUD.setChronicleMessage(
              `🗺️ Loaded scenario "${snap.name}" (${snap.cols}×${snap.rows}).`
            );
            this.overworldHUD.render(snap);
            this.showToast(
              `🗺️ Loaded ${snap.name} (${snap.cols}×${snap.rows})!`,
              'success'
            );
            return;
          }
          if (scenarioId === 'valley_campaign') {
            this.overworldAdapter.resetToDefaultMap?.();
            this.cfg.renderAdapter.centerCameraOnHero?.();
            this.overworldHUD.render();
            this.showToast('🏰 Loaded Solaris Campaign!', 'info');
          } else if (scenarioId === 'random_map') {
            const randomSeed = Math.floor(100 + Math.random() * 9000);
            this.overworldAdapter.generateRandomMap?.(
              randomSeed,
              'valley',
              24,
              24
            );
            this.cfg.renderAdapter.centerCameraOnHero?.();
            this.overworldHUD.render();
            this.showToast(
              `🎲 Generated Random Region #${randomSeed}!`,
              'success'
            );
          }
        },
        onToggleFogOfWar: () => {
          const enabled = this.overworldAdapter.toggleFogOfWar?.();
          this.overworldHUD.render();
          if (enabled !== undefined) {
            this.showToast(
              enabled
                ? '🌫️ Fog of War Shroud ENABLED.'
                : '☀️ Fog of War Shroud DISABLED (Full Map Revealed).',
              'info'
            );
          }
        },
        onCenterOnHero: () => {
          this.cfg.renderAdapter.centerCameraOnHero?.();
          this.overworldHUD.drawMinimapComposite();
        },
        getViewportNormalized: () =>
          this.cfg.renderAdapter.getOverworldViewportNormalized?.() ?? null,
        onPanMinimapNormalized: (normX, normY) => {
          this.cfg.renderAdapter.panOverworldNormalized?.(normX, normY);
        },
        onToggleMapEditor: () => {
          this.mapEditorUI.toggle();
          this.overworldHUD.render();
        },
        onQuickRandomMap: () => {
          const randomSeed = Math.floor(100 + Math.random() * 9000);
          const templates: MapTemplateId[] = [
            'valley',
            'archipelago',
            'citadel_war',
          ];
          const tpl = templates[randomSeed % templates.length];
          const gen = this.overworldAdapter.generateRandomMap?.(
            randomSeed,
            tpl,
            24,
            24
          );
          if (gen) {
            this.cfg.renderAdapter.centerCameraOnHero?.();
            this.overworldHUD.setChronicleMessage(
              `🎲 Procedurally generated "${gen.name}" (Seed #${randomSeed}).`
            );
            this.showToast(
              `🎲 Generated ${gen.name} (Seed #${randomSeed})!`,
              'success'
            );
          }
        },
        isMapEditorOpen: () => this.mapEditorUI.isOpen(),
        onEditorBrushTile: (col, row, isDrag) =>
          this.mapEditorUI.applyBrushAt(col, row, isDrag),
        onEditorHoverTile: (col, row) => {
          if (col === null || row === null || !this.mapEditorUI.isOpen()) {
            this.cfg.renderAdapter.setEditorGhostPreview?.(null);
            return;
          }
          const snap = this.overworldAdapter.getSnapshot();
          const preview = this.mapEditorUI.getGhostPreviewAt(col, row, snap);
          this.cfg.renderAdapter.setEditorGhostPreview?.(preview);
        },
        onSwitchToArena: () => {
          if (this.mapEditorUI.isOpen()) {
            this.mapEditorUI.close();
          }
          const snap = this.overworldAdapter.getSnapshot();
          this.syncHeroArmyToArena(snap.hero);
          this.setGameMode('ARENA');
          this.showToast(
            '🎯 Switched to Tactical Arena with Lord Vaelen’s current army.',
            'info'
          );
        },
        raycastOverworld: (clientX, clientY) =>
          this.cfg.renderAdapter.raycastOverworld?.(clientX, clientY) ?? null,
        setHoveredOverworldHex: (hex, passable) =>
          this.cfg.renderAdapter.setHoveredOverworldHex?.(hex, passable),
        projectOverworldHex: (col, row, yOffset) =>
          this.cfg.renderAdapter.projectOverworldHex?.(col, row, yOffset) ??
          null,
        projectHeroPosition: () =>
          this.cfg.renderAdapter.projectHeroPosition?.() ?? null,
      }
    );

    this.boundOverworldKeyDown = (e: KeyboardEvent) => {
      if (this.gameMode !== 'OVERWORLD' || this.inputBlockedByFeedback) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 't') {
        e.preventDefault();
        this.townModalUI.toggle();
      } else if (key === 'e' && !this.townModalUI.isOpen()) {
        e.preventDefault();
        this.handleEndDayTurn();
      } else if (key === 'm' && !this.townModalUI.isOpen()) {
        e.preventDefault();
        this.overworldHUD.triggerMarchCommand();
      } else if (key === 'h' && !this.townModalUI.isOpen()) {
        e.preventDefault();
        this.cfg.renderAdapter.centerCameraOnHero?.();
      }
    };
    window.addEventListener('keydown', this.boundOverworldKeyDown);

    this.bindEvents();

    // Sync initial units & select first player unit for immediate HoMM2 Stack Math inspection
    const initialUnits = this.cfg.sim.getUnitSnapshots();
    this.badgeOverlay.syncUnits(initialUnits);
    const firstPlayerUnit = initialUnits.find((u) => u.teamId === 'player');
    if (firstPlayerUnit) {
      this.selectUnit(firstPlayerUnit.id);
    }

    const startMode: GameMode = config.initialGameMode ?? 'OVERWORLD';
    this.setGameMode(startMode);
    this.refreshHUD();
  }

  private buildTopBarDOM(): void {
    this.topHudEl = document.createElement('header');
    this.topHudEl.id = 'top-tactical-hud';
    this.topHudEl.className = 'top-tactical-hud';

    // Brand + Phase Banner
    const leftGroup = document.createElement('div');
    leftGroup.className = 'hud-brand-and-phase';

    const brand = document.createElement('div');
    brand.className = 'hud-brand-badge';
    brand.innerHTML = `
      <span class="brand-crest">👑</span>
      <div class="brand-text">
        <span class="brand-title">AETHELGARD CHRONICLES</span>
        <span class="brand-subtitle">HoMM2 Stack Math × TFT Hex Tactics</span>
      </div>
    `;

    this.phaseBannerEl = document.createElement('div');
    this.phaseBannerEl.id = 'phase-banner';
    this.phaseBannerEl.className = 'hud-phase-banner phase-placement';

    this.phaseTitleEl = document.createElement('span');
    this.phaseTitleEl.className = 'phase-banner-title';
    this.phaseTitleEl.textContent =
      'PLACEMENT PHASE — Deploy Stacks & Equip Artifacts';

    this.phaseSubEl = document.createElement('span');
    this.phaseSubEl.className = 'phase-banner-sub';
    this.phaseSubEl.textContent = 'Tick #00 • 250ms Deterministic Sim';

    this.armyCounterEl = document.createElement('span');
    this.armyCounterEl.className = 'phase-army-counter';

    this.phaseBannerEl.appendChild(this.phaseTitleEl);
    this.phaseBannerEl.appendChild(this.phaseSubEl);
    this.phaseBannerEl.appendChild(this.armyCounterEl);

    leftGroup.appendChild(brand);
    leftGroup.appendChild(this.phaseBannerEl);

    // Controls Group
    const controlsGroup = document.createElement('div');
    controlsGroup.className = 'hud-controls-bar';

    this.btnOpenOverworld = document.createElement('button');
    this.btnOpenOverworld.type = 'button';
    this.btnOpenOverworld.id = 'btn-open-overworld';
    this.btnOpenOverworld.className = 'hud-btn hud-btn-overworld';
    this.btnOpenOverworld.textContent = '🗺️ Overworld Kingdom';
    this.btnOpenOverworld.title =
      'Return to the Valley of Aethelgard Overworld Map & Haven Citadel';
    this.btnOpenOverworld.addEventListener('click', () => {
      this.setGameMode('OVERWORLD');
      this.showToast('🗺️ Returned to Valley of Aethelgard Overworld.', 'info');
    });

    this.btnAutoDeploy = document.createElement('button');
    this.btnAutoDeploy.type = 'button';
    this.btnAutoDeploy.id = 'btn-auto-deploy';
    this.btnAutoDeploy.className = 'hud-btn hud-btn-accent';
    this.btnAutoDeploy.textContent = '⚡ Auto-Deploy All 4 Archetypes';
    this.btnAutoDeploy.title =
      'Deploys all 4 archetypes (Tank, Assassin, Archer, Support) and equips starter artifacts';
    this.btnAutoDeploy.addEventListener('click', () =>
      this.autoDeployAllArchetypes()
    );

    this.btnStartCombat = document.createElement('button');
    this.btnStartCombat.type = 'button';
    this.btnStartCombat.id = 'btn-start-combat';
    this.btnStartCombat.className = 'hud-btn hud-btn-primary';
    this.btnStartCombat.textContent = '⚔️ Start Combat';
    this.btnStartCombat.addEventListener('click', () =>
      this.handleStartCombat()
    );

    this.btnResetPlacement = document.createElement('button');
    this.btnResetPlacement.type = 'button';
    this.btnResetPlacement.id = 'btn-reset-placement';
    this.btnResetPlacement.className = 'hud-btn hud-btn-secondary';
    this.btnResetPlacement.textContent = '🔄 Reset to Placement';
    this.btnResetPlacement.addEventListener('click', () =>
      this.handleResetPlacement()
    );

    const simDivider = document.createElement('div');
    simDivider.className = 'hud-controls-divider';

    this.btnSpeed1x = document.createElement('button');
    this.btnSpeed1x.type = 'button';
    this.btnSpeed1x.id = 'btn-speed-1x';
    this.btnSpeed1x.className = 'hud-btn hud-btn-speed is-active';
    this.btnSpeed1x.textContent = '1x';
    this.btnSpeed1x.addEventListener('click', () => this.setSpeed(1));

    this.btnSpeed2x = document.createElement('button');
    this.btnSpeed2x.type = 'button';
    this.btnSpeed2x.id = 'btn-speed-2x';
    this.btnSpeed2x.className = 'hud-btn hud-btn-speed';
    this.btnSpeed2x.textContent = '2x';
    this.btnSpeed2x.addEventListener('click', () => this.setSpeed(2));

    this.btnPauseCombat = document.createElement('button');
    this.btnPauseCombat.type = 'button';
    this.btnPauseCombat.id = 'btn-pause-combat';
    this.btnPauseCombat.className = 'hud-btn hud-btn-secondary';
    this.btnPauseCombat.textContent = '⏸️ Pause';
    this.btnPauseCombat.addEventListener('click', () => this.togglePause());

    this.btnStepTick = document.createElement('button');
    this.btnStepTick.type = 'button';
    this.btnStepTick.id = 'btn-step-tick';
    this.btnStepTick.className = 'hud-btn hud-btn-secondary';
    this.btnStepTick.textContent = '⏭️ Step 1 Tick';
    this.btnStepTick.addEventListener('click', () =>
      this.handleStepSingleTick()
    );

    controlsGroup.appendChild(this.btnOpenOverworld);
    controlsGroup.appendChild(this.btnAutoDeploy);
    controlsGroup.appendChild(this.btnStartCombat);
    controlsGroup.appendChild(this.btnResetPlacement);
    controlsGroup.appendChild(simDivider);
    controlsGroup.appendChild(this.btnSpeed1x);
    controlsGroup.appendChild(this.btnSpeed2x);
    controlsGroup.appendChild(this.btnPauseCombat);
    controlsGroup.appendChild(this.btnStepTick);

    this.topHudEl.appendChild(leftGroup);
    this.topHudEl.appendChild(controlsGroup);

    this.cfg.hudContainer.appendChild(this.topHudEl);
  }

  private buildOutcomeBannerDOM(): void {
    this.outcomeBannerEl = document.createElement('div');
    this.outcomeBannerEl.id = 'combat-outcome-modal';
    this.outcomeBannerEl.className = 'combat-outcome-banner is-hidden';
    this.cfg.hudContainer.appendChild(this.outcomeBannerEl);
  }

  private buildInspectorDOM(): void {
    this.inspectorEl = document.createElement('aside');
    this.inspectorEl.id = 'unit-inspector-card';
    this.inspectorEl.className = 'unit-inspector-panel';
    this.cfg.hudContainer.appendChild(this.inspectorEl);
  }

  private buildToastDOM(): void {
    this.toastEl = document.createElement('div');
    this.toastEl.id = 'hud-status-toast';
    this.toastEl.className = 'hud-status-toast';
    this.cfg.hudContainer.appendChild(this.toastEl);
  }

  private bindEvents(): void {
    const sub = <K extends keyof GameEventMap>(
      event: K,
      handler: (payload: GameEventMap[K]) => void
    ) => {
      this.unsubscribers.push(this.cfg.eventBus.on(event, handler));
    };

    sub('PHASE_CHANGED', ({ phase }) => {
      this.cfg.renderAdapter.setPhase(phase);
      if (phase !== 'COMBAT_OVER') {
        this.outcomeBannerEl.classList.add('is-hidden');
      }
      this.rosterBenchUI.clearSelections();
      this.refreshHUD();
    });

    sub('BOARD_RESET', ({ units }) => {
      this.badgeOverlay.syncUnits(units);
      this.refreshHUD();
    });

    sub('UNIT_SPAWNED', ({ unit }) => {
      this.selectUnit(unit.id);
      this.refreshHUD();
    });

    sub('UNIT_REMOVED', ({ unitId }) => {
      if (this.selectedUnitId === unitId) {
        const nextUnit = this.cfg.sim.getUnitSnapshots()[0];
        this.selectUnit(nextUnit ? nextUnit.id : null);
      } else {
        this.refreshHUD();
      }
    });

    sub('UNIT_REPOSITIONED', () => {
      this.refreshHUD();
    });

    sub('ARTIFACT_EQUIPPED', () => {
      this.refreshHUD();
    });

    sub('ARTIFACT_UNEQUIPPED', () => {
      this.refreshHUD();
    });

    sub('TICK_COMPLETED', () => {
      this.refreshHUD();
    });

    sub('COMBAT_ENDED', ({ tick, winner, survivingUnits }) => {
      this.showOutcomeBanner(tick, winner, survivingUnits);
      this.refreshHUD();
    });

    // Phase 2: Overworld Event Listeners
    sub('GAME_MODE_CHANGED', ({ mode }) => {
      if (!this.isEmittingModeChange && this.gameMode !== mode) {
        this.setGameMode(mode);
      }
    });

    sub('OVERWORLD_STATE_CHANGED', ({ snapshot }) => {
      this.overworldHUD.render(snapshot);
      if (this.townModalUI.isOpen()) {
        this.townModalUI.render(snapshot);
      }
    });

    sub('OVERWORLD_POI_VISITED', ({ poi, message }) => {
      this.overworldHUD.setChronicleMessage(message);
      this.overworldHUD.render();
      this.showToast(message, 'success');
      if (poi.type === 'town') {
        this.openTownModal();
      }
    });

    sub('OVERWORLD_DAY_ADVANCED', ({ message }) => {
      this.overworldHUD.setChronicleMessage(message);
      this.overworldHUD.render();
      if (this.townModalUI.isOpen()) {
        this.townModalUI.render();
      }
      this.showToast(message, 'info');
    });

    sub('OVERWORLD_ENCOUNTER_TRIGGERED', ({ poi }) => {
      const snap = this.overworldAdapter.getSnapshot();
      this.activeEncounterName = poi.name;
      this.syncHeroArmyToArena(snap.hero, poi.enemyStacks, poi.name);
      this.setGameMode('ARENA');
      this.showToast(
        `⚔️ Encounter: ${poi.name} (${
          poi.enemyDifficulty ?? 'Normal'
        })! Adjust formation or press Start Combat.`,
        'warn'
      );
    });
  }

  public getGameMode(): GameMode {
    return this.gameMode;
  }

  public setGameMode(mode: GameMode): void {
    this.gameMode = mode;

    const isArena = mode === 'ARENA';
    const isOverworld = mode === 'OVERWORLD';

    if (isOverworld) {
      if (this.cfg.sim.getPhase() === 'COMBAT') {
        this.cfg.loop.pause();
      }
    } else {
      this.townModalUI.close();
      if (this.mapEditorUI.isOpen()) {
        this.mapEditorUI.close();
      }
    }

    this.topHudEl.classList.toggle('is-hidden', !isArena);
    this.inspectorEl.classList.toggle('is-hidden', !isArena);
    if (!isArena) {
      this.outcomeBannerEl.classList.add('is-hidden');
    }

    const rosterDockEl = document.getElementById('roster-bench-dock');
    rosterDockEl?.classList.toggle('is-hidden', !isArena);

    const telemetryEl = document.getElementById('telemetry-log');
    telemetryEl?.classList.toggle('is-hidden', !isArena);

    const unitBadges =
      this.cfg.badgeContainer.querySelectorAll<HTMLElement>(
        '.unit-world-badge'
      );
    unitBadges.forEach((el) => {
      el.classList.toggle('is-hidden', !isArena);
    });

    this.overworldHUD.setVisible(isOverworld);
    if (isOverworld) {
      this.overworldHUD.render();
    } else {
      this.refreshHUD();
    }

    this.cfg.renderAdapter.setGameMode?.(mode);

    if (!this.isEmittingModeChange) {
      this.isEmittingModeChange = true;
      try {
        const snap = this.overworldAdapter.getSnapshot();
        this.cfg.eventBus.emit('GAME_MODE_CHANGED', {
          mode,
          activeEncounterId: snap.activeEncounterId,
        });
      } finally {
        this.isEmittingModeChange = false;
      }
    }
  }

  public openTownModal(): void {
    this.townModalUI.open();
  }

  public closeTownModal(): void {
    this.townModalUI.close();
  }

  /**
   * Synchronizes the Hero's current Overworld army stacks and discovered artifacts
   * onto the Tactical Arena board (and loads custom enemy stacks if triggered by an Overworld encounter).
   */
  public syncHeroArmyToArena(
    hero: HeroSnapshot,
    enemyPlacements?: InitialUnitPlacement[],
    encounterName?: string
  ): void {
    if (encounterName !== undefined) {
      this.activeEncounterName = encounterName;
    }

    const fallbackCoords: Array<{ col: number; row: number }> = [
      { col: 2, row: 2 },
      { col: 4, row: 0 },
      { col: 1, row: 3 },
      { col: 3, row: 1 },
      { col: 5, row: 2 },
      { col: 0, row: 1 },
    ];

    const usedCoords = new Set<string>();
    const playerPlacements: InitialUnitPlacement[] = hero.army
      .filter((s) => s.stackSize > 0)
      .map((s, idx) => {
        let col = s.preferredCol ?? fallbackCoords[idx % fallbackCoords.length].col;
        let row = s.preferredRow ?? fallbackCoords[idx % fallbackCoords.length].row;
        if (usedCoords.has(`${col},${row}`)) {
          const alt =
            fallbackCoords.find((c) => !usedCoords.has(`${c.col},${c.row}`)) ??
            { col: idx % this.cfg.arena.cols, row: 0 };
          col = alt.col;
          row = alt.row;
        }
        usedCoords.add(`${col},${row}`);
        return {
          unitDefId: s.unitDefId,
          stackSize: s.stackSize,
          col,
          row,
          artifacts: [...s.equippedArtifactIds],
        };
      });

    this.cfg.arena.initialPlayerPlacements = playerPlacements;
    this.cfg.arena.initialPlayerBench = [];
    this.cfg.arena.initialArtifactBench = [...hero.discoveredArtifactIds];

    if (enemyPlacements && enemyPlacements.length > 0) {
      this.cfg.arena.initialEnemyPlacements = enemyPlacements.map((e) => ({
        ...e,
      }));
    }

    this.benchUnits = [];
    this.savedPreCombatBench = [];

    if (this.cfg.sim.loadEncounter) {
      this.cfg.sim.loadEncounter(
        this.cfg.arena.initialPlayerPlacements,
        this.cfg.arena.initialEnemyPlacements,
        this.cfg.arena.initialArtifactBench
      );
    } else if (this.cfg.sim.resetToDefaultArena) {
      this.cfg.sim.resetToDefaultArena();
    } else {
      this.cfg.sim.resetToPlacement();
    }

    const snapshots = this.cfg.sim.getUnitSnapshots();
    this.badgeOverlay.syncUnits(snapshots);
    const firstPlayer = snapshots.find((u) => u.teamId === 'player');
    if (firstPlayer) {
      this.selectUnit(firstPlayer.id);
    }
    this.rosterBenchUI.render();
    this.refreshHUD();
  }

  private handleBuildDwelling(dwellingId: string): {
    success: boolean;
    reason?: string;
  } {
    const raw = this.overworldAdapter.buildDwelling(dwellingId);
    const res =
      typeof raw === 'boolean' ? { success: raw } : raw;
    if (res.success) {
      const snap = this.overworldAdapter.getSnapshot();
      this.overworldHUD.render(snap);
    }
    return res;
  }

  private handleRecruitUnits(
    dwellingId: string,
    count: number
  ): { success: boolean; recruited?: number; reason?: string } {
    const fn =
      this.overworldAdapter.recruitUnits?.bind(this.overworldAdapter) ??
      this.overworldAdapter.recruitFromDwelling?.bind(this.overworldAdapter);
    if (!fn) {
      return { success: false, reason: 'Recruitment service unavailable.' };
    }

    const raw = fn(dwellingId, count);
    const res =
      typeof raw === 'boolean'
        ? { success: raw, recruited: raw ? count : 0 }
        : raw;

    if (res.success) {
      const snap = this.overworldAdapter.getSnapshot();
      this.overworldHUD.render(snap);
      if (this.cfg.sim.getPhase() === 'PLACEMENT') {
        this.syncHeroArmyToArena(snap.hero);
      }
    }
    return res;
  }

  private handleMoveHeroToTile(col: number, row: number): void {
    if (this.overworldAdapter.moveHeroTo) {
      this.overworldAdapter.moveHeroTo(col, row);
    } else if (this.overworldAdapter.moveHeroToHex) {
      this.overworldAdapter.moveHeroToHex(offsetToAxialLocal(col, row));
    }
    this.overworldHUD.render();
  }

  private handleClickOverworldPOI(poi: OverworldPOISnapshot): void {
    const snap = this.overworldAdapter.getSnapshot();
    if (
      poi.type === 'town' &&
      snap.hero.col === poi.col &&
      snap.hero.row === poi.row
    ) {
      this.openTownModal();
      return;
    }

    this.handleMoveHeroToTile(poi.col, poi.row);
    const afterSnap = this.overworldAdapter.getSnapshot();
    if (
      poi.type === 'town' &&
      afterSnap.hero.col === poi.col &&
      afterSnap.hero.row === poi.row
    ) {
      this.openTownModal();
    }
  }

  private handleEndDayTurn(): void {
    if (this.overworldAdapter.advanceDay) {
      this.overworldAdapter.advanceDay();
    } else if (this.overworldAdapter.endDayTurn) {
      this.overworldAdapter.endDayTurn();
    }
    this.overworldHUD.render();
  }

  private handleEngageNearestEnemy(): void {
    if (this.overworldAdapter.engageNearestEnemy) {
      const res = this.overworldAdapter.engageNearestEnemy();
      if (!res) {
        this.showToast(
          '🏆 All Enemy Armies in the Valley of Aethelgard have been vanquished!',
          'success'
        );
      }
      return;
    }

    const snap = this.overworldAdapter.getSnapshot();
    const undefeated = snap.pois.filter(
      (p) => p.type === 'enemy_army' && !p.defeated
    );
    if (undefeated.length === 0) {
      this.showToast(
        '🏆 All Enemy Armies in the Valley of Aethelgard have been vanquished!',
        'success'
      );
      return;
    }

    undefeated.sort(
      (a, b) =>
        hexDistanceLocal(snap.hero.hex, a.hex) -
        hexDistanceLocal(snap.hero.hex, b.hex)
    );
    const nearest = undefeated[0];
    this.handleMoveHeroToTile(nearest.col, nearest.row);
  }

  private deployBenchItemToHex(
    benchInstanceId: string,
    col: number,
    row: number
  ): boolean {
    if (this.cfg.sim.getPhase() !== 'PLACEMENT') return false;
    const idx = this.benchUnits.findIndex(
      (b) => b.benchInstanceId === benchInstanceId
    );
    if (idx === -1) return false;

    const item = this.benchUnits[idx];
    const targetHex = offsetToAxialLocal(col, row);

    const existingAtHex = this.cfg.sim
      .getUnitSnapshots()
      .find((u) => u.isAlive && u.col === col && u.row === row);
    if (existingAtHex) {
      this.showToast(
        `Hex (${col}, ${row}) is already occupied by ${existingAtHex.name}.`,
        'warn'
      );
      return false;
    }

    const spawned = this.cfg.sim.deployUnitFromBench(
      item.unitDefId,
      item.stackSize,
      targetHex,
      'player'
    );
    if (!spawned) return false;

    this.benchUnits.splice(idx, 1);
    this.savedPreCombatBench = this.benchUnits.map((b) => ({ ...b }));
    this.selectUnit(spawned.id);
    this.refreshHUD();
    return true;
  }

  private returnUnitToBench(unitId: string): boolean {
    if (this.cfg.sim.getPhase() !== 'PLACEMENT') return false;
    const snap = this.cfg.sim.getUnitSnapshot(unitId);
    if (!snap || snap.teamId !== 'player') return false;

    const ok = this.cfg.sim.removeUnitToBench(unitId);
    if (!ok) return false;

    this.benchUnits.push({
      benchInstanceId: `bench_${snap.defId}_${Date.now()}_${Math.floor(
        Math.random() * 1000
      )}`,
      unitDefId: snap.defId,
      stackSize: snap.initialStackSize,
    });
    this.savedPreCombatBench = this.benchUnits.map((b) => ({ ...b }));
    this.refreshHUD();
    return true;
  }

  /**
   * 1-Click convenience button: Deploys any missing archetypes from the bench onto tactical
   * Player Zone hexes so all 4 archetypes (Tank, Assassin, Archer, Support) are on the board,
   * and equips unequipped starter/discovered artifacts onto them.
   */
  public autoDeployAllArchetypes(): void {
    if (this.cfg.sim.getPhase() !== 'PLACEMENT') {
      this.handleResetPlacement();
    }

    const preferredCoordsByArchetype: Record<
      ArchetypeId,
      Array<{ col: number; row: number }>
    > = {
      Tank: [
        { col: 2, row: 2 },
        { col: 3, row: 2 },
        { col: 4, row: 2 },
      ],
      Assassin: [
        { col: 1, row: 3 },
        { col: 5, row: 3 },
        { col: 0, row: 3 },
      ],
      Archer: [
        { col: 4, row: 0 },
        { col: 2, row: 0 },
        { col: 5, row: 0 },
      ],
      Support: [
        { col: 3, row: 1 },
        { col: 2, row: 1 },
        { col: 4, row: 1 },
      ],
    };

    const targetArchetypes: ArchetypeId[] = [
      'Tank',
      'Assassin',
      'Archer',
      'Support',
    ];

    const overworldHero = this.overworldAdapter.getSnapshot()?.hero;

    for (const arch of targetArchetypes) {
      const currentPlayerUnits = this.cfg.sim
        .getUnitSnapshots()
        .filter((u) => u.teamId === 'player' && u.isAlive);
      if (currentPlayerUnits.some((u) => u.archetype === arch)) {
        continue;
      }

      const def = this.cfg.units.find((d) => d.archetype === arch);
      if (!def) continue;

      const benchIdx = this.benchUnits.findIndex((b) => b.unitDefId === def.id);
      const heroStack = overworldHero?.army.find((s) => s.unitDefId === def.id);
      const stackSize =
        benchIdx >= 0
          ? this.benchUnits[benchIdx].stackSize
          : heroStack
          ? heroStack.stackSize
          : def.defaultStackSize;

      const candidates = [
        ...preferredCoordsByArchetype[arch],
        ...this.getAllPlayerZoneCoords(),
      ];
      for (const coord of candidates) {
        const occupied = this.cfg.sim
          .getUnitSnapshots()
          .some((u) => u.isAlive && u.col === coord.col && u.row === coord.row);
        if (!occupied) {
          const spawned = this.cfg.sim.deployUnitFromBench(
            def.id,
            stackSize,
            offsetToAxialLocal(coord.col, coord.row),
            'player'
          );
          if (spawned && benchIdx >= 0) {
            this.benchUnits.splice(benchIdx, 1);
          }
          break;
        }
      }
    }

    // Equip any unequipped discovered artifacts onto deployed player units
    const playerUnits = this.cfg.sim
      .getUnitSnapshots()
      .filter((u) => u.teamId === 'player' && u.isAlive);
    const equippedIds = new Set<string>();
    for (const u of playerUnits) {
      for (const artId of u.equippedArtifactIds) {
        equippedIds.add(artId);
      }
    }

    const preferredArtifactTarget: Record<string, ArchetypeId> = {
      aegis_of_thorns: 'Tank',
      vampiric_banner: 'Assassin',
      cinderblade: 'Archer',
      soul_harvester: 'Assassin',
    };

    for (const artId of this.cfg.arena.initialArtifactBench) {
      if (equippedIds.has(artId)) continue;
      const refreshedUnits = this.cfg.sim
        .getUnitSnapshots()
        .filter((u) => u.teamId === 'player' && u.isAlive);
      const prefArch = preferredArtifactTarget[artId];
      const targetUnit =
        refreshedUnits.find(
          (u) =>
            u.archetype === prefArch &&
            u.equippedArtifactIds.length < this.cfg.arena.maxArtifactsPerStack
        ) ??
        refreshedUnits.find(
          (u) =>
            u.equippedArtifactIds.length < this.cfg.arena.maxArtifactsPerStack
        );

      if (targetUnit) {
        this.cfg.sim.equipArtifact(targetUnit.id, artId);
        equippedIds.add(artId);
      }
    }

    this.savedPreCombatBench = this.benchUnits.map((b) => ({ ...b }));
    this.rosterBenchUI.render();
    this.refreshHUD();
    this.showToast(
      '⚡ Auto-Deployed all 4 Hero Archetypes & equipped discovered Relics!',
      'success'
    );
  }

  private getAllPlayerZoneCoords(): Array<{ col: number; row: number }> {
    const coords: Array<{ col: number; row: number }> = [];
    for (const row of this.cfg.arena.playerZoneRows) {
      for (let col = 0; col < this.cfg.arena.cols; col++) {
        coords.push({ col, row });
      }
    }
    return coords;
  }

  public handleStartCombat(): void {
    if (this.cfg.sim.getPhase() !== 'PLACEMENT') return;
    const playerUnits = this.cfg.sim
      .getUnitSnapshots()
      .filter((u) => u.teamId === 'player' && u.isAlive);

    if (playerUnits.length === 0) {
      this.showToast(
        'Deploy at least 1 Player Stack onto the board before starting combat!',
        'warn'
      );
      return;
    }

    this.savedPreCombatBench = this.benchUnits.map((b) => ({ ...b }));
    this.cfg.loop.resume();
    this.cfg.loop.resetAccumulator?.();
    this.cfg.sim.startCombat(1337);
    this.refreshHUD();
  }

  public handleResetPlacement(): void {
    this.cfg.loop.pause();
    this.cfg.loop.resetAccumulator?.();
    this.outcomeBannerEl.classList.add('is-hidden');
    this.benchUnits = this.savedPreCombatBench.map((b) => ({ ...b }));
    this.cfg.sim.resetToPlacement();
    this.cfg.loop.resume();
    this.rosterBenchUI.render();
    this.refreshHUD();
    this.showToast('🔄 Restored Placement formation & stack counts.', 'info');
  }

  public setSpeed(mult: 1 | 2): void {
    this.cfg.loop.setSpeedMultiplier(mult);
    this.btnSpeed1x.classList.toggle('is-active', mult === 1);
    this.btnSpeed2x.classList.toggle('is-active', mult === 2);
  }

  public togglePause(): void {
    if (this.cfg.loop.isPaused()) {
      this.cfg.loop.resume();
    } else {
      this.cfg.loop.pause();
    }
    this.refreshHUD();
  }

  public handleStepSingleTick(): void {
    if (this.cfg.sim.getPhase() === 'PLACEMENT') {
      this.handleStartCombat();
      this.cfg.loop.pause();
    }
    if (this.cfg.sim.getPhase() === 'COMBAT') {
      this.cfg.loop.pause();
      this.cfg.loop.stepSingleTick();
      this.refreshHUD();
    }
  }

  public selectUnit(unitId: string | null): void {
    this.selectedUnitId = unitId;
    this.badgeOverlay.setSelectedUnitId(unitId);

    const snap = unitId ? this.cfg.sim.getUnitSnapshot(unitId) : undefined;
    this.cfg.renderAdapter.setSelectedHex(snap ? snap.hex : null);
    this.renderUnitInspector(snap ?? null);
  }

  public refreshHUD(): void {
    const phase = this.cfg.sim.getPhase();
    const tick = this.cfg.sim.getTick();
    const snapshots = this.cfg.sim.getUnitSnapshots();
    const playerLiving = snapshots.filter(
      (u) => u.teamId === 'player' && u.isAlive
    );
    const enemyLiving = snapshots.filter(
      (u) => u.teamId === 'enemy' && u.isAlive
    );

    this.armyCounterEl.textContent = `Allies: ${playerLiving.length} stacks • Enemies: ${enemyLiving.length} stacks`;

    const encounterPrefix = this.activeEncounterName
      ? `${this.activeEncounterName.toUpperCase()} — `
      : '';

    if (phase === 'PLACEMENT') {
      this.phaseBannerEl.className = 'hud-phase-banner phase-placement';
      this.phaseTitleEl.textContent = `${encounterPrefix}PLACEMENT PHASE — Deploy Stacks & Equip Artifacts`;
      this.phaseSubEl.textContent =
        'Drag cards to green hexes (rows 0–3) or click Auto-Deploy';
      this.btnStartCombat.disabled = playerLiving.length === 0;
      this.btnAutoDeploy.disabled = false;
    } else if (phase === 'COMBAT') {
      this.phaseBannerEl.className = 'hud-phase-banner phase-combat';
      this.phaseTitleEl.textContent = `${encounterPrefix}COMBAT IN PROGRESS — Tick #${String(
        tick
      ).padStart(2, '0')}`;
      this.phaseSubEl.textContent = `${this.cfg.loop.getSpeedMultiplier()}x Speed (${
        250 / this.cfg.loop.getSpeedMultiplier()
      }ms/tick)${this.cfg.loop.isPaused() ? ' • PAUSED' : ''}`;
      this.btnStartCombat.disabled = true;
      this.btnAutoDeploy.disabled = false;
    } else {
      this.phaseBannerEl.className = 'hud-phase-banner phase-over';
      this.phaseTitleEl.textContent = `${encounterPrefix}COMBAT CONCLUDED — Tick #${String(
        tick
      ).padStart(2, '0')}`;
      this.phaseSubEl.textContent =
        'Return to Overworld to claim spoils or Reset to Placement to replay';
      this.btnStartCombat.disabled = true;
      this.btnAutoDeploy.disabled = false;
    }

    this.btnPauseCombat.textContent = this.cfg.loop.isPaused()
      ? '▶️ Resume'
      : '⏸️ Pause';

    this.rosterBenchUI.render();

    if (this.selectedUnitId) {
      const updated = this.cfg.sim.getUnitSnapshot(this.selectedUnitId);
      this.renderUnitInspector(updated ?? null);
    } else {
      const fallback = snapshots.find((u) => u.isAlive) ?? null;
      this.renderUnitInspector(fallback);
    }
  }

  private renderUnitInspector(unit: UnitSnapshot | null): void {
    if (!unit) {
      this.inspectorEl.innerHTML = `
        <div class="inspector-empty">
          Click any Unit Stack on the board or badge to inspect live <strong>HoMM2 Stack Math</strong>.
        </div>
      `;
      return;
    }

    const def = this.cfg.units.find((d) => d.id === unit.defId);
    const isPlacement = this.cfg.sim.getPhase() === 'PLACEMENT';
    const currentStackAttack = unit.currentStackSize * unit.baseAttack;
    const initialStackAttack = unit.initialStackSize * unit.baseAttack;

    const equippedHtml =
      unit.equippedArtifactIds.length === 0
        ? `<div class="inspector-no-artifacts">No artifacts equipped (max ${this.cfg.arena.maxArtifactsPerStack})</div>`
        : unit.equippedArtifactIds
            .map((artId) => {
              const art = this.cfg.artifacts.find((a) => a.id === artId);
              if (!art) return '';
              return `
                <div class="inspector-artifact-pill" style="border-color:${art.color}">
                  <span>${art.icon} <strong>${art.name}</strong></span>
                  ${
                    isPlacement && unit.teamId === 'player'
                      ? `<button type="button" class="inspector-unequip-btn" data-art-id="${art.id}">✕</button>`
                      : ''
                  }
                </div>
              `;
            })
            .join('');

    this.inspectorEl.innerHTML = `
      <div class="inspector-header team-${unit.teamId}">
        <div>
          <span class="inspector-team-tag">${
            unit.teamId === 'player' ? 'ALLIED STACK' : 'ENEMY STACK'
          } • ${unit.archetype}</span>
          <h4 class="inspector-unit-name">${unit.name}</h4>
        </div>
        <div class="inspector-stack-badge" title="Current Stack Size / Initial Stack Size">
          ×${unit.currentStackSize}<small>/${unit.initialStackSize}</small>
        </div>
      </div>

      <div class="inspector-math-box">
        <div class="math-box-title">📐 Live HoMM2 Stack Pool Math</div>
        <div class="math-formula-row">
          <span>Pool HP:</span>
          <strong>${Math.ceil(unit.currentPoolHP)} / ${Math.ceil(
      unit.maxPoolHP
    )} HP</strong>
          <small>(${unit.initialStackSize} × ${unit.baseHP} baseHP)</small>
        </div>
        <div class="math-formula-row">
          <span>Stack Count:</span>
          <strong>ceil(${Math.ceil(unit.currentPoolHP)} / ${
      unit.baseHP
    }) = ${unit.currentStackSize} units</strong>
        </div>
        <div class="math-formula-row">
          <span>Stack Attack:</span>
          <strong>${unit.currentStackSize} × ${
      unit.baseAttack
    } = ${currentStackAttack} DMG</strong>
          <small>(Max: ${initialStackAttack})</small>
        </div>
      </div>

      <div class="inspector-stats-grid">
        <div><span>🎯 Range:</span> <strong>${unit.attackRange} hex</strong></div>
        <div><span>⚡ Initiative:</span> <strong>${unit.initiative}</strong></div>
        <div><span>💧 Mana:</span> <strong>${Math.floor(unit.mana)}/${
      unit.maxMana
    }</strong></div>
        <div><span>🛡️ Barrier:</span> <strong>${Math.ceil(
          unit.barrierHP
        )} HP</strong></div>
      </div>

      ${
        def
          ? `<div class="inspector-ability-box">
               <div class="ability-title">✨ Ability: <strong>${def.ability.name}</strong></div>
               <div class="ability-desc">${def.ability.description}</div>
             </div>`
          : ''
      }

      <div class="inspector-artifacts-section">
        <div class="artifacts-sec-title">🏺 Equipped Relics (${
          unit.equippedArtifactIds.length
        }/${this.cfg.arena.maxArtifactsPerStack})</div>
        <div class="inspector-artifacts-list">${equippedHtml}</div>
      </div>
    `;

    const unequipBtns = this.inspectorEl.querySelectorAll<HTMLButtonElement>(
      '.inspector-unequip-btn'
    );
    unequipBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const artId = btn.dataset.artId;
        if (artId) {
          this.cfg.sim.unequipArtifact(unit.id, artId);
          this.refreshHUD();
        }
      });
    });
  }

  private showOutcomeBanner(
    tick: number,
    winner: TeamId | 'draw',
    survivingUnits: UnitSnapshot[]
  ): void {
    const isVictory = winner === 'player';
    const title = isVictory
      ? '🏆 TACTICAL VICTORY!'
      : winner === 'enemy'
      ? '💀 DEFEAT'
      : '⚖️ MUTUAL DRAW';
    const totalSurvivingTroops = survivingUnits.reduce(
      (acc, u) => acc + u.currentStackSize,
      0
    );

    const owSnap = this.overworldAdapter.getSnapshot();
    const activePoi = owSnap.pois.find(
      (p) => p.id === owSnap.activeEncounterId
    );
    const spoilsText =
      isVictory && activePoi
        ? `<div class="outcome-spoils-pill">Spoils of War: <strong>+${
            activePoi.victoryGoldReward ?? 800
          } 🪙</strong> • <strong>+${
            activePoi.victoryCrystalsReward ?? 3
          } 💎</strong> • <strong>+${
            activePoi.victoryXpReward ?? 120
          } XP</strong></div>`
        : '';

    this.outcomeBannerEl.className = `combat-outcome-banner outcome-${winner}`;
    this.outcomeBannerEl.innerHTML = `
      <div class="outcome-title">${title}</div>
      <div class="outcome-subtitle">
        Resolved in <strong>${tick} ticks</strong> (${(tick * 0.25).toFixed(
      2
    )}s sim time) • <strong>${
      survivingUnits.length
    }</strong> surviving stacks (<strong>${totalSurvivingTroops}</strong> total units)
      </div>
      ${spoilsText}
      <div class="outcome-actions">
        <button type="button" id="btn-outcome-overworld" class="hud-btn hud-btn-accent">
          🗺️ Return to Overworld (Claim Spoils)
        </button>
        <button type="button" id="btn-outcome-replay" class="hud-btn hud-btn-primary">
          🔄 Replay Battle
        </button>
      </div>
    `;

    const overworldBtn =
      this.outcomeBannerEl.querySelector<HTMLButtonElement>(
        '#btn-outcome-overworld'
      );
    overworldBtn?.addEventListener('click', () => {
      if (isVictory) {
        if (this.overworldAdapter.resolveEncounterVictory) {
          this.overworldAdapter.resolveEncounterVictory(
            owSnap.activeEncounterId,
            survivingUnits
          );
        } else if (this.overworldAdapter.completeActiveEncounter) {
          this.overworldAdapter.completeActiveEncounter(true, survivingUnits);
        }
        if (activePoi) {
          this.overworldHUD.setChronicleMessage(
            `🏆 Vanquished ${activePoi.name}! Claimed +${
              activePoi.victoryGoldReward ?? 800
            } 🪙 and +${activePoi.victoryCrystalsReward ?? 3} 💎.`
          );
        }
      } else if (this.overworldAdapter.completeActiveEncounter) {
        this.overworldAdapter.completeActiveEncounter(false, survivingUnits);
      }

      this.outcomeBannerEl.classList.add('is-hidden');
      this.handleResetPlacement();
      this.setGameMode('OVERWORLD');
    });

    const replayBtn = this.outcomeBannerEl.querySelector<HTMLButtonElement>(
      '#btn-outcome-replay'
    );
    replayBtn?.addEventListener('click', () => this.handleResetPlacement());
  }

  public showToast(
    message: string,
    tone: 'info' | 'success' | 'warn' = 'info'
  ): void {
    this.toastEl.textContent = message;
    this.toastEl.className = `hud-status-toast tone-${tone} is-visible`;
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
    }, 2800);
  }

  /**
   * Called every animation frame from the render loop to project 2D floating badges.
   */
  public updateFrame(): void {
    if (this.gameMode === 'OVERWORLD') {
      this.overworldHUD.updatePositions();
    } else {
      this.badgeOverlay.updatePositions();
    }
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.boundOverworldKeyDown);
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    this.badgeOverlay.destroy();
    this.rosterBenchUI.destroy();
    this.telemetryLogUI.destroy();
    this.overworldHUD.destroy();
    this.townModalUI.destroy();
    this.mapEditorUI.destroy();
    this.topHudEl.remove();
    this.outcomeBannerEl.remove();
    this.inspectorEl.remove();
    this.toastEl.remove();
  }
}
