/**
 * Default OPC package builder.
 *
 * Assembles a valid minimal DOCX from the walked body XML plus the registry
 * contents accumulated on `DocxBuildState`. Feature PRs add handlers; this
 * file owns the static OOXML scaffold (Content_Types, root rels, styles
 * shell, numbering shell, settings, document.xml.rels, and the document
 * root). Nothing here depends on canvas layout.
 *
 * Conventions:
 *   - Internal document rels use stable named IDs (rIdStyles, rIdNumbering,
 *     rIdSettings) so they never collide with user-allocated rId{n} IDs.
 *   - sectPr is the document's page, as its extensions set it; Word's
 *     default, US Letter at 1in, when none does.
 */

import { DOCX_DEFAULT_PARAGRAPH_STYLE, docxSpacingAttrs, pxToTwips, WORD_PART_NAMESPACES, type DocumentParagraphSpacing, type PageSettings } from "@scrivr/core";
import { xml, serializeXml } from "./xml";
import type { DocxPackage, XmlNode } from "./context";
import { customPropertiesPart, type CustomPropertiesPart } from "../customProperties";
import { HEADER_FOOTER_DISTANCE_TWIPS } from "../wordPage";
import type {
  DocxBuildState,
  NumberingEntry,
  RelEntry,
  StyleEntry,
} from "./createContext";

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const PKG_CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types";

const REL_TYPE = {
  officeDocument:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  styles:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
  numbering:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering",
  settings:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings",
  image:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
  hyperlink:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",
  header:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header",
  footer:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer",
} as const;

const CONTENT_TYPE = {
  document:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  styles:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
  numbering:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
  settings:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
  relationships:
    "application/vnd.openxmlformats-package.relationships+xml",
  xml: "application/xml",
} as const;

/** Assemble a complete `DocxPackage` from the document root + build state. */
export function buildDocxPackage(
  documentRoot: XmlNode,
  state: DocxBuildState,
): DocxPackage {
  const documentXml = serializeXml(documentRoot, { declaration: true });
  const stylesXml = serializeXml(buildStylesRoot(state.styles, state.paragraphDefaults), {
    declaration: true,
  });
  const numberingXml = serializeXml(buildNumberingRoot(state.numbering), {
    declaration: true,
  });
  const settingsXml = serializeXml(buildSettingsRoot(state), { declaration: true });
  // The part a host's own packager gets too, so both declare it alike.
  const customProperties = state.documentId === undefined ? undefined : customPropertiesPart(state.documentId);
  const rootRelsXml = serializeXml(buildRootRelationships(customProperties), {
    declaration: true,
  });
  const documentRelsXml = serializeXml(buildDocumentRelationships(state.rels), {
    declaration: true,
  });
  const contentTypesXml = serializeXml(buildContentTypes(state, customProperties), {
    declaration: true,
  });

  const mediaParts = state.media.map((m) => ({
    path: `word/media/${m.filename}`,
    contentType: m.contentType,
    data: m.data,
  }));
  // Header/footer (and future footnote/comment) parts contributed via
  // `ctx.parts.add`. Content-type overrides come from `buildContentTypes`.
  const extraParts = state.parts.map((p) => ({
    path: p.path,
    contentType: p.contentType,
    data: p.data,
  }));
  // Part-scoped relationships (e.g. images inside a header) — one
  // `word/_rels/{basename}.rels` per part that references anything. OOXML
  // resolves an r:id from within header1.xml against header1.xml.rels.
  const extraPartRels = state.parts
    .filter((p) => p.rels.length > 0)
    .map((p) => ({
      path: partRelsPath(p.path),
      data: serializeXml(buildDocumentRelationships(p.rels, { internal: false }), {
        declaration: true,
      }),
    }));

  return {
    parts: [
      { path: "[Content_Types].xml", data: contentTypesXml },
      { path: "_rels/.rels", data: rootRelsXml },
      { path: "word/document.xml", contentType: CONTENT_TYPE.document, data: documentXml },
      { path: "word/_rels/document.xml.rels", data: documentRelsXml },
      { path: "word/styles.xml", contentType: CONTENT_TYPE.styles, data: stylesXml },
      { path: "word/numbering.xml", contentType: CONTENT_TYPE.numbering, data: numberingXml },
      { path: "word/settings.xml", contentType: CONTENT_TYPE.settings, data: settingsXml },
      ...mediaParts,
      ...extraParts,
      ...extraPartRels,
      ...(customProperties === undefined
        ? []
        : [{ path: customProperties.path, contentType: customProperties.override.contentType, data: customProperties.data }]),
    ],
  };
}

/** `word/header1.xml` → `word/_rels/header1.xml.rels`. */
function partRelsPath(partPath: string): string {
  const slash = partPath.lastIndexOf("/");
  const dir = partPath.slice(0, slash);
  const base = partPath.slice(slash + 1);
  return `${dir}/_rels/${base}.rels`;
}

/**
 * Wrap walked body content in `<w:document><w:body>...<w:sectPr/></w:body></w:document>`.
 * Exported so the pipeline can populate `ctx.document` before
 * `onBuildTreeComplete` fires.
 */
export function buildDocumentRoot(body: XmlNode[], page: PageSettings): XmlNode {
  // Word rejects `<w:body><w:sectPr/></w:body>` — every body must contain
  // at least one paragraph. Inject an empty `<w:p/>` if the walk produced
  // nothing so the file remains openable.
  const bodyChildren = body.length > 0 ? body : [xml("w:p")];
  return xml(
    "w:document",
    { ...WORD_PART_NAMESPACES },
    [
      xml("w:body", undefined, [
        ...bodyChildren,
        sectionProperties(page),
      ]),
    ],
  );
}

/** The body section on `page`. Header and footer sit 0.5" from the edge until a header/footer extension says otherwise. */
function sectionProperties(page: PageSettings): XmlNode {
  const twips = (px: number) => String(pxToTwips(px));
  return xml("w:sectPr", undefined, [
    xml("w:pgSz", { "w:w": twips(page.pageWidth), "w:h": twips(page.pageHeight) }),
    xml("w:pgMar", {
      "w:top": twips(page.margins.top),
      "w:right": twips(page.margins.right),
      "w:bottom": twips(page.margins.bottom),
      "w:left": twips(page.margins.left),
      "w:header": String(HEADER_FOOTER_DISTANCE_TWIPS),
      "w:footer": String(HEADER_FOOTER_DISTANCE_TWIPS),
      "w:gutter": "0",
    }),
    ...(page.pageNumberStart === undefined ? [] : [xml("w:pgNumType", { "w:start": String(page.pageNumberStart) })]),
  ]);
}

function buildStylesRoot(styles: StyleEntry[], paragraphDefaults: DocumentParagraphSpacing | null): XmlNode {
  // The document's own paragraph defaults (an imported Normal), else Scrivr's:
  // 10px after, as Paragraph's block style, and Word 2007's 1.15 line.
  const defaultSpacing = paragraphDefaults ? docxSpacingAttrs(paragraphDefaults) : { "w:after": "150", "w:line": "276", "w:lineRule": "auto" };
  const children: XmlNode[] = [
    xml("w:docDefaults", undefined, [
      xml("w:rPrDefault", undefined, [xml("w:rPr")]),
      xml("w:pPrDefault", undefined, [xml("w:pPr", undefined, [xml("w:spacing", defaultSpacing)])]),
    ]),
    xml(
      "w:style",
      { "w:type": "paragraph", "w:styleId": DOCX_DEFAULT_PARAGRAPH_STYLE, "w:default": "1" },
      [xml("w:name", { "w:val": DOCX_DEFAULT_PARAGRAPH_STYLE })],
    ),
  ];

  for (const entry of styles) {
    children.push(buildStyleElement(entry));
  }

  return xml("w:styles", { "xmlns:w": W_NS }, children);
}

function buildStyleElement(entry: StyleEntry): XmlNode {
  const rPrChildren: XmlNode[] = [];
  if (entry.spec.font) {
    rPrChildren.push(
      xml("w:rFonts", { "w:ascii": entry.spec.font, "w:hAnsi": entry.spec.font }),
    );
  }
  if (entry.spec.bold) rPrChildren.push(xml("w:b"));
  if (entry.spec.italic) rPrChildren.push(xml("w:i"));
  if (entry.spec.underline) rPrChildren.push(xml("w:u", { "w:val": "single" }));
  if (entry.spec.color) {
    rPrChildren.push(xml("w:color", { "w:val": entry.spec.color.replace(/^#/, "") }));
  }
  if (entry.spec.size !== undefined) {
    const halfPoints = Math.round(entry.spec.size * 1.5);
    rPrChildren.push(xml("w:sz", { "w:val": String(halfPoints) }));
  }

  // Paragraph properties — currently spacing only. Headings get this via the
  // default handler; users may set it on their own styles too.
  const pPrChildren: XmlNode[] = [];
  if (
    entry.spec.spacingBefore !== undefined ||
    entry.spec.spacingAfter !== undefined ||
    entry.spec.lineHeight !== undefined
  ) {
    const attrs: Record<string, string> = {};
    if (entry.spec.spacingBefore !== undefined) {
      attrs["w:before"] = String(entry.spec.spacingBefore);
    }
    if (entry.spec.spacingAfter !== undefined) {
      attrs["w:after"] = String(entry.spec.spacingAfter);
    }
    if (entry.spec.lineHeight !== undefined) {
      attrs["w:line"] = String(entry.spec.lineHeight);
      attrs["w:lineRule"] = "auto";
    }
    pPrChildren.push(xml("w:spacing", attrs));
  }

  const children: XmlNode[] = [xml("w:name", { "w:val": entry.name })];
  if (pPrChildren.length > 0) {
    children.push(xml("w:pPr", undefined, pPrChildren));
  }
  if (rPrChildren.length > 0) {
    children.push(xml("w:rPr", undefined, rPrChildren));
  }

  return xml(
    "w:style",
    { "w:type": entry.type, "w:styleId": entry.id },
    children,
  );
}

function buildNumberingRoot(entries: NumberingEntry[]): XmlNode {
  if (entries.length === 0) {
    return xml("w:numbering", { "xmlns:w": W_NS });
  }
  const children: XmlNode[] = [];
  const defined = new Set<number>();
  for (const entry of entries) {
    if (defined.has(entry.abstractId)) continue;
    defined.add(entry.abstractId);
    children.push(buildAbstractNum(entry.abstractId, entry));
  }
  for (const entry of entries) {
    // Each override restarts its level at the num's first paragraph; the
    // other levels count on with the definition.
    const override = [...(entry.overrides ?? [])].map(([level, start]) =>
      xml("w:lvlOverride", { "w:ilvl": String(level) }, [xml("w:startOverride", { "w:val": String(start) })]));
    children.push(
      xml("w:num", { "w:numId": String(entry.numId) }, [
        xml("w:abstractNumId", { "w:val": String(entry.abstractId) }),
        ...override,
      ]),
    );
  }
  return xml("w:numbering", { "xmlns:w": W_NS }, children);
}

function buildAbstractNum(abstractId: number, entry: NumberingEntry): XmlNode {
  // Word's stock list-numbering defaults: each level gets `w:start="1"`
  // (otherwise ordered lists begin at 0), and `w:pPr/w:ind` so the paragraph
  // is actually indented — without it the bullet/number sits flush at the
  // page margin. A level that names no indent gets Word's own preset: 720
  // twips per nesting level (1/2 inch) with a 360-twip hanging indent so
  // wrapped text aligns under the first content character, not the bullet.
  const HANGING_TWIPS = 360;
  const LEVEL_INDENT_TWIPS = 720;

  const levels = entry.config.levels.map((lvl) => {
    const left = lvl.left ?? (lvl.level + 1) * LEVEL_INDENT_TWIPS;
    return xml("w:lvl", { "w:ilvl": String(lvl.level) }, [
      xml("w:start", { "w:val": String(lvl.start ?? 1) }),
      xml("w:numFmt", { "w:val": lvl.format }),
      ...(lvl.restart !== undefined ? [xml("w:lvlRestart", { "w:val": String(lvl.restart) })] : []),
      ...(lvl.legal ? [xml("w:isLgl")] : []),
      xml("w:lvlText", { "w:val": lvl.text }),
      xml("w:lvlJc", { "w:val": "left" }),
      xml("w:pPr", undefined, [
        xml("w:ind", {
          "w:left": String(left),
          "w:hanging": String(lvl.hanging ?? HANGING_TWIPS),
        }),
      ]),
      ...(lvl.font ? [xml("w:rPr", undefined, [xml("w:rFonts", { "w:ascii": lvl.font, "w:hAnsi": lvl.font, "w:hint": "default" })])] : []),
    ]);
  });
  return xml("w:abstractNum", { "w:abstractNumId": String(abstractId) }, levels);
}

function buildSettingsRoot(state: DocxBuildState): XmlNode {
  // In CT_Settings order: the default tab stop comes before the headers flag.
  const children: XmlNode[] = [];
  if (state.defaultTabStop !== null) children.push(xml("w:defaultTabStop", { "w:val": String(state.defaultTabStop) }));
  if (state.evenAndOddHeaders) children.push(xml("w:evenAndOddHeaders"));
  return xml("w:settings", { "xmlns:w": W_NS }, children);
}

function buildRootRelationships(customProperties: CustomPropertiesPart | undefined): XmlNode {
  return xml("Relationships", { xmlns: PKG_REL_NS }, [
    xml("Relationship", {
      Id: "rIdDocument",
      Type: REL_TYPE.officeDocument,
      Target: "word/document.xml",
    }),
    ...(customProperties
      ? [xml("Relationship", {
          Id: "rIdCustomProperties",
          Type: customProperties.relationship.type,
          Target: customProperties.relationship.target,
        })]
      : []),
  ]);
}

function buildDocumentRelationships(
  userRels: RelEntry[],
  opts: { internal: boolean } = { internal: true },
): XmlNode {
  // The document's own rels carry the styles/numbering/settings scaffold;
  // part rels (header/footer) carry only their user refs.
  const children: XmlNode[] = opts.internal
    ? [
        xml("Relationship", {
          Id: "rIdStyles",
          Type: REL_TYPE.styles,
          Target: "styles.xml",
        }),
        xml("Relationship", {
          Id: "rIdNumbering",
          Type: REL_TYPE.numbering,
          Target: "numbering.xml",
        }),
        xml("Relationship", {
          Id: "rIdSettings",
          Type: REL_TYPE.settings,
          Target: "settings.xml",
        }),
      ]
    : [];

  for (const rel of userRels) {
    const attrs: Record<string, string> = {
      Id: rel.id,
      Type: REL_TYPE[rel.type],
      Target: rel.target,
    };
    if (rel.mode) attrs["TargetMode"] = rel.mode;
    children.push(xml("Relationship", attrs));
  }

  return xml("Relationships", { xmlns: PKG_REL_NS }, children);
}

function buildContentTypes(state: DocxBuildState, customProperties: CustomPropertiesPart | undefined): XmlNode {
  const defaults: XmlNode[] = [
    xml("Default", { Extension: "rels", ContentType: CONTENT_TYPE.relationships }),
    xml("Default", { Extension: "xml", ContentType: CONTENT_TYPE.xml }),
  ];

  const seenExt = new Set<string>(["rels", "xml"]);
  for (const m of state.media) {
    const ext = extensionOf(m.filename);
    if (!ext || seenExt.has(ext)) continue;
    seenExt.add(ext);
    defaults.push(xml("Default", { Extension: ext, ContentType: m.contentType }));
  }

  const overrides: XmlNode[] = [
    xml("Override", {
      PartName: "/word/document.xml",
      ContentType: CONTENT_TYPE.document,
    }),
    xml("Override", {
      PartName: "/word/styles.xml",
      ContentType: CONTENT_TYPE.styles,
    }),
    xml("Override", {
      PartName: "/word/numbering.xml",
      ContentType: CONTENT_TYPE.numbering,
    }),
    xml("Override", {
      PartName: "/word/settings.xml",
      ContentType: CONTENT_TYPE.settings,
    }),
  ];

  // Header/footer (and future) parts each need a content-type override.
  for (const part of state.parts) {
    overrides.push(xml("Override", { PartName: `/${part.path}`, ContentType: part.contentType }));
  }
  if (customProperties) {
    overrides.push(xml("Override", { PartName: customProperties.override.partName, ContentType: customProperties.override.contentType }));
  }

  return xml("Types", { xmlns: PKG_CT_NS }, [...defaults, ...overrides]);
}

function extensionOf(filename: string): string | null {
  const idx = filename.lastIndexOf(".");
  if (idx < 0 || idx === filename.length - 1) return null;
  return filename.slice(idx + 1).toLowerCase();
}
