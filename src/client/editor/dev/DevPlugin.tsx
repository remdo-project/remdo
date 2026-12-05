import type { ReactElement } from 'react';
import type { EditorSession } from '#note-sdk';

import { SchemaValidationPlugin } from './SchemaValidationPlugin';
import { TreeViewPlugin } from './TreeViewPlugin';
import { TestBridgePlugin } from './TestBridgePlugin';
import { ProhibitNestedLexicalUpdatesPlugin } from './ProhibitNestedLexicalUpdatesPlugin';

export function DevPlugin({ editorSession }: { editorSession: EditorSession }): ReactElement {
  return (
    <>
      <ProhibitNestedLexicalUpdatesPlugin />
      <SchemaValidationPlugin />
      <TreeViewPlugin />
      <TestBridgePlugin editorSession={editorSession} />
    </>
  );
}
