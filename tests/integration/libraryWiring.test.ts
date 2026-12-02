import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as createClient, type Socket } from 'socket.io-client';
import { RTCIceCandidate, RTCPeerConnection, RTCSessionDescription } from 'werift';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGameServer, type RunningGameServer } from '../../server/app.js';
import { WindowsGamepadBridge } from '../../server/bridge/WindowsGamepadBridge.js';
import type { GamepadSink } from '../../server/game/GamepadBridgeSimulation.js';
import type { BasicAckResponse, ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import { buttonMask, encodeFrame } from '../../shared/library/inputFrame.js';
import type { LibraryState } from '../../shared/library/state.js';
import { killRuns, readRuns } from '../fixtures/fakeGameRuns.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type SlotState = Parameters<GamepadSink['sendSlotState']>[0];

const FIXTURE = path.resolve('tests/fixtures/fakeGame.mjs');
const LAN_IP = Object.values(os.networkInterfaces())
  .flat()
  .find((net) => net && net.family === 'IPv4' && !net.internal)?.address;

function connect(url: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket: Client = createClient(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

describe('library wiring in the game server', () => {
  let root: string;
  let control: string;
  let server: RunningGameServer;
  let libraryPads: SlotState[][];
  let realBridges: Set<WindowsGamepadBridge>;
  const sockets: Client[] = [];
  const peers: RTCPeerConnection[] = [];

  const runs = () => readRuns(control);
  const ack = <T>(send: (done: (res: T) => void) => void) => new Promise<T>((resolve) => send(resolve));

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-wiring-'));
    control = path.join(root, 'control');
    fs.mkdirSync(control);
    fs.mkdirSync(path.join(root, 'games'));
    fs.cpSync('scripts', path.join(root, 'scripts'), { recursive: true });
    fs.copyFileSync('games/manifest.json', path.join(root, 'games', 'manifest.json'));
    const local = { version: 1, games: { thextech: { exe: process.execPath, args: [FIXTURE, control] } } };
    fs.writeFileSync(path.join(root, 'games', 'local.json'), JSON.stringify(local));

    // Every room-owned driver process that is running; the library's pads are recorded separately.
    realBridges = new Set();
    const start = WindowsGamepadBridge.prototype.start;
    const close = WindowsGamepadBridge.prototype.close;
    vi.spyOn(WindowsGamepadBridge.prototype, 'start').mockImplementation(function (this: WindowsGamepadBridge) {
      realBridges.add(this);
      start.call(this);
    });
    vi.spyOn(WindowsGamepadBridge.prototype, 'close').mockImplementation(function (this: WindowsGamepadBridge) {
      realBridges.delete(this);
      close.call(this);
    });

    libraryPads = [];
    server = await createGameServer({
      port: 0,
      host: '0.0.0.0',
      serveStatic: false,
      silentLogs: true,
      library: {
        resourcesDir: root,
        localConfigPath: path.join(root, 'games', 'local.json'),
        keyboardDryRun: () => undefined,
        createPads: () => {
          const sent: SlotState[] = [];
          libraryPads.push(sent);
          return {
            start: () => undefined,
            sendSlotState: (state) => sent.push(state),
            close: () => undefined,
            getStatus: () => ({ driverStatus: 'monitor-only', driverMessage: 'test', platform: 'win32', backend: 'monitor-only' }),
          };
        },
      },
    });
  });

  afterEach(async () => {
    for (const pc of peers.splice(0)) await pc.close().catch(() => undefined);
    for (const socket of sockets.splice(0)) socket.disconnect();
    try {
      await server.close();
    } finally {
      vi.restoreAllMocks();
      killRuns(control);
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  async function openRoom(address: string) {
    const host = await connect(`http://${address}:${server.port}`);
    const phone = await connect(`http://127.0.0.1:${server.port}`);
    sockets.push(host, phone);
    const created = await ack<Parameters<Parameters<ClientToServerEvents['host:create_room']>[1]>[0]>((done) =>
      host.emit('host:create_room', { gameId: 'pc-gamepad' }, done)
    );
    if (!created.ok) throw new Error(created.error);
    const roomCode = created.room.roomCode;
    const auth = { roomCode, hostToken: created.hostToken };
    const joined = await ack<Parameters<Parameters<ClientToServerEvents['player:join']>[1]>[0]>((done) =>
      phone.emit('player:join', { roomCode, name: 'PAD' }, done)
    );
    if (!joined.ok) throw new Error(joined.error);
    const hostAction = (event: 'host:start_game' | 'host:library_stop') =>
      ack<{ ok: boolean }>((done) => host.emit(event, auth, done));
    const launch = () =>
      ack<BasicAckResponse>((done) => host.emit('host:library_launch', { ...auth, libraryId: 'thextech' }, done));
    return { host, phone, roomCode, auth, launch, hostAction };
  }

  it('keeps console navigation from rebuilding the room game while a library game runs', { timeout: 30_000 }, async () => {
    const host = await connect(`http://127.0.0.1:${server.port}`);
    sockets.push(host);
    const created = await ack<Parameters<Parameters<ClientToServerEvents['host:create_room']>[1]>[0]>((done) =>
      host.emit('host:create_room', { gameId: 'pc-gamepad', consoleMode: true }, done)
    );
    if (!created.ok) throw new Error(created.error);
    const roomCode = created.room.roomCode;
    const auth = { roomCode, hostToken: created.hostToken };
    const phone = await connect(`http://127.0.0.1:${server.port}`);
    sockets.push(phone);
    await ack((done) => phone.emit('player:join', { roomCode, name: 'PAD' }, done));
    expect(
      await ack<BasicAckResponse>((done) => host.emit('host:library_launch', { ...auth, libraryId: 'thextech' }, done))
    ).toEqual({ ok: true });
    const refused = { ok: false, error: 'Stop the library game first.' };
    // Sent by the phone that leads the console, the one allowed to navigate it.
    expect(await ack((done) => phone.emit('console:stage_game', { roomCode, gameId: 'pc-gamepad' }, done))).toEqual(refused);
    expect(
      await ack((done) => phone.emit('console:launch_game', { roomCode, gameId: 'pc-gamepad', skipSplash: true }, done))
    ).toEqual(refused);
    expect(await ack((done) => phone.emit('console:rematch', { roomCode }, done))).toEqual(refused);
    expect(realBridges.size).toBe(0);
  });

  it.skipIf(!LAN_IP)('refuses a launch from a LAN address even with a valid host token', async () => {
    const { launch } = await openRoom(LAN_IP!);
    expect(await launch()).toEqual({ ok: false, error: 'Open the host screen on this PC to launch games.' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(runs()).toEqual([]);
  });

  it('parks the room pads while the game runs and routes every input path to the game', { timeout: 30_000 }, async () => {
    const { host, phone, roomCode, auth, launch, hostAction } = await openRoom('127.0.0.1');
    expect(await hostAction('host:start_game')).toMatchObject({ ok: true });
    expect(realBridges.size).toBe(1);
    const states: LibraryState[] = [];
    host.on('library:state', (state) => states.push(state));

    expect(await launch()).toEqual({ ok: true });
    await vi.waitFor(() => expect(runs()).toHaveLength(1), { timeout: 10_000 });
    expect(realBridges.size).toBe(0);
    expect(await hostAction('host:start_game')).toMatchObject({ ok: true });
    expect(realBridges.size).toBe(0); // a new match does not bring them back
    const selected = await ack<{ ok: boolean; error?: string }>((done) =>
      host.emit('host:select_game', { ...auth, gameId: 'pc-gamepad' }, done)
    );
    expect(selected).toEqual({ ok: false, error: 'Stop the library game first.' });

    const [pads] = libraryPads;
    phone.emit('player:pad_state', { roomCode, lx: 1, ly: 0, buttons: { A: true }, seq: 50 });
    await vi.waitFor(() => expect(pads!.at(-1)).toMatchObject({ slot: 0, lx: 1, buttons: { A: true } }));
    // A late, older state is dropped; the next newer one goes through.
    phone.emit('player:pad_state', { roomCode, lx: -1, ly: 0, buttons: {}, seq: 49 });
    phone.emit('player:pad_state', { roomCode, lx: 1, ly: 0, buttons: { X: true }, seq: 51 });
    await vi.waitFor(() => expect(pads!.at(-1)).toMatchObject({ lx: 1, buttons: { X: true } }));
    expect(pads!.some(({ lx }) => lx === -1)).toBe(false);

    // The binary frame path of the data channel.
    const pc = new RTCPeerConnection({ iceServers: [] });
    peers.push(pc);
    const dc = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
    const opened = new Promise<void>((resolve) => (dc.onopen = () => resolve()));
    pc.onicecandidate = ({ candidate }) =>
      phone.emit('rtc:ice', {
        roomCode,
        candidate: candidate
          ? { candidate: candidate.candidate, sdpMid: candidate.sdpMid ?? null, sdpMLineIndex: candidate.sdpMLineIndex ?? null }
          : null,
      });
    phone.on('rtc:answer', ({ sdp }) => void pc.setRemoteDescription(new RTCSessionDescription(sdp, 'answer')));
    phone.on('rtc:ice', ({ candidate }) => void (candidate && pc.addIceCandidate(new RTCIceCandidate(candidate))));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    phone.emit('rtc:offer', { roomCode, sdp: offer.sdp, type: 'offer' });
    await opened;
    const frame = encodeFrame({ slot: 7, seq: 60, t: 0, lx: -1, ly: 0, rx: 0, ry: 0, buttons: buttonMask(['B']) });
    dc.send(Buffer.from(frame));
    await vi.waitFor(() => expect(pads!.at(-1)).toMatchObject({ slot: 0, lx: -1, buttons: { A: false, B: true } }));

    expect(await hostAction('host:library_stop')).toEqual({ ok: true });
    await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ phase: 'idle', lastExit: { reason: 'stopped' } }));
    expect(realBridges.size).toBe(1); // the room is playing, so its driver is back
  });
});
