import { EventBus } from '../core/EventBus';
import {
  ArtifactDefinition,
  GameEventMap,
  UnitSnapshot,
} from '../types/contracts';

export type ProjectUnitHeadFn = (
  unitId: string
) => { x: number; y: number; visible: boolean } | null;

export interface WorldBadgeOverlayOptions {
  container: HTMLElement;
  eventBus: EventBus;
  artifacts: ArtifactDefinition[];
  projectUnitHead: ProjectUnitHeadFn;
  onUnitBadgeClick?: (unitId: string, event: MouseEvent) => void;
}

interface BadgeElementRefs {
  root: HTMLDivElement;
  stackPill: HTMLSpanElement;
  stackDelta: HTMLSpanElement;
  nameLabel: HTMLSpanElement;
  archetypeTag: HTMLSpanElement;
  hpFill: HTMLDivElement;
  barrierFill: HTMLDivElement;
  hpText: HTMLSpanElement;
  manaFill: HTMLDivElement;
  artifactRow: HTMLDivElement;
  statusRow: HTMLDivElement;
}

export class WorldBadgeOverlay {
  private container: HTMLElement;
  private eventBus: EventBus;
  private artifactMap: Map<string, ArtifactDefinition> = new Map();
  private projectUnitHead: ProjectUnitHeadFn;
  private onUnitBadgeClick?: (unitId: string, event: MouseEvent) => void;

  private units: Map<string, UnitSnapshot> = new Map();
  private badgeEls: Map<string, BadgeElementRefs> = new Map();
  private selectedUnitId: string | null = null;
  private highlightedDropUnitId: string | null = null;
  private unsubscribers: Array<() => void> = [];

  constructor(options: WorldBadgeOverlayOptions) {
    this.container = options.container;
    this.eventBus = options.eventBus;
    this.projectUnitHead = options.projectUnitHead;
    this.onUnitBadgeClick = options.onUnitBadgeClick;

    for (const art of options.artifacts) {
      this.artifactMap.set(art.id, art);
    }

    this.bindEvents();
  }

  private bindEvents(): void {
    const sub = <K extends keyof GameEventMap>(
      event: K,
      handler: (payload: GameEventMap[K]) => void
    ) => {
      this.unsubscribers.push(this.eventBus.on(event, handler));
    };

    sub('BOARD_RESET', ({ units }) => {
      this.syncUnits(units);
    });

    sub('UNIT_SPAWNED', ({ unit }) => {
      this.units.set(unit.id, unit);
      this.ensureBadge(unit);
      this.updateBadgeContent(unit);
    });

    sub('UNIT_REMOVED', ({ unitId }) => {
      this.units.delete(unitId);
      this.removeBadge(unitId);
    });

    sub('UNIT_REPOSITIONED', ({ unit }) => {
      this.units.set(unit.id, unit);
      this.ensureBadge(unit);
      this.updateBadgeContent(unit);
    });

    sub('ARTIFACT_EQUIPPED', ({ unit }) => {
      this.units.set(unit.id, unit);
      this.ensureBadge(unit);
      this.updateBadgeContent(unit);
    });

    sub('ARTIFACT_UNEQUIPPED', ({ unit }) => {
      this.units.set(unit.id, unit);
      this.ensureBadge(unit);
      this.updateBadgeContent(unit);
    });

    sub('TICK_COMPLETED', ({ units }) => {
      this.syncUnits(units);
    });

    sub('STACK_COUNT_CHANGED', ({ unitId, newStackSize, delta }) => {
      const refs = this.badgeEls.get(unitId);
      const existing = this.units.get(unitId);
      if (existing) {
        existing.currentStackSize = newStackSize;
      }
      if (refs) {
        refs.stackPill.textContent = String(newStackSize);
        refs.stackPill.classList.remove('badge-stack-pop-loss', 'badge-stack-pop-gain');
        void refs.stackPill.offsetWidth; // Force reflow for crisp animation replay
        refs.stackPill.classList.add(
          delta < 0 ? 'badge-stack-pop-loss' : 'badge-stack-pop-gain'
        );

        refs.stackDelta.textContent = delta > 0 ? `+${delta}` : `${delta}`;
        refs.stackDelta.className = `badge-stack-delta ${
          delta < 0 ? 'delta-loss' : 'delta-gain'
        } visible`;
        window.setTimeout(() => {
          refs.stackDelta.classList.remove('visible');
        }, 700);
      }
    });

    sub('UNIT_DIED', ({ unitId }) => {
      const existing = this.units.get(unitId);
      if (existing) {
        existing.isAlive = false;
        existing.currentStackSize = 0;
        existing.currentPoolHP = 0;
      }
      this.spawnFloatingCombatText(unitId, '💀 STACK WIPED!', 'fct-death');
      this.removeBadge(unitId);
    });

    sub('DAMAGE_DEALT', ({ targetId, damage, damageType }) => {
      const val = Math.max(1, Math.round(damage));
      if (damageType === 'burn') {
        this.spawnFloatingCombatText(targetId, `🔥 -${val}`, 'fct-burn');
      } else if (damageType === 'thorns') {
        this.spawnFloatingCombatText(targetId, `🛡️ -${val}`, 'fct-thorns');
      } else if (damageType === 'ability') {
        this.spawnFloatingCombatText(targetId, `💥 -${val}!`, 'fct-ability');
      } else {
        this.spawnFloatingCombatText(targetId, `-${val}`, 'fct-physical');
      }
    });

    sub('UNIT_HEALED', ({ targetId, healAmount, reason }) => {
      const val = Math.max(1, Math.round(healAmount));
      if (reason === 'soul_harvest') {
        this.spawnFloatingCombatText(
          targetId,
          `💀 +${val} HP (REVIVED!)`,
          'fct-soul'
        );
      } else if (reason === 'lifesteal') {
        this.spawnFloatingCombatText(targetId, `🩸 +${val}`, 'fct-lifesteal');
      } else {
        this.spawnFloatingCombatText(targetId, `✨ +${val} HP`, 'fct-heal');
      }
    });

    sub('ABILITY_CAST', ({ casterId, abilityName }) => {
      this.spawnFloatingCombatText(
        casterId,
        `⚡ ${abilityName}!`,
        'fct-cast'
      );
    });
  }

  private spawnFloatingCombatText(
    unitId: string,
    text: string,
    kindClass: string
  ): void {
    const proj = this.projectUnitHead(unitId);
    if (!proj || !proj.visible) return;

    const el = document.createElement('div');
    el.className = `floating-combat-text ${kindClass}`;
    el.textContent = text;
    const jitterX = (Math.random() - 0.5) * 34;
    const jitterY = (Math.random() - 0.5) * 14;
    el.style.left = `${(proj.x + jitterX).toFixed(1)}px`;
    el.style.top = `${(proj.y - 42 + jitterY).toFixed(1)}px`;
    this.container.appendChild(el);

    window.setTimeout(() => {
      el.remove();
    }, 950);
  }

  public syncUnits(snapshots: UnitSnapshot[]): void {
    const seenIds = new Set<string>();
    for (const unit of snapshots) {
      this.units.set(unit.id, unit);
      if (unit.isAlive && unit.currentStackSize > 0) {
        seenIds.add(unit.id);
        this.ensureBadge(unit);
        this.updateBadgeContent(unit);
      } else {
        this.removeBadge(unit.id);
      }
    }

    for (const id of Array.from(this.badgeEls.keys())) {
      if (!seenIds.has(id)) {
        this.removeBadge(id);
      }
    }
  }

  public setSelectedUnitId(unitId: string | null): void {
    this.selectedUnitId = unitId;
    for (const [id, refs] of this.badgeEls.entries()) {
      refs.root.classList.toggle('is-selected', id === unitId);
    }
  }

  public setDropTargetUnitId(unitId: string | null): void {
    this.highlightedDropUnitId = unitId;
    for (const [id, refs] of this.badgeEls.entries()) {
      refs.root.classList.toggle('is-drop-target', id === unitId);
    }
  }

  private ensureBadge(unit: UnitSnapshot): BadgeElementRefs {
    const existing = this.badgeEls.get(unit.id);
    if (existing) {
      return existing;
    }

    const root = document.createElement('div');
    root.className = `unit-world-badge team-${unit.teamId}`;
    root.dataset.unitId = unit.id;
    root.dataset.teamId = unit.teamId;
    if (this.selectedUnitId === unit.id) {
      root.classList.add('is-selected');
    }

    root.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onUnitBadgeClick?.(unit.id, e);
    });

    // Top row: HoMM2 Stack Count Pill + Name + Archetype Tag
    const headerRow = document.createElement('div');
    headerRow.className = 'badge-header-row';

    const stackPillWrap = document.createElement('div');
    stackPillWrap.className = 'badge-stack-wrap';

    const stackPill = document.createElement('span');
    stackPill.className = 'badge-stack-pill';
    stackPill.title = 'HoMM2 Live Stack Count';

    const stackDelta = document.createElement('span');
    stackDelta.className = 'badge-stack-delta';

    stackPillWrap.appendChild(stackPill);
    stackPillWrap.appendChild(stackDelta);

    const titleWrap = document.createElement('div');
    titleWrap.className = 'badge-title-wrap';

    const nameLabel = document.createElement('span');
    nameLabel.className = 'badge-unit-name';

    const archetypeTag = document.createElement('span');
    archetypeTag.className = `badge-archetype-tag arch-${unit.archetype.toLowerCase()}`;

    titleWrap.appendChild(nameLabel);
    titleWrap.appendChild(archetypeTag);

    headerRow.appendChild(stackPillWrap);
    headerRow.appendChild(titleWrap);

    // Health + Barrier bar
    const hpTrack = document.createElement('div');
    hpTrack.className = 'badge-bar-track badge-hp-track';

    const hpFill = document.createElement('div');
    hpFill.className = 'badge-bar-fill badge-hp-fill';

    const barrierFill = document.createElement('div');
    barrierFill.className = 'badge-bar-fill badge-barrier-fill';

    const hpText = document.createElement('span');
    hpText.className = 'badge-hp-text';

    hpTrack.appendChild(hpFill);
    hpTrack.appendChild(barrierFill);
    hpTrack.appendChild(hpText);

    // Mana bar
    const manaTrack = document.createElement('div');
    manaTrack.className = 'badge-bar-track badge-mana-track';

    const manaFill = document.createElement('div');
    manaFill.className = 'badge-bar-fill badge-mana-fill';
    manaTrack.appendChild(manaFill);

    // Equipped Artifacts + Active Status Icons row
    const metaRow = document.createElement('div');
    metaRow.className = 'badge-meta-row';

    const artifactRow = document.createElement('div');
    artifactRow.className = 'badge-artifact-row';

    const statusRow = document.createElement('div');
    statusRow.className = 'badge-status-row';

    metaRow.appendChild(artifactRow);
    metaRow.appendChild(statusRow);

    root.appendChild(headerRow);
    root.appendChild(hpTrack);
    root.appendChild(manaTrack);
    root.appendChild(metaRow);

    this.container.appendChild(root);

    const refs: BadgeElementRefs = {
      root,
      stackPill,
      stackDelta,
      nameLabel,
      archetypeTag,
      hpFill,
      barrierFill,
      hpText,
      manaFill,
      artifactRow,
      statusRow,
    };
    this.badgeEls.set(unit.id, refs);
    return refs;
  }

  private updateBadgeContent(unit: UnitSnapshot): void {
    const refs = this.badgeEls.get(unit.id);
    if (!refs) return;

    refs.root.className = `unit-world-badge team-${unit.teamId}${
      this.selectedUnitId === unit.id ? ' is-selected' : ''
    }${this.highlightedDropUnitId === unit.id ? ' is-drop-target' : ''}`;

    refs.stackPill.textContent = String(unit.currentStackSize);
    refs.nameLabel.textContent = unit.name;
    refs.archetypeTag.textContent = unit.archetype;

    const hpRatio =
      unit.maxPoolHP > 0
        ? Math.max(0, Math.min(1, unit.currentPoolHP / unit.maxPoolHP))
        : 0;
    refs.hpFill.style.width = `${(hpRatio * 100).toFixed(1)}%`;

    const barrierRatio =
      unit.maxPoolHP > 0
        ? Math.max(0, Math.min(1, unit.barrierHP / unit.maxPoolHP))
        : 0;
    refs.barrierFill.style.width = `${(barrierRatio * 100).toFixed(1)}%`;
    refs.barrierFill.style.display = unit.barrierHP > 0 ? 'block' : 'none';

    const hpDisplay = Math.ceil(unit.currentPoolHP);
    const maxHpDisplay = Math.ceil(unit.maxPoolHP);
    refs.hpText.textContent =
      unit.barrierHP > 0
        ? `${hpDisplay}/${maxHpDisplay} (+${Math.ceil(unit.barrierHP)})`
        : `${hpDisplay}/${maxHpDisplay}`;

    const manaRatio =
      unit.maxMana > 0
        ? Math.max(0, Math.min(1, unit.mana / unit.maxMana))
        : 0;
    refs.manaFill.style.width = `${(manaRatio * 100).toFixed(1)}%`;

    // Render equipped artifact icons (up to 2)
    refs.artifactRow.innerHTML = '';
    for (const artId of unit.equippedArtifactIds) {
      const def = this.artifactMap.get(artId);
      const chip = document.createElement('span');
      chip.className = 'badge-artifact-chip';
      chip.textContent = def ? def.icon : '✨';
      chip.title = def ? `${def.name}: ${def.description}` : artId;
      if (def?.color) {
        chip.style.borderColor = def.color;
      }
      refs.artifactRow.appendChild(chip);
    }

    // Render active status icons (Taunted 💢, Burn 🔥, Shielded 🛡️)
    refs.statusRow.innerHTML = '';
    if (unit.barrierHP > 0 || unit.shieldRemainingTicks > 0) {
      const shieldChip = document.createElement('span');
      shieldChip.className = 'badge-status-chip status-shield';
      shieldChip.textContent = '🛡️';
      shieldChip.title = `Phalanx Barrier (${Math.ceil(unit.barrierHP)} HP)`;
      refs.statusRow.appendChild(shieldChip);
    }
    if (unit.tauntedByUnitId && unit.tauntRemainingTicks > 0) {
      const tauntChip = document.createElement('span');
      tauntChip.className = 'badge-status-chip status-taunt';
      tauntChip.textContent = '💢';
      tauntChip.title = `Taunted (${unit.tauntRemainingTicks}t)`;
      refs.statusRow.appendChild(tauntChip);
    }
    if (unit.burnStacks && unit.burnStacks.length > 0) {
      const burnChip = document.createElement('span');
      burnChip.className = 'badge-status-chip status-burn';
      burnChip.textContent =
        unit.burnStacks.length > 1 ? `🔥×${unit.burnStacks.length}` : '🔥';
      burnChip.title = `Burning (${unit.burnStacks.length} stack)`;
      refs.statusRow.appendChild(burnChip);
    }
  }

  private removeBadge(unitId: string): void {
    const refs = this.badgeEls.get(unitId);
    if (refs) {
      refs.root.remove();
      this.badgeEls.delete(unitId);
    }
  }

  /**
   * Called every render frame to project 3D unit head coordinates to 2D screen space.
   */
  public updatePositions(): void {
    for (const [unitId, refs] of this.badgeEls.entries()) {
      const unit = this.units.get(unitId);
      if (!unit || !unit.isAlive || unit.currentStackSize <= 0) {
        refs.root.style.display = 'none';
        continue;
      }

      const proj = this.projectUnitHead(unitId);
      if (!proj || !proj.visible) {
        refs.root.style.display = 'none';
        continue;
      }

      refs.root.style.display = 'flex';
      refs.root.style.transform = `translate3d(${proj.x.toFixed(1)}px, ${proj.y.toFixed(
        1
      )}px, 0) translate(-50%, -100%)`;
    }
  }

  public destroy(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    for (const refs of this.badgeEls.values()) {
      refs.root.remove();
    }
    this.badgeEls.clear();
  }
}
