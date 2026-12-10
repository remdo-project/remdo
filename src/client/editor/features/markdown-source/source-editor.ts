import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { defineLanguageFacet, HighlightStyle, indentUnit, Language, syntaxHighlighting } from '@codemirror/language';
import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { GFM, parser } from '@lezer/markdown';

export interface SourceHandle {
  text: () => string;
  /** Replaces the text from outside, keeping the caret where the change leaves it. */
  replace: (text: string) => void;
  setEditable: (editable: boolean) => void;
  destroy: () => void;
}

const fromOutside = Annotation.define<true>();

// The bare parser: @codemirror/lang-markdown would bundle HTML, CSS and JavaScript support too.
const gfm = new Language(defineLanguageFacet(), parser.configure(GFM), [], 'markdown');

const theme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--mantine-color-dark-0)',
    backgroundColor: 'var(--mantine-color-dark-8)',
    fontSize: '0.8125rem',
  },
  '&.cm-focused': { outline: '1px solid var(--remdo-accent)' },
  '.cm-scroller': { fontFamily: 'var(--remdo-font-family-monospace)', lineHeight: '1.5' },
  '.cm-content': { caretColor: 'var(--mantine-color-dark-0)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--mantine-color-dark-3)',
    border: 'none',
  },
  '.cm-activeLine': { backgroundColor: 'rgb(255 255 255 / 0.03)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--remdo-selection-color)' },
}, { dark: true });

const highlighting = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700', color: 'var(--mantine-color-dark-0)' },
  { tag: tags.processingInstruction, color: 'var(--remdo-accent)' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--remdo-accent)' },
  { tag: tags.monospace, color: 'var(--mantine-color-green-4)' },
  { tag: tags.quote, color: 'var(--mantine-color-dark-2)' },
  { tag: tags.atom, color: 'var(--mantine-color-blue-4)' },
]);

/** The one change that turns `from` into `to`: what lies between their common start and end. */
function changeBetween(from: string, to: string) {
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let end = 0;
  while (end < from.length - start && end < to.length - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/** A Markdown editor in `parent`, calling `onEdit` when its text is typed rather than replaced. */
export function createSourceEditor(parent: HTMLElement, onEdit: () => void): SourceHandle {
  const editable = new Compartment();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        indentUnit.of('    '),
        EditorState.tabSize.of(4),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        gfm,
        syntaxHighlighting(highlighting),
        theme,
        editable.of(EditorView.editable.of(true)),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown', 'spellcheck': 'false' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(fromOutside))) onEdit();
        }),
      ],
    }),
  });
  return {
    text: () => view.state.doc.toString(),
    replace: (text) => {
      const current = view.state.doc.toString();
      if (current === text) return;
      view.dispatch({
        changes: changeBetween(current, text),
        // Undo in the pane reverts what was typed there, not what the outline changed.
        annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
      });
    },
    setEditable: (on) => view.dispatch({ effects: editable.reconfigure(EditorView.editable.of(on)) }),
    destroy: () => view.destroy(),
  };
}
