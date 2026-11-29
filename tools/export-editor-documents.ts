// Reads JSON lines of editor documents' Yjs states, {doc, state} with the state in base64, and
// writes JSON lines of their exports, {doc, ...ExportedDocument}, for export_editor_documents.
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { createInterface } from 'node:readline';
import * as Y from 'yjs';
import { exportEditorDocument } from '../src/headless/editor-export';

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (!line) continue;
  const { doc: id, state } = JSON.parse(line) as { doc: string; state: string };
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(state, 'base64'));
  process.stdout.write(`${JSON.stringify({ doc: id, ...exportEditorDocument(doc) })}\n`);
  doc.destroy();
}
