import { AxialCoord, WorldVec3 } from '../../types/contracts';

export interface NavMeshConfig {
  cs?: number;
  ch?: number;
  walkableSlopeAngle?: number;
  walkableHeight?: number;
  walkableClimb?: number;
  walkableRadius?: number;
}

export interface CrowdAgentParams {
  radius: number;
  height: number;
  maxAcceleration: number;
  maxSpeed: number;
}

/**
 * Navigation service adapter interface.
 * Ready for `recast-navigation-js` and `@recast-navigation/three` on continuous Overworld maps.
 * Note: Tactical Arena combat intentionally uses deterministic discrete hex A* (`HexMath.findHexPath`)
 * to prevent diagonal clipping or continuous float drift on the 7x8 hex board.
 */
export interface INavigationService {
  readonly isInitialized: boolean;
  init(): Promise<void>;
  buildSoloNavMesh(positions: Float32Array, indices: Uint32Array, config?: NavMeshConfig): boolean;
  findSmoothPath(start: WorldVec3, end: WorldVec3): WorldVec3[];
  computeSmoothWaypoints(
    hexPath: AxialCoord[],
    hexRadius: number,
    cols: number,
    rows: number
  ): WorldVec3[];
  createCrowdAgent(pos: WorldVec3, params?: Partial<CrowdAgentParams>): number;
  updateCrowdAgentTarget(agentId: number, target: WorldVec3): void;
  removeCrowdAgent(agentId: number): void;
  stepCrowd(dtSec: number): void;
  dispose(): void;
}

export class RecastNavigationStubAdapter implements INavigationService {
  private initialized = false;
  private nextAgentId = 1;
  private agents = new Map<number, { pos: WorldVec3; target: WorldVec3; speed: number }>();

  public get isInitialized(): boolean {
    return this.initialized;
  }

  public async init(): Promise<void> {
    this.initialized = true;
  }

  public buildSoloNavMesh(
    _positions: Float32Array,
    _indices: Uint32Array,
    _config?: NavMeshConfig
  ): boolean {
    return this.initialized;
  }

  public findSmoothPath(start: WorldVec3, end: WorldVec3): WorldVec3[] {
    return [
      { x: start.x, y: start.y, z: start.z },
      { x: end.x, y: end.y, z: end.z },
    ];
  }

  /**
   * Converts a discrete Overworld axial path into smooth 3D world waypoints (y = 0.2)
   * using Catmull-Rom / corner-bevel interpolation so the Hero 3D avatar glides smoothly
   * along roads and valleys.
   */
  public computeSmoothWaypoints(
    hexPath: AxialCoord[],
    hexRadius = 1.0,
    cols = 12,
    rows = 10
  ): WorldVec3[] {
    if (!hexPath || hexPath.length === 0) {
      return [];
    }

    const boardCenterX = hexRadius * 1.5 * ((cols - 1) / 2);
    const boardCenterZ = hexRadius * Math.sqrt(3) * ((rows - 1) / 2 + 0.25);

    const rawKnots: WorldVec3[] = hexPath.map((hex) => ({
      x: hexRadius * 1.5 * hex.q - boardCenterX,
      y: 0.2,
      z: hexRadius * Math.sqrt(3) * (hex.r + hex.q / 2) - boardCenterZ,
    }));

    if (rawKnots.length === 1) {
      return [{ ...rawKnots[0] }];
    }

    if (rawKnots.length === 2) {
      const a = rawKnots[0];
      const b = rawKnots[1];
      return [
        { ...a },
        { x: (a.x + b.x) * 0.5, y: 0.2, z: (a.z + b.z) * 0.5 },
        { ...b },
      ];
    }

    // Catmull-Rom spline interpolation across knots with 4 subdivisions per segment
    const smoothPoints: WorldVec3[] = [];
    const subdivisions = 4;

    const catmullRom = (p0: number, p1: number, p2: number, p3: number, t: number): number => {
      const t2 = t * t;
      const t3 = t2 * t;
      return (
        0.5 *
        (2 * p1 +
          (-p0 + p2) * t +
          (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
          (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
      );
    };

    for (let i = 0; i < rawKnots.length - 1; i++) {
      const p0 = rawKnots[Math.max(0, i - 1)];
      const p1 = rawKnots[i];
      const p2 = rawKnots[i + 1];
      const p3 = rawKnots[Math.min(rawKnots.length - 1, i + 2)];

      for (let step = 0; step < subdivisions; step++) {
        const t = step / subdivisions;
        smoothPoints.push({
          x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
          y: 0.2,
          z: catmullRom(p0.z, p1.z, p2.z, p3.z, t),
        });
      }
    }

    // Always append the exact final destination knot
    const last = rawKnots[rawKnots.length - 1];
    smoothPoints.push({ ...last });

    return smoothPoints;
  }

  public createCrowdAgent(pos: WorldVec3, params?: Partial<CrowdAgentParams>): number {
    const id = this.nextAgentId++;
    this.agents.set(id, {
      pos: { ...pos },
      target: { ...pos },
      speed: params?.maxSpeed ?? 3.5,
    });
    return id;
  }

  public updateCrowdAgentTarget(agentId: number, target: WorldVec3): void {
    const agent = this.agents.get(agentId);
    if (agent) {
      agent.target = { ...target };
    }
  }

  public removeCrowdAgent(agentId: number): void {
    this.agents.delete(agentId);
  }

  public stepCrowd(dtSec: number): void {
    for (const agent of this.agents.values()) {
      const dx = agent.target.x - agent.pos.x;
      const dz = agent.target.z - agent.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.001) {
        const step = Math.min(dist, agent.speed * dtSec);
        agent.pos.x += (dx / dist) * step;
        agent.pos.z += (dz / dist) * step;
      }
    }
  }

  public dispose(): void {
    this.agents.clear();
    this.initialized = false;
  }
}
