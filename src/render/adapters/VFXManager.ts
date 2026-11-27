import * as THREE from 'three';
import { AxialCoord, GameEventMap, WorldVec3 } from '../../types/contracts';
import { hexToWorldRender } from '../HexGridRenderer';
import { EventBusSubscribable } from '../UnitVisualController';

export interface IVFXManager {
  spawnProjectile(
    from: WorldVec3,
    to: WorldVec3,
    colorHex: number,
    durationSec?: number,
    arcHeight?: number
  ): void;
  spawnShockwaveRing(
    center: WorldVec3,
    colorHex: number,
    maxRadius?: number,
    durationSec?: number
  ): void;
  spawnParticleBurst(
    center: WorldVec3,
    colorHex: number,
    count?: number,
    speed?: number,
    upwardBias?: number
  ): void;
  update(dtSec: number): void;
  clear(): void;
  dispose(): void;
}

interface ActiveProjectile {
  mesh: THREE.Mesh;
  start: THREE.Vector3;
  end: THREE.Vector3;
  elapsed: number;
  duration: number;
  arcHeight: number;
}

interface ActiveRing {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
  maxRadius: number;
}

interface ActiveParticle {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  velocity: THREE.Vector3;
  gravity: number;
  elapsed: number;
  duration: number;
  initialScale: number;
}

export interface VFXConfigOptions {
  cols?: number;
  rows?: number;
  hexRadius?: number;
}

/**
 * Combat VFX Manager implementing `IVFXManager` (adapter ready for EffekseerForWebGL / NixieFX)
 * with built-in pooled Three.js projectiles, shockwave rings, and particle bursts.
 */
export class VFXManager implements IVFXManager {
  private readonly scene: THREE.Scene;
  private readonly vfxGroup: THREE.Group;
  private readonly unsubscribers: Array<() => void> = [];
  private readonly unitHexMap = new Map<string, AxialCoord>();

  private readonly cols: number;
  private readonly rows: number;
  private readonly hexRadius: number;

  private readonly projectiles: ActiveProjectile[] = [];
  private readonly rings: ActiveRing[] = [];
  private readonly particles: ActiveParticle[] = [];

  private readonly sharedProjGeo = new THREE.ConeGeometry(0.11, 0.48, 6);
  private readonly sharedRingGeo = new THREE.RingGeometry(0.74, 1.0, 28);
  private readonly sharedParticleGeo = new THREE.OctahedronGeometry(0.1, 0);
  private readonly sharedPillarGeo = new THREE.CylinderGeometry(0.42, 0.55, 2.6, 16, 1, true);

  constructor(
    scene: THREE.Scene,
    eventBus?: EventBusSubscribable,
    options: VFXConfigOptions = {}
  ) {
    this.scene = scene;
    this.cols = options.cols ?? 7;
    this.rows = options.rows ?? 8;
    this.hexRadius = options.hexRadius ?? 1.0;

    this.sharedProjGeo.rotateX(Math.PI / 2);
    this.sharedRingGeo.rotateX(-Math.PI / 2);

    this.vfxGroup = new THREE.Group();
    this.vfxGroup.name = 'CombatVFXGroup';
    this.scene.add(this.vfxGroup);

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
      this.clear();
      this.unitHexMap.clear();
      for (const u of units) {
        this.unitHexMap.set(u.id, { ...u.hex });
      }
    });

    sub('UNIT_SPAWNED', ({ unit }) => {
      this.unitHexMap.set(unit.id, { ...unit.hex });
    });

    sub('UNIT_REMOVED', ({ unitId }) => {
      this.unitHexMap.delete(unitId);
    });

    sub('UNIT_REPOSITIONED', ({ unit, toHex }) => {
      this.unitHexMap.set(unit.id, { ...toHex });
    });

    sub('UNIT_MOVED', ({ unitId, toHex }) => {
      this.unitHexMap.set(unitId, { ...toHex });
    });

    sub('TICK_COMPLETED', ({ units }) => {
      for (const u of units) {
        this.unitHexMap.set(u.id, { ...u.hex });
      }
    });

    sub('UNIT_ATTACKED', ({ fromHex, toHex, distance, attackerTeam }) => {
      const fromW = this.hexToWorld(fromHex, 0.9);
      const toW = this.hexToWorld(toHex, 0.85);
      if (distance > 1) {
        const projColor = attackerTeam === 'player' ? 0x6ee7b7 : 0xfca5a5;
        this.spawnProjectile(fromW, toW, projColor, 0.24, 0.6);
      } else {
        // Melee clash spark + slash shockwave at midpoint
        const mid: WorldVec3 = {
          x: (fromW.x + toW.x) * 0.5,
          y: 0.85,
          z: (fromW.z + toW.z) * 0.5,
        };
        const slashColor = attackerTeam === 'player' ? 0xfef08a : 0xfca5a5;
        this.spawnShockwaveRing({ x: toW.x, y: 0.45, z: toW.z }, slashColor, 0.95, 0.25);
        this.spawnParticleBurst(mid, slashColor, 12, 3.1, 1.6);
      }
    });

    sub('ABILITY_CAST', ({ abilityId, fromHex, toHex }) => {
      const fromW = this.hexToWorld(fromHex, 0.2);
      const toW = this.hexToWorld(toHex, 0.2);

      if (abilityId === 'aegis_taunt' || abilityId === 'phalanx_taunt') {
        // Golden-sapphire shockwave rings + vertical light pillar across taunt radius
        this.spawnShockwaveRing(fromW, 0x38bdf8, 2.45, 0.58);
        this.spawnShockwaveRing(fromW, 0xfacc15, 1.75, 0.48);
        this.spawnEnergyPillar(fromW, 0x38bdf8, 0.55);
        this.spawnParticleBurst(
          { x: fromW.x, y: 0.6, z: fromW.z },
          0x38bdf8,
          18,
          3.4,
          2.6
        );
      } else if (abilityId === 'umbral_execution' || abilityId === 'umbral_strike') {
        // Amethyst-crimson execution pillar & burst on target
        this.spawnShockwaveRing(toW, 0xc084fc, 1.45, 0.42);
        this.spawnEnergyPillar(toW, 0xa855f7, 0.48);
        this.spawnParticleBurst(
          { x: toW.x, y: 0.9, z: toW.z },
          0xa855f7,
          22,
          4.5,
          2.8
        );
      } else if (abilityId === 'mend_stack' || abilityId === 'divine_mend') {
        // Radiant bolt from Cleric to Ally + emerald resurrection pillar
        this.spawnProjectile(
          { x: fromW.x, y: 1.2, z: fromW.z },
          { x: toW.x, y: 1.0, z: toW.z },
          0xfde047,
          0.26,
          0.75
        );
        this.spawnShockwaveRing(toW, 0x34d399, 1.5, 0.55);
        this.spawnEnergyPillar(toW, 0x34d399, 0.55);
        this.spawnParticleBurst(
          { x: toW.x, y: 0.5, z: toW.z },
          0x6ee7b7,
          20,
          2.8,
          3.5
        );
      } else {
        // Starlight Volley / Ranged Special
        this.spawnProjectile(
          { x: fromW.x, y: 1.1, z: fromW.z },
          { x: toW.x, y: 0.9, z: toW.z },
          0xfacc15,
          0.22,
          0.65
        );
        this.spawnShockwaveRing(toW, 0xfbbf24, 1.35, 0.45);
        this.spawnEnergyPillar(toW, 0xfacc15, 0.42);
      }
    });

    sub('DAMAGE_DEALT', ({ targetId, damageType }) => {
      const hex = this.unitHexMap.get(targetId);
      if (!hex) return;
      const w = this.hexToWorld(hex, 0.7);
      if (damageType === 'burn') {
        this.spawnShockwaveRing({ x: w.x, y: 0.1, z: w.z }, 0xf97316, 0.85, 0.3);
        this.spawnParticleBurst(w, 0xf97316, 12, 2.2, 2.9);
      } else if (damageType === 'thorns') {
        this.spawnShockwaveRing({ x: w.x, y: 0.12, z: w.z }, 0x10b981, 1.05, 0.34);
        this.spawnParticleBurst(w, 0x10b981, 12, 3.2, 2.0);
      }
    });

    sub('UNIT_HEALED', ({ targetId, reason }) => {
      const hex = this.unitHexMap.get(targetId);
      if (!hex) return;
      const w = this.hexToWorld(hex, 0.75);
      if (reason === 'lifesteal') {
        this.spawnParticleBurst(w, 0xef4444, 12, 2.2, 2.6);
      } else if (reason === 'soul_harvest') {
        this.spawnEnergyPillar({ x: w.x, y: 0.1, z: w.z }, 0xa855f7, 0.6);
        this.spawnShockwaveRing({ x: w.x, y: 0.12, z: w.z }, 0xc084fc, 1.5, 0.55);
        this.spawnParticleBurst(w, 0xc084fc, 22, 3.2, 3.4);
      } else {
        this.spawnParticleBurst(w, 0x34d399, 14, 2.4, 2.9);
      }
    });

    sub('ARTIFACT_TRIGGERED', ({ ownerId, targetId, artifactId }) => {
      const ownerHex = this.unitHexMap.get(ownerId);
      const targetHex = this.unitHexMap.get(targetId);

      if (
        (artifactId === 'vampiric_banner' || artifactId === 'vampiric_fang') &&
        ownerHex &&
        targetHex
      ) {
        // Siphon crimson blood orb from target back to attacker
        const fromW = this.hexToWorld(targetHex, 0.85);
        const toW = this.hexToWorld(ownerHex, 0.85);
        this.spawnProjectile(fromW, toW, 0xef4444, 0.22, 0.45);
      } else if (
        (artifactId === 'cinderblade' || artifactId === 'ember_brand') &&
        targetHex
      ) {
        const w = this.hexToWorld(targetHex, 0.5);
        this.spawnShockwaveRing({ x: w.x, y: 0.08, z: w.z }, 0xf97316, 0.95, 0.34);
      } else if (
        (artifactId === 'aegis_of_thorns' || artifactId === 'thornmail_carapace') &&
        ownerHex &&
        targetHex
      ) {
        const fromW = this.hexToWorld(ownerHex, 0.75);
        const toW = this.hexToWorld(targetHex, 0.75);
        this.spawnProjectile(fromW, toW, 0x10b981, 0.16, 0.25);
      } else if (artifactId === 'soul_harvester' && ownerHex) {
        const w = this.hexToWorld(ownerHex, 0.2);
        this.spawnEnergyPillar(w, 0xa855f7, 0.55);
      }
    });

    sub('UNIT_DIED', ({ hex, teamId }) => {
      const w = this.hexToWorld(hex, 0.6);
      const color = teamId === 'player' ? 0x60a5fa : 0xf87171;
      this.spawnShockwaveRing({ x: w.x, y: 0.08, z: w.z }, color, 1.3, 0.48);
      this.spawnParticleBurst(w, color, 20, 3.8, 3.0);
    });
  }

  public spawnProjectile(
    from: WorldVec3,
    to: WorldVec3,
    colorHex: number,
    durationSec = 0.24,
    arcHeight = 0.5
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
    });
    const mesh = new THREE.Mesh(this.sharedProjGeo, mat);
    mesh.position.set(from.x, from.y, from.z);
    this.vfxGroup.add(mesh);

    this.projectiles.push({
      mesh,
      start: new THREE.Vector3(from.x, from.y, from.z),
      end: new THREE.Vector3(to.x, to.y, to.z),
      elapsed: 0,
      duration: Math.max(0.05, durationSec),
      arcHeight,
    });
  }

  public spawnShockwaveRing(
    center: WorldVec3,
    colorHex: number,
    maxRadius = 1.5,
    durationSec = 0.45
  ): void {
    const material = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.sharedRingGeo, material);
    mesh.position.set(center.x, Math.max(0.05, center.y), center.z);
    mesh.scale.setScalar(0.1);
    this.vfxGroup.add(mesh);

    this.rings.push({
      mesh,
      material,
      elapsed: 0,
      duration: Math.max(0.1, durationSec),
      maxRadius,
    });
  }

  public spawnEnergyPillar(
    center: WorldVec3,
    colorHex: number,
    durationSec = 0.5
  ): void {
    const material = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.sharedPillarGeo, material);
    mesh.position.set(center.x, 1.3, center.z);
    mesh.scale.set(0.2, 1.0, 0.2);
    this.vfxGroup.add(mesh);

    this.rings.push({
      mesh,
      material,
      elapsed: 0,
      duration: Math.max(0.15, durationSec),
      maxRadius: 1.25,
    });
  }

  public spawnParticleBurst(
    center: WorldVec3,
    colorHex: number,
    count = 12,
    speed = 3.0,
    upwardBias = 2.0
  ): void {
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 1.0,
      });
      const mesh = new THREE.Mesh(this.sharedParticleGeo, material);
      mesh.position.set(center.x, center.y, center.z);
      const scale = 0.7 + Math.random() * 0.7;
      mesh.scale.setScalar(scale);
      this.vfxGroup.add(mesh);

      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = speed * (0.55 + Math.random() * 0.65);
      const velocity = new THREE.Vector3(
        Math.cos(angle) * spd,
        upwardBias * (0.6 + Math.random() * 0.7),
        Math.sin(angle) * spd
      );

      this.particles.push({
        mesh,
        material,
        velocity,
        gravity: -9.5,
        elapsed: 0,
        duration: 0.35 + Math.random() * 0.22,
        initialScale: scale,
      });
    }
  }

  public update(dtSec: number): void {
    // 1. Update Projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.elapsed += dtSec;
      const t = Math.min(1, p.elapsed / p.duration);

      const prevPos = p.mesh.position.clone();
      p.mesh.position.lerpVectors(p.start, p.end, t);
      p.mesh.position.y += 4 * t * (1 - t) * p.arcHeight;

      // Orient cone along flight tangent
      const dir = p.mesh.position.clone().sub(prevPos);
      if (dir.lengthSq() > 0.00001) {
        p.mesh.lookAt(p.mesh.position.clone().add(dir));
      }

      if (t >= 1) {
        this.spawnParticleBurst(
          { x: p.end.x, y: p.end.y, z: p.end.z },
          (p.mesh.material as THREE.MeshBasicMaterial).color.getHex(),
          7,
          2.2,
          1.2
        );
        this.vfxGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      }
    }

    // 2. Update Shockwave Rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.elapsed += dtSec;
      const t = Math.min(1, r.elapsed / r.duration);
      const easeOut = 1 - Math.pow(1 - t, 3);
      const radius = 0.15 + easeOut * r.maxRadius;
      r.mesh.scale.setScalar(radius);
      r.material.opacity = Math.max(0, (1 - t) * 0.88);

      if (t >= 1) {
        this.vfxGroup.remove(r.mesh);
        r.material.dispose();
        this.rings.splice(i, 1);
      }
    }

    // 3. Update Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.elapsed += dtSec;
      const t = Math.min(1, pt.elapsed / pt.duration);

      pt.velocity.y += pt.gravity * dtSec;
      pt.mesh.position.addScaledVector(pt.velocity, dtSec);
      pt.mesh.rotation.x += 5 * dtSec;
      pt.mesh.rotation.y += 6 * dtSec;
      pt.mesh.scale.setScalar(pt.initialScale * (1 - t * 0.75));
      pt.material.opacity = 1 - t;

      if (t >= 1) {
        this.vfxGroup.remove(pt.mesh);
        pt.material.dispose();
        this.particles.splice(i, 1);
      }
    }
  }

  public clear(): void {
    for (const p of this.projectiles) {
      this.vfxGroup.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.projectiles.length = 0;

    for (const r of this.rings) {
      this.vfxGroup.remove(r.mesh);
      r.material.dispose();
    }
    this.rings.length = 0;

    for (const pt of this.particles) {
      this.vfxGroup.remove(pt.mesh);
      pt.material.dispose();
    }
    this.particles.length = 0;
  }

  private hexToWorld(hex: AxialCoord, y = 0.5): WorldVec3 {
    const w = hexToWorldRender(hex, this.hexRadius, this.cols, this.rows);
    return { x: w.x, y, z: w.z };
  }

  public dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    this.clear();
    this.sharedProjGeo.dispose();
    this.sharedRingGeo.dispose();
    this.sharedParticleGeo.dispose();
    this.scene.remove(this.vfxGroup);
  }
}
