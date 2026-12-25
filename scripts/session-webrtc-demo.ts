/**
 * Local end-to-end WebRTC & /session-signal verification demo using Playwright Chromium.
 *
 * Part A: Direct ICE (`iceTransportPolicy: 'all'`), DataChannel ping/pong, redacted
 *         signaling trace, and 1280x720 side-by-side Host + Display screenshot.
 * Part B: Forced-TURN (`iceTransportPolicy: 'relay'`) strictly routed through the
 *         local dev/test TURN server (`scripts/local-turn-server.ts`), verifying
 *         `candidateType === 'relay'` in RTCPeerConnection.getStats(), submitting
 *         privacy-minimized telemetry to `POST /api/sessions/:id/telemetry`, and
 *         printing the exact JSON summary.
 *
 * Run: npx tsx scripts/session-webrtc-demo.ts
 */

import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Request, Response } from 'express';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { createGameServer, type RunningGameServer } from '../server/app.js';
import { SESSION_SIGNAL_NAMESPACE } from '../server/signaling/sessionSignaling.js';
import {
  SESSION_PROTOCOL_VERSION,
  scrubLogValue,
  type ClientTelemetryReport,
} from '../shared/session/protocol.js';
import { startLocalTurnServer, type LocalTurnServer } from './local-turn-server.js';

const require = createRequire(import.meta.url);
interface PngInstance {
  width: number;
  height: number;
  data: Buffer;
}
interface PngConstructor {
  new (opts: { width: number; height: number }): PngInstance;
  sync: {
    read: (buf: Buffer) => PngInstance;
    write: (png: PngInstance) => Buffer;
  };
  bitblt: (
    src: PngInstance,
    dst: PngInstance,
    srcX: number,
    srcY: number,
    width: number,
    height: number,
    deltaX: number,
    deltaY: number
  ) => void;
}
const { PNG } = require('pngjs') as { PNG: PngConstructor };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const SOCKET_IO_CLIENT_PATH = path.join(
  PROJECT_ROOT,
  'node_modules',
  'socket.io',
  'client-dist',
  'socket.io.min.js'
);

const SCREENSHOT_OUTPUT_PATH =
  'C:\\Users\\itz_k\\.gemini\\antigravity\\brain\\721c2680-d6b7-453b-a24c-b5793c39ff28\\two-clients-session.png';

interface TraceEntry {
  at: string;
  actor: 'host' | 'display';
  event: string;
  detail: unknown;
}

interface StatsSummary {
  iceConnectionState: string;
  connectionState: string;
  selectedCandidateType: 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown';
  remoteCandidateType: 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown';
  transportProtocol: 'udp' | 'tcp' | 'tls' | 'unknown';
  rttMs: number;
  packetsLost: number;
  jitterMs: number;
  bytesSent: number;
  bytesReceived: number;
  connectionDurationMs: number;
}

interface PeerRuntimeResult {
  role: 'host' | 'display';
  deviceId: string;
  icePolicy: 'all' | 'relay';
  pingPongOk: boolean;
  messages: string[];
  stats: StatsSummary;
  trace: TraceEntry[];
}

function scrubCandidateString(raw: string): string {
  // Scrub IPv4/IPv6 addresses in candidate strings while preserving type metadata (e.g. `typ relay`)
  let out = raw.replace(
    /(candidate:\S+\s+\d+\s+\S+\s+\d+\s+)(\S+)(\s+\d+\s+typ\s+\S+)/gi,
    '$1[redacted-ip]$3'
  );
  out = out.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[redacted-ip]');
  out = out.replace(/\braddr\s+\S+/gi, 'raddr [redacted-ip]');
  return out;
}

function redactTraceDetail(detail: unknown): unknown {
  const scrubbed = scrubLogValue(detail);
  if (typeof scrubbed === 'string') {
    return scrubCandidateString(scrubbed);
  }
  if (Array.isArray(scrubbed)) {
    return scrubbed.map(redactTraceDetail);
  }
  if (scrubbed && typeof scrubbed === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(scrubbed as Record<string, unknown>)) {
      if (k === 'candidate' && typeof v === 'string') {
        out[k] = scrubCandidateString(v);
      } else {
        out[k] = redactTraceDetail(v);
      }
    }
    return out;
  }
  return scrubbed;
}

function renderClientHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pulse Arena WebRTC Session Client</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b1020;
      --card: #131b31;
      --border: #27345a;
      --text: #e6ecf8;
      --muted: #8ea0c8;
      --accent: #38bdf8;
      --ok: #34d399;
      --warn: #fbbf24;
      --err: #f87171;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: radial-gradient(circle at top, #131d3b 0%, var(--bg) 70%);
      color: var(--text);
      height: 100vh;
      display: flex;
      flex-direction: column;
      gap: 12px;
      overflow: hidden;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 14px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
    }
    .title {
      font-size: 15px;
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .badge {
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      border: 1px solid var(--border);
      background: #0e1528;
    }
    .badge.ok { color: var(--ok); border-color: rgba(52, 211, 153, 0.45); }
    .badge.host { color: #60a5fa; border-color: rgba(96, 165, 250, 0.45); }
    .badge.display { color: #c084fc; border-color: rgba(192, 132, 252, 0.45); }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .metric {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
    }
    .metric-label {
      font-size: 10px;
      color: var(--muted);
      text-transform: uppercase;
      margin-bottom: 4px;
    }
    .metric-value {
      font-size: 13px;
      font-weight: 700;
      color: var(--text);
      word-break: break-all;
    }
    .panel {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      gap: 8px;
    }
    .panel-title {
      font-size: 11px;
      color: var(--muted);
      text-transform: uppercase;
      display: flex;
      justify-content: space-between;
    }
    pre {
      margin: 0;
      flex: 1;
      overflow: hidden;
      font-size: 11px;
      line-height: 1.45;
      color: #cbd5e1;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .dc-box {
      background: #0b1326;
      border: 1px solid #1e2c52;
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 12px;
      color: var(--ok);
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="title">PULSE ARENA // WEBRTC SESSION</div>
    <div style="display:flex; gap:8px; align-items:center;">
      <span id="role-badge" class="badge">ROLE</span>
      <span id="state-badge" class="badge">NEW</span>
    </div>
  </div>

  <div class="grid">
    <div class="metric">
      <div class="metric-label">Session / Device</div>
      <div id="ids-val" class="metric-value">-</div>
    </div>
    <div class="metric">
      <div class="metric-label">ICE Policy &amp; Candidate</div>
      <div id="ice-val" class="metric-value">-</div>
    </div>
    <div class="metric">
      <div class="metric-label">Transport / RTT</div>
      <div id="rtt-val" class="metric-value">-</div>
    </div>
    <div class="metric">
      <div class="metric-label">Bytes Sent / Recv</div>
      <div id="bytes-val" class="metric-value">-</div>
    </div>
  </div>

  <div class="dc-box" id="dc-val">DataChannel: initializing...</div>

  <div class="panel">
    <div class="panel-title">
      <span>Signaling &amp; ICE Trace (Redacted)</span>
      <span id="trace-count">0 events</span>
    </div>
    <pre id="trace-log"></pre>
  </div>

  <script src="/demo/socket.io.min.js"></script>
  <script>
    (function () {
      const params = new URLSearchParams(window.location.search);
      const role = params.get('role') === 'display' ? 'display' : 'host';
      const sessionId = params.get('sessionId') || '';
      const token = params.get('token') || '';
      const icePolicy = params.get('icePolicy') === 'relay' ? 'relay' : 'all';
      const targetRole = role === 'host' ? 'display' : 'host';

      const roleBadge = document.getElementById('role-badge');
      const stateBadge = document.getElementById('state-badge');
      const idsVal = document.getElementById('ids-val');
      const iceVal = document.getElementById('ice-val');
      const rttVal = document.getElementById('rtt-val');
      const bytesVal = document.getElementById('bytes-val');
      const dcVal = document.getElementById('dc-val');
      const traceLog = document.getElementById('trace-log');
      const traceCount = document.getElementById('trace-count');

      roleBadge.textContent = role.toUpperCase();
      roleBadge.classList.add(role);

      const state = {
        role,
        sessionId,
        deviceId: '',
        peerDeviceId: '',
        icePolicy,
        connectionState: 'new',
        iceConnectionState: 'new',
        pingPongOk: false,
        messages: [],
        trace: [],
        error: null,
        connectedAtMs: 0,
        createdAtMs: performance.now(),
        stats: null,
      };
      window.__webrtcDemo = state;

      function scrubCandidate(raw) {
        return String(raw)
          .replace(/(candidate:\\S+\\s+\\d+\\s+\\S+\\s+\\d+\\s+)(\\S+)(\\s+\\d+\\s+typ\\s+\\S+)/gi, '$1[redacted-ip]$3')
          .replace(/\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b/g, '[redacted-ip]')
          .replace(/\\braddr\\s+\\S+/gi, 'raddr [redacted-ip]');
      }

      function addTrace(event, detail) {
        const entry = {
          at: new Date().toISOString(),
          actor: role,
          event,
          detail,
        };
        state.trace.push(entry);
        traceCount.textContent = state.trace.length + ' events';
        const lines = state.trace.slice(-14).map((e) => {
          const d = typeof e.detail === 'string' ? scrubCandidate(e.detail) : JSON.stringify(e.detail);
          return '[' + e.at.slice(11, 23) + '] ' + e.event + ' ' + d;
        });
        traceLog.textContent = lines.join('\\n');
      }

      function updateBadges() {
        stateBadge.textContent = state.connectionState.toUpperCase();
        if (state.connectionState === 'connected') {
          stateBadge.classList.add('ok');
        }
        idsVal.textContent = sessionId.slice(0, 12) + '... / ' + (state.deviceId ? state.deviceId.slice(0, 12) + '...' : 'pending');
        iceVal.textContent = 'policy=' + icePolicy + ' | ice=' + state.iceConnectionState +
          (state.stats ? ' | type=' + state.stats.selectedCandidateType : '');
        if (state.stats) {
          rttVal.textContent = state.stats.transportProtocol.toUpperCase() + ' | rtt=' + state.stats.rttMs + 'ms';
          bytesVal.textContent = state.stats.bytesSent + ' B / ' + state.stats.bytesReceived + ' B';
        }
      }

      async function collectStats(pc) {
        const report = await pc.getStats();
        let selectedPair = null;
        let transportStat = null;
        const candidates = new Map();

        report.forEach((stat) => {
          if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
            candidates.set(stat.id, stat);
          } else if (stat.type === 'transport') {
            transportStat = stat;
          }
        });

        const selectedId = transportStat && transportStat.selectedCandidatePairId;
        report.forEach((stat) => {
          if (stat.type === 'candidate-pair') {
            if (
              (selectedId && stat.id === selectedId) ||
              (!selectedPair && (stat.selected || (stat.nominated && stat.state === 'succeeded')))
            ) {
              selectedPair = stat;
            }
          }
        });

        const localCand = selectedPair ? candidates.get(selectedPair.localCandidateId) : null;
        const remoteCand = selectedPair ? candidates.get(selectedPair.remoteCandidateId) : null;
        const candType = (localCand && localCand.candidateType) || 'unknown';
        const remoteType = (remoteCand && remoteCand.candidateType) || 'unknown';
        const protoRaw = ((localCand && localCand.protocol) || 'unknown').toLowerCase();
        const proto = protoRaw === 'udp' || protoRaw === 'tcp' || protoRaw === 'tls' ? protoRaw : 'unknown';
        const rttMs =
          selectedPair && typeof selectedPair.currentRoundTripTime === 'number'
            ? Math.round(selectedPair.currentRoundTripTime * 1000 * 100) / 100
            : 0;
        const bytesSent =
          (selectedPair && typeof selectedPair.bytesSent === 'number' ? selectedPair.bytesSent : 0) ||
          (transportStat && typeof transportStat.bytesSent === 'number' ? transportStat.bytesSent : 0);
        const bytesReceived =
          (selectedPair && typeof selectedPair.bytesReceived === 'number' ? selectedPair.bytesReceived : 0) ||
          (transportStat && typeof transportStat.bytesReceived === 'number' ? transportStat.bytesReceived : 0);

        state.stats = {
          iceConnectionState: pc.iceConnectionState || 'unknown',
          connectionState: pc.connectionState || 'unknown',
          selectedCandidateType: candType,
          remoteCandidateType: remoteType,
          transportProtocol: proto,
          rttMs,
          packetsLost: 0,
          jitterMs: 0,
          bytesSent: Math.max(0, Math.trunc(bytesSent)),
          bytesReceived: Math.max(0, Math.trunc(bytesReceived)),
          connectionDurationMs: Math.max(
            0,
            Math.round((state.connectedAtMs || performance.now()) - state.createdAtMs)
          ),
        };
        updateBadges();
        return state.stats;
      }

      window.__refreshStats = async function () {
        if (window.__pc) {
          return await collectStats(window.__pc);
        }
        return state.stats;
      };

      async function start() {
        updateBadges();
        let iceServers = [];
        if (icePolicy === 'relay') {
          const turnRes = await fetch('/api/sessions/' + encodeURIComponent(sessionId) + '/turn-credentials', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
          });
          const turnJson = await turnRes.json();
          if (!turnRes.ok || !turnJson.ok) {
            throw new Error('TURN credentials failed: ' + JSON.stringify(turnJson));
          }
          iceServers = turnJson.iceServers || [];
          addTrace('turn:credentials', {
            turnConfigured: turnJson.turnConfigured,
            ttlSeconds: turnJson.ttlSeconds,
            urls: iceServers.map((s) => s.urls),
          });
        }

        const socket = window.io('${SESSION_SIGNAL_NAMESPACE}', {
          transports: ['websocket'],
          forceNew: true,
          reconnection: false,
        });

        await new Promise((resolve, reject) => {
          socket.once('connect', resolve);
          socket.once('connect_error', (err) => reject(err));
        });

        const joinAck = await new Promise((resolve, reject) => {
          socket.emit('session:join', { token, sessionId }, (res) => {
            if (!res || !res.ok) reject(new Error((res && res.error) || 'session:join failed'));
            else resolve(res);
          });
        });

        state.deviceId = joinAck.deviceId;
        if (joinAck.session && Array.isArray(joinAck.session.devices)) {
          const peer = joinAck.session.devices.find((d) => d.role === targetRole && d.connected);
          if (peer) state.peerDeviceId = peer.deviceId;
        }
        addTrace('session:joined', { role, deviceId: state.deviceId, peerDeviceId: state.peerDeviceId || null });
        updateBadges();

        const pc = new RTCPeerConnection({
          iceServers,
          iceTransportPolicy: icePolicy,
        });
        window.__pc = pc;

        let remoteDescriptionSet = false;
        const pendingRemoteIce = [];
        let offerStarted = false;

        pc.onconnectionstatechange = () => {
          state.connectionState = pc.connectionState;
          if (pc.connectionState === 'connected' && !state.connectedAtMs) {
            state.connectedAtMs = performance.now();
          }
          addTrace('pc:connectionState', { state: pc.connectionState });
          updateBadges();
          if (pc.connectionState === 'connected') {
            void collectStats(pc);
          }
        };

        pc.oniceconnectionstatechange = () => {
          state.iceConnectionState = pc.iceConnectionState;
          addTrace('pc:iceConnectionState', { state: pc.iceConnectionState });
          updateBadges();
        };

        pc.onicegatheringstatechange = () => {
          addTrace('pc:iceGatheringState', { state: pc.iceGatheringState });
        };

        pc.onicecandidate = ({ candidate }) => {
          if (!candidate || !candidate.candidate) {
            addTrace('ice:gathering-complete', {});
            return;
          }
          addTrace('signal:ice:out', {
            candidate: scrubCandidate(candidate.candidate),
            sdpMid: candidate.sdpMid ?? null,
          });
          socket.emit('signal:ice', {
            type: 'ice',
            protocolVersion: '${SESSION_PROTOCOL_VERSION}',
            sessionId,
            senderDeviceId: state.deviceId,
            targetRole,
            candidate: candidate.candidate,
            sdpMid: candidate.sdpMid ?? null,
            sdpMLineIndex: candidate.sdpMLineIndex ?? null,
          });
        };

        socket.on('signal:ice', async (msg) => {
          addTrace('signal:ice:in', {
            candidate: scrubCandidate(msg.candidate),
            sdpMid: msg.sdpMid ?? null,
          });
          const cand = new RTCIceCandidate({
            candidate: msg.candidate,
            sdpMid: msg.sdpMid ?? undefined,
            sdpMLineIndex: msg.sdpMLineIndex ?? undefined,
          });
          if (!remoteDescriptionSet) {
            pendingRemoteIce.push(cand);
            return;
          }
          await pc.addIceCandidate(cand);
        });

        async function flushPendingIce() {
          for (const cand of pendingRemoteIce.splice(0)) {
            await pc.addIceCandidate(cand);
          }
        }

        function attachDataChannelHandlers(channel) {
          channel.onopen = () => {
            addTrace('datachannel:open', { label: channel.label });
            if (role === 'host') {
              const pingMsg = 'ping:' + icePolicy + ':' + sessionId.slice(0, 8);
              channel.send(pingMsg);
              state.messages.push('sent:' + pingMsg);
              dcVal.textContent = 'DataChannel: sent "' + pingMsg + '", awaiting pong...';
              addTrace('datachannel:send', { msg: pingMsg });
            }
          };
          channel.onmessage = async (ev) => {
            const text = String(ev.data);
            state.messages.push('recv:' + text);
            addTrace('datachannel:recv', { msg: text });
            if (role === 'display' && text.startsWith('ping:')) {
              const pongMsg = 'pong:' + text.slice(5);
              channel.send(pongMsg);
              state.messages.push('sent:' + pongMsg);
              state.pingPongOk = true;
              dcVal.textContent = 'DataChannel: recv "' + text + '" -> sent "' + pongMsg + '"';
              addTrace('datachannel:send', { msg: pongMsg });
              await collectStats(pc);
            } else if (role === 'host' && text.startsWith('pong:')) {
              state.pingPongOk = true;
              dcVal.textContent = 'DataChannel: ping/pong verified ("' + text + '")';
              await collectStats(pc);
            }
          };
        }

        if (role === 'display') {
          pc.ondatachannel = (ev) => {
            attachDataChannelHandlers(ev.channel);
          };

          socket.on('signal:offer', async (msg) => {
            addTrace('signal:offer:in', { sdpBytes: msg.sdp.length });
            await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
            remoteDescriptionSet = true;
            await flushPendingIce();
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            addTrace('signal:answer:out', { sdpBytes: (answer.sdp || '').length });
            socket.emit('signal:answer', {
              type: 'answer',
              protocolVersion: '${SESSION_PROTOCOL_VERSION}',
              sessionId,
              senderDeviceId: state.deviceId,
              targetRole: 'host',
              sdp: answer.sdp || '',
            });
          });

          const emitDisplayReady = () => {
            socket.emit('signal:display-ready', {
              type: 'ready',
              protocolVersion: '${SESSION_PROTOCOL_VERSION}',
              sessionId,
              senderDeviceId: state.deviceId,
              targetRole: 'host',
              status: 'display-ready',
            });
            addTrace('signal:display-ready:out', { status: 'display-ready' });
          };

          socket.on('signal:host-ready', () => {
            addTrace('signal:host-ready:in', { status: 'host-ready' });
            emitDisplayReady();
          });

          if (state.peerDeviceId) {
            emitDisplayReady();
          }
        } else {
          async function startOfferIfReady() {
            if (offerStarted) return;
            offerStarted = true;
            const channel = pc.createDataChannel('pulse-session-test');
            attachDataChannelHandlers(channel);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            addTrace('signal:offer:out', { sdpBytes: (offer.sdp || '').length });
            socket.emit('signal:offer', {
              type: 'offer',
              protocolVersion: '${SESSION_PROTOCOL_VERSION}',
              sessionId,
              senderDeviceId: state.deviceId,
              targetRole: 'display',
              sdp: offer.sdp || '',
            });
          }

          socket.on('signal:answer', async (msg) => {
            addTrace('signal:answer:in', { sdpBytes: msg.sdp.length });
            await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
            remoteDescriptionSet = true;
            await flushPendingIce();
          });

          socket.on('signal:display-ready', () => {
            addTrace('signal:display-ready:in', { status: 'display-ready' });
            void startOfferIfReady();
          });

          socket.on('session:peer-joined', (peer) => {
            if (peer.role === 'display') {
              state.peerDeviceId = peer.deviceId;
              socket.emit('signal:host-ready', {
                type: 'ready',
                protocolVersion: '${SESSION_PROTOCOL_VERSION}',
                sessionId,
                senderDeviceId: state.deviceId,
                targetRole: 'display',
                status: 'host-ready',
              });
              addTrace('signal:host-ready:out', { status: 'host-ready' });
            }
          });

          if (state.peerDeviceId) {
            socket.emit('signal:host-ready', {
              type: 'ready',
              protocolVersion: '${SESSION_PROTOCOL_VERSION}',
              sessionId,
              senderDeviceId: state.deviceId,
              targetRole: 'display',
              status: 'host-ready',
            });
            addTrace('signal:host-ready:out', { status: 'host-ready' });
          }
        }
      }

      start().catch((err) => {
        state.error = err instanceof Error ? err.message : String(err);
        dcVal.textContent = 'Error: ' + state.error;
        dcVal.style.color = '#f87171';
        addTrace('client:error', { message: state.error });
      });
    })();
  </script>
</body>
</html>`;
}

async function httpJson<T>(
  baseUrl: string,
  routePath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

async function waitForPeerReady(page: Page, timeoutMs = 15_000): Promise<PeerRuntimeResult> {
  await page.waitForFunction(
    () => {
      const s = (window as unknown as { __webrtcDemo?: { error?: string; connectionState?: string; pingPongOk?: boolean } }).__webrtcDemo;
      if (!s) return false;
      if (s.error) throw new Error(s.error);
      return s.connectionState === 'connected' && s.pingPongOk === true;
    },
    null,
    { timeout: timeoutMs }
  );

  // Refresh stats right after ping/pong so bytesSent/bytesReceived and RTT are populated
  await page.evaluate(async () => {
    const fn = (window as unknown as { __refreshStats?: () => Promise<unknown> }).__refreshStats;
    if (fn) await fn();
  });

  return await page.evaluate(() => {
    return (window as unknown as { __webrtcDemo: PeerRuntimeResult }).__webrtcDemo;
  });
}

async function runPair(
  browser: Browser,
  baseUrl: string,
  params: {
    sessionId: string;
    hostToken: string;
    displayToken: string;
    icePolicy: 'all' | 'relay';
    screenshotPath?: string;
  }
): Promise<{ hostResult: PeerRuntimeResult; displayResult: PeerRuntimeResult }> {
  const hostCtx: BrowserContext = await browser.newContext({ viewport: { width: 640, height: 720 } });
  const displayCtx: BrowserContext = await browser.newContext({ viewport: { width: 640, height: 720 } });

  try {
    const hostPage = await hostCtx.newPage();
    const displayPage = await displayCtx.newPage();

    const hostErrors: string[] = [];
    const displayErrors: string[] = [];
    hostPage.on('pageerror', (err) => hostErrors.push(err.message));
    displayPage.on('pageerror', (err) => displayErrors.push(err.message));

    const hostUrl =
      `${baseUrl}/demo/webrtc-client?role=host` +
      `&sessionId=${encodeURIComponent(params.sessionId)}` +
      `&token=${encodeURIComponent(params.hostToken)}` +
      `&icePolicy=${params.icePolicy}`;
    const displayUrl =
      `${baseUrl}/demo/webrtc-client?role=display` +
      `&sessionId=${encodeURIComponent(params.sessionId)}` +
      `&token=${encodeURIComponent(params.displayToken)}` +
      `&icePolicy=${params.icePolicy}`;

    await Promise.all([hostPage.goto(hostUrl), displayPage.goto(displayUrl)]);

    const [hostResult, displayResult] = await Promise.all([
      waitForPeerReady(hostPage),
      waitForPeerReady(displayPage),
    ]);

    if (hostErrors.length > 0 || displayErrors.length > 0) {
      throw new Error(`Browser page errors: host=${hostErrors.join('; ')} display=${displayErrors.join('; ')}`);
    }

    if (params.screenshotPath) {
      const [hostPngBuf, displayPngBuf] = await Promise.all([
        hostPage.screenshot(),
        displayPage.screenshot(),
      ]);
      const hostPng = PNG.sync.read(hostPngBuf);
      const displayPng = PNG.sync.read(displayPngBuf);
      const composite = new PNG({ width: 1280, height: 720 });
      PNG.bitblt(hostPng, composite, 0, 0, 640, 720, 0, 0);
      PNG.bitblt(displayPng, composite, 0, 0, 640, 720, 640, 0);
      await fs.mkdir(path.dirname(params.screenshotPath), { recursive: true });
      await fs.writeFile(params.screenshotPath, PNG.sync.write(composite));
    }

    return { hostResult, displayResult };
  } finally {
    await hostCtx.close();
    await displayCtx.close();
  }
}

async function main(): Promise<void> {
  const turnSecret = 'local-demo-turn-secret';
  const prevTurnUrls = process.env.PULSE_TURN_URLS;
  const prevTurnSecret = process.env.PULSE_TURN_SHARED_SECRET;

  let turnServer: LocalTurnServer | null = null;
  let gameServer: RunningGameServer | null = null;
  let browser: Browser | null = null;

  try {
    turnServer = await startLocalTurnServer({ sharedSecret: turnSecret });
    process.env.PULSE_TURN_URLS = turnServer.url;
    process.env.PULSE_TURN_SHARED_SECRET = turnSecret;

    gameServer = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      serveStatic: false,
      enableExternalGames: false,
      silentLogs: true,
    });

    const socketIoClientBytes = await fs.readFile(SOCKET_IO_CLIENT_PATH);
    const clientHtml = renderClientHtml();

    gameServer.app.get('/demo/socket.io.min.js', (_req: Request, res: Response) => {
      res.status(200).setHeader('Content-Type', 'application/javascript; charset=utf-8').send(socketIoClientBytes);
    });
    gameServer.app.get('/demo/webrtc-client', (_req: Request, res: Response) => {
      res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(clientHtml);
    });

    const baseUrl = `http://127.0.0.1:${gameServer.port}`;
    browser = await chromium.launch({ headless: true });

    // =========================================================================
    // Part A: Direct ICE (iceTransportPolicy: 'all')
    // =========================================================================
    const sessionARes = await httpJson<{
      ok: true;
      sessionId: string;
      hostDeviceId: string;
      hostToken: string;
    }>(baseUrl, '/api/sessions', {
      method: 'POST',
      body: {
        gameId: 'mega-arena',
        hostType: 'laptop',
        supportedTransports: ['webrtc', 'turn-relay', 'websocket'],
      },
    });
    if (sessionARes.status !== 201 || !sessionARes.body.ok) {
      throw new Error(`Part A create session failed: ${JSON.stringify(sessionARes)}`);
    }
    const sessionA = sessionARes.body;

    const displayARes = await httpJson<{
      ok: true;
      deviceId: string;
      joinToken: string;
    }>(baseUrl, `/api/sessions/${sessionA.sessionId}/tokens`, {
      method: 'POST',
      token: sessionA.hostToken,
      body: { role: 'display', ttlSeconds: 180, deviceLabel: 'Demo Display A' },
    });
    if (displayARes.status !== 201 || !displayARes.body.ok) {
      throw new Error(`Part A mint display token failed: ${JSON.stringify(displayARes)}`);
    }

    const partA = await runPair(browser, baseUrl, {
      sessionId: sessionA.sessionId,
      hostToken: sessionA.hostToken,
      displayToken: displayARes.body.joinToken,
      icePolicy: 'all',
      screenshotPath: SCREENSHOT_OUTPUT_PATH,
    });

    const combinedTrace = [...partA.hostResult.trace, ...partA.displayResult.trace]
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((entry) => ({
        at: entry.at,
        actor: entry.actor,
        event: entry.event,
        detail: redactTraceDetail(entry.detail),
      }));

    console.log('=== PART A: DIRECT ICE (iceTransportPolicy: "all") ===');
    console.log(
      JSON.stringify(
        {
          sessionId: sessionA.sessionId,
          hostConnectionState: partA.hostResult.stats.connectionState,
          displayConnectionState: partA.displayResult.stats.connectionState,
          hostCandidateType: partA.hostResult.stats.selectedCandidateType,
          displayCandidateType: partA.displayResult.stats.selectedCandidateType,
          hostPingPongOk: partA.hostResult.pingPongOk,
          displayPingPongOk: partA.displayResult.pingPongOk,
          screenshotPath: SCREENSHOT_OUTPUT_PATH,
          redactedSignalingTrace: combinedTrace,
        },
        null,
        2
      )
    );

    // =========================================================================
    // Part B: Forced-TURN (iceTransportPolicy: 'relay')
    // =========================================================================
    const sessionBRes = await httpJson<{
      ok: true;
      sessionId: string;
      hostDeviceId: string;
      hostToken: string;
    }>(baseUrl, '/api/sessions', {
      method: 'POST',
      body: {
        gameId: 'mega-arena',
        hostType: 'laptop',
        supportedTransports: ['webrtc', 'turn-relay'],
      },
    });
    if (sessionBRes.status !== 201 || !sessionBRes.body.ok) {
      throw new Error(`Part B create session failed: ${JSON.stringify(sessionBRes)}`);
    }
    const sessionB = sessionBRes.body;

    const displayBRes = await httpJson<{
      ok: true;
      deviceId: string;
      joinToken: string;
    }>(baseUrl, `/api/sessions/${sessionB.sessionId}/tokens`, {
      method: 'POST',
      token: sessionB.hostToken,
      body: { role: 'display', ttlSeconds: 180, deviceLabel: 'Demo Display B' },
    });
    if (displayBRes.status !== 201 || !displayBRes.body.ok) {
      throw new Error(`Part B mint display token failed: ${JSON.stringify(displayBRes)}`);
    }

    // Request fresh TURN credentials explicitly to verify endpoint + redact secret before printing
    const turnCredsRes = await httpJson<{
      ok: true;
      iceServers: Array<{ urls: string; username?: string; credential?: string }>;
      ttlSeconds: number;
      expiresAt: number | null;
      turnConfigured: boolean;
      devMode: boolean;
    }>(baseUrl, `/api/sessions/${sessionB.sessionId}/turn-credentials`, {
      method: 'POST',
      token: sessionB.hostToken,
    });
    if (turnCredsRes.status !== 200 || !turnCredsRes.body.ok || !turnCredsRes.body.turnConfigured) {
      throw new Error(`Part B turn-credentials failed: ${JSON.stringify(scrubLogValue(turnCredsRes))}`);
    }

    const partB = await runPair(browser, baseUrl, {
      sessionId: sessionB.sessionId,
      hostToken: sessionB.hostToken,
      displayToken: displayBRes.body.joinToken,
      icePolicy: 'relay',
    });

    if (partB.hostResult.stats.selectedCandidateType !== 'relay') {
      throw new Error(
        `Expected host selectedCandidateType === 'relay', got ${partB.hostResult.stats.selectedCandidateType}`
      );
    }
    if (partB.displayResult.stats.selectedCandidateType !== 'relay') {
      throw new Error(
        `Expected display selectedCandidateType === 'relay', got ${partB.displayResult.stats.selectedCandidateType}`
      );
    }

    const turnStats = turnServer.getStats();
    if (turnStats.packetsRelayedToPeer === 0 || turnStats.packetsRelayedFromPeer === 0) {
      throw new Error(`Expected TURN server to relay packets, got ${JSON.stringify(turnStats)}`);
    }

    const mapIceState = (s: string): ClientTelemetryReport['iceState'] => {
      if (
        s === 'new' ||
        s === 'checking' ||
        s === 'connected' ||
        s === 'completed' ||
        s === 'disconnected' ||
        s === 'failed' ||
        s === 'closed'
      ) {
        return s;
      }
      return 'unknown';
    };

    const hostTelemetry: ClientTelemetryReport = {
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId: sessionB.sessionId,
      deviceId: sessionB.hostDeviceId,
      role: 'host',
      iceState: mapIceState(partB.hostResult.stats.iceConnectionState),
      selectedCandidateType: partB.hostResult.stats.selectedCandidateType,
      transportProtocol: partB.hostResult.stats.transportProtocol,
      rttMs: partB.hostResult.stats.rttMs,
      packetsLost: partB.hostResult.stats.packetsLost,
      jitterMs: partB.hostResult.stats.jitterMs,
      bytesSent: partB.hostResult.stats.bytesSent,
      bytesReceived: partB.hostResult.stats.bytesReceived,
      reconnectCount: 0,
      connectionDurationMs: partB.hostResult.stats.connectionDurationMs,
      timestamp: Date.now(),
    };

    const displayTelemetry: ClientTelemetryReport = {
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId: sessionB.sessionId,
      deviceId: displayBRes.body.deviceId,
      role: 'display',
      iceState: mapIceState(partB.displayResult.stats.iceConnectionState),
      selectedCandidateType: partB.displayResult.stats.selectedCandidateType,
      transportProtocol: partB.displayResult.stats.transportProtocol,
      rttMs: partB.displayResult.stats.rttMs,
      packetsLost: partB.displayResult.stats.packetsLost,
      jitterMs: partB.displayResult.stats.jitterMs,
      bytesSent: partB.displayResult.stats.bytesSent,
      bytesReceived: partB.displayResult.stats.bytesReceived,
      reconnectCount: 0,
      connectionDurationMs: partB.displayResult.stats.connectionDurationMs,
      timestamp: Date.now(),
    };

    const [hostTelRes, displayTelRes] = await Promise.all([
      httpJson<{ ok: boolean }>(baseUrl, `/api/sessions/${sessionB.sessionId}/telemetry`, {
        method: 'POST',
        token: sessionB.hostToken,
        body: hostTelemetry,
      }),
      httpJson<{ ok: boolean }>(baseUrl, `/api/sessions/${sessionB.sessionId}/telemetry`, {
        method: 'POST',
        token: displayBRes.body.joinToken,
        body: displayTelemetry,
      }),
    ]);

    if (hostTelRes.status !== 200 || !hostTelRes.body.ok) {
      throw new Error(`Host telemetry submission failed: ${JSON.stringify(hostTelRes)}`);
    }
    if (displayTelRes.status !== 200 || !displayTelRes.body.ok) {
      throw new Error(`Display telemetry submission failed: ${JSON.stringify(displayTelRes)}`);
    }

    const metricsRes = await httpJson<{ ok: boolean; sessionId: string; metrics: unknown }>(
      baseUrl,
      `/api/sessions/${sessionB.sessionId}/metrics`,
      { token: sessionB.hostToken }
    );

    console.log('=== PART B: FORCED-TURN (iceTransportPolicy: "relay") ===');
    console.log(
      JSON.stringify(
        {
          sessionId: sessionB.sessionId,
          turnServerUrl: turnServer.url,
          turnCredentialsResponse: scrubLogValue(turnCredsRes.body),
          turnServerRelayStats: turnStats,
          host: {
            deviceId: sessionB.hostDeviceId,
            icePolicy: partB.hostResult.icePolicy,
            pingPongOk: partB.hostResult.pingPongOk,
            stats: partB.hostResult.stats,
            telemetrySubmitted: hostTelRes.body,
          },
          display: {
            deviceId: displayBRes.body.deviceId,
            icePolicy: partB.displayResult.icePolicy,
            pingPongOk: partB.displayResult.pingPongOk,
            stats: partB.displayResult.stats,
            telemetrySubmitted: displayTelRes.body,
          },
          sessionMetrics: metricsRes.body,
        },
        null,
        2
      )
    );
  } finally {
    if (prevTurnUrls === undefined) delete process.env.PULSE_TURN_URLS;
    else process.env.PULSE_TURN_URLS = prevTurnUrls;

    if (prevTurnSecret === undefined) delete process.env.PULSE_TURN_SHARED_SECRET;
    else process.env.PULSE_TURN_SHARED_SECRET = prevTurnSecret;

    await browser?.close().catch(() => undefined);
    await gameServer?.close().catch(() => undefined);
    await turnServer?.close().catch(() => undefined);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('session-webrtc-demo failed:', err);
    process.exit(1);
  });
