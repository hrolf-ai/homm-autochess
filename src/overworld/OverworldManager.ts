import {
  AxialCoord,
  OverworldDefinition,
  OverworldPOIConfig,
  OverworldPOISnapshot,
  OverworldSnapshot,
  OverworldTerrainType,
  OverworldTileConfig,
  TeamId,
  UnitSnapshot,
} from '../types/contracts';
import { EventBus } from '../core/EventBus';
import { axialToOffset, offsetToAxial } from '../math/HexMath';
import { HeroState } from './HeroState';
import { computeAutoTileIndices } from './AutoTiler';
import {
  computeBuildingCollisionSet,
  generateProceduralOverworld,
  getPOIFootprintOffsets,
  getTerrainMoveProperties,
  MapTemplateId,
  RandomMapOptions,
} from './MapGenerator';
import {
  canStepBetweenTiles,
  computeMonsterZOC,
  EIGHT_WAY_DELTAS,
  isStayFrontPOI,
  MonsterZOCResult,
  StepCheckContext,
} from './PassabilityEngine';
import { TownEconomyManager } from './TownEconomyManager';

interface AStarHeapNode {
  col: number;
  row: number;
  key: string;
  g: number;
  f: number;
}

function compareAStarNodes(a: AStarHeapNode, b: AStarHeapNode): number {
  if (Math.abs(a.f - b.f) > 1e-6) return a.f - b.f;
  if (Math.abs(a.g - b.g) > 1e-6) return a.g - b.g;
  if (a.row !== b.row) return a.row - b.row;
  return a.col - b.col;
}

/**
 * Deterministic Binary Min-Heap for fast 8-way A* on up to 72x72+ Overworld maps.
 */
class DeterministicMinHeap {
  private readonly items: AStarHeapNode[] = [];

  public get size(): number {
    return this.items.length;
  }

  public push(node: AStarHeapNode): void {
    this.items.push(node);
    this.bubbleUp(this.items.length - 1);
  }

  public pop(): AStarHeapNode | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      if (compareAStarNodes(this.items[idx], this.items[parentIdx]) < 0) {
        const tmp = this.items[idx];
        this.items[idx] = this.items[parentIdx];
        this.items[parentIdx] = tmp;
        idx = parentIdx;
      } else {
        break;
      }
    }
  }

  private sinkDown(idx: number): void {
    const n = this.items.length;
    while (true) {
      let smallest = idx;
      const left = idx * 2 + 1;
      const right = idx * 2 + 2;
      if (left < n && compareAStarNodes(this.items[left], this.items[smallest]) < 0) {
        smallest = left;
      }
      if (
        right < n &&
        compareAStarNodes(this.items[right], this.items[smallest]) < 0
      ) {
        smallest = right;
      }
      if (smallest !== idx) {
        const tmp = this.items[idx];
        this.items[idx] = this.items[smallest];
        this.items[smallest] = tmp;
        idx = smallest;
      } else {
        break;
      }
    }
  }
}

const MAX_EDITOR_HISTORY = 25;
const HERO_SCOUT_RADIUS = 6;
const TOWN_SCOUT_RADIUS = 7;
const DEFAULT_OBSERVATORY_RADIUS = 14;

export class OverworldManager {
  public readonly eventBus: EventBus;
  public readonly hero: HeroState;
  public readonly townEconomy: TownEconomyManager;

  private id: string = 'solaris_vales';
  private name: string = 'Crownlands of Solaris';
  private subtitle: string = 'Kingdom of Haven & The Corrupted Marches';
  private cols: number = 10;
  private rows: number = 8;
  private hexRadius: number = 1.0;
  private staticMapUrl?: string;

  private tiles: Map<string, OverworldTileConfig> = new Map();
  private pois: Map<string, OverworldPOISnapshot> = new Map();

  public day: number = 1;
  public week: number = 1;
  public activeEncounterId: string | null = null;
  private citadelCoords: { col: number; row: number } = { col: 1, row: 1 };

  private fogOfWarEnabled: boolean = false;
  private readonly exploredSet: Set<string> = new Set();

  private undoStack: OverworldDefinition[] = [];
  private redoStack: OverworldDefinition[] = [];

  constructor(eventBus: EventBus) {
    this.eventBus = eventBus;
    this.hero = new HeroState();
    this.townEconomy = new TownEconomyManager();
  }

  private tileKey(col: number, row: number): string {
    return `${col},${row}`;
  }

  public loadOverworld(def: OverworldDefinition): void {
    this.undoStack = [];
    this.redoStack = [];
    this.applyOverworldDefinition(def);
  }

  private applyOverworldDefinition(def: OverworldDefinition): void {
    this.id = def.id;
    this.name = def.name;
    this.subtitle = def.subtitle;
    this.cols = def.cols;
    this.rows = def.rows;
    this.hexRadius = def.hexRadius;
    this.staticMapUrl = def.staticMapUrl;
    this.fogOfWarEnabled = def.fogOfWarEnabled ?? false;
    this.day = 1;
    this.week = 1;
    this.activeEncounterId = null;
    this.citadelCoords = {
      col: def.startingHero.col,
      row: def.startingHero.row,
    };

    this.hero.loadFromConfig(def.startingHero);
    this.townEconomy.loadTown(def.town);

    this.tiles.clear();
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        this.tiles.set(this.tileKey(c, r), {
          col: c,
          row: r,
          terrain: 'grass',
          moveCost: 1,
          passable: true,
        });
      }
    }
    for (const tile of def.tiles) {
      this.tiles.set(this.tileKey(tile.col, tile.row), { ...tile });
    }

    this.pois.clear();
    for (const poi of def.pois) {
      if (poi.type === 'town') {
        this.citadelCoords = { col: poi.col, row: poi.row };
      }
      const owner =
        poi.type === 'town'
          ? 'player'
          : poi.type === 'enemy_army'
            ? 'enemy'
            : 'neutral';
      this.pois.set(poi.id, {
        ...poi,
        enemyStacks: poi.enemyStacks
          ? poi.enemyStacks.map((s) => ({
              ...s,
              artifacts: s.artifacts ? [...s.artifacts] : undefined,
            }))
          : undefined,
        hex: offsetToAxial(poi.col, poi.row),
        owner,
        visited: poi.type === 'town',
        defeated: false,
      });
    }

    // Automatically run HoMM2 GROUND32.TIL & ROAD.ICN autotiler on non-static maps
    // when tiles do not all already carry precomputed tilIndex values (e.g. Valley of Aethelgard)
    if (!this.staticMapUrl && this.tiles.size > 0) {
      let allHaveTilIndex = true;
      for (const t of this.tiles.values()) {
        if (t.tilIndex === undefined) {
          allHaveTilIndex = false;
          break;
        }
      }
      if (!allHaveTilIndex) {
        computeAutoTileIndices(
          this.cols,
          this.rows,
          this.tiles,
          this.pois.values()
        );
      }
    }

    // Initialize Fog of War scouting exploration around Hero & Player Towns
    this.exploredSet.clear();
    this.revealAround(this.hero.col, this.hero.row, HERO_SCOUT_RADIUS);
    for (const poi of this.pois.values()) {
      if (poi.type === 'town') {
        this.revealAround(poi.col, poi.row, TOWN_SCOUT_RADIUS);
      }
    }

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

  // ============================================================================
  // Fog of War (`Shroud`) & Scouting Radius API
  // ============================================================================

  public revealAround(col: number, row: number, radius: number): void {
    const rSq = radius * radius;
    const minC = Math.max(0, Math.floor(col - radius));
    const maxC = Math.min(this.cols - 1, Math.ceil(col + radius));
    const minR = Math.max(0, Math.floor(row - radius));
    const maxR = Math.min(this.rows - 1, Math.ceil(row + radius));

    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        const dx = c - col;
        const dy = r - row;
        if (dx * dx + dy * dy <= rSq) {
          this.exploredSet.add(this.tileKey(c, r));
        }
      }
    }
  }

  public toggleFogOfWar(enabled?: boolean): boolean {
    this.fogOfWarEnabled =
      enabled !== undefined ? enabled : !this.fogOfWarEnabled;
    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
    return this.fogOfWarEnabled;
  }

  public isFogOfWarEnabled(): boolean {
    return this.fogOfWarEnabled;
  }

  public isTileExplored(col: number, row: number): boolean {
    return this.exploredSet.has(this.tileKey(col, row));
  }

  // ============================================================================
  // Queries, Snapshots & Monster ZOC
  // ============================================================================

  public getTileAt(col: number, row: number): OverworldTileConfig | undefined {
    const t = this.tiles.get(this.tileKey(col, row));
    return t ? { ...t } : undefined;
  }

  public getPOIAt(col: number, row: number): OverworldPOISnapshot | undefined {
    for (const poi of this.pois.values()) {
      if (poi.col === col && poi.row === row) {
        return { ...poi, hex: { ...poi.hex } };
      }
    }
    return undefined;
  }

  /**
   * Returns the POI whose action tile OR impassable multi-tile footprint occupies (col, row).
   */
  public getPOIAtFootprint(
    col: number,
    row: number
  ): OverworldPOISnapshot | undefined {
    const direct = this.getPOIAt(col, row);
    if (direct) return direct;

    for (const poi of this.pois.values()) {
      if (poi.type === 'enemy_army' && poi.defeated) continue;
      if ((poi.type === 'treasure_chest' || poi.isStayFront) && poi.defeated) {
        continue;
      }
      const offsets = getPOIFootprintOffsets(poi, this.cols);
      for (const { dCol, dRow } of offsets) {
        if (poi.col + dCol === col && poi.row + dRow === row) {
          return { ...poi, hex: { ...poi.hex } };
        }
      }
    }
    return undefined;
  }

  public getPOIById(id: string): OverworldPOISnapshot | undefined {
    const poi = this.pois.get(id);
    return poi ? { ...poi, hex: { ...poi.hex } } : undefined;
  }

  public getDailyIncome(): { goldIncome: number; crystalIncome: number } {
    let goldIncome = this.townEconomy.baseDailyGold;
    let crystalIncome = 0;

    for (const poi of this.pois.values()) {
      if (poi.owner === 'player') {
        if (poi.type === 'mine_gold') {
          goldIncome += poi.dailyGoldIncome ?? 250;
        } else if (poi.type === 'mine_crystal') {
          crystalIncome += poi.dailyCrystalIncome ?? 1;
        }
      }
    }

    return { goldIncome, crystalIncome };
  }

  public getBuildingCollisionSet(): Set<string> {
    return computeBuildingCollisionSet(
      this.cols,
      this.rows,
      this.tiles,
      this.pois.values(),
      { col: this.hero.col, row: this.hero.row }
    );
  }

  public getMonsterZOC(buildingBlocked?: Set<string>): MonsterZOCResult {
    const footprintSet = buildingBlocked ?? this.getBuildingCollisionSet();
    return computeMonsterZOC(
      this.cols,
      this.rows,
      this.tiles,
      this.pois.values(),
      footprintSet
    );
  }

  public getSnapshot(): OverworldSnapshot {
    const { goldIncome, crystalIncome } = this.getDailyIncome();
    const buildingBlocked = this.getBuildingCollisionSet();
    const { zocList } = this.getMonsterZOC(buildingBlocked);

    return {
      id: this.id,
      name: this.name,
      subtitle: this.subtitle,
      cols: this.cols,
      rows: this.rows,
      hexRadius: this.hexRadius,
      day: this.day,
      week: this.week,
      dailyGoldIncome: goldIncome,
      dailyCrystalIncome: crystalIncome,
      hero: this.hero.toSnapshot(),
      townName: this.townEconomy.townName,
      dwellings: this.townEconomy.getDwellings(),
      tiles: Array.from(this.tiles.values()).map((t) => ({ ...t })),
      pois: Array.from(this.pois.values()).map((p) => ({
        ...p,
        hex: { ...p.hex },
      })),
      activeEncounterId: this.activeEncounterId,
      staticMapUrl: this.staticMapUrl,
      fogOfWarEnabled: this.fogOfWarEnabled,
      exploredTiles: Array.from(this.exploredSet),
      zocTiles: zocList,
      blockedFootprintTiles: Array.from(buildingBlocked),
    };
  }

  // ============================================================================
  // HoMM2 8-Directional Pathfinding, Directional Gates, Stay-Front & Monster ZOC
  // ============================================================================

  private buildActivePOIMap(): Map<string, OverworldPOISnapshot> {
    const map = new Map<string, OverworldPOISnapshot>();
    for (const poi of this.pois.values()) {
      if (poi.type === 'enemy_army' && poi.defeated) continue;
      if (
        (poi.type === 'treasure_chest' || poi.isStayFront) &&
        (poi.visited || poi.defeated)
      ) {
        continue;
      }
      map.set(this.tileKey(poi.col, poi.row), poi);
    }
    return map;
  }

  public findOverworldPath(
    targetCol: number,
    targetRow: number
  ): {
    path: AxialCoord[];
    totalCost: number;
    reachableThisTurn: AxialCoord[];
  } {
    if (this.hero.col === targetCol && this.hero.row === targetRow) {
      return { path: [], totalCost: 0, reachableThisTurn: [] };
    }

    const targetKey = this.tileKey(targetCol, targetRow);
    const targetTile = this.tiles.get(targetKey);
    const buildingBlocked = this.getBuildingCollisionSet();
    if (
      !targetTile ||
      !targetTile.passable ||
      buildingBlocked.has(targetKey)
    ) {
      return { path: [], totalCost: 0, reachableThisTurn: [] };
    }

    const poiByCoord = this.buildActivePOIMap();
    const zoc = this.getMonsterZOC(buildingBlocked);
    const targetPoi = poiByCoord.get(targetKey);

    const blockedSet = new Set<string>(buildingBlocked);
    for (const tile of this.tiles.values()) {
      if (!tile.passable) {
        blockedSet.add(this.tileKey(tile.col, tile.row));
      }
    }

    // Block transit through undefeated monsters and uncollected Stay-Front pickups
    for (const poi of this.pois.values()) {
      const pKey = this.tileKey(poi.col, poi.row);
      if (poi.type === 'enemy_army' && !poi.defeated) {
        blockedSet.add(pKey);
      } else if (isStayFrontPOI(poi)) {
        blockedSet.add(pKey);
      }
    }

    // Monster Zone of Control pathing filter:
    // - If targeting an undefeated monster M (or a tile inside M's ZOC), allow M's ZOC tiles
    //   while still blocking other monsters' ZOCs.
    // - Otherwise (peaceful pathing), block ALL monster ZOC tiles so A* routes around them!
    const targetGuardMonster = zoc.zocByTileKey.get(targetKey);
    for (const [zKey, monstersAtKey] of zoc.zocAllMonstersByTileKey.entries()) {
      if (!targetGuardMonster) {
        blockedSet.add(zKey);
      } else {
        const sharedWithTargetMonster = monstersAtKey.some(
          (m) => m.id === targetGuardMonster.id
        );
        if (!sharedWithTargetMonster) {
          blockedSet.add(zKey);
        }
      }
    }

    const isGoalSpecialTarget = Boolean(
      targetPoi &&
        (isStayFrontPOI(targetPoi) ||
          (targetPoi.type === 'enemy_army' && !targetPoi.defeated))
    );

    const stepCtx: StepCheckContext = {
      cols: this.cols,
      rows: this.rows,
      tiles: this.tiles,
      blockedSet,
      buildingFootprintSet: buildingBlocked,
      poiByCoord,
      allowGoalKey: isGoalSpecialTarget ? targetKey : undefined,
    };

    const squareSteps = this.findSquarePathAStar(
      this.hero.col,
      this.hero.row,
      targetCol,
      targetRow,
      stepCtx
    );
    const path = squareSteps.map((s) => offsetToAxial(s.col, s.row));

    let totalCost = 0;
    let remainingMP = this.hero.movementPoints;
    const reachableThisTurn: AxialCoord[] = [];

    for (let i = 0; i < path.length; i++) {
      const stepHex = path[i];
      const { col, row } = squareSteps[i];
      const sKey = this.tileKey(col, row);
      const sPoi = poiByCoord.get(sKey);
      const isFinalSpecial =
        i === path.length - 1 &&
        Boolean(
          sPoi &&
            (isStayFrontPOI(sPoi) ||
              (sPoi.type === 'enemy_army' && !sPoi.defeated))
        );
      const stepTile = this.tiles.get(sKey);
      const stepCost = isFinalSpecial
        ? 1
        : Math.max(1, stepTile?.moveCost ?? 1);
      totalCost += stepCost;

      if (remainingMP >= stepCost || (i === 0 && remainingMP > 0)) {
        reachableThisTurn.push({ ...stepHex });
        remainingMP = Math.max(0, remainingMP - stepCost);
      } else {
        remainingMP = 0;
      }
    }

    return { path, totalCost, reachableThisTurn };
  }

  /**
   * Deterministic 8-directional Square-Grid A* using Binary Min-Heap + PassabilityEngine.
   */
  private findSquarePathAStar(
    startCol: number,
    startRow: number,
    goalCol: number,
    goalRow: number,
    stepCtx: StepCheckContext
  ): Array<{ col: number; row: number }> {
    if (startCol === goalCol && startRow === goalRow) {
      return [];
    }

    const heuristic = (c: number, r: number): number => {
      const dx = Math.abs(c - goalCol);
      const dy = Math.abs(r - goalRow);
      return Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy);
    };

    const startKey = this.tileKey(startCol, startRow);
    const goalKey = this.tileKey(goalCol, goalRow);

    const openHeap = new DeterministicMinHeap();
    openHeap.push({
      col: startCol,
      row: startRow,
      key: startKey,
      g: 0,
      f: heuristic(startCol, startRow),
    });

    const gScore = new Map<string, number>([[startKey, 0]]);
    const cameFrom = new Map<string, { col: number; row: number; key: string }>();
    const closedSet = new Set<string>();

    while (openHeap.size > 0) {
      const current = openHeap.pop()!;
      if (current.key === goalKey) {
        const result: Array<{ col: number; row: number }> = [];
        let cur: { col: number; row: number; key: string } | undefined = current;
        while (cur && cur.key !== startKey) {
          result.push({ col: cur.col, row: cur.row });
          cur = cameFrom.get(cur.key);
        }
        result.reverse();
        return result;
      }

      if (closedSet.has(current.key)) continue;
      closedSet.add(current.key);

      for (const dir of EIGHT_WAY_DELTAS) {
        const nCol = current.col + dir.dCol;
        const nRow = current.row + dir.dRow;
        if (nCol < 0 || nCol >= this.cols || nRow < 0 || nRow >= this.rows) {
          continue;
        }

        const nKey = this.tileKey(nCol, nRow);
        if (closedSet.has(nKey)) continue;

        if (!canStepBetweenTiles(current.col, current.row, nCol, nRow, stepCtx)) {
          continue;
        }

        const nTile = this.tiles.get(nKey);
        const baseStepCost =
          nKey === stepCtx.allowGoalKey
            ? 1
            : Math.max(1, nTile?.moveCost ?? 1);
        const roadBonus = !dir.diag && nTile?.terrain === 'road' ? 0.92 : 1.0;
        const stepWeight =
          baseStepCost * (dir.diag ? 1.41421356 : 1.0) * roadBonus;
        const tentativeG = current.g + stepWeight;

        const prevG = gScore.get(nKey);
        if (prevG === undefined || tentativeG < prevG - 1e-6) {
          gScore.set(nKey, tentativeG);
          cameFrom.set(nKey, {
            col: current.col,
            row: current.row,
            key: current.key,
          });
          openHeap.push({
            col: nCol,
            row: nRow,
            key: nKey,
            g: tentativeG,
            f: tentativeG + heuristic(nCol, nRow),
          });
        }
      }
    }

    return [];
  }

  public moveHeroTo(
    targetCol: number,
    targetRow: number
  ): {
    moved: boolean;
    pathTaken: AxialCoord[];
    triggeredEncounter?: OverworldPOISnapshot;
    visitedPOI?: OverworldPOISnapshot;
    reason?: string;
  } {
    if (this.hero.col === targetCol && this.hero.row === targetRow) {
      return {
        moved: false,
        pathTaken: [],
        reason: 'Hero is already on this hex',
      };
    }

    const { path } = this.findOverworldPath(targetCol, targetRow);
    if (path.length === 0) {
      return {
        moved: false,
        pathTaken: [],
        reason: 'Destination is impassable or blocked',
      };
    }

    if (this.hero.movementPoints <= 0) {
      return {
        moved: false,
        pathTaken: [],
        reason: 'No movement points remaining today — End Day to restore MP',
      };
    }

    const buildingBlocked = this.getBuildingCollisionSet();
    const zoc = this.getMonsterZOC(buildingBlocked);

    const fromHex = { ...this.hero.hex };
    const pathTaken: AxialCoord[] = [];
    let spentAnyAction = false;
    let interceptedMonster: OverworldPOISnapshot | undefined;
    let stayFrontPickupTarget: OverworldPOISnapshot | undefined;

    for (let i = 0; i < path.length; i++) {
      const stepHex = path[i];
      const { col, row } = axialToOffset(stepHex);
      const stepKey = this.tileKey(col, row);
      const stepPoi = this.findInternalPOIAt(col, row);

      // 1. Stay-Front Pickup (Treasure Chest / Campfire / Resource Pile):
      // Hero halts on the adjacent stand tile without stepping onto (col, row)!
      if (stepPoi && isStayFrontPOI(stepPoi)) {
        if (
          this.hero.movementPoints >= 1 ||
          (!spentAnyAction && this.hero.movementPoints > 0)
        ) {
          this.hero.movementPoints = Math.max(0, this.hero.movementPoints - 1);
          spentAnyAction = true;

          // If an undefeated monster guards this pickup tile, trigger combat first!
          const guardMonster = zoc.zocByTileKey.get(stepKey);
          if (guardMonster && !guardMonster.defeated) {
            interceptedMonster = this.pois.get(guardMonster.id) ?? guardMonster;
          } else {
            stayFrontPickupTarget = stepPoi;
          }
        }
        break;
      }

      // 2. Direct attack on an adjacent undefeated Monster tile:
      // Hero fights from the adjacent stand tile rather than overlapping the monster's tile.
      if (stepPoi && stepPoi.type === 'enemy_army' && !stepPoi.defeated) {
        if (
          this.hero.movementPoints >= 1 ||
          (!spentAnyAction && this.hero.movementPoints > 0)
        ) {
          this.hero.movementPoints = Math.max(0, this.hero.movementPoints - 1);
          spentAnyAction = true;
          interceptedMonster = stepPoi;
        }
        break;
      }

      // 3. Standard movement step onto (col, row)
      const tile = this.tiles.get(stepKey);
      const stepMoveCost = Math.max(1, tile?.moveCost ?? 1);

      if (
        this.hero.movementPoints >= stepMoveCost ||
        (!spentAnyAction && this.hero.movementPoints > 0)
      ) {
        this.hero.movementPoints = Math.max(
          0,
          this.hero.movementPoints - stepMoveCost
        );
        this.hero.setPosition(col, row);
        this.revealAround(col, row, HERO_SCOUT_RADIUS);
        pathTaken.push({ ...stepHex });
        spentAnyAction = true;

        // 4. Monster Zone of Control Interception:
        // Stepping onto ANY tile protected by an undefeated monster immediately halts the Hero and triggers combat!
        const zocGuard = zoc.zocByTileKey.get(stepKey);
        if (zocGuard && !zocGuard.defeated) {
          interceptedMonster = this.pois.get(zocGuard.id) ?? zocGuard;
          break;
        }
      } else {
        break;
      }
    }

    if (!spentAnyAction) {
      return {
        moved: false,
        pathTaken: [],
        reason: 'Insufficient movement points',
      };
    }

    if (pathTaken.length > 0) {
      this.eventBus.emit('HERO_MOVED_OVERWORLD', {
        fromHex,
        toHex: { ...this.hero.hex },
        path: pathTaken.map((h) => ({ ...h })),
        remainingMP: this.hero.movementPoints,
      });
    }

    let triggeredEncounter: OverworldPOISnapshot | undefined;
    let visitedPOI: OverworldPOISnapshot | undefined;

    if (interceptedMonster) {
      const resolution = this.resolvePOIInteraction(interceptedMonster);
      triggeredEncounter = resolution.triggeredEncounter;
      visitedPOI = resolution.visitedPOI;
    } else if (stayFrontPickupTarget) {
      const resolution = this.resolvePOIInteraction(stayFrontPickupTarget);
      triggeredEncounter = resolution.triggeredEncounter;
      visitedPOI = resolution.visitedPOI;
    } else {
      const poi = this.findInternalPOIAt(this.hero.col, this.hero.row);
      if (poi) {
        const resolution = this.resolvePOIInteraction(poi);
        triggeredEncounter = resolution.triggeredEncounter;
        visitedPOI = resolution.visitedPOI;
      }
    }

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });

    return {
      moved: true,
      pathTaken,
      triggeredEncounter,
      visitedPOI,
    };
  }

  private findInternalPOIAt(
    col: number,
    row: number
  ): OverworldPOISnapshot | undefined {
    for (const poi of this.pois.values()) {
      if (poi.col === col && poi.row === row) {
        return poi;
      }
    }
    return undefined;
  }

  private resolvePOIInteraction(poi: OverworldPOISnapshot): {
    triggeredEncounter?: OverworldPOISnapshot;
    visitedPOI?: OverworldPOISnapshot;
  } {
    switch (poi.type) {
      case 'town': {
        poi.visited = true;
        poi.owner = 'player';
        this.revealAround(poi.col, poi.row, TOWN_SCOUT_RADIUS);
        const snap = { ...poi, hex: { ...poi.hex } };
        this.eventBus.emit('OVERWORLD_POI_VISITED', {
          poi: snap,
          message: `${this.hero.name} entered ${poi.name}.`,
        });
        return { visitedPOI: snap };
      }

      case 'mine_gold': {
        const firstCapture = poi.owner !== 'player';
        poi.owner = 'player';
        poi.visited = true;
        const captureBonus = firstCapture ? 250 : 0;
        if (captureBonus > 0) {
          this.hero.addResources(captureBonus, 0);
        }
        const snap = { ...poi, hex: { ...poi.hex } };
        this.eventBus.emit('OVERWORLD_POI_VISITED', {
          poi: snap,
          message: firstCapture
            ? `Flagged ${poi.name}! +${captureBonus} Gold capture bonus & +${poi.dailyGoldIncome ?? 250} Gold/day.`
            : `Inspected ${poi.name}.`,
          rewardGold: captureBonus > 0 ? captureBonus : undefined,
        });
        return { visitedPOI: snap };
      }

      case 'mine_crystal': {
        const firstCapture = poi.owner !== 'player';
        poi.owner = 'player';
        poi.visited = true;
        const captureBonus = firstCapture ? 2 : 0;
        if (captureBonus > 0) {
          this.hero.addResources(0, captureBonus);
        }
        const snap = { ...poi, hex: { ...poi.hex } };
        this.eventBus.emit('OVERWORLD_POI_VISITED', {
          poi: snap,
          message: firstCapture
            ? `Flagged ${poi.name}! +${captureBonus} Crystals capture bonus & +${poi.dailyCrystalIncome ?? 1} Crystal/day.`
            : `Inspected ${poi.name}.`,
          rewardCrystals: captureBonus > 0 ? captureBonus : undefined,
        });
        return { visitedPOI: snap };
      }

      case 'treasure_chest': {
        if (!poi.visited && !poi.defeated) {
          poi.visited = true;
          poi.defeated = true;
          poi.owner = 'player';
          const goldReward = poi.chestGoldReward ?? 600;
          const xpReward = poi.chestXpReward ?? 60;
          this.hero.addResources(goldReward, 0);
          this.hero.gainXp(xpReward);

          const snap = { ...poi, hex: { ...poi.hex } };
          this.eventBus.emit('OVERWORLD_POI_VISITED', {
            poi: snap,
            message: `Opened ${poi.name}! Claimed +${goldReward} Gold and +${xpReward} XP.`,
            rewardGold: goldReward,
          });
          return { visitedPOI: snap };
        }
        return {};
      }

      case 'dwelling': {
        poi.owner = 'player';
        const firstVisit = !poi.visited;
        poi.visited = true;
        const unitDefId = poi.dwellingUnitDefId ?? 'sylvan_marksman';
        const freeRecruits = firstVisit ? (poi.dwellingFreeRecruits ?? 3) : 0;
        const bonusGrowth = firstVisit ? (poi.dwellingBonusGrowth ?? 3) : 0;

        if (firstVisit) {
          if (freeRecruits > 0) {
            this.hero.addOrMergeTroopStack(unitDefId, freeRecruits);
          }
          if (bonusGrowth > 0) {
            this.townEconomy.addDwellingBonusGrowth(unitDefId, bonusGrowth);
          }
        }

        const snap = { ...poi, hex: { ...poi.hex } };
        this.eventBus.emit('OVERWORLD_POI_VISITED', {
          poi: snap,
          message: firstVisit
            ? `Claimed ${poi.name}! +${freeRecruits} ${unitDefId} joined your army & +${bonusGrowth} weekly town growth!`
            : `Visited ${poi.name}.`,
          recruitedUnitDefId: firstVisit ? unitDefId : undefined,
          recruitedCount: firstVisit ? freeRecruits : undefined,
        });
        return { visitedPOI: snap };
      }

      case 'shrine_artifact': {
        const firstVisit = !poi.visited;
        poi.visited = true;
        poi.owner = 'player';

        // Redwood Observatory / Watchtower scouting reveal
        if (
          poi.spriteVariant === 'observatory' ||
          poi.scoutRadius !== undefined ||
          poi.icon === '🔭'
        ) {
          this.revealAround(
            poi.col,
            poi.row,
            poi.scoutRadius ?? DEFAULT_OBSERVATORY_RADIUS
          );
        }

        const artifactId = poi.artifactId ?? 'soul_harvester';
        if (firstVisit && artifactId) {
          this.hero.discoverArtifact(artifactId);
        }

        const snap = { ...poi, hex: { ...poi.hex } };
        this.eventBus.emit('OVERWORLD_POI_VISITED', {
          poi: snap,
          message: firstVisit
            ? `Unlocked Ancient Relic at ${poi.name}: ${artifactId}!`
            : `Visited ${poi.name}.`,
          rewardArtifactId: firstVisit ? artifactId : undefined,
        });
        return { visitedPOI: snap };
      }

      case 'enemy_army': {
        if (!poi.defeated) {
          this.activeEncounterId = poi.id;
          const snap = { ...poi, hex: { ...poi.hex } };
          this.eventBus.emit('OVERWORLD_ENCOUNTER_TRIGGERED', {
            poi: snap,
          });
          this.eventBus.emit('GAME_MODE_CHANGED', {
            mode: 'ARENA',
            activeEncounterId: poi.id,
          });
          return { triggeredEncounter: snap };
        }
        return {};
      }
    }
  }

  public buildTownDwelling(dwellingId: string): {
    success: boolean;
    reason?: string;
  } {
    const result = this.townEconomy.buildDwelling(dwellingId, this.hero);
    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
    return result;
  }

  public recruitFromTown(
    dwellingId: string,
    count: number
  ): {
    success: boolean;
    recruited: number;
    reason?: string;
  } {
    const result = this.townEconomy.recruitUnits(dwellingId, count, this.hero);
    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
    return result;
  }

  public endDayTurn(): {
    day: number;
    week: number;
    isNewWeek: boolean;
    goldIncome: number;
    crystalIncome: number;
  } {
    this.day += 1;
    let isNewWeek = false;
    if ((this.day - 1) % 7 === 0) {
      this.week += 1;
      isNewWeek = true;
      this.townEconomy.triggerWeeklyGrowth();
    }

    const { goldIncome, crystalIncome } = this.getDailyIncome();
    this.hero.addResources(goldIncome, crystalIncome);
    this.hero.movementPoints = this.hero.maxMovementPoints;

    const message = isNewWeek
      ? `Week ${this.week}, Day ${this.day} dawns! New troop reinforcements have arrived at ${this.townEconomy.townName}. (+${goldIncome} Gold, +${crystalIncome} Crystals)`
      : `Day ${this.day} (Week ${this.week}) dawns. (+${goldIncome} Gold, +${crystalIncome} Crystals)`;

    this.eventBus.emit('OVERWORLD_DAY_ADVANCED', {
      day: this.day,
      week: this.week,
      isNewWeek,
      goldIncome,
      crystalIncome,
      message,
    });

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });

    return {
      day: this.day,
      week: this.week,
      isNewWeek,
      goldIncome,
      crystalIncome,
    };
  }

  public resolveActiveEncounter(
    winner: TeamId | 'draw',
    survivingPlayerUnits: UnitSnapshot[]
  ): {
    victory: boolean;
    goldEarned: number;
    crystalsEarned: number;
    xpEarned: number;
    artifactEarned: string | null;
  } {
    this.hero.syncFromArenaPlacements(survivingPlayerUnits);

    if (winner === 'player' && this.activeEncounterId) {
      const poi = this.pois.get(this.activeEncounterId);
      let goldEarned = 0;
      let crystalsEarned = 0;
      let xpEarned = 0;
      let artifactEarned: string | null = null;

      if (poi) {
        poi.defeated = true;
        poi.visited = true;
        poi.owner = 'player';

        goldEarned = poi.victoryGoldReward ?? 500;
        crystalsEarned = poi.victoryCrystalsReward ?? 1;
        xpEarned = poi.victoryXpReward ?? 100;

        this.hero.addResources(goldEarned, crystalsEarned);
        this.hero.gainXp(xpEarned);

        if (poi.victoryArtifactId) {
          this.hero.discoverArtifact(poi.victoryArtifactId);
          artifactEarned = poi.victoryArtifactId;
        }

        const snap = { ...poi, hex: { ...poi.hex } };
        this.eventBus.emit('OVERWORLD_POI_VISITED', {
          poi: snap,
          message: `Victory over ${poi.name}! Earned +${goldEarned} Gold, +${crystalsEarned} Crystals, +${xpEarned} XP.`,
          rewardGold: goldEarned,
          rewardCrystals: crystalsEarned,
          rewardArtifactId: artifactEarned ?? undefined,
        });
      }

      this.activeEncounterId = null;
      this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
        snapshot: this.getSnapshot(),
      });
      this.eventBus.emit('GAME_MODE_CHANGED', {
        mode: 'OVERWORLD',
        activeEncounterId: null,
      });

      return {
        victory: true,
        goldEarned,
        crystalsEarned,
        xpEarned,
        artifactEarned,
      };
    }

    // Defeat or retreat: return Hero to Haven Citadel with fallback guard stack
    this.activeEncounterId = null;
    this.hero.setPosition(this.citadelCoords.col, this.citadelCoords.row);
    this.revealAround(
      this.citadelCoords.col,
      this.citadelCoords.row,
      HERO_SCOUT_RADIUS
    );

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
    this.eventBus.emit('GAME_MODE_CHANGED', {
      mode: 'OVERWORLD',
      activeEncounterId: null,
    });

    return {
      victory: false,
      goldEarned: 0,
      crystalsEarned: 0,
      xpEarned: 0,
      artifactEarned: null,
    };
  }

  // ============================================================================
  // HoMM2 In-Game Map Editor (Brushes, Undo/Redo, Custom POI Inspector) & RMG API
  // ============================================================================

  private pushUndoSnapshot(): void {
    if (this.undoStack.length >= MAX_EDITOR_HISTORY) {
      this.undoStack.shift();
    }
    this.undoStack.push(this.exportOverworldDefinition());
    this.redoStack = [];
  }

  public canUndoEditor(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedoEditor(): boolean {
    return this.redoStack.length > 0;
  }

  public undoEditorAction(): boolean {
    if (this.undoStack.length === 0) return false;
    if (this.redoStack.length >= MAX_EDITOR_HISTORY) {
      this.redoStack.shift();
    }
    this.redoStack.push(this.exportOverworldDefinition());
    const prevDef = this.undoStack.pop()!;
    this.applyOverworldDefinition(prevDef);
    return true;
  }

  public redoEditorAction(): boolean {
    if (this.redoStack.length === 0) return false;
    if (this.undoStack.length >= MAX_EDITOR_HISTORY) {
      this.undoStack.shift();
    }
    this.undoStack.push(this.exportOverworldDefinition());
    const nextDef = this.redoStack.pop()!;
    this.applyOverworldDefinition(nextDef);
    return true;
  }

  public paintTerrainBrush(
    centerCol: number,
    centerRow: number,
    terrain: OverworldTerrainType,
    brushSize: 1 | 2 | 3 = 1
  ): void {
    const coords: Array<{ col: number; row: number }> = [];
    if (brushSize === 1) {
      coords.push({ col: centerCol, row: centerRow });
    } else if (brushSize === 2) {
      for (let dr = 0; dr <= 1; dr++) {
        for (let dc = 0; dc <= 1; dc++) {
          coords.push({ col: centerCol + dc, row: centerRow + dr });
        }
      }
    } else {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          coords.push({ col: centerCol + dc, row: centerRow + dr });
        }
      }
    }

    const validCoords = coords.filter(
      ({ col, row }) =>
        col >= 0 && col < this.cols && row >= 0 && row < this.rows
    );
    if (validCoords.length === 0) return;

    this.pushUndoSnapshot();

    const { passable, moveCost } = getTerrainMoveProperties(terrain);
    for (const { col, row } of validCoords) {
      this.tiles.set(this.tileKey(col, row), {
        col,
        row,
        terrain,
        moveCost,
        passable,
      });
    }

    if (!this.staticMapUrl) {
      computeAutoTileIndices(
        this.cols,
        this.rows,
        this.tiles,
        this.pois.values()
      );
    } else {
      const tempTiles = new Map<string, OverworldTileConfig>();
      for (const [k, v] of this.tiles.entries()) {
        tempTiles.set(k, { ...v });
      }
      computeAutoTileIndices(
        this.cols,
        this.rows,
        tempTiles,
        this.pois.values()
      );
      for (const { col, row } of validCoords) {
        const k = this.tileKey(col, row);
        const computed = tempTiles.get(k);
        if (computed) {
          this.tiles.set(k, computed);
        }
      }
    }

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

  public paintTileTerrain(
    col: number,
    row: number,
    terrain: OverworldTerrainType
  ): void {
    this.paintTerrainBrush(col, row, terrain, 1);
  }

  public placeOrReplacePOI(poiConfig: OverworldPOIConfig): void {
    const { col, row } = poiConfig;
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;

    this.pushUndoSnapshot();

    for (const [id, existing] of Array.from(this.pois.entries())) {
      if (existing.col === col && existing.row === row) {
        this.pois.delete(id);
      }
    }

    const currentTile = this.tiles.get(this.tileKey(col, row));
    if (!currentTile || !currentTile.passable) {
      this.tiles.set(this.tileKey(col, row), {
        col,
        row,
        terrain: poiConfig.type === 'town' ? 'citadel' : 'road',
        moveCost: 1,
        passable: true,
      });
    } else if (poiConfig.type === 'town') {
      this.tiles.set(this.tileKey(col, row), {
        ...currentTile,
        terrain: 'citadel',
        moveCost: 1,
        passable: true,
      });
      this.citadelCoords = { col, row };
    }

    const owner =
      poiConfig.type === 'town'
        ? 'player'
        : poiConfig.type === 'enemy_army'
          ? 'enemy'
          : 'neutral';

    this.pois.set(poiConfig.id, {
      ...poiConfig,
      enemyStacks: poiConfig.enemyStacks
        ? poiConfig.enemyStacks.map((s) => ({
            ...s,
            artifacts: s.artifacts ? [...s.artifacts] : undefined,
          }))
        : undefined,
      hex: offsetToAxial(col, row),
      owner,
      visited: poiConfig.type === 'town',
      defeated: false,
    });

    if (poiConfig.type === 'town') {
      this.citadelCoords = { col, row };
      this.revealAround(col, row, TOWN_SCOUT_RADIUS);
    }

    if (!this.staticMapUrl) {
      computeAutoTileIndices(
        this.cols,
        this.rows,
        this.tiles,
        this.pois.values()
      );
    }

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

  public updatePOI(poiId: string, patch: Partial<OverworldPOIConfig>): boolean {
    const existing = this.pois.get(poiId);
    if (!existing) return false;

    this.pushUndoSnapshot();

    const nextCol =
      patch.col !== undefined
        ? Math.max(0, Math.min(this.cols - 1, patch.col))
        : existing.col;
    const nextRow =
      patch.row !== undefined
        ? Math.max(0, Math.min(this.rows - 1, patch.row))
        : existing.row;
    const nextType = patch.type ?? existing.type;

    const updated: OverworldPOISnapshot = {
      ...existing,
      ...patch,
      id: existing.id,
      type: nextType,
      col: nextCol,
      row: nextRow,
      hex: offsetToAxial(nextCol, nextRow),
      enemyStacks: patch.enemyStacks
        ? patch.enemyStacks.map((s) => ({
            ...s,
            artifacts: s.artifacts ? [...s.artifacts] : undefined,
          }))
        : existing.enemyStacks,
    };

    if (nextType === 'town') {
      this.citadelCoords = { col: nextCol, row: nextRow };
    }

    this.pois.set(existing.id, updated);

    if (!this.staticMapUrl) {
      computeAutoTileIndices(
        this.cols,
        this.rows,
        this.tiles,
        this.pois.values()
      );
    }

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
    return true;
  }

  public removePOIAt(col: number, row: number): boolean {
    let targetId: string | undefined;
    for (const [id, existing] of this.pois.entries()) {
      if (existing.col === col && existing.row === row) {
        targetId = id;
        break;
      }
    }
    if (!targetId) {
      const footprintMatch = this.getPOIAtFootprint(col, row);
      if (footprintMatch) {
        targetId = footprintMatch.id;
      }
    }

    if (!targetId) return false;

    this.pushUndoSnapshot();
    this.pois.delete(targetId);

    if (!this.staticMapUrl) {
      computeAutoTileIndices(
        this.cols,
        this.rows,
        this.tiles,
        this.pois.values()
      );
    }

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
    return true;
  }

  public setHeroPositionEditor(col: number, row: number): void {
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;
    this.pushUndoSnapshot();

    const t = this.tiles.get(this.tileKey(col, row));
    if (!t || !t.passable) {
      this.tiles.set(this.tileKey(col, row), {
        col,
        row,
        terrain: 'road',
        moveCost: 1,
        passable: true,
      });
    }
    this.hero.setPosition(col, row);
    this.revealAround(col, row, HERO_SCOUT_RADIUS);
    if (!this.staticMapUrl) {
      computeAutoTileIndices(
        this.cols,
        this.rows,
        this.tiles,
        this.pois.values()
      );
    }
    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

  public generateRandomMap(
    seed: number,
    template: MapTemplateId = 'valley',
    cols = 12,
    rows = 10,
    extraOptions?: {
      monsterStrength?: RandomMapOptions['monsterStrength'];
      resourceDensity?: RandomMapOptions['resourceDensity'];
    }
  ): OverworldDefinition {
    const baseDef = this.exportOverworldDefinition();
    const generated = generateProceduralOverworld({
      seed,
      cols,
      rows,
      template,
      baseDefinition: baseDef,
      monsterStrength: extraOptions?.monsterStrength,
      resourceDensity: extraOptions?.resourceDensity,
    });
    this.loadOverworld(generated);
    return generated;
  }

  public exportOverworldDefinition(): OverworldDefinition {
    const heroSnap = this.hero.toSnapshot();
    const dwellings = this.townEconomy.getDwellings();
    return {
      id: this.id,
      name: this.name,
      subtitle: this.subtitle,
      cols: this.cols,
      rows: this.rows,
      hexRadius: this.hexRadius,
      staticMapUrl: this.staticMapUrl,
      fogOfWarEnabled: this.fogOfWarEnabled,
      startingHero: {
        id: heroSnap.id,
        name: heroSnap.name,
        title: heroSnap.title,
        col: heroSnap.col,
        row: heroSnap.row,
        maxMovementPoints: heroSnap.maxMovementPoints,
        startingGold: heroSnap.gold,
        startingCrystals: heroSnap.crystals,
        glbUrl: heroSnap.glbUrl,
        initialArmy: heroSnap.army.map((s) => ({
          ...s,
          equippedArtifactIds: [...s.equippedArtifactIds],
        })),
        initialArtifacts: [...heroSnap.discoveredArtifactIds],
      },
      town: {
        id: 'town_haven',
        name: this.townEconomy.townName,
        baseDailyGold: this.townEconomy.baseDailyGold,
        dwellings: dwellings.map((d) => ({
          id: d.id,
          name: d.name,
          unitDefId: d.unitDefId,
          tier: d.tier,
          builtByDefault: d.isBuilt,
          buildCostGold: d.buildCostGold,
          buildCostCrystals: d.buildCostCrystals,
          recruitCostGoldPerUnit: d.recruitCostGoldPerUnit,
          recruitCostCrystalsPerUnit: d.recruitCostCrystalsPerUnit,
          weeklyGrowth: d.weeklyGrowth,
          initialAvailable: d.availableCount,
          description: d.description,
        })),
      },
      tiles: Array.from(this.tiles.values()).map((t) => ({ ...t })),
      pois: Array.from(this.pois.values()).map((p) => {
        const { hex: _h, owner: _o, visited: _v, defeated: _d, ...cfg } = p;
        return {
          ...cfg,
          enemyStacks: cfg.enemyStacks
            ? cfg.enemyStacks.map((s) => ({
                ...s,
                artifacts: s.artifacts ? [...s.artifacts] : undefined,
              }))
            : undefined,
        };
      }),
    };
  }
}
