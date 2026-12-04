import type { SerializedEditorState } from 'lexical';
import type { SelectionSnapshot } from '#tests';
import type { RemdoTestApi } from '#client/editor/dev';
import type { EditorViewBindings } from '#client/editor/view/EditorViewProvider';

interface RemdoTaskMeta {
  /** A fixture's test document by name. */
  fixture?: string;
  /** An editor state the editor starts from, for the shapes test documents don't hold. */
  editorState?: SerializedEditorState;
  /** A test document the editor starts from, written in the test rather than as a fixture. */
  document?: string;
  fixtureSchemaBypass?: boolean;
  expectedConsoleIssues?: string[];
  viewProps?: EditorViewBindings;
}

declare module '@vitest/runner' {
  interface TaskMeta extends RemdoTaskMeta {
  }
}

declare module 'vitest' {
  interface TaskMeta extends RemdoTaskMeta {
  }

  interface RemdoTestHelpers extends RemdoTestApi {
  }

  export interface TestContext {
    remdo: RemdoTestHelpers;
  }

  interface Assertion<T = any> {
    toMatchOutline: (expected: string) => void;
    toMatchDocument: (expected: string) => void;
    toMatchSelection: (expected: SelectionSnapshot) => void;
    toMatchEditorState: (expected: unknown) => void;
  }

  interface AsymmetricMatchersContaining {
    toMatchOutline: (expected: string) => void;
    toMatchDocument: (expected: string) => void;
    toMatchSelection: (expected: SelectionSnapshot) => void;
    toMatchEditorState: (expected: unknown) => void;
  }
}
