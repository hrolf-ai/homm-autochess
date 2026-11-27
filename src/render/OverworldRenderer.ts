import * as THREE from 'three';
import {
  AxialCoord,
  EditorGhostPreview,
  GameEventMap,
  HeroSnapshot,
  MonsterZOCTile,
  OverworldPOISnapshot,
  OverworldSnapshot,
  OverworldTerrainType,
  OverworldTileConfig,
  WorldVec3,
} from '../types/contracts';
import {
  computeBuildingCollisionSet,
  getPOIFootprintOffsets,
} from '../overworld/MapGenerator';
import {
  axialToOffsetRender,
  offsetToAxialRender,
} from './HexGridRenderer';
import { SceneManager } from './SceneManager';
import { UnitMeshFactory } from './UnitMeshFactory';
import { EventBusSubscribable } from './UnitVisualController';
import {
  INavigationService,
  RecastNavigationStubAdapter,
} from './adapters/INavigationService';

type CompassDir = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

type MonsterSpriteKey =
  | 'pikeman'
  | 'archer'
  | 'raider'
  | 'cavalry'
  | 'mage'
  | 'lich'
  | 'umbral'
  | 'dreadlord';

type POIAnimKind = 'none' | 'monster' | 'windmill' | 'campfire';

// HoMM2 Direction bitmask values from fheroes2 (src/fheroes2/maps/direction.h)
const DIR_MASK: Record<CompassDir, number> = {
  N: 0x0001,  // TOP
  NE: 0x0002, // TOP_RIGHT
  E: 0x0004,  // RIGHT
  SE: 0x0008, // BOTTOM_RIGHT
  S: 0x0010,  // BOTTOM
  SW: 0x0020, // BOTTOM_LEFT
  W: 0x0040,  // LEFT
  NW: 0x0080, // TOP_LEFT
};

// Solid interior GROUND32.TIL ranges (24 cols x 18 rows = 432 32x32 tiles)
const BIOME_TIL_RANGES: Record<OverworldTerrainType, readonly [number, number]> = {
  water: [16, 19],
  grass: [68, 75],
  road: [68, 75],
  forest: [68, 75],
  citadel: [68, 75],
  mountain: [337, 342],
  snow: [130, 135],
  swamp: [184, 189],
  corrupted: [246, 251],
  desert: [300, 305],
  dirt: [337, 342],
  beach: [415, 420],
};

interface OverworldTileMeta {
  instanceId: number;
  col: number;
  row: number;
  hex: AxialCoord;
  worldX: number;
  worldZ: number;
  terrain: OverworldTerrainType;
  passable: boolean;
  isBuildingFootprint: boolean;
  isZoc: boolean;
  moveCost: number;
}

interface POIVisualEntry {
  poi: OverworldPOISnapshot;
  root: THREE.Group;
  headAnchor: THREE.Object3D;
  pickMesh: THREE.Mesh;
  gateMesh: THREE.Mesh;
  flagMeshes: THREE.Mesh[];
  mainBillboard?: THREE.Mesh;
  animKind: POIAnimKind;
  monsterKey?: MonsterSpriteKey;
  animPhaseOffset: number;
  footprintKeys: string[];
  isSiegeCastle: boolean;
}

interface OverworldBurstParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface OverworldShockwave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
  maxScale: number;
}

interface AmbientMote {
  mesh: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  speed: number;
  isEmber: boolean;
}

export interface OverworldRaycastHit {
  col: number;
  row: number;
  hex: AxialCoord;
  poiId: string | null;
}

const NOOP_RAYCAST = (): void => {
  // Intentionally empty so decorative/shroud/overlay meshes never intercept mouse raycasting
};

/**
 * Exact port of fheroes2 Route::Path::GetIndexSprite (src/fheroes2/heroes/route.cpp)
 * Maps (fromDir, toDir) across an 8-directional Square Grid to ROUTE.ICN sprite index (25..48).
 */
function getHoMM2RouteSpriteIndex(fromDir: CompassDir, toDir: CompassDir): number {
  const from = DIR_MASK[fromDir];
  const to = DIR_MASK[toDir];
  const base = 25;

  if (from === to) {
    switch (from) {
      case DIR_MASK.N:
        return base + 8;  // 33
      case DIR_MASK.NE:
        return base + 9;  // 34
      case DIR_MASK.E:
        return base + 10; // 35
      case DIR_MASK.SE:
        return base + 11; // 36
      case DIR_MASK.S:
        return base + 12; // 37
      case DIR_MASK.SW:
        return base + 13; // 38
      case DIR_MASK.W:
        return base + 14; // 39
      case DIR_MASK.NW:
        return base + 15; // 40
    }
  }

  switch (from) {
    case DIR_MASK.N:
      if (to === DIR_MASK.NW) return base + 8;
      if (to === DIR_MASK.NE) return base + 17;
      if (to === DIR_MASK.W) return base + 6;
      if (to === DIR_MASK.E) return base + 16;
      if (to === DIR_MASK.SW) return base + 5;
      if (to === DIR_MASK.SE) return base + 18;
      break;
    case DIR_MASK.S:
      if (to === DIR_MASK.SW) return base + 20;
      if (to === DIR_MASK.SE) return base + 12;
      if (to === DIR_MASK.W) return base + 19;
      if (to === DIR_MASK.E) return base + 2;
      if (to === DIR_MASK.NW) return base + 21;
      if (to === DIR_MASK.NE) return base + 1;
      break;
    case DIR_MASK.W:
      if (to === DIR_MASK.NW) return base + 23;
      if (to === DIR_MASK.SW) return base + 14;
      if (to === DIR_MASK.N) return base + 22;
      if (to === DIR_MASK.S) return base + 5;
      if (to === DIR_MASK.NE) return base + 0;
      if (to === DIR_MASK.SE) return base + 4;
      break;
    case DIR_MASK.E:
      if (to === DIR_MASK.NE) return base + 10;
      if (to === DIR_MASK.SE) return base + 17;
      if (to === DIR_MASK.N) return base + 1;
      if (to === DIR_MASK.S) return base + 18;
      if (to === DIR_MASK.NW) return base + 2;
      if (to === DIR_MASK.SW) return base + 19;
      break;
    case DIR_MASK.NW:
      if (to === DIR_MASK.N) return base + 0;
      if (to === DIR_MASK.W) return base + 7;
      if (to === DIR_MASK.NE) return base + 16;
      if (to === DIR_MASK.SW) return base + 6;
      if (to === DIR_MASK.E) return base + 17;
      if (to === DIR_MASK.S) return base + 5;
      break;
    case DIR_MASK.NE:
      if (to === DIR_MASK.N) return base + 8;
      if (to === DIR_MASK.E) return base + 15;
      if (to === DIR_MASK.NW) return base + 7;
      if (to === DIR_MASK.SE) return base + 16;
      if (to === DIR_MASK.W) return base + 6;
      if (to === DIR_MASK.S) return base + 18;
      break;
    case DIR_MASK.SE:
      if (to === DIR_MASK.S) return base + 19;
      if (to === DIR_MASK.E) return base + 3;
      if (to === DIR_MASK.SW) return base + 20;
      if (to === DIR_MASK.NE) return base + 2;
      if (to === DIR_MASK.W) return base + 21;
      if (to === DIR_MASK.N) return base + 1;
      break;
    case DIR_MASK.SW:
      if (to === DIR_MASK.S) return base + 12;
      if (to === DIR_MASK.W) return base + 22;
      if (to === DIR_MASK.SE) return base + 4;
      if (to === DIR_MASK.NW) return base + 23;
      if (to === DIR_MASK.E) return base + 3;
      if (to === DIR_MASK.N) return base + 0;
      break;
  }

  return base + 10;
}

function stepToCompassDir(
  fromCol: number,
  fromRow: number,
  toCol: number,
  toRow: number
): CompassDir {
  const dc = Math.sign(toCol - fromCol);
  const dr = Math.sign(toRow - fromRow);
  if (dc === 0 && dr < 0) return 'N';
  if (dc > 0 && dr < 0) return 'NE';
  if (dc > 0 && dr === 0) return 'E';
  if (dc > 0 && dr > 0) return 'SE';
  if (dc === 0 && dr > 0) return 'S';
  if (dc < 0 && dr > 0) return 'SW';
  if (dc < 0 && dr === 0) return 'W';
  if (dc < 0 && dr < 0) return 'NW';
  return 'E';
}

export class OverworldRenderer {
  public readonly scene: THREE.Scene;
  public readonly overworldGroup: THREE.Group;
  private readonly sceneManager: SceneManager | null;

  private readonly unsubscribers: Array<() => void> = [];
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly textureCache = new Map<string, THREE.Texture>();

  private ground32AtlasImg: HTMLImageElement | null = null;
  private roadsAtlasImg: HTMLImageElement | null = null;
  private readonly staticMapImageCache = new Map<string, HTMLImageElement>();
  private readonly loadingStaticUrls = new Set<string>();

  public cols = 12;
  public rows = 10;
  public hexRadius = 1.0;
  public readonly tileSize = 1.65;
  public readonly tileHeight = 0.08;
  private readonly spriteTiltX = -0.58;

  private pedestalGroup: THREE.Group;
  private terrainGroup: THREE.Group;
  private terrainDecorGroup: THREE.Group;
  private zocOverlayGroup: THREE.Group;
  private editorGhostGroup: THREE.Group;
  private poiGroup: THREE.Group;
  private pathPreviewGroup: THREE.Group;
  private heroGroup: THREE.Group;
  private overworldVfxGroup: THREE.Group;
  private ambientGroup: THREE.Group;

  private tileInstancedMesh!: THREE.InstancedMesh;
  private gridBorderInstancedMesh!: THREE.InstancedMesh;
  private passabilityDebugMesh!: THREE.InstancedMesh;
  private groundCanvasMesh: THREE.Mesh | null = null;
  private dynamicGroundCanvas: HTMLCanvasElement | null = null;
  private dynamicGroundTexture: THREE.CanvasTexture | null = null;

  // Fog of War Shroud layer (soft cloud-edged classic HoMM2 shroud)
  private shroudMesh: THREE.Mesh | null = null;
  private shroudCanvas: HTMLCanvasElement | null = null;
  private shroudTexture: THREE.CanvasTexture | null = null;
  private lastShroudSig = '';
  private exploredTileSet = new Set<string>();
  private fogOfWarActive = false;

  private readonly instanceToMeta = new Map<number, OverworldTileMeta>();
  private readonly coordToInstance = new Map<string, number>();
  private readonly poiEntries = new Map<string, POIVisualEntry>();
  private readonly animatedPoiEntries: POIVisualEntry[] = [];
  private readonly poiByCoordKey = new Map<string, string>();
  private buildingCollisionSet = new Set<string>();

  // Monster ZOC & Map Editor overlays
  private readonly zocByCoordKey = new Map<string, string>();
  private readonly zocTilesByMonster = new Map<string, MonsterZOCTile[]>();
  private isEditorOverlayActive = false;
  private editorPassabilityDebug = false;
  private currentEditorGhost: EditorGhostPreview | null = null;

  // Static Map baseline tracking so Map Editor edits on Broken Alliance stamp cleanly
  private activeScenarioIdentity = '';
  private readonly staticBaselineTileSigs = new Map<string, string>();
  private readonly editedStaticTileKeys = new Set<string>();
  private readonly initialStaticPoiIdentities = new Set<string>();

  private currentSnapshot: OverworldSnapshot | null = null;
  private groundBuiltKey = '';
  private gridMetaBuiltKey = '';

  // Hover & Path Preview state
  private hoveredInstanceId: number | null = null;
  private hoveredCoord: { col: number; row: number } | null = null;
  private lastHoveredZocSig = '';
  private previewArrowMeshes: THREE.Mesh[] = [];

  // HoMM2 Mounted Knight Hero Billboard & Smooth 8-Way 9-Frame Gallop state
  private heroRoot: THREE.Group | null = null;
  private heroSpriteMesh: THREE.Mesh | null = null;
  private heroSpriteMat: THREE.MeshBasicMaterial | null = null;
  private heroHeadAnchor: THREE.Object3D | null = null;
  private heroSelectionRing: THREE.Mesh | null = null;
  private heroDirection: CompassDir = 'E';
  private heroAnimFrame = 0;
  private heroAnimTimer = 0;
  private heroWaypoints: WorldVec3[] = [];
  private heroWaypointIndex = 0;
  private heroMoveSpeed = 6.8;

  // Synchronized 180ms (5.55 FPS) HoMM2 Adventure Map Animation Clock & VFX state
  private animClockSec = 0;
  private lastAnimTick180 = -1;
  private readonly burstParticles: OverworldBurstParticle[] = [];
  private readonly shockwaves: OverworldShockwave[] = [];
  private readonly ambientMotes: AmbientMote[] = [];
  private readonly sharedParticleGeo = new THREE.OctahedronGeometry(0.1, 0);
  private readonly sharedRingGeo = new THREE.RingGeometry(0.65, 0.92, 24);
  private readonly sharedQuadGeo = new THREE.PlaneGeometry(
    1.65 * 0.94,
    1.65 * 0.94
  );
  private readonly sharedArrowGeo = new THREE.PlaneGeometry(
    1.65 * 0.88,
    1.65 * 0.88
  );

  // Raycasting helpers
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();
  private readonly scratchVec = new THREE.Vector3();

  private readonly colorGridNormal = new THREE.Color(0x000000);
  private readonly colorGridZocSubtle = new THREE.Color(0x991b1b);
  private readonly colorGridZocBright = new THREE.Color(0xf43f5e);
  private readonly colorGridFootprint = new THREE.Color(0xd97706);
  private readonly colorHoverPassable = new THREE.Color(0x4ade80);
  private readonly colorHoverBlocked = new THREE.Color(0xef4444);

  private readonly colorDebugPassable = new THREE.Color(0x22c55e);
  private readonly colorDebugBlocked = new THREE.Color(0xef4444);
  private readonly colorDebugFootprint = new THREE.Color(0xf59e0b);
  private readonly colorDebugZoc = new THREE.Color(0xf43f5e);

  constructor(
    sceneOrManager: THREE.Scene | SceneManager,
    meshFactoryOrBus?: UnitMeshFactory | EventBusSubscribable,
    maybeEventBus?: EventBusSubscribable,
    _maybeNavService?: INavigationService
  ) {
    this.sceneManager =
      sceneOrManager instanceof SceneManager ? sceneOrManager : null;
    this.scene =
      sceneOrManager instanceof SceneManager ? sceneOrManager.scene : sceneOrManager;

    const resolvedBus =
      meshFactoryOrBus && !(meshFactoryOrBus instanceof UnitMeshFactory)
        ? meshFactoryOrBus
        : maybeEventBus;

    const navStub = _maybeNavService ?? new RecastNavigationStubAdapter();
    void navStub.init();

    this.sharedRingGeo.rotateX(-Math.PI / 2);
    this.sharedQuadGeo.rotateX(-Math.PI / 2);
    this.sharedArrowGeo.rotateX(-Math.PI / 2);

    this.overworldGroup = new THREE.Group();
    this.overworldGroup.name = 'OverworldGroup';
    this.scene.add(this.overworldGroup);

    this.pedestalGroup = new THREE.Group();
    this.pedestalGroup.name = 'OverworldPedestalGroup';
    this.overworldGroup.add(this.pedestalGroup);

    this.terrainGroup = new THREE.Group();
    this.terrainGroup.name = 'OverworldTerrainGroup';
    this.overworldGroup.add(this.terrainGroup);

    this.terrainDecorGroup = new THREE.Group();
    this.terrainDecorGroup.name = 'OverworldTerrainDecorGroup';
    this.overworldGroup.add(this.terrainDecorGroup);

    this.zocOverlayGroup = new THREE.Group();
    this.zocOverlayGroup.name = 'OverworldZOCOverlayGroup';
    this.overworldGroup.add(this.zocOverlayGroup);

    this.editorGhostGroup = new THREE.Group();
    this.editorGhostGroup.name = 'OverworldEditorGhostGroup';
    this.overworldGroup.add(this.editorGhostGroup);

    this.pathPreviewGroup = new THREE.Group();
    this.pathPreviewGroup.name = 'OverworldPathPreviewGroup';
    this.overworldGroup.add(this.pathPreviewGroup);

    this.poiGroup = new THREE.Group();
    this.poiGroup.name = 'OverworldPOIGroup';
    this.overworldGroup.add(this.poiGroup);

    this.heroGroup = new THREE.Group();
    this.heroGroup.name = 'OverworldHeroGroup';
    this.overworldGroup.add(this.heroGroup);

    this.overworldVfxGroup = new THREE.Group();
    this.overworldVfxGroup.name = 'OverworldVFXGroup';
    this.overworldGroup.add(this.overworldVfxGroup);

    this.ambientGroup = new THREE.Group();
    this.ambientGroup.name = 'OverworldAmbientGroup';
    this.overworldGroup.add(this.ambientGroup);

    this.preloadHoMM2Textures();
    this.buildFramePedestal(this.cols, this.rows);
    this.initGridInstancedMeshes(this.cols, this.rows);
    this.syncCameraOverworldBounds();
    this.buildAmbientMotes();

    if (resolvedBus) {
      this.bindEvents(resolvedBus);
    }
  }

  private syncCameraOverworldBounds(): void {
    if (!this.sceneManager) return;
    const halfW = this.cols * this.tileSize * 0.5;
    const halfH = this.rows * this.tileSize * 0.5;
    this.sceneManager.setOverworldBounds(-halfW, halfW, -halfH, halfH);
  }

  private getPixelTexture(url: string, repeatX = 1, repeatY = 1): THREE.Texture {
    const cacheKey = `${url}_${repeatX}x${repeatY}`;
    let tex = this.textureCache.get(cacheKey);
    if (tex) return tex;

    tex = this.textureLoader.load(url);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    if (repeatX > 1 || repeatY > 1) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
    }
    this.textureCache.set(cacheKey, tex);
    return tex;
  }

  private preloadHoMM2Textures(): void {
    const dirs: CompassDir[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    for (const d of dirs) {
      for (let f = 0; f <= 8; f++) {
        this.getPixelTexture(`/assets/homm2/hero/knight_${d}_${f}.png`);
      }
    }

    this.getPixelTexture('/assets/homm2/route/route_0.png');
    for (let idx = 25; idx <= 48; idx++) {
      this.getPixelTexture(`/assets/homm2/route/route_${idx}.png`);
    }

    this.getPixelTexture('/assets/homm2/sprites/flag_neutral.png');
    for (let f = 0; f < 4; f++) {
      this.getPixelTexture(`/assets/homm2/sprites/flag_blue_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/flag_red_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/windmill_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/campfire_${f}.png`);
    }

    // Preload GROUND32.TIL (768x576, 432 tiles) & ROAD.ICN (256x128, 32 tiles) atlases
    if (typeof Image !== 'undefined') {
      const groundImg = new Image();
      groundImg.src = '/assets/homm2/atlases/ground32.png';
      groundImg.onload = () => {
        this.ground32AtlasImg = groundImg;
        if (this.currentSnapshot) {
          this.bakeGroundCanvas(this.currentSnapshot);
        }
      };

      const roadsImg = new Image();
      roadsImg.src = '/assets/homm2/atlases/roads.png';
      roadsImg.onload = () => {
        this.roadsAtlasImg = roadsImg;
        if (this.currentSnapshot && !this.currentSnapshot.staticMapUrl) {
          this.bakeGroundCanvas(this.currentSnapshot);
        }
      };
    }
  }

  private ensureStaticMapImageLoaded(url: string): HTMLImageElement | null {
    const cached = this.staticMapImageCache.get(url);
    if (cached) return cached;
    if (typeof Image === 'undefined' || this.loadingStaticUrls.has(url)) {
      return null;
    }

    this.loadingStaticUrls.add(url);
    const img = new Image();
    img.src = url;
    img.onload = () => {
      this.loadingStaticUrls.delete(url);
      this.staticMapImageCache.set(url, img);
      if (this.currentSnapshot && this.currentSnapshot.staticMapUrl === url) {
        this.bakeGroundCanvas(this.currentSnapshot);
      }
    };
    img.onerror = () => {
      this.loadingStaticUrls.delete(url);
    };
    return null;
  }

  public bindEvents(eventBus: EventBusSubscribable): void {
    const sub = <K extends keyof GameEventMap>(
      event: K,
      fn: (payload: GameEventMap[K]) => void
    ) => {
      const unsub = eventBus.on(event, fn);
      if (typeof unsub === 'function') {
        this.unsubscribers.push(unsub);
      }
    };

    sub('OVERWORLD_STATE_CHANGED', ({ snapshot }) => {
      this.syncState(snapshot);
    });

    sub('HERO_MOVED_OVERWORLD', ({ toHex, path }) => {
      this.animateHeroAlongPath(path, toHex);
    });

    sub('OVERWORLD_POI_VISITED', ({ poi, rewardGold, rewardCrystals, rewardArtifactId }) => {
      const w = this.squareToWorld(poi.col, poi.row);
      if (rewardArtifactId || poi.type === 'shrine_artifact') {
        this.spawnOverworldEffect(w.x, w.z, 0xc084fc, 22, 1.9);
      } else if (rewardCrystals && rewardCrystals > 0) {
        this.spawnOverworldEffect(w.x, w.z, 0x38bdf8, 18, 1.5);
      } else if (rewardGold && rewardGold > 0) {
        this.spawnOverworldEffect(w.x, w.z, 0xfacc15, 20, 1.6);
      } else {
        this.spawnOverworldEffect(w.x, w.z, 0x4ade80, 14, 1.3);
      }
    });

    sub('OVERWORLD_DAY_ADVANCED', ({ isNewWeek }) => {
      if (this.heroRoot) {
        this.spawnOverworldEffect(
          this.heroRoot.position.x,
          this.heroRoot.position.z,
          isNewWeek ? 0xfacc15 : 0x38bdf8,
          isNewWeek ? 24 : 12,
          isNewWeek ? 2.1 : 1.3
        );
      }
    });
  }

  // ============================================================================
  // Map Editor Ghost Stamp, Overlay & Passability Debug Controls
  // ============================================================================

  public setEditorOverlayActive(active: boolean): void {
    this.isEditorOverlayActive = active;
    if (!active) {
      this.setEditorGhostPreview(null);
    }
    if (this.gridBorderInstancedMesh) {
      const mat = this.gridBorderInstancedMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = active || this.editorPassabilityDebug ? 0.55 : 0.2;
    }
    this.rebuildZOCOverlays(true);
    this.refreshAllTileColors();
    this.syncShroudVisibility();
  }

  public setEditorPassabilityDebug(enabled: boolean): void {
    this.editorPassabilityDebug = enabled;
    if (this.passabilityDebugMesh) {
      this.passabilityDebugMesh.visible = enabled;
    }
    if (this.gridBorderInstancedMesh) {
      const mat = this.gridBorderInstancedMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = enabled || this.isEditorOverlayActive ? 0.58 : 0.2;
    }
    if (enabled) {
      this.refreshPassabilityDebugColors();
    }
    this.rebuildZOCOverlays(true);
    this.refreshAllTileColors();
    this.syncShroudVisibility();
  }

  public setEditorGhostPreview(preview: EditorGhostPreview | null): void {
    this.currentEditorGhost = preview;
    this.clearGroup(this.editorGhostGroup);
    if (!preview) return;

    const cells: Array<{ col: number; row: number; isAnchor: boolean }> = [];

    if (preview.footprintOffsets && preview.footprintOffsets.length > 0) {
      cells.push({ col: preview.col, row: preview.row, isAnchor: true });
      for (const off of preview.footprintOffsets) {
        cells.push({
          col: preview.col + off.dCol,
          row: preview.row + off.dRow,
          isAnchor: false,
        });
      }
    } else {
      const brush = preview.brushSize ?? 1;
      const minOff = -Math.floor((brush - 1) / 2);
      const maxOff = minOff + brush - 1;
      for (let dr = minOff; dr <= maxOff; dr++) {
        for (let dc = minOff; dc <= maxOff; dc++) {
          cells.push({
            col: preview.col + dc,
            row: preview.row + dr,
            isAnchor: dc === 0 && dr === 0,
          });
        }
      }
    }

    for (const cell of cells) {
      const inBounds =
        cell.col >= 0 &&
        cell.col < this.cols &&
        cell.row >= 0 &&
        cell.row < this.rows;
      if (!inBounds) continue;

      const meta = this.instanceToMeta.get(
        this.coordToInstance.get(this.coordKey(cell.col, cell.row)) ?? -1
      );
      const isCellValid =
        preview.valid &&
        (preview.footprintOffsets
          ? Boolean(meta?.passable || cell.isAnchor)
          : true);

      let colorHex = isCellValid ? 0x22c55e : 0xef4444;
      if (preview.valid && preview.footprintOffsets && !cell.isAnchor) {
        colorHex = preview.isStayFront ? 0x38bdf8 : 0x10b981;
      }

      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: cell.isAnchor ? 0.48 : 0.34,
        side: THREE.DoubleSide,
        toneMapped: false,
        depthWrite: false,
        depthTest: false,
      });
      const quad = new THREE.Mesh(this.sharedQuadGeo, mat);
      const w = this.squareToWorld(cell.col, cell.row);
      quad.position.set(w.x, 0.055, w.z);
      quad.renderOrder = 2550;
      quad.raycast = NOOP_RAYCAST;
      this.editorGhostGroup.add(quad);
    }
  }

  // ============================================================================
  // Overworld VFX & Ambient Particles (Capped <= 60 for 72x72 60 FPS)
  // ============================================================================

  public spawnOverworldEffect(
    worldX: number,
    worldZ: number,
    colorHex: number,
    particleCount = 16,
    ringRadius = 1.5
  ): void {
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      toneMapped: false,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(this.sharedRingGeo, ringMat);
    ringMesh.position.set(worldX, 0.06, worldZ);
    ringMesh.scale.setScalar(0.15);
    ringMesh.raycast = NOOP_RAYCAST;
    this.overworldVfxGroup.add(ringMesh);
    this.shockwaves.push({
      mesh: ringMesh,
      mat: ringMat,
      elapsed: 0,
      duration: 0.55,
      maxScale: ringRadius,
    });

    for (let i = 0; i < particleCount; i++) {
      const pMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 1.0,
        toneMapped: false,
      });
      const pMesh = new THREE.Mesh(this.sharedParticleGeo, pMat);
      pMesh.position.set(worldX, 0.25, worldZ);
      pMesh.scale.setScalar(0.75 + Math.random() * 0.75);
      pMesh.raycast = NOOP_RAYCAST;
      this.overworldVfxGroup.add(pMesh);

      const angle = (Math.PI * 2 * i) / particleCount + (Math.random() - 0.5) * 0.4;
      const speed = 1.6 + Math.random() * 2.2;
      this.burstParticles.push({
        mesh: pMesh,
        mat: pMat,
        vel: new THREE.Vector3(
          Math.cos(angle) * speed,
          3.2 + Math.random() * 2.4,
          Math.sin(angle) * speed
        ),
        elapsed: 0,
        duration: 0.5 + Math.random() * 0.3,
      });
    }
  }

  private buildAmbientMotes(): void {
    this.clearGroup(this.ambientGroup);
    this.ambientMotes.length = 0;

    const mapW = this.cols * this.tileSize;
    const mapH = this.rows * this.tileSize;
    const moteCount = Math.min(
      60,
      Math.max(28, Math.round((this.cols * this.rows) / 95))
    );
    const emberSplit = Math.floor(moteCount * 0.65);

    for (let i = 0; i < moteCount; i++) {
      const isEmber = i >= emberSplit;
      const mat = new THREE.MeshBasicMaterial({
        color: isEmber ? 0xf97316 : 0xfef08a,
        transparent: true,
        opacity: 0.72,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.sharedParticleGeo, mat);
      mesh.scale.setScalar(isEmber ? 0.5 : 0.44);
      mesh.raycast = NOOP_RAYCAST;

      const h1 = ((i * 73 + 19) % 97) / 97;
      const h2 = ((i * 41 + 53) % 89) / 89;
      const baseX = (h1 - 0.5) * mapW * 0.9;
      const baseZ = (h2 - 0.5) * mapH * 0.9;
      const baseY = 0.35 + ((i * 29) % 10) * 0.11;

      mesh.position.set(baseX, baseY, baseZ);
      this.ambientGroup.add(mesh);

      this.ambientMotes.push({
        mesh,
        baseX,
        baseY,
        baseZ,
        phase: i * 0.85,
        speed: 1.15 + (i % 7) * 0.2,
        isEmber,
      });
    }
  }

  public setVisible(visible: boolean): void {
    this.overworldGroup.visible = visible;
  }

  public isVisible(): boolean {
    return this.overworldGroup.visible;
  }

  public squareToWorld(col: number, row: number): { x: number; z: number } {
    const x = (col - (this.cols - 1) * 0.5) * this.tileSize;
    const z = (row - (this.rows - 1) * 0.5) * this.tileSize;
    return { x, z };
  }

  private coordKey(col: number, row: number): string {
    return `${col},${row}`;
  }

  private buildFramePedestal(cols: number, rows: number): void {
    this.clearGroup(this.pedestalGroup);

    const mapW = cols * this.tileSize;
    const mapH = rows * this.tileSize;
    const borderThickness = 1.35;

    const stoneTex = this.getPixelTexture(
      '/assets/homm2/tiles/ston_0.png',
      Math.round(cols + 2),
      Math.round(rows + 2)
    );
    const frameGeo = new THREE.BoxGeometry(
      mapW + borderThickness * 2,
      0.55,
      mapH + borderThickness * 2
    );
    const frameMat = new THREE.MeshBasicMaterial({
      map: stoneTex,
      color: 0xd6d3d1,
      toneMapped: false,
    });
    const frameSlab = new THREE.Mesh(frameGeo, frameMat);
    frameSlab.position.set(0, -0.32, 0);
    frameSlab.raycast = NOOP_RAYCAST;
    this.pedestalGroup.add(frameSlab);

    const innerGoldGeo = new THREE.BoxGeometry(mapW + 0.22, 0.58, mapH + 0.22);
    const goldMat = new THREE.MeshBasicMaterial({
      color: 0xd97706,
      toneMapped: false,
    });
    const innerGold = new THREE.Mesh(innerGoldGeo, goldMat);
    innerGold.position.set(0, -0.3, 0);
    innerGold.raycast = NOOP_RAYCAST;
    this.pedestalGroup.add(innerGold);

    const outerDarkGeo = new THREE.BoxGeometry(
      mapW + borderThickness * 2 + 0.45,
      0.45,
      mapH + borderThickness * 2 + 0.45
    );
    const outerDarkMat = new THREE.MeshBasicMaterial({
      color: 0x1c1917,
      toneMapped: false,
    });
    const outerDark = new THREE.Mesh(outerDarkGeo, outerDarkMat);
    outerDark.position.set(0, -0.36, 0);
    outerDark.raycast = NOOP_RAYCAST;
    this.pedestalGroup.add(outerDark);
  }

  private initGridInstancedMeshes(cols: number, rows: number): void {
    this.clearGroup(this.terrainGroup);
    this.cols = cols;
    this.rows = rows;
    const totalTiles = cols * rows;

    const mapW = cols * this.tileSize;
    const mapH = rows * this.tileSize;

    // 1. Authentic HoMM2 Pixel-Art Ground Canvas
    const fallbackTex =
      cols === 12 && rows === 10
        ? this.getPixelTexture('/assets/homm2/overworld_ground.png')
        : null;
    const groundGeo = new THREE.PlaneGeometry(mapW, mapH);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshBasicMaterial({
      map: fallbackTex,
      color: fallbackTex ? 0xffffff : 0x264626,
      toneMapped: false,
    });
    this.groundCanvasMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundCanvasMesh.name = 'HoMM2OverworldGroundCanvas';
    this.groundCanvasMesh.position.set(0, 0.005, 0);
    this.groundCanvasMesh.raycast = NOOP_RAYCAST;
    this.terrainGroup.add(this.groundCanvasMesh);

    // 2. Invisible/Raycast Square Tile InstancedMesh
    const tileGeo = new THREE.BoxGeometry(
      this.tileSize * 0.99,
      this.tileHeight,
      this.tileSize * 0.99
    );
    const tileMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });

    this.tileInstancedMesh = new THREE.InstancedMesh(tileGeo, tileMat, totalTiles);
    this.tileInstancedMesh.name = 'OverworldSquareInstancedMesh';
    this.terrainGroup.add(this.tileInstancedMesh);

    // 3. Square Grid Cell Outlines + Footprint / ZOC / Hover Highlight Frame
    const borderGeo = new THREE.RingGeometry(
      this.tileSize * 0.455 * Math.SQRT2,
      this.tileSize * 0.495 * Math.SQRT2,
      4
    );
    borderGeo.rotateZ(Math.PI / 4);
    borderGeo.rotateX(-Math.PI / 2);
    const borderMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: this.isEditorOverlayActive || this.editorPassabilityDebug ? 0.55 : 0.2,
      side: THREE.DoubleSide,
      toneMapped: false,
      depthWrite: false,
    });

    this.gridBorderInstancedMesh = new THREE.InstancedMesh(
      borderGeo,
      borderMat,
      totalTiles
    );
    this.gridBorderInstancedMesh.name = 'OverworldSquareGridBorderMesh';
    this.gridBorderInstancedMesh.raycast = NOOP_RAYCAST;
    this.terrainGroup.add(this.gridBorderInstancedMesh);

    // 4. Single-Draw-Call Passability Debug Overlay InstancedMesh
    const debugQuadGeo = new THREE.PlaneGeometry(
      this.tileSize * 0.9,
      this.tileSize * 0.9
    );
    debugQuadGeo.rotateX(-Math.PI / 2);
    const debugMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      toneMapped: false,
      depthWrite: false,
    });
    this.passabilityDebugMesh = new THREE.InstancedMesh(
      debugQuadGeo,
      debugMat,
      totalTiles
    );
    this.passabilityDebugMesh.name = 'OverworldPassabilityDebugMesh';
    this.passabilityDebugMesh.visible = this.editorPassabilityDebug;
    this.passabilityDebugMesh.renderOrder = 240;
    this.passabilityDebugMesh.raycast = NOOP_RAYCAST;
    this.terrainGroup.add(this.passabilityDebugMesh);

    // 5. Fog of War Shroud Plane (elevated at y = 1.65, soft LinearFilter cloud borders, non-raycastable)
    this.initShroudLayer(cols, rows);
  }

  private initShroudLayer(cols: number, rows: number): void {
    if (this.shroudMesh) {
      this.overworldGroup.remove(this.shroudMesh);
      (this.shroudMesh.geometry as THREE.BufferGeometry).dispose();
      (this.shroudMesh.material as THREE.Material).dispose();
      this.shroudMesh = null;
    }
    if (this.shroudTexture) {
      this.shroudTexture.dispose();
      this.shroudTexture = null;
    }

    if (typeof document === 'undefined') return;

    const pxPerTile = 8;
    this.shroudCanvas = document.createElement('canvas');
    this.shroudCanvas.width = cols * pxPerTile;
    this.shroudCanvas.height = rows * pxPerTile;

    this.shroudTexture = new THREE.CanvasTexture(this.shroudCanvas);
    this.shroudTexture.magFilter = THREE.LinearFilter;
    this.shroudTexture.minFilter = THREE.LinearFilter;
    this.shroudTexture.colorSpace = THREE.SRGBColorSpace;
    this.shroudTexture.generateMipmaps = false;

    const shroudGeo = new THREE.PlaneGeometry(
      cols * this.tileSize,
      rows * this.tileSize
    );
    shroudGeo.rotateX(-Math.PI / 2);
    const shroudMat = new THREE.MeshBasicMaterial({
      map: this.shroudTexture,
      transparent: true,
      opacity: 1.0,
      toneMapped: false,
      depthWrite: false,
      depthTest: false,
    });

    this.shroudMesh = new THREE.Mesh(shroudGeo, shroudMat);
    this.shroudMesh.name = 'OverworldFogShroudMesh';
    this.shroudMesh.position.set(0, 1.65, 0);
    this.shroudMesh.renderOrder = 2500;
    this.shroudMesh.visible = false;
    this.shroudMesh.raycast = NOOP_RAYCAST;
    this.overworldGroup.add(this.shroudMesh);
    this.lastShroudSig = '';
  }

  // ============================================================================
  // State Synchronization (72x72 Broken Alliance, RMG & Campaign)
  // ============================================================================

  private tilePaintSig(cfg?: OverworldTileConfig): string {
    if (!cfg) return 'grass::';
    return `${cfg.terrain}:${cfg.tilIndex ?? ''}:${cfg.roadIndex ?? ''}`;
  }

  private poiStaticIdentity(poi: OverworldPOISnapshot): string {
    return `${poi.id}@${poi.col},${poi.row}:${poi.type}:${poi.spriteVariant ?? ''}`;
  }

  private computeTileTerrainHash(tiles: OverworldTileConfig[]): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      h ^= ((t.col & 0xff) << 16) | ((t.row & 0xff) << 8) | t.terrain.charCodeAt(0);
      h = Math.imul(h, 16777619) >>> 0;
      if (t.tilIndex !== undefined) {
        h ^= t.tilIndex + 1024;
        h = Math.imul(h, 16777619) >>> 0;
      }
      if (t.roadIndex !== undefined) {
        h ^= t.roadIndex + 4096;
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    return h;
  }

  private computeStringListHash(items: string[]): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < items.length; i++) {
      const s = items[i];
      for (let j = 0; j < s.length; j++) {
        h ^= s.charCodeAt(j);
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    return h;
  }

  public syncState(snapshot: OverworldSnapshot): void {
    const scenarioIdentity = `${snapshot.id}::${snapshot.cols}x${snapshot.rows}::${snapshot.staticMapUrl ?? ''}`;
    const isNewScenario = scenarioIdentity !== this.activeScenarioIdentity;
    this.currentSnapshot = snapshot;

    if (snapshot.cols !== this.cols || snapshot.rows !== this.rows) {
      this.hexRadius = snapshot.hexRadius || 1.0;
      this.buildFramePedestal(snapshot.cols, snapshot.rows);
      this.initGridInstancedMeshes(snapshot.cols, snapshot.rows);
      this.syncCameraOverworldBounds();
      this.buildAmbientMotes();
      this.groundBuiltKey = '';
      this.gridMetaBuiltKey = '';
    } else if (isNewScenario) {
      this.syncCameraOverworldBounds();
    }

    // Track static map baseline so Map Editor edits on Broken Alliance stamp onto the canvas cleanly
    if (isNewScenario) {
      this.activeScenarioIdentity = scenarioIdentity;
      this.heroWaypoints = [];
      this.heroWaypointIndex = 0;
      this.staticBaselineTileSigs.clear();
      this.editedStaticTileKeys.clear();
      this.initialStaticPoiIdentities.clear();

      if (snapshot.staticMapUrl) {
        const lookup = new Map<string, OverworldTileConfig>();
        for (const t of snapshot.tiles) {
          lookup.set(this.coordKey(t.col, t.row), t);
        }
        for (let r = 0; r < snapshot.rows; r++) {
          for (let c = 0; c < snapshot.cols; c++) {
            const k = this.coordKey(c, r);
            this.staticBaselineTileSigs.set(k, this.tilePaintSig(lookup.get(k)));
          }
        }
        for (const p of snapshot.pois) {
          this.initialStaticPoiIdentities.add(this.poiStaticIdentity(p));
        }
      }

      // Center Overworld camera on starting Hero when switching scenarios (e.g. Broken Alliance at 28,27)
      if (this.sceneManager && this.sceneManager.getCameraMode() === 'OVERWORLD') {
        const heroW = this.squareToWorld(snapshot.hero.col, snapshot.hero.row);
        this.sceneManager.panCameraToWorld(heroW.x, heroW.z, true);
      }
    } else if (snapshot.staticMapUrl) {
      const lookup = new Map<string, OverworldTileConfig>();
      for (const t of snapshot.tiles) {
        lookup.set(this.coordKey(t.col, t.row), t);
      }
      for (let r = 0; r < snapshot.rows; r++) {
        for (let c = 0; c < snapshot.cols; c++) {
          const k = this.coordKey(c, r);
          const curSig = this.tilePaintSig(lookup.get(k));
          if (this.staticBaselineTileSigs.get(k) !== curSig) {
            this.editedStaticTileKeys.add(k);
          }
        }
      }
    }

    // 1. Update Fog of War Shroud state first so POIs & ZOC respect explored visibility
    this.syncFogOfWarShroud(snapshot);

    // 2. Sync Building Collision Set & Monster ZOC Lookup
    if (snapshot.blockedFootprintTiles && snapshot.blockedFootprintTiles.length > 0) {
      this.buildingCollisionSet = new Set(snapshot.blockedFootprintTiles);
    } else {
      this.buildingCollisionSet = computeBuildingCollisionSet(
        snapshot.cols,
        snapshot.rows,
        snapshot.tiles,
        snapshot.pois,
        { col: snapshot.hero.col, row: snapshot.hero.row }
      );
    }

    this.zocByCoordKey.clear();
    this.zocTilesByMonster.clear();
    if (snapshot.zocTiles) {
      for (const zt of snapshot.zocTiles) {
        const k = this.coordKey(zt.col, zt.row);
        this.zocByCoordKey.set(k, zt.monsterPoiId);
        let list = this.zocTilesByMonster.get(zt.monsterPoiId);
        if (!list) {
          list = [];
          this.zocTilesByMonster.set(zt.monsterPoiId, list);
        }
        list.push(zt);
      }
    }

    // 3. Rebuild Ground Canvas & Scenery only when terrain tiles or scenario change
    const tileHash = this.computeTileTerrainHash(snapshot.tiles);
    const nextGroundKey = `${scenarioIdentity}::${snapshot.tiles.length}::${tileHash}::${this.editedStaticTileKeys.size}`;
    const footprintHash = this.computeStringListHash(
      snapshot.blockedFootprintTiles ?? Array.from(this.buildingCollisionSet)
    );
    const zocHash = snapshot.zocTiles ? snapshot.zocTiles.length : 0;
    const nextGridMetaKey = `${nextGroundKey}::${footprintHash}::${zocHash}`;

    if (this.groundBuiltKey !== nextGroundKey) {
      this.buildTerrainTiles(snapshot.tiles, snapshot.pois, true);
      this.bakeGroundCanvas(snapshot);
      this.groundBuiltKey = nextGroundKey;
      this.gridMetaBuiltKey = nextGridMetaKey;
    } else if (this.gridMetaBuiltKey !== nextGridMetaKey) {
      this.buildTerrainTiles(snapshot.tiles, snapshot.pois, false);
      this.gridMetaBuiltKey = nextGridMetaKey;
    }

    // 4. Sync POIs, Monster ZOC Threat Overlays, and Hero Sprite
    this.syncPOIs(snapshot.pois);
    this.rebuildZOCOverlays(true);
    this.syncHero(snapshot.hero);
  }

  // ============================================================================
  // Ground Baking: Static 2304x2304 Map PNG + GROUND32.TIL (432) & ROAD.ICN (32)
  // ============================================================================

  private bakeGroundCanvas(snapshot: OverworldSnapshot): void {
    if (typeof document === 'undefined' || !this.groundCanvasMesh) return;

    const w = this.cols * 32;
    const h = this.rows * 32;

    if (
      !this.dynamicGroundCanvas ||
      this.dynamicGroundCanvas.width !== w ||
      this.dynamicGroundCanvas.height !== h
    ) {
      this.dynamicGroundCanvas = document.createElement('canvas');
      this.dynamicGroundCanvas.width = w;
      this.dynamicGroundCanvas.height = h;
      if (this.dynamicGroundTexture) {
        this.dynamicGroundTexture.dispose();
      }
      this.dynamicGroundTexture = new THREE.CanvasTexture(this.dynamicGroundCanvas);
      this.dynamicGroundTexture.magFilter = THREE.NearestFilter;
      this.dynamicGroundTexture.minFilter = THREE.NearestFilter;
      this.dynamicGroundTexture.colorSpace = THREE.SRGBColorSpace;
      this.dynamicGroundTexture.generateMipmaps = false;
    }

    const ctx = this.dynamicGroundCanvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    // Mode A: Pixel-perfect pre-extracted HoMM2 Static Map (e.g. Broken Alliance 2304x2304)
    if (snapshot.staticMapUrl) {
      const staticImg = this.ensureStaticMapImageLoaded(snapshot.staticMapUrl);
      if (!staticImg) {
        return;
      }
      ctx.drawImage(staticImg, 0, 0, w, h);

      // Stamp any Map Editor terrain/road edits directly onto the live static map canvas!
      if (this.editedStaticTileKeys.size > 0 && this.ground32AtlasImg) {
        const tileLookup = new Map<string, OverworldTileConfig>();
        for (const t of snapshot.tiles) {
          tileLookup.set(this.coordKey(t.col, t.row), t);
        }
        for (const editedKey of this.editedStaticTileKeys) {
          const [cStr, rStr] = editedKey.split(',');
          const c = Number(cStr);
          const r = Number(rStr);
          if (Number.isNaN(c) || Number.isNaN(r)) continue;
          const cfg = tileLookup.get(editedKey);
          this.drawAtlasTilePatch(ctx, c, r, cfg, tileLookup);
        }
        // Re-stitch cobblestone roads across edited road tiles and their immediate neighbors
        for (const editedKey of this.editedStaticTileKeys) {
          const [cStr, rStr] = editedKey.split(',');
          const c = Number(cStr);
          const r = Number(rStr);
          this.drawRoadConnectionsAround(ctx, c, r, w, h, tileLookup);
        }
      }

      this.commitGroundTexture();
      return;
    }

    // Mode B: Campaign & Procedural RMG Maps — Bake from ground32.png (432 tiles) + roads.png (32 tiles)
    if (!this.ground32AtlasImg) return;

    const tileLookup = new Map<string, OverworldTileConfig>();
    for (const t of snapshot.tiles) {
      tileLookup.set(this.coordKey(t.col, t.row), t);
    }

    // 1. Base GROUND32.TIL Biome Pass
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cfg = tileLookup.get(this.coordKey(c, r));
        this.drawAtlasTilePatch(ctx, c, r, cfg, tileLookup);
      }
    }

    // 2. Sandy Shoreline Borders around Water Tiles (GROUND32.TIL beach index 415)
    const beachIdx = 415;
    const beachSx = (beachIdx % 24) * 32;
    const beachSy = Math.floor(beachIdx / 24) * 32;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const terrain = tileLookup.get(this.coordKey(c, r))?.terrain ?? 'grass';
        if (terrain !== 'water') continue;
        const edges = [
          { dc: 0, dr: -1, ox: 0, oy: 0, bw: 32, bh: 5 },
          { dc: 0, dr: 1, ox: 0, oy: 27, bw: 32, bh: 5 },
          { dc: -1, dr: 0, ox: 0, oy: 0, bw: 5, bh: 32 },
          { dc: 1, dr: 0, ox: 27, oy: 0, bw: 5, bh: 32 },
        ];
        for (const e of edges) {
          const nc = c + e.dc;
          const nr = r + e.dr;
          if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
          const nt = tileLookup.get(this.coordKey(nc, nr))?.terrain ?? 'grass';
          if (nt !== 'water') {
            ctx.drawImage(
              this.ground32AtlasImg,
              beachSx + e.ox,
              beachSy + e.oy,
              e.bw,
              e.bh,
              c * 32 + e.ox,
              r * 32 + e.oy,
              e.bw,
              e.bh
            );
          }
        }
      }
    }

    // 3. Authentic HoMM2 ROAD.ICN Atlas + Connected Cobblestone Strips
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cfg = tileLookup.get(this.coordKey(c, r));
        if (
          this.roadsAtlasImg &&
          cfg?.roadIndex !== undefined &&
          cfg.roadIndex >= 0 &&
          cfg.roadIndex < 32
        ) {
          const rsx = (cfg.roadIndex % 8) * 32;
          const rsy = Math.floor(cfg.roadIndex / 8) * 32;
          ctx.drawImage(this.roadsAtlasImg, rsx, rsy, 32, 32, c * 32, r * 32, 32, 32);
        } else if (cfg?.terrain === 'road' || cfg?.terrain === 'citadel') {
          this.drawRoadTileConnections(ctx, c, r, w, h, tileLookup);
        }
      }
    }

    this.commitGroundTexture();
  }

  private drawAtlasTilePatch(
    ctx: CanvasRenderingContext2D,
    c: number,
    r: number,
    cfg: OverworldTileConfig | undefined,
    tileLookup: Map<string, OverworldTileConfig>
  ): void {
    if (!this.ground32AtlasImg) return;

    const terrain: OverworldTerrainType = cfg?.terrain ?? 'grass';
    let tilIndex = cfg?.tilIndex;

    if (tilIndex === undefined || tilIndex < 0 || tilIndex >= 432) {
      const hash = Math.abs(c * 37 + r * 17 + c * r * 7);
      if (terrain === 'corrupted') {
        const range = (c + r) % 2 === 0 ? [246, 251] : [399, 404];
        tilIndex = range[0] + (hash % (range[1] - range[0] + 1));
      } else if (terrain === 'mountain') {
        // Match mountain base ground to neighboring snow/desert/corrupted/grass biome
        const neighborT =
          tileLookup.get(this.coordKey(c, r + 1))?.terrain ??
          tileLookup.get(this.coordKey(c - 1, r))?.terrain ??
          'grass';
        const baseRange =
          neighborT === 'snow'
            ? BIOME_TIL_RANGES.snow
            : neighborT === 'desert'
              ? BIOME_TIL_RANGES.desert
              : neighborT === 'corrupted'
                ? [399, 404]
                : neighborT === 'swamp'
                  ? BIOME_TIL_RANGES.swamp
                  : BIOME_TIL_RANGES.grass;
        tilIndex = baseRange[0] + (hash % (baseRange[1] - baseRange[0] + 1));
      } else {
        const range = BIOME_TIL_RANGES[terrain] ?? BIOME_TIL_RANGES.grass;
        tilIndex = range[0] + (hash % (range[1] - range[0] + 1));
      }
    }

    const sx = (tilIndex % 24) * 32;
    const sy = Math.floor(tilIndex / 24) * 32;
    const dx = c * 32;
    const dy = r * 32;

    const flipX = cfg?.flipX ?? (terrain === 'grass' && ((c + r) & 1) === 1);
    const flipY = cfg?.flipY ?? false;

    if (flipX || flipY) {
      ctx.save();
      ctx.translate(dx + (flipX ? 32 : 0), dy + (flipY ? 32 : 0));
      ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
      ctx.drawImage(this.ground32AtlasImg, sx, sy, 32, 32, 0, 0, 32, 32);
      ctx.restore();
    } else {
      ctx.drawImage(this.ground32AtlasImg, sx, sy, 32, 32, dx, dy, 32, 32);
    }
  }

  private drawRoadConnectionsAround(
    ctx: CanvasRenderingContext2D,
    centerC: number,
    centerR: number,
    w: number,
    h: number,
    tileLookup: Map<string, OverworldTileConfig>
  ): void {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const cc = centerC + dc;
        const rr = centerR + dr;
        if (cc < 0 || cc >= this.cols || rr < 0 || rr >= this.rows) continue;
        const t = tileLookup.get(this.coordKey(cc, rr))?.terrain;
        if (t === 'road' || t === 'citadel') {
          this.drawRoadTileConnections(ctx, cc, rr, w, h, tileLookup);
        }
      }
    }
  }

  private drawRoadTileConnections(
    ctx: CanvasRenderingContext2D,
    c: number,
    r: number,
    w: number,
    h: number,
    tileLookup: Map<string, OverworldTileConfig>
  ): void {
    const isRoadLike = (cc: number, rr: number): boolean => {
      const t = tileLookup.get(this.coordKey(cc, rr))?.terrain;
      return t === 'road' || t === 'citadel';
    };

    const cx = c * 32 + 16;
    const cy = r * 32 + 16;
    let hasConn = false;

    const dirs = [
      [1, 0],
      [0, 1],
      [1, 1],
      [-1, 1],
    ];
    for (const [dc, dr] of dirs) {
      if (isRoadLike(c + dc, r + dr)) {
        // Skip diagonal cobble bridge if orthogonal corner already connects both
        if (
          dc !== 0 &&
          dr !== 0 &&
          (isRoadLike(c + dc, r) || isRoadLike(c, r + dr))
        ) {
          continue;
        }
        this.drawCobbleStrip(
          ctx,
          cx,
          cy,
          (c + dc) * 32 + 16,
          (r + dr) * 32 + 16,
          w,
          h
        );
        hasConn = true;
      }
    }

    if (
      !hasConn &&
      !isRoadLike(c - 1, r) &&
      !isRoadLike(c, r - 1) &&
      !isRoadLike(c - 1, r - 1) &&
      !isRoadLike(c + 1, r - 1)
    ) {
      // Also stamp ROAD.ICN horizontal/cross stone tile if available
      if (this.roadsAtlasImg) {
        const rsx = (2 % 8) * 32;
        const rsy = Math.floor(2 / 8) * 32;
        ctx.drawImage(this.roadsAtlasImg, rsx, rsy, 32, 32, c * 32, r * 32, 32, 32);
      } else {
        this.drawCobbleStrip(ctx, cx - 7, cy, cx + 7, cy, w, h);
      }
    }
  }

  private drawCobbleStrip(
    ctx: CanvasRenderingContext2D,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    w: number,
    h: number
  ): void {
    const minX = Math.max(0, Math.min(x0, x1) - 7);
    const maxX = Math.min(w - 1, Math.max(x0, x1) + 7);
    const minY = Math.max(0, Math.min(y0, y1) - 7);
    const maxY = Math.min(h - 1, Math.max(y0, y1) + 7);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const l2 = dx * dx + dy * dy;

    for (let py = minY; py <= maxY; py += 2) {
      for (let px = minX; px <= maxX; px += 2) {
        const t =
          l2 === 0
            ? 0
            : Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l2));
        const dist = Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
        if (dist <= 5.5) {
          const k = ((px * 7 + py * 13) ^ (px >> 1)) & 3;
          ctx.fillStyle =
            k === 0
              ? '#bc9868'
              : k === 1
                ? '#a48052'
                : k === 2
                  ? '#ceae7c'
                  : '#8c693e';
          ctx.fillRect(px, py, 2, 2);
        } else if (dist <= 7.2) {
          ctx.fillStyle = '#73532c';
          ctx.fillRect(px, py, 2, 2);
        }
      }
    }
  }

  private commitGroundTexture(): void {
    if (!this.dynamicGroundTexture || !this.groundCanvasMesh) return;
    this.dynamicGroundTexture.needsUpdate = true;
    const mat = this.groundCanvasMesh.material as THREE.MeshBasicMaterial;
    if (mat.map !== this.dynamicGroundTexture || mat.color.getHex() !== 0xffffff) {
      mat.map = this.dynamicGroundTexture;
      mat.color.setHex(0xffffff);
      mat.needsUpdate = true;
    }
  }

  // ============================================================================
  // Fog of War Shroud (Soft Cloud-Edged HoMM2 Unexplored Layer)
  // ============================================================================

  private syncFogOfWarShroud(snapshot: OverworldSnapshot): void {
    this.fogOfWarActive = Boolean(snapshot.fogOfWarEnabled);
    this.exploredTileSet = new Set(snapshot.exploredTiles ?? []);

    this.syncShroudVisibility();
    if (!this.fogOfWarActive || !this.shroudCanvas || !this.shroudTexture) {
      return;
    }

    const firstKey = snapshot.exploredTiles?.[0] ?? '';
    const lastKey =
      snapshot.exploredTiles?.[snapshot.exploredTiles.length - 1] ?? '';
    const nextSig = `${snapshot.cols}x${snapshot.rows}:${snapshot.exploredTiles?.length ?? 0}:${firstKey}:${lastKey}`;
    if (this.lastShroudSig === nextSig) return;
    this.lastShroudSig = nextSig;

    const ctx = this.shroudCanvas.getContext('2d');
    if (!ctx) return;

    const px = 8;
    const w = this.shroudCanvas.width;
    const h = this.shroudCanvas.height;

    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#05070d';
    ctx.fillRect(0, 0, w, h);

    // Carve soft feathered HoMM2 cloud-shroud borders then crisp clear interiors
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    for (const key of this.exploredTileSet) {
      const comma = key.indexOf(',');
      if (comma < 0) continue;
      const c = Number(key.slice(0, comma));
      const r = Number(key.slice(comma + 1));
      ctx.fillRect(c * px - 3, r * px - 3, px + 6, px + 6);
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 1)';
    for (const key of this.exploredTileSet) {
      const comma = key.indexOf(',');
      if (comma < 0) continue;
      const c = Number(key.slice(0, comma));
      const r = Number(key.slice(comma + 1));
      ctx.fillRect(c * px, r * px, px, px);
    }

    ctx.globalCompositeOperation = 'source-over';
    this.shroudTexture.needsUpdate = true;
  }

  private syncShroudVisibility(): void {
    if (!this.shroudMesh) return;
    // Temporarily lift shroud while Map Editor overlay or Passability Debug is active so designers can edit freely
    this.shroudMesh.visible =
      this.fogOfWarActive &&
      !this.isEditorOverlayActive &&
      !this.editorPassabilityDebug;
  }

  private isTileRevealed(col: number, row: number): boolean {
    if (
      !this.fogOfWarActive ||
      this.isEditorOverlayActive ||
      this.editorPassabilityDebug
    ) {
      return true;
    }
    return this.exploredTileSet.has(this.coordKey(col, row));
  }

  private isPOIRevealed(entry: POIVisualEntry): boolean {
    if (
      !this.fogOfWarActive ||
      this.isEditorOverlayActive ||
      this.editorPassabilityDebug
    ) {
      return true;
    }
    if (this.exploredTileSet.has(this.coordKey(entry.poi.col, entry.poi.row))) {
      return true;
    }
    for (const fk of entry.footprintKeys) {
      if (this.exploredTileSet.has(fk)) return true;
    }
    return false;
  }

  // ============================================================================
  // Terrain Grid Instances, Scenery & Monster ZOC Overlays
  // ============================================================================

  private buildTerrainTiles(
    tiles: OverworldTileConfig[],
    pois: OverworldPOISnapshot[],
    rebuildScenery: boolean
  ): void {
    this.instanceToMeta.clear();
    this.coordToInstance.clear();
    if (rebuildScenery) {
      this.clearGroup(this.terrainDecorGroup);
    }

    const hasStaticMap = Boolean(this.currentSnapshot?.staticMapUrl);
    const tileLookup = new Map<string, OverworldTileConfig>();
    for (const t of tiles) {
      tileLookup.set(this.coordKey(t.col, t.row), t);
    }

    const poiOccupiedCoords = new Set<string>();
    if (rebuildScenery) {
      for (const p of pois) {
        poiOccupiedCoords.add(this.coordKey(p.col, p.row));
        if (p.type === 'town') {
          poiOccupiedCoords.add(this.coordKey(p.col, p.row - 1));
        }
      }
    }

    const dummy = new THREE.Object3D();
    const borderDummy = new THREE.Object3D();
    const debugDummy = new THREE.Object3D();
    let instanceId = 0;

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const key = this.coordKey(col, row);
        const cfg = tileLookup.get(key);
        const terrain: OverworldTerrainType = cfg?.terrain ?? 'grass';
        const isBuildingFootprint = this.buildingCollisionSet.has(key);
        const isZoc = this.zocByCoordKey.has(key);
        const passable =
          !isBuildingFootprint &&
          (cfg?.passable ?? (terrain !== 'mountain' && terrain !== 'water'));
        const moveCost = cfg?.moveCost ?? 1;

        const hex = offsetToAxialRender(col, row);
        const world = this.squareToWorld(col, row);

        dummy.position.set(world.x, -this.tileHeight * 0.5, world.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.tileInstancedMesh.setMatrixAt(instanceId, dummy.matrix);

        borderDummy.position.set(world.x, 0.012, world.z);
        borderDummy.rotation.set(0, 0, 0);
        borderDummy.scale.set(1, 1, 1);
        borderDummy.updateMatrix();
        this.gridBorderInstancedMesh.setMatrixAt(instanceId, borderDummy.matrix);

        debugDummy.position.set(world.x, 0.024, world.z);
        debugDummy.rotation.set(0, 0, 0);
        debugDummy.scale.set(1, 1, 1);
        debugDummy.updateMatrix();
        this.passabilityDebugMesh.setMatrixAt(instanceId, debugDummy.matrix);

        const meta: OverworldTileMeta = {
          instanceId,
          col,
          row,
          hex,
          worldX: world.x,
          worldZ: world.z,
          terrain,
          passable,
          isBuildingFootprint,
          isZoc,
          moveCost,
        };
        this.instanceToMeta.set(instanceId, meta);
        this.coordToInstance.set(key, instanceId);

        // On Broken Alliance (staticMapUrl), trees & mountains are already baked into broken_alliance_static.png;
        // only spawn scenery billboards on non-static maps OR tiles newly painted by the user in Map Editor!
        if (
          rebuildScenery &&
          !poiOccupiedCoords.has(key) &&
          (!hasStaticMap || this.editedStaticTileKeys.has(key))
        ) {
          this.buildHoMM2TerrainScenery(meta);
        }

        instanceId++;
      }
    }

    this.tileInstancedMesh.instanceMatrix.needsUpdate = true;
    this.gridBorderInstancedMesh.instanceMatrix.needsUpdate = true;
    this.passabilityDebugMesh.instanceMatrix.needsUpdate = true;
    this.refreshAllTileColors();
    if (this.editorPassabilityDebug) {
      this.refreshPassabilityDebugColors();
    }
  }

  private createBillboardSpriteMesh(
    textureUrl: string,
    width: number,
    height: number,
    renderOrder: number
  ): THREE.Mesh {
    const tex = this.getPixelTexture(textureUrl);
    const geo = new THREE.PlaneGeometry(width, height);
    geo.translate(0, height * 0.5, 0);

    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.12,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = this.spriteTiltX;
    mesh.renderOrder = renderOrder;
    mesh.raycast = NOOP_RAYCAST;
    return mesh;
  }

  private buildHoMM2TerrainScenery(meta: OverworldTileMeta): void {
    const baseOrder = 50 + meta.row * 20 + meta.col;

    if (meta.terrain === 'forest') {
      const isCorruptedZone = meta.col >= this.cols - 4 && meta.row >= 4;
      let spriteUrl = '/assets/homm2/sprites/forest_deciduous.png';
      let w = this.tileSize * 1.48;
      let h = this.tileSize * 1.48;

      if (isCorruptedZone) {
        spriteUrl = '/assets/homm2/sprites/forest_dead.png';
        w = this.tileSize * 1.5;
        h = this.tileSize * 1.5;
      } else if ((meta.col + meta.row) % 3 === 0) {
        spriteUrl = '/assets/homm2/sprites/forest_pine.png';
        w = this.tileSize * 1.45;
        h = this.tileSize * 1.45;
      } else if ((meta.col + meta.row) % 2 === 1) {
        spriteUrl = '/assets/homm2/sprites/tree_deciduous.png';
        w = this.tileSize * 1.15;
        h = this.tileSize * 1.45;
      }

      const treeMesh = this.createBillboardSpriteMesh(spriteUrl, w, h, baseOrder);
      treeMesh.position.set(meta.worldX, 0.02, meta.worldZ + 0.12);
      this.terrainDecorGroup.add(treeMesh);
    } else if (meta.terrain === 'mountain') {
      const isVolcanic = meta.col >= this.cols - 3 && meta.row >= 4;
      let spriteUrl = '/assets/homm2/sprites/mountain_grass_large.png';
      let w = this.tileSize * 1.85;
      let h = this.tileSize * 1.42;

      if (isVolcanic) {
        spriteUrl = '/assets/homm2/sprites/mountain_lava_large.png';
        w = this.tileSize * 1.9;
        h = this.tileSize * 1.45;
      } else if ((meta.col + meta.row) % 2 === 1) {
        spriteUrl = '/assets/homm2/sprites/mountain_grass_small.png';
        w = this.tileSize * 1.55;
        h = this.tileSize * 1.35;
      }

      const mtnMesh = this.createBillboardSpriteMesh(spriteUrl, w, h, baseOrder);
      mtnMesh.position.set(meta.worldX, 0.02, meta.worldZ + 0.18);
      this.terrainDecorGroup.add(mtnMesh);
    }
  }

  private refreshPassabilityDebugColors(): void {
    if (!this.passabilityDebugMesh) return;
    for (const [instanceId, meta] of this.instanceToMeta.entries()) {
      if (meta.isBuildingFootprint) {
        this.passabilityDebugMesh.setColorAt(instanceId, this.colorDebugFootprint);
      } else if (!meta.passable) {
        this.passabilityDebugMesh.setColorAt(instanceId, this.colorDebugBlocked);
      } else if (meta.isZoc) {
        this.passabilityDebugMesh.setColorAt(instanceId, this.colorDebugZoc);
      } else {
        this.passabilityDebugMesh.setColorAt(instanceId, this.colorDebugPassable);
      }
    }
    if (this.passabilityDebugMesh.instanceColor) {
      this.passabilityDebugMesh.instanceColor.needsUpdate = true;
    }
  }

  private refreshAllTileColors(): void {
    for (const instanceId of this.instanceToMeta.keys()) {
      this.updateSingleTileColor(instanceId);
    }
    this.markTileColorsDirty();
  }

  private updateSingleTileColor(instanceId: number): void {
    const meta = this.instanceToMeta.get(instanceId);
    if (!meta) return;

    if (this.hoveredInstanceId === instanceId) {
      const hoverCol = meta.passable
        ? this.colorHoverPassable
        : this.colorHoverBlocked;
      this.gridBorderInstancedMesh.setColorAt(instanceId, hoverCol);
      return;
    }

    if (
      (this.isEditorOverlayActive || this.editorPassabilityDebug) &&
      meta.isBuildingFootprint
    ) {
      this.gridBorderInstancedMesh.setColorAt(instanceId, this.colorGridFootprint);
      return;
    }

    if (meta.isZoc && this.isTileRevealed(meta.col, meta.row)) {
      this.gridBorderInstancedMesh.setColorAt(
        instanceId,
        this.isEditorOverlayActive || this.editorPassabilityDebug
          ? this.colorGridZocBright
          : this.colorGridZocSubtle
      );
      return;
    }

    this.gridBorderInstancedMesh.setColorAt(instanceId, this.colorGridNormal);
  }

  private markTileColorsDirty(): void {
    if (this.gridBorderInstancedMesh.instanceColor) {
      this.gridBorderInstancedMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Renders subtle crimson Monster ZOC threat quads when hovering near a monster
   * (or all visible ZOC tiles brightly when Editor Overlay / Passability Debug is active).
   */
  private rebuildZOCOverlays(force = false): void {
    const showAllEditor = this.isEditorOverlayActive || this.editorPassabilityDebug;
    const activeMonsterIds = new Set<string>();

    if (showAllEditor) {
      for (const mId of this.zocTilesByMonster.keys()) {
        activeMonsterIds.add(mId);
      }
    } else if (this.hoveredCoord) {
      const hc = this.hoveredCoord.col;
      const hr = this.hoveredCoord.row;
      const directMId = this.zocByCoordKey.get(this.coordKey(hc, hr));
      if (directMId) {
        activeMonsterIds.add(directMId);
      }
      const hoveredPoiId = this.poiByCoordKey.get(this.coordKey(hc, hr));
      if (hoveredPoiId && this.zocTilesByMonster.has(hoveredPoiId)) {
        activeMonsterIds.add(hoveredPoiId);
      }
      for (const [mId, entry] of this.poiEntries.entries()) {
        if (entry.poi.type !== 'enemy_army' || entry.poi.defeated) continue;
        if (
          Math.abs(entry.poi.col - hc) <= 2 &&
          Math.abs(entry.poi.row - hr) <= 2
        ) {
          activeMonsterIds.add(mId);
        }
      }
    }

    const sig = `${showAllEditor ? 1 : 0}:${Array.from(activeMonsterIds).sort().join(',')}`;
    if (!force && sig === this.lastHoveredZocSig) return;
    this.lastHoveredZocSig = sig;

    this.clearGroup(this.zocOverlayGroup);
    if (activeMonsterIds.size === 0) return;

    const drawnCoords = new Set<string>();
    for (const mId of activeMonsterIds) {
      const list = this.zocTilesByMonster.get(mId);
      if (!list) continue;
      for (const zt of list) {
        if (!this.isTileRevealed(zt.col, zt.row)) continue;
        const k = this.coordKey(zt.col, zt.row);
        if (drawnCoords.has(k)) continue;
        drawnCoords.add(k);

        const mat = new THREE.MeshBasicMaterial({
          color: 0xf43f5e,
          transparent: true,
          opacity: showAllEditor ? 0.28 : 0.2,
          side: THREE.DoubleSide,
          toneMapped: false,
          depthWrite: false,
        });
        const quad = new THREE.Mesh(this.sharedQuadGeo, mat);
        const w = this.squareToWorld(zt.col, zt.row);
        quad.position.set(w.x, 0.028, w.z);
        quad.renderOrder = 260;
        quad.raycast = NOOP_RAYCAST;
        this.zocOverlayGroup.add(quad);
      }
    }
  }

  // ============================================================================
  // HoMM2 Adventure Map Points of Interest (Multi-Tile Hitboxes & 180ms Anim)
  // ============================================================================

  private getPOIInteractiveHitboxOffsets(
    poi: OverworldPOISnapshot
  ): Array<{ dCol: number; dRow: number }> {
    const isSiegeCastle = poi.id.startsWith('siege_castle_');
    if (poi.type === 'town' || isSiegeCastle) {
      // 5x4 HoMM2 Castle footprint anchored at bottom-center gate (0, 0)
      const out: Array<{ dCol: number; dRow: number }> = [];
      for (let dr = -3; dr <= 0; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          if (dc !== 0 || dr !== 0) out.push({ dCol: dc, dRow: dr });
        }
      }
      return out;
    }

    if (poi.spriteVariant === 'windmill') {
      // 3x3 Spinning Windmill anchored at bottom-center door (0, 0)
      const out: Array<{ dCol: number; dRow: number }> = [];
      for (let dr = -2; dr <= 0; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dc !== 0 || dr !== 0) out.push({ dCol: dc, dRow: dr });
        }
      }
      return out;
    }

    if (poi.spriteVariant === 'observatory') {
      // 2x3 Redwood Observation Watchtower
      return [
        { dCol: -1, dRow: 0 },
        { dCol: -1, dRow: -1 },
        { dCol: 0, dRow: -1 },
        { dCol: -1, dRow: -2 },
        { dCol: 0, dRow: -2 },
      ];
    }

    if (poi.type === 'mine_gold' || poi.type === 'mine_crystal') {
      // 3x2 HoMM2 Resource Mine anchored at bottom-center entrance (0, 0)
      return [
        { dCol: -1, dRow: 0 },
        { dCol: 1, dRow: 0 },
        { dCol: -1, dRow: -1 },
        { dCol: 0, dRow: -1 },
        { dCol: 1, dRow: -1 },
      ];
    }

    if (poi.type === 'dwelling') {
      const isSanctuary =
        poi.id.includes('sanctuary') ||
        poi.id.includes('cleric') ||
        poi.dwellingUnitDefId === 'sun_cleric';
      return isSanctuary
        ? [
            { dCol: 1, dRow: 0 },
            { dCol: 0, dRow: -1 },
            { dCol: 1, dRow: -1 },
          ]
        : [
            { dCol: -1, dRow: 0 },
            { dCol: -1, dRow: -1 },
            { dCol: 0, dRow: -1 },
          ];
    }

    if (poi.type === 'shrine_artifact' && !poi.spriteVariant?.startsWith('relic_')) {
      return [{ dCol: -1, dRow: 0 }];
    }

    return getPOIFootprintOffsets(poi);
  }

  private resolveMonsterSpriteKey(poi: OverworldPOISnapshot): MonsterSpriteKey {
    if (poi.monsterSpriteKey) return poi.monsterSpriteKey;

    const difficulty = poi.enemyDifficulty ?? 'Normal';
    if (difficulty === 'Boss') return 'dreadlord';

    const leadUnitId = poi.enemyStacks?.[0]?.unitDefId ?? '';
    const hash = Math.abs(poi.col * 31 + poi.row * 17);

    if (difficulty === 'Elite') {
      if (leadUnitId === 'shadow_stalker') return 'umbral';
      if (leadUnitId === 'sun_cleric') return hash % 2 === 0 ? 'lich' : 'mage';
      const elitePool: MonsterSpriteKey[] = ['cavalry', 'mage', 'lich', 'umbral'];
      return elitePool[hash % elitePool.length];
    }

    if (leadUnitId === 'elven_longbow') return 'archer';
    if (leadUnitId === 'sun_cleric') return 'mage';
    if (leadUnitId === 'shadow_stalker') return 'umbral';
    if (leadUnitId === 'royal_pikeman') {
      return hash % 2 === 0 ? 'pikeman' : 'raider';
    }

    const normalPool: MonsterSpriteKey[] = [
      'pikeman',
      'archer',
      'raider',
      'cavalry',
    ];
    return normalPool[hash % normalPool.length];
  }

  private syncPOIs(pois: OverworldPOISnapshot[]): void {
    this.poiByCoordKey.clear();
    this.animatedPoiEntries.length = 0;

    const incomingIds = new Set(pois.map((p) => p.id));
    for (const [existingId, entry] of Array.from(this.poiEntries.entries())) {
      if (!incomingIds.has(existingId)) {
        this.poiGroup.remove(entry.root);
        this.poiEntries.delete(existingId);
      }
    }

    const primaryEntranceKeys = new Set<string>();
    for (const poi of pois) {
      const isConsumed =
        (poi.type === 'treasure_chest' && (poi.defeated || poi.visited)) ||
        (poi.type === 'enemy_army' && poi.defeated);
      if (!isConsumed) {
        primaryEntranceKeys.add(this.coordKey(poi.col, poi.row));
      }
    }

    const tick180 = Math.max(0, Math.floor(this.animClockSec / 0.18));

    for (const poi of pois) {
      let entry = this.poiEntries.get(poi.id);
      if (
        !entry ||
        entry.poi.col !== poi.col ||
        entry.poi.row !== poi.row ||
        entry.poi.type !== poi.type ||
        entry.poi.spriteVariant !== poi.spriteVariant ||
        entry.poi.monsterSpriteKey !== poi.monsterSpriteKey
      ) {
        if (entry) {
          this.poiGroup.remove(entry.root);
        }
        entry = this.createPOIVisualEntry(poi);
        this.poiEntries.set(poi.id, entry);
        this.poiGroup.add(entry.root);
      } else {
        entry.poi = poi;
      }

      const isConsumed =
        (poi.type === 'treasure_chest' && (poi.defeated || poi.visited)) ||
        (poi.type === 'enemy_army' && poi.defeated);

      if (!isConsumed) {
        // Register multi-tile building hitbox tiles without shadowing any POI's front gate
        for (const fk of entry.footprintKeys) {
          if (!primaryEntranceKeys.has(fk) && !this.poiByCoordKey.has(fk)) {
            this.poiByCoordKey.set(fk, poi.id);
          }
        }
        this.poiByCoordKey.set(this.coordKey(poi.col, poi.row), poi.id);
      }

      if (entry.animKind !== 'none' || entry.flagMeshes.length > 0) {
        this.animatedPoiEntries.push(entry);
      }

      this.updatePOIVisualState(entry, tick180);
    }
  }

  private createPOIVisualEntry(poi: OverworldPOISnapshot): POIVisualEntry {
    const root = new THREE.Group();
    root.name = `POI_${poi.id}`;
    root.userData.poiId = poi.id;

    const world = this.squareToWorld(poi.col, poi.row);
    root.position.set(world.x, 0, world.z);

    const isBakedStatic =
      Boolean(this.currentSnapshot?.staticMapUrl) &&
      this.initialStaticPoiIdentities.has(this.poiStaticIdentity(poi));
    const isSiegeCastle = poi.id.startsWith('siege_castle_');

    // 1. Subtle HoMM2 entrance threshold ring on the interactive Action Tile (poi.col, poi.row)
    const gateGeo = new THREE.RingGeometry(0.42, 0.56, 4);
    gateGeo.rotateZ(Math.PI / 4);
    gateGeo.rotateX(-Math.PI / 2);
    const gateMat = new THREE.MeshBasicMaterial({
      color: poi.type === 'enemy_army' ? 0xef4444 : 0xfacc15,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      toneMapped: false,
      depthWrite: false,
    });
    const gateMesh = new THREE.Mesh(gateGeo, gateMat);
    gateMesh.position.set(0, 0.018, 0);
    gateMesh.raycast = NOOP_RAYCAST;
    root.add(gateMesh);

    // 2. Multi-Tile Invisible Hitbox Pick Mesh covering full building footprint
    const hitboxOffsets = this.getPOIInteractiveHitboxOffsets(poi);
    const footprintKeys: string[] = [];
    let minDCol = 0;
    let maxDCol = 0;
    let minDRow = 0;
    let maxDRow = 0;
    for (const { dCol, dRow } of hitboxOffsets) {
      const fc = poi.col + dCol;
      const fr = poi.row + dRow;
      if (fc >= 0 && fc < this.cols && fr >= 0 && fr < this.rows) {
        footprintKeys.push(this.coordKey(fc, fr));
      }
      if (dCol < minDCol) minDCol = dCol;
      if (dCol > maxDCol) maxDCol = dCol;
      if (dRow < minDRow) minDRow = dRow;
      if (dRow > maxDRow) maxDRow = dRow;
    }

    const spanCols = maxDCol - minDCol + 1;
    const spanRows = maxDRow - minDRow + 1;
    const pickGeo = new THREE.BoxGeometry(
      spanCols * this.tileSize * 0.96,
      2.3,
      spanRows * this.tileSize * 0.96
    );
    const pickMat = new THREE.MeshBasicMaterial({ visible: false });
    const pickMesh = new THREE.Mesh(pickGeo, pickMat);
    pickMesh.position.set(
      ((minDCol + maxDCol) * 0.5) * this.tileSize,
      1.15,
      ((minDRow + maxDRow) * 0.5) * this.tileSize
    );
    pickMesh.userData.poiId = poi.id;
    root.add(pickMesh);

    const headAnchor = new THREE.Object3D();
    headAnchor.position.set(0, 1.85, 0);
    root.add(headAnchor);

    const renderOrder = 80 + poi.row * 20 + poi.col;
    const flagMeshes: THREE.Mesh[] = [];
    let mainBillboard: THREE.Mesh | undefined;
    let animKind: POIAnimKind = 'none';
    let monsterKey: MonsterSpriteKey | undefined;

    const addOwnershipFlag = (offsetX: number, offsetY: number, offsetZ: number) => {
      const flag = this.createBillboardSpriteMesh(
        '/assets/homm2/sprites/flag_neutral.png',
        0.58,
        0.74,
        renderOrder + 4
      );
      flag.position.set(offsetX, offsetY, offsetZ);
      root.add(flag);
      flagMeshes.push(flag);
    };

    // Handle specialized Phase 4 spriteVariant overrides first (Windmill, Campfire, Observatory, Resource Piles, Relics)
    if (poi.spriteVariant === 'windmill') {
      animKind = 'windmill';
      headAnchor.position.set(0, 2.35, -0.25);
      const w = this.tileSize * 2.95;
      const h = w;
      mainBillboard = this.createBillboardSpriteMesh(
        '/assets/homm2/sprites/windmill_0.png',
        w,
        h,
        renderOrder + 2
      );
      mainBillboard.position.set(0, 0.02, 0.35);
      root.add(mainBillboard);
      addOwnershipFlag(0.52, 0.62, 0.32);
    } else if (poi.spriteVariant === 'campfire') {
      animKind = 'campfire';
      headAnchor.position.set(0, 1.4, 0);
      const w = this.tileSize * 1.65;
      const h = w * (48 / 64);
      mainBillboard = this.createBillboardSpriteMesh(
        '/assets/homm2/sprites/campfire_0.png',
        w,
        h,
        renderOrder + 2
      );
      mainBillboard.position.set(-this.tileSize * 0.38, 0.02, 0.22);
      root.add(mainBillboard);
    } else if (poi.spriteVariant === 'observatory') {
      headAnchor.position.set(0, 2.4, -0.2);
      if (!isBakedStatic) {
        const w = this.tileSize * 1.95;
        const h = w * (96 / 64);
        mainBillboard = this.createBillboardSpriteMesh(
          '/assets/homm2/sprites/observatory.png',
          w,
          h,
          renderOrder + 2
        );
        mainBillboard.position.set(-this.tileSize * 0.38, 0.02, 0.28);
        root.add(mainBillboard);
      }
      addOwnershipFlag(0.32, 1.15, 0.25);
    } else if (poi.spriteVariant && poi.spriteVariant.startsWith('pile_')) {
      headAnchor.position.set(0, 1.2, 0);
      const w = this.tileSize * 1.65;
      const h = w * (32 / 64);
      mainBillboard = this.createBillboardSpriteMesh(
        `/assets/homm2/sprites/${poi.spriteVariant}.png`,
        w,
        h,
        renderOrder + 1
      );
      mainBillboard.position.set(-this.tileSize * 0.38, 0.02, 0.22);
      root.add(mainBillboard);
    } else if (poi.spriteVariant && poi.spriteVariant.startsWith('relic_')) {
      headAnchor.position.set(0, 1.35, 0);
      const w = this.tileSize * 1.65;
      const h = w * (32 / 64);
      mainBillboard = this.createBillboardSpriteMesh(
        `/assets/homm2/sprites/${poi.spriteVariant}.png`,
        w,
        h,
        renderOrder + 2
      );
      mainBillboard.position.set(-this.tileSize * 0.38, 0.02, 0.22);
      root.add(mainBillboard);
    } else {
      switch (poi.type) {
        case 'town': {
          headAnchor.position.set(0, 2.55, -0.2);
          if (!isBakedStatic) {
            const w = this.tileSize * 2.85;
            const h = w * (128 / 160);
            mainBillboard = this.createBillboardSpriteMesh(
              '/assets/homm2/sprites/castle_knight.png',
              w,
              h,
              renderOrder + 2
            );
            mainBillboard.position.set(0, 0.02, 0.42);
            root.add(mainBillboard);
          }
          // Twin fluttering ownership banners flanking the Castle gatehouse
          addOwnershipFlag(-0.62, 0.62, 0.28);
          addOwnershipFlag(0.62, 0.62, 0.28);
          break;
        }

        case 'mine_gold':
        case 'mine_crystal': {
          headAnchor.position.set(0, 1.75, 0);
          if (!isBakedStatic) {
            const w = this.tileSize * 1.95;
            const h = w * (64 / 96);
            const url =
              poi.type === 'mine_gold'
                ? '/assets/homm2/sprites/mine_gold.png'
                : '/assets/homm2/sprites/mine_crystal.png';
            mainBillboard = this.createBillboardSpriteMesh(
              url,
              w,
              h,
              renderOrder + 1
            );
            mainBillboard.position.set(-0.18, 0.02, 0.28);
            root.add(mainBillboard);
          }
          addOwnershipFlag(0.38, 0.48, 0.32);
          break;
        }

        case 'dwelling': {
          headAnchor.position.set(0, 1.85, 0);
          if (!isBakedStatic) {
            const isSanctuary =
              poi.id.includes('sanctuary') ||
              poi.id.includes('cleric') ||
              poi.dwellingUnitDefId === 'sun_cleric' ||
              poi.dwellingUnitDefId === 'luminary_cleric';
            const spriteUrl = isSanctuary
              ? '/assets/homm2/sprites/dwelling_sanctuary.png'
              : '/assets/homm2/sprites/dwelling_watchtower.png';
            const w = this.tileSize * 1.5;
            mainBillboard = this.createBillboardSpriteMesh(
              spriteUrl,
              w,
              w,
              renderOrder + 1
            );
            mainBillboard.position.set(0, 0.02, 0.24);
            root.add(mainBillboard);
          }
          addOwnershipFlag(0.45, 0.42, 0.28);
          break;
        }

        case 'shrine_artifact': {
          headAnchor.position.set(0, 1.75, 0);
          if (!isBakedStatic) {
            const w = this.tileSize * 1.75;
            const h = w * (64 / 96);
            mainBillboard = this.createBillboardSpriteMesh(
              '/assets/homm2/sprites/shrine_artifact.png',
              w,
              h,
              renderOrder + 1
            );
            mainBillboard.position.set(-0.15, 0.02, 0.24);
            root.add(mainBillboard);
          }
          break;
        }

        case 'treasure_chest': {
          headAnchor.position.set(0, 1.25, 0);
          const w = this.tileSize * 0.92;
          mainBillboard = this.createBillboardSpriteMesh(
            '/assets/homm2/sprites/treasure_chest.png',
            w,
            w,
            renderOrder + 1
          );
          mainBillboard.position.set(0, 0.02, 0.18);
          root.add(mainBillboard);
          break;
        }

        case 'enemy_army':
        default: {
          if (isSiegeCastle && isBakedStatic) {
            // Rival castles in Broken Alliance already have their castle walls baked into broken_alliance_static.png;
            // render only their twin crimson fluttering ownership flags + multi-tile hitbox!
            headAnchor.position.set(0, 2.55, -0.2);
            addOwnershipFlag(-0.62, 0.62, 0.28);
            addOwnershipFlag(0.62, 0.62, 0.28);
          } else {
            animKind = 'monster';
            const difficulty = poi.enemyDifficulty ?? 'Normal';
            const isBoss = difficulty === 'Boss';
            monsterKey = this.resolveMonsterSpriteKey(poi);
            headAnchor.position.set(0, isBoss ? 2.25 : 1.65, 0);

            if (isBoss && !isBakedStatic) {
              const keepW = this.tileSize * 2.5;
              const keepH = keepW * (128 / 160);
              const keepBillboard = this.createBillboardSpriteMesh(
                '/assets/homm2/sprites/castle_necro.png',
                keepW,
                keepH,
                renderOrder
              );
              keepBillboard.position.set(0, 0.02, 0.15);
              root.add(keepBillboard);
              addOwnershipFlag(-0.55, 0.58, 0.22);
              addOwnershipFlag(0.55, 0.58, 0.22);
            }

            const monsterUrl = `/assets/homm2/sprites/monster_${monsterKey}_0.png`;
            const monSize = isBoss ? this.tileSize * 1.42 : this.tileSize * 1.28;
            mainBillboard = this.createBillboardSpriteMesh(
              monsterUrl,
              monSize,
              monSize,
              renderOrder + 2
            );
            mainBillboard.position.set(0, 0.03, isBoss ? 0.45 : 0.24);
            root.add(mainBillboard);
          }
          break;
        }
      }
    }

    root.traverse((obj) => {
      obj.userData.poiId = poi.id;
    });

    return {
      poi,
      root,
      headAnchor,
      pickMesh,
      gateMesh,
      flagMeshes,
      mainBillboard,
      animKind,
      monsterKey,
      animPhaseOffset: Math.abs(poi.col * 7 + poi.row * 13),
      footprintKeys,
      isSiegeCastle,
    };
  }

  private updatePOIVisualState(entry: POIVisualEntry, tick180 = 0): void {
    const { poi } = entry;

    // Hide unexplored POIs underneath Fog of War Shroud
    if (!this.isPOIRevealed(entry)) {
      entry.root.visible = false;
      return;
    }

    // Remove collected treasure chests, campfires, and resource piles immediately
    if (poi.type === 'treasure_chest' && (poi.defeated || poi.visited)) {
      entry.root.visible = false;
      return;
    }

    // Handle defeated enemy armies & conquered rival siege castles
    if (poi.type === 'enemy_army' && poi.defeated) {
      if (entry.isSiegeCastle && entry.flagMeshes.length > 0) {
        entry.root.visible = true;
        entry.gateMesh.visible = false;
        const flagFrame = tick180 & 3;
        const blueTex = this.getPixelTexture(
          `/assets/homm2/sprites/flag_blue_${flagFrame}.png`
        );
        for (const fm of entry.flagMeshes) {
          const mat = fm.material as THREE.MeshBasicMaterial;
          if (mat.map !== blueTex) {
            mat.map = blueTex;
            mat.needsUpdate = true;
          }
        }
      } else {
        entry.root.visible = false;
      }
      return;
    }

    entry.root.visible = true;
    entry.gateMesh.visible = true;

    const frame4 = (tick180 + entry.animPhaseOffset) & 3;

    // 1. Update Fluttering Ownership Flags (4 frames @ 180ms, or crisp static neutral flag)
    if (entry.flagMeshes.length > 0) {
      const effectiveOwner =
        poi.type === 'enemy_army' ? 'enemy' : poi.owner;
      const flagUrl =
        effectiveOwner === 'player'
          ? `/assets/homm2/sprites/flag_blue_${frame4}.png`
          : effectiveOwner === 'enemy'
            ? `/assets/homm2/sprites/flag_red_${frame4}.png`
            : '/assets/homm2/sprites/flag_neutral.png';
      const tex = this.getPixelTexture(flagUrl);
      for (const fm of entry.flagMeshes) {
        const mat = fm.material as THREE.MeshBasicMaterial;
        if (mat.map !== tex) {
          mat.map = tex;
          mat.needsUpdate = true;
        }
      }
    }

    // 2. Update 6-Frame Monsters, 4-Frame Spinning Windmills & 4-Frame Crackling Campfires
    if (entry.mainBillboard) {
      let nextTexUrl: string | null = null;
      if (entry.animKind === 'monster' && entry.monsterKey) {
        const monFrame = (tick180 + entry.animPhaseOffset) % 6;
        nextTexUrl = `/assets/homm2/sprites/monster_${entry.monsterKey}_${monFrame}.png`;
      } else if (entry.animKind === 'windmill') {
        nextTexUrl = `/assets/homm2/sprites/windmill_${tick180 & 3}.png`;
      } else if (entry.animKind === 'campfire') {
        nextTexUrl = `/assets/homm2/sprites/campfire_${frame4}.png`;
      }

      if (nextTexUrl) {
        const mat = entry.mainBillboard.material as THREE.MeshBasicMaterial;
        const tex = this.getPixelTexture(nextTexUrl);
        if (mat.map !== tex) {
          mat.map = tex;
          mat.needsUpdate = true;
        }
      }
    }
  }

  // ============================================================================
  // HoMM2 Mounted Knight Hero Sprite (9-Frame Gallop: Frame 0 Idle, 1..8 Gallop)
  // ============================================================================

  private syncHero(hero: HeroSnapshot): void {
    if (!this.heroRoot) {
      this.buildHeroSprite();
    }

    if (this.heroWaypoints.length === 0 && this.heroRoot) {
      const world = this.squareToWorld(hero.col, hero.row);
      this.heroRoot.position.set(world.x, 0.03, world.z);
      this.updateHeroSpriteFrame(this.heroDirection, 0, hero.row, hero.col);
    }
  }

  private buildHeroSprite(): void {
    this.clearGroup(this.heroGroup);

    this.heroRoot = new THREE.Group();
    this.heroRoot.name = 'HoMM2MountedHero';

    const ringGeo = new THREE.RingGeometry(0.45, 0.62, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.heroSelectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.heroSelectionRing.position.set(0, 0.015, 0);
    this.heroSelectionRing.raycast = NOOP_RAYCAST;
    this.heroRoot.add(this.heroSelectionRing);

    const size = this.tileSize * 1.55;
    const geo = new THREE.PlaneGeometry(size, size);
    geo.translate(0, size * 0.5, 0);

    this.heroSpriteMat = new THREE.MeshBasicMaterial({
      map: this.getPixelTexture('/assets/homm2/hero/knight_E_0.png'),
      transparent: true,
      alphaTest: 0.12,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.heroSpriteMesh = new THREE.Mesh(geo, this.heroSpriteMat);
    this.heroSpriteMesh.rotation.x = this.spriteTiltX;
    this.heroSpriteMesh.position.set(0, 0, 0.24);
    this.heroSpriteMesh.renderOrder = 350;
    this.heroSpriteMesh.raycast = NOOP_RAYCAST;
    this.heroRoot.add(this.heroSpriteMesh);

    this.heroHeadAnchor = new THREE.Object3D();
    this.heroHeadAnchor.position.set(0, 1.95, 0);
    this.heroRoot.add(this.heroHeadAnchor);

    this.heroGroup.add(this.heroRoot);
  }

  private updateHeroSpriteFrame(
    dir: CompassDir,
    frame: number,
    row = 2,
    col = 2
  ): void {
    this.heroDirection = dir;
    this.heroAnimFrame = Math.max(0, Math.min(8, frame));
    if (this.heroSpriteMat) {
      const tex = this.getPixelTexture(
        `/assets/homm2/hero/knight_${this.heroDirection}_${this.heroAnimFrame}.png`
      );
      if (this.heroSpriteMat.map !== tex) {
        this.heroSpriteMat.map = tex;
        this.heroSpriteMat.needsUpdate = true;
      }
    }
    if (this.heroSpriteMesh) {
      this.heroSpriteMesh.renderOrder = 120 + Math.round(row) * 20 + Math.round(col);
    }
  }

  public rebuildAllRigs(): void {
    if (!this.currentSnapshot) return;
    this.syncPOIs(this.currentSnapshot.pois);
    this.syncHero(this.currentSnapshot.hero);
  }

  public animateHeroAlongPath(path: AxialCoord[], _finalHex?: AxialCoord): void {
    if (!this.heroRoot || !path || path.length === 0) return;

    const waypoints: WorldVec3[] = [];
    for (const stepHex of path) {
      const { col, row } = axialToOffsetRender(stepHex);
      const w = this.squareToWorld(col, row);
      waypoints.push({ x: w.x, y: 0.03, z: w.z });
    }

    if (waypoints.length === 0) return;
    this.heroWaypoints = waypoints;
    this.heroWaypointIndex = 0;
    this.heroAnimTimer = 0;
  }

  public isHeroAnimating(): boolean {
    return this.heroWaypoints.length > 0;
  }

  // ============================================================================
  // Hover Highlight & Authentic HoMM2 Green Route Arrows (ROUTE.ICN)
  // ============================================================================

  public setHoveredTile(
    col: number | null,
    row: number | null,
    previewPath?: AxialCoord[],
    reachableCount?: number
  ): void {
    let nextInstanceId: number | null = null;
    if (col !== null && row !== null) {
      this.hoveredCoord = { col, row };
      const id = this.coordToInstance.get(this.coordKey(col, row));
      if (id !== undefined) {
        nextInstanceId = id;
      }
    } else {
      this.hoveredCoord = null;
    }

    if (this.hoveredInstanceId !== nextInstanceId) {
      const prevId = this.hoveredInstanceId;
      this.hoveredInstanceId = nextInstanceId;
      if (prevId !== null) this.updateSingleTileColor(prevId);
      if (nextInstanceId !== null) this.updateSingleTileColor(nextInstanceId);
      this.markTileColorsDirty();
    }

    this.rebuildZOCOverlays(false);
    this.rebuildPathPreview(previewPath, reachableCount);
  }

  public setHoveredHex(
    hex: AxialCoord | null,
    previewPath?: AxialCoord[],
    reachableCount?: number
  ): void {
    if (!hex) {
      this.setHoveredTile(null, null, previewPath, reachableCount);
      return;
    }
    const offset = axialToOffsetRender(hex);
    this.setHoveredTile(offset.col, offset.row, previewPath, reachableCount);
  }

  private rebuildPathPreview(
    previewPath?: AxialCoord[],
    reachableCount?: number
  ): void {
    this.clearGroup(this.pathPreviewGroup);
    this.previewArrowMeshes.length = 0;

    if (!previewPath || previewPath.length === 0 || !this.currentSnapshot) {
      return;
    }

    const maxReachable = reachableCount ?? previewPath.length;
    const heroCol = this.currentSnapshot.hero.col;
    const heroRow = this.currentSnapshot.hero.row;

    const chain: Array<{ col: number; row: number }> = [
      { col: heroCol, row: heroRow },
    ];
    for (const stepHex of previewPath) {
      const off = axialToOffsetRender(stepHex);
      if (
        chain.length === 1 &&
        off.col === heroCol &&
        off.row === heroRow
      ) {
        continue;
      }
      chain.push(off);
    }

    if (chain.length < 2) return;

    for (let i = 1; i < chain.length; i++) {
      const prev = chain[i - 1];
      const curr = chain[i];
      const isDestination = i === chain.length - 1;
      const isReachableThisTurn = i <= maxReachable;

      let spriteUrl = '/assets/homm2/route/route_0.png';
      if (!isDestination) {
        const next = chain[i + 1];
        const fromDir = stepToCompassDir(prev.col, prev.row, curr.col, curr.row);
        const toDir = stepToCompassDir(curr.col, curr.row, next.col, next.row);
        const routeIdx = getHoMM2RouteSpriteIndex(fromDir, toDir);
        spriteUrl = `/assets/homm2/route/route_${routeIdx}.png`;
      }

      const tex = this.getPixelTexture(spriteUrl);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: isReachableThisTurn ? 0xffffff : 0xff6b6b,
        transparent: true,
        alphaTest: 0.08,
        side: THREE.DoubleSide,
        toneMapped: false,
        depthWrite: false,
        depthTest: false,
      });

      const world = this.squareToWorld(curr.col, curr.row);
      const arrowMesh = new THREE.Mesh(this.sharedArrowGeo, mat);
      arrowMesh.position.set(world.x, 0.045, world.z);
      arrowMesh.renderOrder = 2600 + i;
      arrowMesh.raycast = NOOP_RAYCAST;
      this.pathPreviewGroup.add(arrowMesh);
      this.previewArrowMeshes.push(arrowMesh);
    }
  }

  // ============================================================================
  // Raycasting & Screen Projections
  // ============================================================================

  public raycastOverworld(
    clientX: number,
    clientY: number,
    camera: THREE.Camera,
    canvas: HTMLCanvasElement
  ): OverworldRaycastHit | null {
    if (!this.overworldGroup.visible) return null;

    const rect = canvas.getBoundingClientRect();
    const width = rect.width || 1;
    const height = rect.height || 1;

    this.pointerNDC.x = ((clientX - rect.left) / width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNDC, camera);

    const tileHits = this.raycaster.intersectObject(this.tileInstancedMesh, false);
    if (tileHits.length > 0 && tileHits[0].instanceId !== undefined) {
      const meta = this.instanceToMeta.get(tileHits[0].instanceId);
      if (meta) {
        const rawPoiId =
          this.poiByCoordKey.get(this.coordKey(meta.col, meta.row)) ?? null;
        const poiEntry = rawPoiId ? this.poiEntries.get(rawPoiId) : undefined;
        const visiblePoiEntry =
          poiEntry && this.isPOIRevealed(poiEntry) ? poiEntry : undefined;

        // In normal gameplay, clicking or hovering anywhere on a multi-tile Castle/Mine/Dwelling/Windmill
        // routes cleanly to its front entrance (poi.col, poi.row)! In Map Editor mode, keep exact tile coords.
        if (visiblePoiEntry && !this.isEditorOverlayActive) {
          return {
            col: visiblePoiEntry.poi.col,
            row: visiblePoiEntry.poi.row,
            hex: { ...visiblePoiEntry.poi.hex },
            poiId: visiblePoiEntry.poi.id,
          };
        }

        return {
          col: meta.col,
          row: meta.row,
          hex: { ...meta.hex },
          poiId: visiblePoiEntry ? visiblePoiEntry.poi.id : null,
        };
      }
    }

    const poiPickMeshes: THREE.Object3D[] = [];
    for (const entry of this.poiEntries.values()) {
      if (entry.root.visible && !(entry.poi.type === 'enemy_army' && entry.poi.defeated)) {
        poiPickMeshes.push(entry.pickMesh);
      }
    }

    if (poiPickMeshes.length > 0) {
      const poiHits = this.raycaster.intersectObjects(poiPickMeshes, false);
      if (poiHits.length > 0) {
        const hitPoiId = poiHits[0].object.userData?.poiId as string | undefined;
        if (hitPoiId) {
          const poiEntry = this.poiEntries.get(hitPoiId);
          if (poiEntry && this.isPOIRevealed(poiEntry)) {
            return {
              col: poiEntry.poi.col,
              row: poiEntry.poi.row,
              hex: { ...poiEntry.poi.hex },
              poiId: poiEntry.poi.id,
            };
          }
        }
      }
    }

    return null;
  }

  public getPOIScreenProjections(
    sceneManager: SceneManager
  ): Array<{ poi: OverworldPOISnapshot; x: number; y: number; visible: boolean }> {
    const results: Array<{
      poi: OverworldPOISnapshot;
      x: number;
      y: number;
      visible: boolean;
    }> = [];

    if (!this.overworldGroup.visible) return results;

    for (const entry of this.poiEntries.values()) {
      if (!entry.root.visible) continue;
      if (entry.poi.type === 'enemy_army' && entry.poi.defeated) continue;
      entry.headAnchor.getWorldPosition(this.scratchVec);
      const proj = sceneManager.projectToScreen(this.scratchVec);
      results.push({
        poi: entry.poi,
        x: proj.x,
        y: proj.y,
        visible: proj.visible,
      });
    }

    return results;
  }

  public getHeroScreenProjection(
    sceneManager: SceneManager
  ): { x: number; y: number; visible: boolean } | null {
    if (!this.overworldGroup.visible || !this.heroHeadAnchor) return null;
    this.heroHeadAnchor.getWorldPosition(this.scratchVec);
    return sceneManager.projectToScreen(this.scratchVec);
  }

  public getHeroWorldPosition(
    outVec: THREE.Vector3 = this.scratchVec
  ): THREE.Vector3 {
    if (this.heroRoot) {
      outVec.copy(this.heroRoot.position);
    } else {
      outVec.set(0, 0, 0);
    }
    return outVec;
  }

  public hexToWorld3D(hex: AxialCoord, y = 0): THREE.Vector3 {
    const off = axialToOffsetRender(hex);
    const w = this.squareToWorld(off.col, off.row);
    return new THREE.Vector3(w.x, y, w.z);
  }

  // ============================================================================
  // Frame Update Loop (9-Frame Hero Gallop & 180ms Synchronized Map Animations)
  // ============================================================================

  public update(dtSec: number): void {
    if (!this.overworldGroup.visible) return;

    const nowSec = performance.now() * 0.001;

    // 1. Update HoMM2 Mounted Knight Hero 8-Directional 9-Frame Gallop (Frames 1..8 @ 45ms, Frame 0 Idle)
    if (this.heroRoot) {
      if (this.heroWaypoints.length > 0) {
        const targetWp = this.heroWaypoints[this.heroWaypointIndex];
        const pos = this.heroRoot.position;
        const dx = targetWp.x - pos.x;
        const dz = targetWp.z - pos.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.01) {
          const dir = this.vectorToCompassDir(dx, dz);
          this.heroAnimTimer += dtSec;
          const gallopFrame = 1 + (Math.floor(this.heroAnimTimer / 0.045) % 8);
          const approxRow = pos.z / this.tileSize + (this.rows - 1) * 0.5;
          const approxCol = pos.x / this.tileSize + (this.cols - 1) * 0.5;
          this.updateHeroSpriteFrame(dir, gallopFrame, approxRow, approxCol);
        }

        const stepDist = this.heroMoveSpeed * dtSec;
        if (dist <= stepDist) {
          pos.set(targetWp.x, 0.03, targetWp.z);
          this.heroWaypointIndex++;
          if (this.heroWaypointIndex >= this.heroWaypoints.length) {
            this.heroWaypoints = [];
            this.heroWaypointIndex = 0;
            const finalRow = this.currentSnapshot?.hero.row ?? 2;
            const finalCol = this.currentSnapshot?.hero.col ?? 2;
            this.updateHeroSpriteFrame(this.heroDirection, 0, finalRow, finalCol);
          }
        } else {
          pos.x += (dx / dist) * stepDist;
          pos.z += (dz / dist) * stepDist;
          pos.y = 0.03;
        }

        // Gently pan/follow camera if Hero rides near the edge of the viewport on large maps
        if (this.sceneManager && this.sceneManager.getCameraMode() === 'OVERWORLD') {
          const screenProj = this.sceneManager.projectToScreen(pos);
          const cw = this.sceneManager.canvas.clientWidth || window.innerWidth || 1280;
          const ch = this.sceneManager.canvas.clientHeight || window.innerHeight || 720;
          if (
            !screenProj.visible ||
            screenProj.x < cw * 0.22 ||
            screenProj.x > cw * 0.78 ||
            screenProj.y < ch * 0.22 ||
            screenProj.y > ch * 0.72
          ) {
            this.sceneManager.panCameraToWorld(pos.x, pos.z, false);
          }
        }
      }

      if (this.heroSelectionRing) {
        const pulse = 1 + Math.sin(nowSec * 4.0) * 0.06;
        this.heroSelectionRing.scale.set(pulse, pulse, 1);
      }
    }

    // 2. Synchronized 180ms (5.5 FPS) HoMM2 Adventure Map Clock for Monsters (6f), Windmills (4f), Campfires (4f), Flags (4f)
    this.animClockSec += dtSec;
    const tick180 = Math.floor(this.animClockSec / 0.18);
    if (tick180 !== this.lastAnimTick180) {
      this.lastAnimTick180 = tick180;
      for (let i = 0; i < this.animatedPoiEntries.length; i++) {
        const entry = this.animatedPoiEntries[i];
        this.updatePOIVisualState(entry, tick180);
      }
    }

    // 3. Update Overworld Shockwave Rings & Burst Particles
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.elapsed += dtSec;
      const t = Math.min(1, sw.elapsed / sw.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      sw.mesh.scale.setScalar(0.15 + ease * sw.maxScale);
      sw.mat.opacity = Math.max(0, (1 - t) * 0.9);
      if (t >= 1) {
        this.overworldVfxGroup.remove(sw.mesh);
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
      }
    }

    for (let i = this.burstParticles.length - 1; i >= 0; i--) {
      const bp = this.burstParticles[i];
      bp.elapsed += dtSec;
      const t = Math.min(1, bp.elapsed / bp.duration);
      bp.vel.y -= 7.8 * dtSec;
      bp.mesh.position.addScaledVector(bp.vel, dtSec);
      bp.mesh.rotation.x += 5 * dtSec;
      bp.mesh.rotation.y += 6 * dtSec;
      bp.mat.opacity = 1 - t;
      if (t >= 1) {
        this.overworldVfxGroup.remove(bp.mesh);
        bp.mat.dispose();
        this.burstParticles.splice(i, 1);
      }
    }

    // 4. Update Ambient Meadow Fireflies & Volcanic Embers (<= 60 motes)
    for (let i = 0; i < this.ambientMotes.length; i++) {
      const mote = this.ambientMotes[i];
      const t = nowSec * mote.speed + mote.phase;
      if (mote.isEmber) {
        const rise = (t * 0.55) % 1.8;
        mote.mesh.position.set(
          mote.baseX + Math.sin(t * 1.7) * 0.35,
          0.2 + rise,
          mote.baseZ + Math.cos(t * 1.3) * 0.35
        );
        (mote.mesh.material as THREE.MeshBasicMaterial).opacity =
          Math.max(0, 1 - rise / 1.8) * 0.85;
      } else {
        mote.mesh.position.set(
          mote.baseX + Math.sin(t) * 0.55,
          mote.baseY + Math.sin(t * 2.1) * 0.22,
          mote.baseZ + Math.cos(t * 0.9) * 0.55
        );
        (mote.mesh.material as THREE.MeshBasicMaterial).opacity =
          0.4 + Math.sin(t * 3.0) * 0.35;
      }
    }

    // 5. Subtle pulse on Destination 'X' marker
    if (this.previewArrowMeshes.length > 0) {
      const destMesh = this.previewArrowMeshes[this.previewArrowMeshes.length - 1];
      const s = 1 + Math.sin(nowSec * 5.2) * 0.07;
      destMesh.scale.set(s, s, 1);
    }
  }

  private vectorToCompassDir(dx: number, dz: number): CompassDir {
    const angle = Math.atan2(dz, dx);
    const octant = Math.round((angle / (Math.PI * 2)) * 8 + 8) % 8;
    const dirs: CompassDir[] = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
    return dirs[octant] ?? 'E';
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0] as THREE.Mesh;
      if (child.material && !Array.isArray(child.material)) {
        const mat = child.material as THREE.MeshBasicMaterial;
        if (!mat.map) {
          mat.dispose();
        }
      }
      group.remove(child);
    }
  }

  public dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    this.poiEntries.clear();
    this.animatedPoiEntries.length = 0;
    if (this.dynamicGroundTexture) {
      this.dynamicGroundTexture.dispose();
    }
    if (this.shroudTexture) {
      this.shroudTexture.dispose();
    }
    this.scene.remove(this.overworldGroup);
  }
}
