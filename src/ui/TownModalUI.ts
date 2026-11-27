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

const DWELLING_ICONS: Record<string, string> = {
  dwelling_barracks: '🛡️',
  dwelling_archery: '🏹',
  dwelling_shadow_guild: '🗡️',
  dwelling_cathedral: '✨',
};

const DWELLING_HOMM2_SPRITES: Record<string, string> = {
  dwelling_barracks: '/assets/homm2/ui/town_barracks.png',
  dwelling_archery: '/assets/homm2/ui/town_archery.png',
  dwelling_shadow_guild: '/assets/homm2/ui/town_guild.png',
  dwelling_cathedral: '/assets/homm2/ui/town_cathedral.png',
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

export class TownModalUI {
  private container: HTMLElement;
  private cb: TownModalCallbacks;
  private overlayEl!: HTMLDivElement;
  private openState = false;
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

    const { hero, dwellings, townName, week, day, dailyGoldIncome, dailyCrystalIncome } =
      snap;
    const unitDefs = this.cb.getUnitDefinitions();
    const unitDefMap = new Map<string, UnitDefinition>(
      unitDefs.map((u) => [u.id, u])
    );

    const dwellingsHtml = dwellings
      .map((dw) => {
        const unitDef = unitDefMap.get(dw.unitDefId);
        const unitName = unitDef ? unitDef.name : dw.unitDefId;
        const archetype: ArchetypeId = unitDef ? unitDef.archetype : 'Tank';
        const archIcon = ARCHETYPE_ICONS[archetype] ?? '⚔️';
        const dwellingIcon = DWELLING_ICONS[dw.id] ?? archIcon;
        const totalWeeklyGrowth = dw.weeklyGrowth + (dw.bonusGrowth ?? 0);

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
                Unconstructed Tier ${dw.tier} Dwelling •Unlocks <strong>${unitName}</strong> (+${dw.initialAvailable} initial troops)
              </div>
              <button
                type="button"
                class="hud-btn hud-btn-accent dwelling-build-btn"
                data-build-dwelling="${dw.id}"
                ${canAffordBuild ? '' : 'disabled'}
              >
                🔨 Build Dwelling (${buildCostLabel})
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
                ? ` (${maxRecruit} for ${totalMaxGoldCost}🪙 ${totalMaxCrystalCost}💎)`
                : ` (${maxRecruit} for ${totalMaxGoldCost}🪙)`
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
                  Recruit +1
                </button>
                <button
                  type="button"
                  class="hud-btn hud-btn-primary dwelling-recruit-max-btn"
                  data-recruit-max="${dw.id}"
                  ${maxRecruit < 1 ? 'disabled' : ''}
                >
                  ⚔️ Recruit All Available${maxCostSuffix}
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
          <div class="town-dwelling-card ${
            dw.isBuilt ? 'is-built' : 'is-unbuilt'
          }" data-dwelling-card="${dw.id}">
            <div class="dwelling-card-header">
              <div class="dwelling-icon-wrap" style="border-color: ${
                unitDef?.visuals.primaryColor ?? '#c99a3e'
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
                    ${dw.isBuilt ? 'BUILT' : 'NOT BUILT'}
                  </span>
                </div>
                <div class="dwelling-unit-sub">
                  <span class="dwelling-arch-tag">${archIcon} ${unitName} (${archetype})</span>
                  <span class="dwelling-owned-tag">In Army: <strong>×${currentOwnedCount}</strong></span>
                </div>
              </div>
              ${
                buildingSprite
                  ? `<img src="${buildingSprite}" alt="${dw.name}" class="dwelling-building-sprite-img" />`
                  : ''
              }
            </div>

            <p class="dwelling-desc">${dw.description}</p>

            ${
              unitDef
                ? `<div class="dwelling-stats-strip">
                    <span>❤️ Base HP: <strong>${unitDef.stats.baseHP}</strong></span>
                    <span>⚔️ Base ATK: <strong>${unitDef.stats.baseAttack}</strong></span>
                    <span>🎯 Range: <strong>${unitDef.stats.attackRange} hex</strong></span>
                    <span>⚡ Init: <strong>${unitDef.stats.initiative}</strong></span>
                  </div>`
                : ''
            }

            <div class="dwelling-economy-row">
              <div class="dwelling-avail-box">
                <span class="avail-label">Available to Recruit:</span>
                <span class="avail-count ${
                  dw.availableCount > 0 ? 'has-stock' : 'no-stock'
                }">
                  ${dw.isBuilt ? dw.availableCount : dw.initialAvailable}
                </span>
                <span class="avail-growth" title="Weekly population growth (+bonus from captured Overworld dwellings)">
                  (+${totalWeeklyGrowth}/week${
          dw.bonusGrowth > 0 ? ` incl. +${dw.bonusGrowth} outpost` : ''
        })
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
        const arch = def ? def.archetype : 'Tank';
        const icon = ARCHETYPE_ICONS[arch] ?? '⚔️';
        const poolHp = def ? stack.stackSize * def.stats.baseHP : 0;
        const stackAtk = def ? stack.stackSize * def.stats.baseAttack : 0;
        return `
          <div class="town-army-slot-pill" data-town-army-unit="${stack.unitDefId}">
            <span class="army-slot-icon">${icon}</span>
            <div class="army-slot-info">
              <span class="army-slot-name">${name}</span>
              <span class="army-slot-math">Pool HP: ${poolHp} • Stack ATK: ${stackAtk}</span>
            </div>
            <span class="army-slot-count">×${stack.stackSize}</span>
          </div>
        `;
      })
      .join('');

    this.overlayEl.innerHTML = `
      <div class="town-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="town-modal-title">
        <header class="town-modal-header">
          <div class="town-header-brand">
            <img src="/assets/homm2/ui/town_citadel.png" alt="${townName}" class="town-citadel-banner-img" />
            <div>
              <h2 id="town-modal-title" class="town-modal-title">${townName} — Royal Recruitment & Dwelling Hall</h2>
              <p class="town-modal-subtitle">Construct sovereign dwellings and recruit troops directly into ${hero.name}'s expeditionary stacks</p>
            </div>
          </div>

          <div class="town-header-resources">
            <div class="town-res-pill res-gold" title="Kingdom Gold Treasury">
              <span>🪙</span>
              <strong>${hero.gold}</strong>
              <small>(+${dailyGoldIncome}/d)</small>
            </div>
            <div class="town-res-pill res-crystals" title="Starlight Crystals">
              <span>💎</span>
              <strong>${hero.crystals}</strong>
              <small>(+${dailyCrystalIncome}/d)</small>
            </div>
            <div class="town-res-pill res-calendar" title="Kingdom Calendar">
              <span>📅</span>
              <strong>Week ${week}, Day ${day}</strong>
            </div>
            <button type="button" id="btn-close-town-modal" class="hud-btn hud-btn-secondary town-close-btn">
              ✕ Close Citadel
            </button>
          </div>
        </header>

        <section class="town-dwellings-grid">
          ${dwellingsHtml}
        </section>

        <footer class="town-modal-footer">
          <div class="town-army-summary-header">
            <span class="town-army-title">👑 ${hero.name}'s Active Expedition Army (HoMM2 Stack Pool Totals)</span>
            <span class="town-army-hint">Recruited units immediately increase Stack Size, Pool HP, and Stack Attack in Tactical Combat</span>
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

    // Build Dwelling buttons
    const buildBtns = this.overlayEl.querySelectorAll<HTMLButtonElement>(
      '[data-build-dwelling]'
    );
    buildBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const dwellingId = btn.dataset.buildDwelling;
        if (!dwellingId) return;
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

    // Recruit All Available (or slider qty if customized) buttons
    const recruitMaxBtns = this.overlayEl.querySelectorAll<HTMLButtonElement>(
      '[data-recruit-max]'
    );
    recruitMaxBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const dwellingId = btn.dataset.recruitMax;
        if (!dwellingId) return;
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

  public destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    this.overlayEl.remove();
  }
}
