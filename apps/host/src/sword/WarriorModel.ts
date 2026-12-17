/**
 * Stage 5 articulated armoured warrior rig for Sword Duel.
 *
 * Built entirely from Three.js primitives so it works offline. Joint groups
 * match the AnimationManager joint names and can be posed every frame.
 */

import * as THREE from 'three';
import type { AnimVec3, JointName, RigPose } from './AnimationManager.js';

export interface WarriorMaterials {
  armor: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  cloth: THREE.MeshStandardMaterial;
  leather: THREE.MeshStandardMaterial;
  visor: THREE.MeshStandardMaterial;
  shield: THREE.MeshStandardMaterial;
}

export interface WarriorRig {
  group: THREE.Group;
  joints: Record<JointName, THREE.Group>;
  materials: WarriorMaterials;
  /** Cached helper to aim the sword arm at the gameplay sword pivot. */
  aimAt: (targetWorld: THREE.Vector3) => void;
}

export interface WarriorOptions {
  accent: string;
  armorColor?: string;
  trimColor?: string;
  clothColor?: string;
  shieldColor?: string;
}

function mkMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createShield(material: THREE.MeshStandardMaterial, trim: THREE.MeshStandardMaterial): THREE.Group {
  const shield = new THREE.Group();
  const disc = mkMesh(new THREE.CylinderGeometry(0.36, 0.33, 0.075, 24), material);
  disc.rotation.x = Math.PI / 2;
  shield.add(disc);
  const rim = mkMesh(new THREE.TorusGeometry(0.355, 0.035, 8, 28), trim);
  shield.add(rim);
  const boss = mkMesh(new THREE.SphereGeometry(0.095, 12, 10), trim, 0, 0, 0.055);
  boss.scale.z = 0.75;
  shield.add(boss);
  // Two reinforcement bands across the face.
  for (const y of [-0.16, 0.16]) {
    const band = mkMesh(new THREE.BoxGeometry(0.52, 0.035, 0.02), trim, 0, y, 0.045);
    shield.add(band);
  }
  return shield;
}

const DOWN = new THREE.Vector3(0, -1, 0);

export function createWarriorRig(options: WarriorOptions): WarriorRig {
  const accent = new THREE.Color(options.accent);

  const materials: WarriorMaterials = {
    armor: new THREE.MeshStandardMaterial({
      color: options.armorColor ?? '#8d99ae',
      metalness: 0.85,
      roughness: 0.34,
      emissive: accent.clone().multiplyScalar(0.08),
      emissiveIntensity: 0.5,
    }),
    trim: new THREE.MeshStandardMaterial({
      color: options.trimColor ?? '#c9a227',
      metalness: 0.9,
      roughness: 0.28,
      emissive: accent.clone().multiplyScalar(0.12),
      emissiveIntensity: 0.4,
    }),
    cloth: new THREE.MeshStandardMaterial({
      color: options.clothColor ?? '#26324a',
      metalness: 0.1,
      roughness: 0.92,
    }),
    leather: new THREE.MeshStandardMaterial({
      color: '#3b2a1e',
      metalness: 0.2,
      roughness: 0.85,
    }),
    visor: new THREE.MeshStandardMaterial({
      color: '#fef3c7',
      emissive: accent.clone().lerp(new THREE.Color('#ffffff'), 0.3),
      emissiveIntensity: 1.35,
      metalness: 0.2,
      roughness: 0.25,
    }),
    shield: new THREE.MeshStandardMaterial({
      color: options.shieldColor ?? '#7f1d1d',
      metalness: 0.55,
      roughness: 0.4,
      emissive: accent.clone().multiplyScalar(0.2),
      emissiveIntensity: 0.5,
    }),
  };

  const group = new THREE.Group();
  const { armor, trim, cloth, leather, visor, shield: shieldMat } = materials;

  // --- Pelvis + belt (static on the root) ---
  const pelvis = mkMesh(new THREE.BoxGeometry(0.46, 0.22, 0.3), cloth, 0, 0.92, 0);
  group.add(pelvis);
  const belt = mkMesh(new THREE.BoxGeometry(0.5, 0.09, 0.34), leather, 0, 1.02, 0);
  group.add(belt);
  const buckle = mkMesh(new THREE.BoxGeometry(0.12, 0.12, 0.05), trim, 0, 1.02, 0.18);
  group.add(buckle);
  for (const side of [-1, 1]) {
    const tasset = mkMesh(new THREE.BoxGeometry(0.16, 0.26, 0.06), armor, side * 0.2, 0.86, 0.16);
    tasset.rotation.x = -0.12;
    group.add(tasset);
  }

  // --- Legs ---
  const makeLeg = (side: -1 | 1): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.17, 0.94, 0);
    const thigh = mkMesh(new THREE.CylinderGeometry(0.115, 0.1, 0.44, 10), cloth, 0, -0.22, 0);
    leg.add(thigh);
    const cuisse = mkMesh(new THREE.BoxGeometry(0.19, 0.3, 0.14), armor, 0, -0.2, 0.045);
    leg.add(cuisse);
    const knee = mkMesh(new THREE.SphereGeometry(0.11, 10, 8), trim, 0, -0.46, 0.03);
    knee.scale.z = 0.85;
    leg.add(knee);
    const greave = mkMesh(new THREE.CylinderGeometry(0.1, 0.085, 0.38, 10), armor, 0, -0.66, 0);
    leg.add(greave);
    const boot = mkMesh(new THREE.BoxGeometry(0.19, 0.12, 0.34), leather, 0, -0.89, 0.07);
    leg.add(boot);
    const toe = mkMesh(new THREE.BoxGeometry(0.17, 0.09, 0.12), trim, 0, -0.9, 0.26);
    leg.add(toe);
    return leg;
  };
  const legL = makeLeg(1);
  const legR = makeLeg(-1);
  group.add(legL, legR);

  // --- Torso ---
  const torso = new THREE.Group();
  torso.position.set(0, 1.04, 0);
  group.add(torso);

  const chest = mkMesh(new THREE.CylinderGeometry(0.33, 0.26, 0.56, 10), armor, 0, 0.28, 0);
  chest.scale.z = 0.78;
  torso.add(chest);
  const breastplate = mkMesh(new THREE.BoxGeometry(0.4, 0.36, 0.1), armor, 0, 0.34, 0.19);
  breastplate.rotation.x = -0.06;
  torso.add(breastplate);
  const emblem = mkMesh(new THREE.OctahedronGeometry(0.08, 0), trim, 0, 0.4, 0.25);
  emblem.scale.z = 0.4;
  torso.add(emblem);
  const gorget = mkMesh(new THREE.CylinderGeometry(0.17, 0.24, 0.14, 12), trim, 0, 0.6, 0);
  torso.add(gorget);
  // Cloak hanging from the back of the shoulders.
  const cloak = mkMesh(new THREE.BoxGeometry(0.58, 0.96, 0.035), cloth, 0, 0.06, -0.2);
  cloak.rotation.x = 0.1;
  torso.add(cloak);
  const cloakTrim = mkMesh(new THREE.BoxGeometry(0.6, 0.06, 0.05), trim, 0, -0.42, -0.245);
  torso.add(cloakTrim);

  // --- Head / helmet ---
  const head = new THREE.Group();
  head.position.set(0, 0.7, 0);
  torso.add(head);
  const neck = mkMesh(new THREE.CylinderGeometry(0.09, 0.1, 0.12, 10), leather, 0, 0.03, 0);
  head.add(neck);
  const helmet = mkMesh(new THREE.SphereGeometry(0.215, 18, 14), armor, 0, 0.2, 0);
  helmet.scale.set(1, 1.12, 1.05);
  head.add(helmet);
  const visorSlit = mkMesh(new THREE.BoxGeometry(0.28, 0.055, 0.12), visor, 0, 0.2, 0.17);
  head.add(visorSlit);
  const brow = mkMesh(new THREE.BoxGeometry(0.32, 0.05, 0.1), trim, 0, 0.27, 0.16);
  head.add(brow);
  for (const side of [-1, 1]) {
    const cheek = mkMesh(new THREE.BoxGeometry(0.06, 0.16, 0.2), armor, side * 0.17, 0.11, 0.06);
    head.add(cheek);
  }
  const crest = mkMesh(new THREE.BoxGeometry(0.05, 0.16, 0.34), cloth, 0, 0.42, -0.02);
  crest.rotation.x = -0.12;
  head.add(crest);
  const crestTip = mkMesh(new THREE.ConeGeometry(0.05, 0.14, 6), cloth, 0, 0.52, -0.11);
  crestTip.rotation.x = -0.55;
  head.add(crestTip);

  // --- Arm builder ---
  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.37, 0.5, 0);
    torso.add(shoulder);

    // Pauldron
    const pauldron = mkMesh(new THREE.SphereGeometry(0.175, 14, 10), armor, side * 0.03, 0.03, 0);
    pauldron.scale.set(1.12, 0.82, 1.12);
    shoulder.add(pauldron);
    const pauldronRim = mkMesh(new THREE.TorusGeometry(0.165, 0.028, 8, 18), trim, side * 0.03, -0.02, 0);
    pauldronRim.rotation.x = Math.PI / 2;
    shoulder.add(pauldronRim);

    const upperArm = mkMesh(new THREE.CylinderGeometry(0.095, 0.085, 0.34, 10), armor, 0, -0.19, 0);
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.36, 0);
    shoulder.add(elbow);
    const elbowCap = mkMesh(new THREE.SphereGeometry(0.1, 10, 8), trim, 0, 0, 0);
    elbow.add(elbowCap);
    const forearm = mkMesh(new THREE.CylinderGeometry(0.085, 0.075, 0.32, 10), armor, 0, -0.17, 0);
    elbow.add(forearm);
    const gauntlet = mkMesh(new THREE.BoxGeometry(0.14, 0.13, 0.15), leather, 0, -0.36, 0.01);
    elbow.add(gauntlet);

    return { shoulder, elbow };
  };

  const swordArm = makeArm(-1);
  const shieldArm = makeArm(1);

  // Shield mounted on the shield forearm.
  const shieldGroup = createShield(shieldMat, trim);
  shieldGroup.position.set(0, -0.34, 0.09);
  shieldArm.elbow.add(shieldGroup);

  const joints: Record<JointName, THREE.Group> = {
    root: group,
    torso,
    head,
    shoulderSword: swordArm.shoulder,
    elbowSword: swordArm.elbow,
    shoulderShield: shieldArm.shoulder,
    elbowShield: shieldArm.elbow,
    legL,
    legR,
  };

  const setRot = (joint: THREE.Group, rot: AnimVec3) => {
    joint.rotation.set(rot.x, rot.y, rot.z);
  };

  const aimAt = (targetWorld: THREE.Vector3): void => {
    const shoulder = joints.shoulderSword;
    const parent = shoulder.parent;
    if (!parent) return;
    group.updateMatrixWorld(true);
    const localTarget = parent.worldToLocal(targetWorld.clone());
    const dir = localTarget.sub(shoulder.position);
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize();
    shoulder.quaternion.setFromUnitVectors(DOWN, dir);
  };

  return { group, joints, materials, aimAt };
}

/** Apply an AnimationManager pose to the rig at a base floor position and facing. */
export function applyWarriorPose(
  rig: WarriorRig,
  pose: RigPose,
  base: { x: number; y: number; z: number },
  facingY: number
): void {
  const { joints } = rig;
  rig.group.position.set(base.x + pose.root.x, base.y + pose.root.y, base.z + pose.root.z);
  rig.group.rotation.set(0, facingY, 0);
  joints.torso.rotation.set(pose.torso.x, pose.torso.y, pose.torso.z);
  joints.head.rotation.set(pose.head.x, pose.head.y, pose.head.z);
  joints.shoulderSword.rotation.set(pose.shoulderSword.x, pose.shoulderSword.y, pose.shoulderSword.z);
  joints.elbowSword.rotation.set(pose.elbowSword.x, pose.elbowSword.y, pose.elbowSword.z);
  joints.shoulderShield.rotation.set(pose.shoulderShield.x, pose.shoulderShield.y, pose.shoulderShield.z);
  joints.elbowShield.rotation.set(pose.elbowShield.x, pose.elbowShield.y, pose.elbowShield.z);
  joints.legL.rotation.set(pose.legL.x, pose.legL.y, pose.legL.z);
  joints.legR.rotation.set(pose.legR.x, pose.legR.y, pose.legR.z);
}
