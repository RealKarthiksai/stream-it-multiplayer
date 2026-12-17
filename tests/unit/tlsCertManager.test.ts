import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalTlsCertManager } from '../../server/networking/tlsCertManager.js';

describe('LocalTlsCertManager', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('creates a persistent Root CA + multi-SAN server cert and hot-expands SAN IPs without rotating the CA', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-tls-'));
    tempDirs.push(dir);

    const manager = new LocalTlsCertManager(dir);
    const first = await manager.ensureCerts(['192.168.29.158']);

    expect(first.updated).toBe(true);
    expect(first.bundle.sanIps).toContain('127.0.0.1');
    // IPv6 SANs would violate the CA's IP name constraints
    expect(first.bundle.sanIps).not.toContain('::1');
    expect(first.bundle.sanIps).toContain('192.168.29.158');

    const caCert = new crypto.X509Certificate(first.bundle.caCertPem);
    const leafCert = new crypto.X509Certificate(first.bundle.serverCertPem);
    expect(caCert.ca).toBe(true);
    expect(leafCert.ca).toBe(false);
    expect(leafCert.verify(caCert.publicKey)).toBe(true);
    expect(leafCert.checkIP('192.168.29.158')).toBe('192.168.29.158');
    expect(leafCert.checkHost('localhost')).toBe('localhost');

    // Second call with identical IPs uses cached files with zero regeneration
    const second = await manager.ensureCerts(['192.168.29.158']);
    expect(second.updated).toBe(false);
    expect(second.bundle.caFingerprint256).toBe(first.bundle.caFingerprint256);

    // Switching Wi-Fi/hotspot IP adds new SAN IP while preserving the same trusted Root CA
    const third = await manager.ensureCerts(['10.231.48.32']);
    expect(third.updated).toBe(true);
    expect(third.bundle.caFingerprint256).toBe(first.bundle.caFingerprint256);

    const updatedLeaf = new crypto.X509Certificate(third.bundle.serverCertPem);
    expect(updatedLeaf.verify(caCert.publicKey)).toBe(true);
    expect(updatedLeaf.checkIP('192.168.29.158')).toBe('192.168.29.158');
    expect(updatedLeaf.checkIP('10.231.48.32')).toBe('10.231.48.32');
  });
});
