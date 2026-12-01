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

export class MoleScene extends Phaser.Scene {
  private gfx!: Phaser.GameObjects.Graphics;
  private bannerText!: Phaser.GameObjects.Text;
  private taskText!: Phaser.GameObjects.Text;
  private playerLabels = new Map<string, Phaser.GameObjects.Text>();
  private stationLabels: Phaser.GameObjects.Text[] = [];
  private latestSnapshot: GameSnapshot | null = null;
  private sceneCreated = false;
  private lastBanner = '';

  constructor() {
    super('MoleScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    const bg = this.add.graphics();
    bg.fillStyle(0x100b13, 1);
    bg.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
    bg.fillStyle(0x19121e, 1);
    bg.fillRect(42, 42, ARENA_WIDTH - 84, ARENA_HEIGHT - 84);
    bg.lineStyle(2.5, 0x2ec4b6, 0.75);
    bg.strokeRect(42, 42, ARENA_WIDTH - 84, ARENA_HEIGHT - 84);

    // Center Emergency Meeting Table
    bg.fillStyle(0x281927, 1);
    bg.fillCircle(600, 360, 72);
    bg.lineStyle(3, 0xe02835, 0.85);
    bg.strokeCircle(600, 360, 72);

    this.add.text(600, 360, 'MEETING\nBELL', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '12px',
      fontStyle: 'bold',
      align: 'center',
      color: '#F5EFE0',
    }).setOrigin(0.5, 0.5).setDepth(12);

    this.gfx = this.add.graphics().setDepth(20);

    this.bannerText = this.add.text(600, 22, 'SYNDICATE MOLE', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '28px',
      color: '#F5C542',
      stroke: '#100B13',
      strokeThickness: 5,
    }).setOrigin(0.5, 0.5).setDepth(35);

    this.taskText = this.add.text(600, 694, 'HEIST PROGRESS: 0 / 8', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '14px',
      fontStyle: 'bold',
      color: '#57CC5A',
    }).setOrigin(0.5, 0.5).setDepth(35);

    this.sceneCreated = true;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.playerLabels.clear();
      this.stationLabels = [];
    });

    if (this.latestSnapshot) this.applySnapshot(this.latestSnapshot);
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.sceneCreated || !this.scene?.isActive() || !snapshot.mole) return;
    const ml = snapshot.mole;
    const g = this.gfx;
    g.clear();

    this.bannerText.setText(
      ml.phase === 'meeting'
        ? `EMERGENCY VOTE (${ml.timeLeftSec}S) — ${ml.bannerText}`
        : ml.bannerText
    );
    if (ml.bannerText !== this.lastBanner) {
      this.lastBanner = ml.bannerText;
      if (ml.bannerText.includes('SABOTAGED') || ml.bannerText.includes('EJECTED')) {
        hostSoundEngine.playHit(true);
      } else if (ml.bannerText.includes('COMPLETED')) {
        hostSoundEngine.playPickup();
      }
    }

    this.taskText.setText(`SYNDICATE TASK PROGRESS: ${ml.taskProgress} / ${ml.taskGoal}`);

    // Draw Stations
    while (this.stationLabels.length < ml.stations.length) {
      this.stationLabels.push(
        this.add.text(0, 0, '', {
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#2EC4B6',
        }).setOrigin(0.5, 0.5).setDepth(22)
      );
    }

    ml.stations.forEach((st, idx) => {
      g.fillStyle(0x162b2d, 0.95);
      g.fillRoundedRect(st.x - 42, st.y - 26, 84, 52, 8);
      g.lineStyle(2, 0x2ec4b6, 0.9);
      g.strokeRoundedRect(st.x - 42, st.y - 26, 84, 52, 8);
      this.stationLabels[idx]!.setPosition(st.x, st.y - 38).setText(st.label);
    });

    // Draw Fallen Bodies
    for (const b of ml.bodies) {
      g.fillStyle(0xe02835, 0.85);
      g.fillCircle(b.x, b.y, 18);
      g.lineStyle(2, 0xf5c542, 1);
      g.strokeCircle(b.x, b.y, 24);
    }

    // Draw Players
    const activeIds = new Set<string>();
    for (const p of ml.players) {
      activeIds.add(p.playerId);
      const col = hexToNum(p.colorHex);
      g.fillStyle(col, p.alive ? 1 : 0.25);
      g.fillCircle(p.x, p.y, 20);
      g.lineStyle(2.5, p.alive ? 0xf5efe0 : 0xe02835, 0.9);
      g.strokeCircle(p.x, p.y, 20);

      let lbl = this.playerLabels.get(p.playerId);
      if (!lbl) {
        lbl = this.add.text(p.x, p.y - 30, '', {
          fontFamily: '"Bebas Neue", sans-serif',
          fontSize: '14px',
          color: '#F5EFE0',
          stroke: '#100B13',
          strokeThickness: 4,
        }).setOrigin(0.5, 0.5).setDepth(30);
        this.playerLabels.set(p.playerId, lbl);
      }
      lbl.setPosition(p.x, p.y - 30);
      const vCount = ml.votes[p.playerId] ?? 0;
      lbl.setText(
        ml.phase === 'meeting'
          ? `${p.name} ${p.hasVoted ? '✓' : '...'} (${vCount})`
          : p.alive
            ? p.name
            : `${p.name} [OUT]`
      );
    }
    for (const [id, lbl] of this.playerLabels.entries()) {
      if (!activeIds.has(id)) {
        lbl.destroy();
        this.playerLabels.delete(id);
      }
    }

    // Sabotage Lights Out Dimming Overlay
    if (ml.lightsOutMs > 0) {
      g.fillStyle(0x050308, 0.72);
      g.fillRect(42, 42, ARENA_WIDTH - 84, ARENA_HEIGHT - 84);
    }
  }
}
