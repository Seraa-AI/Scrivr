---
"@scrivr/plugins": patch
"@scrivr/react": patch
---

Moving the old place a pending move left behind is refused while suggesting, like any edit that can't be recorded. That struck block only marks where the moved content came from, so moving it made a third copy, and rejecting the changes then failed with `invalid-result`. It is refused however one gesture moves that struck block; an item inside a struck list is not checked yet (#354). Restyling it where it stands, such as aligning or indenting it, is not a move and still applies. The gesture now never lands: the host is told through `onRefused` with the new reason `moved-move-shadow`, `suggestionBlocked` returns it before dispatch, and `describeSuggestionRefusal` from `@scrivr/react/track-changes` has words for it. A block proposed for deletion can still be moved, and the moved content can still be moved again from its new place.

**Breaking:** `TrackingRefusal` has a new reason, `moved-move-shadow`. A host that maps every reason exhaustively, as `describeSuggestionRefusal` does, needs a case for it.
