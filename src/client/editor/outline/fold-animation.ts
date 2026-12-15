export const FOLD_ANIMATION = {
  id: 'note-fold', duration: 150, easing: 'cubic-bezier(0.2, 0, 0.38, 0.9)',
};

export function canAnimateFold() {
  return globalThis.matchMedia('(prefers-reduced-motion: no-preference)').matches;
}
