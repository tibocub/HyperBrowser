# Feature Specification: 044 — Forum access modes and anti-abuse settings

**Status**: Draft, to review · **Needs**: forum app (`sites/forum`, invites, roles, moderation: built), hypergraph roles

The forum app is already public (its code loads for anyone) and each forum can be public or invite-only. This spec
gives each forum an explicit **access mode** and lets its admins tune the anti-abuse rules.

## Settled (do not reopen)

- Three modes, chosen by the owner in the forum's settings: **Private** (join only with an invite; the default for
  a new forum), **Public to read, apply to write** (anyone reads; to post a person applies, admins or moderators
  approve), **Public** (anyone reads and posts).
- Applying: one pending application per person, a short message, approved or refused by admins and moderators; a
  refused person may apply again after a delay set by the forum.
- Anti-abuse is **configurable by each forum's admins**, never hardcoded. The defaults for a forum made public
  are: a new person may post 10 times per hour, links in a first post wait for a moderator when the forum asks, and
  admins can hide, ban and set slow mode per board. Private forums default to no limits.
- No directory in the forum app. Discovery is a separate app (a sites/apps/forums board where people share and vote
  on forums, apps and creations), later a search engine: both out of this spec.

## Requirements

- **FR-001** Forum settings (owner and admins): access mode, and for the two public modes the anti-abuse settings
  (posting rate for new people and its window, how long someone counts as new, hold links from new people, slow mode
  per board, re-apply delay). Stored in the forum's data, readable by everyone, writable by admins.
- **FR-002** Changing the mode takes effect for everyone at once; going from public to private keeps members and
  removes the join without invite; nothing is deleted.
- **FR-003** Application flow in the Members page: a queue for admins and moderators (message, when, approve or
  refuse with an optional reason), and for the applicant a clear state (not applied, pending, refused until …,
  accepted). Approval gives the member role.
- **FR-004** Limits are enforced where writes are checked (the forum's record rules or the drive), not only in the
  page; a refused post shows a plain message with when it can be retried.
- **FR-005** A fully public forum gets one-click moderation: hide a post, ban a person (the ban is a role), report
  button for everyone, a moderation log (exists).
- **FR-006** The start page says each forum's mode; joining a public forum by link needs no invite.
- **FR-007** Wording plain; follows the theme; works on a phone width.

## Tests and docs

Unit: rate and "new person" rules, the application states. Real-app selftest: private refuses a post from a
stranger, apply to write then approve, public accepts, the limit refuses the 11th post. Docs: `docs/forum.md`,
`sites/home/forum.hmd`.

## Open for review (recommended answers in brackets)

1. Enforcement location [hypergraph decision rules if they can express a rate; otherwise forum-app checks plus
   moderator tooling: the worker decides after reading hypergraph and reports].
2. Application proof of work or captcha [none in v1; the rate limit and approval are the defence].
3. The official forum's mode [Public to read, apply to write].

## Notes (decisions, after building)

1. **Enforcement location: forum-app checks plus moderator tooling.** Read in hypergraph: a public space lets anyone
   in with no decision and counts them as `member`; its write limit is one `{ records, periodMs }` per space for every
   device (not "new people", not per board) and no site API reaches it; `rules` are code given to the engine at open,
   not declared by a site; folder rules would need every approved person listed in one decision. So the forum
   declares nothing hypergraph could check for "10 an hour for new people". What hypergraph does enforce: who writes
   the settings (`put` `decide`), who writes verdicts and releases (`moderate`), bans. The rest is `lib/access.js`,
   pure, run by every page on the same records (the way a hypergraph rule is), plus a check before writing. A modified
   page can still write past a limit; no page shows it; moderators ban. If hypergraph later lets a site declare rules
   that see a record's author history, move `judge` there.
   **Hypergraph lacks** (for the owner to decide): a public space that can close or whose joiners start as `guest`;
   a write limit per role or per board; site-declared rules.
2. **Application proof of work or captcha: none**, as recommended.
3. **The official forum's mode: Public to read, apply to write**, once the forum is made public. It is invite-only
   while testing and `forum:publish` still makes it that way; making it public is for good, so it is the owner's
   call, then Members → mode "apply".
4. **FR-002 and hypergraph.** Public → private is impossible (hypergraph: for good). Offered: Private → Public or
   Apply (asks first), Apply ⇄ Public. The Private option is greyed in a public forum, with the reason.
5. **"Approval gives the member role."** A moderator cannot set a hypergraph role, so an approval is a `verdict`
   record, which the forum treats as the right to write; hypergraph's own role is untouched. Switching to Apply
   approves everyone already in.
6. **New** means: less than "new for" days since the person's first post the page holds. Rate counts only posts that
   were accepted; a held or refused post does not count. Slow mode applies to everyone but moderators, to threads and
   replies of the board.
7. Settings default when the forum has no record: public forum, 10 per 60 minutes, new for 7 days, links not held,
   24 hours; private: no limit. Links are held only when the forum asks.
8. **Not done**: a "Ban" button on a post (Members has Ban; Moderation has Hide); unread marks (`since()`) still count
   posts a page does not show; the start page's mode of a forum you have not opened is read from its `access` record
   (a forum that never set one shows its default).
9. **Selftest limit**: the app window has one identity, so the selftest checks the screens (a public forum's link and
   locked Private option, switching to Apply, the queue, phone sizes, the start page's mode). Stranger refused, apply,
   approve and the 11th post run on two real engines in `test/forum-access.test.js`.
