# Search

The search input provides keyboard-first navigation by filtering a scope's
candidates and opening a result: notes within a document, documents on Home.

## Definitions

- **Scope:** the candidates a search covers: the **note scope** of a document
  view's search box, which every section except [Document scope](#document-scope)
  specifies, or the **document scope** of [Home](./home.md)'s search box.
- **Search Mode:** active while the search box has focus.
- **Highlighted result:** the single result targeted by search navigation.
- **Result row:** the rendering for a single search result (see Result row context).
- **`No matches`:** the empty-state label shown when a non-empty current query
  produces no results.
- **`No notes`:** the empty-state label shown when the current query is empty
  and the active document has no search candidates.
- **Name order:** the order of names matching a query: names beginning with
  the query's tokens in order, separated by single spaces, then names in which
  every token begins a word, then the rest. Comparison ignores case and
  whitespace runs, and names of equal rank keep their listed order.

## Scope and boundaries

1. The note scope covers all [editor notes](./note-model.md#note-kinds) in the active
   document, including descendants hidden by [folding](./folding.md) and notes
   outside the current [zoom boundary](./zoom.md#definitions). Its note data comes
   from the active [editor session](./editor-session.md). In a
   [notebook](./note-model.md#note-kinds)'s document view it also covers the
   user's other notebooks, which match a non-empty query on their name as a
   document does in [Document scope](#document-scope), and their editor notes,
   which match as the document's notes do. Other notebooks' notes are read
   from the server through
   [Read with a query](./note-operations.md#read-with-a-query), in the order
   it gives.
2. Runtime document-ID ownership and route/link identity are defined in
   [Note IDs](./note-ids.md) and [Links](./links.md), not in this search spec.

## Evaluation and freshness

1. Entering Search Mode or changing the query searches the current committed
   document state.
2. Content changes need not refresh results; empty and non-empty results follow
   the same policy.
3. Empty-state labels appear only after a successful search of available
   document data. While other notebooks' notes are being read, or can't be
   read, their group shows a non-interactive status row instead, as
   **Searching other notebooks…**, **Other notebooks need a connection**
   while offline, or **Couldn’t search other notebooks** when the server
   refuses, and `No matches` does not appear.
4. Results and empty-state labels clear when the active document changes or
   becomes unavailable. While Search Mode remains active, the current query is
   evaluated when the document becomes available.

## Behavior

1. Focusing the search box enters Search Mode (including `Cmd/Ctrl+F`, and
   `Cmd/Ctrl+K` in a notebook's document view).
2. Search Mode shows a flat results list: the matching notes, then the matching
   notebooks in [name order](#definitions), then the other notebooks' matching
   notes, each later group once the notes for the same query are available, so
   the first result keeps its place. When another group appears, the notes are
   labeled **In** followed by the notebook's name, the notebooks
   **Notebooks**, and the other notebooks' notes **Other notebooks**.
3. Search Mode has exactly one highlighted result when results exist.
4. When query text is empty, flat results draw from all document notes (capped
   per the result limit below).
5. Typing in the search box filters flat results by query matching. The query is
   a plain-text field split on whitespace into tokens (order-independent; extra
   whitespace ignored). A note matches when every token is a case-insensitive
   substring of some entry in the note's [note path](./note-model.md#definitions)
   or its own [body](./body.md), and at least one token matches the note's own
   text or its body. An ancestor's body never contributes to either test, so a
   crumb keeps meaning where the note lives. Results stay in
   [document order](./note-model.md#definitions). Matched tokens are highlighted
   wherever they occur — in the note label, an ancestor crumb, or the body preview.
6. Notes are capped at the first five matches in document order, notebooks at
   the first five, and other notebooks' notes at the first five the server
   returns. When a group has a match beyond those shown, a
   non-interactive trailing row after it reports that more matches exist (the
   shown count, with no exact total) and prompts refining the query; it is not a
   result (no highlight, no arrow/hover target, excluded from listbox options).
7. `ArrowDown` highlights the next result.
8. `ArrowUp` highlights the previous result.
9. Arrow navigation stops at the first/last result (no wraparound).
10. Moving the pointer onto a result highlights it, the same as arrow navigation
    (without moving focus out of the search box). Motion within that result
    keeps a highlight the arrow keys moved since, and a result that appears
    under a still pointer, as when more results join the list, doesn't take the
    highlight.
11. If there are no results, there is no highlighted result.
12. Search Mode ends when the search box loses focus.
13. `Enter` accepts the highlighted result, as activating a result does. An
    editor note is [zoomed](./zoom.md#visibility-and-editing-boundary) with focus
    in the editor; a notebook's document opens as
    [Home](./home.md#signed-in-behavior) does, with focus in its outline; and
    another notebook's note opens that notebook's document zoomed to it.
14. `Escape` moves focus to the editor.
15. Search input exposes combobox semantics for assistive tech, including popup
    state and active descendant linkage.
16. Search results expose listbox semantics, expose each labeled set of results
    as a group named by its label, and mark the highlighted result as selected.
17. Each note result's accessible name includes its body preview and its
    ancestor path context, so results that share the same note text are still
    distinguishable without sight, and a note matched on its body announces why
    (the same disambiguation the visible row provides).

## Result row context

Result rows carry enough structural context to tell apart matches that share the
same text. Every row uses the same layout regardless of highlight.

1. An editor note's row shows the matched note as a primary label line, a body
   preview when the note has a [body](./body.md), a dim
   ancestor-path subline beneath those, then a preview of the match's first two
   direct children.
2. The matched note's text is the primary label, and its text formatting is
   preserved (for example a checked note is struck through). The label shows no
   list marker — no bullet, number, or checkbox.
3. The body preview is a single line of plain text, shown whenever the matched
   note has a non-empty body. Hard line breaks and whitespace runs collapse to
   single spaces, and inline formatting is not preserved — unlike the label,
   since a windowed preview carries no formatting. When the query matches the
   body, the preview is a window around the first match, so the matched text is
   visible; other matches in the body may fall outside it. Otherwise it shows
   the body's opening. A `…` marks each end the window does not reach, and the
   window prefers whole words over an exact character budget.
4. The subline lists the full ancestor chain (excluding the matched note),
   separated by `/`, including the top-level note for context. Another
   notebook's note's chain starts with its notebook's name. A match with no
   ancestors (itself top-level) shows no subline. The subline stays on a single
   line, fitting under a combined budget that sacrifices depth before width:
    - **Depth.** The first and last shown crumbs are always kept. When the shown
      chain exceeds four crumbs the middle collapses to a single `⋯` crumb between
      the first two and last two; the `⋯` crumb exposes the hidden crumb labels
      (in order) as a tooltip.
    - **Width.** Crumbs share the available row width: each shrinks and overflows
      with an ellipsis rather than wrapping, so the subline uses more of a wide
      results pane and tightens on a narrow one (adjusting on resize). A crumb
      truncated by width exposes its full label as a tooltip.
5. Ancestor crumbs are visually subordinate to the match — muted in colour and
   smaller, with an underline only on hover — so the matched note reads as the
   row's subject.
6. Every ancestor crumb is activatable; activating it zooms that ancestor and
   ends Search Mode, exactly like accepting a result. Another notebook's
   note's crumbs open that notebook's document, zoomed to the ancestor.
7. The child preview shows the first two direct children of the match rendered
   with the outline's own [markers and checkboxes](./list-types.md#markers-and-checkboxes),
   checked children struck through, matching how they look in the
   editor. A match with no children shows no preview; a match with more than two
   children indicates the remaining count.
8. A notebook's row shows its name, with matched tokens highlighted, and the
   description **Notebook**, or **Notebook · Shared with you** for a notebook
   owned by another user. Its accessible name includes the description.

## Document scope

On [Home](./home.md), search covers the user's
[accessible documents](../access/access-control.md#sources) and notebooks,
and the editor notes of those notebooks, and is labeled **Search documents**.
The document list is its result list, shown whether or not the search box has
focus, so Search Mode does not apply.

1. The query is tokenized as for notes. A document matches when every token is a
   case-insensitive substring of its full name. Matches appear in
   [name order](#definitions), and an empty
   query lists every document. A non-empty query also lists the notebooks'
   matching notes after them, under **Notes**, as
   [Read with a query](./note-operations.md#read-with-a-query) returns them:
   the first five, each row shown as a
   [note result's](#result-row-context) with its notebook's name starting
   its crumbs, and a trailing row as in Behavior 6 when more match. While the
   notes are being read, or can't be read, the group shows **Searching
   notes…**, **Searching notes needs a connection** or **Couldn’t search
   notes** instead. When a non-empty query matches nothing and the notes were
   read, Home shows **No documents match** in place of the list.
2. The highlighted document is the [active row](./home.md#active-row). When input has chosen no row, a
   non-empty query highlights the first match, cued as keyboard-chosen, and an
   empty query highlights none. `ArrowDown` and `ArrowUp` move the highlight
   without wrapping, `ArrowDown` from none highlights the first, and `ArrowUp`
   from none does nothing. Note rows follow the documents in this order.
   `Enter` opens the highlighted document like activating its row, or the
   highlighted note's notebook document zoomed to it, and does nothing
   without one or during input-method composition. `Escape` clears a
   non-empty query and keeps focus in the search box.
3. The search box is a combobox exposing the highlighted document or note as
   its active descendant, and assistive technology is told when the number of
   matching documents or notes changes.
4. Listing updates leave the query intact. Home always opens with an empty query.
5. `Cmd/Ctrl+K` focuses the search box, when present, first opening Home from a
   document view other than a notebook's. It does nothing while a modal dialog
   is open.

## Future

- Richer query matching: fuzzy matching and result ranking.
- An index of notebooks' notes, once scanning them on each query is too slow.
