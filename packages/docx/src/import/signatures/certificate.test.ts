import { describe, expect, it } from "vitest";
import { readCertificate } from "./certificate";

/** A DER element: tag, definite length, value. */
function tlv(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const value = Uint8Array.from(parts.flatMap((p) => [...p]));
  const length =
    value.length < 128 ? [value.length] : value.length < 256 ? [0x81, value.length] : [0x82, value.length >> 8, value.length & 0xff];
  return Uint8Array.from([tag, ...length, ...value]);
}

const text = (s: string) => new TextEncoder().encode(s);
const oid = (...bytes: number[]) => tlv(0x06, Uint8Array.from(bytes));
const CN = oid(0x55, 0x04, 0x03);
const O = oid(0x55, 0x04, 0x0a);
const attribute = (type: Uint8Array, value: Uint8Array) => tlv(0x30, type, value);
const rdn = (...attributes: Uint8Array[]) => tlv(0x31, ...attributes);
const name = (...rdns: Uint8Array[]) => tlv(0x30, ...rdns);

function certificate(opts: { subject: Uint8Array; notBefore: Uint8Array; serial?: number[] }): Uint8Array {
  const tbs = tlv(
    0x30,
    tlv(0xa0, tlv(0x02, Uint8Array.of(2))),
    tlv(0x02, Uint8Array.from(opts.serial ?? [0x01])),
    tlv(0x30, oid(0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b)),
    name(rdn(attribute(CN, tlv(0x13, text("Issuer"))))),
    tlv(0x30, opts.notBefore, tlv(0x17, text("491231235959Z"))),
    opts.subject,
  );
  return tlv(0x30, tbs, tlv(0x30, oid(0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b)), tlv(0x03, Uint8Array.of(0)));
}

const plainSubject = name(rdn(attribute(CN, tlv(0x0c, text("Ann")))));

describe("readCertificate", () => {
  it("reads a two-digit year from 50 on as 19xx, and below 50 as 20xx", () => {
    const read = readCertificate(certificate({ subject: plainSubject, notBefore: tlv(0x17, text("991231235959Z")) }));

    expect(read).toMatchObject({ notBefore: "1999-12-31T23:59:59.000Z", notAfter: "2049-12-31T23:59:59.000Z" });
  });

  it("escapes what would split a name apart, and writes a multi-valued RDN with +", () => {
    const subject = name(
      rdn(attribute(O, tlv(0x0c, text("Acme, Inc.")))),
      rdn(attribute(CN, tlv(0x0c, text("Lee; Ann"))), attribute(O, tlv(0x13, text(" Ops")))),
    );

    const read = readCertificate(certificate({ subject, notBefore: tlv(0x17, text("260101000000Z")) }));

    expect(read?.subject).toBe("CN=Lee\\; Ann+O=\\ Ops,O=Acme\\, Inc.");
  });

  it("writes an attribute it has no name for as its OID and DER in hex", () => {
    const subject = name(rdn(attribute(oid(0x55, 0x04, 0x61), tlv(0x0c, text("X")))));

    const read = readCertificate(certificate({ subject, notBefore: tlv(0x17, text("260101000000Z")) }));

    expect(read?.subject).toBe("2.5.4.97=#0c0158");
  });

  it("writes a name value that does not decode as its DER in hex, keeping the rest of the certificate", () => {
    const subject = name(rdn(attribute(CN, tlv(0x0c, Uint8Array.of(0xff)))));

    const read = readCertificate(certificate({ subject, notBefore: tlv(0x17, text("260101000000Z")) }));

    expect(read?.subject).toBe("2.5.4.3=#0c01ff");
  });

  it("writes line breaks, control characters and text-direction overrides as hex, so a name can't add lines to a record or read backwards", () => {
    const subject = name(rdn(attribute(CN, tlv(0x0c, text("Ann\nStatus: Intact\u0000\u202eeeL")))));

    const read = readCertificate(certificate({ subject, notBefore: tlv(0x17, text("260101000000Z")) }));

    expect(read?.subject).toBe("CN=Ann\\0AStatus: Intact\\00\\E2\\80\\AEeeL");
  });

  it("escapes a value that is one space once", () => {
    const subject = name(rdn(attribute(CN, tlv(0x0c, text(" ")))));

    const read = readCertificate(certificate({ subject, notBefore: tlv(0x17, text("260101000000Z")) }));

    expect(read?.subject).toBe("CN=\\ ");
  });

  it("gives null for a validity date that does not exist, rather than the date it would roll over to", () => {
    expect(readCertificate(certificate({ subject: plainSubject, notBefore: tlv(0x17, text("261332000000Z")) }))).toBeNull();
  });

  it("drops the zero byte DER puts before a serial number whose top bit is set", () => {
    const read = readCertificate(
      certificate({ subject: plainSubject, notBefore: tlv(0x17, text("260101000000Z")), serial: [0x00, 0x80, 0x0a] }),
    );

    expect(read?.serialNumber).toBe("800A");
  });

  it("gives null for bytes that are not a whole certificate", () => {
    const whole = certificate({ subject: plainSubject, notBefore: tlv(0x17, text("260101000000Z")) });

    expect(readCertificate(whole.subarray(0, whole.length - 1))).toBeNull();
    expect(readCertificate(Uint8Array.from([...whole, 0]))).toBeNull();
    expect(readCertificate(new Uint8Array())).toBeNull();
    expect(readCertificate(certificate({ subject: plainSubject, notBefore: tlv(0x17, text("2601010000Z")) }))).toBeNull();
  });
});
