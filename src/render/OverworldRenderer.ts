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
  mountain: [68, 75],
  snow: [130, 135],
  swamp: [184, 189],
  corrupted: [246, 251],
  desert: [300, 305],
  dirt: [337, 342],
  beach: [415, 420],
};

interface SpriteOpaqueBounds {
  /** Normalized X offset of opaque pixels' center relative to image center: (cx / w) - 0.5 */
  normCenterX: number;
  /** Normalized Y offset of opaque pixels' center relative to image center: (cy / h) - 0.5 */
  normCenterY: number;
  /** Ratio of transparent padding below the lowest opaque pixel: (h - bottomY) / h */
  bottomPadRatio: number;
}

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
  private readonly spriteOpaqueBoundsCache = new Map<string, SpriteOpaqueBounds>();
  private readonly billboardGeoCache = new Map<string, THREE.PlaneGeometry>();
  private readonly sceneryOpaqueMatCache = new Map<string, THREE.MeshBasicMaterial>();
  private readonly sceneryShadowMatCache = new Map<string, THREE.MeshBasicMaterial>();
  private sceneryInstancedMeshes: THREE.InstancedMesh[] = [];
  private alphaMeasureCanvas: HTMLCanvasElement | null = null;

  private ground32AtlasImg: HTMLImageElement | null = null;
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
  private readonly sharedArrowSize = 1.65 * 0.92;
  private readonly sharedArrowGeo = new THREE.PlaneGeometry(
    1.65 * 0.92,
    1.65 * 0.92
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

  private getPixelTexture(
    url: string,
    repeatX = 1,
    repeatY = 1,
    measureOpaqueBounds = false
  ): THREE.Texture {
    const cacheKey = `${url}_${repeatX}x${repeatY}`;
    let tex = this.textureCache.get(cacheKey);
    if (tex) return tex;

    tex = this.textureLoader.load(url, (loadedTex) => {
      if (
        measureOpaqueBounds ||
        url.includes('/route/route_') ||
        url.includes('treasure_chest') ||
        url.includes('/pile_') ||
        url.includes('/relic_') ||
        url.includes('/campfire_')
      ) {
        const img = loadedTex.image as HTMLImageElement | undefined;
        if (img && img.width > 0 && img.height > 0) {
          const bounds = this.computeOpaqueAlphaBounds(img);
          if (bounds) {
            this.spriteOpaqueBoundsCache.set(url, bounds);
            this.applyLoadedOpaqueBoundsToActiveMeshes(url, bounds);
          }
        }
      }
    });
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

  private computeOpaqueAlphaBounds(
    img: HTMLImageElement
  ): SpriteOpaqueBounds | null {
    if (typeof document === 'undefined') return null;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w <= 0 || h <= 0 || w > 256 || h > 256) return null;

    if (!this.alphaMeasureCanvas) {
      this.alphaMeasureCanvas = document.createElement('canvas');
    }
    if (this.alphaMeasureCanvas.width < w) this.alphaMeasureCanvas.width = w;
    if (this.alphaMeasureCanvas.height < h) this.alphaMeasureCanvas.height = h;

    const ctx = this.alphaMeasureCanvas.getContext('2d', {
      willReadFrequently: true,
    });
    if (!ctx) return null;

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;

    // Threshold >= 200 isolates solid sprite body pixels and ignores semi-transparent .ICN drop shadows (alpha <= 160)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = data[(y * w + x) * 4 + 3];
        if (a >= 200) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) return null;

    const cx = (minX + maxX + 1) * 0.5;
    const cy = (minY + maxY + 1) * 0.5;
    const bottomY = maxY + 1;

    return {
      normCenterX: cx / w - 0.5,
      normCenterY: cy / h - 0.5,
      bottomPadRatio: Math.max(0, (h - bottomY) / h),
    };
  }

  private applyLoadedOpaqueBoundsToActiveMeshes(
    url: string,
    bounds: SpriteOpaqueBounds
  ): void {
    // 1. Live-update any active route arrow / destination 'X' quads using this sprite
    for (const arrowMesh of this.previewArrowMeshes) {
      if (arrowMesh.userData.spriteUrl === url) {
        const wx = arrowMesh.userData.worldX as number;
        const wz = arrowMesh.userData.worldZ as number;
        const offX = bounds.normCenterX * this.sharedArrowSize;
        const offZ = bounds.normCenterY * this.sharedArrowSize;
        arrowMesh.userData.baseOffsetX = offX;
        arrowMesh.userData.baseOffsetZ = offZ;
        arrowMesh.position.set(wx - offX, 0.03, wz - offZ);
      }
    }

    // 2. Live-update any single-tile pickup/campfire billboard awaiting exact horizontal centering
    for (const entry of this.poiEntries.values()) {
      const mb = entry.mainBillboard;
      if (mb && mb.userData.autoCenterSpriteUrl === url) {
        const planeW = mb.userData.planeWidth as number;
        mb.position.x = -bounds.normCenterX * planeW;
      }
    }
  }

  private preloadHoMM2Textures(): void {
    const dirs: CompassDir[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    for (const d of dirs) {
      for (let f = 0; f <= 8; f++) {
        this.getPixelTexture(`/assets/homm2/hero/knight_${d}_${f}.png`);
      }
    }

    this.getPixelTexture('/assets/homm2/route/route_0.png', 1, 1, true);
    for (let idx = 25; idx <= 48; idx++) {
      this.getPixelTexture(`/assets/homm2/route/route_${idx}.png`, 1, 1, true);
    }

    this.getPixelTexture('/assets/homm2/sprites/treasure_chest.png', 1, 1, true);
    this.getPixelTexture('/assets/homm2/sprites/flag_neutral.png');
    for (let f = 0; f < 4; f++) {
      this.getPixelTexture(`/assets/homm2/sprites/flag_blue_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/flag_red_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/windmill_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/campfire_${f}.png`, 1, 1, true);
    }

    // Preload GROUND32.TIL (768x576, 432 32x32 tiles, 24 cols x 18 rows) atlas
    if (typeof Image !== 'undefined') {
      const groundImg = new Image();
      groundImg.src = '/assets/homm2/atlases/ground32.png';
      groundImg.onload = () => {
        this.ground32AtlasImg = groundImg;
        if (this.currentSnapshot) {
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
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const quad = new THREE.Mesh(this.sharedQuadGeo, mat);
      const w = this.squareToWorld(cell.col, cell.row);
      quad.position.set(w.x, 0.026, w.z);
      quad.renderOrder = 210000;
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
    frameSlab.position.set(0, -0.38, 0);
    frameSlab.raycast = NOOP_RAYCAST;
    this.pedestalGroup.add(frameSlab);

    const innerGoldGeo = new THREE.BoxGeometry(mapW + 0.22, 0.58, mapH + 0.22);
    const goldMat = new THREE.MeshBasicMaterial({
      color: 0xd97706,
      toneMapped: false,
    });
    const innerGold = new THREE.Mesh(innerGoldGeo, goldMat);
    innerGold.position.set(0, -0.36, 0);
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
    outerDark.position.set(0, -0.42, 0);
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

    // 1. Authentic HoMM2 Pixel-Art Ground Canvas (seated strictly at y = 0.0 with positive polygonOffset so overlays never Z-fight)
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
    this.groundCanvasMesh.position.set(0, 0.0, 0);
    this.groundCanvasMesh.renderOrder = 0;
    this.groundCanvasMesh.raycast = NOOP_RAYCAST;
    this.terrainGroup.add(this.groundCanvasMesh);

    // 2. Raycast-Only Square Tile InstancedMesh (colorWrite: false, depthWrite: false — 100% raycastable, zero GPU overdraw or Z-fighting!)
    const tileGeo = new THREE.BoxGeometry(
      this.tileSize * 0.99,
      this.tileHeight,
      this.tileSize * 0.99
    );
    const tileMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
    });

    this.tileInstancedMesh = new THREE.InstancedMesh(tileGeo, tileMat, totalTiles);
    this.tileInstancedMesh.name = 'OverworldSquareInstancedMesh';
    this.terrainGroup.add(this.tileInstancedMesh);

    // 3. Square Grid Cell Outlines + Footprint / ZOC / Hover Highlight Frame (y = 0.014)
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
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.gridBorderInstancedMesh = new THREE.InstancedMesh(
      borderGeo,
      borderMat,
      totalTiles
    );
    this.gridBorderInstancedMesh.name = 'OverworldSquareGridBorderMesh';
    this.gridBorderInstancedMesh.renderOrder = 10;
    this.gridBorderInstancedMesh.raycast = NOOP_RAYCAST;
    this.terrainGroup.add(this.gridBorderInstancedMesh);

    // 4. Single-Draw-Call Passability Debug Overlay InstancedMesh (y = 0.022)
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
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.passabilityDebugMesh = new THREE.InstancedMesh(
      debugQuadGeo,
      debugMat,
      totalTiles
    );
    this.passabilityDebugMesh.name = 'OverworldPassabilityDebugMesh';
    this.passabilityDebugMesh.visible = this.editorPassabilityDebug;
    this.passabilityDebugMesh.renderOrder = 20;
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
    this.shroudMesh.renderOrder = 200000;
    this.shroudMesh.visible = false;
    this.shroudMesh.raycast = NOOP_RAYCAST;
    this.overworldGroup.add(this.shroudMesh);
    this.lastShroudSig = '';
  }

  // ============================================================================
  // State Synchronization (72x72 Broken Alliance, RMG & Campaign)
  // ============================================================================

  private tilePaintSig(cfg?: OverworldTileConfig): string {
    if (!cfg) return 'grass::::';
    return `${cfg.terrain}:${cfg.tilIndex ?? ''}:${cfg.flipX ? 1 : 0}:${cfg.flipY ? 1 : 0}:${cfg.roadIndex ?? ''}`;
  }

  private poiStaticIdentity(poi: OverworldPOISnapshot): string {
    return `${poi.id}@${poi.col},${poi.row}:${poi.type}:${poi.spriteVariant ?? ''}`;
  }

  private computeTileTerrainHash(
    tiles: OverworldTileConfig[],
    pois: OverworldPOISnapshot[]
  ): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      h ^= ((t.col & 0xff) << 16) | ((t.row & 0xff) << 8) | t.terrain.charCodeAt(0);
      h = Math.imul(h, 16777619) >>> 0;
      if (t.tilIndex !== undefined) {
        h ^= (t.tilIndex + 1024) | (t.flipX ? 0x10000 : 0) | (t.flipY ? 0x20000 : 0);
        h = Math.imul(h, 16777619) >>> 0;
      }
      if (t.roadIndex !== undefined) {
        h ^= t.roadIndex + 4096;
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i];
      if (this.isRoadConnectablePOI(p)) {
        h ^= ((p.col & 0xff) << 8) ^ (p.row & 0xff) ^ p.type.charCodeAt(0);
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    return h;
  }

  private isRoadConnectablePOI(poi: OverworldPOISnapshot): boolean {
    if (
      poi.type === 'town' ||
      poi.type === 'mine_gold' ||
      poi.type === 'mine_crystal' ||
      poi.type === 'dwelling'
    ) {
      return true;
    }
    if (
      poi.type === 'shrine_artifact' &&
      !poi.spriteVariant?.startsWith('relic_')
    ) {
      return true;
    }
    if (poi.spriteVariant === 'windmill' || poi.spriteVariant === 'observatory') {
      return true;
    }
    if (poi.id.startsWith('siege_castle_')) {
      return true;
    }
    return false;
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
    const tileHash = this.computeTileTerrainHash(snapshot.tiles, snapshot.pois);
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
  // Ground Baking: Static 2304x2304 Map PNG + GROUND32.TIL (432) + Pixel-Art Roads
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

    const poiGateSet = new Set<string>();
    for (const p of snapshot.pois) {
      if (this.isRoadConnectablePOI(p)) {
        poiGateSet.add(this.coordKey(p.col, p.row));
      }
    }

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
        const repaintedRoads = new Set<string>();
        for (const editedKey of this.editedStaticTileKeys) {
          const [cStr, rStr] = editedKey.split(',');
          const centerC = Number(cStr);
          const centerR = Number(rStr);
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              const cc = centerC + dc;
              const rr = centerR + dr;
              if (cc < 0 || cc >= this.cols || rr < 0 || rr >= this.rows) continue;
              const rk = this.coordKey(cc, rr);
              if (repaintedRoads.has(rk)) continue;
              const cfg = tileLookup.get(rk);
              if (this.isRoadTileConfig(cfg)) {
                repaintedRoads.add(rk);
                const mask = this.computeRoadConnectivityMask(
                  cc,
                  rr,
                  cfg,
                  tileLookup,
                  poiGateSet
                );
                this.drawPixelArtRoadTile(
                  ctx,
                  cc * 32,
                  rr * 32,
                  mask,
                  cc * 31 + rr * 17,
                  w,
                  h
                );
              }
            }
          }
        }
      }

      this.commitGroundTexture();
      return;
    }

    // Mode B: Campaign & Procedural RMG Maps — Bake from ground32.png (432 tiles) + Pixel-Art Roads
    if (!this.ground32AtlasImg) return;

    const tileLookup = new Map<string, OverworldTileConfig>();
    for (const t of snapshot.tiles) {
      tileLookup.set(this.coordKey(t.col, t.row), t);
    }

    // 1. Base GROUND32.TIL Biome & AutoTiler Transition Pass (24 cols x 18 rows = 432 32x32 tiles)
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cfg = tileLookup.get(this.coordKey(c, r));
        this.drawAtlasTilePatch(ctx, c, r, cfg, tileLookup);
      }
    }

    // 2. Fallback Sandy Shoreline Edging ONLY when neither water tile nor neighbor has AutoTiler tilIndex
    const beachIdx = 415;
    const beachSx = (beachIdx % 24) * 32;
    const beachSy = Math.floor(beachIdx / 24) * 32;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const curCfg = tileLookup.get(this.coordKey(c, r));
        if ((curCfg?.terrain ?? 'grass') !== 'water') continue;
        if (curCfg?.tilIndex !== undefined) continue;
        const edges = [
          { dc: 0, dr: -1, ox: 0, oy: 0, bw: 32, bh: 4 },
          { dc: 0, dr: 1, ox: 0, oy: 28, bw: 32, bh: 4 },
          { dc: -1, dr: 0, ox: 0, oy: 0, bw: 4, bh: 32 },
          { dc: 1, dr: 0, ox: 28, oy: 0, bw: 4, bh: 32 },
        ];
        for (const e of edges) {
          const nc = c + e.dc;
          const nr = r + e.dr;
          if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
          const nCfg = tileLookup.get(this.coordKey(nc, nr));
          if ((nCfg?.terrain ?? 'grass') !== 'water' && nCfg?.tilIndex === undefined) {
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

    // 3. Connected HoMM2 Pixel-Art Cobblestone/Dirt Country Roads
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cfg = tileLookup.get(this.coordKey(c, r));
        if (!this.isRoadTileConfig(cfg)) continue;
        const roadMask = this.computeRoadConnectivityMask(
          c,
          r,
          cfg,
          tileLookup,
          poiGateSet
        );
        this.drawPixelArtRoadTile(
          ctx,
          c * 32,
          r * 32,
          roadMask,
          c * 31 + r * 17,
          w,
          h
        );
      }
    }

    this.commitGroundTexture();
  }

  private isRoadTileConfig(cfg: OverworldTileConfig | undefined): boolean {
    if (!cfg) return false;
    return (
      cfg.terrain === 'road' ||
      cfg.terrain === 'citadel' ||
      (cfg.roadIndex !== undefined && cfg.roadIndex > 0)
    );
  }

  private drawAtlasTilePatch(
    ctx: CanvasRenderingContext2D,
    c: number,
    r: number,
    cfg: OverworldTileConfig | undefined,
    tileLookup: Map<string, OverworldTileConfig>
  ): void {
    if (!this.ground32AtlasImg) return;
    ctx.imageSmoothingEnabled = false;

    const terrain: OverworldTerrainType = cfg?.terrain ?? 'grass';
    let tilIndex = cfg?.tilIndex;

    if (tilIndex === undefined || tilIndex < 0 || tilIndex >= 432) {
      const hash = (((c * 73856093) ^ (r * 19349663)) >>> 0) % 997;
      if (terrain === 'mountain') {
        // Match mountain base ground to neighboring biome without alternating checkerboards
        const neighborT =
          tileLookup.get(this.coordKey(c, r + 1))?.terrain ??
          tileLookup.get(this.coordKey(c - 1, r))?.terrain ??
          tileLookup.get(this.coordKey(c + 1, r))?.terrain ??
          tileLookup.get(this.coordKey(c, r - 1))?.terrain ??
          'grass';
        const baseRange =
          neighborT === 'snow'
            ? BIOME_TIL_RANGES.snow
            : neighborT === 'desert'
              ? BIOME_TIL_RANGES.desert
              : neighborT === 'corrupted'
                ? BIOME_TIL_RANGES.corrupted
                : neighborT === 'swamp'
                  ? BIOME_TIL_RANGES.swamp
                  : neighborT === 'dirt'
                    ? BIOME_TIL_RANGES.dirt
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

    // Only flip when AutoTiler explicitly requests horizontal/vertical transition symmetry
    const flipX = Boolean(cfg?.flipX);
    const flipY = Boolean(cfg?.flipY);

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

  /**
   * Computes the 8-bit HoMM2 compass road connectivity mask:
   * N=0x01, NE=0x02, E=0x04, SE=0x08, S=0x10, SW=0x20, W=0x40, NW=0x80.
   * Combines AutoTiler's `tile.roadIndex` with live neighbor road/citadel/POI-gate checks
   * so straight segments, 90° corners, T-junctions, crossroads, 135° bends, and castle gates always connect.
   */
  private computeRoadConnectivityMask(
    c: number,
    r: number,
    cfg: OverworldTileConfig | undefined,
    tileLookup: Map<string, OverworldTileConfig>,
    poiGateSet: Set<string>
  ): number {
    const isRoadNeighbor = (nc: number, nr: number): boolean => {
      if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) return false;
      return this.isRoadTileConfig(tileLookup.get(this.coordKey(nc, nr)));
    };

    const isPassableInBounds = (nc: number, nr: number): boolean => {
      if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) return false;
      const nt = tileLookup.get(this.coordKey(nc, nr))?.terrain ?? 'grass';
      return nt !== 'water' && nt !== 'mountain';
    };

    // HoMM2 buildings have southern front gates (DIRECTION_BOTTOM_GATE), so roads approach from the south (N arm into gate)
    let dynamicMask = 0;
    if (isRoadNeighbor(c, r - 1) || poiGateSet.has(this.coordKey(c, r - 1))) {
      dynamicMask |= DIR_MASK.N;
    }
    if (isRoadNeighbor(c + 1, r)) dynamicMask |= DIR_MASK.E;
    if (isRoadNeighbor(c, r + 1)) dynamicMask |= DIR_MASK.S;
    if (isRoadNeighbor(c - 1, r)) dynamicMask |= DIR_MASK.W;
    if (isRoadNeighbor(c + 1, r - 1)) dynamicMask |= DIR_MASK.NE;
    if (isRoadNeighbor(c + 1, r + 1)) dynamicMask |= DIR_MASK.SE;
    if (isRoadNeighbor(c - 1, r + 1)) dynamicMask |= DIR_MASK.SW;
    if (isRoadNeighbor(c - 1, r - 1)) dynamicMask |= DIR_MASK.NW;

    const rawMask = (cfg?.roadIndex ?? 0) & 0xff;
    let validRawMask = 0;
    if ((rawMask & DIR_MASK.N) && isPassableInBounds(c, r - 1)) validRawMask |= DIR_MASK.N;
    if ((rawMask & DIR_MASK.NE) && isPassableInBounds(c + 1, r - 1)) validRawMask |= DIR_MASK.NE;
    if ((rawMask & DIR_MASK.E) && isPassableInBounds(c + 1, r)) validRawMask |= DIR_MASK.E;
    if ((rawMask & DIR_MASK.SE) && isPassableInBounds(c + 1, r + 1)) validRawMask |= DIR_MASK.SE;
    if ((rawMask & DIR_MASK.S) && isPassableInBounds(c, r + 1)) validRawMask |= DIR_MASK.S;
    if ((rawMask & DIR_MASK.SW) && isPassableInBounds(c - 1, r + 1)) validRawMask |= DIR_MASK.SW;
    if ((rawMask & DIR_MASK.W) && isPassableInBounds(c - 1, r)) validRawMask |= DIR_MASK.W;
    if ((rawMask & DIR_MASK.NW) && isPassableInBounds(c - 1, r - 1)) validRawMask |= DIR_MASK.NW;

    let mask = validRawMask | dynamicMask;

    // Suppress 45° corner-pinch diagonals when an adjacent cardinal arm already forms an orthogonal bend
    if (mask & (DIR_MASK.N | DIR_MASK.E)) mask &= ~DIR_MASK.NE;
    if (mask & (DIR_MASK.S | DIR_MASK.E)) mask &= ~DIR_MASK.SE;
    if (mask & (DIR_MASK.S | DIR_MASK.W)) mask &= ~DIR_MASK.SW;
    if (mask & (DIR_MASK.N | DIR_MASK.W)) mask &= ~DIR_MASK.NW;

    return mask;
  }

  /**
   * Dedicated HoMM2 KB.PAL Pixel-Art Cobblestone/Dirt Country Road Painter.
   * Renders a crisp 10px-wide road centered at (15.5, 15.5) (x/y = 11..20) extending seamlessly
   * to exact tile edge midpoints and 45° corners with warm sunlit cobbles, mortar, and 1px edge dithering.
   */
  private drawPixelArtRoadTile(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    roadMask: number,
    seed: number,
    canvasW: number,
    canvasH: number
  ): void {
    const cx = px + 15.5;
    const cy = py + 15.5;

    // Segment endpoints [x1, y1, isDiagonal]
    const segments: Array<[number, number, boolean]> = [];
    if (roadMask & DIR_MASK.N) segments.push([px + 15.5, py - 0.5, false]);
    if (roadMask & DIR_MASK.E) segments.push([px + 32.5, py + 15.5, false]);
    if (roadMask & DIR_MASK.S) segments.push([px + 15.5, py + 32.5, false]);
    if (roadMask & DIR_MASK.W) segments.push([px - 0.5, py + 15.5, false]);
    if (roadMask & DIR_MASK.NE) segments.push([px + 32.0, py, true]);
    if (roadMask & DIR_MASK.SE) segments.push([px + 32.0, py + 32.0, true]);
    if (roadMask & DIR_MASK.SW) segments.push([px, py + 32.0, true]);
    if (roadMask & DIR_MASK.NW) segments.push([px, py, true]);

    const hasDiag =
      (roadMask & (DIR_MASK.NE | DIR_MASK.SE | DIR_MASK.SW | DIR_MASK.NW)) !== 0;
    const pad = hasDiag ? 5 : 0;

    const minGX = Math.max(0, px - pad);
    const maxGX = Math.min(canvasW - 1, px + 31 + pad);
    const minGY = Math.max(0, py - pad);
    const maxGY = Math.min(canvasH - 1, py + 31 + pad);

    for (let gy = minGY; gy <= maxGY; gy++) {
      const outsideTileY = gy < py || gy > py + 31;
      const sampleY = gy + 0.5;

      for (let gx = minGX; gx <= maxGX; gx++) {
        const outsideTileX = gx < px || gx > px + 31;
        const outsideTile = outsideTileX || outsideTileY;
        const sampleX = gx + 0.5;

        let minDist = Infinity;

        if (segments.length === 0) {
          if (outsideTile) continue;
          // Isolated single-tile cobblestone plaza pad: horizontal short span x = 10..21
          const clampedX = Math.max(px + 11.5, Math.min(px + 19.5, sampleX));
          minDist = Math.hypot(sampleX - clampedX, sampleY - cy);
        } else {
          for (let i = 0; i < segments.length; i++) {
            const [sx1, sy1, isDiag] = segments[i];
            if (outsideTile && !isDiag) continue;
            const dx = sx1 - cx;
            const dy = sy1 - cy;
            const lenSq = dx * dx + dy * dy;
            const t =
              lenSq > 0
                ? Math.max(
                    0,
                    Math.min(1, ((sampleX - cx) * dx + (sampleY - cy) * dy) / lenSq)
                  )
                : 0;
            const d = Math.hypot(sampleX - (cx + t * dx), sampleY - (cy + t * dy));
            if (d < minDist) minDist = d;
          }
        }

        if (minDist > 5.35) continue;

        const h =
          ((Math.imul(gx, 73856093) ^
            Math.imul(gy, 19349663) ^
            Math.imul(seed, 83492791)) >>>
            0);

        if (minDist <= 3.35) {
          // Sunlit HoMM2 KB.PAL center cobblestones with staggered 2px stone mortar seams
          const rowBand = gy >> 1;
          const staggerX = gx + (rowBand & 1) * 2;
          const isMortar = (gy & 1) === 0 && (staggerX & 3) === 0;
          if (isMortar) {
            ctx.fillStyle = '#8b5a2b';
          } else {
            const stoneCell =
              ((Math.imul(staggerX >> 1, 37) + Math.imul(rowBand, 59) + (h & 3)) >>>
                0) %
              5;
            ctx.fillStyle =
              stoneCell === 0
                ? '#c8965e'
                : stoneCell === 1
                  ? '#b07d46'
                  : stoneCell === 2
                    ? '#bc8850'
                    : stoneCell === 3
                      ? '#c29058'
                      : '#9c6a37';
          }
          ctx.fillRect(gx, gy, 1, 1);
        } else if (minDist <= 4.35) {
          // Warm packed earth shoulder
          ctx.fillStyle = (h & 3) === 0 ? '#9c6a37' : '#8b5a2b';
          ctx.fillRect(gx, gy, 1, 1);
        } else if (minDist <= 4.85) {
          // Dark border pebbles (ensures crisp 10px width x/y = 11..20)
          ctx.fillStyle = '#5c3a21';
          ctx.fillRect(gx, gy, 1, 1);
        } else if ((h & 1) === 0) {
          // Deterministic 1px outer pebble dithering into surrounding terrain
          ctx.fillStyle = '#5c3a21';
          ctx.fillRect(gx, gy, 1, 1);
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

    const hasStaticMap = Boolean(this.currentSnapshot?.staticMapUrl);
    const tileLookup = new Map<string, OverworldTileConfig>();
    for (const t of tiles) {
      tileLookup.set(this.coordKey(t.col, t.row), t);
    }

    const poiOccupiedCoords = new Set<string>(this.buildingCollisionSet);
    if (rebuildScenery) {
      for (const p of pois) {
        poiOccupiedCoords.add(this.coordKey(p.col, p.row));
        if (p.type === 'town') {
          poiOccupiedCoords.add(this.coordKey(p.col, p.row - 1));
        }
      }
    }

    const sceneryCandidates: OverworldTileMeta[] = [];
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

        borderDummy.position.set(world.x, 0.014, world.z);
        borderDummy.rotation.set(0, 0, 0);
        borderDummy.scale.set(1, 1, 1);
        borderDummy.updateMatrix();
        this.gridBorderInstancedMesh.setMatrixAt(instanceId, borderDummy.matrix);

        debugDummy.position.set(world.x, 0.022, world.z);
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
          (terrain === 'forest' || terrain === 'mountain') &&
          !poiOccupiedCoords.has(key) &&
          (!hasStaticMap || this.editedStaticTileKeys.has(key))
        ) {
          sceneryCandidates.push(meta);
        }

        instanceId++;
      }
    }

    if (rebuildScenery) {
      this.rebuildSceneryInstancedMeshes(sceneryCandidates, tileLookup);
    }

    this.tileInstancedMesh.instanceMatrix.needsUpdate = true;
    this.gridBorderInstancedMesh.instanceMatrix.needsUpdate = true;
    this.passabilityDebugMesh.instanceMatrix.needsUpdate = true;
    this.refreshAllTileColors();
    if (this.editorPassabilityDebug) {
      this.refreshPassabilityDebugColors();
    }
  }

  private getSharedBillboardGeo(
    width: number,
    height: number,
    shiftXRatio = 0,
    bottomTrimRatio = 0
  ): THREE.PlaneGeometry {
    const key = `${width.toFixed(4)}x${height.toFixed(4)}_${shiftXRatio.toFixed(4)}_${bottomTrimRatio.toFixed(4)}`;
    let geo = this.billboardGeoCache.get(key);
    if (geo) return geo;

    geo = new THREE.PlaneGeometry(width, height);
    geo.translate(
      shiftXRatio * width,
      (0.5 - bottomTrimRatio) * height,
      0
    );
    this.billboardGeoCache.set(key, geo);
    return geo;
  }

  private createBillboardSpriteMesh(
    textureUrl: string,
    width: number,
    height: number,
    renderOrder: number,
    shiftXRatio = 0,
    bottomTrimRatio = 0,
    measureOpaqueBounds = false
  ): THREE.Mesh {
    const tex = this.getPixelTexture(textureUrl, 1, 1, measureOpaqueBounds);
    const geo = this.getSharedBillboardGeo(
      width,
      height,
      shiftXRatio,
      bottomTrimRatio
    );

    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = this.spriteTiltX;
    mesh.renderOrder = renderOrder;
    mesh.raycast = NOOP_RAYCAST;
    return mesh;
  }

  /**
   * Batches all forest & mountain scenery sprites into shared GPU InstancedMeshes (<= 14 draw calls total)
   * with tightened clutter scales, dense-interior thinning, staggered deterministic Z micro-offsets,
   * and zero shadow-depth-hole flickering when panning!
   */
  private rebuildSceneryInstancedMeshes(
    candidates: OverworldTileMeta[],
    tileLookup: Map<string, OverworldTileConfig>
  ): void {
    for (const im of this.sceneryInstancedMeshes) {
      this.terrainDecorGroup.remove(im);
      im.dispose();
    }
    this.sceneryInstancedMeshes = [];

    if (candidates.length === 0) return;

    interface SceneryBatchBucket {
      spriteUrl: string;
      width: number;
      height: number;
      matrices: THREE.Matrix4[];
    }

    const buckets = new Map<string, SceneryBatchBucket>();
    const dummy = new THREE.Object3D();

    const hasNearbyTerrain = (
      col: number,
      row: number,
      target: OverworldTerrainType
    ): boolean => {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dc === 0 && dr === 0) continue;
          if (tileLookup.get(this.coordKey(col + dc, row + dr))?.terrain === target) {
            return true;
          }
        }
      }
      return false;
    };

    const countCardinalSame = (
      col: number,
      row: number,
      target: OverworldTerrainType
    ): number => {
      let n = 0;
      if (tileLookup.get(this.coordKey(col, row - 1))?.terrain === target) n++;
      if (tileLookup.get(this.coordKey(col + 1, row))?.terrain === target) n++;
      if (tileLookup.get(this.coordKey(col, row + 1))?.terrain === target) n++;
      if (tileLookup.get(this.coordKey(col - 1, row))?.terrain === target) n++;
      return n;
    };

    for (const meta of candidates) {
      const cardinalSame = countCardinalSame(meta.col, meta.row, meta.terrain);
      // Skip redundant overlapping sub-clutter deep inside dense 4-connected clusters when covered by neighbors
      if (
        cardinalSame === 4 &&
        tileLookup.get(this.coordKey(meta.col - 1, meta.row + 1))?.terrain === meta.terrain &&
        tileLookup.get(this.coordKey(meta.col + 1, meta.row + 1))?.terrain === meta.terrain &&
        (meta.col * 3 + meta.row * 5) % 5 === 2
      ) {
        continue;
      }

      const nearCorrupted = hasNearbyTerrain(meta.col, meta.row, 'corrupted');
      const microZ =
        ((meta.col * 7 + meta.row * 13) % 11) * 0.0008 +
        (meta.col % 5) * 0.00015;

      let spriteUrl = '';
      let w = this.tileSize * 1.35;
      let h = this.tileSize * 1.08;
      let offsetX = 0;
      let offsetZ = 0.08;

      if (meta.terrain === 'forest') {
        if (nearCorrupted) {
          spriteUrl = '/assets/homm2/sprites/forest_dead.png';
          w = this.tileSize * 1.34;
          h = this.tileSize * 1.06;
        } else if (cardinalSame >= 3 && (meta.col + meta.row) % 2 === 1) {
          spriteUrl = '/assets/homm2/sprites/tree_deciduous.png';
          w = this.tileSize * 1.12;
          h = this.tileSize * 1.12;
          offsetX = -0.18 * this.tileSize;
        } else if ((meta.col + meta.row) % 3 === 0) {
          spriteUrl = '/assets/homm2/sprites/forest_pine.png';
          w = this.tileSize * 1.32;
          h = this.tileSize * 1.08;
        } else {
          spriteUrl = '/assets/homm2/sprites/forest_deciduous.png';
          w = this.tileSize * 1.35;
          h = this.tileSize * 1.06;
        }
        offsetZ = 0.08 + microZ;
      } else {
        if (nearCorrupted) {
          spriteUrl = '/assets/homm2/sprites/mountain_lava_large.png';
          w = this.tileSize * 1.38;
          h = this.tileSize * 1.02;
        } else if (cardinalSame >= 3 || (meta.col + meta.row) % 2 === 1) {
          spriteUrl = '/assets/homm2/sprites/mountain_grass_small.png';
          w = this.tileSize * 1.28;
          h = this.tileSize * 0.94;
        } else {
          spriteUrl = '/assets/homm2/sprites/mountain_grass_large.png';
          w = this.tileSize * 1.38;
          h = this.tileSize * 1.02;
        }
        offsetZ = 0.1 + microZ;
      }

      const bucketKey = `${spriteUrl}_${w.toFixed(3)}x${h.toFixed(3)}`;
      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = { spriteUrl, width: w, height: h, matrices: [] };
        buckets.set(bucketKey, bucket);
      }

      dummy.position.set(meta.worldX + offsetX, 0.02, meta.worldZ + offsetZ);
      dummy.rotation.set(this.spriteTiltX, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bucket.matrices.push(dummy.matrix.clone());
    }

    for (const bucket of buckets.values()) {
      const count = bucket.matrices.length;
      if (count === 0) continue;

      const geo = this.getSharedBillboardGeo(bucket.width, bucket.height, 0, 0);
      const tex = this.getPixelTexture(bucket.spriteUrl);

      // Pass A: Crisp Opaque Hardware Cutout (alpha >= 0.65, zero transparent sorting, zero shadow holes)
      let opaqueMat = this.sceneryOpaqueMatCache.get(bucket.spriteUrl);
      if (!opaqueMat) {
        opaqueMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: false,
          alphaTest: 0.65,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        this.sceneryOpaqueMatCache.set(bucket.spriteUrl, opaqueMat);
      }

      const opaqueMesh = new THREE.InstancedMesh(geo, opaqueMat, count);
      opaqueMesh.raycast = NOOP_RAYCAST;
      for (let i = 0; i < count; i++) {
        opaqueMesh.setMatrixAt(i, bucket.matrices[i]);
      }
      opaqueMesh.instanceMatrix.needsUpdate = true;
      this.terrainDecorGroup.add(opaqueMesh);
      this.sceneryInstancedMeshes.push(opaqueMesh);

      // Pass B: Soft Ground Shadow (0.35 <= alpha < 0.65, depthWrite: false, LessDepth rejects already-written opaque pixels)
      let shadowMat = this.sceneryShadowMatCache.get(bucket.spriteUrl);
      if (!shadowMat) {
        shadowMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          alphaTest: 0.35,
          depthWrite: false,
          depthFunc: THREE.LessDepth,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        this.sceneryShadowMatCache.set(bucket.spriteUrl, shadowMat);
      }

      const shadowMesh = new THREE.InstancedMesh(geo, shadowMat, count);
      shadowMesh.instanceMatrix = opaqueMesh.instanceMatrix;
      shadowMesh.renderOrder = 500;
      shadowMesh.raycast = NOOP_RAYCAST;
      this.terrainDecorGroup.add(shadowMesh);
      this.sceneryInstancedMeshes.push(shadowMesh);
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
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const quad = new THREE.Mesh(this.sharedQuadGeo, mat);
        const w = this.squareToWorld(zt.col, zt.row);
        quad.position.set(w.x, 0.018, w.z);
        quad.renderOrder = 15;
        quad.raycast = NOOP_RAYCAST;
        this.zocOverlayGroup.add(quad);
      }
    }
  }

  // ============================================================================
  // HoMM2 Adventure Map Points of Interest (Multi-Tile Hitboxes & 180ms Anim)
  // ============================================================================

  /**
   * Returns ONLY relative (dCol, dRow) offsets from getPOIFootprintOffsets that are
   * actually blocked in `this.buildingCollisionSet` (`snapshot.blockedFootprintTiles`).
   * Never includes open passable road or grass tiles beside/in front of buildings!
   */
  private getPOIInteractiveHitboxOffsets(
    poi: OverworldPOISnapshot
  ): Array<{ dCol: number; dRow: number }> {
    const isSiegeCastle = poi.id.startsWith('siege_castle_');
    const candidates = isSiegeCastle
      ? getPOIFootprintOffsets({ ...poi, type: 'town' }, this.cols)
      : getPOIFootprintOffsets(poi, this.cols);

    const out: Array<{ dCol: number; dRow: number }> = [];
    for (const off of candidates) {
      const fc = poi.col + off.dCol;
      const fr = poi.row + off.dRow;
      if (fc < 0 || fc >= this.cols || fr < 0 || fr >= this.rows) continue;
      if (this.buildingCollisionSet.has(this.coordKey(fc, fr))) {
        out.push(off);
      }
    }
    return out;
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
        // Refresh blocked footprint keys dynamically in case Map Editor modified surrounding road/terrain tiles
        const activeOffsets = this.getPOIInteractiveHitboxOffsets(poi);
        entry.footprintKeys = activeOffsets.map(({ dCol, dRow }) =>
          this.coordKey(poi.col + dCol, poi.row + dRow)
        );
      }

      const isConsumed =
        (poi.type === 'treasure_chest' && (poi.defeated || poi.visited)) ||
        (poi.type === 'enemy_army' && poi.defeated);

      if (!isConsumed) {
        // ONLY register (poi.col, poi.row) PLUS tiles actually in snapshot.blockedFootprintTiles
        for (const fk of entry.footprintKeys) {
          if (
            this.buildingCollisionSet.has(fk) &&
            !primaryEntranceKeys.has(fk) &&
            !this.poiByCoordKey.has(fk)
          ) {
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

    // 1. Subtle HoMM2 entrance threshold ring on the interactive Action Tile (poi.col, poi.row) at y = 0.020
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
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const gateMesh = new THREE.Mesh(gateGeo, gateMat);
    gateMesh.position.set(0, 0.02, 0);
    gateMesh.renderOrder = 18;
    gateMesh.raycast = NOOP_RAYCAST;
    root.add(gateMesh);

    // 2. Strict Hitbox Pick Mesh covering ONLY (0,0) + actual blocked footprint tiles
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
      spanCols * this.tileSize * 0.94,
      1.9,
      spanRows * this.tileSize * 0.94
    );
    const pickMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
    });
    const pickMesh = new THREE.Mesh(pickGeo, pickMat);
    pickMesh.position.set(
      ((minDCol + maxDCol) * 0.5) * this.tileSize,
      0.95,
      ((minDRow + maxDRow) * 0.5) * this.tileSize
    );
    pickMesh.userData.poiId = poi.id;
    root.add(pickMesh);

    const headAnchor = new THREE.Object3D();
    headAnchor.position.set(0, 1.85, 0);
    root.add(headAnchor);

    // Collision-free row/col renderOrder (supports maps up to 240 cols without row wrap collisions!)
    const renderOrder = 1000 + poi.row * 1000 + poi.col * 4;
    const microZ = ((poi.col * 7 + poi.row * 13) % 11) * 0.0008;
    const tiltAngle = -this.spriteTiltX; // +0.58 rad

    const flagMeshes: THREE.Mesh[] = [];
    let mainBillboard: THREE.Mesh | undefined;
    let animKind: POIAnimKind = 'none';
    let monsterKey: MonsterSpriteKey | undefined;

    // Places an ownership banner flush (+0.04 in front) along the tilted building face so it never Z-fights or occludes the Hero
    const addOwnershipFlagOnPlane = (
      offsetX: number,
      planeHeightY: number,
      buildingBaseZ = 0.04
    ) => {
      const flag = this.createBillboardSpriteMesh(
        '/assets/homm2/sprites/flag_neutral.png',
        0.58,
        0.74,
        renderOrder + 2
      );
      const wy = 0.02 + planeHeightY * Math.cos(tiltAngle);
      const wz = buildingBaseZ - planeHeightY * Math.sin(tiltAngle) + 0.04 + microZ;
      flag.position.set(offsetX, wy, wz);
      root.add(flag);
      flagMeshes.push(flag);
    };

    const resolveCenteredItemShiftX = (spriteUrl: string, planeWidth: number): number => {
      const bounds = this.spriteOpaqueBoundsCache.get(spriteUrl);
      if (bounds) {
        return -bounds.normCenterX * planeWidth;
      }
      // 64px-wide HoMM2 item sprites place shadow in x=0..31 and item body in x=32..63 (center x=48/64 => +0.25)
      return -0.25 * planeWidth;
    };

    // Handle specialized Phase 4 spriteVariant overrides first (Windmill, Campfire, Observatory, Resource Piles, Relics)
    if (poi.spriteVariant === 'windmill') {
      animKind = 'windmill';
      headAnchor.position.set(0, 2.35, -0.25);
      const w = this.tileSize * 2.75;
      const h = w;
      mainBillboard = this.createBillboardSpriteMesh(
        '/assets/homm2/sprites/windmill_0.png',
        w,
        h,
        renderOrder + 1
      );
      mainBillboard.position.set(0, 0.02, 0.05 + microZ);
      root.add(mainBillboard);
      addOwnershipFlagOnPlane(0.48, 0.65, 0.05);
    } else if (poi.spriteVariant === 'campfire') {
      animKind = 'campfire';
      headAnchor.position.set(0, 1.35, 0);
      const url = '/assets/homm2/sprites/campfire_0.png';
      // 64x48 (4:3 aspect ratio), fire body in right half (x=32..63)
      const w = this.tileSize * 1.6;
      const h = w * (48 / 64);
      mainBillboard = this.createBillboardSpriteMesh(
        url,
        w,
        h,
        renderOrder + 1,
        0,
        0,
        true
      );
      mainBillboard.userData.autoCenterSpriteUrl = url;
      mainBillboard.userData.planeWidth = w;
      mainBillboard.position.set(
        resolveCenteredItemShiftX(url, w),
        0.02,
        0.1 * this.tileSize + microZ
      );
      root.add(mainBillboard);
    } else if (poi.spriteVariant === 'observatory') {
      headAnchor.position.set(0, 2.35, -0.2);
      if (!isBakedStatic) {
        // 64x96 (2:3 aspect ratio), tower body centered at x=48/64
        const w = this.tileSize * 1.9;
        const h = w * (96 / 64);
        mainBillboard = this.createBillboardSpriteMesh(
          '/assets/homm2/sprites/observatory.png',
          w,
          h,
          renderOrder + 1
        );
        mainBillboard.position.set(-0.25 * w, 0.02, 0.04 + microZ);
        root.add(mainBillboard);
      }
      addOwnershipFlagOnPlane(0.32, 0.95, 0.04);
    } else if (poi.spriteVariant && poi.spriteVariant.startsWith('pile_')) {
      headAnchor.position.set(0, 1.15, 0);
      const url = `/assets/homm2/sprites/${poi.spriteVariant}.png`;
      // 64x32 (true 2:1 aspect ratio), resource pile in right 32x32 half
      const w = this.tileSize * 1.6;
      const h = w * 0.5;
      mainBillboard = this.createBillboardSpriteMesh(
        url,
        w,
        h,
        renderOrder + 1,
        0,
        0,
        true
      );
      mainBillboard.userData.autoCenterSpriteUrl = url;
      mainBillboard.userData.planeWidth = w;
      mainBillboard.position.set(
        resolveCenteredItemShiftX(url, w),
        0.02,
        0.1 * this.tileSize + microZ
      );
      root.add(mainBillboard);
    } else if (poi.spriteVariant && poi.spriteVariant.startsWith('relic_')) {
      headAnchor.position.set(0, 1.25, 0);
      const url = `/assets/homm2/sprites/${poi.spriteVariant}.png`;
      // 64x32 (true 2:1 aspect ratio), artifact relic in right 32x32 half
      const w = this.tileSize * 1.6;
      const h = w * 0.5;
      mainBillboard = this.createBillboardSpriteMesh(
        url,
        w,
        h,
        renderOrder + 1,
        0,
        0,
        true
      );
      mainBillboard.userData.autoCenterSpriteUrl = url;
      mainBillboard.userData.planeWidth = w;
      mainBillboard.position.set(
        resolveCenteredItemShiftX(url, w),
        0.02,
        0.1 * this.tileSize + microZ
      );
      root.add(mainBillboard);
    } else {
      switch (poi.type) {
        case 'town': {
          headAnchor.position.set(0, 2.55, -0.2);
          if (!isBakedStatic) {
            // 160x128 (5:4 aspect ratio), gatehouse centered at x=80/160, threshold aligned to gate row (z=0.05)
            const w = this.tileSize * 3.0;
            const h = w * (128 / 160);
            mainBillboard = this.createBillboardSpriteMesh(
              '/assets/homm2/sprites/castle_knight.png',
              w,
              h,
              renderOrder + 1
            );
            mainBillboard.position.set(0, 0.02, 0.05 + microZ);
            root.add(mainBillboard);
          }
          // Twin fluttering ownership banners flanking the Castle gatehouse
          addOwnershipFlagOnPlane(-0.58, 0.56, 0.05);
          addOwnershipFlagOnPlane(0.58, 0.56, 0.05);
          break;
        }

        case 'mine_gold':
        case 'mine_crystal': {
          headAnchor.position.set(0, 1.75, 0);
          if (!isBakedStatic) {
            // 96x64 (3:2 aspect ratio), shaft & cart centered on middle tile, aligned to z=0.04 so Hero stands in front
            const w = this.tileSize * 2.1;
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
            mainBillboard.position.set(-0.03 * w, 0.02, 0.04 + microZ);
            root.add(mainBillboard);
          }
          addOwnershipFlagOnPlane(0.38, 0.52, 0.04);
          break;
        }

        case 'dwelling': {
          headAnchor.position.set(0, 1.85, 0);
          const isSanctuary =
            poi.id.includes('sanctuary') ||
            poi.id.includes('cleric') ||
            poi.dwellingUnitDefId === 'sun_cleric' ||
            poi.dwellingUnitDefId === 'luminary_cleric';
          if (!isBakedStatic) {
            const spriteUrl = isSanctuary
              ? '/assets/homm2/sprites/dwelling_sanctuary.png'
              : '/assets/homm2/sprites/dwelling_watchtower.png';
            // 64x64: watchtower cottage in right half (-0.25*w), sanctuary door in left half (+0.20*w)
            const w = this.tileSize * 1.72;
            mainBillboard = this.createBillboardSpriteMesh(
              spriteUrl,
              w,
              w,
              renderOrder + 1
            );
            mainBillboard.position.set(
              isSanctuary ? 0.2 * w : -0.25 * w,
              0.02,
              0.04 + microZ
            );
            root.add(mainBillboard);
          }
          addOwnershipFlagOnPlane(isSanctuary ? 0.38 : 0.34, 0.48, 0.04);
          break;
        }

        case 'shrine_artifact': {
          headAnchor.position.set(0, 1.65, 0);
          if (!isBakedStatic) {
            // 64x32 (true 2:1 aspect ratio!), marble shrine in right 32x32 half (center x=48/64 => -0.25*w)
            const w = this.tileSize * 2.0;
            const h = w * 0.5;
            mainBillboard = this.createBillboardSpriteMesh(
              '/assets/homm2/sprites/shrine_artifact.png',
              w,
              h,
              renderOrder + 1
            );
            mainBillboard.position.set(-0.25 * w, 0.02, 0.04 + microZ);
            root.add(mainBillboard);
          }
          break;
        }

        case 'treasure_chest': {
          headAnchor.position.set(0, 1.15, 0);
          const url = '/assets/homm2/sprites/treasure_chest.png';
          // 64x32 (true 2:1 aspect ratio!), chest body in right 32x32 half (x=32..63 => -0.25*w)
          const w = this.tileSize * 1.56;
          const h = w * 0.5;
          mainBillboard = this.createBillboardSpriteMesh(
            url,
            w,
            h,
            renderOrder + 1,
            0,
            0,
            true
          );
          mainBillboard.userData.autoCenterSpriteUrl = url;
          mainBillboard.userData.planeWidth = w;
          mainBillboard.position.set(
            resolveCenteredItemShiftX(url, w),
            0.02,
            0.1 * this.tileSize + microZ
          );
          root.add(mainBillboard);
          break;
        }

        case 'enemy_army':
        default: {
          if (isSiegeCastle && isBakedStatic) {
            // Rival castles in Broken Alliance already have their castle walls baked into broken_alliance_static.png;
            // render only their twin crimson fluttering ownership flags + multi-tile hitbox!
            headAnchor.position.set(0, 2.55, -0.2);
            addOwnershipFlagOnPlane(-0.58, 0.56, 0.05);
            addOwnershipFlagOnPlane(0.58, 0.56, 0.05);
          } else {
            animKind = 'monster';
            const difficulty = poi.enemyDifficulty ?? 'Normal';
            const isBoss = difficulty === 'Boss';
            monsterKey = this.resolveMonsterSpriteKey(poi);
            headAnchor.position.set(0, isBoss ? 2.25 : 1.55, 0);

            if (isBoss && !isBakedStatic) {
              const keepW = this.tileSize * 2.6;
              const keepH = keepW * (128 / 160);
              const keepBillboard = this.createBillboardSpriteMesh(
                '/assets/homm2/sprites/castle_necro.png',
                keepW,
                keepH,
                renderOrder + 1
              );
              keepBillboard.position.set(0, 0.02, 0.03 + microZ);
              root.add(keepBillboard);
              addOwnershipFlagOnPlane(-0.52, 0.52, 0.03);
              addOwnershipFlagOnPlane(0.52, 0.52, 0.03);
            }

            // MINIMON.ICN monsters are blitted at (32+offsetX, 46+offsetY) in 64x64 (16px bottom gap, body at x≈29, y≈47)
            const monsterUrl = `/assets/homm2/sprites/monster_${monsterKey}_0.png`;
            const monSize = isBoss ? this.tileSize * 1.42 : this.tileSize * 1.28;
            mainBillboard = this.createBillboardSpriteMesh(
              monsterUrl,
              monSize,
              monSize,
              renderOrder + 3,
              (32 - 28.5) / 64,
              16 / 64
            );
            mainBillboard.position.set(
              0,
              0.03,
              (isBoss ? 0.18 : 0.1) * this.tileSize + microZ
            );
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
      this.heroRoot.position.set(world.x, 0.0, world.z);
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
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.heroSelectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.heroSelectionRing.position.set(0, 0.024, 0);
    this.heroSelectionRing.renderOrder = 22;
    this.heroSelectionRing.raycast = NOOP_RAYCAST;
    this.heroRoot.add(this.heroSelectionRing);

    // In knight_*_*.png (64x64), horse hooves touch at (x=32, y=55) (9px above bottom).
    // Trimming 6/64 bottom margin and anchoring at z = 0.22 * tileSize seats hooves dead-center in the golden ring
    // while keeping Z_plane(hero) strictly in front of ALL same-row Mines, Castles, Dwellings, Shrines & Flags!
    const size = this.tileSize * 1.48;
    const geo = this.getSharedBillboardGeo(size, size, 0, 6 / 64);

    this.heroSpriteMat = new THREE.MeshBasicMaterial({
      map: this.getPixelTexture('/assets/homm2/hero/knight_E_0.png'),
      transparent: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.heroSpriteMesh = new THREE.Mesh(geo, this.heroSpriteMat);
    this.heroSpriteMesh.rotation.x = this.spriteTiltX;
    this.heroSpriteMesh.position.set(0, 0.04, 0.22 * this.tileSize);
    this.heroSpriteMesh.renderOrder = 1850;
    this.heroSpriteMesh.raycast = NOOP_RAYCAST;
    this.heroRoot.add(this.heroSpriteMesh);

    this.heroHeadAnchor = new THREE.Object3D();
    this.heroHeadAnchor.position.set(0, 1.9, 0);
    this.heroRoot.add(this.heroHeadAnchor);

    this.heroGroup.add(this.heroRoot);
  }

  private updateHeroSpriteFrame(
    dir: CompassDir,
    frame: number,
    row = 2,
    _col = 2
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
      // Always render after all buildings, flags & monsters on the same row, and before (row + 1)
      this.heroSpriteMesh.renderOrder = 1000 + Math.round(row) * 1000 + 850;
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
      waypoints.push({ x: w.x, y: 0.0, z: w.z });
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

      const tex = this.getPixelTexture(spriteUrl, 1, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: isReachableThisTurn ? 0xffffff : 0xff6b6b,
        transparent: true,
        alphaTest: 0.25,
        side: THREE.DoubleSide,
        toneMapped: false,
        depthWrite: false,
        depthTest: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      // Exact opaque-pixel centroid offset (compensates ROUTE.ICN blit at (8+offsetX, 8+offsetY) inside 48x48 PNG)
      const bounds = this.spriteOpaqueBoundsCache.get(spriteUrl);
      const offX = bounds
        ? bounds.normCenterX * this.sharedArrowSize
        : 0.14 * this.tileSize;
      const offZ = bounds
        ? bounds.normCenterY * this.sharedArrowSize
        : 0.1 * this.tileSize;

      const world = this.squareToWorld(curr.col, curr.row);
      const arrowMesh = new THREE.Mesh(this.sharedArrowGeo, mat);
      arrowMesh.userData.spriteUrl = spriteUrl;
      arrowMesh.userData.worldX = world.x;
      arrowMesh.userData.worldZ = world.z;
      arrowMesh.userData.baseOffsetX = offX;
      arrowMesh.userData.baseOffsetZ = offZ;
      arrowMesh.position.set(world.x - offX, 0.03, world.z - offZ);
      arrowMesh.renderOrder = 190000 + i;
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
          pos.set(targetWp.x, 0.0, targetWp.z);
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
          pos.y = 0.0;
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
        this.heroSelectionRing.scale.set(pulse, 1, pulse);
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

    // 5. Subtle symmetric pulse on Destination 'X' marker around exact tile center
    if (this.previewArrowMeshes.length > 0) {
      const destMesh = this.previewArrowMeshes[this.previewArrowMeshes.length - 1];
      const s = 1 + Math.sin(nowSec * 5.2) * 0.07;
      destMesh.scale.set(s, 1, s);
      const wx = destMesh.userData.worldX as number | undefined;
      const wz = destMesh.userData.worldZ as number | undefined;
      const offX = (destMesh.userData.baseOffsetX as number | undefined) ?? 0;
      const offZ = (destMesh.userData.baseOffsetZ as number | undefined) ?? 0;
      if (wx !== undefined && wz !== undefined) {
        destMesh.position.set(wx - offX * s, 0.03, wz - offZ * s);
      }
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
    for (const im of this.sceneryInstancedMeshes) {
      im.dispose();
    }
    this.sceneryInstancedMeshes = [];
    for (const geo of this.billboardGeoCache.values()) {
      geo.dispose();
    }
    this.billboardGeoCache.clear();
    for (const mat of this.sceneryOpaqueMatCache.values()) {
      mat.dispose();
    }
    this.sceneryOpaqueMatCache.clear();
    for (const mat of this.sceneryShadowMatCache.values()) {
      mat.dispose();
    }
    this.sceneryShadowMatCache.clear();
    if (this.dynamicGroundTexture) {
      this.dynamicGroundTexture.dispose();
    }
    if (this.shroudTexture) {
      this.shroudTexture.dispose();
    }
    this.scene.remove(this.overworldGroup);
  }
}
