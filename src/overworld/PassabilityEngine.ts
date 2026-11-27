import {
  MonsterZOCTile,
  OverworldPOIConfig,
  OverworldPOISnapshot,
  OverworldTileConfig,
} from '../types/contracts';

// ============================================================================
// HoMM2 8-Bit Compass Bitmasks (modeled on ihhub/fheroes2 direction.h)
// ============================================================================
export const DIR_N = 0x01;
export const DIR_NE = 0x02;
export const DIR_E = 0x04;
export const DIR_SE = 0x08;
export const DIR_S = 0x10;
export const DIR_SW = 0x20;
export const DIR_W = 0x40;
export const DIR_NW = 0x80;

export const DIRECTION_ALL = 0xff;

/**
 * fheroes2 DIRECTION_CENTER_ROW | DIRECTION_BOTTOM_ROW (0x7C):
 * Allows E, SE, S, SW, W while blocking N, NE, NW through northern building roofs.
 */
export const DIRECTION_BOTTOM_GATE =
  DIR_E | DIR_SE | DIR_S | DIR_SW | DIR_W;

export const EIGHT_WAY_DELTAS: ReadonlyArray<{
  dCol: number;
  dRow: number;
  diag: boolean;
  dir: number;
}> = [
  { dCol: 0, dRow: -1, diag: false, dir: DIR_N },
  { dCol: 1, dRow: 0, diag: false, dir: DIR_E },
  { dCol: 0, dRow: 1, diag: false, dir: DIR_S },
  { dCol: -1, dRow: 0, diag: false, dir: DIR_W },
  { dCol: 1, dRow: -1, diag: true, dir: DIR_NE },
  { dCol: 1, dRow: 1, diag: true, dir: DIR_SE },
  { dCol: -1, dRow: 1, diag: true, dir: DIR_SW },
  { dCol: -1, dRow: -1, diag: true, dir: DIR_NW },
];

/**
 * Computes the 8-bit HoMM2 compass bitmask from (fromCol, fromRow) to an adjacent (toCol, toRow).
 */
export function getCompassDir(
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number
): number {
  const dc = Math.sign(toCol - fromCol);
  const dr = Math.sign(toRow - fromRow);
  if (dc === 0 && dr < 0) return DIR_N;
  if (dc > 0 && dr < 0) return DIR_NE;
  if (dc > 0 && dr === 0) return DIR_E;
  if (dc > 0 && dr > 0) return DIR_SE;
  if (dc === 0 && dr > 0) return DIR_S;
  if (dc < 0 && dr > 0) return DIR_SW;
  if (dc < 0 && dr === 0) return DIR_W;
  if (dc < 0 && dr < 0) return DIR_NW;
  return 0;
}

/**
 * Returns the 180-degree opposite 8-bit compass direction bitmask.
 */
export function getOppositeDir(dir: number): number {
  switch (dir) {
    case DIR_N:
      return DIR_S;
    case DIR_NE:
      return DIR_SW;
    case DIR_E:
      return DIR_W;
    case DIR_SE:
      return DIR_NW;
    case DIR_S:
      return DIR_N;
    case DIR_SW:
      return DIR_NE;
    case DIR_W:
      return DIR_E;
    case DIR_NW:
      return DIR_SE;
    default:
      return 0;
  }
}

/**
 * Returns true if the POI is a tall roofed HoMM2 Action Object whose northern roof
 * blocks N / NE / NW entry and exit (fheroes2 DIRECTION_CENTER_ROW | DIRECTION_BOTTOM_ROW).
 * Flat 2x1 stone shrines (unless spriteVariant === 'observatory') remain accessible from N.
 */
export function isTallRoofedActionPOI(
  poi: Pick<OverworldPOIConfig | OverworldPOISnapshot, 'type' | 'spriteVariant'>
): boolean {
  if (
    poi.spriteVariant === 'windmill' ||
    poi.spriteVariant === 'observatory'
  ) {
    return true;
  }
  return (
    poi.type === 'town' ||
    poi.type === 'mine_gold' ||
    poi.type === 'mine_crystal' ||
    poi.type === 'dwelling'
  );
}

/**
 * Returns the directional passability bitmask for an Overworld POI's action tile.
 */
export function getPOIGateMask(
  poi: Pick<OverworldPOIConfig | OverworldPOISnapshot, 'type' | 'spriteVariant'>
): number {
  return isTallRoofedActionPOI(poi) ? DIRECTION_BOTTOM_GATE : DIRECTION_ALL;
}

/**
 * Returns true if the POI is an uncollected Stay-Front pickup (HoMM2 MP2::isPickupObject /
 * MP2::isNeedStayFront), such as a Treasure Chest, Campfire, or Resource Pile.
 * Heroes collect Stay-Front pickups from an adjacent tile without stepping onto the item's tile.
 */
export function isStayFrontPOI(
  poi: Pick<
    OverworldPOIConfig | OverworldPOISnapshot,
    'type' | 'isStayFront'
  > & {
    visited?: boolean;
    defeated?: boolean;
  }
): boolean {
  if (poi.visited || poi.defeated) {
    return false;
  }
  if (poi.isStayFront !== undefined) {
    return poi.isStayFront;
  }
  return poi.type === 'treasure_chest';
}

export interface StepCheckContext {
  cols: number;
  rows: number;
  tiles: Map<string, OverworldTileConfig>;
  blockedSet: Set<string>;
  buildingFootprintSet: Set<string>;
  poiByCoord: Map<string, OverworldPOIConfig | OverworldPOISnapshot>;
  /**
   * Optional goal tile key ("col,row") allowed as the final interaction target
   * even if present in blockedSet (e.g. targeting a Stay-Front pickup or Monster).
   */
  allowGoalKey?: string;
}

/**
 * Pure HoMM2 Square-Grid directional transition validator modeled on fheroes2
 * Maps::Tiles::isValidDirection (maps_tiles.cpp).
 * Enforces:
 * 1. Bounds, tile passability, and blockedSet membership.
 * 2. Explicit tile passabilityMask bitmasks (if present).
 * 3. Directional Action Object bottom gates (0x7C) for Castles, Mines, Dwellings, Windmills & Observatories.
 * 4. Diagonal corner-cutting prevention across orthogonally adjacent blocked tiles, plus
 *    fheroes2 tall-object diagonal wall guard (blocking NW/NE clipping across upper footprint walls).
 */
export function canStepBetweenTiles(
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number,
  ctx: StepCheckContext
): boolean {
  if (
    toCol < 0 ||
    toCol >= ctx.cols ||
    toRow < 0 ||
    toRow >= ctx.rows ||
    fromCol < 0 ||
    fromCol >= ctx.cols ||
    fromRow < 0 ||
    fromRow >= ctx.rows
  ) {
    return false;
  }

  const dc = toCol - fromCol;
  const dr = toRow - fromRow;
  if (Math.abs(dc) > 1 || Math.abs(dr) > 1 || (dc === 0 && dr === 0)) {
    return false;
  }

  const fromKey = `${fromCol},${fromRow}`;
  const toKey = `${toCol},${toRow}`;

  const toTile = ctx.tiles.get(toKey);
  if (!toTile || !toTile.passable) {
    return false;
  }

  if (toKey !== ctx.allowGoalKey && ctx.blockedSet.has(toKey)) {
    return false;
  }

  const dir = getCompassDir(fromCol, fromRow, toCol, toRow);
  const oppDir = getOppositeDir(dir);
  if (dir === 0) {
    return false;
  }

  const fromTile = ctx.tiles.get(fromKey);
  if (
    fromTile?.passabilityMask !== undefined &&
    (fromTile.passabilityMask & dir) === 0
  ) {
    return false;
  }
  if (
    toTile.passabilityMask !== undefined &&
    (toTile.passabilityMask & oppDir) === 0
  ) {
    return false;
  }

  // Directional Action Object Gate check:
  // Leaving a tall POI requires dir in DIRECTION_BOTTOM_GATE (E, SE, S, SW, W).
  const fromPOI = ctx.poiByCoord.get(fromKey);
  if (fromPOI && !(fromPOI.type === 'enemy_army' && 'defeated' in fromPOI && fromPOI.defeated)) {
    const fromMask = getPOIGateMask(fromPOI);
    if ((fromMask & dir) === 0) {
      return false;
    }
  }

  // Entering a tall POI requires direction from POI to neighbor (oppDir) in DIRECTION_BOTTOM_GATE.
  const toPOI = ctx.poiByCoord.get(toKey);
  if (toPOI && !(toPOI.type === 'enemy_army' && 'defeated' in toPOI && toPOI.defeated)) {
    const toMask = getPOIGateMask(toPOI);
    if ((toMask & oppDir) === 0) {
      return false;
    }
  }

  // Diagonal Corner & Tall-Object Side-Wall Guards (fheroes2 maps_tiles.cpp:670-684)
  if (dc !== 0 && dr !== 0) {
    const adjHKey = `${fromCol + dc},${fromRow}`;
    const adjVKey = `${fromCol},${fromRow + dr}`;

    // Cannot squeeze diagonally between two orthogonally adjacent blocked tiles
    if (ctx.blockedSet.has(adjHKey) && ctx.blockedSet.has(adjVKey)) {
      return false;
    }

    // Cannot step diagonally NW/NE upward across an adjacent tall building footprint wall,
    // nor step SW/SE downward across that same upper building wall edge.
    if (dr < 0 && ctx.buildingFootprintSet.has(adjHKey)) {
      return false;
    }
    if (dr > 0 && ctx.buildingFootprintSet.has(adjVKey)) {
      return false;
    }
  }

  return true;
}

export interface MonsterZOCResult {
  zocList: MonsterZOCTile[];
  zocByTileKey: Map<string, OverworldPOISnapshot>;
  zocAllMonstersByTileKey: Map<string, OverworldPOISnapshot[]>;
}

function computeMonsterThreatScore(poi: OverworldPOISnapshot): number {
  const diffTier =
    poi.enemyDifficulty === 'Boss'
      ? 3
      : poi.enemyDifficulty === 'Elite'
        ? 2
        : 1;
  const totalUnits = (poi.enemyStacks ?? []).reduce(
    (sum, s) => sum + s.stackSize,
    0
  );
  return diffTier * 10000 + totalUnits;
}

/**
 * Port of fheroes2 Maps::getMonstersProtectingTile (maps.cpp:100-135).
 * Every undefeated enemy_army POI projects Zone of Control onto its own tile AND all
 * 8 adjacent passable non-town/non-friendly-POI land tiles where stepping between
 * the neighbor and the monster is not blocked by water, mountains, or building walls.
 */
export function computeMonsterZOC(
  cols: number,
  rows: number,
  tiles: Map<string, OverworldTileConfig> | OverworldTileConfig[],
  pois: Iterable<OverworldPOISnapshot>,
  buildingFootprintSet: Set<string>
): MonsterZOCResult {
  const tileMap =
    tiles instanceof Map
      ? tiles
      : new Map(tiles.map((t) => [`${t.col},${t.row}`, t]));

  const poiList = Array.from(pois);
  const poiByCoord = new Map<string, OverworldPOISnapshot>();
  const activeMonsters: OverworldPOISnapshot[] = [];

  for (const poi of poiList) {
    if (poi.type === 'enemy_army') {
      if (!poi.defeated) {
        poiByCoord.set(`${poi.col},${poi.row}`, poi);
        activeMonsters.push(poi);
      }
    } else if (!isStayFrontPOI(poi)) {
      poiByCoord.set(`${poi.col},${poi.row}`, poi);
    } else {
      // Uncollected Stay-Front pickup still occupies its coordinate
      poiByCoord.set(`${poi.col},${poi.row}`, poi);
    }
  }

  // Sort monsters deterministically: strongest threat first, then row, col, id
  activeMonsters.sort((a, b) => {
    const scoreDiff = computeMonsterThreatScore(b) - computeMonsterThreatScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    if (a.row !== b.row) return a.row - b.row;
    if (a.col !== b.col) return a.col - b.col;
    return a.id.localeCompare(b.id);
  });

  const terrainAndWallBlocked = new Set<string>(buildingFootprintSet);
  for (const t of tileMap.values()) {
    if (!t.passable) {
      terrainAndWallBlocked.add(`${t.col},${t.row}`);
    }
  }

  const zocByTileKey = new Map<string, OverworldPOISnapshot>();
  const zocBestRank = new Map<string, number>();
  const zocAllMonstersByTileKey = new Map<string, OverworldPOISnapshot[]>();

  const registerZOC = (
    key: string,
    monster: OverworldPOISnapshot,
    rankScore: number
  ): void => {
    let list = zocAllMonstersByTileKey.get(key);
    if (!list) {
      list = [];
      zocAllMonstersByTileKey.set(key, list);
    }
    if (!list.some((m) => m.id === monster.id)) {
      list.push(monster);
    }

    const prevRank = zocBestRank.get(key);
    if (prevRank === undefined || rankScore > prevRank) {
      zocBestRank.set(key, rankScore);
      zocByTileKey.set(key, monster);
    }
  };

  const stepCtx: StepCheckContext = {
    cols,
    rows,
    tiles: tileMap,
    blockedSet: terrainAndWallBlocked,
    buildingFootprintSet,
    poiByCoord,
  };

  for (const monster of activeMonsters) {
    const mCol = monster.col;
    const mRow = monster.row;
    if (mCol < 0 || mCol >= cols || mRow < 0 || mRow >= rows) continue;

    const mKey = `${mCol},${mRow}`;
    const baseThreat = computeMonsterThreatScore(monster);
    // Monster directly standing on mKey always owns mKey
    registerZOC(mKey, monster, 1_000_000_000 + baseThreat);

    for (const delta of EIGHT_WAY_DELTAS) {
      const nCol = mCol + delta.dCol;
      const nRow = mRow + delta.dRow;
      if (nCol < 0 || nCol >= cols || nRow < 0 || nRow >= rows) continue;

      const nKey = `${nCol},${nRow}`;
      if (terrainAndWallBlocked.has(nKey)) continue;

      const occupant = poiByCoord.get(nKey);
      if (occupant) {
        // Towns, player-flagged POIs, and other monster tiles do not receive this monster's ZOC
        if (
          occupant.type === 'town' ||
          occupant.owner === 'player' ||
          occupant.type === 'enemy_army'
        ) {
          continue;
        }
      }

      // Check that movement between (nCol, nRow) and (mCol, mRow) is not blocked by water/mountains/walls/gates
      stepCtx.allowGoalKey = mKey;
      if (!canStepBetweenTiles(nCol, nRow, mCol, mRow, stepCtx)) {
        continue;
      }

      // Prefer orthogonal guards slightly over diagonal guards at equal strength
      const orthoBonus = delta.diag ? 0 : 50;
      registerZOC(nKey, monster, baseThreat * 100 + orthoBonus);
    }
  }

  const zocList: MonsterZOCTile[] = [];
  for (const [key, monster] of zocByTileKey.entries()) {
    const commaIdx = key.indexOf(',');
    const col = Number(key.slice(0, commaIdx));
    const row = Number(key.slice(commaIdx + 1));
    zocList.push({
      col,
      row,
      monsterPoiId: monster.id,
    });
  }

  zocList.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));

  return {
    zocList,
    zocByTileKey,
    zocAllMonstersByTileKey,
  };
}
