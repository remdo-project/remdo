import { IS_IOS } from 'lexical';

/** Consume a keyboard event: block the default and later handlers, and report it handled. */
export function stopKeyboardEvent(event: KeyboardEvent | null): true {
  event?.preventDefault();
  event?.stopPropagation();
  return true;
}

/**
 * Tracks Shift on `target` as iOS needs: automatic capitalization sets `shiftKey` on an ordinary key,
 * while a pressed Shift sends its own keydown first. Lexical tracks its line breaks the same way.
 */
export function trackShift(target: EventTarget): (event: KeyboardEvent) => boolean {
  let held = false;
  target.addEventListener('keydown', (event) => {
    const { key, shiftKey } = event as KeyboardEvent;
    held = key === 'Shift' || (held && shiftKey && key !== 'CapsLock');
  }, true);
  target.addEventListener('keyup', (event) => {
    const { key, shiftKey } = event as KeyboardEvent;
    if (!shiftKey || key === 'CapsLock') held = false;
  }, true);
  target.addEventListener('blur', () => { held = false; }, true);
  return event => held && event.shiftKey;
}

/** Whether the user pressed Shift for `event`. */
export const isShiftPressed: (event: KeyboardEvent) => boolean = IS_IOS ? trackShift(window) : event => event.shiftKey;
