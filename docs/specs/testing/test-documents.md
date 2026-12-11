# Test documents

Test documents are the fixtures tests start from and the outlines they expect.
They extend the [RemDo text format](../../format.md) with state the text
doesn't hold; the [testing policy](../../dev/testing.md#fixture-assumptions)
owns when tests use them.

Routine fixture checks cover the Markdown files directly under [tests/fixtures](../../../tests/fixtures).
The [perf fixtures](../../../tests/fixtures/perf) are available for explicit performance runs and appear on Home
after a [development data reset](../runtime/configuration.md#development-data-reset).

- Fold:: `folded` is a [property](../../format.md#properties) holding a note's
  fold state: `true` folds the note. Production readers give it no meaning,
  since fold state belongs to [folding](../outliner/folding.md).
- Note names:: in a document a test starts from, a note without an `id::`
  line takes its text as its cache ID, so tests can name the notes they start
  from, when that's a valid note ID no `id::` line or earlier note claims;
  others get IDs generated the same way on every read. Production readers give
  such notes new cache IDs.
- Edge whitespace:: character references such as `&#32;` state whitespace at a
  note's edges, which production readers drop.
- Expectations:: an expected outline states the whole document: each note's
  marker, checkbox, text, written ID, body and fold state. The editor must store
  the same document state as a fresh editor loading that text. The current
  typing format belongs to the selection.
- Selection:: in an expected outline, `<selection />` marks a caret and
  `<selection>…</selection>` a range within one note's text, or whole notes
  when the tags stand on their own lines around them. A selected inline token,
  such as a date, is a range over its label.
