/** The reason a workspace room's clients are refused when Django can't load its file. */
export const LOAD_REFUSED = 'collaboration.load-refused';

/** Django's code for why a workspace room's last save was refused, or `null` once one succeeds. */
export function encodeSaveRefusal(code: string | null): string {
  return JSON.stringify({ remdoSaveRefused: code });
}

/** The save refusal a stateless payload carries, `null` once a save succeeds, `undefined` for other payloads. */
export function decodeSaveRefusal(payload: string): string | null | undefined {
  try {
    const { remdoSaveRefused } = JSON.parse(payload) as { remdoSaveRefused?: unknown };
    if (remdoSaveRefused === null || typeof remdoSaveRefused === 'string') return remdoSaveRefused;
  } catch {
    // Other stateless payloads carry no save refusal.
  }
  return undefined;
}
