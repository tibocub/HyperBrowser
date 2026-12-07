# Feature Specification: 043 — QR codes and links: pairing and sharing without copy-paste

**Status**: Draft, to review · **Needs**: devices (`devices.add`, join code: built), invites and contacts (built); phone
side: the Android shell spec and the swarmwire-mobile app (scans and makes QR codes today)

Copy-pasting a key or a 100-letter code is the last resort. Anything one person hands to another, or one device to
another, is a **link**; a link can be shown as a QR code, a clickable link, or text to paste, all the same payload.

## Settled (do not reopen)

- One link format, one scheme: `hyperscape://<kind>/<payload>`. Kinds: `device` (add a device), `invite` (join a
  space), `contact` (add a person), `open` (a site, forum or file by key). swarmwire's own file links (`swarmwire send --qr`)
  stay valid and are carried as `open`.
- Desktop shows QR codes; the phone scans. The reverse (phone shows, desktop scans with a webcam) is for later.
- Pairing is one-time, expires after about 2 minutes for a QR (10 minutes for the typed code, as today), and is
  confirmed on the device that made it: it shows the other device's name and a short code to compare, and nothing is
  shared before the person says yes.
- A device does not receive every identity by default: the person **picks which identities** to bring, from a
  checklist, in one action (one scan, one confirmation, many identities).

## Requirements

- **FR-001** The link format and its parser/builder live in one module of the engine, with a test of every kind
  (round trip, a bad or truncated link, an expired one, a link of an unknown kind is refused with a plain message).
- **FR-002** **Add a device** (Your devices window): "Show QR" next to the code. The window shows the QR, a countdown
  and the checklist of identities (all unchecked except the current one); the choice is part of the link's
  one-time record, not of the link, so changing it does not change the QR.
- **FR-003** **Confirm**: when the other device connects, the first one shows its name, the short code, and the
  identities it will receive; Allow / Refuse. Refuse or time-out leaves nothing shared.
- **FR-004** Invites (spaces, forums, Files), contacts and "open" links get the same "Show QR" button next to
  "Copy link". The address bar and the Files/Forum "join by link" forms accept any link kind (paste, drop of an
  image holding a QR is not in scope).
- **FR-005** Mobile: the Android shell has a scan button (camera permission asked on first use) that opens any link
  kind; a link tapped from another app (intent) opens it too. Specified in the Android shell spec, built there.
- **FR-006** No personal data in a link beyond what is needed (no names, no paths); a link says nothing about the
  person who made it until it is used.
- **FR-007** Settings can turn the QR display off (a link is a secret while it lives).

## Tests and docs

Unit (link module), contract for the new engine calls over the real engine, selftest: show QR, a second engine joins
with the scanned payload, the checklist limits what arrives, refuse shares nothing. Docs: `docs/shell.md` (Devices),
`sites/home` (how to add your phone), a short `docs/links.md` with the format.

## Open for review (recommended answers in brackets)

1. QR library [`uqr`, like swarmwire-cli; no new dependency].
2. The identities already on both devices [skipped silently, listed as "already here"].
3. Several phones paired from one screen [one at a time].
