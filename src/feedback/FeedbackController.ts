import {
  FeedbackCategoryId,
  FeedbackContextPayload,
  FeedbackListResponse,
  FeedbackSubmissionRequest,
  FeedbackTicketRecord,
} from '../types/feedback';
import {
  FeedbackContextCollector,
  FeedbackLiveStateProviders,
} from './FeedbackContextCollector';

export interface FeedbackGameplayBridge {
  isLoopPaused: () => boolean;
  pauseLoop: () => void;
  resumeLoop: () => void;
  getSpeedMultiplier: () => 1 | 2;
  setSpeedMultiplier: (mult: 1 | 2) => void;
  getControlsEnabled: () => boolean;
  setControlsEnabled: (enabled: boolean) => void;
  renderSyncFrame: () => void;
  getCanvas: () => HTMLCanvasElement | null;
  onStatusToast?: (msg: string, tone?: 'info' | 'success' | 'warn') => void;
  onModalStateChanged?: (isOpen: boolean) => void;
}

interface FrozenGameplaySnapshot {
  wasLoopPaused: boolean;
  speedMultiplier: 1 | 2;
  wasControlsEnabled: boolean;
}

const OFFLINE_QUEUE_STORAGE_KEY = 'homm2_pending_feedback_queue_v1';
const AUTO_TRIGGER_PREF_KEY = 'homm2_feedback_auto_trigger_v1';

export class FeedbackController {
  private readonly collector: FeedbackContextCollector;
  private readonly stateProviders: FeedbackLiveStateProviders;
  private readonly bridge: FeedbackGameplayBridge;

  private modalOpen = false;
  private frozenSnapshot: FrozenGameplaySnapshot | null = null;
  private pendingContext: FeedbackContextPayload | null = null;
  private pendingScreenshotDataUrl: string | null = null;
  private autoTriggerEnabled = true;
  private latestListResponse: FeedbackListResponse | null = null;

  private readonly statusListeners = new Set<
    (summary: FeedbackListResponse | null) => void
  >();
  private openModalHandler:
    | ((
        context: FeedbackContextPayload,
        screenshotDataUrl: string | null
      ) => void)
    | null = null;
  private closeModalHandler: (() => void) | null = null;

  private boundKeyDown: ((e: KeyboardEvent) => void) | null = null;
  private pollTimerId: number | null = null;

  constructor(
    collector: FeedbackContextCollector,
    stateProviders: FeedbackLiveStateProviders,
    bridge: FeedbackGameplayBridge
  ) {
    this.collector = collector;
    this.stateProviders = stateProviders;
    this.bridge = bridge;

    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(AUTO_TRIGGER_PREF_KEY);
      if (saved === 'false') {
        this.autoTriggerEnabled = false;
      }
    }
  }

  public bindModalHandlers(
    onOpen: (
      context: FeedbackContextPayload,
      screenshotDataUrl: string | null
    ) => void,
    onClose: () => void
  ): void {
    this.openModalHandler = onOpen;
    this.closeModalHandler = onClose;
  }

  public onSummaryUpdated(
    listener: (summary: FeedbackListResponse | null) => void
  ): () => void {
    this.statusListeners.add(listener);
    listener(this.latestListResponse);
    return () => this.statusListeners.delete(listener);
  }

  public getLatestSummary(): FeedbackListResponse | null {
    return this.latestListResponse;
  }

  public isAutoTriggerEnabled(): boolean {
    return this.autoTriggerEnabled;
  }

  public setAutoTriggerEnabled(enabled: boolean): void {
    this.autoTriggerEnabled = enabled;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTO_TRIGGER_PREF_KEY, String(enabled));
    }
  }

  public isOpen(): boolean {
    return this.modalOpen;
  }

  public installHotkeysAndPolling(): void {
    if (typeof window === 'undefined' || this.boundKeyDown) return;

    // Capture-phase listener so `N` pauses cleanly before game hotkeys run
    this.boundKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (this.modalOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.closeFeedbackModal();
        }
        return;
      }

      if (this.isEditableElementFocused(e.target)) return;

      if (e.code === 'KeyN' || e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        e.stopPropagation();
        this.openFeedbackModal();
      }
    };

    window.addEventListener('keydown', this.boundKeyDown, true);

    void this.flushOfflineQueueAndRefresh();
    this.pollTimerId = window.setInterval(() => {
      void this.refreshTicketsSummary();
    }, 8000);
  }

  /**
   * Freezes gameplay, captures a clean pre-modal screenshot + full telemetry context,
   * and opens the HoMM2 Feedback Modal.
   */
  public openFeedbackModal(): void {
    if (this.modalOpen) return;

    // 1. Snapshot exact pre-feedback gameplay state BEFORE mutating anything
    const frozen: FrozenGameplaySnapshot = {
      wasLoopPaused: this.bridge.isLoopPaused(),
      speedMultiplier: this.bridge.getSpeedMultiplier(),
      wasControlsEnabled: this.bridge.getControlsEnabled(),
    };
    this.frozenSnapshot = frozen;

    // 2. Capture rich gameplay context (preserving `wasPausedBeforeFeedback` accurately!)
    const context = this.collector.collectContext({
      ...this.stateProviders,
      getWasLoopPaused: () => frozen.wasLoopPaused,
    });
    this.pendingContext = context;

    // 3. Render one synchronous clean WebGL frame & capture PNG BEFORE showing the modal DOM!
    this.pendingScreenshotDataUrl = this.captureCleanPreModalScreenshot(context);

    // 4. Freeze simulation & suspend 3D camera / raycast controls
    this.bridge.pauseLoop();
    this.bridge.setControlsEnabled(false);
    this.modalOpen = true;
    this.bridge.onModalStateChanged?.(true);

    this.openModalHandler?.(context, this.pendingScreenshotDataUrl);
  }

  /**
   * Closes the feedback modal and restores the exact prior gameplay state.
   */
  public closeFeedbackModal(): void {
    if (!this.modalOpen) return;

    this.modalOpen = false;
    this.closeModalHandler?.();

    const snap = this.frozenSnapshot;
    this.frozenSnapshot = null;
    this.pendingContext = null;
    this.pendingScreenshotDataUrl = null;

    if (snap) {
      this.bridge.setSpeedMultiplier(snap.speedMultiplier);
      this.bridge.setControlsEnabled(snap.wasControlsEnabled);
      if (!snap.wasLoopPaused) {
        this.bridge.resumeLoop();
      } else {
        this.bridge.pauseLoop();
      }
    } else {
      this.bridge.setControlsEnabled(true);
      this.bridge.resumeLoop();
    }

    this.bridge.onModalStateChanged?.(false);
  }

  public async submitFeedback(params: {
    categories: FeedbackCategoryId[];
    note: string;
    autoTrigger?: boolean;
  }): Promise<{
    saved: boolean;
    queuedOffline: boolean;
    ticket?: FeedbackTicketRecord;
    error?: string;
  }> {
    const trimmedNote = params.note.trim();
    if (params.categories.length === 0 && trimmedNote.length === 0) {
      return {
        saved: false,
        queuedOffline: false,
        error: 'Select at least one quick tag or write a brief note.',
      };
    }

    const context =
      this.pendingContext ?? this.collector.collectContext(this.stateProviders);
    const autoTrigger = params.autoTrigger ?? this.autoTriggerEnabled;
    this.setAutoTriggerEnabled(autoTrigger);

    const payload: FeedbackSubmissionRequest = {
      categories: [...params.categories],
      note: trimmedNote,
      autoTrigger,
      screenshotDataUrl: this.pendingScreenshotDataUrl,
      context,
    };

    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        ok: boolean;
        ticket: FeedbackTicketRecord;
      };
      this.closeFeedbackModal();
      void this.refreshTicketsSummary();
      this.bridge.onStatusToast?.(
        `📝 Feedback ${data.ticket.id} saved${
          autoTrigger ? ' — Agent triage queued!' : ' to feedback/.'
        }`,
        'success'
      );
      return { saved: true, queuedOffline: false, ticket: data.ticket };
    } catch {
      this.enqueueOfflineSubmission(payload);
      this.closeFeedbackModal();
      this.bridge.onStatusToast?.(
        '📝 Feedback queued locally (will sync when dev server API is reachable).',
        'warn'
      );
      return { saved: false, queuedOffline: true };
    }
  }

  public async triggerManualTriage(): Promise<boolean> {
    try {
      const res = await fetch('/api/feedback/trigger', { method: 'POST' });
      if (!res.ok) return false;
      await this.refreshTicketsSummary();
      this.bridge.onStatusToast?.(
        '⚡ Triggered Antigravity agent triage for open feedback!',
        'success'
      );
      return true;
    } catch {
      return false;
    }
  }

  public async refreshTicketsSummary(): Promise<FeedbackListResponse | null> {
    if (typeof fetch === 'undefined') return null;
    try {
      const res = await fetch('/api/feedback');
      if (!res.ok) return null;
      const summary = (await res.json()) as FeedbackListResponse;
      this.latestListResponse = summary;
      for (const listener of this.statusListeners) {
        listener(summary);
      }
      return summary;
    } catch {
      return null;
    }
  }

  private captureCleanPreModalScreenshot(
    ctx: FeedbackContextPayload
  ): string | null {
    const srcCanvas = this.bridge.getCanvas();
    if (!srcCanvas) return null;

    try {
      // Force synchronous WebGL draw so backbuffer is populated before readback
      this.bridge.renderSyncFrame();
      if (typeof document === 'undefined') return null;

      const srcW = srcCanvas.width || srcCanvas.clientWidth || 1280;
      const srcH = srcCanvas.height || srcCanvas.clientHeight || 720;
      if (srcW <= 0 || srcH <= 0) return null;

      const maxOutW = 1280;
      const scale = Math.min(1, maxOutW / srcW);
      const outW = Math.max(1, Math.round(srcW * scale));
      const barH = 28;
      const outH = Math.max(1, Math.round(srcH * scale)) + barH;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const g = outCanvas.getContext('2d');
      if (!g) return null;

      g.fillStyle = '#0b0f19';
      g.fillRect(0, 0, outW, outH);
      g.drawImage(srcCanvas, 0, 0, outW, outH - barH);

      // Stamp compact diagnostic footer below the clean game frame (never occluding gameplay!)
      g.fillStyle = '#111827';
      g.fillRect(0, outH - barH, outW, barH);
      g.strokeStyle = '#d4af37';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, outH - barH + 0.5);
      g.lineTo(outW, outH - barH + 0.5);
      g.stroke();

      const modeInfo =
        ctx.inGameTimestamp.gameMode === 'OVERWORLD'
          ? `OVERWORLD • ${ctx.overworldState.mapName} (${ctx.overworldState.cols}x${ctx.overworldState.rows}) • Hero (${ctx.overworldState.hero.col},${ctx.overworldState.hero.row}) • W${ctx.inGameTimestamp.week} D${ctx.inGameTimestamp.day} • ${ctx.overworldState.hero.gold}g`
          : `ARENA • ${ctx.arenaState?.encounterName ?? 'Sandbox'} • ${ctx.inGameTimestamp.combatPhase} T#${ctx.inGameTimestamp.combatTick}`;

      g.fillStyle = '#fde047';
      g.font = 'bold 12px Consolas, monospace';
      g.fillText(
        `${modeInfo} • ${ctx.performance.avgFps} FPS • v${ctx.gameVersion} (${ctx.gitCommit})`,
        10,
        outH - 9
      );

      return outCanvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  private enqueueOfflineSubmission(payload: FeedbackSubmissionRequest): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const existingRaw = localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
      const queue: FeedbackSubmissionRequest[] = existingRaw
        ? (JSON.parse(existingRaw) as FeedbackSubmissionRequest[])
        : [];
      // Strip screenshot if queue grows > 3 to avoid localStorage 5MB quota overflow
      const compactPayload =
        queue.length >= 3 ? { ...payload, screenshotDataUrl: null } : payload;
      queue.push(compactPayload);
      localStorage.setItem(
        OFFLINE_QUEUE_STORAGE_KEY,
        JSON.stringify(queue.slice(-10))
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  private async flushOfflineQueueAndRefresh(): Promise<void> {
    if (typeof localStorage !== 'undefined' && typeof fetch !== 'undefined') {
      try {
        const existingRaw = localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
        if (existingRaw) {
          const queue = JSON.parse(existingRaw) as FeedbackSubmissionRequest[];
          if (Array.isArray(queue) && queue.length > 0) {
            const remaining: FeedbackSubmissionRequest[] = [];
            for (const item of queue) {
              try {
                const res = await fetch('/api/feedback', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(item),
                });
                if (!res.ok) remaining.push(item);
              } catch {
                remaining.push(item);
              }
            }
            if (remaining.length === 0) {
              localStorage.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
            } else {
              localStorage.setItem(
                OFFLINE_QUEUE_STORAGE_KEY,
                JSON.stringify(remaining)
              );
            }
          }
        }
      } catch {
        // Ignore malformed queue
      }
    }
    await this.refreshTicketsSummary();
  }

  private isEditableElementFocused(target: EventTarget | null): boolean {
    const el = (target as HTMLElement | null) ??
      (typeof document !== 'undefined'
        ? (document.activeElement as HTMLElement | null)
        : null);
    if (!el) return false;
    const tag = el.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      el.isContentEditable
    );
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      if (this.boundKeyDown) {
        window.removeEventListener('keydown', this.boundKeyDown, true);
        this.boundKeyDown = null;
      }
      if (this.pollTimerId !== null) {
        window.clearInterval(this.pollTimerId);
        this.pollTimerId = null;
      }
    }
    this.statusListeners.clear();
  }
}
