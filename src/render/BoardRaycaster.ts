import * as THREE from 'three';
import { AxialCoord } from '../types/contracts';
import { HexGridRenderer } from './HexGridRenderer';
import { UnitVisualController } from './UnitVisualController';

export interface RaycastHitResult {
  hex: AxialCoord | null;
  col: number | null;
  row: number | null;
  unitId: string | null;
  worldPoint: THREE.Vector3 | null;
}

export class BoardRaycaster {
  private readonly camera: THREE.Camera;
  private readonly canvas: HTMLCanvasElement;
  private readonly hexGrid: HexGridRenderer;
  private readonly unitVisuals: UnitVisualController;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly planeIntersectPoint = new THREE.Vector3();

  constructor(
    camera: THREE.Camera,
    canvas: HTMLCanvasElement,
    hexGrid: HexGridRenderer,
    unitVisuals: UnitVisualController
  ) {
    this.camera = camera;
    this.canvas = canvas;
    this.hexGrid = hexGrid;
    this.unitVisuals = unitVisuals;
  }

  /**
   * Raycasts from client screen coordinates (e.g. PointerEvent.clientX / clientY)
   * against deployed 3D unit pick meshes, the instanced hex grid, and the y=0 ground plane.
   */
  public raycastPointer(clientX: number, clientY: number): RaycastHitResult {
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || 1;
    const height = rect.height || 1;

    this.pointerNDC.x = ((clientX - rect.left) / width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    let unitId: string | null = null;
    const pickMeshes = this.unitVisuals.getUnitPickMeshes();
    if (pickMeshes.length > 0) {
      const unitHits = this.raycaster.intersectObjects(pickMeshes, true);
      if (unitHits.length > 0) {
        unitId = this.unitVisuals.getUnitIdFromObject(unitHits[0].object);
      }
    }

    let hex: AxialCoord | null = null;
    let col: number | null = null;
    let row: number | null = null;
    let worldPoint: THREE.Vector3 | null = null;

    const hexMesh = this.hexGrid.getInstancedMesh();
    const hexHits = this.raycaster.intersectObject(hexMesh, false);
    if (hexHits.length > 0 && hexHits[0].instanceId !== undefined) {
      const tileInfo = this.hexGrid.getHexFromInstanceId(hexHits[0].instanceId);
      if (tileInfo) {
        hex = tileInfo.hex;
        col = tileInfo.col;
        row = tileInfo.row;
      }
      worldPoint = hexHits[0].point.clone();
    }

    if (!worldPoint) {
      const hitPlane = this.raycaster.ray.intersectPlane(
        this.groundPlane,
        this.planeIntersectPoint
      );
      if (hitPlane) {
        worldPoint = hitPlane.clone();
      }
    }

    return {
      hex,
      col,
      row,
      unitId,
      worldPoint,
    };
  }
}
