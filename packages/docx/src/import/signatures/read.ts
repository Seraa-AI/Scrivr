/**
 * Each Word signature in a `.docx`, read as evidence (ECMA-376 Part 2 §13).
 * The package points to an origin part, whose relationships point to one
 * XML-DSig part per signature. Office adds `SignatureInfoV1`, naming the
 * signature line signed by its GUID (`SetupID`) and what the signer typed.
 *
 * Reading does not check a signature; `checkWordSignature` does.
 */

import type { DocxDiagnostic, WordSignatureCertificate, WordSignatureEvidence } from "@scrivr/core";
import { relatedParts, relationshipDamage, relationshipsPartOf } from "../opc";
import { parseOoxmlOrNull, stripNamespace, textContent, type OoxmlElement } from "../xml";
import { readCertificate } from "./certificate";
import { utcInstant } from "./time";

const ORIGIN_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin";
const SIGNATURE_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature";

/**
 * A signature as the file states it; the import adds what checking it found,
 * and the hash of the file. `signatureImage` is the signer's picture as
 * base64, which fills the field rather than being evidence.
 */
export type WordSignatureReading = Omit<WordSignatureEvidence, "fileHash" | "status" | "uncoveredParts"> & {
  readonly signatureImage: string | null;
};

export interface WordSignatureReadings {
  readonly signatures: WordSignatureReading[];
  /** The parts that make up the package's signatures: each origin, each signature, and their relationships. */
  readonly signatureParts: ReadonlySet<string>;
}

export interface WordSignatureSources {
  readonly readText: (path: string) => string | undefined;
  /** Field ids by their signature line's GUID, in upper case (`importedSignatureLines`). */
  readonly fieldIdsBySignatureLine: ReadonlyMap<string, string>;
  readonly warn: (diagnostic: Omit<DocxDiagnostic, "level">) => void;
}

/** The file's signatures in the order its origin lists them, each once; none for a file nobody signed. */
export function readWordSignatures(sources: WordSignatureSources): WordSignatureReadings {
  const readings: WordSignatureReading[] = [];
  // Only parts that are what the relationships call them count as the signatures' own:
  // a relationship added after signing is not, and must not hide a part from `uncoveredParts`.
  const signatureParts = new Set<string>();
  const seen = new Set<string>();
  // A damaged relationship hides a signature from the walk below, so it is reported, not passed over.
  const reportDamage = (sourcePart: string, typeUri: string) => {
    const damage = relationshipDamage(sources.readText, sourcePart, typeUri);
    if (damage !== undefined) {
      sources.warn({ code: "word-signature-unreadable", message: `A Word signature may be missing: ${damage}` });
    }
  };
  reportDamage("", ORIGIN_RELATIONSHIP);
  // Two relationships may name one origin; its own relationships are read once.
  for (const origin of new Set(relatedParts(sources.readText, "", ORIGIN_RELATIONSHIP))) {
    reportDamage(origin, SIGNATURE_RELATIONSHIP);
    // The origin part holds nothing; its relationships are what point to the signatures.
    if (sources.readText(origin) === "") signatureParts.add(origin).add(relationshipsPartOf(origin));
    for (const part of relatedParts(sources.readText, origin, SIGNATURE_RELATIONSHIP)) {
      if (seen.has(part)) continue;
      seen.add(part);
      const signature = signatureIn(sources.readText(part));
      if (!signature) {
        sources.warn({
          code: "word-signature-unreadable",
          message: `The Word signature in ${part} is missing or could not be read as a signature; it is not returned`,
        });
        continue;
      }
      signatureParts.add(part).add(relationshipsPartOf(part));
      const setupId = text(descendant(signature, "SetupID"));
      const fieldId = setupId === null ? null : (sources.fieldIdsBySignatureLine.get(setupId.toUpperCase()) ?? null);
      if (fieldId === null) {
        sources.warn({
          code: "word-signature-not-on-field",
          message: `The Word signature in ${part} is not on a Scrivr field's signature line; it is returned with no field`,
        });
      }
      readings.push({
        part,
        fieldId,
        signedAt: isoTimestamp(text(descendant(descendant(signature, "SignatureTime"), "Value"))),
        signerText: text(descendant(signature, "SignatureText")),
        signatureImage: text(descendant(signature, "SignatureImage"))?.replace(/\s+/g, "") ?? null,
        // Word lists the signer's certificate first, then any chain; checking the signature makes sure it is this one.
        certificate: certificateOf(text(descendant(signature, "X509Certificate"))),
      });
    }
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

const W3C_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|([+-])(\d{2}):(\d{2}))$/;

/** Word writes `YYYY-MM-DDThh:mm:ssTZD`; anything that names no real moment is `null`. */
function isoTimestamp(value: string | null): string | null {
  const match = value === null ? null : W3C_DATE_TIME.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = "0", fraction = "", zone, sign, zoneHours, zoneMinutes] = match;
  const offset = zone === "Z" ? 0 : (sign === "-" ? -1 : 1) * (Number(zoneHours) * 60 + Number(zoneMinutes));
  const instant = utcInstant(Number(year), Number(month), Number(day), Number(hour), Number(minute), Number(second), offset);
  if (instant === null) return null;
  const milliseconds = fraction === "" ? 0 : Math.floor(Number(fraction) * 1000);
  return new Date(Date.parse(instant) + milliseconds).toISOString();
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
