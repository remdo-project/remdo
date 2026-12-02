import type { CreateEditorArgs } from 'lexical';
import { AutoLinkNode, LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';

import { ensureNoteMarkerStateConfig } from '#client/editor/features/list-types/note-marker';
import { ensureFoldStateConfig } from '#client/editor/outline/fold-state';
import { DateNode } from '../features/date/date-node';
import { NoteLinkNode } from '#client/editor/features/links/note-link-node';
import { BodySourceNode } from '#client/editor/outline/body-source-node';
import { ensureNoteIdStateConfig } from './note-ids/note-id-state';
import { ensureTextIdStateConfig } from './note-ids/text-id-state';

ensureNoteIdStateConfig();
ensureFoldStateConfig();
ensureNoteMarkerStateConfig();
ensureTextIdStateConfig();

export const editorNodes: CreateEditorArgs['nodes'] = [
  ListNode,
  ListItemNode,
  LinkNode,
  AutoLinkNode,
  NoteLinkNode,
  DateNode,
  BodySourceNode,
];
