---
"@scrivr/plugins": patch
---

The review planners are named for what they take, and the engine's verdicts can no longer be forged. `planReview` takes an editor and is unchanged. `planReviewOfState` takes an `EditorState`, and `planReviewOfChangeSet` takes a `ChangeSet` and is the narrower check: it doesn't ask about permission or the formatting suggestions a decision displaces. `lastReview` and `lastTracking` in plugin state now come only from the engine: it hands them over on the transaction it appends, where no host can write them, so a host setting a meta can no longer fake a review outcome or a tracking result. Reading them is unchanged.

**Breaking:**
- `planReviewIn` is renamed `planReviewOfState`, and `planChangeReview` is renamed `planReviewOfChangeSet`.
- `TrackChangesAction.reviewResult` and `TrackChangesAction.trackingResult` are removed, and so are their entries in `TrackChangesActionParams`, which `getAction` and `setAction` take. `hasAction` no longer counts them. Read `lastReview` and `lastTracking` from `trackChangesPluginKey.getState(state)` instead.
- The engine no longer sets the `track-changes-review-result` and `track-changes-tracking-result` metas at all. A host that read them with `tr.getMeta` gets no compile error, only `undefined`.
