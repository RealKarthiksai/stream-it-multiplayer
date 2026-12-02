import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  type GameSnapshot,
  type ModeKind,
} from '../../../../shared/types/index.js';
import { ArenaScene } from '../game/ArenaScene.js';

interface ArenaCanvasProps {
  snapshot: GameSnapshot | null;
  modeKind: ModeKind;
}

export function ArenaCanvas({ snapshot, modeKind }: ArenaCanvasProps) {
  const effectiveMode = snapshot?.modeKind ?? modeKind;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ArenaScene | null>(null);
  const gameRef = useRef<Phaser.Game | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const scene = new ArenaScene();
    sceneRef.current = scene;

    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: containerRef.current,
      width: ARENA_WIDTH,
      height: ARENA_HEIGHT,
      backgroundColor: '#222b31',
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
    if (snapshot && sceneRef.current) {
      sceneRef.current.applySnapshot(snapshot);
    }
  }, [snapshot, effectiveMode]);

  return <div ref={containerRef} className="arena-mount" data-testid="phaser-arena" />;
}
