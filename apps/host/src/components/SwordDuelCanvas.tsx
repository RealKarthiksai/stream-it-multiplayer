import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import type { GameSnapshot, RoomPublicState } from '../../../../shared/types/index.js';
import type { HostMotionStatePayload } from '../hooks/useHostSocket.js';
import {
  WeaponController,
  type KeyboardInput,
  type MotionInput,
  type PointerInput,
  type Quat,
  type SwordGesture,
  type Vec3,
} from '../sword/WeaponController.js';
import { CombatManager } from '../sword/CombatManager.js';
import {
  closestPointsOnSegments,
  detectSwordBodyOverlap,
  swordCollidersFromPose,
  type ColliderKind,
  type HitReactionType,
} from '../sword/HitDetection.js';
import {
  EnemyAI,
  type AttackDirection,
  type EnemyAIState,
  type EnemyPersonality,
} from '../sword/EnemyAI.js';
import { GameState, type HitEventRecord } from '../sword/GameState.js';
import {
  WeaponPhysics,
  WEAPON_PRESETS,
  type WeaponId,
  type WeaponPreset,
} from '../sword/WeaponPhysics.js';
import { AnimationManager, type AnimationState } from '../sword/AnimationManager.js';
import { AudioManager } from '../sword/AudioManager.js';
import { applyWarriorPose, createWarriorRig } from '../sword/WarriorModel.js';
import { createArena } from '../sword/ArenaScene.js';

export interface SwordDuelCanvasProps {
  motionByPlayer: Map<string, HostMotionStatePayload>;
  room: RoomPublicState | null;
  snapshot: GameSnapshot | null;
}

interface HudState {
  direction: Vec3;
  eulerDeg: Vec3;
  quaternion: Quat;
  angularSpeed: number;
  gesture: SwordGesture;
  source: 'motion' | 'fallback';
}

interface CombatHudState {
  playerHp: number;
  playerStamina: number;
  opponentHp: number;
  opponentStamina: number;
  equippedWeapon: WeaponId | null;
  floorWeaponCount: number;
  lastCollider: ColliderKind | null;
  lastDamage: number;
  lastImpactSpeed: number;
  lastReaction: HitReactionType | null;
  lastWeaponId: WeaponId | null;
  opponentReaction: HitReactionType | null;
  winner: 'player' | 'opponent' | null;
  eventCount: number;
  playerPosture: number;
  opponentPosture: number;
  aiState: EnemyAIState;
  aiPersonality: EnemyPersonality;
  calloutText: string | null;
  calloutKind: string | null;
  hitsLanded: number;
  parries: number;
  clashes: number;
  peakImpactSpeed: number;
}

interface FloatingHit {
  id: number;
  text: string;
  sub: string;
  kind: ColliderKind;
  x: number;
  y: number;
}

interface ActiveFloater {
  id: number;
  world: THREE.Vector3;
  text: string;
  sub: string;
  kind: ColliderKind;
  createdAt: number;
}

interface SwordMaterials {
  blade: THREE.MeshStandardMaterial;
  edge: THREE.MeshStandardMaterial;
  guard: THREE.MeshStandardMaterial;
  grip: THREE.MeshStandardMaterial;
  pommel: THREE.MeshStandardMaterial;
}

interface DroppedMeshEntry {
  group: THREE.Group;
  weapon: WeaponId;
}

const INITIAL_HUD: HudState = {
  direction: { x: 0, y: 1, z: 0 },
  eulerDeg: { x: 0, y: 0, z: 0 },
  quaternion: { x: 0, y: 0, z: 0, w: 1 },
  angularSpeed: 0,
  gesture: 'none',
  source: 'fallback',
};

const INITIAL_COMBAT_HUD: CombatHudState = {
  playerHp: 100,
  playerStamina: 100,
  opponentHp: 100,
  opponentStamina: 100,
  equippedWeapon: 'arming-sword',
  floorWeaponCount: 1,
  lastCollider: null,
  lastDamage: 0,
  lastImpactSpeed: 0,
  lastReaction: null,
  lastWeaponId: null,
  opponentReaction: null,
  winner: null,
  eventCount: 0,
  playerPosture: 100,
  opponentPosture: 100,
  aiState: 'approach',
  aiPersonality: 'aggressive',
  calloutText: null,
  calloutKind: null,
  hitsLanded: 0,
  parries: 0,
  clashes: 0,
  peakImpactSpeed: 0,
};

type TutorialAction = 'slash' | 'guard' | 'weapon';

const TUTORIAL_ACTIONS: TutorialAction[] = ['slash', 'guard', 'weapon'];

const TUTORIAL_STEPS: Array<{ title: string; hint: string }> = [
  { title: '1) Aim & Slash', hint: 'Move the pointer over the rival and click or press Space to slash.' },
  { title: '2) Guard / Parry', hint: 'Hold Shift or right-click to guard. Raise guard just before a hit to parry.' },
  { title: '3) Switch / Drop Weapon', hint: 'Press Q to switch weapons, or E to drop and pick up a weapon.' },
];

const AI_PERSONALITIES: EnemyPersonality[] = ['aggressive', 'defensive', 'tactical'];

const CALLOUT_LABELS: Partial<Record<HitReactionType, string>> = {
  parried: 'PARRY!',
  blocked: 'BLOCKED!',
  clash: 'CLASH!',
  staggered: 'STAGGERED!',
};

const GESTURE_ATTACK_DIRECTION: Partial<Record<SwordGesture, AttackDirection>> = {
  'slash-left': 'slash-left',
  'slash-right': 'slash-right',
  'slash-up': 'slash-up',
  'slash-down': 'slash-down',
  thrust: 'thrust',
};

const GESTURE_LABELS: Record<SwordGesture, string> = {
  none: 'NONE',
  'slash-left': 'SLASH LEFT',
  'slash-right': 'SLASH RIGHT',
  'slash-up': 'SLASH UP',
  'slash-down': 'SLASH DOWN',
  thrust: 'THRUST',
  guard: 'GUARD',
};

const KEY_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'KeyE',
  'KeyQ',
]);

const SLASH_GESTURES = new Set<SwordGesture>([
  'slash-left',
  'slash-right',
  'slash-up',
  'slash-down',
  'thrust',
]);

const MOTION_STALE_MS = 2500;
const BLADE_TIP_LOCAL_Y = 2.32;
const TRAIL_POINTS = 28;
const FLOATER_LIFETIME_MS = 1150;
const OPPONENT_BASE = { x: 0, y: 0, z: -0.95 };
const OPPONENT_CENTER_Y = 1.15;
const PLAYER_FLOOR_POSITION = { x: 0, y: 0, z: 0.35 };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function fmtVec(v: Vec3): string {
  return `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
}

function fmtDeg(v: Vec3): string {
  return `${v.x.toFixed(1)}°, ${v.y.toFixed(1)}°, ${v.z.toFixed(1)}°`;
}

function fmtQuat(q: Quat): string {
  return `${q.x.toFixed(3)}, ${q.y.toFixed(3)}, ${q.z.toFixed(3)}, ${q.w.toFixed(3)}`;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || Boolean(el.isContentEditable);
}

function disposeGroupGeometry(group: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !geometries.has(mesh.geometry)) {
      geometries.add(mesh.geometry);
      mesh.geometry.dispose();
    }
  });
}

function createSwordMaterials(accent: string): SwordMaterials {
  const blade = new THREE.MeshStandardMaterial({
    color: '#dbeafe',
    emissive: accent,
    emissiveIntensity: 0.35,
    metalness: 0.95,
    roughness: 0.18,
  });
  const edge = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#7dd3fc',
    emissiveIntensity: 0.85,
    metalness: 0.9,
    roughness: 0.12,
  });
  const guard = new THREE.MeshStandardMaterial({
    color: '#c9a227',
    emissive: '#5b4308',
    emissiveIntensity: 0.3,
    metalness: 0.9,
    roughness: 0.3,
  });
  const grip = new THREE.MeshStandardMaterial({
    color: '#1c2436',
    metalness: 0.3,
    roughness: 0.85,
  });
  const pommel = new THREE.MeshStandardMaterial({
    color: '#c9a227',
    metalness: 0.95,
    roughness: 0.25,
  });
  return { blade, edge, guard, grip, pommel };
}

/** Build a sword group sized from a weapon preset. Group origin is the hand pivot. */
function createSwordModel(preset: WeaponPreset, mats: SwordMaterials): THREE.Group {
  const group = new THREE.Group();

  const bladeWidth = preset.bladeHalfWidth * 2;
  const bladeDepth = preset.bladeHalfThickness * 2;
  const bladeBodyLength = preset.bladeLength * 0.9;
  const bladeCenterY = preset.guardY + bladeBodyLength / 2;

  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(bladeWidth, bladeBodyLength, bladeDepth),
    mats.blade
  );
  blade.position.y = bladeCenterY;
  blade.castShadow = true;
  group.add(blade);

  const tipHeight = preset.bladeLength * 0.1;
  const bladeTip = new THREE.Mesh(
    new THREE.ConeGeometry(preset.bladeHalfWidth, tipHeight, 4),
    mats.blade
  );
  bladeTip.position.y = preset.guardY + bladeBodyLength + tipHeight / 2;
  bladeTip.scale.z = bladeDepth / Math.max(bladeWidth, 1e-4);
  bladeTip.castShadow = true;
  group.add(bladeTip);

  const fuller = new THREE.Mesh(
    new THREE.BoxGeometry(bladeWidth * 0.22, bladeBodyLength * 0.82, bladeDepth * 1.25),
    mats.edge
  );
  fuller.position.y = bladeCenterY;
  group.add(fuller);

  const guardWidth = preset.bladeHalfWidth * 7;
  const crossguard = new THREE.Mesh(
    new THREE.BoxGeometry(guardWidth, 0.095, bladeDepth * 4.2),
    mats.guard
  );
  crossguard.position.y = preset.guardY;
  crossguard.castShadow = true;
  group.add(crossguard);

  for (const side of [-1, 1]) {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(preset.handleRadius, 12, 10),
      mats.guard
    );
    cap.position.set(side * guardWidth * 0.5, preset.guardY, 0);
    cap.castShadow = true;
    group.add(cap);
  }

  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(
      preset.handleRadius * 0.9,
      preset.handleRadius,
      preset.handleLength,
      16
    ),
    mats.grip
  );
  grip.position.y = preset.guardY - preset.handleLength / 2;
  grip.castShadow = true;
  group.add(grip);

  const wrapCount = Math.max(3, Math.round(preset.handleLength / 0.14));
  for (let i = 0; i < wrapCount; i++) {
    const wrap = new THREE.Mesh(
      new THREE.TorusGeometry(preset.handleRadius * 1.02, preset.handleRadius * 0.2, 8, 20),
      mats.guard
    );
    wrap.rotation.x = Math.PI / 2;
    wrap.position.y = preset.guardY - preset.handleLength + (i + 0.5) * (preset.handleLength / wrapCount);
    group.add(wrap);
  }

  const pommel = new THREE.Mesh(
    new THREE.SphereGeometry(preset.handleRadius * 1.55, 16, 12),
    mats.pommel
  );
  pommel.position.y = preset.guardY - preset.handleLength;
  pommel.castShadow = true;
  group.add(pommel);

  return group;
}

export function SwordDuelCanvas({ motionByPlayer, room, snapshot }: SwordDuelCanvasProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [hud, setHud] = useState<HudState>(INITIAL_HUD);
  const [combatHud, setCombatHud] = useState<CombatHudState>(INITIAL_COMBAT_HUD);
  const [floaters, setFloaters] = useState<FloatingHit[]>([]);
  const [physicsStatus, setPhysicsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [webglError, setWebglError] = useState(false);
  const [activePlayerId, setActivePlayerId] = useState('');
  const [forceFallback, setForceFallback] = useState(false);
  const [aiPersonality, setAiPersonality] = useState<EnemyPersonality>('aggressive');
  const [audioMuted, setAudioMuted] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [tutorialSkipped, setTutorialSkipped] = useState(false);

  const tutorialEventRef = useRef<(action: TutorialAction) => void>(() => {});
  tutorialEventRef.current = (action: TutorialAction) => {
    setTutorialStep((prev) => {
      if (prev >= TUTORIAL_ACTIONS.length) return prev;
      return TUTORIAL_ACTIONS[prev] === action ? prev + 1 : prev;
    });
  };


  const rawPlayers = snapshot?.players ?? room?.players ?? [];
  const players = rawPlayers.map((p) => ({
    id: p.id,
    name: p.name,
    colorHex: p.colorHex,
    connected: p.connected,
  }));
  const playerKey = players
    .map((p) => `${p.id}:${p.name}:${p.colorHex}:${p.connected ? '1' : '0'}`)
    .join('|');

  // Pick a live player (prefer one that already sends motion) when players change.
  useEffect(() => {
    if (players.length === 0) {
      if (activePlayerId !== '') setActivePlayerId('');
      return;
    }
    if (!players.some((p) => p.id === activePlayerId)) {
      const live = players.find((p) => motionByPlayer.has(p.id));
      const chosen = live ?? players[0];
      if (chosen) setActivePlayerId(chosen.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerKey, activePlayerId]);

  const activePlayer = players.find((p) => p.id === activePlayerId) ?? null;

  // Refs read inside the animation loop so setup runs only on mount.
  const motionByPlayerRef = useRef(motionByPlayer);
  motionByPlayerRef.current = motionByPlayer;
  const motionReceivedAtRef = useRef(
    new Map<string, { packet: HostMotionStatePayload; receivedAt: number }>()
  );
  const arrivalNow = Date.now();
  for (const [playerId, pkt] of motionByPlayer.entries()) {
    const prev = motionReceivedAtRef.current.get(playerId);
    if (!prev || prev.packet !== pkt) {
      motionReceivedAtRef.current.set(playerId, {
        packet: pkt,
        receivedAt: pkt.receivedAt ?? arrivalNow,
      });
    }
  }
  for (const playerId of [...motionReceivedAtRef.current.keys()]) {
    if (!motionByPlayer.has(playerId)) {
      motionReceivedAtRef.current.delete(playerId);
    }
  }
  const activePlayerIdRef = useRef(activePlayerId);
  activePlayerIdRef.current = activePlayerId;
  const forceFallbackRef = useRef(forceFallback);
  forceFallbackRef.current = forceFallback;
  const accentHexRef = useRef('#22d3ee');
  accentHexRef.current = activePlayer?.colorHex ?? '#22d3ee';
  const combatApiRef = useRef<{
    interact: () => void;
    switchWeapon: () => void;
    setPersonality: (personality: EnemyPersonality) => void;
    rematch: () => void;
    toggleMute: () => boolean;
  } | null>(null);

  const selectAiPersonality = (personality: EnemyPersonality) => {
    setAiPersonality(personality);
    combatApiRef.current?.setPersonality(personality);
  };

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }
    setWebglError(false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    host.appendChild(renderer.domElement);

    // --- Scene ---
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 120);
    camera.position.set(0, 2.2, 6.4);
    camera.lookAt(0, 1.35, -0.3);

    // Stage 5 stone colosseum: floor, pillars, braziers, moonlight and dust.
    const arena = createArena(scene);

    const accentLight = new THREE.PointLight('#22d3ee', 8, 14, 2);
    accentLight.position.set(-3, 2.6, -1.5);
    scene.add(accentLight);

    // --- Articulated warrior rigs (player + rival) ---
    const opponentRig = createWarriorRig({
      accent: '#f97316',
      armorColor: '#7a3b2e',
      trimColor: '#c9a227',
      clothColor: '#3b1d1d',
      shieldColor: '#b91c1c',
    });
    opponentRig.group.position.set(OPPONENT_BASE.x, OPPONENT_BASE.y, OPPONENT_BASE.z);
    scene.add(opponentRig.group);

    const playerRig = createWarriorRig({
      accent: accentHexRef.current,
      armorColor: '#94a3b8',
      trimColor: '#c9a227',
      clothColor: '#243b6b',
      shieldColor: '#1e3a8a',
    });
    scene.add(playerRig.group);

    const playerAnim = new AnimationManager('idle');
    const opponentAnim = new AnimationManager('approach');
    const audio = new AudioManager();

    // --- Opponent body marker ---

    const opponentRingMat = new THREE.MeshBasicMaterial({
      color: '#f97316',
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const opponentRing = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.62, 40), opponentRingMat);
    opponentRing.rotation.x = -Math.PI / 2;
    opponentRing.position.set(OPPONENT_BASE.x, 0.014, OPPONENT_BASE.z);
    scene.add(opponentRing);

    // --- Enemy sword (animated by EnemyAI) ---
    const enemyMats = createSwordMaterials('#f97316');
    enemyMats.blade.color.set('#fecaca');
    enemyMats.edge.emissive.set('#fca5a5');
    enemyMats.guard.color.set('#b91c1c');
    enemyMats.pommel.color.set('#b91c1c');
    const enemyWeaponGroup = new THREE.Group();
    scene.add(enemyWeaponGroup);
    const enemySwordModel = createSwordModel(WEAPON_PRESETS['heavy-blade'], enemyMats);
    enemyWeaponGroup.add(enemySwordModel);

    // --- Parry / clash spark flash ---
    const sparkMat = new THREE.MeshBasicMaterial({
      color: '#fde68a',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), sparkMat);
    const sparkLight = new THREE.PointLight('#fde68a', 0, 7, 2);
    scene.add(spark);
    scene.add(sparkLight);
    let sparkUntil = 0;
    const triggerSpark = (point: Vec3, color: string) => {
      spark.position.set(point.x, point.y, point.z);
      sparkLight.position.copy(spark.position);
      sparkMat.color.set(color);
      sparkLight.color.set(color);
      sparkUntil = performance.now() + 280;
    };

    // --- Hand pivot ---
    const pivotGroup = new THREE.Group();
    scene.add(pivotGroup);

    const pivotCoreMat = new THREE.MeshStandardMaterial({
      color: '#e8fbff',
      emissive: '#22d3ee',
      emissiveIntensity: 2.2,
      metalness: 0.2,
      roughness: 0.2,
    });
    const pivotCore = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 16), pivotCoreMat);
    pivotCore.castShadow = true;
    pivotGroup.add(pivotCore);

    const pivotRingMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#22d3ee',
      emissiveIntensity: 1.8,
      metalness: 0.4,
      roughness: 0.3,
    });
    const pivotRing = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.015, 10, 36), pivotRingMat);
    pivotGroup.add(pivotRing);

    const pivotLight = new THREE.PointLight('#22d3ee', 2.5, 3.5, 2);
    pivotGroup.add(pivotLight);

    // --- Player sword (rebuilt on weapon switch) ---
    const playerMats = createSwordMaterials(accentHexRef.current);
    const bladeMat = playerMats.blade;
    const edgeMat = playerMats.edge;
    const swordGroup = new THREE.Group();
    pivotGroup.add(swordGroup);

    let renderedPlayerWeapon: WeaponId | null = null;
    const setPlayerWeaponModel = (weaponId: WeaponId | null) => {
      if (weaponId === renderedPlayerWeapon) {
        swordGroup.visible = weaponId !== null;
        return;
      }
      for (const child of [...swordGroup.children]) {
        swordGroup.remove(child);
        disposeGroupGeometry(child);
      }
      renderedPlayerWeapon = weaponId;
      if (!weaponId) {
        swordGroup.visible = false;
        return;
      }
      swordGroup.visible = true;
      swordGroup.add(createSwordModel(WEAPON_PRESETS[weaponId], playerMats));
    };
    setPlayerWeaponModel('arming-sword');

    // --- Dropped weapon materials + meshes ---
    const droppedMats = createSwordMaterials('#94a3b8');
    droppedMats.blade.color.set('#e2e8f0');
    droppedMats.edge.emissive.set('#e2e8f0');
    droppedMats.guard.color.set('#f59e0b');
    droppedMats.pommel.color.set('#f59e0b');
    const droppedMeshes = new Map<string, DroppedMeshEntry>();

    const renderDroppedMeshes = (poses: Map<string, { position: Vec3; rotation: Quat }>) => {
      const droppedState = combat.state.droppedWeapons;
      const stateIds = new Set(droppedState.map((d) => d.id));

      for (const [id, entry] of [...droppedMeshes.entries()]) {
        const stateEntry = droppedState.find((d) => d.id === id);
        if (!stateEntry || stateEntry.weapon !== entry.weapon) {
          scene.remove(entry.group);
          disposeGroupGeometry(entry.group);
          droppedMeshes.delete(id);
        }
      }

      for (const dropped of droppedState) {
        if (!stateIds.has(dropped.id)) continue;
        let entry = droppedMeshes.get(dropped.id);
        if (!entry) {
          const group = createSwordModel(WEAPON_PRESETS[dropped.weapon], droppedMats);
          scene.add(group);
          entry = { group, weapon: dropped.weapon };
          droppedMeshes.set(dropped.id, entry);
        }
        const pose = poses.get(dropped.id) ?? dropped;
        entry.group.position.set(pose.position.x, pose.position.y, pose.position.z);
        entry.group.quaternion.set(
          pose.rotation.x,
          pose.rotation.y,
          pose.rotation.z,
          pose.rotation.w
        );
      }
    };

    // --- Direction indicator arrow ---
    const arrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 0),
      2.9,
      0x22d3ee,
      0.26,
      0.13
    );
    const arrowLineMat = arrow.line.material as THREE.LineBasicMaterial;
    arrowLineMat.transparent = true;
    arrowLineMat.opacity = 0.9;
    scene.add(arrow);

    // --- Swing trail ---
    const trailPositions = new Float32Array(TRAIL_POINTS * 3);
    const trailGeo = new THREE.BufferGeometry();
    const trailAttr = new THREE.BufferAttribute(trailPositions, 3);
    trailGeo.setAttribute('position', trailAttr);
    const trailMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const trail = new THREE.Line(trailGeo, trailMat);
    trail.frustumCulled = false;
    scene.add(trail);

    // Stage 5 blade swing ribbon: a wider additive strip between hand pivot and tip.
    const ribbonPositions = new Float32Array(TRAIL_POINTS * 2 * 3);
    const ribbonGeo = new THREE.BufferGeometry();
    const ribbonAttr = new THREE.BufferAttribute(ribbonPositions, 3);
    ribbonGeo.setAttribute('position', ribbonAttr);
    const ribbonIndices: number[] = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = i * 2;
      ribbonIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    ribbonGeo.setIndex(ribbonIndices);
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ribbon = new THREE.Mesh(ribbonGeo, ribbonMat);
    ribbon.frustumCulled = false;
    scene.add(ribbon);

    const initialTip = new THREE.Vector3(0, 1.35 + BLADE_TIP_LOCAL_Y, 0.35);
    const trailPoints: THREE.Vector3[] = [];
    const trailBasePoints: THREE.Vector3[] = [];
    for (let i = 0; i < TRAIL_POINTS; i++) {
      trailPoints.push(initialTip.clone());
      trailBasePoints.push(new THREE.Vector3(0, 1.35, 0.35));
    }

    let appliedAccent = '';
    const applyAccent = (hex: string) => {
      if (hex === appliedAccent) return;
      appliedAccent = hex;
      const color = new THREE.Color(hex);
      const lightColor = color.clone().lerp(new THREE.Color('#ffffff'), 0.55);
      bladeMat.emissive.copy(color);
      edgeMat.emissive.copy(lightColor);
      pivotCoreMat.emissive.copy(color);
      pivotRingMat.color.copy(color);
      pivotRingMat.emissive.copy(color);
      pivotLight.color.copy(color);
      accentLight.color.copy(color);
      arrow.setColor(color);
      trailMat.color.copy(color);
      ribbonMat.color.copy(color);
      arena.accentRingMat.color.copy(color);
      playerRig.materials.armor.emissive.copy(color).multiplyScalar(0.1);
      playerRig.materials.trim.emissive.copy(color).multiplyScalar(0.16);
      playerRig.materials.shield.emissive.copy(color).multiplyScalar(0.25);
      playerRig.materials.visor.emissive.copy(color).lerp(new THREE.Color('#ffffff'), 0.3);
    };
    applyAccent(accentHexRef.current);

    // --- Combat state + deterministic enemy AI ---
    const gameState = new GameState();
    const combat = new CombatManager(gameState, {
      hitDetector: { hitCooldownMs: 340 },
    });
    const enemyAI = new EnemyAI(aiPersonality);
    const calloutRef: { current: { text: string; kind: string; until: number } | null } = {
      current: null,
    };
    setCombatHud((prev) => ({ ...prev, floorWeaponCount: combat.state.droppedWeapons.length }));

    let physics: WeaponPhysics | null = null;
    let disposed = false;

    // --- Input state ---
    const keys = new Set<string>();
    const pointerState = { x: 0, y: 0, leftDown: false, rightDown: false };

    const updatePointerPosition = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerState.x = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      pointerState.y = clamp(1 - ((e.clientY - rect.top) / rect.height) * 2, -1, 1);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.code === 'KeyE' && !e.repeat) {
        combatApiRef.current?.interact();
        return;
      }
      if (e.code === 'KeyQ' && !e.repeat) {
        combatApiRef.current?.switchWeapon();
        return;
      }
      if (!KEY_CODES.has(e.code)) return;
      keys.add(e.code);
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };

    const onBlur = () => {
      keys.clear();
      pointerState.leftDown = false;
      pointerState.rightDown = false;
    };

    const onPointerMove = (e: PointerEvent) => {
      updatePointerPosition(e);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 0) pointerState.leftDown = true;
      if (e.button === 2) {
        pointerState.rightDown = true;
        e.preventDefault();
      }
      updatePointerPosition(e);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 0) pointerState.leftDown = false;
      if (e.button === 2) pointerState.rightDown = false;
    };

    const onContextMenu = (e: Event) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    // --- Resize ---
    const resize = () => {
      const width = host.clientWidth || 640;
      const height = host.clientHeight || 420;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();

    const resizeObserver = new ResizeObserver(() => resize());
    resizeObserver.observe(host);

    // --- Floating hit feedback ---
    const activeFloaters: ActiveFloater[] = [];
    let floaterCounter = 0;

    const spawnFloater = (record: HitEventRecord) => {
      floaterCounter += 1;
      const point = new THREE.Vector3(record.point.x, record.point.y, record.point.z);
      const label = record.collider === 'blade' ? 'BLADE' : 'HANDLE';
      const reaction = record.reaction.toUpperCase();
      activeFloaters.push({
        id: floaterCounter,
        world: point,
        text: record.damage > 0 ? `-${record.damage.toFixed(1)} ${reaction}` : reaction,
        sub: `${record.attacker.toUpperCase()} → ${record.target.toUpperCase()} • ${label} • ${record.impactSpeed.toFixed(1)} m/s`,
        kind: record.collider,
        createdAt: performance.now(),
      });
      if (activeFloaters.length > 8) activeFloaters.shift();
    };

    // Stage 5 duel stats + one-shot outcome flag.
    let hitsLanded = 0;
    let parries = 0;
    let clashes = 0;
    let peakImpactSpeed = 0;
    let announcedWinner: 'player' | 'opponent' | null = null;

    const handleCombatRecord = (record: HitEventRecord) => {
      spawnFloater(record);
      if (record.attacker === 'player' && record.target === 'opponent' && record.damage > 0) {
        hitsLanded += 1;
      }
      if (record.reaction === 'parried') parries += 1;
      if (record.reaction === 'clash') clashes += 1;
      if (record.impactSpeed > peakImpactSpeed) peakImpactSpeed = record.impactSpeed;

      if (record.reaction === 'parried') {
        audio.playParry();
      } else if (record.reaction === 'clash') {
        audio.playClash();
      } else if (record.reaction === 'staggered') {
        audio.playStagger();
      } else if (record.reaction === 'blocked') {
        audio.playBlock();
      } else {
        audio.playHit(record.reaction === 'heavy' || record.weaponId === 'heavy-blade');
      }

      const callout = CALLOUT_LABELS[record.reaction];
      if (callout) {
        calloutRef.current = {
          text: callout,
          kind: record.reaction,
          until: performance.now() + FLOATER_LIFETIME_MS,
        };
        if (record.reaction === 'parried') {
          triggerSpark(record.point, '#fde68a');
          tutorialEventRef.current('guard');
        } else if (record.reaction === 'clash') {
          triggerSpark(record.point, '#7dd3fc');
        } else if (record.reaction === 'staggered') {
          triggerSpark(record.point, '#f87171');
        }
      }
      if (record.target === 'opponent' && record.reaction === 'staggered') {
        enemyAI.triggerStagger(combat.state.opponent.staggeredMs || undefined);
      }
    };

    // --- Dropped weapon physics sync ---
    const syncDroppedPhysics = () => {
      if (!physics) return;
      const stateDropped = combat.state.droppedWeapons;
      const stateIds = new Set(stateDropped.map((d) => d.id));
      const physicsPoses = physics.getDroppedPoses();
      const physicsIds = new Set(physicsPoses.map((p) => p.id));

      for (const pose of physicsPoses) {
        if (!stateIds.has(pose.id)) {
          physics.removeDroppedWeapon(pose.id);
        }
      }
      for (const dropped of stateDropped) {
        if (!physicsIds.has(dropped.id)) {
          physics.dropWeapon({
            id: dropped.id,
            weapon: dropped.weapon,
            position: dropped.position,
            rotation: dropped.rotation,
          });
        }
      }
    };

    const refreshCombatHud = () => {
      const st = combat.state;
      const last = st.recentEvents[0] ?? null;
      if (calloutRef.current && performance.now() > calloutRef.current.until) {
        calloutRef.current = null;
      }
      setCombatHud({
        playerHp: st.player.hp,
        playerStamina: st.player.stamina,
        opponentHp: st.opponent.hp,
        opponentStamina: st.opponent.stamina,
        equippedWeapon: st.equippedWeapon,
        floorWeaponCount: st.droppedWeapons.length,
        lastCollider: last?.collider ?? null,
        lastDamage: st.lastDamage,
        lastImpactSpeed: st.lastImpactSpeed,
        lastReaction: last?.reaction ?? null,
        lastWeaponId: last?.weaponId ?? null,
        opponentReaction: st.opponent.reaction,
        winner: st.winner,
        eventCount: st.recentEvents.length > 0 ? st.recentEvents[0]!.id : 0,
        playerPosture: st.player.posture,
        opponentPosture: st.opponent.posture,
        aiState: enemyAI.getState(),
        aiPersonality: enemyAI.personality,
        calloutText: calloutRef.current?.text ?? null,
        calloutKind: calloutRef.current?.kind ?? null,
        hitsLanded,
        parries,
        clashes,
        peakImpactSpeed,
      });
    };

    const handleDropPickup = () => {
      const result = combat.handleInteract(PLAYER_FLOOR_POSITION);
      syncDroppedPhysics();
      renderDroppedMeshes(new Map());
      refreshCombatHud();
      if (result.action !== 'none') tutorialEventRef.current('weapon');
      if (result.action === 'drop' && result.weapon) {
        spawnFloater({
          id: floaterCounter + 1,
          atMs: gameState.state.timeMs,
          attacker: 'player',
          target: 'player',
          weaponId: result.weapon,
          collider: 'blade',
          damage: 0,
          impactSpeed: 0,
          reaction: 'light',
          knockback: { x: 0, y: 0, z: 0 },
          point: { x: PLAYER_FLOOR_POSITION.x, y: 0.8, z: PLAYER_FLOOR_POSITION.z },
        });
      }
    };

    const handleSwitchWeapon = () => {
      const switched = combat.switchWeapon(PLAYER_FLOOR_POSITION);
      syncDroppedPhysics();
      renderDroppedMeshes(new Map());
      refreshCombatHud();
      if (switched) {
        tutorialEventRef.current('weapon');
        const p = WEAPON_PRESETS[switched];
        floaterCounter += 1;
        activeFloaters.push({
          id: floaterCounter,
          world: new THREE.Vector3(PLAYER_FLOOR_POSITION.x, 1.7, PLAYER_FLOOR_POSITION.z),
          text: p.label,
          sub: 'EQUIPPED',
          kind: 'blade',
          createdAt: performance.now(),
        });
      }
    };

    let previousGesture: SwordGesture = 'none';
    let swingActive = false;
    let lastEnemyGuarding = false;
    let enemyAttackLatched = false;
    let lastPlayerGuarding = false;
    let swingElapsed = 0;

    const handleRematch = () => {
      combat.reset();
      enemyAI.reset(enemyAI.personality);
      syncDroppedPhysics();
      renderDroppedMeshes(new Map());
      playerAnim.reset('idle');
      opponentAnim.reset('approach');
      previousGesture = 'none';
      swingActive = false;
      swingElapsed = 0;
      lastEnemyGuarding = false;
      enemyAttackLatched = false;
      lastPlayerGuarding = false;
      hitsLanded = 0;
      parries = 0;
      clashes = 0;
      peakImpactSpeed = 0;
      announcedWinner = null;
      calloutRef.current = null;
      activeFloaters.length = 0;
      setFloaters([]);
      refreshCombatHud();
    };

    combatApiRef.current = {
      interact: handleDropPickup,
      switchWeapon: handleSwitchWeapon,
      setPersonality: (personality: EnemyPersonality) => {
        enemyAI.setPersonality(personality);
        refreshCombatHud();
      },
      rematch: handleRematch,
      toggleMute: () => audio.toggleMute(),
    };

    // Initialise Rapier asynchronously (keeps WASM out of the initial render path).
    setPhysicsStatus('loading');
    void (async () => {
      try {
        const instance = await WeaponPhysics.create({
          opponentId: 'opponent',
          opponentCapsuleHalfHeight: 0.62,
          opponentCapsuleRadius: 0.42,
        });
        if (disposed) {
          instance.dispose();
          return;
        }
        physics = instance;
        syncDroppedPhysics();
        setPhysicsStatus('ready');
      } catch (error) {
        console.warn('Sword Duel Rapier physics failed to initialise', error);
        if (!disposed) setPhysicsStatus('error');
      }
    })();

    // --- Animation loop ---
    const controller = new WeaponController();
    const directionVec = new THREE.Vector3();
    const tipVec = new THREE.Vector3();

    let rafId = 0;
    let lastTime = performance.now();
    let lastHudTime = 0;
    let lastPivot: Vec3 = { x: 0, y: 1.35, z: 0.35 };
    let hasLastPivot = false;
    let worldElapsed = 0;
    const aimVec = new THREE.Vector3();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = clamp((now - lastTime) / 1000, 0, 0.05);
      lastTime = now;

      const activeId = activePlayerIdRef.current;
      let motionInput: MotionInput | null = null;
      if (!forceFallbackRef.current && activeId) {
        const packet = motionByPlayerRef.current.get(activeId);
        const receivedAt =
          packet?.receivedAt ?? motionReceivedAtRef.current.get(activeId)?.receivedAt;
        const wallNow = Date.now();
        if (packet && receivedAt !== undefined && wallNow - receivedAt < MOTION_STALE_MS) {
          motionInput = {
            orientation: packet.orientation,
            angularVelocity: packet.angularVelocity,
            gesture: packet.gesture,
          };
        }
      }

      const keyboard: KeyboardInput = {
        up: keys.has('KeyW') || keys.has('ArrowUp'),
        down: keys.has('KeyS') || keys.has('ArrowDown'),
        left: keys.has('KeyA') || keys.has('ArrowLeft'),
        right: keys.has('KeyD') || keys.has('ArrowRight'),
        slash: keys.has('Space'),
        guard: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      };
      const pointer: PointerInput = {
        x: pointerState.x,
        y: pointerState.y,
        slash: pointerState.leftDown,
        guard: pointerState.rightDown,
      };

      const pose = controller.update({ motion: motionInput, keyboard, pointer }, dt);

      // Start a new swing (spends stamina) when a slash gesture begins.
      const slashGesture = SLASH_GESTURES.has(pose.gesture);
      if (slashGesture && !SLASH_GESTURES.has(previousGesture)) {
        swingActive = combat.startSwing();
        swingElapsed = 0;
        if (swingActive) {
          audio.playSwing(combat.state.equippedWeapon ?? 'arming-sword');
          tutorialEventRef.current('slash');
        }
      } else if (!slashGesture && pose.gesture !== 'guard') {
        swingActive = false;
      }
      previousGesture = pose.gesture;
      swingElapsed = swingActive ? swingElapsed + dt : 0;

      combat.update(dt);

      // Player guard (Shift / Right-click / phone guard) -> guard + parry window.
      const playerGuarding = pose.gesture === 'guard';
      if (playerGuarding && !lastPlayerGuarding) tutorialEventRef.current('guard');
      lastPlayerGuarding = playerGuarding;
      combat.setGuarding('player', playerGuarding, gameState.state.timeMs);

      // Deterministic enemy AI update.
      const enemyOutput = enemyAI.update({
        dtSeconds: dt,
        playerAttacking: swingActive || slashGesture,
        playerAttackDirection: GESTURE_ATTACK_DIRECTION[pose.gesture] ?? null,
        playerGuarding,
        playerDefeated: combat.state.player.defeated,
      });
      if (enemyOutput.guarding !== lastEnemyGuarding) {
        combat.setGuarding('opponent', enemyOutput.guarding, gameState.state.timeMs);
        lastEnemyGuarding = enemyOutput.guarding;
      }
      if (combat.state.opponent.staggeredMs > 0 && enemyOutput.state !== 'staggered') {
        enemyAI.triggerStagger(combat.state.opponent.staggeredMs);
      }

      applyAccent(accentHexRef.current);

      const equipped = combat.state.equippedWeapon;
      setPlayerWeaponModel(equipped);

      pivotGroup.position.set(pose.pivot.x, pose.pivot.y, pose.pivot.z);
      swordGroup.quaternion.set(
        pose.quaternion.x,
        pose.quaternion.y,
        pose.quaternion.z,
        pose.quaternion.w
      );

      directionVec.set(pose.direction.x, pose.direction.y, pose.direction.z);
      arrow.position.copy(pivotGroup.position);
      arrow.setDirection(directionVec);
      arrow.visible = equipped !== null;

      pivotRing.rotation.z += dt * 1.4;
      const corePulse = 1 + Math.min(pose.angularSpeed, 12) * 0.025;
      pivotCore.scale.setScalar(corePulse);

      tipVec.set(
        pose.pivot.x + directionVec.x * BLADE_TIP_LOCAL_Y,
        pose.pivot.y + directionVec.y * BLADE_TIP_LOCAL_Y,
        pose.pivot.z + directionVec.z * BLADE_TIP_LOCAL_Y
      );

      for (let i = TRAIL_POINTS - 1; i > 0; i--) {
        const prevTip = trailPoints[i - 1];
        const prevBase = trailBasePoints[i - 1];
        const curTip = trailPoints[i];
        const curBase = trailBasePoints[i];
        if (prevTip && curTip) curTip.copy(prevTip);
        if (prevBase && curBase) curBase.copy(prevBase);
      }
      const head = trailPoints[0];
      const ribbonBase = trailBasePoints[0];
      if (head) head.copy(tipVec);
      if (ribbonBase) {
        ribbonBase.set(
          pose.pivot.x + directionVec.x * 0.22,
          pose.pivot.y + directionVec.y * 0.22,
          pose.pivot.z + directionVec.z * 0.22
        );
      }

      for (let i = 0; i < TRAIL_POINTS; i++) {
        const tip = trailPoints[i];
        const base = trailBasePoints[i];
        if (!tip || !base) continue;
        trailPositions[i * 3] = tip.x;
        trailPositions[i * 3 + 1] = tip.y;
        trailPositions[i * 3 + 2] = tip.z;
        ribbonPositions[i * 6] = base.x;
        ribbonPositions[i * 6 + 1] = base.y;
        ribbonPositions[i * 6 + 2] = base.z;
        ribbonPositions[i * 6 + 3] = tip.x;
        ribbonPositions[i * 6 + 4] = tip.y;
        ribbonPositions[i * 6 + 5] = tip.z;
      }
      trailAttr.needsUpdate = true;
      trail.visible = equipped !== null;
      ribbonAttr.needsUpdate = true;
      ribbonGeo.computeBoundingSphere();
      ribbonMat.opacity = equipped
        ? swingActive
          ? 0.55
          : Math.min(0.24, Math.max(0, pose.angularSpeed - 2) * 0.025)
        : 0;
      ribbon.visible = equipped !== null;

      // --- Rapier physics + hit detection ---
      if (physics) {
        if (equipped) {
          const preset = WEAPON_PRESETS[equipped];
          const reach = preset.guardY + preset.bladeLength * 0.65;
          let pivotSpeed = 0;
          if (hasLastPivot && dt > 0) {
            const dx = pose.pivot.x - lastPivot.x;
            const dy = pose.pivot.y - lastPivot.y;
            const dz = pose.pivot.z - lastPivot.z;
            pivotSpeed = Math.sqrt(dx * dx + dy * dy + dz * dz) / dt;
          }
          hasLastPivot = true;
          lastPivot = { ...pose.pivot };

          const swingSpeed = Math.min(
            60,
            pivotSpeed * 0.6 + pose.angularSpeed * reach * preset.swingSpeed
          );
          physics.equipWeapon(equipped);
          physics.setSwordPose({
            pivot: pose.pivot,
            quaternion: pose.quaternion,
            linearVelocity: { x: swingSpeed, y: 0, z: 0 },
          });
        } else {
          hasLastPivot = false;
          if (physics.getEquippedWeapon() !== 'arming-sword') {
            physics.equipWeapon('arming-sword');
          }
        }

        const knock = combat.state.opponent.knockbackOffset;
        physics.setOpponentPose({
          position: {
            x: enemyOutput.pose.position.x + knock.x,
            y: OPPONENT_CENTER_Y + knock.y,
            z: enemyOutput.pose.position.z + knock.z,
          },
        });

        const contacts = physics.step(dt);
        if (equipped && swingActive) {
          for (const contact of contacts) {
            const record = combat.applyContact(
              {
                kind: contact.kind,
                impactSpeed: contact.impactSpeed,
                point: contact.point,
                targetId: 'opponent',
                weaponId: equipped,
                normal: contact.normal,
              },
              gameState.state.timeMs
            );
            if (record) handleCombatRecord(record);
          }
        }

        const poseMap = new Map<string, { position: Vec3; rotation: Quat }>();
        for (const poseEntry of physics.getDroppedPoses()) {
          poseMap.set(poseEntry.id, {
            position: poseEntry.position,
            rotation: poseEntry.rotation,
          });
        }
        renderDroppedMeshes(poseMap);
      } else {
        renderDroppedMeshes(new Map());
      }

      // --- Enemy pivot, enemy attack contact + weapon clash ---
      const opponent = combat.state.opponent;
      const opponentWeapon = opponent.weapon;
      const enemyPose = enemyOutput.pose;
      const enemyKnock = opponent.knockbackOffset;
      const enemyPivot: Vec3 = {
        x: enemyPose.position.x + enemyKnock.x,
        y: enemyPose.position.y + enemyKnock.y,
        z: enemyPose.position.z + enemyKnock.z,
      };

      if (!enemyOutput.attacking) enemyAttackLatched = false;
      if (opponentWeapon && enemyOutput.attacking && !enemyAttackLatched) {
        const playerKnock = combat.state.player.knockbackOffset;
        const playerCenter: Vec3 = {
          x: PLAYER_FLOOR_POSITION.x + playerKnock.x,
          y: 1.15 + playerKnock.y,
          z: PLAYER_FLOOR_POSITION.z + playerKnock.z,
        };
        const overlap = detectSwordBodyOverlap(
          WEAPON_PRESETS[opponentWeapon],
          enemyPivot,
          enemyPose.quaternion,
          playerCenter,
          0.62,
          0.42
        );
        if (overlap) {
          const record = combat.applyContact(
            {
              kind: overlap.kind,
              attacker: 'opponent',
              weaponId: opponentWeapon,
              targetId: 'player',
              impactSpeed: 8,
              point: overlap.point,
              normal: { x: 0, y: 0.1, z: 1 },
            },
            gameState.state.timeMs
          );
          if (record) {
            enemyAttackLatched = true;
            handleCombatRecord(record);
          }
        }
      }

      if (equipped && swingActive && enemyOutput.attacking && opponentWeapon) {
        const playerBlade = swordCollidersFromPose(
          WEAPON_PRESETS[equipped],
          pose.pivot,
          pose.quaternion
        ).blade;
        const enemyBlade = swordCollidersFromPose(
          WEAPON_PRESETS[opponentWeapon],
          enemyPivot,
          enemyPose.quaternion
        ).blade;
        const closest = closestPointsOnSegments(
          playerBlade.a,
          playerBlade.b,
          enemyBlade.a,
          enemyBlade.b
        );
        if (closest.distance <= playerBlade.radius + enemyBlade.radius + 0.12) {
          const point: Vec3 = {
            x: (closest.c1.x + closest.c2.x) / 2,
            y: (closest.c1.y + closest.c2.y) / 2,
            z: (closest.c1.z + closest.c2.z) / 2,
          };
          const record = combat.applyClash(gameState.state.timeMs, point, equipped);
          if (record) handleCombatRecord(record);
        }
      }

      // --- Enemy sword 3D pose ---
      enemyWeaponGroup.position.set(enemyPivot.x, enemyPivot.y, enemyPivot.z);
      enemyWeaponGroup.quaternion.set(
        enemyPose.quaternion.x,
        enemyPose.quaternion.y,
        enemyPose.quaternion.z,
        enemyPose.quaternion.w
      );

      // --- Stage 5: blended warrior animations for player and rival ---
      const winner = combat.state.winner;
      const playerState = combat.state.player;
      const opponentState = combat.state.opponent;
      let nextPlayerAnim: AnimationState = 'idle';
      if (winner === 'player') nextPlayerAnim = 'victory';
      else if (winner === 'opponent') nextPlayerAnim = 'defeat';
      else if (playerState.staggeredMs > 0 || playerState.reaction === 'staggered') nextPlayerAnim = 'staggered';
      else if (playerState.reaction === 'parried' || playerState.reaction === 'clash') nextPlayerAnim = 'parried';
      else if (playerState.reaction === 'blocked' || playerGuarding) nextPlayerAnim = 'guard';
      else if (playerState.hitFlash > 0.05 || playerState.reaction === 'light' || playerState.reaction === 'heavy') nextPlayerAnim = 'hit';
      else if (swingActive || slashGesture) nextPlayerAnim = swingElapsed < 0.1 ? 'windup' : 'attack';

      let nextOpponentAnim: AnimationState = 'idle';
      if (winner === 'player') nextOpponentAnim = 'defeat';
      else if (winner === 'opponent') nextOpponentAnim = 'victory';
      else if (opponentState.staggeredMs > 0 || enemyOutput.state === 'staggered' || opponentState.reaction === 'staggered') nextOpponentAnim = 'staggered';
      else if (opponentState.reaction === 'parried' || opponentState.reaction === 'clash') nextOpponentAnim = 'parried';
      else if (enemyOutput.state === 'guard' || enemyOutput.state === 'parry_attempt' || opponentState.guarding) nextOpponentAnim = 'guard';
      else if (opponentState.hitFlash > 0.05 || opponentState.reaction === 'light' || opponentState.reaction === 'heavy') nextOpponentAnim = 'hit';
      else if (enemyOutput.state === 'windup' || enemyOutput.state === 'counter') nextOpponentAnim = 'windup';
      else if (enemyOutput.state === 'attack') nextOpponentAnim = 'attack';
      else if (enemyOutput.state === 'approach') nextOpponentAnim = 'approach';

      playerAnim.setState(nextPlayerAnim);
      const playerPose = playerAnim.update(dt);
      const playerKnock = combat.state.player.knockbackOffset;
      applyWarriorPose(
        playerRig,
        playerPose,
        {
          x: PLAYER_FLOOR_POSITION.x + playerKnock.x * 0.4,
          y: 0,
          z: PLAYER_FLOOR_POSITION.z + playerKnock.z * 0.4,
        },
        Math.PI
      );
      if (equipped) {
        aimVec.set(pose.pivot.x, pose.pivot.y, pose.pivot.z);
        playerRig.aimAt(aimVec);
      }

      opponentAnim.setState(nextOpponentAnim);
      const opponentPose = opponentAnim.update(dt);
      applyWarriorPose(
        opponentRig,
        opponentPose,
        {
          x: enemyPivot.x,
          y: OPPONENT_BASE.y + opponent.knockbackOffset.y * 0.4,
          z: enemyPivot.z,
        },
        0
      );

      // --- Opponent hit flash + ground ring ---
      const flash = opponent.hitFlash;
      const parryFlash = opponent.parryFlash;
      const enemyGuarding = enemyOutput.guarding;
      opponentRig.materials.armor.emissiveIntensity = 0.12 + flash * 1.8 + parryFlash * 1.2;
      opponentRig.materials.visor.emissiveIntensity = 1.35 + flash * 2.2 + parryFlash * 1.8;
      opponentRig.materials.shield.emissiveIntensity = 0.5 + (enemyGuarding ? 0.6 : 0) + parryFlash * 1.4;
      opponentRingMat.opacity = 0.4 + flash * 0.55 + parryFlash * 0.4;
      opponentRing.position.set(enemyPivot.x, 0.014, enemyPivot.z);

      // --- Parry / clash spark flash ---
      const sparkRemaining = sparkUntil - now;
      if (sparkRemaining > 0) {
        const strength = clamp(sparkRemaining / 280, 0, 1);
        sparkMat.opacity = strength;
        spark.scale.setScalar(0.6 + (1 - strength) * 2.4);
        sparkLight.intensity = strength * 9;
        spark.visible = true;
      } else {
        sparkMat.opacity = 0;
        sparkLight.intensity = 0;
        spark.visible = false;
      }

      // Animate arena torches, dust haze and drifting motes.
      worldElapsed += dt;
      arena.update(worldElapsed, dt);
      arena.accentRingMat.opacity = 0.45 + Math.sin(worldElapsed * 2) * 0.1;

      // One-shot outcome fanfare when a winner is decided.
      if (winner && announcedWinner !== winner) {
        announcedWinner = winner;
        audio.playOutcome(winner === 'player');
      }

      renderer.render(scene, camera);

      if (now - lastHudTime >= 95) {
        lastHudTime = now;
        setHud({
          direction: pose.direction,
          eulerDeg: pose.eulerDeg,
          quaternion: pose.quaternion,
          angularSpeed: pose.angularSpeed,
          gesture: pose.gesture,
          source: pose.source,
        });
        refreshCombatHud();

        const projected: FloatingHit[] = [];
        for (let i = activeFloaters.length - 1; i >= 0; i--) {
          const f = activeFloaters[i];
          if (!f) continue;
          if (now - f.createdAt > FLOATER_LIFETIME_MS) {
            activeFloaters.splice(i, 1);
            continue;
          }
          const v = f.world.clone().project(camera);
          projected.push({
            id: f.id,
            text: f.text,
            sub: f.sub,
            kind: f.kind,
            x: (v.x * 0.5 + 0.5) * 100,
            y: (-v.y * 0.5 + 0.5) * 100,
          });
        }
        setFloaters(projected);
      }
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      combatApiRef.current = null;
      audio.dispose();
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);

      if (physics) {
        physics.dispose();
        physics = null;
      }
      for (const entry of droppedMeshes.values()) {
        scene.remove(entry.group);
        disposeGroupGeometry(entry.group);
      }
      droppedMeshes.clear();

      const disposedGeometries = new Set<THREE.BufferGeometry>();
      const disposedMaterials = new Set<THREE.Material>();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !disposedGeometries.has(mesh.geometry)) {
          disposedGeometries.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const material = mesh.material;
        if (Array.isArray(material)) {
          for (const mat of material) {
            if (!disposedMaterials.has(mat)) {
              disposedMaterials.add(mat);
              mat.dispose();
            }
          }
        } else if (material && !disposedMaterials.has(material)) {
          disposedMaterials.add(material);
          material.dispose();
        }
      });

      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
      renderer.dispose();
    };
  }, []);

  const equippedLabel = combatHud.equippedWeapon
    ? WEAPON_PRESETS[combatHud.equippedWeapon].label
    : 'UNARMED';

  const statusLabel =
    physicsStatus === 'ready'
      ? 'RAPIER READY'
      : physicsStatus === 'error'
        ? 'PHYSICS ERROR'
        : 'LOADING PHYSICS';

  return (
    <div className="sword-duel-wrap" ref={wrapRef}>
      <div className="sword-duel-canvas-host" ref={canvasHostRef} />
      {webglError && (
        <div className="sword-duel-webgl-error" role="alert">
          WebGL is not available in this browser. Telemetry and fallback controls are still shown.
        </div>
      )}

      {floaters.map((f) => (
        <div
          key={f.id}
          className={`sword-duel-floater ${f.kind}`}
          style={{ left: `${f.x}%`, top: `${f.y}%` }}
        >
          <strong>{f.text}</strong>
          <span>{f.sub}</span>
        </div>
      ))}

      {combatHud.calloutText && (
        <div
          className={`sword-duel-callout ${combatHud.calloutKind ?? ''}`}
          data-testid="sword-combat-callout"
        >
          {combatHud.calloutText}
        </div>
      )}

      {!tutorialSkipped && tutorialStep < TUTORIAL_STEPS.length && (
        <div className="sword-duel-tutorial" data-testid="sword-tutorial">
          <div className="sword-duel-tutorial-head">
            <span className="sword-duel-tutorial-title">COMBAT TUTORIAL</span>
            <button
              type="button"
              className="sword-duel-tutorial-skip"
              onClick={() => setTutorialSkipped(true)}
              data-testid="sword-tutorial-skip"
            >
              SKIP TUTORIAL
            </button>
          </div>
          <ol className="sword-duel-tutorial-steps">
            {TUTORIAL_STEPS.map((step, index) => (
              <li
                key={step.title}
                className={`sword-duel-tutorial-step ${
                  index < tutorialStep ? 'done' : index === tutorialStep ? 'active' : ''
                }`}
              >
                <span className="sword-duel-tutorial-mark">{index < tutorialStep ? '✓' : index + 1}</span>
                <span>{step.title.replace(/^\d+\)\s*/, '')}</span>
              </li>
            ))}
          </ol>
          <div className="sword-duel-tutorial-hint">
            {TUTORIAL_STEPS[tutorialStep]?.hint ?? ''}
          </div>
        </div>
      )}

      {combatHud.winner && (
        <div
          className={`sword-duel-outcome ${combatHud.winner}`}
          data-testid="sword-duel-winner"
          role="dialog"
          aria-label="Duel outcome"
        >
          <div className="sword-duel-outcome-kicker">DUEL COMPLETE</div>
          <div className="sword-duel-outcome-title">
            {combatHud.winner === 'player' ? 'PLAYER VICTORY' : 'RIVAL VICTORY'}
          </div>
          <div className="sword-duel-outcome-stats">
            <div className="sword-duel-outcome-stat">
              <span>HITS LANDED</span>
              <strong data-testid="sword-stat-hits">{combatHud.hitsLanded}</strong>
            </div>
            <div className="sword-duel-outcome-stat">
              <span>PARRIES</span>
              <strong data-testid="sword-stat-parries">{combatHud.parries}</strong>
            </div>
            <div className="sword-duel-outcome-stat">
              <span>CLASHES</span>
              <strong data-testid="sword-stat-clashes">{combatHud.clashes}</strong>
            </div>
            <div className="sword-duel-outcome-stat">
              <span>PEAK IMPACT</span>
              <strong data-testid="sword-stat-impact">
                {combatHud.peakImpactSpeed.toFixed(1)} m/s
              </strong>
            </div>
          </div>
          <button
            type="button"
            className="sword-duel-outcome-rematch"
            onClick={() => combatApiRef.current?.rematch()}
            data-testid="sword-rematch-btn"
          >
            REMATCH
          </button>
          <div className="sword-duel-outcome-ai">
            <span className="sword-duel-ai-label">AI PERSONALITY</span>
            {AI_PERSONALITIES.map((p) => (
              <button
                key={p}
                type="button"
                className={`sword-duel-ai-btn ${aiPersonality === p ? 'active' : ''}`}
                onClick={() => selectAiPersonality(p)}
                data-testid={`sword-outcome-ai-${p}`}
              >
                {p.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sword-duel-hud" data-testid="sword-duel-hud">
        <div className="sword-duel-hud-head">
          <span className="sword-duel-hud-title">VIRTUAL SWORD // MOTION ARENA</span>
          <span className={`sword-duel-source ${hud.source}`}>
            {hud.source === 'motion' ? 'PHONE MOTION' : 'KEYBOARD + MOUSE'}
          </span>
          <span className="sword-duel-physics ready" data-testid="sword-ai-state">
            AI: {combatHud.aiState.toUpperCase()}
          </span>
          <span className={`sword-duel-physics ${physicsStatus}`}>{statusLabel}</span>
          <button
            type="button"
            className="sword-duel-toggle"
            onClick={() => setForceFallback((prev) => !prev)}
          >
            {forceFallback ? 'USE PHONE' : 'USE KB/MOUSE'}
          </button>
          <button
            type="button"
            className="sword-duel-toggle sword-duel-mute"
            onClick={() => setAudioMuted(combatApiRef.current?.toggleMute() ?? false)}
            data-testid="sword-mute-btn"
          >
            {audioMuted ? 'UNMUTE' : 'MUTE'}
          </button>
          <button
            type="button"
            className="sword-duel-toggle sword-duel-replay"
            onClick={() => {
              setTutorialStep(0);
              setTutorialSkipped(false);
            }}
            data-testid="sword-replay-tutorial"
          >
            REPLAY TUTORIAL
          </button>
        </div>

        {players.length > 0 && (
          <div className="sword-duel-players">
            {players.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`sword-duel-player-chip ${p.id === activePlayerId ? 'active' : ''}`}
                style={{ '--chip-color': p.colorHex } as CSSProperties}
                onClick={() => setActivePlayerId(p.id)}
              >
                <span className="sword-duel-player-dot" style={{ backgroundColor: p.colorHex }} />
                {p.name}
              </button>
            ))}
          </div>
        )}

        <div className="sword-duel-ai" data-testid="sword-ai-selector">
          <span className="sword-duel-ai-label">AI PERSONALITY</span>
          {AI_PERSONALITIES.map((p) => (
            <button
              key={p}
              type="button"
              className={`sword-duel-ai-btn ${aiPersonality === p ? 'active' : ''}`}
              onClick={() => selectAiPersonality(p)}
            >
              {p.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="sword-duel-bars" data-testid="sword-duel-bars">
          <div className="sword-duel-bar-row">
            <span className="sword-duel-bar-label">PLAYER HP</span>
            <div className="sword-duel-bar-track">
              <div
                className="sword-duel-bar-fill hp player"
                style={{ width: `${clamp(combatHud.playerHp, 0, 100)}%` }}
              />
            </div>
            <span className="sword-duel-bar-value">{Math.round(combatHud.playerHp)}</span>
          </div>
          <div className="sword-duel-bar-row">
            <span className="sword-duel-bar-label">STAMINA</span>
            <div className="sword-duel-bar-track">
              <div
                className="sword-duel-bar-fill stamina"
                style={{ width: `${clamp(combatHud.playerStamina, 0, 100)}%` }}
              />
            </div>
            <span className="sword-duel-bar-value">{Math.round(combatHud.playerStamina)}</span>
          </div>
          <div className="sword-duel-bar-row">
            <span className="sword-duel-bar-label">RIVAL HP</span>
            <div className="sword-duel-bar-track">
              <div
                className="sword-duel-bar-fill hp opponent"
                style={{ width: `${clamp(combatHud.opponentHp, 0, 100)}%` }}
              />
            </div>
            <span className="sword-duel-bar-value">{Math.round(combatHud.opponentHp)}</span>
          </div>
          <div className="sword-duel-bar-row">
            <span className="sword-duel-bar-label">RIVAL STM</span>
            <div className="sword-duel-bar-track">
              <div
                className="sword-duel-bar-fill stamina rival"
                style={{ width: `${clamp(combatHud.opponentStamina, 0, 100)}%` }}
              />
            </div>
            <span className="sword-duel-bar-value">{Math.round(combatHud.opponentStamina)}</span>
          </div>
          <div className="sword-duel-bar-row">
            <span className="sword-duel-bar-label">RIVAL PST</span>
            <div className="sword-duel-bar-track">
              <div
                className="sword-duel-bar-fill posture rival"
                style={{ width: `${clamp(combatHud.opponentPosture, 0, 100)}%` }}
              />
            </div>
            <span className="sword-duel-bar-value">{Math.round(combatHud.opponentPosture)}</span>
          </div>
        </div>

        <div className="sword-duel-weapons">
          <span className="sword-duel-weapon-name" data-testid="sword-equipped-weapon">
            {equippedLabel}
          </span>
          <span className="sword-duel-floor-count">FLOOR: {combatHud.floorWeaponCount}</span>
          <button type="button" className="sword-duel-toggle" onClick={() => combatApiRef.current?.interact()}>
            {combatHud.equippedWeapon ? 'DROP (E)' : 'PICKUP (E)'}
          </button>
          <button type="button" className="sword-duel-toggle" onClick={() => combatApiRef.current?.switchWeapon()}>
            SWITCH (Q)
          </button>
        </div>

        <div className={`sword-duel-impact ${combatHud.opponentReaction ?? 'idle'}`} data-testid="sword-impact-readout">
          {combatHud.lastCollider && combatHud.lastDamage > 0 ? (
            <>
              <strong>
                {combatHud.lastCollider.toUpperCase()} HIT • {combatHud.lastDamage.toFixed(1)} DMG
              </strong>
              <span>
                IMPACT {combatHud.lastImpactSpeed.toFixed(1)} m/s •{' '}
                {combatHud.lastReaction?.toUpperCase() ?? 'LIGHT'} REACTION
              </span>
            </>
          ) : (
            <span>NO HITS YET — SWING AT THE RIVAL</span>
          )}
        </div>

        <div className="sword-duel-hud-grid">
          <div className="sword-duel-stat">
            <span>DIRECTION VECTOR</span>
            <strong data-testid="sword-direction">{fmtVec(hud.direction)}</strong>
          </div>
          <div className="sword-duel-stat">
            <span>EULER ROTATION (DEG)</span>
            <strong data-testid="sword-euler">{fmtDeg(hud.eulerDeg)}</strong>
          </div>
          <div className="sword-duel-stat">
            <span>QUATERNION</span>
            <strong data-testid="sword-quaternion">{fmtQuat(hud.quaternion)}</strong>
          </div>
          <div className="sword-duel-stat">
            <span>ANGULAR SPEED</span>
            <strong data-testid="sword-angular-speed">{hud.angularSpeed.toFixed(2)} rad/s</strong>
          </div>
          <div className="sword-duel-stat">
            <span>ACTIVE GESTURE</span>
            <strong
              className={`sword-duel-gesture ${hud.gesture !== 'none' ? 'active' : ''}`}
              data-testid="sword-gesture"
            >
              {GESTURE_LABELS[hud.gesture]}
            </strong>
          </div>
        </div>

        <div className="sword-duel-hud-help">
          Mouse aim • WASD/Arrows move hand • Space/Click slash • Shift/Right-click guard • E drop/pickup • Q
          switch weapon
        </div>
      </div>
    </div>
  );
}
