import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { OverworldManager } from '../src/overworld/OverworldManager';
import { FeedbackContextCollector } from '../src/feedback/FeedbackContextCollector';
import { FeedbackController } from '../src/feedback/FeedbackController';
import overworldRaw from '../src/data/overworld.json';
import { OverworldDefinition } from '../src/types/contracts';
import {
  claimTicket,
  createFeedbackTicket,
  readAllTickets,
  resolveTicket,
} from '../scripts/feedback-store.mjs';

describe('In-Game Feedback System: Pause/Restore, Context Capture & Persistent Triage Store', () => {
  it('captures clean frame BEFORE opening modal, pauses running gameplay, and restores exact prior state on close', () => {
    const bus = new EventBus();
    const om = new OverworldManager(bus);
    om.loadOverworld(overworldRaw as unknown as OverworldDefinition);

    const collector = new FeedbackContextCollector(bus);
    collector.recordFrame(1 / 60);
    collector.pushError('console_error', 'Simulated shader warning');
    bus.emit('OVERWORLD_DAY_ADVANCED', {
      day: 2,
      week: 1,
      isNewWeek: false,
      goldIncome: 500,
      crystalIncome: 0,
      message: 'Day 2 dawns',
    });

    const callOrder: string[] = [];
    let loopPaused = false;
    let speedMult: 1 | 2 = 2;
    let controlsEnabled = true;

    const controller = new FeedbackController(
      collector,
      {
        getGameMode: () => 'OVERWORLD',
        getActiveSubModal: () => 'none',
        getOverworldSnapshot: () => om.getSnapshot(),
        getCameraViewport: () => ({
          centerX: 0.5,
          centerY: 0.5,
          width: 0.3,
          height: 0.3,
        }),
        getCombatPhase: () => 'PLACEMENT',
        getCombatTick: () => 0,
        getCombatUnits: () => [],
        getSelectedUnitId: () => null,
        getSpeedMultiplier: () => speedMult,
        getWasLoopPaused: () => loopPaused,
      },
      {
        isLoopPaused: () => loopPaused,
        pauseLoop: () => {
          callOrder.push('pauseLoop');
          loopPaused = true;
        },
        resumeLoop: () => {
          callOrder.push('resumeLoop');
          loopPaused = false;
        },
        getSpeedMultiplier: () => speedMult,
        setSpeedMultiplier: (m) => {
          speedMult = m;
        },
        getControlsEnabled: () => controlsEnabled,
        setControlsEnabled: (en) => {
          controlsEnabled = en;
        },
        renderSyncFrame: () => {
          callOrder.push('renderSyncFrame');
        },
        // Provide mock canvas object so renderSyncFrame executes before modal opens
        getCanvas: () =>
          ({ width: 320, height: 180 } as unknown as HTMLCanvasElement),
      }
    );

    let capturedWasPausedFlag: boolean | null = null;
    controller.bindModalHandlers(
      (ctx) => {
        callOrder.push('openModalUI');
        expect(ctx.inGameTimestamp.gameMode).toBe('OVERWORLD');
        expect(ctx.recentErrors).toHaveLength(1);
        expect(ctx.recentEvents.length).toBeGreaterThanOrEqual(1);
        capturedWasPausedFlag =
          ctx.arenaState?.wasPausedBeforeFeedback ?? false;
      },
      () => {
        callOrder.push('closeModalUI');
      }
    );

    // 1. Open while running at 2x speed: renderSyncFrame MUST happen BEFORE pauseLoop & openModalUI!
    controller.openFeedbackModal();
    expect(controller.isOpen()).toBe(true);
    expect(loopPaused).toBe(true);
    expect(controlsEnabled).toBe(false);
    expect(capturedWasPausedFlag).toBe(false);
    expect(callOrder.slice(0, 3)).toEqual([
      'renderSyncFrame',
      'pauseLoop',
      'openModalUI',
    ]);

    // Closing restores running loop at 2x speed and re-enables controls
    controller.closeFeedbackModal();
    expect(controller.isOpen()).toBe(false);
    expect(loopPaused).toBe(false);
    expect(speedMult).toBe(2);
    expect(controlsEnabled).toBe(true);

    // 2. Open when player had ALREADY manually paused the game -> closing MUST keep game paused!
    loopPaused = true;
    controller.openFeedbackModal();
    expect(loopPaused).toBe(true);
    controller.closeFeedbackModal();
    expect(loopPaused).toBe(true);
    expect(controlsEnabled).toBe(true);
  });

  it('persists tickets + PNG screenshots, prevents duplicate/scope-conflicting claims, and updates INDEX.md on resolution', () => {
    const tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'homm2-feedback-test-')
    );

    try {
      const tinyPngBase64 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

      const t1 = createFeedbackTicket(
        {
          categories: ['controls_feel_off'],
          note: 'Minimap drag feels slightly fast when zoomed in.',
          autoTrigger: false,
          screenshotDataUrl: tinyPngBase64,
          context: {
            inGameTimestamp: { gameMode: 'OVERWORLD', day: 1, week: 1 },
            overworldState: { mapName: 'Broken Alliance' },
          },
        },
        tmpDir
      );

      const t2 = createFeedbackTicket(
        {
          categories: ['unclear_what_to_do'],
          note: 'Add tooltip explaining Stay-Front chest pickup.',
          autoTrigger: false,
          context: {
            inGameTimestamp: { gameMode: 'OVERWORLD', day: 1, week: 1 },
            overworldState: { mapName: 'Broken Alliance' },
          },
        },
        tmpDir
      );

      const t3 = createFeedbackTicket(
        {
          categories: ['too_hard'],
          note: 'Chokepoint Dread Guard stack size feels overtuned on Day 2.',
          autoTrigger: false,
          context: {
            inGameTimestamp: { gameMode: 'ARENA', day: 2, week: 1 },
            arenaState: { encounterName: 'Chokepoint Dread Guard' },
          },
        },
        tmpDir
      );

      expect(t1.id).toMatch(/^FB-\d{8}-001$/);
      expect(t2.id).toMatch(/^FB-\d{8}-002$/);
      expect(t1.screenshotRelPath).toBe(`feedback/screenshots/${t1.id}.png`);
      expect(
        fs.existsSync(path.join(tmpDir, 'screenshots', `${t1.id}.png`))
      ).toBe(true);

      // Agent A claims t1 (inferred scope:ui-hud)
      const claim1 = claimTicket(t1.id, { agentId: 'subagent_ui_A' }, tmpDir);
      expect(claim1.ok).toBe(true);
      expect(claim1.ticket?.claim.targetScope).toBe('scope:ui-hud');

      // Duplicate claim on t1 by Agent B is blocked!
      const dupClaim = claimTicket(t1.id, { agentId: 'subagent_ui_B' }, tmpDir);
      expect(dupClaim.ok).toBe(false);

      // Conflicting scope claim: Agent B trying to claim t2 (also scope:ui-hud) in parallel is blocked!
      const scopeConflict = claimTicket(
        t2.id,
        { agentId: 'subagent_ui_B' },
        tmpDir
      );
      expect(scopeConflict.ok).toBe(false);
      expect(scopeConflict.conflictWithTicketId).toBe(t1.id);

      // Same Agent A CAN bundle t2 into its own scope:ui-hud batch!
      const bundledClaim = claimTicket(
        t2.id,
        { agentId: 'subagent_ui_A' },
        tmpDir
      );
      expect(bundledClaim.ok).toBe(true);

      // Disjoint scope: Agent C CAN claim t3 (scope:data-balance) in parallel!
      const parallelDisjointClaim = claimTicket(
        t3.id,
        { agentId: 'subagent_balance_C' },
        tmpDir
      );
      expect(parallelDisjointClaim.ok).toBe(true);
      expect(parallelDisjointClaim.ticket?.claim.targetScope).toBe(
        'scope:data-balance'
      );

      // Resolve t1 (skip external tsc subprocess inside unit test to avoid recursion)
      const emptySummary = resolveTicket(
        t1.id,
        { summary: '', runVerification: false },
        tmpDir
      );
      expect(emptySummary.ok).toBe(false);

      const resolved = resolveTicket(
        t1.id,
        {
          summary:
            'Scaled minimap pan sensitivity by viewport zoom factor in OverworldHUD.ts.',
          runVerification: false,
        },
        tmpDir
      );
      expect(resolved.ok).toBe(true);
      expect(resolved.ticket?.status).toBe('resolved');

      const all = readAllTickets(tmpDir);
      expect(all.find((x) => x.id === t1.id)?.status).toBe('resolved');

      const indexMd = fs.readFileSync(path.join(tmpDir, 'INDEX.md'), 'utf8');
      expect(indexMd).toContain(t1.id);
      expect(indexMd).toContain('Scaled minimap pan sensitivity');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
