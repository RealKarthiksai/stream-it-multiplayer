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

export class TableScene extends Phaser.Scene {
  private gfx!: Phaser.GameObjects.Graphics;
  private bannerText!: Phaser.GameObjects.Text;
  private timerText!: Phaser.GameObjects.Text;
  private claimText!: Phaser.GameObjects.Text;
  private seatTexts: Phaser.GameObjects.Text[] = [];
  private latestSnapshot: GameSnapshot | null = null;
  private sceneCreated = false;
  private lastBanner = '';

  constructor() {
    super('TableScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    const bg = this.add.graphics();
    bg.fillStyle(0x100b13, 1);
    bg.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Luxury Underground Velvet Felt Table
    bg.fillStyle(0x2e1f16, 1);
    bg.fillEllipse(600, 375, 860, 460);
    bg.lineStyle(6, 0xf5c542, 0.85);
    bg.strokeEllipse(600, 375, 860, 460);
    bg.fillStyle(0x11362a, 1);
    bg.fillEllipse(600, 375, 790, 395);
    bg.lineStyle(2, 0xf5c542, 0.35);
    bg.strokeEllipse(600, 375, 740, 350);

    this.gfx = this.add.graphics().setDepth(15);

    this.bannerText = this.add.text(600, 44, 'VICE TABLE', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '36px',
      color: '#F5C542',
      stroke: '#100B13',
      strokeThickness: 6,
    }).setOrigin(0.5, 0.5).setDepth(30);

    this.timerText = this.add.text(600, 320, '15S', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '54px',
      color: '#F5EFE0',
      stroke: '#100B13',
      strokeThickness: 7,
    }).setOrigin(0.5, 0.5).setDepth(30);

    this.claimText = this.add.text(600, 388, '', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '18px',
      fontStyle: 'bold',
      color: '#F5C542',
      backgroundColor: '#100B13',
      padding: { x: 14, y: 8 },
    }).setOrigin(0.5, 0.5).setDepth(30).setVisible(false);

    this.sceneCreated = true;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.seatTexts = [];
    });

    if (this.latestSnapshot) this.applySnapshot(this.latestSnapshot);
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.sceneCreated || !this.scene?.isActive() || !snapshot.table) return;
    const tb = snapshot.table;
    const g = this.gfx;
    g.clear();

    this.bannerText.setText(tb.bannerText);
    if (tb.bannerText !== this.lastBanner) {
      this.lastBanner = tb.bannerText;
      if (tb.bannerText.includes('BLUFF EXPOSED') || tb.bannerText.includes('LOSES A CARD')) {
        hostSoundEngine.playHit(true);
      } else if (tb.bannerText.includes('CLAIMS')) {
        hostSoundEngine.playPickup();
      }
    }

    this.timerText.setText(`${tb.timeLeftSec}S`);
    if (tb.pendingClaim) {
      const targetStr = tb.pendingClaim.targetName ? ` → ${tb.pendingClaim.targetName}` : '';
      this.claimText
        .setText(
          `${tb.pendingClaim.actorName.toUpperCase()} CLAIMS ${
            tb.pendingClaim.claimedRole ?? 'CLEAN INCOME'
          }${targetStr}`
        )
        .setVisible(true);
    } else {
      this.claimText.setVisible(false);
    }

    while (this.seatTexts.length < tb.seats.length) {
      this.seatTexts.push(
        this.add.text(0, 0, '', {
          fontFamily: '"Bebas Neue", sans-serif',
          fontSize: '17px',
          align: 'center',
          color: '#F5EFE0',
        }).setOrigin(0.5, 0.5).setDepth(30)
      );
    }

    const total = tb.seats.length;
    tb.seats.forEach((seat, idx) => {
      const ang = (idx / Math.max(1, total)) * Math.PI * 2 - Math.PI / 2;
      const sx = 600 + Math.cos(ang) * 475;
      const sy = 375 + Math.sin(ang) * 268;
      const isTurn = seat.playerId === tb.turnPlayerId;
      const col = hexToNum(seat.colorHex);

      g.fillStyle(seat.alive ? 0x1a1220 : 0x100b13, seat.alive ? 0.95 : 0.55);
      g.fillRoundedRect(sx - 84, sy - 42, 168, 84, 10);
      g.lineStyle(isTurn ? 4 : 2, isTurn ? 0xf5c542 : col, seat.alive ? 0.95 : 0.3);
      g.strokeRoundedRect(sx - 84, sy - 42, 168, 84, 10);

      // Draw secret card pips
      for (let c = 0; c < seat.cardsLeft; c++) {
        g.fillStyle(0xc81d25, 1);
        g.fillRoundedRect(sx - 24 + c * 26, sy + 14, 18, 22, 3);
        g.lineStyle(1.5, 0xf5c542, 0.9);
        g.strokeRoundedRect(sx - 24 + c * 26, sy + 14, 18, 22, 3);
      }

      this.seatTexts[idx]!
        .setPosition(sx, sy - 14)
        .setText(
          `${seat.name}\n$${seat.cash.toLocaleString('en-US')} • ${seat.lastMove}`
        )
        .setAlpha(seat.alive ? 1 : 0.4)
        .setVisible(true);
    });

    for (let i = total; i < this.seatTexts.length; i++) {
      this.seatTexts[i]!.setVisible(false);
    }
  }
}
