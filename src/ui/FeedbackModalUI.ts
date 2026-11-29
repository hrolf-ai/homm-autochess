import { FeedbackController } from '../feedback/FeedbackController';
import {
  FEEDBACK_CATEGORY_OPTIONS,
  FeedbackCategoryId,
  FeedbackContextPayload,
  FeedbackListResponse,
} from '../types/feedback';

export class FeedbackModalUI {
  private readonly container: HTMLElement;
  private readonly controller: FeedbackController;

  private readonly pillBtn: HTMLButtonElement;
  private readonly backdropEl: HTMLDivElement;

  private selectedCategories = new Set<FeedbackCategoryId>();
  private noteValue = '';
  private showTrackerTray = false;
  private isSubmitting = false;
  private validationMsg: string | null = null;

  private activeContext: FeedbackContextPayload | null = null;
  private activeScreenshotUrl: string | null = null;

  private boundModalKeyDown: (e: KeyboardEvent) => void;
  private unsubSummary: (() => void) | null = null;

  constructor(container: HTMLElement, controller: FeedbackController) {
    this.container = container;
    this.controller = controller;

    // 1. Unobtrusive HUD Pill (always accessible via click or `N` in Overworld & Arena)
    this.pillBtn = document.createElement('button');
    this.pillBtn.type = 'button';
    this.pillBtn.id = 'btn-open-feedback';
    this.pillBtn.className = 'fb-hud-pill';
    this.pillBtn.title =
      'Pause & send playtest feedback with screenshot + telemetry (Shortcut: N)';
    this.pillBtn.addEventListener('click', () => {
      this.controller.openFeedbackModal();
    });
    this.container.appendChild(this.pillBtn);

    // 2. Modal Backdrop & Carved HoMM2 Stone Window
    this.backdropEl = document.createElement('div');
    this.backdropEl.id = 'feedback-modal-backdrop';
    this.backdropEl.className = 'fb-modal-backdrop is-hidden';
    this.backdropEl.addEventListener('mousedown', (e) => {
      if (e.target === this.backdropEl && !this.isSubmitting) {
        this.controller.closeFeedbackModal();
      }
    });
    this.container.appendChild(this.backdropEl);

    this.boundModalKeyDown = (e: KeyboardEvent) => {
      if (!this.controller.isOpen() || this.isSubmitting) return;

      // Ctrl+Enter (or Cmd+Enter) submits immediately from anywhere in the modal
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void this.handleSubmit();
        return;
      }

      const target = e.target as HTMLElement | null;
      const inTextarea =
        target &&
        (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT');

      if (!inTextarea) {
        // Quick number hotkeys 1..6 toggle feedback chips!
        const opt = FEEDBACK_CATEGORY_OPTIONS.find((o) => o.hotkey === e.key);
        if (opt) {
          e.preventDefault();
          this.toggleCategory(opt.id);
          return;
        }
        // Plain Enter when not typing a multi-line note submits if valid
        if (
          e.key === 'Enter' &&
          (this.selectedCategories.size > 0 || this.noteValue.trim().length > 0)
        ) {
          e.preventDefault();
          void this.handleSubmit();
        }
      }
    };
    window.addEventListener('keydown', this.boundModalKeyDown);

    this.controller.bindModalHandlers(
      (ctx, screenshotUrl) => this.onOpen(ctx, screenshotUrl),
      () => this.onClose()
    );

    this.unsubSummary = this.controller.onSummaryUpdated((summary) => {
      this.renderPill(summary);
      if (this.controller.isOpen() && this.showTrackerTray) {
        this.renderModal();
      }
    });
    this.renderPill(this.controller.getLatestSummary());
  }

  private renderPill(summary: FeedbackListResponse | null): void {
    const openCount = summary?.counts.open ?? 0;
    const inProgCount = summary?.counts.inProgress ?? 0;
    const resolvedCount = summary?.counts.resolved ?? 0;

    let statusBadgeHtml = '';
    if (inProgCount > 0) {
      statusBadgeHtml = `<span class="fb-pill-badge is-working" title="${inProgCount} feedback item(s) being worked on by Antigravity">⚙ ${inProgCount}</span>`;
    } else if (openCount > 0) {
      statusBadgeHtml = `<span class="fb-pill-badge is-open" title="${openCount} open feedback note(s)">${openCount}</span>`;
    } else if (resolvedCount > 0) {
      statusBadgeHtml = `<span class="fb-pill-badge is-resolved" title="${resolvedCount} resolved feedback note(s)">✓${resolvedCount}</span>`;
    }

    this.pillBtn.innerHTML = `
      <span class="fb-pill-icon">📝</span>
      <span class="fb-pill-label">Feedback</span>
      <kbd class="fb-pill-kbd">N</kbd>
      ${statusBadgeHtml}
    `;
  }

  private onOpen(
    ctx: FeedbackContextPayload,
    screenshotUrl: string | null
  ): void {
    this.activeContext = ctx;
    this.activeScreenshotUrl = screenshotUrl;
    this.selectedCategories.clear();
    this.noteValue = '';
    this.validationMsg = null;
    this.isSubmitting = false;

    this.backdropEl.classList.remove('is-hidden');
    this.renderModal();
  }

  private onClose(): void {
    this.backdropEl.classList.add('is-hidden');
    this.activeContext = null;
    this.activeScreenshotUrl = null;
  }

  private toggleCategory(id: FeedbackCategoryId): void {
    if (this.selectedCategories.has(id)) {
      this.selectedCategories.delete(id);
    } else {
      this.selectedCategories.add(id);
    }
    this.validationMsg = null;
    this.syncTextareaBeforeReRender();
    this.renderModal();
  }

  private syncTextareaBeforeReRender(): void {
    const ta = this.backdropEl.querySelector<HTMLTextAreaElement>(
      '#fb-note-textarea'
    );
    if (ta) {
      this.noteValue = ta.value;
    }
  }

  private async handleSubmit(): Promise<void> {
    if (this.isSubmitting) return;
    this.syncTextareaBeforeReRender();

    if (
      this.selectedCategories.size === 0 &&
      this.noteValue.trim().length === 0
    ) {
      this.validationMsg =
        'Pick one or more quick options (1–6) or write a short note first.';
      this.renderModal();
      return;
    }

    this.isSubmitting = true;
    this.renderModal();

    const res = await this.controller.submitFeedback({
      categories: Array.from(this.selectedCategories),
      note: this.noteValue,
      autoTrigger: this.controller.isAutoTriggerEnabled(),
    });

    this.isSubmitting = false;
    if (!res.saved && !res.queuedOffline && res.error) {
      this.validationMsg = res.error;
      this.renderModal();
    }
  }

  private renderModal(): void {
    const ctx = this.activeContext;
    if (!ctx) return;

    const summary = this.controller.getLatestSummary();
    const openCount = summary?.counts.open ?? 0;
    const inProgCount = summary?.counts.inProgress ?? 0;
    const resolvedCount = summary?.counts.resolved ?? 0;
    const totalTickets = openCount + inProgCount + resolvedCount;
    const autoTrigger = this.controller.isAutoTriggerEnabled();

    const modeBadge =
      ctx.inGameTimestamp.gameMode === 'OVERWORLD'
        ? `🗺️ Overworld • ${this.escapeHtml(ctx.overworldState.mapName)} (${ctx.overworldState.cols}×${ctx.overworldState.rows})`
        : `⚔️ Arena • ${this.escapeHtml(ctx.arenaState?.encounterName ?? 'Sandbox')} (${ctx.inGameTimestamp.combatPhase} T#${ctx.inGameTimestamp.combatTick})`;

    const posBadge =
      ctx.inGameTimestamp.gameMode === 'OVERWORLD'
        ? `Hero (${ctx.overworldState.hero.col}, ${ctx.overworldState.hero.row}) • Lv.${ctx.overworldState.hero.level} • W${ctx.inGameTimestamp.week} D${ctx.inGameTimestamp.day}`
        : `Allies: ${ctx.arenaState?.playerUnits.filter((u) => u.isAlive).length ?? 0} stacks • Enemies: ${ctx.arenaState?.enemyUnits.filter((u) => u.isAlive).length ?? 0} stacks`;

    const chipsHtml = FEEDBACK_CATEGORY_OPTIONS.map((opt) => {
      const isSelected = this.selectedCategories.has(opt.id);
      return `
        <button
          type="button"
          class="fb-tag-chip ${isSelected ? 'is-selected' : ''}"
          data-fb-cat="${opt.id}"
        >
          <kbd class="fb-chip-key">${opt.hotkey}</kbd>
          <span class="fb-chip-icon">${opt.icon}</span>
          <span class="fb-chip-label">${this.escapeHtml(opt.label)}</span>
        </button>
      `;
    }).join('');

    const screenshotHtml = this.activeScreenshotUrl
      ? `<img src="${this.activeScreenshotUrl}" alt="Pre-modal gameplay capture" class="fb-screenshot-thumb" />`
      : `<div class="fb-screenshot-placeholder">Frame Attached</div>`;

    const trackerRowsHtml =
      summary && summary.tickets.length > 0
        ? summary.tickets
            .slice(0, 10)
            .map((t) => {
              const statusCls =
                t.status === 'resolved'
                  ? 'st-resolved'
                  : t.status === 'in_progress'
                  ? 'st-progress'
                  : 'st-open';
              const statusText =
                t.status === 'resolved'
                  ? '✓ Resolved'
                  : t.status === 'in_progress'
                  ? '⚙ Fixing'
                  : '● Open';
              return `
                <div class="fb-ticket-row">
                  <div class="fb-ticket-top">
                    <span class="fb-ticket-id">${this.escapeHtml(t.id)}</span>
                    <span class="fb-ticket-status ${statusCls}">${statusText}</span>
                    <span class="fb-ticket-cats">${t.categories
                      .map((c) => this.escapeHtml(c.replace(/_/g, ' ')))
                      .join(', ')}</span>
                  </div>
                  ${
                    t.note
                      ? `<div class="fb-ticket-note">"${this.escapeHtml(t.note)}"</div>`
                      : ''
                  }
                  ${
                    t.resolutionSummary
                      ? `<div class="fb-ticket-resolution"><strong>Fix:</strong> ${this.escapeHtml(
                          t.resolutionSummary
                        )}</div>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')
        : `<div class="fb-ticket-empty">No feedback notes recorded yet. Submissions are saved to <code>feedback/tickets/</code> &amp; <code>feedback/INDEX.md</code>.</div>`;

    this.backdropEl.innerHTML = `
      <section class="fb-modal-card" role="dialog" aria-modal="true" aria-labelledby="fb-modal-title">
        <header class="fb-modal-header">
          <div class="fb-title-wrap">
            <span class="fb-pause-badge">⏸ PAUSED</span>
            <div>
              <h3 id="fb-modal-title" class="fb-modal-title">Royal Scribe — Quick Playtest Feedback</h3>
              <p class="fb-modal-subtitle">Press <strong>1–6</strong> for quick tags, add an optional note, and press <strong>Ctrl+Enter</strong> to send &amp; resume.</p>
            </div>
          </div>
          <button type="button" id="btn-fb-close" class="fb-close-btn" title="Cancel & Resume Gameplay (Esc)">✕ Esc</button>
        </header>

        <div class="fb-modal-body">
          <div class="fb-section-label">Quick Feedback Tags <span class="fb-muted">(select one or more)</span></div>
          <div class="fb-chips-grid">
            ${chipsHtml}
          </div>

          <div class="fb-note-and-preview">
            <div class="fb-note-col">
              <label for="fb-note-textarea" class="fb-section-label">Optional Written Note</label>
              <textarea
                id="fb-note-textarea"
                class="fb-textarea"
                rows="3"
                placeholder="Optional: what broke, felt confusing, or needs tuning? (Ctrl+Enter to submit)"
              >${this.escapeHtml(this.noteValue)}</textarea>
            </div>

            <div class="fb-preview-col" title="Captured cleanly before this window opened">
              <div class="fb-section-label">Auto-Captured Snapshot</div>
              <div class="fb-thumb-frame">
                ${screenshotHtml}
              </div>
            </div>
          </div>

          <div class="fb-context-strip">
            <span>${modeBadge}</span>
            <span>•</span>
            <span>${posBadge}</span>
            <span>•</span>
            <span>⚡ ${ctx.performance.avgFps} FPS</span>
            <span>•</span>
            <span>${
              ctx.recentErrors.length > 0
                ? `⚠️ ${ctx.recentErrors.length} recent console err/warn`
                : '✓ 0 errors'
            }</span>
            <span>•</span>
            <span>v${this.escapeHtml(ctx.gameVersion)} (${this.escapeHtml(ctx.gitCommit)})</span>
          </div>

          ${
            this.validationMsg
              ? `<div class="fb-validation-banner">⚠️ ${this.escapeHtml(this.validationMsg)}</div>`
              : ''
          }

          ${
            this.showTrackerTray
              ? `
                <div class="fb-tracker-tray">
                  <div class="fb-tracker-header">
                    <span>📋 Persistent Feedback Log (${openCount} open • ${inProgCount} in-progress • ${resolvedCount} resolved)</span>
                    ${
                      openCount > 0
                        ? `<button type="button" id="btn-fb-run-triage" class="fb-mini-action-btn">⚡ Trigger Agent Triage Now</button>`
                        : ''
                    }
                  </div>
                  <div class="fb-tracker-list">
                    ${trackerRowsHtml}
                  </div>
                </div>
              `
              : ''
          }
        </div>

        <footer class="fb-modal-footer">
          <div class="fb-footer-left">
            <label class="fb-autotrigger-toggle" title="Automatically wake Antigravity via agentapi (15s batch window) to triage & resolve open notes">
              <input type="checkbox" id="chk-fb-autotrigger" ${
                autoTrigger ? 'checked' : ''
              } />
              <span>⚡ Auto-Act via Subagents</span>
            </label>

            <button type="button" id="btn-fb-toggle-tray" class="fb-tray-toggle-btn">
              📋 Notes (${totalTickets}) ${this.showTrackerTray ? '▴' : '▾'}
            </button>
          </div>

          <div class="fb-footer-actions">
            <button type="button" id="btn-fb-cancel" class="hud-btn hud-btn-secondary">
              Resume Game (Esc)
            </button>
            <button
              type="button"
              id="btn-fb-submit"
              class="hud-btn hud-btn-primary fb-submit-btn"
              ${this.isSubmitting ? 'disabled' : ''}
            >
              ${this.isSubmitting ? 'Saving...' : '📨 Submit & Resume'}
            </button>
          </div>
        </footer>
      </section>
    `;

    this.backdropEl
      .querySelectorAll<HTMLButtonElement>('[data-fb-cat]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const cat = btn.dataset.fbCat as FeedbackCategoryId;
          this.toggleCategory(cat);
        });
      });

    const ta = this.backdropEl.querySelector<HTMLTextAreaElement>(
      '#fb-note-textarea'
    );
    ta?.addEventListener('input', () => {
      this.noteValue = ta.value;
      if (this.validationMsg && this.noteValue.trim().length > 0) {
        this.validationMsg = null;
      }
    });

    this.backdropEl
      .querySelector<HTMLButtonElement>('#btn-fb-close')
      ?.addEventListener('click', () => this.controller.closeFeedbackModal());
    this.backdropEl
      .querySelector<HTMLButtonElement>('#btn-fb-cancel')
      ?.addEventListener('click', () => this.controller.closeFeedbackModal());
    this.backdropEl
      .querySelector<HTMLButtonElement>('#btn-fb-submit')
      ?.addEventListener('click', () => {
        void this.handleSubmit();
      });

    const autoChk = this.backdropEl.querySelector<HTMLInputElement>(
      '#chk-fb-autotrigger'
    );
    autoChk?.addEventListener('change', () => {
      this.controller.setAutoTriggerEnabled(Boolean(autoChk.checked));
    });

    this.backdropEl
      .querySelector<HTMLButtonElement>('#btn-fb-toggle-tray')
      ?.addEventListener('click', () => {
        this.syncTextareaBeforeReRender();
        this.showTrackerTray = !this.showTrackerTray;
        void this.controller.refreshTicketsSummary();
        this.renderModal();
      });

    this.backdropEl
      .querySelector<HTMLButtonElement>('#btn-fb-run-triage')
      ?.addEventListener('click', () => {
        void this.controller.triggerManualTriage();
      });
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.boundModalKeyDown);
    this.unsubSummary?.();
    this.pillBtn.remove();
    this.backdropEl.remove();
  }
}
