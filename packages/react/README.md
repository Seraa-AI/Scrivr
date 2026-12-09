# @scrivr/react

React bindings for the Scrivr canvas document editor.

## Installation

```bash
pnpm add @scrivr/core @scrivr/react
```

## Quick Start

```tsx
import { useScrivrEditor, Scrivr, StarterKit } from '@scrivr/react';

export function MyEditor() {
  const editor = useScrivrEditor({
    extensions: [StarterKit],
    onUpdate: ({ editor }) => {
      console.log('doc changed', editor.getJSON());
    },
  });

  return <Scrivr editor={editor} style={{ height: '100vh' }} />;
}
```

## API

### `useScrivrEditor(options, deps?)`

Creates and manages an `Editor` instance. Returns `Editor | null` (null on first render / during SSR).

```ts
const editor = useScrivrEditor({
  extensions: [StarterKit],         // default: [StarterKit]
  pageConfig: { pageWidth: 816 },   // page dimensions and margins
  onUpdate: ({ editor }) => {},     // called on every doc/selection change
  onSelectionUpdate: ({ editor }) => {},
  onFocus: ({ editor }) => {},
  onBlur: ({ editor }) => {},
  onCreate: ({ editor }) => {},
  onDestroy: () => {},
});
```

Pass an optional `deps` array as the second argument to re-create the editor when values change.

### `<Scrivr />`

Mounts the Scrivr rendering engine onto a container `<div>`. Supports both paged and pageless modes — the engine checks `editor.isPageless` automatically.

```tsx
<Scrivr
  editor={editor}
  gap={24}                  // px between pages (default: 24)
  overscan={1}              // extra tiles to keep above/below viewport
  showMarginGuides={false}  // draw margin guide lines (dev aid)
  pageStyle={{ boxShadow: 'none' }}
  className="my-editor"
  style={{ height: '100vh' }}
/>
```

### `useEditorState(options)`

Subscribe to editor state without importing ProseMirror directly. Re-renders only when the selector result changes.

```ts
const { bold, italic } = useEditorState({
  editor,
  selector: ({ editor }) => ({
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
  }),
});
```

## Menu components

The package ships unstyled, headless menu components you can wire up to your own UI:

| Component | Description |
|-----------|-------------|
| `BubbleMenu` | Floating toolbar shown on text selection |
| `FloatingMenu` | Floating toolbar shown on empty lines |
| `SlashMenu` | `/` command palette |
| `LinkPopover` | Popover for inserting/editing links |
| `ImageMenu` | Popover for image float and resize settings |
| `AiSuggestionPopover` | Popover for accepting/rejecting AI suggestions (`@scrivr/react/ai`) |
| `AiSuggestionCardsPanel` | Card list for reviewing AI diff suggestions (`@scrivr/react/ai`) |
| `TrackChangesPopover` | Popover for accepting/rejecting tracked changes (`@scrivr/react/track-changes`) |
| `TrackChangesPanel` | Sidebar panel listing all tracked changes (`@scrivr/react/track-changes`) |

## Theming

Import `@scrivr/react/styles.css` for the components' default look. The components read the colours and stacking orders below as `--scrivr-react-*` variables, from the stylesheet or their own inline styles, so a host themes them by setting the variables on an ancestor, such as `:root` or a `.dark` class. Shadows keep their own fixed colours.

A dark theme sets every colour variable in the table except the two notice ones, which tint the surface and border and so follow them. A colour left at its light default puts light text on a light fill, such as a hovered menu row. The notice's tint needs `color-mix` (Chrome 111, Firefox 113, Safari 16.2); an older browser shows it without the amber, in the host's text colour on the panel behind it.

| Variable | Default | Used for |
|---|---|---|
| `--scrivr-react-surface` | `#ffffff` | Menu, popover and panel backgrounds |
| `--scrivr-react-surface-translucent` | `rgba(255, 255, 255, 0.95)` | The header and footer ribbon |
| `--scrivr-react-surface-2` | `#f9fafb` | Menu item icons |
| `--scrivr-react-surface-hover` | `#f3f4f6` | Hovered and active menu items |
| `--scrivr-react-border` | `#e2e8f0` | Borders and dividers |
| `--scrivr-react-text` | `#111827` | Text |
| `--scrivr-react-text-muted` | `#4b5563` | Secondary text |
| `--scrivr-react-text-faint` | `#9ca3af` | Descriptions and empty states |
| `--scrivr-react-accent` | `#6366f1` | The selected menu item, and the active AI card's border |
| `--scrivr-react-accent-fg` | `#ffffff` | Text on the selected menu item |
| `--scrivr-react-danger` | `#dc2626` | Destructive menu items |
| `--scrivr-react-notice-surface` | A 10% amber tint of `--scrivr-react-surface` | Background of the notice that explains a refused review |
| `--scrivr-react-notice-border` | A 45% amber tint of `--scrivr-react-border` | Border of that notice |
| `--scrivr-react-floating-z` | `50` | Bubble and floating menus |
| `--scrivr-react-dropdown-z` | `50` | The header and footer dropdown |
| `--scrivr-react-popover-z` | `60` | Popovers, and the image and table menus |
| `--scrivr-react-menu-z` | `200` | The slash menu |
| `--scrivr-react-ribbon-z` | `10` | The header and footer ribbon |

## Re-exports from `@scrivr/core`

For convenience the following are re-exported so you don't need to import `@scrivr/core` directly in most cases:

```ts
import {
  StarterKit, Pagination, defaultPageConfig,
  DEFAULT_FONT_FAMILY, FontFamily, Link,
} from '@scrivr/react';
```

Track changes and AI components have their own entries, so an editor-only app installs neither `@scrivr/plugins` nor `@scrivr/ai`:

```ts
import { TrackChangesPanel, TrackChangesPopover } from '@scrivr/react/track-changes'; // needs @scrivr/plugins
import { HeaderFooterRibbon } from '@scrivr/react/header-footer'; // needs @scrivr/plugins
import { AiSuggestionCardsPanel, AiSuggestionPopover } from '@scrivr/react/ai'; // needs @scrivr/ai
```

Collaboration is imported from its own entry, so an app without it never loads Yjs:

```ts
import { Collaboration, CollaborationCursor } from '@scrivr/plugins/collaboration';
```

## License

Apache-2.0
