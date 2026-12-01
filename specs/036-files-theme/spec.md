# Feature Specification: 036 — Shared component styles for apps

**Status**: Draft · **Needs**: 026 (`hb-app`, scrollbars) · **Blocks**: 037

The Files app (037) needs chips, menus, dialogs, list rows, a three-panel shell and phone layouts. Those belong in
the shared theme so Forum, Chat and IDE can adopt them, not in one app's CSS.

## Requirements

- **FR-001** `shell/ui/theme.css` gains opt-in component defaults under `body.hb-app`, in the 1-bit look (1px ink
  borders, hard-offset shadows, no radius, whole pixels, tokens only):
  - toggle chips (single and multi select), segmented control, tabs;
  - menu and context menu (keyboard: arrows, Escape, Menu key, Shift+F10), popover, dialog, bottom sheet;
  - list row (hover, selected, focus ring), progress bar, avatar (square initials), badge, switch, empty state;
  - a panel layout: sidebar, content, side panel, with three breakpoints (wide ≥ 1100px, medium, narrow < 700px:
    sidebar to a drawer, side panel to a slide-over, bottom nav). Touch targets ≥ 40px on narrow.
- **FR-002** Check how an app with its own CSS receives the theme today (the IDE uses `hb-app`); keep that
  mechanism. Nothing changes for pages that don't use the new classes: Forum, Chat, IDE and the home site render
  the same (checked by screenshot at 3 widths, light and dark).
- **FR-003** Dark mode through the existing tokens only; no filters.
- **FR-004** Docs (`docs/site-api.md` "The look": the class list), a framecheck/selftest that resizes a sample page
  using each component at the 3 breakpoints with no page scrollbar, and its perf cost (`npm run perf:ide` still
  passes). One commit, before 037.
