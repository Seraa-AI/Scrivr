/**
 * HeaderFooter types — policy, definition, slot resolution context.
 *
 * The policy is stored on doc.attrs["headerFooter"] as serializable JSON.
 * It controls which header/footer slots are active and their content.
 */

/** ProseMirror JSON for a mini-document (restricted to header-safe nodes). */
export interface HeaderFooterContent {
  type: "doc";
  content: Record<string, unknown>[];
}

/** A single header or footer slot definition. */
export interface HeaderFooterDefinition {
  content: HeaderFooterContent;
  /** Optional lower bound on reserved height (px). Default 0. */
  minHeight?: number;
  /** Optional upper bound on reserved height (px). Content beyond this clips. */
  maxHeight?: number;
  /**
   * Distance from the page edge to where header content starts (px), Word's
   * header distance. The body starts below the top margin, or below the
   * header when it reaches further. Default: pageConfig.margins.top.
   */
  marginTop?: number;
  /**
   * Distance from the page bottom edge to where footer content ends (px),
   * Word's footer distance. The body ends above the bottom margin, or above
   * the footer when it reaches further. Default: pageConfig.margins.bottom.
   */
  marginBottom?: number;
  /** Space between the band's content and the body (px), below a header and above a footer. Default: the extension's `activeEditingGap`. */
  margin?: number;
}

/**
 * Full header/footer policy stored on doc.attrs["headerFooter"].
 * null means headers/footers are disabled entirely.
 */
export interface HeaderFooterPolicy {
  enabled: boolean;

  /** Use different header/footer on page 1. */
  differentFirstPage: boolean;
  /** Use distinct header/footer content on even pages. */
  differentOddEven: boolean;

  defaultHeader?: HeaderFooterDefinition | undefined;
  defaultFooter?: HeaderFooterDefinition | undefined;

  /** Used on page 1 when differentFirstPage is true. */
  firstPageHeader?: HeaderFooterDefinition | undefined;
  firstPageFooter?: HeaderFooterDefinition | undefined;

  /** Used on even pages when differentOddEven is true. */
  evenPageHeader?: HeaderFooterDefinition | undefined;
  evenPageFooter?: HeaderFooterDefinition | undefined;
}

/** Context for slot resolution — grows a `section` field when sections land. */
export interface SlotContext {
  /** The physical page, 1-based: page 1 takes a first-page slot. */
  pageNumber: number;
  /** The number the page shows, which decides odd and even as in Word. Absent: `pageNumber`. */
  shownPageNumber?: number;
  /** v2: the section this page belongs to. Currently always undefined. */
  section?: string;
}
