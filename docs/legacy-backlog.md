# Legacy backlog

This file retains unresolved work recorded before
[`docs/todo.md`](todo.md) became RemDo's authoritative TODO and sole intake. It
is closed to new entries; record new temporary work in `docs/todo.md`.

Existing entries are [informative](documentation.md#contracts) and remain
tracked until they are completed and deleted or moved to `docs/todo.md` or an
owning spec's `Future` section. They remain part of duplicate and
review-suppression checks while they are here.

Rules:

- Mark completed items as `✅ Done` while a section is still active.
- Delete sections once fully done.
- Move durable decisions and requirements into their owner under `docs/`.

## Offline and local persistence follow-ups

- Access-denied vs connection copy: opening an inaccessible document directly
  shows "Connection unavailable" because `resolveOfflineDocumentUnavailable`
  treats the collaboration `error` status like `disconnected`, although the
  runtime already reports an access denial separately.

## Frosted-glass material follow-ups

- The mobile toolbar, now the only `--remdo-glass-blur` consumer, uses a
  translucent `color-mix` fill that relies on `backdrop-filter` for legibility,
  with no `@supports (backdrop-filter)` opaque fallback and no
  `prefers-reduced-transparency` handling. Where the blur is inert (some Android
  WebViews, reduce-transparency settings) content shows through.

## Color standardization

- Standardize the app's colors on a single accent token. `--remdo-accent`
  drives links and the brand mark, but the editor indicator highlight
  (`--indicator-highlight-color` = `blue-3`) and the interaction focus/hover ring
  (`--interaction-accent-rgb` in `interaction.css`) are still ad-hoc blues. Route
  them through the accent, reconsidering the bullet-hover highlight strength in
  the same pass.
