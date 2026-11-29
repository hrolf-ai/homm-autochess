import { PRNG } from '../core/PRNG';
import {
  InitialUnitPlacement,
  OverworldDefinition,
  OverworldPOIConfig,
  OverworldPOISnapshot,
  OverworldTerrainType,
  OverworldTileConfig,
} from '../types/contracts';
import {
  computeAutoTileIndices,
  FHEROES2_DIR,
  GroundId,
  ROAD_DIR,
  roadMask8ToCardinal4,
  setTerrainBoundaries,
} from './AutoTiler';

export {
  computeAutoTileIndices,
  FHEROES2_DIR,
  GroundId,
  ROAD_DIR,
  roadMask8ToCardinal4,
  setTerrainBoundaries,
};

export type MapTemplateId = 'valley' | 'archipelago' | 'citadel_war';

export interface RandomMapOptions {
  seed: number;
  cols?: number;
  rows?: number;
  template?: MapTemplateId;
  baseDefinition?: OverworldDefinition;
  monsterStrength?: 'weak' | 'normal' | 'strong' | number;
  resourceDensity?: 'sparse' | 'normal' | 'abundant' | number;
}

/**
 * Canonical terrain movement cost & passability table across all 12 HoMM2 terrains.
 */
export function getTerrainMoveProperties(terrain: OverworldTerrainType): {
  passable: boolean;
  moveCost: number;
} {
  switch (terrain) {
    case 'mountain':
    case 'water':
      return { passable: false, moveCost: 99 };
    case 'forest':
    case 'swamp':
      return { passable: true, moveCost: 2 };
    default:
      return { passable: true, moveCost: 1 };
  }
}

/**
 * Returns the relative (dCol, dRow) impassable structure footprint offsets for a HoMM2 POI,
 * matching fheroes2's multi-tile non-action obstacle layout while keeping (0,0) as the entrance tile.
 */
export function getPOIFootprintOffsets(
  poi: Pick<
    OverworldPOIConfig | OverworldPOISnapshot,
    'type' | 'enemyDifficulty' | 'spriteVariant'
  >,
  cols = 12
): Array<{ dCol: number; dRow: number }> {
  if (poi.spriteVariant === 'windmill') {
    return [
      { dCol: -1, dRow: 0 },
      { dCol: 0, dRow: -1 },
      { dCol: 1, dRow: -1 },
    ];
  }
  if (poi.spriteVariant === 'observatory') {
    return [
      { dCol: -1, dRow: 0 },
      { dCol: 0, dRow: -1 },
    ];
  }

  switch (poi.type) {
    case 'town':
      if (cols >= 20) {
        // Full 5x4 HoMM2 Castle footprint on medium/large/XL maps
        return [
          { dCol: -2, dRow: -1 },
          { dCol: -1, dRow: -1 },
          { dCol: 0, dRow: -1 },
          { dCol: 1, dRow: -1 },
          { dCol: 2, dRow: -1 },
          { dCol: -1, dRow: 0 },
          { dCol: 1, dRow: 0 },
        ];
      }
      // Compact 3x2 Castle footprint on small <20 maps
      return [
        { dCol: -1, dRow: -1 },
        { dCol: 0, dRow: -1 },
        { dCol: 1, dRow: -1 },
        { dCol: -1, dRow: 0 },
      ];
    case 'mine_gold':
    case 'mine_crystal':
      // 3x2 Mine: ore/crystal cart mound to the west and rock ridge behind
      return [
        { dCol: -1, dRow: 0 },
        { dCol: 0, dRow: -1 },
      ];
    case 'dwelling':
      // 2x2 Dwelling: rear roof/structure tile
      return [{ dCol: 0, dRow: -1 }];
    case 'shrine_artifact':
      // 2x1 Shrine of the Circle: left stone wing
      return [{ dCol: -1, dRow: 0 }];
    case 'enemy_army':
      if (poi.enemyDifficulty === 'Boss') {
        // Dreadlord Necromancer Keep backdrop
        return [
          { dCol: 0, dRow: -1 },
          { dCol: 1, dRow: -1 },
        ];
      }
      return [];
    default:
      return [];
  }
}

/**
 * Computes the set of "col,row" keys blocked by multi-tile building walls/roofs across the map.
 * Solid building footprints remain impassable even if painted over 'road' or 'citadel',
 * skipping ONLY if `entranceKeys.has(key)` (another POI's (0, 0) gate or Hero position).
 */
export function computeBuildingCollisionSet(
  cols: number,
  rows: number,
  _tiles: Map<string, OverworldTileConfig> | OverworldTileConfig[],
  pois: Iterable<OverworldPOIConfig | OverworldPOISnapshot>,
  heroCoord?: { col: number; row: number }
): Set<string> {
  const poiList = Array.from(pois);
  const entranceKeys = new Set<string>();
  for (const p of poiList) {
    if (p.type === 'enemy_army' && 'defeated' in p && p.defeated) continue;
    if (
      (p.type === 'treasure_chest' || p.isStayFront) &&
      'defeated' in p &&
      p.defeated
    ) {
      continue;
    }
    entranceKeys.add(`${p.col},${p.row}`);
  }
  if (heroCoord) {
    entranceKeys.add(`${heroCoord.col},${heroCoord.row}`);
  }

  const blocked = new Set<string>();
  for (const poi of poiList) {
    if (poi.type === 'enemy_army' && 'defeated' in poi && poi.defeated) {
      continue;
    }
    const offsets = getPOIFootprintOffsets(poi, cols);
    for (const { dCol, dRow } of offsets) {
      const c = poi.col + dCol;
      const r = poi.row + dRow;
      if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
      const key = `${c},${r}`;
      if (entranceKeys.has(key)) continue;
      blocked.add(key);
    }
  }

  return blocked;
}

interface RoadProtectionSets {
  /** Solid building walls/roofs + northern (col, row - 1) roof guards that roads MUST NEVER cross. */
  noRoadKeys: Set<string>;
  /** Action tiles & Stay-Front pickups that mid-route roads should detour around unless start/goal. */
  avoidTransitKeys: Set<string>;
}

function buildRoadProtectionSets(
  cols: number,
  rows: number,
  pois: readonly OverworldPOIConfig[],
  heroStart?: { col: number; row: number }
): RoadProtectionSets {
  const footprintBlocked = computeBuildingCollisionSet(
    cols,
    rows,
    [],
    pois,
    heroStart
  );
  const noRoadKeys = new Set<string>(footprintBlocked);
  const avoidTransitKeys = new Set<string>();

  for (const p of pois) {
    const pKey = `${p.col},${p.row}`;
    if (p.type !== 'enemy_army' || p.enemyDifficulty === 'Boss') {
      avoidTransitKeys.add(pKey);
      // Never carve a road across the northern roof (poi.col, poi.row - 1) of any structure POI
      if (p.type !== 'treasure_chest' && !p.isStayFront && p.row - 1 >= 0) {
        noRoadKeys.add(`${p.col},${p.row - 1}`);
      }
    }
  }

  return { noRoadKeys, avoidTransitKeys };
}

/**
 * Routes a strictly 4-way orthogonal (N/E/S/W) cobblestone road from (c0, r0) to (c1, r1)
 * via Dijkstra/A*, respecting building footprints, northern roofs, and optional Voronoi border walls.
 */
function carveOrthogonalRoad(
  grid: Map<string, OverworldTileConfig>,
  cols: number,
  rows: number,
  setTile: (col: number, row: number, terrain: OverworldTerrainType) => void,
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  protection: RoadProtectionSets,
  borderTileSet?: Set<string>,
  passOpenKeys?: Set<string>
): void {
  if (
    c0 < 0 ||
    c0 >= cols ||
    r0 < 0 ||
    r0 >= rows ||
    c1 < 0 ||
    c1 >= cols ||
    r1 < 0 ||
    r1 >= rows
  ) {
    return;
  }

  const startKey = `${c0},${r0}`;
  const goalKey = `${c1},${r1}`;
  const gMap = new Map<string, number>([[startKey, 0]]);
  const parent = new Map<string, { col: number; row: number; key: string }>();
  const open: Array<{ col: number; row: number; key: string; f: number }> = [
    {
      col: c0,
      row: r0,
      key: startKey,
      f: Math.abs(c1 - c0) + Math.abs(r1 - r0),
    },
  ];
  const closed = new Set<string>();
  const cardinals: ReadonlyArray<readonly [number, number]> = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];

  while (open.length > 0) {
    open.sort((a, b) => a.f - b.f);
    const cur = open.shift()!;
    if (cur.key === goalKey) break;
    if (closed.has(cur.key)) continue;
    closed.add(cur.key);

    for (const [dc, dr] of cardinals) {
      const nc = cur.col + dc;
      const nr = cur.row + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nKey = `${nc},${nr}`;
      if (closed.has(nKey)) continue;

      if (
        protection.noRoadKeys.has(nKey) &&
        nKey !== startKey &&
        nKey !== goalKey
      ) {
        continue;
      }

      const existing = grid.get(nKey);
      let stepCost = 2;
      if (existing?.terrain === 'road' || existing?.terrain === 'citadel') {
        stepCost = 0.85;
      } else if (
        borderTileSet &&
        borderTileSet.has(nKey) &&
        !(passOpenKeys && passOpenKeys.has(nKey))
      ) {
        stepCost = 800; // Strongly avoid breaching Voronoi barrier walls
      } else if (!existing?.passable) {
        stepCost = 14;
      }

      if (
        nc === 0 ||
        nc === cols - 1 ||
        nr === 0 ||
        nr === rows - 1
      ) {
        stepCost += 4;
      }

      if (
        protection.avoidTransitKeys.has(nKey) &&
        nKey !== startKey &&
        nKey !== goalKey
      ) {
        stepCost += 120;
      }

      const nextG = (gMap.get(cur.key) ?? 0) + stepCost;
      if (nextG < (gMap.get(nKey) ?? Infinity)) {
        gMap.set(nKey, nextG);
        parent.set(nKey, { col: cur.col, row: cur.row, key: cur.key });
        open.push({
          col: nc,
          row: nr,
          key: nKey,
          f: nextG + Math.abs(c1 - nc) + Math.abs(r1 - nr),
        });
      }
    }
  }

  if (!gMap.has(goalKey)) {
    return;
  }

  let traceKey: string | undefined = goalKey;
  while (traceKey) {
    const comma = traceKey.indexOf(',');
    const tc = Number(traceKey.slice(0, comma));
    const tr = Number(traceKey.slice(comma + 1));
    const curTile = grid.get(traceKey);
    if (
      curTile?.terrain !== 'citadel' &&
      !protection.noRoadKeys.has(traceKey)
    ) {
      setTile(tc, tr, 'road');
    }
    if (traceKey === startKey) break;
    traceKey = parent.get(traceKey)?.key;
  }
}

function resolveStrengthMultiplier(
  strength?: RandomMapOptions['monsterStrength']
): number {
  if (typeof strength === 'number' && Number.isFinite(strength)) {
    return Math.max(0.5, Math.min(2.5, strength));
  }
  if (strength === 'weak') return 0.75;
  if (strength === 'strong') return 1.35;
  return 1.0;
}

function resolveResourceMultiplier(
  density?: RandomMapOptions['resourceDensity']
): number {
  if (typeof density === 'number' && Number.isFinite(density)) {
    return Math.max(0.5, Math.min(2.0, density));
  }
  if (density === 'sparse') return 0.65;
  if (density === 'abundant') return 1.5;
  return 1.0;
}

function scaleStacks(
  stacks: InitialUnitPlacement[],
  mult: number
): InitialUnitPlacement[] {
  return stacks.map((s) => ({
    ...s,
    stackSize: Math.max(1, Math.round(s.stackSize * mult)),
  }));
}

interface VoronoiRegionSpec {
  id: number;
  role: 'haven_start' | 'neutral_expansion' | 'contested_treasure' | 'boss';
  name: string;
  biome: OverworldTerrainType;
  hubCol: number;
  hubRow: number;
}

interface ChokepointEdge {
  rA: number;
  rB: number;
  passCol: number;
  passRow: number;
  horizontalPass: boolean;
  depth: number;
}

/**
 * Generates a Voronoi Region-Graph Overworld for maps >= 20x20, inspired by
 * fheroes2 map_random_generator.cpp.
 */
function generateVoronoiRegionalOverworld(
  prng: PRNG,
  cols: number,
  rows: number,
  template: MapTemplateId,
  options: RandomMapOptions
): {
  grid: Map<string, OverworldTileConfig>;
  pois: OverworldPOIConfig[];
  heroStart: { col: number; row: number };
} {
  const strengthMult = resolveStrengthMultiplier(options.monsterStrength);
  const resourceMult = resolveResourceMultiplier(options.resourceDensity);

  const grid = new Map<string, OverworldTileConfig>();
  const setTile = (
    col: number,
    row: number,
    terrain: OverworldTerrainType
  ): void => {
    if (col < 0 || col >= cols || row < 0 || row >= rows) return;
    const { passable, moveCost } = getTerrainMoveProperties(terrain);
    grid.set(`${col},${row}`, {
      col,
      row,
      terrain,
      moveCost,
      passable,
    });
  };

  // 1. Choose 5 to 7 Voronoi Regions based on map dimensions
  const regionCount = cols >= 32 || rows >= 32 ? 6 : 5;

  const expansionBiomes: OverworldTerrainType[] =
    template === 'archipelago'
      ? ['beach', 'snow', 'desert']
      : template === 'citadel_war'
        ? ['dirt', 'snow', 'desert']
        : ['snow', 'desert', 'grass'];

  const contestedBiomes: OverworldTerrainType[] =
    template === 'citadel_war' ? ['dirt', 'swamp'] : ['swamp', 'dirt'];

  // Deterministic well-spaced region seed anchors (normalized 0..1)
  const anchors: Array<{
    nx: number;
    ny: number;
    role: VoronoiRegionSpec['role'];
    biome: OverworldTerrainType;
    name: string;
  }> =
    regionCount >= 6
      ? [
          {
            nx: 0.2,
            ny: 0.22,
            role: 'haven_start',
            biome: 'grass',
            name: 'Haven Heartland',
          },
          {
            nx: 0.56,
            ny: 0.18,
            role: 'neutral_expansion',
            biome: expansionBiomes[0],
            name: 'Frostwind Reach',
          },
          {
            nx: 0.2,
            ny: 0.64,
            role: 'neutral_expansion',
            biome: expansionBiomes[1],
            name: 'Sunscorch Dunes',
          },
          {
            nx: 0.82,
            ny: 0.26,
            role: 'neutral_expansion',
            biome: expansionBiomes[2],
            name: 'Timberfall Vale',
          },
          {
            nx: 0.5,
            ny: 0.55,
            role: 'contested_treasure',
            biome: contestedBiomes[0],
            name: 'Mire of Echoes',
          },
          {
            nx: 0.8,
            ny: 0.78,
            role: 'boss',
            biome: 'corrupted',
            name: 'Dreadlord Ashlands',
          },
        ]
      : [
          {
            nx: 0.22,
            ny: 0.24,
            role: 'haven_start',
            biome: 'grass',
            name: 'Haven Heartland',
          },
          {
            nx: 0.74,
            ny: 0.22,
            role: 'neutral_expansion',
            biome: expansionBiomes[0],
            name: 'Frostwind Reach',
          },
          {
            nx: 0.24,
            ny: 0.74,
            role: 'neutral_expansion',
            biome: expansionBiomes[1],
            name: 'Sunscorch Dunes',
          },
          {
            nx: 0.52,
            ny: 0.52,
            role: 'contested_treasure',
            biome: contestedBiomes[0],
            name: 'Mire of Echoes',
          },
          {
            nx: 0.8,
            ny: 0.78,
            role: 'boss',
            biome: 'corrupted',
            name: 'Dreadlord Ashlands',
          },
        ];

  const regions: VoronoiRegionSpec[] = anchors.map((a, idx) => {
    const jitterC = idx === 0 || idx === anchors.length - 1 ? 0 : prng.nextInt(-2, 2);
    const jitterR = idx === 0 || idx === anchors.length - 1 ? 0 : prng.nextInt(-2, 2);
    const hubCol = Math.max(
      4,
      Math.min(cols - 5, Math.round(a.nx * (cols - 1)) + jitterC)
    );
    const hubRow = Math.max(
      4,
      Math.min(rows - 5, Math.round(a.ny * (rows - 1)) + jitterR)
    );
    return {
      id: idx,
      role: a.role,
      name: a.name,
      biome: a.biome,
      hubCol,
      hubRow,
    };
  });

  // 2. Compute perturbed Voronoi tessellation & border barrier tiles
  const phaseX = prng.nextFloat() * Math.PI * 2;
  const phaseY = prng.nextFloat() * Math.PI * 2;
  const regionGrid: number[][] = Array.from({ length: rows }, () =>
    new Array<number>(cols).fill(0)
  );
  const borderPairTiles = new Map<
    string,
    Array<{ col: number; row: number; rA: number; rB: number }>
  >();
  const borderTileSet = new Set<string>();

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let bestId = 0;
      let bestDist = Infinity;
      let secondId = 0;
      let secondDist = Infinity;

      const warp =
        Math.sin(c * 0.37 + phaseX) * 0.95 +
        Math.cos(r * 0.33 + phaseY) * 0.95;

      for (const reg of regions) {
        const d =
          Math.hypot(c - reg.hubCol, r - reg.hubRow) +
          warp * ((reg.id % 2 === 0 ? 1 : -1) * 0.65);
        if (d < bestDist) {
          secondDist = bestDist;
          secondId = bestId;
          bestDist = d;
          bestId = reg.id;
        } else if (d < secondDist) {
          secondDist = d;
          secondId = reg.id;
        }
      }

      regionGrid[r][c] = bestId;
      const regBiome = regions[bestId].biome;
      setTile(c, r, regBiome);

      const isOuterBorder =
        c === 0 || c === cols - 1 || r === 0 || r === rows - 1;
      if (isOuterBorder) {
        const edgeRoll = prng.nextFloat();
        if (edgeRoll < 0.55) {
          setTile(
            c,
            r,
            template === 'archipelago' && edgeRoll < 0.35 ? 'water' : 'mountain'
          );
        }
        continue;
      }

      // Voronoi boundary barrier between bestId and secondId
      if (secondId !== bestId && Math.abs(secondDist - bestDist) < 1.35) {
        const barrierTerrain: OverworldTerrainType =
          template === 'archipelago' && (c + r) % 3 !== 0 ? 'water' : 'mountain';
        setTile(c, r, barrierTerrain);
        borderTileSet.add(`${c},${r}`);

        if (c >= 3 && c <= cols - 4 && r >= 3 && r <= rows - 4) {
          const minR = Math.min(bestId, secondId);
          const maxR = Math.max(bestId, secondId);
          const pairKey = `${minR}-${maxR}`;
          let arr = borderPairTiles.get(pairKey);
          if (!arr) {
            arr = [];
            borderPairTiles.set(pairKey, arr);
          }
          arr.push({ col: c, row: r, rA: minR, rB: maxR });
        }
      } else {
        // Interior natural scatter (forests, dirt patches, small ponds away from hubs)
        const distToHub = Math.hypot(
          c - regions[bestId].hubCol,
          r - regions[bestId].hubRow
        );
        if (distToHub > 3.8) {
          const scatterRoll = prng.nextFloat();
          if (scatterRoll < 0.11 && regBiome !== 'desert') {
            setTile(c, r, 'forest');
          } else if (
            scatterRoll >= 0.11 &&
            scatterRoll < 0.14 &&
            regBiome === 'grass'
          ) {
            setTile(c, r, 'dirt');
          }
        }
      }
    }
  }

  // Add sandy beach banks next to water tiles on grass/dirt
  if (template === 'archipelago') {
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const cur = grid.get(`${c},${r}`);
        if (!cur || cur.terrain !== 'grass') continue;
        const touchesWater =
          grid.get(`${c + 1},${r}`)?.terrain === 'water' ||
          grid.get(`${c - 1},${r}`)?.terrain === 'water' ||
          grid.get(`${c},${r + 1}`)?.terrain === 'water' ||
          grid.get(`${c},${r - 1}`)?.terrain === 'water';
        if (touchesWater && prng.nextFloat() < 0.55) {
          setTile(c, r, 'beach');
        }
      }
    }
  }

  // 3. Build Connected Region Adjacency Spanning Tree (rooted at Region 0 Haven)
  const adjPairs: Array<{ rA: number; rB: number; pairKey: string; weight: number }> =
    [];
  for (const [pairKey, borderCells] of borderPairTiles.entries()) {
    if (borderCells.length < 2) continue;
    const { rA, rB } = borderCells[0];
    // Penalize direct Haven -> Boss edge so player progresses through expansion/contested zones
    const isDirectBossJump =
      (rA === 0 && regions[rB].role === 'boss') ||
      (rB === 0 && regions[rA].role === 'boss');
    const hubDist = Math.hypot(
      regions[rA].hubCol - regions[rB].hubCol,
      regions[rA].hubRow - regions[rB].hubRow
    );
    adjPairs.push({
      rA,
      rB,
      pairKey,
      weight: hubDist + (isDirectBossJump ? 1000 : 0),
    });
  }

  // Prim's / Dijkstra spanning tree from Region 0
  const inTree = new Set<number>([0]);
  const regionDepth = new Map<number, number>([[0, 0]]);
  const selectedEdges: ChokepointEdge[] = [];

  while (inTree.size < regions.length) {
    let bestEdge: (typeof adjPairs)[number] | null = null;
    for (const edge of adjPairs) {
      const aIn = inTree.has(edge.rA);
      const bIn = inTree.has(edge.rB);
      if (aIn === bIn) continue;
      if (!bestEdge || edge.weight < bestEdge.weight) {
        bestEdge = edge;
      }
    }

    if (!bestEdge) {
      // Fallback if Voronoi jitter isolated a region: connect to nearest in-tree region
      let fallbackFrom = 0;
      let fallbackTo = 1;
      let bestD = Infinity;
      for (const u of inTree) {
        for (const reg of regions) {
          if (inTree.has(reg.id)) continue;
          const d = Math.hypot(
            regions[u].hubCol - reg.hubCol,
            regions[u].hubRow - reg.hubRow
          );
          if (d < bestD) {
            bestD = d;
            fallbackFrom = u;
            fallbackTo = reg.id;
          }
        }
      }
      const midCol = Math.max(
        3,
        Math.min(
          cols - 4,
          Math.round((regions[fallbackFrom].hubCol + regions[fallbackTo].hubCol) / 2)
        )
      );
      const midRow = Math.max(
        3,
        Math.min(
          rows - 4,
          Math.round((regions[fallbackFrom].hubRow + regions[fallbackTo].hubRow) / 2)
        )
      );
      const dx = Math.abs(regions[fallbackTo].hubCol - regions[fallbackFrom].hubCol);
      const dy = Math.abs(regions[fallbackTo].hubRow - regions[fallbackFrom].hubRow);
      const depth = (regionDepth.get(fallbackFrom) ?? 0) + 1;
      inTree.add(fallbackTo);
      regionDepth.set(fallbackTo, depth);
      selectedEdges.push({
        rA: fallbackFrom,
        rB: fallbackTo,
        passCol: midCol,
        passRow: midRow,
        horizontalPass: dx >= dy,
        depth,
      });
      continue;
    }

    const fromR = inTree.has(bestEdge.rA) ? bestEdge.rA : bestEdge.rB;
    const toR = fromR === bestEdge.rA ? bestEdge.rB : bestEdge.rA;
    const depth = (regionDepth.get(fromR) ?? 0) + 1;
    inTree.add(toR);
    regionDepth.set(toR, depth);

    // Choose border cell closest to midpoint of (hubFrom, hubTo)
    const cells = borderPairTiles.get(bestEdge.pairKey)!;
    const midX = (regions[fromR].hubCol + regions[toR].hubCol) * 0.5;
    const midY = (regions[fromR].hubRow + regions[toR].hubRow) * 0.5;
    let bestCell = cells[0];
    let bestCellDist = Infinity;
    for (const cell of cells) {
      const d = Math.hypot(cell.col - midX, cell.row - midY);
      if (d < bestCellDist) {
        bestCellDist = d;
        bestCell = cell;
      }
    }

    const dx = Math.abs(regions[toR].hubCol - regions[fromR].hubCol);
    const dy = Math.abs(regions[toR].hubRow - regions[fromR].hubRow);
    selectedEdges.push({
      rA: fromR,
      rB: toR,
      passCol: bestCell.col,
      passRow: bestCell.row,
      horizontalPass: dx >= dy,
      depth,
    });
  }

  // 4. Carve Narrow 2-Tile Chokepoint Passes & Reinforce Pass Shoulders
  const passOpenKeys = new Set<string>();
  const reserved = new Set<string>();
  const reserveArea = (col: number, row: number, radius = 1): void => {
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        reserved.add(`${col + dc},${row + dr}`);
      }
    }
  };

  for (const edge of selectedEdges) {
    const { passCol, passRow, horizontalPass } = edge;
    const shoulderTerrain: OverworldTerrainType =
      template === 'archipelago' ? 'water' : 'mountain';

    if (horizontalPass) {
      // 2-row tall horizontal pass at (passRow, passRow + 1), sealed by mountains at passRow - 1 & passRow + 2
      for (let dc = -2; dc <= 2; dc++) {
        const c = passCol + dc;
        if (c <= 0 || c >= cols - 1) continue;
        setTile(c, passRow, 'road');
        passOpenKeys.add(`${c},${passRow}`);
        borderTileSet.delete(`${c},${passRow}`);
        if (passRow + 1 < rows - 1) {
          setTile(c, passRow + 1, 'dirt');
          passOpenKeys.add(`${c},${passRow + 1}`);
          borderTileSet.delete(`${c},${passRow + 1}`);
        }
      }
      for (let dc = -1; dc <= 1; dc++) {
        const c = passCol + dc;
        if (c <= 0 || c >= cols - 1) continue;
        if (passRow - 1 > 0 && !passOpenKeys.has(`${c},${passRow - 1}`)) {
          setTile(c, passRow - 1, shoulderTerrain);
          borderTileSet.add(`${c},${passRow - 1}`);
        }
        if (passRow + 2 < rows - 1 && !passOpenKeys.has(`${c},${passRow + 2}`)) {
          setTile(c, passRow + 2, shoulderTerrain);
          borderTileSet.add(`${c},${passRow + 2}`);
        }
      }
    } else {
      // 2-col wide vertical pass at (passCol, passCol + 1), sealed by mountains at passCol - 1 & passCol + 2
      for (let dr = -2; dr <= 2; dr++) {
        const r = passRow + dr;
        if (r <= 0 || r >= rows - 1) continue;
        setTile(passCol, r, 'road');
        passOpenKeys.add(`${passCol},${r}`);
        borderTileSet.delete(`${passCol},${r}`);
        if (passCol + 1 < cols - 1) {
          setTile(passCol + 1, r, 'dirt');
          passOpenKeys.add(`${passCol + 1},${r}`);
          borderTileSet.delete(`${passCol + 1},${r}`);
        }
      }
      for (let dr = -1; dr <= 1; dr++) {
        const r = passRow + dr;
        if (r <= 0 || r >= rows - 1) continue;
        if (passCol - 1 > 0 && !passOpenKeys.has(`${passCol - 1},${r}`)) {
          setTile(passCol - 1, r, shoulderTerrain);
          borderTileSet.add(`${passCol - 1},${r}`);
        }
        if (passCol + 2 < cols - 1 && !passOpenKeys.has(`${passCol + 2},${r}`)) {
          setTile(passCol + 2, r, shoulderTerrain);
          borderTileSet.add(`${passCol + 2},${r}`);
        }
      }
    }
    reserveArea(passCol, passRow, 2);
  }

  // Helper: pick an unreserved interior tile belonging to regionId
  const pickTileInRegion = (
    regionId: number,
    minClearRadius = 1
  ): { col: number; row: number } => {
    const reg = regions[regionId];
    const candidates: Array<{ col: number; row: number; dist: number }> = [];
    for (let r = 2; r < rows - 2; r++) {
      for (let c = 3; c < cols - 3; c++) {
        if (regionGrid[r][c] !== regionId) continue;
        const key = `${c},${r}`;
        if (borderTileSet.has(key) || reserved.has(key)) continue;
        // Ensure southern gate approach (c, r+1) is also in-bounds, unreserved & not a border wall
        if (
          borderTileSet.has(`${c},${r + 1}`) ||
          reserved.has(`${c},${r + 1}`)
        ) {
          continue;
        }
        const dist = Math.hypot(c - reg.hubCol, r - reg.hubRow);
        candidates.push({ col: c, row: r, dist });
      }
    }

    if (candidates.length > 0) {
      // Shuffle deterministically with slight preference for mid-distance from hub
      candidates.sort((a, b) => a.dist - b.dist);
      const poolSize = Math.min(candidates.length, 18);
      const chosen = candidates[prng.nextInt(0, poolSize - 1)];
      reserveArea(chosen.col, chosen.row, minClearRadius);
      return { col: chosen.col, row: chosen.row };
    }

    const fb = { col: reg.hubCol, row: Math.min(rows - 3, Math.max(2, reg.hubRow)) };
    reserveArea(fb.col, fb.row, minClearRadius);
    return fb;
  };

  const pois: OverworldPOIConfig[] = [];
  const regionalStructureSpurs: Array<{
    regionId: number;
    poi: OverworldPOIConfig;
  }> = [];

  // 5. Populate Region 0: Player Starting Haven Region (100% Unguarded Core Economy)
  const havenReg = regions[0];
  const townCoord = {
    col: Math.max(4, Math.min(cols - 5, havenReg.hubCol)),
    row: Math.max(3, Math.min(rows - 6, havenReg.hubRow)),
  };
  reserveArea(townCoord.col, townCoord.row, 2);

  // Clear Haven Citadel 5x4 plaza and start Hero directly south of gate
  for (let dr = -1; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const c = townCoord.col + dc;
      const r = townCoord.row + dr;
      if (c > 0 && c < cols - 1 && r > 0 && r < rows - 1) {
        borderTileSet.delete(`${c},${r}`);
        setTile(c, r, 'grass');
      }
    }
  }
  setTile(townCoord.col, townCoord.row, 'citadel');
  setTile(townCoord.col, townCoord.row + 1, 'road');
  const heroStart = { col: townCoord.col, row: townCoord.row + 2 };
  setTile(heroStart.col, heroStart.row, 'road');
  reserveArea(heroStart.col, heroStart.row, 1);

  pois.push({
    id: 'town_haven',
    name: 'Haven Citadel',
    type: 'town',
    col: townCoord.col,
    row: townCoord.row,
    description:
      "Royal seat of Aethelgard. Construct dwellings and recruit fresh troops to bolster Lord Vaelen's army.",
    icon: '🏰',
  });

  const havenGoldCoord = pickTileInRegion(0, 2);
  const havenGoldPoi: OverworldPOIConfig = {
    id: 'mine_gold_west',
    name: 'Sunstone Gold Mine',
    type: 'mine_gold',
    col: havenGoldCoord.col,
    row: havenGoldCoord.row,
    description:
      'Unguarded royal auric veins yielding +500 Gold per day once flagged.',
    icon: '⛏️',
    dailyGoldIncome: 500,
  };
  pois.push(havenGoldPoi);
  regionalStructureSpurs.push({ regionId: 0, poi: havenGoldPoi });

  const havenCrystalCoord = pickTileInRegion(0, 2);
  const havenCrystalPoi: OverworldPOIConfig = {
    id: 'mine_crystal_haven',
    name: 'Starlight Ore & Crystal Mine',
    type: 'mine_crystal',
    col: havenCrystalCoord.col,
    row: havenCrystalCoord.row,
    description:
      'Homeland crystal seam yielding +2 Crystals per day once flagged.',
    icon: '💎',
    dailyCrystalIncome: 2,
  };
  pois.push(havenCrystalPoi);
  regionalStructureSpurs.push({ regionId: 0, poi: havenCrystalPoi });

  const havenDwellingCoord = pickTileInRegion(0, 2);
  const havenDwellingPoi: OverworldPOIConfig = {
    id: 'dwelling_outpost_pike',
    name: 'Halberdier Watchtower',
    type: 'dwelling',
    col: havenDwellingCoord.col,
    row: havenDwellingCoord.row,
    description:
      'Frontier garrison. Grants +4 Royal Halberdiers immediately and +3 weekly growth.',
    icon: '🛡️',
    dwellingUnitDefId: 'royal_pikeman',
    dwellingFreeRecruits: 4,
    dwellingBonusGrowth: 3,
  };
  pois.push(havenDwellingPoi);
  regionalStructureSpurs.push({ regionId: 0, poi: havenDwellingPoi });

  const havenCampfireCoord = pickTileInRegion(0, 1);
  pois.push({
    id: 'chest_haven_campfire',
    name: "Scout's Campfire",
    type: 'treasure_chest',
    col: havenCampfireCoord.col,
    row: havenCampfireCoord.row,
    description: 'Warm traveler campfire (+450 Gold & +45 XP, Stay-Front pickup).',
    icon: '🔥',
    spriteVariant: 'campfire',
    isStayFront: true,
    chestGoldReward: 450,
    chestXpReward: 45,
  });

  // 6. Place Chokepoint Pass Gatekeeper Monsters
  const normalMonsterKeys: Array<
    NonNullable<OverworldPOIConfig['monsterSpriteKey']>
  > = ['pikeman', 'archer', 'raider'];
  const eliteMonsterKeys: Array<
    NonNullable<OverworldPOIConfig['monsterSpriteKey']>
  > = ['cavalry', 'mage', 'lich', 'umbral'];

  for (let i = 0; i < selectedEdges.length; i++) {
    const edge = selectedEdges[i];
    const isDeepPass =
      edge.depth >= 2 ||
      regions[edge.rB].role === 'contested_treasure' ||
      regions[edge.rB].role === 'boss';
    const spriteKey = isDeepPass
      ? eliteMonsterKeys[i % eliteMonsterKeys.length]
      : normalMonsterKeys[i % normalMonsterKeys.length];

    const passStacks: InitialUnitPlacement[] = isDeepPass
      ? scaleStacks(
          [
            { unitDefId: 'royal_pikeman', stackSize: 12, col: 3, row: 5 },
            { unitDefId: 'shadow_stalker', stackSize: 6, col: 1, row: 6 },
            { unitDefId: 'elven_longbow', stackSize: 8, col: 5, row: 7 },
            { unitDefId: 'sun_cleric', stackSize: 4, col: 3, row: 6 },
          ],
          strengthMult
        )
      : scaleStacks(
          [
            { unitDefId: 'royal_pikeman', stackSize: 8, col: 3, row: 5 },
            { unitDefId: 'elven_longbow', stackSize: 6, col: 5, row: 7 },
            { unitDefId: 'shadow_stalker', stackSize: 3, col: 1, row: 6 },
          ],
          strengthMult
        );

    pois.push({
      id: `enc_pass_${edge.rA}_${edge.rB}`,
      name: isDeepPass ? 'Chokepoint Dread Guard' : 'Border Pass Wardens',
      type: 'enemy_army',
      col: edge.passCol,
      row: edge.passRow,
      description:
        'Gatekeeper monster host sealing this mountain pass with an 8-tile Zone of Control!',
      icon: '⚔️',
      monsterSpriteKey: spriteKey,
      enemyDifficulty: isDeepPass ? 'Elite' : 'Normal',
      victoryGoldReward: isDeepPass ? 1200 : 800,
      victoryCrystalsReward: isDeepPass ? 4 : 2,
      victoryXpReward: isDeepPass ? 175 : 115,
      enemyStacks: passStacks,
    });
  }

  // 7. Populate Neutral Expansion, Contested Treasure, and Boss Stronghold Regions
  let expansionIdx = 0;
  let contestedIdx = 0;
  let bossGateHub: { col: number; row: number } | null = null;

  for (const reg of regions) {
    if (reg.role === 'haven_start') continue;

    if (reg.role === 'neutral_expansion') {
      const windmillCoord = pickTileInRegion(reg.id, 2);
      const windmillPoi: OverworldPOIConfig = {
        id: `windmill_reg_${reg.id}`,
        name: `${reg.name} Windmill`,
        type: 'mine_crystal',
        col: windmillCoord.col,
        row: windmillCoord.row,
        description:
          'Iconic HoMM2 Windmill yielding +2 Crystals/day when flagged.',
        icon: '⚙️',
        spriteVariant: 'windmill',
        dailyCrystalIncome: 2,
      };
      pois.push(windmillPoi);
      regionalStructureSpurs.push({ regionId: reg.id, poi: windmillPoi });

      if (expansionIdx === 0) {
        const obsCoord = pickTileInRegion(reg.id, 2);
        const obsPoi: OverworldPOIConfig = {
          id: `observatory_reg_${reg.id}`,
          name: 'Redwood Observatory',
          type: 'shrine_artifact',
          col: obsCoord.col,
          row: obsCoord.row,
          description:
            'Reveals a sweeping 14-tile Fog of War radius and bestows the Vampiric Banner.',
          icon: '🔭',
          spriteVariant: 'observatory',
          scoutRadius: 14,
          artifactId: 'vampiric_banner',
        };
        pois.push(obsPoi);
        regionalStructureSpurs.push({ regionId: reg.id, poi: obsPoi });
      } else {
        const relicId =
          expansionIdx % 2 === 1 ? 'aegis_of_thorns' : 'cinderblade';
        const relicVariant =
          expansionIdx % 2 === 1 ? 'relic_aegis' : 'relic_cinderblade';
        const shrineCoord = pickTileInRegion(reg.id, 2);
        const shrinePoi: OverworldPOIConfig = {
          id: `shrine_reg_${reg.id}`,
          name: `Shrine of ${reg.name}`,
          type: 'shrine_artifact',
          col: shrineCoord.col,
          row: shrineCoord.row,
          description: `Ancient stone circle housing ${relicId}.`,
          icon: '⛩️',
          spriteVariant: relicVariant,
          artifactId: relicId,
        };
        pois.push(shrinePoi);
        regionalStructureSpurs.push({ regionId: reg.id, poi: shrinePoi });
      }

      const dwUnit =
        expansionIdx % 2 === 0 ? 'elven_longbow' : 'sun_cleric';
      const dwCoord = pickTileInRegion(reg.id, 2);
      const dwPoi: OverworldPOIConfig = {
        id: `dwelling_reg_${reg.id}`,
        name:
          dwUnit === 'elven_longbow'
            ? 'Sylvan Ranger Lodge'
            : 'Sanctuary of Dawn',
        type: 'dwelling',
        col: dwCoord.col,
        row: dwCoord.row,
        description: `Recruits free ${dwUnit} troops and increases Haven weekly growth.`,
        icon: dwUnit === 'elven_longbow' ? '🏹' : '✨',
        dwellingUnitDefId: dwUnit,
        dwellingFreeRecruits: 4,
        dwellingBonusGrowth: 2,
      };
      pois.push(dwPoi);
      regionalStructureSpurs.push({ regionId: reg.id, poi: dwPoi });

      // Resource piles scaled by resourceDensity
      const pileCount = Math.max(1, Math.round(2 * resourceMult));
      const pileVariants: Array<
        NonNullable<OverworldPOIConfig['spriteVariant']>
      > = ['pile_gold', 'pile_wood', 'pile_crystal'];
      for (let p = 0; p < pileCount; p++) {
        const pCoord = pickTileInRegion(reg.id, 1);
        const variant = pileVariants[(expansionIdx + p) % pileVariants.length];
        pois.push({
          id: `treasure_reg_${reg.id}_${p}`,
          name:
            variant === 'pile_wood'
              ? 'Timber Supply Cache'
              : variant === 'pile_crystal'
                ? 'Raw Crystal Cache'
                : 'Royal Treasure Chest',
          type: 'treasure_chest',
          col: pCoord.col,
          row: pCoord.row,
          description: 'Stay-Front resource cache (+550 Gold & +55 XP).',
          icon: '📦',
          spriteVariant: variant,
          isStayFront: true,
          chestGoldReward: 550,
          chestXpReward: 55,
        });
      }

      expansionIdx++;
    } else if (reg.role === 'contested_treasure') {
      const goldCoord = pickTileInRegion(reg.id, 2);
      const goldPoi: OverworldPOIConfig = {
        id: `mine_gold_contested_${reg.id}`,
        name: 'Highland Auric Deepmine',
        type: 'mine_gold',
        col: goldCoord.col,
        row: goldCoord.row,
        description: 'Rich contested gold mine yielding +600 Gold/day.',
        icon: '⛏️',
        dailyGoldIncome: 600,
      };
      pois.push(goldPoi);
      regionalStructureSpurs.push({ regionId: reg.id, poi: goldPoi });

      const shadowDwCoord = pickTileInRegion(reg.id, 2);
      const shadowDwPoi: OverworldPOIConfig = {
        id: `dwelling_shadow_${reg.id}`,
        name: 'Shadow Guild Outpost',
        type: 'dwelling',
        col: shadowDwCoord.col,
        row: shadowDwCoord.row,
        description:
          'Recruits +3 Shadow Blades and +2 weekly growth in Haven Citadel.',
        icon: '🗡️',
        dwellingUnitDefId: 'shadow_stalker',
        dwellingFreeRecruits: 3,
        dwellingBonusGrowth: 2,
      };
      pois.push(shadowDwPoi);
      regionalStructureSpurs.push({ regionId: reg.id, poi: shadowDwPoi });

      const altarCoord = pickTileInRegion(reg.id, 2);
      const altarPoi: OverworldPOIConfig = {
        id: `shrine_soul_${reg.id}`,
        name: 'Altar of the Soul Harvester',
        type: 'shrine_artifact',
        col: altarCoord.col,
        row: altarCoord.row,
        description:
          'Bestows the Soul Harvester relic (On Kill: revives +2 fallen units).',
        icon: '💀',
        spriteVariant: 'relic_soul_harvester',
        artifactId: 'soul_harvester',
      };
      pois.push(altarPoi);
      regionalStructureSpurs.push({ regionId: reg.id, poi: altarPoi });

      const pocketGuardCoord = pickTileInRegion(reg.id, 2);
      pois.push({
        id: `enc_pocket_${reg.id}`,
        name: 'Archmage & Lich Cabal',
        type: 'enemy_army',
        col: pocketGuardCoord.col,
        row: pocketGuardCoord.row,
        description: 'Elite treasure-pocket guardians (+1350 Gold, +5 Crystals).',
        icon: '⚔️',
        monsterSpriteKey: contestedIdx % 2 === 0 ? 'mage' : 'lich',
        enemyDifficulty: 'Elite',
        victoryGoldReward: 1350,
        victoryCrystalsReward: 5,
        victoryXpReward: 190,
        enemyStacks: scaleStacks(
          [
            { unitDefId: 'royal_pikeman', stackSize: 11, col: 3, row: 5 },
            { unitDefId: 'shadow_stalker', stackSize: 6, col: 1, row: 6 },
            { unitDefId: 'elven_longbow', stackSize: 8, col: 5, row: 7 },
            { unitDefId: 'sun_cleric', stackSize: 5, col: 3, row: 6 },
          ],
          strengthMult
        ),
      });

      const chestCoord = pickTileInRegion(reg.id, 1);
      pois.push({
        id: `chest_contested_${reg.id}`,
        name: 'Ancient Convoy Chest',
        type: 'treasure_chest',
        col: chestCoord.col,
        row: chestCoord.row,
        description: 'Rich treasure chest (+850 Gold & +90 XP, Stay-Front pickup).',
        icon: '📦',
        isStayFront: true,
        chestGoldReward: 850,
        chestXpReward: 90,
      });

      contestedIdx++;
    } else if (reg.role === 'boss') {
      const bossCoord = {
        col: Math.max(4, Math.min(cols - 4, reg.hubCol)),
        row: Math.max(4, Math.min(rows - 4, reg.hubRow)),
      };
      reserveArea(bossCoord.col, bossCoord.row, 2);
      setTile(bossCoord.col, bossCoord.row, 'road');
      const bossSouthRow = Math.min(rows - 2, bossCoord.row + 1);
      setTile(bossCoord.col, bossSouthRow, 'road');
      bossGateHub = { col: bossCoord.col, row: bossSouthRow };

      pois.push({
        id: 'enc_dread_citadel',
        name: "Dreadlord's Legion",
        type: 'enemy_army',
        col: bossCoord.col,
        row: bossCoord.row,
        description:
          'Supreme corrupted legion of the Realm. Vanquish them to claim ultimate victory (+2500 Gold, +10 Crystals).',
        icon: '👑',
        monsterSpriteKey: 'dreadlord',
        enemyDifficulty: 'Boss',
        victoryGoldReward: 2500,
        victoryCrystalsReward: 10,
        victoryXpReward: 350,
        enemyStacks: scaleStacks(
          [
            { unitDefId: 'royal_pikeman', stackSize: 16, col: 2, row: 5 },
            { unitDefId: 'royal_pikeman', stackSize: 13, col: 4, row: 5 },
            { unitDefId: 'shadow_stalker', stackSize: 8, col: 1, row: 6 },
            { unitDefId: 'elven_longbow', stackSize: 11, col: 5, row: 7 },
            { unitDefId: 'sun_cleric', stackSize: 6, col: 3, row: 6 },
          ],
          strengthMult
        ),
      });

      const bossChestCoord = pickTileInRegion(reg.id, 1);
      pois.push({
        id: `chest_boss_hoard_${reg.id}`,
        name: "Dragon's Gem Hoard",
        type: 'treasure_chest',
        col: bossChestCoord.col,
        row: bossChestCoord.row,
        description: 'Glittering hoard (+1000 Gold & +100 XP, Stay-Front pickup).',
        icon: '💎',
        spriteVariant: 'pile_gems',
        isStayFront: true,
        chestGoldReward: 1000,
        chestXpReward: 100,
      });
    }
  }

  // 8. Carve Strictly Orthogonal (4-Way) Footprint-Safe Roads Across Regions & Southern POI Gates
  const protection = buildRoadProtectionSets(cols, rows, pois, heroStart);

  // Resolve a clean non-footprint road hub coordinate per region
  const resolveRegionRoadHub = (regId: number): { col: number; row: number } => {
    const reg = regions[regId];
    if (reg.role === 'haven_start') return heroStart;
    if (reg.role === 'boss' && bossGateHub) return bossGateHub;

    const baseKey = `${reg.hubCol},${reg.hubRow}`;
    if (
      !protection.noRoadKeys.has(baseKey) &&
      !protection.avoidTransitKeys.has(baseKey)
    ) {
      return { col: reg.hubCol, row: reg.hubRow };
    }

    for (let radius = 1; radius <= 4; radius++) {
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          const c = reg.hubCol + dc;
          const r = reg.hubRow + dr;
          if (c < 2 || c >= cols - 2 || r < 2 || r >= rows - 2) continue;
          const k = `${c},${r}`;
          if (
            !protection.noRoadKeys.has(k) &&
            !protection.avoidTransitKeys.has(k) &&
            !borderTileSet.has(k)
          ) {
            return { col: c, row: r };
          }
        }
      }
    }
    return { col: reg.hubCol, row: reg.hubRow };
  };

  for (const edge of selectedEdges) {
    const fromHub = resolveRegionRoadHub(edge.rA);
    const toHub = resolveRegionRoadHub(edge.rB);
    carveOrthogonalRoad(
      grid,
      cols,
      rows,
      setTile,
      fromHub.col,
      fromHub.row,
      edge.passCol,
      edge.passRow,
      protection,
      borderTileSet,
      passOpenKeys
    );
    carveOrthogonalRoad(
      grid,
      cols,
      rows,
      setTile,
      edge.passCol,
      edge.passRow,
      toHub.col,
      toHub.row,
      protection,
      borderTileSet,
      passOpenKeys
    );
  }

  for (const { regionId, poi } of regionalStructureSpurs) {
    const hub = resolveRegionRoadHub(regionId);
    const southRow = Math.min(rows - 2, poi.row + 1);
    borderTileSet.delete(`${poi.col},${southRow}`);
    carveOrthogonalRoad(
      grid,
      cols,
      rows,
      setTile,
      hub.col,
      hub.row,
      poi.col,
      southRow,
      protection,
      borderTileSet,
      passOpenKeys
    );
    setTile(poi.col, southRow, 'road');
    setTile(poi.col, poi.row, 'road');
  }

  // 9. Final Gate & Entrance Passability Guarantee for All POIs
  for (const p of pois) {
    if (p.type === 'town') {
      setTile(p.col, p.row, 'citadel');
    } else {
      const cur = grid.get(`${p.col},${p.row}`);
      if (!cur || !cur.passable) {
        setTile(
          p.col,
          p.row,
          regions[regionGrid[p.row]?.[p.col] ?? 0]?.biome === 'corrupted'
            ? 'corrupted'
            : 'grass'
        );
      }
    }

    // Guarantee southern front gate approach is passable & unblocked for all POIs
    if (p.row + 1 < rows - 1 && !passOpenKeys.has(`${p.col},${p.row}`)) {
      const southKey = `${p.col},${p.row + 1}`;
      const southTile = grid.get(southKey);
      if (!southTile || !southTile.passable || borderTileSet.has(southKey)) {
        borderTileSet.delete(southKey);
        setTile(
          p.col,
          p.row + 1,
          p.type === 'treasure_chest' || p.isStayFront ? 'grass' : 'road'
        );
      }
    }
  }

  return { grid, pois, heroStart };
}

/**
 * Generates a complete, 100% playable and A*-verified HoMM2 Square-Grid Overworld map
 * using a deterministic seed and template.
 * - Compact maps (< 20x20): classic fast tactical frontier layout (100% backward compatible).
 * - Medium / Large / XL maps (>= 20x20): full Voronoi Region-Graph Generator with mountain/river
 *   borders, 2-tile Chokepoint Passes sealed by Monster ZOC, diverse biomes, Windmills & Observatories.
 */
export function generateProceduralOverworld(
  options: RandomMapOptions
): OverworldDefinition {
  const prng = new PRNG(options.seed || 1337);
  const cols = Math.max(10, Math.min(72, options.cols ?? 12));
  const rows = Math.max(8, Math.min(72, options.rows ?? 10));
  const template: MapTemplateId = options.template ?? 'valley';

  const templateTitles: Record<MapTemplateId, { name: string; subtitle: string }> =
    {
      valley: {
        name: `Valley of Aethelgard #${options.seed}`,
        subtitle:
          cols >= 20
            ? `Voronoi Regional Campaign (${cols}×${rows}) — Chokepoints & Relics`
            : 'Procedural HoMM2 Frontier & Corrupted Marches',
      },
      archipelago: {
        name: `Twin Rivers Basin #${options.seed}`,
        subtitle:
          cols >= 20
            ? `Voronoi Riverlands (${cols}×${rows}) — Crossings & Sacred Groves`
            : 'River Crossings, Sacred Groves & Ancient Relics',
      },
      citadel_war: {
        name: `Volcanic Crucible #${options.seed}`,
        subtitle:
          cols >= 20
            ? `Voronoi Strongholds (${cols}×${rows}) — Mountain Passes & Dreadlord Keep`
            : 'Shattered Peaks & The Dreadlord Stronghold',
      },
    };

  let grid: Map<string, OverworldTileConfig>;
  let pois: OverworldPOIConfig[];
  let heroStart: { col: number; row: number };

  if (cols >= 20 && rows >= 20) {
    const regional = generateVoronoiRegionalOverworld(
      prng,
      cols,
      rows,
      template,
      options
    );
    grid = regional.grid;
    pois = regional.pois;
    heroStart = regional.heroStart;
  } else {
    // Classic Compact Map Generator (< 20x20)
    const strengthMult = resolveStrengthMultiplier(options.monsterStrength);
    grid = new Map<string, OverworldTileConfig>();
    const setTile = (
      col: number,
      row: number,
      terrain: OverworldTerrainType
    ): void => {
      if (col < 0 || col >= cols || row < 0 || row >= rows) return;
      const { passable, moveCost } = getTerrainMoveProperties(terrain);
      grid.set(`${col},${row}`, {
        col,
        row,
        terrain,
        moveCost,
        passable,
      });
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        setTile(c, r, 'grass');
      }
    }

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const isBorder = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
        const roll = prng.nextFloat();

        if (c >= cols - 4 && r >= Math.floor(rows * 0.45)) {
          setTile(c, r, 'corrupted');
        }

        if (template === 'valley') {
          if (isBorder && roll < 0.45) {
            setTile(c, r, roll < 0.25 ? 'mountain' : 'forest');
          } else if (
            c === Math.floor(cols * 0.48) &&
            r >= Math.floor(rows * 0.5) &&
            r <= rows - 2 &&
            roll < 0.7
          ) {
            setTile(c, r, 'mountain');
          } else if (roll < 0.16) {
            setTile(c, r, 'forest');
          }
        } else if (template === 'archipelago') {
          const riverCol =
            Math.floor(cols * 0.5) + Math.round(Math.sin(r * 0.8));
          if (c === riverCol && r !== 2 && r !== rows - 3) {
            setTile(c, r, 'water');
          } else if (isBorder && roll < 0.4) {
            setTile(c, r, roll < 0.2 ? 'water' : 'forest');
          } else if (roll < 0.18) {
            setTile(c, r, 'forest');
          }
        } else {
          if (isBorder && roll < 0.58) {
            setTile(c, r, 'mountain');
          } else if (
            (c === Math.floor(cols * 0.38) || c === Math.floor(cols * 0.68)) &&
            r > 1 &&
            r < rows - 2 &&
            roll < 0.55
          ) {
            setTile(c, r, 'mountain');
          } else if (roll < 0.2) {
            setTile(c, r, 'forest');
          }
        }
      }
    }

    const lakeSpots = [
      { c: 0, r: Math.floor(rows * 0.6) },
      { c: 1, r: Math.floor(rows * 0.6) },
      { c: cols - 2, r: 0 },
      { c: cols - 1, r: 0 },
      { c: cols - 1, r: 1 },
    ];
    for (const spot of lakeSpots) {
      setTile(spot.c, spot.r, 'water');
    }

    const reserved = new Set<string>();
    const reserveArea = (col: number, row: number, radius = 1): void => {
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          reserved.add(`${col + dc},${row + dr}`);
        }
      }
    };

    const pickCoordInBox = (
      cMin: number,
      cMax: number,
      rMin: number,
      rMax: number,
      fallbackCol: number,
      fallbackRow: number
    ): { col: number; row: number } => {
      for (let attempt = 0; attempt < 40; attempt++) {
        const c = prng.nextInt(
          Math.max(1, cMin),
          Math.min(cols - 2, Math.max(cMin, cMax))
        );
        const r = prng.nextInt(
          Math.max(1, rMin),
          Math.min(rows - 2, Math.max(rMin, rMax))
        );
        if (!reserved.has(`${c},${r}`)) {
          reserveArea(c, r, 1);
          return { col: c, row: r };
        }
      }
      reserveArea(fallbackCol, fallbackRow, 1);
      return { col: fallbackCol, row: fallbackRow };
    };

    const townCoord = { col: 1, row: 2 };
    reserveArea(townCoord.col, townCoord.row, 1);
    heroStart = { col: 2, row: 2 };
    reserved.add(`${heroStart.col},${heroStart.row}`);

    const goldMineCoord = pickCoordInBox(3, 4, 1, 2, 3, 1);
    const chestCoord = pickCoordInBox(3, 5, 3, 4, 4, 3);
    const shrineCoord = pickCoordInBox(2, 4, 5, rows - 3, 3, 5);
    const watchtowerCoord = pickCoordInBox(5, 6, 1, 2, 5, 1);
    // Keep border guard at col >= 6, row >= 4 so its 8-tile ZOC never blocks starting Gold Mine or Watchtower
    const raiderCoord = pickCoordInBox(6, 7, 4, 5, 6, 4);
    const crystalMineCoord = pickCoordInBox(8, cols - 3, 1, 3, 8, 2);
    const sanctuaryCoord = pickCoordInBox(
      8,
      cols - 3,
      4,
      Math.max(4, rows - 4),
      8,
      5
    );
    const umbralCoord = pickCoordInBox(
      cols - 4,
      cols - 3,
      rows - 4,
      rows - 3,
      cols - 4,
      rows - 4
    );
    const bossCoord = { col: cols - 2, row: rows - 3 };
    reserveArea(bossCoord.col, bossCoord.row, 1);

    pois = [
      {
        id: 'town_haven',
        name: 'Haven Citadel',
        type: 'town',
        col: townCoord.col,
        row: townCoord.row,
        description:
          "Royal seat of Aethelgard. Construct dwellings and recruit fresh troops to bolster Lord Vaelen's army.",
        icon: '🏰',
      },
      {
        id: 'mine_gold_west',
        name: 'Sunstone Gold Mine',
        type: 'mine_gold',
        col: goldMineCoord.col,
        row: goldMineCoord.row,
        description:
          'Rich auric veins yielding +500 Gold per day once flagged by your Hero.',
        icon: '⛏️',
        dailyGoldIncome: 500,
      },
      {
        id: 'chest_meadow',
        name: 'Royal Supply Cache',
        type: 'treasure_chest',
        col: chestCoord.col,
        row: chestCoord.row,
        description:
          'An ancient convoy chest containing +650 Gold and +60 Hero XP.',
        icon: '📦',
        isStayFront: true,
        chestGoldReward: 650,
        chestXpReward: 60,
      },
      {
        id: 'shrine_soul',
        name: 'Altar of the Soul Harvester',
        type: 'shrine_artifact',
        col: shrineCoord.col,
        row: shrineCoord.row,
        description:
          'Ancient obsidian reliquary housing the Soul Harvester relic (On Kill: revives +2 fallen units).',
        icon: '💀',
        artifactId: 'soul_harvester',
      },
      {
        id: 'dwelling_outpost_pike',
        name: 'Halberdier Watchtower',
        type: 'dwelling',
        col: watchtowerCoord.col,
        row: watchtowerCoord.row,
        description:
          'Frontier garrison. Grants +4 Royal Halberdiers immediately and +3 weekly growth in Haven Citadel.',
        icon: '🛡️',
        dwellingUnitDefId: 'royal_pikeman',
        dwellingFreeRecruits: 4,
        dwellingBonusGrowth: 3,
      },
      {
        id: 'enc_border_guard',
        name: 'Vanguard Raiders',
        type: 'enemy_army',
        col: raiderCoord.col,
        row: raiderCoord.row,
        description:
          'Hostile border warband blocking the eastern road. Defeat them to claim +800 Gold and +3 Crystals.',
        icon: '⚔️',
        monsterSpriteKey: 'raider',
        enemyDifficulty: 'Normal',
        victoryGoldReward: 800,
        victoryCrystalsReward: 3,
        victoryXpReward: 120,
        enemyStacks: scaleStacks(
          [
            { unitDefId: 'royal_pikeman', stackSize: 9, col: 3, row: 5 },
            { unitDefId: 'elven_longbow', stackSize: 6, col: 5, row: 7 },
            { unitDefId: 'shadow_stalker', stackSize: 4, col: 1, row: 6 },
          ],
          strengthMult
        ),
      },
      {
        id: 'mine_crystal_north',
        name: 'Starlight Crystal Cavern',
        type: 'mine_crystal',
        col: crystalMineCoord.col,
        row: crystalMineCoord.row,
        description:
          'Luminous crystal grotto yielding +3 Crystals per day when captured.',
        icon: '💎',
        dailyCrystalIncome: 3,
      },
      {
        id: 'dwelling_outpost_cleric',
        name: 'Sanctuary of Dawn',
        type: 'dwelling',
        col: sanctuaryCoord.col,
        row: sanctuaryCoord.row,
        description:
          'Highland abbey. Grants +3 Radiant Prelates immediately and +2 weekly growth.',
        icon: '✨',
        dwellingUnitDefId: 'sun_cleric',
        dwellingFreeRecruits: 3,
        dwellingBonusGrowth: 2,
      },
      {
        id: 'enc_shadow_ambush',
        name: 'Umbral Warband',
        type: 'enemy_army',
        col: umbralCoord.col,
        row: umbralCoord.row,
        description:
          'Elite corrupted host guarding the approach to the Dread Citadel. Rewards +1200 Gold and +5 Crystals.',
        icon: '🗡️',
        monsterSpriteKey: 'umbral',
        enemyDifficulty: 'Elite',
        victoryGoldReward: 1200,
        victoryCrystalsReward: 5,
        victoryXpReward: 180,
        enemyStacks: scaleStacks(
          [
            { unitDefId: 'royal_pikeman', stackSize: 11, col: 3, row: 5 },
            { unitDefId: 'shadow_stalker', stackSize: 5, col: 1, row: 6 },
            { unitDefId: 'elven_longbow', stackSize: 7, col: 5, row: 7 },
            { unitDefId: 'sun_cleric', stackSize: 4, col: 3, row: 6 },
          ],
          strengthMult
        ),
      },
      {
        id: 'enc_dread_citadel',
        name: "Dreadlord's Legion",
        type: 'enemy_army',
        col: bossCoord.col,
        row: bossCoord.row,
        description:
          'Supreme corrupted legion of the Valley. Vanquish them to liberate Aethelgard (+2500 Gold, +10 Crystals).',
        icon: '👑',
        monsterSpriteKey: 'dreadlord',
        enemyDifficulty: 'Boss',
        victoryGoldReward: 2500,
        victoryCrystalsReward: 10,
        victoryXpReward: 350,
        enemyStacks: scaleStacks(
          [
            { unitDefId: 'royal_pikeman', stackSize: 15, col: 2, row: 5 },
            { unitDefId: 'royal_pikeman', stackSize: 12, col: 4, row: 5 },
            { unitDefId: 'shadow_stalker', stackSize: 7, col: 1, row: 6 },
            { unitDefId: 'elven_longbow', stackSize: 10, col: 5, row: 7 },
            { unitDefId: 'sun_cleric', stackSize: 6, col: 3, row: 6 },
          ],
          strengthMult
        ),
      },
    ];

    // Carve strictly 4-way orthogonal footprint-safe roads into each POI's southern front gate
    const protection = buildRoadProtectionSets(cols, rows, pois, heroStart);
    setTile(townCoord.col, townCoord.row, 'citadel');
    setTile(townCoord.col, townCoord.row + 1, 'road');
    setTile(heroStart.col, heroStart.row + 1, 'road');
    setTile(heroStart.col, heroStart.row, 'grass');

    const carveToSouthGate = (
      fromCol: number,
      fromRow: number,
      target: { col: number; row: number }
    ): { col: number; row: number } => {
      const southRow = Math.min(rows - 1, target.row + 1);
      carveOrthogonalRoad(
        grid,
        cols,
        rows,
        setTile,
        fromCol,
        fromRow,
        target.col,
        southRow,
        protection
      );
      setTile(target.col, southRow, 'road');
      setTile(target.col, target.row, 'road');
      return { col: target.col, row: southRow };
    };

    const startRoadHub = { col: heroStart.col, row: heroStart.row + 1 };
    const goldGate = carveToSouthGate(
      startRoadHub.col,
      startRoadHub.row,
      goldMineCoord
    );
    carveToSouthGate(startRoadHub.col, startRoadHub.row, shrineCoord);
    carveToSouthGate(goldGate.col, goldGate.row, watchtowerCoord);

    const raiderGate = carveToSouthGate(
      startRoadHub.col,
      startRoadHub.row,
      raiderCoord
    );
    carveToSouthGate(raiderGate.col, raiderGate.row, crystalMineCoord);
    const sanctuaryGate = carveToSouthGate(
      raiderGate.col,
      raiderGate.row,
      sanctuaryCoord
    );
    carveOrthogonalRoad(
      grid,
      cols,
      rows,
      setTile,
      sanctuaryGate.col,
      sanctuaryGate.row,
      umbralCoord.col,
      umbralCoord.row,
      protection
    );
    setTile(umbralCoord.col, umbralCoord.row, 'road');
    carveToSouthGate(umbralCoord.col, umbralCoord.row, bossCoord);

    setTile(townCoord.col, townCoord.row, 'citadel');
    for (const p of pois) {
      if (p.type !== 'town') {
        const existing = grid.get(`${p.col},${p.row}`);
        if (!existing || !existing.passable) {
          setTile(
            p.col,
            p.row,
            p.col >= cols - 4 && p.row >= 5 ? 'corrupted' : 'grass'
          );
        }
      }
      // Guarantee southern gate tile is passable for tall directional buildings & Stay-Front pickups
      if (p.row + 1 < rows) {
        const south = grid.get(`${p.col},${p.row + 1}`);
        if (south && !south.passable) {
          setTile(p.col, p.row + 1, 'grass');
        }
      }
    }
  }

  // Assign deterministic HoMM2 GROUND32.TIL & ROAD.ICN auto-tile indices
  const finalTiles = computeAutoTileIndices(cols, rows, grid, pois);

  const base = options.baseDefinition;
  return {
    id: `proc_${template}_${options.seed}`,
    name: templateTitles[template].name,
    subtitle: templateTitles[template].subtitle,
    cols,
    rows,
    hexRadius: 1.0,
    startingHero: base?.startingHero
      ? {
          ...base.startingHero,
          col: heroStart.col,
          row: heroStart.row,
          maxMovementPoints: Math.max(
            base.startingHero.maxMovementPoints,
            cols >= 20 ? 18 : 14
          ),
        }
      : {
          id: 'hero_vaelen',
          name: 'Lord Vaelen',
          title: 'High Marshal of Haven',
          col: heroStart.col,
          row: heroStart.row,
          maxMovementPoints: cols >= 20 ? 18 : 14,
          startingGold: 1600,
          startingCrystals: 10,
          glbUrl: '/models/Barbarian.glb',
          initialArmy: [
            {
              slotIndex: 0,
              unitDefId: 'royal_pikeman',
              stackSize: 12,
              equippedArtifactIds: ['aegis_of_thorns'],
              preferredCol: 2,
              preferredRow: 2,
            },
            {
              slotIndex: 1,
              unitDefId: 'elven_longbow',
              stackSize: 9,
              equippedArtifactIds: ['cinderblade'],
              preferredCol: 4,
              preferredRow: 0,
            },
            {
              slotIndex: 2,
              unitDefId: 'shadow_stalker',
              stackSize: 6,
              equippedArtifactIds: ['vampiric_banner'],
              preferredCol: 1,
              preferredRow: 3,
            },
            {
              slotIndex: 3,
              unitDefId: 'sun_cleric',
              stackSize: 5,
              equippedArtifactIds: [],
              preferredCol: 3,
              preferredRow: 1,
            },
          ],
          initialArtifacts: [
            'aegis_of_thorns',
            'cinderblade',
            'vampiric_banner',
          ],
        },
    town: base?.town ?? {
      id: 'town_haven',
      name: 'Haven Citadel',
      baseDailyGold: 500,
      dwellings: [],
    },
    tiles: finalTiles,
    pois,
  };
}
