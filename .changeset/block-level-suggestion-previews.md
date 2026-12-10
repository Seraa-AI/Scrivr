---
"@scrivr/ai": patch
"@scrivr/core": patch
"@scrivr/plugins": patch
---

An AI suggestion can propose a block's styling: its heading level, alignment, left and right indent or first-line indent. Pass `proposedAttrs` on a block to `computeAiSuggestion`, with any of `level` (1–6 a heading, 0 a paragraph), `align`, `indentLeft`, `indentRight` and `textIndent`. The suggestion block carries `attrsChange` (type `AiAttrsChange`), holding the values that would change and what they are now. A block proposing only styling has a formatting card, labelled with the change. The overlay draws the bar a tracked styling change draws, and Accept writes the styling as its own tracked change, which can be accepted or rejected apart from the words. A proposal an agent may not make is left out with a warning, as `applyRichEdit` refuses it.

`@scrivr/plugins` exports `agentBlockMarkup` (returning `AgentBlockMarkup`), the rule both use for what an agent may set on a block. `@scrivr/plugins` also exports `attrChanges`, the changed attributes with their before and after values, a saved step `indent` folded into `indentLeft`, and `withStepIndentFolded`. `@scrivr/core` exports `TRACKED_ATTR_CHANGE_COLOR`, the colour of that bar, and `textblockIndent` with `WORD_INDENT_RANGE`, the indents a block draws at and their bound.
