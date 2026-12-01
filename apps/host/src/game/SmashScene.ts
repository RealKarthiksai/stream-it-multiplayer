import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  type GameSnapshot,
  type SmashFighterState,
} from '../../../../shared/types/index.js';
import { hostSoundEngine } from '../audio/SoundEngine.js';

interface SmashVisual {
  container: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Arc;
  visor: Phaser.GameObjects.Triangle;
  shield: Phaser.GameObjects.Arc;
  attackArc: Phaser.GameObjects.Arc;
  nameText: Phaser.GameObjects.Text;
  pctText: Phaser.GameObjects.Text;
  stockText: Phaser.GameObjects.Text;
}

function hexToNum(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

export class SmashScene extends Phaser.Scene {
  private readonly visuals = new Map<string, SmashVisual>();
  private readonly pickupSprites = new Map<string, Phaser.GameObjects.Container>();
  private readonly seenFx = new Set<string>();
  private platformsDrawn = false;
  private timerText!: Phaser.GameObjects.Text;
  private blastGraphics!: Phaser.GameObjects.Graphics;
  private latestSnapshot: GameSnapshot | null = null;
  private sceneCreated = false;

  constructor() {
    super('SmashScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    const g = this.add.graphics();
    g.fillStyle(0x100b13, 1);
    g.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
    g.fillStyle(0xf5c542, 0.11);
    g.fillCircle(600, 420, 210);
    g.fillStyle(0xff6b5a, 0.14);
    g.fillCircle(600, 420, 145);

    this.blastGraphics = this.add.graphics().setDepth(3);
    this.timerText = this.add.text(600, 32, '120', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '32px',
      color: '#F5C542',
      stroke: '#100B13',
      strokeThickness: 6,
    }).setOrigin(0.5, 0.5).setDepth(35);

    this.sceneCreated = true;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.visuals.clear();
      this.pickupSprites.clear();
    });

    if (this.latestSnapshot) {
      this.applySnapshot(this.latestSnapshot);
    }
  }

  private createVisual(f: SmashFighterState): SmashVisual {
    const color = hexToNum(f.colorHex);
    const container = this.add.container(f.x, f.y).setDepth(20);
    const body = this.add.circle(0, -20, 20, color, 1).setStrokeStyle(2.5, 0xf5efe0, 0.95);
    const visor = this.add.triangle(0, -20, 16, 0, 0, -7, 0, 7, 0x100b13, 0.92);
    const shield = this.add.circle(0, -20, 30, 0x2ec4b6, 0.2).setStrokeStyle(2.5, 0x2ec4b6, 0.95).setVisible(false);
    const attackArc = this.add.circle(24, -20, 22, 0xf5c542, 0.45).setVisible(false);

    const nameText = this.add.text(0, -56, f.name, {
      fontFamily: '"Bebas Neue", sans-serif',
      fontSize: '15px',
      color: '#F5EFE0',
      stroke: '#100B13',
      strokeThickness: 4,
    }).setOrigin(0.5, 0.5);

    const pctText = this.add.text(0, 16, '0%', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '18px',
      color: '#F5EFE0',
      stroke: '#100B13',
      strokeThickness: 4,
    }).setOrigin(0.5, 0.5);

    const stockText = this.add.text(0, 34, '●●●', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '11px',
      color: '#F5C542',
    }).setOrigin(0.5, 0.5);

    container.add([shield, attackArc, body, visor, nameText, pctText, stockText]);
    return { container, body, visor, shield, attackArc, nameText, pctText, stockText };
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.sceneCreated || !this.scene?.isActive() || !snapshot.smash) return;
    const sm = snapshot.smash;

    if (!this.platformsDrawn) {
      this.platformsDrawn = true;
      const g = this.add.graphics().setDepth(5);
      for (const plat of sm.platforms) {
        g.fillStyle(plat.passThrough ? 0x231927 : 0x18101c, 1);
        g.fillRect(plat.x, plat.y, plat.w, plat.h);
        g.lineStyle(plat.passThrough ? 2 : 3, plat.passThrough ? 0x2ec4b6 : 0xf5c542, 0.9);
        g.strokeRect(plat.x, plat.y, plat.w, plat.h);
      }
    }

    this.timerText.setText(sm.suddenDeath ? 'SUDDEN DEATH!' : String(sm.timeLeftSec));
    this.timerText.setColor(sm.suddenDeath ? '#E02835' : '#F5C542');

    this.blastGraphics.clear();
    if (sm.suddenDeath) {
      const m = Math.max(0, 40 - sm.blastMargin);
      this.blastGraphics.lineStyle(4, 0xe02835, 0.85);
      this.blastGraphics.strokeRect(m, m, ARENA_WIDTH - m * 2, ARENA_HEIGHT - m * 2);
    }

    const activeIds = new Set<string>();
    for (const f of sm.fighters) {
      activeIds.add(f.playerId);
      let vis = this.visuals.get(f.playerId);
      if (!vis) {
        vis = this.createVisual(f);
        this.visuals.set(f.playerId, vis);
      }
      vis.container.setVisible(f.stocks > 0 && f.respawnMs <= 0);
      vis.container.setPosition(f.x, f.y);
      vis.container.setAlpha(f.invulnMs > 0 ? 0.65 : 1);
      vis.visor.setScale(f.facing, 1);
      vis.shield.setVisible(f.shielding).setScale(Math.max(0.35, f.shieldHp / 100));
      vis.attackArc.setVisible(f.attackKind !== 'none' && f.attackKind !== 'dodge').setX(24 * f.facing);
      vis.pctText.setText(`${f.damagePct}%`);
      vis.pctText.setColor(
        f.damagePct >= 120 ? '#E02835' : f.damagePct >= 70 ? '#FF9E44' : '#F5EFE0'
      );
      vis.stockText.setText('●'.repeat(Math.max(0, f.stocks)));
    }
    for (const [id, vis] of this.visuals.entries()) {
      if (!activeIds.has(id)) {
        vis.container.destroy(true);
        this.visuals.delete(id);
      }
    }

    // Pickups
    const pkIds = new Set<string>();
    for (const pk of sm.pickups) {
      pkIds.add(pk.id);
      let sp = this.pickupSprites.get(pk.id);
      if (!sp) {
        sp = this.add.container(pk.x, pk.y).setDepth(14);
        const col =
          pk.kind === 'medkit' ? 0x57cc5a : pk.kind === 'bomb' ? 0xe02835 : 0xf5c542;
        const box = this.add.rectangle(0, 0, 26, 26, col, 1).setStrokeStyle(2, 0xf5efe0, 1);
        const lbl = this.add.text(0, 0, pk.kind.slice(0, 3).toUpperCase(), {
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#100B13',
        }).setOrigin(0.5, 0.5);
        sp.add([box, lbl]);
        this.pickupSprites.set(pk.id, sp);
      }
    }
    for (const [id, sp] of this.pickupSprites.entries()) {
      if (!pkIds.has(id)) {
        sp.destroy(true);
        this.pickupSprites.delete(id);
      }
    }

    for (const ev of sm.fx) {
      if (this.seenFx.has(ev.id)) continue;
      this.seenFx.add(ev.id);
      if (this.seenFx.size > 150) this.seenFx.clear();
      if (ev.kind === 'fatality') {
        this.cameras.main.shake(220, 0.01);
        hostSoundEngine.playFatality();
      } else if (ev.kind === 'heavy') {
        this.cameras.main.shake(100, 0.005);
        hostSoundEngine.playHit(true);
      } else if (ev.kind === 'hit') {
        hostSoundEngine.playHit(false);
      } else if (ev.kind === 'crate') {
        hostSoundEngine.playPickup();
      }
    }
  }
}
