import { vi } from 'vitest';

Object.defineProperty(globalThis, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// TODO: jsdom's `Range` omits getBoundingClientRect, but Lexical calls it when
// scrolling collapsed selections into view. No-op shim avoids noisy errors.
// Obsolete when jsdom implements it (or Lexical stops calling it): delete this
// block and run `pnpm run test:unit`.
// eslint-disable-next-line ts/no-unnecessary-condition
if (typeof Range !== 'undefined' && !Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    toJSON: () => ({}),
  });
}

const MockResizeObserver = class MockResizeObserver {
  // Mirror the real ResizeObserver(callback) signature. The stub never fires the
  // callback (jsdom has no layout), which is fine — code seeds/re-syncs through
  // other paths. Accepting the param keeps callers' `new ResizeObserver(cb)` from
  // reading as a superfluous argument against a zero-arg constructor.
  constructor(_callback: ResizeObserverCallback) {}

  disconnect = vi.fn();
  observe = vi.fn();
  unobserve = vi.fn();
};
(globalThis as typeof globalThis & { ResizeObserver: typeof ResizeObserver }).ResizeObserver =
  MockResizeObserver;

// jsdom has no layout, so like the ResizeObserver stub this never reports an intersection.
const MockIntersectionObserver = class MockIntersectionObserver {
  constructor(_callback: IntersectionObserverCallback) {}

  disconnect = vi.fn();
  observe = vi.fn();
  unobserve = vi.fn();
  takeRecords = vi.fn(() => []);
};
(globalThis as typeof globalThis & { IntersectionObserver: typeof IntersectionObserver }).IntersectionObserver =
  MockIntersectionObserver as unknown as typeof IntersectionObserver;

// TODO: jsdom omits `Element.scrollIntoView`, which keyboard highlight movement
// calls. Obsolete when jsdom implements it: delete this block and run
// `pnpm run test:unit`.
// eslint-disable-next-line ts/no-unnecessary-condition
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// TODO: Lexical's clipboard helpers reference `DragEvent` for instance checks;
// jsdom doesn't provide it. Obsolete when jsdom adds it (or the checks
// disappear): delete this block and run `pnpm run test:unit`.
if (typeof DragEvent === 'undefined') {
  const MockDragEvent = class MockDragEvent extends Event {};
  (globalThis as typeof globalThis & { DragEvent: typeof DragEvent }).DragEvent =
    MockDragEvent as unknown as typeof DragEvent;
}

// TODO: jsdom lacks a usable `ClipboardEvent` with `clipboardData`. Obsolete
// when jsdom provides enough native support for these tests: delete this block
// and run `pnpm run test:unit`.
if (typeof ClipboardEvent === 'undefined') {
  const MockClipboardEvent = class MockClipboardEvent extends Event {
    readonly clipboardData: DataTransfer | null;

    constructor(type: string, init?: ClipboardEventInit) {
      super(type, init);
      this.clipboardData = init?.clipboardData ?? null;
    }
  };

  (globalThis as typeof globalThis & { ClipboardEvent: typeof ClipboardEvent }).ClipboardEvent =
    MockClipboardEvent as unknown as typeof ClipboardEvent;
}
