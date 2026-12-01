import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  PLAYER_RADIUS,
  type ArenaObstacle,
  type GameId,
  type GameSnapshot,
  type PlayerPublicState,
} from '../../../../shared/types/index.js';
import { getSpawnPoint } from '../../../../shared/game/spawns.js';

interface PlayerVisual {
  container: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Arc;
  shieldRing: Phaser.GameObjects.Arc;
  body: Phaser.GameObjects.Arc;
  barrel: Phaser.GameObjects.Rectangle;
  visor: Phaser.GameObjects.Triangle;
  nameBg: Phaser.GameObjects.Rectangle;
  nameAccent: Phaser.GameObjects.Rectangle;
  nameText: Phaser.GameObjects.Text;
  hpBg: Phaser.GameObjects.Rectangle;
  hpFill: Phaser.GameObjects.Rectangle;
  offlineBadge: Phaser.GameObjects.Text;
  respawnBadge: Phaser.GameObjects.Text;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  angle: number;
  connected: boolean;
  alive: boolean;
  lastHp: number;
  trailTimer: number;
  colorNum: number;
}

interface ProjectileVisual {
  container: Phaser.GameObjects.Container;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
}

function hexToColorNumber(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

export class ArenaScene extends Phaser.Scene {
  private readonly visuals = new Map<string, PlayerVisual>();
  private readonly projectileVisuals = new Map<string, ProjectileVisual>();
  private readonly doodleProps: Phaser.GameObjects.GameObject[] = [];
  private spawnPadsGraphics: Phaser.GameObjects.Graphics | null = null;
  private obstaclesGraphics: Phaser.GameObjects.Graphics | null = null;
  private ringGraphics: Phaser.GameObjects.Graphics | null = null;
  private arenaStampText: Phaser.GameObjects.Text | null = null;
  private drawnMaxPlayers: number | null = null;
  private drawnObstaclesGameId: GameId | null = null;
  private drawnRingInset = -1;
  private latestSnapshot: GameSnapshot | null = null;
  private lastSnapshotTime = 0;
  private sceneCreated = false;
  private boilElapsed = 0;

  constructor() {
    super('ArenaScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    this.cameras.main.setZoom(1);

    this.drawArenaBackdrop();
    this.sceneCreated = true;

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.visuals.clear();
      this.projectileVisuals.clear();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.sceneCreated = false;
      this.visuals.clear();
      this.projectileVisuals.clear();
    });

    if (this.latestSnapshot) {
      this.applySnapshot(this.latestSnapshot);
    }
  }

  private drawArenaBackdrop(): void {
    const g = this.add.graphics();
    const innerW = ARENA_WIDTH - ARENA_PADDING * 2;
    const innerH = ARENA_HEIGHT - ARENA_PADDING * 2;

    // Obsidian outer LCD bezel margin
    g.fillStyle(0x111215, 1);
    g.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Backlit dark retro display floor
    g.fillStyle(0x18191d, 1);
    g.fillRect(ARENA_PADDING, ARENA_PADDING, innerW, innerH);

    // Subtle precision technical grid
    g.lineStyle(1, 0xffffff, 0.055);
    const gridStep = 48;
    for (let x = ARENA_PADDING + gridStep; x < ARENA_WIDTH - ARENA_PADDING; x += gridStep) {
      g.lineBetween(x, ARENA_PADDING, x, ARENA_HEIGHT - ARENA_PADDING);
    }
    for (let y = ARENA_PADDING + gridStep; y < ARENA_HEIGHT - ARENA_PADDING; y += gridStep) {
      g.lineBetween(ARENA_PADDING, y, ARENA_WIDTH - ARENA_PADDING, y);
    }

    // PlayBit orange center court reticle
    const cx = ARENA_WIDTH / 2;
    const cy = ARENA_HEIGHT / 2;
    g.fillStyle(0xff6400, 0.07);
    g.fillRect(cx - 88, cy - 88, 176, 176);
    g.lineStyle(1.5, 0xff6400, 0.32);
    g.strokeRect(cx - 88, cy - 88, 176, 176);
    g.lineStyle(1.5, 0xffffff, 0.12);
    g.strokeCircle(cx, cy, 220);
    g.lineBetween(cx - 24, cy, cx + 24, cy);
    g.lineBetween(cx, cy - 24, cx, cy + 24);

    // Dynamic spawn pad markers & cover obstacles
    this.spawnPadsGraphics = this.add.graphics();
    this.redrawSpawnPads(16);

    this.obstaclesGraphics = this.add.graphics().setDepth(5);
    this.ringGraphics = this.add.graphics().setDepth(6);

    // Crisp orange LCD inner rim
    g.lineStyle(2, 0xff6400, 0.68);
    g.strokeRect(ARENA_PADDING, ARENA_PADDING, innerW, innerH);

    // Stamped corner LCD telemetry badge
    this.arenaStampText = this.add
      .text(ARENA_PADDING + 14, ARENA_PADDING + 10, 'PULSEBIT // 1200x720', {
        fontFamily: '"IBM Plex Mono", monospace',
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#FFFFFF',
        backgroundColor: '#FF6400',
        padding: { x: 8, y: 4 },
      })
      .setDepth(20);

    // Corner retro LCD hardware pixels (Orange + Volt Yellow + Acid Mint)
    const doodleCoords = [
      { x: ARENA_WIDTH - ARENA_PADDING - 28, y: ARENA_PADDING + 28, color: 0xff6400 },
      { x: ARENA_PADDING + 28, y: ARENA_HEIGHT - ARENA_PADDING - 28, color: 0xffe14d },
      { x: ARENA_WIDTH - ARENA_PADDING - 28, y: ARENA_HEIGHT - ARENA_PADDING - 28, color: 0x3ce582 },
    ];
    this.doodleProps.length = 0;
    for (const d of doodleCoords) {
      const pip = this.add.rectangle(d.x, d.y, 12, 12, d.color, 0.9);
      pip.setStrokeStyle(1.5, 0xffffff, 0.35);
      pip.setDepth(2);
      this.doodleProps.push(pip);
    }
  }

  private redrawSpawnPads(maxPlayers: number): void {
    if (!this.spawnPadsGraphics || this.drawnMaxPlayers === maxPlayers) return;
    this.drawnMaxPlayers = maxPlayers;
    const g = this.spawnPadsGraphics;
    g.clear();
    g.lineStyle(1.5, 0xff6400, 0.25);
    for (let slot = 0; slot < maxPlayers; slot++) {
      const sp = getSpawnPoint(slot, maxPlayers);
      g.strokeRect(
        sp.x - (PLAYER_RADIUS + 4),
        sp.y - (PLAYER_RADIUS + 4),
        (PLAYER_RADIUS + 4) * 2,
        (PLAYER_RADIUS + 4) * 2
      );
    }
  }

  private redrawObstacles(gameId: GameId, obstacles: ArenaObstacle[]): void {
    if (!this.obstaclesGraphics || this.drawnObstaclesGameId === gameId) return;
    this.drawnObstaclesGameId = gameId;
    const g = this.obstaclesGraphics;
    g.clear();

    for (const obs of obstacles) {
      // Soft offset shadow
      g.fillStyle(0x000000, 0.42);
      g.fillRect(obs.x + 5, obs.y + 5, obs.w, obs.h);

      // Matte hardware block body
      g.fillStyle(0x2a2c34, 1);
      g.fillRect(obs.x, obs.y, obs.w, obs.h);

      // Cream outer rim + orange ricochet bumper highlight
      g.lineStyle(2, 0xf2eae1, 0.85);
      g.strokeRect(obs.x, obs.y, obs.w, obs.h);

      g.fillStyle(0xff6400, 0.9);
      g.fillRect(obs.x + 3, obs.y + 3, Math.max(4, obs.w - 6), 4);
    }
  }

  private redrawRing(ringInset: number): void {
    if (!this.ringGraphics || this.drawnRingInset === ringInset) return;
    this.drawnRingInset = ringInset;
    const g = this.ringGraphics;
    g.clear();
    if (ringInset <= 0) return;

    const minX = ARENA_PADDING;
    const maxX = ARENA_WIDTH - ARENA_PADDING;
    const minY = ARENA_PADDING;
    const maxY = ARENA_HEIGHT - ARENA_PADDING;
    const safeX = minX + ringInset;
    const safeY = minY + ringInset;
    const safeW = Math.max(40, maxX - minX - ringInset * 2);
    const safeH = Math.max(40, maxY - minY - ringInset * 2);

    // Subtle danger zone wash around the perimeter
    g.fillStyle(0xff6400, 0.14);
    g.fillRect(minX, minY, maxX - minX, ringInset);
    g.fillRect(minX, safeY + safeH, maxX - minX, ringInset);
    g.fillRect(minX, safeY, ringInset, safeH);
    g.fillRect(safeX + safeW, safeY, ringInset, safeH);

    // Crisp orange safe-zone border
    g.lineStyle(2.5, 0xff6400, 0.92);
    g.strokeRect(safeX, safeY, safeW, safeH);
  }

  private spawnBurst(x: number, y: number, colorNum: number, count = 8): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 24 + Math.random() * 28;
      const spark = this.add.rectangle(x, y, 7, 7, colorNum, 1).setDepth(15);
      this.tweens.add({
        targets: spark,
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        alpha: 0,
        scale: 0.2,
        angle: 90,
        duration: 280,
        onComplete: () => spark.destroy(),
      });
    }
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    this.lastSnapshotTime = performance.now();
    if (!this.sceneCreated || !this.scene?.isActive()) return;
    this.redrawSpawnPads(snapshot.arena.maxPlayers);
    this.redrawObstacles(snapshot.gameId, snapshot.obstacles);
    this.redrawRing(snapshot.ringInset);
    if (this.arenaStampText && this.arenaStampText.text !== snapshot.arenaLabel) {
      this.arenaStampText.setText(snapshot.arenaLabel);
    }
    this.syncVisuals(snapshot);
    this.syncProjectiles(snapshot);
  }

  private syncVisuals(snapshot: GameSnapshot): void {
    const activeIds = new Set<string>();

    for (const player of snapshot.players) {
      activeIds.add(player.id);
      let visual = this.visuals.get(player.id);
      if (!visual) {
        visual = this.createPlayerVisual(player);
        this.visuals.set(player.id, visual);
      }

      if (visual.alive && !player.alive) {
        this.spawnBurst(visual.container.x, visual.container.y, visual.colorNum, 10);
      } else if (player.hp < visual.lastHp && player.alive) {
        this.spawnBurst(visual.container.x, visual.container.y, 0xffffff, 5);
      }

      visual.targetX = player.x;
      visual.targetY = player.y;
      visual.vx = player.vx;
      visual.vy = player.vy;
      visual.angle = player.angle;
      visual.connected = player.connected;
      visual.alive = player.alive;
      visual.lastHp = player.hp;

      const targetAlpha = !player.connected ? 0.35 : !player.alive ? 0.16 : 1;
      visual.container.setAlpha(targetAlpha);
      visual.shieldRing.setVisible(player.alive && player.invulnMs > 0);
      visual.offlineBadge.setVisible(!player.connected);
      visual.respawnBadge.setVisible(player.connected && !player.alive);
      if (!player.alive) {
        visual.respawnBadge.setText(`RESP ${(player.respawnMs / 1000).toFixed(1)}S`);
      }

      const labelText = `${player.name} [${player.score}]`;
      if (visual.nameText.text !== labelText) {
        visual.nameText.setText(labelText);
        const tagW = Math.max(58, visual.nameText.width + 14);
        visual.nameBg.setSize(tagW, 21);
        visual.nameAccent.setSize(tagW, 3);
        visual.hpBg.setSize(tagW, 4);
      }

      const hpRatio = player.maxHp > 0 ? Math.max(0, player.hp / player.maxHp) : 1;
      const barMaxW = visual.hpBg.width;
      visual.hpFill.setSize(Math.max(0, barMaxW * hpRatio), 4);
      visual.hpFill.setX(-barMaxW / 2 + (barMaxW * hpRatio) / 2);
      visual.hpFill.setFillStyle(hpRatio <= 0.35 ? 0xff6400 : 0x3ce582, 1);
    }

    for (const [playerId, visual] of this.visuals.entries()) {
      if (!activeIds.has(playerId)) {
        visual.container.destroy(true);
        this.visuals.delete(playerId);
      }
    }
  }

  private syncProjectiles(snapshot: GameSnapshot): void {
    const activeProjIds = new Set<string>();

    for (const proj of snapshot.projectiles) {
      activeProjIds.add(proj.id);
      let pv = this.projectileVisuals.get(proj.id);
      if (!pv) {
        const colorNum = hexToColorNumber(proj.colorHex);
        const container = this.add.container(proj.x, proj.y).setDepth(12);
        const halo = this.add.circle(0, 0, proj.radius + 4, colorNum, 0.32);
        const core = this.add.circle(0, 0, proj.radius, 0xffffff, 1);
        core.setStrokeStyle(2, colorNum, 1);
        container.add([halo, core]);
        pv = {
          container,
          targetX: proj.x,
          targetY: proj.y,
          vx: proj.vx,
          vy: proj.vy,
        };
        this.projectileVisuals.set(proj.id, pv);
      } else {
        pv.targetX = proj.x;
        pv.targetY = proj.y;
        pv.vx = proj.vx;
        pv.vy = proj.vy;
      }
    }

    for (const [projId, pv] of this.projectileVisuals.entries()) {
      if (!activeProjIds.has(projId)) {
        this.spawnBurst(pv.container.x, pv.container.y, 0xff6400, 4);
        pv.container.destroy(true);
        this.projectileVisuals.delete(projId);
      }
    }
  }

  private createPlayerVisual(player: PlayerPublicState): PlayerVisual {
    const colorNum = hexToColorNumber(player.colorHex);
    const container = this.add.container(player.x, player.y);

    const shadow = this.add.circle(0, 0, PLAYER_RADIUS + 5, colorNum, 0.22);
    const shieldRing = this.add.circle(0, 0, PLAYER_RADIUS + 7, 0xffe14d, 0.14);
    shieldRing.setStrokeStyle(2, 0xffe14d, 0.85);
    shieldRing.setVisible(player.invulnMs > 0);

    const barrel = this.add.rectangle(PLAYER_RADIUS - 2, 0, 14, 7, 0xf2eae1, 1);
    barrel.setStrokeStyle(1.5, 0x141518, 1);
    barrel.setOrigin(0, 0.5);
    barrel.setRotation(player.angle);

    const body = this.add.circle(0, 0, PLAYER_RADIUS, colorNum, 1);
    body.setStrokeStyle(2.5, 0xf2eae1, 0.95);

    const visor = this.add.triangle(
      0,
      0,
      PLAYER_RADIUS - 4,
      0,
      3,
      -7,
      3,
      7,
      0x141518,
      0.92
    );
    visor.setRotation(player.angle);

    const initialLabel = `${player.name} [${player.score}]`;
    const nameText = this.add.text(0, -(PLAYER_RADIUS + 22), initialLabel, {
      fontFamily: '"Plus Jakarta Sans", sans-serif',
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#FFFFFF',
    });
    nameText.setOrigin(0.5, 0.5);

    const tagW = Math.max(58, nameText.width + 14);
    const nameBg = this.add.rectangle(0, -(PLAYER_RADIUS + 22), tagW, 21, 0x111215, 0.92);
    const nameAccent = this.add.rectangle(0, -(PLAYER_RADIUS + 10.5), tagW, 3, colorNum, 1);
    const hpBg = this.add.rectangle(0, -(PLAYER_RADIUS + 7), tagW, 4, 0x111215, 0.9);
    const hpFill = this.add.rectangle(0, -(PLAYER_RADIUS + 7), tagW, 4, 0x3ce582, 1);

    const offlineBadge = this.add.text(0, PLAYER_RADIUS + 16, 'OFFLINE', {
      fontFamily: '"IBM Plex Mono", monospace',
      fontSize: '10px',
      fontStyle: 'bold',
      color: '#FFFFFF',
      backgroundColor: '#FF6400',
      padding: { x: 5, y: 2 },
    });
    offlineBadge.setOrigin(0.5, 0.5);
    offlineBadge.setVisible(!player.connected);

    const respawnBadge = this.add.text(0, PLAYER_RADIUS + 16, 'RESP', {
      fontFamily: '"IBM Plex Mono", monospace',
      fontSize: '10px',
      fontStyle: 'bold',
      color: '#141518',
      backgroundColor: '#FFE14D',
      padding: { x: 5, y: 2 },
    });
    respawnBadge.setOrigin(0.5, 0.5);
    respawnBadge.setVisible(false);

    container.add([
      shadow,
      shieldRing,
      barrel,
      body,
      visor,
      nameBg,
      nameAccent,
      hpBg,
      hpFill,
      nameText,
      offlineBadge,
      respawnBadge,
    ]);
    container.setDepth(10);

    return {
      container,
      shadow,
      shieldRing,
      body,
      barrel,
      visor,
      nameBg,
      nameAccent,
      nameText,
      hpBg,
      hpFill,
      offlineBadge,
      respawnBadge,
      targetX: player.x,
      targetY: player.y,
      vx: player.vx,
      vy: player.vy,
      angle: player.angle,
      connected: player.connected,
      alive: player.alive,
      lastHp: player.hp,
      trailTimer: 0,
      colorNum,
    };
  }

  override update(_time: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    const sinceSnap = Math.min(0.04, Math.max(0, (performance.now() - this.lastSnapshotTime) / 1000));
    const lerpAlpha = 1 - Math.exp(-32 * dt);

    this.boilElapsed += dt;
    this.doodleProps.forEach((prop, idx) => {
      if (prop instanceof Phaser.GameObjects.Rectangle) {
        prop.setRotation(this.boilElapsed * 0.8 + idx * 0.7);
        prop.setScale(1 + 0.08 * Math.sin(this.boilElapsed * 2.4 + idx * 0.9));
      }
    });

    for (const visual of this.visuals.values()) {
      const predX = visual.targetX + visual.vx * sinceSnap;
      const predY = visual.targetY + visual.vy * sinceSnap;

      visual.container.x = Phaser.Math.Linear(visual.container.x, predX, lerpAlpha);
      visual.container.y = Phaser.Math.Linear(visual.container.y, predY, lerpAlpha);
      visual.visor.setRotation(visual.angle);
      visual.barrel.setRotation(visual.angle);
      visual.barrel.setPosition(
        Math.cos(visual.angle) * (PLAYER_RADIUS - 4),
        Math.sin(visual.angle) * (PLAYER_RADIUS - 4)
      );

      if (visual.shieldRing.visible) {
        visual.shieldRing.setScale(1 + 0.08 * Math.sin(this.boilElapsed * 14));
      }

      const speed = Math.hypot(visual.vx, visual.vy);
      if (speed > 20 && visual.connected && visual.alive) {
        visual.trailTimer += deltaMs;
        if (visual.trailTimer >= 65) {
          visual.trailTimer = 0;
          const stamp = this.add.rectangle(
            visual.container.x,
            visual.container.y,
            10,
            10,
            visual.colorNum,
            0.75
          );
          stamp.setDepth(4);
          this.tweens.add({
            targets: stamp,
            alpha: 0,
            scale: 0.25,
            angle: 45,
            duration: 240,
            onComplete: () => stamp.destroy(),
          });
        }
      }
    }

    for (const pv of this.projectileVisuals.values()) {
      const predX = pv.targetX + pv.vx * sinceSnap;
      const predY = pv.targetY + pv.vy * sinceSnap;
      pv.container.x = Phaser.Math.Linear(pv.container.x, predX, 0.65);
      pv.container.y = Phaser.Math.Linear(pv.container.y, predY, 0.65);
    }
  }
}
