import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getRoot, $onUpdate, RootNode, mergeRegister } from 'lexical';
import type { LexicalEditor } from 'lexical';
import { useLayoutEffect, useRef } from 'react';
import { useCollaborationStatus } from '#client/editor/runtime/collaboration';
import { $normalizeOutlineRoot, $shouldNormalizeOutlineRoot } from '#client/editor/outline/normalization';
import { markSchemaValidationSkipOnce } from '#client/editor/foundation/schema-validation-skip-once';
import { ROOT_SCHEMA_NORMALIZE_TAG } from '#client/editor/foundation/update-tags';

interface RootSchemaPluginProps {
  /** Whether the user can change the document once it is ready. */
  editable: boolean;
  onSchemaReadyChange: (ready: boolean) => void;
}

export function RootSchemaPlugin({ editable, onSchemaReadyChange }: RootSchemaPluginProps) {
  const [editor] = useLexicalComposerContext();
  // `hydrated` is true once the current document is ready for editing:
  // either collaboration sync has completed or local cached state was restored
  // (or immediately when collab is disabled). `docEpoch` increments whenever a
  // new document/provider starts loading so we can tear down/re-arm cleanly.
  const { hydrated, docEpoch } = useCollaborationStatus();
  const repairingRef = useRef(false);
  const repairScheduledRef = useRef(false);
  const editableRef = useRef(editable);
  const readyRef = useRef(false);

  // Applied in place, so a role change doesn't remount the plugins schema readiness gates.
  useLayoutEffect(() => {
    editableRef.current = editable;
    if (readyRef.current) editor.setEditable(editable);
  }, [editor, editable]);

  /**
   * Root schema lifecycle contract:
   * 1) If collaboration is disabled, normalize immediately.
   * 2) If collaboration is enabled but the current document has not hydrated yet,
   *    stay idle—do not attempt to repair the schema before doc state is ready.
   * 3) Once the current document hydrates, keep enforcing the schema even if the
   *    provider later disconnects.
   * 4) When a new document starts loading (provider replaced/destroyed), pause
   *    again until that document finishes hydrating.
   */
  useLayoutEffect(() => {
    editor.setEditable(false);
    onSchemaReadyChange(false);

    if (!hydrated) {
      return;
    }

    const scheduleRepair = () => {
      if (repairScheduledRef.current) return;
      repairScheduledRef.current = true;
      markSchemaValidationSkipOnce(editor);
      queueMicrotask(() => {
        repairingRef.current = true;
        editor.update(() => {
          $normalizeOutlineRoot($getRoot());
        }, { tag: ROOT_SCHEMA_NORMALIZE_TAG });
        repairingRef.current = false;
        repairScheduledRef.current = false;
      });
    };

    const unregisterNormalization = editor.registerNodeTransform(RootNode, (node) => {
      $normalizeOutlineRoot(node, { skipOrphanWrappers: true });
    });
    const unregisterRepair = editor.registerUpdateListener(({ dirtyElements, editorState }) => {
      if (repairingRef.current) return;

      if (dirtyElements.size === 0) {
        return;
      }

      const needsRepair = editorState.read(() => $shouldNormalizeOutlineRoot($getRoot()));
      if (!needsRepair) return;

      scheduleRepair();
    });
    let disposed = false;
    normalizeRootOnce(editor, () => {
      if (disposed) return;
      readyRef.current = true;
      editor.setEditable(editableRef.current);
      onSchemaReadyChange(true);
    });

    return mergeRegister(unregisterNormalization, unregisterRepair, () => {
      disposed = true;
      readyRef.current = false;
      editor.setEditable(false);
      onSchemaReadyChange(false);
    });
  }, [editor, hydrated, docEpoch, onSchemaReadyChange]);

  return null;
}

function normalizeRootOnce(editor: LexicalEditor, onCommitted: () => void) {
  // Run a one-time normalization outside the transform cycle for fresh editors.
  editor.update(() => {
    $normalizeOutlineRoot($getRoot());
    $onUpdate(onCommitted);
  }, { tag: ROOT_SCHEMA_NORMALIZE_TAG });
}
