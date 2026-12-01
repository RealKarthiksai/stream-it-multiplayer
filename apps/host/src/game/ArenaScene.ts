import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  PLAYER_RADIUS,
  type GameSnapshot,
  type PlayerPublicState,
} from '../../../../shared/types/index.js';
import { getSpawnPoint } from '../../../../shared/game/spawns.js';

interface PlayerVisual {
  container: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Arc;
  body: Phaser.GameObjects.Arc;
  visor: Phaser.GameObjects.Triangle;
  nameBg: Phaser.GameObjects.Rectangle;
  nameAccent: Phaser.GameObjects.Rectangle;
  nameText: Phaser.GameObjects.Text;
  offlineBadge: Phaser.GameObjects.Text;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  angle: number;
  connected: boolean;
  trailTimer: number;
  colorNum: number;
}

function hexToColorNumber(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

export class ArenaScene extends Phaser.Scene {
  private readonly visuals = new Map<string, PlayerVisual>();
  private readonly doodleProps: Phaser.GameObjects.GameObject[] = [];
  private latestSnapshot: GameSnapshot | null = null;
  private lastSnapshotTime = 0;
  private sceneCreated = false;
  private boilElapsed = 0;

  constructor() {
    super('ArenaScene');
  }

  create(): void {
    // Keep camera permanently fixed over the full arena
    this.cameras.main.setScroll(0, 0);
    this.cameras.main.setZoom(1);

    this.drawArenaBackdrop();
    this.sceneCreated = true;

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.visuals.clear();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.sceneCreated = false;
      this.visuals.clear();
    });

    if (this.latestSnapshot) {
      this.syncVisuals(this.latestSnapshot);
    }
  }

  private drawArenaBackdrop(): void {
    const g = this.add.graphics();
    const innerW = ARENA_WIDTH - ARENA_PADDING * 2;
    const innerH = ARENA_HEIGHT - ARENA_PADDING * 2;

    // Warm cardstock paper background margin
    g.fillStyle(0xefe6d2, 1);
    g.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Soft offset drop-shadow behind the arena sheet
    g.fillStyle(0x1e1d1a, 0.16);
    g.fillRect(ARENA_PADDING + 6, ARENA_PADDING + 6, innerW, innerH);

    // Warm ivory drawing-paper arena floor
    g.fillStyle(0xfcf9f1, 1);
    g.fillRect(ARENA_PADDING, ARENA_PADDING, innerW, innerH);

    // Subtle sketchbook drafting grid
    g.lineStyle(1, 0x1e1d1a, 0.08);
    const gridStep = 48;
    for (let x = ARENA_PADDING + gridStep; x < ARENA_WIDTH - ARENA_PADDING; x += gridStep) {
      g.lineBetween(x, ARENA_PADDING, x, ARENA_HEIGHT - ARENA_PADDING);
    }
    for (let y = ARENA_PADDING + gridStep; y < ARENA_HEIGHT - ARENA_PADDING; y += gridStep) {
      g.lineBetween(ARENA_PADDING, y, ARENA_WIDTH - ARENA_PADDING, y);
    }

    // Bright minimalist center court marker
    const cx = ARENA_WIDTH / 2;
    const cy = ARENA_HEIGHT / 2;
    g.fillStyle(0xffe14d, 0.26);
    g.fillRect(cx - 88, cy - 88, 176, 176);
    g.lineStyle(2, 0x1e1d1a, 0.22);
    g.strokeRect(cx - 88, cy - 88, 176, 176);
    g.strokeCircle(cx, cy, 220);
    g.lineBetween(cx - 24, cy, cx + 24, cy);
    g.lineBetween(cx, cy - 24, cx, cy + 24);

    // 16 spawn pad markers
    g.lineStyle(1.5, 0x1e1d1a, 0.16);
    for (let slot = 0; slot < 16; slot++) {
      const sp = getSpawnPoint(slot);
      g.strokeRect(
        sp.x - (PLAYER_RADIUS + 4),
        sp.y - (PLAYER_RADIUS + 4),
        (PLAYER_RADIUS + 4) * 2,
        (PLAYER_RADIUS + 4) * 2
      );
    }

    // Crisp charcoal paper border
    g.lineStyle(2.5, 0x1e1d1a, 1);
    g.strokeRect(ARENA_PADDING, ARENA_PADDING, innerW, innerH);

    // Stamped corner label inside floor
    this.add
      .text(ARENA_PADDING + 14, ARENA_PADDING + 10, 'SECTOR 01 // 1200x720', {
        fontFamily: '"IBM Plex Mono", monospace',
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#1E1D1A',
        backgroundColor: '#FFE14D',
        padding: { x: 6, y: 3 },
      })
      .setDepth(2);

    // Crisp jewel doodle stars inside arena corners
    const doodleCoords = [
      { x: ARENA_WIDTH - ARENA_PADDING - 30, y: ARENA_PADDING + 30, color: 0xff4d88 },
      { x: ARENA_PADDING + 30, y: ARENA_HEIGHT - ARENA_PADDING - 30, color: 0x34e87a },
      { x: ARENA_WIDTH - ARENA_PADDING - 30, y: ARENA_HEIGHT - ARENA_PADDING - 30, color: 0x2f5dff },
    ];
    this.doodleProps.length = 0;
    for (const d of doodleCoords) {
      const star = this.add.star(d.x, d.y, 5, 6, 12, d.color, 0.92);
      star.setStrokeStyle(1.8, 0x1e1d1a, 0.85);
      star.setDepth(2);
      this.doodleProps.push(star);
    }
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    this.lastSnapshotTime = performance.now();
    if (!this.sceneCreated || !this.scene?.isActive()) return;
    this.syncVisuals(snapshot);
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

      visual.targetX = player.x;
      visual.targetY = player.y;
      visual.vx = player.vx;
      visual.vy = player.vy;
      visual.angle = player.angle;
      visual.connected = player.connected;

      visual.container.setAlpha(player.connected ? 1 : 0.48);
      visual.offlineBadge.setVisible(!player.connected);

      if (visual.nameText.text !== player.name) {
        visual.nameText.setText(player.name);
        const tagW = Math.max(52, visual.nameText.width + 16);
        visual.nameBg.setSize(tagW, 22);
        visual.nameAccent.setSize(tagW, 4);
      }
    }

    for (const [playerId, visual] of this.visuals.entries()) {
      if (!activeIds.has(playerId)) {
        visual.container.destroy(true);
        this.visuals.delete(playerId);
      }
    }
  }

  private createPlayerVisual(player: PlayerPublicState): PlayerVisual {
    const colorNum = hexToColorNumber(player.colorHex);
    const container = this.add.container(player.x, player.y);

    // Soft offset drop-shadow
    const shadow = this.add.circle(3, 3, PLAYER_RADIUS, 0x1e1d1a, 0.18);
    const body = this.add.circle(0, 0, PLAYER_RADIUS, colorNum, 1);
    body.setStrokeStyle(2.5, 0x1e1d1a, 1);

    const visor = this.add.triangle(
      0,
      0,
      PLAYER_RADIUS - 3,
      0,
      3,
      -7,
      3,
      7,
      0x1e1d1a,
      0.85
    );
    visor.setRotation(player.angle);

    const nameText = this.add.text(0, -(PLAYER_RADIUS + 20), player.name, {
      fontFamily: '"Plus Jakarta Sans", sans-serif',
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#FCF9F2',
    });
    nameText.setOrigin(0.5, 0.5);

    const tagW = Math.max(50, nameText.width + 14);
    const nameBg = this.add.rectangle(0, -(PLAYER_RADIUS + 20), tagW, 21, 0x24231f, 0.94);
    const nameAccent = this.add.rectangle(0, -(PLAYER_RADIUS + 8.5), tagW, 3, colorNum, 1);

    const offlineBadge = this.add.text(0, PLAYER_RADIUS + 16, 'OFFLINE', {
      fontFamily: '"IBM Plex Mono", monospace',
      fontSize: '10px',
      fontStyle: 'bold',
      color: '#1E1D1A',
      backgroundColor: '#EFE4C4',
      padding: { x: 5, y: 2 },
    });
    offlineBadge.setOrigin(0.5, 0.5);
    offlineBadge.setVisible(!player.connected);

    container.add([shadow, body, visor, nameBg, nameAccent, nameText, offlineBadge]);
    container.setDepth(10);

    return {
      container,
      shadow,
      body,
      visor,
      nameBg,
      nameAccent,
      nameText,
      offlineBadge,
      targetX: player.x,
      targetY: player.y,
      vx: player.vx,
      vy: player.vy,
      angle: player.angle,
      connected: player.connected,
      trailTimer: 0,
      colorNum,
    };
  }

  override update(_time: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    const sinceSnap = Math.min(0.04, Math.max(0, (performance.now() - this.lastSnapshotTime) / 1000));
    const lerpAlpha = 1 - Math.exp(-32 * dt);

    // Smooth continuous organic float on corner doodle stars
    this.boilElapsed += dt;
    this.doodleProps.forEach((prop, idx) => {
      if (prop instanceof Phaser.GameObjects.Star) {
        prop.setRotation(Math.sin(this.boilElapsed * 1.9 + idx * 1.3) * 0.22);
        prop.setScale(1 + 0.08 * Math.sin(this.boilElapsed * 2.6 + idx * 0.9));
      }
    });

    for (const visual of this.visuals.values()) {
      const predX = visual.targetX + visual.vx * sinceSnap;
      const predY = visual.targetY + visual.vy * sinceSnap;

      visual.container.x = Phaser.Math.Linear(visual.container.x, predX, lerpAlpha);
      visual.container.y = Phaser.Math.Linear(visual.container.y, predY, lerpAlpha);
      visual.visor.setRotation(visual.angle);

      const speed = Math.hypot(visual.vx, visual.vy);
      if (speed > 20 && visual.connected) {
        visual.trailTimer += deltaMs;
        if (visual.trailTimer >= 65) {
          visual.trailTimer = 0;
          const stamp = this.add.star(
            visual.container.x,
            visual.container.y,
            4,
            5,
            10,
            visual.colorNum,
            0.85
          );
          stamp.setStrokeStyle(2, 0x0d0d0d, 0.9);
          stamp.setDepth(4);
          this.tweens.add({
            targets: stamp,
            alpha: 0,
            scale: 0.25,
            angle: 60,
            duration: 260,
            onComplete: () => stamp.destroy(),
          });
        }
      }
    }
  }
}
