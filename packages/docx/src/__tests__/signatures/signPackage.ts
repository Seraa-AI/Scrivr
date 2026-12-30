/**
 * Signs a package for the verification tests, as Office lays a signature out,
 * with the key of `TEST_SIGNER_CERTIFICATE`. Every signed element is written
 * here already in its canonical form (C14N 1.0), so what is digested and
 * signed does not come from the canonicalizer under test.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { TEST_SIGNER_CERTIFICATE, TEST_SIGNER_PRIVATE_KEY } from "./testCertificate";

const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
export const RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
export const RSA_SHA1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
export const SHA256 = "http://www.w3.org/2001/04/xmlenc#sha256";
export const SHA1 = "http://www.w3.org/2000/09/xmldsig#sha1";

type Hash = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
const HASHES: Record<string, Hash> = {
  [SHA256]: "SHA-256",
  [SHA1]: "SHA-1",
  "http://www.w3.org/2001/04/xmldsig-more#sha384": "SHA-384",
  "http://www.w3.org/2001/04/xmlenc#sha512": "SHA-512",
  [RSA_SHA256]: "SHA-256",
  [RSA_SHA1]: "SHA-1",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384": "SHA-384",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512": "SHA-512",
};

const RELATIONSHIP_TRANSFORM = "http://schemas.openxmlformats.org/package/2006/RelationshipTransform";
const MAIN_DOCUMENT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
const XADES = "http://uri.etsi.org/01903/v1.3.2#";
const PACKAGE_SIGNATURE = "http://schemas.openxmlformats.org/package/2006/digital-signature";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";

export interface SignOptions {
  /** The signature line's GUID. */
  readonly setupId: string;
  /** The parts the manifest covers, each digested as its bytes. */
  readonly parts: readonly string[];
  /**
   * Relationships parts signed as Office signs them: only the relationships
   * named, by id or by type. The package's link to its document is signed unless
   * `_rels/.rels` is given here or in `parts`.
   */
  readonly relationships?: Readonly<Record<string, { readonly ids?: readonly string[]; readonly types?: readonly string[] }>>;
  /** More manifest references, whole and in canonical form, before the parts'. */
  readonly manifestReferences?: string;
  readonly signatureMethod?: string;
  readonly digestMethod?: string;
  /** What `SignedInfo` references; all by default. `idSignedProperties` names the signer's certificate. */
  readonly signedObjects?: readonly ("idPackageObject" | "idOfficeObject" | "idSignedProperties")[];
  /** What the signer typed; `"Test Signer"` by default, `null` for none. */
  readonly signatureText?: string | null;
  /** The signer's picture as base64, as Office stores it; none by default. */
  readonly signatureImage?: string;
  /** Changes each object before it is signed; the result must still be in canonical form. */
  readonly beforeSigning?: (object: string) => string;
  /** How many times the signer's certificate is named as its own; once by default. */
  readonly signingCertificates?: number;
  /** Changes the finished signature part, after signing. */
  readonly afterSigning?: (xml: string) => string;
}

/**
 * `bytes`, a package Office's signature layout is already in (the POI
 * fixture), with its `_xmlsignatures/sig1.xml` replaced by a new signature.
 */
export async function signPackage(bytes: Uint8Array, options: SignOptions): Promise<Uint8Array> {
  const files = unzipSync(bytes);
  const digestMethod = options.digestMethod ?? SHA256;
  const signatureMethod = options.signatureMethod ?? RSA_SHA256;
  const contentTypes = strFromU8(files["[Content_Types].xml"]!);

  const signsNothing = options.parts.length === 0 && !options.relationships && !options.manifestReferences;
  const linkToDocument = signsNothing || options.parts.includes("_rels/.rels") ? {} : { "_rels/.rels": { types: [MAIN_DOCUMENT] } };
  const relationships: NonNullable<SignOptions["relationships"]> = { ...linkToDocument, ...options.relationships };
  const references: string[] = [options.manifestReferences ?? ""];
  for (const [part, { ids = [], types = [] }] of Object.entries(relationships)) {
    const data = files[part];
    if (!data) throw new Error(`signPackage: no part ${part}`);
    const reference = (element: string, name: string, value: string) =>
      `<mdssi:${element} xmlns:mdssi="${PACKAGE_SIGNATURE}" ${name}="${value}"></mdssi:${element}>`;
    references.push(
      `<Reference URI="/${part}?ContentType=${contentTypeOf(contentTypes, part)}"><Transforms>` +
        `<Transform Algorithm="${RELATIONSHIP_TRANSFORM}">` +
        ids.map((id) => reference("RelationshipReference", "SourceId", id)).join("") +
        types.map((type) => reference("RelationshipsGroupReference", "SourceType", type)).join("") +
        `</Transform><Transform Algorithm="${C14N}"></Transform></Transforms>` +
        digest(digestMethod, await hash(digestMethod, strToU8(selectedRelationships(strFromU8(data), ids, types)))) +
        `</Reference>`,
    );
  }
  for (const part of options.parts) {
    const data = files[part];
    if (!data) throw new Error(`signPackage: no part ${part}`);
    references.push(
      `<Reference URI="/${part}?ContentType=${contentTypeOf(contentTypes, part)}">` +
        digest(digestMethod, await hash(digestMethod, data)) +
        `</Reference>`,
    );
  }
  const beforeSigning = options.beforeSigning ?? ((object: string) => object);
  const packageObject = beforeSigning(
    `<Object xmlns="${DSIG}" Id="idPackageObject"><Manifest>${references.join("")}</Manifest>` +
    `<SignatureProperties><SignatureProperty Id="idSignatureTime" Target="#idPackageSignature">` +
    `<mdssi:SignatureTime xmlns:mdssi="http://schemas.openxmlformats.org/package/2006/digital-signature">` +
    `<mdssi:Format>YYYY-MM-DDThh:mm:ssTZD</mdssi:Format><mdssi:Value>2026-12-11T09:00:00Z</mdssi:Value>` +
    `</mdssi:SignatureTime></SignatureProperty></SignatureProperties></Object>`,
  );
  const officeObject = beforeSigning(
    `<Object xmlns="${DSIG}" Id="idOfficeObject"><SignatureProperties>` +
    `<SignatureProperty Id="idOfficeV1Details" Target="#idPackageSignature">` +
    `<SignatureInfoV1 xmlns="http://schemas.microsoft.com/office/2006/digsig">` +
    `<SetupID>${options.setupId}</SetupID>` +
    signatureText(options.signatureText === undefined ? "Test Signer" : options.signatureText) +
    (options.signatureImage === undefined ? "" : `<SignatureImage>${options.signatureImage}</SignatureImage>`) +
    `</SignatureInfoV1></SignatureProperty></SignatureProperties></Object>`,
  );
  const certificate = Uint8Array.from(atob(TEST_SIGNER_CERTIFICATE), (c) => c.charCodeAt(0));
  const signedProperties =
    `<xd:SignedProperties xmlns="${DSIG}" xmlns:xd="${XADES}" Id="idSignedProperties"><xd:SignedSignatureProperties><xd:SigningCertificate>` +
    `<xd:Cert><xd:CertDigest>${digest(SHA256, await hash(SHA256, certificate))}</xd:CertDigest></xd:Cert>`.repeat(options.signingCertificates ?? 1) +
    `</xd:SigningCertificate></xd:SignedSignatureProperties></xd:SignedProperties>`;
  const objects = { idPackageObject: packageObject, idOfficeObject: officeObject, idSignedProperties: signedProperties };

  const signedReferences: string[] = [];
  for (const id of options.signedObjects ?? ["idPackageObject", "idOfficeObject", "idSignedProperties"]) {
    signedReferences.push(
      `<Reference Type="${DSIG}Object" URI="#${id}">` +
        digest(digestMethod, await hash(digestMethod, strToU8(objects[id]))) +
        `</Reference>`,
    );
  }
  const signedInfo =
    `<SignedInfo xmlns="${DSIG}"><CanonicalizationMethod Algorithm="${C14N}"></CanonicalizationMethod>` +
    `<SignatureMethod Algorithm="${signatureMethod}"></SignatureMethod>${signedReferences.join("")}</SignedInfo>`;
  const signatureValue = await sign(HASHES[signatureMethod] ?? "SHA-256", strToU8(signedInfo));

  // In the part, each element inherits the signature's namespace rather than declaring it.
  const inherit = (canonical: string) => canonical.replace(` xmlns="${DSIG}"`, "");
  const signature =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Signature xmlns="${DSIG}" Id="idPackageSignature">${inherit(signedInfo)}` +
    `<SignatureValue>${signatureValue}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${TEST_SIGNER_CERTIFICATE}</X509Certificate></X509Data></KeyInfo>` +
    `${inherit(packageObject)}${inherit(officeObject)}<Object>${inherit(signedProperties)}</Object></Signature>`;

  return zipSync({
    ...files,
    "_xmlsignatures/sig1.xml": strToU8(afterSigning(signature, options.afterSigning)),
  });
}

/** `signature` changed by `change`, which must change it: a test whose change misses proves nothing. */
function afterSigning(signature: string, change: ((xml: string) => string) | undefined): string {
  if (!change) return signature;
  const changed = change(signature);
  if (changed === signature) throw new Error("signPackage: afterSigning changed nothing");
  return changed;
}

/** Office writes the element empty when the signer typed nothing. */
function signatureText(text: string | null): string {
  return text === null ? "<SignatureText></SignatureText>" : `<SignatureText>${text}</SignatureText>`;
}

/** The canonical form the relationship transform makes: the relationships selected, by id, each stating its `TargetMode`. */
function selectedRelationships(xml: string, ids: readonly string[], types: readonly string[]): string {
  const value = (element: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(element)?.[1];
  const selected = (xml.match(/<Relationship [^>]*>/g) ?? [])
    .map((element) => ({
      id: value(element, "Id") ?? "",
      type: value(element, "Type") ?? "",
      target: value(element, "Target") ?? "",
      mode: value(element, "TargetMode") ?? "Internal",
    }))
    .filter(({ id, type }) => ids.includes(id) || types.includes(type))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return (
    `<Relationships xmlns="${RELATIONSHIPS}">` +
    selected.map((r) => `<Relationship Id="${r.id}" Target="${r.target}" TargetMode="${r.mode}" Type="${r.type}"></Relationship>`).join("") +
    `</Relationships>`
  );
}

export function digest(method: string, value: string): string {
  return `<DigestMethod Algorithm="${method}"></DigestMethod><DigestValue>${value}</DigestValue>`;
}

export async function hash(method: string, data: Uint8Array): Promise<string> {
  const algorithm = HASHES[method];
  if (!algorithm) throw new Error(`signPackage: no hash for ${method}; an unknown one goes in afterSigning`);
  return base64(new Uint8Array(await crypto.subtle.digest(algorithm, new Uint8Array(data))));
}

async function sign(hashName: Hash, data: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(TEST_SIGNER_PRIVATE_KEY), (c) => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: hashName },
    false,
    ["sign"],
  );
  return base64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new Uint8Array(data))));
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

/** A part's content type as `[Content_Types].xml` gives it: its Override, else its extension's Default. */
export function contentTypeOf(contentTypes: string, part: string): string {
  const override = new RegExp(`<Override [^>]*PartName="/${part.replace(/[.[\]]/g, "\\$&")}"[^>]*>`).exec(contentTypes)?.[0];
  const extension = part.slice(part.lastIndexOf(".") + 1);
  const entry = override ?? new RegExp(`<Default [^>]*Extension="${extension}"[^>]*>`).exec(contentTypes)?.[0];
  const type = entry && /ContentType="([^"]+)"/.exec(entry)?.[1];
  if (!type) throw new Error(`signPackage: no content type for ${part}`);
  return type;
}
