import { describe, expect, it } from 'vitest';
import { trackShift } from './keyboard-event';

describe('the iOS Shift tracker', () => {
  const press = (target: EventTarget, type: 'keydown' | 'keyup', key: string, shiftKey: boolean) => {
    const event = new KeyboardEvent(type, { key, shiftKey });
    target.dispatchEvent(event);
    return event;
  };

  it('ignores the Shift automatic capitalization sets on a key with no Shift press before it', () => {
    const target = new EventTarget();
    const isShiftPressed = trackShift(target);

    expect(isShiftPressed(press(target, 'keydown', 'Enter', true))).toBe(false);
  });

  it('counts a pressed Shift until it is released, Caps Lock changes or focus leaves', () => {
    const target = new EventTarget();
    const isShiftPressed = trackShift(target);

    press(target, 'keydown', 'Shift', true);
    expect(isShiftPressed(press(target, 'keydown', 'Enter', true))).toBe(true);
    press(target, 'keyup', 'Shift', false);
    expect(isShiftPressed(press(target, 'keydown', 'Enter', true))).toBe(false);

    press(target, 'keydown', 'Shift', true);
    press(target, 'keydown', 'CapsLock', true);
    expect(isShiftPressed(press(target, 'keydown', 'Enter', true))).toBe(false);

    press(target, 'keydown', 'Shift', true);
    target.dispatchEvent(new FocusEvent('blur'));
    expect(isShiftPressed(press(target, 'keydown', 'Enter', true))).toBe(false);
  });

  it('keeps a held Shift while focus moves within the target', () => {
    const target = document.createElement('div');
    const field = target.appendChild(document.createElement('input'));
    const isShiftPressed = trackShift(target);

    press(target, 'keydown', 'Shift', true);
    field.dispatchEvent(new FocusEvent('blur'));
    expect(isShiftPressed(press(target, 'keydown', 'Enter', true))).toBe(true);
  });
});
