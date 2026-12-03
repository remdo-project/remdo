# Workspace store

The workspace store is the source of truth for a workspace's files: it keeps
their current content and full history, and every change to them passes through
it. It holds any kind of file and leaves interpreting the content to its
callers.

## Definitions

- **Workspace:** a named set of files with a stable ID and an owner.
- **File:** a path and its content, as bytes.
- **Revision:** the changes of one or more commits, its author, time, message
  and parent revision, as one Git commit. A revision is open until it is sealed;
  only the head can be open.
- **Head:** a workspace's latest revision; a workspace with no commits has none.
- **Version:** a file's Git blob ID.
- **Expected content:** the version of a file a caller read before changing it,
  or that the file didn't exist.

## Files

1. A file's content reads back exactly as committed, byte for byte.
   **Deterministic.**
2. A file holds at most 10 MiB. **Deterministic.**

## Paths

1. A path is relative, uses `/` between segments, and is stored in Unicode NFC,
   so differently composed spellings name one file. **Deterministic.**
2. Every path can be checked out with Git on Linux, macOS and Windows. A path
   has at most 200 characters, leaving room within Windows' default path length
   for the folder a workspace is cloned into. **Deterministic.**
3. A workspace's files fit a case-insensitive filesystem: no two files or
   folders differ only by case, and no file shares a path with a folder. This
   holds for the files a commit leaves, so a commit may rename a file by
   changing only its case. **Deterministic.**

## Commits

1. A commit applies a set of file writes and deletions all at once or not at
   all. History is a single line: each revision's parent is the previous head.
2. A continuing commit, such as a live document's save, adds its changes to the
   head while the head is open, has the same author, last changed less than 2
   minutes earlier, and opened less than 10 minutes earlier, counting whole
   seconds as Git records them. Otherwise, and for
   every other commit, it seals the head and adds a new revision; a commit that
   isn't continuing also seals the revision it adds. **Deterministic.**
3. An operation that needs a stable revision, such as exporting history or
   restoring a revision, seals the head first, so no commit can change what it
   reads. Reading history doesn't seal; an open head reads as in progress, and
   a diff against its parent compares with a sealed revision.
4. A commit states the expected content of every file it changes. If any of
   those files differs, the commit is refused and writes nothing; changes to
   other files never cause a refusal. **Deterministic.**
5. A commit can also state the version of a folder's listing it read, and is
   refused when it differs. **Deterministic.**
6. A commit is refused when it would change nothing, or when it deletes a
   missing file. **Deterministic.**
7. Only deleting a workspace deletes a sealed revision, along with the rest of
   its history. **Deterministic.**
8. A sealed revision never changes; an open head's commit ID changes with each
   commit it takes. **Deterministic.**
9. Content that no revision or file holds is not kept, including what a
   continuing commit replaced in the open head. **Deterministic.**

## Reads

1. Reading a file returns its content and the version to pass back as its
   expected content. A missing file reads as not existing. **Deterministic.**
2. Every revision's files can be rebuilt from history, matching what was
   committed to it. **Deterministic.**
3. Listing a folder returns the paths of the files under it and a version that
   changes when any of them is added, removed or changed. **Deterministic.**
4. A read of content a later commit dropped is refused, and the caller reads
   again. **Deterministic.**

## Git repository

1. A workspace's history is a Git repository whose only branch ends at the
   head: stock Git reads the same revisions and files, and accepts every
   object RemDo writes. File content is stored as given; what it means to Git
   is the user's choice. **Deterministic.**
2. A revision's author is the committing user's name, with an address that
   names their account without disclosing their email.

## Future

- Move large file content to an object store, keyed by the same object ID,
  when database size or cost makes it worthwhile.
- **Git access:** owners clone and fetch a workspace over Git's smart HTTP
  protocol, and later push to it; a fetch seals the open head first. Serving
  reads the object rows in batches while it writes the pack.
- **Git connector:** a workspace connects to one branch of a Git remote over
  plain Git. A sync fetches only that branch's tip, merges a moved tip note by
  note, and pushes new revisions as fast-forward commits on the remote tip's
  tree, changing only the paths RemDo changed. What the store doesn't hold
  stays in the remote untouched: earlier history, other branches and tags, and
  entries outside its rules. Duplicate IDs a push brings are reported, not repaired.
  Start by surveying public vault and docs repositories for what the connector
  must leave untouched.

## References

- [Windows file naming rules](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file)
- [Git path protections](https://git-scm.com/docs/git-config#Documentation/git-config.txt-coreprotectNTFS)
- [Unicode normalization forms](https://unicode.org/reports/tr15/)
- [Git objects](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects)
