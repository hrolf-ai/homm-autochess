import {
  OverworldPOIConfig,
  OverworldPOISnapshot,
  OverworldTerrainType,
  OverworldTileConfig,
} from '../types/contracts';

/**
 * Canonical HoMM2 GROUND32.TIL Ground IDs (modeled on ihhub/fheroes2 ground.h).
 */
export enum GroundId {
  WATER = 0,
  GRASS = 1,
  SNOW = 2,
  SWAMP = 3,
  LAVA = 4,
  DESERT = 5,
  DIRT = 6,
  BEACH = 7,
}

/**
 * Exact fheroes2 9-bit Direction bitmasks (direction.h & map_format_helper.cpp).
 */
export const FHEROES2_DIR = {
  TOP: 0x01,
  TOP_RIGHT: 0x02,
  RIGHT: 0x04,
  BOTTOM_RIGHT: 0x08,
  BOTTOM: 0x10,
  BOTTOM_LEFT: 0x20,
  LEFT: 0x40,
  TOP_LEFT: 0x80,
  CENTER: 0x100,
  DIRECTION_TOP_ROW: 0x80 | 0x01 | 0x02, // 0x83
  DIRECTION_CENTER_ROW: 0x40 | 0x100 | 0x04, // 0x144
  DIRECTION_BOTTOM_ROW: 0x20 | 0x10 | 0x08, // 0x38
  DIRECTION_ALL: 0x1ff,
} as const;

/**
 * 8-bit compass road connectivity bitmask stored in `tile.roadIndex` (0..255).
 */
export const ROAD_DIR = {
  N: 0x01,
  NE: 0x02,
  E: 0x04,
  SE: 0x08,
  S: 0x10,
  SW: 0x20,
  W: 0x40,
  NW: 0x80,
} as const;

interface GroundBiomeMeta {
  ground: GroundId;
  startIndex: number;
  interiorStart: number;
  interiorCount: number;
}

const GROUND_META: Record<GroundId, GroundBiomeMeta> = {
  [GroundId.WATER]: {
    ground: GroundId.WATER,
    startIndex: 0,
    interiorStart: 16, // 16..19
    interiorCount: 4,
  },
  [GroundId.GRASS]: {
    ground: GroundId.GRASS,
    startIndex: 30,
    interiorStart: 68, // 68..75
    interiorCount: 8,
  },
  [GroundId.SNOW]: {
    ground: GroundId.SNOW,
    startIndex: 92,
    interiorStart: 130, // 130..135
    interiorCount: 6,
  },
  [GroundId.SWAMP]: {
    ground: GroundId.SWAMP,
    startIndex: 146,
    interiorStart: 184, // 184..189
    interiorCount: 6,
  },
  [GroundId.LAVA]: {
    ground: GroundId.LAVA,
    startIndex: 208,
    interiorStart: 246, // 246..251 (strictly LAVA; never mix Wasteland 399..404)
    interiorCount: 6,
  },
  [GroundId.DESERT]: {
    ground: GroundId.DESERT,
    startIndex: 262,
    interiorStart: 300, // 300..305
    interiorCount: 6,
  },
  [GroundId.DIRT]: {
    ground: GroundId.DIRT,
    startIndex: 321,
    interiorStart: 337, // 337..342
    interiorCount: 6,
  },
  [GroundId.BEACH]: {
    ground: GroundId.BEACH,
    startIndex: 415,
    interiorStart: 415, // 415..420
    interiorCount: 6,
  },
};

const START_INDEX_TO_META = new Map<number, GroundBiomeMeta>(
  Object.values(GROUND_META).map((m) => [m.startIndex, m])
);

const NEIGHBOR_DIRS: ReadonlyArray<{
  dc: number;
  dr: number;
  bit: number;
  weight: number;
}> = [
  { dc: 0, dr: -1, bit: FHEROES2_DIR.TOP, weight: 2 },
  { dc: 1, dr: -1, bit: FHEROES2_DIR.TOP_RIGHT, weight: 1 },
  { dc: 1, dr: 0, bit: FHEROES2_DIR.RIGHT, weight: 2 },
  { dc: 1, dr: 1, bit: FHEROES2_DIR.BOTTOM_RIGHT, weight: 1 },
  { dc: 0, dr: 1, bit: FHEROES2_DIR.BOTTOM, weight: 2 },
  { dc: -1, dr: 1, bit: FHEROES2_DIR.BOTTOM_LEFT, weight: 1 },
  { dc: -1, dr: 0, bit: FHEROES2_DIR.LEFT, weight: 2 },
  { dc: -1, dr: -1, bit: FHEROES2_DIR.TOP_LEFT, weight: 1 },
];

export interface TerrainBoundaryResult {
  matched: boolean;
  tilIndex: number;
  flipX: boolean;
  flipY: boolean;
}

function hasBits(value: number, bits: number): boolean {
  return (value & bits) === bits;
}

function hasNoBits(value: number, bits: number): boolean {
  return (value & bits) === 0;
}

export function tileCoordHash(col: number, row: number): number {
  const n = Math.imul(col + 11, 73856093) ^ Math.imul(row + 17, 19349663);
  return (n >>> 0) % 10007;
}

export function pickInteriorTilIndex(
  ground: GroundId,
  hashVariant: number
): number {
  const meta = GROUND_META[ground] ?? GROUND_META[GroundId.GRASS];
  return meta.interiorStart + ((hashVariant >>> 0) % meta.interiorCount);
}

function pickInteriorByStartIndex(
  startIndex: number,
  hashVariant: number
): number {
  const meta = START_INDEX_TO_META.get(startIndex) ?? GROUND_META[GroundId.GRASS];
  return meta.interiorStart + ((hashVariant >>> 0) % meta.interiorCount);
}

/**
 * Maps explicit base OverworldTerrainType biomes to HoMM2 GroundId,
 * returning -1 for overlay/obstacle terrains ('road', 'citadel', 'forest', 'mountain')
 * whose underlying biome is resolved via multi-pass flood-fill propagation.
 */
export function terrainToDirectGroundId(
  terrain: OverworldTerrainType
): GroundId | -1 {
  switch (terrain) {
    case 'water':
      return GroundId.WATER;
    case 'grass':
      return GroundId.GRASS;
    case 'snow':
      return GroundId.SNOW;
    case 'swamp':
      return GroundId.SWAMP;
    case 'corrupted':
      return GroundId.LAVA;
    case 'desert':
      return GroundId.DESERT;
    case 'dirt':
      return GroundId.DIRT;
    case 'beach':
      return GroundId.BEACH;
    case 'road':
    case 'citadel':
    case 'forest':
    case 'mountain':
    default:
      return -1;
  }
}

/**
 * Infers the underlying HoMM2 visual ground biome across the entire grid using
 * synchronous multi-pass wavefront propagation so deep snow/swamp/desert/lava
 * mountain chains, forests, and road networks inherit their true regional biome.
 */
export function inferVisualGroundGrid(
  cols: number,
  rows: number,
  tileLookup: Map<string, OverworldTileConfig>
): GroundId[] {
  const total = cols * rows;
  const grid = new Array<number>(total).fill(-1);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const t = tileLookup.get(`${c},${r}`);
      grid[r * cols + c] = t ? terrainToDirectGroundId(t.terrain) : GroundId.GRASS;
    }
  }

  const maxPasses = cols + rows;
  const scoreBuf = new Int32Array(8);

  for (let pass = 0; pass < maxPasses; pass++) {
    const updates: Array<{ idx: number; ground: GroundId }> = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (grid[idx] !== -1) continue;

        scoreBuf.fill(0);
        let bestGround = -1;
        let bestScore = 0;

        for (const nd of NEIGHBOR_DIRS) {
          const nc = c + nd.dc;
          const nr = r + nd.dr;
          if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
          const ng = grid[nr * cols + nc];
          // Land overlays (roads, castles, forests, mountains) never inherit WATER underneath
          if (ng >= 0 && ng !== GroundId.WATER) {
            const nextScore = scoreBuf[ng] + nd.weight;
            scoreBuf[ng] = nextScore;
            if (
              nextScore > bestScore ||
              (nextScore === bestScore && bestGround !== -1 && ng < bestGround)
            ) {
              bestScore = nextScore;
              bestGround = ng;
            }
          }
        }

        if (bestGround !== -1) {
          updates.push({ idx, ground: bestGround as GroundId });
        }
      }
    }

    if (updates.length === 0) break;
    for (const u of updates) {
      grid[u.idx] = u.ground;
    }
  }

  for (let i = 0; i < total; i++) {
    if (grid[i] < 0) {
      grid[i] = GroundId.GRASS;
    }
  }

  return grid as GroundId[];
}

/**
 * Exact port of fheroes2 `setTerrainBoundaries` (map_format_helper.cpp:221-557).
 * Computes the GROUND32.TIL transition or interior index and exact horizontal (`flipX`)
 * and vertical (`flipY`) mirror flags.
 * Pure interior tiles always use `flipX = false, flipY = false` to eliminate mirrored seams.
 */
export function setTerrainBoundaries(
  groundDir: number,
  beachDir: number,
  startIndex: number,
  hashVariant: number
): TerrainBoundaryResult {
  const {
    TOP,
    TOP_RIGHT,
    RIGHT,
    BOTTOM_RIGHT,
    BOTTOM,
    BOTTOM_LEFT,
    LEFT,
    TOP_LEFT,
    DIRECTION_TOP_ROW,
    DIRECTION_CENTER_ROW,
    DIRECTION_BOTTOM_ROW,
    DIRECTION_ALL,
  } = FHEROES2_DIR;

  const v4 = (hashVariant >>> 0) % 4;
  const interiorTil = pickInteriorByStartIndex(startIndex, hashVariant);

  if (groundDir === DIRECTION_ALL) {
    return {
      matched: true,
      tilIndex: interiorTil,
      flipX: false,
      flipY: false,
    };
  }

  // Single missing inner corner transitions (+12..15 dirt, +28..31 beach)
  if (
    groundDir ===
    (TOP_RIGHT | TOP | DIRECTION_BOTTOM_ROW | DIRECTION_CENTER_ROW)
  ) {
    // Missing TOP_LEFT corner
    const offset = 12 + (hasNoBits(beachDir, TOP_LEFT) ? 0 : 16) + v4;
    return {
      matched: true,
      tilIndex: startIndex + offset,
      flipX: true,
      flipY: false,
    };
  }
  if (
    groundDir ===
    (TOP_LEFT | TOP | DIRECTION_BOTTOM_ROW | DIRECTION_CENTER_ROW)
  ) {
    // Missing TOP_RIGHT corner
    const offset = 12 + (hasNoBits(beachDir, TOP_RIGHT) ? 0 : 16) + v4;
    return {
      matched: true,
      tilIndex: startIndex + offset,
      flipX: false,
      flipY: false,
    };
  }
  if (
    groundDir ===
    (BOTTOM_LEFT | BOTTOM | DIRECTION_TOP_ROW | DIRECTION_CENTER_ROW)
  ) {
    // Missing BOTTOM_RIGHT corner
    const offset = 12 + (hasNoBits(beachDir, BOTTOM_RIGHT) ? 0 : 16) + v4;
    return {
      matched: true,
      tilIndex: startIndex + offset,
      flipX: false,
      flipY: true,
    };
  }
  if (
    groundDir ===
    (BOTTOM_RIGHT | BOTTOM | DIRECTION_TOP_ROW | DIRECTION_CENTER_ROW)
  ) {
    // Missing BOTTOM_LEFT corner
    const offset = 12 + (hasNoBits(beachDir, BOTTOM_LEFT) ? 0 : 16) + v4;
    return {
      matched: true,
      tilIndex: startIndex + offset,
      flipX: true,
      flipY: true,
    };
  }

  const tileIsNotWater = startIndex !== GROUND_META[GroundId.WATER].startIndex;

  // No ground direction to the RIGHT
  if (
    hasBits(groundDir, LEFT | TOP | BOTTOM) &&
    (tileIsNotWater || hasBits(groundDir, TOP_LEFT | BOTTOM_LEFT))
  ) {
    if (hasBits(beachDir, RIGHT)) {
      return {
        matched: true,
        tilIndex: startIndex + 8 + 16 + v4,
        flipX: false,
        flipY: false,
      };
    }
    if (hasNoBits(groundDir, RIGHT)) {
      if (hasBits(beachDir, TOP_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 35,
          flipX: false,
          flipY: false,
        };
      }
      if (hasBits(beachDir, BOTTOM_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 35,
          flipX: false,
          flipY: true,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + 8 + v4,
        flipX: false,
        flipY: false,
      };
    }
  }

  // No ground direction to the LEFT
  if (
    hasBits(groundDir, RIGHT | TOP | BOTTOM) &&
    (tileIsNotWater || hasBits(groundDir, TOP_RIGHT | BOTTOM_RIGHT))
  ) {
    if (hasBits(beachDir, LEFT)) {
      return {
        matched: true,
        tilIndex: startIndex + 8 + 16 + v4,
        flipX: true,
        flipY: false,
      };
    }
    if (hasNoBits(groundDir, LEFT)) {
      if (hasBits(beachDir, TOP_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 35,
          flipX: true,
          flipY: false,
        };
      }
      if (hasBits(beachDir, BOTTOM_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 35,
          flipX: true,
          flipY: true,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + 8 + v4,
        flipX: true,
        flipY: false,
      };
    }
  }

  // No ground direction to the TOP
  if (
    hasBits(groundDir, BOTTOM | LEFT | RIGHT) &&
    (tileIsNotWater || hasBits(groundDir, BOTTOM_LEFT | BOTTOM_RIGHT))
  ) {
    if (hasBits(beachDir, TOP)) {
      return {
        matched: true,
        tilIndex: startIndex + 16 + v4,
        flipX: false,
        flipY: false,
      };
    }
    if (hasNoBits(groundDir, TOP)) {
      if (hasBits(beachDir, TOP_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 34,
          flipX: false,
          flipY: false,
        };
      }
      if (hasBits(beachDir, TOP_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 34,
          flipX: true,
          flipY: false,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + v4,
        flipX: false,
        flipY: false,
      };
    }
  }

  // No ground direction to the BOTTOM
  if (
    hasBits(groundDir, TOP | LEFT | RIGHT) &&
    (tileIsNotWater || hasBits(groundDir, TOP_LEFT | TOP_RIGHT))
  ) {
    if (hasBits(beachDir, BOTTOM)) {
      return {
        matched: true,
        tilIndex: startIndex + 16 + v4,
        flipX: false,
        flipY: true,
      };
    }
    if (hasNoBits(groundDir, BOTTOM)) {
      if (hasBits(beachDir, BOTTOM_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 34,
          flipX: false,
          flipY: true,
        };
      }
      if (hasBits(beachDir, BOTTOM_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 34,
          flipX: true,
          flipY: true,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + v4,
        flipX: false,
        flipY: true,
      };
    }
  }

  // Outer corner: no ground to TOP, TOP_LEFT, LEFT
  if (hasBits(groundDir, RIGHT | BOTTOM_RIGHT | BOTTOM)) {
    if (
      hasBits(beachDir, TOP | LEFT) ||
      hasBits(beachDir, TOP | BOTTOM_LEFT) ||
      hasBits(beachDir, TOP_RIGHT | LEFT)
    ) {
      return {
        matched: true,
        tilIndex: startIndex + 4 + 16 + v4,
        flipX: true,
        flipY: false,
      };
    }
    if (hasNoBits(groundDir, TOP | LEFT)) {
      if (hasBits(beachDir, TOP)) {
        return {
          matched: true,
          tilIndex: startIndex + 36,
          flipX: true,
          flipY: false,
        };
      }
      if (hasBits(beachDir, LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 37,
          flipX: true,
          flipY: false,
        };
      }
      if (hasBits(beachDir, TOP_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 33,
          flipX: true,
          flipY: false,
        };
      }
      if (hasBits(beachDir, BOTTOM_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 32,
          flipX: true,
          flipY: false,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + 4 + v4,
        flipX: true,
        flipY: false,
      };
    }
  }

  // Outer corner: no ground to TOP, TOP_RIGHT, RIGHT
  if (hasBits(groundDir, LEFT | BOTTOM_LEFT | BOTTOM)) {
    if (
      hasBits(beachDir, TOP | RIGHT) ||
      hasBits(beachDir, TOP | BOTTOM_RIGHT) ||
      hasBits(beachDir, TOP_LEFT | RIGHT)
    ) {
      return {
        matched: true,
        tilIndex: startIndex + 4 + 16 + v4,
        flipX: false,
        flipY: false,
      };
    }
    if (hasNoBits(groundDir, TOP | RIGHT)) {
      if (hasBits(beachDir, TOP)) {
        return {
          matched: true,
          tilIndex: startIndex + 36,
          flipX: false,
          flipY: false,
        };
      }
      if (hasBits(beachDir, RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 37,
          flipX: false,
          flipY: false,
        };
      }
      if (hasBits(beachDir, TOP_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 33,
          flipX: false,
          flipY: false,
        };
      }
      if (hasBits(beachDir, BOTTOM_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 32,
          flipX: false,
          flipY: false,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + 4 + v4,
        flipX: false,
        flipY: false,
      };
    }
  }

  // Outer corner: no ground to RIGHT, BOTTOM_RIGHT, BOTTOM
  if (hasBits(groundDir, TOP | TOP_LEFT | LEFT)) {
    if (
      hasBits(beachDir, RIGHT | BOTTOM) ||
      hasBits(beachDir, RIGHT | BOTTOM_LEFT) ||
      hasBits(beachDir, TOP_RIGHT | BOTTOM)
    ) {
      return {
        matched: true,
        tilIndex: startIndex + 4 + 16 + v4,
        flipX: false,
        flipY: true,
      };
    }
    if (hasNoBits(groundDir, RIGHT | BOTTOM)) {
      if (hasBits(beachDir, BOTTOM)) {
        return {
          matched: true,
          tilIndex: startIndex + 36,
          flipX: false,
          flipY: true,
        };
      }
      if (hasBits(beachDir, RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 37,
          flipX: false,
          flipY: true,
        };
      }
      if (hasBits(beachDir, BOTTOM_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 33,
          flipX: false,
          flipY: true,
        };
      }
      if (hasBits(beachDir, TOP_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 32,
          flipX: false,
          flipY: true,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + 4 + v4,
        flipX: false,
        flipY: true,
      };
    }
  }

  // Outer corner: no ground to LEFT, BOTTOM_LEFT, BOTTOM
  if (hasBits(groundDir, TOP | TOP_RIGHT | RIGHT)) {
    if (
      hasBits(beachDir, LEFT | BOTTOM) ||
      hasBits(beachDir, LEFT | BOTTOM_RIGHT) ||
      hasBits(beachDir, TOP_LEFT | BOTTOM)
    ) {
      return {
        matched: true,
        tilIndex: startIndex + 4 + 16 + v4,
        flipX: true,
        flipY: true,
      };
    }
    if (hasNoBits(groundDir, LEFT | BOTTOM)) {
      if (hasBits(beachDir, BOTTOM)) {
        return {
          matched: true,
          tilIndex: startIndex + 36,
          flipX: true,
          flipY: true,
        };
      }
      if (hasBits(beachDir, LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 37,
          flipX: true,
          flipY: true,
        };
      }
      if (hasBits(beachDir, BOTTOM_RIGHT)) {
        return {
          matched: true,
          tilIndex: startIndex + 33,
          flipX: true,
          flipY: true,
        };
      }
      if (hasBits(beachDir, TOP_LEFT)) {
        return {
          matched: true,
          tilIndex: startIndex + 32,
          flipX: true,
          flipY: true,
        };
      }
      return {
        matched: true,
        tilIndex: startIndex + 4 + v4,
        flipX: true,
        flipY: true,
      };
    }
  }

  // Non-water tile with all 4 cardinal directions present (2+ corners missing)
  if (hasBits(groundDir, TOP | RIGHT | BOTTOM | LEFT) && tileIsNotWater) {
    return {
      matched: true,
      tilIndex: interiorTil,
      flipX: false,
      flipY: false,
    };
  }

  return {
    matched: false,
    tilIndex: interiorTil,
    flipX: false,
    flipY: false,
  };
}

/**
 * Computes the 9-bit fheroes2 ground direction mask around (c, r).
 * Out-of-bounds neighbors clamp to the map border so map edges never get spurious dirt borders.
 */
function getGroundDirectionMask(
  visualGrid: readonly GroundId[],
  cols: number,
  rows: number,
  c: number,
  r: number,
  targetGround: GroundId
): number {
  let mask =
    visualGrid[r * cols + c] === targetGround ? FHEROES2_DIR.CENTER : 0;

  for (const nd of NEIGHBOR_DIRS) {
    const nc = Math.min(cols - 1, Math.max(0, c + nd.dc));
    const nr = Math.min(rows - 1, Math.max(0, r + nd.dr));
    if (visualGrid[nr * cols + nc] === targetGround) {
      mask |= nd.bit;
    }
  }

  return mask;
}

/**
 * Evaluates `updateTerrainTransitionOnTile` (fheroes2 map_format_helper.cpp:560-610)
 * on the visual ground grid.
 */
function evaluateVisualGroundTile(
  visualGrid: readonly GroundId[],
  cols: number,
  rows: number,
  c: number,
  r: number,
  hashVariant: number
): TerrainBoundaryResult {
  const ground = visualGrid[r * cols + c];
  const meta = GROUND_META[ground] ?? GROUND_META[GroundId.GRASS];
  const interiorTil = pickInteriorTilIndex(ground, hashVariant);

  if (ground === GroundId.BEACH) {
    return {
      matched: true,
      tilIndex: interiorTil,
      flipX: false,
      flipY: false,
    };
  }

  const waterDir = getGroundDirectionMask(
    visualGrid,
    cols,
    rows,
    c,
    r,
    GroundId.WATER
  );
  const beachOnlyDir = getGroundDirectionMask(
    visualGrid,
    cols,
    rows,
    c,
    r,
    GroundId.BEACH
  );

  const tileGroundDirection =
    ground === GroundId.DIRT
      ? FHEROES2_DIR.DIRECTION_ALL & ~(waterDir | beachOnlyDir)
      : getGroundDirectionMask(visualGrid, cols, rows, c, r, ground) |
        FHEROES2_DIR.CENTER;

  if (tileGroundDirection === FHEROES2_DIR.DIRECTION_ALL) {
    return {
      matched: true,
      tilIndex: interiorTil,
      flipX: false,
      flipY: false,
    };
  }

  if (ground === GroundId.WATER || ground === GroundId.DIRT) {
    return setTerrainBoundaries(
      tileGroundDirection,
      0,
      meta.startIndex,
      hashVariant
    );
  }

  const beachDirection = waterDir | beachOnlyDir;
  return setTerrainBoundaries(
    tileGroundDirection,
    beachDirection,
    meta.startIndex,
    hashVariant
  );
}

/**
 * Runs a 2-pass fheroes2-inspired boundary relaxation on the visual ground copy
 * (without mutating gameplay `tile.terrain`, `tile.passable`, or `tile.moveCost`).
 * Any 1-tile thin land peninsula or incompatible corner where `setTerrainBoundaries`
 * fails is promoted on the visual layer to `BEACH` (if adjacent to `WATER`) or `DIRT`.
 */
function relaxVisualGroundBoundaries(
  visualGrid: GroundId[],
  cols: number,
  rows: number
): void {
  for (let pass = 0; pass < 2; pass++) {
    const promotions: Array<{ idx: number; nextGround: GroundId }> = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const curGround = visualGrid[idx];
        // Keep WATER tiles blue even in 1-tile streams/rivers
        if (curGround === GroundId.WATER || curGround === GroundId.BEACH) {
          continue;
        }

        const evalRes = evaluateVisualGroundTile(visualGrid, cols, rows, c, r, 0);
        if (evalRes.matched) continue;

        const waterDir = getGroundDirectionMask(
          visualGrid,
          cols,
          rows,
          c,
          r,
          GroundId.WATER
        );
        const nextGround = waterDir !== 0 ? GroundId.BEACH : GroundId.DIRT;
        if (nextGround !== curGround) {
          promotions.push({ idx, nextGround });
        }
      }
    }

    if (promotions.length === 0) break;
    for (const p of promotions) {
      visualGrid[p.idx] = p.nextGround;
    }
  }
}

function isGateConnectablePOI(
  poi: Pick<OverworldPOIConfig | OverworldPOISnapshot, 'type'>
): boolean {
  return (
    poi.type === 'town' ||
    poi.type === 'mine_gold' ||
    poi.type === 'mine_crystal' ||
    poi.type === 'dwelling' ||
    poi.type === 'shrine_artifact'
  );
}

/**
 * Converts an 8-bit compass road mask (`N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128`)
 * to its 4-bit cardinal mask (`N=1 | E=2 | S=4 | W=8`).
 */
export function roadMask8ToCardinal4(roadMask8: number): number {
  let m4 = 0;
  if (roadMask8 & ROAD_DIR.N) m4 |= 1;
  if (roadMask8 & ROAD_DIR.E) m4 |= 2;
  if (roadMask8 & ROAD_DIR.S) m4 |= 4;
  if (roadMask8 & ROAD_DIR.W) m4 |= 8;
  return m4;
}

/**
 * Industry-standard deterministic HoMM2 `GROUND32.TIL` (`tilIndex`, `flipX`, `flipY`)
 * and 8-bit `ROAD.ICN` (`roadIndex`) auto-tiler ported from `fheroes2` (`map_format_helper.cpp`).
 */
export function computeAutoTileIndices(
  cols: number,
  rows: number,
  tiles: Map<string, OverworldTileConfig> | OverworldTileConfig[],
  pois?: Iterable<Pick<OverworldPOIConfig | OverworldPOISnapshot, 'col' | 'row' | 'type'>>
): OverworldTileConfig[] {
  const tileMap =
    tiles instanceof Map
      ? tiles
      : new Map(tiles.map((t) => [`${t.col},${t.row}`, t]));

  const poiGateKeys = new Set<string>();
  if (pois) {
    for (const p of pois) {
      if (isGateConnectablePOI(p)) {
        poiGateKeys.add(`${p.col},${p.row}`);
      }
    }
  }

  // 1. Multi-pass flood-fill biome inference for roads, citadels, forests & mountains
  const visualGrid = inferVisualGroundGrid(cols, rows, tileMap);

  // 2. 2-pass visual boundary relaxation (promotes thin 1-tile spikes to DIRT/BEACH visually)
  relaxVisualGroundBoundaries(visualGrid, cols, rows);

  const isRoadAt = (c: number, r: number): boolean => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
    const t = tileMap.get(`${c},${r}`);
    return t?.terrain === 'road' || t?.terrain === 'citadel';
  };

  // 3. Evaluate final fheroes2 GROUND32.TIL transition + 8-bit road connectivity mask per tile
  const result: OverworldTileConfig[] = [];
  for (const tile of tileMap.values()) {
    const { col, row, terrain } = tile;
    if (col < 0 || col >= cols || row < 0 || row >= rows) {
      result.push(tile);
      continue;
    }

    const h = tileCoordHash(col, row);
    const transition = evaluateVisualGroundTile(
      visualGrid,
      cols,
      rows,
      col,
      row,
      h
    );

    tile.tilIndex = transition.tilIndex;
    tile.flipX = transition.flipX;
    tile.flipY = transition.flipY;

    if (terrain === 'road' || terrain === 'citadel') {
      const hasN =
        isRoadAt(col, row - 1) || poiGateKeys.has(`${col},${row - 1}`);
      const hasE = isRoadAt(col + 1, row);
      const hasS = isRoadAt(col, row + 1);
      const hasW = isRoadAt(col - 1, row);

      // Include diagonal bit ONLY when diagonal road exists AND neither shared orthogonal neighbor is road/gate
      const hasNE = !hasN && !hasE && isRoadAt(col + 1, row - 1);
      const hasSE = !hasS && !hasE && isRoadAt(col + 1, row + 1);
      const hasSW = !hasS && !hasW && isRoadAt(col - 1, row + 1);
      const hasNW = !hasN && !hasW && isRoadAt(col - 1, row - 1);

      tile.roadIndex =
        (hasN ? ROAD_DIR.N : 0) |
        (hasNE ? ROAD_DIR.NE : 0) |
        (hasE ? ROAD_DIR.E : 0) |
        (hasSE ? ROAD_DIR.SE : 0) |
        (hasS ? ROAD_DIR.S : 0) |
        (hasSW ? ROAD_DIR.SW : 0) |
        (hasW ? ROAD_DIR.W : 0) |
        (hasNW ? ROAD_DIR.NW : 0);
    } else {
      tile.roadIndex = undefined;
    }

    result.push(tile);
  }

  return result;
}
