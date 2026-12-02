import { describe, expect, it } from 'vitest';
import {
  applyPresetToMapping,
  formatMappingSummary,
  getDefaultMapping,
  swapButtonSlots,
} from '../../shared/game/mappings.js';
import { RoomManager } from '../../server/rooms/RoomManager.js';

describe('Console Shell Registry, Slots, Leader & Mappings', () => {
  it('supports sitting on bench and reclaiming an active seat in consoleMode', async () => {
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

    // Charlie sits on Bench while keeping stable console slotIndex === 2
    const sat = manager.handleSlotAction(code, 's3', { action: 'bench' });
    expect(sat.ok).toBe(true);
    if (!sat.ok) return;

    const seatedPlayers = sat.room.players.filter((p) => p.seated);
    const benchPlayers = sat.room.players.filter((p) => !p.seated);
    expect(seatedPlayers).toHaveLength(2);
    expect(benchPlayers).toHaveLength(1);
    expect(benchPlayers[0]!.name).toBe('Charlie');
    expect(benchPlayers[0]!.activeSlotIndex).toBeNull();
    expect(benchPlayers[0]!.slotIndex).toBe(2);

    // Charlie reclaims active seat 2 cleanly
    const rejoined = manager.handleSlotAction(code, 's3', { action: 'claim', targetSlotIndex: 2 });
    expect(rejoined.ok).toBe(true);
    if (!rejoined.ok) return;
    expect(rejoined.room.players.every((p) => p.seated && p.activeSlotIndex !== null)).toBe(true);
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
    room.players.setLoadout(j1.ok ? j1.player.id : '', 'heavy');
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

    // Re-staging respects manualBench until One claims a slot again
    const switched = manager.stageConsoleGame(code, 'host_1', 'mega-arena');
    expect(switched.ok).toBe(true);
    if (!switched.ok) return;
    expect(switched.room.players.find((p) => p.name === 'One')!.seated).toBe(false);
  });

  it('enforces leader vs open couch navigation permissions and preserves weapon loadouts', async () => {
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

    // Pick Sniper weapon loadout in Mega Arena and verify preserved across stage
    room.players.setLoadout(p1.player.id, 'sniper');
    const restaged = manager.stageConsoleGame(code, 's1', 'mega-arena');
    expect(restaged.ok).toBe(true);
    if (restaged.ok) {
      expect(restaged.room.players.find((p) => p.id === p1.player.id)!.loadoutId).toBe('sniper');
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
