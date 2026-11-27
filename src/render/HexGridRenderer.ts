import * as THREE from 'three';
import { AxialCoord, CombatPhase, OffsetCoord, WorldVec2 } from '../types/contracts';

export interface HexTileMeta {
  instanceId: number;
  col: number;
  row: number;
  hex: AxialCoord;
  worldX: number;
  worldZ: number;
  isPlayerZone: boolean;
}

export interface HexGridConfig {
  cols?: number;
  rows?: number;
  hexRadius?: number;
  hexHeight?: number;
  playerZoneRows?: number[];
  enemyZoneRows?: number[];
}

/**
 * Pure coordinate helpers matching `src/math/HexMath.ts` 100% for flat-top hexes.
 */
export function offsetToAxialRender(col: number, row: number): AxialCoord {
  return {
    q: col,
    r: row - Math.floor(col / 2),
  };
}

export function axialToOffsetRender(hex: AxialCoord): OffsetCoord {
  return {
    col: hex.q,
    row: hex.r + Math.floor(hex.q / 2),
  };
}

export function hexToWorldRender(
  hex: AxialCoord,
  hexRadius = 1.0,
  cols = 7,
  rows = 8
): WorldVec2 {
  const boardCenterX = hexRadius * 1.5 * ((cols - 1) / 2);
  const boardCenterZ = hexRadius * Math.sqrt(3) * ((rows - 1) / 2 + 0.25);
  const x = hexRadius * 1.5 * hex.q - boardCenterX;
  const z = hexRadius * Math.sqrt(3) * (hex.r + hex.q / 2) - boardCenterZ;
  return { x, z };
}

interface ActiveFlash {
  instanceId: number;
  color: THREE.Color;
  expiresAtMs: number;
}

export class HexGridRenderer {
  public readonly cols: number;
  public readonly rows: number;
  public readonly hexRadius: number;
  public readonly hexHeight: number;
  public readonly playerZoneRows: Set<number>;

  private readonly scene: THREE.Scene;
  private readonly rootGroup: THREE.Group;
  private readonly instancedMesh: THREE.InstancedMesh;
  private readonly rimInstancedMesh: THREE.InstancedMesh;

  private readonly instanceToMeta = new Map<number, HexTileMeta>();
  private readonly keyToInstance = new Map<string, number>();
  private readonly activeFlashes = new Map<number, ActiveFlash>();

  private currentPhase: CombatPhase = 'PLACEMENT';
  private hoveredInstanceId: number | null = null;
  private hoveredValidDrop = true;
  private selectedInstanceId: number | null = null;

  // Palette colors
  private readonly colorPlayerPlacement = new THREE.Color(0x1e3a5f);
  private readonly colorPlayerCombat = new THREE.Color(0x17253b);
  private readonly colorEnemyPlacement = new THREE.Color(0x4c1d24);
  private readonly colorEnemyCombat = new THREE.Color(0x36181e);

  private readonly colorHoverValid = new THREE.Color(0x38bdf8);
  private readonly colorHoverInvalid = new THREE.Color(0xef4444);
  private readonly colorSelected = new THREE.Color(0xfbbf24);

  private readonly colorRimPlayer = new THREE.Color(0x3b82f6);
  private readonly colorRimEnemy = new THREE.Color(0x991b1b);
  private readonly colorRimHover = new THREE.Color(0x7dd3fc);
  private readonly colorRimSelected = new THREE.Color(0xfde047);

  private readonly scratchColor = new THREE.Color();

  constructor(scene: THREE.Scene, config: HexGridConfig = {}) {
    this.scene = scene;
    this.cols = config.cols ?? 7;
    this.rows = config.rows ?? 8;
    this.hexRadius = config.hexRadius ?? 1.0;
    this.hexHeight = config.hexHeight ?? 0.22;
    this.playerZoneRows = new Set(config.playerZoneRows ?? [0, 1, 2, 3]);

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'HexGridGroup';
    this.scene.add(this.rootGroup);

    const totalTiles = this.cols * this.rows;

    // Flat-top hexagonal prism: rotating CylinderGeometry(..., 6) by PI / 6 aligns vertices along X
    // and flat edges along Z, matching flat-top axial coordinate spacing (dx = 1.5 * R).
    const tileGeo = new THREE.CylinderGeometry(
      this.hexRadius * 0.93,
      this.hexRadius * 0.97,
      this.hexHeight,
      6
    );
    tileGeo.rotateY(Math.PI / 6);

    const tileMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.22,
    });

    this.instancedMesh = new THREE.InstancedMesh(tileGeo, tileMat, totalTiles);
    this.instancedMesh.name = 'HexGridInstancedMesh';
    this.instancedMesh.receiveShadow = true;
    this.instancedMesh.castShadow = true;
    this.rootGroup.add(this.instancedMesh);

    // Ornate bevel rim ring on top of each hex tile for crisp tactical readability
    const rimGeo = new THREE.RingGeometry(this.hexRadius * 0.84, this.hexRadius * 0.925, 6);
    rimGeo.rotateX(-Math.PI / 2);
    // RingGeometry in XY plane starts vertex 0 at +X, so rotating -PI/2 around X leaves vertex 0 at +X (flat-top!)
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    this.rimInstancedMesh = new THREE.InstancedMesh(rimGeo, rimMat, totalTiles);
    this.rimInstancedMesh.name = 'HexGridRimInstancedMesh';
    this.rootGroup.add(this.rimInstancedMesh);

    this.buildGridInstances();
    this.refreshAllColors();
  }

  private buildGridInstances(): void {
    const dummy = new THREE.Object3D();
    const rimDummy = new THREE.Object3D();
    let instanceId = 0;

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const hex = offsetToAxialRender(col, row);
        const world = hexToWorldRender(hex, this.hexRadius, this.cols, this.rows);
        const isPlayerZone = this.playerZoneRows.has(row);

        dummy.position.set(world.x, -this.hexHeight * 0.5, world.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.instancedMesh.setMatrixAt(instanceId, dummy.matrix);

        rimDummy.position.set(world.x, 0.004, world.z);
        rimDummy.rotation.set(0, 0, 0);
        rimDummy.scale.set(1, 1, 1);
        rimDummy.updateMatrix();
        this.rimInstancedMesh.setMatrixAt(instanceId, rimDummy.matrix);

        const meta: HexTileMeta = {
          instanceId,
          col,
          row,
          hex,
          worldX: world.x,
          worldZ: world.z,
          isPlayerZone,
        };
        this.instanceToMeta.set(instanceId, meta);
        this.keyToInstance.set(this.hexKey(hex), instanceId);

        instanceId++;
      }
    }

    this.instancedMesh.instanceMatrix.needsUpdate = true;
    this.rimInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  private hexKey(hex: AxialCoord): string {
    return `${hex.q},${hex.r}`;
  }

  public getInstancedMesh(): THREE.InstancedMesh {
    return this.instancedMesh;
  }

  public getHexFromInstanceId(
    instanceId: number
  ): { hex: AxialCoord; col: number; row: number } | null {
    const meta = this.instanceToMeta.get(instanceId);
    if (!meta) return null;
    return {
      hex: { q: meta.hex.q, r: meta.hex.r },
      col: meta.col,
      row: meta.row,
    };
  }

  public getInstanceIdFromHex(hex: AxialCoord): number | null {
    const id = this.keyToInstance.get(this.hexKey(hex));
    return id !== undefined ? id : null;
  }

  public getTileMeta(hex: AxialCoord): HexTileMeta | null {
    const id = this.getInstanceIdFromHex(hex);
    if (id === null) return null;
    return this.instanceToMeta.get(id) ?? null;
  }

  public hexToWorld3D(hex: AxialCoord, y = 0): THREE.Vector3 {
    const w = hexToWorldRender(hex, this.hexRadius, this.cols, this.rows);
    return new THREE.Vector3(w.x, y, w.z);
  }

  public setPhase(phase: CombatPhase): void {
    if (this.currentPhase !== phase) {
      this.currentPhase = phase;
      this.refreshAllColors();
    }
  }

  public setHoveredHex(hex: AxialCoord | null, isValidDrop = true): void {
    const nextId = hex ? this.getInstanceIdFromHex(hex) : null;
    if (this.hoveredInstanceId === nextId && this.hoveredValidDrop === isValidDrop) {
      return;
    }
    const prevId = this.hoveredInstanceId;
    this.hoveredInstanceId = nextId;
    this.hoveredValidDrop = isValidDrop;

    if (prevId !== null) this.updateSingleInstanceColor(prevId);
    if (nextId !== null) this.updateSingleInstanceColor(nextId);
    this.markColorsDirty();
  }

  public setSelectedHex(hex: AxialCoord | null): void {
    const nextId = hex ? this.getInstanceIdFromHex(hex) : null;
    if (this.selectedInstanceId === nextId) return;
    const prevId = this.selectedInstanceId;
    this.selectedInstanceId = nextId;

    if (prevId !== null) this.updateSingleInstanceColor(prevId);
    if (nextId !== null) this.updateSingleInstanceColor(nextId);
    this.markColorsDirty();
  }

  public flashHex(hex: AxialCoord, colorHex: number, durationMs = 360): void {
    const instanceId = this.getInstanceIdFromHex(hex);
    if (instanceId === null) return;
    this.activeFlashes.set(instanceId, {
      instanceId,
      color: new THREE.Color(colorHex),
      expiresAtMs: performance.now() + durationMs,
    });
    this.updateSingleInstanceColor(instanceId);
    this.markColorsDirty();
  }

  public update(): void {
    if (this.activeFlashes.size === 0) return;
    const now = performance.now();
    let changed = false;
    for (const [instanceId, flash] of this.activeFlashes.entries()) {
      if (now >= flash.expiresAtMs) {
        this.activeFlashes.delete(instanceId);
        this.updateSingleInstanceColor(instanceId);
        changed = true;
      }
    }
    if (changed) {
      this.markColorsDirty();
    }
  }

  private refreshAllColors(): void {
    for (const instanceId of this.instanceToMeta.keys()) {
      this.updateSingleInstanceColor(instanceId);
    }
    this.markColorsDirty();
  }

  private updateSingleInstanceColor(instanceId: number): void {
    const meta = this.instanceToMeta.get(instanceId);
    if (!meta) return;

    const flash = this.activeFlashes.get(instanceId);
    if (flash) {
      this.instancedMesh.setColorAt(instanceId, flash.color);
      this.rimInstancedMesh.setColorAt(instanceId, flash.color);
      return;
    }

    if (this.hoveredInstanceId === instanceId) {
      const hoverColor = this.hoveredValidDrop ? this.colorHoverValid : this.colorHoverInvalid;
      this.instancedMesh.setColorAt(instanceId, hoverColor);
      this.rimInstancedMesh.setColorAt(instanceId, this.colorRimHover);
      return;
    }

    if (this.selectedInstanceId === instanceId) {
      this.instancedMesh.setColorAt(instanceId, this.colorSelected);
      this.rimInstancedMesh.setColorAt(instanceId, this.colorRimSelected);
      return;
    }

    const isPlacement = this.currentPhase === 'PLACEMENT';
    if (meta.isPlayerZone) {
      this.scratchColor.copy(
        isPlacement ? this.colorPlayerPlacement : this.colorPlayerCombat
      );
      // Subtle checkerboard shade variation for tabletop tactical depth
      if ((meta.col + meta.row) % 2 === 1) {
        this.scratchColor.multiplyScalar(1.12);
      }
      this.instancedMesh.setColorAt(instanceId, this.scratchColor);
      this.rimInstancedMesh.setColorAt(instanceId, this.colorRimPlayer);
    } else {
      this.scratchColor.copy(
        isPlacement ? this.colorEnemyPlacement : this.colorEnemyCombat
      );
      if ((meta.col + meta.row) % 2 === 1) {
        this.scratchColor.multiplyScalar(1.12);
      }
      this.instancedMesh.setColorAt(instanceId, this.scratchColor);
      this.rimInstancedMesh.setColorAt(instanceId, this.colorRimEnemy);
    }
  }

  private markColorsDirty(): void {
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
    if (this.rimInstancedMesh.instanceColor) {
      this.rimInstancedMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.instancedMesh.geometry.dispose();
    (this.instancedMesh.material as THREE.Material).dispose();
    this.rimInstancedMesh.geometry.dispose();
    (this.rimInstancedMesh.material as THREE.Material).dispose();
    this.scene.remove(this.rootGroup);
  }
}
