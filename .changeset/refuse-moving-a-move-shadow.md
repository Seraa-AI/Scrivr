---
"@scrivr/plugins": patch
"@scrivr/react": patch
---

Moving the old place a pending move left behind is refused while suggesting, as an edit that can't be recorded is. That struck block only marks where the moved content came from, so moving it made a third copy, and rejecting the changes then failed with `invalid-result`. It is refused however one gesture writes that block back somewhere else: with new placement, as a drag across pages does, or in the same step that removes it, as a drag out of a list does. Restyling it where it stands, such as aligning or indenting it, is not a move and still applies. The gesture now never lands: the host is told through `onRefused` with the new reason `moved-move-shadow`, `suggestionBlocked` returns it before dispatch, and `describeSuggestionRefusal` from `@scrivr/react/track-changes` has words for it. A block proposed for deletion can still be moved, and the moved content can still be moved again from its new place.

**Breaking:** `TrackingRefusal` has a new reason, `moved-move-shadow`. A host that maps every reason exhaustively, as `describeSuggestionRefusal` does, needs a case for it.
