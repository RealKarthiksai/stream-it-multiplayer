import { describe, expect, it } from 'vitest';
import {
  WindowsGamepadBridge,
  getBridgeCapabilitySummary,
} from '../../server/bridge/WindowsGamepadBridge.js';

describe('Cross-platform gamepad bridge capabilities', () => {
  it('selects ViGEmBus on win32, uinput on linux, and monitor-only on darwin', () => {
    const win = getBridgeCapabilitySummary('win32');
    expect(win.platform).toBe('win32');
    expect(win.backend).toBe('vigembus');
    expect(win.scriptName).toBe('vigem_bridge.py');

    const linux = getBridgeCapabilitySummary('linux');
    expect(linux.platform).toBe('linux');
    expect(linux.backend).toBe('uinput');
    expect(linux.scriptName).toBe('uinput_bridge.py');

    const mac = getBridgeCapabilitySummary('darwin');
    expect(mac.platform).toBe('darwin');
    expect(mac.backend).toBe('monitor-only');
    expect(mac.scriptName).toBeNull();
    expect(mac.defaultMessage.toLowerCase()).toContain('driverkit');
  });

  it('gracefully enters monitor-only mode on darwin without spawning child processes', () => {
    const bridge = new WindowsGamepadBridge({ platform: 'darwin' });
    bridge.start();
    const status = bridge.getStatus();
    expect(status.driverStatus).toBe('monitor-only');
    expect(status.platform).toBe('darwin');
    expect(status.backend).toBe('monitor-only');
    bridge.close();
  });

  it('falls back cleanly to monitor-only if bridge script directory is missing', () => {
    const bridge = new WindowsGamepadBridge({
      platform: 'linux',
      resourcesDir: '/nonexistent-pulse-arena-dir',
    });
    bridge.start();
    const status = bridge.getStatus();
    expect(status.driverStatus).toBe('monitor-only');
    expect(status.platform).toBe('linux');
    expect(status.driverMessage).toContain('uinput_bridge.py');
    bridge.close();
  });
});
