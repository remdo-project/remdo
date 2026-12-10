// Windows can't create a folder with a device's name. Mirrors WINDOWS_RESERVED_NAMES in
// backend/workspaces/store.py, as left after slugging.
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/u;

/** A folder name that is safe to paste into a shell and valid on Windows, whatever the notebook is called. */
export function cloneFolder(name: string) {
  const folder = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-').slice(0, 60).replace(/^-+|-+$/gu, '') || 'notebook';
  return WINDOWS_DEVICE.test(folder) ? `${folder}-notebook` : folder;
}

export function cloneCommand(notebookId: string, name: string) {
  return `git clone ${location.origin}/git/${notebookId}/${cloneFolder(name)}.git`;
}
