import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { TeamId, UnitSnapshot, UnitVisualConfig } from '../types/contracts';

export type UnitAnimName = 'Idle' | 'Move' | 'Attack' | 'Cast' | 'Hit' | 'Death';

export interface BuiltUnitRig {
  root: THREE.Group;
  bodyRoot: THREE.Group;
  headAnchor: THREE.Object3D;
  pickMesh: THREE.Mesh;
  teamRing: THREE.Mesh;
  barrierDome: THREE.Mesh;
  tauntRing: THREE.Mesh;
  burnRing: THREE.Mesh;
  tintMaterials: THREE.MeshStandardMaterial[];
  mixer: THREE.AnimationMixer;
  actions: Record<UnitAnimName, THREE.AnimationAction>;
}

export class UnitMeshFactory {
  private readonly gltfLoader: GLTFLoader;
  private readonly gltfCache = new Map<string, GLTF>();
  private readonly synthesizedClips: Record<UnitAnimName, THREE.AnimationClip>;

  constructor() {
    this.gltfLoader = new GLTFLoader();
    try {
      this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    } catch {
      // Fallback if decoder fails in headless environment
    }
    this.synthesizedClips = this.buildSynthesizedClips();
  }

  /**
   * Optional async preload of a Meshopt-compressed .glb asset.
   */
  public async preloadGLB(url: string): Promise<GLTF | null> {
    if (this.gltfCache.has(url)) {
      return this.gltfCache.get(url)!;
    }
    try {
      const gltf = await this.gltfLoader.loadAsync(url);
      this.gltfCache.set(url, gltf);
      return gltf;
    } catch {
      return null;
    }
  }

  /**
   * Synchronously constructs a complete 3D unit rig (using cloned GLTF if cached, or rich procedural hierarchy)
   * with full AnimationMixer clips for Idle, Move, Attack, Cast, Hit, and Death.
   */
  public createUnitRig(unit: UnitSnapshot): BuiltUnitRig {
    const visuals: UnitVisualConfig = unit.visuals;
    const scale = visuals.scale || 1.0;

    const root = new THREE.Group();
    root.name = `Unit_${unit.id}`;
    root.userData.unitId = unit.id;

    // 1. Team Base Ring
    const isPlayer = unit.teamId === 'player';
    const ringGeo = new THREE.RingGeometry(0.48, 0.62, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: isPlayer ? 0x38bdf8 : 0xf87171,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const teamRing = new THREE.Mesh(ringGeo, ringMat);
    teamRing.position.y = 0.015;
    teamRing.userData.unitId = unit.id;
    root.add(teamRing);

    // 2. Pedestal disc under feet
    const discGeo = new THREE.CylinderGeometry(0.46, 0.5, 0.05, 18);
    const discMat = new THREE.MeshStandardMaterial({
      color: isPlayer ? 0x1e293b : 0x2d161c,
      roughness: 0.7,
      metalness: 0.3,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = 0.025;
    disc.receiveShadow = true;
    disc.castShadow = true;
    disc.userData.unitId = unit.id;
    root.add(disc);

    // 3. Barrier Shield Dome (visible when barrierHP > 0)
    const domeGeo = new THREE.SphereGeometry(0.75, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.65);
    const domeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.34,
      roughness: 0.15,
      metalness: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const barrierDome = new THREE.Mesh(domeGeo, domeMat);
    barrierDome.position.y = 0.15;
    barrierDome.visible = unit.barrierHP > 0;
    barrierDome.userData.unitId = unit.id;
    root.add(barrierDome);

    // 4. Taunt Crown / Ring Indicator
    const tauntGeo = new THREE.RingGeometry(0.64, 0.72, 6);
    tauntGeo.rotateX(-Math.PI / 2);
    const tauntMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const tauntRing = new THREE.Mesh(tauntGeo, tauntMat);
    tauntRing.position.y = 0.03;
    tauntRing.visible = unit.tauntRemainingTicks > 0 || unit.shieldRemainingTicks > 0;
    tauntRing.userData.unitId = unit.id;
    root.add(tauntRing);

    // 5. Burn Aura Ring (visible when burnStacks > 0)
    const burnGeo = new THREE.RingGeometry(0.32, 0.45, 16);
    burnGeo.rotateX(-Math.PI / 2);
    const burnMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const burnRing = new THREE.Mesh(burnGeo, burnMat);
    burnRing.position.y = 0.06;
    burnRing.visible = unit.burnStacks && unit.burnStacks.length > 0;
    burnRing.userData.unitId = unit.id;
    root.add(burnRing);

    // 6. Invisible generous Raycast Pick Cylinder
    const pickGeo = new THREE.CylinderGeometry(0.55, 0.55, 1.65, 12);
    const pickMat = new THREE.MeshBasicMaterial({
      visible: false,
    });
    const pickMesh = new THREE.Mesh(pickGeo, pickMat);
    pickMesh.position.y = 0.825;
    pickMesh.name = `PickCollider_${unit.id}`;
    pickMesh.userData.unitId = unit.id;
    root.add(pickMesh);

    // 7. Animated Body Hierarchy (`BodyRoot`, `Torso`, `Head`, `LeftArm`, `RightArm`)
    const bodyRoot = new THREE.Group();
    bodyRoot.name = 'BodyRoot';
    bodyRoot.scale.setScalar(scale);
    root.add(bodyRoot);

    const tintMaterials: THREE.MeshStandardMaterial[] = [];
    let activeClips: Record<UnitAnimName, THREE.AnimationClip> = this.synthesizedClips;

    if (visuals.glbUrl && this.gltfCache.has(visuals.glbUrl)) {
      const cached = this.gltfCache.get(visuals.glbUrl)!;
      const clonedScene = SkeletonUtils.clone(cached.scene);

      // Configure KayKit modular weapon attachments per archetype & clone materials for per-unit hit/team tinting
      const allowedWeapons = this.getAllowedAttachmentsForShape(visuals.shape);
      const allAttachmentNames = new Set([
        '1H_Sword_Offhand',
        'Badge_Shield',
        'Rectangle_Shield',
        'Round_Shield',
        'Spike_Shield',
        '1H_Sword',
        '2H_Sword',
        'Knife_Offhand',
        '1H_Crossbow',
        '2H_Crossbow',
        'Knife',
        'Throwable',
        'Spellbook',
        'Spellbook_open',
        '1H_Wand',
        '2H_Staff',
      ]);

      clonedScene.traverse((child) => {
        child.userData.unitId = unit.id;
        if (allAttachmentNames.has(child.name)) {
          child.visible = allowedWeapons.has(child.name);
        }
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
          if (m.material) {
            const clonedMat = (m.material as THREE.MeshStandardMaterial).clone();
            if (unit.teamId === 'enemy' && clonedMat.color) {
              clonedMat.color.lerp(new THREE.Color(0xdc2626), 0.22);
            }
            m.material = clonedMat;
            if (clonedMat.emissive) {
              tintMaterials.push(clonedMat);
            }
          }
        }
      });

      bodyRoot.add(clonedScene);
      if (cached.animations && cached.animations.length > 0) {
        activeClips = this.resolveGLTFAnimationClips(cached.animations, visuals.shape);
      }
    } else {
      this.buildProceduralArchetypeMesh(
        bodyRoot,
        visuals,
        unit.teamId,
        unit.id,
        tintMaterials
      );
    }

    // 8. Head Anchor for floating 2D HTML Unit Stack Badge
    const headAnchor = new THREE.Object3D();
    headAnchor.name = 'HeadAnchor';
    headAnchor.position.set(0, Math.max(1.45, 2.05 * scale), 0);
    root.add(headAnchor);

    // 9. AnimationMixer & Actions
    const mixer = new THREE.AnimationMixer(bodyRoot);
    const actions: Record<UnitAnimName, THREE.AnimationAction> = {
      Idle: mixer.clipAction(activeClips.Idle),
      Move: mixer.clipAction(activeClips.Move),
      Attack: mixer.clipAction(activeClips.Attack),
      Cast: mixer.clipAction(activeClips.Cast),
      Hit: mixer.clipAction(activeClips.Hit),
      Death: mixer.clipAction(activeClips.Death),
    };

    actions.Idle.setLoop(THREE.LoopRepeat, Infinity);
    actions.Move.setLoop(THREE.LoopRepeat, Infinity);
    actions.Attack.setLoop(THREE.LoopOnce, 1);
    actions.Attack.clampWhenFinished = true;
    actions.Cast.setLoop(THREE.LoopOnce, 1);
    actions.Cast.clampWhenFinished = true;
    actions.Hit.setLoop(THREE.LoopOnce, 1);
    actions.Hit.clampWhenFinished = true;
    actions.Death.setLoop(THREE.LoopOnce, 1);
    actions.Death.clampWhenFinished = true;

    actions.Idle.play();

    return {
      root,
      bodyRoot,
      headAnchor,
      pickMesh,
      teamRing,
      barrierDome,
      tauntRing,
      burnRing,
      tintMaterials,
      mixer,
      actions,
    };
  }

  private getAllowedAttachmentsForShape(
    shape: UnitVisualConfig['shape']
  ): Set<string> {
    switch (shape) {
      case 'shield_knight':
        return new Set(['Badge_Shield', '1H_Sword']);
      case 'twin_dagger':
        return new Set(['Knife', 'Knife_Offhand']);
      case 'ranger_bow':
        return new Set(['2H_Crossbow']);
      case 'cleric_staff':
        return new Set(['2H_Staff', 'Spellbook_open']);
      default:
        return new Set();
    }
  }

  private resolveGLTFAnimationClips(
    clips: THREE.AnimationClip[],
    shape: UnitVisualConfig['shape']
  ): Record<UnitAnimName, THREE.AnimationClip> {
    const byName = new Map<string, THREE.AnimationClip>();
    for (const clip of clips) {
      byName.set(clip.name, clip);
    }

    const pick = (candidates: string[], fallback: THREE.AnimationClip): THREE.AnimationClip => {
      for (const name of candidates) {
        const match = byName.get(name);
        if (match) return match;
      }
      return fallback;
    };

    const attackCandidatesByShape: Record<UnitVisualConfig['shape'], string[]> = {
      shield_knight: ['1H_Melee_Attack_Slice_Horizontal', '1H_Melee_Attack_Chop'],
      twin_dagger: ['Dualwield_Melee_Attack_Slice', '1H_Melee_Attack_Stab'],
      ranger_bow: ['2H_Ranged_Shoot', '1H_Ranged_Shoot'],
      cleric_staff: ['Spellcast_Shoot', '2H_Melee_Attack_Stab'],
    };

    const castCandidatesByShape: Record<UnitVisualConfig['shape'], string[]> = {
      shield_knight: ['Block_Attack', 'Cheer', 'Spellcast_Raise'],
      twin_dagger: ['2H_Melee_Attack_Spin', 'Dualwield_Melee_Attack_Chop'],
      ranger_bow: ['2H_Ranged_Shooting', 'Spellcast_Shoot'],
      cleric_staff: ['Spellcast_Raise', 'Spellcast_Long'],
    };

    return {
      Idle: pick(['Idle', '2H_Melee_Idle', 'Unarmed_Idle'], this.synthesizedClips.Idle),
      Move: pick(['Running_A', 'Walking_A', 'Running_B'], this.synthesizedClips.Move),
      Attack: pick(
        attackCandidatesByShape[shape] || ['1H_Melee_Attack_Chop'],
        this.synthesizedClips.Attack
      ),
      Cast: pick(
        castCandidatesByShape[shape] || ['Spellcast_Raise'],
        this.synthesizedClips.Cast
      ),
      Hit: pick(['Hit_A', 'Hit_B', 'Block_Hit'], this.synthesizedClips.Hit),
      Death: pick(['Death_A', 'Death_B'], this.synthesizedClips.Death),
    };
  }

  private buildProceduralArchetypeMesh(
    bodyRoot: THREE.Group,
    visuals: UnitVisualConfig,
    teamId: TeamId,
    unitId: string,
    tintMaterials: THREE.MeshStandardMaterial[]
  ): void {
    const primaryColor = new THREE.Color(visuals.primaryColor || '#3b82f6');
    const accentColor = new THREE.Color(visuals.accentColor || '#fbbf24');
    if (teamId === 'enemy') {
      // Slightly darken/warm enemy primary tint so opposing identical archetypes remain distinct
      primaryColor.lerp(new THREE.Color(0xdc2626), 0.25);
    }

    const makeMat = (
      color: THREE.Color | number,
      metalness = 0.35,
      roughness = 0.5,
      emissive = 0x000000,
      emissiveIntensity = 0
    ): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial({
        color,
        metalness,
        roughness,
        emissive,
        emissiveIntensity,
      });
      tintMaterials.push(mat);
      return mat;
    };

    const primaryMat = makeMat(primaryColor, 0.45, 0.42);
    const accentMat = makeMat(accentColor, 0.65, 0.3);
    const steelMat = makeMat(0xcbd5e1, 0.8, 0.25);
    const darkLeatherMat = makeMat(0x1e293b, 0.2, 0.75);
    const skinMat = makeMat(0xfde68a, 0.1, 0.65);

    const torso = new THREE.Group();
    torso.name = 'Torso';
    torso.position.set(0, 0.55, 0);
    bodyRoot.add(torso);

    const head = new THREE.Group();
    head.name = 'Head';
    head.position.set(0, 0.52, 0);
    torso.add(head);

    const leftArm = new THREE.Group();
    leftArm.name = 'LeftArm';
    leftArm.position.set(-0.34, 0.22, 0);
    torso.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.name = 'RightArm';
    rightArm.position.set(0.34, 0.22, 0);
    torso.add(rightArm);

    switch (visuals.shape) {
      case 'shield_knight': {
        // Heavy Armored Breastplate
        const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.23, 0.62, 8), primaryMat);
        chest.castShadow = true;
        chest.receiveShadow = true;
        torso.add(chest);

        // Pauldrons
        const pauldronGeo = new THREE.SphereGeometry(0.16, 10, 8);
        const leftPauldron = new THREE.Mesh(pauldronGeo, accentMat);
        leftPauldron.position.set(-0.3, 0.25, 0);
        torso.add(leftPauldron);
        const rightPauldron = new THREE.Mesh(pauldronGeo, accentMat);
        rightPauldron.position.set(0.3, 0.25, 0);
        torso.add(rightPauldron);

        // Greathelm + Plume
        const helm = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.19, 0.28, 10), steelMat);
        helm.castShadow = true;
        head.add(helm);
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.16), accentMat);
        visor.position.set(0, 0.02, 0.12);
        head.add(visor);
        const plume = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.28, 8), primaryMat);
        plume.position.set(0, 0.24, -0.04);
        plume.rotation.x = -0.35;
        head.add(plume);

        // Left Arm: Ornate Tower Shield
        const shieldBase = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.68, 0.46), primaryMat);
        shieldBase.position.set(-0.12, -0.05, 0.18);
        shieldBase.rotation.y = 0.25;
        shieldBase.castShadow = true;
        leftArm.add(shieldBase);
        const shieldTrim = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.72, 0.5), accentMat);
        shieldTrim.position.set(-0.11, -0.05, 0.17);
        shieldTrim.rotation.y = 0.25;
        leftArm.add(shieldTrim);

        // Right Arm: Royal Halberd
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.45, 8), darkLeatherMat);
        shaft.position.set(0.06, 0.25, 0.18);
        shaft.rotation.x = 0.22;
        shaft.castShadow = true;
        rightArm.add(shaft);
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.38, 4), steelMat);
        blade.position.set(0.06, 0.92, 0.34);
        blade.rotation.x = 0.22;
        rightArm.add(blade);
        break;
      }

      case 'twin_dagger': {
        // Agile Assassin Cloak Torso
        const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.68, 8), darkLeatherMat);
        cloak.castShadow = true;
        torso.add(cloak);
        const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.25, 0.16, 8), primaryMat);
        sash.position.y = -0.05;
        torso.add(sash);

        // Hooded Head + Glowing Visor Eyes
        const hood = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.34, 8), primaryMat);
        hood.position.y = 0.04;
        hood.castShadow = true;
        head.add(hood);
        const mask = new THREE.Mesh(
          new THREE.BoxGeometry(0.2, 0.07, 0.15),
          makeMat(accentColor, 0.3, 0.2, accentColor.getHex(), 0.85)
        );
        mask.position.set(0, -0.02, 0.1);
        head.add(mask);

        // Glowing Twin Daggers on Left & Right Arms
        const daggerMat = makeMat(accentColor, 0.7, 0.2, accentColor.getHex(), 0.65);
        const daggerGeo = new THREE.ConeGeometry(0.055, 0.48, 4);
        daggerGeo.rotateX(Math.PI / 2);

        const leftDagger = new THREE.Mesh(daggerGeo, daggerMat);
        leftDagger.position.set(-0.05, -0.08, 0.28);
        leftDagger.castShadow = true;
        leftArm.add(leftDagger);

        const rightDagger = new THREE.Mesh(daggerGeo, daggerMat);
        rightDagger.position.set(0.05, -0.08, 0.28);
        rightDagger.castShadow = true;
        rightArm.add(rightDagger);
        break;
      }

      case 'ranger_bow': {
        // Sylvan Tunic & Cloak
        const tunic = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.6, 8), primaryMat);
        tunic.castShadow = true;
        torso.add(tunic);

        // Quiver on back
        const quiver = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.48, 8), darkLeatherMat);
        quiver.position.set(0.12, 0.12, -0.22);
        quiver.rotation.z = -0.25;
        torso.add(quiver);

        // Head & Feathered Cap
        const face = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), skinMat);
        head.add(face);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.26, 8), primaryMat);
        cap.position.set(0, 0.14, -0.03);
        cap.rotation.x = -0.25;
        head.add(cap);
        const feather = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.25, 5), accentMat);
        feather.position.set(0.12, 0.22, -0.05);
        feather.rotation.z = -0.4;
        head.add(feather);

        // Left Arm: Recurve Longbow Arc
        const bowArc = new THREE.Mesh(
          new THREE.TorusGeometry(0.36, 0.03, 8, 16, Math.PI * 1.15),
          accentMat
        );
        bowArc.position.set(-0.04, -0.02, 0.24);
        bowArc.rotation.y = Math.PI / 2;
        bowArc.rotation.z = -Math.PI * 0.57;
        bowArc.castShadow = true;
        leftArm.add(bowArc);

        // Right Arm: Drawn Arrow
        const arrowShaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.015, 0.015, 0.55, 6),
          steelMat
        );
        arrowShaft.rotation.x = Math.PI / 2;
        arrowShaft.position.set(0, -0.02, 0.22);
        rightArm.add(arrowShaft);
        break;
      }

      case 'cleric_staff':
      default: {
        // Flowing Vestment Robes
        const robe = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.72, 10), primaryMat);
        robe.castShadow = true;
        torso.add(robe);
        const stole = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.56, 0.3), accentMat);
        stole.position.y = 0.02;
        torso.add(stole);

        // Head + Radiant Halo Crest
        const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), skinMat);
        head.add(headSphere);
        const mitre = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.26, 8), accentMat);
        mitre.position.y = 0.16;
        head.add(mitre);
        const halo = new THREE.Mesh(
          new THREE.TorusGeometry(0.24, 0.022, 8, 24),
          makeMat(accentColor, 0.5, 0.2, accentColor.getHex(), 0.9)
        );
        halo.position.set(0, 0.16, -0.1);
        head.add(halo);

        // Right Arm: Ornate Staff with Floating Crystal Orb
        const staffPole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.028, 0.024, 1.35, 8),
          accentMat
        );
        staffPole.position.set(0.06, 0.2, 0.16);
        staffPole.castShadow = true;
        rightArm.add(staffPole);

        const crystalOrb = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.13, 0),
          makeMat(0x38bdf8, 0.2, 0.1, 0x38bdf8, 0.95)
        );
        crystalOrb.position.set(0.06, 0.96, 0.16);
        rightArm.add(crystalOrb);
        break;
      }
    }

    bodyRoot.traverse((obj) => {
      obj.userData.unitId = unitId;
    });
  }

  /**
   * Builds reusable Three.js KeyframeTrack AnimationClips targeting `.Torso`, `.LeftArm`, `.RightArm`, and `.Head`.
   */
  private buildSynthesizedClips(): Record<UnitAnimName, THREE.AnimationClip> {
    // 1. IDLE: subtle breathing & weapon poise
    const idleTorsoPos = new THREE.VectorKeyframeTrack(
      'Torso.position',
      [0, 0.8, 1.6],
      [0, 0.55, 0, 0, 0.59, 0, 0, 0.55, 0]
    );
    const idleRightArmRot = new THREE.NumberKeyframeTrack(
      'Torso/RightArm.rotation[x]',
      [0, 0.8, 1.6],
      [0, -0.1, 0]
    );
    const idleClip = new THREE.AnimationClip('Idle', 1.6, [idleTorsoPos, idleRightArmRot]);

    // 2. MOVE: brisk march bob & arm swing
    const moveTorsoPos = new THREE.VectorKeyframeTrack(
      'Torso.position',
      [0, 0.15, 0.3, 0.45, 0.6],
      [0, 0.55, 0, 0, 0.65, 0, 0, 0.55, 0, 0, 0.65, 0, 0, 0.55, 0]
    );
    const moveLeftArm = new THREE.NumberKeyframeTrack(
      'Torso/LeftArm.rotation[x]',
      [0, 0.15, 0.3, 0.45, 0.6],
      [0, 0.45, 0, -0.45, 0]
    );
    const moveRightArm = new THREE.NumberKeyframeTrack(
      'Torso/RightArm.rotation[x]',
      [0, 0.15, 0.3, 0.45, 0.6],
      [0, -0.45, 0, 0.45, 0]
    );
    const moveClip = new THREE.AnimationClip('Move', 0.6, [
      moveTorsoPos,
      moveLeftArm,
      moveRightArm,
    ]);

    // 3. ATTACK: windup & decisive strike forward
    const atkTorsoPos = new THREE.VectorKeyframeTrack(
      'Torso.position',
      [0, 0.12, 0.24, 0.45],
      [0, 0.55, 0, 0, 0.57, -0.1, 0, 0.56, 0.22, 0, 0.55, 0]
    );
    const atkRightArm = new THREE.NumberKeyframeTrack(
      'Torso/RightArm.rotation[x]',
      [0, 0.12, 0.24, 0.45],
      [0, -0.85, 1.15, 0]
    );
    const atkLeftArm = new THREE.NumberKeyframeTrack(
      'Torso/LeftArm.rotation[x]',
      [0, 0.12, 0.24, 0.45],
      [0, -0.35, 0.55, 0]
    );
    const attackClip = new THREE.AnimationClip('Attack', 0.45, [
      atkTorsoPos,
      atkRightArm,
      atkLeftArm,
    ]);

    // 4. CAST: triumphant upward channel
    const castTorsoPos = new THREE.VectorKeyframeTrack(
      'Torso.position',
      [0, 0.25, 0.55, 0.75],
      [0, 0.55, 0, 0, 0.72, 0, 0, 0.7, 0, 0, 0.55, 0]
    );
    const castRightArm = new THREE.NumberKeyframeTrack(
      'Torso/RightArm.rotation[x]',
      [0, 0.25, 0.55, 0.75],
      [0, -1.35, -1.25, 0]
    );
    const castLeftArm = new THREE.NumberKeyframeTrack(
      'Torso/LeftArm.rotation[x]',
      [0, 0.25, 0.55, 0.75],
      [0, -1.15, -1.05, 0]
    );
    const castClip = new THREE.AnimationClip('Cast', 0.75, [
      castTorsoPos,
      castRightArm,
      castLeftArm,
    ]);

    // 5. HIT: flinch knockback
    const hitTorsoPos = new THREE.VectorKeyframeTrack(
      'Torso.position',
      [0, 0.08, 0.28],
      [0, 0.55, 0, 0, 0.52, -0.14, 0, 0.55, 0]
    );
    const hitTorsoRot = new THREE.NumberKeyframeTrack(
      'Torso.rotation[x]',
      [0, 0.08, 0.28],
      [0, -0.35, 0]
    );
    const hitClip = new THREE.AnimationClip('Hit', 0.28, [hitTorsoPos, hitTorsoRot]);

    // 6. DEATH: dramatic collapse onto the hex
    const deathTorsoPos = new THREE.VectorKeyframeTrack(
      'Torso.position',
      [0, 0.25, 0.55],
      [0, 0.55, 0, 0, 0.35, -0.1, 0, 0.14, -0.25]
    );
    const deathTorsoRot = new THREE.NumberKeyframeTrack(
      'Torso.rotation[x]',
      [0, 0.25, 0.55],
      [0, -0.6, -1.48]
    );
    const deathClip = new THREE.AnimationClip('Death', 0.55, [deathTorsoPos, deathTorsoRot]);

    return {
      Idle: idleClip,
      Move: moveClip,
      Attack: attackClip,
      Cast: castClip,
      Hit: hitClip,
      Death: deathClip,
    };
  }
}
