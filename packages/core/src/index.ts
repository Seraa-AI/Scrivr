export type {
  Commands,
  NodeAttributes,
  MarkAttributes,
  EditorEvents,
  ExtensionStorage,
  SafeFlatCommands,
  FlatCommands,
  UnionToIntersection,
  NodeAttrsFor,
  MarkAttrsFor,
} from "./types/augmentation";
export { BaseEditor } from "./BaseEditor";
export type { BaseEditorOptions } from "./BaseEditor";
export { Editor } from "./Editor";
export type { EditorOptions, EditorChangeHandler, SelectionSnapshot } from "./Editor";
export { SelectionController } from "./SelectionController";
export type { SelectionControllerDeps } from "./SelectionController";
export { ServerEditor } from "./ServerEditor";
export type { ServerEditorOptions } from "./ServerEditor";
export * from "./model";
export * from "./layout";
export * from "./renderer";
export * from "./input";
export * from "./extensions";
export type { DeferredEditOptions, DeferredEditAbandonment } from "./BaseEditor";
export type { MutationDenied, MutationDenialReason, MutationGate, MutationOrigin } from "./mutationGate";
export { createSnapshot, contentHashOf, verifySnapshot, hashArtifact, snapshotDocument } from "./sealing/snapshot";
export { documentFromBlocks } from "./model/documentFromBlocks";
export type { DocumentBlock } from "./model/documentFromBlocks";
export type {
  CreateSnapshotOptions,
  HostSealRefusal,
  SealCheck,
  SealCheckSubject,
  SealRefusal,
  SealedSnapshot,
  SnapshotResult,
} from "./sealing/snapshot";
export type {
  ImportedFileEvidence,
  SealedEvidence,
  SealedWordSignature,
  SealedWordSignatureCertificate,
  WordSignatureCertificate,
  WordSignatureEvidence,
  WordSignatureStatus,
} from "./sealing/wordSignature";
export * from "./menus";
export * from "./surfaces";
export * from "./exports/docx";
export * from "./exports/pdf";
export { normalizeDrawNumber } from "./exports/drawNumber";
export { DocumentMarkdownSerializer, markdownDocumentOf } from "./exports/markdown";
export * from "./fonts/types";
export { readVerticalMetrics, verticalMetricsAt, type VerticalMetrics } from "./fonts/verticalMetrics";
export { SYNTHETIC_ITALIC_SHEAR, emboldenWidth, fontSizeOf } from "./fonts/synthesis";
export {
  DefaultFontProvider,
  type DefaultFontProviderOptions,
} from "./fonts/DefaultFontProvider";
export {
  createLayoutFontResolver,
  type FontResolutionId,
  type LayoutFontResolver,
} from "./fonts/layoutResolver";
export {
  collectFontRequests,
  prepareDocumentFonts,
  resolvedKeyOf,
  usedResolutions,
  type FontShortfall,
} from "./fonts/collectFontRequests";
export * from "./exports/semantic";
/** ProseMirror's built-in DocAttrStep — prefer `tr.setDocAttribute(name, value)`. */
export { DocAttrStep } from "prosemirror-transform";

export { tableColumnCount } from "./table/attrs";
export { normalizeTablesDoc } from "./table/normalize";
export { resolveActiveFontSize, DEFAULT_FONT_SIZE_PX } from "./fonts/activeFontSize";
