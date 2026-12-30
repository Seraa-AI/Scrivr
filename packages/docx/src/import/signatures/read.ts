/**
 * Each Word signature in a `.docx`, read as evidence (ECMA-376 Part 2 §13).
 * The package points to an origin part, whose relationships point to one
 * XML-DSig part per signature. Office adds `SignatureInfoV1`, naming the
 * signature line signed by its GUID (`SetupID`) and what the signer typed.
 *
 * Reading does not check a signature; `checkWordSignature` does.
 */

import { readSigningMoment, type DocxDiagnostic, type WordSignatureCertificate, type WordSignatureEvidence } from "@scrivr/core";
import { contentTypes, relatedParts, relationshipsPartOf, type DocxPackageReader } from "../opc";
import { parseOoxmlOrNull, stripNamespace, textContent, type OoxmlElement } from "../xml";
import { readCertificate } from "./certificate";

const ORIGIN_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin";
const SIGNATURE_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature";
const SIGNATURE_CONTENT_TYPE = "application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml";

/** A signature as the file states it; the import adds what checking it found, and the hash of the file. */
export type WordSignatureReading = Omit<WordSignatureEvidence, "fileHash" | "status" | "uncoveredParts">;

export interface WordSignatureReadings {
  readonly signatures: WordSignatureReading[];
  /** The parts that make up the package's signatures: each origin, each signature, and their relationships. */
  readonly signatureParts: ReadonlySet<string>;
}

export interface WordSignatureSources {
  readonly pkg: DocxPackageReader;
  /** Field ids by their signature line's GUID, in upper case (`importedSignatureLines`). */
  readonly fieldIdsBySignatureLine: ReadonlyMap<string, string>;
  readonly warn: (diagnostic: Omit<DocxDiagnostic, "level">) => void;
}

/** The file's signatures in the order its origin lists them, each once; none for a file nobody signed. */
export function readWordSignatures(sources: WordSignatureSources): WordSignatureReadings {
  const { pkg, warn } = sources;
  const readText = (path: string) => pkg.readText(path);
  const readings: WordSignatureReading[] = [];
  const reached = new Set<string>();
  // Only parts that are what the relationships call them count as the signatures' own:
  // a relationship added after signing is not, and must not hide a part from `uncoveredParts`.
  const signatureParts = new Set<string>();
  // A damaged relationship can hide a signature, so it is reported, not passed over.
  const follow = (sourcePart: string, typeUri: string): ReadonlySet<string> => {
    const { parts, damage } = relatedParts(readText, sourcePart, typeUri);
    if (damage !== null) warn({ code: "word-signature-unreadable", message: `A Word signature may be missing: ${damage}` });
    return new Set(parts);
  };
  for (const origin of follow("", ORIGIN_RELATIONSHIP)) {
    // The origin part holds nothing; its relationships are what point to the signatures.
    if (readText(origin) === "") signatureParts.add(origin).add(relationshipsPartOf(origin));
    for (const part of follow(origin, SIGNATURE_RELATIONSHIP)) {
      if (reached.has(part)) continue;
      reached.add(part);
      const signature = signatureIn(readText(part));
      if (!signature) {
        warn({
          code: "word-signature-unreadable",
          message: `The Word signature in ${part} is missing or could not be read as a signature; it is not returned`,
        });
        continue;
      }
      signatureParts.add(part).add(relationshipsPartOf(part));
      const setupId = text(descendant(signature, "SetupID"));
      const fieldId = setupId === null ? null : (sources.fieldIdsBySignatureLine.get(setupId.toUpperCase()) ?? null);
      if (fieldId === null) {
        warn({
          code: "word-signature-not-on-field",
          message: `The Word signature in ${part} is not on a Scrivr field's signature line; it is returned with no field`,
        });
      }
      readings.push({
        part,
        fieldId,
        signedAt: isoTimestamp(text(descendant(descendant(signature, "SignatureTime"), "Value"))),
        signerText: text(descendant(signature, "SignatureText")),
        // Word lists the signer's certificate first, then any chain; checking the signature makes sure it is this one.
        certificate: certificateOf(text(descendant(signature, "X509Certificate"))),
      });
    }
  }
  const typeOf = contentTypes(readText);
  for (const part of pkg.list()) {
    if (reached.has(part) || typeOf(part)?.toLowerCase() !== SIGNATURE_CONTENT_TYPE) continue;
    warn({
      code: "word-signature-unreadable",
      message: `The file holds a Word signature in ${part}, but nothing in the package points to it; it is not returned`,
    });
  }
  return { signatures: readings, signatureParts };
}

function signatureIn(xml: string | undefined): OoxmlElement | null {
  const root = parseOoxmlOrNull(xml);
  return root && stripNamespace(root.name) === "Signature" ? root : null;
}

/**
 * The first element named `localName` under `el`, whatever prefix its writer
 * gave it. Unlike `findDescendant`, it matches by local name and does not
 * mark what it reads, since a signature part is not document content.
 */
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

/** Word writes `YYYY-MM-DDThh:mm:ssTZD`; anything that names no real moment, or only a day, is `null`. */
function isoTimestamp(value: string | null): string | null {
  const moment = value === null ? null : readSigningMoment(value);
  return moment?.time ? new Date(moment.at).toISOString() : null;
}

/** The certificate a signature carries as base64 DER, which XML may wrap across lines. */
function certificateOf(base64: string | null): WordSignatureCertificate | null {
  if (base64 === null) return null;
  let binary: string;
  try {
    binary = atob(base64.replace(/\s+/g, ""));
  } catch {
    return null;
  }
  return readCertificate(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}
