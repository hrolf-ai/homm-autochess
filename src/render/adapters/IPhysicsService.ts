import { WorldVec3 } from '../../types/contracts';

export interface RagdollImpulseConfig {
  origin: WorldVec3;
  direction: WorldVec3;
  magnitude: number;
  upwardBias?: number;
}

/**
 * Physics service adapter interface.
 * Ready for `JoltPhysics.js` WASM for decorative combat ragdolls, death knockbacks, and debris.
 * Core combat hit resolution, range checks, and damage calculation remain 100% deterministic
 * on the axial hex grid in the simulation layer.
 */
export interface IPhysicsService {
  readonly isInitialized: boolean;
  init(): Promise<void>;
  spawnDecorativeRagdoll(unitId: string, position: WorldVec3, impulse: RagdollImpulseConfig): number;
  applyDecorativeImpulse(bodyId: number, impulse: WorldVec3): void;
  step(dtSec: number): void;
  getBodyPosition(bodyId: number): WorldVec3 | null;
  removeBody(bodyId: number): void;
  dispose(): void;
}

interface SimulatedBody {
  id: number;
  unitId: string;
  position: WorldVec3;
  velocity: WorldVec3;
}

export class JoltPhysicsStubAdapter implements IPhysicsService {
  private initialized = false;
  private nextBodyId = 1;
  private bodies = new Map<number, SimulatedBody>();

  public get isInitialized(): boolean {
    return this.initialized;
  }

  public async init(): Promise<void> {
    this.initialized = true;
  }

  public spawnDecorativeRagdoll(
    unitId: string,
    position: WorldVec3,
    impulse: RagdollImpulseConfig
  ): number {
    const id = this.nextBodyId++;
    const up = impulse.upwardBias ?? 2.5;
    this.bodies.set(id, {
      id,
      unitId,
      position: { ...position },
      velocity: {
        x: impulse.direction.x * impulse.magnitude,
        y: impulse.direction.y * impulse.magnitude + up,
        z: impulse.direction.z * impulse.magnitude,
      },
    });
    return id;
  }

  public applyDecorativeImpulse(bodyId: number, impulse: WorldVec3): void {
    const body = this.bodies.get(bodyId);
    if (body) {
      body.velocity.x += impulse.x;
      body.velocity.y += impulse.y;
      body.velocity.z += impulse.z;
    }
  }

  public step(dtSec: number): void {
    const gravity = -9.81;
    for (const body of this.bodies.values()) {
      body.velocity.y += gravity * dtSec;
      body.position.x += body.velocity.x * dtSec;
      body.position.y += body.velocity.y * dtSec;
      body.position.z += body.velocity.z * dtSec;
      if (body.position.y < 0) {
        body.position.y = 0;
        body.velocity.y = 0;
        body.velocity.x *= 0.85;
        body.velocity.z *= 0.85;
      }
    }
  }

  public getBodyPosition(bodyId: number): WorldVec3 | null {
    const body = this.bodies.get(bodyId);
    return body ? { ...body.position } : null;
  }

  public removeBody(bodyId: number): void {
    this.bodies.delete(bodyId);
  }

  public dispose(): void {
    this.bodies.clear();
    this.initialized = false;
  }
}
