import { AxialCoord, CubeCoord, OffsetCoord, WorldVec2 } from '../types/contracts';

const SQRT3 = Math.sqrt(3);

/**
 * Deterministic clockwise neighbor directions in axial coordinates:
 * 0: N  (0, -1)
 * 1: NE (+1, -1)
 * 2: SE (+1, 0)
 * 3: S  (0, +1)
 * 4: SW (-1, +1)
 * 5: NW (-1, 0)
 */
export const AXIAL_DIRECTIONS: readonly AxialCoord[] = [
  { q: 0, r: -1 },
  { q: 1, r: -1 },
  { q: 1, r: 0 },
  { q: 0, r: 1 },
  { q: -1, r: 1 },
  { q: -1, r: 0 },
];

export function hexKey(hex: AxialCoord): string {
  return `${hex.q},${hex.r}`;
}

export function parseHexKey(key: string): AxialCoord {
  const [qStr, rStr] = key.split(',');
  return { q: Number(qStr), r: Number(rStr) };
}

export function hexEquals(a: AxialCoord, b: AxialCoord): boolean {
  return a.q === b.q && a.r === b.r;
}

/**
 * Bijective conversion from flat-top offset coordinates (col, row) to axial (q, r).
 * Odd-q / flat-top column offset: q = col, r = row - Math.floor(col / 2).
 */
export function offsetToAxial(col: number, row: number): AxialCoord {
  const q = col;
  const r = row - Math.floor(col / 2);
  return { q: q === 0 ? 0 : q, r: r === 0 ? 0 : r };
}

/**
 * Bijective conversion from axial (q, r) to flat-top offset coordinates (col, row).
 */
export function axialToOffset(hex: AxialCoord): OffsetCoord {
  const col = hex.q;
  const row = hex.r + Math.floor(hex.q / 2);
  return { col: col === 0 ? 0 : col, row: row === 0 ? 0 : row };
}

export function axialToCube(hex: AxialCoord): CubeCoord {
  const q = hex.q === 0 ? 0 : hex.q;
  const r = hex.r === 0 ? 0 : hex.r;
  const s = -q - r;
  return { q, r, s: s === 0 ? 0 : s };
}

export function cubeToAxial(cube: CubeCoord): AxialCoord {
  return {
    q: cube.q === 0 ? 0 : cube.q,
    r: cube.r === 0 ? 0 : cube.r,
  };
}

export function cubeRound(frac: { q: number; r: number; s: number }): AxialCoord {
  let q = Math.round(frac.q);
  let r = Math.round(frac.r);
  let s = Math.round(frac.s);

  const qDiff = Math.abs(q - frac.q);
  const rDiff = Math.abs(r - frac.r);
  const sDiff = Math.abs(s - frac.s);

  if (qDiff > rDiff && qDiff > sDiff) {
    q = -r - s;
  } else if (rDiff > sDiff) {
    r = -q - s;
  } else {
    s = -q - r;
  }

  return { q: q === 0 ? 0 : q, r: r === 0 ? 0 : r };
}

export function isWithinBoard(hex: AxialCoord, cols = 7, rows = 8): boolean {
  const { col, row } = axialToOffset(hex);
  return col >= 0 && col < cols && row >= 0 && row < rows;
}

/**
 * Converts axial coordinates to 2D world space (x, z) for a flat-top hex grid
 * centered around the board origin (0, 0).
 */
export function hexToWorld(
  hex: AxialCoord,
  hexRadius = 1.0,
  cols = 7,
  rows = 8
): WorldVec2 {
  const boardCenterX = hexRadius * 1.5 * ((cols - 1) / 2);
  const boardCenterZ = hexRadius * SQRT3 * ((rows - 1) / 2 + 0.25);

  const rawX = hexRadius * 1.5 * hex.q;
  const rawZ = hexRadius * SQRT3 * (hex.r + hex.q / 2);

  return {
    x: rawX - boardCenterX,
    z: rawZ - boardCenterZ,
  };
}

export function offsetToWorld(
  col: number,
  row: number,
  hexRadius = 1.0,
  cols = 7,
  rows = 8
): WorldVec2 {
  return hexToWorld(offsetToAxial(col, row), hexRadius, cols, rows);
}

/**
 * Converts world space (x, z) on the ground plane to the nearest axial hex coordinate.
 */
export function pixelToHex(
  x: number,
  z: number,
  hexRadius = 1.0,
  cols = 7,
  rows = 8
): AxialCoord {
  const boardCenterX = hexRadius * 1.5 * ((cols - 1) / 2);
  const boardCenterZ = hexRadius * SQRT3 * ((rows - 1) / 2 + 0.25);

  const localX = x + boardCenterX;
  const localZ = z + boardCenterZ;

  const q = ((2 / 3) * localX) / hexRadius;
  const r = ((-1 / 3) * localX + (SQRT3 / 3) * localZ) / hexRadius;
  const s = -q - r;

  return cubeRound({ q, r, s });
}

export function hexDistance(a: AxialCoord, b: AxialCoord): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

export function getNeighbors(
  hex: AxialCoord,
  cols = 7,
  rows = 8
): AxialCoord[] {
  const results: AxialCoord[] = [];
  for (const dir of AXIAL_DIRECTIONS) {
    const neighbor: AxialCoord = { q: hex.q + dir.q, r: hex.r + dir.r };
    if (isWithinBoard(neighbor, cols, rows)) {
      results.push(neighbor);
    }
  }
  return results;
}

export function getRing(
  center: AxialCoord,
  radius: number,
  cols = 7,
  rows = 8
): AxialCoord[] {
  if (radius <= 0) {
    return isWithinBoard(center, cols, rows) ? [{ q: center.q, r: center.r }] : [];
  }
  const results: AxialCoord[] = [];
  // Start at direction 4 (SW) scaled by radius, then walk around all 6 sides
  let current: AxialCoord = {
    q: center.q + AXIAL_DIRECTIONS[4].q * radius,
    r: center.r + AXIAL_DIRECTIONS[4].r * radius,
  };

  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < radius; j++) {
      if (isWithinBoard(current, cols, rows)) {
        results.push({ q: current.q, r: current.r });
      }
      current = {
        q: current.q + AXIAL_DIRECTIONS[i].q,
        r: current.r + AXIAL_DIRECTIONS[i].r,
      };
    }
  }
  return results;
}

export function getSpiral(
  center: AxialCoord,
  maxRadius: number,
  cols = 7,
  rows = 8
): AxialCoord[] {
  const results: AxialCoord[] = [];
  for (let k = 0; k <= maxRadius; k++) {
    results.push(...getRing(center, k, cols, rows));
  }
  return results;
}

export function hasLineOfSight(
  a: AxialCoord,
  b: AxialCoord,
  blockedSet: ReadonlySet<string>
): boolean {
  const n = hexDistance(a, b);
  if (n <= 1) return true;

  const cubeA = axialToCube(a);
  const cubeB = axialToCube(b);

  for (let i = 1; i < n; i++) {
    const t = i / n;
    // Tiny nudge prevents tie-rounding ambiguities on exact hex edges
    const lerped = {
      q: cubeA.q + (cubeB.q - cubeA.q) * t + 1e-6,
      r: cubeA.r + (cubeB.r - cubeA.r) * t + 1e-6,
      s: cubeA.s + (cubeB.s - cubeA.s) * t - 2e-6,
    };
    const hex = cubeRound(lerped);
    if (blockedSet.has(hexKey(hex))) {
      return false;
    }
  }
  return true;
}

interface AStarNode {
  hex: AxialCoord;
  key: string;
  gScore: number;
  hScore: number;
  fScore: number;
}

function compareAStarNodes(a: AStarNode, b: AStarNode): number {
  if (a.fScore !== b.fScore) return a.fScore - b.fScore;
  if (a.hScore !== b.hScore) return a.hScore - b.hScore;
  if (a.hex.q !== b.hex.q) return a.hex.q - b.hex.q;
  return a.hex.r - b.hex.r;
}

/**
 * Deterministic A* pathfinder on the 7x8 hex grid.
 * - Returns the ordered array of AxialCoords starting with the first step AFTER `start`.
 * - If `goal` is in `occupiedSet`, `goal` is treated as walkable only for the final step so units
 *   can path toward an occupied target hex, and `goal` itself is stripped from the returned path
 *   so `path[0]` is always an unoccupied step.
 * - Strict deterministic tie-breaking: fScore asc -> hScore asc -> q asc -> r asc.
 */
export function findPathAStar(
  start: AxialCoord,
  goal: AxialCoord,
  occupiedSet: ReadonlySet<string>,
  cols = 7,
  rows = 8
): AxialCoord[] {
  if (hexEquals(start, goal)) return [];

  const startKey = hexKey(start);
  const goalKey = hexKey(goal);
  const goalIsOccupied = occupiedSet.has(goalKey);

  const openMap = new Map<string, AStarNode>();
  const closedSet = new Set<string>();
  const cameFrom = new Map<string, AxialCoord>();
  const gScoreMap = new Map<string, number>();

  const startH = hexDistance(start, goal);
  const startNode: AStarNode = {
    hex: start,
    key: startKey,
    gScore: 0,
    hScore: startH,
    fScore: startH,
  };

  openMap.set(startKey, startNode);
  gScoreMap.set(startKey, 0);

  while (openMap.size > 0) {
    // Select best node using strict deterministic comparator
    let current: AStarNode | null = null;
    for (const node of openMap.values()) {
      if (!current || compareAStarNodes(node, current) < 0) {
        current = node;
      }
    }

    if (!current) break;

    if (current.key === goalKey) {
      const path: AxialCoord[] = [];
      let currHex: AxialCoord | undefined = current.hex;
      while (currHex && !hexEquals(currHex, start)) {
        if (!(goalIsOccupied && hexEquals(currHex, goal))) {
          path.push({ q: currHex.q, r: currHex.r });
        }
        currHex = cameFrom.get(hexKey(currHex));
      }
      path.reverse();
      return path;
    }

    openMap.delete(current.key);
    closedSet.add(current.key);

    const neighbors = getNeighbors(current.hex, cols, rows);
    for (const neighbor of neighbors) {
      const nKey = hexKey(neighbor);
      if (closedSet.has(nKey)) continue;

      if (occupiedSet.has(nKey) && nKey !== goalKey) {
        continue;
      }

      const tentativeG = current.gScore + 1;
      const existingG = gScoreMap.get(nKey);

      if (existingG === undefined || tentativeG < existingG) {
        cameFrom.set(nKey, current.hex);
        gScoreMap.set(nKey, tentativeG);
        const h = hexDistance(neighbor, goal);
        openMap.set(nKey, {
          hex: neighbor,
          key: nKey,
          gScore: tentativeG,
          hScore: h,
          fScore: tentativeG + h,
        });
      }
    }
  }

  return [];
}
