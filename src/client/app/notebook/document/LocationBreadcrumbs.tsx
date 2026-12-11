import { ZoomBreadcrumbs } from '#client/editor/view/app-surface';
import type { NotePathItem } from '#client/editor/view/app-surface';

export function LocationBreadcrumbs(props: {
  docLabel: string;
  path: NotePathItem[];
  onSelectHome?: () => void;
  onSelectNoteId: (noteId: string | null) => void;
}) {
  return (
    <div className="location-breadcrumbs">
      <ZoomBreadcrumbs {...props} />
    </div>
  );
}
