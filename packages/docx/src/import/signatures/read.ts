/**
 * Each Word signature in a `.docx`, read as evidence (ECMA-376 Part 2 §13).
 * The package points to an origin part, whose relationships point to one
 * XML-DSig part per signature. Office adds `SignatureInfoV1`, naming the
 * signature line signed by its GUID (`SetupID`) and what the signer typed.
 *
 * Reading does not check a signature; `checkWordSignature` does, on the very
 * elements read here: were the two to parse the part apart, markup they read
 * differently could show details no one signed under an intact signature.
 */

import { readSigningMoment, type DocxDiagnostic, type WordSignatureCertificate, type WordSignatureEvidence } from "@scrivr/core";
import { contentTypes, relatedParts, relationshipsPartOf, type DocxPackageReader } from "../opc";
import { fromBase64 } from "./base64";
import { XmlRefused, descendantsNamed, isNamed, parseXml, textOf, type XmlElement } from "./c14n";
import { readCertificate } from "./certificate";

export const DSIG = "http://www.w3.org/2000/09/xmldsig#";

export const ORIGIN_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin";
export const SIGNATURE_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature";
const SIGNATURE_CONTENT_TYPE = "application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml";

/** The details read from a signature besides its certificate, by local name; each must be one it signs. */
export const REPORTED_DETAILS = ["SetupID", "SignatureText", "SignatureImage", "SignatureTime"] as const;

/** A signature as the file states it, and the element it was read from, to check. */
export interface WordSignatureReading extends Pick<WordSignatureEvidence, "part" | "fieldId" | "signedAt" | "signerText" | "certificate"> {
  /** The signer's picture as base64: it fills the field rather than being evidence. */
  readonly signatureImage: string | null;
  readonly element: XmlElement;
}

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
      if ("problem" in signature) {
        warn({
          code: "word-signature-unreadable",
          message: `The Word signature in ${part} is not returned: ${signature.problem}`,
        });
        continue;
      }
      const { element } = signature;
      signatureParts.add(part).add(relationshipsPartOf(part));
      const setupId = detail(element, "SetupID");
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
        signedAt: isoTimestamp(signingTime(element)),
        signerText: detail(element, "SignatureText"),
        signatureImage: detail(element, "SignatureImage")?.replace(/\s+/g, "") ?? null,
        // Word lists the signer's certificate first, then any chain; checking the signature makes sure it is this one.
        certificate: certificateOf(text(descendantsNamed(element, "X509Certificate")[0])),
        element,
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

function signatureIn(xml: string | undefined): { element: XmlElement } | { problem: string } {
  if (xml === undefined) return { problem: "the part is missing" };
  try {
    const element = parseXml(xml);
    return isNamed(element, DSIG, "Signature") ? { element } : { problem: "the part is not an XML-DSig signature" };
  } catch (err) {
    if (err instanceof XmlRefused) return { problem: `the part can't be read: ${err.message}` };
    throw err;
  }
}

const detail = (signature: XmlElement, name: (typeof REPORTED_DETAILS)[number]): string | null =>
  text(descendantsNamed(signature, name)[0]);

function signingTime(signature: XmlElement): string | null {
  const name = "SignatureTime" satisfies (typeof REPORTED_DETAILS)[number];
  const [time] = descendantsNamed(signature, name);
  return time ? text(descendantsNamed(time, "Value")[0]) : null;
}

/** An element's text, trimmed; blank or absent is `null`. */
function text(el: XmlElement | undefined): string | null {
  const value = el ? textOf(el).trim() : "";
  return value === "" ? null : value;
}

/** Word writes `YYYY-MM-DDThh:mm:ssTZD`; anything that names no real moment, or only a day, is `null`. */
function isoTimestamp(value: string | null): string | null {
  const moment = value === null ? null : readSigningMoment(value);
  return moment?.time ? new Date(moment.at).toISOString() : null;
}

/** The certificate a signature carries as base64 DER. */
function certificateOf(base64: string | null): WordSignatureCertificate | null {
  const der = base64 === null ? null : fromBase64(base64);
  return der && readCertificate(der);
}
