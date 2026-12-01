import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  type GameSnapshot,
  type ModeKind,
} from '../../../../shared/types/index.js';
import { ArenaScene } from '../game/ArenaScene.js';
import { BlitzScene } from '../game/BlitzScene.js';
import { KombatScene } from '../game/KombatScene.js';
import { MoleScene } from '../game/MoleScene.js';
import { RaidScene } from '../game/RaidScene.js';
import { SmashScene } from '../game/SmashScene.js';
import { TableScene } from '../game/TableScene.js';
import { GamepadBridgeMonitor } from './GamepadBridgeMonitor.js';

interface ArenaCanvasProps {
  snapshot: GameSnapshot | null;
  modeKind: ModeKind;
}

type ActivePhaserScene =
  | ArenaScene
  | KombatScene
  | SmashScene
  | RaidScene
  | BlitzScene
  | TableScene
  | MoleScene;

function createSceneForMode(modeKind: ModeKind): ActivePhaserScene {
  switch (modeKind) {
    case 'blitz':
      return new BlitzScene();
    case 'table':
      return new TableScene();
    case 'mole':
      return new MoleScene();
    case 'kombat':
      return new KombatScene();
    case 'smash':
      return new SmashScene();
    case 'raid':
      return new RaidScene();
    case 'arena':
    default:
      return new ArenaScene();
  }
}

export function ArenaCanvas({ snapshot, modeKind }: ArenaCanvasProps) {
  const effectiveMode = snapshot?.modeKind ?? modeKind;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ActivePhaserScene | null>(null);
  const gameRef = useRef<Phaser.Game | null>(null);

  useEffect(() => {
    if (effectiveMode === 'gamepad') return;
    if (!containerRef.current) return;

    const scene = createSceneForMode(effectiveMode);
    sceneRef.current = scene;

    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: containerRef.current,
      width: ARENA_WIDTH,
      height: ARENA_HEIGHT,
      backgroundColor: '#090B12',
      antialias: true,
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      scene: [scene],
    });
    gameRef.current = game;

    return () => {
      sceneRef.current = null;
      game.destroy(true);
      gameRef.current = null;
    };
  }, [effectiveMode]);

  useEffect(() => {
    if (snapshot && sceneRef.current && effectiveMode !== 'gamepad') {
      sceneRef.current.applySnapshot(snapshot);
    }
  }, [snapshot, effectiveMode]);

  if (effectiveMode === 'gamepad') {
    return <GamepadBridgeMonitor gamepad={snapshot?.gamepad} />;
  }

  return <div ref={containerRef} className="arena-mount" data-testid="phaser-arena" />;
}
