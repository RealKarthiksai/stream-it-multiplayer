import { describe, expect, it } from 'vitest';
import {
  applyPresetToMapping,
  formatMappingSummary,
  getDefaultMapping,
  swapButtonSlots,
} from '../../shared/game/mappings.js';
import { RoomManager } from '../../server/rooms/RoomManager.js';

describe('Console Shell Registry, Slots, Leader & Mappings', () => {
  it('supports bench overflow when switching down to 2P and auto-reseats on 16P in consoleMode', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.50' });
    const created = await manager.createRoom({
      hostSocketId: 'host_1',
      gameId: 'hyper-blitz',
      consoleMode: true,
    });
    const code = created.room.roomCode;
    const room = manager.getRoom(code)!;

    const p1 = room.players.joinPlayer({ socketId: 's1', name: 'Alice' });
    const p2 = room.players.joinPlayer({ socketId: 's2', name: 'Bob' });
    const p3 = room.players.joinPlayer({ socketId: 's3', name: 'Charlie' });
    expect(p1.ok && p2.ok && p3.ok).toBe(true);
    roomManagerRefreshLeader(manager, code);

    // Stage down to 2P Duel 1v1 in consoleMode -> succeeds without kicking Charlie
    const staged = manager.stageConsoleGame(code, 'host_1', 'duel-1v1');
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;

    const seatedPlayers = staged.room.players.filter((p) => p.seated);
    const benchPlayers = staged.room.players.filter((p) => !p.seated);
    expect(seatedPlayers).toHaveLength(2);
    expect(benchPlayers).toHaveLength(1);
    expect(benchPlayers[0]!.name).toBe('Charlie');
    expect(benchPlayers[0]!.activeSlotIndex).toBeNull();
    // Stable console seat index stays 2 (not moved out of P3 identity)
    expect(benchPlayers[0]!.slotIndex).toBe(2);

    // Stage back up to 16P -> Charlie automatically returns to active seat
    const backUp = manager.stageConsoleGame(code, 'host_1', 'hyper-blitz');
    expect(backUp.ok).toBe(true);
    if (!backUp.ok) return;
    expect(backUp.room.players.every((p) => p.seated && p.activeSlotIndex !== null)).toBe(true);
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
    room.players.setLoadout(j1.ok ? j1.player.id : '', 'kai');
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
    const switched = manager.stageConsoleGame(code, 'host_1', 'hyper-blitz');
    expect(switched.ok).toBe(true);
    if (!switched.ok) return;
    expect(switched.room.players.find((p) => p.name === 'One')!.seated).toBe(false);
  });

  it('enforces leader vs open couch navigation permissions and preserves per-game loadouts', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.50' });
    const created = await manager.createRoom({
      hostSocketId: 'host_1',
      gameId: 'vice-kombat',
      consoleMode: true,
    });
    const code = created.room.roomCode;
    const room = manager.getRoom(code)!;

    const p1 = room.players.joinPlayer({ socketId: 's1', name: 'LeaderP1' });
    const p2 = room.players.joinPlayer({ socketId: 's2', name: 'GuestP2' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;
    manager.refreshLeader(room);

    // Pick Titan fighter in Vice Kombat, switch to Raid, switch back -> Titan remembered
    room.players.setLoadout(p1.player.id, 'titan');
    manager.stageConsoleGame(code, 's1', 'syndicate-raid');
    room.players.setLoadout(p1.player.id, 'medic');
    const backKombat = manager.stageConsoleGame(code, 's1', 'vice-kombat');
    expect(backKombat.ok).toBe(true);
    if (backKombat.ok) {
      expect(backKombat.room.players.find((p) => p.id === p1.player.id)!.loadoutId).toBe('titan');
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
    const base = getDefaultMapping('duel-1v1', 'arena-shooter');
    expect(base.bindings.primary).toBe('fire');
    expect(base.bindings.secondary).toBe('dash');
    expect(formatMappingSummary(base)).toContain('A:FIRE');

    const swapped = swapButtonSlots(base, 'primary', 'secondary');
    expect(swapped.presetName).toBe('Custom');
    expect(swapped.bindings.primary).toBe('dash');
    expect(swapped.bindings.secondary).toBe('fire');
    expect(formatMappingSummary(swapped)).toContain('A:DASH');

    const fighter = applyPresetToMapping('vice-kombat', 'kombat-fighter', 'bumper-guard');
    expect(fighter.bindings.btn_special).toBe('block');
    expect(fighter.bindings.btn_block).toBe('special');
  });
});

function roomManagerRefreshLeader(manager: RoomManager, code: string) {
  const r = manager.getRoom(code);
  if (r) manager.refreshLeader(r);
}
