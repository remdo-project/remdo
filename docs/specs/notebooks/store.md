# Notebook store

The notebook store is the source of truth for a notebook's files: it keeps
their current content and full history, and every change to them passes through
it. It holds any kind of file and leaves interpreting the content to its
callers.

## Definitions

- **Notebook:** a named set of files with a stable ID and an owner.
- **File:** a path and its content, as bytes.
- **Revision:** the changes of one or more commits, its author, time, message
  and parent revision, as one Git commit. A revision is open until it is sealed;
  only the head can be open.
- **Head:** a notebook's latest revision; a notebook with no commits has none.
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
   for the folder a notebook is cloned into. **Deterministic.**
3. A notebook's files fit a case-insensitive filesystem: no two files or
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
3. An operation that needs a stable revision, such as a [Git fetch](#git-access),
   exporting history or restoring a revision, seals the head first, so no
   commit can change what it reads. Reading history doesn't seal; an open
   head reads as in progress, and
   a diff against its parent compares with a sealed revision.
4. A commit states the expected content of every file it changes. If any of
   those files differs, the commit is refused and writes nothing; changes to
   other files never cause a refusal. **Deterministic.**
5. A commit can also state the version of a folder's listing it read, and is
   refused when it differs. **Deterministic.**
6. A commit is refused when it would change nothing, or when it deletes a
   missing file. **Deterministic.**
7. Only deleting a notebook deletes a sealed revision, along with the rest of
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

1. A notebook's history is a Git repository whose only branch ends at the
   head: stock Git reads the same revisions and files, and accepts every
   object RemDo writes. File content is stored as given; what it means to Git
   is the user's choice. **Deterministic.**
2. A revision's author is the committing user's name, with an address that
   names their account without disclosing their email.

## Git access

1. A notebook's owner and members clone and fetch its repository over Git's
   smart HTTP protocol, authenticated by a
   [access token](../access/access-control.md#access-tokens). Its URL is
   `/git/<notebook ID>.git`, or `/git/<notebook ID>/<name>.git` with any name,
   which names the folder Git clones into.
2. A fetch returns everything committed until it seals the head, and every
   revision it returns stays unchanged, so later fetches fast-forward.
   **Deterministic.**
3. A fetch of a notebook without commits first gives it an empty revision, so
   every clone checks out `main` and pulls later revisions with a plain
   `git pull`.
4. Git access is read-only: Git shows a push's refusal as
   `RemDo Git access is read-only.` A request without a valid token is refused
   before the notebook is looked up, a notebook outside the token's
   [scope](../access/access-control.md#access-tokens) is refused as a failed
   sign-in whether it exists or not, and one its user can't open is refused as
   if it didn't exist. **Deterministic.**
5. **Clone with Git…** in a notebook's [quick action menu](../outliner/menu.md)
   opens a dialog that names the notebook. It gives a copyable plain
   `git clone` command into a folder named after the notebook, safe to paste
   into a shell and creatable on Windows. It states that an access token is the
   password. It lists the user's tokens that can view the notebook, with their
   name, notebooks and last use but never the token itself, then a link to the
   [Apps and tokens](../access/access-control.md#apps-and-tokens) page under
   the list. It creates a token for every notebook in place and shows it only
   then, and points to the page when the user holds the most tokens allowed.
   A closing note, apart from the setup steps, mentions `git pull` for later
   edits and states that Git access is read-only.

## Future

- Move large file content to an object store, keyed by the same object ID,
  when database size or cost makes it worthwhile.
- **Git push:** owners and members push to a notebook over
  [Git access](#git-access).
- Stream a fetch's pack while reading its object rows in batches, when clone
  size makes it worthwhile.
- **Git connector:** a notebook connects to one branch of a Git remote over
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
