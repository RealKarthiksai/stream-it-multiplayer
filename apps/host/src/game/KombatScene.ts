import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  type GameSnapshot,
  type KombatFighterState,
} from '../../../../shared/types/index.js';
import { hostSoundEngine } from '../audio/SoundEngine.js';

interface FighterRig {
  root: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Ellipse;
  aura: Phaser.GameObjects.Arc;
  backArm: Phaser.GameObjects.Rectangle;
  backLeg: Phaser.GameObjects.Rectangle;
  torso: Phaser.GameObjects.Rectangle;
  chestStripe: Phaser.GameObjects.Rectangle;
  head: Phaser.GameObjects.Arc;
  visor: Phaser.GameObjects.Rectangle;
  frontLeg: Phaser.GameObjects.Rectangle;
  frontArm: Phaser.GameObjects.Rectangle;
  weaponGlow: Phaser.GameObjects.Rectangle;
  shieldDome: Phaser.GameObjects.Arc;
  comboText: Phaser.GameObjects.Text;
}

function hexToNum(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

export class KombatScene extends Phaser.Scene {
  private readonly rigs = new Map<string, FighterRig>();
  private readonly projSprites = new Map<string, Phaser.GameObjects.Container>();
  private readonly seenFxIds = new Set<string>();

  private hpLeftFill!: Phaser.GameObjects.Rectangle;
  private hpLeftTrail!: Phaser.GameObjects.Rectangle;
  private hpRightFill!: Phaser.GameObjects.Rectangle;
  private hpRightTrail!: Phaser.GameObjects.Rectangle;
  private meterLeftFill!: Phaser.GameObjects.Rectangle;
  private meterRightFill!: Phaser.GameObjects.Rectangle;
  private nameLeftText!: Phaser.GameObjects.Text;
  private nameRightText!: Phaser.GameObjects.Text;
  private roundsLeftText!: Phaser.GameObjects.Text;
  private roundsRightText!: Phaser.GameObjects.Text;
  private timerText!: Phaser.GameObjects.Text;
  private bannerText!: Phaser.GameObjects.Text;
  private modifierBadge!: Phaser.GameObjects.Text;
  private finishPromptText!: Phaser.GameObjects.Text;

  private latestSnapshot: GameSnapshot | null = null;
  private sceneCreated = false;
  private lastBanner = '';

  constructor() {
    super('KombatScene');
  }

  create(): void {
    this.cameras.main.setScroll(0, 0);
    this.drawStage();
    this.createArcadeHud();
    this.sceneCreated = true;

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.sceneCreated = false;
      this.rigs.clear();
      this.projSprites.clear();
    });

    if (this.latestSnapshot) {
      this.applySnapshot(this.latestSnapshot);
    }
  }

  private drawStage(): void {
    const g = this.add.graphics();

    // Vice Dusk rooftop sky gradient bands
    g.fillStyle(0x100b13, 1);
    g.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
    g.fillStyle(0x1f1124, 1);
    g.fillRect(0, 140, ARENA_WIDTH, 260);
    g.fillStyle(0x2f1526, 0.85);
    g.fillRect(0, 320, ARENA_WIDTH, 280);

    // Horizon sunset moon
    g.fillStyle(0xf5c542, 0.14);
    g.fillCircle(600, 340, 160);
    g.fillStyle(0xff6b5a, 0.18);
    g.fillCircle(600, 340, 115);

    // Distant Miami Vice skyline blocks
    const buildings = [
      { x: 30, w: 90, h: 250 },
      { x: 135, w: 72, h: 310 },
      { x: 220, w: 110, h: 210 },
      { x: 360, w: 80, h: 290 },
      { x: 760, w: 96, h: 280 },
      { x: 875, w: 115, h: 220 },
      { x: 1005, w: 82, h: 325 },
      { x: 1100, w: 80, h: 245 },
    ];
    for (const b of buildings) {
      g.fillStyle(0x130c18, 0.96);
      g.fillRect(b.x, 596 - b.h, b.w, b.h);
      g.lineStyle(1.5, 0xf5c542, 0.2);
      g.strokeRect(b.x, 596 - b.h, b.w, b.h);
    }

    // Rooftop combat deck & glowing helipad floor
    g.fillStyle(0x18101c, 1);
    g.fillRect(0, 596, ARENA_WIDTH, ARENA_HEIGHT - 596);
    g.lineStyle(3, 0xf5c542, 0.85);
    g.lineBetween(40, 596, ARENA_WIDTH - 40, 596);

    g.lineStyle(1, 0xff6b5a, 0.25);
    for (let x = 80; x <= 1120; x += 65) {
      g.lineBetween(x, 596, x + (x - 600) * 0.25, 720);
    }

    // Corner wall markers
    g.lineStyle(2, 0xe02835, 0.55);
    g.lineBetween(56, 170, 56, 596);
    g.lineBetween(ARENA_WIDTH - 56, 170, ARENA_WIDTH - 56, 596);
  }

  private createArcadeHud(): void {
    const hudDepth = 40;
    const barW = 420;
    const barH = 26;

    // Left HP frame
    this.add.rectangle(70 + barW / 2, 46, barW + 6, barH + 6, 0x100b13, 0.92)
      .setStrokeStyle(2, 0xf5c542, 0.9)
      .setDepth(hudDepth);
    this.hpLeftTrail = this.add.rectangle(70, 46, barW, barH, 0xf5efe0, 0.65)
      .setOrigin(0, 0.5)
      .setDepth(hudDepth + 1);
    this.hpLeftFill = this.add.rectangle(70, 46, barW, barH, 0xe02835, 1)
      .setOrigin(0, 0.5)
      .setDepth(hudDepth + 2);

    // Right HP frame (anchored right)
    this.add.rectangle(1130 - barW / 2, 46, barW + 6, barH + 6, 0x100b13, 0.92)
      .setStrokeStyle(2, 0xf5c542, 0.9)
      .setDepth(hudDepth);
    this.hpRightTrail = this.add.rectangle(1130, 46, barW, barH, 0xf5efe0, 0.65)
      .setOrigin(1, 0.5)
      .setDepth(hudDepth + 1);
    this.hpRightFill = this.add.rectangle(1130, 46, barW, barH, 0x2ec4b6, 1)
      .setOrigin(1, 0.5)
      .setDepth(hudDepth + 2);

    this.nameLeftText = this.add.text(70, 16, 'P1', {
      fontFamily: '"Bebas Neue", sans-serif',
      fontSize: '20px',
      color: '#F5EFE0',
    }).setDepth(hudDepth + 3);

    this.nameRightText = this.add.text(1130, 16, 'P2', {
      fontFamily: '"Bebas Neue", sans-serif',
      fontSize: '20px',
      color: '#F5EFE0',
    }).setOrigin(1, 0).setDepth(hudDepth + 3);

    this.roundsLeftText = this.add.text(490, 16, '○○', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '18px',
      color: '#F5C542',
    }).setOrigin(1, 0).setDepth(hudDepth + 3);

    this.roundsRightText = this.add.text(710, 16, '○○', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '18px',
      color: '#F5C542',
    }).setOrigin(0, 0).setDepth(hudDepth + 3);

    // Timer box
    this.add.rectangle(600, 46, 86, 54, 0x100b13, 0.95)
      .setStrokeStyle(2.5, 0xf5c542, 1)
      .setDepth(hudDepth + 2);
    this.timerText = this.add.text(600, 46, '99', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '34px',
      color: '#F5C542',
    }).setOrigin(0.5, 0.5).setDepth(hudDepth + 3);

    // Bottom EX Super Meters
    this.add.rectangle(70 + 160, 686, 324, 14, 0x100b13, 0.92)
      .setStrokeStyle(1.5, 0xf5c542, 0.7)
      .setDepth(hudDepth);
    this.meterLeftFill = this.add.rectangle(72, 686, 0, 10, 0xf5c542, 1)
      .setOrigin(0, 0.5)
      .setDepth(hudDepth + 1);

    this.add.rectangle(1130 - 160, 686, 324, 14, 0x100b13, 0.92)
      .setStrokeStyle(1.5, 0xf5c542, 0.7)
      .setDepth(hudDepth);
    this.meterRightFill = this.add.rectangle(1128, 686, 0, 10, 0xf5c542, 1)
      .setOrigin(1, 0.5)
      .setDepth(hudDepth + 1);

    this.add.text(70, 666, 'EX OVERDRIVE METER', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '10px',
      color: '#B9ABA0',
    }).setDepth(hudDepth + 2);

    this.add.text(1130, 666, 'EX OVERDRIVE METER', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '10px',
      color: '#B9ABA0',
    }).setOrigin(1, 0).setDepth(hudDepth + 2);

    this.modifierBadge = this.add.text(600, 92, '', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#100B13',
      backgroundColor: '#F5C542',
      padding: { x: 10, y: 4 },
    }).setOrigin(0.5, 0.5).setDepth(hudDepth + 5).setVisible(false);

    this.bannerText = this.add.text(600, 225, '', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '64px',
      color: '#F5C542',
      stroke: '#100B13',
      strokeThickness: 9,
    }).setOrigin(0.5, 0.5).setDepth(50).setVisible(false);

    this.finishPromptText = this.add.text(600, 295, '', {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '20px',
      fontStyle: 'bold',
      color: '#F5EFE0',
      backgroundColor: '#C81D25',
      padding: { x: 14, y: 8 },
    }).setOrigin(0.5, 0.5).setDepth(50).setVisible(false);
  }

  private createRig(fighter: KombatFighterState): FighterRig {
    const color = hexToNum(fighter.colorHex);
    const root = this.add.container(fighter.x, fighter.y).setDepth(20);
    const shadow = this.add.ellipse(0, 2, 68, 16, 0x000000, 0.55);
    const aura = this.add.circle(0, -64, 52, color, 0.14);

    const backLeg = this.add.rectangle(-10, -24, 14, 44, 0x1a1220, 1).setStrokeStyle(2, color, 0.85);
    const frontLeg = this.add.rectangle(10, -24, 14, 44, 0x26192c, 1).setStrokeStyle(2, 0xf5efe0, 0.85);
    const backArm = this.add.rectangle(-16, -78, 13, 38, color, 0.85).setStrokeStyle(1.5, 0x100b13, 1);
    const torso = this.add.rectangle(0, -72, 34, 52, color, 1).setStrokeStyle(2.5, 0xf5efe0, 0.95);
    const chestStripe = this.add.rectangle(0, -72, 10, 44, 0xf5c542, 0.9);
    const head = this.add.circle(0, -112, 17, 0xf5efe0, 1).setStrokeStyle(2.5, color, 1);
    const visor = this.add.rectangle(7, -114, 15, 7, 0x100b13, 0.95);
    const frontArm = this.add.rectangle(18, -76, 14, 40, color, 1).setStrokeStyle(2, 0xf5efe0, 0.95);
    const weaponGlow = this.add.rectangle(30, -76, 26, 10, 0xf5c542, 0).setOrigin(0, 0.5);
    const shieldDome = this.add.circle(0, -66, 56, 0x2ec4b6, 0.18).setStrokeStyle(3, 0x2ec4b6, 0.95).setVisible(false);

    const comboText = this.add.text(0, -155, '', {
      fontFamily: '"Anton", sans-serif',
      fontSize: '20px',
      color: '#F5C542',
      stroke: '#100B13',
      strokeThickness: 5,
    }).setOrigin(0.5, 0.5);

    root.add([
      shadow,
      aura,
      backLeg,
      backArm,
      torso,
      chestStripe,
      frontLeg,
      head,
      visor,
      frontArm,
      weaponGlow,
      shieldDome,
      comboText,
    ]);

    return {
      root,
      shadow,
      aura,
      backArm,
      backLeg,
      torso,
      chestStripe,
      head,
      visor,
      frontLeg,
      frontArm,
      weaponGlow,
      shieldDome,
      comboText,
    };
  }

  private poseRig(rig: FighterRig, f: KombatFighterState): void {
    rig.root.setPosition(f.x, f.y);
    const dir = f.facing;
    rig.torso.setScale(dir, 1);
    rig.visor.setX(7 * dir);

    // Reset base pose
    let torsoY = -72;
    let headY = -112;
    let armRot = 0;
    let legSpread = 10;
    let weaponAlpha = 0;

    const bob = Math.sin(f.animFrame * 0.16) * 2.5;
    if (f.anim === 'idle') {
      torsoY += bob;
      headY += bob;
    } else if (f.anim === 'walk') {
      const stride = Math.sin(f.animFrame * 0.35) * 14;
      legSpread = 10 + Math.abs(stride);
    } else if (f.anim === 'crouch' || f.anim === 'dizzy') {
      torsoY = -52;
      headY = -88;
      if (f.anim === 'dizzy') headY += Math.sin(f.animFrame * 0.35) * 4;
    } else if (f.anim === 'attack_light' || f.anim === 'special_neutral') {
      armRot = -1.45 * dir;
      weaponAlpha = 0.95;
    } else if (f.anim === 'attack_heavy' || f.anim === 'special_forward' || f.anim === 'super') {
      armRot = -1.6 * dir;
      weaponAlpha = 1;
      rig.torso.setRotation(0.18 * dir);
    } else if (f.anim === 'attack_sweep' || f.anim === 'special_down') {
      torsoY = -48;
      headY = -84;
      legSpread = 28;
      weaponAlpha = 0.85;
    } else if (f.anim === 'special_up') {
      armRot = -2.5 * dir;
      weaponAlpha = 1;
    } else if (f.anim === 'hitstun' || f.anim === 'knockdown') {
      rig.torso.setRotation(-0.32 * dir);
    } else if (f.anim === 'ko') {
      rig.root.setRotation(-Math.PI / 2 * dir);
    }

    if (f.anim !== 'hitstun' && f.anim !== 'knockdown' && f.anim !== 'attack_heavy') {
      rig.torso.setRotation(0);
    }
    if (f.anim !== 'ko') {
      rig.root.setRotation(0);
    }

    rig.torso.setY(torsoY);
    rig.chestStripe.setY(torsoY);
    rig.head.setY(headY);
    rig.visor.setY(headY - 2);
    rig.frontLeg.setX(legSpread * dir);
    rig.backLeg.setX(-legSpread * dir);
    rig.frontArm.setPosition(18 * dir, torsoY - 4).setRotation(armRot);
    rig.backArm.setPosition(-15 * dir, torsoY - 4);
    rig.weaponGlow.setPosition(24 * dir, torsoY - 4).setScale(dir, 1).setAlpha(weaponAlpha);
    rig.shieldDome.setVisible(f.blocking);
    rig.aura.setAlpha(f.meter >= 100 ? 0.35 : f.armorFrames > 0 ? 0.42 : 0.12);
    rig.root.setAlpha(f.hitFlashFrames > 0 ? 0.55 : 1);
    rig.comboText.setText(f.comboHits >= 2 ? `${f.comboHits} HIT!` : '');
  }

  private spawnFxParticles(x: number, y: number, colorHex: string, kind: string, label?: string): void {
    const color = hexToNum(colorHex);
    const count = kind === 'fatality' ? 28 : kind === 'heavy' || kind === 'super' ? 14 : 7;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 28 + Math.random() * (kind === 'fatality' ? 140 : 60);
      const p = this.add.rectangle(x, y, 8, 8, kind === 'fatality' ? 0xe02835 : color, 1).setDepth(35);
      this.tweens.add({
        targets: p,
        x: x + Math.cos(ang) * dist,
        y: y + Math.sin(ang) * dist,
        alpha: 0,
        scale: 0.15,
        duration: kind === 'fatality' ? 550 : 240,
        onComplete: () => p.destroy(),
      });
    }

    if (label) {
      const txt = this.add.text(x, y - 34, label, {
        fontFamily: '"Anton", sans-serif',
        fontSize: '26px',
        color: '#F5C542',
        stroke: '#100B13',
        strokeThickness: 6,
      }).setOrigin(0.5, 0.5).setDepth(45);
      this.tweens.add({
        targets: txt,
        y: y - 82,
        alpha: 0,
        duration: 620,
        onComplete: () => txt.destroy(),
      });
    }
  }

  applySnapshot(snapshot: GameSnapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.sceneCreated || !this.scene?.isActive() || !snapshot.kombat) return;
    const km = snapshot.kombat;

    const [f1, f2] = km.fighters;
    const barW = 420;
    if (f1) {
      const ratio = Math.max(0, f1.hp / Math.max(1, f1.maxHp));
      this.hpLeftFill.setSize(barW * ratio, 26);
      this.hpLeftTrail.setSize(Phaser.Math.Linear(this.hpLeftTrail.width, barW * ratio, 0.14), 26);
      this.meterLeftFill.setSize((320 * f1.meter) / 100, 10);
      this.nameLeftText.setText(`${f1.name.toUpperCase()} // ${f1.fighterId.toUpperCase()}`);
      this.roundsLeftText.setText('●'.repeat(f1.roundsWon) + '○'.repeat(Math.max(0, 2 - f1.roundsWon)));
    }
    if (f2) {
      const ratio = Math.max(0, f2.hp / Math.max(1, f2.maxHp));
      this.hpRightFill.setSize(barW * ratio, 26);
      this.hpRightTrail.setSize(Phaser.Math.Linear(this.hpRightTrail.width, barW * ratio, 0.14), 26);
      this.meterRightFill.setSize((320 * f2.meter) / 100, 10);
      this.nameRightText.setText(`${f2.fighterId.toUpperCase()} // ${f2.name.toUpperCase()}`);
      this.roundsRightText.setText('●'.repeat(f2.roundsWon) + '○'.repeat(Math.max(0, 2 - f2.roundsWon)));
    }

    this.timerText.setText(String(km.roundTimerSec).padStart(2, '0'));
    if (km.bannerText) {
      this.bannerText.setText(km.bannerText).setVisible(true);
      if (km.bannerText !== this.lastBanner) {
        this.lastBanner = km.bannerText;
        if (km.bannerText.includes('FATALITY')) hostSoundEngine.playFatality();
      }
    } else {
      this.bannerText.setVisible(false);
    }

    if (km.activeModifier) {
      this.modifierBadge
        .setText(`CROWD MOD: ${km.activeModifier.toUpperCase().replace('-', ' ')} (${km.modifierTimerSec}s)`)
        .setVisible(true);
    } else {
      this.modifierBadge.setVisible(false);
    }

    if (km.finishHim.active) {
      const steps = km.finishHim.sequence
        .map((s, idx) => (idx < km.finishHim.progress ? `[✓ ${s}]` : s))
        .join(' → ');
      this.finishPromptText.setText(`FATALITY CODE: ${steps}`).setVisible(true);
    } else {
      this.finishPromptText.setVisible(false);
    }

    // Sync Fighters
    const activeIds = new Set<string>();
    for (const f of km.fighters) {
      activeIds.add(f.playerId);
      let rig = this.rigs.get(f.playerId);
      if (!rig) {
        rig = this.createRig(f);
        this.rigs.set(f.playerId, rig);
      }
      this.poseRig(rig, f);
    }
    for (const [id, rig] of this.rigs.entries()) {
      if (!activeIds.has(id)) {
        rig.root.destroy(true);
        this.rigs.delete(id);
      }
    }

    // Sync Projectiles
    const projIds = new Set<string>();
    for (const p of km.projectiles) {
      projIds.add(p.id);
      let sp = this.projSprites.get(p.id);
      if (!sp) {
        sp = this.add.container(p.x, p.y).setDepth(28);
        const outer = this.add.circle(0, 0, p.radius + 6, hexToNum(p.colorHex), 0.35);
        const core = this.add.circle(0, 0, p.radius, 0xf5efe0, 1).setStrokeStyle(2.5, hexToNum(p.colorHex), 1);
        sp.add([outer, core]);
        this.projSprites.set(p.id, sp);
      } else {
        sp.setPosition(p.x, p.y);
      }
    }
    for (const [id, sp] of this.projSprites.entries()) {
      if (!projIds.has(id)) {
        sp.destroy(true);
        this.projSprites.delete(id);
      }
    }

    // Play FX + Camera Shake + Procedural SFX
    for (const ev of km.fx) {
      if (this.seenFxIds.has(ev.id)) continue;
      this.seenFxIds.add(ev.id);
      if (this.seenFxIds.size > 150) this.seenFxIds.clear();
      this.spawnFxParticles(ev.x, ev.y, ev.colorHex, ev.kind, ev.label);
      if (ev.kind === 'heavy' || ev.kind === 'super' || ev.kind === 'fatality') {
        this.cameras.main.shake(ev.kind === 'fatality' ? 320 : 120, ev.kind === 'fatality' ? 0.015 : 0.006);
        if (ev.kind === 'super') hostSoundEngine.playSuper();
        else if (ev.kind === 'heavy') hostSoundEngine.playHit(true);
      } else if (ev.kind === 'parry') {
        hostSoundEngine.playParry();
      } else if (ev.kind === 'block') {
        hostSoundEngine.playBlock();
      } else if (ev.kind === 'hit') {
        hostSoundEngine.playHit(false);
      }
    }
  }
}
