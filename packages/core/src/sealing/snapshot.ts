import type { Node as PmNode } from "prosemirror-model";
import { listSignerFields, type SignerFieldDescriptor } from "../extensions/built-in/Field";
import { isDatedWhenSigned, isSigningKind, type FieldKinds } from "../extensions/built-in/fieldKinds";
import { sealEvidence, type ImportedFileEvidence, type SealedEvidence } from "./wordSignature";

/** A revision frozen as the exact bytes that were agreed. */
export interface SealedSnapshot {
  /** The document as canonical JSON. Load it with `JSON.parse`; verify it as is. */
  content: string;
  /** `sha256:<hex>` over `content` — what was agreed. */
  contentHash: string;
  /** The signer fields in `content`, taken from the same bytes as the hash. */
  fields: SignerFieldDescriptor[];
  /**
   * What the file the revision was imported from showed — its document id
   * and Word signatures — when the host gave it. Kept beside the content, not
   * in `contentHash`: the hash is what was agreed, and each signature's
   * `fileHash` names the file.
   */
  evidence?: SealedEvidence;
}

/** Why a document could not be sealed. */
export type SealRefusal =
  /** A required field's role has nobody assigned. */
  | { reason: "unassigned-roles"; missing: string[] }
  /** A role was assigned that no field carries — its field was removed after the invitation. */
  | { reason: "unknown-roles"; unknown: string[] }
  /** Suggestions are still open; a signer would agree to wording not yet decided. */
  | { reason: "pending-tracked-changes"; count: number }
  /** Text the author fills still shows its prompt; a signer would agree to a blank. */
  | { reason: "unfilled-fields"; prompts: string[] }
  /**
   * Signer fields with no id, no role, or another field's id — nobody could
   * be asked to complete them, or their values would land in each other.
   */
  | { reason: "unidentified-fields"; count: number }
  /**
   * Signer fields in a header, a footer or another part kept beside the body
   * — the signing view completes fields in the body only.
   */
  | { reason: "fields-outside-body"; count: number }
  /**
   * A role's required date signed with no required field of that role whose
   * completion is signing — nothing might ever date it, and the record would
   * show it blank.
   */
  | { reason: "dates-without-signature"; roles: string[] }
  /**
   * `evidence` holds Word signatures that came with other content: the
   * document was changed after the import, or the evidence is another
   * file's. Sealed, it would vouch for signatures on terms no one signed.
   */
  | { reason: "evidence-of-other-content" }
  /** One of the host's own checks refused — a signing order, an approval, anything Scrivr cannot know. */
  | HostSealRefusal;

/** A refusal from a check the host runs; `code` is the host's own. */
export interface HostSealRefusal {
  reason: "host";
  code: string;
  message: string;
}

/** What a host's check is shown: the document, and the signer fields it would seal. */
export interface SealCheckSubject {
  doc: PmNode;
  fields: readonly SignerFieldDescriptor[];
  assignedRoles: readonly string[];
}

/** A host's check on a seal: a refusal, or `null` to let it through. */
export type SealCheck = (subject: SealCheckSubject) => HostSealRefusal | null | Promise<HostSealRefusal | null>;

export type SnapshotResult = { ok: true; snapshot: SealedSnapshot } | { ok: false; refusal: SealRefusal };

export interface CreateSnapshotOptions {
  /** Role names the host has mapped to people — never the people. */
  assignedRoles: readonly string[];
  /**
   * The host's own checks. `before` run ahead of Scrivr's, `after` only once
   * Scrivr's have passed; the first refusal stops the seal. Each sees the
   * same reading of the document the snapshot is taken from.
   */
  checks?: { before?: readonly SealCheck[]; after?: readonly SealCheck[] };
  /**
   * The editor's field kinds (`fieldKindsOf`): what a kind declares — a
   * signature line, a date signed — decides what a seal checks, so a host's
   * own kinds are checked as the signing view will treat them.
   */
  kinds: FieldKinds;
  /**
   * What the file the document was imported from showed, as `importDocx`
   * returns it (`documentId`, `wordSignatures`), to seal beside the fields.
   * Its signatures must have come with this very content.
   */
  evidence?: ImportedFileEvidence;
}

async function hostRefusal(checks: readonly SealCheck[] | undefined, subject: SealCheckSubject): Promise<HostSealRefusal | null> {
  for (const check of checks ?? []) {
    const refusal = await check(subject);
    if (refusal) return refusal;
  }
  return null;
}

/**
 * JSON with object keys sorted and no whitespace, so one document always
 * gives one byte string. Key order is UTF-16 code-unit order and numbers are
 * JavaScript's shortest form — the rules of RFC 8785 for the values a
 * document holds.
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

async function sha256(bytes: Uint8Array): Promise<string> {
  // A copy owns a plain ArrayBuffer, which is what `digest` accepts.
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return `sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const TRACKED_MARKS = new Set(["trackedInsert", "trackedDelete"]);

/**
 * The parts of a document kept in its attributes — headers, footers — each a
 * document of its own, read with the body's schema. A seal checks them as it
 * does the body: the hash covers them, so what they hold is agreed too.
 */
function partsBesideBody(doc: PmNode): PmNode[] {
  const parts: PmNode[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (value === null || typeof value !== "object") return;
    if ("type" in value && value.type === "doc" && "content" in value) {
      parts.push(doc.type.schema.nodeFromJSON(value));
      return;
    }
    Object.values(value).forEach(visit);
  };
  visit(doc.attrs);
  return parts;
}

/** Every open suggestion, by id — on a node's or mark's `dataTracked`, or a tracked mark. */
function pendingChanges(docs: readonly PmNode[]): number {
  const ids = new Set<string>();
  const record = (tracked: unknown, fallback: string) => {
    for (const entry of [tracked].flat()) {
      if (entry === null || typeof entry !== "object") continue;
      const id = "id" in entry && typeof entry.id === "string" ? entry.id : fallback;
      ids.add(id);
    }
  };
  docs.forEach((doc, part) => doc.descendants((node, pos) => {
    record(node.attrs["dataTracked"], `node@${part}:${pos}`);
    for (const mark of node.marks) {
      record(mark.attrs["dataTracked"], `mark@${part}:${pos}`);
      if (TRACKED_MARKS.has(mark.type.name) && !mark.attrs["dataTracked"]) ids.add(`mark@${part}:${pos}`);
    }
    return true;
  }));
  return ids.size;
}

/** The prompts of author text fields still showing them, one per field. */
function unfilledPrompts(docs: readonly PmNode[]): string[] {
  const prompts = new Map<string, string>();
  for (const doc of docs) doc.descendants((node) => {
    for (const mark of node.marks) {
      const { nodeId, prompt, placeholder } = mark.attrs;
      if (mark.type.name === "fieldRange" && placeholder === true) prompts.set(String(nodeId), String(prompt));
    }
    return true;
  });
  return [...prompts.values()];
}

/** Every field a signer fills in `doc`, identified or not. */
function signerFields(doc: PmNode): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === "field" && node.attrs["fill"] === "signer") count++;
    return true;
  });
  return count;
}

/** Signer fields that lack an id or a role, or repeat an earlier field's id. */
function unidentifiedFields(doc: PmNode): number {
  const ids = new Set<string>();
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name !== "field" || node.attrs["fill"] !== "signer") return true;
    const { nodeId, role } = node.attrs;
    if (typeof nodeId !== "string" || typeof role !== "string" || ids.has(nodeId)) count++;
    else ids.add(nodeId);
    return false;
  });
  return count;
}

function roleRefusal(fields: readonly SignerFieldDescriptor[], assigned: readonly string[]): SealRefusal | null {
  const roles = new Set(fields.map((f) => f.role));
  const missing = [...new Set(fields.filter((f) => f.required && !assigned.includes(f.role)).map((f) => f.role))];
  if (missing.length > 0) return { reason: "unassigned-roles", missing };
  const unknown = assigned.filter((role) => !roles.has(role));
  if (unknown.length > 0) return { reason: "unknown-roles", unknown };
  return null;
}

/**
 * Roles with a required field dated when they sign, and no required field
 * whose completion is their signing — an optional signature may never come.
 */
function rolesDatedWithoutSigning(fields: readonly SignerFieldDescriptor[], kinds: FieldKinds): string[] {
  const signs = new Set(fields.filter((f) => f.required && isSigningKind(kinds, f.kind)).map((f) => f.role));
  return [...new Set(fields.filter((f) => f.required && isDatedWhenSigned(kinds, f.kind) && !signs.has(f.role)).map((f) => f.role))];
}

/**
 * Freeze a document into a snapshot and its hash. The manifest of fields and
 * the hash come from one reading of one document: checked separately, a field
 * added between the check and the freeze would leave a signer out.
 *
 * Rejects, rather than refusing, when a host check throws, a header or
 * footer holds content this editor's schema cannot read, or a certificate's
 * `der` in `evidence` is not bytes: a seal no one could check is no seal.
 */
export async function createSnapshot(
  doc: PmNode,
  { assignedRoles, checks, kinds, evidence }: CreateSnapshotOptions,
): Promise<SnapshotResult> {
  // Read first, so evidence that can't be sealed rejects before any host check runs.
  const sealedEvidence = evidence === undefined ? undefined : sealEvidence(evidence);
  const fields = listSignerFields(doc);
  const subject: SealCheckSubject = { doc, fields, assignedRoles };
  const before = await hostRefusal(checks?.before, subject);
  if (before) return { ok: false, refusal: before };
  const parts = partsBesideBody(doc);
  const count = pendingChanges([doc, ...parts]);
  if (count > 0) return { ok: false, refusal: { reason: "pending-tracked-changes", count } };
  const prompts = unfilledPrompts([doc, ...parts]);
  if (prompts.length > 0) return { ok: false, refusal: { reason: "unfilled-fields", prompts } };
  const outside = parts.reduce((n, part) => n + signerFields(part), 0);
  if (outside > 0) return { ok: false, refusal: { reason: "fields-outside-body", count: outside } };
  const unidentified = unidentifiedFields(doc);
  if (unidentified > 0) return { ok: false, refusal: { reason: "unidentified-fields", count: unidentified } };
  const undated = rolesDatedWithoutSigning(fields, kinds);
  if (undated.length > 0) return { ok: false, refusal: { reason: "dates-without-signature", roles: undated } };
  const content = canonicalJson(doc.toJSON());
  const contentHash = await hashContent(content);
  if (sealedEvidence && !(await cameWith(sealedEvidence, doc, contentHash))) {
    return { ok: false, refusal: { reason: "evidence-of-other-content" } };
  }
  const refusal = roleRefusal(fields, assignedRoles);
  if (refusal) return { ok: false, refusal };
  const after = await hostRefusal(checks?.after, subject);
  if (after) return { ok: false, refusal: after };
  return { ok: true, snapshot: sealedEvidence === undefined ? { content, contentHash, fields } : { content, contentHash, fields, evidence: sealedEvidence } };
}

/**
 * Whether every signature in `evidence` came with `doc`. An editor keeps an
 * empty line after a last heading, list or table for the caret, which is not
 * a change anyone made to what was signed.
 */
async function cameWith(evidence: SealedEvidence, doc: PmNode, contentHash: string): Promise<boolean> {
  const others = evidence.wordSignatures.filter((signature) => signature.contentHash !== contentHash);
  if (others.length === 0) return true;
  const last = doc.lastChild;
  const isPlainEmptyLine = last?.type.name === "paragraph" && last.eq(last.type.create({ nodeId: last.attrs["nodeId"] }));
  const before = doc.childCount > 1 ? doc.child(doc.childCount - 2) : null;
  if (!last || !before || !isPlainEmptyLine || before.type === last.type) return false;
  const without = await contentHashOf(doc.copy(doc.content.cut(0, doc.content.size - last.nodeSize)));
  return others.every((signature) => signature.contentHash === without);
}

const hashContent = (content: string): Promise<string> => sha256(new TextEncoder().encode(content));

/**
 * The hash a snapshot of `doc` would carry, without the checks a seal makes —
 * for telling whether a document still is what was sealed.
 */
export function contentHashOf(doc: PmNode): Promise<string> {
  return hashContent(canonicalJson(doc.toJSON()));
}

/** Whether `content` is still the snapshot `contentHash` was taken of. */
export async function verifySnapshot(content: string, contentHash: string): Promise<boolean> {
  return (await hashContent(content)) === contentHash;
}

/** Hash exported bytes — the executed PDF, which records what was displayed. */
export function hashArtifact(bytes: Uint8Array): Promise<string> {
  return sha256(bytes);
}

/**
 * A snapshot's document object, to open in an editor: copied, not cast —
 * content is untrusted until parsed. Throws when it is not a JSON object;
 * whether it is a valid document is the editor's to say as it opens it.
 */
export function snapshotDocument(content: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(content);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("A snapshot's content is a document object");
  return Object.fromEntries(Object.entries(parsed));
}
