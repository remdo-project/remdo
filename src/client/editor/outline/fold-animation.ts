export const FOLD_ANIMATION = {
  id: 'note-fold', duration: 150, easing: 'cubic-bezier(0.2, 0, 0.38, 0.9)',
};

export function cancelFoldAnimations(elements: Iterable<Element>) {
  for (const element of elements) {
    for (const animation of element.getAnimations()) {
      if (animation.id === FOLD_ANIMATION.id) animation.cancel();
    }
  }
}

export function canAnimateFold() {
  return globalThis.matchMedia('(prefers-reduced-motion: no-preference)').matches;
}
