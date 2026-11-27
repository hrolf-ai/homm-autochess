import {
  OverworldDefinition,
  OverworldPOIConfig,
  OverworldTerrainType,
} from '../types/contracts';
import { MapTemplateId } from '../overworld/MapGenerator';

export type EditorToolKind =
  | { category: 'terrain'; terrain: OverworldTerrainType }
  | {
      category: 'poi';
      presetId:
        | 'town'
        | 'mine_gold'
        | 'mine_crystal'
        | 'dwelling_watchtower'
        | 'dwelling_sanctuary'
        | 'shrine_artifact'
        | 'treasure_chest'
        | 'enemy_normal'
        | 'enemy_elite'
        | 'enemy_boss';
    }
  | { category: 'hero_start' }
  | { category: 'erase_poi' };

export interface MapEditorCallbacks {
  onPaintTerrain: (col: number, row: number, terrain: OverworldTerrainType) => void;
  onPlacePOI: (poi: OverworldPOIConfig) => void;
  onRemovePOI: (col: number, row: number) => void;
  onMoveHeroStart: (col: number, row: number) => void;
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
  onStatusToast?: (msg: string, tone?: 'info' | 'success' | 'warn') => void;
}

export class MapEditorUI {
  private container: HTMLElement;
  private cb: MapEditorCallbacks;
  private panelEl!: HTMLElement;
  private openState = false;

  private activeTool: EditorToolKind = {
    category: 'terrain',
    terrain: 'road',
  };
  private activeToolKey = 'terrain:road';

  private rmgSeed = 777;
  private rmgTemplate: MapTemplateId = 'valley';
  private rmgSize = '12x10';

  constructor(container: HTMLElement, callbacks: MapEditorCallbacks) {
    this.container = container;
    this.cb = callbacks;
    this.buildDOM();
    this.render();
  }

  private buildDOM(): void {
    this.panelEl = document.createElement('aside');
    this.panelEl.id = 'overworld-map-editor-panel';
    this.panelEl.className = 'ow-map-editor-panel is-hidden';
    this.container.appendChild(this.panelEl);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    this.openState = true;
    this.panelEl.classList.remove('is-hidden');
    this.cb.onToggleEditorOverlay?.(true);
    this.render();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.panelEl.classList.add('is-hidden');
    this.cb.onToggleEditorOverlay?.(false);
  }

  public toggle(): void {
    if (this.openState) {
      this.close();
    } else {
      this.open();
    }
  }

  /**
   * Applies the currently selected Map Editor brush to tile (col, row).
   */
  public applyBrushAt(col: number, row: number, isDrag = false): void {
    if (!this.openState) return;

    if (this.activeTool.category === 'terrain') {
      this.cb.onPaintTerrain(col, row, this.activeTool.terrain);
      return;
    }

    // Don't spam POI placement while dragging pointer across tiles
    if (isDrag) return;

    if (this.activeTool.category === 'erase_poi') {
      this.cb.onRemovePOI(col, row);
      this.cb.onStatusToast?.(`🧹 Cleared POI at (${col}, ${row}).`, 'info');
      return;
    }

    if (this.activeTool.category === 'hero_start') {
      this.cb.onMoveHeroStart(col, row);
      this.cb.onStatusToast?.(
        `🐎 Relocated Lord Vaelen to (${col}, ${row}).`,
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
      this.cb.onStatusToast?.(
        `✨ Placed ${poi.name} at (${col}, ${row}) with HoMM2 collision footprint.`,
        'success'
      );
    }
  }

  private buildPOIConfigFromPreset(
    presetId: string,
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
          description: 'Royal stronghold of Haven. Recruit troops and build dwellings.',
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
      case 'shrine_artifact':
        return {
          id: `shrine_${suffix}`,
          name: 'Relic Shrine',
          type: 'shrine_artifact',
          col,
          row,
          description: 'Ancient shrine bestowing the Soul Harvester relic.',
          icon: '💀',
          artifactId: 'soul_harvester',
        };
      case 'treasure_chest':
        return {
          id: `chest_${suffix}`,
          name: 'Royal Treasure Chest',
          type: 'treasure_chest',
          col,
          row,
          description: 'Contains +650 Gold and +60 Hero XP.',
          icon: '📦',
          chestGoldReward: 650,
          chestXpReward: 60,
        };
      case 'enemy_elite':
        return {
          id: `enc_elite_${suffix}`,
          name: 'Umbral Warband',
          type: 'enemy_army',
          col,
          row,
          description: 'Elite Vampire Lord host (+1200 Gold, +5 Crystals).',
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
        };
      case 'enemy_boss':
        return {
          id: `enc_boss_${suffix}`,
          name: "Dreadlord's Legion",
          type: 'enemy_army',
          col,
          row,
          description: 'Supreme Black Dragon boss citadel (+2500 Gold, +10 Crystals).',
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
        };
      case 'enemy_normal':
      default:
        return {
          id: `enc_raider_${suffix}`,
          name: 'Vanguard Raiders',
          type: 'enemy_army',
          col,
          row,
          description: 'Hostile Swordsman warband (+800 Gold, +3 Crystals).',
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
        };
    }
  }

  public render(): void {
    const terrainTools: Array<{
      key: string;
      label: string;
      icon: string;
      terrain: OverworldTerrainType;
    }> = [
      { key: 'terrain:grass', label: 'Grassland', icon: '🌿', terrain: 'grass' },
      { key: 'terrain:road', label: 'Cobble Road', icon: '🛤️', terrain: 'road' },
      { key: 'terrain:forest', label: 'Forest (2 MP)', icon: '🌲', terrain: 'forest' },
      { key: 'terrain:mountain', label: 'Mountain Peak', icon: '⛰️', terrain: 'mountain' },
      { key: 'terrain:water', label: 'Lake Water', icon: '🌊', terrain: 'water' },
      { key: 'terrain:corrupted', label: 'Volcanic Badland', icon: '🌋', terrain: 'corrupted' },
    ];

    const poiTools: Array<{
      key: string;
      label: string;
      icon: string;
      tool: EditorToolKind;
    }> = [
      {
        key: 'poi:town',
        label: 'Haven Castle',
        icon: '🏰',
        tool: { category: 'poi', presetId: 'town' },
      },
      {
        key: 'poi:mine_gold',
        label: 'Gold Mine',
        icon: '⛏️',
        tool: { category: 'poi', presetId: 'mine_gold' },
      },
      {
        key: 'poi:mine_crystal',
        label: 'Crystal Cavern',
        icon: '💎',
        tool: { category: 'poi', presetId: 'mine_crystal' },
      },
      {
        key: 'poi:dwelling_watchtower',
        label: 'Watchtower',
        icon: '🛡️',
        tool: { category: 'poi', presetId: 'dwelling_watchtower' },
      },
      {
        key: 'poi:dwelling_sanctuary',
        label: 'Sanctuary',
        icon: '✨',
        tool: { category: 'poi', presetId: 'dwelling_sanctuary' },
      },
      {
        key: 'poi:shrine_artifact',
        label: 'Relic Shrine',
        icon: '💀',
        tool: { category: 'poi', presetId: 'shrine_artifact' },
      },
      {
        key: 'poi:treasure_chest',
        label: 'Treasure Chest',
        icon: '📦',
        tool: { category: 'poi', presetId: 'treasure_chest' },
      },
      {
        key: 'poi:enemy_normal',
        label: 'Raiders (Normal)',
        icon: '⚔️',
        tool: { category: 'poi', presetId: 'enemy_normal' },
      },
      {
        key: 'poi:enemy_elite',
        label: 'Vampires (Elite)',
        icon: '🗡️',
        tool: { category: 'poi', presetId: 'enemy_elite' },
      },
      {
        key: 'poi:enemy_boss',
        label: 'Dreadlord (Boss)',
        icon: '👑',
        tool: { category: 'poi', presetId: 'enemy_boss' },
      },
      {
        key: 'hero_start',
        label: 'Move Hero',
        icon: '🐎',
        tool: { category: 'hero_start' },
      },
      {
        key: 'erase_poi',
        label: 'Delete POI',
        icon: '🧹',
        tool: { category: 'erase_poi' },
      },
    ];

    this.panelEl.innerHTML = `
      <div class="me-header">
        <div>
          <span class="me-tag">HOMM2 WORLD BUILDER</span>
          <h3 class="me-title">🛠️ Map Editor & Generator</h3>
        </div>
        <button type="button" id="btn-close-map-editor" class="hud-btn hud-btn-secondary me-close-btn">✕</button>
      </div>

      <div class="me-section">
        <div class="me-section-title">🎲 Procedural Random Map Generator</div>
        <div class="me-rmg-grid">
          <label class="me-field">
            <span>Seed</span>
            <div class="me-seed-row">
              <input type="number" id="me-rmg-seed" value="${this.rmgSeed}" class="me-input" />
              <button type="button" id="btn-random-seed" class="hud-btn hud-btn-secondary me-mini-btn" title="Roll new random seed">🎲</button>
            </div>
          </label>
          <label class="me-field">
            <span>Map Size</span>
            <select id="me-rmg-size" class="me-select">
              <option value="12x10" ${this.rmgSize === '12x10' ? 'selected' : ''}>12 × 10 (Standard)</option>
              <option value="14x10" ${this.rmgSize === '14x10' ? 'selected' : ''}>14 × 10 (Wide)</option>
              <option value="16x12" ${this.rmgSize === '16x12' ? 'selected' : ''}>16 × 12 (Grand)</option>
            </select>
          </label>
        </div>

        <label class="me-field" style="margin-top:6px;">
          <span>Biome Template</span>
          <select id="me-rmg-template" class="me-select">
            <option value="valley" ${this.rmgTemplate === 'valley' ? 'selected' : ''}>Valley of Aethelgard (Balanced Frontier)</option>
            <option value="archipelago" ${this.rmgTemplate === 'archipelago' ? 'selected' : ''}>Twin Rivers Basin (River Crossings)</option>
            <option value="citadel_war" ${this.rmgTemplate === 'citadel_war' ? 'selected' : ''}>Volcanic Crucible (Mountain Strongholds)</option>
          </select>
        </label>

        <div class="me-rmg-actions">
          <button type="button" id="btn-generate-map" class="hud-btn hud-btn-primary me-full-btn">
            ✨ Generate Random Map
          </button>
          <button type="button" id="btn-reset-default-map" class="hud-btn hud-btn-secondary me-half-btn">
            🔄 Default Map
          </button>
          <button type="button" id="btn-export-map-json" class="hud-btn hud-btn-secondary me-half-btn">
            📋 Copy JSON
          </button>
        </div>
      </div>

      <div class="me-section">
        <div class="me-section-title">🖌️ Terrain Brush (Click / Drag on Grid)</div>
        <div class="me-brush-grid">
          ${terrainTools
            .map(
              (t) => `
            <button
              type="button"
              class="me-brush-btn ${this.activeToolKey === t.key ? 'is-active' : ''}"
              data-terrain-brush="${t.terrain}"
              data-tool-key="${t.key}"
            >
              <span>${t.icon}</span>
              <span>${t.label}</span>
            </button>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="me-section">
        <div class="me-section-title">🏰 Place Buildings & Monsters (Auto-Footprint)</div>
        <div class="me-brush-grid">
          ${poiTools
            .map(
              (p) => `
            <button
              type="button"
              class="me-brush-btn ${this.activeToolKey === p.key ? 'is-active' : ''}"
              data-poi-tool="${p.key}"
            >
              <span>${p.icon}</span>
              <span>${p.label}</span>
            </button>
          `
            )
            .join('')}
        </div>
        <p class="me-hint">
          Amber grid cells mark impassable multi-tile building walls/roofs; gold/crimson diamonds mark front entrance tiles.
        </p>
      </div>
    `;

    this.bindEvents(poiTools);
  }

  private bindEvents(
    poiTools: Array<{ key: string; tool: EditorToolKind }>
  ): void {
    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-close-map-editor')
      ?.addEventListener('click', () => this.close());

    const seedInput = this.panelEl.querySelector<HTMLInputElement>('#me-rmg-seed');
    seedInput?.addEventListener('change', () => {
      this.rmgSeed = parseInt(seedInput.value, 10) || 1337;
    });

    const sizeSelect = this.panelEl.querySelector<HTMLSelectElement>('#me-rmg-size');
    sizeSelect?.addEventListener('change', () => {
      this.rmgSize = sizeSelect.value;
    });

    const tplSelect = this.panelEl.querySelector<HTMLSelectElement>('#me-rmg-template');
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
          cols || 12,
          rows || 10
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
          cols || 12,
          rows || 10
        );
      });

    this.panelEl
      .querySelector<HTMLButtonElement>('#btn-reset-default-map')
      ?.addEventListener('click', () => {
        this.cb.onResetDefaultMap();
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
          `📋 Exported "${exported.name}" (${exported.cols}×${exported.rows}, ${exported.pois.length} POIs) to clipboard!`,
          'success'
        );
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
      .querySelectorAll<HTMLButtonElement>('[data-poi-tool]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.poiTool;
          const found = poiTools.find((p) => p.key === key);
          if (found) {
            this.activeTool = found.tool;
            this.activeToolKey = found.key;
            this.render();
          }
        });
      });
  }

  public destroy(): void {
    this.panelEl.remove();
  }
}
