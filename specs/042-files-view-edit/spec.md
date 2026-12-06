# Feature Specification: 042 — Files: view and edit what is in a file

**Status**: Draft (research done, decisions open) · **Needs**: 037 (the app), 038 (`hyper.files`), swarmwire ranged
requests · **Research**: [files-view-edit.md](../research/files-view-edit.md)

The Files app opens a file in the OS's own program today (`open` fetches it to the cache, then the shell opens it). This
feature opens it in the app: pictures, audio and video are **shown**; text, code, Markdown, CSV, spreadsheets,
documents and PDFs are **shown and edited in place**, as in Google Docs or Nextcloud, and an edit is a new version of
the entry like any other.

## What is true here that is not true for those suites

1. **Bytes are content.** A file is addressed by its hash; an edit makes a new hash for the same entry. SwarmFS already
   records that (a held file edited on disk is hashed again, the entry gets the new content, versions are kept). The
   editor's job is to put the edited bytes in the held file, safely.
2. **A file has to be held to be edited**, and to be shown it only has to be readable: a video is streamed while it
   arrives, so the transfer must answer byte ranges (see "Streaming").
3. **No server in the middle.** Real-time co-editing means a CRDT replicated through a space, not WOPI. That is a second
   phase; the first saves one person's edits and never loses another's (SwarmFS's conflict copy).
4. **The app is vanilla JS, no build step** (spec 037). Editors load lazily, each its own file, from the site's folder.
5. **MIT**: MIT and Apache-2.0 parts are free to bundle; AGPL ones (OnlyOffice's editors, MuPDF) are a licensing decision.

## Plan, in order

| # | What | Engine (JS unless a spike says otherwise) | Edits |
|---|---|---|---|
| 1 | **Built.** Viewer shell: a pane or dialog opened by double-click and Space, a viewer chosen by type (extension and content sniff), "Open with the system" kept | none | – |
| 2 | **Built.** Images, audio, video | `<img>`, `<audio>`, `<video>` (measured: all common codecs play, no WASM) | – |
| 3 | **Built.** Streaming reads for held and not-held files | privileged scheme answering 206 from the held file, or from swarmwire groups when not held | – |
| 4 | **Built.** Text, code, JSON, CSV, Markdown | CodeMirror 6 (already vendored for the IDE) | yes: save writes the file; SwarmFS records the version |
| 5 | **Built** (viewer, annotations and forms; the PDFium spike was not needed, see docs/files.md). PDF | PDF.js; spike against PDFium WASM first (memory on heavy files) | annotations, form filling |
| 6 | Spreadsheets | Univer Sheets; spike on xlsx fidelity, size, start time, memory | yes |
| 7 | Documents (docx, odt) | Univer Docs, or conversion; spike | yes |
| 8 | **Built** for text (PDFs, sheets and documents come with their steps). Real-time co-editing | Yjs through a room of the space | yes |

Each step is a spec-sized piece of work with its own branch, tests and docs; 4 is the first that edits.

## Edit and save (step 4 sets the pattern)

- The editor works on the held copy: fetched first if it is not here.
- Autosave after a pause and on close, to the held file: write a temporary file beside it and rename (never a torn
  file); SwarmFS's watcher or rescan hashes it and gives the entry its new version. The editor shows "Saved" when the
  entry's content is the new hash, not when the write returns.
- Someone else edited meanwhile: the entry's content changed under the editor. SwarmFS's conflict rule applies; the
  editor shows a banner with "Keep mine, keep theirs, compare" (a conflict copy is made, never a silent overwrite).
- A reader (role) opens the same editor read-only.

## Streaming (step 3)

Swarmwire verifies every group alone, in any order, and fetches runs of groups. What is added is a read of a byte
range from a download that fetches the groups covering it first (nearest the read position before the rest) and
returns verified bytes; the privileged scheme maps `Range: bytes=a-b` onto it. A seek is then a new range, not a wait for
the file. The ranged-request work already keeps a group's check stateless for this.

## Decisions to make (before step 5 on)

1. Is AGPL acceptable anywhere (OnlyOffice, MuPDF)? Default: no.
2. Documents (step 7): Univer Docs (young, in JS) or a heavy WASM office (ZetaOffice, about 300 MB at first)? Default:
   Univer, and "convert to Markdown/HTML" for the rest.
3. **Decided (Tibo, 2026-12-05): real-time co-editing, with Yjs.** Hypergraph and Autobase are not a text CRDT: Autobase
   gives every member the same order of writes, and hypergraph's records are *latest edit wins* (docs/next api.md),
   which is right for a post, a folder or a priority and wrong for two people typing in one paragraph. Merging
   character edits is a different job (a sequence algorithm, deletion markers, compaction, editor bindings), and it sits
   *on* hypergraph, not beside it: replication, members and roles, encryption and storage stay hypergraph's; Yjs only
   decides how two edits to one text combine. Yjs (MIT; bindings for CodeMirror, ProseMirror and Lexical; the lowest
   memory in the study), its updates carried by a live room of the space rather than one record per keystroke, the
   file written from the shared document at pauses. Not a second store: one document type inside the editor. Step 8
   builds it; steps 4 to 7 pick editors that have a Yjs binding.

## Not in scope

Slides; a PDF's own text editing (Drive and Nextcloud do not either); OCR; comments and suggestions (a CRDT feature
for step 8); converting formats beyond what an import needs.
