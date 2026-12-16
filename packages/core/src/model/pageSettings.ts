/**
 * Page settings: the page a document is laid out on, stored on the document
 * (`doc.attrs.pageSettings`) the way header/footer settings are, so the page
 * travels with the document, syncs between collaborators and undoes like any
 * edit. `null` lays the document out on the page its editor is configured
 * with. How a host shows a document (pageless, its font family) stays the
 * editor's own.
 */
import type { Node } from "prosemirror-model";
import { defaultPageConfig, type PageConfig } from "../layout/PageLayout";

/** A page, in CSS px at 96 to the inch. */
export interface PageSettings {
  pageWidth: number;
  pageHeight: number;
  margins: { top: number; right: number; bottom: number; left: number };
  /** The number the first page shows, Word's `w:pgNumType w:start`: a whole number, 0 or more. Absent counts from 1. */
  pageNumberStart?: number;
}

/** A change to a page: any field, and any margin, left out stays as it was. */
export interface PageSettingsPatch {
  pageWidth?: number;
  pageHeight?: number;
  margins?: Partial<PageSettings["margins"]>;
  /** `null` counts from 1 again, as a section that sets no start. */
  pageNumberStart?: number | null;
}

/** Word's largest page side, 22in. */
const MAX_PAGE_SIDE = 22 * 96;

const isLength = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Whether `value` is a page a document can be laid out on: a size no larger
 * than Word allows, margins of 0 or more, and room for content inside them.
 */
export function isPageSettings(value: unknown): value is PageSettings {
  if (typeof value !== "object" || value === null) return false;
  if (!("pageWidth" in value && "pageHeight" in value && "margins" in value)) return false;
  const { pageWidth, pageHeight, margins } = value;
  if (!isLength(pageWidth) || !isLength(pageHeight) || pageWidth > MAX_PAGE_SIDE || pageHeight > MAX_PAGE_SIDE) return false;
  if (typeof margins !== "object" || margins === null) return false;
  if (!("top" in margins && "right" in margins && "bottom" in margins && "left" in margins)) return false;
  const { top, right, bottom, left } = margins;
  if (!isLength(left) || !isLength(right) || !isLength(top) || !isLength(bottom)) return false;
  if (pageWidth - left - right <= 0 || pageHeight - top - bottom <= 0) return false;
  if (!("pageNumberStart" in value) || value.pageNumberStart === undefined) return true;
  const start = value.pageNumberStart;
  return isLength(start) && Number.isInteger(start);
}

/** The page a document stores, or null when it stores none or one it cannot be laid out on. */
export function pageSettingsOf(doc: Node): PageSettings | null {
  const value: unknown = doc.attrs["pageSettings"];
  return isPageSettings(value) ? value : null;
}

/**
 * The page a page config describes, as a document stores one. A pageless page
 * has no height; the page its document prints on takes the default's.
 */
export function pageSettingsFrom(page: PageConfig): PageSettings {
  const { pageWidth, margins } = page;
  const pageHeight = page.pageless ? defaultPageConfig.pageHeight : page.pageHeight;
  return { pageWidth, pageHeight, margins: { ...margins } };
}

/** `base` with `patch` applied, each margin on its own. */
export function applyPageSettingsPatch(base: PageSettings, patch: PageSettingsPatch): PageSettings {
  const { margins, pageNumberStart = base.pageNumberStart, ...size } = patch;
  const { pageNumberStart: _start, ...kept } = base;
  return {
    ...kept,
    ...size,
    margins: { ...base.margins, ...margins },
    ...(pageNumberStart === undefined || pageNumberStart === null ? {} : { pageNumberStart }),
  };
}

/**
 * The page an editor lays out on: the configured page, with a document's own
 * size and margins over it. A pageless editor ignores the document's height.
 */
export function resolvePageConfig(configured: PageConfig, settings: PageSettings | null): PageConfig {
  if (!settings) return configured;
  const pageHeight = configured.pageless ? configured.pageHeight : settings.pageHeight;
  return { ...configured, pageWidth: settings.pageWidth, pageHeight, margins: { ...settings.margins } };
}

type PageSize = Pick<PageSettings, "pageWidth" | "pageHeight" | "margins">;

const sameSize = (a: PageSize, b: PageSize): boolean =>
  a.pageWidth === b.pageWidth && a.pageHeight === b.pageHeight
  && a.margins.top === b.margins.top && a.margins.right === b.margins.right
  && a.margins.bottom === b.margins.bottom && a.margins.left === b.margins.left;

/** Whether two pages lay a document out the same way. */
export function samePageConfig(a: PageConfig, b: PageConfig): boolean {
  return sameSize(a, b) && a.pageless === b.pageless && a.fontFamily === b.fontFamily;
}

/** Whether two pages are the same in every field a document stores. */
export function samePageSettings(a: PageSettings, b: PageSettings): boolean {
  return sameSize(a, b) && a.pageNumberStart === b.pageNumberStart;
}

/** The number physical page `physicalPage` (1-based) shows: the document's start, counted on from its first page. */
export function shownPageNumber(doc: Node, physicalPage: number): number {
  return (pageSettingsOf(doc)?.pageNumberStart ?? 1) + physicalPage - 1;
}
