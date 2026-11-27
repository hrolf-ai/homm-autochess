import {
  EditorGhostPreview,
  OverworldDefinition,
  OverworldPOIConfig,
  OverworldPOISnapshot,
  OverworldSnapshot,
  OverworldTerrainType,
} from '../types/contracts';
import { MapTemplateId } from '../overworld/MapGenerator';

export type EditorStampPresetId =
  // Towns & Mines
  | 'town'
  | 'mine_gold'
  | 'mine_crystal'
  | 'windmill'
  // Dwellings & Shrines
  | 'dwelling_watchtower'
  | 'dwelling_archery'
  | 'dwelling_sanctuary'
  | 'observatory'
  | 'shrine_artifact'
  // Pickups
  | 'treasure_chest'
  | 'campfire'
  | 'pile_gold'
  | 'pile_crystal'
  // Monsters
  | 'mon_pikeman'
  | 'mon_archer'
  | 'mon_raider'
  | 'mon_cavalry'
  | 'mon_mage'
  | 'mon_lich'
  | 'mon_umbral'
  | 'mon_dreadlord';

export type StampCategoryTab =
  | 'towns_mines'
  | 'dwellings_shrines'
  | 'pickups'
  | 'monsters';

export type EditorToolKind =
  | { category: 'terrain'; terrain: OverworldTerrainType }
  | { category: 'poi'; presetId: EditorStampPresetId }
  | { category: 'select_poi' }
  | { category: 'hero_start' }
  | { category: 'erase_poi' };

export interface MapEditorCallbacks {
  getSnapshot?: () => OverworldSnapshot | null;
  onPaintTerrain: (
    col: number,
    row: number,
    terrain: OverworldTerrainType,
    brushSize?: 1 | 2 | 3
  ) => void;
  onPaintTerrainBrush?: (
    col: number,
    row: number,
    terrain: OverworldTerrainType,
    brushSize: 1 | 2 | 3
  ) => void;
  onPlacePOI: (poi: OverworldPOIConfig) => void;
  onUpdatePOI?: (
    poiId: string,
    patch: Partial<OverworldPOIConfig>
  ) => boolean;
  onRemovePOI: (col: number, row: number) => void;
  onMoveHeroStart: (col: number, row: number) => void;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
  onGenerateRandomMap: (
    seed: number,
    template: MapTemplateId,
    cols: number,
    rows: number
  ) => void;
  onResetDefaultMap: () => void;
  onExportJSON: () => OverworldDefinition;
  onImportJSON?: (def: OverworldDefinition) => void;
  onToggleEditorOverlay?: (active: boolean) => void;
  onSetPassabilityDebug?: (enabled: boolean) => void;
  onClearGhostPreview?: () => void;
  onStatusToast?: (msg: string, tone?: 'info' | 'success' | 'warn') => void;
}

const CUSTOM_MAP_STORAGE_KEY = 'homm2_custom_map_slot_1';

interface TerrainToolItem {
  key: string;
  label: string;
  icon: string;
  swatch: string;
  terrain: OverworldTerrainType;
}

interface StampToolItem {
  presetId: EditorStampPresetId;
  tab: StampCategoryTab;
  label: string;
  icon: string;
  sub: string;
}

const TERRAIN_TOOLS: TerrainToolItem[] = [
  { key: 'terrain:grass', label: 'Grass', icon: '🌿', swatch: '#2f6f32', terrain: 'grass' },
  { key: 'terrain:dirt', label: 'Dirt', icon: '🟫', swatch: '#7c4d2b', terrain: 'dirt' },
  { key: 'terrain:road', label: 'Road', icon: '🛤️', swatch: '#a16207', terrain: 'road' },
  { key: 'terrain:forest', label: 'Forest', icon: '🌲', swatch: '#1e4d24', terrain: 'forest' },
  { key: 'terrain:snow', label: 'Snow', icon: '❄️', swatch: '#e2e8f0', terrain: 'snow' },
  { key: 'terrain:swamp', label: 'Swamp', icon: '🐸', swatch: '#2d4f43', terrain: 'swamp' },
  { key: 'terrain:desert', label: 'Desert', icon: '🏜️', swatch: '#d6a74e', terrain: 'desert' },
  { key: 'terrain:beach', label: 'Beach', icon: '🏖️', swatch: '#e5c98b', terrain: 'beach' },
  { key: 'terrain:corrupted', label: 'Volcanic', icon: '🌋', swatch: '#6d2828', terrain: 'corrupted' },
  { key: 'terrain:mountain', label: 'Mountain', icon: '⛰️', swatch: '#475569', terrain: 'mountain' },
  { key: 'terrain:water', label: 'Water', icon: '🌊', swatch: '#1d4ed8', terrain: 'water' },
  { key: 'terrain:citadel', label: 'Citadel', icon: '🏛️', swatch: '#fde047', terrain: 'citadel' },
];

const STAMP_TOOLS: StampToolItem[] = [
  // Towns & Mines
  { presetId: 'town', tab: 'towns_mines', label: 'Haven Castle', icon: '🏰', sub: '5×4 Capital' },
  { presetId: 'mine_gold', tab: 'towns_mines', label: 'Gold Mine', icon: '⛏️', sub: '+500g/day' },
  { presetId: 'mine_crystal', tab: 'towns_mines', label: 'Crystal Mine', icon: '💎', sub: '+3💎/day' },
  { presetId: 'windmill', tab: 'towns_mines', label: 'Spinning Windmill', icon: '🌾', sub: '+350g/day' },
  // Dwellings & Shrines
  { presetId: 'dwelling_watchtower', tab: 'dwellings_shrines', label: 'Halberdier Tower', icon: '🛡️', sub: '+4 Pike' },
  { presetId: 'dwelling_archery', tab: 'dwellings_shrines', label: 'Archery House', icon: '🏹', sub: '+4 Bow' },
  { presetId: 'dwelling_sanctuary', tab: 'dwellings_shrines', label: 'Sanctuary', icon: '✨', sub: '+3 Cleric' },
  { presetId: 'observatory', tab: 'dwellings_shrines', label: 'Watchtower', icon: '🔭', sub: 'Scout R=8' },
  { presetId: 'shrine_artifact', tab: 'dwellings_shrines', label: 'Relic Shrine', icon: '💀', sub: 'Soul Relic' },
  // Pickups
  { presetId: 'treasure_chest', tab: 'pickups', label: 'Treasure Chest', icon: '📦', sub: '650g + XP' },
  { presetId: 'campfire', tab: 'pickups', label: 'Campfire', icon: '🔥', sub: '500g + XP' },
  { presetId: 'pile_gold', tab: 'pickups', label: 'Gold Pile', icon: '🪙', sub: '+450 Gold' },
  { presetId: 'pile_crystal', tab: 'pickups', label: 'Crystal Pile', icon: '💠', sub: '+250g/Gems' },
  // Monsters
  { presetId: 'mon_pikeman', tab: 'monsters', label: 'Pikemen', icon: '🛡️', sub: 'Normal • ZOC' },
  { presetId: 'mon_archer', tab: 'monsters', label: 'Archers', icon: '🏹', sub: 'Normal • ZOC' },
  { presetId: 'mon_raider', tab: 'monsters', label: 'Raiders', icon: '⚔️', sub: 'Normal • ZOC' },
  { presetId: 'mon_cavalry', tab: 'monsters', label: 'Cavalry', icon: '🐎', sub: 'Elite • ZOC' },
  { presetId: 'mon_mage', tab: 'monsters', label: 'Archmages', icon: '🪄', sub: 'Elite • ZOC' },
  { presetId: 'mon_lich', tab: 'monsters', label: 'Liches', icon: '☠️', sub: 'Elite • ZOC' },
  { presetId: 'mon_umbral', tab: 'monsters', label: 'Umbral Blades', icon: '🗡️', sub: 'Elite • ZOC' },
  { presetId: 'mon_dreadlord', tab: 'monsters', label: 'Dreadlord Boss', icon: '👑', sub: 'Boss • ZOC' },
];

function computePresetFootprintOffsets(
  poi: Pick<OverworldPOIConfig, 'type' | 'enemyDifficulty' | 'isStayFront'>
): Array<{ dCol: number; dRow: number }> {
  if (poi.isStayFront) return [];
  switch (poi.type) {
    case 'town':
      return [
        { dCol: -1, dRow: -1 },
        { dCol: 0, dRow: -1 },
        { dCol: 1, dRow: -1 },
        { dCol: -1, dRow: 0 },
      ];
    case 'mine_gold':
    case 'mine_crystal':
      return [
        { dCol: -1, dRow: 0 },
        { dCol: 0, dRow: -1 },
      ];
    case 'dwelling':
      return [{ dCol: 0, dRow: -1 }];
    case 'shrine_artifact':
      return [{ dCol: -1, dRow: 0 }];
    case 'enemy_army':
      if (poi.enemyDifficulty === 'Boss') {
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

export class MapEditorUI {
  private container: HTMLElement;
  private cb: MapEditorCallbacks;
  private panelEl!: HTMLElement;
  private fileInputEl!: HTMLInputElement;
  private openState = false;

  private activeTool: EditorToolKind = {
    category: 'terrain',
    terrain: 'road',
  };
  private activeToolKey = 'terrain:road';
  private brushSize: 1 | 2 | 3 = 1;
  private activeStampTab: StampCategoryTab = 'towns_mines';
  private passabilityDebug = false;
  private selectedPoiId: string | null = null;

  private rmgSeed = 777;
  private rmgTemplate: MapTemplateId = 'valley';
  private rmgSize = '24x24';

  constructor(container: HTMLElement, callbacks: MapEditorCallbacks) {
    this.container = container;
    this.cb = callbacks;
    this.buildDOM();
    this.render();
  }

  private buildDOM(): void {
    this.panelEl = document.createElement('aside');
    this.panelEl.id = 'overworld-map-editor-panel';
    this.panelEl.className = 'ow-map-editor-panel homm2-stone-panel is-hidden';
    this.container.appendChild(this.panelEl);

    this.fileInputEl = document.createElement('input');
    this.fileInputEl.type = 'file';
    this.fileInputEl.accept = '.json,application/json';
    this.fileInputEl.style.display = 'none';
    this.fileInputEl.addEventListener('change', () => this.handleImportFile());
    this.container.appendChild(this.fileInputEl);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    this.openState = true;
    this.panelEl.classList.remove('is-hidden');
    this.cb.onToggleEditorOverlay?.(true);
    this.cb.onSetPassabilityDebug?.(this.passabilityDebug);
    this.render();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.panelEl.classList.add('is-hidden');
    this.cb.onClearGhostPreview?.();
    this.cb.onSetPassabilityDebug?.(false);
    this.cb.onToggleEditorOverlay?.(false);
  }

  public toggle(): void {
    if (this.openState) {
      this.close();
    } else {
      this.open();
    }
  }

  public getBrushSize(): 1 | 2 | 3 {
    return this.brushSize;
  }

  /**
   * Computes a live EditorGhostPreview for the hovered Overworld tile (col, row).
   */
  public getGhostPreviewAt(
    col: number,
    row: number,
    snap?: OverworldSnapshot | null
  ): EditorGhostPreview | null {
    if (!this.openState) return null;

    if (this.activeTool.category === 'terrain') {
      return {
        col,
        row,
        brushSize: this.brushSize,
        valid: true,
      };
    }

    if (this.activeTool.category === 'poi') {
      const dummyPoi = this.buildPOIConfigFromPreset(
        this.activeTool.presetId,
        col,
        row
      );
      const offsets = computePresetFootprintOffsets(dummyPoi);
      let valid = true;
      if (snap) {
        if (col < 0 || col >= snap.cols || row < 0 || row >= snap.rows) {
          valid = false;
        } else {
          const tile = snap.tiles.find((t) => t.col === col && t.row === row);
          if (tile && !tile.passable) {
            valid = false;
          }
        }
      }
      return {
        col,
        row,
        brushSize: 1,
        footprintOffsets: offsets,
        valid,
        isStayFront: Boolean(dummyPoi.isStayFront),
      };
    }

    return {
      col,
      row,
      brushSize: 1,
      valid: true,
    };
  }

  /**
   * Applies the currently selected Map Editor brush/tool to tile (col, row).
   */
  public applyBrushAt(col: number, row: number, isDrag = false): void {
    if (!this.openState) return;

    if (this.activeTool.category === 'terrain') {
      if (this.cb.onPaintTerrainBrush) {
        this.cb.onPaintTerrainBrush(
          col,
          row,
          this.activeTool.terrain,
          this.brushSize
        );
      } else {
        const half = this.brushSize === 3 ? 1 : 0;
        const maxOff = this.brushSize === 2 ? 1 : half;
        const minOff = this.brushSize === 3 ? -1 : 0;
        for (let dr = minOff; dr <= maxOff; dr++) {
          for (let dc = minOff; dc <= maxOff; dc++) {
            this.cb.onPaintTerrain(
              col + dc,
              row + dr,
              this.activeTool.terrain,
              this.brushSize
            );
          }
        }
      }
      return;
    }

    // Do not spam object placement or selection while dragging pointer
    if (isDrag) return;

    if (this.activeTool.category === 'select_poi') {
      const snap = this.cb.getSnapshot?.();
      const found = snap?.pois.find(
        (p) => p.col === col && p.row === row && !p.defeated
      );
      if (found) {
        this.selectedPoiId = found.id;
        this.render();
        this.cb.onStatusToast?.(
          `🔍 Inspecting "${found.name}" at (${col}, ${row}).`,
          'info'
        );
      } else {
        this.selectedPoiId = null;
        this.render();
        this.cb.onStatusToast?.(
          `No active POI at (${col}, ${row}). Click a Monster, Mine, Dwelling, or Chest.`,
          'info'
        );
      }
      return;
    }

    if (this.activeTool.category === 'erase_poi') {
      this.cb.onRemovePOI(col, row);
      this.selectedPoiId = null;
      this.render();
      this.cb.onStatusToast?.(`🧹 Cleared POI at (${col}, ${row}).`, 'info');
      return;
    }

    if (this.activeTool.category === 'hero_start') {
      this.cb.onMoveHeroStart(col, row);
      this.cb.onStatusToast?.(
        `🐎 Relocated Hero start to (${col}, ${row}).`,
        'info'
      );
      return;
    }

    if (this.activeTool.category === 'poi') {
      const poi = this.buildPOIConfigFromPreset(
        this.activeTool.presetId,
        col,
        row
      );
      this.cb.onPlacePOI(poi);
      this.selectedPoiId = poi.id;
      this.render();
      this.cb.onStatusToast?.(
        `✨ Placed ${poi.name} at (${col}, ${row})${
          poi.isStayFront ? ' [Stay-Front Pickup]' : ''
        }.`,
        'success'
      );
    }
  }

  private buildPOIConfigFromPreset(
    presetId: EditorStampPresetId,
    col: number,
    row: number
  ): OverworldPOIConfig {
    const suffix = `${col}_${row}`;
    switch (presetId) {
      case 'town':
        return {
          id: `town_${suffix}`,
          name: 'Haven Citadel',
          type: 'town',
          col,
          row,
          description: 'Royal stronghold of Haven. Recruit troops and construct dwellings.',
          icon: '🏰',
        };
      case 'mine_gold':
        return {
          id: `mine_gold_${suffix}`,
          name: 'Gold Mine',
          type: 'mine_gold',
          col,
          row,
          description: 'Rich auric veins yielding +500 Gold per day.',
          icon: '⛏️',
          dailyGoldIncome: 500,
        };
      case 'mine_crystal':
        return {
          id: `mine_crystal_${suffix}`,
          name: 'Crystal Cavern',
          type: 'mine_crystal',
          col,
          row,
          description: 'Luminous crystal grotto yielding +3 Crystals per day.',
          icon: '💎',
          dailyCrystalIncome: 3,
        };
      case 'windmill':
        return {
          id: `windmill_${suffix}`,
          name: 'Spinning Windmill',
          type: 'mine_gold',
          col,
          row,
          description: 'Prosperous countryside windmill supplying +350 Gold/day.',
          icon: '🌾',
          spriteVariant: 'windmill',
          dailyGoldIncome: 350,
        };
      case 'dwelling_watchtower':
        return {
          id: `dwelling_pike_${suffix}`,
          name: 'Halberdier Watchtower',
          type: 'dwelling',
          col,
          row,
          description: 'Grants +4 Royal Halberdiers and +3 weekly growth.',
          icon: '🛡️',
          dwellingUnitDefId: 'royal_pikeman',
          dwellingFreeRecruits: 4,
          dwellingBonusGrowth: 3,
        };
      case 'dwelling_archery':
        return {
          id: `dwelling_arch_${suffix}`,
          name: 'Archery House',
          type: 'dwelling',
          col,
          row,
          description: 'Grants +4 Sylvan Marksmen and +3 weekly growth.',
          icon: '🏹',
          dwellingUnitDefId: 'elven_longbow',
          dwellingFreeRecruits: 4,
          dwellingBonusGrowth: 3,
        };
      case 'dwelling_sanctuary':
        return {
          id: `dwelling_cleric_${suffix}`,
          name: 'Sanctuary of Dawn',
          type: 'dwelling',
          col,
          row,
          description: 'Grants +3 Radiant Prelates and +2 weekly growth.',
          icon: '✨',
          dwellingUnitDefId: 'sun_cleric',
          dwellingFreeRecruits: 3,
          dwellingBonusGrowth: 2,
        };
      case 'observatory':
        return {
          id: `obs_tower_${suffix}`,
          name: 'Observation Watchtower',
          type: 'shrine_artifact',
          col,
          row,
          description: 'Reveals surrounding Fog of War (radius 8) & bestows Aegis of Thorns.',
          icon: '🔭',
          spriteVariant: 'observatory',
          scoutRadius: 8,
          artifactId: 'aegis_of_thorns',
        };
      case 'shrine_artifact':
        return {
          id: `shrine_${suffix}`,
          name: 'Relic Shrine',
          type: 'shrine_artifact',
          col,
          row,
          description: 'Ancient shrine bestowing the Soul Harvester relic.',
          icon: '💀',
          spriteVariant: 'relic_soul_harvester',
          artifactId: 'soul_harvester',
        };
      case 'treasure_chest':
        return {
          id: `chest_${suffix}`,
          name: 'Royal Treasure Chest',
          type: 'treasure_chest',
          col,
          row,
          description: 'Stay-front pickup containing +650 Gold and +60 Hero XP.',
          icon: '📦',
          isStayFront: true,
          chestGoldReward: 650,
          chestXpReward: 60,
        };
      case 'campfire':
        return {
          id: `campfire_${suffix}`,
          name: 'Traveler Campfire',
          type: 'treasure_chest',
          col,
          row,
          description: 'Warm wayside campfire granting +500 Gold and +80 Hero XP.',
          icon: '🔥',
          spriteVariant: 'campfire',
          isStayFront: true,
          chestGoldReward: 500,
          chestXpReward: 80,
        };
      case 'pile_gold':
        return {
          id: `pile_gold_${suffix}`,
          name: 'Gold Pile',
          type: 'treasure_chest',
          col,
          row,
          description: 'Glittering hoard of +450 Kingdom Gold.',
          icon: '🪙',
          spriteVariant: 'pile_gold',
          isStayFront: true,
          chestGoldReward: 450,
          chestXpReward: 25,
        };
      case 'pile_crystal':
        return {
          id: `pile_crystal_${suffix}`,
          name: 'Crystal Pile',
          type: 'treasure_chest',
          col,
          row,
          description: 'Starlight crystal cluster worth +300 Gold & +45 XP.',
          icon: '💠',
          spriteVariant: 'pile_crystal',
          isStayFront: true,
          chestGoldReward: 300,
          chestXpReward: 45,
        };
      case 'mon_pikeman':
        return {
          id: `mon_pike_${suffix}`,
          name: 'Renegade Pikemen',
          type: 'enemy_army',
          col,
          row,
          description: 'Disciplined halberdier phalanx guarding the road (8-Tile ZOC).',
          icon: '🛡️',
          monsterSpriteKey: 'pikeman',
          enemyDifficulty: 'Normal',
          victoryGoldReward: 650,
          victoryCrystalsReward: 2,
          victoryXpReward: 100,
          enemyStacks: [
            { unitDefId: 'royal_pikeman', stackSize: 10, col: 3, row: 5 },
            { unitDefId: 'elven_longbow', stackSize: 4, col: 5, row: 7 },
          ],
        };
      case 'mon_archer':
        return {
          id: `mon_arch_${suffix}`,
          name: 'Wayward Longbows',
          type: 'enemy_army',
          col,
          row,
          description: 'Sharpshooter ambush company (8-Tile ZOC).',
          icon: '🏹',
          monsterSpriteKey: 'archer',
          enemyDifficulty: 'Normal',
          victoryGoldReward: 700,
          victoryCrystalsReward: 2,
          victoryXpReward: 110,
          enemyStacks: [
            { unitDefId: 'elven_longbow', stackSize: 9, col: 4, row: 7 },
            { unitDefId: 'royal_pikeman', stackSize: 6, col: 3, row: 5 },
          ],
        };
      case 'mon_cavalry':
        return {
          id: `mon_cav_${suffix}`,
          name: 'Champion Lancers',
          type: 'enemy_army',
          col,
          row,
          description: 'Heavy armored vanguard host (8-Tile ZOC).',
          icon: '🐎',
          monsterSpriteKey: 'cavalry',
          enemyDifficulty: 'Elite',
          victoryGoldReward: 1100,
          victoryCrystalsReward: 4,
          victoryXpReward: 165,
          enemyStacks: [
            { unitDefId: 'royal_pikeman', stackSize: 12, col: 3, row: 5 },
            { unitDefId: 'elven_longbow', stackSize: 6, col: 5, row: 7 },
            { unitDefId: 'shadow_stalker', stackSize: 4, col: 1, row: 6 },
          ],
        };
      case 'mon_mage':
        return {
          id: `mon_mage_${suffix}`,
          name: 'Arcane Conclave',
          type: 'enemy_army',
          col,
          row,
          description: 'High spellweavers and starlight marksmen (8-Tile ZOC).',
          icon: '🪄',
          monsterSpriteKey: 'mage',
          enemyDifficulty: 'Elite',
          victoryGoldReward: 1250,
          victoryCrystalsReward: 5,
          victoryXpReward: 185,
          enemyStacks: [
            { unitDefId: 'sun_cleric', stackSize: 7, col: 3, row: 6 },
            { unitDefId: 'elven_longbow', stackSize: 8, col: 5, row: 7 },
            { unitDefId: 'royal_pikeman', stackSize: 8, col: 2, row: 5 },
          ],
        };
      case 'mon_lich':
        return {
          id: `mon_lich_${suffix}`,
          name: 'Crypt Liches',
          type: 'enemy_army',
          col,
          row,
          description: 'Necromantic warband draining the surrounding vale (8-Tile ZOC).',
          icon: '☠️',
          monsterSpriteKey: 'lich',
          enemyDifficulty: 'Elite',
          victoryGoldReward: 1350,
          victoryCrystalsReward: 5,
          victoryXpReward: 195,
          enemyStacks: [
            { unitDefId: 'shadow_stalker', stackSize: 7, col: 1, row: 6 },
            { unitDefId: 'sun_cleric', stackSize: 6, col: 3, row: 6 },
            { unitDefId: 'royal_pikeman', stackSize: 9, col: 3, row: 5 },
          ],
        };
      case 'mon_umbral':
        return {
          id: `mon_umbral_${suffix}`,
          name: 'Umbral Assassins',
          type: 'enemy_army',
          col,
          row,
          description: 'Lethal backline-diving shadow blades (8-Tile ZOC).',
          icon: '🗡️',
          monsterSpriteKey: 'umbral',
          enemyDifficulty: 'Elite',
          victoryGoldReward: 1300,
          victoryCrystalsReward: 5,
          victoryXpReward: 190,
          enemyStacks: [
            { unitDefId: 'shadow_stalker', stackSize: 9, col: 1, row: 6 },
            { unitDefId: 'elven_longbow', stackSize: 7, col: 5, row: 7 },
            { unitDefId: 'royal_pikeman', stackSize: 8, col: 3, row: 5 },
          ],
        };
      case 'mon_dreadlord':
        return {
          id: `enc_boss_${suffix}`,
          name: "Dreadlord's Legion",
          type: 'enemy_army',
          col,
          row,
          description: 'Supreme Dragon citadel boss (+2500 Gold, +10 Crystals, 8-Tile ZOC).',
          icon: '👑',
          monsterSpriteKey: 'dreadlord',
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
        };
      case 'mon_raider':
      default:
        return {
          id: `enc_raider_${suffix}`,
          name: 'Vanguard Raiders',
          type: 'enemy_army',
          col,
          row,
          description: 'Hostile Swordsman warband (+800 Gold, +3 Crystals, 8-Tile ZOC).',
          icon: '⚔️',
          monsterSpriteKey: 'raider',
          enemyDifficulty: 'Normal',
          victoryGoldReward: 800,
          victoryCrystalsReward: 3,
          victoryXpReward: 120,
          enemyStacks: [
            { unitDefId: 'royal_pikeman', stackSize: 9, col: 3, row: 5 },
            { unitDefId: 'elven_longbow', stackSize: 6, col: 5, row: 7 },
            { unitDefId: 'shadow_stalker', stackSize: 4, col: 1, row: 6 },
          ],
        };
    }
  }

  private renderSelectedPOIInspector(snap: OverworldSnapshot | null): string {
    if (!this.selectedPoiId || !snap) return '';
    const poi: OverworldPOISnapshot | undefined = snap.pois.find(
      (p) => p.id === this.selectedPoiId
    );
    if (!poi) return '';

    const leadStackSize = poi.enemyStacks?.[0]?.stackSize ?? 10;

    let fieldsHtml = '';
    if (poi.type === 'enemy_army') {
      fieldsHtml = `
        <div class="me-rmg-grid">
          <label class="me-field">
            <span>Lead Stack Size</span>
            <input type="number" id="me-insp-stack" min="1" max="999" value="${leadStackSize}" class="me-input" />
          </label>
          <label class="me-field">
            <span>Victory Gold 🪙</span>
            <input type="number" id="me-insp-vgold" min="0" step="50" value="${
              poi.victoryGoldReward ?? 800
            }" class="me-input" />
          </label>
        </div>
      `;
    } else if (poi.type === 'treasure_chest') {
      fieldsHtml = `
        <div class="me-rmg-grid">
          <label class="me-field">
            <span>Gold Reward 🪙</span>
            <input type="number" id="me-insp-cgold" min="0" step="50" value="${
              poi.chestGoldReward ?? 500
            }" class="me-input" />
          </label>
          <label class="me-field">
            <span>XP Reward ⭐</span>
            <input type="number" id="me-insp-cxp" min="0" step="10" value="${
              poi.chestXpReward ?? 50
            }" class="me-input" />
          </label>
        </div>
      `;
    } else if (poi.type === 'mine_gold') {
      fieldsHtml = `
        <label class="me-field">
          <span>Daily Gold Income (🪙/day)</span>
          <input type="number" id="me-insp-mgold" min="50" step="50" value="${
            poi.dailyGoldIncome ?? 500
          }" class="me-input" />
        </label>
      `;
    } else if (poi.type === 'mine_crystal') {
      fieldsHtml = `
        <label class="me-field">
          <span>Daily Crystal Income (💎/day)</span>
          <input type="number" id="me-insp-mcrystal" min="1" step="1" value="${
            poi.dailyCrystalIncome ?? 3
          }" class="me-input" />
        </label>
      `;
    } else if (poi.type === 'dwelling') {
      fieldsHtml = `
        <div class="me-rmg-grid">
          <label class="me-field">
            <span>Free Recruits</span>
            <input type="number" id="me-insp-dfree" min="1" max="50" value="${
              poi.dwellingFreeRecruits ?? 4
            }" class="me-input" />
          </label>
          <label class="me-field">
            <span>Weekly Bonus</span>
            <input type="number" id="me-insp-dbonus" min="0" max="25" value="${
              poi.dwellingBonusGrowth ?? 2
            }" class="me-input" />
          </label>
        </div>
      `;
    } else {
      fieldsHtml = `<div class="me-hint">Capital / Shrine anchored at (${poi.col}, ${poi.row}).</div>`;
    }

    return `
      <div class="me-section me-inspector-section">
        <div class="me-inspector-head">
          <span class="me-section-title">🔍 Selected: ${poi.icon} ${poi.name} (${poi.col},${poi.row})</span>
          <button type="button" id="btn-clear-poi-sel" class="me-tiny-btn">✕</button>
        </div>
        ${fieldsHtml}
        <button type="button" id="btn-apply-poi-patch" class="hud-btn hud-btn-accent me-full-btn">
          💾 Update POI Properties
        </button>
      </div>
    `;
  }

  public render(): void {
    const snap = this.cb.getSnapshot?.() ?? null;
    const visibleStamps = STAMP_TOOLS.filter(
      (s) => s.tab === this.activeStampTab
    );
    const hasSavedSlot =
      typeof localStorage !== 'undefined' &&
      Boolean(localStorage.getItem(CUSTOM_MAP_STORAGE_KEY));

    this.panelEl.innerHTML = `
      <div class="me-header">
        <div>
          <span class="me-tag">HOMM2 ADVENTURE STUDIO</span>
          <h3 class="me-title">🛠️ Map Editor & Region RMG</h3>
        </div>
        <button type="button" id="btn-close-map-editor" class="hud-btn hud-btn-secondary me-close-btn" title="Close Map Editor">✕</button>
      </div>

      <div class="me-toolbar-row">
        <button type="button" id="btn-me-undo" class="hud-btn hud-btn-secondary me-tool-pill" title="Undo Editor Action">↩️ Undo</button>
        <button type="button" id="btn-me-redo" class="hud-btn hud-btn-secondary me-tool-pill" title="Redo Editor Action">↪️ Redo</button>
        <button
          type="button"
          id="btn-me-passability"
          class="hud-btn ${
            this.passabilityDebug ? 'hud-btn-accent' : 'hud-btn-secondary'
          } me-tool-pill"
          title="Toggle blocked building walls & 8-tile Monster ZOC debug grid"
        >
          🧱 Passability & ZOC
        </button>
      </div>

      <div class="me-toolbar-row">
        <button
          type="button"
          class="me-brush-btn ${this.activeToolKey === 'select_poi' ? 'is-active' : ''}"
          data-util-tool="select_poi"
          title="Click an existing POI on the map to inspect and edit its values"
        >
          <span>🔍</span><span>Inspect POI</span>
        </button>
        <button
          type="button"
          class="me-brush-btn ${this.activeToolKey === 'hero_start' ? 'is-active' : ''}"
          data-util-tool="hero_start"
          title="Click a passable tile to relocate the Hero"
        >
          <span>🐎</span><span>Move Hero</span>
        </button>
        <button
          type="button"
          class="me-brush-btn ${this.activeToolKey === 'erase_poi' ? 'is-active' : ''}"
          data-util-tool="erase_poi"
          title="Click a POI entrance tile to remove it"
        >
          <span>🧹</span><span>Erase POI</span>
        </button>
      </div>

      ${this.renderSelectedPOIInspector(snap)}

      <div class="me-section">
        <div class="me-section-head-row">
          <span class="me-section-title">🖌️ Terrain Brush (Drag Paint)</span>
          <div class="me-size-pills">
            ${([1, 2, 3] as const)
              .map(
                (sz) => `
              <button
                type="button"
                class="me-size-pill ${this.brushSize === sz ? 'is-active' : ''}"
                data-brush-size="${sz}"
              >${sz}×${sz}</button>
            `
              )
              .join('')}
          </div>
        </div>
        <div class="me-terrain-grid">
          ${TERRAIN_TOOLS.map(
            (t) => `
            <button
              type="button"
              class="me-terrain-chip ${this.activeToolKey === t.key ? 'is-active' : ''}"
              data-terrain-brush="${t.terrain}"
              data-tool-key="${t.key}"
            >
              <span class="me-swatch" style="background:${t.swatch}"></span>
              <span>${t.label}</span>
            </button>
          `
          ).join('')}
        </div>
      </div>

      <div class="me-section">
        <div class="me-section-title">🏰 HoMM2 Object & Monster Stamps</div>
        <div class="me-cat-tabs">
          <button type="button" class="me-cat-tab ${
            this.activeStampTab === 'towns_mines' ? 'is-active' : ''
          }" data-stamp-tab="towns_mines">🏰 Towns/Mines</button>
          <button type="button" class="me-cat-tab ${
            this.activeStampTab === 'dwellings_shrines' ? 'is-active' : ''
          }" data-stamp-tab="dwellings_shrines">🛡️ Dwellings</button>
          <button type="button" class="me-cat-tab ${
            this.activeStampTab === 'pickups' ? 'is-active' : ''
          }" data-stamp-tab="pickups">📦 Pickups</button>
          <button type="button" class="me-cat-tab ${
            this.activeStampTab === 'monsters' ? 'is-active' : ''
          }" data-stamp-tab="monsters">🐉 Monsters</button>
        </div>
        <div class="me-brush-grid">
          ${visibleStamps
            .map((s) => {
              const toolKey = `poi:${s.presetId}`;
              return `
                <button
                  type="button"
                  class="me-brush-btn ${this.activeToolKey === toolKey ? 'is-active' : ''}"
                  data-stamp-preset="${s.presetId}"
                >
                  <span class="me-stamp-icon">${s.icon}</span>
                  <span class="me-stamp-meta">
                    <strong>${s.label}</strong>
                    <small>${s.sub}</small>
                  </span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="me-section">
        <div class="me-section-title">🎲 Voronoi Region RMG & Save Slots</div>
        <div class="me-rmg-grid">
          <label class="me-field">
            <span>Seed</span>
            <div class="me-seed-row">
              <input type="number" id="me-rmg-seed" value="${this.rmgSeed}" class="me-input" />
              <button type="button" id="btn-random-seed" class="hud-btn hud-btn-secondary me-mini-btn" title="Roll new random seed">🎲</button>
            </div>
          </label>
          <label class="me-field">
            <span>Region Size</span>
            <select id="me-rmg-size" class="me-select">
              <option value="12x10" ${this.rmgSize === '12x10' ? 'selected' : ''}>12×10 (Compact)</option>
              <option value="24x24" ${this.rmgSize === '24x24' ? 'selected' : ''}>24×24 (Medium Region)</option>
              <option value="36x36" ${this.rmgSize === '36x36' ? 'selected' : ''}>36×36 (Large Kingdom)</option>
            </select>
          </label>
        </div>

        <label class="me-field" style="margin-top:4px;">
          <span>Biome Template</span>
          <select id="me-rmg-template" class="me-select">
            <option value="valley" ${this.rmgTemplate === 'valley' ? 'selected' : ''}>Valley (Balanced Frontier)</option>
            <option value="archipelago" ${this.rmgTemplate === 'archipelago' ? 'selected' : ''}>Archipelago (River Crossings)</option>
            <option value="citadel_war" ${this.rmgTemplate === 'citadel_war' ? 'selected' : ''}>Citadel War (Volcanic Strongholds)</option>
          </select>
        </label>

        <div class="me-rmg-actions">
          <button type="button" id="btn-generate-map" class="hud-btn hud-btn-primary me-full-btn">
            ✨ Generate Voronoi Region Map
          </button>
          <button type="button" id="btn-save-slot" class="hud-btn hud-btn-accent me-half-btn" title="Save custom map to browser localStorage slot">
            💾 Save Slot 1
          </button>
          <button type="button" id="btn-load-slot" class="hud-btn hud-btn-secondary me-half-btn" ${
            hasSavedSlot ? '' : 'disabled'
          } title="Load custom map from browser localStorage slot">
            📂 Load Slot 1
          </button>
          <button type="button" id="btn-download-json" class="hud-btn hud-btn-secondary me-half-btn">
            ⬇️ Download .json
          </button>
          <button type="button" id="btn-upload-json" class="hud-btn hud-btn-secondary me-half-btn">
            ⬆️ Import .json
          </button>
          <button type="button" id="btn-export-map-json" class="hud-btn hud-btn-secondary me-half-btn">
            📋 Copy JSON
          </button>
          <button type="button" id="btn-reset-default-map" class="hud-btn hud-btn-secondary me-half-btn">
            🔄 Default Map
          </button>
        </div>
      </div>
    `;

    this.bindEvents(snap);
  }

  private bindEvents(snap: OverworldSnapshot | null): void {
    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-close-map-editor')
      ?.addEventListener('click', () => this.close());

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-me-undo')
      ?.addEventListener('click', () => {
        const ok = this.cb.onUndo?.() ?? false;
        this.cb.onStatusToast?.(
          ok ? '↩️ Undid last editor action.' : 'Nothing to undo.',
          ok ? 'info' : 'warn'
        );
        this.render();
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-me-redo')
      ?.addEventListener('click', () => {
        const ok = this.cb.onRedo?.() ?? false;
        this.cb.onStatusToast?.(
          ok ? '↪️ Redid editor action.' : 'Nothing to redo.',
          ok ? 'info' : 'warn'
        );
        this.render();
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-me-passability')
      ?.addEventListener('click', () => {
        this.passabilityDebug = !this.passabilityDebug;
        this.cb.onSetPassabilityDebug?.(this.passabilityDebug);
        this.render();
      });

    this.panelEl
      .querySelectorAll<HTMLButtonElement>('[data-util-tool]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.utilTool;
          if (
            kind === 'select_poi' ||
            kind === 'hero_start' ||
            kind === 'erase_poi'
          ) {
            this.activeTool = { category: kind };
            this.activeToolKey = kind;
            this.render();
          }
        });
      });

    this.panelEl
      .querySelectorAll<HTMLButtonElement>('[data-brush-size]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const sz = Number(btn.dataset.brushSize) as 1 | 2 | 3;
          if (sz === 1 || sz === 2 || sz === 3) {
            this.brushSize = sz;
            this.render();
          }
        });
      });

    this.panelEl
      .querySelectorAll<HTMLButtonElement>('[data-terrain-brush]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const terrain = btn.dataset.terrainBrush as OverworldTerrainType;
          const key = btn.dataset.toolKey ?? `terrain:${terrain}`;
          this.activeTool = { category: 'terrain', terrain };
          this.activeToolKey = key;
          this.render();
        });
      });

    this.panelEl
      .querySelectorAll<HTMLButtonElement>('[data-stamp-tab]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.activeStampTab = btn.dataset.stampTab as StampCategoryTab;
          this.render();
        });
      });

    this.panelEl
      .querySelectorAll<HTMLButtonElement>('[data-stamp-preset]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const presetId = btn.dataset.stampPreset as EditorStampPresetId;
          this.activeTool = { category: 'poi', presetId };
          this.activeToolKey = `poi:${presetId}`;
          this.render();
        });
      });

    // Selected POI Inspector handlers
    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-clear-poi-sel')
      ?.addEventListener('click', () => {
        this.selectedPoiId = null;
        this.render();
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-apply-poi-patch')
      ?.addEventListener('click', () => {
        if (!this.selectedPoiId || !snap) return;
        const poi = snap.pois.find((p) => p.id === this.selectedPoiId);
        if (!poi) return;

        const patch: Partial<OverworldPOIConfig> = {};
        if (poi.type === 'enemy_army') {
          const stackVal = Math.max(
            1,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-stack')
                ?.value
            ) || 10
          );
          const goldVal = Math.max(
            0,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-vgold')
                ?.value
            ) || 0
          );
          const updatedStacks =
            poi.enemyStacks && poi.enemyStacks.length > 0
              ? poi.enemyStacks.map((s, idx) =>
                  idx === 0 ? { ...s, stackSize: stackVal } : { ...s }
                )
              : [
                  {
                    unitDefId: 'royal_pikeman',
                    stackSize: stackVal,
                    col: 3,
                    row: 5,
                  },
                ];
          patch.enemyStacks = updatedStacks;
          patch.victoryGoldReward = goldVal;
        } else if (poi.type === 'treasure_chest') {
          patch.chestGoldReward = Math.max(
            0,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-cgold')
                ?.value
            ) || 0
          );
          patch.chestXpReward = Math.max(
            0,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-cxp')
                ?.value
            ) || 0
          );
        } else if (poi.type === 'mine_gold') {
          patch.dailyGoldIncome = Math.max(
            0,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-mgold')
                ?.value
            ) || 500
          );
        } else if (poi.type === 'mine_crystal') {
          patch.dailyCrystalIncome = Math.max(
            0,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-mcrystal')
                ?.value
            ) || 3
          );
        } else if (poi.type === 'dwelling') {
          patch.dwellingFreeRecruits = Math.max(
            1,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-dfree')
                ?.value
            ) || 4
          );
          patch.dwellingBonusGrowth = Math.max(
            0,
            Number(
              this.panelEl.querySelector<HTMLInputElement>('#me-insp-dbonus')
                ?.value
            ) || 2
          );
        }

        const updated = this.cb.onUpdatePOI?.(poi.id, patch) ?? false;
        if (updated) {
          this.cb.onStatusToast?.(
            `💾 Updated "${poi.name}" properties!`,
            'success'
          );
          this.render();
        } else {
          // Fallback via placeOrReplacePOI if adapter lacks updatePOI
          const { hex: _h, owner: _o, visited: _v, defeated: _d, ...basePoi } =
            poi;
          this.cb.onPlacePOI({ ...basePoi, ...patch });
          this.cb.onStatusToast?.(
            `💾 Updated "${poi.name}" properties!`,
            'success'
          );
          this.render();
        }
      });

    // RMG & Save/Load Controls
    const seedInput =
      this.panelEl.querySelector<HTMLInputElement>('#me-rmg-seed');
    seedInput?.addEventListener('change', () => {
      this.rmgSeed = parseInt(seedInput.value, 10) || 1337;
    });

    const sizeSelect =
      this.panelEl.querySelector<HTMLSelectElement>('#me-rmg-size');
    sizeSelect?.addEventListener('change', () => {
      this.rmgSize = sizeSelect.value;
    });

    const tplSelect =
      this.panelEl.querySelector<HTMLSelectElement>('#me-rmg-template');
    tplSelect?.addEventListener('change', () => {
      this.rmgTemplate = tplSelect.value as MapTemplateId;
    });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-random-seed')
      ?.addEventListener('click', () => {
        this.rmgSeed = Math.floor(100 + Math.random() * 9000);
        const [cols, rows] = this.rmgSize.split('x').map(Number);
        this.cb.onGenerateRandomMap(
          this.rmgSeed,
          this.rmgTemplate,
          cols || 24,
          rows || 24
        );
        this.render();
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-generate-map')
      ?.addEventListener('click', () => {
        const [cols, rows] = this.rmgSize.split('x').map(Number);
        this.cb.onGenerateRandomMap(
          this.rmgSeed,
          this.rmgTemplate,
          cols || 24,
          rows || 24
        );
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-save-slot')
      ?.addEventListener('click', () => {
        try {
          const def = this.cb.onExportJSON();
          localStorage.setItem(CUSTOM_MAP_STORAGE_KEY, JSON.stringify(def));
          this.render();
          this.cb.onStatusToast?.(
            `💾 Saved "${def.name}" (${def.cols}×${def.rows}) to Slot 1!`,
            'success'
          );
        } catch {
          this.cb.onStatusToast?.('Could not save to localStorage.', 'warn');
        }
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-load-slot')
      ?.addEventListener('click', () => {
        try {
          const raw = localStorage.getItem(CUSTOM_MAP_STORAGE_KEY);
          if (!raw) return;
          const parsed = JSON.parse(raw) as OverworldDefinition;
          if (parsed && Array.isArray(parsed.tiles)) {
            this.cb.onImportJSON?.(parsed);
            this.cb.onStatusToast?.(
              `📂 Loaded "${parsed.name}" (${parsed.cols}×${parsed.rows}) from Slot 1!`,
              'success'
            );
            this.render();
          }
        } catch {
          this.cb.onStatusToast?.('Invalid map data in Slot 1.', 'warn');
        }
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-download-json')
      ?.addEventListener('click', () => {
        const exported = this.cb.onExportJSON();
        const blob = new Blob([JSON.stringify(exported, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${exported.id || 'homm2_custom_map'}.json`;
        a.click();
        URL.revokeObjectURL(url);
        this.cb.onStatusToast?.(
          `⬇️ Downloaded "${exported.name}.json"!`,
          'success'
        );
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-upload-json')
      ?.addEventListener('click', () => {
        this.fileInputEl.value = '';
        this.fileInputEl.click();
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-export-map-json')
      ?.addEventListener('click', () => {
        const exported = this.cb.onExportJSON();
        const jsonStr = JSON.stringify(exported, null, 2);
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(jsonStr);
        }
        this.cb.onStatusToast?.(
          `📋 Copied "${exported.name}" (${exported.cols}×${exported.rows}, ${exported.pois.length} POIs) to clipboard!`,
          'success'
        );
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-reset-default-map')
      ?.addEventListener('click', () => {
        this.selectedPoiId = null;
        this.cb.onResetDefaultMap();
      });
  }

  private handleImportFile(): void {
    const file = this.fileInputEl.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const def = JSON.parse(String(reader.result)) as OverworldDefinition;
        if (def && Array.isArray(def.tiles) && Array.isArray(def.pois)) {
          this.cb.onImportJSON?.(def);
          this.cb.onStatusToast?.(
            `⬆️ Imported "${def.name}" (${def.cols}×${def.rows})!`,
            'success'
          );
          this.render();
        } else {
          this.cb.onStatusToast?.('Invalid Overworld JSON schema.', 'warn');
        }
      } catch {
        this.cb.onStatusToast?.('Failed to parse JSON map file.', 'warn');
      }
    };
    reader.readAsText(file);
  }

  public destroy(): void {
    this.panelEl.remove();
    this.fileInputEl.remove();
  }
}
