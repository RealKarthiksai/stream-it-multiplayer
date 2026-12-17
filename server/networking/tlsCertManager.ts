import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface TlsCertBundle {
  caKeyPath: string;
  caCertPath: string;
  serverKeyPath: string;
  serverCertPath: string;
  chainCertPath: string;
  caCertPem: string;
  serverKeyPem: string;
  serverCertPem: string;
  chainPem: string;
  caFingerprint256: string;
  sanIps: string[];
  validTo: string;
}

export interface EnsureTlsResult {
  bundle: TlsCertBundle;
  updated: boolean;
}

const CA_VALID_DAYS = 3650;
const LEAF_VALID_DAYS = 825;
const RENEW_MARGIN_MS = 7 * 24 * 60 * 60 * 1000;
/** Marker in the CA subject; a CA without it predates the name constraints and is replaced. */
const CA_LAN_ONLY_MARKER = 'LAN-only';

/**
 * Private, loopback, link-local and overlay-VPN IPv4 ranges the CA may sign for, as
 * [network, mask] pairs. 100.64.0.0/10 is shared address space (RFC 6598) used by
 * Tailscale and carrier-grade NAT, so phones on a tailnet can trust the local CA too.
 */
const PERMITTED_IPV4_RANGES: ReadonlyArray<readonly [string, string]> = [
  ['10.0.0.0', '255.0.0.0'],
  ['172.16.0.0', '255.240.0.0'],
  ['192.168.0.0', '255.255.0.0'],
  ['169.254.0.0', '255.255.0.0'],
  ['127.0.0.0', '255.0.0.0'],
  ['100.64.0.0', '255.192.0.0'],
];

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, octet) => ((acc << 8) | Number(octet)) >>> 0, 0);
}

const PERMITTED_IPV4_MASKS = PERMITTED_IPV4_RANGES.map(
  ([network, mask]) => [ipv4ToInt(network), ipv4ToInt(mask)] as const
);

function isPermittedLanIpv4(ip: string): boolean {
  if (!net.isIPv4(ip)) return false;
  const value = ipv4ToInt(ip);
  return PERMITTED_IPV4_MASKS.some(([network, mask]) => ((value & mask) >>> 0) === network);
}

const CA_NAME_CONSTRAINTS = [
  'critical',
  ...PERMITTED_IPV4_RANGES.map(([network, mask]) => `permitted;IP:${network}/${mask}`),
  'permitted;DNS:localhost',
  'permitted;DNS:local',
].join(', ');

/** Runs a helper process off the event loop, so cert work never stalls socket traffic. */
function execFileAsync(
  file: string,
  args: readonly string[],
  options: { stdio?: 'ignore' | ('ignore' | 'pipe')[]; windowsHide?: boolean } = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      { windowsHide: options.windowsHide ?? true },
      (err) => (err ? reject(err) : resolve())
    );
  });
}

async function resolveOpenSslBinary(): Promise<string> {
  const candidates = [
    process.env.OPENSSL_BIN,
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
    'openssl',
  ].filter((v): v is string => Boolean(v && v.trim().length > 0));

  for (const bin of candidates) {
    if (bin !== 'openssl' && !fs.existsSync(bin)) {
      continue;
    }
    try {
      await execFileAsync(bin, ['version'], { windowsHide: true });
      return bin;
    } catch {
      // Try next candidate
    }
  }

  throw new Error(
    'OpenSSL binary not found. Install OpenSSL or Git for Windows, or set OPENSSL_BIN.'
  );
}

/** IPv6 and public addresses are dropped: they would violate the CA's IP name constraints. */
function normalizeSanIps(ips: readonly string[]): string[] {
  const set = new Set<string>(['127.0.0.1']);
  for (const raw of ips) {
    const trimmed = raw.trim();
    if (isPermittedLanIpv4(trimmed)) set.add(trimmed);
  }
  return Array.from(set).sort();
}

function isLanOnlyCa(pem: string): boolean {
  try {
    return new crypto.X509Certificate(pem).subject.includes(CA_LAN_ONLY_MARKER);
  } catch {
    return false;
  }
}

function isCertStillFresh(pem: string, caPem?: string, requiredIps?: readonly string[]): boolean {
  try {
    const cert = new crypto.X509Certificate(pem);
    const expiryMs = Date.parse(cert.validTo);
    if (!Number.isFinite(expiryMs) || expiryMs - Date.now() < RENEW_MARGIN_MS) {
      return false;
    }
    if (caPem) {
      const ca = new crypto.X509Certificate(caPem);
      if (!cert.verify(ca.publicKey)) {
        return false;
      }
    }
    if (requiredIps) {
      for (const ip of requiredIps) {
        if (!cert.checkIP(ip)) {
          return false;
        }
      }
      if (!cert.checkHost('localhost')) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function extractSanIps(pem: string): string[] {
  try {
    const cert = new crypto.X509Certificate(pem);
    const sanText = cert.subjectAltName ?? '';
    const ips: string[] = [];
    for (const part of sanText.split(',')) {
      const trimmed = part.trim();
      if (trimmed.startsWith('IP Address:')) {
        ips.push(trimmed.slice('IP Address:'.length).trim());
      }
    }
    return ips;
  } catch {
    return [];
  }
}

function buildCaConfig(): string {
  return [
    '[req]',
    'prompt = no',
    'default_md = sha256',
    'distinguished_name = dn',
    'x509_extensions = v3_ca',
    '',
    '[dn]',
    'C = US',
    'O = Pulse Arena Local LAN',
    `CN = Pulse Arena Local Root CA (${CA_LAN_ONLY_MARKER})`,
    '',
    '[v3_ca]',
    'subjectKeyIdentifier = hash',
    'authorityKeyIdentifier = keyid:always,issuer',
    'basicConstraints = critical, CA:TRUE, pathlen:0',
    'keyUsage = critical, digitalSignature, cRLSign, keyCertSign',
    `nameConstraints = ${CA_NAME_CONSTRAINTS}`,
    '',
  ].join('\n');
}

function buildLeafConfig(sanIps: readonly string[]): string {
  const sanLines = ['DNS.1 = localhost'];
  sanIps.forEach((ip, idx) => {
    sanLines.push(`IP.${idx + 1} = ${ip}`);
  });

  return [
    '[req]',
    'prompt = no',
    'default_md = sha256',
    'distinguished_name = dn',
    'req_extensions = v3_req',
    '',
    '[dn]',
    'C = US',
    'O = Pulse Arena Local LAN',
    'CN = Pulse Arena Local Server',
    '',
    '[v3_req]',
    'basicConstraints = critical, CA:FALSE',
    'keyUsage = critical, digitalSignature, keyEncipherment',
    'extendedKeyUsage = serverAuth',
    'subjectKeyIdentifier = hash',
    'subjectAltName = @alt_names',
    '',
    '[alt_names]',
    ...sanLines,
    '',
  ].join('\n');
}

async function runOpenSsl(opensslBin: string, args: string[]): Promise<void> {
  await execFileAsync(opensslBin, args, { windowsHide: true });
}

export type TlsWarningHandler = (code: string, message: string) => void;

/** Owner-only access to a private key. chmod is a no-op for ACLs on Windows, hence icacls. */
async function restrictKeyFile(keyPath: string, onWarning: TlsWarningHandler): Promise<void> {
  fs.chmodSync(keyPath, 0o600);
  if (process.platform !== 'win32') return;
  try {
    await execFileAsync('icacls', [
      keyPath,
      '/inheritance:r',
      '/grant:r',
      `${os.userInfo().username}:F`,
    ]);
  } catch (err) {
    onWarning(
      'TLS_KEY_ACL_WARN',
      `Could not restrict ACL on ${path.basename(keyPath)}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

/**
 * Manages a local Root CA + dynamic multi-SAN leaf TLS certificate for LAN HTTPS access.
 * Keeping a persistent Root CA allows smartphones to trust the CA once even when the laptop's
 * Wi-Fi IP changes and a fresh leaf SAN cert is hot-swapped.
 */
export class LocalTlsCertManager {
  readonly certDir: string;
  private readonly configuredBin?: string;
  private opensslBinPromise: Promise<string> | null = null;
  private readonly onWarning: TlsWarningHandler;

  private readonly warnedIps = new Set<string>();

  constructor(certDir: string, opensslBin?: string, onWarning: TlsWarningHandler = () => {}) {
    this.certDir = path.resolve(certDir);
    this.configuredBin = opensslBin;
    this.onWarning = onWarning;
  }

  private opensslBin(): Promise<string> {
    if (!this.opensslBinPromise) {
      this.opensslBinPromise = Promise.resolve(this.configuredBin ?? resolveOpenSslBinary());
    }
    return this.opensslBinPromise;
  }

  /**
   * IPv4 addresses outside the CA's private ranges (CGNAT 100.64/10 as used by Tailscale, or
   * a public IP) cannot be in the certificate, so phones get a warning at that address.
   */
  private warnUncoveredIps(ips: readonly string[]): void {
    for (const raw of ips) {
      const ip = raw.trim();
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || isPermittedLanIpv4(ip) || this.warnedIps.has(ip)) continue;
      this.warnedIps.add(ip);
      this.onWarning(
        'TLS_IP_NOT_COVERED',
        `${ip} is outside the LAN-only CA's private ranges (10/8, 172.16/12, 192.168/16, 169.254/16), so HTTPS at that address will show a certificate warning. Pick a private Wi-Fi adapter or use HTTP.`
      );
    }
  }

  async ensureCerts(lanIps: readonly string[]): Promise<EnsureTlsResult> {
    fs.mkdirSync(this.certDir, { recursive: true });
    const opensslBin = await this.opensslBin();

    const caKeyPath = path.join(this.certDir, 'pulse-arena-ca.key');
    const caCertPath = path.join(this.certDir, 'pulse-arena-ca.crt');
    const serverKeyPath = path.join(this.certDir, 'pulse-arena-server.key');
    const serverCertPath = path.join(this.certDir, 'pulse-arena-server.crt');
    const chainCertPath = path.join(this.certDir, 'pulse-arena-chain.pem');

    let updated = false;

    const existingCaPem = fs.existsSync(caCertPath) ? fs.readFileSync(caCertPath, 'utf8') : null;
    const existingCaValid =
      fs.existsSync(caKeyPath) &&
      existingCaPem !== null &&
      isLanOnlyCa(existingCaPem) &&
      isCertStillFresh(existingCaPem);

    if (!existingCaValid) {
      const tmpCaCfg = path.join(this.certDir, `.ca-${process.pid}-${Date.now()}.cnf`);
      try {
        fs.writeFileSync(tmpCaCfg, buildCaConfig(), 'utf8');
        await runOpenSsl(opensslBin, [
          'ecparam',
          '-name',
          'prime256v1',
          '-genkey',
          '-noout',
          '-out',
          caKeyPath,
        ]);
        await restrictKeyFile(caKeyPath, this.onWarning);
        await runOpenSsl(opensslBin, [
          'req',
          '-x509',
          '-new',
          '-nodes',
          '-key',
          caKeyPath,
          '-sha256',
          '-days',
          String(CA_VALID_DAYS),
          '-out',
          caCertPath,
          '-config',
          tmpCaCfg,
          '-extensions',
          'v3_ca',
        ]);
        updated = true;
      } finally {
        if (fs.existsSync(tmpCaCfg)) fs.unlinkSync(tmpCaCfg);
      }
    }

    const caCertPem = fs.readFileSync(caCertPath, 'utf8');
    const priorSanIps = fs.existsSync(serverCertPath)
      ? extractSanIps(fs.readFileSync(serverCertPath, 'utf8'))
      : [];
    const targetSanIps = normalizeSanIps([...priorSanIps, ...lanIps]);
    this.warnUncoveredIps(lanIps);

    const existingLeafValid =
      !updated &&
      fs.existsSync(serverKeyPath) &&
      fs.existsSync(serverCertPath) &&
      isCertStillFresh(fs.readFileSync(serverCertPath, 'utf8'), caCertPem, targetSanIps);

    if (!existingLeafValid) {
      const suffix = `${process.pid}-${Date.now()}`;
      const tmpLeafCfg = path.join(this.certDir, `.leaf-${suffix}.cnf`);
      const tmpLeafCsr = path.join(this.certDir, `.leaf-${suffix}.csr`);
      const tmpSrl = path.join(this.certDir, 'pulse-arena-ca.srl');
      try {
        fs.writeFileSync(tmpLeafCfg, buildLeafConfig(targetSanIps), 'utf8');
        if (!fs.existsSync(serverKeyPath)) {
          await runOpenSsl(opensslBin, [
            'ecparam',
            '-name',
            'prime256v1',
            '-genkey',
            '-noout',
            '-out',
            serverKeyPath,
          ]);
          await restrictKeyFile(serverKeyPath, this.onWarning);
        }
        await runOpenSsl(opensslBin, [
          'req',
          '-new',
          '-key',
          serverKeyPath,
          '-out',
          tmpLeafCsr,
          '-config',
          tmpLeafCfg,
        ]);
        await runOpenSsl(opensslBin, [
          'x509',
          '-req',
          '-in',
          tmpLeafCsr,
          '-CA',
          caCertPath,
          '-CAkey',
          caKeyPath,
          '-CAcreateserial',
          '-CAserial',
          tmpSrl,
          '-out',
          serverCertPath,
          '-days',
          String(LEAF_VALID_DAYS),
          '-sha256',
          '-extfile',
          tmpLeafCfg,
          '-extensions',
          'v3_req',
        ]);
        updated = true;
      } finally {
        if (fs.existsSync(tmpLeafCfg)) fs.unlinkSync(tmpLeafCfg);
        if (fs.existsSync(tmpLeafCsr)) fs.unlinkSync(tmpLeafCsr);
      }
    }

    const serverKeyPem = fs.readFileSync(serverKeyPath, 'utf8');
    const serverCertPem = fs.readFileSync(serverCertPath, 'utf8');
    const chainPem = `${serverCertPem.trimEnd()}\n${caCertPem.trimStart()}`;
    if (!fs.existsSync(chainCertPath) || updated) {
      fs.writeFileSync(chainCertPath, chainPem, 'utf8');
    }

    const caX509 = new crypto.X509Certificate(caCertPem);
    const leafX509 = new crypto.X509Certificate(serverCertPem);

    return {
      updated,
      bundle: {
        caKeyPath,
        caCertPath,
        serverKeyPath,
        serverCertPath,
        chainCertPath,
        caCertPem,
        serverKeyPem,
        serverCertPem,
        chainPem,
        caFingerprint256: caX509.fingerprint256,
        sanIps: targetSanIps,
        validTo: leafX509.validTo,
      },
    };
  }
}

/** Outside the repo, so the CA key is never synced (OneDrive) or committed. */
export function getDefaultCertDir(): string {
  const override = process.env.PULSE_CERT_DIR?.trim();
  if (override) return path.resolve(override);
  const localAppData = process.env.LOCALAPPDATA?.trim();
  if (localAppData) return path.join(localAppData, 'PulseArena', 'certs');
  return path.join(os.homedir(), '.pulse-arena', 'certs');
}
