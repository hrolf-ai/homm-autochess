import { EventBus } from '../core/EventBus';
import {
  CameraViewportNormalized,
  CombatPhase,
  GameEventMap,
  GameMode,
  OverworldSnapshot,
  UnitSnapshot,
} from '../types/contracts';
import {
  FeedbackArenaStateSummary,
  FeedbackContextPayload,
  FeedbackErrorEntry,
  FeedbackEventTraceEntry,
  FeedbackOverworldStateSummary,
  FeedbackPerformanceMetrics,
} from '../types/feedback';

declare const __APP_VERSION__: string | undefined;
declare const __GIT_COMMIT__: string | undefined;

export interface FeedbackLiveStateProviders {
  getGameMode: () => GameMode;
  getActiveSubModal: () => 'town' | 'map_editor' | 'none';
  getOverworldSnapshot: () => OverworldSnapshot;
  getCameraViewport: () => CameraViewportNormalized | null;
  getCombatPhase: () => CombatPhase;
  getCombatTick: () => number;
  getCombatUnits: () => UnitSnapshot[];
  getSelectedUnitId: () => string | null;
  getSpeedMultiplier: () => 1 | 2;
  getWasLoopPaused: () => boolean;
  getRenderStats?: () => {
    calls: number;
    triangles: number;
    textures: number;
  } | null;
}

const MAX_RECENT_ERRORS = 25;
const MAX_RECENT_EVENTS = 20;
const MAX_FRAME_SAMPLES = 90;

export class FeedbackContextCollector {
  private readonly sessionStartMs: number;
  private readonly recentErrors: FeedbackErrorEntry[] = [];
  private readonly recentEvents: FeedbackEventTraceEntry[] = [];
  private readonly frameDeltaMsRing: number[] = [];
  private readonly unsubscribers: Array<() => void> = [];

  private origConsoleError: ((...args: unknown[]) => void) | null = null;
  private origConsoleWarn: ((...args: unknown[]) => void) | null = null;
  private boundOnWindowError: ((ev: ErrorEvent) => void) | null = null;
  private boundOnUnhandledRejection: ((ev: PromiseRejectionEvent) => void) | null =
    null;

  constructor(eventBus?: EventBus) {
    this.sessionStartMs = Date.now();
    if (eventBus) {
      this.attachEventBus(eventBus);
    }
  }

  public installGlobalErrorHooks(): void {
    if (typeof window === 'undefined' || this.boundOnWindowError) return;

    this.boundOnWindowError = (ev: ErrorEvent) => {
      this.pushError(
        'window_error',
        ev.message || String(ev.error ?? 'Unknown window error'),
        ev.error instanceof Error ? ev.error.stack : undefined
      );
    };
    this.boundOnUnhandledRejection = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason;
      this.pushError(
        'unhandled_rejection',
        reason instanceof Error ? reason.message : String(reason),
        reason instanceof Error ? reason.stack : undefined
      );
    };

    window.addEventListener('error', this.boundOnWindowError);
    window.addEventListener(
      'unhandledrejection',
      this.boundOnUnhandledRejection
    );

    this.origConsoleError = console.error.bind(console);
    this.origConsoleWarn = console.warn.bind(console);

    console.error = (...args: unknown[]) => {
      this.pushError('console_error', this.formatConsoleArgs(args));
      this.origConsoleError?.(...args);
    };
    console.warn = (...args: unknown[]) => {
      this.pushError('console_warn', this.formatConsoleArgs(args));
      this.origConsoleWarn?.(...args);
    };
  }

  public uninstallGlobalErrorHooks(): void {
    if (typeof window !== 'undefined') {
      if (this.boundOnWindowError) {
        window.removeEventListener('error', this.boundOnWindowError);
        this.boundOnWindowError = null;
      }
      if (this.boundOnUnhandledRejection) {
        window.removeEventListener(
          'unhandledrejection',
          this.boundOnUnhandledRejection
        );
        this.boundOnUnhandledRejection = null;
      }
    }
    if (this.origConsoleError) {
      console.error = this.origConsoleError;
      this.origConsoleError = null;
    }
    if (this.origConsoleWarn) {
      console.warn = this.origConsoleWarn;
      this.origConsoleWarn = null;
    }
  }

  public pushError(
    kind: FeedbackErrorEntry['kind'],
    message: string,
    stack?: string
  ): void {
    this.recentErrors.push({
      timestampIso: new Date().toISOString(),
      kind,
      message: message.slice(0, 600),
      stack: stack ? stack.slice(0, 1200) : undefined,
    });
    if (this.recentErrors.length > MAX_RECENT_ERRORS) {
      this.recentErrors.shift();
    }
  }

  public recordFrame(dtSec: number): void {
    if (!(dtSec > 0) || dtSec > 2) return;
    this.frameDeltaMsRing.push(dtSec * 1000);
    if (this.frameDeltaMsRing.length > MAX_FRAME_SAMPLES) {
      this.frameDeltaMsRing.shift();
    }
  }

  private attachEventBus(eventBus: EventBus): void {
    const trace = <K extends keyof GameEventMap>(
      event: K,
      formatter: (payload: GameEventMap[K]) => string
    ) => {
      const unsub = eventBus.on(event, (payload) => {
        this.recentEvents.push({
          timestampIso: new Date().toISOString(),
          event: String(event),
          summary: formatter(payload).slice(0, 220),
        });
        if (this.recentEvents.length > MAX_RECENT_EVENTS) {
          this.recentEvents.shift();
        }
      });
      this.unsubscribers.push(unsub);
    };

    trace('GAME_MODE_CHANGED', (p) => `mode=${p.mode} enc=${p.activeEncounterId ?? 'none'}`);
    trace(
      'HERO_MOVED_OVERWORLD',
      (p) => `steps=${p.path.length} remainingMP=${p.remainingMP}`
    );
    trace('OVERWORLD_POI_VISITED', (p) => `${p.poi.id} (${p.poi.type}): ${p.message}`);
    trace('OVERWORLD_DAY_ADVANCED', (p) => `W${p.week} D${p.day} +${p.goldIncome}g`);
    trace('OVERWORLD_ENCOUNTER_TRIGGERED', (p) => `encounter=${p.poi.id} (${p.poi.name})`);
    trace('PHASE_CHANGED', (p) => `phase=${p.phase} tick=${p.tick}`);
    trace('ABILITY_CAST', (p) => `[T${p.tick}] ${p.casterName} -> ${p.abilityName}`);
    trace('ARTIFACT_TRIGGERED', (p) => `[T${p.tick}] ${p.ownerName} [${p.artifactName}]`);
    trace('UNIT_DIED', (p) => `[T${p.tick}] ${p.unitName} (${p.teamId}) slain by ${p.killerName}`);
    trace('COMBAT_ENDED', (p) => `[T${p.tick}] winner=${p.winner} survivors=${p.survivingUnits.length}`);
  }

  public getPerformanceMetrics(
    renderStats?: { calls: number; triangles: number; textures: number } | null
  ): FeedbackPerformanceMetrics {
    if (this.frameDeltaMsRing.length === 0) {
      return {
        avgFps: 60,
        minFps: 60,
        p95FrameMs: 16.7,
        drawCalls: renderStats?.calls,
        triangles: renderStats?.triangles,
        textures: renderStats?.textures,
      };
    }

    const sorted = [...this.frameDeltaMsRing].sort((a, b) => a - b);
    const meanMs =
      sorted.reduce((acc, v) => acc + v, 0) / Math.max(1, sorted.length);
    const maxMs = sorted[sorted.length - 1];
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    const p95Ms = sorted[p95Idx];

    return {
      avgFps: Math.round((1000 / Math.max(1, meanMs)) * 10) / 10,
      minFps: Math.round((1000 / Math.max(1, maxMs)) * 10) / 10,
      p95FrameMs: Math.round(p95Ms * 10) / 10,
      drawCalls: renderStats?.calls,
      triangles: renderStats?.triangles,
      textures: renderStats?.textures,
    };
  }

  public collectContext(
    providers: FeedbackLiveStateProviders
  ): FeedbackContextPayload {
    const now = new Date();
    const gameMode = providers.getGameMode();
    const ow = providers.getOverworldSnapshot();
    const combatPhase = providers.getCombatPhase();
    const combatTick = providers.getCombatTick();
    const renderStats = providers.getRenderStats?.() ?? null;
    const perf = this.getPerformanceMetrics(renderStats);

    const nearbyPOIs = [...ow.pois]
      .map((p) => ({
        id: p.id,
        name: p.name,
        type: p.type,
        col: p.col,
        row: p.row,
        owner: p.owner,
        defeated: p.defeated,
        distance:
          Math.round(
            Math.hypot(p.col - ow.hero.col, p.row - ow.hero.row) * 10
          ) / 10,
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 8);

    const overworldState: FeedbackOverworldStateSummary = {
      scenarioId: ow.id,
      mapName: ow.name,
      cols: ow.cols,
      rows: ow.rows,
      fogOfWarEnabled: ow.fogOfWarEnabled,
      exploredTileCount: ow.exploredTiles.length,
      activeSubModal: providers.getActiveSubModal(),
      hero: {
        name: ow.hero.name,
        level: ow.hero.level,
        xp: ow.hero.xp,
        xpToNextLevel: ow.hero.xpToNextLevel,
        col: ow.hero.col,
        row: ow.hero.row,
        movementPoints: ow.hero.movementPoints,
        maxMovementPoints: ow.hero.maxMovementPoints,
        gold: ow.hero.gold,
        crystals: ow.hero.crystals,
        army: ow.hero.army.map((s) => ({
          ...s,
          equippedArtifactIds: [...s.equippedArtifactIds],
        })),
        discoveredArtifacts: [...ow.hero.discoveredArtifactIds],
      },
      dailyGoldIncome: ow.dailyGoldIncome,
      dailyCrystalIncome: ow.dailyCrystalIncome,
      cameraViewport: providers.getCameraViewport(),
      nearbyPOIs,
    };

    let arenaState: FeedbackArenaStateSummary | null = null;
    if (gameMode === 'ARENA' || ow.activeEncounterId !== null) {
      const units = providers.getCombatUnits();
      const activePoi = ow.pois.find((p) => p.id === ow.activeEncounterId);
      arenaState = {
        activeEncounterId: ow.activeEncounterId,
        encounterName: activePoi?.name ?? null,
        encounterDifficulty: activePoi?.enemyDifficulty ?? null,
        combatPhase,
        tick: combatTick,
        speedMultiplier: providers.getSpeedMultiplier(),
        wasPausedBeforeFeedback: providers.getWasLoopPaused(),
        selectedUnitId: providers.getSelectedUnitId(),
        playerUnits: units
          .filter((u) => u.teamId === 'player')
          .map((u) => ({
            id: u.id,
            defId: u.defId,
            name: u.name,
            col: u.col,
            row: u.row,
            currentStackSize: u.currentStackSize,
            initialStackSize: u.initialStackSize,
            currentPoolHP: Math.ceil(u.currentPoolHP),
            maxPoolHP: Math.ceil(u.maxPoolHP),
            mana: Math.floor(u.mana),
            equippedArtifacts: [...u.equippedArtifactIds],
            isAlive: u.isAlive,
          })),
        enemyUnits: units
          .filter((u) => u.teamId === 'enemy')
          .map((u) => ({
            id: u.id,
            defId: u.defId,
            name: u.name,
            col: u.col,
            row: u.row,
            currentStackSize: u.currentStackSize,
            initialStackSize: u.initialStackSize,
            currentPoolHP: Math.ceil(u.currentPoolHP),
            maxPoolHP: Math.ceil(u.maxPoolHP),
            isAlive: u.isAlive,
          })),
      };
    }

    const tz =
      typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
        : 'UTC';

    return {
      realWorldTimestampIso: now.toISOString(),
      timezone: tz,
      sessionElapsedSec:
        Math.round(((Date.now() - this.sessionStartMs) / 1000) * 10) / 10,
      inGameTimestamp: {
        gameMode,
        day: ow.day,
        week: ow.week,
        combatPhase,
        combatTick,
      },
      gameVersion:
        typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.0',
      gitCommit:
        typeof __GIT_COMMIT__ !== 'undefined' ? __GIT_COMMIT__ : 'local',
      viewport: {
        width: typeof window !== 'undefined' ? window.innerWidth : 0,
        height: typeof window !== 'undefined' ? window.innerHeight : 0,
        devicePixelRatio:
          typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      },
      userAgent:
        typeof navigator !== 'undefined' ? navigator.userAgent : 'headless',
      performance: perf,
      overworldState,
      arenaState,
      recentErrors: [...this.recentErrors],
      recentEvents: [...this.recentEvents],
    };
  }

  public dispose(): void {
    this.uninstallGlobalErrorHooks();
    for (const u of this.unsubscribers) u();
    this.unsubscribers.length = 0;
  }

  private formatConsoleArgs(args: unknown[]): string {
    return args
      .map((a) => {
        if (a instanceof Error) return `${a.name}: ${a.message}`;
        if (typeof a === 'string') return a;
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      })
      .join(' ');
  }
}
