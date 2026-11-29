import {
  CameraViewportNormalized,
  CombatPhase,
  GameMode,
  HeroArmyStack,
} from './contracts';

export type FeedbackCategoryId =
  | 'something_broke'
  | 'unclear_what_to_do'
  | 'too_hard'
  | 'too_easy'
  | 'controls_feel_off'
  | 'performance_issue';

export interface FeedbackCategoryOption {
  id: FeedbackCategoryId;
  label: string;
  icon: string;
  hotkey: string;
}

export const FEEDBACK_CATEGORY_OPTIONS: readonly FeedbackCategoryOption[] = [
  {
    id: 'something_broke',
    label: 'Something broke',
    icon: '💥',
    hotkey: '1',
  },
  {
    id: 'unclear_what_to_do',
    label: 'Unclear what to do',
    icon: '🧭',
    hotkey: '2',
  },
  {
    id: 'too_hard',
    label: 'Too hard',
    icon: '💀',
    hotkey: '3',
  },
  {
    id: 'too_easy',
    label: 'Too easy',
    icon: '🪶',
    hotkey: '4',
  },
  {
    id: 'controls_feel_off',
    label: 'Controls feel off',
    icon: '🎮',
    hotkey: '5',
  },
  {
    id: 'performance_issue',
    label: 'Performance issue',
    icon: '🐢',
    hotkey: '6',
  },
] as const;

export type FeedbackStatus = 'open' | 'in_progress' | 'resolved';

export type FeedbackScopeId =
  | 'scope:data-balance'
  | 'scope:combat-sim'
  | 'scope:overworld-sim'
  | 'scope:render-3d'
  | 'scope:ui-hud'
  | 'scope:general';

export interface FeedbackErrorEntry {
  timestampIso: string;
  kind: 'window_error' | 'unhandled_rejection' | 'console_error' | 'console_warn';
  message: string;
  stack?: string;
}

export interface FeedbackEventTraceEntry {
  timestampIso: string;
  event: string;
  summary: string;
}

export interface FeedbackPerformanceMetrics {
  avgFps: number;
  minFps: number;
  p95FrameMs: number;
  drawCalls?: number;
  triangles?: number;
  textures?: number;
}

export interface FeedbackInGameTimestamp {
  gameMode: GameMode;
  day: number;
  week: number;
  combatPhase: CombatPhase;
  combatTick: number;
}

export interface FeedbackOverworldStateSummary {
  scenarioId: string;
  mapName: string;
  cols: number;
  rows: number;
  fogOfWarEnabled: boolean;
  exploredTileCount: number;
  activeSubModal: 'town' | 'map_editor' | 'none';
  hero: {
    name: string;
    level: number;
    xp: number;
    xpToNextLevel: number;
    col: number;
    row: number;
    movementPoints: number;
    maxMovementPoints: number;
    gold: number;
    crystals: number;
    army: HeroArmyStack[];
    discoveredArtifacts: string[];
  };
  dailyGoldIncome: number;
  dailyCrystalIncome: number;
  cameraViewport: CameraViewportNormalized | null;
  nearbyPOIs: Array<{
    id: string;
    name: string;
    type: string;
    col: number;
    row: number;
    owner: string;
    defeated: boolean;
    distance: number;
  }>;
}

export interface FeedbackArenaStateSummary {
  activeEncounterId: string | null;
  encounterName: string | null;
  encounterDifficulty: string | null;
  combatPhase: CombatPhase;
  tick: number;
  speedMultiplier: 1 | 2;
  wasPausedBeforeFeedback: boolean;
  selectedUnitId: string | null;
  playerUnits: Array<{
    id: string;
    defId: string;
    name: string;
    col: number;
    row: number;
    currentStackSize: number;
    initialStackSize: number;
    currentPoolHP: number;
    maxPoolHP: number;
    mana: number;
    equippedArtifacts: string[];
    isAlive: boolean;
  }>;
  enemyUnits: Array<{
    id: string;
    defId: string;
    name: string;
    col: number;
    row: number;
    currentStackSize: number;
    initialStackSize: number;
    currentPoolHP: number;
    maxPoolHP: number;
    isAlive: boolean;
  }>;
}

export interface FeedbackContextPayload {
  realWorldTimestampIso: string;
  timezone: string;
  sessionElapsedSec: number;
  inGameTimestamp: FeedbackInGameTimestamp;
  gameVersion: string;
  gitCommit: string;
  viewport: {
    width: number;
    height: number;
    devicePixelRatio: number;
  };
  userAgent: string;
  performance: FeedbackPerformanceMetrics;
  overworldState: FeedbackOverworldStateSummary;
  arenaState: FeedbackArenaStateSummary | null;
  recentErrors: FeedbackErrorEntry[];
  recentEvents: FeedbackEventTraceEntry[];
}

export interface FeedbackSubmissionRequest {
  categories: FeedbackCategoryId[];
  note: string;
  autoTrigger: boolean;
  screenshotDataUrl?: string | null;
  context: FeedbackContextPayload;
}

export interface FeedbackClaimMetadata {
  agentId: string;
  claimedAtIso: string;
  targetScope: FeedbackScopeId;
}

export interface FeedbackVerificationReceipt {
  tscPassed: boolean;
  testsPassed: boolean;
  browserVerified?: boolean;
  verifiedAtIso: string;
}

export interface FeedbackTicketRecord {
  id: string;
  status: FeedbackStatus;
  categories: FeedbackCategoryId[];
  note: string;
  createdAtIso: string;
  updatedAtIso: string;
  autoTriggerRequested: boolean;
  screenshotRelPath: string | null;
  context: FeedbackContextPayload;
  claim: FeedbackClaimMetadata | null;
  verification: FeedbackVerificationReceipt | null;
  resolutionSummary: string | null;
  resolvedAtIso: string | null;
}

export interface FeedbackTicketSummary {
  id: string;
  status: FeedbackStatus;
  categories: FeedbackCategoryId[];
  note: string;
  createdAtIso: string;
  updatedAtIso: string;
  gameMode: GameMode;
  mapOrEncounter: string;
  screenshotRelPath: string | null;
  targetScope: FeedbackScopeId | null;
  resolutionSummary: string | null;
}

export interface FeedbackListResponse {
  tickets: FeedbackTicketSummary[];
  counts: {
    open: number;
    inProgress: number;
    resolved: number;
  };
  dispatcher: {
    active: boolean;
    pendingDebounce: boolean;
    lastTriggeredAtIso: string | null;
  };
}
