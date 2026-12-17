/**
 * Slot resolution — picks the correct header/footer definition for a given page.
 * Pure functions, no side effects.
 */

import type { HeaderFooterPolicy, HeaderFooterDefinition, SlotContext } from "./types";
import type { SlotKey } from "./surfaces";

/**
 * Which slot a page takes, whether or not the policy has filled it. With
 * `differentFirstPage`, page 1 takes the first page's; with `differentOddEven`,
 * a page showing an even number takes the even pages'; any other takes the
 * default. Odd and even follow the number the page shows, as Word's.
 */
export function slotKeyFor(policy: HeaderFooterPolicy, ctx: SlotContext, kind: "header" | "footer"): SlotKey {
  const isFirst = ctx.pageNumber === 1 && policy.differentFirstPage;
  const isEven = (ctx.shownPageNumber ?? ctx.pageNumber) % 2 === 0 && policy.differentOddEven;
  if (kind === "header") return isFirst ? "firstPageHeader" : isEven ? "evenPageHeader" : "defaultHeader";
  return isFirst ? "firstPageFooter" : isEven ? "evenPageFooter" : "defaultFooter";
}

/**
 * Resolve which HeaderFooterDefinition applies to a specific page.
 * Returns null when headers/footers are disabled or no slot matches.
 */
export function resolveSlot(
  policy: HeaderFooterPolicy | null,
  ctx: SlotContext,
  kind: "header" | "footer",
): HeaderFooterDefinition | null {
  if (!policy?.enabled) return null;
  return policy[slotKeyFor(policy, ctx, kind)] ?? null;
}

/** The slot a page takes when the policy has filled it, else null. */
export function filledSlotKey(
  policy: HeaderFooterPolicy,
  ctx: SlotContext,
  kind: "header" | "footer",
): SlotKey | null {
  return resolveSlot(policy, ctx, kind) ? slotKeyFor(policy, ctx, kind) : null;
}
