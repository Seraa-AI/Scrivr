/**
 * Checks one Word signature against the package it came in (ECMA-376 Part 2
 * §13, XML-DSig). Intact means every reference's digest matches what it
 * names, the package parts in its manifest included, and the signature value
 * verifies against the first certificate the signature carries, the signer's,
 * which the evidence reports. The signature line, signer's text and time the
 * evidence reports must be inside what it signs. Whether the certificate is
 * trusted is the host's call.
 *
 * Digests and the signature run on Web Crypto, so this works in a browser too.
 * What this module can't run, an algorithm or a transform, gives
 * `"unchecked"`, never `"intact"`.
 */

import type { WordSignatureStatus } from "@scrivr/core";
import type { DocxPackageReader } from "../opc";
import {
  XmlRefused,
  canonicalXml,
  canonicalize,
  elementById,
  expandedName,
  parseXml,
  type XmlElement,
  type XmlNode,
} from "./c14n";
import { readCertificate, subjectPublicKeyInfo } from "./certificate";

const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const RELATIONSHIP_TRANSFORM = "http://schemas.openxmlformats.org/package/2006/RelationshipTransform";
const PACKAGE_SIGNATURE = "http://schemas.openxmlformats.org/package/2006/digital-signature";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
/** The relationship types of the signatures themselves, which no signature is expected to select. */
const SIGNATURE_RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/";
/** What the import reports or shows from a signature's Office details, by local name, as `readWordSignatures` finds it. */
const REPORTED_DETAILS = ["SetupID", "SignatureText", "SignatureImage", "SignatureTime"];

type Hash = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

const DIGESTS: Readonly<Record<string, Hash>> = {
  "http://www.w3.org/2000/09/xmldsig#sha1": "SHA-1",
  "http://www.w3.org/2001/04/xmlenc#sha256": "SHA-256",
  "http://www.w3.org/2001/04/xmldsig-more#sha384": "SHA-384",
  "http://www.w3.org/2001/04/xmlenc#sha512": "SHA-512",
};

/** RSA PKCS #1 v1.5, which Office signs with. */
const SIGNATURES: Readonly<Record<string, Hash>> = {
  "http://www.w3.org/2000/09/xmldsig#rsa-sha1": "SHA-1",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256": "SHA-256",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384": "SHA-384",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512": "SHA-512",
};

export interface WordSignatureCheck {
  readonly status: WordSignatureStatus;
  /**
   * The package's parts the signature's manifest does not name, and the
   * relationships parts it signs only some relationships of, sorted; every
   * part when the manifest was not reached. The signature's own parts and
   * `[Content_Types].xml`, which no manifest names, are left out.
   */
  readonly uncoveredParts: readonly string[];
}

/** A reference, read and checked for what this module can run, before anything is digested. */
interface Reference {
  readonly uri: string;
  readonly transforms: readonly XmlElement[];
  readonly hash: Hash;
  readonly digest: string;
}

/** Why a signature is not checked; thrown inside this module and turned into the status. */
class Unchecked extends Error {}

/**
 * The signature in `signaturePart` checked against `pkg`. `signatureParts` are the
 * parts that make up the package's signatures (the origin, each signature
 * and their relationships), which no signature covers and none is listed for.
 */
export async function checkWordSignature(
  signaturePart: string,
  pkg: DocxPackageReader,
  signatureParts: ReadonlySet<string>,
): Promise<WordSignatureCheck> {
  // Until the manifest is read, no part is known to be covered.
  let manifestParts: ReadonlySet<string> = new Set();
  const partlySigned = new Set<string>();
  const result = (status: WordSignatureStatus): WordSignatureCheck => ({
    status,
    uncoveredParts: pkg
      .list()
      .filter((p) => !p.endsWith("/") && p !== "[Content_Types].xml" && !signatureParts.has(p))
      .filter((p) => !manifestParts.has(p) || partlySigned.has(p))
      .sort(),
  });

  try {
    const signature = parseXml(pkg.readText(signaturePart) ?? "").root;
    if (!isDsig(signature, "Signature")) throw new Unchecked("its part is not an XML-DSig Signature");
    const signedInfo = onlyChild(signature, "SignedInfo");
    const method = algorithm(onlyChild(signedInfo, "CanonicalizationMethod"));
    if (method !== C14N) throw new Unchecked(`it is canonicalized with ${method}, which Scrivr does not run`);
    const signatureMethod = algorithm(onlyChild(signedInfo, "SignatureMethod"));
    const signatureHash = SIGNATURES[signatureMethod];
    if (!signatureHash) throw new Unchecked(`it is signed with ${signatureMethod}, which Scrivr does not run`);

    const signedRefs = dsigChildren(signedInfo, "Reference").map(readReference);
    const signedElements = signedRefs.map((ref) => {
      if (!ref.uri.startsWith("#")) throw new Unchecked(`it signs ${ref.uri}, outside itself, which Scrivr does not follow`);
      for (const transform of ref.transforms) {
        if (algorithm(transform) !== C14N) throw new Unchecked(`it transforms #${ref.uri.slice(1)} with ${algorithm(transform)}, which Scrivr does not run`);
      }
      return { ref, element: elementById(signature, ref.uri.slice(1)) };
    });
    // Office signs the Object around the manifest; a signer may sign the Manifest itself.
    const manifests = signedElements.flatMap(({ element }) => (isDsig(element, "Manifest") ? [element] : descendants(element, "Manifest")));
    if (manifests.length === 0) throw new Unchecked("it does not sign a manifest of the package's parts, so it covers none");
    const packageRefs = manifests.flatMap((manifest) => dsigChildren(manifest, "Reference")).map(readReference);
    if (packageRefs.length === 0) throw new Unchecked("its manifest names no part of the package, so it covers none");
    const covered = packageRefs.map((ref) => ({ ref, ...packagePartOf(ref) }));
    manifestParts = new Set(covered.map((c) => c.part));
    reportedDetailsAreSigned(signature, signedElements.map(({ element }) => element));

    const changed: string[] = [];
    for (const { ref, element } of signedElements) {
      if (!(await digestMatches(ref, new TextEncoder().encode(canonicalize(element))))) changed.push(`its own ${ref.uri}`);
    }
    const contentTypes = parseContentTypes(pkg.readText("[Content_Types].xml"));
    for (const { ref, part, contentType } of covered) {
      const bytes = pkg.readBytes(part);
      if (!bytes) {
        changed.push(`${part}, which the file no longer holds`);
        continue;
      }
      if (contentType !== null && contentType.toLowerCase() !== contentTypes(part)?.toLowerCase()) {
        changed.push(`${part}, whose content type is no longer ${contentType}`);
        continue;
      }
      const { bytes: digested, partial } = transformed(ref, part, bytes);
      if (partial) partlySigned.add(part);
      if (!(await digestMatches(ref, digested))) changed.push(part);
    }
    if (changed.length > 0) return result({ kind: "broken", reason: `it no longer matches ${inProse(changed)}` });

    const value = fromBase64(textOf(onlyChild(signature, "SignatureValue")));
    if (value === null) return result({ kind: "broken", reason: "its signature value is not base64" });
    const canonicalSignedInfo = new TextEncoder().encode(canonicalize(signedInfo));
    // Office lists the signer's certificate first, then any chain; the evidence reports that first one,
    // and `reportedDetailsAreSigned` made sure it is the first by any namespace too.
    const [first] = descendants(signature, "X509Certificate");
    const der = first ? fromBase64(textOf(first)) : null;
    if (der && readCertificate(der) === null) throw new Unchecked("its signer's certificate can't be read");
    const spki = der ? subjectPublicKeyInfo(der) : null;
    const key = spki ? await rsaKey(spki, signatureHash) : null;
    if (!key) return result({ kind: "unchecked", reason: "it carries no RSA certificate Scrivr can check it against" });
    if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, value, canonicalSignedInfo)) return result({ kind: "intact" });
    return result({ kind: "broken", reason: "its signature value does not match what it signs under the signer's certificate" });
  } catch (err) {
    if (err instanceof Unchecked || err instanceof XmlRefused) return result({ kind: "unchecked", reason: err.message });
    throw err;
  }
}

function readReference(el: XmlElement): Reference {
  const uri = el.attributes.find((a) => a.name === "URI")?.value;
  if (uri === undefined) throw new Unchecked("one of its references names nothing");
  const transformsEl = dsigChildren(el, "Transforms")[0];
  const method = algorithm(onlyChild(el, "DigestMethod"));
  const hash = DIGESTS[method];
  if (!hash) throw new Unchecked(`it digests ${uri} with ${method}, which Scrivr does not run`);
  return {
    uri,
    transforms: transformsEl ? dsigChildren(transformsEl, "Transform") : [],
    hash,
    digest: textOf(onlyChild(el, "DigestValue")).replace(/\s+/g, ""),
  };
}

/**
 * The part a manifest reference names, `/word/document.xml?ContentType=…`,
 * and the content type it was signed as. Only the transforms Office uses are run.
 */
function packagePartOf(ref: Reference): { part: string; contentType: string | null } {
  const [path = "", query] = ref.uri.split("?", 2);
  if (!path.startsWith("/")) throw new Unchecked(`its manifest names ${ref.uri}, which is not a part of the package`);
  for (const transform of ref.transforms) {
    const method = algorithm(transform);
    if (method !== C14N && method !== RELATIONSHIP_TRANSFORM) throw new Unchecked(`it transforms ${path} with ${method}, which Scrivr does not run`);
  }
  let part: string;
  try {
    part = decodeURIComponent(path.slice(1));
  } catch {
    throw new Unchecked(`its manifest names ${path}, which is not a valid part name`);
  }
  // Read by hand: URLSearchParams would read the "+" of "…+xml" as a space.
  const field = query?.split("&").find((f) => f.startsWith("ContentType="));
  let contentType: string | null = null;
  if (field !== undefined) {
    try {
      contentType = decodeURIComponent(field.slice("ContentType=".length));
    } catch {
      throw new Unchecked(`its manifest names ${ref.uri}, whose content type is not valid`);
    }
  }
  return { part, contentType };
}

/**
 * The bytes a reference digests: the part's, or the canonical form its
 * transforms make. `partial` when the transform leaves some of a
 * relationships part's relationships unsigned.
 */
function transformed(ref: Reference, part: string, bytes: Uint8Array): { bytes: Uint8Array; partial: boolean } {
  if (ref.transforms.length === 0) return { bytes, partial: false };
  const text = new TextDecoder().decode(bytes);
  const relationships = ref.transforms.find((t) => algorithm(t) === RELATIONSHIP_TRANSFORM);
  if (!relationships) return { bytes: new TextEncoder().encode(canonicalXml(text)), partial: false };
  const { selected, unselected } = selectedRelationships(text, relationships, part);
  return { bytes: new TextEncoder().encode(canonicalize(selected)), partial: unselected > 0 };
}

/**
 * The import reads the signature line, the signer's text, picture and time,
 * and the certificate as the first element of each name in the part. Each
 * must be the one the signature vouches for: inside what it signs, the only
 * one of its name, and for the certificate, XML-DSig's own. Otherwise an
 * element added after signing could name another field, signer or picture
 * under an intact signature.
 */
function reportedDetailsAreSigned(signature: XmlElement, signedElements: readonly XmlElement[]): void {
  for (const local of REPORTED_DETAILS) {
    const found = byLocalName(signature, local);
    if (found.length > 1) throw new Unchecked(`it holds ${found.length} ${local} elements, so which it signed is unclear`);
    const [only] = found;
    if (only && !signedElements.some((el) => isWithin(only, el))) throw new Unchecked(`its ${local} is outside what it signs`);
  }
  const [certificate] = byLocalName(signature, "X509Certificate");
  if (certificate && !isDsig(certificate, "X509Certificate")) {
    throw new Unchecked("an X509Certificate it does not verify with comes before the signer's");
  }
}

function byLocalName(el: XmlElement, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const child of elementChildren(el)) {
    if (child.name.slice(child.name.indexOf(":") + 1) === local) out.push(child);
    out.push(...byLocalName(child, local));
  }
  return out;
}

function isWithin(el: XmlElement, ancestor: XmlElement): boolean {
  for (let at: XmlElement | null = el; at; at = at.parent) if (at === ancestor) return true;
  return false;
}

/**
 * ECMA-376 Part 2 §13.2.4.24: of a relationships part, only the relationships
 * the transform selects by id or type, sorted by id, each with its
 * `TargetMode` stated. A relationship it does not select is not covered;
 * `unselected` counts them, leaving out the signatures' own.
 */
function selectedRelationships(xml: string, transform: XmlElement, part: string): { selected: XmlElement; unselected: number } {
  const root = parseXml(xml).root;
  const { uri, local } = expandedName(root, root.name);
  if (uri !== RELATIONSHIPS || local !== "Relationships") throw new Unchecked(`${part} is not a relationships part`);
  const ids = new Set<string>();
  const types = new Set<string>();
  for (const child of elementChildren(transform)) {
    const name = expandedName(child, child.name);
    if (name.uri !== PACKAGE_SIGNATURE) continue;
    if (name.local === "RelationshipReference") ids.add(attribute(child, "SourceId") ?? "");
    else if (name.local === "RelationshipsGroupReference") types.add(attribute(child, "SourceType") ?? "");
  }
  const out: XmlElement = {
    kind: "element",
    name: "Relationships",
    attributes: [{ name: "xmlns", value: RELATIONSHIPS }],
    children: [],
    parent: null,
  };
  const all = elementChildren(root).filter((el) => {
    const name = expandedName(el, el.name);
    return name.uri === RELATIONSHIPS && name.local === "Relationship";
  });
  const isSelected = (el: XmlElement) => ids.has(attribute(el, "Id") ?? "") || types.has(attribute(el, "Type") ?? "");
  const unselected = all.filter((el) => !isSelected(el) && !(attribute(el, "Type") ?? "").startsWith(SIGNATURE_RELATIONSHIPS)).length;
  const selected = all.filter(isSelected).sort((a, b) => ((attribute(a, "Id") ?? "") < (attribute(b, "Id") ?? "") ? -1 : 1));
  for (const rel of selected) {
    const attributes = rel.attributes.filter((a) => a.name !== "xmlns" && !a.name.startsWith("xmlns:"));
    if (!attributes.some((a) => a.name === "TargetMode")) attributes.push({ name: "TargetMode", value: "Internal" });
    out.children.push({ kind: "element", name: "Relationship", attributes, children: [], parent: out });
  }
  return { selected: out, unselected };
}

/** Each part's content type: its `Override`, else its extension's `Default` (OPC §10.1.2.4). */
function parseContentTypes(xml: string | undefined): (part: string) => string | undefined {
  const overrides = new Map<string, string>();
  const defaults = new Map<string, string>();
  if (xml !== undefined) {
    const root = parseXml(xml).root;
    for (const el of elementChildren(root)) {
      const { uri, local } = expandedName(el, el.name);
      const type = attribute(el, "ContentType");
      if (uri !== CONTENT_TYPES || type === undefined) continue;
      // Part names and extensions match without regard to ASCII case.
      if (local === "Override") overrides.set((attribute(el, "PartName") ?? "").toLowerCase(), type);
      if (local === "Default") defaults.set((attribute(el, "Extension") ?? "").toLowerCase(), type);
    }
  }
  return (part) => overrides.get(`/${part}`.toLowerCase()) ?? defaults.get(part.slice(part.lastIndexOf(".") + 1).toLowerCase());
}

async function digestMatches(ref: Reference, bytes: Uint8Array): Promise<boolean> {
  const digest = new Uint8Array(await crypto.subtle.digest(ref.hash, new Uint8Array(bytes)));
  return toBase64(digest) === ref.digest;
}

async function rsaKey(spki: Uint8Array, hash: Hash): Promise<CryptoKey | null> {
  try {
    return await crypto.subtle.importKey("spki", new Uint8Array(spki), { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
  } catch {
    // Not an RSA key, or not one Web Crypto reads: this certificate can't check the signature.
    return null;
  }
}

function isDsig(el: XmlElement, local: string): boolean {
  const name = expandedName(el, el.name);
  return name.uri === DSIG && name.local === local;
}

const elementChildren = (el: XmlElement): XmlElement[] => el.children.filter((c: XmlNode): c is XmlElement => c.kind === "element");

const dsigChildren = (el: XmlElement, local: string): XmlElement[] => elementChildren(el).filter((c) => isDsig(c, local));

/** The one XML-DSig child named `local`; none or several is a signature Scrivr won't read. */
function onlyChild(el: XmlElement, local: string): XmlElement {
  const found = dsigChildren(el, local);
  if (found.length !== 1) throw new Unchecked(`its ${el.name} holds ${found.length} ${local} elements, not one`);
  return found[0]!;
}

function descendants(el: XmlElement, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const child of elementChildren(el)) {
    if (isDsig(child, local)) out.push(child);
    out.push(...descendants(child, local));
  }
  return out;
}

const attribute = (el: XmlElement, name: string): string | undefined => el.attributes.find((a) => a.name === name)?.value;

function algorithm(el: XmlElement): string {
  return attribute(el, "Algorithm") ?? "no algorithm";
}

const textOf = (el: XmlElement): string =>
  el.children.map((c) => (c.kind === "text" ? c.value : c.kind === "element" ? textOf(c) : "")).join("");

function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text.replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));

const inProse = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
