import {
  ArchetypeId,
  ArtifactDefinition,
  AxialCoord,
  OverworldPOISnapshot,
  OverworldSnapshot,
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
  onToggleMapEditor?: () => void;
  onQuickRandomMap?: () => void;
  isMapEditorOpen?: () => boolean;
  onEditorBrushTile?: (col: number, row: number, isDrag: boolean) => void;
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

function offsetToAxialLocal(col: number, row: number): AxialCoord {
  return {
    q: col,
    r: row - Math.floor(col / 2),
  };
}

export class OverworldHUD {
  private hudContainer: HTMLElement;
  private badgeContainer: HTMLElement;
  private canvas: HTMLCanvasElement;
  private cb: OverworldHUDCallbacks;

  private rootEl!: HTMLDivElement;
  private topBarEl!: HTMLElement;
  private chronicleCardEl!: HTMLElement;
  private bottomDockEl!: HTMLElement;
  private poiBadgeLayerEl!: HTMLDivElement;

  private poiBadgeEls: Map<string, HTMLDivElement> = new Map();
  private heroBadgeEl: HTMLDivElement | null = null;
  private lastChronicleMessage =
    'Click any Overworld POI badge or hex tile to march Lord Vaelen across the Valley of Aethelgard.';

  private boundCanvasPointerMove: (e: PointerEvent) => void;
  private boundCanvasPointerDown: (e: PointerEvent) => void;
  private boundWindowPointerUp: () => void;
  private isEditorDragging = false;
  private lastPaintedCoordKey = '';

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

    this.boundCanvasPointerMove = (e) => this.handleCanvasPointerMove(e);
    this.boundCanvasPointerDown = (e) => this.handleCanvasPointerDown(e);
    this.boundWindowPointerUp = () => {
      this.isEditorDragging = false;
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
    this.topBarEl.className = 'overworld-top-bar';

    this.chronicleCardEl = document.createElement('aside');
    this.chronicleCardEl.id = 'overworld-chronicle-card';
    this.chronicleCardEl.className = 'overworld-chronicle-card';

    this.bottomDockEl = document.createElement('footer');
    this.bottomDockEl.id = 'overworld-bottom-dock';
    this.bottomDockEl.className = 'overworld-bottom-dock';

    this.rootEl.appendChild(this.topBarEl);
    this.rootEl.appendChild(this.chronicleCardEl);
    this.rootEl.appendChild(this.bottomDockEl);
    this.hudContainer.appendChild(this.rootEl);

    this.poiBadgeLayerEl = document.createElement('div');
    this.poiBadgeLayerEl.id = 'overworld-poi-badges';
    this.poiBadgeLayerEl.className = 'overworld-poi-badges';
    this.badgeContainer.appendChild(this.poiBadgeLayerEl);
  }

  private bindCanvasListeners(): void {
    this.canvas.addEventListener('pointermove', this.boundCanvasPointerMove);
    this.canvas.addEventListener('pointerdown', this.boundCanvasPointerDown);
    window.addEventListener('pointerup', this.boundWindowPointerUp);
  }

  private handleCanvasPointerMove(e: PointerEvent): void {
    if (!this.cb.getIsActiveMode()) return;
    if (!this.cb.raycastOverworld || !this.cb.setHoveredOverworldHex) return;

    const hit = this.cb.raycastOverworld(e.clientX, e.clientY);
    if (!hit || hit.col === null || hit.row === null) {
      this.cb.setHoveredOverworldHex(null, false);
      return;
    }

    if (this.cb.isMapEditorOpen?.() && this.isEditorDragging) {
      const key = `${hit.col},${hit.row}`;
      if (key !== this.lastPaintedCoordKey) {
        this.lastPaintedCoordKey = key;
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

  public render(snapshotOverride?: OverworldSnapshot | null): void {
    const snap = snapshotOverride ?? this.cb.getSnapshot();
    if (!snap) return;

    this.renderTopBar(snap);
    this.renderChronicleCard(snap);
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
      pois,
      dwellings,
    } = snap;

    const remainingEnemies = pois.filter(
      (p) => p.type === 'enemy_army' && !p.defeated
    );
    const totalRecruitableInTown = dwellings
      .filter((d) => d.isBuilt)
      .reduce((acc, d) => acc + d.availableCount, 0);

    const mpPct =
      hero.maxMovementPoints > 0
        ? Math.round((hero.movementPoints / hero.maxMovementPoints) * 100)
        : 0;

    this.topBarEl.innerHTML = `
      <div class="ow-brand-and-resources">
        <div class="ow-hero-banner">
          <img src="/assets/homm2/ui/hero_portrait.png" alt="${hero.name}" class="ow-hero-portrait-img" />
          <div class="ow-hero-titles">
            <span class="ow-hero-name">${hero.name} • Lv.${hero.level}</span>
            <span class="ow-hero-subtitle">${hero.title} (${hero.xp}/${hero.xpToNextLevel} XP)</span>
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

          <div class="ow-res-chip chip-mp" title="Hero Overworld Movement Points">
            <span class="res-icon">👢</span>
            <span class="res-value" id="ow-mp-value">${hero.movementPoints} / ${hero.maxMovementPoints} MP</span>
            <div class="ow-mp-mini-track">
              <div class="ow-mp-mini-fill" style="width: ${mpPct}%"></div>
            </div>
          </div>

          <div class="ow-res-chip chip-calendar" title="HoMM2 Kingdom Calendar (New week replenishes Town Dwellings)">
            <span class="res-icon">📅</span>
            <span class="res-value" id="ow-calendar-value">Week ${week} • Day ${day}</span>
          </div>
        </div>
      </div>

      <div class="ow-actions-bar">
        <button
          type="button"
          id="btn-open-town"
          class="hud-btn hud-btn-accent ow-action-btn"
          title="Open Haven Citadel to build dwellings and recruit fresh troops"
        >
          🏰 Haven Citadel (Recruit${
            totalRecruitableInTown > 0 ? `: ${totalRecruitableInTown}` : ''
          })
        </button>

        <button
          type="button"
          id="btn-end-day"
          class="hud-btn hud-btn-secondary ow-action-btn"
          title="Advance Day/Week, collect Gold & Crystal income, and restore Hero Movement Points"
        >
          ⏳ End Day Turn
        </button>

        <button
          type="button"
          id="btn-engage-nearest"
          class="hud-btn hud-btn-primary ow-action-btn"
          ${remainingEnemies.length === 0 ? 'disabled' : ''}
          title="March to and engage the nearest undefeated Enemy Army in Tactical Combat"
        >
          ⚔️ Engage Nearest (${remainingEnemies.length})
        </button>

        <button
          type="button"
          id="btn-random-map"
          class="hud-btn hud-btn-secondary ow-action-btn"
          title="Procedurally generate a new HoMM2 Adventure Map"
        >
          🎲 Random Map
        </button>

        <button
          type="button"
          id="btn-toggle-map-editor"
          class="hud-btn ${
            this.cb.isMapEditorOpen?.() ? 'hud-btn-accent' : 'hud-btn-secondary'
          } ow-action-btn"
          title="Open HoMM2 Map Editor & Procedural World Builder"
        >
          🛠️ Map Editor
        </button>

        <div class="hud-controls-divider"></div>

        <button
          type="button"
          id="btn-switch-to-arena"
          class="hud-btn hud-btn-secondary ow-action-btn"
          title="Switch directly to the Tactical Hex Combat Arena"
        >
          🎯 Arena View
        </button>
      </div>
    `;

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-open-town')
      ?.addEventListener('click', () => this.cb.onOpenTownModal());

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-end-day')
      ?.addEventListener('click', () => this.cb.onEndDayTurn());

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-engage-nearest')
      ?.addEventListener('click', () => this.cb.onEngageNearestEnemy());

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-random-map')
      ?.addEventListener('click', () => this.cb.onQuickRandomMap?.());

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-toggle-map-editor')
      ?.addEventListener('click', () => this.cb.onToggleMapEditor?.());

    this.topBarEl
      .querySelector<HTMLButtonElement>('#btn-switch-to-arena')
      ?.addEventListener('click', () => this.cb.onSwitchToArena());
  }

  private renderChronicleCard(snapshotOverride?: OverworldSnapshot | null): void {
    const snap = snapshotOverride ?? this.cb.getSnapshot();
    if (!snap) return;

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

    const poiDirectoryHtml = snap.pois
      .map((poi) => {
        const isDone =
          poi.defeated ||
          (poi.visited &&
            (poi.type === 'treasure_chest' || poi.type === 'shrine_artifact'));
        const isOwned = poi.owner === 'player';
        const statusLabel =
          poi.type === 'enemy_army'
            ? poi.defeated
              ? '✓ Vanquished'
              : `${poi.enemyDifficulty ?? 'Normal'}`
            : poi.type === 'town'
            ? 'Capital'
            : isDone
            ? '✓ Claimed'
            : isOwned
            ? '⚑ Flagged'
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
          <span class="ow-chronicle-tag">KINGDOM EXPEDITION</span>
          <h3 class="ow-chronicle-title">${snap.name}</h3>
        </div>
        <span class="ow-chronicle-progress" title="Defeated Enemy Armies">
          ⚔️ ${defeatedEnemies}/${totalEnemies} • ⛏️ ${capturedMines}/${totalMines}
        </span>
      </div>

      <div class="ow-chronicle-log-box">
        <div class="chronicle-log-label">📜 Royal Herald</div>
        <p class="chronicle-log-text">${this.lastChronicleMessage}</p>
      </div>

      <div class="ow-poi-directory">
        <div class="poi-directory-title">🗺️ Points of Interest (Click to March)</div>
        <div class="poi-directory-list">
          ${poiDirectoryHtml}
        </div>
      </div>
    `;

    const quickBtns =
      this.chronicleCardEl.querySelectorAll<HTMLButtonElement>(
        '[data-quick-poi]'
      );
    quickBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const poiId = btn.dataset.quickPoi;
        const poi = snap.pois.find((p) => p.id === poiId);
        if (poi) {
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
          <div class="ow-army-stack-card" data-hero-stack="${stack.unitDefId}">
            <div class="ow-stack-card-top">
              <div class="ow-stack-portrait-and-arch">
                <img src="${portraitUrl}" alt="${name}" class="ow-stack-unit-portrait" />
                <span class="ow-stack-arch-badge">${icon} ${archetype}</span>
              </div>
              <span class="ow-stack-count-pill">×${stack.stackSize}</span>
            </div>
            <div class="ow-stack-unit-name">${name}</div>
            <div class="ow-stack-math-row">
              <span>❤️ Pool: <strong>${poolHp} HP</strong></span>
              <span>⚔️ Stack ATK: <strong>${stackAtk}</strong></span>
            </div>
            <div class="ow-stack-artifacts-row">
              ${
                equippedChips ||
                '<span class="ow-stack-no-art">Relic slot ready in Arena</span>'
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
          <div class="ow-relic-card" style="border-left-color: ${art.color}" data-hero-relic="${art.id}">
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
            <div class="ow-relic-desc">${art.description}</div>
          </div>
        `;
      })
      .join('');

    this.bottomDockEl.innerHTML = `
      <div class="ow-dock-columns">
        <div class="ow-dock-section">
          <div class="ow-dock-header">
            <span class="ow-dock-title">🛡️ ${hero.name}'s Expedition Army (${hero.army.length} Stacks)</span>
            <span class="ow-dock-sub">Recruit in 🏰 Haven Citadel or visit Dwellings to grow stack counts</span>
          </div>
          <div class="ow-army-cards-list">
            ${armyCardsHtml}
          </div>
        </div>

        <div class="ow-dock-section">
          <div class="ow-dock-header">
            <span class="ow-dock-title">🏺 Discovered Relics (${hero.discoveredArtifactIds.length} / ${artifactDefs.length})</span>
            <span class="ow-dock-sub">Visit 💀 Shrines on the Overworld to unlock new Relics</span>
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

    for (const poi of snap.pois) {
      // Keep town, mines, shrines, dwellings, and undefeated enemies visible
      if (poi.type === 'enemy_army' && poi.defeated) {
        this.removePOIBadge(poi.id);
        continue;
      }
      if (poi.type === 'treasure_chest' && poi.visited) {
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
        this.poiBadgeLayerEl.appendChild(badge);
        this.poiBadgeEls.set(poi.id, badge);
      }

      let subtitle = '';
      if (poi.type === 'town') {
        subtitle = 'Click to Recruit';
      } else if (poi.type === 'mine_gold') {
        subtitle =
          poi.owner === 'player'
            ? `Flagged (+${poi.dailyGoldIncome ?? 500} 🪙/d)`
            : `+${poi.dailyGoldIncome ?? 500} 🪙/day`;
      } else if (poi.type === 'mine_crystal') {
        subtitle =
          poi.owner === 'player'
            ? `Flagged (+${poi.dailyCrystalIncome ?? 3} 💎/d)`
            : `+${poi.dailyCrystalIncome ?? 3} 💎/day`;
      } else if (poi.type === 'treasure_chest') {
        subtitle = `+${poi.chestGoldReward ?? 500} 🪙`;
      } else if (poi.type === 'shrine_artifact') {
        subtitle = poi.visited ? 'Relic Claimed' : 'Relic Shrine';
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
        subtitle = `${poi.enemyDifficulty ?? 'Normal'} • ${totalEnemyUnits} Units`;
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

    // Hero floating badge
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

    if (this.cb.projectOverworldHex) {
      for (const poi of snap.pois) {
        const badge = this.poiBadgeEls.get(poi.id);
        if (!badge) continue;
        const proj = this.cb.projectOverworldHex(poi.col, poi.row, 1.35);
        if (!proj || !proj.visible) {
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
      if (!heroProj || !heroProj.visible) {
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
    this.rootEl.remove();
    this.poiBadgeLayerEl.remove();
    this.poiBadgeEls.clear();
  }
}
