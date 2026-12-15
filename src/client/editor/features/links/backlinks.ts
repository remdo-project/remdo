import { $isAutoLinkNode, $isLinkNode, AutoLinkNode, LinkNode } from '@lexical/link';
import type { ListItemNode } from '@lexical/list';
import { $nodesOfType } from 'lexical';
import type { LexicalNode, NodeKey } from 'lexical';
import { parseDocumentRef } from '#document-routes';
import { normalizeNoteId } from '#domain/notes/ids';
import { linesOf } from '#client/editor/outline/body-source-node';
import { $isNoteFolded } from '#client/editor/outline/fold-state';
import { $getListItemByKey, isBodyItem } from '#client/editor/outline/list-structure';
import { forEachContentItemWithAncestorsInOutline } from '#client/editor/outline/list-traversal';
import { $resolveRootContentList } from '#client/editor/outline/schema';
import { $resolveNoteForSelectionPoint, getNoteBodies } from '#client/editor/outline/selection/body-region';
import { getNestedList, getParentContentItem } from '#client/editor/outline/selection/tree';
import { $getNoteId } from '#client/editor/runtime/note-ids/note-id-state';
import { $isNoteLinkNode, NoteLinkNode } from './note-link-node';
import { parseOwnedNoteLinkUrl } from './note-link-url';

export function $backlinkTarget(node: LexicalNode, docId: string): string | null {
  if (!$isLinkNode(node) || ($isAutoLinkNode(node) && node.getIsUnlinked())) return null;
  if ($isNoteLinkNode(node)) return node.getDocId() === docId ? node.getNoteId() : null;
  const url = node.getURL();
  if (url.startsWith('note:')) {
    const ref = url.slice(5);
    const local = normalizeNoteId(ref);
    if (local) return local;
    const parsed = parseDocumentRef(ref);
    return parsed?.docId === docId ? parsed.noteId : null;
  }
  const parsed = parseOwnedNoteLinkUrl(url, { currentOrigin: globalThis.location.origin });
  return parsed?.docId === docId ? parsed.noteId : null;
}

export interface BacklinkCollection {
  ownerId: string;
  anchorKey: NodeKey;
  label: string;
  sources: NodeKey[];
}

// Lexical indexes links by concrete type. One outline walk orders both
// owners and sources, independent of when the links were created.
export function $backlinkIndex(docId: string) {
  const targets = new Map<NodeKey, Set<string>>();
  const incoming = new Map<string, NodeKey[]>();
  for (const link of [...$nodesOfType(LinkNode), ...$nodesOfType(AutoLinkNode), ...$nodesOfType(NoteLinkNode)]) {
    const target = $backlinkTarget(link, docId);
    if (!target) continue;
    const source = $resolveNoteForSelectionPoint(link);
    if (!source) continue;
    const key = source.getKey();
    const ids = targets.get(key) ?? new Set<string>();
    ids.add(target);
    targets.set(key, ids);
    if (!incoming.has(target)) incoming.set(target, []);
  }
  const owners: { key: NodeKey; id: string }[] = [];
  const displayKeys = new Set<NodeKey>();
  const root = $resolveRootContentList();
  if (!root || !incoming.size) return { incoming, owners, displayKeys };

  forEachContentItemWithAncestorsInOutline(root, (item, ancestors) => {
    const id = $getNoteId(item);
    if (!id) return;
    const key = item.getKey();
    const outgoing = targets.get(key);
    if (outgoing) {
      for (const target of outgoing) incoming.get(target)!.push(key);
      displayKeys.add(key);
      for (const parent of ancestors) displayKeys.add(parent.getKey());
    }
    if (incoming.has(id)) {
      owners.push({ key, id });
      displayKeys.add(key);
    }
  });
  return { incoming, owners, displayKeys };
}

// Only folds strictly inside the zoom boundary can hide a collection.
function $showsChildren(item: ListItemNode, zoomId: string | null) {
  for (let node: ListItemNode | null = item; node; node = getParentContentItem(node)) {
    if ($getNoteId(node) === zoomId) return true;
    if ($isNoteFolded(node)) return false;
  }
  return zoomId === null;
}

export function $visibleBacklinks(index: ReturnType<typeof $backlinkIndex>, zoomId: string | null): BacklinkCollection[] {
  const collections: BacklinkCollection[] = [];
  for (const { key, id } of index.owners) {
    const item = $getListItemByKey(key)!;
    if (!$showsChildren(item, zoomId)) continue;
    const first = getNestedList(item)?.getFirstChild();
    const anchor = isBodyItem(first) ? first : item;
    collections.push({ ownerId: id, anchorKey: anchor.getKey(), label: item.getTextContent(), sources: index.incoming.get(id)! });
  }
  return collections;
}

export interface BacklinkPassage {
  linkKey: NodeKey;
  inTitle: boolean;
  parts: { key: NodeKey; text: string; match: boolean }[];
}

/** One destination per matching line, even when it mentions the owner twice. */
export function $backlinkPassages(source: ListItemNode, ownerId: string, docId: string): BacklinkPassage[] {
  const passages: BacklinkPassage[] = [];
  for (const field of [source, ...getNoteBodies(source)]) {
    for (const line of linesOf(field.getChildren())) {
      const link = line.find(node => $backlinkTarget(node, docId) === ownerId);
      if (link) {
        passages.push({
          linkKey: link.getKey(),
          inTitle: field === source,
          parts: line.map(node => ({ key: node.getKey(), text: node.getTextContent(), match: $backlinkTarget(node, docId) === ownerId })),
        });
      }
    }
  }
  return passages;
}
