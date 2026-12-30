---
"@scrivr/ai": patch
"@scrivr/core": patch
"@scrivr/plugins": patch
"@scrivr/react": patch
---

An AI suggestion can propose a block's styling: its heading level, alignment, left and right indent or first-line indent. Pass `proposedAttrs` on a block to `computeAiSuggestion`, with any of `level` (1–6 a heading, 0 a paragraph), `align`, `indentLeft`, `indentRight` and `textIndent`. The suggestion block carries `attrsChange` (type `AiAttrsChange`), holding the values that would change and what they are now. A block proposing only styling has a formatting card, labelled with the change. The overlay draws the bar a tracked styling change draws, and Accept writes the styling as its own tracked change, which can be accepted or rejected apart from the words. A proposal an agent may not make is left out with a warning, as `applyRichEdit` refuses it.

`@scrivr/plugins` exports `agentBlockMarkup` (returning `AgentBlockMarkup`), the rule both use for what an agent may set on a block, and `AGENT_BLOCK_ATTRS`, the styling keys it takes besides `level`. `attrChanges` gives the attributes an edit changes with their values before and after (type `AttrChanges`), a saved step `indent` read as the `indentLeft` it draws at, so a card can show what a reviewer will see. `@scrivr/core` exports `TRACKED_ATTR_CHANGE_COLOR`, the colour of that bar, and `WORD_INDENT_RANGE`, how far an indent can reach.

`applyRichEdit` now goes through the same rule, so a rich edit whose `attrs` set styling the block's type lacks (`align` on a code block) or an indent past `WORD_INDENT_RANGE` is refused whole, its words included, and reported in `rejected`. It used to write the words and drop the key, or write the indent. A structural edit's attrs (`pickAgentAttrs`) drop an indent past that range too.

A suggestion handed to `showAiSuggestion` (`AI_SUGGESTION_SET`) is now checked when it loads. One with no block left loads as no suggestion, and a block whose kept and deleted text doesn't spell its `acceptedText`, or that is otherwise malformed, is left out with its words; an optional field stored as `null` reads as absent. A stored styling proposal that would change nothing is stale, so no card offers an Accept that writes nothing. Accept also checks each block itself, so it never writes over text or styling the reader has changed, even when a host has cleared the block's stale mark (`AI_SUGGESTION_SET_STALE`).

Each card from `subscribeToAiSuggestions` carries an optional `stylingDescription`: the styling change as TrackChanges' card reads it once applied ("Alignment: Left → Center · Heading level: Paragraph → Heading 2"), whole where `label` may be cut short, and absent when no styling is proposed. In `@scrivr/react/ai`, an open card in `AiSuggestionCardsPanel` shows it above its diff, as a description line with `data-change-kind="styling"`, styled by `descriptionClassName`.
