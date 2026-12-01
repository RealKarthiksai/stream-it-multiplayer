import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  type BlitzColorId,
  type GameSnapshot,
} from '../../../../shared/types/index.js';
import { hostSoundEngine } from '../audio/SoundEngine.js';

const COLOR_HEX: Record<BlitzColorId, number> = {
  RED: 0xe02835,
  GOLD: 0xf5c542,
  TEAL: 0x2ec4b6,
  VIOLET: 0x9d5cff,
};

const COLOR_STR: Record<BlitzColorId, string> = {
  RED: '#E02835',
  GOLD: '#F5C542',
  TEAL: '#2EC4B6',
  VIOLET: '#9D5CFF',
};

function hexToNum(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

export class BlitzScene extends Phaser.Scene {
  private gfx!: Phaser.GameObjects.Graphics;
  private roundText!: Phaser.GameObjects.Text;
  private timerText!: Phaser.GameObjects.Text;
  private promptText!: Phaser.GameObjects.Text;
  private subText!: Phaser.GameObjects.Text;
  private centerShowText!: Phaser.GameObjects.Text;
  private rowLabels: Phaser.GameObjects.Text[] = [];
  private rowStatuses: Phaser.GameObjects.Text[] = [];
  private latestSnapshot: GameSnapshot | null = null;
  private sceneCreated = false;
  private lastGo = false;
  private lastPhase = '';

  constructor() {
    super('BlitzScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    const bg = this.add.graphics();
    bg.fillStyle(0x100b13, 1);
    bg.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
    bg.lineStyle(3, 0xf5c542, 0.75);
    bg.strokeRect(28, 28, ARENA_WIDTH - 56, ARENA_HEIGHT - 56);

    this.gfx = this.add.graphics().setDepth(10);

    this.roundText = this.add.text(56, 48, 'ROUND 1 / 8', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '18px',
      fontStyle: 'bold',
      color: '#F5C542',
    }).setDepth(30);

    this.timerText = this.add.text(ARENA_WIDTH - 56, 48, '7S', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '36px',
      color: '#F5EFE0',
    }).setOrigin(1, 0).setDepth(30);

    this.promptText = this.add.text(600, 96, '', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '44px',
      color: '#F5C542',
      stroke: '#100B13',
      strokeThickness: 7,
    }).setOrigin(0.5, 0.5).setDepth(30);

    this.subText = this.add.text(600, 142, '', {
      fontFamily: '"Plus Jakarta Sans", sans-serif',
      fontSize: '18px',
      fontStyle: 'bold',
      color: '#F5EFE0',
    }).setOrigin(0.5, 0.5).setDepth(30);

    this.centerShowText = this.add.text(600, 275, '', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '84px',
      color: '#F5EFE0',
      stroke: '#100B13',
      strokeThickness: 10,
    }).setOrigin(0.5, 0.5).setDepth(32);

    this.sceneCreated = true;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.rowLabels = [];
      this.rowStatuses = [];
    });

    if (this.latestSnapshot) this.applySnapshot(this.latestSnapshot);
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.sceneCreated || !this.scene?.isActive() || !snapshot.blitz) return;
    const bz = snapshot.blitz;
    const g = this.gfx;
    g.clear();

    this.roundText.setText(`ROUND ${bz.round} / ${bz.totalRounds} • ${bz.miniKind.toUpperCase()}`);
    this.timerText.setText(`${bz.timeLeftSec}S`);
    this.promptText.setText(bz.promptBanner);
    this.subText.setText(bz.subBanner);

    if (bz.phase !== this.lastPhase) {
      this.lastPhase = bz.phase;
      if (bz.phase === 'active') hostSoundEngine.playPickup();
    }
    if (bz.quickDrawGo && !this.lastGo) {
      this.lastGo = true;
      hostSoundEngine.playSuper();
    } else if (!bz.quickDrawGo) {
      this.lastGo = false;
    }

    // Center Microgame Showcase Stage
    g.fillStyle(0x1b1220, 0.96);
    g.fillRoundedRect(120, 180, 960, 185, 16);
    g.lineStyle(2.5, 0xf5c542, 0.65);
    g.strokeRoundedRect(120, 180, 960, 185, 16);

    if (bz.miniKind === 'quick-draw') {
      const col = bz.quickDrawGo ? 0x57cc5a : 0xe02835;
      g.fillStyle(col, 0.24);
      g.fillRoundedRect(124, 184, 952, 177, 14);
      this.centerShowText
        .setText(bz.quickDrawGo ? 'DRAW!!' : 'HOLD STEADY...')
        .setColor(bz.quickDrawGo ? '#57CC5A' : '#FF6B5A')
        .setFontSize(bz.quickDrawGo ? 92 : 56)
        .setVisible(true);
    } else if (bz.miniKind === 'red-light') {
      const lightCol =
        bz.redLightState === 'green'
          ? 0x57cc5a
          : bz.redLightState === 'warning'
            ? 0xf5c542
            : 0xe02835;
      g.fillStyle(lightCol, 0.9);
      g.fillCircle(240, 272, 54);
      g.lineStyle(4, 0xf5efe0, 1);
      g.strokeCircle(240, 272, 54);
      this.centerShowText
        .setText(
          bz.redLightState === 'green'
            ? 'GREEN — RUN!'
            : bz.redLightState === 'warning'
              ? 'WARNING!!'
              : 'RED — FREEZE!'
        )
        .setColor(bz.redLightState === 'green' ? '#57CC5A' : bz.redLightState === 'warning' ? '#F5C542' : '#E02835')
        .setFontSize(60)
        .setX(660)
        .setVisible(true);
    } else if (bz.miniKind === 'bomb-defuse') {
      this.centerShowText
        .setX(600)
        .setText(
          bz.bombTargetColor
            ? `SAFE WIRE WAS ${bz.bombTargetColor}`
            : `ASK ${bz.bombDecoderName?.toUpperCase() ?? 'DECODER'}!`
        )
        .setColor(bz.bombTargetColor ? COLOR_STR[bz.bombTargetColor] : '#F5C542')
        .setFontSize(46)
        .setVisible(true);

      const colors: BlitzColorId[] = ['RED', 'GOLD', 'TEAL', 'VIOLET'];
      colors.forEach((c, idx) => {
        const wx = 310 + idx * 195;
        g.fillStyle(COLOR_HEX[c], 1);
        g.fillRoundedRect(wx - 68, 315, 136, 26, 6);
      });
    } else if (bz.miniKind === 'color-trap') {
      this.centerShowText
        .setX(600)
        .setText(bz.colorTrapWord)
        .setColor(COLOR_STR[bz.colorTrapInk])
        .setFontSize(84)
        .setVisible(true);
    } else {
      this.centerShowText
        .setX(600)
        .setText('MASH TO 100%!!')
        .setColor('#F5C542')
        .setFontSize(62)
        .setVisible(true);
    }

    // Live Standings & Race Bars
    const visible = bz.standings.slice(0, 8);
    while (this.rowLabels.length < visible.length) {
      this.rowLabels.push(
        this.add.text(0, 0, '', {
          fontFamily: '"Bebas Neue", sans-serif',
          fontSize: '18px',
          color: '#F5EFE0',
        }).setDepth(30)
      );
      this.rowStatuses.push(
        this.add.text(0, 0, '', {
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '12px',
          fontStyle: 'bold',
          color: '#F5C542',
        }).setOrigin(1, 0.5).setDepth(30)
      );
    }

    const startY = 392;
    const rowH = 34;
    visible.forEach((p, idx) => {
      const y = startY + idx * rowH;
      const col = hexToNum(p.colorHex);
      g.fillStyle(0x1a1220, 0.9);
      g.fillRoundedRect(120, y, 960, 26, 6);
      if (p.roundProgress > 0) {
        g.fillStyle(col, 0.85);
        g.fillRoundedRect(320, y + 4, Math.max(8, (540 * p.roundProgress) / 100), 18, 4);
      }
      g.lineStyle(1.5, col, 0.65);
      g.strokeRoundedRect(120, y, 960, 26, 6);

      this.rowLabels[idx]!
        .setPosition(136, y + 3)
        .setText(`#${idx + 1} ${p.name} (${p.score} PTS)`)
        .setVisible(true);
      this.rowStatuses[idx]!
        .setPosition(1062, y + 13)
        .setText(p.statusText)
        .setColor(p.eliminated ? '#E02835' : '#F5C542')
        .setVisible(true);
    });

    for (let i = visible.length; i < this.rowLabels.length; i++) {
      this.rowLabels[i]!.setVisible(false);
      this.rowStatuses[i]!.setVisible(false);
    }
  }
}
