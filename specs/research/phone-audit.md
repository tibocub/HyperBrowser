# Phone-size audit of the apps and the shell page

An audit, not a fix: no app or shell code was changed. It decides what to repair before the Android shell is
specified. Everything below was measured in the real Chromium that ships with Electron, with the viewport
emulated as a phone; nothing ran on Android (see "What was not checked").

## How it was looked at

- A small local static server served `sites/*`, the built `sites/home` (HyperMD build), `scripts/files-preview.html`
  (the Files app on its mock) and `shell/ui/index.html`. The sites that need `window.hyper` got an in-memory stub
  (records, instances, contacts, projects with made-up data); the shell page got a stub `frame` with four tabs,
  ten desktop icons, a notification and three identities.
- Sites without a stylesheet of their own (Apps, Chat, Contacts, IDE) got `shell/ui/theme.css` as a *user*
  stylesheet, the way the shell injects it.
- Emulation through the DevTools protocol: `mobile: true` (so `<meta name="viewport">` counts), touch events
  from the mouse, `(pointer: coarse)` and `(hover: none)` confirmed true. Sizes: 360x740, 412x915 (both at
  DPR 2.625) and 740x360 landscape. Also 360x400 and 740x200 with a Files dialog open, as a stand-in for the
  on-screen keyboard (a resized window, not a real keyboard).
- Per page: horizontal scroll, elements past the right edge, interactive elements under 44 and under 24 CSS px
  in their smaller side, smallest text, `position: fixed` boxes, screenshots.
- The theme's pixel texture was checked in the real window with `--force-device-scale-factor` at 2, 2.5,
  2.625, 2.75, 3 and 3.5 by reading the captured pixels (the emulated DPR does not snap borders like a real one).
- Not the selftests: `shell/selftest/layout.cjs` and `files.cjs` already check "no page scroll, 40px targets" at
  375/600 and up; this audit goes narrower (360), landscape, and into screens they do not open.

## Ranked findings

Severity: **blocks** = the screen cannot be used as it is; **awkward** = usable but bad; **cosmetic**.
Widths are CSS px. File and selector where known.

### 1. Chat: the conversation column is 70 to 110 px wide (blocks)

`sites/chat/app.js` `draw()`: a flex row with `nav` fixed at `width:220px; flex:none`, gap 16, and the
conversation in `main` with `flex:1`. No media query anywhere in the app.
At 360 the conversation gets about 70 px: "Pick a conversation." and every message wrap one or two letters per
line (screenshot-verified, open conversation too). At 412 about 120 to 130 px (estimated from the layout, not measured). At 740x360 it fits, but the list
of messages gets about one line of height: the composer textarea and Send button take the rest.
Fix: below about 700 px show either the list or the conversation (the app already has `current`), the list at
full width, a "Back" link in the conversation header; `nav` `width:100%` in list mode, hidden in conversation
mode. Landscape: cap the textarea (`rows=1`, grows) so messages keep room.

Related Chat findings on the same screen:
- The per-message "…" menu is a `<summary>` measured at 9x19 px, the conversation's "About" one at 7x16
  (`sites/chat/app.js` ~line 308). Edit and delete of a message are hard to hit by touch (awkward to blocks).
  Fix: padding of 12px 16px on those summaries, `min-width/height: 44px`.
- Enter sends, Shift+Enter makes a line (`app.js:354`). A soft keyboard has no Shift+Enter, so a multi-line
  message cannot be written. Fix: on `(pointer: coarse)` let Enter insert a newline and use the Send button.
- The "Encrypted. New members…" info box and its `select` ("Messages disappear") are 300 to 598 px wide at
  360 (6 elements past the right edge): clipped or a horizontal scroll inside `.hb-app`. Fix: `max-width:100%`,
  `box-sizing:border-box`, `flex-wrap`.

### 2. IDE: the editor is about 70 px wide (blocks)

`sites/ide/app.js` ~line 300: `grid-template-columns: 240px 1fr` when the file explorer is shown, which is
the default (`treeShown = mine.tree !== false`). At 360 the editor shows a column of line numbers and
three characters; the tree takes the rest. The header wraps to three rows of buttons. At 412 the editor gets
about 130 px. The "Hide file explorer" button exists and works, but the screen is useless until it is found.
The project-list screen (home) also overflows: the "Kind" `select` is wider than the page (clipped, and the body
shows a horizontal scrollbar).
Fix: default `treeShown = false` under 700 px; make the tree an overlay (`position:absolute`, like the Files
drawer) when shown; `max-width:100%` on that `select`. Preview split (below, finding 6) is separate.
Editing itself (CodeMirror selection handles, the soft keyboard) could not be judged here.

### 3. Forum: three columns plus the threads, content about 100 px wide (blocks)

`sites/forum/style.css`: `.forums` 200 px (56 px collapsed) + `.boards` 200 px (150 under 800) + `.threads`
(`flex: 999 1 560px; min-width:0`). The only phone rule, `@media (max-width: 520px)`, changes paddings only.
At 360: rail 56 + boards 150 + a column of about 100 px: titles wrap one letter per line, "General" heading
breaks mid-word. Thread view in a thread: same. The forums list at the root (`?instance` absent) is fine.
`body`, `.desk`, `.forums`, `.boards` are `height: 100vh` with `overflow:hidden` on `html`/`body`.
Fix: under 700 px, show one pane at a time (forums list, then boards, then threads, then thread) with the
existing hash routes, a back link, and the rail and boards as a drawer. The `.bar` (title, "All forums",
"Mentions", "Members", "Moderation", "You") is 21 px high links: give them `min-height:44px`.

### 4. The shell page's top bar does not fit; tabs vanish (blocks, if the page is reused)

`shell/ui/ui.css`: `#hb` `min-width:160px` (193 px measured with the label), `#plus` 36, `#drag` `min-width:48`,
window buttons 3x40 = 121: **398 px at 360** (horizontal overflow of the bar: `#top` scrollWidth 398 against
360), and the tab strip gets 0 px at 360 and 14 px at 412 with four tabs open (`sizeTabs()` clamps each tab
at 24 px, then `#tabs` is `overflow:hidden`). At 740 landscape the tabs get 342 px (75 px each, glyph only
under 72). The minimize, maximize and close buttons mean nothing on a phone. The `.tab .x` close target is
16x16. A tab list of one row cannot work at this width.
Fix: this page is a desktop metaphor; the Android shell needs its own bar. Smallest if the page is reused: hide
`#win` and `#drag`, make `#hb`, `#plus` and a new "N tabs" button the bar, with the tab list as a sheet
(rows of 48 px, close button 44 px). The toolbar row (`#toolbar`, 360 wide, no overflow) works: back, forward,
reload, address, star, bell fit; their targets are 28 px high, 32 wide (raise to 44).

### 5. Shell desktop: eight 112 px columns, open by double click (awkward)

`#grid { grid-template-columns: repeat(8, 112px) }` and icons placed by their stored `col`/`row`: the desktop
scrolls sideways (scrollWidth 920 for a 360 viewport, 3 columns visible, icons in columns 4 to 8 off screen).
Opening an icon is `ondblclick` or Enter (`ui.js` ~182); one tap only selects. The context menu is
`oncontextmenu` (a long press fires it in Chromium on Android, not verified here). Moving an icon is HTML5
drag and drop (`draggable`, `ondrop`), which does not run on touch. The tooltip (`b.title`) is the only place
that shows the site key.
Fix: under 700 px `grid-template-columns: repeat(auto-fill, 96px)` with auto placement (ignore `col`/`row`),
tap opens, a "…" button or long press for the menu, "Move" is dropped on phones.
Keyboard-only shortcuts (`ui.js` ~904): Ctrl+L, Ctrl+T, Ctrl+W, Ctrl+Tab, F5, Alt+Left, Alt+Right, Escape. Each
has a button (address field, "+", tab ×, reload, back, forward) except Ctrl+Tab (switch tab) and Escape (close a
menu: the full-screen `#backdrop` closes it by tap). So nothing is keyboard-only, but a tab switcher is needed
(finding 4).

### 6. Shell dialogs and menus: not scrollable, off screen in landscape (awkward, blocks in landscape)

`.window` is `position:absolute; top:140px` with no max-height: the Devices, Circles, Identities and
"could not open" panels grow with their content. Measured at 740x360: the Identities window ends at
y=422 (screen 360), so its Close button is unreachable; the app menu `#menu` (`position:fixed`, 290 px wide)
ends at y=691, items from "Open a site by key…" down are off screen (installing more apps lengthens it).
`#config .body` has `max-height: calc(100vh - 140px)` and scrolls: that is the pattern to copy. At 360x740 all
of them fit but 15 to 20 buttons are 28 to 31 px high. `#notes` (fixed, `min(380px, 100% - 16px)`) fits.
Windows are 330 px wide at 360 (15 px margins): fine.
Fix: `.window { max-height: calc(100vh - 80px); overflow:auto }` and the same for `#menu`/`#notes`; `top: 8px`
under 700 px; `.push`/`.item`/`.choice` min-height 44 px.
Split view (the IDE and its preview, `shell/frame.js`): `SPLIT_MIN = 240`, under 480 px it is half and half
(180 px each), the handle `split.html` is 6 px wide with pointer events and no `touch-action: none` (nothing in
the repo sets `touch-action`): a touch drag on it scrolls instead. Not seen running (needs the engine); read
from the code. Fix: no side-by-side under 700 px, preview as a second tab.

### 7. Files: search field is 8 px wide at 360; landscape gets the desktop layout (awkward)

Files is the most responsive app (drawer, bottom nav, bottom-sheet dialogs: a dialog fits at 360x740, 360x400
and 740x200, row menus are 40 px high). What remains:
- `.searchbox input` is **8 px wide at 360** and 60 px at 412 (`sites/files/app.css` `.searchbox`, topbar of
  menu, up, search, people, bell, device button, meter). The box is tappable, the field is not usable.
  `.meter` collapses to a 12x40 sliver of a button (hidden canvas and rates, button left). Fix: under 700 px
  hide `.meter` and the device button label, give `.searchbox` `flex:1 1 0; min-width: 0` and let the icons
  shrink, or make search an icon that opens a full-width field.
- Landscape 740x360 is above 700 px, so the desktop layout (200 px sidebar, topbar, title, chips) leaves about
  100 px of list height, and the column header overlaps the footnote ("NAMEZE"). Fix: add `(height < 500px)` to
  the narrow rules, or raise the narrow breakpoint to 800 and add a height query.
- No touch way to select several entries: a tap opens when nothing is selected (`files.js:471`), the menu has
  no "Select", Ctrl and Shift are the other ways. Move and Delete work one item at a time. Fix: "Select" in the
  row menu or a long press that starts selection.
- `.crumb`, `.th` sort buttons, `button.linkish` and `<select>` in Settings are 20 to 23 px high in the landscape
  (desktop) layout; the `Ctrl K` hint wraps in two lines there. Smallest text is 10 px (`.rates`).
- Hover-only controls: none found. The row "more" button is always visible; `title` tooltips carry extra
  information in two places (unavailable badge, folder lock), both also have text or `aria-label`.
- Drag and drop: moving by dragging has the Move dialog as a twin; dropping files has "add" buttons.
- The 10 000-entry folder and the real picker flows were not run (mock only).

### 8. Missing `<meta name="viewport">` (awkward on the demo; the lead's note on home is wrong)

- `sites/demo` (`index.html`, `about.html`): no meta. In mobile emulation the layout is 980 px wide and scaled
  down to 360, so 16 px text is about 6 px on screen (measured: layout viewport 980). Fix: one line in each.
- `sites/home`: the `.hmd` sources have no meta, but the HyperMD build adds
  `<meta name="viewport" content="width=device-width, initial-scale=1">` (checked in the built `index.html`).
  Home at 360, 412 and 740x360: no overflow, the menu wraps to two rows, text 13 and 15 px.
- `shell/ui/index.html` and `split.html`: no meta (980 px layout). Only matters if the page is reused.
- Android WebView only honours the meta when the host enables wide viewport (`useWideViewPort`, and
  react-native-webview's default for it was not checked). Fix on the shell side: inject the meta when a page has
  none, whatever the site does. (Not verified on a device.)
- A page whose content is wider than the screen shrinks the whole page in a mobile view (the layout viewport
  grows to the content): see Apps below, where one 41-character word did it (514 px layout at 360).

### 9. The pixel texture (`--px`, `--hb-px`) breaks at DPR 2.625, 2.75, 3.5 (cosmetic to awkward)

The ladder in `shell/ui/theme.css` (twice), `shell/ui/ui.css`, `sites/forum/style.css`, `sites/home/style.css`
covers 1.25 to 2.5 and falls back to 1 px. Captured pixels of the dithered desktop (run lengths along a row):

| DPR | cell of the checker, device px | verdict |
| --- | --- | --- |
| 2 | 2, 2, 2… (222 of 222 runs) | clean |
| 2.5 | 2, 2, 2… (a few 3) | clean (ladder) |
| 2.625 | mix of 2 and 3 (89 / 137), rows 2 to 3 high | irregular, visible beat |
| 2.75 | mix of 2 and 3 (64 / 165) | irregular |
| 3 | 3, 3, 3… | clean, but coarser than at 2 |
| 3.5 | mix of 3 and 4, 1 to 3 rows high | irregular |

The `repeating-linear-gradient` stripes (toolbar, window titles, forum titles, home headings) use the same
variable, so they beat the same way. One CSS px border: 2 device px at 2.625 and 2.75, 3 at 3 and 3.5 (whole
pixels, so no blur, but 3 px reads heavy next to the 2 px of a DPR 2 phone).
Fix: one source: `--px: calc(floor(dpr) / dpr * 1px)`, set by the shell or a tiny script from
`devicePixelRatio` (the shell can inject it with the theme; CSS cannot read the DPR). That also replaces the
five copies of the ladder. Pages with their own CSS (forum, home, Files) need the variable defined the same
way or the shell's value overriding theirs.

### 10. Tap targets and small text in the older apps (awkward)

The default theme gives a button `padding: 4px 14px; font 13px/1.6` = 31 px high, inputs 34 px, checkboxes
13x13, and only `.hb-panels`, `.hb-menu`, dialogs and sheets get the 40 px rule on narrow
(`shell/ui/theme.css`). So in Apps, Contacts, Chat, IDE: every button is 31 px (Contacts 14 of 16 controls
under 44, IDE 13 of 13, Apps 6 of 6). Forum: list titles are 21 px high links, board rows 29, forum rail items
33, "Show your forums" 23x32, per-forum menu summaries 22x21. Home's menu links 29 px. Smallest text: forum 12,
Files 10, others 13. 44 is the Apple target, Material says 48 dp; the theme's 40 is close to both, the
31 is not.
Fix: extend the narrow rule of the theme to every `.hb-app` page: `@media (pointer: coarse), (width < 700px)
{ .hb-app :is(button, select, input:not([type=checkbox]), summary, a[href]) { min-height: 40px } }`, and
`input[type=checkbox]` 24 px with a label that fills the row. One edit, all four apps.

## Per app

Widths 360 / 412 / 740x360 unless said. "Works" means no horizontal scroll, no clipped controls, readable.

| App | Verdict | Verified | Findings |
| --- | --- | --- | --- |
| `sites/apps` | works, with caveats | list of 6 apps | one long unbroken word (a URL in `about`) made the layout 514 px: add `overflow-wrap:anywhere` on the row text (`app.js` `draw()`). Buttons 31 px. The document body of the default theme wastes about 24 % of the width at 360 (margin 28 + padding 4/28 on a 328 px body): content is 272 px. |
| `sites/chat` | broken below about 700 | list, a direct and a group conversation, "About" panel | finding 1 |
| `sites/contacts` | works | home screen with friends, a person page, the "…" menu opened | 14 of 16 controls 31 px, the 13x13 checkbox, key shown as `<code>` breaks anywhere (fine). Same wasted width as Apps. The friend "…" menu (`[data-menu]`) opened, its button size not measured. |
| `sites/files` | works in portrait, awkward in landscape | home, folder (list and grid), row menu, invite dialog, settings, bin, a dialog with keyboard-height viewport | finding 7 |
| `sites/forum` | broken below about 700 | forum list, board, thread, new thread, forum menu | finding 3 |
| `sites/ide` | broken below about 700 | project list, a project (pages, files, an open page), the stub's file | finding 2 |
| `sites/demo` | fixable, one line | both pages | finding 8 |
| `sites/home` | works | index, start (the long page) | tap targets 29 px; the built pages have the viewport meta |
| shell page | needs a mobile design | bars, desktop, app menu, notifications, config, identities, devices, circles, "could not open" panel at the three sizes, with and without a viewport meta | findings 4, 5, 6 |

## CSS and JavaScript that need a recent WebView

From the sources and my knowledge of the engines; not run on an old engine (the engine here is far newer).

| Feature | Where | Chrome |
| --- | --- | --- |
| native CSS nesting, with nested `@media` (`& body`, `@media` inside `:root:not(...)`) | `shell/ui/theme.css` (the whole `@layer hb-base` block and the `--px` ladder inside it) | **120** |
| `:has()` | `theme.css` (`:root:not(:has(style, link…))`, `body:has(> main)`) | 105 |
| `@layer` | `theme.css`, CodeMirror in `sites/ide/vendor` | 99 |
| range media queries `(width < 700px)` | `theme.css`, `sites/files/app.css` | 104 |
| `:is()` / `:where()` | `theme.css` | 88 |
| `inset`, `:focus-visible` | `ui.css`, `files/app.css`, theme | 87, 86 |
| `@container`, `@starting-style` | CodeMirror vendor (the latter only polish) | 105, 117 |
| `dialog.showModal()`, `::backdrop` | Files, IDE, theme | 37 |
| `Object.hasOwn`, `Intl.Segmenter`, `.replaceAll()`, `.at()`, `adoptedStyleSheets` | IDE vendor | 93, 87, 85, 92, 73 |
| `?.`, `??`, dynamic `import()`, ES modules | all apps | 80, 63, 61 |

So the floor is **Chrome 120** for the default theme (December 2023), 105 for Files' own CSS plus theme without
nesting. If a WebView is older, the theme block is dropped (nested rules parse as invalid): Apps, Chat, Contacts
and IDE would show unstyled but working. Android System WebView updates through the Play Store, so the
exposure is phones that cannot update it (old Android versions); the shell can check
`navigator.userAgentData`/the UA and warn. Nothing uses `dvh`/`svh`/`lvh`, `env(safe-area-inset-*)`, container
queries of its own, or `color-mix`.

## Keyboard, fixed boxes, hover

- `position: fixed` in the apps: Files toasts (`bottom: 14px`, `max-width: calc(100vw - 24px)`), the Files menu
  and popover (placed by script from the click, clamped), the IDE tree menu (`tree.js`), the shell's menus.
  With a resized viewport (360x400) the Files dialog and bottom nav moved with it and fit. Whether the layout
  viewport shrinks when the keyboard opens depends on the host (an `adjustResize` WebView does; Chrome 108+ in a
  normal tab does not): the shell must choose `adjustResize` or pad itself with `visualViewport`. `100vh`
  appears in `theme.css` (`body.hb-app`, dialogs), the forum and home: with a resized WebView that is fine.
- Hover-only information: shell `title` tooltips (desktop icon: the key; tab: name and key), Files badges
  (also in text). Nothing found that is *only* reachable by hover as an action. Right-click: shell desktop icon
  menu, Files and chat rows use `contextmenu` (long press may fire it in Chromium on Android: not verified; Files
  has the always-visible "more" button as well, Chat and the desktop do not).
- No drag-and-drop-only action found: shell icon move (no alternative on touch), Files move (has a dialog),
  Files import (has buttons), IDE upload (a file input).

## What was not checked

- Any real device or WebView: no Android, no real touch gestures (emulated mouse as touch), no pinch, no
  long press (so the `contextmenu` on long press is an assumption), no real soft keyboard (only a smaller
  window), no IME, no overscroll, no safe-area insets (a notched device).
- The stub data is made up: real long names, big forums, many contacts, a conversation of thousands of
  messages were not exercised. Forum moderation, member lists, the forum composer with images, Chat's group
  member management, the IDE's preview, publish, history and share panels, Files' real picker and a
  10 000-entry folder were not opened at phone sizes. IDE editing by touch (CodeMirror) is unjudged.
- The shell's real window: the site views are native views positioned under the bars (`shell/frame.js`), which
  a page cannot show; the bars, the desktop and their dialogs were checked as a page with a stub `frame`. The
  split view and its handle (`split.html`) were read from the code, not run. Notifications, the tray, the
  updater are native and out of scope.
- Dark and light were not compared; the screenshots happened in the system theme (dark). Accent colours,
  contrast, `prefers-reduced-motion` and the print styles were not looked at.
- Old engines (nesting, layers) were not run: the Chrome versions are from the sources and my knowledge of the
  engines.
- Landscape was 740x360 only; a 640x360 or 800x360 phone changes which side of the 700 px line Files falls on.
