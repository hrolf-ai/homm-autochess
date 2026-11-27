import {
  ArchetypeId,
  ArtifactDefinition,
  AxialCoord,
  CameraViewportNormalized,
  OverworldPOISnapshot,
  OverworldScenarioId,
  OverworldSnapshot,
  OverworldTerrainType,
  UnitDefinition,
} from '../types/contracts';

export type ProjectOverworldHexFn = (
  col: number,
  row: number,
  yOffset?: number
) => { x: number; y: number; visible: boolean } | null;

export interface OverworldRaycastResult {
  hex: AxialCoord | null;
  col: number | null;
  row: number | null;
  poiId?: string | null;
}

export interface OverworldHUDCallbacks {
  getSnapshot: () => OverworldSnapshot | null;
  getIsActiveMode: () => boolean;
  getUnitDefinitions: () => UnitDefinition[];
  getArtifactDefinitions: () => ArtifactDefinition[];
  onMoveHeroToTile: (col: number, row: number) => void;
  onClickPOI: (poi: OverworldPOISnapshot) => void;
  onOpenTownModal: () => void;
  onEndDayTurn: () => void;
  onEngageNearestEnemy: () => void;
  onSwitchToArena: () => void;
  onLoadScenario?: (scenarioId: OverworldScenarioId) => void;
  onToggleFogOfWar?: () => void;
  onCenterOnHero?: () => void;
  getViewportNormalized?: () => CameraViewportNormalized | null;
  onPanMinimapNormalized?: (normX: number, normY: number) => void;
  onToggleMapEditor?: () => void;
  onQuickRandomMap?: () => void;
  isMapEditorOpen?: () => boolean;
  onEditorBrushTile?: (col: number, row: number, isDrag: boolean) => void;
  onEditorHoverTile?: (col: number | null, row: number | null) => void;
  raycastOverworld?: (
    clientX: number,
    clientY: number
  ) => OverworldRaycastResult | null;
  setHoveredOverworldHex?: (
    hex: AxialCoord | null,
    passable?: boolean
  ) => void;
  projectOverworldHex?: ProjectOverworldHexFn;
  projectHeroPosition?: () => { x: number; y: number; visible: boolean } | null;
}

const ARCHETYPE_ICONS: Record<ArchetypeId, string> = {
  Tank: '🛡️',
  Assassin: '🗡️',
  Archer: '🏹',
  Support: '✨',
};

const UNIT_HOMM2_PORTRAITS: Record<string, string> = {
  royal_pikeman: '/assets/homm2/ui/unit_pikeman.png',
  aegis_vanguard: '/assets/homm2/ui/unit_pikeman.png',
  elven_longbow: '/assets/homm2/ui/unit_archer.png',
  sylvan_marksman: '/assets/homm2/ui/unit_archer.png',
  shadow_stalker: '/assets/homm2/ui/unit_assassin.png',
  shadow_blade: '/assets/homm2/ui/unit_assassin.png',
  sun_cleric: '/assets/homm2/ui/unit_cleric.png',
  luminary_cleric: '/assets/homm2/ui/unit_cleric.png',
};

const ARTIFACT_HOMM2_ICONS: Record<string, string> = {
  aegis_of_thorns: '/assets/homm2/ui/art_aegis.png',
  cinderblade: '/assets/homm2/ui/art_cinderblade.png',
  vampiric_banner: '/assets/homm2/ui/art_vampiric.png',
  soul_harvester: '/assets/homm2/ui/art_soul_harvester.png',
};

const MINIMAP_SIZE = 196;

const MINIMAP_TERRAIN_COLORS: Record<OverworldTerrainType, string> = {
  grass: '#2f6f32',
  forest: '#1d4d24',
  dirt: '#7c4d2b',
  snow: '#e2e8f0',
  swamp: '#2d4f43',
  desert: '#d6a74e',
  beach: '#dfc184',
  corrupted: '#6d2828',
  water: '#1d4ed8',
  mountain: '#475569',
  road: '#a16207',
  citadel: '#fde047',
};

function offsetToAxialLocal(col: number, row: number): AxialCoord {
  return {
    q: col,
    r: row - Math.floor(col / 2),
  };
}

function detectActiveScenario(snap: OverworldSnapshot): OverworldScenarioId {
  const lowerId = (snap.id || '').toLowerCase();
  const lowerName = (snap.name || '').toLowerCase();
  if (
    snap.cols >= 50 ||
    lowerId.includes('broken') ||
    lowerName.includes('broken alliance')
  ) {
    return 'broken_alliance';
  }
  if (
    lowerId.includes('random') ||
    lowerId.includes('proc') ||
    snap.name.includes('#')
  ) {
    return 'random_map';
  }
  return 'valley_campaign';
}

export class OverworldHUD {
  private hudContainer: HTMLElement;
  private badgeContainer: HTMLElement;
  private canvas: HTMLCanvasElement;
  private cb: OverworldHUDCallbacks;

  private rootEl!: HTMLDivElement;
  private topBarEl!: HTMLElement;
  private chronicleCardEl!: HTMLElement;
  private rightColumnEl!: HTMLElement;
  private minimapHeaderEl!: HTMLDivElement;
  private minimapCanvasEl!: HTMLCanvasElement;
  private minimapBaseCanvas: HTMLCanvasElement;
  private rightControlsBodyEl!: HTMLDivElement;
  private bottomDockEl!: HTMLElement;
  private poiBadgeLayerEl!: HTMLDivElement;

  private poiBadgeEls: Map<string, HTMLDivElement> = new Map();
  private heroBadgeEl: HTMLDivElement | null = null;
  private lastChronicleMessage =
    'Click any Adventure tile, POI badge, or Minimap location to march Lord Vaelen across the realm.';

  private inspectedCoord: { col: number; row: number } | null = null;
  private inspectorBoxEl: HTMLElement | null = null;

  private boundCanvasPointerMove: (e: PointerEvent) => void;
  private boundCanvasPointerDown: (e: PointerEvent) => void;
  private boundCanvasPointerLeave: () => void;
  private boundWindowPointerUp: () => void;

  private isEditorDragging = false;
  private isMinimapDragging = false;
  private lastPaintedCoordKey = '';
  private lastHoveredCoordKey = '';

  constructor(
    hudContainer: HTMLElement,
    badgeContainer: HTMLElement,
    canvas: HTMLCanvasElement,
    callbacks: OverworldHUDCallbacks
  ) {
    this.hudContainer = hudContainer;
    this.badgeContainer = badgeContainer;
    this.canvas = canvas;
    this.cb = callbacks;

    this.minimapBaseCanvas = document.createElement('canvas');
    this.minimapBaseCanvas.width = MINIMAP_SIZE;
    this.minimapBaseCanvas.height = MINIMAP_SIZE;

    this.boundCanvasPointerMove = (e) => this.handleCanvasPointerMove(e);
    this.boundCanvasPointerDown = (e) => this.handleCanvasPointerDown(e);
    this.boundCanvasPointerLeave = () => {
      this.cb.setHoveredOverworldHex?.(null, false);
      this.cb.onEditorHoverTile?.(null, null);
    };
    this.boundWindowPointerUp = () => {
      this.isEditorDragging = false;
      this.isMinimapDragging = false;
      this.lastPaintedCoordKey = '';
    };

    this.buildDOM();
    this.bindCanvasListeners();
    this.render();
  }

  private buildDOM(): void {
    this.rootEl = document.createElement('div');
    this.rootEl.id = 'overworld-hud-root';
    this.rootEl.className = 'overworld-hud-root';

    this.topBarEl = document.createElement('header');
    this.topBarEl.id = 'overworld-top-bar';
    this.topBarEl.className = 'overworld-top-bar homm2-stone-panel';

    this.chronicleCardEl = document.createElement('aside');
    this.chronicleCardEl.id = 'overworld-chronicle-card';
    this.chronicleCardEl.className =
      'overworld-chronicle-card homm2-stone-panel';

    // Persistent Right-Hand HoMM2 Command Column (~236px wide)
    this.rightColumnEl = document.createElement('aside');
    this.rightColumnEl.id = 'overworld-right-column';
    this.rightColumnEl.className = 'overworld-right-column homm2-stone-panel';

    const minimapFrame = document.createElement('div');
    minimapFrame.className = 'ow-minimap-frame';

    this.minimapHeaderEl = document.createElement('div');
    this.minimapHeaderEl.className = 'ow-minimap-header';

    const bezel = document.createElement('div');
    bezel.className = 'ow-minimap-bezel';

    this.minimapCanvasEl = document.createElement('canvas');
    this.minimapCanvasEl.id = 'ow-minimap-canvas';
    this.minimapCanvasEl.className = 'ow-minimap-canvas';
    this.minimapCanvasEl.width = MINIMAP_SIZE;
    this.minimapCanvasEl.height = MINIMAP_SIZE;

    bezel.appendChild(this.minimapCanvasEl);
    minimapFrame.appendChild(this.minimapHeaderEl);
    minimapFrame.appendChild(bezel);

    this.rightControlsBodyEl = document.createElement('div');
    this.rightControlsBodyEl.className = 'ow-right-controls-body';

    this.rightColumnEl.appendChild(minimapFrame);
    this.rightColumnEl.appendChild(this.rightControlsBodyEl);

    this.bottomDockEl = document.createElement('footer');
    this.bottomDockEl.id = 'overworld-bottom-dock';
    this.bottomDockEl.className = 'overworld-bottom-dock homm2-stone-panel';

    this.rootEl.appendChild(this.topBarEl);
    this.rootEl.appendChild(this.chronicleCardEl);
    this.rootEl.appendChild(this.rightColumnEl);
    this.rootEl.appendChild(this.bottomDockEl);
    this.hudContainer.appendChild(this.rootEl);

    this.poiBadgeLayerEl = document.createElement('div');
    this.poiBadgeLayerEl.id = 'overworld-poi-badges';
    this.poiBadgeLayerEl.className = 'overworld-poi-badges';
    this.badgeContainer.appendChild(this.poiBadgeLayerEl);

    this.bindMinimapEvents();
  }

  private bindMinimapEvents(): void {
    const panFromEvent = (e: PointerEvent) => {
      const rect = this.minimapCanvasEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const normX = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / rect.width)
      );
      const normY = Math.max(
        0,
        Math.min(1, (e.clientY - rect.top) / rect.height)
      );
      this.cb.onPanMinimapNormalized?.(normX, normY);
      this.drawMinimapComposite();
    };

    this.minimapCanvasEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      this.isMinimapDragging = true;
      try {
        this.minimapCanvasEl.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors in synthetic test events
      }
      panFromEvent(e);
    });

    this.minimapCanvasEl.addEventListener('pointermove', (e) => {
      if (!this.isMinimapDragging) return;
      e.stopPropagation();
      panFromEvent(e);
    });

    this.minimapCanvasEl.addEventListener('pointerup', (e) => {
      if (!this.isMinimapDragging) return;
      this.isMinimapDragging = false;
      try {
        this.minimapCanvasEl.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });
  }

  private bindCanvasListeners(): void {
    this.canvas.addEventListener('pointermove', this.boundCanvasPointerMove);
    this.canvas.addEventListener('pointerdown', this.boundCanvasPointerDown);
    this.canvas.addEventListener('pointerleave', this.boundCanvasPointerLeave);
    window.addEventListener('pointerup', this.boundWindowPointerUp);
  }

  private handleCanvasPointerMove(e: PointerEvent): void {
    if (!this.cb.getIsActiveMode()) return;
    if (!this.cb.raycastOverworld || !this.cb.setHoveredOverworldHex) return;

    const hit = this.cb.raycastOverworld(e.clientX, e.clientY);
    if (!hit || hit.col === null || hit.row === null) {
      this.cb.setHoveredOverworldHex(null, false);
      this.cb.onEditorHoverTile?.(null, null);
      return;
    }

    const coordKey = `${hit.col},${hit.row}`;

    if (this.cb.isMapEditorOpen?.()) {
      this.cb.onEditorHoverTile?.(hit.col, hit.row);
      if (this.isEditorDragging && coordKey !== this.lastPaintedCoordKey) {
        this.lastPaintedCoordKey = coordKey;
        this.cb.onEditorBrushTile?.(hit.col, hit.row, true);
      }
      this.cb.setHoveredOverworldHex(null, true);
      return;
    }

    const snap = this.cb.getSnapshot();
    const tile = snap?.tiles.find(
      (t) => t.col === hit.col && t.row === hit.row
    );
    const passable = tile ? tile.passable : true;
    const hex = hit.hex ?? offsetToAxialLocal(hit.col, hit.row);
    this.cb.setHoveredOverworldHex(hex, passable);

    if (coordKey !== this.lastHoveredCoordKey) {
      this.lastHoveredCoordKey = coordKey;
      this.inspectedCoord = { col: hit.col, row: hit.row };
      if (snap && this.inspectorBoxEl) {
        this.inspectorBoxEl.innerHTML = this.buildTileInspectorInnerHtml(snap);
      }
    }
  }

  private handleCanvasPointerDown(e: PointerEvent): void {
    if (!this.cb.getIsActiveMode()) return;
    if (e.button !== 0) return;
    if (!this.cb.raycastOverworld) return;

    const hit = this.cb.raycastOverworld(e.clientX, e.clientY);
    if (!hit) return;

    if (
      this.cb.isMapEditorOpen?.() &&
      hit.col !== null &&
      hit.row !== null
    ) {
      this.isEditorDragging = true;
      this.lastPaintedCoordKey = `${hit.col},${hit.row}`;
      this.cb.onEditorBrushTile?.(hit.col, hit.row, false);
      return;
    }

    const snap = this.cb.getSnapshot();
    if (!snap) return;

    if (hit.col !== null && hit.row !== null) {
      this.inspectedCoord = { col: hit.col, row: hit.row };
    }

    if (hit.poiId) {
      const poi = snap.pois.find((p) => p.id === hit.poiId);
      if (poi) {
        this.cb.onClickPOI(poi);
        return;
      }
    }

    if (hit.col !== null && hit.row !== null) {
      const poiAtTile = snap.pois.find(
        (p) => p.col === hit.col && p.row === hit.row && !p.defeated
      );
      if (poiAtTile) {
        this.cb.onClickPOI(poiAtTile);
      } else {
        this.cb.onMoveHeroToTile(hit.col, hit.row);
      }
    }
  }

  public setVisible(visible: boolean): void {
    this.rootEl.classList.toggle('is-hidden', !visible);
    this.poiBadgeLayerEl.classList.toggle('is-hidden', !visible);
  }

  public setChronicleMessage(message: string): void {
    this.lastChronicleMessage = message;
    this.renderChronicleCard();
  }

  /**
   * Executes the "March (M)" command toward the inspected tile or nearest undefeated objective.
   */
  public triggerMarchCommand(): void {
    const snap = this.cb.getSnapshot();
    if (!snap) return;
    if (
      this.inspectedCoord &&
      (this.inspectedCoord.col !== snap.hero.col ||
        this.inspectedCoord.row !== snap.hero.row)
    ) {
      const poi = snap.pois.find(
        (p) =>
          p.col === this.inspectedCoord!.col &&
          p.row === this.inspectedCoord!.row &&
          !p.defeated
      );
      if (poi) {
        this.cb.onClickPOI(poi);
      } else {
        this.cb.onMoveHeroToTile(
          this.inspectedCoord.col,
          this.inspectedCoord.row
        );
      }
      return;
    }
    this.cb.onEngageNearestEnemy();
  }

  public render(snapshotOverride?: OverworldSnapshot | null): void {
    const snap = snapshotOverride ?? this.cb.getSnapshot();
    if (!snap) return;

    const editorOpen = Boolean(this.cb.isMapEditorOpen?.());
    this.chronicleCardEl.classList.toggle('is-hidden', editorOpen);

    this.renderTopBar(snap);
    if (!editorOpen) {
      this.renderChronicleCard(snap);
    }
    this.renderRightCommandColumn(snap);
    this.bakeMinimapBaseLayer(snap);
    this.drawMinimapComposite(snap);
    this.renderBottomDock(snap);
    this.syncPOIBadges(snap);
    this.updatePositions();
  }

  private renderTopBar(snap: OverworldSnapshot): void {
    const {
      hero,
      week,
      day,
      dailyGoldIncome,
      dailyCrystalIncome,
      fogOfWarEnabled,
    } = snap;

    const activeScenario = detectActiveScenario(snap);
    const editorOpen = Boolean(this.cb.isMapEditorOpen?.());

    this.topBarEl.innerHTML = `
      <div class="ow-brand-and-resources">
        <div class="ow-kingdom-brand" title="${snap.subtitle || snap.name}">
          <img src="/assets/homm2/ui/crest_blue.png" alt="Crest" class="ow-crest-img" />
          <div class="ow-hero-titles">
            <span class="ow-hero-name">${snap.name}</span>
            <span class="ow-hero-subtitle">${snap.cols}×${snap.rows} Square Grid</span>
          </div>
        </div>

        <div class="ow-resource-strip">
          <div class="ow-res-chip chip-gold" title="Kingdom Gold Treasury & Daily Income">
            <img src="/assets/homm2/ui/res_gold.png" alt="Gold" class="ow-res-pixel-icon" />
            <span class="res-value" id="ow-gold-value">${hero.gold}</span>
            <span class="res-delta">(+${dailyGoldIncome}/d)</span>
          </div>

          <div class="ow-res-chip chip-crystals" title="Starlight Crystals & Daily Mine Yield">
            <img src="/assets/homm2/ui/res_crystal.png" alt="Crystals" class="ow-res-pixel-icon" />
            <span class="res-value" id="ow-crystals-value">${hero.crystals}</span>
            <span class="res-delta">(+${dailyCrystalIncome}/d)</span>
          </div>

          <div class="ow-res-chip chip-calendar" title="HoMM2 Kingdom Calendar (Day 1 of each Week replenishes Town Dwellings)">
            <span class="res-value" id="ow-calendar-value">W${week} • D${day}</span>
          </div>
        </div>
      </div>

      <div class="ow-scenario-pills" role="group" aria-label="Adventure Scenario Selector">
        <button
          type="button"
          class="ow-scenario-pill ${activeScenario === 'broken_alliance' ? 'is-active' : ''}"
          data-scenario-id="broken_alliance"
          title="Load authentic 72×72 HoMM2 Broken Alliance scenario"
        >
          🗺️ Broken Alliance 72×72
        </button>
        <button
          type="button"
          class="ow-scenario-pill ${activeScenario === 'valley_campaign' ? 'is-active' : ''}"
          data-scenario-id="valley_campaign"
          title="Load Solaris / Valley of Aethelgard Campaign"
        >
          🏰 Solaris Campaign
        </button>
        <button
          type="button"
          id="btn-random-map"
          class="ow-scenario-pill ${activeScenario === 'random_map' ? 'is-active' : ''}"
          data-scenario-id="random_map"
          title="Generate a fresh seeded Voronoi Random Map"
        >
          🎲 Random RMG
        </button>
      </div>

      <div class="ow-actions-bar">
        <button
          type="button"
          id="btn-toggle-fow"
          class="hud-btn ${fogOfWarEnabled ? 'hud-btn-accent' : 'hud-btn-secondary'} ow-action-btn"
          title="Toggle Classic HoMM2 Unexplored Fog of War Shroud"
        >
          🌫️ Fog: ${fogOfWarEnabled ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          id="btn-toggle-map-editor"
          class="hud-btn ${editorOpen ? 'hud-btn-accent' : 'hud-btn-secondary'} ow-action-btn"
          title="Open HoMM2 Map Editor & Region RMG Studio"
        >
          🛠️ Map Editor
        </button>

        <button
          type="button"
          id="btn-switch-to-arena"
          class="hud-btn hud-btn-overworld ow-action-btn"
          title="Switch directly to the 7×8 Tactical Hex Arena Sandbox"
        >
          ⚔️ Arena Sandbox
        </button>
      </div>
    `;

    this.topBarEl
      .querySelectorAll<HTMLButtonElement>('[data-scenario-id]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const scen = btn.dataset.scenarioId as OverworldScenarioId;
          if (this.cb.onLoadScenario) {
            this.cb.onLoadScenario(scen);
          } else if (scen === 'random_map') {
            this.cb.onQuickRandomMap?.();
          }
        });
      });

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-toggle-fow')
      ?.addEventListener('click', () => this.cb.onToggleFogOfWar?.());

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-toggle-map-editor')
      ?.addEventListener('click', () => this.cb.onToggleMapEditor?.());

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-switch-to-arena')
      ?.addEventListener('click', () => this.cb.onSwitchToArena());
  }

  private renderRightCommandColumn(snap: OverworldSnapshot): void {
    const { hero, week, day, pois, dwellings } = snap;

    const remainingEnemies = pois.filter(
      (p) => p.type === 'enemy_army' && !p.defeated
    );
    const totalRecruitableInTown = dwellings
      .filter((d) => d.isBuilt)
      .reduce((acc, d) => acc + d.availableCount, 0);

    const mpPct =
      hero.maxMovementPoints > 0
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round((hero.movementPoints / hero.maxMovementPoints) * 100)
            )
          )
        : 0;
    const xpPct =
      hero.xpToNextLevel > 0
        ? Math.max(
            0,
            Math.min(100, Math.round((hero.xp / hero.xpToNextLevel) * 100))
          )
        : 0;

    const month = Math.floor((week - 1) / 4) + 1;
    const weekOfMonth = ((week - 1) % 4) + 1;
    const sunMoonIdx = Math.max(0, (day - 1) % 5);

    this.minimapHeaderEl.innerHTML = `
      <span class="minimap-title">🧭 KINGDOM RADAR</span>
      <span class="minimap-meta">${snap.cols}×${snap.rows}</span>
    `;

    this.rightControlsBodyEl.innerHTML = `
      <div class="ow-cmd-hero-box">
        <div class="ow-cmd-hero-top">
          <img
            src="/assets/homm2/ui/hero_portrait.png"
            alt="${hero.name}"
            class="ow-cmd-hero-portrait"
          />
          <div class="ow-cmd-hero-stats">
            <div class="ow-cmd-hero-name-row">
              <strong class="ow-cmd-hero-name">${hero.name}</strong>
              <button
                type="button"
                id="btn-center-hero"
                class="ow-icon-gold-btn"
                title="Center Camera on Hero (H)"
              >🎯</button>
            </div>
            <span class="ow-cmd-hero-lvl">Lv.${hero.level} • ${hero.xp}/${hero.xpToNextLevel} XP</span>
            <div class="ow-xp-bar-track">
              <div class="ow-xp-bar-fill" style="width:${xpPct}%"></div>
            </div>
          </div>
        </div>

        <div class="ow-boot-mp-row" title="Hero Movement Points">
          <div class="ow-boot-mp-label">
            <span>👢 Movement</span>
            <strong id="ow-mp-value">${hero.movementPoints} / ${hero.maxMovementPoints} MP</strong>
          </div>
          <div class="ow-boot-mp-track">
            <div class="ow-boot-mp-fill" style="width:${mpPct}%"></div>
          </div>
        </div>

        <button
          type="button"
          id="btn-open-town"
          class="homm2-gold-btn ow-castle-quick-btn"
          title="Open Haven Citadel to build dwellings & recruit troops (T)"
        >
          <span>🏰 ${snap.townName || 'Haven Citadel'}</span>
          ${
            totalRecruitableInTown > 0
              ? `<span class="ow-castle-recruit-pill">+${totalRecruitableInTown}</span>`
              : ''
          }
        </button>
      </div>

      <div class="ow-sunmoon-box" title="Rising Sun & Starry Moon Kingdom Calendar">
        <img
          src="/assets/homm2/ui/sunmoon_${sunMoonIdx}.png"
          alt="Sun & Moon Dial"
          class="ow-sunmoon-img"
        />
        <div class="ow-sunmoon-caption">
          Month ${month}, Week ${weekOfMonth}, Day ${day}
        </div>
      </div>

      <div class="ow-adv-btn-grid">
        <button
          type="button"
          id="btn-cmd-march"
          class="homm2-carved-cmd-btn"
          title="March Hero toward inspected tile or nearest foe (Hotkey: M)"
        >
          <img src="/assets/homm2/ui/btn_move.png" alt="March" class="ow-adv-btn-icon" />
          <span>March <kbd>M</kbd></span>
        </button>

        <button
          type="button"
          id="btn-cmd-castle"
          class="homm2-carved-cmd-btn"
          title="Open Sovereign Castle Screen (Hotkey: T)"
        >
          <img src="/assets/homm2/ui/btn_kingdom.png" alt="Castle" class="ow-adv-btn-icon" />
          <span>Castle <kbd>T</kbd></span>
        </button>

        <button
          type="button"
          id="btn-engage-nearest"
          class="homm2-carved-cmd-btn cmd-hostile"
          ${remainingEnemies.length === 0 ? 'disabled' : ''}
          title="March to & engage nearest Enemy Army (${remainingEnemies.length} remaining)"
        >
          <img src="/assets/homm2/ui/btn_next_hero.png" alt="Engage" class="ow-adv-btn-icon" />
          <span>Engage (${remainingEnemies.length})</span>
        </button>

        <button
          type="button"
          id="btn-end-day"
          class="homm2-carved-cmd-btn cmd-end-turn"
          title="End Day Turn — Collect Income & Restore Hero MP (Hotkey: E)"
        >
          <img src="/assets/homm2/ui/btn_end_turn.png" alt="End Day" class="ow-adv-btn-icon" />
          <span>End Day <kbd>E</kbd></span>
        </button>
      </div>
    `;

    this.rightControlsBodyEl
      .querySelector<HTMLButtonElement>('#btn-center-hero')
      ?.addEventListener('click', () => this.cb.onCenterOnHero?.());

    this.rightControlsBodyEl
      .querySelector<HTMLButtonElement>('#btn-open-town')
      ?.addEventListener('click', () => this.cb.onOpenTownModal());

    this.rightControlsBodyEl
      .querySelector<HTMLButtonElement>('#btn-cmd-march')
      ?.addEventListener('click', () => this.triggerMarchCommand());

    this.rightControlsBodyEl
      .querySelector<HTMLButtonElement>('#btn-cmd-castle')
      ?.addEventListener('click', () => this.cb.onOpenTownModal());

    this.rightControlsBodyEl
      .querySelector<HTMLButtonElement>('#btn-engage-nearest')
      ?.addEventListener('click', () => this.cb.onEngageNearestEnemy());

    this.rightControlsBodyEl
      .querySelector<HTMLButtonElement>('#btn-end-day')
      ?.addEventListener('click', () => this.cb.onEndDayTurn());
  }

  /**
   * Bakes the static terrain, POI dots, and Fog of War shroud onto the offscreen 196x196 canvas.
   */
  private bakeMinimapBaseLayer(snap: OverworldSnapshot): void {
    const ctx = this.minimapBaseCanvas.getContext('2d');
    if (!ctx) return;

    const cols = Math.max(1, snap.cols);
    const rows = Math.max(1, snap.rows);

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);

    const exploredSet = snap.fogOfWarEnabled
      ? new Set(snap.exploredTiles ?? [])
      : null;

    // 1. Paint Terrain Pixels cleanly with zero subpixel seams
    for (const tile of snap.tiles) {
      const c = tile.col;
      const r = tile.row;
      if (c < 0 || c >= cols || r < 0 || r >= rows) continue;

      const x0 = Math.floor((c * MINIMAP_SIZE) / cols);
      const y0 = Math.floor((r * MINIMAP_SIZE) / rows);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * MINIMAP_SIZE) / cols));
      const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * MINIMAP_SIZE) / rows));

      if (exploredSet && !exploredSet.has(`${c},${r}`)) {
        ctx.fillStyle = '#05070d';
      } else {
        ctx.fillStyle = MINIMAP_TERRAIN_COLORS[tile.terrain] ?? '#2f6f32';
      }
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }

    // 2. Paint POI Markers (respecting Fog of War shroud)
    const markerR = cols >= 50 ? 2.5 : cols >= 24 ? 3.2 : 4.2;

    for (const poi of snap.pois) {
      if (poi.defeated) continue;
      if (poi.type === 'treasure_chest' && poi.visited) continue;
      if (exploredSet && !exploredSet.has(`${poi.col},${poi.row}`)) continue;

      const px = ((poi.col + 0.5) / cols) * MINIMAP_SIZE;
      const py = ((poi.row + 0.5) / rows) * MINIMAP_SIZE;

      if (poi.type === 'town') {
        const sz = Math.max(5, markerR * 2.1);
        ctx.fillStyle =
          poi.owner === 'player'
            ? '#38bdf8'
            : poi.owner === 'enemy'
            ? '#ef4444'
            : '#cbd5e1';
        ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1;
        ctx.strokeRect(px - sz / 2, py - sz / 2, sz, sz);
      } else if (poi.type === 'enemy_army') {
        ctx.fillStyle = '#fb7185';
        ctx.beginPath();
        ctx.arc(px, py, markerR, 0, Math.PI * 2);
        ctx.fill();
      } else if (poi.type === 'mine_gold') {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(px - markerR + 0.5, py - markerR + 0.5, markerR * 1.7, markerR * 1.7);
      } else if (poi.type === 'mine_crystal') {
        ctx.fillStyle = '#22d3ee';
        ctx.fillRect(px - markerR + 0.5, py - markerR + 0.5, markerR * 1.7, markerR * 1.7);
      } else if (poi.type === 'dwelling') {
        ctx.fillStyle = '#4ade80';
        ctx.fillRect(px - markerR + 0.5, py - markerR + 0.5, markerR * 1.6, markerR * 1.6);
      } else if (poi.type === 'shrine_artifact') {
        ctx.fillStyle = '#c084fc';
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2, markerR * 0.85), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Draws the cached Minimap base + pulsing Hero cross + live White Camera Viewport Rectangle.
   */
  public drawMinimapComposite(snapshotOverride?: OverworldSnapshot | null): void {
    const ctx = this.minimapCanvasEl?.getContext('2d');
    if (!ctx) return;
    const snap = snapshotOverride ?? this.cb.getSnapshot();
    if (!snap) return;

    ctx.clearRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);
    ctx.drawImage(this.minimapBaseCanvas, 0, 0);

    const cols = Math.max(1, snap.cols);
    const rows = Math.max(1, snap.rows);

    // 1. Pulsing Gold-White Hero Cross
    const hx = ((snap.hero.col + 0.5) / cols) * MINIMAP_SIZE;
    const hy = ((snap.hero.row + 0.5) / rows) * MINIMAP_SIZE;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.006);
    const arm = 4.5 + pulse * 1.8;

    ctx.save();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(hx - arm, hy);
    ctx.lineTo(hx + arm, hy);
    ctx.moveTo(hx, hy - arm);
    ctx.lineTo(hx, hy + arm);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hx - arm + 1, hy);
    ctx.lineTo(hx + arm - 1, hy);
    ctx.moveTo(hx, hy - arm + 1);
    ctx.lineTo(hx, hy + arm - 1);
    ctx.stroke();
    ctx.restore();

    // 2. Live White Camera Viewport Rectangle
    const vp = this.cb.getViewportNormalized?.();
    if (vp) {
      const rw = Math.min(MINIMAP_SIZE - 2, Math.max(14, vp.width * MINIMAP_SIZE));
      const rh = Math.min(MINIMAP_SIZE - 2, Math.max(14, vp.height * MINIMAP_SIZE));
      const rx = Math.max(
        1,
        Math.min(MINIMAP_SIZE - rw - 1, vp.centerX * MINIMAP_SIZE - rw / 2)
      );
      const ry = Math.max(
        1,
        Math.min(MINIMAP_SIZE - rh - 1, vp.centerY * MINIMAP_SIZE - rh / 2)
      );

      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.lineWidth = 3;
      ctx.strokeRect(rx, ry, rw, rh);

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    }
  }

  private buildTileInspectorInnerHtml(snap: OverworldSnapshot): string {
    const coord = this.inspectedCoord ?? {
      col: snap.hero.col,
      row: snap.hero.row,
    };
    const key = `${coord.col},${coord.row}`;
    const isUnexplored =
      snap.fogOfWarEnabled && !(snap.exploredTiles ?? []).includes(key);

    if (isUnexplored) {
      return `
        <div class="ow-tile-insp-head">
          <span class="ow-tile-insp-name">🌫️ Unexplored Shroud (${coord.col}, ${coord.row})</span>
        </div>
        <div class="ow-tile-insp-sub">Scout closer with ${snap.hero.name} or claim a Watchtower to reveal.</div>
      `;
    }

    const tile = snap.tiles.find(
      (t) => t.col === coord.col && t.row === coord.row
    );
    const poi = snap.pois.find(
      (p) => p.col === coord.col && p.row === coord.row && !p.defeated
    );
    const zocHit = (snap.zocTiles ?? []).find(
      (z) => z.col === coord.col && z.row === coord.row
    );
    const isBlockedWall = (snap.blockedFootprintTiles ?? []).includes(key);

    const badges: string[] = [];
    if (poi?.type === 'enemy_army' || zocHit) {
      badges.push(
        `<span class="ow-zoc-badge" title="Classic HoMM2 8-Tile Monster Zone of Control triggers combat when stepped into">⚔️ 8-Tile ZOC</span>`
      );
    }
    if (
      poi &&
      (poi.isStayFront ||
        poi.type === 'treasure_chest' ||
        poi.spriteVariant?.startsWith('pile_') ||
        poi.spriteVariant === 'campfire')
    ) {
      badges.push(
        `<span class="ow-stayfront-badge" title="Hero collects this reward from the adjacent tile without stepping onto the obstacle">👣 Stay-Front Pickup</span>`
      );
    }
    if (isBlockedWall) {
      badges.push(`<span class="ow-wall-badge">🧱 Structure Wall</span>`);
    }

    if (poi) {
      return `
        <div class="ow-tile-insp-head">
          <span class="ow-tile-insp-name">${poi.icon} ${poi.name} <small>(${poi.col},${poi.row})</small></span>
        </div>
        <div class="ow-tile-insp-sub">${poi.description}</div>
        ${badges.length > 0 ? `<div class="ow-tile-insp-badges">${badges.join('')}</div>` : ''}
      `;
    }

    const terrainLabel = tile ? tile.terrain.toUpperCase() : 'GRASS';
    const costLabel =
      !tile || !tile.passable || isBlockedWall
        ? 'Impassable'
        : `${tile.moveCost} MP`;

    return `
      <div class="ow-tile-insp-head">
        <span class="ow-tile-insp-name">🧭 Tile (${coord.col}, ${coord.row}) — ${terrainLabel}</span>
        <span class="ow-tile-insp-cost">${costLabel}</span>
      </div>
      ${badges.length > 0 ? `<div class="ow-tile-insp-badges">${badges.join('')}</div>` : ''}
    `;
  }

  private renderChronicleCard(snapshotOverride?: OverworldSnapshot | null): void {
    const snap = snapshotOverride ?? this.cb.getSnapshot();
    if (!snap) return;

    const exploredSet = snap.fogOfWarEnabled
      ? new Set(snap.exploredTiles ?? [])
      : null;

    const capturedMines = snap.pois.filter(
      (p) =>
        (p.type === 'mine_gold' || p.type === 'mine_crystal') &&
        p.owner === 'player'
    ).length;
    const totalMines = snap.pois.filter(
      (p) => p.type === 'mine_gold' || p.type === 'mine_crystal'
    ).length;
    const defeatedEnemies = snap.pois.filter(
      (p) => p.type === 'enemy_army' && p.defeated
    ).length;
    const totalEnemies = snap.pois.filter(
      (p) => p.type === 'enemy_army'
    ).length;

    const visiblePois = snap.pois.filter((poi) => {
      if (exploredSet && !exploredSet.has(`${poi.col},${poi.row}`)) {
        return false;
      }
      return true;
    });

    const poiDirectoryHtml = visiblePois
      .slice(0, 36)
      .map((poi) => {
        const isDone =
          poi.defeated ||
          (poi.visited &&
            (poi.type === 'treasure_chest' || poi.type === 'shrine_artifact'));
        const isOwned = poi.owner === 'player';
        const statusLabel =
          poi.type === 'enemy_army'
            ? poi.defeated
              ? '✓ Slain'
              : `${poi.enemyDifficulty ?? 'Normal'} • ZOC`
            : poi.type === 'town'
            ? isOwned
              ? 'Capital'
              : 'Castle'
            : isDone
            ? '✓ Claimed'
            : isOwned
            ? '⚑ Flagged'
            : poi.isStayFront || poi.type === 'treasure_chest'
            ? 'Pickup'
            : `(${poi.col},${poi.row})`;

        return `
          <button
            type="button"
            class="ow-poi-quick-item ${isDone ? 'is-completed' : ''} ${
          poi.type === 'enemy_army' && !poi.defeated ? 'is-hostile' : ''
        }"
            data-quick-poi="${poi.id}"
            title="${poi.description}"
          >
            <span class="poi-quick-left">
              <span class="poi-quick-icon">${poi.icon}</span>
              <span class="poi-quick-name">${poi.name}</span>
            </span>
            <span class="poi-quick-status">${statusLabel}</span>
          </button>
        `;
      })
      .join('');

    this.chronicleCardEl.innerHTML = `
      <div class="ow-chronicle-header">
        <div>
          <span class="ow-chronicle-tag">ROYAL CHRONICLE</span>
          <h3 class="ow-chronicle-title">${snap.name}</h3>
        </div>
        <span class="ow-chronicle-progress" title="Vanquished Armies & Flagged Mines">
          ⚔️ ${defeatedEnemies}/${totalEnemies} • ⛏️ ${capturedMines}/${totalMines}
        </span>
      </div>

      <div class="ow-chronicle-log-box">
        <div class="chronicle-log-label">📜 Royal Herald</div>
        <p class="chronicle-log-text">${this.lastChronicleMessage}</p>
      </div>

      <div class="ow-tile-inspector-box" id="ow-tile-inspector-box">
        ${this.buildTileInspectorInnerHtml(snap)}
      </div>

      <div class="ow-poi-directory">
        <div class="poi-directory-title">🗺️ Known Landmarks (${visiblePois.length})</div>
        <div class="poi-directory-list">
          ${
            poiDirectoryHtml ||
            '<div class="me-hint">Explore the Fog of War shroud to reveal landmarks.</div>'
          }
        </div>
      </div>
    `;

    this.inspectorBoxEl = this.chronicleCardEl.querySelector(
      '#ow-tile-inspector-box'
    );

    const quickBtns =
      this.chronicleCardEl.querySelectorAll<HTMLButtonElement>(
        '[data-quick-poi]'
      );
    quickBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const poiId = btn.dataset.quickPoi;
        const poi = snap.pois.find((p) => p.id === poiId);
        if (poi) {
          this.inspectedCoord = { col: poi.col, row: poi.row };
          this.cb.onClickPOI(poi);
        }
      });
    });
  }

  private renderBottomDock(snap: OverworldSnapshot): void {
    const { hero } = snap;
    const unitDefs = this.cb.getUnitDefinitions();
    const artifactDefs = this.cb.getArtifactDefinitions();

    const unitMap = new Map(unitDefs.map((u) => [u.id, u]));
    const artMap = new Map(artifactDefs.map((a) => [a.id, a]));

    const armyCardsHtml = hero.army
      .map((stack) => {
        const def = unitMap.get(stack.unitDefId);
        const name = def ? def.name : stack.unitDefId;
        const archetype: ArchetypeId = def ? def.archetype : 'Tank';
        const icon = ARCHETYPE_ICONS[archetype] ?? '⚔️';
        const poolHp = def ? stack.stackSize * def.stats.baseHP : 0;
        const stackAtk = def ? stack.stackSize * def.stats.baseAttack : 0;

        const portraitUrl =
          UNIT_HOMM2_PORTRAITS[stack.unitDefId] ??
          '/assets/homm2/ui/unit_pikeman.png';

        const equippedChips = stack.equippedArtifactIds
          .map((artId) => {
            const art = artMap.get(artId);
            return art
              ? `<span class="ow-stack-art-chip" style="border-color:${art.color}" title="${art.name}: ${art.description}">${art.icon} ${art.name}</span>`
              : '';
          })
          .join('');

        return `
          <div class="ow-army-stack-card homm2-carved-card" data-hero-stack="${stack.unitDefId}">
            <div class="ow-stack-card-top">
              <div class="ow-stack-portrait-and-arch">
                <img src="${portraitUrl}" alt="${name}" class="ow-stack-unit-portrait" />
                <span class="ow-stack-arch-badge">${icon} ${archetype}</span>
              </div>
              <span class="ow-stack-count-pill">×${stack.stackSize}</span>
            </div>
            <div class="ow-stack-unit-name">${name}</div>
            <div class="ow-stack-math-row">
              <span>❤️ <strong>${poolHp} HP</strong></span>
              <span>⚔️ <strong>${stackAtk} ATK</strong></span>
            </div>
            <div class="ow-stack-artifacts-row">
              ${
                equippedChips ||
                '<span class="ow-stack-no-art">Relic slot open</span>'
              }
            </div>
          </div>
        `;
      })
      .join('');

    const relicsHtml = hero.discoveredArtifactIds
      .map((artId) => {
        const art = artMap.get(artId);
        if (!art) return '';
        const artImgUrl = ARTIFACT_HOMM2_ICONS[art.id];
        return `
          <div class="ow-relic-card homm2-carved-card" style="border-left-color: ${art.color}" data-hero-relic="${art.id}" title="${art.description}">
            <div class="ow-relic-top">
              ${
                artImgUrl
                  ? `<img src="${artImgUrl}" alt="${art.name}" class="ow-relic-pixel-img" />`
                  : `<span class="ow-relic-icon">${art.icon}</span>`
              }
              <div>
                <div class="ow-relic-name">${art.name}</div>
                <div class="ow-relic-hook">${art.hook}()</div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    this.bottomDockEl.innerHTML = `
      <div class="ow-dock-columns">
        <div class="ow-dock-section">
          <div class="ow-dock-header">
            <span class="ow-dock-title">🛡️ ${hero.name}'s Garrison (${hero.army.length} Stacks)</span>
            <span class="ow-dock-sub">Recruit in 🏰 Castle (T) or flag Dwellings</span>
          </div>
          <div class="ow-army-cards-list">
            ${armyCardsHtml}
          </div>
        </div>

        <div class="ow-dock-section">
          <div class="ow-dock-header">
            <span class="ow-dock-title">🏺 Relics (${hero.discoveredArtifactIds.length}/${artifactDefs.length})</span>
            <span class="ow-dock-sub">Equip in Arena</span>
          </div>
          <div class="ow-relics-list">
            ${relicsHtml}
          </div>
        </div>
      </div>
    `;
  }

  private syncPOIBadges(snap: OverworldSnapshot): void {
    const activeIds = new Set<string>();
    const exploredSet = snap.fogOfWarEnabled
      ? new Set(snap.exploredTiles ?? [])
      : null;

    for (const poi of snap.pois) {
      if (poi.type === 'enemy_army' && poi.defeated) {
        this.removePOIBadge(poi.id);
        continue;
      }
      if (poi.type === 'treasure_chest' && poi.visited) {
        this.removePOIBadge(poi.id);
        continue;
      }
      if (exploredSet && !exploredSet.has(`${poi.col},${poi.row}`)) {
        this.removePOIBadge(poi.id);
        continue;
      }

      activeIds.add(poi.id);
      let badge = this.poiBadgeEls.get(poi.id);
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'ow-world-poi-badge';
        badge.dataset.poiId = poi.id;
        badge.addEventListener('click', (e) => {
          e.stopPropagation();
          const currentSnap = this.cb.getSnapshot();
          const currentPoi =
            currentSnap?.pois.find((p) => p.id === poi.id) ?? poi;
          this.cb.onClickPOI(currentPoi);
        });
        badge.addEventListener('pointerenter', () => {
          const currentSnap = this.cb.getSnapshot();
          this.inspectedCoord = { col: poi.col, row: poi.row };
          if (currentSnap && this.inspectorBoxEl) {
            this.inspectorBoxEl.innerHTML =
              this.buildTileInspectorInnerHtml(currentSnap);
          }
        });
        this.poiBadgeLayerEl.appendChild(badge);
        this.poiBadgeEls.set(poi.id, badge);
      }

      let subtitle = '';
      if (poi.type === 'town') {
        subtitle = poi.owner === 'player' ? 'Click to Recruit' : 'Neutral Castle';
      } else if (poi.type === 'mine_gold') {
        subtitle =
          poi.owner === 'player'
            ? `Flagged (+${poi.dailyGoldIncome ?? 500}g/d)`
            : `+${poi.dailyGoldIncome ?? 500} 🪙/day`;
      } else if (poi.type === 'mine_crystal') {
        subtitle =
          poi.owner === 'player'
            ? `Flagged (+${poi.dailyCrystalIncome ?? 3}💎/d)`
            : `+${poi.dailyCrystalIncome ?? 3} 💎/day`;
      } else if (poi.type === 'treasure_chest') {
        subtitle = `+${poi.chestGoldReward ?? 500}g • Stay-Front`;
      } else if (poi.type === 'shrine_artifact') {
        subtitle = poi.visited
          ? 'Claimed'
          : poi.scoutRadius
          ? `Scout R=${poi.scoutRadius}`
          : 'Relic Shrine';
      } else if (poi.type === 'dwelling') {
        subtitle =
          poi.owner === 'player'
            ? `Flagged (+${poi.dwellingBonusGrowth ?? 2}/wk)`
            : `+${poi.dwellingFreeRecruits ?? 3} Free Troops`;
      } else if (poi.type === 'enemy_army') {
        const totalEnemyUnits = (poi.enemyStacks ?? []).reduce(
          (acc, s) => acc + s.stackSize,
          0
        );
        subtitle = `${poi.enemyDifficulty ?? 'Normal'} (${totalEnemyUnits}) • ZOC`;
      }

      badge.className = `ow-world-poi-badge poi-type-${poi.type} owner-${poi.owner}${
        poi.visited ? ' is-visited' : ''
      }`;
      badge.innerHTML = `
        <span class="ow-poi-badge-icon">${poi.icon}</span>
        <div class="ow-poi-badge-text">
          <span class="ow-poi-badge-name">${poi.name}</span>
          <span class="ow-poi-badge-sub">${subtitle}</span>
        </div>
      `;
    }

    for (const [id, el] of this.poiBadgeEls.entries()) {
      if (!activeIds.has(id)) {
        el.remove();
        this.poiBadgeEls.delete(id);
      }
    }

    if (!this.heroBadgeEl) {
      this.heroBadgeEl = document.createElement('div');
      this.heroBadgeEl.className = 'ow-world-hero-badge';
      this.poiBadgeLayerEl.appendChild(this.heroBadgeEl);
    }
    this.heroBadgeEl.innerHTML = `
      <span class="ow-hero-badge-icon">👑</span>
      <span class="ow-hero-badge-name">${snap.hero.name}</span>
      <span class="ow-hero-badge-mp">${snap.hero.movementPoints} MP</span>
    `;
  }

  private removePOIBadge(id: string): void {
    const el = this.poiBadgeEls.get(id);
    if (el) {
      el.remove();
      this.poiBadgeEls.delete(id);
    }
  }

  public updatePositions(): void {
    if (!this.cb.getIsActiveMode()) return;
    const snap = this.cb.getSnapshot();
    if (!snap) return;

    this.drawMinimapComposite(snap);

    const viewW = window.innerWidth;
    const viewH = window.innerHeight;

    if (this.cb.projectOverworldHex) {
      for (const poi of snap.pois) {
        const badge = this.poiBadgeEls.get(poi.id);
        if (!badge) continue;
        const proj = this.cb.projectOverworldHex(poi.col, poi.row, 1.35);
        if (
          !proj ||
          !proj.visible ||
          proj.x < -60 ||
          proj.x > viewW - 244 ||
          proj.y < 52 ||
          proj.y > viewH - 135
        ) {
          badge.style.display = 'none';
          continue;
        }
        badge.style.display = 'inline-flex';
        badge.style.transform = `translate3d(${proj.x.toFixed(
          1
        )}px, ${proj.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }

    if (this.heroBadgeEl) {
      const heroProj =
        this.cb.projectHeroPosition?.() ??
        this.cb.projectOverworldHex?.(snap.hero.col, snap.hero.row, 1.85) ??
        null;
      if (
        !heroProj ||
        !heroProj.visible ||
        heroProj.x > viewW - 244 ||
        heroProj.y < 52 ||
        heroProj.y > viewH - 130
      ) {
        this.heroBadgeEl.style.display = 'none';
      } else {
        this.heroBadgeEl.style.display = 'inline-flex';
        this.heroBadgeEl.style.transform = `translate3d(${heroProj.x.toFixed(
          1
        )}px, ${heroProj.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }
  }

  public destroy(): void {
    this.canvas.removeEventListener('pointermove', this.boundCanvasPointerMove);
    this.canvas.removeEventListener('pointerdown', this.boundCanvasPointerDown);
    this.canvas.removeEventListener('pointerleave', this.boundCanvasPointerLeave);
    window.removeEventListener('pointerup', this.boundWindowPointerUp);
    this.rootEl.remove();
    this.poiBadgeLayerEl.remove();
    this.poiBadgeEls.clear();
  }
}
