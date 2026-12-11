// The whole branch normally slides shut as one block. When the parent has
// bodies interleaved with its children, slide only the rows that disappear.
function foldRows(note: HTMLElement): HTMLElement[] {
  const wrapper = note.nextElementSibling;
  if (!(wrapper instanceof HTMLElement) || !wrapper.matches('.list-nested-item:not([data-zoom-flatten])')
    || note.hasAttribute('data-zoom-root')) return [];
  const list = wrapper.firstElementChild;
  if (!list?.querySelector(':scope > .note-body')) return [wrapper];
  return Array.from(list.querySelectorAll<HTMLElement>(':scope > li:not(.note-body)'));
}

export function setFoldDisclosure(note: HTMLElement, folded: boolean, animate: boolean): void {
  const rows = animate && globalThis.matchMedia('(prefers-reduced-motion: no-preference)').matches ? foldRows(note) : [];
  // Read together before changing layout. An interrupted fold starts from its
  // current rendered height, including when the user immediately reverses it.
  const heights = rows.map((row) => row.getBoundingClientRect().height);
  for (const row of rows) {
    for (const animation of row.getAnimations()) {
      if (animation.id === 'note-fold') animation.cancel();
    }
  }
  if (folded) note.dataset.folded = 'true';
  else delete note.dataset.folded;

  const endpoints = rows.map((row) => ({
    height: row.getBoundingClientRect().height,
    padding: getComputedStyle(row).paddingBlock,
  }));
  rows.forEach((row, index) => {
    const from = heights[index]!;
    const { height: to, padding } = endpoints[index]!;
    if (from === to) return;
    const frame = (height: number) => ({
      display: 'list-item', boxSizing: 'border-box', overflow: 'clip',
      height: `${height}px`, paddingBlock: height === 0 ? '0px' : padding,
    });
    row.animate([frame(from), frame(to)], {
      id: 'note-fold', duration: 150, easing: 'cubic-bezier(0.2, 0, 0.38, 0.9)',
    });
  });
}
