/**
 * The fields of an X.509 certificate a Word signature's evidence names:
 * subject, issuer, serial number and validity (RFC 5280 §4.1), and the public
 * key it verifies with. Read with a small DER reader of its own; a full X.509
 * library is far larger than the few fields needed.
 */

import type { WordSignatureCertificate } from "@scrivr/core";

interface Tlv {
  readonly tag: number;
  readonly value: Uint8Array;
  /** The whole element: tag, length and value. */
  readonly raw: Uint8Array;
  /** Where the next element starts, in the buffer it was read from. */
  readonly end: number;
}

/** One DER element at `offset`. Only definite lengths exist in DER. */
function readTlv(bytes: Uint8Array, offset: number): Tlv {
  if (offset + 2 > bytes.length) throw new Error("truncated element");
  const tag = bytes[offset]!;
  if ((tag & 0x1f) === 0x1f) throw new Error("multi-byte tags are not used in a certificate's fields");
  let length = bytes[offset + 1]!;
  let start = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 4 || start + count > bytes.length) throw new Error("bad length");
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[start + i]!;
    start += count;
  }
  const end = start + length;
  if (end > bytes.length) throw new Error("element runs past its parent");
  return { tag, value: bytes.subarray(start, end), raw: bytes.subarray(offset, end), end };
}

/** The elements a constructed value holds, in order. */
function children(value: Uint8Array): Tlv[] {
  const out: Tlv[] = [];
  for (let offset = 0; offset < value.length; ) {
    const tlv = readTlv(value, offset);
    out.push(tlv);
    offset = tlv.end;
  }
  return out;
}

const SEQUENCE = 0x30;
const SET = 0x31;
const INTEGER = 0x02;
const OBJECT_IDENTIFIER = 0x06;
const UTC_TIME = 0x17;
const GENERALIZED_TIME = 0x18;
/** `[0] EXPLICIT Version`, present on every v2 and v3 certificate. */
const VERSION_TAG = 0xa0;

function expectTag(tlv: Tlv | undefined, tag: number, what: string): Tlv {
  if (tlv?.tag !== tag) throw new Error(`expected ${what}`);
  return tlv;
}

/** What a certificate says, after its optional version: serial, signature algorithm, issuer, validity, subject, public key. */
function certificateFields(der: Uint8Array): Tlv[] {
  const certificate = expectTag(readTlv(der, 0), SEQUENCE, "Certificate");
  if (certificate.end !== der.length) throw new Error("bytes follow the certificate");
  const [tbs] = children(certificate.value);
  const fields = children(expectTag(tbs, SEQUENCE, "TBSCertificate").value);
  return fields[0]?.tag === VERSION_TAG ? fields.slice(1) : fields;
}

/** The certificate's fields, or `null` when `der` is not a certificate this reader can read. */
export function readCertificate(der: Uint8Array): WordSignatureCertificate | null {
  try {
    const [serialNumber, , issuerName, validity, subjectName] = certificateFields(der);
    const serial = expectTag(serialNumber, INTEGER, "serialNumber");
    const issuer = expectTag(issuerName, SEQUENCE, "issuer");
    const [notBefore, notAfter] = children(expectTag(validity, SEQUENCE, "validity").value);
    const subject = expectTag(subjectName, SEQUENCE, "subject");
    return {
      subject: distinguishedName(subject.value),
      issuer: distinguishedName(issuer.value),
      serialNumber: hex(serial.value[0] === 0 && serial.value.length > 1 ? serial.value.subarray(1) : serial.value).toUpperCase(),
      notBefore: isoTime(notBefore),
      notAfter: isoTime(notAfter),
      der: der.slice(),
    };
  } catch {
    // The file is untrusted: anything in it that is not a readable certificate is no certificate.
    return null;
  }
}

/**
 * The certificate's `SubjectPublicKeyInfo`, whole, as Web Crypto imports a
 * key (`"spki"`); `null` when `der` is not a certificate this reader can read.
 */
export function subjectPublicKeyInfo(der: Uint8Array): Uint8Array | null {
  try {
    return expectTag(certificateFields(der)[5], SEQUENCE, "subjectPublicKeyInfo").raw;
  } catch {
    return null;
  }
}

/** A `Time` as an ISO timestamp. UTCTime's two-digit year means 1950–2049 (RFC 5280 §4.1.2.5.1). */
function isoTime(tlv: Tlv | undefined): string {
  const text = tlv ? latin1(tlv.value) : "";
  const match =
    tlv?.tag === UTC_TIME
      ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text)
      : tlv?.tag === GENERALIZED_TIME
        ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text)
        : null;
  if (!match) throw new Error("expected a Time in DER's form");
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  if (year === undefined || month === undefined || day === undefined || hour === undefined || minute === undefined || second === undefined) {
    throw new Error("expected a Time in DER's form");
  }
  const fullYear = tlv?.tag === UTC_TIME ? (year < 50 ? 2000 + year : 1900 + year) : year;
  const instant = utcInstant(fullYear, month, day, hour, minute, second);
  if (instant === null) throw new Error("the Time names no real moment");
  return instant;
}

/**
 * The UTC moment these calendar parts name, or `null` when they name none:
 * `Date` would roll a 30 February over into a real date the file never stated.
 */
function utcInstant(year: number, month: number, day: number, hour: number, minute: number, second: number): string | null {
  const moment = new Date(0);
  moment.setUTCFullYear(year, month - 1, day);
  moment.setUTCHours(hour, minute, second);
  const real =
    moment.getUTCFullYear() === year &&
    moment.getUTCMonth() === month - 1 &&
    moment.getUTCDate() === day &&
    moment.getUTCHours() === hour &&
    moment.getUTCMinutes() === minute &&
    moment.getUTCSeconds() === second;
  return real ? moment.toISOString() : null;
}

/** RFC 4514's attribute type names, and the few more Windows shows; any other is its dotted OID. */
const ATTRIBUTE_NAMES: Readonly<Record<string, string>> = {
  "2.5.4.3": "CN",
  "2.5.4.4": "SN",
  "2.5.4.5": "SERIALNUMBER",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.9": "STREET",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
  "2.5.4.12": "T",
  "2.5.4.42": "G",
  "1.2.840.113549.1.9.1": "E",
  "0.9.2342.19200300.100.1.1": "UID",
  "0.9.2342.19200300.100.1.25": "DC",
};

/** A `Name` as RFC 4514 writes it: the most specific RDN first, multi-valued RDNs joined by `+`. */
function distinguishedName(value: Uint8Array): string {
  return children(value)
    .map((rdn) =>
      children(expectTag(rdn, SET, "RelativeDistinguishedName").value)
        .map((pair) => {
          const [type, attributeValue] = children(expectTag(pair, SEQUENCE, "AttributeTypeAndValue").value);
          const oid = objectIdentifier(expectTag(type, OBJECT_IDENTIFIER, "AttributeType").value);
          if (!attributeValue) throw new Error("expected AttributeValue");
          const name = ATTRIBUTE_NAMES[oid];
          const text = name ? directoryString(attributeValue) : null;
          // A type with no name, or a value with no text form, is written as its DER in hex (RFC 4514 §2.4).
          return name && text !== null ? `${name}=${escapeValue(text)}` : `${oid}=#${hex(attributeValue.raw)}`;
        })
        .join("+"),
    )
    .reverse()
    .join(",");
}

function objectIdentifier(value: Uint8Array): string {
  if (value.length === 0 || (value[value.length - 1]! & 0x80) !== 0) throw new Error("bad OID");
  const arcs: number[] = [];
  let arc = 0;
  for (const byte of value) {
    arc = arc * 128 + (byte & 0x7f);
    if (byte & 0x80) continue;
    arcs.push(arc);
    arc = 0;
  }
  const first = arcs.shift() ?? 0;
  const head = first < 40 ? [0, first] : first < 80 ? [1, first - 40] : [2, first - 80];
  return [...head, ...arcs].join(".");
}

/** The text of a string-typed value, or `null` for a type that is not text or does not decode. */
function directoryString(tlv: Tlv): string | null {
  switch (tlv.tag) {
    case 0x0c: // UTF8String
      return decoded("utf-8", tlv.value);
    case 0x13: // PrintableString
    case 0x16: // IA5String
    case 0x14: // TeletexString, read as Latin-1, as most readers do
      return latin1(tlv.value);
    case 0x1e: // BMPString
      return decoded("utf-16be", tlv.value);
    default:
      return null;
  }
}

function decoded(encoding: "utf-8" | "utf-16be", bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Characters that would break a line, or change the direction text reads in, where the name is printed. */
const UNPRINTABLE = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

/** RFC 4514 §2.4: escape what would split the name apart or be lost at its ends, and what must not reach a printed record. */
function escapeValue(text: string): string {
  const escaped = text
    .replace(/[\\,+"<>;]/g, (c) => `\\${c}`)
    .replace(UNPRINTABLE, (c) => hex(new TextEncoder().encode(c)).toUpperCase().replace(/../g, "\\$&"))
    .replace(/^[ #]/, (c) => `\\${c}`);
  // A lone space is already escaped as the leading one.
  return text.length > 1 ? escaped.replace(/ $/, "\\ ") : escaped;
}

const latin1 = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
