import { describe, expect, it } from 'vitest';
import type os from 'node:os';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import {
  buildJoinUrl,
  discoverLanInterfaces,
  generateJoinQrDataUrl,
  isForbiddenHostIp,
  pickPrimaryLanIp,
} from '../../server/networking/networkDiscovery.js';

type NetworkMap = NodeJS.Dict<os.NetworkInterfaceInfo[]>;

describe('networkDiscovery', () => {
  it('filters loopback and ranks real private Wi-Fi/Ethernet IPv4 above link-local and virtual interfaces', () => {
    const mockInterfaces: NetworkMap = {
      'Loopback Pseudo-Interface 1': [
        { address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' },
      ],
      'Bluetooth Network Connection': [
        { address: '169.254.88.159', netmask: '255.255.0.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:01', internal: false, cidr: '169.254.88.159/16' },
      ],
      'vEthernet (WSL)': [
        { address: '172.24.16.1', netmask: '255.255.240.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:02', internal: false, cidr: '172.24.16.1/20' },
      ],
      'Wi-Fi': [
        { address: '192.168.29.158', netmask: '255.255.255.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:03', internal: false, cidr: '192.168.29.158/24' },
      ],
    };

    const list = discoverLanInterfaces(mockInterfaces);
    expect(list.some((item) => item.address === '127.0.0.1')).toBe(false);
    expect(list[0]?.address).toBe('192.168.29.158');
    expect(list[0]?.recommended).toBe(true);
    expect(pickPrimaryLanIp(list)).toBe('192.168.29.158');
  });

  it('never allows localhost or 127.0.0.1 in join URLs or QR codes', async () => {
    expect(isForbiddenHostIp('localhost')).toBe(true);
    expect(isForbiddenHostIp('127.0.0.1')).toBe(true);
    expect(isForbiddenHostIp('0.0.0.0')).toBe(true);
    expect(isForbiddenHostIp('192.168.1.10')).toBe(false);

    expect(() => buildJoinUrl('127.0.0.1', 3000, 'ABC234')).toThrow();
    expect(() => buildJoinUrl('localhost', 3000, 'ABC234')).toThrow();
    await expect(generateJoinQrDataUrl('http://127.0.0.1:3000/join/ABC234')).rejects.toThrow();
  });

  it('generates a valid scannable QR PNG data URL containing the exact LAN join URL', async () => {
    const url = buildJoinUrl('192.168.29.158', 3000, 'K7M9P2');
    expect(url).toBe('http://192.168.29.158:3000/join/K7M9P2');

    const dataUrl = await generateJoinQrDataUrl(url);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const base64 = dataUrl.replace('data:image/png;base64,', '');
    const png = PNG.sync.read(Buffer.from(base64, 'base64'));
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    expect(decoded?.data).toBe('http://192.168.29.158:3000/join/K7M9P2');
  });
});
