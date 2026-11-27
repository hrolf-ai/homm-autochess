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
import {
  axialToOffset,
  offsetToAxial,
} from '../math/HexMath';
import { HeroState } from './HeroState';
import {
  computeBuildingCollisionSet,
  generateProceduralOverworld,
  MapTemplateId,
} from './MapGenerator';
import { TownEconomyManager } from './TownEconomyManager';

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

  private tiles: Map<string, OverworldTileConfig> = new Map();
  private pois: Map<string, OverworldPOISnapshot> = new Map();

  public day: number = 1;
  public week: number = 1;
  public activeEncounterId: string | null = null;
  private citadelCoords: { col: number; row: number } = { col: 1, row: 1 };

  constructor(eventBus: EventBus) {
    this.eventBus = eventBus;
    this.hero = new HeroState();
    this.townEconomy = new TownEconomyManager();
  }

  private tileKey(col: number, row: number): string {
    return `${col},${row}`;
  }

  public loadOverworld(def: OverworldDefinition): void {
    this.id = def.id;
    this.name = def.name;
    this.subtitle = def.subtitle;
    this.cols = def.cols;
    this.rows = def.rows;
    this.hexRadius = def.hexRadius;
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

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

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

  public getSnapshot(): OverworldSnapshot {
    const { goldIncome, crystalIncome } = this.getDailyIncome();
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
    };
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

  public findOverworldPath(
    targetCol: number,
    targetRow: number
  ): {
    path: AxialCoord[];
    totalCost: number;
    reachableThisTurn: AxialCoord[];
  } {
    const targetTile = this.tiles.get(this.tileKey(targetCol, targetRow));
    const buildingBlocked = this.getBuildingCollisionSet();
    if (
      !targetTile ||
      !targetTile.passable ||
      buildingBlocked.has(this.tileKey(targetCol, targetRow))
    ) {
      return { path: [], totalCost: 0, reachableThisTurn: [] };
    }

    const blockedSet = new Set<string>(buildingBlocked);
    for (const tile of this.tiles.values()) {
      if (!tile.passable) {
        blockedSet.add(this.tileKey(tile.col, tile.row));
      }
    }

    for (const poi of this.pois.values()) {
      if (
        poi.type === 'enemy_army' &&
        !poi.defeated &&
        (poi.col !== targetCol || poi.row !== targetRow)
      ) {
        blockedSet.add(this.tileKey(poi.col, poi.row));
      }
    }

    const squareSteps = this.findSquarePathAStar(
      this.hero.col,
      this.hero.row,
      targetCol,
      targetRow,
      blockedSet
    );
    const path = squareSteps.map((s) => offsetToAxial(s.col, s.row));

    let totalCost = 0;
    let remainingMP = this.hero.movementPoints;
    const reachableThisTurn: AxialCoord[] = [];

    for (let i = 0; i < path.length; i++) {
      const stepHex = path[i];
      const { col, row } = squareSteps[i];
      const stepTile = this.tiles.get(this.tileKey(col, row));
      const stepCost = Math.max(1, stepTile?.moveCost ?? 1);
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
   * Deterministic 8-directional Square-Grid A* (HoMM2 Adventure Map movement).
   * Supports N, E, S, W orthogonal steps and NE, SE, SW, NW diagonal steps,
   * with a √2 search penalty on diagonals so straight roads/paths are preferred.
   */
  private findSquarePathAStar(
    startCol: number,
    startRow: number,
    goalCol: number,
    goalRow: number,
    blockedSet: Set<string>
  ): Array<{ col: number; row: number }> {
    if (startCol === goalCol && startRow === goalRow) {
      return [];
    }

    const dirs = [
      { dCol: 0, dRow: -1, diag: false }, // N
      { dCol: 1, dRow: 0, diag: false },  // E
      { dCol: 0, dRow: 1, diag: false },  // S
      { dCol: -1, dRow: 0, diag: false }, // W
      { dCol: 1, dRow: -1, diag: true },  // NE
      { dCol: 1, dRow: 1, diag: true },   // SE
      { dCol: -1, dRow: 1, diag: true },  // SW
      { dCol: -1, dRow: -1, diag: true }, // NW
    ];

    const heuristic = (c: number, r: number): number => {
      const dx = Math.abs(c - goalCol);
      const dy = Math.abs(r - goalRow);
      return Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy);
    };

    const startKey = this.tileKey(startCol, startRow);
    const goalKey = this.tileKey(goalCol, goalRow);

    const openList: Array<{
      col: number;
      row: number;
      key: string;
      g: number;
      f: number;
    }> = [
      {
        col: startCol,
        row: startRow,
        key: startKey,
        g: 0,
        f: heuristic(startCol, startRow),
      },
    ];

    const gScore = new Map<string, number>([[startKey, 0]]);
    const cameFrom = new Map<string, { col: number; row: number; key: string }>();
    const closedSet = new Set<string>();

    while (openList.length > 0) {
      openList.sort((a, b) => {
        if (Math.abs(a.f - b.f) > 1e-6) return a.f - b.f;
        if (Math.abs(a.g - b.g) > 1e-6) return a.g - b.g;
        if (a.row !== b.row) return a.row - b.row;
        return a.col - b.col;
      });

      const current = openList.shift()!;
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

      for (const dir of dirs) {
        const nCol = current.col + dir.dCol;
        const nRow = current.row + dir.dRow;
        if (nCol < 0 || nCol >= this.cols || nRow < 0 || nRow >= this.rows) {
          continue;
        }

        const nKey = this.tileKey(nCol, nRow);
        if (closedSet.has(nKey) || blockedSet.has(nKey)) {
          continue;
        }

        // Prevent diagonal corner-cutting between two orthogonally adjacent blocked tiles
        if (dir.diag) {
          const adj1Blocked = blockedSet.has(
            this.tileKey(current.col + dir.dCol, current.row)
          );
          const adj2Blocked = blockedSet.has(
            this.tileKey(current.col, current.row + dir.dRow)
          );
          if (adj1Blocked && adj2Blocked) {
            continue;
          }
        }

        const nTile = this.tiles.get(nKey);
        const baseStepCost = Math.max(1, nTile?.moveCost ?? 1);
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
          const f = tentativeG + heuristic(nCol, nRow);
          const existing = openList.find((item) => item.key === nKey);
          if (existing) {
            existing.g = tentativeG;
            existing.f = f;
          } else {
            openList.push({ col: nCol, row: nRow, key: nKey, g: tentativeG, f });
          }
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

    const fromHex = { ...this.hero.hex };
    const pathTaken: AxialCoord[] = [];

    for (let i = 0; i < path.length; i++) {
      const stepHex = path[i];
      const { col, row } = axialToOffset(stepHex);
      const tile = this.tiles.get(this.tileKey(col, row));
      const stepMoveCost = Math.max(1, tile?.moveCost ?? 1);

      if (
        this.hero.movementPoints >= stepMoveCost ||
        (pathTaken.length === 0 && this.hero.movementPoints > 0)
      ) {
        this.hero.movementPoints = Math.max(
          0,
          this.hero.movementPoints - stepMoveCost
        );
        this.hero.setPosition(col, row);
        pathTaken.push({ ...stepHex });
      } else {
        break;
      }
    }

    if (pathTaken.length === 0) {
      return {
        moved: false,
        pathTaken: [],
        reason: 'Insufficient movement points',
      };
    }

    this.eventBus.emit('HERO_MOVED_OVERWORLD', {
      fromHex,
      toHex: { ...this.hero.hex },
      path: pathTaken.map((h) => ({ ...h })),
      remainingMP: this.hero.movementPoints,
    });

    let triggeredEncounter: OverworldPOISnapshot | undefined;
    let visitedPOI: OverworldPOISnapshot | undefined;

    const poi = this.findInternalPOIAt(this.hero.col, this.hero.row);
    if (poi) {
      const resolution = this.resolvePOIInteraction(poi);
      triggeredEncounter = resolution.triggeredEncounter;
      visitedPOI = resolution.visitedPOI;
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
  // HoMM2 In-Game Map Editor & Procedural Random Map Generator API
  // ============================================================================

  public paintTileTerrain(
    col: number,
    row: number,
    terrain: OverworldTerrainType
  ): void {
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;
    const passable = terrain !== 'mountain' && terrain !== 'water';
    const moveCost =
      terrain === 'forest'
        ? 2
        : terrain === 'mountain' || terrain === 'water'
          ? 99
          : 1;
    this.tiles.set(this.tileKey(col, row), {
      col,
      row,
      terrain,
      moveCost,
      passable,
    });
    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

  public placeOrReplacePOI(poiConfig: OverworldPOIConfig): void {
    const { col, row } = poiConfig;
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;

    // Remove any existing POI at this coordinate
    for (const [id, existing] of Array.from(this.pois.entries())) {
      if (existing.col === col && existing.row === row) {
        this.pois.delete(id);
      }
    }

    // Ensure the entrance tile is passable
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
      hex: offsetToAxial(col, row),
      owner,
      visited: poiConfig.type === 'town',
      defeated: false,
    });

    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

  public removePOIAt(col: number, row: number): boolean {
    let removed = false;
    for (const [id, existing] of Array.from(this.pois.entries())) {
      if (existing.col === col && existing.row === row) {
        this.pois.delete(id);
        removed = true;
      }
    }
    if (removed) {
      this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
        snapshot: this.getSnapshot(),
      });
    }
    return removed;
  }

  public setHeroPositionEditor(col: number, row: number): void {
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return;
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
    this.eventBus.emit('OVERWORLD_STATE_CHANGED', {
      snapshot: this.getSnapshot(),
    });
  }

  public generateRandomMap(
    seed: number,
    template: MapTemplateId = 'valley',
    cols = 12,
    rows = 10
  ): OverworldDefinition {
    const baseDef = this.exportOverworldDefinition();
    const generated = generateProceduralOverworld({
      seed,
      cols,
      rows,
      template,
      baseDefinition: baseDef,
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
        return cfg;
      }),
    };
  }
}
