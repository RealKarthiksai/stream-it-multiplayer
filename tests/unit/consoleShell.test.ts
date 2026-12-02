import { describe, expect, it } from 'vitest';
import {
  applyPresetToMapping,
  formatMappingSummary,
  getDefaultMapping,
  swapButtonSlots,
} from '../../shared/game/mappings.js';
import { RoomManager } from '../../server/rooms/RoomManager.js';

describe('Console Shell Registry, Slots, Leader & Mappings', () => {
  it('keeps players seated when staging the supported arena in consoleMode', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.50' });
    const created = await manager.createRoom({
      hostSocketId: 'host_1',
      gameId: 'mega-arena',
      consoleMode: true,
    });
    const code = created.room.roomCode;
    const room = manager.getRoom(code)!;

    const p1 = room.players.joinPlayer({ socketId: 's1', name: 'Alice' });
    const p2 = room.players.joinPlayer({ socketId: 's2', name: 'Bob' });
    const p3 = room.players.joinPlayer({ socketId: 's3', name: 'Charlie' });
    expect(p1.ok && p2.ok && p3.ok).toBe(true);
    roomManagerRefreshLeader(manager, code);

    const staged = manager.stageConsoleGame(code, 'host_1', 'mega-arena');
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;

    expect(staged.room.players.filter((p) => p.seated)).toHaveLength(3);
    expect(staged.room.players.every((p) => p.activeSlotIndex !== null)).toBe(true);
  });

  it('allows explicit Sit on Bench in 16P games without running out of bench indices', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.50' });
    const created = await manager.createRoom({
      hostSocketId: 'host_1',
      gameId: 'mega-arena',
      consoleMode: true,
    });
    const code = created.room.roomCode;
    const room = manager.getRoom(code)!;

    const j1 = room.players.joinPlayer({ socketId: 's1', name: 'One' });
    const j2 = room.players.joinPlayer({ socketId: 's2', name: 'Two' });
    expect(j1.ok && j2.ok).toBe(true);
    room.players.setLoadout(j1.ok ? j1.player.id : '', 'rapid');
    manager.refreshLeader(room);

    // Explicitly move One to bench even in a 16P game
    const benchRes = manager.handleSlotAction(code, 's1', { action: 'bench' });
    expect(benchRes.ok).toBe(true);
    if (!benchRes.ok) return;

    const one = benchRes.room.players.find((p) => p.name === 'One')!;
    expect(one.seated).toBe(false);
    expect(one.activeSlotIndex).toBeNull();
    // Because Two is active and One benched, Leader transfers to Two automatically
    expect(benchRes.room.console?.leaderPlayerId).toBe(
      benchRes.room.players.find((p) => p.name === 'Two')!.id
    );

    // Switching games respects manualBench until One claims a slot again
    const switched = manager.stageConsoleGame(code, 'host_1', 'mega-arena');
    expect(switched.ok).toBe(true);
    if (!switched.ok) return;
    expect(switched.room.players.find((p) => p.name === 'One')!.seated).toBe(false);
  });

  it('enforces couch navigation permissions and preserves the arena loadout', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.50' });
    const created = await manager.createRoom({
      hostSocketId: 'host_1',
      gameId: 'mega-arena',
      consoleMode: true,
    });
    const code = created.room.roomCode;
    const room = manager.getRoom(code)!;

    const p1 = room.players.joinPlayer({ socketId: 's1', name: 'LeaderP1' });
    const p2 = room.players.joinPlayer({ socketId: 's2', name: 'GuestP2' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;
    manager.refreshLeader(room);

    room.players.setLoadout(p1.player.id, 'rapid');
    const staged = manager.stageConsoleGame(code, 's1', 'mega-arena');
    expect(staged.ok).toBe(true);
    if (staged.ok) {
      expect(staged.room.players.find((p) => p.id === p1.player.id)!.loadoutId).toBe('rapid');
    }

    // GuestP2 cannot navigate menus while policy === 'leader'
    const guestDenied = manager.navigateConsole(code, 's2', 'right');
    expect(guestDenied.ok).toBe(false);

    // Switching to 'open' permits GuestP2
    const policyRes = manager.setConsolePolicy(code, 's1', 'open');
    expect(policyRes.ok).toBe(true);
    const guestOk = manager.navigateConsole(code, 's2', 'right');
    expect(guestOk.ok).toBe(true);
  });

  it('resolves per-game mapping presets, 2-tap button swaps, and compact summaries', () => {
    const base = getDefaultMapping('mega-arena', 'arena-shooter');
    expect(base.bindings.primary).toBe('fire');
    expect(base.bindings.secondary).toBe('dash');
    expect(formatMappingSummary(base)).toContain('A:FIRE');

    const swapped = swapButtonSlots(base, 'primary', 'secondary');
    expect(swapped.presetName).toBe('Custom');
    expect(swapped.bindings.primary).toBe('dash');
    expect(swapped.bindings.secondary).toBe('fire');
    expect(formatMappingSummary(swapped)).toContain('A:DASH');

    const tactical = applyPresetToMapping('mega-arena', 'arena-shooter', 'tactical');
    expect(tactical.bindings.primary).toBe('dash');
    expect(tactical.bindings.secondary).toBe('fire');
  });
});

function roomManagerRefreshLeader(manager: RoomManager, code: string) {
  const r = manager.getRoom(code);
  if (r) manager.refreshLeader(r);
}
