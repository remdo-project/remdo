// Reads `{"id", "state"}` lines, each an editor document's stored state in base64, and writes
// `{"id", "tree"}` or `{"id", "error"}` lines, for backend/workspaces/editor_import.py.
import { Buffer } from 'node:buffer';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { exportEditorDocument } from './editor-export';

for await (const line of createInterface({ input: stdin })) {
  const { id, state } = JSON.parse(line) as { id: string; state: string };
  try {
    stdout.write(`${JSON.stringify({ id, tree: exportEditorDocument(Buffer.from(state, 'base64')) })}\n`);
  } catch (error) {
    stdout.write(`${JSON.stringify({ id, error: (error as Error).message })}\n`);
  }
}
