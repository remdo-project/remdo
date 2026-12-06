import { Suspense, lazy } from 'react';
import type { EditorSession } from '#note-sdk';

// Dev editor seam: the production-side entry that reaches the dev plugins. In
// the production build `import.meta.env.DEV` is statically false, so the branch
// is dead and the lazy import into dev/ is never referenced — the dev
// editor plugins (tree view, test bridge, schema validation) leave the prod
// bundle. In dev/test they load lazily inside the editor's Lexical context.
// See docs/architecture.md#production-bundle-boundary.

const LazyDevPlugin = import.meta.env.DEV
  ? lazy(() => import('#client/editor/dev/DevPlugin').then((m) => ({ default: m.DevPlugin })))
  : null;

export function DevEditorSeam({ editorSession }: { editorSession: EditorSession }) {
  if (!LazyDevPlugin) {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <LazyDevPlugin editorSession={editorSession} />
    </Suspense>
  );
}
