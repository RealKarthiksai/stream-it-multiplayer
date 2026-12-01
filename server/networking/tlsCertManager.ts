import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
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

function resolveOpenSslBinary(): string {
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
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // Try next candidate
    }
  }

  throw new Error(
    'OpenSSL binary not found. Install OpenSSL or Git for Windows, or set OPENSSL_BIN.'
  );
}

function normalizeSanIps(ips: readonly string[]): string[] {
  const set = new Set<string>(['127.0.0.1', '::1']);
  for (const raw of ips) {
    const trimmed = raw.trim();
    if (trimmed && net.isIP(trimmed) !== 0 && trimmed !== '0.0.0.0' && trimmed !== '::') {
      set.add(trimmed);
    }
  }
  return Array.from(set).sort();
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
    'CN = Pulse Arena Local Root CA',
    '',
    '[v3_ca]',
    'subjectKeyIdentifier = hash',
    'authorityKeyIdentifier = keyid:always,issuer',
    'basicConstraints = critical, CA:TRUE, pathlen:0',
    'keyUsage = critical, digitalSignature, cRLSign, keyCertSign',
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

function runOpenSsl(opensslBin: string, args: string[]): void {
  execFileSync(opensslBin, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

/**
 * Manages a local Root CA + dynamic multi-SAN leaf TLS certificate for LAN HTTPS access.
 * Keeping a persistent Root CA allows smartphones to trust the CA once even when the laptop's
 * Wi-Fi IP changes and a fresh leaf SAN cert is hot-swapped.
 */
export class LocalTlsCertManager {
  readonly certDir: string;
  private readonly opensslBin: string;

  constructor(certDir: string, opensslBin?: string) {
    this.certDir = path.resolve(certDir);
    this.opensslBin = opensslBin ?? resolveOpenSslBinary();
  }

  ensureCerts(lanIps: readonly string[]): EnsureTlsResult {
    fs.mkdirSync(this.certDir, { recursive: true });

    const caKeyPath = path.join(this.certDir, 'pulse-arena-ca.key');
    const caCertPath = path.join(this.certDir, 'pulse-arena-ca.crt');
    const serverKeyPath = path.join(this.certDir, 'pulse-arena-server.key');
    const serverCertPath = path.join(this.certDir, 'pulse-arena-server.crt');
    const chainCertPath = path.join(this.certDir, 'pulse-arena-chain.pem');

    let updated = false;

    const existingCaValid =
      fs.existsSync(caKeyPath) &&
      fs.existsSync(caCertPath) &&
      isCertStillFresh(fs.readFileSync(caCertPath, 'utf8'));

    if (!existingCaValid) {
      const tmpCaCfg = path.join(this.certDir, `.ca-${process.pid}-${Date.now()}.cnf`);
      try {
        fs.writeFileSync(tmpCaCfg, buildCaConfig(), 'utf8');
        runOpenSsl(this.opensslBin, [
          'ecparam',
          '-name',
          'prime256v1',
          '-genkey',
          '-noout',
          '-out',
          caKeyPath,
        ]);
        runOpenSsl(this.opensslBin, [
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
          runOpenSsl(this.opensslBin, [
            'ecparam',
            '-name',
            'prime256v1',
            '-genkey',
            '-noout',
            '-out',
            serverKeyPath,
          ]);
        }
        runOpenSsl(this.opensslBin, [
          'req',
          '-new',
          '-key',
          serverKeyPath,
          '-out',
          tmpLeafCsr,
          '-config',
          tmpLeafCfg,
        ]);
        runOpenSsl(this.opensslBin, [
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

export function getDefaultCertDir(projectRoot: string): string {
  return process.env.PULSE_CERT_DIR?.trim()
    ? path.resolve(process.env.PULSE_CERT_DIR.trim())
    : path.join(projectRoot, '.certs');
}
