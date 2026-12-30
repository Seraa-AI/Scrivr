/**
 * DOCX import entry point — reads an OPC package and returns a ProseMirror
 * `Node` constructed against the editor's schema.
 *
 * Pipeline:
 *   1. Collect handlers via `editor.getFormatContributions()` + overrides.
 *   2. Create `DocxImportContext` with the editor's schema.
 *   3. Unzip OPC bytes, parse `word/document.xml`.
 *   4. Stage 1: walk into the normalized intermediate model.
 *   5. Run `onBeforeImport` hooks.
 *   6. Stage 2: dispatch via extension handlers → ProseMirror `Node`.
 *   7. Run `onImportComplete` hooks.
 *
 * Returns a `DocxImportResult`. DOCX import is inherently lossy: its report
 * counts what was kept and dropped. Fatal failures throw
 * `DocxImportError` with the same diagnostics.
 *
 * The editor is required because nodes/marks are constructed against its
 * schema. Use `new ServerEditor()` for server-side imports — no view, no
 * layout, just the schema + extensions.
 */

import type { Node as PmNode } from "@scrivr/core/pm";
import {
  applyPageFont,
  assignBlockIds,
  importedFieldValues,
  importedSignatureLines,
  prepareDocumentFonts,
  twipsToPx,
  type FieldValue,
  type FontKey,
  type FontSynthesis,
  type WordSignatureEvidence,
} from "@scrivr/core";
import type {
  DocxImports,
  IBaseEditor,
  DocxDiagnostic,
  DocxReport,
  DocxReporter,
} from "@scrivr/core";
import { readDocxPackage, relationshipsPartOf, resolveOpcTarget, type DocxPackageReader } from "./opc";
import { readDocumentIdFrom } from "./documentId";
import { importWordSignatures } from "./signatures/evidence";
import { CUSTOM_PROPERTIES_NOT_KEPT, DOCUMENT_ID_UNREADABLE } from "../customProperties";
import { parsePart, findChild, attr, ReadTracker, type OoxmlElement } from "./xml";
import {
  parseDocumentBody,
  parseBlockContainer,
  parseSectionPage,
  parseSectionReferences,
  type SectionPageLosses,
  isOoxmlOn,
} from "./parser";
import { readNumberingMap } from "./numbering";
import { readStyleSheet } from "./styles";
import { reconstructLists } from "./lists";
import { paragraphDefaultsOf, resolveSpacing } from "./spacing";
import { readRelationshipMap } from "./relationships";
import { buildImageResolver } from "./media";
import {
  createBlockWalker,
  transformToProseMirror,
  type ResolvedImportHandlers,
} from "./transform";
import {
  createDocxImportContext,
  type DocxImportOptions,
} from "./context";
import { DocxImportError } from "./error";
import type { ParserDiagnostics } from "./parser";
import {
  assignOwned,
  entryOf,
  NO_HANDLER,
  PART_UNREADABLE,
  ownedBundles,
  ownerOf,
  reportRecorderOf,
  type DocxReportRecorder,
  type HandlerOwner,
  type OwnedHook,
} from "../report";

export interface DocxImportResult {
  doc: PmNode;
  diagnostics: DocxDiagnostic[];
  /** What the import built and what it could not — see `DocxReporter`. */
  report: DocxReport;
  /**
   * What signers entered into fields' controls in Word, by field id — kept out
   * of `doc`, as a signer's value always is. A field whose signature line
   * carries an intact Word signature holds the signer's picture when it is a
   * PNG or JPEG, else what they typed, dated by its `SignatureTime`. One
   * whose signature is broken, unchecked, does not cover the parts the
   * document came from, or shares its line with another intact one holds
   * nothing, even text typed into it in Word.
   *
   * Whoever issued the signer's certificate, an intact signature fills its
   * field: judge the certificate in `wordSignatures` first. Then pass these
   * on to `Field.configure({ values })` or `FieldCompletion`, or record them
   * as the signer's.
   */
  fieldValues: Record<string, FieldValue>;
  /**
   * The id `exportDocx` wrote into the file, or `null` for a file without
   * one, and for one whose id can't be read, when the import also warns
   * `document-id-unreadable`. `readDocumentId` reads it without importing.
   */
  documentId: string | null;
  /**
   * Each Word signature in the file, with the field whose signature line it
   * signed, or `fieldId: null` for one on no field, and whether it still
   * matches the file.
   */
  wordSignatures: WordSignatureEvidence[];
}

export interface DocxImportCallOptions extends DocxImportOptions {
  /** Override or supplement extension-contributed import handlers. */
  overrides?: DocxImports;
}

/**
 * Import a `.docx` file using the editor's schema + extension parsers.
 *
 * Blocks come back carrying `nodeId`, so the returned doc is addressable
 * before it is stored — a caller that never dispatches it into an editor still
 * gets the ids an editor session would have minted. An editor without
 * `UniqueId` gets none, the same as when a person types into it.
 *
 * @example
 *   const editor = new ServerEditor();
 *   const { doc, diagnostics } = await importDocx(editor, bytes);
 *   editor.setContent(doc.toJSON());
 */
export async function importDocx(
  editor: IBaseEditor,
  bytes: Uint8Array,
  options: DocxImportCallOptions = {},
): Promise<DocxImportResult> {
  const lifecycleHooks = collectLifecycleHooks(editor, options.overrides);

  // Build ctx first; the image resolver needs ctx.diagnostics to route
  // warnings (missing parts, drop policy, etc.) into the same list the
  // caller reads. ZIP-decoding sits inside the try block so malformed
  // bytes surface as DocxImportError instead of raw fflate errors.
  const ctx = createDocxImportContext({
    schema: editor.schema,
    ...options,
  });
  const recorder = reportRecorderOf(ctx);
  const handlers = collectHandlers(editor, options.overrides, recorder);
  const tracker = options.trackUnread ? new ReadTracker() : undefined;
  // The parser warns through the diagnostics and records what it could not
  // read in the report — the two channels a drop belongs in.
  const parserSink: ParserDiagnostics = {
    warn: (d) => ctx.diagnostics.warn(d),
    dropped: (element, reason) => recorder.unhandled(element, reason),
  };

  try {
    const partsRead = new Set<string>();
    const unrecorded = readDocxPackage(bytes);
    const pkg = recordingReads(unrecorded, partsRead);
    const rels = readRelationshipMap(pkg.readText(relationshipsPartOf("word/document.xml")));
    ctx.media.resolveImage = buildImageResolver(
      rels,
      pkg,
      options.media ?? "data-url",
      ctx.diagnostics,
    );
    ctx.rels.resolveHyperlink = (relId: string) => {
      const entry = rels.get(relId);
      return entry?.type === "hyperlink" ? entry.target : undefined;
    };
    const documentXml = pkg.readText("word/document.xml");
    if (documentXml === undefined) {
      throw new DocxImportError(
        "Invalid DOCX: missing word/document.xml",
        ctx.diagnostics.list(),
      );
    }
    const root = parsePart(documentXml, "word/document.xml", tracker);
    if (!root || root.name !== "w:document") {
      throw new DocxImportError(
        "Invalid DOCX: word/document.xml does not start with <w:document>",
        ctx.diagnostics.list(),
      );
    }

    const numbering = readNumberingMap(pkg.readText("word/numbering.xml"), tracker);
    // Before the body is transformed: a run's formatting is its style's,
    // layered under whatever the run says directly.
    const styleSheet = readStyleSheet(pkg.readText("word/styles.xml"), tracker);
    ctx.styles = { ...styleSheet, paragraphDefaults: paragraphDefaultsOf(styleSheet) };
    const listSources = { numbering, styles: styleSheet, diagnostics: parserSink };

    // Header/footer support: expose the section references + a part walker so
    // a contribution (HeaderFooter) can reconstruct each part's content
    // through the same handlers as the body. The inverse of the export seam.
    const sectionRefs = parseSectionReferences(root);
    const settings = readSettings(pkg.readText("word/settings.xml"), tracker);
    const { page, losses } = parseSectionPage(root);
    ctx.section = { ...sectionRefs, evenAndOdd: settings.evenAndOdd, page };
    reportSectionPageLosses(ctx.report, losses);
    ctx.settings = { defaultTabStop: settings.defaultTabStop };
    // Installed with the handler set, before the lifecycle hooks below, so a
    // contribution can walk blocks from `onBeforeImport` as it can `walkPart`.
    ctx.walkBlocks = createBlockWalker(ctx, handlers);

    // One tree per part: a part two section slots share is parsed, and
    // tracked, once.
    // A part cut short parses as nothing, never fails the import: a header
    // the walk asks for is then reported unreadable.
    const partTrees = new Map<string, OoxmlElement | null>();
    const partTree = (path: string, xml: string): OoxmlElement | null => {
      if (!partTrees.has(path)) partTrees.set(path, parsePartOrNull(xml, path, tracker));
      return partTrees.get(path) ?? null;
    };
    if (tracker) {
      // Every header and footer the document references, and the parts the
      // import never opens, so a part lost whole shows up as unread whether or
      // not an extension walks it.
      for (const rel of rels.list()) {
        const path = headerFooterPath(rel);
        if (path === null) continue;
        const xml = pkg.readText(path);
        if (xml !== undefined) partTree(path, xml);
      }
      // Opened only to list what is in them, so one cut short is a warning. Read
      // past the recorder: the document is not built from them.
      for (const path of UNOPENED_CONTENT_PARTS) {
        const xml = unrecorded.readText(path);
        if (xml !== undefined && parsePartOrNull(xml, path, tracker) === null) {
          ctx.diagnostics.warn({ code: "docx-part-unreadable", message: `${path} is not readable XML — what it holds is not listed as unread` });
        }
      }
    }

    // A header or footer is Word's `w:hdr` or `w:ftr` part. One a walk cannot
    // read is the walking extension's loss; one nothing walks is nobody's.
    const partKind = (relId: string): "w:hdr" | "w:ftr" => {
      const type = rels.get(relId)?.type;
      if (type === "header") return "w:hdr";
      if (type === "footer") return "w:ftr";
      // No header or footer relationship: the slot that referenced it says which.
      return sectionRefs.footers.some((ref) => ref.relId === relId) ? "w:ftr" : "w:hdr";
    };
    const walked = new Set<string>();
    const skipped = new Set<string>();
    const skipPart = (relId: string, code: string, message: string): null => {
      // One part may serve several slots; it is one part lost.
      if (skipped.has(relId)) return null;
      skipped.add(relId);
      ctx.diagnostics.warn({ code, message });
      ctx.report.dropped(partKind(relId), PART_UNREADABLE);
      return null;
    };
    ctx.walkPart = (relId: string): PmNode | null => {
      walked.add(relId);
      const rel = rels.get(relId);
      if (!rel) {
        return skipPart(relId, "header-footer-rel", `Unresolved header/footer relationship ${relId} — skipped`);
      }
      const path = headerFooterPath(rel);
      if (path === null) {
        return skipPart(relId, "header-footer-rel-type", `Relationship ${relId} is not an internal header/footer part — skipped`);
      }
      const partXml = pkg.readText(path);
      if (partXml === undefined) {
        return skipPart(relId, "header-footer-part-missing", `Missing header/footer part ${path} — skipped`);
      }
      const partRoot = partTree(path, partXml);
      if (!partRoot) {
        return skipPart(relId, "header-footer-part-unreadable", `Header/footer part ${path} is not XML — skipped`);
      }
      const expectedRoot = rel.type === "header" ? "w:hdr" : "w:ftr";
      if (partRoot.name !== expectedRoot) {
        return skipPart(
          relId,
          "header-footer-part-type",
          `Relationship ${relId} expected <${expectedRoot}> but found <${partRoot.name}> — skipped`,
        );
      }

      // Relationships are part-scoped: a relId inside header1.xml resolves
      // against word/_rels/header1.xml.rels, never the document's. Always
      // install a part-scoped map for the walk — an empty one when the part
      // has no .rels — so a missing file can't leak document-level rels.
      const partRels = readRelationshipMap(pkg.readText(relationshipsPartOf(path)));
      const savedResolveImage = ctx.media.resolveImage;
      const savedResolveHyperlink = ctx.rels.resolveHyperlink;
      ctx.media.resolveImage = buildImageResolver(
        partRels,
        pkg,
        ctx.options.media,
        ctx.diagnostics,
        path,
      );
      ctx.rels.resolveHyperlink = (id: string) => {
        const entry = partRels.get(id);
        return entry?.type === "hyperlink" ? entry.target : undefined;
      };
      try {
        const model = reconstructLists(resolveSpacing(parseBlockContainer(partRoot, parserSink), listSources), listSources);
        return transformToProseMirror(model, ctx, handlers);
      } finally {
        ctx.media.resolveImage = savedResolveImage;
        ctx.rels.resolveHyperlink = savedResolveHyperlink;
      }
    };

    for (const { owner, hook } of lifecycleHooks.onBeforeImport) {
      await recorder.fileUnderAsync(owner, () => hook(ctx));
    }

    const rawModel = parseDocumentBody(root, parserSink);
    const model = reconstructLists(resolveSpacing(rawModel, listSources), listSources);
    let doc = transformToProseMirror(model, ctx, handlers);

    for (const { owner, hook } of lifecycleHooks.onImportComplete) {
      const current = doc;
      doc = await recorder.fileUnderAsync(owner, () => hook(current, ctx));
    }
    // One part may serve several slots; it is one part lost.
    for (const relId of new Set([...sectionRefs.headers, ...sectionRefs.footers].map((ref) => ref.relId))) {
      if (walked.has(relId)) continue;
      ctx.diagnostics.warn({
        code: "header-footer-unread",
        message: `No extension reads header/footer ${relId} — its content was not imported`,
      });
      recorder.unhandled(partKind(relId), NO_HANDLER);
    }

    // After the hooks, so a contribution's own blocks are addressable too.
    //
    // The importer never dispatches, so `UniqueId` — which fires on
    // transactions — never runs, and every block came back `nodeId: null`.
    // That fails later and elsewhere: id-less content stores fine, and the ids
    // get minted per load wherever the doc is next materialised, so two reads
    // of one unchanged document disagree about what its blocks are called.
    //
    // Conditioned on the extension rather than an option. The promise is that
    // an import matches what an editor session would hold, and a session built
    // without `UniqueId` mints no ids when a person types into it either.
    if (editor.findExtension("uniqueId")) doc = assignBlockIds(doc);

    // A .docx states its typography, and the editor either has those faces or
    // does not. Asking before anything is measured is the only point at which
    // the answer is still cheap to act on.
    if (editor.fonts) {
      for (const shortfall of await prepareDocumentFonts(doc, editor.fonts, {
        fontModifiers: editor.getFontModifiers(),
        fontConfig: applyPageFont(editor.getBlockStyles(), editor.fonts.defaultRequest().family),
      })) {
        ctx.diagnostics.warn({
          code: "font-substituted",
          message:
            `The document asks for "${shortfall.request.family}" and this editor ` +
            `resolved "${describeFace(shortfall.resolved)}"` +
            (shortfall.portable
              ? ". Text will be measured and drawn in that face."
              : " — a face this environment has but cannot hand to an export.") +
            describeMissing(shortfall.synthesis),
          markType: "fontFamily",
        });
      }
    }

    const signed = await importWordSignatures({
      bytes,
      doc,
      pkg,
      fieldIdsBySignatureLine: importedSignatureLines(ctx),
      // Taken before the signatures and the document id are read: those parts are not the document's content.
      contentParts: new Set(partsRead),
      warn: (d) => ctx.diagnostics.warn(d),
    });

    const customProperties = readDocumentIdFrom((path) => pkg.readText(path));
    // An id that can't be read is one a person has to look at: the file may be
    // Scrivr's. A file with no id has nothing damaged to report.
    if (customProperties.unusable !== undefined) {
      ctx.diagnostics.warn({
        code: DOCUMENT_ID_UNREADABLE,
        message: `The file's document id can't be read: ${customProperties.unusable}. It can't be matched to a record by its id`,
      });
    }
    if (customProperties.otherProperties.length > 0) {
      ctx.diagnostics.warn({
        code: CUSTOM_PROPERTIES_NOT_KEPT,
        message: `${customProperties.part} holds custom properties an export won't write again: ${customProperties.otherProperties.join(", ")}`,
      });
    }

    const finalDiagnostics = ctx.diagnostics.list();
    if (ctx.options.unsupported === "throw") {
      // Mirrors export-side semantics: any content the importer couldn't
      // model is a fatal error under `throw`. Drops are silent under
      // `drop`/`placeholder` — the diagnostic still lands in the result.
      const fatal = finalDiagnostics.find((d) => isUnsupportedCode(d.code));
      if (fatal) {
        throw new DocxImportError(fatal.message, finalDiagnostics);
      }
    }
    const report = recorder.snapshot();
    return {
      doc,
      diagnostics: finalDiagnostics,
      report: tracker ? { ...report, unread: tracker.unread() } : report,
      fieldValues: { ...withoutFields(importedFieldValues(ctx), signed.emptiedFields), ...signed.fieldValues },
      documentId: customProperties.id,
      wordSignatures: signed.signatures,
    };
  } catch (err) {
    if (err instanceof DocxImportError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new DocxImportError(message, ctx.diagnostics.list());
  }
}

/**
 * Diagnostic codes that signal content loss the importer couldn't recover.
 * Under `unsupported: "throw"`, any of these escalates to DocxImportError.
 * Listed explicitly rather than prefix-matched so non-loss codes (e.g.
 * `image-no-handler`, a deployment-side wiring bug) don't drag the
 * pipeline down.
 */
const UNSUPPORTED_CODES = new Set([
  "unsupported-docx-element",
  "unsupported-block",
  "unsupported-mark",
]);

function isUnsupportedCode(code: string): boolean {
  return UNSUPPORTED_CODES.has(code);
}

/**
 * Where a header or footer relationship's part is, or null when it names no
 * internal header or footer. The reference lives in document.xml.rels, so the
 * target resolves relative to word/document.xml.
 */
function headerFooterPath(rel: { type: string; target: string; targetMode?: string }): string | null {
  if ((rel.type !== "header" && rel.type !== "footer") || rel.targetMode === "External") return null;
  return resolveOpcTarget("word/document.xml", rel.target);
}

/** `parsePart`, with a part that fails to parse read as no part at all. */
function parsePartOrNull(xml: string, path: string, tracker: ReadTracker | undefined): OoxmlElement | null {
  try {
    return parsePart(xml, path, tracker);
  } catch {
    return null;
  }
}

/** Word content parts the import does not read, tracked so what they hold is reported. */
const UNOPENED_CONTENT_PARTS = ["word/footnotes.xml", "word/endnotes.xml", "word/comments.xml"];

/**
 * What settings.xml says: `<w:evenAndOddHeaders/>`, which activates
 * even-page slots, and `<w:defaultTabStop>` in px.
 */
function readSettings(settingsXml: string | undefined, tracker?: ReadTracker): { evenAndOdd: boolean; defaultTabStop: number | null } {
  const root = settingsXml === undefined ? undefined : parsePart(settingsXml, "word/settings.xml", tracker);
  if (!root) return { evenAndOdd: false, defaultTabStop: null };
  const evenAndOddEl = findChild(root, "w:evenAndOddHeaders");
  const tabStopEl = findChild(root, "w:defaultTabStop");
  const tabStop = tabStopEl ? Number(attr(tabStopEl, "w:val")) : NaN;
  return {
    evenAndOdd: evenAndOddEl ? isOoxmlOn(attr(evenAndOddEl, "w:val")) : false,
    defaultTabStop: Number.isInteger(tabStop) && tabStop > 0 ? twipsToPx(tabStop) : null,
  };
}

// ── Handler collection ──────────────────────────────────────────────────────

function docxImportBundles(
  editor: IBaseEditor,
  overrides: DocxImports | undefined,
): Array<{ owner: HandlerOwner; bundle: DocxImports }> {
  return ownedBundles(editor.getFormatContributions(), (c) => c.imports.docx, overrides);
}

function collectHandlers(
  editor: IBaseEditor,
  overrides: DocxImports | undefined,
  recorder: DocxReportRecorder,
): ResolvedImportHandlers {
  const resolved: ResolvedImportHandlers = {
    blocks: {},
    paragraphStyles: {},
    marks: {},
    inlines: {},
    owners: { blocks: {}, paragraphStyles: {}, marks: {}, inlines: {} },
  };

  for (const { owner, bundle: docx } of docxImportBundles(editor, overrides)) {
    const { owners } = resolved;
    layerOver(resolved.blocks, owners.blocks, docx.blocks, owner, recorder);
    assignOwned(resolved.paragraphStyles, owners.paragraphStyles, docx.paragraphStyles, owner);
    layerOver(resolved.marks, owners.marks, docx.marks, owner, recorder);
    layerOver(resolved.inlines, owners.inlines, docx.inlines, owner, recorder);
  }

  return resolved;
}

/**
 * Register handlers over the ones already there. A later handler is asked
 * first; when it declines with `null`, the earlier one is asked. One element
 * serves several owners — every extension that stores something in a content
 * control claims `<w:sdt>`, and its marks, by its tag — so replacing would
 * hide all but one.
 *
 * `owners` names the handler asked first, which dispatch files the item
 * under. An earlier handler that answers instead reports as itself.
 */
function layerOver<Args extends unknown[], Result>(
  registry: Record<string, (...args: Args) => Result | null>,
  owners: Record<string, HandlerOwner>,
  added: Readonly<Record<string, (...args: Args) => Result | null>> | undefined,
  owner: HandlerOwner,
  recorder: DocxReportRecorder,
): void {
  if (!added) return;
  for (const [key, later] of Object.entries(added)) {
    const earlier = entryOf(registry, key);
    const earlierOwner = ownerOf(owners, key);
    registry[key] = earlier
      ? (...args: Args) => later(...args) ?? recorder.answerAs(earlierOwner, () => earlier(...args))
      : later;
    owners[key] = owner;
  }
}

interface LifecycleHooks {
  onBeforeImport: Array<OwnedHook<NonNullable<DocxImports["onBeforeImport"]>>>;
  onImportComplete: Array<OwnedHook<NonNullable<DocxImports["onImportComplete"]>>>;
}

function collectLifecycleHooks(
  editor: IBaseEditor,
  overrides?: DocxImports,
): LifecycleHooks {
  const hooks: LifecycleHooks = { onBeforeImport: [], onImportComplete: [] };
  for (const { owner, bundle: docx } of docxImportBundles(editor, overrides)) {
    if (docx.onBeforeImport) hooks.onBeforeImport.push({ owner, hook: docx.onBeforeImport });
    if (docx.onImportComplete) {
      hooks.onImportComplete.push({ owner, hook: docx.onImportComplete });
    }
  }
  return hooks;
}

export type { DocxImportOptions };

/**
 * A lost weight or slant, named. Scrivr draws the face it has rather than
 * thickening or slanting it, so this is something the reader will see.
 *
 * Only losses worth a warning: an upright standing in for an italic, but not
 * an italic standing in for an upright, which no inventory produces on its own.
 */
function describeMissing(synthesis: FontSynthesis | undefined): string {
  if (!synthesis) return "";
  const lost: string[] = [];
  if (synthesis.weight) {
    lost.push(synthesis.weight.to > synthesis.weight.from ? "bolder" : "lighter");
  }
  if (synthesis.style?.to === "italic") lost.push("italic");
  if (lost.length === 0) return "";
  return ` No ${lost.join(" or ")} face is available, and none is synthesized.`;
}

/** A face in the three weights a reader recognises: light, regular, bold. */
function describeFace(face: FontKey): string {
  const weight = face.weight >= 600 ? " Bold" : face.weight <= 300 ? " Light" : "";
  const style = face.style === "italic" ? " Italic" : "";
  return `${face.family}${weight}${style}`;
}

/** `pkg`, noting in `into` each part read through it, whether or not the package holds it. */
function recordingReads(pkg: DocxPackageReader, into: Set<string>): DocxPackageReader {
  return {
    list: () => pkg.list(),
    readBytes(path) {
      into.add(path);
      return pkg.readBytes(path);
    },
    readText(path) {
      into.add(path);
      return pkg.readText(path);
    },
  };
}

/** What the document's one page leaves out of the file's sections. */
function reportSectionPageLosses(report: DocxReporter, losses: SectionPageLosses): void {
  if (losses.gutter) report.changed("w:sectPr", "gutter ignored");
  if (losses.fixedTop) report.changed("w:sectPr", "fixed top margin taken as a minimum");
  if (losses.fixedBottom) report.changed("w:sectPr", "fixed bottom margin taken as a minimum");
  for (const reason of losses.unreadable) report.changed("w:sectPr", reason);
  if (losses.numberFormat) report.changed("w:pgNumType", `"${losses.numberFormat}" page numbers shown as plain numbers`);
  for (let i = 0; i < losses.earlierSections; i++) {
    report.changed("w:sectPr", "an earlier section's page ignored: the document takes its last section's");
  }
}

/** `values` without the given fields. */
function withoutFields<V>(values: Record<string, V>, fields: ReadonlySet<string>): Record<string, V> {
  return Object.fromEntries(Object.entries(values).filter(([id]) => !fields.has(id)));
}
