import { twipsToPx, type PageSettings } from "@scrivr/core";

/** Word's page where a section sets none: US Letter, 1in margins, header and footer 0.5in from the edge, in twips (1in = 1440). */
export const PAGE_WIDTH_TWIPS = 12240;
export const PAGE_HEIGHT_TWIPS = 15840;
export const PAGE_MARGIN_TWIPS = 1440;
export const HEADER_FOOTER_DISTANCE_TWIPS = 720;

/** Word's default page as a document stores one, in px. */
export const WORD_DEFAULT_PAGE: PageSettings = {
  pageWidth: twipsToPx(PAGE_WIDTH_TWIPS),
  pageHeight: twipsToPx(PAGE_HEIGHT_TWIPS),
  margins: {
    top: twipsToPx(PAGE_MARGIN_TWIPS),
    right: twipsToPx(PAGE_MARGIN_TWIPS),
    bottom: twipsToPx(PAGE_MARGIN_TWIPS),
    left: twipsToPx(PAGE_MARGIN_TWIPS),
  },
};
