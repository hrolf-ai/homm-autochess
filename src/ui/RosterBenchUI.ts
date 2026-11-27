import {
  ArchetypeId,
  ArtifactDefinition,
  AxialCoord,
  BenchUnitConfig,
  CombatPhase,
  UnitDefinition,
  UnitSnapshot,
} from '../types/contracts';

export interface RaycastHitResult {
  hex: { q: number; r: number; col: number; row: number } | null;
  unitId: string | null;
}

export interface RosterBenchCallbacks {
  getPhase: () => CombatPhase;
  getBenchUnits: () => BenchUnitConfig[];
  getBoardUnits: () => UnitSnapshot[];
  getUnitDefinitions: () => UnitDefinition[];
  getArtifactDefinitions: () => ArtifactDefinition[];
  getArtifactBenchIds: () => string[];
  isPlayerZoneHex: (col: number, row: number) => boolean;
  deployBenchUnitToHex: (benchInstanceId: string, col: number, row: number) => boolean;
  moveBoardUnitToHex: (unitId: string, col: number, row: number) => boolean;
  returnBoardUnitToBench: (unitId: string) => boolean;
  equipArtifactOnUnit: (artifactId: string, unitId: string) => boolean;
  unequipArtifactFromUnit: (artifactId: string, unitId: string) => boolean;
  raycastCanvas: (clientX: number, clientY: number) => RaycastHitResult;
  highlightHex: (hex: AxialCoord | null, valid: boolean) => void;
  onSelectUnit: (unitId: string | null) => void;
  onHighlightDropUnit: (unitId: string | null) => void;
  onStatusToast?: (message: string, tone?: 'info' | 'success' | 'warn') => void;
}

type DragPayload =
  | {
      kind: 'bench-unit';
      benchInstanceId: string;
      unitDef: UnitDefinition;
      stackSize: number;
      startX: number;
      startY: number;
      isDragging: boolean;
    }
  | {
      kind: 'board-unit';
      unit: UnitSnapshot;
      startX: number;
      startY: number;
      isDragging: boolean;
    }
  | {
      kind: 'artifact';
      artifact: ArtifactDefinition;
      equippedOnUnitId: string | null;
      startX: number;
      startY: number;
      isDragging: boolean;
    };

const ARCHETYPE_ICONS: Record<ArchetypeId, string> = {
  Tank: '🛡️',
  Assassin: '🗡️',
  Archer: '🏹',
  Support: '✨',
};

const BEHAVIOR_SHORT_DESC: Record<ArchetypeId, string> = {
  Tank: 'Frontline Phalanx • Taunts & intercepts divers',
  Assassin: 'Backline Diver • Flanks highest-value ranged/support',
  Archer: 'Ranged Marksman • Kites adjacent threats',
  Support: 'Radiant Healer • Tethers & mends injured stacks',
};

export class RosterBenchUI {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private cb: RosterBenchCallbacks;

  private rootEl!: HTMLDivElement;
  private unitBenchListEl!: HTMLDivElement;
  private artifactBenchListEl!: HTMLDivElement;
  private hintBannerEl!: HTMLDivElement;
  private ghostEl: HTMLDivElement | null = null;

  private selectedBenchInstanceId: string | null = null;
  private selectedArtifactId: string | null = null;
  private activeDrag: DragPayload | null = null;

  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundCanvasPointerDown: (e: PointerEvent) => void;

  constructor(
    container: HTMLElement,
    canvas: HTMLCanvasElement,
    callbacks: RosterBenchCallbacks
  ) {
    this.container = container;
    this.canvas = canvas;
    this.cb = callbacks;

    this.boundPointerMove = (e) => this.handleGlobalPointerMove(e);
    this.boundPointerUp = (e) => this.handleGlobalPointerUp(e);
    this.boundCanvasPointerDown = (e) => this.handleCanvasPointerDown(e);

    this.buildDOM();
    this.bindGlobalListeners();
    this.render();
  }

  private buildDOM(): void {
    this.rootEl = document.createElement('div');
    this.rootEl.id = 'roster-bench-dock';
    this.rootEl.className = 'tactical-bottom-dock';

    this.hintBannerEl = document.createElement('div');
    this.hintBannerEl.className = 'dock-interaction-hint';
    this.hintBannerEl.textContent =
      '💡 Drag troops from the Roster onto green Player Zone hexes (rows 0–3), or click a card then click a hex. Drag Artifacts onto allied stacks!';

    const columnsWrap = document.createElement('div');
    columnsWrap.className = 'dock-columns-wrap';

    // Left Section: Hero Army Roster Bench
    const rosterSection = document.createElement('section');
    rosterSection.className = 'dock-section dock-roster-section';
    rosterSection.id = 'hero-roster-bench';

    const rosterHeader = document.createElement('div');
    rosterHeader.className = 'dock-section-header';
    rosterHeader.innerHTML = `
      <div class="dock-title-group">
        <span class="dock-section-icon">🏰</span>
        <h3 class="dock-section-title">Hero Army Roster Bench</h3>
      </div>
      <span class="dock-section-subtitle">Drag onto board or drop deployed stacks here to bench</span>
    `;

    this.unitBenchListEl = document.createElement('div');
    this.unitBenchListEl.className = 'bench-card-list unit-bench-list';

    rosterSection.appendChild(rosterHeader);
    rosterSection.appendChild(this.unitBenchListEl);

    // Right Section: Artifact Vault Bench
    const artifactSection = document.createElement('section');
    artifactSection.className = 'dock-section dock-artifact-section';
    artifactSection.id = 'artifact-vault-bench';

    const artifactHeader = document.createElement('div');
    artifactHeader.className = 'dock-section-header';
    artifactHeader.innerHTML = `
      <div class="dock-title-group">
        <span class="dock-section-icon">🏺</span>
        <h3 class="dock-section-title">Relic & Artifact Vault</h3>
      </div>
      <span class="dock-section-subtitle">Max 2 per stack • Drag or click to equip</span>
    `;

    this.artifactBenchListEl = document.createElement('div');
    this.artifactBenchListEl.className = 'bench-card-list artifact-bench-list';

    artifactSection.appendChild(artifactHeader);
    artifactSection.appendChild(this.artifactBenchListEl);

    columnsWrap.appendChild(rosterSection);
    columnsWrap.appendChild(artifactSection);

    this.rootEl.appendChild(this.hintBannerEl);
    this.rootEl.appendChild(columnsWrap);
    this.container.appendChild(this.rootEl);
  }

  private bindGlobalListeners(): void {
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerup', this.boundPointerUp);
    this.canvas.addEventListener('pointerdown', this.boundCanvasPointerDown);
  }

  public clearSelections(): void {
    this.selectedBenchInstanceId = null;
    this.selectedArtifactId = null;
    this.updateHintBanner();
    this.render();
  }

  public handleBadgeClick(unitId: string): boolean {
    const boardUnits = this.cb.getBoardUnits();
    const targetUnit = boardUnits.find((u) => u.id === unitId && u.isAlive);
    if (!targetUnit) return false;

    if (
      this.cb.getPhase() === 'PLACEMENT' &&
      this.selectedArtifactId &&
      targetUnit.teamId === 'player'
    ) {
      const ok = this.cb.equipArtifactOnUnit(this.selectedArtifactId, targetUnit.id);
      if (ok) {
        this.cb.onStatusToast?.(
          `Equipped ${this.selectedArtifactId} on ${targetUnit.name}`,
          'success'
        );
        this.selectedArtifactId = null;
        this.updateHintBanner();
        this.render();
      } else {
        this.cb.onStatusToast?.(
          `Cannot equip on ${targetUnit.name} (max 2 artifacts or already equipped)`,
          'warn'
        );
      }
      return true;
    }

    this.cb.onSelectUnit(targetUnit.id);
    return true;
  }

  public render(): void {
    const phase = this.cb.getPhase();
    const isPlacement = phase === 'PLACEMENT';
    this.rootEl.classList.toggle('is-combat-locked', !isPlacement);

    this.renderUnitBench(isPlacement);
    this.renderArtifactBench(isPlacement);
    this.updateHintBanner();
  }

  private updateHintBanner(): void {
    const phase = this.cb.getPhase();
    if (phase !== 'PLACEMENT') {
      this.hintBannerEl.textContent =
        '⚔️ Combat Phase Active — Roster deployment & artifact swapping are locked until Reset to Placement.';
      this.hintBannerEl.className = 'dock-interaction-hint mode-combat';
      return;
    }

    if (this.selectedBenchInstanceId) {
      const benchItem = this.cb
        .getBenchUnits()
        .find((b) => b.benchInstanceId === this.selectedBenchInstanceId);
      const def = this.cb
        .getUnitDefinitions()
        .find((d) => d.id === benchItem?.unitDefId);
      this.hintBannerEl.textContent = `🎯 Selected [${
        def?.name ?? 'Stack'
      } ×${benchItem?.stackSize ?? 0}] — Click any green Player Zone hex (rows 0–3) on the board to deploy, or click card again to cancel.`;
      this.hintBannerEl.className = 'dock-interaction-hint mode-active-select';
      return;
    }

    if (this.selectedArtifactId) {
      const art = this.cb
        .getArtifactDefinitions()
        .find((a) => a.id === this.selectedArtifactId);
      this.hintBannerEl.textContent = `✨ Selected Artifact [${
        art?.icon ?? ''
      } ${
        art?.name ?? this.selectedArtifactId
      }] — Click any deployed Player Stack (or its floating badge) to equip!`;
      this.hintBannerEl.className = 'dock-interaction-hint mode-active-select';
      return;
    }

    this.hintBannerEl.textContent =
      '💡 Drag troops from the Roster onto green Player Zone hexes (rows 0–3), or click a card then click a hex. Drag Artifacts onto allied stacks!';
    this.hintBannerEl.className = 'dock-interaction-hint';
  }

  private renderUnitBench(isPlacement: boolean): void {
    const benchUnits = this.cb.getBenchUnits();
    const defs = this.cb.getUnitDefinitions();
    const defMap = new Map<string, UnitDefinition>(defs.map((d) => [d.id, d]));

    this.unitBenchListEl.innerHTML = '';

    if (benchUnits.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'bench-empty-notice';
      emptyEl.textContent =
        'All available reserve stacks are deployed on the battlefield. Drag a deployed stack back here during Placement to return it to the bench.';
      this.unitBenchListEl.appendChild(emptyEl);
      return;
    }

    for (const item of benchUnits) {
      const def = defMap.get(item.unitDefId);
      if (!def) continue;

      const card = document.createElement('div');
      const isSelected = this.selectedBenchInstanceId === item.benchInstanceId;
      card.className = `bench-unit-card arch-border-${def.archetype.toLowerCase()}${
        isSelected ? ' is-selected' : ''
      }${!isPlacement ? ' is-disabled' : ''}`;
      card.dataset.benchInstanceId = item.benchInstanceId;
      card.dataset.unitDefId = item.unitDefId;

      const totalHP = item.stackSize * def.stats.baseHP;
      const totalAtk = item.stackSize * def.stats.baseAttack;
      const icon = ARCHETYPE_ICONS[def.archetype] || '⚔️';

      card.innerHTML = `
        <div class="bench-card-top">
          <span class="bench-arch-badge arch-${def.archetype.toLowerCase()}">${icon} ${def.archetype}</span>
          <span class="bench-stack-pill" title="Initial Stack Count">×${item.stackSize}</span>
        </div>
        <div class="bench-unit-name">${def.name}</div>
        <div class="bench-unit-stats">
          <span title="Pool HP = ${item.stackSize} × ${def.stats.baseHP}">❤️ ${totalHP} HP</span>
          <span title="Stack Attack = ${item.stackSize} × ${def.stats.baseAttack}">⚔️ ${totalAtk} ATK</span>
          <span title="Attack Range">🎯 Rng ${def.stats.attackRange}</span>
        </div>
        <div class="bench-unit-role">${BEHAVIOR_SHORT_DESC[def.archetype]}</div>
      `;

      if (isPlacement) {
        card.addEventListener('pointerdown', (e: PointerEvent) => {
          if (e.button !== 0) return;
          e.preventDefault();
          this.startDrag({
            kind: 'bench-unit',
            benchInstanceId: item.benchInstanceId,
            unitDef: def,
            stackSize: item.stackSize,
            startX: e.clientX,
            startY: e.clientY,
            isDragging: false,
          });
        });
      }

      this.unitBenchListEl.appendChild(card);
    }
  }

  private renderArtifactBench(isPlacement: boolean): void {
    const artifactDefs = this.cb.getArtifactDefinitions();
    const benchArtifactIds = this.cb.getArtifactBenchIds();
    const boardUnits = this.cb.getBoardUnits();

    // Find which unit (if any) currently has each artifact equipped
    const equippedMap = new Map<string, UnitSnapshot>();
    for (const u of boardUnits) {
      if (u.teamId === 'player') {
        for (const artId of u.equippedArtifactIds) {
          equippedMap.set(artId, u);
        }
      }
    }

    this.artifactBenchListEl.innerHTML = '';

    for (const artId of benchArtifactIds) {
      const art = artifactDefs.find((a) => a.id === artId);
      if (!art) continue;

      const equippedOwner = equippedMap.get(art.id) ?? null;
      const isSelected = this.selectedArtifactId === art.id;

      const card = document.createElement('div');
      card.className = `bench-artifact-card${
        equippedOwner ? ' is-equipped' : ''
      }${isSelected ? ' is-selected' : ''}${!isPlacement ? ' is-disabled' : ''}`;
      card.dataset.artifactId = art.id;
      card.style.setProperty('--artifact-accent', art.color);

      const statusHtml = equippedOwner
        ? `<div class="artifact-equipped-row">
             <span class="artifact-owner-tag">Equipped: <strong>${equippedOwner.name}</strong></span>
             ${
               isPlacement
                 ? `<button type="button" class="btn-unequip-artifact" data-unequip-artifact="${art.id}" data-owner-unit="${equippedOwner.id}">Unequip ✕</button>`
                 : ''
             }
           </div>`
        : `<div class="artifact-available-tag">Available — Drag or click to equip</div>`;

      card.innerHTML = `
        <div class="artifact-card-top">
          <span class="artifact-icon-badge">${art.icon}</span>
          <div class="artifact-title-col">
            <span class="artifact-name">${art.name}</span>
            <span class="artifact-hook-tag">Hook: ${art.hook}</span>
          </div>
        </div>
        <div class="artifact-desc">${art.description}</div>
        ${statusHtml}
      `;

      const unequipBtn = card.querySelector<HTMLButtonElement>(
        '.btn-unequip-artifact'
      );
      if (unequipBtn && isPlacement && equippedOwner) {
        unequipBtn.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
        });
        unequipBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.cb.unequipArtifactFromUnit(art.id, equippedOwner.id);
          this.cb.onStatusToast?.(
            `Unequipped ${art.name} from ${equippedOwner.name}`,
            'info'
          );
          this.render();
        });
      }

      if (isPlacement) {
        card.addEventListener('pointerdown', (e: PointerEvent) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest('.btn-unequip-artifact')) {
            return;
          }
          e.preventDefault();
          this.startDrag({
            kind: 'artifact',
            artifact: art,
            equippedOnUnitId: equippedOwner ? equippedOwner.id : null,
            startX: e.clientX,
            startY: e.clientY,
            isDragging: false,
          });
        });
      }

      this.artifactBenchListEl.appendChild(card);
    }
  }

  private handleCanvasPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const hit = this.cb.raycastCanvas(e.clientX, e.clientY);
    const boardUnits = this.cb.getBoardUnits();

    // Find unit either directly hit or standing on the hit hex
    let hitUnit: UnitSnapshot | undefined;
    if (hit.unitId) {
      hitUnit = boardUnits.find((u) => u.id === hit.unitId && u.isAlive);
    }
    if (!hitUnit && hit.hex) {
      hitUnit = boardUnits.find(
        (u) =>
          u.isAlive && u.col === hit.hex!.col && u.row === hit.hex!.row
      );
    }

    if (this.cb.getPhase() === 'PLACEMENT' && hitUnit && hitUnit.teamId === 'player') {
      // If user is in click-to-equip artifact mode, let pointerup handle equipping unless they drag
      this.startDrag({
        kind: 'board-unit',
        unit: hitUnit,
        startX: e.clientX,
        startY: e.clientY,
        isDragging: false,
      });
      return;
    }

    // If clicking an enemy unit or empty hex during placement/combat
    if (hitUnit) {
      this.cb.onSelectUnit(hitUnit.id);
      return;
    }

    // Click-to-place fallback when a bench unit is selected and user clicks a valid Player Zone hex
    if (
      this.cb.getPhase() === 'PLACEMENT' &&
      this.selectedBenchInstanceId &&
      hit.hex
    ) {
      if (this.cb.isPlayerZoneHex(hit.hex.col, hit.hex.row)) {
        const ok = this.cb.deployBenchUnitToHex(
          this.selectedBenchInstanceId,
          hit.hex.col,
          hit.hex.row
        );
        if (ok) {
          this.selectedBenchInstanceId = null;
          this.cb.highlightHex(null, false);
          this.render();
        }
      } else {
        this.cb.onStatusToast?.(
          'Invalid hex: Deploy units on Player Zone hexes (rows 0–3).',
          'warn'
        );
      }
    }
  }

  private startDrag(payload: DragPayload): void {
    this.activeDrag = payload;
  }

  private ensureGhostElement(payload: DragPayload): HTMLDivElement {
    if (this.ghostEl) return this.ghostEl;

    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost-card';

    if (payload.kind === 'bench-unit') {
      const icon = ARCHETYPE_ICONS[payload.unitDef.archetype] || '⚔️';
      ghost.innerHTML = `
        <span class="ghost-icon">${icon}</span>
        <div class="ghost-info">
          <strong>${payload.unitDef.name}</strong>
          <span>Stack ×${payload.stackSize}</span>
        </div>
      `;
    } else if (payload.kind === 'board-unit') {
      const icon = ARCHETYPE_ICONS[payload.unit.archetype] || '⚔️';
      ghost.innerHTML = `
        <span class="ghost-icon">${icon}</span>
        <div class="ghost-info">
          <strong>${payload.unit.name}</strong>
          <span>Reposition Stack ×${payload.unit.currentStackSize}</span>
        </div>
      `;
    } else if (payload.kind === 'artifact') {
      ghost.innerHTML = `
        <span class="ghost-icon">${payload.artifact.icon}</span>
        <div class="ghost-info">
          <strong>${payload.artifact.name}</strong>
          <span>Drop on Allied Stack</span>
        </div>
      `;
    }

    document.body.appendChild(ghost);
    this.ghostEl = ghost;
    return ghost;
  }

  private handleGlobalPointerMove(e: PointerEvent): void {
    if (!this.activeDrag) {
      // Hover hex preview when click-to-place bench unit is active
      if (
        this.cb.getPhase() === 'PLACEMENT' &&
        this.selectedBenchInstanceId &&
        e.target === this.canvas
      ) {
        const hit = this.cb.raycastCanvas(e.clientX, e.clientY);
        if (hit.hex) {
          const valid = this.cb.isPlayerZoneHex(hit.hex.col, hit.hex.row);
          this.cb.highlightHex({ q: hit.hex.q, r: hit.hex.r }, valid);
        } else {
          this.cb.highlightHex(null, false);
        }
      }
      return;
    }

    const dx = e.clientX - this.activeDrag.startX;
    const dy = e.clientY - this.activeDrag.startY;
    if (!this.activeDrag.isDragging && Math.hypot(dx, dy) > 6) {
      this.activeDrag.isDragging = true;
    }

    if (!this.activeDrag.isDragging) return;

    const ghost = this.ensureGhostElement(this.activeDrag);
    ghost.style.transform = `translate3d(${e.clientX + 14}px, ${
      e.clientY + 14
    }px, 0)`;

    if (
      this.activeDrag.kind === 'bench-unit' ||
      this.activeDrag.kind === 'board-unit'
    ) {
      const hit = this.cb.raycastCanvas(e.clientX, e.clientY);
      if (hit.hex) {
        const valid = this.cb.isPlayerZoneHex(hit.hex.col, hit.hex.row);
        this.cb.highlightHex({ q: hit.hex.q, r: hit.hex.r }, valid);
      } else {
        this.cb.highlightHex(null, false);
      }
    } else if (this.activeDrag.kind === 'artifact') {
      const targetUnit = this.findDropTargetPlayerUnit(e.clientX, e.clientY);
      this.cb.onHighlightDropUnit(targetUnit ? targetUnit.id : null);
      if (targetUnit) {
        this.cb.highlightHex(targetUnit.hex, true);
      } else {
        this.cb.highlightHex(null, false);
      }
    }
  }

  private handleGlobalPointerUp(e: PointerEvent): void {
    if (!this.activeDrag) return;
    const drag = this.activeDrag;
    this.activeDrag = null;

    if (this.ghostEl) {
      this.ghostEl.remove();
      this.ghostEl = null;
    }
    this.cb.highlightHex(null, false);
    this.cb.onHighlightDropUnit(null);

    if (!drag.isDragging) {
      // Treat as a click interaction
      this.handleClickWithoutDrag(drag);
      return;
    }

    if (this.cb.getPhase() !== 'PLACEMENT') return;

    if (drag.kind === 'bench-unit') {
      const hit = this.cb.raycastCanvas(e.clientX, e.clientY);
      if (hit.hex && this.cb.isPlayerZoneHex(hit.hex.col, hit.hex.row)) {
        const ok = this.cb.deployBenchUnitToHex(
          drag.benchInstanceId,
          hit.hex.col,
          hit.hex.row
        );
        if (ok) {
          this.selectedBenchInstanceId = null;
          this.cb.onStatusToast?.(
            `Deployed ${drag.unitDef.name} (×${drag.stackSize}) to (${hit.hex.col}, ${hit.hex.row})`,
            'success'
          );
          this.render();
        }
      } else {
        this.cb.onStatusToast?.(
          'Drop onto a green Player Zone hex (rows 0–3) to deploy.',
          'warn'
        );
      }
      return;
    }

    if (drag.kind === 'board-unit') {
      // Check if dropped back onto the bottom roster dock to return unit to bench
      const els = document.elementsFromPoint(e.clientX, e.clientY);
      const droppedOnDock = els.some(
        (el) =>
          el.id === 'roster-bench-dock' || el.id === 'hero-roster-bench'
      );
      if (droppedOnDock) {
        const ok = this.cb.returnBoardUnitToBench(drag.unit.id);
        if (ok) {
          this.cb.onStatusToast?.(
            `Returned ${drag.unit.name} to the Hero Roster Bench.`,
            'info'
          );
          this.render();
        }
        return;
      }

      const hit = this.cb.raycastCanvas(e.clientX, e.clientY);
      if (hit.hex && this.cb.isPlayerZoneHex(hit.hex.col, hit.hex.row)) {
        const ok = this.cb.moveBoardUnitToHex(
          drag.unit.id,
          hit.hex.col,
          hit.hex.row
        );
        if (ok) {
          this.cb.onSelectUnit(drag.unit.id);
          this.render();
        }
      }
      return;
    }

    if (drag.kind === 'artifact') {
      const targetUnit = this.findDropTargetPlayerUnit(e.clientX, e.clientY);
      if (targetUnit) {
        // If it was equipped on another unit, unequip first
        if (
          drag.equippedOnUnitId &&
          drag.equippedOnUnitId !== targetUnit.id
        ) {
          this.cb.unequipArtifactFromUnit(
            drag.artifact.id,
            drag.equippedOnUnitId
          );
        }
        const ok = this.cb.equipArtifactOnUnit(drag.artifact.id, targetUnit.id);
        if (ok) {
          this.selectedArtifactId = null;
          this.cb.onSelectUnit(targetUnit.id);
          this.cb.onStatusToast?.(
            `Equipped ${drag.artifact.icon} ${drag.artifact.name} on ${targetUnit.name}!`,
            'success'
          );
          this.render();
        } else {
          this.cb.onStatusToast?.(
            `Could not equip ${drag.artifact.name} on ${targetUnit.name} (max 2 artifacts).`,
            'warn'
          );
        }
      }
    }
  }

  private handleClickWithoutDrag(drag: DragPayload): void {
    if (drag.kind === 'bench-unit') {
      this.selectedArtifactId = null;
      this.selectedBenchInstanceId =
        this.selectedBenchInstanceId === drag.benchInstanceId
          ? null
          : drag.benchInstanceId;
      this.render();
      return;
    }

    if (drag.kind === 'artifact') {
      this.selectedBenchInstanceId = null;
      this.selectedArtifactId =
        this.selectedArtifactId === drag.artifact.id ? null : drag.artifact.id;
      this.render();
      return;
    }

    if (drag.kind === 'board-unit') {
      if (
        this.cb.getPhase() === 'PLACEMENT' &&
        this.selectedArtifactId &&
        drag.unit.teamId === 'player'
      ) {
        const ok = this.cb.equipArtifactOnUnit(
          this.selectedArtifactId,
          drag.unit.id
        );
        if (ok) {
          this.cb.onStatusToast?.(
            `Equipped ${this.selectedArtifactId} on ${drag.unit.name}!`,
            'success'
          );
          this.selectedArtifactId = null;
          this.render();
        } else {
          this.cb.onStatusToast?.(
            `Cannot equip on ${drag.unit.name} (max 2 artifacts or already equipped).`,
            'warn'
          );
        }
      }
      this.cb.onSelectUnit(drag.unit.id);
    }
  }

  private findDropTargetPlayerUnit(
    clientX: number,
    clientY: number
  ): UnitSnapshot | null {
    const boardUnits = this.cb.getBoardUnits();

    // 1. Check if pointer is over a 2D floating unit badge
    const els = document.elementsFromPoint(clientX, clientY);
    for (const el of els) {
      const badgeEl = el.closest<HTMLElement>('.unit-world-badge');
      if (badgeEl && badgeEl.dataset.unitId) {
        const u = boardUnits.find(
          (unit) =>
            unit.id === badgeEl.dataset.unitId &&
            unit.isAlive &&
            unit.teamId === 'player'
        );
        if (u) return u;
      }
    }

    // 2. Check 3D canvas raycast (either direct unit mesh hit or hex hit where player unit stands)
    const hit = this.cb.raycastCanvas(clientX, clientY);
    if (hit.unitId) {
      const u = boardUnits.find(
        (unit) =>
          unit.id === hit.unitId && unit.isAlive && unit.teamId === 'player'
      );
      if (u) return u;
    }
    if (hit.hex) {
      const u = boardUnits.find(
        (unit) =>
          unit.isAlive &&
          unit.teamId === 'player' &&
          unit.col === hit.hex!.col &&
          unit.row === hit.hex!.row
      );
      if (u) return u;
    }

    return null;
  }

  public destroy(): void {
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('pointerdown', this.boundCanvasPointerDown);
    if (this.ghostEl) {
      this.ghostEl.remove();
      this.ghostEl = null;
    }
    this.rootEl.remove();
  }
}
