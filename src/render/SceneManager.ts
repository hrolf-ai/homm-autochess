import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraViewportNormalized, GameMode } from '../types/contracts';

export interface ScreenProjection {
  x: number;
  y: number;
  visible: boolean;
}

export interface OverworldCameraBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const PAN_KEY_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly controls: OrbitControls;
  public readonly canvas: HTMLCanvasElement;

  private cameraMode: GameMode = 'OVERWORLD';
  private overworldBounds: OverworldCameraBounds = {
    minX: -12,
    maxX: 12,
    minZ: -12,
    maxZ: 12,
  };

  private readonly pressedKeys = new Set<string>();
  private smoothPanTarget: { x: number; z: number } | null = null;
  private lastStepPerfMs = 0;

  private readonly scratchProjVec = new THREE.Vector3();
  private readonly scratchRayHit = new THREE.Vector3();
  private readonly scratchNdc = new THREE.Vector2();
  private readonly viewportRaycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private readonly arenaFog = new THREE.FogExp2(0x0b0f19, 0.022);
  private readonly boundOnResize: () => void;
  private readonly boundOnKeyDown: (e: KeyboardEvent) => void;
  private readonly boundOnKeyUp: (e: KeyboardEvent) => void;
  private readonly boundOnBlur: () => void;
  private readonly boundOnPointerDown: (e: PointerEvent) => void;

  private pedestalGroup: THREE.Group;

  constructor(canvasOrSelector: HTMLCanvasElement | string = '#battle-canvas') {
    let resolvedCanvas: HTMLCanvasElement | null = null;
    if (typeof canvasOrSelector === 'string') {
      resolvedCanvas = document.querySelector<HTMLCanvasElement>(canvasOrSelector);
      if (!resolvedCanvas) {
        resolvedCanvas = document.getElementById(
          canvasOrSelector.replace(/^#/, '')
        ) as HTMLCanvasElement | null;
      }
    } else {
      resolvedCanvas = canvasOrSelector;
    }

    if (!resolvedCanvas) {
      resolvedCanvas = document.createElement('canvas');
      resolvedCanvas.id = 'battle-canvas';
      document.body.appendChild(resolvedCanvas);
    }
    this.canvas = resolvedCanvas;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0f19);
    this.scene.fog = null;

    const width = this.canvas.clientWidth || window.innerWidth || 1280;
    const height = this.canvas.clientHeight || window.innerHeight || 720;

    this.camera = new THREE.PerspectiveCamera(38, width / Math.max(1, height), 0.1, 260);
    this.camera.position.set(0, 18.2, 12.3);
    this.camera.lookAt(0, 0, 0.5);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.set(0, 0, 0.5);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 8.0;
    this.controls.maxDistance = 42.0;
    this.controls.minPolarAngle = Math.PI * 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.42;
    // Keep LEFT mouse button completely free for clicking tiles, dragging units & artifacts!
    this.controls.mouseButtons = {
      LEFT: null as unknown as THREE.MOUSE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.update();

    this.pedestalGroup = new THREE.Group();
    this.pedestalGroup.name = 'ArenaPedestal';
    this.scene.add(this.pedestalGroup);

    this.setupLighting();
    this.setupArenaPedestal();

    this.boundOnResize = () => this.resize();
    this.boundOnKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.boundOnKeyUp = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.boundOnBlur = () => this.pressedKeys.clear();
    this.boundOnPointerDown = (e: PointerEvent) => {
      if (e.button === 1 || e.button === 2) {
        this.smoothPanTarget = null;
      }
    };

    window.addEventListener('resize', this.boundOnResize);
    window.addEventListener('keydown', this.boundOnKeyDown);
    window.addEventListener('keyup', this.boundOnKeyUp);
    window.addEventListener('blur', this.boundOnBlur);
    this.canvas.addEventListener('pointerdown', this.boundOnPointerDown);
  }

  private isTextInputFocused(): boolean {
    if (typeof document === 'undefined') return false;
    const el = document.activeElement as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    return Boolean(el.isContentEditable);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!PAN_KEY_CODES.has(e.code)) return;
    if (this.isTextInputFocused()) {
      this.pressedKeys.clear();
      return;
    }
    if (this.cameraMode === 'OVERWORLD' && e.code.startsWith('Arrow')) {
      e.preventDefault();
    }
    this.pressedKeys.add(e.code);
    this.smoothPanTarget = null;
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.pressedKeys.delete(e.code);
  }

  private setupLighting(): void {
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e1b4b, 0.78);
    hemiLight.position.set(0, 20, 0);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4d6, 1.85);
    keyLight.position.set(9, 17, 10);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 48;
    const d = 14.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.75);
    rimLight.position.set(-10, 11, -11);
    this.scene.add(rimLight);

    const warmFill = new THREE.PointLight(0xf59e0b, 0.55, 25);
    warmFill.position.set(0, 4.5, 0);
    this.scene.add(warmFill);
  }

  private setupArenaPedestal(): void {
    // Ornate dark stone war-table slab beneath the hex tiles
    const baseGeo = new THREE.BoxGeometry(13.8, 0.7, 16.4);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x131926,
      roughness: 0.75,
      metalness: 0.25,
    });
    const baseSlab = new THREE.Mesh(baseGeo, baseMat);
    baseSlab.position.set(0, -0.58, 0);
    baseSlab.receiveShadow = true;
    this.pedestalGroup.add(baseSlab);

    // Gilded brass trim border framing the war table
    const trimGeo = new THREE.BoxGeometry(14.15, 0.24, 16.75);
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x926c2c,
      roughness: 0.38,
      metalness: 0.78,
    });
    const trimMesh = new THREE.Mesh(trimGeo, trimMat);
    trimMesh.position.set(0, -0.56, 0);
    trimMesh.receiveShadow = true;
    this.pedestalGroup.add(trimMesh);

    // Subtle battlefield divider line at row boundary between Player (0..3) and Enemy (4..7)
    const dividerGeo = new THREE.BoxGeometry(12.2, 0.04, 0.08);
    const dividerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
    });
    const divider = new THREE.Mesh(dividerGeo, dividerMat);
    divider.position.set(0, -0.18, 0);
    this.pedestalGroup.add(divider);
  }

  public getCameraMode(): GameMode {
    return this.cameraMode;
  }

  /**
   * Configures world-space pan/clamp bounds for the scrollable Overworld Kingdom map
   * (supports 12x10, 24x24, 36x36, and 72x72 Broken Alliance).
   */
  public setOverworldBounds(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number
  ): void {
    this.overworldBounds = {
      minX: Math.min(minX, maxX),
      maxX: Math.max(minX, maxX),
      minZ: Math.min(minZ, maxZ),
      maxZ: Math.max(minZ, maxZ),
    };
    if (this.cameraMode === 'OVERWORLD') {
      this.clampOverworldCameraToBounds();
      this.controls.update();
    }
  }

  public getOverworldBounds(): OverworldCameraBounds {
    return { ...this.overworldBounds };
  }

  private clampToBounds(worldX: number, worldZ: number): { x: number; z: number } {
    const x = Math.max(
      this.overworldBounds.minX,
      Math.min(this.overworldBounds.maxX, worldX)
    );
    const z = Math.max(
      this.overworldBounds.minZ,
      Math.min(this.overworldBounds.maxZ, worldZ)
    );
    return { x, z };
  }

  private clampOverworldCameraToBounds(): void {
    const clamped = this.clampToBounds(
      this.controls.target.x,
      this.controls.target.z
    );
    const dx = clamped.x - this.controls.target.x;
    const dz = clamped.z - this.controls.target.z;
    if (Math.abs(dx) > 1e-5 || Math.abs(dz) > 1e-5) {
      this.controls.target.x += dx;
      this.controls.target.z += dz;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
    }
  }

  /**
   * Shifts both OrbitControls.target and camera.position by (dx, dz) so the camera's
   * isometric tilt and zoom distance stay locked while centering on (worldX, worldZ).
   */
  public panCameraToWorld(
    worldX: number,
    worldZ: number,
    immediate = false
  ): void {
    const clamped = this.clampToBounds(worldX, worldZ);
    if (immediate) {
      this.smoothPanTarget = null;
      const dx = clamped.x - this.controls.target.x;
      const dz = clamped.z - this.controls.target.z;
      this.controls.target.x += dx;
      this.controls.target.z += dz;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
      this.controls.update();
    } else {
      this.smoothPanTarget = clamped;
    }
  }

  /**
   * Maps 0..1 normalized HoMM2 Minimap Radar click/drag coordinates into Overworld world space
   * and centers the camera immediately.
   */
  public panOverworldNormalized(normX: number, normY: number): void {
    const nx = Math.max(0, Math.min(1, normX));
    const ny = Math.max(0, Math.min(1, normY));
    const spanX = this.overworldBounds.maxX - this.overworldBounds.minX;
    const spanZ = this.overworldBounds.maxZ - this.overworldBounds.minZ;
    const worldX = this.overworldBounds.minX + nx * spanX;
    const worldZ = this.overworldBounds.minZ + ny * spanZ;
    this.panCameraToWorld(worldX, worldZ, true);
  }

  /**
   * Intersects the 4 screen corners against the y = 0 Overworld plane and normalizes
   * the visible camera footprint into 0..1 coordinates for the Top-Right HoMM2 Minimap Radar.
   */
  public getOverworldViewportNormalized(): CameraViewportNormalized {
    const { minX, maxX, minZ, maxZ } = this.overworldBounds;
    const spanX = Math.max(0.001, maxX - minX);
    const spanZ = Math.max(0.001, maxZ - minZ);

    this.camera.updateMatrixWorld();

    const cornersNDC: Array<[number, number]> = [
      [-1, 1],  // Top-Left (0, 0)
      [1, 1],   // Top-Right (1, 0)
      [1, -1],  // Bottom-Right (1, 1)
      [-1, -1], // Bottom-Left (0, 1)
    ];

    let hitMinX = Infinity;
    let hitMaxX = -Infinity;
    let hitMinZ = Infinity;
    let hitMaxZ = -Infinity;
    let validHits = 0;

    for (const [ndcX, ndcY] of cornersNDC) {
      this.scratchNdc.set(ndcX, ndcY);
      this.viewportRaycaster.setFromCamera(this.scratchNdc, this.camera);
      const hit = this.viewportRaycaster.ray.intersectPlane(
        this.groundPlane,
        this.scratchRayHit
      );
      if (hit) {
        if (hit.x < hitMinX) hitMinX = hit.x;
        if (hit.x > hitMaxX) hitMaxX = hit.x;
        if (hit.z < hitMinZ) hitMinZ = hit.z;
        if (hit.z > hitMaxZ) hitMaxZ = hit.z;
        validHits++;
      }
    }

    let worldW: number;
    let worldH: number;
    if (validHits === 4) {
      worldW = hitMaxX - hitMinX;
      worldH = hitMaxZ - hitMinZ;
    } else {
      const dist = this.camera.position.distanceTo(this.controls.target);
      const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
      worldH = 2 * dist * Math.tan(vFovRad * 0.5) * 1.25;
      worldW = worldH * this.camera.aspect;
    }

    const centerX = Math.max(
      0,
      Math.min(1, (this.controls.target.x - minX) / spanX)
    );
    const centerY = Math.max(
      0,
      Math.min(1, (this.controls.target.z - minZ) / spanZ)
    );
    const width = Math.max(0.03, Math.min(1, worldW / spanX));
    const height = Math.max(0.03, Math.min(1, worldH / spanZ));

    return {
      centerX,
      centerY,
      width,
      height,
    };
  }

  /**
   * Adjusts the camera, fog, zoom range, and OrbitControls mouse bindings for either
   * the scrollable Overworld Kingdom (up to 72x72) or the 7x8 Tactical Arena board.
   */
  public setCameraMode(
    mode: GameMode,
    targetXOrFocus: number | { x: number; z: number } = 0,
    targetZ = 0.5
  ): void {
    this.cameraMode = mode;
    this.smoothPanTarget = null;
    this.pressedKeys.clear();

    let resolvedX = 0;
    let resolvedZ = 0.5;
    if (typeof targetXOrFocus === 'object' && targetXOrFocus !== null) {
      resolvedX = targetXOrFocus.x;
      resolvedZ = targetXOrFocus.z;
    } else {
      resolvedX = targetXOrFocus;
      resolvedZ = targetZ;
    }

    if (mode === 'OVERWORLD') {
      const clamped = this.clampToBounds(resolvedX, resolvedZ);
      this.scene.fog = null;
      this.camera.far = 260;
      this.camera.updateProjectionMatrix();

      this.controls.minDistance = 8.0;
      this.controls.maxDistance = 42.0;
      this.controls.screenSpacePanning = false;
      this.controls.mouseButtons = {
        LEFT: null as unknown as THREE.MOUSE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      };

      this.camera.position.set(clamped.x, 18.2, clamped.z + 11.8);
      this.controls.target.set(clamped.x, 0, clamped.z + 0.3);
    } else {
      this.scene.fog = this.arenaFog;
      this.camera.far = 120;
      this.camera.updateProjectionMatrix();

      this.controls.minDistance = 7.0;
      this.controls.maxDistance = 24.0;
      this.controls.screenSpacePanning = false;
      this.controls.mouseButtons = {
        LEFT: null as unknown as THREE.MOUSE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      };

      this.camera.position.set(0, 12.5, 10.5);
      this.controls.target.set(0, 0, 0.5);
    }
    this.controls.update();
  }

  /**
   * Toggles visibility of the Arena pedestal and Arena hex grid/combat groups when switching
   * between the Overworld and the Tactical Combat Arena.
   */
  public setArenaPedestalVisible(visible: boolean): void {
    this.pedestalGroup.visible = visible;
    for (const child of this.scene.children) {
      if (
        child.name === 'HexGridGroup' ||
        child.name === 'UnitsVisualGroup' ||
        child.name === 'CombatUnitsGroup' ||
        child.name === 'CombatVFXGroup' ||
        child.name === 'VFXGroup'
      ) {
        child.visible = visible;
      }
    }
  }

  /**
   * Projects a 3D world position into 2D screen pixel coordinates relative to the canvas.
   */
  public projectToScreen(worldPos: THREE.Vector3): ScreenProjection {
    this.scratchProjVec.copy(worldPos);
    this.scratchProjVec.project(this.camera);

    const width = this.canvas.clientWidth || window.innerWidth || 1;
    const height = this.canvas.clientHeight || window.innerHeight || 1;

    const x = (this.scratchProjVec.x * 0.5 + 0.5) * width;
    const y = (-this.scratchProjVec.y * 0.5 + 0.5) * height;
    const visible = this.scratchProjVec.z >= -1 && this.scratchProjVec.z <= 1;

    return { x, y, visible };
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    const width = (parent ? parent.clientWidth : window.innerWidth) || window.innerWidth || 1280;
    const height = (parent ? parent.clientHeight : window.innerHeight) || window.innerHeight || 720;

    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private stepOverworldNavigation(dtSec: number): void {
    if (this.cameraMode !== 'OVERWORLD' || !this.controls.enabled) return;

    if (this.pressedKeys.size > 0 && !this.isTextInputFocused()) {
      let moveX = 0;
      let moveZ = 0;
      if (this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft')) {
        moveX -= 1;
      }
      if (this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight')) {
        moveX += 1;
      }
      if (this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp')) {
        moveZ -= 1;
      }
      if (this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown')) {
        moveZ += 1;
      }

      if (moveX !== 0 || moveZ !== 0) {
        this.smoothPanTarget = null;
        const len = Math.hypot(moveX, moveZ);
        const camDist = this.camera.position.distanceTo(this.controls.target);
        const panSpeed = Math.max(15, camDist * 0.95);
        const stepX = (moveX / len) * panSpeed * dtSec;
        const stepZ = (moveZ / len) * panSpeed * dtSec;

        const nextTarget = this.clampToBounds(
          this.controls.target.x + stepX,
          this.controls.target.z + stepZ
        );
        const actualDx = nextTarget.x - this.controls.target.x;
        const actualDz = nextTarget.z - this.controls.target.z;

        this.controls.target.x += actualDx;
        this.controls.target.z += actualDz;
        this.camera.position.x += actualDx;
        this.camera.position.z += actualDz;
      }
    } else if (this.smoothPanTarget) {
      const remX = this.smoothPanTarget.x - this.controls.target.x;
      const remZ = this.smoothPanTarget.z - this.controls.target.z;
      const dist = Math.hypot(remX, remZ);
      if (dist < 0.03) {
        this.controls.target.x += remX;
        this.controls.target.z += remZ;
        this.camera.position.x += remX;
        this.camera.position.z += remZ;
        this.smoothPanTarget = null;
      } else {
        const alpha = 1 - Math.exp(-8.5 * dtSec);
        const stepX = remX * alpha;
        const stepZ = remZ * alpha;
        this.controls.target.x += stepX;
        this.controls.target.z += stepZ;
        this.camera.position.x += stepX;
        this.camera.position.z += stepZ;
      }
    }
  }

  public update(dtSec = 0.016): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastStepPerfMs = nowMs;

    this.stepOverworldNavigation(Math.min(0.1, Math.max(0.001, dtSec)));
    this.controls.update();
    if (this.cameraMode === 'OVERWORLD') {
      this.clampOverworldCameraToBounds();
    }
  }

  public render(): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedSinceUpdateMs = nowMs - this.lastStepPerfMs;
    if (elapsedSinceUpdateMs > 4) {
      const dtSec =
        this.lastStepPerfMs > 0
          ? Math.min(0.05, Math.max(0.001, elapsedSinceUpdateMs * 0.001))
          : 0.016;
      this.lastStepPerfMs = nowMs;
      this.stepOverworldNavigation(dtSec);
    }

    this.controls.update();
    if (this.cameraMode === 'OVERWORLD') {
      this.clampOverworldCameraToBounds();
    }
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.boundOnResize);
    window.removeEventListener('keydown', this.boundOnKeyDown);
    window.removeEventListener('keyup', this.boundOnKeyUp);
    window.removeEventListener('blur', this.boundOnBlur);
    this.canvas.removeEventListener('pointerdown', this.boundOnPointerDown);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
