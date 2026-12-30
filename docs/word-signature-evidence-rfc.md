# Word Signature Evidence RFC — a signature made in Word comes back as evidence, and a document id travels with the file

Status: proposed, 2026-12-07; phases 2–5 built, review fixes 2026-12-17 (see What shipped). Tracks #263. Follows the decision "Word signing
will come back as evidence" in `docs/sealed-revisions-rfc.md`.

**Answer:** an export writes a document id into the `.docx` as a custom
document property, `ScrivrDocumentId`. The id is the host's, or a UUID Scrivr
makes. Measured: the property survives two rounds of editing and saving in
desktop Word and a round trip through LibreOffice.
`readDocumentId(bytes)` reads it without importing the file, so a host can
find its record before anything else. Windows Word's Document Inspector
removes the property; `readDocumentId` then gives `null`, with no warning.
An import also reads each signature Word stored in `_xmlsignatures/`: which
field was signed, what the signer typed, when, by which certificate, and
whether the parts it covers still match their digests.
That is evidence, not a signature Scrivr vouches for. A broken signature is
still returned, marked broken, and reported in the import's diagnostics. The
host seals it with the revision. The work ships in four phases after this RFC.
The document id comes first, because it needs no signed file to test.

## Question

A signer signs a Scrivr document in Word, and the file comes back to the host,
often through a drive. How does the host know which of its documents the file
is, and what can Scrivr truthfully say about the signatures in it?

## Current state

Before phase 2, on `main` at `cbadac7c`:

- **A signature field exports as Word's signature line**
  (`packages/core/src/extensions/built-in/fieldDocx.ts:78`), inside a content
  control whose `w:tag` carries the field's id and role (`:133`). Word's
  Sign works on that line.
- **The line's GUID is the field id only when the id is a UUID.** Any other id
  gets a fresh random GUID on every export (`braced`, `fieldDocx.ts:68`). A
  returning signature must therefore be matched to its field through the
  content control's tag, not through the GUID.
- **An export writes no document properties.** The package is
  `[Content_Types].xml`, `_rels/.rels`, the `word/` parts and media
  (`packages/docx/src/export/defaults.ts:114`). There is no `docProps/`.
- **An import reads `word/` only.** Nothing reads `docProps/` or
  `_xmlsignatures/`. A drawing in a signer's field is dropped with the
  `field-drawing-not-imported` warning (`fieldDocx.ts:237`).
- **The certificate prints the host's `documentId` only**
  (`packages/export-pdf/src/certificate.ts:615`), as decided in
  `docs/completion-certificate-rfc.md` (decision 3), which leaves room for "a
  document id of Scrivr's own, carried in the document".
- **A seal freezes content, its hash and the signer fields**
  (`packages/core/src/sealing/snapshot.ts:6`). It has no place for evidence.

## What Word stores when a document is signed

This comes from ECMA-376 Part 2 (§13, digital signatures) and the research
recorded in `docs/sealed-revisions-rfc.md`. Phase 3 confirms each point
against a file signed in desktop Word before code relies on it.

- `_rels/.rels` points to `_xmlsignatures/origin.sigs`, whose relationships
  point to each `_xmlsignatures/sigN.xml`.
- Each `sigN.xml` is an XML-DSig `Signature`:
  - a `Manifest` listing each signed part with its digest;
  - `SignatureTime` (UTC);
  - Office's `SignatureInfoV1`, holding the `SetupID` (the signature line's
    GUID), the text the signer typed (`SignatureText`) and an image they chose
    (`SignatureImage`);
  - the line's "valid" and "invalid" pictures (`idValidSigLnImg`,
    `idInvalidSigLnImg`), expected to be EMF;
  - the signer's certificate (`X509Certificate`).
- A signature does not cover every part of the file. Rohlmann et al., "Every
  Signature is Broken: On the Insecurity of Microsoft Office's OOXML
  Signatures" (USENIX Security 2023), showed that a file can look signed while
  parts the signature does not cover have changed.

## Decisions

1. **The id is a custom document property.** `docProps/custom.xml` holds
   `ScrivrDocumentId` as a string. Measured (below), it survives desktop Word
   and a LibreOffice conversion, as the two other candidates do. It is the
   cheapest to read: `readDocumentId` inflates two small parts, the package's
   relationships and the properties. Word shows
   it under File > Properties > Custom, where a person can change it. That is
   acceptable, because the id routes a file and is never evidence; the host
   checks it against its own record. Windows Word's Document Inspector, on
   *Remove All* for document properties, deletes the whole part, the id with
   it (measured below). Such a file has no id: `null`, and no warning, since
   nothing damaged is left to report. A host matches it the
   way it matches any file without an id: the person says which record it
   belongs to, or the host compares its text with the revisions it stored.
2. **`exportDocx` takes `documentId`; without one it writes a new UUID.** The
   result returns the id it wrote, so a host that let Scrivr make one can
   store it. Copying a file copies its id, as decided; telling two such files
   apart is the host's job. The commands hand their result back too:
   `onExported(result)` and `onImported(result)`, on the call or the
   extension's options, so a toolbar export doesn't make a file whose id no
   one knows. The toolbar button sends no options, so `DocxExport` also takes
   `documentId: () => string | undefined`, asked at each export the call
   gives no id for: a file imported, edited and exported from the
   toolbar keeps its id. The host still owns the id.
3. **The id comes back first.** `readDocumentId(bytes): string | null` reads
   the property without importing. `importDocx` also returns it, as
   `documentId`. A file with no id gives `null`, with no warning. Bytes
   that aren't a ZIP package throw, and so does a part it reads that won't
   inflate. An id that can't be read gives `null` too, and `importDocx`
   warns `document-id-unreadable`: any damage to what points to it or to
   what holds it, from unreadable relationships to a number where the id's
   text should be (Word's property dialog lets a person switch its type). The
   warning's message names the case. That file may be Scrivr's, damaged, and
   a person has to look at it. `readDocumentId` never throws over what the
   properties say, for a host deciding what a file is.
3a. **The id is written as Word reads it.** A custom property's value is
   OOXML's `ST_Xstring`, where `_xHHHH_` stands for the character with that
   code. Measured in desktop Word 16, `"a\r\nb"` came back `"a_x000d_\nb"`
   and `"AGR_x0041_1"` came back `"AGRA1"`. So an export writes a CR as
   `_x000D_`, and the underscore of a literal `_xHHHH_` as `_x005F_`; a read
   decodes every `_xHHHH_`, upper or lower case. Word kept everything else
   tried exactly: 300 characters, outer spaces, a tab, `&<>"'`, emoji, NBSP
   and ZWSP.
3b. **Other custom properties are reported, not kept.** An export writes the
   custom properties part whole, holding the id alone. An import of a file
   whose part holds other properties (a matter number, SharePoint's
   `ContentTypeId`) warns `custom-properties-not-kept`, naming them, since
   the next export won't carry them. Carrying them through would make Scrivr
   the keeper of fields it can't show or edit.
3c. **A host's packager gets the part from Scrivr.** `customPropertiesPart(id)`
   returns the part's XML, its relationship and its content-type override, so
   a packager doesn't re-declare the namespaces, the fmtid or the escaping.
   The export's check that the id was written reads the override too: a
   package without it is one Word repairs by dropping the part.
4. **Each signature comes back as evidence.** `importDocx` returns
   `wordSignatures: WordSignatureEvidence[]`, one per `sigN.xml`:
   - `fieldId`: the field whose signature line carries the signature's
     `SetupID`, found through that line's content control tag. It is `null`
     for a signature on no Scrivr field, such as one added from File > Info,
     which is reported as `word-signature-not-on-field`.
   - `signedAt`: Word's `SignatureTime`, as an ISO timestamp in UTC.
   - `signerText`: what the signer typed, or `null`.
   - `certificate`: subject, issuer, serial number, validity dates and the
     DER bytes. The DER bytes let a host judge trust itself.
   - `status`: `"intact"`, `"broken"` or `"unchecked"`, with `reason` for the
     last two.
   - `uncoveredParts`: the package parts the signature does not cover.
   - `fileHash`: `sha256` of the imported bytes, so the evidence names the
     exact file the host keeps.
5. **What Scrivr claims is what it checked.**
   - *Intact* means every digest in the manifest matches its part, and the
     signature verifies against the certificate stored in the file.
   - Whether that certificate is trustworthy (its issuer, revocation) is the
     host's call, as identity is on the certificate of completion.
   - A part the signature does not cover is listed every time, and reported as
     `word-signature-uncovered-parts` when the part is one Scrivr imports from.
   - An algorithm Scrivr cannot run gives `"unchecked"`, never `"intact"`.
6. **A broken signature is still returned and sealed, marked broken.** It is
   reported as `word-signature-broken`, the same channel as
   `field-drawing-not-imported`. The host decides what to do with it.
7. **Verification runs in `@scrivr/docx`, on Web Crypto only.**
   `crypto.subtle` runs in browsers and in Node 20 and later. It covers the
   digests (SHA-1, SHA-256) and the signature algorithms Office uses
   (RSA PKCS #1 v1.5, ECDSA). Two pieces are written here rather than taken
   as a dependency:
   - **XML canonicalization (C14N 1.0).** The XML-DSig libraries
     (`xml-crypto`) need Node's `crypto`.
   - **A small DER reader** for the certificate fields above and its public
     key. `pkijs` and `@peculiar/x509` are far larger than the five fields
     needed.

   `@scrivr/core` gains only the evidence type: plain data, no crypto.
8. **Word's signature fills the field** (as settled in phase 5, below). The
   signed field's value is the signer's picture when it opens as PNG or JPEG
   through `safeDrawingUrl`, else `{ kind: "text", text: signerText,
   signedAt }`. `exportExecutedPdf` and the certificate then print it, and
   the party's Date signed follows from `signedAt`. Two limits are stated,
   not hidden:
   - **Word's own picture is not printed.** Word is expected to draw the
     signature line as EMF (to be confirmed with a file signed in Word),
     which a PDF cannot embed and Scrivr has no decoder for. A picture
     that does not print is reported as `word-signature-image-not-printable`,
     and a host that wants it renders it and passes the value itself.
   - **Word's time is UTC.** The Date signed is the UTC day, not necessarily
     the signer's own. A host that knows the signer's zone restamps
     `signedAt`, as the sealed-revisions RFC already allows.
9. **The evidence is sealed with the revision.** `createSnapshot` takes
   `evidence` and keeps it on the snapshot beside `fields`. It stays out of
   `contentHash`, which stays "what was agreed". The evidence's own
   `fileHash` ties it to the bytes the host keeps, and its `contentHash` to
   the content it came with: any other content is refused.
10. **The certificate prints the file's id beside the host's.** When the file's
    id differs from the host's `documentId`, or the host gives none, it is
    printed on a line of its own, "Document ID in file". When they are the
    same, it is printed once. The certificate also lists each Word signature's
    status, certificate subject and issuer, and uncovered parts.
11. **Re-exporting a signed file is allowed by design.** A DOCX is for
    editing; the signed record is the PDF (decided 2026-11-14). The signature
    cannot survive an export, and the evidence already lives in the sealed
    record, not in the document. Exporting again keeps the document id when
    the host passes it.

### What was measured

A `.docx` with the id in all three candidate places: a custom property, a
document variable (`w:docVar` in `word/settings.xml`) and a custom XML part
(`customXml/item1.xml`).

| Round trip | Custom property | Document variable | Custom XML part |
|---|---|---|---|
| Desktop Word 16: open, edit, save as; reopen, edit, save | kept | kept | kept |
| LibreOffice (headless) convert to `.docx` | kept | kept | kept |

Word also opened a package that had `docProps/custom.xml` but no
`docProps/core.xml`, which is the shape phase 2 writes.

Word's privacy features, on a Scrivr export carrying the custom property
alone (`AGR-PROBE-1`), opened and saved, then read with `readDocumentId`:

| In Word, then save | Custom property |
|---|---|
| Desktop Word 16.111 (Mac): plain *Save As* | kept |
| Desktop Word 16.111 (Mac): *Remove personal information from this file on save* on | kept; `docProps/custom.xml` is still in the file |
| Desktop Word 16.0 (Windows; `AppVersion` 16.0000 in the saved file): *File → Info → Check for Issues → Inspect Document → Document Properties and Personal Information → Remove All* | removed; `docProps/custom.xml` and the relationship to it are gone from the file, and `readDocumentId` gives `null` |

The reviewer measured the Mac rows on 2026-12-16, and the Windows row was
measured on 2026-12-17 (Inspector is a Windows Word feature, and can't be
scripted on the Mac). Decision 1 and the guide say what a host matches such a
file on.

### Phase 5, settled before building

Decisions 8–10 leave three things open, and decision 8 is narrowed. They are settled here.

- **Only an intact signature over the document's parts fills its field.** A
  broken or unchecked signature is still returned and sealed (decision 6),
  but its field is left empty, and so is the field of an intact one that
  leaves out a part the document was imported from: the signature line it
  names is found in those parts. Neither is a pass, and a filled field would print as signed. A host
  that accepts one anyway passes the value itself.
- **The value is the signer's picture when one prints, else their text.**
  Office's `SignatureImage` is the picture the signer chose or drew. When it
  opens as PNG or JPEG, the value is `{ kind: "image", src, signedAt }`, as a
  drawn signature is. Otherwise it is `{ kind: "text", text: signerText,
  signedAt }`. A picture that does not print warns
  `word-signature-image-not-printable`; with no picture and no text the
  field is left empty and the import warns `word-signature-nothing-to-show`. The POI fixture's `SignatureImage` is
  a PNG.
- **The sealed evidence is plain JSON.** A snapshot is stored as JSON
  (`content` is loaded with `JSON.parse`), and `WordSignatureEvidence`
  carries the certificate as a `Uint8Array`, which `JSON.stringify` turns
  into an object of numbered keys. So `createSnapshot` takes the evidence and
  keeps a sealed form beside `fields`: the same facts, with the certificate's
  DER as base64, and the document id read from the file. It stays out of
  `contentHash`.

## Non-goals

- **Signing inside Scrivr's DOCX.** Scrivr does not write a signature into a
  `.docx`.
- **Trust in the certificate.** Chain building, revocation and timestamp
  authorities are the host's.
- **Signatures in a binary `.doc`, or PAdES in a PDF.**
- **Telling two copies with the same id apart** (decided as the host's).
- **The id through Google Docs.** Not measured, so not claimed. The file
  this RFC serves comes back signed in desktop Word, and Google Docs can't
  add a Word digital signature, so a round trip through it is off that path.
  A file that comes back from Google Docs without the id reads as `null`, as
  any file with no id does, and the host matches it by hand.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A document variable in `word/settings.xml` | Survives as well, but Word rewrites `settings.xml` on every save, and reading it means parsing the largest settings part |
| A custom XML part | Survives as well, but takes four parts (item, its properties, two relationships) to say one string |
| Word's own `w15:docId` | Word's id, not ours: Word sets it, and a host cannot choose it |
| Match the signature to its field by the line's GUID | The GUID is random for every field whose id is not a UUID (`fieldDocx.ts:68`) |
| `xml-crypto` for verification | Needs Node's `crypto`; an import also runs in the browser |
| Report the picture as the signature's value | Expected to be EMF, which neither a PDF nor Scrivr can draw |

## Questions a reviewer will ask

- **Is the id covered by the signature?** Not known until phase 3 has a signed
  file. If `docProps/custom.xml` is uncovered, it is listed in
  `uncoveredParts` like any other part. The id routes a file and proves
  nothing, so neither answer changes decision 1.
- **Why a UUID and not the content hash?** The id names the document across
  its revisions; a hash would change with every edit.
- **Does `readDocumentId` cost a full unzip?** No. `fflate`'s `unzipSync` takes
  a filter, so it inflates only `_rels/.rels` and the custom properties part.
- **Why not verify in core?** Core must run anywhere the editor does, and C14N
  and a DER reader belong with the format that needs them.

## Tests

Written first in each phase; each fails before its fix unless named a guard.

- **Phase 2.**
  - An export writes the given id, and a generated UUID when none is given.
  - `readDocumentId` and `importDocx` return it.
  - A file with no id gives `null`.
  - The id survives a Scrivr export, import and export.
- **Phase 3.** Against signed packages in Office's shape and one file signed
  by Apache POI (a file signed in desktop Word moved to phase 4; see What
  shipped):
  - the signature maps to its field, with `signedAt`, `signerText` and the
    certificate's subject and issuer;
  - a signature on no field is reported;
  - status is `"unchecked"` in this phase.
- **Phase 4.**
  - The fixture verifies as intact.
  - Changing one byte of a covered part makes it broken.
  - A change to an uncovered part leaves it intact but lists the part.
  - An unknown algorithm gives `"unchecked"`.
  - C14N against the W3C examples.
- **Phase 5.**
  - The signed field prints its text and Date signed in `exportExecutedPdf`.
  - The snapshot carries the evidence without changing `contentHash`.
  - The certificate prints both ids and each signature's status.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `word-signature-evidence-263-phase-1` | `main` | This RFC | `no-release` |
| 2 | `word-signature-evidence-263-phase-2` | phase-1 | The document id: export, `readDocumentId`, import | `patch` (docx, core type) |
| 3 | `word-signature-evidence-263-phase-3` | phase-2 | Read each signature as evidence, unchecked | `patch` (docx, core type) |
| 4 | `word-signature-evidence-263-phase-4` | phase-3 | Verify: C14N, digests, signature, uncovered parts | `patch` (docx, core type) |
| 5 | `word-signature-evidence-263-phase-5` | phase-4 | Field value, sealed evidence, certificate | `patch` (docx, core, export-pdf) |

Phase 4 verifies against the POI-signed fixture first. A file signed in
desktop Word is still owed before claiming Word compatibility (see What
shipped).

## Before claiming Word compatibility

These need desktop Word and a person, so they are listed for the reviewer, not
claimed here. Word can make a test certificate with `SELFCERT.EXE` in the
Office folder.

- A Scrivr export's signature line renders, and Sign works. The signed file is
  the phase 3 fixture.
- For every control: fill, save, reopen, then re-import.
- Copied and multiline controls.
- What re-export does to signatures and document protection.

## Files to create / modify

| File | Change |
|---|---|
| `packages/docx/src/export/defaults.ts` | Phase 2: `docProps/custom.xml`, its content type and relationship |
| `packages/docx/src/export/export.ts` | Phase 2: `documentId` option and result |
| `packages/docx/src/import/documentId.ts` | Phase 2: new, `readDocumentId` |
| `packages/docx/src/customProperties.ts` | Phase 2: the part's names, `customPropertiesPart`, Word's `_xHHHH_` form, `isCustomPropertiesRelationship` (transitional and Strict URIs) |
| `packages/docx/src/import/relationships.ts`, `opc.ts`, `xml.ts` | Phase 2: prefixed relationships, one part read alone. Phase 3: `typeUri`, `relatedParts`, `relationshipDamage` |
| `packages/docx/src/export/DocxExport.ts`, `import/DocxImport.ts` | Phase 2: `onExported`, `onImported` |
| `packages/docx/src/import/import.ts` | Phases 2–3: `documentId`, `wordSignatures` |
| `packages/docx/src/import/signatures/` | Phases 3–4: new, reading, C14N, DER, verification |
| `packages/core/src/sealing/snapshot.ts` | Phase 5: `evidence` |
| `packages/core/src/extensions/built-in/fieldDocx.ts` | Phase 3: the signature line's GUID read back with its field |
| `packages/export-pdf/src/certificate.ts` | Phase 5: the file's id and each signature |

## What shipped

Each phase records here what it shipped and where.

**Phase 2: the document id** (`word-signature-evidence-263-phase-2`).

- `exportDocx` takes `documentId` and returns the id it wrote as
  `result.documentId` (`packages/docx/src/export/export.ts`). Without one it
  writes `crypto.randomUUID()`.
- **The commands hand the id back.** `exportDocx` calls `onExported(result)`
  once its download has started, and `importDocxFromFile` calls
  `onImported(result)` once the document is applied, from the call's options
  or the extension's (`export/DocxExport.ts`, `import/DocxImport.ts`). A
  toolbar export's id reaches the host that way; an import's `documentId`
  and `fieldValues` too. The way back is `DocxExport`'s `documentId`
  option, a function the command asks at each export when the call gives no
  id, so the toolbar button exports a known document under its own id.
- **Written as Word reads it.** `customPropertiesPart` writes the id as an
  `ST_Xstring`: a CR as `_x000D_`, the underscore of a literal `_xHHHH_` as
  `_x005F_`. `readDocumentId` decodes every `_xHHHH_`
  (`customProperties.ts`). The Word-saved forms the review measured are
  fixtures in the tests.
- **What an export refuses.** An id that is not a string, a blank one, and
  one that would not read back as given (a character XML cannot hold, or a
  lone surrogate) throw `DocxExportError`. The rule is `usableDocumentId`
  (`customProperties.ts`), and import checks a stored id by it too; it asks
  `survivesWriting`, beside the serializer's own rule in `export/xml.ts`.
  There is no length cap: desktop Word kept a 300-character value through an
  edit and save.
- The default packager writes `docProps/custom.xml`, its relationship in
  `_rels/.rels` and its content type, only when the build state has an id
  (`export/defaults.ts`, `DocxBuildState.documentId`), with the same
  `customPropertiesPart` a host gets.
- **A host's own packager** is handed the id as `ctx.documentId` (on
  `DocxContext` in `@scrivr/core`), and writes `customPropertiesPart(id)`:
  the part, its relationship and its content-type override. The export reads
  the id back from the bytes it made and checks the override; when either is
  missing, `documentId` is `null` and the export warns
  `document-id-not-written`.
- `readDocumentId(bytes)` follows the package's custom-properties
  relationship and inflates only that part and `_rels/.rels`
  (`import/documentId.ts`). It reads the relationship elements on the parsed
  `.rels` root, so two sharing an `Id` or one with no `Target` are seen
  rather than one replacing the other or being dropped, and matches the
  custom-properties type with `isCustomPropertiesRelationship`, which takes
  the transitional and Strict OOXML URIs. Parts come through
  `readPackagePart` in `opc.ts`. `readRelationshipMap` now reads
  relationships written with a namespace prefix, so a prefixed package's
  images, headers and links are found too.
  `stripNamespace`, `childElements` and `childrenNamed` live in
  `import/xml.ts`.
- **A damaged id warns.** `readDocumentId` gives `null` for it and never
  throws over what the properties say (only bytes that aren't a ZIP, or a
  part that won't inflate, throw); `importDocx` warns `document-id-unreadable`,
  saying what was wrong. Custom properties at `docProps/custom.xml` that
  nothing points to warn only when they name `ScrivrDocumentId` or won't
  parse: otherwise they are another writer's, and a warning would be false.
  Other custom properties are named in a `custom-properties-not-kept`
  warning, also when the pointer to them is damaged.
- Tests: `packages/docx/src/documentId.test.ts` (through the barrel),
  `import/relationships.test.ts`, and the commands' result, driven through
  the real export and import, in `export/DocxExport.result.test.ts` and
  `import/DocxImport.result.test.ts`.
- **A `null` id throws.** A host passing `documentId: null` from its
  database gets "is not a string", not a new id: `null` there more likely
  means a record that lost its id than one that never had one, and leaving
  the option out is how a host asks for a new one.
- **Measured end to end:** a Scrivr export with an id, opened, edited and
  saved in desktop Word 16, reads back with the same id from both
  `readDocumentId` and `importDocx`.
- **Byte-identical exports need an id.** Two exports without `documentId`
  now differ, since each makes its own id. The two determinism tests pass
  one. Signature fields whose ids aren't UUIDs already differed per export
  (`braced`, `fieldDocx.ts:68`).
- **Word's privacy features** (see *What was measured*): plain *Save As*
  and *Remove personal information from this file on save* keep the id,
  measured in desktop Word 16.111 on the Mac. Document Inspector's *Remove
  All* in Windows Word strips it, and the guide and decision 1 say what a
  host matches such a file on.

**Phase 3: each signature as evidence** (`word-signature-evidence-263-phase-3`).

- `importDocx` returns `wordSignatures`
  (`packages/docx/src/import/signatures/read.ts`). It follows the package's
  digital-signature origin relationship to each signature part, in the
  order the origin lists them. Element names are matched without their
  prefixes.
- **The field comes through its line's GUID, read back on import.** The
  parser reads the `o:signatureline` id inside a content control as
  `DocxSdtInline.signatureLineId` (`@scrivr/core`). The field's import
  handler records it against the field id, and `importedSignatureLines(ctx)`
  hands the map over, as `importedFieldValues` does. Matching ignores case.
  Two fields on one line are warned as `field-signature-line-shared`; the
  last one read holds it.
  A field whose id is not a UUID is found the same way, through its random
  GUID.
- **The shape, as built.** Each piece of evidence carries `part`, the
  signature part it came from. `status` is an object: `{ kind, reason }`,
  where `reason` is present for `"broken"` and `"unchecked"`. Every status
  is `"unchecked"` in this phase. `uncoveredParts` comes with phase 4, which
  reads the manifest.
- **Missing pieces stay null.** A time that is not Word's form or names no
  real day, or a certificate that is not readable DER, is `null`, and the
  signature is still returned. A part that is missing or is not a signature
  is left out and warned as `word-signature-unreadable`, and so is a
  relationships part that won't parse, or a relationship to one with no `Id`
  or `Target`, or sharing its `Id` with another, which `relatedParts` would
  read as none, drop or let the later one replace. A part listed twice is
  returned once.
- **The certificate.** A small DER reader reads subject, issuer, serial,
  validity and the DER bytes (`import/signatures/certificate.ts`). Names are
  written as RFC 4514 writes them, and both UTCTime and GeneralizedTime are
  read.
- `fileHash` is core's `hashArtifact` of the imported bytes, computed only
  when the file holds a signature.
- `relatedParts` (`import/opc.ts`) serves the signatures, on top of
  `readRelationshipMap`, the reader the walk uses. Each relationship now
  carries its `typeUri`, which `relatedParts` matches on. The document id
  reads the relationship elements itself (see phase 2), since a map keyed by
  `Id` can't see two that share one. Export keeps
  its own `partRelsPath` (`export/defaults.ts`), which writes rather than
  reads.
- **Tests.** `packages/docx/src/wordSignatures.test.ts`, through the barrel,
  and `import/signatures/certificate.test.ts`.
- **Signed by POI, not yet by Word.** Most signed packages in the tests are
  built in the shape ECMA-376 Part 2 §13 and Office give one: an origin
  part, one XML-DSig part per signature, and `SignatureInfoV1`. They use a
  real `keytool` certificate. One is a real signed file,
  `packages/docx/src/__tests__/signatures/poi-signed.docx`:
  - It is Scrivr's export of the two-field contract, with the client's line
    signed by Apache POI 5.4.1 (`SignatureInfo`, xmlsec 3.0.5) using the same
    certificate. POI verifies it.
  - POI's `XWPFSignatureLine.parse` does not find a line inside a content
    control, so the signer took the line's `SetupID` from the GUID in
    `document.xml`.
  - POI draws a signature image and writes no `SignatureText`, so
    `signerText` is `null` there.
  - The import ties it to `client-signature` and reads the certificate, with
    no warnings.

  A file signed in desktop Word is still owed: Word's Sign button on the
  machine used offered to install WPS rather than sign. Phase 4 verifies
  against the POI file first.

**Phase 4: each signature checked** (`word-signature-evidence-263-phase-4`).

- `checkWordSignature` (`packages/docx/src/import/signatures/verify.ts`)
  gives each signature its `status` and `uncoveredParts`;
  `importWordSignatures` (`signatures/evidence.ts`) reads, checks and
  reports them for `importDocx`.
- **Intact, as built.** Every `SignedInfo` reference digests to its value.
  Every manifest reference names a part the file holds, under the content
  type `[Content_Types].xml` gives it now, and digests to its value. The
  signature value verifies against the certificate the signature names as its
  signer's, which the evidence reports.
- **What the evidence reports is what was signed.** The part is parsed once,
  by the strict parser, and the evidence is read from the very elements that
  are checked. An earlier version read it with the import's parser; the two
  disagree about markup such as `<?x " ?>`, and a file could show details no
  one signed under an intact signature. `SetupID`, `SignatureText` and
  `SignatureTime` must each be the only one of its name and inside a signed
  element.
- **The signature names its signer's certificate.** The signature value is
  only the key's work, so the name in a certificate could be rewritten around
  the same key. The certificate reported and verified with is the one whose
  digest the signature signs (XAdES `SigningCertificate`, which Office and POI
  write), wherever the file lists it. None matching is broken; a signature
  that signs no such digest is unchecked. Office 2007 wrote none.
- **Limits.** Past 16 references of its own, or 16 certificates, a signature
  is unchecked, as is one whose manifest names a part twice, and past
  50 signatures in a file the rest are: a small file could otherwise hold up
  its import for minutes.
- **Broken** names everything that no longer matches, at once, and warns
  `word-signature-broken`.
- **Unchecked**, warned as `word-signature-unchecked`, for anything Scrivr does not run: a canonicalization other
  than C14N 1.0, a transform of a part other than Office's
  `RelationshipTransform` (what a canonical form leaves out, the import could
  still read), a digest other than SHA-1 or SHA-2, a signature
  other than RSA PKCS #1 v1.5, and a reference outside the signature. ECDSA
  is not run, since no test signs with it. A signature that signs no
  manifest, or whose manifest names no part, covers no part, and is
  unchecked too.
- **Wrapping refused.** An id that two elements claim is unchecked: a
  reference that could name either is how a signature is wrapped around
  content it never signed.
- **`RelationshipTransform`** (ECMA-376 Part 2 §13.2.4.24): only the
  relationships selected by id or type, sorted by id, each with its
  `TargetMode`. The transform ignores everything else in the part, so the
  part is listed as uncovered when the import reads any relationship from it
  that is not one of those, the signatures' own aside. Comparing with what
  the import reads, not with what the transform skipped, is what catches a
  relationship in another namespace or one only the import's parser sees.
- **`coversDocument`** is judged from what the import looked up
  (`import/contentReads.ts`), not from what the file holds. It is true when
  the signature signs the one relationship naming `word/document.xml` as the
  package's document, every entry read is covered, and nothing the document
  names was missing. A part or relationship taken out leaves no entry to find
  uncovered, so what was asked for and not found counts too. The import and
  the check find parts through one lookup (`entryOf`), by name without case
  or escaping: when only the check did, renaming an entry took its content
  out of the document under a signature that still held. What no part names
  can't be missed: a file signed without its styles and without the
  relationship to them does not show that both were removed.
- **`uncoveredParts`** is every part the manifest does not name, sorted,
  leaving out the signature's own parts and `[Content_Types].xml`. Only an
  empty origin and the parts read as signatures are the signature's own, so
  a relationship added after signing can't hide a part. Every
  part is listed when Scrivr stopped before reaching the manifest. The
  warning `word-signature-uncovered-parts` is given for an intact signature
  only, naming the parts the import read the document from; the document
  id's part, and the parts `trackUnread` opens only to list, are not.
- **C14N 1.0 without comments** is written here (`signatures/c14n.ts`), with
  its own strict parser: the import's parser decodes HTML entities and drops
  what canonical form keeps. It refuses an internal DTD subset, an entity XML
  does not predefine, an undeclared prefix, and nesting past 64 levels, so a
  part built to exhaust the stack is unchecked rather than failing the import.
- Tests: `packages/docx/src/wordSignatureVerification.test.ts` (through the
  barrel) and `import/signatures/c14n.test.ts` (the specification's §3.1,
  3.2, 3.3 and 3.4 without their DTDs, and 3.6). The POI-signed file
  verifies as intact, which no Scrivr code signed. The other cases are
  signed by `__tests__/signatures/signPackage.ts`, with the test
  certificate's key, writing each signed element in canonical form by hand
  so the canonicalizer under test makes none of it.
- A file signed in desktop Word is still owed before claiming Word
  compatibility.

**Phase 5: the field, the seal and the certificate** (`word-signature-evidence-263-phase-5`).

- **The field.** `importWordSignatures` returns the value of each intact
  signature that covers the document for its field, and `importDocx` lays it over the controls' values:
  `{ kind: "image", src, signedAt }` when `SignatureImage` opens as PNG or
  JPEG through `safeDrawingUrl`, else `{ kind: "text", text: signerText,
  signedAt }`, else no value. A picture that can't print is warned as
  `word-signature-image-not-printable`, whether or not text stands in for it,
  and no picture and no text as `word-signature-nothing-to-show`. A signature
  that is no pass empties its field, even of text typed into it in Word. So
  do two intact signatures on one line (`word-signature-line-signed-twice`),
  since anyone can add the second.
  `SignatureImage` joins the details that must be signed and unique, so an
  intact signature never shows a picture it did not sign. The POI fixture
  fills its field with its PNG.
- **The seal.** `createSnapshot`'s `evidence` (`ImportedFileEvidence`)
  is kept as `snapshot.evidence` (`SealedEvidence`, in
  `packages/core/src/sealing/wordSignature.ts`): a copy, each DER as base64.
  A snapshot without it has no `evidence` key, as before. Signatures that
  came with other content are refused (`evidence-of-other-content`), told by
  the `contentHash` each one carries from the import. Opening a document must
  not count as changing it, so the import repairs tables as an editor does,
  and the empty line `TrailingNode` keeps last is allowed for; evidence
  read back from JSON, whose DER is no longer bytes, rejects before any host
  check runs.
- **The certificate.** `exportCompletionCertificate` reads
  `snapshot.evidence` and prints *Word signatures in the imported file*
  after *Verified at issue*, in the `verified` slot of a host's layout.
  "Document ID in file" is printed only when it is not the record's id.
  Each signature's field (by kind and role, as *Verified at issue* names
  one), status with its reason, certificate subject and issuer, and
  uncovered parts follow, under labels a host can translate.
- **Known limits.**
  - A signature with no `SignatureTime` fills its field undated, warned as
    `word-signature-undated`, and the certificate refuses it as
    `undated-signature` unless the host dates it.
  - A host that replaces a Word-filled value with its own still gets the
    Word section, which describes the file, not the value printed.
- **Not tested end to end:** a Word file imported, sealed and printed in one
  test. `@scrivr/export-pdf` does not depend on `@scrivr/docx`, so the
  field value is tested at import and the printing of image and text values
  with `signedAt` by the executed PDF's own tests.
- Tests: `packages/docx/src/wordSignatureFields.test.ts`,
  `packages/core/src/sealing/snapshot.test.ts` and
  `packages/export-pdf/src/__tests__/certificate.test.ts`. Guards,
  which held before this phase and keep it true: the "leaves its field
  empty" cases other than the uncovered one, "carries no evidence when given
  none", "is not changed by changing what it was given", and "prints nothing
  of the kind".
