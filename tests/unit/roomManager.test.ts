import { describe, expect, it } from 'vitest';
import { RoomManager } from '../../server/rooms/RoomManager.js';

describe('RoomManager', () => {
  it('creates 6-character rooms with non-localhost LAN URLs and QR codes', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.44' });
    const created = await manager.createRoom({ hostSocketId: 'host_1' });

    expect(created.room.roomCode).toMatch(/^[A-Z0-9]{6}$/);
    const joinUrl = new URL(created.room.joinUrl!);
    expect(`${joinUrl.origin}${joinUrl.pathname}`).toBe(
      `http://192.168.1.44:3000/join/${created.room.roomCode}`
    );
    expect(joinUrl.searchParams.get('telemetrySessionId')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    expect(created.room.qrDataUrl?.startsWith('data:image/png;base64,')).toBe(true);
    expect(created.room.phase).toBe('lobby');
  });

  it('enforces host authorization for game lifecycle transitions', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.44' });
    const created = await manager.createRoom({ hostSocketId: 'host_1' });
    const code = created.room.roomCode;

    const unauthorized = manager.transitionPhase({
      roomCode: code,
      hostSocketId: 'intruder',
      hostToken: 'wrong',
      phase: 'playing',
    });
    expect(unauthorized.ok).toBe(false);

    const started = manager.transitionPhase({
      roomCode: code,
      hostSocketId: 'host_1',
      hostToken: created.hostToken,
      phase: 'playing',
    });
    expect(started.ok).toBe(true);
    if (started.ok) {
      expect(started.room.phase).toBe('playing');
    }

    const backToLobby = manager.transitionPhase({
      roomCode: code,
      hostSocketId: 'host_1',
      hostToken: created.hostToken,
      phase: 'lobby',
    });
    expect(backToLobby.ok).toBe(true);
    if (backToLobby.ok) {
      expect(backToLobby.room.phase).toBe('lobby');
    }
  });

  it('sets maxPlayers based on the selected game and enforces the game cap', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.44' });
    const created = await manager.createRoom({ hostSocketId: 'host_1', gameId: 'duel-1v1' });

    expect(created.room.gameId).toBe('duel-1v1');
    expect(created.room.gameName).toBe('Duel 1v1');
    expect(created.room.maxPlayers).toBe(2);

    const managed = manager.getRoom(created.room.roomCode)!;
    expect(managed.players.joinPlayer({ socketId: 'p1', name: 'One' }).ok).toBe(true);
    expect(managed.players.joinPlayer({ socketId: 'p2', name: 'Two' }).ok).toBe(true);
    const p3 = managed.players.joinPlayer({ socketId: 'p3', name: 'Three' });
    expect(p3.ok).toBe(false);
    if (!p3.ok) {
      expect(p3.code).toBe('ROOM_FULL');
    }

    // Switching up to Quad Clash increases capacity to 4
    const switchedUp = manager.selectGame({
      roomCode: created.room.roomCode,
      hostSocketId: 'host_1',
      hostToken: created.hostToken,
      gameId: 'quad-clash',
    });
    expect(switchedUp.ok).toBe(true);
    if (switchedUp.ok) {
      expect(switchedUp.room.maxPlayers).toBe(4);
    }

    expect(managed.players.joinPlayer({ socketId: 'p3', name: 'Three' }).ok).toBe(true);

    // Switching down below current player count (3 > 2) is rejected
    const switchedDown = manager.selectGame({
      roomCode: created.room.roomCode,
      hostSocketId: 'host_1',
      hostToken: created.hostToken,
      gameId: 'duel-1v1',
    });
    expect(switchedDown.ok).toBe(false);
  });
});
