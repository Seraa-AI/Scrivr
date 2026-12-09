/**
 * Each Word signature in a `.docx`, read as evidence (ECMA-376 Part 2 §13).
 * The package points to an origin part, whose relationships point to one
 * XML-DSig part per signature. Office adds `SignatureInfoV1`, naming the
 * signature line signed by its GUID (`SetupID`) and what the signer typed.
 *
 * Nothing here checks a signature; every one is returned `"unchecked"`.
 */

import type { DocxDiagnostic, WordSignatureEvidence, WordSignatureStatus } from "@scrivr/core";
import { relatedParts } from "../opc";
import { stripNamespace } from "../parser";
import { parseOoxml, textContent, type OoxmlElement } from "../xml";
import { readCertificate } from "./certificate";

const ORIGIN_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin";
const SIGNATURE_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature";

const UNCHECKED: WordSignatureStatus = { kind: "unchecked", reason: "Scrivr does not verify Word signatures yet" };

export interface WordSignatureSources {
  readonly readText: (path: string) => string | undefined;
  /** Field ids by their signature line's GUID, in upper case. */
  readonly signatureLines: Readonly<Record<string, string>>;
  /** `hashArtifact` of the imported bytes. */
  readonly fileHash: string;
  readonly warn: (diagnostic: Omit<DocxDiagnostic, "level">) => void;
}

/** The file's signatures in the order its origin lists them; none for a file nobody signed. */
export function readWordSignatures(sources: WordSignatureSources): WordSignatureEvidence[] {
  const evidence: WordSignatureEvidence[] = [];
  for (const origin of relatedParts(sources.readText, "", ORIGIN_RELATIONSHIP)) {
    for (const part of relatedParts(sources.readText, origin, SIGNATURE_RELATIONSHIP)) {
      const signature = parseSignature(sources.readText(part));
      if (!signature) {
        sources.warn({
          code: "word-signature-unreadable",
          message: `The Word signature in ${part} is not readable XML; it is not returned`,
        });
        continue;
      }
      const setupId = text(descendant(signature, "SetupID"));
      const fieldId = setupId === null ? null : (sources.signatureLines[setupId.toUpperCase()] ?? null);
      if (fieldId === null) {
        sources.warn({
          code: "word-signature-not-on-field",
          message: `The Word signature in ${part} is not on a Scrivr field's signature line; it is returned with no field`,
        });
      }
      evidence.push({
        part,
        fieldId,
        signedAt: isoTimestamp(text(descendant(descendant(signature, "SignatureTime"), "Value"))),
        signerText: text(descendant(signature, "SignatureText")),
        certificate: certificateOf(text(descendant(signature, "X509Certificate"))),
        status: UNCHECKED,
        fileHash: sources.fileHash,
      });
    }
  }
  return evidence;
}

function parseSignature(xml: string | undefined): OoxmlElement | null {
  if (xml === undefined) return null;
  try {
    const root = parseOoxml(xml);
    return root && stripNamespace(root.name) === "Signature" ? root : null;
  } catch {
    return null;
  }
}

/** The first element named `localName` under `el`, whatever prefix its writer gave it. */
function descendant(el: OoxmlElement | null, localName: string): OoxmlElement | null {
  if (!el) return null;
  for (const child of el.children) {
    if (typeof child === "string") continue;
    if (stripNamespace(child.name) === localName) return child;
    const found = descendant(child, localName);
    if (found) return found;
  }
  return null;
}

/** An element's text, trimmed; blank or absent is `null`. */
function text(el: OoxmlElement | null): string | null {
  const value = el ? textContent(el).trim() : "";
  return value === "" ? null : value;
}

/** Word writes `YYYY-MM-DDThh:mm:ssTZD`; anything that is not a time is `null`. */
function isoTimestamp(value: string | null): string | null {
  if (value === null || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

/** The certificate a signature carries as base64 DER, which XML may wrap across lines. */
function certificateOf(base64: string | null): WordSignatureEvidence["certificate"] {
  if (base64 === null) return null;
  let binary: string;
  try {
    binary = atob(base64.replace(/\s+/g, ""));
  } catch {
    return null;
  }
  return readCertificate(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}
