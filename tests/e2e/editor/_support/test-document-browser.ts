import { $getRoot } from 'lexical';
import { $startTestDocument } from '#tests-common/test-document';

/** Starts the editor from a test document, keeping the caret in its first note, where opening the editor put it. */
export function $loadTestDocument(source: string): void {
  $startTestDocument(source);
  $getRoot().selectStart();
}
