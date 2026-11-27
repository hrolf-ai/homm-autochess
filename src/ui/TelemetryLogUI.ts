import { EventBus } from '../core/EventBus';
import { GameEventMap } from '../types/contracts';

export type TelemetryCategory =
  | 'system'
  | 'move'
  | 'attack'
  | 'ability'
  | 'artifact'
  | 'casualty'
  | 'ai';

export type TelemetryFilter =
  | 'all'
  | 'ai_moves'
  | 'abilities_artifacts'
  | 'casualties';

interface TelemetryEntry {
  id: number;
  tick: number;
  category: TelemetryCategory;
  badgeText: string;
  html: string;
}

export class TelemetryLogUI {
  private container: HTMLElement;
  private eventBus: EventBus;

  private rootEl!: HTMLElement;
  private listEl!: HTMLDivElement;
  private countBadgeEl!: HTMLSpanElement;
  private filterBtns: Map<TelemetryFilter, HTMLButtonElement> = new Map();

  private entries: TelemetryEntry[] = [];
  private nextEntryId = 1;
  private activeFilter: TelemetryFilter = 'all';
  private isCollapsed = false;
  private unsubscribers: Array<() => void> = [];

  constructor(container: HTMLElement, eventBus: EventBus) {
    this.container = container;
    this.eventBus = eventBus;

    this.buildDOM();
    this.bindEvents();
    this.addEntry(
      0,
      'system',
      'READY',
      'Tactical Telemetry initialized. Deploy stacks and press <strong>Start Combat</strong>.'
    );
  }

  private buildDOM(): void {
    this.rootEl = document.createElement('aside');
    this.rootEl.id = 'telemetry-log';
    this.rootEl.className = 'telemetry-log-panel';

    const header = document.createElement('div');
    header.className = 'telemetry-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'telemetry-title-wrap';
    titleWrap.innerHTML = `
      <span class="telemetry-dot"></span>
      <h3 class="telemetry-title">Live Combat Telemetry</h3>
    `;

    this.countBadgeEl = document.createElement('span');
    this.countBadgeEl.className = 'telemetry-count-badge';
    this.countBadgeEl.textContent = '0';
    titleWrap.appendChild(this.countBadgeEl);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'telemetry-header-actions';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'btn-clear-telemetry';
    clearBtn.className = 'telemetry-action-btn';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => this.clear());

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.id = 'btn-toggle-telemetry';
    collapseBtn.className = 'telemetry-action-btn';
    collapseBtn.textContent = '▾';
    collapseBtn.title = 'Collapse / Expand Telemetry Panel';
    collapseBtn.addEventListener('click', () => {
      this.isCollapsed = !this.isCollapsed;
      this.rootEl.classList.toggle('is-collapsed', this.isCollapsed);
      collapseBtn.textContent = this.isCollapsed ? '◂' : '▾';
    });

    actionsWrap.appendChild(clearBtn);
    actionsWrap.appendChild(collapseBtn);

    header.appendChild(titleWrap);
    header.appendChild(actionsWrap);

    // Filter pill bar
    const filterBar = document.createElement('div');
    filterBar.className = 'telemetry-filter-bar';

    const filters: Array<{ id: TelemetryFilter; label: string }> = [
      { id: 'all', label: 'All' },
      { id: 'ai_moves', label: 'AI & Moves' },
      { id: 'abilities_artifacts', label: 'Abilities & Artifacts' },
      { id: 'casualties', label: 'Casualties' },
    ];

    for (const f of filters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `telemetry-filter-pill${
        f.id === this.activeFilter ? ' is-active' : ''
      }`;
      btn.dataset.filter = f.id;
      btn.textContent = f.label;
      btn.addEventListener('click', () => this.setFilter(f.id));
      this.filterBtns.set(f.id, btn);
      filterBar.appendChild(btn);
    }

    this.listEl = document.createElement('div');
    this.listEl.className = 'telemetry-entries-list';

    this.rootEl.appendChild(header);
    this.rootEl.appendChild(filterBar);
    this.rootEl.appendChild(this.listEl);

    this.container.appendChild(this.rootEl);
  }

  private setFilter(filter: TelemetryFilter): void {
    this.activeFilter = filter;
    for (const [id, btn] of this.filterBtns.entries()) {
      btn.classList.toggle('is-active', id === filter);
    }
    this.renderEntries();
  }

  public clear(): void {
    this.entries = [];
    this.listEl.innerHTML = '';
    this.countBadgeEl.textContent = '0';
  }

  private matchesFilter(
    category: TelemetryCategory,
    filter: TelemetryFilter
  ): boolean {
    if (filter === 'all') return true;
    if (filter === 'ai_moves') {
      return (
        category === 'ai' ||
        category === 'move' ||
        category === 'attack' ||
        category === 'system'
      );
    }
    if (filter === 'abilities_artifacts') {
      return (
        category === 'ability' ||
        category === 'artifact' ||
        category === 'system'
      );
    }
    if (filter === 'casualties') {
      return category === 'casualty' || category === 'system';
    }
    return true;
  }

  private formatTick(tick: number): string {
    return `[T${String(tick).padStart(2, '0')}]`;
  }

  private addEntry(
    tick: number,
    category: TelemetryCategory,
    badgeText: string,
    html: string
  ): void {
    const entry: TelemetryEntry = {
      id: this.nextEntryId++,
      tick,
      category,
      badgeText,
      html,
    };
    this.entries.push(entry);
    if (this.entries.length > 250) {
      this.entries.shift();
    }
    this.countBadgeEl.textContent = String(this.entries.length);

    if (this.matchesFilter(entry.category, this.activeFilter)) {
      const row = this.createRowElement(entry);
      this.listEl.appendChild(row);
      this.listEl.scrollTop = this.listEl.scrollHeight;
    }
  }

  private createRowElement(entry: TelemetryEntry): HTMLDivElement {
    const row = document.createElement('div');
    row.className = `telemetry-row cat-${entry.category}`;
    row.innerHTML = `
      <span class="telemetry-tick">${this.formatTick(entry.tick)}</span>
      <span class="telemetry-cat-badge cat-badge-${entry.category}">${entry.badgeText}</span>
      <span class="telemetry-msg">${entry.html}</span>
    `;
    return row;
  }

  private renderEntries(): void {
    this.listEl.innerHTML = '';
    const fragment = document.createDocumentFragment();
    for (const entry of this.entries) {
      if (this.matchesFilter(entry.category, this.activeFilter)) {
        fragment.appendChild(this.createRowElement(entry));
      }
    }
    this.listEl.appendChild(fragment);
    this.listEl.scrollTop = this.listEl.scrollHeight;
  }

  private bindEvents(): void {
    const sub = <K extends keyof GameEventMap>(
      event: K,
      handler: (payload: GameEventMap[K]) => void
    ) => {
      this.unsubscribers.push(this.eventBus.on(event, handler));
    };

    sub('PHASE_CHANGED', ({ phase, tick }) => {
      if (phase === 'COMBAT') {
        this.addEntry(
          tick,
          'system',
          'PHASE',
          '⚔️ <strong>Combat Engaged!</strong> Deterministic 250ms tick simulation started.'
        );
      } else if (phase === 'PLACEMENT') {
        this.addEntry(
          tick,
          'system',
          'PHASE',
          '🔄 <strong>Placement Phase</strong> restored. Ready to deploy stacks & artifacts.'
        );
      }
    });

    sub('AI_DECISION_LOG', ({ tick, unitName, archetype, message }) => {
      this.addEntry(
        tick,
        'ai',
        `AI:${archetype.toUpperCase()}`,
        `<strong>${unitName}</strong> — ${message}`
      );
    });

    sub('UNIT_MOVED', ({ tick, unitName, teamId, fromHex, toHex, reason }) => {
      const teamClass = teamId === 'player' ? 'team-text-player' : 'team-text-enemy';
      this.addEntry(
        tick,
        'move',
        `MOVE:${reason.toUpperCase()}`,
        `<strong class="${teamClass}">${unitName}</strong> moved (${fromHex.q},${fromHex.r}) → (${toHex.q},${toHex.r})`
      );
    });

    sub(
      'UNIT_ATTACKED',
      ({ tick, attackerName, attackerTeam, targetName, distance, rawDamage }) => {
        const teamClass =
          attackerTeam === 'player' ? 'team-text-player' : 'team-text-enemy';
        const mode = distance > 1 ? `Ranged (${distance} hex)` : 'Melee';
        this.addEntry(
          tick,
          'attack',
          'ATTACK',
          `<strong class="${teamClass}">${attackerName}</strong> struck <strong>${targetName}</strong> [${mode}] for <strong>${Math.round(
            rawDamage
          )}</strong> raw dmg`
        );
      }
    );

    sub(
      'ABILITY_CAST',
      ({ tick, casterName, casterTeam, abilityName, targetName, description }) => {
        const teamClass =
          casterTeam === 'player' ? 'team-text-player' : 'team-text-enemy';
        this.addEntry(
          tick,
          'ability',
          'ABILITY',
          `✨ <strong class="${teamClass}">${casterName}</strong> cast <strong>${abilityName}</strong> on <strong>${targetName}</strong> (${description})`
        );
      }
    );

    sub(
      'ARTIFACT_TRIGGERED',
      ({ tick, ownerName, artifactName, hook, targetName, description }) => {
        this.addEntry(
          tick,
          'artifact',
          `RELIC:${hook}`,
          `🏺 <strong>${ownerName}</strong>'s <strong>${artifactName}</strong> triggered on <strong>${targetName}</strong>: ${description}`
        );
      }
    );

    sub(
      'DAMAGE_DEALT',
      ({
        tick,
        sourceName,
        targetName,
        damage,
        barrierAbsorbed,
        damageType,
        remainingPoolHP,
      }) => {
        if (damageType === 'burn' || damageType === 'thorns') {
          this.addEntry(
            tick,
            'artifact',
            damageType.toUpperCase(),
            `🔥 <strong>${targetName}</strong> took <strong>${Math.round(
              damage
            )}</strong> ${damageType} dmg from <strong>${sourceName}</strong> (Pool HP: ${Math.ceil(
              remainingPoolHP
            )})`
          );
        } else if (barrierAbsorbed > 0) {
          this.addEntry(
            tick,
            'ability',
            'BARRIER',
            `🛡️ <strong>${targetName}</strong>'s barrier absorbed <strong>${Math.round(
              barrierAbsorbed
            )}</strong> dmg`
          );
        }
      }
    );

    sub(
      'UNIT_HEALED',
      ({ tick, sourceName, targetName, healAmount, newPoolHP, newStackSize, reason }) => {
        const icon = reason === 'lifesteal' ? '🩸' : '💚';
        this.addEntry(
          tick,
          reason === 'lifesteal' ? 'artifact' : 'ability',
          reason === 'lifesteal' ? 'LIFESTEAL' : 'HEAL',
          `${icon} <strong>${sourceName}</strong> restored <strong>+${Math.round(
            healAmount
          )} HP</strong> to <strong>${targetName}</strong> (Pool: ${Math.ceil(
            newPoolHP
          )} HP, Stack ×${newStackSize})`
        );
      }
    );

    sub(
      'STACK_COUNT_CHANGED',
      ({ tick, unitName, teamId, previousStackSize, newStackSize, delta }) => {
        const teamClass =
          teamId === 'player' ? 'team-text-player' : 'team-text-enemy';
        if (delta < 0) {
          this.addEntry(
            tick,
            'casualty',
            'CASUALTY',
            `💀 <strong class="${teamClass}">${unitName}</strong> lost <strong>${Math.abs(
              delta
            )}</strong> units (Stack: ${previousStackSize} → <strong>${newStackSize}</strong>)`
          );
        } else if (delta > 0) {
          this.addEntry(
            tick,
            'casualty',
            'REVIVED',
            `✨ <strong class="${teamClass}">${unitName}</strong> revived <strong>+${delta}</strong> units (Stack: ${previousStackSize} → <strong>${newStackSize}</strong>)`
          );
        }
      }
    );

    sub('UNIT_DIED', ({ tick, unitName, teamId, killerName }) => {
      const teamClass =
        teamId === 'player' ? 'team-text-player' : 'team-text-enemy';
      this.addEntry(
        tick,
        'casualty',
        'WIPED OUT',
        `☠️ <strong class="${teamClass}">${unitName}</strong> stack was completely eliminated by <strong>${killerName}</strong>!`
      );
    });

    sub('COMBAT_ENDED', ({ tick, winner, survivingUnits }) => {
      const label =
        winner === 'player'
          ? '🏆 VICTORY! Player Army Triumphs!'
          : winner === 'enemy'
          ? '💀 DEFEAT! Enemy Forces Prevailed.'
          : '⚖️ DRAW!';
      this.addEntry(
        tick,
        'system',
        'OUTCOME',
        `<strong>${label}</strong> (${survivingUnits.length} surviving stack${
          survivingUnits.length === 1 ? '' : 's'
        })`
      );
    });
  }

  public destroy(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    this.rootEl.remove();
  }
}
