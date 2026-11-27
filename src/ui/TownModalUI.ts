import {
  ArchetypeId,
  OverworldSnapshot,
  TownDwellingSnapshot,
  UnitDefinition,
} from '../types/contracts';

export interface TownModalCallbacks {
  getOverworldSnapshot: () => OverworldSnapshot | null;
  getUnitDefinitions: () => UnitDefinition[];
  onBuildDwelling: (dwellingId: string) => {
    success: boolean;
    reason?: string;
  };
  onRecruitUnits: (
    dwellingId: string,
    count: number
  ) => {
    success: boolean;
    recruited?: number;
    reason?: string;
  };
  onClose?: () => void;
  onStatusToast?: (message: string, tone?: 'info' | 'success' | 'warn') => void;
}

const ARCHETYPE_ICONS: Record<ArchetypeId, string> = {
  Tank: '🛡️',
  Assassin: '🗡️',
  Archer: '🏹',
  Support: '✨',
};

const DWELLING_HOMM2_SPRITES: Record<string, string> = {
  dwelling_barracks: '/assets/homm2/ui/town_barracks.png',
  dwelling_archery: '/assets/homm2/ui/town_archery.png',
  dwelling_shadow_guild: '/assets/homm2/ui/town_guild.png',
  dwelling_cathedral: '/assets/homm2/ui/town_cathedral.png',
  dwelling_sanctum: '/assets/homm2/ui/town_cathedral.png',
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

type PanoramaSlotKey = 'barracks' | 'archery' | 'guild' | 'cathedral';

interface PanoramaLayerSpec {
  slotKey: PanoramaSlotKey;
  layerUrl: string;
  /** Optional horizontal composition offset (% of 640px) so all 4 hillside plots sit cleanly side-by-side */
  layerOffsetXPercent: number;
  zIndex: number;
  /** Exact hitbox in 640x256 panorama coordinates (derived from town_panorama_meta.json) */
  hitbox640: { x: number; y: number; w: number; h: number };
}

const PANORAMA_WIDTH = 640;
const PANORAMA_HEIGHT = 256;

const CITADEL_META_BOX = { x: 8, y: 36, w: 292, h: 139 };

const PANORAMA_SLOTS: Record<PanoramaSlotKey, PanoramaLayerSpec> = {
  archery: {
    slotKey: 'archery',
    layerUrl: '/assets/homm2/ui/town_layer_archery.png',
    layerOffsetXPercent: -10.5,
    zIndex: 4,
    // Meta 134,152 89x45 shifted -67px onto left meadow plot
    hitbox640: { x: 64, y: 148, w: 94, h: 52 },
  },
  barracks: {
    slotKey: 'barracks',
    layerUrl: '/assets/homm2/ui/town_layer_barracks.png',
    layerOffsetXPercent: 0,
    zIndex: 5,
    // Meta 176,164 145x77 tightened to cottage structure
    hitbox640: { x: 174, y: 160, w: 104, h: 82 },
  },
  guild: {
    slotKey: 'guild',
    layerUrl: '/assets/homm2/ui/town_layer_guild.png',
    layerOffsetXPercent: 16.5,
    zIndex: 6,
    // Meta 200,164 173x92 shifted +105px onto open center-right green plot
    hitbox640: { x: 304, y: 160, w: 132, h: 90 },
  },
  cathedral: {
    slotKey: 'cathedral',
    layerUrl: '/assets/homm2/ui/town_layer_cathedral.png',
    layerOffsetXPercent: 0,
    zIndex: 3,
    // Meta 148,4 492x214 tightened to Grand Cathedral bluff on right
    hitbox640: { x: 438, y: 6, w: 196, h: 204 },
  },
};

function resolvePanoramaSlotForDwelling(
  dw: TownDwellingSnapshot,
  archetype: ArchetypeId,
  index: number
): PanoramaSlotKey {
  if (dw.id.includes('barracks')) return 'barracks';
  if (dw.id.includes('archery')) return 'archery';
  if (dw.id.includes('guild') || dw.id.includes('shadow')) return 'guild';
  if (dw.id.includes('cathedral') || dw.id.includes('sanctum')) {
    return 'cathedral';
  }
  if (archetype === 'Tank') return 'barracks';
  if (archetype === 'Archer') return 'archery';
  if (archetype === 'Assassin') return 'guild';
  if (archetype === 'Support') return 'cathedral';
  const order: PanoramaSlotKey[] = [
    'barracks',
    'archery',
    'guild',
    'cathedral',
  ];
  return order[index % order.length];
}

export class TownModalUI {
  private container: HTMLElement;
  private cb: TownModalCallbacks;
  private overlayEl!: HTMLDivElement;
  private openState = false;
  private selectedDwellingId: string | null = null;
  private hoveredDwellingId: string | null = null;
  private sliderValues: Map<string, number> = new Map();
  private boundKeyDown: (e: KeyboardEvent) => void;

  constructor(container: HTMLElement, callbacks: TownModalCallbacks) {
    this.container = container;
    this.cb = callbacks;
    this.boundKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.openState) {
        this.close();
      }
    };

    this.buildDOM();
    window.addEventListener('keydown', this.boundKeyDown);
  }

  private buildDOM(): void {
    this.overlayEl = document.createElement('div');
    this.overlayEl.id = 'town-modal-overlay';
    this.overlayEl.className = 'town-modal-overlay is-hidden';

    this.overlayEl.addEventListener('click', (e) => {
      if (e.target === this.overlayEl) {
        this.close();
      }
    });

    this.container.appendChild(this.overlayEl);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    this.openState = true;
    this.overlayEl.classList.remove('is-hidden');
    this.render();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.overlayEl.classList.add('is-hidden');
    this.cb.onClose?.();
  }

  public toggle(): void {
    if (this.openState) {
      this.close();
    } else {
      this.open();
    }
  }

  private getMaxRecruitable(
    dwelling: TownDwellingSnapshot,
    gold: number,
    crystals: number
  ): number {
    if (!dwelling.isBuilt || dwelling.availableCount <= 0) return 0;
    const maxByGold =
      dwelling.recruitCostGoldPerUnit > 0
        ? Math.floor(gold / dwelling.recruitCostGoldPerUnit)
        : dwelling.availableCount;
    const maxByCrystals =
      dwelling.recruitCostCrystalsPerUnit > 0
        ? Math.floor(crystals / dwelling.recruitCostCrystalsPerUnit)
        : dwelling.availableCount;

    return Math.max(
      0,
      Math.min(dwelling.availableCount, maxByGold, maxByCrystals)
    );
  }

  public render(snapshotOverride?: OverworldSnapshot | null): void {
    const snap = snapshotOverride ?? this.cb.getOverworldSnapshot();
    if (!snap) {
      this.overlayEl.innerHTML = '';
      return;
    }

    const {
      hero,
      dwellings,
      townName,
      week,
      day,
      dailyGoldIncome,
      dailyCrystalIncome,
    } = snap;
    const unitDefs = this.cb.getUnitDefinitions();
    const unitDefMap = new Map<string, UnitDefinition>(
      unitDefs.map((u) => [u.id, u])
    );

    if (
      !this.selectedDwellingId &&
      dwellings.length > 0
    ) {
      const firstUnbuiltOrStocked =
        dwellings.find((d) => d.isBuilt && d.availableCount > 0) ??
        dwellings[0];
      this.selectedDwellingId = firstUnbuiltOrStocked.id;
    }

    // Build Interactive 640x256 Panorama Layers & Hitboxes
    const panoramaLayersHtml = dwellings
      .map((dw, idx) => {
        const unitDef = unitDefMap.get(dw.unitDefId);
        const archetype: ArchetypeId = unitDef ? unitDef.archetype : 'Tank';
        const slot =
          PANORAMA_SLOTS[resolvePanoramaSlotForDwelling(dw, archetype, idx)];
        const isSelected = this.selectedDwellingId === dw.id;
        const isHovered = this.hoveredDwellingId === dw.id;

        const leftPct = (slot.hitbox640.x / PANORAMA_WIDTH) * 100;
        const topPct = (slot.hitbox640.y / PANORAMA_HEIGHT) * 100;
        const widthPct = (slot.hitbox640.w / PANORAMA_WIDTH) * 100;
        const heightPct = (slot.hitbox640.h / PANORAMA_HEIGHT) * 100;

        const maxRecruit = this.getMaxRecruitable(
          dw,
          hero.gold,
          hero.crystals
        );
        const canAffordBuild =
          hero.gold >= dw.buildCostGold &&
          hero.crystals >= dw.buildCostCrystals;

        const pinLabel = !dw.isBuilt
          ? `<span class="pano-pin pano-pin-build ${
              canAffordBuild ? 'can-afford' : 'cannot-afford'
            }">🔨 Build (${dw.buildCostGold}g${
              dw.buildCostCrystals > 0 ? ` ${dw.buildCostCrystals}💎` : ''
            })</span>`
          : dw.availableCount > 0
          ? `<span class="pano-pin pano-pin-stock">${dw.name} • ×${
              dw.availableCount
            }${maxRecruit > 0 ? ' ⚔️' : ''}</span>`
          : `<span class="pano-pin pano-pin-empty">${dw.name} (0)</span>`;

        return `
          <img
            src="${slot.layerUrl}"
            alt="${dw.name}"
            data-pano-img="${dw.id}"
            class="town-pano-layer ${dw.isBuilt ? 'is-built' : 'is-blueprint'} ${
          isSelected || isHovered ? 'is-highlighted' : ''
        }"
            style="z-index:${slot.zIndex}; transform: translateX(${
          slot.layerOffsetXPercent
        }%);"
          />
          <button
            type="button"
            class="town-pano-hitbox ${dw.isBuilt ? 'is-built' : 'is-unbuilt'} ${
          isSelected ? 'is-selected' : ''
        }"
            data-pano-hitbox="${dw.id}"
            style="left:${leftPct.toFixed(2)}%; top:${topPct.toFixed(
          2
        )}%; width:${widthPct.toFixed(2)}%; height:${heightPct.toFixed(
          2
        )}%; z-index:${slot.zIndex + 10};"
            title="${
              dw.isBuilt
                ? `${dw.name} — Click to select or recruit ${
                    unitDef?.name ?? dw.unitDefId
                  }`
                : `${dw.name} — Click to construct (${dw.buildCostGold} Gold${
                    dw.buildCostCrystals > 0
                      ? `, ${dw.buildCostCrystals} Crystals`
                      : ''
                  })`
            }"
          >
            ${pinLabel}
          </button>
        `;
      })
      .join('');

    const citLeft = (CITADEL_META_BOX.x / PANORAMA_WIDTH) * 100;
    const citTop = (CITADEL_META_BOX.y / PANORAMA_HEIGHT) * 100;
    const citW = (CITADEL_META_BOX.w / PANORAMA_WIDTH) * 100;
    const citH = (CITADEL_META_BOX.h / PANORAMA_HEIGHT) * 100;

    // Build Dwelling Cards
    const dwellingsHtml = dwellings
      .map((dw) => {
        const unitDef = unitDefMap.get(dw.unitDefId);
        const unitName = unitDef ? unitDef.name : dw.unitDefId;
        const archetype: ArchetypeId = unitDef ? unitDef.archetype : 'Tank';
        const archIcon = ARCHETYPE_ICONS[archetype] ?? '⚔️';
        const totalWeeklyGrowth = dw.weeklyGrowth + (dw.bonusGrowth ?? 0);
        const isSelected = this.selectedDwellingId === dw.id;

        const maxRecruit = this.getMaxRecruitable(
          dw,
          hero.gold,
          hero.crystals
        );
        const defaultSliderVal =
          maxRecruit > 0
            ? Math.min(
                maxRecruit,
                Math.max(1, this.sliderValues.get(dw.id) ?? maxRecruit)
              )
            : 0;
        this.sliderValues.set(dw.id, defaultSliderVal);

        const canAffordBuild =
          hero.gold >= dw.buildCostGold &&
          hero.crystals >= dw.buildCostCrystals;

        const heroStack = hero.army.find((s) => s.unitDefId === dw.unitDefId);
        const currentOwnedCount = heroStack ? heroStack.stackSize : 0;

        const unitCostText =
          dw.recruitCostCrystalsPerUnit > 0
            ? `${dw.recruitCostGoldPerUnit} 🪙 + ${dw.recruitCostCrystalsPerUnit} 💎 / unit`
            : `${dw.recruitCostGoldPerUnit} 🪙 / unit`;

        let actionControlsHtml = '';
        if (!dw.isBuilt) {
          const buildCostLabel =
            dw.buildCostCrystals > 0
              ? `${dw.buildCostGold} 🪙, ${dw.buildCostCrystals} 💎`
              : `${dw.buildCostGold} 🪙`;
          actionControlsHtml = `
            <div class="dwelling-unbuilt-box">
              <div class="dwelling-unbuilt-note">
                Blueprint Tier ${dw.tier} • Unlocks <strong>${unitName}</strong> (+${dw.initialAvailable} initial troops)
              </div>
              <button
                type="button"
                class="hud-btn hud-btn-accent dwelling-build-btn"
                data-build-dwelling="${dw.id}"
                ${canAffordBuild ? '' : 'disabled'}
              >
                🔨 Construct (${buildCostLabel})
              </button>
            </div>
          `;
        } else {
          const sliderGoldCost = defaultSliderVal * dw.recruitCostGoldPerUnit;
          const sliderCrystalCost =
            defaultSliderVal * dw.recruitCostCrystalsPerUnit;
          const totalMaxGoldCost = maxRecruit * dw.recruitCostGoldPerUnit;
          const totalMaxCrystalCost =
            maxRecruit * dw.recruitCostCrystalsPerUnit;

          const maxCostSuffix =
            maxRecruit > 0
              ? totalMaxCrystalCost > 0
                ? ` (${maxRecruit}: ${totalMaxGoldCost}g ${totalMaxCrystalCost}💎)`
                : ` (${maxRecruit}: ${totalMaxGoldCost}g)`
              : '';

          actionControlsHtml = `
            <div class="dwelling-recruit-controls">
              <div class="dwelling-slider-row">
                <label class="dwelling-slider-label">
                  <span>Qty: <strong data-slider-val="${dw.id}">${defaultSliderVal}</strong> / ${maxRecruit}</span>
                  <span class="dwelling-slider-cost" data-slider-cost="${dw.id}">
                    Cost: ${sliderGoldCost} 🪙${
            sliderCrystalCost > 0 ? ` ${sliderCrystalCost} 💎` : ''
          }
                  </span>
                </label>
                <input
                  type="range"
                  class="dwelling-range-input"
                  data-recruit-slider="${dw.id}"
                  min="${maxRecruit > 0 ? 1 : 0}"
                  max="${maxRecruit}"
                  value="${defaultSliderVal}"
                  ${maxRecruit <= 0 ? 'disabled' : ''}
                />
              </div>
              <div class="dwelling-btn-row">
                <button
                  type="button"
                  class="hud-btn hud-btn-secondary dwelling-recruit-one-btn"
                  data-recruit-one="${dw.id}"
                  ${maxRecruit < 1 ? 'disabled' : ''}
                >
                  +1
                </button>
                <button
                  type="button"
                  class="hud-btn hud-btn-primary dwelling-recruit-max-btn"
                  data-recruit-max="${dw.id}"
                  ${maxRecruit < 1 ? 'disabled' : ''}
                >
                  ⚔️ Max${maxCostSuffix}
                </button>
              </div>
            </div>
          `;
        }

        const unitPortrait =
          UNIT_HOMM2_PORTRAITS[dw.unitDefId] ??
          '/assets/homm2/ui/unit_pikeman.png';
        const buildingSprite = DWELLING_HOMM2_SPRITES[dw.id];

        return `
          <div class="town-dwelling-card homm2-carved-card ${
            dw.isBuilt ? 'is-built' : 'is-unbuilt'
          } ${isSelected ? 'is-selected-card' : ''}" data-dwelling-card="${
          dw.id
        }">
            <div class="dwelling-card-header">
              <div class="dwelling-icon-wrap" style="border-color: ${
                unitDef?.visuals.primaryColor ?? '#d4af37'
              }">
                <img src="${unitPortrait}" alt="${unitName}" class="dwelling-unit-portrait-img" />
                <span class="dwelling-tier-pill">T${dw.tier}</span>
              </div>
              <div class="dwelling-title-group">
                <div class="dwelling-name-row">
                  <h4 class="dwelling-name">${dw.name}</h4>
                  <span class="dwelling-status-badge ${
                    dw.isBuilt ? 'badge-built' : 'badge-unbuilt'
                  }">
                    ${dw.isBuilt ? 'BUILT' : 'BLUEPRINT'}
                  </span>
                </div>
                <div class="dwelling-unit-sub">
                  <span class="dwelling-arch-tag">${archIcon} ${unitName}</span>
                  <span class="dwelling-owned-tag">Garrison: <strong>×${currentOwnedCount}</strong></span>
                </div>
              </div>
              ${
                buildingSprite
                  ? `<img src="${buildingSprite}" alt="${dw.name}" class="dwelling-building-sprite-img" />`
                  : ''
              }
            </div>

            ${
              unitDef
                ? `<div class="dwelling-stats-strip">
                    <span>❤️ HP <strong>${unitDef.stats.baseHP}</strong></span>
                    <span>⚔️ ATK <strong>${unitDef.stats.baseAttack}</strong></span>
                    <span>🎯 Rng <strong>${unitDef.stats.attackRange}</strong></span>
                    <span>⚡ Init <strong>${unitDef.stats.initiative}</strong></span>
                  </div>`
                : ''
            }

            <div class="dwelling-economy-row">
              <div class="dwelling-avail-box">
                <span class="avail-label">Available:</span>
                <span class="avail-count ${
                  dw.availableCount > 0 ? 'has-stock' : 'no-stock'
                }">
                  ${dw.isBuilt ? dw.availableCount : dw.initialAvailable}
                </span>
                <span class="avail-growth" title="Weekly growth (+base + outpost bonus)">
                  (+${dw.weeklyGrowth}${
          dw.bonusGrowth > 0 ? `+${dw.bonusGrowth}` : ''
        }/wk = +${totalWeeklyGrowth})
                </span>
              </div>
              <div class="dwelling-unit-cost">${unitCostText}</div>
            </div>

            ${actionControlsHtml}
          </div>
        `;
      })
      .join('');

    const armySummaryHtml = hero.army
      .map((stack) => {
        const def = unitDefMap.get(stack.unitDefId);
        const name = def ? def.name : stack.unitDefId;
        const portrait =
          UNIT_HOMM2_PORTRAITS[stack.unitDefId] ??
          '/assets/homm2/ui/unit_pikeman.png';
        const poolHp = def ? stack.stackSize * def.stats.baseHP : 0;
        const stackAtk = def ? stack.stackSize * def.stats.baseAttack : 0;
        return `
          <div class="town-army-slot-pill" data-town-army-unit="${stack.unitDefId}">
            <img src="${portrait}" alt="${name}" class="town-army-slot-portrait" />
            <div class="army-slot-info">
              <span class="army-slot-name">${name}</span>
              <span class="army-slot-math">HP ${poolHp} • ATK ${stackAtk}</span>
            </div>
            <span class="army-slot-count">×${stack.stackSize}</span>
          </div>
        `;
      })
      .join('');

    const sunMoonIdx = Math.max(0, (day - 1) % 5);

    this.overlayEl.innerHTML = `
      <div class="town-modal-dialog homm2-stone-panel" role="dialog" aria-modal="true" aria-labelledby="town-modal-title">
        <header class="town-modal-header">
          <div class="town-header-brand">
            <img src="/assets/homm2/ui/crest_blue.png" alt="${townName}" class="town-crest-pixel-img" />
            <div>
              <h2 id="town-modal-title" class="town-modal-title">${townName} — Knight Sovereign Castle</h2>
              <p class="town-modal-subtitle">Click structures on the hillside panorama or use the royal cards below to build &amp; recruit</p>
            </div>
          </div>

          <div class="town-header-resources">
            <div class="town-res-pill res-gold" title="Kingdom Gold Treasury">
              <img src="/assets/homm2/ui/res_gold.png" alt="Gold" class="ow-res-pixel-icon" />
              <strong>${hero.gold}</strong>
              <small>(+${dailyGoldIncome}/d)</small>
            </div>
            <div class="town-res-pill res-crystals" title="Starlight Crystals">
              <img src="/assets/homm2/ui/res_crystal.png" alt="Crystals" class="ow-res-pixel-icon" />
              <strong>${hero.crystals}</strong>
              <small>(+${dailyCrystalIncome}/d)</small>
            </div>
            <div class="town-res-pill res-calendar" title="Kingdom Calendar">
              <img src="/assets/homm2/ui/sunmoon_${sunMoonIdx}.png" alt="Calendar" class="town-sunmoon-mini" />
              <strong>W${week} • D${day}</strong>
            </div>
            <button type="button" id="btn-close-town-modal" class="hud-btn hud-btn-secondary town-close-btn">
              ✕ Exit Castle
            </button>
          </div>
        </header>

        <section class="town-panorama-shell">
          <div class="town-panorama-stage">
            <img src="/assets/homm2/ui/town_panorama_bg.png" alt="Knight Castle Valley" class="town-pano-bg" />
            <img src="/assets/homm2/ui/town_layer_citadel.png" alt="Knight Citadel" class="town-pano-layer is-built" style="z-index:2;" />
            <div
              class="town-pano-citadel-tag"
              style="left:${citLeft.toFixed(2)}%; top:${citTop.toFixed(
      2
    )}%; width:${citW.toFixed(2)}%; height:${citH.toFixed(2)}%;"
              title="${townName} Keep — Generates Royal Daily Gold Tribute"
            >
              <span class="pano-pin pano-pin-citadel">🏰 ${townName} (+500g/day)</span>
            </div>
            ${panoramaLayersHtml}
          </div>
        </section>

        <section class="town-dwellings-grid">
          ${dwellingsHtml}
        </section>

        <footer class="town-modal-footer">
          <div class="town-army-summary-header">
            <span class="town-army-title">
              <img src="/assets/homm2/ui/hero_portrait.png" alt="${hero.name}" class="town-footer-hero-img" />
              ${hero.name}'s Garrison Army (${hero.army.length} Stacks)
            </span>
            <span class="town-army-hint">Recruited troops merge directly into Hero stacks (Pool HP = Stack × Base HP)</span>
          </div>
          <div class="town-army-slots-row">
            ${armySummaryHtml}
          </div>
        </footer>
      </div>
    `;

    this.bindModalControls(snap);
  }

  private bindModalControls(snap: OverworldSnapshot): void {
    const closeBtn = this.overlayEl.querySelector<HTMLButtonElement>(
      '#btn-close-town-modal'
    );
    closeBtn?.addEventListener('click', () => this.close());

    // Interactive Panorama Hitboxes
    const hitboxes = this.overlayEl.querySelectorAll<HTMLButtonElement>(
      '[data-pano-hitbox]'
    );
    hitboxes.forEach((hb) => {
      const dwellingId = hb.dataset.panoHitbox;
      if (!dwellingId) return;

      hb.addEventListener('pointerenter', () => {
        this.hoveredDwellingId = dwellingId;
        const img = this.overlayEl.querySelector<HTMLElement>(
          `[data-pano-img="${dwellingId}"]`
        );
        img?.classList.add('is-highlighted');
      });

      hb.addEventListener('pointerleave', () => {
        this.hoveredDwellingId = null;
        if (this.selectedDwellingId !== dwellingId) {
          const img = this.overlayEl.querySelector<HTMLElement>(
            `[data-pano-img="${dwellingId}"]`
          );
          img?.classList.remove('is-highlighted');
        }
      });

      hb.addEventListener('click', () => {
        const freshSnap = this.cb.getOverworldSnapshot() ?? snap;
        const dw = freshSnap.dwellings.find((d) => d.id === dwellingId);
        if (!dw) return;

        const wasAlreadySelected = this.selectedDwellingId === dwellingId;
        this.selectedDwellingId = dwellingId;

        if (!dw.isBuilt) {
          const res = this.cb.onBuildDwelling(dwellingId);
          if (res.success) {
            this.cb.onStatusToast?.(
              `🔨 Constructed ${dw.name} on the Castle hillside!`,
              'success'
            );
          } else {
            this.cb.onStatusToast?.(
              res.reason ?? `Selected ${dw.name} blueprint.`,
              'warn'
            );
          }
          this.render();
          this.scrollDwellingCardIntoView(dwellingId);
          return;
        }

        // Built dwelling: if already selected (or double clicked) and has affordable stock, recruit +1 or Max; otherwise select & scroll!
        if (wasAlreadySelected) {
          const maxRecruit = this.getMaxRecruitable(
            dw,
            freshSnap.hero.gold,
            freshSnap.hero.crystals
          );
          if (maxRecruit > 0) {
            const res = this.cb.onRecruitUnits(dwellingId, maxRecruit);
            if (res.success) {
              this.sliderValues.delete(dwellingId);
              this.cb.onStatusToast?.(
                `⚔️ Recruited +${res.recruited ?? maxRecruit} troops from ${
                  dw.name
                }!`,
                'success'
              );
            }
          }
        }
        this.render();
        this.scrollDwellingCardIntoView(dwellingId);
      });
    });

    // Clicking a card selects it on the panorama too
    this.overlayEl
      .querySelectorAll<HTMLElement>('[data-dwelling-card]')
      .forEach((cardEl) => {
        cardEl.addEventListener('click', (ev) => {
          const target = ev.target as HTMLElement;
          if (target.closest('button') || target.closest('input')) return;
          const id = cardEl.dataset.dwellingCard;
          if (id && this.selectedDwellingId !== id) {
            this.selectedDwellingId = id;
            this.render();
          }
        });
      });

    // Build Dwelling buttons
    const buildBtns = this.overlayEl.querySelectorAll<HTMLButtonElement>(
      '[data-build-dwelling]'
    );
    buildBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const dwellingId = btn.dataset.buildDwelling;
        if (!dwellingId) return;
        this.selectedDwellingId = dwellingId;
        const res = this.cb.onBuildDwelling(dwellingId);
        if (res.success) {
          const dw = snap.dwellings.find((d) => d.id === dwellingId);
          this.cb.onStatusToast?.(
            `🔨 Constructed ${dw ? dw.name : dwellingId}! Ready to recruit.`,
            'success'
          );
          this.render();
        } else {
          this.cb.onStatusToast?.(
            res.reason ?? 'Cannot construct dwelling.',
            'warn'
          );
        }
      });
    });

    // Slider input changes
    const sliders = this.overlayEl.querySelectorAll<HTMLInputElement>(
      '[data-recruit-slider]'
    );
    sliders.forEach((slider) => {
      slider.addEventListener('input', () => {
        const dwellingId = slider.dataset.recruitSlider;
        if (!dwellingId) return;
        const qty = Math.max(0, parseInt(slider.value, 10) || 0);
        this.sliderValues.set(dwellingId, qty);

        const dw = snap.dwellings.find((d) => d.id === dwellingId);
        if (!dw) return;

        const valEl = this.overlayEl.querySelector<HTMLElement>(
          `[data-slider-val="${dwellingId}"]`
        );
        if (valEl) valEl.textContent = String(qty);

        const costEl = this.overlayEl.querySelector<HTMLElement>(
          `[data-slider-cost="${dwellingId}"]`
        );
        if (costEl) {
          const g = qty * dw.recruitCostGoldPerUnit;
          const c = qty * dw.recruitCostCrystalsPerUnit;
          costEl.textContent = `Cost: ${g} 🪙${c > 0 ? ` ${c} 💎` : ''}`;
        }
      });
    });

    // Recruit +1 buttons
    const recruitOneBtns = this.overlayEl.querySelectorAll<HTMLButtonElement>(
      '[data-recruit-one]'
    );
    recruitOneBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const dwellingId = btn.dataset.recruitOne;
        if (!dwellingId) return;
        this.selectedDwellingId = dwellingId;
        const res = this.cb.onRecruitUnits(dwellingId, 1);
        if (res.success) {
          const dw = snap.dwellings.find((d) => d.id === dwellingId);
          this.cb.onStatusToast?.(
            `⚔️ Recruited +1 troop from ${dw ? dw.name : dwellingId}!`,
            'success'
          );
          this.render();
        } else {
          this.cb.onStatusToast?.(
            res.reason ?? 'Could not recruit unit.',
            'warn'
          );
        }
      });
    });

    // Recruit Max / Slider Qty buttons
    const recruitMaxBtns = this.overlayEl.querySelectorAll<HTMLButtonElement>(
      '[data-recruit-max]'
    );
    recruitMaxBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const dwellingId = btn.dataset.recruitMax;
        if (!dwellingId) return;
        this.selectedDwellingId = dwellingId;
        const freshSnap = this.cb.getOverworldSnapshot() ?? snap;
        const dw = freshSnap.dwellings.find((d) => d.id === dwellingId);
        if (!dw) return;

        const maxRecruit = this.getMaxRecruitable(
          dw,
          freshSnap.hero.gold,
          freshSnap.hero.crystals
        );
        const desiredQty = this.sliderValues.get(dwellingId) ?? maxRecruit;
        const countToRecruit =
          desiredQty > 0 && desiredQty <= maxRecruit ? desiredQty : maxRecruit;
        if (countToRecruit <= 0) return;

        const res = this.cb.onRecruitUnits(dwellingId, countToRecruit);
        if (res.success) {
          this.sliderValues.delete(dwellingId);
          this.cb.onStatusToast?.(
            `⚔️ Recruited +${res.recruited ?? countToRecruit} troops from ${
              dw.name
            }!`,
            'success'
          );
          this.render();
        } else {
          this.cb.onStatusToast?.(
            res.reason ?? 'Could not recruit units.',
            'warn'
          );
        }
      });
    });
  }

  private scrollDwellingCardIntoView(dwellingId: string): void {
    const card = this.overlayEl.querySelector<HTMLElement>(
      `[data-dwelling-card="${dwellingId}"]`
    );
    card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    this.overlayEl.remove();
  }
}
