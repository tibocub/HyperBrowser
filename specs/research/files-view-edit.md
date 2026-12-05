# Viewing and editing files in the Files app: what exists, what it costs

Research for spec 042. Facts marked **measured** were run here (Electron 42, Chromium 148, Windows 10, an i7-6700K);
the rest are from the sources linked, which are mostly project pages and vendor posts, not independent benchmarks:
the numbers are not ours until a spike (below) measures them.

## What the big suites do

- **Nextcloud** has two editors. *Text* is Tiptap on ProseMirror and edits Markdown files
  ([announcement](https://nextcloud.com/blog/nextcloud-introduces-collaborative-rich-text-editor/)). *Nextcloud Office*
  embeds Collabora Online, a LibreOffice server, through the WOPI protocol: Nextcloud is the WOPI host, Collabora the
  client, both need public names and TLS ([guide](https://help.nextcloud.com/t/collabora-integration-guide/151879)).
  Documents, sheets and slides are not edited by Nextcloud's own code.
- **Framasoft** built its services on existing projects: Framapad on Etherpad, Framacalc on Ethercalc, Framadrive on
  Nextcloud ([list](https://degooglisons-internet.org/list/?l=en)); several were scheduled to close in 2021
  ([next.ink](https://next.ink/6608/108225-deframatisons-internet-framasoft-fermera-progressivement-30-services/)),
  so their status needs checking before anything is copied. The lesson: a small editor per format, not one suite.
- **CryptPad** is the closest to this project's trust model: end-to-end encrypted, the server never sees a document.
  Its real-time engine is ChainPad (patches, encrypted before they leave the browser), and its sheets, documents and
  slides come from a fork of the OnlyOffice front end
  ([whitepaper](https://blueprints.cryptpad.org/document/whitepaper/), [ChainPad](https://docs.cryptpad.org/de/dev_guide/client/chainpad.html)).
  It needs two origins and iframes to keep its security boundaries.
- **Univer** is an Apache-2.0 TypeScript SDK (docs, sheets, slides) built to replace Google's, with plugins and a
  command/undo layer ([repo](https://github.com/dream-num/univer)). Sheets are its most mature part; real-time
  collaboration is a paid feature in its own README, so co-editing would be ours to build.
- **ZetaOffice** is LibreOffice compiled to WebAssembly: the whole suite client-side, no server, single user, still
  described as experimental in 2025, and the first public builds were about 300 MB
  ([FOSDEM 2025 slides](https://fosdem.org/2025/events/attachments/fosdem-2025-5169-lowa-in-need-of-a-vcl-plug/slides/236790/FOSDEM25_mjUvdiJ.pdf),
  [The Register](https://www.theregister.com/2025/02/13/libreoffice_wasm_zetaoffice/)).

## Per format

| Format | Viewing | Editing | Notes |
|---|---|---|---|
| Images | `<img>` | no | SVG must be shown as an image, never inlined (scripts). |
| Audio, video | `<audio>`, `<video>` | no | **Measured: this Electron plays H.264, H.265, VP9, AV1, AAC, MP3, FLAC, Ogg, Opus** (`canPlayType` says "probably"; MKV "maybe"). Decoding is Chromium's own, hardware where there is any: no WASM decoder is needed. What is missing is *feeding* it: a file not held here must be streamed (range requests) from swarmwire, see "Streaming". |
| Text, code, JSON, CSV, Markdown | CodeMirror 6 | CodeMirror 6 | Already vendored for the IDE (697 KB with HyperMD). A Markdown WYSIWYG (ProseMirror, Milkdown) is a later step. |
| PDF | PDF.js | annotations, form filling | PDF.js (Apache-2.0) is what Nextcloud and Firefox use; its annotation editor draws, highlights, types and stamps. Rewriting a PDF's own text is not something Drive or Nextcloud offer either. A vendor study reports PDF.js running out of memory on graphics-heavy files (about 0.8% of 7,000 crashed) ([Apryse](https://apryse.com/blog/pdf-js/pdf-js-reliability-benchmark): a competitor's study). PDFium WASM (BSD) and MuPDF WASM (AGPL) are the alternatives; no independent browser benchmark exists, so measure. |
| Spreadsheets (csv, xlsx, ods) | Univer Sheets | Univer Sheets | Apache-2.0. xlsx import and export quality is the thing to test. |
| Documents (docx, odt, rtf) | Univer Docs, or convert to HTML/Markdown | Univer Docs (immature), or ZetaOffice (very heavy) | The hardest row. OnlyOffice's editors are AGPL-3 and meant to run against a server. |
| Slides (pptx, odp) | later | later | |

## Real-time co-editing

Univer's is paid; Nextcloud and CryptPad both rely on a server in the middle. Here the middle is a space: records
replicated between members. A CRDT keeps concurrent edits mergeable: **Yjs** has the lowest load time and memory in a
16-user study, where Automerge's full history made both much higher; Yjs binds to CodeMirror (`y-codemirror.next`),
ProseMirror and Lexical ([crdt-benchmarks](https://github.com/zxch3n/crdt-benchmarks),
[Collabs paper](https://arxiv.org/pdf/2212.02618), [Eg-walker paper](https://arxiv.org/pdf/2409.14252)). Not decided
here: it is a second phase, after single-editor editing that saves safely.

## Rich text editors compared

ProseMirror (Tiptap, Milkdown on top), Lexical and CodeMirror 6 are all fast enough, with similar bundle sizes
(roughly 25 to 47 kB gzipped for the cores, figures disagree between posts) and Yjs bindings
([Liveblocks comparison](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025),
[ProseMirror forum](https://discuss.prosemirror.net/t/prosemirror-vs-lexical-performance-test/7681)). No official
benchmark; ProseMirror is the one Nextcloud already ships.

## Licences

HyperBrowser is MIT. MIT and Apache-2.0 parts (CodeMirror, ProseMirror, PDF.js, Univer, Yjs, PDFium) can be bundled.
AGPL parts (OnlyOffice's editors, MuPDF) make the distributed whole AGPL: a policy decision, not a technical one.
LibreOffice (ZetaOffice) is MPL-2.0. Licences other than Univer's are from memory: check each LICENSE before adopting.

## JS or WASM

Media needs neither (measured above). Text, PDF viewing and spreadsheets are I/O and DOM bound: JS is the default. WASM
earns its place only where a measurement says so; the likely candidates are a PDF renderer on very heavy pages, xlsx
parsing of big files, and the Office-format conversion. Each is a spike with a fixed corpus, measuring time to first
render, peak memory (process, not only the JS heap) and scroll smoothness, on desktop and on the phone-size shell.

## Streaming (the part only this project has)

A video not held here has to be played while it arrives: `<video>` asks for byte ranges, so a privileged custom scheme
must answer 206 Partial Content from swarmwire's groups. Swarmwire already verifies each group alone and in any order
and requests runs of groups (ranged requests), which is what a seek needs; what is missing is a `read(offset, length)`
on a download that fetches the groups covering the range first and returns the verified bytes.
