---
"@scrivr/ai": patch
"@scrivr/core": patch
"@scrivr/plugins": patch
"@scrivr/react": patch
---

An AI suggestion can propose a block's styling: its heading level, alignment, indent or first-line indent. Pass `proposedAttrs` on a block to `computeAiSuggestion`. The suggestion block carries `attrsChange` (type `AiAttrsChange`), holding the values that would change and what they are now. A block proposing only styling has a formatting card, labelled with the change. The overlay draws the bar a tracked styling change draws, and Accept writes the styling as its own tracked change, which can be accepted or rejected apart from the words. A proposal an agent may not make is left out with a warning, as `applyRichEdit` refuses it.

`@scrivr/plugins` exports `agentBlockMarkup` (returning `AgentBlockMarkup`), the rule both use for what an agent may set on a block. `@scrivr/core` exports `TRACKED_ATTR_CHANGE_COLOR`, the colour of that bar.

In `@scrivr/react`, an open card in `AiSuggestionCardsPanel` shows the styling change above its diff ("Alignment: Left → Center · Heading level: Paragraph → Heading 2"), the line TrackChanges' card reads once it is applied. It is a description line with `data-change-kind="styling"`, styled by `descriptionClassName`.
