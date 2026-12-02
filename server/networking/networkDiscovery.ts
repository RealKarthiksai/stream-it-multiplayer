import os from 'node:os';
import QRCode from 'qrcode';
import type { NetworkInterfaceInfo } from '../../shared/types/index.js';

const VIRTUAL_ADAPTER_PATTERN =
  /virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|bluetooth|loopback|tailscale|zerotier|hamachi|npcap/i;
const PREFERRED_LAN_NAME_PATTERN = /wi-fi|wifi|wlan|ethernet|lan/i;

export function isValidIpv4(ip: string): boolean {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

export function isForbiddenHostIp(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return (
    normalized === '' ||
    normalized === 'localhost' ||
    normalized === '0.0.0.0' ||
    normalized === '::1' ||
    normalized.startsWith('127.') ||
    normalized.includes('localhost')
  );
}

function isLinkLocalIpv4(ip: string): boolean {
  return ip.startsWith('169.254.');
}

function isPrivateLanIpv4(ip: string): boolean {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) {
    return true;
  }
  const parts = ip.split('.');
  if (parts.length === 4 && parts[0] === '172') {
    const second = Number(parts[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function scoreInterface(name: string, address: string): { score: number; reason?: string } {
  if (isLinkLocalIpv4(address)) {
    return { score: 1, reason: 'Link-local address (no router DHCP)' };
  }

  const isVirtual = VIRTUAL_ADAPTER_PATTERN.test(name);
  const isPrivate = isPrivateLanIpv4(address);
  const isPreferredName = PREFERRED_LAN_NAME_PATTERN.test(name);

  if (isVirtual) {
    return { score: isPrivate ? 20 : 10, reason: 'Virtual or VPN adapter' };
  }

  let score = isPrivate ? 100 : 50;
  if (address.startsWith('192.168.')) score += 20;
  if (isPreferredName) score += 15;
  return { score };
}

const INTERFACE_CACHE_TTL_MS = 2000;
let cachedInterfaces: { timestamp: number; list: NetworkInterfaceInfo[] } | null = null;

export function discoverLanInterfaces(
  interfacesMap?: NodeJS.Dict<os.NetworkInterfaceInfo[]>,
  options?: { forceRefresh?: boolean }
): NetworkInterfaceInfo[] {
  const useCache = interfacesMap === undefined;
  const now = Date.now();
  if (
    useCache &&
    !options?.forceRefresh &&
    cachedInterfaces &&
    now - cachedInterfaces.timestamp < INTERFACE_CACHE_TTL_MS
  ) {
    return cachedInterfaces.list;
  }

  const rawInterfaces = interfacesMap ?? os.networkInterfaces();
  const results: Array<NetworkInterfaceInfo & { _score: number }> = [];

  for (const [name, entries] of Object.entries(rawInterfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal || isForbiddenHostIp(entry.address)) {
        continue;
      }
      const { score, reason } = scoreInterface(name, entry.address);
      results.push({
        name,
        address: entry.address,
        family: 'IPv4',
        internal: false,
        recommended: false,
        ...(reason ? { reason } : {}),
        _score: score,
      });
    }
  }

  results.sort((a, b) => b._score - a._score || a.name.localeCompare(b.name));

  if (results[0] && results[0]._score >= 50) {
    results[0].recommended = true;
  }

  const clean = results.map(({ _score: _ignored, ...info }) => info);
  if (useCache) {
    cachedInterfaces = { timestamp: now, list: clean };
  }
  return clean;
}

export function pickPrimaryLanIp(interfaces: NetworkInterfaceInfo[]): string | null {
  const recommended = interfaces.find((item) => item.recommended);
  if (recommended) return recommended.address;
  const nonLinkLocal = interfaces.find((item) => !isLinkLocalIpv4(item.address));
  if (nonLinkLocal) return nonLinkLocal.address;
  return interfaces[0]?.address ?? null;
}

export function buildJoinUrl(
  ip: string,
  port: number,
  roomCode: string,
  protocol: 'http' | 'https' = 'http',
  telemetrySessionId?: string
): string {
  const trimmedIp = ip.trim();
  if (isForbiddenHostIp(trimmedIp) || !isValidIpv4(trimmedIp)) {
    throw new Error(`Refusing to build join URL with invalid or local-only address "${ip}"`);
  }
  const telemetryQuery = telemetrySessionId
    ? `?telemetrySessionId=${encodeURIComponent(telemetrySessionId)}`
    : '';
  return `${protocol}://${trimmedIp}:${port}/join/${roomCode.trim().toUpperCase()}${telemetryQuery}`;
}

export function buildTrustUrl(ip: string, httpPort: number, roomCode?: string): string {
  const trimmedIp = ip.trim();
  if (isForbiddenHostIp(trimmedIp) || !isValidIpv4(trimmedIp)) {
    throw new Error(`Refusing to build trust URL with invalid or local-only address "${ip}"`);
  }
  const suffix = roomCode?.trim() ? `?room=${encodeURIComponent(roomCode.trim().toUpperCase())}` : '';
  return `http://${trimmedIp}:${httpPort}/trust${suffix}`;
}

export async function generateJoinQrDataUrl(joinUrl: string): Promise<string> {
  const parsed = new URL(joinUrl);
  if (isForbiddenHostIp(parsed.hostname)) {
    throw new Error(`Refusing to generate QR code for non-LAN host "${parsed.hostname}"`);
  }

  return QRCode.toDataURL(joinUrl, {
    width: 320,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#090D18',
      light: '#FFFFFF',
    },
  });
}
