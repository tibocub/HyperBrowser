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
