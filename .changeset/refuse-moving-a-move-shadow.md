---
"@scrivr/plugins": patch
"@scrivr/react": patch
---

Moving the old place a pending move left behind is refused while suggesting, as an edit that can't be recorded is. That struck block only marks where the moved content came from, so moving it made a third copy, and rejecting the changes then failed with `invalid-result`. The gesture now never lands: the host is told through `onRefused` with the new reason `moved-move-shadow`, `suggestionBlocked` returns it before dispatch, and `describeSuggestionRefusal` from `@scrivr/react/track-changes` has words for it. A block proposed for deletion can still be moved, and the moved content can still be moved again from its new place.

A host that maps every `TrackingRefusal` reason exhaustively, as `describeSuggestionRefusal` does, needs a case for `moved-move-shadow`.
