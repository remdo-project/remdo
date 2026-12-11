// The whole branch normally slides shut as one block. When the parent has
// bodies interleaved with its children, slide only the rows that disappear.
// Folding relies on these matching exactly what Editor.css hides.
function foldRows(note: HTMLElement): Element[] {
  const wrapper = note.nextElementSibling;
  if (!wrapper?.matches('.list-nested-item:not([data-zoom-flatten])') || note.hasAttribute('data-zoom-root')) return [];
  const list = wrapper.firstElementChild;
  if (!list?.querySelector(':scope > .note-body')) return [wrapper];
  return Array.from(list.querySelectorAll(':scope > li:not(.note-body)'));
}

export function setFoldDisclosure(note: HTMLElement, folded: boolean, animate: boolean): void {
  const rows = animate && globalThis.matchMedia('(prefers-reduced-motion: no-preference)').matches ? foldRows(note) : [];
  // Read together before changing layout. An interrupted fold starts from its
  // current rendered height, including when the user immediately reverses it.
  const starts = rows.map((row) => row.getBoundingClientRect().height);
  for (const row of rows) {
    for (const animation of row.getAnimations()) {
      if (animation.id === 'note-fold') animation.cancel();
    }
  }
  const paddings = rows.map((row) => getComputedStyle(row).paddingBlock);
  if (folded) note.dataset.folded = 'true';
  else delete note.dataset.folded;

  // A fold hides every row; measuring it would tear down the branch's layout a frame early.
  const plans = rows.map((row, index) => ({
    row, from: starts[index]!, to: folded ? 0 : row.getBoundingClientRect().height, padding: paddings[index]!,
  }));
  for (const { row, from, to, padding } of plans) {
    if (from === to) continue;
    const frame = (height: number) => ({
      display: 'list-item', boxSizing: 'border-box', overflow: 'clip',
      height: `${height}px`, paddingBlock: height === 0 ? '0px' : padding,
    });
    row.animate([frame(from), frame(to)], {
      id: 'note-fold', duration: 150, easing: 'cubic-bezier(0.2, 0, 0.38, 0.9)',
    });
  }
}
