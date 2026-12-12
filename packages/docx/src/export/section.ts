/** Word's page where a section sets none: US Letter, 1in margins, header and footer 0.5in from the edge, in twips (1in = 1440). */
export const PAGE_WIDTH_TWIPS = 12240;
export const PAGE_HEIGHT_TWIPS = 15840;
export const PAGE_MARGIN_TWIPS = 1440;
export const HEADER_FOOTER_DISTANCE_TWIPS = 720;

/** Width of the body's text column on Word's default page, between the left and right margins. */
export const TEXT_WIDTH_TWIPS = PAGE_WIDTH_TWIPS - 2 * PAGE_MARGIN_TWIPS;
