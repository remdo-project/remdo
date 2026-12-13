# User-facing messages

RemDo's message policy governs the wording of text that appears because of a
state or outcome, in the app, its server-rendered pages, and Git refusals. Text
for developers or agents, such as API error bodies and logs, is outside it.

## Wording

A message states the impact on the reader's work, then the one action that
resolves or avoids it, or what happens next when there is none. It uses the
reader's words and names a mechanism, such as the server, a file, or a cache,
only when the reader needs it to act. Server, exception, and HTTP failure text
never reaches the reader. Messages address the reader as “you” and name RemDo
for its own actions and faults.

A status label has at most 3 words, a notice or dialog title 6, and a body at
most 2 sentences and 20 words; a list of affected items doesn't count.

Apostrophes, quotation marks, and ellipses are typographic (’ “ ” …), except in
Git refusals, which terminals print.

## Consistency

One situation uses the same words wherever it appears. Recurring ideas use these
terms:

| Idea | Term |
|---|---|
| RemDo has stored every edit | Saved |
| Some edits haven't reached the server | Not saved yet |
| No connection to RemDo | Offline |
| This device can open the notebook without a connection | Available offline |

## References

- [NN/g: Error-message guidelines](https://www.nngroup.com/articles/error-message-guidelines/)
- [GOV.UK Design System: Error message](https://design-system.service.gov.uk/components/error-message/)
- [Atlassian: Flag](https://atlassian.design/components/flag/usage)
