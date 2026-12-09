# Dark Theme Refusal Notice RFC — the notice takes its colours from the host's surface, so it reads in any theme

Status: shipped. Proposed 2026-11-30; both phases are done, as *What shipped*
records. Fixes
#299, found in the #232 playground checks.

**Answer:** `ReviewRefusalNotice` keeps its own light background unless the host
sets `--scrivr-react-notice-surface`, but takes its text colour from the host's
`--scrivr-react-text`. A host with a dark theme sets the text light and the
background stays light, so the notice can't be read. The notice will instead
tint the host's own surface (`--scrivr-react-surface`) when no notice surface is
set, the way every other `@scrivr/react` component already takes its colours
from the host. The README gains a Theming section listing every variable the
package reads.

## Question

In the playground's dark theme, type inside Alice's suggested paragraph and
reject Alice's card (#299). The notice that explains the refusal, "This
contains demo-user's pending changes…", is light text on a pale yellow
background. The playground's track-changes inspector shows the same background
when a review is blocked, with the same light text.

## Current state

- **The notice's colours** (`packages/react/src/components/ReviewRefusalNotice.tsx:14-23`):
  - background `var(--scrivr-react-notice-surface, #fdf6e7)`;
  - border `var(--scrivr-react-notice-border, #e0c08a)`;
  - text `var(--scrivr-react-text, #111827)`.
- **What the playground sets** (`apps/docs/src/styles/app.css:85-94`): the
  `--scrivr-react-*` surface, border, text and accent colours, mapped to its
  app tokens, and not the two notice variables. In `.dark` those tokens turn dark, so the text becomes `#e7ebf2` and
  the background keeps `#fdf6e7`.
- **Measured contrast** (WCAG relative luminance): `#e7ebf2` on `#fdf6e7` is
  1.11:1 in the dark theme. WCAG AA asks for 4.5:1. The light theme, `#172033`
  on `#fdf6e7`, is 15.12:1.
- **The inspector** (`apps/docs/src/playground/TrackChangesInspector.tsx:92`)
  reads the same unset variable with the same `#fdf6e7` fallback, and inherits
  the page's light text.
- **Every other component** takes its background from a host variable
  (`--scrivr-react-surface*`, `-accent` behind `-accent-fg` text, or `-border`
  for a divider) and its text from `-text*`, `-accent-fg` or `-danger`, so a
  host that sets its surface and text gets matching pairs. The notice is the one
  component with a background of its own.
- **Nothing documents the variables.** Neither `packages/react/README.md` nor
  the docs site lists them.

## Decision

1. **Tint the host's surface.** When `--scrivr-react-notice-surface` is unset,
   the notice's background is `color-mix(in srgb, #f59e0b 10%,
   var(--scrivr-react-surface, #ffffff))`, an amber tint of whatever surface the
   host uses. The border mixes the same amber into `--scrivr-react-border`. A
   host that sets the notice variables keeps exactly what it set.

   Measured with the playground's tokens:

   | Theme | Text | Background | Contrast |
   |---|---|---|---|
   | Light | `#172033` | `#faf3e5` | 14.73:1 |
   | Dark | `#e7ebf2` | `#2d271e` | 12.36:1 |

   The light background moves from `#fdf6e7` to `#faf3e5`, which looks the same.
2. **The inspector uses the same fallback**, so it follows the theme too. It is
   playground code, so it copies the expression rather than importing it.
3. **Document the variables.** A Theming section in `packages/react/README.md`
   lists every `--scrivr-react-*` variable the package reads, with its default,
   and says which ones a dark theme needs.

## Tests

In `ReviewRefusalNotice.test.tsx`, which renders the shipped panel against a
real editor:

- "tints the host's surface when no notice surface is set": a blocked Reject
  all shows the notice, and its background reads `--scrivr-react-surface`. It
  fails on main, where the background is the fixed `#fdf6e7`.
- Guard: "guards against overriding a host's own notice colours": the notice's
  background and border still read `--scrivr-react-notice-surface` and
  `--scrivr-react-notice-border` first. It passes either way.

happy-dom does not compute `color-mix`, so the tests check which variables the
notice reads, not the colour it ends up. The contrast is checked in the
playground: dark theme, reject Alice's card, and read the computed colours of
the notice and the inspector.

## Non-goals

- **A dark default inside `@scrivr/react`.** The package follows the host's
  variables; it does not read `prefers-color-scheme`, because a host's theme is
  often a class, as in the playground.
- **Restyling the notice** beyond its colours.
- **The other components' fallbacks.** They already pair text and background
  from the host's variables.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Set the two notice variables in the playground's `app.css` only | Fixes the playground, not any other host with a dark theme |
| Document the variables and change nothing else | Every dark host still gets an unreadable notice until it finds them |
| Give the notice its own text variable with a dark fallback | A light host would then get dark-on-light by luck rather than by pairing, and text would stop following the host |
| A `prefers-color-scheme: dark` block in `styles.css` | Follows the system setting, not the host's theme |

## Questions a reviewer will ask

- **Can a browser read `color-mix` inside a `var()` fallback?** Yes, in
  Chrome 111, Firefox 113 and Safari 16.2 and later, released between December
  2022 and May 2023. In an older browser the value is invalid once the
  variables are substituted, so the background is
  transparent and the border takes the text colour, so the notice still reads in
  the host's text colour against the panel behind it, but loses its amber.
- **Does anything change for a host that already sets the notice variables?**
  No. They are read first, as now.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `dark-theme-refusal-notice-299-phase-1` | `main` | This RFC | `no-release` |
| 2 | `dark-theme-refusal-notice-299-phase-2` | phase-1 | The test and the guard, then the notice's fallback, the inspector, the README's Theming section and the changeset | `patch` (react) |

## Release

`@scrivr/react`: patch, in phase 2. The docs app is private and is not released.

## Files

| File | Change |
|---|---|
| `packages/react/src/components/ReviewRefusalNotice.tsx` | Background and border tint the host's surface and border |
| `packages/react/src/components/ReviewRefusalNotice.test.tsx` | The test and the guard |
| `apps/docs/src/playground/TrackChangesInspector.tsx` | The same fallback |
| `packages/react/README.md` | Theming section |
| `.changeset/dark-theme-refusal-notice.md` | Patch for `@scrivr/react` |

## What shipped

Both phases landed as planned (#334, #335).

- `ReviewRefusalNotice` tints the host's surface by 10% amber for its background
  and the host's border by 45% amber for its border. The notice variables are
  still read first.
- The border is written as `borderWidth`, `borderStyle` and `borderColor`:
  happy-dom drops a `border` shorthand that holds `color-mix`, so a test could
  not read the colour.
- **Tests** (`ReviewRefusalNotice.test.tsx`): the notice tints the host's surface
  and border with the amber mix, which fails on main. Guard: a host's own notice
  colours are read first.
- The playground inspector uses the same fallback, and the React README has a
  Theming section listing every `--scrivr-react-*` variable, including what an
  older browser shows.
