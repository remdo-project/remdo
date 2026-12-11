import { $getSelection, $isRangeSelection, createEditor } from 'lexical';
import { describe, expect, it } from 'vitest';
import { editorConfig } from '#client/editor/runtime/config';
import { $requireRootContentList } from '#client/editor/outline/schema';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { $readTree } from '../../../../headless/outline-tree/read';
import { readDocument } from '../../../../headless/text-format/read';
import { $focusDocumentBody } from './body-region';

function focusedDocumentBody(source: string, typed: string) {
  const editor = createEditor(editorConfig);
  editor.update(() => $applyTree(readDocument(source)), { discrete: true });
  editor.update(() => {
    $focusDocumentBody($requireRootContentList());
    const selection = $getSelection();
    if ($isRangeSelection(selection)) selection.insertText(typed);
  }, { discrete: true });
  return editor.read(() => $readTree().children.map(child => (child.kind === 'body' ? child.blocks : child.kind)));
}

describe('the document body', () => {
  it('is added after the front matter, above the first note', () => {
    expect(focusedDocumentBody('---\ntitle: Trip\n---\n\n- a\n', 'intro')).toEqual([
      [[{ kind: 'verbatim', text: '---\ntitle: Trip\n---' }]],
      [[{ kind: 'text', text: 'intro', marks: [] }]],
      'outline',
    ]);
  });

  it('continues at the end of the body after the front matter', () => {
    expect(focusedDocumentBody('---\ntitle: Trip\n---\n\nintro\n\n- a\n', ' more')).toEqual([
      [[{ kind: 'verbatim', text: '---\ntitle: Trip\n---' }]],
      [[{ kind: 'text', text: 'intro more', marks: [] }]],
      'outline',
    ]);
  });
});
