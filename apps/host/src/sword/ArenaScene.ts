/**
 * Stage 5 atmospheric stone colosseum / dueling courtyard for Sword Duel.
 *
 * Procedural textures (no network assets), stone pillars, braziers with
 * flickering warm light, a perimeter wall + archway, moonlight, ground dust
 * and drifting motes. `update` animates the flames and dust.
 */

import * as THREE from 'three';

export interface ArenaHandle {
  update: (elapsedSeconds: number, dtSeconds: number) => void;
  accentRingMat: THREE.MeshBasicMaterial;
}

interface Torch {
  light: THREE.PointLight;
  flame: THREE.Mesh;
  glow: THREE.Mesh;
  baseIntensity: number;
  phase: number;
}

function createStoneTexture(size = 512): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const cx = size / 2;
    const cy = size / 2;
    const gradient = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.52);
    gradient.addColorStop(0, '#4a4a52');
    gradient.addColorStop(0.55, '#33343d');
    gradient.addColorStop(1, '#1d2029');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    // Deterministic speckle noise.
    let seed = 0x51a7e5;
    for (let i = 0; i < 2600; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const x = (seed / 0xffffffff) * size;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const y = (seed / 0xffffffff) * size;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const shade = 45 + ((seed >>> 24) % 55);
      ctx.fillStyle = `rgba(${shade},${shade},${shade + 8},0.35)`;
      ctx.fillRect(x, y, 2, 2);
    }

    // Concentric dueling rings.
    for (let r = 0.09; r < 0.5; r += 0.085) {
      ctx.beginPath();
      ctx.arc(cx, cy, size * r, 0, Math.PI * 2);
      ctx.strokeStyle = r > 0.2 && r < 0.24 ? 'rgba(226,196,120,0.32)' : 'rgba(8,10,16,0.62)';
      ctx.lineWidth = r > 0.2 && r < 0.24 ? 5 : 3;
      ctx.stroke();
    }

    // Radial slab joints.
    const spokes = 16;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * size * 0.09, cy + Math.sin(a) * size * 0.09);
      ctx.lineTo(cx + Math.cos(a) * size * 0.5, cy + Math.sin(a) * size * 0.5);
      ctx.strokeStyle = 'rgba(8,10,16,0.5)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Ring spacer joints.
    for (let ring = 0; ring < 5; ring++) {
      const r = size * (0.13 + ring * 0.085);
      const count = 8 + ring * 4;
      for (let i = 0; i < count; i++) {
        const a = ((i + (ring % 2) * 0.5) / count) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(8,10,16,0.55)';
        ctx.fill();
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  } catch {
    return null;
  }
}

function createWallTexture(size = 256): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#232b3d';
    ctx.fillRect(0, 0, size, size);
    const rows = 8;
    const brickH = size / rows;
    for (let row = 0; row < rows; row++) {
      const offset = (row % 2) * (size / 8);
      for (let col = -1; col < 5; col++) {
        const x = col * (size / 4) + offset;
        const y = row * brickH;
        const shade = 30 + ((row * 7 + col * 13 + 40) % 16);
        ctx.fillStyle = `rgb(${shade + 4},${shade + 10},${shade + 22})`;
        ctx.fillRect(x + 2, y + 2, size / 4 - 4, brickH - 4);
        ctx.strokeStyle = 'rgba(6,9,16,0.6)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 2, y + 2, size / 4 - 4, brickH - 4);
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(10, 2);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  } catch {
    return null;
  }
}

function createMoonTexture(size = 128): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(230,240,255,0.95)');
    g.addColorStop(0.35, 'rgba(190,210,245,0.55)');
    g.addColorStop(1, 'rgba(150,180,235,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  } catch {
    return null;
  }
}

export function createArena(scene: THREE.Scene): ArenaHandle {
  scene.background = new THREE.Color('#070c16');
  scene.fog = new THREE.Fog('#0a1120', 11, 30);

  const stoneTex = createStoneTexture();
  const wallTex = createWallTexture();

  // --- Ambient + moonlight ---
  const hemi = new THREE.HemisphereLight('#b9d2ff', '#1a1410', 0.85);
  scene.add(hemi);

  const moon = new THREE.DirectionalLight('#c7dcff', 2.1);
  moon.position.set(-5.5, 9.5, 5.5);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  moon.shadow.camera.near = 1;
  moon.shadow.camera.far = 30;
  moon.shadow.camera.left = -8;
  moon.shadow.camera.right = 8;
  moon.shadow.camera.top = 9;
  moon.shadow.camera.bottom = -4;
  scene.add(moon);

  // Subtle cool rim/fill from behind the rival so silhouettes read.
  const rim = new THREE.DirectionalLight('#5f8cff', 0.75);
  rim.position.set(4, 4, -8);
  scene.add(rim);

  // Moon disc + halo sprite.
  const moonGeo = new THREE.SphereGeometry(1.05, 20, 16);
  const moonMat = new THREE.MeshBasicMaterial({ color: '#dbe8ff', fog: false });
  const moonDisc = new THREE.Mesh(moonGeo, moonMat);
  moonDisc.position.set(-6.5, 11.5, -22);
  scene.add(moonDisc);
  const moonTex = createMoonTexture();
  if (moonTex) {
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: moonTex, transparent: true, depthWrite: false, fog: false, opacity: 0.75 })
    );
    halo.position.copy(moonDisc.position);
    halo.scale.setScalar(7.5);
    scene.add(halo);
  }

  // --- Floor disc with concentric stone rings ---
  const floorMat = new THREE.MeshStandardMaterial({
    color: '#9aa1ad',
    roughness: 0.92,
    metalness: 0.05,
    map: stoneTex ?? undefined,
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(10.5, 64), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  scene.add(floor);

  // Raised central dueling dais.
  const daisMat = new THREE.MeshStandardMaterial({
    color: '#5a5f6b',
    roughness: 0.85,
    metalness: 0.12,
    map: stoneTex ?? undefined,
  });
  const dais = new THREE.Mesh(new THREE.CylinderGeometry(3.9, 4.05, 0.12, 64), daisMat);
  dais.position.y = -0.06;
  dais.receiveShadow = true;
  scene.add(dais);

  const accentRingMat = new THREE.MeshBasicMaterial({
    color: '#22d3ee',
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
  });
  const accentRing = new THREE.Mesh(new THREE.RingGeometry(3.4, 3.48, 64), accentRingMat);
  accentRing.rotation.x = -Math.PI / 2;
  accentRing.position.y = 0.012;
  scene.add(accentRing);

  // --- Perimeter wall ---
  const wallMat = new THREE.MeshStandardMaterial({
    color: '#7d879c',
    roughness: 0.95,
    metalness: 0.05,
    map: wallTex ?? undefined,
    side: THREE.BackSide,
  });
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(10.4, 10.4, 4.6, 40, 1, true), wallMat);
  wall.position.y = 2.3;
  wall.receiveShadow = true;
  scene.add(wall);

  // Wall top walkway ring.
  const ledgeMat = new THREE.MeshStandardMaterial({ color: '#2c3345', roughness: 0.9, metalness: 0.08 });
  const ledge = new THREE.Mesh(new THREE.TorusGeometry(10.35, 0.22, 8, 48), ledgeMat);
  ledge.rotation.x = Math.PI / 2;
  ledge.position.y = 4.55;
  scene.add(ledge);

  // --- Pillars ---
  const pillarMat = new THREE.MeshStandardMaterial({
    color: '#4c5364',
    roughness: 0.88,
    metalness: 0.08,
  });
  const pillarTrimMat = new THREE.MeshStandardMaterial({
    color: '#343a4a',
    roughness: 0.9,
    metalness: 0.1,
  });

  const pillarAngles = [0.55, 1.25, 1.95, 2.65, 3.65, 4.6, 5.35, 6.05];
  for (const angle of pillarAngles) {
    const radius = 7.6;
    const x = Math.sin(angle) * radius;
    const z = Math.cos(angle) * radius;
    const pillar = new THREE.Group();
    pillar.position.set(x, 0, z);
    pillar.rotation.y = angle;

    const base = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.45, 1.25), pillarTrimMat);
    base.position.y = 0.22;
    base.receiveShadow = true;
    pillar.add(base);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.5, 4.3, 12), pillarMat);
    shaft.position.y = 2.6;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    pillar.add(shaft);

    for (let i = 0; i < 4; i++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.055, 6, 14), pillarTrimMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 1.0 + i * 0.95;
      pillar.add(band);
    }

    const capital = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.42, 1.3), pillarTrimMat);
    capital.position.y = 4.95;
    capital.castShadow = true;
    pillar.add(capital);
    scene.add(pillar);
  }

  // --- Archway behind the rival ---
  const arch = new THREE.Group();
  arch.position.set(0, 0, -7.2);
  for (const side of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.85, 4.1, 0.85), pillarMat);
    col.position.set(side * 1.75, 2.05, 0);
    col.castShadow = true;
    arch.add(col);
    const colBase = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.4, 1.15), pillarTrimMat);
    colBase.position.set(side * 1.75, 0.2, 0);
    arch.add(colBase);
    const colCap = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.34, 1.1), pillarTrimMat);
    colCap.position.set(side * 1.75, 4.2, 0);
    arch.add(colCap);
  }
  const archRing = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.36, 10, 26, Math.PI), pillarMat);
  archRing.position.set(0, 4.3, 0);
  archRing.castShadow = true;
  arch.add(archRing);
  const keystone = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 0.9), pillarTrimMat);
  keystone.position.set(0, 6.25, 0);
  arch.add(keystone);
  scene.add(arch);

  // --- Braziers / torches ---
  const torches: Torch[] = [];
  const brazierPositions: Array<[number, number]> = [
    [-4.7, -2.9],
    [4.7, -2.9],
    [-5.1, 1.7],
    [5.1, 1.7],
  ];
  const metalMat = new THREE.MeshStandardMaterial({ color: '#1f232e', metalness: 0.8, roughness: 0.45 });
  const flameMat = new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.95 });
  const flameCoreMat = new THREE.MeshBasicMaterial({ color: '#fff1c2', transparent: true, opacity: 0.95 });
  const glowMat = new THREE.MeshBasicMaterial({
    color: '#ff9a3c',
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  brazierPositions.forEach(([x, z], index) => {
    const stand = new THREE.Group();
    stand.position.set(x, 0, z);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 1.55, 10), metalMat);
    post.position.y = 0.78;
    post.castShadow = true;
    stand.add(post);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.14, 12), metalMat);
    foot.position.y = 0.07;
    stand.add(foot);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.22, 0.3, 14), metalMat);
    bowl.position.y = 1.62;
    bowl.castShadow = true;
    stand.add(bowl);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.62, 8), flameMat);
    flame.position.y = 2.06;
    stand.add(flame);
    const flameCore = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.38, 7), flameCoreMat);
    flameCore.position.y = 1.98;
    stand.add(flameCore);

    const light = new THREE.PointLight('#ff9a4a', 16, 10, 2);
    light.position.set(0, 2.25, 0);
    stand.add(light);

    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 10), glowMat);
    glow.position.y = 2.1;
    stand.add(glow);

    scene.add(stand);
    torches.push({ light, flame, glow, baseIntensity: 16, phase: index * 1.7 + 0.4 });
  });

  // --- Ground dust haze planes ---
  const haze = new THREE.Group();
  const hazeMat = new THREE.MeshBasicMaterial({
    color: '#8f7f66',
    transparent: true,
    opacity: 0.075,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 3; i++) {
    const plane = new THREE.Mesh(new THREE.CircleGeometry(3.6 + i * 0.9, 28), hazeMat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = 0.06 + i * 0.12;
    plane.userData.spin = (i % 2 === 0 ? 1 : -1) * (0.04 + i * 0.02);
    haze.add(plane);
  }
  scene.add(haze);

  // --- Drifting dust motes ---
  const moteCount = 150;
  const motePositions = new Float32Array(moteCount * 3);
  const motePhase = new Float32Array(moteCount);
  let moteSeed = 0x9e3779b9;
  const rand = () => {
    moteSeed = (moteSeed * 1664525 + 1013904223) >>> 0;
    return moteSeed / 0xffffffff;
  };
  for (let i = 0; i < moteCount; i++) {
    const angle = rand() * Math.PI * 2;
    const radius = 1.2 + rand() * 6.2;
    motePositions[i * 3] = Math.cos(angle) * radius;
    motePositions[i * 3 + 1] = 0.3 + rand() * 3.6;
    motePositions[i * 3 + 2] = Math.sin(angle) * radius;
    motePhase[i] = rand() * Math.PI * 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = new THREE.PointsMaterial({
    color: '#e8d7b5',
    size: 0.045,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  scene.add(motes);

  const update = (elapsedSeconds: number, dtSeconds: number) => {
    const t = elapsedSeconds;
    for (const torch of torches) {
      const flicker =
        0.82 +
        0.1 * Math.sin(t * 11 + torch.phase) +
        0.06 * Math.sin(t * 23.5 + torch.phase * 2.3) +
        0.04 * Math.sin(t * 3.1 + torch.phase * 0.7);
      torch.light.intensity = torch.baseIntensity * flicker;
      const stretch = 0.86 + flicker * 0.28;
      torch.flame.scale.set(0.9 + (flicker - 0.8) * 0.8, stretch, 0.9 + (flicker - 0.8) * 0.8);
      torch.flame.rotation.y = t * 2.2 + torch.phase;
      torch.glow.scale.setScalar(0.9 + flicker * 0.3);
    }

    for (const child of haze.children) {
      const spin = (child.userData.spin as number) ?? 0;
      child.rotation.z += spin * dtSeconds;
    }

    const pos = moteGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < moteCount; i++) {
      const phase = motePhase[i] ?? 0;
      const baseX = motePositions[i * 3] ?? 0;
      const baseY = motePositions[i * 3 + 1] ?? 0;
      const baseZ = motePositions[i * 3 + 2] ?? 0;
      pos.setXYZ(
        i,
        baseX + Math.sin(t * 0.35 + phase) * 0.28,
        baseY + Math.sin(t * 0.22 + phase * 1.7) * 0.22,
        baseZ + Math.cos(t * 0.31 + phase) * 0.28
      );
    }
    pos.needsUpdate = true;
    moteMat.opacity = 0.42 + Math.sin(t * 0.6) * 0.1;
  };

  return { update, accentRingMat };
}
