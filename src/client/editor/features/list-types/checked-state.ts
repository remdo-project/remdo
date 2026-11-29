import { checklistState } from '#client/editor/outline/note-state';
import { patchListItemStateConfig } from '#client/editor/runtime/list-item-state-config';

let didPatch = false;

export function ensureCheckedStateConfig(): void {
  if (didPatch) {
    return;
  }
  didPatch = true;
  patchListItemStateConfig(checklistState);
}
