/**
 * Stage 3 weapon physics for Sword Duel.
 *
 * Wraps a Rapier3D fixed-step world with:
 *   - a kinematic player sword body with a separate Blade collider and Handle collider
 *   - an opponent body collider
 *   - weapon presets (Arming Sword vs Heavy Blade)
 *   - dynamic dropped weapons that rest on the arena floor for pickup
 *
 * Rapier is loaded with a dynamic import and initialised with `await RAPIER.init()`
 * inside the browser/canvas so this module can be imported in Node/Vitest without
 * loading WASM. Pure collision/impact math lives in HitDetection.ts.
 */

import type * as RapierNamespace from '@dimforge/rapier3d-compat';
import type { Quat, Vec3 } from './WeaponController.js';
import type { ColliderKind } from './HitDetection.js';
import { normalizeQuat, normalizeVec, vecLength } from './WeaponController.js';

export type WeaponId = 'arming-sword' | 'heavy-blade';

export interface WeaponPreset {
  id: WeaponId;
  label: string;
  /** Blade length in metres, measured from the guard toward the tip. */
  bladeLength: number;
  bladeHalfWidth: number;
  bladeHalfThickness: number;
  /** Handle length in metres, measured from the pommel up to the guard. */
  handleLength: number;
  handleRadius: number;
  /** Height of the guard above the hand pivot (sword local +Y). */
  guardY: number;
  mass: number;
  baseDamage: number;
  /** Fraction of blade damage dealt when the handle collider makes contact. */
  handleDamageScale: number;
  staminaCost: number;
  knockbackScale: number;
  swingSpeed: number;
  bladeColor: string;
  handleColor: string;
}

export const WEAPON_PRESETS: Record<WeaponId, WeaponPreset> = {
  'arming-sword': {
    id: 'arming-sword',
    label: 'ARMING SWORD',
    bladeLength: 1.85,
    bladeHalfWidth: 0.065,
    bladeHalfThickness: 0.024,
    handleLength: 0.62,
    handleRadius: 0.056,
    guardY: 0.3,
    mass: 1.2,
    baseDamage: 20,
    handleDamageScale: 0.25,
    staminaCost: 10,
    knockbackScale: 1,
    swingSpeed: 1,
    bladeColor: '#dbeafe',
    handleColor: '#c9a227',
  },
  'heavy-blade': {
    id: 'heavy-blade',
    label: 'HEAVY BLADE',
    bladeLength: 2.25,
    bladeHalfWidth: 0.1,
    bladeHalfThickness: 0.036,
    handleLength: 0.74,
    handleRadius: 0.066,
    guardY: 0.34,
    mass: 2.4,
    baseDamage: 34,
    handleDamageScale: 0.3,
    staminaCost: 19,
    knockbackScale: 1.5,
    swingSpeed: 0.82,
    bladeColor: '#fca5a5',
    handleColor: '#7f1d1d',
  },
};

export const WEAPON_IDS: WeaponId[] = ['arming-sword', 'heavy-blade'];

export interface PhysicsContact {
  kind: ColliderKind;
  targetId: string;
  weaponId: WeaponId;
  point: Vec3;
  /** Sword speed at impact in metres per second. */
  impactSpeed: number;
  normal: Vec3;
}

export interface SwordPoseInput {
  pivot: Vec3;
  quaternion: Quat;
  /** Linear velocity of the swing at the contact area (m/s). */
  linearVelocity?: Vec3;
}

export interface OpponentPoseInput {
  position: Vec3;
  rotation?: Quat;
}

export interface DroppedWeaponInput {
  id: string;
  weapon: WeaponId;
  position: Vec3;
  rotation?: Quat;
}

export interface DroppedWeaponPose {
  id: string;
  weapon: WeaponId;
  position: Vec3;
  rotation: Quat;
}

export interface WeaponPhysicsOptions {
  fixedStep?: number;
  gravity?: number;
  opponentId?: string;
  opponentCapsuleHalfHeight?: number;
  opponentCapsuleRadius?: number;
  floorY?: number;
}

type RapierModule = typeof RapierNamespace;
type RapierWorld = RapierNamespace.World;
type RapierRigidBody = RapierNamespace.RigidBody;
type RapierCollider = RapierNamespace.Collider;

const IDENTITY_QUAT: Quat = { x: 0, y: 0, z: 0, w: 1 };
const DEFAULT_ORIGIN: Vec3 = { x: 0, y: 1.35, z: 0.35 };

let rapierPromise: Promise<RapierModule> | null = null;

/** Load and initialise Rapier once. Safe to call repeatedly. */
export async function initRapier(): Promise<RapierModule> {
  if (!rapierPromise) {
    rapierPromise = (async () => {
      const RAPIER = await import('@dimforge/rapier3d-compat');
      await RAPIER.init();
      return RAPIER;
    })();
    rapierPromise.catch(() => {
      rapierPromise = null;
    });
  }
  return rapierPromise;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFiniteVec(v: Vec3 | undefined | null): v is Vec3 {
  return Boolean(v) && Number.isFinite(v!.x) && Number.isFinite(v!.y) && Number.isFinite(v!.z);
}

interface DroppedEntry {
  id: string;
  weapon: WeaponId;
  body: RapierRigidBody;
}

export class WeaponPhysics {
  private readonly R: RapierModule;
  private readonly world: RapierWorld;
  private readonly fixedStep: number;
  private readonly opponentId: string;
  private readonly opponentHalfHeight: number;
  private readonly opponentRadius: number;
  private readonly floorY: number;

  private swordBody: RapierRigidBody;
  private opponentBody: RapierRigidBody;
  private opponentCollider: RapierCollider;

  private bladeCollider: RapierCollider | null = null;
  private handleCollider: RapierCollider | null = null;
  private equipped: WeaponId = 'arming-sword';

  private dropped: DroppedEntry[] = [];

  private accumulator = 0;
  private currentSpeed = 0;
  private lastPivot: Vec3 = { ...DEFAULT_ORIGIN };
  private lastQuat: Quat = { ...IDENTITY_QUAT };
  private hasPose = false;

  private constructor(R: RapierModule, options: WeaponPhysicsOptions = {}) {
    this.R = R;
    this.fixedStep = options.fixedStep ?? 1 / 60;
    this.opponentId = options.opponentId ?? 'opponent';
    this.opponentHalfHeight = options.opponentCapsuleHalfHeight ?? 0.62;
    this.opponentRadius = options.opponentCapsuleRadius ?? 0.42;
    this.floorY = options.floorY ?? 0;

    this.world = new R.World({ x: 0, y: options.gravity ?? -9.81, z: 0 });
    this.world.timestep = this.fixedStep;

    const floor = this.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(0, this.floorY - 0.06, 0)
    );
    this.world.createCollider(R.ColliderDesc.cuboid(4.2, 0.05, 4.2).setFriction(0.9), floor);

    this.swordBody = this.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(
        DEFAULT_ORIGIN.x,
        DEFAULT_ORIGIN.y,
        DEFAULT_ORIGIN.z
      )
    );

    this.opponentBody = this.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(0, 1.15, -1.25)
    );
    this.opponentCollider = this.world.createCollider(
      R.ColliderDesc.capsule(this.opponentHalfHeight, this.opponentRadius),
      this.opponentBody
    );

    this.buildSwordColliders('arming-sword');
  }

  /** Create and initialise a Rapier-backed weapon world. */
  static async create(options: WeaponPhysicsOptions = {}): Promise<WeaponPhysics> {
    const R = await initRapier();
    return new WeaponPhysics(R, options);
  }

  private buildSwordColliders(weaponId: WeaponId): void {
    const preset = WEAPON_PRESETS[weaponId];
    const R = this.R;

    if (this.bladeCollider) {
      this.world.removeCollider(this.bladeCollider, true);
      this.bladeCollider = null;
    }
    if (this.handleCollider) {
      this.world.removeCollider(this.handleCollider, true);
      this.handleCollider = null;
    }

    const bladeDesc = R.ColliderDesc.cuboid(
      preset.bladeHalfWidth,
      preset.bladeLength / 2,
      preset.bladeHalfThickness
    )
      .setTranslation(0, preset.guardY + preset.bladeLength / 2, 0)
      .setDensity(preset.mass / (preset.bladeLength * preset.bladeHalfWidth * preset.bladeHalfThickness * 8));

    const handleDesc = R.ColliderDesc.cuboid(
      preset.handleRadius,
      preset.handleLength / 2,
      preset.handleRadius
    )
      .setTranslation(0, preset.guardY - preset.handleLength / 2, 0)
      .setDensity(preset.mass / (preset.handleLength * preset.handleRadius * preset.handleRadius * 8));

    this.bladeCollider = this.world.createCollider(bladeDesc, this.swordBody);
    this.handleCollider = this.world.createCollider(handleDesc, this.swordBody);
    this.equipped = weaponId;
  }

  getEquippedWeapon(): WeaponId {
    return this.equipped;
  }

  /** Replace the sword colliders with the chosen weapon preset. */
  equipWeapon(weaponId: WeaponId): void {
    if (weaponId === this.equipped) return;
    this.buildSwordColliders(weaponId);
  }

  /** Move the kinematic sword body to a new pose. */
  setSwordPose(pose: SwordPoseInput): void {
    const pivot = isFiniteVec(pose.pivot) ? pose.pivot : this.lastPivot;
    const quat = normalizeQuat(pose.quaternion ?? this.lastQuat);

    if (isFiniteVec(pose.linearVelocity)) {
      this.currentSpeed = clamp(vecLength(pose.linearVelocity), 0, 120);
    } else if (this.hasPose) {
      // Derive speed from the pose delta as a fallback.
      const dx = pivot.x - this.lastPivot.x;
      const dy = pivot.y - this.lastPivot.y;
      const dz = pivot.z - this.lastPivot.z;
      const dt = Math.max(this.fixedStep, 1 / 120);
      this.currentSpeed = clamp(Math.sqrt(dx * dx + dy * dy + dz * dz) / dt, 0, 120);
    } else {
      this.currentSpeed = 0;
    }

    this.swordBody.setNextKinematicTranslation({ x: pivot.x, y: pivot.y, z: pivot.z });
    this.swordBody.setNextKinematicRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });

    this.lastPivot = { x: pivot.x, y: pivot.y, z: pivot.z };
    this.lastQuat = { ...quat };
    this.hasPose = true;
  }

  /** Teleport the sword immediately (used on reset) without building up speed. */
  resetSwordPose(pivot: Vec3, quaternion: Quat): void {
    this.swordBody.setTranslation({ x: pivot.x, y: pivot.y, z: pivot.z }, true);
    this.swordBody.setRotation({ x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w }, true);
    this.lastPivot = { ...pivot };
    this.lastQuat = { ...quaternion };
    this.currentSpeed = 0;
    this.accumulator = 0;
  }

  setOpponentPose(pose: OpponentPoseInput): void {
    const p = pose.position;
    if (!isFiniteVec(p)) return;
    this.opponentBody.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    if (pose.rotation) {
      const q = normalizeQuat(pose.rotation);
      this.opponentBody.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    }
  }

  getOpponentPosition(): Vec3 {
    const t = this.opponentBody.translation();
    return { x: t.x, y: t.y, z: t.z };
  }

  /** Spawn a dynamic dropped weapon body on the arena floor. */
  dropWeapon(input: DroppedWeaponInput): void {
    const preset = WEAPON_PRESETS[input.weapon];
    const rotation = normalizeQuat(input.rotation ?? IDENTITY_QUAT);
    const R = this.R;

    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(input.position.x, Math.max(input.position.y, this.floorY + 0.12), input.position.z)
        .setRotation({ x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w })
        .setLinearDamping(0.6)
        .setAngularDamping(0.9)
    );

    const bladeDesc = R.ColliderDesc.cuboid(
      preset.bladeHalfWidth,
      preset.bladeLength / 2,
      preset.bladeHalfThickness
    ).setTranslation(0, preset.guardY + preset.bladeLength / 2, 0);
    const handleDesc = R.ColliderDesc.cuboid(
      preset.handleRadius,
      preset.handleLength / 2,
      preset.handleRadius
    ).setTranslation(0, preset.guardY - preset.handleLength / 2, 0);

    this.world.createCollider(bladeDesc, body);
    this.world.createCollider(handleDesc, body);

    this.dropped = this.dropped.filter((entry) => entry.id !== input.id);
    this.dropped.push({ id: input.id, weapon: input.weapon, body });
  }

  removeDroppedWeapon(id: string): void {
    const entry = this.dropped.find((item) => item.id === id);
    if (!entry) return;
    this.world.removeRigidBody(entry.body);
    this.dropped = this.dropped.filter((item) => item.id !== id);
  }

  clearDroppedWeapons(): void {
    for (const entry of this.dropped) {
      this.world.removeRigidBody(entry.body);
    }
    this.dropped = [];
  }

  getDroppedPoses(): DroppedWeaponPose[] {
    return this.dropped.map((entry) => {
      const t = entry.body.translation();
      const r = entry.body.rotation();
      return {
        id: entry.id,
        weapon: entry.weapon,
        position: { x: t.x, y: t.y, z: t.z },
        rotation: { x: r.x, y: r.y, z: r.z, w: r.w },
      };
    });
  }

  /**
   * Advance the fixed-step world and return the contacts between the sword's
   * blade/handle colliders and the opponent body collider for this frame.
   */
  step(dtSeconds: number): PhysicsContact[] {
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? Math.min(dtSeconds, 0.1) : 0;
    this.accumulator += dt;

    const contacts: PhysicsContact[] = [];
    const seen = new Set<ColliderKind>();
    let steps = 0;

    while (this.accumulator >= this.fixedStep && steps < 5) {
      this.accumulator -= this.fixedStep;
      steps += 1;
      this.world.step();
      this.collectContacts(contacts, seen);
    }

    if (steps === 0) {
      // When the frame is shorter than the fixed step, still report cached pairs.
      this.collectContacts(contacts, seen);
    }

    if (steps === 0) {
      // Keep the simulation clock bounded if the tab was throttled.
      this.accumulator = Math.min(this.accumulator, this.fixedStep);
    }

    return contacts;
  }

  private collectContacts(contacts: PhysicsContact[], seen: Set<ColliderKind>): void {
    const pairs: Array<{ kind: ColliderKind; collider: RapierCollider }> = [];
    if (this.bladeCollider) pairs.push({ kind: 'blade', collider: this.bladeCollider });
    if (this.handleCollider) pairs.push({ kind: 'handle', collider: this.handleCollider });

    for (const pair of pairs) {
      if (seen.has(pair.kind)) continue;
      this.world.contactPairsWith(pair.collider, (other) => {
        if (other.handle !== this.opponentCollider.handle) return;
        const contact = this.buildContact(pair.kind, pair.collider, other);
        contacts.push(contact);
        seen.add(pair.kind);
      });
    }
  }

  private buildContact(
    kind: ColliderKind,
    swordCollider: RapierCollider,
    opponentCollider: RapierCollider
  ): PhysicsContact {
    let point: Vec3 = { ...this.lastPivot };
    let normal: Vec3 = { x: 0, y: 0, z: 1 };

    this.world.contactPair(swordCollider, opponentCollider, (manifold) => {
      if (manifold.numContacts() > 0) {
        const local = manifold.localContactPoint2(0);
        if (local) {
          const ot = opponentCollider.translation();
          const or = opponentCollider.rotation();
          const rotated = rotateByQuat({ x: local.x, y: local.y, z: local.z }, {
            x: or.x,
            y: or.y,
            z: or.z,
            w: or.w,
          });
          point = { x: ot.x + rotated.x, y: ot.y + rotated.y, z: ot.z + rotated.z };
        }
      }
      const n = manifold.normal();
      if (Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z) && vecLength(n) > 1e-4) {
        normal = normalizeVec({ x: n.x, y: n.y, z: n.z });
      }
    });

    return {
      kind,
      targetId: this.opponentId,
      weaponId: this.equipped,
      point,
      impactSpeed: this.currentSpeed,
      normal,
    };
  }

  dispose(): void {
    this.dropped = [];
    this.world.free();
  }
}

function rotateByQuat(v: Vec3, qInput: Quat): Vec3 {
  const q = normalizeQuat(qInput);
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}
