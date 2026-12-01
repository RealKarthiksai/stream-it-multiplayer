import { describe, expect, it } from 'vitest';
import { RoomManager } from '../../server/rooms/RoomManager.js';

describe('RoomManager', () => {
  it('creates 6-character rooms with non-localhost LAN URLs and QR codes', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.44' });
    const created = await manager.createRoom({ hostSocketId: 'host_1' });

    expect(created.room.roomCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(created.room.joinUrl).toBe(`http://192.168.1.44:3000/join/${created.room.roomCode}`);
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
});
