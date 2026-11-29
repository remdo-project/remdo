// Reads JSON lines of editor documents' Yjs states, {doc, state} with the state in base64, and
// writes JSON lines of their exports, {doc, ...ExportedDocument}, for check_editor_documents.
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { exportEditorDocument } from '../src/headless/editor-export';

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const { doc: id, state } = JSON.parse(line) as { doc: string; state: string };
  process.stdout.write(`${JSON.stringify({ doc: id, ...exportEditorDocument(Buffer.from(state, 'base64')) })}\n`);
}
