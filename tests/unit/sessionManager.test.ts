import { describe, expect, it } from 'vitest';
import { SessionManager } from '../../server/sessions/SessionManager.js';

describe('SessionManager', () => {
  it('issues, restores, expires, and forgets guest sessions', () => {
    const manager = new SessionManager(100);
    const token = manager.issueReconnectToken({
      roomCode: 'ABC123',
      guestId: 'guest-1',
      playerId: 'player-1',
    });

    expect(manager.restore(token)).toMatchObject({
      roomCode: 'ABC123',
      guestId: 'guest-1',
      playerId: 'player-1',
    });
    manager.saveGuestProfile({
      guestId: 'guest-1',
      nickname: 'Ace',
      color: '#ff0000',
      lastActivityAt: Date.now(),
    });
    expect(manager.getGuest('guest-1')?.nickname).toBe('Ace');

    expect(manager.expire(Date.now() + 101)).toBe(1);
    expect(manager.restore(token)).toBeNull();

    const second = manager.issueReconnectToken('XYZ789', 'guest-2');
    expect(manager.restore(second)?.guestId).toBe('guest-2');
    expect(manager.forgetGuest('guest-2')).toBe(1);
    expect(manager.restore(second)).toBeNull();
  });
});
