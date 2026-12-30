/**
 * Checks one Word signature against the package it came in (ECMA-376 Part 2
 * §13, XML-DSig). Intact means every reference's digest matches what it
 * names, the package parts in its manifest included, and the signature value
 * verifies against the first certificate the signature carries, the signer's,
 * which the evidence reports. The details the evidence reports must be inside
 * what it signs. Whether the certificate is trusted is the host's call.
 *
 * Digests and the signature run on Web Crypto, so this works in a browser too.
 * What this module can't run, an algorithm or a transform, gives
 * `"unchecked"`, never `"intact"`.
 */

import type { WordSignatureStatus } from "@scrivr/core";
import { contentTypes, type DocxPackageReader } from "../opc";
import { readRelationshipMap } from "../relationships";
import { fromBase64, toBase64 } from "./base64";
import {
  XmlRefused,
  attribute,
  canonicalize,
  descendantsNamed,
  elementById,
  elementChildren,
  isNamed,
  parseXml,
  textOf,
  type XmlElement,
} from "./c14n";
import { readCertificate, subjectPublicKeyInfo } from "./certificate";
import { DSIG, ORIGIN_RELATIONSHIP, REPORTED_DETAILS, SIGNATURE_RELATIONSHIP } from "./read";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const RELATIONSHIP_TRANSFORM = "http://schemas.openxmlformats.org/package/2006/RelationshipTransform";
const PACKAGE_SIGNATURE = "http://schemas.openxmlformats.org/package/2006/digital-signature";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";
/** The relationships to the signatures themselves, which no signature is expected to select. */
const SIGNATURE_RELATIONSHIPS: ReadonlySet<string> = new Set([ORIGIN_RELATIONSHIP, SIGNATURE_RELATIONSHIP]);

type Hash = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

// Maps, not objects: the names looked up come from the file, and `constructor` is no algorithm.
const DIGESTS: ReadonlyMap<string, Hash> = new Map([
  ["http://www.w3.org/2000/09/xmldsig#sha1", "SHA-1"],
  ["http://www.w3.org/2001/04/xmlenc#sha256", "SHA-256"],
  ["http://www.w3.org/2001/04/xmldsig-more#sha384", "SHA-384"],
  ["http://www.w3.org/2001/04/xmlenc#sha512", "SHA-512"],
]);

/** RSA PKCS #1 v1.5, which Office signs with. */
const SIGNATURES: ReadonlyMap<string, Hash> = new Map([
  ["http://www.w3.org/2000/09/xmldsig#rsa-sha1", "SHA-1"],
  ["http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", "SHA-256"],
  ["http://www.w3.org/2001/04/xmldsig-more#rsa-sha384", "SHA-384"],
  ["http://www.w3.org/2001/04/xmldsig-more#rsa-sha512", "SHA-512"],
]);

export interface WordSignatureCheck {
  readonly status: WordSignatureStatus;
  /**
   * The package's parts the signature's manifest does not name, and the
   * relationships parts the import reads something from that it does not
   * sign, sorted; every part when the manifest was not reached. The
   * signature's own parts and `[Content_Types].xml`, which no manifest names,
   * are left out.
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

/** A manifest reference and the part it names, as the package holds it. */
interface SignedPart {
  readonly ref: Reference;
  /** The part's name as the reference writes it, and the entry of the package that holds it. */
  readonly name: string;
  readonly part: string;
  /** The content type it was signed as, or `null` when the reference states none. */
  readonly contentType: string | null;
  /** What its digest is taken of; `null` when the package holds no such part. */
  readonly digested: Uint8Array | null;
  /** Whether the import reads a relationship from it that is not signed. */
  readonly partial: boolean;
}

/** Why a signature is not checked; thrown inside this module and turned into the status. */
class Unchecked extends Error {}

/**
 * `signature` checked against `pkg`. `signatureParts` are the parts that make
 * up the package's signatures (the origin, each signature and their
 * relationships), which no signature covers and none is listed for.
 */
export async function checkWordSignature(
  signature: XmlElement,
  pkg: DocxPackageReader,
  signatureParts: ReadonlySet<string>,
): Promise<WordSignatureCheck> {
  // Until the manifest is read, no part is known to be covered.
  let covered: ReadonlySet<string> = new Set();
  const status = await (async (): Promise<WordSignatureStatus> => {
    try {
      const signedInfo = onlyChild(signature, "SignedInfo");
      const method = algorithm(onlyChild(signedInfo, "CanonicalizationMethod"));
      if (method !== C14N) throw new Unchecked(`it is canonicalized with ${method}, which Scrivr does not run`);
      const signedElements = dsigChildren(signedInfo, "Reference").map((el) => signedElement(signature, readReference(el)));
      const partNamed = partNames(pkg);
      const signedParts = manifestReferences(signedElements.map(({ element }) => element)).map((ref) => signedPart(ref, pkg, partNamed));
      covered = new Set(signedParts.filter(({ partial }) => !partial).map(({ part }) => part));
      namesEachPartOnce(signedParts);
      reportedDetailsAreSigned(signature, signedElements.map(({ element }) => element));

      const changed = [...(await changedElements(signedElements)), ...(await changedParts(signedParts, pkg))];
      if (changed.length > 0) return { kind: "broken", reason: `it no longer matches ${inProse(changed)}` };
      return await signatureValueStatus(signature, signedInfo);
    } catch (err) {
      if (err instanceof Unchecked || err instanceof XmlRefused) return { kind: "unchecked", reason: err.message };
      // The file is untrusted: whatever else goes wrong costs this signature its check, never the document its import.
      return { kind: "unchecked", reason: "checking it failed unexpectedly" };
    }
  })();
  return {
    status,
    uncoveredParts: pkg
      .list()
      .filter((p) => !p.endsWith("/") && p !== "[Content_Types].xml" && !signatureParts.has(p) && !covered.has(p))
      .sort(),
  };
}

function readReference(el: XmlElement): Reference {
  const uri = attribute(el, "URI");
  if (uri === undefined) throw new Unchecked("one of its references names nothing");
  const transformsEl = dsigChildren(el, "Transforms")[0];
  const method = algorithm(onlyChild(el, "DigestMethod"));
  const hash = DIGESTS.get(method);
  if (!hash) throw new Unchecked(`it digests ${uri} with ${method}, which Scrivr does not run`);
  return {
    uri,
    transforms: transformsEl ? dsigChildren(transformsEl, "Transform") : [],
    hash,
    digest: textOf(onlyChild(el, "DigestValue")).replace(/\s+/g, ""),
  };
}

/** The element of the signature itself that one of `SignedInfo`'s references names. */
function signedElement(signature: XmlElement, ref: Reference): { ref: Reference; element: XmlElement } {
  if (!ref.uri.startsWith("#")) throw new Unchecked(`it signs ${ref.uri}, outside itself, which Scrivr does not follow`);
  for (const transform of ref.transforms) {
    if (algorithm(transform) !== C14N) throw new Unchecked(`it transforms ${ref.uri} with ${algorithm(transform)}, which Scrivr does not run`);
  }
  return { ref, element: elementById(signature, ref.uri.slice(1)) };
}

/** What the signed manifests name. Office signs the Object around its manifest; a signer may sign the Manifest itself. */
function manifestReferences(signedElements: readonly XmlElement[]): Reference[] {
  const manifests = signedElements.flatMap((el) => [el, ...descendantsNamed(el, "Manifest")]).filter((el) => isNamed(el, DSIG, "Manifest"));
  if (manifests.length === 0) throw new Unchecked("it does not sign a manifest of the package's parts, so it covers none");
  const references = manifests.flatMap((manifest) => dsigChildren(manifest, "Reference")).map(readReference);
  if (references.length === 0) throw new Unchecked("its manifest names no part of the package, so it covers none");
  return references;
}

/**
 * The part a manifest reference names, `/word/document.xml?ContentType=…`.
 * Office digests a part as its bytes, and a relationships part as what its
 * transform selects. A canonical form of any other part is not run: what
 * canonicalizing leaves out, such as a comment, the import could still read.
 */
function signedPart(ref: Reference, pkg: DocxPackageReader, partNamed: (name: string) => string): SignedPart {
  const [path = "", query] = ref.uri.split("?", 2);
  if (!path.startsWith("/")) throw new Unchecked(`its manifest names ${ref.uri}, which is not a part of the package`);
  const selection = ref.transforms.find((t) => algorithm(t) === RELATIONSHIP_TRANSFORM);
  const notRun = ref.transforms.map(algorithm).find((method) => method !== RELATIONSHIP_TRANSFORM && !(method === C14N && selection));
  if (notRun !== undefined) throw new Unchecked(`it transforms ${path} with ${notRun}, which Scrivr does not run`);
  // Read by hand: URLSearchParams would read the "+" of "…+xml" as a space.
  const type = query?.split("&").find((f) => f.startsWith("ContentType="))?.slice("ContentType=".length);
  const name = path.slice(1);
  const part = partNamed(name);
  const named = { ref, name, part, contentType: type === undefined ? null : decoded(type) };
  const bytes = pkg.readBytes(part);
  if (!bytes) return { ...named, digested: null, partial: false };
  if (!selection) return { ...named, digested: bytes, partial: false };
  // The text the import reads, so that what is compared below is what it sees.
  const xml = pkg.readText(part) ?? "";
  const { selected, partial } = selectedRelationships(xml, selection, part);
  return { ...named, digested: utf8(canonicalize(selected)), partial };
}

/** Finds the entry holding a named part. Names compare without ASCII case, and an entry may be stored escaped or not. */
function partNames(pkg: DocxPackageReader): (name: string) => string {
  const entries = new Set(pkg.list());
  const byLowerCase = new Map(pkg.list().map((entry) => [entry.toLowerCase(), entry]));
  return (name) => {
    const forms = [name, decoded(name)];
    return forms.find((form) => entries.has(form)) ?? forms.map((form) => byLowerCase.get(form.toLowerCase())).find((e) => e !== undefined) ?? decoded(name);
  };
}

/** No signer names a part twice; each naming would be digested again, so a small file could hold up its import. */
function namesEachPartOnce(signedParts: readonly SignedPart[]): void {
  const seen = new Set<string>();
  for (const { part } of signedParts) {
    if (seen.has(part)) throw new Unchecked(`its manifest names ${part} twice`);
    seen.add(part);
  }
}

function decoded(escaped: string): string {
  try {
    return decodeURIComponent(escaped);
  } catch {
    throw new Unchecked(`its manifest names ${escaped}, which is not validly escaped`);
  }
}

/** The signature's own elements that no longer match their digest, as a reason lists them. */
async function changedElements(signed: readonly { ref: Reference; element: XmlElement }[]): Promise<string[]> {
  const changed: string[] = [];
  for (const { ref, element } of signed) {
    if (!(await digestMatches(ref, utf8(canonicalize(element))))) changed.push(`its own ${ref.uri}`);
  }
  return changed;
}

/** The package's parts that no longer match what the manifest signed, as a reason lists them. */
async function changedParts(signed: readonly SignedPart[], pkg: DocxPackageReader): Promise<string[]> {
  const typeOf = contentTypes((path) => pkg.readText(path));
  const changed: string[] = [];
  for (const { ref, name, part, contentType, digested } of signed) {
    if (digested === null) changed.push(`${part}, which the file no longer holds`);
    else if (contentType !== null && ![part, name].some((n) => typeOf(n)?.toLowerCase() === contentType.toLowerCase())) {
      changed.push(`${part}, whose content type is no longer ${contentType}`);
    } else if (!(await digestMatches(ref, digested))) changed.push(part);
  }
  return changed;
}

/** Whether the signature value verifies under the certificate the evidence reports, the first of any chain. */
async function signatureValueStatus(signature: XmlElement, signedInfo: XmlElement): Promise<WordSignatureStatus> {
  const method = algorithm(onlyChild(signedInfo, "SignatureMethod"));
  const hash = SIGNATURES.get(method);
  if (!hash) throw new Unchecked(`it is signed with ${method}, which Scrivr does not run`);
  const value = fromBase64(textOf(onlyChild(signature, "SignatureValue")));
  if (value === null) return { kind: "broken", reason: "its signature value is not base64" };
  const [certificate] = descendantsNamed(signature, "X509Certificate");
  const der = certificate ? fromBase64(textOf(certificate)) : null;
  if (certificate && (!der || readCertificate(der) === null)) throw new Unchecked("its signer's certificate can't be read");
  const spki = der ? subjectPublicKeyInfo(der) : null;
  const key = spki ? await rsaKey(spki, hash) : null;
  if (!key) throw new Unchecked("it carries no RSA certificate Scrivr can check it against");
  return (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, value, utf8(canonicalize(signedInfo))))
    ? { kind: "intact" }
    : { kind: "broken", reason: "its signature value does not match what it signs under the signer's certificate" };
}

/**
 * The evidence reports the first element of each name in the signature. Each
 * detail must be inside what the signature signs and the only one of its
 * name, and the first certificate must be XML-DSig's own, since that is the
 * one verified with. Otherwise an element added after signing could name
 * another field, signer or picture under an intact signature.
 */
function reportedDetailsAreSigned(signature: XmlElement, signedElements: readonly XmlElement[]): void {
  for (const local of REPORTED_DETAILS) {
    const found = descendantsNamed(signature, local);
    if (found.length > 1) throw new Unchecked(`it holds ${found.length} ${local} elements, so which it signed is unclear`);
    const [only] = found;
    if (only && !signedElements.some((el) => isWithin(only, el))) throw new Unchecked(`its ${local} is outside what it signs`);
  }
  const [certificate] = descendantsNamed(signature, "X509Certificate");
  if (certificate && !isNamed(certificate, DSIG, "X509Certificate")) {
    throw new Unchecked("an X509Certificate it does not verify with comes before the signer's");
  }
}

function isWithin(el: XmlElement, ancestor: XmlElement): boolean {
  for (let at: XmlElement | null = el; at; at = at.parent) if (at === ancestor) return true;
  return false;
}

/**
 * ECMA-376 Part 2 §13.2.4.24: of a relationships part, only the relationships
 * the transform selects by id or type, sorted by id, each with its
 * `TargetMode` stated. The transform ignores anything else in the part, so it
 * is `partial` when the import reads a relationship from it that is not one
 * of those, the signatures' own aside.
 */
function selectedRelationships(xml: string, transform: XmlElement, part: string): { selected: XmlElement; partial: boolean } {
  const root = parseXml(xml);
  if (!isNamed(root, RELATIONSHIPS, "Relationships")) throw new Unchecked(`${part} is not a relationships part`);
  const ids = new Set<string | undefined>();
  const types = new Set<string | undefined>();
  for (const child of elementChildren(transform)) {
    if (isNamed(child, PACKAGE_SIGNATURE, "RelationshipReference")) ids.add(attribute(child, "SourceId"));
    else if (isNamed(child, PACKAGE_SIGNATURE, "RelationshipsGroupReference")) types.add(attribute(child, "SourceType"));
  }
  const out: XmlElement = {
    kind: "element",
    name: "Relationships",
    attributes: [],
    declared: new Map([["", RELATIONSHIPS]]),
    children: [],
    parent: null,
  };
  const selected = elementChildren(root)
    .filter((el) => isNamed(el, RELATIONSHIPS, "Relationship"))
    .filter((el) => ids.has(attribute(el, "Id") ?? "") || types.has(attribute(el, "Type") ?? ""))
    .sort((a, b) => ((attribute(a, "Id") ?? "") < (attribute(b, "Id") ?? "") ? -1 : 1));
  const signed = new Set<string>();
  for (const rel of selected) {
    const mode = attribute(rel, "TargetMode") ?? "Internal";
    const attributes = [...rel.attributes.filter((a) => a.name !== "TargetMode"), { name: "TargetMode", value: mode }];
    out.children.push({ kind: "element", name: "Relationship", attributes, declared: new Map(), children: [], parent: out });
    signed.add(JSON.stringify([attribute(rel, "Id"), attribute(rel, "Type"), attribute(rel, "Target"), mode]));
  }
  const partial = readRelationshipMap(xml)
    .list()
    .some(
      ({ id, typeUri, target, targetMode }) =>
        !SIGNATURE_RELATIONSHIPS.has(typeUri) && !signed.has(JSON.stringify([id, typeUri, target, targetMode ?? "Internal"])),
    );
  return { selected: out, partial };
}

const utf8 = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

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

const dsigChildren = (el: XmlElement, local: string): XmlElement[] => elementChildren(el).filter((c) => isNamed(c, DSIG, local));

/** The one XML-DSig child named `local`; none or several is a signature Scrivr won't read. */
function onlyChild(el: XmlElement, local: string): XmlElement {
  const [only, another] = dsigChildren(el, local);
  if (!only || another) throw new Unchecked(`its ${el.name} does not hold exactly one ${local}`);
  return only;
}

const algorithm = (el: XmlElement): string => attribute(el, "Algorithm") ?? "no algorithm";

const inProse = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
