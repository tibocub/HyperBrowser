# The forum app and the official forum

`sites/forum` is Hyperscape's forum **app**, a dynamic site on the site API ([site-api.md](site-api.md)).
Anyone makes forums with it: each forum is an **instance**, a space of its own owned by whoever made it; the
app's author has no say in it. The **official forum** is the "Hyperscape" instance: public to read, apply to
write (`--access apply`, see below). What members see and do: `sites/home/forum.hmd`. Design: `specs/006-forum/` (the forum) and
`specs/009-federated-apps/` (instances).

## Publishing it

```bash
npm run forum:publish -- --invite admin
```

This publishes the app (public: its code loads for everyone), makes the "Hyperscape" forum the first time (the
same one after), names it the app's official forum, and prints the app's key, the forum's key (`instance:`) and
a one-use admin invite to the forum. It stays online: it owns the app and the forum, so keep its engine folder
(`~/.hyperscape` by default, `--dir` to choose). Paste the invite into your Hyperscape's address bar: the app
opens on the forum with you as an admin, and you make the boards and the next invites from its Members page.

`--access apply|public` (the script and `npm run apps:publish` give `apply`) makes the forum public, for good, and
writes its first access settings (the defaults of `sites/forum/lib/access.js`), when it is still private; on a
forum already public it does nothing, so the owner's later changes stay. Anyone then joins by the forum's link,
reads, and posts once an admin approves their application.

Publishing again (same folder, same engine folder) sends the edited pages to **every** forum made with the app,
and adds new record types (each forum gets them when its owner or an admin opens it).

The preset forum icon (`shell/preset.json`) holds the official forum's key, not the app's: opening a forum's key
or link opens the app on it.

## How it works

- `?instance=<forum key>` says which forum the page shows. Without it, the start page: your forums, the official
  one (the app's `official` record, written by `publish --instance`), make a forum, join one by link.
- One page (`index.html`, `app.js`) with hash routes (`#/b/<board>`, `#/t/<thread>`, `#/mentions`, `#/you`,
  `#/members`, `#/mod`, `#/new/<board>`, `#/board/<id>`), redrawn from live views of each record type.
- `lib/forum.js`: every write (boards, threads, replies with their mentions, votes, names, icons, moderation,
  invites, applications and verdicts, access settings, the person's read state).
- `lib/access.js`: the access modes' rules: settings, application states, which posts a forum shows (pure).
- `lib/view.js`: sorting, the reply tree, folding, unread, scores (pure).
- `lib/text.js`: the post text subset, escape-first, and mentions (`@` plus the member's key in the stored text).
- `lib/icon.js`: 16×16 1-bit icons (32 bytes), made from a key or drawn.
- Record types in `site.json`: `board`, `thread`, `comment`, `vote`, `mention`, `avatar`, `access`, `application`, `verdict`, `release` (names use SwarmFS's
  `profile`); see `specs/006-forum/data-model.md`. Only additions between versions.
- Moderation and roles are hypergraph's (`moderateAction`, `report`, `reports`, `setRole`).
- Long words (an `hg:` link) wrap anywhere in posts, titles and names (`overflow-wrap: anywhere`); code blocks
  keep their own horizontal scroll.

### The forums column

The left column lists your forums (this app's instances), each with a number (unread mentions and replies) or a
dot (new posts since you last opened it), from `hyper.notifications.unread()` and `.on()`. It collapses
(remembered in the app's `mine` as `panel`; collapsed by default under 700 px). "+ Join or make" opens the start
page's two forms. Each forum's "…" menu has Leave (confirmed; the owner is warned that without an admin nobody can
make boards or moderators any more). Switching forums is a page load (0.1 to 0.35 s with 500 threads), so the
forum left behind is released and closes later. Below: the open forum's boards, with dots.

### Who may join and post (access modes)

Each forum has a **mode**, chosen by its owner (admins change it) in Members, "Who can join and post", and kept in
the forum as an `access` record (the newest counts; `put` is for who may `decide`, so hypergraph refuses anyone else's):

- **Private**: only people with an invite (the space is not public). No limits. The default of a new forum.
- **Public to read, apply to write** (`apply`): the space is public, anyone joins with its link and reads. To post,
  a person applies (Members: one pending application, a short message). Admins and moderators approve or refuse
  with an optional reason; a refused person applies again after the forum's delay (24 hours by default).
- **Public**: anyone reads and posts.

The settings for the two public modes (all admin-set, none hardcoded; defaults when the forum has no record: 10 posts
per 60 minutes for someone new, new for 7 days, links not held, 24 hours): posts a new person may make in a window
(0: no limit), how long someone counts as new (from their first post), hold links from new people, the re-apply
delay. Slow mode is a board's `slow` field (seconds between one person's posts there), edited with the board.
Moderators and admins are never limited.

**Where it is enforced.** Hypergraph's public space is one decision-free door for everyone, its write limit is one
number per space (not "new people", not per board) and its `rules` are code the app opens the engine with, not
something a site declares; so a site can't have hypergraph refuse a newcomer's 11th post. The forum app enforces it
itself, the way hypergraph's rules work: `lib/access.js` (pure) reads the forum's own records (settings, applications,
verdicts, releases, posts) and every page reaches the same verdict, which records to show. What a hypergraph rule
does cover: who may write the settings (`decide`), who may approve, refuse or let a post through (`moderate`;
`verdict` and `release` records), and bans. Two limits, said plainly:

- A modified page can still write a post past the limit; nobody's forum app shows it. A moderator bans such a person.
- Before writing, the page checks the same rules (`forum(hyper, gate)` in `lib/forum.js` takes the page's view of the
  forum) and refuses with a plain message and the time to retry (`LIMITED`).

Other facts: a public space can't be made private again (hypergraph), so a public forum can go from Public to Apply
and back but not to Private; making a private forum public asks first and is for good (`hyper.makePublic()`).
Changing to Apply writes an approval for everyone already in. A moderator can't give hypergraph roles, so an
approval is the forum's own record (`verdict`), and the member role in hypergraph is not changed. A new
person's post with a link, when the forum holds those, is shown only to its author and the moderators (Moderation,
"Waiting for a look": Let through or Hide). Counting uses the records a page holds (the newest 500 threads and
2000 replies), so on a very busy forum a person whose first post is older than that counts as new for a while.

A public forum's link (`hyper.info().link`) is shown in Members; pasting it in the address bar or the forum app's
"Join" opens the forum with no invite. The start page says each forum's mode; "Make a forum" has the three modes.

### On a phone

At 760 px and under the forum shows one pane at a time, chosen by the route: `#/forums` (the forums column, whole
width, never collapsed), `#/boards` (the boards), anything else (the desk: threads, a thread, a form). Each deeper
pane has a Back link (thread to its board, board to the boards, boards to the forums); the routes are ordinary hash
entries, so the shell's Back steps the same way. The page scrolls as a whole (no `100vh` boxes), and taps are 44 px
high on narrow widths and coarse pointers. `shell/selftest/forum.js` checks 360x740, 412x915 and 740x360. The
breakpoint is in `style.css` and as `NARROW` in `app.js`.

### Unread

Unread is counted by message numbers, never by dates. The page calls `hyper.since()` on its forum from a cursor
kept in the forum's `mine` (`cursor`). The threads of the records found (others' threads and replies) join
`unread` (`{ [thread]: [ids of its new replies] }`, at most 300 reply ids in all, pruned to the threads shown).
Opening a thread removes it; its new replies stay marked while it is shown. A board has a dot when one of its
threads is unread. The cursor, `unread`, the sort and the mentions seen are the person's settings, on their
devices, each forum's apart.

Limit: a cursor is about 60 bytes per writing member and a `mine` value at most 64 KB, so a forum with more than
about 1,000 writing members needs this split, or kept by the engine.

The first open of a forum removes old `read/<thread>` stamps from an earlier read-state format and starts from
"now": what was there reads as read.

## Notifications

The forum's `site.json` watches `mention` records naming the person ("mentioned you"); a click opens
`#/r/<record>`, which opens that thread, or a comment's thread at its top. A reply also writes a `mention` for
the author of what it answers (not for oneself), so replies notify like mentions. Each forum calls
`hyper.notifications.viewing(<forum>)` while shown. Forums are checked in turns with the other non-chat places,
so a mention may arrive a few minutes late.

Two `"show": "dot"` watches (`thread`, `comment`) give the forums column its dots. Follows: "Follow" on a board's
header (its new threads) and next to each member in Members (their threads and replies); "You follow" on the You
page lists them, with a Popup switch and Unfollow. A follow gives a dot and a list entry, a popup only if switched
on; its entry opens the post (`#/r/{id}`).

## Copies, Change key, Secure, Trim

Each forum's **…** in the forums column says "Kept by N of 5 copies, M online" (`hyper.instance(k).copies()`,
read when the menu opens) once the person's circles keep it, with "Few copies online: people may not get this
while you're offline" under 2 online.

For a forum's owner and admins:

- **Change key** (`rotateKey()`), on a private forum.
- **Secure this place…**, on a private forum: new keys now, and a new address members follow by themselves; a
  checkbox "Also delete history before now", off by default, with its warning. A short line says "Securing…",
  then "Secured." (plus "Keep Hyperscape open until another admin's device has joined." while that is so).
  Errors are in plain words ("Already renewed by Ann."). After a ban, a dismissable notice suggests Secure once.
  A page or bookmark on the old address opens the forum at its new one; someone left out sees "You no longer
  have access to this forum".
- **Trim history…**, on any forum: keep the last N days, weeks, months or years, with a warning that copies
  others already took can't be recalled.

The forum app makes public and invite-only forums, not private (encrypted) ones, and its boards are records
inside a forum, not spaces. So Change key and Secure show only on private forums made elsewhere, and boards have
no copies line of their own.

## Tests

`test/forum.test.js` runs `lib/` on a forum made with the app, through the site API of engines on a local DHT
(`siteApi(e, app).instance(forum)` in `test/helpers.js` stands for the page's `window.hyper.instance(...)`):
invite-only, boards, threads, the tree, votes, edit and delete, moderation, sorting, unread across a restart,
mentions, names and icons, and the text subset. On Node and Bare. `test/forum-access.test.js`: the access rules
(pure) and, on two engines, a public forum joined by its link (apply, approve, refuse, the 11th post).

## Limits

- Live views hold the newest 500 threads, 2000 replies and 5000 votes (reply counts and scores of older threads
  come out short past that); a thread page holds 1000 replies.
- No private sub-forums, no moving threads, no images uploaded with a post.
