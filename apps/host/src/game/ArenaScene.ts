import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  PLAYER_RADIUS,
  type ArenaObstacle,
  type GameId,
  type GameSnapshot,
  type JetpackWeaponId,
  type JetpackPowerUpKind,
  type PlayerPublicState,
  type SumoPowerUpKind,
  type TauntCode,
  type WeaponCratePublicState,
} from '../../../../shared/types/index.js';
import { getSpawnPoint } from '../../../../shared/game/spawns.js';
import { JETPACK_WEAPONS } from '../../../../shared/game/jetpack.js';
import { hostSfx } from '../audio/Sfx.js';

interface PowerUpVisual {
  container: Phaser.GameObjects.Container;
  gem: Phaser.GameObjects.Rectangle;
  halo: Phaser.GameObjects.Arc;
}

interface PlayerVisual {
  container: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Arc;
  shieldRing: Phaser.GameObjects.Arc;
  body: Phaser.GameObjects.Arc;
  jetFlame: Phaser.GameObjects.Triangle;
  fuelBg: Phaser.GameObjects.Rectangle;
  fuelFill: Phaser.GameObjects.Rectangle;
  barrel: Phaser.GameObjects.Rectangle;
  visor: Phaser.GameObjects.Triangle;
  /** Mini-Militia-style doodle soldier pieces (side view only). */
  legsLeft: Phaser.GameObjects.Rectangle;
  legsRight: Phaser.GameObjects.Rectangle;
  pack: Phaser.GameObjects.Rectangle;
  doodleBody: Phaser.GameObjects.Rectangle;
  head: Phaser.GameObjects.Arc;
  helmet: Phaser.GameObjects.Arc;
  goggles: Phaser.GameObjects.Rectangle;
  gunMount: Phaser.GameObjects.Container;
  gun: Phaser.GameObjects.Graphics;
  muzzle: Phaser.GameObjects.Triangle;
  weapon: JetpackWeaponId;
  lastFireCooldown: number;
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
  lastScore: number;
  lastShieldCharges: number;
  lastShieldHp: number;
  lastRapidMs: number;
  lastDamageBoostMs: number;
  trailTimer: number;
  colorNum: number;
}

interface WeaponCrateVisual {
  container: Phaser.GameObjects.Container;
  baseY: number;
}

interface ProjectileVisual {
  container: Phaser.GameObjects.Container;
  halo: Phaser.GameObjects.Arc;
  core: Phaser.GameObjects.Arc;
  tracer: Phaser.GameObjects.Rectangle | null;
  kind: 'bullet' | 'grenade';
  radius: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
}

/** A snapshot older than this arrived after a stall (tab hidden, long GC). */
const STALE_SNAPSHOT_MS = 500;
const MAX_POOLED_SPARKS = 96;
const MAX_POOLED_TEXTS = 16;
const MAX_POOLED_PROJECTILES = 64;

function hexToColorNumber(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

/** Matches SumoSimulation's wave expansion so the drawn ring and the shove line up. */
const SHOCKWAVE_EXPAND_MS = 420;

type AnyPowerUpKind = SumoPowerUpKind | JetpackPowerUpKind;

const POWER_UP_COLORS: Record<AnyPowerUpKind, number> = {
  mega: 0xff6400,
  turbo: 0xffe14d,
  shield: 0x00c8f8,
  overshield: 0x00c8f8,
  rapid: 0xffe14d,
  overcharge: 0xff3b6b,
  nano: 0x3ce582,
};

const POWER_UP_LABELS: Record<AnyPowerUpKind, string> = {
  mega: 'MEGA',
  turbo: 'TURBO',
  shield: 'SHIELD',
  overshield: 'SHLD',
  rapid: 'RAPID',
  overcharge: 'DMG',
  nano: 'NANO',
};

const TAUNT_GLYPHS: Record<TauntCode, string> = {
  hype: '🔥',
  gg: 'GG',
  oops: '💀',
};

export class ArenaScene extends Phaser.Scene {
  private readonly visuals = new Map<string, PlayerVisual>();
  private readonly projectileVisuals = new Map<string, ProjectileVisual>();
  private readonly weaponCrateVisuals = new Map<string, WeaponCrateVisual>();
  private readonly doodleProps: Phaser.GameObjects.GameObject[] = [];
  private spawnPadsGraphics: Phaser.GameObjects.Graphics | null = null;
  private obstaclesGraphics: Phaser.GameObjects.Graphics | null = null;
  private ringGraphics: Phaser.GameObjects.Graphics | null = null;
  private jetpackFloor: Phaser.GameObjects.Graphics | null = null;
  private arenaStampText: Phaser.GameObjects.Text | null = null;
  private drawnMaxPlayers: number | null = null;
  private drawnObstaclesGameId: GameId | null = null;
  private drawnRingInset = -1;
  private latestSnapshot: GameSnapshot | null = null;
  private lastSnapshotTime = 0;
  private sceneCreated = false;
  private boilElapsed = 0;
  private readonly shockwaveIds = new Set<string>();
  private readonly powerUpVisuals = new Map<string, PowerUpVisual>();
  private readonly tauntIds = new Set<string>();
  private drawnSuddenDeath = false;
  private lastSnapshotTick: number | null = null;

  // Reused each snapshot instead of allocating a fresh Set per frame.
  private readonly activePlayerIds = new Set<string>();
  private readonly activeProjectileIds = new Set<string>();
  private readonly activePowerUpIds = new Set<string>();
  private readonly activeCrateIds = new Set<string>();

  // Object pools: trails, hit sparks and floating labels recycle instead of churning.
  private readonly sparkPool: Phaser.GameObjects.Rectangle[] = [];
  private readonly textPool: Phaser.GameObjects.Text[] = [];
  private readonly projectilePool: Record<'bullet' | 'grenade', ProjectileVisual[]> = {
    bullet: [],
    grenade: [],
  };

  constructor() {
    super('ArenaScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    this.cameras.main.setZoom(1);

    this.drawArenaBackdrop();
    this.sceneCreated = true;

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.resetSceneState());
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.resetSceneState());

    if (this.latestSnapshot) {
      this.applySnapshot(this.latestSnapshot);
    }
  }

  /** Drops every tracked id, visual and pooled object, so a new scene starts clean. */
  private resetSceneState(): void {
    this.sceneCreated = false;
    this.visuals.clear();
    this.projectileVisuals.clear();
    this.powerUpVisuals.clear();
    this.weaponCrateVisuals.clear();
    this.shockwaveIds.clear();
    this.tauntIds.clear();
    this.doodleProps.length = 0;
    this.sparkPool.length = 0;
    this.textPool.length = 0;
    this.projectilePool.bullet.length = 0;
    this.projectilePool.grenade.length = 0;
    this.lastSnapshotTick = null;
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
    this.jetpackFloor = this.add.graphics().setDepth(1).setVisible(false);
    this.drawJetpackFloor();

    // Crisp orange LCD inner rim
    g.lineStyle(2, 0xff6400, 0.68);
    g.strokeRect(ARENA_PADDING, ARENA_PADDING, innerW, innerH);

    // Stamped corner LCD telemetry badge
    this.arenaStampText = this.add
      .text(ARENA_PADDING + 14, ARENA_PADDING + 10, 'PULSEBIT // 1200x720', {
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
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

  private drawJetpackFloor(): void {
    const floor = this.jetpackFloor;
    if (!floor) return;
    const groundY = ARENA_HEIGHT - ARENA_PADDING;
    const width = ARENA_WIDTH - ARENA_PADDING * 2;

    floor.clear();
    floor.fillStyle(0x22242a, 1);
    floor.fillRect(ARENA_PADDING, groundY - 10, width, 10);
    floor.fillStyle(0xff8a2b, 0.9);
    floor.fillRect(ARENA_PADDING, groundY - 10, width, 3);
    floor.lineStyle(1, 0xffffff, 0.1);
    for (let x = ARENA_PADDING + 40; x < ARENA_WIDTH - ARENA_PADDING; x += 80) {
      floor.lineBetween(x, groundY - 26, x, groundY - 10);
    }
  }

  private redrawSpawnPads(maxPlayers: number): void {
    // Side-view cartridges spawn on the floor, so top-down spawn pads must be cleared
    if (this.latestSnapshot?.gameId === 'jetpack-rumble') {
      if (this.drawnMaxPlayers !== -1) {
        this.spawnPadsGraphics?.clear();
        this.drawnMaxPlayers = -1;
      }
      return;
    }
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

  private redrawRing(ringInset: number, suddenDeath: boolean): void {
    // Quantised to 2 px: a ring that shrinks every tick does not repaint every frame.
    const quantizedInset = Math.round(ringInset / 2) * 2;
    if (
      !this.ringGraphics ||
      (this.drawnRingInset === quantizedInset && this.drawnSuddenDeath === suddenDeath)
    ) {
      return;
    }
    this.drawnRingInset = quantizedInset;
    ringInset = quantizedInset;
    this.drawnSuddenDeath = suddenDeath;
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
    g.fillStyle(suddenDeath ? 0xff3b6b : 0xff6400, 0.14);
    g.fillRect(minX, minY, maxX - minX, ringInset);
    g.fillRect(minX, safeY + safeH, maxX - minX, ringInset);
    g.fillRect(minX, safeY, ringInset, safeH);
    g.fillRect(safeX + safeW, safeY, ringInset, safeH);

    // Crisp orange safe-zone border
    g.lineStyle(2.5, suddenDeath ? 0xff3b6b : 0xff6400, 0.92);
    g.strokeRect(safeX, safeY, safeW, safeH);
  }

  private acquireSpark(): Phaser.GameObjects.Rectangle {
    const spark =
      this.sparkPool.pop() ??
      this.add.rectangle(0, 0, 7, 7, 0xffffff, 1).setDepth(15);
    spark.setVisible(true);
    spark.setAlpha(1);
    spark.setScale(1);
    spark.setAngle(0);
    return spark;
  }

  private releaseSpark(spark: Phaser.GameObjects.Rectangle): void {
    this.tweens.killTweensOf(spark);
    spark.setVisible(false);
    if (this.sparkPool.length < MAX_POOLED_SPARKS) this.sparkPool.push(spark);
    else spark.destroy();
  }

  private spawnBurst(x: number, y: number, colorNum: number, count = 8): void {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 24 + Math.random() * 28;
      const spark = this.acquireSpark();
      spark.setPosition(x, y);
      spark.setFillStyle(colorNum, 1);
      spark.setAlpha(1);
      spark.setScale(1);
      this.tweens.add({
        targets: spark,
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        alpha: 0,
        scale: 0.2,
        angle: 90,
        duration: 280,
        onComplete: () => this.releaseSpark(spark),
      });
    }
  }

  /** Trail stamps reuse the spark pool: no Rectangle and no Tween allocation per stamp. */
  private spawnTrail(x: number, y: number, colorNum: number): void {
    const stamp = this.acquireSpark();
    stamp.setPosition(x, y);
    stamp.setSize(10, 10);
    stamp.setFillStyle(colorNum, 0.75);
    this.tweens.add({
      targets: stamp,
      alpha: 0,
      scale: 0.25,
      angle: 45,
      duration: 240,
      onComplete: () => {
        stamp.setSize(7, 7);
        this.releaseSpark(stamp);
      },
    });
  }

  applySnapshot(snapshot: GameSnapshot): void {
    const now = performance.now();
    // Snapshots queued while the tab was hidden must not burst sound, shake and particles.
    const silent = this.lastSnapshotTime > 0 && now - this.lastSnapshotTime > STALE_SNAPSHOT_MS;
    // A lower tick means a rematch: reset the per-player diff trackers.
    if (this.lastSnapshotTick !== null && snapshot.tick < this.lastSnapshotTick) {
      this.resetMatchTrackers();
    }
    this.lastSnapshotTick = snapshot.tick;
    this.latestSnapshot = snapshot;
    this.lastSnapshotTime = now;
    if (!this.sceneCreated || !this.scene?.isActive()) return;
    this.redrawSpawnPads(snapshot.arena.maxPlayers);
    this.redrawObstacles(snapshot.gameId, snapshot.obstacles);
    this.redrawRing(snapshot.ringInset, snapshot.suddenDeath === true);
    this.jetpackFloor?.setVisible(snapshot.gameId === 'jetpack-rumble');
    if (this.arenaStampText && this.arenaStampText.text !== snapshot.arenaLabel) {
      this.arenaStampText.setText(snapshot.arenaLabel);
    }
    this.syncVisuals(snapshot, silent);
    this.syncProjectiles(snapshot);
    this.syncWeaponCrates(snapshot);
    this.syncShockwaves(snapshot, silent);
    this.syncPowerUps(snapshot);
    this.syncTaunts(snapshot);
  }

  private resetMatchTrackers(): void {
    for (const visual of this.visuals.values()) {
      visual.lastHp = -1;
      visual.lastScore = 0;
      visual.lastShieldCharges = 0;
      visual.lastShieldHp = 0;
      visual.lastRapidMs = 0;
      visual.lastDamageBoostMs = 0;
      visual.lastFireCooldown = 0;
    }
    this.shockwaveIds.clear();
    this.tauntIds.clear();
  }

  private syncVisuals(snapshot: GameSnapshot, silent = false): void {
    const activeIds = this.activePlayerIds;
    activeIds.clear();
    const isJetpack = snapshot.gameId === 'jetpack-rumble';

    for (const player of snapshot.players) {
      activeIds.add(player.id);
      let visual = this.visuals.get(player.id);
      if (!visual) {
        visual = this.createPlayerVisual(player);
        this.visuals.set(player.id, visual);
      }

      const damageTaken = Math.max(0, visual.lastHp - player.hp);
      if (silent) {
        // Still record the state, but skip the effects of a snapshot we only just caught up on.
      } else if (visual.alive && !player.alive) {
        hostSfx.knockout();
        this.spawnBurst(visual.container.x, visual.container.y, visual.colorNum, 12);
        this.floatText(
          visual.container.x,
          visual.container.y - (PLAYER_RADIUS + 78),
          'KNOCKOUT!',
          '#FF6400'
        );
      } else if (damageTaken > 0 && player.alive) {
        hostSfx.hit();
        this.spawnBurst(visual.container.x, visual.container.y, 0xffffff, 5);
        this.floatText(
          visual.container.x + (Math.random() - 0.5) * 16,
          visual.container.y - (PLAYER_RADIUS + 34),
          `-${Math.round(damageTaken)}`,
          damageTaken >= 25 ? '#FF3B6B' : '#FFFFFF'
        );
      }

      visual.targetX = player.x;
      visual.targetY = player.y;
      visual.vx = player.vx;
      visual.vy = player.vy;
      visual.angle = player.angle;
      visual.connected = player.connected;
      visual.alive = player.alive;
      visual.lastHp = player.hp;

      if (isJetpack) {
        if (player.weapon && player.weapon !== visual.weapon) {
          visual.weapon = player.weapon;
          this.drawDoodleGun(visual.gun, player.weapon);
          if (!silent) {
            hostSfx.pickup();
            this.floatText(
              visual.container.x,
              visual.container.y - (PLAYER_RADIUS + 96),
              `${JETPACK_WEAPONS[player.weapon]?.short ?? 'AR'} ONLINE`,
              JETPACK_WEAPONS[player.weapon]?.colorHex ?? '#FFE14D'
            );
          }
        }
        const cooldown = player.fireCooldownMs ?? 0;
        if (!silent && cooldown > visual.lastFireCooldown + 40) {
          visual.muzzle.setAlpha(1).setVisible(true);
          this.tweens.add({ targets: visual.muzzle, alpha: 0, duration: 90 });
          hostSfx.shot(player.weapon ?? 'assault');
        }
        visual.lastFireCooldown = cooldown;
      }

      const scoreDelta = player.score - visual.lastScore;
      if (!silent && scoreDelta >= 2) {
        this.floatText(
          visual.container.x,
          visual.container.y - (PLAYER_RADIUS + 44),
          scoreDelta >= 3 ? 'TRIPLE SHOVE!' : 'DOUBLE SHOVE!',
          player.colorHex
        );
      }
      visual.lastScore = player.score;

      if (!silent && visual.lastShieldCharges > (player.shieldCharges ?? 0) && player.alive) {
        this.spawnBurst(visual.container.x, visual.container.y, 0x00c8f8, 7);
        this.floatText(
          visual.container.x,
          visual.container.y - (PLAYER_RADIUS + 64),
          'SHIELD SAVED!',
          '#00C8F8'
        );
      }
      visual.lastShieldCharges = player.shieldCharges ?? 0;

      // Pickup buffs: absorb bar flaring, rapid / overcharge kick-in flashes
      const shieldHp = player.shieldHp ?? 0;
      if (!silent && shieldHp > visual.lastShieldHp + 0.5) {
        hostSfx.pickup();
        this.floatText(
          visual.container.x,
          visual.container.y - (PLAYER_RADIUS + 96),
          'SHIELD UP',
          '#00C8F8'
        );
      }
      visual.lastShieldHp = shieldHp;

      if (!silent && (player.rapidMs ?? 0) > visual.lastRapidMs + 400) {
        hostSfx.pickup();
        this.floatText(
          visual.container.x,
          visual.container.y - (PLAYER_RADIUS + 114),
          'RAPID FIRE',
          '#FFE14D'
        );
      }
      visual.lastRapidMs = player.rapidMs ?? 0;

      if (!silent && (player.damageBoostMs ?? 0) > visual.lastDamageBoostMs + 400) {
        hostSfx.pickup();
        this.floatText(
          visual.container.x,
          visual.container.y - (PLAYER_RADIUS + 132),
          'OVERCHARGED',
          '#FF3B6B'
        );
      }
      visual.lastDamageBoostMs = player.damageBoostMs ?? 0;

      const targetAlpha = !player.connected ? 0.35 : !player.alive ? 0.16 : 1;
      visual.container.setAlpha(targetAlpha);
      visual.shieldRing.setVisible(
        player.alive && (player.invulnMs > 0 || (player.shieldHp ?? 0) > 0)
      );
      visual.offlineBadge.setVisible(!player.connected);
      visual.respawnBadge.setVisible(player.connected && !player.alive);
      if (!player.alive) {
        visual.respawnBadge.setText(
          player.hp <= 0 ? 'OUT' : `RESP ${(player.respawnMs / 1000).toFixed(1)}S`
        );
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

      const fuelMax = Math.max(1, player.maxJetFuel ?? 100);
      const fuelRatio = Math.max(0, Math.min(1, (player.jetFuel ?? fuelMax) / fuelMax));
      const fuelWidth = Math.max(46, PLAYER_RADIUS * 2);
      visual.fuelBg.setVisible(isJetpack);
      visual.fuelFill.setVisible(isJetpack);
      visual.fuelFill.setSize(Math.max(0, fuelWidth * fuelRatio), 4);
      visual.fuelFill.setX(-fuelWidth / 2 + (fuelWidth * fuelRatio) / 2);
      visual.jetFlame.setVisible(isJetpack && player.jetting === true && player.alive);
    }

    for (const [playerId, visual] of this.visuals.entries()) {
      if (!activeIds.has(playerId)) {
        visual.container.destroy(true);
        this.visuals.delete(playerId);
      }
    }
  }

  private buildProjectileVisual(
    kind: 'bullet' | 'grenade',
    radius: number,
    colorNum: number
  ): ProjectileVisual {
    const isGrenade = kind === 'grenade';
    const container = this.add.container(0, 0).setDepth(12);
    const halo = this.add.circle(0, 0, radius + (isGrenade ? 7 : 3), colorNum, 0.32);
    const core = this.add.circle(0, 0, radius, 0xffffff, 1);
    core.setStrokeStyle(isGrenade ? 3 : 1.5, colorNum, 1);
    const tracer = isGrenade
      ? null
      : this.add.rectangle(-radius * 2.2, 0, radius * 3.4, radius * 1.2, colorNum, 0.6);
    container.add(tracer ? [tracer, halo, core] : [halo, core]);
    return { container, halo, core, tracer, kind, radius, targetX: 0, targetY: 0, vx: 0, vy: 0 };
  }

  private acquireProjectile(
    kind: 'bullet' | 'grenade',
    radius: number,
    colorHex: string
  ): ProjectileVisual {
    const colorNum = hexToColorNumber(colorHex);
    const pool = this.projectilePool[kind];
    const pv = pool.pop() ?? this.buildProjectileVisual(kind, radius, colorNum);
    pv.radius = radius;
    pv.halo.setRadius(radius + (kind === 'grenade' ? 7 : 3));
    pv.halo.setFillStyle(colorNum, 0.32);
    pv.core.setRadius(radius);
    pv.core.setStrokeStyle(kind === 'grenade' ? 3 : 1.5, colorNum, 1);
    if (pv.tracer) {
      pv.tracer.setSize(radius * 3.4, radius * 1.2);
      pv.tracer.setPosition(-radius * 2.2, 0);
      pv.tracer.setFillStyle(colorNum, 0.6);
    }
    pv.container.setVisible(true);
    pv.container.setAlpha(1);
    pv.container.setScale(1);
    return pv;
  }

  private releaseProjectile(pv: ProjectileVisual): void {
    pv.container.setVisible(false);
    const pool = this.projectilePool[pv.kind];
    if (pool.length < MAX_POOLED_PROJECTILES) pool.push(pv);
    else pv.container.destroy(true);
  }

  private syncProjectiles(snapshot: GameSnapshot): void {
    const activeProjIds = this.activeProjectileIds;
    activeProjIds.clear();

    for (const proj of snapshot.projectiles) {
      activeProjIds.add(proj.id);
      const kind = proj.kind === 'grenade' ? 'grenade' : 'bullet';
      let pv = this.projectileVisuals.get(proj.id);
      if (!pv) {
        pv = this.acquireProjectile(kind, proj.radius, proj.colorHex);
        pv.container.setPosition(proj.x, proj.y);
        pv.container.setRotation(Math.atan2(proj.vy, proj.vx));
        this.projectileVisuals.set(proj.id, pv);
      } else if (pv.kind !== kind || pv.radius !== proj.radius) {
        // A replaced visual must not keep the old size or shape.
        this.releaseProjectile(pv);
        pv = this.acquireProjectile(kind, proj.radius, proj.colorHex);
        pv.container.setPosition(proj.x, proj.y);
        this.projectileVisuals.set(proj.id, pv);
      }
      pv.targetX = proj.x;
      pv.targetY = proj.y;
      pv.vx = proj.vx;
      pv.vy = proj.vy;
    }

    for (const [projId, pv] of this.projectileVisuals.entries()) {
      if (activeProjIds.has(projId)) continue;
      this.spawnBurst(pv.container.x, pv.container.y, 0xff6400, 4);
      this.releaseProjectile(pv);
      this.projectileVisuals.delete(projId);
    }
  }

  /** Floating labels come from a pool: each Text owns a canvas texture, so reuse it. */
  private floatText(x: number, y: number, text: string, color: string): void {
    const label =
      this.textPool.pop() ??
      this.add
        .text(0, 0, '', {
          fontFamily: '"Nunito Sans", system-ui, sans-serif',
          fontSize: '15px',
          fontStyle: 'bold',
          color,
          stroke: '#141518',
          strokeThickness: 3,
        })
        .setOrigin(0.5, 0.5)
        .setDepth(18);

    label.setText(text);
    label.setColor(color);
    label.setPosition(x, y);
    label.setAlpha(1);
    label.setVisible(true);

    this.tweens.add({
      targets: label,
      y: y - 40,
      alpha: 0,
      duration: 1100,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        this.tweens.killTweensOf(label);
        label.setVisible(false);
        if (this.textPool.length < MAX_POOLED_TEXTS) this.textPool.push(label);
        else label.destroy();
      },
    });
  }

  private syncPowerUps(snapshot: GameSnapshot): void {
    const seen = this.activePowerUpIds;
    seen.clear();

    for (const powerUp of snapshot.powerUps ?? []) {
      seen.add(powerUp.id);
      if (this.powerUpVisuals.has(powerUp.id)) continue;

      const colorNum = POWER_UP_COLORS[powerUp.kind];
      const container = this.add.container(powerUp.x, powerUp.y).setDepth(9);
      const halo = this.add.circle(0, 0, 27, colorNum, 0.16);
      halo.setStrokeStyle(1.5, colorNum, 0.8);
      const gem = this.add.rectangle(0, 0, 30, 30, colorNum, 0.95);
      gem.setStrokeStyle(2.5, 0x141518, 0.92);
      gem.setAngle(45);
      const label = this.add
        .text(0, 0, POWER_UP_LABELS[powerUp.kind], {
          fontFamily: '"JetBrains Mono", ui-monospace, monospace',
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#141518',
        })
        .setOrigin(0.5, 0.5);

      container.add([halo, gem, label]);
      container.setScale(0.2);
      this.tweens.add({ targets: container, scale: 1, duration: 240, ease: 'Back.easeOut' });

      this.powerUpVisuals.set(powerUp.id, { container, gem, halo });
    }

    for (const [id, visual] of this.powerUpVisuals) {
      if (seen.has(id)) continue;
      visual.container.destroy(true);
      this.powerUpVisuals.delete(id);
    }
  }

  private syncTaunts(snapshot: GameSnapshot): void {
    for (const taunt of snapshot.taunts ?? []) {
      if (this.tauntIds.has(taunt.id)) continue;
      this.tauntIds.add(taunt.id);

      const playerVisual = this.visuals.get(taunt.playerId);
      if (!playerVisual) continue;

      const bubble = this.add
        .text(
          playerVisual.container.x,
          playerVisual.container.y - (PLAYER_RADIUS + 52),
          TAUNT_GLYPHS[taunt.code],
          {
            fontFamily: '"Nunito Sans", system-ui, sans-serif',
            fontSize: taunt.code === 'gg' ? '18px' : '26px',
            fontStyle: 'bold',
            color: taunt.colorHex,
            stroke: '#141518',
            strokeThickness: 4,
          }
        )
        .setOrigin(0.5, 0.5)
        .setDepth(17);

      this.tweens.add({
        targets: bubble,
        y: bubble.y - 36,
        alpha: 0,
        duration: 1500,
        ease: 'Cubic.easeOut',
        onComplete: () => {
          bubble.destroy();
          this.tauntIds.delete(taunt.id);
        },
      });
    }
  }

  private syncShockwaves(snapshot: GameSnapshot, silent = false): void {
    for (const wave of snapshot.shockwaves ?? []) {
      if (this.shockwaveIds.has(wave.id)) continue;
      this.shockwaveIds.add(wave.id);

      const colorNum = hexToColorNumber(wave.colorHex);
      const radius = Math.max(16, wave.maxRadius);

      // Explosions shove the whole camera, scaled by blast size
      if (!silent) {
        this.cameras.main.shake(150, Math.min(0.012, radius / 12000));
        hostSfx.explosion(radius / 90);
      }

      const ring = this.add.circle(wave.x, wave.y, radius, colorNum, 0).setDepth(11);
      ring.setStrokeStyle(5, colorNum, 0.9);
      const progress = wave.maxRadius > 0 ? Math.min(1, wave.radius / wave.maxRadius) : 0;
      const remainingMs = Math.max(80, SHOCKWAVE_EXPAND_MS * (1 - progress));
      ring.setScale(Math.max(0.06, progress));

      const core = this.add.circle(wave.x, wave.y, radius * 0.6, colorNum, 0.2).setDepth(11);
      core.setScale(0.2);

      this.tweens.add({
        targets: ring,
        scale: 1,
        alpha: 0.04,
        duration: remainingMs,
        ease: 'Linear',
        onComplete: () => {
          ring.destroy();
          this.shockwaveIds.delete(wave.id);
        },
      });
      this.tweens.add({
        targets: core,
        scale: 1,
        alpha: 0,
        duration: remainingMs,
        ease: 'Linear',
        onComplete: () => core.destroy(),
      });
    }
  }

  /** Draws the carried gun so each crate visibly changes the silhouette. */
  private drawDoodleGun(g: Phaser.GameObjects.Graphics, weapon: JetpackWeaponId): void {
    const spec = JETPACK_WEAPONS[weapon] ?? JETPACK_WEAPONS.assault;
    const len = spec.barrelLength;
    g.clear();
    g.fillStyle(0x141518, 1);

    if (weapon === 'sniper') {
      g.fillRect(4, -2.5, len, 5);
      g.fillRect(-2, -3.5, 10, 7);
      g.fillRect(-8, -1.5, 7, 4);
      g.fillRect(8, -8, 9, 5);
      g.fillStyle(0x00c8f8, 1);
      g.fillRect(13, -7, 2, 2);
    } else if (weapon === 'shotgun') {
      g.fillRect(4, -3, len, 6);
      g.fillRect(-2, -2.5, 9, 8);
      g.fillRect(-9, 0.5, 8, 4);
      g.fillStyle(0xff8a2b, 1);
      g.fillRect(len - 2, -2, 4, 3);
    } else if (weapon === 'smg') {
      g.fillRect(4, -2.5, len, 5);
      g.fillRect(-1, -3.5, 8, 7);
      g.fillRect(1, 3, 4, 9);
      g.fillRect(-7, -1, 6, 3);
    } else if (weapon === 'rocket') {
      g.fillRect(4, -4, len, 9);
      g.fillRect(-2, -4.5, 10, 9);
      g.fillRect(-9, 0, 7, 4);
      g.fillStyle(0xff3b6b, 1);
      g.fillTriangle(len + 6, -6, len + 6, 6, len, 0);
      g.fillStyle(0xf2eae1, 1);
      g.fillRect(15, -7, 7, 4);
    } else if (weapon === 'ricochet') {
      // Chunky hand cannon with a banked side rail: reads as a bounce gun.
      g.fillRect(4, -3, len, 6);
      g.fillRect(-2, -4, 9, 8);
      g.fillRect(1, 4, 4, 9);
      g.fillRect(-8, -1, 7, 4);
      g.fillStyle(0xff5aa8, 1);
      g.fillRect(len - 6, -7, 5, 3);
      g.fillRect(11, -7, 4, 3);
    } else if (weapon === 'katana') {
      // Stick-fighter sword: thin steel blade, round guard and wrapped grip.
      g.fillStyle(0xb8f5ff, 1);
      g.fillTriangle(6, -3, len + 8, -2, 6, 2);
      g.fillStyle(0x141518, 1);
      g.fillRect(-9, -2, 15, 4);
      g.fillStyle(0xffe14d, 1);
      g.fillRect(4, -7, 3, 14);
      g.fillRect(-2, -1.5, 5, 3);
    } else if (weapon === 'minigun') {
      g.fillRect(6, -5, len, 10);
      g.fillRect(-2, -4, 9, 8);
      g.fillStyle(0x9d5cff, 1);
      g.fillRect(8, -5, 4, 10);
      g.fillRect(len - 3, -5, 4, 10);
      g.fillStyle(0x141518, 1);
      g.fillRect(-9, -1.5, 8, 4);
      g.fillRect(2, 4, 4, 9);
    } else {
      g.fillRect(4, -2.5, len, 5);
      g.fillRect(-2, -3.5, 10, 7);
      g.fillRect(1, 3, 4, 8);
      g.fillRect(-9, -1, 7, 4);
      g.fillStyle(0xff8a2b, 1);
      g.fillRect(len - 1, -1.5, 3, 3);
    }

    g.fillStyle(spec.barrelLength === len ? 0xffe14d : 0xffffff, 1);
    g.fillRect(len + 4, -2, 4, 4);
  }

  private syncWeaponCrates(snapshot: GameSnapshot): void {
    const seen = this.activeCrateIds;
    seen.clear();

    for (const crate of snapshot.weaponCrates ?? []) {
      seen.add(crate.id);
      if (this.weaponCrateVisuals.has(crate.id)) continue;

      const spec = JETPACK_WEAPONS[crate.weapon] ?? JETPACK_WEAPONS.assault;
      const colorNum = hexToColorNumber(crate.colorHex);
      const container = this.add.container(crate.x, crate.y).setDepth(9);
      const glow = this.add.ellipse(0, 16, 46, 14, colorNum, 0.22);
      const caseBody = this.add.rectangle(0, 0, 34, 24, 0x22242a, 1);
      caseBody.setStrokeStyle(2, colorNum, 1);
      const stripe = this.add.rectangle(0, 0, 34, 5, colorNum, 1);
      const latch = this.add.rectangle(0, -10, 12, 5, 0xf2eae1, 1);
      const label = this.add
        .text(0, 0, spec.short, {
          fontFamily: '"JetBrains Mono", ui-monospace, monospace',
          fontSize: '10px',
          fontStyle: 'bold',
          color: '#F2EAE1',
        })
        .setOrigin(0.5, 0.5);

      container.add([glow, caseBody, stripe, latch, label]);
      container.setScale(0.2);
      this.tweens.add({ targets: container, scale: 1, duration: 240, ease: 'Back.easeOut' });
      this.weaponCrateVisuals.set(crate.id, { container, baseY: crate.y });
    }

    for (const [id, visual] of this.weaponCrateVisuals) {
      if (seen.has(id)) continue;
      visual.container.destroy(true);
      this.weaponCrateVisuals.delete(id);
    }
  }

  private createPlayerVisual(player: PlayerPublicState): PlayerVisual {
    const isSumo = this.latestSnapshot?.gameId === 'pulse-sumo';
    const isJetpack = this.latestSnapshot?.gameId === 'jetpack-rumble';
    const colorNum = hexToColorNumber(player.colorHex);
    const container = this.add.container(player.x, player.y);

    const shadow = this.add.circle(0, 0, PLAYER_RADIUS + 5, colorNum, 0.22);
    const shieldRing = this.add.circle(0, 0, PLAYER_RADIUS + 7, 0xffe14d, 0.14);
    shieldRing.setStrokeStyle(2, 0xffe14d, 0.85);
    shieldRing.setVisible(player.invulnMs > 0);

    const barrel = this.add.rectangle(PLAYER_RADIUS - 2, 0, 14, 7, 0xf2eae1, 1);
    barrel.setStrokeStyle(1.5, 0x141518, 1);
    barrel.setOrigin(0, 0.5);
    // Sumo bodies have no blaster barrel; the doodle soldier carries its own gun.
    barrel.setVisible(!isSumo && !isJetpack);
    barrel.setRotation(player.angle);

    const body = this.add.circle(0, 0, PLAYER_RADIUS, colorNum, 1);
    body.setStrokeStyle(2.5, 0xf2eae1, 0.95);
    // The side-view cartridge swaps the top-down disc for a doodle soldier.
    body.setVisible(!isJetpack);

    const jetFlame = this.add.triangle(0, PLAYER_RADIUS + 16, -6, 0, 6, 0, 0, 22, 0xff8a2b, 0.9);
    jetFlame.setVisible(false);

    const fuelBg = this.add
      .rectangle(0, PLAYER_RADIUS + 10, Math.max(46, PLAYER_RADIUS * 2), 4, 0x111215, 0.85)
      .setVisible(isJetpack);
    const fuelFill = this.add
      .rectangle(0, PLAYER_RADIUS + 10, Math.max(46, PLAYER_RADIUS * 2), 4, 0x00c8f8, 1)
      .setVisible(isJetpack);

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
    visor.setVisible(!isJetpack);

    const initialLabel = `${player.name} [${player.score}]`;
    const nameText = this.add.text(0, -(PLAYER_RADIUS + 22), initialLabel, {
      fontFamily: '"Nunito Sans", system-ui, sans-serif',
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
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: '10px',
      fontStyle: 'bold',
      color: '#FFFFFF',
      backgroundColor: '#FF6400',
      padding: { x: 5, y: 2 },
    });
    offlineBadge.setOrigin(0.5, 0.5);
    offlineBadge.setVisible(!player.connected);

    const respawnBadge = this.add.text(0, PLAYER_RADIUS + 16, 'RESP', {
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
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
      jetFlame,
      fuelBg,
      fuelFill,
      nameText,
      offlineBadge,
      respawnBadge,
    ]);
    container.setDepth(10);

    // Doodle soldier: boots, jetpack, vest, oversized helmet head and a gun
    const legsLeft = this.add.rectangle(-4, 14, 6, 14, 0x1b1d22, 1);
    legsLeft.setStrokeStyle(1.5, 0xf2eae1, 0.9);
    const legsRight = this.add.rectangle(4, 14, 6, 14, 0x1b1d22, 1);
    legsRight.setStrokeStyle(1.5, 0xf2eae1, 0.9);

    const pack = this.add.rectangle(-10, 2, 8, 18, 0x2b2d35, 1);
    pack.setStrokeStyle(1.5, 0xf2eae1, 0.85);
    const packStripe = this.add.rectangle(-10, 8, 8, 3, 0xff8a2b, 1);

    const doodleBody = this.add.rectangle(0, 3, 18, 20, colorNum, 1);
    doodleBody.setStrokeStyle(2, 0x141518, 0.9);

    const head = this.add.circle(1, -12, 9, 0xf3c99f, 1);
    head.setStrokeStyle(2, 0x141518, 0.9);
    const helmet = this.add.arc(1, -13, 9.4, 180, 360, false, colorNum, 1);
    helmet.setStrokeStyle(2, 0xf2eae1, 0.9);
    const goggles = this.add.rectangle(6, -12, 8, 8, 0x15171b, 1);
    goggles.setStrokeStyle(1.5, 0xf2eae1, 0.85);
    const lens = this.add.rectangle(7, -12, 4, 4, 0x00c8f8, 1);
    lens.setVisible(isJetpack);

    const gunMount = this.add.container(2, 3);
    const gun = this.add.graphics();
    gunMount.add(gun);
    const muzzle = this.add.triangle(24, 0, 0, -5, 0, 5, 10, 0, 0xffe14d, 1);
    muzzle.setVisible(false);
    gunMount.add(muzzle);

    const doodleParts = [
      legsLeft,
      legsRight,
      pack,
      packStripe,
      doodleBody,
      head,
      helmet,
      goggles,
      gunMount,
    ];
    for (const part of doodleParts) part.setVisible(isJetpack);
    this.drawDoodleGun(gun, 'assault');

    // A bigger rig keeps the chunky Mini-Militia silhouette while the hitbox
    // stays at PLAYER_RADIUS, so only the artwork scales up.
    const rig = this.add.container(0, isJetpack ? 10 - 21 * 1.45 : 0);
    rig.setScale(isJetpack ? 1.45 : 1);
    rig.add(doodleParts);
    container.add(rig);

    if (isJetpack) {
      shadow.setY(10);
      shadow.setScale(1.5, 0.5);
      const nameY = -(PLAYER_RADIUS + 62);
      nameText.setY(nameY);
      nameBg.setY(nameY);
      nameAccent.setY(nameY + 11.5);
      hpBg.setY(nameY + 15);
      hpFill.setY(nameY + 15);
      fuelBg.setY(22);
      fuelFill.setY(22);
      offlineBadge.setY(40);
      respawnBadge.setY(40);
    }

    return {
      container,
      shadow,
      shieldRing,
      body,
      jetFlame,
      fuelBg,
      fuelFill,
      barrel,
      visor,
      legsLeft,
      legsRight,
      pack,
      doodleBody,
      head,
      helmet,
      goggles,
      gunMount,
      gun,
      muzzle,
      weapon: 'assault',
      lastFireCooldown: 0,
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
      lastScore: player.score,
      lastShieldCharges: player.shieldCharges ?? 0,
      lastShieldHp: player.shieldHp ?? 0,
      lastRapidMs: player.rapidMs ?? 0,
      lastDamageBoostMs: player.damageBoostMs ?? 0,
      trailTimer: 0,
      colorNum,
    };
  }

  override update(_time: number, deltaMs: number): void {
    // Clamped: a tab that was hidden returns one huge delta, which must not burst timers.
    const clampedDeltaMs = Math.max(0, Math.min(50, deltaMs));
    const dt = clampedDeltaMs / 1000;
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
      visual.gunMount.setRotation(visual.angle);

      if (visual.jetFlame.visible) {
        visual.jetFlame.setScale(1 + 0.22 * Math.sin(this.boilElapsed * 42));
      }

      if (visual.shieldRing.visible) {
        visual.shieldRing.setScale(1 + 0.08 * Math.sin(this.boilElapsed * 14));
      }

      const speed = Math.hypot(visual.vx, visual.vy);
      if (speed > 20 && visual.connected && visual.alive) {
        visual.trailTimer += clampedDeltaMs;
        if (visual.trailTimer >= 65) {
          visual.trailTimer = 0;
          this.spawnTrail(visual.container.x, visual.container.y, visual.colorNum);
        }
      }
    }

    for (const crate of this.weaponCrateVisuals.values()) {
      crate.container.y = crate.baseY + Math.sin(this.boilElapsed * 3.2) * 4;
    }

    for (const powerUpVisual of this.powerUpVisuals.values()) {
      powerUpVisual.gem.setAngle(45 + Math.sin(this.boilElapsed * 2.4) * 20);
      powerUpVisual.halo.setScale(1 + 0.14 * Math.sin(this.boilElapsed * 4.2));
    }

    // Delta-based smoothing: the same feel at 60, 120 or 144 Hz.
    const projectileAlpha = 1 - Math.exp(-32 * dt);
    for (const pv of this.projectileVisuals.values()) {
      const predX = pv.targetX + pv.vx * sinceSnap;
      const predY = pv.targetY + pv.vy * sinceSnap;
      pv.container.x = Phaser.Math.Linear(pv.container.x, predX, projectileAlpha);
      pv.container.y = Phaser.Math.Linear(pv.container.y, predY, projectileAlpha);
      if (pv.kind === 'bullet') {
        pv.container.setRotation(Math.atan2(pv.vy, pv.vx));
      } else {
        pv.core.setScale(1 + 0.2 * Math.sin(this.boilElapsed * 16));
      }
    }
  }
}
