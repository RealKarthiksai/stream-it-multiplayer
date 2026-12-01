import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  type GameSnapshot,
} from '../../../../shared/types/index.js';
import { hostSoundEngine } from '../audio/SoundEngine.js';

function hexToNum(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

export class RaidScene extends Phaser.Scene {
  private gfx!: Phaser.GameObjects.Graphics;
  private bossNameText!: Phaser.GameObjects.Text;
  private bossHpFill!: Phaser.GameObjects.Rectangle;
  private bossStaggerFill!: Phaser.GameObjects.Rectangle;
  private telegraphText!: Phaser.GameObjects.Text;
  private readonly heroLabels = new Map<string, Phaser.GameObjects.Text>();
  private readonly seenFx = new Set<string>();
  private latestSnapshot: GameSnapshot | null = null;
  private sceneCreated = false;

  constructor() {
    super('RaidScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    const bg = this.add.graphics();
    bg.fillStyle(0x100b13, 1);
    bg.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
    bg.fillStyle(0x1a121f, 1);
    bg.fillRect(36, 36, ARENA_WIDTH - 72, ARENA_HEIGHT - 72);
    bg.lineStyle(1, 0xf5c542, 0.08);
    for (let x = 84; x < ARENA_WIDTH - 36; x += 56) {
      bg.lineBetween(x, 36, x, ARENA_HEIGHT - 36);
    }
    for (let y = 84; y < ARENA_HEIGHT - 36; y += 56) {
      bg.lineBetween(36, y, ARENA_WIDTH - 36, y);
    }
    bg.lineStyle(2.5, 0xf5c542, 0.75);
    bg.strokeRect(36, 36, ARENA_WIDTH - 72, ARENA_HEIGHT - 72);

    this.gfx = this.add.graphics().setDepth(15);

    // Boss HP Top Bar
    this.add.rectangle(600, 56, 620, 20, 0x100b13, 0.95).setStrokeStyle(2, 0xf5c542, 0.95).setDepth(30);
    this.bossHpFill = this.add.rectangle(292, 56, 616, 16, 0xe02835, 1).setOrigin(0, 0.5).setDepth(31);
    this.add.rectangle(600, 74, 400, 8, 0x100b13, 0.9).setStrokeStyle(1, 0x2ec4b6, 0.8).setDepth(30);
    this.bossStaggerFill = this.add.rectangle(402, 74, 0, 6, 0xf5c542, 1).setOrigin(0, 0.5).setDepth(31);

    this.bossNameText = this.add.text(600, 28, 'EL PATRÓN MECH-TITAN', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '22px',
      color: '#F5C542',
      stroke: '#100B13',
      strokeThickness: 5,
    }).setOrigin(0.5, 0.5).setDepth(32);

    this.telegraphText = this.add.text(600, 102, '', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#F5EFE0',
      backgroundColor: '#C81D25',
      padding: { x: 10, y: 4 },
    }).setOrigin(0.5, 0.5).setDepth(33).setVisible(false);

    this.sceneCreated = true;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.heroLabels.clear();
    });

    if (this.latestSnapshot) {
      this.applySnapshot(this.latestSnapshot);
    }
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.sceneCreated || !this.scene?.isActive() || !snapshot.raid) return;
    const rd = snapshot.raid;
    const g = this.gfx;
    g.clear();

    // Update Boss HUD
    const hpRatio = Math.max(0, rd.boss.hp / Math.max(1, rd.boss.maxHp));
    this.bossHpFill.setSize(616 * hpRatio, 16);
    this.bossStaggerFill.setSize((396 * rd.boss.stagger) / 100, 6);
    this.bossNameText.setText(`${rd.boss.name} • PHASE ${rd.boss.phase}`);
    if (rd.boss.telegraphLabel) {
      this.telegraphText.setText(rd.boss.telegraphLabel).setVisible(true);
    } else {
      this.telegraphText.setVisible(false);
    }

    // Hazards (Mortars, Lasers, Heals, Stasis)
    for (const hz of rd.hazards) {
      if (hz.kind === 'mortar') {
        g.fillStyle(0xe02835, 0.16);
        g.fillCircle(hz.x, hz.y, hz.radius);
        g.lineStyle(2.5, 0xe02835, 0.9);
        g.strokeCircle(hz.x, hz.y, hz.radius);
        g.lineStyle(2, 0xf5c542, 0.9);
        g.strokeCircle(hz.x, hz.y, hz.radius * Math.max(0.05, hz.progress));
      } else if (hz.kind === 'laser') {
        const ang = hz.angle ?? 0;
        const len = hz.length ?? 900;
        g.lineStyle(22 * Math.max(0.25, hz.progress), 0xe02835, 0.35 + hz.progress * 0.5);
        g.lineBetween(hz.x, hz.y, hz.x + Math.cos(ang) * len, hz.y + Math.sin(ang) * len);
      } else if (hz.kind === 'heal') {
        g.fillStyle(0x57cc5a, 0.16);
        g.fillCircle(hz.x, hz.y, hz.radius);
        g.lineStyle(2, 0x57cc5a, 0.85);
        g.strokeCircle(hz.x, hz.y, hz.radius);
      } else if (hz.kind === 'stasis') {
        g.fillStyle(0x2ec4b6, 0.16);
        g.fillCircle(hz.x, hz.y, hz.radius);
      }
    }

    // Deployables
    for (const dep of rd.deployables) {
      const col = hexToNum(dep.colorHex);
      g.fillStyle(col, 0.9);
      g.fillRect(dep.x - 14, dep.y - 14, 28, 28);
      g.lineStyle(2, 0xf5efe0, 1);
      g.strokeRect(dep.x - 14, dep.y - 14, 28, 28);
    }

    // Giant Mech-Titan Boss
    const bossCol = rd.boss.phase === 3 ? 0xe02835 : rd.boss.phase === 2 ? 0xff6b5a : 0xf5c542;
    if (rd.boss.shielded) {
      g.lineStyle(4, 0x2ec4b6, 0.95);
      g.strokeCircle(rd.boss.x, rd.boss.y, 70);
    }
    g.fillStyle(0x1f1224, 1);
    g.fillCircle(rd.boss.x, rd.boss.y, 54);
    g.lineStyle(4, bossCol, 1);
    g.strokeCircle(rd.boss.x, rd.boss.y, 54);
    g.fillStyle(rd.boss.staggeredMs > 0 ? 0xf5c542 : bossCol, 0.85);
    g.fillCircle(rd.boss.x, rd.boss.y, 24);
    g.lineStyle(6, 0xf5efe0, 0.9);
    g.lineBetween(
      rd.boss.x,
      rd.boss.y,
      rd.boss.x + Math.cos(rd.boss.angle) * 64,
      rd.boss.y + Math.sin(rd.boss.angle) * 64
    );

    // Heroes
    const activeHeroIds = new Set<string>();
    for (const hero of rd.heroes) {
      activeHeroIds.add(hero.playerId);
      const col = hexToNum(hero.colorHex);
      if (hero.shieldActiveMs > 0) {
        g.lineStyle(3, 0xf5c542, 0.95);
        g.strokeCircle(hero.x, hero.y, 32);
      }
      g.fillStyle(col, hero.downed ? 0.35 : 1);
      g.fillCircle(hero.x, hero.y, 20);
      g.lineStyle(2.5, hero.downed ? 0xe02835 : 0xf5efe0, 0.95);
      g.strokeCircle(hero.x, hero.y, 20);

      // HP mini bar
      const hr = Math.max(0, hero.hp / Math.max(1, hero.maxHp));
      g.fillStyle(0x100b13, 0.9);
      g.fillRect(hero.x - 22, hero.y - 32, 44, 5);
      g.fillStyle(hero.downed ? 0xe02835 : 0x57cc5a, 1);
      g.fillRect(hero.x - 22, hero.y - 32, 44 * hr, 5);

      let lbl = this.heroLabels.get(hero.playerId);
      if (!lbl) {
        lbl = this.add.text(hero.x, hero.y - 44, '', {
          fontFamily: '"Bebas Neue", sans-serif',
          fontSize: '13px',
          color: '#F5EFE0',
          stroke: '#100B13',
          strokeThickness: 3,
        }).setOrigin(0.5, 0.5).setDepth(25);
        this.heroLabels.set(hero.playerId, lbl);
      }
      lbl.setPosition(hero.x, hero.y - 44);
      lbl.setText(
        hero.downed
          ? `DOWN (${hero.reviveProgress}%)`
          : `${hero.name} [${hero.classId.slice(0, 3).toUpperCase()}]`
      );
    }
    for (const [id, lbl] of this.heroLabels.entries()) {
      if (!activeHeroIds.has(id)) {
        lbl.destroy();
        this.heroLabels.delete(id);
      }
    }

    // Projectiles
    for (const p of rd.projectiles) {
      g.fillStyle(hexToNum(p.colorHex), 1);
      g.fillCircle(p.x, p.y, p.radius);
    }

    for (const ev of rd.fx) {
      if (this.seenFx.has(ev.id)) continue;
      this.seenFx.add(ev.id);
      if (this.seenFx.size > 150) this.seenFx.clear();
      if (ev.kind === 'heavy' || ev.kind === 'super') hostSoundEngine.playHit(true);
      else if (ev.kind === 'hit') hostSoundEngine.playHit(false);
      else if (ev.kind === 'crate') hostSoundEngine.playPickup();
    }
  }
}
