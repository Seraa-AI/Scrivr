/**
 * Sealing a revision into a snapshot: the exact bytes that were agreed, and
 * the hash that proves it. The hash is over the snapshot as stored, so
 * verifying it later never depends on how a later Scrivr would serialize.
 */
import { describe, expect, it, vi } from "vitest";
import { ServerEditor } from "../ServerEditor";
import { Extension } from "../extensions/Extension";
import { StarterKit } from "../extensions/StarterKit";
import { Field } from "../extensions/built-in/Field";
import { BUILT_IN_FIELD_KINDS, type FieldKinds } from "../extensions/built-in/fieldKinds";
import { contentHashOf, createSnapshot, hashArtifact, verifySnapshot } from "./snapshot";
import type { ImportedFileEvidence, SealedEvidence, WordSignatureCertificate, WordSignatureEvidence } from "./wordSignature";

const para = (text: string, marks?: Array<{ type: string; attrs?: Record<string, unknown> }>) => ({
  type: "paragraph",
  content: [{ type: "text", text, ...(marks ? { marks } : {}) }],
});

const signerField = (role: string, required: boolean) => ({
  type: "field",
  attrs: { nodeId: `field-${role}`, kind: "signature", fill: "signer", role, required },
});

const docOf = (content: unknown[]) =>
  new ServerEditor({ extensions: [StarterKit, Field], content: { type: "doc", content } }).getState().doc;

const contract = docOf([para("Terms."), { type: "paragraph", content: [signerField("client", true), signerField("witness", false)] }]);
const CONTRACT_HASH = await contentHashOf(contract);

const sealed = async (doc = contract, assignedRoles = ["client"]) => {
  const result = await createSnapshot(doc, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles });
  if (!result.ok) throw new Error(`refused: ${result.refusal.reason}`);
  return result.snapshot;
};

describe("createSnapshot", () => {
  it("hashes the snapshot it returns with SHA-256", async () => {
    const snapshot = await sealed();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot.content));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");

    expect(snapshot.contentHash).toBe(`sha256:${hex}`);
  });

  it("gives the same document the same bytes, however its JSON was ordered", async () => {
    const shuffled = docOf([
      { content: [{ text: "Terms.", type: "text" }], type: "paragraph" },
      { content: [signerField("client", true), signerField("witness", false)], type: "paragraph" },
    ]);

    expect((await sealed(shuffled)).contentHash).toBe((await sealed()).contentHash);
  });

  it("tells formatting apart — a bold word is a different agreement", async () => {
    const bold = docOf([para("Terms.", [{ type: "bold" }]), contract.child(1).toJSON()]);

    expect((await sealed(bold)).contentHash).not.toBe((await sealed()).contentHash);
  });

  it("covers the document's own attributes, where headers and footers live", async () => {
    const attr = Object.keys(contract.type.spec.attrs ?? {})[0];
    expect(attr).toBeDefined();
    const editor = new ServerEditor({ extensions: [StarterKit, Field], content: contract.toJSON() });
    editor.applyTransaction(editor.getState().tr.setDocAttribute(attr!, { changed: true }));

    expect((await sealed(editor.getState().doc)).contentHash).not.toBe((await sealed()).contentHash);
  });

  it("returns the signer fields with the hash, so the two cannot disagree", async () => {
    expect((await sealed()).fields).toEqual([
      { id: "field-client", role: "client", kind: "signature", required: true, options: [] },
      { id: "field-witness", role: "witness", kind: "signature", required: false, options: [] },
    ]);
  });

  it("refuses while a required role has nobody assigned", async () => {
    expect(await createSnapshot(contract, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: [] })).toEqual({
      ok: false,
      refusal: { reason: "unassigned-roles", missing: ["client"] },
    });
  });

  it("refuses a role no field carries — the field was removed after someone was invited", async () => {
    expect(await createSnapshot(contract, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client", "guarantor"] })).toEqual({
      ok: false,
      refusal: { reason: "unknown-roles", unknown: ["guarantor"] },
    });
  });

  it("refuses while tracked changes are still pending", async () => {
    // A suggested image: node-level suggestions live on the node's own record.
    const redline = docOf([
      {
        type: "paragraph",
        content: [{ type: "image", attrs: { src: "data:image/png;base64,AA==", dataTracked: [{ id: "c1", status: "pending" }] } }],
      },
      contract.child(1).toJSON(),
    ]);

    expect(await createSnapshot(redline, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).toEqual({
      ok: false,
      refusal: { reason: "pending-tracked-changes", count: 1 },
    });
  });

  it("refuses a signer field that cannot be told apart — no id, no role, or another field's id", async () => {
    const unnamed = { type: "field", attrs: { kind: "signature", fill: "signer", role: "client", required: true } };
    const roleless = { type: "field", attrs: { nodeId: "loose", kind: "signature", fill: "signer", required: true } };
    const refused = (fields: unknown[]) =>
      createSnapshot(docOf([para("Terms."), { type: "paragraph", content: fields }]), { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] });

    for (const fields of [[unnamed], [roleless], [signerField("client", true), signerField("client", true)]]) {
      expect(await refused(fields)).toEqual({ ok: false, refusal: { reason: "unidentified-fields", count: 1 } });
    }
  });

  it("refuses a date signed whose party has nothing to sign, since nobody could ever date it", async () => {
    const field = (nodeId: string, kind: string) => ({ type: "field", attrs: { nodeId, kind, fill: "signer", role: "client", required: true } });
    const undatable = docOf([{ type: "paragraph", content: [field("i", "initials"), field("d", "dateSigned")] }]);
    const dated = docOf([{ type: "paragraph", content: [field("s", "signature"), field("d", "dateSigned")] }]);
    // A host's own signature kind dates its party's date as the built-in one does.
    const kinds = { ...BUILT_IN_FIELD_KINDS, witness: { label: "Witness", size: { width: 180, height: 44 }, control: "signatureLine" } } satisfies FieldKinds;
    const witnessed = docOf([{ type: "paragraph", content: [field("w", "witness"), field("d", "dateSigned")] }]);

    expect(await createSnapshot(undatable, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).toEqual({ ok: false, refusal: { reason: "dates-without-signature", roles: ["client"] } });
    expect((await createSnapshot(dated, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).ok).toBe(true);
    // A required date needs a required signature: an optional one may never be given.
    const optionalSignature = docOf([
      { type: "paragraph", content: [{ type: "field", attrs: { nodeId: "s", kind: "signature", fill: "signer", role: "client", required: false } }, field("d", "dateSigned")] },
    ]);
    expect(await createSnapshot(optionalSignature, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).toEqual({ ok: false, refusal: { reason: "dates-without-signature", roles: ["client"] } });
    expect((await createSnapshot(witnessed, { assignedRoles: ["client"], kinds })).ok).toBe(true);
  });

  it("runs a host's own checks — before Scrivr's and after them — and refuses with theirs", async () => {
    const ran: string[] = [];
    const approvedTemplate = () => {
      ran.push("before");
      return null;
    };
    const signingOrder = async ({ fields }: { fields: readonly { role: string }[] }) => {
      ran.push("after");
      return fields.some((f) => f.role === "client")
        ? { reason: "host" as const, code: "no-signing-order", message: "Put the client in the signing order." }
        : null;
    };

    const result = await createSnapshot(contract, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"], checks: { before: [approvedTemplate], after: [signingOrder] } });

    expect(result).toEqual({ ok: false, refusal: { reason: "host", code: "no-signing-order", message: "Put the client in the signing order." } });
    expect(ran).toEqual(["before", "after"]);
  });

  it("does not run a host's after-checks once its own checks have refused", async () => {
    const after = vi.fn(() => null);
    const result = await createSnapshot(contract, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: [], checks: { after: [after] } });

    expect(result.ok).toBe(false);
    expect(after).not.toHaveBeenCalled();
  });

  describe("over every part of the document, not only its body", () => {
    // A header or footer lives in the document's attributes, as a document of its own.
    const Chrome = Extension.create({ name: "chrome", addDocAttrs: () => ({ headerFooter: { default: null } }) });
    const withHeader = (header: unknown[]) =>
      new ServerEditor({
        extensions: [StarterKit, Field, Chrome],
        content: {
          type: "doc",
          attrs: { headerFooter: { enabled: true, defaultHeader: { content: { type: "doc", content: header } } } },
          content: [para("Terms."), contract.child(1).toJSON()],
        },
      }).getState().doc;

    it("refuses a prompt still showing in a header", async () => {
      const header = [para("Client name", [{ type: "fieldRange", attrs: { nodeId: "h1", kind: "text", prompt: "Client name", placeholder: true } }])];

      expect(await createSnapshot(withHeader(header), { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).toEqual({
        ok: false,
        refusal: { reason: "unfilled-fields", prompts: ["Client name"] },
      });
    });

    it("refuses a suggestion still pending in a footer or header", async () => {
      const header = [
        { type: "paragraph", content: [{ type: "image", attrs: { src: "data:image/png;base64,AA==", dataTracked: [{ id: "c9", status: "pending" }] } }] },
      ];

      expect(await createSnapshot(withHeader(header), { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).toEqual({
        ok: false,
        refusal: { reason: "pending-tracked-changes", count: 1 },
      });
    });

    it("refuses a signer field outside the body, which no signer could be shown to complete", async () => {
      const header = [{ type: "paragraph", content: [signerField("witness", true)] }];

      expect(await createSnapshot(withHeader(header), { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client", "witness"] })).toEqual({
        ok: false,
        refusal: { reason: "fields-outside-body", count: 1 },
      });
    });
  });

  it("refuses while text the author fills still shows its prompt", async () => {
    const range = (id: string, text: string, placeholder: boolean) =>
      para(text, [{ type: "fieldRange", attrs: { nodeId: id, kind: "text", prompt: "Client name", placeholder } }]);
    const unfilled = docOf([range("client-name", "Client name", true), contract.child(1).toJSON()]);
    const filled = docOf([range("client-name", "Ada Lovelace", false), contract.child(1).toJSON()]);

    expect(await createSnapshot(unfilled, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).toEqual({
      ok: false,
      refusal: { reason: "unfilled-fields", prompts: ["Client name"] },
    });
    expect((await createSnapshot(filled, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] })).ok).toBe(true);
  });
});

describe("createSnapshot with what an imported file showed", () => {
  const der = new Uint8Array([0x30, 0x82, 0x01, 0x0a, 0xff, 0x00]);
  const certificate = {
    subject: "CN=Test Signer",
    issuer: "CN=Test Signer",
    serialNumber: "0A",
    notBefore: "2026-01-01T00:00:00.000Z",
    notAfter: "2027-01-01T00:00:00.000Z",
    der,
  } satisfies WordSignatureCertificate;
  const intact = {
    part: "_xmlsignatures/sig1.xml",
    fieldId: "field-client",
    signedAt: "2026-12-09T07:19:25.000Z",
    signerText: null,
    certificate,
    status: { kind: "intact" },
    uncoveredParts: ["docProps/custom.xml"],
    coversDocument: true,
    fileHash: "sha256:" + "ab".repeat(32),
    contentHash: CONTRACT_HASH,
  } satisfies WordSignatureEvidence;
  const unchecked: WordSignatureEvidence = { ...intact, part: "_xmlsignatures/sig2.xml", certificate: null, status: { kind: "unchecked", reason: "no manifest" } };
  const evidence: ImportedFileEvidence = { documentId: "TEST-263-SIGNING", wordSignatures: [intact, unchecked] };

  const options = { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: ["client"] };
  const sealedWith = async (given: ImportedFileEvidence | undefined) => {
    const result = await createSnapshot(contract, given === undefined ? options : { ...options, evidence: given });
    if (!result.ok) throw new Error(`refused: ${result.refusal.reason}`);
    return result.snapshot;
  };

  it("keeps it beside the fields, out of the hash of what was agreed", async () => {
    const without = await sealedWith(undefined);
    const withEvidence = await sealedWith(evidence);

    expect(withEvidence.contentHash).toBe(without.contentHash);
    expect(withEvidence.content).toBe(without.content);
    expect(withEvidence.evidence?.documentId).toBe("TEST-263-SIGNING");
    expect(withEvidence.evidence?.wordSignatures.map((s) => s.status)).toEqual([{ kind: "intact" }, { kind: "unchecked", reason: "no manifest" }]);
  });

  it("keeps it as plain JSON, the certificate's bytes as base64, so a stored snapshot reads back the same", async () => {
    const snapshot = await sealedWith(evidence);
    const expected: SealedEvidence = {
      documentId: "TEST-263-SIGNING",
      wordSignatures: [
        { ...intact, certificate: { ...certificate, der: "MIIBCv8A" } },
        { ...unchecked, certificate: null },
      ],
    };

    expect(snapshot.evidence).toEqual(expected);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it("keeps a file with no document id, or no signature, as the file was", async () => {
    const snapshot = await sealedWith({ documentId: null, wordSignatures: [] });

    expect(snapshot.evidence).toEqual({ documentId: null, wordSignatures: [] });
  });

  it("carries no evidence when given none, so a snapshot of a document made here is as it was", async () => {
    expect(Object.keys(await sealedWith(undefined))).toEqual(["content", "contentHash", "fields"]);
  });

  it("is not changed by changing what it was given after the seal", async () => {
    const status: { kind: "broken"; reason: string } = { kind: "broken", reason: "word/document.xml" };
    const uncoveredParts = ["docProps/custom.xml"];
    const copied = { ...certificate, der: new Uint8Array(der) };
    const given = { documentId: "TEST-263-SIGNING", wordSignatures: [{ ...intact, certificate: copied, status, uncoveredParts }] };
    const snapshot = await sealedWith(given);
    copied.der[0] = 0;
    status.reason = "nothing";
    uncoveredParts.push("word/document.xml");
    given.documentId = "OTHER";

    const [sealedSignature] = snapshot.evidence?.wordSignatures ?? [];
    expect(snapshot.evidence?.documentId).toBe("TEST-263-SIGNING");
    expect(sealedSignature?.certificate?.der).toBe("MIIBCv8A");
    expect(sealedSignature?.status).toEqual({ kind: "broken", reason: "word/document.xml" });
    expect(sealedSignature?.uncoveredParts).toEqual(["docProps/custom.xml"]);
  });

  it("takes the empty line an editor keeps after a last block that is no paragraph as no change, and any other line as one", async () => {
    const terms = contract.children.map((block) => block.toJSON());
    const blocks = [...terms, { type: "horizontalRule" }];
    const contentHash = await contentHashOf(docOf(blocks));
    const evidence = { documentId: null, wordSignatures: [{ ...intact, contentHash }] };
    const sealedAfter = async (...added: unknown[]) => (await createSnapshot(docOf([...blocks, ...added]), { ...options, evidence })).ok;

    expect(await sealedAfter({ type: "paragraph", attrs: { nodeId: "added" } })).toBe(true);
    expect(await sealedAfter({ type: "paragraph" }, { type: "paragraph" })).toBe(false);
    expect(await sealedAfter({ type: "paragraph", attrs: { align: "center" } })).toBe(false);
    expect(await sealedAfter(para("And more."))).toBe(false);
    expect(await sealedAfter({ type: "horizontalRule" })).toBe(false);

    const afterParagraph = { documentId: null, wordSignatures: [intact] };
    expect((await createSnapshot(docOf([...terms, { type: "paragraph" }]), { ...options, evidence: afterParagraph })).ok).toBe(false);
    const mixed = { ...evidence, wordSignatures: [{ ...intact, contentHash }, { ...intact, contentHash: "sha256:other" }] };
    expect((await createSnapshot(docOf([...blocks, { type: "paragraph" }]), { ...options, evidence: mixed })).ok).toBe(false);
  });

  it("refuses signatures that came with other content: the document was changed since, or they are another file's", async () => {
    const changed = docOf([para("Other terms."), contract.child(1).toJSON()]);
    const refused = { ok: false, refusal: { reason: "evidence-of-other-content" } };

    expect(await createSnapshot(changed, { ...options, evidence })).toEqual(refused);
    expect(await createSnapshot(contract, { ...options, evidence: { ...evidence, wordSignatures: [intact, { ...intact, contentHash: "sha256:other" }] } })).toEqual(refused);
    // With no signature there is nothing to vouch for: the file's id may still be kept.
    expect((await createSnapshot(changed, { ...options, evidence: { documentId: "TEST-263-SIGNING", wordSignatures: [] } })).ok).toBe(true);
  });

  it("keeps a signature on no field", async () => {
    const snapshot = await sealedWith({ documentId: null, wordSignatures: [{ ...intact, fieldId: null }] });

    expect(snapshot.evidence?.wordSignatures[0]?.fieldId).toBeNull();
  });

  it("rejects evidence read back from JSON before any check runs: its certificate's bytes are no longer bytes", async () => {
    const stored: ImportedFileEvidence = JSON.parse(JSON.stringify(evidence));
    const check = vi.fn(() => null);

    await expect(createSnapshot(contract, { ...options, evidence: stored, checks: { before: [check] } })).rejects.toThrow(/importDocx/);
    expect(check).not.toHaveBeenCalled();
  });
});

describe("verifySnapshot", () => {
  it("accepts the snapshot as sealed and rejects one edited since", async () => {
    const { content, contentHash } = await sealed();

    expect(await verifySnapshot(content, contentHash)).toBe(true);
    expect(await verifySnapshot(content.replace("Terms.", "Terms!"), contentHash)).toBe(false);
  });
});

describe("hashArtifact", () => {
  it("hashes exported bytes — the executed PDF, what was displayed", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);

    expect(await hashArtifact(bytes)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(await hashArtifact(bytes)).not.toBe(await hashArtifact(new Uint8Array([37, 80, 68, 71])));
  });
});
