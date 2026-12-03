---
"@scrivr/ai": patch
"@scrivr/core": patch
"@scrivr/plugins": patch
---

An AI suggestion can propose a block's styling: its heading level, alignment, indent or first-line indent. Pass `proposedAttrs` on a block to `computeAiSuggestion`. The suggestion block carries `attrsChange`, holding the values that would change and what they are now. The overlay draws the bar a tracked styling change draws, and Accept writes the styling as its own tracked change, which can be accepted or rejected apart from the words. A proposal an agent may not make is left out with a warning, as `applyRichEdit` refuses it.

`@scrivr/plugins` exports `agentBlockMarkup`, the rule both use for what an agent may set on a block. `@scrivr/core` exports `TRACKED_ATTR_CHANGE_COLOR`, the colour of that bar.
