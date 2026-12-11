import { describe, expect, it, vi } from 'vitest';
import { runMobileAction } from './actions';

function createEditorSession() {
  const operations = {
    indent: vi.fn(),
    outdent: vi.fn(),
    moveUp: vi.fn(),
    moveDown: vi.fn(),
    toggleChecked: vi.fn(),
    toggleFocusedFold: vi.fn(),
    delete: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  };
  const editorSession = {
    focus: { canToggleFold: () => false, toggleFold: operations.toggleFocusedFold },
    selection: {
      canDelete: () => false,
      includes: () => false,
      indent: operations.indent,
      outdent: operations.outdent,
      moveUp: operations.moveUp,
      moveDown: operations.moveDown,
      toggleChecked: operations.toggleChecked,
      delete: operations.delete,
    },
    history: { canUndo: () => false, canRedo: () => false, undo: operations.undo, redo: operations.redo },
  };
  return { operations, editorSession };
}

describe('mobile toolbar action delegation', () => {
  it('maps the toolbar inventory to named SDK operations', () => {
    const { operations, editorSession } = createEditorSession();
    const openNoteMenu = vi.fn();

    runMobileAction(editorSession, 'indent', openNoteMenu);
    runMobileAction(editorSession, 'outdent', openNoteMenu);
    runMobileAction(editorSession, 'moveUp', openNoteMenu);
    runMobileAction(editorSession, 'moveDown', openNoteMenu);
    runMobileAction(editorSession, 'done', openNoteMenu);
    runMobileAction(editorSession, 'fold', openNoteMenu);
    runMobileAction(editorSession, 'delete', openNoteMenu);
    runMobileAction(editorSession, 'undo', openNoteMenu);
    runMobileAction(editorSession, 'redo', openNoteMenu);
    runMobileAction(editorSession, 'menu', openNoteMenu);

    expect(operations.indent).toHaveBeenCalledOnce();
    expect(operations.outdent).toHaveBeenCalledOnce();
    expect(operations.moveUp).toHaveBeenCalledOnce();
    expect(operations.moveDown).toHaveBeenCalledOnce();
    expect(operations.toggleChecked).toHaveBeenCalledOnce();
    expect(operations.toggleFocusedFold).toHaveBeenCalledOnce();
    expect(operations.delete).toHaveBeenCalledOnce();
    expect(operations.undo).toHaveBeenCalledOnce();
    expect(operations.redo).toHaveBeenCalledOnce();
    expect(openNoteMenu).toHaveBeenCalledOnce();
  });
});
