import type { SearchResult } from '#note-sdk';
import { bodySnippet } from '#client/search/body-snippet';
import { UNTITLED_LABEL, normalizeNavigationLabel } from '#client/ui/navigation-label';

/** A result's accessible name: its text, body preview and ancestor path. */
export function searchResultAccessibleName({ note, path }: SearchResult, query: string): string {
  const { body } = note;
  const name = normalizeNavigationLabel(note.text) || UNTITLED_LABEL;
  const ancestors = path.slice(0, -1);
  // The visible body preview is inside this option, whose aria-label replaces
  // its contents for assistive tech — so a note matched only on its body would
  // otherwise be announced with no sign of why it matched.
  const preview = body ? bodySnippet(body, query) : '';
  const withBody = preview.length > 0 ? `${name}, ${preview}` : name;
  if (ancestors.length === 0) {
    return withBody;
  }
  const context = ancestors
    .map((item) => normalizeNavigationLabel(item.text) || UNTITLED_LABEL)
    .join(' / ');
  return `${withBody}, in ${context}`;
}
