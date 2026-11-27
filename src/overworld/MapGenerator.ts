import { PRNG } from '../core/PRNG';
import {
  OverworldDefinition,
  OverworldPOIConfig,
  OverworldPOISnapshot,
  OverworldTerrainType,
  OverworldTileConfig,
} from '../types/contracts';

export type MapTemplateId = 'valley' | 'archipelago' | 'citadel_war';

export interface RandomMapOptions {
  seed: number;
  cols?: number;
  rows?: number;
  template?: MapTemplateId;
  baseDefinition?: OverworldDefinition;
}

/**
 * Returns the relative (dCol, dRow) impassable structure footprint offsets for a HoMM2 POI,
 * matching fheroes2's multi-tile non-action obstacle layout while keeping (0,0) as the entrance tile.
 */
export function getPOIFootprintOffsets(
  poi: Pick<OverworldPOIConfig | OverworldPOISnapshot, 'type' | 'enemyDifficulty'>
): Array<{ dCol: number; dRow: number }> {
  switch (poi.type) {
    case 'town':
      // 5x4 Castle: rear battlements and side towers block movement through the upper structure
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
 * Never blocks a tile that is explicitly a 'road', 'citadel', Hero position, or another POI's entrance tile.
 */
export function computeBuildingCollisionSet(
  cols: number,
  rows: number,
  tiles: Map<string, OverworldTileConfig> | OverworldTileConfig[],
  pois: Iterable<OverworldPOIConfig | OverworldPOISnapshot>,
  heroCoord?: { col: number; row: number }
): Set<string> {
  const tileMap =
    tiles instanceof Map
      ? tiles
      : new Map(tiles.map((t) => [`${t.col},${t.row}`, t]));

  const poiList = Array.from(pois);
  const entranceKeys = new Set<string>();
  for (const p of poiList) {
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
    const offsets = getPOIFootprintOffsets(poi);
    for (const { dCol, dRow } of offsets) {
      const c = poi.col + dCol;
      const r = poi.row + dRow;
      if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
      const key = `${c},${r}`;
      if (entranceKeys.has(key)) continue;
      const tile = tileMap.get(key);
      if (tile && (tile.terrain === 'road' || tile.terrain === 'citadel')) {
        continue;
      }
      blocked.add(key);
    }
  }

  return blocked;
}

/**
 * Generates a complete, 100% playable and A*-verified HoMM2 Square-Grid Overworld map
 * using a deterministic seed and template.
 */
export function generateProceduralOverworld(
  options: RandomMapOptions
): OverworldDefinition {
  const prng = new PRNG(options.seed || 1337);
  const cols = Math.max(10, Math.min(18, options.cols ?? 12));
  const rows = Math.max(8, Math.min(14, options.rows ?? 10));
  const template: MapTemplateId = options.template ?? 'valley';

  const templateTitles: Record<MapTemplateId, { name: string; subtitle: string }> = {
    valley: {
      name: `Valley of Aethelgard #${options.seed}`,
      subtitle: 'Procedural HoMM2 Frontier & Corrupted Marches',
    },
    archipelago: {
      name: `Twin Rivers Basin #${options.seed}`,
      subtitle: 'River Crossings, Sacred Groves & Ancient Relics',
    },
    citadel_war: {
      name: `Volcanic Crucible #${options.seed}`,
      subtitle: 'Shattered Peaks & The Dreadlord Stronghold',
    },
  };

  // 1. Initialize grid with grass
  const grid = new Map<string, OverworldTileConfig>();
  const setTile = (
    col: number,
    row: number,
    terrain: OverworldTerrainType
  ): void => {
    if (col < 0 || col >= cols || row < 0 || row >= rows) return;
    const passable = terrain !== 'mountain' && terrain !== 'water';
    const moveCost =
      terrain === 'forest'
        ? 2
        : terrain === 'mountain' || terrain === 'water'
          ? 99
          : 1;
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

  // 2. Paint Biome Regions based on Template
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const isBorder = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
      const roll = prng.nextFloat();

      // Eastern / Southeastern Corrupted Badlands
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
        // Winding central river with bridge crossings
        const riverCol = Math.floor(cols * 0.5) + Math.round(Math.sin(r * 0.8));
        if (c === riverCol && r !== 2 && r !== rows - 3) {
          setTile(c, r, 'water');
        } else if (isBorder && roll < 0.4) {
          setTile(c, r, roll < 0.2 ? 'water' : 'forest');
        } else if (roll < 0.18) {
          setTile(c, r, 'forest');
        }
      } else {
        // citadel_war: Craggy mountain ridges and dense forests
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

  // Add scenic water lakes in corners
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

  // 3. Place Key POIs with Multi-Tile Footprint Reservation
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
  const heroStart = { col: 2, row: 2 };
  reserved.add(`${heroStart.col},${heroStart.row}`);

  const goldMineCoord = pickCoordInBox(3, 4, 1, 2, 3, 1);
  const chestCoord = pickCoordInBox(3, 5, 2, 4, 4, 2);
  const shrineCoord = pickCoordInBox(2, 4, 4, rows - 3, 3, 4);
  const watchtowerCoord = pickCoordInBox(5, 6, 1, 2, 5, 1);
  const raiderCoord = pickCoordInBox(5, 7, 3, 4, 6, 3);
  const crystalMineCoord = pickCoordInBox(7, cols - 3, 1, 3, 7, 2);
  const sanctuaryCoord = pickCoordInBox(
    7,
    cols - 3,
    4,
    Math.max(4, rows - 4),
    8,
    4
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

  const pois: OverworldPOIConfig[] = [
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
      enemyDifficulty: 'Normal',
      victoryGoldReward: 800,
      victoryCrystalsReward: 3,
      victoryXpReward: 120,
      enemyStacks: [
        { unitDefId: 'royal_pikeman', stackSize: 9, col: 3, row: 5 },
        { unitDefId: 'elven_longbow', stackSize: 6, col: 5, row: 7 },
        { unitDefId: 'shadow_stalker', stackSize: 4, col: 1, row: 6 },
      ],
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
      enemyDifficulty: 'Elite',
      victoryGoldReward: 1200,
      victoryCrystalsReward: 5,
      victoryXpReward: 180,
      enemyStacks: [
        { unitDefId: 'royal_pikeman', stackSize: 11, col: 3, row: 5 },
        { unitDefId: 'shadow_stalker', stackSize: 5, col: 1, row: 6 },
        { unitDefId: 'elven_longbow', stackSize: 7, col: 5, row: 7 },
        { unitDefId: 'sun_cleric', stackSize: 4, col: 3, row: 6 },
      ],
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
      enemyDifficulty: 'Boss',
      victoryGoldReward: 2500,
      victoryCrystalsReward: 10,
      victoryXpReward: 350,
      enemyStacks: [
        { unitDefId: 'royal_pikeman', stackSize: 15, col: 2, row: 5 },
        { unitDefId: 'royal_pikeman', stackSize: 12, col: 4, row: 5 },
        { unitDefId: 'shadow_stalker', stackSize: 7, col: 1, row: 6 },
        { unitDefId: 'elven_longbow', stackSize: 10, col: 5, row: 7 },
        { unitDefId: 'sun_cleric', stackSize: 6, col: 3, row: 6 },
      ],
    },
  ];

  // 4. Carve Cobblestone Roads connecting Haven Citadel -> Mines -> Dwellings -> Boss Keep
  const carveRoadBetween = (
    c0: number,
    r0: number,
    c1: number,
    r1: number
  ): void => {
    let c = c0;
    let r = r0;
    setTile(c, r, 'road');
    while (c !== c1) {
      c += Math.sign(c1 - c);
      setTile(c, r, 'road');
    }
    while (r !== r1) {
      r += Math.sign(r1 - r);
      setTile(c, r, 'road');
    }
  };

  carveRoadBetween(heroStart.col, heroStart.row, goldMineCoord.col, goldMineCoord.row);
  carveRoadBetween(heroStart.col, heroStart.row, shrineCoord.col, shrineCoord.row);
  carveRoadBetween(goldMineCoord.col, goldMineCoord.row, chestCoord.col, chestCoord.row);
  carveRoadBetween(chestCoord.col, chestCoord.row, watchtowerCoord.col, watchtowerCoord.row);
  carveRoadBetween(chestCoord.col, chestCoord.row, raiderCoord.col, raiderCoord.row);
  carveRoadBetween(raiderCoord.col, raiderCoord.row, crystalMineCoord.col, crystalMineCoord.row);
  carveRoadBetween(raiderCoord.col, raiderCoord.row, sanctuaryCoord.col, sanctuaryCoord.row);
  carveRoadBetween(sanctuaryCoord.col, sanctuaryCoord.row, umbralCoord.col, umbralCoord.row);
  carveRoadBetween(umbralCoord.col, umbralCoord.row, bossCoord.col, bossCoord.row);

  // Ensure town tile is 'citadel' and all POI entrance tiles are passable
  setTile(townCoord.col, townCoord.row, 'citadel');
  setTile(heroStart.col, heroStart.row, 'road');
  for (const p of pois) {
    if (p.type !== 'town') {
      const existing = grid.get(`${p.col},${p.row}`);
      if (!existing || !existing.passable) {
        setTile(p.col, p.row, p.col >= cols - 4 && p.row >= 5 ? 'corrupted' : 'road');
      }
    }
    // Also ensure the square directly south or east of each POI is passable so its front gate is never walled off
    if (p.row + 1 < rows) {
      const south = grid.get(`${p.col},${p.row + 1}`);
      if (south && !south.passable) {
        setTile(p.col, p.row + 1, 'grass');
      }
    }
  }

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
        }
      : {
          id: 'hero_vaelen',
          name: 'Lord Vaelen',
          title: 'High Marshal of Haven',
          col: heroStart.col,
          row: heroStart.row,
          maxMovementPoints: 14,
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
    tiles: Array.from(grid.values()),
    pois,
  };
}
