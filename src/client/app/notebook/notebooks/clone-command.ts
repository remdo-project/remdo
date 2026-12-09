/** A folder name that is safe to paste into a shell, whatever the notebook is called. */
export function cloneFolder(name: string) {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-').slice(0, 60).replace(/^-+|-+$/gu, '') || 'notebook';
}

export function cloneCommand(notebookId: string, name: string) {
  return `git clone ${location.origin}/git/${notebookId}/${cloneFolder(name)}.git`;
}
