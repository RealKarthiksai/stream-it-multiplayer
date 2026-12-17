import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  type GameSnapshot,
} from '../../../../shared/types/index.js';
import { ArenaScene } from '../game/ArenaScene.js';

interface ArenaCanvasProps {
  /** Late-bound snapshots straight from the socket, at the full tick rate. */
  subscribe?: (callback: (next: GameSnapshot) => void) => () => void;
  snapshot?: GameSnapshot | null;
}

/**
 * One Phaser game for the whole page.
 *
 * The WebGL context is expensive to build, so the canvas is parked in a hidden holder when
 * the host leaves the arena and moved back on return, instead of being destroyed and rebuilt
 * on every lobby trip.
 */
let sharedGame: Phaser.Game | null = null;
let sharedScene: ArenaScene | null = null;

function getParkedStage(): HTMLElement {
  let stage = document.getElementById('arena-stage-parked');
  if (!stage) {
    stage = document.createElement('div');
    stage.id = 'arena-stage-parked';
    stage.style.display = 'none';
    document.body.appendChild(stage);
  }
  return stage;
}

function ensureGame(): { game: Phaser.Game; scene: ArenaScene } {
  if (!sharedGame || !sharedScene) {
    const scene = new ArenaScene();
    sharedScene = scene;
    sharedGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: getParkedStage(),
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
  }
  return { game: sharedGame, scene: sharedScene };
}

export function ArenaCanvas({ subscribe, snapshot }: ArenaCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ArenaScene | null>(null);
  const latestRef = useRef<GameSnapshot | null>(snapshot ?? null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const { game, scene } = ensureGame();
    sceneRef.current = scene;
    container.appendChild(game.canvas);
    // The scale manager caches its parent element, so point it at the new holder.
    (game.scale as unknown as { parent: HTMLElement | null }).parent = container;
    game.scale.refresh();
    game.loop.wake();
    if (latestRef.current) scene.applySnapshot(latestRef.current);

    // Frame layout changes (legend rows, strip growth) do not resize the window.
    const observer = new ResizeObserver(() => {
      game.scale.refresh();
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      sceneRef.current = null;
      game.loop.sleep();
      getParkedStage().appendChild(game.canvas);
    };
  }, []);

  useEffect(() => {
    if (!subscribe) return;
    return subscribe((next) => {
      latestRef.current = next;
      sceneRef.current?.applySnapshot(next);
    });
  }, [subscribe]);

  useEffect(() => {
    if (snapshot && sceneRef.current) {
      latestRef.current = snapshot;
      sceneRef.current.applySnapshot(snapshot);
    }
  }, [snapshot]);

  return <div ref={containerRef} className="arena-mount" data-testid="phaser-arena" />;
}
