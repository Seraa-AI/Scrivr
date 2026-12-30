/**
 * Checks one Word signature against the package it came in (ECMA-376 Part 2
 * §13, XML-DSig). Intact means every reference's digest matches what it
 * names, the package parts in its manifest included, and the signature value
 * verifies against the certificate the signature itself names as its
 * signer's, which the evidence reports. The details the evidence reports must be inside
 * what it signs. Whether the certificate is trusted is the host's call.
 *
 * Digests and the signature run on Web Crypto, so this works in a browser too.
 * What this module can't run, an algorithm or a transform, gives
 * `"unchecked"`, never `"intact"`.
 */

import type { WordSignatureCertificate, WordSignatureStatus } from "@scrivr/core";
import { contentTypes, resolveOpcTarget, type DocxPackageReader } from "../opc";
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
import { DSIG, ORIGIN_RELATIONSHIP, REPORTED_DETAILS } from "./read";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const RELATIONSHIP_TRANSFORM = "http://schemas.openxmlformats.org/package/2006/RelationshipTransform";
const PACKAGE_SIGNATURE = "http://schemas.openxmlformats.org/package/2006/digital-signature";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";
const PACKAGE_RELATIONSHIPS = "_rels/.rels";

/** What the package calls its main document, in the transitional form Word writes and the strict one. */
const MAIN_DOCUMENT_RELATIONSHIPS: ReadonlySet<string | undefined> = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
]);

/**
 * Office signs five elements of its own. Each reference costs a canonical
 * form of what it names, so a small file could hold up its import with many.
 */
const MAX_REFERENCES = 16;
/** Each certificate costs a digest and a check of the signature: a signer's and its chain are a handful. */
const MAX_CERTIFICATES = 16;
/** Each signature costs a digest of every part it names; more than this in one file is no contract. */
const MAX_SIGNATURES = 50;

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
  /** The certificate the signature verified with; else the first it carries that can be read, which it may not have signed. */
  readonly certificate: WordSignatureCertificate | null;
  /** The entry holding the part the signature signs as the package's main document; `null` when it signs none, or several. */
  readonly documentPart: string | null;
}

/** A signed package, with what every signature's check reads from it, read once. */
export interface SignedFile {
  readonly pkg: DocxPackageReader;
  /** The parts a signature is expected to cover, sorted: all but the signatures' own and `[Content_Types].xml`. */
  readonly parts: readonly string[];
  readonly contentTypeOf: (part: string) => string | undefined;
  readonly relationshipsIn: (part: string) => Relationships;
}

/** One relationships part, as the strict parser and the import each read it. */
interface Relationships {
  readonly elements: readonly XmlElement[];
  readonly imported: readonly { readonly typeUri: string; readonly key: string }[];
}

/** `ownParts` make up the package's signatures: the origin, each signature and their relationships. */
export function signedFile(pkg: DocxPackageReader, ownParts: ReadonlySet<string>): SignedFile {
  const read = new Map<string, Relationships>();
  return {
    pkg,
    parts: pkg
      .list()
      .filter((p) => !p.endsWith("/") && p !== "[Content_Types].xml" && !ownParts.has(p))
      .sort(),
    contentTypeOf: contentTypes((path) => pkg.readText(path)),
    relationshipsIn(part) {
      const relationships = read.get(part) ?? readRelationships(pkg.readText(part) ?? "", part);
      read.set(part, relationships);
      return relationships;
    },
  };
}

function readRelationships(xml: string, part: string): Relationships {
  const root = parseXml(xml);
  if (!isNamed(root, RELATIONSHIPS, "Relationships")) throw new Unchecked(`${part} is not a relationships part`);
  return {
    elements: elementChildren(root).filter((el) => isNamed(el, RELATIONSHIPS, "Relationship")),
    imported: readRelationshipMap(xml)
      .list()
      .map(({ id, typeUri, target, targetMode }) => ({ typeUri, key: relationshipKey(id, typeUri, target, targetMode) })),
  };
}

const relationshipKey = (id: string | undefined, type: string | undefined, target: string | undefined, mode = "Internal"): string =>
  JSON.stringify([id, type, target, mode]);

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
  /** The entry of the package that holds it, else its name as the reference writes it. */
  readonly part: string;
  /** The content type it was signed as, or `null` when the reference states none. */
  readonly contentType: string | null;
  /** What its digest is taken of; `null` when the package holds no such part. */
  readonly digested: Uint8Array | null;
  /** Of a relationships part, the relationships signed, and whether the import reads just those from it. */
  readonly relationships: readonly XmlElement[];
  readonly partial: boolean;
}

/** Why a signature is not checked; thrown inside this module and turned into the status. */
class Unchecked extends Error {}

/** `signature`, the file's `index`th, checked against the file it came in. */
export async function checkWordSignature(signature: XmlElement, file: SignedFile, index: number): Promise<WordSignatureCheck> {
  // Until the manifest is read, no part is known to be covered.
  let covered: ReadonlySet<string> = new Set();
  let documentPart: string | null = null;
  const { status, certificate } = await (async (): Promise<Pick<WordSignatureCheck, "status" | "certificate">> => {
    const failed = (status: WordSignatureStatus) => ({ status, certificate: firstCertificate(signature) });
    try {
      if (index >= MAX_SIGNATURES) throw new Unchecked(`the file holds more than ${MAX_SIGNATURES} signatures, and Scrivr checks no more`);
      const signedInfo = onlyChild(signature, "SignedInfo");
      const method = algorithm(onlyChild(signedInfo, "CanonicalizationMethod"));
      if (method !== C14N) throw new Unchecked(`it is canonicalized with ${method}, which Scrivr does not run`);
      const references = dsigChildren(signedInfo, "Reference");
      if (references.length > MAX_REFERENCES) throw new Unchecked(`it signs more than ${MAX_REFERENCES} elements of its own`);
      const signed = references.map((el) => signedElement(signature, readReference(el)));
      const elements = signed.map(({ element }) => element);
      const named = manifestReferences(elements);
      namesEachPartOnce(named, file);
      const signedParts = named.map((ref) => signedPart(ref, file));
      covered = new Set(signedParts.filter(({ partial }) => !partial).map(({ part }) => part));
      documentPart = signedDocument(signedParts, file);
      reportedDetailsAreSigned(signature, elements);

      const changed = [...(await changedElements(signed)), ...(await changedParts(signedParts, file))];
      if (changed.length > 0) return failed({ kind: "broken", reason: `it no longer matches ${inProse(changed)}` });
      const result = await signatureValueCheck(signature, signedInfo, elements);
      return "status" in result ? failed(result.status) : { status: { kind: "intact" }, certificate: result.certificate };
    } catch (err) {
      if (err instanceof Unchecked || err instanceof XmlRefused) return failed({ kind: "unchecked", reason: err.message });
      // The file is untrusted: whatever else goes wrong costs this signature its check, never the document its import.
      return failed({ kind: "unchecked", reason: "checking it failed unexpectedly" });
    }
  })();
  return { status, certificate, documentPart, uncoveredParts: file.parts.filter((part) => !covered.has(part)) };
}

function readReference(el: XmlElement): Reference {
  const uri = attribute(el, "URI");
  if (uri === undefined) throw new Unchecked("one of its references names nothing");
  const transformsEl = dsigChildren(el, "Transforms")[0];
  return { uri, transforms: transformsEl ? dsigChildren(transformsEl, "Transform") : [], ...readDigest(el, uri) };
}

function readDigest(el: XmlElement, of: string): Pick<Reference, "hash" | "digest"> {
  const method = algorithm(onlyChild(el, "DigestMethod"));
  const hash = DIGESTS.get(method);
  if (!hash) throw new Unchecked(`it digests ${of} with ${method}, which Scrivr does not run`);
  return { hash, digest: textOf(onlyChild(el, "DigestValue")).replace(/\s+/g, "") };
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
function signedPart(ref: Reference, file: SignedFile): SignedPart {
  const { pkg, relationshipsIn } = file;
  const [path = "", query] = ref.uri.split("?", 2);
  if (!path.startsWith("/")) throw new Unchecked(`its manifest names ${ref.uri}, which is not a part of the package`);
  const selection = ref.transforms.find((t) => algorithm(t) === RELATIONSHIP_TRANSFORM);
  const notRun = ref.transforms.map(algorithm).find((method) => method !== RELATIONSHIP_TRANSFORM && !(method === C14N && selection));
  if (notRun !== undefined) throw new Unchecked(`it transforms ${path} with ${notRun}, which Scrivr does not run`);
  // Read by hand: URLSearchParams would read the "+" of "…+xml" as a space.
  const type = query?.split("&").find((f) => f.startsWith("ContentType="))?.slice("ContentType=".length);
  const part = partNamed(ref, file);
  const named = { ref, part, contentType: type === undefined ? null : decoded(type), relationships: [], partial: false };
  const bytes = pkg.readBytes(part);
  if (!bytes) return { ...named, digested: null };
  if (!selection) return { ...named, digested: bytes };
  const { canonical, relationships, partial } = selectedRelationships(relationshipsIn(part), selection, part);
  return { ...named, digested: utf8(canonicalize(canonical)), relationships, partial };
}

/** The entry the one main-document relationship that is signed points to. */
function signedDocument(signedParts: readonly SignedPart[], { pkg, relationshipsIn }: SignedFile): string | null {
  const root = signedParts.find(({ part }) => part === PACKAGE_RELATIONSHIPS);
  if (!root?.digested) return null;
  // Signed as its bytes rather than by what a transform selects, every relationship in it is.
  const relationships = root.ref.transforms.length === 0 ? relationshipsIn(root.part).elements : root.relationships;
  const [only, another] = relationships.filter((rel) => MAIN_DOCUMENT_RELATIONSHIPS.has(attribute(rel, "Type")));
  const target = only && !another && attribute(only, "TargetMode") !== "External" ? attribute(only, "Target") : undefined;
  return target === undefined ? null : (pkg.entryOf(resolveOpcTarget("", target)) ?? null);
}

/** The entry holding the part a manifest reference names, else the name as it is written. */
function partNamed(ref: Reference, { pkg }: SignedFile): string {
  const name = (ref.uri.split("?", 1)[0] ?? "").slice(1);
  return pkg.entryOf(name) ?? name;
}

/** No signer names a part twice; each naming would be read and digested again, so a small file could hold up its import. */
function namesEachPartOnce(references: readonly Reference[], file: SignedFile): void {
  const seen = new Set<string>();
  for (const ref of references) {
    const part = partNamed(ref, file);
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
async function changedParts(signed: readonly SignedPart[], { contentTypeOf }: SignedFile): Promise<string[]> {
  const changed: string[] = [];
  for (const { ref, part, contentType, digested } of signed) {
    if (digested === null) changed.push(`${part}, which the file no longer holds`);
    else if (contentType !== null && contentTypeOf(part)?.toLowerCase() !== contentType.toLowerCase()) {
      changed.push(`${part}, whose content type is no longer ${contentType}`);
    } else if (!(await digestMatches(ref, digested))) changed.push(part);
  }
  return changed;
}

/** The certificates a signature carries, in its order, as DER. */
const certificatesIn = (signature: XmlElement): Uint8Array[] =>
  descendantsNamed(signature, "X509Certificate").flatMap((el) => fromBase64(textOf(el)) ?? []);

function firstCertificate(signature: XmlElement): WordSignatureCertificate | null {
  for (const der of certificatesIn(signature)) {
    const certificate = readCertificate(der);
    if (certificate) return certificate;
  }
  return null;
}

/**
 * Whether the signature value verifies under the signer's certificate, and
 * which that is. A signature signs its key's work, not its certificates: the
 * name in one could be rewritten around the same key. So the signer's is one
 * whose digest the signature signs, as Office does, wherever it is listed.
 */
async function signatureValueCheck(
  signature: XmlElement,
  signedInfo: XmlElement,
  signedElements: readonly XmlElement[],
): Promise<{ certificate: WordSignatureCertificate } | { status: WordSignatureStatus }> {
  const broken = (reason: string) => ({ status: { kind: "broken" as const, reason } });
  const method = algorithm(onlyChild(signedInfo, "SignatureMethod"));
  const hash = SIGNATURES.get(method);
  if (!hash) throw new Unchecked(`it is signed with ${method}, which Scrivr does not run`);
  const value = fromBase64(textOf(onlyChild(signature, "SignatureValue")));
  if (value === null) return broken("its signature value is not base64");
  const carried = certificatesIn(signature);
  if (carried.length > MAX_CERTIFICATES) throw new Unchecked(`it carries more than ${MAX_CERTIFICATES} certificates`);
  if (carried.length === 0) throw new Unchecked("it carries no certificate Scrivr can check it against");
  const named = await certificatesNamed(carried, signedElements);
  if (named.length === 0) return broken("no certificate it carries is the one it signed as its signer's");
  const signedBytes = utf8(canonicalize(signedInfo));
  let checked = false;
  for (const der of named) {
    const certificate = readCertificate(der);
    const spki = subjectPublicKeyInfo(der);
    const key = certificate && spki ? await rsaKey(spki, hash) : null;
    if (!certificate || !key) continue;
    checked = true;
    if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, value, signedBytes)) return { certificate };
  }
  if (!checked) throw new Unchecked("its signer's certificate is not an RSA one Scrivr can read");
  return broken("its signature value does not match what it signs under the signer's certificate");
}

/** Of `carried`, each certificate once whose digest the signature signs (XAdES `SigningCertificate`). */
async function certificatesNamed(carried: readonly Uint8Array[], signedElements: readonly XmlElement[]): Promise<Uint8Array[]> {
  const digests = [...new Set(signedElements.flatMap((el) => descendantsNamed(el, "CertDigest")))];
  if (digests.length === 0) throw new Unchecked("it does not sign which certificate is its signer's, so the name in one could have been changed");
  if (digests.length > MAX_CERTIFICATES) throw new Unchecked(`it names more than ${MAX_CERTIFICATES} certificates as its signer's`);
  const signedDigests = new Map<Hash, Set<string>>();
  for (const el of digests) {
    const { hash, digest } = readDigest(el, "its signer's certificate");
    signedDigests.set(hash, (signedDigests.get(hash) ?? new Set()).add(digest));
  }
  const named = new Map<string, Uint8Array>();
  for (const [hash, expected] of signedDigests) {
    for (const der of carried) {
      const digest = await digestOf(hash, der);
      if (expected.has(digest)) named.set(digest, der);
    }
  }
  return [...named.values()];
}

/**
 * The evidence reports the first element of each name in the signature. Each
 * detail must be inside what the signature signs and the only one of its
 * name. Otherwise an element added after signing could name another field,
 * time or picture under an intact signature.
 */
function reportedDetailsAreSigned(signature: XmlElement, signedElements: readonly XmlElement[]): void {
  for (const local of REPORTED_DETAILS) {
    const found = descendantsNamed(signature, local);
    if (found.length > 1) throw new Unchecked(`it holds ${found.length} ${local} elements, so which it signed is unclear`);
    const [only] = found;
    if (only && !signedElements.some((el) => isWithin(only, el))) throw new Unchecked(`its ${local} is outside what it signs`);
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
 * is `partial` unless the import reads those relationships and no other, the
 * package's link to its signatures aside: one it can't see is as unsigned as
 * one it adds.
 */
function selectedRelationships(
  { elements, imported }: Relationships,
  transform: XmlElement,
  part: string,
): { canonical: XmlElement; relationships: XmlElement[]; partial: boolean } {
  const ids = new Set<string | undefined>();
  const types = new Set<string | undefined>();
  for (const child of elementChildren(transform)) {
    if (isNamed(child, PACKAGE_SIGNATURE, "RelationshipReference")) ids.add(attribute(child, "SourceId"));
    else if (isNamed(child, PACKAGE_SIGNATURE, "RelationshipsGroupReference")) types.add(attribute(child, "SourceType"));
  }
  const canonical: XmlElement = {
    kind: "element",
    name: "Relationships",
    attributes: [],
    declared: new Map([["", RELATIONSHIPS]]),
    children: [],
    parent: null,
  };
  const relationships = elements
    .filter((el) => ids.has(attribute(el, "Id") ?? "") || types.has(attribute(el, "Type") ?? ""))
    .sort((a, b) => ((attribute(a, "Id") ?? "") < (attribute(b, "Id") ?? "") ? -1 : 1));
  const signed = new Set<string>();
  for (const rel of relationships) {
    const mode = attribute(rel, "TargetMode") ?? "Internal";
    const attributes = [...rel.attributes.filter((a) => a.name !== "TargetMode"), { name: "TargetMode", value: mode }];
    canonical.children.push({ kind: "element", name: "Relationship", attributes, declared: new Map(), children: [], parent: canonical });
    signed.add(relationshipKey(attribute(rel, "Id"), attribute(rel, "Type"), attribute(rel, "Target"), mode));
  }
  const read = new Set(imported.map(({ key }) => key));
  const partial =
    imported.some(({ typeUri, key }) => !signed.has(key) && !(part === PACKAGE_RELATIONSHIPS && typeUri === ORIGIN_RELATIONSHIP)) || [...signed].some((key) => !read.has(key));
  return { canonical, relationships, partial };
}

const utf8 = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

async function digestOf(hash: Hash, bytes: Uint8Array): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.digest(hash, new Uint8Array(bytes))));
}

const digestMatches = async (ref: Reference, bytes: Uint8Array): Promise<boolean> => (await digestOf(ref.hash, bytes)) === ref.digest;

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

/** The first few of `items`, and how many more there are: a file can name thousands. */
export function inProse(items: readonly string[]): string {
  const shown = items.length > 6 ? [...items.slice(0, 5), `${items.length - 5} more`] : items;
  return shown.length <= 1 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}
