import type { CreateEditorArgs, LexicalEditor } from 'lexical';
import { defineExtension } from 'lexical';
import { config } from '#config';
import { editorNodes } from './nodes';
import { stopSyncOnError } from './sync-stop';
import { editorTheme } from './theme';

export const editorConfig = {
  namespace: 'lexical-basic-rich-text',
  theme: editorTheme,
  nodes: editorNodes,
  onError(error) {
    if (config.isDevOrTest) {
      throw error;
    }
    // Browsers hand it to the global error handlers, which report it.
    globalThis.reportError(error);
  },
} satisfies CreateEditorArgs;

export const editorExtension = defineExtension({
  name: 'remdo-editor',
  ...editorConfig,
  onError(error: Error, editor: LexicalEditor) {
    // Lexical discards an update that errors, so a shared state that doesn't apply leaves the editor
    // holding what loaded before it, possibly nothing; edited and synced, that would replace the
    // document for everyone.
    if (!stopSyncOnError(editor)) {
      editorConfig.onError(error);
    } else if (config.isDevOrTest) {
      console.error('collaboration.sync-stopped');
    } else {
      globalThis.reportError(error);
    }
  },
});
