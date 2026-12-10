---
"@scrivr/react": patch
---

The notice that explains a refused review now reads in a dark theme. Its text followed the host's `--scrivr-react-text`, but its background stayed light unless `--scrivr-react-notice-surface` was set, so a dark host got light text on pale yellow. With no notice colours set, its background and border are now an amber tint of `--scrivr-react-surface` and `--scrivr-react-border`. A host that sets the notice variables keeps what it set. The README lists every CSS variable the components read.
