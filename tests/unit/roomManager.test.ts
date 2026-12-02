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

  it('uses the active game player cap and rejects players beyond it', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.44' });
    const created = await manager.createRoom({ hostSocketId: 'host_1', gameId: 'mega-arena' });

    expect(created.room.gameId).toBe('mega-arena');
    expect(created.room.gameName).toBe('Mega Arena');
    expect(created.room.maxPlayers).toBe(16);

    const managed = manager.getRoom(created.room.roomCode)!;
    for (let index = 0; index < 16; index += 1) {
      expect(
        managed.players.joinPlayer({ socketId: `p${index}`, name: `Player ${index}` }).ok
      ).toBe(true);
    }
    const overCapacity = managed.players.joinPlayer({ socketId: 'p16', name: 'Player 16' });
    expect(overCapacity.ok).toBe(false);
    if (!overCapacity.ok) expect(overCapacity.code).toBe('ROOM_FULL');
  });
});
