import type { FocusEvent, KeyboardEvent, PointerEvent } from 'react';

/** The editor pane's handlers that point the menu at notes once the pointer or focus is on the outline. */
export function noteMenuTargetHandlers(targetNotes: () => void) {
  return {
    onFocus: (_event: FocusEvent<HTMLDivElement>) => { targetNotes(); },
    onKeyDown: (_event: KeyboardEvent<HTMLDivElement>) => { targetNotes(); },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const outline = event.currentTarget.querySelector('.editor-input > :is(ul, ol)')?.getBoundingClientRect();
      if (outline && event.clientY >= outline.top && event.clientY <= outline.bottom) targetNotes();
    },
  };
}
