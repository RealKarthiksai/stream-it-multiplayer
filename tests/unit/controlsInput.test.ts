import { describe, expect, it } from 'vitest';
import { canPressAbility, hitTestButton, shouldSwitchButton } from '../../apps/controller/src/controls/hitTest.js';
import { classifyGesture, directionFromFlick, shouldArmCharge } from '../../apps/controller/src/controls/gestures.js';
import { applyStickResponse } from '../../apps/controller/src/controls/stickMath.js';

describe('controller hit testing', () => {
  it('rejects cooldown, locked, and disabled abilities', () => {
    expect(canPressAbility('cooldown')).toBe(false);
    expect(canPressAbility('locked')).toBe(false);
    expect(canPressAbility('disabled')).toBe(false);
    expect(canPressAbility('charging')).toBe(false);
    expect(canPressAbility('ready')).toBe(true);
  });
  it('uses nearest center when hit areas overlap', () => {
    const buttons = [
      { slot: 'main', x: 100, y: 100, radius: 48 },
      { slot: 's1', x: 145, y: 100, radius: 30 },
    ];
    expect(hitTestButton({ x: 120, y: 100 }, buttons, 12)).toBe('main');
  });

  it('requires 14 dp hysteresis before switching an active button', () => {
    expect(shouldSwitchButton({ x: 100, y: 100 }, { x: 144, y: 100 }, 30, 14)).toBe(false);
    expect(shouldSwitchButton({ x: 100, y: 100 }, { x: 146, y: 100 }, 30, 14)).toBe(true);
  });

  it('holds the main button through 20 dp of radius hysteresis', () => {
    expect(shouldSwitchButton({ x: 100, y: 100 }, { x: 125, y: 100 }, 48, 20)).toBe(false);
  });
});

describe('controller gestures', () => {
  it('arms charge only for the main slot', () => {
    expect(shouldArmCharge('main')).toBe(true);
    expect(shouldArmCharge('s1')).toBe(false);
  });

  it('classifies tap, charge hold, and flick', () => {
    expect(classifyGesture(120, 8, 250)).toBe('tap');
    expect(classifyGesture(260, 8, 250)).toBe('charge');
    expect(classifyGesture(100, 35, 250)).toBe('flick');
  });

  it('maps flick displacement to clockwise directions 1-8', () => {
    expect(directionFromFlick(0, -30)).toBe(1);
    expect(directionFromFlick(30, -30)).toBe(2);
    expect(directionFromFlick(30, 0)).toBe(3);
    expect(directionFromFlick(30, 30)).toBe(4);
    expect(directionFromFlick(0, 30)).toBe(5);
    expect(directionFromFlick(-30, 30)).toBe(6);
    expect(directionFromFlick(-30, 0)).toBe(7);
    expect(directionFromFlick(-30, -30)).toBe(8);
  });
});

describe('controller stick math', () => {
  it('applies deadzone and preserves the existing axis convention', () => {
    expect(applyStickResponse(0.05, 0.05, 0.12, 1, false)).toEqual({ lx: 0, ly: 0 });
    expect(applyStickResponse(1, 0, 0.12, 1, false).lx).toBe(1);
    expect(applyStickResponse(0, 1, 0.12, 1, false).ly).toBe(1);
  });

  it('snaps to eight directions', () => {
    expect(applyStickResponse(0.8, -0.8, 0.12, 1, true)).toEqual({ lx: 0.7071, ly: -0.7071 });
  });
});
