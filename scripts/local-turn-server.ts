/**
 * Lightweight RFC 5766 / RFC 5389 UDP TURN server in Node.js (`dgram`) for local
 * and CI forced-TURN testing.
 *
 * WARNING: This is strictly a local dev/test TURN server for localhost/CI verification
 * (e.g. `iceTransportPolicy: 'relay'`). It is NOT a substitute for production
 * cross-network coturn deployments.
 */

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';

const STUN_MAGIC_COOKIE = 0x2112a442;
const STUN_HEADER_BYTES = 20;
const FINGERPRINT_XOR = 0x5354554e;

// STUN / TURN message types
const MSG_BINDING_REQUEST = 0x0001;
const MSG_BINDING_SUCCESS = 0x0101;
const MSG_ALLOCATE_REQUEST = 0x0003;
const MSG_ALLOCATE_SUCCESS = 0x0103;
const MSG_ALLOCATE_ERROR = 0x0113;
const MSG_REFRESH_REQUEST = 0x0004;
const MSG_REFRESH_SUCCESS = 0x0104;
const MSG_REFRESH_ERROR = 0x0114;
const MSG_CREATE_PERMISSION_REQUEST = 0x0008;
const MSG_CREATE_PERMISSION_SUCCESS = 0x0108;
const MSG_CREATE_PERMISSION_ERROR = 0x0118;
const MSG_CHANNEL_BIND_REQUEST = 0x0009;
const MSG_CHANNEL_BIND_SUCCESS = 0x0109;
const MSG_CHANNEL_BIND_ERROR = 0x0119;
const MSG_SEND_INDICATION = 0x0016;
const MSG_DATA_INDICATION = 0x0017;

// STUN / TURN attribute types
const ATTR_USERNAME = 0x0006;
const ATTR_MESSAGE_INTEGRITY = 0x0008;
const ATTR_ERROR_CODE = 0x0009;
const ATTR_CHANNEL_NUMBER = 0x000c;
const ATTR_LIFETIME = 0x000d;
const ATTR_XOR_PEER_ADDRESS = 0x0012;
const ATTR_DATA = 0x0013;
const ATTR_REALM = 0x0014;
const ATTR_NONCE = 0x0015;
const ATTR_XOR_RELAYED_ADDRESS = 0x0016;
const ATTR_REQUESTED_TRANSPORT = 0x0019;
const ATTR_XOR_MAPPED_ADDRESS = 0x0020;
const ATTR_SOFTWARE = 0x8022;
const ATTR_FINGERPRINT = 0x8028;

const DEFAULT_LIFETIME_SECONDS = 600;
const MAX_LIFETIME_SECONDS = 3600;
const NONCE_TTL_MS = 10 * 60 * 1000;
const SOFTWARE_NAME = 'PulseLocalTestTURN/1.0 (dev-only)';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function hmacSha1Base64(secret: string, value: string): string {
  return crypto.createHmac('sha1', secret).update(value).digest('base64');
}

function computeLongTermKey(username: string, realm: string, password: string): Buffer {
  return crypto.createHash('md5').update(`${username}:${realm}:${password}`).digest();
}

function timingSafeEqualBuf(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface ParsedAttr {
  type: number;
  value: Buffer;
  offset: number;
}

interface ParsedStunMessage {
  type: number;
  length: number;
  transactionId: Buffer;
  attrs: ParsedAttr[];
  raw: Buffer;
}

function parseStunMessage(buf: Buffer): ParsedStunMessage | null {
  if (buf.length < STUN_HEADER_BYTES) return null;
  const type = buf.readUInt16BE(0);
  // Top two bits of a STUN message MUST be 00.
  if ((type & 0xc000) !== 0) return null;
  const length = buf.readUInt16BE(2);
  const magic = buf.readUInt32BE(4);
  if (magic !== STUN_MAGIC_COOKIE) return null;
  if (length % 4 !== 0 || buf.length < STUN_HEADER_BYTES + length) return null;

  const transactionId = buf.subarray(8, 20);
  const attrs: ParsedAttr[] = [];
  let offset = STUN_HEADER_BYTES;
  const end = STUN_HEADER_BYTES + length;

  while (offset + 4 <= end) {
    const attrType = buf.readUInt16BE(offset);
    const attrLen = buf.readUInt16BE(offset + 2);
    const valueStart = offset + 4;
    const valueEnd = valueStart + attrLen;
    if (valueEnd > end) return null;
    attrs.push({
      type: attrType,
      value: buf.subarray(valueStart, valueEnd),
      offset,
    });
    const paddedLen = (attrLen + 3) & ~3;
    offset = valueStart + paddedLen;
  }

  return { type, length, transactionId, attrs, raw: buf.subarray(0, end) };
}

function getAttr(msg: ParsedStunMessage, type: number): ParsedAttr | undefined {
  return msg.attrs.find((a) => a.type === type);
}

function getAllAttrs(msg: ParsedStunMessage, type: number): ParsedAttr[] {
  return msg.attrs.filter((a) => a.type === type);
}

function parseIpv4Bytes(ip: string): Buffer {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error(`Invalid IPv4 address: ${ip}`);
  }
  return Buffer.from(parts);
}

function decodeXorAddress(value: Buffer, transactionId: Buffer): { address: string; port: number } | null {
  if (value.length < 8) return null;
  const family = value[1];
  const xorPort = value.readUInt16BE(2);
  const port = xorPort ^ (STUN_MAGIC_COOKIE >>> 16);

  if (family === 0x01) {
    if (value.length < 8) return null;
    const cookieBytes = Buffer.allocUnsafe(4);
    cookieBytes.writeUInt32BE(STUN_MAGIC_COOKIE, 0);
    const addr = [
      value[4]! ^ cookieBytes[0]!,
      value[5]! ^ cookieBytes[1]!,
      value[6]! ^ cookieBytes[2]!,
      value[7]! ^ cookieBytes[3]!,
    ].join('.');
    return { address: addr, port };
  }

  if (family === 0x02 && value.length >= 20) {
    const mask = Buffer.allocUnsafe(16);
    mask.writeUInt32BE(STUN_MAGIC_COOKIE, 0);
    transactionId.copy(mask, 4, 0, 12);
    const rawIp = Buffer.allocUnsafe(16);
    for (let i = 0; i < 16; i++) {
      rawIp[i] = value[4 + i]! ^ mask[i]!;
    }
    const groups: string[] = [];
    for (let i = 0; i < 16; i += 2) {
      groups.push(rawIp.readUInt16BE(i).toString(16));
    }
    return { address: groups.join(':'), port };
  }

  return null;
}

function encodeXorAddress(address: string, port: number, transactionId: Buffer): Buffer {
  const cleanAddr = address.startsWith('::ffff:') ? address.slice(7) : address;
  if (net.isIPv4(cleanAddr)) {
    const ipBytes = parseIpv4Bytes(cleanAddr);
    const cookieBytes = Buffer.allocUnsafe(4);
    cookieBytes.writeUInt32BE(STUN_MAGIC_COOKIE, 0);
    const out = Buffer.allocUnsafe(8);
    out[0] = 0x00;
    out[1] = 0x01;
    out.writeUInt16BE((port ^ (STUN_MAGIC_COOKIE >>> 16)) & 0xffff, 2);
    for (let i = 0; i < 4; i++) {
      out[4 + i] = ipBytes[i]! ^ cookieBytes[i]!;
    }
    return out;
  }

  // Fallback for IPv6 loopback if ever needed
  const out = Buffer.alloc(20);
  out[0] = 0x00;
  out[1] = 0x02;
  out.writeUInt16BE((port ^ (STUN_MAGIC_COOKIE >>> 16)) & 0xffff, 2);
  const rawIp = Buffer.alloc(16);
  if (cleanAddr === '::1') {
    rawIp[15] = 1;
  }
  const mask = Buffer.allocUnsafe(16);
  mask.writeUInt32BE(STUN_MAGIC_COOKIE, 0);
  transactionId.copy(mask, 4, 0, 12);
  for (let i = 0; i < 16; i++) {
    out[4 + i] = rawIp[i]! ^ mask[i]!;
  }
  return out;
}

function encodeErrorCode(code: number, reason: string): Buffer {
  const reasonBuf = Buffer.from(reason, 'utf8');
  const out = Buffer.allocUnsafe(4 + reasonBuf.length);
  out[0] = 0;
  out[1] = 0;
  out[2] = Math.floor(code / 100) & 0x07;
  out[3] = code % 100;
  reasonBuf.copy(out, 4);
  return out;
}

function encodeUint32(val: number): Buffer {
  const out = Buffer.allocUnsafe(4);
  out.writeUInt32BE(val >>> 0, 0);
  return out;
}

interface StunAttrSpec {
  type: number;
  value: Buffer;
}

function buildStunMessage(
  type: number,
  transactionId: Buffer,
  attrs: StunAttrSpec[],
  options: { integrityKey?: Buffer; fingerprint?: boolean } = {}
): Buffer {
  const chunks: Buffer[] = [];
  let bodyLen = 0;

  for (const attr of attrs) {
    const padLen = (4 - (attr.value.length % 4)) % 4;
    const attrBuf = Buffer.alloc(4 + attr.value.length + padLen);
    attrBuf.writeUInt16BE(attr.type, 0);
    attrBuf.writeUInt16BE(attr.value.length, 2);
    attr.value.copy(attrBuf, 4);
    chunks.push(attrBuf);
    bodyLen += attrBuf.length;
  }

  if (options.integrityKey) {
    const header = Buffer.allocUnsafe(STUN_HEADER_BYTES);
    header.writeUInt16BE(type, 0);
    // RFC 5389 §15.4: length up to and including MESSAGE-INTEGRITY (24 bytes)
    header.writeUInt16BE(bodyLen + 24, 2);
    header.writeUInt32BE(STUN_MAGIC_COOKIE, 4);
    transactionId.copy(header, 8, 0, 12);

    const hmacInput = Buffer.concat([header, ...chunks]);
    const digest = crypto.createHmac('sha1', options.integrityKey).update(hmacInput).digest();
    const miAttr = Buffer.allocUnsafe(24);
    miAttr.writeUInt16BE(ATTR_MESSAGE_INTEGRITY, 0);
    miAttr.writeUInt16BE(20, 2);
    digest.copy(miAttr, 4);
    chunks.push(miAttr);
    bodyLen += 24;
  }

  const useFingerprint = options.fingerprint !== false;
  if (useFingerprint) {
    const header = Buffer.allocUnsafe(STUN_HEADER_BYTES);
    header.writeUInt16BE(type, 0);
    // RFC 5389 §15.5: length includes FINGERPRINT (8 bytes)
    header.writeUInt16BE(bodyLen + 8, 2);
    header.writeUInt32BE(STUN_MAGIC_COOKIE, 4);
    transactionId.copy(header, 8, 0, 12);

    const crcInput = Buffer.concat([header, ...chunks]);
    const fpVal = (crc32(crcInput) ^ FINGERPRINT_XOR) >>> 0;
    const fpAttr = Buffer.allocUnsafe(8);
    fpAttr.writeUInt16BE(ATTR_FINGERPRINT, 0);
    fpAttr.writeUInt16BE(4, 2);
    fpAttr.writeUInt32BE(fpVal, 4);
    chunks.push(fpAttr);
    bodyLen += 8;
  }

  const finalHeader = Buffer.allocUnsafe(STUN_HEADER_BYTES);
  finalHeader.writeUInt16BE(type, 0);
  finalHeader.writeUInt16BE(bodyLen, 2);
  finalHeader.writeUInt32BE(STUN_MAGIC_COOKIE, 4);
  transactionId.copy(finalHeader, 8, 0, 12);

  return Buffer.concat([finalHeader, ...chunks]);
}

function verifyMessageIntegrity(msg: ParsedStunMessage, key: Buffer): boolean {
  const miAttr = getAttr(msg, ATTR_MESSAGE_INTEGRITY);
  if (!miAttr || miAttr.value.length !== 20) return false;

  // RFC 5389 §15.4: adjust STUN header length to point right after MESSAGE-INTEGRITY.
  const adjustedLen = miAttr.offset - STUN_HEADER_BYTES + 24;
  const prefix = Buffer.from(msg.raw.subarray(0, miAttr.offset));
  prefix.writeUInt16BE(adjustedLen, 2);
  const expected = crypto.createHmac('sha1', key).update(prefix).digest();
  return timingSafeEqualBuf(miAttr.value, expected);
}

interface ChannelBinding {
  channel: number;
  address: string;
  port: number;
  expiresAt: number;
}

interface TurnAllocation {
  clientKey: string;
  clientAddress: string;
  clientPort: number;
  relaySocket: dgram.Socket;
  relayAddress: string;
  relayPort: number;
  username: string;
  key: Buffer;
  expiresAt: number;
  permissions: Set<string>;
  channelsByNumber: Map<number, ChannelBinding>;
  channelsByPeer: Map<string, ChannelBinding>;
  lastTxIdHex: string;
  lastAllocateResponse: Buffer;
}

export interface StartLocalTurnServerOptions {
  sharedSecret: string;
  realm?: string;
  host?: string;
  port?: number;
}

export interface LocalTurnServer {
  url: string;
  host: string;
  port: number;
  realm: string;
  getStats: () => {
    activeAllocations: number;
    packetsRelayedToPeer: number;
    packetsRelayedFromPeer: number;
  };
  close: () => Promise<void>;
}

export async function startLocalTurnServer(
  options: StartLocalTurnServerOptions
): Promise<LocalTurnServer> {
  const sharedSecret = options.sharedSecret;
  if (!sharedSecret) {
    throw new Error('startLocalTurnServer requires a non-empty sharedSecret');
  }
  const realm = options.realm ?? 'pulse-arena.local';
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 0;

  const socket = dgram.createSocket('udp4');
  const allocations = new Map<string, TurnAllocation>();
  const nonces = new Map<string, number>();

  let packetsRelayedToPeer = 0;
  let packetsRelayedFromPeer = 0;
  let closed = false;

  function issueNonce(): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    nonces.set(nonce, Date.now() + NONCE_TTL_MS);
    return nonce;
  }

  function isValidNonce(nonce: string): boolean {
    const exp = nonces.get(nonce);
    if (!exp) return false;
    if (Date.now() > exp) {
      nonces.delete(nonce);
      return false;
    }
    return true;
  }

  function validateEphemeralCredentials(username: string): boolean {
    // coturn REST format: "<expiry>:<sessionId>:<deviceId>" (or "<expiry>:...")
    const colonIdx = username.indexOf(':');
    if (colonIdx <= 0) return false;
    const expiryStr = username.slice(0, colonIdx);
    const expirySec = Number.parseInt(expiryStr, 10);
    if (!Number.isFinite(expirySec) || String(expirySec) !== expiryStr) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return expirySec >= nowSec;
  }

  function removeAllocation(clientKey: string): void {
    const alloc = allocations.get(clientKey);
    if (!alloc) return;
    allocations.delete(clientKey);
    try {
      alloc.relaySocket.close();
    } catch {
      // ignore if already closed
    }
  }

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, exp] of nonces.entries()) {
      if (now > exp) nonces.delete(k);
    }
    for (const [k, alloc] of allocations.entries()) {
      if (now > alloc.expiresAt) {
        removeAllocation(k);
      }
    }
  }, 15_000);
  cleanupTimer.unref();

  function sendError(
    errorType: number,
    transactionId: Buffer,
    code: number,
    reason: string,
    rinfo: dgram.RemoteInfo,
    extraAttrs: StunAttrSpec[] = [],
    integrityKey?: Buffer
  ): void {
    const attrs: StunAttrSpec[] = [
      { type: ATTR_ERROR_CODE, value: encodeErrorCode(code, reason) },
      ...extraAttrs,
      { type: ATTR_SOFTWARE, value: Buffer.from(SOFTWARE_NAME, 'utf8') },
    ];
    const packet = buildStunMessage(errorType, transactionId, attrs, { integrityKey });
    socket.send(packet, rinfo.port, rinfo.address);
  }

  function authenticateRequest(
    msg: ParsedStunMessage,
    errorType: number,
    rinfo: dgram.RemoteInfo
  ): { username: string; key: Buffer } | null {
    const userAttr = getAttr(msg, ATTR_USERNAME);
    const realmAttr = getAttr(msg, ATTR_REALM);
    const nonceAttr = getAttr(msg, ATTR_NONCE);
    const miAttr = getAttr(msg, ATTR_MESSAGE_INTEGRITY);

    if (!userAttr || !realmAttr || !nonceAttr || !miAttr) {
      sendError(errorType, msg.transactionId, 401, 'Unauthorized', rinfo, [
        { type: ATTR_REALM, value: Buffer.from(realm, 'utf8') },
        { type: ATTR_NONCE, value: Buffer.from(issueNonce(), 'utf8') },
      ]);
      return null;
    }

    const reqRealm = realmAttr.value.toString('utf8');
    const reqNonce = nonceAttr.value.toString('utf8');
    const username = userAttr.value.toString('utf8');

    if (reqRealm !== realm) {
      sendError(errorType, msg.transactionId, 401, 'Unauthorized', rinfo, [
        { type: ATTR_REALM, value: Buffer.from(realm, 'utf8') },
        { type: ATTR_NONCE, value: Buffer.from(issueNonce(), 'utf8') },
      ]);
      return null;
    }

    if (!isValidNonce(reqNonce)) {
      sendError(errorType, msg.transactionId, 438, 'Stale Nonce', rinfo, [
        { type: ATTR_REALM, value: Buffer.from(realm, 'utf8') },
        { type: ATTR_NONCE, value: Buffer.from(issueNonce(), 'utf8') },
      ]);
      return null;
    }

    if (!validateEphemeralCredentials(username)) {
      sendError(errorType, msg.transactionId, 401, 'Unauthorized', rinfo, [
        { type: ATTR_REALM, value: Buffer.from(realm, 'utf8') },
        { type: ATTR_NONCE, value: Buffer.from(issueNonce(), 'utf8') },
      ]);
      return null;
    }

    const expectedPassword = hmacSha1Base64(sharedSecret, username);
    const key = computeLongTermKey(username, realm, expectedPassword);
    if (!verifyMessageIntegrity(msg, key)) {
      sendError(errorType, msg.transactionId, 401, 'Unauthorized', rinfo, [
        { type: ATTR_REALM, value: Buffer.from(realm, 'utf8') },
        { type: ATTR_NONCE, value: Buffer.from(issueNonce(), 'utf8') },
      ]);
      return null;
    }

    return { username, key };
  }

  function handleBinding(msg: ParsedStunMessage, rinfo: dgram.RemoteInfo): void {
    const resp = buildStunMessage(
      MSG_BINDING_SUCCESS,
      msg.transactionId,
      [
        {
          type: ATTR_XOR_MAPPED_ADDRESS,
          value: encodeXorAddress(rinfo.address, rinfo.port, msg.transactionId),
        },
        { type: ATTR_SOFTWARE, value: Buffer.from(SOFTWARE_NAME, 'utf8') },
      ]
    );
    socket.send(resp, rinfo.port, rinfo.address);
  }

  async function handleAllocate(msg: ParsedStunMessage, rinfo: dgram.RemoteInfo): Promise<void> {
    const auth = authenticateRequest(msg, MSG_ALLOCATE_ERROR, rinfo);
    if (!auth) return;

    const clientKey = `${rinfo.address}:${rinfo.port}`;
    const txIdHex = msg.transactionId.toString('hex');
    const existing = allocations.get(clientKey);
    if (existing) {
      if (existing.lastTxIdHex === txIdHex) {
        socket.send(existing.lastAllocateResponse, rinfo.port, rinfo.address);
        return;
      }
      sendError(
        MSG_ALLOCATE_ERROR,
        msg.transactionId,
        437,
        'Allocation Mismatch',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const transportAttr = getAttr(msg, ATTR_REQUESTED_TRANSPORT);
    if (!transportAttr || transportAttr.value.length < 4 || transportAttr.value[0] !== 17) {
      sendError(
        MSG_ALLOCATE_ERROR,
        msg.transactionId,
        442,
        'Unsupported Transport Protocol',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const lifetimeAttr = getAttr(msg, ATTR_LIFETIME);
    let lifetimeSeconds = DEFAULT_LIFETIME_SECONDS;
    if (lifetimeAttr && lifetimeAttr.value.length >= 4) {
      const reqLifetime = lifetimeAttr.value.readUInt32BE(0);
      lifetimeSeconds = Math.max(1, Math.min(MAX_LIFETIME_SECONDS, reqLifetime || DEFAULT_LIFETIME_SECONDS));
    }

    const relaySocket = dgram.createSocket('udp4');
    await new Promise<void>((resolve, reject) => {
      relaySocket.once('error', reject);
      relaySocket.bind(0, host, () => {
        relaySocket.off('error', reject);
        resolve();
      });
    });

    if (closed) {
      try {
        relaySocket.close();
      } catch {
        // ignore
      }
      return;
    }

    const relayAddr = relaySocket.address();
    const alloc: TurnAllocation = {
      clientKey,
      clientAddress: rinfo.address,
      clientPort: rinfo.port,
      relaySocket,
      relayAddress: relayAddr.address,
      relayPort: relayAddr.port,
      username: auth.username,
      key: auth.key,
      expiresAt: Date.now() + lifetimeSeconds * 1000,
      permissions: new Set<string>(),
      channelsByNumber: new Map(),
      channelsByPeer: new Map(),
      lastTxIdHex: txIdHex,
      lastAllocateResponse: Buffer.alloc(0),
    };

    relaySocket.on('message', (peerMsg, peerRinfo) => {
      if (closed) return;
      if (!alloc.permissions.has(peerRinfo.address)) {
        return;
      }

      packetsRelayedFromPeer += 1;
      const peerKey = `${peerRinfo.address}:${peerRinfo.port}`;
      const channelBinding = alloc.channelsByPeer.get(peerKey);

      if (channelBinding && Date.now() <= channelBinding.expiresAt) {
        const packet = Buffer.allocUnsafe(4 + peerMsg.length);
        packet.writeUInt16BE(channelBinding.channel, 0);
        packet.writeUInt16BE(peerMsg.length, 2);
        peerMsg.copy(packet, 4);
        socket.send(packet, alloc.clientPort, alloc.clientAddress);
        return;
      }

      const txId = crypto.randomBytes(12);
      const dataInd = buildStunMessage(MSG_DATA_INDICATION, txId, [
        {
          type: ATTR_XOR_PEER_ADDRESS,
          value: encodeXorAddress(peerRinfo.address, peerRinfo.port, txId),
        },
        { type: ATTR_DATA, value: peerMsg },
      ]);
      socket.send(dataInd, alloc.clientPort, alloc.clientAddress);
    });

    const response = buildStunMessage(
      MSG_ALLOCATE_SUCCESS,
      msg.transactionId,
      [
        {
          type: ATTR_XOR_RELAYED_ADDRESS,
          value: encodeXorAddress(alloc.relayAddress, alloc.relayPort, msg.transactionId),
        },
        { type: ATTR_LIFETIME, value: encodeUint32(lifetimeSeconds) },
        {
          type: ATTR_XOR_MAPPED_ADDRESS,
          value: encodeXorAddress(rinfo.address, rinfo.port, msg.transactionId),
        },
        { type: ATTR_SOFTWARE, value: Buffer.from(SOFTWARE_NAME, 'utf8') },
      ],
      { integrityKey: auth.key }
    );
    alloc.lastAllocateResponse = response;
    allocations.set(clientKey, alloc);
    socket.send(response, rinfo.port, rinfo.address);
  }

  function handleRefresh(msg: ParsedStunMessage, rinfo: dgram.RemoteInfo): void {
    const auth = authenticateRequest(msg, MSG_REFRESH_ERROR, rinfo);
    if (!auth) return;

    const clientKey = `${rinfo.address}:${rinfo.port}`;
    const alloc = allocations.get(clientKey);
    if (!alloc) {
      sendError(
        MSG_REFRESH_ERROR,
        msg.transactionId,
        437,
        'Allocation Mismatch',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const lifetimeAttr = getAttr(msg, ATTR_LIFETIME);
    let lifetimeSeconds = DEFAULT_LIFETIME_SECONDS;
    if (lifetimeAttr && lifetimeAttr.value.length >= 4) {
      const reqLifetime = lifetimeAttr.value.readUInt32BE(0);
      lifetimeSeconds = reqLifetime === 0 ? 0 : Math.min(MAX_LIFETIME_SECONDS, reqLifetime);
    }

    if (lifetimeSeconds === 0) {
      removeAllocation(clientKey);
    } else {
      alloc.expiresAt = Date.now() + lifetimeSeconds * 1000;
    }

    const resp = buildStunMessage(
      MSG_REFRESH_SUCCESS,
      msg.transactionId,
      [
        { type: ATTR_LIFETIME, value: encodeUint32(lifetimeSeconds) },
        { type: ATTR_SOFTWARE, value: Buffer.from(SOFTWARE_NAME, 'utf8') },
      ],
      { integrityKey: auth.key }
    );
    socket.send(resp, rinfo.port, rinfo.address);
  }

  function handleCreatePermission(msg: ParsedStunMessage, rinfo: dgram.RemoteInfo): void {
    const auth = authenticateRequest(msg, MSG_CREATE_PERMISSION_ERROR, rinfo);
    if (!auth) return;

    const clientKey = `${rinfo.address}:${rinfo.port}`;
    const alloc = allocations.get(clientKey);
    if (!alloc) {
      sendError(
        MSG_CREATE_PERMISSION_ERROR,
        msg.transactionId,
        437,
        'Allocation Mismatch',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const peerAttrs = getAllAttrs(msg, ATTR_XOR_PEER_ADDRESS);
    if (peerAttrs.length === 0) {
      sendError(
        MSG_CREATE_PERMISSION_ERROR,
        msg.transactionId,
        400,
        'Bad Request',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    for (const attr of peerAttrs) {
      const peer = decodeXorAddress(attr.value, msg.transactionId);
      if (peer) {
        alloc.permissions.add(peer.address);
      }
    }

    const resp = buildStunMessage(
      MSG_CREATE_PERMISSION_SUCCESS,
      msg.transactionId,
      [{ type: ATTR_SOFTWARE, value: Buffer.from(SOFTWARE_NAME, 'utf8') }],
      { integrityKey: auth.key }
    );
    socket.send(resp, rinfo.port, rinfo.address);
  }

  function handleChannelBind(msg: ParsedStunMessage, rinfo: dgram.RemoteInfo): void {
    const auth = authenticateRequest(msg, MSG_CHANNEL_BIND_ERROR, rinfo);
    if (!auth) return;

    const clientKey = `${rinfo.address}:${rinfo.port}`;
    const alloc = allocations.get(clientKey);
    if (!alloc) {
      sendError(
        MSG_CHANNEL_BIND_ERROR,
        msg.transactionId,
        437,
        'Allocation Mismatch',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const chanAttr = getAttr(msg, ATTR_CHANNEL_NUMBER);
    const peerAttr = getAttr(msg, ATTR_XOR_PEER_ADDRESS);
    if (!chanAttr || chanAttr.value.length < 4 || !peerAttr) {
      sendError(
        MSG_CHANNEL_BIND_ERROR,
        msg.transactionId,
        400,
        'Bad Request',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const channel = chanAttr.value.readUInt16BE(0);
    const peer = decodeXorAddress(peerAttr.value, msg.transactionId);
    if (channel < 0x4000 || channel > 0x7fff || !peer) {
      sendError(
        MSG_CHANNEL_BIND_ERROR,
        msg.transactionId,
        400,
        'Bad Request',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const peerKey = `${peer.address}:${peer.port}`;
    const existingByChan = alloc.channelsByNumber.get(channel);
    if (existingByChan && `${existingByChan.address}:${existingByChan.port}` !== peerKey) {
      sendError(
        MSG_CHANNEL_BIND_ERROR,
        msg.transactionId,
        400,
        'Channel already bound to different peer',
        rinfo,
        [],
        auth.key
      );
      return;
    }

    const binding: ChannelBinding = {
      channel,
      address: peer.address,
      port: peer.port,
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    alloc.channelsByNumber.set(channel, binding);
    alloc.channelsByPeer.set(peerKey, binding);
    alloc.permissions.add(peer.address);

    const resp = buildStunMessage(
      MSG_CHANNEL_BIND_SUCCESS,
      msg.transactionId,
      [{ type: ATTR_SOFTWARE, value: Buffer.from(SOFTWARE_NAME, 'utf8') }],
      { integrityKey: auth.key }
    );
    socket.send(resp, rinfo.port, rinfo.address);
  }

  function handleSendIndication(msg: ParsedStunMessage, rinfo: dgram.RemoteInfo): void {
    const alloc = allocations.get(`${rinfo.address}:${rinfo.port}`);
    if (!alloc) return;

    const peerAttr = getAttr(msg, ATTR_XOR_PEER_ADDRESS);
    const dataAttr = getAttr(msg, ATTR_DATA);
    if (!peerAttr || !dataAttr) return;

    const peer = decodeXorAddress(peerAttr.value, msg.transactionId);
    if (!peer || !alloc.permissions.has(peer.address)) return;

    packetsRelayedToPeer += 1;
    alloc.relaySocket.send(dataAttr.value, peer.port, peer.address);
  }

  function handleChannelData(buf: Buffer, rinfo: dgram.RemoteInfo): void {
    if (buf.length < 4) return;
    const channel = buf.readUInt16BE(0);
    if (channel < 0x4000 || channel > 0x7fff) return;
    const dataLen = buf.readUInt16BE(2);
    if (buf.length < 4 + dataLen) return;

    const alloc = allocations.get(`${rinfo.address}:${rinfo.port}`);
    if (!alloc) return;

    const binding = alloc.channelsByNumber.get(channel);
    if (!binding || Date.now() > binding.expiresAt) return;
    if (!alloc.permissions.has(binding.address)) return;

    const payload = buf.subarray(4, 4 + dataLen);
    packetsRelayedToPeer += 1;
    alloc.relaySocket.send(payload, binding.port, binding.address);
  }

  socket.on('message', (buf, rinfo) => {
    if (closed || buf.length < 4) return;
    // RFC 5766 §11.4: ChannelData has first two bits == 01 (0x4000..0x7FFF)
    const firstWord = buf.readUInt16BE(0);
    if ((firstWord & 0xc000) === 0x4000) {
      handleChannelData(buf, rinfo);
      return;
    }

    const msg = parseStunMessage(buf);
    if (!msg) return;

    switch (msg.type) {
      case MSG_BINDING_REQUEST:
        handleBinding(msg, rinfo);
        break;
      case MSG_ALLOCATE_REQUEST:
        void handleAllocate(msg, rinfo);
        break;
      case MSG_REFRESH_REQUEST:
        handleRefresh(msg, rinfo);
        break;
      case MSG_CREATE_PERMISSION_REQUEST:
        handleCreatePermission(msg, rinfo);
        break;
      case MSG_CHANNEL_BIND_REQUEST:
        handleChannelBind(msg, rinfo);
        break;
      case MSG_SEND_INDICATION:
        handleSendIndication(msg, rinfo);
        break;
      default:
        break;
    }
  });

  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(requestedPort, host, () => {
      socket.off('error', reject);
      resolve();
    });
  });

  const addr = socket.address();
  const port = addr.port;
  const url = `turn:${host}:${port}?transport=udp`;

  return {
    url,
    host,
    port,
    realm,
    getStats: () => ({
      activeAllocations: allocations.size,
      packetsRelayedToPeer,
      packetsRelayedFromPeer,
    }),
    close: async () => {
      if (closed) return;
      closed = true;
      clearInterval(cleanupTimer);
      for (const clientKey of [...allocations.keys()]) {
        removeAllocation(clientKey);
      }
      await new Promise<void>((resolve) => {
        socket.close(() => resolve());
      });
    },
  };
}
