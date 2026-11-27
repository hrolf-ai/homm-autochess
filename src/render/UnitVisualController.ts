import * as THREE from 'three';
import { AxialCoord, GameEventMap, UnitSnapshot } from '../types/contracts';
import { hexToWorldRender } from './HexGridRenderer';
import { BuiltUnitRig, UnitAnimName, UnitMeshFactory } from './UnitMeshFactory';

export interface EventBusSubscribable {
  on<K extends keyof GameEventMap>(
    event: K,
    listener: (payload: GameEventMap[K]) => void
  ): (() => void) | void;
}

interface UnitVisualEntry {
  unitId: string;
  snapshot: UnitSnapshot;
  rig: BuiltUnitRig;
  prevWorldPos: THREE.Vector3;
  targetWorldPos: THREE.Vector3;
  currentWorldPos: THREE.Vector3;
  prevRotationY: number;
  targetRotationY: number;
  isMovingThisTick: boolean;
  hopHeight: number;
  lungeDir: THREE.Vector3;
  lungeTimerSec: number;
  lungeDurationSec: number;
  hitFlashTimerSec: number;
  healFlashTimerSec: number;
  oneShotTimerSec: number;
  currentAnim: UnitAnimName;
  isDead: boolean;
  deathFadeSec: number;
}

export interface UnitVisualConfigOptions {
  cols?: number;
  rows?: number;
  hexRadius?: number;
}

export class UnitVisualController {
  private readonly scene: THREE.Scene;
  private readonly unitsGroup: THREE.Group;
  private readonly meshFactory: UnitMeshFactory;
  private readonly entries = new Map<string, UnitVisualEntry>();
  private readonly unsubscribers: Array<() => void> = [];

  private readonly cols: number;
  private readonly rows: number;
  private readonly hexRadius: number;

  private readonly scratchVec = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    eventBus?: EventBusSubscribable,
    meshFactory?: UnitMeshFactory,
    options: UnitVisualConfigOptions = {}
  ) {
    this.scene = scene;
    this.meshFactory = meshFactory ?? new UnitMeshFactory();
    this.cols = options.cols ?? 7;
    this.rows = options.rows ?? 8;
    this.hexRadius = options.hexRadius ?? 1.0;

    this.unitsGroup = new THREE.Group();
    this.unitsGroup.name = 'UnitsVisualGroup';
    this.scene.add(this.unitsGroup);

    if (eventBus) {
      this.bindEvents(eventBus);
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

    sub('BOARD_RESET', ({ units }) => {
      this.syncUnits(units);
    });

    sub('UNIT_SPAWNED', ({ unit }) => {
      this.spawnOrUpdateUnit(unit, true);
    });

    sub('UNIT_REMOVED', ({ unitId }) => {
      this.removeUnit(unitId);
    });

    sub('UNIT_REPOSITIONED', ({ unit, toHex }) => {
      const entry = this.entries.get(unit.id);
      if (!entry) {
        this.spawnOrUpdateUnit(unit, true);
        return;
      }
      entry.snapshot = unit;
      const world = this.hexToWorld3D(toHex);
      entry.prevWorldPos.copy(world);
      entry.targetWorldPos.copy(world);
      entry.currentWorldPos.copy(world);
      entry.rig.root.position.copy(world);
      entry.isMovingThisTick = false;
      entry.hopHeight = 0;
    });

    sub('TICK_STARTED', () => {
      for (const entry of this.entries.values()) {
        entry.prevWorldPos.copy(entry.targetWorldPos);
        entry.prevRotationY = entry.targetRotationY;
        entry.isMovingThisTick = false;
        entry.hopHeight = 0;
      }
    });

    sub('UNIT_MOVED', ({ unitId, fromHex, toHex, reason }) => {
      const entry = this.entries.get(unitId);
      if (!entry || entry.isDead) return;
      const startW = this.hexToWorld3D(fromHex);
      const endW = this.hexToWorld3D(toHex);
      entry.prevWorldPos.copy(startW);
      entry.targetWorldPos.copy(endW);
      entry.isMovingThisTick = true;
      entry.hopHeight = reason === 'flank' ? 0.52 : 0.24;

      const dx = endW.x - startW.x;
      const dz = endW.z - startW.z;
      if (Math.hypot(dx, dz) > 0.001) {
        entry.targetRotationY = Math.atan2(dx, dz);
      }
      this.playAnimation(entry, 'Move', 0.35);
    });

    sub('UNIT_ATTACKED', ({ attackerId, fromHex, toHex, distance }) => {
      const entry = this.entries.get(attackerId);
      if (!entry || entry.isDead) return;
      const startW = this.hexToWorld3D(fromHex);
      const endW = this.hexToWorld3D(toHex);
      const dx = endW.x - startW.x;
      const dz = endW.z - startW.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.001) {
        entry.targetRotationY = Math.atan2(dx, dz);
        entry.prevRotationY = entry.targetRotationY;
        if (distance <= 1) {
          entry.lungeDir.set(dx / len, 0, dz / len);
          entry.lungeDurationSec = 0.26;
          entry.lungeTimerSec = 0.26;
        }
      }
      this.playAnimation(entry, 'Attack', 0.42);
    });

    sub('ABILITY_CAST', ({ casterId, fromHex, toHex }) => {
      const entry = this.entries.get(casterId);
      if (!entry || entry.isDead) return;
      const startW = this.hexToWorld3D(fromHex);
      const endW = this.hexToWorld3D(toHex);
      const dx = endW.x - startW.x;
      const dz = endW.z - startW.z;
      if (Math.hypot(dx, dz) > 0.001) {
        entry.targetRotationY = Math.atan2(dx, dz);
      }
      this.playAnimation(entry, 'Cast', 0.65);
    });

    sub('DAMAGE_DEALT', ({ targetId, remainingBarrierHP }) => {
      const entry = this.entries.get(targetId);
      if (!entry || entry.isDead) return;
      entry.hitFlashTimerSec = 0.22;
      entry.snapshot.barrierHP = remainingBarrierHP;
      entry.rig.barrierDome.visible = remainingBarrierHP > 0;
      if (entry.currentAnim === 'Idle') {
        this.playAnimation(entry, 'Hit', 0.25);
      }
    });

    sub('UNIT_HEALED', ({ targetId, newPoolHP, newStackSize }) => {
      const entry = this.entries.get(targetId);
      if (!entry || entry.isDead) return;
      entry.healFlashTimerSec = 0.35;
      entry.snapshot.currentPoolHP = newPoolHP;
      entry.snapshot.currentStackSize = newStackSize;
    });

    sub('UNIT_DIED', ({ unitId }) => {
      const entry = this.entries.get(unitId);
      if (!entry) return;
      entry.isDead = true;
      entry.deathFadeSec = 0.65;
      entry.rig.barrierDome.visible = false;
      entry.rig.tauntRing.visible = false;
      entry.rig.burnRing.visible = false;
      this.playAnimation(entry, 'Death', 2.0);
    });

    sub('TICK_COMPLETED', ({ units }) => {
      for (const snap of units) {
        const entry = this.entries.get(snap.id);
        if (entry && !entry.isDead) {
          entry.snapshot = snap;
          entry.rig.barrierDome.visible = snap.barrierHP > 0;
          entry.rig.tauntRing.visible =
            snap.tauntRemainingTicks > 0 || snap.shieldRemainingTicks > 0;
          entry.rig.burnRing.visible = snap.burnStacks && snap.burnStacks.length > 0;
        }
      }
    });
  }

  public syncUnits(units: UnitSnapshot[]): void {
    const incomingIds = new Set(units.map((u) => u.id));
    for (const existingId of Array.from(this.entries.keys())) {
      if (!incomingIds.has(existingId)) {
        this.removeUnit(existingId);
      }
    }
    for (const unit of units) {
      this.spawnOrUpdateUnit(unit, true);
    }
  }

  /**
   * Rebuilds existing unit 3D rigs in-place (e.g. after async GLB models finish preloading).
   */
  public rebuildAllRigs(): void {
    const currentSnapshots = Array.from(this.entries.values()).map(
      (e) => e.snapshot
    );
    for (const id of Array.from(this.entries.keys())) {
      this.removeUnit(id);
    }
    for (const snap of currentSnapshots) {
      this.spawnOrUpdateUnit(snap, true);
    }
  }

  public spawnOrUpdateUnit(unit: UnitSnapshot, snapImmediately = true): void {
    let entry = this.entries.get(unit.id);
    const worldPos = this.hexToWorld3D(unit.hex);
    const defaultRotY = unit.teamId === 'player' ? 0 : Math.PI;

    if (!entry) {
      const rig = this.meshFactory.createUnitRig(unit);
      rig.root.position.copy(worldPos);
      rig.root.rotation.y = defaultRotY;
      this.unitsGroup.add(rig.root);

      entry = {
        unitId: unit.id,
        snapshot: unit,
        rig,
        prevWorldPos: worldPos.clone(),
        targetWorldPos: worldPos.clone(),
        currentWorldPos: worldPos.clone(),
        prevRotationY: defaultRotY,
        targetRotationY: defaultRotY,
        isMovingThisTick: false,
        hopHeight: 0,
        lungeDir: new THREE.Vector3(),
        lungeTimerSec: 0,
        lungeDurationSec: 0.25,
        hitFlashTimerSec: 0,
        healFlashTimerSec: 0,
        oneShotTimerSec: 0,
        currentAnim: 'Idle',
        isDead: !unit.isAlive,
        deathFadeSec: 0.65,
      };
      this.entries.set(unit.id, entry);
    } else {
      entry.snapshot = unit;
      entry.isDead = !unit.isAlive;
      entry.rig.root.visible = true;
      entry.rig.bodyRoot.scale.setScalar(unit.visuals.scale || 1.0);
      entry.rig.barrierDome.visible = unit.barrierHP > 0;
      entry.rig.tauntRing.visible =
        unit.tauntRemainingTicks > 0 || unit.shieldRemainingTicks > 0;
      entry.rig.burnRing.visible = unit.burnStacks && unit.burnStacks.length > 0;

      if (snapImmediately) {
        entry.prevWorldPos.copy(worldPos);
        entry.targetWorldPos.copy(worldPos);
        entry.currentWorldPos.copy(worldPos);
        entry.rig.root.position.copy(worldPos);
        entry.prevRotationY = defaultRotY;
        entry.targetRotationY = defaultRotY;
        entry.rig.root.rotation.y = defaultRotY;
        this.playAnimation(entry, 'Idle', 0);
      } else {
        entry.targetWorldPos.copy(worldPos);
      }
    }
  }

  public removeUnit(unitId: string): void {
    const entry = this.entries.get(unitId);
    if (!entry) return;
    entry.rig.mixer.stopAllAction();
    this.unitsGroup.remove(entry.rig.root);
    this.entries.delete(unitId);
  }

  private playAnimation(
    entry: UnitVisualEntry,
    animName: UnitAnimName,
    durationSec: number
  ): void {
    if (entry.currentAnim === animName && animName === 'Idle') return;
    const prevAction = entry.rig.actions[entry.currentAnim];
    const nextAction = entry.rig.actions[animName];
    if (!nextAction) return;

    if (prevAction && prevAction !== nextAction) {
      prevAction.fadeOut(0.08);
    }
    nextAction.reset().fadeIn(0.08).play();
    entry.currentAnim = animName;
    entry.oneShotTimerSec = durationSec;
  }

  public update(alpha: number, dtSec: number): void {
    const clampedAlpha = Math.max(0, Math.min(1, alpha));
    const nowSec = performance.now() * 0.001;

    for (const [unitId, entry] of Array.from(this.entries.entries())) {
      entry.rig.mixer.update(dtSec);

      if (entry.isDead) {
        entry.deathFadeSec -= dtSec;
        const progress = Math.max(0, entry.deathFadeSec / 0.65);
        entry.rig.bodyRoot.scale.setScalar(
          Math.max(0.01, (entry.snapshot.visuals.scale || 1) * progress)
        );
        if (entry.deathFadeSec <= 0) {
          this.removeUnit(unitId);
        }
        continue;
      }

      // Return to Idle after one-shot animations finish
      if (entry.currentAnim !== 'Idle' && entry.oneShotTimerSec > 0) {
        entry.oneShotTimerSec -= dtSec;
        if (entry.oneShotTimerSec <= 0) {
          this.playAnimation(entry, 'Idle', 0);
        }
      }

      // 1. Smooth World Position Interpolation between prevWorldPos and targetWorldPos
      entry.currentWorldPos.lerpVectors(
        entry.prevWorldPos,
        entry.targetWorldPos,
        clampedAlpha
      );

      // Add parabolic hop arc if moving this tick
      if (entry.isMovingThisTick && entry.hopHeight > 0) {
        const arcY = 4 * clampedAlpha * (1 - clampedAlpha) * entry.hopHeight;
        entry.currentWorldPos.y += arcY;
      }

      // Add melee attack lunge offset
      if (entry.lungeTimerSec > 0) {
        entry.lungeTimerSec = Math.max(0, entry.lungeTimerSec - dtSec);
        const t = 1 - entry.lungeTimerSec / Math.max(0.001, entry.lungeDurationSec);
        const lungeAmt = Math.sin(t * Math.PI) * 0.38;
        entry.currentWorldPos.addScaledVector(entry.lungeDir, lungeAmt);
      }

      entry.rig.root.position.copy(entry.currentWorldPos);

      // 2. Smooth Shortest-Angle Y Rotation
      const rotAlpha = Math.min(1, clampedAlpha * 1.6 + 0.15);
      entry.rig.root.rotation.y = this.lerpAngle(
        entry.prevRotationY,
        entry.targetRotationY,
        rotAlpha
      );

      // 3. Barrier shield & Taunt ring subtle pulse
      if (entry.rig.barrierDome.visible) {
        const s = 1 + Math.sin(nowSec * 5.0) * 0.035;
        entry.rig.barrierDome.scale.set(s, s, s);
      }
      if (entry.rig.tauntRing.visible) {
        entry.rig.tauntRing.rotation.z = nowSec * 1.8;
      }
      if (entry.rig.burnRing.visible) {
        const bScale = 1 + Math.sin(nowSec * 9.0) * 0.08;
        entry.rig.burnRing.scale.set(bScale, bScale, 1);
      }

      // 4. Hit Flash / Heal Flash / Burn Emissive Tinting
      let emissiveHex = 0x000000;
      let emissiveIntensity = 0;

      if (entry.hitFlashTimerSec > 0) {
        entry.hitFlashTimerSec = Math.max(0, entry.hitFlashTimerSec - dtSec);
        emissiveHex = 0xffffff;
        emissiveIntensity = 0.75;
      } else if (entry.healFlashTimerSec > 0) {
        entry.healFlashTimerSec = Math.max(0, entry.healFlashTimerSec - dtSec);
        emissiveHex = 0x34d399;
        emissiveIntensity = 0.65;
      } else if (entry.snapshot.burnStacks && entry.snapshot.burnStacks.length > 0) {
        emissiveHex = 0xf97316;
        emissiveIntensity = 0.25 + Math.sin(nowSec * 8) * 0.12;
      }

      for (const mat of entry.rig.tintMaterials) {
        mat.emissive.setHex(emissiveHex);
        mat.emissiveIntensity = emissiveIntensity;
      }
    }
  }

  /**
   * Returns the 3D world position of the unit's head anchor for positioning 2D HTML Unit Badges.
   */
  public getUnitHeadWorldPosition(
    unitId: string,
    outVec: THREE.Vector3 = this.scratchVec
  ): THREE.Vector3 | null {
    const entry = this.entries.get(unitId);
    if (!entry) return null;
    entry.rig.headAnchor.getWorldPosition(outVec);
    return outVec;
  }

  /**
   * Returns the 3D world position of the unit's base.
   */
  public getUnitWorldPosition(
    unitId: string,
    outVec: THREE.Vector3 = this.scratchVec
  ): THREE.Vector3 | null {
    const entry = this.entries.get(unitId);
    if (!entry) return null;
    outVec.copy(entry.rig.root.position);
    return outVec;
  }

  /**
   * Temporarily overrides a unit's visual position while dragging on the board.
   */
  public setDraggedUnitWorldPosition(unitId: string, worldPos: THREE.Vector3 | null): void {
    const entry = this.entries.get(unitId);
    if (!entry) return;
    if (worldPos) {
      entry.rig.root.position.set(worldPos.x, 0.25, worldPos.z);
    } else {
      const snapped = this.hexToWorld3D(entry.snapshot.hex);
      entry.rig.root.position.copy(snapped);
    }
  }

  public getUnitPickMeshes(): THREE.Object3D[] {
    const list: THREE.Object3D[] = [];
    for (const entry of this.entries.values()) {
      if (!entry.isDead) {
        list.push(entry.rig.pickMesh);
      }
    }
    return list;
  }

  public getUnitIdFromObject(obj: THREE.Object3D | null): string | null {
    let curr: THREE.Object3D | null = obj;
    while (curr) {
      if (typeof curr.userData?.unitId === 'string') {
        return curr.userData.unitId;
      }
      curr = curr.parent;
    }
    return null;
  }

  private hexToWorld3D(hex: AxialCoord): THREE.Vector3 {
    const w = hexToWorldRender(hex, this.hexRadius, this.cols, this.rows);
    return new THREE.Vector3(w.x, 0, w.z);
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  public dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    for (const unitId of Array.from(this.entries.keys())) {
      this.removeUnit(unitId);
    }
    this.scene.remove(this.unitsGroup);
  }
}
