import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GameMode } from '../types/contracts';

export interface ScreenProjection {
  x: number;
  y: number;
  visible: boolean;
}

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly controls: OrbitControls;
  public readonly canvas: HTMLCanvasElement;

  private readonly scratchProjVec = new THREE.Vector3();
  private readonly boundOnResize: () => void;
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
    this.scene.fog = new THREE.FogExp2(0x0b0f19, 0.022);

    const width = this.canvas.clientWidth || window.innerWidth || 1280;
    const height = this.canvas.clientHeight || window.innerHeight || 720;

    this.camera = new THREE.PerspectiveCamera(38, width / Math.max(1, height), 0.1, 120);
    this.camera.position.set(0, 12.5, 10.5);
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
    this.controls.minDistance = 7.0;
    this.controls.maxDistance = 24.0;
    this.controls.minPolarAngle = Math.PI * 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.42;
    // Keep LEFT mouse button completely free for dragging units & artifacts!
    this.controls.mouseButtons = {
      LEFT: null as unknown as THREE.MOUSE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    this.controls.update();

    this.pedestalGroup = new THREE.Group();
    this.pedestalGroup.name = 'ArenaPedestal';
    this.scene.add(this.pedestalGroup);

    this.setupLighting();
    this.setupArenaPedestal();

    this.boundOnResize = () => this.resize();
    window.addEventListener('resize', this.boundOnResize);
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

  /**
   * Adjusts the camera and OrbitControls framing for either the 12x10 Overworld Kingdom
   * or the 7x8 Tactical Arena board.
   */
  public setCameraMode(
    mode: GameMode,
    targetXOrFocus: number | { x: number; z: number } = 0,
    targetZ = 0.5
  ): void {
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
      this.controls.maxDistance = 34.0;
      this.camera.position.set(resolvedX, 18.2, resolvedZ + 11.8);
      this.controls.target.set(resolvedX, 0, resolvedZ + 0.3);
    } else {
      this.controls.maxDistance = 24.0;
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

  public update(_dtSec = 0.016): void {
    this.controls.update();
  }

  public render(): void {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.boundOnResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
