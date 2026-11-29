import './style.css';
import * as THREE from 'three';

import unitsJson from './data/units.json';
import artifactsJson from './data/artifacts.json';
import arenaJson from './data/arenas.json';
import overworldJson from './data/overworld.json';
import brokenAllianceJson from './data/broken_alliance.json';

import {
  ArenaDefinition,
  ArtifactDefinition,
  AxialCoord,
  GameMode,
  OverworldDefinition,
  UnitDefinition,
} from './types/contracts';
import { EventBus } from './core/EventBus';
import { PRNG } from './core/PRNG';
import { GameLoop } from './core/GameLoop';
import { axialToOffset, hexDistance, offsetToAxial } from './math/HexMath';
import { CombatManager } from './sim/CombatManager';
import { OverworldManager } from './overworld/OverworldManager';

import { SceneManager } from './render/SceneManager';
import { HexGridRenderer } from './render/HexGridRenderer';
import { UnitMeshFactory } from './render/UnitMeshFactory';
import { UnitVisualController } from './render/UnitVisualController';
import { BoardRaycaster } from './render/BoardRaycaster';
import { OverworldRenderer } from './render/OverworldRenderer';
import { VFXManager } from './render/adapters/VFXManager';
import { RecastNavigationStubAdapter } from './render/adapters/INavigationService';
import { JoltPhysicsStubAdapter } from './render/adapters/IPhysicsService';

import { UIManager } from './ui/UIManager';
import { FeedbackContextCollector } from './feedback/FeedbackContextCollector';
import { FeedbackController } from './feedback/FeedbackController';
import { FeedbackModalUI } from './ui/FeedbackModalUI';

const unitsData = unitsJson as unknown as UnitDefinition[];
const artifactsData = artifactsJson as unknown as ArtifactDefinition[];
const arenaData = arenaJson as unknown as ArenaDefinition;
const overworldData = overworldJson as unknown as OverworldDefinition;
const brokenAllianceData = brokenAllianceJson as unknown as OverworldDefinition;

function bootstrap(): void {
  const canvas = document.getElementById('battle-canvas') as HTMLCanvasElement;
  const badgeContainer = document.getElementById('badge-layer') as HTMLElement;
  const hudContainer = document.getElementById('hud-layer') as HTMLElement;

  // 1. Core Event Bus, Feedback Telemetry Collector & Seeded PRNG
  const eventBus = new EventBus();
  const feedbackCollector = new FeedbackContextCollector(eventBus);
  feedbackCollector.installGlobalErrorHooks();
  const prng = new PRNG(1337);

  // 2. Three.js Presentation & Service Adapters
  const sceneManager = new SceneManager(canvas);

  const hexGrid = new HexGridRenderer(sceneManager.scene, {
    cols: arenaData.cols,
    rows: arenaData.rows,
    hexRadius: arenaData.hexRadius,
    hexHeight: arenaData.hexHeight,
    playerZoneRows: arenaData.playerZoneRows,
    enemyZoneRows: arenaData.enemyZoneRows,
  });

  const meshFactory = new UnitMeshFactory();
  const unitVisuals = new UnitVisualController(
    sceneManager.scene,
    eventBus,
    meshFactory,
    {
      cols: arenaData.cols,
      rows: arenaData.rows,
      hexRadius: arenaData.hexRadius,
    }
  );

  const vfxManager = new VFXManager(sceneManager.scene, eventBus, {
    cols: arenaData.cols,
    rows: arenaData.rows,
    hexRadius: arenaData.hexRadius,
  });

  // Future Phase WASM Adapters (Recast Navigation Overworld + JoltPhysics Decorative Ragdolls)
  const navigationService = new RecastNavigationStubAdapter();
  const physicsService = new JoltPhysicsStubAdapter();
  void navigationService.init();
  void physicsService.init();

  // Phase 2: 3D Overworld Kingdom Renderer
  const overworldRenderer = new OverworldRenderer(
    sceneManager,
    meshFactory,
    eventBus,
    navigationService
  );
  overworldRenderer.setVisible(false);

  const boardRaycaster = new BoardRaycaster(
    sceneManager.camera,
    sceneManager.canvas,
    hexGrid,
    unitVisuals
  );

  // Highlight hexes when abilities or movement happen
  eventBus.on('ABILITY_CAST', ({ toHex, casterTeam }) => {
    hexGrid.flashHex(toHex, casterTeam === 'player' ? 0x38bdf8 : 0xf43f5e, 450);
  });

  // 3. Deterministic Simulation & Overworld Economy Managers
  const combatManager = new CombatManager(eventBus, prng);
  const overworldManager = new OverworldManager(eventBus);

  // 4. Fixed-Timestep Simulation & Render Interpolation Loop
  const headScratchVec = new THREE.Vector3();
  const overworldProjScratchVec = new THREE.Vector3();

  let uiManager: UIManager | null = null;

  const gameLoop = new GameLoop(
    () => {
      if (combatManager.getPhase() === 'COMBAT') {
        combatManager.stepTick();
      }
    },
    (alpha: number, dtSec: number) => {
      feedbackCollector.recordFrame(dtSec);
      hexGrid.update();
      unitVisuals.update(alpha, dtSec);
      overworldRenderer.update(dtSec);
      vfxManager.update(dtSec);
      physicsService.step(dtSec);
      sceneManager.render();
      if (uiManager) {
        uiManager.updateFrame();
      }
    },
    arenaData.simTickMs || 250
  );

  // 5. Load Arena & Overworld Data
  combatManager.loadArena(arenaData, unitsData, artifactsData);
  overworldManager.loadOverworld(overworldData);
  overworldRenderer.syncState(overworldManager.getSnapshot());

  // Preload rigged KayKit 3D Character .glb models and hot-swap rigs once loaded
  const glbUrls = Array.from(
    new Set(
      [
        ...unitsData.map((u) => u.visuals.glbUrl),
        overworldData.startingHero.glbUrl,
      ].filter((url): url is string => Boolean(url))
    )
  );
  if (glbUrls.length > 0) {
    void Promise.all(glbUrls.map((url) => meshFactory.preloadGLB(url))).then(
      () => {
        unitVisuals.rebuildAllRigs();
        overworldRenderer.rebuildAllRigs();
      }
    );
  }

  // Helper to apply visual scene mode switching
  const applyVisualGameMode = (mode: GameMode) => {
    const isOverworld = mode === 'OVERWORLD';
    overworldRenderer.setVisible(isOverworld);
    sceneManager.setArenaPedestalVisible(!isOverworld);
    if (isOverworld) {
      const heroW = overworldRenderer.getHeroWorldPosition();
      sceneManager.setCameraMode('OVERWORLD', heroW.x * 0.35, heroW.z * 0.35);
    } else {
      sceneManager.setCameraMode('ARENA', 0, 0.5);
    }
  };

  // Initial mode from URL query (?mode=arena or ?mode=overworld), default OVERWORLD so players start in the Kingdom
  const urlParams = new URLSearchParams(window.location.search);
  const initialModeParam = urlParams.get('mode')?.toUpperCase();
  const initialGameMode: GameMode =
    initialModeParam === 'ARENA' ? 'ARENA' : 'OVERWORLD';

  // 6. DOM HUD Overlay, Overworld HUD, Town Modal & World-to-Screen Unit Badges
  uiManager = new UIManager({
    hudContainer,
    badgeContainer,
    canvas: sceneManager.canvas,
    eventBus,
    arena: arenaData,
    units: unitsData,
    artifacts: artifactsData,
    sim: combatManager,
    loop: gameLoop,
    initialGameMode,
    overworld: {
      getSnapshot: () => overworldManager.getSnapshot(),
      moveHeroTo: (col: number, row: number) => {
        const res = overworldManager.moveHeroTo(col, row);
        return {
          moved: res.moved,
          path: res.pathTaken,
          visitedPOI: res.visitedPOI ?? null,
          triggeredEncounter: res.triggeredEncounter ?? null,
          message: res.reason,
        };
      },
      moveHeroToHex: (hex: AxialCoord) => {
        const off = axialToOffset(hex);
        return overworldManager.moveHeroTo(off.col, off.row);
      },
      advanceDay: () => {
        const res = overworldManager.endDayTurn();
        return {
          ...res,
          message: `Day ${res.day} (Week ${res.week}) — Collected +${res.goldIncome} Gold & +${res.crystalIncome} Crystals.`,
        };
      },
      endDayTurn: () => overworldManager.endDayTurn(),
      buildDwelling: (dwellingId: string) =>
        overworldManager.buildTownDwelling(dwellingId),
      recruitUnits: (dwellingId: string, count: number) =>
        overworldManager.recruitFromTown(dwellingId, count),
      recruitFromDwelling: (dwellingId: string, count: number) =>
        overworldManager.recruitFromTown(dwellingId, count),
      engageNearestEnemy: () => {
        const snap = overworldManager.getSnapshot();
        const undefeated = snap.pois.filter(
          (p) => p.type === 'enemy_army' && !p.defeated
        );
        if (undefeated.length === 0) return null;
        undefeated.sort(
          (a, b) =>
            Math.hypot(a.col - snap.hero.col, a.row - snap.hero.row) -
            Math.hypot(b.col - snap.hero.col, b.row - snap.hero.row)
        );
        const target = undefeated[0];
        // Refill MP if needed so 1-click engage always reaches the nearest enemy
        if (overworldManager.hero.movementPoints < 12) {
          overworldManager.hero.movementPoints =
            overworldManager.hero.maxMovementPoints;
        }
        overworldManager.moveHeroTo(target.col, target.row);
        return target;
      },
      resolveEncounterVictory: (
        _poiId?: string | null,
        survivingUnits = []
      ) => {
        const playerSurvivors = survivingUnits.filter(
          (u) => u.teamId === 'player'
        );
        return overworldManager.resolveActiveEncounter(
          'player',
          playerSurvivors
        );
      },
      completeActiveEncounter: (
        victory: boolean,
        survivingUnits = []
      ) => {
        const playerSurvivors = survivingUnits.filter(
          (u) => u.teamId === 'player'
        );
        return overworldManager.resolveActiveEncounter(
          victory ? 'player' : 'enemy',
          playerSurvivors
        );
      },
      paintTileTerrain: (col, row, terrain) =>
        overworldManager.paintTileTerrain(col, row, terrain),
      placeOrReplacePOI: (poi) => overworldManager.placeOrReplacePOI(poi),
      removePOIAt: (col, row) => overworldManager.removePOIAt(col, row),
      setHeroPositionEditor: (col, row) =>
        overworldManager.setHeroPositionEditor(col, row),
      generateRandomMap: (seed, template, cols, rows) =>
        overworldManager.generateRandomMap(seed, template, cols, rows),
      resetToDefaultMap: () => overworldManager.loadOverworld(overworldData),
      exportOverworldDefinition: () =>
        overworldManager.exportOverworldDefinition(),
      loadScenario: (scenarioId) => {
        if (scenarioId === 'broken_alliance') {
          overworldManager.loadOverworld(brokenAllianceData);
        } else if (scenarioId === 'random_map') {
          overworldManager.generateRandomMap(
            Math.floor(Math.random() * 1_000_000),
            'valley',
            24,
            24
          );
        } else {
          overworldManager.loadOverworld(overworldData);
        }
      },
      toggleFogOfWar: (enabled?: boolean) =>
        overworldManager.toggleFogOfWar(enabled),
      paintTerrainBrush: (col, row, terrain, brushSize) =>
        overworldManager.paintTerrainBrush(col, row, terrain, brushSize),
      updatePOI: (poiId, patch) => overworldManager.updatePOI(poiId, patch),
      undoEditorAction: () => overworldManager.undoEditorAction(),
      redoEditorAction: () => overworldManager.redoEditorAction(),
      loadCustomDefinition: (def) => overworldManager.loadOverworld(def),
    },
    renderAdapter: {
      raycastPointer: (clientX: number, clientY: number) =>
        boardRaycaster.raycastPointer(clientX, clientY),
      setHoveredHex: (hex, isValidDrop) =>
        hexGrid.setHoveredHex(hex, isValidDrop),
      setSelectedHex: (hex) => hexGrid.setSelectedHex(hex),
      setPhase: (phase) => hexGrid.setPhase(phase),
      projectUnitHead: (unitId: string) => {
        const worldPos = unitVisuals.getUnitHeadWorldPosition(
          unitId,
          headScratchVec
        );
        if (!worldPos) return null;
        return sceneManager.projectToScreen(worldPos);
      },
      setGameMode: (mode: GameMode) => {
        applyVisualGameMode(mode);
      },
      raycastOverworld: (clientX: number, clientY: number) => {
        const hit = overworldRenderer.raycastOverworld(
          clientX,
          clientY,
          sceneManager.camera,
          sceneManager.canvas
        );
        if (!hit) return null;
        return {
          hex: hit.hex,
          col: hit.col,
          row: hit.row,
          poiId: hit.poiId,
        };
      },
      setHoveredOverworldHex: (hex: AxialCoord | null, _passable?: boolean) => {
        if (!hex) {
          overworldRenderer.setHoveredHex(null);
          return;
        }
        const off = axialToOffset(hex);
        const pathInfo = overworldManager.findOverworldPath(off.col, off.row);
        overworldRenderer.setHoveredTile(
          off.col,
          off.row,
          pathInfo.path,
          pathInfo.reachableThisTurn.length
        );
      },
      projectOverworldHex: (col: number, row: number, yOffset = 1.35) => {
        const hex = offsetToAxial(col, row);
        const w = overworldRenderer.hexToWorld3D(hex, yOffset);
        overworldProjScratchVec.copy(w);
        return sceneManager.projectToScreen(overworldProjScratchVec);
      },
      projectHeroPosition: () => {
        return overworldRenderer.getHeroScreenProjection(sceneManager);
      },
      setEditorOverlayActive: (active: boolean) => {
        overworldRenderer.setEditorOverlayActive(active);
      },
      getOverworldViewportNormalized: () =>
        sceneManager.getOverworldViewportNormalized(),
      panOverworldNormalized: (normX: number, normY: number) =>
        sceneManager.panOverworldNormalized(normX, normY),
      centerCameraOnHero: () => {
        const heroW = overworldRenderer.getHeroWorldPosition();
        sceneManager.panCameraToWorld(heroW.x, heroW.z, false);
      },
      setEditorGhostPreview: (preview) =>
        overworldRenderer.setEditorGhostPreview(preview),
      setEditorPassabilityDebug: (enabled: boolean) =>
        overworldRenderer.setEditorPassabilityDebug(enabled),
    },
  });

  applyVisualGameMode(initialGameMode);

  // 7. In-Game Playtest Feedback System (Press N to pause, capture pre-modal screenshot + telemetry, and submit)
  const feedbackController = new FeedbackController(
    feedbackCollector,
    {
      getGameMode: () => uiManager!.getGameMode(),
      getActiveSubModal: () => uiManager!.getActiveSubModal(),
      getOverworldSnapshot: () => overworldManager.getSnapshot(),
      getCameraViewport: () => sceneManager.getOverworldViewportNormalized(),
      getCombatPhase: () => combatManager.getPhase(),
      getCombatTick: () => combatManager.getTick(),
      getCombatUnits: () => combatManager.getUnitSnapshots(),
      getSelectedUnitId: () => uiManager!.getSelectedUnitId(),
      getSpeedMultiplier: () => gameLoop.getSpeedMultiplier(),
      getWasLoopPaused: () => gameLoop.isPaused(),
      getRenderStats: () => ({
        calls: sceneManager.renderer.info.render.calls,
        triangles: sceneManager.renderer.info.render.triangles,
        textures: sceneManager.renderer.info.memory.textures,
      }),
    },
    {
      isLoopPaused: () => gameLoop.isPaused(),
      pauseLoop: () => gameLoop.pause(),
      resumeLoop: () => gameLoop.resume(),
      getSpeedMultiplier: () => gameLoop.getSpeedMultiplier(),
      setSpeedMultiplier: (mult) => gameLoop.setSpeedMultiplier(mult),
      getControlsEnabled: () => sceneManager.controls.enabled,
      setControlsEnabled: (enabled) => {
        sceneManager.controls.enabled = enabled;
      },
      renderSyncFrame: () => sceneManager.render(),
      getCanvas: () => sceneManager.canvas,
      onStatusToast: (msg, tone) => uiManager?.showToast(msg, tone),
      onModalStateChanged: (isOpen) =>
        uiManager?.setFeedbackInputBlocked(isOpen),
    }
  );
  const feedbackModalUI = new FeedbackModalUI(hudContainer, feedbackController);
  feedbackController.installHotkeysAndPolling();

  // Expose debug handle on window for automated verification & developer inspection
  (window as unknown as Record<string, unknown>).__HOMM_AUTOBATTLER__ = {
    combatManager,
    overworldManager,
    gameLoop,
    sceneManager,
    hexGrid,
    unitVisuals,
    overworldRenderer,
    vfxManager,
    uiManager,
    feedbackController,
    feedbackCollector,
    feedbackModalUI,
    eventBus,
  };

  gameLoop.start();
}

bootstrap();
