import * as THREE from 'three';
import {
  AxialCoord,
  GameEventMap,
  HeroSnapshot,
  OverworldPOISnapshot,
  OverworldSnapshot,
  OverworldTerrainType,
  OverworldTileConfig,
  WorldVec3,
} from '../types/contracts';
import { computeBuildingCollisionSet } from '../overworld/MapGenerator';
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
  moveCost: number;
}

interface POIVisualEntry {
  poi: OverworldPOISnapshot;
  root: THREE.Group;
  headAnchor: THREE.Object3D;
  pickMesh: THREE.Mesh;
  flagMesh?: THREE.Mesh;
  mainBillboard?: THREE.Mesh;
  monsterKey?: 'raider' | 'umbral' | 'dreadlord';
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

  private readonly unsubscribers: Array<() => void> = [];
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly textureCache = new Map<string, THREE.Texture>();
  private readonly tileImageCache = new Map<string, HTMLImageElement>();

  public cols = 12;
  public rows = 10;
  public hexRadius = 1.0;
  public readonly tileSize = 1.65;
  public readonly tileHeight = 0.08;
  private readonly spriteTiltX = -0.58;

  private pedestalGroup: THREE.Group;
  private terrainGroup: THREE.Group;
  private terrainDecorGroup: THREE.Group;
  private poiGroup: THREE.Group;
  private pathPreviewGroup: THREE.Group;
  private heroGroup: THREE.Group;
  private overworldVfxGroup: THREE.Group;
  private ambientGroup: THREE.Group;

  private tileInstancedMesh!: THREE.InstancedMesh;
  private gridBorderInstancedMesh!: THREE.InstancedMesh;
  private groundCanvasMesh: THREE.Mesh | null = null;
  private dynamicGroundCanvas: HTMLCanvasElement | null = null;
  private dynamicGroundTexture: THREE.CanvasTexture | null = null;

  private readonly instanceToMeta = new Map<number, OverworldTileMeta>();
  private readonly coordToInstance = new Map<string, number>();
  private readonly poiEntries = new Map<string, POIVisualEntry>();
  private readonly poiByCoordKey = new Map<string, string>();
  private buildingCollisionSet = new Set<string>();

  private currentSnapshot: OverworldSnapshot | null = null;
  private terrainBuiltKey = '';
  private isEditorOverlayActive = false;

  // Hover & Path Preview state
  private hoveredInstanceId: number | null = null;
  private previewArrowMeshes: THREE.Mesh[] = [];

  // HoMM2 Mounted Knight Hero Billboard & Smooth 8-Way Square Navigation state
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
  private heroMoveSpeed = 6.2;

  // Animated Map Sprites & Overworld VFX state
  private mapSpriteAnimTimer = 0;
  private lastMapSpriteFrame = -1;
  private readonly burstParticles: OverworldBurstParticle[] = [];
  private readonly shockwaves: OverworldShockwave[] = [];
  private readonly ambientMotes: AmbientMote[] = [];
  private readonly sharedParticleGeo = new THREE.OctahedronGeometry(0.1, 0);
  private readonly sharedRingGeo = new THREE.RingGeometry(0.65, 0.92, 24);

  // Raycasting helpers
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();
  private readonly scratchVec = new THREE.Vector3();

  private readonly colorGridNormal = new THREE.Color(0x000000);
  private readonly colorGridFootprint = new THREE.Color(0xd97706);
  private readonly colorHoverPassable = new THREE.Color(0x4ade80);
  private readonly colorHoverBlocked = new THREE.Color(0xef4444);

  constructor(
    sceneOrManager: THREE.Scene | SceneManager,
    meshFactoryOrBus?: UnitMeshFactory | EventBusSubscribable,
    maybeEventBus?: EventBusSubscribable,
    _maybeNavService?: INavigationService
  ) {
    this.scene =
      sceneOrManager instanceof SceneManager ? sceneOrManager.scene : sceneOrManager;

    const resolvedBus =
      meshFactoryOrBus && !(meshFactoryOrBus instanceof UnitMeshFactory)
        ? meshFactoryOrBus
        : maybeEventBus;

    const navStub = _maybeNavService ?? new RecastNavigationStubAdapter();
    void navStub.init();

    this.sharedRingGeo.rotateX(-Math.PI / 2);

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
    this.buildAmbientMotes();

    if (resolvedBus) {
      this.bindEvents(resolvedBus);
    }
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
      for (let f = 0; f < 4; f++) {
        this.getPixelTexture(`/assets/homm2/hero/knight_${d}_${f}.png`);
      }
    }
    this.getPixelTexture('/assets/homm2/route/route_0.png');
    for (let idx = 25; idx <= 48; idx++) {
      this.getPixelTexture(`/assets/homm2/route/route_${idx}.png`);
    }
    for (let f = 0; f < 4; f++) {
      this.getPixelTexture(`/assets/homm2/sprites/flag_blue_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/flag_red_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/flag_neutral_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/monster_raider_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/monster_umbral_${f}.png`);
      this.getPixelTexture(`/assets/homm2/sprites/monster_dreadlord_${f}.png`);
    }

    // Preload GROUND32.TIL tile images for dynamic Map Editor / Procedural Ground Baking
    if (typeof Image !== 'undefined') {
      const tileNames = [
        'grass_0',
        'grass_1',
        'grass_2',
        'grass_3',
        'dirt_0',
        'dirt_1',
        'lava_0',
        'lava_1',
        'wasteland_0',
        'water_0',
        'water_1',
        'beach_0',
      ];
      for (const name of tileNames) {
        const img = new Image();
        img.src = `/assets/homm2/tiles/${name}.png`;
        img.onload = () => {
          this.tileImageCache.set(name, img);
          if (this.currentSnapshot && this.tileImageCache.size === tileNames.length) {
            this.bakeDynamicGroundCanvas(this.currentSnapshot.tiles);
          }
        };
      }
    }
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

  public setEditorOverlayActive(active: boolean): void {
    this.isEditorOverlayActive = active;
    if (this.gridBorderInstancedMesh) {
      const mat = this.gridBorderInstancedMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = active ? 0.52 : 0.22;
    }
    this.refreshAllTileColors();
  }

  public spawnOverworldEffect(
    worldX: number,
    worldZ: number,
    colorHex: number,
    particleCount = 16,
    ringRadius = 1.5
  ): void {
    // 1. Expanding ground shockwave ring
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
    this.overworldVfxGroup.add(ringMesh);
    this.shockwaves.push({
      mesh: ringMesh,
      mat: ringMat,
      elapsed: 0,
      duration: 0.55,
      maxScale: ringRadius,
    });

    // 2. Fountain of glowing particles
    for (let i = 0; i < particleCount; i++) {
      const pMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 1.0,
        toneMapped: false,
      });
      const pMesh = new THREE.Mesh(this.sharedParticleGeo, pMat);
      pMesh.position.set(worldX, 0.25, worldZ);
      const s = 0.75 + Math.random() * 0.75;
      pMesh.scale.setScalar(s);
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

    // 18 golden meadow fireflies & 12 rising volcanic embers
    for (let i = 0; i < 30; i++) {
      const isEmber = i >= 18;
      const mat = new THREE.MeshBasicMaterial({
        color: isEmber ? 0xf97316 : 0xfef08a,
        transparent: true,
        opacity: 0.75,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.sharedParticleGeo, mat);
      const scale = isEmber ? 0.52 : 0.44;
      mesh.scale.setScalar(scale);

      const baseX = isEmber
        ? 4.0 + Math.random() * 5.2
        : -8.5 + Math.random() * 12.0;
      const baseZ = isEmber
        ? 0.5 + Math.random() * 6.5
        : -6.5 + Math.random() * 13.0;
      const baseY = 0.35 + Math.random() * 1.1;

      mesh.position.set(baseX, baseY, baseZ);
      this.ambientGroup.add(mesh);

      this.ambientMotes.push({
        mesh,
        baseX,
        baseY,
        baseZ,
        phase: Math.random() * Math.PI * 2,
        speed: 1.2 + Math.random() * 1.4,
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
    const borderThickness = 1.25;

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
    this.pedestalGroup.add(frameSlab);

    const innerGoldGeo = new THREE.BoxGeometry(mapW + 0.22, 0.58, mapH + 0.22);
    const goldMat = new THREE.MeshBasicMaterial({
      color: 0xd97706,
      toneMapped: false,
    });
    const innerGold = new THREE.Mesh(innerGoldGeo, goldMat);
    innerGold.position.set(0, -0.3, 0);
    this.pedestalGroup.add(innerGold);

    const outerDarkGeo = new THREE.BoxGeometry(
      mapW + borderThickness * 2 + 0.4,
      0.45,
      mapH + borderThickness * 2 + 0.4
    );
    const outerDarkMat = new THREE.MeshBasicMaterial({
      color: 0x1c1917,
      toneMapped: false,
    });
    const outerDark = new THREE.Mesh(outerDarkGeo, outerDarkMat);
    outerDark.position.set(0, -0.36, 0);
    this.pedestalGroup.add(outerDark);
  }

  private initGridInstancedMeshes(cols: number, rows: number): void {
    this.clearGroup(this.terrainGroup);
    this.cols = cols;
    this.rows = rows;
    const totalTiles = cols * rows;

    const mapW = cols * this.tileSize;
    const mapH = rows * this.tileSize;

    // 1. Authentic HoMM2 Pixel-Art Ground Canvas (starts with pre-baked overworld_ground.png, switches to live CanvasTexture on edit/RMG)
    const groundTex = this.getPixelTexture('/assets/homm2/overworld_ground.png');
    const groundGeo = new THREE.PlaneGeometry(mapW, mapH);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshBasicMaterial({
      map: groundTex,
      toneMapped: false,
    });
    this.groundCanvasMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundCanvasMesh.name = 'HoMM2OverworldGroundCanvas';
    this.groundCanvasMesh.position.set(0, 0.005, 0);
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

    // 3. Square Grid Cell Outlines + Building Footprint / Hover Highlight Frame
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
      opacity: this.isEditorOverlayActive ? 0.52 : 0.22,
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
    this.terrainGroup.add(this.gridBorderInstancedMesh);
  }

  /**
   * Synchronizes the Square-Grid Overworld terrain, POIs, Building Collisions, and Hero sprite.
   */
  public syncState(snapshot: OverworldSnapshot): void {
    this.currentSnapshot = snapshot;

    if (snapshot.cols !== this.cols || snapshot.rows !== this.rows) {
      this.hexRadius = snapshot.hexRadius || 1.0;
      this.buildFramePedestal(snapshot.cols, snapshot.rows);
      this.initGridInstancedMeshes(snapshot.cols, snapshot.rows);
      this.terrainBuiltKey = '';
    }

    this.buildingCollisionSet = computeBuildingCollisionSet(
      snapshot.cols,
      snapshot.rows,
      snapshot.tiles,
      snapshot.pois,
      { col: snapshot.hero.col, row: snapshot.hero.row }
    );

    const tileSig = snapshot.tiles
      .map((t) => `${t.col},${t.row}:${t.terrain[0]}`)
      .join('|');
    const poiSig = snapshot.pois
      .map((p) => `${p.id}:${p.col},${p.row}:${p.defeated ? 1 : 0}`)
      .join('|');
    const nextTerrainKey = `${snapshot.id}_${snapshot.cols}x${snapshot.rows}_${tileSig}_${poiSig}`;

    if (this.terrainBuiltKey !== nextTerrainKey) {
      this.buildTerrainTiles(snapshot.tiles, snapshot.pois);
      this.bakeDynamicGroundCanvas(snapshot.tiles);
      this.terrainBuiltKey = nextTerrainKey;
    }

    this.syncPOIs(snapshot.pois);
    this.syncHero(snapshot.hero);
  }

  /**
   * Dynamically composites the HoMM2 Pixel-Art Ground Canvas in the browser whenever
   * tiles are painted in the Map Editor or generated by the Random Map Generator.
   */
  private bakeDynamicGroundCanvas(tiles: OverworldTileConfig[]): void {
    if (typeof document === 'undefined' || !this.groundCanvasMesh) return;
    if (this.tileImageCache.size < 6) return;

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

    const tileMap = new Map<string, OverworldTerrainType>();
    for (const t of tiles) {
      tileMap.set(this.coordKey(t.col, t.row), t.terrain);
    }

    const grassImgs = [
      this.tileImageCache.get('grass_0'),
      this.tileImageCache.get('grass_1'),
      this.tileImageCache.get('grass_2'),
      this.tileImageCache.get('grass_3'),
    ];
    const dirtImg = this.tileImageCache.get('dirt_0');
    const lavaImg = this.tileImageCache.get('lava_0');
    const wasteImg = this.tileImageCache.get('wasteland_0');
    const waterImg0 = this.tileImageCache.get('water_0');
    const waterImg1 = this.tileImageCache.get('water_1');
    const beachImg = this.tileImageCache.get('beach_0');

    // 1. Base HoMM2 GROUND32.TIL Tile Pass
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const terrain = tileMap.get(this.coordKey(c, r)) ?? 'grass';
        const hash = (c * 37 + r * 17) & 3;
        let img = grassImgs[hash] || grassImgs[0];

        if (terrain === 'water') {
          img = (c + r) % 2 === 0 ? waterImg0 : waterImg1;
        } else if (terrain === 'corrupted') {
          img = (c + r) % 2 === 0 ? lavaImg || dirtImg : wasteImg || dirtImg;
        } else if (terrain === 'mountain' && c >= this.cols - 3 && r >= this.rows - 3) {
          img = dirtImg || img;
        }

        if (img) {
          ctx.drawImage(img, c * 32, r * 32, 32, 32);
        }
      }
    }

    // 2. Rounded Sandy Lake Shorelines & Corrupted Dirt Borders
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const terrain = tileMap.get(this.coordKey(c, r)) ?? 'grass';
        if (terrain === 'water' && beachImg) {
          const neighbors = [
            { dc: 0, dr: -1, x: 0, y: 0, bw: 32, bh: 5 },
            { dc: 0, dr: 1, x: 0, y: 27, bw: 32, bh: 5 },
            { dc: -1, dr: 0, x: 0, y: 0, bw: 5, bh: 32 },
            { dc: 1, dr: 0, x: 27, y: 0, bw: 5, bh: 32 },
          ];
          for (const nb of neighbors) {
            const nt = tileMap.get(this.coordKey(c + nb.dc, r + nb.dr));
            if (nt && nt !== 'water') {
              ctx.drawImage(
                beachImg,
                nb.x,
                nb.y,
                nb.bw,
                nb.bh,
                c * 32 + nb.x,
                r * 32 + nb.y,
                nb.bw,
                nb.bh
              );
            }
          }
        }
      }
    }

    // 3. Connected HoMM2 Cobblestone Roads
    const isRoadLike = (c: number, r: number): boolean => {
      const t = tileMap.get(this.coordKey(c, r));
      return t === 'road' || t === 'citadel';
    };

    const drawCobbleStrip = (x0: number, y0: number, x1: number, y1: number) => {
      const minX = Math.min(x0, x1) - 7;
      const maxX = Math.max(x0, x1) + 7;
      const minY = Math.min(y0, y1) - 7;
      const maxY = Math.max(y0, y1) + 7;

      for (let py = Math.max(0, minY); py <= Math.min(h - 1, maxY); py += 2) {
        for (let px = Math.max(0, minX); px <= Math.min(w - 1, maxX); px += 2) {
          const dx = x1 - x0;
          const dy = y1 - y0;
          const l2 = dx * dx + dy * dy;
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
    };

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (!isRoadLike(c, r)) continue;
        const cx = c * 32 + 16;
        const cy = r * 32 + 16;
        let hasConn = false;
        if (isRoadLike(c + 1, r)) {
          drawCobbleStrip(cx, cy, (c + 1) * 32 + 16, cy);
          hasConn = true;
        }
        if (isRoadLike(c, r + 1)) {
          drawCobbleStrip(cx, cy, cx, (r + 1) * 32 + 16);
          hasConn = true;
        }
        if (!hasConn) {
          drawCobbleStrip(cx - 6, cy, cx + 6, cy);
        }
      }
    }

    if (this.dynamicGroundTexture) {
      this.dynamicGroundTexture.needsUpdate = true;
      const mat = this.groundCanvasMesh.material as THREE.MeshBasicMaterial;
      if (mat.map !== this.dynamicGroundTexture) {
        mat.map = this.dynamicGroundTexture;
        mat.needsUpdate = true;
      }
    }
  }

  private buildTerrainTiles(
    tiles: OverworldTileConfig[],
    pois: OverworldPOISnapshot[]
  ): void {
    this.instanceToMeta.clear();
    this.coordToInstance.clear();
    this.clearGroup(this.terrainDecorGroup);

    const tileLookup = new Map<string, OverworldTileConfig>();
    for (const t of tiles) {
      tileLookup.set(this.coordKey(t.col, t.row), t);
    }

    const poiOccupiedCoords = new Set<string>();
    for (const p of pois) {
      poiOccupiedCoords.add(this.coordKey(p.col, p.row));
      if (p.type === 'town') {
        poiOccupiedCoords.add(this.coordKey(p.col, p.row - 1));
      }
    }

    const dummy = new THREE.Object3D();
    const borderDummy = new THREE.Object3D();
    let instanceId = 0;

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const key = this.coordKey(col, row);
        const cfg = tileLookup.get(key);
        const terrain: OverworldTerrainType = cfg?.terrain ?? 'grass';
        const isBuildingFootprint = this.buildingCollisionSet.has(key);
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
          moveCost,
        };
        this.instanceToMeta.set(instanceId, meta);
        this.coordToInstance.set(key, instanceId);

        if (!poiOccupiedCoords.has(key)) {
          this.buildHoMM2TerrainScenery(meta);
        }

        instanceId++;
      }
    }

    this.tileInstancedMesh.instanceMatrix.needsUpdate = true;
    this.gridBorderInstancedMesh.instanceMatrix.needsUpdate = true;
    this.refreshAllTileColors();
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

    if (this.isEditorOverlayActive && meta.isBuildingFootprint) {
      this.gridBorderInstancedMesh.setColorAt(instanceId, this.colorGridFootprint);
      return;
    }

    this.gridBorderInstancedMesh.setColorAt(instanceId, this.colorGridNormal);
  }

  private markTileColorsDirty(): void {
    if (this.gridBorderInstancedMesh.instanceColor) {
      this.gridBorderInstancedMesh.instanceColor.needsUpdate = true;
    }
  }

  // ============================================================================
  // HoMM2 Adventure Map Points of Interest (POIs)
  // ============================================================================

  private syncPOIs(pois: OverworldPOISnapshot[]): void {
    this.poiByCoordKey.clear();
    const incomingIds = new Set(pois.map((p) => p.id));

    for (const [existingId, entry] of Array.from(this.poiEntries.entries())) {
      if (!incomingIds.has(existingId)) {
        this.poiGroup.remove(entry.root);
        this.poiEntries.delete(existingId);
      }
    }

    for (const poi of pois) {
      const key = this.coordKey(poi.col, poi.row);
      const isConsumed =
        (poi.type === 'treasure_chest' && (poi.defeated || poi.visited)) ||
        (poi.type === 'enemy_army' && poi.defeated);

      if (!isConsumed) {
        this.poiByCoordKey.set(key, poi.id);
      }

      let entry = this.poiEntries.get(poi.id);
      if (
        !entry ||
        entry.poi.col !== poi.col ||
        entry.poi.row !== poi.row ||
        entry.poi.type !== poi.type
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

      this.updatePOIVisualState(entry);
    }
  }

  private createPOIVisualEntry(poi: OverworldPOISnapshot): POIVisualEntry {
    const root = new THREE.Group();
    root.name = `POI_${poi.id}`;
    root.userData.poiId = poi.id;

    const world = this.squareToWorld(poi.col, poi.row);
    root.position.set(world.x, 0, world.z);

    // Subtle golden HoMM2 entrance threshold ring on the interactive Action Tile (poi.col, poi.row)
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
    root.add(gateMesh);

    const pickGeo = new THREE.BoxGeometry(
      this.tileSize * 0.95,
      2.2,
      this.tileSize * 0.95
    );
    const pickMat = new THREE.MeshBasicMaterial({ visible: false });
    const pickMesh = new THREE.Mesh(pickGeo, pickMat);
    pickMesh.position.y = 1.1;
    pickMesh.userData.poiId = poi.id;
    root.add(pickMesh);

    const headAnchor = new THREE.Object3D();
    headAnchor.position.set(0, 1.85, 0);
    root.add(headAnchor);

    const renderOrder = 80 + poi.row * 20 + poi.col;
    let flagMesh: THREE.Mesh | undefined;
    let mainBillboard: THREE.Mesh | undefined;
    let monsterKey: 'raider' | 'umbral' | 'dreadlord' | undefined;

    const addOwnershipFlag = (offsetX: number, offsetY: number, offsetZ: number) => {
      const flag = this.createBillboardSpriteMesh(
        '/assets/homm2/sprites/flag_neutral_0.png',
        0.58,
        0.74,
        renderOrder + 3
      );
      flag.position.set(offsetX, offsetY, offsetZ);
      root.add(flag);
      flagMesh = flag;
    };

    switch (poi.type) {
      case 'town': {
        headAnchor.position.set(0, 2.55, -0.2);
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
        break;
      }

      case 'mine_gold': {
        headAnchor.position.set(0, 1.75, 0);
        const w = this.tileSize * 1.95;
        const h = w * (64 / 96);
        mainBillboard = this.createBillboardSpriteMesh(
          '/assets/homm2/sprites/mine_gold.png',
          w,
          h,
          renderOrder + 1
        );
        mainBillboard.position.set(-0.18, 0.02, 0.28);
        root.add(mainBillboard);
        addOwnershipFlag(0.38, 0.45, 0.32);
        break;
      }

      case 'mine_crystal': {
        headAnchor.position.set(0, 1.75, 0);
        const w = this.tileSize * 1.95;
        const h = w * (64 / 96);
        mainBillboard = this.createBillboardSpriteMesh(
          '/assets/homm2/sprites/mine_crystal.png',
          w,
          h,
          renderOrder + 1
        );
        mainBillboard.position.set(-0.18, 0.02, 0.28);
        root.add(mainBillboard);
        addOwnershipFlag(0.38, 0.45, 0.32);
        break;
      }

      case 'dwelling': {
        headAnchor.position.set(0, 1.85, 0);
        const isSanctuary =
          poi.id.includes('sanctuary') ||
          poi.id.includes('cleric') ||
          poi.dwellingUnitDefId === 'sun_cleric' ||
          poi.dwellingUnitDefId === 'luminary_cleric';
        const spriteUrl = isSanctuary
          ? '/assets/homm2/sprites/dwelling_sanctuary.png'
          : '/assets/homm2/sprites/dwelling_watchtower.png';
        const w = this.tileSize * 1.5;
        const h = w;
        mainBillboard = this.createBillboardSpriteMesh(
          spriteUrl,
          w,
          h,
          renderOrder + 1
        );
        mainBillboard.position.set(0, 0.02, 0.24);
        root.add(mainBillboard);
        addOwnershipFlag(0.45, 0.38, 0.28);
        break;
      }

      case 'shrine_artifact': {
        headAnchor.position.set(0, 1.75, 0);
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
        break;
      }

      case 'treasure_chest': {
        headAnchor.position.set(0, 1.25, 0);
        const w = this.tileSize * 0.92;
        const h = this.tileSize * 0.92;
        mainBillboard = this.createBillboardSpriteMesh(
          '/assets/homm2/sprites/treasure_chest.png',
          w,
          h,
          renderOrder + 1
        );
        mainBillboard.position.set(0, 0.02, 0.18);
        root.add(mainBillboard);
        break;
      }

      case 'enemy_army':
      default: {
        const difficulty = poi.enemyDifficulty ?? 'Normal';
        const isBoss = difficulty === 'Boss';
        const isElite = difficulty === 'Elite';

        monsterKey = isBoss ? 'dreadlord' : isElite ? 'umbral' : 'raider';
        headAnchor.position.set(0, isBoss ? 2.25 : 1.65, 0);

        if (isBoss) {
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
        }

        const monsterUrl = `/assets/homm2/sprites/monster_${monsterKey}_0.png`;
        const monW = isBoss ? this.tileSize * 1.25 : this.tileSize * 1.1;
        const monH = monW * (52 / 48);
        mainBillboard = this.createBillboardSpriteMesh(
          monsterUrl,
          monW,
          monH,
          renderOrder + 2
        );
        mainBillboard.position.set(0, 0.03, isBoss ? 0.45 : 0.22);
        root.add(mainBillboard);
        break;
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
      flagMesh,
      mainBillboard,
      monsterKey,
    };
  }

  private updatePOIVisualState(entry: POIVisualEntry, animFrame = 0): void {
    const { poi } = entry;

    if (
      (poi.type === 'treasure_chest' && (poi.defeated || poi.visited)) ||
      (poi.type === 'enemy_army' && poi.defeated)
    ) {
      entry.root.visible = false;
      return;
    }

    entry.root.visible = true;

    const frameIdx = animFrame & 3;
    if (entry.flagMesh) {
      const mat = entry.flagMesh.material as THREE.MeshBasicMaterial;
      const prefix =
        poi.owner === 'player'
          ? 'flag_blue'
          : poi.owner === 'enemy'
            ? 'flag_red'
            : 'flag_neutral';
      const tex = this.getPixelTexture(`/assets/homm2/sprites/${prefix}_${frameIdx}.png`);
      if (mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }
    }

    if (entry.monsterKey && entry.mainBillboard) {
      const mat = entry.mainBillboard.material as THREE.MeshBasicMaterial;
      const tex = this.getPixelTexture(
        `/assets/homm2/sprites/monster_${entry.monsterKey}_${frameIdx}.png`
      );
      if (mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }
    }
  }

  // ============================================================================
  // HoMM2 Mounted Knight Hero Sprite (KNGT32.ICN + B-FLAG32.ICN + SHADOW32.ICN)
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
    this.heroRoot.add(this.heroSelectionRing);

    const w = this.tileSize * 1.45;
    const h = w * (56 / 68);
    const geo = new THREE.PlaneGeometry(w, h);
    geo.translate(0, h * 0.5, 0);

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
    this.heroAnimFrame = frame % 4;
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
      const id = this.coordToInstance.get(this.coordKey(col, row));
      if (id !== undefined) {
        nextInstanceId = id;
      }
    }

    if (this.hoveredInstanceId !== nextInstanceId) {
      const prevId = this.hoveredInstanceId;
      this.hoveredInstanceId = nextInstanceId;
      if (prevId !== null) this.updateSingleTileColor(prevId);
      if (nextInstanceId !== null) this.updateSingleTileColor(nextInstanceId);
      this.markTileColorsDirty();
    }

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

    const arrowPlaneGeo = new THREE.PlaneGeometry(
      this.tileSize * 0.88,
      this.tileSize * 0.88
    );
    arrowPlaneGeo.rotateX(-Math.PI / 2);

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
      });

      const world = this.squareToWorld(curr.col, curr.row);
      const arrowMesh = new THREE.Mesh(arrowPlaneGeo, mat);
      arrowMesh.position.set(world.x, 0.045, world.z);
      arrowMesh.renderOrder = 300 + i;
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
        const poiId =
          this.poiByCoordKey.get(this.coordKey(meta.col, meta.row)) ?? null;
        return {
          col: meta.col,
          row: meta.row,
          hex: { ...meta.hex },
          poiId,
        };
      }
    }

    const poiPickMeshes: THREE.Object3D[] = [];
    for (const entry of this.poiEntries.values()) {
      if (entry.root.visible) {
        poiPickMeshes.push(entry.pickMesh);
      }
    }

    if (poiPickMeshes.length > 0) {
      const poiHits = this.raycaster.intersectObjects(poiPickMeshes, false);
      if (poiHits.length > 0) {
        const hitPoiId = poiHits[0].object.userData?.poiId as string | undefined;
        if (hitPoiId) {
          const poiEntry = this.poiEntries.get(hitPoiId);
          if (poiEntry) {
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
  // Frame Update Loop
  // ============================================================================

  public update(dtSec: number): void {
    if (!this.overworldGroup.visible) return;

    const nowSec = performance.now() * 0.001;

    // 1. Update HoMM2 Mounted Knight Hero 8-Directional Gallop & Movement
    if (this.heroRoot) {
      if (this.heroWaypoints.length > 0) {
        const targetWp = this.heroWaypoints[this.heroWaypointIndex];
        const pos = this.heroRoot.position;
        const dx = targetWp.x - pos.x;
        const dz = targetWp.z - pos.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.01) {
          const dir = this.vectorToCompassDir(dx, dz);
          this.heroAnimTimer += dtSec * 10.5;
          const frame = Math.floor(this.heroAnimTimer) % 4;
          const approxRow = pos.z / this.tileSize + (this.rows - 1) * 0.5;
          const approxCol = pos.x / this.tileSize + (this.cols - 1) * 0.5;
          this.updateHeroSpriteFrame(dir, frame, approxRow, approxCol);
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
      }

      if (this.heroSelectionRing) {
        const pulse = 1 + Math.sin(nowSec * 4.0) * 0.06;
        this.heroSelectionRing.scale.set(pulse, pulse, 1);
      }
    }

    // 2. Cycle Animated Map Sprites (Fluttering Flags & Monster Idle Frames at 4.5 fps)
    this.mapSpriteAnimTimer += dtSec * 4.5;
    const mapFrame = Math.floor(this.mapSpriteAnimTimer) & 3;
    if (mapFrame !== this.lastMapSpriteFrame) {
      this.lastMapSpriteFrame = mapFrame;
      for (const entry of this.poiEntries.values()) {
        if (entry.root.visible) {
          this.updatePOIVisualState(entry, mapFrame);
        }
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

    // 4. Update Ambient Meadow Fireflies & Volcanic Embers
    for (const mote of this.ambientMotes) {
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
      group.remove(group.children[0]);
    }
  }

  public dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    this.poiEntries.clear();
    this.scene.remove(this.overworldGroup);
  }
}
