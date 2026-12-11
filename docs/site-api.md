# Writing a site for Hyperscape

A site is a folder: pages, scripts, styles, images, and a `site.json` at its root.

```json
{ "title": "My site", "entry": "index.html", "icon": "icon.png", "permissions": ["space"] }
```

## site.json

| Field | |
|---|---|
| `title` | required |
| `entry` | the first page; default `index.html` |
| `icon` | optional; a path inside the site. A 16×16 1-bit picture fits the look |
| `description` | optional; shown in the Apps store |
| `permissions` | `"space"` makes a **dynamic** site; without it the site is **static**. Also `"notifications"`, `"contacts"`, `"projects"`, `"files"` (below) |
| `public` | default `true`. `false` makes the site **invite-only** |
| `types` | a dynamic site's own record types |
| `notifications` | what Hyperscape watches for while the app is closed ([below](#notifications)) |
| `controls` | a game's touch controls, drawn by the phone's shell (the desktop ignores it): `{ "elements": [...] }`, at most 24. Each element has an `id` (a-z 0-9 -), a `type` (`stick`, `trackball`, `button`), where it sits (`x`, `y`: percent of the screen; `size`: percent of the screen's short side) and an `output`. A stick's or trackball's output is `{ "axes": [x, y] }` (a virtual gamepad's axes: 0 1 the left stick, 2 3 the right one, analog, so a game that reads gamepads needs nothing else) or `{ "keys": [up, left, down, right] }` (key names); a trackball's can also be `{ "look": true }` (mouse movement). A button's is `{ "key" }` (`KeyboardEvent.code`: `KeyW`, `Space`), `{ "button": 0-16 }` (a gamepad button) or `{ "mouse": 0-2 }` or `{ "wheel": -1 | 1 }` (the mouse wheel: previous and next weapon, or a menu's scroll), with a `label` (1 to 6 characters) and optionally `drag`: the id of a trackball it also turns while held, like a joystick (fire and look at once: how far the finger moves from where it came down is how fast the view turns). A trackball keeps turning after the finger lifts and slows down. While the game does not hold the pointer lock (a menu), a stick with `keys` sends the arrow keys and dragging on the game scrolls it with the wheel. Players can move, resize and remap the controls in the game; these are the defaults |

- **Invite-only** sites let in only people with an invite: an admin makes one with `hyper.createInvite()` (or
  `publish --invite`); it is an `hg:` link pasted in the address bar. Public can't be undone.
- **Types** use hypergraph's form (hypergraph's `docs/next/api.md`, "Types"). They are recorded when the site is
  first published; publishing again may only add (new types, new fields at the end). SwarmFS's type names
  (`profile`, `file`…) are taken.

```json
{ "title": "Forum", "permissions": ["space"], "public": false,
  "types": { "thread": { "fields": { "title": "string", "text": "text" } } } }
```

## Live rooms

`hyper.room(name, fn)` (also on a sub-space or an instance) connects the pages open now, for games and other live
things. Nothing is stored. It needs `"permissions": ["space"]`; an anonymous identity is refused.

```js
const room = hyper.room('match-1', (e) => {
  if (e.type === 'message') handle(e.device, e.data)   // a Uint8Array
  else console.log(e.type, e.device, e.identity)       // 'join' or 'leave'
})
await room.joined
await room.send(bytes)          // everyone in the room: resolves with how many
await room.send(bytes, device)  // one of them
room.leave()                    // leaving the page does too
```

- Only peers who joined the same name hear each other; on a private space, only those who may read it now.
- Messages are reliable and ordered (no datagrams yet), at most 16 KB; 1000 and 1 MB per second, each way per peer
  (`TOO_BIG`, `TOO_MANY`; what a peer sends over that is dropped). At most 16 rooms per space.
- Anyone who has a public site's key can join its rooms: treat what arrives as untrusted. `identity` is proved by
  hypergraph and is null for a moment after a peer connects.

## A folder on the person's computer

The web's `showDirectoryPicker()` (from a click) works: the person picks a folder, then Hyperscape asks whether
your site may read it (or read and change it, with `{ mode: 'readwrite' }`). Keep the handle in IndexedDB: it works
after a restart without picking again, until the person removes it in Configuration (then you get
`NotAllowedError`: pick again). Refused, the picker throws `AbortError`. Links leading out of the folder are not
followed, and single files (`showOpenFilePicker`) are refused: use `<input type="file">`.

The same code runs on Android, where the WebView has no picker: `shell/dirs-page.cjs` gives pages the same `showDirectoryPicker` and handles
(run by `shell/dirs.js` in the engine's worklet, the grants kept as above), so an app needs no branch per platform. A handle read back
from IndexedDB is a handle again. Not yet the same: `getFile()` reads the whole file into memory, and Chromium's `FileSystemObserver` and
`move()` are absent.

## What a page can load

Pages load from `hyper://<site key>/`: use relative links (`style.css`, `docs/a.html`). Nothing else loads: no
web (`https://`), no other site, no files of the computer, no WebRTC connection, no name lookup
([what is blocked](shell.md#what-a-site-can-reach)). Each site has its own storage and cookies.
WebAssembly works (`WebAssembly.instantiateStreaming(fetch('app.wasm'))`), in the same sandbox as scripts, with
threads too (`SharedArrayBuffer`, workers from the site's own files). A game may lock the pointer
(`canvas.requestPointerLock()` after a click). `requestFullscreen()` asks the person first; if refused, the promise
never settles, so never wait on it to go on. Once full screen, `navigator.keyboard.lock(['Escape'])` gives your page
the Escape key; holding it still leaves full screen. Folders are below; every other permission is refused.

## The look

Hyperscape's theme (system, light or dark) is your pages' `prefers-color-scheme`. A page with no stylesheet at
all (no `<style>`, no `<link rel="stylesheet">`) gets Hyperscape's default theme (`shell/ui/theme.css`): the
official site's fonts, colours, light and dark, links, buttons and dithered background. A HyperMD site built
without a `style.css` looks like the official site. Add any stylesheet and the page is yours alone.

The default theme:

- A page is at most 1140px wide.
- **An app** fits the window instead: `<body class="hb-app">`. The page never scrolls as a whole; the body's
  child is a column that fills it. Give the parts that should scroll `overflow: auto` and `min-height: 0`.
- **App components**: opt-in `.hb-*` classes, for any page, with or without a stylesheet of its own (your CSS
  wins over them; they use their own `--hb-ink`, `--hb-paper`, `--hb-accent` tokens). A page that doesn't use
  the classes looks the same. Square, whole pixels, hard shadows; dark mode follows `prefers-color-scheme`.
  `.hb-panels` fills what its parent gives it: with `<body class="hb-app">` and no stylesheet that is the
  window, otherwise size it yourself (a flex column or `height: 100vh`).
  - The components are roomy by default (rows 36px, chips, menus and dialogs with generous padding); fit them to a denser app with your own CSS.
  - `.hb-chips` of `.hb-chip` buttons: toggles, on with `aria-pressed="true"`. `.hb-seg` of buttons: one choice
    (`aria-pressed`). `.hb-tabs` (`role="tablist"`) of `role="tab"` buttons (`aria-selected`).
  - `.hb-menu` of buttons, `hr` between groups: a menu or context menu you place (`position: fixed; left; top`).
    `.hb-popover`: the same box for free content. `<dialog class="hb-dialog">` (`showModal()`) and
    `<dialog class="hb-sheet">`, a dialog at the bottom edge for phones.
  - `.hb-dim` (on a row or tile): muted text and a dimmed icon for what can't be used now; `.hb-menu.is-fit`: set its
    `width` and `max-width` to the button's and long labels wrap.
  - `.hb-row`: a list row, a grid (set its `grid-template-columns`); hover, `aria-selected="true"` (the accent),
    a focus ring (give it `tabindex`). `progress.hb-progress`, `.hb-avatar` (initials; `.hb-avatars` piles them),
    `.hb-badge` (`.is-on` inverts), `input.hb-switch` (a checkbox), `.hb-empty`.
  - `.hb-panels` with `.hb-sidebar`, `.hb-content`, `.hb-side` and `.hb-nav`. Wide (≥ 1100px): sidebar, content
    and side panel. Medium: the side panel becomes a slide-over. Narrow (< 700px): the sidebar becomes a
    drawer, the nav shows at the bottom, buttons, inputs and rows are 40px high. Add `.is-open` to a
    `.hb-sidebar` or `.hb-side` to show it over the content; close it yourself (a button, Escape).
  - Keys: the theme is CSS, so `sites/menu.js` (copy it into your app) has `onContextMenu(el, open)` (right
    click, the Menu key, Shift+F10) and `menuKeys(menu, close)` (arrows, Home, End, Escape, Tab).
  - Checked by `shell/selftest/layout.cjs` (`npm run test:sandbox`): three widths, light and dark, no page scroll.
- Scrollbars are a dithered track and a paper box, on every page and every scroll box, also on a page with a
  stylesheet of its own (your own `::-webkit-scrollbar` still wins; don't set `scrollbar-width` or
  `scrollbar-color`, they turn the theme's off).
- Buttons: a page without a stylesheet has them. With your own, `.hb-btn` gives one (a hard 2px shadow; hover
  rings it, pressed it moves onto its shadow, focus ring, disabled is dimmed), and so does a button with no
  class inside `<body class="hb-app">` (and `button.primary`). Your CSS wins over all of it. Buttons keep 2px
  free on their right and below for their shadow, so a pressed button never covers its neighbour.

## Static sites

Scripts run as on the web, without any Hyperscape API (`window.hyper` is undefined).

## Dynamic sites: `window.hyper`

The hypergraph API for your site's own space (hypergraph's `docs/next/api.md`, "A site's handle"). Every call
returns a promise.

```js
const me = await hyper.info()                         // { key, name, identity, ... }
const post = await hyper.put('profile', { name: 'dave' })
const { record } = await hyper.get(post.id)
const { items, complete } = await hyper.query('profile').by(me.identity).latest(20)
const stop = hyper.query('profile').live(({ items, complete }) => render(items))
const off = hyper.on('change', ({ records }) => {})   // change, peers, members, decisions, status
const sub = hyper.subspace(key)                       // one of your site's sub-spaces
const { records, cursor } = await hyper.since(null)   // what was created since a cursor
stop(); off()
```

- **Consent**: the first call asks the person "let this site use your identity?" once. After a no, calls fail
  with `NOT_ALLOWED`.
- **Reads answer at once**: right after a visitor opens your site, a list may be empty with `complete: false`.
  Show it as loading and keep a live view: it fires again when records arrive.
- **Lifetime**: live views and `on` listeners last as long as the page. A real load (`location.search = …`, a
  link to another page, a reload, closing the tab) stops them all. A hash change (`location.hash`,
  `history.replaceState`) isn't a load: they keep running.
- **Errors** are plain objects `{ name: 'HyperError', code, message }` (a refused `files` write adds `folder`), not `Error`s; `code` is `NOT_ALLOWED`,
  `NOT_FOUND`, `INVALID_TYPE`… Bytes fields are `Uint8Array`.
- The official forum (`sites/forum`) is a full example: [forum.md](forum.md).

### Types for your site

[sites/hyper.d.ts](../sites/hyper.d.ts) describes `window.hyper` call by call: what each takes and gives back,
the records, the errors. Copy it into your site's folder and add a `jsconfig.json` beside your pages; your editor
then completes every call and flags a wrong one, in plain JavaScript:

```json
{ "compilerOptions": { "checkJs": true, "strict": true, "lib": ["ES2024", "DOM"], "types": [] }, "include": ["*.js", "hyper.d.ts"] }
```

`window.hyper` is typed as possibly undefined (outside Hyperscape, or in a static site): test it first. Name a
type's fields with `Hyper.Record<{ title: string }>`; a record's fields are otherwise any JSON.

### `hyper.mine`: the person's own data

The person's data for your site, kept in their settings on their devices, never in your site's space and out of
other sites' reach. `await hyper.mine.all()` → `{ name: value }`; `await hyper.mine.set(name, value)` (`null`
removes; names up to 200 characters, values JSON). Use one name per thing (read state, a chosen sort, a draft) so
each write stays small. A value is at most 64 KB and the site's names and values at most 1 MB as JSON; over that,
`TOO_BIG`.

### `hyper.since(cursor, { types, limit })`

The records created past `cursor`, by what this device received (message numbers, never dates: a reply received
late still counts), with the next cursor. `null` starts from now (no records). Keep the cursor in `hyper.mine` to
know what is new since the last visit. At most 1000 records a call (the default limit; more is
`INVALID_PARAMS`): call again with the new cursor while you get a full batch. A cursor is about 60 bytes per log
(one per writing member and device).

### Copies, keys and history

- `hyper.copies(key?)` → `{ wanted, kept, online }`: how many copies of a space the person's circles keep
  ("Kept by N of 5 copies, M online"; warn while `online < 2`). `wanted: 0` means no circle holds it. Call it on a
  handle (`hyper.copies()`, `hyper.subspace(k).copies()`, `hyper.instance(k).copies()`) or with a `key`: your
  site's space, one of its sub-spaces or one of your app's instances; any other key is `NOT_ALLOWED`.
  `hyper.on('copies', (c) => {})` on a handle: that space's copies changed.
- `hyper.rotateKey()`: a private space's (or instance's) new content key from now on, for a lost device or a
  suspected leak. By a member who may decide or moderate (`NOT_ALLOWED` otherwise, and on a public space).
- `hyper.instance(k).secure({ forget? })` → `{ key }`, "Secure this place": a new content key now, then the place
  is renewed with new keys and a new address its members follow by themselves. Removed and banned people can no
  longer see who joins, writes or when. `forget: true` also deletes everything written before now. Owners and
  admins of a private instance only (`NOT_ALLOWED` otherwise, on a public space or a sub-space);
  `ALREADY_RENEWED` if another admin renewed it first (its message names them). The app's instance list and a page
  still on the old key follow by themselves (`info().key` is the new one).
- `hyper.setHistory('visible' | 'hidden')` (or on an instance): `'hidden'` makes a private space an encrypted
  conversation (each message its own key; newcomers and new devices read from their join on); `'visible'`
  keeps the history for newcomers. Owners and admins (`NOT_ALLOWED` otherwise), private spaces only;
  `INVALID_PARAMS` for another value. `info().history` reads it.
- `hyper.setDisappearing(ms | null)`: messages go after `ms` (at least 60000) on every member's device; `null`:
  off. Owners and admins of a private space. `info().disappearing` reads it. Say in your app that a modified
  app can keep messages.
- `members()` gives each device `added` (when it joined an encrypted conversation, else null), and
  `hyper.on('devices', ({ identity, device, added }) => {})` fires when a member adds one: show "X added a
  device".
- `hyper.instance(k).trimHistory({ before })`: records written before `before` (ms since 1970) are deleted on
  every member's device and every copy the circles keep; copies others already took can't be recalled. Owners
  and admins, any instance.
- After a renewal, `info()` has `moved`, `movedTo` (null for someone left behind: show "you no longer have
  access") and `renewal` (`{ from, waiting }`). `status().warnings` has `RENEW_WAITING` while the device that
  secured it must stay open (until another admin's device has joined).

These work on your own space, sub-spaces and app instances only, behind hypergraph's owner and admin checks.

### `hyper.qr(kind, payload)`: a link as a QR code

`kind` is `'invite'`, `'contact'` or `'open'`, `payload` the `hg:` invite, a key, a name@authority. It resolves with
`{ link, svg }`: the `hyperscape://` link (it ends after 2 minutes) and its QR code as an SVG (show it as an `<img>`
with a `data:image/svg+xml` source). Needs no permission; it rejects with `QR_OFF` when the person turned QR codes
off. The join calls (`instances.join`, `files.join`, `contacts.add`) take such a link as well as the plain one:
see [links](links.md).

### `hyper.circles.join(link, name?)`

Offers a circle's invite to the person. Only Hyperscape joins, after a click on your page and their yes →
`{ joined: true | false }`. `name` is shown as the invite's. Limit: `hyper.instances.join` with a circle's link is
refused (`NOT_ALLOWED`) and the circle left at once, but the link's one use is spent (hypergraph can't tell a
circle's link before redeeming it).

## Apps with instances

Your site is the **app** (the code); each **instance** is one community run by it (one forum, one club): a space
of its own, owned by whoever created it. You, the app's author, have no say in an instance you didn't create.
Every instance runs the code you publish, so a fix reaches all of them.

```js
const list = await hyper.instances.list()                  // [{ key, name, role, public }]: the person's
const f = await hyper.instances.create('Woodworkers')      // { key, name }: invite-only, they are its owner
const p = await hyper.instances.create('Open club', { public: true })   // public for good
const g = await hyper.instances.join(link)                 // an instance's invite or public link (hg:...)
await hyper.instances.leave(f.key)                         // gone from this device and the list

const forum = hyper.instance(f.key)          // every call of `hyper` above, on that instance
await forum.put('thread', { title: 'Hello' })
forum.query('thread').live(render)
const link = await forum.createInvite({ role: 'member' })  // pasted in Hyperscape, it opens your app on it
new URLSearchParams(location.search).get('instance')       // the instance a link opened, or null
```

- An instance has your `site.json` types. Types a new version adds reach it when its owner or an admin opens it;
  until then, writing a new type there is `INVALID_TYPE`.
- Your app reaches only the instances made with it or joined through it: any other key, link or space is
  `NOT_ALLOWED`. The person's "use your identity?" answer covers your app and all its instances.
- `hyper` itself stays your site's own space. `hyper.mine` is the app's; `hyper.instance(key).mine` is that
  instance's, apart from the others, all under the app's one 1 MB cap. Leaving an instance drops its names.
- Keep the app itself public (leave `public` out): its code must load for everyone. Each instance has its own
  privacy.
- Instances the person joined stay on their device until they leave them; at most 1000 per app (`TOO_BIG`).
- `node engine/cli.js publish <folder> --instance "<name>" [--invite admin]` also makes an instance owned by the
  publisher. If your app declares an `official` type
  (`{ "fields": { "instance": "string" }, "put": { "permission": "decide" } }`), the instance is recorded there,
  for your start page to show (the forum does).

## People: friend requests and chats

Any dynamic site may offer "add friend" or "message" next to a person's identity (as `author` or
`info().identity` give it). Hyperscape does the work; your site never sees the person's contacts.

```js
await hyper.people.request(identity, 'Bob')   // Hyperscape asks the person, showing the name and the key;
                                               // a no: NOT_ALLOWED
hyper.people.chat(identity)                    // Chat on your conversation with them (Contacts if not a friend)
hyper.people.contact(identity)                 // their page in Contacts
```

`chat` and `contact` work only while the person is clicking on your page (in a click handler); otherwise they
resolve `false` and open nothing.

## Apps: install or open another site

Any dynamic site may offer another site to install or open (the Apps store does). Hyperscape does it, with its
own question; your site never installs anything by itself.

```js
await hyper.apps.installed(key)   // true if this site (or an app's instance) is installed here
await hyper.apps.install(key)     // Hyperscape asks "Install "<the site's own title>"?": true once installed;
                                  // a no: NOT_ALLOWED
await hyper.apps.open(key)        // the site in a tab of its own: true
```

- `install` and `open` work only during a click on your page; otherwise they resolve `false`. The question names
  the site by its own `site.json` title, never your page's words. Installing is the desktop's install.
- `key`: a 52-character site key (`INVALID_PARAMS` otherwise). A site nobody serves gives the error of opening it.
- `installed` answers only about the keys it is given (not the person's list) and needs no click.

## Notifications

Your app's code doesn't run while it is closed, so `site.json` says, as data, what Hyperscape should watch for
in your app's instances. Nothing to run.

```json
{
  "permissions": ["space", "notifications"],
  "types": { "message": { "fields": { "text": "text" } }, "mention": { "fields": { "who": "string", "on": "link" } } },
  "notifications": [
    { "type": "message", "text": "text" },
    { "type": "mention", "me": "who", "says": "mentioned you", "open": "#/r/{on}" }
  ]
}
```

A watch has:

| Field | |
|---|---|
| `type` | one of your types |
| `text` **or** `says` | the field shown, or a fixed phrase of at most 60 characters |
| `me` | optional: only records whose field holds the person's identity |
| `open` | optional: where in your app a click goes (`#...`); `{field}` is replaced by that field, URL-encoded, `{id}` by the record's id |
| `show` | optional: `"dot"` only puts a dot on the instance: no notification, no popup |

At most 16 watches. Anything else is refused (`INVALID_MANIFEST`): these fields can't change once released.
Without the `notifications` permission the list is ignored.

- The person is asked once, right after the identity question ("Let "<title>" notify you?"), and can change it
  on the Configuration page (block the app, mute one conversation, hide the text).
- What notifies: records **created** after the yes, by someone else, by what this device received (a message
  written offline and received late still notifies). Not: the person's own records, an edit, the history of a
  conversation just joined, a deleted, hidden or banned author's record.
- Text is plain, cut to 200 characters; the app's name is its `site.json` title.
- A click opens your app on that instance (`?instance=<key>`), with `open`'s `#...` after it.

```js
hyper.notifications.viewing(instanceKey)   // what your page shows now (or null): not notified, counted as read
```

Call it when you show one of your instances, and with `null` when you show none. Hyperscape believes it only
for your own app's instances, and only while your tab is current and the window focused.

Your page can read its own app's counts and add follows, for your app's instances only (never the person's
notifications themselves or their settings):

```js
await hyper.notifications.unread()      // { [instance]: { count, dot } } for every instance of your app
const stop = hyper.notifications.on((counts) => {})   // the same, each time it changes
const { id } = await hyper.notifications.follow({ place, type: 'thread', where: { board }, says: 'new thread', open: '#/r/{id}' })
await hyper.notifications.follows()     // [{ id, place, type, where?, by?, says | text, open?, popup }]
await hyper.notifications.unfollow(id)
```

- `count`: the unread notifications there (watches without `show`); `dot`: something new since the person last
  viewed it (a `"dot"` watch or a follow matched). Dots are kept per device.
- A follow is a watch added at runtime for one instance (`place`): the same fields as a `site.json` watch (no
  `me`, no `show`); `type` one type or a list; `where: { field: value }` (at most 4, equal values); `by: <member
  key>`; `popup` (default `false`). It gives a list entry and a dot, never a number. At most 100 per app across
  the person's devices; leaving the instance drops its follows. It works only while the person allows your app's
  notifications.
- These need the `notifications` permission (else `NOT_ALLOWED`).

## Contacts

A site that lists `"contacts"` in `permissions` may read and change the contacts once the person allowed it ("Let
X see and manage your contacts?"):

`hyper.contacts.me()`, `setMe({ name, findable })`, `list()`
(`[{ identity, name, state: 'friend' | 'incoming' | 'outgoing', chat, at }]`), `request(identity, name)`,
`accept`, `decline`, `remove`, `rename(identity, name)`, `link()` (a one-use contact link), `add(link)`, `on(fn)`
(the list may have changed). Files spaces' invitations ([chat.md](chat.md#files-space-invitations)):
`chats()` → `[{ key, name, identity | null }]` (friends' direct conversations and Chat groups), `inviteToSpace(chat, code)`
→ `true` (your own files-space invite, as a card in that conversation), `joinSpaceInvite(chat, message)` →
`{ key, name }` (joins from an invitation's message; the code never reaches the page). The Files app lists
`"contacts"` for the first.

Without the permission: `NOT_ALLOWED`. Only Hyperscape's own Contacts and Chat ask for it: a site that asks is
asking for the person's whole social graph. Design: `specs/013-contacts-chat/`; the apps: [chat.md](chat.md).

## Files

A site that lists `"files"` in `permissions` (the Files app; with `"space"` too, since only a site with `space` is dynamic and gets the API) may work on the person's files spaces once allowed ("Let X
see and change the files of your spaces?"); without it, `NOT_ALLOWED`. It has the shape of the Files app's adapter
(`sites/files/lib/api.js`; `sites/hyper.d.ts` has the types), so the app runs on this or on its mock. Only plain files
spaces and the IDE's projects are reachable: sites, apps' instances, circles and conversations are `NOT_FOUND`. A page
never names a path (below). Design: `specs/038-files-api/spec.md`.

- **Spaces**: `spaces()`, `create(name)`, `join(code)`, `leave(space)`. A `folder` is an entry's id, or the space's key
  for the top.
- **Entries**: `list(space, folder, { after, limit })` → `{ items, complete }` (100 a page, 500 at most), `get`,
  `mkdir(space, parent, name)`, `rename`, `move`, `remove`, `bin`, `restore`, `emptyBin`, `trash()`, `emptyTrash()`. An
  entry: `{ id, kind, name, parent, size, hash, mtime, by, holders, seeders }`; a holder's `path` is set only for this
  device.
- **Bytes**: `open(space, id)` fetches into SwarmFS's cache and the system opens the file (`{ path, opened }`; an executable
  type is only shown in its folder, `opened: false`), `reveal(space, id)`, `cancel(id)` (the entry being fetched), and
  `progress` events. `download(space, ids)` shows the folder dialog and copies there what `ids` name (a folder: its
  files, same structure; a taken name gets ` 2`) → `{ path, count }`; `cancel` of any of the ids stops it. Unlike `open`,
  the copy stays where the person chose, not in the cache. `addFiles(space, folder)` and `addFolder(space, folder)` show Hyperscape's dialogs;
  `drop(space, folder, files)` takes dropped `File` objects (anything else throws). What is added is **copied** into
  the engine's folder first: the original is never touched or linked. A folder becomes entries. A name that is taken
  gets ` 2`, ` 3`.
- **Reach**: `swarm(space)`, `recent(limit)`, `storage()` → `{ free, total, held }`.
- **People**: `members(space, folder?)`, `invite(space, { role: 'editor' | 'reader', uses, expires })` → code,
  `revokeInvite`, `setRole`, `removeMember`. Roles are per space. With a `folder`, `members` also gives each person
  `write: { allowed, from: 'role' | 'minRole' | 'override', folder }`: whether they write there, and where that comes from.
- **Folder rules, history, restore** (SwarmFS 012; thin over the drive, the types are `FilesRule`, `FilesChange` and
  `FilesRevert` in `sites/hyper.d.ts`): `folderRule(space, folder)` → `{ rule, effective }` (`effective.folder`: where the
  nearest rule is set; the space's key is the top), `setFolderRule(space, folder, rule)` (owner and admins; `{}` removes it),
  `canWrite(space, folder)`, `history(space, id, { author, limit, after })` → `{ items, next }` (newest first; a folder:
  everything under it), `restore(space, id, version, { folder })` (without a version: out of the bin; with one: that
  content written back as a new edit, `cancel(id)` stops the fetch of its bytes, `CONTENT_UNAVAILABLE` when no online
  device has them), `revertFolder(space, folder, asOf)` (owner and admins; a job: `progress` events with
  `phase: 'revert'` and an `id` for `cancel`, then the report), `keepVersions(space)` / `setKeepVersions(space, days)`.
  A write a rule forbids is `NOT_ALLOWED` and the error has `folder`, the id of the folder the rule is set on (an id, never
  a path). The `files` permission covers all of it; who may call what is the drive's to decide.
- **Linked folders**: `links()`, `link(space, folder)` (the person picks the folder; `CANCELLED` if not), `unlink(path)`,
  `confirm(path)`, `ignore(path)`, `setIgnore(path, text)`: a path here is one `links()` gave, nothing else is accepted.
- **Settings**: `settings()` / `setSettings({ deviceName, minFree, showHoldings })`, `devices()`: this device's own.
- **Seed** (what this device holds for others, [engine.md](engine.md#files)): `seed.status({ files })`,
  `seed.setMode(space, 'browse' | 'rare' | 'mirror')`, `seed.setCap(space | null, bytes | null)`,
  `seed.setPriority(space, id, level)`, `seed.pin`, `seed.unpin`.
- **Events**: `on('change' | 'sync' | 'progress' | 'members' | 'spaces' | 'seed', fn)` → stop.

## Projects

A site that lists `"projects"` in `permissions` (an editor, such as the IDE) may work on the person's projects
once allowed ("Let X edit and publish your projects?"); without it, `NOT_ALLOWED`. A **project** is a folder on
disk (`Documents/Hyperscape/<name>`, editable with any tool) synced between the person's devices and
co-authors while online. Saving never publishes.

**The list**

- `hyper.projects.list()` → `[{ key, name, folder, site, role }]`: `site` is its published site's key or null;
  `role` is `owner` or `editor` (a co-author).
- `create(name)`, `openFolder()` (Hyperscape asks the person to pick a folder, such as a cloned repo; the page
  never names a path; `CANCELLED` if they don't), `openCopy(siteKey)` (a site's published files as a new project,
  no posts or messages; publishing it makes a new site), `join(link)` (a co-author's invite) → the project.
- `leave(key, { deleteFiles })`: off the person's list on every device. The folder is kept unless `deleteFiles`
  (what the project syncs is deleted; `.git` stays).
- `hyper.projects.on(fn)` → stop: `fn({ project })` when a project's files changed here (a save, a co-author's
  edit, another device's).

**Files**, by paths inside the project (`css/site.css`):

- `files(key)` → `[{ path, size, mtime }]`; `files(key, { folders: true })` also lists folders
  (`{ path, folder: true }`, empty ones included).
- `read(key, path)` → `Uint8Array`; `write(key, path, textOrBytes)` (folders made as needed; 32 MB a write);
  `rename(key, from, to)`; `remove(key, path)` (a folder with what the project syncs in it; links in it are
  unlinked, never followed); `mkdir(key, path)` (`EXISTS` if something is there).
- Refused paths: `..`, absolute paths, Windows short names such as `GIT~1`, anything leading out through a link
  (`INVALID_PATH`, `NOT_ALLOWED`).
- Only what the project syncs is reachable: `.git`, `node_modules` (any case, any depth) and what
  `.swarmfsignore` lists are `NOT_ALLOWED` for every call, because git runs `.git/hooks` outside the sandbox.
  `.hyperscape.json` is read-only (only Hyperscape writes it). `.swarmfsignore` always keeps `.git/` and
  `node_modules/`; each device keeps its own git.
- Two devices or people saving one file at once: both versions are kept, the other as
  `name (<who>'s copy).ext`.

**Building, previewing, publishing**

- `build(key, { 'x.html': html })` replaces the project's built pages, kept outside the project. Paths are
  `.html` inside the site; 64 MB in all. Preview and Publish use them wherever the project has no file of that
  name: the person's own file wins.
- `preview(key)` → `{ key }`: a draft site of the project's current files, on this device only. Hyperscape
  shows it beside the page, in the same tab; calling it again (after a save) reloads it; `closePreview()` hides
  it. A dynamic app's draft gets its own throwaway space with no identity question: nothing reaches the real
  site or its data. `resetPreview(key)` → `{ key }`: a new, empty space.
- `publish(key)` → `{ site, created, version }`: the project's files (not `.swarmfsignore`, not
  `.hyperscape.json`) become the site's pages at once, as one version. The site is made on the first Publish
  (its key goes in the project's `.hyperscape.json`). A broken `site.json` (not JSON, an entry or icon that
  isn't there) is refused before anything is published (`INVALID_MANIFEST`, `NO_MANIFEST`).
- `versions(key)` → `[{ version, at }]`, newest first; `rollBack(key, version)` publishes that version again as a
  new version (the project's files stay as they are). Versions are kept per device: each device lists and rolls
  back to the versions it published.
- `status(key)` → `{ devices, coauthors, git }`: the devices and co-authors online now, and
  `{ branch, changed: [{ path, state: 'modified' | 'new' | 'deleted' }] }` read from `.git` without running git
  (null without one).

**Co-authors** edit the files and publish the site; they are its admins while they are in the project.

- `invite(key)` → `{ link }` (one use; the owner only); `inviteContact(key, identity)` (the link sent in the
  chat with that friend); `members(key)` → `[{ identity, name, role, you, removed, banned, online }]`;
  `removeMember(key, identity)` (the owner: they can no longer publish nor read new edits).
- A co-author's files reach your folder like your own (`package.json` scripts, editor settings): invite only
  people whose code you would run.

Limits: no read-only viewers yet (hypergraph H6). Co-authors of an invite-only site can't reach it by its key,
so can't publish it.
